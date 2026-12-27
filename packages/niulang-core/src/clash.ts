/**
 * Clash check (Niulang D0090–D0092, batch 16 item 3): where the bodies of an assembly overlap, in a still
 * assembly and at each step of a motion. Portable (Zhinü D0019): the exact numbers come from the engine's
 * `overlap` step (OCCT `BRepAlgoAPI_Common`, engine.ts); this file classifies them, says them in words, and
 * holds the fast mesh check used while a drive plays.
 *
 *  - **Touching is not clashing** (D0090): bodies whose overlap is no thicker than the tolerance (default
 *    0.01 mm, set per assembly in `views/assembly/clash.json`) or whose gap is within it are "touching", listed
 *    apart and not flagged. Scissor blades sit face to face along the pivot: that is touching.
 *  - **How thick an overlap is** (FITTED, D0090): the larger of the common solid's volume over half its area
 *    (exact for a thin slab, where area ≈ 2 × the contact face) and its volume over its box's largest face
 *    (exact for a box), capped by the smallest side of its box. A crossing wedge reads thinner than it is,
 *    never thicker, so the call errs towards "clash".
 *  - **Fast check** (D0091): our own small BVH over each body's triangles (no library), a triangle pair counts
 *    as crossing only when each triangle has corners more than the tolerance on both sides of the other's
 *    plane and their pieces on the line where the planes meet overlap by more than the tolerance; a body
 *    inside another without any crossing (walls on walls, or wholly inside) is found by casting rays from points
 *    just inside each triangle of it. Faces lying on each other
 *    never count, so the fast check agrees with "touching is not clashing".
 *  - **Sweeps** (D0092): any list of positions per step (`SweepStep`): the drive (item 2) gives them, or
 *    the server solves them from an angle / distance mate. The fast check runs on every step; the exact
 *    OCCT overlap on the steps where the fast check sees crossing, and first contact is found by halving the
 *    interval between the last clear step and the first crossing one.
 */
import type { Mesh, OverlapAnswer } from "./engine.ts";
import type { Transform, Vec3 } from "./format.ts";
import { add, cross, dot, len, mm, rotate, scale, sub } from "./geom.ts";

/** Bumped for any change to `views/assembly/clash.json` (Zhinü D0013). */
export const CLASH_SCHEMA_VERSION = 1;

/** FITTED defaults (D0090). */
export const CLASH_DEFAULTS = {
  /** Overlaps no thicker than this, and gaps no wider, are touching (mm). */
  tolerance: 0.01,
  /** Gaps up to this are measured exactly (mm); further apart only says "clear". */
  near: 1,
};

/** `<assembly>/views/assembly/clash.json`: the assembly's clash settings (D0090). */
export interface ClashSettings {
  id: string;
  kind: "clash-settings";
  schemaVersion: typeof CLASH_SCHEMA_VERSION;
  /** mm (default CLASH_DEFAULTS.tolerance). */
  tolerance: number;
}

export type ClashStatus = "clash" | "touching" | "clear";

/** One pair of bodies, classified. */
export interface ClashPair {
  /** Instances (ids) and their aliases. */
  a: string;
  b: string;
  aAlias: string;
  bAlias: string;
  /** The two bodies (ids), when an instance has more than one. */
  bodies: [string, string];
  status: ClashStatus;
  /** mm³ of overlap (0 if none). */
  volume: number;
  /** How thick the overlap is, mm (FITTED, see the top of this file). */
  depth?: number;
  /** The gap, mm, when they don't overlap and it was measured. */
  distance?: number;
  /** When further apart than `near`: at least this, mm. */
  apart?: number;
  /** The overlap's box in assembly mm. */
  bbox?: [Vec3, Vec3];
  /** The overlap's triangles in assembly mm, to draw lit red. */
  mesh?: Mesh;
  /** One of the two is a mesh (Niulang 0242): checked by triangles, so no volume or depth is known (`volume` is 0), and `mesh` is the crossing triangles. */
  byTriangles?: true;
}

export interface ClashReport {
  assembly: string;
  tolerance: number;
  clashes: ClashPair[];
  touching: ClashPair[];
  /** How many pairs are clear. */
  clear: number;
  /** Bodies whose mesh isn't closed, in words (Niulang 0242): only surfaces that cross are found there. */
  open?: string[];
  /** Instances with no body to check (a board drawn from its outline, an item with no STEP). */
  skipped: { instance: string; alias: string; why: string }[];
  /** Bodies left out on purpose, each with why: of a mesh and the exact body made from it only one is checked (Niulang 0248). */
  left?: string[];
  /** Exact (OCCT) time for the whole check, ms. */
  ms: number;
  text: string;
}

