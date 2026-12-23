/**
 * Free shapes worked out as B-spline sides (batch 43 n10, Niulang 0241): a loft with guide curves, or leaving its ends
 * square, or rounded at a point; a sweep that twists, grows or shrinks, or follows a guide. OCCT's ThruSections and
 * MakePipe have none of these (nor FreeCAD's Loft; its Pipe turns with a second curve but doesn't grow along one), so the
 * sides are computed here, once, and every engine only makes faces of the numbers and closes them: both answer alike.
 * Portable (Zhinü D0019), no OCCT.
 *
 * How: each outline is a chain of cubic Bézier pieces (lines and splines exactly, arcs, circles and ellipses to within
 * ARC_TOL). A shape is a row of such pieces that changes along v; rows are put where they are needed (`stations`) and
 * joined by cubics that match the row and its rate of change at each (Hermite), halving the steps until the row half way
 * between two is within SKIN_TOL of where it should be.
 *
 * What a guide does to the sections between (our own choice, there is no reference): the outline is moved, turned and
 * grown as a whole so that it meets every guide: one guide, grown and turned about its middle; two, the one similar shape
 * through both; three or more, the affine shape nearest to all, what is left spread smoothly between neighbouring guides.
 * So round sections stay round when their guides agree.
 */
import type { Vec3 } from "./format.ts";
import { arcGeometry, elementLength, type Loop, planeFrame, type ProfileElement, profileElements, profileOf, type Sketch, splineControl, splineDegree, splineKnots } from "./sketch.ts";
import { chainOf } from "./path-chain.ts";

/** mm: how far a Bézier piece may leave the arc it stands for: under OCCT's own "same point" (1e-7 mm), so a lofted edge lies on the pad's it starts from. */
export const ARC_TOL = 2e-8;
/** mm: how far a side may be from its exact place half way between two rows. */
export const SKIN_TOL = 1e-4;
/** mm: how near a guide must pass an outline to be on it. */
export const GUIDE_TOL = 1e-3;
/** Rows along one side at most: past it the shape is refused in words instead of being computed without end. */
export const MAX_ROWS = 1500;

type P2 = [number, number];
type Pt = number[]; // 2 or 3 numbers

/** One side of the shape: a bicubic B-spline surface, `poles[v][u]`, knots with multiplicities; the element it came from. */
export interface SkinPatch {
  element?: string;
  /** Which outline: 0 the outer one, 1… its holes. */
  loop: number;
  poles: Vec3[][];
  uKnots: number[];
  uMults: number[];
  vKnots: number[];
  vMults: number[];
}
/** The sides of a solid, and the planes of its flat ends (absent where it ends in a point). */
export interface Skin {
  patches: SkinPatch[];
  loops: number;
  start?: { origin: Vec3; normal: Vec3 };
  end?: { origin: Vec3; normal: Vec3 };
}
/** A curve as an engine makes it: a cubic B-spline. */
export interface Curve3 { poles: Vec3[]; knots: number[]; mults: number[] }

// ── small vectors ──
const add = (a: Pt, b: Pt, k = 1): Pt => a.map((x, i) => x + k * b[i]!);
const sub = (a: Pt, b: Pt): Pt => a.map((x, i) => x - b[i]!);
const mul = (a: Pt, k: number): Pt => a.map((x) => x * k);
const dot = (a: Pt, b: Pt) => a.reduce((s, x, i) => s + x * b[i]!, 0);
const len = (a: Pt) => Math.sqrt(dot(a, a));
const unit = (a: Pt): Pt => { const l = len(a); return l > 1e-15 ? mul(a, 1 / l) : a.map(() => 0); };
const cross = (a: Pt, b: Pt): Pt => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
const lerp = (a: Pt, b: Pt, t: number): Pt => a.map((x, i) => x + t * (b[i]! - x));
/** `p` turned by `a` about the unit axis `k`. */
const turn = (p: Pt, k: Pt, a: number): Pt => { const c = Math.cos(a), s = Math.sin(a), d = dot(k, p) * (1 - c), x = cross(k, p); return p.map((v, i) => v * c + x[i]! * s + k[i]! * d); };
const mm = (x: number) => `${+x.toFixed(x < 0.1 ? 4 : 2)} mm`;
const place = (p: Pt) => `(${p.map((x) => `${+x.toFixed(2) || 0}`).join(", ")})`;

// ── cubic Bézier pieces ──
interface Piece { id: string; p: Pt[]; a: number; b: number }
/** Four poles of the part [t0, t1] of a cubic Bézier piece (its blossom). */
function part(p: Pt[], t0: number, t1: number): Pt[] {
  if (t0 === 0 && t1 === 1) return p;
  const f = (x: number, y: number, z: number): Pt => {
    const a = [0, 1, 2].map((i) => lerp(p[i]!, p[i + 1]!, x));
    const b = [0, 1].map((i) => lerp(a[i]!, a[i + 1]!, y));
    return lerp(b[0]!, b[1]!, z);
  };
  return [f(t0, t0, t0), f(t0, t0, t1), f(t0, t1, t1), f(t1, t1, t1)];
}
const at3 = (p: Pt[], t: number): Pt => { const s = 1 - t; return p[0]!.map((_x, i) => s * s * s * p[0]![i]! + 3 * s * s * t * p[1]![i]! + 3 * s * t * t * p[2]![i]! + t * t * t * p[3]![i]!); };
const d3 = (p: Pt[], t: number): Pt => { const s = 1 - t; return p[0]!.map((_x, i) => 3 * (s * s * (p[1]![i]! - p[0]![i]!) + 2 * s * t * (p[2]![i]! - p[1]![i]!) + t * t * (p[3]![i]! - p[2]![i]!))); };

/** A clamped B-spline of degree 1 to 3 as cubic Bézier pieces (exactly). */
function splinePieces(ctrl: Pt[], degree: number, knots: number[], mults: number[]): Pt[][] {
  const U = knots.flatMap((k, i) => Array<number>(mults[i]!).fill(k));
  const out: Pt[][] = [];
  for (let k = degree; k < ctrl.length; k++) {
    const a = U[k]!, b = U[k + 1]!;
    if (!(b > a)) continue;
    const blossom = (xs: number[]): Pt => {
      const d = Array.from({ length: degree + 1 }, (_x, j) => ctrl[j + k - degree]!);
      for (let r = 1; r <= degree; r++) for (let j = degree; j >= r; j--) {
        const lo = U[j + k - degree]!, hi = U[j + 1 + k - r]!;
        d[j] = lerp(d[j - 1]!, d[j]!, (xs[r - 1]! - lo) / (hi - lo));
      }
      return d[degree]!;
    };
    let q = Array.from({ length: degree + 1 }, (_x, i) => blossom([...Array<number>(degree - i).fill(a), ...Array<number>(i).fill(b)]));
    while (q.length < 4) { const m = q.length; q = Array.from({ length: m + 1 }, (_x, i) => (i === 0 ? q[0]! : i === m ? q[m - 1]! : lerp(q[i]!, q[i - 1]!, i / m))); }
    out.push(q);
  }
  return out;
}

/** An element as cubic pieces in its sketch's plane, in its own direction (a circle or ellipse from its angle 0, the way round it goes). */
export function elementPieces(e: ProfileElement): P2[][] {
  const arc = (c: P2, a: number, b: number, tilt: number, t0: number, sweep: number): P2[][] => {
    // A quarter circle as one cubic is 2.73e-4 of its radius off, and the error goes with the sixth power of the angle.
    const n = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) * Math.max(1, (2.73e-4 * a / ARC_TOL) ** (1 / 6)) - 1e-9));
    const k = (4 / 3) * Math.tan(sweep / n / 4), ct = Math.cos(tilt), st = Math.sin(tilt);
    const w = (x: number, y: number): P2 => [c[0] + ct * a * x - st * b * y, c[1] + st * a * x + ct * b * y];
    return Array.from({ length: n }, (_x, i) => {
      const u = t0 + (sweep * i) / n, v = t0 + (sweep * (i + 1)) / n;
      const [cu, su, cv, sv] = [Math.cos(u), Math.sin(u), Math.cos(v), Math.sin(v)];
      return [w(cu, su), w(cu - k * su, su + k * cu), w(cv + k * sv, sv - k * cv), w(cv, sv)];
    });
  };
  if (e.type === "line") return [[e.from, lerp(e.from, e.to, 1 / 3) as P2, lerp(e.from, e.to, 2 / 3) as P2, e.to]];
  if (e.type === "circle") return arc(e.center, e.radius, e.radius, 0, 0, 2 * Math.PI);
  if (e.type === "ellipse") return arc(e.center, e.major, e.minor, (e.angle * Math.PI) / 180, 0, 2 * Math.PI);
  if (e.type === "arc") {
    const g = arcGeometry(e);
    const out = arc(e.center, g.radius, g.radius, 0, g.start, g.sweep);
    out[0]![0] = e.from; // the sketch's own points, so neighbours meet
    out[out.length - 1]![3] = e.to;
    return out;
  }
  const { knots, mults } = splineKnots(e);
  return splinePieces(splineControl(e), splineDegree(e), knots, mults) as P2[][];
}

/** A loop of a sketch as pieces, its parameter the length along it (each element's own parameter spread over its length). */
function loopPieces(sk: Sketch, l: Loop): { pieces: Piece[]; length: number } {
  const byId = new Map(profileElements(sk).map((e) => [e.id, e] as const));
  const pieces: Piece[] = [];
  let s = 0;
  for (const st of l.steps) {
    const e = byId.get(st.element)!;
    let ps: Pt[][] = elementPieces(e);
    if (st.reversed) ps = ps.reverse().map((p) => [...p].reverse());
    const L = elementLength(e);
    ps.forEach((p, i) => pieces.push({ id: e.id, p, a: s + (L * i) / ps.length, b: s + (L * (i + 1)) / ps.length }));
    s += L;
  }
  return { pieces, length: s };
}

