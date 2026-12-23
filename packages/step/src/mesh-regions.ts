/**
 * The flat areas and round surfaces of a triangle mesh (Niulang 0242): each found area is a face with an exact plane or
 * cylinder fitted to its triangles and how far they are from it, so a mesh body is clicked, named, measured, sketched on
 * and mated as a STEP's faces are. The triangles themselves are not changed, only put in face order. Portable, our own.
 *
 * **What decides** (every threshold here says where it comes from):
 *  1. `rounding`: how finely the file writes its numbers. Six significant digits is the least STL, OBJ and 3MF
 *     writers use, so one step of the last digit is up to 1e-5 of the largest coordinate (1 µm on a 100 mm part).
 *  2. **Drawn parts** (exported from CAD): the triangles of a flat face lie on one plane to within that rounding, and a
 *     round face is a row of flat strips whose edges lie on the cylinder to within it. So: triangles that share a side
 *     and a plane are one facet; a row of three facets or more whose edges lie on one cylinder is a round face (two
 *     strips always have a circle through them, the third checks it).
 *  3. A step of `MAX_STEP_DEG` or more between neighbours is a corner, not a round: a hexagon (60°) and an octagon (45°)
 *     stay flat sides. So a hole drawn with eight sides or fewer is not taken for round. A choice, not a measurement.
 *  4. A facet that goes on smoothly, over most of its outline, into others that together are larger, is a piece of a
 *     curved surface that is neither (a cone, a ball, a free shape): those are one "other" face.
 *  5. **Scanned parts**: where 2 found nothing, the mesh's own noise is measured (how far points are from the smooth
 *     curved surface nearest them and their neighbours, the median, as a standard deviation) and areas are grown within `NOISE_BAND` of them. An area is
 *     kept only if what is left over looks like noise: as large as it (`MOST_NOISE`), and neighbouring points' errors not
 *     alike (`MAX_LIKENESS`); on a gently curved surface they are larger and alike, and it is refused. FITTED: tried on made-up noise only, on no real scan.
 *  6. A round face must bulge at least `MIN_BULGE` times the tolerance, or its radius means nothing; a scanned flat must
 *     be as many times it across, or its direction means nothing.
 */
import type { OcctMesh, OcctResult } from "./index.ts";
import type { RawMesh } from "./mesh-read.ts";

type V3 = [number, number, number];

/** A plane or cylinder fitted to a face's triangles, in the shape Niulang's `FaceFit` has (without the face's number). */
export interface MeshFit {
  surface: "plane" | "cylinder" | "other";
  area: number;
  centroid: V3;
  bbox: [V3, V3];
  normal?: V3;
  axis?: V3;
  radius?: number;
  axisPoint?: V3;
  span?: [number, number];
  /** Cylinder: true when the material is outside it (a hole), false when inside (a shaft), as faces.ts says for a STEP. */
  hollow?: boolean;
  /** How far the triangles' corners are from the plane or cylinder, mm: the farthest, and the root mean square. */
  /** `rough`: found within the noise of a scanned surface (point 5), so it may be a flat or round that isn't really there. */
  fit?: { max: number; rms: number; triangles: number; rough?: true };
}

/** A face of a mesh body: its triangles (in the reordered index), the first `rim` of them on its outline, and its fit. */
export interface MeshFace { first: number; last: number; rim: number; fit: MeshFit }

export interface MeshBody extends OcctResult {
  meshes: (OcctMesh & { brep_faces: MeshFace[] })[];
  /** About the whole file. */
  about: {
    triangles: number;
    /** Triangles with no area, left out. */
    dropped: number;
    /** Every side is shared by exactly two triangles that agree on which way is out: it encloses a volume. */
    closed: boolean;
    /** Sides on one triangle only, and on three or more or facing against each other. */
    openSides: number;
    badSides: number;
    /** mm³, when closed. */
    volume?: number;
    area: number;
    bbox: [V3, V3];
    /** The noise measured on what isn't drawn exactly, mm (point 5); absent when there was none to measure. */
    noise?: number;
  };
}

export const ROUNDING = 1e-5;
/** Halfway between a hole of eight sides (45° a step) and one of nine (40°), so rounding can't tip either over. */
export const MAX_STEP_DEG = 42.5;
/** FITTED: how much wider the widest strip of a round may be than its middle one. Drawn ones differ by a little; a mesh made simpler, by two or three times. */
export const MAX_UNEVEN = 4;
export const NOISE_BAND = 4;
export const MAX_LIKENESS = 0.5;
export const MIN_BULGE = 10;
/** What's left over an area may be this much larger than the noise: 100 triangles have some 60 points, whose spread is known to about 10 %; three times that. */
export const MOST_NOISE = 1.3;
/**
 * The fewest triangles of a scanned area. Within the noise band a curved surface of about the mesh's own sagitta looks
 * flat over some two edge lengths each way, about 30 triangles; three times that.
 */
export const MIN_SCANNED = 100;

/**
 * How much of a scan is looked over for flat and round areas: triangles touched per triangle there is. It bounds the time
 * on a free shape of the largest size (measured in Niulang 0242); the flattest places come first, so what stops is the tail.
 */
export const SEARCH = 12;

/**
 * The most faces of one file; the largest are kept and the small rest is one "other" face. Loose triangles (each its own flat)
 * would otherwise make half a million: measured in Niulang 0242, 159 000 faces were a 100 MB mesh file that took 15 s to write
 * and held the server for 1.1 s when they were handed over, so a face costs about 630 bytes and 7 µs.
 */
export const MAX_FACES = 20_000;

const COS_STEP = Math.cos((MAX_STEP_DEG * Math.PI) / 180);

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };

/** Points at one place (within `tol`) as one point: a hash of cells 16 × `tol` wide, the cells a point is near looked in. */
export function weld(pos: Float64Array, tol: number): { of: Uint32Array; points: Float64Array } {
  const n = pos.length / 3;
  let bits = 4;
  while (1 << bits < 2 * n) bits++;
  const mask = (1 << bits) - 1;
  const head = new Int32Array(1 << bits).fill(-1), next = new Int32Array(n).fill(-1);
  const of = new Uint32Array(n);
  const points = new Float64Array(pos.length);
  let m = 0;
  const cell = Math.max(16 * tol, 1e-12), t2 = tol * tol;
  const slot = (x: number, y: number, z: number) => {
    // Cell numbers can pass 2^31 (1e6 mm over a tiny cell): folded to 32 bits before mixing.
    let h = Math.imul(x % 4294967296 | 0, 0x9e3779b1) ^ Math.imul(y % 4294967296 | 0, 0x85ebca6b) ^ Math.imul(z % 4294967296 | 0, 0xc2b2ae35);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    return (h ^ (h >>> 13)) & mask;
  };
  for (let i = 0; i < n; i++) {
    const x = pos[3 * i]!, y = pos[3 * i + 1]!, z = pos[3 * i + 2]!;
    let found = -1;
    const x0 = Math.floor((x - tol) / cell), x1 = Math.floor((x + tol) / cell), y0 = Math.floor((y - tol) / cell), y1 = Math.floor((y + tol) / cell), z0 = Math.floor((z - tol) / cell), z1 = Math.floor((z + tol) / cell);
    for (let a = x0; a <= x1 && found < 0; a++) for (let b = y0; b <= y1 && found < 0; b++) for (let c = z0; c <= z1 && found < 0; c++) {
      for (let k = head[slot(a, b, c)]!; k >= 0; k = next[k]!) {
        const dx = points[3 * k]! - x, dy = points[3 * k + 1]! - y, dz = points[3 * k + 2]! - z;
        if (dx * dx + dy * dy + dz * dz <= t2) { found = k; break; }
      }
    }
    if (found < 0) {
      found = m++;
      points[3 * found] = x; points[3 * found + 1] = y; points[3 * found + 2] = z;
      const s = slot(Math.floor(x / cell), Math.floor(y / cell), Math.floor(z / cell));
      next[found] = head[s]!;
      head[s] = found;
    }
    of[i] = found;
  }
  return { of, points: points.slice(0, 3 * m) };
}

