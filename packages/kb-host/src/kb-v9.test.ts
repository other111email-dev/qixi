import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadLibrary, SimModelDoc } from "@zhinu/core";
import { readLibraryFolderFiles } from "./library-folder.ts";
import { migrateKbV9, V9_BACKUP } from "./kb-v9.ts";

const put = (kb: string, rel: string, text: string) => {
  mkdirSync(dirname(join(kb, rel)), { recursive: true });
  writeFileSync(join(kb, rel), text);
};
const read = (kb: string, rel: string) => readFileSync(join(kb, rel), "utf8");
const LIB_README = "---\nformat: zhinu-library\nschemaVersion: 5\nid: library-parts\nkind: library\nname: parts\ntitle: Parts\n---\n# Parts\n";
const cellReadme = (id: string, name: string, mpn?: string) => `---\nid: ${id}\nkind: cell\nschemaVersion: 3\ntitle: ${name}\nlibrary: parts\nname: ${name}\npartKind: ic\n${mpn ? `sourcing:\n  mpn: ${mpn}\n` : ""}provenance:\n  origin: human\n  createdBy:\n    kind: human\n    id: Ben\n  createdAt: "2026-12-01T00:00:00Z"\n  verification:\n    level: unverified\n    stale: false\n    history: []\n---\n# ${name}\n`;
const SYMBOL = JSON.stringify({ symbol: { libId: "Zhinu_Parts:X", fields: {}, power: "none", unitCount: 1, pins: [], graphics: [], pinNames: { offset: 0.5, hidden: false }, pinNumbersHidden: false } });
const sidecar = (mpn: string, extra: Record<string, unknown> = {}) => JSON.stringify({ id: `sim-model:${mpn}`, kind: "sim-model", title: `Simulation model: ${mpn}`, simModelSchemaVersion: 1, part: { mpn, aliases: [] }, form: "subckt", file: `${mpn}.lib`, name: mpn, ports: ["a", "k"], pins: {}, datasheet: { source: "ds.pdf" }, method: "written from the datasheet", numbers: [], checks: [], default: false, provenance: { origin: "ai", by: "claude-opus-5-5", model: "claude-opus-5-5", provider: "anthropic", date: "2026-12-01T00:00:00Z", verification: { level: "unverified" } }, ...extra }, null, 2);

function oldKb(): string {
  const kb = mkdtempSync(join(tmpdir(), "kb-v9-"));
  put(kb, "_kb/kb.json", JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 8, name: "T", kbV8Steps: ["simulation-view", "enriched-netlist"] }));
  put(kb, "libraries/parts/README.md", LIB_README);
  // A library cell with KiCad Sim.* fields and a .subckt in views/spice/model.json.
  put(kb, "libraries/parts/D1N4148/README.md", cellReadme("parts-d1n4148", "D1N4148", "1N4148"));
  put(kb, "libraries/parts/D1N4148/views/symbol/symbol.json", SYMBOL);
  put(kb, "libraries/parts/D1N4148/views/spice/model.json", JSON.stringify({ fields: { "Sim.Device": "SUBCKT", "Sim.Pins": "1=a 2=k", "Sim.Name": "D1N4148" }, subckt: ".subckt D1N4148 a k\nD1 a k DX\n.model DX D\n.ends\n", note: "vendor" }));
  // D0122's library: one part a library cell has (by its part number), one no cell has, one fitted.
  put(kb, "common/sim-models/1N4148/1N4148.lib", ".subckt 1N4148 a k\nD1 a k DY\n.model DY D(IS=2n)\n.ends\n");
  put(kb, "common/sim-models/1N4148/1N4148.lib.json", sidecar("1N4148"));
  put(kb, "common/sim-models/1N4148/1N4148.lib.old", "old\n");
  put(kb, "common/sim-models/1N4148/fit.lib", ".subckt 1N4148F a k\nD1 a k DZ\n.model DZ D\n.ends\n");
  put(kb, "common/sim-models/1N4148/fit.lib.json", sidecar("1N4148", { id: "sim-model:1N4148-fit", file: "fit.lib", name: "1N4148F", method: "Fitted by claude with Zhinü's fitter (D0136)." }));
  put(kb, "common/sim-models/ZX9/ZX9.lib", ".subckt ZX9 a k\nR1 a k 1k\n.ends\n");
  put(kb, "common/sim-models/ZX9/ZX9.lib.json", sidecar("ZX9"));
  // Knowledge that names an old path follows it.
  put(kb, "projects/p/c/README.md", "---\nid: c\nkind: cell\nschemaVersion: 1\n---\n# c\nModel: common/sim-models/ZX9/ZX9.lib\n");
  put(kb, "projects/p/c/views/schematic/schematic.jsonl", "{}\n");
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

