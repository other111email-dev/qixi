/** A knowledge base of a server with several is copied before its format changes (Qixi Q0119). */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { keepBeforeFormat } from "./before-format.ts";

it("copies one in an older format, once, and nothing else", async () => {
  const dir = mkdtempSync(join(tmpdir(), "qixi-before-")), kb = join(dir, "kbs/abc"), into = join(dir, "config");
  const format = (n: number) => writeFileSync(join(kb, "_kb/kb.json"), JSON.stringify({ kbSchemaVersion: n }));
  const read = (name: string) => execFileSync("tar", ["-xzOf", join(into, name), "kbs/abc/note.md"], { encoding: "utf8" });
  mkdirSync(join(kb, "_kb"), { recursive: true });
  mkdirSync(into);
  expect(await keepBeforeFormat(kb, into, { now: 5 })).toBeUndefined(); // new and empty
  format(5);
  writeFileSync(join(kb, "note.md"), "five");
  expect(await keepBeforeFormat(kb, into, { now: 5 })).toBeUndefined();
  await expect(keepBeforeFormat(kb, into, { now: 6, free: 3 })).rejects.toThrow(/no room/);
  expect(readdirSync(into)).toEqual([]);
  await keepBeforeFormat(kb, into, { now: 6 });
  // Cut off half-way and opened again: the copy from before stays.
  writeFileSync(join(kb, "note.md"), "half");
  await keepBeforeFormat(kb, into, { now: 6 });
  expect(read("before-format-5.tar.gz")).toBe("five");
  for (const n of [9, 10]) {
    format(n);
    await keepBeforeFormat(kb, into, { now: 11 });
  }
  expect(readdirSync(into).sort()).toEqual(["before-format-10.tar.gz", "before-format-9.tar.gz"]);
});
