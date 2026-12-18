import type { ResultLine } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { cellPoints, cellValue, parameterFromText, parameterText, pointWords, specFromText, specText, testAnalysis, withAnalysis } from "./sim-window-model.ts";

describe("Simulation window helpers (batch 31 f12, D0504)", () => {
  it("reads a spec as typed into the setup's { min, max } and writes it back", () => {
    expect(specFromText("> 100k")).toEqual({ min: "100k" });
    expect(specFromText("<1")).toEqual({ max: "1" });
    expect(specFromText("≥ 1M")).toEqual({ min: "1M" });
    expect(specFromText("range 19.5 20.5")).toEqual({ min: "19.5", max: "20.5" });
    expect(specFromText("19.5 to 20.5")).toEqual({ min: "19.5", max: "20.5" });
    expect(specFromText("  ")).toBeUndefined();
    expect(() => specFromText("big")).toThrow(/isn't a spec/);
    expect(specText({ min: "19.5", max: "20.5" })).toBe("19.5 to 20.5");
    expect(specText({ min: "100k" })).toBe("> 100k");
    expect(specText(undefined)).toBe("");
  });

  it("reads parameter values as a list or a range, and writes them back", () => {
    expect(parameterFromText("10k, 100k, 1M")).toEqual({ values: ["10k", "100k", "1M"] });
    expect(parameterFromText("10p to 47p, 3 steps")).toEqual({ range: { from: "10p", to: "47p", steps: 3, scale: "lin" } });
    expect(parameterFromText("1 to 1Meg, 6 steps log")).toEqual({ range: { from: "1", to: "1Meg", steps: 6, scale: "log" } });
    expect(() => parameterFromText(" , ")).toThrow();
    expect(parameterText({ values: ["10k", "1M"] })).toBe("10k, 1M");
    expect(parameterText({ range: { from: "10p", to: "47p", steps: 3, scale: "log" } })).toBe("10p to 47p, 3 steps log");
  });

  it("a test's analysis line: shown without the dot, set in place, other lines kept", () => {
    const text = "RC\n.include ../schematic/derived/circuit.cir\n.tran 1u 5m\n.temp 85\n.end\n";
    expect(testAnalysis(text, 2)).toBe("tran 1u 5m");
    expect(withAnalysis(text, 2, "ac dec 20 1 10Meg")).toBe("RC\n.include ../schematic/derived/circuit.cir\n.ac dec 20 1 10Meg\n.temp 85\n.end\n");
    expect(withAnalysis("T\n.include x.cir\n.end", undefined, ".op")).toBe("T\n.include x.cir\n.op\n.end");
    expect(() => withAnalysis(text, 2, "rm -rf")).toThrow(/isn't an analysis/);
  });

  it("a Results cell's points: the worst first, then failures, then by number", () => {
    const line = (point: number, corner: string | undefined, RL: string, v: number, pass: boolean): ResultLine => ({ point, dir: String(point), values: { RL }, ...(corner ? { corner } : {}), tests: {}, outputs: { "ac/peaking": { value: v, pass } }, at: "" }) as ResultLine;
    const lines = [line(1, "Hot", "10k", 0.9, true), line(2, "Hot", "1M", 1.38, false), line(3, undefined, "10k", 0.4, true), line(4, "Hot", "100k", 0.7, true)];
    expect(cellPoints(lines, "ac/peaking", "Hot", 2).map((p) => p.point)).toEqual([2, 1, 4]);
    expect(cellPoints(lines, "ac/peaking", "").map((p) => p.value)).toEqual([0.4]);
    expect(pointWords(lines[1]!)).toBe("RL = 1M, Hot");
    expect(cellValue(19.9234)).toBe("19.92");
    expect(cellValue(142e3)).toBe("142 k");
    expect(cellValue(null)).toBe("—");
  });
});

describe("patchOps: a row's change on the latest setup", () => {
  it("keeps the row's other fields (an earlier quick edit survives) and drops what's unset", async () => {
    const { emptySetup, applySetupOps } = await import("@zhinu/core");
    const { patchOps } = await import("./sim-window-model.ts");
    let s = applySetupOps(emptySetup(["op"]), [{ op: "corner.set", corner: { name: "Hot", temp: "85", vars: { VDD: "11" }, models: "ss" } }]);
    s = applySetupOps(s, patchOps(s, "corner", "Hot", { enabled: false }, [])!);
    s = applySetupOps(s, patchOps(s, "corner", "Hot", { temp: "100" }, ["models"])!);
    expect(s.corners[0]).toEqual({ name: "Hot", enabled: false, temp: "100", vars: { VDD: "11" } });
    s = applySetupOps(s, [{ op: "output.set", output: { test: "op", name: "vout", expr: 'V("/VOUT")', spec: { max: "5" } } }]);
    s = applySetupOps(s, patchOps(s, "output", "op/vout", { unit: "V" }, ["spec"])!);
    expect(s.outputs[0]).toMatchObject({ name: "vout", unit: "V" });
    expect(s.outputs[0]!.spec).toBeUndefined();
    expect(patchOps(s, "variable", "nope", { value: "1" }, [])).toBeUndefined();
  });
});

describe("review fixes (batch 31 U): nested changes and renames on the latest setup", () => {
  it("a function of the latest row keeps another quick change to the same corner's variables", async () => {
    const { emptySetup, applySetupOps } = await import("@zhinu/core");
    const { patchOps } = await import("./sim-window-model.ts");
    let s = applySetupOps(emptySetup(["op"]), [{ op: "corner.set", corner: { name: "Hot", vars: { VDD: "11" } } }]);
    const setVar = (k: string, v: string) => (row: Record<string, unknown>) => ({ vars: { ...(row["vars"] as Record<string, string>), [k]: v } });
    // Two edits made from the same rendered row, sent one after the other: both stay.
    s = applySetupOps(s, patchOps(s, "corner", "Hot", setVar("VDD", "10"))!);
    s = applySetupOps(s, patchOps(s, "corner", "Hot", setVar("RS", "1k"))!);
    expect(s.corners[0]!.vars).toEqual({ VDD: "10", RS: "1k" });
  });

  it("renames keep the row in its place and refuse a name that's taken", async () => {
    const { emptySetup, applySetupOps } = await import("@zhinu/core");
    const { renameOps } = await import("./sim-window-model.ts");
    let s = applySetupOps(emptySetup(["op"]), [
      { op: "corner.set", corner: { name: "A", temp: "0" } }, { op: "corner.set", corner: { name: "B" } }, { op: "corner.set", corner: { name: "C" } },
      { op: "output.set", output: { test: "op", name: "x", expr: "1" } }, { op: "output.set", output: { test: "op", name: "y", expr: "2", unit: "V" } },
    ]);
    s = applySetupOps(s, renameOps(s, "corner", "A", "Cold")!);
    expect(s.corners.map((c) => c.name)).toEqual(["Cold", "B", "C"]);
    expect(s.corners[0]!.temp).toBe("0");
    s = applySetupOps(s, renameOps(s, "output", "op/x", "gain")!);
    expect(s.outputs.map((o) => o.name)).toEqual(["gain", "y"]);
    expect(() => renameOps(s, "corner", "B", "C")).toThrow(/already/);
    expect(renameOps(s, "corner", "gone", "Z")).toBeUndefined();
  });
});

describe("one SPICE value per field (Q0016's strict values)", () => {
  it("cleans units and spaces, keeps expressions, refuses lists and other text", async () => {
    const { valueFromText, parameterFromText, specFromText } = await import("./sim-window-model.ts");
    expect(valueFromText(" 10k ")).toBe("10k");
    expect(valueFromText("1 MΩ")).toBe("1Meg");
    expect(valueFromText("4.7 kohm")).toBe("4.7k");
    expect(valueFromText("5 mA")).toBe("5m");
    expect(valueFromText("85 °C")).toBe("85");
    expect(valueFromText("-20")).toBe("-20");
    expect(valueFromText("{2*VDD}")).toBe("{2*VDD}");
    expect(() => valueFromText("10k, 100k")).toThrow(/a list/);
    expect(() => valueFromText("ten")).toThrow(/isn't one value/);
    expect(() => valueFromText("1k\n.control")).toThrow();
    expect(parameterFromText("4.7k, 10 kΩ, 1 MΩ")).toEqual({ values: ["4.7k", "10k", "1Meg"] });
    expect(parameterFromText("10 pF to 47 pF, 3 steps")).toEqual({ range: { from: "10p", to: "47p", steps: 3, scale: "lin" } });
    expect(() => parameterFromText("10k, lots")).toThrow(/isn't one value/);
    expect(specFromText("> 100 kHz")).toEqual({ min: "100k" });
  });
});
