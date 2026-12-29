/**
 * A part you got as STL, OBJ or 3MF, as a body to design against (Niulang 0242), through the session's commands: the
 * import and what it refuses, its flat areas and round hole named, measured, sketched on and mated; clash, mass, export;
 * what needs an exact shape refused in words; and the two caches' bounds.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatClash, meshOverlap, meshVolume, MeshBvh, type NiulangSessionMethods, readStl, rectangleSketch, type Transform } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { box, cylinder, moved, noisy, obj, plateWithHole, stlBinary, type Tri } from "@qixi/step/testing/meshes";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bvhToKeep } from "./clash.ts";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { keepRead, type ReadStep } from "./step.ts";
import { NIULANG_TOOLS } from "./tools.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "claude-opus-5-6", model: "claude-opus-5-6", provider: "anthropic" } as Actor;
type S = Methods & NiulangSessionMethods;
const join_ = (url: string, a: Actor) => connectSession<S>(url, a, WebSocket as never);
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
/** 40 × 40 × 6 with a hole Ø8 through its middle, in 48 steps. */
const PLATE = plateWithHole(40, 6, 4, 48);
/** Its volume: the hole is a 48-sided prism. */
const PLATE_MM3 = 6 * (1600 - 24 * 16 * Math.sin((2 * Math.PI) / 48));
const { id: _id, ...square } = rectangleSketch({ id: "x", width: 10, height: 10 });

