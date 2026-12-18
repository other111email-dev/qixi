/**
 * Electrical rules check (D0046), ported from KiCad 9.0.8:
 * - pin conflicts and undriven inputs: eeschema/erc/erc.cpp, ERC_TESTER::TestPinToPin;
 *   the pin conflict table and pin weights: eeschema/erc/erc_settings.cpp
 *   (m_defaultPinMap, m_PinTypeWeights, SM_HEURISTICS sorting);
 * - unconnected pins: eeschema/connection_graph.cpp,
 *   CONNECTION_GRAPH::ercCheckNoConnects.
 * Also labels, sheet pins vs hierarchical labels, no-connect flags, off-grid
 * ends (connection_graph.cpp, erc.cpp) and designators (ref_des.cpp; D0053).
 * Reimplemented from reading the source, not copied. Not ported: buses,
 * footprints, libraries, similar labels, multi-unit checks.
 */
import { computeNetlist, type DanglingSheetPin, type ErcLabel, type ErcNoConnect, type ErcPin, sheetInstances } from "./connectivity.ts";
import { cellPages, pageSegment } from "./pages.ts";
import { applyTransform, pointKey, symbolTransform } from "./geometry.ts";
import type { PinType, Point, Project } from "./model.ts";
import type { Anchor } from "./overlays.ts";
import { poweredNets } from "./power-nets.ts";
import { powerLints } from "./power-place.ts";
import { bareJoins, bareJoinText } from "./pin-stub.ts";

export type ErcRule =
  | "pin_to_pin" | "pin_not_driven" | "power_pin_not_driven" | "pin_not_connected"
  | "label_dangling" | "global_label_dangling" | "hier_label_mismatch"
  | "no_connect_connected" | "no_connect_dangling" | "endpoint_off_grid"
  /** Annotation checks: KiCad's ERC window runs them (ref_des.cpp CheckAnnotation), kicad-cli doesn't. */
  | "duplicate_reference" | "unannotated"
  /** Zhinü's own (D0163, not in KiCad): pins joined only by touching, and two parts at the same position. */
  | "pin_touch" | "same_position"
  /** Zhinü's own (batch 14, D0331, D0333): a power symbol upside down or on top of a part; a rail made by a resistor divider feeding active parts. */
  | "power_upside_down" | "power_overlaps_part" | "divider_rail"
  /** Zhinü's own (batch 16 item 10, D0359): a power symbol, label or sheet pin on a pin end with no wire, so the net has nothing to click. */
  | "net_no_wire";

/** One thing a violation is about, e.g. { text: "R1.2" }, { text: "label IN" }, { text: "no-connect" }. */
export interface ErcItem {
  text: string;
  ref?: string;
  pin?: string;
  /** The symbol, label or sheet box. */
  uuid?: string;
}

export interface ErcViolation {
  /** KiCad's violation type, as `kicad-cli sch erc --format json` writes it. */
  rule: ErcRule;
  severity: "error" | "warning";
  /** Same wording as KiCad's. */
  message: string;
  /** Sheet path the marker is on. */
  sheetPath: string;
  /** Marker position (the pin). */
  at: Point;
  /** What it's about, e.g. [{ text: "U1.3", ref: "U1", pin: "3", uuid }]. */
  items: ErcItem[];
  /** power_pin_not_driven: the net, so the fix "mark this net as powered" can be offered (D0332); net_no_wire: the net with nothing to click (D0359). */
  net?: string;
}

// Index order of KiCad's ELECTRICAL_PINTYPE.
const ORDER: PinType[] = ["input", "output", "bidirectional", "tri_state", "passive", "free", "unspecified", "power_in", "power_out", "open_collector", "open_emitter", "no_connect"];
const O = 0, W = 1, E = 2;
/** m_defaultPinMap: [first pin type][second pin type]. */
const PIN_MAP: number[][] = [
  /* in   */ [O, O, O, O, O, O, W, O, O, O, O, E],
  /* out  */ [O, E, O, W, O, O, W, O, E, E, E, E],
  /* bidi */ [O, O, O, O, O, O, W, O, W, O, W, E],
  /* 3st  */ [O, W, O, O, O, O, W, W, E, W, W, E],
  /* pas  */ [O, O, O, O, O, O, W, O, O, O, O, E],
  /* free */ [O, O, O, O, O, O, O, O, O, O, O, E],
  /* uns  */ [W, W, W, W, W, O, W, W, W, W, W, E],
  /* pwrI */ [O, O, O, W, O, O, W, O, O, O, O, E],
  /* pwrO */ [O, E, W, E, O, O, W, O, E, E, E, E],
  /* OC   */ [O, E, O, W, O, O, W, O, E, O, O, E],
  /* OE   */ [O, E, W, W, O, O, W, O, E, O, O, E],
  /* NC   */ [E, E, E, E, E, E, E, E, E, E, E, E],
];
const pinMap = (a: PinType, b: PinType) => PIN_MAP[ORDER.indexOf(a)]![ORDER.indexOf(b)]!;

