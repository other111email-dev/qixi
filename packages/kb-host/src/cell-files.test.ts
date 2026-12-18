/** Cell files (D0467): item.json → cell.json with its fields named cell, once per knowledge base. */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { matchesHome, parseOwnership } from "@zhinu/kb";
import { migrateCellFiles, rewriteOwnershipForCells, upgradeCellFile } from "./cell-files.ts";

const put = (root: string, rel: string, v: unknown) => {
  mkdirSync(join(root, rel, ".."), { recursive: true });
  writeFileSync(join(root, rel), typeof v === "string" ? v : `${JSON.stringify(v, null, 2)}\n`);
};
const read = (root: string, rel: string) => JSON.parse(readFileSync(join(root, rel), "utf8"));
const oldCell = (id: string, extra: Record<string, unknown> = {}) => ({ id, kind: "item", schemaVersion: 1, is: { item: id }, title: id, itemKind: "mechanical", children: [], ...extra });

function kb(version = 3): string {
  const root = mkdtempSync(join(tmpdir(), "qixi-cells-"));
  put(root, "_kb/kb.json", { format: "zhinu-kb", kbSchemaVersion: version, name: "t" });
  put(root, "_kb/ownership.md", "---\nrules:\n  - kinds: [item]\n    home: [\"projects/**/item.json\"]\n    owner: x\n---\n");
  return root;
}

