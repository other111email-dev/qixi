/**
 * Polygon library for the layout database (D0265): booleans, offset, distance, point-in, area.
 * Every layout tool that needs polygon operations uses this file (DRC, pours, routing, fab writers),
 * so there is one set of geometry rules and one place to make it faster.
 *
 * Our own code, no dependency (D0265: Clipper2 is BSL-1.0, which is not on the allow list in PLAN §9;
 * the MIT options pull in Unlicense code or are float-only Martinez ports with known degenerate-case bugs).
 * Portable (D0019): no Node, no DOM.
 *
 * Conventions (as model.ts):
 * - Points are integer nanometres; results are rounded to integers (KiROUND, half away from zero).
 * - A `Ring` is a closed list of points (the last point is not repeated). A `Polys` is a set of rings
 *   filled by the **non-zero winding rule** (KiCad's SHAPE_POLY_SET and Clipper both use non-zero for
 *   copper). Results of booleans and offsets come out normalised: outer rings with positive signed area
 *   (`signedArea` > 0, counter-clockwise in a y-up frame), holes negative, no self-touching ring.
 * - y down or y up does not matter to any function here (only to the words "clockwise").
 *
 * What is here:
 * - `signedArea`, `area`, `bbox`, `winding`, `pointInPolys`;
 * - `boolean(op, a, b)` for union / intersection / difference / xor, `unionAll(list)`;
 * - `offset(polys, delta, tol)`: grow (> 0) or shrink (< 0) with round corners, the shape KiCad's
 *   `SHAPE_POLY_SET::Inflate` makes with `ROUND_ALL_CORNERS` (pcbnew zone filling and clearance outlines);
 * - `Feature` + `featureDistance`: the exact distance between two copper features (polygons, round-ended
 *   segments, discs, each with a radius), with the two nearest points, for clearance checks. This is the
 *   distance SHAPE::Collide measures in KiCad (libs/kimath/src/geometry/shape_collisions.cpp), done in
 *   closed form here, not on polygon approximations.
 *
 * How booleans work (arrangement and classification): all edges of both inputs are split where they
 * cross or overlap; for every piece the winding number of each input just left and just right of it is
 * found by a ray cast that treats the piece itself as half-open; a piece is kept when the result is filled
 * on exactly one side, directed with the filled side on its left; kept pieces are linked into rings,
 * taking the sharpest left turn at a vertex so touching rings stay separate. O(n log n + k) for the
 * splitting (sweep by x), O(n·m) for the classification with m edges per y strip. Fine for boards and
 * small cells; tiled or native code is a later step for full chips (D0237 consequences).
 *
 * When that goes wrong (an outline that doesn't close, or edges still crossing after the last pass) the result
 * has the wrong shape. Whoever keeps or judges by a result asks with `watchJoins`.
 */

export interface Pt {
  x: number;
  y: number;
}
export type Ring = Pt[];
export type Polys = Ring[];
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** KiROUND (kicad: libs/kimath/include/math/util.h): round half away from zero. */
const kr = (v: number): number => (v < 0 ? -Math.round(-v) : Math.round(v)) + 0;

// ---------------------------------------------------------------------------------------------- basics

/** Twice the signed area would overflow less, but people read areas: this is the signed area (shoelace). */
export function signedArea(r: Ring): number {
  let a = 0;
  for (let i = 0, n = r.length; i < n; i++) {
    const p = r[i]!, q = r[(i + 1) % n]!;
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

/** Filled area of a normalised set (outer rings positive, holes negative). */
export const area = (p: Polys): number => p.reduce((s, r) => s + signedArea(r), 0);

export function bbox(pts: Iterable<Pt>): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) {
    if (p.x < x0) x0 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.x > x1) x1 = p.x;
    if (p.y > y1) y1 = p.y;
  }
  return { x0, y0, x1, y1 };
}
export const polysBox = (p: Polys): Box => bbox(p.flat());
export const boxesTouch = (a: Box, b: Box, gap = 0): boolean => a.x0 - gap <= b.x1 && b.x0 - gap <= a.x1 && a.y0 - gap <= b.y1 && b.y0 - gap <= a.y1;

/** An axis-aligned rectangle as a ring (positive area). */
export const rectRing = (x0: number, y0: number, x1: number, y1: number): Ring => [
  { x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 },
];

/** A circle as a polygon whose edges stay within `tol` of the circle (vertices on it, KiCad's way). */
export function circleRing(c: Pt, r: number, tol: number): Ring {
  const step = tol >= r ? Math.PI / 2 : 2 * Math.acos(1 - tol / r);
  const n = Math.max(8, Math.ceil((2 * Math.PI) / step));
  return Array.from({ length: n }, (_, i) => ({ x: kr(c.x + r * Math.cos((2 * Math.PI * i) / n)), y: kr(c.y + r * Math.sin((2 * Math.PI * i) / n)) }));
}

/**
 * Winding number of point `p` (non-zero rule: inside when ≠ 0). Points exactly on an edge count as
 * inside when `onEdge` is true (the default), which is what clearance checks want.
 */
export function winding(polys: Polys, p: Pt, onEdge = true): number {
  let w = 0;
  for (const r of polys) {
    for (let i = 0, n = r.length; i < n; i++) {
      const a = r[i]!, b = r[(i + 1) % n]!;
      if (onEdge && pointSegDist2(p, a, b) === 0) return 1;
      if (a.y <= p.y) {
        if (b.y > p.y && cross(a, b, p) > 0) w++;
      } else if (b.y <= p.y && cross(a, b, p) < 0) w--;
    }
  }
  return w;
}
export const pointInPolys = (polys: Polys, p: Pt, onEdge = true): boolean => winding(polys, p, onEdge) !== 0;

/** (b − a) × (p − a), computed relative to `a` to keep the products small. */
const cross = (a: Pt, b: Pt, p: Pt): number => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);