/** For each triangle's side, the triangle across it (−1: none, or not just one), and what doesn't close. */
function sides(tri: Uint32Array): { across: Int32Array; open: number; bad: number } {
  const n = tri.length;
  let bits = 4;
  while (1 << bits < 2 * n) bits++;
  const mask = (1 << bits) - 1;
  const table = new Int32Array(1 << bits).fill(-1); // slot → its first half-side
  const mate = new Int32Array(n).fill(-1); // the first half-side's second one; −2: more than two
  let open = 0, bad = 0;
  const from = (h: number) => tri[h]!, to = (h: number) => tri[h % 3 === 2 ? h - 2 : h + 1]!;
  for (let h = 0; h < n; h++) {
    const a = from(h), b = to(h), lo = Math.min(a, b), hi = Math.max(a, b);
    let k = Math.imul(lo, 0x9e3779b1) ^ Math.imul(hi, 0x85ebca6b);
    k = (Math.imul(k ^ (k >>> 15), 0x2c1b3c6d) >>> 7) & mask;
    for (;; k = (k + 1) & mask) {
      const f = table[k]!;
      if (f < 0) { table[k] = h; break; }
      const fa = from(f), fb = to(f);
      if (Math.min(fa, fb) === lo && Math.max(fa, fb) === hi) {
        mate[f] = mate[f] === -1 ? h : -2;
        break;
      }
    }
  }
  const across = new Int32Array(n).fill(-1);
  for (const f of table) {
    if (f < 0) continue;
    const g = mate[f]!;
    if (g === -1) open++;
    else if (g === -2) bad++;
    else {
      if (from(f) === from(g)) bad++; // the same way round on both: one of them faces in
      across[f] = Math.floor(g / 3);
      across[g] = Math.floor(f / 3);
    }
  }
  return { across, open, bad };
}

/** Eigenvectors of a symmetric 3×3 matrix (Jacobi), smallest value first. */
export function eigen(m: number[][]): { value: number; vector: V3 }[] {
  const a = m.map((r) => r.slice()), v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 30; sweep++) {
    const off = Math.abs(a[0]![1]!) + Math.abs(a[0]![2]!) + Math.abs(a[1]![2]!);
    if (off <= 1e-300 || off < 1e-17 * (Math.abs(a[0]![0]!) + Math.abs(a[1]![1]!) + Math.abs(a[2]![2]!))) break;
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]] as const) {
      const apq = a[p]![q]!;
      if (apq === 0) continue;
      const th = (a[q]![q]! - a[p]![p]!) / (2 * apq), t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 3; k++) { const x = a[k]![p]!, y = a[k]![q]!; a[k]![p] = c * x - s * y; a[k]![q] = s * x + c * y; }
      for (let k = 0; k < 3; k++) { const x = a[p]![k]!, y = a[q]![k]!; a[p]![k] = c * x - s * y; a[q]![k] = s * x + c * y; }
      for (let k = 0; k < 3; k++) { const x = v[k]![p]!, y = v[k]![q]!; v[k]![p] = c * x - s * y; v[k]![q] = s * x + c * y; }
    }
  }
  return [0, 1, 2].map((i) => ({ value: a[i]![i]!, vector: unit([v[0]![i]!, v[1]![i]!, v[2]![i]!]) })).sort((x, y) => x.value - y.value);
}

/** Solve a small linear system (Gauss, pivoting); undefined when it has no one answer. */
export function solve(A: number[][], b: number[]): number[] | undefined {
  const n = b.length, M = A.map((r, i) => [...r, b[i]!]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[p]![c]!)) p = r;
    if (!(Math.abs(M[p]![c]!) > 1e-13)) return undefined;
    [M[c], M[p]] = [M[p]!, M[c]!];
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r]![c]! / M[c]![c]!; if (f) for (let k = c; k <= n; k++) M[r]![k]! -= f * M[c]![k]!; }
  }
  return M.map((r, i) => r[n]! / r[i]!);
}

interface Plane { at: V3; n: V3 }
interface Cyl { at: V3; axis: V3; r: number }

