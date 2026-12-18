/**
 * Session map layout you can change, and wires that go around boxes (D0150, builds on D0078).
 *
 * - `placeSessionMap`: the column layout (layoutSessionMap) with the person's own positions on
 *   top (dragged nodes, kept per design in the browser). A node without a position of its own that
 *   would land on a dragged one goes to the nearest free spot below or above it.
 * - `routeSessionMap`: each wire as an orthogonal path that keeps `MAP_ROUTE.margin` clear of
 *   every box. A* over a sparse rectilinear grid (the lines through box edges ± margin, port rows,
 *   and the middles of the channels between them), with a cost per bend, so wires come out as a
 *   few straight runs. Passing through a box isn't forbidden, only expensive, so when there's no
 *   room around (a box dragged onto a port, say) the wire still gets drawn, and the parts inside
 *   boxes come back as `crossings` for the panel to draw over the box, dashed, with a gap in its
 *   border: it must never look as if the wire ends at that box (Ben, 2026-11-20).
 *
 * - `wireSessionMap` (D0160, supersedes D0150's squared wires): what the panel draws. Each wire a
 *   ComfyUI curve; where that would pass a box, smooth waypoints on the runs `routeSessionMap`
 *   found. See the section at the end.
 *
 * Not the schematic router (route.ts, D0133): that one works on the 1.27 mm grid with KiCad's
 * connection rules (never touch another net); here the obstacles are a few dozen boxes of any
 * size at any pixel position. Since D0160 wires don't share runs even when they share a port
 * (only the stub at that port).
 *
 * Portable (D0019).
 */
import { MAP_GEOMETRY, type MapLayout, nodeHeight, layoutSessionMap, type MapNode, type SessionMap } from "./session-map.ts";

export interface MapPoint {
  x: number;
  y: number;
}
type Box = { x: number; y: number; w: number; h: number };

export const MAP_ROUTE = {
  /** Clear space kept around every box (px). */
  margin: 10,
  /** Extra cost per px through a box's margin, through a box, and along another wire's run. */
  nearBox: 0.6,
  inBox: 14,
  shared: 2,
  /** Cost of one bend, in px of length. */
  bend: 28,
} as const;

/** Where the ports of a node sit, given its box. */
export function nodePorts(n: MapNode, box: MapPoint & { w: number }): Record<string, MapPoint> {
  const g = MAP_GEOMETRY;
  const top = box.y + g.header + n.lines.length * g.line + g.portRow / 2;
  const out: Record<string, MapPoint> = {};
  n.ports.filter((p) => p.dir === "in").forEach((p, k) => (out[`${n.id}.${p.id}`] = { x: box.x, y: top + k * g.portRow }));
  n.ports.filter((p) => p.dir === "out").forEach((p, k) => (out[`${n.id}.${p.id}`] = { x: box.x + box.w, y: top + k * g.portRow }));
  return out;
}

const overlaps = (a: Box, b: Box, gap: number) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

/**
 * The layout with the person's own positions (by node id; ids that aren't on the map now are
 * ignored). `width`/`height` cover every box; `minX`/`minY` say where that cover starts, since a
 * node can be dragged left of or above the origin.
 */
export function placeSessionMap(map: SessionMap, saved: Record<string, MapPoint> = {}): MapLayout & { minX: number; minY: number } {
  const base = layoutSessionMap(map);
  const g = MAP_GEOMETRY;
  const boxes: MapLayout["boxes"] = {};
  const pinned: Box[] = [];
  for (const n of map.nodes) {
    const p = saved[n.id];
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) pinned.push((boxes[n.id] = { x: p.x, y: p.y, w: g.nodeW, h: nodeHeight(n) }));
  }
  // The others where the columns put them, unless that's on top of something already placed.
  const placed = [...pinned];
  for (const n of map.nodes) {
    if (boxes[n.id]) continue;
    const b = { ...base.boxes[n.id]! };
    if (placed.some((o) => overlaps(b, o, g.rowGap / 2))) {
      const step = 12;
      for (let k = 1; k < 400; k++) {
        const down = { ...b, y: b.y + k * step }, up = { ...b, y: b.y - k * step };
        if (!placed.some((o) => overlaps(down, o, g.rowGap / 2))) { b.y = down.y; break; }
        if (!placed.some((o) => overlaps(up, o, g.rowGap / 2))) { b.y = up.y; break; }
      }
    }
    placed.push((boxes[n.id] = b));
  }
  const ports: MapLayout["ports"] = {};
  for (const n of map.nodes) Object.assign(ports, nodePorts(n, boxes[n.id]!));
  const all = Object.values(boxes);
  const minX = Math.min(0, ...all.map((b) => b.x - g.pad)), minY = Math.min(0, ...all.map((b) => b.y - g.pad));
  const maxX = Math.max(base.width, ...all.map((b) => b.x + b.w + g.pad)), maxY = Math.max(base.height, ...all.map((b) => b.y + b.h + g.pad));
  return { boxes, ports, minX, minY, width: maxX - minX, height: maxY - minY };
}

