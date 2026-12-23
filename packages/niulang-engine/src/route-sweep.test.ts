/**
 * Cable routes swept on the engine (Qixi Q0025, batch 33 n1): a round profile along a route's centreline (lines and
 * round corners from route.ts), a ball at each breakout. Volumes against Pappus (area × centreline length, exact for
 * a tube whose bend radius is bigger than its own), and against FreeCAD 1.1.4 doing the same thing its own way
 * (DraftGeomUtils.filletWire, then makePipeShell as Arch Pipe does). Small models only (batch 33's resource rule).
 */
import { type Engine, filletPolyline, Route, routeGeometry, type Vec3 } from "@niulang/core";
import { JobRunner } from "@zhinu/server/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freecadAvailable, freecadRun } from "./freecad-oracle.ts";
import { testEngine } from "./test-engine.ts";

const U: Vec3[] = [[0, 0, 0], [0, 0, 40], [60, 0, 40], [60, 30, 40], [60, 30, 0]];

describe("batch 33 n1: route sweep (engine)", () => {
  const runner = new JobRunner();
  let e: Engine;
  beforeAll(() => {
    e = testEngine({ runner, name: "engine:routes" });
  });
  afterAll(() => e.close());

  // The first call starts the engine (its worker and the OCCT wasm): seconds under load, so the timeouts are the
  // other engine tests' (engine.test.ts, clash.test.ts), not vitest's 5 s (batch 41 fx1: timed out at 5 s, load 4.3).
  it("a straight lead: a cylinder", async () => {
    const f = filletPolyline([[0, 0, 0], [0, 0, 50]], 5);
    const r = await e.call("routeSweep", { branches: [{ id: "w", segments: f.segments, diameter: 4 }] });
    expect(r.props.solids).toBe(1);
    expect(r.props.valid).toBe(true);
    expect(r.props.volume).toBeCloseTo(Math.PI * 4 * 50, 2);
    await e.call("release", { shapes: [r.shape] });
  }, 120_000);

  it("a route with round corners in three directions: area × centreline length (Pappus)", async () => {
    const f = filletPolyline(U, 8);
    const length = f.segments.reduce((s, x) => s + x.length, 0);
    const r = await e.call("routeSweep", { branches: [{ id: "w", segments: f.segments, diameter: 3 }] });
    expect(r.props.solids).toBe(1);
    expect(r.props.valid).toBe(true);
    expect(r.props.volume / (Math.PI * 1.5 ** 2 * length)).toBeCloseTo(1, 4);
    await e.call("release", { shapes: [r.shape] });
  }, 60_000);

  it("a Y: three branches and a ball at the breakout fuse into one solid", async () => {
    const route = Route.parse({
      id: "a.route-y", kind: "route", title: "Y", cable: "y",
      ends: [{ id: "J1", point: [0, 0, 0] }, { id: "J2", point: [60, 20, 0] }, { id: "J3", point: [60, -20, 0] }],
      points: [{ id: "bk", at: [30, 0, 0] }, { id: "p2", at: [45, 20, 0] }, { id: "p3", at: [45, -20, 0] }],
      branches: [{ id: "t", path: ["J1", "bk"] }, { id: "l2", path: ["bk", "p2", "J2"] }, { id: "l3", path: ["bk", "p3", "J3"] }],
      bendRadius: 5,
      profile: { diameter: 3 },
    });
    const g = routeGeometry(route, () => { throw new Error("no instances"); });
    const r = await e.call("routeSweep", { branches: g.branches.map((b) => ({ id: b.id, segments: b.segments, diameter: b.diameter })), joints: g.joints });
    expect(r.branches).toBe(3);
    expect(r.props.solids).toBe(1);
    expect(r.props.valid).toBe(true);
    // Less than the three tubes and the ball apart (they overlap at the breakout), more than the tubes alone minus the ball.
    const tubes = g.branches.reduce((s, b) => s + Math.PI * 1.5 ** 2 * b.length, 0);
    expect(r.props.volume).toBeLessThan(tubes + (4 / 3) * Math.PI * 1.5 ** 3);
    expect(r.props.volume).toBeGreaterThan(tubes - (4 / 3) * Math.PI * 1.5 ** 3 * 3);
    await e.call("release", { shapes: [r.shape] });
  }, 60_000);

  it.skipIf(!freecadAvailable())("the same route in FreeCAD 1.1.4: filletWire, then makePipeShell as Arch Pipe (volume, area)", { timeout: 240_000 }, async () => {
    const f = filletPolyline(U, 8);
    const r = await e.call("routeSweep", { branches: [{ id: "w", segments: f.segments, diameter: 3 }] });
    const fc = freecadRun<{ volume: number; area: number; valid: boolean; length: number }>(`import os, json, FreeCAD as App, Part, DraftGeomUtils
V = App.Vector
pts = [${U.map((p) => `V(${p.join(", ")})`).join(", ")}]
w = DraftGeomUtils.filletWire(Part.makePolygon(pts), 8)
c = Part.Wire(Part.makeCircle(1.5, pts[0], V(0, 0, 1)))
s = w.makePipeShell([c], True, False, 2)
with open(os.environ["NIULANG_ORACLE_OUT"], "w") as f:
    json.dump({"volume": s.Volume, "area": s.Area, "valid": s.isValid(), "length": w.Length}, f)
`);
    const length = f.segments.reduce((s, x) => s + x.length, 0);
    expect(fc.valid).toBe(true);
    expect(fc.length).toBeCloseTo(length, 6);
    expect(r.props.volume / fc.volume).toBeCloseTo(1, 4);
    expect(r.props.area / fc.area).toBeCloseTo(1, 4);
    await e.call("release", { shapes: [r.shape] });
  });
});
