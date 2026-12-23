/**
 * The generated machine parts (Niulang 0244, batch 43 n2) on the engine, and against FreeCAD: our solids read there as one
 * valid solid of the same volume; a 20 tooth gear's flanks are where FreeCAD's own involute gear has them (PartDesign's
 * `fcgear/involute.py` CreateExternalGear, the same basic rack: 20°, 1, 1.25, 0.38), but for the root, which FreeCAD draws
 * as a radial line and a round corner where a cutter leaves a trochoid; a spring's volume is its wire's.
 */
import type { SketchDraft } from "@niulang/core";
import { type MachineInputs, machineRecipe, pathPoints, type ProfilePath, type SolidRecipe } from "@zhinu/core";
import { afterAll, describe, expect, it } from "vitest";
import { stepFeature } from "../../kb-niulang/src/library.ts";
import { freecadAvailable, freecadRun } from "./freecad-oracle.ts";
import { testEngine } from "./test-engine.ts";

const engine = testEngine();
afterAll(() => engine.close());

/** A recipe's steps as the engine's own (what kb-niulang's body.ts makes of the features). */
function stepsOf(r: SolidRecipe) {
  return r.steps.map((s, i) => {
    const f = stepFeature(s) as { feature: string; sketch?: SketchDraft; profile?: SketchDraft; length?: number; reversed?: boolean; helix?: unknown };
    const sketch = (d: SketchDraft) => ({ id: `s${i}`, kind: "sketch", schemaVersion: 6, constraints: [], ...d });
    return f.feature === "sweep" ? { id: `f${i}`, op: "sweep", profile: sketch(f.profile!), helix: f.helix, subtractive: false } : { id: `f${i}`, op: f.feature, sketch: sketch(f.sketch!), length: f.length, reversed: !!f.reversed };
  });
}
async function build(v: MachineInputs) {
  const t = performance.now();
  const r = await engine.call("build", { steps: stepsOf(machineRecipe(v)) as never });
  const ms = Math.round(performance.now() - t);
  expect(r.steps.map((s) => [s.status, s.error])).toEqual(r.steps.map(() => ["ok", undefined]));
  const step = (await engine.call("exportStep", { shape: r.shape! })).step;
  return { r, step, ms };
}
const PARTS: Record<string, MachineInputs> = {
  gear20: { kind: "gear", module: "1", teeth: "20", width: "10", bore: "5", backlash: "0" },
  gear9: { kind: "gear", module: "2", teeth: "9", width: "10", bore: "0", backlash: "0.1" },
  rack: { kind: "rack", module: "1", teeth: "10", width: "10", height: "10", backlash: "0" },
  xl: { kind: "pulley", pitch: "XL", teeth: "20", width: "10", bore: "5" },
  mxl: { kind: "pulley", pitch: "MXL", teeth: "10", width: "8", bore: "0" },
  h: { kind: "pulley", pitch: "H", teeth: "14", width: "20", bore: "10" },
  l: { kind: "pulley", pitch: "L", teeth: "10", width: "20", bore: "10" },
  spring: { kind: "spring", wire: "1", outside: "10", length: "30", coils: "6", ends: "ground", hand: "right" },
  springLeft: { kind: "spring", wire: "2", outside: "20", length: "50", coils: "5.5", ends: "ground", hand: "left" },
  springClosed: { kind: "spring", wire: "1", outside: "10", length: "30", coils: "6", ends: "closed", hand: "right" },
};

const PY = (steps: Record<string, string>) => String.raw`import json, os, sys
import FreeCAD as App, Part
sys.path.append(os.path.join(App.getHomePath(), "Mod", "PartDesign"))
from fcgear import involute, fcgear
steps = json.loads(${JSON.stringify(JSON.stringify(steps))})
out = {}
for name, text in steps.items():
    p = os.path.join(os.path.dirname(os.environ["NIULANG_ORACLE_OUT"]), name + ".step")
    open(p, "w").write(text)
    s = Part.read(p)
    out[name] = {"volume": s.Volume, "valid": s.isValid(), "solids": len(s.Solids)}
w = fcgear.FCWireBuilder()
involute.CreateExternalGear(w, 1.0, 20, 20.0, True, 1.0, 1.25, 0.38, 0.0)
out["fc"] = [[p.x, p.y] for o in w.wire for p in o.toShape().discretize(9)]
json.dump(out, open(os.environ["NIULANG_ORACLE_OUT"], "w"))
`;

