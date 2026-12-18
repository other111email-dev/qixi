/**
 * Batch 37 X1's migration (kbSchemaVersion 17 → 18; Qixi Q0036) on a copy of Ben's GL55-GL56 cell
 * (fixtures/datasheets/gl55-kb17: its README, family.json, empty v3 reading and symbol, copied read-only; the maker's
 * PDF replaced by a stand-in) and on made-up cells: the reading and family.json become records + data/family.csv, the
 * PDF moves to source/, the README loses what the header holds, the old files go to the backups, a single fixed part
 * keeps nothing, a library table.jsonl becomes data/ordering.csv; the library reads the same domain after; a second
 * run, a dry run and a crash are safe. Then the record tools on the migrated GL55: groups by spectral peak, the r10
 * claim, a figure, the two issues found 2026-12-12.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { addClaim, addFigure, groupsByColumn, LibraryCell, loadLibrary, raiseIssue, readingFromView, saveLibrary, setGroups } from "@zhinu/core";
import { parseFrontMatter } from "@zhinu/kb";
import { afterEach, describe, expect, it } from "vitest";
import { loadDatasheetView, writeDatasheetView } from "./datasheet-view.ts";
import { migrateKbV18, V18_BACKUP } from "./kb-v18.ts";
import { readLibraryFolderFiles, writeLibraryCells } from "./library-folder.ts";

const FIXTURE = join(import.meta.dirname, "../../../fixtures/datasheets/gl55-kb17");
const CELL = "libraries/parts/GL55-GL56";
const VIEW = `${CELL}/views/datasheet`;
const put = (kb: string, rel: string, text: string) => {
  mkdirSync(dirname(join(kb, rel)), { recursive: true });
  writeFileSync(join(kb, rel), text);
};
const read = (kb: string, rel: string) => readFileSync(join(kb, rel), "utf8");
const has = (kb: string, rel: string) => existsSync(join(kb, rel));
const j = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A made-up library cell's README: GL55's provenance block (a valid one), its own identity. */
const readme = (kb: string, name: string, partKind: string) => {
  const g = read(kb, `${CELL}/README.md`);
  const prov = /\nprovenance:\n(?: .*\n)+/.exec(g)![0];
  return `---\nid: parts-${name.toLowerCase()}\nkind: cell\nschemaVersion: 3\ntitle: ${name}\nlibrary: parts\nname: ${name}\npartKind: ${partKind}${prov}---\n\n# ${name}\n`;
};

function kb17(): string {
  const kb = mkdtempSync(join(tmpdir(), "kb-v18-"));
  dirs.push(kb);
  cpSync(FIXTURE, kb, { recursive: true });
  put(kb, "_kb/kb.json", j({ format: "zhinu-kb", kbSchemaVersion: 17, name: "T", kbV17Steps: ["whiteboard-view"] }));
  // A single fixed part (TPS-24-360W's shape), made up: its fixed value is on the symbol.
  put(kb, "libraries/parts/FIXED1/README.md", readme(kb, "FIXED1", "other"));
  put(kb, "libraries/parts/FIXED1/knowledge/family.json", j({ constraints: [], parameters: { value: { default: "FIXED1", field: "Value", fixed: true, type: "free" } } }));
  // Its symbol: GL55's, with the Value field set (a valid symbol the library format reads).
  const sym = JSON.parse(read(kb, `${CELL}/views/symbol/symbol.json`));
  const withValue = (v: string) => j({ ...sym, symbol: { ...sym.symbol, fields: { ...(sym.symbol.fields ?? {}), Value: v } } });
  put(kb, "libraries/parts/FIXED1/views/symbol/symbol.json", withValue("FIXED1"));
  // A library cell with an ordering-code table (M5).
  put(kb, "libraries/parts/RC1/README.md", readme(kb, "RC1", "resistor"));
  put(kb, "libraries/parts/RC1/views/symbol/symbol.json", withValue("R"));
  put(kb, "libraries/parts/RC1/knowledge/family.json", j({ constraints: [{ expr: "value >= 1", message: "1 Ω up" }], parameters: { value: { type: "range", min: "1", max: "10M" } } }));
  put(kb, "libraries/parts/RC1/table.jsonl", `${JSON.stringify({ kind: "table", columns: ["value"] })}\n${JSON.stringify({ values: { value: "10k" }, identity: { mpn: "RC1-10K" } })}\n`);
  return kb;
}