/** One wire's path: corner points from the source port to the target port, and the bits of it inside boxes. */
export interface MapRoute {
  points: MapPoint[];
  /** Runs inside a box, entering at `a` and leaving at `b` (both on its border). */
  crossings: { node: string; a: MapPoint; b: MapPoint }[];
}

const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];

/** A small binary heap of [cost, state]. */
class Heap {
  private c: number[] = [];
  private s: number[] = [];
  get size() { return this.c.length; }
  push(cost: number, state: number) {
    const c = this.c, s = this.s;
    let i = c.length;
    c.push(cost);
    s.push(state);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (c[p]! <= cost) break;
      c[i] = c[p]!; s[i] = s[p]!;
      i = p;
    }
    c[i] = cost; s[i] = state;
  }
  pop(): number {
    const c = this.c, s = this.s;
    const top = s[0]!;
    const lc = c.pop()!, ls = s.pop()!;
    if (c.length) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i, mc = lc;
        if (l < c.length && c[l]! < mc) { m = l; mc = c[l]!; }
        if (r < c.length && c[r]! < mc) { m = r; mc = c[r]!; }
        if (m === i) break;
        c[i] = c[m]!; s[i] = s[m]!;
        i = m;
      }
      c[i] = lc; s[i] = ls;
    }
    return top;
  }
}

/**
 * Grid lines from the wanted coordinates: `exact` ones (port rows, port stubs) always, `soft` ones
 * (box edges ± margin) unless another line is within 5 px (two wires 1 px apart read as one), and
 * the middle of every channel wider than 14 px, so wires can run down the middle of a gap.
 */
function gridLines(exact: number[], soft: number[]): number[] {
  const r = (x: number) => Math.round(x * 2) / 2;
  const ex = [...new Set(exact.map(r))].sort((a, b) => a - b);
  const all = [...ex];
  for (const v of [...new Set(soft.map(r))].sort((a, b) => a - b)) {
    if (!all.some((w) => Math.abs(w - v) < 5)) all.push(v);
  }
  all.sort((a, b) => a - b);
  const out: number[] = [];
  for (let i = 0; i < all.length; i++) {
    out.push(all[i]!);
    if (i + 1 < all.length && all[i + 1]! - all[i]! > 14) out.push((all[i]! + all[i + 1]!) / 2);
  }
  return out;
}

