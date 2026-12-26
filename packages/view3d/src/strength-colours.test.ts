import { describe, expect, it } from "vitest";
import { drawnLarger, scaleColour } from "./strength-colours.ts";

describe("the strength simulation's colours", () => {
  it("get lighter all the way up, and stop at the ends", () => {
    const light = (x: number) => { const [r, g, b] = scaleColour(x); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    for (let i = 1; i <= 20; i++) expect(light(i / 20)).toBeGreaterThan(light((i - 1) / 20));
    expect(scaleColour(3)).toEqual(scaleColour(1));
    expect(scaleColour(-1)).toEqual(scaleColour(0));
    expect(scaleColour(NaN)).toEqual(scaleColour(0));
  });
  it("movement is drawn a round number of times larger, never smaller", () => {
    expect(drawnLarger(0.2, 100)).toBe(20);
    expect(drawnLarger(0.0013, 100)).toBe(2000);
    expect(drawnLarger(30, 100)).toBe(1);
    expect(drawnLarger(0, 100)).toBe(1);
  });
});
