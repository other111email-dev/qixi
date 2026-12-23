/**
 * A mesh for every STEP a page shows, made once on the server (batch 41 m1, Niulang 0238 amending D0113). The pages
 * draw only meshes: they never download occt-import-js (7.6 MB of WebAssembly) nor read a STEP on their own thread.
 *
 * - **What:** `@qixi/step` `readStep` (occt-import-js, the same reading and settings the pages used) kept as an
 *   `NLMESH2` file (packages/step/src/mesh-file.ts): every mesh, its B-rep face ranges, colours and the STEP's tree.
 * - **Where it runs:** a worker thread (`step-mesh-worker.ts`), never the server's main thread; one mesh at a time, in
 *   order. The thread ends when it has had nothing to do for `IDLE_MS`, so its WebAssembly memory goes with it.
 * - **Where it goes:** a STEP in a knowledge base gets `<step>.mesh` beside it (D0113: derived, deleted with its STEP;
 *   `zhinu kb check` lists one without its STEP, `--fix` removes it). A STEP elsewhere (KiCad's 3D models, a board's
 *   files in its KiCad project) gets `<cache>/meshes/<hash>.mesh` (`ZHINU_CACHE_DIR`, else `$XDG_CACHE_HOME/zhinu`,
 *   else `~/.cache/zhinu`).
 * - **Keyed by the STEP's hash** (sha256, first 16 hex, as body records' `stepHash`): a mesh whose hash or reader isn't
 *   the STEP's now is made again, so a changed STEP never shows an old shape.
 * - A triangle file (STL, OBJ, 3MF; Niulang 0242) gets one too, made in a thread of its own (mesh-thread.ts).
 *
 * `QIXI_STEP_MESHES=0` turns it off: only the engine's meshes of built bodies are used, as before batch 41.
 *
 * The cache rule (docs/batch-41.md, Items) for `<cache>/meshes/`: bounded by `MESH_CACHE_MAX_BYTES` (oldest used
 * first out, checked after each mesh made there); safe to delete at any time (made again on the next view).
 */
import { createHash } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readSync, rmSync, statSync, utimesSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { Worker } from "node:worker_threads";
import { MESH_READER, meshHeader, STEP_MESH_SUFFIX } from "@qixi/step";
import { meshReader, type MeshSource } from "@qixi/step/mesh";
import { meshSourceOf } from "./mesh-source.ts";
import { makeMeshView } from "./mesh-thread.ts";

/** The STEP's hash as body records keep it (`stepHash`): sha256, the first 16 hex digits. */
export const stepHashOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);

/**
 * Bound of `<cache>/meshes/` (bytes), oldest used first out. Measured (batch 41 m1 report): 43 of KiCad 9's 7,237 STEP
 * models, spread over their sizes, gave meshes of 119 KB median, 285 KB mean, 3.1 MB the largest (a third of their STEPs'
 * bytes). 256 MB keeps ~900 models at that mean (~2,200 at the median): the distinct models of several large boards, so
 * switching between a few boards doesn't make them again. A choice from that measurement, not a tuned limit.
 */
export const MESH_CACHE_MAX_BYTES = 256 * 1024 * 1024;
/** How long the worker thread waits for more work before it ends (a page asks for a board's models one by one). */
export const IDLE_MS = 20_000;

