/** A cell's view folders for the Workspace tree (batch 34 w1, Qixi Q0029): names only, empty folders left out. */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { viewFoldersOf } from "./design-items.ts";

describe("viewFoldersOf", () => {
  it("the views that hold something, sorted; an empty folder, a dot folder and loose files are no views", () => {
    const cell = mkdtempSync(join(tmpdir(), "w1-views-"));
    for (const [v, f] of [["schematic", "schematic.jsonl"], ["symbol", "symbol.json"], ["3d", "features.jsonl"], ["layout", ".keep"]] as const) {
      mkdirSync(join(cell, "views", v), { recursive: true });
      writeFileSync(join(cell, "views", v, f), "");
    }
    mkdirSync(join(cell, "views", "datasheet"));
    mkdirSync(join(cell, "views", ".trash", "x"), { recursive: true });
    writeFileSync(join(cell, "views", "README.md"), "");
    expect(viewFoldersOf(cell)).toEqual(["3d", "schematic", "symbol"]);
    expect(viewFoldersOf(join(cell, "nope"))).toEqual([]);
  });
});
