/**
 * Library format v2 (D0347 steps 1–2, D0368, D0369): typed domains, the `package` choice parameter and
 * footprint view, revisions and pinning, the v1 → v2 migration of library folders and of designs (v22),
 * and the generator interface with its cache.
 */
import { describe, expect, it } from "vitest";
import { checkDomain, evalConstraint } from "./cell-domain.ts";
import { builtinGenerator, cacheKey, hash64, type ExternalGenerator, GeneratorUnavailable, MemoryGeneratorCache, registerGenerator, runGenerator } from "./generators.ts";
import { CONNECTOR_GENERATOR, genericLibrary, generatedVariant } from "./generic-library.ts";
import {
  cellDefaultPackage, cellPackages, domainSummary, LIBRARY_SCHEMA_VERSION, LibraryCell, loadLibrary, migrateLibraryFiles, PACKAGE_PARAM, placeCell, reviseCell, saveLibrary, upgradeCellJson,
} from "./library.ts";
import { NPORT_GENERATOR, parsePorts, nportCell, nportFromParameters, nportGenerated } from "./nport.ts";
import { loadProject, saveProjectV24 } from "./storage.ts";
import { SCHEMA_VERSION } from "./model.ts";
import { IPC_FOOTPRINT_GENERATOR, generateLandPattern } from "./land-pattern.ts";

const prov = { origin: "human", createdBy: { kind: "human", id: "Ben" }, createdAt: "2026-11-26T00:00:00.000Z", verification: { level: "unverified", stale: false, history: [] } };
const R = genericLibrary().cells["R"]!;

/** A library folder as Zhinü wrote it in format v1 (batch 6–15). */
function v1Folder(): Record<string, string> {
  const cell = {
    name: "RC0603FR-07330RL", kind: "resistor", description: "330 Ω 1% 0603", keywords: ["yageo"], symbol: { ...R.symbol, libId: "Mine:RC0603FR-07330RL" },
    parameters: { value: { default: "330", fixed: true, field: "Value" }, tolerance: { default: "1%", choices: ["1%", "5%"] } },
    packages: { "0603": { footprint: "Resistor_SMD:R_0603_1608Metric" }, "0805": { footprint: "Resistor_SMD:R_0805_2012Metric", pinMap: { "1": "2", "2": "1" } } },
    defaultPackage: "0603",
    sourcing: { manufacturer: "Yageo", mpn: "RC0603FR-07330RL", alternates: [], distributors: {} },
    provenance: prov,
  };
  return {
    "library.json": JSON.stringify({ format: "zhinu-library", schemaVersion: 1, name: "mine", title: "Mine", description: "" }),
    "cells/RC0603FR-07330RL.json": JSON.stringify(cell),
  };
}

