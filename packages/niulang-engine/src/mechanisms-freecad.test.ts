/**
 * Couplings (Niulang 0243, batch 43 n1) against FreeCAD's own Assembly joints: the same wheels, screw and rack are
 * jointed there (Gears, Belt, Screw, RackPinion), one part is turned 1 rad by its simulation, and our solver must move
 * the other part alike: how far and which way. FreeCAD's inputs: radii for wheels, the thread's pitch, the pinion's
 * pitch radius. FreeCAD's screw turns in place and moves its nut, so there the nut's travel is compared with minus ours.
 */
import { type AssemblyView, makeDriver, type MateDraftWithId } from "@niulang/core";
import { describe, expect, it } from "vitest";
import { freecadAvailable, freecadRun } from "./freecad-oracle.ts";

const PY = String.raw`import json, os, sys, math
import FreeCAD as App
sys.path.append(os.path.join(App.getHomePath(), "Mod", "Assembly"))
out = {}
def run(kind, d1, d2=0):
    import builtins
    from PySide import QtCore, QtGui, QtWidgets
    builtins.QtCore, builtins.QtGui, builtins.QtWidgets = QtCore, QtGui, QtWidgets
    for n in dir(QtWidgets):
        if n.startswith('Q'): setattr(builtins, n, getattr(QtWidgets, n))
    import JointObject
    from CommandCreateSimulation import Simulation, Motion
    doc = App.newDocument("m_" + kind)
    asm = doc.addObject("Assembly::AssemblyObject", "Assembly")
    jg = asm.newObject("Assembly::JointGroup", "Joints")
    along_x = App.Rotation(App.Vector(0, 1, 0), 90)
    def cyl(name, r, at, rot=App.Rotation()):
        c = asm.newObject("Part::Cylinder", name); c.Radius = r; c.Height = 5; c.Placement = App.Placement(App.Vector(*at), rot); return c
    # the turning part on its fixed pin, the sliding part on its fixed rail (a rack slides along x, a nut along z)
    rot = along_x if kind == "RackPinion" else App.Rotation()
    at = (0, -10, 0) if kind == "RackPinion" else (0, 0, 0)
    wheels = kind in ("Gears", "Belt")
    if wheels: at = (30 if kind == "Gears" else 50, 0, 0)
    pin, turn = cyl("Pin", 2, (0, 0, 0)), cyl("Turn", 10, (0, 0, 0))
    rail, slide = cyl("Rail", 2, at, rot), cyl("Slide", 20 if wheels else 3, at, rot)
    doc.recompute()
    for p in (pin, rail):
        g = jg.newObject("App::FeaturePython", "G"); JointObject.GroundedJoint(g, p)
    def joint(t, x, y, **kw):
        j = jg.newObject("App::FeaturePython", t); JointObject.Joint(j, JointObject.JointTypes.index(t))
        for k, v in kw.items(): setattr(j, k, v)
        j.Reference1 = [x, ["Edge3", "Edge3"]]; j.Reference2 = [y, ["Edge3", "Edge3"]]
        j.Proxy.updateJCSPlacements(j); return j
    drive = joint("Revolute", pin, turn); joint("Revolute" if wheels else "Slider", rail, slide)
    if wheels: joint(kind, turn, slide, Distance=d1, Distance2=d2)
    else: joint(kind, slide, turn, Distance=d1)
    doc.recompute()
    r = {"solve": asm.solve()}
    sg = asm.newObject("Assembly::SimulationGroup", "Sims")
    s = sg.newObject("App::FeaturePython", "Sim"); Simulation(s); s.bTimeEnd = 1.0; s.cTimeStepOutput = 0.1
    m = asm.newObject("App::FeaturePython", "Motion"); Motion(m, "Angular", drive, "initialValue + time"); s.addObject(m)
    asm.generateSimulation(s); asm.updateForFrame(asm.numberOfFrames() - 1)
    def deg(o):
        q = o.Placement.Rotation.Q; return math.degrees(2 * math.atan2(q[2], q[3]))
    r["turn"] = deg(turn); r["other"] = 0 if kind == "RackPinion" else deg(slide); r["at"] = list(slide.Placement.Base)
    out[kind] = r
run("Gears", 10, 20)
run("Belt", 10, 20)
run("Screw", 2)
run("RackPinion", 10)
json.dump(out, open(os.environ["NIULANG_ORACLE_OUT"], "w"))
`;
type Out = Record<"Gears" | "Belt" | "Screw" | "RackPinion", { solve: number; turn: number; other: number; at: number[] }>;

