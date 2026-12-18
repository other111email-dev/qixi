import { describe, expect, it } from "vitest";
import { completeConstraints } from "./sketch-complete.ts";
import { editSketch, newSketch } from "./sketch-edit.ts";
import { solveSketch } from "./sketch-solve.ts";
import { parseSketch, rectangleSketch, type Sketch } from "./sketch.ts";

/** Batch 14 item 9 (Niulang D0056): agents leave sketches fully constrained, the plain way. */
describe("completeConstraints: the plain scheme, to 0 degrees of freedom", () => {
  const unchanged = (before: Sketch, after: Sketch) => {
    for (const e of before.elements) expect(after.elements.find((x) => x.id === e.id)).toEqual(e);
  };

  it("a bare rectangle (16 free) on the origin: joined corners, H/V edges, width, height, corner on the origin", () => {
    const sk = rectangleSketch({ id: "r", width: 20, height: 20 });
    expect(solveSketch(sk).report.dof).toBe(16);
    const r = completeConstraints(sk);
    expect(r.report.status).toBe("fully");
    expect(r.report.dof).toBe(0);
    expect(r.text).toMatch(/^Fully constrained \(0 free\)/);
    expect(r.scheme).toMatch(/^rectangle: joined ends, H\/V edges, width 20 mm, height 20 mm, lower-left corner on the origin$/);
    const types = r.ops.map((o) => (o.op === "constrain" ? o.constraint.type : o.op));
    expect(types.filter((t) => t === "coincident")).toHaveLength(5); // 4 corners + the origin
    expect(types.filter((t) => t === "horizontal" || t === "vertical")).toHaveLength(4);
    expect(types.filter((t) => t === "distance")).toHaveLength(2); // the second width and height are redundant: not added
    unchanged(sk, r.sketch);
    // The ops replayed through the command path give the same: 0 free.
    expect(editSketch(sk, r.ops, { writer: "agent" }).report.dof).toBe(0);
  });

  it("a rectangle with a hole (19 free): the hole by its diameter and from the lower-left corner", () => {
    const sk = rectangleSketch({ id: "r", width: 40, height: 30, at: [5, 5], holes: [{ center: [15, 20], diameter: 6 }] });
    const r = completeConstraints(sk);
    expect(r.report.dof).toBe(0);
    expect(r.scheme).toContain("lower-left corner 5 mm right of the origin");
    expect(r.scheme).toContain("hole1: diameter 6 mm, centre 10 mm right of the lower-left corner, 15 mm above it");
    unchanged(sk, r.sketch);
  });

  it("a circle alone: diameter + position", () => {
    const sk = parseSketch({ id: "c", elements: [{ id: "c1", type: "circle", center: [12, -4], radius: 2.5 }] });
    const r = completeConstraints(sk);
    expect(r.report.dof).toBe(0);
    expect(r.ops).toHaveLength(3);
    expect(r.scheme).toBe("c1: diameter 5 mm, centre 12 mm right of the origin, centre 4 mm below the origin");
  });

  it("a circle on the origin: diameter + centre on the origin", () => {
    const r = completeConstraints(parseSketch({ id: "c", elements: [{ id: "c1", type: "circle", center: [0, 0], radius: 3 }] }));
    expect(r.report.dof).toBe(0);
    expect(r.scheme).toBe("c1: diameter 6 mm, centre on the origin");
  });

  it("a slot (18 free): joined, level, radius, length, position", () => {
    const sk = parseSketch({ id: "s", elements: [
      { id: "top", type: "line", from: [0, 3], to: [20, 3] },
      { id: "right", type: "arc", center: [20, 0], from: [20, -3], to: [20, 3] },
      { id: "bottom", type: "line", from: [20, -3], to: [0, -3] },
      { id: "left", type: "arc", center: [0, 0], from: [0, 3], to: [0, -3] },
    ] });
    expect(solveSketch(sk).report.dof).toBe(18);
    const r = completeConstraints(sk);
    expect(r.report.status).toBe("fully");
    expect(r.report.dof).toBe(0);
    expect(r.scheme).toContain("radius 3 mm");
    expect(r.scheme).toMatch(/^slot: /);
    expect(r.scheme).toContain("on the origin");
    unchanged(sk, r.sketch);
  });

  it("a centred rectangle: symmetric about the origin", () => {
    const r = completeConstraints(rectangleSketch({ id: "r", width: 30, height: 10, at: [-15, -5] }));
    expect(r.report.dof).toBe(0);
    expect(r.scheme).toContain("centred on the origin");
    expect(r.ops.some((o) => o.op === "constrain" && o.constraint.type === "symmetric")).toBe(true);
  });

  it("keeps what the person fixed: their width and corner stay, nothing of theirs changes", () => {
    const base = rectangleSketch({ id: "r", width: 20, height: 10, at: [3, 4] });
    const person = editSketch(base, [
      { op: "constrain", constraint: { id: "w", name: "Width", type: "distance", refs: ["top"], value: 20 } },
      { op: "constrain", constraint: { id: "fix", type: "fix", refs: ["bottom.start"], at: [3, 4] } },
    ]).sketch;
    const r = completeConstraints(person);
    expect(r.report.dof).toBe(0);
    for (const c of person.constraints) expect(r.sketch.constraints.find((x) => x.id === c.id)).toEqual(c);
    // Their width is used, not doubled; their fixed corner needs no position.
    expect(r.ops.some((o) => o.op === "constrain" && o.constraint.name === "Width")).toBe(false);
    expect(r.ops.some((o) => o.op === "constrain" && (o.constraint.type === "distanceX" || o.constraint.type === "distanceY"))).toBe(false);
    unchanged(person, r.sketch);
  });

  it("a slanted outline: the turn is fixed by an angle", () => {
    const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
    const P = (x: number, y: number): [number, number] => [x * c - y * s, x * s + y * c];
    const sk = parseSketch({ id: "t", elements: [
      { id: "a", type: "line", from: P(0, 0), to: P(10, 0) },
      { id: "b", type: "line", from: P(10, 0), to: P(10, 5) },
      { id: "c", type: "line", from: P(10, 5), to: P(0, 5) },
      { id: "d", type: "line", from: P(0, 5), to: P(0, 0) },
    ] });
    const r = completeConstraints(sk);
    expect(r.report.dof).toBe(0);
    expect(r.ops.some((o) => o.op === "constrain" && o.constraint.type === "angle")).toBe(true);
  });

  it("leaves a fully constrained, an over-constrained or an empty sketch alone, saying why", () => {
    const full = completeConstraints(rectangleSketch({ id: "r", width: 5, height: 5 }));
    const again = completeConstraints(editSketch(rectangleSketch({ id: "r", width: 5, height: 5 }), full.ops).sketch);
    expect(again.ops).toEqual([]);
    expect(again.text).toMatch(/nothing added/);
    const over = editSketch(rectangleSketch({ id: "r", width: 5, height: 5 }), [
      { op: "constrain", constraint: { type: "distance", refs: ["top"], value: 5 } },
      { op: "constrain", constraint: { type: "distance", refs: ["top"], value: 6 } },
    ]).sketch;
    const o = completeConstraints(over);
    expect(o.ops).toEqual([]);
    expect(o.text).toMatch(/^Not completed: Over-constrained/);
    expect(completeConstraints(newSketch({ id: "e" })).ops).toEqual([]);
  });
});