/** An outline on a sketch as curves an engine can lay on a face: per region its outer loop and holes, one cubic B-spline per element, end to end. */
export interface FlatCurve { element: string; poles: P2[]; knots: number[]; mults: number[] }
export function outlineCurves(sk: Sketch): { outer: FlatCurve[]; holes: FlatCurve[][] }[] {
  const loop = (l: Loop): FlatCurve[] => {
    const out: FlatCurve[] = [];
    for (const [id, ps] of grouped(loopPieces(sk, l).pieces)) {
      const c = join(ps.map((p) => p.p), ps.map((p) => p.a).concat(ps[ps.length - 1]!.b));
      out.push({ element: id, poles: c.poles as P2[], knots: c.knots, mults: c.mults });
    }
    return out;
  };
  return profileOf(sk).regions.map((r) => ({ outer: loop(r.outer), holes: r.holes.map(loop) }));
}
/** A place on such a curve, `t` from 0 to 1 over its whole parameter. */
export function curvePoint(c: FlatCurve, t: number): P2 {
  const a = c.knots[0]!, b = c.knots[c.knots.length - 1]!, u = a + t * (b - a);
  const i = Math.min(c.knots.length - 2, Math.max(0, c.knots.findIndex((k) => k > u) - 1 + (u >= b ? c.knots.length : 0)));
  return at3(splinePieces(c.poles, 3, c.knots, c.mults)[i]!, (u - c.knots[i]!) / (c.knots[i + 1]! - c.knots[i]!)) as P2;
}
function grouped(ps: Piece[]): [string, Piece[]][] {
  const out: [string, Piece[]][] = [];
  for (const p of ps) { const l = out[out.length - 1]; if (l && l[0] === p.id) l[1].push(p); else out.push([p.id, [p]]); }
  return out;
}
/** Do two pieces go on into each other at the same speed, so their shared pole can be left out (which moves the curve by under 1e-5 mm)? */
const runsOn = (p: Pt[], h: number, q: Pt[], k: number) => {
  const into = mul(sub(p[3]!, p[2]!), 1 / h), off = len(sub(into, mul(sub(q[1]!, q[0]!), 1 / k)));
  return off <= 1e-5 * (1 + len(into)) && (off * h * k) / (h + k) <= 1e-5;
};
/** Pieces as one B-spline: a join that runs on smoothly has multiplicity 2, any other 3. */
function join(ps: Pt[][], at: number[]): { poles: Pt[]; knots: number[]; mults: number[] } {
  const poles: Pt[] = [...ps[0]!.slice(0, 3)], mults = [4];
  for (let i = 1; i < ps.length; i++) {
    const on = runsOn(ps[i - 1]!, at[i]! - at[i - 1]!, ps[i]!, at[i + 1]! - at[i]!);
    if (!on) poles.push(ps[i]![0]!);
    mults.push(on ? 2 : 3);
    poles.push(ps[i]![1]!, ps[i]![2]!);
  }
  poles.push(ps[ps.length - 1]![3]!);
  mults.push(4);
  return { poles, knots: at, mults };
}

// ── curves in space, by length ──
const GAUSS: [number, number][] = [[0.0694318442029737, 0.1739274225687269], [0.3300094782075719, 0.3260725774312731], [0.6699905217924281, 0.3260725774312731], [0.9305681557970263, 0.1739274225687269]];
/** A chain of cubic pieces in space, by length along it. */
class Rail {
  readonly pieces: { id: string; p: Pt[]; a: number; b: number; n?: Pt }[] = [];
  length = 0;
  add(id: string, p: Pt[], n?: Pt) {
    const L = Rail.span(p, 0, 1);
    this.pieces.push({ id, p, a: this.length, b: this.length + L, ...(n ? { n } : {}) });
    this.length += L;
  }
  /** Length of a cubic between two parameters (Gauss, 8 parts). */
  static span(p: Pt[], t0: number, t1: number): number {
    let s = 0;
    const h = (t1 - t0) / 8, [a, b, c, d] = p as [Pt, Pt, Pt, Pt];
    for (let i = 0; i < 8; i++) for (const [x, w] of GAUSS) {
      const t = t0 + h * (i + x), q = 1 - t, A = q * q, B = 2 * q * t, C = t * t;
      let l = 0;
      for (let k = 0; k < 3; k++) { const g = A * (b[k]! - a[k]!) + B * (c[k]! - b[k]!) + C * (d[k]! - c[k]!); l += g * g; }
      s += w * h * 3 * Math.sqrt(l);
    }
    return s;
  }
  find(s: number): number {
    let i = 0;
    while (i < this.pieces.length - 1 && s > this.pieces[i]!.b) i++;
    return i;
  }
  /** Point and unit tangent at a length; `piece` to say which side of a join. Past the ends: straight on. */
  at(s: number, piece = this.find(s)): { p: Pt; t: Pt; u: number; piece: number } {
    const c = this.pieces[piece]!;
    if (s <= c.a || s >= c.b) {
      const u = s <= c.a ? 0 : 1;
      let t = unit(d3(c.p, u));
      if (!len(t)) t = unit(sub(at3(c.p, u ? 1 : 1e-4), at3(c.p, u ? 1 - 1e-4 : 0)));
      return { p: add(at3(c.p, u), t, s - (u ? c.b : c.a)), t, u, piece };
    }
    const L = c.b - c.a;
    let u = (s - c.a) / L;
    for (let k = 0; k < 20; k++) {
      const f = Rail.span(c.p, 0, u) - (s - c.a);
      const v = len(d3(c.p, u));
      const nu = Math.min(1, Math.max(0, u - f / (v || L)));
      if (Math.abs(nu - u) < 1e-13) { u = nu; break; }
      u = nu;
    }
    return { p: at3(c.p, u), t: unit(d3(c.p, u)), u, piece };
  }
  reversed(): Rail {
    const r = new Rail();
    for (const c of [...this.pieces].reverse()) r.add(c.id, [...c.p].reverse(), c.n);
    return r;
  }
}
const toSpace = (sk: Sketch) => { const f = planeFrame(sk.plane); return { f, up: (q: Pt): Pt => [0, 1, 2].map((i) => f.origin[i]! + q[0]! * f.x[i]! + q[1]! * f.y[i]!) }; };

/** A sketch's open (or closed) line as a rail. */
function sketchRail(sk: Sketch, words: string): Rail {
  const { f, up } = toSpace(sk);
  const r = new Rail();
  const els = profileElements(sk);
  if (!els.length) throw new Error(`${words} has no lines, arcs or splines`);
  for (const { element, reversed } of chainOf(els)) {
    let ps: Pt[][] = elementPieces(element);
    if (reversed) ps = ps.reverse().map((p) => [...p].reverse());
    for (const p of ps) r.add(element.id, p.map(up), f.n);
  }
  return r;
}

/** Cubic C2 rows through `P` at `v`: each row's rate of change; ends free (natural) unless a rate is given. */
function rates(P: number[][], v: number[], d0?: number[], d1?: number[]): number[][] {
  const n = P.length, m = P[0]!.length;
  if (n === 2 && !d0 && !d1) { const d = P[0]!.map((x, i) => (P[1]![i]! - x) / (v[1]! - v[0]!)); return [d, d]; }
  const h = Array.from({ length: n - 1 }, (_x, i) => v[i + 1]! - v[i]!);
  const slope = (i: number, k: number) => (P[i + 1]![k]! - P[i]![k]!) / h[i]!;
  // Tridiagonal in the rates: the second derivative the same from both sides of each inner row.
  const A: number[] = [], B: number[] = [], C: number[] = [], R: number[][] = [];
  for (let i = 0; i < n; i++) {
    const row = new Array<number>(m);
    if (i === 0 || i === n - 1) {
      const g = i ? d1 : d0, j = i ? n - 2 : 0;
      A.push(i && !g ? 1 : 0); B.push(g ? 1 : 2); C.push(!i && !g ? 1 : 0);
      for (let k = 0; k < m; k++) row[k] = g ? g[k]! : 3 * slope(j, k);
    } else {
      A.push(1 / h[i - 1]!); B.push(2 / h[i - 1]! + 2 / h[i]!); C.push(1 / h[i]!);
      for (let k = 0; k < m; k++) row[k] = 3 * (slope(i - 1, k) / h[i - 1]! + slope(i, k) / h[i]!);
    }
    R.push(row);
  }
  for (let i = 1; i < n; i++) { const w = A[i]! / B[i - 1]!; B[i]! -= w * C[i - 1]!; for (let k = 0; k < m; k++) R[i]![k]! -= w * R[i - 1]![k]!; }
  for (let i = n - 1; i >= 0; i--) for (let k = 0; k < m; k++) R[i]![k] = (R[i]![k]! - (i < n - 1 ? C[i]! * R[i + 1]![k]! : 0)) / B[i]!;
  return R;
}
/** A row between two, from both and their rates. */
function hermite(a: number[], da: number[], b: number[], db: number[], h: number, t: number): number[] {
  const t2 = t * t, t3 = t2 * t, A = 2 * t3 - 3 * t2 + 1, B = (t3 - 2 * t2 + t) * h, C = 3 * t2 - 2 * t3, D = (t3 - t2) * h;
  return a.map((x, i) => A * x + B * da[i]! + C * b[i]! + D * db[i]!);
}
interface Rows { v: number[]; P: number[][]; D: number[][] }
/**
 * Rows wherever a shape that is only known by a function needs them: at every break, then half way, until the cubic
 * between two rows is within SKIN_TOL half way. The function is smooth between breaks; rates by five points.
 */
function stations(f: (v: number, lo: number, hi: number) => number[], breaks: number[], words: string): Rows {
  const out: Rows = { v: [], P: [], D: [] };
  for (let b = 0; b + 1 < breaks.length; b++) {
    const lo = breaks[b]!, hi = breaks[b + 1]!, e = 1e-3 * (hi - lo);
    const F = (v: number) => f(v, lo, hi);
    const row = (v: number): { P: number[]; D: number[] } => {
      const P = F(v);
      const sum = (ws: [number, number][]) => { const qs = ws.map(([k, w]) => [k ? F(v + k * e) : P, w] as const); return P.map((_x, i) => qs.reduce((s, [q, w]) => s + w * q[i]!, 0) / (12 * e)); };
      if (v - 2 * e < lo) return { P, D: sum([[0, -25], [1, 48], [2, -36], [3, 16], [4, -3]]) };
      if (v + 2 * e > hi) return { P, D: sum([[0, 25], [-1, -48], [-2, 36], [-3, -16], [-4, 3]]) };
      return { P, D: sum([[-2, 1], [-1, -8], [1, 8], [2, -1]]) };
    };
    const r0 = row(lo), r1 = row(hi);
    const rows: [number, { P: number[]; D: number[] }][] = [[lo, r0]];
    const split = (a: number, ra: typeof r0, z: number, rz: typeof r0, deep: number) => {
      const m = (a + z) / 2, rm = row(m), g = hermite(ra.P, ra.D, rz.P, rz.D, z - a, 0.5);
      let off = 0;
      for (let i = 0; i < g.length; i += 3) off = Math.max(off, Math.hypot(g[i]! - rm.P[i]!, g[i + 1]! - rm.P[i + 1]!, g[i + 2]! - rm.P[i + 2]!));
      // (At least one halving where it isn't straight: half way alone could agree by chance.)
      if (off > SKIN_TOL || (deep === 0 && off > 1e-9)) {
        if (out.v.length + rows.length > MAX_ROWS || deep > 14) throw new Error(`${words}: it changes too fast to follow within ${SKIN_TOL} mm (near ${place(rm.P.slice(0, 3))}); make it gentler or split it in two`);
        split(a, ra, m, rm, deep + 1);
        split(m, rm, z, rz, deep + 1);
      } else rows.push([z, rz]);
    };
    split(lo, r0, hi, r1, 0);
    for (const [v, r] of rows) {
      const last = out.v.length - 1;
      if (last >= 0 && v === out.v[last]) { out.D[last] = out.D[last]!.map((x, i) => (x + r.D[i]!) / 2); continue; } // the same from both sides, but for rounding
      out.v.push(v); out.P.push(r.P); out.D.push(r.D);
    }
  }
  return out;
}

