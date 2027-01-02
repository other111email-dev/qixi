/** Plated slots and holes without copper in a written footprint (D0556), read back. */
import { expect, it } from "vitest";
import { parseFootprint } from "./footprint.ts";
import { writeFootprint } from "./footprint-writer.ts";

it("a slot, a round plated hole and a peg's hole come back as they were written", () => {
  const through = (number: string, x: number, h: number, drill: { w: number; h: number }) => ({ number, x, y: 0, w: 1.1, h, shape: "oval" as const, layers: ["*.Cu", "*.Mask"], drill });
  const text = writeFootprint({
    name: "T", description: "", tags: "", paste: [], lines: [], polys: [], courtyard: { x0: -4, y0: -2, x1: 4, y1: 2 }, text: { refY: -3, valueY: 3, fabSize: 1 },
    pads: [through("S1", -2, 1.9, { w: 0.6, h: 1.4 }), through("S2", 2, 1.1, { w: 0.6, h: 0.6 }), { number: "1", x: 0, y: 1, w: 0.3, h: 1, shape: "rect", layers: ["F.Cu", "F.Mask", "F.Paste"] }], holes: [{ x: 0, y: -1, d: 0.6 }],
  });
  expect(text.replace(/\s+/g, " ")).toMatch(/\(pad "S1" thru_hole oval \(at -2 0\) \(size 1\.1 1\.9\) \(drill oval 0\.6 1\.4\) \(layers "\*\.Cu" "\*\.Mask"\)/);
  expect(text.replace(/\s+/g, " ")).toMatch(/\(pad "" np_thru_hole circle \(at 0 -1\) \(size 0\.6 0\.6\) \(drill 0\.6\)/);
  const pads = parseFootprint(text)!.pads;
  expect(pads.filter((p) => p.number).map((p) => [p.number, p.type, p.x, p.w, p.h])).toEqual([["S1", "thru_hole", -2, 1.1, 1.9], ["S2", "thru_hole", 2, 1.1, 1.1], ["1", "smd", 0, 0.3, 1]]);
});