/** Batch 17 item 6 (Niulang D0125): the plain scheme uses the sketch's external geometry. */
describe("completeConstraints with external geometry", () => {
  const src = { kind: "sketch" as const, sketch: "mid", element: "m" };
  const withExternal = (elements: unknown[], external: unknown[]) => parseSketch({ id: "h", elements, external });

  it("three holes on a shared midline: each centre on the line, then placed along it, 0 free", () => {
    const sk = withExternal(
      [10, 20, 30].map((x, i) => ({ id: `h${i + 1}`, type: "circle", center: [x, 10], radius: 2 })),
      [{ id: "x1", type: "line", from: [0, 10], to: [60, 10], source: src }],
    );
    const r = completeConstraints(sk);
    expect(r.report.dof).toBe(0);
    const on = r.ops.filter((o) => o.op === "constrain" && o.constraint.type === "pointOn" && o.constraint.refs[1] === "x1");
    expect(on).toHaveLength(3);
    // Along the line only: no distanceY for a hole on the midline (the line holds it).
    expect(r.ops.some((o) => o.op === "constrain" && o.constraint.type === "distanceY")).toBe(false);
    expect(r.scheme).toContain("h1: centre on x1, diameter 4 mm");
    // The external line itself never moves and the ops replay through the command path.
    expect(r.sketch.external[0]).toMatchObject({ from: [0, 10], to: [60, 10] });
    expect(editSketch(sk, r.ops, { writer: "agent" }).report.dof).toBe(0);
  });

  it("a hole from two body edges: its centre from the nearest external line and the one across it", () => {
    const edge = { kind: "edge" as const, edge: { between: ["top", "front"] as [string, string] } };
    const edge2 = { kind: "edge" as const, edge: { between: ["top", "left"] as [string, string] } };
    const sk = withExternal(
      [{ id: "c1", type: "circle", center: [8, 5], radius: 1.5 }],
      [{ id: "x1", type: "line", from: [0, 0], to: [40, 0], source: edge }, { id: "x2", type: "line", from: [0, 0], to: [0, 30], source: edge2 }],
    );
    const r = completeConstraints(sk);
    expect(r.report.dof).toBe(0);
    const d = r.ops.flatMap((o) => (o.op === "constrain" && o.constraint.type === "distance" && o.constraint.refs.length === 2 ? [o.constraint] : []));
    expect(d.map((c) => [c.refs[1], c.value])).toEqual([["x1", 5], ["x2", 8]]);
    expect(r.scheme).toBe("c1: diameter 3 mm, centre 5 mm from x1, centre 8 mm from x2");
    expect(r.ops.some((o) => o.op === "constrain" && (o.constraint.type === "distanceX" || o.constraint.type === "distanceY"))).toBe(false);
  });

  it("a point on an external point is joined to it; a rectangle on an external edge sits on it", () => {
    const sk = parseSketch({ ...rectangleSketch({ id: "r", width: 20, height: 10, at: [5, 0] }), external: [
      { id: "x1", type: "line", from: [0, 0], to: [50, 0], source: src },
      { id: "x2", type: "point", at: [5, 0], source: src },
    ] });
    const r = completeConstraints(sk);
    expect(r.report.dof).toBe(0);
    const c = r.ops.flatMap((o) => (o.op === "constrain" ? [o.constraint] : []));
    expect(c.some((k) => k.type === "coincident" && k.refs.includes("x2"))).toBe(true);
    expect(c.some((k) => k.type === "pointOn" && k.refs[1] === "x1")).toBe(true);
    expect(c.some((k) => k.type === "distanceX" || k.type === "distanceY")).toBe(false);
  });
});