export function meshCacheDir(): string {
  return join(process.env.ZHINU_CACHE_DIR ?? join(process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache"), "zhinu"), "meshes");
}

/** Where a STEP's mesh goes: beside it in a knowledge base (`kbRoot`), else in the cache by hash. */
export function meshFileFor(stepAbs: string, hash: string, kbRoot?: string): string {
  if (kbRoot) {
    const r = relative(resolve(kbRoot), resolve(stepAbs));
    if (r && !r.startsWith("..") && !r.startsWith(sep) && !/^[A-Za-z]:/.test(r)) return `${stepAbs}${STEP_MESH_SUFFIX}`;
  }
  return join(meshCacheDir(), `${hash}${STEP_MESH_SUFFIX}`);
}

// Hashes by path, size and modification time, so asking again costs a stat, not a read. Bounded: the oldest out.
const HASHES_MAX = 2048;
const hashes = new Map<string, { stamp: string; hash: string }>();
/**
 * A file changed this recently may change again within one tick of the file system's clock and keep its size and times
 * (git's racy-clean rule, as kb-host and the kept knowledge base do): its hash isn't kept (batch 41 rn), so a STEP
 * rewritten at once with the same size (an edit changing only digits) never keeps the old hash, nor the old mesh.
 */
const RACY_MS = 2000;
/** The STEP's hash, read again only when its size, times or inode changed (or it changed just now). */
export function stepFileHash(abs: string): string {
  const st = statSync(abs);
  const stamp = `${st.size} ${st.mtimeMs} ${st.ctimeMs} ${st.ino}`;
  const had = hashes.get(abs);
  if (had && had.stamp === stamp) return had.hash;
  const fd = openSync(abs, "r");
  const h = createHash("sha256");
  try {
    const buf = Buffer.alloc(1 << 20);
    for (let n; (n = readSync(fd, buf, 0, buf.length, null)) > 0; ) h.update(buf.subarray(0, n));
  } finally {
    closeSync(fd);
  }
  const hash = h.digest("hex").slice(0, 16);
  hashes.delete(abs);
  if (Date.now() - Math.max(st.mtimeMs, st.ctimeMs) < RACY_MS) return hash;
  hashes.set(abs, { stamp, hash });
  if (hashes.size > HASHES_MAX) hashes.delete(hashes.keys().next().value!);
  return hash;
}

/** The hash a mesh file says it was made from, and how (its header only: a few hundred bytes read). */
export function meshFileHeader(file: string): ReturnType<typeof meshHeader> {
  let fd: number;
  try {
    fd = openSync(file, "r");
  } catch {
    return undefined;
  }
  try {
    const head = Buffer.alloc(12);
    if (readSync(fd, head, 0, 12, 0) < 12) return undefined;
    const n = head.readUInt32LE(8);
    if (n > 64 << 20) return undefined;
    const all = Buffer.alloc(12 + n);
    head.copy(all);
    if (readSync(fd, all, 12, n, 12) < n) return undefined;
    return meshHeader(new Uint8Array(all.buffer, all.byteOffset, all.byteLength));
  } finally {
    closeSync(fd);
  }
}

/** Is this mesh file the one for this STEP hash (any reader for an engine's NLMESH1, this server's for NLMESH2)? */
export function meshIsCurrent(file: string, hash: string, source?: MeshSource): boolean {
  const h = meshFileHeader(file);
  // A triangle file (Niulang 0242): only its own reader's mesh, with the unit it is read in now.
  if (source) return !!h && h.stepHash === hash && h.reader === meshReader(source);
  return !!h && h.stepHash === hash && (h.version === 1 || h.reader === MESH_READER);
}

export interface MeshMade {
  /** The STEP's hash, which the mesh carries. */
  hash: string;
  /** The mesh file (absolute). */
  file: string;
  /** Made now (false: it was there). */
  made: boolean;
}

interface Job { id: number; step: string; out: string; hash: string }
type Reply = { id: number; ok: true; hash: string; bytes: number; ms: number } | { id: number; ok: false; error: string };

let worker: Worker | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;
let nextId = 0;
const pending = new Map<number, { resolve(r: { hash: string; bytes: number; ms: number }): void; reject(e: Error): void }>();
const inflight = new Map<string, Promise<MeshMade>>();
/** Meshes made since the process started (for tests and reports). */
const counts = { made: 0, reused: 0, failed: 0 };
export const meshCounts = () => ({ ...counts, threadRunning: !!worker });

function stopWorker(w: Worker, why?: Error) {
  if (worker !== w) return;
  worker = undefined;
  if (idle) clearTimeout(idle);
  idle = undefined;
  for (const p of pending.values()) p.reject(why ?? new Error("the mesh worker stopped"));
  pending.clear();
}

function meshWorker(): Worker {
  if (worker) return worker;
  // Bounded like the STEP reader (packages/kb-niulang/src/step.ts): a STEP that needs more stops the thread, not the server.
  const w = new Worker(new URL("./step-mesh-worker.ts", import.meta.url), { resourceLimits: { maxOldGenerationSizeMb: 2048 } });
  w.on("message", (m: Reply) => {
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.ok) p.resolve({ hash: m.hash, bytes: m.bytes, ms: m.ms });
    else p.reject(new Error(m.error));
    if (!pending.size) {
      w.unref(); // idle, it never keeps a CLI or a test alive
      idle = setTimeout(() => {
        if (!pending.size && worker === w) {
          stopWorker(w);
          void w.terminate();
        }
      }, IDLE_MS);
      idle.unref();
    }
  });
  w.on("error", (e) => stopWorker(w, e instanceof Error ? e : new Error(String(e))));
  w.on("exit", (code) => stopWorker(w, new Error(`the mesh worker stopped (exit ${code})`)));
  w.unref();
  worker = w;
  return w;
}

function runJob(step: string, out: string, hash: string): Promise<{ hash: string; bytes: number; ms: number }> {
  const w = meshWorker();
  if (idle) clearTimeout(idle);
  idle = undefined;
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    w.ref();
    w.postMessage({ id, step, out, hash } satisfies Job);
  });
}

