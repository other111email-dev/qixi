/**
 * The body of batch 12 item 9's "Done" (Niulang D0031): a plate with two pads fused, a pocket through, the
 * plate's four outer vertical edges filleted and the hole's top edge chamfered. Shared by the engine suite,
 * the session tests and the FreeCAD oracle (which builds the same thing with PartDesign).
 *
 *   p1  pad 60 × 40 on XY, 6 mm (sketch "base")
 *   p2  pad 20 × 20 at (20, 10) on z = 6, 10 mm (sketch "boss")
 *   h   pocket Ø8 at (30, 20) on z = 16, through all (sketch "hole", circle "c")
 *   f   fillet 3 mm: the four edges between p1's sides
 *   c   chamfer 1 mm: the edge between the hole's wall and the boss's top
 */
import { parseSketch, rectangleSketch, type BuildStep, type Sketch } from "@niulang/core";

export const BRACKET_SKETCHES: Record<string, Sketch> = {
  base: rectangleSketch({ id: "base", title: "Base sketch", width: 60, height: 40 }),
  boss: rectangleSketch({ id: "boss", title: "Boss sketch", width: 20, height: 20, at: [20, 10], plane: { origin: [0, 0, 6], normal: [0, 0, 1], xDir: [1, 0, 0] } }),
  hole: parseSketch({ id: "hole", title: "Hole sketch", plane: { origin: [0, 0, 16], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [{ id: "c", type: "circle", center: [30, 20], radius: 4 }] }),
};

export const CORNERS: [string, string][] = [["left", "bottom"], ["bottom", "right"], ["right", "top"], ["top", "left"]];

export function bracketSteps(o: { p1Length?: number } = {}): BuildStep[] {
  return [
    { id: "p1", op: "pad", sketch: BRACKET_SKETCHES.base!, length: o.p1Length ?? 6 },
    { id: "p2", op: "pad", sketch: BRACKET_SKETCHES.boss!, length: 10 },
    { id: "h", op: "pocket", sketch: BRACKET_SKETCHES.hole!, length: 0, type: "through-all" },
    { id: "f", op: "fillet", radius: 3, edges: CORNERS.map(([a, b]) => ({ between: [`ref-p1-side-${a}`, `ref-p1-side-${b}`] as [string, string] })) },
    { id: "c", op: "chamfer", chamferType: "equal", size: 1, edges: [{ between: ["ref-h-side-c", "ref-p2-end"] }] },
  ];
}

/**
 * The same body in FreeCAD 1.1.4 PartDesign (FreeCADCmd), with Refine off (Niulang doesn't refine yet, D0031).
 * Edges for the fillet and chamfer are found by where they are (FreeCAD names them EdgeN by its own order).
 * Writes volume, area and topology counts of the body's shape to NIULANG_ORACLE_OUT.
 */
export function bracketFreecadScript(o: { p1Length?: number } = {}): string {
  const L1 = o.p1Length ?? 6;
  return `import os, json, FreeCAD as App, Part, Sketcher
V = App.Vector
doc = App.newDocument("bracket")
body = doc.addObject("PartDesign::Body", "Body")
def sketch(name, z, geos):
    s = body.newObject("Sketcher::SketchObject", name)
    s.Placement = App.Placement(V(0, 0, z), App.Rotation())
    for g in geos: s.addGeometry(g, False)
    return s
def rect(x, y, w, h):
    p = [V(x, y, 0), V(x + w, y, 0), V(x + w, y + h, 0), V(x, y + h, 0)]
    return [Part.LineSegment(p[i], p[(i + 1) % 4]) for i in range(4)]
s1 = sketch("Base", 0, rect(0, 0, 60, 40))
p1 = body.newObject("PartDesign::Pad", "Pad"); p1.Profile = s1; p1.Length = ${L1}; p1.Refine = False
s2 = sketch("Boss", 6, rect(20, 10, 20, 20))
p2 = body.newObject("PartDesign::Pad", "Boss"); p2.Profile = s2; p2.Length = 10; p2.Refine = False
s3 = sketch("Hole", 16, [Part.Circle(V(30, 20, 0), V(0, 0, 1), 4)])
h = body.newObject("PartDesign::Pocket", "Hole"); h.Profile = s3; h.Type = "ThroughAll"; h.Refine = False
doc.recompute()
def edges(shape, test):
    return ["Edge%d" % (i + 1) for i, e in enumerate(shape.Edges) if test(e)]
corner = lambda e: isinstance(e.Curve, Part.Line) and abs(e.Vertexes[0].X - e.Vertexes[1].X) < 1e-6 and abs(e.Vertexes[0].Y - e.Vertexes[1].Y) < 1e-6 and e.Vertexes[0].X in (0.0, 60.0) and e.Vertexes[0].Y in (0.0, 40.0)
f = body.newObject("PartDesign::Fillet", "Fillet"); f.Base = (h, edges(h.Shape, corner)); f.Radius = 3; f.Refine = False
doc.recompute()
top = lambda e: isinstance(e.Curve, Part.Circle) and abs(e.Curve.Radius - 4) < 1e-6 and abs(e.Curve.Center.z - 16) < 1e-6
c = body.newObject("PartDesign::Chamfer", "Chamfer"); c.Base = (f, edges(f.Shape, top)); c.Size = 1; c.Refine = False
doc.recompute()
s = body.Shape
bad = [o.Name for o in doc.Objects if "Invalid" in o.State or "Error" in o.State]
json.dump({"volume": s.Volume, "area": s.Area, "solids": len(s.Solids), "faces": len(s.Faces), "edges": len(s.Edges), "vertices": len(s.Vertexes), "valid": s.isValid(), "bad": bad, "filletEdges": len(f.Base[1]), "chamferEdges": len(c.Base[1])}, open(os.environ["NIULANG_ORACLE_OUT"], "w"))
`;
}
