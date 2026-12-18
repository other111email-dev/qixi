/**
 * External geometry (sketch v3, Niulang D0094): another sketch's line used as fixed reference geometry, the
 * solver holding it, projection between planes, and the order in which followers re-solve.
 */
import { describe, expect, it } from "vitest";
import { editSketch } from "./sketch-edit.ts";
import { checkSketchSource, followers, projectEdge, projectSketchElement, refreshExternal } from "./sketch-external.ts";
import { parseSketch, type Sketch } from "./sketch.ts";
import { solveSketch } from "./sketch-solve.ts";

const midline = (y = 10): Sketch => parseSketch({ id: "mid", title: "Midline", elements: [{ id: "m", type: "line", from: [0, y], to: [60, y], construction: true }] });
const top = { origin: [0, 0, 4] as [number, number, number], normal: [0, 0, 1] as [number, number, number], xDir: [1, 0, 0] as [number, number, number] };
const resolveFrom = (all: Record<string, Sketch>) => (src: { kind: string; sketch?: string; element?: string }, sk: Sketch) => {
  if (src.kind !== "sketch") throw new Error("only sketches here");
  return projectSketchElement(all[src.sketch!]!, src.element!, sk.plane);
};

/** Three Ø4 holes on the midline, 15 mm apart from x = 15. */
function holes(all: Record<string, Sketch>): Sketch {
  const base = parseSketch({ id: "holes", plane: top, elements: [] });
  const r = editSketch(base, [
    { op: "external", source: { kind: "sketch", sketch: "mid", element: "m" } },
    ...[1, 2, 3].map((i) => ({ op: "add" as const, element: { id: `c${i}`, type: "circle" as const, center: [15 * i, 11] as [number, number], radius: 2 }, infer: false })),
    ...[1, 2, 3].flatMap((i) => [
      { op: "constrain" as const, constraint: { type: "pointOn" as const, refs: [`c${i}.center`, "x1"] } },
      { op: "constrain" as const, constraint: { type: "diameter" as const, refs: [`c${i}`], value: 4 } },
      { op: "constrain" as const, constraint: { type: "distanceX" as const, refs: ["origin", `c${i}.center`], value: 15 * i } },
    ]),
  ], { resolve: resolveFrom(all) as never });
  return r.sketch;
}

