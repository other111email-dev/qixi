/**
 * Cutting into and adding to a mesh that was brought in (batch 43 m1, Niulang 0247), through the session as a person and
 * an agent do it: volumes against numbers worked out by hand, the file as it came, history, refs, and what is refused.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FEATURE_SCHEMA_VERSION, type NiulangSessionMethods, parseFeature, rectangleSketch } from "@niulang/core";
import { editMesh, serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";

const ben: Actor = { kind: "human", id: "Ben" };
type V = [number, number, number];
type Tri = [V, V, V];

/** A box's 12 triangles, facing out. */
function box(lo: V, hi: V): Tri[] {
  const p = (i: number): V => [i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]];
  return ([[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]] as const).flatMap(([a, b, c, d]): Tri[] => [[p(a), p(b), p(c)], [p(a), p(c), p(d)]]);
}
/** A binary STL: every triangle with its own three points, as real ones are. */
function stl(tris: Tri[]): Buffer {
  const b = Buffer.alloc(84 + 50 * tris.length);
  b.writeUInt32LE(tris.length, 80);
  tris.forEach((t, i) => t.forEach((v, j) => v.forEach((x, k) => b.writeFloatLE(x, 84 + 50 * i + 12 + 12 * j + 4 * k))));
  return b;
}
const PLATE = stl(box([0, 0, 0], [40, 20, 5])); // 4000 mm³
/** The area of the circle a hole is cut as: its sides are at most 0.005 mm inside the true circle. */
const circle = (r: number) => ({ least: Math.PI * (r - 0.005) ** 2, most: Math.PI * r * r });

