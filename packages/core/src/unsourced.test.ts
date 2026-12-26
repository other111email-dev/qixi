import { expect, it } from "vitest";
import type { Project } from "./model.ts";
import { isUnsourcedText, unsourcedSupplies, unsourcedText } from "./unsourced.ts";

const lib = (power: string, pins: [string, string][]) => ({ power, pins: pins.map(([number, type]) => ({ number, type })) });
const project = {
  sheets: { a: {
    symbols: [{ uuid: "p", libId: "VCC", fields: { Value: "VCC" } }, { uuid: "g", libId: "GND", fields: { Value: "GND" } }, { uuid: "u", libId: "IC", fields: { Value: "x" } }, { uuid: "l", libId: "REG", fields: { Value: "y" } }],
    libSymbols: { VCC: lib("global", [["1", "power_in"]]), GND: lib("global", [["1", "power_in"]]), IC: lib("none", [["8", "power_in"], ["4", "power_in"]]), REG: lib("none", [["2", "power_out"]]) },
  } },
} as unknown as Project;
const x = (name: string, symbolId: string, pin: string, node: string) => ({ name, symbolId, pins: [{ pin, port: "p", node }, { pin: "4", port: "n", node: "0" }] });
const dead = (circuit: string, elements: ReturnType<typeof x>[] = [], more: string[] = []) => unsourcedSupplies(project, { circuit, elements, nodes: { VCC: "VCC", GND: "0", IN: "IN" } } as never, more);

it("a rail with only loads on it, tied or not, has no source", () => {
  expect(dead("R1 VCC 0 10k")).toEqual(["VCC"]);
  expect(dead("C1 VCC 0 1u\nR_ZHINU_DC1 VCC 0 1G")).toEqual(["VCC"]);
  expect(dead("XU1 VCC 0 opamp", [x("XU1", "u", "8", "VCC")])).toEqual(["VCC"]);
  expect(dead("R1 VCC 0 10k", [], [".control\nlet v = v(VCC)\nprint VCC\n.endc"])).toEqual(["VCC"]);
});
it("one with a source, also through a part, in the test or from a part that may give one, isn't named", () => {
  expect(dead("V1 VCC 0 5")).toEqual([]);
  expect(dead("V1 IN 0 5\nD1 IN VCC dmod")).toEqual([]);
  expect(dead("R1 VCC 0 10k", [], ["VT VCC 0 DC 5"])).toEqual([]);
  expect(dead("XU2 VCC 0 reg", [x("XU2", "l", "2", "VCC")])).toEqual([]);
  expect(dead("XU3 VCC 0 device")).toEqual([]);
  expect(dead("R1 IN 0 1k")).toEqual([]);
});
it("the sentence is known again", () => expect(isUnsourcedText(unsourcedText(["VCC", "+5V"]))).toBe(true));
