/**
 * Snapping on the schematic (the editor's grid and magnet), apart from Editor.ts so it can be tested without a page.
 */
import { BoxGrid, isBusName, pinPoints, type Point, type SheetDoc } from "@zhinu/core";

export const GRID = 1.27;
const round4 = (v: number) => Math.round(v * 1e4) / 1e4; // KiCad files use 1e-4 mm
export const snap = (p: Point): Point => ({ x: round4(Math.round(p.x / GRID) * GRID), y: round4(Math.round(p.y / GRID) * GRID) });
/** A part's text goes on half the grid, so texts line up with each other and can stand close to the part (D0584). */
export const TEXT_GRID = GRID / 2;
export const snapText = (p: Point): Point => ({ x: round4(Math.round(p.x / TEXT_GRID) * TEXT_GRID), y: round4(Math.round(p.y / TEXT_GRID) * TEXT_GRID) });

/**
 * Snap to a nearby connection point (pin, wire end, junction, label) if one is
 * within half a grid step (or 8 px on screen), else onto a nearby wire's line,
 * otherwise to the grid. FITTED: KiCad snaps to
 * anchors too (eeschema/tools/ee_grid_helper.cpp EE_GRID_HELPER::BestSnapAnchor),
 * but its SNAP_RANGE constant and grid-vs-anchor preference weren't ported;
 * "half a grid step" is our choice, so wires reach off-grid pins.
 */
export function magnet(doc: SheetDoc | undefined, p: Point, pxPerMm = 1, opts: { labels?: boolean; buses?: boolean } = {}): Point {
  if (doc) {
    // Half a grid step, or 8 screen pixels when zoomed out.
    const tol = Math.max(GRID / 2, 8 / pxPerMm);
    const ix = anchorIndex(doc, opts);
    const near = { min: { x: p.x - tol, y: p.y - tol }, max: { x: p.x + tol, y: p.y + tol } };
    let best: Point | undefined, bestD = tol;
    for (const a of ix.anchors.query(near)) {
      const d = Math.hypot(a.x - p.x, a.y - p.y);
      if (d < bestD) (best = a), (bestD = d);
    }
    if (best) return { x: best.x, y: best.y };
    // Onto a nearby wire: keep the wire's line, snap along it to the grid.
    const g = snap(p);
    for (const w of ix.wires.query({ min: { x: Math.min(p.x, g.x) - tol, y: Math.min(p.y, g.y) - tol }, max: { x: Math.max(p.x, g.x) + tol, y: Math.max(p.y, g.y) + tol } })) {
      if (w.a.x === w.b.x && Math.abs(p.x - w.a.x) < tol && g.y >= Math.min(w.a.y, w.b.y) && g.y <= Math.max(w.a.y, w.b.y)) return { x: w.a.x, y: g.y };
      if (w.a.y === w.b.y && Math.abs(p.y - w.a.y) < tol && g.x >= Math.min(w.a.x, w.b.x) && g.x <= Math.max(w.a.x, w.b.x)) return { x: g.x, y: w.a.y };
    }
  }
  return snap(p);
}

/**
 * magnet's anchors and wires in grids, made once per page version and option set (e15, D0487): a pointer move
 * while drawing a wire looks near the pointer only. Added in magnet's old scan order, so ties go the same way.
 */
const anchorIndexes = new WeakMap<SheetDoc, Map<string, { anchors: BoxGrid<Point>; wires: BoxGrid<{ a: Point; b: Point }> }>>();
function anchorIndex(doc: SheetDoc, opts: { labels?: boolean; buses?: boolean }) {
  const key = `${opts.labels === false ? 0 : 1}${opts.buses ? 1 : 0}`;
  let byOpts = anchorIndexes.get(doc);
  if (!byOpts) anchorIndexes.set(doc, (byOpts = new Map()));
  let ix = byOpts.get(key);
  if (ix) return ix;
  const busPts = opts.buses ? [...doc.buses.flatMap((b) => [b.a, b.b]), ...doc.sheets.flatMap((s) => s.pins.filter((q) => isBusName(q.name)).map((q) => q.at))] : [];
  const anchors = new BoxGrid<Point>(GRID * 4);
  for (const a of [...pinPoints(doc), ...doc.wires.flatMap((w) => [w.a, w.b]), ...doc.junctions, ...busPts, ...(opts.labels === false ? [] : doc.labels.map((l) => l.at))]) anchors.add({ min: a, max: a }, a);
  const wires = new BoxGrid<{ a: Point; b: Point }>(GRID * 4);
  for (const w of opts.buses ? [...doc.buses, ...doc.wires] : doc.wires) wires.add({ min: { x: Math.min(w.a.x, w.b.x), y: Math.min(w.a.y, w.b.y) }, max: { x: Math.max(w.a.x, w.b.x), y: Math.max(w.a.y, w.b.y) } }, w);
  byOpts.set(key, (ix = { anchors, wires }));
  return ix;
}

