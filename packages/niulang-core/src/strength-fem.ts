/**
 * The arithmetic of the strength simulation (Niulang 0251): reading Gmsh's mesh, finding the part's faces on it again,
 * the loads as forces on its points, whether the part is held at all, the CalculiX deck, and reading the answer back.
 * Portable (Zhinü D0019): no files, no programs; kb-niulang's strength.ts runs Gmsh and CalculiX.
 *
 * **Units**, everywhere here: mm, N, MPa (N/mm²), tonne/mm³ for density, mm/s² for gravity. They fit together:
 * 1 N = 1 tonne·mm/s². Nothing here converts except `densityTonne`.
 *
 * **Elements**: second-order tetrahedra (Gmsh type 11, CalculiX C3D10). First-order ones are far too stiff in bending.
 */
import type { FaceFit, StepFace, StepMesh } from "./faces.ts";
import type { Vec3 } from "./format.ts";
import { add, cross, dot, len, norm, scale, sub } from "./geom.ts";

/** Standard gravity, mm/s² (exactly 9.80665 m/s², 3rd CGPM, 1901). */
export const GRAVITY = 9806.65;
/** g/cm³ → tonne/mm³. */
export const densityTonne = (gPerCm3: number) => gPerCm3 * 1e-9;

export interface TetMesh {
  /** mm, three per point. */
  nodes: Float64Array;
  /** Ten points per element, in CalculiX's order (corners, then 1-2, 2-3, 3-1, 1-4, 2-4, 3-4). */
  tets: Int32Array;
  /** Six points per boundary triangle (corners, then 1-2, 2-3, 3-1). */
  tris: Int32Array;
  /** Gmsh's surface number of each boundary triangle. */
  triSurface: Int32Array;
}

/** Gmsh 4.15's ASCII MSH 2.2 (the MSH 2 chapter of its manual): `$Nodes`, `$Elements`; tri6 is type 9, tet10 type 11. */
export function parseMsh(text: string, maxNodes = Infinity): TetMesh {
  if (text.includes("\r\n")) text = text.replaceAll("\r\n", "\n"); // as Windows programs end their lines
  const at = (tag: string) => {
    const i = text.indexOf(`$${tag}\n`);
    if (i < 0) throw new Error(`Gmsh's mesh has no ${tag}`);
    return i + tag.length + 2;
  };
  let p = at("Nodes");
  const line = () => {
    const e = text.indexOf("\n", p);
    if (e < 0) throw new Error("Gmsh's mesh is cut off");
    const s = text.slice(p, e);
    p = e + 1;
    return s;
  };
  const n = Number(line());
  if (!Number.isInteger(n) || n <= 0) throw new Error("Gmsh's mesh has no points");
  if (n > maxNodes) throw new TooBig(n, maxNodes);
  const all = new Float64Array(3 * n);
  const idx = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    const s = line().split(" ");
    idx.set(Number(s[0]), i);
    for (let k = 0; k < 3; k++) {
      const v = Number(s[k + 1]);
      if (!Number.isFinite(v)) throw new Error("Gmsh's mesh has a point without a place");
      all[3 * i + k] = v;
    }
  }
  p = at("Elements");
  const m = Number(line());
  const tets: number[] = [], tris: number[] = [], surf: number[] = [];
  for (let i = 0; i < m; i++) {
    const s = line().split(" ");
    const type = Number(s[1]);
    if (type !== 9 && type !== 11) continue;
    const first = 3 + Number(s[2]);
    const ids: number[] = [];
    for (let k = first; k < first + (type === 9 ? 6 : 10); k++) {
      const x = idx.get(Number(s[k]));
      if (x === undefined) throw new Error("Gmsh's mesh names a point it doesn't have");
      ids.push(x);
    }
    if (type === 9) {
      tris.push(...ids);
      surf.push(Number(s[4]));
    } else {
      // Gmsh's last two middles are 3-4 then 2-4 (its manual, "Node ordering", Tetrahedron10); CalculiX's 2-4 then 3-4.
      const a = ids[8]!;
      ids[8] = ids[9]!;
      ids[9] = a;
      tets.push(...ids);
    }
  }
  if (!tets.length) throw new Error("Gmsh made no solid mesh: the body isn't a closed solid");
  // Only the points elements use, so none is left over that CalculiX would find without stiffness.
  const used = new Int32Array(n).fill(-1);
  let c = 0;
  for (const t of tets) if (used[t]! < 0) used[t] = c++;
  const nodes = new Float64Array(3 * c);
  for (let i = 0; i < n; i++) if (used[i]! >= 0) for (let k = 0; k < 3; k++) nodes[3 * used[i]! + k] = all[3 * i + k]!;
  const keep: number[] = [], keepS: number[] = [];
  for (let t = 0; t < surf.length; t++) {
    const s = tris.slice(6 * t, 6 * t + 6).map((x) => used[x]!);
    if (s.some((x) => x < 0)) continue;
    keep.push(...s);
    keepS.push(surf[t]!);
  }
  return { nodes, tets: Int32Array.from(tets, (t) => used[t]!), tris: Int32Array.from(keep), triSurface: Int32Array.from(keepS) };
}

