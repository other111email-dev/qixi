/**
 * Connector pins (bundles, batch 32 g6, D0508): one pin that stands for an ordered list of contacts, as Virtuoso's
 * bus pins do (Ben, 2026-12-10: "one port can actually be a collapsed representation of many traces").
 *
 * - A pin with `members` is a connector pin: one square, its width (the number of members) drawn beside it.
 * - A wire whose ends touch connector pins is a **bundle line**: drawn thick with a slash and its width. Between two
 *   connector pins of the same width it joins member i to member i (connectivity.ts). Widths that differ are an
 *   error and join nothing; a cable cell is where a trunk splits into branches, inside the cable, not on the sheet.
 * - A KiCad bus label on the line (`A1_J1{P1 P2 …}`) names the members' nets; without one they are named
 *   `<ref>_<pin>.P<contact>` from the line's first end, which is what `link_connectors` wrote before (one bus per link).
 * - `expandBundles` draws the KiCad form: one pin per member, the line a bus, and at each expanded end a bus entry, a
 *   wire and a member label per contact (KiCad 9.0.8: SCH_BUS_WIRE_ENTRY in sch_bus_entry.cpp, labels joining by name
 *   in connection_graph.cpp; KiCad symbols have no bus pins, lib_symbol.cpp / sch_pin.cpp). KiCad export writes it for
 *   every part; the schematic draws it for parts shown with their contacts (`SymbolInstance.expanded`), a view only.
 *
 * Portable (D0019): no Node, no other Zhinü module that reads the netlist.
 */
import { busMembers, isBusName } from "./buses.ts";
import { applyTransform, onSegment, pointKey, symbolTransform } from "./geometry.ts";
import type { BusEntry, Label, LibPin, LibSymbol, Point, Project, SheetDoc, SymbolInstance, Wire } from "./model.ts";

const G = 2.54;
const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
const P = (x: number, y: number): Point => ({ x: r4(x), y: r4(y) });

/** Is this pin a connector pin (a bundle of contacts)? */
export const isBundlePin = (p: LibPin): boolean => !!p.members && p.members.length > 0;
/** How many contacts a pin stands for (1 for an ordinary pin). */
export const pinWidth = (p: LibPin): number => (isBundlePin(p) ? p.members!.length : 1);
/** Does this symbol have any connector pin? */
export const hasBundles = (lib: LibSymbol | undefined): boolean => !!lib && lib.pins.some(isBundlePin);

/**
 * Members typed as a pin's name in the symbol window (D0508):
 * - a range `D<0:7>` (Virtuoso) or `D[0..7]` (KiCad's bus vector): D0 … D7; counting down works (`A<15:0>`);
 *   a prefix ending in a digit gets a dot (`J1<1:8>`: J1.1 … J1.8);
 * - a list `sda, scl, int_n` (commas or spaces in braces, `{sda scl}`).
 * Anything else (one name) is not a connector pin: undefined.
 */
export function parseMembers(text: string): { number: string; name: string }[] | undefined {
  const t = text.trim();
  const range = /^(.*?)<\s*(\d+)\s*:\s*(\d+)\s*>$/.exec(t) ?? /^(.*?)\[\s*(\d+)\s*\.\.\s*(\d+)\s*\]$/.exec(t);
  if (range) {
    const [, prefix, a, b] = range as unknown as [string, string, string, string];
    const from = Number(a), to = Number(b);
    if (Math.abs(to - from) > 4095) return undefined;
    const join = /\d$/.test(prefix) ? "." : "";
    const out: string[] = [];
    for (let i = from; ; i += from <= to ? 1 : -1) {
      out.push(`${prefix}${join}${i}`);
      if (i === to) break;
    }
    return out.length > 1 ? out.map((n) => ({ number: n, name: n })) : undefined;
  }
  const braces = /^\{(.*)\}$/.exec(t);
  const body = braces ? braces[1]! : t;
  if (!braces && !body.includes(",")) return undefined;
  const items = body.split(braces ? /[\s,]+/ : /\s*,\s*/).map((s) => s.trim()).filter(Boolean);
  if (items.length < 2 || new Set(items).size !== items.length) return undefined;
  return items.map((n) => ({ number: n, name: n }));
}

/** The pin a member is when the connector pin is drawn as its contacts (KiCad has no bus pins). */
export const memberPin = (bundle: LibPin, i: number, at: Point = bundle.at, length = bundle.length): LibPin => {
  const { members: _m, ...rest } = bundle;
  const m = bundle.members![i]!;
  return { ...rest, number: m.number, name: m.name, at, length };
};

/** Lib-space unit vector of a pin's direction (from its connection point toward the body). */
const dirOf = (angle: number): Point => {
  const a = ((Math.round(angle) % 360) + 360) % 360;
  return a === 0 ? { x: 1, y: 0 } : a === 90 ? { x: 0, y: 1 } : a === 180 ? { x: -1, y: 0 } : { x: 0, y: -1 };
};

