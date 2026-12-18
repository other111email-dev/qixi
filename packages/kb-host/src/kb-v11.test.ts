import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadLibrary } from "@zhinu/core";
import { readLibraryFolderFiles, writeLibraryCells } from "./library-folder.ts";
import { migrateKbV11, V11_BACKUP } from "./kb-v11.ts";
import { adoptReading, datasheetCellFor, readingFiles } from "./datasheet-view.ts";

const put = (kb: string, rel: string, text: string) => {
  mkdirSync(dirname(join(kb, rel)), { recursive: true });
  writeFileSync(join(kb, rel), text);
};
const read = (kb: string, rel: string) => readFileSync(join(kb, rel), "utf8");
const LIB_README = "---\nformat: zhinu-library\nschemaVersion: 8\nid: library-parts\nkind: library\nname: parts\ntitle: Parts\n---\n# Parts\n";
const cellReadme = (id: string, name: string, extra = "") => `---\nid: ${id}\nkind: cell\nschemaVersion: 3\ntitle: ${name}\nlibrary: parts\nname: ${name}\npartKind: other\n${extra}provenance:\n  origin: human\n  createdBy:\n    kind: human\n    id: Ben\n  createdAt: "2026-12-01T00:00:00Z"\n  verification:\n    level: unverified\n    stale: false\n    history: []\n---\n# ${name}\n`;
const SYMBOL = JSON.stringify({ symbol: { libId: "Zhinu_Parts:X", fields: {}, power: "none", unitCount: 1, pins: [], graphics: [], pinNames: { offset: 0.5, hidden: false }, pinNumbersHidden: false } });
const reading = (mpn: string, kept: string) => JSON.stringify({ id: `datasheet:${mpn}`, kind: "datasheet-reading", part: { mpn }, source: { name: "x.pdf", kept, sha256: "abc" } }, null, 2);
const PDF_LDR = "%PDF-1.4 the LDR's sheet\n";
const PDF_SOL = "%PDF-1.4 the solenoid's sheet\n";
const PDF_PANEL = "%PDF-1.4 the panel's sheet\n";

/** The g13 pilot's shape (Ben's ~/Desktop/Qixi on 2026-12-11), in small. */
function oldKb(): string {
  const kb = mkdtempSync(join(tmpdir(), "kb-v11-"));
  put(kb, "_kb/kb.json", JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 10, name: "T", kbV10Steps: ["config-view", "niulang-configurations"] }));
  put(kb, "libraries/parts/README.md", LIB_README);
  // A family whose README names its reading (GL5528) and the kept PDF; the pilot copied the same PDF into datasheet/.
  put(kb, "libraries/parts/GL55-GL56/README.md", cellReadme("parts-gl55-gl56", "GL55-GL56", "datasheet: common/datasheets/GL5528/C125627.pdf\ndatasheetFile:\n  path: common/datasheets/GL5528/C125627.pdf\n  sha256: abc\n  reading: GL5528\n"));
  put(kb, "libraries/parts/GL55-GL56/views/symbol/symbol.json", SYMBOL);
  put(kb, "libraries/parts/GL55-GL56/datasheet/C125627.pdf", PDF_LDR);
  put(kb, "common/datasheets/GL5528/GL5528.datasheet.json", reading("GL5528", "common/datasheets/GL5528/C125627.pdf"));
  put(kb, "common/datasheets/GL5528/C125627.pdf", PDF_LDR);
  put(kb, "common/datasheets/GL5528/.gitignore", "*.pdf\n");
  // A part found by its name; the pilot's copy has another file name (a space) but the same bytes.
  put(kb, "libraries/parts/ZHO-0420S-05A4.5/README.md", cellReadme("parts-zho-0420s-05a4.5", "ZHO-0420S-05A4.5", "datasheet: libraries/parts/ZHO-0420S-05A4.5/datasheet/ZHO-0420S-05A4.5 SPECIFICATION.pdf\n"));
  put(kb, "libraries/parts/ZHO-0420S-05A4.5/views/symbol/symbol.json", SYMBOL);
  put(kb, "libraries/parts/ZHO-0420S-05A4.5/datasheet/ZHO-0420S-05A4.5 SPECIFICATION.pdf", PDF_SOL);
  put(kb, "common/datasheets/ZHO-0420S-05A4.5/ZHO-0420S-05A4.5.datasheet.json", reading("ZHO-0420S-05A4.5", "common/datasheets/ZHO-0420S-05A4.5/ZHO-0420S-05A4.5_SPECIFICATION.pdf"));
  put(kb, "common/datasheets/ZHO-0420S-05A4.5/ZHO-0420S-05A4.5_SPECIFICATION.pdf", PDF_SOL);
  // Only the pilot's copy, no reading.
  put(kb, "libraries/parts/TPS-24-360W/README.md", cellReadme("parts-tps-24-360w", "TPS-24-360W"));
  put(kb, "libraries/parts/TPS-24-360W/views/symbol/symbol.json", SYMBOL);
  put(kb, "libraries/parts/TPS-24-360W/datasheet/TPS-24-360W_Solar_Panels_Spec_Sheet.pdf", PDF_PANEL);
  // A reading of a part no cell has: stays.
  put(kb, "common/datasheets/ZL3301/ZL3301.datasheet.json", reading("ZL3301", "common/datasheets/ZL3301/ZL3301.pdf"));
  put(kb, "common/datasheets/ZL3301/ZL3301.pdf", "%PDF-1.4 zl\n");
  put(kb, "common/datasheets/ZL3301/.gitignore", "*.pdf\n");
  // Knowledge and a placed part's field that name an old path follow it.
  put(kb, "projects/p/c/README.md", "---\nid: c\nkind: cell\nschemaVersion: 1\n---\n# c\nSee common/datasheets/GL5528/C125627.pdf p. 2\n");
  put(kb, "projects/p/c/views/schematic/schematic.jsonl", '{"Datasheet":"common/datasheets/ZHO-0420S-05A4.5/ZHO-0420S-05A4.5_SPECIFICATION.pdf"}\n');
  return kb;
}

