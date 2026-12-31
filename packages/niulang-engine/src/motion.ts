/**
 * Motion on the server (Niulang 0258): `runMotion` runs a study in its own thread, so a long one stops nobody;
 * `openMotion` hands a simulation to a program that steps it itself, in this thread (a circuit simulation in lockstep:
 * it waits for each answer anyway). The engine is loaded the first time either is asked for.
 */
import { Worker } from "node:worker_threads";
import { type MotionModel, type MotionResult, MotionSim, type TouchPiece } from "@niulang/core";
import type { Triangles } from "./mesh-edit.ts";
import { loadMujoco } from "./motion-load.ts";

export interface MotionPlan {
  model: MotionModel;
  seconds: number;
  step?: number;
  /** ms of wall time one of the two runs may take. */
  patience: number;
  /** The parts that may touch, their bodies where they stand in the design (mm). */
  touching: { part: string; name: string; bodies: Triangles[] }[];
}
type Ran = Omit<MotionResult, "at" | "by" | "madeFrom" | "schemaVersion">;
export type MotionAnswer = { kind: "progress"; text: string; part: number } | { kind: "done"; result: Omit<Ran, "shapes">; shapes: Ran["shapes"] } | { kind: "failed"; error: string };

/** A choice: how long one of the two runs may take. */
export const MOTION_PATIENCE_MS = 5 * 60_000;
export class MotionStopped extends Error { constructor() { super("stopped"); } }

export function runMotion(plan: Omit<MotionPlan, "patience">, o: { stop?: AbortSignal; onProgress?: (text: string, part: number) => void; patience?: number } = {}): Promise<Ran> {
  return new Promise((resolve, reject) => {
    if (o.stop?.aborted) { reject(new MotionStopped()); return; }
    const w = new Worker(new URL("./motion-worker.ts", import.meta.url), { workerData: { ...plan, patience: o.patience ?? MOTION_PATIENCE_MS } satisfies MotionPlan, resourceLimits: { maxOldGenerationSizeMb: 1024 } });
    let settled = false;
    // The first outcome counts: ending the thread is itself an "exit".
    const done = (f: () => void) => { if (settled) return; settled = true; o.stop?.removeEventListener("abort", stop); void w.terminate().then(f, f); };
    const stop = () => done(() => reject(new MotionStopped()));
    o.stop?.addEventListener("abort", stop, { once: true });
    w.on("message", (a: MotionAnswer) => {
      if (a.kind === "progress") o.onProgress?.(a.text, a.part);
      else done(() => (a.kind === "done" ? resolve({ ...a.result, shapes: a.shapes }) : reject(new Error(a.error))));
    });
    w.on("error", (e) => done(() => reject(new Error(`the motion run failed: ${(e as Error).message}`))));
    w.on("exit", (code) => done(() => reject(new Error(`the motion run ended without an answer (exit ${code})`))));
  });
}

/** A simulation another program steps: `setMotor`, `step`, `read`, `close` (see MotionSim). */
export async function openMotion(model: MotionModel, step?: number, pieces?: readonly TouchPiece[]): Promise<MotionSim> {
  return new MotionSim(await loadMujoco(), model, step, pieces);
}