/**
 * The STEP's mesh, made in the worker thread if it isn't there (or is for another hash). The same STEP asked twice at
 * once is made once. `kbRoot`: the knowledge base the STEP may be in (its mesh then goes beside it).
 */
export function ensureStepMesh(stepAbs: string, opts: { kbRoot?: string } = {}): Promise<MeshMade> {
  let hash: string;
  try {
    hash = stepFileHash(stepAbs);
  } catch (e) {
    return Promise.reject(e);
  }
  const file = meshFileFor(stepAbs, hash, opts.kbRoot);
  const source = meshSourceOf(stepAbs);
  const key = `${file}\0${hash}\0${source?.unit ?? ""}`;
  const had = inflight.get(key);
  if (had) return had;
  if (process.env.QIXI_STEP_MESHES === "0" && !source) { // a triangle file has no other way to a page
    // Off (for comparing with before batch 41, or if a mesh were ever wrong): only a built body's engine mesh (D0113), as
    // before; every other STEP is read in the page again.
    const h = meshFileHeader(file);
    return h?.version === 1 && h.stepHash === hash ? Promise.resolve({ hash, file, made: false }) : Promise.reject(new Error("mesh making is off (QIXI_STEP_MESHES=0)"));
  }
  if (meshIsCurrent(file, hash, source)) {
    counts.reused++;
    if (!opts.kbRoot || file.startsWith(meshCacheDir())) touch(file);
    return Promise.resolve({ hash, file, made: false });
  }
  const p = (source ? makeMeshView(stepAbs, file, source) : runJob(stepAbs, file, hash)).then(
    (r) => {
      counts.made++;
      if (file.startsWith(meshCacheDir() + sep)) pruneMeshCache();
      // The STEP changed while it was read (batch 41 rn): the mesh names the bytes it was made from; asking again makes
      // the one for the STEP as it is now.
      return { hash: r.hash, file, made: true };
    },
    (e: Error) => {
      counts.failed++;
      throw e;
    },
  );
  inflight.set(key, p);
  const clear = () => inflight.delete(key);
  p.then(clear, clear);
  return p;
}

/** A mesh that exists and is current, without making one (undefined: none, or an old one). */
export function currentStepMesh(stepAbs: string, opts: { kbRoot?: string } = {}): MeshMade | undefined {
  try {
    const hash = stepFileHash(stepAbs);
    const file = meshFileFor(stepAbs, hash, opts.kbRoot);
    return meshIsCurrent(file, hash, meshSourceOf(stepAbs)) ? { hash, file, made: false } : undefined;
  } catch {
    return undefined;
  }
}

function touch(file: string) {
  try {
    const now = new Date();
    utimesSync(file, now, now); // recently used: kept by the prune
  } catch {
    /* read-only: fine */
  }
}

/** Keep `<cache>/meshes/` under its bound, oldest used first out. Returns what it removed. */
export function pruneMeshCache(dir = meshCacheDir(), maxBytes = MESH_CACHE_MAX_BYTES): string[] {
  if (!existsSync(dir)) return [];
  const all = readdirSync(dir).filter((n) => n.endsWith(STEP_MESH_SUFFIX) || n.endsWith(".tmp")).flatMap((n) => {
    try {
      const st = statSync(join(dir, n));
      return [{ n, size: st.size, t: st.mtimeMs }];
    } catch {
      return [];
    }
  }).sort((a, b) => b.t - a.t);
  let total = 0;
  const removed: string[] = [];
  for (const f of all) {
    total += f.size;
    if (total > maxBytes) {
      rmSync(join(dir, f.n), { force: true });
      removed.push(f.n);
    }
  }
  return removed;
}

/** Make the cache folder (the worker writes into it). */
export function ensureMeshCacheDir(): void {
  mkdirSync(meshCacheDir(), { recursive: true });
}