function tree(kb: string, rel = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const n of readdirSync(join(kb, rel))) {
    const r = rel ? `${rel}/${n}` : n;
    if (r.startsWith("_kb/local/migrations") || r === "_kb/kb.json") continue;
    if (statSync(join(kb, r)).isDirectory()) Object.assign(out, tree(kb, r));
    else out[r] = read(kb, r);
  }
  return out;
}

describe("kbSchemaVersion 11: the datasheet view (Q0023)", () => {
  it("moves common/datasheets and the pilot's datasheet/ folders into views/datasheet, PDFs kept in git", () => {
    const kb = oldKb();
    const r = migrateKbV11(kb, { now: "2026-12-12T00:00:00.000Z" });
    expect(r.already).toBe(false);
    expect(r.to).toBe(11);
    const cfg = JSON.parse(read(kb, "_kb/kb.json"));
    expect(cfg.kbSchemaVersion).toBe(11);
    expect(cfg.kbV11Steps).toEqual(["datasheet-view"]);
    // GL5528's reading belongs to GL55-GL56 (its README names it); its kept path follows; the pilot's copy is the same PDF.
    const v = "libraries/parts/GL55-GL56/views/datasheet";
    expect(JSON.parse(read(kb, `${v}/datasheet.json`)).source.kept).toBe(`${v}/C125627.pdf`);
    expect(read(kb, `${v}/C125627.pdf`)).toBe(PDF_LDR);
    expect(existsSync(join(kb, "libraries/parts/GL55-GL56/datasheet"))).toBe(false);
    expect(read(kb, `${V11_BACKUP}/libraries/parts/GL55-GL56/datasheet/C125627.pdf`)).toBe(PDF_LDR);
    expect(read(kb, "libraries/parts/GL55-GL56/README.md")).toContain(`path: ${v}/C125627.pdf`);
    expect(read(kb, "libraries/parts/GL55-GL56/README.md")).not.toContain("common/datasheets");
    // No .gitignore anywhere in a view: the PDFs are kept in git.
    expect(existsSync(join(kb, `${v}/.gitignore`))).toBe(false);
    expect(read(kb, `${V11_BACKUP}/common/datasheets/GL5528/.gitignore`)).toBe("*.pdf\n");
    // ZHO: found by its name; the pilot's differently named copy points at the kept one.
    const z = "libraries/parts/ZHO-0420S-05A4.5/views/datasheet";
    expect(readdirSync(join(kb, z)).sort()).toEqual(["ZHO-0420S-05A4.5_SPECIFICATION.pdf", "datasheet.json"]);
    expect(read(kb, "libraries/parts/ZHO-0420S-05A4.5/README.md")).toContain(`datasheet: ${z}/ZHO-0420S-05A4.5_SPECIFICATION.pdf`);
    expect(read(kb, "projects/p/c/views/schematic/schematic.jsonl")).toContain(`${z}/ZHO-0420S-05A4.5_SPECIFICATION.pdf`);
    // TPS: the pilot's copy alone moves in.
    expect(read(kb, "libraries/parts/TPS-24-360W/views/datasheet/TPS-24-360W_Solar_Panels_Spec_Sheet.pdf")).toBe(PDF_PANEL);
    // A reading no cell has stays, reported; only its .gitignore goes.
    expect(existsSync(join(kb, "common/datasheets/ZL3301/ZL3301.datasheet.json"))).toBe(true);
    expect(existsSync(join(kb, "common/datasheets/ZL3301/.gitignore"))).toBe(false);
    expect(r.notes.some((n) => n.includes("ZL3301") && n.includes("no cell"))).toBe(true);
    expect(existsSync(join(kb, "common/datasheets/GL5528"))).toBe(false);
    // Knowledge follows.
    expect(read(kb, "projects/p/c/README.md")).toContain(`See ${v}/C125627.pdf p. 2`);
    // Readings are found in both places; the library still loads and never reads the datasheet view.
    expect(readingFiles(kb).sort()).toEqual(["common/datasheets/ZL3301/ZL3301.datasheet.json", `${v}/datasheet.json`, `${z}/datasheet.json`].sort());
    const files = readLibraryFolderFiles(join(kb, "libraries/parts"));
    expect(Object.keys(files).some((f) => f.includes("views/datasheet"))).toBe(false);
    expect(loadLibrary(files).cells["GL55-GL56"]!.datasheetFile?.path).toBe(`${v}/C125627.pdf`);
  });

  it("trial fix: every file whose paths are rewritten has its backup first, as it was (GL55-GL56's README, a cell's README, a schematic)", () => {
    const kb = oldKb();
    const before = tree(kb);
    const r = migrateKbV11(kb, { now: "2026-12-12T00:00:00.000Z" });
    const rewritten = r.rewritten.filter((f) => !f.startsWith(V11_BACKUP) && before[f] !== undefined);
    expect(rewritten).toEqual(expect.arrayContaining(["libraries/parts/GL55-GL56/README.md", "libraries/parts/ZHO-0420S-05A4.5/README.md", "projects/p/c/README.md", "projects/p/c/views/schematic/schematic.jsonl"]));
    for (const f of rewritten) expect(read(kb, `${V11_BACKUP}/${f}`)).toBe(before[f]);
    expect(read(kb, `${V11_BACKUP}/libraries/parts/GL55-GL56/README.md`)).toContain("datasheet: common/datasheets/GL5528/C125627.pdf");
  });

  it("a cell saved by the library never removes its datasheet view", () => {
    const kb = oldKb();
    migrateKbV11(kb, { now: "2026-12-12T00:00:00.000Z" });
    const lib = join(kb, "libraries/parts");
    const files = readLibraryFolderFiles(lib);
    writeLibraryCells(lib, files, ["GL55-GL56"]);
    expect(existsSync(join(lib, "GL55-GL56/views/datasheet/datasheet.json"))).toBe(true);
    expect(existsSync(join(lib, "GL55-GL56/views/datasheet/C125627.pdf"))).toBe(true);
  });

  it("a second run changes nothing", () => {
    const kb = oldKb();
    migrateKbV11(kb, { now: "2026-12-12T00:00:00.000Z" });
    const before = tree(kb);
    const r = migrateKbV11(kb, { now: "2026-12-12T00:00:01.000Z" });
    expect(r.already).toBe(true);
    expect(tree(kb)).toEqual(before);
  });

  it("a crash halfway and a second start end in the same place", () => {
    const a = oldKb();
    migrateKbV11(a, { now: "2026-12-12T00:00:00.000Z" });
    for (const n of [0, 3, 7]) {
      const b = oldKb();
      expect(() => migrateKbV11(b, { now: "2026-12-12T00:00:00.000Z", _crashAfter: n })).toThrow(/cut short/);
      migrateKbV11(b, { now: "2026-12-12T00:00:00.000Z" });
      expect(tree(b)).toEqual(tree(a));
    }
  });

  it("a dry run changes nothing; a v9 base waits for v10", () => {
    const kb = oldKb();
    const before = tree(kb);
    expect(migrateKbV11(kb, { dryRun: true }).already).toBe(false);
    expect(tree(kb)).toEqual(before);
    const old = mkdtempSync(join(tmpdir(), "kb-v11-"));
    put(old, "_kb/kb.json", JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 9 }));
    expect(migrateKbV11(old).already).toBe(true);
  });

  it("a symbolic link is never read or moved through", () => {
    const kb = oldKb();
    const outside = mkdtempSync(join(tmpdir(), "kb-v11-out-"));
    put(outside, "secret.pdf", "%PDF secret\n");
    symlinkSync(outside, join(kb, "libraries/parts/TPS-24-360W/datasheet/linked"));
    symlinkSync(join(outside, "secret.pdf"), join(kb, "common/datasheets/GL5528/linked.pdf"));
    migrateKbV11(kb, { now: "2026-12-12T00:00:00.000Z" });
    expect(existsSync(join(kb, "libraries/parts/GL55-GL56/views/datasheet/linked.pdf"))).toBe(false);
    expect(existsSync(join(kb, "libraries/parts/TPS-24-360W/views/datasheet/linked"))).toBe(false);
    expect(read(outside, "secret.pdf")).toBe("%PDF secret\n");
  });
});

