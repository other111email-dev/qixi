/**
 * What a library folder's reader reads (batch 35 r1, batch 34 review B #3): a library part's format files only. A bench
 * beside its part (`<part>-tb-<test>`, testbench_for) or a designed cell in a library isn't read (the library cache doesn't
 * parse its schematic), and a part's other files (a drawing, knowledge.jsonl, another layout file) survive a save.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readLibraryFolderFiles, removeLibraryCellFiles, writeLibraryCells } from "./library-folder.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const put = (dir: string, rel: string, text: string) => {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
};

function library(): string {
  const dir = mkdtempSync(join(tmpdir(), "lib-r1-"));
  dirs.push(dir);
  put(dir, "README.md", "---\nformat: zhinu-library\nschemaVersion: 9\nkind: library\nname: parts\n---\n# Parts\n");
  put(dir, "MU-SOL/README.md", "---\nkind: cell\nname: MU-SOL\npartKind: other\n---\n# MU-SOL\n");
  put(dir, "MU-SOL/views/symbol/symbol.json", "{}");
  put(dir, "MU-SOL/views/layout/footprint.json", '{"byPackage":{}}');
  put(dir, "MU-SOL/views/layout/notes.json", "{}"); // not the library format's
  put(dir, "MU-SOL/views/drawing/drawing.json", "{}");
  put(dir, "MU-SOL/knowledge/family.json", "{}");
  put(dir, "MU-SOL/knowledge/faults.json", "{}");
  put(dir, "MU-SOL-tb-pull-in/README.md", "---\nkind: cell\ntitle: MU-SOL pull in\ntestbench_for: parts-mu-sol\n---\n# bench\n");
  put(dir, "MU-SOL-tb-pull-in/views/schematic/schematic.json", '{"big":"schematic"}');
  put(dir, "MU-SOL-tb-pull-in/views/simulation/setup.json", "{}");
  return dir;
}

describe("readLibraryFolderFiles reads a library part's format files only", () => {
  it("a bench's schematic and a part's other files aren't read", () => {
    const files = Object.keys(readLibraryFolderFiles(library())).sort();
    expect(files).toEqual(["MU-SOL-tb-pull-in/README.md", "MU-SOL/README.md", "MU-SOL/knowledge/family.json", "MU-SOL/views/layout/footprint.json", "MU-SOL/views/symbol/symbol.json", "README.md"]);
  });

  it("a part saved without its footprint keeps its other files; the bench is untouched", () => {
    const dir = library();
    const files = readLibraryFolderFiles(dir);
    delete files["MU-SOL/views/layout/footprint.json"];
    const r = writeLibraryCells(dir, files, ["MU-SOL"]);
    expect(r.removed).toEqual(["MU-SOL/views/layout/footprint.json"]);
    for (const f of ["MU-SOL/views/layout/notes.json", "MU-SOL/views/drawing/drawing.json", "MU-SOL/knowledge/faults.json", "MU-SOL-tb-pull-in/views/schematic/schematic.json"]) expect(existsSync(join(dir, f)), f).toBe(true);
    // Removing the part's files leaves what isn't the library format's.
    removeLibraryCellFiles(dir, "MU-SOL");
    expect(existsSync(join(dir, "MU-SOL/views/symbol/symbol.json"))).toBe(false);
    expect(readFileSync(join(dir, "MU-SOL/knowledge/faults.json"), "utf8")).toBe("{}");
  });
});