describe("library format v2 (D0368)", () => {
  it("migrates a v1 folder: packages → the package choice parameter and the stored footprint view, typed parameters, revision 1", () => {
    const lib = loadLibrary(v1Folder());
    const c = lib.cells["RC0603FR-07330RL"]!;
    expect(c.parameters[PACKAGE_PARAM]).toMatchObject({ type: "choice", choices: ["0603", "0805"], default: "0603" });
    expect(cellPackages(c)["0805"]).toEqual({ footprint: "Resistor_SMD:R_0805_2012Metric", pinMap: { "1": "2", "2": "1" } });
    expect(cellDefaultPackage(c)).toBe("0603");
    expect(c.parameters["tolerance"]!.type).toBe("choice");
    expect(c.parameters["value"]!.type).toBe("free");
    expect(c).toMatchObject({ revision: 1, role: "family", implements: [], constraints: [] });
    expect("packages" in c || "defaultPackage" in c).toBe(false);
  });

  it("writes v2 and migrating again changes nothing (same bytes)", () => {
    const once = saveLibrary(loadLibrary(v1Folder()));
    expect(once["README.md"]).toMatch(new RegExp(`schemaVersion: ${LIBRARY_SCHEMA_VERSION}\\n`));
    const twice = saveLibrary(loadLibrary(once));
    expect(twice).toEqual(once);
    expect(migrateLibraryFiles(once)).toMatchObject({ from: LIBRARY_SCHEMA_VERSION, to: LIBRARY_SCHEMA_VERSION, files: once });
    const c = JSON.parse(JSON.stringify(loadLibrary(once).cells["RC0603FR-07330RL"]));
    expect(upgradeCellJson(c)).toEqual(c);
  });

  it("a migrated cell places exactly as before: same footprint, pins renumbered by the package's pin map, same fields", () => {
    const c = loadLibrary(v1Folder()).cells["RC0603FR-07330RL"]!;
    const a = placeCell({ name: "mine" }, c);
    expect(a.fields["Footprint"]).toBe("Resistor_SMD:R_0603_1608Metric");
    expect(a.binding).toEqual({ library: "mine", cell: "RC0603FR-07330RL", package: "0603", parameters: { value: "330", tolerance: "1%" }, revision: 1, gave: expect.objectContaining({ Footprint: a.fields["Footprint"] }) });
    const b = placeCell({ name: "mine" }, c, { package: "0805" });
    expect(b.fields["Footprint"]).toBe("Resistor_SMD:R_0805_2012Metric");
    expect(b.symbol.libId).toBe("Mine:RC0603FR-07330RL_0805");
    expect(b.symbol.pins.map((p) => p.number).sort()).toEqual(["1", "2"]);
    // The package can also be given as the parameter it now is.
    expect(placeCell({ name: "mine" }, c, { parameters: { package: "0805" } }).binding.package).toBe("0805");
    expect(() => placeCell({ name: "mine" }, c, { package: "1206" })).toThrow(/no package 1206/);
  });

  it("the generic library's cells are specs at revision 1; their packages are a choice parameter", () => {
    expect(R).toMatchObject({ role: "spec", revision: 1 });
    expect(R.parameters["package"]!.choices).toContain("0603");
    expect(placeCell(genericLibrary(), R, { package: "0805", parameters: { value: "4k7" } }).fields).toMatchObject({ Value: "4k7", Footprint: "Resistor_SMD:R_0805_2012Metric" });
  });
});

