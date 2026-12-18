/**
 * Expanding a sketch block into a sub-circuit by plain code (PLAN §5.8 items 4–5, D0133): no
 * model, so it works offline and without AI (D0009). An agent can still expand a block its own
 * way (expand_sketch); this is the built-in way, and what an agent can call to start from.
 *
 * For one block: pick its template (block-templates.ts), bind its symbolic nets to the links
 * drawn in the sketch (power rails by name, signals by shared port: the MCU's `@can.tx` and the
 * transceiver's become CAN_TX), place its parts where the block was drawn (the main part in the
 * middle, each support part next to the pin it serves, clear of everything else), then join
 * them: power pins get a short stub and a power symbol (adjacent pins on one rail share one),
 * signals to other blocks get a stub and a label, and nets inside the block are drawn as wires
 * by the router (route.ts), falling back to labels when there's no clean route. The result is
 * a list of ordinary commands, dispatched by the session as a proposal.
 *
 * Placement rules are FITTED (chosen by eye for readable results), not taken from KiCad.
 * Portable (D0019): libraries come from the host through `lib`.
 */
import { libSymbolBox, overlaps, symbolBox } from "./bounds.ts";
import { type Box } from "./bounds.ts";
import { applyTransform, symbolTransform } from "./geometry.ts";
import type { LibPin, LibSymbol, Point, Project, Rotation, SheetDoc, SymbolInstance } from "./model.ts";
import { block as blockCells, blockage, routeWire, solid } from "./route.ts";
import { BLOCK_FIELD, type Sketch } from "./sketch.ts";
import { type BlockShape, blockGraph, type LinkShape } from "./sketch-recognize.ts";
import { type BlockTemplate, POWER_SOURCES, railName, templateFor } from "./block-templates.ts";
import { GENERIC_LIBRARY } from "./library-stack.ts";
import { NPORT_CELL, nportFromParameters, type PortSpec, portsText } from "./nport.ts";

export type LibLookup = (libId: string) => { symbol: LibSymbol; kicad?: string } | undefined;

export interface ExpandResult {
  block: string;
  label: string;
  /** The template used ("generic" for a block whose role has none). */
  template: string;
  commands: { type: string; args: unknown }[];
  /** What was built, in words, for the proposal and the person. */
  summary: string;
  warnings: string[];
  /** Nets this block shares with others, by name. */
  nets: string[];
}

const G = 1.27;
const snap = (v: number) => Math.round(v / G) * G;
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
const pt = (p: Point) => ({ x: r4(p.x), y: r4(p.y) });

/** A placed part while planning. */
interface Placed {
  key: string;
  lib: LibSymbol;
  kicad?: string;
  at: Point;
  rotation: Rotation;
  inst: SymbolInstance;
  fields: Record<string, string>;
  binding?: NonNullable<BlockTemplate["parts"][number]["binding"]>;
}

/** Visible pins of a placed part called `name` (by name, or number for two-pin parts), with where they are and which way they face. */
function pinsOf(p: Placed, name: string): { pin: LibPin; at: Point; out: Point }[] {
  const t = symbolTransform(p.rotation, null);
  const all = p.lib.pins.filter((x) => (x.unit === 0 || x.unit === 1) && (x.name === name || x.number === name));
  const shown = all.filter((x) => !x.hidden);
  return (shown.length ? shown : all.slice(0, 1)).map((pin) => {
    const at = applyTransform(p.at, t, pin.at);
    const a = (pin.angle * Math.PI) / 180;
    // A pin points from its end toward the body; outward is the other way.
    const d = applyTransform({ x: 0, y: 0 }, t, { x: -Math.cos(a), y: -Math.sin(a) });
    return { pin, at: pt(at), out: { x: Math.round(d.x), y: Math.round(d.y) } };
  });
}

const instance = (key: string, lib: LibSymbol, at: Point, rotation: Rotation): SymbolInstance => ({
  uuid: `plan:${key}`, libId: lib.libId, at, rotation, mirror: null, unit: 1, bodyStyle: 1, fields: {}, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [],
});

/** The words of a label as a net-name prefix: "Buck 5→3.3 V" → "BUCK". */
const shortName = (b: BlockShape) => (b.label.match(/[A-Za-z][A-Za-z0-9]*/)?.[0] ?? b.id).toUpperCase().slice(0, 10);

