/**
 * Closed shapes made of surfaces (batch 21 item F, Niulang D0179–D0181), shared by surfaces.test.ts (against the
 * formulas) and surfaces-freecad.test.ts (against FreeCAD 1.1.4).
 */
import { type BuildStep, parseSketch, type Sketch, type Vec3 } from "@niulang/core";

type P = [number, number];
export const xyAt = (z: number) => ({ origin: [0, 0, z] as Vec3, normal: [0, 0, 1] as Vec3, xDir: [1, 0, 0] as Vec3 });
/** The plane y = 0 with u = x, v = z (normal −y). */
const xz = { origin: [0, 0, 0] as Vec3, normal: [0, -1, 0] as Vec3, xDir: [1, 0, 0] as Vec3 };
export const rect = (id: string, [x0, y0]: P, [x1, y1]: P, z = 0): Sketch => parseSketch({ id, title: id, plane: xyAt(z), elements: [
  { id: "a", type: "line", from: [x0, y0], to: [x1, y0] }, { id: "b", type: "line", from: [x1, y0], to: [x1, y1] },
  { id: "c", type: "line", from: [x1, y1], to: [x0, y1] }, { id: "d", type: "line", from: [x0, y1], to: [x0, y0] }] });
export const circle = (id: string, c: P, r: number, z = 0): Sketch => parseSketch({ id, title: id, plane: xyAt(z), elements: [{ id: "o", type: "circle", center: c, radius: r }] });
export const lineAt = (id: string, a: P, b: P, z: number): Sketch => parseSketch({ id, title: id, plane: xyAt(z), elements: [{ id: "l", type: "line", from: a, to: b }] });
/** A line in the XZ plane, (x, z) to (x, z). */
export const xzLine = (id: string, a: P, b: P): Sketch => parseSketch({ id, title: id, plane: xz, elements: [{ id: "l", type: "line", from: a, to: b }] });

/** A can: a line turned into the cylinder's side, both ends filled from its open edges, knitted. π·10²·30. */
export const CAN: BuildStep[] = [
  { id: "side", op: "surface-revolve", sketch: xzLine("gen", [10, 0], [10, 30]), axis: { origin: [0, 0, 0], dir: [0, 0, 1] }, angle: 360 },
  { id: "bottom", op: "fill", edges: [{ surface: "side", near: [0, 0, 0] }] },
  { id: "top", op: "fill", edges: [{ surface: "side", near: [0, 0, 30] }] },
  { id: "can", op: "knit", surfaces: ["side", "bottom", "top"] },
];
/** A box: a rectangle extruded as four walls, the bottom filled from their open edges, the top from a sketch. 20·10·15. */
export const BOX: BuildStep[] = [
  { id: "walls", op: "surface-extrude", sketch: rect("r", [0, 0], [20, 10]), length: 15 },
  { id: "floor", op: "fill", edges: [{ surface: "walls", near: [10, 5, 0] }] },
  { id: "lid", op: "fill", edges: [{ sketch: rect("lid", [0, 0], [20, 10], 15) }] },
  { id: "box", op: "knit", surfaces: ["walls", "floor", "lid"] },
];
/**
 * A cylinder cut slanted: a circle extruded 40 mm as a surface, a ruled plane z = 20 + x/2 across it, each trimmed by
 * the other (the tube below the plane, the plane inside the tube), the bottom filled, knitted: π·10²·20 (the plane's
 * height at the axis).
 */
export const SLANT: BuildStep[] = [
  { id: "tube", op: "surface-extrude", sketch: circle("c", [0, 0], 10), length: 40 },
  { id: "plane", op: "ruled", curves: [{ sketch: lineAt("l1", [-20, -20], [-20, 20], 10) }, { sketch: lineAt("l2", [20, -20], [20, 20], 30) }] },
  { id: "t1", op: "trim", surface: "tube", by: "plane", at: [10, 0, 5] },
  { id: "t2", op: "trim", surface: "plane", by: "tube", at: [0, 0, 20] },
  { id: "floor", op: "fill", edges: [{ surface: "tube", near: [10, 0, 0] }] },
  { id: "slant", op: "knit", surfaces: ["tube", "plane", "floor"] },
];

