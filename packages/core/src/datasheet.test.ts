/**
 * The datasheet reader, symbol generator and fitter on their own (D0135,
 * D0136), from synthetic text items: no PDF, no ngspice. The PDFs and the
 * session are tested in packages/server/src/datasheet.test.ts.
 */
import { describe, expect, it } from "vitest";
import { charValues, conditionValues, type DatasheetDoc, datasheetDoc, dsNumber, editDatasheet, figureValue, linesOf, cellsOf, type PdfTextItem, readTables, unitScale } from "./datasheet.ts";
import { autoChecks, fitParameters, type ModelTemplate, residuals, modelTemplateFor } from "./model-fit.ts";
import type { SimCheckResult } from "./sim-models.ts";
import { findChannels, packagePinCount, pinNumbers, pinType, planSymbol, symLibTableWith, typeFromDatasheet, upsertLibrarySymbol } from "./symbol-gen.ts";

/** Text items for a table: each cell a run of text at its column's x (8 pt, 11 pt rows). */
function rows(page: number, y0: number, cols: number[], lines: string[][], size = 8): PdfTextItem[] {
  const out: PdfTextItem[] = [];
  lines.forEach((cells, r) => cells.forEach((t, c) => t && out.push({ page, str: t, x: cols[c]!, y: y0 + r * 11, w: t.length * size * 0.5, h: size })));
  return out;
}

describe("lines and cells", () => {
  it("groups items on one baseline into a line and splits cells at gaps wider than a space", () => {
    const items: PdfTextItem[] = [
      { page: 1, str: "Output", x: 50, y: 100, w: 24, h: 8 },
      { page: 1, str: "voltage", x: 76, y: 100.4, w: 28, h: 8 },
      { page: 1, str: "3.3", x: 200, y: 100, w: 12, h: 8 },
      { page: 1, str: "next", x: 50, y: 112, w: 16, h: 8 },
    ];
    const lines = linesOf(items);
    expect(lines).toHaveLength(2);
    expect(cellsOf(lines[0]!).map((c) => c.text)).toEqual(["Output voltage", "3.3"]);
  });
});

describe("tables", () => {
  it("finds a pin table under a grouping header, with package columns, and joins wrapped descriptions", () => {
    const items = [
      ...rows(1, 100, [50], [["PIN"]]),
      ...rows(1, 111, [50, 110, 170, 230, 280], [
        ["NAME", "SOT-23-5", "DFN-6", "TYPE", "DESCRIPTION"],
        ["VIN", "1", "6", "I", "Input supply"],
        ["EN", "3", "4", "I", "Enable. Drive high"],
        ["", "", "", "", "to turn it on."],
        ["NC", "4", "2, 5", "-", "Not connected"],
      ]),
    ];
    const r = readTables(items);
    expect(r.packages).toEqual(["SOT-23-5", "DFN-6"]);
    expect(r.pins.map((p) => [p.name, p.numbers["SOT-23-5"], p.numbers["DFN-6"], p.type])).toEqual([["VIN", "1", "6", "I"], ["EN", "3", "4", "I"], ["NC", "4", "2, 5", "-"]]);
    expect(r.pins[1]!.description).toBe("Enable. Drive high to turn it on.");
    expect(r.pins[0]!.ref).toMatchObject({ page: 1 });
  });

  it("reads characteristics: a parameter's second condition row, wrapped names, and a table continued on the next page", () => {
    const cols = [50, 150, 200, 330, 370, 410, 450];
    const head = ["PARAMETER", "SYMBOL", "TEST CONDITIONS", "MIN", "TYP", "MAX", "UNIT"];
    const items = [
      ...rows(2, 700, cols, [head, ["Dropout voltage", "VDO", "IOUT = 100 mA", "", "75", "120", "mV"], ["", "", "IOUT = 300 mA", "", "230", "350", "mV"], ["Quiescent current per", "IQ", "IOUT = 0", "", "50", "90", "uA"], ["amplifier"]]),
      ...rows(3, 60, cols, [head, ["Output current limit", "ILIM", "VIN = 4.8 V", "330", "500", "700", "mA"]]),
    ];
    const r = readTables(items);
    expect(r.characteristics.map((c) => [c.parameter, c.conditions, c.typ, c.unit])).toEqual([
      ["Dropout voltage", "IOUT = 100 mA", "75", "mV"],
      ["Dropout voltage", "IOUT = 300 mA", "230", "mV"],
      ["Quiescent current per amplifier", "IOUT = 0", "50", "uA"],
      ["Output current limit", "VIN = 4.8 V", "500", "mA"],
    ]);
    expect(r.tables.filter((t) => t.kind === "characteristics").map((t) => t.pages)).toEqual([[2, 3]]);
  });

  it("says what plain code couldn't find", () => {
    expect(readTables([{ page: 1, str: "Just text", x: 50, y: 50, w: 40, h: 9 }]).notes).toHaveLength(2);
  });
});