class Mesh {
  p: Float64Array;
  tri: Uint32Array;
  across: Int32Array;
  count: number;
  /** Unit normal and area per triangle. */
  n: Float64Array;
  area: Float64Array;
  private stamp: Int32Array;
  private mark = 0;
  constructor(p: Float64Array, tri: Uint32Array, across: Int32Array) {
    this.p = p; this.tri = tri; this.across = across;
    this.count = tri.length / 3;
    this.n = new Float64Array(tri.length);
    this.area = new Float64Array(this.count);
    for (let t = 0; t < this.count; t++) {
      const c = this.cross(t), l = Math.hypot(c[0], c[1], c[2]);
      this.area[t] = l / 2;
      if (l > 0) for (let k = 0; k < 3; k++) this.n[3 * t + k] = c[k]! / l;
    }
    this.stamp = new Int32Array(p.length / 3);
  }
  at(v: number): V3 { return [this.p[3 * v]!, this.p[3 * v + 1]!, this.p[3 * v + 2]!]; }
  cross(t: number): V3 {
    const p = this.p, a = 3 * this.tri[3 * t]!, b = 3 * this.tri[3 * t + 1]!, c = 3 * this.tri[3 * t + 2]!;
    const ux = p[b]! - p[a]!, uy = p[b + 1]! - p[a + 1]!, uz = p[b + 2]! - p[a + 2]!, vx = p[c]! - p[a]!, vy = p[c + 1]! - p[a + 1]!, vz = p[c + 2]! - p[a + 2]!;
    return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  }
  normal(t: number): V3 { return [this.n[3 * t]!, this.n[3 * t + 1]!, this.n[3 * t + 2]!]; }
  /** The triangles' points, each once. */
  points(tris: Iterable<number>): number[] {
    const m = ++this.mark, out: number[] = [];
    for (const t of tris) for (let k = 0; k < 3; k++) { const v = this.tri[3 * t + k]!; if (this.stamp[v] !== m) { this.stamp[v] = m; out.push(v); } }
    return out;
  }
  /** The plane nearest the points (least squares), facing as `towards`. */
  plane(vs: readonly number[], towards: V3): Plane {
    const p = this.p, c: V3 = [0, 0, 0];
    for (const v of vs) for (let k = 0; k < 3; k++) c[k]! += p[3 * v + k]! / vs.length;
    let xx = 0, xy = 0, xz = 0, yy = 0, yz = 0, zz = 0;
    for (const v of vs) { const x = p[3 * v]! - c[0], y = p[3 * v + 1]! - c[1], z = p[3 * v + 2]! - c[2]; xx += x * x; xy += x * y; xz += x * z; yy += y * y; yz += y * z; zz += z * z; }
    const n = eigen([[xx, xy, xz], [xy, yy, yz], [xz, yz, zz]])[0]!.vector;
    return { at: c, n: dot(n, towards) < 0 ? [-n[0], -n[1], -n[2]] : n };
  }
  off(pl: Plane, v: number): number { const p = this.p; return (p[3 * v]! - pl.at[0]) * pl.n[0] + (p[3 * v + 1]! - pl.at[1]) * pl.n[1] + (p[3 * v + 2]! - pl.at[2]) * pl.n[2]; }
  /** Distance from the cylinder's axis. */
  radial(c: Cyl, v: number): number {
    const x = this.p[3 * v]! - c.at[0], y = this.p[3 * v + 1]! - c.at[1], z = this.p[3 * v + 2]! - c.at[2], h = x * c.axis[0] + y * c.axis[1] + z * c.axis[2];
    return Math.sqrt(Math.max(0, x * x + y * y + z * z - h * h));
  }
  /** The cylinder nearest the points, from a first axis: a circle (Kåsa), then Gauss–Newton on the axis, centre and radius. */
  cylinder(vs: readonly number[], axis0: V3, rounds = 20): Cyl | undefined {
    const p = this.p, m = vs.length;
    if (m < 5) return undefined;
    const c: V3 = [0, 0, 0];
    for (const v of vs) for (let k = 0; k < 3; k++) c[k]! += p[3 * v + k]! / m;
    const frame = (a: V3): [V3, V3] => { const u = unit(cross(a, Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])); return [u, cross(a, u)]; };
    let a = unit(axis0);
    let [u, w] = frame(a);
    let size = 0;
    let suu = 0, sww = 0, suw = 0, b1 = 0, b2 = 0, s2 = 0;
    for (const v of vs) {
      const q: V3 = [p[3 * v]! - c[0], p[3 * v + 1]! - c[1], p[3 * v + 2]! - c[2]], x = dot(q, u), y = dot(q, w), r2 = x * x + y * y;
      size = Math.max(size, Math.hypot(q[0], q[1], q[2]));
      suu += x * x; sww += y * y; suw += x * y; b1 += x * r2; b2 += y * r2; s2 += r2;
    }
    const det = suu * sww - suw * suw;
    if (!(det > 1e-14 * s2 * s2)) return undefined;
    let cx = (b1 * sww - b2 * suw) / (2 * det), cy = (b2 * suu - b1 * suw) / (2 * det), r = Math.sqrt(cx * cx + cy * cy + s2 / m);
    let at: V3 = [0, 1, 2].map((k) => c[k]! + cx * u[k]! + cy * w[k]!) as V3;
    if (!(r < 1e3 * size)) return undefined; // as good as flat
    for (let it = 0; it < rounds; it++) {
      const A = Array.from({ length: 5 }, () => [0, 0, 0, 0, 0]), g = [0, 0, 0, 0, 0];
      for (const v of vs) {
        const q: V3 = [p[3 * v]! - at[0], p[3 * v + 1]! - at[1], p[3 * v + 2]! - at[2]], x = dot(q, u), y = dot(q, w), z = dot(q, a) / size, d = Math.hypot(x, y);
        if (d === 0) continue;
        const J = [-x / d, -y / d, (-x * z) / d, (-y * z) / d, -1], e = d - r;
        for (let i = 0; i < 5; i++) { g[i]! -= J[i]! * e; for (let j = 0; j < 5; j++) A[i]![j]! += (J[i]! * J[j]!) / m; }
      }
      const s = solve(A, g.map((x) => x / m));
      if (!s) return it ? { at, axis: a, r } : undefined; // the points don't fix all of it
      at = [0, 1, 2].map((k) => at[k]! + s[0]! * u[k]! + s[1]! * w[k]!) as V3;
      a = unit([0, 1, 2].map((k) => a[k]! + (s[2]! / size) * u[k]! + (s[3]! / size) * w[k]!) as V3);
      r += s[4]!;
      if (!(r > 0 && r < 1e3 * size)) return undefined;
      [u, w] = frame(a);
      // The point on the axis at the points' middle, so the axis turns about it.
      const h = dot([c[0] - at[0], c[1] - at[1], c[2] - at[2]], a);
      at = [at[0] + h * a[0], at[1] + h * a[1], at[2] + h * a[2]];
      if (Math.abs(s[0]!) + Math.abs(s[1]!) + Math.abs(s[2]!) + Math.abs(s[3]!) + Math.abs(s[4]!) < 1e-12 * size) break;
    }
    return { at, axis: a, r };
  }
}

/** The angle (radians) the directions from the axis cover: a full turn less the widest gap. */
function turned(m: Mesh, c: Cyl, vs: readonly number[]): number {
  const u = unit(cross(c.axis, Math.abs(c.axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])), w = cross(c.axis, u);
  const as = Float64Array.from(vs, (v) => { const q = m.at(v), d: V3 = [q[0] - c.at[0], q[1] - c.at[1], q[2] - c.at[2]]; return Math.atan2(dot(d, w), dot(d, u)); }).sort();
  let gap = as[0]! + 2 * Math.PI - as[as.length - 1]!;
  for (let i = 1; i < as.length; i++) gap = Math.max(gap, as[i]! - as[i - 1]!);
  // A gap no wider than a corner's step is a strip like the others: all the way round.
  return gap <= (MAX_STEP_DEG * Math.PI) / 180 ? 2 * Math.PI : 2 * Math.PI - gap;
}
const bulge = (r: number, angle: number) => (angle >= Math.PI ? r : r * (1 - Math.cos(angle / 2)));

type Region = { tris: number[]; plane?: Plane; cyl?: Cyl; rough?: true };

