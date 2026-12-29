/**
 * `live.detail` (D0530): a stretch of the live run again in full SPICE, through the simulation D0526 has. The chip goes
 * to the stretch's start as it did in the live run, the capacitors start at the live run's voltages, and ngspice
 * takes over from there. It is a scratch run of the cell, kept with its deck and log like any other.
 */
import { randomUUID } from "node:crypto";
import { FIRMWARE_CLOCK_HZ, FIRMWARE_MAX_S, type LiveDetail } from "@zhinu/core";
import type { LiveWay } from "./detail-chip.ts";
import type { LiveStart } from "./live-types.ts";
import { STRETCH, type Stretch } from "../sim/stretch.ts";

/** The live run at a moment, from the engine. */
export type DetailStart = LiveStart & LiveWay;

export interface DetailHost {
  /** The part the program runs on. */
  ref: string;
  /** How far the live run was taken (s). */
  reached: number;
  startAt(from: number): Promise<DetailStart>;
  /** The session's own `sim.run`, called in this process. */
  simRun(params: { text: string; record: false; why: string }): Promise<{ run: { dir?: string; error?: string } }>;
  /** Throws when the open schematic isn't the live run's any more. */
  check?(): void;
  /** Ends the simulation: the live run went, or a change made this stretch of it one that never was. */
  signal?: AbortSignal;
  /** Tell everyone: into `LiveState.detail`, by id. */
  update(d: LiveDetail): void;
}

/** Starts it and answers at once; `update` says how it went. */
export function runDetail(from: number, to: number, host: DetailHost): LiveDetail {
  if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to <= from) throw new Error("Give a stretch of the run: from a moment to a later one");
  if (to - from > FIRMWARE_MAX_S + 1e-9) throw new Error(`Full SPICE takes at most ${FIRMWARE_MAX_S * 1000} ms at a time`);
  if (to > host.reached + 1e-6) throw new Error(`The program has only been run to ${host.reached.toFixed(3)} s`);
  let d: LiveDetail = { id: randomUUID(), from, to, state: "running" };
  void (async () => {
    try {
      const { nets, motors, turned, changed, what, cycles, hash, quickNet, works, delay } = await host.startAt(from);
      // Where the chip really stands: inside delay() the live run goes from event to event, up to 1 ms past the moment asked for.
      const start = cycles / FIRMWARE_CLOCK_HZ;
      if (to - start < 1e-5) throw new Error("this stretch is too short: take a longer one");
      d = { ...d, from: start };
      const moved = changed.findIndex((t) => t > start && t < to);
      if (moved >= 0) throw new Error(`${what[moved]} at ${changed[moved]!.toFixed(4)} s, inside this stretch, and full SPICE can't follow that yet. Take a stretch before or after it.`);
      const stretch: Stretch = { from: start, starts: { [host.ref]: { cycles, hash, quickNet, works, ...(delay ? { delay } : {}) } }, nets, motors, inputs: turned, quick: quickNet, notes: [], ...(host.check ? { check: () => host.check!() } : {}), ...(host.signal ? { signal: host.signal } : {}) };
      host.check?.();
      const length = to - start;
      const r = await host.simRun({ text: `.tran ${(length / 1000).toExponential(3)} ${length.toExponential(6)}`, record: false, why: `the live run from ${start.toFixed(4)} to ${to.toFixed(4)} s in full SPICE`, [STRETCH]: stretch } as never);
      if (r.run.error || !r.run.dir) throw new Error(r.run.error ?? "the simulation gave no results");
      host.update({ ...d, state: "done", dir: r.run.dir, ...(stretch.notes!.length ? { notes: stretch.notes! } : {}) });
    } catch (e) {
      host.update({ ...d, state: "failed", error: (e as Error).message });
    }
  })();
  return d;
}
