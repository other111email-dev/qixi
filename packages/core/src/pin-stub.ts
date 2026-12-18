/**
 * Every connection has a wire, so every net can be clicked (batch 16 item 10, D0359). Nets are
 * first-class objects (their card holds "Powered from outside", D0332), so there must always be a wire
 * on the sheet to click for each one. Zhinü never makes a connection by putting one thing's connection
 * point straight on another's pin end: it puts a short wire between them (one grid step, 2.54 mm, or
 * longer when that spot is taken).
 *
 * Connectivity itself doesn't change: items at one point stay connected, as in KiCad 9.0.8
 * (eeschema/connection_graph.cpp CONNECTION_GRAPH::updateItemConnectivity, D0163); this file only
 * decides where new things go and finds the old joins that have no wire.
 *
 * - `bareJoins`: points where a pin end, a power symbol, a label or a sheet pin meets another with no
 *   wire touching the point (the lint `net_no_wire`, and the old `pin_touch`).
 * - `stubSpot`: where X goes to connect to a pin end (out along the pin, the first clear spot).
 * - `stubFix`: the commands that add the stub to a bare join (one undo step).
 * - `dropStub`: for something being placed, pasted or moved: the shift that keeps its connection points
 *   off bare pin ends, plus the stub wires.
 *
 * Portable (D0019).
 */
import { applyTransform, onSegment, pointKey, symbolTransform } from "./geometry.ts";
import type { Clip } from "./clipboard.ts";
import type { LibSymbol, Point, Rotation, SheetDoc } from "./model.ts";
import { isPowerFlag } from "./power-nets.ts";

/** One grid step (KiCad's default 50 mil schematic grid). */
export const STUB = 2.54;
export type Dir = 0 | 90 | 180 | 270;
/** Unit vectors on the sheet (y down): 0 right, 90 up, 180 left, 270 down, as pinLocation's `outward`. */
export const DIR_VEC: Record<Dir, Point> = { 0: { x: 1, y: 0 }, 90: { x: 0, y: -1 }, 180: { x: -1, y: 0 }, 270: { x: 0, y: 1 } };
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
const along = (p: Point, d: Dir, k: number): Point => ({ x: r4(p.x + DIR_VEC[d].x * k), y: r4(p.y + DIR_VEC[d].y * k) });

/** Something with a connection point on a sheet. */
export interface ConnPoint {
  at: Point;
  kind: "pin" | "power" | "label" | "sheetPin";
  /** The symbol, label or sheet box it belongs to. */
  uuid: string;
  /** Pin number (pins, power symbol pins) or name (sheet pins). */
  pin?: string;
  /** The way a wire leaves it (away from its body); labels have none. */
  outward?: Dir;
}

/**
 * A pin's outward direction on the sheet, from its library angle (towards the body) and the symbol's
 * orientation; the same as resolve.ts pinLocation.
 */
export function pinOutward(angle: number, rotation: Rotation, mirror: "x" | "y" | null): Dir {
  const t = symbolTransform(rotation, mirror);
  const rad = (angle * Math.PI) / 180;
  const dx = Math.round(Math.cos(rad) * t.x1 + Math.sin(rad) * t.y1), dy = Math.round(Math.cos(rad) * t.x2 + Math.sin(rad) * t.y2);
  return dx > 0 ? 180 : dx < 0 ? 0 : dy > 0 ? 90 : 270;
}

/** Pin ends of one symbol (a symbol on the sheet or one being placed). Hidden pins only on power symbols; PWR_FLAGs none (they aren't drawn, D0332). */
export function symbolPinEnds(lib: LibSymbol, s: { uuid: string; at: Point; rotation: Rotation; mirror: "x" | "y" | null; unit?: number; bodyStyle?: number }): ConnPoint[] {
  if (isPowerFlag(lib)) return [];
  const power = lib.power !== "none";
  const t = symbolTransform(s.rotation, s.mirror);
  const unit = s.unit ?? 1, body = s.bodyStyle ?? 1;
  const out: ConnPoint[] = [];
  for (const p of lib.pins) {
    if ((p.unit !== 0 && p.unit !== unit) || (p.bodyStyle !== 0 && p.bodyStyle !== body)) continue;
    if (p.hidden && !power) continue;
    out.push({ at: applyTransform(s.at, t, p.at), kind: power ? "power" : "pin", uuid: s.uuid, pin: p.number, outward: pinOutward(p.angle, s.rotation, s.mirror) });
  }
  return out;
}

