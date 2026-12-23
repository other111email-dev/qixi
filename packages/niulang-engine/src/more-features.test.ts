/**
 * Batch 20 item D's features in the engine (Niulang D0169–D0171): variable-radius and face-to-face fillets, ribs,
 * thickened faces, patterns along a curve and from a table. Volumes and areas against the formulas; the FreeCAD
 * checks are in more-features-freecad.test.ts.
 */
import { type BuildResult, type BuildStep, type Engine, parseSketch, planeFrame, type Sketch, type Vec3 } from "@niulang/core";
import { JobRunner } from "@zhinu/server/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testEngine } from "./test-engine.ts";

type P = [number, number];
const xyAt = (z: number) => ({ origin: [0, 0, z] as Vec3, normal: [0, 0, 1] as Vec3, xDir: [1, 0, 0] as Vec3 });
const rect = (id: string, [x0, y0]: P, [x1, y1]: P, z = 0): Sketch => parseSketch({ id, title: id, plane: xyAt(z), elements: [
  { id: "a", type: "line", from: [x0, y0], to: [x1, y0] }, { id: "b", type: "line", from: [x1, y0], to: [x1, y1] },
  { id: "c", type: "line", from: [x1, y1], to: [x0, y1] }, { id: "d", type: "line", from: [x0, y1], to: [x0, y0] }] });
const circle = (id: string, c: P, r: number, z = 0): Sketch => parseSketch({ id, title: id, plane: xyAt(z), elements: [{ id: "o", type: "circle", center: c, radius: r }] });
/** A sketch on the plane y = 10 (normal +y, x along x), lines given by their 3D ends. */
const xzAt10 = { origin: [0, 10, 0] as Vec3, normal: [0, 1, 0] as Vec3, xDir: [1, 0, 0] as Vec3 };
const uv = (p: Vec3): P => {
  const f = planeFrame(xzAt10);
  const d = [p[0] - f.origin[0], p[1] - f.origin[1], p[2] - f.origin[2]];
  return [d[0]! * f.x[0] + d[1]! * f.x[1] + d[2]! * f.x[2], d[0]! * f.y[0] + d[1]! * f.y[1] + d[2]! * f.y[2]];
};
const ribLine = (id: string, a: Vec3, b: Vec3): Sketch => parseSketch({ id, title: id, plane: xzAt10, elements: [{ id: "l", type: "line", from: uv(a), to: uv(b) }] });
const K = 1 - Math.PI / 4; // what a fillet of radius r takes off a right-angled corner: K r²

const ok = (r: BuildResult, steps: BuildStep[]) => expect(r.steps.map((s) => `${s.feature}:${s.status}${s.error ? ` ${s.error}` : ""}`)).toEqual(steps.map((s) => `${s.id}:ok`));
const area = (r: BuildResult, ref: string) => r.names.find((n) => n.ref === ref)!.faces.reduce((s, f) => s + f.area, 0);

