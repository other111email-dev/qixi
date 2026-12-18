/**
 * Sketches the tests, the FreeCAD oracle and the e2e spec share (Niulang D0037). Portable.
 */
import { editSketch, newSketch, type SketchOp } from "./sketch-edit.ts";
import type { Sketch } from "./sketch.ts";

/**
 * The bracket of the modelling mockup: an L profile (60 wide, 40 tall, 8 thick foot, 10 thick upright)
 * with its corner on the origin and a 6.6 mm hole in the foot, drawn roughly and then fully constrained:
 * 6 coincident corners, 3 horizontal, 3 vertical, the corner on the origin, 4 lengths, the hole's
 * diameter and position. 0 degrees of freedom.
 */
export const BRACKET_OPS: SketchOp[] = [
  // drawn a little off, as a hand would; the constraints pull it square
  { op: "add", infer: false, element: { id: "foot", type: "line", from: [0.3, -0.2], to: [59, 0.4] } },
  { op: "add", infer: false, element: { id: "toe", type: "line", from: [59, 0.4], to: [59.5, 8.5] } },
  { op: "add", infer: false, element: { id: "step", type: "line", from: [59.5, 8.5], to: [10.5, 7.6] } },
  { op: "add", infer: false, element: { id: "inner", type: "line", from: [10.5, 7.6], to: [9.6, 41] } },
  { op: "add", infer: false, element: { id: "cap", type: "line", from: [9.6, 41], to: [-0.4, 40.2] } },
  { op: "add", infer: false, element: { id: "back", type: "line", from: [-0.4, 40.2], to: [0.3, -0.2] } },
  { op: "add", infer: false, element: { id: "hole", type: "circle", center: [49, 4.5], radius: 3 } },
  ...(["foot.end toe.start", "toe.end step.start", "step.end inner.start", "inner.end cap.start", "cap.end back.start", "back.end foot.start"].map((p) => ({ op: "constrain" as const, constraint: { type: "coincident" as const, refs: p.split(" ") } }))),
  { op: "constrain", constraint: { type: "horizontal", refs: ["foot"] } },
  { op: "constrain", constraint: { type: "horizontal", refs: ["step"] } },
  { op: "constrain", constraint: { type: "horizontal", refs: ["cap"] } },
  { op: "constrain", constraint: { type: "vertical", refs: ["toe"] } },
  { op: "constrain", constraint: { type: "vertical", refs: ["inner"] } },
  { op: "constrain", constraint: { type: "vertical", refs: ["back"] } },
  { op: "constrain", constraint: { type: "coincident", refs: ["foot.start", "origin"] } },
  { op: "constrain", constraint: { id: "width", name: "Width", type: "distance", refs: ["foot"], value: 60 } },
  { op: "constrain", constraint: { id: "height", name: "Height", type: "distance", refs: ["back"], value: 40 } },
  { op: "constrain", constraint: { id: "foot-t", name: "Foot thickness", type: "distance", refs: ["toe"], value: 8 } },
  { op: "constrain", constraint: { id: "upright-t", name: "Upright thickness", type: "distance", refs: ["cap"], value: 10 } },
  { op: "constrain", constraint: { id: "hole-d", name: "Hole", type: "diameter", refs: ["hole"], value: 6.6 } },
  { op: "constrain", constraint: { id: "hole-x", name: "Hole from the end", type: "distanceX", refs: ["hole.center", "foot.end"], value: 10 } },
  { op: "constrain", constraint: { id: "hole-y", name: "Hole centred", type: "distanceY", refs: ["origin", "hole.center"], value: 4 } },
];

export function bracketSketch(id = "bracket"): Sketch {
  return editSketch(newSketch({ id, title: "Bracket profile", support: { kind: "datum", plane: "XY" } }), BRACKET_OPS).sketch;
}
