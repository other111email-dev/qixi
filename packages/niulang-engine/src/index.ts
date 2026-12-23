/**
 * Niulang's engine on the Qixi server (Niulang D0022, D0023): an `Engine`
 * (the interface of @niulang/core engine.ts) whose calls are requests to a
 * long-lived worker process on the server's job runner (Zhinü D0251, D0252).
 * Each call is a job in the session's job list; a crash or a kill comes back
 * as an error to the caller and the worker starts again on the next call, so
 * the session never goes down with the engine.
 *
 * Two workers (batch 41 o1, Niulang 0239 amending D0023): the WebAssembly one
 * (`occt-worker.ts`, every message) and the native one (`native/`, a C++
 * program on the same OCCT, built by `native/build.sh`), which answers only
 * the messages its `info` lists. `routedEngine` sends each message to the
 * native worker when it is built and answers that message, else to the
 * WebAssembly worker. `NIULANG_ENGINE`: "auto" (the default since batch 41 o5:
 * native when the worker is found and starts, else WebAssembly, said once in
 * the server's log), "wasm" (the way back: the native one never starts),
 * "native" (it must be there; tests and measuring).
 *
 * Why "auto" by default now (batch 41 o5): o1–o3 kept "wasm" because
 * conda-forge's OCCT carried FreeImage and libraries not on PLAN §9's allow
 * list. o4 built OCCT 8.0.1 from source without them (`build-occt.sh`), and Ben
 * allowed the one licence left, the GCC runtime exception (2026-12-22: "Yes,
 * add it"). So the source build is the one used (`build-source/`), and the
 * installed Linux Qixi carries it (`<resources>/occt-native/`).
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Engine, ENGINE_PROTOCOL_VERSION, type EngineInfo, type EngineMethod, type EngineMethods } from "@niulang/core";
import { JobError, type JobRunner, jobs as defaultJobs } from "@zhinu/server/jobs";
import { nativeBuild, nativePad } from "./native-prep.ts";

export const WASM_WORKER = fileURLToPath(new URL("./occt-worker.ts", import.meta.url));
/**
 * Where `native/build.sh` puts the native worker: on OCCT built from source (`QIXI_OCCT=source`, the default since
 * batch 41 o5), `build-source/`; `NIULANG_ENGINE_NATIVE` names another.
 */
export const NATIVE_WORKER_BUILT = fileURLToPath(new URL("../native/build-source/niulang-occt-worker", import.meta.url));
/** The worker on conda-forge's OCCT (`QIXI_OCCT=conda build.sh`, o1's build; it loads FreeImage, so never shipped). */
export const NATIVE_WORKER_BUILT_CONDA = fileURLToPath(new URL("../native/build/niulang-occt-worker", import.meta.url));

/** Where an installed Qixi carries it (`scripts/build-setup.sh`, Linux, batch 41 o3; shipped since o5). */
export function nativeWorkerPackaged(resources: string | undefined = (process as { resourcesPath?: string }).resourcesPath): string | undefined {
  return resources ? join(resources, "occt-native", "niulang-occt-worker") : undefined;
}

/**
 * The native worker's program, when there is one for this machine (Linux only so far): `NIULANG_ENGINE_NATIVE`
 * when set (it alone: a missing file there means none), else the checkout's build (`pnpm niulang native build`:
 * `build-source/`, or o1's `build/` on conda-forge's OCCT when only that one exists), else an installed Qixi's
 * packaged copy (`<resources>/occt-native/`). A fresh clone has none: WebAssembly answers.
 */
export function nativeWorkerPath(): string | undefined {
  if (process.platform !== "linux") return undefined;
  const set = process.env.NIULANG_ENGINE_NATIVE;
  if (set) return existsSync(set) ? set : undefined;
  return [NATIVE_WORKER_BUILT, NATIVE_WORKER_BUILT_CONDA, nativeWorkerPackaged()].find((p): p is string => !!p && existsSync(p));
}

export interface EngineOptions {
  /** The server's runner by default; tests pass their own. */
  runner?: JobRunner;
  /** Worker name in the session map (default "engine:wasm"). */
  name?: string;
  env?: NodeJS.ProcessEnv;
  /** How long one call may take (default 5 min; a pad takes well under a second). */
  timeoutMs?: number;
}