export class TooBig extends Error {
  constructor(n: number, max: number) {
    super(`the mesh has ${n.toLocaleString("en")} points; the most taken is ${max.toLocaleString("en")}. Take a larger mesh size, or a simpler part`);
  }
}

export const nodeAt = (m: Pick<TetMesh, "nodes">, i: number): Vec3 => [m.nodes[3 * i]!, m.nodes[3 * i + 1]!, m.nodes[3 * i + 2]!];

// ── Shape functions ────────────────────────────────────────────────────────────────────────────────────────

/** Six-point triangle: values and derivatives at (u, v). */
function tri6(u: number, v: number): { n: number[]; du: number[]; dv: number[] } {
  const w = 1 - u - v;
  return {
    n: [w * (2 * w - 1), u * (2 * u - 1), v * (2 * v - 1), 4 * w * u, 4 * u * v, 4 * v * w],
    du: [1 - 4 * w, 4 * u - 1, 0, 4 * (w - u), 4 * v, -4 * v],
    dv: [1 - 4 * w, 0, 4 * v - 1, -4 * u, 4 * u, 4 * (w - v)],
  };
}
/** Seven points, exact to degree 5 (Radon's rule, 1948). Weights add to 1/2. */
const Q7 = (() => {
  const r = Math.sqrt(15);
  const a = (6 - r) / 21, b = (6 + r) / 21, wa = (155 - r) / 2400, wb = (155 + r) / 2400;
  const p: [number, number, number][] = [[1 / 3, 1 / 3, 9 / 80]];
  for (const [x, w] of [[a, wa], [b, wb]] as const) p.push([x, x, w], [1 - 2 * x, x, w], [x, 1 - 2 * x, w]);
  return p.map(([u, v, w]) => ({ ...tri6(u, v), w }));
})();

/** Three points, exact to degree 2. */
const Q3 = ([[1 / 6, 1 / 6], [2 / 3, 1 / 6], [1 / 6, 2 / 3]] as const).map(([u, v]) => ({ ...tri6(u, v), w: 1 / 6 }));

/** The area vector (normal × area per unit of the triangle's own square) at a set of shape derivatives. */
function areaVector(m: TetMesh, t: number, s: { du: number[]; dv: number[] }): Vec3 {
  let a: Vec3 = [0, 0, 0], b: Vec3 = [0, 0, 0];
  for (let k = 0; k < 6; k++) {
    const x = nodeAt(m, m.tris[6 * t + k]!);
    a = add(a, scale(x, s.du[k]!));
    b = add(b, scale(x, s.dv[k]!));
  }
  return cross(a, b);
}

/** Turns every boundary triangle so its normal points out of the solid (Gmsh gives the CAD surface's own side). */
export function orientOutward(m: TetMesh): void {
  const nt = m.tets.length / 10, n = m.nodes.length / 3;
  const first = new Int32Array(n + 1);
  for (let t = 0; t < nt; t++) for (let k = 0; k < 4; k++) first[m.tets[10 * t + k]! + 1]!++;
  for (let i = 0; i < n; i++) first[i + 1]! += first[i]!;
  const fill = first.slice(), of = new Int32Array(4 * nt);
  for (let t = 0; t < nt; t++) for (let k = 0; k < 4; k++) of[fill[m.tets[10 * t + k]!]!++] = t;
  for (let t = 0; t < m.triSurface.length; t++) {
    const [a, b, c] = [m.tris[6 * t]!, m.tris[6 * t + 1]!, m.tris[6 * t + 2]!];
    let inner = -1;
    for (let q = first[a]!; q < first[a + 1]! && inner < 0; q++) {
      const cs = [0, 1, 2, 3].map((k) => m.tets[10 * of[q]! + k]!);
      if (cs.includes(b) && cs.includes(c)) inner = cs.find((x) => x !== a && x !== b && x !== c)!;
    }
    if (inner < 0) throw new Error("a surface triangle of the mesh belongs to no element");
    const pa = nodeAt(m, a);
    const nrm = cross(sub(nodeAt(m, b), pa), sub(nodeAt(m, c), pa));
    if (dot(nrm, sub(nodeAt(m, inner), pa)) > 0) {
      const s = m.tris;
      [s[6 * t + 1], s[6 * t + 2]] = [c, b];
      [s[6 * t + 3], s[6 * t + 5]] = [s[6 * t + 5]!, s[6 * t + 3]!];
    }
  }
}

