/** Cells by id across the knowledge base (Qixi Q0007, batch 27 e10): links by id, moving a cell between projects, the v6 `cell-ids` step. */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cellReadmeText, readProjectReadme } from "@zhinu/kb";
import { cellIdFindings, cellIndex, duplicateCellIds, findCellByRef, moveCell, readCellTableText, uniqueCellId, writeCellTableText } from "./cell-index.ts";
import { migrateKbV6 } from "./cell-layout.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const j = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

/** cards (card-a, card-b), board-1, workstation (board-1 + a slot), server-line (links card-a): the v6 layout. */
function kb(): { kb: string; put: (rel: string, text: string) => void } {
  const root = mkdtempSync(join(tmpdir(), "qixi-cells-"));
  dirs.push(root);
  const put = (rel: string, text: string) => {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
  };
  put("_kb/kb.json", j({ format: "zhinu-kb", kbSchemaVersion: 6, name: "Cards" }));
  const project = (p: string, title: string, main?: string) => put(`projects/${p}/README.md`, `---\nid: project-${p}\nkind: project\nschemaVersion: 2\ntitle: ${title}\n${main ? `main: ${main}\n` : ""}---\n\n# ${title}\n`);
  const cell = (dir: string, id: string, title: string) => {
    put(`${dir}/README.md`, cellReadmeText({ id, kind: "cell", schemaVersion: 3, title }, `# ${title}\n`));
    put(`${dir}/views/schematic/project.json`, j({ format: "zhinu", name: id, rootFile: `${id}.kicad_sch` }));
  };
  project("cards", "Cards");
  cell("projects/cards/card-a", "card-a", "Card A");
  cell("projects/cards/card-b", "card-b", "Card B");
  project("board-1", "Board 1", "board-1");
  cell("projects/board-1/board-1", "board-1", "Board 1");
  project("workstation", "Workstation", "workstation");
  cell("projects/workstation/workstation", "workstation", "Workstation");
  put("projects/workstation/workstation/views/schematic/sheets/workstation.kicad_sch.json", j({ symbols: [{ fields: { Reference: "A1", Zhinu_Item: "board-1" } }, { fields: { Reference: "A2", Zhinu_Item: "card-a" } }] }));
  project("server-line", "Server line", "server");
  cell("projects/server-line/server", "server", "Server");
  // server-line links card-a by its old folder path (before Q0007), and a unit record names card-a's folder.
  put("projects/server-line/server/views/schematic/sheets/server.kicad_sch.json", j({ symbols: [{ fields: { Reference: "A1", Zhinu_Item: "projects/cards/card-a/views/schematic" } }] }));
  put("projects/cards/card-a/production/units/CA-0001/record.md", "---\nid: unit-CA-0001\nkind: unit\nserial: CA-0001\ntype: board\nitem: projects/cards/card-a/views/schematic\n---\n");
  return { kb: root, put };
}