describe("batch 20 item D: more features (engine)", () => {
  const runner = new JobRunner();
  let e: Engine;
  beforeAll(() => {
    e = testEngine({ runner, name: "engine:more-features" });
  });
  afterAll(() => e.close());
  const build = async (steps: BuildStep[]) => {
    const r = await e.call("build", { steps });
    ok(r, steps);
    return r;
  };
  const cube: BuildStep = { id: "p", op: "pad", sketch: rect("box", [0, 0], [20, 20]), length: 20 };

  it("a variable-radius fillet: 1 mm at x = 0, 4 mm at x = 20 (the end faces lose K r²), swapped by `from`", async () => {
    const steps: BuildStep[] = [cube, { id: "f", op: "fillet", edges: [{ between: ["ref-p-end", "ref-p-side-a"] }], radius: 1, radius2: 4, from: [0, 0, 20] }];
    const r = await build(steps);
    expect(area(r, "ref-p-side-d")).toBeCloseTo(400 - K * 1, 4); // x = 0
    expect(area(r, "ref-p-side-b")).toBeCloseTo(400 - K * 16, 4); // x = 20
    expect(r.props!.volume).toBeLessThan(8000 - K * 20 * 1);
    expect(r.props!.volume).toBeGreaterThan(8000 - K * 20 * 16);
    const s = await build([cube, { id: "f", op: "fillet", edges: [{ between: ["ref-p-end", "ref-p-side-a"] }], radius: 1, radius2: 4, from: [20, 0, 20] }]);
    expect(area(s, "ref-p-side-b")).toBeCloseTo(400 - K * 1, 4);
    expect(area(s, "ref-p-side-d")).toBeCloseTo(400 - K * 16, 4);
    expect(s.props!.volume).toBeCloseTo(r.props!.volume, 4);
  }, 120_000);

  it("face-to-face fillets: faces that meet (an edge fillet), two faces across a chamfer (convex) and across a slot (concave)", async () => {
    const meet = await build([cube, { id: "ff", op: "face-fillet", faces: ["ref-p-end", "ref-p-side-a"], radius: 3 }]);
    expect(meet.props!.volume).toBeCloseTo(8000 - K * 9 * 20, 4);
    expect(meet.names.find((n) => n.ref === "ref-ff-e1")?.geometry).toMatchObject({ type: "axis", radius: 3 });
    // A 1 mm chamfer first: the top and the side no longer meet; a 4 mm round between them replaces the chamfer.
    const convex = await build([cube, { id: "c", op: "chamfer", edges: [{ between: ["ref-p-end", "ref-p-side-a"] }], chamferType: "equal", size: 1 }, { id: "ff", op: "face-fillet", faces: ["ref-p-end", "ref-p-side-a"], radius: 4 }]);
    expect(convex.props!.volume).toBeCloseTo(8000 - K * 16 * 20, 3);
    expect(convex.names.find((n) => n.ref === "ref-ff-e1")?.geometry).toMatchObject({ type: "axis", radius: 4 });
    // An L (a 40 × 20 × 5 base and a 5 thick, 40 tall wall at x 0..5), a slot cut along its inside corner, then a 4 mm round
    // between the base's top and the wall's inside face: it fills the corner over the slot.
    const L: BuildStep[] = [
      { id: "base", op: "pad", sketch: rect("base", [0, 0], [40, 20]), length: 5 },
      { id: "wall", op: "pad", sketch: rect("wall", [0, 0], [5, 20]), length: 40 },
    ];
    const plain = await build(L);
    const lVol = 40 * 20 * 5 + 5 * 20 * 35;
    expect(plain.props!.volume).toBeCloseTo(lVol, 4);
    const slot: BuildStep = { id: "slot", op: "pocket", sketch: rect("slot", [4, 0], [6, 20], 6), length: 2 };
    const concave = await build([...L, slot, { id: "ff", op: "face-fillet", faces: ["ref-base-end", "ref-wall-side-b"], radius: 4 }]);
    expect(concave.props!.volume).toBeCloseTo(lVol - 3 * 20 + K * 16 * 20, 3);
    expect(concave.names.find((n) => n.ref === "ref-ff-e1")?.geometry).toMatchObject({ type: "axis", radius: 4 });
  }, 180_000);

  it("a rib across the inside corner of an L: a 20 × 20 triangle, 2 mm thick; a shorter line is carried on to the body", async () => {
    const L: BuildStep[] = [
      { id: "base", op: "pad", sketch: rect("base", [0, 0], [40, 20]), length: 5 },
      { id: "wall", op: "pad", sketch: rect("wall", [0, 0], [5, 20]), length: 40 },
    ];
    const lVol = 40 * 20 * 5 + 5 * 20 * 35;
    const full = await build([...L, { id: "rib", op: "rib", sketch: ribLine("rib", [5, 10, 25], [25, 10, 5]), thickness: 2, side: "both" }]);
    expect(full.props!.volume).toBeCloseTo(lVol + 200 * 2, 3);
    expect(full.names.find((n) => n.ref === "ref-rib-side-l")?.geometry).toMatchObject({ type: "plane" });
    expect(full.names.find((n) => n.ref === "ref-rib-start")?.geometry).toMatchObject({ type: "plane", normal: [0, -1, 0] });
    const short = await build([...L, { id: "rib", op: "rib", sketch: ribLine("rib", [10, 10, 20], [20, 10, 10]), thickness: 2, side: "first" }]);
    expect(short.props!.volume).toBeCloseTo(lVol + 200 * 2, 3);
    expect(short.props!.bbox[0][1]).toBeCloseTo(0, 6);
    // Flipped: the other side of the line is open (it runs out past the L), so it says so.
    const r = await e.call("build", { steps: [...L, { id: "rib", op: "rib", sketch: ribLine("rib", [5, 10, 25], [25, 10, 5]), thickness: 2, side: "both", flip: true }] });
    expect(r.steps[2]).toMatchObject({ status: "failed", error: expect.stringMatching(/doesn't close a gap/) });
  }, 180_000);

  it("thicken: the top face out 3 mm (joined), a side in 2 mm (cut); the far face named", async () => {
    const out = await build([cube, { id: "t", op: "thicken", faces: ["ref-p-end"], thickness: 3, side: "out" }]);
    expect(out.props!.volume).toBeCloseTo(8000 + 1200, 4);
    expect(out.props!.bbox[1][2]).toBeCloseTo(23, 6);
    expect(out.names.find((n) => n.ref === "ref-t-end")?.geometry).toMatchObject({ type: "plane", normal: [0, 0, 1] });
    const inn = await build([cube, { id: "t", op: "thicken", faces: ["ref-p-side-a"], thickness: 2, side: "in" }]);
    expect(inn.props!.volume).toBeCloseTo(8000 - 800, 4);
    expect(inn.props!.bbox[0][1]).toBeCloseTo(2, 6);
  }, 120_000);

  it("patterns along a curve (a line, a quarter circle with and without turning) and from a table", async () => {
    const plate: BuildStep = { id: "pl", op: "pad", sketch: rect("plate", [0, 0], [100, 100]), length: 5 };
    const hole: BuildStep = { id: "h", op: "pocket", sketch: circle("hole", [10, 50], 2, 5), length: 0, type: "through-all" };
    const holeV = Math.PI * 4 * 5;
    const line = parseSketch({ id: "path", title: "path", plane: xyAt(0), elements: [{ id: "l", type: "line", from: [10, 50], to: [50, 50] }] });
    const r1 = await build([plate, hole, { id: "pt", op: "pattern", pattern: "curve", features: ["h"], occurrences: 3, path: line }]);
    expect(r1.props!.volume).toBeCloseTo(100 * 100 * 5 - 3 * holeV, 3);
    const at = (r: BuildResult, ref: string) => (r.names.find((n) => n.ref === ref)!.geometry as { origin: Vec3 }).origin;
    expect(at(r1, "ref-pt-3-h-side-o").slice(0, 2).map((x) => +x.toFixed(6))).toEqual([50, 50]);
    // A quarter circle about (50, 50), radius 40, from (10, 50) round to (50, 90): copies at 0°, 45°, 90° along it.
    const arc = parseSketch({ id: "arc", title: "arc", plane: xyAt(0), elements: [{ id: "a", type: "arc", from: [10, 50], to: [50, 90], center: [50, 50], ccw: false }] });
    const r2 = await build([plate, hole, { id: "pt", op: "pattern", pattern: "curve", features: ["h"], occurrences: 3, path: arc }]);
    expect(r2.props!.volume).toBeCloseTo(100 * 100 * 5 - 3 * holeV, 3);
    const mid = at(r2, "ref-pt-2-h-side-o");
    expect(mid[0]).toBeCloseTo(50 - 40 * Math.SQRT1_2, 3);
    expect(mid[1]).toBeCloseTo(50 + 40 * Math.SQRT1_2, 3);
    // A slot 10 long along the path's start tangent (+y there): turned with the path, the last copy lies along x.
    const slot: BuildStep = { id: "s", op: "pocket", sketch: rect("slot", [9, 45], [11, 55], 5), length: 0, type: "through-all" };
    const turned = await build([plate, slot, { id: "pt", op: "pattern", pattern: "curve", features: ["s"], occurrences: 2, path: arc, align: true }]);
    const n = (r: BuildResult, ref: string) => (r.names.find((x) => x.ref === ref)!.geometry as { normal: Vec3 }).normal.map((x) => Math.abs(+x.toFixed(6)) + 0);
    expect(n(turned, "ref-pt-2-s-side-a")).toEqual([1, 0, 0]);
    const moved = await build([plate, slot, { id: "pt", op: "pattern", pattern: "curve", features: ["s"], occurrences: 2, path: arc, align: false }]);
    expect(n(moved, "ref-pt-2-s-side-a")).toEqual([0, 1, 0]);
    // A table: two more holes at listed offsets.
    const r3 = await build([plate, hole, { id: "pt", op: "pattern", pattern: "table", features: ["h"], occurrences: 1, positions: [[20, 0, 0], [30, 25, 0]] }]);
    expect(r3.props!.volume).toBeCloseTo(100 * 100 * 5 - 3 * holeV, 3);
    expect(at(r3, "ref-pt-3-h-side-o").slice(0, 2).map((x) => +x.toFixed(6))).toEqual([40, 75]);
  }, 180_000);
});