/** Volume, and how many elements are folded over themselves at a point CalculiX uses (it refuses those). */
export function checkElements(m: TetMesh): { volume: number; bad: number } {
  const a = 0.585410196624969, b = 0.138196601125011;
  const pts = [[b, b, b], [a, b, b], [b, a, b], [b, b, a]] as const;
  let volume = 0, bad = 0;
  for (let t = 0; t < m.tets.length / 10; t++) {
    let folded = false;
    for (const [r, s, q] of pts) {
      const w = 1 - r - s - q;
      const d = [
        [1 - 4 * w, 4 * r - 1, 0, 0, 4 * (w - r), 4 * s, -4 * s, -4 * q, 4 * q, 0],
        [1 - 4 * w, 0, 4 * s - 1, 0, -4 * r, 4 * r, 4 * (w - s), -4 * q, 0, 4 * q],
        [1 - 4 * w, 0, 0, 4 * q - 1, -4 * r, 0, -4 * s, 4 * (w - q), 4 * r, 4 * s],
      ];
      const j = d.map((row) => row.reduce<Vec3>((v, x, k) => add(v, scale(nodeAt(m, m.tets[10 * t + k]!), x)), [0, 0, 0]));
      const det = dot(j[0]!, cross(j[1]!, j[2]!));
      volume += det / 24;
      if (det <= 0) folded = true;
    }
    if (folded) bad++;
  }
  return { volume, bad };
}

// ── The part's faces on the mesh ───────────────────────────────────────────────────────────────────────────

function pointTriangle(p: Vec3, a: Vec3, b: Vec3, c: Vec3): number {
  // Closest point of a triangle by its regions (Ericson, Real-Time Collision Detection, 5.1.5).
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return len(ap);
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return len(bp);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return len(sub(ap, scale(ab, d1 / (d1 - d3))));
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return len(cp);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return len(sub(ap, scale(ac, d2 / (d2 - d6))));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return len(sub(bp, scale(sub(c, b), (d4 - d3) / (d4 - d3 + d5 - d6))));
  const s = 1 / (va + vb + vc);
  return len(sub(ap, add(scale(ab, vb * s), scale(ac, vc * s))));
}

/** The largest number of points of one Gmsh surface that are compared; spread over it. */
const SAMPLES = 40;

/**
 * Which of the part's faces (numbered as faces.ts does) each Gmsh surface is. Gmsh numbers its own, so nothing is
 * assumed about the order: the mesh's points on a surface lie on the true surface, and the face they belong to is the
 * one they are all nearest to. Checked afterwards by area, both ways; any doubt is an error, never a guess, because a
 * load on the wrong face gives a believable wrong answer.
 */
export function matchSurfaces(m: TetMesh, meshes: readonly StepMesh[], faces: readonly StepFace[], fits: readonly FaceFit[], only?: ReadonlySet<number>): Map<number, number> {
  const bySurf = new Map<number, number[]>();
  m.triSurface.forEach((s, t) => (bySurf.get(s) ?? bySurf.set(s, []).get(s)!).push(t));
  const size = len(sub(...(boundsOf(m.nodes).slice().reverse() as [Vec3, Vec3])));
  const out = new Map<number, number>();
  const got = new Map<number, number>();
  for (const [s, tris] of bySurf) {
    const pts: Vec3[] = [];
    const step = Math.max(1, Math.floor(tris.length / SAMPLES));
    for (let i = 0; i < tris.length; i += step) {
      // A point on the inside of the triangle on the curved mesh, and its three middles: never only the face's rim.
      const { n } = tri6(1 / 3, 1 / 3);
      let c: Vec3 = [0, 0, 0];
      for (let k = 0; k < 6; k++) c = add(c, scale(nodeAt(m, m.tris[6 * tris[i]! + k]!), n[k]!));
      pts.push(c);
      for (let k = 3; k < 6; k++) pts.push(nodeAt(m, m.tris[6 * tris[i]! + k]!));
    }
    let area = 0;
    for (const t of tris) for (const q of Q7) area += q.w * len(areaVector(m, t, q));
    const cands: { f: number; d: number }[] = [];
    let best = Infinity;
    for (const f of faces) {
      const [lo, hi] = fits[f.index]!.bbox;
      // The box is a lower bound of the distance: skip faces that can't win.
      const boxD = pts.reduce((w, p) => w + Math.hypot(...([0, 1, 2] as const).map((k) => Math.max(lo[k] - p[k], 0, p[k] - hi[k]))), 0) / pts.length;
      if (boxD > best) continue;
      const pos = meshes[f.mesh]!.attributes.position.array, idx = meshes[f.mesh]!.index.array;
      const v = (i: number): Vec3 => [pos[3 * i]!, pos[3 * i + 1]!, pos[3 * i + 2]!];
      const near = pts.map(() => Infinity);
      for (let t = f.first; t <= f.last; t++) {
        const a = v(idx[3 * t]!), b = v(idx[3 * t + 1]!), c = v(idx[3 * t + 2]!);
        pts.forEach((p, i) => { near[i] = Math.min(near[i]!, pointTriangle(p, a, b, c)); });
      }
      const d = near.reduce((x, y) => x + y, 0) / pts.length;
      cands.push({ f: f.index, d });
      if (d < best) best = d;
    }
    cands.sort((a, b) => a.d - b.d);
    const [one, two] = cands;
    const far = `Gmsh's surface ${s} of ${area.toFixed(2)} mm² isn't on any face of the part`;
    if (!one || one.d > 0.01 * size) throw new Error(far);
    if (two && two.d < 1e-9 + 2 * one.d && two.d - one.d < 1e-4 * size && (!only || only.has(one.f) || only.has(two.f))) throw new Error(`the part's faces ${one.f} and ${two.f} lie on each other, so a load on one can't be told from the other`);
    out.set(s, one.f);
    got.set(one.f, (got.get(one.f) ?? 0) + area);
  }
  for (const f of faces) {
    if (only && !only.has(f.index)) continue;
    const a = fits[f.index]!.area, b = got.get(f.index) ?? 0;
    // The part's own triangles cut the corners of a round face; a coarse round is some per cent smaller than the true one.
    if (Math.abs(a - b) > 0.1 * a) throw new Error(`face ${f.index} is ${a.toFixed(2)} mm² on the part but ${b.toFixed(2)} mm² on the mesh`);
  }
  return out;
}

