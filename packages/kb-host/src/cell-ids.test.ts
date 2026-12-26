/** One id for a cell, and every older name of it (Qixi Q0084). */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cellReadmeText } from "@zhinu/kb";
import { cellIndex, invalidateCellIndex } from "./cell-index.ts";
import { cellIdAt, cellIdNow, cellNames, cellNamesNow, cellOfOldLink, resolveCell } from "./cell-ids.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function kb() {
  const root = mkdtempSync(join(tmpdir(), "qixi-cell-ids-"));
  dirs.push(root);
  const cell = (dir: string, id: string, title: string, more: Record<string, unknown> = {}) => {
    mkdirSync(join(root, dir), { recursive: true });
    writeFileSync(join(root, dir, "README.md"), cellReadmeText({ id, kind: "cell", schemaVersion: 3, title, ...more }, `# ${title}\n`));
    invalidateCellIndex(root);
  };
  mkdirSync(dirname(join(root, "_kb/kb.json")), { recursive: true });
  writeFileSync(join(root, "_kb/kb.json"), JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 21, name: "t" }));
  // The same folder name in two projects: Q0007 gave the second its own id.
  cell("projects/robot/arm", "arm", "Arm");
  cell("projects/crane/arm", "crane-arm", "Arm of the crane");
  // A folder renamed since, and one whose name is another cell's id.
  cell("projects/robot/driver-v2", "driver", "Driver");
  cell("libraries/parts/ne555", "parts-ne555", "NE555");
  return { root, cell };
}

describe("a cell's one id", () => {
  it("is its README's; two cells of the same name in two projects have two", () => {
    const { root } = kb();
    expect(cellIdAt(root, "projects/robot/arm")).toBe("arm");
    expect(cellIdAt(root, "projects/crane/arm")).toBe("crane-arm");
    expect(cellIdAt(root, "projects/nowhere/arm")).toBeUndefined();
  });
  it("two cells carrying one id are each called by their folder, never one by chance", () => {
    const { root, cell } = kb();
    cell("projects/crane/arm-copy", "arm", "Copied by hand");
    expect(cellIdAt(root, "projects/robot/arm")).toBe("projects/robot/arm");
    expect(cellIdAt(root, "projects/crane/arm-copy")).toBe("projects/crane/arm-copy");
    expect(cellIdNow(root, "projects/crane/arm-copy")).toBe("projects/crane/arm-copy");
    expect(resolveCell(root, "arm")).toBeUndefined();
  });
});

describe("older names", () => {
  it("each kind finds its cell by what is written down", () => {
    const { root } = kb();
    expect(cellIdNow(root, "my/driver")).toBe("driver"); // Zhinü's: the id it was made with
    expect(cellIdNow(root, "my/arm")).toBe("arm");
    expect(cellIdNow(root, "lib:parts/ne555")).toBe("parts-ne555");
    expect(cellIdNow(root, "projects/crane/arm/views/schematic")).toBe("crane-arm");
    expect(cellIdNow(root, "arm")).toBe("arm"); // today's stays
    expect(cellIdNow(root, "my/nothing")).toBe("my/nothing"); // none: as written
    expect(cellIdNow(root, "demo/ecc83")).toBe("demo/ecc83"); // a KiCad file not kept yet
  });
  it("a folder's name alone is a guess: it opens an old link when one cell fits, and is nothing else", () => {
    const { root, cell } = kb();
    for (const ref of ["my/driver-v2", "ne555", "projects/old-project/driver-v2"]) expect(cellIdNow(root, ref)).toBe(ref);
    expect(cellOfOldLink(root, "my/driver-v2")).toMatchObject({ id: "driver", guess: true });
    expect(cellOfOldLink(root, "projects/old-project/driver-v2")).toBeUndefined(); // a path is an id where two cells carry one
    expect(cellOfOldLink(root, "my/driver")).not.toHaveProperty("guess");
    expect(cellOfOldLink(root, "driver-v2")).toBeUndefined(); // an id is never guessed
    cell("projects/crane/driver-v2", "crane-driver", "Another");
    expect(cellOfOldLink(root, "my/driver-v2")).toBeUndefined(); // two fit
  });
  it("a cell's names are only those that mean it", () => {
    const { root } = kb(), index = cellIndex(root);
    const both = ["projects/robot/arm", "projects/crane/arm"].map((d) => cellNames(root, index.find((c) => c.dir === d)!, index));
    expect(both.flat().filter((n) => n === "my/arm")).toHaveLength(1);
    expect(both[0]).toContain("arm");
    expect(both[1]).toContain("crane-arm");
  });
  it("in a call: what is made new, a library cell's name and a deleted cell's id stay as they are", () => {
    const { root } = kb();
    // Library cell in the folder ne555, id parts-ne555; the cell `driver-v2` is gone, another's folder has the name.
    for (const [method, p] of [
      ["niulang.sketch.edit", { item: "ne555", itemTitle: "NE555" }], ["niulang.feature.add", { item: "ne555" }],
      ["niulang.library.place", { cell: "ne555" }], ["niulang.library.add", { item: "driver", cell: "ne555" }], ["niulang.library.uses", { cell: "ne555" }],
      ["cell.saveSymbol", { id: "driver-v2" }], ["niulang.params.set", { item: "driver-v2" }],
    ] as const) expect(cellNamesNow(root, method, p), method).toBe(p);
    expect(cellNamesNow(root, "niulang.library.place", { cell: "my/driver", assembly: "my/driver" })).toEqual({ cell: "my/driver", assembly: "driver" });
    expect(cellNamesNow(root, "niulang.assembly.create", { title: "A", parts: [{ item: "projects/crane/arm" }, { item: "driver" }] })).toEqual({ title: "A", parts: [{ item: "crane-arm" }, { item: "driver" }] });
  });
  it("in a call: every parameter that names a cell, and nothing else", () => {
    const { root } = kb();
    expect(cellNamesNow(root, "cell.open", { id: "my/driver" })).toEqual({ id: "driver" });
    expect(cellNamesNow(root, "code.write", { cell: "my/driver", program: "my/driver" })).toEqual({ cell: "driver", program: "my/driver" });
    expect(cellNamesNow(root, "files.list", { id: "my/driver" })).toEqual({ id: "my/driver" });
    expect(cellNamesNow(root, "niulang.open", { item: "projects/crane/arm" })).toEqual({ item: "crane-arm" });
    const same = { cell: "driver" };
    expect(cellNamesNow(root, "code.write", same)).toBe(same);
  });
});
