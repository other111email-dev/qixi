/**
 * The arithmetic of a part's natural frequencies (Niulang 0261), on the strength simulation's mesh and holds
 * (strength-fem.ts, 0251): the CalculiX deck, reading the frequencies and shapes back, and telling the motions of the
 * whole body from the part's own. Portable (Zhinü D0019). Units as there: mm, N, MPa, tonne/mm³, s.
 *
 * What CalculiX works out: K φ = ω² M φ, the lowest ω first, without damping and without the loads (its manual,
 * *FREQUENCY: "used to determine eigenfrequencies and the corresponding eigenmodes"; ARPACK inside).
 */
import type { Vec3 } from "./format.ts";
import { deckNumber, frdBlock, holdLines, type Holds, meshLines, nodeAt, type TetMesh } from "./strength-fem.ts";

export interface ModesDeckInput {
  mesh: TetMesh;
  /** Points that can't move; none: the part is free in space. */
  holds: Holds;
  /** MPa. */
  youngs: number;
  poisson: number;
  /** tonne/mm³. */
  density: number;
  /** How many frequencies, those of the whole body moving (0 Hz) included. */
  count: number;
}
/** Asked for beside those shown, so that two motions of the same frequency at the end of the list aren't cut apart unseen. */
export const SPARE_MODES = 2;

/** CalculiX's manual: *FREQUENCY (its second line: how many), *DENSITY; *NODE FILE U writes each shape. Only our numbers go in. */
export function writeModesDeck(o: ModesDeckInput): string {
  return [
    ...meshLines(o.mesh), ...(o.holds.size ? holdLines(o.holds) : []),
    "*MATERIAL, NAME=M", "*ELASTIC", `${deckNumber(o.youngs)},${deckNumber(o.poisson)}`, "*DENSITY", deckNumber(o.density),
    "*SOLID SECTION, ELSET=EALL, MATERIAL=M", "*STEP", "*FREQUENCY", String(o.count), "*NODE FILE", "U", "*END STEP", "",
  ].join("\n");
}

/** ω² of each motion, (rad/s)², lowest first: the .dat file's "EIGENVALUE OUTPUT" table (seen from CalculiX 2.23). */
export function parseModes(dat: string): number[] {
  const h = dat.indexOf("E I G E N V A L U E   O U T P U T");
  if (h < 0) throw new Error("CalculiX gave no frequencies");
  const out: number[] = [];
  for (const l of dat.slice(dat.indexOf("\n", h) + 1).split("\n")) {
    const v = l.trim().split(/\s+/);
    if (/^\d+$/.test(v[0]!) && v.length >= 4) {
      // Fortran leaves the E out of an exponent of three digits.
      const x = Number(v[1]!.replace(/(\d)([+-]\d{3})$/, "$1E$2"));
      if (Number(v[0]) !== out.length + 1 || !Number.isFinite(x)) throw new Error("CalculiX's list of frequencies can't be read");
      out.push(x);
    } else if (out.length && l.trim()) break;
  }
  if (!out.length) throw new Error("CalculiX found no frequencies");
  return out;
}
/** Cycles per second of an ω². */
export const hzOf = (w2: number) => Math.sqrt(Math.max(0, w2)) / (2 * Math.PI);

/** The shapes, three numbers per point each, in the frequencies' order: the .frd file's DISP blocks, one per frequency. */
export function parseShapes(frd: string, n: number, count: number): Float64Array[] {
  const out: Float64Array[] = [];
  for (let h = frd.indexOf(" -4  DISP"); h >= 0; h = frd.indexOf(" -4  DISP", h + 1)) out.push(frdBlock(frd, h, n, 3));
  if (out.length !== count) throw new Error(`CalculiX gave ${out.length} shapes for ${count} frequencies`);
  return out;
}

/**
 * How much of a motion is not the whole body moving: what is left of it, as a share, after the shift and turn that fit
 * it best (least squares: u = t + w × x). 0: the body moves as one, without changing shape.
 */
