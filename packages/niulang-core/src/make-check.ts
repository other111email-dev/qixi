/**
 * "Can it be made?" (batch 44 n1, Niulang 0250; PLAN §5.7): a finished shape against how it is made. It works on the
 * body's triangles with their faces (a STEP read finely, or a mesh body), so both kinds take the same way:
 *
 *  - **Thickness and gaps:** the shortest way between two parts of the surface that face away from each other (material
 *    between: a wall, a pin) or towards each other (a slot), found over all pairs of near triangles, not by sampling.
 *    Between flat and round faces the distance is worked out from the faces themselves, so facets don't change it.
 *  - **Reach, corners, depths:** straight lines from the surface out along the allowed sides.
 *
 * What it doesn't see is said with the answer (`notes`), never passed over. FITTED: `FACING` (how nearly opposite two
 * surfaces are to count as a wall or a slot) is a choice. Portable (D0019), no engine.
 */
import { MeshBvh } from "./clash.ts";
import { type FaceFit, fitFaces, type StepMesh, stepFaces } from "./faces.ts";
import type { Vec3 } from "./format.ts";
import { add, cross, dist, dot, len, norm, scale, sub } from "./geom.ts";
import { CHECK_WORDS, cornerRadius, directionWords, limitSource, MAKE_CHECKS, type MakeCheckId, type MakeLimit, type Making, type MakingTechnology, SIX_SIDES } from "./making-tech.ts";

/** Two surfaces make a wall or a slot when they are within about 25° of parallel. */
const FACING = 0.9;
/** Lengths under this are the same, mm. */
const SAME = 1e-3;
/** How finely the STEP is read for this check (make-worker.ts), mm; a surface that is neither flat nor round is off by up to this. */
export const MAKE_DEFLECTION = 0.02;
/** FITTED: off the surface by this before looking out, so a round wall's own flat triangles don't block the way. */
const OFF = 0.05;
/** Pairs of triangles measured before it is refused in words: about 60 s at the 3 µs a pair takes. */
export const MAKE_WORK = 20_000_000;
/** Points looked out from, at most, over the whole part. */
const SAMPLES = 20_000;

export interface MakeFinding {
  check: MakeCheckId;
  level: "must" | "should";
  /** The faces' numbers, as `body.faces` gives them; the first is the one to show. */
  faces: number[];
  at: Vec3;
  /** What it is and what it should be; a sharp corner is 0, a face out of reach has neither. */
  value?: number;
  limit?: number;
  unit: "mm" | "deg" | "x";
  /** Like this one, joined to it (the four corners of one pocket). */
  count: number;
  /** The depth a corner or a pocket was judged by, mm; a pocket's narrowest width. */
  depth?: number;
  width?: number;
  words: string;
  why: string;
}
export interface MakeCheckRow {
  check: MakeCheckId;
  title: string;
  state: "ok" | "found" | "no-limit" | "no-material";
  /** The limit in words, or why there is none. */
  limit: string;
  source?: { title: string; url?: string; checked?: string };
}
export interface MakeResult { checks: MakeCheckRow[]; findings: MakeFinding[]; notes: string[]; triangles: number }

/** A surface: one face, or several that carry on in one plane or one round (a STEP may split a hole's wall in two). */
interface Surf {
  id: number;
  faces: number[];
  kind: FaceFit["surface"];
  fit: FaceFit;
  tris: number[];
  /** A round face that goes all the way about its axis. */
  full: boolean;
  /** Round: from its lowest to its highest along the axis. */
  span?: [number, number];
}

const r3 = (x: number) => +x.toFixed(3) + 0;
const up1 = (x: number) => Math.ceil(x * 100 - 1e-6) / 100;

/** The nearest two points of two segments. */
function segSeg(p1: Vec3, q1: Vec3, p2: Vec3, q2: Vec3): [Vec3, Vec3] {
  const d1 = sub(q1, p1), d2 = sub(q2, p2), r = sub(p1, p2);
  const a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r), c = dot(d1, r), b = dot(d1, d2);
  const cl = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
  let s = 0, t = 0;
  if (a <= 1e-18) t = e > 1e-18 ? cl(f / e) : 0;
  else if (e <= 1e-18) s = cl(-c / a);
  else {
    const den = a * e - b * b;
    s = den > 1e-14 * a * e ? cl((b * f - c * e) / den) : 0;
    t = (b * s + f) / e;
    if (t < 0) { t = 0; s = cl(-c / a); } else if (t > 1) { t = 1; s = cl((b - c) / a); }
  }
  return [add(p1, scale(d1, s)), add(p2, scale(d2, t))];
}
type Tri = [Vec3, Vec3, Vec3];
/** The triangle's nearest point to p (Ericson, Real-Time Collision Detection, 5.1.5, reimplemented). */
function onTriangle(p: Vec3, [a, b, c]: Tri): Vec3 {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return add(a, scale(ab, d1 / (d1 - d3)));
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return add(a, scale(ac, d2 / (d2 - d6)));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return add(b, scale(sub(c, b), (d4 - d3) / (d4 - d3 + (d5 - d6))));
  const k = 1 / (va + vb + vc);
  return add(add(a, scale(ab, vb * k)), scale(ac, vc * k));
}
/** The nearest two points of two triangles that don't cross. */
function triTri(A: Tri, B: Tri): [Vec3, Vec3, number] {
  let best = Infinity, p = A[0], q = B[0];
  const take = (x: Vec3, y: Vec3) => { const d = dist(x, y); if (d < best) { best = d; p = x; q = y; } };
  for (const v of A) take(v, onTriangle(v, B));
  for (const v of B) take(onTriangle(v, A), v);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) take(...segSeg(A[i]!, A[(i + 1) % 3]!, B[j]!, B[(j + 1) % 3]!));
  return [p, q, best];
}

/** What the part's shape has to be for any of this to mean something. */
export class CantCheck extends Error {}

