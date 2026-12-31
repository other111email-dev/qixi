import { expect, it } from "vitest";
import { type PlacePick, placePick } from "./place-pick.ts";

it("a pick is one window's, once, and not long after", () => {
  const pick = { symbol: { name: "R" } } as unknown as PlacePick;
  placePick.give("b", pick, 0);
  expect(placePick.take("a", 1)).toBeUndefined();
  expect(placePick.take("b", 1)).toBe(pick);
  expect(placePick.take("b", 2)).toBeUndefined();
  placePick.give("b", pick, 0);
  expect(placePick.take("b", 31_000)).toBeUndefined();
  expect(placePick.take("b", 1)).toBeUndefined();
});
