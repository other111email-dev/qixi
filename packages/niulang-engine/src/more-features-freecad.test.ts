/**
 * Batch 20 item D's features against FreeCAD 1.1.4 headless (hard rule 5; Niulang D0169–D0171), where FreeCAD has
 * the feature or an equivalent: a variable-radius fillet (Part makeFillet(r1, r2, edges)), a face-to-face fillet of
 * faces that meet (Part makeFillet), a rib (the same triangle padded), a thickened face (Part offset with fill), a
 * pattern along an arc (Draft PathArray, Fixed count, not aligned). Volume and area compared (faces too where both
 * sides leave faces split the same way). Skips when FreeCAD isn't installed.
 */
import { type BuildStep, type Engine, parseSketch, planeFrame, type Sketch, type Vec3 } from "@niulang/core";
import { JobRunner } from "@zhinu/server/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freecadAvailable, freecadRun } from "./freecad-oracle.ts";
import { testEngine } from "./test-engine.ts";

type P = [number, number];
const xyAt = (z: number) => ({ origin: [0, 0, z] as Vec3, normal: [0, 0, 1] as Vec3, xDir: [1, 0, 0] as Vec3 });
const rect = (id: string, [x0, y0]: P, [x1, y1]: P, z = 0): Sketch => parseSketch({ id, title: id, plane: xyAt(z), elements: [
  { id: "a", type: "line", from: [x0, y0], to: [x1, y0] }, { id: "b", type: "line", from: [x1, y0], to: [x1, y1] },
  { id: "c", type: "line", from: [x1, y1], to: [x0, y1] }, { id: "d", type: "line", from: [x0, y1], to: [x0, y0] }] });
const circle = (id: string, c: P, r: number, z = 0): Sketch => parseSketch({ id, title: id, plane: xyAt(z), elements: [{ id: "o", type: "circle", center: c, radius: r }] });
const xzAt10 = { origin: [0, 10, 0] as Vec3, normal: [0, 1, 0] as Vec3, xDir: [1, 0, 0] as Vec3 };
const uv = (p: Vec3): P => {
  const f = planeFrame(xzAt10);
  const d = [p[0] - f.origin[0], p[1] - f.origin[1], p[2] - f.origin[2]];
  return [d[0]! * f.x[0] + d[1]! * f.x[1] + d[2]! * f.x[2], d[0]! * f.y[0] + d[1]! * f.y[1] + d[2]! * f.y[2]];
};

const FC_HEAD = `import os, json, math, FreeCAD as App, Part
V = App.Vector
def edge_at(shape, p, q):
    for e in shape.Edges:
        a, b = e.Vertexes[0].Point, e.Vertexes[-1].Point
        if (a.isEqual(p, 1e-7) and b.isEqual(q, 1e-7)) or (a.isEqual(q, 1e-7) and b.isEqual(p, 1e-7)): return e
    raise Exception("no edge")
`;
const FC_TAIL = `bb = s.BoundBox
json.dump({"volume": s.Volume, "area": s.Area, "faces": len(s.Faces), "valid": s.isValid(), "bbox": [[bb.XMin, bb.YMin, bb.ZMin], [bb.XMax, bb.YMax, bb.ZMax]]}, open(os.environ["NIULANG_ORACLE_OUT"], "w"))
`;
type FC = { volume: number; area: number; faces: number; valid: boolean; bbox: number[][] };

const cube: BuildStep = { id: "p", op: "pad", sketch: rect("box", [0, 0], [20, 20]), length: 20 };
const L: BuildStep[] = [
  { id: "base", op: "pad", sketch: rect("base", [0, 0], [40, 20]), length: 5 },
  { id: "wall", op: "pad", sketch: rect("wall", [0, 0], [5, 20]), length: 40 },
];