// -------------------------------------------------------------------------------------------- distance

export function pointSegDist2(p: Pt, a: Pt, b: Pt): number {
  const q = closestOnSeg(p, a, b);
  return (p.x - q.x) ** 2 + (p.y - q.y) ** 2;
}
export function closestOnSeg(p: Pt, a: Pt, b: Pt): Pt {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  if (l2 === 0) return a;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return { x: a.x + t * dx, y: a.y + t * dy };
}

function orient(a: Pt, b: Pt, c: Pt): number {
  const v = cross(a, b, c);
  return v > 0 ? 1 : v < 0 ? -1 : 0;
}
const onSeg = (a: Pt, b: Pt, p: Pt) => Math.min(a.x, b.x) <= p.x && p.x <= Math.max(a.x, b.x) && Math.min(a.y, b.y) <= p.y && p.y <= Math.max(a.y, b.y);

/** Whether two closed segments share a point. */
export function segsIntersect(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const o1 = orient(a, b, c), o2 = orient(a, b, d), o3 = orient(c, d, a), o4 = orient(c, d, b);
  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && onSeg(a, b, c)) return true;
  if (o2 === 0 && onSeg(a, b, d)) return true;
  if (o3 === 0 && onSeg(c, d, a)) return true;
  if (o4 === 0 && onSeg(c, d, b)) return true;
  return false;
}

/** Distance between two segments and the nearest points (0 and the crossing when they meet). */
export function segSegDist(a: Pt, b: Pt, c: Pt, d: Pt): { d: number; p: Pt; q: Pt } {
  if (segsIntersect(a, b, c, d)) {
    const x = lineCross(a, b, c, d) ?? (onSeg(c, d, a) ? a : onSeg(c, d, b) ? b : c);
    return { d: 0, p: x, q: x };
  }
  let best = { d: Infinity, p: a, q: c };
  const tryPair = (p: Pt, s0: Pt, s1: Pt, flip: boolean) => {
    const q = closestOnSeg(p, s0, s1);
    const dd = Math.hypot(p.x - q.x, p.y - q.y);
    if (dd < best.d) best = flip ? { d: dd, p: q, q: p } : { d: dd, p, q };
  };
  tryPair(a, c, d, false);
  tryPair(b, c, d, false);
  tryPair(c, a, b, true);
  tryPair(d, a, b, true);
  return best;
}

/** Where the lines through ab and cd cross (undefined when parallel). Not rounded. */
function lineCross(a: Pt, b: Pt, c: Pt, d: Pt): Pt | undefined {
  const den = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x);
  if (den === 0) return undefined;
  const t = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / den;
  return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
}

/**
 * A copper (or any) feature for distance checks: a filled region (`rings`, non-zero), and/or centre-line
 * segments (`segs`; a point is a segment from a point to itself), grown by `r` all round. So:
 * a round-ended track is its segments with r = width / 2; a via or round pad a point with r = radius;
 * an oval pad one segment; a rounded-rectangle pad the inner rectangle with r = corner radius;
 * a polygon (zone fill, custom pad) its rings with r = 0.
 */
export interface Feature {
  rings?: Polys;
  segs?: [Pt, Pt][];
  r: number;
  /** Cached by `featureBox`. */
  box?: Box;
  /** Cached by `featureDistance`: core edges, their boxes, ring boxes, and an edge index when there are many edges (D0496). */
  cache?: { edges: [Pt, Pt][]; boxes: Box[]; ringBoxes: Box[]; firstRing: number; index?: EdgeIndex };
}

export function featureBox(f: Feature): Box {
  if (f.box) return f.box;
  const pts: Pt[] = [...(f.rings ?? []).flat(), ...(f.segs ?? []).flat()];
  const b = bbox(pts);
  f.box = { x0: b.x0 - f.r, y0: b.y0 - f.r, x1: b.x1 + f.r, y1: b.y1 + f.r };
  return f.box;
}

/** Every edge of a feature's core (its region's ring edges and its centre-line segments), with boxes; cached. */
function cached(f: Feature): NonNullable<Feature["cache"]> {
  if (f.cache) return f.cache;
  const edges: [Pt, Pt][] = [...(f.segs ?? [])];
  for (const r of f.rings ?? []) for (let i = 0; i < r.length; i++) edges.push([r[i]!, r[(i + 1) % r.length]!]);
  const boxes = edges.map(([a, b]) => ({ x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) }));
  const firstRing = f.segs?.length ?? 0;
  f.cache = { edges, boxes, ringBoxes: (f.rings ?? []).map((r) => bbox(r)), firstRing, ...(edges.length >= indexMin ? { index: new EdgeIndex(edges, boxes, firstRing) } : {}) };
  return f.cache;
}

// ------------------------------------------------------------------------------------------ edge index

/**
 * Features with at least this many edges get an edge index (D0496). Below it the plain loops are as fast and the
 * results come out in exactly the old order. `setEdgeIndexMin` changes it (tests compare indexed and plain).
 */
let indexMin = 64;
export function setEdgeIndexMin(n: number): number {
  const was = indexMin;
  indexMin = n;
  return was;
}

/**
 * An edge index for a big polygon (a zone fill, a GDS-sized shape; batch 29 f1, D0496): a uniform grid over the
 * feature's box, each cell listing the edges whose box touches it, so a touch or inside test looks only at nearby edges
 * instead of the whole outline. KiCad does the same job with an R-tree of each fill's triangles, built once per fill
 * and searched by box (pcbnew/connectivity/connectivity_items.h, CN_ZONE_LAYER::BuildRTree, ContainsPoint, Collide;
 * KiCad 9.0.8). We have no triangulation, so we index the outline's edges: a point-in test casts its ray only along
 * the point's row of cells, a distance test visits only the cells near the other feature's edge. Reimplemented, not
 * copied. Built once per feature (cached with it) and kept while the feature is.
 */
