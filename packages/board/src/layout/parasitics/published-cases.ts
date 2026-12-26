/**
 * Published values the two solvers are checked against (D0535): each with where its number comes from. Used by the test
 * that runs the programs (packages/server, skipped without them) and by the report's table.
 *
 * Sources read 2026-12-24:
 * - Rosa 1908: E. B. Rosa, "The self and mutual inductances of linear conductors", Bulletin of the Bureau of Standards
 *   4 (2), 1908 (public domain; archive.org/details/selfmu430134419088080unse). Its lengths are in cm and 1 cm of
 *   inductance is 1 nH.
 * - Hammerstad & Jensen 1980: "Accurate models for microstrip computer-aided design", IEEE MTT-S 1980, the formulas as
 *   given at f4inx.github.io/posts/microstrip-formulas-comparison.html and, for coupled lines, in Steer, Microwave and
 *   RF Design II, section 5.6 (eng.libretexts.org; "better than 1 %"). Coupled lines are used at w/h = 1 only, where
 *   the terms with ln(w/h) are zero. The correction for a track's thickness: qucs.sourceforge.net/tech/node75.html.
 * - Read 1997 and Hwang & Mascagni 2004, the unit cube, as listed in arXiv:2505.13148, table 1.
 * - Norgren & Jonsson 2009, arXiv:0909.3674, table 2, two circular plates (Love's integral equation).
 */
import type { Polys } from "../poly.ts";
import { type CapLayer, type CapMesh, meshLayers } from "./capacitance.ts";
import type { BarProblem, BarResult, CapResult, P3, Panel } from "./solver-io.ts";

export const MU0 = 4e-7 * Math.PI;
export const C0 = 299792458;
export const EPS0 = 1 / (MU0 * C0 * C0);

// ------------------------------------------------------------------------------- the formulas used below

/** Impedance of a thin track over a plane in air, w/h = u (Hammerstad & Jensen 1980). */
export function microstripAir(u: number): number {
  const f = 6 + (2 * Math.PI - 6) * Math.exp(-((30.666 / u) ** 0.7528));
  return ((MU0 * C0) / (2 * Math.PI)) * Math.log(f / u + Math.sqrt(1 + (2 / u) ** 2));
}
const hjA = (u: number) => 1 + Math.log((u ** 4 + (u / 52) ** 2) / (u ** 4 + 0.432)) / 49 + Math.log(1 + (u / 18.1) ** 3) / 18.7;
const hjB = (er: number) => 0.564 * ((er - 0.9) / (er + 3)) ** 0.053;
/** The effective dielectric constant of a thin track over a plane (Hammerstad & Jensen 1980). */
export const microstripEr = (u: number, er: number) => (er + 1) / 2 + ((er - 1) / 2) * (1 + 10 / u) ** (-hjA(u) * hjB(er));

/** Capacitance per metre of a track of thickness t (t/h given) over a plane: the width corrected as Hammerstad & Jensen do. */
export function microstripThick(u: number, t: number, er: number): number {
  const d1 = (t / Math.PI) * Math.log(1 + (4 * Math.E) / (t / Math.tanh(Math.sqrt(6.517 * u)) ** 2));
  const dr = (d1 * (1 + 1 / Math.cosh(Math.sqrt(er - 1)))) / 2;
  const zr = microstripAir(u + dr), z1 = microstripAir(u + d1);
  // Z = Z01(ur) / √εe(ur) and εeff = εe(ur) (Z01(u1) / Z01(ur))²; C = √εeff / (Z c).
  const ee = microstripEr(u + dr, er), z = zr / Math.sqrt(ee), eff = ee * (z1 / zr) ** 2;
  return Math.sqrt(eff) / (z * C0);
}

/**
 * Inductance per metre of a track over a plane (both of conductivity sigma) at a frequency: Hammerstad & Jensen's
 * impedance in air over the speed of light, each face moved in by half the skin depth (Wheeler 1942, "Formulas for the
 * skin effect": the current runs as if that far inside). The plane fasterhenry is given is a perfect mirror, so only the track's faces move.
 */
export function microstripInductance(w: number, h: number, t: number, hz: number, sigma: number): number {
  const d = 1 / Math.sqrt(Math.PI * hz * MU0 * sigma), u = (w - d) / (h + d / 2), k = (t - d) / (h + d / 2);
  return microstripAir(u + (k / Math.PI) * Math.log(1 + (4 * Math.E) / (k / Math.tanh(Math.sqrt(6.517 * u)) ** 2))) / C0;
}

