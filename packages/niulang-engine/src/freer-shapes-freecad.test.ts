/**
 * Batch 43 n10's shapes against FreeCAD headless (run with 26.3.0) (hard rule 5; Niulang 0241), where FreeCAD has the same:
 * PartDesign::AdditiveLoft to a point (a Vertex as its last section), a pipe along a path of three planes with mitred
 * corners (PartDesign::AdditivePipe, Transition "Right corner"), a sheet made solid (Part makeOffsetShape with fill) and a
 * sheet offset. Wrapping true to length, twist by degrees, square ends and guides of a loft have no FreeCAD tool that
 * does the same: they are checked against closed forms in freer-shapes.test.ts. Skips when FreeCAD isn't installed.
 */
import { type BuildStep, type Engine, parseSketch, type Sketch, type Vec3 } from "@niulang/core";
import { JobRunner } from "@zhinu/server/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freecadAvailable, freecadRun } from "./freecad-oracle.ts";
import { testEngine } from "./test-engine.ts";

type Plane = { origin: Vec3; normal: Vec3; xDir: Vec3 };
const xy = (z = 0): Plane => ({ origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] });
const xz: Plane = { origin: [0, 0, 0], normal: [0, -1, 0], xDir: [1, 0, 0] };
const sk = (id: string, plane: Plane, elements: unknown[]): Sketch => parseSketch({ id, title: id, plane, elements });
const rect = (id: string, plane: Plane, w: number, h: number) => {
  const p = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];
  return sk(id, plane, p.map((a, i) => ({ id: `l${i}`, type: "line", from: a, to: p[(i + 1) % 4] })));
};
const line = (id: string, plane: Plane, a: [number, number], b: [number, number]) => sk(id, plane, [{ id: "p", type: "line", from: a, to: b }]);
const step = (s: object) => s as BuildStep;

const HEAD = `import os, json, FreeCAD as App, Part, Sketcher
V = App.Vector
doc = App.newDocument("t")
body = doc.addObject("PartDesign::Body", "Body")
def sketch(name, z, geos):
    s = body.newObject("Sketcher::SketchObject", name)
    s.Placement = App.Placement(V(0, 0, z), App.Rotation())
    for g in geos: s.addGeometry(g, False)
    return s
def rect(w, h):
    p = [V(-w / 2, -h / 2, 0), V(w / 2, -h / 2, 0), V(w / 2, h / 2, 0), V(-w / 2, h / 2, 0)]
    return [Part.LineSegment(p[i], p[(i + 1) % 4]) for i in range(4)]
`;
const TAIL = `
doc.recompute()
s = globals().get("result") or body.Shape
bad = [o.Name for o in doc.Objects if "Invalid" in o.State or "Error" in o.State]
json.dump({"volume": s.Volume, "area": s.Area, "faces": len(s.Faces), "valid": s.isValid(), "bad": bad}, open(os.environ["NIULANG_ORACLE_OUT"], "w"))
`;
type FC = { volume: number; area: number; faces: number; valid: boolean; bad: string[] };

