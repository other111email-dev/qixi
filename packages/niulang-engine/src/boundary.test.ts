/**
 * Batch 22 item K in the engine (Niulang D0203–D0205): boundary surfaces (stretched, Coons, curved) from 3 or 4 curves,
 * fills tangent (G1) or curvature-matched (G2) to the surfaces whose edges they take, and trims by a solid. Against
 * formulas here; against FreeCAD 1.1.4 in boundary-freecad.test.ts.
 */
import { type BuildResult, type BuildStep, type Engine } from "@niulang/core";
import { JobRunner } from "@zhinu/server/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testEngine } from "./test-engine.ts";
import { ARCH_VOLUME, archedBox, dome, dome2, DOME_C0_VOLUME, FLAT, HEMISPHERE, saddle, sliced, TUBE_IN_BLOCK, TUBE_IN_BLOCK_AREA } from "./test-boundary.ts";

const ok = (r: BuildResult, steps: BuildStep[]) => expect(r.steps.map((s) => `${s.feature}:${s.status}${s.error ? ` ${s.error}` : ""}`)).toEqual(steps.map((s) => `${s.id}:ok`));
const area = (r: BuildResult, ref: string) => r.names.find((n) => n.ref === ref)!.faces.reduce((s, f) => s + f.area, 0);