describe("numbers and units", () => {
  it("scales units to base units and reads datasheet numbers", () => {
    expect(unitScale("mV")).toEqual({ scale: 1e-3, base: "V" });
    expect(unitScale("V/us")).toEqual({ scale: 1e6, base: "V/s" });
    expect(unitScale("kΩ").scale).toBe(1e3);
    expect(dsNumber("−0.5")).toBe(-0.5);
    expect(dsNumber("1.1 (2)")).toBe(1.1);
    expect(dsNumber("—")).toBeUndefined();
    expect(charValues({ min: "", typ: "50", max: "90", unit: "uA" })).toEqual({ typ: 5e-5, max: 9e-5, base: "A" });
    expect(charValues({ min: "", typ: "±0.5", max: "±3", unit: "mV" })).toMatchObject({ min: -3e-3, max: 3e-3 });
    expect(conditionValues("VIN = 4.3 V, IOUT = 100 mA, TA = 25 °C")).toEqual({ VIN: 4.3, IOUT: 0.1, TA: 25 });
  });

  it("maps clicked figure points through linear and log axes", () => {
    const cal = { x: { a: { at: 100, value: 1e-3 }, b: { at: 300, value: 1 } }, y: { a: { at: 500, value: 0 }, b: { at: 300, value: 1 } } };
    expect(figureValue(cal, true, false, { x: 200, y: 400 })).toEqual({ x: 0.03162, y: 0.5 });
  });
});

