/** The session's side of the live run (D0528): one worker at a time, asked by number, its states passed on. */
import { totalmem } from "node:os";
import { Worker } from "node:worker_threads";
import type { LiveState } from "@zhinu/core";
import { esp32Files } from "./esp32-files.ts";
import { snapsRoom } from "./live-snaps.ts";
import type { LiveAnswers, LiveAsk, LiveJob } from "./live-types.ts";

/** Longest wait for an answer (real ms). */
const ASK_MS = 30_000;

type Answer<Q extends LiveAsk> = Q extends { ask: "traces" } ? LiveAnswers["traces"] : Q extends { ask: "at" } ? LiveAnswers["at"] : Q extends { ask: "startAt" } ? LiveAnswers["startAt"] : Q extends { ask: "probe" } ? LiveAnswers["probe"] : Q extends { ask: "breaks" | "room" } ? undefined : LiveState;

/** The runs of this process, whoever's: what they keep shares one budget. On a server each knowledge base has a process of its own. */
const running = new Set<LiveWorker>();
const roomFor = (runs: number) => snapsRoom(runs, process.constrainedMemory() > 0 ? Math.min(totalmem(), process.constrainedMemory()) : totalmem());

export class LiveWorker {
  readonly job: LiveJob;
  private readonly w: Worker;
  private n = 0;
  private readonly asked = new Map<number, { ok: (v: never) => void; no: (e: Error) => void }>();
  private gone: string | undefined;
  private readonly over = new AbortController();
  /** Aborted when the run has ended, however it did: what was started for it stops too. */
  readonly ended: AbortSignal = this.over.signal;
  private readonly onEnd: ((why: string) => void) | undefined;

  private end(why: string): void {
    if (this.gone) return;
    this.gone = why;
    if (running.delete(this)) LiveWorker.share();
    for (const a of this.asked.values()) a.no(new Error(why));
    this.asked.clear();
    this.over.abort();
    this.onEnd?.(why);
  }

  /** Each run hears what it may keep now; one that stands paused too. */
  private static share(but?: LiveWorker): void {
    const bytes = roomFor(running.size);
    for (const w of running) if (w !== but) w.ask({ ask: "room", bytes }).catch(() => undefined);
  }

  constructor(job: LiveJob, onState?: (s: LiveState) => void, onEnd?: (why: string) => void) {
    this.job = job;
    const given = { ...job, room: roomFor(running.size + 1) };
    this.w = new Worker(job.arms ? new URL("./live-arms-worker.ts", import.meta.url) : new URL("./live-worker.ts", import.meta.url), { name: "live-run", workerData: job.image && job.net.chip === "esp32" ? { ...given, esp32: esp32Files() } : given, env: {}, resourceLimits: { maxOldGenerationSizeMb: 512 } });
    this.w.on("message", (m: { n?: number; result?: never; error?: string; state?: LiveState }) => {
      if (m.state) return onState?.(m.state);
      const a = this.asked.get(m.n!);
      this.asked.delete(m.n!);
      if (m.error !== undefined) a?.no(new Error(m.error));
      else a?.ok(m.result!);
    });
    this.onEnd = onEnd;
    this.w.on("error", (e) => this.end(`The run stopped: ${e.message}`));
    this.w.on("exit", () => this.end("The run has ended"));
    // A server that is asked to stop isn't kept alive by a run.
    this.w.unref();
    running.add(this);
    LiveWorker.share(this);
  }

  /** Asks the worker. A run that doesn't answer in ASK_MS is ended: nothing it does takes that long. */
  ask<Q extends LiveAsk>(q: Q, ms = ASK_MS): Promise<Answer<Q>> {
    if (this.gone) return Promise.reject(new Error(this.gone));
    return new Promise((ok, no) => {
      const n = ++this.n;
      const t = setTimeout(() => {
        this.end("The run was ended: it didn't answer");
        void this.w.terminate();
      }, ms);
      t.unref();
      this.asked.set(n, { ok: ((v: never) => (clearTimeout(t), (ok as (v: never) => void)(v))) as never, no: (e) => (clearTimeout(t), no(e)) });
      this.w.postMessage({ n, q });
    });
  }

  async stop(): Promise<void> {
    await this.w.terminate();
  }
}