/**
 * The symbol drawn with its contacts: each connector pin becomes one pin per member, stacked down its side (across,
 * for pins on the top or bottom) a grid step apart with a free row after it, and the pins after it on that side move
 * on by as much. Members of a stick-less (length 0) connector pin get a stick one grid step long, so the drawing reads
 * as KiCad's pins. A plain pin right before a connector pin gets a free row after it too (the bus column's). Rectangles grow to hold them. A symbol without connector pins is returned as it is.
 */
export function expandSymbol(lib: LibSymbol): LibSymbol {
  if (!hasBundles(lib)) return lib;
  const sides = new Map<number, LibPin[]>();
  for (const p of lib.pins) {
    const a = ((Math.round(p.angle) % 360) + 360) % 360;
    sides.set(a, [...(sides.get(a) ?? []), p]);
  }
  const moved = new Map<LibPin, LibPin[]>();
  let growDown = 0, growRight = 0;
  for (const [angle, pins] of sides) {
    const vertical = angle === 0 || angle === 180; // pins on the left or right: stacked downwards (lib y decreasing)
    const order = [...pins].sort((a, b) => (vertical ? b.at.y - a.at.y : a.at.x - b.at.x));
    let shift = 0;
    let lastPlain: Point | undefined; // where the last plain pin on this side went
    for (const p of order) {
      let base = vertical ? { x: p.at.x, y: p.at.y - shift } : { x: p.at.x + shift, y: p.at.y };
      if (!isBundlePin(p)) {
        moved.set(p, [{ ...p, at: P(base.x, base.y) }]);
        lastPlain = base;
        continue;
      }
      // The contacts' bus column takes the row before the first contact (its entries come from there): a plain pin
      // right before the connector pin would have its wire on the column's end, so a free row is left (batch 32 review).
      if (lastPlain && Math.abs(vertical ? lastPlain.y - base.y : base.x - lastPlain.x) < 2 * G - 1e-6) {
        shift += G;
        base = vertical ? { x: p.at.x, y: p.at.y - shift } : { x: p.at.x + shift, y: p.at.y };
      }
      lastPlain = undefined;
      const d = dirOf(p.angle);
      const len = p.length > 0 ? p.length : G;
      const out = { x: -d.x * (len - p.length), y: -d.y * (len - p.length) };
      moved.set(p, p.members!.map((_, k) => memberPin(p, k, P(base.x + out.x + (vertical ? 0 : k * G), base.y + out.y - (vertical ? k * G : 0)), len)));
      shift += p.members!.length * G;
    }
    if (vertical) growDown = Math.max(growDown, shift);
    else growRight = Math.max(growRight, shift);
  }
  const pins = lib.pins.flatMap((p) => moved.get(p) ?? [p]);
  const graphics = lib.graphics.map((g) => {
    if (g.kind !== "rect") return g;
    const lo = Math.min(g.a.y, g.b.y), hi = Math.max(g.a.x, g.b.x);
    const fix = (q: Point) => ({ x: q.x === hi ? r4(q.x + growRight) : q.x, y: q.y === lo ? r4(q.y - growDown) : q.y });
    return { ...g, a: fix(g.a), b: fix(g.b) };
  });
  return { ...lib, pins, graphics };
}

/** A connector pin as placed on a sheet. */
export interface BundleEnd {
  symbol: SymbolInstance;
  pin: LibPin;
  /** Its connection point on the sheet. */
  at: Point;
}

/** A bundle line on one page: the wires joined to each other whose ends touch connector pins. */
export interface BundleLine {
  /** Indices into the page's `wires`. */
  wires: number[];
  ends: BundleEnd[];
  /** A KiCad bus label on the line (`A1_J1{P1 …}`), naming the members' nets. */
  label?: Label;
  /** Plain pins the line touches (an error: a connector pin wired to one contact). */
  plainPins: { symbol: SymbolInstance; pin: LibPin }[];
}

/** The pins of a placed part in its unit and body style, with their sheet positions. */
export function placedPinsOf(doc: SheetDoc, sym: SymbolInstance, unit = sym.annotations[0]?.unit ?? sym.unit): { pin: LibPin; at: Point }[] {
  const lib = doc.libSymbols[sym.libId];
  if (!lib) return [];
  const t = symbolTransform(sym.rotation, sym.mirror);
  return lib.pins
    .filter((p) => (p.unit === 0 || p.unit === unit) && (p.bodyStyle === 0 || p.bodyStyle === sym.bodyStyle))
    .map((pin) => ({ pin, at: applyTransform(sym.at, t, pin.at) }));
}

const linesOf = new WeakMap<SheetDoc, BundleLine[]>();

/** A page's bundle lines (remembered per page object: pages are immutable values). Empty when no part has a connector pin. */
export function bundleLines(doc: SheetDoc): BundleLine[] {
  const known = linesOf.get(doc);
  if (known) return known;
  const out = computeLines(doc);
  linesOf.set(doc, out);
  return out;
}

