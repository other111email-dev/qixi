/**
 * The strength simulation on a bracket (Niulang 0251): a sharp inside corner is named and gives no safety factor, the
 * same bracket with a fillet gives one, and FreeCAD's own FEM of that bracket agrees. Skipped without Gmsh and CalculiX.
 */
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { freecadAvailable, freecadRun } from "../../niulang-engine/src/freecad-oracle.ts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findPrograms, missingWords } from "./strength-programs.ts";
import { compare, outline, type P, strengthKb, type StrengthKb, xy } from "./strength-harness.ts";

/** An L, 60 × 60 × 20 mm, 6 mm thick. With `r`, its inside corner is round. */
const angle = (r = 0) => {
  if (!r) return outline("Bracket", [[0, 0], [60, 0], [60, 6], [6, 6], [6, 60], [0, 60]]);
  const line = (id: string, from: P, to: P) => ({ id, type: "line" as const, from, to });
  return { title: "Bracket", plane: xy, elements: [
    line("a", [0, 0], [60, 0]), line("b", [60, 0], [60, 6]), line("c", [60, 6], [6 + r, 6]),
    { id: "r", type: "arc" as const, from: [6 + r, 6] as P, to: [6, 6 + r] as P, center: [6 + r, 6 + r] as P, ccw: false },
    line("d", [6, 6 + r], [6, 60]), line("e", [6, 60], [0, 60]), line("f", [0, 60], [0, 0]),
  ] };
};