describe("kbSchemaVersion 9: model entries in views/models (Q0020)", () => {
  it("moves library views/spice and common/sim-models into the cells, keeps the old files as backups", () => {
    const kb = oldKb();
    const r = migrateKbV9(kb, { now: "2026-12-11T00:00:00.000Z" });
    expect(r.already).toBe(false);
    expect(r.to).toBe(9);
    const cfg = JSON.parse(read(kb, "_kb/kb.json"));
    expect(cfg.kbSchemaVersion).toBe(9);
    expect(cfg.kbV9Steps).toEqual(["models-view"]);
    // The kicad entry.
    const k = JSON.parse(read(kb, "libraries/parts/D1N4148/views/models/kicad/entry.json"));
    expect(k).toMatchObject({ id: "model:parts-d1n4148:kicad", entry: "kicad", form: "kicad", fields: { "Sim.Pins": "1=a 2=k" }, pins: { 1: "a", 2: "k" }, ports: ["a", "k"], note: "vendor" });
    expect(read(kb, "libraries/parts/D1N4148/views/models/kicad/kicad.lib")).toContain(".subckt D1N4148");
    expect(existsSync(join(kb, "libraries/parts/D1N4148/views/spice"))).toBe(false);
    expect(read(kb, `${V9_BACKUP}/libraries/parts/D1N4148/views/spice/model.json`)).toContain("Sim.Device");
    // 1N4148 belongs to D1N4148 (its part number): two entries, agent and fitted, the model text unchanged.
    const a = SimModelDoc.parse(JSON.parse(read(kb, "libraries/parts/D1N4148/views/models/agent/entry.json")));
    expect(a).toMatchObject({ id: "model:parts-d1n4148:agent", entry: "agent", cell: "parts-d1n4148", simModelSchemaVersion: 2, level: "electrical", language: "spice", source: { kind: "agent", datasheet: "ds.pdf" }, formerIds: ["sim-model:1N4148"] });
    expect(read(kb, "libraries/parts/D1N4148/views/models/agent/1N4148.lib")).toBe(".subckt 1N4148 a k\nD1 a k DY\n.model DY D(IS=2n)\n.ends\n");
    const f = JSON.parse(read(kb, "libraries/parts/D1N4148/views/models/fitted/entry.json"));
    expect(f).toMatchObject({ entry: "fitted", source: { kind: "fitted" }, formerIds: ["sim-model:1N4148-fit"] });
    // ZX9 has no cell: a new cell in the own library holds it, reported.
    expect(r.notes.some((n) => n.includes("ZX9") && n.includes("new cell"))).toBe(true);
    expect(JSON.parse(read(kb, "libraries/parts/ZX9/views/models/agent/entry.json")).cell).toBe("parts-zx9");
    // The library still loads (the new cell is a valid one) and lists its entries.
    const lib = loadLibrary(readLibraryFolderFiles(join(kb, "libraries/parts")));
    expect(Object.keys(lib.cells).sort()).toEqual(["D1N4148", "ZX9"]);
    expect(lib.cells["D1N4148"]!.model?.fields["Sim.Name"]).toBe("D1N4148");
    expect(lib.cells["D1N4148"]!.models?.map((e) => e["entry"])).toEqual(["kicad", "agent", "fitted"]);
    // Nothing deleted: the old folder in the backups, .old file included; common/ gone.
    expect(read(kb, `${V9_BACKUP}/common/sim-models/1N4148/1N4148.lib.old`)).toBe("old\n");
    expect(existsSync(join(kb, "common"))).toBe(false);
    // Knowledge naming the old path follows it.
    expect(read(kb, "projects/p/c/README.md")).toContain("libraries/parts/ZX9/views/models/agent/ZX9.lib");
  });

  it("a sidecar naming a file outside its folder is left alone (moved to the backups, never followed)", () => {
    const kb = oldKb();
    put(kb, "common/sim-models/EVIL/EVIL.lib.json", sidecar("EVIL", { file: "../../../_kb/kb.json" }));
    const r = migrateKbV9(kb, { now: "2026-12-11T00:00:00.000Z" });
    expect(r.notes.some((n) => n.includes("EVIL.lib.json: not a model sidecar"))).toBe(true);
    expect(existsSync(join(kb, "libraries/parts/EVIL"))).toBe(false);
    expect(read(kb, `${V9_BACKUP}/common/sim-models/EVIL/EVIL.lib.json`)).toContain("../../../_kb/kb.json");
  });

    it("a second run changes nothing", () => {
    const kb = oldKb();
    migrateKbV9(kb, { now: "2026-12-11T00:00:00.000Z" });
    const before = tree(kb);
    const r = migrateKbV9(kb, { now: "2026-12-11T00:00:01.000Z" });
    expect(r.already).toBe(true);
    expect(tree(kb)).toEqual(before);
  });

  it("a crash halfway and a second start end in the same place", () => {
    const a = oldKb();
    migrateKbV9(a, { now: "2026-12-11T00:00:00.000Z" });
    for (const n of [0, 3, 7]) {
      const b = oldKb();
      expect(() => migrateKbV9(b, { now: "2026-12-11T00:00:00.000Z", _crashAfter: n })).toThrow(/cut short/);
      migrateKbV9(b, { now: "2026-12-11T00:00:00.000Z" });
      expect(tree(b)).toEqual(tree(a));
    }
  });

  it("a dry run changes nothing; a v7 base waits for v8", () => {
    const kb = oldKb();
    const before = tree(kb);
    const r = migrateKbV9(kb, { dryRun: true });
    expect(r.already).toBe(false);
    expect(tree(kb)).toEqual(before);
    const old = mkdtempSync(join(tmpdir(), "kb-v9-"));
    put(old, "_kb/kb.json", JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 7 }));
    expect(migrateKbV9(old).already).toBe(true);
  });
});