/** Sheet pins point out of their box: right edge right, top edge up, and so on (KiCad's stored angle, model.ts SHEET_PIN_ANGLE). */
const sheetPinOut = (angle: number): Dir => {
  const a = ((Math.round(angle) % 360) + 360) % 360;
  return a === 0 || a === 90 || a === 180 || a === 270 ? a : 180;
};

/** Every connection point on a sheet that isn't a wire: pin ends, power symbol pins, labels, sheet pins. */
export function connPoints(doc: SheetDoc, except: ReadonlySet<string> = new Set()): ConnPoint[] {
  const out: ConnPoint[] = [];
  for (const s of doc.symbols) {
    const lib = doc.libSymbols[s.libId];
    if (!lib || except.has(s.uuid)) continue;
    out.push(...symbolPinEnds(lib, s));
  }
  for (const l of doc.labels) if (!except.has(l.uuid ?? "")) out.push({ at: l.at, kind: "label", uuid: l.uuid ?? "" });
  for (const sh of doc.sheets) if (!except.has(sh.uuid)) for (const p of sh.pins) out.push({ at: p.at, kind: "sheetPin", uuid: sh.uuid, pin: p.name, outward: sheetPinOut(p.angle) });
  return out;
}

/** Is a wire (end or passing through) at p? */
const wireAt = (doc: SheetDoc, p: Point, except: ReadonlySet<string> = new Set()) => doc.wires.some((w) => !except.has(w.uuid ?? "") && onSegment(p, w.a, w.b));

/** A point where things connect with no wire to click (D0359). */
export interface BareJoin {
  at: Point;
  items: ConnPoint[];
}

/**
 * Points where two or more connection points meet (from different symbols, labels or sheets) and no
 * wire touches the point: nothing there to click for the net.
 */
export function bareJoins(doc: SheetDoc): BareJoin[] {
  const by = new Map<string, ConnPoint[]>();
  for (const c of connPoints(doc)) by.set(pointKey(c.at), [...(by.get(pointKey(c.at)) ?? []), c]);
  const out: BareJoin[] = [];
  for (const items of by.values()) {
    const owners = new Set(items.map((c) => `${c.kind === "label" ? "l" : "s"}:${c.uuid}`));
    if (owners.size < 2) continue; // a part's own stacked pins
    if (items.every((c) => c.kind === "label")) continue; // labels on labels: no pin end there
    if (wireAt(doc, items[0]!.at)) continue;
    out.push({ at: items[0]!.at, items });
  }
  return out;
}

/** Is p free for a new connection point: no other connection point there and no wire through it? */
function freeAt(doc: SheetDoc, p: Point, except: ReadonlySet<string>, others: ConnPoint[]): boolean {
  const k = pointKey(p);
  if (others.some((c) => pointKey(c.at) === k)) return false;
  if (wireAt(doc, p, except)) return false;
  if (doc.junctions.some((j) => pointKey(j) === k)) return false;
  return true;
}
/** Is the stub from a to b clear: no connection point or wire strictly inside it (it would join them)? */
function clearRun(doc: SheetDoc, a: Point, b: Point, except: ReadonlySet<string>, others: ConnPoint[]): boolean {
  const ka = pointKey(a), kb = pointKey(b);
  const inside = (p: Point) => pointKey(p) !== ka && pointKey(p) !== kb && onSegment(p, a, b);
  if (others.some((c) => inside(c.at))) return false;
  for (const w of doc.wires) {
    if (except.has(w.uuid ?? "")) continue;
    if (inside(w.a) || inside(w.b) || onSegment(a, w.a, w.b) && onSegment(b, w.a, w.b)) return false;
  }
  return true;
}

