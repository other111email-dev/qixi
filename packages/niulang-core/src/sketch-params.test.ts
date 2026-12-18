import { describe, expect, it } from "vitest";
import { evaluate, type Quantity } from "./expr.ts";
import { editSketch, newSketch } from "./sketch-edit.ts";
import { applySketchExprs, renameInSketch, sketchExprNames } from "./sketch-params.ts";
import { constraintLabel } from "./sketch-solve.ts";
import { parseSketch } from "./sketch.ts";

/** A line's ends, or a circle's centre, to 6 decimals (the solver stops within 1e-9 of exact). */
const r6 = (v: number) => +v.toFixed(6) + 0;
const ends = (e: unknown) => { const l = e as { from: number[]; to: number[] }; return [...l.from, ...l.to].map(r6); };
const centre = (e: unknown) => (e as { center: number[] }).center.map(r6);

const params = (o: Record<string, string>) => {
  const m = new Map<string, Quantity>();
  for (const [k, v] of Object.entries(o)) m.set(k, evaluate(v, m));
  return m;
};

/** A box from the origin, its width and height named, fully constrained. */
function plate(values: ReadonlyMap<string, Quantity>, w: number | string, h: number | string) {
  return editSketch(newSketch({ id: "s" }), [
    { op: "box", from: [0, 0], to: [10, 10], id: "b" },
    { op: "constrain", constraint: { type: "coincident", refs: ["b-bottom.start", "origin"] } },
    { op: "constrain", constraint: { type: "distanceX", refs: ["b-bottom.start", "b-bottom.end"], value: w, name: "Width" } },
    { op: "constrain", constraint: { type: "distanceY", refs: ["b-right.start", "b-right.end"], value: h, name: "Height" } },
  ], { params: values });
}

