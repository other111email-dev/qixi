/**
 * The STEP reader's thread (batch 34 e1, Niulang D0232): step.ts sends a file's bytes, this answers with its meshes
 * and fitted faces, the same `parseStep` the main thread used to run. One read at a time, in order.
 */
import { parentPort } from "node:worker_threads";
import { parseStep } from "./step-parse.ts";

parentPort!.on("message", async (m: { id: number; bytes: Uint8Array }) => {
  try {
    const r = await parseStep(m.bytes);
    parentPort!.postMessage({ id: m.id, ok: true, meshes: r.meshes, faces: r.faces });
  } catch (e) {
    parentPort!.postMessage({ id: m.id, ok: false, error: (e as Error).message });
  }
});