const here = !missingWords(await findPrograms());
describe.skipIf(!here)("strength: a bracket", () => {
  let k: StrengthKb;
  beforeAll(async () => {
    k = await strengthKb();
    for (const [item, r] of [["sharp", 0], ["round", 3]] as const) {
      await k.b.call("niulang.feature.add", { item, itemTitle: item, feature: { feature: "pad", sketch: angle(r), length: 20 } });
      await k.b.call("niulang.params.set", { item, material: "aluminium" });
      // Its back held against a wall, its shelf's end pushed down.
      await k.b.call("niulang.strength.set", { item, hold: { faces: [await k.face(`${item}-body`, [0, 30, 10])] }, load: { faces: [await k.face(`${item}-body`, [60, 3, 10])], force: [0, -100, 0] } });
    }
  }, 120_000);
  afterAll(() => k?.close());

  it("sharp inside: the corner is named, its growing stress is no strength", async () => {
    const v = await k.run("sharp"), r = v.result!;
    expect(r.verdict.endless).toMatchObject({ kind: "corner", growing: true });
    expect(r.verdict.endless!.at[0]).toBeCloseTo(6, 3);
    expect(r.verdict.endless!.at[1]).toBeCloseTo(6, 3);
    const s = r.verdict.endless!.stresses;
    if (process.env.STRENGTH_REPORT) process.stdout.write(`TEXTBOOK | sharp corner, stress mesh by mesh: ${s.map((x) => x.toFixed(1)).join(", ")} MPa\n`);
    for (let i = 1; i < s.length; i++) expect(s[i]!).toBeGreaterThan(s[i - 1]!);
    expect(r.verdict.safety).toBeUndefined();
    expect(v.text).toMatch(/Sharp inside corner at \(6, 6, .*isn't a strength.*give the corner a fillet/);
    expect(v.text).toMatch(/No safety factor: at a sharp inside corner the stress has no end/);
    expect(v.text).toContain("An estimate, not a proof the part is safe.");
  }, 240_000);

  it("with a 3 mm fillet: a stress that settles, a safety factor, and FreeCAD's own FEM agrees", async () => {
    const r = (await k.run("round")).result!, last = r.passes.at(-1)!;
    expect(r.verdict.endless?.kind).not.toBe("corner");
    expect(r.verdict.settled).toBe(true);
    expect(r.verdict.safety).toBeCloseTo(276 / r.verdict.stress!, 6);
    // On the fillet, not on the held back.
    expect(Math.hypot(r.verdict.at![0] - 9, r.verdict.at![1] - 9)).toBeCloseTo(3, 1);
    if (!freecadAvailable()) return;
    const view = await k.b.call("niulang.item.get", { item: "round" });
    const dir = join(homedir(), ".cache", "niulang", "freecad-oracle");
    mkdirSync(dir, { recursive: true });
    const own = mkdtempSync(join(dir, "fem-"));
    try {
      copyFileSync(join(k.dir, view.bodies[0]!.step), join(own, "part.step"));
      const fc = freecadRun<{ move: number; stress: number; at: [number, number, number]; nodes: number; version: string; stressAway: number }>(FEM(own, r.material.youngs!, r.material.poisson!), 480_000);
      if (process.env.STRENGTH_REPORT) process.stdout.write(`TEXTBOOK | FreeCAD ${fc.version}: ${fc.nodes} points, largest ${fc.stress.toFixed(2)} MPa at ${fc.at.map((x) => x.toFixed(2))}; ours ${last.points} points at ${r.verdict.at!.map((x) => x.toFixed(2))}\n`);
      expect(compare("The same bracket in FreeCAD's FEM: end movement, mm", fc.move, last.move.most)).toBeLessThan(0.01);
      expect(compare("The same: largest stress in the fillet, MPa", fc.stressAway, r.verdict.stress!)).toBeLessThan(0.03);
    } finally {
      rmSync(own, { recursive: true, force: true });
    }
  }, 600_000);
});

/** The bracket through FreeCAD's FEM workbench: its own Gmsh mesh, its own input file for CalculiX, its own reading of the answer. */
const FEM = (dir: string, youngs: number, poisson: number) => `
import json, os, FreeCAD, Part, ObjectsFem
from femmesh.gmshtools import GmshTools
from femtools import ccxtools
doc = FreeCAD.newDocument("fem")
part = doc.addObject("Part::Feature", "Bracket")
part.Shape = Part.read(${JSON.stringify(join(dir, "part.step"))})
def face(x, y, z):
    p = Part.Vertex(x, y, z)
    return "Face%d" % (1 + min(range(len(part.Shape.Faces)), key=lambda i: part.Shape.Faces[i].distToShape(p)[0]))
def edge_along_y():
    for i, e in enumerate(part.Shape.Edges):
        if len(e.Vertexes) == 2:
            d = e.Vertexes[1].Point - e.Vertexes[0].Point
            if abs(d.x) < 1e-6 and abs(d.z) < 1e-6 and abs(d.y) > 1:
                return "Edge%d" % (i + 1)
a = ObjectsFem.makeAnalysis(doc, "Analysis")
solver = ObjectsFem.makeSolverCalculiXCcxTools(doc)
solver.GeometricalNonlinearity = "linear" if isinstance(solver.GeometricalNonlinearity, str) else False
a.addObject(solver)
mat = ObjectsFem.makeMaterialSolid(doc, "Material")
m = mat.Material
m["Name"] = "Given"; m["YoungsModulus"] = "${youngs} MPa"; m["PoissonRatio"] = "${poisson}"
mat.Material = m
a.addObject(mat)
hold = ObjectsFem.makeConstraintFixed(doc, "Hold")
hold.References = [(part, face(0, 30, 10))]
a.addObject(hold)
push = ObjectsFem.makeConstraintForce(doc, "Push")
push.References = [(part, face(60, 3, 10))]
push.Force = "100 N"
push.Direction = (part, [edge_along_y()])
a.addObject(push)
mesh = ObjectsFem.makeMeshGmsh(doc, "Mesh")
if hasattr(mesh, "Shape"): mesh.Shape = part
else: mesh.Part = part
mesh.CharacteristicLengthMax = "1.6 mm"
mesh.ElementOrder = "2nd"
mesh.MeshSizeFromCurvature = 32
a.addObject(mesh)
doc.recompute()
said = GmshTools(mesh).create_mesh()
doc.recompute()
fea = ccxtools.FemToolsCcx(a, solver)
fea.purge_results()
fea.update_objects()
fea.setup_working_dir(${JSON.stringify(dir)})
fea.setup_ccx()
bad = fea.check_prerequisites()
if bad: raise RuntimeError(bad)
fea.write_inp_file()
fea.ccx_run()
fea.load_results()
res = [o for o in a.Group if o.isDerivedFrom("Fem::FemResultObject")][0]
nodes = res.Mesh.FemMesh.Nodes
on = [(s, nodes[n]) for s, n in zip(res.vonMises, res.NodeNumbers)]
top = max(on, key=lambda x: x[0])
fillet = max((s for s, p in on if 5.99 < p.x < 9.01 and 5.99 < p.y < 9.01), default=0)
json.dump({"move": max(res.DisplacementLengths), "stress": top[0], "at": [top[1].x, top[1].y, top[1].z], "stressAway": fillet, "nodes": len(nodes), "version": ".".join(FreeCAD.Version()[0:3])}, open(os.environ["NIULANG_ORACLE_OUT"], "w"))
`;