describe("sketch dimensions bound to parameters (Niulang D0196)", () => {
  it("a dimension written as an expression keeps it, and its number is worked out", () => {
    const r = plate(params({ plate_w: "40 mm", wall: "2 mm" }), "plate_w", "wall * 10");
    expect(r.report.status).toBe("fully");
    const w = r.sketch.constraints.find((c) => c.name === "Width")!;
    expect(w).toMatchObject({ expr: "plate_w", value: 40 });
    expect(r.sketch.constraints.find((c) => c.name === "Height")).toMatchObject({ expr: "wall * 10", value: 20 });
    expect(ends(r.sketch.elements.find((e) => e.id === "b-right"))).toEqual([40, 0, 40, 20]);
    expect(constraintLabel(w)).toBe("Width = plate_w (40 mm)");
    expect([...sketchExprNames(r.sketch)].sort()).toEqual(["plate_w", "wall"]);
  });

  it("a parameter change moves the numbers, and solving moves the geometry", () => {
    const r = plate(params({ plate_w: "40 mm", wall: "2 mm" }), "plate_w", "wall * 10");
    const a = applySketchExprs(r.sketch, params({ plate_w: "45 mm", wall: "2 mm" }));
    expect(a.errors).toEqual([]);
    expect(a.changed).toHaveLength(1);
    const again = editSketch(a.sketch, [], { params: params({ plate_w: "45 mm", wall: "2 mm" }) });
    expect(ends(again.sketch.elements.find((e) => e.id === "b-right"))).toEqual([45, 0, 45, 20]);
    // Unchanged values: nothing changed, the same object back.
    const same = applySketchExprs(r.sketch, params({ plate_w: "40 mm", wall: "2 mm" }));
    expect(same.changed).toEqual([]);
    expect(same.sketch).toBe(r.sketch);
  });

  it("an edit works bound values out against the parameters as they are now", () => {
    const r = plate(params({ plate_w: "40 mm", wall: "2 mm" }), "plate_w", 20);
    const e = editSketch(r.sketch, [{ op: "set", constraint: "Height", value: 25 }], { params: params({ plate_w: "50 mm", wall: "2 mm" }) });
    expect(e.sketch.constraints.find((c) => c.name === "Width")).toMatchObject({ expr: "plate_w", value: 50 });
  });

  it("review b22: an edit with no parameters given keeps bound dimensions as last worked out (agent dry run, sketch.solve)", () => {
    const r = plate(params({ plate_w: "40 mm", wall: "2 mm" }), "plate_w", 20);
    const e = editSketch(r.sketch, [{ op: "add", element: { type: "point", at: [50, 50] } } as never]);
    expect(e.sketch.constraints.find((c) => c.name === "Width")).toMatchObject({ expr: "plate_w", value: 40 });
    expect(() => editSketch(r.sketch, [{ op: "set", constraint: "Height", value: "wall * 3" }])).toThrow(/wall/);
  });

  it("review b22: a rename the sketch doesn't use leaves it the same object", () => {
    const r = plate(params({ plate_w: "40 mm", wall: "2 mm" }), "plate_w", 20);
    expect(renameInSketch(r.sketch, [["wall", "wall_t"]])).toBe(r.sketch);
    expect(renameInSketch(r.sketch, [["plate_w", "w"]]).constraints.find((c) => c.name === "Width")!.expr).toBe("w");
  });

  it("set: a string binds, a number unbinds", () => {
    const p = params({ plate_w: "40 mm" });
    const r = plate(p, 30, 20);
    const bound = editSketch(r.sketch, [{ op: "set", constraint: "Width", value: "plate_w + 5 mm" }], { params: p });
    expect(bound.sketch.constraints.find((c) => c.name === "Width")).toMatchObject({ expr: "plate_w + 5 mm", value: 45 });
    const unbound = editSketch(bound.sketch, [{ op: "set", constraint: "Width", value: 12 }], { params: p });
    const w = unbound.sketch.constraints.find((c) => c.name === "Width")!;
    expect(w.value).toBe(12);
    expect(w.expr).toBeUndefined();
  });

  it("refuses in words: unknown names, wrong units, a radius not more than 0, an expression on a constraint with no value", () => {
    const p = params({ plate_w: "40 mm", turn: "30 deg" });
    const r = plate(p, 30, 20);
    expect(() => editSketch(r.sketch, [{ op: "set", constraint: "Width", value: "plate_x" }], { params: p })).toThrow(/Width = plate_x: "plate_x" isn't a parameter of this part/);
    expect(() => editSketch(r.sketch, [{ op: "set", constraint: "Width", value: "turn" }], { params: p })).toThrow(/Width needs a length/);
    expect(() => editSketch(r.sketch, [{ op: "set", constraint: "Width", value: "plate_w" }])).toThrow(/has no parameters yet/);
    const c = editSketch(newSketch({ id: "c" }), [{ op: "add", element: { id: "c1", type: "circle", center: [0, 0], radius: 3 } }], {});
    expect(() => editSketch(c.sketch, [{ op: "constrain", constraint: { type: "radius", refs: ["c1"], value: "plate_w - 40 mm" } }], { params: p })).toThrow(/a radius must be more than 0 mm/);
    expect(() => editSketch(c.sketch, [{ op: "constrain", constraint: { type: "horizontal", refs: ["c1"], value: "plate_w" } }], { params: p })).toThrow(/has no value to write as an expression/);
  });

  it("angles bind to angle parameters; a plain number bound to a length is mm", () => {
    const p = params({ tilt: "30 deg" });
    const r = editSketch(newSketch({ id: "a" }), [
      { op: "add", element: { id: "l1", type: "line", from: [0, 0], to: [10, 0] } },
      { op: "add", element: { id: "l2", type: "line", from: [0, 0], to: [10, 5] } },
      { op: "constrain", constraint: { type: "angle", refs: ["l1", "l2"], value: "tilt * 2" } },
      { op: "constrain", constraint: { type: "distance", refs: ["l1.start", "l1.end"], value: "12" } },
    ], { params: p });
    expect(r.sketch.constraints.find((c) => c.type === "angle")).toMatchObject({ value: 60, expr: "tilt * 2" });
    expect(r.sketch.constraints.find((c) => c.type === "distance")).toMatchObject({ value: 12, expr: "12" });
  });

  it("a failing expression keeps the old number and says why; renames follow", () => {
    const r = plate(params({ plate_w: "40 mm" }), "plate_w", 20);
    const a = applySketchExprs(r.sketch, new Map());
    expect(a.errors[0]).toMatch(/Width = plate_w: "plate_w" isn't a parameter/);
    expect(a.sketch.constraints.find((c) => c.name === "Width")!.value).toBe(40);
    const renamed = renameInSketch(r.sketch, [["plate_w", "width"]]);
    expect(renamed.constraints.find((c) => c.name === "Width")!.expr).toBe("width");
  });

  it("sketch format v6: a v5 sketch reads as is", () => {
    const sk = parseSketch({ id: "old", schemaVersion: 5, elements: [], constraints: [], external: [], texts: [] });
    expect(sk.schemaVersion).toBe(6);
  });
});