class Shape {
  readonly bvh: MeshBvh;
  readonly n: Vec3[] = [];
  /** The surface's own direction at each triangle's corners (the STEP's), where the file gives it. */
  readonly corner: (Tri | undefined)[] = [];
  readonly surfOf: number[] = [];
  readonly meshOf: number[] = [];
  readonly surfs: Surf[] = [];
  readonly fits: FaceFit[];
  /** Edges between two surfaces: the two triangles and the edge's ends. */
  readonly edges: { a: number; b: number; p: Vec3; q: Vec3 }[] = [];
  readonly next = new Map<number, Set<number>>();
  readonly exactNormals: boolean;
  work = MAKE_WORK;

  constructor(meshes: readonly StepMesh[]) {
    const faces = stepFaces(meshes);
    this.fits = fitFaces(meshes);
    this.exactNormals = meshes.every((m) => !!m.attributes.normal?.array.length) && !faces.some((f) => f.fit);
    const pos: number[] = [], idx: number[] = [], weld = new Map<string, number>(), faceOf: number[] = [];
    const flat: boolean[] = [];
    for (const f of faces) {
      const m = meshes[f.mesh]!, P = m.attributes.position.array, N = this.exactNormals ? m.attributes.normal!.array : undefined, I = m.index.array;
      for (let t = f.first; t <= f.last; t++) {
        const ids = [0, 1, 2].map((k) => {
          const i = 3 * I[3 * t + k]!, key = `${f.mesh} ${Math.round(P[i]! * 1e4)} ${Math.round(P[i + 1]! * 1e4)} ${Math.round(P[i + 2]! * 1e4)}`;
          let v = weld.get(key);
          if (v === undefined) { weld.set(key, (v = pos.length / 3)); pos.push(P[i]!, P[i + 1]!, P[i + 2]!); }
          return v;
        });
        if (ids[0] === ids[1] || ids[1] === ids[2] || ids[0] === ids[2]) continue; // no area
        const v = (k: number): Vec3 => [pos[3 * ids[k]!]!, pos[3 * ids[k]! + 1]!, pos[3 * ids[k]! + 2]!];
        const c = cross(sub(v(1), v(0)), sub(v(2), v(0)));
        idx.push(...ids);
        this.n.push(norm(c));
        flat.push(len(c) < 1e-9);
        this.corner.push(N ? [0, 1, 2].map((k) => { const i = 3 * I[3 * t + k]!; return norm([N[i]!, N[i + 1]!, N[i + 2]!]); }) as Tri : undefined);
        faceOf.push(f.index);
        this.meshOf.push(f.mesh);
      }
    }
    if (!idx.length) throw new CantCheck("it has no faces");
    this.bvh = new MeshBvh({ position: pos, index: idx });

    // Which triangles share an edge; every edge has exactly two, or the shape isn't closed.
    const side = new Map<string, number[]>();
    for (let t = 0; t < this.n.length; t++) for (let k = 0; k < 3; k++) {
      const i = idx[3 * t + k]!, j = idx[3 * t + ((k + 1) % 3)]!, key = i < j ? `${i} ${j}` : `${j} ${i}`;
      const s = side.get(key);
      if (s) s.push(t); else side.set(key, [t]);
    }
    let open = 0;
    for (const s of side.values()) if (s.length % 2) open++;
    if (open) throw new CantCheck(`it isn't closed (${open} open edge${open === 1 ? "" : "s"}), so there is no inside to measure`);
    // Facing out: the volume its triangles go around.
    let volume = 0;
    for (let t = 0; t < this.n.length; t++) { const [a, b, c] = this.tri(t); volume += dot(a, cross(b, c)) / 6; }
    if (volume < 0) throw new CantCheck("its faces point inwards");

    // Faces that carry on in one plane or one round are one surface.
    const parent = this.fits.map((_, i) => i);
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
    const across = new Map<number, Set<number>>();
    for (const s of side.values()) {
      if (s.length !== 2) continue; // where two bodies only touch along an edge
      const [a, b] = s.map((t) => faceOf[t]!) as [number, number];
      if (a === b) continue;
      (across.get(a) ?? across.set(a, new Set()).get(a)!).add(b);
    }
    for (const [a, bs] of across) for (const b of bs) if (carriesOn(this.fits[a]!, this.fits[b]!)) parent[find(a)] = find(b);
    const byRoot = new Map<number, Surf>();
    for (let t = 0; t < faceOf.length; t++) {
      const root = find(faceOf[t]!);
      let s = byRoot.get(root);
      if (!s) { byRoot.set(root, (s = { id: this.surfs.length, faces: [], kind: this.fits[root]!.surface, fit: this.fits[root]!, tris: [], full: false })); this.surfs.push(s); }
      if (s.faces.at(-1) !== faceOf[t]! && !s.faces.includes(faceOf[t]!)) s.faces.push(faceOf[t]!);
      s.tris.push(t);
      this.surfOf.push(s.id);
    }
    for (const s of this.surfs) if (s.kind === "cylinder") this.measureRound(s);
    for (const [key, s] of side) {
      if (s.length !== 2 || this.surfOf[s[0]!] === this.surfOf[s[1]!]) continue;
      const [i, j] = key.split(" ").map(Number) as [number, number];
      this.edges.push({ a: s[0]!, b: s[1]!, p: this.bvh.vertex(i), q: this.bvh.vertex(j) });
      const [x, y] = [this.surfOf[s[0]!]!, this.surfOf[s[1]!]!];
      (this.next.get(x) ?? this.next.set(x, new Set()).get(x)!).add(y);
      (this.next.get(y) ?? this.next.set(y, new Set()).get(y)!).add(x);
    }
    if (meshes.length > 1) this.apart();
  }

  tri(t: number): Tri { return this.bvh.tri(t); }
  spend(n: number) { if ((this.work -= n) < 0) throw new CantCheck("too many of its small faces lie close together to measure them all"); }

  /** Several solids are checked together only when they stand apart: where they touch, the faces inside aren't there in the finished part. */
  private apart() {
    for (let t = 0; t < this.n.length; t++) {
      const [a, b, c] = this.tri(t);
      for (const u of this.bvh.query({ min: low([a, b, c]), max: high([a, b, c]) }, 1e-4)) {
        if (u <= t || this.meshOf[u] === this.meshOf[t]) continue;
        this.spend(1);
        if (triTri(this.tri(t), this.tri(u))[2] < 1e-4) throw new CantCheck("it is several solids that touch each other, not one: join them into one body first, or it would be judged by faces that are inside it");
      }
    }
  }

