/**
 * Drag (KiCad's G, a mouse drag on the schematic): the wires that follow the moved things. One function for
 * both the editor's live preview and the `objects.drag` command (e15, D0487), so what the person sees while
 * dragging is what the drop gives.
 *
 * Ported idea from KiCad 9.0.8 eeschema/tools/sch_move_tool.cpp SCH_MOVE_TOOL::orthoLineDrag: an attached
 * wire parallel to the move stretches; otherwise its end slides along it and a new segment makes the 90°
 * bend. FITTED simplification (as before D0487): KiCad first tries to reuse another connected wire and
 * re-merges bends; we always add the bend. Buses attached to moving bus points stretch, with no bends.
 * The preview makes its plan once at the press, then each move starts again from the wires as they were
 * (our choice, not checked against KiCad's move loop tonight).
 *
 * Works on today's in-memory sheet (SheetDoc), plain or an immer draft; nothing here knows how files are laid out.
 */
import { isBusName } from "./buses.ts";
import { symbolTransform, applyTransform, onSegment } from "./geometry.ts";
import { busEntryEnd, pinPoints } from "./junctions.ts";
import type { Point, SheetDoc } from "./model.ts";

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
const key = (p: Point) => `${r4(p.x)},${r4(p.y)}`;

type Seg = { uuid?: string | undefined; a: Point; b: Point };

/** The connection points that move with `ids` on this sheet: wire-layer and bus-layer. */
export interface MovingPoints {
  wire: Set<string>;
  bus: Set<string>;
}

/**
 * Points that move with the objects: a part's pins (only its own: a sub-sheet box's pins don't move with
 * a part beside it), a wire's ends, a label's spot, a bus entry's wire end (wire layer) and start (bus layer),
 * a bus's ends (bus layer). Read before the objects move.
 */
export function movingPointsOf(doc: SheetDoc, ids: ReadonlySet<string>): MovingPoints {
  const wire = new Set<string>(), bus = new Set<string>();
  for (const s of doc.symbols) {
    if (!s.uuid || !ids.has(s.uuid)) continue;
    const lib = doc.libSymbols[s.libId];
    if (!lib) continue;
    const t = symbolTransform(s.rotation, s.mirror);
    for (const p of lib.pins) if ((p.unit === 0 || p.unit === s.unit) && (p.bodyStyle === 0 || p.bodyStyle === s.bodyStyle)) wire.add(key(applyTransform(s.at, t, p.at)));
  }
  for (const w of doc.wires) if (w.uuid && ids.has(w.uuid)) (wire.add(key(w.a)), wire.add(key(w.b)));
  for (const l of doc.labels) if (l.uuid && ids.has(l.uuid)) wire.add(key(l.at));
  for (const e of doc.busEntries ?? []) if (e.uuid && ids.has(e.uuid)) (wire.add(key(busEntryEnd(e))), bus.add(key(e.at)));
  for (const b of doc.buses ?? []) if (b.uuid && ids.has(b.uuid)) (bus.add(key(b.a)), bus.add(key(b.b)));
  return { wire, bus };
}

/** What `followWires` did: wires it changed and the bend wires it added. */
export interface Followed {
  touched: string[];
  created: string[];
}

/**
 * Make the wires and buses not being moved follow the moving points by `delta` (mutates `doc.wires` and
 * `doc.buses`): buses stretch; a wire stretches when it runs along the move (or is diagonal), else its end
 * slides along it and a new wire bends to where the point went. Wires and buses dragged down to nothing go.
 * Junction dots are left to the caller (tidyJunctions).
 */
