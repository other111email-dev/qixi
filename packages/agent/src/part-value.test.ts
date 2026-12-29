/** A value that only repeats the part's name is taken as not given for a list of words, never for anything electrical (Q0210). */
import { expect, it } from "vitest";
import { nameAsValue } from "./part-value.ts";

const cell = (name: string, choices: string[], unit?: string) =>
  ({ name, kind: "part", parameters: { value: { choices, default: choices[0], ...(unit ? { unit } : {}) } } }) as unknown as Parameters<typeof nameAsValue>[0];

it("fills in a colour, and no voltage or resistance, with or without a unit", () => {
  expect(nameAsValue(cell("LED", ["red", "green"]), "led")).toContain("red, the default");
  expect(nameAsValue(cell("LDO", ["3.3V", "5V"]), "LDO")).toBeUndefined();
  expect(nameAsValue(cell("R", ["330", "1k"], "Ω"), "R")).toBeUndefined();
  expect(nameAsValue(cell("LED", ["red", "green"]), "purple")).toBeUndefined();
});
