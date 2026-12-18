/**
 * Batch 22 item K's shapes (Niulang D0203–D0205): boundary surfaces, fills tangent to their neighbours, trims by a
 * solid. Shared by boundary.test.ts (against formulas) and boundary-freecad.test.ts (against FreeCAD 1.1.4).
 */
import { type BuildStep, parseSketch, type Sketch, type Vec3 } from "@niulang/core";
import { rect } from "./test-surfaces.ts";

type P = [number, number];
type Plane = { origin: Vec3; normal: Vec3; xDir: Vec3 };
/** The vertical plane y = c, u = x, v = z. */
export const atY = (c: number): Plane => ({ origin: [0, c, 0], normal: [0, -1, 0], xDir: [1, 0, 0] });
/** The vertical plane x = c, u = y, v = z. */
export const atX = (c: number): Plane => ({ origin: [c, 0, 0], normal: [1, 0, 0], xDir: [0, 1, 0] });

/** An arc through three points of its plane (u, v), from the first to the last through the middle one. */
export function arc3(id: string, plane: Plane, a: P, m: P, b: P): Sketch {
  const [ax, ay] = a, [bx, by] = m, [cx, cy] = b;
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d;
  const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d;
  const ccw = (bx - ax) * (cy - by) - (by - ay) * (cx - bx) > 0;
  return parseSketch({ id, title: id, plane, elements: [{ id: "a", type: "arc", from: a, to: b, center: [ux, uy], ccw }] });
}
/** Lines through points in order (open), in a plane. */
export function chain(id: string, plane: Plane, pts: P[]): Sketch {
  return parseSketch({ id, title: id, plane, elements: pts.slice(1).map((p, i) => ({ id: `l${i + 1}`, type: "line", from: pts[i]!, to: p })) });
}
const xy = (z: number): Plane => ({ origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] });

/**
 * A saddle-ish patch on four arcs in the box's four vertical faces (0..20 × 0..10): bottom y = 0 bulging up 3, right
 * x = 20 down 2, top y = 10 up 4, left x = 0 down 3; each in the direction FreeCAD's Part.Arc of the same points runs.
 */
export const SADDLE_ARCS = {
  bottom: arc3("sb", atY(0), [0, 0], [10, 3], [20, 0]),
  right: arc3("sr", atX(20), [0, 0], [5, -2], [10, 0]),
  top: arc3("st", atY(10), [20, 0], [10, 4], [0, 0]),
  left: arc3("sl", atX(0), [10, 0], [5, -3], [0, 0]),
};
export const SADDLE_FREECAD = `arcs = [Part.Arc(V(0,0,0), V(10,0,3), V(20,0,0)), Part.Arc(V(20,0,0), V(20,5,-2), V(20,10,0)), Part.Arc(V(20,10,0), V(10,10,4), V(0,10,0)), Part.Arc(V(0,10,0), V(0,5,-3), V(0,0,0))]`;
export const saddle = (style: "coons" | "stretched" | "curved"): BuildStep[] => [
  { id: "s", op: "boundary", style, curves: [{ sketch: SADDLE_ARCS.bottom }, { sketch: SADDLE_ARCS.right }, { sketch: SADDLE_ARCS.top }, { sketch: SADDLE_ARCS.left }] },
];

/**
 * An arched box, 20 × 10, walls 10 high, the front and back walls arched 5 more over their 20 mm (an arc of radius
 * 12.5): front and back filled from sketches, sides and floor from rectangles, the roof a boundary surface on the two
 * arcs and the sides' top lines. Volume 20·10·10 + 10 · (the arch's segment, 12.5² acos 0.6 − 7.5 · 10).
 */
const archWall = (id: string, y: number) => parseSketch({ id, title: id, plane: atY(y), elements: [
  { id: "a", type: "line", from: [0, 0], to: [20, 0] }, { id: "b", type: "line", from: [20, 0], to: [20, 10] },
  { id: "c", type: "arc", from: [20, 10], to: [0, 10], center: [10, 2.5], ccw: true }, { id: "d", type: "line", from: [0, 10], to: [0, 0] }] });
const sideWall = (id: string, x: number) => parseSketch({ id, title: id, plane: atX(x), elements: [
  { id: "a", type: "line", from: [0, 0], to: [10, 0] }, { id: "b", type: "line", from: [10, 0], to: [10, 10] },
  { id: "c", type: "line", from: [10, 10], to: [0, 10] }, { id: "d", type: "line", from: [0, 10], to: [0, 0] }] });
export const ARCH_VOLUME = 2000 + 10 * (12.5 ** 2 * Math.acos(0.6) - 7.5 * 10);
export const archedBox = (style: "coons" | "stretched" | "curved"): BuildStep[] => [
  { id: "front", op: "fill", edges: [{ sketch: archWall("fw", 0) }] },
  { id: "back", op: "fill", edges: [{ sketch: archWall("bw", 10) }] },
  { id: "left", op: "fill", edges: [{ sketch: sideWall("lw", 0) }] },
  { id: "right", op: "fill", edges: [{ sketch: sideWall("rw", 20) }] },
  { id: "floor", op: "fill", edges: [{ sketch: rect("fl", [0, 0], [20, 10]) }] },
  {
    id: "roof", op: "boundary", style, curves: [
      { sketch: arc3("ra", atY(0), [0, 10], [10, 15], [20, 10]) },
      { sketch: chain("rr", atX(20), [[0, 10], [10, 10]]) },
      { sketch: arc3("rb", atY(10), [20, 10], [10, 15], [0, 10]) },
      { sketch: chain("rl", atX(0), [[10, 10], [0, 10]]) },
    ],
  },
  // The roof's edges are B-splines close to the arcs (Convert_Polynomial), not the circles: sewn at 1 µm.
  { id: "box", op: "knit", surfaces: ["front", "back", "left", "right", "floor", "roof"], tolerance: 1e-3 },
];