describe("a reading moves into its cell when one has the part (adoptReading)", () => {
  it("moves the reading and the PDF, drops the .gitignore, and the cell's README follows", () => {
    const kb = mkdtempSync(join(tmpdir(), "kb-v11-adopt-"));
    put(kb, "libraries/parts/README.md", LIB_README);
    put(kb, "libraries/parts/ZRC_L/README.md", cellReadme("parts-zrc_l", "ZRC_L", "datasheetFile:\n  path: common/datasheets/ZRC_L/ZRC_L.pdf\n  sha256: abc\n  reading: ZRC_L\n"));
    put(kb, "common/datasheets/ZRC_L/ZRC_L.datasheet.json", reading("ZRC_L", "common/datasheets/ZRC_L/ZRC_L.pdf"));
    put(kb, "common/datasheets/ZRC_L/ZRC_L.pdf", "%PDF zrc\n");
    put(kb, "common/datasheets/ZRC_L/.gitignore", "*.pdf\n");
    expect(datasheetCellFor(kb, { mpn: "ZRC_L", slug: "ZRC_L" })?.dir).toBe("libraries/parts/ZRC_L");
    const r = adoptReading(kb, "ZRC_L", "libraries/parts/ZRC_L");
    expect(r.moved).toHaveLength(2);
    expect(JSON.parse(read(kb, "libraries/parts/ZRC_L/views/datasheet/datasheet.json")).source.kept).toBe("libraries/parts/ZRC_L/views/datasheet/ZRC_L.pdf");
    expect(read(kb, "libraries/parts/ZRC_L/README.md")).toContain("path: libraries/parts/ZRC_L/views/datasheet/ZRC_L.pdf");
    expect(existsSync(join(kb, "common"))).toBe(false);
    // Twice: nothing more.
    expect(adoptReading(kb, "ZRC_L", "libraries/parts/ZRC_L").moved).toHaveLength(0);
  });
});