/** Every wire of the map, routed in order; returns routes by edge id. */
export function routeSessionMap(map: SessionMap, layout: Pick<MapLayout, "boxes" | "ports">): Record<string, MapRoute> {
  const m = MAP_ROUTE.margin;
  const boxes = Object.entries(layout.boxes).map(([id, b]) => ({ id, ...b }));
  const xs0: number[] = [], ys0: number[] = [], px: number[] = [], py: number[] = [];
  for (const b of boxes) {
    xs0.push(b.x - m, b.x + b.w + m);
    ys0.push(b.y - m, b.y + b.h + m);
  }
  // Each port's stub point (a margin out from the box) is where its wire turns.
  for (const [k, p] of Object.entries(layout.ports)) {
    py.push(p.y);
    const [node] = k.split(".");
    const b = layout.boxes[node!];
    px.push(b && p.x <= b.x ? p.x - m : p.x + m);
  }
  const xs = gridLines(px, xs0), ys = gridLines(py, ys0);
  const W = xs.length, H = ys.length;
  const xi = new Map(xs.map((x, i) => [x, i])), yi = new Map(ys.map((y, i) => [y, i]));
  const snap = (v: number) => Math.round(v * 2) / 2;

  // Cost per px of each grid step: right of (i,j) → hc[j*W+i], below (i,j) → vc[j*W+i].
  const penalty = (mx: number, my: number) => {
    let p = 0;
    for (const b of boxes) {
      if (mx > b.x && mx < b.x + b.w && my > b.y && my < b.y + b.h) return MAP_ROUTE.inBox;
      if (mx > b.x - m && mx < b.x + b.w + m && my > b.y - m && my < b.y + b.h + m) p = MAP_ROUTE.nearBox;
    }
    return p;
  };
  const hc = new Float64Array(W * H), vc = new Float64Array(W * H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    if (i + 1 < W) hc[j * W + i] = 1 + penalty((xs[i]! + xs[i + 1]!) / 2, ys[j]!);
    if (j + 1 < H) vc[j * W + i] = 1 + penalty(xs[i]!, (ys[j]! + ys[j + 1]!) / 2);
  }
  // Runs taken by earlier wires, with the ports they serve: another wire may share them only if it shares a port.
  const usedH = new Map<number, Set<string>>(), usedV = new Map<number, Set<string>>();

  const routes: Record<string, MapRoute> = {};
  for (const e of map.edges) {
    const fromKey = `${e.from.node}.${e.from.port}`, toKey = `${e.to.node}.${e.to.port}`;
    const a = layout.ports[fromKey], z = layout.ports[toKey];
    if (!a || !z) continue;
    const si = xi.get(snap(a.x + m)), sj = yi.get(snap(a.y)), ti = xi.get(snap(z.x - m)), tj = yi.get(snap(z.y));
    let path: MapPoint[] | undefined;
    if (si !== undefined && sj !== undefined && ti !== undefined && tj !== undefined) {
      // Curves (D0160) never share a run, not even wires to the same port: only the stubs at a port they share.
      const mine = (s: Set<string> | undefined, atStub: boolean) => !s || ((s.has(fromKey) || s.has(toKey)) && atStub);
      const N = W * H;
      const best = new Float64Array(N * 4).fill(Infinity);
      const prev = new Int32Array(N * 4).fill(-1);
      const heap = new Heap();
      const h = (i: number, j: number) => Math.abs(xs[i]! - xs[ti]!) + Math.abs(ys[j]! - ys[tj]!);
      const start = (sj * W + si) * 4; // leaving to the right
      best[start] = 0;
      heap.push(h(si, sj), start);
      let found = -1;
      while (heap.size) {
        const s = heap.pop();
        const cell = s >> 2, d = s & 3, i = cell % W, j = (cell - i) / W;
        const g0 = best[s]!;
        if (g0 > best[s]!) continue;
        if (cell === tj * W + ti && d === 0) { found = s; break; }
        for (let nd = 0; nd < 4; nd++) {
          if (nd === ((d + 2) & 3)) continue;
          const ni = i + DX[nd]!, nj = j + DY[nd]!;
          if (ni < 0 || nj < 0 || ni >= W || nj >= H) continue;
          let cost: number, len: number, used: Set<string> | undefined;
          if (nd === 0) { len = xs[ni]! - xs[i]!; cost = hc[j * W + i]!; used = usedH.get(j * W + i); }
          else if (nd === 2) { len = xs[i]! - xs[ni]!; cost = hc[j * W + ni]!; used = usedH.get(j * W + ni); }
          else if (nd === 1) { len = ys[nj]! - ys[j]!; cost = vc[j * W + i]!; used = usedV.get(j * W + i); }
          else { len = ys[j]! - ys[nj]!; cost = vc[nj * W + i]!; used = usedV.get(nj * W + i); }
          const atStub = (i === si && j === sj) || (ni === ti && nj === tj);
          if (!mine(used, atStub)) cost += MAP_ROUTE.shared;
          let g1 = g0 + len * cost + (nd !== d ? MAP_ROUTE.bend : 0);
          const ns = (nj * W + ni) * 4 + nd;
          // At the target, a wire not heading right still has to bend into the port.
          if (ni === ti && nj === tj && nd !== 0) g1 += MAP_ROUTE.bend;
          if (g1 < best[ns]!) {
            best[ns] = g1;
            prev[ns] = s;
            heap.push(g1 + h(ni, nj), ns);
          }
        }
      }
      if (found < 0) {
        // Arrived only heading up/down/left: take the cheapest of those.
        let bc = Infinity;
        for (let d = 0; d < 4; d++) { const s = (tj * W + ti) * 4 + d; if (best[s]! < bc) { bc = best[s]!; found = s; } }
      }
      if (found >= 0 && best[found]! < Infinity) {
        const cells: number[] = [];
        for (let s = found; s >= 0; s = prev[s]!) cells.push(s >> 2);
        cells.reverse();
        for (let k = 1; k < cells.length; k++) {
          const p = cells[k - 1]!, q = cells[k]!;
          const pi = p % W, pj = (p - pi) / W, qi = q % W, qj = (q - qi) / W;
          const [map2, at] = pj === qj ? [usedH, pj * W + Math.min(pi, qi)] : [usedV, Math.min(pj, qj) * W + pi];
          if (!map2.has(at)) map2.set(at, new Set());
          map2.get(at)!.add(fromKey).add(toKey);
        }
        path = [a, ...cells.map((c) => ({ x: xs[c % W]!, y: ys[Math.floor(c / W)]! })), z];
      }
    }
    path ??= [a, { x: a.x + m, y: a.y }, { x: z.x - m, y: z.y }, z];
    const points = simplifyRoute(path);
    routes[e.id] = { points, crossings: crossings(points, boxes) };
  }
  return routes;
}

/** Drop repeated points and points in the middle of a straight run. */
export function simplifyRoute(pts: MapPoint[]): MapPoint[] {
  const out: MapPoint[] = [];
  for (const p of pts) {
    const l = out[out.length - 1];
    if (l && l.x === p.x && l.y === p.y) continue;
    const k = out[out.length - 2];
    if (k && l && ((k.x === l.x && l.x === p.x) || (k.y === l.y && l.y === p.y))) out[out.length - 1] = p;
    else out.push(p);
  }
  return out;
}

