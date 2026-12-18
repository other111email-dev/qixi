/**
 * An orthogonal wire router for the schematic (PLAN §5.8 item 5): our own, on the 1.27 mm grid,
 * A* with a cost for every bend, so wires come out as short horizontal and vertical runs with as
 * few corners as possible. Written here instead of loading libavoid-js (LGPL, beta, PLAN §9):
 * schematic routing between pins a few cm apart doesn't need more.
 *
 * It routes so that what it draws *means* only what was asked, under KiCad's rules
 * (connectivity.ts): a new wire never touches another net, because
 * - it never runs along an existing wire, nor ends, bends or starts on one (a wire end landing on a
 *   wire's middle is a T-join: the engine would add a junction, junctions.ts); it may cross one at a
 *   right angle, going straight on, which KiCad doesn't connect without a junction (connectivity.ts),
 * - it never passes over a pin, a label (labels connect anywhere along a wire) or a power
 *   symbol's pin of another net, and never goes through a part's body.
 * When there's no such route it says so, and the caller uses labels instead.
 *
 * Portable (D0019).
 */
import { symbolBox } from "./bounds.ts";
import { pinPoints } from "./junctions.ts";
import type { Point, SheetDoc } from "./model.ts";

export const ROUTE_GRID = 1.27;
const key = (x: number, y: number) => `${x},${y}`;
const toGrid = (v: number) => Math.round(v / ROUTE_GRID);

/** What a new wire may not touch on a sheet: cells (grid units). */
export interface Blockage {
  /** Cells nothing may pass through (part bodies, pins, labels, junctions, wire ends and corners). */
  cells: Set<string>;
  /** Inside a horizontal / vertical wire: crossed at a right angle only. */
  h: Set<string>;
  v: Set<string>;
}

/** The blocked cells of a sheet as it is now. Part bodies are shrunk by half a grid so the pins on their edge stay reachable from outside. */
export function blockage(doc: SheetDoc): Blockage {
  const b: Blockage = { cells: new Set(), h: new Set(), v: new Set() };
  const mark = (x: number, y: number) => b.cells.add(key(x, y));
  for (const s of doc.symbols) {
    const lib = doc.libSymbols[s.libId];
    if (!lib || lib.power !== "none") continue;
    // The body only (fields don't block), from the lib graphics' extent.
    const box = symbolBox({ ...doc, symbols: [s] } as SheetDoc, { ...s, fieldStyles: {} });
    for (let x = Math.ceil(box.min.x / ROUTE_GRID); x <= Math.floor(box.max.x / ROUTE_GRID); x++) for (let y = Math.ceil(box.min.y / ROUTE_GRID); y <= Math.floor(box.max.y / ROUTE_GRID); y++) mark(x, y);
  }
  // Sub-sheet boxes: wires go round them, not through.
  for (const sh of doc.sheets) for (let x = Math.ceil(sh.at.x / ROUTE_GRID); x <= Math.floor((sh.at.x + sh.size.x) / ROUTE_GRID); x++) for (let y = Math.ceil(sh.at.y / ROUTE_GRID); y <= Math.floor((sh.at.y + sh.size.y) / ROUTE_GRID); y++) mark(x, y);
  for (const p of pinPoints(doc)) mark(toGrid(p.x), toGrid(p.y));
  for (const l of doc.labels) mark(toGrid(l.at.x), toGrid(l.at.y));
  for (const j of doc.junctions) mark(toGrid(j.x), toGrid(j.y));
  for (const w of doc.wires) block(b, [w.a, w.b]);
  return b;
}

/** Mark a routed wire (its corner points) as taken, so the next route keeps clear of it. */
export function block(b: Blockage, points: Point[]): void {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, c = points[i]!;
    const ax = toGrid(a.x), ay = toGrid(a.y), bx = toGrid(c.x), by = toGrid(c.y);
    const n = Math.max(Math.abs(bx - ax), Math.abs(by - ay));
    const along = ay === by ? b.h : ax === bx ? b.v : b.cells;
    for (let k = 1; k < n; k++) along.add(key(ax + Math.sign(bx - ax) * k, ay + Math.sign(by - ay) * k));
    b.cells.add(key(ax, ay));
    b.cells.add(key(bx, by));
  }
}

/** Mark the cells along a straight run as solid (a power symbol, a label's text): not even crossed. */
export function solid(b: Blockage, a: Point, z: Point): void {
  const ax = toGrid(a.x), ay = toGrid(a.y), bx = toGrid(z.x), by = toGrid(z.y);
  const n = Math.max(Math.abs(bx - ax), Math.abs(by - ay));
  for (let k = 0; k <= n; k++) b.cells.add(key(ax + Math.sign(bx - ax) * k, ay + Math.sign(by - ay) * k));
}

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;

