/**
 * An exact (B-rep) solid from a triangle mesh whose faces are all flat, round, conical or ball-shaped (Niulang 0248),
 * written as STEP text. Portable, our own; it reads no file and calls no engine. What it does:
 *
 *  1. The faces are those `mesh-regions.ts` found (Niulang 0242); what that calls "other" is tried as one cone or ball
 *     per connected area. Anything left is an area that isn't recognised: its triangles stay as they are, each a small flat
 *     face of its own, counted apart and named so in the STEP (Niulang 0256). Over half of the surface: nothing is built.
 *  2. Directions that are parallel or square to within what the points can tell are made exactly so, and each surface is
 *     fitted again to its own points with that direction. Sizes stay as measured.
 *  3. Where three or more faces meet is a corner: the point nearest the mesh's own that is on all their surfaces. Between
 *     corners two faces meet along the line, circle, ellipse or (two rounds crossing) a cubic curve through points on both.
 *  4. Loops of those edges bound each face, the material's side as the mesh has it.
 *
 * It refuses, in words, whenever a step doesn't come out within the mesh's own fit. The caller still has to check the
 * result: that the solid is closed and valid (the engine), and how far it is from the mesh (`mesh-compare.ts`).
 */
import { eigen, type MeshBody, solve, weld } from "./mesh-regions.ts";

