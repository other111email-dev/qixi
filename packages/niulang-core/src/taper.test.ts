import { describe, expect, it } from "vitest";
import { parseSketch, rectangleSketch, type Sketch } from "./sketch.ts";
import { taperRoom } from "./taper.ts";

const sk = (elements: unknown[]): Sketch => parseSketch({ ...rectangleSketch({ id: "s", width: 1, height: 1 }), elements, constraints: [] });

describe("taperRoom (Niulang 0240)", () => {
  it("a rectangle can grow without end and shrink by half its narrow side", () => {
    const r = taperRoom(rectangleSketch({ id: "s", width: 40, height: 10 }));
    expect(r.out).toBeUndefined();
    expect(r.in!.offset).toBeCloseTo(5, 5);
    expect(r.in!.elements).toHaveLength(2); // the two short sides disappear
  });
  it("a circle shrinks to its middle; a hole goes the way the outline goes, and closes", () => {
    expect(taperRoom(sk([{ id: "c", type: "circle", center: [3, 4], radius: 6 }])).in!.offset).toBeCloseTo(6, 5);
    const plate = taperRoom(rectangleSketch({ id: "s", width: 40, height: 40, holes: [{ center: [20, 20], diameter: 10 }] }));
    expect(plate.out).toBeUndefined(); // the wall between them keeps its width
    expect(plate.in!.offset).toBeCloseTo(5, 5); // the hole closes
    expect(plate.in!.elements).toEqual(plate.holes);
  });
  it("a notch closes as its sides grow; rounded corners shrink with their radius", () => {
    const p = [[0, 0], [30, 0], [30, 20], [20, 20], [20, 10], [10, 10], [10, 20], [0, 20]];
    const l = taperRoom(sk(p.map((a, i) => ({ id: `l${i}`, type: "line", from: a, to: p[(i + 1) % 8] }))));
    expect(l.out!.offset).toBeCloseTo(5, 4);
    expect(l.in!.offset).toBeCloseTo(5, 4);
    const slot = taperRoom(sk([
      { id: "a", type: "line", from: [0, -4], to: [20, -4] }, { id: "b", type: "arc", from: [20, -4], to: [20, 4], center: [20, 0], ccw: true },
      { id: "c", type: "line", from: [20, 4], to: [0, 4] }, { id: "d", type: "arc", from: [0, 4], to: [0, -4], center: [0, 0], ccw: true },
    ]));
    expect(slot.out).toBeUndefined();
    expect(slot.in!.offset).toBeCloseTo(4, 5);
  });
  it("refuses a spline, naming it", () => {
    expect(() => taperRoom(sk([{ id: "sp", type: "spline", from: [0, 0], to: [10, 0], poles: [[5, 8]] }, { id: "l", type: "line", from: [10, 0], to: [0, 0] }]))).toThrow(/sp is a spline/);
  });
});