function computeLines(doc: SheetDoc): BundleLine[] {
  const ends = new Map<string, BundleEnd[]>();
  const plain = new Map<string, { symbol: SymbolInstance; pin: LibPin }[]>();
  for (const sym of doc.symbols) {
    if (!hasBundles(doc.libSymbols[sym.libId])) continue;
    for (const { pin, at } of placedPinsOf(doc, sym)) if (isBundlePin(pin)) ends.set(pointKey(at), [...(ends.get(pointKey(at)) ?? []), { symbol: sym, pin, at }]);
  }
  if (!ends.size) return [];
  for (const sym of doc.symbols) for (const { pin, at } of placedPinsOf(doc, sym)) if (!isBundlePin(pin)) plain.set(pointKey(at), [...(plain.get(pointKey(at)) ?? []), { symbol: sym, pin }]);
  // Union-find over points: wire ends, junctions on wires.
  const parent = new Map<string, string>();
  const find = (a: string): string => {
    let r = a;
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!;
    parent.set(a, r);
    return r;
  };
  const union = (a: string, b: string) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  doc.wires.forEach((w) => {
    union(pointKey(w.a), pointKey(w.b));
    for (const j of doc.junctions) if (onSegment(j, w.a, w.b)) union(pointKey(w.a), pointKey(j));
  });
  const groups = new Map<string, BundleLine>();
  const group = (root: string) => groups.get(root) ?? groups.set(root, { wires: [], ends: [], plainPins: [] }).get(root)!;
  for (const [k, es] of ends) group(find(k)).ends.push(...es);
  for (const root of [...groups.keys()]) if (!groups.get(root)!.ends.length) groups.delete(root);
  doc.wires.forEach((w, i) => {
    const g = groups.get(find(pointKey(w.a)));
    if (g) g.wires.push(i);
  });
  for (const [k, ps] of plain) groups.get(find(k))?.plainPins.push(...ps);
  for (const l of doc.labels) {
    if (!isBusName(l.text)) continue;
    for (const g of groups.values()) if (!g.label && g.wires.some((i) => onSegment(l.at, doc.wires[i]!.a, doc.wires[i]!.b))) g.label = l;
  }
  const refOf = (s: SymbolInstance) => s.annotations[0]?.reference ?? s.fields["Reference"] ?? "";
  return [...groups.values()]
    .filter((g) => g.wires.length || g.ends.length > 1)
    .map((g) => ({ ...g, ends: g.ends.sort((a, b) => natural(refOf(a.symbol), refOf(b.symbol)) || natural(a.pin.number, b.pin.number)) }));
}

/** What a bundle line can't join, in words; undefined when it joins member i to member i. */
export function bundleLineProblem(line: BundleLine, refOf: (s: SymbolInstance) => string, aliases: Record<string, string[]> = {}): string | undefined {
  const name = (e: BundleEnd) => `${refOf(e.symbol)}.${e.pin.name || e.pin.number} (${pinWidth(e.pin)})`;
  if (line.plainPins.length) return `${line.ends.map(name).join(", ")} is wired to ${line.plainPins.map((p) => `${refOf(p.symbol)}.${p.pin.number}`).join(", ")}, a single contact: wire a connector pin only to a connector pin of the same width`;
  if (line.ends.length < 2) return undefined;
  const widths = new Set(line.ends.map((e) => pinWidth(e.pin)));
  if (widths.size > 1) return `connector pins of different widths are joined: ${line.ends.map(name).join(", ")}. Nothing is connected; a trunk splits into branches inside a cable cell, not on the sheet`;
  // Two members named alike would be one net: contacts shorted (batch 32 review fix 3). The default names are made
  // unique (memberSuffixes); a bus label of the line's own can still repeat a member.
  const lab = bundleLineLabel(line, refOf, aliases);
  if (lab) {
    const twice = lab.members.filter((m, i) => lab.members.indexOf(m) !== i);
    if (twice.length) return `the bus label ${lab.text} on ${line.ends.map(name).join(", ")} names ${[...new Set(twice)].join(", ")} twice, which would short those contacts: give every member its own name`;
  }
  return undefined;
}

/** "P3" for a block contact "J1.3"; a member's own name otherwise. */
const suffixOf = (m: { number: string; name: string }) => {
  const i = m.number.lastIndexOf(".");
  return i > 0 ? `P${m.number.slice(i + 1)}` : m.name.replace(/[\s{}[\]]+/g, "_");
};
const plainName = (t: string) => t.replace(/[^A-Za-z0-9_+-]+/g, "_").replace(/^_+|_+$/g, "");
const allDifferent = (xs: string[]) => xs.every((x) => x !== "") && new Set(xs).size === xs.length;

/**
 * The member names a line's default bus label uses, all different (batch 32 review fix 3): "P<contact>" when those
 * differ (J1.1 … J1.n), else the whole contact number made a plain name (U1.1, U2.1 → U1_1, U2_1), else P1 … Pn by
 * position. Members `U1.1` and `U2.1` were both "P1" before, which joined them into one net.
 */
export function memberSuffixes(members: { number: string; name: string }[]): string[] {
  const short = members.map(suffixOf);
  if (allDifferent(short)) return short;
  const whole = members.map((m) => plainName(m.number));
  if (allDifferent(whole)) return whole;
  return members.map((_, i) => `P${i + 1}`);
}

