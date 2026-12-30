import type { SliceLayers } from "@niulang/core";
import { describe, expect, it } from "vitest";
import { along, spaceBox } from "./slice-scene.ts";

/** Two stretches on the first layer with travel between them, one on the second. x0 y0 x1 y1, middle, height, width, kind. */
const s = {
  data: new Float32Array([0, 0, 10, 0, 0.1, 0.2, 0.4, 0, 10, 10, 20, 10, 0.1, 0.2, 0.4, 0, 0, 0, 10, 0, 0.3, 0.2, 0.4, 0]),
  ends: [2, 3], times: new Float32Array([0, 0.25, 0.75, 1, 0.5, 1]),
};
const at = (layer: number, f: number) => { const a = along(s, layer, f); return { ...a, at: a.at.map((v) => +v.toFixed(3)) }; };
describe("through a slice", () => {
  it("laying, travelling, and at the layer's end", () => {
    expect(at(1, 0.125)).toEqual({ done: 0, part: 0.5, at: [5, 0, 0.2] });
    expect(at(1, 0.5)).toEqual({ done: 1, part: 0, at: [10, 5, 0.2] });
    expect(at(1, 1)).toEqual({ done: 2, part: 0, at: [20, 10, 0.2] });
  });
  it("another layer: everything under it is there, and the nozzle comes from where that ended", () => {
    expect(at(2, 0)).toEqual({ done: 2, part: 0, at: [20, 10, 0.4] });
    expect(at(2, 0.75)).toEqual({ done: 2, part: 0.5, at: [5, 0, 0.4] });
    expect(at(2, 1)).toEqual({ done: 3, part: 0, at: [10, 0, 0.4] });
  });
});
describe("the printer's space", () => {
  const bed: SliceLayers["bed"] = { x: 200, y: 100, z: 300, round: false, middle: false };
  it("from its corner, or round its middle", () => {
    expect(spaceBox(bed, [1, 2, 3])).toEqual({ min: [1, 2, 3], max: [201, 102, 303] });
    expect(spaceBox({ ...bed, middle: true }, [1, 2, 3])).toEqual({ min: [-99, -48, 3], max: [101, 52, 303] });
  });
});
