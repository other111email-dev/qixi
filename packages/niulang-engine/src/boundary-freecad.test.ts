/**
 * Batch 22 item K against FreeCAD 1.1.4 headless (hard rule 5; Niulang D0203–D0205): the same boundary surfaces made
 * with Surface GeomFillSurface (Stretched / Coons / Curved), the same G1 fill with Surface Filling (BoundaryFaces,
 * BoundaryOrder 1), the same trim with Part Common. Our sheets go to FreeCAD as STEP; FreeCAD measures how far each
 * of a grid of points on its surface is from ours. Skips when FreeCAD isn't installed.
 */
import { type BuildStep, type Engine } from "@niulang/core";
import { JobRunner } from "@zhinu/server/jobs";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freecadAvailable, freecadRun } from "./freecad-oracle.ts";
import { testEngine } from "./test-engine.ts";
import { dome2, DOME_H, saddle, SADDLE_FREECAD, TUBE_IN_BLOCK } from "./test-boundary.ts";

const HEAD = `import os, json, math, FreeCAD as App, Part, Surface
V = App.Vector
doc = App.newDocument("k")
def feat(name, shape):
    o = doc.addObject("Part::Feature", name); o.Shape = shape; return o
ours = Part.read(os.environ["K_STEP"])
def grid_dist(face, other, n=10):
    # Points of a grid over the face's surface that are on the face (a fill's face is trimmed from a larger plate).
    u0, u1, v0, v1 = face.ParameterRange
    worst = 0.0
    for i in range(n + 1):
        for j in range(n + 1):
            p = face.Surface.value(u0 + (u1 - u0) * i / n, v0 + (v1 - v0) * j / n)
            if face.isInside(p, 1e-6, True):
                worst = max(worst, other.distToShape(Part.Vertex(p))[0])
    return worst
`;
type Out = { area: number; ours: number; dist: number; back: number; volume?: number; oursVolume?: number; angle?: number; valid?: boolean };

