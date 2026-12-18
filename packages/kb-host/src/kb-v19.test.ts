/**
 * Batch 37 H1's migration (kbSchemaVersion → 19; Qixi Q0037) on made-up knowledge bases: every view's knowledge merges
 * into the cell's one `knowledge/knowledge.jsonl` (ids kept; a clash renamed and logged; the same node once), other
 * files of a view's knowledge/ move to the cell's (a taken name gets " (from <view>)"), a layout measurement gains
 * `view: "layout"`, a `derived/` directly under a cell moves into `knowledge/derived/`; backups first; idempotent; a
 * dry run writes nothing; a crash at any point finishes on the next run; a symbolic link is left; a file it can't read
 * leaves its cell whole.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { readKnowledgeFile, writeKnowledgeFile, type KnowledgeNode } from "@zhinu/kb";
import { afterEach, describe, expect, it } from "vitest";
import { migrateKbV19, V19_BACKUP, viewKnowledgeFindings } from "./kb-v19.ts";

const put = (kb: string, rel: string, text: string) => {
  mkdirSync(dirname(join(kb, rel)), { recursive: true });
  writeFileSync(join(kb, rel), text);
};
const read = (kb: string, rel: string) => readFileSync(join(kb, rel), "utf8");
const has = (kb: string, rel: string) => existsSync(join(kb, rel));
const j = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
const nodesOf = (kb: string, rel: string) => readKnowledgeFile(read(kb, rel), { fill: false }).nodes;

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const C = "projects/amp/ecc83-pp";
const L = "libraries/generic/gl55";
const node = (id: string, kind: string, text: string, extra: Record<string, unknown> = {}) => ({ id, kind, text, ...extra }) as KnowledgeNode;

function kbAt(version = 17): string {
  const kb = mkdtempSync(join(tmpdir(), "kb-v19-"));
  dirs.push(kb);
  put(kb, "_kb/kb.json", j({ format: "zhinu-kb", kbSchemaVersion: version, name: "T" }));
  put(kb, `${C}/README.md`, "---\nid: ecc83-pp\nkind: cell\ntitle: ECC83\n---\n");
  // The cell's own knowledge (Niulang's interface) and the views', like Ben's ecc83-pp (56 nodes in the schematic view).
  put(kb, `${C}/knowledge/knowledge.jsonl`, writeKnowledgeFile([node("if-1", "interface", "board on standoffs"), node("same", "note", "same in both")]));
  put(kb, `${C}/views/schematic/knowledge/knowledge.jsonl`, writeKnowledgeFile([
    node("f-r4", "role", "R4 is the grid leak", { about: [{ subject: "part:r4", alias: "R4" }] }),
    node("same", "note", "same in both"),
    node("if-1", "note", "a schematic note that happens to share the id"),
  ]));
  put(kb, `${C}/views/schematic/knowledge/decisions/0001-tube.md`, "---\nid: dec-1\nkind: decision\n---\nWhy ECC83.\n");
  put(kb, `${C}/views/schematic/knowledge/debug/tree.json`, j({ id: "t" }));
  put(kb, `${C}/views/layout/knowledge/knowledge.jsonl`, writeKnowledgeFile([node("measure-a", "measurement", "", { uses: { a: { pad: "R1.1" }, b: { pad: "R1.2" } }, from: [0, 0], to: [1, 0], name: "Measurement 1" })]));
  put(kb, `${C}/views/3d/knowledge/knowledge.jsonl`, writeKnowledgeFile([node("m3d", "measurement", "", { type: "distance", value: 4, uses: { a: { ref: "x" }, b: { ref: "y" } } })]));
  put(kb, `${C}/views/config/knowledge/knowledge.jsonl`, writeKnowledgeFile([node("cfg-note", "note", "why the 12AX7 config", { about: [{ subject: "config:ecc83-pp/12ax7" }] })]));
  put(kb, `${C}/views/3d/knowledge/notes.md`, "3d notes\n");
  put(kb, `${C}/knowledge/notes.md`, "cell notes\n");
  put(kb, `${C}/derived/report.csv`, "a,b\n");
  // A library cell with only a derived/ at its top.
  put(kb, `${L}/README.md`, "---\nid: gl55\nkind: cell\n---\n");
  put(kb, `${L}/derived/page-1.txt`, "text\n");
  return kb;
}

describe("kbSchemaVersion 19: one knowledge home per cell (Q0037)", () => {
  it("merges every view's knowledge into the cell's, keeping ids, renaming a clash, once for the same node", () => {
    const kb = kbAt();
    const before = { cell: read(kb, `${C}/knowledge/knowledge.jsonl`), sch: read(kb, `${C}/views/schematic/knowledge/knowledge.jsonl`) };
    const m = migrateKbV19(kb, { now: "2026-12-15T00:00:00.000Z" });
    expect(m.already).toBe(false);
    expect(m.to).toBe(19);
    const nodes = nodesOf(kb, `${C}/knowledge/knowledge.jsonl`);
    const ids = nodes.map((n) => n.id).sort();
    expect(ids).toEqual(["cfg-note", "f-r4", "if-1", "if-1~schematic", "m3d", "measure-a", "same"]);
    // Counted: 3 + 1 + 1 + 1 view nodes, minus the same node once: nothing lost.
    expect(nodes.find((n) => n.id === "if-1")!.kind).toBe("interface");
    expect(nodes.find((n) => n.id === "if-1~schematic")!.text).toMatch(/share the id/);
    expect(m.cells.find((c) => c.cell === C)!.renamed).toEqual(["if-1 → if-1~schematic (schematic)"]);
    // The layout's measurement says it is the layout's; Niulang's 3D one is left as it was.
    expect((nodes.find((n) => n.id === "measure-a") as Record<string, unknown>).view).toBe("layout");
    expect((nodes.find((n) => n.id === "m3d") as Record<string, unknown>).view).toBeUndefined();
    // No knowledge/ under a view; the other files moved; a taken name kept both.
    for (const v of ["schematic", "layout", "3d", "config"]) expect(has(kb, `${C}/views/${v}/knowledge`)).toBe(false);
    expect(read(kb, `${C}/knowledge/decisions/0001-tube.md`)).toMatch(/Why ECC83/);
    expect(has(kb, `${C}/knowledge/debug/tree.json`)).toBe(true);
    expect(read(kb, `${C}/knowledge/notes.md`)).toBe("cell notes\n");
    expect(read(kb, `${C}/knowledge/notes (from 3d).md`)).toBe("3d notes\n");
    // derived/ under a cell → knowledge/derived/.
    expect(has(kb, `${C}/derived`)).toBe(false);
    expect(read(kb, `${C}/knowledge/derived/report.csv`)).toBe("a,b\n");
    expect(has(kb, `${L}/derived`)).toBe(false);
    expect(read(kb, `${L}/knowledge/derived/page-1.txt`)).toBe("text\n");
    // Backups first: the cell's file as it was and each view's file.
    expect(read(kb, `${V19_BACKUP}/${C}/knowledge/knowledge.jsonl`)).toBe(before.cell);
    expect(read(kb, `${V19_BACKUP}/${C}/views/schematic/knowledge/knowledge.jsonl`)).toBe(before.sch);
    const cfg = JSON.parse(read(kb, "_kb/kb.json"));
    expect(cfg.kbSchemaVersion).toBe(19);
    expect(cfg.kbV19Steps).toEqual(["one-knowledge-home", "fmea-rows"]);
    expect(has(kb, m.record!)).toBe(true);
    expect(viewKnowledgeFindings(kb)).toEqual([]);
  });

  it("is idempotent: a second run changes nothing", () => {
    const kb = kbAt();
    migrateKbV19(kb, { now: "2026-12-15T00:00:00.000Z" });
    const after = read(kb, `${C}/knowledge/knowledge.jsonl`);
    const again = migrateKbV19(kb, { now: "2026-12-15T01:00:00.000Z" });
    expect(again.already).toBe(true);
    expect(read(kb, `${C}/knowledge/knowledge.jsonl`)).toBe(after);
  });

  it("writes nothing on a dry run", () => {
    const kb = kbAt();
    const m = migrateKbV19(kb, { dryRun: true });
    expect(m.moved.length).toBeGreaterThan(0);
    expect(has(kb, `${C}/views/schematic/knowledge/knowledge.jsonl`)).toBe(true);
    expect(JSON.parse(read(kb, "_kb/kb.json")).kbSchemaVersion).toBe(17);
  });

  it("finishes a run cut short at any point, losing nothing", () => {
    const plan = migrateKbV19(kbAt(), { dryRun: true });
    const steps = plan.moved.length + plan.rewritten.length;
    expect(steps).toBeGreaterThan(10);
    for (let k = 0; k < steps; k++) {
      const kb = kbAt();
      expect(() => migrateKbV19(kb, { now: "2026-12-15T00:00:00.000Z", _crashAfter: k })).toThrow(/cut short/);
      migrateKbV19(kb, { now: "2026-12-15T00:05:00.000Z" });
      const ids = nodesOf(kb, `${C}/knowledge/knowledge.jsonl`).map((n) => n.id).sort();
      expect(ids, `crash after ${k}`).toEqual(["cfg-note", "f-r4", "if-1", "if-1~schematic", "m3d", "measure-a", "same"]);
      expect(has(kb, `${C}/views/schematic/knowledge`), `crash after ${k}`).toBe(false);
      expect(JSON.parse(read(kb, "_kb/kb.json")).kbSchemaVersion).toBe(19);
    }
  });

  it("runs on a knowledge base at 18 (after X1's step) and on one made at 19 does nothing", () => {
    const kb = kbAt(18);
    expect(migrateKbV19(kb).to).toBe(19);
    const fresh = kbAt(19);
    expect(migrateKbV19(fresh).already).toBe(true);
    // Made at 19, but with view knowledge someone copied in: kb check says so.
    expect(viewKnowledgeFindings(fresh).map((f) => f.code)).toContain("knowledge-under-view");
  });

  it("never follows a symbolic link, and leaves a cell whole when one of its files can't be read", () => {
    const kb = kbAt();
    const outside = mkdtempSync(join(tmpdir(), "kb-v19-out-"));
    dirs.push(outside);
    put(outside, "knowledge.jsonl", writeKnowledgeFile([node("secret", "note", "outside")]));
    symlinkSync(outside, join(kb, `${C}/views/firmware`));
    put(kb, "projects/amp/broken/README.md", "---\nid: broken\nkind: cell\n---\n");
    put(kb, "projects/amp/broken/views/schematic/knowledge/knowledge.jsonl", '{"kind":"knowledge","schemaVersion":99}\n');
    const m = migrateKbV19(kb);
    expect(nodesOf(kb, `${C}/knowledge/knowledge.jsonl`).some((n) => n.id === "secret")).toBe(false);
    expect(has(outside, "knowledge.jsonl")).toBe(true);
    expect(m.notes.join("\n")).toMatch(/symbolic link/);
    expect(has(kb, "projects/amp/broken/views/schematic/knowledge/knowledge.jsonl")).toBe(true);
    expect(m.notes.join("\n")).toMatch(/broken.*can't be read/);
  });
});

describe("kbSchemaVersion 19: a crafted link inside the cell (fixE)", () => {
  it("never moves a view's file through a link in the cell's knowledge/ (or derived/) to outside the knowledge base", () => {
    const kb = kbAt();
    const outside = mkdtempSync(join(tmpdir(), "kb-v19-out-"));
    dirs.push(outside);
    // The cell's knowledge/sim is a link to a folder outside; the view has a file that would move under it.
    symlinkSync(outside, join(kb, `${C}/knowledge/sim`));
    put(kb, `${C}/views/schematic/knowledge/sim/evil.cir`, "* would land outside\n");
    put(kb, `${C}/derived/report.txt`, "cache");
    symlinkSync(outside, join(kb, `${C}/knowledge/derived`));
    const m = migrateKbV19(kb);
    expect(has(outside, "evil.cir")).toBe(false);
    expect(has(outside, "report.txt")).toBe(false);
    expect(has(kb, `${C}/views/schematic/knowledge/sim/evil.cir`)).toBe(true);
    expect(has(kb, `${C}/derived/report.txt`)).toBe(true);
    expect(m.notes.join("\n")).toMatch(/symbolic link on the way/);
  });
});

describe("kbSchemaVersion 19, batch 37 H3's step: fault-notes become FMEA rows (Q0039)", () => {
  it("folds each fault-note into its row's failure-mode node, backs the file up, and runs once; a 19 without the step gets it", () => {
    const kb = kbAt(19);
    put(kb, "_kb/kb.json", j({ format: "zhinu-kb", kbSchemaVersion: 19, name: "T", kbV19Steps: ["one-knowledge-home"] }));
    rmSync(join(kb, C, "views"), { recursive: true });
    rmSync(join(kb, C, "derived"), { recursive: true });
    rmSync(join(kb, L, "derived"), { recursive: true });
    const before = writeKnowledgeFile([
      node("if-1", "interface", "board on standoffs"),
      node("fault-note:V1.open", "fault-note", "Ben: no output at all", { row: "V1.open", severity: 9 }),
      node("fault-note:C4.short", "fault-note", "About FMEA row C4.short.", { row: "C4.short", check: { basis: "b", verification: { level: "verified", by: "Ben" } } }),
    ]);
    put(kb, `${C}/knowledge/knowledge.jsonl`, before);
    const m = migrateKbV19(kb, { now: "2026-12-15T03:00:00Z" });
    expect(m.already).toBe(false);
    expect(m.steps.map((s) => s.id)).toEqual(["fmea-rows"]);
    const nodes = nodesOf(kb, `${C}/knowledge/knowledge.jsonl`);
    const by = (id: string) => nodes.find((n) => n.id === id) as Record<string, unknown>;
    expect(nodes.map((n) => n.id).sort()).toEqual(["fmea:C4.short", "fmea:V1.open", "if-1"]);
    expect(by("fmea:V1.open")).toMatchObject({ kind: "failure-mode", row: "V1.open", severity: 9, note: "Ben: no output at all" });
    // The default text of an old note isn't a note.
    expect(by("fmea:C4.short")).toMatchObject({ kind: "failure-mode", row: "C4.short", check: { basis: "b", verification: { level: "verified" } } });
    expect(by("fmea:C4.short").note).toBeUndefined();
    expect(read(kb, `${V19_BACKUP}-fmea/${C}/knowledge/knowledge.jsonl`)).toBe(before);
    expect(JSON.parse(read(kb, "_kb/kb.json")).kbV19Steps).toEqual(["one-knowledge-home", "fmea-rows"]);
    // Idempotent.
    const text = read(kb, `${C}/knowledge/knowledge.jsonl`);
    expect(migrateKbV19(kb).already).toBe(true);
    expect(read(kb, `${C}/knowledge/knowledge.jsonl`)).toBe(text);
  });

  it("from 17, both steps in order: the view's fault-notes merge into the cell, then become rows", () => {
    const kb = kbAt(17);
    put(kb, `${C}/views/schematic/knowledge/knowledge.jsonl`, writeKnowledgeFile([node("fault-note:R4.open", "fault-note", "grid floats", { row: "R4.open", severity: 6 })]));
    const m = migrateKbV19(kb, { now: "2026-12-15T03:00:00Z" });
    expect(m.steps.map((s) => s.id)).toEqual(["one-knowledge-home", "fmea-rows"]);
    const nodes = nodesOf(kb, `${C}/knowledge/knowledge.jsonl`);
    expect(nodes.find((n) => n.id === "fmea:R4.open")).toMatchObject({ kind: "failure-mode", severity: 6, note: "grid floats" });
    expect(nodes.some((n) => n.kind === "fault-note")).toBe(false);
  });
});
