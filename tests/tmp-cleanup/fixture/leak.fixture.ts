// A test file that makes temp folders the way the real ones do (module scope, sync, promises) and never
// removes them; track.test.ts checks the setup file does. LEAK_OUT is where it writes their paths.
import { mkdtempSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-leak-ws-"));

test("makes folders", async () => {
  const more = await mkdtemp(join(tmpdir(), "zhinu-leak-p-"));
  writeFileSync(join(more, "file.txt"), "x");
  writeFileSync(process.env.LEAK_OUT!, JSON.stringify([process.env.ZHINU_KB, more]));
  expect(process.env.LEAK_FAIL).not.toBe("1");
});
