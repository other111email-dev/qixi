/** Families from datasheets (library format v3, Zhinü D0386): series, RKM, the MPN template, data per point, v2 → v3. */
import { describe, expect, it } from "vitest";
import { cellData, cellMpn, choiceLabel, E_SERIES, inSeries, rkm } from "./cell-family.ts";
import { checkDomain, evalConstraint } from "./cell-domain.ts";
import { rangeGiven } from "./cell-choices.ts";
import { footprintLandInput } from "./cell-output.ts";
import { generateLandPattern, layoutFor } from "./land-pattern.ts";
import { FEATURE_TREE_GENERATOR, LIBRARY_SCHEMA_VERSION, LibraryCell, loadLibrary, migrateLibraryFiles } from "./library.ts";
import { genericLibrary } from "./generic-library.ts";

describe("preferred numbers (IEC 60063)", () => {
  it("has the series' sizes and structure", () => {
    expect(E_SERIES.E192).toHaveLength(192);
    expect(E_SERIES.E96).toHaveLength(96);
    expect(E_SERIES.E48).toHaveLength(48);
    expect(E_SERIES.E24).toHaveLength(24);
    expect(E_SERIES.E12).toEqual([10, 12, 15, 18, 22, 27, 33, 39, 47, 56, 68, 82]);
    // E96 as makers print it.
    expect(E_SERIES.E96.slice(0, 12)).toEqual([100, 102, 105, 107, 110, 113, 115, 118, 121, 124, 127, 130]);
    expect(E_SERIES.E96.slice(-6)).toEqual([866, 887, 909, 931, 953, 976]);
    for (const s of Object.values(E_SERIES)) expect([...s].sort((a, b) => a - b)).toEqual(s);
  });
  it("reads values in any decade", () => {
    expect(inSeries("4k7", "E24")).toBe(true);
    expect(inSeries("4.75k", "E24")).toBe(false);
    expect(inSeries("4.75k", "E96")).toBe(true);
    expect(inSeries("4.7k", "E96")).toBe(false);
    expect(inSeries("100", "E96")).toBe(true);
    expect(inSeries("1", "E24")).toBe(true);
    expect(inSeries("0.47", "E12")).toBe(true);
    expect(inSeries("0", "E24")).toBe(false);
    expect(inSeries("10M", "E6")).toBe(true);
  });
  it("as a constraint and as a range's series", () => {
    expect(evalConstraint(`tolerance != "5" or value in E24`, { tolerance: "5", value: "4.75k" }).ok).toBe(false);
    expect(evalConstraint(`tolerance != "5" or value in E24`, { tolerance: "1", value: "4.75k" }).ok).toBe(true);
    expect(evalConstraint(`value in E24 or value in E96`, { value: "4.7k" }).ok).toBe(true);
    expect(evalConstraint(`value in E24`, {}).ok).toBeUndefined();
    const cell = { parameters: { value: { type: "range" as const, min: "1", max: "10M", series: "E12" as const } }, constraints: [] };
    expect(checkDomain(cell, { value: "4k7" }).ok).toBe(true);
    expect(checkDomain(cell, { value: "5k1" }).problems).toEqual(["value 5k1 isn't an E12 value"]);
    // A range's bounds don't fall apart because most samples aren't series values.
    const c2 = { parameters: { value: { type: "range" as const, min: "1", max: "100M" }, tolerance: { type: "choice" as const, choices: ["5", "1"] } }, constraints: [{ expr: `value <= 10M and (tolerance != "5" or value in E24)` }] };
    expect(rangeGiven(c2, "value", { tolerance: "5" })).toMatchObject({ min: 1 });
    expect((rangeGiven(c2, "value", { tolerance: "5" }) as { max: number }).max).toBeCloseTo(10e6, -4);
  });
});

describe("RKM code (IEC 60062)", () => {
  it("writes values the way ordering codes do", () => {
    expect([4700, 100e3, 1e6, 10, 4.7, 0.47, 1, 100, 4750, 2.2e6, 1e9].map(rkm)).toEqual(["4K7", "100K", "1M", "10R", "4R7", "R47", "1R", "100R", "4K75", "2M2", "1G"]);
  });
});

