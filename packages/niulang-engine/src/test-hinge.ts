/**
 * The clash check's test hinge (Niulang D0090–D0092, batch 16 item 3): built in tests only, never in a
 * person's workspace. Blade A: a 40 × 10 × 2 plate with a Ø4 pivot hole at (5, 5) and a 5 × 10 × 2 stop
 * block on its far end (x 35–40, z 2–4). Blade B: the same plate with the same hole, lying on A's top face
 * (z 2–4) and turning about the pivot axis (z through (5, 5)). A Ø4 pin, z 0–4, through both holes.
 *
 *  - B lies face to face on A at every angle: touching, never a clash.
 *  - Closed (0°), B sits in the stop block's layer: they overlap by 5 × 10 × 2 = 100 mm³.
 *  - Opening, B clears the block once the block's corner (35, 10) leaves B: 5 cos θ − 30 sin θ = −5, θ = 2·atan(1/6) ≈ 18.92°.
 *  - The pin sits in both holes, same diameter: touching.
 */
import type { BuildStep, Transform, Vec3 } from "@niulang/core";
import { parseSketch, rectangleSketch } from "@niulang/core";

export const PIVOT: Vec3 = [5, 5, 0];
const top = (z: number) => ({ origin: [0, 0, z] as Vec3, normal: [0, 0, 1] as Vec3, xDir: [1, 0, 0] as Vec3 });

export const HINGE = {
  bladeA: (): BuildStep[] => [
    { id: "a-plate", op: "pad", sketch: rectangleSketch({ id: "a-plate", width: 40, height: 10, holes: [{ center: [5, 5], diameter: 4 }] }), length: 2 },
    { id: "a-stop", op: "pad", sketch: rectangleSketch({ id: "a-stop", width: 5, height: 10, at: [35, 0], plane: top(2) }), length: 2 },
  ],
  bladeB: (): BuildStep[] => [{ id: "b-plate", op: "pad", sketch: rectangleSketch({ id: "b-plate", width: 40, height: 10, holes: [{ center: [5, 5], diameter: 4 }] }), length: 2 }],
  pin: (): BuildStep[] => [{
    id: "pin", op: "pad", length: 4,
    sketch: parseSketch({ id: "pin", title: "Pin", elements: [{ id: "c", type: "circle", center: [5, 5], radius: 2 }] }),
  }],
  /** First contact closing, by hand (degrees). */
  contactDeg: (2 * Math.atan(1 / 6) * 180) / Math.PI,
  /** Overlap closed, mm³. */
  closedVolume: 100,
};

/** Blade B at `deg` open: on A's top face (z + 2), turned about the pivot. */
export function bladeB(deg: number): Transform {
  const h = (deg * Math.PI) / 360, c = Math.cos(2 * h), s = Math.sin(2 * h);
  return { rotate: [0, 0, Math.sin(h), Math.cos(h)], translate: [PIVOT[0] - (c * PIVOT[0] - s * PIVOT[1]), PIVOT[1] - (s * PIVOT[0] + c * PIVOT[1]), 2] };
}
