/**
 * The batch 19 features (Niulang D0143–D0148) against FreeCAD 1.1.4 headless (hard rule 5): the same parts built
 * with FreeCAD's PartDesign (Revolution, Groove, PolarPattern, AdditiveLoft, Thickness), volume, area and faces
 * compared with ours. Skips when FreeCAD isn't installed.
 */
import { type BuildStep, DATUM_PLANES, datumPlane, type Engine, parseSketch, type Sketch } from "@niulang/core";
import { JobRunner } from "@zhinu/server/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freecadAvailable, freecadRun } from "./freecad-oracle.ts";
import { testEngine } from "./test-engine.ts";

type P = [number, number];
const plane = (z: number) => ({ origin: [0, 0, z] as [number, number, number], normal: [0, 0, 1] as [number, number, number], xDir: [1, 0, 0] as [number, number, number] });
const rect = (id: string, [x0, y0]: P, [x1, y1]: P, z = 0): Sketch => parseSketch({ id, title: id, plane: plane(z), elements: [
  { id: "a", type: "line", from: [x0, y0], to: [x1, y0] }, { id: "b", type: "line", from: [x1, y0], to: [x1, y1] },
  { id: "c", type: "line", from: [x1, y1], to: [x0, y1] }, { id: "d", type: "line", from: [x0, y1], to: [x0, y0] }] });
const circle = (id: string, c: P, r: number, z = 0): Sketch => parseSketch({ id, title: id, plane: plane(z), elements: [{ id: "o", type: "circle", center: c, radius: r }] });

const FC_HEAD = `import os, json, FreeCAD as App, Part, Sketcher
V = App.Vector
doc = App.newDocument("t")
body = doc.addObject("PartDesign::Body", "Body")
def sketch(name, z, geos):
    s = body.newObject("Sketcher::SketchObject", name)
    s.Placement = App.Placement(V(0, 0, z), App.Rotation())
    for g in geos: s.addGeometry(g, False)
    return s
def rect(x0, y0, x1, y1):
    p = [V(x0, y0, 0), V(x1, y0, 0), V(x1, y1, 0), V(x0, y1, 0)]
    return [Part.LineSegment(p[i], p[(i + 1) % 4]) for i in range(4)]
def circ(x, y, r): return [Part.Circle(V(x, y, 0), V(0, 0, 1), r)]
`;
const FC_TAIL = `doc.recompute()
s = body.Shape
bad = [o.Name for o in doc.Objects if "Invalid" in o.State or "Error" in o.State]
bb = s.BoundBox
json.dump({"volume": s.Volume, "area": s.Area, "faces": len(s.Faces), "valid": s.isValid(), "bad": bad, "bbox": [[bb.XMin, bb.YMin, bb.ZMin], [bb.XMax, bb.YMax, bb.ZMax]]}, open(os.environ["NIULANG_ORACLE_OUT"], "w"))
`;
type FC = { volume: number; area: number; faces: number; valid: boolean; bad: string[]; bbox: number[][] };

