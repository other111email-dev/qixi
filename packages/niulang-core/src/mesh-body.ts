/**
 * A body that is a mesh, a part you got as STL, OBJ or 3MF (Niulang 0242): what can be worked out from its triangles
 * without an exact shape (mass properties, whether it meets another body and how far apart they are), and the plain
 * refusal where an exact shape is needed. Portable. Finding its faces is `@qixi/step/mesh`.
 */
import { CLASH_DEFAULTS, DISTANCE_WORK, fastOverlap, MESH_WORK, MeshBvh, MeshWork, trianglesCross } from "./clash.ts";
import type { MassResult, Mesh } from "./engine.ts";
import type { StepMesh } from "./faces.ts";
import type { Body, Transform, Vec3 } from "./format.ts";
import { add, cross, dot, len, rotate, scale, sub } from "./geom.ts";

/** "a mesh (STL)" when the body is one. */
export const meshWords = (b: Pick<Body, "mesh">): string | undefined => (b.mesh ? `a mesh (${b.mesh.format.toUpperCase()})` : undefined);

/** Refuse, in words, what needs an exact shape when the body is a mesh. `doing`: "a STEP export", "a drawing". */
export function exactOnly(b: Pick<Body, "mesh" | "title">, doing: string): void {
  if (b.mesh) throw new Error(`${b.title} is ${meshWords(b)}: ${doing} needs an exact shape. Its flat and round faces can be named, sketched on, mated and measured, and a new body designed against them.`);
}

/** What an import says about a mesh (Niulang 0242). */
export interface MeshAbout {
  /** The box's sides, mm. */
  size: Vec3;
  triangles: number;
  flat: number;
  round: number;
  closed: boolean;
  /** All of it in words. */
  text: string;
}

/** "40 × 20 × 10 mm", to three figures or 0.01 mm. */
export const meshSizeWords = (s: readonly number[]): string => `${s.map((x) => String(+(x >= 100 ? x.toFixed(1) : x.toFixed(2)))).join(" × ")} mm`;

/**
 * How well a face found on a mesh fits its triangles: "fitted to 123 triangles, off by 0.004 mm at most"; nothing for a
 * STEP's face. One found on a rough (scanned) surface says it is a guess first: a small flat there may be chance.
 */
export function fitWords(f: { fit?: { max: number; rms?: number; triangles: number; rough?: true } | undefined }): string {
  if (!f.fit) return "";
  const m = f.fit.max;
  if (f.fit.rough) return `a guess on a rough surface, check it: ${f.fit.triangles} triangles, off by ${+m.toPrecision(2)} mm at most${f.fit.rms ? `, ${+f.fit.rms.toPrecision(2)} mm typically` : ""}`;
  return `fitted to ${f.fit.triangles} triangle${f.fit.triangles === 1 ? "" : "s"}, ${m < 0.0005 ? "to under 0.001 mm" : `off by ${+m.toPrecision(2)} mm at most`}`;
}

/** The triangles of all of a reading's meshes as one (its faces' ranges with them). */
export function oneMesh(meshes: readonly StepMesh[]): Mesh {
  const position: number[] = [], index: number[] = [], faces: { first: number; last: number }[] = [];
  for (const m of meshes) {
    const v = position.length / 3, t = index.length / 3;
    for (let i = 0; i < m.attributes.position.array.length; i++) position.push(m.attributes.position.array[i]!);
    for (let i = 0; i < m.index.array.length; i++) index.push(m.index.array[i]! + v);
    for (const f of m.brep_faces ?? [{ first: 0, last: m.index.array.length / 3 - 1 }]) faces.push({ first: f.first + t, last: f.last + t });
  }
  return { position, index, faces };
}

/**
 * Volume, area, centre and inertia of a closed mesh: each triangle with the origin is a tetrahedron, signed, and their
 * integrals add up (the divergence theorem; the tetrahedron's covariance matrix as in Blow and Binstock 2004). Worked
 * out about the mesh's middle, so a part far from the origin loses no digits.
 */
export function meshMass(m: Pick<Mesh, "position" | "index">): MassResult {
  const P = m.position, n = P.length / 3;
  const o: Vec3 = [0, 0, 0];
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) o[k]! += P[3 * i + k]! / n;
  const at = (i: number): Vec3 => [P[3 * i]! - o[0], P[3 * i + 1]! - o[1], P[3 * i + 2]! - o[2]];
  let volume = 0, area = 0;
  const c: Vec3 = [0, 0, 0];
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]; // ∫ x xᵀ dV
  for (let t = 0; t + 2 < m.index.length; t += 3) {
    const a = at(m.index[t]!), b = at(m.index[t + 1]!), d = at(m.index[t + 2]!);
    const v = dot(a, cross(b, d)) / 6, s = add(add(a, b), d);
    volume += v;
    area += len(cross(sub(b, a), sub(d, a))) / 2;
    for (let i = 0; i < 3; i++) {
      c[i]! += (v * s[i]!) / 4;
      for (let j = 0; j < 3; j++) C[i]![j]! += (v / 20) * (a[i]! * a[j]! + b[i]! * b[j]! + d[i]! * d[j]! + s[i]! * s[j]!);
    }
  }
  const g = scale(c, 1 / volume);
  const cov = C.map((r, i) => r.map((x, j) => x - volume * g[i]! * g[j]!));
  const tr = cov[0]![0]! + cov[1]![1]! + cov[2]![2]!;
  const inertia = cov.map((r, i) => r.map((x, j) => (i === j ? tr - x : -x))) as [Vec3, Vec3, Vec3];
  return { volume, area, centre: add(g, o), inertia };
}

// ── Against another body ─────────────────────────────────────────────────

