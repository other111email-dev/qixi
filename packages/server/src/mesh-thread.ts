/**
 * The thread that reads triangle files (STL, OBJ, 3MF; Niulang 0242), its own beside the STEP reader's: a file from
 * anywhere may be made to take for ever, and on a shared server someone else may have sent it. So:
 *
 * - never on the server's main thread (there is no fallback that reads here), and never in the thread STEPs wait for;
 * - one file at a time, people taking turns (turns.ts, Niulang 0253), each with a time limit (`MESH_THREAD.ms`) counted from when its turn starts: past it
 *   the thread is ended, the file is refused in words, and the next file gets a new thread;
 * - a file that runs the thread out of memory ends the thread, not the server.
 *
 * The thread keeps the one reading it made last (its bound: one, at most the largest file taken), so an import, whose
 * bytes are read before they are a file, isn't read again for the view. It ends after `MESH_THREAD.idleMs` with nothing to do.
 */
import { Worker } from "node:worker_threads";
import type { MeshBody, MeshSource } from "@qixi/step/mesh";
import { TurnOrder, whose } from "./turns.ts";

export const MESH_THREAD = {
  /** Over twice the slowest file inside the limits as measured (52 s, half a million triangles of a free shape, on a busy four-core laptop). */
  ms: 120_000,
  heapMb: 2048,
  idleMs: 20_000,
  /**
   * Files waiting whose bytes are held here: this many, and this much together (four of the largest). More are refused, to try
   * again; but someone with none waiting gets one in until there is twice that, so one person's many files don't shut out another.
   */
  waiting: 32,
  waitingBytes: 4 * 72 * 1024 * 1024,
};

/** The box of a file's numbers, mm. */
export interface MeshSize { min: [number, number, number]; max: [number, number, number] }
export interface MeshView { hash: string; bytes: number; ms: number }

export type MeshJob =
  /** `hash`: of the bytes. */
  | { kind: "read"; bytes: Uint8Array; hash: string; source: MeshSource }
  | { kind: "size"; bytes: Uint8Array; source: MeshSource }
  /** The file at `step` as a mesh file at `out`. */
  | { kind: "view"; step: string; out: string; source: MeshSource };
export type MeshReply = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string };

interface Waiting { job: MeshJob; resolve(r: unknown): void; reject(e: Error): void }
const queue = new TurnOrder<Waiting>();
let now: { id: number; w: Waiting; timer: ReturnType<typeof setTimeout> } | undefined;
let thread: Worker | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;
let nextId = 0;

function drop(t: Worker): void {
  if (thread !== t) return;
  thread = undefined;
  if (idle) clearTimeout(idle);
  idle = undefined;
  void t.terminate();
}

/** The file whose turn it is has its answer. */
function finish(settle: (w: Waiting) => void): void {
  const n = now;
  if (!n) return;
  clearTimeout(n.timer);
  now = undefined;
  settle(n.w);
  next();
}

function start(): Worker {
  const t = new Worker(new URL("./mesh-worker.ts", import.meta.url), { resourceLimits: { maxOldGenerationSizeMb: MESH_THREAD.heapMb } });
  t.on("message", (m: MeshReply) => {
    if (thread !== t || m.id !== now?.id) return;
    finish((w) => (m.ok ? w.resolve(m.result) : w.reject(new Error(m.error))));
  });
  const died = (why: string) => {
    if (thread !== t) return;
    drop(t);
    finish((w) => w.reject(new Error(why)));
  };
  t.on("error", (e: Error & { code?: string }) => died(e.code === "ERR_WORKER_OUT_OF_MEMORY" ? "Reading it takes more memory than Niulang gives a file. Reduce it first in the program it came from." : `The reader stopped: ${e.message}`));
  t.on("exit", (code) => died(`The reader stopped (exit ${code}).`));
  return t;
}

function next(): void {
  if (now) return;
  const w = queue.shift()?.item;
  if (!w) {
    queue.rest();
    const t = thread;
    if (!t) return;
    t.unref(); // idle, it never keeps a CLI or a test alive
    idle ??= setTimeout(() => drop(t), MESH_THREAD.idleMs);
    idle.unref();
    return;
  }
  if (idle) clearTimeout(idle);
  idle = undefined;
  const id = ++nextId;
  try {
    const t = (thread ??= start());
    t.ref();
    const ms = MESH_THREAD.ms;
    const timer = setTimeout(() => {
      drop(t);
      finish((x) => x.reject(new Error(`Reading it took longer than ${Math.round(ms / 1000)} s, so it was stopped. Reduce it first in the program it came from.`)));
    }, ms);
    now = { id, w, timer };
    t.postMessage({ id, ...w.job });
  } catch (e) {
    if (now) finish((x) => x.reject(e as Error));
    else { w.reject(e as Error); next(); }
  }
}

const ask = <T>(job: MeshJob): Promise<T> => new Promise<T>((resolve, reject) => {
  const who = whose();
  if (job.kind !== "view") {
    const sizes = (l: Waiting[]) => l.flatMap((w) => (w.job.kind === "view" ? [] : [w.job.bytes.length]));
    const held = sizes(queue.items()), room = sizes(queue.items(who)).length ? 1 : 2;
    if (held.length >= room * MESH_THREAD.waiting || held.reduce((s, n) => s + n, job.bytes.length) > room * MESH_THREAD.waitingBytes) {
      reject(new Error("Too many mesh files are waiting to be read. Try again in a minute."));
      return;
    }
  }
  queue.push(who, { job, resolve: resolve as (r: unknown) => void, reject });
  next();
});

/** A triangle file's bytes read whole, its faces found. */
export const readMeshInThread = (bytes: Uint8Array, hash: string, source: MeshSource): Promise<MeshBody> => ask({ kind: "read", bytes, hash, source });
/** Only its box (an STL or OBJ whose unit isn't said yet). */
export const meshSizeInThread = (bytes: Uint8Array, source: MeshSource): Promise<MeshSize> => ask({ kind: "size", bytes, source });
/** Its mesh file for the views. */
export const makeMeshView = (step: string, out: string, source: MeshSource): Promise<MeshView> => ask({ kind: "view", step, out, source });