export class EdgeIndex {
  private readonly x0: number;
  private readonly y0: number;
  private readonly cw: number;
  private readonly ch: number;
  readonly nx: number;
  readonly ny: number;
  /** Cell c's edges are ids[start[c] .. start[c + 1]). */
  private readonly start: Int32Array;
  private readonly ids: Int32Array;
  private readonly stamp: Int32Array;
  private mark = 0;
  private readonly edges: [Pt, Pt][];
  private readonly firstRing: number;
  constructor(edges: [Pt, Pt][], boxes: Box[], firstRing: number) {
    this.edges = edges;
    this.firstRing = firstRing;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const b of boxes) {
      if (b.x0 < x0) x0 = b.x0;
      if (b.y0 < y0) y0 = b.y0;
      if (b.x1 > x1) x1 = b.x1;
      if (b.y1 > y1) y1 = b.y1;
    }
    const w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0);
    // About two edges per cell, cells as square as the box allows, at most 1024 a side.
    const cells = Math.max(1, edges.length / 2);
    this.nx = Math.max(1, Math.min(1024, Math.round(Math.sqrt((cells * w) / h))));
    this.ny = Math.max(1, Math.min(1024, Math.round(cells / this.nx)));
    this.x0 = x0;
    this.y0 = y0;
    this.cw = w / this.nx;
    this.ch = h / this.ny;
    const n = this.nx * this.ny;
    const count = new Int32Array(n + 1);
    // Each edge goes in the cells it crosses, not every cell of its box (batch 29 review: a long diagonal edge in a big
    // grid would fill a whole square of cells). Column by column: the edge's y range within that column, padded by
    // 1 nm so a point on a cell boundary always finds it (conservative; the exact tests come after).
    const cellsOf = (k: number, cb: (c: number) => void) => {
      const [a, b] = edges[k]!, bx = boxes[k]!;
      const i0 = this.col(bx.x0 - 1), i1 = this.col(bx.x1 + 1);
      for (let i = i0; i <= i1; i++) {
        let lo = bx.y0, hi = bx.y1;
        if (a.x !== b.x && i0 !== i1) {
          const cx0 = i === 0 ? -Infinity : x0 + i * this.cw, cx1 = i === this.nx - 1 ? Infinity : x0 + (i + 1) * this.cw;
          const xa = Math.max(bx.x0, cx0 - 1), xb = Math.min(bx.x1, cx1 + 1);
          if (xa > xb) continue;
          const ya = a.y + ((xa - a.x) * (b.y - a.y)) / (b.x - a.x), yb = a.y + ((xb - a.x) * (b.y - a.y)) / (b.x - a.x);
          lo = Math.max(bx.y0, Math.min(ya, yb));
          hi = Math.min(bx.y1, Math.max(ya, yb));
        }
        for (let jj = this.row(lo - 1), j1 = this.row(hi + 1); jj <= j1; jj++) cb(jj * this.nx + i);
      }
    };
    for (let k = 0; k < edges.length; k++) cellsOf(k, (c) => (count[c + 1] = count[c + 1]! + 1));
    for (let c = 0; c < n; c++) count[c + 1] = count[c + 1]! + count[c]!;
    this.start = count;
    this.ids = new Int32Array(count[n]!);
    const fill = count.slice(0, n);
    for (let k = 0; k < edges.length; k++) {
      cellsOf(k, (c) => {
        this.ids[fill[c]!] = k;
        fill[c] = fill[c]! + 1;
      });
    }
    this.stamp = new Int32Array(edges.length);
  }
  /** How many (cell, edge) entries the index holds: its size (tests check long diagonal edges stay cheap). */
  get entries(): number {
    return this.ids.length;
  }
  private col(x: number): number {
    return Math.max(0, Math.min(this.nx - 1, Math.floor((x - this.x0) / this.cw)));
  }
  private row(y: number): number {
    return Math.max(0, Math.min(this.ny - 1, Math.floor((y - this.y0) / this.ch)));
  }
  private next(): number {
    if (++this.mark >= 0x7fffffff) (this.stamp.fill(0), (this.mark = 1));
    return this.mark;
  }
  /** Each edge whose box may touch `q` grown by `gap`, once; `cb` returning true stops the search. */
  near(q: Box, gap: number, cb: (k: number) => boolean | void): void {
    const m = this.next();
    const i0 = this.col(q.x0 - gap), i1 = this.col(q.x1 + gap), j0 = this.row(q.y0 - gap), j1 = this.row(q.y1 + gap);
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const c = j * this.nx + i;
        for (let s = this.start[c]!, e = this.start[c + 1]!; s < e; s++) {
          const k = this.ids[s]!;
          if (this.stamp[k] === m) continue;
          this.stamp[k] = m;
          if (cb(k)) return;
        }
      }
    }
  }
  /**
   * The region's winding number at `p` (its ring edges only, non-zero rule), or `undefined` when `p` lies on a ring
   * edge. The same crossing rule as `winding`, counted only over the edges in `p`'s row from `p`'s column rightwards
   * (an edge wholly left of `p` never counts; every edge spanning `p.y` is in that row).
   */
  windingAt(p: Pt): number | undefined {
    let on = false;
    this.near({ x0: p.x, y0: p.y, x1: p.x, y1: p.y }, 0, (k) => {
      if (k < this.firstRing) return;
      const [a, b] = this.edges[k]!;
      if (pointSegDist2(p, a, b) === 0) return (on = true);
    });
    if (on) return undefined;
    const m = this.next();
    const j = this.row(p.y);
    let w = 0;
    for (let i = this.col(p.x); i < this.nx; i++) {
      const c = j * this.nx + i;
      for (let s = this.start[c]!, e = this.start[c + 1]!; s < e; s++) {
        const k = this.ids[s]!;
        if (k < this.firstRing || this.stamp[k] === m) continue;
        this.stamp[k] = m;
        const [a, b] = this.edges[k]!;
        if (a.y <= p.y) {
          if (b.y > p.y && cross(a, b, p) > 0) w++;
        } else if (b.y <= p.y && cross(a, b, p) < 0) w--;
      }
    }
    return w;
  }
}