describe("cell files (D0467)", () => {
  it("upgrades an item file's fields in place and keeps what it doesn't know", () => {
    expect(upgradeCellFile(oldCell("asm", { itemKind: "assembly", children: [{ item: "a", qty: 2 }], partNumber: "P1", note: "kept" }))).toEqual({
      id: "asm", kind: "cell", schemaVersion: 2, is: { cell: "asm" }, title: "asm", cellKind: "assembly", children: [{ cell: "a", qty: 2 }], partNumber: "P1", note: "kept",
    });
    const today = { id: "x", kind: "cell", schemaVersion: 2, is: { cell: "x" }, title: "x", cellKind: "board", children: [{ cell: "y", qty: 1 }] };
    expect(upgradeCellFile(today)).toEqual(today);
  });

  it("renames every item.json under the knowledge base, updates ownership, bumps the version and keeps a record", () => {
    const root = kb();
    put(root, "projects/p/box/item.json", oldCell("box"));
    put(root, "projects/p/asm/item.json", oldCell("asm", { itemKind: "assembly", children: [{ item: "box", qty: 1 }] }));
    put(root, "projects/p/other/item.json", { something: "not a cell" });
    put(root, "_kb/backups/old/products/z/item.json", oldCell("z"));
    const m = migrateCellFiles(root, { now: "2026-12-04T23:00:00Z", by: "test" });
    expect(m).toMatchObject({ already: false, from: 3, to: 4, renamed: ["projects/p/asm", "projects/p/box"], rewritten: ["_kb/ownership.md"], clashes: [] });
    expect(existsSync(join(root, "projects/p/box/item.json"))).toBe(false);
    expect(read(root, "projects/p/asm/cell.json")).toMatchObject({ kind: "cell", schemaVersion: 2, is: { cell: "asm" }, cellKind: "assembly", children: [{ cell: "box", qty: 1 }] });
    expect(read(root, "projects/p/other/item.json")).toEqual({ something: "not a cell" }); // not a cell file: untouched
    expect(existsSync(join(root, "_kb/backups/old/products/z/item.json"))).toBe(true); // backups stay as they were
    expect(read(root, "_kb/kb.json").kbSchemaVersion).toBe(4);
    expect(readFileSync(join(root, "_kb/ownership.md"), "utf8")).toContain('kinds: [cell, item]\n    home: ["projects/**/cell.json", "projects/**/item.json"]');
    expect(read(root, m.record!)).toMatchObject({ migration: "cell-files", decision: "D0467", renamed: [{ from: "projects/p/asm/item.json", to: "projects/p/asm/cell.json" }, { from: "projects/p/box/item.json", to: "projects/p/box/cell.json" }] });
    // Once: a second run has nothing to do.
    expect(migrateCellFiles(root)).toMatchObject({ already: true, renamed: [] });
  });

  it("finishes an interrupted run, leaves a folder with a different cell.json alone, and waits for the root layout", () => {
    const root = kb(4);
    put(root, "projects/p/a/item.json", oldCell("a"));
    put(root, "projects/p/a/cell.json", upgradeCellFile(oldCell("a"))); // written, item.json not yet removed
    put(root, "projects/p/b/item.json", oldCell("b"));
    put(root, "projects/p/b/cell.json", { ...upgradeCellFile(oldCell("b")), title: "B, edited since" });
    const m = migrateCellFiles(root, { now: "2026-12-04T23:00:00Z" });
    expect(m).toMatchObject({ renamed: ["projects/p/a"], clashes: ["projects/p/b"] });
    expect(readdirSync(join(root, "projects/p/a"))).toEqual(["cell.json"]);
    expect(readdirSync(join(root, "projects/p/b")).sort()).toEqual(["cell.json", "item.json"]);
    // A knowledge base before the root layout (kbSchemaVersion 2) waits for that migration.
    const early = kb(2);
    put(early, "projects/p/c/item.json", oldCell("c"));
    expect(migrateCellFiles(early)).toMatchObject({ already: true, renamed: [] });
    expect(existsSync(join(early, "projects/p/c/item.json"))).toBe(true);
  });

  it("a dry run writes nothing", () => {
    const root = kb();
    put(root, "projects/p/a/item.json", oldCell("a"));
    expect(migrateCellFiles(root, { dryRun: true })).toMatchObject({ already: false, renamed: ["projects/p/a"] });
    expect(existsSync(join(root, "projects/p/a/item.json"))).toBe(true);
    expect(read(root, "_kb/kb.json").kbSchemaVersion).toBe(3);
  });

  it("ownership: flow lists, block lists and a single kind gain cell; homes gain cell.json beside item.json; whole tokens only; once", () => {
    const fm = (body: string) => `---\nid: kb-ownership\nkind: ownership\nrules:\n${body}---\n\nProse about item.json and kind: item stays.\n`;
    const before = fm(
      [
        "  - kinds: [item, body] # cells and bodies",
        '    home: ["projects/**/item.json", "products/*/my-item.json"]',
        "  - kinds:",
        "      - item-note",
        "      - item",
        "    home:",
        "      - projects/**/item.json",
        "  - kind: item",
        "    home: 'products/**/item.json'",
        "  - kinds: [cell, item]",
        '    home: ["projects/**/cell.json"]',
        "",
      ].join("\n"),
    );
    const after = fm(
      [
        "  - kinds: [cell, item, body] # cells and bodies",
        '    home: ["projects/**/cell.json", "projects/**/item.json", "products/*/my-item.json"]',
        "  - kinds:",
        "      - item-note",
        "      - cell",
        "      - item",
        "    home:",
        "      - projects/**/cell.json",
        "      - projects/**/item.json",
        "  - kinds: [cell, item]",
        "    home: ['products/**/cell.json', 'products/**/item.json']",
        "  - kinds: [cell, item]",
        '    home: ["projects/**/cell.json"]',
        "",
      ].join("\n"),
    );
    expect(rewriteOwnershipForCells(before)).toBe(after);
    expect(rewriteOwnershipForCells(after)).toBe(after);
    const parsed = parseOwnership(after).ownership!.rules;
    expect(parsed.map((r) => r.kinds)).toEqual([["cell", "item", "body"], ["item-note", "cell", "item"], ["cell", "item"], ["cell", "item"]]);
  });

  it("a folder left by a clash keeps its item.json inside the rewritten homes", () => {
    const root = kb();
    put(root, "projects/p/b/item.json", oldCell("b"));
    put(root, "projects/p/b/cell.json", { ...upgradeCellFile(oldCell("b")), title: "B, edited since" });
    expect(migrateCellFiles(root, { now: "2026-12-04T23:00:00Z" })).toMatchObject({ clashes: ["projects/p/b"], rewritten: ["_kb/ownership.md"] });
    const rules = parseOwnership(readFileSync(join(root, "_kb/ownership.md"), "utf8")).ownership!.rules;
    for (const f of ["projects/p/b/item.json", "projects/p/b/cell.json"]) expect(rules.some((r) => r.kinds.includes("item") && matchesHome(f, r))).toBe(true);
  });
});
