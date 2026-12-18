/**
 * Board geometry for the viewers (D0066): arcs flattened, outline loops,
 * bounds, layer colours and hit testing. Pure functions on the board model
 * (packages/board), shared by the 2D canvas and the 3D view.
 */
import type { Board, Footprint, Layer, Pad, Point, Shape, Side } from "@zhinu/board";

export type Box = { min: Point; max: Point };

/** Points along an arc through `mid` (KiCad style: start, mid, end). */
export function arcPoints(start: Point, mid: Point, end: Point, maxStep = 0.25): Point[] {
  // Circle through three points.
  const ax = start.x, ay = start.y, bx = mid.x, by = mid.y, cx = end.x, cy = end.y;
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-12) return [start, end];
  const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d;
  const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d;
  const r = Math.hypot(ax - ux, ay - uy);
  const a0 = Math.atan2(ay - uy, ax - ux), am = Math.atan2(by - uy, bx - ux), a1 = Math.atan2(cy - uy, cx - ux);
  const norm = (a: number) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  // Sweep from a0 to a1 in the direction that passes through am.
  let sweep = norm(a1 - a0);
  if (norm(am - a0) > sweep) sweep -= 2 * Math.PI;
  const n = Math.max(2, Math.ceil(Math.abs(sweep * r) / maxStep), Math.ceil(Math.abs(sweep) / (Math.PI / 32)));
  const pts: Point[] = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + (sweep * i) / n;
    pts.push({ x: ux + r * Math.cos(a), y: uy + r * Math.sin(a) });
  }
  return pts;
}

export function circlePoints(c: Point, r: number, n = 64): Point[] {
  return Array.from({ length: n }, (_, i) => ({ x: c.x + r * Math.cos((2 * Math.PI * i) / n), y: c.y + r * Math.sin((2 * Math.PI * i) / n) }));
}

/** A shape as a polyline (open) or closed loop. Text is skipped. */
export function shapePath(s: Shape): { pts: Point[]; closed: boolean } | undefined {
  switch (s.type) {
    case "segment": return { pts: [s.a, s.b], closed: false };
    case "arc": return { pts: arcPoints(s.start, s.mid, s.end), closed: false };
    case "circle": return { pts: circlePoints(s.center, s.radius), closed: true };
    case "polygon": return { pts: s.points, closed: true };
    case "text": return undefined;
  }
}

