/** `zhinu fab jlc` on a KiCad board: it reads that file alone, so it says whose "do not populate" marks count (batch 49 item 10). */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
import { runFab } from "./fab.ts";

afterEach(() => vi.restoreAllMocks());
it("says that only the board file was read, on the screen, in the README and in the JSON", async () => {
  const pcb = join(import.meta.dirname, "../../../fixtures/board/tiny/tiny.kicad_pcb"), out = mkdtempSync(join(tmpdir(), "zhinu-jlc-"));
  const said: string[] = [];
  vi.spyOn(console, "log").mockImplementation((x: string) => void said.push(x));
  await runFab(["jlc", pcb, out], {});
  expect(said.join("\n")).toMatch(/Only the board file was read: parts marked "do not populate" in the schematic alone are in this order/);
  expect(readFileSync(join(out, "tiny-JLC-README.txt"), "utf8")).toContain("Only the board file was read");
  said.length = 0;
  await runFab(["jlc", pcb, out], { json: true });
  expect(JSON.parse(said[0]!)).toMatchObject({ unfitted: ["R2"], notes: [expect.stringContaining("Only the board file was read")] });
});
