/**
 * The disk caches' bounds (batch 41 s3, the cache rule): generated, osdi and kb are found where their writers put
 * them, a folder over its bound is emptied (at most once a day), one under it is kept, and each folder stays within it.
 */
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CACHE_FOLDER_BOUND_BYTES, cacheFolders, pruneCacheFolders } from "./cache-folders.ts";
import { folderBytes } from "./node-start.ts";

describe("Qixi's disk cache folders", () => {
  it("are where generator-cache, sim/models and kb-host write them", () => {
    expect(cacheFolders({ ZHINU_CACHE_DIR: "/c" }, "/h")).toEqual(["/c/generated", "/c/osdi", "/c/kb"]);
    expect(cacheFolders({}, "/h")).toEqual(["/h/.cache/zhinu/generated", "/h/.cache/zhinu/osdi", "/h/.cache/zhinu/kb"]);
    expect(cacheFolders({ XDG_CACHE_HOME: "/x" }, "/h")).toEqual(["/h/.cache/zhinu/generated", "/h/.cache/zhinu/osdi", "/x/zhinu/kb"]);
    expect(CACHE_FOLDER_BOUND_BYTES).toBe(64 * 1024 * 1024);
  });

  it("a folder over its bound is emptied, one under it kept; each stays within the bound; checked once a day", () => {
    const base = mkdtempSync(join(tmpdir(), "qixi-cache-folders-"));
    const [big, small] = [join(base, "generated"), join(base, "osdi")];
    for (const [d, n] of [[big, 30], [small, 3]] as const) {
      mkdirSync(join(d, "x"), { recursive: true });
      for (let i = 0; i < n; i++) writeFileSync(join(d, "x", `${i}.json`), "x".repeat(1000));
    }
    const now = Date.now();
    expect(pruneCacheFolders([big, small], 10_000, now)).toEqual({ [big]: "emptied", [small]: "kept" });
    for (const d of [big, small]) expect(folderBytes(d)).toBeLessThanOrEqual(10_000);
    expect(readdirSync(big)).toEqual([".qixi-checked"]);
    // Over the bound again within the day: left until the next day's check.
    for (let i = 0; i < 30; i++) writeFileSync(join(small, "x", `more-${i}.json`), "x".repeat(1000));
    expect(pruneCacheFolders([small], 10_000, now + 3_600_000)[small]).toBe("skipped");
    expect(pruneCacheFolders([small], 10_000, now + 86_400_001)[small]).toBe("emptied");
  });
});
