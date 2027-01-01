/** One drive by hand (Niulang 0270): a thread of its own that keeps to the clock, started by drive.ts and ended by it. */
import { parentPort, workerData } from "node:worker_threads";
import { DriveSim } from "@niulang/core";
import type { DriveAnswer, DriveOrder, DrivePlan } from "./drive.ts";
import { loadMujoco } from "./motion-load.ts";
import { touchPieces } from "./motion-pieces.ts";

const plan = workerData as DrivePlan;
const say = (a: DriveAnswer) => parentPort!.postMessage(a);
/** Choices (ms, s): how often it looks at the clock; the most it does before it listens again; how often it says where it is. */
const BEAT = 8, MOST = 0.02, SAYS = 33;
try {
  const { pieces } = await touchPieces(plan.touching, undefined, plan.model);
  const d = new DriveSim(await loadMujoco(), plan.model, pieces);
  /** Until when (s of the simulation) the last order holds, and what was run into since it came. */
  let until = 0, met = new Set<string>(), n = 0, said = 0, last = performance.now(), behind = 0;
  /** The last second or so: how much of it was simulated. */
  let clock = { wall: last, sim: 0 }, pace = 1;
  const tell = () => { said = performance.now(); say({ kind: "state", state: d.state(), pace, met: [...met], order: n, holds: d.sim.time < until }); };
  parentPort!.on("message", (o: DriveOrder) => { d.steer(o); until = d.sim.time + o.seconds; if (o.fresh) met = new Set(); n = o.order; });
  const beat = () => {
    try {
      const now = performance.now();
      behind += (now - last) / 1000;
      last = now;
      if (d.sim.time >= until) d.steer({ forward: 0, turn: 0 });
      if (behind >= d.sim.dt) {
        behind -= d.step(Math.min(behind, MOST));
        for (const x of d.touches()) met.add(x);
      }
      // What it can't keep up with is let go: it goes slower, and doesn't jump later.
      if (behind > MOST) behind = 0;
      if (now - clock.wall > 1000) { pace = (d.sim.time - clock.sim) / ((now - clock.wall) / 1000); clock = { wall: now, sim: d.sim.time }; }
      if (now - said > SAYS) tell();
      setTimeout(beat, behind >= d.sim.dt ? 0 : BEAT);
    } catch (e) { say({ kind: "failed", error: (e as Error).message }); }
  };
  tell();
  last = performance.now();
  beat();
} catch (e) {
  say({ kind: "failed", error: (e as Error).message });
}