type V3 = [number, number, number];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: V3): V3 => { const l = len(a); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
const square = (a: V3): V3 => unit(cross(a, Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));

/** A surface: `at` on the plane, on the axis, the cone's tip or the ball's middle; `dir` the plane's normal (out of the part), the axis, or the way the cone opens. */
export interface ExactSurface {
  kind: "plane" | "cylinder" | "cone" | "sphere";
  at: V3;
  dir: V3;
  /** Cylinder and ball. */
  r: number;
  /** Cone: half its opening angle, radians. */
  half: number;
  /** Round ones: the material is outside it (a hole). */
  hollow: boolean;
}

/** Signed distance from a surface (near it), and its direction of growth there. */
export function offSurface(s: ExactSurface, p: V3): { d: number; g: V3 } {
  const q = sub(p, s.at);
  if (s.kind === "plane") return { d: dot(q, s.dir), g: s.dir };
  if (s.kind === "sphere") { const l = len(q); return { d: l - s.r, g: unit(q) }; }
  const h = dot(q, s.dir), w = sub(q, mul(s.dir, h)), rho = len(w), u = unit(w);
  if (s.kind === "cylinder") return { d: rho - s.r, g: u };
  const c = Math.cos(s.half), n = Math.sin(s.half);
  return { d: rho * c - h * n, g: sub(mul(u, c), mul(s.dir, n)) };
}

/** The most faces of a part made exact: the engine reads and checks each, and a part with more is a free shape in facets. A choice. */
export const EXACT_FACES = 1000;
/**
 * The most of the surface that may stay as triangles (Niulang 0256). A choice: past half, how finely the points say where a
 * surface is would be read off the smaller part, and most of what is called exact would be the mesh itself.
 */
export const MOST_KEPT = 0.5;
/** What a kept triangle's face is called in the STEP. */
export const KEPT_FACE = "kept from the mesh";
/** What the thin flat face between a kept triangle's straight side and a round's arc is called there. */
export const JOIN_FACE = "joins a kept triangle";
/** The most triangles kept: each is a face the engine reads and checks. FITTED to the time a request has: 4096 took about 20 s to try (WebAssembly, a busy 4-core laptop), and keeping 1920 held up others for 0.65 s. */
export const EXACT_KEPT = 5000;
/** "12 %", "under 1 %", for a share of the surface. */
export const shareWords = (share: number): string => (share < 0.01 ? "under 1 %" : `${Math.round(100 * share)} %`);
/** Neighbouring strips of a round turn less than this (as mesh-regions.ts MAX_STEP_DEG), so its flats stand off it at most r (1 - cos(half)). */
const SMOOTH = Math.cos((42.5 * Math.PI) / 180);

/** Why a mesh can't be made exact, in words; `areas`: the faces (by number, over all of the file's meshes) that weren't recognised. */
export class NotExact extends Error {
  readonly areas?: { faces: number[]; count: number; share: number };
  constructor(message: string, areas?: { faces: number[]; count: number; share: number }) {
    super(message);
    if (areas) this.areas = areas;
  }
}

export interface ExactShape {
  /** The solid as STEP (AP214), mm. */
  step: string;
  /** How many faces of each kind. */
  faces: { flat: number; round: number; cone: number; ball: number };
  /** What isn't recognised and stays as the mesh's flat triangles, each one face, after all the others in the STEP; not in `faces`. */
  kept?: Kept;
  /** The surfaces in the order the STEP has them, for tests and words. */
  surfaces: ExactSurface[];
  /** With triangles kept: how many of the faces written may at most become part of a neighbour in the same plane when it is read. */
  merges?: number;
  /** How far the mesh's corner points are from the surface of the face they lie on, mm: the largest and the root mean square. */
  points: { max: number; rms: number };
  /** How far the mesh's flat triangles stand off the round surfaces and edges they stand for, mm, at most: the mesh's own coarseness. */
  coarse: number;
  /** Of the round, cone and ball faces drawn with few flat sides: the fewest a full turn, and how many faces have 36 or fewer. A bar with that many sides looks the same. */
  sides?: { n: number; faces: number };
  /** The most the volume may differ from the mesh's, mm³: each round face's own triangles against its surface, and the fit over the rest. */
  volumeRoom: number;
  /** The mesh's volume, mm³. */
  volume: number;
  /** How far the points may be from their surfaces before it's refused, mm (from the mesh's own rounding). */
  within: number;
}

/** Areas kept as the mesh's flat triangles: how many triangles and connected areas, and their share of the mesh's surface (0 to 1). */
export interface Kept {
  triangles: number;
  areas: number;
  share: number;
  /** Of `share`, what was recognised but stays triangles too, because it couldn't be made or joined to what is beside it. Left out when none. */
  beside?: number;
  /** Thin flat faces between a kept triangle's straight side and the arc of a round it runs into, no wider than the mesh stands off that round; not among `triangles`. */
  joins: number;
  /** The mesh's faces (by number) that hold them. */
  faces: number[];
}

interface Region { tris: number[]; s: ExactSurface; faces: number[]; width: number; err: number; rough: boolean; /** One triangle of an area that isn't recognised. */ kept?: boolean }

/** Kept triangles too thin to be faces: their long side is swapped with the neighbour's, and all is done again. Half-sides, by number. */
class Swap extends Error {
  readonly sides: number[];
  constructor(sides: number[]) { super("a triangle that would be kept is too thin to be a face"); this.sides = sides; }
}
/** A recognised face that can't be joined to a kept triangle beside it: it is kept as triangles too, and all is done again. */
class GiveUp extends Error {
  readonly tris: number[];
  constructor(tris: number[]) { super("a face can't be joined to the triangles beside it"); this.tris = tris; }
}

/** Least squares by Gauss–Newton with numeric derivatives, for the few parameters of a cone. */
function refine(x0: number[], f: (x: number[]) => number[], steps: number[], rounds = 12): number[] {
  let x = x0, r = f(x), best = r.reduce((s, v) => s + v * v, 0);
  for (let it = 0; it < rounds; it++) {
    const J = x.map((_, i) => { const h = steps[i]!, a = x.slice(), b = x.slice(); a[i]! += h; b[i]! -= h; const p = f(a), q = f(b); return p.map((v, k) => (v - q[k]!) / (2 * h)); });
    const scale = steps.map((s) => s);
    const A = J.map((a, i) => J.map((b, j) => a.reduce((s, v, k) => s + v * b[k]!, 0) * scale[i]! * scale[j]!)), g = J.map((a, i) => -a.reduce((s, v, k) => s + v * r[k]!, 0) * scale[i]!);
    const top = Math.max(...A.map((row, i) => row[i]!)) || 1;
    const d = solve(A.map((row) => row.map((v) => v / top)), g.map((v) => v / top));
    if (!d) break;
    const y = x.map((v, i) => v + d[i]! * scale[i]!), ry = f(y), e = ry.reduce((s, v) => s + v * v, 0);
    if (!(e < best)) break;
    const done = best - e < 1e-14 * best;
    x = y; r = ry; best = e;
    if (done) break;
  }
  return x;
}

/**
 * The solid. `body`: one reading of a mesh file. Throws `NotExact`. `straight`: every round, cone and ball beside an
 * unrecognised area stays as triangles too, so all their edges are straight; for when the engine doesn't take the other.
 */
export function exactShape(body: MeshBody, o: { straight?: boolean } = {}): ExactShape {
  const flat = new Set<number>(), swaps: number[] = [];
  for (;;) {
    try { return shapeWith(body, flat, swaps, !!o.straight); }
    catch (e) {
      if (e instanceof Swap) { swaps.push(...e.sides); continue; } // a triangle is swapped once at most, so this ends
      if (!(e instanceof GiveUp)) throw e;
      const was = flat.size;
      for (const t of e.tris) flat.add(t);
      if (flat.size === was) throw new NotExact("a face can't be joined to the triangles beside it"); // each time round keeps more, so this ends
    }
  }
}

/** `flat`: triangles of recognised faces that stay triangles, as they can't be joined to an unrecognised area. */
function shapeWith(body: MeshBody, flat: ReadonlySet<number>, swaps: readonly number[], straight: boolean): ExactShape {
  const { about } = body;
  if (!about.closed) throw new NotExact("the mesh isn't closed, so it has no inside to make a solid of");
  if (body.meshes.length !== 1) throw new NotExact(`the file holds ${body.meshes.length} separate objects: only one solid is made exact at a time`);
  const src = body.meshes[0]!, P0 = Float64Array.from(src.attributes.position.array), I0 = src.index.array;
  let most = 0;
  for (const x of P0) most = Math.max(most, Math.abs(x));
  const w = weld(P0, Math.max(1e-5 * most, 1e-9)); // as the reader joined them (mesh-regions.ts)
  const P = w.points, tri = Uint32Array.from(I0, (i) => w.of[i]!), nt = tri.length / 3;
  const pt = (v: number): V3 => [P[3 * v]!, P[3 * v + 1]!, P[3 * v + 2]!];

  // ── Neighbours: each half-side's other half ──
  const other = new Int32Array(tri.length);
  const to = (h: number) => tri[h % 3 === 2 ? h - 2 : h + 1]!, next = (h: number) => (h % 3 === 2 ? h - 2 : h + 1), prev = (h: number) => (h % 3 === 0 ? h + 2 : h - 1);
  const joinUp = () => {
    other.fill(-1);
    const seen = new Map<number, number>(), key = (a: number, b: number) => a * (P.length / 3) + b;
    for (let h = 0; h < tri.length; h++) { const k = key(tri[h]!, to(h)); if (seen.has(k)) throw new NotExact("the mesh's triangles don't fit together: two run the same way along one side"); seen.set(k, h); }
    for (let h = 0; h < tri.length; h++) { const o = seen.get(key(to(h), tri[h]!)); if (o === undefined) throw new NotExact(most > 50 * len(sub(about.bbox[1], about.bbox[0])) ? "it lies so far from its file's origin that its points can't be told apart. Move it nearer in the program it came from" : "some of its points are too close together to tell apart, so its triangles don't join up"); other[h] = o; }
  };
  joinUp();
  for (const h of swaps) {
    // a–b with c on one side and d on the other becomes c–d.
    const o = other[h]!, a = tri[h]!, b = tri[o]!, c = tri[prev(h)]!, d = tri[prev(o)]!, t = Math.floor(h / 3), u = Math.floor(o / 3);
    tri.set([a, d, c], 3 * t); tri.set([d, b, c], 3 * u);
    joinUp();
  }
  // One shell, and every point with one ring of triangles about it.
  {
    const seen = new Uint8Array(nt), stack = [0];
    seen[0] = 1;
    let n = 1;
    while (stack.length) { const t = stack.pop()!; for (let k = 0; k < 3; k++) { const o = Math.floor(other[3 * t + k]! / 3); if (!seen[o]) { seen[o] = 1; n++; stack.push(o); } } }
    if (n < nt) throw new NotExact("the mesh is more than one closed shell (separate solids, or a hollow inside): only one solid without a closed hollow is made exact");
  }
  const cr = (t: number): V3 => { const a = pt(tri[3 * t]!); return cross(sub(pt(tri[3 * t + 1]!), a), sub(pt(tri[3 * t + 2]!), a)); };
  const N: V3[] = [], area = new Float64Array(nt);
  let volume = 0, allArea = 0;
  const mid: V3 = [0, 1, 2].map((k) => (about.bbox[0][k]! + about.bbox[1][k]!) / 2) as V3;
  for (let t = 0; t < nt; t++) { const c = cr(t); N.push(unit(c)); area[t] = len(c) / 2; allArea += area[t]!; volume += dot(sub(pt(tri[3 * t]!), mid), c) / 6; }
  if (!(volume > 0)) throw new NotExact("the mesh encloses no volume");
  const pointsOf = (ts: readonly number[]) => { const s = new Set<number>(); for (const t of ts) for (let k = 0; k < 3; k++) s.add(tri[3 * t + k]!); return [...s]; };

  // ── The faces found, and what is left tried as cones and balls ──
  // Pieces of one round are joined further down, so more are taken here than may be left; a free shape in facets stops at once.
  if (src.brep_faces.length > 20 * EXACT_FACES) throw new NotExact(`the mesh has ${src.brep_faces.length} separate faces: it is a free shape in facets, not flat and round faces`);
  // How finely the points say where a surface is: single precision, or twice what half of the surface fits to (not the worst face:
  // a facet the reader grew over two strips of a round fits badly and says nothing about the points). The rounds are asked alone
  // too: a file written to 0.001 mm has its level faces exactly level, and only the rounds show it.
  let step = 1.2e-7 * most;
  for (const kinds of [["plane", "cylinder"], ["cylinder"]]) {
    const fits = src.brep_faces.flatMap(({ fit }) => (fit?.fit && !fit.fit.rough && kinds.includes(fit.surface) ? [{ e: fit.fit.max, a: fit.area }] : [])).sort((x, y) => x.e - y.e);
    let half = fits.reduce((s, f) => s + f.a, 0) / 2;
    for (const f of fits) { half -= f.a; if (half <= 0) { step = Math.max(step, 2 * f.e); break; } }
  }
  // A file whose every number has at most 3, 4 or 5 decimals was written to that many: its points are up to 0.87 of the last one off.
  let written = 0;
  for (const unit of [1, 25.4]) for (const d of [1e-3, 1e-4, 1e-5]) {
    if (written || (1.2e-7 * most) / unit > d / 8) continue; // finer than single precision says anything about
    let all = true;
    for (let i = 0; all && i < tri.length; i++) for (const x of pt(tri[i]!)) if (Math.abs(x / unit - Math.round(x / unit / d) * d) > (1.2e-7 * most) / unit) { all = false; break; }
    if (all) written = 0.87 * d * unit;
  }
  const regions: Region[] = [], unknown: { tris: number[]; face: number }[] = [], loose: { tris: number[]; face: number }[] = [];
  src.brep_faces.forEach((f, i) => {
    const tris = Array.from({ length: f.last - f.first + 1 }, (_, k) => f.first + k), fit = f.fit;
    if (!fit) return void loose.push({ tris, face: i });
    const base = { tris, faces: [i], width: 0, err: Math.max(step, fit.fit?.max ?? 0), rough: !!fit.fit?.rough };
    if (fit.surface === "plane") regions.push({ ...base, s: { kind: "plane", at: fit.axisPoint ?? fit.centroid, dir: unit(fit.normal!), r: 0, half: 0, hollow: false } });
    else if (fit.surface === "cylinder") regions.push({ ...base, s: { kind: "cylinder", at: fit.axisPoint!, dir: unit(fit.axis!), r: fit.radius!, half: 0, hollow: !!fit.hollow } });
    else loose.push({ tris, face: i });
  });
  /** One cylinder through both, or undefined when their points don't lie on one: pieces of one round, each too short an arc to say its size well alone. */
  const together = (a: Region, b: Region): ExactSurface | undefined => {
    if (a.s.kind !== "cylinder" || b.s.kind !== "cylinder" || a.rough || b.rough || a.s.hollow !== b.s.hollow) return undefined;
    if (len(cross(a.s.dir, b.s.dir)) > 0.02 || Math.abs(a.s.r - b.s.r) > 0.05 * Math.max(a.s.r, b.s.r) || len(cross(sub(b.s.at, a.s.at), a.s.dir)) > 0.1 * a.s.r) return undefined;
    return cylinderOn([...pointsOf(a.tris), ...pointsOf(b.tris)], a.s, 2 * Math.max(a.err, b.err, step));
  };
  function cylinderOn(vs: number[], s0: ExactSurface, room: number): ExactSurface | undefined {
    const ps = vs.map(pt), some = ps.length > 600 ? ps.filter((_, i) => i % Math.ceil(ps.length / 600) === 0) : ps, u = square(s0.dir), v = cross(s0.dir, u);
    const c0 = mul(ps.reduce(add, [0, 0, 0]), 1 / ps.length), at = add(s0.at, mul(s0.dir, dot(sub(c0, s0.at), s0.dir)));
    const of = (x: number[]): ExactSurface => ({ ...s0, at: add(at, add(mul(u, x[0]!), mul(v, x[1]!))), dir: unit(add(s0.dir, add(mul(u, x[2]!), mul(v, x[3]!)))), r: s0.r + x[4]! });
    const h = 1e-4 * s0.r, s = of(refine([0, 0, 0, 0, 0], (q) => { const f = of(q); return some.map((p) => offSurface(f, p).d); }, [h, h, 1e-4, 1e-4, h]));
    return s.r > 0 && ps.every((p) => Math.abs(offSurface(s, p).d) <= room) ? s : undefined;
  }
  const rounds = regions.filter((r) => r.s.kind === "cylinder").sort((a, b) => b.tris.length - a.tris.length);
  if (rounds.length <= EXACT_FACES) for (let i = 0; i < rounds.length; i++) for (let j = rounds.length - 1; j > i; j--) {
    const s = together(rounds[i]!, rounds[j]!);
    if (!s) continue;
    const a = rounds[i]!, b = rounds[j]!;
    a.s = s; a.tris = [...a.tris, ...b.tris]; a.faces.push(...b.faces); a.err = Math.max(a.err, b.err);
    rounds.splice(j, 1);
    regions.splice(regions.indexOf(b), 1);
  }
  // What the reader left over beside a surface it lies wholly on belongs to that: needle triangles, whose own direction means
  // nothing, and strips of a round that a crossing cut into small pieces (some of them "flat": one triangle always is).
  {
    const free = new Set(loose.flatMap((l) => l.tris)), home = new Map<number, Region>();
    // A flat that reaches a strip or two into the round it runs into (the reader's rounding is coarser than these points):
    // the plane of its largest triangles, and what isn't on that looks for its place again.
    for (const r of regions) {
      if (r.s.kind !== "plane" || r.rough || r.err <= 2 * step) continue;
      const big = Math.max(...r.tris.map((t) => area[t]!)), t0 = r.tris.find((t) => area[t] === big)!;
      let s = { ...r.s, at: pt(tri[3 * t0]!), dir: N[t0]! }, on: number[] = [];
      for (let it = 0; it < 4; it++) {
        on = r.tris.filter((t) => [0, 1, 2].every((k) => Math.abs(offSurface(s, pt(tri[3 * t + k]!)).d) <= 2 * step));
        if (!on.length) break;
        const ps = pointsOf(on).map(pt), c = mul(ps.reduce(add, [0, 0, 0]), 1 / ps.length), M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
        for (const p of ps) { const q = sub(p, c); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) M[i]![j]! += q[i]! * q[j]!; }
        const n = eigen(M)[0]!.vector;
        s = { ...s, at: c, dir: dot(n, s.dir) < 0 ? mul(n, -1) : n };
      }
      if (on.reduce((x, t) => x + area[t]!, 0) < 0.5 * r.tris.reduce((x, t) => x + area[t]!, 0)) continue;
      const kept = new Set(on);
      for (const t of r.tris) if (!kept.has(t)) { free.add(t); home.set(t, r); }
      r.tris = on; r.s = s; r.err = Math.max(step, ...pointsOf(on).map((v) => Math.abs(offSurface(s, pt(v)).d)));
    }
    const on = new Int32Array(nt).fill(-1);
    regions.forEach((r, i) => { for (const t of r.tris) on[t] = i; });
    const stands = (t: number, s: ExactSurface): number => Math.max(...[0, 1, 2].map((k) => Math.abs(offSurface(s, mul(add(pt(tri[3 * t + k]!), pt(to(3 * t + k))), 0.5)).d)));
    const ownOf = () => regions.map((r) => (r.s.kind !== "plane" ? r.tris.reduce((m, t) => Math.max(m, stands(t, r.s)), 0) : 0));
    let own = ownOf();
    /** `times`: how much farther a triangle may stand off a round than that round's own strips do (twice as wide a strip: 4 times). */
    const fits = (t: number, i: number, times: number): boolean => {
      const r = regions[i]!, c = [0, 1, 2].map((k) => pt(tri[3 * t + k]!)), room = 2 * Math.max(r.err, step), long = Math.max(len(sub(c[0]!, c[1]!)), len(sub(c[1]!, c[2]!)), len(sub(c[2]!, c[0]!)));
      if (r.rough || !c.every((p) => Math.abs(offSurface(r.s, p).d) <= room)) return false;
      const o = offSurface(r.s, mul(add(add(c[0]!, c[1]!), c[2]!), 1 / 3)), needle = area[t]! < 2 * long * room;
      if (r.s.kind === "plane") return needle || dot(o.g, N[t]!) > 0.99;
      return stands(t, r.s) <= Math.min(times * own[i]!, r.s.kind === "cylinder" ? r.s.r * (1 - Math.cos((21.25 * Math.PI) / 180)) : Infinity) + room && (needle || dot(o.g, N[t]!) * (r.s.hollow ? -1 : 1) > SMOOTH);
    };
    const besides = (t: number) => [0, 1, 2].map((k) => Math.floor(other[3 * t + k]! / 3));
    const gone = new Set<number>();
    const settleAll = () => { for (let again = true, pass = 0; again && pass < 50; pass++) {
      again = false;
      const stack = [...free];
      while (stack.length) {
        const t = stack.pop()!;
        if (!free.has(t)) continue;
        const r = besides(t).map((o) => on[o]!).find((i) => i >= 0 && fits(t, i, 4.5));
        if (r === undefined) continue;
        free.delete(t); on[t] = r; regions[r]!.tris.push(t); again = true;
        for (const o of besides(t)) if (free.has(o)) stack.push(o);
      }
      // A flat on a round is a real one (a D) unless it stands off it hardly more than the round's own strips.
      regions.forEach((b, i) => {
        if (gone.has(i) || b.s.kind !== "plane" || b.rough) return;
        const near = new Set(b.tris.flatMap((t) => besides(t).map((o) => on[o]!)));
        for (const a of near) if (a >= 0 && a !== i && regions[a]!.s.kind !== "plane" && b.tris.every((t) => fits(t, a, 2.5))) {
          for (const t of b.tris) { on[t] = a; regions[a]!.tris.push(t); }
          gone.add(i); again = true;
          break;
        }
      });
    } };
    settleAll();
    // Nowhere better: back where the reader had them.
    let back = false;
    for (const [t, r] of home) if (free.delete(t)) { on[t] = regions.indexOf(r); r.tris.push(t); for (let k = 0; k < 3; k++) r.err = Math.max(r.err, Math.abs(offSurface(r.s, pt(tri[3 * t + k]!)).d)); back = true; }
    if (back) settleAll();
    const keep = regions.filter((_, i) => !gone.has(i));
    regions.length = 0;
    regions.push(...keep);
    for (const l of loose) {
      // Each connected area of the rest, parted at sharp sides too.
      const tris = l.tris.filter((t) => free.has(t)), left = new Set(tris);
      for (const seed of tris) {
        if (!left.delete(seed)) continue;
        const part = [seed];
        for (let j = 0; j < part.length; j++) for (let k = 0; k < 3; k++) { const o = Math.floor(other[3 * part[j]! + k]! / 3); if (left.has(o) && dot(N[o]!, N[part[j]!]!) > SMOOTH) { left.delete(o); part.push(o); } }
        const fine = coneOrBall(part, step), s = fine ?? (written > step ? coneOrBall(part, written) : undefined);
        if (s) { regions.push({ tris: part, faces: [l.face], width: 0, err: fine ? step : written, rough: false, s }); for (const t of part) free.delete(t); }
        else unknown.push({ tris: part, face: l.face });
      }
    }
    // The rounds, cones and balls found just now take what is theirs too: a strip of one that was read as a flat, and leftovers.
    gone.clear();
    own = ownOf();
    on.fill(-1);
    regions.forEach((r, i) => { for (const t of r.tris) on[t] = i; });
    settleAll();
    const last = regions.filter((_, i) => !gone.has(i));
    regions.length = 0;
    regions.push(...last);
    for (let i = unknown.length - 1; i >= 0; i--) { unknown[i]!.tris = unknown[i]!.tris.filter((t) => free.has(t)); if (!unknown[i]!.tris.length) unknown.splice(i, 1); }
  }
  // ── What isn't recognised, and what can't be joined to it, stays as triangles ──
  const keptTris: number[] = [];
  let kept: Kept | undefined;
  if (unknown.length) {
    const notKnown = unknown.flatMap((u) => u.tris), given = regions.flatMap((r) => r.tris.filter((t) => flat.has(t)));
    keptTris.push(...notKnown, ...given);
    const areaOf = (ts: readonly number[]) => ts.reduce((x, t) => x + area[t]!, 0) / allArea, share = areaOf(keptTris), beside = areaOf(given);
    const faceOf = new Int32Array(nt);
    src.brep_faces.forEach((f, i) => faceOf.fill(i, f.first, f.last + 1));
    const left = new Set(keptTris);
    let areas = 0;
    for (const t0 of keptTris) {
      if (!left.delete(t0)) continue;
      areas++;
      const part = [t0];
      for (let j = 0; j < part.length; j++) for (let k = 0; k < 3; k++) { const x = Math.floor(other[3 * part[j]! + k]! / 3); if (left.delete(x)) part.push(x); }
    }
    kept = { triangles: keptTris.length, areas, share, joins: 0, ...(beside ? { beside } : {}), faces: [...new Set(keptTris.map((t) => faceOf[t]!))].sort((x, y) => x - y) };
    // What isn't recognised is said apart from what was and can't be joined to it.
    const what = unknown.length === 1 ? "one area isn't" : `${unknown.length} areas aren't`;
    const no = (why: string) => new NotExact(`${what} flat, round, a cone or a ball (${shareWords(share - beside)} of the surface)${beside ? `, and another ${shareWords(beside)} is, but can't be made or joined to ${unknown.length === 1 ? "it" : "them"}` : ""}: ${why}`, { faces: kept!.faces, count: areas, share });
    if (share > MOST_KEPT) throw no(`over ${100 * MOST_KEPT} % would stay the mesh's triangles, so most of it would only look exact`);
    if (keptTris.length > EXACT_KEPT) throw no(`they are ${keptTris.length} triangles; the most that are kept is ${EXACT_KEPT}. Fewer triangles on the mesh first may help`);
    const out = new Set(keptTris);
    for (const r of regions) r.tris = r.tris.filter((t) => !out.has(t));
    const rest = regions.filter((r) => r.tris.length);
    regions.length = 0;
    regions.push(...rest);
  }

  /** A round, a cone or a ball on which every point of an area lies. Those with straight strips first: straight strips are a cone's, and two rings of points lie on a ball too. */
  function coneOrBall(ts: number[], tol: number): ExactSurface | undefined {
    const vs = pointsOf(ts), ps = vs.map(pt), room = Math.max(4 * tol, 2e-6 * most);
    if (ps.length < 5 || ts.length < 4) return undefined;
    const c0 = mul(ps.reduce(add, [0, 0, 0]), 1 / ps.length), size = Math.max(...ps.map((p) => len(sub(p, c0))));
    const right = (s: ExactSurface) => {
      if (!ps.every((p) => Math.abs(offSurface(s, p).d) <= room)) return undefined;
      let out = 0, most2 = 0;
      for (const t of ts) {
        const m = mul(add(add(pt(tri[3 * t]!), pt(tri[3 * t + 1]!)), pt(tri[3 * t + 2]!)), 1 / 3), o = offSurface(s, m);
        const side = dot(o.g, N[t]!);
        out += side * area[t]!;
        if (Math.abs(side) < 0.9) most2 = 1; // the triangle doesn't lie along the surface
      }
      if (most2) return undefined;
      return { ...s, hollow: out < 0 };
    };
    {
      const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], m: V3 = [0, 0, 0];
      let A = 0;
      for (const t of ts) { A += area[t]!; for (let i = 0; i < 3; i++) m[i]! += N[t]![i]! * area[t]!; }
      for (let i = 0; i < 3; i++) m[i]! /= A;
      for (const t of ts) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) M[i]![j]! += area[t]! * (N[t]![i]! - m[i]!) * (N[t]![j]! - m[j]!);
      const e = eigen(M);
      if (e[1]!.value > 1e-6 * A) {
        let a = e[0]!.vector;
        // A round whose two ends are cut into different numbers of steps has no strips along it, so the reader finds none.
        if (Math.abs(dot(m, a)) < 0.2) {
          const u = square(a), v = cross(a, u), B = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], y = [0, 0, 0];
          for (const p of ps) { const q = sub(p, c0), row = [dot(q, u) / size, dot(q, v) / size, 1], z = row[0]! ** 2 + row[1]! ** 2; for (let i = 0; i < 3; i++) { y[i]! += row[i]! * z; for (let j = 0; j < 3; j++) B[i]![j]! += row[i]! * row[j]!; } }
          const k = solve(B.map((r) => r.map((x) => x / ps.length)), y.map((x) => x / ps.length));
          if (k) {
            const cu = (k[0]! / 2) * size, cv = (k[1]! / 2) * size, r0 = Math.sqrt(Math.max(0, k[2]! + (k[0]! / 2) ** 2 + (k[1]! / 2) ** 2)) * size;
            const of = (x: number[]): ExactSurface => ({ kind: "cylinder", at: add(c0, add(mul(u, cu + x[0]!), mul(v, cv + x[1]!))), dir: unit(add(a, add(mul(u, x[2]!), mul(v, x[3]!)))), r: r0 + x[4]!, half: 0, hollow: false });
            if (r0 > 0 && r0 < 20 * size) {
              const some = ps.length > 600 ? ps.filter((_, i) => i % Math.ceil(ps.length / 600) === 0) : ps;
              const s = right(of(refine([0, 0, 0, 0, 0], (q) => { const f = of(q); return some.map((p) => offSurface(f, p).d); }, [1e-4 * size, 1e-4 * size, 1e-4, 1e-4, 1e-4 * size])));
              if (s) return s;
            }
          }
        }
        const c = dot(m, a), half = Math.asin(Math.min(1, Math.abs(c)));
        // Every strip's plane goes through the tip.
        const Q = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0];
        for (const t of ts) { const n = N[t]!, d = dot(n, sub(pt(tri[3 * t]!), c0)); for (let i = 0; i < 3; i++) { b[i]! += area[t]! * n[i]! * d; for (let j = 0; j < 3; j++) Q[i]![j]! += area[t]! * n[i]! * n[j]!; } }
        const tip = half > 1e-4 && half < 1.55 ? solve(Q.map((r) => r.map((v) => v / A)), b.map((v) => v / A)) : undefined;
        if (tip) {
          const at0 = add(c0, tip as V3);
          if (dot(sub(c0, at0), a) < 0) a = mul(a, -1);
          const u = square(a), v = cross(a, u);
          const of = (x: number[]): ExactSurface => ({ kind: "cone", at: add(at0, [x[0]!, x[1]!, x[2]!]), dir: unit(add(a, add(mul(u, x[3]!), mul(v, x[4]!)))), r: 0, half: half + x[5]!, hollow: false });
          const some = ps.length > 600 ? ps.filter((_, i) => i % Math.ceil(ps.length / 600) === 0) : ps;
          // The mesh's own point at the tip: held there as a point, as the distance to a cone has no direction at its tip.
          const near = some.filter((p) => len(sub(p, at0)) < 0.02 * size), point = near.length === 1 ? near[0]! : undefined, rest = point ? some.filter((p) => p !== point) : some;
          const x = refine([0, 0, 0, 0, 0, 0], (q) => { const s = of(q); return [...rest.map((p) => offSurface(s, p).d), ...(point ? sub(s.at, point) : [])]; }, [1e-4 * size, 1e-4 * size, 1e-4 * size, 1e-4, 1e-4, 1e-4]);
          const s = right(of(x));
          if (s) return s;
        }
      }
    }
    // Two rings, or a ring and a tip, lie on a ball too, whatever they were: a ball has points inside its area.
    const rim = new Set<number>(), mine = new Set(ts);
    for (const t of ts) for (let k = 0; k < 3; k++) if (!mine.has(Math.floor(other[3 * t + k]! / 3))) { rim.add(tri[3 * t + k]!); rim.add(to(3 * t + k)); }
    if (vs.length - rim.size < 3) return undefined;
    // |p|² = 2 c·p + k, linear in the middle and k.
    const A = Array.from({ length: 4 }, () => [0, 0, 0, 0]), b = [0, 0, 0, 0];
    for (const p of ps) { const q = mul(sub(p, c0), 1 / size), row = [2 * q[0], 2 * q[1], 2 * q[2], 1], y = dot(q, q); for (let i = 0; i < 4; i++) { b[i]! += row[i]! * y; for (let j = 0; j < 4; j++) A[i]![j]! += row[i]! * row[j]!; } }
    const x = solve(A.map((r) => r.map((v) => v / ps.length)), b.map((v) => v / ps.length));
    if (!x) return undefined;
    const m: V3 = [x[0]!, x[1]!, x[2]!], r = Math.sqrt(x[3]! + dot(m, m)) * size;
    return r > 0 && r < 100 * size ? right({ kind: "sphere", at: add(c0, mul(m, size)), dir: [0, 0, 1], r, half: 0, hollow: false }) : undefined;
  }

  // ── Neighbouring pieces of one surface are one face ──
  const of = new Int32Array(nt);
  const number = () => regions.forEach((r, i) => { for (const t of r.tris) of[t] = i; });
  const join = (A: Region, B: Region) => { A.tris = [...A.tris, ...B.tris]; A.faces.push(...B.faces); A.err = Math.max(A.err, B.err); regions.splice(regions.indexOf(B), 1); number(); };
  // One surface may be several faces (a hole through both legs of a bracket): each connected piece is one.
  for (const r of regions.slice()) {
    const left = new Set(r.tris), parts: number[][] = [];
    for (const t0 of r.tris) {
      if (!left.delete(t0)) continue;
      const part = [t0];
      for (let j = 0; j < part.length; j++) for (let k = 0; k < 3; k++) { const o = Math.floor(other[3 * part[j]! + k]! / 3); if (left.delete(o)) part.push(o); }
      parts.push(part);
    }
    r.tris = parts[0]!;
    for (const p of parts.slice(1)) regions.push({ ...r, tris: p, faces: [...r.faces] });
  }
  number();
  for (let again = true; again; ) {
    again = false;
    for (let h = 0; h < tri.length && !again; h++) {
      const a = of[Math.floor(h / 3)]!, b = of[Math.floor(other[h]! / 3)]!;
      if (a === b) continue;
      const [A, B] = regions[a]!.tris.length >= regions[b]!.tris.length ? [regions[a]!, regions[b]!] : [regions[b]!, regions[a]!];
      const one = together(A, B);
      if (one) { A.s = one; join(A, B); again = true; continue; }
      if (A.s.kind !== B.s.kind || (A.s.kind === "plane" ? dot(A.s.dir, B.s.dir) < 0.9 : A.s.hollow !== B.s.hollow)) continue;
      const room = 2 * Math.max(A.err, B.err);
      if (!pointsOf(B.tris).every((v) => Math.abs(offSurface(A.s, pt(v)).d) <= room)) continue;
      join(A, B);
      again = true;
    }
  }
  if (regions.length > EXACT_FACES) throw new NotExact(`the mesh has ${regions.length} separate flat and round faces; the most that is made exact is ${EXACT_FACES}. It is more likely a free shape in facets`);

  const known = regions.length; // the kept triangles come after these
  const onFlat = (t: number) => regions[of[t]!]!.kept;
  if (kept) {
    for (const t of keptTris) regions.push({ tris: [t], faces: [], width: 0, err: 0, rough: false, kept: true, s: { kind: "plane", at: pt(tri[3 * t]!), dir: N[t]!, r: 0, half: 0, hollow: false } });
    number();
    if (straight) {
      const beside = regions.slice(0, known).filter((r) => r.s.kind !== "plane" && r.tris.some((t) => [0, 1, 2].some((k) => onFlat(Math.floor(other[3 * t + k]! / 3)))));
      if (beside.length) throw new GiveUp(beside.flatMap((r) => r.tris));
    }
  }

  /** Once something is kept, a recognised face that can't be made or joined is kept as well: the smallest round one of these, or flat one. All are gathered, then it is done again. */
  const lost: number[] = [];
  const cant = (rs: Region[], e: unknown): void => {
    const own = rs.filter((r) => !r.kept), round = own.filter((r) => r.s.kind !== "plane"), size = (r: Region) => r.tris.reduce((x, t) => x + area[t]!, 0);
    const least = (round.length ? round : own).sort((a, b) => size(a) - size(b))[0];
    if (!(e instanceof NotExact) || !kept || !least) throw e;
    for (const t of least.tris) lost.push(t);
  };
  const again = () => { if (lost.length) throw new GiveUp(lost); };

  // ── Directions: parallel and square ones made so, within what the points can tell ──
  for (const r of regions.slice(0, known)) {
    const ps = pointsOf(r.tris).map(pt);
    if (r.s.kind === "plane") {
      // The narrowest half-width of its points in the plane: a tilt moves the points there by that times the angle.
      const c = mul(ps.reduce(add, [0, 0, 0]), 1 / ps.length), u = square(r.s.dir), v = cross(r.s.dir, u);
      let xx = 0, xy = 0, yy = 0;
      for (const p of ps) { const q = sub(p, c), x = dot(q, u), y = dot(q, v); xx += x * x; xy += x * y; yy += y * y; }
      const e = (xx + yy) / 2 - Math.hypot((xx - yy) / 2, xy);
      r.width = Math.sqrt(Math.max(0, e) / ps.length);
    } else {
      const hs = ps.map((p) => dot(sub(p, r.s.at), r.s.dir));
      r.width = r.s.kind === "sphere" ? 0 : (Math.max(...hs) - Math.min(...hs)) / 2;
    }
  }
  const unsure = (r: Region) => (r.width > 0 ? Math.min((r.rough ? 1 : 3) * (r.err / r.width), r.rough ? 0.02 : 0.002) : 0.002);
  {
    const list = regions.slice(0, known).filter((r) => r.s.kind !== "sphere").sort((a, b) => unsure(a) - unsure(b));
    const groups: { dir: V3; unsure: number; of: Region[] }[] = [];
    for (const r of list) {
      const u = unsure(r), g = groups.find((x) => len(cross(x.dir, r.s.dir)) <= x.unsure + u);
      if (g) g.of.push(r);
      else groups.push({ dir: r.s.dir, unsure: u, of: [r] });
    }
    // The surest first; each later one square to the (at most two) earlier ones it is nearly square to.
    const done: typeof groups = [];
    for (const g of groups) {
      const to2 = done.filter((x) => Math.abs(dot(x.dir, g.dir)) <= x.unsure + g.unsure);
      if (to2.length) {
        const a = to2[0]!, b = to2.find((x) => len(cross(x.dir, a.dir)) > 0.1);
        let d = b ? unit(cross(a.dir, b.dir)) : unit(sub(g.dir, mul(a.dir, dot(a.dir, g.dir))));
        if (dot(d, g.dir) < 0) d = mul(d, -1);
        if (len(sub(d, g.dir)) <= 2 * (a.unsure + g.unsure + (b?.unsure ?? 0))) g.dir = d;
      }
      done.push(g);
      for (const r of g.of) r.s = { ...r.s, dir: dot(r.s.dir, g.dir) < 0 ? mul(g.dir, -1) : g.dir };
    }
  }

  // ── Each surface fitted again to its own points, its direction kept; a round that runs smoothly into a flat touches it exactly ──
  const pairs = new Map<number, Set<number>>();
  for (let h = 0; h < tri.length; h++) { const a = of[Math.floor(h / 3)]!, b = of[Math.floor(other[h]! / 3)]!; if (a !== b) (pairs.get(a) ?? pairs.set(a, new Set()).get(a)!).add(b); }
  for (const r of regions) if (r.s.kind === "plane" && !r.kept) { const vs = pointsOf(r.tris); const d = vs.reduce((s, v) => s + dot(sub(pt(v), r.s.at), r.s.dir), 0) / vs.length; r.s = { ...r.s, at: add(r.s.at, mul(r.s.dir, d)) }; }
  /** Whether a round and a flat beside it touch (the flat square to the radius there), and on which side. */
  const touching = (c: ExactSurface, p: ExactSurface, room: number): number => {
    if (c.kind !== "cylinder" || p.kind !== "plane" || Math.abs(dot(c.dir, p.dir)) > 1e-6) return 0;
    const d = dot(sub(c.at, p.at), p.dir);
    return Math.abs(Math.abs(d) - c.r) <= room ? Math.sign(d) : 0;
  };
  regions.forEach((r, i) => {
    if (r.s.kind !== "cylinder") return;
    const s = r.s, u = square(s.dir), v = cross(s.dir, u), room = 3 * r.err;
    let q = pointsOf(r.tris).map(pt);
    const on = q.filter((p) => Math.abs(offSurface(s, p).d) <= room); // where a cut crosses a strip its points are inside the round
    if (on.length >= 0.6 * q.length || on.length > 12) q = on;
    const near = [...(pairs.get(i) ?? [])].map((k) => regions[k]!).filter((o) => o.s.kind === "plane" && !o.kept).map((o) => ({ o, side: touching(s, o.s, 4 * (r.err + o.err)) })).filter((x) => x.side);
    let c: V3 = s.at, rad = s.r;
    const heavy = 1e4; // so touching wins over the points by 1e8 in the squares
    for (let it = 0; it < 8; it++) {
      const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0];
      const row = (j: number[], e: number, k: number) => { for (let a = 0; a < 3; a++) { b[a]! -= k * j[a]! * e; for (let d = 0; d < 3; d++) A[a]![d]! += k * j[a]! * j[d]!; } };
      for (const p of q) { const d = sub(p, c), x = dot(d, u), y = dot(d, v), l = Math.hypot(x, y); if (l > 0) row([-x / l, -y / l, -1], l - rad, 1 / q.length); }
      for (const { o, side } of near) row([dot(u, o.s.dir) * side, dot(v, o.s.dir) * side, -1], dot(sub(c, o.s.at), o.s.dir) * side - rad, heavy);
      const d = solve(A, b);
      if (!d) break;
      c = add(c, add(mul(u, d[0]!), mul(v, d[1]!)));
      rad += d[2]!;
      if (Math.abs(d[0]!) + Math.abs(d[1]!) + Math.abs(d[2]!) < 1e-13 * most) break;
    }
    if (Math.abs(rad - s.r) > 0.05 * s.r + 4 * r.err) return cant([r], new NotExact("a round face has too few points to say its size"));
    r.s = { ...s, at: c, r: rad };
  });
  again();

  // ── How near the points are ──
  const within = Math.max(...regions.slice(0, known).map((r) => (r.rough ? 1.5 : 5) * r.err), 2e-6 * most);
  let max = 0, sum = 0, n = 0, coarse = 0, volumeRoom = 0, fewest = Infinity, few = 0;
  for (const r of regions.slice(0, known)) {
    // A strip cut across has points inside the round: held to the strip's own sagitta, not to the fit.
    let sag = 0;
    if (r.s.kind !== "plane") for (const t of r.tris) for (let k = 0; k < 3; k++) sag = Math.max(sag, Math.abs(offSurface(r.s, mul(add(pt(tri[3 * t + k]!), pt(to(3 * t + k))), 0.5)).d));
    if (r.s.kind === "cylinder" || r.s.kind === "sphere") { if (sag > r.s.r * (1 - Math.cos((21.25 * Math.PI) / 180)) + within) { cant([r], new NotExact("a round face's triangles stand too far off it")); continue; } }
    coarse = Math.max(coarse, sag);
    // The widest step round it, by the middle of the triangles' sides: how many flat sides a turn that is.
    if (r.s.kind !== "plane" && sag > within) {
      let wide = 0;
      for (const t of r.tris) for (let k = 0; k < 3; k++) {
        // On a ball a triangle's longest side goes across a square of it, so it turns more than one step.
        if (r.s.kind === "sphere") { const l = [0, 1, 2].map((i) => len(sub(pt(tri[3 * t + i]!), pt(to(3 * t + i))))); if (l[k] === Math.max(...l)) continue; }
        const m = mul(add(pt(tri[3 * t + k]!), pt(to(3 * t + k))), 0.5), d = -offSurface(r.s, m).d, h = dot(sub(m, r.s.at), r.s.dir);
        const own = r.s.kind === "cone" ? h * Math.tan(r.s.half) : r.s.r, off = r.s.kind === "cone" ? d / Math.cos(r.s.half) : d;
        if (own > 0 && off > within) wide = Math.max(wide, 2 * Math.acos(Math.max(-1, 1 - off / own)));
      }
      const sides = wide ? Math.round((2 * Math.PI) / wide) : Infinity;
      if (sides <= 36) few++;
      fewest = Math.min(fewest, sides);
    }
    let a = 0;
    for (const t of r.tris) a += area[t]!;
    volumeRoom += a * (sag + within);
    for (const v of pointsOf(r.tris)) {
      const d = Math.abs(offSurface(r.s, pt(v)).d);
      if (d > within + (r.s.kind === "plane" ? 0 : sag)) { cant([r], new NotExact(`a face's points lie ${+d.toPrecision(2)} mm off the surface that should go through them`)); break; }
      max = Math.max(max, d); // those inside a strip cut across too: it is said as the most any corner is off
      if (d > within) continue;
      sum += d * d; n++;
    }
  }

  again();

  // ── Corners ──
  const start = new Map<number, number>(); // a half-side out of each point
  const ring = new Uint32Array(P.length / 3);
  for (let h = 0; h < tri.length; h++) { start.set(tri[h]!, h); ring[tri[h]!]!++; }
  const corner = new Map<number, V3>();
  /** The faces about a point. */
  const ringOf = (v: number): number[] => { const h0 = start.get(v)!, s = new Set<number>(); let h = h0, k = 0; do { s.add(of[Math.floor(h / 3)]!); h = other[prev(h)]!; } while (h !== h0 && ++k <= ring[v]!); return [...s]; };
  /** Whether a side runs between these two points. */
  const sideOf = (a: number, b: number): boolean => { const h0 = start.get(a)!; let h = h0, k = 0; do { if (to(h) === b) return true; h = other[prev(h)]!; } while (h !== h0 && ++k <= ring[a]!); return false; };
  const smoothPair = (a: number, b: number): boolean => { const A = regions[a]!, B = regions[b]!, room = 4 * (A.err + B.err); return !A.kept && !B.kept && (!!touching(A.s, B.s, room) || !!touching(B.s, A.s, room)); };
  /** The plane a round and a flat touching it meet in: through the axis, square to the flat. */
  const seamPlane = (a: number, b: number): ExactSurface => { const c = regions[a]!.s.kind === "cylinder" ? regions[a]!.s : regions[b]!.s, p = regions[a]!.s.kind === "plane" ? regions[a]!.s : regions[b]!.s; return { kind: "plane", at: c.at, dir: unit(cross(c.dir, p.dir)), r: 0, half: 0, hollow: false }; };
  const settle = (p0: V3, ss: ExactSurface[], what: string): V3 => {
    let p = p0;
    const far = 20 * within + 0.02 * coarse;
    for (let it = 0; it < 30; it++) {
      const e = ss.map((s) => offSurface(s, p));
      // The least move that puts it on all of them: (G Gᵀ + a little) y = -d, move = Gᵀ y.
      const A = e.map((a, i) => e.map((b, j) => dot(a.g, b.g) + (i === j ? 1e-10 : 0))), y = solve(A, e.map((a) => -a.d));
      if (!y) throw new NotExact(`${what} can't be worked out`);
      const move = e.reduce<V3>((s, a, i) => add(s, mul(a.g, y[i]!)), [0, 0, 0]);
      p = add(p, move);
      if (len(move) < 1e-13 * most) break;
    }
    const off = Math.max(...ss.map((s) => Math.abs(offSurface(s, p).d)));
    if (off > within) throw new NotExact(`${what}: the faces' surfaces miss each other by ${+off.toPrecision(2)} mm`);
    if (len(sub(p, p0)) > far + 0.5 * coarse) throw new NotExact(`${what} would be ${+len(sub(p, p0)).toPrecision(2)} mm from the mesh's`);
    return p;
  };
  for (const [v, h0] of start) {
    const seen: number[] = [];
    let h = h0, k = 0;
    do { const f = of[Math.floor(h / 3)]!; if (seen[seen.length - 1] !== f) seen.push(f); h = other[prev(h)]!; k++; } while (h !== h0 && k <= ring[v]!);
    if (k !== ring[v]!) throw new NotExact("the mesh touches itself at a point");
    if (seen.length > 1 && seen[0] === seen[seen.length - 1]) seen.pop();
    const all = [...new Set(seen)];
    // Every corner of a kept triangle is a corner, wherever it lies: on the recognised faces there, else where the mesh has it.
    const atKept = all.some((i) => regions[i]!.kept);
    if (seen.length < 3 && !atKept) continue;
    if (all.length < 3 && !atKept) throw new NotExact("two faces meet twice at one point");
    const ss = all.filter((i) => !regions[i]!.kept).map((i) => regions[i]!.s);
    if (!ss.length) { corner.set(v, pt(v)); continue; }
    for (let i = 0; i < seen.length; i++) { const a = seen[i]!, b = seen[(i + 1) % seen.length]!; if (smoothPair(a, b)) ss.push(seamPlane(a, b)); }
    try { corner.set(v, settle(pt(v), ss, "a corner")); } catch (e) { cant(all.map((i) => regions[i]!), e); }
  }
  again();
  // The kept triangles go through their corners as they are now; how far those moved is room for the volume.
  const thin: number[] = [], swapped = new Set(swaps.map((h) => Math.floor(h / 3)));
  for (const k of regions.slice(known)) {
    const t = k.tris[0]!, vs = [0, 1, 2].map((i) => tri[3 * t + i]!), [a, b, c] = vs.map((v) => corner.get(v)!) as [V3, V3, V3], n = cross(sub(b, a), sub(c, a));
    volumeRoom += area[t]! * Math.max(...vs.map((v) => len(sub(corner.get(v)!, pt(v)))));
    const flatOut = !(len(n) > 0) || dot(n, N[t]!) <= 0, sides = [0, 1, 2].map((i) => len(sub(corner.get(vs[(i + 1) % 3]!)!, corner.get(vs[i]!)!))), long = Math.max(...sides);
    // Lower than the least length the engine tells apart from none (OCCT's Precision::Confusion, 1e-7 mm): no face either.
    if (flatOut || len(n) / long < 1e-7) {
      const h = 3 * t + sides.indexOf(long), o = other[h]!, u = Math.floor(o / 3), c = tri[prev(h)]!, d = tri[prev(o)]!;
      // Only within what is kept, one at a time side by side, and not where c–d is a side already.
      if (onFlat(u) && !swapped.has(t) && !swapped.has(u) && c !== d && !sideOf(c, d)) { thin.push(h); swapped.add(t); swapped.add(u); continue; }
    }
    if (flatOut) cant(vs.flatMap((v) => ringOf(v)).map((i) => regions[i]!), new NotExact("a triangle that would be kept is too thin to be a face"));
    else k.s = { ...k.s, at: a, dir: unit(n) };
  }
  if (thin.length) throw new Swap(thin);
  again();

  // ── Edges: runs of sides between two faces, corner to corner, or all the way round ──
  const out = new Step();
  const vertexId = new Map<number, number>();
  const vertex = (v: number): number => { let id = vertexId.get(v); if (id === undefined) vertexId.set(v, (id = out.vertex(corner.get(v)!))); return id; };
  /** By its first half-side, on the face where it was met first: the edge, and which way. */
  const edgeOf = new Map<number, { id: number; /** The other face's edge, when a thin face lies between the two. */ back?: number }>();
  const joins: number[] = [];
  /** The next side of a face's outline after h: about h's end, inside the face. */
  const after = (h: number): number => { let k = next(h); const f = of[Math.floor(h / 3)]!; while (of[Math.floor(other[k]! / 3)] === f) k = next(other[k]!); return k; };

  // Along an edge the mesh's straight sides may stand off by more than its triangles do off the round: a hole drilled at an angle.
  let atEdges = 0;
  const standsOff = (a: V3, b: V3, ss: ExactSurface[]): number => {
    const p0 = mul(add(a, b), 0.5);
    let p = p0;
    for (let it = 0; it < 3; it++) {
      const e = ss.map((s) => offSurface(s, p)), y = solve(e.map((x, i) => e.map((z, j) => dot(x.g, z.g) + (i === j ? 1e-10 : 0))), e.map((x) => -x.d));
      if (!y) return 0;
      p = e.reduce<V3>((s, x, i) => add(s, mul(x.g, y[i]!)), p);
    }
    return Math.min(len(sub(p, p0)), len(sub(b, a)) / 4);
  };

  /** A kept triangle's side: straight; or where it runs into a round face, an arc on that round. */
  const keptEdge = (h: number, a: Region, b: Region): { id: number; back?: number } => {
    const v1 = tri[h]!, v2 = to(h), p1 = corner.get(v1)!, p2 = corner.get(v2)!, l = len(sub(p2, p1));
    if (l < Math.max(1e-5, within / 10)) throw new NotExact("a triangle that would be kept has a side of no length");
    const straight = () => out.edge(vertex(v1), vertex(v2), out.line(p1, sub(p2, p1)));
    const c = a.s.kind !== "plane" ? a.s : b.s, m = mul(add(p1, p2), 0.5);
    if (c.kind === "plane" || Math.abs(offSurface(c, m).d) <= Math.max(1e-6 * most, 1e-6)) return { id: straight() }; // the last: as near as a cubic edge is held to its faces
    const k = (a.kept ? a : b), g = offSurface(c, m).g, chord = unit(sub(p2, p1));
    // Steeper than 45° to the round, the triangle's own plane cuts it in an arc no farther from the straight side than that side is off the round.
    if (Math.abs(dot(k.s.dir, g)) <= Math.SQRT1_2) {
      const bulge = standsOff(p1, p2, [k.s, c]), t = k.tris[0]!;
      if (bulge > area[t]! / l) throw new NotExact("a round face reaches too far into a triangle beside it"); // half its height over that side
      atEdges = Math.max(atEdges, bulge);
      return { id: arc(v1, v2, k.s, c) };
    }
    // Flatter: the arc would run far into the triangle. A thin flat face square to the round lies between the straight side and the arc over it.
    const n = unit(cross(chord, g)), s: ExactSurface = { kind: "plane", at: p1, dir: n, r: 0, half: 0, hollow: false };
    const bent = arc(v1, v2, s, c), line = straight(), id = a.kept ? line : bent, back = a.kept ? bent : line;
    // Its outline: b's edge there, a's back again; which way that turns says which side is out.
    const up = sub(m, mul(g, offSurface(c, m).d)), first = a.kept ? up : m, second = a.kept ? m : up;
    const turns = add(cross(sub(first, p1), sub(p2, p1)), cross(sub(p2, p1), sub(second, p1)));
    joins.push(out.face([out.loop([{ id: back, forward: true }, { id, forward: false }])], { ...s, dir: dot(turns, n) < 0 ? mul(n, -1) : n }, about.bbox, JOIN_FACE));
    return { id, back };
  };
  /** The arc two surfaces meet in, between two corners near each other. */
  const arc = (v1: number, v2: number, A: ExactSurface, B: ExactSurface): number => curved([pt(v1), pt(v2)], v1, v2, A, B, false, false);

  const makeEdge = (run: number[], loop: boolean): number => {
    const a = of[Math.floor(run[0]! / 3)]!, b = of[Math.floor(other[run[0]!]! / 3)]!, A = regions[a]!.s, B = regions[b]!.s;
    const vs = run.map((h) => tri[h]!);
    vs.push(loop ? vs[0]! : to(run[run.length - 1]!));
    const pts = vs.map(pt);
    const smooth = smoothPair(a, b);
    const both = smooth ? [A, B, seamPlane(a, b)] : [A, B];
    if (loop) { const p = settle(pts[0]!, both, "an edge"); corner.set(vs[0]!, p); }
    return curved(pts, vs[0]!, vs[vs.length - 1]!, A, B, loop, smooth, both);
  };
  function curved(pts: V3[], from: number, till: number, A: ExactSurface, B: ExactSurface, loop: boolean, smooth: boolean, both: ExactSurface[] = [A, B]): number {
    const v1 = vertex(from), v2 = loop ? v1 : vertex(till);
    const p1 = corner.get(from)!, p2 = corner.get(till)!;
    if (!loop && len(sub(p2, p1)) < Math.max(1e-5, within / 10)) throw new NotExact("an edge would have no length");
    const curve = curveOf(A, B, p1, within);
    if (curve?.type !== "line" && !smooth) for (let i = 1; i < pts.length; i++) atEdges = Math.max(atEdges, standsOff(pts[i - 1]!, pts[i]!, [A, B]));
    if (curve?.type === "line") {
      if (loop) throw new NotExact("two flat faces meet in a closed line");
      return out.edge(v1, v2, out.line(p1, sub(p2, p1)));
    }
    if (curve) {
      // Which way round the mesh goes, and how far.
      const { at, axis, x, a: ra, b: rb } = curve, y = cross(axis, x);
      const ang = (p: V3) => { const q = sub(p, at); return Math.atan2(dot(q, y) / rb, dot(q, x) / ra); };
      let turn = 0;
      for (let i = 1; i < pts.length; i++) { let d = ang(pts[i]!) - ang(pts[i - 1]!); while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; turn += d; }
      if (loop ? Math.abs(Math.abs(turn) - 2 * Math.PI) > 1e-6 : Math.abs(turn) < 1e-9 || Math.abs(turn) > 2 * Math.PI) throw new NotExact("a round edge doesn't run once round");
      return out.edge(v1, v2, out.conic(at, turn > 0 ? axis : mul(axis, -1), x, ra, rb));
    }
    // Two rounds crossing: points on both, close enough that a cubic between them stays on both, and the direction there.
    if (smooth) throw new NotExact("two faces run into each other in a way that isn't made exact yet");
    const on = pts.map((p, i) => (i === 0 ? p1 : i === pts.length - 1 ? p2 : settle(p, both, "an edge")));
    const tangent = (p: V3, d: V3): V3 => { const t = cross(offSurface(A, p).g, offSurface(B, p).g); if (len(t) < 0.02) throw new NotExact("two faces run into each other so gently that where they meet can't be said"); const u = unit(t); return dot(u, d) < 0 ? mul(u, -1) : u; };
    const line: { p: V3; t: V3 }[] = [];
    const goal = Math.max(1e-6 * most, 1e-6);
    const between = (a: { p: V3; t: V3 }, b: { p: V3; t: V3 }, depth: number) => {
      const l = len(sub(b.p, a.p)), m = add(mul(add(a.p, b.p), 0.5), mul(sub(a.t, b.t), l / 8));
      // At the quarters too: an S-shaped miss is nothing at the middle.
      const q = (u: number): V3 => { const v = 1 - u, p1 = add(a.p, mul(a.t, l / 3)), p2 = sub(b.p, mul(b.t, l / 3)); return add(add(mul(a.p, v * v * v), mul(p1, 3 * v * v * u)), add(mul(p2, 3 * v * u * u), mul(b.p, u * u * u))); };
      const off = Math.max(...[m, q(0.25), q(0.75)].flatMap((p) => [Math.abs(offSurface(A, p).d), Math.abs(offSurface(B, p).d)]));
      if (off > goal) {
        if (depth > 12 || line.length > 4000) throw new NotExact("the edge between two round faces can't be followed");
        let p = m;
        for (let it = 0; it < 20; it++) { const e = [offSurface(A, p), offSurface(B, p)], y = solve(e.map((q) => e.map((r) => dot(q.g, r.g))), e.map((q) => -q.d)); if (!y) throw new NotExact("the edge between two round faces can't be followed"); const mv = add(mul(e[0]!.g, y[0]!), mul(e[1]!.g, y[1]!)); p = add(p, mv); if (len(mv) < 1e-13 * most) break; }
        const c = { p, t: tangent(p, sub(b.p, a.p)) };
        between(a, c, depth + 1); between(c, b, depth + 1);
      } else line.push(b);
    };
    const nodes = on.filter((p, i) => i === 0 || len(sub(p, on[i - 1]!)) > 1e-3 * within);
    const withT = nodes.map((p, i) => ({ p, t: tangent(p, sub(nodes[Math.min(i + 1, nodes.length - 1)]!, nodes[Math.max(i - 1, 0)]!)) }));
    if (loop) { withT[0]!.t = tangent(withT[0]!.p, sub(nodes[1]!, nodes[nodes.length - 2]!)); withT[withT.length - 1]!.t = withT[0]!.t; }
    line.push(withT[0]!);
    for (let i = 1; i < withT.length; i++) between(withT[i - 1]!, withT[i]!, 0);
    return out.edge(v1, v2, out.cubic(line, loop));
  }

  // ── Faces ──
  const loops: number[][][] = regions.map(() => []);
  const used = new Uint8Array(tri.length);
  for (let h0 = 0; h0 < tri.length; h0++) {
    if (used[h0] || of[Math.floor(h0 / 3)] === of[Math.floor(other[h0]! / 3)]) continue;
    const l: number[] = [];
    let h = h0;
    do { used[h] = 1; l.push(h); h = after(h); } while (h !== h0 && l.length <= tri.length);
    // Begin at a corner when it has one.
    const at = l.findIndex((x) => corner.has(tri[x]!) && ring[tri[x]!]! > 0);
    loops[of[Math.floor(h0 / 3)]!]!.push(at > 0 ? [...l.slice(at), ...l.slice(0, at)] : l);
  }
  const isCorner = new Set(corner.keys());
  const faceIds: number[] = [];
  regions.forEach((r, i) => {
    const bounds: { id: number; round: number; size: number }[] = [];
    for (const l of loops[i]!) {
      const edges: { id: number; forward: boolean }[] = [];
      const runs: number[][] = [];
      if (!isCorner.has(tri[l[0]!]!)) runs.push(l);
      else for (const h of l) { if (isCorner.has(tri[h]!)) runs.push([]); runs[runs.length - 1]!.push(h); }
      for (const run of runs) {
        const loop = !isCorner.has(tri[run[0]!]!);
        const known = run.map((h) => edgeOf.get(other[h]!)).find((x) => x);
        if (known) { edges.push({ id: known.back ?? known.id, forward: false }); continue; }
        const b = regions[of[Math.floor(other[run[0]!]! / 3)]!]!;
        try {
          const e = r.kept || b.kept ? keptEdge(run[0]!, r, b) : { id: makeEdge(run, loop) };
          for (const h of run) edgeOf.set(h, e);
          edges.push({ id: e.id, forward: true });
        } catch (e) { cant([r, b], e); }
      }
      // How often it goes round the axis: a full round has one each way, a patch none.
      let turn = 0, size = 0;
      if (r.s.kind !== "plane") {
        const u = square(r.s.dir), v = cross(r.s.dir, u), ang = (p: V3) => { const q = sub(p, r.s.at); return Math.atan2(dot(q, v), dot(q, u)); };
        for (const h of l) { let d = ang(pt(to(h))) - ang(pt(tri[h]!)); while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; turn += d; }
      } else { const c = pt(tri[l[0]!]!); let s: V3 = [0, 0, 0]; for (const h of l) s = add(s, cross(sub(pt(tri[h]!), c), sub(pt(to(h)), c))); size = dot(s, r.s.dir) / 2; }
      bounds.push({ id: out.loop(edges), round: Math.round(turn / (2 * Math.PI)), size });
    }
    if (lost.length) return;
    if (r.s.kind === "plane" && bounds.filter((b) => b.size > 0).length !== 1) return cant([r], new NotExact("a flat face has no single outline"));
    if (r.s.kind === "cylinder" && (!bounds.length || bounds.reduce((s, b) => s + b.round, 0) !== 0 || bounds.some((b) => Math.abs(b.round) > 1))) return cant([r], new NotExact("a round face's outline doesn't close"));
    if (r.s.kind === "cone") {
      const t = bounds.reduce((s, b) => s + b.round, 0);
      if (!bounds.length || Math.abs(t) > 1) return cant([r], new NotExact("a cone's outline doesn't close"));
      if (t) bounds.push({ id: out.tip(r.s.at), round: -t, size: 0 }); // it goes to its tip
    }
    if (r.s.kind === "sphere" && !bounds.length) bounds.push({ id: out.tip(add(r.s.at, mul(r.s.dir, r.s.r))), round: 0, size: 0 });
    bounds.sort((a, b) => b.size - a.size);
    faceIds.push(out.face(bounds.map((b) => b.id), r.s, about.bbox, r.kept ? KEPT_FACE : ""));
  });
  again();
  faceIds.push(...joins);
  if (kept) kept.joins = joins.length;
  // Neighbours in one plane, a kept triangle among them: reading the STEP makes them one face (the engines' `unify`:
  // ShapeUpgrade_UnifySameDomain), so it may have that many faces fewer. In one plane as far as the points say, `within`:
  // looser than the engine's own, so this is the most, not the number.
  let merges = 0;
  if (kept) {
    const top = Int32Array.from(regions, (_, i) => i), root = (i: number): number => { while (top[i] !== i) i = top[i] = top[top[i]!]!; return i; };
    const lies = (a: Region, b: Region) => a.kept && [0, 1, 2].every((i) => Math.abs(offSurface(b.s, corner.get(tri[3 * a.tris[0]! + i]!)!).d) <= within);
    for (let h = 0; h < tri.length; h++) {
      const i = of[Math.floor(h / 3)]!, j = of[Math.floor(other[h]! / 3)]!, a = regions[i]!, b = regions[j]!;
      if (i >= j || !(a.kept || b.kept) || a.s.kind !== "plane" || b.s.kind !== "plane" || dot(a.s.dir, b.s.dir) <= 0 || !(lies(a, b) || lies(b, a))) continue;
      const u = root(i), v = root(j);
      if (u !== v) { top[u] = v; merges++; }
    }
  }
  const kinds = { flat: 0, round: 0, cone: 0, ball: 0 };
  for (const r of regions.slice(0, known)) kinds[r.s.kind === "plane" ? "flat" : r.s.kind === "cylinder" ? "round" : r.s.kind === "cone" ? "cone" : "ball"]++;
  return { step: out.solid(faceIds, Math.max(within, 1e-7)), faces: kinds, ...(kept ? { kept } : {}), ...(merges ? { merges } : {}), surfaces: regions.slice(0, known).map((r) => r.s), points: { max, rms: Math.sqrt(sum / Math.max(1, n)) }, coarse: Math.max(coarse, atEdges), volumeRoom, volume, within, ...(few ? { sides: { n: fewest, faces: few } } : {}) };
}