/** Rows of pieces (`u`: where they join) as B-spline sides: one per run of pieces that go on smoothly in every row and belong to one element. */
function sides(rows: Rows, u: number[], owner: (string | undefined)[], loop: number): SkinPatch[] {
  const n = u.length - 1, all: number[][] = [];
  const K = rows.v.length;
  for (let i = 0; i < K; i++) {
    const h0 = i ? rows.v[i]! - rows.v[i - 1]! : 0, h1 = i < K - 1 ? rows.v[i + 1]! - rows.v[i]! : 0;
    if (i) all.push(rows.P[i]!.map((x, k) => x - (rows.D[i]![k]! * h0) / 3));
    if (i === 0 || i === K - 1) all.push(rows.P[i]!);
    if (i < K - 1) all.push(rows.P[i]!.map((x, k) => x + (rows.D[i]![k]! * h1) / 3));
  }
  const piece = (r: number[], j: number): Pt[] => [0, 1, 2, 3].map((k) => r.slice(12 * j + 3 * k, 12 * j + 3 * k + 3));
  const on = (j: number) => owner[j - 1] === owner[j] && all.every((r) => runsOn(piece(r, j - 1), u[j]! - u[j - 1]!, piece(r, j), u[j + 1]! - u[j]!));
  const out: SkinPatch[] = [];
  const vKnots = rows.v, vMults = rows.v.map((_v, i) => (i === 0 || i === K - 1 ? 4 : 2));
  for (let a = 0; a < n; ) {
    let b = a + 1;
    while (b < n && on(b)) b++;
    const poles = all.map((r) => Array.from({ length: b - a }, (_x, i) => { const p = piece(r, a + i); return i === b - a - 1 ? p.slice(i ? 1 : 0) : i ? [p[1]!, p[2]!] : p.slice(0, 3); }).flat() as Vec3[]);
    out.push({ ...(owner[a] !== undefined ? { element: owner[a]! } : {}), loop, poles, uKnots: u.slice(a, b + 1), uMults: Array.from({ length: b - a + 1 }, (_x, i) => (i === 0 || i === b - a ? 4 : 2)), vKnots, vMults });
    a = b;
  }
  return out;
}

// ── loft ──
interface Section { title: string; point?: Pt; normal: Pt; centre: Pt; pieces: Piece[]; length: number; corners: number[] }

/** The one point of a sketch that has nothing else (a loft may start or end in it); undefined for any other sketch. */
export function sketchPoint(sk: Sketch): Vec3 | undefined {
  if (profileElements(sk).length) return undefined;
  const pts = sk.elements.filter((e) => e.type === "point");
  return pts.length === 1 ? (toSpace(sk).up((pts[0] as { at: P2 }).at) as Vec3) : undefined;
}
const named = (sk: Sketch, i: number) => `section ${i + 1}${sk.title ? ` (${sk.title})` : ""}`;

/** Where a loft may take points: its two ends, not both (checked for every engine alike). */
export function loftPoints(sections: Sketch[], closed?: boolean): (Vec3 | undefined)[] {
  const pts = sections.map(sketchPoint);
  pts.forEach((p, i) => {
    if (!p) return;
    if (closed) throw new Error(`Loft: ${named(sections[i]!, i)} is a point: a loft that closes on itself has no end to come to a point`);
    if (i > 0 && i < sections.length - 1) throw new Error(`Loft: ${named(sections[i]!, i)} is a point, but only the first or the last section can be one`);
  });
  if (pts.length === 2 && pts[0] && pts[1]) throw new Error("Loft: both sections are points; one of them must be a closed profile");
  // OCCT makes a "solid" of no volume from these.
  const f = planeFrame(sections[pts.findIndex((p) => !p)]!.plane);
  const inIt = (p: readonly number[]) => Math.abs(dot(sub([...p], [...f.origin]), [...f.n])) < 1e-6;
  if (sections.every((sk, i) => { const g = planeFrame(sk.plane); return pts[i] ? inIt(pts[i]!) : inIt(g.origin) && Math.abs(Math.abs(dot([...g.n], [...f.n])) - 1) < 1e-12; })) throw new Error("Loft: its sections all lie in one plane, so there is nothing between them: put them on planes apart from each other");
  return pts;
}

function sectionOf(sk: Sketch, i: number): Section {
  const { f, up } = toSpace(sk);
  const title = named(sk, i);
  const point = sketchPoint(sk);
  if (point) return { title, point, normal: f.n, centre: point, pieces: [], length: 0, corners: [] };
  const regions = profileOf(sk).regions;
  if (regions.length !== 1) throw new Error(`Loft: ${title} must be one closed profile`);
  if (regions[0]!.holes.length) throw new Error(`Loft: ${title} has a hole in it; with guide curves or shaped ends a section is one outline: loft the hole on its own and cut it`);
  const l = loopPieces(sk, regions[0]!.outer);
  const pieces = l.pieces.map((p) => ({ ...p, p: p.p.map(up) }));
  // Its middle: of the length, not of the area (good enough to turn and match about).
  let c: Pt = [0, 0, 0];
  for (const p of pieces) c = add(c, [0.125, 0.375, 0.625, 0.875].reduce((s, t) => add(s, at3(p.p, t), 0.25), [0, 0, 0] as Pt), (p.b - p.a) / l.length);
  return { title, normal: f.n, centre: c, pieces, length: l.length, corners: grouped(pieces).map(([, ps]) => ps[0]!.a) };
}
const wrapTo = (t: number, L: number) => { const x = t % L; return x < 0 ? x + L : x; };
/** Which piece of a loop holds a parameter, and where in it; `from` the side a join belongs to. */
function onLoop(s: Section, t: number): { piece: Piece; u: number } {
  const x = wrapTo(t, s.length);
  const piece = s.pieces.find((p) => x < p.b - 1e-12 * s.length) ?? s.pieces[0]!;
  return { piece, u: Math.min(1, Math.max(0, (x - piece.a) / (piece.b - piece.a))) };
}
const loopAt = (s: Section, t: number): Pt => { const { piece, u } = onLoop(s, t); return at3(piece.p, u); };
/** The loop travelled the other way. */
function flipped(s: Section): Section {
  const pieces = [...s.pieces].reverse().map((p) => ({ id: p.id, p: [...p.p].reverse(), a: s.length - p.b, b: s.length - p.a }));
  return { ...s, pieces, corners: grouped(pieces).map(([, ps]) => ps[0]!.a) };
}
/** Twice the area a loop goes round, seen against `n`. */
const spin = (s: Section, n: Pt) => s.pieces.reduce((a, p) => a + [0, 0.5].reduce((b, t) => b + dot(n, cross(sub(at3(p.p, t), s.centre), sub(at3(p.p, t + 0.5), s.centre))), 0), 0);

/** The parameter where a loop is seen from its middle in direction `d`. */
function facing(s: Section, d: Pt): number {
  const e = unit(sub(d, mul(s.normal, dot(d, s.normal)))), g = cross(s.normal, e);
  const off = (t: number) => { const r = sub(loopAt(s, t), s.centre); return Math.atan2(dot(r, g), dot(r, e)); };
  const N = 720;
  let best = 0, w = Infinity;
  for (let i = 0; i < N; i++) { const x = Math.abs(off((s.length * i) / N)); if (x < w - 1e-12) (w = x), (best = (s.length * i) / N); }
  let lo = best - s.length / N, hi = best + s.length / N;
  if (off(lo) * off(hi) > 0) return best;
  const up = off(hi) > off(lo);
  for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2; if (off(m) > 0 === up) hi = m; else lo = m; }
  const t = (lo + hi) / 2;
  const snap = s.corners.find((c) => Math.abs(wrapTo(t - c + s.length / 2, s.length) - s.length / 2) < 1e-7 * s.length);
  return snap ?? t;
}

/** Which place on `s` goes with which on `r`: pairs of parameters, in order round the loop, starting at r's 0. */
function matched(r: Section, s: Section, touch?: [number, number][]): [number, number][] {
  const unroll = (ps: [number, number][]) => { let t0 = -Infinity; return ps.map(([a, t]): [number, number] => { let x = t; while (x < t0 - 1e-9 * s.length) x += s.length; t0 = x; return [a, x]; }); };
  let anchor: [number, number][];
  if (touch?.length) anchor = [...touch].sort((a, b) => a[0] - b[0]);
  else if (s.corners.length === 1 || r.corners.length === 1) {
    // A round (or any one-curve) outline has no corners to pair: opposite, seen from the middle.
    anchor = s.corners.length === 1
      ? r.corners.map((c) => [c, facing(s, sub(loopAt(r, c), r.centre))])
      : [[facing(r, sub(loopAt(s, s.corners[0]!), s.centre)), s.corners[0]!]];
  } else {
    const n = s.corners.length, same = n === r.corners.length;
    const probe = same ? r.corners : Array.from({ length: 24 }, (_x, i) => (r.length * i) / 24);
    let best = 0, w = Infinity;
    for (let j = 0; j < n; j++) {
      const c = probe.reduce((a, t, i) => a + len(sub(sub(loopAt(r, t), r.centre), sub(loopAt(s, same ? s.corners[(i + j) % n]! : s.corners[j]! + (t / r.length) * s.length), s.centre))), 0);
      if (c < w - 1e-9) (w = c), (best = j);
    }
    anchor = [[0, s.corners[best]!]];
  }
  const pairs = unroll(anchor);
  // Between two pairs the corners are paired one to one when there are as many on both.
  const out: [number, number][] = [];
  pairs.forEach(([a, t], i) => {
    const [a2, t2] = i + 1 < pairs.length ? pairs[i + 1]! : [pairs[0]![0] + r.length, pairs[0]![1] + s.length];
    out.push([a, t]);
    const between = (c: Section, lo: number, hi: number) => c.corners.flatMap((x) => [x - c.length, x, x + c.length, x + 2 * c.length]).filter((x) => x > lo + 1e-7 * c.length && x < hi - 1e-7 * c.length).sort((x, y) => x - y);
    const ca = between(r, a, a2), cs = between(s, t, t2);
    if (ca.length === cs.length) ca.forEach((x, k) => out.push([x, cs[k]!]));
  });
  return out;
}
/** `t` on s for `a` on r (or back, with the pairs turned round), linear between pairs. */
function follow(pairs: [number, number][], L: number, M: number, a: number): number {
  let x = a;
  while (x < pairs[0]![0] - 1e-12 * L) x += L;
  while (x >= pairs[0]![0] + L - 1e-12 * L) x -= L;
  const turns = Math.round((a - x) / L);
  let i = pairs.length - 1;
  while (i > 0 && pairs[i]![0] > x + 1e-12 * L) i--;
  const [a0, t0] = pairs[i]!, [a1, t1] = i + 1 < pairs.length ? pairs[i + 1]! : [pairs[0]![0] + L, pairs[0]![1] + M];
  return t0 + (a1 > a0 ? ((x - a0) / (a1 - a0)) * (t1 - t0) : 0) + turns * M;
}