/** Two equal thin tracks over a plane at w/h = 1, gap/h = g: capacitance per metre of one to the plane, and between them. */
export function coupledAtOne(g: number, er: number): { ground: number; between: number } {
  const z = microstripAir(1), eta = MU0 * C0;
  const psi = 1 + g / 1.45 + g ** 2.09 / 3.95;
  // φ(u) = 0.8645 u^0.172, and α u^m + (1 − α) u^−m = 1 at u = 1.
  const phiE = 0.8645 / psi;
  const theta = 1.729 + 1.175 * Math.log(1 + 0.627 / (g + 0.327 * g ** 2.17));
  const phiO = phiE - theta / psi;
  const mu = g * Math.exp(-g) + (20 + g * g) / (10 + g * g);
  const erE = (er + 1) / 2 + ((er - 1) / 2) * (1 + 10 / mu) ** (-hjA(mu) * hjB(er));
  const r = 1 + 0.15 * (1 - Math.exp(1 - (er - 1) ** 2 / 8.2) / (1 + g ** -6));
  const fo1 = 1 - Math.exp(-0.179 * g ** 0.15 - (0.328 * g ** r) / Math.log(Math.E + (g / 7) ** 2.8));
  const erO = (er + 1) / 2 + ((er - 1) / 2) * fo1 * 11 ** (-hjA(1) * hjB(er));
  const even = z / (1 - (z * phiE) / eta), odd = z / (1 - (z * phiO) / eta);
  const cE = erE / (even * C0), cO = erO / (odd * C0);
  return { ground: cE, between: (cO - cE) / 2 };
}

// -------------------------------------------------------------------------------------- building problems

const quad = (a: P3, b: P3, c: P3, d: P3): Panel => ({ points: [a, b, c, d] });
/** A flat rectangle at height z. */
export const sheet = (x0: number, y0: number, x1: number, y1: number, z: number): Panel => quad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]);
/** Corners turn the same way seen from outside on every side: FasterCap meshes a solid's facing sides by it. */
const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Panel[] => [
  quad([x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]), sheet(x0, y0, x1, y1, z1),
  quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]), quad([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]),
  quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]), quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]),
];
/** A solid's own flat sides cut n × n. */
const cut = (panels: Panel[], n: number): Panel[] => panels.flatMap(({ points: [a, b, c, d] }) => {
  const at = (u: number, v: number): P3 => [0, 1, 2].map((k) => (a![k]! * (1 - u) + b![k]! * u) * (1 - v) + (d![k]! * (1 - u) + c![k]! * u) * v) as unknown as P3;
  // Finer at the edges, where the charge is.
  const g = (i: number) => (1 - Math.cos((Math.PI * i) / n)) / 2;
  return Array.from({ length: n * n }, (_, q) => { const i = q % n, j = (q - i) / n; return quad(at(g(i), g(j)), at(g(i + 1), g(j)), at(g(i + 1), g(j + 1)), at(g(i), g(j + 1))); });
});
const alone = (panels: { name: string; panels: Panel[] }[], scale: number): CapMesh => ({ problem: { conductors: panels.map((c) => ({ name: c.name, surfaces: [{ er: 1, panels: c.panels }] })) }, scale, panels: 0, finest: 0 });
const disc = (radius: number, z: number, n: number): Panel[] => {
  // As large as the circle in area, so its size doesn't add an error of its own; rings narrower towards the edge.
  const r = radius * Math.sqrt((2 * Math.PI) / n / Math.sin((2 * Math.PI) / n));
  const rings = [0, 0.15, 0.3, 0.45, 0.6, 0.72, 0.82, 0.89, 0.94, 0.97, 0.99, 1];
  const at = (i: number, k: number): P3 => [r * rings[k]! * Math.cos((2 * Math.PI * i) / n), r * rings[k]! * Math.sin((2 * Math.PI * i) / n), z];
  return rings.slice(1).flatMap((_, k) => Array.from({ length: n }, (_, i): Panel => (k ? quad(at(i, k), at(i, k + 1), at(i + 1, k + 1), at(i + 1, k)) : { points: [at(0, 0), at(i, 1), at(i + 1, 1)] })));
};
const bar = (l: number, w: number, h: number, nw = 1, nh = 1): BarProblem => ({ nodes: [[0, 0, 0], [l, 0, 0]], segments: [{ a: 0, b: 1, w, h, nw, nh }], sigma: 5.8e7, ports: [{ plus: 0, minus: 1 }] });

