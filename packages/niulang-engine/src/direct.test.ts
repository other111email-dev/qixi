/**
 * Imported STEPs and direct edits on the engine (Niulang D0049, batch 12 item 15's "Done"): on the ECC83
 * enclosure's STEP (no history), delete a standoff and heal, push the lid's top 2 mm, move a standoff; on a
 * plate with a hole exported and imported back, move the hole and turn a slot. Every result is checked by hand
 * (the volumes are exact) and by FreeCAD 1.1.4 (valid, one solid, the same volume and face count; for the
 * deleted standoff, FreeCAD's own Part `defeaturing` on its own read of the STEP: skipped without FreeCAD).
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type BuildResult, type BuildStep, type Engine, type FaceFingerprint, parseSketch, rectangleSketch } from "@niulang/core";
import { decodeView3d } from "@zhinu/core";
import { JobRunner } from "@zhinu/server/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freecadAvailable, freecadRead, freecadRun } from "./freecad-oracle.ts";
import { testEngine } from "./test-engine.ts";

const MECH = fileURLToPath(new URL("../../../fixtures/niulang/ecc83-kb/projects/ecc83-pp/ecc83-enclosure/views/3d/", import.meta.url));
// kbSchemaVersion 7 (e18, Niulang 0226): the STEPs brought in are in imported/, the named references in 3d.jsonl.
const BASE = `${MECH}imported/base.step`;
const base = readFileSync(BASE, "utf8");
const lid = readFileSync(`${MECH}imported/lid.step`, "utf8");
const refs = Object.fromEntries(Object.entries(decodeView3d("3d.jsonl", readFileSync(`${MECH}3d.jsonl`, "utf8")).nodes).filter(([, n]) => n.kind === "named-ref")) as unknown as Record<string, { body: string; faces: FaceFingerprint[] }>;
const namesOf = (body: string) => Object.fromEntries(Object.entries(refs).filter(([, r]) => r.body === body).map(([id, r]) => [id, r.faces]));
const S1 = "ref-ecc83-enclosure-standoff-1";
const STANDOFF = Math.PI * 3 * 3 * 6; // r 3, 6 tall
const byRef = (r: BuildResult) => new Map(r.names.map((n) => [n.ref, n] as const));
const ok = (r: BuildResult) => expect(r.steps.map((s) => [s.feature, s.status, s.error])).toEqual(r.steps.map((s) => [s.feature, "ok", undefined]));

describe("direct edits on an imported STEP", () => {
  const runner = new JobRunner();
  let e: Engine;
  const steps: Record<string, string> = {};
  let imported = 0;
  beforeAll(() => {
    e = testEngine({ runner, name: "engine:direct-test" });
  });
  afterAll(() => e.close());

  const build = async (s: BuildStep[], keep?: string) => {
    const r = await e.call("build", { steps: s });
    if (keep && r.shape) steps[keep] = (await e.call("exportStep", { shape: r.shape })).step;
    if (r.shape) await e.call("release", { shapes: [r.shape] });
    return r;
  };
  const base0: BuildStep = { id: "imp", op: "imported", step: base, names: namesOf("body-ecc83-enclosure-base") };

  it("imports the enclosure's base (nine overlapping solids) as one solid, its refs found again by geometry", async () => {
    const r = await build([base0], "base-imported");
    ok(r);
    expect(r.props).toMatchObject({ solids: 1, faces: 19, valid: true });
    imported = r.props!.volume;
    const n = byRef(r);
    for (const id of Object.keys(namesOf("body-ecc83-enclosure-base"))) expect(n.get(id)?.feature, id).toBe("imp");
    expect(n.get(S1)?.geometry).toMatchObject({ type: "axis", radius: 3 });
  }, 120_000);

  it("deletes Standoff 1 and heals the floor: π·3²·6 less, two faces fewer, the ref removed on purpose", async () => {
    const r = await build([base0, { id: "del", op: "direct", kind: "delete-faces", faces: [S1], params: {} }], "standoff-deleted");
    ok(r);
    expect(r.props).toMatchObject({ solids: 1, faces: 17, valid: true });
    expect(r.props!.volume).toBeCloseTo(imported - STANDOFF, 6);
    expect(r.steps[1]!.delta).toBeCloseTo(-STANDOFF, 6);
    expect(r.removed).toEqual([{ ref: S1, feature: "del", owner: "imp" }]);
    const n = byRef(r);
    expect(n.has(S1)).toBe(false);
    expect(n.get("ref-ecc83-enclosure-standoff-2")?.faces).toHaveLength(1);
    expect(n.get("ref-ecc83-enclosure-inner-wall-left")?.geometry).toMatchObject({ type: "plane", normal: [1, 0, 0] });
  }, 120_000);

  it("moves Standoff 1 5 mm along x: the same volume, the ref on the moved cylinder", async () => {
    const r = await build([base0, { id: "mv", op: "direct", kind: "move", faces: [S1], params: { by: [5, 0, 0] } }], "standoff-moved");
    ok(r);
    expect(r.props).toMatchObject({ solids: 1, faces: 19, valid: true });
    expect(r.props!.volume).toBeCloseTo(imported, 6);
    const g = byRef(r).get(S1)!.geometry as { origin: number[]; radius: number };
    expect(g.origin[0]).toBeCloseTo(5.81 + 5, 6);
    expect(g.radius).toBeCloseTo(3, 9);
  }, 120_000);

  it("rolled back, a direct edit isn't built and the ref it removed comes back; a ref with no face fails in words", async () => {
    const r = await build([base0, { id: "del", op: "direct", kind: "delete-faces", faces: [S1], params: {}, skip: "rolled-back" }]);
    expect(r.steps.map((s) => s.status)).toEqual(["ok", "rolled-back"]);
    expect(r.props!.volume).toBeCloseTo(imported, 6);
    expect(byRef(r).has(S1)).toBe(true);
    const bad = await build([base0, { id: "x", op: "direct", kind: "delete-faces", faces: ["ref-nothing"], params: {} }]);
    expect(bad.steps[1]).toMatchObject({ status: "failed", error: "Invalid face link: ref-nothing (no face of the body has that name now)" });
    const wrong = await build([base0, { id: "x", op: "direct", kind: "push-pull", faces: [S1], params: { distance: 1 } }]);
    expect(wrong.steps[1]!.error).toMatch(/flat faces/);
  }, 120_000);

  it("pushes the lid's top 2 mm out: a seeded ref (named on the STEP, no history) follows the face to z 74", async () => {
    const top: FaceFingerprint = { surface: "plane", area: 0, centroid: [0, 0, 72], normal: [0, 0, 1] };
    const r0 = await build([{ id: "imp", op: "imported", step: lid }]);
    const area = (r0.props!.bbox[1][0] - r0.props!.bbox[0][0]) * (r0.props!.bbox[1][1] - r0.props!.bbox[0][1]);
    const centre: [number, number, number] = [(r0.props!.bbox[0][0] + r0.props!.bbox[1][0]) / 2, (r0.props!.bbox[0][1] + r0.props!.bbox[1][1]) / 2, 72];
    const seed = { "ref-lid-top": [{ ...top, area, centroid: centre }] };
    const r = await build([{ id: "imp", op: "imported", step: lid }, { id: "pp", op: "direct", kind: "push-pull", faces: ["ref-lid-top"], params: { distance: 2, seed } }], "lid-pushed");
    ok(r);
    expect(r.props).toMatchObject({ solids: 1, faces: 6, valid: true });
    expect(r.props!.volume).toBeCloseTo(r0.props!.volume + area * 2, 3); // the area from a box with OCCT's 1e-7 gap
    expect(r.props!.bbox[1][2]).toBeCloseTo(74, 5);
    const n = byRef(r).get("ref-lid-top")!;
    expect(n.feature).toBe("imp"); // a seeded ref belongs to the imported feature: deleting the edit keeps it
    expect(n.geometry).toMatchObject({ type: "plane", normal: [0, 0, 1] });
    expect((n.geometry as { origin: number[] }).origin[2]).toBeCloseTo(74, 9);
    // Pulled back in 1 mm instead: the face goes to z 71.
    const back = await build([{ id: "imp", op: "imported", step: lid }, { id: "pp", op: "direct", kind: "push-pull", faces: ["ref-lid-top"], params: { distance: -1, seed } }]);
    ok(back);
    expect(back.props!.volume).toBeCloseTo(r0.props!.volume - area, 3);
    expect(back.props!.faces).toBe(6);
  }, 120_000);

  it("moves a hole in a plate that came as a STEP (no history), and turns a slot 90°", async () => {
    const top = { origin: [0, 0, 6] as [number, number, number], normal: [0, 0, 1] as [number, number, number], xDir: [1, 0, 0] as [number, number, number] };
    const hole = parseSketch({ id: "hole", plane: top, elements: [{ id: "c", type: "circle", center: [20, 20], radius: 4 }] });
    const slot = rectangleSketch({ id: "slot", width: 16, height: 4, at: [37, 18], plane: top });
    const made = await e.call("build", { steps: [
      { id: "p", op: "pad", sketch: rectangleSketch({ id: "base", width: 60, height: 40 }), length: 6 },
      { id: "h", op: "pocket", sketch: hole, length: 0, type: "through-all" },
      { id: "s", op: "pocket", sketch: slot, length: 0, type: "through-all" },
    ] });
    ok(made);
    const plate = (await e.call("exportStep", { shape: made.shape! })).step;
    await e.call("release", { shapes: [made.shape!] });
    const V = 60 * 40 * 6 - Math.PI * 16 * 6 - 16 * 4 * 6;
    const wall = { surface: "cylinder", area: 2 * Math.PI * 4 * 6, centroid: [20, 20, 3], axis: [0, 0, 1], radius: 4 } satisfies FaceFingerprint;
    const sides = (x0: number, x1: number, y0: number, y1: number): FaceFingerprint[] => [
      { surface: "plane", area: (x1 - x0) * 6, centroid: [(x0 + x1) / 2, y0, 3], normal: [0, 1, 0] },
      { surface: "plane", area: (x1 - x0) * 6, centroid: [(x0 + x1) / 2, y1, 3], normal: [0, -1, 0] },
      { surface: "plane", area: (y1 - y0) * 6, centroid: [x0, (y0 + y1) / 2, 3], normal: [1, 0, 0] },
      { surface: "plane", area: (y1 - y0) * 6, centroid: [x1, (y0 + y1) / 2, 3], normal: [-1, 0, 0] },
    ];
    const imp: BuildStep = { id: "imp", op: "imported", step: plate, names: { "ref-hole": [wall], "ref-slot": sides(37, 53, 18, 22) } };
    const r0 = await build([imp]);
    ok(r0);
    expect(r0.props!.volume).toBeCloseTo(V, 6);
    expect(byRef(r0).get("ref-slot")?.faces).toHaveLength(4);
    const moved = await build([imp, { id: "mv", op: "direct", kind: "move", faces: ["ref-hole"], params: { by: [0, 8, 0] } }], "hole-moved");
    ok(moved);
    expect(moved.props).toMatchObject({ solids: 1, faces: r0.props!.faces, valid: true });
    expect(moved.props!.volume).toBeCloseTo(V, 6);
    expect((byRef(moved).get("ref-hole")!.geometry as { origin: number[] }).origin.slice(0, 2).map((x) => +x.toFixed(6))).toEqual([20, 28]);
    const turned = await build([imp, { id: "rot", op: "direct", kind: "rotate", faces: ["ref-slot"], params: { axis: { origin: [45, 20, 0], dir: [0, 0, 1] }, angle: 90 } }], "slot-turned");
    ok(turned);
    expect(turned.props).toMatchObject({ solids: 1, faces: r0.props!.faces, valid: true });
    expect(turned.props!.volume).toBeCloseTo(V, 6);
    const bb = turned.props!.bbox;
    [bb[0][0], bb[1][0], bb[0][1], bb[1][1]].forEach((v, i) => expect(v).toBeCloseTo([0, 60, 0, 40][i]!, 5));
    const slotFaces = byRef(turned).get("ref-slot")!.faces;
    expect(slotFaces).toHaveLength(4);
    // The slot runs along y now: its long walls face ±x, 16 mm long.
    expect(slotFaces.filter((f) => Math.abs(f.normal![0]!) > 0.99 && Math.abs(f.area - 16 * 6) < 1e-6)).toHaveLength(2);
  }, 180_000);

  it.skipIf(!freecadAvailable())("FreeCAD 1.1.4 reads every result as one valid solid with the same volume and faces", () => {
    expect(Object.keys(steps).sort()).toEqual(["base-imported", "hole-moved", "lid-pushed", "slot-turned", "standoff-deleted", "standoff-moved"]);
    const seen = freecadRead(steps);
    const expectV: Record<string, number> = { "base-imported": imported, "standoff-deleted": imported - STANDOFF, "standoff-moved": imported };
    const faces: Record<string, number> = { "base-imported": 19, "standoff-deleted": 17, "standoff-moved": 19, "lid-pushed": 6 };
    for (const [name, v] of Object.entries(seen)) {
      expect(v, name).toMatchObject({ valid: true, solids: 1 });
      if (expectV[name] !== undefined) expect(v.volume, name).toBeCloseTo(expectV[name]!, 4);
      if (faces[name] !== undefined) expect(v.faces, name).toBe(faces[name]);
    }
  }, 300_000);

  it.skipIf(!freecadAvailable())("FreeCAD's own defeaturing of Standoff 1 (Part TopoShape::defeaturing) gives the same solid", () => {
    // FreeCAD 1.1.4 src/Mod/Part/App/TopoShapePyImp.cpp `defeaturing` → TopoShape::defeaturing → OCCT
    // BRepAlgoAPI_Defeaturing. Its read of the STEP is nine solids: fused and refined first (removeSplitter),
    // as Niulang's import does. The standoff is its cylinder and its top (FreeCAD needs both to remove a boss).
    const got = freecadRun<{ before: number[]; after: number[]; valid: boolean; ours: number[] }>(`import os, json, Part
s = Part.read(${JSON.stringify(BASE)})
one = s.Solids[0].multiFuse(s.Solids[1:]).removeSplitter()
near = lambda p: abs(p.x - 5.81) < 1e-6 and abs(p.y - 5.81) < 1e-6
cyl = [f for f in one.Faces if f.Surface.TypeId == "Part::GeomCylinder" and near(f.Surface.Center)]
top = [f for f in one.Faces if f.Surface.TypeId == "Part::GeomPlane" and abs(f.CenterOfMass.z - 6) < 1e-6 and near(f.CenterOfMass)]
d = one.defeaturing(cyl + top)
json.dump({"before": [one.Volume, len(one.Faces)], "after": [d.Volume, len(d.Faces)], "valid": d.isValid(), "ours": []}, open(os.environ["NIULANG_ORACLE_OUT"], "w"))
`);
    expect(got.before[1]).toBe(19);
    expect(got.before[0]).toBeCloseTo(imported, 4);
    expect(got.valid).toBe(true);
    expect(got.after[0]).toBeCloseTo(imported - STANDOFF, 4);
    expect(got.after[1]).toBe(17);
  }, 300_000);
});