/** Point in a feature's region (non-zero; on an edge counts), skipping rings whose box doesn't hold it. */
function inRegion(f: Feature, p: Pt): boolean {
  if (!f.rings?.length) return false;
  const c = cached(f);
  if (c.index) {
    const w = c.index.windingAt(p);
    return w === undefined || w !== 0;
  }
  let w = 0;
  for (let i = 0; i < f.rings.length; i++) {
    const b = c.ringBoxes[i]!, r = f.rings[i]!;
    if (p.x < b.x0 || p.x > b.x1 || p.y < b.y0 || p.y > b.y1) continue;
    if (pointSegOnRing(r, p)) return true;
    w += winding([r], p, false);
  }
  return w !== 0;
}
const pointSegOnRing = (r: Ring, p: Pt) => r.some((a, i) => pointSegDist2(p, a, r[(i + 1) % r.length]!) === 0);

/**
 * Distance between two features (edge to edge, after their radii), with the nearest points on each;
 * 0 or less when they touch or overlap (`d` is then 0 − the radii, i.e. how deep, roughly). A feature
 * inside another's region is at distance 0 − radii.
 *
 * `limit`: only distances below it matter (a clearance check); edge pairs farther apart are skipped, and
 * when nothing is closer the result is `Infinity`-free but only a bound (≥ limit). Big zone fills against
 * small pads stay fast this way.
 */
export function featureDistance(f: Feature, g: Feature, limit = Infinity): { d: number; p: Pt; q: Pt } {
  const reach = limit + f.r + g.r;
  const bf = featureBox(f), bg = featureBox(g);
  const far = { d: Math.max(limit, 0) + 1, p: { x: (bf.x0 + bf.x1) / 2, y: (bf.y0 + bf.y1) / 2 }, q: { x: (bg.x0 + bg.x1) / 2, y: (bg.y0 + bg.y1) / 2 } };
  if (Number.isFinite(limit) && !boxesTouch(bf, bg, limit)) return far;
  const cf = cached(f), cg = cached(g);
  const ef = cf.edges, eg = cg.edges;
  // Overlap of cores: a point of one inside the other's region (one point per ring or segment is enough
  // unless the boundaries cross, which the edge pass below finds as distance 0).
  const firsts = (h: Feature): Pt[] => [...(h.rings ?? []).map((r) => r[0]!), ...(h.segs ?? []).map((s) => s[0])];
  const pf = g.rings?.length ? firsts(f).find((p) => inRegion(g, p)) : undefined;
  if (pf) return { d: -f.r - g.r, p: pf, q: pf };
  const pg = f.rings?.length ? firsts(g).find((p) => inRegion(f, p)) : undefined;
  if (pg) return { d: -f.r - g.r, p: pg, q: pg };
  const fin = Number.isFinite(reach);
  const egb = cg.boxes;
  // Only edges near the other feature's box matter.
  const near = fin ? { x0: bg.x0 - reach, y0: bg.y0 - reach, x1: bg.x1 + reach, y1: bg.y1 + reach } : undefined;
  let best = { d: Infinity, p: { x: 0, y: 0 }, q: { x: 0, y: 0 } };
  // A big feature with an edge index (D0496): walk the other one's edges and look up only the big one's edges near each.
  const big = cg.index && (!cf.index || eg.length >= ef.length) ? cg : cf.index ? cf : undefined;
  if (big) {
    const small = big === cg ? cf : cg, flip = big === cf;
    const nearBig = fin ? (flip ? { x0: bf.x0, y0: bf.y0, x1: bf.x1, y1: bf.y1 } : bg) : undefined;
    for (let j = 0; j < small.edges.length && best.d !== 0; j++) {
      const e = small.edges[j]!, be = small.boxes[j]!;
      if (nearBig && !boxesTouch(be, nearBig, reach)) continue;
      const gap = Math.min(reach, best.d);
      const visit = (k: number) => {
        if (!boxesTouch(be, big.boxes[k]!, Math.min(reach, best.d))) return;
        const [c, d] = big.edges[k]!;
        const s = flip ? segSegDist(c, d, e[0], e[1]) : segSegDist(e[0], e[1], c, d);
        if (s.d < best.d) best = s;
        return best.d === 0;
      };
      if (Number.isFinite(gap)) big.index!.near(be, gap, visit);
      else for (let k = 0; k < big.edges.length && !visit(k); k++);
    }
  } else for (let j = 0; j < ef.length; j++) {
    const e = ef[j]!;
    const be = cf.boxes[j]!;
    if (near && !boxesTouch(be, near, 0)) continue;
    for (let k = 0; k < eg.length; k++) {
      if (fin && !boxesTouch(be, egb[k]!, Math.min(reach, best.d))) continue;
      const [c, d] = eg[k]!;
      const s = segSegDist(e[0], e[1], c, d);
      if (s.d < best.d) best = s;
      if (best.d === 0) break;
    }
    if (best.d === 0) break;
  }
  if (!Number.isFinite(best.d)) return far;
  // Move the nearest points out to each feature's edge (along the line between the cores).
  const len = best.d;
  const ux = len > 0 ? (best.q.x - best.p.x) / len : 0, uy = len > 0 ? (best.q.y - best.p.y) / len : 0;
  return {
    d: len - f.r - g.r,
    p: { x: best.p.x + ux * f.r, y: best.p.y + uy * f.r },
    q: { x: best.q.x - ux * g.r, y: best.q.y - uy * g.r },
  };
}