const fam = LibraryCell.parse({
  name: "TEST_RC", kind: "resistor", symbol: genericLibrary().cells["R"]!.symbol,
  parameters: {
    package: { type: "choice", choices: ["0402", "0603"], default: "0603" },
    tolerance: { type: "choice", choices: ["5", "1"], unit: "%", labels: { "5": "5 % (J)" } },
    power: { type: "choice", choices: ["1", "2"], default: "1", labels: { "2": "double (7W/3W)" } },
    reel: { type: "choice", choices: ["7", "13"], unit: "in", default: "7" },
    value: { type: "range", min: "1", max: "10M", unit: "Ω" },
  },
  mpn: {
    template: "RC{package}{tol}R-{reel}{value}L",
    fields: { tol: { from: ["tolerance"], codes: { "5": "J", "1": "F" } }, reel: { from: ["power", "reel"], codes: { "1,7": "07", "1,13": "13", "2,7": "7W", "2,13": "3W" } }, value: { from: ["value"], format: "rkm" } },
  },
  data: {
    columns: [{ name: "power", label: "Rated power" }, { name: "voltage", label: "Max voltage" }],
    rows: [
      { when: { package: "0402" }, values: { power: "1/16 W", voltage: "50 V" } },
      { when: { package: "0402", power: "2" }, values: { power: "1/8 W" } },
      { when: { package: ["0603"] }, values: { power: "1/10 W", voltage: "75 V" } },
    ],
  },
  provenance: { origin: "ai", createdBy: { kind: "agent", id: "t", model: "claude-opus-5-5", provider: "anthropic" }, createdAt: "2026-11-28T00:00:00Z", verification: { level: "unverified", stale: false, history: [] } },
});

describe("the MPN template", () => {
  it("builds the part number from the inputs, codes from several inputs", () => {
    expect(cellMpn(fam, { package: "0402", tolerance: "5", power: "1", reel: "7", value: "100k" })).toEqual({ mpn: "RC0402JR-07100KL" });
    expect(cellMpn(fam, { package: "0603", tolerance: "1", power: "2", reel: "13", value: "4.7k" })).toEqual({ mpn: "RC0603FR-3W4K7L" });
  });
  it("the most specific code wins, whatever the key order", () => {
    const c = { parameters: { package: { type: "choice" as const, choices: ["0075", "0402"] }, reel: { type: "choice" as const, choices: ["7"] } }, mpn: { template: "X{package}-{reel}", fields: { reel: { from: ["package", "reel"], codes: { "*,7": "07", "0075,7": "7N" } } }, examples: [] } };
    expect(cellMpn(c, { package: "0075", reel: "7" }).mpn).toBe("X0075-7N");
    expect(cellMpn(c, { package: "0402", reel: "7" }).mpn).toBe("X0402-07");
  });
  it("says why there is none", () => {
    expect(cellMpn(fam, { package: "0402", power: "1", reel: "7", value: "1k" }).why).toBe("tolerance not picked");
    expect(cellMpn(fam, { package: "0402", tolerance: "0.5", power: "1", reel: "7", value: "1k" }).why).toBe("no tol code for tolerance 0.5");
    expect(cellMpn({ parameters: {} }, {}).why).toBe("no MPN template");
  });
  it("labels for people, values for everything else", () => {
    expect(choiceLabel(fam.parameters["power"]!, "2")).toBe("double (7W/3W)");
    expect(choiceLabel(fam.parameters["reel"]!, "7")).toBe("7 in");
    expect(choiceLabel(fam.parameters["tolerance"]!, "1")).toBe("1 %");
  });
});

describe("data per point", () => {
  it("the more specific row over the less", () => {
    expect(cellData(fam, { package: "0402", power: "1" }).map((d) => `${d.label}: ${d.value}`)).toEqual(["Rated power: 1/16 W", "Max voltage: 50 V"]);
    expect(cellData(fam, { package: "0402", power: "2" }).map((d) => d.value)).toEqual(["1/8 W", "50 V"]);
    expect(cellData(fam, { package: "0603", power: "2" }).map((d) => d.value)).toEqual(["1/10 W", "75 V"]);
    expect(cellData(fam, {})).toEqual([]);
  });
});

describe("chip sizes the generator didn't know (lesson 6)", () => {
  it("01005, 008004, 1218 by name; a maker's own name with layout chip", () => {
    for (const k of ["R01005", "008004", "1218"]) expect(layoutFor(k)?.family).toBe("chip");
    expect(layoutFor("0100")).toBeUndefined(); // Yageo's name for 01005: not an EIA size
    const cell = LibraryCell.parse({
      ...fam, name: "Y", views: { footprint: { byPackage: {}, generator: { id: "zhinu.ipc7351b", version: 1, settings: { packages: { "0100": { dims: [{ symbol: "L", min: 0.38, nom: 0.4, max: 0.42 }, { symbol: "W", min: 0.18, nom: 0.2, max: 0.22 }, { symbol: "T", min: 0.07, max: 0.13 }], layout: { family: "chip" } } } } } } },
    });
    const input = footprintLandInput(cell, "0100")!;
    expect(input.layout).toEqual({ family: "chip" });
    const fp = generateLandPattern(input);
    expect(fp.pads).toHaveLength(2);
    expect(fp.layout.family).toBe("chip");
  });
});