const libOf = (kb: string) => loadLibrary(readLibraryFolderFiles(join(kb, "libraries/parts")));

describe("kbSchemaVersion 18: the datasheet as records", () => {
  it("migrates GL55-GL56: records, family.csv, source/, README trimmed, backups; the library reads the same domain", () => {
    const kb = kb17();
    const before = libOf(kb).cells["GL55-GL56"]!;
    const m = migrateKbV18(kb, { now: "2026-12-15T00:00:00.000Z" });
    expect(m.already).toBe(false);
    expect(JSON.parse(read(kb, "_kb/kb.json")).kbSchemaVersion).toBe(18);
    // Records and data, the PDF in source/, the old files in the backups (nothing deleted).
    expect(has(kb, `${VIEW}/datasheet.jsonl`)).toBe(true);
    expect(has(kb, `${VIEW}/datasheet.json`)).toBe(false);
    expect(has(kb, `${V18_BACKUP}/${VIEW}/datasheet.json`)).toBe(true);
    expect(has(kb, `${V18_BACKUP}/${CELL}/knowledge/family.json`)).toBe(true);
    expect(has(kb, `${CELL}/knowledge/family.json`)).toBe(false);
    expect(has(kb, `${VIEW}/source/C125627.pdf`)).toBe(true);
    const csv = read(kb, `${VIEW}/data/family.csv`).trim().split("\n");
    expect(csv).toHaveLength(14); // header + 13 parts
    expect(csv[0]).toMatch(/^when\.part,/);
    const v = loadDatasheetView(kb, `${VIEW}/datasheet.jsonl`);
    expect(v.header.sources[0]).toMatchObject({ id: "s1", name: "C125627.pdf", file: "source/C125627.pdf", kept: `${VIEW}/source/C125627.pdf` });
    expect(v.records.find((r) => r.kind === "ordering")).toMatchObject({ inputs: { part: { default: "GL5528" } }, code: { template: "{part}" } });
    expect(v.records.find((r) => r.id === "family.r10")).toMatchObject({ kind: "claim", column: "data/family.csv#r10", label: "Light resistance at 10 lux", unit: "kOhm", from: { source: "s1", page: 3 } });
    // The README keeps identity only; the kept copy and the variant names come back on read.
    const { fm } = parseFrontMatter(read(kb, `${CELL}/README.md`));
    expect(fm.datasheet).toBeUndefined();
    expect(fm.datasheetFile).toBeUndefined();
    expect(fm.source).toBeUndefined();
    // Series names that aren't a variant (GL5537, GL5637) stay; the 13 variant names go (read gives them back).
    expect(fm.keywords).toEqual(["LDR", "photoresistor", "CdS", "light dependent resistor", "GL5537", "GL5637", "Senba", "LCSC C125627"]);
    const after = libOf(kb).cells["GL55-GL56"]!;
    expect(after.parameters).toEqual(before.parameters);
    expect(after.mpn).toEqual(before.mpn);
    expect(after.data).toEqual(before.data);
    expect(after.datasheetFile?.path).toBe(`${VIEW}/source/C125627.pdf`);
    for (const k of before.keywords ?? []) expect(after.keywords).toContain(k);
    // The reading still reads (empty, as it was).
    expect(readingFromView(v, VIEW).part.mpn).toBe("GL5528");
  });

  it("a single fixed part keeps nothing; a library table becomes data/ordering.csv with its rules kept and an issue", () => {
    const kb = kb17();
    const before = libOf(kb).cells["RC1"]!;
    migrateKbV18(kb, { now: "2026-12-15T00:00:00.000Z" });
    expect(has(kb, "libraries/parts/FIXED1/views/datasheet/datasheet.jsonl")).toBe(false);
    expect(has(kb, `${V18_BACKUP}/libraries/parts/FIXED1/knowledge/family.json`)).toBe(true);
    expect(read(kb, "libraries/parts/RC1/views/datasheet/data/ordering.csv")).toBe("value,identity.mpn\n10k,RC1-10K\n");
    expect(has(kb, `${V18_BACKUP}/libraries/parts/RC1/table.jsonl`)).toBe(true);
    const after = libOf(kb).cells["RC1"]!;
    expect(after.table).toEqual(before.table);
    expect(after.constraints).toEqual(before.constraints);
    const v = loadDatasheetView(kb, "libraries/parts/RC1/views/datasheet/datasheet.jsonl");
    expect(v.records.find((r) => r.kind === "issue")).toMatchObject({ type: "missing", about: ["ordering"] });
  });

  it("is idempotent; a dry run changes nothing; a crash part-way finishes on the next run", () => {
    const kb = kb17();
    expect(migrateKbV18(kb, { dryRun: true }).converted.length).toBeGreaterThan(0);
    expect(has(kb, `${VIEW}/datasheet.json`)).toBe(true);
    expect(() => migrateKbV18(kb, { _crashAfter: 2 })).toThrow(/cut short/);
    migrateKbV18(kb, { now: "2026-12-15T00:00:00.000Z" });
    const text = read(kb, `${VIEW}/datasheet.jsonl`);
    expect(has(kb, `${CELL}/knowledge/family.json`)).toBe(false);
    expect(migrateKbV18(kb).already).toBe(true);
    // Forced again (the step recorded as not done): still nothing new.
    const cfg = JSON.parse(read(kb, "_kb/kb.json"));
    put(kb, "_kb/kb.json", j({ ...cfg, kbV18Steps: [] }));
    const again = migrateKbV18(kb);
    expect(again.moved).toEqual([]);
    expect(read(kb, `${VIEW}/datasheet.jsonl`)).toBe(text);
  });

  it("a library save keeps the reading's records and what tools added; the README stays trimmed", () => {
    const kb = kb17();
    migrateKbV18(kb, { now: "2026-12-15T00:00:00.000Z" });
    let v = loadDatasheetView(kb, `${VIEW}/datasheet.jsonl`);
    const prev = { ...v.files };
    v = setGroups(v, "family", groupsByColumn(v, "family", "peak"), { kind: "human", id: "Ben" });
    v = addClaim(v, { quantity: "pin", pin: { name: "1", numbers: { DIP: "1" } }, from: { page: 2 } }, { kind: "human", id: "Ben" }).view;
    writeDatasheetView(kb, VIEW, v, prev);
    const lib = libOf(kb);
    const { "README.md": _r, ...files } = saveLibrary(lib);
    writeLibraryCells(join(kb, "libraries/parts"), files, ["GL55-GL56"]);
    const w = loadDatasheetView(kb, `${VIEW}/datasheet.jsonl`);
    expect(w.records.find((r) => r.id === "p1")).toBeTruthy();
    expect((w.records.find((r) => r.id === "family")?.groups as unknown[]).length).toBe(2);
    expect(parseFrontMatter(read(kb, `${CELL}/README.md`)).fm.datasheetFile).toBeUndefined();
    expect(LibraryCell.safeParse(libOf(kb).cells["GL55-GL56"]).success).toBe(true);
  });

  it("the GL55 test case: two groups by spectral peak, r10 as a claim at 10 lx, a figure, the two issues of 2026-12-12", () => {
    const kb = kb17();
    migrateKbV18(kb, { now: "2026-12-15T00:00:00.000Z" });
    let v = loadDatasheetView(kb, `${VIEW}/datasheet.jsonl`);
    const prev = { ...v.files };
    const groups = groupsByColumn(v, "family", "peak");
    expect(groups.map((g) => g.id)).toEqual(["peak-540", "peak-560"]);
    v = setGroups(v, "family", groups, { kind: "human", id: "Ben" });
    // r10 as a claim on the table's column, at its printed condition (the column's label says "at 10 lux").
    const r10 = addClaim(v, { id: "r10", quantity: "light_resistance", column: "data/family.csv#r10", at: { illuminance: "10 lx" }, from: { page: 3 } }, { kind: "agent", id: "claude-opus-5-5" }, undefined, "the table's column label, page 3");
    v = r10.view;
    // Fig. 4: test points (made up for the test, not a reading of the real figure: p1 traces it).
    v = addFigure(v, { id: "fig4", title: "Fig. 4 (test points)", x: { quantity: "illuminance", unit: "lx", log: true }, y: { quantity: "resistance", unit: "kOhm", log: true }, points: [[1, 1], [10, 2]], variants: ["GL5537-2"], from: { page: 5 }, how: "test data" }, { kind: "human", id: "test" }).view;
    v = raiseIssue(v, { type: "contradicts", about: ["r10", "fig4"], variants: ["GL5537-2"], follows: "r10", text: "GL5537-2's table row and Fig. 4 disagree (the g13 pilot's checks, 2026-12-12); a model follows the table row" }, { kind: "human", id: "Ben" }).view;
    v = raiseIssue(v, { type: "missing", about: ["family"], variants: ["peak-540", "peak-560"], text: "one spectral response curve for two groups (peaks 540 and 560 nm)" }, { kind: "human", id: "Ben" }).view;
    writeDatasheetView(kb, VIEW, v, prev);
    const w = loadDatasheetView(kb, `${VIEW}/datasheet.jsonl`);
    expect(w.files["data/fig4.csv"]).toBe("illuminance [lx],resistance [kOhm]\n1,1\n10,2\n");
    expect(w.records.filter((r) => r.kind === "issue").map((r) => r.type)).toEqual(["contradicts", "missing"]);
    expect(w.records.find((r) => r.id === "r10")?.by).toMatchObject({ kind: "agent", model: "claude-opus-5-5", how: "the table's column label, page 3" });
    // The library still reads it, with the same family.
    expect(libOf(kb).cells["GL55-GL56"]!.data?.rows).toHaveLength(13);
  });
});

