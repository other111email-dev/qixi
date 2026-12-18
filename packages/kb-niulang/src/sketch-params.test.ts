/**
 * Sketch dimensions bound to parameters (batch 22 item I, Niulang D0196) through the session's commands: a plate
 * sketch whose width, height and hole are `plate_w`, `plate_h`, `hole_d`, padded `thick`; a boss sketch that takes
 * the plate's right edge as external geometry. One parameter change re-solves the plate sketch, brings the boss
 * sketch along and rebuilds the body; the agent's "make it 5 mm wider" is one niulang_params call. Refusals in
 * words; renames and configurations follow. FreeCAD 1.1.4 headless does the same with a spreadsheet alias bound
 * to `.Constraints.Width` (its ExpressionEngine) and gives the same volumes.
 *
 * The knowledge base is under ~/.cache/niulang (not /tmp): the FreeCAD Flatpak sees the home folder only.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { NiulangSessionMethods } from "@niulang/core";
import { freecadAvailable, freecadRun, serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { NIULANG_TOOLS } from "./tools.ts";

/** A line's ends, or a circle's centre, to 6 decimals (the solver stops within 1e-9 of exact). */
const r6 = (v: number) => +v.toFixed(6) + 0;
const ends = (e: unknown) => { const l = e as { from: number[]; to: number[] }; return [...l.from, ...l.to].map(r6); };
const centre = (e: unknown) => (e as { center: number[] }).center.map(r6);

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "claude-opus-5-5", model: "claude-opus-5-5", provider: "anthropic", onBehalfOf: "Ben" } as Actor;
const join_ = (url: string, a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);

/** The plate: W × H × t with a hole of diameter d at (10, 10); the boss: a 4 mm circle on the plate's right edge, 10 mm up, padded 5 mm. */
const plateVol = (w: number, h: number, d: number, t: number) => (w * h - Math.PI * (d / 2) ** 2) * t;
const BOSS = Math.PI * 2 * 2 * 5 - (Math.PI * 2 * 2 / 2) * 3; // the boss's cylinder, less the half inside the 3 mm plate
const PLATE_OPS = [
  { op: "box", from: [0, 0], to: [40, 30], id: "b" },
  { op: "constrain", constraint: { type: "coincident", refs: ["b-bottom.start", "origin"] } },
  { op: "constrain", constraint: { type: "distanceX", refs: ["b-bottom.start", "b-bottom.end"], value: 40, name: "Width" } },
  { op: "constrain", constraint: { type: "distanceY", refs: ["b-right.start", "b-right.end"], value: 30, name: "Height" } },
  { op: "add", element: { id: "hole", type: "circle", center: [10, 10], radius: 3 } },
  { op: "constrain", constraint: { type: "distanceX", refs: ["origin", "hole.center"], value: 10 } },
  { op: "constrain", constraint: { type: "distanceY", refs: ["origin", "hole.center"], value: 10 } },
  { op: "constrain", constraint: { type: "diameter", refs: ["hole"], value: 6, name: "Hole" } },
];