export function followWires(doc: Pick<SheetDoc, "wires" | "buses">, ids: ReadonlySet<string>, moving: MovingPoints, delta: Point, newId: () => string): Followed {
  const out: Followed = { touched: [], created: [] };
  const { x: dx, y: dy } = delta;
  for (const b of doc.buses ?? []) {
    if (b.uuid && ids.has(b.uuid)) continue;
    for (const end of ["a", "b"] as const) if (moving.bus.has(key(b[end]))) b[end] = { x: r4(b[end].x + dx), y: r4(b[end].y + dy) };
  }
  if (doc.buses) doc.buses = doc.buses.filter((b) => !(b.a.x === b.b.x && b.a.y === b.b.y));
  if (moving.wire.size) {
    const added: Seg[] = [];
    for (const w of doc.wires) {
      if (w.uuid && ids.has(w.uuid)) continue;
      for (const end of ["a", "b"] as const) {
        const p = w[end];
        if (!moving.wire.has(key(p))) continue;
        const target = { x: r4(p.x + dx), y: r4(p.y + dy) };
        const horizontal = w.a.y === w.b.y && w.a.x !== w.b.x, vertical = w.a.x === w.b.x && w.a.y !== w.b.y;
        if ((horizontal && dy === 0) || (vertical && dx === 0) || (!horizontal && !vertical)) w[end] = target;
        else {
          // Slide the end along the wire, then bend to where the pin went.
          const slid = horizontal ? { x: target.x, y: p.y } : { x: p.x, y: target.y };
          w[end] = slid;
          const uuid = newId();
          added.push({ uuid, a: slid, b: target });
          out.created.push(uuid);
        }
        if (w.uuid) out.touched.push(w.uuid);
      }
    }
    if (added.length) doc.wires.push(...(added as SheetDoc["wires"]));
  }
  doc.wires = doc.wires.filter((w) => !(w.a.x === w.b.x && w.a.y === w.b.y));
  return out;
}

/** A drag being previewed: made once when the press starts, then asked for each pointer position. */
export interface DragPreview {
  /** Ids of the wires and buses (not moved themselves) that follow: drawn by the preview instead of where they were. */
  followers: Set<string>;
  /** The followers (and their bends) for this offset: the same wires `objects.drag` would leave. */
  at(delta: Point): { wires: Seg[]; buses: Seg[] };
}

/**
 * The live preview of dragging `ids` on one sheet (e15, D0487): the wires and buses with an end on a moving
 * point are found once (no scan of the sheet per move), and each move runs `followWires` on copies of just
 * those, from where they were at the press, as `objects.drag` runs it on the whole sheet.
 */
export function dragPreview(doc: SheetDoc, ids: ReadonlySet<string>): DragPreview {
  const moving = movingPointsOf(doc, ids);
  const wires = doc.wires.filter((w) => !(w.uuid && ids.has(w.uuid)) && (moving.wire.has(key(w.a)) || moving.wire.has(key(w.b))));
  const buses = (doc.buses ?? []).filter((b) => !(b.uuid && ids.has(b.uuid)) && (moving.bus.has(key(b.a)) || moving.bus.has(key(b.b))));
  const followers = new Set([...wires, ...buses].flatMap((w) => (w.uuid ? [w.uuid] : [])));
  const copy = (w: Seg): Seg => ({ ...(w.uuid ? { uuid: w.uuid } : {}), a: { x: w.a.x, y: w.a.y }, b: { x: w.b.x, y: w.b.y } });
  return {
    followers,
    at(delta) {
      const mini = { wires: wires.map(copy) as SheetDoc["wires"], buses: buses.map(copy) as SheetDoc["buses"] };
      let n = 0;
      followWires(mini, ids, moving, delta, () => `preview-${++n}`);
      return { wires: mini.wires, buses: mini.buses };
    },
  };
}

/** What a label slides along: its net's own wires there, and whether a spot on them touches nothing else. */
export interface LabelTrack { lines: { a: Point; b: Point }[]; clear(p: Point): boolean }

/**
 * A label dragged by itself keeps naming its net (D0584): the wires its anchor may slide along, or undefined when it may
 * go anywhere (it is on nothing, or on the loose end of a wire, which it takes with it as followWires does). No lines: it
 * stays, because it sits right on a pin with no wire, or is itself what joins two wires there. KiCad 9.0.8 drags a label
 * off its wire (sch_move_tool.cpp keeps one on its line only when the line is what moves, moveItem's m_specialCaseLabels);
 * ours is on purpose stricter. Ctrl+drag and M still take it off.
 *
 * What joins is connectivity.ts's rule: wires join end on end, or under a junction or a bus entry's wire end. A label
 * joins every wire through its spot, so a spot where another wire passes or a pin sits would join two nets: not clear.
 */