describe("library format v3 (and v4)", () => {
  it("v2 folders migrate (nothing in their cells changes)", () => {
    const cellJson = JSON.stringify({ ...fam, mpn: undefined, data: undefined });
    const files = { "library.json": JSON.stringify({ format: "zhinu-library", schemaVersion: 2, name: "x" }), "cells/TEST_RC.json": cellJson };
    const m = migrateLibraryFiles(files);
    expect(m).toMatchObject({ from: 2, to: LIBRARY_SCHEMA_VERSION });
    expect(LIBRARY_SCHEMA_VERSION).toBe(11); // v11 (Q0583): datasheet schema 6; v10 (Q0580): categories; v9 (Q0023): off-board parts; v8 (D0508): connector pins and fill colours; v4 (Niulang D0216, Zhinü D0450): a stored 3D view; v5 (Qixi Q0009): a folder per cell; v6 (D0507): field places written into each symbol; v7 (Q0020): model entries
    // v5: the cell is its folder now; read back, it is the same cell (with the id it got).
    expect(m.files["cells/TEST_RC.json"]).toBeUndefined();
    expect(Object.keys(m.files).filter((p) => p.startsWith("TEST_RC/")).sort()).toEqual(["TEST_RC/README.md", "TEST_RC/views/datasheet/datasheet.jsonl", "TEST_RC/views/symbol/symbol.json"].concat(fam.views?.footprint ? ["TEST_RC/views/layout/footprint.json"] : []).concat(fam.table ? ["TEST_RC/views/datasheet/data/ordering.csv"] : []).sort());
    const { id: _id, ...back } = loadLibrary(m.files).cells["TEST_RC"]!;
    // v6 (D0507) adds the fields' places to the symbol; nothing else changes.
    const { fieldAt: _f, ...symbol } = back.symbol;
    expect({ ...back, symbol }).toEqual(LibraryCell.parse(JSON.parse(cellJson)));
    expect(loadLibrary(files).cells["TEST_RC"]?.parameters["value"]?.type).toBe("range");
  });
  it("v4: a 3D view stored (a STEP in the folder), generated, or both; neither is refused", () => {
    const base = { ...fam, mpn: undefined, data: undefined };
    expect(LibraryCell.parse({ ...base, views: { model3d: { stored: { file: "models/x.step", hash: "ab" } } } }).views.model3d?.stored?.file).toBe("models/x.step");
    expect(LibraryCell.parse({ ...base, views: { model3d: { generator: { id: FEATURE_TREE_GENERATOR, version: 1 }, stored: { file: "models/x-r1.step", inputs: { length: "20" } } } } }).views.model3d?.generator?.id).toBe("niulang.feature-tree");
    expect(LibraryCell.safeParse({ ...base, views: { model3d: {} } }).success).toBe(false);
    const v3 = { "library.json": JSON.stringify({ format: "zhinu-library", schemaVersion: 3, name: "x" }), "cells/TEST_RC.json": JSON.stringify(base) };
    const m = migrateLibraryFiles(v3);
    expect(m).toMatchObject({ from: 3, to: LIBRARY_SCHEMA_VERSION });
    const { id: _id, ...back } = loadLibrary(m.files).cells["TEST_RC"]!;
    // v6 (D0507) writes the fields' places into the symbol; everything else is as it was.
    const { fieldAt, ...sym } = back.symbol;
    expect(fieldAt?.["Reference"]).toEqual({ at: { x: 3.81, y: 1.27 }, angle: 0, h: "left" });
    expect({ ...back, symbol: sym }).toEqual(LibraryCell.parse(base));
  });
  it("a newer library is refused", () => {
    expect(() => loadLibrary({ "library.json": JSON.stringify({ format: "zhinu-library", schemaVersion: 12, name: "x" }) })).toThrow(/reads up to v11/);
    expect(() => loadLibrary({ "README.md": "---\nformat: zhinu-library\nkind: library\nschemaVersion: 12\nname: x\n---\n# x\n" })).toThrow(/reads up to v11/);
  });
});