/** Where a rail meets a section: its length there and the place on the loop. */
function touches(g: Rail, words: string, s: Section): { at: number; t: number } {
  const o = s.point ?? s.centre, n = s.normal;
  const found: { at: number; p: Pt }[] = [];
  if (s.point) {
    // The nearest place of the guide.
    let best = 0, w = Infinity;
    const d = (x: number) => len(sub(g.at(x).p, o));
    for (let i = 0; i <= 400; i++) { const x = (g.length * i) / 400, y = d(x); if (y < w) (w = y), (best = x); }
    let lo = Math.max(0, best - g.length / 400), hi = Math.min(g.length, best + g.length / 400);
    for (let k = 0; k < 80; k++) { const a = lo + (hi - lo) / 3, b = hi - (hi - lo) / 3; if (d(a) < d(b)) hi = b; else lo = a; }
    const x = [lo, hi, 0, g.length].reduce((a, b) => (d(b) < d(a) - 1e-12 ? b : a));
    if (d(x) > GUIDE_TOL) throw new Error(`Loft: ${words} passes ${mm(d(x))} from ${s.title}, a point: draw it to the point`);
    return { at: x, t: 0 };
  }
  const side = (p: Pt) => dot(sub(p, o), n);
  for (const c of g.pieces) {
    const N = 16;
    for (let i = 0; i < N; i++) {
      let a = i / N, b = (i + 1) / N;
      const fa = side(at3(c.p, a)), fb = side(at3(c.p, b));
      if (Math.abs(fa) < 1e-7) found.push({ at: c.a + Rail.span(c.p, 0, a), p: at3(c.p, a) });
      if (Math.abs(fb) < 1e-7) found.push({ at: c.a + Rail.span(c.p, 0, b), p: at3(c.p, b) });
      if (fa * fb < 0) {
        for (let k = 0; k < 60; k++) { const m = (a + b) / 2; if (side(at3(c.p, m)) * fa > 0) a = m; else b = m; }
        found.push({ at: c.a + Rail.span(c.p, 0, a), p: at3(c.p, a) });
      }
    }
  }
  if (!found.length) {
    const near = g.pieces.reduce((w, c) => Math.min(w, Math.abs(side(c.p[0]!)), Math.abs(side(c.p[3]!))), Infinity);
    throw new Error(`Loft: ${words} stops ${mm(near)} before ${s.title}: a guide runs through every section`);
  }
  const best = found.map((x) => ({ ...x, ...nearest(s, x.p) })).reduce((a, b) => (b.off < a.off - 1e-12 ? b : a));
  if (best.off > GUIDE_TOL) throw new Error(`Loft: ${words} misses ${s.title} by ${mm(best.off)}, at ${place(best.p)}: draw it through the section's outline`);
  return { at: best.at, t: best.t };
}
/** The place of a loop nearest a point. */
function nearest(s: Section, p: Pt): { t: number; off: number } {
  let t = 0, off = Infinity;
  for (const c of s.pieces) {
    const d = (u: number) => len(sub(at3(c.p, u), p));
    let u = 0, w = Infinity;
    for (let i = 0; i <= 8; i++) { const x = d(i / 8); if (x < w) (w = x), (u = i / 8); }
    let lo = Math.max(0, u - 1 / 8), hi = Math.min(1, u + 1 / 8);
    // Where the way to the point is square to the curve (sharper than the least distance itself, which is flat there).
    const lean = (u: number) => dot(sub(at3(c.p, u), p), d3(c.p, u));
    if (lean(lo) < 0 && lean(hi) > 0) for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2; if (lean(m) < 0) lo = m; else hi = m; }
    else for (let k = 0; k < 70; k++) { const a = lo + (hi - lo) / 3, b = hi - (hi - lo) / 3; if (d(a) < d(b)) hi = b; else lo = a; }
    u = d(0) <= d(lo) + 1e-9 ? 0 : d(1) <= d(lo) + 1e-9 ? 1 : (lo + hi) / 2;
    if (d(u) < off - 1e-12) (off = d(u)), (t = c.a + u * (c.b - c.a));
  }
  return { t: wrapTo(t, s.length), off };
}

/** A smooth, never turning back curve through values (Fritsch and Carlson's rates), so a guide is travelled evenly from section to section. */
function steady(v: number[], y: number[]): (x: number) => number {
  const n = v.length, s = Array.from({ length: n - 1 }, (_x, i) => (y[i + 1]! - y[i]!) / (v[i + 1]! - v[i]!));
  const d = v.map((_x, i) => (i === 0 ? s[0]! : i === n - 1 ? s[n - 2]! : (2 * s[i - 1]! * s[i]!) / (s[i - 1]! + s[i]! || 1)));
  return (x) => { let i = 0; while (i < n - 2 && x > v[i + 1]!) i++; const h = v[i + 1]! - v[i]!; return hermite([y[i]!], [d[i]!], [y[i + 1]!], [d[i + 1]!], h, (x - v[i]!) / h)[0]!; };
}

/** The move of a flat outline that takes its places `p` to `q` (see the file's head): the move of any point, and what each place still lacks. */
function fitted(p: Pt[], q: Pt[], c: Pt, n: Pt): { move: (x: Pt) => Pt; rest: Pt[] } {
  const e = unit(sub(p[0]!, add(c, n, dot(sub(p[0]!, c), n)))), g = cross(n, e);
  const flat = (x: Pt): [number, number, number] => { const r = sub(x, c); return [dot(r, e), dot(r, g), dot(r, n)]; };
  const A = p.map(flat), B = q.map(flat), k = p.length;
  const mean = (xs: number[][], i: number) => xs.reduce((s, x) => s + x[i]!, 0) / k;
  const m = k === 1 ? [0, 0, 0] : [0, 1, 2].map((i) => mean(A, i)), w = k === 1 ? [0, 0, B[0]![2] - A[0]![2]] : [0, 1, 2].map((i) => mean(B, i) - (i === 2 ? mean(A, 2) : 0));
  let sxx = 0, sxy = 0, syy = 0;
  const T = [[0, 0], [0, 0], [0, 0]]; // Σ (q − w)(p − m)ᵀ, its third row the rise along n
  A.forEach((a, i) => {
    const x = a[0] - m[0]!, y = a[1] - m[1]!, r = [B[i]![0] - w[0]!, B[i]![1] - w[1]!, B[i]![2] - a[2] - w[2]!];
    sxx += x * x; sxy += x * y; syy += y * y;
    T.forEach((t, j) => { t[0]! += r[j]! * x; t[1]! += r[j]! * y; });
  });
  const tr = sxx + syy, det = sxx * syy - sxy * sxy;
  let M: number[][];
  if (k >= 3 && det > 1e-6 * tr * tr) M = T.map(([a, b]) => [(a! * syy - b! * sxy) / det, (b! * sxx - a! * sxy) / det]);
  else {
    // One or two places, or all on a line: grown and turned alike in both directions; the rise only along the line.
    const a = (T[0]![0]! + T[1]![1]!) / tr, b = (T[1]![0]! - T[0]![1]!) / tr;
    M = [[a, -b], [b, a], k === 1 ? [0, 0] : [T[2]![0]! / tr, T[2]![1]! / tr]];
  }
  const move = (x: Pt): Pt => {
    const [u, v, z] = flat(x), du = u - m[0]!, dv = v - m[1]!;
    const r = M.map((row, j) => row[0]! * du + row[1]! * dv + w[j]!);
    return add(add(add(c, e, r[0]!), g, r[1]!), n, z + r[2]!);
  };
  return { move, rest: p.map((x, i) => sub(q[i]!, move(x))) };
}

export interface LoftShape { guides?: Sketch[] | undefined; start?: number | undefined; end?: number | undefined }
/**
 * A loft's sides with guides, or with its ends shaped: `start` / `end` say how strongly it leaves the first section, and
 * arrives at the last, square to its plane (1: as an arc would); at a point, how round the tip is there (flat on the
 * point's sketch plane, no cone). Without either an end is free, as an ordinary loft's.
 */
