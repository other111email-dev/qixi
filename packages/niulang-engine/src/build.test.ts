/**
 * Bodies with history through the engine interface (Niulang D0031, D0032, D0034): features built in order,
 * faces named through every boolean, fillet and chamfer, failures that keep the last good shape, and the
 * same numbers as FreeCAD 1.1.4 building the same body with PartDesign (skipped without FreeCAD).
 */
import { type BuildResult, type BuildStep, type Engine, rectangleSketch } from "@niulang/core";
import { JobRunner } from "@zhinu/server/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freecadAvailable, freecadRead, freecadRun } from "./freecad-oracle.ts";
import { testEngine } from "./test-engine.ts";
import { bracketFreecadScript, bracketSteps, CORNERS } from "./test-bracket.ts";

const names = (r: BuildResult) => new Map(r.names.map((n) => [n.ref, n] as const));

describe("building a body from its features", () => {
  const runner = new JobRunner();
  let e: Engine;
  beforeAll(() => {
    e = testEngine({ runner, name: "engine:build-test" });
  });
  afterAll(() => e.close());

  it("the bracket: two pads fused, a pocket through, four fillets and a chamfer; every face named", async () => {
    const r = await e.call("build", { steps: bracketSteps() });
    expect(r.steps.map((s) => [s.feature, s.status, s.error])).toEqual([["p1", "ok", undefined], ["p2", "ok", undefined], ["h", "ok", undefined], ["f", "ok", undefined], ["c", "ok", undefined]]);
    expect(r.props!.valid).toBe(true);
    expect(r.props!.solids).toBe(1);
    expect(r.unnamed).toBe(0);
    // By hand: 60·40·6 + 20·20·10 − π·4²·16 − 4·6·(9 − 9π/4) − (chamfer ring ≈ 2π·(4 + 1/3)·½)
    const hand = 14400 + 4000 - Math.PI * 16 * 16 - 24 * (9 - (9 * Math.PI) / 4) - 2 * Math.PI * (4 + 1 / 3) * 0.5;
    expect(r.props!.volume).toBeCloseTo(hand, 1);
    const n = names(r);
    expect(n.get("ref-h-side-c")).toMatchObject({ feature: "h", geometry: { type: "axis", radius: 4 } });
    for (let k = 1; k <= 4; k++) expect(n.get(`ref-f-e${k}`)?.faces[0]?.surface).toBe("cylinder");
    expect(n.get("ref-c-e1")?.faces[0]?.surface).toBe("other"); // a cone
    // The volume each feature added or took away.
    expect(r.steps[0]!.delta).toBeCloseTo(14400, 6);
    expect(r.steps[1]!.delta).toBeCloseTo(4000, 6);
    expect(r.steps[2]!.delta).toBeCloseTo(-Math.PI * 16 * 16, 4);
    await e.call("release", { shapes: [r.shape!] });
  }, 120_000);

  it("edit the first pad's length and rebuild: the fillet's and chamfer's references still hold", async () => {
    const r = await e.call("build", { steps: bracketSteps({ p1Length: 8 }) });
    expect(r.steps.every((s) => s.status === "ok")).toBe(true);
    expect(r.props!.bbox[1][2]).toBeCloseTo(16, 6);
    const n = names(r);
    for (const [a, b] of CORNERS) expect(n.get(`ref-p1-side-${a}`)?.faces).toHaveLength(1), expect(n.get(`ref-p1-side-${b}`)).toBeTruthy();
    expect(n.get("ref-f-e1")?.faces[0]?.area).toBeCloseTo((Math.PI * 3 / 2) * 8, 4); // a quarter cylinder r 3, 8 high
    await e.call("release", { shapes: [r.shape!] });
  }, 120_000);

  it("a face split by a boolean says so: the plate's top under a slot across it is two faces of one ref", async () => {
    const slot = rectangleSketch({ id: "slot", width: 10, height: 50, at: [25, -5], plane: { origin: [0, 0, 6], normal: [0, 0, 1], xDir: [1, 0, 0] } });
    const steps: BuildStep[] = [bracketSteps()[0]!, { id: "s", op: "pocket", sketch: slot, length: 2 }];
    const r = await e.call("build", { steps });
    expect(r.steps.map((s) => s.status)).toEqual(["ok", "ok"]);
    expect(names(r).get("ref-p1-end")?.faces).toHaveLength(2);
    expect(names(r).get("ref-p1-end")?.geometry).toMatchObject({ type: "plane", normal: [0, 0, 1] });
    await e.call("release", { shapes: [r.shape!] });
  }, 120_000);

  it("a failed feature keeps the last good shape and the later ones wait, in FreeCAD's words", async () => {
    const steps = bracketSteps();
    (steps[3] as { radius: number }).radius = 25; // bigger than the plate is thick: OCCT can't
    const r = await e.call("build", { steps });
    expect(r.steps.map((s) => s.status)).toEqual(["ok", "ok", "ok", "failed", "waiting"]);
    expect(r.steps[3]!.error).toMatch(/^Fillet operation failed|Resulting shape is invalid/);
    expect(r.steps[4]!.error).toBe("not built: waits for f, which failed");
    expect(r.props!.volume).toBeCloseTo(14400 + 4000 - Math.PI * 256, 4);
    expect(r.failedEdges?.feature).toBe("f");
    // Only the edge that breaks it is lit, not all four picked, and the words say which and what fits (Niulang 0240).
    expect(r.failedEdges?.lines).toHaveLength(1);
    expect(r.steps[3]!.error).toMatch(/25 mm .*the edge between .* and .*/);
    await e.call("release", { shapes: [r.shape!] });
  }, 120_000);

  it("skips suppressed and rolled-back features; a pick on a ref that has no face fails with FreeCAD's 'Invalid edge link'", async () => {
    const steps = bracketSteps();
    steps[2]!.skip = "suppressed";
    steps[4]!.skip = "rolled-back";
    const r = await e.call("build", { steps });
    expect(r.steps.map((s) => s.status)).toEqual(["ok", "ok", "suppressed", "ok", "rolled-back"]);
    const bad = bracketSteps().slice(0, 2).concat([{ id: "c", op: "chamfer", chamferType: "equal", size: 1, edges: [{ between: ["ref-h-side-c", "ref-p2-end"] }] }]);
    const r2 = await e.call("build", { steps: bad });
    expect(r2.steps[2]).toMatchObject({ status: "failed", error: "Invalid edge link: ref-h-side-c (no face of the body has that name now)" });
    const zero = await e.call("build", { steps: [bracketSteps()[0]!, { id: "z", op: "pocket", sketch: (bracketSteps()[2] as unknown as { sketch: never }).sketch, length: 0 }] });
    expect(zero.steps[1]).toMatchObject({ status: "failed", error: "Cannot create a pocket with a total length of zero." });
    await e.call("release", { shapes: [r.shape!, r2.shape!, zero.shape!] });
  }, 120_000);

  it("a radius edit builds from the cached pads and pocket (D0113): the same result as from scratch, with timings", async () => {
    const radius = (r: number) => bracketSteps().map((s) => (s.op === "fillet" ? { ...s, radius: r } : s));
    await e.call("forget", {});
    const fresh = await e.call("build", { steps: radius(2) });
    expect(fresh.timings!.features.every((f) => !f.cached)).toBe(true);
    expect(fresh.timings!.features.map((f) => f.feature)).toEqual(["p1", "p2", "h", "f", "c"]);
    expect(fresh.timings!.features[3]!.stages).toHaveProperty("op");
    await e.call("build", { steps: radius(3) }); // fills the cache through c with radius 3
    const again = await e.call("build", { steps: radius(2) });
    // the same steps as the first: every feature from the cache
    expect(again.timings!.features.filter((f) => f.cached).map((f) => f.feature)).toEqual(["p1", "p2", "h", "f", "c"]);
    const edited = await e.call("build", { steps: radius(2.5) });
    expect(edited.timings!.features.filter((f) => f.cached).map((f) => f.feature)).toEqual(["p1", "p2", "h"]);
    await e.call("forget", {});
    const scratch = await e.call("build", { steps: radius(2.5) });
    const strip = (r: BuildResult) => ({ props: r.props, steps: r.steps, names: r.names, unnamed: r.unnamed });
    expect(strip(edited)).toEqual(strip(scratch));
    expect(strip(again)).toEqual(strip(fresh));
    // Releasing a result leaves the cached shape alone: the next build from the cache still works.
    await e.call("release", { shapes: [fresh.shape!, again.shape!, edited.shape!, scratch.shape!] });
    const after = await e.call("build", { steps: radius(2.5) });
    expect(after.props).toEqual(scratch.props);
    await e.call("release", { shapes: [after.shape!] });
  }, 120_000);

  it.skipIf(!freecadAvailable())("FreeCAD 1.1.4 builds the same body with PartDesign: volume, area and faces agree (and it reads our STEP the same)", async () => {
    for (const p1Length of [6, 8]) {
      const r = await e.call("build", { steps: bracketSteps({ p1Length }) });
      const fc = freecadRun<{ volume: number; area: number; solids: number; faces: number; edges: number; vertices: number; valid: boolean; bad: string[]; filletEdges: number; chamferEdges: number }>(bracketFreecadScript({ p1Length }));
      expect(fc.bad).toEqual([]);
      expect(fc.filletEdges).toBe(4);
      expect(fc.chamferEdges).toBe(1);
      expect(fc.valid).toBe(true);
      expect(r.props!.volume).toBeCloseTo(fc.volume, 3);
      expect(r.props!.area).toBeCloseTo(fc.area, 3);
      expect({ solids: r.props!.solids, faces: r.props!.faces, edges: r.props!.edges, vertices: r.props!.vertices }).toEqual({ solids: fc.solids, faces: fc.faces, edges: fc.edges, vertices: fc.vertices });
      const { step } = await e.call("exportStep", { shape: r.shape! });
      const read = freecadRead({ bracket: step }).bracket!;
      expect(read.volume).toBeCloseTo(fc.volume, 3);
      expect(read.faces).toBe(fc.faces);
      await e.call("release", { shapes: [r.shape!] });
    }
  }, 300_000);
});