/** Classify one engine answer (D0090). */
export function classifyOverlap(o: Pick<OverlapAnswer, "volume" | "area" | "bbox" | "distance" | "apart">, tolerance = CLASH_DEFAULTS.tolerance): { status: ClashStatus; depth?: number } {
  if (o.volume > 0) {
    const slab = o.area > 0 ? (2 * o.volume) / o.area : 0;
    const sides = o.bbox ? [0, 1, 2].map((i) => o.bbox![1][i]! - o.bbox![0][i]!).sort((a, b) => a - b) : undefined;
    // A box-like overlap: its volume over its box's largest face is its thinnest side.
    const boxy = sides && sides[1]! * sides[2]! > 0 ? o.volume / (sides[1]! * sides[2]!) : 0;
    const depth = Math.min(sides ? sides[0]! : Infinity, Math.max(slab, boxy) || Infinity);
    return { status: depth > tolerance ? "clash" : "touching", depth: +depth.toFixed(6) };
  }
  if (o.distance !== undefined && o.distance <= tolerance) return { status: "touching" };
  return { status: "clear" };
}

const vol = (v: number) => (v >= 100 ? v.toFixed(0) : v >= 1 ? v.toFixed(1) : v.toPrecision(2));

/** One pair in words: "Plate A and Plate B overlap by 152 mm³ (0.8 mm deep)". */
export function pairWords(p: ClashPair): string {
  const who = `${p.aAlias} and ${p.bAlias}`;
  if (p.byTriangles && p.status === "clash") return `${who} overlap (one is a mesh: no volume is worked out)`;
  if (p.status === "clash") return `${who} overlap by ${vol(p.volume)} mm³ (${mm(p.depth ?? 0, 2)} mm deep)`;
  if (p.status === "touching") return `${who} touch${p.volume > 0 ? ` (${mm(p.depth ?? 0, 4)} mm, within the tolerance)` : p.distance ? ` (gap ${mm(p.distance, 4)} mm, within the tolerance)` : " face to face"}`;
  return `${who} are clear${p.distance !== undefined ? ` by ${mm(p.distance, 3)} mm` : ""}`;
}

/** How far inside a body's surface the fast check looks for the other body, mm: an overlap thinner than this, without a crossing, isn't seen. */
const meshStep = (tol: number) => Math.max(4 * tol, 1e-3);

export function formatClash(r: Omit<ClashReport, "text">): string {
  const parts: string[] = [];
  if (r.clashes.length) parts.push(`${r.clashes.length} clash${r.clashes.length === 1 ? "" : "es"}: ${r.clashes.map(pairWords).join("; ")}.`);
  else parts.push("No clashes.");
  if (r.touching.length) parts.push(`Touching (not clashes, within ${r.tolerance} mm): ${r.touching.map((p) => `${p.aAlias} and ${p.bAlias}`).join("; ")}.`);
  // By triangles, a fit this tight isn't told apart (fastOverlap's step inwards; an exact body's own triangles are 0.02 mm off).
  const near = r.touching.filter((p) => p.byTriangles);
  if (near.length) parts.push(`${near.map((p) => `${p.aAlias} and ${p.bAlias}`).join("; ")}: one is a mesh, checked by its triangles, so an overlap or a gap of up to about ${+meshStep(r.tolerance).toPrecision(2)} mm also reads as touching.`);
  if (r.clear) parts.push(`${r.clear} pair${r.clear === 1 ? "" : "s"} clear.`);
  if (r.open?.length) parts.push(`${r.open.join(", ")}: the mesh isn't closed, so only surfaces that cross are found, not a part inside it.`);
  if (r.skipped.length) parts.push(`Not checked: ${r.skipped.map((s) => `${s.alias} (${s.why})`).join("; ")}.`);
  if (r.left?.length) parts.push(`${r.left.join(". ")}.`);
  return parts.join(" ");
}

// ── Sweeps (D0092) ───────────────────────────────────────────────────────────────────────────────────────

/** One step of a motion: the driven value and where every instance is (instances left out stay put). */
export interface SweepStep {
  value: number;
  transforms: Record<string, Transform>;
}

