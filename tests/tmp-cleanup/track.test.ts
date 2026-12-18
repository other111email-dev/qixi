// The temp-folder clean-up itself (track.ts, setup.ts; docs/later.md N).
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtemp as mkdtempCb, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { cleanupTmp, removeAgain, trackedTmp } from "./track.ts";

describe("recording", () => {
  test("every mkdtemp under the temp folder is recorded, and cleanupTmp removes it", async () => {
    const a = mkdtempSync(join(tmpdir(), "zhinu-track-sync-"));
    const b = await mkdtemp(join(tmpdir(), "zhinu-track-promise-"));
    const c = await new Promise<string>((res, rej) => mkdtempCb(join(tmpdir(), "zhinu-track-cb-"), (e, d) => (e ? rej(e) : res(d))));
    const nested = mkdtempSync(join(a, "inner-"));
    expect(trackedTmp()).toEqual(expect.arrayContaining([a, b, c, nested]));
    const { removed } = cleanupTmp(false);
    expect(removed).toEqual(expect.arrayContaining([a, b, c]));
    for (const d of [a, b, c, nested]) expect(existsSync(d)).toBe(false);
    expect(trackedTmp()).toEqual([]);
  });

  test("a folder written back after its clean-up (a session left open autosaving) is removed again", () => {
    const a = mkdtempSync(join(tmpdir(), "zhinu-track-again-"));
    cleanupTmp(false);
    mkdirSync(join(a, "rc_filter"), { recursive: true });
    writeFileSync(join(a, "rc_filter", "schematic.jsonl"), "{}\n");
    expect(removeAgain()).toContain(a);
    expect(existsSync(a)).toBe(false);
  });

  test("keep leaves the folders and hands them back", () => {
    const a = mkdtempSync(join(tmpdir(), "zhinu-track-keep-"));
    expect(cleanupTmp(true).kept).toContain(a);
    expect(existsSync(a)).toBe(true);
    rmSync(a, { recursive: true, force: true });
  });
});

// The setup file in a real vitest run: a test file that leaks, run in a child vitest.
describe("setup file", () => {
  const vitest = join(createRequire(import.meta.url).resolve("vitest/package.json"), "..", "vitest.mjs");
  const run = (env: Record<string, string>) => {
    const out = join(mkdtempSync(join(tmpdir(), "zhinu-track-out-")), "dirs.json");
    const r = spawnSync(process.execPath, [vitest, "run", "--root", "fixture", "--config", "vitest.config.ts"], {
      cwd: import.meta.dirname,
      env: { ...process.env, ZHINU_KEEP_TMP: "", LEAK_FAIL: "", ...env, LEAK_OUT: out },
      encoding: "utf8",
    });
    const dirs = JSON.parse(readFileSync(out, "utf8")) as string[];
    return { status: r.status, dirs, stderr: r.stderr };
  };

  test("a passing file's folders are gone afterwards", () => {
    const { status, dirs } = run({});
    expect(status).toBe(0);
    expect(dirs).toHaveLength(2);
    for (const d of dirs) expect(existsSync(d)).toBe(false);
  }, 60_000);

  test("a failing file's folders go too, unless ZHINU_KEEP_TMP=1", () => {
    const gone = run({ LEAK_FAIL: "1" });
    expect(gone.status).not.toBe(0);
    for (const d of gone.dirs) expect(existsSync(d)).toBe(false);

    const kept = run({ LEAK_FAIL: "1", ZHINU_KEEP_TMP: "1" });
    expect(kept.status).not.toBe(0);
    for (const d of kept.dirs) expect(existsSync(d)).toBe(true);
    expect(kept.stderr).toContain("tmp-cleanup: kept 2 temp folder(s)");
    for (const d of kept.dirs) rmSync(d, { recursive: true, force: true });
  }, 60_000);

  test("ZHINU_KEEP_TMP=1 still cleans a passing file", () => {
    const { status, dirs } = run({ ZHINU_KEEP_TMP: "1" });
    expect(status).toBe(0);
    for (const d of dirs) expect(existsSync(d)).toBe(false);
  }, 60_000);
});
