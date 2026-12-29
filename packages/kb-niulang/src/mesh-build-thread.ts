/**
 * A mesh body built off the server's thread (batch 44 M, Niulang 0253). Finding the named faces again on a large mesh lays one
 * face over another, thousands of triangles each: that held everyone else's calls for seconds. One build has one thread
 * (mesh-build-worker.ts) to itself; this side only passes on what it asks for: the engine, the file reader's thread, the
 * cutting's thread, each with its own queue and limits. What is large lies in memory the threads share.
 *
 * - `threads` builds at once, people taking turns (@zhinu/server turns.ts); one person has at most `each`, so one person's
 *   long builds leave a thread for others.
 * - A build whose own work, waiting for others not counted, takes over `ms` at a stretch is stopped, and only that one.
 * - Memory: `heapMb` a thread; past it the thread ends, not the server.
 * - What a stopped build still held in the engine is let go (its own thread would have done it).
 * - A thread with nothing to do is kept `idleMs` for the next build (starting one takes about a second), then ended.
 */
import { Worker } from "node:worker_threads";
import type { Engine } from "@niulang/core";
import { editMesh, type MeshEditOp, type Triangles } from "@niulang/engine";
import type { MeshSource } from "@zhinu/server/mesh-source";
import { asPerson, Turns, whose } from "@zhinu/server/turns";
import type { MeshBuildInput, MeshBuildOutput } from "./mesh-build.ts";
import { readMeshBytes } from "./step.ts";

export const MESH_BUILD = { threads: 3, each: 2, ms: 60_000, heapMb: 1024, idleMs: 20_000 };

type Other = ReturnType<MeshBuildInput["other"]>;
export type ToBuild =
  | { t: "build"; input: Omit<MeshBuildInput, "other" | "onProgress"> & { others: Record<string, Other> } }
  | { t: "answer"; id: number; result?: unknown; error?: string };
export type FromBuild =
  | { t: "ask"; id: number; ask: { what: "engine"; method: string; params: unknown; opts: { by?: string; label?: string } } | { what: "read"; bytes: Uint8Array; source: MeshSource; hash: string } | { what: "edit"; base: Triangles; ops: MeshEditOp[] } }
  | { t: "progress"; p: { fraction?: number; text?: string } }
  | { t: "done"; result: MeshBuildOutput }
  | { t: "failed"; error: string };

const turns = new Turns({ at: MESH_BUILD.threads, each: MESH_BUILD.each });
/** Threads with nothing to do, each with the clock that ends it. */
const idle: { w: Worker; ends: ReturnType<typeof setTimeout> }[] = [];
/** For the tests of its bounds: threads started, and those there are now. */
export const meshBuildThreads = { started: 0, now: 0 };
/** Resolves when a thread is gone. */
const goneNext = () => new Promise<void>((ok) => { gones.push(ok); });
const gones: (() => void)[] = [];

function thread(): Worker {
  const free = idle.pop();
  if (free) {
    clearTimeout(free.ends);
    free.w.removeAllListeners("message");
    free.w.ref();
    return free.w;
  }
  const w = new Worker(new URL("./mesh-build-worker.ts", import.meta.url), { name: "mesh-build", resourceLimits: { maxOldGenerationSizeMb: MESH_BUILD.heapMb } });
  meshBuildThreads.started++;
  meshBuildThreads.now++;
  w.on("exit", () => {
    meshBuildThreads.now--;
    const i = idle.findIndex((x) => x.w === w);
    if (i >= 0) clearTimeout(idle.splice(i, 1)[0]!.ends);
    for (const f of gones.splice(0)) f();
  });
  w.on("error", () => undefined); // an idle one that fails is only gone; a working one's is heard below
  return w;
}
function rest(w: Worker): void {
  w.unref(); // idle, it never keeps a CLI or a test alive
  const ends = setTimeout(() => {
    idle.splice(idle.findIndex((x) => x.w === w), 1); // before it ends, or a build would be given a thread that is ending
    void w.terminate();
  }, MESH_BUILD.idleMs);
  ends.unref();
  idle.push({ w, ends });
}

