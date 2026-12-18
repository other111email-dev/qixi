/**
 * Niulang reads and writes the kbSchemaVersion 6 cell layout (Qixi Q0006, Q0008; batch 27 e9, e11): a cell is its
 * README's front matter, its kind comes from its views, its parts list from its assembly view; an old `cell.json`
 * folder (and `item.json`) still loads for one version; a board's machine path is read from `_kb/local/cells.json`.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { builtStepFor, cellExportPath, cellFilePath, cellFilePathV6, drawingExportPath, importedStepPath } from "@niulang/core";
import { newKbFiles, readCellReadme } from "@zhinu/kb";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cellFileAt } from "./cell-files.ts";
import { loadNiulang } from "./kb.ts";

let kb: string;
const put = (rel: string, text: string) => {
  mkdirSync(dirname(join(kb, rel)), { recursive: true });
  writeFileSync(join(kb, rel), text);
};
const readme = (id: string, title: string, extra = "") => `---\nid: ${id}\nkind: cell\nschemaVersion: 3\ntitle: ${title}\n${extra}---\n\n# ${title}\n`;
const asm = (id: string, items: string[]) => JSON.stringify({ id: `asm-${id}`, kind: "assembly", schemaVersion: 1, instances: items.map((item, i) => ({ id: `i${i}`, item, alias: item, transform: { translate: [0, 0, 0], rotate: [0, 0, 0, 1] } })) });

beforeEach(() => {
  kb = mkdtempSync(join(tmpdir(), "niulang-v6-"));
  for (const [p, t] of Object.entries(newKbFiles("v6"))) put(p, t);
});
afterEach(() => rmSync(kb, { recursive: true, force: true }));

describe("the cell layout (kbSchemaVersion 6)", () => {
  it("a cell written as README front matter loads, with its kind from its views and its parts from its assembly view", () => {
    put("projects/p/plate/README.md", readme("plate", "Plate", "partNumber: PL-1\n"));
    put("projects/p/plate/views/3d/features.json", "{}\n");
    put("projects/p/box/README.md", readme("box", "Box"));
    put("projects/p/pair/README.md", readme("pair", "Pair"));
    put("projects/p/pair/views/assembly/assembly.json", asm("pair", ["plate", "plate", "box"]));
    put("projects/p/pcb/README.md", readme("pcb", "Board"));
    put("projects/p/pcb/views/schematic/project.json", "{}\n");
    // A kept cellKind (the migration logged that the views disagreed) wins.
    put("projects/p/odd/README.md", readme("odd", "Odd", "cellKind: board\n"));
    put("projects/p/odd/views/3d/refs.json", "{}\n");
    const d = loadNiulang(kb);
    expect(d.problems).toEqual([]);
    const kind = (id: string) => d.items.get(id)!.value.cellKind;
    expect({ plate: kind("plate"), box: kind("box"), pair: kind("pair"), pcb: kind("pcb"), odd: kind("odd") }).toEqual({ plate: "mechanical", box: "mechanical", pair: "assembly", pcb: "board", odd: "board" });
    expect(d.items.get("plate")!.value).toMatchObject({ id: "plate", kind: "cell", schemaVersion: 3, is: { cell: "plate" }, title: "Plate", partNumber: "PL-1", children: [] });
    expect(d.items.get("plate")!.file).toBe("projects/p/plate/README.md");
    expect(d.items.get("pair")!.value.children).toEqual([{ cell: "plate", qty: 2 }, { cell: "box", qty: 1 }]);
    expect(d.assemblies.get("pair")!.file).toBe("projects/p/pair/views/assembly/assembly.json");
  });

  it("an old cell.json folder (and item.json) still loads; a folder with a README cell uses the README", () => {
    put("projects/p/old/cell.json", JSON.stringify({ id: "old", kind: "cell", schemaVersion: 2, is: { cell: "old" }, title: "Old part", cellKind: "mechanical", children: [] }));
    put("projects/p/old/mechanical/refs.json", "{}\n");
    put("projects/p/older/item.json", JSON.stringify({ id: "older", kind: "item", schemaVersion: 1, is: { item: "older" }, title: "Older asm", itemKind: "assembly", children: [{ item: "old", qty: 1 }] }));
    put("projects/p/older/mechanical/assembly.json", asm("older", ["old"]));
    put("projects/p/both/cell.json", JSON.stringify({ id: "both-old", kind: "cell", schemaVersion: 2, is: { cell: "both-old" }, title: "Stale", cellKind: "mechanical", children: [] }));
    put("projects/p/both/README.md", readme("both", "Both"));
    const d = loadNiulang(kb);
    expect(d.problems).toEqual([]);
    expect(d.items.get("old")!.value).toMatchObject({ title: "Old part", cellKind: "mechanical" });
    expect(d.items.get("old")!.file).toBe("projects/p/old/cell.json");
    expect(d.items.get("older")!.value).toMatchObject({ cellKind: "assembly", children: [{ cell: "old", qty: 1 }] });
    expect(d.items.has("both")).toBe(true);
    expect(d.items.has("both-old")).toBe(false);
    // An unmigrated folder's files are found where they are (one-version fallback), new ones go to the view.
    expect(cellFileAt(kb, "projects/p/old", "refs.json")).toBe("projects/p/old/mechanical/refs.json");
    expect(cellFileAt(kb, "projects/p/old", "features.json")).toBe("projects/p/old/views/3d/3d.jsonl"); // kbSchemaVersion 7 (e18)
  });

  it("a board's machine path is read from _kb/local/cells.json, never from a shared file", () => {
    put("projects/p/board/README.md", readme("board", "A board"));
    put("_kb/local/cells.json", JSON.stringify({ board: { board: { kicadPcb: "/nowhere/board.kicad_pcb" } } }));
    const d = loadNiulang(kb);
    expect(d.items.get("board")!.value).toMatchObject({ cellKind: "board", board: { kicadPcb: "/nowhere/board.kicad_pcb" } });
    expect(d.problems).toEqual(["projects/p/board/README.md: board file /nowhere/board.kicad_pcb isn't there"]);
    expect(readCellReadme(readFileSync(join(kb, "projects/p/board/README.md"), "utf8"))!.meta).not.toHaveProperty("board");
  });

  it("names every Niulang file of a cell by its view", () => {
    const c = "projects/p/c";
    // kbSchemaVersion 7 (e18, Niulang 0226): one .jsonl per view; measurements are knowledge (the cell's since v19, Q0037); imported STEP is source.
    expect(cellFilePath(c, "features.json")).toBe("projects/p/c/views/3d/3d.jsonl");
    expect(cellFilePath(c, "refs.json")).toBe("projects/p/c/views/3d/3d.jsonl");
    expect(cellFilePath(c, "measurements.json")).toBe("projects/p/c/knowledge/measurements.json");
    expect(cellFilePath(c, "assembly.json")).toBe("projects/p/c/views/assembly/assembly.jsonl");
    expect(cellFilePath(c, "drives.json")).toBe("projects/p/c/views/assembly/assembly.jsonl");
    expect(cellFilePath("", "mates.json")).toBe("views/assembly/assembly.jsonl");
    expect(cellFilePath(c, "explode.json")).toBe("projects/p/c/views/assembly/explode.json");
    // Where they were at kbSchemaVersion 6 (read while a knowledge base isn't migrated).
    expect(cellFilePathV6(c, "features.json")).toBe("projects/p/c/views/3d/features.json");
    expect(cellFilePathV6(c, "drives.json")).toBe("projects/p/c/views/assembly/drives.json");
    expect(importedStepPath(c, "lid")).toBe("projects/p/c/views/3d/imported/lid.step");
    expect(builtStepFor("projects/p/c/views/3d", "c-body")).toBe("projects/p/c/views/3d/derived/c-body.step");
    expect(builtStepFor("projects/p/c/mechanical", "c-body")).toBe("projects/p/c/mechanical/c-body.step");
    expect(drawingExportPath(c, "d1", "svg")).toBe("projects/p/c/views/drawing/derived/d1.svg");
    expect(cellExportPath(c, "assembly", "c.stl")).toBe("projects/p/c/views/assembly/derived/exports/c.stl");
  });
});