describe("cells by id (Q0007)", () => {
  it("indexes every cell; finds one by id, by path inside it, by an old path, by folder name", () => {
    const { kb: root } = kb();
    expect(cellIndex(root).map((c) => c.id)).toEqual(["board-1", "card-a", "card-b", "server", "workstation"]);
    expect(findCellByRef(root, "card-a")?.dir).toBe("projects/cards/card-a");
    expect(findCellByRef(root, "projects/cards/card-a/views/schematic")?.id).toBe("card-a");
    expect(findCellByRef(root, "projects/old-home/card-a/hardware")?.id).toBe("card-a");
    expect(findCellByRef(root, "nope")).toBeUndefined();
    expect(duplicateCellIds(root).size).toBe(0);
  });

  it("a duplicate id resolves to neither and is reported", () => {
    const { kb: root, put } = kb();
    put("projects/board-1/card-a-copy/README.md", cellReadmeText({ id: "card-a", kind: "cell", schemaVersion: 3, title: "copy" }, ""));
    expect(duplicateCellIds(root).get("card-a")).toEqual(["projects/board-1/card-a-copy", "projects/cards/card-a"]);
    // Found by path still, but its id isn't its alone: a link keeps the path.
    expect(findCellByRef(root, "projects/cards/card-a")?.dir).toBe("projects/cards/card-a");
    expect(uniqueCellId(root, "projects/cards/card-a")).toBeUndefined();
    expect(uniqueCellId(root, "card-b")).toBe("card-b");
    // kb check: every duplicate, a folder-named cell's and a library cell's too.
    put("libraries/parts/card-b/README.md", cellReadmeText({ id: "card-b", kind: "cell", schemaVersion: 3, title: "lib" }, ""));
    put("projects/board-1/server/views/schematic/project.json", "{}\n"); // no README: its id is its folder name, "server"
    expect(cellIdFindings(root).map((f) => f.message.split(":")[0]).sort()).toEqual(['cell id "card-a" is carried by projects/board-1/card-a-copy and projects/cards/card-a', 'cell id "card-b" is carried by libraries/parts/card-b and projects/cards/card-b', 'cell id "server" is carried by projects/board-1/server and projects/server-line/server']);
    expect(findCellByRef(root, "card-a")).toBeUndefined();
  });

  it("card-a linked from two projects; moving it keeps the id link and rewrites the path link", () => {
    const { kb: root, put } = kb();
    const dry = moveCell(root, "card-a", "shared-cards", { dryRun: true, by: "Ben" });
    expect(dry.to).toBe("projects/shared-cards/card-a.cell");
    expect(existsSync(join(root, "projects/cards/card-a"))).toBe(true);
    const r = moveCell(root, "card-a", "Shared cards", { by: "Ben", now: "2026-12-05T23:00:00Z" });
    expect(r).toMatchObject({ id: "card-a", from: "projects/cards/card-a", to: "projects/shared-cards/card-a.cell" });
    expect(r.notes).toContain("projects/shared-cards: a new project");
    expect(readProjectReadme(readFileSync(join(root, "projects/shared-cards/README.md"), "utf8"))?.meta.title).toBe("Shared cards");
    // The id link (workstation) needed nothing; the path link (server-line) follows; the unit moved with its cell.
    expect(readFileSync(join(root, "projects/workstation/workstation/views/schematic/sheets/workstation.kicad_sch.json"), "utf8")).toContain('"Zhinu_Item": "card-a"');
    expect(readFileSync(join(root, "projects/server-line/server/views/schematic/sheets/server.kicad_sch.json"), "utf8")).toContain('"Zhinu_Item": "projects/shared-cards/card-a.cell/views/schematic"');
    expect(r.rewritten).toEqual(expect.arrayContaining(["projects/server-line/server/views/schematic/sheets/server.kicad_sch.json"]));
    // The moved cell's own files follow too (its units' records), history aside.
    expect(readFileSync(join(root, "projects/shared-cards/card-a.cell/production/units/CA-0001/record.md"), "utf8")).toContain("item: projects/shared-cards/card-a.cell/views/schematic");
    expect(r.rewritten).toContain("projects/shared-cards/card-a.cell/production/units/CA-0001/record.md");
    expect(findCellByRef(root, "card-a")?.dir).toBe("projects/shared-cards/card-a.cell");
    // Refusals: already there, taken, a project main is cleared.
    expect(() => moveCell(root, "card-a", "shared-cards")).toThrow(/already in/);
    // A project left with only its README is removed (its README kept with the backups); one with more keeps going.
    const m = moveCell(root, "board-1", "cards");
    expect(m.notes.join("\n")).toMatch(/projects\/board-1: empty now; removed/);
    expect(existsSync(join(root, "projects/board-1"))).toBe(false);
    expect(existsSync(join(root, "_kb/local/backups/cell-move/projects/board-1/README.md"))).toBe(true);
    put("projects/workstation/notes/README.md", "# notes\n");
    const w = moveCell(root, "workstation", "cards");
    expect(w.notes.join("\n")).toMatch(/main cell was workstation; main cleared/);
    expect(readProjectReadme(readFileSync(join(root, "projects/workstation/README.md"), "utf8"))?.meta.main).toBeUndefined();
  });

  it("the configs are the config view (Q0021); an old table.jsonl beside the README is still read", () => {
    const { kb: root, put } = kb();
    expect(readCellTableText(root, "projects/workstation/workstation")).toBeUndefined();
    put("projects/workstation/workstation/table.jsonl", '{"schemaVersion":1,"options":[]}\n{"row":"old"}\n');
    expect(readCellTableText(root, "projects/workstation/workstation")).toContain('"row":"old"');
    expect(writeCellTableText(root, "projects/workstation/workstation", '{"kind":"config","schemaVersion":2}\n')).toBe("projects/workstation/workstation/views/config/config.jsonl");
    expect(readCellTableText(root, "projects/workstation/workstation")).toContain('"kind":"config"');
    // A library cell's table.jsonl is its ordering codes, never read as configs; its config view is.
    put("libraries/parts/screw/table.jsonl", '{"kind":"table","columns":[]}\n');
    expect(readCellTableText(root, "libraries/parts/screw")).toBeUndefined();
    put("libraries/parts/screw/views/config/config.jsonl", '{"kind":"config","schemaVersion":2}\n{"config":"brass"}\n');
    expect(readCellTableText(root, "libraries/parts/screw")).toContain("brass");
  });

  it("the v6 cell-ids step: block links by folder become ids; duplicates logged; a second run does nothing", () => {
    const { kb: root, put } = kb();
    put("_kb/kb.json", j({ format: "zhinu-kb", kbSchemaVersion: 5, name: "Cards" }));
    put("projects/board-1/x/README.md", cellReadmeText({ id: "card-b", kind: "cell", schemaVersion: 3, title: "dup" }, ""));
    put("projects/server-line/server/views/schematic/proposals.json", j({ p: { fields: { Zhinu_Item: "projects/nowhere/ghost/hardware" } }, q: { fields: { Zhinu_Item: "projects/cards/card-b/hardware" } } }));
    const m = migrateKbV6(root, { now: "2026-12-05T23:00:00.000Z", by: "test" });
    expect(readFileSync(join(root, "projects/server-line/server/views/schematic/sheets/server.kicad_sch.json"), "utf8")).toContain('"Zhinu_Item": "card-a"');
    expect(m.notes.join("\n")).toMatch(/cell id "card-b" is carried by/);
    expect(m.notes.join("\n")).toMatch(/links projects\/nowhere\/ghost\/hardware, which names no cell/);
    // card-b's id is shared (the duplicate above): its link stays a path, logged.
    expect(readFileSync(join(root, "projects/server-line/server/views/schematic/proposals.json"), "utf8")).toContain('"Zhinu_Item": "projects/cards/card-b/hardware"');
    expect(m.notes.join("\n")).toMatch(/whose cell id "card-b" another cell carries too; left as a path/);
    const again = migrateKbV6(root, { now: "2026-12-05T23:01:00.000Z", by: "test" });
    expect(again.already).toBe(true);
  });
});