export function buildMeshInThread(engine: Engine, o: Omit<MeshBuildInput, "other"> & { others: Record<string, Other> }): Promise<MeshBuildOutput> {
  return turns.run(async () => {
    // A thread told to end still has its memory until it is gone, so it counts: wait for it rather than have one more.
    while (!idle.length && meshBuildThreads.now >= MESH_BUILD.threads) await goneNext();
    return once(engine, o);
  });
}

function once(engine: Engine, { onProgress, ...input }: Omit<MeshBuildInput, "other"> & { others: Record<string, Other> }): Promise<MeshBuildOutput> {
  return new Promise((resolve, reject) => {
    const w = thread(), who = whose();
    /** Shapes it holds in the engine: it lets them go itself, unless its thread is ended before it could. */
    const held = new Set<string>();
    const letGo = (shapes: string[]) => { if (shapes.length) void engine.call("release", { shapes }, { by: input.by, label: "shapes of a stopped mesh build" }).catch(() => undefined); };
    let over = false, out = 0, clock: ReturnType<typeof setTimeout> | undefined;
    const end = (keep: boolean, f: () => void) => {
      if (over) return;
      over = true;
      clearTimeout(clock);
      w.off("error", failed);
      w.off("exit", gone);
      w.removeAllListeners("message");
      if (keep) rest(w);
      else void w.terminate();
      letGo([...held]);
      f();
    };
    const failed = (e: Error & { code?: string }) => end(false, () => reject(new Error(e.code === "ERR_WORKER_OUT_OF_MEMORY" ? "working on the mesh takes more memory than Niulang gives it. Make its triangles fewer first (Fewer triangles)" : `working on the mesh failed: ${e.message}`)));
    const gone = (code: number) => end(false, () => reject(new Error(`working on the mesh stopped (exit ${code})`)));
    /** Its own work counts, not what it waits for. */
    const watch = () => {
      clearTimeout(clock);
      if (!out && !over) clock = setTimeout(() => end(false, () => reject(new Error(`finding the mesh's faces again took over ${Math.round(MESH_BUILD.ms / 1000)} s and was stopped. Make its triangles fewer first (Fewer triangles)`))), MESH_BUILD.ms);
    };
    const fromEngine = async (a: { method: string; params: unknown; opts: { by?: string; label?: string } }): Promise<unknown> => {
      if (a.method === "release") for (const s of (a.params as { shapes: string[] }).shapes) held.delete(s);
      const r: unknown = await engine.call(a.method as never, a.params as never, a.opts), shape = (r as { shape?: unknown } | undefined)?.shape;
      if (typeof shape === "string") { if (over) letGo([shape]); else held.add(shape); }
      return r;
    };
    const answer = async (a: Extract<FromBuild, { t: "ask" }>["ask"]): Promise<unknown> =>
      a.what === "engine" ? fromEngine(a) : a.what === "read" ? readMeshBytes(a.bytes, a.source, a.hash) : editMesh(a.base, a.ops);
    w.on("message", (m: FromBuild) => {
      if (over) return;
      if (m.t === "progress") onProgress?.(m.p);
      else if (m.t === "done") end(true, () => resolve(m.result));
      else if (m.t === "failed") end(true, () => reject(new Error(m.error)));
      else {
        out++;
        watch();
        // For whom, said again: a thread's messages arrive as the work of whoever it was started for.
        void asPerson(who, () => answer(m.ask)).then((result) => ({ result }), (e: Error) => ({ error: e.message })).then((r) => {
          if (over) return;
          out--;
          w.postMessage({ t: "answer", id: m.id, ...r } satisfies ToBuild);
          watch();
        });
      }
    });
    w.on("error", failed);
    w.on("exit", gone);
    watch();
    w.postMessage({ t: "build", input } satisfies ToBuild);
  });
}
