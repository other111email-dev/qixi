/**
 * Niulang's reads in a worker thread (Qixi Q0054, batch 41 s2): the main thread's side. The session's thread only
 * coordinates; a read (`NIULANG_READS`) is sent to one worker
 * thread (read-worker.ts), which keeps its own copy of the knowledge base and answers. Writers run here as before, and
 * after each one the worker is told to drop its kept copies (`forget`). The worker uses this thread's engine.
 *
 * Measured (batch 41 s2 report): a cold Niulang open spent 3.6–4.3 s in one synchronous stretch of `items.list` and
 * 13 s of profile in `item.get`'s `itemView` on this thread, while `/kb-file` and every other window's calls waited.
 *
 * Off with QIXI_READ_WORKER=0 (everything on the main thread, as before). One worker per workspace and session; it
 * is stopped with the session (`close`) and when idle never wakes (no timers). A failed worker (it exited, or can't
 * start) is reported once and the reads go back to the main thread.
 */
import { Worker } from "node:worker_threads";
import type { Engine } from "@niulang/core";
import { NIULANG_READS, writes } from "./kept.ts";
import type { FromWorker, ReadOpts, ToWorker } from "./read-worker.ts";

/**
 * Reads that always stay on the main thread: `clash.check` / `clash.sweep` remember an agent's answer in this
 * thread's memory (review.ts), which `review.last` / `review.before` read back with the main thread's undo journal;
 * `strength.get` / `strength.stop`, and the same of `motion.`, `vibration.` and `heat.`, are about the run this thread holds (strength.ts, Niulang 0251); `slicer.*` runs a program as a job, and the jobs are this thread's (Qixi Q0094); `engine.get` is
 * about this thread's engine (Niulang 0239).
 */
export const MAIN_THREAD_READS: ReadonlySet<string> = new Set(["clash.check", "clash.sweep", "strength.get", "strength.stop", "motion.get", "motion.stop", "motion.drive", "motion.steer", "motion.driving", "motion.park", "vibration.get", "heat.get", "engine.get", "slicer.get", "slicer.set", "slicer.slice", "slicer.open", "slicer.stop", "slicer.now"]);

/**
 * Reads that answer from the main thread's memory once it has some (the undo journal of writers run here, the clash
 * answers above): they run in the worker only while no writer and no clash check has run here (then both are empty
 * in both threads, so the answer is the same), else here. session-addon.ts keeps that state.
 */
export const MAIN_STATE_READS: ReadonlySet<string> = new Set(["review.last", "review.before"]);

/** Whether `method` with `params` runs in the worker. */
export const offThread = (method: string, params: unknown): boolean => NIULANG_READS.has(method) && !MAIN_THREAD_READS.has(method) && !writes(method, params);

export const readWorkerOn = (env: NodeJS.ProcessEnv = process.env): boolean => env["QIXI_READ_WORKER"] !== "0";

export class NiulangReadWorker {
  private worker: Worker | undefined;
  private broken = false;
  private seq = 0;
  private readonly waits = new Map<number, { ok: (v: unknown) => void; fail: (e: Error) => void }>();
  private readonly engine: () => Promise<Engine>;
  /** Calls answered by the worker (for tests and the bench). */
  calls = 0;

  /**
   * The worker's kept knowledge bases are a cache (the cache rule, batch 41): bounded to one per kind of caller (as the
   * main thread's handler sets), dropped by every writer, and dropped after `idleMs` with no read (default 10 min,
   * $QIXI_READ_WORKER_IDLE_MS: a choice, not a measurement; switching items within minutes keeps it, a page left open
   * overnight gives the memory back). The worker itself stays, so the next read pays the open, not its modules' load.
   * Measured (s2 report): the worker's own modules and heap are ~150–200 MB of the server's PSS on Ben's knowledge base.
   */
  readonly idleMs: number;
  private idle: ReturnType<typeof setTimeout> | undefined;
  /** How often the kept copies were dropped for idleness (for the test of the bound). */
  idleDrops = 0;