/** Can a stub run from a to b: b free for a new connection point, nothing else on the way? */
export function stubClear(doc: SheetDoc, a: Point, b: Point, except: ReadonlySet<string> = new Set()): boolean {
  const others = connPoints(doc, except);
  return freeAt(doc, b, except, others) && clearRun(doc, a, b, except, others);
}

export interface StubSpot {
  /** Where the thing's connection point goes. */
  at: Point;
  /** The stub wire(s), from the pin end. */
  wires: [Point, Point][];
}

/**
 * Where X goes to connect at the pin end `pin` (whose wire leaves towards `outward`): out along the
 * pin, one grid step, else two, three, four; the first spot that touches nothing else wins (the last
 * one if all are taken: the lint then says so). `ok` may refuse a spot (e.g. X's body over a part).
 */
export function stubSpot(doc: SheetDoc, pin: Point, outward: Dir, opts: { except?: ReadonlySet<string>; ok?: (at: Point) => boolean; steps?: number[] } = {}): StubSpot {
  const except = opts.except ?? new Set<string>();
  const others = connPoints(doc, except);
  const tries = (opts.steps ?? [1, 2, 3, 4]).map((k) => along(pin, outward, k * STUB));
  const at = tries.find((p) => freeAt(doc, p, except, others) && clearRun(doc, pin, p, except, others) && (opts.ok?.(p) ?? true)) ?? tries[tries.length - 1]!;
  return { at, wires: [[pin, at]] };
}

/** Command shape the engine takes. */
export interface Cmd {
  type: string;
  args: Record<string, unknown>;
}

/**
 * The fix for a bare join (D0359): one item stays (a sheet pin, else the part with the most pins),
 * the others (labels, power symbols, then parts) move out along its pin by a stub, keeping their own
 * wires (objects.drag), and a wire joins the two points. One dispatch, one undo step.
 */
export function stubFix(doc: SheetDoc, file: string, join: BareJoin): Cmd[] {
  const pinsOf = (uuid: string) => {
    const s = doc.symbols.find((x) => x.uuid === uuid);
    return s ? (doc.libSymbols[s.libId]?.pins.length ?? 0) : 0;
  };
  const rank = (c: ConnPoint) => (c.kind === "sheetPin" ? 1000 : c.kind === "pin" ? 100 + pinsOf(c.uuid) : c.kind === "power" ? 1 : 0);
  const withDir = join.items.filter((c) => c.outward !== undefined);
  if (!withDir.length) return [];
  const stay = withDir.reduce((a, b) => (rank(b) > rank(a) ? b : a));
  const movers = [...new Set(join.items.filter((c) => c.uuid !== stay.uuid).map((c) => c.uuid))].filter(Boolean);
  // A sheet box can't come off its own pin; nothing to move if only sheets are left.
  const movable = movers.filter((u) => !doc.sheets.some((s) => s.uuid === u));
  if (!movable.length) return [];
  const except = new Set(movable);
  const spot = stubSpot(doc, join.at, stay.outward!, { except });
  const delta = { x: r4(spot.at.x - join.at.x), y: r4(spot.at.y - join.at.y) };
  return [
    { type: "objects.drag", args: { uuids: movable, delta } },
    { type: "wire.add", args: { sheet: file, a: join.at, b: spot.at } },
  ];
}

/**
 * Fixes for every bare join on a sheet (or only the one at `only`), worked out one after another on a
 * copy of the sheet so later stubs keep clear of earlier ones (and a part moved for one join isn't
 * moved again for its next). Joins between parts only (`pin_touch`) are fixed too unless `withParts`
 * is false. All in one list: one dispatch, one undo step.
 */