type Conic = { type: "conic"; at: V3; axis: V3; x: V3; a: number; b: number };
/** The line, circle or ellipse two surfaces meet in (`on`: a point of it); undefined when it is none of those. */
function curveOf(A: ExactSurface, B: ExactSurface, on: V3, room: number): { type: "line" } | Conic | undefined {
  if (A.kind === "plane" && B.kind === "plane") return { type: "line" };
  if (B.kind === "plane") return curveOf(B, A, on, room);
  if (A.kind === "plane") {
    const c = dot(A.dir, B.dir);
    if (B.kind === "sphere") { const h = dot(sub(B.at, A.at), A.dir), r = Math.sqrt(Math.max(0, B.r * B.r - h * h)); return r > 0 ? { type: "conic", at: sub(B.at, mul(A.dir, h)), axis: A.dir, x: square(A.dir), a: r, b: r } : undefined; }
    if (B.kind === "cylinder") {
      if (Math.abs(c) < 1e-9) return { type: "line" };
      const at = add(B.at, mul(B.dir, dot(sub(A.at, B.at), A.dir) / c));
      if (len(cross(A.dir, B.dir)) < 1e-9) return { type: "conic", at, axis: A.dir, x: square(A.dir), a: B.r, b: B.r };
      const x = unit(sub(B.dir, mul(A.dir, c))); // the axis' shadow on the plane: the long way
      return { type: "conic", at, axis: A.dir, x, a: B.r / Math.abs(c), b: B.r };
    }
    if (len(cross(A.dir, B.dir)) < 1e-9) { const h = dot(sub(A.at, B.at), A.dir) / c, r = h * Math.tan(B.half); return r > 0 ? { type: "conic", at: add(B.at, mul(B.dir, h)), axis: A.dir, x: square(A.dir), a: r, b: r } : undefined; }
    return undefined;
  }
  // Two round ones about one axis meet in a circle about it, through the point.
  const c = A.kind === "sphere" ? B : A, o = A.kind === "sphere" ? A : B;
  if (c.kind === "sphere") { const d = sub(o.at, c.at); return round(c.at, unit(d)); }
  if (o.kind !== "sphere" && len(cross(c.dir, o.dir)) > 1e-9) return undefined;
  if (len(cross(sub(o.at, c.at), c.dir)) > room) return undefined;
  return round(c.at, c.dir);
  function round(at: V3, axis: V3): Conic | undefined {
    const h = dot(sub(on, at), axis), m = add(at, mul(axis, h)), r = len(sub(on, m));
    return r > 0 ? { type: "conic", at: m, axis, x: square(axis), a: r, b: r } : undefined;
  }
}

