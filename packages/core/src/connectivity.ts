/**
 * Connectivity engine: computes nets for a whole hierarchical project.
 *
 * Rules (matching KiCad's behaviour, checked against kicad-cli, D0014):
 * - Items at the same point connect (pins, wire ends, labels, junctions, sheet pins).
 * - Junctions connect anywhere along a wire, and so does a bus entry's wire end, as in KiCad's editor, whose
 *   clean-up breaks wires there (SCHEMATIC::BreakSegmentsOnJunctions); so do labels, unless something else
 *   (pin, wire end, sheet pin) is at the label's exact spot. Pins and wire ends
 *   only connect at wire ends (a T-join needs a junction, as in KiCad).
 * - Two wires that merely cross do not connect unless a junction is there.
 * - kicad-cli differs on an *unbroken* wire through a junction or a bus entry's wire end: it runs the same clean-up
 *   with no editor, so SCHEMATIC::BreakSegment never adds the far piece, which is dropped. KiCad's editor saves
 *   wires broken, and Zhinü's export writes them broken (export.ts), so the two agree on every file KiCad reads
 *   (fixtures/kicad/wire_breaks; tests/kicad-oracle/oracle.test.ts checks the unbroken form).
 * - Local labels connect by name within one sheet instance; global labels and
 *   global power symbols connect by name across the whole project.
 * - Hierarchical labels connect to the matching sheet pin on the parent sheet,
 *   and to local labels with the same name on their own sheet.
 * - Power symbols (power-input pin) join the global net named by their Value;
 *   hidden power-input pins on normal symbols join the net named after the pin.
 *   PWR_FLAG (power-output pin) does not connect by name.
 * - Each instance of a reused sheet is separate (its own path and designators).
 * - A symbol with a schematic behind it (`Zhinu_Schematic`, D0166) is a sub-sheet like a sheet box:
 *   its pins (wherever they are drawn) join the hierarchical labels of the same name inside, and
 *   aren't netlist nodes themselves. Zhinü's own model; KiCad gets a sheet box on export.
 * - A cell may have several pages (D0461): each page of each instance is its own sheet instance (points
 *   on two pages never touch), but local labels, hierarchical labels and local power symbols are scoped
 *   to the cell's instance, so the same name on two pages of one instance is one net and two instances
 *   stay separate. Placing a cell places all its pages; net names don't show the page. Zhinü's own
 *   model; KiCad gets one sub-sheet per extra page on export (pages.ts adaptPages).
 * - A connector pin (a pin with `members`, D0508) is not a netlist node: each member is, as the pin KiCad export
 *   writes for it. A wire whose ends touch connector pins (a bundle line, bundles.ts) joins member i of every
 *   connector pin on it to member i of the others when they all have the same width, and names each member's net
 *   by the line's bus label (`A1_J1{P1 …}` → /A1_J1.P1) or, without one, `<ref>_<pin>{P<contact> …}` of its first end.
 *   Widths that differ, or a single pin on the line, join nothing and are reported. Zhinü's own model; KiCad gets the
 *   expanded form (one pin per member, a bus, bus entries and the member labels), whose netlist is the same
 *   (fixtures/kicad/bundle-link, checked against kicad-cli).
 */
import { busMatchKeys, busMembers, isBusName } from "./buses.ts";
import { bundleLineLabel, bundleLineProblem, bundleLines, isBundlePin, memberPin } from "./bundles.ts";
import { applyTransform, onSegment, pointKey, snap, symbolTransform } from "./geometry.ts";
import { busEntryEnd } from "./junctions.ts";
import type { LibPin, LibSymbol, Point, Project, SheetDoc, SymbolInstance } from "./model.ts";
import { cellPages, pageSegment } from "./pages.ts";
import { childSheets, schematicOf, symbolViews } from "./symbol-views.ts";

/** A pin occurrence in the netlist: designator + pin number, e.g. "R1.2". */
export interface NetNode {
  ref: string;
  pin: string;
  pinName: string;
  pinType: LibPin["type"];
}

export interface Net {
  /** Net name, identical to KiCad's. */
  name: string;
  nodes: NetNode[];
  /** Named by a power symbol or power pin (GND, +5V, …). */
  power: boolean;
}

export interface SheetInstance {
  path: string;
  file: string;
  /** Path of the parent instance, and the sheet symbol that placed this one (a sheet box, or a symbol with a schematic behind it, D0166). */
  parent?: { path: string; sheetUuid: string };
  /** Placed by a symbol with a schematic behind it, not a sheet box (D0166). */
  viaSymbol?: true;
  /**
   * An extra page of a multi-page cell (D0461): `cell` is the path of the cell's instance (its first
   * page's instance, which is also `parent.path`), `n` the page number. `parent.sheetUuid` is the
   * page's segment (pages.ts pageSegment), not a sheet box of the first page.
   */
  page?: { cell: string; n: number };
}

class UnionFind {
  private parent = new Map<string, string>();
  /** Tree sizes (roots only): the smaller tree goes under the bigger, so finds stay short (e15, D0487). */
  private size = new Map<string, number>();
  find(a: string): string {
    let p = this.parent.get(a);
    if (p === undefined) {
      this.parent.set(a, a);
      return a;
    }
    if (p === a) return a;
    let root = p;
    for (let q = this.parent.get(root)!; q !== root; q = this.parent.get(root)!) root = q;
    // Path compression
    for (let cur = a; cur !== root; ) {
      const next: string = this.parent.get(cur)!;
      this.parent.set(cur, root);
      cur = next;
    }
    return root;
  }
  union(a: string, b: string): void {
    const ra = this.find(a), rb = this.find(b);
    if (ra === rb) return;
    const sa = this.size.get(ra) ?? 1, sb = this.size.get(rb) ?? 1;
    if (sa > sb) (this.parent.set(rb, ra), this.size.set(ra, sa + sb));
    else (this.parent.set(ra, rb), this.size.set(rb, sa + sb));
  }
}

