/**
 * The plated holes of a net (D0535), for its resistance: the copper on a hole's wall is a sheet of its own, rolled up.
 *
 * Each hole's outline has fixed corners, the same on every layer. On a layer where the net's copper meets the hole, the
 * triangles there and the wall share those corners and the edges between them, so both of resistance.ts's answers hold
 * for the wall as for the rest: the one with voltages in the corners is too low, the one with currents through the
 * edges too high. Between two layers the wall is cut into triangles once for each size and boiled down to what lies
 * between its two rims. Portable (D0019).
 */
import type { DrcItem } from "../drc.ts";
import { type Feature, featureDistance, featurePolys, pointInPolys, type Polys, type Pt } from "../poly.ts";
import { Net, UNSETTLED } from "./network.ts";
import { type BoardStack, COPPER_SIGMA, PLATING_NM } from "./stack.ts";

export interface Hole {
  /** The wall's outside. */
  feature: Feature;
  polys: Polys;
  /** Corner "x,y" → which. */
  corner: ReadonlyMap<string, number>;
  /** Each edge's share of the wall, nm along it. */
  widths: number[];
  /** The layers it passes, top first, and which steps from one to the next have a wall (two blind vias on one spot may leave a gap). */
  layers: string[];
  wall: boolean[];
  /** The pads and vias it belongs to. */
  nodes: Set<string>;
}

const same = (a: Pt, b: Pt) => a.x === b.x && a.y === b.y;
export const middle = (f: Feature): Pt => {
  const [a, b] = f.segs![0]!;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
};

/** The outline: a round hole's has the circle's area, so that a sheet gives it its current as it does the circle, but for the second order. */
function outline(f: Feature, corners: number): Polys {
  const [a, b] = f.segs![0]!;
  if (!same(a, b)) return featurePolys(f, f.r * 2 * (Math.PI / corners / 2) ** 2);
  const r = f.r * Math.sqrt((2 * Math.PI) / (corners * Math.sin((2 * Math.PI) / corners)));
  return [Array.from({ length: corners }, (_, i) => ({ x: Math.round(a.x + r * Math.cos((2 * Math.PI * i) / corners)), y: Math.round(a.y + r * Math.sin((2 * Math.PI * i) / corners)) }))];
}

/** The net's holes; those drilled twice on one spot, or inside another, are one. */
export function netHoles(all: readonly DrcItem[], items: readonly DrcItem[], stack: BoardStack, corners: number): Hole[] | { why: string } {
  const order = new Map(stack.copper.map((l, i) => [l.id, i])), drilled = new Map(all.filter((i) => i.kind === "hole" && i.plated).map((i) => [i.node, i.feature]));
  const by = new Map<string, { f: Feature; at: Set<number> }>();
  for (const i of items) {
    if (i.kind !== "via" && i.kind !== "pad") continue;
    let f = drilled.get(i.node);
    if (!f && i.kind === "via" && i.feature.segs?.length) f = { segs: [i.feature.segs[0]!], r: (i.drill?.w ?? 0) / 2 };
    if (!f?.segs?.length) continue;
    (by.get(i.node) ?? by.set(i.node, { f, at: new Set() }).get(i.node)!).at.add(order.get(i.layer)!);
  }
  const holes: { f: Feature; at: number[]; steps: Set<number>; nodes: Set<string> }[] = [];
  const list = [...by].map(([node, { f, at }]) => ({ node, f, at: [...at].sort((p, q) => p - q) })).sort((p, q) => q.f.r - p.f.r || q.at.length - p.at.length);
  for (const { node, f, at } of list) {
    // A pad's hole goes through the board, a via's from its first layer to its last.
    const first = at[0]!, last = at.at(-1)!, [a, b] = f.segs![0]!;
    let mine: (typeof holes)[number] | undefined;
    for (const h of holes) {
      const [p, q] = h.f.segs![0]!, d = featureDistance(h.f, f, 2 * PLATING_NM).d;
      if (d >= 2 * PLATING_NM || h.at.at(-1)! < first || last < h.at[0]!) continue;
      const inside = same(p, q) && same(a, b) && Math.hypot(a.x - p.x, a.y - p.y) + f.r <= h.f.r + 1;
      if (inside && h.f.r - f.r <= 1) mine = h;
      else if (inside && h.at[0]! <= first && h.at.at(-1)! >= last) mine = h; // drilled away by the larger one
      else if (same(p, a) && same(q, b) && h.f.r === f.r) mine = h;
      else return { why: "two of its holes run into one another, so its resistance can't be told" };
    }
    if (!mine) holes.push((mine = { f, at: [], steps: new Set(), nodes: new Set() }));
    mine.nodes.add(node);
    mine.at = [...new Set([...mine.at, ...at])].sort((p, q) => p - q);
    for (let k = first; k < last; k++) mine.steps.add(k);
  }
  return holes.map(({ f, at, steps, nodes }): Hole => {
    const feature = { segs: [f.segs![0]!], r: f.r + PLATING_NM }, polys = outline(feature, corners), ring = polys[0]!;
    const [a, b] = f.segs![0]!, round = 2 * Math.hypot(b.x - a.x, b.y - a.y) + Math.PI * (2 * f.r + PLATING_NM);
    const len = ring.map((p, i) => Math.hypot(ring[(i + 1) % ring.length]!.x - p.x, ring[(i + 1) % ring.length]!.y - p.y)), sum = len.reduce((s, v) => s + v, 0);
    return {
      feature, polys, corner: new Map(ring.map((p, i) => [`${p.x},${p.y}`, i])), widths: len.map((l) => (l / sum) * round),
      layers: at.map((k) => stack.copper[k]!.id), wall: at.slice(1).map((k, i) => Array.from({ length: k - at[i]! }, (_, j) => at[i]! + j).every((j) => steps.has(j))), nodes,
    };
  });
}

