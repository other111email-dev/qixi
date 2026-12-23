/**
 * Niulang's reads in a worker thread (Qixi Q0054, batch 41 s2): the worker side. The server's main thread only
 * coordinates; opening the knowledge base, indexing it and answering a read (items.list, item.get, sketch.list,
 * measurements.get, …) run here, so a page's file requests, other windows and agents never wait behind them.
 *
 * It only computes: it keeps its own copy of the knowledge base (D0142, kept while nothing changed: the tree signature,
 * Niulang 0237) and answers. Every change goes through the session on the main thread (AGENTS rule 3): writers never
 * run here (read-off-thread.ts sends only `NIULANG_READS`). The engine (a read may rebuild a missing derived file) is
 * the main thread's one engine, asked through the port, so there is never a second OCCT worker.
 *
 * Messages (structured clone): see read-off-thread.ts.
 */
import { parentPort } from "node:worker_threads";
import type { Engine } from "@niulang/core";
import { type HandlerOptions, type Handlers, makeHandlers } from "./handlers.ts";

if (!parentPort) throw new Error("read-worker.ts runs as a worker thread (read-off-thread.ts starts it)");
const port = parentPort;

export type ReadOpts = Pick<HandlerOptions, "writerKind" | "agentEdits" | "onBehalfOf" | "provider">;
export type ToWorker =
  | { t: "call"; id: number; root: string; key: string; opts: ReadOpts; on: string[]; method: string; params: unknown }
  | { t: "forget" }
  | { t: "engine-reply"; id: number; result?: unknown; error?: string };
export type FromWorker =
  | { t: "reply"; id: number; result?: unknown; error?: { message: string; name: string } }
  | { t: "engine"; id: number; method: string; params: unknown; opts: { by?: string; label?: string; timeoutMs?: number } };

/** The add-ons on, as the main thread said with the last call (read on every call by the handlers: a live set). */
const on = new Set<string>();
const features = { has: (id: string) => on.has(id) };

let engineSeq = 0;
const engineWaits = new Map<number, { ok: (v: unknown) => void; fail: (e: Error) => void }>();
const engine: Engine = {
  call(method, params, opts = {}) {
    const id = ++engineSeq;
    const { onProgress: _p, ...rest } = opts;
    return new Promise((ok, fail) => {
      engineWaits.set(id, { ok: ok as (v: unknown) => void, fail });
      port.postMessage({ t: "engine", id, method, params, opts: rest } satisfies FromWorker);
    }) as never;
  },
  close() {
    /* the main thread's engine: not ours to stop */
  },
};

/** One handler set per kind of caller, as on the main thread (session-addon.ts forActor); each keeps its knowledge base. */
const sets = new Map<string, Handlers>();

port.on("message", (m: ToWorker) => {
  if (m.t === "forget") {
    // A writer ran on the main thread: drop every kept copy (its writes may fall in one tick of the file clock).
    sets.clear();
    return;
  }
  if (m.t === "engine-reply") {
    const w = engineWaits.get(m.id);
    engineWaits.delete(m.id);
    if (m.error !== undefined) w?.fail(new Error(m.error));
    else w?.ok(m.result);
    return;
  }
  on.clear();
  for (const id of m.on) on.add(id);
  const key = `${m.root}\n${m.key}`;
  let h = sets.get(key);
  if (!h) {
    h = makeHandlers(m.root, { ...m.opts, features, engine });
    sets.set(key, h);
  }
  const f = (h as Record<string, unknown>)[m.method];
  void (async () => {
    try {
      if (typeof f !== "function") throw new Error(`unknown method "${m.method}"`);
      const result = await (f as (p: unknown) => Promise<unknown>)(m.params);
      port.postMessage({ t: "reply", id: m.id, result } satisfies FromWorker);
    } catch (e) {
      const err = e as Error;
      port.postMessage({ t: "reply", id: m.id, error: { message: err?.message ?? String(e), name: err?.name ?? "Error" } } satisfies FromWorker);
    }
  })();
});
