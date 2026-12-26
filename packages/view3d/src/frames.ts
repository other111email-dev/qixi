/**
 * Coordinate frames (Niulang D0008 `Transform`: rotate by a unit quaternion [x, y, z, w], then translate, mm).
 * Portable: used by the viewer and by the dev stub server.
 */
import type { Transform, Vec3 } from "@niulang/core";

export function rotate(q: Transform["rotate"], v: Vec3): Vec3 {
  const [x, y, z, w] = q;
  // v' = v + 2w(q×v) + 2 q×(q×v)
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}

export const applyPoint = (t: Transform, p: Vec3): Vec3 => {
  const r = rotate(t.rotate, p);
  return [r[0] + t.translate[0], r[1] + t.translate[1], r[2] + t.translate[2]];
};
export const applyDir = (t: Transform, d: Vec3): Vec3 => rotate(t.rotate, d);

/**
 * A board hole's place in the board item's own frame: board mm are y down (KiCad), the item's 3D frame is
 * y up with the board's bottom face at z = 0, its (0, 0) at the board's (0, 0): what
 * `kicad-cli pcb export step --user-origin 0x0mm` writes. (Assumption shared with S1 in the batch notes;
 * the one place to change if the board STEP is placed differently.)
 */
export const boardToItem = (at: [number, number], z = 0): Vec3 => [at[0], -at[1], z];

export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
export const unit = (a: Vec3): Vec3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Distance between two lines (point + direction), or between their points if parallel: how far a hole's axis is from a standoff's. */
export function axisOffset(p1: Vec3, d1: Vec3, p2: Vec3, d2: Vec3): number {
  const n = cross(d1, d2);
  if (len(n) < 1e-6) {
    const u = unit(d1), w = sub(p2, p1);
    return len(sub(w, u.map((c) => c * dot(w, u)) as Vec3));
  }
  return Math.abs(dot(sub(p2, p1), unit(n)));
}
