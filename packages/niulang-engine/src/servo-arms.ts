/**
 * The arms of an Arduino's servos, for the live run's thread (Q0066): it imports this file by its address
 * (`SERVO_ARMS_MODULE`) and hands it the plan Niulang's add-on made. The physics engine is loaded here, in that thread.
 */
import { type ArmsPlan, ServoArmsSim } from "@niulang/core";
import type { Triangles } from "./mesh-edit.ts";
import { loadMujoco } from "./motion-load.ts";
import { touchPieces } from "./motion-pieces.ts";

/** A plan before the shapes of the parts that may touch are cut into convex pieces. */
export type ArmsOrder = Omit<ArmsPlan, "assemblies"> & { assemblies: (Omit<ArmsPlan["assemblies"][number], "pieces"> & { touching: { part: string; name: string; bodies: Triangles[] }[] })[] };

export async function openArms(o: ArmsOrder): Promise<ServoArmsSim> {
  const mj = await loadMujoco(), assemblies = [];
  for (const { touching, ...a } of o.assemblies) assemblies.push({ ...a, pieces: (await touchPieces(touching)).pieces });
  return new ServoArmsSim(mj, { ...o, assemblies });
}
export const SERVO_ARMS_MODULE = import.meta.url;
