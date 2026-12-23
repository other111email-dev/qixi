/**
 * The clash check's overlap step through the engine interface (Niulang D0090–D0092): the test hinge
 * (test-hinge.ts) at fixed angles, touching vs clashing, the fast mesh check agreeing with OCCT, the times
 * per step, and the same overlap volumes as FreeCAD 1.1.4 (`Part.common` on the same placements; skipped
 * without FreeCAD).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { classifyOverlap, type Engine, fastOverlap, IDENTITY, MeshBvh, type Transform } from "@niulang/core";
import { JobRunner } from "@zhinu/server/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freecadAvailable, freecadRun } from "./freecad-oracle.ts";
import { testEngine } from "./test-engine.ts";
import { bladeB, HINGE } from "./test-hinge.ts";

describe("the overlap step (engine protocol 4)", () => {
  const runner = new JobRunner();
  let e: Engine;
  const s: Record<string, string> = {};
  beforeAll(async () => {
    e = testEngine({ runner, name: "engine:clash-test" });
    for (const [k, steps] of [["a", HINGE.bladeA()], ["b", HINGE.bladeB()], ["pin", HINGE.pin()]] as const) {
      const r = await e.call("build", { steps });
      expect(r.steps.every((x) => x.status === "ok")).toBe(true);
      s[k] = r.shape!;
    }
  }, 120_000);
  afterAll(() => e.close());

  const pair = (a: string, ta: Transform | undefined, b: string, tb: Transform | undefined) => ({ a: { shape: s[a]!, ...(ta ? { transform: ta } : {}) }, b: { shape: s[b]!, ...(tb ? { transform: tb } : {}) } });

  it("closed, blade B overlaps the stop by 100 mm³; open, it lies on A face to face (touching); the pin touches both", async () => {
    const r = await e.call("overlap", { pairs: [pair("a", undefined, "b", bladeB(0)), pair("a", undefined, "b", bladeB(60)), pair("a", undefined, "pin", undefined), pair("b", bladeB(30), "pin", undefined)], mesh: true });
    const [closed, open, pinA, pinB] = r.pairs;
    expect(closed!.volume).toBeCloseTo(HINGE.closedVolume, 6);
    expect(classifyOverlap(closed!)).toMatchObject({ status: "clash" });
    closed!.bbox![0].forEach((v, i) => expect(v).toBeCloseTo([35, 0, 2][i]!, 5));
    expect(closed!.mesh!.index.length).toBeGreaterThan(0);
    expect(open!.volume).toBe(0);
    expect(open!.distance).toBeCloseTo(0, 9);
    expect(classifyOverlap(open!).status).toBe("touching");
    for (const p of [pinA!, pinB!]) expect([p.volume < 1e-6, classifyOverlap(p).status]).toEqual([true, "touching"]);
  }, 60_000);

  it("far apart: boxes say so without OCCT; a small gap is measured", async () => {
    const r = await e.call("overlap", { pairs: [pair("a", undefined, "b", { translate: [0, 50, 0], rotate: [0, 0, 0, 1] }), pair("a", undefined, "b", { translate: [0, 10.3, 0], rotate: [0, 0, 0, 1] })], near: 1 });
    expect(r.pairs[0]).toMatchObject({ volume: 0, apart: expect.closeTo(40, 5) });
    expect(r.pairs[0]!.distance).toBeUndefined();
    expect(r.pairs[1]!.distance).toBeCloseTo(0.3, 6);
    expect(classifyOverlap(r.pairs[1]!).status).toBe("clear");
  }, 60_000);

  it("the fast mesh check agrees with OCCT at every 2° from 0° to 60°, and both are timed", async () => {
    const meshA = new MeshBvh(await e.call("tessellate", { shape: s.a!, linearDeflection: 0.05 }));
    const meshB = new MeshBvh(await e.call("tessellate", { shape: s.b!, linearDeflection: 0.05 }));
    const angles = Array.from({ length: 31 }, (_, i) => i * 2);
    let t0 = performance.now();
    const fast = angles.map((d) => fastOverlap(meshA, IDENTITY, meshB, bladeB(d)));
    const coldMs = (performance.now() - t0) / angles.length;
    t0 = performance.now();
    for (const d of angles) fastOverlap(meshA, IDENTITY, meshB, bladeB(d));
    const fastMs = (performance.now() - t0) / angles.length; // warm: what Play sees after its first frames
    const r = await e.call("overlap", { pairs: angles.map((d) => pair("a", undefined, "b", bladeB(d))) });
    const exactMs = r.ms / angles.length;
    const exact = r.pairs.map((p) => classifyOverlap(p).status);
    expect(angles.map((d, i) => [d, fast[i] !== "none"])).toEqual(angles.map((d, i) => [d, exact[i] === "clash"]));
    expect(exact.filter((x) => x === "clash").length).toBe(angles.filter((d) => d < HINGE.contactDeg).length);
    // eslint-disable-next-line no-console
    console.log(`clash timing: fast ${fastMs.toFixed(3)} ms/step warm, ${coldMs.toFixed(3)} cold (${meshA.triangles} + ${meshB.triangles} triangles), OCCT ${exactMs.toFixed(2)} ms/step`);
    expect(fastMs).toBeLessThan(16);
  }, 120_000);

  it.skipIf(!freecadAvailable())("the same overlap volumes as FreeCAD 1.1.4's Part.common at 0°, 5°, 10°, 15°, 18° and 30°", async () => {
    const angles = [0, 5, 10, 15, 18, 30];
    const r = await e.call("overlap", { pairs: angles.map((d) => pair("a", undefined, "b", bladeB(d))) });
    const base = join(homedir(), ".cache", "niulang", "freecad-oracle");
    mkdirSync(base, { recursive: true });
    const dir = mkdtempSync(join(base, "clash-"));
    try {
      for (const k of ["a", "b"]) writeFileSync(join(dir, `${k}.step`), (await e.call("exportStep", { shape: s[k]! })).step);
      const py = `import json, os, Part, FreeCAD
a = Part.read(${JSON.stringify(join(dir, "a.step"))})
b0 = Part.read(${JSON.stringify(join(dir, "b.step"))})
out = []
for deg in ${JSON.stringify(angles)}:
    b = b0.copy()
    # rotate about the pivot axis, then up onto A's top face (as bladeB in test-hinge.ts)
    b.rotate(FreeCAD.Vector(5, 5, 0), FreeCAD.Vector(0, 0, 1), deg)
    b.translate(FreeCAD.Vector(0, 0, 2))
    out.append(a.common(b).Volume)
with open(os.environ["NIULANG_ORACLE_OUT"], "w") as f:
    json.dump(out, f)
`;
      const fc = freecadRun<number[]>(py);
      for (let i = 0; i < angles.length; i++) expect(r.pairs[i]!.volume).toBeCloseTo(fc[i]!, 4);
      expect(fc[0]).toBeCloseTo(100, 4);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 240_000);
});
