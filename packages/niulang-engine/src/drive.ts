/** Driving an assembly by hand in its world (Niulang 0270): the simulation runs in a thread of its own; this is the wheel and the window. */
import { Worker } from "node:worker_threads";
import type { DriveState, MotionModel, Steering } from "@niulang/core";
import type { Triangles } from "./mesh-edit.ts";

export interface DrivePlan { model: MotionModel; touching: { part: string; name: string; bodies: Triangles[] }[] }
/** Steer like this for so many seconds of the simulation; `fresh`: count what it runs into from now. */
export type DriveOrder = Steering & { seconds: number; order: number; fresh?: boolean };
export type DriveAnswer = { kind: "state" } & DriveNow | { kind: "failed"; error: string };
export interface DriveNow {
  state: DriveState;
  /** Simulated seconds in a second; under 1 the computer can't keep up. */
  pace: number;
  /** What it ran into since the last fresh order. */
  met: string[];
  order: number;
  /** The last order still holds. */
  holds: boolean;
}

/** A choice (ms): a drive that doesn't stand in its world by then isn't waited for. */
export const DRIVE_READY = 60_000;

export class Drive {
  private readonly w: Worker;
  private orders = 0;
  private waiting: { done: (n: DriveNow) => boolean; ok: (n: DriveNow) => void; no: (e: Error) => void }[] = [];
  now: DriveNow | undefined;
  /** Why it ended by itself. */
  error: string | undefined;
  constructor(plan: DrivePlan, onEnd?: () => void) {
    this.w = new Worker(new URL("./drive-worker.ts", import.meta.url), { workerData: plan, resourceLimits: { maxOldGenerationSizeMb: 512 } });
    const end = (why: string) => { if (this.error !== undefined) return; this.error = why; for (const x of this.waiting.splice(0)) x.no(new Error(why)); void this.w.terminate(); onEnd?.(); };
    this.w.on("message", (a: DriveAnswer) => {
      if (a.kind === "failed") { end(a.error); return; }
      const { kind: _k, ...now } = a;
      this.now = now;
      this.waiting = this.waiting.filter((x) => { if (!x.done(now)) return true; x.ok(now); return false; });
    });
    this.w.on("error", (e) => end(`the drive failed: ${(e as Error).message}`));
    this.w.on("exit", () => end("the drive ended"));
  }
  private until(done: (n: DriveNow) => boolean): Promise<DriveNow> {
    if (this.error !== undefined) return Promise.reject(new Error(this.error));
    if (this.now && done(this.now)) return Promise.resolve(this.now);
    return new Promise((ok, no) => { this.waiting.push({ done, ok, no }); });
  }
  /** Standing in its world, or it is ended: too slow (`ms`), or closed meanwhile. */
  async ready(ms = DRIVE_READY): Promise<DriveNow> {
    const late = setTimeout(() => void this.close(`it wasn't ready to drive within ${Math.round(ms / 1000)} s: its shapes are too much for this computer`), ms);
    try { return await this.until(() => true); } finally { clearTimeout(late); }
  }
  steer(s: Steering, seconds: number, fresh = false): number { const order = ++this.orders; this.w.postMessage({ ...s, seconds, order, ...(fresh ? { fresh } : {}) } satisfies DriveOrder); return order; }
  /** Steers for so long and answers where it then is. */
  async go(s: Steering, seconds: number): Promise<DriveNow> { const n = this.steer(s, seconds, true); return this.until((x) => x.order > n || (x.order === n && !x.holds)); }
  async close(why = "stopped"): Promise<void> { if (this.error === undefined) { this.error = why; for (const x of this.waiting.splice(0)) x.no(new Error(why)); } await this.w.terminate(); }
}
