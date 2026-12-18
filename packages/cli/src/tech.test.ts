/**
 * `zhinu tech update` (D0466, batch 25 c5): a seeded copy against the version Zhinü ships now. Every shipped file is
 * v1 today, so this checks the words for a copy that matches and the refusal for one made here; the differences and
 * taking a newer version are tested in packages/server/src/technology-host.test.ts.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { runTech } from "./tech.ts";

const ben = () => ({ kind: "human" as const, id: "Ben" });
afterEach(() => vi.restoreAllMocks());

it("tech update: a copy as shipped has nothing to take; a technology made here has no shipped version", async () => {
  const kb = mkdtempSync(join(tmpdir(), "zhinu-kb-"));
  mkdirSync(join(kb, "_kb"));
  writeFileSync(join(kb, "_kb", "kb.json"), JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 1, name: "test" }));
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  expect(await runTech(["seed", kb], {}, ben)).toBe(0);
  expect(await runTech(["update", kb, "jlc-2layer-1.6mm"], {}, ben)).toBe(0);
  expect(String(log.mock.calls.at(-1)![0])).toMatch(/jlc-2layer-1\.6mm: this copy is from Zhinü's v1; Zhinü ships v1, the same as was copied\. Taking it would change nothing\./);
  expect(await runTech(["copy", kb, "jlc-2layer-1.6mm"], { id: "our-shop" }, ben)).toBe(0);
  await expect(runTech(["update", kb, "our-shop"], {}, ben)).rejects.toThrow(/isn't a copy of one of Zhinü's shipped technologies/);
});
