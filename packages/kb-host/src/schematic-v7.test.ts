/** Night B's `schematic` step (D0482, batch 27 e16) on a copy of the cards fixture knowledge base. */
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadProject, saveProject, saveProjectV24, SCHEMATIC_FILE } from "@zhinu/core";
import { readCellReadme } from "@zhinu/kb";
import { migrateKbV7 } from "./kb-v7.ts";
import { readCellDesignFiles, schematicStep } from "./schematic-v7.ts";

const FIXTURE = join(import.meta.dirname, "../../../fixtures/cards/kb-v6");
const CELL = "projects/cards/card-a";
const tmps: string[] = [];
afterEach(() => {
  for (const t of tmps.splice(0)) rmSync(t, { recursive: true, force: true });
});
function copy(): string {
  const kb = join(mkdtempSync(join(tmpdir(), "zhinu-sch-v7-")), "kb");
  tmps.push(kb, join(kb, ".."));
  cpSync(FIXTURE, kb, { recursive: true });
  // The fixture's designs as v24 files (the shape a v6 knowledge base has), whatever its build wrote.
  for (const cell of [CELL, "projects/cards/card-b", "projects/board-1/board-1"]) {
    const files = readCellDesignFiles(kb, cell);
    const { project, history } = loadProject(files);
    for (const [k, t] of Object.entries(saveProjectV24(project, history, 24))) if (/^(project\.json|sheets\/|provenance\.json|history\/log\.jsonl|libraries\.json|nets\.json)/.test(k)) writeFileSync(join(kb, cell, "views/schematic", k), t);
    for (const k of Object.keys(files)) if (k === SCHEMATIC_FILE || /^kicad\/|^history\/\d{4}/.test(k)) rmSync(join(kb, cell, "views/schematic", k));
  }
  writeFileSync(join(kb, CELL, "README.md"), "---\nid: card-a\nkind: cell\nschemaVersion: 3\ntitle: Card A\n---\n\n# Card A\n");
  writeFileSync(join(kb, CELL, "views/schematic/masks.json"), `${JSON.stringify({ schemaVersion: 1, on: [], off: ["jlc-basic"], by: "Ben", at: "2026-11-30T02:57:48.784Z" })}\n`);
  return kb;
}
const before = (kb: string, cell: string) => loadProject(readCellDesignFiles(kb, cell));

describe("night B's schematic step (D0482)", () => {
  it("converts every cell's schematic to schematic.jsonl, the same design; old files to the backups; masks to the README; a second run does nothing", () => {
    const kb = copy();
    const old = before(kb, CELL);
    const m = migrateKbV7(kb, { steps: [schematicStep], now: "2026-12-07T01:00:00Z" });
    expect(m.already).toBe(false);
    const view = join(kb, CELL, "views/schematic");
    expect(existsSync(join(view, SCHEMATIC_FILE))).toBe(true);
    expect(existsSync(join(view, "project.json"))).toBe(false);
    expect(existsSync(join(view, "sheets"))).toBe(false);
    expect(existsSync(join(kb, "_kb/local/backups/kb-v7", CELL, "views/schematic/project.json"))).toBe(true);
    const now = before(kb, CELL);
    expect({ ...now.project, sheets: {} }).toEqual({ ...old.project, sheets: {} });
    const sorted = (p: typeof old.project) => Object.values(p.sheets).map((d) => [d.symbols, d.wires, d.labels, d.junctions].map((a) => a.map((x) => JSON.stringify(x, (_k, v) => (typeof v === "number" ? Math.round(v * 1e4) / 1e4 : v))).sort()));
    expect(sorted(now.project)).toEqual(sorted(old.project));
    expect(Object.keys(now.project.provenance).length).toBe(Object.keys(old.project.provenance).length);
    expect(now.history.map((b) => b.changes)).toEqual(old.history.map((b) => b.changes));
    // Masks on / off in the cell README's front matter.
    expect(existsSync(join(view, "masks.json"))).toBe(false);
    expect(readCellReadme(readFileSync(join(kb, CELL, "README.md"), "utf8"))!.meta.masks).toEqual({ on: [], off: ["jlc-basic"], by: "Ben", at: "2026-11-30T02:57:48.784Z" });
    expect(m.notes.join("\n")).toMatch(/schematic\(s\) to schematic.jsonl: \d+ objects, \d+ provenance entries/);
    expect(migrateKbV7(kb, { steps: [schematicStep] }).already).toBe(true);
  });

  it("a run cut short finishes on the next run with the same result", () => {
    const kb = copy();
    const old = before(kb, CELL);
    expect(() => migrateKbV7(kb, { steps: [schematicStep], _crashAfter: 3 })).toThrow(/cut short/);
    const m = migrateKbV7(kb, { steps: [schematicStep] });
    expect(m.steps[0]).toMatchObject({ id: "schematic", resumed: true });
    expect(existsSync(join(kb, CELL, "views/schematic/project.json"))).toBe(false);
    expect(before(kb, CELL).project.provenance).toEqual(old.project.provenance);
  });

  it("a cell a v25 Zhinü saved already only has its old files put away", () => {
    const kb = copy();
    const files = readCellDesignFiles(kb, CELL);
    // What a session's first v25 save leaves if it stops before removing the old files.
    const { project, history } = loadProject(files);
    writeFileSync(join(kb, CELL, "views/schematic", SCHEMATIC_FILE), saveProject(project, history)[SCHEMATIC_FILE]!);
    const m = migrateKbV7(kb, { steps: [schematicStep] });
    expect(m.notes.join("\n")).toMatch(/already v25/);
    expect(existsSync(join(kb, CELL, "views/schematic/project.json"))).toBe(false);
  });

  it("a v0 masks.json (a bare list of ids that are on) moves into the README as on / off", () => {
    const kb = copy();
    writeFileSync(join(kb, CELL, "views/schematic/masks.json"), `${JSON.stringify(["drawer"])}\n`);
    migrateKbV7(kb, { steps: [schematicStep] });
    expect(readCellReadme(readFileSync(join(kb, CELL, "README.md"), "utf8"))!.meta.masks).toEqual({ on: ["drawer"], off: [] });
  });
});
