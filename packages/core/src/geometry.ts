import type { Point, Rotation } from "./model.ts";

/**
 * Symbol orientation transform, matching KiCad's TRANSFORM: maps library
 * coordinates (y up) to sheet offsets (y down).
 *   sheet = at + (x1*px + y1*py, x2*px + y2*py)
 */
export interface Transform {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

const IDENTITY: Transform = { x1: 1, y1: 0, x2: 0, y2: -1 };
const ROT_CCW: Transform = { x1: 0, y1: 1, x2: -1, y2: 0 };
const ROT_CW: Transform = { x1: 0, y1: -1, x2: 1, y2: 0 };
const MIRROR_X: Transform = { x1: 1, y1: 0, x2: 0, y2: -1 };
const MIRROR_Y: Transform = { x1: -1, y1: 0, x2: 0, y2: 1 };

/** Apply `t` on top of `m`, composed the same way KiCad's SCH_SYMBOL::SetOrientation does. */
function compose(m: Transform, t: Transform): Transform {
  return {
    x1: m.x1 * t.x1 + m.x2 * t.y1,
    y1: m.y1 * t.x1 + m.y2 * t.y1,
    x2: m.x1 * t.x2 + m.x2 * t.y2,
    y2: m.y1 * t.x2 + m.y2 * t.y2,
  };
}

export function symbolTransform(rotation: Rotation, mirror: "x" | "y" | null): Transform {
  let m = IDENTITY;
  if (rotation === 90) m = compose(m, ROT_CCW);
  else if (rotation === 180) m = compose(compose(m, ROT_CCW), ROT_CCW);
  else if (rotation === 270) m = compose(m, ROT_CW);
  if (mirror === "x") m = compose(m, MIRROR_X);
  else if (mirror === "y") m = compose(m, MIRROR_Y);
  return m;
}

/**
 * Angle + mirror for a transform, the way KiCad 9.0.8 SCH_SYMBOL::GetOrientation
 * finds it: try these in order and take the first that matches. Mirror X at
 * 180° isn't in KiCad's list; it comes out as mirror Y at 0° (the same matrix).
 */
const ORIENTATIONS: [Rotation, "x" | "y" | null][] = [
  [0, null], [90, null], [180, null], [270, null],
  [0, "x"], [90, "x"], [270, "x"],
  [0, "y"], [90, "y"], [180, "y"], [270, "y"],
];
const same = (a: Transform, b: Transform) => a.x1 === b.x1 && a.y1 === b.y1 && a.x2 === b.x2 && a.y2 === b.y2;

export function orientationOf(t: Transform): { rotation: Rotation; mirror: "x" | "y" | null } {
  for (const [rotation, mirror] of ORIENTATIONS) if (same(symbolTransform(rotation, mirror), t)) return { rotation, mirror };
  throw new Error("Invalid symbol orientation matrix");
}

/**
 * Editing operations on a placed symbol, as KiCad's hotkeys do them
 * (sch_actions.cpp: R = rotateCCW, X = mirrorH → SYM_MIRROR_Y, Y = mirrorV →
 * SYM_MIRROR_X; sch_edit_tool.cpp Rotate/Mirror; sch_symbol.cpp SetOrientation).
 * A single symbol turns about its own anchor, so its position doesn't change.
 */
export type OrientOp = "rotateCCW" | "rotateCW" | "mirrorX" | "mirrorY";
const OPS: Record<OrientOp, Transform> = { rotateCCW: ROT_CCW, rotateCW: ROT_CW, mirrorX: MIRROR_X, mirrorY: MIRROR_Y };

export function reorient(rotation: Rotation, mirror: "x" | "y" | null, op: OrientOp): { rotation: Rotation; mirror: "x" | "y" | null } {
  return orientationOf(compose(symbolTransform(rotation, mirror), OPS[op]));
}

/**
 * A label's direction (degrees: 0 right, 90 up, 180 left, 270 down, the way
 * it runs from its anchor) after R / X / Y. Ported from KiCad 9.0.8
 * sch_label.cpp SPIN_STYLE::RotateCCW (RIGHT→UP→LEFT→BOTTOM), MirrorY
 * (LEFT↔RIGHT, X key) and MirrorX (UP↔BOTTOM, Y key).
 */
export function turnLabel(angle: number, op: OrientOp): 0 | 90 | 180 | 270 {
  const a = (((Math.round(angle / 90) * 90) % 360) + 360) % 360 as 0 | 90 | 180 | 270;
  switch (op) {
    case "rotateCCW": return ((a + 90) % 360) as 0 | 90 | 180 | 270;
    case "rotateCW": return ((a + 270) % 360) as 0 | 90 | 180 | 270;
    case "mirrorY": return a === 0 ? 180 : a === 180 ? 0 : a;
    case "mirrorX": return a === 90 ? 270 : a === 270 ? 90 : a;
  }
}

export function applyTransform(at: Point, t: Transform, p: Point): Point {
  return { x: at.x + t.x1 * p.x + t.y1 * p.y, y: at.y + t.x2 * p.x + t.y2 * p.y };
}

/** KiCad schematic files use 1e-4 mm resolution; snap to an integer grid for exact comparisons. */
export const GRID = 10_000;
export const snap = (v: number): number => Math.round(v * GRID);
export const pointKey = (p: Point): string => `${snap(p.x)},${snap(p.y)}`;

/** True if `p` lies on segment a–b (inclusive of endpoints), using the snapped grid. */
export function onSegment(p: Point, a: Point, b: Point): boolean {
  const px = snap(p.x), py = snap(p.y);
  const ax = snap(a.x), ay = snap(a.y);
  const bx = snap(b.x), by = snap(b.y);
  if (px < Math.min(ax, bx) || px > Math.max(ax, bx)) return false;
  if (py < Math.min(ay, by) || py > Math.max(ay, by)) return false;
  // Cross product: zero when collinear (exact on the integer grid).
  return (bx - ax) * (py - ay) - (by - ay) * (px - ax) === 0;
}
