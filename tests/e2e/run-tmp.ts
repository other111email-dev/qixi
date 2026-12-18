/**
 * One temp folder per e2e run (docs/later.md N, batch 28): the servers' knowledge base and config folders
 * (ZHINU_KB / ZHINU_CONFIG_DIR) and every spec's own temp files go under it, and it is removed when the run ends.
 *
 * The config calls runTmp() when Playwright loads it in the runner, which puts the folder in ZHINU_E2E_TMP;
 * the web servers and the workers inherit it. This file is also the configs' globalTeardown. Playwright runs
 * globalTeardown before it stops the web servers, so the folder is removed on the runner's exit, after the
 * servers are gone (otherwise an autosave could write it back). ZHINU_KEEP_TMP=1 keeps it (the path is printed).
 *
 * Only a folder this run made is removed: ZHINU_E2E_TMP_OWNER records the pid of the runner that made it, so a
 * ZHINU_E2E_TMP inherited from outside (a parent run, a person's shell) is used but never deleted, and the
 * folder must be a `zhinu-e2e-run-XXXXXX` directly in the temp folder.
 */
import { lstatSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

export const RUN_ENV = "ZHINU_E2E_TMP";
export const OWNER_ENV = "ZHINU_E2E_TMP_OWNER";
const RUN_NAME = /^zhinu-e2e-run-[A-Za-z0-9]{6}$/;

/** This run's temp folder, made on first use (`zhinu-*`, so safe-run's day-old sweep finds a run that crashed). */
export function runTmp(): string {
  const had = process.env[RUN_ENV];
  if (had) return had;
  const dir = mkdtempSync(join(tmpdir(), "zhinu-e2e-run-"));
  process.env[RUN_ENV] = dir;
  process.env[OWNER_ENV] = String(process.pid);
  return dir;
}

/** A fresh folder inside this run's temp folder, for a spec's own files. */
export function e2eTmp(prefix: string): string {
  return mkdtempSync(join(runTmp(), prefix));
}

/**
 * The run folder this process may delete, or null: made by this process (not inherited), named
 * `zhinu-e2e-run-XXXXXX`, directly in the temp folder, and a real folder (not a link).
 */
export function ownedRunTmp(env: NodeJS.ProcessEnv = process.env, pid = process.pid): string | null {
  const dir = env[RUN_ENV];
  if (!dir || env[OWNER_ENV] !== String(pid)) return null;
  const d = resolve(dir);
  if (!RUN_NAME.test(basename(d)) || dirname(d) !== resolve(tmpdir())) return null;
  try {
    if (!lstatSync(d).isDirectory()) return null;
  } catch {
    return null;
  }
  return d;
}

export default function globalTeardown(): void {
  const dir = ownedRunTmp();
  if (!dir) {
    if (process.env[RUN_ENV]) console.log(`e2e: left ${process.env[RUN_ENV]} alone (this run didn't make it)`);
    return;
  }
  if (process.env.ZHINU_KEEP_TMP === "1") {
    console.log(`e2e: kept this run's temp folder (ZHINU_KEEP_TMP=1): ${dir}`);
    return;
  }
  process.once("exit", () => {
    // Checked again: the exit comes after the servers stop.
    if (ownedRunTmp() !== dir) return;
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      // Left for scripts/safe-run.sh's sweep (zhinu-* older than a day).
    }
  });
}