/** The feature as polygons (radii approximated within `tol`), for booleans and drawing. */
export function featurePolys(f: Feature, tol: number): Polys {
  const parts: Polys[] = [];
  if (f.rings?.length) parts.push(f.r > 0 ? offset(f.rings, f.r, tol) : normalise(f.rings));
  for (const [a, b] of f.segs ?? []) if (f.r > 0) parts.push(segmentPolys(a, b, f.r, tol));
  return unionAll(parts);
}

/** A round-ended segment of half-width r as one polygon (a stadium; a disc when a = b). */
export function segmentPolys(a: Pt, b: Pt, r: number, tol: number): Polys {
  if (a.x === b.x && a.y === b.y) return [circleRing(a, r, tol)];
  const step = tol >= r ? Math.PI / 2 : 2 * Math.acos(1 - tol / r);
  const n = Math.max(4, Math.ceil(Math.PI / step));
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  const ring: Ring = [];
  for (let i = 0; i <= n; i++) {
    const t = ang - Math.PI / 2 - (Math.PI * i) / n;
    ring.push({ x: kr(a.x + r * Math.cos(t)), y: kr(a.y + r * Math.sin(t)) });
  }
  for (let i = 0; i <= n; i++) {
    const t = ang + Math.PI / 2 - (Math.PI * i) / n;
    ring.push({ x: kr(b.x + r * Math.cos(t)), y: kr(b.y + r * Math.sin(t)) });
  }
  return signedArea(ring) < 0 ? [ring.reverse()] : [ring];
}

// -------------------------------------------------------------------------------------------- booleans

/** What went wrong while shapes were joined or cut: the result may lack copper or have too much. */
export interface JoinTrouble {
  /** Outlines that didn't close. */
  open: number;
  /** Times the edges still crossed one another after the last pass of splitting. */
  unsettled: number;
}
let watched: JoinTrouble | undefined;

/**
 * Do `work` and say whether every join, cut and offset in it came out whole: `trouble` is there when one didn't, and
 * `value` is then not to be trusted. `work` must not be async. Watches may lie in one another: the inner one answers
 * for its own work, and the outer one doesn't hear of it (`tellTrouble` passes it on).
 */
export function watchJoins<T>(work: () => T): { value: T; trouble?: JoinTrouble } {
  const outer = watched, mine: JoinTrouble = { open: 0, unsettled: 0 };
  watched = mine;
  try {
    const value = work();
    return mine.open || mine.unsettled ? { value, trouble: mine } : { value };
  } finally {
    watched = outer;
  }
}
/** Add to what whoever is watching is told. */
function tellTrouble(t: JoinTrouble): void {
  if (!watched) return;
  watched.open += t.open;
  watched.unsettled += t.unsettled;
}

export type BoolOp = "union" | "intersection" | "difference" | "xor";

interface Edge {
  a: Pt;
  b: Pt;
  /** 0: from the first operand, 1: from the second. */
  src: 0 | 1;
}

const key = (p: Pt) => `${p.x},${p.y}`;

function ringEdges(rings: Polys, src: 0 | 1, out: Edge[]) {
  for (const r of rings) {
    for (let i = 0, n = r.length; i < n; i++) {
      const a = r[i]!, b = r[(i + 1) % n]!;
      if (a.x !== b.x || a.y !== b.y) out.push({ a, b, src });
    }
  }
}

/** Split every edge where another edge crosses it, touches it or overlaps it. */
function splitEdges(edges: Edge[]): Edge[] {
  const cuts: Pt[][] = edges.map(() => []);
  const order = edges.map((_, i) => i).sort((i, j) => Math.min(edges[i]!.a.x, edges[i]!.b.x) - Math.min(edges[j]!.a.x, edges[j]!.b.x));
  const active: number[] = [];
  for (const i of order) {
    const e = edges[i]!;
    const x0 = Math.min(e.a.x, e.b.x), y0 = Math.min(e.a.y, e.b.y), y1 = Math.max(e.a.y, e.b.y);
    for (let k = active.length - 1; k >= 0; k--) {
      const j = active[k]!, f = edges[j]!;
      if (Math.max(f.a.x, f.b.x) < x0) {
        active.splice(k, 1);
        continue;
      }
      if (Math.max(f.a.y, f.b.y) < y0 || Math.min(f.a.y, f.b.y) > y1) continue;
      if (!segsIntersect(e.a, e.b, f.a, f.b)) continue;
      const o1 = orient(e.a, e.b, f.a), o2 = orient(e.a, e.b, f.b);
      if (o1 === 0 && o2 === 0) {
        // Collinear overlap: each is cut at the other's ends that lie on it.
        for (const p of [f.a, f.b]) if (onSeg(e.a, e.b, p)) cuts[i]!.push(p);
        for (const p of [e.a, e.b]) if (onSeg(f.a, f.b, p)) cuts[j]!.push(p);
      } else {
        const x = lineCross(e.a, e.b, f.a, f.b);
        if (x) {
          const p = { x: kr(x.x), y: kr(x.y) };
          cuts[i]!.push(p);
          cuts[j]!.push(p);
        }
      }
    }
    active.push(i);
  }
  const out: Edge[] = [];
  edges.forEach((e, i) => {
    const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y;
    const t = (p: Pt) => (Math.abs(dx) >= Math.abs(dy) ? (p.x - e.a.x) / dx : (p.y - e.a.y) / dy);
    // Every cut that isn't an end itself stays, also one level with an end: a crossing half a nanometre from an end
    // rounds to the point beside it, and dropping it here while the other edge is cut there leaves the two crossing,
    // an open chain, and copper lost (StickHub's 45° track along a rounded pad, batch 46).
    // (A rounded crossing is always within the edge's box, whose corners are whole nm; one outside it comes from the
    // arithmetic running out of digits on a very long edge, and would bend the edge.)
    const same = (p: Pt, q: Pt) => p.x === q.x && p.y === q.y;
    const pts = [e.a, ...cuts[i]!.filter((p) => onSeg(e.a, e.b, p) && !same(p, e.a) && !same(p, e.b)).sort((p, q) => t(p) - t(q)), e.b];
    for (let k = 0; k + 1 < pts.length; k++) {
      const a = pts[k]!, b = pts[k + 1]!;
      if (a.x !== b.x || a.y !== b.y) out.push({ a, b, src: e.src });
    }
  });
  return out;
}

