/**
 * STEP in Node: read a file with occt-import-js (OpenCascade in WebAssembly,
 * LGPL-2.1, a separate library as Zhinü D0066 uses it) into meshes with their
 * B-rep face ranges, then fit the faces (@niulang/core faces.ts). Cached by
 * the file's hash, so a server answering many calls reads each STEP once.
 *
 * Off the main thread (batch 34 e1, Niulang D0232): reading a STEP is one long synchronous WebAssembly call (2 s for
 * the floss pick on a busy laptop), which held the whole Qixi server: the Open… dialog's folder listing waited behind a
 * drawing (Ben, 2026-12-12: "perhaps because i was having niulang do a 2d drawing, but the slowness still worth
 * checking"). So the read and the face fit run in one worker thread (step-worker.ts), the same code as before; the
 * cache stays here. If the worker can't start or dies, the read runs here as it used to (NIULANG_STEP_IN_THREAD=1
 * forces that).
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { Worker } from "node:worker_threads";
import { type FaceFit, fitFaces, type StepMesh } from "@niulang/core";
import { type MeshBody, type MeshSource, meshSourceOf, readMeshInThread } from "@zhinu/server/mesh-source";

interface OcctResult {
  success: boolean;
  root: unknown;
  meshes: StepMesh[];
}
type Occt = { ReadStepFile(data: Uint8Array, params: unknown): OcctResult };

let occt: Promise<Occt> | undefined;
/** Load the STEP reader once (≈ 7.6 MB of WebAssembly, from node_modules, never the network). */
export function loadOcct(): Promise<Occt> {
  occt ??= (() => {
    const require = createRequire(import.meta.url);
    const init = require("occt-import-js") as () => Promise<Occt>;
    return init();
  })();
  return occt;
}

export interface ReadStep {
  hash: string;
  meshes: StepMesh[];
  faces: FaceFit[];
  /** The file is a mesh (STL, OBJ, 3MF; Niulang 0242): its triangles, whether it is closed, its volume. */
  about?: MeshBody["about"];
}
type Parsed = Omit<ReadStep, "hash">;

export const hashBytes = (b: Uint8Array) => createHash("sha256").update(b).digest("hex").slice(0, 16);

/**
 * What was read, by the file's hash (and a mesh's unit). Bounded twice, oldest out: 32 files, and their arrays together
 * `CACHE_BYTES` (a mesh of the largest size taken, half a million triangles, is 12 to 40 MB; before Niulang 0242 only the count bounded it, and 32
 * of those would be over 1 GB). The one just read always stays. Safe to drop: read again.
 */
const cache = new Map<string, ReadStep>();
export const CACHE_FILES = 32;
export const CACHE_BYTES = 256 * 1024 * 1024;
const bytesOf = (r: Pick<ReadStep, "meshes">) => r.meshes.reduce((s, m) => s + [m.attributes.position.array, m.attributes.normal?.array, m.index.array].reduce<number>((n, a) => n + (a ? ((a as Partial<Float32Array>).byteLength ?? 8 * a.length) : 0), 0), 0);
export function keepRead(c: Map<string, ReadStep>, key: string, r: ReadStep, maxFiles = CACHE_FILES, maxBytes = CACHE_BYTES): void {
  c.set(key, r);
  let total = [...c.values()].reduce((s, x) => s + bytesOf(x), 0);
  for (const [k, x] of c) {
    if (k === key || (c.size <= maxFiles && total <= maxBytes)) break;
    total -= bytesOf(x);
    c.delete(k);
  }
}

/** The read itself, on whichever thread calls it (the worker, or here as the fallback). */
export async function parseStep(bytes: Uint8Array): Promise<Parsed> {
  const o = await loadOcct();
  const r = o.ReadStepFile(bytes, null);
  if (!r.success) throw new Error("occt-import-js could not read this STEP file");
  return { meshes: r.meshes, faces: fitFaces(r.meshes) };
}