/** Tracks as thick as real copper over a plane, along x, on a dielectric of `er`: cut into panels as a board's are. Lengths in metres. */
export function tracksOverPlane(l: number, h: number, t: number, gaps: number[], er: number, u = 1, finest = 1 / 8): CapMesh {
  const nm = (v: number) => Math.round(v * 1e9), w = nm(h * u), H = nm(h), rect = (x0: number, y0: number, x1: number, y1: number): Polys => [[{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]];
  let y = 0;
  const at = [[0, w] as const, ...gaps.map((g) => { y += w + nm(g * h); return [y, y + w] as const; })];
  const wide = 8 * H;
  const layers: CapLayer[] = [
    { top: H + nm(t), bottom: H, over: 1, under: er, faces: "both", copper: new Map(at.map(([a, b], i): [number, Polys] => [i, rect(0, a, nm(l), b)])) },
    { top: 0, bottom: -nm(t), over: er, under: er, faces: "top", copper: new Map([[at.length, rect(-wide, -wide, nm(l) + wide, y + w + wide)]]) },
  ];
  return meshLayers(layers, { finest: w * finest, reach: 5 * H, height: H, names: [...at.map((_, i) => `track ${i + 1}`), "plane"], exact: true })!; // as a net that gets a per cent
}

/**
 * A track of width w at height h over a perfect plane: the track and its mirror image. With the current coming back in
 * the image, the loop's inductance is the track's own less what the image adds: L11 − L12.
 */
export function trackAndImage(l: number, w: number, t: number, h: number, nw: number, nh: number): BarProblem {
  return {
    nodes: [[0, 0, h], [l, 0, h], [0, 0, -h], [l, 0, -h]],
    segments: [{ a: 0, b: 1, w, h: t, nw, nh, ratio: 1.6 }, { a: 2, b: 3, w, h: t, nw, nh, ratio: 1.6 }],
    sigma: 5.8e7, ports: [{ plus: 0, minus: 1 }, { plus: 2, minus: 3 }],
  };
}

function roundWire(l: number, radius: number, across: number): BarProblem {
  const step = (2 * radius) / across;
  const cells: [number, number][] = [];
  for (let i = 0; i < across; i++) for (let j = 0; j < across; j++) {
    const y = (i + 0.5) * step - radius, z = (j + 0.5) * step - radius;
    if (Math.hypot(y, z) <= radius) cells.push([y, z]);
  }
  const size = Math.sqrt((Math.PI * radius * radius) / cells.length); // the same area of copper as the circle
  return {
    nodes: cells.flatMap(([y, z]): P3[] => [[0, y, z], [l, y, z]]),
    segments: cells.map((_, i) => ({ a: 2 * i, b: 2 * i + 1, w: size, h: size })),
    sigma: 5.8e7,
    ports: cells.map((_, i) => ({ plus: 2 * i, minus: 2 * i + 1 })),
  };
}

// ---------------------------------------------------------------------------------------------- the cases

interface CaseBase { id: string; what: string; source: string; expected: number; unit: "nH" | "nH/m" | "pF" | "pF/m" | "mΩ"; /** Largest error allowed by the test. */ within: number }
export interface BarCase extends CaseBase { solver: "fasterhenry"; hz: number; problems: BarProblem[]; value: (r: BarResult[]) => number }
export interface CapCase extends CaseBase { solver: "FasterCap"; problems: CapMesh[]; value: (r: CapResult[]) => number }

const nH = (r: BarResult) => r.l![0]![0]! * 1e9;
const loop = (r: BarResult) => (r.l![0]![0]! - r.l![0]![1]!) * 1e9;
/** At low frequency the current spreads evenly over the bars, so the bundle's inductance is the mean of all pairs. */
const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
const H1 = 2e-4; // 0.2 mm, about a 4-layer board's outer dielectric
/** Two lengths and their difference, so the ends don't count: metres. */
const LONG = [20 * H1, 40 * H1] as const;
const perMetre = (a: number, b: number) => (b - a) / (LONG[1] - LONG[0]);

export const PUBLISHED_BARS: BarCase[] = [
  { solver: "fasterhenry", id: "round-wire", what: "Round wire, 100 mm long, 1 mm across, low frequency", source: "Rosa 1908, eq. 10: 2l(ln(2l/ρ) − 3/4)", expected: 20 * (Math.log(400) - 0.75), unit: "nH", within: 0.01, hz: 1, problems: [roundWire(0.1, 5e-4, 14)], value: (r) => mean(r[0]!.l!.flat()) * 1e9 },
  { solver: "fasterhenry", id: "square-bar", what: "Bar 10 m long, 1 × 1 cm", source: "Rosa 1908, worked example after eq. 21: 14.816 µH", expected: 14816, unit: "nH", within: 0.01, hz: 1, problems: [bar(10, 0.01, 0.01, 4, 4)], value: (r) => nH(r[0]!) },
  { solver: "fasterhenry", id: "flat-bar", what: "Flat bar 10 m long, 1 × 4 mm", source: "Rosa 1908, worked example: 17.588 µH", expected: 17588, unit: "nH", within: 0.01, hz: 1, problems: [bar(10, 4e-3, 1e-3, 6, 2)], value: (r) => nH(r[0]!) },
  {
    solver: "fasterhenry", id: "two-bars", what: "Between two parallel 1 cm square bars, 10 m long, 2 cm apart", source: "Rosa 1908, worked example: 11.815 µH", expected: 11815, unit: "nH", within: 0.01, hz: 1,
    problems: [{ nodes: [[0, 0, 0], [10, 0, 0], [0, 0.02, 0], [10, 0.02, 0]], segments: [{ a: 0, b: 1, w: 0.01, h: 0.01, nw: 3, nh: 3 }, { a: 2, b: 3, w: 0.01, h: 0.01, nw: 3, nh: 3 }], sigma: 5.8e7, ports: [{ plus: 0, minus: 1 }, { plus: 2, minus: 3 }] }],
    value: (r) => r[0]!.l![0]![1]! * 1e9,
  },
  {
    solver: "fasterhenry", id: "track-over-plane", what: "Thin track over a plane, as wide as it is high (0.2 mm), per metre", source: "Hammerstad & Jensen 1980: Z in air / speed of light", expected: (microstripAir(1) / C0) * 1e9, unit: "nH/m", within: 0.02, hz: 1e10,
    problems: LONG.map((l) => trackAndImage(l, H1, H1 / 200, H1, 24, 1)), value: (r) => perMetre(loop(r[0]!), loop(r[1]!)),
  },
];

const F4 = 4.4;
const T1 = 3.5e-5; // 1 oz
/** Two shorter lengths for the panels, whose number grows with them. */
const PANEL_LONG = [10 * H1, 20 * H1] as const;
const perMetreP = (a: number, b: number) => (b - a) / (PANEL_LONG[1] - PANEL_LONG[0]);
const PAIR = tracksExactly(F4, [[0, 1], [2, 3]], T1 / H1);
const PAIR_MESH = PANEL_LONG.map((l) => tracksOverPlane(l, H1, T1, [1], F4));
export const PUBLISHED_PANELS: CapCase[] = [
  { solver: "FasterCap", id: "cube", what: "A cube of 1 m, alone", source: "Read 1997, Hwang & Mascagni 2004: 0.66068 × 4πε₀a", expected: 0.66068 * 4 * Math.PI * EPS0 * 1e12, unit: "pF", within: 0.02, problems: [alone([{ name: "cube", panels: cut(box(0, 0, 0, 1, 1, 1), 10) }], 1)], value: (r) => r[0]!.c[0]![0]! * 1e12 },
  { solver: "FasterCap", id: "round-plates", what: "Two round plates, 1 m in radius, 10 mm apart", source: "Norgren & Jonsson 2009, table 2: 80.4345 × 4ε₀a", expected: 80.4345 * 4 * EPS0 * 1e12, unit: "pF", within: 0.02, problems: [alone([{ name: "top", panels: disc(1, 0.01, 48) }, { name: "bottom", panels: disc(1, 0, 48) }], 10)], value: (r) => (-r[0]!.c[0]![1]! + (r[0]!.c[0]![0]! + r[0]!.c[0]![1]!) / 2) * 1e12 },
  { solver: "FasterCap", id: "track-over-plane", what: "Track of 35 µm copper over a plane on εr 4.4, as wide as it is high (0.2 mm), per metre", source: "Hammerstad & Jensen 1980, with their correction for thickness", expected: microstripThick(1, T1 / H1, F4) * 1e12, unit: "pF/m", within: 0.05, problems: PANEL_LONG.map((l) => tracksOverPlane(l, H1, T1, [], F4)), value: (r) => perMetreP(r[0]!.c[0]![0]!, r[1]!.c[0]![0]!) * 1e12 },
  { solver: "FasterCap", id: "two-tracks-between", what: "Between two such tracks 0.2 mm apart, per metre", source: "our own exact calculation (tracksExactly); no published table has them this thick", expected: -PAIR[0]![1]! * 1e12, unit: "pF/m", within: 0.05, problems: PAIR_MESH, value: (r) => perMetreP(-r[0]!.c[0]![1]!, -r[1]!.c[0]![1]!) * 1e12 },
  { solver: "FasterCap", id: "two-tracks-ground", what: "One of the two to the plane, per metre", source: "our own exact calculation (tracksExactly)", expected: (PAIR[0]![0]! + PAIR[0]![1]!) * 1e12, unit: "pF/m", within: 0.05, problems: PAIR_MESH, value: (r) => perMetreP(r[0]!.c[0]![0]! + r[0]!.c[0]![1]!, r[1]!.c[0]![0]! + r[1]!.c[0]![1]!) * 1e12 },
];

// ------------------------------------------------------------------- an exact two-dimensional calculation of our own

/** ∫ ln(v² + c²) dv from a to b. */
function lnSquares(a: number, b: number, c: number): number {
  const f = (v: number) => (c === 0 ? (v === 0 ? 0 : v * Math.log(v * v) - 2 * v) : v * Math.log(v * v + c * c) - 2 * v + 2 * c * Math.atan(v / c));
  return f(b) - f(a);
}
/**
 * Long tracks with a thickness on a grounded dielectric, in farads per metre, with none of FasterCap's approximations:
 * charge on all four sides of each, the slab as its series of images,
 *   G = 1/(4π ε₀) [−ln(x²+Δ²) − K ln(x²+s²) + (1−K²) Σ K^(m−1) ln(x²+(s+2mh)²)],  K = (1−εr)/(1+εr), s: the two heights over the slab added,
 * the logarithms integrated exactly, pieces narrow at the corners. All lengths over the slab's height. No published table
 * has two tracks this thick; it is ours, and agrees with Hammerstad & Jensen's single track within 0.3 % (a test holds it to that).
 */
export function tracksExactly(er: number, at: readonly (readonly [number, number])[], t: number, n = 40): number[][] {
  const seg: { k: number; flat: boolean; p: number; q: number; o: number }[] = [], cut = (a: number, b: number, m: number, j: number) => a + ((b - a) * (1 - Math.cos((Math.PI * j) / m))) / 2, side = n >> 1;
  at.forEach(([a, b], k) => {
    for (let i = 0; i < n; i++) for (const o of [0, t]) seg.push({ k, flat: true, p: cut(a, b, n, i), q: cut(a, b, n, i + 1), o });
    for (let i = 0; i < side; i++) for (const o of [a, b]) seg.push({ k, flat: false, p: cut(0, t, side, i), q: cut(0, t, side, i + 1), o });
  });
  const K = (1 - er) / (1 + er);
  const A = seg.map((g) => {
    const mid = (g.p + g.q) / 2, x = g.flat ? mid : g.o, y = g.flat ? g.o : mid;
    return seg.map((e) => {
      const image = (d: number) => (e.flat ? lnSquares(e.p - x, e.q - x, y + e.o + d) : lnSquares(e.p + y + d, e.q + y + d, e.o - x));
      let sum = -(e.flat ? lnSquares(e.p - x, e.q - x, y - e.o) : lnSquares(e.p - y, e.q - y, e.o - x)) - (K ? K * image(0) : 0);
      for (let m = 1, k = 1; m < 300 && Math.abs(k) > 1e-13; m++, k *= K) sum += (1 - K * K) * k * image(2 * m);
      return sum / (4 * Math.PI * EPS0) / (e.q - e.p);
    });
  });
  const B = seg.map((e) => at.map((_, j) => Number(j === e.k)));
  for (let i = 0; i < A.length; i++) {
    let p = i;
    for (let r = i + 1; r < A.length; r++) if (Math.abs(A[r]![i]!) > Math.abs(A[p]![i]!)) p = r;
    [A[i], A[p]] = [A[p]!, A[i]!];
    [B[i], B[p]] = [B[p]!, B[i]!];
    for (let r = 0; r < A.length; r++) {
      const f = r === i ? 0 : A[r]![i]! / A[i]![i]!;
      if (!f) continue;
      for (let c = i; c < A.length; c++) A[r]![c]! -= f * A[i]![c]!;
      for (let c = 0; c < at.length; c++) B[r]![c]! -= f * B[i]![c]!;
    }
  }
  const out = at.map(() => at.map(() => 0));
  seg.forEach((e, i) => at.forEach((_, c) => (out[e.k]![c]! += B[i]![c]! / A[i]![i]!)));
  return out;
}
