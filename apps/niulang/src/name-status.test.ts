import type { FaceFit } from "@niulang/core";
import { describe, expect, it } from "vitest";
import { nameStatus, oneSurface } from "./name-status.ts";

const flat = (x: number, z: number): FaceFit => ({ index: 0, surface: "plane", area: 10, centroid: [x, 0, z], normal: [0, 0, 1], bbox: [[x, 0, z], [x, 0, z]] });
const round = (x: number, radius = 2, z = 0): FaceFit => ({ index: 0, surface: "cylinder", area: 10, centroid: [x + 1, 0, z], axis: [0, 0, 1], radius, axisPoint: [x, 0, z], span: [0, 5], bbox: [[x, 0, z], [x, 0, z]] });
const top = (o: object) => ({ ref: { name: "Top" }, matters: true, pieces: [], ...o });

describe("the names in the line over the feature tree", () => {
  it("pieces count as one surface in one plane at one height, or round one axis", () => {
    expect(oneSurface([flat(0, 10), flat(8, 10)])).toBe(true);
    expect(oneSurface([flat(0, 10), flat(8, 4)])).toBe(false);
    expect(oneSurface([round(0), round(0, 2, 9)])).toBe(true);
    expect(oneSurface([round(0), round(6)])).toBe(false);
    expect(oneSurface([round(0), round(0, 3)])).toBe(false);
    expect(oneSurface([flat(0, 10), round(0)])).toBe(false);
  });
  it("a real split and a lost name are said when somebody relies on them, and only then", () => {
    const split = [flat(0, 10), flat(8, 4)], lost = { ref: { name: "Side", lost: true } };
    expect(nameStatus([top({ pieces: split }), top(lost)])).toEqual(["Top split into 2", "1 name lost"]);
    expect(nameStatus([top({ pieces: split, matters: false }), top({ ...lost, matters: false })])).toEqual([]);
    expect(nameStatus([top({ pieces: [flat(0, 10), flat(8, 10)] })])).toEqual([]);
  });
});