/** Sheet boxes everything planned or existing takes up, plus a lane outside every pin (stubs and symbols go there). */
function occupied(doc: SheetDoc): Box[] {
  const out: Box[] = [];
  for (const s of doc.symbols) {
    const lib = doc.libSymbols[s.libId];
    if (!lib) continue;
    out.push(symbolBox(doc, { ...s, fieldStyles: {} }));
  }
  for (const l of doc.labels) out.push({ min: { x: l.at.x - 1, y: l.at.y - 1 }, max: { x: l.at.x + 1 + l.text.length * 1.0, y: l.at.y + 1 } });
  // Sub-sheet boxes, with room round them for their pins' stubs and labels.
  for (const sh of doc.sheets) out.push({ min: { x: sh.at.x - 12.7, y: sh.at.y - 10.16 }, max: { x: sh.at.x + sh.size.x + 12.7, y: sh.at.y + sh.size.y + 10.16 } });
  return out;
}
function lanes(p: Placed, len = 7.62): Box[] {
  const t = symbolTransform(p.rotation, null);
  return p.lib.pins.filter((x) => !x.hidden && (x.unit === 0 || x.unit === 1)).map((pin) => {
    const at = applyTransform(p.at, t, pin.at);
    const a = (pin.angle * Math.PI) / 180;
    const d = applyTransform({ x: 0, y: 0 }, t, { x: -Math.cos(a), y: -Math.sin(a) });
    const end = { x: at.x + d.x * len, y: at.y + d.y * len };
    return { min: { x: Math.min(at.x, end.x) - 0.6, y: Math.min(at.y, end.y) - 0.6 }, max: { x: Math.max(at.x, end.x) + 0.6, y: Math.max(at.y, end.y) + 0.6 } };
  });
}

export interface ExpandContext {
  project: Project;
  sketch: Sketch;
  /** Sheet file the parts go on. */
  file: string;
  lib: LibLookup;
  /** Where the block goes when the sketch has no sheet coordinates (sheet mm, its box). */
  boxFor?: (b: BlockShape) => { x: number; y: number; w: number; h: number } | undefined;
  /** Make each block an n-port block (D0212) even when its role has a template (the whiteboard's "Make n-port block"). */
  nport?: boolean;
  /** Build this instead of the block role's template (a schematic read from a paper drawing, D0144). */
  template?: BlockTemplate;
  /** More nets to draw as power rails (power symbols) than the sketch's links name. */
  rails?: string[];
  /** Named nets labelled with hierarchical labels (inside a sub-sheet: they meet its sheet pins). */
  hierNets?: Set<string>;
}

/** How the block's symbolic nets are named, from the sketch's links (see block-templates.ts). */
export function bindNets(k: Sketch, b: BlockShape): { names: Map<string, string>; rails: Set<string>; warnings: string[]; links: { link: LinkShape; net: string[] }[] } {
  const g = blockGraph(k);
  const tpl = templateFor(b.role);
  const names = new Map<string, string>([["GND", "GND"]]);
  const rails = new Set<string>(["GND"]);
  const warnings: string[] = [];
  const out: { link: LinkShape; net: string[] }[] = [];
  const blockById = (id: string) => g.blocks.find((x) => x.id === id);
  const isPower = (l: LinkShape) => !!railName(l.label) || POWER_SOURCES.has(blockById(l.from)?.role ?? "");
  const railOf = (l: LinkShape) => railName(l.label) ?? templateFor(blockById(l.from)?.role)?.defaultOut ?? (l.label?.trim() || "VCC");
  // The rail that feeds a block: its incoming power, else what feeds the block upstream.
  const supplyOf = (id: string, seen = new Set<string>()): string | undefined => {
    if (seen.has(id)) return undefined;
    seen.add(id);
    const ins = g.links.filter((l) => l.to === id);
    const p = ins.find(isPower);
    if (p) return railOf(p);
    for (const l of ins) {
      const up = supplyOf(l.from, seen);
      if (up) return up;
    }
    return undefined;
  };
  const inPower = g.links.find((l) => l.to === b.id && isPower(l));
  if (inPower) names.set("@in", railOf(inPower));
  const outPower = g.links.find((l) => l.from === b.id && POWER_SOURCES.has(b.role ?? ""));
  if (POWER_SOURCES.has(b.role ?? "")) names.set("@out", outPower ? railOf(outPower) : (tpl?.defaultOut ?? "VCC"));
  names.set("@supply", supplyOf(b.id) ?? names.get("@in") ?? "+3V3");
  for (const n of ["@in", "@out", "@supply"]) if (names.has(n)) rails.add(names.get(n)!);
  if (outPower) out.push({ link: outPower, net: [names.get("@out")!] });
  if (inPower) out.push({ link: inPower, net: [names.get("@in")!] });
  // Signals: each non-power link joins a port both ends have.
  for (const l of g.links.filter((x) => (x.from === b.id || x.to === b.id) && !isPower(x))) {
    const other = blockById(l.from === b.id ? l.to : l.from);
    const mine = Object.keys(tpl?.ports ?? {}), theirs = Object.keys(templateFor(other?.role)?.ports ?? {});
    const shared = mine.filter((p) => theirs.includes(p));
    const word = (l.label ?? "").toLowerCase();
    const port = shared.find((p) => word.includes(p)) ?? shared[0];
    if (!port) {
      warnings.push(`link "${l.label ?? l.id}" to "${other?.label ?? "?"}" isn't wired: no signal both blocks' templates share; connect it by hand`);
      continue;
    }
    const sigs = tpl!.ports![port] ?? [];
    // "CAN_TX" names the link after one of its signals: the bus is "CAN".
    const base = (l.label?.trim() || port).toUpperCase().replace(/[^A-Z0-9_+-]+/g, "_").replace(new RegExp(`_(${sigs.map((x) => x.toUpperCase()).join("|")})$`), "") || port.toUpperCase();
    const net = sigs.map((sig) => {
      const name = `${base}_${sig.toUpperCase()}`;
      names.set(`@${port}.${sig}`, name);
      return name;
    });
    out.push({ link: l, net });
  }
  return { names, rails, warnings, links: out };
}