describe("a mesh cut into and added to", () => {
  let dir: string, http: Server, s: Awaited<ReturnType<typeof connectSession<Methods & NiulangSessionMethods>>>;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-meshedit-"));
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    s = await connectSession<Methods & NiulangSessionMethods>(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, ben, WebSocket as never);
  }, 60_000);
  afterAll(() => {
    s?.close();
    serverEngine().close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
  });

  const bring = async (name: string, bytes: Buffer, unit: "mm" | "inch" = "mm") => s.call("niulang.step.import", { file: `${name}.stl`, another: true, data: bytes.toString("base64"), unit });
  /** The flat face at a height (its middle), named. */
  const nameFace = async (body: string, name: string, at: V) => {
    const { faces } = await s.call("niulang.body.faces", { body });
    const f = faces.map((x) => ({ x, d: Math.hypot(...x.at.map((v, k) => v - at[k]!)) })).sort((a, b) => a.d - b.d)[0]!;
    expect(f.d).toBeLessThan(0.01);
    return s.call("niulang.ref.name", { body, name, faces: [f.x.face] });
  };
  const TOP = { origin: [0, 0, 5] as V, normal: [0, 0, 1] as V, xDir: [1, 0, 0] as V };
  const rect = (at: [number, number], w: number, h: number, ref?: string, plane = TOP) => {
    const { id: _i, ...r } = rectangleSketch({ id: "x", width: w, height: h, at, plane });
    return { ...r, ...(ref ? { support: { kind: "face" as const, ref } } : {}) };
  };
  const points = (at: [number, number][], ref?: string) => ({ title: "Holes", plane: TOP, elements: at.map((p, i) => ({ id: `p${i + 1}`, type: "point" as const, at: p })), ...(ref ? { support: { kind: "face" as const, ref } } : {}) });
  const vol = (a: { tree: { result?: { volume?: number | undefined } | undefined } }) => a.tree.result!.volume!;
  const refsOf = async (item: string) => ((await s.call("niulang.item.get", { item })) as unknown as { bodies: { refs: { id: string; name: string; lost?: boolean; faces: { area: number }[]; geometry: { type: string; origin?: V; normal?: V; radius?: number } }[] }[] }).bodies.flatMap((b) => b.refs);

  it("pocket, pad and hole on the plate's top: hand-worked volumes, the file as it came, refs, history, undo, exports", async () => {
    const p = await bring("Plate", PLATE);
    const top = await nameFace(p.body, "Top", [20, 10, 5]);
    const side = await nameFace(p.body, "Left side", [0, 10, 2.5]);
    const bottom = await nameFace(p.body, "Bottom", [20, 10, 0]);

    // No body said: the sketch is on the mesh's face, so the pocket is the mesh's.
    const a = await s.call("niulang.feature.add", { item: p.item, feature: { feature: "pocket", sketch: rect([5, 5], 10, 6, top.id), length: 2 } as never });
    expect(a.body.id).toBe(p.body);
    expect(a.tree.result).toMatchObject({ status: "ok" });
    expect(vol(a)).toBeCloseTo(4000 - 10 * 6 * 2, 2);
    expect(a.tree.bodyKind).toBe("mesh");
    expect(a.features.map((f) => f.feature.feature)).toEqual(["imported", "pocket"]);
    expect(a.step).toMatch(/\/derived\/plate\.obj$/);
    expect(readFileSync(join(dir, p.step)).equals(PLATE)).toBe(true);

    // The refs of faces it didn't take away are still theirs; the pocket's floor is a face of its own.
    let refs = await refsOf(p.item);
    const of = (id: string) => refs.find((r) => r.id === id)!;
    expect(of(top.id)).toMatchObject({ name: "Top", geometry: { type: "plane", normal: [0, 0, 1] } });
    expect(of(top.id).lost).toBeFalsy();
    expect(of(top.id).faces[0]!.area).toBeCloseTo(800 - 60, 2);
    expect(of(side.id).faces[0]!.area).toBeCloseTo(100, 2);
    expect(of(bottom.id).faces[0]!.area).toBeCloseTo(800, 2);
    const pocket = a.changed[0]!;
    expect(of(`ref-${pocket}-end`)).toMatchObject({ geometry: { type: "plane", normal: [0, 0, 1] } });
    expect(of(`ref-${pocket}-end`).geometry.origin![2]).toBeCloseTo(3, 3);
    expect(of(`ref-${pocket}-end`).faces[0]!.area).toBeCloseTo(60, 2);

    // A pad on the same face, then holes through both.
    const b = await s.call("niulang.pad", { item: p.item, body: p.body, sketch: rect([25, 5], 10, 10, top.id), length: 3 } as never);
    expect(b.props.volume).toBeCloseTo(3880 + 300, 2);
    const c = await s.call("niulang.feature.add", { item: p.item, body: p.body, feature: { feature: "hole", sketch: points([[20, 3], [20, 17]], top.id), size: "M3", hole: "simple", diameter: 3 } as never });
    expect(c.tree.result!.status).toBe("ok");
    const cut = 4180 - vol(c), k = circle(1.5);
    expect(cut).toBeGreaterThan(2 * 5 * k.least - 0.001);
    expect(cut).toBeLessThan(2 * 5 * k.most + 0.001);
    refs = await refsOf(p.item);
    const wall = of(`ref-${c.changed[0]}-1-wall`);
    expect(wall.geometry.type).toBe("axis");
    expect(wall.geometry.radius).toBeCloseTo(1.5, 2);

    // What a mesh body can do, it can still do.
    const mass = await s.call("niulang.mass.get", { body: p.body, density: 1000 });
    expect(JSON.stringify(mass)).toContain("volume");
    const out = await s.call("niulang.export.mesh", { item: p.item, format: "stl", out: "out.stl" });
    expect(existsSync(join(dir, out.file))).toBe(true);

    // History: a number, suppressed, back, deleted, undone.
    const d = await s.call("niulang.feature.edit", { feature: pocket, set: { length: 4 } });
    expect(vol(d)).toBeCloseTo(4300 - 240 - cut, 2);
    const e = await s.call("niulang.feature.suppress", { feature: pocket, suppressed: true });
    expect(vol(e)).toBeCloseTo(4300 - cut, 2);
    refs = await refsOf(p.item);
    expect(of(`ref-${pocket}-end`).lost).toBe(true);
    const f = await s.call("niulang.feature.suppress", { feature: pocket, suppressed: false });
    expect(vol(f)).toBeCloseTo(4300 - 240 - cut, 2);
    refs = await refsOf(p.item);
    expect(of(`ref-${pocket}-end`).lost).toBeFalsy();
    const g = await s.call("niulang.feature.delete", { feature: c.changed[0]! });
    expect(vol(g)).toBeCloseTo(4060, 2);
    await s.call("niulang.undo", {} as never);
    const h = await s.call("niulang.body.get", { body: p.body });
    expect(vol(h)).toBeCloseTo(4060 - cut, 2);

    // Built again from nothing derived: the same body.
    const again = await s.call("niulang.body.recompute", { body: p.body });
    expect(vol(again)).toBeCloseTo(4060 - cut, 2);
    rmSync(join(dir, a.step), { force: true });
    await s.call("niulang.item.get", { item: p.item });
    expect(existsSync(join(dir, a.step))).toBe(true);
    expect(readFileSync(join(dir, p.step)).equals(PLATE)).toBe(true);
  }, 240_000);

  it("holes with a counterbore, a countersink and a bottom; a round face of the imported mesh keeps its name", async () => {
    const p = await bring("Drilled", PLATE);
    const top = await nameFace(p.body, "Top", [20, 10, 5]);
    const hole = (at: [number, number], o: Record<string, unknown>) => s.call("niulang.feature.add", { item: p.item, body: p.body, feature: { feature: "hole", sketch: points([at], top.id), size: "M3", diameter: 3, ...o } as never });
    const between = (got: number, least: number, most: number) => { expect(got).toBeGreaterThan(least - 0.001); expect(got).toBeLessThan(most + 0.001); };
    const r15 = circle(1.5), r3 = circle(3);
    const a = await hole([8, 10], { hole: "counterbore", counterbore: { diameter: 6, depth: 2 } });
    expect(a.tree.result!.status).toBe("ok");
    between(4000 - vol(a), 2 * r3.least + 3 * r15.least, 2 * r3.most + 3 * r15.most);
    const b = await hole([20, 10], { hole: "simple", depth: 3 });
    between(vol(a) - vol(b), 3 * r15.least, 3 * r15.most);
    // A 90° countersink, 6 mm wide: a cone 1.5 mm deep from r 3 to r 1.5, then 3.5 mm of hole.
    const c = await hole([32, 10], { hole: "countersink", countersink: { diameter: 6, angle: 90 } });
    const cone = (1.5 / 3) * (9 + 4.5 + 2.25);
    between(vol(b) - vol(c), (cone + 3.5 * 2.25) * Math.PI * 0.993, (cone + 3.5 * 2.25) * Math.PI);

    // Out as an STL and in again as someone else's part: its round hole is named, and stays that hole when more is cut.
    const out = await s.call("niulang.export.mesh", { item: p.item, format: "stl", out: "drilled.stl" });
    const q = await bring("Again", readFileSync(join(dir, out.file)));
    const { faces } = await s.call("niulang.body.faces", { body: q.body });
    const walls = faces.filter((f) => f.surface === "cylinder");
    expect(walls.length).toBe(4);
    const wall = walls.find((f) => Math.abs(f.at[0] - 20) < 0.01)!;
    expect(wall.radius).toBeCloseTo(1.5, 2);
    const ref = await s.call("niulang.ref.name", { body: q.body, name: "Middle hole", faces: [wall.face] });
    // A pocket that takes half the hole's depth away.
    const d = await s.call("niulang.feature.add", { item: q.item, body: q.body, feature: { feature: "pocket", sketch: rect([15, 5], 10, 10), length: 1.5 } as never });
    between(vol(c) - vol(d), 1.5 * (100 - r15.most), 1.5 * (100 - r15.least));
    const now = (await refsOf(q.item)).find((r) => r.id === ref.id)!;
    expect(now).toMatchObject({ name: "Middle hole", geometry: { type: "axis" } });
    expect(now.lost).toBeFalsy();
    expect(now.geometry.radius).toBeCloseTo(1.5, 2);
    expect(now.geometry.origin![0]).toBeCloseTo(20, 2);
    expect(now.faces[0]!.area).toBeCloseTo(2 * Math.PI * 1.5 * 1.5, 0);
  }, 180_000);

  it("the first cut undone: the mesh is as it was imported", async () => {
    const p = await bring("Undone", PLATE);
    await s.call("niulang.feature.add", { item: p.item, body: p.body, feature: { feature: "pocket", sketch: rect([5, 5], 10, 6), type: "through-all" } as never });
    expect(vol(await s.call("niulang.body.get", { body: p.body }))).toBeCloseTo(4000 - 60 * 5, 2);
    await s.call("niulang.undo", {} as never);
    const it = (await s.call("niulang.item.get", { item: p.item })) as unknown as { bodies: { step: string }[] };
    expect(it.bodies.map((b) => b.step)).toEqual([p.step]);
    const faces = await s.call("niulang.body.faces", { body: p.body });
    expect(faces.total).toBe(6);
  }, 120_000);

  it("a face cut away is lost, and never becomes another one", async () => {
    const p = await bring("Step", PLATE);
    const right = await nameFace(p.body, "Right side", [40, 10, 2.5]);
    const left = await nameFace(p.body, "Left", [0, 10, 2.5]);
    // The last 0.5 mm off: a new side 0.5 mm in from the old one, just like it.
    const a = await s.call("niulang.feature.add", { item: p.item, body: p.body, feature: { feature: "pocket", sketch: rect([39.5, -1], 5, 22), type: "through-all" } as never });
    expect(vol(a)).toBeCloseTo(39.5 * 20 * 5, 2);
    const refs = await refsOf(p.item);
    expect(refs.find((r) => r.id === right.id)).toMatchObject({ name: "Right side", lost: true });
    expect(refs.find((r) => r.id === left.id)!.lost).toBeFalsy();
    expect(a.refChanges.find((c) => c.ref === right.id)).toMatchObject({ change: "lost" });
  }, 120_000);

  it("another body cut from it and joined to it: an exact one, and a mesh in inches", async () => {
    const p = await bring("Block", PLATE);
    // An exact 10 × 10 × 10 beside it in the same part, half in the plate's corner region.
    const x = await s.call("niulang.pad", { item: p.item, newBody: true, sketch: rect([0, 0], 10, 10, undefined, { ...TOP, origin: [0, 0, 2] }), length: 10 } as never);
    expect(x.body.id).not.toBe(p.body);
    expect(x.props.volume).toBeCloseTo(1000, 4);
    const a = await s.call("niulang.feature.add", { item: p.item, body: p.body, feature: { feature: "boolean", operation: "subtract", bodies: [x.body.id] } as never });
    expect(vol(a)).toBeCloseTo(4000 - 10 * 10 * 3, 2);
    // The other body changed: this one follows.
    await s.call("niulang.feature.edit", { feature: x.feature.id, set: { length: 2 } });
    expect(vol(await s.call("niulang.body.get", { body: p.body }))).toBeCloseTo(4000 - 10 * 10 * 2, 2);
    const inch = await bring("Inch cube", stl(box([1, 0, 0], [2, 0.5, 1])), "inch"); // 25.4 … 50.8 × 0 … 12.7 × 0 … 25.4 mm
    const b = await s.call("niulang.feature.add", { item: p.item, body: p.body, feature: { feature: "boolean", operation: "join", bodies: [inch.body] } as never });
    expect(vol(b)).toBeCloseTo(3800 + 25.4 * 12.7 * 25.4 - (40 - 25.4) * 12.7 * 5, 1);
  }, 180_000);

  it("refused in words: an open mesh before anything is written, a loose pad, a cut that misses, what needs an exact shape", async () => {
    const open = await bring("Open", stl(box([0, 0, 0], [40, 20, 5]).slice(1)));
    const pocket = { feature: "pocket", sketch: rect([5, 5], 10, 6), length: 2 };
    await expect(s.call("niulang.feature.add", { item: open.item, body: open.body, feature: pocket as never })).rejects.toThrow(/isn't closed.*open edge/);
    await expect(s.call("niulang.body.get", { body: open.body })).rejects.toThrow(/no body/);
    expect(existsSync(join(dir, `${open.step}.json`))).toBe(true);

    const p = await bring("Fine", PLATE);
    const add = (feature: Record<string, unknown>) => s.call("niulang.feature.add", { item: p.item, body: p.body, feature: feature as never });
    await expect(add({ feature: "pad", sketch: rect([5, 5], 10, 6), type: "to-next" })).rejects.toThrow(/needs an exact shape/);
    await expect(add({ feature: "boolean", operation: "intersect", bodies: [open.body] })).rejects.toThrow(/isn't closed/);
    await expect(add({ feature: "boolean", operation: "subtract", bodies: [open.body] })).rejects.toThrow(/isn't closed/);
    await expect(add({ feature: "fillet", edges: [], radius: 1 })).rejects.toThrow(/exact shape/);
    await expect(add({ feature: "direct", op: "push-pull", faces: ["ref-x"], params: { distance: 1 } })).rejects.toThrow(/exact shape/);
    expect(existsSync(join(dir, p.step.replace("/imported/", "/derived/").replace(/stl$/, "obj")))).toBe(false);

    const far = await add({ feature: "pocket", sketch: rect([100, 100], 10, 6), length: 2 });
    expect(far.features.at(-1)!.status).toMatchObject({ status: "failed", error: expect.stringMatching(/doesn't reach the body/) });
    expect(vol(far)).toBeCloseTo(4000, 3);
    await s.call("niulang.feature.delete", { feature: far.changed[0]! });
    const loose = await add({ feature: "pad", sketch: rect([5, 5], 10, 6, undefined, { ...TOP, origin: [0, 0, 9] }), length: 2 });
    expect(loose.features.at(-1)!.status.error).toMatch(/doesn't touch/);
  }, 180_000);

  it("a plate lying askew, cut exactly as deep as it is thick: through, with no skin left; padded back; measured and checked against another part", async () => {
    // Turned 30° about z, then 20° about x: no coordinate is round, so faces and tools never meet to the last digit.
    const [c1, s1, c2, s2] = [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6), Math.cos(Math.PI / 9), Math.sin(Math.PI / 9)];
    const turn = ([x, y, z]: V): V => { const u = c1 * x - s1 * y, w = s1 * x + c1 * y; return [u + 100, c2 * w - s2 * z - 7, s2 * w + c2 * z + 3]; };
    const p = await bring("Askew", stl(box([0, 0, 0], [40, 20, 5]).map((t) => t.map(turn) as Tri)));
    const top = await nameFace(p.body, "Top", turn([20, 10, 5]));
    const bottom = await nameFace(p.body, "Bottom", turn([20, 10, 0]));
    const sk = (id: string, w: number, h: number) => s.call("niulang.sketch.edit", { sketch: id, item: p.item, title: id, support: { kind: "face", ref: top.id }, ops: [{ op: "box", from: [-w / 2, -h / 2], to: [w / 2, h / 2] }] } as never);
    await sk("askew-window", 10, 6);
    const a = await s.call("niulang.feature.add", { item: p.item, feature: { feature: "pocket", sketch: "askew-window", length: 5 } as never });
    expect(a.body.id).toBe(p.body);
    expect(vol(a)).toBeCloseTo(4000 - 300, 1);
    expect(a.tree.result!.faces).toBe(10);
    const under = (await refsOf(p.item)).find((r) => r.id === bottom.id)!;
    expect(under.faces[0]!.area).toBeCloseTo(740, 1);
    // A lid over the window, wider than it: standing on the top, no gap under it.
    await sk("askew-lid", 14, 10);
    const b = await s.call("niulang.pad", { item: p.item, sketch: (await s.call("niulang.sketch.get", { sketch: "askew-lid" } as never) as { sketch: unknown }).sketch, length: 2 } as never);
    expect(b.body.id).toBe(p.body);
    // The lid reaches about 0.002 mm past the top so that no gap is left; over the open window (60 mm²) that is extra material.
    expect(b.props.volume).toBeGreaterThan(3979.95);
    expect(b.props.volume).toBeLessThan(3980 + 60 * 0.003);
    const lid = (await refsOf(p.item)).find((r) => r.id === `ref-${b.feature.id}-end`)!;
    const m = await s.call("niulang.measure", { item: p.item, a: { ref: lid.name }, b: { ref: "Bottom" } });
    expect(m.text).toMatch(/\b7(\.0+)? mm/);
  }, 180_000);

  it("the clash check sees the cut: a peg clashes with the plate as it came and fits the pocket cut for it; the 3MF is the cut plate", async () => {
    const p = await bring("Socket", PLATE);
    // A 10 × 6 × 4 peg, from 2 mm down in the plate to 2 mm above it.
    await s.call("niulang.pad", { item: "peg", itemTitle: "Peg", sketch: { ...rect([0, 0], 10, 6), plane: { origin: [15, 7, 3], normal: [0, 0, 1], xDir: [1, 0, 0] } }, length: 4 } as never);
    await s.call("niulang.assembly.create", { title: "Peg in", parts: [{ item: p.item }, { item: "peg" }] } as never);
    // An assembly puts its parts side by side; here both are where they were modelled.
    const { instances } = await s.call("niulang.assembly.get", { item: "peg-in" });
    const transforms = Object.fromEntries(instances.map((i) => [i.id, { translate: [0, 0, 0] as [number, number, number], rotate: [0, 0, 0, 1] as [number, number, number, number] }]));
    const before = await s.call("niulang.clash.check", { assembly: "peg-in", transforms });
    expect(before.clashes).toHaveLength(1);
    // The pocket for it: 0.2 mm wider all round, 2.2 mm deep.
    const r = await s.call("niulang.feature.add", { item: p.item, body: p.body, feature: { feature: "pocket", sketch: rect([14.8, 6.8], 10.4, 6.4), length: 2.2 } as never });
    expect(vol(r)).toBeCloseTo(4000 - 10.4 * 6.4 * 2.2, 1);
    expect((await s.call("niulang.clash.check", { assembly: "peg-in", transforms })).clashes).toEqual([]);
    const out = await s.call("niulang.export.mesh", { item: p.item, format: "3mf" });
    const back = await s.call("niulang.step.import", { file: "Socket back.3mf", data: readFileSync(join(dir, out.file)).toString("base64") } as never);
    const m = await s.call("niulang.mass.get", { item: (back as { item: string }).item });
    expect(m.volume).toBeCloseTo(4000 - 10.4 * 6.4 * 2.2, 1);
  }, 180_000);

  it("an agent's cut waits as a proposal; dropped, the mesh is as it was", async () => {
    const p = await bring("Proposed", PLATE);
    const agent = await connectSession<Methods & NiulangSessionMethods>(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, { kind: "agent", id: "a1", model: "test-model", provider: "test" } as never, WebSocket as never);
    const before = process.env.ZHINU_AGENT_EDITS;
    process.env.ZHINU_AGENT_EDITS = "propose";
    try {
      const a = await agent.call("niulang.feature.add", { item: p.item, body: p.body, feature: { feature: "pocket", sketch: rect([5, 5], 10, 6), length: 2 } as never, reason: "room for a clip" });
      expect(vol(a)).toBeCloseTo(3880, 2);
      const id = a.changed[0]!;
      if (a.pending.includes(id)) {
        const d = await s.call("niulang.feature.decide", { feature: id, keep: false });
        expect(vol(d)).toBeCloseTo(4000, 2);
      } else expect.fail("not a proposal");
    } finally {
      if (before === undefined) delete process.env.ZHINU_AGENT_EDITS; else process.env.ZHINU_AGENT_EDITS = before;
      agent.close();
    }
  }, 120_000);

  // The review of batch 43 m1 (rm1): each of these gave a wrong answer or a wrong refusal before.
  it("a small hole in a big block is cut: 21 mm³ of 64 000 000", async () => {
    const p = await bring("Block of stone", stl(box([0, 0, 0], [400, 400, 400])));
    const a = await s.call("niulang.feature.add", { item: p.item, body: p.body, feature: { feature: "hole", sketch: { ...points([[50, 50]]), plane: { ...TOP, origin: [0, 0, 400] } }, size: "M3", hole: "simple", diameter: 3, depth: 3 } as never });
    expect(a.features.at(-1)!.status).toMatchObject({ status: "ok" });
    expect(64e6 - vol(a)).toBeGreaterThan(Math.PI * 1.48 ** 2 * 3);
    expect(64e6 - vol(a)).toBeLessThan(Math.PI * 1.5 ** 2 * 3 + 0.5);
  }, 120_000);

  it("an OBJ whose original is gone: said so, never built again from its own result", async () => {
    const t = box([0, 0, 0], [40, 20, 5]);
    const obj = `${[...t.flat().map((v) => `v ${v.join(" ")}`), ...t.map((_, i) => `f ${3 * i + 1} ${3 * i + 2} ${3 * i + 3}`)].join("\n")}\n`;
    const p = await s.call("niulang.step.import", { file: "Objy.obj", data: Buffer.from(obj).toString("base64"), unit: "mm" });
    const a = await s.call("niulang.feature.add", { item: p.item, body: p.body, feature: { feature: "pad", sketch: rect([5, 5], 10, 10), length: 5 } as never });
    expect(vol(a)).toBeCloseTo(4500, 2);
    const src = join(dir, p.step), bytes = readFileSync(src);
    rmSync(src);
    // Its result in derived/ has the same name: read as the original, the pad would be on it already.
    await expect(s.call("niulang.body.recompute", { body: p.body })).rejects.toThrow(/isn't there any more/);
    writeFileSync(src, bytes);
    expect(vol(await s.call("niulang.body.recompute", { body: p.body }))).toBeCloseTo(4500, 2);
  }, 120_000);

  it("a face named on a joined body is lost when the next cut takes it away", async () => {
    const p = await bring("Base", PLATE), q = await bring("Boss", stl(box([10, 5, 4], [20, 15, 12])));
    await s.call("niulang.feature.add", { item: p.item, body: p.body, feature: { feature: "boolean", operation: "join", bodies: [q.body] } as never });
    const top = await nameFace(p.body, "Boss top", [15, 10, 12]);
    const a = await s.call("niulang.feature.add", { item: p.item, body: p.body, feature: { feature: "pocket", sketch: rect([9, 4], 12, 12, undefined, { ...TOP, origin: [0, 0, 12] }), length: 2 } as never });
    expect(vol(a)).toBeCloseTo(4000 + 700 - 200, 2);
    expect((await refsOf(p.item)).find((r) => r.id === top.id)!.lost).toBe(true);
    expect(a.refChanges.find((c) => c.ref === top.id)).toMatchObject({ change: "lost" });
  }, 120_000);

  it("a slot moved: the faces on each side of it stay each its own, not both", async () => {
    const p = await bring("Slotted", PLATE);
    const slot = (x: number) => ({ op: "box", from: [x, -1], to: [x + 5, 21], id: `at${x}` });
    await s.call("niulang.sketch.edit", { sketch: "slot", item: p.item, title: "Slot", ops: [slot(15)] } as never);
    // The sketch lies on z 0, the plate's underside, so a cut going down meets nothing: that is said, and nothing is taken.
    const miss = await s.call("niulang.feature.add", { item: p.item, body: p.body, feature: { feature: "pocket", sketch: "slot", length: 2 } as never });
    expect(miss.features.at(-1)!.status).toMatchObject({ status: "failed", error: expect.stringMatching(/doesn't reach the body/) });
    expect(miss.tree.result!.status).toBe("failed");
    expect(vol(miss)).toBeCloseTo(4000, 3);
    const a = await s.call("niulang.feature.edit", { feature: miss.changed[0]!, set: { reversed: true } });
    expect(vol(a)).toBeCloseTo(3800, 2);
    const left = await nameFace(p.body, "Left bottom", [7.5, 10, 0]), right = await nameFace(p.body, "Right bottom", [30, 10, 0]);
    const { sketch } = (await s.call("niulang.sketch.get", { sketch: "slot" } as never)) as unknown as { sketch: { elements: { id: string }[] } };
    await s.call("niulang.sketch.edit", { sketch: "slot", ops: [{ op: "remove", ids: sketch.elements.map((e) => e.id) }, slot(5)] } as never);
    expect(vol(await s.call("niulang.body.recompute", { body: p.body }))).toBeCloseTo(3800, 2);
    const refs = await refsOf(p.item), areas = (id: string) => refs.find((r) => r.id === id)!.faces.map((f) => Math.round(f.area));
    expect([areas(left.id), areas(right.id)]).toEqual([[100], [600]]);
  }, 120_000);

  it("limits: too many triangles and too long are refused, and the next request is served", async () => {
    const t = box([0, 0, 0], [10, 10, 10]), base = { position: t.flat(2), index: Array.from({ length: 36 }, (_, i) => i) };
    const tool = { position: box([5, 5, 5], [15, 15, 15]).flat(2), index: base.index };
    await expect(editMesh(base, [], { maxTriangles: 11 })).rejects.toThrow(/12 triangles; the most .* is 11/);
    await expect(editMesh(base, [{ id: "a", cut: true, what: "it", tools: [tool] }], { timeoutMs: 1 })).rejects.toThrow(/was stopped/);
    const r = await editMesh(base, [{ id: "a", cut: true, what: "it", tools: [tool] }]);
    expect(r.steps[0]!.volume).toBeCloseTo(875, 4);
  }, 60_000);

  it("a v16 imported feature reads as the newest", () => {
    const f = parseFeature({ id: "a", kind: "feature", schemaVersion: 16, feature: "imported", title: "Imported STEP", body: "b", step: "x.step", provenance: { by: "t" } });
    expect(f).toMatchObject({ schemaVersion: FEATURE_SCHEMA_VERSION, step: "x.step" });
  });
});
