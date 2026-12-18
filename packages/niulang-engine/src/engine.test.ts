/**
 * The engine suite (Niulang D0023 "One test suite for every engine"): every
 * check goes through the engine interface (@niulang/core engine.ts), so a
 * native worker later must pass the same file. Numbers are checked against a
 * hand calculation and against FreeCAD reading our STEP (skipped without
 * FreeCAD). The worker runs on a job runner of the test's own, so killing it
 * is a real process kill, the way the session would see it.
 */
import { type Engine, ENGINE_PROTOCOL_VERSION, padExtent, parseSketch, rectangleSketch } from "@niulang/core";
import { JobError, JobRunner } from "@zhinu/server/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freecadAvailable, freecadRead } from "./freecad-oracle.ts";
import { enginePid, wasmEngine } from "./index.ts";

const PI = Math.PI;
const plate = rectangleSketch({ id: "plate", width: 40, height: 30, holes: [{ center: [20, 15], diameter: 10 }] });
const slot = parseSketch({
  id: "slot",
  elements: [
    { id: "lower", type: "line", from: [0, -5], to: [30, -5] },
    { id: "rightEnd", type: "arc", from: [30, -5], to: [30, 5], center: [30, 0] },
    { id: "upper", type: "line", from: [30, 5], to: [0, 5] },
    { id: "leftEnd", type: "arc", from: [0, 5], to: [0, -5], center: [0, 0] },
  ],
});

/**
 * By hand. Plate 40 × 30 with a Ø10 hole, padded 20:
 *   V = (1200 − 25π)·20;  A = 2(1200 − 25π) + 140·20 + 10π·20 = 5200 + 150π
 *   faces: 2 caps + 4 walls + 1 hole = 7; edges: 4 + 4 + 4 vertical + 2 circles + 1 seam = 15; vertices 8 + 2 = 10
 * Slot 30 long, 10 wide (radius-5 ends), padded 10:
 *   V = (300 + 25π)·10;  A = 2(300 + 25π) + (60 + 10π)·10 = 1200 + 150π
 *   faces: 2 caps + 2 flats + 2 half cylinders = 6; edges 4 + 4 + 4 = 12; vertices 8
 */
const HAND = {
  plate: { volume: (1200 - 25 * PI) * 20, area: 5200 + 150 * PI, solids: 1, faces: 7, edges: 15, vertices: 10 },
  slot: { volume: (300 + 25 * PI) * 10, area: 1200 + 150 * PI, solids: 1, faces: 6, edges: 12, vertices: 8 },
};