/**
 * The template for a block, or for a role with none an n-port block (D0212) with one pin per net
 * the block's links carry: incoming links on the left, outgoing on the right, rails on top, GND at
 * the bottom (any role, no AI needed). It's placed as the generic library's NPort cell, so it's
 * listed as a placeholder to bind to the real circuit or part later (D0206 rules 5–6).
 */
function templateOf(k: Sketch, b: BlockShape, bound: ReturnType<typeof bindNets>, nport = false): BlockTemplate {
  const t = nport ? undefined : templateFor(b.role);
  if (t) return t;
  const g = blockGraph(k);
  const ls = g.links.filter((l) => l.from === b.id || l.to === b.id);
  const nets: Record<string, string[]> = {};
  const ports: PortSpec[] = [];
  const pinFor = (name: string, side: PortSpec["side"], type?: PortSpec["type"]) => {
    const pin = name.replace(/\s+/g, "_");
    if (!ports.some((p) => p.name === pin)) ports.push({ name: pin, side, ...(type ? { type } : {}) });
    return pin;
  };
  ls.slice(0, 399).forEach((l, i) => {
    const rail = railName(l.label);
    const name = rail ?? (l.label?.trim().toUpperCase().replace(/[^A-Z0-9_+-]+/g, "_") || `${shortName(b)}_${i + 1}`);
    bound.names.set(`@link${i}`, name);
    if (rail) bound.rails.add(name);
    const side = name === "GND" ? "bottom" : rail ? "top" : l.to === b.id ? "left" : "right";
    nets[`@link${i}`] = [`U.${pinFor(name, side, rail ? "power_in" : undefined)}`];
  });
  nets["GND"] = [`U.${pinFor("GND", "bottom", "power_in")}`];
  const label = b.label || b.role || "block";
  const layout = portsText(ports);
  const cell = nportFromParameters({ ports: layout, value: label });
  return {
    role: b.role ?? "generic",
    summary: `an n-port block "${label}" with ${ports.length} pins for the block's links (no template for "${b.role ?? b.label}" yet: bind it to the real circuit or part later)`,
    parts: [{
      key: "U", lib: [], value: label, symbol: { symbol: cell.symbol },
      binding: { library: GENERIC_LIBRARY, cell: NPORT_CELL, parameters: { ports: layout, value: label, pins: String(ports.length) }, why: `Fallback (D0206): no block template for "${b.role ?? b.label}"; an n-port block with the block's links as pins. Bind it to the real circuit or part later.` },
    }],
    nets,
  };
}

/**
 * Plan the expansion of one block: the commands that build it on `file`, in the box where it was
 * drawn (or `boxFor`). `doc` is the sheet as it will be when this runs (earlier blocks included),
 * so parts and wires keep clear of what's there.
 */
