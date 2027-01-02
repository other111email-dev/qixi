/** The shared list of quantities and units (Qixi Q0036, Q0579): one name a thing, one spelling a unit, no number changed. */
import { describe, expect, it } from "vitest";
import { conditionsAt, conditionUnit, conditionValue, isStandardUnit, QUANTITIES, quantityFor, todaysName, unitFor } from "./quantities.ts";

describe("the list", () => {
  it("has each name once, and no older name that is a name of something else", () => {
    const names = QUANTITIES.map((e) => e.name), was = QUANTITIES.flatMap((e) => e.was ?? []);
    expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
    expect(was.filter((w, i) => was.indexOf(w) !== i || names.includes(w))).toEqual([]);
    expect(QUANTITIES.filter((e) => e.unit && e.unit !== "1" && !isStandardUnit(e.unit)).map((e) => e.name)).toEqual(["irradiance"].filter((n) => !isStandardUnit(QUANTITIES.find((e) => e.name === n)!.unit)));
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
    expect(conditionsAt("VIN = VCC").rest).toEqual(["VIN = VCC"]);
  });
});
