/**
 * Tests clean up their temp folders (docs/later.md N, batch 28). Ben, 2026-12-06, on 30,000 leftover
 * `/tmp/zhinu-*` folders (21 GB, disk 98 % full): "yes on all three".
 *
 * Every `mkdtemp` a test process makes under the system temp folder (`fs.mkdtempSync`, `fs.mkdtemp`,
 * `fs/promises.mkdtemp`: test code, helpers, and in-process server code alike) is recorded here, and the
 * vitest setup file (setup.ts) removes them after each test file. Recording at the source keeps the ~200
 * test files that set `process.env.ZHINU_KB = mkdtempSync(…)` at module scope as they are: no per-file
 * `afterAll` to forget. `ZHINU_KEEP_TMP=1` keeps a failed test file's folders to look at; they are printed.
 *
 * Folders made by child processes (a spawned CLI, an e2e server) aren't seen here: e2e servers put theirs
 * under the run's folder (tests/e2e/run-tmp.ts), and scripts/safe-run.sh sweeps `zhinu-*` older than a day.
 */
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { resolve, sep } from "node:path";

/** Set to 1 to keep a failed test file's temp folders (they are printed); passing files still clean up. */
export const KEEP_ENV = "ZHINU_KEEP_TMP";

/** dirs: recorded, not yet cleaned; removed: cleaned, removed again later if something wrote them back. */
type State = { dirs: Set<string>; removed: Set<string> };
const KEY = Symbol.for("qixi.tmp-cleanup");
const g = globalThis as unknown as Record<symbol, State | undefined>;

function underTmp(dir: string): boolean {
  const root = resolve(tmpdir());
  const d = resolve(dir);
  return d.startsWith(root + sep);
}

/**
 * Wrap the three `mkdtemp`s once per process (the setup file runs once per test file, and a worker may run
 * several files) and sync the ESM named exports, so `import { mkdtempSync } from "node:fs"` sees the wrapper.
 */
export function installTmpTracking(): State {
  const had = g[KEY];
  if (had) return had;
  const state: State = { dirs: new Set(), removed: new Set() };
  g[KEY] = state;
  // A session a test left open can autosave into its knowledge base after the file's clean-up (a server's
  // `http.close()` doesn't close its sessions): remove those again when the worker exits.
  process.once("exit", () => removeAgain());
  const note = (dir: unknown) => {
    if (typeof dir === "string" && underTmp(dir)) state.dirs.add(dir);
  };

  const sync = fs.mkdtempSync;
  fs.mkdtempSync = function (this: unknown, ...args: Parameters<typeof sync>) {
    const dir = sync.apply(this, args);
    note(dir);
    return dir;
  } as typeof sync;

  const cb = fs.mkdtemp;
  fs.mkdtemp = function (this: unknown, ...args: unknown[]) {
    const last = args[args.length - 1];
    if (typeof last === "function") {
      args[args.length - 1] = (err: unknown, dir: unknown) => {
        if (!err) note(dir);
        (last as (e: unknown, d: unknown) => void)(err, dir);
      };
    }
    return (cb as (...a: unknown[]) => void).apply(this, args);
  } as typeof cb;

  const promised = fs.promises.mkdtemp;
  fs.promises.mkdtemp = async function (this: unknown, ...args: Parameters<typeof promised>) {
    const dir = await promised.apply(this, args);
    note(dir);
    return dir;
  } as typeof promised;

  syncBuiltinESMExports();
  return state;
}

/** Folders recorded so far in this process and not yet cleaned up. */
export function trackedTmp(): string[] {
  return [...(g[KEY]?.dirs ?? [])];
}

/**
 * Remove every recorded folder, or keep them all when `keep` (a failed file with ZHINU_KEEP_TMP=1).
 * Never throws: a folder something still writes into is retried, then left for safe-run's sweep.
 */
export function cleanupTmp(keep: boolean): { removed: string[]; kept: string[] } {
  const state = g[KEY];
  if (!state) return { removed: [], kept: [] };
  const dirs = [...state.dirs];
  state.dirs.clear();
  if (keep) return { removed: [], kept: dirs };
  const removed: string[] = [], kept: string[] = [];
  for (const dir of dirs) {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
      removed.push(dir);
      state.removed.add(dir);
    } catch {
      kept.push(dir);
    }
  }
  // And again once a late autosave (1.5 s debounce) has had its chance, if the worker is still alive then.
  if (removed.length) setTimeout(() => removeAgain(), AGAIN_MS).unref();
  return { removed, kept };
}

/** How long after a file's clean-up its folders are removed again (longer than the sessions' 1.5 s autosave). */
export const AGAIN_MS = 4000;

/** Remove again the cleaned-up folders something wrote back (a session left open, a timer). Never throws. */
export function removeAgain(): string[] {
  const state = g[KEY];
  const again: string[] = [];
  for (const dir of state?.removed ?? []) {
    if (!fs.existsSync(dir)) continue;
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
      again.push(dir);
    } catch {
      // Left for scripts/safe-run.sh's sweep.
    }
  }
  return again;
}