/** Whether a hole's outline lies inside these shapes, outside them, or partly. */
export function inShapes(h: Hole, shapes: readonly Polys[]): "in" | "out" | "part" {
  const at = h.polys[0]!.map((p) => shapes.some((s) => pointInPolys(s, p)));
  return at.every(Boolean) ? "in" : at.some(Boolean) ? "part" : "out";
}

/** Siemens between the wall's upper rim (0 … n−1) and lower rim (n … 2n−1), each way. */
export interface Wall { low: [number, number, number][]; high: [number, number, number][]; /** With one voltage all around each rim. */ bar: number }

/** The wall between two layers `height` nm apart, cut into triangles: their two answers between its rims' corners, and its rims' edges. */
export function wallBetween(widths: readonly number[], height: number): Wall {
  const n = widths.length, s = COPPER_SIGMA * PLATING_NM * 1e-9;
  // Rows thin at the rims, where the current still has to spread, thicker between.
  const half: number[] = [], start = Math.min(...widths) / 2;
  for (let left = height / 2, d = start; left > 0; d *= 1.5) {
    const row = left < 1.6 * d ? left : d;
    half.push(row);
    left -= row;
  }
  const rows = [...half, ...[...half].reverse()], m = rows.length;
  const low = new Net(n * (m + 1)), high = new Net(n * (m + 1) + 2 * n * m), i1 = (i: number) => (i + 1) % n;
  rows.forEach((dz, k) => widths.forEach((dx, i) => {
    const c = (r: number, j: number) => r * n + j, up = (s * dx) / dz, along = (s * dz) / dx;
    low.join(c(k, i), c(k, i1(i)), along / 2);
    low.join(c(k + 1, i), c(k + 1, i1(i)), along / 2);
    low.join(c(k, i), c(k + 1, i), up / 2);
    low.join(c(k, i1(i)), c(k + 1, i1(i)), up / 2);
    // Edges: rows of n across, then for each cell its left side and its diagonal.
    const side = (j: number) => n * (m + 1) + 2 * (k * n + j), slant = side(i) + 1;
    high.join(c(k, i), slant, 2 * up);
    high.join(slant, c(k + 1, i), 2 * up);
    high.join(side(i), slant, 2 * along);
    high.join(slant, side(i1(i)), 2 * along);
  }));
  const rims = Array.from({ length: 2 * n }, (_, i) => (i < n ? i : n * (m - 1) + i));
  low.done(rims);
  high.done(rims);
  return { low: low.among(rims), high: high.among(rims), bar: (s * widths.reduce((a, b) => a + b, 0)) / height };
}

/**
 * What a hole's walls lose beyond what they lose with one voltage around each rim, for the currents that go into them:
 * a rim of `n` places each, or of one where it is a pad's. `x`ᵀ · this · `y` for two sets of currents, each adding up to nothing.
 */
export function wallLoss(steps: readonly Wall[], sizes: readonly number[]): Float64Array[] {
  const from: number[] = [];
  let m = 0;
  for (const s of sizes) from.push(m), (m += s);
  const full = Array.from({ length: m }, () => new Float64Array(m)), one = Array.from({ length: sizes.length }, () => new Float64Array(sizes.length));
  const join = (a: Float64Array[], i: number, j: number, g: number) => { if (i !== j) (a[i]![i]! += g), (a[j]![j]! += g), (a[i]![j]! -= g), (a[j]![i]! -= g); };
  steps.forEach((w, k) => {
    const n = w.low.length ? Math.max(...w.low.map(([, j]) => j)) / 2 + 0.5 : 0;
    const at = (i: number) => (i < n ? from[k]! + (sizes[k] === 1 ? 0 : i) : from[k + 1]! + (sizes[k + 1] === 1 ? 0 : i - n));
    for (const [i, j, g] of w.high) join(full, at(i), at(j), g);
    join(one, k, k + 1, w.bar);
  });
  const a = inverse(full), b = inverse(one), rim = sizes.flatMap((s, k) => Array.from({ length: s }, () => k));
  return a.map((row, i) => row.map((v, j) => v - b[rim[i]!]![rim[j]!]!));
}
/** With the last point at zero volts. */
function inverse(a: Float64Array[]): Float64Array[] {
  const n = a.length - 1, w = a.slice(0, n).map((r, i) => Float64Array.from({ length: 2 * n }, (_, j) => (j < n ? r[j]! : j - n === i ? 1 : 0)));
  for (let k = 0; k < n; k++) {
    const p = w[k]![k]!;
    if (!(p > 0)) throw UNSETTLED;
    for (let j = k; j < 2 * n; j++) w[k]![j]! /= p;
    for (let i = 0; i < n; i++) if (i !== k) {
      const f = w[i]![k]!;
      if (f) for (let j = k; j < 2 * n; j++) w[i]![j]! -= f * w[k]![j]!;
    }
  }
  return Array.from({ length: n + 1 }, (_, i) => Float64Array.from({ length: n + 1 }, (_, j) => (i < n && j < n ? w[i]![n + j]! : 0)));
}
