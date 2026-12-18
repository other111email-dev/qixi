/**
 * Sheet metal test parts (batch 21 item G, Niulang D0184–D0186), shared by sheet-metal.test.ts and the FreeCAD oracle
 * (sheet-metal-freecad.test.ts): sketches, a base flange and an edge flange as build steps with their sheet models.
 */
import { type BuildStep, baseFlange, edgeFlange, parseSketch, type SheetModel, type Sketch, type Vec3 } from "@niulang/core";

export type P = [number, number];
const xy = { origin: [0, 0, 0] as Vec3, normal: [0, 0, 1] as Vec3, xDir: [1, 0, 0] as Vec3 };
export const rect = (id: string, [x0, y0]: P, [x1, y1]: P): Sketch => parseSketch({ id, title: id, plane: xy, elements: [
  { id: "a", type: "line", from: [x0, y0], to: [x1, y0] }, { id: "b", type: "line", from: [x1, y0], to: [x1, y1] },
  { id: "c", type: "line", from: [x1, y1], to: [x0, y1] }, { id: "d", type: "line", from: [x0, y1], to: [x0, y0] }] });
export const polyline = (id: string, pts: P[]): Sketch => parseSketch({ id, title: id, plane: xy, elements: pts.slice(1).map((p, i) => ({ id: `l${i + 1}`, type: "line", from: pts[i]!, to: p })) });

export const base = (id: string, sk: Sketch, o: Partial<{ thickness: number; radius: number; kFactor: number; length: number; flip: boolean; kFactorTable: { standard: "ansi" | "din"; rows: [number, number][] } }> = {}) => {
  const f = { id, thickness: 2, radius: 2, kFactor: 0.4, length: 100, midplane: false, reversed: false, flip: false, ...o };
  const b = baseFlange(f, sk);
  const step: BuildStep = "pad" in b.step ? { id, op: "pad", sketch: b.step.pad.sketch, length: b.step.pad.length, reversed: b.step.pad.reversed } : { id, op: "sheet", pieces: b.step.pieces };
  return { model: b.model, step };
};
export const flange = (m: SheetModel, id: string, o: Partial<Parameters<typeof edgeFlange>[1]> & { edge: string; length: number }) => {
  const r = edgeFlange(m, { id, lengthSpec: "outer", angle: 90, up: true, gap1: 0, gap2: 0, relief: "rect", ...o });
  return { model: r.model, step: { id, op: "sheet", pieces: r.pieces } as BuildStep };
};
