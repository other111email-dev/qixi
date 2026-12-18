import { describe, expect, it } from "vitest";
import { editSketch, newSketch, type SketchOp } from "./sketch-edit.ts";
import { profileOf, type Sketch } from "./sketch.ts";

/** A 40 × 20 box from the origin, fully constrained: corner on the origin, width and height. */
function box(): Sketch {
  return editSketch(newSketch({ id: "s" }), [
    { op: "box", from: [0, 0], to: [40, 20], id: "b", infer: false },
    { op: "constrain", constraint: { type: "coincident", refs: ["b-bottom.start", "origin"] } },
    { op: "constrain", constraint: { id: "w", type: "distance", refs: ["b-bottom"], value: 40 } },
    { op: "constrain", constraint: { id: "h", type: "distance", refs: ["b-right"], value: 20 } },
  ]).sketch;
}
const run = (sk: Sketch, ops: SketchOp[]) => editSketch(sk, ops);
/** Elements a tool made (its `made` lists new constraints too). */
const news = (r: { made: string[]; sketch: Sketch }) => r.made.filter((id) => r.sketch.elements.some((e) => e.id === id));
const el = (sk: Sketch, id: string) => sk.elements.find((e) => e.id === id)!;

describe("sketch editing tools (Niulang D0159)", () => {
  it("the box starts fully constrained", () => {
    expect(editSketch(box(), []).report.status).toBe("fully");
  });

  it("trim: a line sticking out of the box is cut back to its edge and held on it", () => {
    const sk = run(box(), [{ op: "add", element: { id: "m", type: "line", from: [10, -5], to: [10, 25] }, infer: false }]).sketch;
    const r = run(sk, [{ op: "trim", element: "m", at: [10, 23] }]);
    expect(el(r.sketch, "m")).toMatchObject({ from: [10, -5], to: [10, 20] });
    expect(r.sketch.constraints.some((c) => c.type === "pointOn" && c.refs.join() === "m.end,b-top")).toBe(true);
    expect(r.did?.[0]).toMatch(/trimmed m's end back to b-top/);
    expect(r.report.status).not.toBe("over");
  });

  it("trim in the middle splits the element: the first piece keeps its id, the second the old end's constraints, both stay in line", () => {
    const sk = run(box(), [
      { op: "add", element: { id: "m1", type: "line", from: [10, -5], to: [10, 25] }, infer: false },
      { op: "add", element: { id: "m2", type: "line", from: [30, -5], to: [30, 25] }, infer: false },
    ]).sketch;
    // Cut the top edge between the two lines: it runs from (40, 20) to (0, 20).
    const r = run(sk, [{ op: "trim", element: "b-top", at: [20, 20] }]);
    const top = el(r.sketch, "b-top"), second = r.sketch.elements.find((e) => e.id === news(r)[0])!;
    expect(top).toMatchObject({ from: [40, 20], to: [30, 20] });
    expect(second).toMatchObject({ type: "line", from: [10, 20], to: [0, 20] });
    // The corner with the left side now belongs to the second piece.
    expect(r.sketch.constraints.some((c) => c.type === "coincident" && c.refs.includes(`${second.id}.end`) && c.refs.includes("b-left.start"))).toBe(true);
    expect(r.sketch.constraints.some((c) => c.type === "horizontal" && c.refs[0] === second.id)).toBe(true);
    expect(r.report.status).not.toBe("over");
    // The width still drives the box: change it, both pieces follow.
    const wider = run(r.sketch, [{ op: "set", constraint: "w", value: 50 }]);
    expect((el(wider.sketch, "b-top") as { from: number[] }).from[0]).toBeCloseTo(50, 6);
    expect(wider.report.status).not.toBe("over");
  });

  it("trim: a circle cut twice becomes an arc with the circle's id; nothing crossing deletes", () => {
    const sk = run(box(), [{ op: "add", element: { id: "c", type: "circle", center: [40, 10], radius: 5 }, infer: false }]).sketch;
    const r = run(sk, [{ op: "trim", element: "c", at: [45, 10] }]);
    const c = el(r.sketch, "c");
    expect(c.type).toBe("arc");
    if (c.type === "arc") { expect(c.from[0]).toBeCloseTo(40, 9); expect(c.to[0]).toBeCloseTo(40, 9); }
    // The half circle left is inside the box: its middle is at x = 35.
    expect(r.report.status).not.toBe("over");
    const lone = run(box(), [{ op: "add", element: { id: "q", type: "line", from: [5, 5], to: [8, 8] }, infer: false }, { op: "trim", element: "q", at: [6, 6] }]);
    expect(lone.sketch.elements.some((e) => e.id === "q")).toBe(false);
    expect(lone.did?.[0]).toMatch(/deleted q/);
  });

  it("extend: a line reaches the next edge and is held on it; a joined end is refused in words", () => {
    const sk = run(box(), [{ op: "add", element: { id: "m", type: "line", from: [10, 5], to: [10, 10] }, infer: false }]).sketch;
    const r = run(sk, [{ op: "extend", element: "m", end: "end" }]);
    expect(el(r.sketch, "m")).toMatchObject({ to: [10, 20] });
    expect(r.sketch.constraints.some((c) => c.type === "pointOn" && c.refs.join() === "m.end,b-top")).toBe(true);
    const by = run(sk, [{ op: "extend", element: "m", end: "start", length: 2 }]);
    expect(el(by.sketch, "m")).toMatchObject({ from: [10, 3] });
    expect(() => run(box(), [{ op: "extend", element: "b-top", end: "end", length: 1 }])).toThrow(/joined to/);
  });

  it("fillet: the corner is rounded, the profile's area by hand, still fully constrained; the corner is kept for its constraints", () => {
    const r = run(box(), [{ op: "fillet", corner: "b-bottom.start", radius: 5 }]);
    expect(r.report.status).toBe("fully");
    expect(profileOf(r.sketch).area).toBeCloseTo(800 - (25 - (25 * Math.PI) / 4), 6);
    const arc = r.sketch.elements.find((e) => e.id === news(r)[0])!;
    expect(arc).toMatchObject({ type: "arc", center: [5, 5] });
    // The corner that sat on the origin is now the kept construction point, still on the origin.
    const p = news(r)[1]!;
    expect(r.sketch.constraints.some((c) => c.type === "coincident" && c.refs.includes(p) && c.refs.includes("origin"))).toBe(true);
    // The width (on the bottom line, now shorter) became far end to corner: 40 still.
    expect(r.sketch.constraints.find((c) => c.id === "w")!.refs).toEqual([p, "b-bottom.end"]);
    const bigger = run(r.sketch, [{ op: "set", constraint: r.sketch.constraints.find((c) => c.type === "radius")!.id, value: 8 }]);
    expect(bigger.report.status).toBe("fully");
    expect(profileOf(bigger.sketch).area).toBeCloseTo(800 - (64 - (64 * Math.PI) / 4), 6);
  });

  it("chamfer: two setbacks, area by hand, fully constrained", () => {
    const r = run(box(), [{ op: "chamfer", corner: "b-right.end", distance: 4, distance2: 6 }]);
    expect(r.report.status).toBe("fully");
    expect(profileOf(r.sketch).area).toBeCloseTo(800 - 12, 6);
  });

  it("offset: a closed box outward by 2 mm is a 44 × 24 box that follows the original", () => {
    const r = run(box(), [{ op: "offset", elements: ["b-bottom", "b-right", "b-top", "b-left"], distance: 2 }]);
    expect(news(r)).toHaveLength(4);
    expect(r.report.status).toBe("fully");
    const outer = { ...r.sketch, elements: r.sketch.elements.filter((e) => news(r).includes(e.id)) };
    expect(profileOf(outer).area).toBeCloseTo(44 * 24, 6);
    const wider = run(r.sketch, [{ op: "set", constraint: "w", value: 50 }]);
    expect(profileOf({ ...wider.sketch, elements: wider.sketch.elements.filter((e) => news(r).includes(e.id)) }).area).toBeCloseTo(54 * 24, 6);
    // Inward too, and through a fillet: the rounded corner's offset is concentric.
    const f = run(box(), [{ op: "fillet", corner: "b-bottom.start", radius: 5 }]);
    const chain = f.sketch.elements.filter((e) => e.type !== "point").map((e) => e.id);
    const inward = run(f.sketch, [{ op: "offset", elements: chain, distance: -1 }]);
    expect(inward.report.status).not.toBe("over");
    const inner = { ...inward.sketch, elements: inward.sketch.elements.filter((e) => news(inward).includes(e.id)) };
    expect(profileOf(inner).area).toBeCloseTo(38 * 18 - (16 - 4 * Math.PI), 4);
  });

  it("mirror: copies about the y axis stay symmetric when the original changes", () => {
    const sk = run(newSketch({ id: "m" }), [
      { op: "add", element: { id: "t1", type: "line", from: [0, 0], to: [10, 0] }, infer: false },
      { op: "add", element: { id: "t2", type: "line", from: [10, 0], to: [0, 10] }, infer: false },
      { op: "add", element: { id: "q", type: "arc", from: [10, 0], to: [12, 2], center: [12, 0] }, infer: false },
    ]).sketch;
    const r = run(sk, [{ op: "mirror", elements: ["t1", "t2", "q"], about: "y-axis" }]);
    expect(news(r)).toHaveLength(3);
    expect(el(r.sketch, news(r)[1]!)).toMatchObject({ from: [-10, 0], to: [0, 10] });
    const q2 = el(r.sketch, news(r)[2]!);
    // An arc mirrored about a line is inverted: it starts at the mirror of the original's end.
    expect(q2).toMatchObject({ type: "arc", from: [-12, 2], to: [-10, 0], center: [-12, 0], ccw: true });
    expect(r.report.redundant).toEqual([]);
    const moved = run(r.sketch, [{ op: "drag", point: "t2.start", to: [14, 0] }]);
    const from = (id: string) => (el(moved.sketch, id) as { from: [number, number] }).from;
    expect(from("t2")[0]).not.toBeCloseTo(10, 3);
    expect(from(news(r)[1]!)[0]).toBeCloseTo(-from("t2")[0], 6);
  });

  it("linear pattern: four holes in a row; the original's diameter drives every copy", () => {
    const sk = run(box(), [
      { op: "add", element: { id: "h", type: "circle", center: [5, 10], radius: 2 }, infer: false },
      { op: "constrain", constraint: { id: "hd", type: "diameter", refs: ["h"], value: 4 } },
      { op: "constrain", constraint: { type: "distanceX", refs: ["origin", "h.center"], value: 5 } },
      { op: "constrain", constraint: { type: "distanceY", refs: ["origin", "h.center"], value: 10 } },
    ]).sketch;
    const r = run(sk, [{ op: "pattern", elements: ["h"], kind: "linear", step: [10, 0], count: 4 }]);
    expect(news(r)).toHaveLength(3);
    expect(r.report.status).toBe("fully");
    expect(el(r.sketch, news(r)[2]!)).toMatchObject({ center: [35, 10] });
    const big = run(r.sketch, [{ op: "set", constraint: "hd", value: 6 }]);
    for (const id of news(r)) expect((el(big.sketch, id) as { radius: number }).radius).toBeCloseTo(3, 6);
    expect(profileOf(big.sketch).area).toBeCloseTo(800 - 4 * 9 * Math.PI, 6);
  });

  it("polar pattern: six holes on a bolt circle, fully placed", () => {
    const sk = run(newSketch({ id: "p" }), [
      { op: "add", element: { id: "h", type: "circle", center: [20, 0], radius: 2 }, infer: false },
      { op: "constrain", constraint: { type: "radius", refs: ["h"], value: 2 } },
      { op: "constrain", constraint: { type: "fix", refs: ["h.center"] } },
    ]).sketch;
    const r = run(sk, [{ op: "pattern", elements: ["h"], kind: "polar", center: "origin", count: 6 }]);
    expect(r.report.status).toBe("fully");
    const circles = r.sketch.elements.filter((e) => e.type === "circle");
    expect(circles).toHaveLength(6);
    const third = circles[2]! as { center: [number, number] };
    expect(third.center[0]).toBeCloseTo(20 * Math.cos((2 * Math.PI) / 3), 6);
    expect(third.center[1]).toBeCloseTo(20 * Math.sin((2 * Math.PI) / 3), 6);
  });
});

describe("ellipses (Niulang D0160)", () => {
  it("an ellipse's area and perimeter by hand, and FreeCAD's unknowns: radii and axis set by constraints", () => {
    const r = editSketch(newSketch({ id: "e" }), [
      { op: "add", element: { id: "e1", type: "ellipse", center: [1, 2], major: 12, minor: 5, angle: 20 }, infer: false },
      { op: "constrain", constraint: { type: "coincident", refs: ["e1.center", "origin"] } },
      { op: "constrain", constraint: { type: "radius", refs: ["e1.major"], value: 10 } },
      { op: "constrain", constraint: { type: "diameter", refs: ["e1.minor"], value: 8 } },
      { op: "constrain", constraint: { type: "horizontal", refs: ["e1"] } },
    ]);
    expect(r.report.status).toBe("fully");
    expect(r.sketch.elements[0]).toMatchObject({ type: "ellipse", center: [0, 0], major: 10, minor: 4, angle: 0 });
    const p = profileOf(r.sketch);
    expect(p.area).toBeCloseTo(Math.PI * 40, 9);
    // Ramanujan's second approximation is within 1e-6 relative here.
    const h = (6 / 14) ** 2;
    expect(p.loops[0]!.perimeter).toBeCloseTo(Math.PI * 14 * (1 + (3 * h) / (10 + Math.sqrt(4 - 3 * h))), 4);
  });

  it("a point held on an ellipse", () => {
    const r = editSketch(newSketch({ id: "e" }), [
      { op: "add", element: { id: "e1", type: "ellipse", center: [0, 0], major: 10, minor: 4, angle: 0 }, infer: false },
      { op: "add", element: { id: "q", type: "point", at: [3, 5] }, infer: false },
      { op: "constrain", constraint: { type: "pointOn", refs: ["q", "e1"] } },
    ]);
    // The ellipse may give way too: measured on the solved one (sum of distances to the foci = 2a).
    const q = (r.sketch.elements[1] as { at: [number, number] }).at, e = r.sketch.elements[0] as { center: [number, number]; major: number; minor: number; angle: number };
    const c = Math.sqrt(e.major ** 2 - e.minor ** 2), a = (e.angle * Math.PI) / 180;
    const f1 = [e.center[0] + c * Math.cos(a), e.center[1] + c * Math.sin(a)], f2 = [e.center[0] - c * Math.cos(a), e.center[1] - c * Math.sin(a)];
    expect(Math.hypot(q[0] - f1[0]!, q[1] - f1[1]!) + Math.hypot(q[0] - f2[0]!, q[1] - f2[1]!)).toBeCloseTo(2 * e.major, 8);
    expect(r.report.status).toBe("under");
  });
});

describe("a circle at an angle projects to an ellipse (D0160)", () => {
  it("a 10 mm hole's rim tilted 60° from the sketch: major 10 along the shared line, minor 5", async () => {
    const { projectEdge } = await import("./sketch-external.ts");
    const n: [number, number, number] = [0, Math.sin(Math.PI / 3), Math.cos(Math.PI / 3)];
    const g = projectEdge({ type: "circle", center: [3, 4, 7], normal: n, radius: 10 }, { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] });
    expect(g).toMatchObject({ type: "ellipse", center: [3, 4], major: 10 });
    if (g.type === "ellipse") { expect(g.minor).toBeCloseTo(5, 9); expect(Math.abs(Math.cos((g.angle * Math.PI) / 180))).toBeCloseTo(1, 9); }
    // An arc at an angle is still refused in words.
    expect(() => projectEdge({ type: "circle", center: [0, 0, 0], normal: n, radius: 10, from: [10, 0, 0], to: [-10, 0, 0] }, { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] })).toThrow(/arcs/);
  });
});