describe("the WebAssembly engine, through the engine interface", () => {
  const runner = new JobRunner();
  let e: Engine;
  beforeAll(() => {
    e = wasmEngine({ runner, name: "engine:test", env: { NIULANG_ENGINE_TEST: "1" } });
  });
  afterAll(() => e.close());

  it("says what it is", async () => {
    expect(await e.call("info", {})).toMatchObject({ protocol: ENGINE_PROTOCOL_VERSION, engine: "occt-wasm", occt: "8.0" });
    expect(runner.workerInfo().find((w) => w.name === "engine:test")).toMatchObject({ state: "ready", title: expect.stringContaining("OCCT 8.0") });
  }, 60_000);

  it("pads a plate with a hole: volume, area and topology as by hand, faces named from history", async () => {
    const r = await e.call("pad", { sketch: plate, length: 20 });
    const { volume, area, solids, faces, edges, vertices, valid, bbox } = r.props;
    expect(valid).toBe(true);
    expect(volume).toBeCloseTo(HAND.plate.volume, 6);
    expect(area).toBeCloseTo(HAND.plate.area, 6);
    expect({ solids, faces, edges, vertices }).toEqual({ solids: 1, faces: 7, edges: 15, vertices: 10 });
    expect(bbox[0][2]).toBeCloseTo(0, 5);
    expect(bbox[1][2]).toBeCloseTo(20, 5);
    // One named face per face: both caps, one side per sketch element (Niulang D0030).
    expect(r.faces.map((f) => f.role === "side" ? f.element : f.role).sort()).toEqual(["bottom", "end", "hole1", "left", "right", "start", "top"]);
    const start = r.faces.find((f) => f.role === "start")!, end = r.faces.find((f) => f.role === "end")!;
    expect(start.fingerprint).toMatchObject({ surface: "plane", normal: [0, 0, -1] }); // outward: away from the pad
    expect(end.fingerprint).toMatchObject({ surface: "plane", normal: [0, 0, 1] });
    expect(start.fingerprint.centroid[2]).toBeCloseTo(0, 9);
    expect(end.fingerprint.centroid[2]).toBeCloseTo(20, 9);
    expect(start.fingerprint.area).toBeCloseTo(1200 - 25 * PI, 6);
    const hole = r.faces.find((f) => f.element === "hole1")!;
    expect(hole.fingerprint).toMatchObject({ surface: "cylinder", radius: 5 });
    expect(hole.geometry).toMatchObject({ type: "axis", origin: [20, 15, 10] });
    expect(r.faces.find((f) => f.element === "right")!.fingerprint).toMatchObject({ surface: "plane", normal: [1, 0, 0], area: 600 });
    await e.call("release", { shapes: [r.shape] });
  }, 60_000);

  it("pads arcs (a slot)", async () => {
    const r = await e.call("pad", { sketch: slot, length: 10 });
    expect(r.props.volume).toBeCloseTo(HAND.slot.volume, 6);
    expect(r.props.area).toBeCloseTo(HAND.slot.area, 6);
    expect(r.props).toMatchObject({ solids: 1, faces: 6, edges: 12, vertices: 8, valid: true });
    expect(r.faces.find((f) => f.element === "rightEnd")!.fingerprint).toMatchObject({ surface: "cylinder", radius: 5 });
    await e.call("release", { shapes: [r.shape] });
  }, 60_000);

  it("pads the way FreeCAD does: reversed, symmetric and two-sided (FeatureExtrude::buildExtrusion)", async () => {
    const cases = [
      { p: { length: 20, reversed: true }, z: [-20, 0] },
      { p: { length: 20, sideType: "symmetric" as const }, z: [-10, 10] },
      { p: { length: 20, length2: 5, sideType: "two-sides" as const }, z: [-5, 20] },
      { p: { length: 20, length2: 5, sideType: "two-sides" as const, reversed: true }, z: [-20, 5] },
    ];
    for (const c of cases) {
      const r = await e.call("pad", { sketch: plate, ...c.p });
      expect(r.props.bbox[0][2], JSON.stringify(c.p)).toBeCloseTo(c.z[0]!, 5);
      expect(r.props.bbox[1][2], JSON.stringify(c.p)).toBeCloseTo(c.z[1]!, 5);
      const total = padExtent(c.p)[1] - padExtent(c.p)[0];
      expect(r.props.volume).toBeCloseTo((1200 - 25 * PI) * total, 6);
      await e.call("release", { shapes: [r.shape] });
    }
  }, 60_000);

  it("pads on a sketch plane that isn't XY", async () => {
    // XZ-like plane: normal −y, x along x → the pad goes towards −y.
    const sk = rectangleSketch({ id: "side", width: 10, height: 10, plane: { origin: [0, 0, 0], normal: [0, -1, 0], xDir: [1, 0, 0] } });
    const r = await e.call("pad", { sketch: sk, length: 3 });
    expect(r.props.volume).toBeCloseTo(300, 6);
    expect(r.props.bbox[0][1]).toBeCloseTo(-3, 5);
    expect(r.direction).toEqual([0, -1, 0]);
    await e.call("release", { shapes: [r.shape] });
  }, 60_000);

  it("refuses what FreeCAD refuses, in its words", async () => {
    await expect(e.call("pad", { sketch: plate, length: 0 })).rejects.toThrow("Cannot create a pad with a total length of zero.");
    await expect(e.call("props", { shape: "s999" })).rejects.toThrow(/unknown shape s999/);
  }, 60_000);

  it("tessellates for the 3D view and releases what it holds", async () => {
    const r = await e.call("pad", { sketch: plate, length: 20 });
    const m = await e.call("tessellate", { shape: r.shape });
    expect(m.faces).toHaveLength(7);
    expect(m.index.length % 3).toBe(0);
    expect(Math.max(...m.index)).toBeLessThan(m.position.length / 3);
    expect(m.normal).toBeUndefined();
    // With normals (D0113): one per node, each pointing the way its triangles face (out of the solid).
    const mn = await e.call("tessellate", { shape: r.shape, normals: true });
    expect(mn.normal).toHaveLength(mn.position.length);
    const P = (i: number) => [0, 1, 2].map((k) => mn.position[3 * i + k]!), N = (i: number) => [0, 1, 2].map((k) => mn.normal![3 * i + k]!);
    for (let t = 0; t < mn.index.length; t += 3) {
      const [a, b, c] = [mn.index[t]!, mn.index[t + 1]!, mn.index[t + 2]!].map(P) as [number[], number[], number[]];
      const u = [0, 1, 2].map((k) => b[k]! - a[k]!), v = [0, 1, 2].map((k) => c[k]! - a[k]!);
      const w = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
      const n = N(mn.index[t]!);
      expect(w[0]! * n[0]! + w[1]! * n[1]! + w[2]! * n[2]!).toBeGreaterThan(0);
    }
    const before = (await e.call("shapes", {})).count;
    expect(await e.call("release", { shapes: [r.shape] })).toEqual({ released: 1 });
    expect((await e.call("shapes", {})).count).toBe(before - 1);
  }, 60_000);

  it.skipIf(!freecadAvailable())("exports STEP that FreeCAD reads back with the hand-calculated numbers (freecadcmd)", async () => {
    const steps: Record<string, string> = {};
    for (const [name, sk, length] of [["plate", plate, 20], ["slot", slot, 10]] as const) {
      const r = await e.call("pad", { sketch: sk, length });
      steps[name] = (await e.call("exportStep", { shape: r.shape })).step;
      await e.call("release", { shapes: [r.shape] });
    }
    expect(steps.plate).toMatch(/^ISO-10303-21;/);
    const fc = freecadRead(steps);
    for (const name of ["plate", "slot"] as const) {
      const h = HAND[name];
      expect(fc[name]!.valid, name).toBe(true);
      expect(fc[name]!.volume, name).toBeCloseTo(h.volume, 4);
      expect(fc[name]!.area, name).toBeCloseTo(h.area, 4);
      expect({ solids: fc[name]!.solids, faces: fc[name]!.faces, edges: fc[name]!.edges, vertices: fc[name]!.vertices }, name).toEqual({ solids: h.solids, faces: h.faces, edges: h.edges, vertices: h.vertices });
    }
  }, 180_000);

  it("a worker killed mid-job: the caller gets an error, nothing hangs, the next call starts a new worker", async () => {
    await e.call("info", {});
    const pid = enginePid(runner, "engine:test")!;
    expect(pid).toBeGreaterThan(0);
    const busy = (e.call as (m: string, p: unknown) => Promise<unknown>)("test.busy", { ms: 30_000 });
    // Wait until the job is really running in the worker, then kill the process.
    for (let i = 0; i < 50 && !runner.running().some((j) => j.worker === "engine:test"); i++) await new Promise((r) => setTimeout(r, 20));
    await new Promise((r) => setTimeout(r, 200));
    process.kill(pid, "SIGKILL");
    const err = await busy.then(() => undefined, (x: unknown) => x);
    expect(err).toBeInstanceOf(JobError);
    expect((err as JobError).reason).toBe("crashed");
    expect((err as Error).message).toMatch(/was killed \(SIGKILL\)/);
    expect(runner.workerInfo().find((w) => w.name === "engine:test")!.state).toBe("crashed");
    expect(runner.list().find((j) => j.label.includes("test.busy"))).toMatchObject({ state: "failed" });
    // Shapes died with it; the engine itself comes back on the next call.
    const r = await e.call("pad", { sketch: plate, length: 20 });
    expect(r.props.volume).toBeCloseTo(HAND.plate.volume, 6);
    expect(enginePid(runner, "engine:test")).not.toBe(pid);
  }, 120_000);

  it("a cancelled long job: the runner restarts the worker that doesn't answer", async () => {
    const job = (e.call as (m: string, p: unknown) => Promise<unknown>)("test.busy", { ms: 30_000 });
    for (let i = 0; i < 50 && !runner.running().some((j) => j.worker === "engine:test"); i++) await new Promise((r) => setTimeout(r, 20));
    await new Promise((r) => setTimeout(r, 200));
    const id = runner.running().find((j) => j.worker === "engine:test")!.id;
    expect(runner.cancel(id, "Ben")).toBe(true);
    const err = await job.then(() => undefined, (x: unknown) => x);
    expect((err as JobError).reason).toBe("cancelled");
    expect(runner.get(id)).toMatchObject({ state: "cancelled", cancelledBy: "Ben" });
    expect((await e.call("info", {})).engine).toBe("occt-wasm");
  }, 120_000);
});
