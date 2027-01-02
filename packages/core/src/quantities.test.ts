/** The shared list of quantities and units (Qixi Q0036, Q0579): one name a thing, one spelling a unit, no number changed. */
import { describe, expect, it } from "vitest";
import { CHAPTER_OF_QUANTITY, CHAPTERS, classToday, PART_CLASSES } from "@zhinu/kb";
import { conditionsAt, conditionUnit, conditionValue, isStandardUnit, knownQuantity, QUANTITIES, quantityFor, QUANTITIES_VERSION, todaysName, unitFor } from "./quantities.ts";

describe("the list", () => {
  it("has each name once, and no older name that is a name of something else", () => {
    const names = QUANTITIES.map((e) => e.name), was = QUANTITIES.flatMap((e) => e.was ?? []);
    expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
    expect(was.filter((w, i) => was.indexOf(w) !== i || names.includes(w))).toEqual([]);
    expect(QUANTITIES.filter((e) => e.unit && e.unit !== "1" && !isStandardUnit(e.unit)).map((e) => e.name)).toEqual(["irradiance"].filter((n) => !isStandardUnit(QUANTITIES.find((e) => e.name === n)!.unit)));
  });
  it("changes only with the list's version, which is part of the format's number (Q0583)", () => {
    // The library's own test has the same for units, categories, classes and layouts; here also each name's role, unit and older names.
    const list = QUANTITIES.map((e) => [e.name, e.role, e.unit, e.was ?? [], e.values ?? []].join("|")).sort();
    expect([QUANTITIES_VERSION, [...list.join("\n")].reduce((h, c) => Math.imul(h ^ c.codePointAt(0)!, 16777619) >>> 0, 2166136261).toString(16)]).toEqual(["2", "71adcd05"]);
  });
  it("brings our older names to today's and leaves other words", () => {
    expect(todaysName("thermal_resistance_junction_to_ambient")).toBe("thermal_resistance_junction_ambient");
    expect(todaysName("VGS")).toBe("gate_source_voltage");
    expect(todaysName("wobble")).toBe("wobble");
    // Different things keep their own names.
    for (const n of ["supply_current", "quiescent_current", "turn_on_time", "turn_on_delay_time", "drain_source_voltage", "drain_source_breakdown_voltage"]) expect(todaysName(n)).toBe(n);
    expect(quantityFor("Collector cut-off current")).toBe("collector_cutoff_current");
    expect(quantityFor("RθJA")).toBe("thermal_resistance_junction_ambient");
    expect(quantityFor("mode")).toBeUndefined();
    // All of a name's words, in another order; one word more is another thing.
    expect(quantityFor("Junction-to-ambient thermal resistance")).toBe("thermal_resistance_junction_ambient");
    expect(quantityFor("Common-mode rejection ratio")).toBe("common_mode_rejection");
    expect(quantityFor("Junction temperature, TJ")).toBe("junction_temperature");
    expect(quantityFor("Junction-to-case (top) thermal resistance")).toBeUndefined();
    expect(quantityFor("Input offset voltage versus power supply")).toBeUndefined();
  });
});

describe("units", () => {
  it("one spelling each, the printed prefix kept", () => {
    const same: [string, string[]][] = [
      ["uA", ["uA", "µA", "μA"]], ["Cel", ["Cel", "°C", "℃", "degC", "deg C", "° C"]], ["K/W", ["K/W", "°C/W", "degC/W", "℃/W", "C/W", "°C / W"]], ["kOhm", ["kOhm", "kΩ", "KΩ", "Kohm", "kohms"]],
      ["nV/sqrt(Hz)", ["nV/√Hz", "nV/sqrt(Hz)", "nV/rtHz", "nV/Hz^1/2"]], ["ppm/K", ["ppm/°C", "ppm/degC", "ppm/K"]], ["V/us", ["V/µs", "V/us"]], ["V", ["V", "VDC", "V DC"]], ["%", ["%", "%VO", "% of VOUT"]], ["A2.s", ["A²s", "A2s"]], ["deg", ["deg", "°"]], ["Ohm.F", ["Ω·F", "Ohm*F"]],
    ];
    for (const [want, all] of same) for (const u of all) expect([u, unitFor(u)]).toEqual([u, want]);
    for (const [want] of same) expect(isStandardUnit(want)).toBe(true);
  });
  it("says nothing about one it doesn't know", () => {
    for (const u of ["furlong", "V rms", "x", "V/A/s", "µ"]) expect([u, unitFor(u)]).toEqual([u, undefined]);
  });
});

describe("conditions", () => {
  it("the number as it stands, the unit in our spelling", () => {
    expect(conditionValue("25 °C")).toBe("25 Cel");
    expect(conditionValue("−40°C to 125°C")).toBe("-40 to 125 Cel");
    expect(conditionValue("5 mA to 1.5 A")).toBe("5 mA to 1.5 A");
    expect(conditionUnit("5 mA to 1.5 A")).toBe("A");
    for (const v of ["continuous", "0.1 x IR", "VREF to 10 V", "0"]) expect(conditionValue(v)).toBe(v);
  });
  it("a sentence, as far as it is plain", () => {
    expect(conditionsAt("VGS = 0 V, ID = 250 µA")).toEqual({ at: { gate_source_voltage: "0 V", drain_current: "250 uA" }, rest: [] });
    expect(conditionsAt("10 mA ≤ IOUT ≤ 1500 mA, TJ = 25 °C")).toEqual({ at: { output_current: "10 to 1500 mA", junction_temperature: "25 Cel" }, rest: [] });
    expect(conditionsAt("RL ≥ 2 kΩ, no load")).toEqual({ at: { load_resistance: "≥ 2 kOhm" }, rest: ["no load"] });
    expect(conditionsAt("VS = ±15 V and TA = 25°C; between A and B")).toEqual({ at: { supply_voltage: "±15 V", ambient_temperature: "25 Cel" }, rest: ["between A and B"] });
    expect(conditionsAt("VIN = VCC").rest).toEqual(["VIN = VCC"]);
  });
});

describe("classes of parts (packages/kb/src/part-classes.ts, Q0583)", () => {
  it("use the shared list's names, and classes, topics and categories are written their own way", () => {
    const main = Object.values(PART_CLASSES).flatMap((c) => c.main.flatMap((m) => m.quantities));
    expect([...main, ...CHAPTER_OF_QUANTITY.keys()].filter((q) => !knownQuantity(q))).toEqual([]);
    for (const [name, c] of Object.entries(PART_CLASSES)) expect([name, ...c.chapters.filter((x) => !CHAPTERS.some(([id]) => id === x))]).toEqual([expect.stringMatching(/^[a-z][a-z0-9_]*$/)]);
    expect(classToday("ldo")).toBe("linear_regulator");
  });
});