describe("generated machine parts on the engine", () => {
  const steps: Record<string, string> = {}, volume: Record<string, number> = {};
  it("each is built as one solid of the volume it should have", async () => {
    for (const [name, v] of Object.entries(PARTS)) {
      const { r, step, ms } = await build(v);
      steps[name] = step;
      volume[name] = r.props!.volume;
      if (process.env.NIULANG_SHOW_TIMES) console.log(name, ms, "ms", r.props!.volume.toFixed(3), r.props!.faces, "faces", r.names.length, "refs");
    }
    // Every part stands on z = 0 and is as high as asked, measured on its triangles (OCCT's own box is loose round a helix).
    for (const [name, high] of [["gear20", 10], ["spring", 30], ["springLeft", 50], ["springClosed", 30]] as const) {
      const { r } = await build(PARTS[name]!);
      const m = await engine.call("tessellate", { shape: r.shape!, linearDeflection: 0.02, angularDeflection: 0.2 });
      const z = m.position.filter((_, i) => i % 3 === 2);
      expect([name, Math.abs(Math.min(...z)) < 0.03, Math.abs(Math.max(...z) - high) < 0.03]).toEqual([name, true, true]);
    }
    // A coil's volume: the wire's section times the way its middle goes round (Pappus; the section stands in the plane through
    // the axis, as FreeCAD's helix has it), and the coils only touch. Ground ends lose part of the closed ones.
    const wire = (d: number, D: number, n: number) => ((Math.PI * d * d) / 4) * Math.PI * D * (n + 2);
    expect(volume["springClosed"]! / wire(1, 9, 6)).toBeCloseTo(1, 3);
    expect(volume["spring"]! / wire(1, 9, 6)).toBeLessThan(0.99);
    expect(volume["spring"]! / wire(1, 9, 6)).toBeGreaterThan(0.9);
  }, 300_000);

  it.runIf(!!process.env.NIULANG_SHOW_TIMES)("how long the biggest take", async () => {
    for (const z of ["60", "120", "200"]) {
      const { r, ms } = await build({ kind: "gear", module: "1", teeth: z, width: "10", bore: "5", backlash: "0" });
      const t = performance.now();
      await engine.call("tessellate", { shape: r.shape!, linearDeflection: 0.05, angularDeflection: 0.5, normals: true });
      console.log(z, "teeth", ms, "ms, mesh", Math.round(performance.now() - t), "ms", r.names.length, "refs");
    }
  }, 600_000);

  it.skipIf(!freecadAvailable())("FreeCAD reads each as a valid solid of the same volume, and its own gear is ours but for the root", () => {
    const out = freecadRun<Record<string, { volume: number; valid: boolean; solids: number }> & { fc: [number, number][] }>(PY(steps));
    for (const name of Object.keys(PARTS)) {
      expect([name, out[name]!.valid, out[name]!.solids]).toEqual([name, true, 1]);
      expect(out[name]!.volume / volume[name]!, name).toBeCloseTo(1, 5);
    }
    // Outline against outline (a boolean of two gears this alike isn't to be trusted: OCCT's don't add up).
    const mine = pathPoints((machineRecipe(PARTS["gear20"]!).steps[0] as { profiles: { path: ProfilePath }[] }).profiles[0]!.path, 100);
    const off = ([x, y]: [number, number]) => Math.min(...mine.map((a, i) => {
      const c = mine[(i + 1) % mine.length]!, dx = c[0] - a[0], dy = c[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
      return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
    }));
    const flank = out.fc.filter((q) => Math.hypot(...q) > 9.45 && Math.hypot(...q) < 10.99), root = out.fc.filter((q) => Math.hypot(...q) <= 9.45);
    expect(flank.length).toBeGreaterThan(300);
    expect(Math.max(...flank.map(off))).toBeLessThan(3e-4);
    expect(Math.max(...root.map(off))).toBeLessThan(0.1);
  }, 200_000);
});
