/**
 * Several regions in one pad or pocket (Niulang D0093): a sketch of three holes is one pocket, two bosses are one
 * pad, and the one-solid rule decides what a pad may do (FreeCAD 1.1.4 FeatureExtrude.cpp `buildExtrusion`,
 * Feature.cpp `isSingleSolidRuleSatisfied`). Checked against FreeCAD building the same body (skipped without it).
 */
import { type BuildResult, type BuildStep, type Engine, parseSketch, rectangleSketch, type Sketch } from "@niulang/core";
import { JobRunner } from "@zhinu/server/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freecadAvailable, freecadRun } from "./freecad-oracle.ts";
import { testEngine } from "./test-engine.ts";

const top = { origin: [0, 0, 4] as [number, number, number], normal: [0, 0, 1] as [number, number, number], xDir: [1, 0, 0] as [number, number, number] };
/** Three Ø4 holes on the plate's midline (y = 10), 15 mm apart: the floss pick's lightening holes. */
const holes = (): Sketch => parseSketch({ id: "holes", plane: top, elements: [15, 30, 45].map((x, i) => ({ id: `c${i + 1}`, type: "circle", center: [x, 10], radius: 2 })) });
/** Two 8 × 8 bosses on the plate's top. */
const bosses = (plane = top): Sketch => {
  const a = rectangleSketch({ id: "a", width: 8, height: 8, at: [4, 6] }).elements;
  const b = rectangleSketch({ id: "b", width: 8, height: 8, at: [48, 6] }).elements;
  return parseSketch({ id: "bosses", plane, elements: [...a.map((e) => ({ ...e, id: `a-${e.id}` })), ...b.map((e) => ({ ...e, id: `b-${e.id}` }))] });
};
const plate = (): BuildStep => ({ id: "p", op: "pad", sketch: rectangleSketch({ id: "plate", width: 60, height: 20 }), length: 4 });
const names = (r: BuildResult) => new Map(r.names.map((n) => [n.ref, n] as const));

