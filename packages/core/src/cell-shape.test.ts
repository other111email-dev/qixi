/** A part's own shape on its pads (Q0593): as drawn, fitted to pads or holes, or nowhere. Shapes are made of boxes here. */
import { describe, expect, it } from "vitest";
import { SHAPE_AS_DRAWN, padsToMeet, shapeFitText, shapeOnFootprint } from "./cell-shape.ts";
import type { FootprintPad } from "./footprints.ts";
import { applyMat4, footprintModelMatrix, type Mat4 } from "./model3d.ts";
import type { Model3dMesh } from "./model-records.ts";

type Box = [x0: number, y0: number, z0: number, x1: number, y1: number, z1: number];
const box = ([x0, y0, z0, x1, y1, z1]: Box): Model3dMesh => ({
  positions: [x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1],
  index: [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7],
});
const through = (m: Mat4, meshes: Model3dMesh[]) => meshes.map((g) => {
  const out: number[] = [];
  for (let k = 0; k < g.positions.length; k += 3) { const p = applyMat4(m, { x: g.positions[k]!, y: g.positions[k + 1]!, z: g.positions[k + 2]! }); out.push(p.x, p.y, p.z); }
  return { ...g, positions: out };
});
const pad = (number: string, x: number, y: number, w: number, h: number, more: Partial<FootprintPad> = {}): FootprintPad => ({ number, type: "smd", shape: "rect", x, y, w, h, angle: 0, layers: ["F.Cu"], drill: 0, copper: true, ...more });
const hole = (number: string, x: number, y: number, drill = 1) => pad(number, x, y, drill + 0.7, drill + 0.7, { type: "thru_hole", drill });
const near = (a: { x: number; y: number; z: number }, b: [number, number, number], d = 0.06) => { expect(a.x).toBeCloseTo(b[0], 1); expect(Math.abs(a.y - b[1])).toBeLessThan(d); expect(Math.abs(a.z - b[2])).toBeLessThan(d); };

// Three feet, one alone at the top: only one way round fits. Footprint y is down, the shape's y is up.
const sot = { pads: [pad("1", -0.95, 1, 0.8, 0.9), pad("2", 0.95, 1, 0.8, 0.9), pad("3", 0, -1, 0.8, 0.9)] };
const sotShape = [box([-1.15, -1.2, 0, -0.75, -0.8, 0.15]), box([0.75, -1.2, 0, 1.15, -0.8, 0.15]), box([-0.2, 0.8, 0, 0.2, 1.2, 0.15]), box([-1.45, -0.65, 0.12, 1.45, 0.65, 1.1])];

