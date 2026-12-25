/**
 * The arithmetic of a part's steady heat (Niulang 0261), on the strength simulation's mesh (strength-fem.ts, 0251): the
 * CalculiX deck, reading the temperatures back, and how much heat leaves where. Portable (Zhinü D0019).
 *
 * **Units**: mm, W, K. A conductivity in W/(m·K) is a thousandth of that in W/(mm·K); a cooling coefficient in
 * W/(m²·K) a millionth in W/(mm²·K). Temperatures go in and come back as differences from `zero`, so that the result
 * file's six digits are spent on the differences and not on the 20 °C they all share.
 *
 * What CalculiX works out: ∇·(k∇T) + q = 0, the state after waiting for ever (its manual, *HEAT TRANSFER, STEADY STATE).
 */
import { cross, sub } from "./geom.ts";
import type { Vec3 } from "./format.ts";
import { deckNumber, frdBlock, meshLines, nodeAt, type TetMesh, surfacePoints } from "./strength-fem.ts";

export const conductivityMm = (wPerMK: number) => wPerMK * 1e-3;
export const coolingMm = (wPerM2K: number) => wPerM2K * 1e-6;

export interface HeatDeckInput {
  mesh: TetMesh;
  /** W/(mm·K). */
  conductivity: number;
  /** W on each point. */
  watts: Float64Array;
  /** Points at a temperature (above `zero`), one group per entry of the setup. */
  fixed: { points: readonly number[]; at: number }[];
  /** Cooled triangles of the surface: W/(mm²·K), and the air's temperature (above `zero`). */
  air: { tris: readonly number[]; h: number; at: number }[];
}

/**
 * The face of an element a surface triangle is, as CalculiX numbers them (its manual, *FILM, "for tetrahedral
 * elements": 1: 1-2-3, 2: 1-4-2, 3: 2-4-3, 4: 3-4-1), by the triangle's three corners.
 */
export function elementFaces(m: TetMesh, tris: readonly number[]): { element: number; face: 1 | 2 | 3 | 4 }[] {
  const n = m.nodes.length / 3, key = (a: number, b: number, c: number) => { const [x, y, z] = [a, b, c].sort((p, q) => p - q) as [number, number, number]; return `${x * n + y},${z}`; };
  const want = new Map(tris.map((t, i) => [key(m.tris[6 * t]!, m.tris[6 * t + 1]!, m.tris[6 * t + 2]!), i]));
  const out: { element: number; face: 1 | 2 | 3 | 4 }[] = new Array(tris.length);
  let found = 0;
  for (let t = 0; t < m.tets.length / 10; t++) {
    const [a, b, c, d] = [0, 1, 2, 3].map((k) => m.tets[10 * t + k]!) as [number, number, number, number];
    for (const [face, x, y, z] of [[1, a, b, c], [2, a, d, b], [3, b, d, c], [4, c, d, a]] as const) {
      const i = want.get(key(x, y, z));
      if (i !== undefined && !out[i]) { out[i] = { element: t, face }; found++; }
    }
  }
  if (found !== tris.length) throw new Error("a surface triangle of the mesh belongs to no element");
  return out;
}

/** Watts spread evenly over triangles, as watts on their points (the element's own shape functions, as `spreadForce`). */
export function spreadWatts(m: TetMesh, tris: readonly number[], watts: number, into: Float64Array): void {
  const all = surfacePoints(m, tris), area = all.reduce((s, p) => s + p.area, 0);
  if (!(area > 0)) throw new Error("the heated face has no area on the mesh");
  for (const p of all) for (let k = 0; k < 6; k++) into[m.tris[6 * p.tri + k]!]! += (watts * p.area * p.n[k]!) / area;
}
/** Watts spread evenly through the body: each straight-sided element's share, 1/5 on each middle and −1/20 on each corner. */
export function spreadWattsInside(m: TetMesh, watts: number, into: Float64Array): void {
  const volumes: number[] = [];
  for (let t = 0; t < m.tets.length; t += 10) {
    const p = nodeAt(m, m.tets[t]!), [a, b, c] = [1, 2, 3].map((k) => sub(nodeAt(m, m.tets[t + k]!), p)) as [Vec3, Vec3, Vec3], x = cross(b, c);
    volumes.push((a[0] * x[0] + a[1] * x[1] + a[2] * x[2]) / 6);
  }
  const all = volumes.reduce((s, v) => s + v, 0);
  volumes.forEach((v, t) => { for (let k = 0; k < 10; k++) into[m.tets[10 * t + k]!]! += ((watts * v) / all) * (k < 4 ? -1 / 20 : 1 / 5); });
}