export function stubFixAll(doc: SheetDoc, file: string, opts: { only?: Point; withParts?: boolean } = {}): Cmd[] {
  const d = JSON.parse(JSON.stringify(doc)) as SheetDoc;
  const cmds: Cmd[] = [];
  const tried = new Set<string>();
  for (let i = 0; i < 500; i++) {
    const j = bareJoins(d).find((x) => !tried.has(pointKey(x.at)) && (!opts.only || pointKey(x.at) === pointKey(opts.only)) && (opts.withParts !== false || !x.items.every((c) => c.kind === "pin")));
    if (!j) break;
    tried.add(pointKey(j.at));
    const f = stubFix(d, file, j);
    if (!f.length) continue;
    cmds.push(...f);
    // The same on the copy: movers' points (and wire ends on them, as objects.drag stretches them) shift; the stub is drawn.
    const drag = f[0]!.args as { uuids: string[]; delta: Point }, wire = f[1]!.args as { a: Point; b: Point };
    const ids = new Set(drag.uuids);
    const mv = (p: Point) => ({ x: r4(p.x + drag.delta.x), y: r4(p.y + drag.delta.y) });
    const old = new Set(connPoints(d).filter((c) => ids.has(c.uuid)).map((c) => pointKey(c.at)));
    for (const w of d.wires) for (const e of ["a", "b"] as const) if (old.has(pointKey(w[e]))) w[e] = mv(w[e]);
    for (const s of d.symbols) if (ids.has(s.uuid)) s.at = mv(s.at);
    for (const l of d.labels) if (ids.has(l.uuid ?? "")) l.at = mv(l.at);
    d.wires.push({ uuid: `stub:${i}`, a: wire.a, b: wire.b } as SheetDoc["wires"][number]);
  }
  return cmds;
}

/** The net-can't-be-clicked lint's wording for a join (who's at the point). */
export function bareJoinText(doc: SheetDoc, join: BareJoin, refOf: (uuid: string) => string): string {
  const order = { power: 0, label: 1, sheetPin: 2, pin: 3 } as const;
  const names = [...join.items].sort((a, b) => order[a.kind] - order[b.kind]).map((c) => {
    if (c.kind === "label") return `label ${doc.labels.find((l) => l.uuid === c.uuid)?.text ?? "?"}`;
    if (c.kind === "power") {
      const s = doc.symbols.find((x) => x.uuid === c.uuid);
      return s?.fields["Value"] ?? "power symbol";
    }
    if (c.kind === "sheetPin") return `sheet pin ${c.pin}`;
    return `${refOf(c.uuid)}.${c.pin}`;
  });
  return [...new Set(names)].join(" and ");
}

/** A connection point of the thing being dropped, where it lands (before any shift). */
export interface MovingPoint {
  at: Point;
  /** Its own outward direction (a pin), if it has one. */
  outward?: Dir;
}

export interface DropStub {
  /** Shift the drop by this much. */
  delta: Point;
  /** Stub wires to add (existing pin end → the dropped thing's point). */
  wires: [Point, Point][];
  /** The direction the stubs run (e.g. to point a dropped label away from the part). */
  dir: Dir;
}

/**
 * Something being placed, pasted or moved (D0359): if any of its connection points would land on a
 * pin end, power symbol, label or sheet pin with no wire there, the whole drop shifts by a stub, out
 * along the pin it would have landed on, and a wire joins each such pair. `except`: the uuids being
 * moved (left out of what's already there); `exceptWires`: wires moving with them. Undefined when no
 * stub is needed, or when the joins disagree on a direction (the lint then reports them).
 */