describe("a part's own shape on its footprint", () => {
  it("drawn on the footprint's origin: used as drawn", () => {
    expect(shapeOnFootprint(sotShape, sot)).toEqual({ placement: SHAPE_AS_DRAWN, how: "as-drawn", pads: { on: 3, total: 3 }, alike: 0 });
  });

  it("a maker's file lying on its back, off centre: turned and moved onto the pads, the one way that fits", () => {
    const there = footprintModelMatrix({ offset: { x: 12, y: -7, z: 3 }, rotate: { x: 90, y: 0, z: 90 }, scale: { x: 1, y: 1, z: 1 } });
    const lying = through(there, sotShape), fit = shapeOnFootprint(lying, sot)!;
    expect(fit).toMatchObject({ how: "fitted", pads: { on: 3, total: 3 }, alike: 0 });
    // Every corner back where it was drawn.
    const back = through(footprintModelMatrix(fit.placement), lying);
    sotShape.forEach((g, i) => { for (let k = 0; k < g.positions.length; k += 3) near({ x: back[i]!.positions[k]!, y: back[i]!.positions[k + 1]!, z: back[i]!.positions[k + 2]! }, [g.positions[k]!, g.positions[k + 1]!, g.positions[k + 2]!]); });
    expect(shapeFitText(fit)).toMatch(/worked out/);
  });

  it("pins go in their holes and the body sits on the board, its pegs of other lengths with them", () => {
    const fp = { pads: [hole("1", 0, 0), hole("2", 2.54, 0), hole("3", 5.08, 0), pad("", 2.54, 3, 1.6, 1.6, { type: "np_thru_hole", drill: 1.6, copper: false })] };
    const shape = [...[0, 2.54, 5.08].map((x) => box([x - 0.3, -0.3, -3, x + 0.3, 0.3, 1])), box([2.04, -3.5, -2.6, 3.04, -2.5, 1]), box([-2, -4, 0, 7, 1, 8])];
    expect(shapeOnFootprint(shape, fp)).toMatchObject({ how: "as-drawn", pads: { on: 3, total: 3 } });
    const fit = shapeOnFootprint(through(footprintModelMatrix({ offset: { x: 1, y: 2, z: 5 }, rotate: { x: 0, y: 0, z: 90 }, scale: { x: 1, y: 1, z: 1 } }), shape), fp)!;
    expect(fit).toMatchObject({ how: "fitted", pads: { on: 3, total: 3 }, alike: 0, placement: { rotate: { x: 0, y: 0, z: 270 } } });
    expect(Math.abs(fit.placement.offset.z + 5)).toBeLessThan(0.06);
  });

  it("a two-pad chip stood on its end: laid flat, and it says the other way round fits as well", () => {
    const chip = [box([-0.8, -0.4, 0, -0.5, 0.4, 0.45]), box([0.5, -0.4, 0, 0.8, 0.4, 0.45]), box([-0.5, -0.4, 0.02, 0.5, 0.4, 0.43])];
    const fp = { pads: [pad("1", -0.75, 0, 0.8, 0.95), pad("2", 0.75, 0, 0.8, 0.95)] };
    const fit = shapeOnFootprint(through(footprintModelMatrix({ offset: { x: 4, y: 0, z: 0 }, rotate: { x: 90, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } }), chip), fp)!;
    expect(fit.pads).toEqual({ on: 2, total: 2 });
    expect(fit.alike).toBeGreaterThanOrEqual(1);
    const back = through(footprintModelMatrix(fit.placement), through(footprintModelMatrix({ offset: { x: 4, y: 0, z: 0 }, rotate: { x: 90, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } }), chip));
    expect(Math.max(...back.flatMap((g) => [...(g.positions as number[])].filter((_, k) => k % 3 === 2)))).toBeCloseTo(0.45, 1);
  });

  it("a foot wider than its pad has no corner on it and still meets it", () => {
    expect(shapeOnFootprint([box([-5, -5, 0, 5, 5, 2])], { pads: [pad("1", 0, 0, 4, 4)] })).toMatchObject({ how: "as-drawn", pads: { on: 1, total: 1 } });
  });

  it("another part's shape meets too few pads: nowhere", () => {
    const many = { pads: Array.from({ length: 16 }, (_, i) => pad(String(i + 1), i < 8 ? -5 : 5, (i % 8) * 1.27 - 4.445, 1.5, 0.6)) };
    expect(shapeOnFootprint([box([-0.5, -0.5, 0, 0.5, 0.5, 1])], many)).toBeUndefined();
    expect(shapeOnFootprint([], many)).toBeUndefined();
  });

  it("a placement somebody set is kept, its pads counted", () => {
    const set = { ...SHAPE_AS_DRAWN, offset: { x: 40, y: 0, z: 0 } };
    expect(shapeOnFootprint(sotShape, sot, set)).toEqual({ placement: set, how: "set", pads: { on: 0, total: 3 }, alike: 0 });
  });

  it("the vias under a heat pad don't count as pads of their own", () => {
    const fp = { pads: [pad("9", 0, 0, 3, 3), hole("9", -1, -1, 0.3), hole("9", 1, 1, 0.3), pad("1", -4, 0, 1, 1)] };
    expect(padsToMeet(fp).map((p) => `${p.number}@${p.x}`)).toEqual(["9@0", "1@-4"]);
  });

  it("a grid of balls off centre: stands on its balls, not on its lid", () => {
    const at = Array.from({ length: 144 }, (_, i) => [(i % 12) - 5.5, Math.floor(i / 12) - 5.5] as const);
    const fit = shapeOnFootprint([...at.map(([x, y]) => box([x + 4.85, y - 0.15, 0, x + 5.15, y + 0.15, 0.4])), box([-1, -6, 0.4, 11, 6, 1.4])], { pads: at.map(([x, y], i) => pad(`${i}`, x, y, 0.5, 0.5)) })!;
    expect(fit).toMatchObject({ how: "fitted", pads: { on: 144, total: 144 }, placement: { offset: { x: -5, y: 0, z: 0 }, rotate: { x: 0, y: 0 } } });
  });

  it("a shape of half a million points is fitted in a moment", () => {
    const n = 500_000, positions = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) { positions[3 * i] = Math.sin(i) * 10 + 30; positions[3 * i + 1] = Math.cos(i * 1.7) * 10; positions[3 * i + 2] = (i % 1000) / 100; }
    const t = Date.now();
    shapeOnFootprint([{ positions }, ...sotShape], sot);
    expect(Date.now() - t).toBeLessThan(5000);
  });
});