export function sheetInstances(project: Project): SheetInstance[] {
  const root = project.sheets[project.rootFile];
  if (!root) throw new Error(`Root sheet not loaded: ${project.rootFile}`);
  const out: SheetInstance[] = [];
  // One page: its instance, then what it places.
  const walkPage = (doc: SheetDoc, path: string, files: string[]) => {
    for (const s of doc.sheets) {
      const child = project.sheets[s.file];
      if (!child) throw new Error(`Sheet file not loaded: ${s.file}`);
      walk(child, `${path}/${s.uuid}`, { path, sheetUuid: s.uuid }, [...files, s.file]);
    }
    // Symbols with a schematic behind them (D0166); one that would contain itself is left a plain symbol.
    for (const v of symbolViews(doc, project)) if (!files.includes(v.file)) walk(project.sheets[v.file]!, `${path}/${v.symbol.uuid}`, { path, sheetUuid: v.symbol.uuid }, [...files, v.file], true);
  };
  // One cell instance: its first page at `path`, its extra pages under it (D0461).
  const walk = (doc: SheetDoc, path: string, parent: SheetInstance["parent"] | undefined, files: string[], viaSymbol = false) => {
    out.push({ path, file: doc.file, ...(parent ? { parent } : {}), ...(viaSymbol ? { viaSymbol: true as const } : {}) });
    const pages = cellPages(project, doc.file);
    const all = [...files, ...pages.map((d) => d.file)];
    walkPage(doc, path, all);
    pages.slice(1).forEach((pg, i) => {
      const seg = pageSegment(pg);
      const pagePath = `${path}/${seg}`;
      out.push({ path: pagePath, file: pg.file, parent: { path, sheetUuid: seg }, ...(viaSymbol ? { viaSymbol: true as const } : {}), page: { cell: path, n: i + 2 } });
      walkPage(pg, pagePath, all);
    });
  };
  walk(root, `/${root.uuid}`, undefined, [root.file]);
  return out;
}

interface PlacedPin {
  node: NetNode;
  at: Point;
  lib: LibPin;
  symbol: SymbolInstance;
  libSym: LibSymbol;
  /** A member of a connector pin (D0508): the connector pin's number and the member's index. Not joined at `at`. */
  member?: { pin: string; index: number };
}

function placedPins(doc: SheetDoc, path: string, warnings: string[], views: Set<string> = new Set()): PlacedPin[] {
  const out: PlacedPin[] = [];
  for (const sym of doc.symbols) {
    // A symbol with a schematic behind it: its pins are sub-sheet pins, not part pins (D0166).
    if (views.has(sym.uuid)) continue;
    const ann = sym.annotations.find((a) => a.path === path);
    if (!ann) {
      warnings.push(`Symbol ${sym.uuid} (${sym.libId}) has no annotation for sheet path ${path}`);
      continue;
    }
    const lib = doc.libSymbols[sym.libId];
    if (!lib) {
      warnings.push(`Missing library symbol ${sym.libId}`);
      continue;
    }
    const t = symbolTransform(sym.rotation, sym.mirror);
    for (const pin of lib.pins) {
      if (pin.unit !== 0 && pin.unit !== ann.unit) continue;
      if (pin.bodyStyle !== 0 && pin.bodyStyle !== sym.bodyStyle) continue;
      if (isBundlePin(pin)) {
        // A connector pin (D0508): its members are the netlist's pins, joined by bundle lines, not by where they are.
        const at = applyTransform(sym.at, t, pin.at);
        pin.members!.forEach((m, index) => {
          const mp = memberPin(pin, index);
          out.push({ node: { ref: ann.reference, pin: m.number, pinName: m.name, pinType: mp.type }, at, lib: mp, symbol: sym, libSym: lib, member: { pin: pin.number, index } });
        });
        continue;
      }
      out.push({
        node: { ref: ann.reference, pin: pin.number, pinName: pin.name, pinType: pin.type },
        at: applyTransform(sym.at, t, pin.at),
        lib: pin,
        symbol: sym,
        libSym: lib,
      });
    }
  }
  return out;
}

const isPowerRef = (ref: string) => ref.startsWith("#");