/** Points 2–4: facets, round faces, what's flat. Returns the regions, and the triangles left over (curved, or scanned). */
function drawn(m: Mesh, q: number): { regions: Region[]; rest: number[] } {
  const tol = 2 * q;
  const facetOf = new Int32Array(m.count).fill(-1);
  const facets: { tris: number[]; n: V3; area: number; plane: Plane }[] = [];
  const order = Uint32Array.from({ length: m.count }, (_, i) => i).sort((a, b) => m.area[b]! - m.area[a]!);
  for (const seed of order) {
    if (facetOf[seed]! >= 0) continue;
    const id = facets.length, n0 = m.normal(seed), tris = [seed];
    facetOf[seed] = id;
    let pl: Plane = { at: [0, 1, 2].map((k) => (m.p[3 * m.tri[3 * seed]! + k]! + m.p[3 * m.tri[3 * seed + 1]! + k]! + m.p[3 * m.tri[3 * seed + 2]! + k]!) / 3) as V3, n: n0 };
    // The seed's own plane is only as good as its shortest height: rounding tilts it, and more so further away.
    let long = 0;
    for (let k = 0; k < 3; k++) { const a = m.at(m.tri[3 * seed + k]!), b = m.at(m.tri[3 * seed + ((k + 1) % 3)]!); long = Math.max(long, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])); }
    let height = (2 * m.area[seed]!) / long, refit = 4;
    for (let i = 0; i < tris.length; i++) {
      for (let k = 0; k < 3; k++) {
        const t = m.across[3 * tris[i]! + k]!;
        if (t < 0 || facetOf[t]! >= 0) continue;
        if (dot(m.normal(t), pl.n) <= 0 && m.area[t]! > 4 * q * long) continue; // folded back
        let ok = true;
        for (let c = 0; c < 3 && ok; c++) {
          const v = m.tri[3 * t + c]!, far = Math.hypot(m.p[3 * v]! - pl.at[0], m.p[3 * v + 1]! - pl.at[1], m.p[3 * v + 2]! - pl.at[2]);
          ok = Math.abs(m.off(pl, v)) <= tol + Math.min((q * far) / height, 4 * tol);
        }
        if (!ok) continue;
        facetOf[t] = id;
        tris.push(t);
        if (tris.length >= refit) {
          refit *= 2;
          const vs = m.points(tris);
          pl = m.plane(vs, n0);
          let lo = Infinity, hi = -Infinity; // its narrowest width in the plane, about
          const e = unit(cross(pl.n, n0[0] ** 2 < 0.5 ? [1, 0, 0] : [0, 1, 0])), f = cross(pl.n, e);
          let lo2 = Infinity, hi2 = -Infinity;
          for (const v of vs) { const x = m.at(v), a = dot(x, e), b = dot(x, f); lo = Math.min(lo, a); hi = Math.max(hi, a); lo2 = Math.min(lo2, b); hi2 = Math.max(hi2, b); }
          height = Math.max(height, Math.min(hi - lo, hi2 - lo2) / 2);
        }
      }
    }
    let area = 0;
    const sum: V3 = [0, 0, 0];
    for (const t of tris) { area += m.area[t]!; for (let k = 0; k < 3; k++) sum[k]! += m.n[3 * t + k]! * m.area[t]!; }
    facets.push({ tris, n: unit(sum), area, plane: pl });
  }

  /** A facet's neighbours: the facet, and the points of the side they share. */
  const around = (f: number, on: (g: number, a: number, b: number) => void) => {
    for (const t of facets[f]!.tris) for (let k = 0; k < 3; k++) {
      const o = m.across[3 * t + k]!;
      if (o >= 0 && facetOf[o] !== f) on(facetOf[o]!, m.tri[3 * t + k]!, m.tri[3 * t + ((k + 1) % 3)]!);
    }
  };
  const smooth = (f: number, g: number) => dot(facets[f]!.n, facets[g]!.n) > COS_STEP;

  const taken = new Uint8Array(facets.length);
  const regions: Region[] = [];
  const cylTol = tol; // the strips' edges are written with the same rounding
  /** Does this facet lie on the cylinder as a strip does: nothing outside it, its two outermost edges on it? */
  const strip = (c: Cyl, f: number, side: number, t: number): boolean => {
    const { tris, n } = facets[f]!;
    if (Math.abs(dot(n, c.axis)) > 0.5) return false; // an end face: its outline is on the cylinder too
    const vs = m.points(tris);
    const e = unit(cross(c.axis, n));
    let lo = Infinity, hi = -Infinity;
    const along = vs.map((v) => { const x = m.at(v), d = (x[0] - c.at[0]) * e[0] + (x[1] - c.at[1]) * e[1] + (x[2] - c.at[2]) * e[2]; if (d < lo) lo = d; if (d > hi) hi = d; return d; });
    if (hi - lo > 2 * c.r * Math.sin(((MAX_STEP_DEG / 2) * Math.PI) / 180) + t) return false;
    let away = 0;
    for (let i = 0; i < vs.length; i++) {
      const d = m.radial(c, vs[i]!) - c.r;
      if (d > t) return false;
      if ((along[i]! - lo <= t || hi - along[i]! <= t) && d < -t) return false;
      const x = m.at(vs[i]!);
      away += (x[0] - c.at[0]) * n[0] + (x[1] - c.at[1]) * n[1] + (x[2] - c.at[2]) * n[2];
    }
    return Math.sign(away) === side;
  };
  /** A strip's points on its two long sides: on the round itself, where a cut's points may be in the middle of a strip. */
  const longSides = (fs: readonly number[], axis: V3, t: number): number[] => {
    const s = new Set<number>();
    for (const f of fs) {
      const e = unit(cross(axis, facets[f]!.n)), vs = m.points(facets[f]!.tris);
      let lo = Infinity, hi = -Infinity;
      const d = vs.map((v) => { const x = dot(m.at(v), e); if (x < lo) lo = x; if (x > hi) hi = x; return x; });
      vs.forEach((v, i) => { if (d[i]! - lo <= t || hi - d[i]! <= t) s.add(v); });
    }
    return [...s];
  };
  /** Two strips of one cylinder meet along a line parallel to its axis. */
  const along = (c: Cyl, a: number, b: number, t: number) => {
    const p = m.at(a), q2 = m.at(b), d: V3 = [q2[0] - p[0], q2[1] - p[1], q2[2] - p[2]], h = dot(d, c.axis);
    return Math.hypot(d[0] - h * c.axis[0], d[1] - h * c.axis[1], d[2] - h * c.axis[2]) <= t;
  };
  const growRound = (from: number[], c0: Cyl, side: number, t: number, refine: boolean): { fs: number[]; c: Cyl } => {
    let c = c0, refit = 3;
    const fs = from.slice(), inIt = new Set(from), no = new Set<number>();
    for (let i = 0; i < fs.length; i++) {
      around(fs[i]!, (g, a, b) => {
        if (taken[g] || inIt.has(g) || no.has(g) || !smooth(fs[i]!, g) || !along(c, a, b, t)) return;
        if (!strip(c, g, side, t)) { no.add(g); return; }
        inIt.add(g);
        fs.push(g);
        if (refine && fs.length >= refit) {
          refit *= 2;
          c = m.cylinder(longSides(fs, c.axis, t), c.axis) ?? c;
          no.clear();
        }
      });
    }
    return { fs, c };
  };
  /**
   * Point 4 for a round: over most of the strips' ends (the sides across the axis) it goes on smoothly into facets that
   * together are larger. So a slice of a ball or a bent tube; a fillet's ends meet a corner's small facets, and its
   * long sides, where it meets the flats it joins, aren't asked.
   */
  const goesOn = (fs: readonly number[], c: Cyl, t: number, share = 1): boolean => {
    const inIt = new Set(fs), seen = new Set<number>();
    let ends = 0, on = 0, next = 0, own = 0;
    for (const f of fs) {
      own += facets[f]!.area;
      for (const tr of facets[f]!.tris) for (let k = 0; k < 3; k++) {
        const o = m.across[3 * tr + k]!, g = o >= 0 ? facetOf[o]! : -1;
        if (g >= 0 && inIt.has(g)) continue;
        const a = m.tri[3 * tr + k]!, b = m.tri[3 * tr + ((k + 1) % 3)]!;
        if (along(c, a, b, t)) continue;
        const p = m.at(a), r = m.at(b), l = Math.hypot(p[0] - r[0], p[1] - r[1], p[2] - r[2]);
        ends += l;
        if (g >= 0 && !taken[g] && smooth(f, g)) { on += l; if (!seen.has(g)) { seen.add(g); next += facets[g]!.area; } }
      }
    }
    return on > ends / 2 && next > share * own;
  };
  /**
   * A flat with the first strip of a rounded corner at each end: any two equal strips beside a flat lie on one circle with
   * it, a huge one. A round's own strips are about as wide as each other, so one much wider than the middle one is a flat
   * (Niulang 0248: a 60 x 40 plate with rounded corners had four rounds of radius 130 to 210 mm for sides).
   */
  const widthOf = (f: number, c: Cyl): number => { const e = unit(cross(c.axis, facets[f]!.n)); let lo = Infinity, hi = -Infinity; for (const v of m.points(facets[f]!.tris)) { const d = dot(m.at(v), e); if (d < lo) lo = d; if (d > hi) hi = d; } return hi - lo; };
  const uneven = (fs: readonly number[], c: Cyl): boolean => {
    const w = fs.map((f) => widthOf(f, c)).sort((a, b) => a - b);
    if (w[w.length - 1]! > MAX_UNEVEN * w[w.length >> 1]!) return true;
    if (fs.length !== 3) return false;
    // Three strips of like widths: the outer ones may still be the first of two corners, with a short flat between. Then the
    // next strip out is as wide as they are, and turns more from them than they do from the flat (twice as much, drawn evenly).
    const turn = (f: number, g: number) => Math.acos(Math.min(1, dot(facets[f]!.n, facets[g]!.n)));
    const middle = fs.find((f) => { const by = new Set<number>(); around(f, (g) => { if (fs.includes(g)) by.add(g); }); return by.size === 2; });
    if (middle === undefined) return false;
    return fs.some((f) => {
      if (f === middle) return false;
      const own = widthOf(f, c), step = turn(middle, f);
      let corner = false;
      around(f, (g, p, q) => { if (!corner && !fs.includes(g) && smooth(f, g) && along(c, p, q, 2 * cylTol) && turn(f, g) > 1.25 * step && Math.abs(widthOf(g, c) - own) < 0.2 * own) corner = true; });
      return corner;
    });
  };
  const curved = new Uint8Array(facets.length);
  const byArea = facets.map((_, i) => i).sort((a, b) => facets[b]!.area - facets[a]!.area);
  for (const f of byArea) {
    if (taken[f] || curved[f]) continue;
    const near = new Set<number>();
    around(f, (g) => { if (!taken[g] && smooth(f, g)) near.add(g); });
    if (near.size > 64) continue; // a flat area with a jagged rim, no strip
    for (const g of near) {
      const axis = cross(facets[f]!.n, facets[g]!.n);
      if (Math.hypot(...axis) < 1e-6) continue;
      const c0 = m.cylinder(longSides([f, g], unit(axis), 2 * cylTol), axis, 6);
      if (!c0) continue;
      const x = m.at(m.tri[3 * facets[f]!.tris[0]!]!);
      const side = Math.sign((x[0] - c0.at[0]) * facets[f]!.n[0] + (x[1] - c0.at[1]) * facets[f]!.n[1] + (x[2] - c0.at[2]) * facets[f]!.n[2]);
      // Two strips place it only roughly: grown loosely, fitted again as it grows, then once more within the tolerance.
      if (!strip(c0, f, side, 8 * cylTol) || !strip(c0, g, side, 8 * cylTol)) continue;
      if (goesOn([f, g], c0, 8 * cylTol, 0.5)) continue; // most of a ball or a free shape stops here
      const loose = growRound([f, g], c0, side, 8 * cylTol, true);
      if (loose.fs.length < 3) continue;
      const c1 = m.cylinder(longSides(loose.fs, loose.c.axis, 2 * cylTol), loose.c.axis);
      if (!c1 || !strip(c1, f, side, 2 * cylTol)) continue;
      const strict = growRound([f], c1, side, 2 * cylTol, false);
      if (strict.fs.length < 3) continue;
      const c = m.cylinder(longSides(strict.fs, c1.axis, 2 * cylTol), c1.axis) ?? c1;
      if (uneven(strict.fs, c)) continue;
      if (bulge(c.r, turned(m, c, m.points(strict.fs.flatMap((h) => facets[h]!.tris)))) < MIN_BULGE * cylTol) continue;
      if (goesOn(strict.fs, c, 2 * cylTol)) { for (const h of strict.fs) curved[h] = 1; break; }
      for (const h of strict.fs) taken[h] = 1;
      regions.push({ tris: strict.fs.flatMap((h) => facets[h]!.tris), cyl: c });
      break;
    }
  }
  const rest: number[] = [];
  facets.forEach((fc, f) => {
    if (taken[f]) return;
    let all = 0, on = 0, nearArea = 0;
    const seen = new Set<number>();
    for (const t of fc.tris) for (let k = 0; k < 3; k++) {
      const o = m.across[3 * t + k]!;
      if (o >= 0 && facetOf[o] === f) continue;
      const a = m.at(m.tri[3 * t + k]!), b = m.at(m.tri[3 * t + ((k + 1) % 3)]!), l = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      all += l;
      const g = o >= 0 ? facetOf[o]! : -1;
      if (g >= 0 && !taken[g] && smooth(f, g)) { on += l; if (!seen.has(g)) { seen.add(g); nearArea += facets[g]!.area; } }
    }
    if (on > all / 2 && nearArea > fc.area) for (const t of fc.tris) rest.push(t);
    else regions.push({ tris: fc.tris, plane: fc.tris.length > 1 ? m.plane(m.points(fc.tris), fc.n) : fc.plane });
  });
  return { regions, rest };
}