export function ownShare(m: TetMesh, u: Float64Array): number {
  const n = m.nodes.length / 3;
  let c: Vec3 = [0, 0, 0], r = 0;
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) c[k]! += m.nodes[3 * i + k]! / n;
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) r = Math.max(r, Math.abs(m.nodes[3 * i + k]! - c[k]!));
  // One row per direction of each point: what t and w (times r) do there.
  const rows = (i: number): number[][] => {
    const [x, y, z] = [0, 1, 2].map((k) => (m.nodes[3 * i + k]! - c[k]!) / r) as [number, number, number];
    return [[1, 0, 0, 0, z, -y], [0, 1, 0, -z, 0, x], [0, 0, 1, y, -x, 0]];
  };
  const a = Array.from({ length: 6 }, () => new Array<number>(7).fill(0));
  let all = 0;
  for (let i = 0; i < n; i++) rows(i).forEach((q, k) => {
    const v = u[3 * i + k]!;
    all += v * v;
    for (let p = 0; p < 6; p++) if (q[p]) { for (let s = 0; s < 6; s++) a[p]![s]! += q[p]! * q[s]!; a[p]![6]! += q[p]! * v; }
  });
  if (!(all > 0)) return 0;
  for (let p = 0; p < 6; p++) { // Gauss, largest pivot first; a solid's own points never leave it singular
    let b = p;
    for (let q = p + 1; q < 6; q++) if (Math.abs(a[q]![p]!) > Math.abs(a[b]![p]!)) b = q;
    [a[p], a[b]] = [a[b]!, a[p]!];
    for (let q = 0; q < 6; q++) if (q !== p) { const f = a[q]![p]! / a[p]![p]!; for (let s = p; s < 7; s++) a[q]![s]! -= f * a[p]![s]!; }
  }
  const t = a.map((row, p) => row[6]! / row[p]!);
  let left = 0;
  for (let i = 0; i < n; i++) rows(i).forEach((q, k) => { left += (u[3 * i + k]! - q.reduce((s, x, p) => s + x * t[p]!, 0)) ** 2; });
  return Math.sqrt(left / all);
}

/**
 * Which of the motions are the part's own (it changes shape), given that it can move as a whole in `whole` ways: those
 * come lowest, at 0 Hz but for rounding. Each is checked to be one, and the next not, by its shape and its frequency:
 * leaving out one too many or too few would name every frequency after it wrongly.
 */
export function splitModes(m: TetMesh, values: readonly number[], shapes: readonly Float64Array[], whole: number): { own: number[] } {
  const own = values.map((_, i) => i).slice(whole);
  if (whole) {
    const top = whole ? Math.max(...values.slice(0, whole).map(Math.abs)) : 0;
    const bad = shapes.slice(0, whole).some((u) => ownShare(m, u) > 1e-2) || !own.length || !(values[own[0]!]! > 1e4 * top) || ownShare(m, shapes[own[0]!]!) < 1e-3;
    if (bad) throw new Error("the motions of the whole body can't be told from the part's own in CalculiX's answer");
  }
  if (own.some((i) => !(values[i]! > 0))) throw new Error("CalculiX gave a frequency that isn't one: the mesh is broken, or the part isn't held");
  return { own };
}

/** A shape on the surface's points: its largest movement 1 and along a positive direction; where that is; the one direction nearly all of it goes, if any. */
export function shapeOf(m: TetMesh, u: Float64Array, order: readonly number[]): { move: number[]; at: Vec3; along?: "X" | "Y" | "Z" } {
  let b = order[0]!, most = -1;
  const sum = [0, 0, 0];
  for (const i of order) {
    const d = Math.hypot(u[3 * i]!, u[3 * i + 1]!, u[3 * i + 2]!);
    if (d > most) { most = d; b = i; }
    for (let k = 0; k < 3; k++) sum[k]! += u[3 * i + k]! ** 2;
  }
  if (!(most > 0)) throw new Error("CalculiX gave a shape without any movement");
  const lead = [0, 1, 2].reduce((x, k) => (Math.abs(u[3 * b + k]!) > Math.abs(u[3 * b + x]!) ? k : x), 0);
  const f = Math.sign(u[3 * b + lead]!) / most;
  const along = ([0, 1, 2] as const).find((k) => sum[k]! > 0.9 * (sum[0]! + sum[1]! + sum[2]!));
  return { move: order.flatMap((i) => [0, 1, 2].map((k) => Number((f * u[3 * i + k]!).toFixed(4)) + 0)), at: nodeAt(m, b), ...(along !== undefined ? { along: "XYZ"[along] as "X" } : {}) };
}
