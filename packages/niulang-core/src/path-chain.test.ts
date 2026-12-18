/** Chains of sketch elements for patterns along a curve and ribs (Niulang D0170, D0171). */
import { describe, expect, it } from "vitest";
import { chainEnds, chainOf, chainPlaces } from "./path-chain.ts";
import type { ProfileElement } from "./sketch.ts";

const line = (id: string, from: [number, number], to: [number, number]): ProfileElement => ({ id, type: "line", from, to, construction: false });

describe("path chains", () => {
  it("orders elements end to end, turning the ones listed backwards", () => {
    const c = chainOf([line("a", [10, 0], [0, 0]), line("b", [10, 0], [10, 10]), line("c", [20, 10], [10, 10])]);
    expect(c.map((p) => `${p.element.id}${p.reversed ? "←" : "→"}`)).toEqual(["a←", "b→", "c←"]);
    expect(() => chainOf([line("a", [0, 0], [1, 0]), line("b", [5, 5], [6, 5])])).toThrow(/join end to end/);
  });
  it("places copies evenly by length, the last at the end of an open path; tangents exact on an arc", () => {
    const p = chainPlaces([line("a", [0, 0], [10, 0]), line("b", [10, 0], [10, 10])], 3);
    expect(p.map((x) => x.at)).toEqual([[0, 0], [10, 0], [10, 10]]);
    expect(p[2]!.tangent).toEqual([0, 1]);
    const arc: ProfileElement = { id: "q", type: "arc", from: [10, 0], to: [0, 10], center: [0, 0], ccw: true, construction: false };
    const q = chainPlaces([arc], 2);
    expect(q[1]!.at[0]).toBeCloseTo(0, 9);
    expect(q[1]!.tangent[0]).toBeCloseTo(-1, 12);
    expect(q[0]!.tangent[1]).toBeCloseTo(1, 12);
  });
  it("a closed loop spreads copies round it with the last short of the start; ends point outwards", () => {
    const circle: ProfileElement = { id: "o", type: "circle", center: [0, 0], radius: 10, construction: false };
    const p = chainPlaces([circle], 4);
    expect(p[2]!.at[0]).toBeCloseTo(-10, 6);
    const e = chainEnds([line("a", [0, 0], [10, 0])]);
    expect(e).toMatchObject({ start: [0, 0], startOut: [-1, -0], end: [10, 0], endOut: [1, 0], closed: false });
  });
});