/**
 * On a scan a few triangles lie on one plane by chance: where more than half of the object is neither flat nor round
 * as drawn, a drawn flat that is no larger than the smallest scanned area kept, and over most of its outline goes on
 * smoothly (a drawn face there has a sharp edge: a cone's end) or is hardly larger than a triangle, goes back to be read with the rest.
 */
function chance(m: Mesh, d: { regions: Region[]; rest: number[] }): void {
  if (d.rest.length < MIN_SCANNED) return;
  const areaOf = (ts: readonly number[]) => ts.reduce((s, t) => s + m.area[t]!, 0);
  const rest = areaOf(d.rest), all = m.area.reduce((s, a) => s + a, 0);
  if (rest <= all / 2) return;
  const least = (MIN_SCANNED * rest) / d.rest.length;
  d.regions = d.regions.filter((r) => {
    if (!r.plane || r.tris.length >= MIN_SCANNED || areaOf(r.tris) > least) return true;
    const own = new Set(r.tris);
    let all = 0, on = 0;
    for (const t of r.tris) for (let k = 0; k < 3; k++) {
      const o = m.across[3 * t + k]!;
      if (o >= 0 && own.has(o)) continue;
      const a = m.at(m.tri[3 * t + k]!), b = m.at(m.tri[3 * t + ((k + 1) % 3)]!), l = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      all += l;
      if (o >= 0 && dot(m.normal(t), m.normal(o)) > COS_STEP) on += l;
    }
    if (on <= all / 2 && areaOf(r.tris) > (4 * least) / MIN_SCANNED) return true;
    for (const t of r.tris) d.rest.push(t);
    return false;
  });
}