describe("several regions in one pad or pocket (D0093)", () => {
  const runner = new JobRunner();
  let e: Engine;
  beforeAll(() => {
    e = testEngine({ runner, name: "engine:regions-test" });
  });
  afterAll(() => e.close());

  it("one pocket cuts three holes; each hole's wall is its own named face", async () => {
    const r = await e.call("build", { steps: [plate(), { id: "h", op: "pocket", sketch: holes(), length: 0, type: "through-all" }] });
    expect(r.steps.map((s) => [s.status, s.error])).toEqual([["ok", undefined], ["ok", undefined]]);
    expect(r.props!.solids).toBe(1);
    expect(r.props!.volume).toBeCloseTo(60 * 20 * 4 - 3 * Math.PI * 4 * 4, 6);
    expect(r.steps[1]!.delta).toBeCloseTo(-3 * Math.PI * 16, 6);
    const n = names(r);
    for (const c of ["c1", "c2", "c3"]) expect(n.get(`ref-h-side-${c}`)).toMatchObject({ geometry: { type: "axis", radius: 2 } });
    await e.call("release", { shapes: [r.shape!] });
  }, 120_000);

  it("one pad of two bosses on the plate; its end is one name for both tops", async () => {
    const r = await e.call("build", { steps: [plate(), { id: "b", op: "pad", sketch: bosses(), length: 5 }] });
    expect(r.steps.map((s) => s.status)).toEqual(["ok", "ok"]);
    expect(r.props!.solids).toBe(1);
    expect(r.props!.volume).toBeCloseTo(4800 + 2 * 64 * 5, 6);
    const end = names(r).get("ref-b-end")!;
    expect(end.faces).toHaveLength(2);
    expect(end.geometry).toMatchObject({ type: "plane", normal: [0, 0, 1] });
    await e.call("release", { shapes: [r.shape!] });
  }, 120_000);

  it("a pad of separate regions that don't join the body is refused, in FreeCAD's words (one-solid rule)", async () => {
    const first = await e.call("build", { steps: [{ id: "b", op: "pad", sketch: bosses({ ...top, origin: [0, 0, 0] }), length: 5 }] });
    expect(first.steps[0]).toMatchObject({ status: "failed", error: expect.stringMatching(/^Result has multiple solids/) });
    const floating = await e.call("build", { steps: [plate(), { id: "b", op: "pad", sketch: bosses({ ...top, origin: [0, 0, 10] }), length: 5 }] });
    expect(floating.steps[1]).toMatchObject({ status: "failed", error: expect.stringMatching(/^Result has multiple solids/) });
    // A pad of one sketch on its own (the quick pad) refuses it the same way.
    await expect(e.call("pad", { sketch: bosses(), length: 5 })).rejects.toThrow(/^Result has multiple solids/);
    for (const x of [first, floating]) if (x.shape) await e.call("release", { shapes: [x.shape] });
  }, 120_000);

  it("a ring with an island in its hole pockets as two regions: the island stays", async () => {
    const ring = parseSketch({ id: "ring", plane: top, elements: [
      { id: "o", type: "circle", center: [30, 10], radius: 8 },
      { id: "i", type: "circle", center: [30, 10], radius: 6 },
      { id: "k", type: "circle", center: [30, 10], radius: 3 },
    ] });
    const r = await e.call("build", { steps: [plate(), { id: "h", op: "pocket", sketch: ring, length: 2 }] });
    expect(r.steps.map((s) => s.status)).toEqual(["ok", "ok"]);
    // Cut: the ring 8..6 and the disc r 3, each 2 deep.
    expect(r.steps[1]!.delta).toBeCloseTo(-2 * Math.PI * (64 - 36 + 9), 6);
    await e.call("release", { shapes: [r.shape!] });
  }, 120_000);

  it.skipIf(!freecadAvailable())("FreeCAD 1.1.4 builds the same: one pocket of three holes and one pad of two bosses; and refuses the separate pad", async () => {
    const r = await e.call("build", { steps: [plate(), { id: "h", op: "pocket", sketch: holes(), length: 0, type: "through-all" }, { id: "b", op: "pad", sketch: bosses(), length: 5 }] });
    const fc = freecadRun<{ volume: number; area: number; solids: number; faces: number; edges: number; vertices: number; valid: boolean; bad: string[]; lone: string[] }>(`import os, json, FreeCAD as App, Part, Sketcher
V = App.Vector
doc = App.newDocument("regions")
body = doc.addObject("PartDesign::Body", "Body")
def sketch(name, z, geos, where=None):
    s = (where or body).newObject("Sketcher::SketchObject", name)
    s.Placement = App.Placement(V(0, 0, z), App.Rotation())
    for g in geos: s.addGeometry(g, False)
    return s
def rect(x, y, w, h):
    p = [V(x, y, 0), V(x + w, y, 0), V(x + w, y + h, 0), V(x, y + h, 0)]
    return [Part.LineSegment(p[i], p[(i + 1) % 4]) for i in range(4)]
s1 = sketch("Plate", 0, rect(0, 0, 60, 20))
p1 = body.newObject("PartDesign::Pad", "Plate"); p1.Profile = s1; p1.Length = 4; p1.Refine = False
s2 = sketch("Holes", 4, [Part.Circle(V(x, 10, 0), V(0, 0, 1), 2) for x in (15, 30, 45)])
h = body.newObject("PartDesign::Pocket", "Holes"); h.Profile = s2; h.Type = "ThroughAll"; h.Refine = False
s3 = sketch("Bosses", 4, rect(4, 6, 8, 8) + rect(48, 6, 8, 8))
b = body.newObject("PartDesign::Pad", "Bosses"); b.Profile = s3; b.Length = 5; b.Refine = False
doc.recompute()
s = body.Shape
bad = [o.Name for o in doc.Objects if "Invalid" in o.State or "Error" in o.State]
body2 = doc.addObject("PartDesign::Body", "Lone")
body2.AllowCompound = False
s4 = sketch("Two", 0, rect(4, 6, 8, 8) + rect(48, 6, 8, 8), body2)
p4 = body2.newObject("PartDesign::Pad", "Two"); p4.Profile = s4; p4.Length = 5
doc.recompute()
lone = [o.Name for o in (p4,) if "Invalid" in o.State or "Error" in o.State]
json.dump({"volume": s.Volume, "area": s.Area, "solids": len(s.Solids), "faces": len(s.Faces), "edges": len(s.Edges), "vertices": len(s.Vertexes), "valid": s.isValid(), "bad": bad, "lone": lone}, open(os.environ["NIULANG_ORACLE_OUT"], "w"))
`);
    expect(fc.bad).toEqual([]);
    expect(fc.valid).toBe(true);
    expect(r.props!.volume).toBeCloseTo(fc.volume, 3);
    expect(r.props!.area).toBeCloseTo(fc.area, 3);
    expect({ solids: r.props!.solids, faces: r.props!.faces, edges: r.props!.edges, vertices: r.props!.vertices }).toEqual({ solids: fc.solids, faces: fc.faces, edges: fc.edges, vertices: fc.vertices });
    // With Allow Compound off (a Niulang body is one solid, D0034), FreeCAD refuses two separate bosses too.
    expect(fc.lone).toHaveLength(1);
    await e.call("release", { shapes: [r.shape!] });
  }, 300_000);
});

