/**
 * The knowledge base's index in a worker thread (Qixi Q0054, batch 41 s2): the main thread's side, for kb-ink.ts.
 * One worker per session, started on the first ink call and stopped with the session, or after `idleMs` with no call
 * (batch 41 s3, Q0055: it keeps nothing, so an idle stop loses only its modules' load, measured ~50 MB of PSS in s2;
 * default 10 min as Niulang's helpers, $QIXI_INDEX_WORKER_IDLE_MS, 0 = never). If it fails, it says so once
 * and the index is opened on the main thread again (`openKb`, as before). QIXI_READ_WORKER=0: never started.
 */
import { Worker } from "node:worker_threads";
import { openKb } from "@zhinu/kb-host";
import type { IndexReply, IndexRequest, SlimNode } from "./kb-index-worker.ts";

export type { SlimNode };

export class KbIndexWorker {
  private worker: Worker | undefined;
  private broken = process.env["QIXI_READ_WORKER"] === "0";
  private seq = 0;
  private readonly waits = new Map<number, { ok: (v: Record<string, SlimNode>) => void; fail: (e: Error) => void }>();
  private idle: ReturnType<typeof setTimeout> | undefined;
  readonly idleMs: number;
  /** Idle stops so far (tests). */
  idleStops = 0;

  constructor(opts: { idleMs?: number } = {}) {
    const env = process.env["QIXI_INDEX_WORKER_IDLE_MS"];
    const n = env === undefined || env === "" ? NaN : Number(env);
    this.idleMs = opts.idleMs ?? (Number.isFinite(n) && n >= 0 ? n : 10 * 60_000);
  }

  /** Whether the thread is running. */
  get running(): boolean {
    return !!this.worker;
  }

  /** Every node of the knowledge base at `root`: id → kind, path, parent. */
  async nodes(root: string): Promise<Record<string, SlimNode>> {
    if (this.broken) return (await openKb(root)).index.nodes;
    const w = this.start();
    const id = ++this.seq;
    clearTimeout(this.idle);
    try {
      return await new Promise<Record<string, SlimNode>>((ok, fail) => {
        this.waits.set(id, { ok, fail });
        w.ref();
        w.postMessage({ id, root } satisfies IndexRequest);
      });
    } catch (e) {
      if (!this.broken) throw e;
      return (await openKb(root)).index.nodes;
    } finally {
      if (!this.waits.size) {
        this.worker?.unref();
        this.armIdle();
      }
    }
  }

  private start(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL("./kb-index-worker.ts", import.meta.url), { name: "kb-index" });
    w.unref();
    w.on("message", (m: IndexReply) => {
      const p = this.waits.get(m.id);
      this.waits.delete(m.id);
      if (m.error !== undefined) p?.fail(new Error(m.error));
      else p?.ok(m.nodes ?? {});
    });
    const down = (why: string) => {
      if (this.worker !== w) return;
      this.worker = undefined;
      this.broken = true;
      console.warn(`Qixi: the knowledge base index worker stopped (${why}); the index opens on the server's main thread from now on`);
      for (const p of this.waits.values()) p.fail(new Error(`the index worker stopped (${why})`));
      this.waits.clear();
    };
    w.on("error", (e) => down(e.message));
    w.on("exit", (code) => down(`exit ${code}`));
    this.worker = w;
    return w;
  }

  private armIdle(): void {
    clearTimeout(this.idle);
    if (!this.idleMs) return;
    this.idle = setTimeout(() => {
      const w = this.worker;
      if (this.waits.size || !w) return;
      this.worker = undefined; // before terminate: its exit is not a failure (`down` ignores it)
      this.idleStops++;
      void w.terminate();
    }, this.idleMs);
    this.idle.unref?.();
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
