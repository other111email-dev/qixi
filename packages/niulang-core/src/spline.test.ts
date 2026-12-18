// Splines in sketches (batch 19 item 3, Niulang D0153).
import { describe, expect, it } from "vitest";
import { parseSketch, profileOf, splineKnots, splinePoint } from "./sketch.ts";
import { solveSketch } from "./sketch-solve.ts";

type P = [number, number];
const sp = { from: [-10, 0] as P, poles: [[-5, 8], [5, 8]] as P[], to: [10, 0] as P };

describe("spline geometry", () => {
  it("four control points: a cubic, clamped (a Bézier): through its ends, its middle at (P0 + 3P1 + 3P2 + P3) / 8", () => {
    expect(splineKnots(sp)).toEqual({ knots: [0, 1], mults: [4, 4] });
    expect(splinePoint(sp, 0)).toEqual([-10, 0]);
    expect(splinePoint(sp, 1)).toEqual([10, 0]);
    const m = splinePoint(sp, 0.5);
    expect(m[0]).toBeCloseTo(0, 12);
    expect(m[1]).toBeCloseTo((3 * 8 + 3 * 8) / 8, 12);
  });
  it("more control points: cubic with interior knots, still through its ends", () => {
    const s = { from: [0, 0] as P, poles: [[1, 2], [3, 3], [5, 2], [6, 0]] as P[], to: [8, 1] as P };
    expect(splineKnots(s)).toEqual({ knots: [0, 1 / 3, 2 / 3, 1], mults: [4, 1, 1, 4] });
    expect(splinePoint(s, 1)).toEqual([8, 1]);
  });
  it("a line closed by a spline is a profile; its area is the Bézier's: ∫y dx = 72∫t(1−t)(5(1−t)² + 20t(1−t) + 5t²) dt = 84", () => {
    const sk = parseSketch({ id: "s", elements: [{ id: "base", type: "line", from: [10, 0], to: [-10, 0] }, { id: "arch", type: "spline", ...sp }] });
    const p = profileOf(sk);
    expect(p.regions).toHaveLength(1);
    expect(p.area).toBeCloseTo(84, 2);
  });
  it("end tangency: the start leg made parallel to a line turns the curve's start tangent along it", () => {
    const sk = parseSketch({
      id: "t",
      elements: [{ id: "l", type: "line", from: [-20, 5], to: [-10, 5] }, { id: "s", type: "spline", from: [-10, 0], poles: [[-5, 8], [5, 8]], to: [10, 0] }],
      constraints: [
        { id: "c1", type: "coincident", refs: ["l.end", "s.start"] },
        { id: "c2", type: "parallel", refs: ["l", "s.start-leg"] },
        { id: "c3", type: "horizontal", refs: ["l"] },
      ],
    });
    const r = solveSketch(sk);
    const s = r.sketch.elements.find((e) => e.id === "s") as { from: P; poles: P[] };
    // Horizontal line → the first leg is horizontal: the first pole is level with the start.
    expect(s.poles[0]![1]).toBeCloseTo(s.from[1], 9);
  });
});
