/**
 * How Qixi's Node programs start (Q0053, batch 41 s1): the Qixi server, the `zhinu` CLI, the MCP bridge and the
 * desktop app's main each have a small entry file that calls `startNode`, which
 *
 *  1. turns on Node's compile cache (`module.enableCompileCache`) in Qixi's cache folder, before anything else is
 *     loaded, and passes it to the processes Qixi starts (NODE_COMPILE_CACHE: the job and engine workers, the router,
 *     the pour filler, the chat's MCP bridge), so a second start compiles nothing it compiled before;
 *  2. loads the program: the pre-built bundle in apps/qixi/dist/node/ (build-node.ts) when it is there and up to
 *     date with the source, else the TypeScript source as before. QIXI_NODE=source always takes the source,
 *     QIXI_NODE=built always the bundle (an error if there is none);
 *  3. writes the compile cache once the program has started (a server or bridge that runs until it is killed never
 *     reaches the exit that writes it otherwise: the MCP bridge gained nothing from the cache without this).
 *
 * Only Node's built-in modules here: this runs before the cache is on.
 *
 * The compile cache (the cache rule, docs/batch-41.md):
 *  - where: <ZHINU_CACHE_DIR, else $XDG_CACHE_HOME/zhinu, else ~/.cache/zhinu>/node-compile-cache, or Node's own
 *    NODE_COMPILE_CACHE when that is set (the CLI tests share one in the temp folder). Never in a knowledge base.
 *  - safe to delete at any time: Node compiles again and writes it again. Node keys each entry by the file's path and
 *    content (and its own version), so a changed file is compiled again, never run from a stale entry.
 *  - bound: COMPILE_CACHE_BOUND_BYTES. Checked at start at most once a day (a stamp file); over the bound, the
 *    whole folder is emptied and fills again with what is used. NODE_DISABLE_COMPILE_CACHE=1 turns it off (Node's).
 */
import { constants, enableCompileCache, flushCompileCache, getCompileCacheDir } from "node:module";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setFlagsFromString } from "node:v8";

/**
 * The compile cache's bound. Measured 2026-12-20 (batch 41 s1): one checkout's server, CLI (`nets`) and MCP bridge
 * fill 30 MB from source (2,760 entries) and 6.6 MB from the pre-built bundle (654 entries; see
 * docs/batch-41-reports/s1.md, "The compile cache"). Node keeps one set per file path and Node version, so every
 * worktree, checkout or installed copy (and each Node or Electron version) adds its own set. 256 MB holds about eight
 * source sets, or far more bundled ones, before the folder is emptied; a person runs one or two.
 */
export const COMPILE_CACHE_BOUND_BYTES = 256 * 1024 * 1024;
/** How often (at most) a start measures the folder: once a day. */
export const COMPILE_CACHE_CHECK_MS = 24 * 60 * 60 * 1000;
const STAMP = ".qixi-checked";

/** Qixi's folder for the compile cache (the folder Node's own NODE_COMPILE_CACHE names wins). */
export function compileCacheDir(env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  if (env["NODE_COMPILE_CACHE"]) return resolve(env["NODE_COMPILE_CACHE"]);
  const base = env["ZHINU_CACHE_DIR"] ?? join(env["XDG_CACHE_HOME"] || join(home, ".cache"), "zhinu");
  return join(base, "node-compile-cache");
}

/** Bytes in a folder (all files below it). */
export function folderBytes(dir: string): number {
  let n = 0;
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return 0;
  }
  for (const name of names) {
    const p = join(dir, name);
    try {
      const st = statSync(p);
      n += st.isDirectory() ? folderBytes(p) : st.size;
    } catch {
      /* gone meanwhile */
    }
  }
  return n;
}

/**
 * Keeps the compile cache within its bound: at most once per `everyMs` (a stamp file's time), it measures the folder
 * and, over `bound`, empties it. Returns what it did (tests).
 */
export function pruneCompileCache(dir: string, bound = COMPILE_CACHE_BOUND_BYTES, everyMs = COMPILE_CACHE_CHECK_MS, now = Date.now()): "skipped" | "kept" | "emptied" {
  const stamp = join(dir, STAMP);
  try {
    if (now - statSync(stamp).mtimeMs < everyMs) return "skipped";
  } catch {
    /* never checked */
  }
  let done: "kept" | "emptied" = "kept";
  if (folderBytes(dir) > bound) {
    for (const name of readdirSync(dir)) rmSync(join(dir, name), { recursive: true, force: true });
    done = "emptied";
  }
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(stamp, "");
    const t = new Date(now);
    utimesSync(stamp, t, t);
  } catch {
    /* a read-only cache folder: Node's cache is off there anyway */
  }
  return done;
}