describe.skipIf(!freecadAvailable())("batch 22 item K against FreeCAD 1.1.4", () => {
  const runner = new JobRunner();
  let e: Engine;
  let dir: string;
  beforeAll(() => {
    e = testEngine({ runner, name: "engine:boundary-freecad" });
    const base = join(homedir(), ".cache", "niulang", "freecad-oracle");
    mkdirSync(base, { recursive: true });
    dir = mkdtempSync(join(base, "k-"));
  });
  afterAll(() => {
    e.close();
    rmSync(dir, { recursive: true, force: true });
  });
  /** Build, write our STEP where FreeCAD's Flatpak can read it, run the script with K_STEP set. */
  const compare = async (name: string, steps: BuildStep[], python: string): Promise<Out> => {
    const r = await e.call("build", { steps });
    expect(r.steps.map((s) => `${s.feature}:${s.status}${s.error ? ` ${s.error}` : ""}`)).toEqual(steps.map((s) => `${s.id}:ok`));
    const { step } = await e.call("exportStep", { shape: r.shape! });
    const file = join(dir, `${name}.step`);
    writeFileSync(file, step);
    await e.call("release", { shapes: [r.shape!] });
    return freecadRun<Out>(`${HEAD.replace('os.environ["K_STEP"]', JSON.stringify(file))}${python}`);
  };

  for (const [style, fc] of [["stretched", "Stretched"], ["coons", "Coons"], ["curved", "Curved"]] as const) {
    it(`a saddle on four arcs, ${style}: the same surface as GeomFillSurface ${fc}`, async () => {
      const o = await compare(`saddle-${style}`, saddle(style), `${SADDLE_FREECAD}
objs = [feat("e%d" % i, a.toShape()) for i, a in enumerate(arcs)]
g = doc.addObject("Surface::GeomFillSurface", "g")
g.BoundaryList = [(o, "Edge1") for o in objs]
g.FillType = "${fc}"
doc.recompute()
theirs = g.Shape.Faces[0]
mine = ours.Faces[0]
json.dump({"area": theirs.Area, "ours": mine.Area, "dist": grid_dist(theirs, mine), "back": grid_dist(mine, theirs)}, open(os.environ["NIULANG_ORACLE_OUT"], "w"))
`);
      console.log(`saddle ${style}: FreeCAD ${o.area.toFixed(6)} mm², ours ${o.ours.toFixed(6)}; farthest ${o.dist.toExponential(2)} / ${o.back.toExponential(2)} mm`);
      expect(o.ours).toBeCloseTo(o.area, 6);
      expect(o.dist).toBeLessThan(1e-6);
      expect(o.back).toBeLessThan(1e-6);
    }, 300_000);
  }

  // FreeCAD's BoundaryOrder is OCCT's GeomAbs_Shape as a number: 0 C0, 1 G1, 2 C1, 3 G2 (2 gives the flat disc here).
  // FreeCAD 26.3.0 refuses 3 ("The continuity is not G0 G1 or G2") and takes 2 for G2: seen by running it, its source not read.
  for (const [c, order] of [["G1", 1], ["G2", 3]] as const) it(`a dome's top filled ${c} to it, from two halves: FreeCAD's Filling with BoundaryFaces and BoundaryOrder ${order}`, async () => {
    const o = await compare(`dome-${c}`, dome2(c), `H = ${DOME_H}
arc = Part.Arc(V(10, 0, 0), V(10 * math.cos(math.pi / 6), 0, 10 * math.sin(math.pi / 6)), V(5, 0, H)).toShape()
halves = [arc.revolve(V(0, 0, 0), V(0, 0, 1), 180), arc.revolve(V(0, 0, 0), V(0, 0, -1), 180)]
objs = [feat("h%d" % i, h) for i, h in enumerate(halves)]
edges, faces = [], []
for o in objs:
    sh = o.Shape
    i = next(i for i, e in enumerate(sh.Edges) if abs(e.BoundBox.ZMin - H) < 1e-6 and abs(e.BoundBox.ZMax - H) < 1e-6)
    f = next(j for j, fc in enumerate(sh.Faces) if any(sh.Edges[i].isSame(x) for x in fc.Edges))
    edges.append((o, "Edge%d" % (i + 1))); faces.append("Face%d" % (f + 1))
fl = doc.addObject("Surface::Filling", "cap")
fl.BoundaryEdges = edges
fl.BoundaryFaces = faces
order = ${order} if ${order} < 3 or int(App.Version()[0]) < 26 else 2
fl.BoundaryOrder = [order, order]
doc.recompute()
cap = fl.Shape.Faces[0]
floor = Part.Face(Part.Wire(Part.makeCircle(10)))
sh = Part.Shell(halves[0].Faces + halves[1].Faces + [cap, floor]); sh.sewShape(); s = Part.Solid(sh)
if s.Volume < 0: s.reverse()
mycap = max(ours.Faces, key=lambda f: f.CenterOfMass.z)
side = [f for f in ours.Faces if not f.isSame(mycap) and f.Area > 200]
worst = 0.0
for e in mycap.Edges:
    for t in (0.2, 0.5, 0.8):
        p = e.valueAt(e.FirstParameter + t * (e.LastParameter - e.FirstParameter))
        u, v = mycap.Surface.parameter(p)
        n1 = mycap.normalAt(u, v)
        wall = min(side, key=lambda f: f.distToShape(Part.Vertex(p))[0])
        uu, vv = wall.Surface.parameter(p)
        n2 = wall.normalAt(uu, vv)
        worst = max(worst, math.degrees(math.asin(min(1.0, n1.cross(n2).Length))))
json.dump({"area": cap.Area, "ours": mycap.Area, "volume": s.Volume, "oursVolume": ours.Volume, "dist": grid_dist(cap, mycap), "back": grid_dist(mycap, cap), "angle": worst, "valid": ours.isValid()}, open(os.environ["NIULANG_ORACLE_OUT"], "w"))
`);
    console.log(`dome ${c}: FreeCAD cap ${o.area.toFixed(4)} mm², volume ${o.volume!.toFixed(4)}; ours ${o.ours.toFixed(4)}, ${o.oursVolume!.toFixed(4)}; farthest ${o.dist.toExponential(2)} / ${o.back.toExponential(2)} mm; worst angle to the dome ${o.angle!.toFixed(4)}°`);
    expect(o.valid).toBe(true);
    // BRepFill_Filling approximates (Tol3d 1e-4, TolAng 0.01 rad): the same inputs give the same result within those.
    expect(Math.abs(o.ours - o.area) / o.area).toBeLessThan(1e-3);
    expect(Math.abs(o.oursVolume! - o.volume!) / o.volume!).toBeLessThan(1e-3);
    expect(o.dist).toBeLessThan(0.01);
    expect(o.angle!).toBeLessThan(0.6); // TolAng 0.01 rad = 0.57°
  }, 300_000);

  it("a tube trimmed by a block's solid: the part inside, as FreeCAD's Part Common", async () => {
    const o = await compare("tube", TUBE_IN_BLOCK, `tube = Part.Wire(Part.makeCircle(12, V(10, 10, -5))).extrude(V(0, 0, 20))
box = Part.makeBox(20, 20, 10)
inside = tube.common(box)
mine = [f for f in ours.Faces if f.Surface.TypeId != "Part::GeomPlane"]
m = Part.Compound(mine)
json.dump({"area": inside.Area, "ours": m.Area, "dist": max(grid_dist(f, m) for f in inside.Faces), "back": max(grid_dist(f, inside) for f in mine)}, open(os.environ["NIULANG_ORACLE_OUT"], "w"))
`);
    console.log(`tube in block: FreeCAD ${o.area.toFixed(6)} mm², ours ${o.ours.toFixed(6)}`);
    expect(o.ours).toBeCloseTo(o.area, 6);
    expect(o.dist).toBeLessThan(1e-6);
    expect(o.back).toBeLessThan(1e-6);
  }, 300_000);
});