export interface SweepStepResult {
  value: number;
  /** Pairs that clash at this step (exact numbers when `exact`). */
  clashes: { a: string; b: string; aAlias: string; bAlias: string; volume: number; depth?: number; byTriangles?: true }[];
  /** Pairs touching at this step. */
  touching: { a: string; b: string; aAlias: string; bAlias: string }[];
  /** Whether the OCCT overlap ran on this step (else the fast check said nothing crosses). */
  exact: boolean;
}

export interface SweepReport {
  assembly: string;
  /** What was driven, in words ("Blade angle") and its unit ("°", "mm"). */
  label: string;
  unit: string;
  tolerance: number;
  steps: SweepStepResult[];
  /** Per pair that clashes anywhere: where it starts and ends, the most overlap, first contact. */
  pairs: {
    a: string; b: string; aAlias: string; bAlias: string;
    /** Values (in sweep order) where it clashes, as runs [from, to]. */
    ranges: [number, number][];
    most: { value: number; volume: number };
    /** One of the two is a mesh: no volumes (`most` is where it is first seen). */
    byTriangles?: true;
    /** Where it first touches coming from a clear step, found by halving (to `resolution`). */
    firstContact?: number;
    /** Where it comes clear again after clashing, found the same way. */
    clearsAt?: number;
  }[];
  /** Fast check per step and exact per checked step, ms (mean); how many steps ran OCCT. */
  timing: { fastMs: number; exactMs: number; exactSteps: number; totalMs: number };
  text: string;
}

const num = (v: number) => +v.toFixed(3);

export function formatSweep(r: Omit<SweepReport, "text">): string {
  const u = r.unit;
  const v = (x: number) => `${num(x)}${u}`;
  if (!r.steps.length) return "No steps to check.";
  const span = `${v(r.steps[0]!.value)} to ${v(r.steps[r.steps.length - 1]!.value)}, ${r.steps.length} steps`;
  if (!r.pairs.length) {
    const touch = new Set(r.steps.flatMap((s) => s.touching.map((t) => `${t.aAlias} and ${t.bAlias}`)));
    return `No clashes over ${r.label} ${span}.${touch.size ? ` Touching (not clashes): ${[...touch].join("; ")}.` : ""} Fast check ${mm(r.timing.fastMs, 2)} ms per step.`;
  }
  const lines = r.pairs.map((p) => {
    const runs = p.ranges.map(([a, b]) => (a === b ? `at ${v(a)}` : `from ${v(a)} to ${v(b)}`)).join(" and ");
    const first = p.firstContact !== undefined ? `; first contact at ${v(p.firstContact)}` : r.steps[0] && p.ranges[0]?.[0] === r.steps[0].value ? `; already overlapping at ${v(r.steps[0].value)}` : "";
    const clears = p.clearsAt !== undefined ? `; clear from ${v(p.clearsAt)}` : "";
    return `${p.aAlias} and ${p.bAlias} overlap ${runs} (${p.byTriangles ? "one is a mesh: no volume is worked out" : `most ${vol(p.most.volume)} mm³ at ${v(p.most.value)}`})${first}${clears}`;
  });
  return `Over ${r.label} ${span}: ${lines.join("; ")}. Fast check ${mm(r.timing.fastMs, 2)} ms per step; exact overlap (OCCT) on ${r.timing.exactSteps} step${r.timing.exactSteps === 1 ? "" : "s"}, ${mm(r.timing.exactMs, 1)} ms each.`;
}

/** Between two placements, a fraction t of the way (translation straight, rotation by slerp). For halving between steps given as a list. */
export function lerpTransform(a: Transform, b: Transform, t: number): Transform {
  const tr = add(a.translate, scale(sub(b.translate, a.translate), t));
  let [x1, y1, z1, w1] = a.rotate;
  const [x2, y2, z2, w2] = b.rotate;
  let d = x1 * x2 + y1 * y2 + z1 * z2 + w1 * w2;
  if (d < 0) { [x1, y1, z1, w1] = [-x1, -y1, -z1, -w1]; d = -d; }
  let s1: number, s2: number;
  if (d > 0.9995) { s1 = 1 - t; s2 = t; } else {
    const th = Math.acos(d), sn = Math.sin(th);
    s1 = Math.sin((1 - t) * th) / sn; s2 = Math.sin(t * th) / sn;
  }
  const q = [s1 * x1 + s2 * x2, s1 * y1 + s2 * y2, s1 * z1 + s2 * z2, s1 * w1 + s2 * w2];
  const n = Math.hypot(...q);
  return { translate: tr, rotate: q.map((c) => c / n) as Transform["rotate"] };
}