/**
 * `splitEdges` with every edge also pulled to each point it passes within half a nanometre of (snap rounding: J. D. Hobby,
 * "Practical segment intersection with finite precision output", Comput. Geom. 13, 1999: a point "owns" the square of
 * 1 nm round it, and an edge through the square goes through the point). Then no two pieces cross any more: rounding
 * can't carry an edge past a point that is there. Undefined when edges still cross (arithmetic at its end).
 */
function snapEdges(edges: Edge[]): Edge[] | undefined {
  let pieces = edges;
  for (let pass = 0; pass < 4; pass++) {
    const cut = splitEdges(pieces);
    const at = new Map<string, Pt>();
    for (const e of cut) at.set(key(e.a), e.a).set(key(e.b), e.b);
    const points = [...at.values()].sort((p, q) => p.x - q.x);
    const out: Edge[] = [];
    for (const e of pieces) {
      const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y, half = (Math.abs(dx) + Math.abs(dy)) / 2;
      const x0 = Math.min(e.a.x, e.b.x), x1 = Math.max(e.a.x, e.b.x), y0 = Math.min(e.a.y, e.b.y), y1 = Math.max(e.a.y, e.b.y);
      let lo = 0, hi = points.length;
      while (lo < hi) {
        const m = (lo + hi) >> 1;
        if (points[m]!.x < x0) lo = m + 1;
        else hi = m;
      }
      const on: Pt[] = [];
      for (let i = lo; i < points.length && points[i]!.x <= x1; i++) {
        const p = points[i]!;
        // Through its square: the distance across is at most the square's half width seen from the edge's direction.
        if (p.y >= y0 && p.y <= y1 && Math.abs(dx * (p.y - e.a.y) - dy * (p.x - e.a.x)) <= half) on.push(p);
      }
      on.sort((p, q) => dx * (p.x - q.x) + dy * (p.y - q.y));
      for (let k = 0; k + 1 < on.length; k++) out.push({ a: on[k]!, b: on[k + 1]!, src: e.src });
    }
    if (splitEdges(out).length === out.length) return out;
    pieces = out;
  }
  return undefined;
}

/**
 * Strips of edges by y (or x) so a ray only looks at the edges in its strip. `axis` 0: horizontal rays
 * (strips in y), 1: vertical rays (strips in x).
 */
class StripIndex {
  private strips: Edge[][];
  private lo: number;
  private step: number;
  constructor(edges: Edge[], axis: 0 | 1) {
    const c = (p: Pt) => (axis === 0 ? p.y : p.x);
    let lo = Infinity, hi = -Infinity;
    for (const e of edges) {
      lo = Math.min(lo, c(e.a), c(e.b));
      hi = Math.max(hi, c(e.a), c(e.b));
    }
    const n = Math.max(1, Math.min(4096, Math.ceil(Math.sqrt(edges.length) * 2)));
    this.lo = lo;
    this.step = Math.max(1e-9, (hi - lo) / n);
    this.strips = Array.from({ length: n }, () => []);
    for (const e of edges) {
      const s0 = this.at(Math.min(c(e.a), c(e.b))), s1 = this.at(Math.max(c(e.a), c(e.b)));
      for (let s = s0; s <= s1; s++) this.strips[s]!.push(e);
    }
  }
  at(v: number): number {
    return Math.max(0, Math.min(this.strips.length - 1, Math.floor((v - this.lo) / this.step)));
  }
  get(v: number): Edge[] {
    return this.strips[this.at(v)]!;
  }
}

/**
 * Winding numbers of each operand at the two sides of the piece `lo`→`hi` that lies on `m` (its middle):
 * a ray from `m` along +x (or +y for a horizontal piece) with the half-open rule; edges that contain `m`
 * (the piece and pieces equal to it) count when "touching" is on, which is the point just before `m`
 * along the ray, and do not count when off, which is the point just after it.
 */
function sideWindings(m: Pt, horizontal: boolean, index: StripIndex): { before: [number, number]; after: [number, number] } {
  const before: [number, number] = [0, 0], after: [number, number] = [0, 0];
  // Map to a frame where the ray is +x: for vertical rays swap x and y (a reflection, which flips the
  // sign of crossings; corrected by `sgn`).
  const X = (p: Pt) => (horizontal ? p.y : p.x), Y = (p: Pt) => (horizontal ? p.x : p.y);
  const sgn = horizontal ? -1 : 1;
  const my = Y(m), mx = X(m);
  for (const e of index.get(my)) {
    const ay = Y(e.a), by = Y(e.b);
    let dir = 0;
    if (ay <= my && by > my) dir = 1;
    else if (by <= my && ay > my) dir = -1;
    if (!dir) continue;
    const ax = X(e.a), bx = X(e.b);
    const c = (bx - ax) * (my - ay) - (by - ay) * (mx - ax);
    // c > 0: m is left of the upward edge (the ray crosses it); c = 0: m is on it.
    const side = dir > 0 ? c : -c;
    if (side > 0) {
      before[e.src] += dir * sgn;
      after[e.src] += dir * sgn;
    } else if (side === 0) before[e.src] += dir * sgn;
  }
  return { before, after };
}

