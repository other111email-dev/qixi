/**
 * Batch 21 item F against FreeCAD 1.1.4 headless (hard rule 5; Niulang D0179–D0181): closed shapes made of surfaces and
 * knitted into solids, built the same way with FreeCAD's surface tools (Part revolve / extrude of a wire with Solid off,
 * Part.Face of a flat wire, Part.makeRuledSurface, Surface Filling, Surface Sewing's BRepBuilderAPI_Sewing via sewShape,
 * Part.Solid), compared by volume, area, faces and box. Skips when FreeCAD isn't installed.
 */
import { type Engine } from "@niulang/core";
import { JobRunner } from "@zhinu/server/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freecadAvailable, freecadRun } from "./freecad-oracle.ts";
import { testEngine } from "./test-engine.ts";
import { BOX, CAN, SLANT } from "./test-surfaces.ts";

const FC_HEAD = `import os, json, math, FreeCAD as App, Part
V = App.Vector
def knit(faces):
    sh = Part.Shell(faces)
    sh.sewShape()
    s = Part.Solid(sh)
    if s.Volume < 0: s.reverse()
    return s
`;
const FC_TAIL = `bb = s.optimalBoundingBox() # BoundBox is loose around B-spline faces (control points)
json.dump({"volume": s.Volume, "area": s.Area, "faces": len(s.Faces), "valid": s.isValid(), "bbox": [[bb.XMin, bb.YMin, bb.ZMin], [bb.XMax, bb.YMax, bb.ZMax]]}, open(os.environ["NIULANG_ORACLE_OUT"], "w"))
`;
type FC = { volume: number; area: number; faces: number; valid: boolean; bbox: number[][] };

const CASES = [
  {
    name: "a can: a revolved line, both ends filled, knitted (Part revolve, Part.Face, sewShape, Solid)",
    steps: CAN,
    freecad: `side = Part.LineSegment(V(10, 0, 0), V(10, 0, 30)).toShape().revolve(V(0, 0, 0), V(0, 0, 1), 360)
bottom = Part.Face(Part.Wire(Part.makeCircle(10, V(0, 0, 0))))
top = Part.Face(Part.Wire(Part.makeCircle(10, V(0, 0, 30))))
s = knit(side.Faces + [bottom, top])
`,
  },
  {
    name: "a box: four extruded walls, the floor from their open edges, the lid from a sketch (Part extrude of a wire)",
    steps: BOX,
    freecad: `walls = Part.makePolygon([V(0, 0, 0), V(20, 0, 0), V(20, 10, 0), V(0, 10, 0), V(0, 0, 0)]).extrude(V(0, 0, 15))
floor = Part.Face(Part.makePolygon([V(0, 0, 0), V(20, 0, 0), V(20, 10, 0), V(0, 10, 0), V(0, 0, 0)]))
lid = Part.Face(Part.makePolygon([V(0, 0, 15), V(20, 0, 15), V(20, 10, 15), V(0, 10, 15), V(0, 0, 15)]))
s = knit(walls.Faces + [floor, lid])
`,
  },
  {
    name: "a cylinder cut slanted: a tube and a ruled plane trimmed by each other, the floor filled (makeRuledSurface, slice)",
    steps: SLANT,
    freecad: `tube = Part.Wire(Part.makeCircle(10, V(0, 0, 0))).extrude(V(0, 0, 40))
plane = Part.makeRuledSurface(Part.LineSegment(V(-20, -20, 10), V(-20, 20, 10)).toShape(), Part.LineSegment(V(20, -20, 30), V(20, 20, 30)).toShape())
import BOPTools.SplitAPI as SplitAPI
def keep(shape, tool, p):
    pieces = SplitAPI.slice(shape, [tool], "Split").Faces
    return min(pieces, key=lambda f: f.distToShape(Part.Vertex(p))[0])
t = keep(tube, plane, V(10, 0, 5))
pl = keep(plane, tube, V(0, 0, 20))
floor = Part.Face(Part.Wire(Part.makeCircle(10, V(0, 0, 0))))
s = knit([t, pl, floor])
`,
    tolerance: 2, // FreeCAD 6283.1841 against ours 6283.1853 = π·10²·20 exactly: FreeCAD's ruled face is a B-spline (BRepFill::Face), ours a plane
  },
  {
    name: "the can with both ends filled by BRepFill_Filling as FreeCAD does (Part.makeFilledFace) instead of flat faces",
    steps: CAN,
    // Surface::Filling itself (FeatureFilling.cpp `Filling::execute`) only calls Build() with more than one boundary edge,
    // so a single closed circle fails there ("Failed to create a face from constraints"); Part.makeFilledFace runs the
    // same BRepFill_Filling on the one edge.
    freecad: `side = Part.LineSegment(V(10, 0, 0), V(10, 0, 30)).toShape().revolve(V(0, 0, 0), V(0, 0, 1), 360)
ends = [Part.makeFilledFace([e]) for e in side.Edges if e.Length > 40]
s = knit(side.Faces + ends)
`,
    tolerance: 1, // the filled ends are B-splines through the circle (FreeCAD) against exact planes (ours): within 0.1 mm³ in 9425
  },
];

describe.skipIf(!freecadAvailable())("batch 21 item F against FreeCAD 1.1.4", () => {
  const runner = new JobRunner();
  let e: Engine;
  beforeAll(() => {
    e = testEngine({ runner, name: "engine:surfaces-freecad" });
  });
  afterAll(() => e.close());
  for (const c of CASES) {
    it(c.name, async () => {
      const r = await e.call("build", { steps: c.steps });
      expect(r.steps.map((s) => `${s.feature}:${s.status}${s.error ? ` ${s.error}` : ""}`)).toEqual(c.steps.map((s) => `${s.id}:ok`));
      const fc = freecadRun<FC>(FC_HEAD + c.freecad + FC_TAIL);
      expect(fc.valid).toBe(true);
      console.log(`${c.name}: ours ${r.props!.volume.toFixed(4)} mm³ ${r.props!.area.toFixed(4)} mm² ${r.props!.faces} faces; FreeCAD ${fc.volume.toFixed(4)} ${fc.area.toFixed(4)} ${fc.faces}`);
      const digits = c.tolerance ?? 3;
      expect(r.props!.volume).toBeCloseTo(fc.volume, digits);
      expect(r.props!.area).toBeCloseTo(fc.area, digits);
      expect(r.props!.faces).toBe(fc.faces);
      r.props!.bbox.flat().forEach((v, i) => expect(v).toBeCloseTo(fc.bbox.flat()[i]!, 2));
      await e.call("release", { shapes: [r.shape!] });
    }, 300_000);
  }
});