/** The parts of a path inside boxes (a wire touching a box's edge at its own port doesn't count). */
export function crossings(points: MapPoint[], boxes: ({ id: string } & Box)[]): MapRoute["crossings"] {
  const out: MapRoute["crossings"] = [];
  for (const b of boxes) {
    for (let k = 1; k < points.length; k++) {
      const p = points[k - 1]!, q = points[k]!;
      // Clip the segment to the box's inside (Liang–Barsky on an axis-aligned segment).
      let t0 = 0, t1 = 1;
      const dx = q.x - p.x, dy = q.y - p.y;
      const clip = (den: number, num: number) => {
        if (den === 0) return num > 0;
        const t = num / den;
        if (den < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
        else { if (t < t0) return false; if (t < t1) t1 = t; }
        return true;
      };
      const inside = clip(-dx, p.x - b.x) && clip(dx, b.x + b.w - p.x) && clip(-dy, p.y - b.y) && clip(dy, b.y + b.h - p.y);
      if (!inside || t1 - t0 <= 1e-9) continue;
      const a = { x: p.x + dx * t0, y: p.y + dy * t0 }, z = { x: p.x + dx * t1, y: p.y + dy * t1 };
      // Strictly inside: a run along the border or a point on it is no crossing.
      const mx = (a.x + z.x) / 2, my = (a.y + z.y) / 2;
      if (!(mx > b.x && mx < b.x + b.w && my > b.y && my < b.y + b.h)) continue;
      // Rounding at a border (a curve's samples reach its own port a hair off) is no crossing.
      if (Math.min(mx - b.x, b.x + b.w - mx, my - b.y, b.y + b.h - my) < 0.01) continue;
      const last = out[out.length - 1];
      if (last && last.node === b.id && last.b.x === a.x && last.b.y === a.y) last.b = z;
      else out.push({ node: b.id, a, b: z });
    }
  }
  return out;
}

/** An SVG path through the corner points with rounded corners. */
export function roundedPath(pts: MapPoint[], r = 7): string {
  if (pts.length < 2) return "";
  let d = `M ${pts[0]!.x} ${pts[0]!.y}`;
  for (let k = 1; k < pts.length - 1; k++) {
    const p = pts[k - 1]!, c = pts[k]!, n = pts[k + 1]!;
    const l1 = Math.hypot(c.x - p.x, c.y - p.y), l2 = Math.hypot(n.x - c.x, n.y - c.y);
    const rr = Math.min(r, l1 / 2, l2 / 2);
    const ax = c.x - ((c.x - p.x) / l1) * rr, ay = c.y - ((c.y - p.y) / l1) * rr;
    const bx = c.x + ((n.x - c.x) / l2) * rr, by = c.y + ((n.y - c.y) / l2) * rr;
    d += ` L ${ax} ${ay} Q ${c.x} ${c.y} ${bx} ${by}`;
  }
  const z = pts[pts.length - 1]!;
  return `${d} L ${z.x} ${z.y}`;
}

/** The point halfway along a path (for a label). */
export function pathMiddle(pts: MapPoint[]): MapPoint {
  let total = 0;
  for (let k = 1; k < pts.length; k++) total += Math.hypot(pts[k]!.x - pts[k - 1]!.x, pts[k]!.y - pts[k - 1]!.y);
  let left = total / 2;
  for (let k = 1; k < pts.length; k++) {
    const p = pts[k - 1]!, q = pts[k]!, l = Math.hypot(q.x - p.x, q.y - p.y);
    if (l >= left && l > 0) return { x: p.x + ((q.x - p.x) * left) / l, y: p.y + ((q.y - p.y) * left) / l };
    left -= l;
  }
  return pts[0] ?? { x: 0, y: 0 };
}

// ─────────────────────────────────────────────────────────────────────────────
// Curved wires (D0160, supersedes D0150's squared wires; dragging stays).
//
// Each wire is drawn ComfyUI style: a cubic that leaves its port horizontally and arrives
// horizontally, control points half the horizontal distance out (at least 40 px), so wires cross
// at angles instead of sharing runs. When that curve would pass under a box, the wire goes
// through the channels the A* router above found instead: for each run of the route that passes
// between boxes (a "lane"), one or two waypoints on it, joined by the same kind of horizontal-
// tangent curves, so the wire stays smooth and keeps round the boxes. Several wires on the same
// lane are spread across its gap. Several wires at one port fork at the port itself: each leaves
// (or arrives) already angled toward its own side, the upper one up, the lower one down (Ben,
// 2026-11-21: "why don't you fork out from the white dot output port of the boxes, just like how
// they fork in at the white dot input ports?").
// ─────────────────────────────────────────────────────────────────────────────

export const MAP_CURVE = {
  /** Least control-point reach (px) at a port. */
  reach: 40,
  /** Clearance from other boxes a curve must keep (px). */
  clear: 4,
  /** Fork at a port: least angle between neighbouring wires, and the most any one leaves at. */
  forkGap: (24 * Math.PI) / 180,
  forkMax: (50 * Math.PI) / 180,
  /** Distance between wires that share a lane (px). */
  laneGap: 8,
  /** Samples per cubic piece. */
  samples: 24,
} as const;

/** Distance from a point to a polyline. */
function distToPolyline(p: MapPoint, pts: MapPoint[]): number {
  let best = Infinity;
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1]!, b = pts[k]!;
    const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy;
    const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
    best = Math.min(best, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
  }
  return best;
}

