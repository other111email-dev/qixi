/** Our exact calculation of long tracks over a plane, which FasterCap is compared with, against published formulas (D0535). */
import { expect, it } from "vitest";
import { coupledAtOne, microstripThick, tracksExactly } from "./published-cases.ts";

it("one track: Hammerstad & Jensen with their thickness correction, within 0.5 %", () => {
  for (const er of [1, 4.4]) for (const u of [0.5, 1, 2]) expect(tracksExactly(er, [[0, u]], 0.175)[0]![0]! / microstripThick(u, 0.175, er)).toBeCloseTo(1, 2);
});
it("two very thin ones: their formulas for coupled lines, within 2.5 %", () => {
  for (const g of [0.5, 1, 2]) {
    const c = tracksExactly(4.4, [[0, 1], [1 + g, 2 + g]], 0.001), f = coupledAtOne(g, 4.4);
    expect(Math.abs((c[0]![0]! + c[0]![1]!) / f.ground - 1)).toBeLessThan(0.025);
    expect(Math.abs(-c[0]![1]! / f.between - 1)).toBeLessThan(0.025);
  }
});
