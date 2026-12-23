/**
 * Batch 43 n9's ends, tapers and whole-body edits against FreeCAD headless (run with 26.3.0) (hard rule 5; Niulang 0240): PartDesign
 * Pad / Pocket with TaperAngle (which way an angle leans, a hole in the profile widening with it, two sides), Type
 * UpToFirst and UpToFace, and Part's mirror and scale for the whole body. Skips when FreeCAD isn't installed.
 */
import { type BuildStep, type Engine, parseSketch, rectangleSketch, type Sketch, type Vec3 } from "@niulang/core";
import { JobRunner } from "@zhinu/server/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freecadAvailable, freecadRun } from "./freecad-oracle.ts";
import { testEngine } from "./test-engine.ts";

const xy = (z = 0) => ({ origin: [0, 0, z] as Vec3, normal: [0, 0, 1] as Vec3, xDir: [1, 0, 0] as Vec3 });
const rect = (id: string, x0: number, y0: number, x1: number, y1: number, z = 0, holes: { center: [number, number]; diameter: number }[] = []): Sketch => rectangleSketch({ id, width: x1 - x0, height: y1 - y0, at: [x0, y0], plane: xy(z), holes });
const circle = (id: string, x: number, y: number, r: number, z = 0): Sketch => parseSketch({ id, title: id, plane: xy(z), elements: [{ id: "c", type: "circle", center: [x, y], radius: r }] });

const FC_HEAD = `import os, json, math, FreeCAD as App, Part, Sketcher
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

const pad = (id: string, sketch: Sketch, length: number, more: object = {}) => ({ id, op: "pad", sketch, length, ...more }) as BuildStep;
const plate = pad("b", rect("b", 0, 0, 40, 20), 10);
const PLATE = `s1 = sketch("S1", 0, rect(0, 0, 40, 20))
b = body.newObject("PartDesign::Pad", "Pad"); b.Profile = s1; b.Length = 10; b.Refine = False
doc.recompute()
top = "Face%d" % (1 + [i for i, f in enumerate(b.Shape.Faces) if abs(f.CenterOfMass.z - 10) < 1e-6][0])
`;

// Outlines of the review's own (batch 43 rn2): a corner that points in, a narrow gap between two legs, a slot with round ends.
const L: [number, number][] = [[0, 0], [20, 0], [20, 5], [5, 5], [5, 20], [0, 20]];
const U: [number, number][] = [[0, 0], [20, 0], [20, 20], [12, 20], [12, 5], [8, 5], [8, 20], [0, 20]];
const outline = (id: string, p: [number, number][]): Sketch => parseSketch({ id, title: id, plane: xy(0), elements: p.map((q, i) => ({ id: `l${i}`, type: "line", from: q, to: p[(i + 1) % p.length] })) });
const slot = parseSketch({ id: "t", title: "t", plane: xy(0), elements: [{ id: "a", type: "line", from: [0, -5], to: [20, -5] }, { id: "b", type: "arc", from: [20, -5], to: [20, 5], center: [20, 0], ccw: true }, { id: "c", type: "line", from: [20, 5], to: [0, 5] }, { id: "e", type: "arc", from: [0, 5], to: [0, -5], center: [0, 0], ccw: true }] });
const tapered = (geos: string, a: number) => `s1 = sketch("S1", 0, ${geos})
t = body.newObject("PartDesign::Pad", "Pad"); t.Profile = s1; t.Length = 10; t.TaperAngle = ${a}; t.Refine = False
`;
const lines = (p: [number, number][]) => `[Part.LineSegment(V(a[0], a[1], 0), V(b[0], b[1], 0)) for a, b in zip(${JSON.stringify(p)}, ${JSON.stringify([...p.slice(1), p[0]])})]`;

const CASES: { name: string; steps: BuildStep[]; freecad: string }[] = [
  ...([["an L", L, -8], ["a U", U, 6], ["a U", U, -8]] as const).map(([w, p, a]) => ({ name: `${w} tapered ${a}° (rn2)`, steps: [pad("t", outline("t", p as [number, number][]), 10, { taper: a })], freecad: tapered(lines(p as [number, number][]), a) })),
  { name: "a slot with round ends tapered -20° (rn2)", steps: [pad("t", slot, 10, { taper: -20 })], freecad: tapered("[Part.LineSegment(V(0, -5, 0), V(20, -5, 0)), Part.ArcOfCircle(Part.Circle(V(20, 0, 0), V(0, 0, 1), 5), -math.pi / 2, math.pi / 2), Part.LineSegment(V(20, 5, 0), V(0, 5, 0)), Part.ArcOfCircle(Part.Circle(V(0, 0, 0), V(0, 0, 1), 5), math.pi / 2, 3 * math.pi / 2)]", -20) },
  ...([5, -5] as const).map((a) => ({
    name: `a pad with a hole in its profile, tapered ${a}° (Pad TaperAngle)`,
    steps: [pad("t", rect("t", 0, 0, 40, 30, 0, [{ center: [20, 15], diameter: 10 }]), 12, { taper: a })],
    freecad: `s1 = sketch("S1", 0, rect(0, 0, 40, 30) + circ(20, 15, 5))