export function boundsOf(p: ArrayLike<number>): [Vec3, Vec3] {
  const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i++) {
    const k = i % 3;
    if (p[i]! < lo[k]!) lo[k] = p[i]!;
    if (p[i]! > hi[k]!) hi[k] = p[i]!;
  }
  return [lo, hi];
}

// ── Loads ──────────────────────────────────────────────────────────────────────────────────────────────────

/** Triangles whose Gmsh surface is one of the part's `faces`. */
export const trianglesOn = (m: TetMesh, map: ReadonlyMap<number, number>, faces: ReadonlySet<number>): number[] => {
  const out: number[] = [];
  m.triSurface.forEach((s, t) => { if (faces.has(map.get(s)!)) out.push(t); });
  return out;
};
export function areaOf(m: TetMesh, tris: readonly number[]): number {
  let a = 0;
  for (const t of tris) for (const q of Q7) a += q.w * len(areaVector(m, t, q));
  return a;
}

/** Places inside triangles to add something up at, seven each or three: which triangle, how much of each of its six points, and the area each stands for. */
export function surfacePoints(m: TetMesh, tris: readonly number[], count: 3 | 7 = 7): { tri: number; n: readonly number[]; area: number }[] {
  return tris.flatMap((t) => (count === 3 ? Q3 : Q7).map((q) => ({ tri: t, n: q.n, area: q.w * len(areaVector(m, t, q)) })));
}

/**
 * A total force spread evenly over triangles, as forces on their points. Worked out with the element's own shape
 * functions: on a flat six-point triangle the corners get nothing and each middle a third, not a sixth each.
 */
export function spreadForce(m: TetMesh, tris: readonly number[], force: Vec3, into: Float64Array): void {
  const a = areaOf(m, tris);
  if (!(a > 0)) throw new Error("the loaded face has no area on the mesh");
  for (const t of tris) for (const q of Q7) {
    const w = (q.w * len(areaVector(m, t, q))) / a;
    for (let k = 0; k < 6; k++) for (let c = 0; c < 3; c++) into[3 * m.tris[6 * t + k]! + c]! += w * q.n[k]! * force[c]!;
  }
}

/** A pressure (MPa) pushing into the part, square to the surface everywhere; `orientOutward` first. */
export function spreadPressure(m: TetMesh, tris: readonly number[], pressure: number, into: Float64Array): void {
  for (const t of tris) for (const q of Q7) {
    const n = areaVector(m, t, q);
    for (let k = 0; k < 6; k++) for (let c = 0; c < 3; c++) into[3 * m.tris[6 * t + k]! + c]! -= q.w * q.n[k]! * pressure * n[c]!;
  }
}

/**
 * A weight per volume (N/mm³) as forces on the points: each element's own, 1/5 on each middle and -1/20 on each corner
 * (a straight-sided element's exact share). For the balance check only: CalculiX works its own out from *DLOAD GRAV.
 */
export function spreadWeight(m: TetMesh, perVolume: Vec3, into: Float64Array): void {
  for (let t = 0; t < m.tets.length; t += 10) {
    const p = nodeAt(m, m.tets[t]!), [a, b, c] = [1, 2, 3].map((k) => sub(nodeAt(m, m.tets[t + k]!), p)) as [Vec3, Vec3, Vec3];
    const v = dot(a, cross(b, c)) / 6;
    for (let k = 0; k < 10; k++) for (let x = 0; x < 3; x++) into[3 * m.tets[t + k]! + x]! += v * (k < 4 ? -1 / 20 : 1 / 5) * perVolume[x]!;
  }
}

export const totalOf = (f: Float64Array): Vec3 => {
  const s: Vec3 = [0, 0, 0];
  for (let i = 0; i < f.length; i++) s[i % 3]! += f[i]!;
  return s;
};

// ── Holds, and whether the part is held ────────────────────────────────────────────────────────────────────

/** Directions a point can't move in: its own list of unit vectors (up to three that differ). */
export type Holds = Map<number, Vec3[]>;