// ── The fast mesh check (D0091): our own BVH ────────────────────────────────────────────────────────────

type Box = { min: Vec3; max: Vec3 };
interface Node { box: Box; left?: Node; right?: Node; tris?: number[] }

/** Hoare's select: afterwards nothing before `h` lies past anything from `h` on, along `ax`. */
function part(tris: Uint32Array, cent: Float64Array, ax: number, lo: number, hi: number, h: number) {
  while (lo < hi) {
    const pivot = cent[3 * tris[(lo + hi) >> 1]! + ax]!;
    let i = lo, j = hi;
    while (i <= j) {
      while (cent[3 * tris[i]! + ax]! < pivot) i++;
      while (cent[3 * tris[j]! + ax]! > pivot) j--;
      if (i <= j) { const t = tris[i]!; tris[i++] = tris[j]!; tris[j--] = t; }
    }
    if (h <= j) hi = j;
    else if (h >= i) lo = i;
    else return;
  }
}

/**
 * A mesh from a file (Niulang 0242) may have all its triangles in one place, where each has to be tested against each: the
 * most tests for one pair, then it is refused in words. The check runs on the server's main thread: 4000 against 4000
 * such triangles held it for 71 s. A test of whether two cross, or a ray and a triangle, is 1; a distance (some 4 µs) 40.
 */
export const MESH_WORK = 30_000_000;
export const DISTANCE_WORK = 40;
export class MeshWork {
  left: number;
  constructor(left = MESH_WORK) {
    this.left = left;
  }
  spend(n: number): void {
    if ((this.left -= n) < 0) throw new Error("too many of the mesh's triangles lie close together there to check. Reduce the mesh first in the program it came from, or move the parts further apart");
  }
}

/** A body's triangles in its own coordinates with a bounding volume hierarchy over them, built once. */
export class MeshBvh {
  readonly pos: Float64Array;
  readonly idx: Uint32Array;
  readonly root: Node;
  readonly triangles: number;
  private readonly tris: [Vec3, Vec3, Vec3][];
  /** `open`: a mesh with holes in it (Niulang 0242): nothing can be said to be inside it. */
  readonly open: boolean;
  /** From a mesh file: the work on a pair with it is bounded (`MESH_WORK`). */
  readonly bounded: boolean;
  constructor(mesh: { position: ArrayLike<number>; index: ArrayLike<number> }, open = false, bounded = false) {
    this.open = open;
    this.bounded = bounded;
    this.pos = Float64Array.from(mesh.position);
    this.idx = Uint32Array.from(mesh.index);
    this.triangles = this.idx.length / 3;
    this.tris = Array.from({ length: this.triangles }, (_, t) => [this.vertex(this.idx[3 * t]!), this.vertex(this.idx[3 * t + 1]!), this.vertex(this.idx[3 * t + 2]!)]);
    const all = Uint32Array.from({ length: this.triangles }, (_, i) => i);
    const cent = new Float64Array(3 * this.triangles);
    for (let t = 0; t < this.triangles; t++) { const [a, b, c] = this.tri(t); for (let k = 0; k < 3; k++) cent[3 * t + k] = (a[k]! + b[k]! + c[k]!) / 3; }
    this.root = this.build(all, cent, 0, all.length);
  }