/** Point 5: flat areas and rounds in what is left, within the mesh's own noise. */
function scanned(m: Mesh, rest: number[], q: number): { regions: Region[]; rest: number[]; noise?: number } {
  if (rest.length < MIN_SCANNED) return { regions: [], rest };
  const free = new Uint8Array(m.count);
  for (const t of rest) free[t] = 1;
  // A point's neighbours, from the free triangles only; points on another triangle are left out.
  const nv = m.p.length / 3;
  const use = new Uint8Array(nv).fill(1);
  for (let t = 0; t < m.count; t++) for (let k = 0; k < 3; k++) if (!free[t] || m.across[3 * t + k]! < 0) { use[m.tri[3 * t + k]!] = 0; if (free[t]) use[m.tri[3 * t + ((k + 1) % 3)]!] = 0; }
  const start = new Uint32Array(nv + 1);
  for (const t of rest) for (let k = 0; k < 3; k++) start[m.tri[3 * t + k]! + 1]!++;
  for (let i = 0; i < nv; i++) start[i + 1]! += start[i]!;
  const fill = start.slice(), ofPoint = new Uint32Array(3 * rest.length);
  for (const t of rest) for (let k = 0; k < 3; k++) ofPoint[fill[m.tri[3 * t + k]!]!++] = t;
  // Around a point, two rings of neighbours: how far they are from the curved surface (a quadric) nearest them, so the
  // shape's own curving isn't taken for noise. The median, so the few that lie across a corner don't count.
  const errs: number[] = [];
  const step = Math.max(1, Math.floor(nv / 5000));
  for (let v = 0; v < nv; v += step) {
    const ring = new Set<number>([v]);
    let ok = use[v]! && start[v + 1]! > start[v]!;
    for (const w of ok ? m.points(ofPoint.subarray(start[v]!, start[v + 1]!)) : []) {
      if (!use[w]) ok = 0;
      if (ok) for (const x of m.points(ofPoint.subarray(start[w]!, start[w + 1]!))) ring.add(x);
    }
    if (!ok || ring.size < 12 || ring.size > 200) continue;
    const vs = [...ring], pl = m.plane(vs, [0, 0, 1]), e = unit(cross(pl.n, Math.abs(pl.n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])), f = cross(pl.n, e);
    const pts = vs.map((w) => { const x = m.at(w), d: V3 = [x[0] - pl.at[0], x[1] - pl.at[1], x[2] - pl.at[2]]; return [dot(d, e), dot(d, f), dot(d, pl.n)] as V3; });
    const size = Math.max(...pts.map((x) => Math.hypot(x[0], x[1])));
    const rows = pts.map(([x, y]) => { const a = x / size, b = y / size; return [1, a, b, a * a, a * b, b * b]; });
    const A = Array.from({ length: 6 }, (_, i) => Array.from({ length: 6 }, (_, j) => rows.reduce((q2, w) => q2 + w[i]! * w[j]!, 0) / rows.length));
    const c = solve(A, Array.from({ length: 6 }, (_, i) => rows.reduce((q2, w, k) => q2 + w[i]! * pts[k]![2], 0) / rows.length));
    if (c) errs.push(Math.sqrt(rows.reduce((q2, w, k) => q2 + (pts[k]![2] - w.reduce((z, x, i) => z + x * c[i]!, 0)) ** 2, 0) / (rows.length - 6)));
  }
  if (errs.length < 20) return { regions: [], rest };
  errs.sort((a, b) => a - b);
  const noise = Math.max(errs[errs.length >> 1]!, q);
  const tol = NOISE_BAND * noise;

  // Normals smoothed over a point's triangles, twice: one triangle's own is mostly noise.
  const smoothed = new Float64Array(3 * m.count);
  {
    let cur = m.n;
    for (let pass = 0; pass < 3; pass++) {
      const vn = new Float64Array(3 * nv);
      for (const t of rest) for (let k = 0; k < 3; k++) { const v = m.tri[3 * t + k]!; for (let c = 0; c < 3; c++) vn[3 * v + c]! += cur[3 * t + c]! * (pass ? 1 : m.area[t]!); }
      for (const t of rest) {
        const n: V3 = [0, 0, 0];
        for (let k = 0; k < 3; k++) { const v = 3 * m.tri[3 * t + k]!, l = Math.hypot(vn[v]!, vn[v + 1]!, vn[v + 2]!) || 1; for (let c = 0; c < 3; c++) n[c]! += vn[v + c]! / l; }
        const u = unit(n);
        for (let c = 0; c < 3; c++) smoothed[3 * t + c] = u[c]!;
      }
      cur = smoothed.slice();
    }
  }
  const sn = (t: number): V3 => [smoothed[3 * t]!, smoothed[3 * t + 1]!, smoothed[3 * t + 2]!];
  const stamp = new Int32Array(m.count);
  let mark = 0;
  const grow = (seed: readonly number[], ok: (t: number) => boolean, refit?: (tris: number[]) => void): number[] => {
    const id = ++mark, out: number[] = [];
    for (const t of seed) if (stamp[t] !== id && ok(t)) { stamp[t] = id; out.push(t); }
    let next = Math.max(64, 2 * out.length);
    for (let i = 0; i < out.length; i++) for (let k = 0; k < 3; k++) {
      const t = m.across[3 * out[i]! + k]!;
      if (t < 0 || !free[t] || stamp[t] === id || !ok(t)) continue;
      stamp[t] = id;
      out.push(t);
      if (refit && out.length >= next) { next *= 2; refit(out); }
    }
    return out;
  };
  const patch = (seed: number, size: number, ok: (t: number) => boolean = () => true) => {
    const id = ++mark, out = [seed];
    stamp[seed] = id;
    for (let i = 0; i < out.length && out.length < size; i++) for (let k = 0; k < 3; k++) { const t = m.across[3 * out[i]! + k]!; if (t >= 0 && free[t] && stamp[t] !== id && ok(t)) { stamp[t] = id; out.push(t); } }
    return out;
  };
  /** Is what's left over noise: about as large as the noise measured, and not alike from one point to the next? */
  const looksLikeNoise = (tris: readonly number[], err: (v: number) => number): boolean => {
    let s = 0, n = 0, pair = 0, pn = 0;
    for (const v of m.points(tris)) { const e = err(v); s += e * e; n++; }
    for (const t of tris) for (let k = 0; k < 3; k++) { pair += err(m.tri[3 * t + k]!) * err(m.tri[3 * t + ((k + 1) % 3)]!); pn++; }
    const v = s / n;
    return Math.sqrt(v) <= MOST_NOISE * noise && (v <= (q / 10) ** 2 || pair / pn / v <= MAX_LIKENESS);
  };
  const near = (n: V3, t: number) => dot(sn(t), n) > COS_STEP;
  let left = SEARCH * rest.length + 1e6;
  const tried = new Uint8Array(m.count);
  const regions: Region[] = [];
  const take = (r: Region) => { r.rough = true; for (const t of r.tris) free[t] = 0; regions.push(r); };

  // Flattest first: how much the smoothed normals around a triangle agree.
  const flat = new Float64Array(m.count);
  for (const t of rest) { let f = 0; for (let k = 0; k < 3; k++) { const o = m.across[3 * t + k]!; f += o >= 0 && free[o] ? 1 - dot(sn(t), sn(o)) : 1; } flat[t] = f; }
  const order = Uint32Array.from(rest).sort((a, b) => flat[a]! - flat[b]!);
  for (const kind of ["plane", "cylinder"] as const) {
    tried.fill(0);
    for (const seed of order) {
      if (!free[seed] || tried[seed]) continue;
      if (left < 0) break;
      if (kind === "plane") {
        const p0 = patch(seed, MIN_SCANNED / 2);
        for (const t of p0) tried[t] = 1;
        if (p0.length < MIN_SCANNED / 2) continue;
        let pl = m.plane(m.points(p0), sn(seed));
        const ok = (t: number) => near(pl.n, t) && [0, 1, 2].every((k) => Math.abs(m.off(pl, m.tri[3 * t + k]!)) <= tol);
        grow([seed], ok, (ts) => { pl = m.plane(m.points(ts), pl.n); });
        const got = grow([seed], ok);
        left -= 3 * got.length + p0.length;
        if (got.length < MIN_SCANNED || got.reduce((s, t) => s + m.area[t]!, 0) < (MIN_BULGE * tol) ** 2) continue;
        pl = m.plane(m.points(got), pl.n);
        if (looksLikeNoise(got, (v) => m.off(pl, v))) take({ tris: got, plane: pl });
      } else {
        // As much around the seed as turns enough to tell a cylinder: its normals cover a plane, the axis is across it.
        const n0 = sn(seed);
        const p0 = patch(seed, 2000, (t) => dot(sn(t), n0) > COS_STEP);
        for (const t of p0.slice(0, 5 * MIN_SCANNED)) tried[t] = 1; // so a large free shape is asked in a few thousand places, not at every triangle
        if (p0.length < MIN_SCANNED) continue;
        const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
        for (const t of p0) { const n = sn(t); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) M[i]![j]! += n[i]! * n[j]!; }
        const some = m.points(p0), every = Math.ceil(some.length / 300); // a first guess needs no more points
        let c = m.cylinder(some.filter((_, i) => i % every === 0), eigen(M)[0]!.vector, 8);
        if (!c) continue;
        const out = (t: number): V3 => { const x = m.at(m.tri[3 * t]!), d: V3 = [x[0] - c!.at[0], x[1] - c!.at[1], x[2] - c!.at[2]], h = dot(d, c!.axis); return unit([d[0] - h * c!.axis[0], d[1] - h * c!.axis[1], d[2] - h * c!.axis[2]]); };
        const side = Math.sign(dot(out(seed), n0));
        const ok = (t: number) => dot(out(t), sn(t)) * side > COS_STEP && [0, 1, 2].every((k) => Math.abs(m.radial(c!, m.tri[3 * t + k]!) - c!.r) <= tol);
        grow([seed], ok, (ts) => { c = m.cylinder(m.points(ts), c!.axis) ?? c; });
        const got = grow([seed], ok);
        left -= 3 * got.length + 5 * p0.length;
        if (got.length < MIN_SCANNED) continue;
        const vs = m.points(got);
        c = m.cylinder(vs, c.axis) ?? c;
        if (bulge(c.r, turned(m, c, vs)) >= MIN_BULGE * tol && looksLikeNoise(got, (v) => m.radial(c!, v) - c!.r)) take({ tris: got, cyl: c });
      }
    }
  }
  return { regions, rest: rest.filter((t) => free[t]), noise };
}