  private measureRound(s: Surf) {
    const { axis, axisPoint } = s.fit, u = norm(cross(axis!, Math.abs(axis![0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])), v = cross(axis!, u);
    const seen = new Uint8Array(360);
    let lo = Infinity, hi = -Infinity;
    for (const t of s.tris) {
      const angles = this.tri(t).map((p) => {
        const w = sub(p, axisPoint!), h = dot(w, axis!);
        lo = Math.min(lo, h); hi = Math.max(hi, h);
        return (Math.atan2(dot(w, v), dot(w, u)) * 180) / Math.PI;
      });
      const from = angles[0]!, d = angles.map((x) => ((x - from + 540) % 360) - 180);
      for (let k = Math.floor(from + Math.min(...d)); k < Math.ceil(from + Math.max(...d)); k++) seen[((k % 360) + 360) % 360] = 1;
    }
    s.span = [lo, hi];
    s.full = seen.reduce((n, x) => n + x, 0) >= 355;
  }

  /** The surface's own direction at a point of a triangle. */
  normalAt(t: number, p: Vec3): Vec3 {
    const f = this.surfs[this.surfOf[t]!]!;
    if (f.kind === "plane") return f.fit.normal!;
    if (f.kind === "cylinder") {
      const w = sub(p, f.fit.axisPoint!), r = norm(sub(w, scale(f.fit.axis!, dot(w, f.fit.axis!))));
      return f.fit.hollow ? scale(r, -1) : r;
    }
    const c = this.corner[t];
    if (!c) return this.n[t]!;
    const [a, b, q] = this.tri(t), whole = this.n[t]!;
    const w = [dot(cross(sub(b, p), sub(q, p)), whole), dot(cross(sub(q, p), sub(a, p)), whole), dot(cross(sub(a, p), sub(b, p)), whole)];
    const out = norm(add(add(scale(c[0], w[0]!), scale(c[1], w[1]!)), scale(c[2], w[2]!)));
    return len(out) > 0.5 ? out : whole;
  }

  private smoothEdges: Map<number, { own: number; next: number; p: Vec3; q: Vec3 }[]> | undefined;
  /** Each surface's edges where it runs smoothly into its neighbour, with the triangle on either side. */
  smooth() {
    if (this.smoothEdges) return this.smoothEdges;
    const out = new Map<number, { own: number; next: number; p: Vec3; q: Vec3 }[]>();
    for (const e of this.edges) {
      const m = scale(add(e.p, e.q), 0.5);
      if (dot(this.normalAt(e.a, m), this.normalAt(e.b, m)) < 0.985) continue;
      for (const [own, next] of [[e.a, e.b], [e.b, e.a]] as const) (out.get(this.surfOf[own]!) ?? out.set(this.surfOf[own]!, []).get(this.surfOf[own]!)!).push({ own, next, p: e.p, q: e.q });
    }
    return (this.smoothEdges = out);
  }

  /** A surface's extent along a direction. */
  along(s: Surf, d: Vec3): [number, number] {
    let lo = Infinity, hi = -Infinity;
    for (const t of s.tris) for (const p of this.tri(t)) { const h = dot(p, d); if (h < lo) lo = h; if (h > hi) hi = h; }
    return [lo, hi];
  }
}
const low = (ps: Vec3[]): Vec3 => [0, 1, 2].map((k) => Math.min(...ps.map((p) => p[k]!))) as Vec3;
const high = (ps: Vec3[]): Vec3 => [0, 1, 2].map((k) => Math.max(...ps.map((p) => p[k]!))) as Vec3;

function carriesOn(a: FaceFit, b: FaceFit): boolean {
  if (a.surface !== b.surface) return false;
  if (a.surface === "plane") return dot(a.normal!, b.normal!) > 1 - 1e-7 && Math.abs(dot(sub(b.centroid, a.centroid), a.normal!)) < SAME;
  if (a.surface !== "cylinder" || a.hollow !== b.hollow || Math.abs(a.radius! - b.radius!) > SAME) return false;
  const w = sub(b.axisPoint!, a.axisPoint!);
  return Math.abs(dot(a.axis!, b.axis!)) > 1 - 1e-7 && len(sub(w, scale(a.axis!, dot(w, a.axis!)))) < SAME;
}

/** Two surfaces that face each other, over the material or over the open. */
/** `p` and its triangle `ta` are on `a`, `q` and `tb` on `b`. */
interface Between { a: number; b: number; /** From an edge (`fromEdges`): the other surface that meets there. */ c?: number; ta: number; tb: number; d: number; p: Vec3; q: Vec3 }

/** The distance between two surfaces from what they are, when both are flat or round and it is about `d`; else `d`. */
function exactly(A: Surf, B: Surf, d: number): number {
  const a = A.fit, b = B.fit;
  let out: number | undefined;
  if (A === B) out = A.kind === "cylinder" ? 2 * a.radius! : undefined;
  else if (A.kind === "plane" && B.kind === "plane") { if (Math.abs(dot(a.normal!, b.normal!)) > 1 - 1e-9) out = Math.abs(dot(sub(b.centroid, a.centroid), a.normal!)); }
  else if (A.kind === "cylinder" && B.kind === "cylinder") {
    if (Math.abs(dot(a.axis!, b.axis!)) > 1 - 1e-9) {
      const w = sub(b.axisPoint!, a.axisPoint!), e = len(sub(w, scale(a.axis!, dot(w, a.axis!))));
      out = nearest(d, [e - a.radius! - b.radius!, Math.abs(a.radius! - b.radius!) - e, e + a.radius! + b.radius!, Math.abs(a.radius! - b.radius!) + e]);
    }
  } else if (A.kind !== "other" && B.kind !== "other") {
    const [pl, cy] = A.kind === "plane" ? [a, b] : [b, a];
    if (Math.abs(dot(pl.normal!, cy.axis!)) < 1e-6) { const e = Math.abs(dot(sub(cy.axisPoint!, pl.centroid), pl.normal!)); out = nearest(d, [e - cy.radius!, e + cy.radius!, cy.radius! - e]); }
  }
  // Across a round is its diameter: the nearest two of its small faces make a shorter chord beside the middle.
  if (A === B && out !== undefined) return out;
  // Only when it is the same place: a round's nearest line may have been cut away.
  return out !== undefined && Math.abs(out - d) <= 2.5 * MAKE_DEFLECTION + 0.002 * d ? out : d;
}
const nearest = (d: number, of: number[]) => of.reduce((m, x) => (Math.abs(x - d) < Math.abs(m - d) ? x : m));

/** Every two surfaces nearer than `most` with only material (`solid`) or only open space between them, each pair once at its nearest. */
function between(s: Shape, solid: boolean, most: number, only?: ReadonlySet<number>): Between[] {
  const best = new Map<string, Between>(), sign = solid ? -1 : 1, reach = most + 2 * MAKE_DEFLECTION;
  for (let t = 0; t < s.n.length; t++) {
    const st = s.surfOf[t]!;
    if (only && !only.has(st)) continue;
    const A = s.tri(t), nt = s.n[t]!;
    for (const u of s.bvh.query({ min: low(A), max: high(A) }, reach)) {
      if (u <= t || dot(nt, s.n[u]!) > -FACING) continue;
      const su = s.surfOf[u]!;
      if (only && !only.has(su)) continue;
      const B = s.tri(u);
      // On the wrong side of each other altogether.
      if (B.every((v) => sign * dot(sub(v, A[0]), nt) < 1e-7)) continue;
      s.spend(1);
      const key = st < su ? `${st} ${su}` : `${su} ${st}`, old = best.get(key);
      const [p, q, d] = triTri(A, B);
      if (d > reach || (old && d >= old.d)) continue;
      if (d < 1e-6) {
        // They meet: a wall or a slot that runs out to nothing, when they share a whole edge.
        if (A.filter((v) => B.some((w) => dist(v, w) < 1e-6)).length === 2) best.set(key, { a: st, b: su, ta: t, tb: u, d: 0, p, q });
        continue;
      }
      const ok = (x: Vec3, y: Vec3): boolean => {
        const w = sub(y, x), l = len(w);
        return (sign * dot(w, nt)) / l > FACING && (-sign * dot(w, s.n[u]!)) / l > FACING && !s.bvh.blocked(x, w, 1e-6, 1 - 1e-6);
      };
      // Two curved surfaces (a cone's or a ball's two sides): their nearest points make a chord shorter than the material
      // is thick, so those are measured straight in from the surface instead.
      const curved = s.surfs[st]!.kind !== "plane" && s.surfs[su]!.kind !== "plane" && (s.surfs[st]!.kind === "other" || s.surfs[su]!.kind === "other");
      if (!curved && ok(p, q)) { best.set(key, { a: st, b: su, ta: t, tb: u, d, p, q }); continue; }
      // The nearest corners may see each other through something else while the middles don't: try from inside each.
      for (const [from, to, nf0] of [[A, B, nt], [B, A, s.n[u]!]] as const) {
        const c = scale(add(add(from[0], from[1]), from[2]), 1 / 3);
        for (const v of [c, ...from.map((x) => add(scale(c, 0.4), scale(x, 0.6))), ...(curved ? from.map((x) => add(scale(c, 0.02), scale(x, 0.98))) : [])]) {
          const nf = curved ? s.normalAt(from === A ? t : u, v) : nf0;
          const no = s.n[from === A ? u : t]!, h = dot(sub(to[0], v), no) / (sign * dot(nf, no));
          const y = add(v, scale(nf, sign * h));
          if (h <= 0 || h > reach || dist(y, onTriangle(y, to)) > 1e-6 || (best.get(key)?.d ?? Infinity) <= h || s.bvh.blocked(v, sub(y, v), 1e-6, 1 - 1e-6)) continue;
          best.set(key, { a: st, b: su, ta: t, tb: u, d: h, ...(from === A ? { p: v, q: y } : { p: y, q: v }) });
        }
      }
    }
  }
  return [...best.values()].map((b) => ({ ...b, d: b.d ? besideRound(s, b, exactly(s.surfs[b.a]!, s.surfs[b.b]!, b.d), sign) : 0 })).filter((b) => b.d <= most);
}

/**
 * The thickness from a sharp edge to a face across from it, slantwise: a box rounded outside but square inside is thinnest
 * at that corner, where no two faces are near parallel. `solid`: from inside corners, through the material; else from outside
 * corners, over the open. Straight across is `between`'s already, so only ways more than `FACING` off both faces of the edge.
 */
function fromEdges(s: Shape, solid: boolean, most: number): Between[] {
  const best = new Map<string, Between>(), sign = solid ? -1 : 1;
  for (const e of s.edges) {
    const m = scale(add(e.p, e.q), 0.5), n1 = s.normalAt(e.a, m), n2 = s.normalAt(e.b, m);
    if (dot(n1, n2) > 0.985) continue;
    const far = s.tri(e.b).reduce((x, v) => (Math.abs(dot(sub(v, m), s.n[e.a]!)) > Math.abs(x) ? dot(sub(v, m), s.n[e.a]!) : x), 0);
    if (solid ? far <= 1e-9 : far >= -1e-9) continue;
    const along = norm(sub(e.q, e.p));
    for (const u of s.bvh.query({ min: low([e.p, e.q]), max: high([e.p, e.q]) }, most + 2 * MAKE_DEFLECTION)) {
      const st = s.surfOf[e.a]!, su = s.surfOf[u]!;
      if (su === st || su === s.surfOf[e.b]!) continue;
      s.spend(1);
      const T = s.tri(u);
      const tries: [Vec3, Vec3][] = [[e.p, onTriangle(e.p, T)], [e.q, onTriangle(e.q, T)], [m, onTriangle(m, T)], ...[0, 1, 2].map((k) => segSeg(e.p, e.q, T[k]!, T[(k + 1) % 3]!))];
      for (const [p, q] of tries) {
        const w = sub(q, p), l = len(w);
        if (l < 1e-6 || l > most + 2 * MAKE_DEFLECTION) continue;
        const c1 = (sign * dot(w, n1)) / l, c2 = (sign * dot(w, n2)) / l;
        if (c1 < 1e-3 || c2 < 1e-3 || c1 > FACING || c2 > FACING || Math.abs(dot(w, along)) / l > 0.5 || (-sign * dot(w, s.normalAt(u, q))) / l < FACING) continue;
        // On a round the small faces lie a little off it.
        const f = s.surfs[su]!.fit, t = f.surface === "cylinder" ? sub(p, f.axisPoint!) : undefined;
        const d = t ? Math.abs(len(sub(t, scale(f.axis!, dot(t, f.axis!)))) - f.radius!) : l;
        const key = `${Math.min(st, su)} ${Math.max(st, su)}`;
        if (d > most || (best.get(key)?.d ?? Infinity) <= d || s.bvh.blocked(p, w, 1e-6, 1 - 1e-4)) continue;
        best.set(key, { a: st, b: su, c: s.surfOf[e.b]!, ta: e.a, tb: u, d, p, q });
      }
    }
  }
  return [...best.values()];
}

/** Both ways of measuring together: where an edge is nearest, the faces that meet there aren't told a second time, a little thicker. */
function across(s: Shape, solid: boolean, most: number): Between[] {
  const edges = fromEdges(s, solid, most), is = (b: Between, x: number, y: number) => (b.a === x && b.b === y) || (b.a === y && b.b === x);
  return [...between(s, solid, most).filter((b) => !edges.some((e) => e.d <= b.d && (is(b, e.a, e.b) || is(b, e.c!, e.b)))), ...edges];
}

/** FITTED: a rounding turns away by up to `FACING`'s 25° and half a small face more, so it reads thinner by at most this share. */
const ROUNDED = 0.85;
/**
 * Where a wall's edge is rounded off (or a slot's bottom), the rounding still faces the other side and is nearer to it
 * than the wall is thick. That is the rounding, not a thin wall: the thickness beside it, where the rounding begins, counts.
 */
function besideRound(s: Shape, b: Between, d: number, sign: number): number {
  let out = d;
  for (const [i, at] of [[b.a, b.p], [b.b, b.q]] as const) {
    if (s.surfs[i]!.kind === "plane" || b.a === b.b) continue;
    // The nearest place where this surface runs smoothly into another one.
    let edge: { own: number; next: number; m: Vec3 } | undefined, far = Infinity;
    for (const e of s.smooth().get(i) ?? []) { const m = segSeg(at, at, e.p, e.q)[1], x = dist(m, at); if (x < far) { far = x; edge = { own: e.own, next: e.next, m }; } }
    if (!edge || far > 2 * d) continue;
    const [A, B, C] = s.tri(edge.next), c = scale(add(add(A, B), C), 1 / 3), from = add(edge.m, scale(sub(c, edge.m), 0.05));
    const n = s.normalAt(edge.next, from);
    // It has turned away from there by a little; not at all: a side that comes nearer; a lot: another side altogether (a slot's end).
    const turned = dot(s.normalAt(i === b.a ? b.ta : b.tb, at), n);
    if (turned > 0.985 || turned < 0.8) continue;
    const t = s.bvh.first(from, scale(n, sign), 1e-6, d / ROUNDED + 1e-6);
    if (t && -dot(n, s.n[t.tri]!) > FACING) out = Math.max(out, exactly(s.surfs[s.surfOf[edge.next]!]!, s.surfs[s.surfOf[t.tri]!]!, t.at));
  }
  return out;
}

/** Is `value` under `limit` by more than what the reading itself is off by? */
function under(s: Shape, b: Pick<Between, "a" | "b">, value: number, limit: number): boolean {
  const facets = s.exactNormals && [b.a, b.b].some((i) => s.surfs[i]!.kind === "other");
  return value < limit - (facets ? 2 * MAKE_DEFLECTION : SAME);
}

/** Findings of one check about the same size on surfaces that are one, or next to each other, are one finding. */
function joined(s: Shape, found: (MakeFinding & { surfs: number[] })[]): MakeFinding[] {
  const out: (MakeFinding & { surfs: number[] })[] = [];
  for (const f of [...found].sort((x, y) => (x.value ?? 0) - (y.value ?? 0))) {
    const same = out.find((o) => o.check === f.check && Math.abs((o.value ?? 0) - (f.value ?? 0)) <= 0.01 + 0.01 * (o.value ?? 0) && Math.abs((o.limit ?? 0) - (f.limit ?? 0)) < 0.01
      && f.surfs.some((x) => o.surfs.some((y) => x === y || s.next.get(x)?.has(y))));
    if (same) { same.surfs.push(...f.surfs); same.faces = [...new Set([...same.faces, ...f.faces])]; same.count += f.count; } else out.push({ ...f });
  }
  return out.map(({ surfs: _s, ...f }) => f);
}

export interface MakeInput { meshes: readonly StepMesh[]; making: Making; technology?: MakingTechnology; material?: "metal" | "plastic" }

export function makeCheck({ meshes, making, technology, material }: MakeInput): MakeResult {
  const s = new Shape(meshes);
  const process = making.process, notes: string[] = [], found: (MakeFinding & { surfs: number[] })[] = [], rows: MakeCheckRow[] = [];
  const lim = (c: MakeCheckId) => technology?.making.limits.find((l) => l.check === c);
  /** The limit's number, or undefined (and a row that says so). */
  const value = (l: MakeLimit | undefined): number | undefined => (l?.byMaterial ? material && l.byMaterial[material] : l?.value) ?? undefined;
  const surf = (i: number) => s.surfs[i]!;
  const add1 = (l: MakeLimit, f: Omit<MakeFinding, "why" | "level" | "unit" | "count" | "faces"> & { surfs: number[] }) =>
    found.push({ ...f, faces: [...new Set(f.surfs.flatMap((i) => surf(i).faces))], unit: l.unit, level: l.level, why: l.why, count: 1 });
  const from = technology?.name ?? "";

  // Walls, pins and printed lines: material between two surfaces.
  const wall = lim("wall"), feature = lim("feature"), pin = lim("pin");
  const [wv, fv, pv] = [value(wall), process === "fdm" ? value(feature) : undefined, process === "fdm" ? value(pin) : undefined];
  /** A size the maker takes although it is under the limit: a wall of exactly one printed line. */
  const taken = (l: MakeLimit | undefined, d: number) => l?.orExactly !== undefined && Math.abs(d - l.orExactly) <= 0.01;
  const thickest = Math.max(wv ?? 0, fv ?? 0, pv ?? 0);
  if (thickest) for (const b of across(s, true, thickest)) {
    const A = surf(b.a), round = b.a === b.b && A.kind === "cylinder" && !A.fit.hollow;
    if (round && !A.full) continue; // a rib's rounded end: its two sides are the wall
    const at = mid(b), surfs = [...new Set([b.a, b.b])], v = r3(b.d);
    if (fv !== undefined && under(s, b, b.d, fv)) add1(feature!, { check: "feature", surfs, at, value: v, limit: fv, words: round ? `A pin Ø${v} mm is thinner than one printed line (${fv} mm)` : `${b.d ? `${v} mm thick` : "It runs out to nothing"}: thinner than one printed line (${fv} mm)` });
    else if (round && process === "fdm") { if (pv !== undefined && under(s, b, b.d, pv)) add1(pin!, { check: "pin", surfs, at, value: v, limit: pv, words: `A pin Ø${v} mm; ${from} says at least Ø${pv} mm` }); }
    else if (wv !== undefined && under(s, b, b.d, wv) && !taken(wall, b.d)) add1(wall!, { check: "wall", surfs, at, value: v, limit: wv, words: `${b.d ? `A wall ${v} mm thick` : "A wall that runs out to nothing"}; ${from} says at least ${wv} mm${wall!.orExactly ? ` or exactly ${wall!.orExactly} mm` : ""}${wall!.byMaterial ? ` for ${material}` : ""}` });
  }

  // Gaps and holes.
  const holes = s.surfs.filter((x) => x.kind === "cylinder" && x.full && x.fit.hollow);
  const hole = lim("hole-diameter"), hv = value(hole);
  for (const h of holes) if (hv !== undefined && 2 * h.fit.radius! < hv - SAME) add1(hole!, { check: "hole-diameter", surfs: [h.id], at: h.fit.axisPoint!, value: r3(2 * h.fit.radius!), limit: hv, words: `A hole Ø${r3(2 * h.fit.radius!)} mm; ${from} says at least Ø${hv} mm` });
  const isHole = (b: Between) => b.a === b.b && holes.some((h) => h.id === b.a);
  if (process === "fdm") {
    const gap = lim("gap"), gv = value(gap);
    if (gv !== undefined) for (const b of across(s, false, gv)) {
      if (isHole(b) || (b.a === b.b && surf(b.a).kind === "cylinder") || !under(s, b, b.d, gv)) continue; // a slot's rounded end: its two sides are the gap
      add1(gap!, { check: "gap", surfs: [...new Set([b.a, b.b])], at: mid(b), value: r3(b.d), limit: gv, words: `${b.d ? `A gap ${r3(b.d)} mm wide` : "A gap that narrows to nothing"}; ${from} says at least ${gv} mm` });
    }
    const over = lim("overhang"), ov = value(over);
    if (ov !== undefined) overhangs(s, norm(making.up ?? [0, 0, 1]), ov, (x, angle, at, offBed) => add1(over!, { check: "overhang", surfs: [x.id], at, value: +angle.toFixed(1), limit: ov, words: `${offBed ? `It leans out ${+angle.toFixed(1)}° from vertical where it leaves the bed` : `${angle > 89.9 ? "It hangs level" : `It leans out ${+angle.toFixed(1)}° from vertical`} over nothing`}; ${from} says up to ${ov}° prints without support` }));
  } else {
    const sides = (making.sides ?? SIX_SIDES).map((d) => norm(d));
    const deep = lim("hole-depth"), dv = value(deep);
    if (dv !== undefined) for (const h of holes) {
      const depth = h.span![1] - h.span![0], ratio = depth / (2 * h.fit.radius!);
      if (ratio > dv + 1e-3) add1(deep!, { check: "hole-depth", surfs: [h.id], at: h.fit.axisPoint!, value: r3(ratio), limit: dv, depth: r3(depth), width: r3(2 * h.fit.radius!), words: `A hole Ø${r3(2 * h.fit.radius!)} mm goes ${r3(depth)} mm deep, ${+ratio.toFixed(1)} times its width; ${from} says up to ${dv} times` });
    }
    const narrow = new Map<number, number>();
    const pocket = lim("pocket-depth"), kv = value(pocket);
    if (kv !== undefined) pockets(s, sides, kv, isHole, (b, depth, side) => {
      for (const i of [b.a, b.b]) narrow.set(i, Math.max(narrow.get(i) ?? 0, b.d));
      add1(pocket!, { check: "pocket-depth", surfs: [...new Set([b.a, b.b])], at: mid(b), value: +(depth / b.d).toFixed(1), limit: kv, depth: r3(depth), width: r3(b.d), words: `${r3(depth)} mm deep from ${directionWords(side)} and ${r3(b.d)} mm wide, ${+(depth / b.d).toFixed(1)} times; ${from} says up to ${kv} times the cutter's width` });
    });
    const corner = lim("corner"), cv = value(corner);
    if (cv !== undefined) corners(s, sides, (surfs, at, radius, depth) => {
      const need = depth === undefined ? cv : cornerRadius(corner!, depth);
      if (radius >= need - SAME) return;
      // A narrow slot's rounded end is as wide as the slot: that is the slot's finding.
      if (radius && surfs.some((i) => (narrow.get(i) ?? 0) >= 2 * radius - SAME)) return;
      const says = `${from} needs R${up1(need)} mm${depth === undefined ? "" : ` at ${r3(depth)} mm deep`}`;
      add1(corner!, { check: "corner", surfs, at, value: r3(radius), limit: up1(need), ...(depth === undefined ? {} : { depth: r3(depth) }), words: `${radius ? `An inside corner of R${r3(radius)} mm` : "A sharp inside corner"}; ${says}` });
    });
    const step = reach(s, sides, (x, share, at) => found.push({
      check: "reach", level: "must", surfs: [x.id], faces: x.faces, at, unit: "mm", count: 1,
      words: `${share > 0.995 ? "No cutter reaches this face" : `No cutter reaches part of this face (about ${Math.max(1, Math.round(share * 100))} %)`} from ${making.sides ? sides.map(directionWords).join(", ") : "any of the six sides"}`,
      why: "A cutter comes in a straight line from one of the allowed sides",
    }));
    notes.push(`Reach is looked at from points about ${r3(step)} mm apart, along straight lines: it doesn't count the cutter's own thickness or its holder.`);
  }

  // What each check judged by, and what it couldn't.
  const findings = MAKE_CHECKS[process].flatMap((c) => joined(s, found.filter((f) => f.check === c)));
  for (const c of MAKE_CHECKS[process]) {
    const l = lim(c), v = value(l), src = technology && l && limitSource(technology, l);
    const any = findings.some((f) => f.check === c);
    const none = c !== "reach" && v === undefined;
    const state = none ? (l?.byMaterial ? "no-material" : "no-limit") : any ? "found" : "ok";
    const words = c === "reach" ? `from ${making.sides ? making.sides.map(directionWords).join(", ") : "all six sides"}`
      : none ? (l?.byMaterial ? `${l.byMaterial.metal} mm for metal, ${l.byMaterial.plastic} mm for plastic: set the part's material` : technology ? "no limit set: the maker's page doesn't say" : "no limit set: choose who makes it")
      : c === "overhang" ? `up to ${v}° from vertical` : c === "corner" ? `R${v} mm${l!.perDepth ? `, deeper than ${l!.flatTo ?? 0} mm R${v} + ${l!.perDepth} × the depth` : " or more"}` : l!.unit === "x" ? `up to ${v} times the width` : `at least ${c === "pin" || c === "hole-diameter" ? "Ø" : ""}${v} mm${l!.orExactly ? ` or exactly ${l!.orExactly} mm` : ""}`;
    rows.push({ check: c, title: CHECK_WORDS[c], state, limit: words, ...(src ? { source: src } : {}) });
  }
  const free = s.surfs.filter((x) => x.kind === "other").length;
  if (free && process === "milling") notes.push(`${free} face${free === 1 ? " is" : "s are"} neither flat nor round: how tightly ${free === 1 ? "it curves" : "they curve"} inwards isn't checked.`);
  if (process === "fdm" && findings.some((f) => f.check === "overhang")) notes.push("A short bridge held at both ends may print without support; this lists it all the same.");
  notes.push("A wall or a gap counts between faces within about 25° of parallel, and from a sharp edge to the face across from it.");
  return { checks: rows, findings, notes, triangles: s.n.length };
}
const mid = (b: Between): Vec3 => scale(add(b.p, b.q), 0.5);

/**
 * Printing: how far each surface leans out over nothing. What is no higher above the bed than the shape is read finely
 * (`MAKE_DEFLECTION`) rests on it: a round that starts level on the bed is judged from where it leaves it (`offBed`).
 */
function overhangs(s: Shape, up: Vec3, limit: number, tell: (x: Surf, angle: number, at: Vec3, offBed: boolean) => void) {
  let bed = Infinity;
  for (let t = 0; t < s.n.length; t++) for (const p of s.tri(t)) bed = Math.min(bed, dot(p, up));
  const rests = bed + MAKE_DEFLECTION, height = (p: Vec3) => dot(p, up);
  for (const x of s.surfs) {
    let worst = 0, at: Vec3 | undefined, offBed = false;
    for (const t of x.tris) {
      const v = s.tri(t);
      if (v.every((p) => height(p) <= rests)) continue;
      const c = scale(add(add(v[0], v[1]), v[2]), 1 / 3);
      const look = (p: Vec3, leaving: boolean) => {
        const down = -dot(s.normalAt(t, p), up);
        if (down <= 0) return;
        const angle = (Math.asin(Math.min(1, down)) * 180) / Math.PI;
        if (angle > worst + 1e-9) { worst = angle; at = leaving ? p : c; offBed = leaving; }
      };
      if (x.kind === "plane") { look(c, false); continue; }
      for (const p of [c, ...v]) if (height(p) > rests) look(p, false);
      // Where its edges leave the bed.
      for (let k = 0; k < 3; k++) {
        const a = v[k]!, b = v[(k + 1) % 3]!, ha = height(a), hb = height(b);
        if (ha > rests !== hb > rests) look(add(a, scale(sub(b, a), (rests - ha) / (hb - ha))), true);
      }
    }
    if (at && worst > limit + (x.kind === "other" ? 0.5 : 0.01)) tell(x, worst, at, offBed);
  }
}
/** Is it open all the way out from here? */
const open = (s: Shape, p: Vec3, n: Vec3, d: Vec3) => !s.bvh.blocked(add(p, scale(n, OFF)), d, 1e-6);

/** Milling: surfaces no allowed side sees all of. Returns how far apart the points looked from are. */
function reach(s: Shape, sides: Vec3[], tell: (x: Surf, share: number, at: Vec3) => void): number {
  const area = s.n.map((_, t) => { const [a, b, c] = s.tri(t); return len(cross(sub(b, a), sub(c, a))) / 2; });
  const total = area.reduce((x, y) => x + y, 0), step = Math.max(0.25, Math.sqrt((2 * total) / SAMPLES));
  for (const x of s.surfs) {
    let hidden = 0, all = 0, at: Vec3 | undefined;
    for (const t of x.tris) {
      const [a, b, c] = s.tri(t), k = Math.min(100, Math.max(1, Math.ceil(Math.max(dist(a, b), dist(b, c), dist(c, a)) / step)));
      // The k² small triangles' middles.
      for (let i = 0; i < k; i++) for (let j = 0; j < k - i; j++) for (const flip of j < k - i - 1 ? [0, 1] : [0]) {
        const u = (i + (flip ? 2 : 1) / 3) / k, v = (j + (flip ? 2 : 1) / 3) / k;
        const p = add(a, add(scale(sub(b, a), u), scale(sub(c, a), v))), n = s.normalAt(t, p), w = area[t]! / (k * k);
        const slack = x.kind === "other" ? 0.01 : 1e-4;
        all += w;
        if (!sides.some((d) => dot(n, d) >= -slack && open(s, p, n, d))) { hidden += w; at ??= p; }
      }
    }
    if (at) tell(x, hidden / all, at);
  }
  return step;
}

/** Milling: slots and pockets deeper than `most` times their narrowest width, from the allowed side that is best for each. */
function pockets(s: Shape, sides: Vec3[], most: number, skip: (b: Between) => boolean, tell: (b: Between, depth: number, side: Vec3) => void) {
  const is = (x: Surf, d: Vec3) => (x.kind === "plane" ? Math.abs(dot(x.fit.normal!, d)) < 1e-3 : x.kind === "cylinder" && Math.abs(dot(x.fit.axis!, d)) > 1 - 1e-6);
  const walls = new Set<number>();
  let deepest = 0;
  for (const d of sides) for (const x of s.surfs) if (is(x, d)) { walls.add(x.id); const [lo, hi] = s.along(x, d); deepest = Math.max(deepest, hi - lo); }
  if (!walls.size) return;
  for (const b of between(s, false, deepest / most, walls)) {
    const A = s.surfs[b.a]!, B = s.surfs[b.b]!;
    if (skip(b) || (b.a === b.b && A.kind === "cylinder" && !A.fit.hollow)) continue;
    if (b.a === b.b && b.d < 1e-6) continue;
    let best: { depth: number; side: Vec3 } | undefined;
    for (const d of sides) {
      if (!is(A, d) || !is(B, d) || s.bvh.blocked(mid(b), d, 1e-6)) continue;
      const [a0, a1] = s.along(A, d), [b0, b1] = s.along(B, d), depth = Math.min(a1, b1) - Math.max(a0, b0);
      if (!best || depth < best.depth) best = { depth, side: d };
    }
    if (best && best.depth > most * b.d + SAME) tell(b, best.depth, best.side);
  }
}

/** Milling: inside corners and the radius each has: 0 for a sharp one. Those a flat or a round cutter makes from another side aren't told. */
function corners(s: Shape, sides: Vec3[], tell: (surfs: number[], at: Vec3, radius: number, depth: number | undefined) => void) {
  // Rounded ones.
  for (const x of s.surfs) {
    if (x.kind !== "cylinder" || !x.fit.hollow || x.full) continue;
    const pts = x.tris.map((t) => { const [a, b, c] = s.tri(t), p = scale(add(add(a, b), c), 1 / 3); return [p, s.normalAt(t, p)] as const; });
    const sees = (d: Vec3) => pts.every(([p, n]) => dot(n, d) >= -1e-3 && open(s, p, n, d));
    const along = sides.filter((d) => Math.abs(dot(d, x.fit.axis!)) > 1 - 1e-6);
    // From across its axis a round-nosed cutter makes it, whatever its depth.
    if (sides.some((d) => !along.includes(d) && sees(d)) || !along.some(sees)) continue;
    const m = pts[pts.length >> 1]!;
    tell([x.id], m[0], x.fit.radius!, x.span![1] - x.span![0]);
  }
  // Sharp ones: an edge the material goes round by less than half a turn.
  const sharp = new Map<string, { surfs: [number, number]; pts: Vec3[]; at: Vec3; long: number }>();
  for (const e of s.edges) {
    const A = s.surfs[s.surfOf[e.a]!]!, B = s.surfs[s.surfOf[e.b]!]!, m = scale(add(e.p, e.q), 0.5);
    const n1 = s.normalAt(e.a, m), n2 = s.normalAt(e.b, m);
    if (dot(n1, n2) > (s.exactNormals || (A.kind !== "other" && B.kind !== "other") ? 0.985 : 0.87)) continue; // smooth: one runs into the other
    const far = s.tri(e.b).reduce((x, v) => (Math.abs(dot(sub(v, m), s.n[e.a]!)) > Math.abs(x) ? dot(sub(v, m), s.n[e.a]!) : x), 0);
    if (far <= 1e-9) continue; // an outside corner
    // A drill's own point at the end of its hole.
    const h = [A, B].find((x) => x.kind === "cylinder" && x.full && x.fit.hollow);
    if (h && Math.abs(dot(sub(e.p, e.q), h.fit.axis!)) < 1e-4) continue;
    const out = norm(add(n1, n2));
    if (sides.some((d) => ((dot(n1, d) > 1 - 1e-6 && dot(n2, d) > -1e-3) || (dot(n2, d) > 1 - 1e-6 && dot(n1, d) > -1e-3)) && open(s, m, out, d))) continue; // a flat cutter's own corner
    const key = A.id < B.id ? `${A.id} ${B.id}` : `${B.id} ${A.id}`, k = sharp.get(key), l = dist(e.p, e.q);
    if (!k) sharp.set(key, { surfs: [A.id, B.id], pts: [e.p, e.q], at: m, long: l });
    else { k.pts.push(e.p, e.q); if (l > k.long) { k.long = l; k.at = m; } }
  }
  for (const k of sharp.values()) {
    const dir = norm(sub(k.pts[1]!, k.pts[0]!));
    const straight = k.pts.every((p) => { const w = sub(p, k.pts[0]!); return len(sub(w, scale(dir, dot(w, dir)))) < 0.01; });
    const h = k.pts.map((p) => dot(sub(p, k.pts[0]!), dir));
    tell(k.surfs, k.at, 0, straight && sides.some((d) => Math.abs(dot(d, dir)) > 1 - 1e-6) ? Math.max(...h) - Math.min(...h) : undefined);
  }
}