/** One cubic piece: start, two controls, end. */
export type MapCubic = [MapPoint, MapPoint, MapPoint, MapPoint];

/** One wire drawn as a curve. */
export interface MapWire {
  /** Where the curve goes through: the two ports and any waypoints between. */
  anchors: MapPoint[];
  cubics: MapCubic[];
  /** The SVG path. */
  d: string;
  /** Points along the curve (for hit tests, the middle, checks). */
  samples: MapPoint[];
  /** Angle the wire leaves its port at and arrives at (radians, 0 = heading right, positive = downward). */
  leave: number;
  arrive: number;
  /** Bits still inside a box (only when there's no way round, e.g. a box dragged onto a port). */
  crossings: MapRoute["crossings"];
}

const reachOf = (dx: number, port: boolean) =>
  dx > 0 ? (port ? Math.max(MAP_CURVE.reach, dx / 2) : Math.max(dx / 2, Math.min(MAP_CURVE.reach, dx * 0.9))) : Math.max(MAP_CURVE.reach, -dx / 2);

/**
 * The cubics through the anchors, horizontal at each waypoint; `leave`/`arrive` tilt the two ends.
 * `shift[k]` moves where piece k turns: 0 turns halfway across, +0.4 late, −0.4 early (so curves
 * crossing the same channel don't all turn down its middle together).
 */
function cubicsThrough(anchors: MapPoint[], leave: number, arrive: number, shift: number[] = []): MapCubic[] {
  const out: MapCubic[] = [];
  const n = anchors.length - 1;
  for (let k = 0; k < n; k++) {
    const p = anchors[k]!, q = anchors[k + 1]!;
    const dx = q.x - p.x, dy = q.y - p.y;
    const c = reachOf(dx, n === 1);
    const sh = dx > 0 ? (shift[k] ?? 0) : 0;
    const c1 = Math.min(c * (1 + 2 * sh), dx > 0 ? Math.max(c, dx) : c), c2 = Math.min(c * (1 - 2 * sh), dx > 0 ? Math.max(c, dx) : c);
    // A tilt that goes against where the wire is heading is held to a small bump.
    const tilt = (a: number) => {
      const v = c * Math.tan(a);
      return Math.sign(v) !== Math.sign(dy) && dy !== 0 ? Math.sign(v) * Math.min(Math.abs(v), 24) : Math.sign(v) * Math.min(Math.abs(v), Math.max(24, Math.abs(dy)));
    };
    const a0 = k === 0 ? leave : 0, a1 = k === n - 1 ? arrive : 0;
    out.push([p, { x: p.x + c1, y: p.y + (a0 ? tilt(a0) : 0) }, { x: q.x - c2, y: q.y - (a1 ? tilt(a1) : 0) }, q]);
  }
  return out;
}

function sampleCubics(cs: MapCubic[]): MapPoint[] {
  const out: MapPoint[] = [];
  const n = MAP_CURVE.samples;
  cs.forEach(([p, c1, c2, q], k) => {
    for (let i = k ? 1 : 0; i <= n; i++) {
      const t = i / n, u = 1 - t;
      const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
      out.push({ x: a * p.x + b * c1.x + c * c2.x + d * q.x, y: a * p.y + b * c1.y + c * c2.y + d * q.y });
    }
  });
  return out;
}

const r2 = (v: number) => Math.round(v * 100) / 100;
function cubicPath(cs: MapCubic[]): string {
  if (!cs.length) return "";
  let d = `M ${r2(cs[0]![0].x)} ${r2(cs[0]![0].y)}`;
  for (const [, a, b, q] of cs) d += ` C ${r2(a.x)} ${r2(a.y)} ${r2(b.x)} ${r2(b.y)} ${r2(q.x)} ${r2(q.y)}`;
  return d;
}

/** How many samples are under a box: the wire's own two boxes strictly inside, every other one with `clear` px round it. */
function underBoxes(samples: MapPoint[], boxes: ({ id: string } & Box)[], own: string[]): number {
  let hits = 0;
  for (const b of boxes) {
    const g = own.includes(b.id) ? 0 : MAP_CURVE.clear;
    for (const p of samples) if (p.x > b.x - g && p.x < b.x + b.w + g && p.y > b.y - g && p.y < b.y + b.h + g) hits++;
  }
  return hits;
}

