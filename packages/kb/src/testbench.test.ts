import { describe, expect, it } from "vitest";
import { benchFolderName, benchTakes, fitsMatch, formerPathsOf, inTestbenchesFolder, isTestbench, parseFits, testbenchFits, testbenchFor, testbenchPlaceProblem, testbenchSlot, testbenchTests, withTestbenchesPart } from "./testbench.ts";

describe("isTestbench: the one test every picker calls (Qixi Q0045, was Q0023 b17)", () => {
  it("reads tests / fits / Q0016's testbench_for from front matter, a library cell, or { meta }", () => {
    expect(isTestbench({ id: "x", testbench_for: "parts-gl55-gl56" })).toBe(true);
    expect(isTestbench({ name: "ldr-r-vs-lux", tests: ["parts-gl55-gl56"] })).toBe(true);
    expect(isTestbench({ fits: "2-pin resistor" })).toBe(true);
    expect(isTestbench({ fits: { kind: "resistor", pins: 2 } })).toBe(true);
    expect(testbenchFor({ meta: { testbench_for: "cell-a" } })).toBe("cell-a");
    expect(isTestbench({ testbenchFor: "cell-a" })).toBe(true);
  });
  it("in libraries/testbenches/ it is one whatever its README says; the name alone never makes one", () => {
    expect(isTestbench({}, "libraries/testbenches/ldr-r-vs-lux")).toBe(true);
    expect(inTestbenchesFolder("libraries/testbenches/x")).toBe(true);
    expect(inTestbenchesFolder("libraries/parts/testbenches-x")).toBe(false);
    expect(isTestbench({ name: "GL55-GL56-tb-r-vs-lux" }, "libraries/parts/GL55-GL56-tb-r-vs-lux")).toBe(false);
    expect(isTestbench({ testbench_for: "" })).toBe(false);
    expect(isTestbench({ tests: [] })).toBe(false);
    expect(isTestbench({ testbench_for: 3 })).toBe(false);
    expect(isTestbench(undefined)).toBe(false);
    expect(isTestbench(null)).toBe(false);
  });
  it("testbench_for reads as a one-entry tests: list, after tests:", () => {
    expect(testbenchTests({ tests: ["a", "b"], testbench_for: "a" })).toEqual(["a", "b"]);
    expect(testbenchTests({ testbench_for: " parts-x " })).toEqual(["parts-x"]);
    expect(testbenchTests({ tests: "one" })).toEqual(["one"]);
  });
  it("slot: one designator or several; anything else dropped", () => {
    expect(testbenchSlot({ slot: "R1" })).toEqual(["R1"]);
    expect(testbenchSlot({ slot: ["L1", "L2", "L1"] })).toEqual(["L1", "L2"]);
    expect(testbenchSlot({ slot: "L1, L2" })).toEqual(["L1", "L2"]);
    expect(testbenchSlot({ slot: ["R1; rm -rf"] })).toEqual([]);
    expect(testbenchSlot({})).toEqual([]);
  });
});

