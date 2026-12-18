import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cellFacts, cellPaths, designFilePlace, designKeyOfCellPath, designPathOfCellPath, folderSlug, legacyCellTarget, parseFrontMatter, readCellReadme, readProjectReadme } from "@zhinu/kb";
import { migrateKbV6, V6_STEPS, type V6Step } from "./cell-layout.ts";
import { unitHome, resolveUnitPath } from "./units-home.ts";
import { listProjects, migrateToProjects, readProjectMeta } from "./projects.ts";
import { migrateRootLayout } from "./root-layout.ts";
import { migrateCellFiles } from "./cell-files.ts";
import { migrateChatLayout } from "./chat-layout.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const NOW = "2026-12-05T23:00:00.000Z";
const j = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

/** A knowledge base at kbSchemaVersion 5, shaped like Ben's (batch 26): designs in hardware/, Niulang cells in mechanical/, units at the top. */
function v5(): string {
  const kb = mkdtempSync(join(tmpdir(), "qixi-v6-"));
  dirs.push(kb);
  const put = (rel: string, text: string) => {
    mkdirSync(dirname(join(kb, rel)), { recursive: true });
    writeFileSync(join(kb, rel), text);
  };
  put("_kb/kb.json", j({ format: "zhinu-kb", kbSchemaVersion: 5, name: "Zhinu Designs" }));
  put("_kb/index/nodes.jsonl", "{}\n");
  put("_kb/metrics/writes.jsonl", "{}\n");
  put("_kb/backups/qixi-before-projects/products/x/cell.json", "{}\n");
  put("_kb/migrations/root-layout-x.json", "{}\n");
  put("_kb/technologies-seeded.json", "{}\n");
  put("_kb/ownership.md.before-niulang", "old\n");
  put("_kb/ownership.md", `---\nid: kb-ownership\nkind: ownership\nmode: warn\nrules:\n  - kinds: [project]\n    home: ["projects/*/_project.json"]\n    owner: whoever owns the project\n  - kinds: [cell, item]\n    home: ["projects/**/cell.json", "projects/**/item.json"]\n    owner: whoever owns the item\n  - kinds: [mechanical-body, named-ref, assembly]\n    home: ["projects/**/mechanical/**"]\n    owner: mechanical engineering\n  - kinds: [unit]\n    home: ["production/units/*/record.md"]\n    owner: production\n---\n# Ownership\n`);
  put("AGENTS.md", "# Agents: how to work in this knowledge base\n\n1. Read `_kb/README.md` (the map) and the README of each folder on your way down.\n2. This knowledge base's own conventions are in `_kb/conventions.md` (if present), and where each\n   kind of information lives is in `_kb/ownership.md`.\n3. How ids, `about`, links and the index work: run `zhinu kb guide`, or read the MCP server's\n   instructions if you are connected through `zhinu-kb-mcp`.\n4. Write nodes with `zhinu kb write` (or the kb_write MCP tool) so they are checked as you write;\n   after changing files directly, run `zhinu kb check .` and fix what it reports.\n");
  put("projects/README.md.before-projects", "# Products\n");
  // A Zhinü design in a project whose folder has a space.
  const led = "projects/test LED/test LED";
  put("projects/test LED/_project.json", j({ id: "project-test LED", kind: "project", schemaVersion: 1, title: "test LED", main: "test LED" }));
  put(`${led}/hardware/project.json`, j({ format: "zhinu", name: "test LED", rootFile: "test LED.kicad_sch" }));
  put(`${led}/hardware/sheets/test LED.kicad_sch.json`, "{}\n");
  put(`${led}/hardware/provenance.json`, "{}\n");
  put(`${led}/hardware/history/log.jsonl`, "{}\n");
  put(`${led}/hardware/walkthroughs.json`, "{}\n");
  put(`${led}/hardware/circuit.cir`, "* circuit\n");
  put(`${led}/hardware/exports/bom.csv`, "ref\n");
  put(`${led}/hardware/sims/main.cir`, "x\n.include ../circuit.cir\n.end\n");
  put(`${led}/hardware/sims/sims.json`, "{}\n");
  put(`${led}/hardware/sims/main/runs/2026-12-01_10-00-00/run.json`, "{}\n");
  put(`${led}/hardware/sims/faults/f1.cir`, "* fault\n");
  put(`${led}/hardware/layout/layout.json`, "{}\n");
  put(`${led}/hardware/source.json`, j({ id: "fixture/test-led", from: "/home/someone/kicad/test LED.kicad_sch", note: "copy" }));
  put(`${led}/knowledge/facts.json`, "{}\n");
  put(`${led}/knowledge/faults/library.json`, j({ path: "projects/test LED/test LED/knowledge/faults/library.json" }));
  // ecc83-pp: a board with a STEP made from its layout, two enclosures (one imported STEP), two assemblies.
  put("projects/ecc83-pp/_project.json", j({ id: "project-ecc83-pp", kind: "project", schemaVersion: 1, title: "ECC83 push-pull preamp", main: "ecc83-pp" }));
  put("projects/ecc83-pp/ecc83-pp/cell.json", j({ id: "ecc83-pp", kind: "cell", schemaVersion: 2, is: { cell: "ecc83-pp" }, title: "ECC83 push-pull preamp board", partNumber: "ECC83-PP", revision: "A", children: [], board: { kicadPcb: "/usr/share/kicad/demos/ecc83/ecc83-pp.kicad_pcb" }, cellKind: "board" }));
  put("projects/ecc83-pp/ecc83-pp/README.md", "# ECC83 board\n\nKiCad's demo.\n");
  put("projects/ecc83-pp/ecc83-pp/hardware/project.json", j({ format: "zhinu", name: "ecc83-pp", rootFile: "ecc83-pp.kicad_sch" }));
  put("projects/ecc83-pp/ecc83-pp/mechanical/board.step", "ISO-10303-21;\n");
  put("projects/ecc83-pp/ecc83-pp/mechanical/board.step.json", j({ id: "ecc83-pp-board", kind: "mechanical-body" }));
  put("projects/ecc83-pp/ecc83-pp/mechanical/README.md", "# board STEP\n");
  for (const e of ["ecc83-enclosure", "ecc83-enclosure-bad"]) {
    put(`projects/ecc83-pp/${e}/cell.json`, j({ id: e, kind: "cell", schemaVersion: 2, is: { cell: e }, title: e, cellKind: "mechanical", children: [] }));
    put(`projects/ecc83-pp/${e}/mechanical/base.step`, "ISO-10303-21;\n");
    put(`projects/ecc83-pp/${e}/mechanical/base.step.json`, j({ id: `${e}-base`, kind: "mechanical-body" }));
    put(`projects/ecc83-pp/${e}/mechanical/refs.json`, "{}\n");
  }
  for (const [a, e] of [["ecc83-in-enclosure", "ecc83-enclosure"], ["ecc83-in-bad-enclosure", "ecc83-enclosure-bad"]] as const) {
    put(`projects/ecc83-pp/${a}/cell.json`, j({ id: a, kind: "cell", schemaVersion: 2, is: { cell: a }, title: a, cellKind: "assembly", children: [{ cell: "ecc83-pp", qty: 1 }, { cell: e, qty: 1 }] }));
    put(`projects/ecc83-pp/${a}/mechanical/assembly.json`, j({ id: `${a}-asm`, kind: "assembly", instances: [{ id: "b", cell: "ecc83-pp" }, { id: "e", cell: e }] }));
    put(`projects/ecc83-pp/${a}/knowledge/interfaces.json`, "{}\n");
  }
  // A Niulang part with a feature tree (its STEP is built: derived), and a cell whose word disagrees with its views.
  put("projects/piston/_project.json", j({ id: "project-piston", kind: "project", schemaVersion: 1, title: "Piston", main: "piston-rod" }));
  put("projects/piston/piston-rod/cell.json", j({ id: "piston-rod", kind: "cell", schemaVersion: 2, is: { cell: "piston-rod" }, title: "Piston rod", cellKind: "mechanical", children: [] }));
  for (const f of ["features.json", "sketches.json", "refs.json", "piston-rod-body.step", "piston-rod-body.step.json", "piston-rod-body.step.mesh"]) put(`projects/piston/piston-rod/mechanical/${f}`, "{}\n");
  put("projects/piston/cable-x/cell.json", j({ id: "cable-x", kind: "cell", schemaVersion: 2, is: { cell: "cable-x" }, title: "A cable", cellKind: "cable", children: [] }));
  put("projects/piston/cable-x/mechanical/refs.json", "{}\n");
  // Units at the top, one of a cell, one of nothing known.
  put("production/README.md", "# Production\n");
  put("production/units/README.md", "# Units\n");
  put("production/units/A-0001/record.md", `---\nid: unit-A-0001\nkind: unit\nserial: A-0001\ntype: board\nitem: projects/test LED/test LED/hardware\nabout:\n  - design: projects/test LED/test LED\n    context: true\ndesign: test LED\n---\n`);
  put("production/units/A-0001/log.jsonl", `{"id":"A-0001.1","kind":"link","to":"production/units/A-0001/photo.jpg"}\n`);
  put("production/units/A-0001/bringup/run-001.json", "{}\n");
  return kb;
}
const fm = (kb: string, rel: string) => parseFrontMatter(readFileSync(join(kb, rel), "utf8")).fm;
const has = (kb: string, rel: string) => existsSync(join(kb, rel));

