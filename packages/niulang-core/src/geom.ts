/**
 * Small vector and transform helpers for Phase 0's checks (portable, Zhinü
 * D0019). Millimetres, right-handed, z up. Transforms are format.ts's:
 * a unit quaternion [x, y, z, w] applied first, then a translation.
 */
import type { Transform, Vec3 } from "./format.ts";

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
export const dist = (a: Vec3, b: Vec3): number => len(sub(a, b));
export function norm(a: Vec3): Vec3 {
  const l = len(a);
  return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
}

/** Rotate a vector by a unit quaternion [x, y, z, w]. */
export function rotate(q: readonly [number, number, number, number], v: Vec3): Vec3 {
  const [x, y, z, w] = q;
  const u: Vec3 = [x, y, z];
  const t = scale(cross(u, v), 2);
  return add(add(v, scale(t, w)), cross(u, t));
}

export const IDENTITY: Transform = { translate: [0, 0, 0], rotate: [0, 0, 0, 1] };

/** A point from an item's coordinates into the assembly's. */
export const applyPoint = (t: Transform, p: Vec3): Vec3 => add(rotate(t.rotate, p), t.translate);
/** A direction (no translation). */
export const applyDir = (t: Transform, d: Vec3): Vec3 => rotate(t.rotate, d);

/** `outer` after `inner` (a part's transform in a sub-assembly, then the sub-assembly's in its parent). */
export function compose(outer: Transform, inner: Transform): Transform {
  const [ax, ay, az, aw] = outer.rotate, [bx, by, bz, bw] = inner.rotate;
  return {
    translate: applyPoint(outer, inner.translate),
    rotate: [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz],
  };
}
/** The transform that undoes `t`. */
export function inverse(t: Transform): Transform {
  const q: Transform["rotate"] = [-t.rotate[0], -t.rotate[1], -t.rotate[2], t.rotate[3]];
  return { rotate: q, translate: scale(rotate(q, t.translate), -1) };
}

/** Signed angle (rad) from `w` to `u` about the unit axis `k`, both seen along it. */
export function signedAbout(u: Vec3, w: Vec3, k: Vec3): number {
  const a = sub(u, scale(k, dot(u, k))), b = sub(w, scale(k, dot(w, k)));
  return Math.atan2(dot(cross(b, a), k), dot(b, a));
}

/** Distance between two lines given by a point and a direction, measured perpendicular to the first one (for near-parallel axes: how far apart they sit). */
export function axisOffset(p1: Vec3, d1: Vec3, p2: Vec3): number {
  const n = norm(d1);
  const w = sub(p2, p1);
  return len(sub(w, scale(n, dot(w, n))));
}

/** Angle between two directions in degrees, ignoring their sense (an axis has no "up"). */
export function axisAngle(a: Vec3, b: Vec3): number {
  const c = Math.min(1, Math.abs(dot(norm(a), norm(b))));
  return (Math.acos(c) * 180) / Math.PI;
}

/** Round for text: 2 decimals, no "-0". */
export function mm(v: number, digits = 2): string {
  const r = Number(v.toFixed(digits));
  return (Object.is(r, -0) ? 0 : r).toFixed(digits);
}

/** Is point p inside polygon poly (2D, even-odd rule)? */
export function insidePolygon(p: [number, number], poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!, [xj, yj] = poly[j]!;
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