/** Turns the compile cache on for this process and the processes it starts. Never throws. */
export function startCompileCache(env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (env["NODE_DISABLE_COMPILE_CACHE"]) return undefined;
  try {
    const dir = compileCacheDir(env);
    const already = getCompileCacheDir();
    if (!already) {
      // Only Qixi's own folder is emptied when over its bound: a folder the person named with NODE_COMPILE_CACHE may
      // hold other things (Node turns its own cache on by itself where it reads that variable; Electron may not; batch
      // 41 review rs).
      if (!env["NODE_COMPILE_CACHE"]) pruneCompileCache(dir);
      const r = enableCompileCache(dir);
      if (r.status !== constants.compileCacheStatus.ENABLED && r.status !== constants.compileCacheStatus.ALREADY_ENABLED) return undefined;
    }
    const used = getCompileCacheDir() ?? dir;
    // Children (workers, the chat's bridge) start with it on from their first module (env is read by Node at start).
    env["NODE_COMPILE_CACHE"] = used;
    return used;
  } catch {
    return undefined;
  }
}

/** Where the pre-built programs are in this tree (build-node.ts NODE_DIST). */
export const NODE_DIST_DIR = resolve(import.meta.dirname, "../dist/node");

/**
 * Whether the bundle in `distDir` may be used: built, and (unless built for a release) every source file it was
 * made from unchanged (size and time). A missing or changed file means the source is newer: use the source.
 */
export function builtIsCurrent(distDir: string, root = resolve(distDir, "../../../..")): boolean {
  let meta: { formatVersion?: number; release?: boolean; files?: Record<string, [number, number]>; externals?: string[] };
  try {
    meta = JSON.parse(readFileSync(join(distDir, "inputs.json"), "utf8"));
  } catch {
    return false;
  }
  if (meta.formatVersion !== 1 || !meta.files) return false;
  if (meta.release) return true;
  for (const [rel, [size, mtime]] of Object.entries(meta.files)) {
    try {
      const st = statSync(join(root, rel));
      if (st.size !== size || Math.round(st.mtimeMs) !== mtime) return false;
    } catch {
      return false;
    }
  }
  // The packages it imports from node_modules by path (pnpm's folder names carry their versions): an install that
  // changed one leaves the bundle pointing at a folder that's gone (batch 41 review rs). The lockfile is in `files`.
  for (const rel of meta.externals ?? []) if (!existsSync(join(root, rel))) return false;
  return true;
}

/** Which file runs: the bundle's entry or the source (see the top). */
export function chooseEntry(name: string, sourceUrl: string, env: NodeJS.ProcessEnv = process.env, distDir = NODE_DIST_DIR): { url: string; built: boolean } {
  const want = env["QIXI_NODE"];
  const built = join(distDir, `${name}.mjs`);
  if (want === "built") {
    if (!existsSync(built)) throw new Error(`QIXI_NODE=built, but there is no ${built} (node apps/qixi/src/build-node.ts)`);
    return { url: pathToFileURL(built).href, built: true };
  }
  if (want !== "source" && existsSync(built) && builtIsCurrent(distDir)) return { url: pathToFileURL(built).href, built: true };
  return { url: sourceUrl, built: false };
}

/**
 * Node 24's V8 (13.6) can free the same WebAssembly wrapper twice when one thread ends while another uses WebAssembly,
 * and the whole process stops ("Check failed: jit_page_->allocations_.erase(addr) == 1", nodejs/node#66366; seen in
 * batch 48's tests on GitHub, the server gone in the middle of a live run). Qixi starts and ends such threads all the
 * time (runs, drawings, STEP files). Without this one clean-up of compiled code it doesn't happen: the report's own
 * 200 processes had none. The code of a module nobody uses any more is still freed with the module. Threads take it
 * from the process. Goes once Node 24 has V8's fix (v8/v8@9b8ca54d5a).
 */
export function keepWasmCode(v8 = process.versions.v8): boolean {
  if (!v8.startsWith("13.6.")) return false;
  setFlagsFromString("--no-wasm-code-gc");
  return true;
}

/** Starts one of Qixi's programs (see the top). `sourceUrl`: the program's TypeScript (new URL("./x.ts", import.meta.url)). */
export async function startNode(name: "server" | "cli" | "mcp" | "desktop", sourceUrl: URL | string): Promise<void> {
  keepWasmCode();
  startCompileCache();
  const { url, built } = chooseEntry(name, String(sourceUrl));
  if (process.env["QIXI_NODE_SAY"]) process.stderr.write(`qixi: ${name} from ${built ? "the pre-built bundle" : "source"} (${url})\n`);
  try {
    await import(url);
  } finally {
    try {
      flushCompileCache();
    } catch {
      /* off, or not writable */
    }
  }
}
