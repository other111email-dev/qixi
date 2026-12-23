/**
 * The ISO 286 table (Niulang 0246), checked against a second source: rows of the limit charts of Simply Bearings' ISO 286
 * page (read 2026-12-23), sizes "over 6 to 10" up to "over 315 to 400" mm, µm as upper/lower. The whole charts (790 cells) and FreeCAD
 * 26.3.0's TaskHoleShaftFit.py (500 cells) were compared once with a script. Where they differ from the standard's own
 * tables, those rule (`DIFFER`, and FreeCAD's n6 above 160 mm, whose list there has two entries too few).
 */
import { describe, expect, it } from "vitest";
import { iso286, parseFit } from "./iso286.ts";

const SIZES = [10, 18, 30, 50, 80, 120, 180, 250, 315, 400];
const CHART: Record<string, string> = {
  H7: "15/0 18/0 21/0 25/0 30/0 35/0 40/0 46/0 52/0 57/0",
  H8: "22/0 27/0 33/0 39/0 46/0 54/0 63/0 72/0 81/0 89/0",
  g6: "-5/-14 -6/-17 -7/-20 -9/-25 -10/-29 -12/-34 -14/-39 -15/-44 -17/-49 -18/-54",
  f7: "-13/-28 -16/-34 -20/-41 -25/-50 -30/-60 -36/-71 -43/-83 -50/-96 -56/-108 -62/-119",
  h6: "0/-9 0/-11 0/-13 0/-16 0/-19 0/-22 0/-25 0/-29 0/-32 0/-36",
  k6: "10/1 12/1 15/2 18/2 21/2 25/3 28/3 33/4 36/4 40/4",
  p6: "24/15 29/18 35/22 42/26 51/32 59/37 68/43 79/50 88/56 98/62",
};
const um = (size: number, c: string) => {
  const r = iso286(size, c);
  if ("why" in r) throw new Error(r.why);
  return [r.upper, r.lower].map((x) => Math.round(x * 1e4) / 10 + 0);
};

describe("ISO 286 limits", () => {
  it("agree with a second source", () => {
    for (const [c, row] of Object.entries(CHART)) row.split(" ").forEach((cell, i) => expect([c, SIZES[i], ...um(SIZES[i]!, c)]).toEqual([c, SIZES[i], ...cell.split("/").map((x) => Number(x) + 0)]));
  });
  it("where the second source differs, the standard's own numbers hold together", () => {
    // The chart has f6 -43/-48 (IT6 is 25), E7 185/125 (IT7 is 57), K6 2/-6 (IT6 is 9).
    expect(um(180, "f6")).toEqual([-43, -68]);
    expect(um(400, "E7")).toEqual([182, 125]);
    expect(um(10, "K6")).toEqual([2, -7]);
    // FreeCAD's n6 has 60/35 there: that is 200 to 250 mm's.
    expect(um(180, "n6")).toEqual([52, 27]);
  });
  it("Δ is the step from one grade to the next, in every size above 3 mm", () => {
    for (const size of [...SIZES, 6, 500]) for (let g = 3; g <= 7; g++) {
      const it = (n: number) => um(size, `H${n}`)[0]!;
      expect(um(size, `P${g}`)[0]).toBeCloseTo(-um(size, "p6")[1]! + it(g) - it(g - 1), 6);
    }
  });
  it("sizes take the step they are in, its top included", () => {
    expect(um(8, "H7")).toEqual([15, 0]);
    expect(um(10, "H7")).toEqual([15, 0]);
    expect(um(10.001, "H7")).toEqual([18, 0]);
    expect(um(140, "r6")).toEqual([88, 63]);
    expect(um(141, "r6")).toEqual([90, 65]);
    expect(um(280, "M6")).toEqual([-9, -41]);
    expect(um(20, "JS7")).toEqual([10.5, -10.5]);
  });
  it("gives no answer outside the table, in words", () => {
    for (const [s, c] of [[501, "H7"], [0, "H7"], [-3, "H7"], [20, "t6"], [12, "v6"], [100, "cd8"], [20, "K9"], [50, "j8"], [0.8, "a11"], [1, "H14"], [20, "N1"]] as const) expect(iso286(s, c)).toHaveProperty("why");
    for (const c of ["H", "7", "H0", "H19", "H07", "Hg7", "i7", "L7", ""]) expect(parseFit(c)).toBeUndefined();
  });
});
