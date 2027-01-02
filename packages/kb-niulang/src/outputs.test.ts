/**
 * Parameters, configurations, mass and exports (batch 20 item C, Niulang D0164–D0167) through the session's
 * commands: a mounting plate whose thickness and hole size are equations of `wall`; a configuration switch rebuilds
 * it; its mass checked against FreeCAD 1.1.4 (Shape.Volume, CenterOfMass, MatrixOfInertia of the same STEP); STL and
 * 3MF read back (our reader and FreeCAD's Mesh module); DXF of its top face read back (our reader, and FreeCAD's
 * importDXF when it loads headless).
 *
 * The knowledge base is under ~/.cache/niulang (not /tmp): the FreeCAD Flatpak sees the home folder only.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { meshVolume, type NiulangSessionMethods, outlineArea, read3mf, readFaceDxf, readStl } from "@niulang/core";
import { freecadAvailable, freecadRun, serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { NIULANG_TOOLS } from "./tools.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "claude-opus-5-5", model: "claude-opus-5-5", provider: "anthropic" } as Actor;
const join_ = (url: string, a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);
type P = [number, number];
const XY = { origin: [0, 0, 0] as [number, number, number], normal: [0, 0, 1] as [number, number, number], xDir: [1, 0, 0] as [number, number, number] };
/** A 40 × 30 plate outline with its corner at the origin, and two holes of radius r. */
const plate = (r: number) => ({
  title: "Plate outline",
  plane: XY,
  elements: [
    { id: "a", type: "line" as const, from: [0, 0] as P, to: [40, 0] as P },
    { id: "b", type: "line" as const, from: [40, 0] as P, to: [40, 30] as P },
    { id: "c", type: "line" as const, from: [40, 30] as P, to: [0, 30] as P },
    { id: "d", type: "line" as const, from: [0, 30] as P, to: [0, 0] as P },
    { id: "h1", type: "circle" as const, center: [8, 8] as P, radius: r },
    { id: "h2", type: "circle" as const, center: [32, 22] as P, radius: r },
  ],
});

