/** Dry run 2's G44 (D0409): a box symbol's pins take pad numbers (A9, B12, …) so a cell matches its footprint. */
import { nportCell } from "@zhinu/core";
import { expect, it } from "vitest";
import { portsFromList, withPadNumbers } from "./part-libraries.ts";

it("box pins numbered by the pads given, the rest by their place; a number twice is an error", () => {
  const list = [{ name: "VBUS", number: "A9" }, { name: "GND", number: "A12" }, { name: "CC1", number: "A5" }, { name: "SHIELD" }];
  const box = nportCell(portsFromList(list), { name: "USB-C" }).symbol;
  const pins = withPadNumbers(box.pins, list);
  expect(Object.fromEntries(pins.map((p) => [p.name, p.number]))).toEqual({ VBUS: "A9", GND: "A12", CC1: "A5", SHIELD: "4" });
  // Positions stay as drawn.
  expect(pins.map((p) => p.at)).toEqual(box.pins.map((p) => p.at));
  // Without numbers: unchanged.
  expect(withPadNumbers(box.pins, [{ name: "VBUS" }])).toBe(box.pins);
  expect(() => withPadNumbers(box.pins, [{ name: "A", number: "S1" }, { name: "B", number: "S1" }])).toThrow(/S1 is given twice/);
});