/** m_PinTypeWeights (sorting is descending). */
const WEIGHT: Record<PinType, number> = {
  free: 11, unspecified: 10, passive: 9, open_collector: 8, open_emitter: 7, input: 6,
  tri_state: 5, bidirectional: 4, output: 3, power_in: 2, power_out: 1, no_connect: 0,
};

const DRIVING = new Set<PinType>(["output", "power_out", "passive", "tri_state", "bidirectional"]);
const DRIVING_POWER = new Set<PinType>(["power_out"]);
const DRIVEN = new Set<PinType>(["input", "power_in"]);

/** ElectricalPinTypeGetText. */
export const PIN_TYPE_TEXT: Record<PinType, string> = {
  input: "Input", output: "Output", bidirectional: "Bidirectional", tri_state: "Tri-state",
  passive: "Passive", free: "Free", unspecified: "Unspecified", power_in: "Power input",
  power_out: "Power output", open_collector: "Open collector", open_emitter: "Open emitter",
  no_connect: "Unconnected",
};

/**
 * KiCad's StrNumCmp (common/string_utils.cpp): runs of digits compare as
 * numbers ("R2" < "R10"); with ignoreCase, letters compare upper-cased.
 */
export function strNumCmp(a: string, b: string, ignoreCase = false): number {
  const digit = (c: string | undefined) => c !== undefined && c >= "0" && c <= "9";
  let i = 0, j = 0;
  while (i < a.length && j < b.length) {
    let c1: string = a[i]!, c2: string = b[j]!;
    if (digit(c1) && digit(c2)) {
      let n1 = 0, n2 = 0;
      do n1 = n1 * 10 + Number(a[i++]);
      while (i < a.length && digit(a[i]));
      do n2 = n2 * 10 + Number(b[j++]);
      while (j < b.length && digit(b[j]));
      if (n1 !== n2) return n1 < n2 ? -1 : 1;
      c1 = a[i] ?? "\0";
      c2 = b[j] ?? "\0";
    }
    if (ignoreCase ? c1.toUpperCase() !== c2.toUpperCase() : c1 !== c2) {
      const u1 = ignoreCase ? c1.toUpperCase() : c1, u2 = ignoreCase ? c2.toUpperCase() : c2;
      return u1 < u2 ? -1 : 1;
    }
    if (i < a.length) i++;
    if (j < b.length) j++;
  }
  if (i >= a.length && j < b.length) return -1;
  if (i < a.length && j >= b.length) return 1;
  return 0;
}

const stacked = (a: ErcPin, b: ErcPin) => a.symbolUuid === b.symbolUuid && a.sheetPath === b.sheetPath && pointKey(a.at) === pointKey(b.at);
const item = (p: ErcPin): ErcItem => ({ text: `${p.node.ref}.${p.node.pin}`, ref: p.node.ref, pin: p.node.pin, uuid: p.symbolUuid });

export function runErc(project: Project): ErcViolation[] {
  const { ercPins, ercLabels, ercNoConnects, danglingSheetPins } = computeNetlist(project);
  return [
    ...pinToPin(ercPins, poweredNets(project)),
    ...unconnectedPins(ercPins, danglingSheetPins),
    ...labelChecks(ercPins, ercLabels, ercNoConnects),
    ...hierarchyChecks(project),
    ...noConnectChecks(ercPins, ercLabels, ercNoConnects),
    ...offGrid(project),
    ...annotation(project),
    ...touchingPins(project, ercPins),
    ...powerLints(project).map((l): ErcViolation => ({ rule: l.rule, severity: "warning", message: l.message, sheetPath: l.sheetPath, at: l.at, items: [{ text: l.message.split(" is ")[0]!, uuid: l.uuid }, ...(l.other ? [{ text: "part", uuid: l.other }] : [])] })),
    ...dividerRails(ercPins, poweredNets(project)),
    ...noWire(project, ercPins),
  ];
}

