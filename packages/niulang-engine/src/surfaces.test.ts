/**
 * Batch 21 item F's surfaces in the engine (Niulang D0179–D0181): surfaces extruded and revolved from sketches, fill
 * and ruled surfaces, trim, knit into a solid. Closed shapes made of surfaces and knitted, their volumes against the
 * formulas; the FreeCAD checks are in surfaces-freecad.test.ts.
 */
import { type BuildResult, type BuildStep, type Engine, parseSketch } from "@niulang/core";
import { JobRunner } from "@zhinu/server/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testEngine } from "./test-engine.ts";
import { BOX, CAN, circle, lineAt, rect, SLANT, xyAt } from "./test-surfaces.ts";

const ok = (r: BuildResult, steps: BuildStep[]) => expect(r.steps.map((s) => `${s.feature}:${s.status}${s.error ? ` ${s.error}` : ""}`)).toEqual(steps.map((s) => `${s.id}:ok`));
const area = (r: BuildResult, ref: string) => r.names.find((n) => n.ref === ref)!.faces.reduce((s, f) => s + f.area, 0);

describe("batch 21 item F: surfaces (engine)", () => {
  const runner = new JobRunner();
  let e: Engine;
  beforeAll(() => {
    e = testEngine({ runner, name: "engine:surfaces" });
  });
  afterAll(() => e.close());
  const build = async (steps: BuildStep[], good = true) => {
    const r = await e.call("build", { steps });
    if (good) ok(r, steps);
    return r;
  };

  it("a can from a revolved surface and two fills, knitted into a solid (π r² h)", async () => {
    const r = await build(CAN);
    expect(r.props!.solids).toBe(1);
    expect(r.props!.faces).toBe(3);
    expect(r.props!.valid).toBe(true);
    expect(r.props!.volume).toBeCloseTo(Math.PI * 100 * 30, 3);
    expect(r.surfaces).toBeUndefined();
    expect(area(r, "ref-side-side-l")).toBeCloseTo(2 * Math.PI * 10 * 30, 3);
    expect(area(r, "ref-bottom-face")).toBeCloseTo(Math.PI * 100, 3);
    expect(r.names.find((n) => n.ref === "ref-top-face")!.geometry).toMatchObject({ type: "plane" });
    // Before the knit: three open surfaces shown with no solid.
    const open = await build(CAN.slice(0, 3));
    expect(open.surfaces?.map((x) => x.feature)).toEqual(["side", "bottom", "top"]);
    expect(open.props!.volume).toBe(0);
    expect(open.props!.solids).toBe(0);
    expect(open.names.map((n) => n.ref).sort()).toEqual(["ref-bottom-face", "ref-side-side-l", "ref-top-face"]);
  }, 120_000);

  it("a box from four extruded walls, a fill from their open edges and a fill from a sketch (20 × 10 × 15)", async () => {
    const r = await build(BOX);
    expect(r.props!.volume).toBeCloseTo(3000, 6);
    expect(r.props!.faces).toBe(6);
    for (const x of ["a", "b", "c", "d"]) expect(r.names.some((n) => n.ref === `ref-walls-side-${x}`)).toBe(true);
    expect(area(r, "ref-walls-side-a")).toBeCloseTo(300, 6);
    expect(area(r, "ref-floor-face")).toBeCloseTo(200, 6);
  }, 120_000);

  it("trim each by the other: a cylinder cut slanted (π r² × the height at the axis)", async () => {
    const r = await build(SLANT);
    expect(r.props!.solids).toBe(1);
    expect(r.props!.faces).toBe(3);
    expect(r.props!.volume).toBeCloseTo(Math.PI * 100 * 20, 2);
    // The slanted face is the plane inside the tube: an ellipse of semi-axes 10 and 10·√1.25.
    expect(area(r, "ref-plane-face")).toBeCloseTo(Math.PI * 10 * 10 * Math.sqrt(1.25), 2);
    // `remove` takes the picked piece away instead: the tube above the plane.
    const up = await build([...SLANT.slice(0, 2), { id: "t1", op: "trim", surface: "tube", by: "plane", at: [10, 0, 5], remove: true }]);
    expect(up.surfaces!.find((x) => x.feature === "tube")!.area).toBeCloseTo(2 * Math.PI * 10 * 20, 2); // 40 − the mean 20
  }, 120_000);

  it("a knit that doesn't close says so and shows its open edges; knit as a surface; knit joined to a solid and cut from it", async () => {
    const r = await build([CAN[0]!, CAN[1]!, { id: "k", op: "knit", surfaces: ["side", "bottom"] }], false);
    expect(r.steps.at(-1)).toMatchObject({ feature: "k", status: "failed" });
    expect(r.steps.at(-1)!.error).toMatch(/don't close: 1 open edge/);
    expect(r.failedEdges?.feature).toBe("k");
    expect(r.failedEdges?.lines.length).toBe(1);
    // As a surface: one sheet under the knit's id.
    const s = await build([CAN[0]!, CAN[1]!, { id: "k", op: "knit", surfaces: ["side", "bottom"], solid: false }]);
    expect(s.surfaces).toEqual([{ feature: "k", faces: 2, area: expect.closeTo(2 * Math.PI * 10 * 30 + Math.PI * 100, 3) }]);
    // Joined to a 40 × 40 × 10 plate under it (the can stands on it from z = 0).
    const plate: BuildStep = { id: "plate", op: "pad", sketch: rect("p", [-20, -20], [20, 20], -10), length: 10 };
    const j = await build([plate, ...CAN]);
    expect(j.props!.volume).toBeCloseTo(16000 + Math.PI * 100 * 30, 2);
    // Cut from a block: a round pocket.
    const block: BuildStep = { id: "block", op: "pad", sketch: rect("b", [-20, -20], [20, 20], 10), length: 30 };
    const c = await build([block, ...CAN.slice(0, 3), { id: "can", op: "knit", surfaces: ["side", "bottom", "top"], operation: "cut" }]);
    expect(c.props!.volume).toBeCloseTo(48000 - Math.PI * 100 * 20, 2);
  }, 120_000);

  it("a fill through a loop that isn't flat (an extruded arc's open edges) is a smooth surface near the arc's", async () => {
    const arc = parseSketch({ id: "arc", title: "arc", plane: xyAt(0), elements: [{ id: "a", type: "arc", from: [10, 0], to: [0, 10], center: [0, 0], ccw: true }] });
    const r = await build([{ id: "w", op: "surface-extrude", sketch: arc, length: 10 }, { id: "f", op: "fill", edges: [{ surface: "w" }] }]);
    const f = r.surfaces!.find((x) => x.feature === "f")!;
    expect(f.faces).toBe(1);
    expect(r.names.find((n) => n.ref === "ref-f-face")!.geometry.type).not.toBe("plane");
    expect(Math.abs(f.area - (Math.PI / 2) * 10 * 10) / ((Math.PI / 2) * 10 * 10)).toBeLessThan(0.01);
    // Several loops and no point: the words say where they are.
    const two = await build([CAN[0]!, { id: "f", op: "fill", edges: [{ surface: "side" }] }], false);
    expect(two.steps.at(-1)!.error).toMatch(/2 loops of open edges; say which with a point near it/);
  }, 120_000);

  it("a ruled surface between two lines, and the orientation turned round", async () => {
    const steps: BuildStep[] = [{ id: "r", op: "ruled", curves: [{ sketch: lineAt("a", [0, 0], [10, 0], 0) }, { sketch: lineAt("b", [0, 0], [10, 0], 5) }] }];
    const r = await build(steps);
    expect(r.surfaces![0]!.area).toBeCloseTo(50, 6);
    // Reversed: the straight lines cross over in the middle (the two lines are in one plane): two triangles, 25 mm².
    const t = await build([{ ...steps[0]!, orientation: "reversed" } as BuildStep]);
    expect(t.surfaces![0]!.area).toBeCloseTo(25, 0); // GProp integrates across the fold only roughly (25.29)
    // Automatic (FreeCAD's makeElementRuledSurface): the second line drawn the other way is turned round, no twist.
    const a = await build([{ id: "r", op: "ruled", curves: [{ sketch: lineAt("a", [0, 0], [10, 0], 0) }, { sketch: lineAt("b", [10, 0], [0, 0], 5) }] }]);
    expect(a.surfaces![0]!.area).toBeCloseTo(50, 6);
  }, 120_000);
});
