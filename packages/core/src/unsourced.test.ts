import { expect, it } from "vitest";
import type { Project } from "./model.ts";
import type { RawPlot } from "./sim-raw.ts";
import { isUnsourcedText, railLevel, unfedRails, unsourcedText } from "./unsourced.ts";

const lib = (power: string) => ({ power, pins: [] });
const project = (rail: string) => ({ sheets: { a: { symbols: [{ uuid: "p", libId: rail, fields: { Value: rail } }], libSymbols: { [rail]: lib("global") } } } }) as unknown as Project;
const fed = (circuit: string, more: string[] = [], rail = "VCC") => !unfedRails(project(rail), { circuit, nodes: { [rail]: rail, GND: "0" } }, more).length;

it("only loads on the rail, tied or not: nothing feeds it", () => {
  expect(fed("R1 VCC 0 10k")).toBe(false);
  expect(fed("R1 VCC 0 10k", ['.include "../../circuit.cir"\n.op'])).toBe(false);
  expect(fed("D1 VCC a led\nR1 a 0 1k\nR_ZHINU_DC1 VCC 0 1G\n.model led D(is=1n)")).toBe(false);
  expect(fed("R1 VCC 0 10k\nR2 IN 0 1k\nV1 IN 0 5")).toBe(false);
});
it.each([
  ["a source", "V1 VCC 0 5", []],
  ["a source through a node only the test names", "R1 VCC 0 1k", ["V1 sup 0 5\nRs sup VCC 0.1"]],
  ["coupled inductors and a diode", "R1 VCC 0 1k", ["V1 p 0 SIN(0 10 1k)\nL1 p 0 1m\nL2 s 0 1m\nK1 L1 L2 0.99\nD1 s VCC dm\n.model dm D"]],
  ["a capacitor with a start voltage", "C1 VCC 0 1u IC=5\nR1 VCC 0 1Meg", []],
  ["a charge pump", "R1 VCC 0 1Meg", ["V1 clk 0 PULSE(0 5 0 1u 1u 1m 2m)\nC1 clk a 1u\nD1 0 a dm\nD2 a VCC dm\nC2 VCC 0 1u\n.model dm D"]],
  ["an included file", "R1 VCC 0 1k", [".include supply.cir"]],
  [".ic", "R1 VCC 0 1k", [".ic v(VCC)=5"]],
  ["a subcircuit", "R1 VCC 0 1k\nXU1 VCC 0 reg", []],
  ["a script", "R1 VCC 0 1k", [".control\nalter r1 5\n.endc"]],
])("%s could feed it: nothing is said", (_what, circuit, more) => expect(fed(circuit, more)).toBe(true));
it("a ground by another name is no supply", () => {
  for (const g of ["GNDA", "AGND", "VSS", "Earth", "0V"]) expect(fed(`C1 ${g} IN 1u\nR1 ${g} 0 1`, [], g)).toBe(true);
});
it("the results decide: 0 V all the time, any voltage at all, or nothing kept", () => {
  const plot = (values: number[], more: Partial<RawPlot> = {}) => ({ title: "", plotname: "Transient Analysis", complex: false, points: values.length, vectors: [{ name: "v(vcc)", type: "voltage", real: values }], ...more }) as RawPlot;
  expect(railLevel([plot([0, 1e-9, 0])], "vcc")).toBe("dead");
  expect(railLevel([plot([0, 0]), plot([0, 0.2, 0])], "vcc")).toBe("live");
  expect(railLevel([plot([0]), plot([NaN])], "vcc")).toBe("live");
  expect(railLevel([plot([0], { complex: true })], "vcc")).toBeUndefined();
  expect(railLevel([plot([0])], "vdd")).toBeUndefined();
});
it("the sentence is known again", () => expect(isUnsourcedText(unsourcedText(["VCC", "+5V"]))).toBe(true));