describe("adoptReading never reaches out (M review fix 3)", () => {
  it("refuses a slug of \"..\" or a path, and a cell whose views/ or views/datasheet/ is a symbolic link", () => {
    const kb = mkdtempSync(join(tmpdir(), "kb-v11-adopt-bad-"));
    put(kb, "libraries/parts/README.md", LIB_README);
    put(kb, "libraries/parts/X/README.md", cellReadme("parts-x", "X"));
    put(kb, "common/notes.txt", "mine\n");
    put(kb, "common/datasheets/X/X.datasheet.json", reading("X", "common/datasheets/X/X.pdf"));
    put(kb, "common/datasheets/X/X.pdf", "%PDF x\n");
    for (const slug of ["..", ".", "../datasheets", "a/b", ""]) expect(adoptReading(kb, slug, "libraries/parts/X").moved).toEqual([]);
    expect(read(kb, "common/notes.txt")).toBe("mine\n");
    // views/ a link out of the knowledge base: nothing moves, nothing is made out there.
    const away = mkdtempSync(join(tmpdir(), "kb-v11-away-"));
    symlinkSync(away, join(kb, "libraries/parts/X/views"));
    expect(adoptReading(kb, "X", "libraries/parts/X")).toMatchObject({ moved: [], note: expect.stringMatching(/symbolic link/) });
    expect(readdirSync(away)).toEqual([]);
    rmSync(join(kb, "libraries/parts/X/views"));
    mkdirSync(join(kb, "libraries/parts/X/views"));
    symlinkSync(away, join(kb, "libraries/parts/X/views/datasheet"));
    expect(adoptReading(kb, "X", "libraries/parts/X").moved).toEqual([]);
    expect(readdirSync(away)).toEqual([]);
    expect(read(kb, "common/datasheets/X/X.pdf")).toBe("%PDF x\n");
  });

  it("never overwrites a file the view has: the slug in front, then a number", () => {
    const kb = mkdtempSync(join(tmpdir(), "kb-v11-adopt-name-"));
    put(kb, "libraries/parts/README.md", LIB_README);
    put(kb, "libraries/parts/X/README.md", cellReadme("parts-x", "X"));
    put(kb, "libraries/parts/X/views/datasheet/a.pdf", "mine\n");
    put(kb, "libraries/parts/X/views/datasheet/X-a.pdf", "mine too\n");
    put(kb, "common/datasheets/X/X.datasheet.json", reading("X", "common/datasheets/X/a.pdf"));
    put(kb, "common/datasheets/X/a.pdf", "%PDF x\n");
    adoptReading(kb, "X", "libraries/parts/X");
    expect(read(kb, "libraries/parts/X/views/datasheet/a.pdf")).toBe("mine\n");
    expect(read(kb, "libraries/parts/X/views/datasheet/X-a.pdf")).toBe("mine too\n");
    expect(read(kb, "libraries/parts/X/views/datasheet/X-2-a.pdf")).toBe("%PDF x\n");
    expect(JSON.parse(read(kb, "libraries/parts/X/views/datasheet/datasheet.json")).source.kept).toBe("libraries/parts/X/views/datasheet/X-2-a.pdf");
  });
});

