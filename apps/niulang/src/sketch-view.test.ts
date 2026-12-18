/** Batch 14 item 8 (Niulang D0055): an under-constrained sketch always draws; the fit never makes a zoom of 0. */
import { describe, expect, it } from "vitest";
import { completeConstraints, editSketch, rectangleSketch, solveSketch } from "@niulang/core";
import { fitView, freedomOf, okView, sketchLines3d } from "./sketch-view.ts";

/** The demo cube's rectangle at 16, 4 and 0 degrees of freedom. */
function rectangles() {
  const bare = rectangleSketch({ id: "r", width: 20, height: 20 });
  const four = editSketch(bare, [
    ...(["bottom.end right.start", "right.end top.start", "top.end left.start", "left.end bottom.start"].map((p) => ({ op: "constrain" as const, constraint: { type: "coincident" as const, refs: p.split(" ") } }))),
    { op: "constrain", constraint: { type: "horizontal", refs: ["bottom"] } },
    { op: "constrain", constraint: { type: "horizontal", refs: ["top"] } },
    { op: "constrain", constraint: { type: "vertical", refs: ["left"] } },
    { op: "constrain", constraint: { type: "vertical", refs: ["right"] } },
  ]).sketch;
  const zero = completeConstraints(bare).sketch;
  return { 16: bare, 4: four, 0: zero } as const;
}

describe("the sketcher's fit (item 8)", () => {
  it("the cause: a 0 × 0 window gave zoom 0; now there is no fit until the window has a size", () => {
    const sk = rectangleSketch({ id: "r", width: 20, height: 20 });
    expect(fitView(sk, 0, 0)).toBeUndefined();
    expect(fitView(sk, 30, 400)).toBeUndefined(); // not laid out yet
    const v = fitView(sk, 800, 500)!;
    expect(v.scale).toBeGreaterThan(1);
    expect([v.cx, v.cy]).toEqual([10, 10]);
  });

  it("never accepts a zoom of 0 or not a number", () => {
    expect(okView({ cx: 0, cy: 0, scale: 0 })).toBeUndefined();
    expect(okView({ cx: 0, cy: 0, scale: Number.NaN })).toBeUndefined();
    expect(okView({ cx: Number.POSITIVE_INFINITY, cy: 0, scale: 3 })).toBeUndefined();
    expect(okView({ cx: 0, cy: 0, scale: 1e9 })!.scale).toBe(2000);
  });

  it("an empty sketch shows 80 × 60 mm around the origin; a point alone still gets a window", () => {
    expect(fitView({ elements: [] }, 900, 700)).toEqual({ cx: 30, cy: 20, scale: 10 });
    expect(fitView({ elements: [{ id: "p", type: "point", at: [5, 5] }] }, 600, 600)!.scale).toBeGreaterThan(0);
  });

  for (const free of [16, 4, 0] as const) {
    it(`a rectangle with ${free} free: solves, fits, and every element draws in 2D and on its plane in 3D`, () => {
      const sk = rectangles()[free];
      const r = solveSketch(sk);
      expect(r.report.dof).toBe(free);
      expect(r.report.status).toBe(free ? "under" : "fully"); // the solver answers for free sketches too
      expect(r.sketch.elements).toHaveLength(4);
      const v = fitView(r.sketch, 640, 480)!;
      expect(v.scale).toBeGreaterThan(0);
      // On the XZ plane in 3D, four lines, coloured by freedom.
      const lines = sketchLines3d({ origin: [0, 0, 0], normal: [0, -1, 0], xDir: [1, 0, 0] }, r.sketch.elements, r.report);
      expect(lines).toHaveLength(4);
      for (const l of lines) for (const p of l.points) expect(p[1]).toBeCloseTo(0, 9);
      expect(new Set(lines.map((l) => l.freedom))).toEqual(new Set([free === 0 ? "full" : "free"]));
      expect(freedomOf(r.report, "bottom")).toBe(free === 0 ? "full" : "free");
    });
  }
});