describe("fits: what may fill a bench's slot (Q0045)", () => {
  it("reads words and objects", () => {
    expect(parseFits("2-pin resistor")).toEqual({ text: "2-pin resistor", pins: 2, kind: "resistor" });
    expect(parseFits("3 pin npn family BC54x")).toMatchObject({ pins: 3, kind: "npn", family: "BC54x" });
    expect(testbenchFits({ fits: { kind: "Resistor", pins: "2" } })).toEqual({ kind: "resistor", pins: 2 });
    expect(testbenchFits({ fits: {} })).toBeUndefined();
  });
  it("matches a part by its keywords / implements / names, pins and family", () => {
    const ldr = { id: "parts-gl55-gl56", keywords: ["LDR", "photoresistor", "light dependent resistor"], words: ["R", "GL55-GL56"], pins: 2 };
    expect(fitsMatch({ kind: "resistor", pins: 2 }, ldr).ok).toBe(true);
    expect(fitsMatch({ kind: "r", pins: 2 }, ldr).ok).toBe(true);
    expect(fitsMatch({ kind: "resistor", pins: 3 }, ldr)).toMatchObject({ ok: false, why: expect.stringMatching(/2 pins/) });
    expect(fitsMatch({ kind: "capacitor" }, ldr).ok).toBe(false);
    expect(fitsMatch({ pins: 2 }, { id: "x" }).ok).toBe(false);
    expect(fitsMatch({ family: "GL55" }, { ...ldr, family: "gl55" }).ok).toBe(true);
  });
  it("benchTakes: named in tests:, or matching fits:, else not", () => {
    const bench = { tests: ["r-a"], fits: "2-pin resistor" };
    expect(benchTakes(bench, { id: "r-a" })).toBe("tests");
    expect(benchTakes(bench, { id: "r-b", keywords: ["resistor"], pins: 2 })).toBe("fits");
    expect(benchTakes(bench, { id: "c-1", keywords: ["capacitor"], pins: 2 })).toBeUndefined();
  });
});

describe("kb check errors and names (Q0045)", () => {
  const part = (id: string) => id.startsWith("parts-");
  it("a cell in testbenches/ without metadata, a bench in a library of parts, a library bench testing a project cell", () => {
    expect(testbenchPlaceProblem("libraries/testbenches/x", { id: "x" }, part)?.code).toBe("testbench-metadata");
    expect(testbenchPlaceProblem("libraries/parts/GL55-GL56-tb-r", { testbench_for: "parts-gl55" }, part)?.code).toBe("testbench-outside");
    expect(testbenchPlaceProblem("libraries/testbenches/x", { tests: ["project-amp"] }, part)?.code).toBe("testbench-tests");
    expect(testbenchPlaceProblem("libraries/testbenches/x", { tests: ["parts-gl55"] }, part)).toBeUndefined();
    expect(testbenchPlaceProblem("libraries/testbenches/x", { fits: "2-pin resistor" }, part)).toBeUndefined();
    // Projects are free: a bench may test project cells there.
    expect(testbenchPlaceProblem("projects/p/bench", { tests: ["project-amp"] }, part)).toBeUndefined();
    expect(testbenchPlaceProblem("libraries/parts/GL55-GL56", { id: "parts-gl55" }, part)).toBeUndefined();
  });
  it("a bench's folder: the part's kind word and the test, no -tb-", () => {
    expect(benchFolderName({ keywords: ["LDR", "photoresistor"] }, "r-vs-lux")).toBe("ldr-r-vs-lux");
    expect(benchFolderName({ keywords: [], name: "TPS-24-360W" }, "i-v")).toBe("tps-24-360w-i-v");
    expect(benchFolderName({}, "")).toBe("part-bench");
  });
  it("libraries/README.md gets the testbenches part once, the person's text kept", () => {
    const mine = "# Libraries\n\nMy own words.\n";
    const once = withTestbenchesPart(mine);
    expect(once.startsWith(mine)).toBe(true);
    expect(once).toMatch(/`testbenches\/`/);
    expect(withTestbenchesPart(once)).toBe(once);
    expect(withTestbenchesPart(undefined)).toMatch(/^# Libraries\n/);
  });
});

describe("formerPathsOf (fixT review)", () => {
  it("keeps only cell folders: never a project or library alone, never . or ..", () => {
    expect(formerPathsOf({ formerPaths: ["libraries/parts/GL55-tb-x", "projects/p/c/", "projects", "libraries/parts", "projects/../libraries", "projects/x/../y", "projects/a/b/c", "/etc/x/y", 3] })).toEqual(["libraries/parts/GL55-tb-x", "projects/p/c"]);
    expect(formerPathsOf({ meta: { formerPaths: ["projects/p/c"] } })).toEqual(["projects/p/c"]);
    expect(formerPathsOf({})).toEqual([]);
  });
});