/**
 * The bus label of a line: its own (`A1_J1{P1 …}`) when it has one with as many members as the line's width, else
 * `<first end's ref>_<its pin>{P<contact> …}`. Member i of every end is the net `<label member i>` (a local label).
 */
export function bundleLineLabel(line: BundleLine, refOf: (s: SymbolInstance) => string, aliases: Record<string, string[]> = {}): { text: string; members: string[]; own: boolean } | undefined {
  const first = line.ends[0];
  if (!first) return undefined;
  const width = pinWidth(first.pin);
  if (line.label) {
    const m = busMembers(line.label.text, aliases);
    if (m.length === width) return { text: line.label.text, members: m, own: true };
  }
  const base = `${refOf(first.symbol)}_${(first.pin.name || first.pin.number).replace(/[\s{}[\].]+/g, "_")}`;
  const sfx = memberSuffixes(first.pin.members!);
  const text = `${base}{${sfx.join(" ")}}`;
  return { text, members: busMembers(text, aliases), own: false };
}

/** A problem with connector pins, for the system check and the electrical rules check. */
export interface BundleProblem {
  file: string;
  message: string;
  /** The line's wires (uuids) and the connector pins it touches. */
  wires: string[];
  pins: { symbol: string; pin: string }[];
}

/** Every bundle line that joins nothing because of its widths, or wires a connector pin to a single contact. */
export function bundleProblems(project: Project): BundleProblem[] {
  const out: BundleProblem[] = [];
  const aliases: Record<string, string[]> = Object.assign({}, ...Object.values(project.sheets).map((d) => d.busAliases ?? {}));
  for (const [file, doc] of Object.entries(project.sheets)) {
    const refOf = (s: SymbolInstance) => s.annotations[0]?.reference ?? s.fields["Reference"] ?? "";
    for (const line of bundleLines(doc)) {
      const message = bundleLineProblem(line, refOf, aliases);
      if (message) out.push({ file, message, wires: line.wires.flatMap((i) => (doc.wires[i]!.uuid ? [doc.wires[i]!.uuid!] : [])), pins: line.ends.map((e) => ({ symbol: e.symbol.uuid, pin: e.pin.number })) });
    }
  }
  return out;
}

/** Sheet-space direction of a lib vector under a part's orientation. */
const sheetVec = (sym: SymbolInstance, v: Point): Point => {
  const t = symbolTransform(sym.rotation, sym.mirror);
  return { x: t.x1 * v.x + t.y1 * v.y, y: t.x2 * v.x + t.y2 * v.y };
};

/** A stable KiCad-shaped uuid for a drawn piece: the part's uuid with its last 12 digits from a hash of `seed`. */
function pieceId(owner: string, seed: string): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < seed.length; i++) {
    const c = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ c, 2246822519) >>> 0;
  }
  const tail = (h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0")).slice(0, 12);
  const head = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-/i.test(owner) ? owner.slice(0, 24) : "00000000-0000-4000-8000-";
  return `${head}${tail}`;
}

export interface ExpandOptions {
  /** Which parts are drawn with their contacts; default every part with a connector pin (KiCad export). */
  which?: (sym: SymbolInstance, file: string) => boolean;
  /** Give an expanded part's library symbol a new id (`<id>~contacts`), for a view that mixes expanded and collapsed copies of one symbol. */
  newIds?: boolean;
  /**
   * Keep a line that joins nothing (different widths) as it is drawn (the view). Without it (KiCad export) such a line
   * is left out where an end is expanded: it joined nothing, and its old ends would lie across the contacts' wires.
   */
  keepBroken?: boolean;
}

/** The library id of a symbol drawn with its contacts, in a view that mixes both. */
export const expandedLibId = (libId: string) => `${libId}~contacts`;

/**
 * The project drawn in KiCad's form where asked: connector pins as one pin per member, their lines as buses, and at
 * each expanded end a bus entry, a wire and a member label per contact (how `link_connectors` drew links before
 * D0508). What is connected doesn't change: the member labels are the nets' names in both forms (connectivity.ts).
 * A line with a width problem is left a wire. Returns the same object when nothing is expanded.
 */