type CallOpts = { by?: string; label?: string; timeoutMs?: number; onProgress?: (p: { fraction?: number; text?: string }) => void };

export function wasmEngine(o: EngineOptions = {}): Engine {
  const runner = o.runner ?? defaultJobs;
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
    call<M extends EngineMethod>(method: M, params: EngineMethods[M]["params"], opts: CallOpts = {}) {
      return worker.request<EngineMethods[M]["result"]>(method, params, {
        ...(opts.by ? { by: opts.by } : {}),
        ...(opts.onProgress ? { onProgress: opts.onProgress } : {}),
        label: opts.label ?? `engine: ${method}`,
        timeoutMs: opts.timeoutMs ?? o.timeoutMs ?? 300_000,
      }).done;
    },
    close: () => worker.close(),
    closeIfIdle: () => worker.closeIfIdle(),
  };
}

/** The worker's process id while it runs (tests kill it). */
export function enginePid(runner: JobRunner = defaultJobs, name = "engine:wasm"): number | undefined {
  return runner.workerInfo().find((w) => w.name === name)?.pid;
}

/** The native worker alone (it answers only the messages its `info` lists). Linux; `native/build.sh` builds it. */
export function nativeEngine(o: EngineOptions & { path?: string } = {}): Engine {
  const runner = o.runner ?? defaultJobs;
  const path = o.path ?? nativeWorkerPath();
  if (!path) throw new Error("the native engine isn't built (pnpm niulang native build, Linux only so far)");
  const worker = runner.worker({ name: o.name ?? "engine:native", kind: "engine", command: path, args: [], env: { ...process.env, ...o.env }, readyTimeoutMs: 30_000 });
  return {
    call<M extends EngineMethod>(method: M, params: EngineMethods[M]["params"], opts: CallOpts = {}) {
      return worker.request<EngineMethods[M]["result"]>(method, params, {
        ...(opts.by ? { by: opts.by } : {}),
        ...(opts.onProgress ? { onProgress: opts.onProgress } : {}),
        label: opts.label ?? `engine: ${method}`,
        timeoutMs: opts.timeoutMs ?? o.timeoutMs ?? 300_000,
      }).done;
    },
    close: () => worker.close(),
    closeIfIdle: () => worker.closeIfIdle(),
  };
}

/** A native worker's shape id ("n1", …); the WebAssembly worker's are "s1", …. */
const isNative = (id: unknown): id is string => typeof id === "string" && /^n\d+$/.test(id);

/** A key holding one shape id: `shape`, and `body` (flatPattern's) when it is a shape id. */
const oneShapeKey = (k: string, x: unknown): x is string => typeof x === "string" && (k === "shape" || (k === "body" && /^[sn]\d+$/.test(x)));

/** Every shape id in a message's params: `shape` (a string), `body` (flatPattern's) and `shapes` (strings), at any depth. */
function shapeIds(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) for (const x of v) shapeIds(x, out);
  else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) {
      if (oneShapeKey(k, x)) out.push(x);
      else if (k === "shapes" && Array.isArray(x)) for (const s of x) if (typeof s === "string") out.push(s); else shapeIds(s, out);
      else shapeIds(x, out);
    }
  }
  return out;
}

/** The params with each shape id replaced through `to` (a copy; the caller's object is left alone). */
function withShapeIds(v: unknown, to: Map<string, string>): unknown {
  if (Array.isArray(v)) return v.map((x) => withShapeIds(x, to));
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => {
      if (oneShapeKey(k, x)) return [k, to.get(x) ?? x];
      if (k === "shapes" && Array.isArray(x)) return [k, x.map((s) => (typeof s === "string" ? (to.get(s) ?? s) : withShapeIds(s, to)))];
      return [k, withShapeIds(x, to)];
    }));
  }
  return v;
}

export interface RoutedEngine extends Engine {
  /** Which worker answered each message so far (tests and the report). */
  readonly answeredBy: Record<string, { native: number; wasm: number }>;
  /** Why recent builds stayed WebAssembly's (an op the native worker doesn't build yet, …), newest last. */
  readonly keptWasm: readonly string[];
  /** How many native shapes were loaded into the WebAssembly worker too (for a message only it answers). */
  copies(): number;
  /** Why the native worker isn't used (not built, `NIULANG_ENGINE=wasm`, it failed to start or crashed), or undefined. */
  nativeOff(): string | undefined;
}