describe("a mesh as a body, through the session", () => {
  let dir: string, url: string, http: Server;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-mesh-"));
    for (const [p, t] of Object.entries(newKbFiles("Mesh test"))) {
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
  const files = () => readdirSync(dir, { recursive: true }).map(String).filter((f) => /\.(stl|obj|3mf)/.test(f));

  it("an STL without its unit, a broken one and a crafted 3MF are refused in words, and nothing is written", async () => {
    const b = await join_(url, ben);
    const add = (file: string, data: Uint8Array, unit?: "mm" | "inch") => b.call("niulang.step.import", { file, another: true, data: b64(data), ...(unit ? { unit } : {}) });
    await expect(add("Got plate.stl", stlBinary(PLATE))).rejects.toThrow(/doesn't say its unit\. In mm the part is 40 × 40 × 6 mm; in inches it is 1016 × 1016 × 152\.4 mm/);
    await expect(add("cut.stl", stlBinary(PLATE).slice(0, 500), "mm")).rejects.toThrow(/cut\.stl can't be imported.*cut short/);
    await expect(add("bad.stl", stlBinary([[[NaN, 0, 0], [1, 0, 0], [0, 1, 0]]]), "mm")).rejects.toThrow(/isn't a number/);
    await expect(add("x.3mf", new TextEncoder().encode("PK no zip at all, but long enough to look"))).rejects.toThrow(/isn't a 3MF/);
    await expect(add("got.obj", obj(PLATE), "furlong" as never)).rejects.toThrow(/mm or inch/);
    expect(files()).toEqual([]);
    expect(await b.call("niulang.items.list", {})).toEqual([]);
    b.close();
  }, 60_000);

  it("imported: kept as it came, its size and what was found said; in inches it is 25.4 times as large", async () => {
    const b = await join_(url, ben);
    const bytes = stlBinary(PLATE);
    const r = await b.call("niulang.step.import", { file: "Got plate.stl", data: b64(bytes), unit: "mm" });
    expect(r).toMatchObject({ item: "got-plate", body: "body-got-plate", mesh: { size: [40, 40, 6], flat: 6, round: 1, closed: true } });
    expect(readFileSync(join(dir, r.step)).equals(Buffer.from(bytes))).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, `${r.step}.json`), "utf8"))).toMatchObject({ schemaVersion: 2, mesh: { format: "stl", unit: "mm" } });
    const small = await b.call("niulang.step.import", { file: "Inch.obj", data: b64(obj(moved(PLATE, (p) => p.map((x) => x / 25.4) as never))), unit: "inch" });
    expect(small.mesh!.size.map((x) => +x.toFixed(3))).toEqual([40, 40, 6]);
    const f = await b.call("niulang.body.faces", { body: small.body });
    expect(f.faces.find((x) => x.surface === "cylinder")!.radius).toBeCloseTo(4, 4);
    b.close();
  }, 60_000);

  const named = async (b: Awaited<ReturnType<typeof join_>>) => {
    const f = await b.call("niulang.body.faces", { body: "body-got-plate" });
    return { top: f.faces.find((x) => x.dir && x.surface === "plane" && x.dir[2] > 0.99)!, bottom: f.faces.find((x) => x.surface === "plane" && x.dir![2] < -0.99)!, hole: f.faces.find((x) => x.surface === "cylinder")! };
  };

  it("its top and its hole are named, with the fit, and measured", async () => {
    const b = await join_(url, ben);
    const { top, bottom, hole } = await named(b);
    expect(hole.radius).toBeCloseTo(4, 4);
    expect(hole.fit!.max).toBeLessThan(0.001);
    const t = await b.call("niulang.ref.name", { body: "body-got-plate", name: "Got top", faces: [top.face] });
    expect(t).toMatchObject({ geometry: { type: "plane" }, faces: [{ fit: { triangles: top.fit!.triangles } }] });
    await b.call("niulang.ref.name", { body: "body-got-plate", name: "Got bottom", faces: [bottom.face] });
    const h = await b.call("niulang.ref.name", { body: "body-got-plate", name: "Got hole", faces: [hole.face] });
    expect(h.geometry).toMatchObject({ type: "axis" });
    const m = await b.call("niulang.measure", { item: "got-plate", a: { ref: "Got top" }, b: { ref: "Got bottom" } });
    expect(m.text).toMatch(/\b6(\.0+)? mm/);
    // The hole's edge on the top, between two fitted faces: a circle of Ø8.
    const d = await b.call("niulang.measure", { item: "got-plate", a: { ref: "Got hole" } });
    expect(d.text).toMatch(/Ø ?8\b|8(\.0+)? mm/);
    b.close();
  }, 60_000);

  it("a pad sketched on its top, asked for as a new body, stands on it; the mesh isn't changed", async () => {
    const b = await join_(url, ben);
    const before = readFileSync(join(dir, (await b.call("niulang.item.get", { item: "got-plate" })).bodies[0]!.step));
    const top = (await b.call("niulang.item.get", { item: "got-plate" })).bodies[0]!.refs.find((x) => x.name === "Got top")!.id;
    // Its plane is the fitted one, its origin the face's middle: over the hole, so the pad covers it.
    const sk = await b.call("niulang.sketch.edit", { sketch: "boss", item: "got-plate", title: "Boss outline", support: { kind: "face", ref: top }, ops: [{ op: "add", element: { id: "c", type: "circle", center: [0, 0], radius: 6 } }] } as never);
    expect(sk.sketch.plane.origin[2]).toBeCloseTo(6, 5);
    expect(sk.sketch.plane.normal[2]).toBeCloseTo(1, 6);
    const r = await b.call("niulang.feature.add", { item: "got-plate", newBody: true, feature: { feature: "pad", title: "Boss", sketch: "boss", length: 5 } });
    expect(r.tree.body).not.toBe("body-got-plate");
    expect(r.tree.result?.status).toBe("ok");
    const f = await b.call("niulang.body.faces", { body: r.tree.body });
    const zs = f.faces.filter((x) => x.surface === "plane" && Math.abs(x.dir![2]) > 0.99).map((x) => x.at[2]).sort((p, q) => p - q);
    expect(zs[0]).toBeCloseTo(6, 4);
    expect(zs[1]).toBeCloseTo(11, 4);
    const it = await b.call("niulang.item.get", { item: "got-plate" });
    expect(it.bodies).toHaveLength(2);
    expect(readFileSync(join(dir, it.bodies.find((x) => x.body.id === "body-got-plate")!.step)).equals(before)).toBe(true);
    b.close();
  }, 120_000);

  it("a pin mated into its hole and onto its bottom; the clash check finds one that is too thick, and says it has no volume", async () => {
    const b = await join_(url, ben);
    const circle = (r: number) => ({ title: "Round", plane: { origin: [0, 0, 0] as [number, number, number], normal: [0, 0, 1] as [number, number, number], xDir: [1, 0, 0] as [number, number, number] }, elements: [{ id: "c", type: "circle" as const, center: [0, 0] as [number, number], radius: r }] });
    // A plate of its own: Got plate has the boss over its hole by now.
    await b.call("niulang.step.import", { file: "Base.stl", another: true, data: b64(stlBinary(PLATE)), unit: "mm" });
    const f = await b.call("niulang.body.faces", { body: "body-base" });
    await b.call("niulang.ref.name", { body: "body-base", name: "Base hole", faces: [f.faces.find((x) => x.surface === "cylinder")!.face] });
    await b.call("niulang.ref.name", { body: "body-base", name: "Base top", faces: [f.faces.find((x) => x.surface === "plane" && x.dir![2] > 0.99)!.face] });
    const check = async (id: string, r: number) => {
      const pin = await b.call("niulang.pad", { item: id, itemTitle: id, sketch: circle(r), length: 6 });
      await b.call("niulang.assembly.create", { title: `With ${id}`, parts: [{ item: "base" }, { item: id }] });
      const refs = pin.refs ?? [];
      const side = refs.find((x: { name: string }) => /side/.test(x.name))!, end = refs.find((x: { name: string }) => /end face/.test(x.name))!;
      await b.call("niulang.mate.add", { assembly: `with-${id}`, mate: { mate: "concentric", title: "In", flip: side.geometry.type === "axis" && side.geometry.dir[2] < 0, a: { instance: id, ref: side.id }, b: { instance: "base", ref: "Base hole" } } });
      const m = await b.call("niulang.mate.add", { assembly: `with-${id}`, mate: { mate: "coincident", title: "Level", flip: true, a: { instance: id, ref: end.id }, b: { instance: "base", ref: "Base top" } } });
      // In the hole and level with the top; a round pin can still turn in it.
      expect(m.solve.text).toMatch(/can still turn about .* \(1 free movement\)/);
      const at = (await b.call("niulang.assembly.get", { item: `with-${id}` })).instances.find((i) => i.id === id)!.transform.translate;
      expect(Math.hypot(at[0], at[1])).toBeLessThan(0.001);
      expect(at[2]).toBeCloseTo(0, 3); // filling the hole, not standing on the plate
      return b.call("niulang.clash.check", { assembly: `with-${id}` });
    };
    const loose = await check("pin", 3.5);
    expect(loose.clashes).toEqual([]);
    const tight = await check("fat", 4.5);
    expect(tight.clashes).toHaveLength(1);
    expect(tight.clashes[0]).toMatchObject({ byTriangles: true });
    expect(tight.text).toMatch(/no volume is worked out/);
    b.close();
  }, 180_000);

  it("mass from its triangles; out as STL as it came; what needs an exact shape is refused in words", async () => {
    const b = await join_(url, ben);
    const m = await b.call("niulang.mass.get", { item: "base", density: 1 });
    expect(m.volume).toBeCloseTo(PLATE_MM3, 1);
    expect(m.centre!.map((x) => +x.toFixed(3) + 0)).toEqual([0, 0, 3]);
    const out = await b.call("niulang.export.mesh", { item: "base", format: "stl" });
    const back = readStl(new Uint8Array(readFileSync(join(dir, out.file))));
    expect(meshVolume(back)).toBeCloseTo(PLATE_MM3, 1);
    await expect(b.call("niulang.export.mesh", { item: "base", format: "step" })).rejects.toThrow(/Base is a mesh \(STL\).*needs an exact shape/);
    await expect(b.call("niulang.drawing.create", { item: "base" } as never)).rejects.toThrow(/a drawing needs an exact shape/);
    await expect(b.call("niulang.direct", { item: "base", op: "push-pull", faces: ["Base top"], distance: 1 } as never)).rejects.toThrow(/needs an exact shape/);
    // Pads, pockets, holes and add / cut work on a mesh since Niulang 0247 (mesh-edit.test.ts); a shell still needs an exact shape.
    await expect(b.call("niulang.feature.add", { item: "base", body: "body-base", feature: { feature: "shell", title: "Hollow", remove: ["Base top"], thickness: 1 } as never })).rejects.toThrow(/needs an exact shape/);
    b.close();
  }, 120_000);

  it("the agent's tools: import by path, the faces with their fit, a rough one said to be a guess", async () => {
    const a = await join_(url, agent);
    const call = ((x: string, p: unknown) => a.call(`niulang.${x}` as never, p as never)) as Parameters<(typeof NIULANG_TOOLS)[number]["run"]>[1];
    const tool = (n: string) => NIULANG_TOOLS.find((t) => t.name === n)!;
    writeFileSync(join(dir, "scan.stl"), stlBinary(noisy(box([0, 0, 0], [40, 30, 20], 30), 0.02)));
    expect(await tool("niulang_import_step").run({ path: "scan.stl", unit: "mm" }, call)).toMatch(/Imported scan as part scan .*Found 6 flat areas/);
    const said = await tool("niulang_faces").run({ body: "body-scan", limit: 6 }, call);
    expect(said).toMatch(/6 faces|the 6 largest/);
    expect(said).toMatch(/flat, facing .*a guess on a rough surface, check it: \d+ triangles, off by 0\.\d+ mm at most/);
    expect(await tool("niulang_faces").run({ body: "body-base" }, call)).toMatch(/round \(a hole\), Ø8(\.\d+)?, .*fitted to \d+ triangles, to under 0\.001 mm, named Base hole/);
    a.close();
  }, 60_000);
});

describe("a mesh against another body", () => {
  const bvh = (t: Tri[], open = false) => new MeshBvh({ position: t.flat(2), index: t.flatMap((_, i) => [3 * i, 3 * i + 1, 3 * i + 2]) }, open);
  const at = (x: number, y = 0, z = 0): Transform => ({ translate: [x, y, z], rotate: [0, 0, 0, 1] });
  const cube = bvh(box([0, 0, 0], [10, 10, 10]));
  it("crossing, apart by a known gap, one inside the other, and an open mesh that can't hold anything", () => {
    expect(meshOverlap(cube, at(0), cube, at(9)).meets).toBe(true);
    const gap = meshOverlap(cube, at(0), cube, at(10.5), { near: 1 });
    expect(gap.meets).toBe(false);
    expect(gap.distance).toBeCloseTo(0.5, 9);
    // A corner to a corner: √3 × 0.1.
    expect(meshOverlap(cube, at(0), cube, at(10.1, 10.1, 10.1), { near: 1 }).distance).toBeCloseTo(Math.sqrt(3) * 0.1, 9);
    const small = bvh(cylinder(1, 2, 24));
    expect(meshOverlap(cube, at(0), small, at(5, 5, 4)).meets).toBe(true);
    expect(meshOverlap(bvh(box([0, 0, 0], [10, 10, 10]).slice(1), true), at(0), small, at(5, 5, 4)).meets).toBe(false);
  });
});

describe("a mesh made to be slow", () => {
  it("many triangles in one place: refused in words, not tested one against each other for minutes", () => {
    const n = 6000, I: Transform = { translate: [0, 0, 0], rotate: [0, 0, 0, 1] };
    const slivers = (o: number) => {
      const p = Array.from({ length: n }, (_, i) => { const h = o + (0.3 * i) / n; return [0, 0, h, 100, 0, 100 + h, 0, 100, h]; }).flat();
      return new MeshBvh({ position: p, index: Array.from({ length: 3 * n }, (_, i) => i) }, true, true);
    };
    expect(() => meshOverlap(slivers(0), I, slivers(0.5), I, { near: 1 })).toThrow(/lie close together there to check. Reduce the mesh/);
  }, 60_000);
});

it("a press fit with a mesh: too thin an overlap for triangles is said to read as touching", () => {
  const p = { a: "a", b: "b", aAlias: "Pin", bAlias: "Plate", bodies: ["x", "y"] as [string, string], status: "touching" as const, volume: 0, distance: 0 };
  const r = { assembly: "x", tolerance: 0.01, clashes: [], clear: 0, skipped: [], ms: 1 };
  expect(formatClash({ ...r, touching: [{ ...p, byTriangles: true }] })).toMatch(/an overlap or a gap of up to about 0\.04 mm also reads as touching/);
  expect(formatClash({ ...r, touching: [p] })).not.toMatch(/also reads/);
});

describe("the caches stay within their bounds", () => {
  const read = (n: number): ReadStep => ({ hash: String(n), meshes: [{ attributes: { position: { array: new Float32Array(n) } }, index: { array: new Uint32Array(0) } }], faces: [] });
  it("readings: by how many and by their bytes, the oldest out, the newest always kept", () => {
    const c = new Map<string, ReadStep>();
    for (let i = 0; i < 5; i++) keepRead(c, `f${i}`, read(10), 3, 1e9);
    expect([...c.keys()]).toEqual(["f2", "f3", "f4"]);
    keepRead(c, "big", read(100), 3, 420); // 400 bytes
    expect([...c.keys()]).toEqual(["big"]);
    keepRead(c, "bigger", read(1000), 3, 420);
    expect([...c.keys()]).toEqual(["bigger"]);
  });
  it("clash meshes: by their triangles together", () => {
    const c = new Map([["a", { bvh: { triangles: 6 } }], ["b", { bvh: { triangles: 3 } }], ["c", { bvh: { triangles: 3 } }]]);
    bvhToKeep(c, 7);
    expect([...c.keys()]).toEqual(["b", "c"]);
    bvhToKeep(c, 1);
    expect([...c.keys()]).toEqual(["c"]);
  });
});