const isResistorRef = (ref: string) => /^R\d/.test(ref);

/**
 * A supply rail made from resistors (batch 14 item 20, D0333): a net named by a power symbol whose only
 * sources are resistors whose other ends sit on two or more other power nets (a divider off +12V, or GND at the
 * middle of ±12V), while active parts' power inputs hang on it. A divider can't hold a rail up once
 * something draws current. Nets with a power output, a PWR_FLAG, the "powered" property, or any other
 * part on them (a connector brings power in) aren't flagged. Zhinü's own warning; KiCad has none.
 */
function dividerRails(all: ErcPin[], powered: Set<string>): ErcViolation[] {
  const out: ErcViolation[] = [];
  const byNet = group(all, (p) => p.net);
  const bySymbol = group(all, (p) => p.symbolUuid);
  for (const pins of byNet.values()) {
    const name = pins[0]!.netName;
    if (!name || powered.has(name) || !pins.some((p) => p.onPowerSymbol && p.globalPower)) continue;
    if (pins.some((p) => p.node.pinType === "power_out")) continue;
    const real = pins.filter((p) => !p.onPowerSymbol);
    const loads = real.filter((p) => p.node.pinType === "power_in");
    const resistors = real.filter((p) => isResistorRef(p.node.ref));
    const caps = real.filter((p) => /^C\d/.test(p.node.ref) && p.node.pinType === "passive");
    if (!loads.length || !resistors.length || loads.length + resistors.length + caps.length !== real.length) continue;
    // A divider: resistors to at least two other rails (one rail through a resistor is a pull-up, an LED's resistor, a filter).
    const others = new Set(resistors.flatMap((r) => (bySymbol.get(r.symbolUuid) ?? []).filter((o) => o.net !== r.net && (byNet.get(o.net) ?? []).some((x) => x.onPowerSymbol)).map((o) => o.net)));
    if (others.size < 2) continue;
    const refs = (xs: ErcPin[]) => [...new Set(xs.map((x) => x.node.ref))].sort((a, b) => strNumCmp(a, b));
    out.push({
      rule: "divider_rail", severity: "warning",
      message: `${name} is made by a resistor divider (${refs(resistors).join(", ")}) and feeds ${refs(loads).join(", ")}: a divider can't supply a load; use a regulator, or mark ${name} powered if it comes from outside`,
      sheetPath: loads[0]!.sheetPath, at: loads[0]!.at, items: [...refs(resistors).map((r) => ({ text: r, ref: r })), ...loads.map(item)],
    });
  }
  return out;
}

/**
 * Pins that join without a wire (D0163). Two pins at the same point are connected, as in KiCad
 * (connection_graph.cpp CONNECTION_GRAPH::updateItemConnectivity keys every pin, wire end, label
 * and junction by its point and connects the items found at one point, with no wire needed), so
 * Zhinü keeps the rule and warns instead: "U1.3 and R4.1 are connected only by touching (no
 * wire)", unless a wire end, label or junction is there too (then the drawing shows the join).
 * Pins of power symbols are left out: a GND or +5V symbol sitting on a pin is how KiCad
 * schematics are drawn. Also two parts at exactly the same position (stacked by mistake).
 * Pins of one part on one point are stacked pins (KiCad's), not a touch.
 */
