import { describe, expect, it } from "vitest";
import { parseRaw } from "./sim-raw.ts";
import { analysisCommand, runCommands, SimAnalysis, spiceToNumber } from "./sim.ts";
import { findInLibrary, parseSimParams, parseSimPins, spiceNodeName, spiceNumber, toSpiceValue } from "./spice.ts";
import { suggestStandIns } from "./sim-standins.ts";

describe("KiCad Sim.* fields (sim_model_serializer.cpp)", () => {
  it("reads params: name=value, quoted values with escapes, bare flags", () => {
    expect(parseSimParams('dc=0 ampl=1 f=1k ac=1')).toEqual({ dc: "0", ampl: "1", f: "1k", ac: "1" });
    expect(parseSimParams('type="X" model="opamp x" lib="a\\"b" PWR_FLAG')).toEqual({ type: "X", model: "opamp x", lib: 'a"b', pwr_flag: "1" });
    expect(parseSimPins("1=+ 2=-")).toEqual([["1", "+"], ["2", "-"]]);
    expect(() => parseSimPins("1+")).toThrow(/symbolPin=modelPin/);
  });
});

describe("values and nodes", () => {
  it("writes values as SPICE does (M is mega)", () => {
    expect(toSpiceValue("10k")).toBe("10k");
    expect(toSpiceValue("4.7uF")).toBe("4.7u");
    expect(toSpiceValue("4k7")).toBe("4.7k");
    expect(toSpiceValue("1M")).toBe("1Meg");
    expect(toSpiceValue("100Ω")).toBe("100");
    // f after a digit is femto (a model's is=6.734f), not farads.
    expect(toSpiceValue("6.734f")).toBe("6.734f");
    expect(toSpiceValue("100nF")).toBe("100n");
    expect(toSpiceValue("10pF")).toBe("10p");
    expect(toSpiceValue("hello")).toBeUndefined();
    expect(spiceNumber(2.2e6)).toBe("2.2Meg");
    expect(spiceToNumber("1Meg")).toBe(1e6);
    expect(spiceToNumber("10m")).toBeCloseTo(0.01);
  });
  it("names nodes like KiCad's ConvertToSpiceMarkup", () => {
    expect(spiceNodeName("Net-(R1-Pad2)")).toBe("Net-_R1-Pad2_");
    expect(spiceNodeName("/~{RESET}")).toBe("/_RESET");
    expect(spiceNodeName("V_{CC}")).toBe("VCC");
    expect(spiceNodeName("A{slash}B")).toBe("A/B");
    expect(spiceNodeName("//x")).toBe("/root/x");
  });
  it("finds subcircuits and models in a library, with continuation lines", () => {
    const lib = ".SUBCKT AD8051 1 2 99 50 45\n+ params: x=1\n.model D1N4148 D(is=1n)\n";
    expect(findInLibrary(lib, "ad8051")).toEqual({ kind: "subckt", pins: ["1", "2", "99", "50", "45"] });
    expect(findInLibrary(lib, "D1N4148")).toEqual({ kind: "model", type: "D" });
    expect(findInLibrary(lib, "nope")).toBeUndefined();
  });
});

describe("analyses", () => {
  it("turns analyses into ngspice commands, stepped with alter", () => {
    expect(analysisCommand(SimAnalysis.parse({ kind: "tran", stop: "10m" }))).toBe("tran 1.00e-5 10m");
    expect(analysisCommand(SimAnalysis.parse({ kind: "ac" }))).toBe("ac dec 20 1 1Meg");
    const els = [{ ref: "R5", name: "R5", source: "inferred" as const, model: "R 1k", pins: [], lines: [], symbolId: "x" }];
    expect(runCommands({ elements: els }, SimAnalysis.parse({ kind: "op" }), { ref: "R5", values: ["1k", "2k"] })).toEqual([["alter R5 = 1k", "op"], ["alter R5 = 2k", "op"]]);
    expect(() => runCommands({ elements: els }, SimAnalysis.parse({ kind: "dc", source: "V9", start: 0, stop: 1, step: 0.1 }))).toThrow(/V9 isn't in the simulated circuit/);
  });
});

describe("raw files", () => {
  it("reads ASCII raw plots, real and complex, several in one file", () => {
    const raw = [
      "Title: t", "Date: x", "Plotname: Operating Point", "Flags: real", "No. Variables: 2", "No. Points: 1", "Variables:", "\t0\tv(/out)\tvoltage", "\t1\ti(r1)\tcurrent", "Values:", " 0\t2.5e+00", "\t1.0e-3", "",
      "Title: t", "Date: x", "Plotname: AC Analysis", "Flags: complex", "No. Variables: 2", "No. Points: 2", "Variables:", "\t0\tfrequency\tfrequency grid=3", "\t1\tv(/out)\tvoltage", "Values:", " 0\t1.0e+00,0.0e+00", "\t1.0e+00,0.0e+00", " 1\t1.0e+01,0.0e+00", "\t0.0e+00,-1.0e+00", "",
    ].join("\n");
    const [op, ac] = parseRaw(raw);
    expect(op!.vectors.map((v) => [v.name, v.real[0]])).toEqual([["v(/out)", 2.5], ["i(r1)", 0.001]]);
    expect(ac!.complex).toBe(true);
    expect(ac!.vectors[1]!.imag).toEqual([0, -1]);
  });
});

describe("stand-in suggestions", () => {
  it("suggests by library, value and prefix", () => {
    expect(suggestStandIns("U1", "Amplifier_Operational:LM2904", "LM2904", 8)[0]).toBe("opamp");
    expect(suggestStandIns("J1", "Connector:Barrel_Jack", "9V", 2)[0]).toBe("supply");
    for (const value of ["BAT54", "BAT-54", "BAT 85", "BAT_43", "bat46w"]) expect(suggestStandIns("D1", "Parts:X", value, 2)[0], value).toBe("diode");
    for (const [lib, value] of [["Device:Battery", "6V"], ["Device:Battery_Cell", "AA"], ["Parts:X", "9V battery"]]) expect(suggestStandIns("BT1", lib!, value!, 2)[0], value).toBe("supply");
    // A battery's symbol, or its BT, says more than a Value that reads like a diode's.
    for (const value of ["BAT 9V", "BAT1", "BAT 3V7", "VBAT 6V", "BAT-18650", "BAT54", "Battery, LED lamp"]) for (const [ref, lib] of [["BT1", "Device:Battery"], ["B1", "Device:Battery_Cell"], ["BT1", "Parts:X"]]) expect(suggestStandIns(ref!, lib!, value, 2).filter((x) => x === "diode" || x === "led"), `${ref} ${lib} ${value}`).toEqual([]);
    expect(suggestStandIns("D1", "Parts:Battery_Protection_Diode", "x", 2)).toContain("diode");
    expect(suggestStandIns("U2", "Regulator_Linear:L7805", "L7805", 3)[0]).toBe("regulator");
  });
});