export function expandBlock(cx: ExpandContext, b: BlockShape, docIn?: SheetDoc): ExpandResult {
  const doc = JSON.parse(JSON.stringify(docIn ?? cx.project.sheets[cx.file]!)) as SheetDoc;
  const warnings: string[] = [];
  const bound = bindNets(cx.sketch, b);
  warnings.push(...bound.warnings);
  for (const r of cx.rails ?? []) bound.rails.add(r);
  const tpl = cx.template ?? templateOf(cx.sketch, b, bound, cx.nport);
  const box = cx.sketch.sheet ? b.box : (cx.boxFor?.(b) ?? b.box);
  const centre = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  const commands: ExpandResult["commands"] = [];
  const placed: Placed[] = [];
  const taken = (): Box[] => [...occupied(doc), ...placed.flatMap((p) => lanes(p))];
  /** Would a part here put a pin on a point something else already connects at (another part's pin, a wire end, a label)? */
  const pinClash = (lib: LibSymbol, at: Point, rotation: Rotation): boolean => {
    const used = new Set<string>();
    for (const s of doc.symbols) {
      const l = doc.libSymbols[s.libId];
      if (!l) continue;
      if (Math.abs(s.at.x - at.x) < 1e-6 && Math.abs(s.at.y - at.y) < 1e-6) return true;
      for (const q of pinPointsOf(l, s.at, s.rotation)) used.add(q);
    }
    for (const w of doc.wires) used.add(key(w.a)).add(key(w.b));
    for (const l of doc.labels) used.add(key(l.at));
    return pinPointsOf(lib, at, rotation).some((q) => used.has(q));
  };
  const add = (p: Placed) => {
    placed.push(p);
    doc.libSymbols[p.lib.libId] ??= p.lib;
    doc.symbols.push(p.inst);
  };

  // 1. Parts: where the template puts them (a paper drawing's positions), else the main one in the middle of
  // the block (moved right/down until it's clear), each other next to its pin. Never a pin on another part's pin.
  for (const [i, part] of tpl.parts.entries()) {
    const found = part.symbol ? { id: part.symbol.symbol.libId, hit: part.symbol } : part.lib.map((id) => ({ id, hit: cx.lib(id) })).find((x) => x.hit);
    if (!found?.hit) {
      warnings.push(`${part.key}: none of ${part.lib.join(", ")} is in the symbol library; left out`);
      continue;
    }
    const lib = found.hit.symbol;
    const fields: Record<string, string> = { [BLOCK_FIELD]: b.id, ...(part.value ? { Value: part.value } : {}), ...(part.footprint ? { Footprint: part.footprint } : {}), ...part.fields };
    const near = part.near ? nearPin(placed, part.near) : undefined;
    let spot: { at: Point; rotation: Rotation } | undefined;
    if (part.at) {
      const rotation = part.rotation ?? 0;
      const b0 = libSymbolBox(lib, { x: 0, y: 0 }, rotation, null);
      const want = { x: box.x + part.at.x * box.w - (b0.min.x + b0.max.x) / 2, y: box.y + part.at.y * box.h - (b0.min.y + b0.max.y) / 2 };
      spot = nearSpot(lib, { x: snap(want.x), y: snap(want.y) }, rotation, taken(), pinClash);
    } else if (i === 0 || !near) {
      const b0 = libSymbolBox(lib, { x: 0, y: 0 }, 0, null);
      const at0 = { x: snap(centre.x - (b0.min.x + b0.max.x) / 2), y: snap(centre.y - (b0.min.y + b0.max.y) / 2) };
      const anchor = placed[0];
      spot = clearSpot(lib, i === 0 || !anchor ? at0 : { x: snap(anchor.at.x + 25.4), y: anchor.at.y }, taken());
    } else spot = besideSpot(lib, near, taken(), occupied(doc), part.key, tpl, placed);
    // Automatic placement never puts a pin on another part's pin (D0163): nudged clear if it would.
    if (pinClash(lib, spot.at, spot.rotation)) spot = nearSpot(lib, spot.at, spot.rotation, taken(), pinClash);
    const inst = instance(part.key, lib, spot.at, spot.rotation);
    add({ key: part.key, lib, ...(found.hit.kicad ? { kicad: found.hit.kicad } : {}), at: spot.at, rotation: spot.rotation, inst, fields, ...(part.binding ? { binding: part.binding } : {}) });
  }
  const byKey = new Map(placed.map((p) => [p.key, p]));
  for (const p of placed) commands.push({ type: p.binding ? "libraries.place" : "symbol.place", args: { sheet: cx.file, libSymbol: p.lib, ...(p.kicad ? { kicad: p.kicad } : {}), at: p.at, rotation: p.rotation, fields: p.fields, ...(p.fields.Reference ? { reference: p.fields.Reference } : {}), ...(p.binding ? { binding: p.binding } : {}) } });

  // 2. Pins per net (only parts that were placed).
  const pinsByNet = new Map<string, { at: Point; out: Point; ref: string }[]>();
  for (const [sym, refs] of Object.entries(tpl.nets)) {
    const name = sym.startsWith("~") ? undefined : (bound.names.get(sym) ?? (sym.startsWith("@") ? undefined : sym));
    if (sym.startsWith("@") && !name) continue; // a port no link uses: left open
    const pins = refs.flatMap((r) => {
      const [k, pin] = splitRef(r);
      const p = byKey.get(k);
      return p ? pinsOf(p, pin).map((x) => ({ at: x.at, out: x.out, ref: r })) : [];
    });
    if (!pins.length) continue;
    const key = name ?? sym;
    // Two template nets can name the same rail (@in and @supply): one net.
    pinsByNet.set(key, [...(pinsByNet.get(key) ?? []), ...pins.filter((x) => !(pinsByNet.get(key) ?? []).some((y) => y.at.x === x.at.x && y.at.y === x.at.y))]);
  }

  // 3. Power: stubs and a power symbol (one per run of adjacent pins); signals: stubs and labels.
  // Every stub keeps clear of everything else, with the router's map: a stub or label touching another
  // net's wire would join them (labels connect anywhere along a wire, connectivity.ts).
  const blocked = blockage(doc);
  const powerLib = (rail: string) => cx.lib(`power:${rail}`);
  const wire = (a: Point, z: Point) => {
    // A wire ending in the middle of one this expansion drew (a T): that one is split there first. kicad-cli
    // doesn't split it on load, and then the far part of the long wire comes apart from its other end
    // (found against kicad-cli 9.0 netlists, item 23; KiCad's own editor splits it when drawing: FITTED).
    for (const end of [pt(a), pt(z)]) {
      const i = commands.findIndex((c) => {
        if (c.type !== "wire.add") return false;
        const w = c.args as { sheet: string; a: Point; b: Point };
        return w.sheet === cx.file && strictlyInside(end, w.a, w.b);
      });
      if (i < 0) continue;
      const w = commands[i]!.args as { sheet: string; a: Point; b: Point };
      commands.splice(i, 1, { type: "wire.add", args: { ...w, b: end } }, { type: "wire.add", args: { ...w, a: end } });
      const j = doc.wires.findIndex((x) => samePt(x.a, w.a) && samePt(x.b, w.b));
      if (j >= 0) doc.wires.splice(j, 1, { a: w.a, b: end }, { a: end, b: w.b });
    }
    commands.push({ type: "wire.add", args: { sheet: cx.file, a: pt(a), b: pt(z) } });
    doc.wires.push({ a: pt(a), b: pt(z) });
    blockCells(blocked, [a, z]);
  };
  const cellFree = (p: Point) => {
    const k = `${Math.round(p.x / G)},${Math.round(p.y / G)}`;
    return !blocked.cells.has(k) && !blocked.h.has(k) && !blocked.v.has(k);
  };
  /** Cells from a pin out along `d` for `n` steps (not the pin itself) all free? */
  const clear = (from: Point, d: Point, n: number) => {
    for (let i = 1; i <= n; i++) if (!cellFree({ x: from.x + d.x * G * i, y: from.y + d.y * G * i })) return false;
    return true;
  };
  /** A clear stub from a pin: straight out 2.54 mm if free, else longer, else to the sides. */
  const stub = (p: { at: Point; out: Point }): { end: Point; out: Point } | undefined => {
    const dirs = [p.out, { x: p.out.y, y: p.out.x }, { x: -p.out.y, y: -p.out.x }];
    for (const d of dirs) for (const n of [2, 4, 6, 8]) if (clear(p.at, d, n + 1)) return { end: pt({ x: p.at.x + d.x * G * n, y: p.at.y + d.y * G * n }), out: d };
    return undefined;
  };
  const local: [string, { at: Point; out: Point; ref: string }[]][] = [];
  const shared: string[] = [];
  const powerEnds = new Map<string, Point>();
  const powerAt = (pl: { symbol: LibSymbol; kicad?: string }, net: string, end: Point, out: Point) => {
    if (!powerEnds.has(net)) powerEnds.set(net, end);
    const sym = powerSymbolAt(pl.symbol, end, out);
    commands.push({ type: "symbol.place", args: { sheet: cx.file, libSymbol: pl.symbol, ...(pl.kicad ? { kicad: pl.kicad } : {}), at: sym.at, rotation: sym.rotation, fields: {} } });
    doc.libSymbols[pl.symbol.libId] ??= pl.symbol;
    doc.symbols.push(instance(`pwr:${net}:${end.x},${end.y}`, pl.symbol, sym.at, sym.rotation));
    solid(blocked, end, { x: end.x + out.x * G * 2, y: end.y + out.y * G * 2 });
  };
  for (const [net, pins] of pinsByNet) {
    if (net.startsWith("~")) {
      local.push([net, pins]);
      continue;
    }
    shared.push(net);
    // A net meeting a sheet pin is labelled (hierarchical), even when it's named like a rail.
    const isRail = bound.rails.has(net) && !cx.hierNets?.has(net);
    const pl = isRail ? powerLib(net) : undefined;
    if (isRail && pl) {
      for (const run of runs(pins)) {
        const ends = run.map((p) => pt({ x: p.at.x + p.out.x * 2.54, y: p.at.y + p.out.y * 2.54 }));
        // The whole run (stubs and the bar joining them) must be clear; else each pin on its own.
        const ok = run.every((p) => clear(p.at, p.out, 4)) && ends.every((e, i) => i === 0 || clear(ends[i - 1]!, { x: Math.sign(e.x - ends[i - 1]!.x), y: Math.sign(e.y - ends[i - 1]!.y) }, Math.round(Math.hypot(e.x - ends[i - 1]!.x, e.y - ends[i - 1]!.y) / G)));
        if (ok) {
          run.forEach((p, i) => wire(p.at, ends[i]!));
          for (let i = 1; i < ends.length; i++) wire(ends[i - 1]!, ends[i]!);
          powerAt(pl, net, ends[0]!, run[0]!.out);
          continue;
        }
        for (const p of run) {
          const s = stub(p);
          if (!s) {
            // No room for a stub: the power symbol goes right on the pin (KiCad draws them so), never left out.
            warnings.push(`${net} at ${p.ref}: no clear room for a stub; its power symbol sits on the pin`);
            powerAt(pl, net, p.at, p.out);
            continue;
          }
          wire(p.at, s.end);
          powerAt(pl, net, s.end, s.out);
        }
      }
    } else {
      if (isRail) warnings.push(`no power symbol "${net}" in the library: labelled instead`);
      for (const p of pins) labelAt({ ...p, ref: p.ref }, net);
    }
  }
  function labelAt(p: { at: Point; out: Point; ref?: string }, net: string, quiet = false): boolean {
    const found = stub(p);
    if (!found && quiet) return false;
    // No room for a stub: the label goes on the pin itself (a label connects at a pin's point), never left out.
    if (!found) warnings.push(`${net} at ${p.ref ?? "a pin"}: no clear room for a stub; its label sits on the pin`);
    const s = found ?? { end: p.at, out: p.out };
    if (found) wire(p.at, s.end);
    const angle = s.out.x > 0 ? 0 : s.out.x < 0 ? 180 : s.out.y < 0 ? 90 : 270;
    const kind = cx.hierNets?.has(net) ? "hierarchical" : "local";
    commands.push({ type: "label.add", args: { sheet: cx.file, kind, text: net, at: s.end, angle } });
    doc.labels.push({ uuid: `plan:l:${net}:${s.end.x},${s.end.y}`, kind, text: net, at: s.end, angle: angle as 0, size: 1.27, ...(kind === "hierarchical" ? { shape: "passive" } : {}) });
    // The label's text runs on from its point: keep later wires off it.
    const along = { x: s.out.x, y: s.out.y };
    solid(blocked, s.end, { x: s.end.x + along.x * G * Math.ceil(net.length * 0.8), y: s.end.y + along.y * G * Math.ceil(net.length * 0.8) });
    return true;
  }

  // 4. Nets inside the block: routed wires, pin to nearest pin; labels where no clean route exists.
  let routed = 0, labelled = 0;
  for (const [sym, pins] of local) {
    const name = `${shortName(b)}_${sym.slice(1)}`;
    const left = [...pins];
    const tree = [left.shift()!];
    // Points this net's wires already pass through (corners and grid points along them): a new pin may join there (a T).
    const reach: Point[] = [tree[0]!.at];
    const fallback: typeof pins = [];
    while (left.length) {
      // The pin closest to anything already joined goes next.
      let best = { i: 0, d: Infinity };
      left.forEach((p, i) => reach.forEach((q) => {
        const d = Math.abs(p.at.x - q.x) + Math.abs(p.at.y - q.y);
        if (d < best.d) best = { i, d };
      }));
      const p = left.splice(best.i, 1)[0]!;
      const path = routeWire(blocked, p.at, reach);
      if (path) {
        for (let i = 1; i < path.length; i++) wire(path[i - 1]!, path[i]!);
        for (let i = 1; i < path.length; i++) {
          const a = path[i - 1]!, z = path[i]!;
          const n = Math.round(Math.max(Math.abs(z.x - a.x), Math.abs(z.y - a.y)) / G);
          for (let k = 0; k <= n; k++) reach.push(pt({ x: a.x + (Math.sign(z.x - a.x) * k * G), y: a.y + (Math.sign(z.y - a.y) * k * G) }));
        }
        routed++;
        tree.push(p);
      } else fallback.push(p);
    }
    if (fallback.length) {
      // Label what couldn't be routed, and one pin of what was (any with room), so they meet by name.
      if (!tree.some((p) => labelAt(p, name, true))) warnings.push(`${name}: no room for a label on the routed part; connect ${fallback.map((p) => p.ref).join(", ")} by hand`);
      for (const p of fallback) labelAt(p, name);
      labelled += fallback.length;
    }
  }

  // 5. Pins left open on purpose.
  for (const r of tpl.nc ?? []) {
    const [k, pin] = splitRef(r);
    const p = byKey.get(k);
    for (const x of p ? pinsOf(p, pin) : []) commands.push({ type: "noconnect.toggle", args: { sheet: cx.file, at: x.at } });
  }
  // 6. Nets fed only by a connector are flagged as driven (ERC), as the template says.
  for (const f of tpl.flags ?? []) {
    const net = bound.names.get(f) ?? f;
    const flag = cx.lib("power:PWR_FLAG");
    // On the net's first power symbol (same point: they connect).
    const end = powerEnds.get(net);
    if (!flag || !end) continue;
    commands.push({ type: "symbol.place", args: { sheet: cx.file, libSymbol: flag.symbol, ...(flag.kicad ? { kicad: flag.kicad } : {}), at: pt(end), rotation: 0, fields: {} } });
  }

  const summary = `${b.label || b.id}: ${tpl.summary}. ${placed.length} part${placed.length === 1 ? "" : "s"}${routed ? `, ${routed} wire${routed === 1 ? "" : "s"} routed` : ""}${labelled ? `, ${labelled} joined by label` : ""}${shared.length ? `; nets ${shared.join(", ")}` : ""}.`;
  return { block: b.id, label: b.label, template: cx.template ? tpl.role : templateFor(b.role) && !cx.nport ? tpl.role : "generic", commands, summary, warnings, nets: shared };
}

