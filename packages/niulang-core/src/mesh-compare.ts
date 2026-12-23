/**
 * How far two surfaces are from each other, over all of both (Niulang 0248): points spread over the triangles of one, each to
 * the nearest triangle of the other, then the other way round. One way alone misses what only the other has: a hole that was
 * left out is on the first but everything on the second is still near it. Portable.
 */
import { MeshBvh } from "./clash.ts";
import type { Vec3 } from "./format.ts";
import { pointTriangle2 } from "./mesh-body.ts";

export interface SurfaceDistance {
  /** The farthest any point tried is from the other surface, mm, and where. */
  max: number;
  at: Vec3;
  /** The root mean square over the surface, mm. */
  rms: number;
  points: number;
}

type Triangles = { position: ArrayLike<number>; index: ArrayLike<number> };

/** How far a point is from the nearest triangle; `most`: past it the answer is `most` (it is far off, how far doesn't matter). */
export function nearest(b: MeshBvh, p: Vec3, most = Infinity): number {
  type N = MeshBvh["root"];
  const gap2 = (n: N) => { let s = 0; for (let k = 0; k < 3; k++) { const d = Math.max(n.box.min[k]! - p[k]!, p[k]! - n.box.max[k]!, 0); s += d * d; } return s; };
  let best = most * most;
  const stack: { n: N; d: number }[] = [{ n: b.root, d: gap2(b.root) }];
  while (stack.length) {
    const { n, d } = stack.pop()!;
    if (d >= best) continue;
    if (n.tris) for (const t of n.tris) best = Math.min(best, pointTriangle2(p, b.tri(t)));
    else {
      const l = { n: n.left!, d: gap2(n.left!) }, r = { n: n.right!, d: gap2(n.right!) };
      if (l.d < r.d) stack.push(r, l); else stack.push(l, r); // the nearer half first
    }
  }
  return Math.sqrt(best);
}

/** From `a`'s surface to `b`: its corners, and points inside each triangle no further apart than `spacing` (at most about `most` in all: past that they lie further apart). */
export function distanceOver(a: Triangles, b: MeshBvh, spacing: number, most = 100_000): SurfaceDistance {
  const nt = a.index.length / 3;
  const at = (i: number): Vec3 => [a.position[3 * i]!, a.position[3 * i + 1]!, a.position[3 * i + 2]!];
  // Rows from the corner opposite the shortest side, each as wide as the triangle is there: a needle gets a line of points, not a square of them.
  const parts = (h: number, t: number) => {
    const c = [0, 1, 2].map((k) => at(a.index[3 * t + k]!)) as [Vec3, Vec3, Vec3], side = (i: number) => Math.hypot(...[0, 1, 2].map((k) => c[(i + 1) % 3]![k]! - c[(i + 2) % 3]![k]!));
    const l = [side(0), side(1), side(2)], i = l[0]! <= l[1]! && l[0]! <= l[2]! ? 0 : l[1]! <= l[2]! ? 1 : 2; // side(i) is opposite corner i
    return { p: c[i]!, q: c[(i + 1) % 3]!, r: c[(i + 2) % 3]!, rows: Math.max(2, Math.min(400, Math.ceil(Math.max(l[(i + 1) % 3]!, l[(i + 2) % 3]!) / h))), wide: l[i]! / h };
  };
  const across = (wide: number, i: number, rows: number) => (i === 0 ? 0 : Math.max(2, Math.min(400, Math.ceil((wide * i) / rows))));
  let h = spacing;
  for (let k = 0; k < 40; k++) {
    let n = 0;
    for (let t = 0; t < nt; t++) { const { rows, wide } = parts(h, t); for (let i = 0; i <= rows; i++) n += across(wide, i, rows) + 1; }
    if (n <= most) break;
    h *= 1.5;
  }
  let max = 0, where: Vec3 = [0, 0, 0], sum = 0, weight = 0, points = 0;
  for (let t = 0; t < nt; t++) {
    const { p, q, r, rows, wide } = parts(h, t);
    const u: Vec3 = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], v: Vec3 = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
    const area = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
    let s = 0, w = 0;
    for (let i = 0; i <= rows; i++) {
      const n = across(wide, i, rows), f = i / rows;
      for (let j = 0; j <= n; j++) {
        const g = n ? j / n : 0, x: Vec3 = [p[0] + f * (u[0] * (1 - g) + v[0] * g), p[1] + f * (u[1] * (1 - g) + v[1] * g), p[2] + f * (u[2] * (1 - g) + v[2] * g)], d = nearest(b, x);
        if (d > max) { max = d; where = x; }
        s += (d * d * f) / (n + 1); w += f / (n + 1); points++;
      }
    }
    sum += (area * s) / w; weight += area;
  }
  return { max, at: where, rms: Math.sqrt(sum / (weight || 1)), points };
}

/** Both ways: the larger of the two largest, and the two root mean squares together. */
export function betweenSurfaces(a: Triangles, b: Triangles, spacing: number): { max: number; at: Vec3; rms: number; there: SurfaceDistance; back: SurfaceDistance } {
  const there = distanceOver(a, new MeshBvh(b), spacing), back = distanceOver(b, new MeshBvh(a), spacing);
  const far = there.max >= back.max ? there : back;
  return { max: far.max, at: far.at, rms: Math.sqrt((there.rms ** 2 + back.rms ** 2) / 2), there, back };
}