export function expandBundles(project: Project, opts: ExpandOptions = {}): Project {
  const which = opts.which ?? (() => true);
  let sheets: Record<string, SheetDoc> | undefined;
  const warnings: string[] = [];
  const aliases: Record<string, string[]> = Object.assign({}, ...Object.values(project.sheets).map((d) => d.busAliases ?? {}));
  for (const [file, doc] of Object.entries(project.sheets)) {
    const expand = doc.symbols.filter((s) => hasBundles(doc.libSymbols[s.libId]) && which(s, file));
    if (!expand.length) continue;
    const ex = new Set(expand.map((s) => s.uuid));
    const refOf = (s: SymbolInstance) => s.annotations[0]?.reference ?? s.fields["Reference"] ?? "";
    const libSymbols = { ...doc.libSymbols };
    const done = new Set<string>();
    const exId = (libId: string) => (opts.newIds ? expandedLibId(libId) : libId);
    const symbols = doc.symbols.map((s) => {
      if (!ex.has(s.uuid)) return s;
      const id = exId(s.libId);
      if (!done.has(id)) (done.add(id), (libSymbols[id] = { ...expandSymbol(doc.libSymbols[s.libId]!), libId: id }));
      return id === s.libId ? s : { ...s, libId: id };
    });
    const wires: (Wire | undefined)[] = [...doc.wires];
    const buses = [...doc.buses];
    const busEntries: BusEntry[] = [...doc.busEntries];
    const labels: Label[] = [...doc.labels];
    /** What the contacts are drawn with (their wires' ends, bus columns): no wire of the sheet may touch these. */
    const contactPts: Point[] = [];
    const contactCols: { a: Point; b: Point }[] = [];
    for (const line of bundleLines(doc)) {
      const expandedEnds = line.ends.filter((e) => ex.has(e.symbol.uuid));
      if (!expandedEnds.length) continue;
      if (bundleLineProblem(line, refOf, aliases)) {
        if (!opts.keepBroken) for (const i of line.wires) wires[i] = undefined;
        continue;
      }
      const lab = bundleLineLabel(line, refOf, aliases)!;
      // The line's wires become bus wires; an end on an expanded connector pin moves onto its bus column.
      const moveTo = new Map<string, Point>();
      for (const e of expandedEnds) {
        const n = e.pin.members!.length;
        const o = sheetVec(e.symbol, { x: -dirOf(e.pin.angle).x, y: -dirOf(e.pin.angle).y }); // outward, on the sheet
        const exLib = libSymbols[exId(e.symbol.libId)]!;
        const id = (what: string, k: number) => pieceId(e.symbol.uuid, `${e.pin.number}/${what}/${k}`);
        const t = symbolTransform(e.symbol.rotation, e.symbol.mirror);
        const pts = e.pin.members!.map((m) => {
          const mp = exLib.pins.find((p) => p.number === m.number && (p.unit === e.pin.unit || p.unit === 0));
          return mp ? applyTransform(e.symbol.at, t, mp.at) : e.at;
        });
        const d = n > 1 ? { x: Math.sign(r4(pts[1]!.x - pts[0]!.x)), y: Math.sign(r4(pts[1]!.y - pts[0]!.y)) } : { x: Math.abs(o.y), y: Math.abs(o.x) };
        const col = (k: number) => P(pts[k]!.x + o.x * 2 * G - d.x * G, pts[k]!.y + o.y * 2 * G - d.y * G);
        // Where the line now ends: on the column, level with the first contact (KiCad joins bus ends, so the column is split there).
        const q = P(pts[0]!.x + o.x * 2 * G, pts[0]!.y + o.y * 2 * G);
        moveTo.set(pointKey(e.at), q);
        if (pointKey(col(0)) !== pointKey(q)) buses.push({ uuid: id("column", 0), a: col(0), b: q });
        if (n > 1) buses.push({ uuid: id("column", 1), a: q, b: col(n - 1) });
        contactCols.push({ a: col(0), b: col(n - 1) });
        pts.forEach((p, k) => {
          const w = P(p.x + o.x * G, p.y + o.y * G);
          const b = col(k);
          busEntries.push({ uuid: id("entry", k), at: b, size: P(w.x - b.x, w.y - b.y) });
          wires.push({ uuid: id("wire", k), a: w, b: p });
          contactPts.push(w, p);
          labels.push({ uuid: id("label", k), kind: "local", text: lab.members[k]!, at: w, angle: o.x < 0 ? 180 : o.y !== 0 ? (o.y < 0 ? 90 : 270) : 0, size: 1.27 });
        });
      }
      const lineBuses: { a: Point; b: Point }[] = [];
      for (const i of line.wires) {
        const w = doc.wires[i]!;
        wires[i] = undefined;
        const a = moveTo.get(pointKey(w.a)) ?? w.a, b = moveTo.get(pointKey(w.b)) ?? w.b;
        if (pointKey(a) !== pointKey(b)) (buses.push({ ...(w.uuid ? { uuid: w.uuid } : {}), a, b }), lineBuses.push({ a, b }));
      }
      // The line's bus label goes on the line as it now runs (batch 32 review: it was put at the middle of the old wire,
      // which is off the bus once its ends move onto the bus columns). A label of its own left off the bus moves too.
      const longest = [...lineBuses].sort((a, b) => Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y) - Math.hypot(a.b.x - a.a.x, a.b.y - a.a.y))[0];
      const at = longest ? P((longest.a.x + longest.b.x) / 2, (longest.a.y + longest.b.y) / 2) : moveTo.values().next().value!;
      if (!lab.own) labels.push({ uuid: pieceId(line.ends[0]!.symbol.uuid, `${line.ends[0]!.pin.number}/bus-label`), kind: "local", text: lab.text, at, angle: 0, size: 1.27 });
      else if (line.label && lineBuses.length && !lineBuses.some((b) => onSegment(line.label!.at, b.a, b.b))) {
        const k = labels.indexOf(line.label);
        if (k >= 0) labels[k] = { ...line.label, at };
      }
    }
    // Plain pins after a connector pin on its side move on by its width (expandSymbol); what touched them follows
    // (batch 32 review fix 2: wires to them were left where the pins had been, on a contact's wire). For each moved
    // pin: its new place, the outward direction on the sheet, and its rank `j` on its side (0 nearest the connector).
    const moved = new Map<string, { to: Point; out: Point; j: number; name: string }>();
    for (const s of expand) {
      const before = placedPinsOf(doc, s);
      const after = placedPinsOf({ ...doc, libSymbols } as SheetDoc, symbols.find((x) => x.uuid === s.uuid)!);
      const bySide = new Map<number, { from: Point; to: Point; pin: LibPin }[]>();
      for (const b of before) {
        if (isBundlePin(b.pin)) continue;
        const a = after.find((x) => x.pin.number === b.pin.number && x.pin.unit === b.pin.unit && x.pin.bodyStyle === b.pin.bodyStyle && !x.pin.members);
        if (!a || pointKey(a.at) === pointKey(b.at)) continue;
        const side = ((Math.round(b.pin.angle) % 360) + 360) % 360;
        bySide.set(side, [...(bySide.get(side) ?? []), { from: b.at, to: a.at, pin: b.pin }]);
      }
      for (const list of bySide.values()) {
        const along = (q: { from: Point; to: Point }) => Math.abs(q.to.x - q.from.x) > 1e-6 ? (q.to.x - q.from.x > 0 ? q.from.x : -q.from.x) : (q.to.y - q.from.y > 0 ? q.from.y : -q.from.y);
        list.sort((x, y) => along(x) - along(y)).forEach((q, j) => {
          const d = dirOf(q.pin.angle);
          moved.set(pointKey(q.from), { to: P(q.to.x, q.to.y), out: sheetVec(s, { x: -d.x, y: -d.y }), j, name: `${refOf(s)}.${q.pin.name || q.pin.number}` });
        });
      }
    }
    let junctions = doc.junctions, noConnects = doc.noConnects;
    /** Wires this step moved or drew, with the points they may touch (what they touched before, moved): checked below. */
    const changed: { i: number; pin: string; allowed: Set<string> }[] = [];
    if (moved.size) {
      const to = (q: Point) => moved.get(pointKey(q))?.to;
      const add = (q: Point, d: Point) => P(q.x + d.x, q.y + d.y);
      // What else sits on an original wire's end (other wires' ends, labels, pins, junctions, no-connects).
      const atPoint = (q: Point, except: number) => ({
        wires: doc.wires.map((w, j) => ({ w, j })).filter(({ w, j }) => j !== except && wires[j] && (pointKey(w.a) === pointKey(q) || pointKey(w.b) === pointKey(q))),
        other: doc.labels.some((l) => pointKey(l.at) === pointKey(q)) || doc.junctions.some((x) => pointKey(x) === pointKey(q)) || doc.noConnects.some((x) => pointKey(x) === pointKey(q))
          || doc.symbols.some((x) => placedPinsOf(doc, x).some((pp) => pointKey(pp.at) === pointKey(q))),
      });
      const labelsOn = (w: Wire) => doc.labels.map((l, k) => ({ l, k })).filter(({ l }) => onSegment(l.at, w.a, w.b) && pointKey(l.at) !== pointKey(w.a) && pointKey(l.at) !== pointKey(w.b));
      const shiftLabels = (w: Wire, d: Point) => {
        for (const { l, k } of labelsOn(w)) labels[k] = { ...l, at: add(l.at, d) };
      };
      doc.wires.forEach((w, i) => {
        if (!wires[i]) return;
        const ma = moved.get(pointKey(w.a)), mb = moved.get(pointKey(w.b));
        if (!ma && !mb) return;
        const pin = (ma ?? mb)!.name;
        const da = ma && { x: ma.to.x - w.a.x, y: ma.to.y - w.a.y }, db = mb && { x: mb.to.x - w.b.x, y: mb.to.y - w.b.y };
        // 1. Both ends moved alike (two parts drawn the same way, wired pin to pin): the wire moves with them.
        if (da && db && r4(da.x) === r4(db.x) && r4(da.y) === r4(db.y)) {
          wires[i] = { ...w, a: ma!.to, b: mb!.to };
          shiftLabels(w, da);
          changed.push({ i, pin, allowed: new Set([pointKey(ma!.to), pointKey(mb!.to)]) });
          return;
        }
        // 2. One end moved, and its far end turns into one other wire running the way the pin moved, with nothing else
        // there: the segment moves with the pin and the next one stretches to meet it, as dragging a part does in KiCad.
        if (!!ma !== !!mb) {
          const m = (ma ?? mb)!, d = (da ?? db)!, far = ma ? w.b : w.a;
          const there = atPoint(far, i);
          const next = there.wires.length === 1 && !there.other ? there.wires[0]! : undefined;
          const nf = next && (pointKey(next.w.a) === pointKey(far) ? next.w.b : next.w.a);
          const alongShift = nf && onSegment(P(nf.x - far.x, nf.y - far.y), P(0, 0), P(d.x * 1e3, d.y * 1e3)) || (nf && onSegment(P(far.x - nf.x, far.y - nf.y), P(0, 0), P(d.x * 1e3, d.y * 1e3)));
          const untouched = next && !moved.has(pointKey(next.w.a)) && !moved.has(pointKey(next.w.b)) && wires[next.j] === next.w;
          if (next && nf && alongShift && untouched && pointKey(add(far, d)) !== pointKey(nf)) {
            const nfar = add(far, d);
            wires[i] = ma ? { ...w, a: m.to, b: nfar } : { ...w, a: nfar, b: m.to };
            shiftLabels(w, d);
            wires[next.j] = pointKey(next.w.a) === pointKey(far) ? { ...next.w, a: nfar } : { ...next.w, b: nfar };
            changed.push({ i, pin, allowed: new Set([pointKey(m.to), pointKey(nfar)]) }, { i: next.j, pin, allowed: new Set([pointKey(nfar), pointKey(nf)]) });
            return;
          }
        }
        // 3. Else, at each moved end whose wire leaves straight outward: the wire is cut back (3 + j) grid steps out, past
        // the contacts' wires, entries and bus column (2 steps), and a dog-leg joins it to the pin's new place. The rank
        // j gives each pin its own column, so the legs of neighbouring pins never lie on each other.
        const reach = (mm: typeof ma, q: Point, far: Point) => {
          if (!mm) return 0;
          const v = { x: far.x - q.x, y: far.y - q.y };
          const len = Math.hypot(v.x, v.y);
          const straight = len > 0 && Math.abs(v.x / len - mm.out.x) < 1e-6 && Math.abs(v.y / len - mm.out.y) < 1e-6;
          return straight ? (3 + mm.j) * G : -1;
        };
        const ra = reach(ma, w.a, w.b), rb = reach(mb, w.b, w.a);
        if (ra >= 0 && rb >= 0 && ra + rb < Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) - 1e-6) {
          const allowed = new Set([pointKey(w.a), pointKey(w.b)]);
          const cut = (mm: NonNullable<typeof ma>, q: Point, r: number) => {
            const x = P(q.x + mm.out.x * r, q.y + mm.out.y * r);
            const c = P(x.x + mm.to.x - q.x, x.y + mm.to.y - q.y);
            const id = (k: string) => pieceId(w.uuid ?? `${pointKey(q)}`, `follow/${pointKey(q)}/${k}`);
            wires.push({ uuid: id("leg"), a: mm.to, b: c }, { uuid: id("join"), a: c, b: x });
            for (const [j, ends] of [[wires.length - 2, [mm.to, c]], [wires.length - 1, [c, x]]] as const) changed.push({ i: j, pin, allowed: new Set(ends.map(pointKey)) });
            allowed.add(pointKey(x));
            return x;
          };
          wires[i] = { ...w, a: ma ? cut(ma, w.a, ra) : w.a, b: mb ? cut(mb, w.b, rb) : w.b };
          changed.push({ i, pin, allowed });
          return;
        }
        // 4. A wire that doesn't leave the pin straight (or is too short): drawn from the new place straight to its far end.
        wires[i] = { ...w, a: ma?.to ?? w.a, b: mb?.to ?? w.b };
        changed.push({ i, pin, allowed: new Set([pointKey(wires[i]!.a), pointKey(wires[i]!.b)]) });
        const off = labelsOn(w).find(({ l }) => !onSegment(l.at, wires[i]!.a, wires[i]!.b));
        if (off) warnings.push(`${file}: the label ${off.l.text} was on the wire to ${pin}, which moved where the part is drawn with its contacts; the label is no longer on it`);
      });
      for (let i = 0; i < doc.labels.length; i++) {
        const m = to(labels[i]!.at);
        if (m) labels[i] = { ...labels[i]!, at: m };
      }
      junctions = junctions.map((j) => to(j) ?? j);
      noConnects = noConnects.map((n) => to(n) ?? n);
    }
    // Any wire of the sheet that lies on a contact's wire end or bus column would join it in KiCad: a wire drawn through
    // where the contacts now are. And a moved or drawn wire that touches something it didn't touch before (a pin, a
    // label, another wire's end, or its end on another wire). Both said in the warnings, so export never shorts quietly.
    for (let i = 0; i < doc.wires.length; i++) {
      const w = wires[i];
      if (!w) continue;
      const hit = contactPts.find((q) => onSegment(q, w.a, w.b)) ?? [w.a, w.b].find((q) => contactCols.some((c) => onSegment(q, c.a, c.b)));
      if (hit) warnings.push(`${file}: a wire through (${hit.x}, ${hit.y}) lies where a part's contacts are drawn and may join one in KiCad; move it away from the connector pin`);
    }
    if (changed.length) {
      const all = wires.map((w, j) => ({ w, j })).filter((x): x is { w: Wire; j: number } => !!x.w);
      const points: Point[] = [
        ...labels.map((l) => l.at), ...junctions, ...noConnects, ...busEntries.flatMap((e) => [e.at, P(e.at.x + e.size.x, e.at.y + e.size.y)]),
        ...symbols.flatMap((x) => placedPinsOf({ ...doc, libSymbols } as SheetDoc, x).map((q) => q.at)),
      ];
      const own = new Set(changed.map((c) => c.i));
      for (const { i, pin, allowed } of changed) {
        const w = wires[i]!;
        const hit = [...points, ...all.filter((o) => o.j !== i).flatMap((o) => [o.w.a, o.w.b])].find((q) => !allowed.has(pointKey(q)) && onSegment(q, w.a, w.b))
          ?? [w.a, w.b].find((q) => all.some((o) => o.j !== i && !own.has(o.j) && onSegment(q, o.w.a, o.w.b) && pointKey(q) !== pointKey(o.w.a) && pointKey(q) !== pointKey(o.w.b)));
        if (hit) warnings.push(`${file}: the wire to ${pin}, moved where the part is drawn with its contacts, touches (${hit.x}, ${hit.y}) and may join something there in KiCad; redraw that wire`);
      }
    }
    const kicad = doc.kicad ? { ...doc.kicad, libSymbols: Object.fromEntries(Object.entries(doc.kicad.libSymbols).filter(([id]) => !expand.some((s) => s.libId === id))), items: Object.fromEntries(Object.entries(doc.kicad.items).filter(([id]) => !ex.has(id))) } : undefined;
    sheets ??= { ...project.sheets };
    sheets[file] = { ...doc, libSymbols, symbols, wires: wires.filter((w): w is Wire => !!w), buses, busEntries, labels, junctions, noConnects, ...(kicad ? { kicad } : {}) };
  }
  return sheets ? { ...project, sheets, ...(warnings.length ? { warnings: [...project.warnings, ...warnings] } : {}) } : project;
}