function splitRef(r: string): [string, string] {
  const i = r.indexOf(".");
  return [r.slice(0, i), r.slice(i + 1)];
}

function nearPin(placed: Placed[], ref: string): { at: Point; out: Point } | undefined {
  const [k, pin] = splitRef(ref);
  const p = placed.find((x) => x.key === k);
  return p ? pinsOf(p, pin)[0] : undefined;
}

/** A spot for a part at `at` or the first clear spot right of it, then below. */
function clearSpot(lib: LibSymbol, at: Point, taken: Box[]): { at: Point; rotation: Rotation } {
  for (let dy = 0; dy < 20; dy++)
    for (let dx = 0; dx < 30; dx++) {
      const p = { x: snap(at.x + dx * 5.08), y: snap(at.y + dy * 7.62) };
      const b = libSymbolBox(lib, p, 0, null);
      if (!taken.some((t) => overlaps(b, t, 1.27))) return { at: p, rotation: 0 };
    }
  return { at, rotation: 0 };
}

/**
 * A spot beside a pin for a support part: out from the pin (past the stub lane), turned so the
 * pin it shares with that IC pin faces it, as close as it can be without overlapping anything.
 */
function besideSpot(lib: LibSymbol, near: { at: Point; out: Point }, taken: Box[], bodies: Box[], key: string, tpl: BlockTemplate, placed: Placed[]): { at: Point; rotation: Rotation } {
  // Which of this part's pins joins the near pin's net (else its first pin), and whether that net is drawn as a wire.
  const joinNet = Object.entries(tpl.nets).find(([, refs]) => refs.some((r) => r.startsWith(`${key}.`)) && refs.some((r) => placed.some((p) => r.startsWith(`${p.key}.`))));
  const mine = joinNet?.[1].find((r) => r.startsWith(`${key}.`))?.slice(key.length + 1) ?? lib.pins[0]?.number ?? "1";
  const routed = !!joinNet?.[0].startsWith("~");
  const perp = { x: near.out.y, y: near.out.x };
  let best: { at: Point; rotation: Rotation; score: number } | undefined;
  for (const rotation of [0, 90, 180, 270] as Rotation[]) {
    const t = symbolTransform(rotation, null);
    const pin = lib.pins.find((x) => x.name === mine || x.number === mine) ?? lib.pins[0]!;
    const rel = applyTransform({ x: 0, y: 0 }, t, pin.at);
    // A wire to the IC pin can be short; a part that only shares a rail sits clear of the pin's stub and symbol.
    for (let d = routed ? 2 : 4; d <= 12; d++)
      for (const s of [0, 1, -1, 2, -2, 3, -3, 4, -4, 6, -6, 8, -8]) {
        const want = { x: near.at.x + near.out.x * d * 2.54 + perp.x * s * 2.54, y: near.at.y + near.out.y * d * 2.54 + perp.y * s * 2.54 };
        const at = { x: snap(want.x - rel.x), y: snap(want.y - rel.y) };
        const b = libSymbolBox(lib, at, rotation, null);
        if (taken.some((x) => overlaps(b, x, 1.27))) continue;
        // Its own pins need room outside too (for their stubs, symbols and labels).
        // (Not the joining pin's when it is wired to the IC pin: that lane is where the wire goes.)
        const own = lanes({ key, lib, at, rotation, inst: instance(key, lib, at, rotation), fields: {} }).filter((_, i) => !(routed && lib.pins.filter((x) => !x.hidden && (x.unit === 0 || x.unit === 1))[i] === pin));
        if (own.some((l) => taken.some((x) => overlaps(l, x, 0.6)) || bodies.some((x) => overlaps(l, x, 0.6)))) continue;
        const pinAt = { x: at.x + rel.x, y: at.y + rel.y };
        const a = (pin.angle * Math.PI) / 180;
        const facing = applyTransform({ x: 0, y: 0 }, t, { x: -Math.cos(a), y: -Math.sin(a) });
        // Short, and (for a wire) the joining pin facing back toward the IC pin.
        const score = Math.abs(pinAt.x - near.at.x) + Math.abs(pinAt.y - near.at.y) + (routed && facing.x * near.out.x + facing.y * near.out.y > 0.5 ? 6 : 0) + Math.abs(s) * 0.5;
        if (!best || score < best.score) best = { at, rotation, score };
      }
  }
  return best ?? { at: { x: snap(near.at.x + near.out.x * 15.24), y: snap(near.at.y + near.out.y * 15.24) }, rotation: 0 };
}