function touchingPins(project: Project, all: ErcPin[]): ErcViolation[] {
  const out: ErcViolation[] = [];
  const insts = sheetInstances(project);
  const pathsOf = (file: string) => insts.filter((i) => i.file === file).map((i) => i.path);
  const shown = new Map<string, Set<string>>();
  for (const [file, doc] of Object.entries(project.sheets)) {
    const pts = new Set<string>([...doc.wires.flatMap((w) => [pointKey(w.a), pointKey(w.b)]), ...doc.labels.map((l) => pointKey(l.at)), ...doc.junctions.map((j) => pointKey(j)), ...doc.sheets.flatMap((sh) => sh.pins.map((p) => pointKey(p.at)))]);
    for (const path of pathsOf(file)) shown.set(path, pts);
  }
  const byPoint = group(all.filter((p) => !p.onPowerSymbol && !p.hidden), (p) => `${p.sheetPath}|${pointKey(p.at)}`);
  for (const pins of byPoint.values()) {
    const parts = new Set(pins.map((p) => p.symbolUuid));
    if (parts.size < 2 || shown.get(pins[0]!.sheetPath)?.has(pointKey(pins[0]!.at))) continue;
    const one = [...new Map(pins.map((p) => [p.symbolUuid, p])).values()];
    out.push({ rule: "pin_touch", severity: "warning", message: `${one.map((p) => `${p.node.ref}.${p.node.pin}`).join(" and ")} are connected only by touching (no wire)`, sheetPath: pins[0]!.sheetPath, at: pins[0]!.at, items: one.map(item) });
  }
  for (const inst of insts) {
    const doc = project.sheets[inst.file]!;
    const parts = doc.symbols.filter((x) => doc.libSymbols[x.libId]?.power === "none");
    for (const same of group(parts, (x) => pointKey(x.at)).values()) {
      if (same.length < 2) continue;
      const refs = same.map((x) => ({ ref: x.annotations.find((a) => a.path === inst.path)?.reference ?? x.fields["Reference"] ?? "?", uuid: x.uuid }));
      out.push({ rule: "same_position", severity: "warning", message: `${refs.map((r) => r.ref).join(" and ")} are at exactly the same position`, sheetPath: inst.path, at: same[0]!.at, items: refs.map((r) => ({ text: r.ref, ref: r.ref, uuid: r.uuid })) });
    }
  }
  return out;
}

/**
 * Joins at a pin end with no wire (D0359): a power symbol, label or sheet pin straight on a pin, so
 * the net has no wire to click (its card holds "Powered from outside", D0332). Part-to-part joins are
 * `pin_touch` already. One finding per sheet file (like powerLints); the fix is `stubFix`.
 */
function noWire(project: Project, all: ErcPin[]): ErcViolation[] {
  const out: ErcViolation[] = [];
  const seen = new Set<string>();
  for (const inst of sheetInstances(project)) {
    if (seen.has(inst.file)) continue;
    seen.add(inst.file);
    const doc = project.sheets[inst.file]!;
    const refOf = (u: string) => {
      const s = doc.symbols.find((x) => x.uuid === u);
      return s?.annotations.find((a) => a.path === inst.path)?.reference ?? s?.fields["Reference"] ?? "?";
    };
    for (const j of bareJoins(doc)) {
      if (j.items.every((c) => c.kind === "pin")) continue;
      const k = pointKey(j.at);
      const pin = all.find((p) => p.sheetPath === inst.path && pointKey(p.at) === k);
      const label = j.items.find((c) => c.kind === "label");
      const net = pin?.netName || (label ? doc.labels.find((l) => l.uuid === label.uuid)?.text : undefined) || "this net";
      const who = bareJoinText(doc, j, refOf);
      out.push({
        rule: "net_no_wire", severity: "warning", sheetPath: inst.path, at: j.at,
        message: `${who} join with no wire: net ${net} can't be clicked`,
        items: j.items.map((c) => (c.kind === "pin" ? { text: `${refOf(c.uuid)}.${c.pin}`, ref: refOf(c.uuid), ...(c.pin ? { pin: c.pin } : {}), uuid: c.uuid } : { text: c.kind === "label" ? "label" : c.kind === "sheetPin" ? `sheet pin ${c.pin}` : "power symbol", uuid: c.uuid })),
        ...(pin?.netName ? { net: pin.netName } : {}),
      });
    }
  }
  return out;
}

const LABEL_TEXT = { local: "label", global: "global label", hierarchical: "hierarchical label" } as const;
const labelItem = (l: ErcLabel): ErcItem => ({ text: `${LABEL_TEXT[l.kind]} ${l.text}`, ...(l.uuid ? { uuid: l.uuid } : {}) });
const group = <T>(xs: T[], key: (x: T) => string) => {
  const m = new Map<string, T[]>();
  for (const x of xs) m.set(key(x), [...(m.get(key(x)) ?? []), x]);
  return m;
};