export function labelTrack(doc: SheetDoc, uuid: string): LabelTrack | undefined {
  const label = doc.labels.find((l) => l.uuid === uuid);
  if (!label) return undefined;
  const at = key(label.at), stays: LabelTrack = { lines: [], clear: () => false };
  const touching = (list: Seg[], p: Point) => list.filter((w) => onSegment(p, w.a, w.b));
  const ends = (w: Seg, p: string) => key(w.a) === p || key(w.b) === p;
  // A bus name is on a bus, or on a bundle line, which is a wire (D0508).
  const buses: Seg[] = doc.buses ?? [], bus = isBusName(label.text) && touching(buses, label.at).length > 0, lines: Seg[] = bus ? buses : doc.wires;
  const dots = [...doc.junctions, ...(bus ? [] : (doc.busEntries ?? []).flatMap((e) => [e.at, busEntryEnd(e)]))];
  const dotted = new Set(dots.map(key)), pins = new Set(pinPoints(doc).map(key));
  const here = touching(lines, label.at);
  if (!here.length) return pins.has(at) || dotted.has(at) ? stays : undefined;
  // With a wire's end at its spot the label is on that end, not on a wire that only passes.
  const on = dotted.has(at) || !here.some((w) => ends(w, at)) ? here : here.filter((w) => ends(w, at));
  if (here.length === 1 && !pins.has(at) && !dotted.has(at) && ends(here[0]!, at)) return undefined;
  const track = new Set([on[0]!]), rest = new Set(lines.filter((w) => w !== on[0]));
  for (const w of track) {
    const through = dots.filter((j) => onSegment(j, w.a, w.b));
    for (const o of rest) if (ends(o, key(w.a)) || ends(o, key(w.b)) || through.some((j) => onSegment(j, o.a, o.b))) (track.add(o), rest.delete(o));
  }
  if (on.some((w) => !track.has(w))) return stays;
  const own = [...track], others = [...rest, ...(bus ? doc.wires : buses)];
  const loose = new Set([...pins].filter((p) => !own.some((w) => ends(w, p))));
  return {
    lines: own.map((w) => ({ a: { ...w.a }, b: { ...w.b } })),
    clear: (p) => !loose.has(key(p)) && !touching(others, p).length,
  };
}

/** Spots along a line that lie exactly on it: on the grid, its two ends, nearest to `p` first. */
function* spotsOn({ a, b }: Seg, p: Point, grid: number): Generator<Point> {
  // KiCad's file grid of 1e-4 mm: whole steps along the line, so a slanted one is hit exactly.
  const U = 1e4, dx = Math.round((b.x - a.x) * U), dy = Math.round((b.y - a.y) * U);
  let n = Math.abs(dx), m = Math.abs(dy);
  while (m) [n, m] = [m, n % m];
  if (!n) return yield a;
  const ux = dx / n, uy = dy / n, x = Math.abs(ux) >= Math.abs(uy), u = x ? ux : uy, start = Math.round((x ? a.x : a.y) * U);
  const k = Math.min(n, Math.max(0, (((p.x - a.x) * ux + (p.y - a.y) * uy) * U) / (ux * ux + uy * uy)));
  const spot = (i: number): Point => ({ x: r4(a.x + (i * ux) / U), y: r4(a.y + (i * uy) / U) });
  // Where the line goes one step at a time (level, upright, 45°) its spots are on the sheet's own grid.
  const g = Math.abs(u) === 1 ? Math.round(grid * U) : Math.max(1, Math.round((grid * U) / Math.abs(u)));
  const near = Math.abs(u) === 1 ? (Math.round((start + k * u) / g) * g - start) * u : Math.round(k / g) * g;
  for (let j = 0; near - j * g >= 0 || near + j * g <= n; j++) for (const i of j ? [near - j * g, near + j * g] : [near]) if (i >= 0 && i <= n) yield spot(i);
}

/** The clear spot on a label's track nearest to `p`: on the grid, a wire's end, or where the label was (`from`). */
export function onTrack(track: LabelTrack, from: Point, p: Point, grid: number): Point {
  const far = (q: Point) => Math.hypot(q.x - p.x, q.y - p.y);
  let best = from, d = far(from);
  const offer = (q: Point) => {
    if (!track.clear(q)) return false;
    if (far(q) < d) (d = far(q)), (best = { x: q.x, y: q.y });
    return true;
  };
  if (!track.lines.length) return from;
  for (const w of track.lines) {
    offer(w.a);
    offer(w.b);
    for (const q of spotsOn(w, p, grid)) if (offer(q)) break;
  }
  return best;
}

/** Whether a label may be put at `p`: on its track and clear. */
export const onItsTrack = (track: LabelTrack, p: Point): boolean => track.lines.some((w) => onSegment(p, w.a, w.b)) && track.clear(p);