/** Pins of one net facing the same way, in runs of neighbours 2.54 mm apart along a line (to share one power symbol). */
function runs(pins: { at: Point; out: Point; ref: string }[]): { at: Point; out: Point; ref: string }[][] {
  const groups = new Map<string, typeof pins>();
  for (const p of pins) {
    const along = p.out.x !== 0 ? `x${p.out.x}:${r4(p.at.x)}` : `y${p.out.y}:${r4(p.at.y)}`;
    groups.set(along, [...(groups.get(along) ?? []), p]);
  }
  const out: (typeof pins)[] = [];
  for (const g of groups.values()) {
    const vertical = g[0]!.out.x !== 0; // pins facing left/right sit in a column
    g.sort((a, b) => (vertical ? a.at.y - b.at.y : a.at.x - b.at.x));
    let run = [g[0]!];
    for (const p of g.slice(1)) {
      const prev = run.at(-1)!;
      const gap = vertical ? p.at.y - prev.at.y : p.at.x - prev.at.x;
      if (gap <= 2.54 + 1e-6) run.push(p);
      else (out.push(run), (run = [p]));
    }
    out.push(run);
  }
  return out;
}

/** A power symbol at `at`, turned so its body points `out` (away from the part). */
function powerSymbolAt(lib: LibSymbol, at: Point, out: Point): { at: Point; rotation: Rotation } {
  let best: { rotation: Rotation; dot: number } = { rotation: 0, dot: -Infinity };
  for (const rotation of [0, 90, 180, 270] as Rotation[]) {
    const b = libSymbolBox(lib, { x: 0, y: 0 }, rotation, null);
    const c = { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 };
    const dot = c.x * out.x + c.y * out.y;
    if (dot > best.dot + 1e-6) best = { rotation, dot };
  }
  return { at: pt(at), rotation: best.rotation };
}