describe("symbols (KLC layout, checks)", () => {
  const doc = (pins: [string, Record<string, string>, string?][], cls: DatasheetDoc["partClass"] = "other") =>
    ({ part: { mpn: "TEST1" }, partClass: cls, packages: Object.keys(pins[0]![1]), source: { name: "t.pdf", pages: 1, hash: "x" }, pins: pins.map(([name, numbers, type], i) => ({ id: `p${i + 1}`, name, numbers, type: type ?? "", description: "", by: { kind: "extracted", id: "t" } })) }) as unknown as DatasheetDoc;

  it("types pins from the type column, power and NC names first; pad numbers follow KiCad's footprints", () => {
    expect(typeFromDatasheet("I/O")).toBe("bidirectional");
    expect(typeFromDatasheet("OD")).toBe("open_collector");
    expect(pinType({ name: "VDD", type: "I", description: "" }, "other")).toMatchObject({ type: "power_in", note: expect.stringContaining('says "I"') });
    expect(pinType({ name: "VOUT", type: "O", description: "" }, "ldo").type).toBe("power_out");
    expect(pinType({ name: "N/C", type: "", description: "" }, "other").type).toBe("no_connect");
    expect(packagePinCount("SOT-23-5")).toBe(5);
    expect(packagePinCount("SOT-23")).toBe(3);
    expect(packagePinCount("SOIC-8")).toBe(8);
    expect(packagePinCount("TO-220")).toBeUndefined();
    expect(pinNumbers("2, 5")).toEqual(["2", "5"]);
    expect(pinNumbers("5-8")).toEqual(["5", "6", "7", "8"]);
    expect(pinNumbers("EP", 16)).toEqual(["17"]);
    expect(pinNumbers("—")).toEqual([]);
  });

  it("finds identical channels for units", () => {
    expect(findChannels(["OUTA", "-INA", "+INA", "OUTB", "-INB", "+INB"])).toEqual(new Map([["OUTA", "A"], ["-INA", "A"], ["+INA", "A"], ["OUTB", "B"], ["-INB", "B"], ["+INB", "B"]]));
    expect(findChannels(["1OUT", "1IN-", "1IN+", "2OUT", "2IN-", "2IN+"])!.get("2IN+")).toBe("2");
    expect(findChannels(["VIN", "EN", "FB", "SW"])).toBeUndefined();
  });

  it("places power top and bottom, inputs left, outputs right, on the grid; flags duplicates and a wrong pin count", () => {
    const p = planSymbol(doc([["VCC", { "SOT-23-5": "5" }], ["GND", { "SOT-23-5": "2" }], ["IN", { "SOT-23-5": "1" }, "I"], ["OUT", { "SOT-23-5": "4" }, "O"], ["NC", { "SOT-23-5": "3" }]]), "SOT-23-5");
    expect(p.pins.map((x) => [x.name, x.side])).toEqual([["VCC", "top"], ["GND", "bottom"], ["IN", "left"], ["OUT", "right"], ["NC", "left"]]);
    expect(p.checks.every((c) => c.ok)).toBe(true);
    for (const m of p.kicad.matchAll(/\(pin \w+ line \(at (\S+) (\S+) /g)) for (const v of [m[1], m[2]]) expect(Math.abs((Number(v) / 2.54) % 1) < 1e-6 || Math.abs((Number(v) / 2.54) % 1) > 1 - 1e-6).toBe(true);
    const bad = planSymbol(doc([["A", { "SOT-23-5": "1" }], ["B", { "SOT-23-5": "1" }], ["C", { "SOT-23-5": "2" }]]), "SOT-23-5");
    expect(bad.checks.find((c) => c.id === "duplicates")!.ok).toBe(false);
    expect(bad.checks.find((c) => c.id === "pin-count")).toMatchObject({ ok: false, message: "SOT-23-5 has 5 pins, the table gives 2" });
  });

  it("stacks power pins with the same name (one visible, the rest hidden passive)", () => {
    const p = planSymbol(doc([["GND", { "SOIC-8": "4, 5" }], ["VCC", { "SOIC-8": "8" }], ["IN", { "SOIC-8": "1" }, "I"], ["OUT", { "SOIC-8": "2" }, "O"], ["NC", { "SOIC-8": "3, 6, 7" }]]), "SOIC-8");
    expect(p.pins.filter((x) => x.name === "GND").map((x) => [x.number, x.type, x.hidden])).toEqual([["4", "power_in", false], ["5", "passive", true]]);
  });

  it("adds a symbol to a library and the library to the sym-lib-table, keeping what is there", () => {
    const lib = upsertLibrarySymbol(undefined, "A", '\t(symbol "A"\n\t)');
    const two = upsertLibrarySymbol(lib, "B", '\t(symbol "B"\n\t)');
    expect(upsertLibrarySymbol(two, "A", '\t(symbol "A"\n\t\t(in_bom yes)\n\t)').match(/\(symbol "/g)).toHaveLength(2);
    const t = symLibTableWith('(sym_lib_table\n\t(version 7)\n\t(lib (name "Mine") (type "KiCad") (uri "x") (options "") (descr ""))\n)\n');
    expect(t).toContain('(name "Mine")');
    expect(t).toContain('(name "Zhinu_Datasheet")');
    expect(symLibTableWith(t)).toBe(t);
  });
});

describe("edits", () => {
  it("logs who changed what, and only people mark rows checked", () => {
    const d = datasheetDoc({ mpn: "X1", source: { name: "x.pdf", pages: 1 }, items: rows(1, 100, [50, 120], [["NAME", "PIN NO."], ["VIN", "1"]]), by: { kind: "extracted", id: "t" }, at: "2026-11-20T00:00:00Z" });
    const e = editDatasheet(d, [{ op: "setPin", id: "p1", set: { type: "P" } }], { kind: "agent", id: "m" }, "2026-11-20T01:00:00Z");
    expect(e.edits).toEqual([{ at: "2026-11-20T01:00:00Z", by: "m", origin: "ai", target: "pins/p1.type", was: "", now: "P" }]);
    expect(() => editDatasheet(e, [{ op: "check", id: "p1" }], { kind: "agent", id: "m" })).toThrow(/Only a person/);
    expect(editDatasheet(e, [{ op: "check", id: "p1" }], { kind: "human", id: "Ben" }).pins[0]!.checked!.by).toBe("Ben");
    expect(d.edits).toEqual([]);
  });
});

describe("model fitting (D0136)", () => {
  it("makes checks from the rows a class knows, and says which it skipped", () => {
    const d = { part: { mpn: "D1" }, partClass: "diode", pins: [], figures: [], characteristics: [
      { id: "c1", parameter: "Forward voltage", symbol: "VF", conditions: "IF = 10 mA", min: "", typ: "0.72", max: "0.855", unit: "V", by: { kind: "extracted", id: "t" } },
      { id: "c2", parameter: "Thermal resistance", symbol: "RθJA", conditions: "", min: "", typ: "300", max: "", unit: "°C/W", by: { kind: "extracted", id: "t" } },
    ] } as unknown as DatasheetDoc;
    const a = autoChecks(d, modelTemplateFor(d));
    expect(a.checks.map((c) => c.id)).toEqual(["vf"]);
    expect(a.checks[0]!.points.map((p) => [p.x, p.expect, p.bound])).toEqual([[0.01, 0.72, undefined], [0.01, 0.855, "max"]]);
    expect(a.skipped.map((s) => s.row)).toEqual(["c2"]);
  });

  it("residuals: error over tolerance; a limit only when crossed", () => {
    const r: SimCheckResult[] = [{ id: "a", quantity: "q", pass: false, points: [
      { expect: 1, got: 1.1, error: 0.1, relError: 0.1, allowed: 0.05, pass: false, from: "datasheet" },
      { expect: 2, got: 1.5, error: -0.5, relError: -0.25, allowed: 0, bound: "max", pass: true, from: "datasheet" },
    ] }];
    const res = residuals(r);
    expect(res[0]).toBeCloseTo(2, 9);
    expect(res[1]).toBe(0);
  });

  it("Levenberg–Marquardt fits a two-parameter curve to its points (log and linear parameters)", async () => {
    // y = a·exp(b·x) at x = 1, 2, 3; data from a = 2e-3, b = 1.5.
    const t: ModelTemplate = { cls: "other", form: "subckt", name: "t", ports: ["a"], pins: {}, text: "", method: "", limits: "", params: [
      { name: "a", value: 1e-2, min: 1e-6, max: 1, log: true, from: "FITTED", where: "start" },
      { name: "b", value: 0.5, min: 0, max: 5, log: false, from: "FITTED", where: "start" },
    ] };
    const xs = [1, 2, 3], ys = xs.map((x) => 2e-3 * Math.exp(1.5 * x));
    const evaluate = async (v: Record<string, number>): Promise<SimCheckResult[]> => [{ id: "c", quantity: "y", pass: false, points: xs.map((x, i) => {
      const got = v["a"]! * Math.exp(v["b"]! * x), allowed = ys[i]! * 0.01;
      return { x, expect: ys[i]!, got, error: got - ys[i]!, relError: null, allowed, pass: Math.abs(got - ys[i]!) <= allowed, from: "datasheet" as const };
    }) }].map((c) => ({ ...c, pass: c.points.every((p) => p.pass) }));
    const f = await fitParameters(t, evaluate, { maxIterations: 40 });
    expect(f.pass).toBe(true);
    expect(f.values["a"]).toBeCloseTo(2e-3, 4);
    expect(f.values["b"]).toBeCloseTo(1.5, 2);
    expect(f.steps[0]!.passing).toBe(0);
  });
});
