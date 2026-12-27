/**
 * Make exact through the session (Niulang 0248), as a person and an agent do it: the exact body beside its mesh, what its
 * history says, the exact tools on it (fillet, pocket, push/pull, a mate, STEP export), and refusals that keep nothing.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FEATURE_SCHEMA_VERSION, type BuildStep, type NiulangSessionMethods, parseSketch, rectangleSketch, type Vec3 } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { box, moved, stlBinary, type Tri, turnedShape } from "@qixi/step/testing/meshes";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "a1", model: "test-model", provider: "test" } as never;
type Session = Awaited<ReturnType<typeof connectSession<Methods & NiulangSessionMethods>>>;
/** 60 × 40 × 10 with a 7.98 mm hole at 12, 12. */
const PLATE: BuildStep[] = [
  { id: "p", op: "pad", sketch: rectangleSketch({ id: "s", width: 60, height: 40 }), length: 10 },
  { id: "h", op: "pocket", sketch: parseSketch({ id: "h", title: "h", plane: { origin: [0, 0, 10], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [{ id: "a", type: "circle", center: [12, 12], radius: 3.99 }] }), length: 0, type: "through-all" },
];
const PLATE_VOLUME = 60 * 40 * 10 - Math.PI * 3.99 ** 2 * 10;

describe("make exact", () => {
  let dir: string, http: Server, s: Session, ai: Session, plate: Tri[];
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-exact-"));
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    const url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
    s = await connectSession<Methods & NiulangSessionMethods>(url, ben, WebSocket as never);
    ai = await connectSession<Methods & NiulangSessionMethods>(url, agent, WebSocket as never);
    const e = serverEngine(), r = await e.call("build", { steps: PLATE });
    const m = await e.call("tessellate", { shape: r.shape!, linearDeflection: 0.02, angularDeflection: 0.2 });
    const p = (i: number): Vec3 => [m.position[3 * i]!, m.position[3 * i + 1]!, m.position[3 * i + 2]!];
    plate = Array.from({ length: m.index.length / 3 }, (_, i): Tri => [p(m.index[3 * i]!), p(m.index[3 * i + 1]!), p(m.index[3 * i + 2]!)]);
  }, 90_000);
  afterAll(() => {
    ai?.close();
    s?.close();
    serverEngine().close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
  });
  const bring = (name: string, tris: Tri[]) => s.call("niulang.step.import", { file: `${name}.stl`, another: true, data: Buffer.from(stlBinary(tris)).toString("base64"), unit: "mm" });
  const files = () => (readdirSync(dir, { recursive: true }) as string[]).filter((f) => !/journal|_kb|\.git|\.stl\.mesh$/.test(f)).sort(); // the drawing's own copy (.mesh) comes when the server gets to it
  const vol = (a: { tree: { result?: { volume?: number | undefined; status?: string; steps?: unknown } | undefined } }) => { expect(a.tree.result?.status, JSON.stringify(a.tree.result?.steps)).toBe("ok"); return a.tree.result!.volume!; };
  const faceAt = async (body: string, at: Vec3) => {
    const { faces } = await s.call("niulang.body.faces", { body });
    return faces.map((x) => ({ x, d: Math.hypot(...x.at.map((v, k) => v - at[k]!)) })).sort((a, b) => a.d - b.d)[0]!.x;
  };

  it("an exact body beside the mesh, and the exact tools on it", async () => {
    const m = await bring("Plate", plate), was = files(), bytes = readFileSync(join(dir, m.step));
    const t = await s.call("niulang.body.exact", { body: m.body, try: true });
    expect(t).toMatchObject({ ok: true, faces: { flat: 6, round: 1, cone: 0, ball: 0 } });
    expect(t.mesh!.index.length).toBeGreaterThan(0);
    expect(t.text).toMatch(/^6 flat, 1 round faces\. At most .* mm from the mesh/);
    expect(files()).toEqual(was); // trying keeps nothing

    const r = await s.call("niulang.body.exact", { body: m.body });
    const id = r.made!.body.id;
    expect(id).not.toBe(m.body);
    expect(r.made!.tree.bodyKind).toBe("brep");
    expect(vol(r.made!)).toBeCloseTo(PLATE_VOLUME, 1);
    const f = r.made!.features[0]!.feature;
    expect(f.feature === "imported" && f.madeFrom).toMatchObject({ body: m.body, file: m.step, max: r.max, usual: r.usual, within: r.within });
    expect(readFileSync(join(dir, m.step)).equals(bytes)).toBe(true); // the mesh stays as it came
    const hole = (await s.call("niulang.body.faces", { body: id })).faces.find((q) => q.surface === "cylinder")!;
    expect(hole.radius).toBeCloseTo(3.99, 4); // as measured, not 4

    // Undone, it is gone and the mesh is not; made again.
    await s.call("niulang.undo", {} as never);
    expect((await s.call("niulang.item.get", { item: m.item }) as unknown as { bodies: { body: { id: string } }[] }).bodies.map((b) => b.body.id)).toEqual([m.body]);
    const again = await s.call("niulang.body.exact", { body: m.body, title: "Plate for editing" });
    const x = again.made!.body.id;
    expect(again.made!.body.title).toBe("Plate for editing");

    // A pocket on its top.
    let v = vol(again.made!);
    const top = await s.call("niulang.ref.name", { body: x, name: "Top", faces: [(await faceAt(x, [31, 20.5, 10])).face] });
    const { id: _i, ...rect } = rectangleSketch({ id: "x", width: 10, height: 6, at: [40, 20], plane: { origin: [0, 0, 10], normal: [0, 0, 1], xDir: [1, 0, 0] } });
    const pocket = await s.call("niulang.feature.add", { item: m.item, body: x, feature: { feature: "pocket", sketch: { ...rect, support: { kind: "face", ref: top.id } }, length: 2 } as never });
    expect(vol(pocket)).toBeCloseTo(v - 120, 3);
    v = vol(pocket);
    // A fillet on an upright corner, its two sides named only now.
    const named = async (name: string, at: Vec3) => s.call("niulang.ref.name", { body: x, name, faces: [(await faceAt(x, at)).face] });
    const left = await named("Left", [0, 20, 5]), front = await named("Front", [30, 0, 5]);
    const filleted = await s.call("niulang.feature.add", { item: m.item, body: x, feature: { feature: "fillet", radius: 2, edges: [{ between: [left.id, front.id] }] } as never });
    expect(vol(filleted)).toBeCloseTo(v - (4 - Math.PI) * 10, 2);
    v = vol(filleted);
    // Push/pull its side out by 1.
    const side = await faceAt(x, [60, 20, 5]);
    const pulled = await s.call("niulang.direct", { op: "push-pull", body: x, pick: [side.face], distance: 1 } as never);
    expect(vol(pulled)).toBeCloseTo(v + 400, 2);
    // Out as STEP.
    const out = await s.call("niulang.export.mesh", { item: m.item, format: "step" });
    expect(readFileSync(join(dir, out.file), "utf8")).toMatch(/CYLINDRICAL_SURFACE/);
    // The mesh and the exact body are one part: one mass, and a drawing of the exact one.
    expect((await s.call("niulang.mass.get", { item: m.item })).volume).toBeCloseTo(v + 400, 1);
    expect((await s.call("niulang.drawing.create", { item: m.item })).text).toMatch(/draw/i);
    // A mate to its hole.
    const bore = await named("Bore", [12, 12, 5]);
    await s.call("niulang.pad", { item: "pin", itemTitle: "Pin", sketch: { title: "Pin", plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [{ id: "c", type: "circle", center: [0, 0], radius: 3.9 }] }, length: 20 } as never);
    const pin = (await s.call("niulang.body.get", { item: "pin" })).body.id;
    const shank = (await s.call("niulang.body.faces", { body: pin })).faces.find((q) => q.surface === "cylinder")!;
    const shankRef = await s.call("niulang.ref.name", { body: pin, name: "Shank", faces: [shank.face] });
    const asm = await s.call("niulang.assembly.create", { title: "Pinned", parts: [{ item: m.item }, { item: "pin" }] });
    const [base, pinned] = asm.placed.map((q) => q.instance) as [string, string];
    await s.call("niulang.mate.add", { assembly: asm.item.id, mate: { mate: "concentric", title: "In the hole", a: { instance: pinned, ref: shankRef.id }, b: { instance: base, ref: bore.id } } } as never);
    const pose = (await s.call("niulang.assembly.get", { item: asm.item.id })).instances.find((q) => q.id === pinned)!.transform;
    expect(pose.translate[0]).toBeCloseTo(12, 4);
    expect(pose.translate[1]).toBeCloseTo(12, 4);
  }, 120_000);

  it("an agent's is a proposal; the person keeps or drops it", async () => {
    const before = process.env.ZHINU_AGENT_EDITS;
    process.env.ZHINU_AGENT_EDITS = "propose";
    const m = await bring("Agent plate", plate);
    const r = await ai.call("niulang.body.exact", { body: m.body, reason: "to fillet it" });
    const f = r.made!.features[0]!.feature;
    expect(f.proposal).toMatchObject({ action: "add" });
    if (before === undefined) delete process.env.ZHINU_AGENT_EDITS; else process.env.ZHINU_AGENT_EDITS = before;
    const a = await s.call("niulang.feature.decide", { feature: f.id, keep: true });
    expect(a.features[0]!.feature.proposal).toBeUndefined();
  }, 60_000);

  it("refused in words, keeping nothing: a sculpted shape, an open mesh, two solids, an exact body, too small a distance", async () => {
    const b = box([0, 0, 0], [10, 10, 10]);
    const egg = turnedShape(Array.from({ length: 25 }, (_, i) => [i === 0 || i === 24 ? 0 : 10 * Math.sin((i * Math.PI) / 24), -15 * Math.cos((i * Math.PI) / 24)] as [number, number]), 48);
    for (const [name, tris, why] of [["Egg", egg, /area/], ["Open", b.slice(1), /isn't closed/], ["Two", [...b, ...moved(b, ([x, y, z]) => [x + 20, y, z])], /more than one/]] as [string, Tri[], RegExp][]) {
      const m = await bring(name, tris), was = files();
      const t = await s.call("niulang.body.exact", { body: m.body, try: true });
      expect(t.ok).toBe(false);
      expect(t.text).toMatch(why);
      expect(t.text).toMatch(/Nothing was made/);
      if (name === "Egg") {
        const n = (await s.call("niulang.body.faces", { body: m.body })).faces.map((x) => x.face);
        expect(t.areas!.faces.length).toBeGreaterThan(0);
        for (const x of t.areas!.faces) expect(n).toContain(x);
      }
      await expect(s.call("niulang.body.exact", { body: m.body })).rejects.toThrow(why);
      expect(files()).toEqual(was);
    }
    const m = await bring("Plate again", plate);
    expect(await s.call("niulang.body.exact", { body: m.body, within: 1e-6, try: true })).toMatchObject({ ok: false, text: expect.stringMatching(/allowed is/) });
    const r = await s.call("niulang.body.exact", { body: m.body });
    await expect(s.call("niulang.body.exact", { body: r.made!.body.id })).rejects.toThrow(/exact already/);
    expect(existsSync(join(dir, r.made!.step))).toBe(true);
  }, 90_000);

  it("the mesh or the exact body is counted, never both or neither, and it is said which (rm2)", async () => {
    const cut = [...plate], m = await bring("Counted", cut), mesh = (await s.call("niulang.mass.get", { item: m.item })).volume!;
    const mass = () => s.call("niulang.mass.get", { item: m.item });
    const before = process.env.ZHINU_AGENT_EDITS;
    process.env.ZHINU_AGENT_EDITS = "propose";
    const r = await ai.call("niulang.body.exact", { body: m.body });
    if (before === undefined) delete process.env.ZHINU_AGENT_EDITS; else process.env.ZHINU_AGENT_EDITS = before;
    const f = r.made!.features[0]!.feature.id, x = r.made!.body.id;
    // A proposal changes nothing that is measured or sent out.
    let a = await mass();
    expect(a.volume).toBeCloseTo(mesh, 6);
    expect(a.left).toEqual([expect.stringMatching(/left out \(it is a proposal nobody has kept yet\); the mesh .* is taken/)]);
    await s.call("niulang.feature.decide", { feature: f, keep: true });
    a = await mass();
    expect(a.volume).toBeCloseTo(PLATE_VOLUME, 1);
    expect(a.text).toMatch(/The mesh .*Counted.* is left out: .* was made from it\./);
    for (const format of ["stl", "step"] as const) expect((await s.call("niulang.export.mesh", { item: m.item, format })).text).toMatch(/is left out: .* was made from it/);
    expect((await s.call("niulang.drawing.create", { item: m.item })).text).toMatch(/is left out: .* was made from it/);
    const asm = await s.call("niulang.assembly.create", { title: "Counted twice", parts: [{ item: m.item }, { item: m.item }] });
    expect((await s.call("niulang.clash.check", { assembly: asm.item.id })).text).toMatch(/is left out: .* was made from it/);
    // Suppressed, it can't stand for the mesh.
    await s.call("niulang.feature.suppress", { feature: f, suppressed: true });
    a = await mass();
    expect(a.volume).toBeCloseTo(mesh, 6);
    expect(a.text).toMatch(/left out \(its import is suppressed\); the mesh/);
    await s.call("niulang.feature.suppress", { feature: f, suppressed: false });
    expect((await mass()).volume).toBeCloseTo(PLATE_VOLUME, 1);
    // By name, the mesh is still taken.
    expect((await s.call("niulang.mass.get", { body: m.body })).volume).toBeCloseTo(mesh, 6);
    // The mesh cut into afterwards: the exact one doesn't follow, and that is said.
    const { id: _i, ...rect } = rectangleSketch({ id: "x", width: 10, height: 6, at: [40, 20], plane: { origin: [0, 0, 10], normal: [0, 0, 1], xDir: [1, 0, 0] } });
    await s.call("niulang.feature.add", { item: m.item, body: m.body, feature: { feature: "pocket", sketch: rect, length: 2 } as never });
    expect((await mass()).text).toMatch(/The mesh has changed since, and the exact body hasn't/);
    // The exact body's import deleted: the mesh is the part again.
    await s.call("niulang.feature.delete", { feature: f });
    a = await mass();
    expect(a.volume, a.text).toBeCloseTo(mesh - 120, 1);
    expect(x).toBeTruthy();
  }, 120_000);

  it("a round face an earlier reader saw and this one doesn't is lost, not kept as it was (rm2)", async () => {
    const m = await bring("Named", plate), faces = (await s.call("niulang.body.faces", { body: m.body })).faces;
    const bore = await s.call("niulang.ref.name", { body: m.body, name: "Bore", faces: [faces.find((q) => q.surface === "cylinder")!.face] });
    const top = await s.call("niulang.ref.name", { body: m.body, name: "Top", faces: [faces.find((q) => q.surface === "plane")!.face] });
    const lost = async () => Object.fromEntries((await s.call("niulang.item.get", { item: m.item })).bodies.flatMap((b) => b.refs).map((q) => [q.id, !!q.lost]));
    expect(await lost()).toMatchObject({ [bore.id]: false, [top.id]: false });
    // As it was written when a flat side between rounded corners was read as one round of 150 mm.
    let changed = 0;
    for (const f of (readdirSync(dir, { recursive: true }) as string[]).filter((q) => /3d\.jsonl$/.test(q))) {
      const lines = readFileSync(join(dir, f), "utf8").split("\n");
      const now = lines.map((l) => { if (!l.includes(`"${bore.id}"`) || !/"radius":/.test(l)) return l; changed++; return l.replace(/"radius":\s*[\d.]+/g, '"radius":150'); });
      if (now.join() !== lines.join()) writeFileSync(join(dir, f), now.join("\n"));
    }
    expect(changed).toBe(1);
    await expect.poll(lost, { timeout: 10_000 }).toMatchObject({ [bore.id]: true, [top.id]: false });
  }, 60_000);

  it("an imported STEP with a history from an older format opens as it was, and nothing is written by opening it (rm2)", async () => {
    const from = await bring("For its STEP", plate), step = (await s.call("niulang.body.exact", { body: from.body })).made!.step;
    const m = await s.call("niulang.step.import", { file: "old.step", data: readFileSync(join(dir, step)).toString("base64") } as never) as { item: string; body: string };
    const named = await s.call("niulang.ref.name", { body: m.body, name: "Left", faces: [(await faceAt(m.body, [0, 20, 5])).face] });
    await s.call("niulang.body.import", { body: m.body });
    const { id: _i, ...rect } = rectangleSketch({ id: "x", width: 10, height: 6, at: [40, 20], plane: { origin: [0, 0, 10], normal: [0, 0, 1], xDir: [1, 0, 0] } });
    await s.call("niulang.feature.add", { item: m.item, body: m.body, feature: { feature: "pocket", sketch: rect, length: 2 } as never });
    const file = (readdirSync(dir, { recursive: true }) as string[]).find((f) => /3d\.jsonl$/.test(f) && readFileSync(join(dir, f), "utf8").includes(`"${named.id}"`))!;
    const old = readFileSync(join(dir, file), "utf8").replaceAll(new RegExp(`"schemaVersion":\\s*${FEATURE_SCHEMA_VERSION}\\b`, "g"), '"schemaVersion":17');
    const says = async () => { const b = await s.call("niulang.body.get", { body: m.body }), it = await s.call("niulang.item.get", { item: m.item }); return { features: b.features.map((q) => [q.feature.id, q.feature.title, q.status.status]), refs: it.bodies.flatMap((x) => x.refs).map((q) => [q.id, q.name, !!q.lost, q.faces]), title: b.body.title, volume: b.tree.result?.volume, names: b.features[0]!.feature.feature === "imported" ? b.features[0]!.feature.names : 0 }; };
    expect(old).not.toBe(readFileSync(join(dir, file), "utf8"));
    const before = await says();
    writeFileSync(join(dir, file), old);
    await new Promise((r) => setTimeout(r, 1500));
    expect(await says()).toEqual(before);
    await s.call("niulang.item.get", { item: m.item });
    expect(readFileSync(join(dir, file), "utf8")).toBe(old);
  }, 60_000);
});
