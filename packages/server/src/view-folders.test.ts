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

  it("a breadboard (Niulang 0257): with an Uno program or once added, never for another cell", () => {
    const cell = mkdtempSync(join(tmpdir(), "breadboard-"));
    const put = (path: string, text = "{}") => { mkdirSync(join(cell, "views", path, ".."), { recursive: true }); writeFileSync(join(cell, "views", path), text); };
    put("schematic/schematic.jsonl");
    expect(viewFoldersOf(cell)).toEqual(["schematic"]);
    // A program for a chip with no board to wire up, and one that can't be read.
    put("code/pico/code.json", JSON.stringify({ target: "rp2040" }));
    put("code/broken/code.json", "{");
    expect(viewFoldersOf(cell)).toEqual(["code", "schematic"]);
    put("code/dimmer/code.json", JSON.stringify({ target: "uno" }));
    expect(viewFoldersOf(cell)).toEqual(["breadboard", "code", "schematic"]);
    const asked = mkdtempSync(join(tmpdir(), "breadboard-"));
    for (const [v, f] of [["schematic", "schematic.jsonl"], ["breadboard", "wiring.json"]] as const) {
      mkdirSync(join(asked, "views", v), { recursive: true });
      writeFileSync(join(asked, "views", v, f), "{}");
    }
    expect(viewFoldersOf(asked)).toEqual(["breadboard", "schematic"]);
  });
});