export function dropStub(doc: SheetDoc, moving: MovingPoint[], opts: { except?: ReadonlySet<string>; exceptWires?: ReadonlySet<string> } = {}): DropStub | undefined {
  const except = new Set([...(opts.except ?? []), ...(opts.exceptWires ?? [])]);
  const others = connPoints(doc, except);
  const at = new Map<string, ConnPoint[]>();
  for (const c of others) at.set(pointKey(c.at), [...(at.get(pointKey(c.at)) ?? []), c]);
  const joins: { p: MovingPoint; dir: Dir }[] = [];
  for (const p of moving) {
    const here = at.get(pointKey(p.at));
    if (!here?.length || wireAt(doc, p.at, except)) continue;
    // Out along a part pin or sheet pin already there; else back along the dropped pin; else along a power symbol's pin.
    const fixed = here.find((c) => (c.kind === "pin" || c.kind === "sheetPin") && c.outward !== undefined);
    const back = p.outward !== undefined ? (((p.outward + 180) % 360) as Dir) : undefined;
    const dir = fixed?.outward ?? back ?? here.find((c) => c.outward !== undefined)?.outward;
    if (dir === undefined) continue;
    joins.push({ p, dir });
  }
  if (!joins.length) return undefined;
  const dir = joins[0]!.dir;
  if (joins.some((j) => j.dir !== dir)) return undefined;
  const keys = new Set(moving.map((m) => pointKey(m.at)));
  for (const k of [1, 2, 3, 4]) {
    const d = { x: r4(DIR_VEC[dir].x * k * STUB), y: r4(DIR_VEC[dir].y * k * STUB) };
    const shifted = moving.map((m) => ({ x: r4(m.at.x + d.x), y: r4(m.at.y + d.y) }));
    // Every moved point lands somewhere free (or on another moved point's old spot that is now its own stub end).
    const ok = shifted.every((q) => freeAt(doc, q, except, others) || keys.has(pointKey(q)))
      && joins.every((j) => clearRun(doc, j.p.at, { x: r4(j.p.at.x + d.x), y: r4(j.p.at.y + d.y) }, except, others));
    if (ok) return { delta: d, wires: joins.map((j) => [j.p.at, { x: r4(j.p.at.x + d.x), y: r4(j.p.at.y + d.y) }]), dir };
  }
  return undefined;
}

/** Connection points of a symbol about to be placed at `at` (unit 1). */
export function placingPoints(lib: LibSymbol, at: Point, rotation: Rotation, mirror: "x" | "y" | null = null, unit = 1): MovingPoint[] {
  return symbolPinEnds(lib, { uuid: "", at, rotation, mirror, unit }).map((c) => ({ at: c.at, ...(c.outward !== undefined ? { outward: c.outward } : {}) }));
}

/**
 * Connection points of things on the sheet being moved by `delta` (their pins, labels, sheet pins),
 * where they land; those with a wire that comes along (a moved wire, or with `drag` any wire, since
 * drag keeps them attached) are left out: they stay wired.
 */
export function movingPoints(doc: SheetDoc, uuids: ReadonlySet<string>, delta: Point, drag: boolean): MovingPoint[] {
  const mine = connPoints(doc).filter((c) => uuids.has(c.uuid));
  const wired = (p: Point) => doc.wires.some((w) => (drag || uuids.has(w.uuid ?? "")) && onSegment(p, w.a, w.b));
  return mine.filter((c) => !wired(c.at)).map((c) => ({ at: { x: r4(c.at.x + delta.x), y: r4(c.at.y + delta.y) }, ...(c.outward !== undefined ? { outward: c.outward } : {}) }));
}

/** Connection points of a clip pasted with its anchor at `at`: its parts' pins and labels, except those on one of its own wires (they come wired). */
export function clipPoints(clip: Clip, at: Point): MovingPoint[] {
  const off = { x: at.x - clip.anchor.x, y: at.y - clip.anchor.y };
  const mv = (p: Point) => ({ x: r4(p.x + off.x), y: r4(p.y + off.y) });
  const wires = clip.wires.map((w) => ({ a: mv(w.a), b: mv(w.b) }));
  const pts: MovingPoint[] = [
    ...clip.symbols.flatMap((s) => placingPoints(s.lib, mv(s.at), s.rotation, s.mirror, s.unit)),
    ...clip.labels.map((l) => ({ at: mv(l.at) })),
  ];
  return pts.filter((p) => !wires.some((w) => onSegment(p.at, w.a, w.b)));
}