/** Blocks of a sketch in reading order, for expanding them one by one. */
export const blocksToExpand = (k: Sketch, only?: string[]): BlockShape[] => blockGraph(k).blocks.filter((b) => !only?.length || only.includes(b.id));

const key = (p: Point) => `${Math.round(p.x * 100)},${Math.round(p.y * 100)}`;

/** Where a symbol's visible pins connect, placed at `at` turned by `rotation`. */
function pinPointsOf(lib: LibSymbol, at: Point, rotation: Rotation): string[] {
  const t = symbolTransform(rotation, null);
  return lib.pins.filter((x) => !x.hidden && (x.unit === 0 || x.unit === 1)).map((pin) => key(applyTransform(at, t, pin.at)));
}

/**
 * The clear spot closest to `want` (rings outward on the grid): no overlap with anything there
 * and no pin on another connection point. Past the search, any spot whose pins are clear (an
 * overlap is untidy; a pin on a pin is a false connection, D0163).
 */
function nearSpot(lib: LibSymbol, want: Point, rotation: Rotation, taken: Box[], clash: (lib: LibSymbol, at: Point, r: Rotation) => boolean): { at: Point; rotation: Rotation } {
  const step = 2.54;
  let pinsOnly: Point | undefined;
  for (let ring = 0; ring <= 40; ring++)
    for (let dx = -ring; dx <= ring; dx++)
      for (let dy = -ring; dy <= ring; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        const at = { x: snap(want.x + dx * step), y: snap(want.y + dy * step) };
        if (clash(lib, at, rotation)) continue;
        const b = libSymbolBox(lib, at, rotation, null);
        if (!taken.some((t) => overlaps(b, t, 1.27))) return { at, rotation };
        pinsOnly ??= at;
      }
  if (pinsOnly) return { at: pinsOnly, rotation };
  for (let k = 1; ; k++) {
    const at = { x: snap(want.x + k * 12.7), y: want.y };
    if (!clash(lib, at, rotation)) return { at, rotation };
  }
}

const samePt = (p: Point, q: Point) => Math.abs(p.x - q.x) < 1e-6 && Math.abs(p.y - q.y) < 1e-6;
/** On the segment a–b (horizontal or vertical), not at either end. */
function strictlyInside(p: Point, a: Point, b: Point): boolean {
  if (samePt(p, a) || samePt(p, b)) return false;
  if (Math.abs(a.y - b.y) < 1e-6) return Math.abs(p.y - a.y) < 1e-6 && p.x > Math.min(a.x, b.x) && p.x < Math.max(a.x, b.x);
  if (Math.abs(a.x - b.x) < 1e-6) return Math.abs(p.x - a.x) < 1e-6 && p.y > Math.min(a.y, b.y) && p.y < Math.max(a.y, b.y);
  return false;
}
