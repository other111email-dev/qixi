/**
 * Can a wire really go where a shape says one goes (`Connect.points`, batch 47 item 1b)? For every hole, socket and plug
 * contact: the point is on the part's surface, and a jumper's plug standing there along `out` doesn't go through the part.
 * For a leg (its `out` points down, into a board): there is a leg there that reaches below the part. Portable: triangles in.
 */
import type { Connect } from "./live-run.ts";

type V = readonly [number, number, number];
/** The jumper's plug that has to fit (mm): half as wide as drawn less a hair, and as long as drawn. */
const HALF = 0.95, LONG = 6;
/** How far a point may be off the surface, and how far off its line a leg's surface may be (mm). */
const OFF = 0.35, LEG = 0.9;

/** `triangles`: nine numbers each, in the shape's own mm. What is wrong, in words; none: every point is good. */
export function wrongPoints(connect: Connect, triangles: ArrayLike<number>): string[] {
  const out: string[] = [];
  for (const [name, { at, out: way }] of Object.entries(connect.points)) {
    const n = unit(way), [u, v] = sides(n);
    const corner = (a: number, b: number, along: number): V => [0, 1, 2].map((i) => at[i]! + u[i]! * a + v[i]! * b + n[i]! * along) as unknown as V;
    const rays = [-HALF, 0, HALF].flatMap((a) => [-HALF, 0, HALF].map((b) => [a, b] as const));
    if (n[2] < -0.5) {
      // A leg: something of the part near the point's line, from there to 2 mm further.
      if (!reaches(triangles, at, n, 2)) out.push(`${name}: no leg there reaches into a hole`);
      continue;
    }
    if (rays.some(([a, b]) => first(triangles, corner(a, b, OFF), n) < LONG - OFF)) { out.push(`${name}: a jumper pushed in there goes through the part`); continue; }
    // From outside inwards: the part's surface is at the point, round the opening if not in its middle.
    const back = n.map((x) => -x) as unknown as V;
    if (!rays.some(([a, b]) => Math.abs(first(triangles, corner(a, b, LONG), back) - LONG) < OFF)) out.push(`${name}: it isn't on the part's surface`);
  }
  return out;
}

const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const less = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const unit = (a: V): V => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const sides = (n: V): [V, V] => { const u = unit(cross(n, Math.abs(n[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1])); return [u, cross(n, u)]; };
const corners = (t: ArrayLike<number>, i: number): [V, V, V] => [0, 3, 6].map((k) => [t[i + k]!, t[i + k + 1]!, t[i + k + 2]!]) as unknown as [V, V, V];

/** How far along a ray the first triangle is (Möller and Trumbore's test, either side counts); Infinity: none. */
function first(t: ArrayLike<number>, from: V, way: V): number {
  let best = Infinity;
  for (let i = 0; i + 8 < t.length; i += 9) {
    const [a, b, c] = corners(t, i), e1 = less(b, a), e2 = less(c, a), p = cross(way, e2), det = dot(e1, p);
    if (Math.abs(det) < 1e-12) continue;
    const s = less(from, a), x = dot(s, p) / det, q = cross(s, e1), y = dot(way, q) / det, d = dot(e2, q) / det;
    if (x >= -1e-9 && y >= -1e-9 && x + y <= 1 + 1e-9 && d > 0 && d < best) best = d;
  }
  return best;
}
/** Does the part, near this line, go on for `far` past the point? */
function reaches(t: ArrayLike<number>, at: V, way: V, far: number): boolean {
  for (let i = 0; i + 2 < t.length; i += 3) {
    const d = less([t[i]!, t[i + 1]!, t[i + 2]!], at), along = dot(d, way);
    if (along >= far && Math.hypot(d[0] - along * way[0], d[1] - along * way[1], d[2] - along * way[2]) < LEG) return true;
  }
  return false;
}