describe("cellPaths and the e11 table", () => {
  it("names every path of a cell and its views", () => {
    const c = cellPaths("projects/p/c");
    // No derived/ directly under a cell, no knowledge/ under a view (Qixi Q0037): the cell's knowledge/derived/ instead.
    expect([c.readme, c.table, c.knowledge, c.knowledgeDerived, c.units, c.unit("A-1")]).toEqual(["projects/p/c/README.md", "projects/p/c/table.jsonl", "projects/p/c/knowledge", "projects/p/c/knowledge/derived", "projects/p/c/production/units", "projects/p/c/production/units/A-1"]);
    const v = c.view("layout");
    expect([v.dir, v.history, v.derived, v.imported, v.file("layout.json")]).toEqual(["projects/p/c/views/layout", "projects/p/c/views/layout/history", "projects/p/c/views/layout/derived", "projects/p/c/views/layout/imported", "projects/p/c/views/layout/layout.json"]);
  });
  it("maps old files to views, and design keys both ways", () => {
    expect(legacyCellTarget("hardware/sheets/a.json", { design: true })).toBe("views/schematic/sheets/a.json");
    expect(legacyCellTarget("hardware/sims/main.cir", { design: true })).toBe("views/spice/main.cir");
    expect(legacyCellTarget("hardware/sims/faults/x.cir", { design: true })).toBe("views/schematic/derived/faults/x.cir");
    expect(legacyCellTarget("mechanical/assembly.json")).toBe("views/assembly/assembly.json");
    expect(legacyCellTarget("mechanical/body.step", { features: true })).toBe("views/3d/derived/body.step");
    expect(legacyCellTarget("mechanical/board.step", { design: true })).toBe("views/layout/derived/board.step");
    expect(legacyCellTarget("mechanical/lid.step")).toBe("views/3d/lid.step");
    expect(legacyCellTarget("knowledge/interfaces.json")).toBeUndefined();
    for (const key of ["project.json", "sheets/a.json", "knowledge/facts.json", "walkthroughs.json", "sim/x/run.json", "sims/main.cir", "sims/sims.json"]) expect(designKeyOfCellPath(designFilePlace(key))).toBe(key);
    expect(designFilePlace("circuit.cir")).toBe("views/schematic/derived/circuit.cir");
    expect(designKeyOfCellPath("views/schematic/derived/circuit.cir")).toBeUndefined();
    // The explorer's names for them: the full inverse, derived files and sim runs too (batch-27 test fixes).
    for (const key of ["project.json", "sims/main.cir", "circuit.cir", "exports/spice/a.cir", "sims/faults/r1.cir", "sims/main/runs/1/out.raw", "exports/layout/gerbers/a.gbr"]) expect(designPathOfCellPath(designFilePlace(key))).toBe(key);
  });
  it("derives a cell's kind from its views (Q0006)", () => {
    expect(cellFacts(["schematic", "layout"]).kind).toBe("board");
    expect(cellFacts(["3d"]).kind).toBe("mechanical");
    expect(cellFacts(["assembly"])).toMatchObject({ kind: "assembly", hasInside: true, physical: true, electrical: false });
    expect(cellFacts(["schematic", "3d"])).toMatchObject({ electrical: true, physical: true });
    expect(cellFacts(["3d"], { cellKind: "cable" }).kind).toBe("cable");
    expect(folderSlug("test LED")).toBe("test-led");
    expect(folderSlug("deep hierarchy demo")).toBe("deep-hierarchy-demo");
    expect(folderSlug("pic_programmer")).toBe("pic_programmer");
  });
});

