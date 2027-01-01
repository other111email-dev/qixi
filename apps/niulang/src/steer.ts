/** Driving by hand (Niulang 0270), apart from the screen: what is held down, the picture between two answers, where one looks from. */
import { applyDir, applyPoint, type DriveState, type MotionFrames, type MotionScene, type Steering, type Transform, type Vec3 } from "@niulang/core";

export type Way = "forward" | "back" | "left" | "right";
export const WAYS: Record<Way, string> = { forward: "Forward", left: "Left", back: "Back", right: "Right" };
const KEYS: Record<string, Way> = { ArrowUp: "forward", ArrowDown: "back", ArrowLeft: "left", ArrowRight: "right", KeyW: "forward", KeyS: "back", KeyA: "left", KeyD: "right" };
/** By where the key is, so that WASD is the same four keys on every keyboard. */
export const wayOf = (e: { code: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }): Way | undefined => (e.ctrlKey || e.metaKey || e.altKey ? undefined : KEYS[e.code]);

export function steering(held: Iterable<Way>): Steering {
  const h = new Set(held), on = (w: Way) => (h.has(w) ? 1 : 0);
  return { forward: on("forward") - on("back"), turn: on("right") - on("left") };
}
/** Two answers as a run's frames, `ms` apart, to draw what is between them. */
export const between = (a: DriveState, b: DriveState, ms: number): MotionFrames => ({
  at: "", fps: 1000 / Math.max(1, ms), count: 2, values: {},
  groups: b.groups.map((g, i) => ({ parts: g.parts, moves: [...(a.groups[i]?.move ?? g.move), ...g.move] })),
});
/** From behind and above, along with it. `size`: how large it is (mm); where its middle is and how it stands: `move`. */
export function behind(move: Transform, middle: Vec3, scene: Pick<MotionScene, "up" | "front">, size: number): { position: Vec3; target: Vec3; up: Vec3 } {
  const target = applyPoint(move, middle), up = scene.up, f = applyDir(move, scene.front), rise = f[0] * up[0] + f[1] * up[1] + f[2] * up[2];
  // Level, however it tips on a ramp.
  const flat = f.map((x, i) => x - rise * up[i]!) as Vec3, l = Math.hypot(...flat) || 1;
  return { position: target.map((x, i) => x - (2.2 * size * flat[i]!) / l + 1.1 * size * up[i]!) as Vec3, target, up };
}