/**
 * The engine the server uses (batch 41 o1, Niulang 0239): each message to the native worker when it answers it, else
 * to the WebAssembly one. A shape belongs to the worker that made it ("n…" native, "s…" WebAssembly).
 *
 * - **A message only the WebAssembly worker answers, on a native shape** (a STEP loaded natively, then `overlap`,
 *   `hlr`, `faceOutline`…): the STEP is loaded into the WebAssembly worker too, once per shape, and the message goes
 *   there with its id. So nothing breaks while the port is partial; o2 ports more messages and this happens less.
 *   The STEP's text is kept for that, exactly as long as its native shape: `release` and `close` drop it.
 * - **The native worker fails to start or crashes** (auto mode): it is off for this engine (`nativeOff()` says why),
 *   the call that met it is answered by the WebAssembly worker (a native shape by its kept STEP), and so is every
 *   later one. "native" mode reports the error instead.
 */
export function routedEngine(
  o: EngineOptions & { nativeName?: string; nativePath?: string; mode?: "auto" | "wasm" | "native"; log?: (line: string) => void } = {},
): RoutedEngine {
  const mode = o.mode ?? ((process.env.NIULANG_ENGINE || "auto") as "auto" | "wasm" | "native");
  if (mode !== "auto" && mode !== "wasm" && mode !== "native") throw new Error(`NIULANG_ENGINE=${mode}: one of auto, wasm, native`);
  const wasm = wasmEngine(o);
  const path = mode === "wasm" ? undefined : (o.nativePath ?? nativeWorkerPath());
  if (mode === "native" && !path) throw new Error("NIULANG_ENGINE=native: the native engine isn't built (pnpm niulang native build, Linux only so far)");
  const runner = o.runner ?? defaultJobs;
  const nativeName = o.nativeName ?? "engine:native";
  const wasmName = o.name ?? "engine:wasm";
  const native = path ? nativeEngine({ ...o, path, name: nativeName }) : undefined;
  let off: string | undefined = path ? undefined : mode === "wasm" ? "NIULANG_ENGINE=wasm" : "not built";
  /** Which worker answers, said once (o5): when the native worker answers its first `info`, or when it is off. */
  let said = false;
  const say = (line: string) => {
    if (said) return;
    said = true;
    o.log?.(line);
  };
  if (off) say(`Niulang's engine: WebAssembly (${off === "not built" ? "no native engine for this machine" : off})`);
  let methods: Promise<Set<string>> | undefined;
  /** The build steps the native worker builds (its `info().buildOps`). */
  let buildOps = new Set<string>();
  /** Why the last few builds stayed WebAssembly's (tests and the report). */
  const keptWasm: string[] = [];
  /** Each native shape's STEP, and its copy in the WebAssembly worker once one was needed. */
  const steps = new Map<string, { step: string; wasm?: Promise<string> }>();
  const answeredBy: RoutedEngine["answeredBy"] = {};
  const count = (m: string, w: "native" | "wasm") => ((answeredBy[m] ??= { native: 0, wasm: 0 })[w]++);
  let nativeStarted = false;
  let copies = 0;

  const turnOff = (why: string) => {
    off ??= why;
    say(`Niulang's engine: WebAssembly (${why})`);
    native?.close();
  };
  /** The messages the native worker answers ({} when it is off or doesn't start). */
  const nativeMethods = (): Promise<Set<string>> => {
    if (off || !native) return Promise.resolve(new Set());
    methods ??= native.call("info", {}, { label: "engine: info (native)" }).then(
      (i: EngineInfo) => {
        // A worker built before a message changed would leave out what it doesn't know, silently (a section drawn uncut,
        // Niulang 0245): off, so the WebAssembly worker answers, until it is built again.
        if (i.protocol !== ENGINE_PROTOCOL_VERSION) {
          const why = `the native engine speaks protocol ${i.protocol}, this Niulang ${ENGINE_PROTOCOL_VERSION}: build it again (pnpm niulang native build)`;
          if (mode === "native") throw new Error(why);
          turnOff(why);
          return new Set<string>();
        }
        nativeStarted = true;
        say(`Niulang's engine: native (${i.build}, ${path})`);
        buildOps = new Set(i.buildOps ?? []);
        return new Set(i.methods ?? []);
      },
      (e: Error) => {
        if (mode === "native") throw e;
        turnOff(`the native engine didn't start: ${e.message}`);
        return new Set<string>();
      },
    );
    return methods;
  };
  /**
   * A native shape's copy in the WebAssembly worker (loaded from its STEP the first time it is needed there). A shape
   * the native worker built (no STEP of its own) is written out by it first (`exportStep`), when it can.
   */
  const inWasm = (id: string, opts: CallOpts): Promise<string> => {
    let s = steps.get(id);
    if (!s && built.has(id) && native && !off) {
      const step = native.call("exportStep", { shape: id }, { ...(opts.by ? { by: opts.by } : {}), label: `engine: exportStep ${id} for the WebAssembly engine` }).then((r) => r.step);
      s = { step: "", wasm: step.then((t) => wasm.call("load", { step: t }, { ...(opts.by ? { by: opts.by } : {}), label: `engine: load ${id} for the WebAssembly engine` })).then((r) => r.shape) };
      copies++;
      steps.set(id, s);
      return s.wasm!;
    }
    if (!s) return Promise.reject(new Error(`unknown shape ${id} (released, or the engine restarted since it was made)`));
    if (!s.wasm) copies++;
    s.wasm ??= wasm.call("load", { step: s.step }, { ...(opts.by ? { by: opts.by } : {}), label: `engine: load ${id} for the WebAssembly engine` }).then((r) => r.shape);
    return s.wasm;
  };
  /** Native shapes the native worker built (`build`, `pad`): no STEP of their own. */
  const built = new Set<string>();
  /** A message to the WebAssembly worker, its native shapes swapped for their WebAssembly copies. */
  const toWasm = async (method: EngineMethod, params: unknown, opts: CallOpts): Promise<unknown> => {
    const ids = shapeIds(params).filter(isNative);
    if (!ids.length) return wasm.call(method, params as never, opts);
    const to = new Map<string, string>();
    for (const id of new Set(ids)) to.set(id, await inWasm(id, opts));
    return wasm.call(method, withShapeIds(params, to) as never, opts);
  };

  async function call(method: EngineMethod, params: unknown, opts: CallOpts = {}): Promise<unknown> {
    if (method === "release") {
      // Each worker releases its own; a native shape's WebAssembly copy goes too.
      const ids = ((params as { shapes?: string[] }).shapes ?? []).filter((x) => typeof x === "string");
      const mine = ids.filter(isNative), theirs = ids.filter((x) => !isNative(x));
      const twins: string[] = [];
      let held = 0;
      for (const id of mine) {
        const s = steps.get(id);
        steps.delete(id);
        const wasBuilt = built.delete(id);
        if (s || wasBuilt) held++;
        if (s?.wasm) twins.push(await s.wasm.catch(() => ""));
      }
      let released = 0;
      // Native off (it died): its shapes live on only as their WebAssembly copies, released below; each counts once.
      if (mine.length && native && !off) released += (await native.call("release", { shapes: mine }, opts).catch(() => ({ released: 0 }))).released;
      else released += held;
      const w = [...theirs, ...twins.filter(Boolean)];
      if (w.length) released += (await wasm.call("release", { shapes: w }, opts)).released - twins.filter(Boolean).length;
      count(method, mine.length && !theirs.length ? "native" : "wasm");
      return { released };
    }
    if (method === "shapes" || method === "forget") {
      // Both workers' (each only if it runs: asking must not start it, o2; a stopped or crashed worker holds nothing).
      const ws = runner.workerInfo().find((x) => x.name === wasmName)?.state;
      const w = ws === "ready" || ws === "starting" ? ((await wasm.call(method, {} as never, opts)) as Record<string, number>) : {};
      const n = nativeStarted && !off && native ? ((await native.call(method, {} as never, opts).catch(() => ({}))) as Record<string, number>) : {};
      count(method, "wasm");
      const k = method === "shapes" ? "count" : "forgotten";
      return { [k]: (w[k] ?? 0) + (n[k] ?? 0) - (method === "shapes" ? [...steps.values()].filter((s) => s.wasm).length : 0) };
    }
    // Died between calls (killed, out of memory): the runner would start it again on the next call, without the
    // shapes it held, so it is off now, the same as dying during a call.
    const ni = native && !off ? runner.workerInfo().find((x) => x.name === nativeName) : undefined;
    if (ni?.state === "crashed") {
      if (mode === "native") throw new Error(`the native engine stopped: ${ni.lastError ?? "crashed"}`);
      turnOff(`the native engine stopped: ${ni.lastError ?? "crashed"}`);
    }
    const ids = shapeIds(params);
    const onWasm = ids.some((x) => !isNative(x));
    let can = !onWasm && (await nativeMethods()).has(method) && !off;
    // A build or a pad goes with its sketches worked out here (native-prep.ts), and only when every step is one the
    // native worker builds; otherwise the whole build is WebAssembly's.
    let sent: unknown = params;
    if (can && method === "build") {
      const nb = nativeBuild(params as EngineMethods["build"]["params"], buildOps);
      if ("why" in nb) {
        can = false;
        keptWasm.push(nb.why);
        if (keptWasm.length > 20) keptWasm.shift();
      } else sent = nb.params;
    } else if (can && method === "pad") sent = nativePad(params as EngineMethods["pad"]["params"]);
    if (!can) {
      count(method, "wasm");
      return toWasm(method, params, opts);
    }
    try {
      const r = await native!.call(method, sent as never, opts);
      count(method, "native");
      if (method === "load") steps.set((r as { shape: string }).shape, { step: (params as { step: string }).step });
      if ((method === "build" || method === "pad" || method === "routeSweep") && typeof (r as { shape?: unknown }).shape === "string") built.add((r as { shape: string }).shape);
      return r;
    } catch (e) {
      // The worker died (not an error answer such as "no solid in this STEP"): off, and this call goes to WebAssembly.
      if (mode !== "auto" || !(e instanceof JobError) || (e.reason !== "crashed" && e.reason !== "timeout")) {
        if (!(e instanceof JobError) || (e.reason !== "crashed" && e.reason !== "timeout")) count(method, "native"); // an answer, in words
        throw e;
      }
      turnOff(`the native engine stopped: ${e.message}`);
      count(method, "wasm");
      return toWasm(method, params, opts);
    }
  }

  return {
    call: call as Engine["call"],
    answeredBy,
    keptWasm,
    copies: () => copies,
    nativeOff: () => off,
    close: () => {
      wasm.close();
      native?.close();
      steps.clear();
      built.clear();
      methods = undefined;
      nativeStarted = false;
    },
    closeIfIdle: () => {
      const a = wasm.closeIfIdle?.() ?? false;
      const b = native?.closeIfIdle?.() ?? true;
      // The shapes went with the worker that held them: a native shape with the native worker while it is on, with
      // its WebAssembly copy once it is off.
      if (off ? a : b) {
        steps.clear();
        built.clear();
      }
      if (b) {
        methods = undefined;
        nativeStarted = false;
      }
      return a && b;
    },
  };
}

let shared: Engine | undefined;
/**
 * One engine per server process (`routedEngine`: native for what it answers when the worker is found and starts,
 * WebAssembly otherwise; NIULANG_ENGINE=wasm for WebAssembly only). Which one is said once in the server's log.
 */
export function serverEngine(): Engine {
  shared ??= routedEngine({ log: (line) => (process.env.VITEST ? undefined : console.log(line)) });
  return shared;
}

export { BRACKET_SKETCHES, bracketFreecadScript, bracketSteps, CORNERS } from "./test-bracket.ts";
export { type FreecadView, freecadAvailable, freecadRead, freecadRun } from "./freecad-oracle.ts";
export { bladeB, HINGE, PIVOT } from "./test-hinge.ts";
export { editMesh, lookAtMesh, MESH_EDIT_TRIANGLES, MESH_THIN_TRIANGLES, type MeshAct, type MeshEditOp, type MeshFound } from "./mesh-edit.ts";
export { sizeUp } from "./mesh-mend.ts";