/** Flat boundaries: a 20 × 10 rectangle of four lines, a triangle, and three sides of the rectangle (the fourth straight). */
export const FLAT = {
  rectangle: chain("q", xy(0), [[0, 0], [20, 0], [20, 10], [0, 10], [0, 0]]),
  triangle: chain("t", xy(0), [[0, 0], [20, 0], [0, 10], [0, 0]]),
  three: chain("u", xy(0), [[0, 10], [0, 0], [20, 0], [20, 10]]),
};

/**
 * A dome: an arc of radius 10 from the equator up to 60° turned about z as a surface, its bottom filled flat, its top
 * opening (a circle of radius 5 at z = 10 sin 60°) filled with `continuity` to the dome. Tangent (G1), the fill is close
 * to the sphere's cap, so the volume close to a hemisphere's (2/3 π 10³); touching only (C0) it is the flat disc and the
 * volume a sphere segment's, π (r² h − h³ / 3).
 */
export const DOME_H = 10 * Math.sin(Math.PI / 3);
export const DOME_C0_VOLUME = Math.PI * (100 * DOME_H - DOME_H ** 3 / 3);
export const HEMISPHERE = (2 / 3) * Math.PI * 1000;
export const dome = (continuity: "C0" | "G1" | "G2"): BuildStep[] => [
  { id: "side", op: "surface-revolve", sketch: parseSketch({ id: "g", title: "g", plane: atY(0), elements: [{ id: "a", type: "arc", from: [10, 0], to: [5, DOME_H], center: [0, 0], ccw: true }] }), axis: { origin: [0, 0, 0], dir: [0, 0, 1] }, angle: 360 },
  { id: "top", op: "fill", edges: [{ surface: "side", near: [0, 0, DOME_H], continuity }] },
  { id: "bottom", op: "fill", edges: [{ surface: "side", near: [0, 0, 0] }] },
  { id: "dome", op: "knit", surfaces: ["side", "top", "bottom"], tolerance: 1e-3 },
];

/**
 * The same dome in two halves (two 180° revolves knitted into one sheet), so its top opening is two edges, each on its
 * own face: FreeCAD's Surface Filling takes that (it builds only with more than one boundary edge).
 */
const ARC = () => parseSketch({ id: "g", title: "g", plane: atY(0), elements: [{ id: "a", type: "arc", from: [10, 0], to: [5, DOME_H], center: [0, 0], ccw: true }] });
export const dome2 = (continuity: "C0" | "G1" | "G2"): BuildStep[] => [
  { id: "h1", op: "surface-revolve", sketch: ARC(), axis: { origin: [0, 0, 0], dir: [0, 0, 1] }, angle: 180 },
  { id: "h2", op: "surface-revolve", sketch: ARC(), axis: { origin: [0, 0, 0], dir: [0, 0, -1] }, angle: 180 },
  { id: "shell", op: "knit", surfaces: ["h1", "h2"], solid: false },
  { id: "top", op: "fill", edges: [{ surface: "shell", near: [0, 0, DOME_H], continuity }] },
  { id: "bottom", op: "fill", edges: [{ surface: "shell", near: [0, 0, 0] }] },
  { id: "dome", op: "knit", surfaces: ["shell", "top", "bottom"], tolerance: 1e-3 },
];

/** A 20 × 20 × 10 block and a sheet across it at z = 5 (40 × 40), trimmed by the block's solid. */
export const sliced = (pick: { keep?: "inside" | "outside"; at?: Vec3; remove?: boolean }): BuildStep[] => [
  { id: "block", op: "pad", sketch: rect("b", [0, 0], [20, 20]), length: 10 },
  { id: "sheet", op: "fill", edges: [{ sketch: rect("s", [-10, -10], [30, 30], 5) }] },
  { id: "cut", op: "trim", surface: "sheet", solid: "self", ...pick },
];
/** A tube of radius 12 about the block's middle (z −5 to 15), trimmed by the block: four arcs in its corners stay. */
export const TUBE_IN_BLOCK: BuildStep[] = [
  { id: "block", op: "pad", sketch: rect("b", [0, 0], [20, 20]), length: 10 },
  { id: "tube", op: "surface-extrude", sketch: parseSketch({ id: "c", title: "c", plane: xy(-5), elements: [{ id: "o", type: "circle", center: [10, 10], radius: 12 }] }), length: 20 },
  { id: "cut", op: "trim", surface: "tube", solid: "self", keep: "inside" },
];
/** The tube's area inside the block: radius 12 × the angle inside the square (4 × (asin(10/12) − acos(10/12))) × 10 high. */
export const TUBE_IN_BLOCK_AREA = 12 * 4 * (Math.asin(10 / 12) - Math.acos(10 / 12)) * 10;
