/**
 * Reading a STEP's bytes, apart from step.ts so that the reader's thread (step-worker.ts) loads only this: the first
 * Keep of a measurement waited ~4.5 s twice for that thread to load all of Niulang's and Zhinü's server code, which it
 * never used (batch 45 K). Import nothing here that brings an index module in (`step-worker.test.ts` checks).
 */
import { createRequire } from "node:module";
import { type FaceFit, fitFaces, type StepMesh } from "@niulang/core/faces";

interface OcctResult {
  success: boolean;
  root: unknown;
  meshes: StepMesh[];
}
type Occt = { ReadStepFile(data: Uint8Array, params: unknown): OcctResult };

let occt: Promise<Occt> | undefined;
/** Load the STEP reader once (≈ 7.6 MB of WebAssembly, from node_modules, never the network). */
export function loadOcct(): Promise<Occt> {
  occt ??= (() => {
    const require = createRequire(import.meta.url);
    const init = require("occt-import-js") as () => Promise<Occt>;
    return init();
  })();
  return occt;
}

/** The read itself, on whichever thread calls it (the worker, or the server's as the fallback). */
export async function parseStep(bytes: Uint8Array): Promise<{ meshes: StepMesh[]; faces: FaceFit[] }> {
  const o = await loadOcct();
  const r = o.ReadStepFile(bytes, null);
  if (!r.success) throw new Error("occt-import-js could not read this STEP file");
  return { meshes: r.meshes, faces: fitFaces(r.meshes) };
}
