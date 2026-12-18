/** The first v25 save of a cell still in v24 (D0482 review fix): old files to the backups, logged, never deleted. */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { loadProject, type Project, saveProject, saveProjectV24 } from "@zhinu/core";
import { readProjectDir, writeProjectDir } from "./workspace.ts";

const tmps: string[] = [];
afterEach(() => {
  for (const t of tmps.splice(0)) rmSync(t, { recursive: true, force: true });
});
const project = (): Project => ({
  schemaVersion: 30, name: "c", rootFile: "c.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
  sheets: { "c.kicad_sch": { file: "c.kicad_sch", uuid: "root", libSymbols: {}, symbols: [], wires: [{ uuid: "w1", a: { x: 0, y: 0 }, b: { x: 2.54, y: 0 } }], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
});

it("moves a cell's v24 files to _kb/local/backups/kb-v7/ on its first v25 save, with a log", () => {
  const kb = mkdtempSync(join(tmpdir(), "zhinu-save-v25-"));
  tmps.push(kb);
  mkdirSync(join(kb, "_kb"), { recursive: true });
  writeFileSync(join(kb, "_kb/kb.json"), JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 7, name: "T" }));
  const dir = join(kb, "projects/p/c/views/schematic");
  mkdirSync(dir, { recursive: true });
  writeProjectDir(dir, saveProjectV24(project(), [], 24));
  expect(existsSync(join(dir, "project.json"))).toBe(true);
  const { project: p, history } = loadProject(readProjectDir(dir)!);
  writeProjectDir(dir, saveProject(p, history));
  expect(existsSync(join(dir, "schematic.jsonl"))).toBe(true);
  expect(existsSync(join(dir, "project.json"))).toBe(false);
  expect(existsSync(join(dir, "sheets"))).toBe(false);
  const backup = join(kb, "_kb/local/backups/kb-v7/projects/p/c/views/schematic");
  expect(readFileSync(join(backup, "project.json"), "utf8")).toContain('"schemaVersion": 24');
  expect(existsSync(join(backup, "sheets/c.json"))).toBe(true);
  const logs = readdirSync(join(kb, "_kb/local/migrations")).filter((f) => f.startsWith("v25-on-save-"));
  expect(logs).toHaveLength(1);
  expect(JSON.parse(readFileSync(join(kb, "_kb/local/migrations", logs[0]!), "utf8"))).toMatchObject({ cell: "projects/p/c", decisions: ["D0482"] });
  expect(loadProject(readProjectDir(dir)!).project.sheets["c.kicad_sch"]!.wires).toEqual(p.sheets["c.kicad_sch"]!.wires);
});
