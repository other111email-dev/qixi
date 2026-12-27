/**
 * "Can it be made?" off the server's main thread (batch 44 n1, Niulang 0250): one thread per check, started by make.ts and
 * gone when it has answered. A STEP is read again here, finely (`MAKE_DEFLECTION`); its faces keep their numbers.
 */
import { parentPort, workerData } from "node:worker_threads";
import { CantCheck, MAKE_DEFLECTION, makeCheck, type MakeInput, type MakeResult, type StepMesh } from "@niulang/core";
import { loadOcct } from "./step.ts";

export type MakeJob = Omit<MakeInput, "meshes"> & { most: number } & ({ step: Uint8Array } | { meshes: StepMesh[] });
export type MakeReply = { ok: true; result: MakeResult } | { ok: false; error: string; refused: boolean };

let reply: MakeReply;
try {
  const { most, ...j } = workerData as MakeJob;
  let meshes: StepMesh[];
  if ("meshes" in j) meshes = j.meshes;
  else {
    const r = (await loadOcct()).ReadStepFile(j.step, { linearUnit: "millimeter", linearDeflectionType: "absolute_value", linearDeflection: MAKE_DEFLECTION, angularDeflection: 0.2 });
    if (!r.success) throw new CantCheck("its STEP can't be read");
    meshes = r.meshes;
  }
  const n = meshes.reduce((s, m) => s + m.index.array.length / 3, 0);
  if (n > most) throw new CantCheck(`it takes ${n} triangles to follow its shape; the most is ${most}`);
  reply = { ok: true, result: makeCheck({ meshes, making: j.making, ...(j.technology ? { technology: j.technology } : {}), ...(j.material ? { material: j.material } : {}) }) };
} catch (e) {
  reply = { ok: false, error: (e as Error).message, refused: e instanceof CantCheck };
}
parentPort!.postMessage(reply);