  vertex(i: number): Vec3 {
    return [this.pos[3 * i]!, this.pos[3 * i + 1]!, this.pos[3 * i + 2]!];
  }
  tri(t: number): [Vec3, Vec3, Vec3] {
    return this.tris[t]!;
  }
  /** Median split on the longest side of the centroids' box; leaves of up to 8 triangles. The halves are parted in place
   *  (`part`), not sorted: a mesh of 500 000 triangles is built on the server's main thread (Niulang 0242). */
  private build(tris: Uint32Array, cent: Float64Array, from: number, to: number): Node {
    const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity], cmin: Vec3 = [Infinity, Infinity, Infinity], cmax: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (let i = from; i < to; i++) {
      const t = tris[i]!, tri = this.tri(t);
      for (let k = 0; k < 3; k++) {
        for (let v = 0; v < 3; v++) { const x = tri[v]![k]!; if (x < min[k]!) min[k] = x; if (x > max[k]!) max[k] = x; }
        const c = cent[3 * t + k]!;
        if (c < cmin[k]!) cmin[k] = c;
        if (c > cmax[k]!) cmax[k] = c;
      }
    }
    const box = { min, max };
    if (to - from <= 8) return { box, tris: [...tris.subarray(from, to)] };
    const ax = [0, 1, 2].reduce((m, k) => (cmax[k]! - cmin[k]! > cmax[m]! - cmin[m]! ? k : m), 0);
    const h = from + ((to - from) >> 1);
    part(tris, cent, ax, from, to - 1, h);
    return { box, left: this.build(tris, cent, from, h), right: this.build(tris, cent, h, to) };
  }

  /** Every triangle whose box meets `q` (grown by `pad`). */
  query(q: Box, pad: number, out: number[] = []): number[] {
    const stack: Node[] = [this.root];
    while (stack.length) {
      const n = stack.pop()!;
      if (!boxesMeet(n.box, q, pad)) continue;
      if (n.tris) out.push(...n.tris);
      else stack.push(n.left!, n.right!);
    }
    return out;
  }

  /** Does a triangle cross the way from `o` along `d` (its length is 1 in `t`), between `from` and `to`? Batch 44 n1. */
  blocked(o: Vec3, d: Vec3, from = 0, to = Infinity): boolean {
    const inv: Vec3 = [1 / (d[0] || 1e-300), 1 / (d[1] || 1e-300), 1 / (d[2] || 1e-300)];
    const stack: Node[] = [this.root];
    while (stack.length) {
      const n = stack.pop()!;
      if (!rayMeetsBox(o, inv, n.box)) continue;
      if (n.tris) { for (const t of n.tris) { const at = rayAt(o, d, this.tri(t)); if (at > from && at < to) return true; } }
      else stack.push(n.left!, n.right!);
    }
    return false;
  }

  /** The first triangle on the way from `o` along `d`, between `from` and `to`, and how far along. */
  first(o: Vec3, d: Vec3, from = 0, to = Infinity): { tri: number; at: number } | undefined {
    const inv: Vec3 = [1 / (d[0] || 1e-300), 1 / (d[1] || 1e-300), 1 / (d[2] || 1e-300)];
    const stack: Node[] = [this.root];
    let best: { tri: number; at: number } | undefined;
    while (stack.length) {
      const n = stack.pop()!;
      if (!rayMeetsBox(o, inv, n.box)) continue;
      if (n.tris) { for (const t of n.tris) { const at = rayAt(o, d, this.tri(t)); if (at > from && at < (best?.at ?? to)) best = { tri: t, at }; } }
      else stack.push(n.left!, n.right!);
    }
    return best;
  }

  /** Is the point inside the closed mesh? Ray parity along a direction no face of a CAD part lines up with. */
  inside(p: Vec3, work?: MeshWork): boolean {
    const r = this.root.box;
    if (p[0] < r.min[0] || p[1] < r.min[1] || p[2] < r.min[2] || p[0] > r.max[0] || p[1] > r.max[1] || p[2] > r.max[2]) return false;
    const d: Vec3 = [0.5773503, 0.5773491, 0.5773515];
    const inv: Vec3 = [1 / d[0], 1 / d[1], 1 / d[2]];
    let hits = 0;
    const stack: Node[] = [this.root];
    while (stack.length) {
      const n = stack.pop()!;
      if (!rayMeetsBox(p, inv, n.box)) continue;
      if (n.tris) { work?.spend(n.tris.length); for (const t of n.tris) if (rayHits(p, d, this.tri(t))) hits++; }
      else stack.push(n.left!, n.right!);
    }
    return hits % 2 === 1;
  }
}

/** Slab test: does the ray from o (1/direction `inv`) meet the box ahead of o? */
function rayMeetsBox(o: Vec3, inv: Vec3, b: Box): boolean {
  let t0 = 0, t1 = Infinity;
  for (let k = 0; k < 3; k++) {
    let a = (b.min[k]! - o[k]!) * inv[k]!, c = (b.max[k]! - o[k]!) * inv[k]!;
    if (a > c) [a, c] = [c, a];
    t0 = Math.max(t0, a); t1 = Math.min(t1, c);
    if (t0 > t1) return false;
  }
  return true;
}