const filled = (op: BoolOp, a: boolean, b: boolean): boolean =>
  op === "union" ? a || b : op === "intersection" ? a && b : op === "difference" ? a && !b : a !== b;

/** The boolean of two polygon sets (each filled non-zero), normalised. */
export function boolean(op: BoolOp, a: Polys, b: Polys): Polys {
  const edges: Edge[] = [];
  ringEdges(a, 0, edges);
  ringEdges(b, 1, edges);
  if (!edges.length) return [];
  // Crossing points are rounded to the nm grid, which can make pieces cross again where they didn't
  // (snap rounding); split again until nothing changes, or a ring would be left open (D0286: found filling
  // zones, where a reinflated fill is cut by the same clearance holes again).
  let pieces = splitEdges(edges), settled = false;
  for (let pass = 0; pass < 32 && !settled; pass++) {
    const again = splitEdges(pieces);
    settled = again.length === pieces.length;
    if (!settled) pieces = again;
  }
  let result = settled ? linkRings(keep(op, pieces)) : undefined;
  if (!result || result.open) {
    // Edges a nm or so apart can go on cutting one another a nm further each time. Once more from the start, now also
    // pulling every edge to the points it passes within half a nm of (`snapEdges`).
    const snapped = snapEdges(edges);
    if (snapped) {
      const again = linkRings(keep(op, snapped));
      if (!again.open) return again.rings;
    }
    result ??= linkRings(keep(op, pieces));
    tellTrouble({ open: result.open, unsettled: settled ? 0 : 1 });
  }
  return result.rings;
}

/** The pieces with the filled side of `op` on exactly one side of them, that side on their left. */
function keep(op: BoolOp, pieces: Edge[]): { a: Pt; b: Pt }[] {
  // Group equal pieces (same two end points), whichever way they run.
  const groups = new Map<string, { lo: Pt; hi: Pt }>();
  for (const e of pieces) {
    const [lo, hi] = e.a.x < e.b.x || (e.a.x === e.b.x && e.a.y < e.b.y) ? [e.a, e.b] : [e.b, e.a];
    const k = `${key(lo)}|${key(hi)}`;
    if (!groups.has(k)) groups.set(k, { lo, hi });
  }
  const rowIndex = new StripIndex(pieces, 0);
  const colIndex = new StripIndex(pieces, 1);
  const kept: { a: Pt; b: Pt }[] = [];
  for (const { lo, hi } of groups.values()) {
    const m = { x: (lo.x + hi.x) / 2, y: (lo.y + hi.y) / 2 };
    const horizontal = lo.y === hi.y;
    const { before, after } = sideWindings(m, horizontal, horizontal ? colIndex : rowIndex);
    const inBefore = filled(op, before[0] !== 0, before[1] !== 0);
    const inAfter = filled(op, after[0] !== 0, after[1] !== 0);
    if (inBefore === inAfter) continue;
    // "before" is −x of m (or −y for a horizontal piece). Left of lo→hi is the side where
    // cross(hi − lo, side vector) > 0.
    const sideBefore = horizontal ? { x: 0, y: -1 } : { x: -1, y: 0 };
    const beforeIsLeft = (hi.x - lo.x) * sideBefore.y - (hi.y - lo.y) * sideBefore.x > 0;
    const fillLeft = beforeIsLeft ? inBefore : inAfter;
    kept.push(fillLeft ? { a: lo, b: hi } : { a: hi, b: lo });
  }
  return kept;
}

/** Link directed pieces (filled side on the left) into rings, sharpest left turn first. `open`: how many didn't close, and were closed straight across. */
function linkRings(edges: { a: Pt; b: Pt }[]): { rings: Polys; open: number } {
  const out = new Map<string, number[]>();
  edges.forEach((e, i) => {
    const k = key(e.a);
    (out.get(k) ?? out.set(k, []).get(k)!).push(i);
  });
  const used = new Uint8Array(edges.length);
  const rings: Polys = [];
  let open = 0;
  for (let s = 0; s < edges.length; s++) {
    if (used[s]) continue;
    const ring: Pt[] = [];
    let i = s;
    const start = key(edges[s]!.a);
    for (let guard = 0; guard <= edges.length; guard++) {
      used[i] = 1;
      const e = edges[i]!;
      ring.push(e.a);
      if (key(e.b) === start) break;
      const cands = (out.get(key(e.b)) ?? []).filter((j) => !used[j]);
      if (!cands.length) {
        open++; // the pieces kept don't make closed outlines: edges still cross somewhere
        break;
      }
      const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y;
      let best = cands[0]!, bestTurn = -Infinity;
      for (const j of cands) {
        const f = edges[j]!;
        const fx = f.b.x - f.a.x, fy = f.b.y - f.a.y;
        const turn = Math.atan2(dx * fy - dy * fx, dx * fx + dy * fy);
        if (turn > bestTurn) {
          bestTurn = turn;
          best = j;
        }
      }
      i = best;
    }
    const clean = dropCollinear(ring);
    if (clean.length >= 3 && signedArea(clean) !== 0) rings.push(clean);
  }
  return { rings, open };
}

function dropCollinear(r: Ring): Ring {
  let pts = r;
  for (let pass = 0; pass < 2; pass++) {
    const out: Pt[] = [];
    for (let i = 0, n = pts.length; i < n; i++) {
      const p = pts[(i + n - 1) % n]!, q = pts[i]!, s = pts[(i + 1) % n]!;
      if (cross(p, q, s) !== 0) out.push(q);
    }
    pts = out;
  }
  return pts;
}

/** A set's own union: removes overlaps and self-touches, orients outer rings positive and holes negative. */
export const normalise = (p: Polys): Polys => boolean("union", p, []);

/**
 * A set tidied as `normalise` does, or as it was when that doesn't come out whole: filled by the non-zero rule the
 * rings it came in are the same copper, only not tidied (holes as they run, overlaps kept).
 */