/** Each bundle line's drawing on a collapsed sheet: its wires, the spot for the slash and its width. */
export interface BundleMark {
  wires: number[];
  width: number;
  /** Where to draw the slash (the middle of the line's longest wire) and the wire's direction there. */
  at: Point;
  horizontal: boolean;
  problem?: string;
  /** The line's bus label text (its own or the one export writes) and member net names. */
  label?: string;
  members: string[];
  ends: { ref: string; pin: string; symbol: string }[];
}

/** What the schematic draws for bundle lines on a page (wires thick, a slash and the width). */
export function bundleMarks(doc: SheetDoc, aliases: Record<string, string[]> = {}): BundleMark[] {
  const refOf = (s: SymbolInstance) => s.annotations[0]?.reference ?? s.fields["Reference"] ?? "";
  return bundleLines(doc).map((line) => {
    const problem = bundleLineProblem(line, refOf, aliases);
    const lab = problem ? undefined : bundleLineLabel(line, refOf, aliases);
    const longest = line.wires.map((i) => doc.wires[i]!).sort((a, b) => Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y) - Math.hypot(a.b.x - a.a.x, a.b.y - a.a.y))[0];
    const at = longest ? P((longest.a.x + longest.b.x) / 2, (longest.a.y + longest.b.y) / 2) : line.ends[0]!.at;
    return {
      wires: line.wires,
      width: Math.max(...line.ends.map((e) => pinWidth(e.pin))),
      at,
      horizontal: longest ? Math.abs(longest.b.x - longest.a.x) >= Math.abs(longest.b.y - longest.a.y) : true,
      ...(problem ? { problem } : {}),
      ...(lab ? { label: lab.text } : {}),
      members: lab?.members ?? [],
      ends: line.ends.map((e) => ({ ref: refOf(e.symbol), pin: e.pin.number, symbol: e.symbol.uuid })),
    };
  });
}

