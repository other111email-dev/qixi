/**
 * Our solver against FreeCAD 1.1.4's (Niulang D0036; batch 12 item 10 "Done": the same solved geometry for
 * the same sketch, points within 1 µm; the same degrees of freedom; the conflict reported). Each sketch starts
 * from the same rough geometry in both. Skips without FreeCAD.
 */
import { BRACKET_OPS, bracketSketch, parseSketch, type Sketch, type SketchElement, solveSketch, type Vec2 } from "@niulang/core";
import { describe, expect, it } from "vitest";
import { freecadAvailable } from "./freecad-oracle.ts";
import { freecadSolveSketch } from "./freecad-sketch.ts";

const UM = 1e-3;
const has = freecadAvailable();

/** The bracket as drawn (rough geometry) with its constraints, before any solving. */
function roughBracket(change: (s: Sketch) => Sketch = (s) => s): Sketch {
  const solved = bracketSketch();
  const rough = BRACKET_OPS.flatMap((o) => (o.op === "add" ? [o.element as SketchElement] : []));
  return change({ ...solved, elements: rough });
}

function expectSame(ours: Sketch, fc: ReturnType<typeof freecadSolveSketch>) {
  let worst = 0;
  const d = (a: Vec2, b: Vec2 | undefined) => { const v = Math.hypot(a[0] - b![0], a[1] - b![1]); worst = Math.max(worst, v); };
  for (const e of ours.elements) {
    const f = fc.elements[e.id]!;
    if (e.type === "line") { d(e.from, f.from); d(e.to, f.to); }
    else if (e.type === "arc") { d(e.from, f.from); d(e.to, f.to); d(e.center, f.center); }
    else if (e.type === "circle") { d(e.center, f.center); worst = Math.max(worst, Math.abs(e.radius - f.radius!)); }
    else if (e.type === "point") d(e.at, f.at);
  }
  expect(worst).toBeLessThan(UM);
  return worst;
}

describe.skipIf(!has)("sketch solver vs FreeCAD 1.1.4's Sketcher", () => {
  it("the bracket: same solved points (< 1 µm), both 0 degrees of freedom", () => {
    const sk = roughBracket();
    const ours = solveSketch(sk);
    const fc = freecadSolveSketch(sk);
    expect(fc.solve).toBe(0);
    expect(fc.dof).toBe(0);
    expect(ours.report.dof).toBe(0);
    expectSame(ours.sketch, fc);
  }, 120_000);

  it("width changed to 75: both re-solve to the same points", () => {
    const sk = roughBracket((s) => ({ ...s, constraints: s.constraints.map((c) => (c.id === "width" ? { ...c, value: 75 } : c)) }));
    const ours = solveSketch(sk);
    const fc = freecadSolveSketch(sk);
    expect(fc.solve).toBe(0);
    expectSame(ours.sketch, fc);
  }, 120_000);

  it("height left out: both say 1 degree of freedom", () => {
    const sk = roughBracket((s) => ({ ...s, constraints: s.constraints.filter((c) => c.id !== "height") }));
    expect(solveSketch(sk).report.dof).toBe(1);
    expect(freecadSolveSketch(sk).dof).toBe(1);
  }, 120_000);

  it("over-constrained (width 60 and 58 on one edge): both report the conflict between those two", () => {
    const sk = roughBracket((s) => ({ ...s, constraints: [...s.constraints, { id: "w2", type: "distance", refs: ["foot"], value: 58 }] }));
    const ours = solveSketch(sk);
    const fc = freecadSolveSketch(sk);
    expect(fc.solve).not.toBe(0);
    expect(fc.conflicting.length).toBeGreaterThan(0);
    expect(fc.conflicting.every((id) => ["w2", "width"].includes(id))).toBe(true);
    expect(ours.report.status).toBe("over");
    expect([ours.report.conflicting[0]!.constraint, ...ours.report.conflicting[0]!.with].sort()).toEqual(["w2", "width"]);
  }, 120_000);

  it("the other constraint types (tangent, equal, parallel, perpendicular, symmetric, angle, radius, point on, arcs): same points, 0 DOF", () => {
    const sk = parseSketch({
      id: "types",
      elements: [
        { id: "c1", type: "circle", center: [20.5, 9.6], radius: 4.6 },
        { id: "c2", type: "circle", center: [31, 10.4], radius: 5.3 },
        { id: "l1", type: "line", from: [0.2, -0.1], to: [17, 10.5] },
        { id: "l2", type: "line", from: [-34, 0.5], to: [-17, 10.3] },
        { id: "l3", type: "line", from: [17, 10.5], to: [14.5, 14.8] },
        { id: "a1", type: "arc", from: [38.2006, 10.2], to: [30.2, 18.2006], center: [30.2, 10.2] },
        { id: "p", type: "point", at: [8.3, 5.4] },
      ],
      constraints: [
        { id: "k1", type: "fix", refs: ["c1.center"], at: [20, 10] },
        { id: "k2", type: "radius", refs: ["c1"], value: 5 },
        { id: "k3", type: "tangent", refs: ["c1", "c2"] },
        { id: "k4", type: "equal", refs: ["c1", "c2"] },
        { id: "k5", type: "horizontal", refs: ["c1.center", "c2.center"] },
        { id: "k6", type: "coincident", refs: ["l1.start", "origin"] },
        { id: "k7", type: "angle", refs: ["l1"], value: 30 },
        { id: "k8", type: "distance", refs: ["l1"], value: 20 },
        { id: "k9", type: "parallel", refs: ["l1", "l2"] },
        { id: "k10", type: "equal", refs: ["l1", "l2"] },
        { id: "k11", type: "symmetric", refs: ["l1.end", "l2.end", "y-axis"] },
        { id: "k12", type: "coincident", refs: ["l3.start", "l1.end"] },
        { id: "k13", type: "perpendicular", refs: ["l1", "l3"] },
        { id: "k14", type: "distance", refs: ["l3"], value: 5 },
        { id: "k15", type: "coincident", refs: ["a1.center", "c2.center"] },
        { id: "k16", type: "radius", refs: ["a1"], value: 8 },
        { id: "k17", type: "horizontal", refs: ["a1.center", "a1.start"] },
        { id: "k18", type: "vertical", refs: ["a1.center", "a1.end"] },
        { id: "k19", type: "pointOn", refs: ["p", "l1"] },
        { id: "k20", type: "distance", refs: ["origin", "p"], value: 10 },
      ],
    });
    const ours = solveSketch(sk);
    expect(ours.report.status).toBe("fully");
    const fc = freecadSolveSketch(sk);
    expect(fc.solve).toBe(0);
    expect(fc.dof).toBe(0);
    expectSame(ours.sketch, fc);
  }, 120_000);
});