/** CalculiX's manual: *CONDUCTIVITY, *HEAT TRANSFER, STEADY STATE, *BOUNDARY and *CFLUX on direction 11 (the temperature), *FILM, *NODE PRINT RFL. Only our numbers go in. */
export function writeHeatDeck(o: HeatDeckInput): string {
  const out = meshLines(o.mesh);
  o.fixed.forEach((f, i) => { out.push(`*NSET, NSET=HELD${i + 1}`); for (const p of f.points) out.push(`${p + 1},`); });
  // A steady answer doesn't depend on where it starts.
  out.push("*MATERIAL, NAME=M", "*CONDUCTIVITY", deckNumber(o.conductivity), "*SOLID SECTION, ELSET=EALL, MATERIAL=M", "*INITIAL CONDITIONS, TYPE=TEMPERATURE", "NALL,0.", "*STEP", "*HEAT TRANSFER, STEADY STATE", "1.,1.");
  o.fixed.forEach((f, i) => out.push("*BOUNDARY", `HELD${i + 1},11,11,${deckNumber(f.at)}`));
  const q: string[] = [];
  o.watts.forEach((w, i) => { if (w !== 0) q.push(`${i + 1},11,${deckNumber(w)}`); });
  if (q.length) out.push("*CFLUX", ...q);
  for (const a of o.air) out.push("*FILM", ...elementFaces(o.mesh, a.tris).map((f) => `${f.element + 1},F${f.face},${deckNumber(a.at)},${deckNumber(a.h)}`));
  out.push("*NODE FILE", "NT");
  o.fixed.forEach((_, i) => out.push(`*NODE PRINT, NSET=HELD${i + 1}, TOTALS=ONLY`, "RFL"));
  out.push("*END STEP", "");
  return out.join("\n");
}

/** The temperature at each point, above `zero`: the .frd file's last NDTEMP block. */
export function parseTemperatures(frd: string, n: number): Float64Array {
  const h = frd.lastIndexOf(" -4  NDTEMP");
  if (h < 0) throw new Error("CalculiX gave no temperatures");
  return frdBlock(frd, h, n, 1);
}

/** W leaving through cooled triangles: ∫ h (T − air), with the temperatures CalculiX gave; `into` gets each point's share.
 * Added up at three places a triangle: with those the heat in and out balance on any mesh, so CalculiX takes the same (FITTED:
 * with seven, a mesh too coarse for the temperature's fall at a held face was 4 % off, all in the points of that face). */
export function wattsToAir(m: TetMesh, tris: readonly number[], h: number, air: number, t: ArrayLike<number>, into?: Float64Array): number {
  let all = 0;
  for (const p of surfacePoints(m, tris, 3)) {
    const w = p.area * h * (p.n.reduce((s, x, k) => s + x * t[m.tris[6 * p.tri + k]!]!, 0) - air);
    all += w;
    if (into) p.n.forEach((x, k) => { into[m.tris[6 * p.tri + k]!]! += x * w; });
  }
  return all;
}

/**
 * W going in through each group of points kept at a temperature, from the .dat file. CalculiX's RFL on such a point is
 * what conducts away from it into the part: heat put on that same point, or taken from it by the air, isn't in it (tried
 * with 2.23: a bar heated all through and a fin both balance only so), so `watts` and `toAir` there are added back.
 */
export function wattsHeld(dat: string, fixed: HeatDeckInput["fixed"], watts: ArrayLike<number>, toAir: ArrayLike<number>): number[] {
  return fixed.map((f, i) => {
    const h = dat.search(new RegExp(`total heat generation for set HELD${i + 1}\\s`));
    const x = h < 0 ? NaN : Number(dat.slice(dat.indexOf("\n", h) + 1).split("\n").find((l) => l.trim())?.trim());
    if (!Number.isFinite(x)) throw new Error("CalculiX didn't say how much heat the faces at a fixed temperature take");
    return f.points.reduce((s, p) => s - watts[p]! + toAir[p]!, x);
  });
}