describe("typed domains (D0347 point 3)", () => {
  const family = LibraryCell.parse({
    name: "RC_L", kind: "resistor", symbol: R.symbol, provenance: prov, source: { kind: "datasheet", ref: "Yageo RC_L" },
    parameters: {
      value: { type: "range", min: "1", max: "10M", unit: "Ω", default: "10k", field: "Value" },
      size: { type: "table" }, power: { type: "table" },
      package: { type: "choice", choices: ["0402", "0603"], default: "0603" },
    },
    table: { columns: ["size", "power"], rows: [{ values: { size: "0402", power: "0.0625" } }, { values: { size: "0603", power: "0.1" }, identity: { mpn: "RC0603" } }] },
    constraints: [{ expr: "size == 603 or package == 402", message: "the size must match the package" }, { expr: "value >= 1 and value <= 10M" }],
    views: { footprint: { byPackage: { "0402": { footprint: "Resistor_SMD:R_0402_1005Metric" }, "0603": { footprint: "Resistor_SMD:R_0603_1608Metric" } } } },
  });

  it("checks ranges, table values and rows, and constraints", () => {
    expect(checkDomain(family, { value: "4k7", size: "0603", power: "0.1", package: "0603" })).toMatchObject({ ok: true, row: 1 });
    expect(checkDomain(family, { value: "20M" }).problems[0]).toMatch(/at most 10M/);
    expect(checkDomain(family, { value: "x" }).problems[0]).toMatch(/must be a value/);
    expect(checkDomain(family, { size: "1206" }).problems[0]).toMatch(/isn't in the table/);
    expect(checkDomain(family, { size: "0603", power: "0.0625" }).problems[0]).toMatch(/no table row/);
    expect(checkDomain(family, { size: "0402", package: "0603", value: "1k" }).problems).toContain("the size must match the package");
  });

  it("placing checks the domain", () => {
    expect(() => placeCell({ name: "y" }, family, { parameters: { value: "47M" } })).toThrow(/at most 10M/);
    expect(placeCell({ name: "y" }, family, { parameters: { value: "47k", size: "0603", power: "0.1" } }).fields["Value"]).toBe("47k");
  });

  it("a placed part carries its own row's LCSC number, part number and maker; a row without a number has none, not the cell's", () => {
    const c = LibraryCell.parse({
      ...family, sourcing: { manufacturer: "The maker", lcsc: "C1" },
      table: { columns: ["size", "power"], rows: [{ values: { size: "0402", power: "0.0625" }, identity: { lcsc: "C25077", mpn: "RC0402", manufacturer: "Another" } }, { values: { size: "0603", power: "0.1" }, identity: { mpn: "RC0603" } }] },
    });
    const at = (size: string, power: string, pkg: string) => placeCell({ name: "y" }, c, { package: pkg, parameters: { size, power } }).fields;
    expect(at("0402", "0.0625", "0402")).toMatchObject({ LCSC: "C25077", MPN: "RC0402", Manufacturer: "Another" });
    expect(at("0603", "0.1", "0603")).toMatchObject({ MPN: "RC0603", Manufacturer: "The maker" });
    expect(at("0603", "0.1", "0603")["LCSC"]).toBeUndefined();
    // JLC's class likewise: the row's, and the cell's only when no row says one. An unknown word is none.
    const jlc = (a?: string, b?: string) => LibraryCell.parse({ ...c, sourcing: { ...c.sourcing, jlc: "basic" }, table: { columns: ["size", "power"], rows: c.table!.rows.map((r, i) => ({ ...r, identity: { ...r.identity, ...([a, b][i] ? { jlc: [a, b][i] } : {}) } })) } });
    const cls = (x: LibraryCell) => [["0402", "0.0625"], ["0603", "0.1"]].map(([size, power]) => placeCell({ name: "y" }, x, { package: size!, parameters: { size: size!, power: power! } }).fields["JLC Class"]);
    expect(cls(jlc("preferred"))).toEqual(["preferred", undefined]);
    expect(cls(jlc())).toEqual(["basic", "basic"]);
    // Kept in the library's own table.
    const files = saveLibrary({ name: "y", title: "", description: "", cells: { [c.name]: jlc("preferred") } });
    expect(Object.entries(files).find(([f]) => f.endsWith("ordering.csv"))![1]).toContain("identity.jlc");
    expect(loadLibrary(files).cells[c.name]!.table!.rows[0]!.identity).toMatchObject({ lcsc: "C25077", jlc: "preferred" });
    expect(cls(jlc("Basic?"))).toEqual(["basic", "basic"]);
    // No numbers by row: the cell's own, as before.
    expect(placeCell({ name: "y" }, { ...family, sourcing: c.sourcing }).fields["LCSC"]).toBe("C1");
  });

  it("reads constraint expressions: values with SI suffixes, arithmetic, and says when it can't", () => {
    expect(evalConstraint("W / nf >= 0.22u", { W: "1u", nf: "4" }).ok).toBe(true);
    expect(evalConstraint("W / nf >= 0.22u", { W: "0.5u", nf: "4" }).ok).toBe(false);
    expect(evalConstraint("L <= 3 * W && !(L < 0)", { L: "10", W: "4" }).ok).toBe(true);
    expect(evalConstraint("W > 1", {}).ok).toBeUndefined();
    expect(evalConstraint("W >", { W: "1" }).ok).toBeUndefined();
  });

  it("summarises the domain for the library view", () => {
    const d = domainSummary(family);
    expect(d.parameters.find((p) => p.name === "value")).toMatchObject({ type: "range", min: "1", max: "10M", unit: "Ω" });
    expect(d).toMatchObject({ rows: 2, columns: ["size", "power"] });
    expect(domainSummary(genericLibrary().cells["NPort"]!).generated).toEqual({ symbol: "zhinu.nport v1" });
  });
});

describe("revisions (D0347 points 5–6)", () => {
  it("a changed function is the next revision with who and why; the same content keeps its revision", () => {
    const c0 = loadLibrary(v1Folder()).cells["RC0603FR-07330RL"]!;
    const same = reviseCell(c0, { ...c0, provenance: { ...c0.provenance, why: "re-saved" } }, "Ben");
    expect(same.revision).toBe(1);
    const c1 = reviseCell(c0, { ...c0, description: "330 Ω 1% 0603, thick film" }, "Ben", "longer description", "2026-11-28T03:00:00.000Z");
    expect(c1.revision).toBe(2);
    expect(c1.revisions).toEqual([{ revision: 2, at: "2026-11-28T03:00:00.000Z", by: "Ben", note: "longer description" }]);
    expect(placeCell({ name: "mine" }, c1).binding.revision).toBe(2);
  });
});

describe("designs: format v22 (D0368)", () => {
  it("a v21 design's bindings pin revision 1; saving writes v22 and saving again is the same", () => {
    const { project: p } = loadProject({
      "project.json": JSON.stringify({ format: "zhinu", schemaVersion: 21, name: "t", rootFile: "t.kicad_sch", sheets: { "t.kicad_sch": "sheets/t.json" }, warnings: [] }),
      "sheets/t.json": JSON.stringify({ file: "t.kicad_sch", uuid: "u", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } }),
      "libraries.json": JSON.stringify({ stack: [{ library: "generic", policy: "prefer" }], bindings: { a: { library: "generic", cell: "R", package: "0603", parameters: { value: "1k" } } } }),
    });
    expect(p.schemaVersion).toBe(SCHEMA_VERSION);
    expect(p.libraries!.bindings["a"]).toMatchObject({ cell: "R", package: "0603", revision: 1 });
    const files = saveProjectV24(p);
    expect(JSON.parse(files["project.json"]!).schemaVersion).toBe(SCHEMA_VERSION);
    expect(saveProjectV24(loadProject(files).project)).toEqual(files);
  });
});