describe("the v6 migration (kbSchemaVersion 5 → 6)", () => {
  it("moves the top, the cells, the units and the projects to the layout Ben agreed (M5)", () => {
    const kb = v5();
    const r = migrateKbV6(kb, { now: NOW });
    expect(r.already).toBe(false);
    expect(r.left).toEqual([]);
    expect(JSON.parse(readFileSync(join(kb, "_kb/kb.json"), "utf8")).kbSchemaVersion).toBe(6);
    // Layer 1: the machine's half of _kb/ in _kb/local/, leftovers with the backups, .gitignore, AGENTS.md.
    for (const p of ["_kb/local/index/nodes.jsonl", "_kb/local/metrics/writes.jsonl", "_kb/local/backups/qixi-before-projects/products/x/cell.json", "_kb/local/migrations/root-layout-x.json", "_kb/technologies-seeded.json", "_kb/local/backups/_kb/ownership.md.before-niulang", "_kb/local/backups/projects/README.md.before-projects"]) expect(has(kb, p), p).toBe(true);
    for (const p of ["_kb/index", "_kb/metrics", "_kb/backups", "_kb/migrations", "projects/README.md.before-projects", "production"]) expect(has(kb, p), p).toBe(false);
    expect(readFileSync(join(kb, ".gitignore"), "utf8")).toMatch(/^chat\/$[\s\S]*^_kb\/local\/$[\s\S]*^AGENTS\.local\.md$[\s\S]*^\*\*\/derived\/$/m);
    const agents = readFileSync(join(kb, "AGENTS.md"), "utf8");
    expect(agents).toContain("AGENTS.local.md");
    expect(agents).toContain("zhinu: start");
    expect(r.record).toMatch(/^_kb\/local\/migrations\/kb-v6-/);
    // Layer 2–3: project folders are slugs, each with a README (front matter), main = the top cell.
    expect(readdirSync(join(kb, "projects")).sort()).toEqual(["README.md", "ecc83-pp", "piston", "test-led"]);
    expect(readProjectReadme(readFileSync(join(kb, "projects/test-led/README.md"), "utf8"))?.meta).toMatchObject({ id: "project-test LED", kind: "project", title: "test LED", main: "test LED" });
    expect(readProjectMeta(join(kb, "projects/ecc83-pp"))).toMatchObject({ main: "ecc83-in-enclosure", title: "ECC83 push-pull preamp" });
    expect(has(kb, "projects/ecc83-pp/_project.json")).toBe(false);
    expect(listProjects(kb).find((p) => p.folder === "ecc83-pp")?.items).toEqual(["ecc83-enclosure", "ecc83-enclosure-bad", "ecc83-in-bad-enclosure", "ecc83-in-enclosure", "ecc83-pp"]);
    // Layer 4: the design in views/, by the table.
    const led = "projects/test-led/test LED";
    for (const p of ["views/schematic/project.json", "views/schematic/sheets/test LED.kicad_sch.json", "views/schematic/history/log.jsonl", "views/schematic/knowledge/walkthroughs.json", "views/schematic/knowledge/facts.json", "views/schematic/knowledge/faults/library.json", "views/schematic/derived/circuit.cir", "views/schematic/derived/exports/bom.csv", "views/schematic/derived/faults/f1.cir", "views/spice/main.cir", "views/spice/sims.json", "views/spice/main/runs/2026-12-01_10-00-00/run.json", "views/layout/layout.json"]) expect(has(kb, `${led}/${p}`), p).toBe(true);
    expect(has(kb, `${led}/hardware`)).toBe(false);
    expect(has(kb, `${led}/knowledge`)).toBe(false);
    // A path naming the project's old folder follows it.
    expect(readFileSync(join(kb, `${led}/views/schematic/knowledge/faults/library.json`), "utf8")).toContain("projects/test-led/test LED/");
    // The README is the identity; the machine path is local; source.json is gone (kept with the backups).
    const ledCell = readCellReadme(readFileSync(join(kb, `${led}/README.md`), "utf8"))!;
    expect(ledCell.meta).toMatchObject({ id: "test LED", kind: "cell", importedFrom: { id: "fixture/test-led" } });
    expect(JSON.stringify(ledCell.meta)).not.toContain("/home/");
    const local = JSON.parse(readFileSync(join(kb, "_kb/local/cells.json"), "utf8"));
    expect(local["test LED"].importedFrom).toBe("/home/someone/kicad/test LED.kicad_sch");
    expect(local["ecc83-pp"].board.kicadPcb).toBe("/usr/share/kicad/demos/ecc83/ecc83-pp.kicad_pcb");
    // ecc83-pp: cell.json folded into its README (description kept), no cellKind (the views agree), STEP of the layout derived.
    const board = readCellReadme(readFileSync(join(kb, "projects/ecc83-pp/ecc83-pp/README.md"), "utf8"))!;
    expect(board.meta).toMatchObject({ id: "ecc83-pp", title: "ECC83 push-pull preamp board", partNumber: "ECC83-PP", revision: "A", schemaVersion: 3 });
    expect(board.meta).not.toHaveProperty("cellKind");
    expect(board.meta).not.toHaveProperty("children");
    expect(board.meta).not.toHaveProperty("board");
    expect(board.body).toContain("KiCad's demo.");
    expect(has(kb, "projects/ecc83-pp/ecc83-pp/cell.json")).toBe(false);
    expect(has(kb, "projects/ecc83-pp/ecc83-pp/views/layout/derived/board.step")).toBe(true);
    expect(has(kb, "projects/ecc83-pp/ecc83-pp/views/layout/README.md")).toBe(true);
    // Imported STEPs are source in views/3d; built ones derived; assemblies in views/assembly, interfaces stay with the cell.
    expect(has(kb, "projects/ecc83-pp/ecc83-enclosure/views/3d/base.step")).toBe(true);
    expect(has(kb, "projects/piston/piston-rod/views/3d/derived/piston-rod-body.step.mesh")).toBe(true);
    expect(has(kb, "projects/piston/piston-rod/views/3d/features.json")).toBe(true);
    expect(has(kb, "projects/ecc83-pp/ecc83-in-enclosure/views/assembly/assembly.json")).toBe(true);
    expect(has(kb, "projects/ecc83-pp/ecc83-in-enclosure/knowledge/interfaces.json")).toBe(true);
    // The assembly's children are its assembly view's instances: dropped. A kind the views can't say is kept, logged.
    expect(fm(kb, "projects/ecc83-pp/ecc83-in-enclosure/README.md")).not.toHaveProperty("children");
    expect(fm(kb, "projects/piston/cable-x/README.md").cellKind).toBe("cable");
    expect(r.notes.some((n) => n.includes("cable-x") && n.includes("cellKind"))).toBe(true);
    // Units with their cells; one with no known cell stays at the old place (logged); paths naming them follow.
    expect(unitHome(kb, "A-0001")).toBe(`${led}/production/units/A-0001`);
    expect(fm(kb, `${led}/production/units/A-0001/record.md`).item).toBe(`${led}/views/schematic`);
    expect(readFileSync(join(kb, `${led}/production/units/A-0001/log.jsonl`), "utf8")).toContain(`${led}/production/units/A-0001/photo.jpg`);
    expect(resolveUnitPath(kb, "production/units/A-0001/bringup/run-001.json")).toBe(`${led}/production/units/A-0001/bringup/run-001.json`);
    // Ownership homes follow.
    const own = readFileSync(join(kb, "_kb/ownership.md"), "utf8");
    expect(own).toContain(`"projects/*/README.md"`);
    expect(own).toContain(`"projects/**/views/3d/**"`);
    expect(own).toContain(`"projects/*/*/production/units/*/record.md"`);
    // No migration leaves a copy beside a live file.
    const leftovers = (rel: string): string[] => readdirSync(join(kb, rel), { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? (`${rel}/${d.name}` === "./_kb/local" ? [] : leftovers(`${rel}/${d.name}`)) : /\.(before|from)-/.test(d.name) ? [`${rel}/${d.name}`] : []));
    expect(leftovers(".")).toEqual([]);
  });

  it("does nothing the second time; a unit with no cell stays where it is", () => {
    const kb = v5();
    mkdirSync(join(kb, "production/units/ORPHAN-1"));
    writeFileSync(join(kb, "production/units/ORPHAN-1/record.md"), `---\nid: unit-ORPHAN-1\nkind: unit\nserial: ORPHAN-1\ndesign: nowhere\n---\n`);
    const first = migrateKbV6(kb, { now: NOW });
    expect(first.notes.some((n) => n.includes("ORPHAN-1") && n.includes("no cell"))).toBe(true);
    expect(has(kb, "production/units/ORPHAN-1/record.md")).toBe(true);
    expect(unitHome(kb, "ORPHAN-1")).toBe("production/units/ORPHAN-1");
    const before = JSON.stringify(readdirSync(kb, { recursive: true }).sort());
    const again = migrateKbV6(kb, { now: "2026-12-06T00:00:00.000Z" });
    expect(again.already).toBe(true);
    expect(JSON.stringify(readdirSync(kb, { recursive: true }).sort())).toBe(before);
  });

  it("a knowledge base with no units loses the shared production/ (its READMEs go with the backups)", () => {
    const kb = v5();
    rmSync(join(kb, "production/units/A-0001"), { recursive: true });
    migrateKbV6(kb, { now: NOW });
    expect(has(kb, "production")).toBe(false);
    expect(has(kb, "_kb/local/backups/kb-v6/production/README.md")).toBe(true);
    expect(has(kb, "_kb/local/backups/kb-v6/production/units/README.md")).toBe(true);
  });

  it("review fixes: imported STEPs stay source, moved files' paths follow exactly, slugs never collide, bad front matter is skipped", () => {
    const kb = v5();
    const put = (rel: string, text: string) => {
      mkdirSync(dirname(join(kb, rel)), { recursive: true });
      writeFileSync(join(kb, rel), text);
    };
    // A body brought in as a STEP, then given a feature tree (Niulang D0049): its original is the first feature's source.
    const lid = "projects/ecc83-pp/ecc83-enclosure";
    put(`${lid}/mechanical/lid.imported.step`, "ISO-10303-21;\n");
    put(`${lid}/mechanical/features.json`, j({ "lid-imported-1": { id: "lid-imported-1", kind: "feature", feature: "imported", step: `${lid}/mechanical/lid.imported.step` } }));
    // Paths naming files that went to different places (not the hardware/ prefix), in a unit, the lab and a library.
    const led = "projects/test LED/test LED";
    put("lab/captures/c1.json", j({ bom: `${led}/hardware/exports/bom.csv`, deck: `${led}/hardware/sims/main.cir`, design: `${led}/hardware` }));
    put("libraries/mine/README.md", `See ${led}/hardware/layout/layout.json and ${led}/hardware/sheets/test LED.kicad_sch.json.\n`);
    // Two project folders whose slugs collide (Foo/ and foo/ can't both be "foo"), each linked from a note.
    put("projects/Foo Bar/_project.json", j({ id: "project-Foo Bar", kind: "project", schemaVersion: 1, title: "Foo Bar" }));
    put("projects/foo-bar/_project.json", j({ id: "project-foo-bar", kind: "project", schemaVersion: 1, title: "foo-bar" }));
    put("projects/foo-bar/notes.md", "[x](projects/foo-bar/notes.md) [y](projects/Foo Bar/_project.json)\n");
    // A person's own file that looks like an old copy, and a cell README whose front matter is broken YAML.
    put(`${led}/knowledge/amp.before-fix.cir`, "* mine\n");
    put("projects/piston/broken/README.md", "---\nid: broken\nkind: cell\ntitle: [oops\n---\n# Broken\n");
    put("projects/piston/broken/mechanical/refs.json", "{}\n");
    // children with a quantity the assembly view doesn't show (two lids listed, one placed).
    put("projects/ecc83-pp/ecc83-in-enclosure/cell.json", j({ id: "ecc83-in-enclosure", kind: "cell", schemaVersion: 2, title: "x", cellKind: "assembly", children: [{ cell: "ecc83-pp", qty: 1 }, { cell: "ecc83-enclosure", qty: 2 }] }));
    // A shared explorer root that is a folder on this machine.
    put("_kb/explorer.json", j({ schemaVersion: 4, roots: [{ kind: "kb" }, { kind: "folder", dir: "/home/someone/scratch", label: "Scratch" }] }));

    const r = migrateKbV6(kb, { now: NOW });
    expect(r.left).toEqual([]);
    // 2. Imported STEP: source in views/3d/imported/, and the feature names it there.
    expect(has(kb, `${lid}/views/3d/imported/lid.imported.step`)).toBe(true);
    expect(has(kb, `${lid}/views/3d/derived/lid.imported.step`)).toBe(false);
    expect(readFileSync(join(kb, `${lid}/views/3d/features.json`), "utf8")).toContain(`${lid}/views/3d/imported/lid.imported.step`);
    // 5. Each moved file's path follows it to its own place; the folder only as a whole.
    const lab = JSON.parse(readFileSync(join(kb, "lab/captures/c1.json"), "utf8"));
    const nled = "projects/test-led/test LED";
    expect(lab).toEqual({ bom: `${nled}/views/schematic/derived/exports/bom.csv`, deck: `${nled}/views/spice/main.cir`, design: `${nled}/views/schematic` });
    expect(readFileSync(join(kb, "libraries/mine/README.md"), "utf8")).toBe(`See ${nled}/views/layout/layout.json and ${nled}/views/schematic/sheets/test LED.kicad_sch.json.\n`);
    // 6. No rename onto a folder that's there: "Foo Bar" → foo-bar-2, and only links to it follow.
    expect(readdirSync(join(kb, "projects")).filter((n) => n.startsWith("foo"))).toEqual(["foo-bar", "foo-bar-2"]);
    expect(readFileSync(join(kb, "projects/foo-bar/notes.md"), "utf8")).toBe("[x](projects/foo-bar/notes.md) [y](projects/foo-bar-2/_project.json)\n");
    // 7. Only our own old copies go with the backups.
    expect(has(kb, `${nled}/knowledge/amp.before-fix.cir`)).toBe(true);
    // 8. The broken README is skipped and named; the rest migrated.
    expect(r.notes.filter((n) => n.includes("broken"))).toEqual([expect.stringMatching(/^cells: projects\/piston\/broken\/README.md: its front matter can.t be read \(.*\); skipped, left as it is$/)]);
    expect(readFileSync(join(kb, "projects/piston/broken/README.md"), "utf8")).toContain("title: [oops");
    expect(has(kb, "projects/piston/piston-rod/views/3d/features.json")).toBe(true);
    // children kept when a quantity differs from the instances.
    expect(fm(kb, "projects/ecc83-pp/ecc83-in-enclosure/README.md").children).toEqual([{ cell: "ecc83-pp", qty: 1 }, { cell: "ecc83-enclosure", qty: 2 }]);
    // The explorer's machine folder goes to _kb/local/.
    expect(JSON.parse(readFileSync(join(kb, "_kb/explorer.json"), "utf8")).roots).toEqual([{ kind: "kb" }]);
    expect(JSON.parse(readFileSync(join(kb, "_kb/local/explorer.json"), "utf8")).roots).toEqual([{ kind: "folder", dir: "/home/someone/scratch", label: "Scratch" }]);
    expect(migrateKbV6(kb, { now: NOW }).already).toBe(true);
  });

  it("a step added after a knowledge base reached v6 runs there once (kbV6Steps in kb.json)", () => {
    const kb = v5();
    migrateKbV6(kb, { now: NOW });
    const cfg = () => JSON.parse(readFileSync(join(kb, "_kb/kb.json"), "utf8"));
    expect(cfg().kbV6Steps).toEqual(V6_STEPS.map((s) => s.id));
    // Migrated before steps were recorded: night A's steps count as had.
    writeFileSync(join(kb, "_kb/kb.json"), JSON.stringify({ ...cfg(), kbV6Steps: undefined }));
    let ran = 0;
    const later: V6Step = { id: "later", decisions: [], plan: (ctx) => { ran++; if (!ctx.planned("x.txt") && !existsSync(join(kb, "x.txt"))) ctx.write("x.txt", "x\n", undefined); } };
    const r = migrateKbV6(kb, { now: NOW, steps: [...V6_STEPS, later] });
    expect(r.already).toBe(false);
    expect(r.steps.map((s) => s.id)).toEqual(["later"]);
    expect(ran).toBe(1);
    expect(readFileSync(join(kb, "x.txt"), "utf8")).toBe("x\n");
    expect(cfg().kbV6Steps).toEqual([...V6_STEPS.map((s) => s.id), "later"]);
    expect(migrateKbV6(kb, { now: NOW, steps: [...V6_STEPS, later] }).already).toBe(true);
    expect(ran).toBe(1);
  });

  it("the whole start-up chain twice: the second run changes nothing (no production/ made again)", () => {
    const kb = v5();
    const chain = () => {
      migrateToProjects(kb, { now: NOW });
      migrateRootLayout(kb, { now: NOW });
      migrateCellFiles(kb, { now: NOW });
      migrateChatLayout(kb, { now: NOW });
      return migrateKbV6(kb, { now: NOW });
    };
    expect(chain().already).toBe(false);
    const snap = () => (readdirSync(kb, { recursive: true }) as string[]).sort().join("\n");
    const before = snap();
    expect(has(kb, "production")).toBe(false);
    expect(chain().already).toBe(true);
    expect(snap()).toBe(before);
    expect(has(kb, "production")).toBe(false);
    expect(has(kb, "_kb/migrations")).toBe(false);
  });

  it("finishes an interrupted run (crash-safe), and a dry run writes nothing", () => {
    const kb = v5();
    const dry = migrateKbV6(kb, { now: NOW, dryRun: true });
    expect(dry.moved.length).toBeGreaterThan(20);
    expect(JSON.parse(readFileSync(join(kb, "_kb/kb.json"), "utf8")).kbSchemaVersion).toBe(5);
    expect(has(kb, "_kb/local")).toBe(false);
    expect(() => migrateKbV6(kb, { now: NOW, _crashAfter: 25 })).toThrow(/cut short/);
    expect(JSON.parse(readFileSync(join(kb, "_kb/kb.json"), "utf8")).kbSchemaVersion).toBe(5);
    const r = migrateKbV6(kb, { now: NOW });
    expect(r.already).toBe(false);
    expect(r.steps.some((s) => s.resumed)).toBe(true);
    expect(JSON.parse(readFileSync(join(kb, "_kb/kb.json"), "utf8")).kbSchemaVersion).toBe(6);
    expect(has(kb, "projects/test-led/test LED/views/schematic/project.json")).toBe(true);
    expect(has(kb, "projects/ecc83-pp/ecc83-pp/README.md")).toBe(true);
    expect(unitHome(kb, "A-0001")).toBe("projects/test-led/test LED/production/units/A-0001");
    expect(readdirSync(join(kb, "_kb/local/migrations")).filter((n) => n.startsWith("."))).toEqual([]);
    expect(migrateKbV6(kb, { now: NOW }).already).toBe(true);
  });
});
