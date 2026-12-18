import { describe, expect, it } from "vitest";
import { padExtent } from "./engine.ts";
import { parseSketch, profileOf, rectangleSketch } from "./sketch.ts";

// A slot (stadium): two 30 mm lines 10 mm apart, joined by half circles of radius 5.
export const slot = parseSketch({
  id: "slot",
  elements: [
    { id: "lower", type: "line", from: [0, -5], to: [30, -5] },
    { id: "rightEnd", type: "arc", from: [30, -5], to: [30, 5], center: [30, 0] },
    { id: "upper", type: "line", from: [30, 5], to: [0, 5] },
    { id: "leftEnd", type: "arc", from: [0, 5], to: [0, -5], center: [0, 0] },
  ],
});

describe("sketch profiles (Niulang D0028)", () => {
  it("a rectangle with a hole: one region, the hole clockwise, net area by hand", () => {
    const p = profileOf(rectangleSketch({ id: "r", width: 40, height: 30, holes: [{ center: [20, 15], diameter: 10 }] }));
    expect(p.regions).toHaveLength(1);
    expect(p.regions[0]!.holes).toHaveLength(1);
    expect(p.regions[0]!.outer.signedArea).toBeCloseTo(1200, 9);
    expect(p.regions[0]!.holes[0]!.signedArea).toBeCloseTo(-25 * Math.PI, 9);
    expect(p.area).toBeCloseTo(1200 - 25 * Math.PI, 9);
    expect(p.regions[0]!.outer.perimeter).toBeCloseTo(140, 9);
  });

  it("arcs: a slot's area and perimeter", () => {
    const p = profileOf(slot);
    expect(p.area).toBeCloseTo(300 + 25 * Math.PI, 9);
    expect(p.loops[0]!.perimeter).toBeCloseTo(60 + 10 * Math.PI, 9);
  });

  it("orients a clockwise outline counter-clockwise, and reads elements in any order and direction", () => {
    const p = profileOf(parseSketch({
      id: "cw",
      elements: [
        { id: "a", type: "line", from: [0, 0], to: [0, 10] },
        { id: "c", type: "line", from: [10, 10], to: [10, 0] },
        { id: "b", type: "line", from: [0, 10], to: [10, 10] },
        { id: "d", type: "line", from: [0, 0], to: [10, 0] },
      ],
    }));
    expect(p.area).toBeCloseTo(100, 9);
    expect(p.loops[0]!.steps.map((s) => s.element)).toHaveLength(4);
  });

  it("bullseye nesting: material in a hole is a second region", () => {
    const sk = rectangleSketch({ id: "n", width: 100, height: 100, holes: [{ center: [50, 50], diameter: 60 }, { center: [50, 50], diameter: 20 }] });
    const p = profileOf(sk);
    expect(p.regions).toHaveLength(2);
    expect(p.area).toBeCloseTo(10000 - 900 * Math.PI + 100 * Math.PI, 6);
  });

  it("says what's wrong with a bad sketch", () => {
    const open = parseSketch({ id: "o", elements: [{ id: "a", type: "line", from: [0, 0], to: [10, 0] }, { id: "b", type: "line", from: [10, 0], to: [10, 10] }] });
    expect(() => profileOf(open)).toThrow(/isn't closed/);
    const crossing = rectangleSketch({ id: "x", width: 10, height: 10, holes: [{ center: [10, 5], diameter: 4 }] });
    expect(() => profileOf(crossing)).toThrow(/cross/);
    expect(() => parseSketch({ id: "v", schemaVersion: 7, elements: [] })).toThrow(/schemaVersion 7/);
    expect(() => profileOf(parseSketch({ id: "a", elements: [{ id: "a", type: "arc", from: [1, 0], to: [0, 2], center: [0, 0] }] }))).toThrow(/same distance/);
  });
});

describe("pad extent (FreeCAD's FeatureExtrude::buildExtrusion)", () => {
  it("one side, symmetric, two sides, and the zero-length error", () => {
    expect(padExtent({ length: 20 })).toEqual([0, 20]);
    expect(padExtent({ length: 20, sideType: "symmetric" })).toEqual([-10, 10]);
    expect(padExtent({ length: 20, length2: 5, sideType: "two-sides" })).toEqual([-5, 20]);
    expect(padExtent({ length: -4 })).toEqual([-4, 0]);
    expect(() => padExtent({ length: 0 })).toThrow("Cannot create a pad with a total length of zero.");
    expect(() => padExtent({ length: 5, length2: -5, sideType: "two-sides" })).toThrow(/total length of zero/);
  });
});
