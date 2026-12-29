/** `zhinu cell row set` keeps what a config's numbers were given for, as `cell.setRow` does (Q0123). */
import { cpSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
import { runCell } from "./cell.ts";

afterEach(() => vi.restoreAllMocks());
it("a number set in the terminal is doubted when its part changes, also written into another config", () => {
  const kb = join(mkdtempSync(join(tmpdir(), "zhinu-cell-")), "kb");
  cpSync(join(import.meta.dirname, "../../../fixtures/cards/kb"), kb, { recursive: true });
  const said: string[] = [];
  vi.spyOn(console, "log").mockImplementation((x: string) => void said.push(x));
  const set = (row: string, fields: Record<string, string>, more: object = {}) => {
    said.length = 0;
    const code = runCell(["row", kb, "board-1", "set", JSON.stringify({ row, changes: { C3: { fields, ...more } } })], {});
    return { code, checks: said.filter((x) => x.startsWith("! ")) };
  };
  expect(set("v", { Value: "22uF", MPN: "CAP-22" })).toEqual({ code: 0, checks: [] });
  expect(readFileSync(join(kb, "projects/board-1/board-1/views/config/config.jsonl"), "utf8")).toContain('"givenFor":{"MPN":{');
  const doubt = [expect.stringContaining("C3: Value 22uF → 47uF, but still ordered as MPN CAP-22")];
  expect(set("v", { Value: "47uF", MPN: "CAP-22" }).checks).toEqual(doubt);
  expect(set("w", { Value: "47uF", MPN: "CAP-22" }).checks).toEqual(doubt);
  expect(() => set("w", { Value: "47uF", MPN: "CAP-22" }, { givenFor: { MPN: { value: "47uF", footprint: "" } } })).toThrow(/leave it out/);
});