/**
 * Labels that connect nothing (connection_graph.cpp ercCheckLabels): a label
 * touching no wire, pin or sheet pin; or one whose net reaches a single pin
 * (without a no-connect flag) or none.
 */
function labelChecks(pins: ErcPin[], labels: ErcLabel[], ncs: ErcNoConnect[]): ErcViolation[] {
  const out: ErcViolation[] = [];
  const pinsBySub = group(pins, (p) => p.subgraph), pinsByNet = group(pins, (p) => p.net);
  const ncSubs = new Set(ncs.map((n) => n.subgraph)), ncNets = new Set(ncs.map((n) => n.net));
  // FITTED: a label inside a sheet used more than once is reported once (kicad-cli does so).
  const seen = new Set<string>();
  const report = (l: ErcLabel) => {
    const key = l.uuid ?? `${l.kind}:${l.text}:${l.at.x},${l.at.y}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(l.kind === "global"
      ? { rule: "global_label_dangling", severity: "warning", message: "Global label not connected anywhere else in the schematic", sheetPath: l.sheetPath, at: l.at, items: [labelItem(l)] }
      : { rule: "label_dangling", severity: "error", message: "Label not connected to anything", sheetPath: l.sheetPath, at: l.at, items: [labelItem(l)] });
  };
  for (const sub of group(labels, (l) => l.subgraph).values()) {
    const dangling = sub.find((l) => l.dangling);
    if (dangling) {
      report(dangling);
      continue;
    }
    if ((pinsBySub.get(sub[0]!.subgraph) ?? []).length > 1) continue;
    const all = (pinsByNet.get(sub[0]!.net) ?? []).length;
    const nc = ncSubs.has(sub[0]!.subgraph) || ncNets.has(sub[0]!.net);
    if ((all === 1 && !nc) || all === 0) sub.forEach(report);
  }
  return out;
}

/**
 * Sheet pins without a hierarchical label of the same name inside, and
 * hierarchical labels without a sheet pin, for each copy of each sheet
 * (connection_graph.cpp ercCheckHierSheets).
 */
function hierarchyChecks(project: Project): ErcViolation[] {
  const out: ErcViolation[] = [];
  for (const inst of sheetInstances(project)) {
    const doc = project.sheets[inst.file]!;
    for (const box of doc.sheets) {
      // A multi-page cell's pins are the hierarchical labels on all its pages (D0461).
      const pages = cellPages(project, box.file);
      if (!pages.length) continue;
      const inside = new Set(pages.flatMap((pg) => pg.labels.filter((l) => l.kind === "hierarchical").map((l) => l.text)));
      const pinNames = new Set(box.pins.map((p) => p.name));
      for (const p of box.pins)
        if (!inside.has(p.name)) out.push({ rule: "hier_label_mismatch", severity: "error", message: `Sheet pin ${p.name} has no matching hierarchical label inside the sheet`, sheetPath: inst.path, at: p.at, items: [{ text: `sheet pin ${p.name}`, uuid: box.uuid }] });
      const seen = new Set<string>();
      pages.forEach((child, i) => {
        const childPath = `${inst.path}/${box.uuid}${i ? `/${pageSegment(child)}` : ""}`;
        for (const l of child.labels)
          if (l.kind === "hierarchical" && !pinNames.has(l.text) && !seen.has(l.text)) {
            seen.add(l.text);
            out.push({ rule: "hier_label_mismatch", severity: "error", message: `Hierarchical label ${l.text} has no matching sheet pin in the parent sheet`, sheetPath: childPath, at: l.at, items: [{ text: `hierarchical label ${l.text}`, ...(l.uuid ? { uuid: l.uuid } : {}) }] });
          }
      });
    }
  }
  return out;
}

/**
 * No-connect flags (connection_graph.cpp ercCheckNoConnects): on a net with
 * more than one pin (stacked pins count once), or touching nothing at all.
 * Flags on sheet pins, hierarchical labels and "no connect" pins are left alone.
 */
function noConnectChecks(pins: ErcPin[], labels: ErcLabel[], ncs: ErcNoConnect[]): ErcViolation[] {
  const out: ErcViolation[] = [];
  const pinsByNet = group(pins, (p) => p.net), labelsByNet = group(labels, (l) => l.net);
  for (const n of ncs) {
    if (n.onPort) continue;
    const net = pinsByNet.get(n.net) ?? [];
    const here = net.find((p) => p.sheetPath === n.sheetPath && pointKey(p.at) === pointKey(n.at));
    if (here?.node.pinType === "no_connect") continue;
    const unique: ErcPin[] = [];
    for (const p of net) if (!unique.some((u) => stacked(u, p))) unique.push(p);
    const mine = net.filter((p) => p.subgraph === n.subgraph);
    if (unique.length > 1) {
      const pin = mine.at(-1) ?? unique[0]!;
      out.push({ rule: "no_connect_connected", severity: "warning", message: "A pin with a “no connection” flag is connected", sheetPath: n.sheetPath, at: pin.at, items: [item(pin), { text: "no-connect" }] });
    } else if (!unique.length && !(labelsByNet.get(n.net) ?? []).length) {
      out.push({ rule: "no_connect_dangling", severity: "warning", message: "Unconnected “no connection” flag", sheetPath: n.sheetPath, at: n.at, items: [{ text: "no-connect" }] });
    }
  }
  return out;
}

/**
 * Wire ends and part pins off KiCad's 1.27 mm connection grid
 * (erc.cpp ERC_TESTER::TestOffGridEndpoints; once per sheet file, a part's
 * first off-grid pin only), in KiCad's integer units (0.1 µm).
 */
function offGrid(project: Project): ErcViolation[] {
  const out: ErcViolation[] = [];
  const GRID = 12700;
  const off = (p: Point) => Math.round(p.x * 1e4) % GRID !== 0 || Math.round(p.y * 1e4) % GRID !== 0;
  const insts = sheetInstances(project);
  for (const [file, doc] of Object.entries(project.sheets)) {
    // FITTED: for a sheet used more than once, kicad-cli names parts after the last copy.
    const path = insts.filter((i) => i.file === file).at(-1)?.path ?? "";
    // FITTED: bus entries aren't modelled yet, so their ends aren't checked, and
    // KiCad shows one marker where a bus entry and a wire end meet off-grid.
    for (const [list, what] of [[doc.wires, "wire"], [doc.buses, "bus"]] as const)
      for (const w of list) {
        const p = off(w.a) ? w.a : off(w.b) ? w.b : undefined;
        if (p) out.push({ rule: "endpoint_off_grid", severity: "warning", message: "Symbol pin or wire end off connection grid", sheetPath: path, at: p, items: [{ text: what, ...(w.uuid ? { uuid: w.uuid } : {}) }] });
      }
    for (const s of doc.symbols) {
      const lib = doc.libSymbols[s.libId];
      if (!lib) continue;
      const t = symbolTransform(s.rotation, s.mirror);
      for (const pin of lib.pins) {
        if ((pin.unit !== 0 && pin.unit !== s.unit) || (pin.bodyStyle !== 0 && pin.bodyStyle !== s.bodyStyle)) continue;
        const at = applyTransform(s.at, t, pin.at);
        if (!off(at)) continue;
        const ref = s.annotations.find((a) => a.path === path)?.reference ?? s.fields["Reference"] ?? "?";
        out.push({ rule: "endpoint_off_grid", severity: "warning", message: "Symbol pin or wire end off connection grid", sheetPath: path, at, items: [{ text: `${ref}.${pin.number}`, ref, pin: pin.number, uuid: s.uuid }] });
        break;
      }
    }
  }
  return out;
}

/**
 * Designators (ref_des.cpp SCH_REFERENCE_LIST::CheckAnnotation): the same
 * designator on two parts (same unit, or different unit counts or values),
 * and parts not annotated yet ("R?"; KiCad reports the first only).
 */
function annotation(project: Project): ErcViolation[] {
  const out: ErcViolation[] = [];
  const list: { ref: string; unit: number; units: number; value: string; uuid: string; path: string; at: Point }[] = [];
  for (const inst of sheetInstances(project)) {
    const doc = project.sheets[inst.file]!;
    for (const s of doc.symbols) {
      const a = s.annotations.find((x) => x.path === inst.path);
      const lib = doc.libSymbols[s.libId];
      if (!a || !lib || lib.power !== "none" || a.reference.startsWith("#")) continue;
      const units = Math.max(1, ...lib.pins.map((p) => p.unit), ...lib.graphics.map((g) => g.unit));
      list.push({ ref: a.reference, unit: a.unit, units, value: s.fields["Value"] ?? "", uuid: s.uuid, path: inst.path, at: s.at });
    }
  }
  const unannotated = list.find((x) => x.ref.endsWith("?"));
  if (unannotated) out.push({ rule: "unannotated", severity: "error", message: `Item not annotated: ${unannotated.ref}`, sheetPath: unannotated.path, at: unannotated.at, items: [{ text: unannotated.ref, ref: unannotated.ref, uuid: unannotated.uuid }] });
  list.sort((a, b) => strNumCmp(a.ref, b.ref) || a.unit - b.unit);
  for (let i = 0; i + 1 < list.length; i++) {
    const a = list[i]!, b = list[i + 1]!;
    if (a.ref !== b.ref || a.ref.endsWith("?")) continue;
    const why = a.unit === b.unit ? `Duplicate items ${a.ref}` : a.units !== b.units ? `Differing unit counts for item ${a.ref}` : a.value !== b.value ? `Different values for ${a.ref} (${a.value}, ${b.value})` : undefined;
    if (why) out.push({ rule: "duplicate_reference", severity: "error", message: why, sheetPath: a.path, at: a.at, items: [{ text: a.ref, ref: a.ref, uuid: a.uuid }, { text: b.ref, ref: b.ref, uuid: b.uuid }] });
  }
  return out;
}

/** `powered`: nets marked powered from outside (D0332): driven, as a PWR_FLAG's power output would make them. */
function pinToPin(all: ErcPin[], powered: Set<string> = new Set()): ErcViolation[] {
  const out: ErcViolation[] = [];
  const nets = new Map<string, ErcPin[]>();
  for (const p of all) nets.set(p.net, [...(nets.get(p.net) ?? []), p]);
  for (const group of nets.values()) {
    const pins = [...group].sort((a, b) => strNumCmp(a.node.ref, b.node.ref) || strNumCmp(a.node.pin, b.node.pin));
    const hasNoConnect = pins.some((p) => p.netNoConnect);
    const powerNet = pins.some((p) => p.node.pinType === "power_in");
    let needsDriver: ErcPin | undefined;
    let hasDriver = !!pins[0]?.netName && powered.has(pins[0].netName);
    const mismatches: [number, number, number][] = [];
    const weights = new Map<number, number>();
    pins.forEach((ref, i) => {
      const t = ref.node.pinType;
      if (DRIVEN.has(t)) {
        const nt = needsDriver?.node.pinType;
        if (!needsDriver || (needsDriver.hidden && !ref.hidden) || (powerNet !== (nt === "power_in") && powerNet === (t === "power_in"))) needsDriver = ref;
      }
      const drives = (x: PinType) => (powerNet ? DRIVING_POWER : DRIVING).has(x);
      hasDriver ||= drives(t);
      for (let j = i + 1; j < pins.length; j++) {
        const test = pins[j]!;
        if (stacked(ref, test)) continue;
        hasDriver ||= drives(test.node.pinType);
        const e = pinMap(t, test.node.pinType);
        if (e !== O) {
          mismatches.push([i, j, e]);
          weights.set(i, WEIGHT[t]);
          weights.set(j, WEIGHT[test.node.pinType]);
        }
      }
    });
    // One marker per pin, against its nearest conflicting pin, heaviest pin types first.
    const order = [...weights].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([i]) => i);
    for (const i of order) {
      if (!mismatches.length) break;
      const pin = pins[i]!;
      let nearest = -1, best = Infinity, err = O;
      const rest = mismatches.filter(([a, b, e]) => {
        if (a !== i && b !== i) return true;
        const o = a === i ? b : a, other = pins[o]!;
        if (other.sheetPath !== pin.sheetPath) {
          if (best === Infinity) (nearest = o), (err = e);
        } else {
          const d = Math.hypot(other.at.x - pin.at.x, other.at.y - pin.at.y);
          if (best === Infinity || d < best) (best = d), (nearest = o), (err = e);
        }
        return false;
      });
      mismatches.splice(0, mismatches.length, ...rest);
      if (nearest < 0) continue;
      const other = pins[nearest]!;
      out.push({
        rule: "pin_to_pin",
        severity: err === W ? "warning" : "error",
        message: `Pins of type ${PIN_TYPE_TEXT[pin.node.pinType]} and ${PIN_TYPE_TEXT[other.node.pinType]} are connected`,
        sheetPath: pin.sheetPath,
        at: pin.at,
        items: [item(pin), item(other)],
      });
    }
    if (needsDriver && !hasDriver && !hasNoConnect) {
      out.push({
        rule: powerNet ? "power_pin_not_driven" : "pin_not_driven",
        severity: "error",
        message: powerNet ? "Input Power pin not driven by any Output Power pins" : "Input pin not driven by any Output pins",
        sheetPath: needsDriver.sheetPath,
        at: needsDriver.at,
        items: [item(needsDriver)],
        ...(powerNet && needsDriver.netName ? { net: needsDriver.netName } : {}),
      });
    }
  }
  return out;
}

/**
 * A pin whose wires reach nothing else: no other pin (stacked pins don't
 * count), label or sheet pin, no no-connect flag, and its net isn't joined by
 * name. Pins of type "no connect" and "free" are exempt. Also sheet pins that
 * nothing touches.
 */
function unconnectedPins(all: ErcPin[], sheetPins: DanglingSheetPin[]): ErcViolation[] {
  const out: ErcViolation[] = [];
  const subs = new Map<string, ErcPin[]>();
  for (const p of all) subs.set(p.subgraph, [...(subs.get(p.subgraph) ?? []), p]);
  for (const pins of subs.values()) {
    const first = pins[0]!;
    if (first.subgraphNoConnect || first.subgraphHasDriver) continue;
    // FITTED: KiCad counts a second pin only if it isn't on a power symbol, and
    // its result then depends on item order; a PWR_FLAG sitting directly on a
    // pin is flagged (fixtures/kicad/no_connect_names), so we require two
    // non-power-symbol pins. Pins wired to GND etc. pass by the name rule below.
    const real = pins.filter((p) => !p.onPowerSymbol);
    if (real.some((a) => real.some((b) => a !== b && !stacked(a, b)))) continue;
    const pin = pins.find((p) => p.node.pinType === "power_in" && !p.globalPower) ?? real[0] ?? first;
    if (!pin.onPowerSymbol && pin.netNamed) continue;
    // FITTED: hidden power-input pins on normal symbols (legacy implicit
    // VCC/GND) join their net by name; KiCad's demos don't flag them.
    if (pin.globalPower && !pin.onPowerSymbol) continue;
    if (pin.node.pinType === "no_connect" || pin.node.pinType === "free") continue;
    out.push({ rule: "pin_not_connected", severity: "error", message: "Pin not connected", sheetPath: pin.sheetPath, at: pin.at, items: [item(pin)] });
  }
  for (const sp of sheetPins)
    out.push({ rule: "pin_not_connected", severity: "error", message: "Pin not connected", sheetPath: sp.sheetPath, at: sp.at, items: [{ text: `sheet pin ${sp.name}`, uuid: sp.sheetUuid }] });
  return out;
}

/**
 * What a note about this problem should point at (D0083): the pin, part,
 * sub-sheet box, label or wire it is about, so the note follows the object
 * and disappears with it. Only problems with no object of their own (a stray
 * no-connect flag) fall back to the spot on the sheet.
 */
export function ercAnchor(project: Pick<Project, "sheets">, v: ErcViolation): Anchor {
  const path = v.sheetPath;
  for (const it of v.items) {
    if (!it.uuid) continue;
    const id = it.uuid;
    for (const s of Object.values(project.sheets)) {
      if (s.symbols.some((x) => x.uuid === id)) return it.pin !== undefined ? { type: "pin", id, pin: it.pin, path } : { type: "symbol", id, path };
      if (s.sheets.some((x) => x.uuid === id)) return { type: "symbol", id, path };
      if (s.labels.some((x) => x.uuid === id)) return { type: "label", id, path };
      if (s.wires.some((x) => x.uuid === id) || s.buses.some((x) => x.uuid === id)) return { type: "wire", id, path };
    }
  }
  return { type: "point", at: v.at, path };
}