function boxesMeet(a: Box, b: Box, pad: number): boolean {
  for (let k = 0; k < 3; k++) if (a.min[k]! - pad > b.max[k]! || b.min[k]! - pad > a.max[k]!) return false;
  return true;
}

/** Möller–Trumbore: does the ray from o along d cross the triangle (in front of o)? Scalar, no allocation (it runs per sample per triangle). */
const rayHits = (o: Vec3, d: Vec3, t: [Vec3, Vec3, Vec3]): boolean => rayAt(o, d, t) > 0;
/** Where along d it crosses the triangle's plane inside it; NaN when it doesn't. */
function rayAt(o: Vec3, d: Vec3, [a, b, c]: [Vec3, Vec3, Vec3]): number {
  const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
  const e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
  const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-12) return NaN;
  const inv = 1 / det;
  const sx = o[0] - a[0], sy = o[1] - a[1], sz = o[2] - a[2];
  const u = (sx * px + sy * py + sz * pz) * inv;
  if (u < 0 || u > 1) return NaN;
  const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
  const v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
  if (v < 0 || u + v > 1) return NaN;
  return (e2x * qx + e2y * qy + e2z * qz) * inv;
}

/**
 * Do two triangles cross each other by more than `tol` (Möller's interval test with a tolerance band)? Corners
 * within `tol` of the other's plane count as on it, so faces lying on each other or edges resting on a face
 * never cross.
 */
export function trianglesCross(t1: [Vec3, Vec3, Vec3], t2: [Vec3, Vec3, Vec3], tol: number): boolean {
  // Plane of t2, distances of t1's corners (scalar: this is the hot early-out)
  const [p0, p1, p2] = t2;
  let ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2], vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  let l = Math.sqrt(nx * nx + ny * ny + nz * nz);
  if (l < 1e-14) return false;
  const da = ((t1[0][0] - p0[0]) * nx + (t1[0][1] - p0[1]) * ny + (t1[0][2] - p0[2]) * nz) / l;
  const db = ((t1[1][0] - p0[0]) * nx + (t1[1][1] - p0[1]) * ny + (t1[1][2] - p0[2]) * nz) / l;
  const dc = ((t1[2][0] - p0[0]) * nx + (t1[2][1] - p0[1]) * ny + (t1[2][2] - p0[2]) * nz) / l;
  if (!(Math.max(da, db, dc) > tol && Math.min(da, db, dc) < -tol)) return false;
  const [q0, q1, q2] = t1;
  ux = q1[0] - q0[0]; uy = q1[1] - q0[1]; uz = q1[2] - q0[2]; vx = q2[0] - q0[0]; vy = q2[1] - q0[1]; vz = q2[2] - q0[2];
  nx = uy * vz - uz * vy; ny = uz * vx - ux * vz; nz = ux * vy - uy * vx;
  l = Math.sqrt(nx * nx + ny * ny + nz * nz);
  if (l < 1e-14) return false;
  const ea = ((t2[0][0] - q0[0]) * nx + (t2[0][1] - q0[1]) * ny + (t2[0][2] - q0[2]) * nz) / l;
  const eb = ((t2[1][0] - q0[0]) * nx + (t2[1][1] - q0[1]) * ny + (t2[1][2] - q0[2]) * nz) / l;
  const ec = ((t2[2][0] - q0[0]) * nx + (t2[2][1] - q0[1]) * ny + (t2[2][2] - q0[2]) * nz) / l;
  if (!(Math.max(ea, eb, ec) > tol && Math.min(ea, eb, ec) < -tol)) return false;
  const d1 = [da, db, dc], d2 = [ea, eb, ec];
  const n1 = cross(sub(t1[1], t1[0]), sub(t1[2], t1[0])), n2 = cross(sub(t2[1], t2[0]), sub(t2[2], t2[0]));
  const L = cross(n1, n2);
  if (len(L) < 1e-14) return false;
  const iv = (t: [Vec3, Vec3, Vec3], d: number[]): [number, number] => {
    // the triangle's piece on the line: where its edges cross the other's plane (d = 0)
    const ps: number[] = [];
    for (let i = 0; i < 3; i++) {
      const j = (i + 1) % 3;
      const di = d[i]!, dj = d[j]!;
      if (di === 0) ps.push(dot(L, t[i]!));
      if ((di < 0 && dj > 0) || (di > 0 && dj < 0)) {
        const s = di / (di - dj);
        ps.push(dot(L, add(t[i]!, scale(sub(t[j]!, t[i]!), s))));
      }
    }
    return [Math.min(...ps), Math.max(...ps)];
  };
  const ll = len(L);
  const [a0, a1] = iv(t1, d1), [b0, b1] = iv(t2, d2);
  return (Math.min(a1, b1) - Math.max(a0, b0)) / ll > tol;
}