/** Polygon signed area (positive = counter-clockwise in y-up, clockwise as drawn y-down). */
export function area(pts: Point[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!, q = pts[(i + 1) % pts.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

export function pointInPolygon(p: Point, poly: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/**
 * The outline as closed loops: open segments and arcs are chained end to end
 * (within `tol` mm), circles and polygons are loops already. Largest first.
 */
export function outlineLoops(outline: Shape[], tol = 0.01): Point[][] {
  const loops: Point[][] = [];
  const open: Point[][] = [];
  for (const s of outline) {
    const p = shapePath(s);
    if (!p || p.pts.length < 2) continue;
    if (p.closed) loops.push(p.pts);
    else open.push([...p.pts]);
  }
  const near = (a: Point, b: Point) => Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol;
  while (open.length) {
    let chain = open.shift()!;
    let grew = true;
    while (grew && !near(chain[0]!, chain.at(-1)!)) {
      grew = false;
      for (let i = 0; i < open.length; i++) {
        const o = open[i]!;
        const end = chain.at(-1)!;
        if (near(o[0]!, end)) chain = [...chain, ...o.slice(1)];
        else if (near(o.at(-1)!, end)) chain = [...chain, ...o.slice(0, -1).reverse()];
        else if (near(o.at(-1)!, chain[0]!)) chain = [...o.slice(0, -1), ...chain];
        else if (near(o[0]!, chain[0]!)) chain = [...o.slice(1).reverse(), ...chain];
        else continue;
        open.splice(i, 1);
        grew = true;
        break;
      }
    }
    if (near(chain[0]!, chain.at(-1)!)) chain.pop();
    if (chain.length >= 3) loops.push(chain);
  }
  return loops.sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)));
}

export function boundsOf(pts: Iterable<Point>, pad = 0): Box | undefined {
  let min: Point | undefined, max: Point | undefined;
  for (const p of pts) {
    if (!min || !max) { min = { ...p }; max = { ...p }; continue; }
    min.x = Math.min(min.x, p.x); min.y = Math.min(min.y, p.y);
    max.x = Math.max(max.x, p.x); max.y = Math.max(max.y, p.y);
  }
  return min && max ? { min: { x: min.x - pad, y: min.y - pad }, max: { x: max.x + pad, y: max.y + pad } } : undefined;
}

/** The board's extent: its outline, else everything on it. */
/** Every {x, y} inside a shape (polygon points, line ends, circle centre). */
function collectPoints(v: unknown, out: Point[]) {
  if (!v || typeof v !== "object") return;
  if (Array.isArray(v)) return void v.forEach((x) => collectPoints(x, out));
  const o = v as Record<string, unknown>;
  if (typeof o.x === "number" && typeof o.y === "number") return void out.push({ x: o.x, y: o.y });
  for (const x of Object.values(o)) collectPoints(x, out);
}

export function boardBounds(board: Board): Box {
  const out = boundsOf(outlineLoops(board.outline).flat());
  if (out) return out;
  const pts: Point[] = [];
  for (const f of board.footprints) for (const p of f.pads) pts.push(p.at);
  for (const t of board.tracks) pts.push(t.a, t.b);
  // Only drawings (an IC cell shown from the layout database, D0266): their points.
  const drawingsOnly = !pts.length;
  if (drawingsOnly) for (const g of board.graphics) collectPoints(g.shape, pts);
  if (drawingsOnly && pts.length) {
    const b = boundsOf(pts, 0)!;
    return boundsOf(pts, Math.min(2, 0.05 * Math.max(b.max.x - b.min.x, b.max.y - b.min.y)))!;
  }
  // Nothing on it (a blank board to draw on, D0077): a 100 × 70 mm area from the origin.
  return boundsOf(pts, 2) ?? { min: { x: 0, y: 0 }, max: { x: 100, y: 70 } };
}

/** Copper layer ids a pad is on, with KiCad's "*.Cu" / "F&B.Cu" wildcards expanded. */
export function padLayers(pad: Pad, board: Board): string[] {
  const copper = board.layers.filter((l) => l.kind === "copper");
  const out = new Set<string>();
  for (const id of pad.layers) {
    if (id === "*.Cu") copper.forEach((l) => out.add(l.id));
    else if (id === "F&B.Cu") copper.filter((l) => l.side).forEach((l) => out.add(l.id));
    else out.add(id);
  }
  return [...out];
}

/** Which face a pad is reachable from (for picking and probe markers). THT: both. */
export function padSides(pad: Pad, board: Board): Side[] {
  const sides = new Set<Side>();
  const byId = new Map(board.layers.map((l) => [l.id, l]));
  for (const id of padLayers(pad, board)) {
    const s = byId.get(id)?.side;
    if (s) sides.add(s);
  }
  if (pad.kind === "tht" || pad.kind === "npth") return ["top", "bottom"];
  return [...sides];
}

/** A point in the pad's own frame (centre at 0, unrotated). */
function toPadFrame(p: Point, pad: Pad): Point {
  const a = (pad.rotation * Math.PI) / 180;
  const dx = p.x - pad.at.x, dy = p.y - pad.at.y;
  // Rotation is counter-clockwise as drawn (y down): undo it.
  return { x: dx * Math.cos(a) - dy * Math.sin(a), y: dx * Math.sin(a) + dy * Math.cos(a) };
}

export function padContains(pad: Pad, p: Point, slack = 0): boolean {
  if (pad.shape === "custom" && pad.outline && pad.outline.length > 2) {
    if (pointInPolygon(p, pad.outline)) return true;
  }
  const q = toPadFrame(p, pad);
  const w = pad.size.w / 2 + slack, h = pad.size.h / 2 + slack;
  if (pad.shape === "circle") return Math.hypot(q.x, q.y) <= Math.max(w, h);
  return Math.abs(q.x) <= w && Math.abs(q.y) <= h;
}

/** Corners of the pad's box in board coordinates (for drawing rect/trapezoid/custom fallbacks). */
export function padCorners(pad: Pad): Point[] {
  const a = (pad.rotation * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const w = pad.size.w / 2, h = pad.size.h / 2;
  return [[-w, -h], [w, -h], [w, h], [-w, h]].map(([x, y]) => ({ x: pad.at.x + x! * c + y! * s, y: pad.at.y - x! * s + y! * c }));
}

/**
 * A footprint's body box in its own frame (unrotated around `at`): from the
 * courtyard, else the fab outline, else silkscreen, else its pads.
 */
export function footprintBody(f: Footprint, board: Board): { box: Box; from: "courtyard" | "fab" | "silkscreen" | "pads" } {
  const kind = new Map(board.layers.map((l) => [l.id, l.kind]));
  const a = (f.rotation * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const local = (p: Point) => {
    const dx = p.x - f.at.x, dy = p.y - f.at.y;
    return { x: dx * c - dy * s, y: dx * s + dy * c };
  };
  for (const from of ["courtyard", "fab", "silkscreen"] as const) {
    const pts = f.graphics.filter((g) => kind.get(g.layer) === from).flatMap((g) => shapePath(g.shape)?.pts ?? []);
    const box = boundsOf(pts.map(local));
    if (box && box.max.x - box.min.x > 0.05 && box.max.y - box.min.y > 0.05) return { box, from };
  }
  const box = boundsOf(f.pads.flatMap((p) => padCorners(p)).map(local), 0.1) ?? { min: { x: -0.5, y: -0.5 }, max: { x: 0.5, y: 0.5 } };
  return { box, from: "pads" };
}

/** Footprint outline (body box) in board coordinates, for picking and highlight outlines. */
export function footprintPolygon(f: Footprint, board: Board): Point[] {
  const { box } = footprintBody(f, board);
  const a = (f.rotation * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return [box.min, { x: box.max.x, y: box.min.y }, box.max, { x: box.min.x, y: box.max.y }].map((p) => ({
    x: f.at.x + p.x * c + p.y * s,
    y: f.at.y - p.x * s + p.y * c,
  }));
}

export type Hit = { refdes: string; pad?: string; net?: string };

/**
 * What is under a board point, seen from `side`: a pad on that side first,
 * then a pad on the other side, then a footprint body, then a track or via (net only).
 */
export function hitTest(board: Board, p: Point, side: Side, slack: number, visible?: (layerId: string) => boolean): Hit | { net: string } | undefined {
  const vis = visible ?? (() => true);
  let best: { hit: Hit; rank: number } | undefined;
  for (const f of board.footprints) {
    for (const pad of f.pads) {
      if (!padContains(pad, p, slack)) continue;
      const layers = padLayers(pad, board);
      if (layers.length && !layers.some(vis)) continue;
      const rank = padSides(pad, board).includes(side) ? 0 : 1;
      if (!best || rank < best.rank) best = { hit: { refdes: f.refdes, ...(pad.number ? { pad: pad.number } : {}), ...(pad.net ? { net: pad.net } : {}) }, rank };
    }
  }
  if (best) return best.hit;
  let body: { refdes: string; rank: number; area: number } | undefined;
  for (const f of board.footprints) {
    const poly = footprintPolygon(f, board);
    if (!pointInPolygon(p, poly)) continue;
    const rank = f.side === side ? 0 : 1, a = Math.abs(area(poly));
    if (!body || rank < body.rank || (rank === body.rank && a < body.area)) body = { refdes: f.refdes, rank, area: a };
  }
  if (body) return { refdes: body.refdes };
  for (const v of board.vias) if (v.net && Math.hypot(p.x - v.at.x, p.y - v.at.y) <= v.diameter / 2 + slack) return { net: v.net };
  for (const t of board.tracks) {
    if (!t.net || !vis(t.layer)) continue;
    const pts = t.mid ? arcPoints(t.a, t.mid, t.b) : [t.a, t.b];
    for (let i = 1; i < pts.length; i++) if (distToSegment(p, pts[i - 1]!, pts[i]!) <= t.width / 2 + slack) return { net: t.net };
  }
  return undefined;
}

export function distToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Layer colours close to KiCad's default PCB colour theme (FITTED from its look, not its source). */
export function layerColor(layer: Layer, copperIndex: number): string {
  const top = layer.side === "top", bottom = layer.side === "bottom";
  switch (layer.kind) {
    case "copper": return top ? "#c83434" : bottom ? "#4d7fc4" : ["#7fc87f", "#ce7d2c", "#4fcbcb", "#db628f"][copperIndex % 4]!;
    case "silkscreen": return bottom ? "#e8b2a7" : "#f2eda1";
    case "soldermask": return bottom ? "#02ffee" : "#d864ff";
    case "paste": return bottom ? "#00c2c2" : "#b4a0a0";
    case "fab": return bottom ? "#585d84" : "#afafaf";
    case "courtyard": return bottom ? "#26e9ff" : "#ff26e2";
    case "edge": return "#d0d2cd";
    default: return "#848484";
  }
}

/**
 * Draw order seen from `side`: the far side first, the near side last; the
 * board edge on top. Copper below silkscreen below fab.
 */
export function drawOrder(layers: Layer[], side: Side): Layer[] {
  const kindRank: Record<Layer["kind"], number> = { copper: 0, paste: 1, soldermask: 2, silkscreen: 3, fab: 4, courtyard: 5, drawing: 6, other: 6, edge: 7 };
  const near = (l: Layer) => (l.side === side ? 2 : l.side ? 0 : 1);
  return [...layers].sort((a, b) => {
    if (a.kind === "edge" || b.kind === "edge") return (a.kind === "edge" ? 1 : 0) - (b.kind === "edge" ? 1 : 0);
    // Copper by physical order, far side first.
    if (a.kind === "copper" && b.kind === "copper") return side === "top" ? b.order - a.order : a.order - b.order;
    return near(a) - near(b) || kindRank[a.kind] - kindRank[b.kind];
  });
}

/** Default layer visibility: what a technician needs to find parts and pads. */
export function defaultVisible(layer: Layer): boolean {
  return layer.kind === "copper" || layer.kind === "silkscreen" || layer.kind === "edge" || layer.kind === "fab";
}