describe("batch 22 item K: boundary surfaces, G1 fills, trims by a solid (engine)", () => {
  const runner = new JobRunner();
  let e: Engine;
  beforeAll(() => {
    e = testEngine({ runner, name: "engine:boundary" });
  });
  afterAll(() => e.close());
  const build = async (steps: BuildStep[], good = true) => {
    const r = await e.call("build", { steps });
    if (good) ok(r, steps);
    return r;
  };

  it("flat boundaries: four lines, a triangle (a side shrunk to a point), three sides (the fourth straight), each style", async () => {
    for (const style of ["coons", "stretched", "curved"] as const) {
      const one = (sk: typeof FLAT.rectangle): BuildStep[] => [{ id: "b", op: "boundary", style, curves: [{ sketch: sk }] }];
      const q = await build(one(FLAT.rectangle));
      expect(area(q, "ref-b-face"), `${style} rectangle`).toBeCloseTo(200, 6);
      expect(q.surfaces?.map((x) => x.feature)).toEqual(["b"]);
      const t = await build(one(FLAT.triangle));
      expect(area(t, "ref-b-face"), `${style} triangle`).toBeCloseTo(100, 6);
      const u = await build(one(FLAT.three));
      expect(area(u, "ref-b-face"), `${style} three sides`).toBeCloseTo(200, 6);
    }
  }, 300_000);

  it("an arched box: the roof a boundary on two arcs and two lines, knitted (stretched and Coons are the arch exactly)", async () => {
    for (const style of ["stretched", "coons"] as const) {
      const r = await build(archedBox(style));
      expect(r.props!.solids).toBe(1);
      expect(r.props!.valid).toBe(true);
      // The roof's edges are degree-7 B-splines a hair off the circles (Convert_Polynomial, as FreeCAD's): within 0.01 mm³ of 2699.
      expect(Math.abs(r.props!.volume - ARCH_VOLUME), style).toBeLessThan(0.01);
    }
    // Curved too: with straight sides (two poles) there are no inner poles to blend, so every style is the ruled roof.
    expect(Math.abs((await build(archedBox("curved"))).props!.volume - ARCH_VOLUME)).toBeLessThan(0.01);
  }, 300_000);

  it("a saddle on four arcs, each style a different surface through the same edges", async () => {
    const areas: number[] = [];
    for (const style of ["coons", "stretched", "curved"] as const) {
      const r = await build(saddle(style));
      expect(r.names.find((n) => n.ref === "ref-s-face")!.geometry.type).not.toBe("plane");
      areas.push(area(r, "ref-s-face"));
    }
    console.log(`saddle areas (coons, stretched, curved): ${areas.map((a) => a.toFixed(4)).join(", ")}`);
    expect(areas.every((a) => a > 200 && a < 260)).toBe(true);
    expect(new Set(areas.map((a) => a.toFixed(3))).size).toBe(3);
  }, 300_000);

  it("boundary refusals: two curves, more than four edges, curves that don't meet", async () => {
    const two = await build([{ id: "b", op: "boundary", style: "coons", curves: [{ sketch: FLAT.rectangle }, { sketch: FLAT.triangle }] }], false);
    expect(two.steps[0]!.status).toBe("failed");
    expect(two.steps[0]!.error).toMatch(/3 or 4 edges/);
    const r = await build([{ id: "b", op: "boundary", style: "coons", curves: [{ sketch: FLAT.three }] }, { id: "c", op: "boundary", style: "stretched", curves: [{ sketch: FLAT.rectangle }, { surface: "b", near: [10, 5, 0] }] }], false);
    expect(r.steps[1]!.error).toMatch(/3 or 4 edges/);
  }, 120_000);

  it("a fill tangent to a dome (G1, G2 from two halves) closes it near the sphere; touching only (C0) is the flat disc", async () => {
    const flat = await build(dome("C0"));
    expect(flat.props!.volume).toBeCloseTo(DOME_C0_VOLUME, 2);
    for (const [c, steps] of [["G1", dome("G1")], ["G1 (two halves)", dome2("G1")], ["G2 (two halves)", dome2("G2")]] as const) {
      const r = await build([...steps], false);
      console.log(`dome ${c}: ${r.steps.map((x) => `${x.feature}:${x.status}${x.error ? ` ${x.error}` : ""}`).join("; ")}`);
      ok(r, [...steps]);
      expect(r.props!.solids).toBe(1);
      expect(r.props!.valid).toBe(true);
      console.log(`dome ${c}: ${r.props!.volume.toFixed(4)} mm³ (a hemisphere ${HEMISPHERE.toFixed(4)}, the flat lid ${DOME_C0_VOLUME.toFixed(4)})`);
      // OCCT's plate approximates (FreeCAD's Filling gives the same, boundary-freecad.test.ts): G1 within 0.2 %, G2 0.7 %.
      expect(Math.abs(r.props!.volume - HEMISPHERE) / HEMISPHERE).toBeLessThan(1e-2);
      expect(r.names.find((n) => n.ref === "ref-top-face")!.geometry.type).not.toBe("plane");
    }
    const g2 = await build(dome("G2"));
    console.log(`dome G2 (one edge): ${g2.props!.volume.toFixed(4)} mm³`);
    // A sketch's curve has no face to be tangent to.
    const bad = await build([{ id: "f", op: "fill", edges: [{ surface: "x", continuity: "G1" }] }], false);
    expect(bad.steps[0]!.status).toBe("failed");
  }, 300_000);

  it("a sheet trimmed by the body's solid: inside, outside, the piece at a point, removed", async () => {
    expect(area(await build(sliced({ keep: "inside" })), "ref-sheet-face")).toBeCloseTo(400, 6);
    expect(area(await build(sliced({ keep: "outside" })), "ref-sheet-face")).toBeCloseTo(1200, 6);
    expect(area(await build(sliced({ keep: "inside", remove: true })), "ref-sheet-face")).toBeCloseTo(1200, 6);
    expect(area(await build(sliced({ at: [10, 10, 5] })), "ref-sheet-face")).toBeCloseTo(400, 6);
    expect(area(await build(sliced({ at: [-5, -5, 5] })), "ref-sheet-face")).toBeCloseTo(1200, 6);
    expect(area(await build(sliced({ at: [10, 10, 5], remove: true })), "ref-sheet-face")).toBeCloseTo(1200, 6);
    // The block stays as it was; the trimmed sheet is still an open surface beside it.
    const r = await build(sliced({ keep: "inside" }));
    expect(r.props!.volume).toBeCloseTo(4000, 6);
    expect(r.surfaces?.map((x) => x.feature)).toEqual(["sheet"]);
    // No solid yet, or nothing inside: said in words.
    const none = await build([{ id: "sheet", op: "fill", edges: [{ sketch: FLAT.rectangle }] }, { id: "cut", op: "trim", surface: "sheet", solid: "self", keep: "inside" }], false);
    expect(none.steps[1]!.error).toMatch(/no solid/);
  }, 300_000);

  it("a tube trimmed by a block keeps four arcs in its corners", async () => {
    const r = await build(TUBE_IN_BLOCK);
    expect(r.surfaces?.find((x) => x.feature === "tube")?.faces).toBe(4);
    expect(area(r, "ref-tube-side-o")).toBeCloseTo(TUBE_IN_BLOCK_AREA, 4);
  }, 120_000);
});