const Z = [0, 0, 1];
const part = (id: string, refs: Record<string, unknown>) => ({ item: { id, title: id, cellKind: "mechanical", children: [] }, dir: id, bodies: [{ body: { id: `${id}-body` }, step: "", refs: Object.entries(refs).map(([r, geometry]) => ({ id: r, kind: "named-ref", is: { ref: r }, name: r, aliases: [], role: "other", geometry, faces: [] })) }] });
const axis = (origin: number[], radius: number) => ({ type: "axis", origin, dir: Z, radius });
const plane = (origin: number[], normal: number[]) => ({ type: "plane", origin, normal });
const view = (parts: [string, Record<string, unknown>, number[]][]) => ({ item: { id: "m", title: "m" }, assembly: {}, interfaces: [], instances: parts.map(([id, refs, translate]) => ({ id, alias: id, transform: { translate, rotate: [0, 0, 0, 1] }, view: part(id, refs) })) }) as unknown as AssemblyView;
const mate = (id: string, type: string, a: string, b?: string, more = {}) => { const e = (s: string) => ({ instance: s.split(":")[0]!, ref: `ref:${s.split(":")[1]}` }); return { id, mate: type, title: id, a: e(a), ...(b ? { b: e(b) } : {}), ...more } as MateDraftWithId; };
const deg = (q: readonly number[]) => (2 * Math.atan2(q[2]!, q[3]!) * 180) / Math.PI;
const wheel = (r: number) => ({ bore: axis([0, 0, 0], r), bottom: plane([0, 0, 0], [0, 0, -1]) });
const pin = (w: string, p: string) => [mate(`${w}-c`, "concentric", `${w}:bore`, `frame:${p}`), mate(`${w}-f`, "coincident", `${w}:bottom`, "frame:top")];

describe.skipIf(!freecadAvailable())("couplings against FreeCAD's Assembly joints", () => {
  it("gears, belt, screw and rack move the other part as far and the same way", () => {
    const fc = freecadRun<Out>(PY);
    for (const [name, r] of Object.entries(fc)) expect([name, r.solve]).toEqual([name, 0]);
    expect(fc.Gears.turn).toBeCloseTo(180 / Math.PI, 6);

    const wheels = (gap: number, type: string) => {
      const v = view([["frame", { top: plane([0, 0, 0], Z), p0: axis([0, 0, 0], 2), p1: axis([gap, 0, 0], 2) }, [0, 0, 0]], ["a", wheel(10), [0, 0, 0]], ["b", wheel(20), [gap, 0, 0]]]);
      const f = makeDriver(v, [mate("g", "ground", "frame:top"), ...pin("a", "p0"), ...pin("b", "p1"), mate("k", type, "a:bore", "b:bore", { ratio: [10, 20] })], { instance: "a" }).at(fc.Gears.turn);
      expect(f.holds).toBe(true);
      return deg(f.transforms.b!.rotate) / deg(f.transforms.a!.rotate);
    };
    expect(wheels(30, "gear")).toBeCloseTo(fc.Gears.other / fc.Gears.turn, 5);
    expect(wheels(50, "belt")).toBeCloseTo(fc.Belt.other / fc.Belt.turn, 5);

    const screw = view([["frame", { hole: axis([0, 0, 0], 3) }, [0, 0, 0]], ["s", { shank: axis([0, 0, 0], 3) }, [0, 0, 0]]]);
    const s = makeDriver(screw, [mate("g", "ground", "frame:hole"), mate("k", "screw", "s:shank", "frame:hole", { lead: 2 })], { instance: "s" }).at(fc.Screw.turn).transforms.s!;
    expect(s.translate[2]! / deg(s.rotate)).toBeCloseTo(-fc.Screw.at[2]! / fc.Screw.turn, 6);

    const rack = view([["frame", { top: plane([0, 0, 0], Z), p0: axis([0, 0, 0], 2), rail: plane([0, -10, 0], [0, 1, 0]) }, [0, 0, 0]], ["a", wheel(10), [0, 0, 0]], ["rack", { teeth: plane([0, 0, 0], [0, 1, 0]), bottom: plane([0, 0, 0], [0, 0, -1]) }, [0, -10, 0]]]);
    const r = makeDriver(rack, [mate("g", "ground", "frame:top"), ...pin("a", "p0"), mate("r1", "coincident", "rack:teeth", "frame:rail", { flip: true }), mate("r2", "coincident", "rack:bottom", "frame:top"), mate("k", "rack", "a:bore", "rack:teeth", { lead: 2 * Math.PI * 10 })], { instance: "a" }).at(fc.RackPinion.turn).transforms;
    expect(r.rack!.translate[0]! / deg(r.a!.rotate)).toBeCloseTo(fc.RackPinion.at[0]! / fc.RackPinion.turn, 5);
  }, 200_000);
});
