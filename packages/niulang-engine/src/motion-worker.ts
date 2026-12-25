/** One motion run (Niulang 0258): a thread of its own, started by motion.ts and gone when it has answered, with the engine's memory. */
import { parentPort, workerData } from "node:worker_threads";
import { runModel, type TouchPiece } from "@niulang/core";
import type { MotionAnswer, MotionPlan } from "./motion.ts";
import { loadMujoco } from "./motion-load.ts";
import { convexPieces } from "./motion-pieces.ts";

const plan = workerData as MotionPlan;
const say = (a: MotionAnswer) => parentPort!.postMessage(a);
try {
  const pieces: TouchPiece[] = [], shapes: Extract<MotionAnswer, { kind: "done" }>["shapes"] = [];
  if (plan.touching.length) {
    const wasm = await (await import("manifold-3d/manifold.js")).default();
    wasm.setup();
    for (const [i, t] of plan.touching.entries()) {
      say({ kind: "progress", text: `Preparing the shape of ${t.name}`, part: (0.2 * i) / plan.touching.length });
      let n = 0, air = 0, open = false;
      for (const b of t.bodies) {
        const p = convexPieces(wasm, b);
        for (const points of p.points) pieces.push({ part: t.part, points });
        n += p.points.length;
        if (p.open) open = true; else air = Math.max(air, p.air);
      }
      shapes.push({ part: t.part, name: t.name, pieces: n, air: open ? null : air });
    }
  }
  const mj = await loadMujoco(), from = plan.touching.length ? 0.2 : 0;
  let last = 0;
  const r = runModel(mj, plan.model, {
    seconds: plan.seconds, ...(plan.step !== undefined ? { step: plan.step } : {}), pieces, patience: plan.patience, now: Date.now,
    onProgress: (x) => { if (Date.now() - last > 200) { last = Date.now(); say({ kind: "progress", text: "Moving the parts", part: from + (1 - from) * x }); } },
  });
  say({ kind: "done", result: r, shapes });
} catch (e) {
  say({ kind: "failed", error: (e as Error).message });
}