const xz = { origin: [0, 0, 0] as [number, number, number], normal: [0, 1, 0] as [number, number, number], xDir: [1, 0, 0] as [number, number, number] };
const CASES: { name: string; steps: BuildStep[]; freecad: string; prepare?: (e: Engine) => Promise<BuildStep[]> }[] = [
  {
    name: "a turned shaft with an O-ring groove (Revolution + Groove about the sketch's V axis)",
    steps: [
      { id: "r", op: "revolve", sketch: rect("shaft", [0, 0], [5, 40]), axis: { origin: [0, 0, 0], dir: [0, 1, 0] }, angle: 360 },
      { id: "g", op: "groove", sketch: rect("groove", [4, 18], [5, 20]), axis: { origin: [0, 0, 0], dir: [0, 1, 0] }, angle: 360 },
    ],
    freecad: `s1 = sketch("Shaft", 0, rect(0, 0, 5, 40))
r = body.newObject("PartDesign::Revolution", "Rev"); r.Profile = s1; r.ReferenceAxis = (s1, ["V_Axis"]); r.Angle = 360; r.Refine = False
s2 = sketch("Groove", 0, rect(4, 18, 5, 20))
g = body.newObject("PartDesign::Groove", "Groove"); g.Profile = s2; g.ReferenceAxis = (s2, ["V_Axis"]); g.Angle = 360; g.Refine = False
`,
  },
  {
    name: "a disc with six holes round its axis (Pad, Pocket through all, PolarPattern)",
    steps: [
      { id: "d", op: "pad", sketch: circle("disc", [0, 0], 30), length: 5 },
      { id: "h", op: "pocket", sketch: circle("hole", [20, 0], 3, 5), length: 0, type: "through-all" },
      { id: "p", op: "pattern", pattern: "polar", features: ["h"], occurrences: 6, axis: { origin: [0, 0, 0], dir: [0, 0, 1] }, angle: 360 },
    ],
    freecad: `s1 = sketch("Disc", 0, circ(0, 0, 30))
d = body.newObject("PartDesign::Pad", "Pad"); d.Profile = s1; d.Length = 5; d.Refine = False
s2 = sketch("Hole", 5, circ(20, 0, 3))
h = body.newObject("PartDesign::Pocket", "Pocket"); h.Profile = s2; h.Type = "ThroughAll"; h.Refine = False
doc.recompute()
pp = body.newObject("PartDesign::PolarPattern", "Polar")
if hasattr(pp, "Features"): pp.Features = [h]
else: pp.Originals = [h]
zaxis = [f for f in body.Origin.OriginFeatures if f.Role == "Z_Axis"][0]
pp.Axis = (zaxis, [""]); pp.Angle = 360; pp.Occurrences = 6; pp.Refine = False
body.Tip = pp
`,
  },
  {
    name: "a ruled frustum (AdditiveLoft, Ruled)",
    steps: [{ id: "l", op: "loft", sections: [rect("bottom", [-10, -10], [10, 10]), rect("top", [-5, -5], [5, 5], 30)], ruled: true }],
    freecad: `s1 = sketch("Bottom", 0, rect(-10, -10, 10, 10))
s2 = sketch("Top", 30, rect(-5, -5, 5, 5))
l = body.newObject("PartDesign::AdditiveLoft", "Loft"); l.Profile = s1; l.Sections = [s2]; l.Ruled = True; l.Refine = False
`,
  },
  {
    name: "a box hollowed to a 2 mm wall, top open (Thickness, inward)",
    steps: [
      { id: "b", op: "pad", sketch: rect("box", [-20, -15], [20, 15]), length: 20 },
      { id: "s", op: "shell", faces: ["ref-b-end"], thickness: 2 },
    ],
    freecad: `s1 = sketch("Box", 0, rect(-20, -15, 20, 15))
b = body.newObject("PartDesign::Pad", "Pad"); b.Profile = s1; b.Length = 20; b.Refine = False
doc.recompute()
top = ["Face%d" % (i + 1) for i, f in enumerate(b.Shape.Faces) if abs(f.CenterOfMass.z - 20) < 1e-6][0]
t = body.newObject("PartDesign::Thickness", "Thickness"); t.Base = (b, [top]); t.Value = 2; t.Mode = "Skin"; t.Join = "Arc"; t.Reversed = True; t.Refine = False
`,
  },
  {
    name: "a block's four sides drafted 5° from its bottom (Draft, pull +z)",
    steps: [
      { id: "b", op: "pad", sketch: rect("block", [-10, -10], [10, 10]), length: 10 },
      { id: "d", op: "draft", faces: ["a", "b", "c", "d"].map((x) => `ref-b-side-${x}`), angle: 5, pull: [0, 0, 1], neutral: { origin: [0, 0, 0], normal: [0, 0, 1] } },
    ],
    freecad: `s1 = sketch("Block", 0, rect(-10, -10, 10, 10))
b = body.newObject("PartDesign::Pad", "Pad"); b.Profile = s1; b.Length = 10; b.Refine = False
doc.recompute()
sides = ["Face%d" % (i + 1) for i, f in enumerate(b.Shape.Faces) if abs(f.normalAt(0, 0).z) < 1e-6]
bottom = ["Face%d" % (i + 1) for i, f in enumerate(b.Shape.Faces) if abs(f.CenterOfMass.z) < 1e-6][0]
d = body.newObject("PartDesign::Draft", "Draft"); d.Base = (b, sides); d.Angle = 5; d.NeutralPlane = (b, [bottom]); d.Refine = False
`,
  },
  {
    name: "a row of three holes (Pocket through all, LinearPattern along x, 40 mm overall)",
    steps: [
      { id: "pl", op: "pad", sketch: rect("plate", [-30, -20], [30, 20]), length: 5 },
      { id: "h", op: "pocket", sketch: circle("hole", [-20, 0], 2, 5), length: 0, type: "through-all" },
      { id: "p", op: "pattern", pattern: "linear", features: ["h"], occurrences: 3, direction: [1, 0, 0], length: 40, angle: 360 },
    ],
    freecad: `s1 = sketch("Plate", 0, rect(-30, -20, 30, 20))
pl = body.newObject("PartDesign::Pad", "Pad"); pl.Profile = s1; pl.Length = 5; pl.Refine = False
s2 = sketch("Hole", 5, circ(-20, 0, 2))
h = body.newObject("PartDesign::Pocket", "Pocket"); h.Profile = s2; h.Type = "ThroughAll"; h.Refine = False
doc.recompute()
lp = body.newObject("PartDesign::LinearPattern", "Linear")
if hasattr(lp, "Features"): lp.Features = [h]
else: lp.Originals = [h]
xaxis = [f for f in body.Origin.OriginFeatures if f.Role == "X_Axis"][0]
lp.Direction = (xaxis, [""]); lp.Length = 40; lp.Occurrences = 3; lp.Refine = False
body.Tip = lp
`,
  },
  {
    name: "a boss mirrored across x = 0 (Pad, Mirrored about the YZ plane)",
    steps: [
      { id: "pl", op: "pad", sketch: rect("plate", [-30, -20], [30, 20]), length: 5 },
      { id: "b", op: "pad", sketch: circle("boss", [10, 10], 3, 5), length: 5 },
      { id: "m", op: "pattern", pattern: "mirror", features: ["b"], occurrences: 2, plane: { origin: [0, 0, 0], normal: [1, 0, 0] }, angle: 360 },
    ],
    freecad: `s1 = sketch("Plate", 0, rect(-30, -20, 30, 20))
pl = body.newObject("PartDesign::Pad", "Pad"); pl.Profile = s1; pl.Length = 5; pl.Refine = False
s2 = sketch("Boss", 5, circ(10, 10, 3))
b = body.newObject("PartDesign::Pad", "Boss"); b.Profile = s2; b.Length = 5; b.Refine = False
doc.recompute()
m = body.newObject("PartDesign::Mirrored", "Mirrored")
if hasattr(m, "Features"): m.Features = [b]
else: m.Originals = [b]
yz = [f for f in body.Origin.OriginFeatures if f.Role == "YZ_Plane"][0]
m.MirrorPlane = (yz, [""]); m.Refine = False
body.Tip = m
`,
  },
  ...(["None", "Counterbore"] as const).map((cut) => ({
    name: `two M3 holes through a plate, ${cut === "None" ? "plain Ø3.4" : "counterbored Ø6.5 × 3.4"} (Hole, through all)`,
    steps: [
      { id: "pl", op: "pad", sketch: rect("plate", [-30, -20], [30, 20]), length: 5 },
      { id: "h", op: "hole", at: [[-20, 0, 5], [20, 0, 5]], dir: [0, 0, -1], diameter: 3.4, ...(cut === "Counterbore" ? { counterbore: { diameter: 6.5, depth: 3.4 } } : {}) },
    ] as BuildStep[],
    freecad: `s1 = sketch("Plate", 0, rect(-30, -20, 30, 20))
pl = body.newObject("PartDesign::Pad", "Pad"); pl.Profile = s1; pl.Length = 5; pl.Refine = False
doc.recompute()
s2 = sketch("Centres", 5, circ(-20, 0, 1) + circ(20, 0, 1))
ho = body.newObject("PartDesign::Hole", "Hole"); ho.Profile = s2; ho.Threaded = False; ho.Diameter = 3.4; ho.DepthType = "ThroughAll"; ho.HoleCutType = "${cut}"
if "${cut}" == "Counterbore":
    ho.HoleCutDiameter = 6.5; ho.HoleCutDepth = 3.4
ho.Refine = False
`,
  })),
  {
    name: "a Ø4 rod along a line and a quarter bend (AdditivePipe, Standard mode)",
    steps: [{ id: "s", op: "sweep", profile: circle("rod", [0, 0], 2), path: parseSketch({ id: "path", title: "path", plane: xz, elements: [
      { id: "l", type: "line", from: [0, 0], to: [0, -20] }, { id: "a", type: "arc", from: [0, -20], to: [10, -30], center: [10, -20], ccw: true }] }) }],
    // Our path's sketch v runs down −z (normal +y); FreeCAD's sketch turned 90° about x has v up +z, so v flips and the arc turns the other way.
    freecad: `import math
s1 = sketch("Rod", 0, circ(0, 0, 2))
s2 = body.newObject("Sketcher::SketchObject", "Path"); s2.Placement = App.Placement(V(0, 0, 0), App.Rotation(V(1, 0, 0), 90))
s2.addGeometry(Part.LineSegment(V(0, 0, 0), V(0, 20, 0)), False)
s2.addGeometry(Part.ArcOfCircle(Part.Circle(V(10, 20, 0), V(0, 0, 1), 10), math.pi / 2, math.pi), False)
doc.recompute()
p = body.newObject("PartDesign::AdditivePipe", "Pipe"); p.Profile = s1; p.Spine = (s2, ["Edge1", "Edge2"]); p.Mode = "Standard"; p.Refine = False
`,
  },
  {
    name: "a Ø6 pin subtracted from a block (Boolean Cut with another body)",
    steps: [],
    prepare: async (e) => {
      const pin = await e.call("build", { steps: [{ id: "pin", op: "pad", sketch: circle("pin", [0, 0], 3, -10), length: 30 }] });
      const { step } = await e.call("exportStep", { shape: pin.shape! });
      await e.call("release", { shapes: [pin.shape!] });
      return [{ id: "blk", op: "pad", sketch: rect("block", [-10, -10], [10, 10]), length: 10 }, { id: "cut", op: "boolean", operation: "subtract", tools: [step] }];
    },
    freecad: `s1 = sketch("Block", 0, rect(-10, -10, 10, 10))
blk = body.newObject("PartDesign::Pad", "Pad"); blk.Profile = s1; blk.Length = 10; blk.Refine = False
body2 = doc.addObject("PartDesign::Body", "PinBody")
s2 = body2.newObject("Sketcher::SketchObject", "Pin"); s2.Placement = App.Placement(V(0, 0, -10), App.Rotation())
s2.addGeometry(Part.Circle(V(0, 0, 0), V(0, 0, 1), 3), False)
pin = body2.newObject("PartDesign::Pad", "PinPad"); pin.Profile = s2; pin.Length = 30
doc.recompute()
bo = body.newObject("PartDesign::Boolean", "Boolean"); bo.addObjects([body2]); bo.Type = "Cut"; bo.Refine = False
`,
  },
  {
    name: "a 10 × 10 block padded 5 mm on a datum plane 30° from XY about x, 10 mm out (PartDesign::Plane, AttachmentOffset)",
    steps: [{ id: "p", op: "pad", sketch: parseSketch({ id: "tilt", title: "tilt", plane: datumPlane(DATUM_PLANES.XY, { angle: 30, about: "x", offset: 10 }), elements: [
      { id: "a", type: "line", from: [-5, -5], to: [5, -5] }, { id: "b", type: "line", from: [5, -5], to: [5, 5] },
      { id: "c", type: "line", from: [5, 5], to: [-5, 5] }, { id: "d", type: "line", from: [-5, 5], to: [-5, -5] }] }), length: 5 }],
    // FreeCAD's Placement maps p → R·p + base, so 10 mm along the turned normal is base = R·(0, 0, 10).
    freecad: `import math
xy = [f for f in body.Origin.OriginFeatures if f.Role == "XY_Plane"][0]
rot = App.Rotation(V(1, 0, 0), 30)
dp = body.newObject("PartDesign::Plane", "DatumPlane"); dp.AttachmentSupport = [(xy, "")]; dp.MapMode = "FlatFace"
dp.AttachmentOffset = App.Placement(rot.multVec(V(0, 0, 10)), rot)
s1 = body.newObject("Sketcher::SketchObject", "Tilt"); s1.AttachmentSupport = [(dp, "")]; s1.MapMode = "FlatFace"
for g in rect(-5, -5, 5, 5): s1.addGeometry(g, False)
doc.recompute()
p = body.newObject("PartDesign::Pad", "Pad"); p.Profile = s1; p.Length = 5; p.Refine = False
`,
  },
  {
    name: "an arch, a line closed by a cubic B-spline, padded 5 mm (Sketcher B-spline, Pad)",
    steps: [{ id: "p", op: "pad", sketch: parseSketch({ id: "arch", title: "arch", plane: plane(0), elements: [
      { id: "base", type: "line", from: [10, 0], to: [-10, 0] }, { id: "curve", type: "spline", from: [-10, 0], poles: [[-5, 8], [5, 8]], to: [10, 0] }] }), length: 5 }],
    freecad: `bs = Part.BSplineCurve(); bs.buildFromPolesMultsKnots([V(-10, 0, 0), V(-5, 8, 0), V(5, 8, 0), V(10, 0, 0)], [4, 4], [0, 1], False, 3)
s1 = sketch("Arch", 0, [Part.LineSegment(V(10, 0, 0), V(-10, 0, 0)), bs])
p = body.newObject("PartDesign::Pad", "Pad"); p.Profile = s1; p.Length = 5; p.Refine = False
`,
  },
];