describe("kb check: testbenches (Q0045, replaces Q0023's -tb- name warning)", () => {
  it("errors: a cell in testbenches/ without metadata, a bench in a library of parts, a library bench testing a project cell; no name warnings", async () => {
    const { testbenchFindings } = await import("./cell-index.ts");
    const kb = mkdtempSync(join(tmpdir(), "kb-v11-tb-"));
    put(kb, "_kb/kb.json", JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 21 }));
    put(kb, "libraries/parts/README.md", LIB_README);
    put(kb, "libraries/parts/GL55-GL56/README.md", cellReadme("parts-gl55-gl56", "GL55-GL56"));
    put(kb, "libraries/parts/GL55-GL56-tb-r-vs-lux/README.md", "---\nid: parts-gl55-gl56-tb-r-vs-lux\nkind: cell\nschemaVersion: 3\ntestbench_for: parts-gl55-gl56\n---\n# r vs lux\n");
    put(kb, "libraries/parts/GL55-GL56-tb-dark/README.md", "---\nid: parts-gl55-gl56-tb-dark\nkind: cell\nschemaVersion: 3\n---\n# dark\n");
    put(kb, "libraries/testbenches/bare/README.md", "---\nid: bare\nkind: cell\nschemaVersion: 3\n---\n# bare\n");
    put(kb, "libraries/testbenches/ldr-dark/README.md", "---\nid: ldr-dark\nkind: cell\nschemaVersion: 3\ntests: [parts-gl55-gl56]\n---\n# dark\n");
    put(kb, "libraries/testbenches/amp-gain/README.md", "---\nid: amp-gain\nkind: cell\nschemaVersion: 3\ntests: [amp]\n---\n# gain\n");
    put(kb, "projects/p/amp/README.md", "---\nid: amp\nkind: cell\nschemaVersion: 3\n---\n# amp\n");
    put(kb, "projects/p/lux-bench/README.md", "---\nid: lux-bench\nkind: cell\nschemaVersion: 3\ntests: [amp, parts-gl55-gl56]\n---\n# lux bench\n");
    const f = testbenchFindings(kb);
    const errors = f.filter((x) => x.severity === "error").map((x) => `${x.code} ${x.path}`).sort();
    expect(errors).toEqual(["testbench-metadata libraries/testbenches/bare", "testbench-outside libraries/parts/GL55-GL56-tb-r-vs-lux", "testbench-tests libraries/testbenches/amp-gain"]);
    // The two READMEs: warned until written, then quiet.
    expect(f.filter((x) => x.code === "testbenches-readme").length).toBe(2);
    const { writeTestbenchesReadmes } = await import("./cell-index.ts");
    expect(writeTestbenchesReadmes(kb).sort()).toEqual(["libraries/README.md", "libraries/testbenches/README.md"]);
    expect(testbenchFindings(kb).filter((x) => x.code === "testbenches-readme")).toEqual([]);
    expect(writeTestbenchesReadmes(kb)).toEqual([]);
  });
});