describe("kb-v9 review fixes (batch 32 group M)", () => {
  it("a model file name modelSlug made but isPlainName refuses is migrated under the entry's name (finding 5)", () => {
    const kb = oldKb();
    const long = `${"A".repeat(80)}.lib`; // modelSlug keeps 80 characters, then .lib
    for (const [slug, file] of [["LONG", long], ["DASH", "-X1.lib"], ["DOTS", "A..B.lib"]] as const) {
      put(kb, `common/sim-models/${slug}/${file}`, `.subckt ${slug} a k\nR1 a k 1k\n.ends\n`);
      put(kb, `common/sim-models/${slug}/${file}.json`, sidecar(slug, { file }));
    }
    const r = migrateKbV9(kb, { now: "2026-12-11T00:00:00.000Z" });
    for (const slug of ["LONG", "DASH", "DOTS"]) {
      const e = JSON.parse(read(kb, `libraries/parts/${slug}/views/models/agent/entry.json`));
      expect(e.file).toBe("agent.lib");
      expect(read(kb, `libraries/parts/${slug}/views/models/agent/agent.lib`)).toContain(`.subckt ${slug}`);
    }
    expect(r.notes.some((n) => n.includes("-X1.lib: renamed agent.lib"))).toBe(true);
  });

  it("a symbolic link is never read or moved through (finding 4)", () => {
    const kb = oldKb();
    const elsewhere = mkdtempSync(join(tmpdir(), "kb-v9-else-"));
    writeFileSync(join(elsewhere, "secret.lib"), ".subckt SECRET a k\nR1 a k 1\n.ends\n");
    // A sidecar whose model file is a link out of the knowledge base.
    put(kb, "common/sim-models/LNK/LNK.lib.json", sidecar("LNK"));
    symlinkSync(join(elsewhere, "secret.lib"), join(kb, "common/sim-models/LNK/LNK.lib"));
    const r = migrateKbV9(kb, { now: "2026-12-11T00:00:00.000Z" });
    expect(existsSync(join(kb, "libraries/parts/LNK"))).toBe(false);
    expect(r.notes.some((n) => n.includes("LNK.lib is a symbolic link"))).toBe(true);
    // The link itself went to the backups; what it points to is where it was.
    expect(lstatSync(join(kb, `${V9_BACKUP}/common/sim-models/LNK/LNK.lib`)).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(elsewhere, "secret.lib"), "utf8")).toContain("SECRET");

    // A linked common/sim-models/: nothing read, nothing renamed out of the link target.
    const kb2 = mkdtempSync(join(tmpdir(), "kb-v9-"));
    put(kb2, "_kb/kb.json", JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 8, name: "T", kbV8Steps: ["simulation-view", "enriched-netlist"] }));
    put(kb2, "libraries/parts/README.md", LIB_README);
    put(elsewhere, "sm/ZX9/ZX9.lib", ".subckt ZX9 a k\nR1 a k 1k\n.ends\n");
    put(elsewhere, "sm/ZX9/ZX9.lib.json", sidecar("ZX9"));
    mkdirSync(join(kb2, "common"));
    symlinkSync(join(elsewhere, "sm"), join(kb2, "common/sim-models"));
    const r2 = migrateKbV9(kb2, { now: "2026-12-11T00:00:00.000Z" });
    expect(r2.notes.some((n) => n.includes("common/sim-models is a symbolic link"))).toBe(true);
    expect(read(elsewhere, "sm/ZX9/ZX9.lib.json")).toContain("ZX9");
    expect(existsSync(join(kb2, "libraries/parts/ZX9"))).toBe(false);
  });
});
