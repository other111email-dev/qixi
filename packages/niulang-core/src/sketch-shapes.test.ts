/** Slot and polygon (batch 43 n9, Niulang 0240): drawn in one step, joined and constrained, free only in place and size. */
import { describe, expect, it } from "vitest";
import { editSketch, newSketch, type SketchOp } from "./sketch-edit.ts";
import { profileOf } from "./sketch.ts";

const draw = (ops: SketchOp[], agent = false) => editSketch(newSketch({ id: "s" }), ops, agent ? { writer: "agent" } : {});

describe("slot", () => {
  const slanted: SketchOp = { op: "slot", from: [10, 10], to: [40, 25], width: 8, id: "q" };
  it("is one closed outline with 5 numbers free: two centres and the width", () => {
    const r = draw([slanted]);
    expect(r.report).toMatchObject({ status: "under", dof: 5 });
    const p = profileOf(r.sketch);
    expect(p.loops).toHaveLength(1);
    expect(p.loops[0]!.steps.map((x) => x.element).sort()).toEqual(["q-end1", "q-end2", "q-side1", "q-side2"]);
  });
  it("its dimensions drive it: radius and centre distance", () => {
    const r = draw([{ op: "slot", from: [0, 0], to: [30, 0], width: 8, id: "q", infer: true },
      { op: "constrain", constraint: { type: "radius", refs: ["q-end1"], value: 3 } },
      { op: "constrain", constraint: { type: "distance", refs: ["q-end1.center", "q-end2.center"], value: 50 } }]);
    // Drawn from the origin and level: held there, so two sizes finish it.
    expect(r.report.status).toBe("fully");
    const arc = r.sketch.elements.find((e) => e.id === "q-end2")!;
    expect(arc.type === "arc" && [...arc.center, Math.hypot(arc.from[0] - arc.center[0], arc.from[1] - arc.center[1])].map((x) => +x.toFixed(6))).toEqual([50, 0, 3]);
  });
  it("agents' slots aren't snapped; a slot without length or width is refused", () => {
    expect(draw([{ ...slanted, from: [0, 0], to: [30, 0] } as SketchOp], true).report.dof).toBe(5);
    expect(() => draw([{ op: "slot", from: [1, 1], to: [1, 1], width: 4 }])).toThrow(/centres apart/);
    expect(() => draw([{ op: "slot", from: [0, 0], to: [9, 0], width: 0 }])).toThrow(/width above 0/);
  });
});

describe("polygon", () => {
  it("a hexagon: 4 numbers free (centre, size, turn), equal sides; across the flats drives it", () => {
    const r = draw([{ op: "polygon", center: [20, 20], to: [30, 20], sides: 6, id: "h" }]);
    expect(r.report).toMatchObject({ status: "under", dof: 4 });
    expect(profileOf(r.sketch).loops[0]!.steps).toHaveLength(6);
    // Side 1 runs from the corner at 0° to the one at 60°; side 4 is opposite.
    const af = draw([{ op: "polygon", center: [20, 20], to: [30, 20], sides: 6, id: "h" }, { op: "constrain", constraint: { type: "distance", refs: ["h-1.start", "h-4"], value: 13 } }]);
    const circle = af.sketch.elements.find((e) => e.id === "h-circle")!;
    expect(circle.type === "circle" && circle.radius).toBeCloseTo(13 / Math.sqrt(3), 6);
    expect(circle.construction).toBe(true);
  });
  it("on the origin when drawn there; sides checked", () => {
    expect(draw([{ op: "polygon", center: [0, 0], to: [0, 5], sides: 3 }]).report.dof).toBe(2);
    expect(() => draw([{ op: "polygon", center: [0, 0], to: [5, 0], sides: 2 }])).toThrow(/3 to 100 sides/);
    expect(() => draw([{ op: "polygon", center: [0, 0], to: [5, 0], sides: 5.5 }])).toThrow(/3 to 100 sides/);
  });
});