export function loftSkin(sketches: Sketch[], o: LoftShape): Skin {
  loftPoints(sketches);
  const guides = o.guides ?? [];
  if (guides.length && (o.start !== undefined || o.end !== undefined)) throw new Error("Loft: with guide curves the guides say how it leaves its ends; leave the square ends out");
  let S = sketches.map(sectionOf);
  const K = S.length;
  // Each outline goes round the same way seen along the loft: the normals follow the way it goes (kept by a double reflection where it turns back).
  S.forEach((s, k) => {
    let want: Pt;
    if (k === 0) { const c = sub(S[1]!.centre, s.centre); want = Math.abs(dot(c, s.normal)) > 1e-6 * len(c) ? c : s.normal; }
    else { const c = unit(sub(s.centre, S[k - 1]!.centre)), n = S[k - 1]!.normal; want = sub(mul(c, 2 * dot(n, c)), n); if (S[k - 1]!.point && k === 1) want = c; }
    if (dot(want, s.normal) < 0) s = { ...s, normal: mul(s.normal, -1) };
    if (!s.point && spin(s, s.normal) < 0) s = flipped(s);
    S[k] = s;
  });
  const gap = S.findIndex((s, k) => k > 0 && len(sub(s.centre, S[k - 1]!.centre)) < 1e-6);
  if (gap > 0) throw new Error(`Loft: ${S[gap - 1]!.title} and ${S[gap]!.title} have the same middle, so there is no way from one to the other`);
  const solid = S.map((s, i) => i).filter((i) => !S[i]!.point);
  const R = S[solid.reduce((a, b) => (S[b]!.corners.length > S[a]!.corners.length ? b : a))]!;
  // Guides: where each meets every section, all in the order of the sections.
  const rails = guides.map((g, i) => {
    const words = `guide ${i + 1}${g.title ? ` (${g.title})` : ""}`;
    let rail = sketchRail(g, words);
    let hit = S.map((s) => touches(rail, words, s));
    if (hit[0]!.at > hit[K - 1]!.at) { rail = rail.reversed(); hit = S.map((s) => touches(rail, words, s)); }
    const bad = hit.findIndex((h, k) => k > 0 && !(h.at > hit[k - 1]!.at + 1e-9));
    if (bad > 0) throw new Error(`Loft: ${words} doesn't meet the sections in their order (${S[bad - 1]!.title}, then ${S[bad]!.title})`);
    const kink = rail.pieces.findIndex((c, k) => k > 0 && c.a > hit[0]!.at + 1e-9 && c.a < hit[K - 1]!.at - 1e-9 && len(sub(unit(d3(rail.pieces[k - 1]!.p, 1)), unit(d3(c.p, 0)))) > 1e-4);
    if (kink > 0) throw new Error(`Loft: ${words} has a corner at ${place(rail.pieces[kink]!.p[0]!)}: a guide must run smoothly (round it with a fillet)`);
    return { rail, hit, words };
  });
  const onR = rails.map((g) => g.hit[S.indexOf(R)]!.t);
  onR.forEach((t, i) => onR.forEach((x, j) => { if (j < i && Math.abs(wrapTo(t - x + R.length / 2, R.length) - R.length / 2) < 1e-6 * R.length) throw new Error(`Loft: ${rails[j]!.words} and ${rails[i]!.words} touch ${R.title} at the same place`); }));
  const pairs = S.map((s, k) => (s.point ? [] : s === R ? [[0, 0] as [number, number]] : matched(R, s, rails.length ? rails.map((g, i) => [onR[i]!, g.hit[k]!.t]) : undefined)));
  if (rails.length > 1) pairs.forEach((p, k) => {
    if (p.length && p[p.length - 1]![1] > p[0]![1] + S[k]!.length + 1e-6) throw new Error(`Loft: the guides cross over between ${R.title} and ${S[k]!.title}`);
  });
  // Where the pieces of every outline, the pairs and the guides are, on R's loop.
  const cuts: number[] = [];
  const cut = (x: number) => { const y = wrapTo(x, R.length); if (!cuts.some((c) => Math.abs(c - y) < 1e-9 * R.length) && R.length - y > 1e-9 * R.length) cuts.push(y); };
  for (const p of R.pieces) cut(p.a);
  S.forEach((s, k) => {
    if (s.point || s === R) return;
    const back = pairs[k]!.map(([a, t]): [number, number] => [t, a]);
    for (const [a] of pairs[k]!) cut(a);
    for (const p of s.pieces) cut(follow(back, s.length, R.length, p.a));
  });
  for (const t of onR) cut(t);
  cuts.sort((a, b) => a - b);
  // Start where a side starts, so that no side runs over the loop's own start.
  const u0 = R.corners.length > 1 ? 0 : (cuts.find((c) => S.some((s, k) => !s.point && s.corners.length > 1 && s.corners.some((x) => Math.abs(wrapTo(follow(pairs[k]!, R.length, s.length, c) - x + s.length / 2, s.length) - s.length / 2) < 1e-7 * s.length))) ?? onR[0] ?? 0);
  const u = [...cuts.filter((c) => c >= u0 - 1e-12), ...cuts.filter((c) => c < u0 - 1e-12).map((c) => c + R.length)];
  u.push(u[0]! + R.length);
  const n = u.length - 1;
  const first = S[0]!.point ? R : S[0]!;
  const row = (s: Section, k: number): number[] => {
    if (s.point) return Array.from({ length: 4 * n }, () => s.point!).flat();
    const t = u.map((x) => (s === R ? x : follow(pairs[k]!, R.length, s.length, x)));
    for (let j = 1; j <= n; j++) while (t[j]! < t[j - 1]! - 1e-9 * s.length) t[j]! += s.length;
    return Array.from({ length: n }, (_x, j) => {
      const { piece } = onLoop(s, (t[j]! + t[j + 1]!) / 2);
      const base = Math.round(((t[j]! + t[j + 1]!) / 2 - (piece.a + piece.b) / 2) / s.length) * s.length, L = piece.b - piece.a;
      const near = (x: number) => (Math.abs(x) < 1e-8 ? 0 : Math.abs(x - 1) < 1e-8 ? 1 : x);
      return part(piece.p, near((t[j]! - base - piece.a) / L), near((t[j + 1]! - base - piece.a) / L)).flat();
    }).flat();
  };
  const P = S.map(row);
  const owner = Array.from({ length: n }, (_x, j) => { const m = (u[j]! + u[j + 1]!) / 2; const k = S.indexOf(first); return onLoop(first, first === R ? m : follow(pairs[k]!, R.length, first.length, m)).piece.id; });
  // v: how far on, on average over the outline.
  const poles = 4 * n;
  const apart = (a: number[], b: number[]) => { let s = 0; for (let i = 0; i < 3 * poles; i += 3) s += Math.hypot(b[i]! - a[i]!, b[i + 1]! - a[i + 1]!, b[i + 2]! - a[i + 2]!); return s / poles; };
  const v = [0];
  for (let k = 1; k < K; k++) v.push(v[k - 1]! + apart(P[k - 1]!, P[k]!));
  let rows: Rows;
  if (!rails.length) {
    // Shaped ends: the rate at an end is square to its section; at a point, straight out from it in its own plane. How much:
    // what a circular arc from there to the neighbouring section has (twice the chord's angle turned), times the strength.
    const shaped = (k: number, j: number, strength: number): number[] => {
      const s = S[k]!, h = Math.abs(v[j]! - v[k]!), sg = k ? -1 : 1;
      let size = 0, out = 0;
      const flat: Pt[] = [];
      for (let i = 0; i < 3 * poles; i += 3) {
        const d = sub(P[j]!.slice(i, i + 3), P[k]!.slice(i, i + 3)), l = len(d) || 1e-12;
        const f = sub(d, mul(s.normal, dot(d, s.normal)));
        flat.push(f);
        const cos = s.point ? len(f) / l : (sg * dot(d, s.normal)) / l;
        size += l / Math.max(0.5, (1 + Math.min(1, cos)) / 2);
        out += len(f);
      }
      if (s.point && out < 1e-9 * poles) throw new Error(`Loft: ${s.title}: the section next to the point is right above it, so its tip can't be rounded`);
      const f = (strength * size) / poles / h;
      return s.point ? flat.flatMap((x) => mul(x, (sg * f * poles) / out)) : flat.flatMap(() => mul(s.normal, f));
    };
    for (const [w, x] of [["start", o.start], ["end", o.end]] as const) if (x !== undefined && !(x > 0 && x <= 10)) throw new Error(`Loft: how strongly it leaves its ${w} is a number above 0 and up to 10 (it's ${x})`);
    rows = { v, P, D: rates(P, v, o.start !== undefined ? shaped(0, 1, o.start) : undefined, o.end !== undefined ? shaped(K - 1, K - 2, o.end) : undefined) };
  } else {
    // The outline between two sections: each one seen from its own middle in a frame carried from section to section with the
    // least turning, so a section keeps its size when the next one is tilted.
    const N = S.map((s, k) => (s.point ? S[k ? k - 1 : 1]! : s).normal), X: Pt[] = [];
    N.forEach((q, k) => {
      if (!k) { const any = Math.abs(q[0]!) < 0.9 ? [1, 0, 0] : [0, 1, 0]; X.push(unit(sub(any, mul(q, dot(any, q))))); return; }
      const ax = cross(N[k - 1]!, q), l = len(ax);
      X.push(l < 1e-12 ? X[k - 1]! : turn(X[k - 1]!, mul(ax, 1 / l), Math.atan2(l, dot(N[k - 1]!, q))));
    });
    const own = P.map((r, k) => { const s = S[k]!, y = cross(N[k]!, X[k]!), out: number[] = []; for (let i = 0; i < r.length; i += 3) { const d = sub(r.slice(i, i + 3), s.centre); out.push(dot(d, X[k]!), dot(d, y)); } return out; });
    const smooth = (Q: number[][]) => { const D = rates(Q, v); return (x: number) => { let i = 0; while (i < K - 2 && x > v[i + 1]!) i++; const h = v[i + 1]! - v[i]!; return hermite(Q[i]!, D[i]!, Q[i + 1]!, D[i + 1]!, h, (x - v[i]!) / h); }; };
    const [shapeAt, middleAt, normalAt, xAt] = [smooth(own), smooth(S.map((s) => s.centre)), smooth(N), smooth(X)];
    const normal = (x: number): Pt => unit(normalAt(x));
    const run = rails.map((g) => steady(v, g.hit.map((h) => h.at)));
    const where = onR.map((t) => { let j = u.findIndex((x) => Math.abs(wrapTo(x - t + R.length / 2, R.length) - R.length / 2) < 1e-8 * R.length); if (j === n) j = 0; return j; });
    const order = where.map((j, i) => [j, i] as const).sort((a, b) => a[0] - b[0]);
    // How much of each guide's remainder an outline's piece takes: 1 at the guide, 0 at its neighbours, smooth; as the piece's own poles.
    const share: number[][] = rails.map(() => new Array<number>(4 * n).fill(rails.length === 1 ? 1 : 0));
    if (rails.length > 1) order.forEach(([j0, g0], i) => {
      const [j1, g1] = order[(i + 1) % order.length]!, end = j1 > j0 ? j1 : j1 + n;
      const at = (j: number) => u[j % n]! + (j >= n ? R.length : 0), a = at(j0), L = at(end) - a;
      const ease: Pt[] = [[0], [0], [1], [1]];
      for (let j = j0; j < end; j++) part(ease, (at(j) - a) / L, (at(j + 1) - a) / L).forEach((w, k) => { share[g1]![4 * (j % n) + k] = w[0]!; share[g0]![4 * (j % n) + k] = 1 - w[0]!; });
    });
    // Where along each guide a place between the sections is: where it crosses the plane there, so sections between stay flat;
    // when some guide runs along such a plane (a dome's, arriving flat at the tip), evenly by its length instead.
    const crossing = (i: number, x: number, c: Pt, nn: Pt): number | undefined => {
      const g = rails[i]!, k = Math.max(0, v.findIndex((y) => y >= x) - 1), lo = g.hit[k]!.at, hi = g.hit[k + 1]!.at;
      let s = run[i]!(x);
      for (let t = 0; t < 40; t++) {
        const y = g.rail.at(s), slope = dot(y.t, nn);
        if (slope < 0.1) return undefined;
        const d = dot(sub(y.p, c), nn) / slope;
        s -= d;
        if (s < lo - 0.1 * (hi - lo) || s > hi + 0.1 * (hi - lo)) return undefined;
        if (Math.abs(d) < 1e-12 * (1 + g.rail.length)) return s < lo - 1e-6 || s > hi + 1e-6 ? undefined : s;
      }
      return undefined;
    };
    const flat = Array.from({ length: 16 * (K - 1) + 1 }, (_x, i) => { const k = Math.min(K - 2, Math.floor(i / 16)); return v[k]! + ((v[k + 1]! - v[k]!) * (i - 16 * k)) / 16; })
      .every((x) => { const c = middleAt(x), nn = normal(x); return rails.every((_g, i) => crossing(i, x, c, nn) !== undefined); });
    const along = (i: number, x: number, c: Pt, nn: Pt) => (flat ? crossing(i, x, c, nn) : undefined) ?? run[i]!(x);
    const f = (x: number): number[] => {
      const k = v.indexOf(x);
      if (k >= 0) return P[k]!;
      const c = middleAt(x), nn = normal(x), raw = xAt(x), ex = unit(sub(raw, mul(nn, dot(raw, nn)))), ey = cross(nn, ex), local = shapeAt(x), r = new Array<number>(12 * n);
      for (let i = 0; i < 4 * n; i++) for (let q = 0; q < 3; q++) r[3 * i + q] = c[q]! + local[2 * i]! * ex[q]! + local[2 * i + 1]! * ey[q]!;
      const p = where.map((j) => r.slice(12 * j, 12 * j + 3)), q = rails.map((g, i) => g.rail.at(along(i, x, c, nn)).p);
      const m = fitted(p, q, c, nn);
      const out = new Array<number>(r.length);
      for (let i = 0; i < 4 * n; i++) {
        let y = m.move(r.slice(3 * i, 3 * i + 3));
        m.rest.forEach((d, g) => { y = add(y, d, share[g]![i]!); });
        out[3 * i] = y[0]!; out[3 * i + 1] = y[1]!; out[3 * i + 2] = y[2]!;
      }
      return out;
    };
    // Breaks: the sections, and where a guide goes from one of its curves to the next (its bend may jump there).
    const br = [...v];
    rails.forEach((g, i) => g.rail.pieces.forEach((c, k) => {
      if (!k || c.id === g.rail.pieces[k - 1]!.id || c.a <= g.hit[0]!.at + 1e-9 || c.a >= g.hit[K - 1]!.at - 1e-9) return;
      let lo = 0, hi = v[K - 1]!;
      for (let t = 0; t < 60; t++) { const m = (lo + hi) / 2; if (along(i, m, middleAt(m), normal(m)) < c.a) lo = m; else hi = m; }
      const x = (lo + hi) / 2;
      if (!br.some((b) => Math.abs(b - x) < 1e-6 * v[K - 1]!)) br.push(x);
    }));
    // Guides that cross, or pass through the middle, squeeze it to nothing on the way (OCCT calls that a good solid).
    const area = (x: number) => { const r = f(x), p: Pt[] = []; for (let j = 0; j < n; j++) for (const t of [0, 0.5]) p.push(at3([0, 3, 6, 9].map((q) => r.slice(12 * j + q, 12 * j + q + 3)), t)); return len(p.reduce((a, q, i) => add(a, cross(sub(q, p[0]!), sub(p[(i + 1) % p.length]!, p[0]!))), [0, 0, 0] as Pt)); };
    const M = 40 * (K - 1), at40 = Array.from({ length: M + 1 }, (_x, i) => { const k = Math.min(K - 2, Math.floor(i / 40)); return v[k]! + ((v[k + 1]! - v[k]!) * (i - 40 * k)) / 40; }), A = at40.map(area);
    for (let i = 1; i < M; i++) {
      if (A[i]! > A[i - 1]! || A[i]! > A[i + 1]!) continue;
      let a = at40[i - 1]!, z = at40[i + 1]!;
      for (let k = 0; k < 24; k++) { const m = a + (z - a) / 3, q = z - (z - a) / 3; if (area(m) < area(q)) z = q; else a = m; }
      if (area((a + z) / 2) < 1e-4 * Math.min(Math.max(...A.slice(0, i)), Math.max(...A.slice(i + 1)))) throw new Error(`Loft: ${rails.length > 1 ? "the guides squeeze" : `${rails[0]!.words} squeezes`} it to nothing near ${place(f((a + z) / 2).slice(0, 3))}: ${rails.length > 1 ? "guides mustn't cross" : "keep the guide on its own side of the middle"}`);
    }
    rows = stations(f, br.sort((a, b) => a - b), "Loft");
  }
  // Strongly shaped ends can throw it out so far that it comes back through itself.
  const loopAtRow = (x: number): Pt[] => {
    let i = 0;
    while (i < rows.v.length - 2 && x > rows.v[i + 1]!) i++;
    const h = rows.v[i + 1]! - rows.v[i]!, r = hermite(rows.P[i]!, rows.D[i]!, rows.P[i + 1]!, rows.D[i + 1]!, h, (x - rows.v[i]!) / h), p: Pt[] = [];
    for (let j = 0; j < n; j++) for (const t of [0, 0.25, 0.5, 0.75]) p.push(at3([0, 3, 6, 9].map((q) => r.slice(12 * j + q, 12 * j + q + 3)), t));
    return p;
  };
  const middle = (x: number) => { const p = loopAtRow(x); return mul(p.reduce((a, q) => add(a, q), [0, 0, 0] as Pt), 1 / p.length); };
  const V = rows.v[rows.v.length - 1]!, hit = comesBack(Array.from({ length: 121 }, (_x, i) => (V * i) / 120), middle, (x) => barIn(loopAtRow(x), middle(x)));
  if (hit) throw new Error(`Loft: it comes back through itself near ${place(hit)}: ${rails.length ? "straighten the guides" : "let it leave its ends less strongly"}, or move the sections apart`);
  const cap = (s: Section) => (s.point ? undefined : { origin: s.centre as Vec3, normal: s.normal as Vec3 });
  const start = cap(S[0]!), end = cap(S[K - 1]!);
  return { patches: sides(rows, u, owner, 0), loops: 1, ...(start ? { start } : {}), ...(end ? { end } : {}) };
}