  constructor(engine: () => Promise<Engine> = async () => (await import("@niulang/engine")).serverEngine(), opts: { idleMs?: number } = {}) {
    this.engine = engine;
    const env = Number(process.env["QIXI_READ_WORKER_IDLE_MS"]);
    this.idleMs = opts.idleMs ?? (Number.isFinite(env) && env > 0 ? env : 10 * 60_000);
  }

  /** False once the worker failed: the caller runs the read itself. */
  get usable(): boolean {
    return !this.broken;
  }

  private start(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL("./read-worker.ts", import.meta.url), { name: "niulang-reads" });
    w.unref();
    w.on("message", (m: FromWorker) => {
      if (m.t === "reply") {
        const p = this.waits.get(m.id);
        this.waits.delete(m.id);
        if (!p) return;
        if (m.error) {
          const e = new Error(m.error.message);
          e.name = m.error.name;
          p.fail(e);
        } else p.ok(m.result);
        return;
      }
      if (m.t === "engine") {
        void this.engine()
          .then((e) => e.call(m.method as never, m.params as never, m.opts))
          .then(
            (result) => w.postMessage({ t: "engine-reply", id: m.id, result } satisfies ToWorker),
            (err: Error) => w.postMessage({ t: "engine-reply", id: m.id, error: err?.message ?? String(err) } satisfies ToWorker),
          );
      }
    });
    const down = (why: string) => {
      if (this.worker !== w) return;
      this.worker = undefined;
      this.broken = true;
      console.warn(`Niulang: the read worker stopped (${why}); reads run on the server's main thread from now on`);
      for (const p of this.waits.values()) p.fail(new Error(`Niulang's read worker stopped (${why})`));
      this.waits.clear();
    };
    w.on("error", (e) => down(e.message));
    w.on("exit", (code) => down(`exit ${code}`));
    this.worker = w;
    return w;
  }

  /**
   * Start the worker now, in the background (its modules load in its own thread: measured 2.5 s with Node's compile
   * cache, 5.2 s without, under a load of 5). The add-on does it when Niulang is first used (a page asked for, a call),
   * with the engine's warm start (Q0055).
   */
  warm(): void {
    if (!this.broken) this.start();
  }

  /** Run a read in the worker. `key`: the caller kind (one handler set each, as forActor); `on`: the Niulang add-ons on. */
  call(root: string, key: string, opts: ReadOpts, on: string[], method: string, params: unknown): Promise<unknown> {
    const w = this.start();
    const id = ++this.seq;
    this.calls++;
    clearTimeout(this.idle);
    return new Promise((ok, fail) => {
      this.waits.set(id, { ok, fail });
      // While a reply is awaited the worker keeps the process's event loop going; at rest it doesn't.
      w.ref();
      w.postMessage({ t: "call", id, root, key, opts, on, method, params } satisfies ToWorker);
    }).finally(() => {
      if (this.waits.size) return;
      this.worker?.unref();
      clearTimeout(this.idle);
      this.idle = setTimeout(() => {
        if (this.waits.size || !this.worker) return;
        this.idleDrops++;
        this.forget();
      }, this.idleMs);
      this.idle.unref?.();
    });
  }

  /** A writer ran (or is about to): the worker drops its kept knowledge bases. */
  forget(): void {
    this.worker?.postMessage({ t: "forget" } satisfies ToWorker);
  }

  /** Whether the worker thread is running (started and not put to sleep). */
  get running(): boolean {
    return !!this.worker;
  }

  /**
   * Stop the thread if no read is waiting (Qixi Q0055, batch 41 s3: Niulang unused for a long time gives back the
   * thread's modules and kept knowledge bases, ~150–200 MB). Not a failure: the next read (or `warm`) starts it again.
   * True when it's stopped (or wasn't running).
   */
  sleep(): boolean {
    if (this.waits.size) return false;
    clearTimeout(this.idle);
    const w = this.worker;
    this.worker = undefined; // before terminate: its exit is then not "the worker stopped" (`down` ignores it)
    if (w) void w.terminate();
    return true;
  }

  async close(): Promise<void> {
    clearTimeout(this.idle);
    const w = this.worker;
    this.worker = undefined;
    for (const p of this.waits.values()) p.fail(new Error("the session closed"));
    this.waits.clear();
    if (w) await w.terminate();
  }
}