describe("sketch dimensions bound to parameters (Niulang D0196)", () => {
  let dir: string, url: string, http: Server;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    const base = join(homedir(), ".cache", "niulang", "tests");
    mkdirSync(base, { recursive: true });
    dir = mkdtempSync(join(base, "sketch-params-"));
    for (const [p, t] of Object.entries(newKbFiles("Sketch parameters test"))) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), t);
    }
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  }, 60_000);
  afterAll(() => {
    serverEngine().close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
  });

  it("change a parameter: the sketch, the sketch that follows it, and the pads follow", async () => {
    const b = await join_(url, ben);
    await b.call("niulang.sketch.edit", { sketch: "plate-outline", item: "plate", itemTitle: "Plate", title: "Plate outline", ops: PLATE_OPS as never });
    await b.call("niulang.params.set", { item: "plate", set: { plate_w: "40 mm", plate_h: "30 mm", hole_d: "6 mm", thick: "3 mm" } });
    // Bind the dimensions: a string is an expression of the part's parameters.
    const s = await b.call("niulang.sketch.edit", { sketch: "plate-outline", ops: [
      { op: "set", constraint: "Width", value: "plate_w" },
      { op: "set", constraint: "Height", value: "plate_h" },
      { op: "set", constraint: "Hole", value: "hole_d" },
    ] });
    expect(s.report.status).toBe("fully");
    expect(s.sketch.constraints.find((c) => c.name === "Width")).toMatchObject({ expr: "plate_w", value: 40 });
    await b.call("niulang.feature.add", { item: "plate", feature: { feature: "pad", title: "Plate", sketch: "plate-outline", length: "thick" as never } });

    // A boss sketch on the plate's right edge (external geometry from the plate sketch, D0094).
    const boss = await b.call("niulang.sketch.edit", { sketch: "boss", item: "plate", title: "Boss", ops: [
      { op: "external", source: { kind: "sketch", sketch: "plate-outline", element: "b-right" }, id: "x1" },
      { op: "add", element: { id: "c1", type: "circle", center: [40, 10], radius: 2 } },
      { op: "constrain", constraint: { type: "pointOn", refs: ["c1.center", "x1"] } },
      { op: "constrain", constraint: { type: "distanceY", refs: ["origin", "c1.center"], value: 10 } },
      { op: "constrain", constraint: { type: "diameter", refs: ["c1"], value: 4 } },
    ] });
    expect(boss.report.status).toBe("fully");
    const pad2 = await b.call("niulang.feature.add", { item: "plate", feature: { feature: "pad", title: "Boss", sketch: "boss", length: 5 } });
    expect(pad2.tree.result?.volume).toBeCloseTo(plateVol(40, 30, 6, 3) + BOSS, 2);

    // One change: plate_w 40 → 45. The plate sketch re-solves, the boss sketch follows its edge, the body is rebuilt once.
    const w = await b.call("niulang.params.set", { item: "plate", set: { plate_w: "45 mm" } });
    expect(w.changedSketches).toEqual(["plate-outline"]);
    expect(w.rebuilt).toHaveLength(1);
    expect(w.rebuilt[0]!.volume).toBeCloseTo(plateVol(45, 30, 6, 3) + BOSS, 2);
    expect(w.parameters.find((p) => p.name === "plate_w")!.usedBy).toEqual(["plate-outline"]);
    expect(w.parameters.find((p) => p.name === "thick")!.usedBy).toEqual(["plate-pad-1"]);
    expect(w.text).toMatch(/sketch Plate outline \(plate-outline\): Width = plate_w \(45 mm\), Height = plate_h \(30 mm\), Hole = hole_d \(6 mm\)/);
    expect(w.text).toMatch(/Changed sketch Plate outline; rebuilt plate-body \(ok/);
    const after = await b.call("niulang.sketch.get", { sketch: "boss" });
    expect(centre(after.sketch.elements.find((e) => e.id === "c1"))).toEqual([45, 10]);
    const plate = await b.call("niulang.sketch.get", { sketch: "plate-outline" });
    expect(ends(plate.sketch.elements.find((e) => e.id === "b-right"))).toEqual([45, 0, 45, 30]);

    // A parameter and a feature's expression together: one rebuild.
    const both = await b.call("niulang.params.set", { item: "plate", set: { hole_d: "8 mm", thick: "4 mm" } });
    expect(both.changedSketches).toEqual(["plate-outline"]);
    expect(both.changedFeatures).toEqual(["plate-pad-1"]);
    expect(both.rebuilt).toHaveLength(1);
    expect(both.rebuilt[0]!.volume).toBeCloseTo(plateVol(45, 30, 8, 4) + (Math.PI * 4 * 5 - (Math.PI * 4 / 2) * 4), 2);
    await b.call("niulang.params.set", { item: "plate", set: { hole_d: "6 mm", thick: "3 mm" } });

    // Refused in words, nothing changed: a hole of 0 mm, a removed parameter a sketch uses, a sketch that wouldn't solve.
    await expect(b.call("niulang.params.set", { item: "plate", set: { hole_d: "0 mm" } })).rejects.toThrow(/not changed: Plate outline \(plate-outline\): Hole = hole_d: a diameter must be more than 0 mm/);
    await expect(b.call("niulang.params.set", { item: "plate", remove: ["plate_h"] })).rejects.toThrow(/Height = plate_h: "plate_h" isn't a parameter of this part/);
    await expect(b.call("niulang.params.set", { item: "plate", set: { plate_h: "2 deg" } })).rejects.toThrow(/Height needs a length/);
    const still = await b.call("niulang.params.get", { item: "plate" });
    expect(still.parameters.find((p) => p.name === "hole_d")!.text).toBe("6 mm");

    // A rename carries the sketch's expressions along; a configuration switch resizes it.
    const rn = await b.call("niulang.params.set", { item: "plate", rename: { plate_w: "width" } });
    expect(rn.featureErrors).toEqual({});
    expect((await b.call("niulang.sketch.get", { sketch: "plate-outline" })).sketch.constraints.find((c) => c.name === "Width")!.expr).toBe("width");
    await b.call("niulang.params.set", { item: "plate", configuration: { name: "wide", values: { width: "60 mm" } } });
    const wide = await b.call("niulang.params.set", { item: "plate", active: "wide" });
    expect(wide.rebuilt[0]!.volume).toBeCloseTo(plateVol(60, 30, 6, 3) + BOSS, 2);
    const narrow = await b.call("niulang.params.set", { item: "plate", active: null });
    expect(narrow.rebuilt[0]!.volume).toBeCloseTo(plateVol(45, 30, 6, 3) + BOSS, 2);

    // A plain number unbinds; editing the sketch keeps the others bound and works them out as they are now.
    const un = await b.call("niulang.sketch.edit", { sketch: "plate-outline", ops: [{ op: "set", constraint: "Height", value: 32 }] });
    expect(un.sketch.constraints.find((c) => c.name === "Height")!.expr).toBeUndefined();
    expect(un.sketch.constraints.find((c) => c.name === "Width")).toMatchObject({ expr: "width", value: 45 });
    await b.call("niulang.sketch.edit", { sketch: "plate-outline", ops: [{ op: "set", constraint: "Height", value: "plate_h" }] });
    b.close();
  }, 300_000);

  it("the agent: \"make it 5 mm wider\" is one niulang_params call; it binds a dimension with niulang_sketch_edit", async () => {
    const a = await join_(url, agent);
    const calls: string[] = [];
    const call = ((m: string, p: Record<string, unknown>) => { calls.push(m); return a.call(`niulang.${m}` as never, p as never); }) as never;
    const params = NIULANG_TOOLS.find((t) => t.name === "niulang_params")!;
    const before = await params.run({ item: "plate" }, call);
    expect(before).toMatch(/width = 45 mm; used by sketch Plate outline/);
    calls.length = 0;
    const wider = await params.run({ item: "plate", set: { width: "50 mm" }, reason: "Ben: make it 5 mm wider" }, call);
    expect(calls).toEqual(["params.set"]);
    expect(wider).toMatch(/Changed sketch Plate outline; rebuilt plate-body \(ok, /);
    const v = (await a.call("niulang.body.get", { item: "plate" })).tree.result!.volume!;
    expect(v).toBeCloseTo(plateVol(50, 30, 6, 3) + BOSS, 2);

    // The agent binds the boss's diameter through its sketch tool (worked out against the parameters in its dry run too).
    await params.run({ item: "plate", set: { boss_d: "hole_d - 2 mm" } }, call);
    const edit = NIULANG_TOOLS.find((t) => t.name === "niulang_sketch_edit")!;
    const k = (await a.call("niulang.sketch.get", { sketch: "boss" })).sketch.constraints.find((c) => c.type === "diameter")!.id;
    const out = await edit.run({ sketch: "boss", ops: [{ op: "set", constraint: k, value: "boss_d" }] }, call);
    expect(out).toMatch(new RegExp(`${k}: diameter = boss_d \\(4 mm\\)`));
    const bossNow = (await a.call("niulang.sketch.get", { sketch: "boss" })).sketch;
    expect(bossNow.constraints.find((c) => c.id === k)).toMatchObject({ expr: "boss_d", value: 4 });
    // Review b22: a later plain edit of the bound sketch (no expression in it) goes through the agent's dry run too.
    const more = await edit.run({ sketch: "boss", ops: [{ op: "add", element: { type: "point", at: [50, 50] } }] }, call);
    expect(more).not.toMatch(/isn't a parameter/);
    expect((await a.call("niulang.sketch.get", { sketch: "boss" })).sketch.elements.some((e) => e.type === "point")).toBe(true);
    // ... and a dry run of the stored bound sketch answers.
    const solved = await a.call("niulang.sketch.solve", { sketch: bossNow as never });
    expect(solved.sketch.constraints.find((c) => c.id === k)).toMatchObject({ expr: "boss_d", value: 4 });
    const grown = await a.call("niulang.params.set", { item: "plate", set: { hole_d: "7 mm" } });
    expect(grown.changedSketches?.sort()).toEqual(["boss", "plate-outline"]);
    expect(+(((await a.call("niulang.sketch.get", { sketch: "boss" })).sketch.elements.find((e) => e.id === "c1")) as { radius: number }).radius.toFixed(6)).toBe(2.5);
    a.close();
  }, 300_000);

  it.skipIf(!freecadAvailable())("FreeCAD 1.1.4 binds a constraint to a spreadsheet alias the same way, with the same volumes", () => {
    // The same plate in FreeCAD: Width / Height / Hole bound to aliases through the sketch's ExpressionEngine.
    const fc = freecadRun<{ engine: string[][]; v1: number; v2: number; w2: number }>(`import FreeCAD as App, Part, Sketcher, json, os
V = App.Vector
doc = App.newDocument("p")
ss = doc.addObject("Spreadsheet::Sheet", "Spreadsheet")
for cell, alias, val in [("A1", "plate_w", "40 mm"), ("A2", "plate_h", "30 mm"), ("A3", "hole_d", "6 mm"), ("A4", "thick", "3 mm")]:
    ss.set(cell, val); ss.setAlias(cell, alias)
body = doc.addObject("PartDesign::Body", "Body")
sk = body.newObject("Sketcher::SketchObject", "Sketch")
pts = [V(0,0,0), V(10,0,0), V(10,10,0), V(0,10,0)]
for i in range(4): sk.addGeometry(Part.LineSegment(pts[i], pts[(i+1)%4]), False)
for i in range(4): sk.addConstraint(Sketcher.Constraint('Coincident', i, 2, (i+1)%4, 1))
for g in (0, 2): sk.addConstraint(Sketcher.Constraint('Horizontal', g))
for g in (1, 3): sk.addConstraint(Sketcher.Constraint('Vertical', g))
sk.addConstraint(Sketcher.Constraint('Coincident', 0, 1, -1, 1))
sk.renameConstraint(sk.addConstraint(Sketcher.Constraint('DistanceX', 0, 1, 0, 2, 10)), 'Width')
sk.renameConstraint(sk.addConstraint(Sketcher.Constraint('DistanceY', 1, 1, 1, 2, 10)), 'Height')
c = sk.addGeometry(Part.Circle(V(10,10,0), V(0,0,1), 3), False)
sk.addConstraint(Sketcher.Constraint('DistanceX', -1, 1, c, 3, 10))
sk.addConstraint(Sketcher.Constraint('DistanceY', -1, 1, c, 3, 10))
sk.renameConstraint(sk.addConstraint(Sketcher.Constraint('Diameter', c, 6)), 'Hole')
for name, alias in [("Width", "plate_w"), ("Height", "plate_h"), ("Hole", "hole_d")]:
    sk.setExpression('.Constraints.' + name, 'Spreadsheet.' + alias)
pad = body.newObject("PartDesign::Pad", "Pad"); pad.Profile = sk
pad.setExpression('Length', 'Spreadsheet.thick')
doc.recompute()
v1 = pad.Shape.Volume
ss.set("A1", "45 mm"); doc.recompute()
json.dump({"engine": [list(x) for x in sk.ExpressionEngine], "v1": v1, "v2": pad.Shape.Volume, "w2": sk.getDatum('Width').Value}, open(os.environ["NIULANG_ORACLE_OUT"], "w"))
`);
    expect(fc.engine).toContainEqual([".Constraints.Width", "Spreadsheet.plate_w"]);
    expect(fc.w2).toBeCloseTo(45, 9);
    // Niulang's plate alone (no boss) at 40 and 45 mm: the first test's numbers less the boss.
    expect(fc.v1).toBeCloseTo(plateVol(40, 30, 6, 3), 6);
    expect(fc.v2).toBeCloseTo(plateVol(45, 30, 6, 3), 6);
  }, 240_000);
});