/** An axis has no direction of its own: pointing the same way every time (as Niulang's faces.ts `canonical`). */
function sameWay(a: V3): V3 {
  let k = 0;
  for (let i = 1; i < 3; i++) if (Math.abs(a[i]!) > Math.abs(a[k]!) + 1e-9) k = i;
  return (a[k]! < 0 ? [-a[0] + 0, -a[1] + 0, -a[2] + 0] : [a[0] + 0, a[1] + 0, a[2] + 0]) as V3;
}

function fitOf(m: Mesh, r: Region): MeshFit {
  let area = 0;
  const c: V3 = [0, 0, 0], lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity];
  const vs = m.points(r.tris);
  for (const t of r.tris) { const a = m.area[t]!; area += a; for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) c[k]! += (m.p[3 * m.tri[3 * t + j]! + k]! * a) / 3; }
  for (const v of vs) for (let k = 0; k < 3; k++) { const x = m.p[3 * v + k]!; if (x < lo[k]!) lo[k] = x; if (x > hi[k]!) hi[k] = x; }
  let centroid: V3 = area > 0 ? [c[0] / area, c[1] / area, c[2] / area] : m.at(vs[0]!);
  const errors = (e: (v: number) => number) => { let max = 0, s = 0; for (const v of vs) { const x = Math.abs(e(v)); if (x > max) max = x; s += x * x; } return { max, rms: Math.sqrt(s / vs.length), triangles: r.tris.length, ...(r.rough ? { rough: true as const } : {}) }; };
  const base = { area, centroid, bbox: [lo, hi] as [V3, V3] };
  if (r.plane) {
    const pl = r.plane, d = dot([centroid[0] - pl.at[0], centroid[1] - pl.at[1], centroid[2] - pl.at[2]], pl.n);
    centroid = [centroid[0] - d * pl.n[0], centroid[1] - d * pl.n[1], centroid[2] - d * pl.n[2]]; // on the plane itself
    return { ...base, surface: "plane", centroid, normal: pl.n.map((x) => x + 0) as V3, axisPoint: centroid, fit: errors((v) => m.off(pl, v)) };
  }
  if (r.cyl) {
    const { at, r: radius } = r.cyl, axis = sameWay(r.cyl.axis);
    const h = dot([centroid[0] - at[0], centroid[1] - at[1], centroid[2] - at[2]], axis);
    const axisPoint: V3 = [at[0] + h * axis[0], at[1] + h * axis[1], at[2] + h * axis[2]];
    let out = 0; // the triangles face away from the axis (a shaft), or to it (a hole)
    for (const t of r.tris) { const x = m.at(m.tri[3 * t]!); out += m.area[t]! * dot(m.normal(t), [x[0] - axisPoint[0], x[1] - axisPoint[1], x[2] - axisPoint[2]]); }
    let s0 = Infinity, s1 = -Infinity;
    for (const v of vs) { const x = m.at(v), t = dot([x[0] - axisPoint[0], x[1] - axisPoint[1], x[2] - axisPoint[2]], axis); if (t < s0) s0 = t; if (t > s1) s1 = t; }
    return { ...base, surface: "cylinder", axis, radius, axisPoint, span: [s0, s1], hollow: out < 0, fit: errors((v) => m.radial(r.cyl!, v) - radius) };
  }
  return { ...base, surface: "other" };
}

/**
 * One object: its triangles in face order, corner points per face (so a face shades as one, and a sharp side stays
 * sharp), each with the normal of the triangles it meets smoothly.
 */
function build(m: Mesh, regions: Region[], name: string): OcctMesh & { brep_faces: MeshFace[] } {
  const total = regions.reduce((s, r) => s + r.tris.length, 0);
  const index = new Uint32Array(3 * total), pos: number[] = [], nrm: number[] = [];
  const faces: MeshFace[] = [];
  const regionOf = new Int32Array(m.count).fill(-1);
  regions.forEach((r, i) => { for (const t of r.tris) regionOf[t] = i; });
  // Corners around a point that meet smoothly, as one: union–find over a triangle's corners across smooth sides.
  const up = new Uint32Array(3 * m.count);
  for (let i = 0; i < up.length; i++) up[i] = i;
  const find = (i: number) => { while (up[i] !== i) { up[i] = up[up[i]!]!; i = up[i]!; } return i; };
  for (let t = 0; t < m.count; t++) for (let k = 0; k < 3; k++) {
    const o = m.across[3 * t + k]!;
    if (o < t || regionOf[o] !== regionOf[t]) continue;
    if (!regions[regionOf[t]!]!.plane && dot(m.normal(t), m.normal(o)) <= COS_STEP) continue;
    for (const v of [m.tri[3 * t + k]!, m.tri[3 * t + ((k + 1) % 3)]!]) {
      const a = [0, 1, 2].find((c) => m.tri[3 * t + c] === v)!, b = [0, 1, 2].find((c) => m.tri[3 * o + c] === v)!;
      up[find(3 * o + b)] = find(3 * t + a);
    }
  }
  const sum = new Float64Array(9 * m.count);
  for (let t = 0; t < m.count; t++) for (let k = 0; k < 3; k++) { const r = 3 * find(3 * t + k); for (let c = 0; c < 3; c++) sum[r + c]! += m.n[3 * t + c]! * m.area[t]!; }
  const out = new Int32Array(3 * m.count).fill(-1);
  let at = 0;
  regions.forEach((r, i) => {
    const onRim = (t: number) => [0, 1, 2].some((k) => { const o = m.across[3 * t + k]!; return o < 0 || regionOf[o] !== i; });
    const rim = r.tris.filter(onRim), inner = r.tris.filter((t) => !onRim(t));
    const first = at;
    for (const t of [...rim, ...inner]) {
      for (let k = 0; k < 3; k++) {
        const c = find(3 * t + k);
        if (out[c]! < 0) {
          out[c] = pos.length / 3;
          const v = 3 * m.tri[3 * t + k]!, n = unit([sum[3 * c]!, sum[3 * c + 1]!, sum[3 * c + 2]!]);
          pos.push(m.p[v]!, m.p[v + 1]!, m.p[v + 2]!);
          nrm.push(n[0], n[1], n[2]);
        }
        index[3 * at + k] = out[c]!;
      }
      at++;
    }
    faces.push({ first, last: at - 1, rim: rim.length, fit: fitOf(m, r) });
  });
  return { name, attributes: { position: { array: Float32Array.from(pos) }, normal: { array: Float32Array.from(nrm) } }, index: { array: index }, brep_faces: faces };
}

