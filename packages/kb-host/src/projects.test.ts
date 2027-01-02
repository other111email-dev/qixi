import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { newKbFilesV5 as newKbFiles } from "./test-old-kb.ts";
import { findItemDir, itemDirMap, itemNames, listProjects, migrateToProjects, newItemPath, projectOfDir, readProjectMeta } from "./projects.ts";
import { openKb } from "./index.ts";
import { migrateRootLayout } from "./root-layout.ts";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

/** A kbSchemaVersion 1 workspace shaped like Ben's (2026-11-28): products/, Zhinü designs, Niulang items, units. */
function v1(): string {
  const kb = mkdtempSync(join(tmpdir(), "qixi-projects-"));
  dirs.push(kb);
  const w = (rel: string, text: string) => { mkdirSync(dirname(join(kb, rel)), { recursive: true }); writeFileSync(join(kb, rel), text); };
  const j = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
  const starter = newKbFiles("Zhinu Designs");
  w("_kb/kb.json", j({ format: "zhinu-kb", kbSchemaVersion: 1, name: "Zhinu Designs" }));
  // The ownership rules as they were (products/ homes, no project rule).
  w("_kb/ownership.md", starter["_kb/ownership.md"]!.replace(/projects\/\*\*/g, "products/**").replace(/  - kinds: \[project\]\n.*\n.*\n/, "").replace(/rules:\n/, 'rules:\n  - kinds: [item]\n    home: ["products/**/item.json"]\n    owner: whoever owns the item\n'));
  w("products/README.md", "# Products\n");
  w("products/ecc83-pp/item.json", j({ id: "ecc83-pp", kind: "cell", schemaVersion: 2, is: { cell: "ecc83-pp" }, title: "ECC83 push-pull preamp board", cellKind: "board", children: [] }));
  w("products/ecc83-pp/hardware/project.json", j({ format: "zhinu", name: "ecc83-pp", rootFile: "ecc83-pp.kicad_sch" }));
  w("products/ecc83-pp/knowledge/facts.json", j({ "f-vdd": { id: "f-vdd", kind: "fact", title: "VDD", about: [{ net: "products/ecc83-pp//VDD" }] } }));
  w("products/ecc83-enclosure/item.json", j({ id: "ecc83-enclosure", kind: "cell", schemaVersion: 2, is: { cell: "ecc83-enclosure" }, title: "ECC83 enclosure", cellKind: "mechanical", children: [] }));
  w("products/ecc83-in-enclosure/item.json", j({ id: "ecc83-in-enclosure", kind: "cell", schemaVersion: 2, is: { cell: "ecc83-in-enclosure" }, title: "ECC83 board in its enclosure", cellKind: "assembly", children: [{ item: "ecc83-pp", qty: 1 }, { item: "ecc83-enclosure", qty: 1 }] }));
  w("products/test LED/hardware/project.json", j({ format: "zhinu", name: "test LED", rootFile: "test-led.kicad_sch" }));
  w("products/test LED/hardware/chat/transcript.jsonl", '{"text":"open products/test LED"}\n');
  w("products/test/hardware/project.json", j({ format: "zhinu", name: "test", rootFile: "test.kicad_sch" }));
  w("products/demo system/hardware/sheets/demo-system.json", j({ kicad: '(property "Zhinu_Item" "products/test LED/hardware")' }));
  w("units/A-0001/record.md", "---\nid: unit-a-0001\nkind: unit\nabout:\n  - design: products/ecc83-pp\n---\n# A-0001\n");
  return kb;
}