/** Writes STEP (ISO 10303-21, AP214 automotive_design): only what one solid needs. */
class Step {
  private lines: string[] = [];
  private add(s: string): number { this.lines.push(s); return this.lines.length; }
  private n(x: number): string { const s = (Object.is(x, -0) ? 0 : x).toPrecision(16), t = String(Number(s)); return /e/.test(t) ? t.replace(/^(-?\d+)e/, "$1.e").replace("e", "E") : t.includes(".") ? t : `${t}.`; }
  private point(p: V3): number { return this.add(`CARTESIAN_POINT('',(${p.map((x) => this.n(x)).join(",")}))`); }
  private direction(p: V3): number { return this.add(`DIRECTION('',(${p.map((x) => this.n(x)).join(",")}))`); }
  private axes(at: V3, z: V3, x: V3): number { const p = this.point(at), a = this.direction(z), b = this.direction(x); return this.add(`AXIS2_PLACEMENT_3D('',#${p},#${a},#${b})`); }
  vertex(p: V3): number { return this.add(`VERTEX_POINT('',#${this.point(p)})`); }
  line(p: V3, d: V3): number { const a = this.point(p), b = this.direction(unit(d)), v = this.add(`VECTOR('',#${b},1.)`); return this.add(`LINE('',#${a},#${v})`); }
  conic(at: V3, axis: V3, x: V3, a: number, b: number): number { const p = this.axes(at, axis, x); return a === b ? this.add(`CIRCLE('',#${p},${this.n(a)})`) : this.add(`ELLIPSE('',#${p},${this.n(a)},${this.n(b)})`); }
  /** A cubic through points with their directions: one Bézier span between each two, as a B-spline. */
  cubic(q: { p: V3; t: V3 }[], closed: boolean): number {
    const poles: number[] = [this.point(q[0]!.p)], knots = [0], mults = [4];
    for (let i = 1; i < q.length; i++) {
      const a = q[i - 1]!, b = q[i]!, l = len(sub(b.p, a.p));
      poles.push(this.point(add(a.p, mul(a.t, l / 3))), this.point(sub(b.p, mul(b.t, l / 3))));
      knots.push(knots[i - 1]! + l);
      // The same direction at the same speed each side of a knot: the point itself is between its neighbours, so one pole less.
      if (i === q.length - 1) { poles.push(this.point(b.p)); mults.push(4); } else mults.push(2);
    }
    return this.add(`B_SPLINE_CURVE_WITH_KNOTS('',3,(${poles.map((p) => `#${p}`).join(",")}),.UNSPECIFIED.,${closed ? ".T." : ".F."},.F.,(${mults.join(",")}),(${knots.map((k) => this.n(k)).join(",")}),.UNSPECIFIED.)`);
  }
  edge(a: number, b: number, curve: number): number { return this.add(`EDGE_CURVE('',#${a},#${b},#${curve},.T.)`); }
  loop(es: { id: number; forward: boolean }[]): number { const o = es.map((e) => this.add(`ORIENTED_EDGE('',*,*,#${e.id},${e.forward ? ".T." : ".F."})`)); return this.add(`EDGE_LOOP('',(${o.map((x) => `#${x}`).join(",")}))`); }
  tip(p: V3): number { return this.add(`VERTEX_LOOP('',#${this.vertex(p)})`); }
  face(loops: number[], s: ExactSurface, box: [V3, V3], name = ""): number {
    let surf: number;
    if (s.kind === "plane") surf = this.add(`PLANE('',#${this.axes(s.at, s.dir, square(s.dir))})`);
    else if (s.kind === "cylinder") surf = this.add(`CYLINDRICAL_SURFACE('',#${this.axes(s.at, s.dir, square(s.dir))},${this.n(s.r)})`);
    else if (s.kind === "sphere") surf = this.add(`SPHERICAL_SURFACE('',#${this.axes(s.at, s.dir, square(s.dir))},${this.n(s.r)})`);
    else {
      // Placed at the part, not at the tip: a radius of 0 is allowed, but a slender cone's tip can be very far away.
      const h = Math.max(0, dot(sub([0, 1, 2].map((k) => (box[0][k]! + box[1][k]!) / 2) as V3, s.at), s.dir));
      surf = this.add(`CONICAL_SURFACE('',#${this.axes(add(s.at, mul(s.dir, h)), s.dir, square(s.dir))},${this.n(h * Math.tan(s.half))},${this.n(s.half)})`);
    }
    const bounds = loops.map((l, i) => this.add(`${i ? "FACE_BOUND" : "FACE_OUTER_BOUND"}('',#${l},.T.)`));
    return this.add(`ADVANCED_FACE('${name}',(${bounds.map((b) => `#${b}`).join(",")}),#${surf},${s.kind !== "plane" && s.hollow ? ".F." : ".T."})`);
  }
  solid(faces: number[], unsure: number): string {
    const shell = this.add(`CLOSED_SHELL('',(${faces.map((f) => `#${f}`).join(",")}))`), body = this.add(`MANIFOLD_SOLID_BREP('',#${shell})`);
    const mm = this.add("( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) )"), rad = this.add("( NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.) )"), sr = this.add("( NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT() )");
    const u = this.add(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(${this.n(unsure)}),#${mm},'distance_accuracy_value','')`);
    const ctx = this.add(`( GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#${u})) GLOBAL_UNIT_ASSIGNED_CONTEXT((#${mm},#${rad},#${sr})) REPRESENTATION_CONTEXT('','') )`);
    const at = this.axes([0, 0, 0], [0, 0, 1], [1, 0, 0]);
    const rep = this.add(`ADVANCED_BREP_SHAPE_REPRESENTATION('',(#${at},#${body}),#${ctx})`);
    const app = this.add("APPLICATION_CONTEXT('core data for automotive mechanical design processes')");
    this.add(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,#${app})`);
    const pc = this.add(`PRODUCT_CONTEXT('',#${app},'mechanical')`), prod = this.add(`PRODUCT('exact','exact','',(#${pc}))`), form = this.add(`PRODUCT_DEFINITION_FORMATION('','',#${prod})`);
    const dc = this.add(`PRODUCT_DEFINITION_CONTEXT('part definition',#${app},'design')`), def = this.add(`PRODUCT_DEFINITION('design','',#${form},#${dc})`), sh = this.add(`PRODUCT_DEFINITION_SHAPE('','',#${def})`);
    this.add(`SHAPE_DEFINITION_REPRESENTATION(#${sh},#${rep})`);
    return `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('Made exact from a mesh'),'2;1');\nFILE_NAME('','',(''),(''),'Niulang','Niulang','');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));\nENDSEC;\nDATA;\n${this.lines.map((l, i) => `#${i + 1}=${l};`).join("\n")}\nENDSEC;\nEND-ISO-10303-21;\n`;
  }
}
