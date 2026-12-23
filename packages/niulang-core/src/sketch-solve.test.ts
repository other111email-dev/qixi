import { describe, expect, it } from "vitest";
import { editSketch, newSketch } from "./sketch-edit.ts";
import { BRACKET_OPS, bracketSketch } from "./sketch-fixtures.ts";
import { solveSketch } from "./sketch-solve.ts";
import { parseSketch, profileOf, type Sketch, type Vec2 } from "./sketch.ts";

const close = (a: Vec2, b: Vec2, tol = 1e-6) => expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(tol);
const line = (sk: Sketch, id: string) => sk.elements.find((e) => e.id === id) as Extract<Sketch["elements"][number], { type: "line" }>;

describe("sketch solver (Niulang D0036)", () => {
  it("counts degrees of freedom as FreeCAD: line 4, circle 3, arc 5, point 2", () => {
    const sk = parseSketch({ id: "s", elements: [
      { id: "l", type: "line", from: [0, 0], to: [10, 0] },
      { id: "c", type: "circle", center: [5, 5], radius: 2 },
      { id: "a", type: "arc", from: [10, 0], to: [0, 10], center: [0, 0] },
      { id: "p", type: "point", at: [3, 3] },
    ] });
    const r = solveSketch(sk).report;
    expect(r.dof).toBe(4 + 3 + 5 + 2);
    expect(r.status).toBe("under");
    expect(r.rigid).toEqual(["slide in x", "slide in y", "turn about the origin"]);
  });

  it("the bracket: fully constrained, solved square, 0 DOF, in words", () => {
    const { sketch, report } = editSketch(newSketch({ id: "b" }), BRACKET_OPS);
    expect(report.status).toBe("fully");
    expect(report.dof).toBe(0);
    expect(report.text).toMatch(/^Fully constrained/);
    close(line(sketch, "foot").from, [0, 0]);
    close(line(sketch, "foot").to, [60, 0]);
    close(line(sketch, "toe").to, [60, 8]);
    close(line(sketch, "step").to, [10, 8]);
    close(line(sketch, "inner").to, [10, 40]);
    close(line(sketch, "cap").to, [0, 40]);
    const hole = sketch.elements.find((e) => e.id === "hole") as { center: Vec2; radius: number };
    close(hole.center, [50, 4]);
    expect(hole.radius).toBeCloseTo(3.3, 9);
    // its profile pads: L area minus the hole
    expect(profileOf(sketch).area).toBeCloseTo(60 * 8 + 10 * 32 - Math.PI * 3.3 * 3.3, 6);
  });

  it("change one dimension and it re-solves", () => {
    const r = editSketch(bracketSketch(), [{ op: "set", constraint: "width", value: 75 }]);
    expect(r.report.status).toBe("fully");
    close(line(r.sketch, "foot").to, [75, 0]);
    close(line(r.sketch, "toe").to, [75, 8]);
    close((r.sketch.elements.find((e) => e.id === "hole") as { center: Vec2 }).center, [65, 4]);
  });

  it("one dimension left out: 1 degree of freedom, and says what's free", () => {
    const r = editSketch(newSketch({ id: "b" }), BRACKET_OPS.filter((o) => !(o.op === "constrain" && o.constraint.id === "height")));
    expect(r.report.status).toBe("under");
    expect(r.report.dof).toBe(1);
    expect(r.report.text).toMatch(/1 degree of freedom left/);
    expect(r.report.free.find((f) => f.element === "back")?.free).toContain("length");
    expect(r.report.rigid).toEqual([]);
  });

  it("over-constrained: names the two that conflict", () => {
    const r = editSketch(bracketSketch(), [{ op: "constrain", constraint: { id: "w2", type: "distance", refs: ["foot"], value: 58 } }]);
    expect(r.report.status).toBe("over");
    expect(r.report.conflicting).toHaveLength(1);
    expect(r.report.conflicting[0]!.constraint).toBe("w2");
    expect(r.report.conflicting[0]!.with).toContain("width");
    expect(r.report.text).toMatch(/distance 58 mm \(foot\) conflicts with .*Width 60 mm/);
    // the rest still holds
    close(line(r.sketch, "foot").to, [60, 0]);
  });

  it("redundant but consistent: says so, still solved", () => {
    const r = editSketch(bracketSketch(), [{ op: "constrain", constraint: { id: "w2", type: "distance", refs: ["foot"], value: 60 } }]);
    expect(r.report.status).toBe("fully");
    expect(r.report.redundant.map((x) => x.constraint)).toEqual(["w2"]);
  });

  it("on a long chain, a repeated or clashing dimension names exactly the one it leans on (batch 35 s1)", () => {
    // 40 segments along x, each horizontal and 1 mm, end to start: 160 unknowns, fully constrained. Naming what a
    // dependent constraint leans on asks only the constraints with a share in it (one solve), not every one.
    const N = 40;
    const elements = Array.from({ length: N }, (_, i) => ({ id: `l${i}`, type: "line" as const, from: [i, 0.1 * (i % 3)] as Vec2, to: [i + 1.2, 0] as Vec2 }));
    const constraints = [
      { id: "o", type: "coincident" as const, refs: ["l0.start", "origin"] },
      ...elements.flatMap((e, i) => [
        { id: `h${i}`, type: "horizontal" as const, refs: [e.id] },
        { id: `d${i}`, type: "distance" as const, refs: [e.id], value: 1 },
        ...(i ? [{ id: `c${i}`, type: "coincident" as const, refs: [`l${i - 1}.end`, `${e.id}.start`] }] : []),
      ]),
    ];
    const base = solveSketch(parseSketch({ id: "chain", elements, constraints }));
    expect(base.report.status).toBe("fully");
    expect(base.report.dof).toBe(0);
    close(line(base.sketch, `l${N - 1}`).to, [N, 0], 1e-6);
    const again = solveSketch(parseSketch({ id: "chain", elements, constraints: [...constraints, { id: "d17b", type: "distance", refs: ["l17"], value: 1 }] }));
    expect(again.report.status).toBe("fully");
    expect(again.report.redundant.map((r) => [r.constraint, r.with])).toEqual([["d17b", ["d17"]]]);
    const clash = solveSketch(parseSketch({ id: "chain", elements, constraints: [...constraints, { id: "d17b", type: "distance", refs: ["l17"], value: 2 }] }));
    expect(clash.report.status).toBe("over");
    expect(clash.report.conflicting.map((r) => [r.constraint, r.with])).toEqual([["d17b", ["d17"]]]);
    // A hang guard, not a speed gate (batch 41 fx4): 1.5–1.7 s measured at load ~4.2, over vitest's default 5 s at
    // load ~11 (the standalone check); main and the batch tip use the same CPU here; 30 s is ~18× the measured time.
  }, 30_000);

  it("every constraint type holds after solving", () => {
    const sk = parseSketch({ id: "all", elements: [
      { id: "a", type: "line", from: [0, 0], to: [10, 1] },
      { id: "b", type: "line", from: [0, 5], to: [9, 7] },
      { id: "c", type: "circle", center: [20, 3], radius: 2 },
      { id: "d", type: "circle", center: [30, 3], radius: 3 },
      { id: "e", type: "arc", from: [40, 0], to: [36, 4], center: [36, 0] },
      { id: "p", type: "point", at: [3, -4] },
      { id: "q", type: "point", at: [5, 9] },
    ], constraints: [
      { id: "k1", type: "parallel", refs: ["a", "b"] },
      { id: "k2", type: "angle", refs: ["a"], value: 30 },
      { id: "k3", type: "equal", refs: ["a", "b"] },
      { id: "k4", type: "tangent", refs: ["a", "c"] },
      { id: "k5", type: "tangent", refs: ["c", "d"] },
      { id: "k6", type: "equal", refs: ["d", "e"] },
      { id: "k7", type: "radius", refs: ["c"], value: 1.5 },
      { id: "k8", type: "symmetric", refs: ["p", "q", "b"] },
      { id: "k9", type: "pointOn", refs: ["e.start", "x-axis"] },
      { id: "k10", type: "perpendicular", refs: ["a", "y-axis"] },
      { id: "k11", type: "angle", refs: ["a", "b"], value: 0 },
    ] });
    // k10 (a ⊥ y-axis = horizontal) fights k2 (30°): the solver must say so rather than fudge
    const r = solveSketch(sk);
    expect(r.report.status).toBe("over");
    expect(r.report.conflicting.map((c) => c.constraint)).toContain("k10");
    // without k10 (and k11, which only repeats k1's parallel) everything holds
    const ok = solveSketch({ ...sk, constraints: sk.constraints.filter((c) => c.id !== "k10") });
    expect(ok.report.error).toBeLessThan(1e-10);
    expect(ok.report.redundant.map((c) => c.constraint)).toContain("k11");
    const s = ok.sketch;
    const L = (id: string) => line(s, id);
    const C = (id: string) => s.elements.find((e) => e.id === id) as { center: Vec2; radius: number };
    const ang = (l: { from: Vec2; to: Vec2 }) => Math.atan2(l.to[1] - l.from[1], l.to[0] - l.from[0]);
    expect(ang(L("a")) * 180 / Math.PI).toBeCloseTo(30, 6);
    expect(ang(L("b"))).toBeCloseTo(ang(L("a")), 6);
    const len = (l: { from: Vec2; to: Vec2 }) => Math.hypot(l.to[0] - l.from[0], l.to[1] - l.from[1]);
    expect(len(L("b"))).toBeCloseTo(len(L("a")), 6);
    expect(C("c").radius).toBeCloseTo(1.5, 6);
    const dc = Math.hypot(C("c").center[0] - C("d").center[0], C("c").center[1] - C("d").center[1]);
    expect(dc).toBeCloseTo(1.5 + C("d").radius, 6);
    const arc = s.elements.find((e) => e.id === "e") as { from: Vec2; center: Vec2 };
    expect(Math.hypot(arc.from[0] - arc.center[0], arc.from[1] - arc.center[1])).toBeCloseTo(C("d").radius, 6);
    expect(arc.from[1]).toBeCloseTo(0, 6);
  });

  it("dragging an under-constrained point moves it as far as the constraints allow", () => {
    const sk = parseSketch({ id: "d", elements: [{ id: "l", type: "line", from: [0, 0], to: [10, 0] }], constraints: [
      { id: "h", type: "horizontal", refs: ["l"] },
      { id: "o", type: "coincident", refs: ["l.start", "origin"] },
    ] });
    const r = solveSketch(sk, { drag: [{ point: "l.end", to: [20, 5] }] });
    close(line(r.sketch, "l").to, [20, 0], 1e-6);
  });

  it("a malformed constraint is an error in words", () => {
    expect(() => solveSketch(parseSketch({ id: "m", elements: [{ id: "l", type: "line", from: [0, 0], to: [1, 0] }], constraints: [{ id: "k", type: "radius", refs: ["l"], value: 2 }] }))).toThrow(/takes \[circle\|arc\]/);
    expect(() => solveSketch(parseSketch({ id: "m", elements: [{ id: "l", type: "line", from: [0, 0], to: [1, 0] }], constraints: [{ id: "k", type: "distance", refs: ["l"] }] }))).toThrow(/needs a value/);
  });
});