describe.skipIf(!freecadAvailable())("batch 19 features against FreeCAD 1.1.4 PartDesign", () => {
  const runner = new JobRunner();
  let e: Engine;
  beforeAll(() => {
    e = testEngine({ runner, name: "engine:features-freecad" });
  });
  afterAll(() => e.close());
  for (const c of CASES) {
    it(c.name, async () => {
      const steps = c.prepare ? await c.prepare(e) : c.steps;
      const r = await e.call("build", { steps });
      expect(r.steps.map((s) => `${s.feature}:${s.status}${s.error ? ` ${s.error}` : ""}`)).toEqual(steps.map((s) => `${s.id}:ok`));
      const fc = freecadRun<FC>(FC_HEAD + c.freecad + FC_TAIL);
      expect(fc.bad).toEqual([]);
      expect(fc.valid).toBe(true);
      console.log(`${c.name}: ours ${r.props!.volume.toFixed(4)} mm³ ${r.props!.area.toFixed(4)} mm² ${r.props!.faces} faces; FreeCAD ${fc.volume.toFixed(4)} ${fc.area.toFixed(4)} ${fc.faces}`);
      expect(r.props!.volume).toBeCloseTo(fc.volume, 3);
      expect(r.props!.area).toBeCloseTo(fc.area, 3);
      expect(r.props!.faces).toBe(fc.faces);
      r.props!.bbox.flat().forEach((v, i) => expect(v).toBeCloseTo(fc.bbox.flat()[i]!, 3)); // placed the same (D0151)
      await e.call("release", { shapes: [r.shape!] });
    }, 300_000);
  }
});
