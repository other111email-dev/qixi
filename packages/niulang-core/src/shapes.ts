/**
 * Simple shapes made as ordinary parts in one go (Niulang 0270): a ramp, a box, a wall, a cylinder, each one pad of a sketch,
 * so everything Niulang does with a part works on them. mm; the part's zero is the middle of its underside.
 */
import type { Transform, Vec3 } from "./format.ts";

export type ShapeMade =
  /** Along x, along y, up. */
  | { type: "box"; size: Vec3 }
  /** The same, rising from nothing at −x to its whole height at +x. */
  | { type: "ramp"; size: Vec3 }
  | { type: "cylinder"; radius: number; height: number }
  /** Along x, standing. */
  | { type: "wall"; length: number; height: number; thick: number };

/** The pad that makes it: a sketch and how far. */
export function shapePad(s: ShapeMade): { title: string; sketch: { title: string; plane: { origin: Vec3; normal: Vec3; xDir: Vec3 }; elements: Record<string, unknown>[] }; length: number } {
  const sizes = s.type === "cylinder" ? [s.radius, s.height] : s.type === "wall" ? [s.length, s.thick, s.height] : [...s.size];
  if (sizes.some((x) => !(x > 0) || !Number.isFinite(x) || x > 1e5)) throw new Error("a shape's sizes are in mm, above 0 and at most 100 m");
  const title = `${s.type[0]!.toUpperCase()}${s.type.slice(1)}`, loop = (p: [number, number][]) => p.map((from, i) => ({ id: String.fromCharCode(97 + i), type: "line", from, to: p[(i + 1) % p.length] }));
  const flat = { origin: [0, 0, 0] as Vec3, normal: [0, 0, 1] as Vec3, xDir: [1, 0, 0] as Vec3 };
  if (s.type === "cylinder") return { title, sketch: { title: "Outline", plane: flat, elements: [{ id: "a", type: "circle", center: [0, 0], radius: s.radius }] }, length: s.height };
  const [l, w, h] = sizes as [number, number, number];
  // A ramp is its side, seen from the front, padded back.
  if (s.type === "ramp") return { title, sketch: { title: "Side", plane: { origin: [0, w / 2, 0], normal: [0, -1, 0], xDir: [1, 0, 0] }, elements: loop([[-l / 2, 0], [l / 2, 0], [l / 2, h]]) }, length: w };
  return { title, sketch: { title: "Outline", plane: flat, elements: loop([[-l / 2, -w / 2], [l / 2, -w / 2], [l / 2, w / 2], [-l / 2, w / 2]]) }, length: h };
}

/** Turns about fixed x, then y, then z (°): roll, pitch and yaw as URDF has them. */
export function turnedBy([x, y, z]: Vec3): Transform["rotate"] {
  const h = Math.PI / 360, [a, b, c] = [x * h, y * h, z * h], [sa, ca, sb, cb, sc, cc] = [Math.sin(a), Math.cos(a), Math.sin(b), Math.cos(b), Math.sin(c), Math.cos(c)];
  return [sa * cb * cc - ca * sb * sc, ca * sb * cc + sa * cb * sc, ca * cb * sc - sa * sb * cc, ca * cb * cc + sa * sb * sc];
}