describe("parameters, configurations, mass and exports", () => {
  let dir: string, url: string, http: Server;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    const base = join(homedir(), ".cache", "niulang", "tests");
    mkdirSync(base, { recursive: true });
    dir = mkdtempSync(join(base, "outputs-"));
    for (const [p, t] of Object.entries(newKbFiles("Outputs test"))) {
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

  it("a plate driven by parameters: equations, a configuration switch rebuilds, errors in words", async () => {
    const b = await join_(url, ben);
    // A pad needs its part first: the part is made by the pad, so the parameters come right after.
    await b.call("niulang.feature.add", { item: "plate", itemTitle: "Plate", feature: { feature: "pad", title: "Plate", sketch: plate(1.6), length: 2 } });
    const p = await b.call("niulang.params.set", { item: "plate", set: { wall: "2 mm", thick: "wall * 1.5", hole_d: "wall + 1.2 mm" }, material: "PLA" });
    expect(p.parameters.map((x) => `${x.name}=${x.text}`)).toEqual(["wall=2 mm", "thick=3 mm", "hole_d=3.2 mm"]);
    expect(p.text).toMatch(/material PLA, 1\.24 g\/cm³/);

    // The pad's length bound to an expression: worked out now (3 mm).
    const e = await b.call("niulang.feature.edit", { feature: "plate-pad-1", set: { length: "thick" } });
    const vol = (t: number, r: number) => (40 * 30 - 2 * Math.PI * r * r) * t;
    expect(e.tree.result?.volume).toBeCloseTo(vol(3, 1.6), 3);
    expect(e.features[0]!.feature).toMatchObject({ length: 3, exprs: { length: "thick" } });
    expect(e.text).toMatch(/3 mm, sketch \S+ \(length = thick \(3\)\)/);

    // Changing wall moves thick and the pad with it.
    const w = await b.call("niulang.params.set", { item: "plate", set: { wall: "3 mm" } });
    expect(w.changedFeatures).toEqual(["plate-pad-1"]);
    expect(w.rebuilt[0]).toMatchObject({ body: "plate-body", status: "ok" });
    expect(w.rebuilt[0]!.volume).toBeCloseTo(vol(4.5, 1.6), 3);
    expect(w.parameters.find((x) => x.name === "thick")!.usedBy).toEqual(["plate-pad-1"]);

    // Configurations: named sets of values, one active at a time; switching rebuilds.
    await b.call("niulang.params.set", { item: "plate", configuration: { name: "thin", values: { wall: "1 mm" } } });
    const thin = await b.call("niulang.params.set", { item: "plate", active: "thin" });
    expect(thin.active).toBe("thin");
    // The configuration is a config of the cell's config view (Qixi Q0021), not in the 3D view.
    expect(readFileSync(join(dir, "projects/plate/plate/views/config/config.jsonl"), "utf8")).toMatch(/"config":"thin","params":\{"wall":"1 mm"\}/);
    expect(readFileSync(join(dir, "projects/plate/plate/views/3d/3d.jsonl"), "utf8")).not.toMatch(/"values":\{"wall"/); // it keeps which is active
    expect(thin.rebuilt[0]!.volume).toBeCloseTo(vol(1.5, 1.6), 3);
    expect(thin.text).toMatch(/wall = 1 mm \(own value 3 mm\)/);
    // While "thin" is active, setting wall sets thin's value, not the part's own.
    const thin2 = await b.call("niulang.params.set", { item: "plate", set: { wall: "1.2 mm" } });
    expect(thin2.table.parameters.find((x) => x.name === "wall")!.expr).toBe("3 mm");
    expect(thin2.table.configurations[0]!.values.wall).toBe("1.2 mm");
    const back = await b.call("niulang.params.set", { item: "plate", active: null });
    expect(back.rebuilt[0]!.volume).toBeCloseTo(vol(4.5, 1.6), 3);

    // Errors in words, and nothing changed.
    await expect(b.call("niulang.params.set", { item: "plate", set: { thick: "wall + 2" } })).rejects.toThrow(/can't add 3 mm and 2: the units don't match/);
    await expect(b.call("niulang.params.set", { item: "plate", remove: ["thick"] })).rejects.toThrow(/Plate \(length = thick: "thick" isn't a parameter of this part\)/);
    await expect(b.call("niulang.params.set", { item: "plate", set: { wall: "thick / 2" } })).rejects.toThrow(/can't depend on itself/);
    await expect(b.call("niulang.feature.edit", { feature: "plate-pad-1", set: { length: "tilt" } })).rejects.toThrow(/"tilt" isn't a parameter/);
    await expect(b.call("niulang.params.set", { item: "plate", set: { m: "2" } })).rejects.toThrow(/is a unit/);

    // A rename carries the features' expressions along.
    const rn = await b.call("niulang.params.set", { item: "plate", rename: { thick: "plate_t" } });
    expect(rn.featureErrors).toEqual({});
    const body = await b.call("niulang.body.get", { item: "plate" });
    expect(body.features[0]!.feature.exprs).toEqual({ length: "plate_t" });
    expect(body.tree.result?.volume).toBeCloseTo(vol(4.5, 1.6), 3);

    // A plain number unbinds.
    const un = await b.call("niulang.feature.edit", { feature: "plate-pad-1", set: { length: 4.5 } });
    expect(un.features[0]!.feature.exprs).toBeUndefined();
    await b.call("niulang.feature.edit", { feature: "plate-pad-1", set: { length: "plate_t" } });
    b.close();
  }, 240_000);

  it("the agent tool reads and changes parameters; a new feature can take an expression", async () => {
    const a = await join_(url, agent);
    const tool = NIULANG_TOOLS.find((t) => t.name === "niulang_params")!;
    const call = ((m: string, p: Record<string, unknown>) => a.call(`niulang.${m}` as never, p as never)) as never;
    expect(await tool.run({ item: "plate" }, call)).toMatch(/plate_t = wall \* 1\.5 → 4\.5 mm; used by Plate/);
    const f = await a.call("niulang.feature.add", { item: "plate", feature: { feature: "fillet", title: "Round corners", edges: [{ between: ["ref-plate-pad-1-side-a", "ref-plate-pad-1-side-b"] }], radius: "wall" as never }, reason: "softer corner" });
    expect(f.features.at(-1)!.feature).toMatchObject({ radius: 3, exprs: { radius: "wall" } });
    expect(f.features.at(-1)!.status.status).toBe("ok");
    await a.call("niulang.feature.delete", { feature: "plate-fillet-1" });
    a.close();
  }, 240_000);

  it("mass properties match FreeCAD's for the same STEP", async () => {
    const b = await join_(url, ben);
    const m = await b.call("niulang.mass.get", { item: "plate" });
    const vol = (40 * 30 - 2 * Math.PI * 1.6 * 1.6) * 4.5;
    expect(m.volume).toBeCloseTo(vol, 3);
    expect(m.mass).toBeCloseTo(vol * 1.24e-3, 4);
    expect(m.text).toMatch(/mass \d+\.?\d* g \(PLA, 1\.24 g\/cm³\)/);
    // Symmetric about the plate's centre (the holes are opposite corners), half the thickness up.
    expect(m.centre![0]).toBeCloseTo(20, 6);
    expect(m.centre![1]).toBeCloseTo(15, 6);
    expect(m.centre![2]).toBeCloseTo(2.25, 6);
    const step = (await b.call("niulang.body.get", { item: "plate" })).step;
    if (freecadAvailable()) {
      const fc = freecadRun<{ volume: number; com: number[]; inertia: number[][] }>(`import os, json, Part
s = Part.read(${JSON.stringify(join(dir, step))}).Solids[0]
M = s.MatrixOfInertia
json.dump({"volume": s.Volume, "com": [s.CenterOfMass.x, s.CenterOfMass.y, s.CenterOfMass.z], "inertia": [[M.A11, M.A12, M.A13], [M.A21, M.A22, M.A23], [M.A31, M.A32, M.A33]]}, open(os.environ["NIULANG_ORACLE_OUT"], "w"))
`);
      expect(m.volume).toBeCloseTo(fc.volume, 6);
      for (let i = 0; i < 3; i++) expect(m.centre![i]).toBeCloseTo(fc.com[i]!, 6);
      // FreeCAD's MatrixOfInertia is per unit density (mm⁵); ours is g·mm² with the density: divide it out.
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) expect(m.inertia![i]![j]! / 1.24e-3).toBeCloseTo(fc.inertia[i]![j]!, 0);
    }
    b.close();
  }, 240_000);

  it("STL and 3MF read back to the plate's volume (our readers and FreeCAD's Mesh)", async () => {
    const b = await join_(url, ben);
    const vol = (40 * 30 - 2 * Math.PI * 1.6 * 1.6) * 4.5;
    const stl = await b.call("niulang.export.mesh", { item: "plate", format: "stl" });
    expect(stl.file).toMatch(/exports\/plate\.stl$/);
    const tris = readStl(new Uint8Array(readFileSync(join(dir, stl.file))));
    expect(tris.length).toBe(stl.triangles);
    // A mesh's volume is a little under the exact one (chords inside the holes are outside the solid).
    expect(meshVolume(tris)).toBeCloseTo(vol, 0);
    const mf = await b.call("niulang.export.mesh", { item: "plate", format: "3mf" });
    const r = read3mf(new Uint8Array(readFileSync(join(dir, mf.file))));
    expect(r).toMatchObject({ objects: 1, items: 1, unit: "millimeter" });
    expect(meshVolume(r.triangles)).toBeCloseTo(vol, 0);
    if (freecadAvailable()) {
      const fc = freecadRun<Record<string, { volume: number; solid: boolean; facets: number }>>(`import os, json, Mesh
out = {}
for k, p in [("stl", ${JSON.stringify(join(dir, stl.file))}), ("3mf", ${JSON.stringify(join(dir, mf.file))})]:
    m = Mesh.Mesh(p)
    out[k] = {"volume": m.Volume, "solid": m.isSolid(), "facets": m.CountFacets}
json.dump(out, open(os.environ["NIULANG_ORACLE_OUT"], "w"))
`);
      expect(fc.stl!.facets).toBe(stl.triangles);
      expect(fc.stl!.volume).toBeCloseTo(vol, 0);
      expect(fc.stl!.solid).toBe(true);
      expect(fc["3mf"]!.volume).toBeCloseTo(vol, 0);
    }
    b.close();
  }, 240_000);

  it("DXF of the plate's top face: its outline and two holes, the face's area", async () => {
    const b = await join_(url, ben);
    const d = await b.call("niulang.export.dxf", { ref: "ref-plate-pad-1-end" });
    expect(d.text).toMatch(/outline 4 edges and 2 holes/);
    const text = readFileSync(join(dir, d.file), "utf8");
    const ents = readFaceDxf(text);
    expect(ents.filter((x) => x.type === "line")).toHaveLength(4);
    expect(ents.filter((x) => x.type === "circle").map((x) => (x as { radius: number }).radius)).toEqual([1.6, 1.6]);
    const wires = [ents.filter((x) => x.type === "line"), ...ents.filter((x) => x.type === "circle").map((c) => [c])];
    expect(outlineArea(wires)).toBeCloseTo(40 * 30 - 2 * Math.PI * 1.6 * 1.6, 3);
    await expect(b.call("niulang.export.dxf", { ref: "ref-plate-pad-1-side-h1" })).rejects.toThrow(/isn't a flat face/);
    if (freecadAvailable()) {
      // FreeCAD's own DXF reader (the C++ importer, Import.readDXF), when it runs headless.
      const fc = freecadRun<{ ok: boolean; edges?: number; circles?: number; error?: string }>(`import os, json
try:
    import FreeCAD, Import
    doc = FreeCAD.newDocument("d")
    Import.readDXF(${JSON.stringify(join(dir, d.file))}, doc.Name)
    doc.recompute()
    es = [e for o in doc.Objects if hasattr(o, "Shape") for e in o.Shape.Edges]
    res = {"ok": True, "edges": len(es), "circles": len([e for e in es if e.Curve.TypeId == "Part::GeomCircle"])}
except Exception as ex:
    res = {"ok": False, "error": str(ex)}
json.dump(res, open(os.environ["NIULANG_ORACLE_OUT"], "w"))
`);
      if (fc.ok) expect(fc).toMatchObject({ edges: 6, circles: 2 });
      else console.warn(`FreeCAD's DXF reader didn't run headless: ${fc.error}`);
    }
    b.close();
  }, 240_000);
});