const sheet = step({ id: "x", op: "surface-extrude", sketch: sk("o", xy(), [{ id: "a", type: "arc", from: [10, 0], to: [0, 10], center: [0, 0], ccw: true }]), length: 12 });
const SHEET = `x = Part.Edge(Part.ArcOfCircle(Part.Circle(V(0, 0, 0), V(0, 0, 1), 10), 0, 1.5707963267948966)).extrude(V(0, 0, 12))
`;
/** Each sheet is offset both ways; the larger result is compared (see the test).  */
const CASES: { name: string; steps: BuildStep[]; freecad: string; surface?: string }[] = [
  {
    name: "a loft from a rectangle to a point (AdditiveLoft, a Vertex section)",
    steps: [step({ id: "l", op: "loft", sections: [rect("a", xy(), 20, 12), sk("b", xy(15), [{ id: "p", type: "point", at: [0, 0] }])] })],
    freecad: `a = sketch("A", 0, rect(20, 12))
b = sketch("B", 15, [Part.Point(V(0, 0, 0))])
l = body.newObject("PartDesign::AdditiveLoft", "Loft"); l.Profile = a; l.Sections = [(b, ["Vertex1"])]; l.Ruled = True; l.Refine = False
`,
  },
  {
    name: "a square bar along a path in three directions, its corners mitred (a pipe with right corners)",
    steps: [step({ id: "s", op: "sweep", profile: rect("r", xy(), 4, 4), path: line("z", xz, [0, 0], [0, 20]), paths: [line("x", xy(20), [0, 0], [20, 0]), line("y", xy(20), [20, 0], [20, 20])] })],
    freecad: `path = Part.Wire(Part.makePolygon([V(0, 0, 0), V(0, 0, 20), V(20, 0, 20), V(20, 20, 20)]))
prof = Part.Wire([g.toShape() for g in rect(4, 4)])
m = Part.BRepOffsetAPI.MakePipeShell(path); m.setFrenetMode(True); m.setTransitionMode(1); m.add(prof); m.build(); m.makeSolid()
result = m.shape()
`,
  },
  {
    name: "a curved sheet offset to one side (Part Offset)",
    steps: [sheet, step({ id: "t", op: "thicken", faces: [], surface: "x", thickness: 2, side: "SIDE", result: "surface" })],
    surface: "t",
    freecad: `${SHEET}result = max((x.makeOffsetShape(d, 1e-6) for d in (2, -2)), key=lambda q: q.Area)
`,
  },
  {
    name: "a curved sheet made solid (Part Offset with fill)",
    steps: [sheet, step({ id: "t", op: "thicken", faces: [], surface: "x", thickness: 2, side: "SIDE" })],
    freecad: `${SHEET}result = max((x.makeOffsetShape(d, 1e-6, fill=True) for d in (2, -2)), key=lambda q: abs(q.Volume))
`,
  },
];

describe.skipIf(!freecadAvailable())("batch 43 n10 against FreeCAD", () => {
  const runner = new JobRunner();
  let e: Engine;
  beforeAll(() => { e = testEngine({ runner, name: "engine:freer-shapes-freecad" }); });
  afterAll(() => e.close());
  for (const c of CASES) {
    it(c.name, async () => {
      // A sheet's "out" depends on how its sketch was drawn: compare the side that grew the radius, as FreeCAD's script does.
      const sided = JSON.stringify(c.steps).includes("SIDE");
      const got: { volume: number; area: number; faces: number }[] = [];
      for (const side of sided ? ["out", "in"] : [""]) {
        const r = await e.call("build", { steps: JSON.parse(JSON.stringify(c.steps).replace("SIDE", side)) as BuildStep[] });
        expect(r.steps.map((s) => `${s.feature}:${s.status}${s.error ? ` ${s.error}` : ""}`)).toEqual(c.steps.map((s) => `${s.id}:ok`));
        const sf = c.surface ? r.surfaces!.find((x) => x.feature === c.surface)! : undefined;
        got.push(sf ? { volume: 0, area: sf.area, faces: sf.faces } : { volume: r.props!.volume, area: r.props!.area, faces: r.props!.faces });
        if (r.shape) await e.call("release", { shapes: [r.shape] });
      }
      const ours = got.reduce((a, b) => (b.area > a.area ? b : a));
      const fc = freecadRun<FC>(HEAD + c.freecad + TAIL);
      expect(fc.bad).toEqual([]);
      expect(fc.valid).toBe(true);
      if (!c.surface) expect(ours.volume).toBeCloseTo(Math.abs(fc.volume), 3);
      expect(ours.area).toBeCloseTo(fc.area, 3);
      expect(ours.faces).toBe(fc.faces);
    }, 300_000);
  }
});