describe("body edges in a sketch (D0095)", () => {
  const runner = new JobRunner();
  let e: Engine;
  beforeAll(() => {
    e = testEngine({ runner, name: "engine:edges-test" });
  });
  afterAll(() => e.close());

  /** A hole 5 mm from the plate's back edge (between its top and its `top` side), 30 mm from the origin in x. */
  const hole = (): Sketch => parseSketch({
    id: "hole", plane: top, elements: [{ id: "c1", type: "circle", center: [30, 14], radius: 2 }],
    external: [{ id: "x1", type: "line", from: [0, 0], to: [1, 0], source: { kind: "edge", edge: { between: ["ref-p-end", "ref-p-side-top"] } } }],
    constraints: [
      { id: "k1", type: "distance", refs: ["c1.center", "x1"], value: 5 },
      { id: "k2", type: "distanceX", refs: ["origin", "c1.center"], value: 30 },
      { id: "k3", type: "diameter", refs: ["c1"], value: 4 },
    ],
  });
  const steps = (h: number): BuildStep[] => [
    { id: "p", op: "pad", sketch: rectangleSketch({ id: "plate", width: 60, height: h }), length: 4 },
    { id: "h", op: "pocket", sketch: hole(), length: 0, type: "through-all" },
  ];

  it("the edge is projected on the body before the pocket, the sketch re-solved, and the hole follows when the plate grows", async () => {
    for (const h of [20, 30]) {
      const r = await e.call("build", { steps: steps(h), project: { edges: [{ between: ["ref-p-end", "ref-p-side-top"] }, { of: "ref-p-end" }, { between: ["ref-p-end", "ref-nope"] }], plane: top, before: "h" } });
      expect(r.steps.map((s) => [s.status, s.error])).toEqual([["ok", undefined], ["ok", undefined]]);
      const sk = r.sketches?.find((x) => x.feature === "h")?.sketch;
      expect(sk?.external[0]).toMatchObject({ type: "line", from: [expect.closeTo(60, 9), h], to: [expect.closeTo(0, 9), h] });
      const c = sk!.elements[0]!;
      expect(c.type === "circle" && c.center).toEqual([expect.closeTo(30, 9), expect.closeTo(h - 5, 9)]);
      expect(names(r).get("ref-h-side-c1")?.geometry).toMatchObject({ type: "axis", origin: [expect.closeTo(30, 6), expect.closeTo(h - 5, 6), expect.any(Number)] });
      // The projection asked for on its own: the same line; a face of four edges isn't one edge; an unknown ref says so.
      expect(r.projected?.[0]).toMatchObject({ geometry: { type: "line" } });
      expect(r.projected?.[1]).toEqual({ error: "that pick is 4 edges in this sketch; use one edge (between two faces)" });
      expect(r.projected?.[2]).toMatchObject({ error: expect.stringMatching(/^Invalid edge link: ref-nope/) });
      await e.call("release", { shapes: [r.shape!] });
    }
  }, 120_000);

  it("a hole's circle edge projects as a circle; an edge that's gone leaves the sketch where it was, marked missing", async () => {
    const r = await e.call("build", { steps: [...steps(20), { id: "q", op: "pocket", sketch: parseSketch({ id: "q", plane: top, elements: [{ id: "r", type: "circle", center: [5, 5], radius: 1 }] }), length: 1 }], project: { edges: [{ between: ["ref-p-end", "ref-h-side-c1"] }], plane: top } });
    expect(r.projected?.[0]).toEqual({ geometry: { type: "circle", center: [expect.closeTo(30, 9), expect.closeTo(15, 9)], radius: 2 } });
    await e.call("release", { shapes: [r.shape!] });
    const lost = await e.call("build", { steps: [steps(20)[0]!, { ...steps(20)[1]!, sketch: { ...hole(), external: [{ ...hole().external[0]!, source: { kind: "edge", edge: { between: ["ref-p-end", "ref-gone"] } } }] } } as BuildStep] });
    expect(lost.steps[1]!.status).toBe("ok");
    expect(lost.sketches?.[0]?.sketch.external[0]).toMatchObject({ from: [0, 0], to: [1, 0], missing: expect.stringContaining("Invalid edge link: ref-gone") });
    await e.call("release", { shapes: [lost.shape!] });
  }, 120_000);
});