/**
 * Transform helpers: p in B's coordinates → A's, given both placements (A⁻¹ · B). As a matrix: it runs for every corner
 * of every triangle at every step of a motion (a gear has thousands; batch 43 n2).
 */
function relative(a: Transform, b: Transform): (p: Vec3) => Vec3 {
  const qi: Transform["rotate"] = [-a.rotate[0], -a.rotate[1], -a.rotate[2], a.rotate[3]];
  const [x, y, z] = ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[]).map((e) => rotate(qi, rotate(b.rotate, e))) as [Vec3, Vec3, Vec3];
  const o = rotate(qi, sub(b.translate, a.translate));
  return (p) => [
    x[0] * p[0] + y[0] * p[1] + z[0] * p[2] + o[0],
    x[1] * p[0] + y[1] * p[1] + z[1] * p[2] + o[1],
    x[2] * p[0] + y[2] * p[1] + z[2] * p[2] + o[2],
  ];
}

export type FastState = "crossing" | "inside" | "none";

/** B's placement as seen from A (A⁻¹ · B), rounded: two pairs with the same key are placed alike against each other. */
export function relativeKey(a: Transform, b: Transform): string {
  const qi: Transform["rotate"] = [-a.rotate[0], -a.rotate[1], -a.rotate[2], a.rotate[3]];
  const t = rotate(qi, sub(b.translate, a.translate));
  const [x1, y1, z1, w1] = qi, [x2, y2, z2, w2] = b.rotate;
  let q = [w1 * x2 + x1 * w2 + y1 * z2 - z1 * y2, w1 * y2 - x1 * z2 + y1 * w2 + z1 * x2, w1 * z2 + x1 * y2 - y1 * x2 + z1 * w2, w1 * w2 - x1 * x2 - y1 * y2 - z1 * z2];
  if (q[3]! < 0) q = q.map((c) => -c);
  return [...t, ...q].map((v) => (Math.abs(v) < 5e-10 ? 0 : v).toFixed(9)).join(",");
}

/**
 * The fast check with a memory (D0091): a pair placed the same way against each other as last time (a pin in
 * the blade it doesn't move against, while the other blade turns) gives the last answer without testing again.
 */
export class FastChecker {
  /**
   * How many pairs are remembered (0243; there was no bound before): the most a drive needs at once is every part
   * against every other, 19 900 pairs for 200 parts. Past it the pair longest unused is forgotten and tested again
   * when it comes back; dropping the whole memory is always safe.
   */
  static readonly MAX_PAIRS = 20_000;
  private last = new Map<string, { key: string; state: FastState }>();
  get size(): number {
    return this.last.size;
  }
  check(pair: string, A: MeshBvh, ta: Transform, B: MeshBvh, tb: Transform, tol = CLASH_DEFAULTS.tolerance): FastState {
    const key = `${tol}|${relativeKey(ta, tb)}`;
    const m = this.last.get(pair);
    if (m) this.last.delete(pair); // put back below, as the last one used
    if (m && m.key === key) {
      this.last.set(pair, m);
      return m.state;
    }
    const state = fastOverlap(A, ta, B, tb, tol);
    this.last.set(pair, { key, state });
    if (this.last.size > FastChecker.MAX_PAIRS) this.last.delete(this.last.keys().next().value!);
    return state;
  }
}

/**
 * The fast check for one pair of placed bodies (D0091): "crossing" when some triangles cross by more than
 * `tol`, "inside" when one sits wholly in the other, else "none" (clear or touching: no penetration).
 */
