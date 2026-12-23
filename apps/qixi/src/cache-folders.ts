/**
 * Qixi's other disk caches get a bound (the cache rule, docs/batch-41.md; batch 41 s3's audit). Before s3 these three
 * grew without one:
 *  - `<cache>/generated`: generator outputs (parts, fasteners, footprints), keyed by their inputs (generator-cache.ts);
 *  - `<cache>/osdi`: Verilog-A models compiled by OpenVAF, keyed by the text and compiler (sim/models.ts);
 *  - `<cache>/kb`: the index of a folder that isn't a knowledge base (kb-host index.ts `indexDirFor`), one per folder.
 * Each is safe to delete at any time: Qixi makes again what it needs. Checked as the compile cache is (node-start.ts
 * `pruneCompileCache`): when the server starts, at most once a day per folder (a stamp file); a folder over its bound
 * is emptied and fills again with what is used. In the background, after the server is up (nothing waits for it).
 */
import { homedir } from "node:os";
import { join } from "node:path";
import { pruneCompileCache } from "./node-start.ts";

/**
 * 64 MB per folder. Measured 2026-12-21 on Ben's computer after a month of daily use (batch 41 s3): generated 1.5 MB,
 * osdi 0.1 MB, kb 5.8 MB. The bound is about ten times the largest, so it only ever acts on growth nobody expected.
 */
export const CACHE_FOLDER_BOUND_BYTES = 64 * 1024 * 1024;

/** The three folders, resolved as their writers resolve them. */
export function cacheFolders(env: NodeJS.ProcessEnv = process.env, home = homedir()): string[] {
  const zhinu = env["ZHINU_CACHE_DIR"] ?? join(home, ".cache", "zhinu"); // generator-cache.ts, sim/models.ts
  const kbBase = env["ZHINU_CACHE_DIR"] ?? join(env["XDG_CACHE_HOME"] ?? join(home, ".cache"), "zhinu"); // kb-host indexDirFor
  return [join(zhinu, "generated"), join(zhinu, "osdi"), join(kbBase, "kb")];
}

/** Check each folder against its bound (see the top). Never throws. */
export function pruneCacheFolders(dirs = cacheFolders(), bound = CACHE_FOLDER_BOUND_BYTES, now = Date.now()): Record<string, string> {
  const out: Record<string, string> = {};
  for (const d of dirs) {
    try {
      out[d] = pruneCompileCache(d, bound, undefined, now);
    } catch {
      out[d] = "failed";
    }
  }
  return out;
}