describe("migrateToProjects (D0364)", () => {
  it("groups, moves, rewrites the files that name an item, keeps the original, and records it", () => {
    const kb = v1();
    const r = migrateToProjects(kb, { now: "2026-11-28T04:00:00.000Z" });
    expect(r.already).toBe(false);
    expect([r.from, r.to]).toEqual([1, 2]);
    expect(r.projects.map((p) => [p.folder, p.items])).toEqual([
      ["demo system", ["demo system"]],
      ["ecc83-pp", ["ecc83-enclosure", "ecc83-in-enclosure", "ecc83-pp"]],
      ["test", ["test"]],
      ["test LED", ["test LED"]],
    ]);
    expect(existsSync(join(kb, "products"))).toBe(false);
    expect(existsSync(join(kb, "projects/ecc83-pp/ecc83-enclosure/item.json"))).toBe(true);
    expect(existsSync(join(kb, "projects/test LED/test LED/hardware/project.json"))).toBe(true);
    expect(JSON.parse(readFileSync(join(kb, "projects/ecc83-pp/_project.json"), "utf8"))).toMatchObject({ id: "project-ecc83-pp", kind: "project", title: "ECC83 push-pull preamp", main: "ecc83-pp" });
    expect(JSON.parse(readFileSync(join(kb, "_kb/kb.json"), "utf8"))).toEqual({ format: "zhinu-kb", kbSchemaVersion: 2, name: "Zhinu Designs" });
    // Files that name an item's folder follow it; chats (history) are left as written.
    expect(readFileSync(join(kb, "units/A-0001/record.md"), "utf8")).toContain("design: projects/ecc83-pp/ecc83-pp\n");
    expect(readFileSync(join(kb, "projects/ecc83-pp/ecc83-pp/knowledge/facts.json"), "utf8")).toContain("projects/ecc83-pp/ecc83-pp//VDD");
    expect(readFileSync(join(kb, "projects/demo system/demo system/hardware/sheets/demo-system.json"), "utf8")).toContain("projects/test LED/test LED/hardware");
    expect(readFileSync(join(kb, "projects/test LED/test LED/hardware/chat/transcript.jsonl"), "utf8")).toContain("open products/test LED");
    const own = readFileSync(join(kb, "_kb/ownership.md"), "utf8");
    expect(own).toContain('home: ["projects/**/item.json"]');
    expect(own).toContain("kinds: [project]");
    expect(own).not.toMatch(/products\//);
    expect(r.rewritten).toEqual(["_kb/ownership.md", "projects/demo system/demo system/hardware/sheets/demo-system.json", "projects/ecc83-pp/ecc83-pp/knowledge/facts.json", "units/A-0001/record.md"]);
    // Never a copy beside a live file (Qixi Q0005): the old README goes with the backups.
    expect(readFileSync(join(kb, "_kb/local/backups/projects/products/README.md"), "utf8")).toBe("# Products\n");
    expect(existsSync(join(kb, "projects/README.md.before-projects"))).toBe(false);
    expect(readFileSync(join(kb, "projects/README.md"), "utf8")).toMatch(/^# Projects/);
    // The untouched original, and the record.
    expect(readdirSync(join(kb, "_kb/backups/qixi-before-projects/products")).sort()).toEqual(["README.md", "demo system", "ecc83-enclosure", "ecc83-in-enclosure", "ecc83-pp", "test", "test LED"]);
    expect(readFileSync(join(kb, "_kb/backups/qixi-before-projects/products/ecc83-pp/knowledge/facts.json"), "utf8")).toContain("products/ecc83-pp//VDD");
    expect(JSON.parse(readFileSync(join(kb, r.record!), "utf8"))).toMatchObject({ migration: "projects", from: 1, to: 2, moved: expect.arrayContaining(["products/ecc83-enclosure → projects/ecc83-pp/ecc83-enclosure"]) });
  });

  it("migrating again changes nothing; a dry run writes nothing", () => {
    const kb = v1();
    const dry = migrateToProjects(kb, { dryRun: true });
    expect(dry.moved).toHaveLength(6);
    expect(existsSync(join(kb, "projects"))).toBe(false);
    migrateToProjects(kb, { now: "2026-11-28T04:00:00.000Z" });
    const snapshot = (d: string): string[] => readdirSync(d, { recursive: true }).map(String).sort().map((p) => { try { return `${p}:${readFileSync(join(d, p), "utf8")}`; } catch { return p; } });
    const before = snapshot(kb);
    expect(migrateToProjects(kb)).toMatchObject({ already: true, moved: [], rewritten: [] });
    expect(snapshot(kb)).toEqual(before);
  });

  it("an item older code wrote to products/ later joins a project too", () => {
    const kb = v1();
    migrateToProjects(kb, { now: "2026-11-28T04:00:00.000Z" });
    mkdirSync(join(kb, "products/late"), { recursive: true });
    writeFileSync(join(kb, "products/late/item.json"), JSON.stringify({ id: "late", kind: "cell", schemaVersion: 2, is: { cell: "late" }, title: "Late", cellKind: "mechanical", children: [] }));
    const r = migrateToProjects(kb, { now: "2026-11-28T05:00:00.000Z" });
    expect(r.moved).toEqual(["products/late → projects/late/late"]);
    expect(r.backup).toBe("_kb/backups/qixi-before-projects-2");
    expect(existsSync(join(kb, "products"))).toBe(false);
  });

  it("the migrated knowledge base checks clean of broken links and ownership problems", async () => {
    const kb = v1();
    migrateToProjects(kb, { now: "2026-11-28T04:00:00.000Z" });
    // Then the root layout (D0459): the ownership homes of today's rules are production/units/.
    migrateRootLayout(kb, { now: "2026-11-28T04:30:00.000Z" });
    const o = await openKb(kb);
    expect(o.kb?.kbSchemaVersion).toBe(3);
    expect(o.index.findings.filter((f) => f.severity === "error")).toEqual([]);
    expect(o.index.findings.filter((f) => /ownership|home/.test(f.code))).toEqual([]);
  });
});

describe("projects on disk", () => {
  it("itemDirMap finds every item where findItemDir does, in one pass (batch 32 e2e fixes 2)", () => {
    const kb = mkdtempSync(join(tmpdir(), "qixi-itemdirs-"));
    dirs.push(kb);
    const mk = (rel: string) => mkdirSync(join(kb, rel), { recursive: true });
    // Two projects with a cell of the same name (the first project by name wins), a project's production/ (not a
    // cell), hidden and _-led folders, and a leftover products/ item, one of them shadowed by a project's cell.
    for (const rel of ["projects/b-proj/amp.cell", "projects/a-proj/amp.cell", "projects/a-proj/filter.cell", "projects/a-proj/production", "projects/a-proj/_x", "projects/a-proj/.y", "projects/c-proj/psu.cell", "products/amp", "products/old"]) mk(rel);
    const map = itemDirMap(kb);
    expect([...map.keys()].sort()).toEqual([...itemNames(kb)].sort());
    for (const name of itemNames(kb)) expect(map.get(name), name).toBe(findItemDir(kb, name));
    expect(map.get("amp")).toBe(join(kb, "projects/a-proj/amp.cell"));
    expect(map.get("old")).toBe(join(kb, "products/old"));
    expect(map.has("production")).toBe(false);
  });

  it("lists projects, finds items, and makes new items in a project or one of their own", () => {
    const kb = v1();
    migrateToProjects(kb, { now: "2026-11-28T04:00:00.000Z" });
    expect(listProjects(kb).map((p) => [p.folder, p.title, p.items.length])).toEqual([["demo system", "demo system", 1], ["ecc83-pp", "ECC83 push-pull preamp", 3], ["test", "test", 1], ["test LED", "test LED", 1]]);
    expect(findItemDir(kb, "ecc83-enclosure")).toBe(join(kb, "projects/ecc83-pp/ecc83-enclosure"));
    expect(projectOfDir(kb, join(kb, "projects/ecc83-pp/ecc83-enclosure/mechanical"))).toBe("ecc83-pp");
    expect(projectOfDir(kb, join(kb, "units"))).toBeUndefined();
    expect(newItemPath(kb, "lid-v2", { project: "ecc83-pp" })).toBe("projects/ecc83-pp/lid-v2.cell");
    expect(newItemPath(kb, "bracket", { title: "Bracket", group: true })).toBe("projects/bracket/bracket.cell");
    // The project node is its README's front matter (Qixi Q0005, e8).
    expect(readProjectMeta(join(kb, "projects/bracket"))).toMatchObject({ id: "project-bracket", kind: "project", title: "Bracket", main: "bracket" });
    expect(existsSync(join(kb, "projects/bracket/_project.json"))).toBe(false);
    // A project folder of that name is taken: the new one gets "-2" (folders are slugs, e8).
    cpSync(join(kb, "projects/test"), join(kb, "projects/test-copy"), { recursive: true });
    expect(newItemPath(kb, "test", { group: true })).toBe("projects/test-2/test.cell");
    // The folder is a slug of the name; the title keeps the words.
    expect(newItemPath(kb, "Tube Preamp", { group: true })).toBe("projects/tube-preamp/Tube Preamp.cell");
    expect(readProjectMeta(join(kb, "projects/tube-preamp"))?.title).toBe("Tube Preamp");
    // A new project name makes that project (batch 17 item 17), it isn't ignored.
    expect(newItemPath(kb, "scissor-blade-a", { project: "scissor-test", by: "claude-opus-5-5" })).toBe("projects/scissor-test/scissor-blade-a.cell");
    expect(readProjectMeta(join(kb, "projects/scissor-test"))).toMatchObject({ id: "project-scissor-test", title: "scissor-test", main: "scissor-blade-a" });
    expect(newItemPath(kb, "scissor-blade-b", { project: "scissor-test" })).toBe("projects/scissor-test/scissor-blade-b.cell");
    // With no folder asked for, straight under projects/ (Qixi Q0577); a folder in a folder when asked; never in a cell.
    expect(newItemPath(kb, "blink")).toBe("projects/blink.cell");
    expect(newItemPath(kb, "psu", { project: "scissor-test/boards" })).toBe("projects/scissor-test/boards/psu.cell");
    expect(existsSync(join(kb, "projects/scissor-test/boards/README.md"))).toBe(false);
    expect(() => newItemPath(kb, "x", { project: "blink.cell" })).toThrow(/project folder name/);
    expect(listProjects(kb).filter((p) => p.folder === "blink.cell" || p.folder === "scissor-test").map((p) => [p.folder, !!p.lone, p.items])).toEqual([["blink.cell", true, ["blink"]], ["scissor-test", false, ["psu", "scissor-blade-a", "scissor-blade-b"]]]);
    expect(() => newItemPath(kb, "x", { project: "../evil" })).toThrow(/project folder name/);
  });

  it("never makes folders outside projects/, even when the path exists (batch 32 review, Y finding 1)", () => {
    const kb = v1();
    migrateToProjects(kb, { now: "2026-11-28T04:00:00.000Z" });
    // "../.." from projects/ is the knowledge base's parent, which exists: the old code joined it as a project.
    for (const project of ["../../outside", "..", "../_kb", "ecc83-pp/../../x", "a\\b", "_kb", ".hidden", "  "]) {
      expect(() => newItemPath(kb, "evil-cell", { project }), project).toThrow(/project folder name/);
    }
    for (const name of ["../evil", "..", ".", "a/b", ".hidden"]) {
      expect(() => newItemPath(kb, name, { project: "ecc83-pp" }), name).toThrow(/cell folder name/);
    }
    expect(existsSync(join(kb, "..", "outside"))).toBe(false);
    expect(existsSync(join(kb, "projects", "evil-cell"))).toBe(false);
    // A cell name may start with _ (an imported name with a slash becomes "_x"); a project's may not.
    expect(newItemPath(kb, "_x", { project: "ecc83-pp" })).toBe("projects/ecc83-pp/_x.cell");
  });
});