/**
 * A route from pin `a` to pin `b` (sheet mm, on the grid): the corner points, or undefined when
 * there is none within `margin` grid cells of the two pins' box. `a` and `b` may be blocked
 * cells themselves (they're pins); every cell in between must be free. A bend costs `bend`
 * steps, so straighter routes win.
 */
export function routeWire(b: Blockage, a: Point, z: Point | Point[], opts: { margin?: number; bend?: number; maxSteps?: number } = {}): Point[] | undefined {
  const margin = opts.margin ?? 12, bend = opts.bend ?? 4, maxSteps = opts.maxSteps ?? 20000;
  // Several targets: a net's pins and points of its wires already drawn (ending on one of its wires is a T: the engine adds the junction).
  const goals = (Array.isArray(z) ? z : [z]).map((p) => ({ p, x: toGrid(p.x), y: toGrid(p.y) }));
  const goalAt = new Map(goals.map((g) => [key(g.x, g.y), g]));
  const s = { x: toGrid(a.x), y: toGrid(a.y) };
  const first = goalAt.get(key(s.x, s.y));
  if (first) return [a, first.p];
  const x0 = Math.min(s.x, ...goals.map((g) => g.x)) - margin, x1 = Math.max(s.x, ...goals.map((g) => g.x)) + margin, y0 = Math.min(s.y, ...goals.map((g) => g.y)) - margin, y1 = Math.max(s.y, ...goals.map((g) => g.y)) + margin;
  // State: cell + direction arrived from (so bends cost). Simple binary heap.
  type N = { x: number; y: number; d: number; g: number; f: number; prev?: N };
  const heap: N[] = [];
  const push = (n: N) => {
    heap.push(n);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p]!.f <= n.f) break;
      heap[i] = heap[p]!;
      i = p;
    }
    heap[i] = n;
  };
  const pop = (): N | undefined => {
    const top = heap[0];
    const last = heap.pop();
    if (!heap.length || !last) return top;
    let i = 0;
    for (;;) {
      const l = 2 * i + 1, r = l + 1;
      let m = i, mf = last.f;
      if (l < heap.length && heap[l]!.f < mf) (m = l), (mf = heap[l]!.f);
      if (r < heap.length && heap[r]!.f < mf) m = r;
      if (m === i) break;
      heap[i] = heap[m]!;
      i = m;
    }
    heap[i] = last;
    return top;
  };
  const h = (x: number, y: number) => Math.min(...goals.map((g) => Math.abs(x - g.x) + Math.abs(y - g.y) + (x !== g.x && y !== g.y ? bend : 0)));
  const seen = new Map<string, number>();
  push({ x: s.x, y: s.y, d: -1, g: 0, f: h(s.x, s.y) });
  let steps = 0;
  while (heap.length && steps++ < maxSteps) {
    const n = pop()!;
    const reached = goalAt.get(key(n.x, n.y));
    if (reached && (n.x !== s.x || n.y !== s.y)) {
      // Corner points only.
      const cells: { x: number; y: number }[] = [];
      for (let c: N | undefined = n; c; c = c.prev) cells.unshift({ x: c.x, y: c.y });
      const out: Point[] = [a];
      for (let i = 1; i < cells.length - 1; i++) {
        const p = cells[i - 1]!, c = cells[i]!, q = cells[i + 1]!;
        if ((p.x === c.x) !== (c.x === q.x)) out.push({ x: c.x * ROUTE_GRID, y: c.y * ROUTE_GRID });
      }
      out.push(reached.p);
      return out.map((p) => ({ x: Math.round(p.x * 1e4) / 1e4, y: Math.round(p.y * 1e4) / 1e4 }));
    }
    const sk = `${n.x},${n.y},${n.d}`;
    if ((seen.get(sk) ?? Infinity) < n.g) continue;
    // On a crossing, only straight on.
    const here = key(n.x, n.y);
    const crossing = n.d >= 0 && (b.h.has(here) || b.v.has(here));
    DIRS.forEach(([dx, dy], d) => {
      const x = n.x + dx, y = n.y + dy;
      if (x < x0 || x > x1 || y < y0 || y > y1) return;
      if (n.d >= 0 && (d ^ 1) === n.d) return; // no going straight back
      if (crossing && d !== n.d) return;
      const c = key(x, y);
      const end = goalAt.has(c);
      if (!end && b.cells.has(c)) return;
      // Along a wire: never (not even onto the own net's: overlapping wires); across one: only at a right angle, ending there only on the own net.
      const horizontal = dy === 0;
      if ((horizontal ? b.h : b.v).has(c)) return;
      const across = (horizontal ? b.v : b.h).has(c);
      if (across && end && !goalAt.get(c)) return;
      const g = n.g + 1 + (n.d >= 0 && n.d !== d ? bend : 0) + (across ? 2 : 0);
      const k = `${x},${y},${d}`;
      if ((seen.get(k) ?? Infinity) <= g) return;
      seen.set(k, g);
      push({ x, y, d, g, f: g + h(x, y), prev: n });
    });
  }
  return undefined;
}