/**
 * A lane: a run of the orthogonal route a curve takes straight, from `x0` to `x1` at `y`. The first
 * and last runs start or end at a port, so only their far end (`x1`, `x0`) is a waypoint.
 */
interface Lane { y: number; x0: number; x1: number; kind: "first" | "mid" | "last" }

/**
 * Waypoints from an orthogonal route. Each horizontal run of the route passes boxes; the curve
 * keeps to it only as far as it has to: from where the run clears the box column before it to
 * where it clears the one after (so the bends between runs get the whole channel and are as
 * gentle as the gaps allow). A first or last run that passes no box is no waypoint at all.
 */
function lanesOf(points: MapPoint[], a: MapPoint, z: MapPoint, all: ({ id: string } & Box)[], own: string[]): Lane[] {
  const m = MAP_CURVE.clear + 2;
  const boxes = all.filter((b) => !own.includes(b.id));
  const runs: Lane[] = [];
  for (let k = 0; k + 1 < points.length; k++) {
    const p = points[k]!, q = points[k + 1]!;
    if (p.y === q.y && p.x !== q.x) runs.push({ y: p.y, x0: Math.min(p.x, q.x), x1: Math.max(p.x, q.x), kind: k === 0 ? "first" : k + 2 === points.length ? "last" : "mid" });
  }
  if (runs.length < 2) return [];
  const lanes: Lane[] = [];
  let prev = a;
  runs.forEach((r, i) => {
    const nr = runs[i + 1];
    const next = nr ? { x: nr.x0, y: nr.y } : z;
    const band = (y0: number, y1: number) => [Math.min(y0, y1) - m, Math.max(y0, y1) + m] as const;
    // Left end: right as far as the curve from the previous anchor stays clear (no further than the run).
    let x0 = r.x0;
    if (r.kind !== "first") {
      const [ya, yb] = band(prev.y, r.y);
      x0 = r.x1;
      for (const b of boxes) if (b.y < yb && b.y + b.h > ya && b.x + b.w > prev.x && b.x - m < x0 && b.x - m >= r.x0) x0 = b.x - m;
    }
    // Right end: left as far as the curve to the next anchor stays clear.
    let x1 = r.x1;
    if (r.kind !== "last") {
      const [yc, yd] = band(r.y, next.y);
      x1 = Math.max(x0, r.x0);
      for (const b of boxes) if (b.y < yd && b.y + b.h > yc && b.x < next.x && b.x + b.w + m > x1 && b.x + b.w + m <= r.x1) x1 = b.x + b.w + m;
    }
    if (r.kind === "first" && x1 - a.x < 1) return;
    if (r.kind === "last" && z.x - x0 < 1) return;
    x0 = Math.min(x0, Math.max(x1, r.x0));
    lanes.push({ y: r.y, x0, x1: Math.max(x0, x1), kind: r.kind });
    prev = { x: Math.max(x0, x1), y: r.y };
  });
  return lanes;
}

const lanePoints = (lanes: Lane[]) =>
  lanes.flatMap((l) => (l.kind === "first" ? [{ x: l.x1, y: l.y }] : l.kind === "last" ? [{ x: l.x0, y: l.y }] : l.x1 - l.x0 < 1 ? [{ x: (l.x0 + l.x1) / 2, y: l.y }] : [{ x: l.x0, y: l.y }, { x: l.x1, y: l.y }]));

/**
 * Every wire of the map as a curve (D0160). Uses `routeSessionMap` for the channels round boxes;
 * returns wires by edge id.
 */