t = body.newObject("PartDesign::Pad", "Pad"); t.Profile = s1; t.Length = 12; t.TaperAngle = ${a}; t.Refine = False
`,
  })),
  {
    name: "a pad of two sides, each with its own taper (TaperAngle, TaperAngle2)",
    steps: [pad("t", rect("t", 0, 0, 40, 30), 12, { sideType: "two-sides", length2: 8, taper: -4, taper2: 7 })],
    freecad: `s1 = sketch("S1", 0, rect(0, 0, 40, 30))
t = body.newObject("PartDesign::Pad", "Pad"); t.Profile = s1; t.SideType = "Two sides"; t.Length = 12; t.Length2 = 8; t.TaperAngle = -4; t.TaperAngle2 = 7; t.Refine = False
`,
  },
  {
    name: "a round pocket that narrows as it goes down (Pocket TaperAngle)",
    steps: [plate, { id: "k", op: "pocket", sketch: circle("k", 20, 10, 6, 10), length: 6, taper: -10 } as BuildStep],
    freecad: PLATE + `s2 = sketch("S2", 10, circ(20, 10, 6))
k = body.newObject("PartDesign::Pocket", "Pocket"); k.Profile = s2; k.Length = 6; k.TaperAngle = -10; k.Refine = False
`,
  },
  {
    name: "a pocket up to a face (Type UpToFace)",
    steps: [plate, pad("s", rect("s", 0, 0, 20, 20, 10), 10), { id: "k", op: "pocket", sketch: rect("k", 5, 5, 15, 15, 20), length: 0, type: "up-to-face", upTo: "ref-b-end" } as BuildStep],
    freecad: PLATE + `s2 = sketch("S2", 10, rect(0, 0, 20, 20))
c = body.newObject("PartDesign::Pad", "Boss"); c.Profile = s2; c.Length = 10; c.Refine = False
doc.recompute()
s3 = sketch("S3", 20, rect(5, 5, 15, 15))
k = body.newObject("PartDesign::Pocket", "Pocket"); k.Profile = s3; k.Type = "UpToFace"; k.UpToFace = (b, [top]); k.Refine = False
`,
  },
  {
    name: "a pad to the next face, from a tunnel's floor to its roof (Type UpToFirst)",
    steps: [
      pad("b", rect("b", 0, 0, 40, 20), 30),
      { id: "t", op: "pocket", sketch: { ...rect("t", 5, 10, 35, 20), plane: { origin: [0, 0, 0], normal: [0, -1, 0], xDir: [1, 0, 0] } }, length: 0, type: "through-all", sideType: "two-sides", length2: 0 } as BuildStep,
      pad("p", rect("p", 15, 5, 25, 15, 10), 0, { type: "to-next" }),
    ],
    freecad: `s1 = sketch("S1", 0, rect(0, 0, 40, 20))
b = body.newObject("PartDesign::Pad", "Pad"); b.Profile = s1; b.Length = 30; b.Refine = False
s2 = sketch("S2", 0, rect(5, 10, 35, 20)); s2.Placement = App.Placement(V(0, 0, 0), App.Rotation(V(1, 0, 0), 90))
t = body.newObject("PartDesign::Pocket", "Tunnel"); t.Profile = s2; t.Length = 100; t.Midplane = True; t.Refine = False
doc.recompute()
s3 = sketch("S3", 10, rect(15, 5, 25, 15))
p = body.newObject("PartDesign::Pad", "Post"); p.Profile = s3; p.Type = "UpToFirst"; p.Refine = False
`,
  },
  {
    name: "the whole body scaled about a point, then mirrored across a plane (Part scale, mirror)",
    steps: [plate, { id: "k", op: "pocket", sketch: circle("k", 10, 10, 3, 10), length: 0, type: "through-all" } as BuildStep,
      { id: "s", op: "direct", kind: "scale-body", faces: [], params: { factor: 1.5, about: [10, 0, 0] } },
      { id: "m", op: "direct", kind: "mirror-body", faces: [], params: { plane: { origin: [5, 0, 0], normal: [1, 0, 0] } } }],
    freecad: `x = Part.makeBox(40, 20, 10).cut(Part.makeCylinder(3, 10, V(10, 10, 0)))
x.scale(1.5, V(10, 0, 0))
class B: pass
body = B(); body.Shape = x.mirror(V(5, 0, 0), V(1, 0, 0))
`,
  },
];

describe.skipIf(!freecadAvailable())("batch 43 n9 against FreeCAD", () => {
  const runner = new JobRunner();
  let e: Engine;
  beforeAll(() => { e = testEngine({ runner, name: "engine:endings-bodies-freecad" }); });
  afterAll(() => e.close());
  for (const c of CASES) {
    it(c.name, async () => {
      const r = await e.call("build", { steps: c.steps });
      expect(r.steps.map((s) => `${s.feature}:${s.status}${s.error ? ` ${s.error}` : ""}`)).toEqual(c.steps.map((s) => `${s.id}:ok`));
      const fc = freecadRun<FC>(FC_HEAD + c.freecad + FC_TAIL);
      expect(fc.bad).toEqual([]);
      expect(fc.valid).toBe(true);
      expect(r.props!.volume).toBeCloseTo(fc.volume, 3);
      expect(r.props!.area).toBeCloseTo(fc.area, 3);
      expect(r.props!.faces).toBe(fc.faces);
      r.props!.bbox.flat().forEach((v, i) => expect(v).toBeCloseTo(fc.bbox.flat()[i]!, 3));
      await e.call("release", { shapes: [r.shape!] });
    }, 300_000);
  }
});