export function tidied(p: Polys): Polys {
  const r = watchJoins(() => normalise(p));
  return r.trouble ? p : r.value;
}
/** `unionAll`, or the sets side by side when they don't join: the same copper by the non-zero rule, given that each is tidy. */
export function unionOrAll(list: Polys[]): Polys {
  const r = watchJoins(() => unionAll(list));
  return r.trouble ? list.flat() : r.value;
}

/** Union of many sets, pairwise in a balanced tree (fewer edges per step than folding one by one). */
export function unionAll(list: Polys[]): Polys {
  let items = list.filter((p) => p.length);
  if (!items.length) return [];
  if (items.length === 1) return normalise(items[0]!);
  while (items.length > 1) {
    const next: Polys[] = [];
    for (let i = 0; i < items.length; i += 2) next.push(i + 1 < items.length ? boolean("union", items[i]!, items[i + 1]!) : items[i]!);
    items = next;
  }
  return items[0]!;
}
export const intersect = (a: Polys, b: Polys): Polys => boolean("intersection", a, b);
export const subtract = (a: Polys, b: Polys): Polys => boolean("difference", a, b);

// ---------------------------------------------------------------------------------------------- offset

/**
 * Grow (`delta` > 0) or shrink (`delta` < 0) a set by |delta| with round corners: the Minkowski sum
 * (or difference) with a disc, as the union of the set, a rectangle along each edge and a disc at
 * each vertex (subtracted for shrinking). Discs are polygons within `tol` of the circle.
 */
export function offset(p: Polys, delta: number, tol: number): Polys {
  const base = normalise(p);
  if (delta === 0 || !base.length) return base;
  const d = Math.abs(delta);
  const band: Polys[] = [];
  for (const r of base) {
    for (let i = 0, n = r.length; i < n; i++) {
      const a = r[i]!, b = r[(i + 1) % n]!;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (!len) continue;
      const nx = (-(b.y - a.y) / len) * d, ny = ((b.x - a.x) / len) * d;
      band.push([[
        { x: kr(a.x + nx), y: kr(a.y + ny) }, { x: kr(a.x - nx), y: kr(a.y - ny) },
        { x: kr(b.x - nx), y: kr(b.y - ny) }, { x: kr(b.x + nx), y: kr(b.y + ny) },
      ]]);
      band.push([circleRing(a, d, tol)]);
    }
  }
  const strip = unionAll(band.map(normalise));
  return delta > 0 ? boolean("union", base, strip) : boolean("difference", base, strip);
}

// -------------------------------------------------------------------------------------------- fracture

/**
 * One ring per filled piece, holes joined to the outside by a zero-width slit: the form KiCad writes zone
 * fills in (`(filled_polygon …)` is one outline) and what `SHAPE_POLY_SET::Fracture` makes
 * (libs/kimath/src/geometry/shape_poly_set.cpp, fractureSingle): holes taken left to right, each joined
 * from its leftmost point by a horizontal cut leftwards to the nearest edge of what is built so far.
 * Our own code (D0265, D0286). Input: any set (normalised first); output rings are filled by non-zero
 * winding exactly as the input was.
 */
export function fracture(p: Polys): Ring[] {
  const base = normalise(p);
  const outers = base.filter((r) => signedArea(r) > 0);
  const holes = base.filter((r) => signedArea(r) < 0);
  const groups: Ring[][] = outers.map((o) => [o]);
  for (const h of holes) {
    const q = h[0]!;
    let best = -1, bestA = Infinity;
    outers.forEach((o, i) => {
      const a = signedArea(o);
      if (a < bestA && winding([o], q, false) !== 0) (best = i), (bestA = a);
    });
    if (best >= 0) groups[best]!.push(h);
  }
  return groups.map(([outer, ...hs]) => {
    let ring = outer!.slice();
    const sorted = hs
      .map((h) => {
        let k = 0;
        for (let i = 1; i < h.length; i++) if (h[i]!.x < h[k]!.x || (h[i]!.x === h[k]!.x && h[i]!.y < h[k]!.y)) k = i;
        return { h: [...h.slice(k), ...h.slice(0, k)], p: h[k]! };
      })
      .sort((a, b) => a.p.x - b.p.x || a.p.y - b.p.y);
    for (const { h, p: s } of sorted) {
      // Nearest edge of the ring crossing the horizontal line y = s.y to the left of s.
      let bestI = -1, bestX = -Infinity;
      for (let i = 0, n = ring.length; i < n; i++) {
        const a = ring[i]!, b = ring[(i + 1) % n]!;
        if (a.y === b.y) continue;
        if ((a.y > s.y) === (b.y > s.y) && a.y !== s.y && b.y !== s.y) continue;
        if (Math.min(a.y, b.y) > s.y || Math.max(a.y, b.y) < s.y) continue;
        const x = a.x + ((s.y - a.y) * (b.x - a.x)) / (b.y - a.y);
        if (x <= s.x && x > bestX) (bestX = x), (bestI = i);
      }
      if (bestI < 0) {
        ring = [...ring, ...h]; // cannot happen for a hole inside its outer ring; keep the points rather than lose them
        continue;
      }
      const a = ring[bestI]!;
      const cut = { x: kr(bestX), y: s.y };
      const atA = cut.x === a.x && cut.y === a.y;
      const nb = ring[(bestI + 1) % ring.length]!;
      const atB = cut.x === nb.x && cut.y === nb.y;
      const bridge: Ring = [...(atA ? [] : [cut]), ...h, h[0]!, ...(atB ? [] : [cut])];
      ring = [...ring.slice(0, bestI + 1), ...bridge, ...(atA ? [a] : []), ...ring.slice(bestI + 1)];
    }
    return ring;
  });
}