describe("sketch editing (Niulang D0037)", () => {
  it("drawing infers horizontal, vertical and joined ends", () => {
    const r = editSketch(newSketch({ id: "i" }), [
      { op: "add", element: { type: "line", from: [0.02, 0.01], to: [30, 0.4] } },
      { op: "add", element: { type: "line", from: [30.03, 0.4], to: [30.2, 20] } },
    ]);
    const types = r.sketch.constraints.map((c) => `${c.type}:${c.refs.join(",")}`);
    expect(types).toContain("coincident:l1.start,origin");
    expect(types).toContain("horizontal:l1");
    expect(types).toContain("coincident:l2.start,l1.end");
    expect(types).toContain("vertical:l2");
    expect(r.sketch.constraints.every((c) => c.source === "snap")).toBe(true);
    expect(r.made).toEqual(["l1", "k1", "k2", "l2", "k3", "k4"]);
  });

  it("a box is four joined lines, two horizontal, two vertical: 4 DOF (where and how big)", () => {
    const r = editSketch(newSketch({ id: "b" }), [{ op: "box", from: [5, 5], to: [25, 15] }]);
    expect(r.sketch.elements).toHaveLength(4);
    expect(r.report.dof).toBe(4);
    expect(profileOf(r.sketch).area).toBeCloseTo(200, 9);
  });

  it("an agent's dimensions are proposals until a person keeps them", () => {
    const r = editSketch(bracketSketch(), [{ op: "set", constraint: "height", value: 45 }, { op: "constrain", constraint: { type: "distance", refs: ["hole.center", "toe"], value: 10, reason: "10 mm from the end, like the board's holes" } }], { writer: "agent" });
    const h = r.sketch.constraints.find((c) => c.id === "height")!;
    expect(h.proposed).toBe(true);
    expect(h.source).toBe("agent");
    const kept = editSketch(r.sketch, [{ op: "accept", constraints: ["height"] }]);
    expect(kept.sketch.constraints.find((c) => c.id === "height")!.proposed).toBeUndefined();
    expect(kept.sketch.constraints.filter((c) => c.proposed)).toHaveLength(1);
  });

  it("removing an element takes its constraints; v1 sketches read as v2", () => {
    const r = editSketch(bracketSketch(), [{ op: "remove", ids: ["hole"] }]);
    expect(r.sketch.constraints.some((c) => c.refs.some((x) => x.startsWith("hole")))).toBe(false);
    const v1 = parseSketch({ id: "old", schemaVersion: 1, elements: [{ id: "c", type: "circle", center: [0, 0], radius: 1 }] });
    expect(v1.schemaVersion).toBe(6); // v1 → v2 → v3 (D0094) → v4 (D0151) → v5 (D0160, D0162)
    expect(v1.constraints).toEqual([]);
    expect(v1.external).toEqual([]);
  });

  it("construction geometry and points stay out of the profile", () => {
    const r = editSketch(bracketSketch(), [
      { op: "add", infer: false, element: { id: "axis", type: "line", from: [0, 4], to: [60, 4], construction: true } },
      { op: "add", infer: false, element: { id: "mark", type: "point", at: [30, 4] } },
    ]);
    expect(profileOf(r.sketch).loops).toHaveLength(2);
  });
});