export function wireSessionMap(map: SessionMap, layout: Pick<MapLayout, "boxes" | "ports">): Record<string, MapWire> {
  const boxes = Object.entries(layout.boxes).map(([id, b]) => ({ id, ...b }));
  const routes = routeSessionMap(map, layout);
  type Plan = { id: string; from: string; to: string; own: string[]; a: MapPoint; z: MapPoint; lanes: Lane[] };
  const plans: Plan[] = [];
  for (const e of map.edges) {
    const from = `${e.from.node}.${e.from.port}`, to = `${e.to.node}.${e.to.port}`;
    const a = layout.ports[from], z = layout.ports[to];
    if (!a || !z) continue;
    const own = [e.from.node, e.to.node];
    // The plain curve, if it keeps clear of every box.
    let lanes: Lane[] = [];
    if (underBoxes(sampleCubics(cubicsThrough([a, z], 0, 0)), boxes, own) > 0) {
      const r = routes[e.id];
      if (r) {
        lanes = lanesOf(r.points, a, z, boxes, own);
        // One waypoint per lane when that's enough, else two.
        const one = lanes.map((l) => (l.kind === "mid" ? { ...l, x0: (l.x0 + l.x1) / 2, x1: (l.x0 + l.x1) / 2 } : l));
        if (lanes.length && underBoxes(sampleCubics(cubicsThrough([a, ...lanePoints(one), z], 0, 0)), boxes, own) === 0) lanes = one;
      }
    }
    plans.push({ id: e.id, from, to, own, a, z, lanes });
  }

  // Wires that share a lane (same run, overlapping) are spread across its gap, in the order they come from.
  const groups: { y: number; x0: number; x1: number; items: { p: Plan; l: Lane; key: number }[] }[] = [];
  for (const p of plans) {
    p.lanes.forEach((l, i) => {
      const before = i ? { y: p.lanes[i - 1]!.y } : p.a, after = p.lanes[i + 1] ?? p.z;
      const item = { p, l, key: before.y + after.y };
      const g = groups.find((g) => g.y === l.y && g.x0 <= l.x1 + 1 && l.x0 <= g.x1 + 1);
      if (g) { g.items.push(item); g.x0 = Math.min(g.x0, l.x0); g.x1 = Math.max(g.x1, l.x1); }
      else groups.push({ y: l.y, x0: l.x0, x1: l.x1, items: [item] });
    });
  }
  for (const g of groups) {
    if (g.items.length < 2) continue;
    // The free band at this lane: between the nearest boxes above and below over its stretch.
    let top = -Infinity, bottom = Infinity;
    for (const b of boxes) {
      if (b.x >= g.x1 || b.x + b.w <= g.x0) continue;
      if (b.y + b.h <= g.y) top = Math.max(top, b.y + b.h);
      if (b.y >= g.y) bottom = Math.min(bottom, b.y);
    }
    const room = Math.min(g.y - top, bottom - g.y) - MAP_CURVE.clear - 1;
    const step = Math.min(MAP_CURVE.laneGap, (2 * Math.max(0, room)) / (g.items.length - 1));
    g.items.sort((u, v) => u.key - v.key);
    g.items.forEach((it, k) => (it.l.y = g.y + (k - (g.items.length - 1) / 2) * step));
  }

  // Forks: where several wires share a port, each leaves (arrives) at its own angle, spread by where it goes.
  const firstAfter = (p: Plan) => lanePoints(p.lanes)[0] ?? p.z;
  const lastBefore = (p: Plan) => lanePoints(p.lanes).at(-1) ?? p.a;
  const angles = new Map<string, { leave: number; arrive: number }>(plans.map((p) => [p.id, { leave: 0, arrive: 0 }]));
  const fork = (key: (p: Plan) => string, natural: (p: Plan) => number, set: (id: string, a: number) => void) => {
    const at = new Map<string, Plan[]>();
    for (const p of plans) at.set(key(p), [...(at.get(key(p)) ?? []), p]);
    for (const ps of at.values()) {
      if (ps.length < 2) continue;
      const nat = ps.map((p) => ({ p, a: 0.6 * natural(p) })).sort((u, v) => u.a - v.a);
      const gap = Math.min(MAP_CURVE.forkGap, (2 * MAP_CURVE.forkMax) / (nat.length - 1));
      // Already apart by where they go: keep that. Else a fan, centred halfway between level and where they go on average.
      const apart = nat.every((x, k) => !k || x.a - nat[k - 1]!.a >= gap);
      const mid = nat.reduce((s, x) => s + x.a, 0) / nat.length / 2;
      nat.forEach((x, k) => {
        const a = apart ? x.a : mid + (k - (nat.length - 1) / 2) * gap;
        set(x.p.id, Math.max(-MAP_CURVE.forkMax, Math.min(MAP_CURVE.forkMax, a)));
      });
    }
  };
  fork((p) => p.from, (p) => { const q = firstAfter(p); return Math.atan2(q.y - p.a.y, Math.max(1, q.x - p.a.x)); }, (id, a) => (angles.get(id)!.leave = a));
  fork((p) => p.to, (p) => { const q = lastBefore(p); return Math.atan2(p.z.y - q.y, Math.max(1, p.z.x - q.x)); }, (id, a) => (angles.get(id)!.arrive = a));

  // Where each piece turns: pieces that climb or drop across the same channel turn at different
  // places, longest drop first, so no two run down the channel together (Ben, 2026-11-21: "blue and
  // yellow travel vertically on same path for a segment").
  const anchorsOf = new Map(plans.map((p) => [p.id, [p.a, ...lanePoints(p.lanes), p.z]]));
  const shifts = new Map<string, number[]>(plans.map((p) => [p.id, []]));
  type Piece = { id: string; k: number; x0: number; x1: number; y0: number; y1: number };
  const pieces: Piece[] = [], fixed: Piece[] = [];
  for (const p of plans) {
    const an = anchorsOf.get(p.id)!;
    for (let k = 0; k + 1 < an.length; k++) {
      const u = an[k]!, v = an[k + 1]!;
      const dx = v.x - u.x, dy = Math.abs(v.y - u.y);
      const pc = { id: p.id, k, x0: Math.min(u.x, v.x), x1: Math.max(u.x, v.x), y0: Math.min(u.y, v.y) - 4, y1: Math.max(u.y, v.y) + 4 };
      if (dx > 0 && dx <= 240 && dy >= 8) pieces.push(pc);
      else fixed.push(pc);
    }
  }
  pieces.sort((u, v) => v.y1 - v.y0 - (u.y1 - u.y0));
  const SLOTS = [0, -0.12, 0.12, -0.24, 0.24, -0.36, 0.36, -0.06, 0.06, -0.18, 0.18, -0.3, 0.3];
  const byId = new Map(plans.map((p) => [p.id, p]));
  const pieceSamples = (pc: Piece, sh: number) => {
    const p = byId.get(pc.id)!, an = anchorsOf.get(pc.id)!, { leave, arrive } = angles.get(pc.id)!;
    const shift = [...shifts.get(pc.id)!];
    shift[pc.k] = sh;
    return sampleCubics([cubicsThrough(an, leave, arrive, shift)[pc.k]!]).filter((q) => q.x !== p.a.x || q.y !== p.a.y);
  };
  // Greedy first (longest drop first, each the slot nearest the middle that keeps clear of those
  // placed), then a few rounds where each piece moves to its best slot given all the others.
  const placed = new Map<Piece, MapPoint[]>();
  const boxCache = new WeakMap<MapPoint[], { x0: number; x1: number; y0: number; y1: number }>();
  const box3 = (pts: MapPoint[]) => {
    let b = boxCache.get(pts);
    if (!b) {
      b = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
      for (const p of pts) { b.x0 = Math.min(b.x0, p.x - 3); b.x1 = Math.max(b.x1, p.x + 3); b.y0 = Math.min(b.y0, p.y - 3); b.y1 = Math.max(b.y1, p.y + 3); }
      boxCache.set(pts, b);
    }
    return b;
  };
  const nearCount = (pc: Piece, smp: MapPoint[]) => {
    let near = 0;
    for (const [o, os] of placed) {
      if (o === pc || o.id === pc.id || !(o.y0 < pc.y1 && pc.y0 < o.y1 && o.x0 < pc.x1 && pc.x0 < o.x1)) continue;
      const ends = [os[0]!, os.at(-1)!, smp[0]!, smp.at(-1)!];
      const bx = box3(os);
      for (const q of smp) {
        if (q.x < bx.x0 || q.x > bx.x1 || q.y < bx.y0 || q.y > bx.y1) continue;
        if (ends.some((e) => Math.hypot(q.x - e.x, q.y - e.y) < 24)) continue;
        if (distToPolyline(q, os) < 3) near++;
      }
    }
    return near;
  };
  const pick = (pc: Piece) => {
    let best = shifts.get(pc.id)![pc.k] ?? 0, bestS = pieceSamples(pc, best), bestNear = nearCount(pc, bestS);
    for (const sh of SLOTS) {
      if (bestNear === 0) break;
      const smp = pieceSamples(pc, sh), near = nearCount(pc, smp);
      if (near < bestNear) { best = sh; bestNear = near; bestS = smp; }
    }
    shifts.get(pc.id)![pc.k] = best;
    placed.set(pc, bestS);
    return bestNear;
  };
  // Pieces that don't move (flat ones, long ones) are in the way all the same.
  for (const pc of fixed) placed.set(pc, pieceSamples(pc, 0));
  for (const pc of pieces) pick(pc);
  for (let round = 0; round < 3; round++) {
    let total = 0;
    for (const pc of pieces) total += pick(pc);
    if (total === 0) break;
  }

  const out: Record<string, MapWire> = {};
  for (const p of plans) {
    const anchors = anchorsOf.get(p.id)!;
    let shift = shifts.get(p.id)!;
    let { leave, arrive } = angles.get(p.id)!;
    let cubics = cubicsThrough(anchors, leave, arrive, shift);
    let samples = sampleCubics(cubics);
    // A fork angle or turn that would take the wire into a box is eased off.
    for (const f of [0.5, 0]) {
      if (underBoxes(samples, boxes, p.own) === 0) break;
      const sh2 = shift.map((v) => v * f);
      const c2 = cubicsThrough(anchors, leave * f, arrive * f, sh2), s2 = sampleCubics(c2);
      if (underBoxes(s2, boxes, p.own) < underBoxes(samples, boxes, p.own)) { cubics = c2; samples = s2; leave *= f; arrive *= f; shift = sh2; }
    }
    out[p.id] = { anchors, cubics, d: cubicPath(cubics), samples, leave, arrive, crossings: crossings(samples, boxes) };
  }
  return out;
}