type Reply = ({ id: number; ok: true } & Parsed) | { id: number; ok: false; error: string };
let worker: Worker | undefined;
let nextId = 0;
const pending = new Map<number, { resolve(r: Parsed): void; reject(e: Error): void }>();
/** Set once the worker failed to start (or died before its first answer): later reads run here without trying again. */
let noWorker = false;
/** The worker answered at least once: it loads on this host, so a later death is the file's doing, not the host's. */
let answered = false;
/** Reads each thread did (batch 35 r1, batch 34 review E #3): the test proves the worker read, not this thread. */
const reads = { worker: 0, here: 0 };
/** How many STEP reads the worker and this thread did since the process started (for tests and the job list). */
export const stepReads = (): Readonly<{ worker: number; here: number }> => ({ ...reads });
/** Why a worker that never answered stopped: the reads it held run here instead (batch 34 review, chain E #2). */
class WorkerDidNotStart extends Error {}

function dropWorker(w: Worker, why: Error) {
  if (worker !== w) return;
  worker = undefined;
  if (!answered) noWorker = true;
  const err = answered ? why : new WorkerDidNotStart(why.message);
  for (const p of pending.values()) p.reject(err);
  pending.clear();
}

function stepWorker(): Worker | undefined {
  if (worker || noWorker) return worker;
  try {
    // Bounded like the board worker: a STEP that needs more memory stops the worker, not the server.
    const w = new Worker(new URL("./step-worker.ts", import.meta.url), { resourceLimits: { maxOldGenerationSizeMb: 2048 } });
    w.on("message", (m: Reply) => {
      answered = true;
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      if (m.ok) (reads.worker++, p.resolve({ meshes: m.meshes, faces: m.faces }));
      else p.reject(new Error(m.error));
      // Idle, it never keeps a CLI or a test process alive.
      if (!pending.size) w.unref();
    });
    w.on("error", (e) => dropWorker(w, e instanceof Error ? e : new Error(String(e))));
    w.on("exit", (code) => dropWorker(w, new Error(`the STEP reader stopped (exit ${code})`)));
    w.unref();
    worker = w;
  } catch {
    noWorker = true;
  }
  return worker;
}

/** In the worker if there is one; a worker that died mid-read is not retried, the read runs here. */
async function parseOffThread(bytes: Uint8Array): Promise<Parsed> {
  const w = process.env.NIULANG_STEP_IN_THREAD === "1" ? undefined : stepWorker();
  const here = () => (reads.here++, parseStep(bytes));
  if (!w) return here();
  const id = ++nextId;
  const copy = bytes.slice();
  try {
    return await new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      w.ref();
      w.postMessage({ id, bytes: copy }, [copy.buffer]);
    });
  } catch (e) {
    // Only a worker that never started hands its reads back to this thread. A STEP that made a working reader fail,
    // throw or die (out of memory, an abort) is the file's doing: reading it here would block or crash the server,
    // the very thing the worker is for (batch 34 review, chain E #1). Say so instead.
    if (e instanceof WorkerDidNotStart) return here();
    throw e;
  }
}

/** A triangle file (Niulang 0242): in its own thread, with a time limit; its faces come fitted. */
async function parseMesh(bytes: Uint8Array, hash: string, source: MeshSource): Promise<Parsed> {
  const b = await readMeshInThread(bytes, hash, source);
  return { meshes: b.meshes, faces: fitFaces(b.meshes), about: b.about };
}

const inflight = new Map<string, Promise<ReadStep>>();

/** Read and fit a STEP (bytes or a path), or a mesh by its path (Niulang 0242). Same tessellation settings every time, so face numbering is stable for one file. */
export async function readStep(src: string | Uint8Array): Promise<ReadStep> {
  const bytes = typeof src === "string" ? new Uint8Array(readFileSync(src)) : src;
  return read(bytes, typeof src === "string" ? meshSourceOf(src) : undefined);
}

/** A mesh's bytes before they are a file in the knowledge base (the import). */
export const readMeshBytes = (bytes: Uint8Array, source: MeshSource): Promise<ReadStep> => read(bytes, source);

async function read(bytes: Uint8Array, source?: MeshSource): Promise<ReadStep> {
  const hash = hashBytes(bytes);
  const key = source ? `${hash} ${source.format} ${source.unit ?? ""}` : hash;
  const hit = cache.get(key);
  if (hit) return hit;
  // The same file asked twice at once (Promise.all over bodies) is read once.
  const going = inflight.get(key);
  if (going) return going;
  const p = (source ? parseMesh(bytes, hash, source) : parseOffThread(bytes)).then((r) => {
    const out: ReadStep = { hash, ...r };
    keepRead(cache, key, out);
    return out;
  });
  inflight.set(key, p);
  try {
    return await p;
  } finally {
    inflight.delete(key);
  }
}