/** The regions as the object's faces: at most `most` flat and round ones, the largest; the others join what is neither. */
function largest(m: Mesh, regions: Region[], rest: number[], most: number): Region[] {
  if (regions.length > most) {
    const area = regions.map((r) => r.tris.reduce((s, t) => s + m.area[t]!, 0));
    const keep = new Set(regions.map((_, i) => i).sort((a, b) => area[b]! - area[a]!).slice(0, most));
    rest = rest.slice();
    regions.forEach((r, i) => { if (!keep.has(i)) for (const t of r.tris) rest.push(t); });
    regions = regions.filter((_, i) => keep.has(i));
  }
  return rest.length ? [...regions, { tris: rest }] : regions;
}

/** An open shell's sides, added up as vectors, are no more than this part of its area: only small holes, so which way it faces is known. A choice. */
const NEARLY_CLOSED = 0.05;
/** Shells are looked for inside this many of the largest others (many small ones would take the square of their number). */
const MOST_SHELLS = 1000;

/**
 * The triangles that face in and should face out. Shell by shell (what hangs together): one that encloses a negative
 * volume is inside out, and so is all that lies in its box; one inside another's box that faces in is that one's hollow
 * and stays. A shell with a few holes in it is judged too; an open sheet can't be, and stays as the file has it.
 */
function insideOut(m: Mesh): number[] {
  const of = new Int32Array(m.count).fill(-1);
  const shells: { tris: number[]; vol: number; box: number; lo: V3; hi: V3 }[] = [];
  for (let seed = 0; seed < m.count; seed++) {
    if (of[seed]! >= 0) continue;
    const tris = [seed], lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity], sum: V3 = [0, 0, 0];
    of[seed] = seed;
    let area = 0, mixed = false;
    for (let i = 0; i < tris.length; i++) {
      const t = tris[i]!, c = m.cross(t);
      area += m.area[t]!;
      for (let k = 0; k < 3; k++) {
        sum[k]! += c[k]! / 2;
        const v = m.tri[3 * t + k]!, o = m.across[3 * t + k]!;
        for (let j = 0; j < 3; j++) { const x = m.p[3 * v + j]!; if (x < lo[j]!) lo[j] = x; if (x > hi[j]!) hi[j] = x; }
        if (o < 0) continue;
        // The neighbour has this side the other way round, unless one of the two faces in.
        const b = m.tri[3 * t + ((k + 1) % 3)]!;
        if ([0, 1, 2].some((j) => m.tri[3 * o + j] === v && m.tri[3 * o + ((j + 1) % 3)] === b)) mixed = true;
        if (of[o]! < 0) { of[o] = seed; tris.push(o); }
      }
    }
    if (mixed || Math.hypot(sum[0], sum[1], sum[2]) > NEARLY_CLOSED * area) continue;
    const mid: V3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
    let vol = 0;
    for (const t of tris) { const p = m.at(m.tri[3 * t]!); vol += dot([p[0] - mid[0], p[1] - mid[1], p[2] - mid[2]], m.cross(t)) / 6; }
    shells.push({ tris, vol, box: (hi[0] - lo[0]) * (hi[1] - lo[1]) * (hi[2] - lo[2]), lo, hi });
  }
  if (!shells.some((s) => s.vol < 0)) return [];
  shells.sort((a, b) => b.box - a.box);
  const outer: typeof shells = [], turn: number[] = [];
  for (const s of shells) {
    const around = outer.find((o) => [0, 1, 2].every((k) => o.lo[k]! <= s.lo[k]! && o.hi[k]! >= s.hi[k]!));
    if (!around && outer.length < MOST_SHELLS) outer.push(s);
    if ((around ?? s).vol < 0) for (const t of s.tris) turn.push(t);
  }
  return turn;
}

/** What a triangle file holds, as the reading a STEP gives, with every flat area and round face found and fitted. */
export function meshBody(raw: readonly RawMesh[]): MeshBody {
  const meshes: MeshBody["meshes"] = [];
  const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity];
  let triangles = 0, dropped = 0, open = 0, bad = 0, volume = 0, area = 0, faces = 0, noise: number | undefined;
  for (const r of raw) {
    let most = 0;
    // Only points a triangle uses: a stray one far away would make the rounding, so the welding, coarser than the part.
    for (const i of r.index) for (let k = 0; k < 3; k++) { const a = Math.abs(r.position[3 * i + k]!); if (a > most) most = a; }
    const q = Math.max(ROUNDING * most, 1e-9);
    const w = weld(r.position, q);
    const keep = new Uint32Array(r.index.length);
    let n = 0;
    for (let i = 0; i < r.index.length; i += 3) {
      const a = w.of[r.index[i]!]!, b = w.of[r.index[i + 1]!]!, c = w.of[r.index[i + 2]!]!;
      if (a === b || b === c || a === c) { dropped++; continue; }
      keep[n++] = a; keep[n++] = b; keep[n++] = c;
    }
    if (!n) continue;
    const tri = keep.slice(0, n);
    const s = sides(tri);
    const m0 = new Mesh(w.points, tri, s.across);
    let m = m0;
    const turn = insideOut(m0);
    if (turn.length) {
      for (const t of turn) { const x = tri[3 * t + 1]!; tri[3 * t + 1] = tri[3 * t + 2]!; tri[3 * t + 2] = x; }
      m = new Mesh(w.points, tri, sides(tri).across);
    }
    let vol = 0;
    for (let t = 0; t < m.count; t++) { const x = m.cross(t), p = m.at(tri[3 * t]!); vol += dot(p, x) / 6; }
    open += s.open;
    bad += s.bad;
    volume += vol;
    triangles += m.count;
    for (let t = 0; t < m.count; t++) area += m.area[t]!;
    for (const v of tri) for (let k = 0; k < 3; k++) { const x = w.points[3 * v + k]!; if (x < lo[k]!) lo[k] = x; if (x > hi[k]!) hi[k] = x; }
    const d = drawn(m, q);
    chance(m, d);
    const sc = scanned(m, d.rest, q);
    if (sc.noise !== undefined) noise = Math.max(noise ?? 0, sc.noise);
    const regions = largest(m, [...d.regions, ...sc.regions], sc.rest, Math.max(0, MAX_FACES - faces));
    faces += regions.length;
    meshes.push(build(m, regions, r.name));
  }
  if (!meshes.length) throw new Error("The file's triangles have no area.");
  return {
    success: true,
    root: { name: "", meshes: meshes.map((_, i) => i), children: [] },
    meshes,
    about: { triangles, dropped, closed: !open && !bad, openSides: open, badSides: bad, ...(!open && !bad ? { volume } : {}), area, bbox: [lo, hi], ...(noise !== undefined ? { noise } : {}) },
  };
}

/** The faces a mesh body has, in words: "6 flat areas, 2 round". */
export function facesFound(b: Pick<MeshBody, "meshes">): { flat: number; round: number; other: number } {
  const all = b.meshes.flatMap((m) => m.brep_faces);
  return { flat: all.filter((f) => f.fit.surface === "plane").length, round: all.filter((f) => f.fit.surface === "cylinder").length, other: all.filter((f) => f.fit.surface === "other").length };
}