type Tri = [Vec3, Vec3, Vec3];
const clamp = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Squared distance of a point from a triangle (Ericson, Real-Time Collision Detection, 5.1.5). */
export function pointTriangle2(p: Vec3, [a, b, c]: Tri): number {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  const to = (q: Vec3) => { const d = sub(p, q); return dot(d, d); };
  if (d1 <= 0 && d2 <= 0) return to(a);
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return to(b);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return to(add(a, scale(ab, d1 / (d1 - d3))));
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return to(c);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return to(add(a, scale(ac, d2 / (d2 - d6))));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return to(add(b, scale(sub(c, b), (d4 - d3) / (d4 - d3 + (d5 - d6)))));
  const k = 1 / (va + vb + vc);
  return to(add(a, add(scale(ab, vb * k), scale(ac, vc * k))));
}

/** Squared distance of two segments (Ericson, 5.1.9). */
function segments2(p1: Vec3, q1: Vec3, p2: Vec3, q2: Vec3): number {
  const d1 = sub(q1, p1), d2 = sub(q2, p2), r = sub(p1, p2);
  const a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r), c = dot(d1, r), b = dot(d1, d2);
  let s = 0, t = 0;
  if (a > 1e-24 && e > 1e-24) {
    const den = a * e - b * b;
    s = den > 1e-12 * a * e ? clamp((b * f - c * e) / den) : 0;
    t = (b * s + f) / e;
    if (t < 0) { t = 0; s = clamp(-c / a); } else if (t > 1) { t = 1; s = clamp((b - c) / a); }
  } else if (a > 1e-24) s = clamp(-c / a);
  else if (e > 1e-24) t = clamp(f / e);
  const w = sub(add(p1, scale(d1, s)), add(p2, scale(d2, t)));
  return dot(w, w);
}

/** Squared distance of two triangles that don't cross: a corner to the other's face, or two sides. */
function triangles2(x: Tri, y: Tri): number {
  let m = Infinity;
  for (let i = 0; i < 3; i++) {
    m = Math.min(m, pointTriangle2(x[i]!, y), pointTriangle2(y[i]!, x));
    for (let j = 0; j < 3; j++) m = Math.min(m, segments2(x[i]!, x[(i + 1) % 3]!, y[j]!, y[(j + 1) % 3]!));
  }
  return m;
}

export interface MeshOverlap {
  /** The surfaces cross by more than the tolerance, or one body is inside the other. */
  meets: boolean;
  /** The gap, when they don't and it is within `near`. */
  distance?: number;
  /** When further apart than `near`: at least this, mm. */
  apart?: number;
  /** Where they cross: the box, and both bodies' crossing triangles, in assembly mm (not for one inside the other). */
  bbox?: [Vec3, Vec3];
  mesh?: Mesh;
}

/**
 * Two placed bodies of which at least one is a mesh: whether they meet, and the gap when they don't, from triangles
 * alone. There is no volume: that needs exact shapes. `mesh: false` leaves out the triangles to draw.
 */
export function meshOverlap(A: MeshBvh, ta: Transform, B: MeshBvh, tb: Transform, opts: { tolerance?: number; near?: number; mesh?: boolean } = {}): MeshOverlap {
  const tol = opts.tolerance ?? CLASH_DEFAULTS.tolerance, near = opts.near ?? CLASH_DEFAULTS.near;
  const work = new MeshWork();
  const state = fastOverlap(A, ta, B, tb, tol, work);
  const back: Transform["rotate"] = [-ta.rotate[0], -ta.rotate[1], -ta.rotate[2], ta.rotate[3]];
  const toA = (p: Vec3) => rotate(back, sub(add(rotate(tb.rotate, p), tb.translate), ta.translate));
  const toWorld = (p: Vec3) => add(rotate(ta.rotate, p), ta.translate);
  const boxOf = (t: Tri) => ({ min: [0, 1, 2].map((k) => Math.min(t[0][k]!, t[1][k]!, t[2][k]!)) as Vec3, max: [0, 1, 2].map((k) => Math.max(t[0][k]!, t[1][k]!, t[2][k]!)) as Vec3 });
  if (state === "inside") return { meets: true };
  if (state === "crossing") {
    if (opts.mesh === false) return { meets: true };
    const inA = new Set<number>(), lit: Tri[] = [];
    let left = MESH_WORK; // past it, the ones found so far are drawn: that they meet is known
    for (let t = 0; t < B.triangles && left > 0; t++) {
      const tri = B.tri(t).map(toA) as Tri;
      let on = false;
      const by = A.query(boxOf(tri), 0);
      left -= by.length;
      for (const s of by) if (trianglesCross(tri, A.tri(s), tol)) { on = true; inA.add(s); }
      if (on) lit.push(tri);
    }
    for (const s of inA) lit.push(A.tri(s));
    const position = lit.flatMap((t) => t.flatMap(toWorld));
    const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
    position.forEach((x, i) => { const k = i % 3; if (x < lo[k]!) lo[k] = x; if (x > hi[k]!) hi[k] = x; });
    return { meets: true, bbox: [lo, hi], mesh: { position, index: Array.from({ length: position.length / 3 }, (_, i) => i), faces: [{ first: 0, last: lit.length - 1 }] } };
  }
  let best = near * near;
  let found = false;
  for (let t = 0; t < B.triangles; t++) {
    const tri = B.tri(t).map(toA) as Tri;
    for (const s of A.query(boxOf(tri), Math.sqrt(best))) {
      work.spend(DISTANCE_WORK);
      const d = triangles2(tri, A.tri(s));
      if (d <= best) { best = d; found = true; if (d === 0) return { meets: false, distance: 0 }; }
    }
  }
  return found ? { meets: false, distance: Math.sqrt(best) } : { meets: false, apart: near };
}