/** "/" separates sheet levels in net names, so KiCad writes a "/" inside a name as "{slash}". */
const esc = (s: string) => s.replace(/\//g, "{slash}");

export interface NetlistResult {
  nets: Net[];
  /** Net name of each wire, label and pin, keyed "<sheet path>|<uuid>" (pins: "<path>|<symbol uuid>|<pin>"). */
  itemNets: Map<string, string>;
  /** Member nets carried by each bus wire and bus label, keyed "<sheet path>|<uuid>" (D0089). */
  busNets: Map<string, string[]>;
  warnings: string[];
  /** Every pin (power symbols too), for the electrical rules check (erc.ts). */
  ercPins: ErcPin[];
  ercLabels: ErcLabel[];
  ercNoConnects: ErcNoConnect[];
  danglingSheetPins: DanglingSheetPin[];
}

/**
 * A pin as the electrical rules check sees it. KiCad (connection_graph.cpp)
 * checks some rules per *subgraph*: the items joined by wires on one sheet,
 * before labels and power names merge them into nets.
 */
export interface ErcPin {
  node: NetNode;
  at: Point;
  sheetPath: string;
  symbolUuid: string;
  /** Pin on a power symbol (GND, +5V, PWR_FLAG). */
  onPowerSymbol: boolean;
  hidden: boolean;
  /** Connects by name (power symbol pin, or hidden power-input pin). */
  globalPower: boolean;
  /** Net id (same id = same net). */
  net: string;
  /** The net's name (as `nets` names it; "" for a pin-less name). */
  netName: string;
  /** Subgraph id (same id = joined by wires on the same sheet). */
  subgraph: string;
  /** The subgraph also holds a label or sheet pin. */
  subgraphHasDriver: boolean;
  subgraphNoConnect: boolean;
  netNoConnect: boolean;
  /** The net is named by a label, sheet pin or power name (it connects by name). */
  netNamed: boolean;
}

/** A label as the electrical rules check sees it (connection_graph.cpp ercCheckLabels). */
export interface ErcLabel {
  kind: "local" | "global" | "hierarchical";
  text: string;
  at: Point;
  uuid?: string;
  sheetPath: string;
  net: string;
  subgraph: string;
  /** Nothing (pin, wire, sheet pin) at its spot (SCH_LABEL_BASE::IsDangling). */
  dangling: boolean;
}

/** A no-connect flag as the electrical rules check sees it. */
export interface ErcNoConnect {
  at: Point;
  sheetPath: string;
  net: string;
  subgraph: string;
  /** It sits on a sheet pin or a hierarchical label (KiCad doesn't check those). */
  onPort: boolean;
}

/** A sheet pin (on the parent sheet) that nothing touches. */
export interface DanglingSheetPin {
  sheetPath: string;
  sheetUuid: string;
  name: string;
  at: Point;
}

/**
 * "Is this point on any of these wires?" without a scan of every wire: vertical wires by their x, horizontal
 * by their y (on the snapped grid, as onSegment compares), others in a short list (e15, D0487).
 */
function segmentIndex(wires: readonly { a: Point; b: Point }[]) {
  const byX = new Map<number, { a: Point; b: Point }[]>(), byY = new Map<number, { a: Point; b: Point }[]>(), other: { a: Point; b: Point }[] = [];
  for (const w of wires) {
    const ax = snap(w.a.x), bx = snap(w.b.x), ay = snap(w.a.y), by = snap(w.b.y);
    if (ax === bx) (byX.get(ax) ?? byX.set(ax, []).get(ax)!).push(w);
    else if (ay === by) (byY.get(ay) ?? byY.set(ay, []).get(ay)!).push(w);
    else other.push(w);
  }
  return {
    some: (p: Point) =>
      (byX.get(snap(p.x)) ?? []).some((w) => onSegment(p, w.a, w.b)) || (byY.get(snap(p.y)) ?? []).some((w) => onSegment(p, w.a, w.b)) || other.some((w) => onSegment(p, w.a, w.b)),
  };
}

/** Build one page instance's graph (InstanceGraph): the body of the netlist's loop over instances. */
function instanceGraph(doc: SheetDoc, inst: SheetInstance, scope: string, prefix: string, kids: ReturnType<typeof childSheets>, aliases: Record<string, string[]>): InstanceGraph {
  const g: InstanceGraph = { warnings: [], joins: [], names: [], pins: [], itemKeys: [], busItemKeys: [], labelKeys: [], ncKeys: [], drivers: [], noConnects: [], danglingSheetPins: [] };
  /** Wire-only connections on this page: KiCad's subgraphs (for ERC, and the design-wide pass's nodes). */
  const phys = new UnionFind();
  /** Joins to names, recorded with local keys; resolved to subgraph roots once the page is done. */
  const ext: [string, string][] = [];
  const names: [string, string, Priority][] = [];
  const addName = (key: string, name: string, prio: Priority) => void names.push([key, name, prio]);
  const ufLike = { union: (a: string, b: string) => void ext.push([a, b]) };
  const drivers: string[] = [], ncs: string[] = [];
  const pinKeys0: [string, PlacedPin, boolean][] = [];
  const P = (p: Point) => `${inst.path}|p:${pointKey(p)}`;
  const views = new Set(kids.slice(doc.sheets.length).map((s) => s.uuid));
  for (const s of doc.symbols) if (schematicOf(s) && !views.has(s.uuid)) g.warnings.push(`${s.fields["Reference"] ?? s.uuid}: its schematic ${schematicOf(s)} isn't in the design (or would contain itself), so it is a plain part`);

  // Pins
  const pins = placedPins(doc, inst.path, g.warnings, views);
  const pinPoints = pins.map((pp) => pp.at);
  /** Connector pins' members (D0508): "<symbol uuid>|<connector pin>|<index>" → the member's pin key. */
  const memberKeys = new Map<string, string>();
  pins.forEach((pp, i) => {
    const pinKey = `${inst.path}|pin:${pp.symbol.uuid}:${pp.node.pin}:${i}`;
    if (pp.member) {
      phys.find(pinKey);
      memberKeys.set(`${pp.symbol.uuid}|${pp.member.pin}|${pp.member.index}`, pinKey);
    } else phys.union(pinKey, P(pp.at));
    const lib = doc.libSymbols[pp.symbol.libId]!;
    // Global power connection (KiCad's SCH_PIN::IsGlobalPower): a power-input
    // pin on a power symbol, or a hidden power-input pin on a normal symbol
    // (legacy implicit VCC/GND pins). Power symbols name the net by their
    // Value; PWR_FLAG has a power-*output* pin, so it doesn't connect by name.
    if (pp.lib.type === "power_in" && (lib.power !== "none" || pp.lib.hidden)) {
      const net = lib.power !== "none" ? (pp.symbol.fields["Value"] ?? pp.node.pinName) : pp.node.pinName;
      const k = lib.power === "local" ? `${scope}|label:${net}` : `global:${net}`;
      ufLike.union(pinKey, k);
      addName(k, lib.power === "local" ? `${prefix}${esc(net)}` : esc(net), lib.power === "local" ? Priority.LocalPowerPin : Priority.GlobalPowerPin);
    }
    // Pins of power symbols / flags (#PWR, #FLG) never name a net.
    if (lib.power === "none" && !isPowerRef(pp.node.ref)) addName(pinKey, pinNetName(pp, lib, false), Priority.Pin);
    pinKeys0.push([pinKey, pp, !isPowerRef(pp.node.ref)]);
    g.itemKeys.push([`${inst.path}|${pp.symbol.uuid}|${pp.node.pin}`, pinKey]);
  });

  // Labels (bus labels are handled with the buses below)
  const pinKeys = new Set(pinPoints.map(pointKey));
  const sheetPinKeys = new Set(kids.flatMap((sh) => sh.pins.map((sp) => pointKey(sp.at))));
  // A bus entry's wire end counts too (it is a wire-layer item: SCH_BUS_WIRE_ENTRY, LAYER_WIRE).
  const entryEnds = new Set((doc.busEntries ?? []).map((e) => pointKey(busEntryEnd(e))));
  const wireIdx = segmentIndex(doc.wires);
  const onSomething = (p: Point) => pinKeys.has(pointKey(p)) || sheetPinKeys.has(pointKey(p)) || entryEnds.has(pointKey(p)) || wireIdx.some(p);
  for (const l of doc.labels) {
    if (isBusName(l.text)) continue;
    g.labelKeys.push([{ kind: l.kind, text: l.text, at: l.at, ...(l.uuid ? { uuid: l.uuid } : {}), sheetPath: inst.path, dangling: !onSomething(l.at) }, P(l.at)]);
    if (l.uuid) g.itemKeys.push([`${inst.path}|${l.uuid}`, P(l.at)]);
    const k =
      l.kind === "global"
        ? `global:${l.text}`
        : l.kind === "local"
          ? `${scope}|label:${l.text}`
          : `${scope}|hier:${l.text}`;
    ufLike.union(P(l.at), k);
    drivers.push(P(l.at));
    // Hierarchical and local labels with the same name on a sheet are the same net.
    if (l.kind === "hierarchical") ufLike.union(k, `${scope}|label:${l.text}`);
    if (l.kind === "global") addName(k, esc(l.text), Priority.Global);
    else addName(k, `${prefix}${esc(l.text)}`, l.kind === "local" ? Priority.LocalLabel : Priority.HierLabel);
  }

  // Child sheet pins connect to the child's hierarchical labels
  for (const s of kids) {
    const childPath = `${inst.path}/${s.uuid}`;
    for (const sp of s.pins) {
      if (isBusName(sp.name)) continue;
      ufLike.union(P(sp.at), `${childPath}|hier:${sp.name}`);
      drivers.push(P(sp.at));
      addName(P(sp.at), `${prefix}${esc(sp.name)}`, Priority.SheetPin);
    }
  }

  // Wires join their two ends. Points in the *middle* of a wire connect only
  // for junctions, bus entries' wire ends, and labels that have nothing else at
  // their exact spot (a label sitting on a pin attaches to the pin, not to a wire
  // running through it). Pins and other wire ends must meet a wire end: KiCad needs
  // a junction for a T-join. Junctions and entry ends join as in KiCad's editor,
  // whose clean-up breaks wires there (schematic.cpp CleanUp → BreakSegmentsOnJunctions);
  // connection_graph.cpp itself joins only at exact connection points. Verified against
  // kicad-cli on files saved broken, as KiCad saves them (fixtures/kicad orientations,
  // label_on_wire, wire_breaks; see the header for an unbroken wire in kicad-cli).
  const occupied = new Set<string>([
    ...pinPoints.map(pointKey),
    ...doc.wires.flatMap((w) => [pointKey(w.a), pointKey(w.b)]),
    ...kids.flatMap((s) => s.pins.map((sp) => pointKey(sp.at))),
  ]);
  const midpointItems: Point[] = [
    ...doc.junctions,
    ...(doc.busEntries ?? []).map(busEntryEnd),
    ...doc.labels.filter((l) => !isBusName(l.text)).map((l) => l.at).filter((p) => !occupied.has(pointKey(p))),
  ];
  // Midpoint items by their grid line, so a straight wire looks only along its own line (e15, D0487).
  const byX = new Map<number, Point[]>(), byY = new Map<number, Point[]>();
  for (const p of midpointItems) {
    (byX.get(snap(p.x)) ?? byX.set(snap(p.x), []).get(snap(p.x))!).push(p);
    (byY.get(snap(p.y)) ?? byY.set(snap(p.y), []).get(snap(p.y))!).push(p);
  }
  for (const w of doc.wires) {
    if (w.uuid) g.itemKeys.push([`${inst.path}|${w.uuid}`, P(w.a)]);
    phys.union(P(w.a), P(w.b));
    const ax = snap(w.a.x), bx = snap(w.b.x), ay = snap(w.a.y), by = snap(w.b.y);
    const near = ax === bx ? (byX.get(ax) ?? []) : ay === by ? (byY.get(ay) ?? []) : midpointItems;
    for (const p of near) if (onSegment(p, w.a, w.b)) phys.union(P(w.a), P(p));
  }

  // Bundle lines (D0508): member i of each connector pin on the line joins member i of the others, named as the
  // member labels KiCad export writes for it (bundles.ts expandBundles), so both forms give the same netlist.
  const lines = bundleLines(doc);
  if (lines.length) {
    const refOf = (s: SymbolInstance) => s.annotations.find((a) => a.path === inst.path)?.reference ?? s.fields["Reference"] ?? "";
    for (const line of lines) {
      const problem = bundleLineProblem(line, refOf, aliases);
      if (problem) {
        g.warnings.push(`Connector pins: ${problem}`);
        continue;
      }
      if (line.ends.length < 2) continue;
      const lab = bundleLineLabel(line, refOf, aliases)!;
      const firstKeys: string[] = [];
      lab.members.forEach((m, i) => {
        const keys = line.ends.map((e) => memberKeys.get(`${e.symbol.uuid}|${e.pin.number}|${i}`)).filter((k): k is string => !!k);
        if (!keys.length) return;
        for (const k of keys.slice(1)) phys.union(keys[0]!, k);
        const name = `${scope}|label:${m}`;
        ufLike.union(keys[0]!, name);
        addName(name, `${prefix}${esc(m)}`, Priority.LocalLabel);
        drivers.push(keys[0]!);
        firstKeys.push(name);
      });
      for (const wi of line.wires) {
        const w = doc.wires[wi]!;
        if (w.uuid) g.busItemKeys.push([`${inst.path}|${w.uuid}`, firstKeys]);
      }
    }
  }

  // No-connect flags: a net carrying one is named "unconnected-(…)".
  doc.noConnects.forEach((n, i) => {
    const k = `${inst.path}|nc:${i}`;
    phys.union(k, P(n));
    ncs.push(k);
    const port = kids.some((sh) => sh.pins.some((sp) => pointKey(sp.at) === pointKey(n))) || doc.labels.some((l) => l.kind === "hierarchical" && pointKey(l.at) === pointKey(n));
    g.ncKeys.push([{ at: n, sheetPath: inst.path, onPort: port }, k]);
  });

  // Sheet pins with nothing at their spot (KiCad: SCH_SHEET_PIN::IsDangling).
  const touched = new Set<string>([
    ...pinPoints.map(pointKey),
    ...doc.wires.flatMap((w) => [pointKey(w.a), pointKey(w.b)]),
    ...doc.buses.flatMap((w) => [pointKey(w.a), pointKey(w.b)]),
    ...entryEnds,
    ...doc.labels.map((l) => pointKey(l.at)),
    ...doc.noConnects.map(pointKey),
  ]);
  for (const s of kids)
    for (const sp of s.pins)
      if (!touched.has(pointKey(sp.at)))
        g.danglingSheetPins.push({ sheetPath: inst.path, sheetUuid: s.uuid, name: sp.name, at: sp.at });

  connectBuses(doc, inst, scope, prefix, aliases, ufLike, addName, g.busItemKeys);

  // Local keys (this page's points, pins, flags) become their subgraph's root; name keys stay.
  const local = `${inst.path}|`;
  const isLocal = (k: string) => k.startsWith(local) && (k.startsWith(`${local}p:`) || k.startsWith(`${local}pin:`) || k.startsWith(`${local}nc:`));
  const r = (k: string) => (isLocal(k) ? phys.find(k) : k);
  g.joins = ext.map(([a, b]) => [r(a), r(b)]);
  g.names = names.map(([k, n, p]) => [r(k), n, p]);
  g.pins = pinKeys0.map(([k, pp, net]) => [phys.find(k), pp, net]);
  g.itemKeys = g.itemKeys.map(([item, k]) => [item, phys.find(k)]);
  g.labelKeys = g.labelKeys.map(([l, k]) => [l, phys.find(k)]);
  g.ncKeys = g.ncKeys.map(([n, k]) => [n, phys.find(k)]);
  g.drivers = drivers.map((k) => phys.find(k));
  g.noConnects = ncs.map((k) => phys.find(k));
  return g;
}

/**
 * One page instance's own wiring (e15, D0487): what joins on this page by wires, pins, junctions, no-connect
 * flags (KiCad's subgraphs, connection_graph.cpp), and what it hands to the whole design: joins to label,
 * power and hierarchy names, naming candidates, the items whose nets are asked for. Keys local to the page
 * are already replaced by their subgraph's root, so the design-wide pass joins subgraphs, not points.
 */
interface InstanceGraph {
  warnings: string[];
  /** Joins for the design-wide union-find (subgraph roots and name keys). */
  joins: [string, string][];
  names: [string, string, Priority][];
  /** Every pin: its subgraph, the pin, whether it is a netlist pin (not on a power symbol / flag). */
  pins: [string, PlacedPin, boolean][];
  itemKeys: [string, string][];
  busItemKeys: [string, string[]][];
  labelKeys: [Omit<ErcLabel, "net" | "subgraph">, string][];
  ncKeys: [Omit<ErcNoConnect, "net" | "subgraph">, string][];
  /** Subgraphs holding a label or sheet pin, and those holding a no-connect flag. */
  drivers: string[];
  noConnects: string[];
  danglingSheetPins: DanglingSheetPin[];
}

/**
 * Keeps each page instance's graph between netlists of the same design (e15, D0487: connectivity near the
 * edit). Keyed by the page object: give it only designs whose pages are replaced, not changed in place, when
 * edited (the engine's and the session's states, immer); an edit then rebuilds only the pages it touched.
 * Each page keeps only the graphs its instances used in the newest netlist (a renamed box, a new alias or a
 * reused page's instances add entries; the old ones go).
 */
export class NetlistCache {
  graphs = new WeakMap<SheetDoc, Map<string, InstanceGraph>>();
}

export function computeNetlist(project: Project, cache: NetlistCache = new NetlistCache()): NetlistResult {
  const warnings: string[] = [];
  const uf = new UnionFind();
  const instances = sheetInstances(project);
  const instancePaths = new Set(instances.map((i) => i.path));
  const aliases: Record<string, string[]> = {};
  for (const d of Object.values(project.sheets)) Object.assign(aliases, d.busAliases ?? {});
  const aliasSig = JSON.stringify(aliases);
  const netPins: [string, PlacedPin][] = []; // [subgraph, pin]: netlist pins
  const allPins: [string, PlacedPin, string][] = []; // [subgraph, pin, sheet path], power symbols / flags too
  const noConnectKeys: string[] = [];
  const danglingSheetPins: DanglingSheetPin[] = [];
  const labelKeys: [Omit<ErcLabel, "net" | "subgraph">, string][] = [];
  const ncKeys: [Omit<ErcNoConnect, "net" | "subgraph">, string][] = [];
  /** [item key, union-find key] for wires, labels and pins, resolved to net names at the end. */
  const itemKeys: [string, string][] = [];
  /** [item key, union-find keys of its members] for bus wires and bus labels. */
  const busItemKeys: [string, string[]][] = [];
  /** Naming candidates ("drivers") attached to uf nodes. */
  const names = new Map<string, Driver[]>();
  const physDrv = new Set<string>(), physNc = new Set<string>();
  /** The graphs each page's instances used in this netlist: the cache keeps only those. */
  const used = new Map<Map<string, InstanceGraph>, Set<string>>();

  for (const inst of instances) {
    const doc = project.sheets[inst.file]!;
    const prefix = sheetPrefix(project, instances, inst);
    // Labels are scoped to the cell's instance: the same for every page of it (D0461).
    const scope = inst.page?.cell ?? inst.path;
    // Sheet boxes and symbols with a schematic behind them (D0166) that are sub-sheets here.
    const kids = childSheets(doc, project, inst.path).filter((s) => instancePaths.has(`${inst.path}/${s.uuid}`));
    const sig = [inst.path, scope, prefix, aliasSig, ...kids.map((k) => `${k.uuid}\u0001${k.name}\u0001${k.pins.map((p) => `${p.name}@${pointKey(p.at)}`).join("\u0002")}`)].join("\u0000");
    let byDoc = cache.graphs.get(doc);
    if (!byDoc) cache.graphs.set(doc, (byDoc = new Map()));
    let g = byDoc.get(sig);
    if (!g) byDoc.set(sig, (g = instanceGraph(doc, inst, scope, prefix, kids, aliases)));
    const u = used.get(byDoc);
    if (u) u.add(sig);
    else used.set(byDoc, new Set([sig]));
    warnings.push(...g.warnings);
    for (const [a, b] of g.joins) uf.union(a, b);
    for (const [key, name, prio] of g.names) {
      const list = names.get(key);
      if (list) list.push({ name, prio });
      else names.set(key, [{ name, prio }]);
    }
    for (const [sub, pp, netlistPin] of g.pins) {
      allPins.push([sub, pp, inst.path]);
      if (netlistPin) netPins.push([sub, pp]);
    }
    itemKeys.push(...g.itemKeys);
    busItemKeys.push(...g.busItemKeys);
    labelKeys.push(...g.labelKeys);
    ncKeys.push(...g.ncKeys);
    noConnectKeys.push(...g.noConnects);
    for (const d of g.drivers) physDrv.add(d);
    for (const n of g.noConnects) physNc.add(n);
    danglingSheetPins.push(...g.danglingSheetPins);
  }
  for (const [byDoc, sigs] of used) for (const sig of byDoc.keys()) if (!sigs.has(sig)) byDoc.delete(sig);

  // Group pins by net
  const groups = new Map<string, PlacedPin[]>();
  for (const [key, pp] of netPins) {
    const root = uf.find(key);
    const g = groups.get(root);
    if (g) g.push(pp);
    else groups.set(root, [pp]);
  }
  const everyPin = new Map<string, PlacedPin[]>();
  for (const [key, pp] of allPins) {
    const root = uf.find(key);
    const g = everyPin.get(root);
    if (g) g.push(pp);
    else everyPin.set(root, [pp]);
  }
  const ncRoots = new Set(noConnectKeys.map((k) => uf.find(k)));
  const best = new Map<string, Driver>();
  for (const [key, list] of names) {
    const root = uf.find(key);
    for (const n of list) {
      const cur = best.get(root);
      if (!cur || betterDriver(n, cur)) best.set(root, n);
    }
  }

  const nets: Net[] = [];
  const rootName = new Map<string, string>();
  for (const [root, pins] of groups) {
    const nodes = pins.map((p) => p.node).sort(compareNodes);
    const driver = best.get(root)!;
    let name = driver.name;
    if (driver.prio === Priority.Pin) {
      // Only pins name this net. KiCad (connection_graph.cpp) names it
      // "unconnected-(…)" if the net carries a no-connect flag, or if it has a
      // single driver item (one pin; power-flag pins count too).
      const unconnected = ncRoots.has(root) || (everyPin.get(root) ?? pins).length === 1;
      const named = pins
        .filter((p) => !isPowerRef(p.node.ref))
        .map((p) => ({ name: pinNetName(p, p.libSym, unconnected), prio: Priority.Pin }));
      name = named.reduce((a, b) => (betterDriver(b, a) ? b : a)).name;
    }
    nets.push({ name, nodes, power: driver.prio === Priority.GlobalPowerPin || driver.prio === Priority.LocalPowerPin });
    rootName.set(root, name);
  }
  nets.sort((a, b) => compareNodes(a.nodes[0]!, b.nodes[0]!));
  // Nets with no pins (e.g. a dangling wire) still get their best driver's name.
  for (const [root, d] of best) if (!rootName.has(root) && d.prio !== Priority.Pin) rootName.set(root, d.name);
  const itemNets = new Map<string, string>();
  for (const [item, key] of itemKeys) {
    const name = rootName.get(uf.find(key));
    if (name) itemNets.set(item, name);
  }
  const busNets = new Map<string, string[]>();
  for (const [item, keys] of busItemKeys) busNets.set(item, keys.map((k) => rootName.get(uf.find(k)) ?? ""));
  const ercPins: ErcPin[] = [];
  for (const [sub, pp, sheetPath] of allPins) {
    const net = uf.find(sub);
    ercPins.push({
      node: pp.node,
      at: pp.at,
      sheetPath,
      symbolUuid: pp.symbol.uuid,
      onPowerSymbol: pp.libSym.power !== "none",
      globalPower: pp.lib.type === "power_in" && (pp.libSym.power !== "none" || pp.lib.hidden),
      hidden: pp.lib.hidden,
      net,
      netName: rootName.get(net) ?? "",
      subgraph: sub,
      subgraphHasDriver: physDrv.has(sub),
      subgraphNoConnect: physNc.has(sub),
      netNoConnect: ncRoots.has(net),
      netNamed: (best.get(net)?.prio ?? Priority.Pin) !== Priority.Pin,
    });
  }
  const ercLabels = labelKeys.map(([l, k]) => ({ ...l, net: uf.find(k), subgraph: k }));
  const ercNoConnects = ncKeys.map(([n, k]) => ({ ...n, net: uf.find(k), subgraph: k }));
  return { nets, itemNets, busNets, warnings, ercPins, ercLabels, ercNoConnects, danglingSheetPins };
}

/** KiCad's driver priorities (CONNECTION_SUBGRAPH::PRIORITY): the highest names the net. */
const Priority = {
  Pin: 1,
  SheetPin: 2,
  HierLabel: 3,
  LocalLabel: 4,
  LocalPowerPin: 5,
  GlobalPowerPin: 6,
  Global: 7,
} as const;
type Priority = (typeof Priority)[keyof typeof Priority];

interface Driver {
  name: string;
  prio: Priority;
}

/** Sheet depth of a hierarchical net name: "/X" → 0, "/sub/X" → 1. Global names → 0. */
const depthOf = (name: string) => (name.startsWith("/") ? name.split("/").length - 2 : 0);

/**
 * Same order KiCad uses: priority, then the sheet highest in the hierarchy,
 * then names without "-Pad" (pin numbers are low-quality names), then alphabetical.
 */
function betterDriver(a: Driver, b: Driver): boolean {
  if (a.prio !== b.prio) return a.prio > b.prio;
  const da = depthOf(a.name), db = depthOf(b.name);
  if (da !== db) return da < db;
  const aLow = a.name.includes("-Pad"), bLow = b.name.includes("-Pad");
  if (aLow !== bLow) return bLow;
  return a.name < b.name;
}

/** Unit letter as KiCad shows it: 1 → A, 26 → Z, 27 → AA. */
function unitLetter(unit: number): string {
  let s = "";
  for (let u = unit; u > 0; u = Math.floor((u - 1) / 26)) s = String.fromCharCode(65 + ((u - 1) % 26)) + s;
  return s;
}

function refWithUnit(pp: PlacedPin, unitCount: number, unit: number): string {
  return unitCount > 1 ? `${pp.node.ref}${unitLetter(unit)}` : pp.node.ref;
}

/** A pin name worth showing: not empty and not just the pin number. */
const shownPinName = (pp: PlacedPin) => (pp.node.pinName && pp.node.pinName !== pp.node.pin ? esc(pp.node.pinName) : "");

/**
 * Port of KiCad 9.0.8 SCH_PIN::GetDefaultNetName (eeschema/sch_pin.cpp):
 *   named pin:   Net-(U1A-CLK)  or  Net-(U1A-CLK-Pad7) if another pin of the unit
 *                shares the name (or the net is unconnected)
 *   unnamed pin: Net-(U1-Pad7)  (no unit letter: pin numbers are unique)
 *   prefix "unconnected-(" instead of "Net-(" for unconnected nets or NC-type pins
 *   unannotated symbols (R?) use the symbol's uuid instead of the designator
 */
function pinNetName(pp: PlacedPin, lib: LibSymbol, forceNoConnect: boolean): string {
  const unconnected = forceNoConnect || pp.lib.type === "no_connect";
  const open = unconnected ? "unconnected-(" : "Net-(";
  const num = esc(pp.node.pin);
  if (pp.node.ref.endsWith("?")) return `${open}${pp.symbol.uuid}-Pad${pp.node.pin})`;
  const name = shownPinName(pp);
  if (!name) return `${open}${pp.node.ref}-Pad${num})`;
  const unit = unitOf(pp);
  const hasMultiple = lib.pins.some(
    (o) =>
      (o.unit === 0 || o.unit === unit) &&
      (o.bodyStyle === 0 || o.bodyStyle === pp.lib.bodyStyle) &&
      o.name === pp.node.pinName &&
      o.number !== pp.node.pin &&
      unconnected === (o.type === "no_connect"),
  );
  return `${open}${refWithUnit(pp, lib.unitCount, unit)}-${name}${unconnected || hasMultiple ? `-Pad${num}` : ""})`;
}

function unitOf(pp: PlacedPin): number {
  return pp.symbol.annotations.find((a) => a.reference === pp.node.ref)?.unit ?? pp.symbol.unit;
}


interface BusSource {
  kind: "local" | "global" | "hier" | "sheetpin";
  name: string;
  childPath?: string;
  /** The bus label's uuid. */
  uuid?: string;
}

/**
 * Buses: each connected bus (bus wires joined at their ends or junctions)
 * collects its bus labels and bus sheet pins. Their member nets are joined
 * (see busMatchKeys): vectors by position (DATA[0..7] ↔ D[0..7]), named
 * groups by member name without the prefix (SFP0{SFP} ↔ SFP{SFP}). Wires reach bus members through
 * labels with the member's name; bus entries are only drawing.
 */
function connectBuses(
  doc: SheetDoc,
  inst: SheetInstance,
  scope: string,
  prefix: string,
  aliases: Record<string, string[]>,
  uf: { union(a: string, b: string): void },
  addName: (key: string, name: string, prio: Priority) => void,
  busItemKeys: [string, string[]][],
): void {
  const busLabels = doc.labels.filter((l) => isBusName(l.text));
  const busPins = childSheets(doc).flatMap((s) => s.pins.filter((p) => isBusName(p.name)).map((p) => ({ ...p, childPath: `${inst.path}/${s.uuid}` })));
  if (!busLabels.length && !busPins.length) return;

  const bf = new UnionFind();
  const B = (p: Point) => `b:${pointKey(p)}`;
  const buses = doc.buses ?? [];
  const occupied = new Set([...buses.flatMap((b) => [pointKey(b.a), pointKey(b.b)]), ...busPins.map((p) => pointKey(p.at))]);
  const attach = (p: Point) => {
    if (!occupied.has(pointKey(p))) for (const b of buses) if (onSegment(p, b.a, b.b)) bf.union(B(b.a), B(p));
  };
  for (const b of buses) {
    bf.union(B(b.a), B(b.b));
    for (const j of doc.junctions) if (onSegment(j, b.a, b.b)) bf.union(B(b.a), B(j));
  }
  const groups = new Map<string, BusSource[]>();
  const add = (p: Point, s: BusSource) => {
    attach(p);
    const root = bf.find(B(p));
    groups.set(root, [...(groups.get(root) ?? []), s]);
  };
  for (const l of busLabels) add(l.at, { kind: l.kind === "global" ? "global" : l.kind === "hierarchical" ? "hier" : "local", name: l.text, ...(l.uuid ? { uuid: l.uuid } : {}) });
  for (const p of busPins) add(p.at, { kind: "sheetpin", name: p.name, childPath: p.childPath });

  const keyOf = (s: BusSource, m: string) =>
    s.kind === "global" ? `global:${m}`
      : s.kind === "local" ? `${scope}|label:${m}`
        : s.kind === "hier" ? `${scope}|hier:${m}`
          : `${s.childPath}|hier:${m}`;
  const prioOf = (s: BusSource) =>
    s.kind === "global" ? Priority.Global : s.kind === "local" ? Priority.LocalLabel : s.kind === "hier" ? Priority.HierLabel : Priority.SheetPin;

  for (const [root, sources] of groups) {
    const expanded = sources.map((s) => ({ s, members: busMembers(s.name, aliases) }));
    for (const { s, members } of expanded) {
      for (const m of members) {
        addName(keyOf(s, m), s.kind === "global" ? esc(m) : `${prefix}${esc(m)}`, prioOf(s));
        // A member coming in through a hierarchical bus label joins this sheet's wires labelled with its name.
        if (s.kind === "hier") uf.union(keyOf(s, m), `${scope}|label:${m}`);
      }
    }
    // Join members across the bus's names (positionally for vectors, by member name for groups).
    const byMatch = new Map<string, string>();
    for (const { s, members } of expanded) {
      const keys = busMatchKeys(s.name, aliases);
      members.forEach((m, i) => {
        const mk = keys[i]!;
        const existing = byMatch.get(mk);
        if (existing) uf.union(existing, keyOf(s, m));
        else byMatch.set(mk, keyOf(s, m));
      });
    }
    // What each bus wire and bus label of this bus carries.
    const members = [...byMatch.values()];
    for (const b of buses) if (b.uuid && bf.find(B(b.a)) === root) busItemKeys.push([`${inst.path}|${b.uuid}`, members]);
    for (const { s } of expanded) if (s.uuid) busItemKeys.push([`${inst.path}|${s.uuid}`, members]);
  }
}

function sheetPrefix(project: Project, instances: SheetInstance[], inst: SheetInstance): string {
  // "/" for the root sheet, "/<sheet name>/…/" for sub-sheets (KiCad style).
  const names: string[] = [];
  let cur: SheetInstance | undefined = inst;
  while (cur?.parent) {
    // A page isn't a level of the hierarchy: its nets are named as on the cell's first page (D0461).
    if (cur.page) {
      cur = instances.find((i) => i.path === cur!.page!.cell);
      continue;
    }
    const parentDoc = project.sheets[instances.find((i) => i.path === cur!.parent!.path)!.file]!;
    names.unshift(childSheets(parentDoc, project, cur.parent.path).find((s) => s.uuid === cur!.parent!.sheetUuid)!.name);
    cur = instances.find((i) => i.path === cur!.parent!.path);
  }
  return `/${names.map((n) => `${esc(n)}/`).join("")}`;
}

const collator = new Intl.Collator("en", { numeric: true });
function compareNodes(a: NetNode, b: NetNode): number {
  return collator.compare(a.ref, b.ref) || collator.compare(a.pin, b.pin);
}
