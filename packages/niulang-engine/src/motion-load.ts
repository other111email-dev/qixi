/** The physics engine itself (MuJoCo, Apache-2.0, as WebAssembly): loaded once, the first time something moves. */
import type { MotionEngine } from "@niulang/core";

let loaded: Promise<MotionEngine> | undefined;
export function loadMujoco(): Promise<MotionEngine> {
  return (loaded ??= import("@mujoco/mujoco").then(async (m) => (await m.default()) as unknown as MotionEngine).catch((e: unknown) => {
    loaded = undefined;
    throw new Error(`the motion engine (MuJoCo) didn't load: ${(e as Error).message}`);
  }));
}