/** The points on triangles, held in every direction ("fixed"), or only square to the surface ("slide"). */
export function holdNodes(m: TetMesh, tris: readonly number[], kind: "fixed" | "slide", holds: Holds, normal?: Vec3): void {
  if (kind === "slide" && !normal) throw new Error("only a flat face can be held so it may slide");
  for (const t of tris) for (let k = 0; k < 6; k++) {
    const i = m.tris[6 * t + k]!;
    if (kind === "fixed") holds.set(i, [[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
    else if ((holds.get(i)?.length ?? 0) < 3) {
      // Only what the point isn't held in yet (a point on the edge of two sliding faces is held in two directions).
      let r = norm(normal!);
      for (const h of holds.get(i) ?? []) r = sub(r, scale(h, dot(r, h)));
      // Two faces almost in one plane hold it once: what is left of their small difference is the reading's, not a hold.
      if (len(r) > 1e-3) holds.set(i, [...(holds.get(i) ?? []), norm(r)]);
    }
  }
}

/** Which of the mesh's connected pieces each point is in, and how many there are. */
export function pieces(m: TetMesh): { of: Int32Array; count: number } {
  const n = m.nodes.length / 3;
  const up = Int32Array.from({ length: n }, (_, i) => i);
  const root = (i: number) => {
    while (up[i] !== i) i = up[i] = up[up[i]!]!;
    return i;
  };
  for (let t = 0; t < m.tets.length; t += 10) for (let k = 1; k < 10; k++) up[root(m.tets[t + k]!)] = root(m.tets[t]!);
  const num = new Map<number, number>();
  const of = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const r = root(i);
    if (!num.has(r)) num.set(r, num.size);
    of[i] = num.get(r)!;
  }
  return { of, count: num.size };
}

export interface Loose { kind: "slide" | "turn"; dir: Vec3; about?: Vec3 }

/**
 * The ways a part could still move as a whole with these holds: each point held in direction n at x allows a movement
 * t + w × x only if n·(t + w × x) = 0. What is left over (the null space) is what is loose; empty when it is held.
 */
export function looseWays(held: readonly { at: Vec3; dirs: readonly Vec3[] }[]): Loose[] {
  if (!held.length) return [[1, 0, 0], [0, 1, 0], [0, 0, 1]].flatMap((d) => [{ kind: "slide" as const, dir: d as Vec3 }, { kind: "turn" as const, dir: d as Vec3, about: [0, 0, 0] as Vec3 }]);
  const c = scale(held.reduce<Vec3>((s, h) => add(s, h.at), [0, 0, 0]), 1 / held.length);
  const r = Math.max(1e-9, ...held.slice(0, 1).map(() => held.reduce((x, h) => Math.max(x, len(sub(h.at, c))), 0)));
  const a = Array.from({ length: 6 }, () => new Array<number>(6).fill(0));
  let rows = 0;
  for (const h of held) for (const n of h.dirs) {
    const m = cross(scale(sub(h.at, c), 1 / r), n);
    const v = [...n, ...m];
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) a[i]![j]! += v[i]! * v[j]!;
    rows++;
  }
  const { values, vectors } = eigen(a.map((x) => x.map((y) => y / rows)));
  // A direction held a thousand times less firmly than the firmest (squared here) counts as loose.
  const top = Math.max(...values);
  const loose = vectors.filter((_, i) => values[i]! < 1e-6 * top);
  return tidy(loose).map(([t, w]) => {
    if (len(w) < 1e-6) return { kind: "slide", dir: signed(norm(t)) };
    // Turning by w (per unit of r) with shift t: the axis passes c + (w × t)·r/|w|².
    const axis = add(c, scale(cross(w, t), r / dot(w, w)));
    return { kind: "turn", dir: signed(norm(w)), about: axis };
  });
}
const signed = (v: Vec3): Vec3 => {
  const k = [0, 1, 2].reduce((b, i) => (Math.abs(v[i]!) > Math.abs(v[b]!) + 1e-9 ? i : b), 0);
  return (v[k]! < 0 ? scale(v, -1) : v).map((x) => (Math.abs(x) < 1e-9 ? 0 : x)) as unknown as Vec3;
};
/** The loose movements as plain ones: reduced so each stands for as few directions as it can (along X, about Z). */
function tidy(vs: number[][]): [Vec3, Vec3][] {
  const m = vs.map((v) => v.slice());
  // Turns first (columns 3–5), so slides come out without a turn in them.
  const cols = [3, 4, 5, 0, 1, 2];
  let row = 0;
  for (const c of cols) {
    if (row >= m.length) break;
    let p = row;
    for (let i = row; i < m.length; i++) if (Math.abs(m[i]![c]!) > Math.abs(m[p]![c]!)) p = i;
    if (Math.abs(m[p]![c]!) < 1e-4) continue;
    [m[row], m[p]] = [m[p]!, m[row]!];
    const d = m[row]![c]!;
    m[row] = m[row]!.map((x) => x / d);
    for (let i = 0; i < m.length; i++) if (i !== row) {
      const f = m[i]![c]!;
      m[i] = m[i]!.map((x, k) => x - f * m[row]![k]!);
    }
    row++;
  }
  return m.map((v) => [v.slice(0, 3).map((x) => (Math.abs(x) < 1e-4 ? 0 : x)) as Vec3, v.slice(3).map((x) => (Math.abs(x) < 1e-4 ? 0 : x)) as Vec3]);
}
/** Eigenvalues and vectors of a small symmetric matrix (cyclic Jacobi). */
function eigen(a0: number[][]): { values: number[]; vectors: number[][] } {
  const n = a0.length, a = a0.map((r) => r.slice()), v: number[][] = a.map((_, i) => a.map((_x, j) => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 60; sweep++) {
    let off = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += a[i]![j]! ** 2;
    if (off < 1e-26) break;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
      if (Math.abs(a[p]![q]!) < 1e-300) continue;
      const th = (a[q]![q]! - a[p]![p]!) / (2 * a[p]![q]!);
      const t = (th >= 0 ? 1 : -1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < n; k++) { const x = a[k]![p]!, y = a[k]![q]!; a[k]![p] = c * x - s * y; a[k]![q] = s * x + c * y; }
      for (let k = 0; k < n; k++) { const x = a[p]![k]!, y = a[q]![k]!; a[p]![k] = c * x - s * y; a[q]![k] = s * x + c * y; }
      for (let k = 0; k < n; k++) { const x: number = v[k]![p]!, y: number = v[k]![q]!; v[k]![p] = c * x - s * y; v[k]![q] = s * x + c * y; }
    }
  }
  return { values: a.map((r, i) => r[i]!), vectors: a.map((_, i) => v.map((r) => r[i]!)) };
}

export function dirWords(d: Vec3): string {
  for (let k = 0; k < 3; k++) if (Math.abs(Math.abs(d[k]!) - 1) < 1e-4) return "XYZ"[k]!;
  return `(${d.map((x) => Number(x.toFixed(3))).join(", ")})`;
}
/** One loose way: "sliding along X", "turning about Z". */
export const looseWord = (x: Loose): string => (x.kind === "slide" ? `sliding along ${dirWords(x.dir)}` : `turning about ${dirWords(x.dir)}`);
export function looseWords(l: readonly Loose[]): string {
  if (l.length >= 6) return "nothing holds it: it can slide and turn every way";
  const slides = l.filter((x) => x.kind === "slide").map((x) => dirWords(x.dir));
  const turns = l.filter((x) => x.kind === "turn").map((x) => `${dirWords(x.dir)} through (${x.about!.map((v) => Number(v.toFixed(2)) + 0).join(", ")})`);
  return `it can still ${[...(slides.length ? [`slide along ${slides.join(" and ")}`] : []), ...(turns.length ? [`turn about ${turns.join(" and about ")}`] : [])].join(", and ")}`;
}

// ── The deck ───────────────────────────────────────────────────────────────────────────────────────────────

export interface DeckInput {
  mesh: TetMesh;
  holds: Holds;
  /** N on each point, three per point. */
  forces: Float64Array;
  /** MPa. */
  youngs: number;
  poisson: number;
  /** Gravity's direction (unit), with the density in tonne/mm³. */
  gravity?: { dir: Vec3; density: number };
}

/** A number as CalculiX reads it. */
export const deckNumber = (x: number) => x.toExponential(9);
const num = deckNumber;

/** The mesh as CalculiX reads it: *NODE and *ELEMENT, sets NALL and EALL. */
export function meshLines(m: TetMesh): string[] {
  const out: string[] = ["*NODE, NSET=NALL"];
  for (let i = 0; i < m.nodes.length / 3; i++) out.push(`${i + 1},${num(m.nodes[3 * i]!)},${num(m.nodes[3 * i + 1]!)},${num(m.nodes[3 * i + 2]!)}`);
  out.push("*ELEMENT, TYPE=C3D10, ELSET=EALL");
  for (let t = 0; t < m.tets.length / 10; t++) out.push(`${t + 1},${Array.from(m.tets.subarray(10 * t, 10 * t + 10), (x) => x + 1).join(",")}`);
  return out;
}
/** What holds it: the set HELD, *EQUATION and *BOUNDARY. */
export function holdLines(holds: Holds): string[] {
  const out: string[] = [];
  const eq: string[] = [], bc: string[] = [], held: number[] = [];
  for (const [i, dirs] of holds) {
    held.push(i + 1);
    if (dirs.length >= 3) { bc.push(`${i + 1},1,3`); continue; }
    // Reduced so each equation has its own first (dependent) direction, as *EQUATION needs.
    const rows = dirs.map((d) => [...d]);
    const lead: number[] = [];
    rows.forEach((r, k) => {
      const c = [0, 1, 2].filter((x) => !lead.includes(x)).reduce((b, x) => (Math.abs(r[x]!) > Math.abs(r[b]!) ? x : b), [0, 1, 2].find((x) => !lead.includes(x))!);
      lead.push(c);
      const d = r[c]!;
      rows[k] = r.map((x) => x / d);
      rows.forEach((s, j) => { if (j !== k) { const f = s[c]!; rows[j] = s.map((x, q) => x - f * rows[k]![q]!); } });
    });
    rows.forEach((r, k) => {
      const c = lead[k]!, rest = [0, 1, 2].filter((x) => x !== c && Math.abs(r[x]!) > 1e-9);
      if (!rest.length) bc.push(`${i + 1},${c + 1},${c + 1}`);
      else eq.push("*EQUATION", String(rest.length + 1), [c, ...rest].map((x) => `${i + 1},${x + 1},${num(r[x]!)}`).join(","));
    });
  }
  out.push("*NSET, NSET=HELD");
  for (const h of held) out.push(`${h},`);
  out.push(...eq);
  if (bc.length) out.push("*BOUNDARY", ...bc);
  return out;
}

/**
 * The input file CalculiX solves (its manual: *ELEMENT, *BOUNDARY, *EQUATION, *CLOAD, *DLOAD GRAV, *EL PRINT). Only
 * numbers of ours go in: no name a person typed, so nothing in a name can become a command.
 */
export function writeDeck(o: DeckInput): string {
  const out: string[] = [...meshLines(o.mesh), ...holdLines(o.holds)];
  out.push("*MATERIAL, NAME=M", "*ELASTIC", `${num(o.youngs)},${num(o.poisson)}`);
  if (o.gravity) out.push("*DENSITY", num(o.gravity.density));
  out.push("*SOLID SECTION, ELSET=EALL, MATERIAL=M", "*STEP", "*STATIC");
  const cl: string[] = [];
  for (let i = 0; i < o.forces.length; i++) if (o.forces[i] !== 0) cl.push(`${Math.floor(i / 3) + 1},${(i % 3) + 1},${num(o.forces[i]!)}`);
  if (cl.length) out.push("*CLOAD", ...cl);
  if (o.gravity) out.push("*DLOAD", `EALL,GRAV,${num(GRAVITY)},${o.gravity.dir.map(num).join(",")}`);
  out.push("*NODE FILE", "U", "*EL FILE", "S", "*NODE PRINT, NSET=HELD, TOTALS=ONLY", "RF", "*EL PRINT, ELSET=EALL", "S", "*END STEP", "");
  return out.join("\n");
}

// ── The answer ─────────────────────────────────────────────────────────────────────────────────────────────

/** Von Mises stress of (xx, yy, zz, xy, yz, zx). */
export const vonMises = (s: ArrayLike<number>, i = 0): number => {
  const [x, y, z, a, b, c] = [s[i]!, s[i + 1]!, s[i + 2]!, s[i + 3]!, s[i + 4]!, s[i + 5]!];
  return Math.sqrt(Math.max(0, 0.5 * ((x - y) ** 2 + (y - z) ** 2 + (z - x) ** 2) + 3 * (a * a + b * b + c * c)));
};

export interface Solution {
  /** mm, three per point. */
  move: Float64Array;
  /** MPa, six per point (xx, yy, zz, xy, yz, zx): the elements' values at each point averaged. */
  stress: Float64Array;
}

/** One block of CalculiX's result file, from its ` -4` line at `h`: `width` numbers for each of `n` points. */
export function frdBlock(text: string, h: number, n: number, width: number): Float64Array {
  const out = new Float64Array(width * n).fill(NaN);
  let p = h;
  let seen = 0;
  for (;;) {
    const e = text.indexOf("\n", p);
    if (e < 0) break;
    const tag = text.slice(p, p + 3);
    if (tag === " -3") break;
    if (tag === " -1") {
      const i = Number(text.slice(p + 3, p + 13)) - 1;
      if (i >= 0 && i < n) {
        for (let k = 0; k < width; k++) out[width * i + k] = Number(text.slice(p + 13 + 12 * k, p + 25 + 12 * k));
        seen++;
      }
    }
    p = e + 1;
  }
  if (seen !== n || out.some((x) => !Number.isFinite(x))) throw new Error("CalculiX's answer isn't whole (some points have no number): the part may not be held, or the mesh is broken");
  return out;
}
/** CalculiX's result file (.frd, ASCII; the format is in the CalculiX GraphiX manual): the DISP and STRESS blocks. */
export function parseFrd(text: string, n: number): Solution {
  const read = (name: string, width: number): Float64Array => {
    const h = text.lastIndexOf(` -4  ${name}`);
    if (h < 0) throw new Error(`CalculiX gave no ${name === "DISP" ? "movement" : "stress"}`);
    return frdBlock(text, h, n, width);
  };
  return { move: read("DISP", 3), stress: read("STRESS", 6) };
}

/**
 * The largest von Mises stress at each point before averaging, from the elements' own values (CalculiX's .dat, *EL
 * PRINT S: four places inside each element), carried out to its corners the way a straight-line field goes. Where this
 * is far above the averaged one the elements disagree with each other, so the mesh is too coarse there.
 */
export function unaveraged(dat: string, m: TetMesh): Float64Array {
  const n = m.nodes.length / 3, nt = m.tets.length / 10;
  const ip = new Float64Array(24 * nt).fill(NaN);
  let p = dat.indexOf("stresses (elem, integ.pnt.");
  if (p < 0) throw new Error("CalculiX gave no stress inside the elements");
  p = dat.indexOf("\n", p) + 1;
  while (p > 0 && p < dat.length) {
    let e = dat.indexOf("\n", p);
    if (e < 0) e = dat.length;
    const s = dat.slice(p, e).trim();
    p = e + 1;
    if (!s) continue;
    const v = s.split(/\s+/);
    if (v.length < 8 || !/^\d+$/.test(v[0]!)) break;
    const t = Number(v[0]) - 1, g = Number(v[1]) - 1;
    if (t < nt && g < 4) for (let k = 0; k < 6; k++) ip[24 * t + 6 * g + k] = Number(v[k + 2]);
  }
  const a = 0.585410196624969, b = 0.138196601125011;
  const out = new Float64Array(n);
  const c = new Float64Array(24), mid = [[0, 1], [1, 2], [2, 0], [0, 3], [1, 3], [2, 3]] as const;
  const s6 = new Float64Array(6);
  for (let t = 0; t < nt; t++) {
    for (let k = 0; k < 6; k++) {
      const g = [0, 1, 2, 3].map((x) => ip[24 * t + 6 * x + k]!), sum = g[0]! + g[1]! + g[2]! + g[3]!;
      // CalculiX's four places (gauss.f, gauss3d5): the first is nearest corner 1, then corners 2, 3 and 4.
      for (let x = 0; x < 4; x++) c[6 * x + k] = (g[x]! - b * sum) / (a - b);
    }
    const put = (i: number, v: number) => { const q = m.tets[10 * t + i]!; if (v > out[q]!) out[q] = v; };
    for (let x = 0; x < 4; x++) put(x, vonMises(c, 6 * x));
    mid.forEach(([x, y], i) => {
      for (let k = 0; k < 6; k++) s6[k] = (c[6 * x + k]! + c[6 * y + k]!) / 2;
      put(4 + i, vonMises(s6));
    });
  }
  return out;
}

// ── Where a stress can't be believed ───────────────────────────────────────────────────────────────────────

/** An inside corner this far from flat counts as sharp; a round blends in without a corner at all. */
const SHARP = Math.sin((10 * Math.PI) / 180);

/**
 * Points where the straight-line theory itself has no finite stress, so a finer mesh only gives a larger number: a sharp
 * inside corner (Williams 1952: σ ~ r^(λ−1), λ < 1 for any corner over 180° inside the material), and the rim of a
 * fixed face, which in the model can't give at all but in life does. Where the two are one edge it counts as the corner:
 * that one is the part's own. The rim of a sliding face is one too where the material goes on past a right angle
 * (mirrored in the face, as a frictionless hold is, that is a corner over 180°).
 */
export function endlessPoints(m: TetMesh, fixed: ReadonlySet<number>, sliding: ReadonlySet<number> = new Set()): { corners: Int32Array; rims: Int32Array } {
  const n = m.nodes.length / 3;
  const first = new Map<number, number>();
  const corners = new Set<number>(), rims = new Set<number>();
  const mids = [[0.5, 0], [0.5, 0.5], [0, 0.5]] as const;
  const normal = (t: number, k: number) => norm(areaVector(m, t, tri6(mids[k]![0], mids[k]![1])));
  for (let t = 0; t < m.triSurface.length; t++) for (let k = 0; k < 3; k++) {
    const a = m.tris[6 * t + k]!, b = m.tris[6 * t + ((k + 1) % 3)]!;
    const key = Math.min(a, b) * n + Math.max(a, b);
    const other = first.get(key);
    if (other === undefined) { first.set(key, 3 * t + k); continue; }
    const t1 = Math.floor(other / 3), k1 = other % 3;
    if (m.triSurface[t1] === m.triSurface[t]) continue;
    const pts = [a, b, m.tris[6 * t + 3 + k]!];
    if (fixed.has(t) !== fixed.has(t1)) for (const p of pts) rims.add(p);
    const n1 = normal(t1, k1), n2 = normal(t, k);
    if (!fixed.has(t) && !fixed.has(t1) && sliding.has(t) !== sliding.has(t1) && dot(n1, n2) > SHARP) for (const p of pts) rims.add(p);
    // From the edge into this triangle, along its surface; above the other triangle's plane: an inside corner.
    const e = norm(sub(nodeAt(m, b), nodeAt(m, a)));
    if (dot(n1, cross(n2, e)) > SHARP) for (const p of pts) corners.add(p);
  }
  return { corners: Int32Array.from(corners), rims: Int32Array.from(rims) };
}

/** Points within `d` of any of `from`. */
export function within(m: TetMesh, from: Int32Array, d: number): Uint8Array {
  const n = m.nodes.length / 3, out = new Uint8Array(n);
  if (!from.length) return out;
  const cell = (x: number) => Math.floor(x / d);
  const grid = new Map<string, number[]>();
  for (const i of from) {
    const p = nodeAt(m, i), k = `${cell(p[0])},${cell(p[1])},${cell(p[2])}`;
    (grid.get(k) ?? grid.set(k, []).get(k)!).push(i);
  }
  for (let i = 0; i < n; i++) {
    const p = nodeAt(m, i), c = p.map(cell);
    search: for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
      for (const j of grid.get(`${c[0]! + x},${c[1]! + y},${c[2]! + z}`) ?? []) if (len(sub(nodeAt(m, j), p)) <= d) { out[i] = 1; break search; }
    }
  }
  return out;
}