describe("generators (D0369)", () => {
  it("runs once per input set, then serves the cache; the provenance names the generator, version and inputs", () => {
    const cache = new MemoryGeneratorCache();
    let runs = 0;
    const g = registerGenerator({ id: "test.double", version: 1, kind: "builtin", view: "symbol", title: "double", description: "", run: (x: { n: number }) => (runs++, { n: x.n * 2 }) });
    const a = runGenerator(g, { n: 2 }, { cache, now: () => "T" });
    const b = runGenerator(g, { n: 2 }, { cache, now: () => "U" });
    expect(a.output).toEqual({ n: 4 });
    expect(b.output).toEqual({ n: 4 });
    expect(runs).toBe(1);
    expect(a.provenance).toMatchObject({ generator: "test.double", version: 1, kind: "builtin", cached: false, at: "T" });
    expect(b.provenance).toMatchObject({ cached: true, at: "T", inputs: a.provenance.inputs });
    // Key order doesn't matter; another version is another key.
    expect(cacheKey(g, { a: 1, b: 2 })).toBe(cacheKey(g, { b: 2, a: 1 }));
    expect(cacheKey({ id: "test.double", version: 2 }, { n: 2 })).not.toBe(cacheKey(g, { n: 2 }));
    // The cache hands out copies.
    (b.output as { n: number }).n = 99;
    expect(runGenerator(g, { n: 2 }, { cache }).output).toEqual({ n: 4 });
  });

  it("refuses external generators without trust, and without a job runner (interface only, D0347 step 8)", () => {
    const pcell: ExternalGenerator = { id: "gf180.nfet", version: 1, kind: "external", view: "layout", title: "nfet_03v3", description: "", library: "gf180mcu", runtime: "klayout-python", entry: "pcells/nfet.py", hash: "abc" };
    expect(() => runGenerator(pcell, { W: "1u" })).toThrow(GeneratorUnavailable);
    expect(() => runGenerator(pcell, { W: "1u" }, { trust: [{ library: "gf180mcu", by: "Ben", at: "T" }] })).toThrow(/can't run yet/);
    const out = runGenerator(pcell, { W: "1u" }, { trust: [{ library: "gf180mcu", by: "Ben", at: "T" }], runExternal: () => ({ ok: 1 }), cache: new MemoryGeneratorCache() });
    expect(out.provenance).toMatchObject({ kind: "external", codeHash: "abc" });
  });

  it("the n-port and the connector are built-in generators of the symbol view, giving the same cells as before", () => {
    expect(builtinGenerator("zhinu.nport")).toBe(NPORT_GENERATOR);
    expect(builtinGenerator("zhinu.connector-1xn")).toBe(CONNECTOR_GENERATOR);
    const ports = "left: IN, EN:input; right: OUT:output; bottom: GND";
    const direct = nportCell(parsePorts(ports), { name: "LDO" });
    const gen = nportGenerated({ ports, value: "LDO" });
    expect(gen.output).toEqual(JSON.parse(JSON.stringify(direct)));
    expect(gen.provenance).toMatchObject({ generator: "zhinu.nport", version: 1 });
    expect(nportFromParameters({ ports, value: "LDO" }).symbol).toEqual(gen.output.symbol);
    expect(generatedVariant(genericLibrary().cells["Conn_1x"]!, 6)!.output.symbol.pins).toHaveLength(6);
  });

  it("the IPC-7351B footprint comes through the generator unchanged", () => {
    const input = { package: "SOT-23-5", mpn: "ZL3301", dims: [
      { symbol: "A", min: 0.9, max: 1.45 }, { symbol: "b", min: 0.3, max: 0.5 }, { symbol: "D", min: 2.8, nom: 2.9, max: 3.0 },
      { symbol: "E", min: 2.6, nom: 2.8, max: 3.0 }, { symbol: "E1", min: 1.5, nom: 1.6, max: 1.7 }, { symbol: "e", nom: 0.95 }, { symbol: "L", min: 0.3, nom: 0.45, max: 0.6 },
    ] };
    const g = runGenerator(IPC_FOOTPRINT_GENERATOR, input, { cache: new MemoryGeneratorCache() });
    expect(g.output).toEqual(JSON.parse(JSON.stringify(generateLandPattern(input))));
    expect(g.provenance).toMatchObject({ generator: "zhinu.ipc7351b", version: 1 });
  });

  it("pins each built-in generator's output at its version: a change here must raise the version (D0369)", () => {
    // If one of these fails, the generator's output changed: raise its version (so cached outputs aren't reused), then update the hash.
    const sot = { package: "SOT-23-5", mpn: "ZL3301", dims: [
      { symbol: "A", min: 0.9, max: 1.45 }, { symbol: "b", min: 0.3, max: 0.5 }, { symbol: "D", min: 2.8, nom: 2.9, max: 3.0 },
      { symbol: "E", min: 2.6, nom: 2.8, max: 3.0 }, { symbol: "E1", min: 1.5, nom: 1.6, max: 1.7 }, { symbol: "e", nom: 0.95 }, { symbol: "L", min: 0.3, nom: 0.45, max: 0.6 },
    ] };
    const h = (o: unknown) => hash64(JSON.stringify(o));
    expect([IPC_FOOTPRINT_GENERATOR.version, h(generateLandPattern(sot))]).toEqual([1, "b9d97400cba147e2"]);
    expect([NPORT_GENERATOR.version, h(nportCell(parsePorts("left: IN, EN:input; right: OUT:output; bottom: GND"), { name: "LDO" }))]).toEqual([1, "ec832ad92871b186"]);
    expect([CONNECTOR_GENERATOR.version, h(CONNECTOR_GENERATOR.run({ parameters: {}, pins: 6 }))]).toEqual([1, "e68dcc839d4a3181"]);
  });
});
