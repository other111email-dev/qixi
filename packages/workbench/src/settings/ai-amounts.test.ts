import { parseAiAmount } from "@zhinu/core";
import { expect, it } from "vitest";
import { limitText } from "./ai-amounts.ts";

it("an amount stands in its box as something that may be typed there: 1.125 dollars as 1.1250", () => {
  expect(limitText(1.125, "$")).toBe("1.1250");
  expect(limitText(2, "$")).toBe("2.00");
  expect(limitText(undefined, "$")).toBe("");
  for (const n of [0.01, 0.125, 0.5, 1.125, 1.1255, 12.345, 999.999, 1000, 1234.125, 15]) expect(parseAiAmount(limitText(n, "$"), "$"), `$${n}`).toBe(n);
  for (const n of [1, 999, 1000, 1500, 1125, 12_350, 500_000, 1_125_000, 1_120_000, 2_000_000, 123_456_789]) expect(parseAiAmount(limitText(n, "tokens"), "tokens"), `${n} tokens`).toBe(n);
});
