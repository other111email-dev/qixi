/**
 * Batch 41 fx5: the server's threads (main, Niulang's read worker, the ink index worker) each open the knowledge base
 * and save its index. With one fixed `cache.json.tmp` name, two saves at once made one rename fail with ENOENT, and the
 * call that opened failed (drive.spec on a fresh server). The race itself is too narrow to hit on demand (two threads
 * opening 25 times each never met it), so this checks what makes it impossible: a save never uses, or takes away,
 * another writer's `<file>.tmp` (here one planted where the other thread's would be), and leaves no temp of its own.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { forgetBuiltIndexes, openKb } from "./index.ts";

const FIXTURE = fileURLToPath(new URL("../../../fixtures/niulang/ecc83-kb", import.meta.url));

describe("saving the index beside another writer (batch 41 fx5)", () => {
  it("never takes another writer's temp file, and leaves none of its own", async () => {
    const root = join(mkdtempSync(join(tmpdir(), "kb-index-tmp-")), "kb");
    cpSync(FIXTURE, root, { recursive: true });
    const dir = join(root, "_kb", "local", "index");
    mkdirSync(dir, { recursive: true });
    // Another thread half way through its save: its temp file written, not yet renamed.
    const other = join(dir, "cache.json.tmp");
    writeFileSync(other, "another thread's index");
    forgetBuiltIndexes();
    await openKb(root, { save: true });
    expect(existsSync(join(dir, "cache.json"))).toBe(true);
    expect(readFileSync(other, "utf8")).toBe("another thread's index"); // still there for its own rename
    expect(readdirSync(dir).filter((f) => f.endsWith(".tmp"))).toEqual(["cache.json.tmp"]);
  }, 60_000);
});