/**
 * The bus labels a wire tool writes with new wires (batch 32 review fix 5): a bundle line the new wires make or join
 * that has no label of its own gets one, named as its default (`A1_J1{P1 …}`) at the middle of its longest new wire.
 * Written down, the name no longer follows whichever end sorts first, so renaming or annotating parts keeps the nets.
 * Lines with a width problem get none (they join nothing).
 */
export function labelsForNewWires(doc: SheetDoc, added: { a: Point; b: Point }[], aliases: Record<string, string[]> = doc.busAliases ?? {}): { text: string; at: Point }[] {
  if (!added.length || !doc.symbols.some((s) => hasBundles(doc.libSymbols[s.libId]))) return [];
  const first = doc.wires.length;
  const next: SheetDoc = { ...doc, wires: [...doc.wires, ...added.map((w) => ({ a: w.a, b: w.b }))] };
  const refOf = (s: SymbolInstance) => s.annotations[0]?.reference ?? s.fields["Reference"] ?? "";
  const out: { text: string; at: Point }[] = [];
  for (const line of computeLines(next)) {
    const mine = line.wires.filter((i) => i >= first);
    if (!mine.length || line.label || line.ends.length < 2 || bundleLineProblem(line, refOf, aliases)) continue;
    const lab = bundleLineLabel(line, refOf, aliases);
    if (!lab) continue;
    const w = mine.map((i) => next.wires[i]!).sort((p, q) => Math.hypot(q.b.x - q.a.x, q.b.y - q.a.y) - Math.hypot(p.b.x - p.a.x, p.b.y - p.a.y))[0]!;
    out.push({ text: lab.text, at: P((w.a.x + w.b.x) / 2, (w.a.y + w.b.y) / 2) });
  }
  return out;
}