export function fastOverlap(A: MeshBvh, ta: Transform, B: MeshBvh, tb: Transform, tol = CLASH_DEFAULTS.tolerance, work = A.bounded || B.bounded ? new MeshWork() : undefined): FastState {
  const toA = relative(ta, tb);
  const n = B.pos.length / 3;
  const pb: Vec3[] = new Array(n);
  for (let i = 0; i < n; i++) pb[i] = toA(B.vertex(i));
  const bbox = { min: [Infinity, Infinity, Infinity] as Vec3, max: [-Infinity, -Infinity, -Infinity] as Vec3 };
  for (const p of pb) for (let k = 0; k < 3; k++) { bbox.min[k] = Math.min(bbox.min[k]!, p[k]!); bbox.max[k] = Math.max(bbox.max[k]!, p[k]!); }
  if (!boxesMeet(A.root.box, bbox, -tol)) return "none";
  const found: number[] = [];
  const Amin = A.root.box.min, Amax = A.root.box.max;
  for (let t = 0; t < B.triangles; t++) {
    const tri: [Vec3, Vec3, Vec3] = [pb[B.idx[3 * t]!]!, pb[B.idx[3 * t + 1]!]!, pb[B.idx[3 * t + 2]!]!];
    const tbox: Box = { min: [0, 1, 2].map((k) => Math.min(tri[0][k]!, tri[1][k]!, tri[2][k]!)) as Vec3, max: [0, 1, 2].map((k) => Math.max(tri[0][k]!, tri[1][k]!, tri[2][k]!)) as Vec3 };
    if (tbox.min[0] > Amax[0] || tbox.min[1] > Amax[1] || tbox.min[2] > Amax[2] || tbox.max[0] < Amin[0] || tbox.max[1] < Amin[1] || tbox.max[2] < Amin[2]) continue;
    found.length = 0;
    A.query(tbox, 0, found);
    work?.spend(found.length);
    for (const s of found) if (trianglesCross(tri, A.tri(s), tol)) return "crossing";
  }
  // Nothing crosses: one could still sit inside the other with every wall on a wall of the other (no crossing),
  // or wholly inside it. Only where the two boxes overlap by more than the band can that be; there, a point just
  // inside each body behind each of its triangles (the centroid; halfway to the corners too for big triangles)
  // is tested against the other by ray parity.
  const over: Box = { min: [0, 1, 2].map((k) => Math.max(A.root.box.min[k]!, bbox.min[k]!)) as Vec3, max: [0, 1, 2].map((k) => Math.min(A.root.box.max[k]!, bbox.max[k]!)) as Vec3 };
  if ([0, 1, 2].some((k) => over.max[k]! - over.min[k]! <= tol)) return "none";
  const nudge = meshStep(tol);
  const span = Math.max(...[0, 1, 2].map((k) => over.max[k]! - over.min[k]!));
  const within = (p: Vec3) => p[0] >= over.min[0] && p[1] >= over.min[1] && p[2] >= over.min[2] && p[0] <= over.max[0] && p[1] <= over.max[1] && p[2] <= over.max[2];
  const clearOf = (a: Vec3, b: Vec3, c: Vec3, k: 0 | 1 | 2) => Math.max(a[k], b[k], c[k]) < over.min[k] - nudge || Math.min(a[k], b[k], c[k]) > over.max[k] + nudge;
  /** `corners`: a triangle of the body, already in A's coordinates. */
  const insideOther = (triangles: number, corners: (t: number) => [Vec3, Vec3, Vec3], other: MeshBvh, toOther: (p: Vec3) => Vec3): boolean => {
    for (let t = 0; t < triangles; t++) {
      const [a, b, c] = corners(t);
      // A triangle wholly outside where the boxes overlap (by more than the step inwards) has no point there.
      if (clearOf(a, b, c, 0) || clearOf(a, b, c, 1) || clearOf(a, b, c, 2)) continue;
      const nrm = cross(sub(b, a), sub(c, a));
      const l = len(nrm);
      if (l < 1e-9) continue;
      const cen: Vec3 = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
      const back = scale(nrm, -nudge / l);
      const big = Math.max(len(sub(a, cen)), len(sub(b, cen)), len(sub(c, cen))) > span / 8;
      for (const p of big ? [cen, ...[a, b, c].map((v) => scale(add(v, cen), 0.5))] : [cen]) {
        const q = add(p, back);
        if (within(q) && other.inside(toOther(q), work)) return true;
      }
    }
    return false;
  };
  const id = (p: Vec3) => p;
  if (!A.open && insideOther(B.triangles, (t) => [pb[B.idx[3 * t]!]!, pb[B.idx[3 * t + 1]!]!, pb[B.idx[3 * t + 2]!]!], A, id)) return "inside";
  if (!B.open && insideOther(A.triangles, (t) => A.tri(t), B, relative(tb, ta))) return "inside";
  return "none";
}
