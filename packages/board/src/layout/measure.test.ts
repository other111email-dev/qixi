import { describe, expect, it } from "vitest";
import { clockAmpBoard } from "./route-fixtures.ts";
import { liveMeasurements, measureBetween, placeMeasureLabel, resolveAnchor, snapMeasurePoint, type LayoutMeasurementNode } from "./measure.ts";
import type { Layout } from "./model.ts";

const mm = (v: number) => Math.round(v * 1e6);
const P = (x: number, y: number) => ({ x: mm(x), y: mm(y) });

describe("layout measure (e11, D0495)", () => {
  it("distance, Δx and Δy come from one pair of points (the 4.300 / −4.500 case)", () => {
    const n = measureBetween(P(10, 10), P(10, 5.5));
    expect(n.distance).toBe(mm(4.5));
    expect(n.dx).toBe(0);
    expect(n.dy).toBe(-mm(4.5));
    expect(Math.hypot(n.dx, n.dy)).toBe(n.distance);
    expect(n.angle).toBeCloseTo(90);
  });

  it("snaps to a pad centre before its edge, to a board outline corner, else a free point", () => {
    const db = clockAmpBoard();
    // C1 at (31, 15), pad 2 at +0.95 mm.
    const hit = snapMeasurePoint(db, P(31.97, 15.05), mm(0.3));
    expect(hit?.anchor).toEqual({ on: "pad", part: "C1", pad: "2" });
    expect(hit?.at).toEqual(P(31.95, 15));
    const corner = snapMeasurePoint(db, P(49.9, 0.1), mm(0.3));
    expect(corner?.anchor).toEqual({ on: "shape", id: "edge", vertex: 1, was: P(50, 0) });
    expect(corner?.words).toBe("the board outline corner");
    // On the outline's edge, away from corners: a point along it.
    const edge = snapMeasurePoint(db, P(30, 39.9), mm(0.3));
    expect(edge?.anchor).toMatchObject({ on: "shape", id: "edge", seg: 2 });
    expect(edge?.at.y).toBe(mm(40));
    expect(snapMeasurePoint(db, P(3, 37), mm(0.3))).toBeUndefined();
  });

  it("a measurement between two pads follows when a part moves; a free point stays", () => {
    const db = clockAmpBoard();
    const node: LayoutMeasurementNode = {
      id: "m1", kind: "measurement", schemaVersion: 1, name: "Measurement 1",
      uses: { a: { on: "pad", part: "C1", pad: "1" }, b: { on: "pad", part: "C1", pad: "2" } }, from: P(30.05, 15), to: P(31.95, 15),
    };
    expect(liveMeasurements(db, [node])[0]!.numbers.distance).toBe(mm(1.9));
    const moved: Layout = { ...db, cells: db.cells.map((c) => (c.name === "board" ? { ...c, instances: c.instances.map((i) => (i.name === "C1" ? { ...i, rotation: 90, at: P(40, 30) } : i)) } : c)) };
    const m = liveMeasurements(moved, [{ ...node, uses: { a: { on: "pad", part: "C1", pad: "1" }, b: { on: "pad", part: "R6", pad: "1" } } }])[0]!;
    expect(m.state).toBe("ok");
    expect(m.from.x).toBe(mm(40));
    expect(m.between).toEqual(["C1 pad 1", "R6 pad 1"]);
    expect(resolveAnchor(moved, { on: "point", at: P(1, 2) }).at).toEqual(P(1, 2));
    const gone = liveMeasurements({ ...db, cells: db.cells.map((c) => (c.name === "board" ? { ...c, instances: c.instances.filter((i) => i.name !== "C1") } : c)) }, [node])[0]!;
    expect(gone.state).toBe("lost");
    expect(gone.from).toEqual(node.from);
  });

  it("an end on a shape's segment or vertex follows its points, and is lost when they're gone (not moved to another segment)", () => {
    const db = clockAmpBoard();
    const withEdge = (points: { x: number; y: number }[]): Layout => ({ ...db, cells: db.cells.map((c) => (c.name === "board" ? { ...c, shapes: c.shapes.map((x) => (x.id === "edge" ? { ...x, geom: { type: "polygon" as const, points, width: mm(0.1), filled: false } } : x)) } : c)) });
    // On the bottom edge (50,40) → (0,40), and on the corner (50,40).
    const onEdge = snapMeasurePoint(db, P(30, 39.9), mm(0.3))!.anchor;
    const onCorner = snapMeasurePoint(db, P(49.9, 39.9), mm(0.3))!.anchor;
    expect(onEdge).toMatchObject({ seg: 2, ends: [P(50, 40), P(0, 40)] });
    expect(resolveAnchor(db, onEdge).at).toEqual(P(30, 40));
    // A vertex added on the top edge: the indices shift; the same segment and corner are found, the point stays.
    const added = withEdge([P(0, 0), P(25, -5), P(50, 0), P(50, 40), P(0, 40)]);
    expect(resolveAnchor(added, onEdge)).toMatchObject({ at: P(30, 40) });
    expect(resolveAnchor(added, onEdge).lost).toBeUndefined();
    expect(resolveAnchor(added, onCorner).at).toEqual(P(50, 40));
    // The bottom edge split by a new vertex: that segment is gone, so the end is lost, drawn where it was.
    const split = withEdge([P(0, 0), P(50, 0), P(50, 40), P(20, 42), P(0, 40)]);
    const r = resolveAnchor(split, onEdge, P(30, 40));
    expect(r.lost).toMatch(/segment it was on is gone/);
    expect(r.at).toEqual(P(30, 40));
    // The corner removed: lost (not the next corner).
    expect(resolveAnchor(withEdge([P(0, 0), P(50, 0), P(0, 40)]), onCorner).lost).toMatch(/point it was on is gone/);
  });

  it("the label sits at the middle of the line, beside it, on the side that covers less", () => {
    const a = { x: 100, y: 200 }, b = { x: 300, y: 200 };
    const free = placeMeasureLabel(a, b, { w: 60, h: 18 }, []);
    expect(free.cx).toBe(200);
    expect(free.cy).toBeLessThan(200);
    // Something above the middle: it goes below.
    const below = placeMeasureLabel(a, b, { w: 60, h: 18 }, [{ x: 150, y: 160, w: 100, h: 38 }]);
    expect(below.cy).toBeGreaterThan(200);
    expect(below.overlap).toBe(0);
    // Never at an end.
    for (const p of [free, below]) expect(Math.min(Math.abs(p.cx - a.x), Math.abs(p.cx - b.x))).toBeGreaterThan(30);
    // Upright: a line drawn right to left still reads left to right.
    expect(Math.abs(placeMeasureLabel(b, a, { w: 60, h: 18 }, []).angle)).toBeLessThan(1e-9);
  });
});