describe("external geometry (D0094)", () => {
  it("a sketch uses another sketch's midline: fixed for the solver, the holes sit on it, fully constrained", () => {
    const all = { mid: midline() };
    const sk = holes(all);
    expect(sk.schemaVersion).toBe(6);
    expect(sk.external).toEqual([{ id: "x1", type: "line", from: [0, 10], to: [60, 10], source: { kind: "sketch", sketch: "mid", element: "m" } }]);
    const r = solveSketch(sk);
    expect(r.report.status).toBe("fully");
    expect(r.report.dof).toBe(0);
    for (const c of r.sketch.elements) expect(c.type === "circle" && c.center[1]).toBeCloseTo(10, 9);
    // The external line didn't move, and isn't listed as free.
    expect(r.sketch.external[0]).toMatchObject({ from: [0, 10], to: [60, 10] });
  });

  it("move the midline: the referring sketch refreshes and re-solves, all three holes follow", () => {
    const all = { mid: midline() };
    const sk = solveSketch(holes(all)).sketch;
    const moved = refreshExternal(sk, (id) => (id === "mid" ? midline(12.5) : undefined));
    expect(moved.changed).toBe(true);
    const r = solveSketch(moved.sketch);
    expect(r.report.status).toBe("fully");
    expect(r.sketch.elements.map((e) => (e.type === "circle" ? e.center : null))).toEqual([[15, 12.5], [30, 12.5], [45, 12.5]].map(([x, y]) => [expect.closeTo(x!, 9), expect.closeTo(y!, 9)]));
    // A source that went away: the geometry stays, marked missing, and the sketch still solves.
    const gone = refreshExternal(r.sketch, () => undefined);
    expect(gone.sketch.external[0]).toMatchObject({ from: [0, 12.5], missing: expect.stringContaining("isn't there any more") });
    expect(solveSketch(gone.sketch).report.status).toBe("fully");
  });

  it("an external point can't be moved by a drag, and a conflicting constraint on it is named", () => {
    const all = { mid: midline() };
    const sk = holes(all);
    const r = editSketch(sk, [{ op: "constrain", constraint: { type: "distanceY", refs: ["origin", "x1.start"], value: 3 } }], { resolve: resolveFrom(all) as never });
    expect(r.report.status).toBe("over");
    expect(r.sketch.external[0]).toMatchObject({ from: [0, 10] });
  });

  it("using the same source twice reuses it; removing it takes its constraints", () => {
    const all = { mid: midline() };
    const sk = holes(all);
    const again = editSketch(sk, [{ op: "external", source: { kind: "sketch", sketch: "mid", element: "m" } }], { resolve: resolveFrom(all) as never });
    expect(again.made).toEqual(["x1"]);
    expect(again.sketch.external).toHaveLength(1);
    const gone = editSketch(sk, [{ op: "remove", ids: ["x1"] }]);
    expect(gone.sketch.external).toEqual([]);
    expect(gone.sketch.constraints.some((c) => c.refs.includes("x1"))).toBe(false);
    expect(() => editSketch(sk, [{ op: "external", source: { kind: "sketch", sketch: "mid", element: "m" } }])).toThrow(/resolved by the knowledge base/);
  });

  it("projection between planes: a line keeps its ends, a line square to the sketch is a point, a tilted circle is an ellipse (D0160)", () => {
    const side = parseSketch({ id: "side", plane: { origin: [0, 0, 0], normal: [0, -1, 0], xDir: [1, 0, 0] }, elements: [
      { id: "v", type: "line", from: [5, 0], to: [5, 8] },
      { id: "h", type: "line", from: [0, 3], to: [20, 3] },
      { id: "c", type: "circle", center: [10, 4], radius: 1 },
    ] });
    // XZ plane's (x, y) = world (x, z); seen on XY at z = 4.
    expect(projectSketchElement(side, "v", top)).toEqual({ type: "point", at: [5, 0] });
    expect(projectSketchElement(side, "h", top)).toEqual({ type: "line", from: [0, 0], to: [20, 0] });
    // A full circle square to the sketch projects to a line through its centre.
    const flat = projectSketchElement(side, "c", top) as { type: string; from: number[]; to: number[] };
    expect(flat.type).toBe("line");
    expect([flat.from, flat.to].map((p) => p[0]!).sort((a, b) => a - b)).toEqual([9, 11]);
    // Refused in words until D0160; now an ellipse: the radius along the shared line, × cos 45° across it.
    const el = projectEdge({ type: "circle", center: [0, 0, 0], normal: [0, 1, 1], radius: 2 }, top);
    expect(el).toMatchObject({ type: "ellipse", major: 2 });
    expect(el.type === "ellipse" && el.minor).toBeCloseTo(Math.SQRT2, 9);
    // An arc seen from the other side runs the other way.
    expect(projectEdge({ type: "circle", center: [0, 0, 0], normal: [0, 0, -1], radius: 2, from: [2, 0, 0], to: [0, -2, 0] }, top)).toEqual({ type: "arc", from: [2, 0], to: [0, -2], center: [0, 0], ccw: false });
  });

  it("no circular references; other items' sketches aren't allowed; followers come nearest first", () => {
    const mid = midline();
    const a = { ...parseSketch({ id: "a", elements: [] }), external: [{ id: "x1", type: "line" as const, from: [0, 0] as [number, number], to: [1, 0] as [number, number], source: { kind: "sketch" as const, sketch: "mid", element: "m" } }] };
    const b = { ...parseSketch({ id: "b", elements: [] }), external: [{ id: "x1", type: "line" as const, from: [0, 0] as [number, number], to: [1, 0] as [number, number], source: { kind: "sketch" as const, sketch: "a", element: "x1" } }] };
    const all = new Map([["mid", { sketch: mid, item: "pick" }], ["a", { sketch: a, item: "pick" }], ["b", { sketch: b, item: "pick" }], ["other", { sketch: midline(), item: "lid" }]]);
    expect(() => checkSketchSource(all, { id: "mid", item: "pick" }, { kind: "sketch", sketch: "b", element: "x1" })).toThrow(/circular/);
    expect(() => checkSketchSource(all, { id: "a", item: "pick" }, { kind: "sketch", sketch: "other", element: "m" })).toThrow(/another item/);
    expect(() => checkSketchSource(all, { id: "a", item: "pick" }, { kind: "sketch", sketch: "a", element: "m" })).toThrow(/its own/);
    expect(followers(new Map([["mid", mid], ["b", b], ["a", a]]), "mid")).toEqual(["a", "b"]);
  });

  it("v2 sketches read as v3 with no external geometry", () => {
    const v2 = parseSketch({ id: "old", schemaVersion: 2, elements: [{ id: "c", type: "circle", center: [0, 0], radius: 1 }], constraints: [] });
    expect(v2).toMatchObject({ schemaVersion: 6, external: [] });
    expect(() => parseSketch({ id: "bad", elements: [{ id: "x1", type: "point", at: [0, 0] }], external: [{ id: "x1", type: "point", at: [0, 0], source: { kind: "sketch", sketch: "s", element: "p" } }] })).toThrow(/also an element's id/);
  });
});