const CASES: { name: string; steps: BuildStep[]; freecad: string; faces?: boolean }[] = [
  {
    name: "a variable-radius fillet, 1 → 4 mm along a cube's edge (Part makeFillet(r1, r2, edges))",
    steps: [cube, { id: "f", op: "fillet", edges: [{ between: ["ref-p-end", "ref-p-side-a"] }], radius: 1, radius2: 4, from: [0, 0, 20] }],
    freecad: `b = Part.makeBox(20, 20, 20)
s = b.makeFillet(1, 4, [edge_at(b, V(0, 0, 20), V(20, 0, 20))])
`,
  },
  {
    name: "a face-to-face fillet of two faces that meet = the edge fillet (Part makeFillet)",
    steps: [cube, { id: "ff", op: "face-fillet", faces: ["ref-p-end", "ref-p-side-a"], radius: 3 }],
    freecad: `b = Part.makeBox(20, 20, 20)
s = b.makeFillet(3, [edge_at(b, V(0, 0, 20), V(20, 0, 20))])
`,
  },
  {
    name: "a rib across an L's inside corner = the triangle padded 2 mm (Part extrude, fuse)",
    steps: [...L, { id: "rib", op: "rib", sketch: parseSketch({ id: "rib", title: "rib", plane: xzAt10, elements: [{ id: "l", type: "line", from: uv([5, 10, 25]), to: uv([25, 10, 5]) }] }), thickness: 2, side: "both" }],
    freecad: `l = Part.makeBox(40, 20, 5).fuse(Part.makeBox(5, 20, 40))
tri = Part.Face(Part.makePolygon([V(5, 9, 5), V(25, 9, 5), V(5, 9, 25), V(5, 9, 5)])).extrude(V(0, 2, 0))
s = l.fuse(tri)
`,
    faces: false, // FreeCAD's fuse keeps the L's faces split where the rib meets them, ours too, but not in the same pieces
  },
  {
    name: "a cube's top face thickened 3 mm out (Part offset of the face with fill, fused)",
    steps: [cube, { id: "t", op: "thicken", faces: ["ref-p-end"], thickness: 3, side: "out" }],
    freecad: `b = Part.makeBox(20, 20, 20)
top = [f for f in b.Faces if abs(f.CenterOfMass.z - 20) < 1e-9][0]
s = b.fuse(top.makeOffsetShape(3, 1e-7, fill=True))
`,
    faces: false, // the fuse leaves the side faces split at z = 20 on both sides; counted differently
  },
  {
    name: "three Ø4 holes along a quarter circle (Draft PathArray, Fixed count, not aligned)",
    steps: [
      { id: "pl", op: "pad", sketch: rect("plate", [0, 0], [100, 100]), length: 5 },
      { id: "h", op: "pocket", sketch: circle("hole", [10, 50], 2, 5), length: 0, type: "through-all" },
      { id: "pt", op: "pattern", pattern: "curve", features: ["h"], occurrences: 3, align: false, path: parseSketch({ id: "arc", title: "arc", plane: xyAt(0), elements: [{ id: "a", type: "arc", from: [10, 50], to: [50, 90], center: [50, 50], ccw: false }] }) },
    ],
    freecad: `import Draft
doc = App.newDocument("t")
arc = Part.ArcOfCircle(Part.Circle(V(50, 50, 0), V(0, 0, 1), 40), math.pi / 2, math.pi).toShape()
path = doc.addObject("Part::Feature", "Path"); path.Shape = arc
tool = doc.addObject("Part::Feature", "Tool"); tool.Shape = Part.makeCylinder(2, 20, V(0, 0, -5))
pa = Draft.make_path_array(tool, path, 3, align=False)
doc.recompute()
s = Part.makeBox(100, 100, 5).cut(pa.Shape)
`,
  },
];

describe.skipIf(!freecadAvailable())("batch 20 item D against FreeCAD 1.1.4", () => {
  const runner = new JobRunner();
  let e: Engine;
  beforeAll(() => {
    e = testEngine({ runner, name: "engine:more-features-freecad" });
  });
  afterAll(() => e.close());
  for (const c of CASES) {
    it(c.name, async () => {
      const r = await e.call("build", { steps: c.steps });
      expect(r.steps.map((s) => `${s.feature}:${s.status}${s.error ? ` ${s.error}` : ""}`)).toEqual(c.steps.map((s) => `${s.id}:ok`));
      const fc = freecadRun<FC>(FC_HEAD + c.freecad + FC_TAIL);
      expect(fc.valid).toBe(true);
      console.log(`${c.name}: ours ${r.props!.volume.toFixed(4)} mm³ ${r.props!.area.toFixed(4)} mm² ${r.props!.faces} faces; FreeCAD ${fc.volume.toFixed(4)} ${fc.area.toFixed(4)} ${fc.faces}`);
      expect(r.props!.volume).toBeCloseTo(fc.volume, 3);
      expect(r.props!.area).toBeCloseTo(fc.area, 3);
      if (c.faces !== false) expect(r.props!.faces).toBe(fc.faces);
      r.props!.bbox.flat().forEach((v, i) => expect(v).toBeCloseTo(fc.bbox.flat()[i]!, 3));
      await e.call("release", { shapes: [r.shape!] });
    }, 300_000);
  }
});
