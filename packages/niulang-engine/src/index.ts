/**
 * Niulang's engine on the Qixi server (Niulang D0022, D0023): an `Engine`
 * (the interface of @niulang/core engine.ts) whose calls are requests to a
 * long-lived worker process on the server's job runner (Zhinü D0251, D0252).
 * Each call is a job in the session's job list; a crash or a kill comes back
 * as an error to the caller and the worker starts again on the next call, so
 * the session never goes down with the engine.
 *
 * Which engine: `NIULANG_ENGINE` (default "wasm"). Only the WebAssembly one
 * exists; a native worker later is another `command` speaking the same
 * messages (D0023 "Native later").
 */
import { fileURLToPath } from "node:url";
import type { Engine, EngineMethod, EngineMethods } from "@niulang/core";
import { type JobRunner, jobs as defaultJobs } from "@zhinu/server/jobs";

export const WASM_WORKER = fileURLToPath(new URL("./occt-worker.ts", import.meta.url));

export interface EngineOptions {
  /** The server's runner by default; tests pass their own. */
  runner?: JobRunner;
  /** Worker name in the session map (default "engine:wasm"). */
  name?: string;
  env?: NodeJS.ProcessEnv;
  /** How long one call may take (default 5 min; a pad takes well under a second). */
  timeoutMs?: number;
}

export function wasmEngine(o: EngineOptions = {}): Engine {
  const runner = o.runner ?? defaultJobs;
  const which = process.env.NIULANG_ENGINE ?? "wasm";
  if (which !== "wasm") throw new Error(`NIULANG_ENGINE=${which}: only the WebAssembly engine ("wasm") exists so far`);
  const worker = runner.worker({
    name: o.name ?? "engine:wasm",
    kind: "engine",
    command: process.execPath,
    // Node runs the worker's TypeScript directly (type stripping, Node 24); quiet its warning in the worker's stderr.
    args: ["--no-warnings", WASM_WORKER],
    env: { ...process.env, ...o.env },
    readyTimeoutMs: 60_000,
  });
  return {
    call<M extends EngineMethod>(method: M, params: EngineMethods[M]["params"], opts: { by?: string; label?: string; timeoutMs?: number; onProgress?: (p: { fraction?: number; text?: string }) => void } = {}) {
      return worker.request<EngineMethods[M]["result"]>(method, params, {
        ...(opts.by ? { by: opts.by } : {}),
        ...(opts.onProgress ? { onProgress: opts.onProgress } : {}),
        label: opts.label ?? `engine: ${method}`,
        timeoutMs: opts.timeoutMs ?? o.timeoutMs ?? 300_000,
      }).done;
    },
    close: () => worker.close(),
  };
}

/** The worker's process id while it runs (tests kill it). */
export function enginePid(runner: JobRunner = defaultJobs, name = "engine:wasm"): number | undefined {
  return runner.workerInfo().find((w) => w.name === name)?.pid;
}

let shared: Engine | undefined;
/** One engine per server process. */
export function serverEngine(): Engine {
  shared ??= wasmEngine();
  return shared;
}

export { BRACKET_SKETCHES, bracketFreecadScript, bracketSteps, CORNERS } from "./test-bracket.ts";
export { type FreecadView, freecadAvailable, freecadRead, freecadRun } from "./freecad-oracle.ts";
export { bladeB, HINGE, PIVOT } from "./test-hinge.ts";
