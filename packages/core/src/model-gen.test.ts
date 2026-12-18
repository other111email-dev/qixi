/**
 * Zhinü's 3D model generators without KiCad (batch 22 H2, D0430, D0432): footprints made here, so this runs anywhere.
 * KiCad's real footprints and the STEP read-back are in packages/server/src/model-gen.test.ts.
 */
import { describe, expect, it } from "vitest";
import type { Footprint, FootprintPad } from "./footprints.ts";
import { canonicalJson, generateModel, generatorFamily, parseOhms, resistorCode } from "./model-gen.ts";
import { markingText } from "./model-gen-font.ts";

const pad = (number: string, x: number, y: number, w: number, h: number, type = "smd"): FootprintPad => ({ number, type, shape: "roundrect", x, y, w, h, angle: 0, layers: ["F.Cu"], drill: 0, copper: true });
const fp = (name: string, pads: FootprintPad[], b = { x0: -1.5, y0: -0.75, x1: 1.5, y1: 0.75 }): Footprint => ({ name, description: "", tags: "", attr: ["smd"], pads, graphics: [], bounds: b });
const r0603 = fp("R_0603_1608Metric", [pad("1", -0.825, 0, 0.8, 0.95), pad("2", 0.825, 0, 0.8, 0.95)]);

describe("model generators", () => {
  it("knows its families by footprint name", () => {
    expect(["Resistor_SMD:R_0603_1608Metric", "LED_SMD:LED_0805_2012Metric", "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm", "Package_QFP:LQFP-48_7x7mm_P0.5mm", "Package_DFN_QFN:QFN-16-1EP_3x3mm_P0.5mm_EP1.75x1.75mm", "Connector_PinHeader_2.54mm:PinHeader_2x05_P2.54mm_Vertical", "Capacitor_SMD:CP_Elec_6.3x5.4", "Capacitor_THT:CP_Radial_D5.0mm_P2.00mm", "Package_TO_SOT_SMD:SOT-23"].map(generatorFamily)).toEqual(["chip", "chip", "gull-wing", "gull-wing", "no-lead", "pin-header", "electrolytic-smd", "electrolytic-radial", undefined]);
  });

  it("same footprint, same options: the same bytes; another value: another model", () => {
    const a = generateModel("Resistor_SMD:R_0603_1608Metric", r0603, { value: "1k" });
    const b = generateModel("Resistor_SMD:R_0603_1608Metric", r0603, { value: "1k" });
    expect(a.step).toBe(b.step);
    expect(canonicalJson(a.inputs)).toBe(canonicalJson(b.inputs));
    expect(a.step.startsWith("ISO-10303-21;")).toBe(true);
    expect(a.step).not.toMatch(/20\d\d-\d\d-\d\dT/); // no clock in the header
    expect(a.step).toMatch(/COLOUR_RGB/);
    expect(a.name).toBe("R_0603_1608Metric_102");
    const c = generateModel("Resistor_SMD:R_0603_1608Metric", r0603, { value: "4k7" });
    expect(c.name).toBe("R_0603_1608Metric_472");
    expect(c.step).not.toBe(a.step);
    expect(generateModel("Resistor_SMD:R_0603_1608Metric", r0603).name).toBe("R_0603_1608Metric");
  });

  it("leaves small resistors and ceramic caps unmarked, saying so", () => {
    const r0402 = fp("R_0402_1005Metric", [pad("1", -0.51, 0, 0.54, 0.64), pad("2", 0.51, 0, 0.54, 0.64)]);
    const g = generateModel("Resistor_SMD:R_0402_1005Metric", r0402, { value: "1k" });
    expect(g.name).toBe("R_0402_1005Metric");
    expect(g.notes.join(" ")).toMatch(/usually unmarked/);
    const cap = generateModel("Capacitor_SMD:C_0603_1608Metric", fp("C_0603_1608Metric", r0603.pads), { value: "100n" });
    expect(cap.name).toBe("C_0603_1608Metric");
    expect(cap.notes.join(" ")).toMatch(/no printed value/);
  });

  it("refuses what it doesn't cover, naming the families", () => {
    expect(() => generateModel("Package_TO_SOT_SMD:SOT-23", fp("SOT-23", []))).toThrow(/No Zhinü generator covers .*pin-header/);
  });

  it("resistor codes and marking text", () => {
    expect(["1k", "10k", "47", "4R7", "1M", "1.02k"].map((v) => resistorCode(parseOhms(v)!))).toEqual(["102", "103", "470", "4R7", "105", "1021"]);
    expect(parseOhms("abc")).toBeUndefined();
    expect(markingText("100uF 16V")).toBe("100µF 16V");
    // Review b22-review-zhinu: a part number keeps its U.
    expect(markingText("ATMEGA328P-AU")).toBe("ATMEGA328P-AU");
    expect(markingText("LM358U")).toBe("LM358U");
    expect(markingText("4.7u")).toBe("4.7µ");
    expect(markingText("ne555")).toBe("NE555");
    expect(markingText("USB")).toBe("USB");
  });

  it("review b22-review-zhinu: m is milli (a 100m shunt), R10 is 0.1 Ω; a given height is what the check expects; an unknown colour is refused", () => {
    expect(parseOhms("100m")).toBeCloseTo(0.1);
    expect(parseOhms("R10")).toBeCloseTo(0.1);
    expect(parseOhms("2M2")).toBe(2.2e6);
    expect(resistorCode(0.1)).toBe("0R1");
    const soic = fp("SOIC-8_3.9x4.9mm_P1.27mm", [1, 2, 3, 4].flatMap((k) => [pad(`${k}`, -2.475, -1.905 + (k - 1) * 1.27, 1.95, 0.6), pad(`${9 - k}`, 2.475, -1.905 + (k - 1) * 1.27, 1.95, 0.6)]), { x0: -3.7, y0: -2.7, x1: 3.7, y1: 2.7 });
    const g = generateModel("Package_SO:SOIC-8_3.9x4.9mm_P1.27mm", soic, { height: 1.25 });
    const z = g.dimensions.find((d) => d.along === "z")!;
    expect(z.min).toBeLessThanOrEqual(1.25);
    expect(z.max).toBeGreaterThanOrEqual(1.25);
    expect(() => generateModel("LED_SMD:LED_0603_1608Metric", r0603, { colour: "purple" as never })).toThrow(/colour is one of/);
  });
});