// ── sweep ──
export interface Helix { pitch: number; height: number; radius: number; leftHanded?: boolean | undefined; axis: { origin: Vec3; dir: Vec3 }; xDir: Vec3 }
export interface SweepPath {
  /** Path sketches, joined end to end in space (any order along the way, each in its own plane). */
  paths?: Sketch[] | undefined;
  /** Or a smooth curve through these places. */
  points?: Vec3[] | undefined;
  helix?: Helix | undefined;
}
export interface SweepShape { twist?: number | undefined; scale?: number | undefined; guide?: Sketch | undefined }

/** A smooth curve through places (a natural cubic spline by distance), as a B-spline. */
export function curveThrough(points: Vec3[]): Curve3 {
  if (points.length < 2) throw new Error("Sweep: a path through points needs at least two");
  const v = [0];
  points.slice(1).forEach((p, i) => {
    const d = len(sub(p, points[i]!));
    if (d < 1e-6) throw new Error(`Sweep: points ${i + 1} and ${i + 2} of the path are the same place, ${place(p)}`);
    v.push(v[i]! + d);
  });
  const D = rates(points, v);
  const pieces = points.slice(1).map((p, i) => { const h = v[i + 1]! - v[i]!, a = points[i]!; return [a, add(a, D[i]!, h / 3), add(p, D[i + 1]!, -h / 3), p]; });
  const c = join(pieces, v);
  return { poles: c.poles as Vec3[], knots: c.knots, mults: c.mults };
}

/** The path sketches' elements end to end, from the end nearest the profile: which sketch, which element, and turned round or not. */
export function pathOrder(paths: Sketch[], from?: Vec3): { sketch: number; element: ProfileElement; reversed: boolean }[] {
  const chains = paths.map((sk, i) => {
    const { up } = toSpace(sk);
    const els = profileElements(sk);
    if (!els.length) throw new Error(`Sweep: the path${sk.title ? ` ${sk.title}` : ""} has no lines, arcs or splines`);
    let c: ReturnType<typeof chainOf>;
    try { c = chainOf(els); } catch { throw new Error("Sweep: the path's lines and arcs must join end to end"); }
    const end = (x: (typeof c)[number], last: boolean): Pt => { const ps = elementPieces(x.element); return up(last !== x.reversed ? ps[ps.length - 1]![3]! : ps[0]![0]!); };
    return { parts: c.map((x) => ({ sketch: i, ...x })), a: end(c[0]!, false), b: end(c[c.length - 1]!, true), title: sk.title };
  });
  const turnRound = (c: (typeof chains)[number]) => ({ ...c, a: c.b, b: c.a, parts: [...c.parts].reverse().map((x) => ({ ...x, reversed: !x.reversed })) });
  const near = (p: Pt, q: Pt) => len(sub(p, q)) < 1e-5;
  const left = [...chains], out = [left.shift()!];
  while (left.length) {
    const head = out[0]!, tail = out[out.length - 1]!;
    const i = left.findIndex((c) => [head.a, tail.b].some((p) => near(c.a, p) || near(c.b, p)));
    if (i < 0) {
      const d = Math.min(...left.flatMap((c) => [head.a, tail.b].flatMap((p) => [len(sub(c.a, p)), len(sub(c.b, p))])));
      throw new Error(`Sweep: the path's sketches don't join end to end: ${left.map((c) => c.title || "a sketch").join(", ")} ${left.length > 1 ? "are" : "is"} ${mm(d)} away from the rest`);
    }
    const c = left.splice(i, 1)[0]!;
    if (near(c.a, tail.b)) out.push(c);
    else if (near(c.b, tail.b)) out.push(turnRound(c));
    else if (near(c.b, head.a)) out.unshift(c);
    else out.unshift(turnRound(c));
  }
  let all = out;
  if (from && len(sub(out[out.length - 1]!.b, from)) < len(sub(out[0]!.a, from)) - 1e-6) all = [...out].reverse().map(turnRound);
  return all.flatMap((c) => c.parts);
}

/** Does the path turn a sharp corner anywhere (where it needs a mitre: a plain pipe leaves out what comes after it)? */
export function pathCorner(paths: Sketch[], from?: Vec3): Vec3 | undefined {
  let last: { p: Pt; t: Pt } | undefined;
  for (const { sketch, element, reversed } of pathOrder(paths, from)) {
    const { up } = toSpace(paths[sketch]!);
    let ps: Pt[][] = elementPieces(element).map((q) => q.map(up));
    if (reversed) ps = ps.reverse().map((q) => [...q].reverse());
    if (last && len(sub(last.t, unit(d3(ps[0]!, 0)))) > 1e-4) return last.p as Vec3;
    const z = ps[ps.length - 1]!;
    last = { p: z[3]!, t: unit(d3(z, 1)) };
  }
  return undefined;
}

/** The middle of a profile's outline, to know which end of the path it is at. */
export function profileMiddle(sk: Sketch): Vec3 {
  const { up } = toSpace(sk);
  const r = profileOf(sk).regions[0];
  if (!r) throw new Error("Creating a face from sketch failed");
  const l = loopPieces(sk, r.outer);
  let c: Pt = [0, 0];
  for (const p of l.pieces) c = add(c, at3(p.p, 0.5), (p.b - p.a) / l.length);
  return up(c) as Vec3;
}

/** The path as one line in space, from the profile's end of it; a path that closes on itself from the place on it nearest the profile. */
function railOf(path: SweepPath, from: Vec3): Rail {
  let rail = new Rail();
  if (path.points) {
    const c = curveThrough(path.points);
    splinePieces(c.poles, 3, c.knots, c.mults).forEach((p) => rail.add("the curve", p));
    if (len(sub(rail.at(rail.length).p, from)) < len(sub(rail.at(0).p, from)) - 1e-6) rail = rail.reversed();
  } else {
    const paths = path.paths ?? [];
    for (const { sketch, element, reversed } of pathOrder(paths, from)) {
      const { f, up } = toSpace(paths[sketch]!);
      let ps: Pt[][] = elementPieces(element);
      if (reversed) ps = ps.reverse().map((p) => [...p].reverse());
      for (const p of ps) rail.add(element.id, p.map(up), f.n);
    }
  }
  const off = (k: number, u: number) => len(sub(at3(rail.pieces[k]!.p, u), from));
  if (len(sub(rail.at(rail.length).p, rail.at(0).p)) > 1e-5) return rail;
  let best = { k: 0, u: 0 };
  rail.pieces.forEach((_c, k) => { for (let i = 0; i <= 32; i++) if (off(k, i / 32) < off(best.k, best.u) - 1e-9) best = { k, u: i / 32 }; });
  let a = Math.max(0, best.u - 1 / 32), z = Math.min(1, best.u + 1 / 32);
  for (let i = 0; i < 40; i++) { const m = a + (z - a) / 3, n = z - (z - a) / 3; if (off(best.k, m) < off(best.k, n)) z = n; else a = m; }
  const u = off(best.k, (a + z) / 2) < off(best.k, best.u) - 1e-9 ? (a + z) / 2 : best.u;
  if (off(best.k, u) > off(0, 0) - 1e-6) return rail;
  const out = new Rail(), c = rail.pieces[best.k]!;
  if (u < 1) out.add(c.id, part(c.p, u, 1), c.n);
  for (const x of [...rail.pieces.slice(best.k + 1), ...rail.pieces.slice(0, best.k)]) out.add(x.id, x.p, x.n);
  if (u > 0) out.add(c.id, part(c.p, 0, u), c.n);
  return out;
}
/** The first piece a line turns sharply into; undefined when it runs smoothly. */
function cornerOf(rail: Rail): number | undefined {
  const k = rail.pieces.findIndex((c, i) => i > 0 && len(sub(unit(d3(rail.pieces[i - 1]!.p, 1)), unit(d3(c.p, 0)))) > 1e-4);
  return k > 0 ? k : undefined;
}