describe("kbSchemaVersion 18 with a datasheet.jsonl already there (batch 37 fixA)", () => {
  it("adds the family's records to it and never replaces what it holds", () => {
    const kb = kb17();
    // A cell whose reading was already written as records (no datasheet.json) and whose family.json is still there.
    put(kb, "libraries/parts/RC1/views/datasheet/datasheet.jsonl", `${JSON.stringify({ kind: "datasheet", schemaVersion: 4, part: { mpn: "RC1" }, sources: [{ id: "s1", name: "rc1.pdf" }] })}\n${JSON.stringify({ kind: "claim", id: "q1", quantity: "dark_resistance", min: "1", unit: "MOhm", by: { kind: "human", id: "Ben", at: "2026-12-14" } })}\n{not json, kept as it is\n`);
    const m = migrateKbV18(kb, { now: "2026-12-15T00:00:00.000Z" });
    expect(m.already).toBe(false);
    const t = read(kb, "libraries/parts/RC1/views/datasheet/datasheet.jsonl");
    expect(t).toContain('"id":"q1"');
    expect(t).toContain("{not json, kept as it is");
    expect(t).toContain('"sources":[{"id":"s1"');
    expect(t).toMatch(/"kind":"ordering"/);
    expect(has(kb, `${V18_BACKUP}/libraries/parts/RC1/knowledge/family.json`)).toBe(true);
    // Twice: the same.
    migrateKbV18(kb, { now: "2026-12-15T00:00:01.000Z" });
    expect(read(kb, "libraries/parts/RC1/views/datasheet/datasheet.jsonl")).toBe(t);
  });
});

