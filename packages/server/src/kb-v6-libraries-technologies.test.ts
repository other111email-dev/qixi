/**
 * Batch 27 night A's library and technology steps (Qixi Q0009, Q0010) inside the kbSchemaVersion 5 → 6 migration
 * (kb-host cell-layout.ts V6_STEPS): a knowledge base shaped like Ben's (`libraries/real-parts/` at library format v4,
 * a cell whose stack names it, five `technologies/*.tech.json` seeded copies) comes out with `libraries/parts/` as a
 * README and a folder per cell, the stack following the rename, and `technologies/<id>/` folders; every library cell
 * reads and places exactly as before, every technology gives the same DRC findings; a second run does nothing; an
 * interrupted run finishes.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readTechnologyFile, resolveRules, runDrc, SHIPPED_TECHNOLOGY_FILES, writeTechnologyFile } from "@zhinu/board";
import { clockAmpBoard } from "@zhinu/board/testing";
import { loadLibrary, placeCell, readLibraryReadme, saveLibrary } from "@zhinu/core";
import { parseFrontMatter, readTechnologyReadme } from "@zhinu/kb";
import { migrateKbV6, OLD_LIBRARIES_READMES, OLD_TECHNOLOGIES_READMES, readLibraryFolderFiles } from "@zhinu/kb-host";
import { techContentHash } from "./technology-host.ts";
import { PartLibraries } from "./part-libraries.ts";

const ROOT = join(import.meta.dirname, "../../..");
const NOW = "2026-12-05T23:30:00.000Z";
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const j = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

function v5(): string {
  const kb = mkdtempSync(join(tmpdir(), "qixi-v6-lt-"));
  dirs.push(kb);
  const put = (rel: string, text: string) => {
    mkdirSync(dirname(join(kb, rel)), { recursive: true });
    writeFileSync(join(kb, rel), text);
  };
  put("_kb/kb.json", j({ format: "zhinu-kb", kbSchemaVersion: 5, name: "Zhinu Designs" }));
  put("libraries/README.md", OLD_LIBRARIES_READMES[0]!);
  // Ben's real-parts at library format v4 (its stale description), with real cells (the LED fixture's JLC parts; v3 → v4 changes no cell).
  put("libraries/real-parts/library.json", j({ description: "Real, orderable parts: an XO and an op-amp (made by claude-opus-5-5 for Ben, 2026-11-26; unverified)", format: "zhinu-library", name: "real-parts", schemaVersion: 4, title: "Real parts" }));
  cpSync(join(ROOT, "fixtures/led/workspace/libraries/jlc/cells"), join(kb, "libraries/real-parts/cells"), { recursive: true });
  // Like Ben's RC_L: a datasheet path on this computer (Q0005: it leaves the shared cell).
  const kt = join(kb, "libraries/real-parts/cells/KT-0603R.json");
  writeFileSync(kt, JSON.stringify({ ...(JSON.parse(readFileSync(kt, "utf8")) as object), datasheet: "/home/someone/Downloads/KT-0603R.pdf" }, null, 2));
  // A vendor library that stays (only split).
  put("libraries/vendor/library.json", j({ description: "", format: "zhinu-library", name: "vendor", schemaVersion: 4, title: "Vendor" }));
  cpSync(join(ROOT, "fixtures/led/workspace/libraries/jlc/cells/KT-0603R.json"), join(kb, "libraries/vendor/cells/KT-0603R.json"));
  // A cell whose stack and a part's binding name real-parts.
  put("projects/test/_project.json", j({ id: "project-test", kind: "project", schemaVersion: 1, title: "test", main: "test" }));
  put("projects/test/test/hardware/project.json", j({ format: "zhinu", name: "test", rootFile: "test.kicad_sch" }));
  put("projects/test/test/hardware/libraries.json", j({ bindings: { "u-1": { library: "real-parts", cell: "KT-0603R", revision: 1 } }, stack: [{ library: "real-parts", policy: "prefer" }, { library: "generic", policy: "prefer" }] }));
  // Five seeded technology copies as D0449 wrote them (technology file v2).
  put("technologies/README.md", OLD_TECHNOLOGIES_READMES[0]!);
  for (const f of SHIPPED_TECHNOLOGY_FILES) {
    const text = writeTechnologyFile({ ...f, shipped: { id: f.technology.id, version: 1, sha256: techContentHash(f.technology), copied: "2026-12-02T00:00:00.000Z" } }).replace('"schemaVersion": 3', '"schemaVersion": 2');
    put(`technologies/${f.technology.id}.tech.json`, text);
  }
  put("_kb/technologies-seeded.json", j({ schemaVersion: 1, kind: "technologies-seeded", copied: [] }));
  return kb;
}

describe("batch 27 e12, e13: libraries and technologies in the v6 migration", () => {
  it("splits libraries into cell folders, renames real-parts to parts, the stack follows; technologies become folders", () => {
    const kb = v5();
    const beforeRaw = loadLibrary(readLibraryFolderFiles(join(kb, "libraries/real-parts")));
    const before = { ...beforeRaw, cells: Object.fromEntries(Object.entries(beforeRaw.cells).map(([n, c]) => [n, (({ datasheet: d, ...x }) => (d?.startsWith("/home/") ? x : c))(c)])) };
    const techBefore = new Map(SHIPPED_TECHNOLOGY_FILES.map((f) => [f.technology.id, readTechnologyFile(readFileSync(join(kb, `technologies/${f.technology.id}.tech.json`), "utf8")).technology]));
    const r = migrateKbV6(kb, { now: NOW });
    expect(r.already).toBe(false);
    expect(JSON.parse(readFileSync(join(kb, "_kb/kb.json"), "utf8")).kbSchemaVersion).toBe(6);

    // Libraries (Q0009).
    expect(existsSync(join(kb, "libraries/real-parts"))).toBe(false);
    expect(readdirSync(join(kb, "libraries/parts")).sort()).toEqual(["0603WAF1001T5E", "KT-0603R", "README.md", "TYPE-C-6P-C456012"]);
    const meta = readLibraryReadme(readFileSync(join(kb, "libraries/parts/README.md"), "utf8"))!;
    expect(meta).toMatchObject({ name: "parts", title: "Real parts", schemaVersion: 5 });
    expect(meta.description).toMatch(/own approved parts, across vendors \(was real-parts/);
    // The family is the datasheet view's records since kbSchemaVersion 18 (Q0036): no knowledge/family.json.
    expect(readdirSync(join(kb, "libraries/parts/KT-0603R")).sort()).toEqual(["README.md", "views"]);
    expect(parseFrontMatter(readFileSync(join(kb, "libraries/parts/KT-0603R/README.md"), "utf8")).fm).toMatchObject({ id: "parts-kt-0603r", kind: "cell", library: "parts", name: "KT-0603R" });
    expect(existsSync(join(kb, "_kb/local/backups/kb-v6/libraries/real-parts/library.json"))).toBe(true);
    expect(existsSync(join(kb, "_kb/local/backups/kb-v6/libraries/real-parts/cells/KT-0603R.json"))).toBe(true);
    const after = loadLibrary(readLibraryFolderFiles(join(kb, "libraries/parts")));
    expect(Object.keys(after.cells).sort()).toEqual(Object.keys(before.cells).sort());
    for (const [name, c] of Object.entries(before.cells)) {
      // Library format v7 (Qixi Q0020): a cell's KiCad fields are also listed as its `kicad` model entry.
      const { id, models: _entries, ...rest } = after.cells[name]!;
      const { id: _was, models: _was2, ...old } = c; // reading a v4 folder gives its cells their v5 ids (and v7 kicad entries, named by them) in memory too
      expect(id).toBe(`parts-${name}`.toLowerCase());
      expect(rest).toEqual(old);
      // Places exactly as before: the same fields and footprint (the library's name aside).
      const was = placeCell({ name: "real-parts" }, old as typeof c), now = placeCell({ name: "parts" }, rest as typeof c);
      expect(JSON.stringify(now).replaceAll('"parts"', '"real-parts"')).toBe(JSON.stringify(was));
    }
    // The machine path is only in _kb/local/ (by the cell's id), not in the shared README.
    expect(readFileSync(join(kb, "libraries/parts/KT-0603R/README.md"), "utf8")).not.toContain("/home/someone");
    expect(JSON.parse(readFileSync(join(kb, "_kb/local/libraries.json"), "utf8"))).toEqual({ schemaVersion: 1, kind: "library-machine-paths", cells: { "parts-kt-0603r": { datasheet: "/home/someone/Downloads/KT-0603R.pdf" } } });
    expect(new PartLibraries(() => kb).get("parts").cells["KT-0603R"]!.datasheet).toBe("/home/someone/Downloads/KT-0603R.pdf"); // laid back over the cell on this machine
    expect(readdirSync(join(kb, "libraries/vendor")).sort()).toEqual(["KT-0603R", "README.md"]);
    expect(readFileSync(join(kb, "libraries/README.md"), "utf8")).toMatch(/One folder per library \(Qixi Q0009\)/);
    const stack = readFileSync(join(kb, "projects/test/test/views/schematic/libraries.json"), "utf8");
    expect(JSON.parse(stack)).toEqual({ bindings: { "u-1": { library: "parts", cell: "KT-0603R", revision: 1 } }, stack: [{ library: "parts", policy: "prefer" }, { library: "generic", policy: "prefer" }] });

    // Technologies (Q0010): folders, the same rules (so the same DRC findings), gf180mcu's pin in its README.
    for (const f of SHIPPED_TECHNOLOGY_FILES) {
      const id = f.technology.id;
      expect(existsSync(join(kb, `technologies/${id}.tech.json`))).toBe(false);
      const text = readFileSync(join(kb, `technologies/${id}/technology.json`), "utf8");
      expect(JSON.parse(text).schemaVersion).toBe(3);
      const t = readTechnologyFile(text).technology;
      expect(t).toEqual(techBefore.get(id));
      const readme = readTechnologyReadme(readFileSync(join(kb, `technologies/${id}/README.md`), "utf8"))!;
      expect(readme.meta).toMatchObject({ id, kind: f.technology.kind, title: f.technology.name, version: f.version });
      if (id === "gf180mcu") expect(readme.meta.pin).toMatchObject({ name: "gf180mcu_fd_pr", version: "9f992d5" });
    }
    const board = clockAmpBoard();
    const strip = (x: ReturnType<typeof runDrc>) => x.findings.map((f) => `${f.check} ${f.rule?.id ?? ""} ${f.message}`);
    const oldT = techBefore.get("jlc-2layer-1.6mm")!, newT = readTechnologyFile(readFileSync(join(kb, "technologies/jlc-2layer-1.6mm/technology.json"), "utf8")).technology;
    expect(strip(runDrc({ ...board, technology: newT }, resolveRules({ ...board, technology: newT })))).toEqual(strip(runDrc({ ...board, technology: oldT }, resolveRules({ ...board, technology: oldT }))));
    expect(readFileSync(join(kb, "technologies/README.md"), "utf8")).toMatch(/one folder per technology/);

    // A second run does nothing.
    expect(migrateKbV6(kb, { now: "2026-12-06T00:00:00.000Z" }).already).toBe(true);
  });

  it("an interrupted run finishes; a library older than v4 is left for Zhinü's start migration", () => {
    const kb = v5();
    mkdirSync(join(kb, "libraries/old/cells"), { recursive: true });
    writeFileSync(join(kb, "libraries/old/library.json"), j({ format: "zhinu-library", name: "old", schemaVersion: 1, title: "Old" }));
    let crashed = false;
    for (const n of [3, 10, 30, 60]) {
      try {
        migrateKbV6(kb, { now: NOW, _crashAfter: n });
      } catch (e) {
        expect(String(e)).toMatch(/cut short/);
        crashed = true;
      }
    }
    expect(crashed).toBe(true);
    const r = migrateKbV6(kb, { now: NOW });
    if (!r.already) expect(JSON.parse(readFileSync(join(kb, "_kb/kb.json"), "utf8")).kbSchemaVersion).toBe(6);
    expect(existsSync(join(kb, "libraries/parts/KT-0603R/README.md"))).toBe(true);
    expect(existsSync(join(kb, "technologies/gf180mcu/technology.json"))).toBe(true);
    expect(existsSync(join(kb, "libraries/old/library.json"))).toBe(true); // v1: Zhinü's library migration's (it writes v5)
    expect(migrateKbV6(kb, { now: NOW }).already).toBe(true);
  });
});

describe("review fixes (batch 27 L)", () => {
  const ben = { kind: "human" as const, id: "Ben" };
  const sharedFiles = (kb: string, rel: string): string[] => {
    const out: string[] = [];
    const walk = (r: string) => {
      for (const n of readdirSync(join(kb, r), { withFileTypes: true })) (n.isDirectory() ? walk(`${r}/${n.name}`) : out.push(`${r}/${n.name}`));
    };
    walk(rel);
    return out;
  };

  it("1: saving a cell keeps its datasheet path on this computer in _kb/local/, never in the shared files; taking it away drops it", () => {
    const kb = v5();
    migrateKbV6(kb, { now: NOW });
    const libs = new PartLibraries(() => kb);
    const kt = libs.get("parts").cells["KT-0603R"]!;
    expect(kt.datasheet).toBe("/home/someone/Downloads/KT-0603R.pdf");
    libs.putCell("parts", { ...kt, description: "changed" }, ben, NOW); // saved from the cell as read (path laid over)
    for (const f of sharedFiles(kb, "libraries")) expect(readFileSync(join(kb, f), "utf8"), f).not.toContain("/home/someone");
    expect(new PartLibraries(() => kb).get("parts").cells["KT-0603R"]!.datasheet).toBe("/home/someone/Downloads/KT-0603R.pdf");
    const { datasheet: _d, ...none } = new PartLibraries(() => kb).get("parts").cells["KT-0603R"]!;
    new PartLibraries(() => kb).putCell("parts", none, ben, NOW);
    expect(new PartLibraries(() => kb).get("parts").cells["KT-0603R"]!.datasheet).toBeUndefined();
    expect(JSON.parse(readFileSync(join(kb, "_kb/local/libraries.json"), "utf8")).cells).toEqual({});
  });

  it("2: a view or model a cell no longer has is removed, not read back", () => {
    const kb = v5();
    migrateKbV6(kb, { now: NOW });
    // Library format v7 (Qixi Q0020): the model view is views/models/<entry>/; KiCad's fields are the kicad entry.
    expect(existsSync(join(kb, "libraries/parts/KT-0603R/views/models/kicad/entry.json"))).toBe(true);
    const libs = new PartLibraries(() => kb);
    const { model: _m, ...noModel } = libs.get("parts").cells["KT-0603R"]!;
    libs.putCell("parts", noModel, ben, NOW);
    expect(existsSync(join(kb, "libraries/parts/KT-0603R/views/spice"))).toBe(false);
    expect(existsSync(join(kb, "libraries/parts/KT-0603R/views/models/kicad"))).toBe(false);
    expect(new PartLibraries(() => kb).get("parts").cells["KT-0603R"]!.model).toBeUndefined();
    expect(existsSync(join(kb, "libraries/parts/KT-0603R/views/symbol/symbol.json"))).toBe(true);
  });

  it("4: bindings follow the rename only when it happens; a v5 real-parts gets its README name with the rename", () => {
    // v3: not moved, so its stack keeps naming it.
    const old = v5();
    writeFileSync(join(old, "libraries/real-parts/library.json"), j({ format: "zhinu-library", name: "real-parts", schemaVersion: 3, title: "Real parts" }));
    migrateKbV6(old, { now: NOW });
    expect(existsSync(join(old, "libraries/real-parts/library.json"))).toBe(true);
    expect(readFileSync(join(old, "projects/test/test/views/schematic/libraries.json"), "utf8")).toContain('"real-parts"');
    // v5 already (written by this Zhinü before the migration ran): renamed, readable under its new name.
    const kb = v5();
    const lib = loadLibrary(readLibraryFolderFiles(join(kb, "libraries/real-parts")));
    rmSync(join(kb, "libraries/real-parts"), { recursive: true });
    for (const [p, t] of Object.entries(saveLibrary(lib))) (mkdirSync(dirname(join(kb, "libraries/real-parts", p)), { recursive: true }), writeFileSync(join(kb, "libraries/real-parts", p), t));
    migrateKbV6(kb, { now: NOW });
    const now = new PartLibraries(() => kb).get("parts");
    expect(now.name).toBe("parts");
    expect(Object.keys(now.cells).sort()).toEqual(Object.keys(lib.cells).sort());
    expect(readFileSync(join(kb, "libraries/parts/KT-0603R/README.md"), "utf8")).toMatch(/^library: parts$/m);
    expect(readFileSync(join(kb, "projects/test/test/views/schematic/libraries.json"), "utf8")).not.toContain('"real-parts"');
  });
});