/** A path with the frame that is carried along it without turning about it (rotation minimising); a helix keeps its face to its axis. */
interface Carried { length: number; breaks: number[]; at: (s: number, lo: number, hi: number) => { p: Pt; t: Pt; x: Pt; y: Pt } }
function carried(path: SweepPath, from: Vec3): Carried {
  if (path.helix) {
    const h = path.helix;
    if (!(h.pitch > 0) || !(h.height > 0) || !(h.radius > 0)) throw new Error("Helix: pitch, height and radius must be greater than zero");
    const z = unit(h.axis.dir), x0 = unit(sub(h.xDir, mul(z, dot(h.xDir, z)))), y0 = cross(z, x0), sg = h.leftHanded ? -1 : 1;
    const turnLen = Math.hypot(2 * Math.PI * h.radius, h.pitch), L = (h.height / h.pitch) * turnLen;
    return {
      length: L, breaks: Array.from({ length: Math.ceil(h.height / h.pitch - 1e-9) + 1 }, (_x, i) => Math.min(L, i * turnLen)),
      at: (s) => {
        const a = (sg * 2 * Math.PI * s) / turnLen, r = add(mul(x0, Math.cos(a)), y0, Math.sin(a));
        const t = unit(add(mul(cross(z, r), sg * 2 * Math.PI * h.radius), z, h.pitch));
        return { p: add(add(h.axis.origin, r, h.radius), z, (s / turnLen) * h.pitch), t, x: r, y: cross(t, r) };
      },
    };
  }
  const rail = railOf(path, from), k = cornerOf(rail);
  if (k) throw new Error(`Sweep: the path has a corner at ${place(rail.pieces[k]!.p[0]!)}, between ${rail.pieces[k - 1]!.id} and ${rail.pieces[k]!.id}: to twist, grow or follow a guide the path must run smoothly (round the corner with a fillet)`);
  // The frame at each piece's start. In a plane it turns with the path about the plane's normal; else by double reflection (Wang and others 2008) in small steps.
  const t0 = rail.at(0).t, any = Math.abs(t0[0]!) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  let x = unit(sub(any, mul(t0, dot(any, t0))));
  const reflect = (p0: Pt, a: Pt, r: Pt, p1: Pt, b: Pt): Pt => {
    const v1 = sub(p1, p0), c1 = dot(v1, v1);
    if (c1 < 1e-24) return unit(sub(r, mul(b, dot(r, b))));
    const rl = sub(r, mul(v1, (2 * dot(v1, r)) / c1)), tl = sub(a, mul(v1, (2 * dot(v1, a)) / c1)), v2 = sub(b, tl), c2 = dot(v2, v2);
    return c2 < 1e-24 ? rl : sub(rl, mul(v2, (2 * dot(v2, rl)) / c2));
  };
  const STEPS = 64;
  const starts = rail.pieces.map((c, i) => {
    const a = rail.at(c.a, i), fine: { s: number; p: Pt; t: Pt; x: Pt }[] = [{ s: c.a, p: a.p, t: a.t, x }];
    if (c.n) x = planar(a.t, rail.at(c.b, i).t, c.n, x);
    else for (let k = 1; k <= STEPS; k++) { const q = fine[k - 1]!, s = c.a + ((c.b - c.a) * k) / STEPS, b = rail.at(s, i); x = reflect(q.p, q.t, q.x, b.p, b.t); fine.push({ s, p: b.p, t: b.t, x }); }
    return fine;
  });
  function planar(a: Pt, b: Pt, n: Pt, r: Pt): Pt { return turn(r, n, Math.atan2(dot(n, cross(a, b)), dot(a, b))); }
  const breaks = [0];
  rail.pieces.forEach((c, i) => { if (i && (c.id !== rail.pieces[i - 1]!.id || !c.n)) breaks.push(c.a); });
  breaks.push(rail.length);
  return {
    length: rail.length, breaks,
    at: (s, lo, hi) => {
      // The piece on the asked side of a join: the one between lo and hi.
      let i = rail.find(s);
      while (rail.pieces[i]!.a >= hi - 1e-9) i--;
      while (rail.pieces[i]!.b <= lo + 1e-9) i++;
      const a = rail.at(s, i), c = rail.pieces[i]!, fine = starts[i]!;
      let r: Pt;
      if (c.n) {
        // A long arc's turn is summed piece by piece (each piece is short), so it never passes half a turn at once.
        r = planar(fine[0]!.t, a.t, c.n, fine[0]!.x);
      } else { const q = fine[Math.max(0, Math.min(STEPS, Math.floor(((s - c.a) / (c.b - c.a)) * STEPS)))]!; r = reflect(q.p, q.t, q.x, a.p, a.t); }
      return { p: a.p, t: a.t, x: r, y: cross(a.t, r) };
    },
  };
}

/** How wide a round bar about `c` fits inside a loop's points, a little under; 0 when `c` is outside the loop. */
function barIn(p: Pt[], c: Pt): number {
  const r = p.map((x) => sub(x, c)), next = (i: number) => r[(i + 1) % r.length]!;
  const n = r.reduce((a, x, i) => add(a, cross(x, next(i))), [0, 0, 0] as Pt);
  const turns = r.reduce((a, x, i) => a + Math.atan2(dot(unit(n), cross(x, next(i))), dot(x, next(i))), 0);
  return Math.abs(turns) > Math.PI ? 0.98 * Math.min(...r.map(len)) : 0;
}

/**
 * Where a solid carried along a line runs into itself: two places of the line nearest each other, closer than the round
 * bars that fit inside the solid there. `X`: the places to look at, in order. Neighbours along the line don't count, nor do
 * two flat ends side by side (a ring with a gap).
 */
function comesBack(X: number[], pos: (x: number) => Pt, bar: (x: number) => number): Pt | undefined {
  const P = X.map(pos), B = X.map(bar), N = X.length - 1, S = [0];
  for (let i = 1; i <= N; i++) S.push(S[i - 1]! + len(sub(P[i]!, P[i - 1]!)));
  const closed = len(sub(P[0]!, P[N]!)) < 1e-5, L = S[N]!;
  const d = (i: number, j: number) => { const a = P[i]!, b = P[j]!; return Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!); };
  let worst: { p: Pt; over: number } | undefined;
  for (let j = 0; j <= N; j++) for (let i = 1; i < N; i++) {
    const edge = j === 0 || j === N;
    if (!edge && i < j) continue;
    const most = edge ? B[i]! : B[i]! + B[j]!, step = S[i + 1]! - S[i - 1]! + (edge ? 0 : S[j + 1]! - S[j - 1]!);
    const x = d(i, j), gap = Math.abs(S[i]! - S[j]!), near = (Math.PI / 2) * (B[i]! + Math.max(B[i]!, B[j]!)) + step;
    if (!(most > 0) || x >= most + step || gap < near || (closed && L - gap < near)) continue;
    if (x > d(i - 1, j) || x > d(i + 1, j) || (!edge && (x > d(i, j - 1) || x > d(i, j + 1)))) continue;
    // Between the places looked at: each slid along in turn.
    let u = X[i]!, v = X[j]!, p = P[i]!, q = P[j]!;
    const slide = (a: number, z: number, to: Pt) => { for (let k = 0; k < 24; k++) { const m = a + (z - a) / 3, n = z - (z - a) / 3; if (len(sub(pos(m), to)) < len(sub(pos(n), to))) z = n; else a = m; } return (a + z) / 2; };
    for (let k = 0; k < 3; k++) {
      p = pos((u = slide(X[i - 1]!, X[i + 1]!, q)));
      if (!edge) q = pos((v = slide(X[j - 1]!, X[j + 1]!, p)));
    }
    const over = (edge ? bar(u) : bar(u) + bar(v)) - len(sub(p, q));
    if (over > (worst?.over ?? 0)) worst = { p: lerp(p, q, 0.5), over };
  }
  return worst?.p;
}

/**
 * Refuses a path a profile can't run along without its solid folding over or into itself (batch 43 rn2): a bend tighter
 * than the profile reaches into it, or a path that comes back through itself. OCCT's pipe makes such a solid and calls it
 * good, with the overlap counted twice. `thin`: the least size the profile takes along the way (1 as it is drawn); `bends`
 * false when the caller checks its own bends. A helix isn't checked.
 */
export function checkSweep(profile: Sketch, path: SweepPath, { thin = 1, bends = true }: { thin?: number; bends?: boolean } = {}): void {
  const { up } = toSpace(profile);
  const region = profileOf(profile).regions[0];
  if (!region || path.helix) return;
  const from = profileMiddle(profile), rail = railOf(path, from), L = rail.length;
  const seen = (l: Loop) => loopPieces(profile, l).pieces.flatMap((p) => [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875].map((t) => up(at3(p.p, t))));
  const outer = seen(region.outer);
  if (bends && !cornerOf(rail)) {
    const C = carried(path, from), f0 = C.at(0, C.breaks[0]!, C.breaks[1]!), local = outer.map((p) => { const d = sub(p, f0.p); return [dot(d, f0.x), dot(d, f0.y)] as const; });
    for (let b = 0; b < C.breaks.length - 1; b++) {
      const lo = C.breaks[b]!, hi = C.breaks[b + 1]!, M = 64, e = (hi - lo) * 1e-4;
      for (let i = 0; i <= M; i++) {
        const s = Math.min(hi - e, Math.max(lo + e, lo + ((hi - lo) * i) / M)), fr = C.at(s, lo, hi);
        const k = mul(sub(C.at(s + e, lo, hi).t, C.at(s - e, lo, hi).t), 1 / (2 * e)), bend = len(k);
        const reach = Math.max(...local.map(([x, y]) => dot(add(mul(fr.x, x), fr.y, y), k)));
        if (reach > 1 + 1e-4) throw new Error(`Sweep: the path bends too tightly for the profile at ${place(fr.p)}: the bend is R ${mm(1 / bend)} there and the profile reaches ${mm(reach / bend)} into it. Widen the bend or make the profile smaller there`);
      }
    }
  }
  const { p: p0, t: t0 } = rail.at(0), flat = (p: Pt) => sub(p, mul(t0, dot(sub(p, p0), t0)));
  const bar = thin * Math.min(barIn(outer.map(flat), p0), ...region.holes.flatMap(seen).map((p) => 0.98 * len(sub(flat(p), p0))));
  if (!(bar > 1e-4 * L)) return;
  const N = Math.min(1200, Math.max(64, Math.ceil((4 * L) / bar)));
  const hit = comesBack(Array.from({ length: N + 1 }, (_x, i) => (L * i) / N), (s) => rail.at(s).p, () => bar);
  if (hit) throw new Error(`Sweep: the path comes back through itself near ${place(hit)}, so the solid would run into itself there. Move the path apart by more than the profile is thick, or make it two sweeps`);
}

/**
 * A sweep's sides when it twists (`twist` degrees over the whole path), grows or shrinks (`scale`: its size at the end, 1 the
 * same), or follows a `guide`: at every place the profile is turned and sized about the path so the guide's crossing of
 * the plane square to the path there is where it was on the profile. The profile stays as it is drawn at the path's start.
 */
