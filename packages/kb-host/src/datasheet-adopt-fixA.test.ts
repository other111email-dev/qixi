/**
 * Batch 37 fixA: adoptReading into a cell whose datasheet view holds only a library's family records (Qixi Q0036).
 * The family records are backed up before the file is set aside (a run cut short loses nothing), and a reading still
 * at <slug>.datasheet.json isn't moved beside them (the records file would hide it: readingFiles prefers datasheet.jsonl).
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { datasheetRecordsText, emptyHeader, parseDatasheetRecords } from "@zhinu/kb";
import { afterEach, describe, expect, it } from "vitest";
import { adoptReading, readingFiles } from "./datasheet-view.ts";

const CELL = "libraries/parts/ZX9";
const RECORDS = `${CELL}/views/datasheet/datasheet.jsonl`;
const by = { kind: "extracted" as const, id: "zhinu kb migrate", at: "2026-12-14T00:00:00.000Z" };
const familyOnly = datasheetRecordsText(emptyHeader("ZX9"), [{ kind: "issue", id: "i1", type: "missing", about: ["ordering"], text: "rules kept as expressions", status: "open", family: true, by }]);
const put = (kb: string, rel: string, text: string) => {
  mkdirSync(dirname(join(kb, rel)), { recursive: true });
  writeFileSync(join(kb, rel), text);
};
const dirs: string[] = [];
const newKb = () => {
  const kb = mkdtempSync(join(tmpdir(), "fixA-adopt-"));
  dirs.push(kb);
  put(kb, `${CELL}/README.md`, "---\nkind: cell\nname: ZX9\n---\n");
  put(kb, RECORDS, familyOnly);
  return kb;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("adoptReading into a view with only family records (fixA)", () => {
  it("the family-only file parses as family-only (the case under test)", () => {
    const p = parseDatasheetRecords(familyOnly);
    expect(p.header?.sources).toEqual([]);
    expect(p.kept).toEqual([]);
    expect(p.records.every((r) => r.family)).toBe(true);
  });

  it("leaves a reading still at <slug>.datasheet.json where it is, and the family records untouched", () => {
    const kb = newKb();
    put(kb, "common/datasheets/ZX9/ZX9.datasheet.json", JSON.stringify({ id: "datasheet:ZX9", part: { mpn: "ZX9" } }));
    const r = adoptReading(kb, "ZX9", CELL);
    expect(r.moved).toEqual([]);
    expect(r.note).toMatch(/kb migrate/);
    expect(readFileSync(join(kb, RECORDS), "utf8")).toBe(familyOnly);
    expect(existsSync(join(kb, "common/datasheets/ZX9/ZX9.datasheet.json"))).toBe(true);
    expect(existsSync(join(kb, `${CELL}/views/datasheet/datasheet.json`))).toBe(false);
  });

  it("backs up the family records before setting them aside, and splices them into the moved records", () => {
    const kb = newKb();
    const loose = datasheetRecordsText({ ...emptyHeader("ZX9"), sources: [{ id: "s1", name: "zx9.pdf" }] } as never, [{ kind: "claim", id: "q1", quantity: "dark_resistance", min: "1", unit: "MOhm", by: { kind: "human", id: "Ben", at: "2026-12-14" } }]);
    put(kb, "common/datasheets/ZX9/datasheet.jsonl", loose);
    const r = adoptReading(kb, "ZX9", CELL);
    expect(r.moved.length).toBe(1);
    const bakDir = join(kb, `_kb/local/backups/kb-v18/${CELL}/views/datasheet`);
    expect(readdirSync(bakDir)).toEqual(["datasheet.jsonl.before-adopt"]);
    expect(readFileSync(join(bakDir, "datasheet.jsonl.before-adopt"), "utf8")).toBe(familyOnly);
    const after = parseDatasheetRecords(readFileSync(join(kb, RECORDS), "utf8"));
    expect(after.records.map((x) => x.id).sort()).toEqual(["i1", "q1"]);
    expect(readingFiles(kb)).toEqual([RECORDS]);
  });
});
