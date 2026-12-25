/**
 * The live run's worker when its servos turn an assembly's arms (Q0066): live-worker.ts, with the arms loaded first from
 * the module the host's own add-on named (never a cell). A run without arms uses live-worker.ts alone, which loads nothing.
 * What fails here ends the run with its words.
 */
import { workerData } from "node:worker_threads";
import { type ArmsDriver, type OpenArms, WITHOUT_ARM } from "@zhinu/core";
import type { LiveJob } from "./live-types.ts";
import { listen } from "./live-worker.ts";

const { arms } = workerData as LiveJob;
let driver: ArmsDriver;
try {
  const { openArms } = (await import(arms!.module)) as { openArms: OpenArms };
  driver = await openArms(arms!.plan as never);
} catch (e) {
  // Such as parts that already stand inside each other: found only here. The program could still play.
  throw new Error(`${(e as Error).message}. ${WITHOUT_ARM}`);
}
listen(driver);