export function sweepSkin(profile: Sketch, path: SweepPath, o: SweepShape): Skin {
  const { f: pf, up } = toSpace(profile);
  const regions = profileOf(profile).regions;
  if (regions.length !== 1) throw new Error("Sweep: the profile must be one closed region");
  const from = profileMiddle(profile);
  const C = carried(path, from);
  const twist = ((o.twist ?? 0) * Math.PI) / 180, scale = o.scale ?? 1;
  if (!Number.isFinite(twist)) throw new Error("Sweep: the twist must be a number of degrees");
  if (!(scale >= 0.01 && scale <= 100)) throw new Error(`Sweep: its size at the end is a factor from 0.01 to 100 (1: the same); it's ${scale}`);
  if (o.guide && (twist || scale !== 1)) throw new Error("Sweep: a guide already says how the profile turns and grows along the path; leave the twist and the end size out");
  let thin = Math.min(1, scale);
  const L = C.length;
  const f0 = C.at(0, C.breaks[0]!, C.breaks[1]!);
  // Such a sweep has two flat ends: on a closed path they'd lie on each other, a crack of no width through the solid.
  const end = C.breaks.length - 1;
  if (len(sub(C.at(L, C.breaks[end - 1]!, C.breaks[end]!).p, f0.p)) < 1e-5) throw new Error("Sweep: the path closes on itself, and a sweep that twists, grows, follows a guide or runs through points in space has two ends, which would only touch there. Leave a gap in the path, or sweep a flat closed path plainly");
  const loops = [regions[0]!.outer, ...regions[0]!.holes].map((l) => loopPieces(profile, l));
  const breaks = [...C.breaks];
  // The guide's place as seen from the path: turned and sized against where it starts.
  let turnAt = (s: number, _fr: ReturnType<Carried["at"]>): [number, number] => { const k = 1 + ((scale - 1) * s) / L, a = (twist * s) / L; return [k * Math.cos(a), k * Math.sin(a)]; };
  if (o.guide) {
    const words = `the guide${o.guide.title ? ` (${o.guide.title})` : ""}`;
    let g = sketchRail(o.guide, words);
    const off = (r: Rail, x: number, fr: { p: Pt; t: Pt }) => dot(sub(r.at(x).p, fr.p), fr.t);
    const roots = (r: Rail, fr: { p: Pt; t: Pt }): number[] => {
      const N = 400, out: number[] = [];
      let a = off(r, 0, fr);
      if (Math.abs(a) < 1e-7) out.push(0);
      for (let i = 1; i <= N; i++) {
        const x = (r.length * i) / N, b = off(r, x, fr);
        if (Math.abs(b) < 1e-7) out.push(x);
        else if (a * b < 0 && Math.abs(a) >= 1e-7) { let lo = (r.length * (i - 1)) / N, hi = x; for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2; if (off(r, m, fr) * a > 0) lo = m; else hi = m; } out.push((lo + hi) / 2); }
        a = b;
      }
      return out;
    };
    const outer: Section = { title: "the profile", normal: pf.n, centre: from, pieces: loops[0]!.pieces.map((p) => ({ ...p, p: p.p.map(up) })), length: loops[0]!.length, corners: [] };
    const r0 = roots(g, f0).map((x) => ({ x, ...nearest(outer, g.at(x).p) })).sort((a, b) => a.off - b.off)[0];
    if (!r0) throw new Error(`Sweep: ${words} doesn't start beside the profile: draw it from the profile's outline to beside the path's end`);
    if (r0.off > GUIDE_TOL) throw new Error(`Sweep: ${words} starts ${mm(r0.off)} from the profile's outline, at ${place(g.at(r0.x).p)}: draw it from a point on the outline`);
    let x0 = r0.x;
    const fwd = dot(g.at(Math.min(g.length, x0 + 1e-4 * g.length)).p, f0.t) - dot(g.at(Math.max(0, x0 - 1e-4 * g.length)).p, f0.t);
    if (fwd < 0) { g = g.reversed(); x0 = g.length - x0; }
    // Marched along the path: where the guide crosses each place's plane.
    const N = 512, table: number[] = [x0];
    const solve = (fr: { p: Pt; t: Pt }, start: number, s: number): number => {
      let x = start;
      for (let k = 0; k < 40; k++) {
        const y = g.at(x), slope = dot(y.t, fr.t);
        if (slope < 0.02) throw new Error(`Sweep: ${words} turns away from the path near ${place(y.p)}: it must run along the path all the way`);
        const dx = dot(sub(y.p, fr.p), fr.t) / slope;
        x -= dx;
        if (Math.abs(dx) < 1e-13 * (1 + g.length)) break;
      }
      const past = Math.max(-x, x - g.length);
      if (past > GUIDE_TOL) throw new Error(`Sweep: ${words} ends at ${place(g.at(x < 0 ? 0 : g.length).p)}, beside the path's first ${mm(s)} of ${mm(L)}: draw it to beside the path's end`);
      return x;
    };
    const frame = (s: number) => { let i = 0; while (i < C.breaks.length - 2 && s > C.breaks[i + 1]!) i++; return C.at(s, C.breaks[i]!, C.breaks[i + 1]!); };
    for (let i = 1; i <= N; i++) { const s = (L * i) / N, fr = frame(s), last = table[i - 1]!; table.push(solve(fr, last + (i > 1 ? last - table[i - 2]! : L / N), s)); }
    const z0 = sub(g.at(x0).p, f0.p), c0: [number, number] = [dot(z0, f0.x), dot(z0, f0.y)], r2 = c0[0] ** 2 + c0[1] ** 2;
    if (r2 < 1e-12) throw new Error(`Sweep: ${words} starts on the path itself, so it can't say how big the profile is: draw it from a point of the outline away from the path`);
    const at = (s: number, fr: ReturnType<Carried["at"]>): [number, number] => {
      const i = Math.min(N - 1, Math.floor((s / L) * N)), k = (s / L) * N - i;
      const q = sub(g.at(solve(fr, table[i]! + k * (table[i + 1]! - table[i]!), s)).p, fr.p);
      const [a, b] = [dot(q, fr.x), dot(q, fr.y)];
      return [(a * c0[0] + b * c0[1]) / r2, (b * c0[0] - a * c0[1]) / r2];
    };
    turnAt = at;
    const size = table.map((_x, i) => { const s = (L * i) / N; return { s, h: Math.hypot(...at(s, frame(s))) }; }).reduce((a, b) => (b.h < a.h ? b : a));
    if (size.h < 0.01) throw new Error(`Sweep: ${words} meets the path at ${place(frame(size.s).p)}, where the profile would shrink to nothing: keep the guide to one side of the path`);
    thin = size.h;
    // Where the guide goes from one of its curves to the next.
    g.pieces.forEach((c, k) => {
      if (!k || c.id === g.pieces[k - 1]!.id || c.a <= x0 + 1e-9 || c.a >= table[N]! - 1e-9) return;
      const a = unit(d3(g.pieces[k - 1]!.p, 1)), b = unit(d3(c.p, 0));
      if (len(sub(a, b)) > 1e-4) throw new Error(`Sweep: ${words} has a corner at ${place(c.p[0]!)}: a guide must run smoothly (round it with a fillet)`);
      const i = table.findIndex((x) => x > c.a);
      let lo = (L * (i - 1)) / N, hi = (L * i) / N;
      const X = (s: number) => dot(sub(c.p[0]!, frame(s).p), frame(s).t);
      for (let t = 0; t < 60; t++) { const m = (lo + hi) / 2; if (X(m) > 0) lo = m; else hi = m; }
      const s = (lo + hi) / 2;
      if (!breaks.some((x) => Math.abs(x - s) < 1e-6 * L)) breaks.push(s);
    });
    breaks.sort((a, b) => a - b);
  }
  checkSweep(profile, path, { thin, bends: false });
  const patches: SkinPatch[] = [];
  let widest = 0;
  loops.forEach((l, k) => {
    // Each pole as the path's frame sees it at the start.
    const local = l.pieces.flatMap((p) => p.p.map((q) => { const d = sub(up(q), f0.p); return [dot(d, f0.x), dot(d, f0.y), dot(d, f0.t)] as const; }));
    for (const q of local) widest = Math.max(widest, Math.hypot(q[0], q[1]));
    const f = (s: number, lo: number, hi: number): number[] => {
      if (s === 0) return l.pieces.flatMap((p) => p.p.flatMap(up));
      const fr = C.at(s, lo, hi), [c, d] = turnAt(s, fr), h = Math.hypot(c, d);
      return local.flatMap(([a, b, z]) => add(add(add(fr.p, fr.x, c * a - d * b), fr.y, d * a + c * b), fr.t, h * z));
    };
    const rows = stations(f, breaks, "Sweep");
    // Every point of the outline must go forwards: where one goes back, the bend is tighter than the profile reaches into it.
    rows.v.forEach((s, i) => {
      let b = 0;
      while (b < C.breaks.length - 2 && s > C.breaks[b + 1]! - 1e-9) b++;
      const fr = C.at(s, C.breaks[b]!, C.breaks[b + 1]!), D = rows.D[i]!, P = rows.P[i]!;
      for (let j = 0; j < D.length; j += 12) for (const w of [[1, 0, 0, 0], [0.125, 0.375, 0.375, 0.125]]) {
        const d = [0, 1, 2].map((q) => w.reduce((a, x, m) => a + x * D[j + 3 * m + q]!, 0));
        if (dot(d, fr.t) > 1e-6) continue;
        const p = [0, 1, 2].map((q) => w.reduce((a, x, m) => a + x * P[j + 3 * m + q]!, 0)), e = 1e-4 * L;
        const u = C.at(Math.max(0, s - e), Math.max(0, s - e), Math.max(e, s)).t, z = C.at(Math.min(L, s + e), Math.min(s, L - e), Math.min(L, s + e)).t;
        const bend = Math.max(len(sub(fr.t, u)), len(sub(z, fr.t))) / e;
        throw new Error(`Sweep: the path bends too tightly for the profile at ${place(fr.p)}${bend > 1e-9 ? `: the bend is R ${mm(1 / bend)} there and the profile reaches ${mm(len(sub(p, fr.p)))} from the path` : ""}. Widen the bend or make the profile smaller there`);
      }
    });
    patches.push(...sides(rows, [...l.pieces.map((p) => p.a), l.length], l.pieces.map((p) => p.id), k));
  });
  // The far end's plane: the profile's own, carried there.
  const fe = C.at(L, C.breaks[C.breaks.length - 2]!, L), [c, d] = turnAt(L, fe), h = Math.hypot(c, d);
  const carry = (v: Pt, sized: boolean): Pt => { const [a, b, z] = [dot(v, f0.x), dot(v, f0.y), dot(v, f0.t)], k = sized ? 1 : 1 / h; return add(add(mul(fe.x, k * (c * a - d * b)), fe.y, k * (d * a + c * b)), fe.t, sized ? h * z : z); };
  return { patches, loops: loops.length, start: { origin: from, normal: pf.n }, end: { origin: add(fe.p, carry(sub(from, f0.p), true)) as Vec3, normal: unit(carry(pf.n, false)) as Vec3 } };
}
