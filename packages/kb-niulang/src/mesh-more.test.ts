/**
 * The rest of mesh editing (batch 43 m1b, Niulang 0249), through the session as a person and an agent do it: the overlap with
 * another body, a body moved whole, cut by a plane, mended, and with fewer triangles. Volumes against numbers worked out by hand.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type NiulangSessionMethods, rectangleSketch } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";

const ben: Actor = { kind: "human", id: "Ben" };
type V = [number, number, number];
type Tri = [V, V, V];
type Plane = { origin: V; normal: V; xDir: V };
const box = (lo: V, hi: V): Tri[] => {
  const p = (i: number): V => [i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]];
  return ([[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]] as const).flatMap(([a, b, c, d]): Tri[] => [[p(a), p(b), p(c)], [p(a), p(c), p(d)]]);
};
/** A flat outline (counter-clockwise, convex or L-shaped with `cut` its triangles) raised to a height. */
const prism = (o: [number, number][], cut: [number, number, number][], h: number): Tri[] => [
  ...cut.map(([a, b, c]): Tri => [[...o[a]!, 0], [...o[c]!, 0], [...o[b]!, 0]]), ...cut.map(([a, b, c]): Tri => [[...o[a]!, h], [...o[b]!, h], [...o[c]!, h]]),
  ...o.flatMap((p, i): Tri[] => { const q = o[(i + 1) % o.length]!; return [[[...p, 0], [...q, 0], [...q, h]], [[...p, 0], [...q, h], [...p, h]]]; }),
];
/** An L, 30 along x, 20 along y, its arms 10 wide, 5 high: 40 × 10 × 5 = 2000 mm³, and no mirror image of itself in place. */
const ELL = prism([[0, 0], [30, 0], [30, 10], [10, 10], [10, 20], [0, 20]], [[0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 5]], 5);
const ball = (n: number, r: number): Tri[] => {
  const at = (i: number, j: number): V => { const a = (Math.PI * i) / n, b = (Math.PI * (j % (2 * n))) / n; return i === 0 ? [0, 0, r] : i === n ? [0, 0, -r] : [r * Math.sin(a) * Math.cos(b), r * Math.sin(a) * Math.sin(b), r * Math.cos(a)]; };
  const out: Tri[] = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < 2 * n; j++) { if (i > 0) out.push([at(i, j), at(i + 1, j), at(i, j + 1)]); if (i < n - 1) out.push([at(i, j + 1), at(i + 1, j), at(i + 1, j + 1)]); }
  return out;
};
const stl = (tris: Tri[]): Buffer => {
  const b = Buffer.alloc(84 + 50 * tris.length);
  b.writeUInt32LE(tris.length, 80);
  tris.forEach((t, i) => t.forEach((v, j) => v.forEach((x, k) => b.writeFloatLE(x, 84 + 50 * i + 12 + 12 * j + 4 * k))));
  return b;
};
const [c1, s1, c2, s2] = [Math.cos(0.5), Math.sin(0.5), Math.cos(0.35), Math.sin(0.35)];
const turn = ([x, y, z]: V): V => { const u = c1 * x - s1 * y, w = s1 * x + c1 * y; return [u, c2 * w - s2 * z, s2 * w + c2 * z]; };
const askew = (t: Tri[]) => t.map((x) => x.map(turn) as Tri);
const PLATE = box([0, 0, 0], [40, 20, 5]); // 4000 mm³
const FLOOR: Plane = { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] };
const at = (z: number): Plane => ({ ...FLOOR, origin: [0, 0, z] });
const tilted = (p: Plane): Plane => ({ origin: turn(p.origin), normal: turn(p.normal), xDir: turn(p.xDir) });

describe("the rest of mesh editing", () => {
  let dir: string, http: Server, s: Awaited<ReturnType<typeof connectSession<Methods & NiulangSessionMethods>>>;
  const connect = (who: Actor) => connectSession<Methods & NiulangSessionMethods>(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, who, WebSocket as never);
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-meshmore-"));
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    s = await connect(ben);
  }, 60_000);
  afterAll(() => { s?.close(); serverEngine().close(); http?.close(); delete process.env.ZHINU_FEATURES; rmSync(dir, { recursive: true, force: true }); });

  type P = { item: string; body: string; step: string };
  const bring = (name: string, t: Tri[], unit: "mm" | "inch" = "mm") => s.call("niulang.step.import", { file: `${name}.stl`, another: true, data: stl(t).toString("base64"), unit }) as Promise<P>;
  const rect = (from: [number, number], w: number, h: number, plane: Plane) => { const { id: _i, ...r } = rectangleSketch({ id: "x", width: w, height: h, at: from, plane }); return r; };
  const add = (p: { item: string; body: string }, feature: Record<string, unknown>, more: Record<string, unknown> = {}) => s.call("niulang.feature.add", { item: p.item, body: p.body, feature: feature as never, ...more });
  type Got = Awaited<ReturnType<typeof add>>;
  const direct = (p: { body: string }, op: string, more: Record<string, unknown>) => s.call("niulang.direct", { op, body: p.body, ...more } as never) as Promise<Got>;
  const get = (body: string) => s.call("niulang.body.get", { body }) as unknown as Promise<Got>;
  const edit = (feature: string, set: Record<string, unknown>) => s.call("niulang.feature.edit", { feature, set }) as Promise<Got>;
  const suppress = (feature: string, suppressed: boolean) => s.call("niulang.feature.suppress", { feature, suppressed }) as Promise<Got>;
  const undo = () => s.call("niulang.undo", {} as never);
  const vol = (a: Got) => a.tree.result!.volume!;
  const box3 = (a: Got) => a.tree.result!.bbox!.flat().map((x) => +x.toFixed(2) + 0);
  const last = (a: Got) => a.features.at(-1)!.status as { status: string; error?: string; note?: string };
  const good = (a: Got, volume: number, digits = 1) => { expect(a.features.map((f) => f.status.error ?? f.status.status).filter((x) => !["ok", "suppressed"].includes(x))).toEqual([]); expect(vol(a)).toBeCloseTo(volume, digits); return a; };
  const bad = (a: Got, why: RegExp, volume: number) => { expect(last(a).status).toBe("failed"); expect(last(a).error).toMatch(why); expect(vol(a)).toBeCloseTo(volume, 1); };
  type Ref = { id: string; name: string; lost?: boolean; faces: { area: number; centroid: V }[]; geometry: { type: string; origin?: V; normal?: V } };
  const refs = async (item: string) => ((await s.call("niulang.item.get", { item })) as unknown as { bodies: { refs: Ref[] }[] }).bodies.flatMap((b) => b.refs);
  const refAt = async (item: string, id: string) => (await refs(item)).find((r) => r.id === id)!;
  const near = (a: readonly number[] | undefined, b: readonly number[], digits = 2) => { expect(a).toBeDefined(); b.forEach((x, k) => expect(a![k]).toBeCloseTo(x, digits)); };
  const name = async (body: string, n: string, where: V) => {
    const { faces } = await s.call("niulang.body.faces", { body, limit: 500 });
    const f = faces.map((x) => ({ x, d: Math.hypot(...x.at.map((v, k) => v - where[k]!)) })).sort((a, b) => a.d - b.d)[0]!;
    expect(f.d).toBeLessThan(0.05);
    return s.call("niulang.ref.name", { body, name: n, faces: [f.x.face] });
  };

  it("the overlap with an exact body and with a mesh, lying straight and askew; refused where it would be nothing, or everything", async () => {
    for (const [tag, t, plane] of [["straight", (x: Tri[]) => x, (p: Plane) => p], ["askew", askew, tilted]] as const) {
      const p = await bring(`Over ${tag}`, t(PLATE)), other = await bring(`Bar ${tag}`, t(box([30, -5, 2], [60, 10, 9])));
      const top = await name(p.body, "Top", tag === "askew" ? turn([20, 10, 5]) : [20, 10, 5]);
      const e = await s.call("niulang.feature.add", { item: p.item, newBody: true, feature: { feature: "pad", sketch: rect([10, 5], 50, 50, plane(at(-10))), length: 30 } as never });
      expect(e.tree.bodyKind).toBe("brep");
      const a = good(await add(p, { feature: "boolean", operation: "intersect", bodies: [e.body.id] }), 30 * 15 * 5);
      const r = await refAt(p.item, top.id);
      expect(r.lost).toBeFalsy();
      expect(r.faces[0]!.area).toBeCloseTo(450, 1);
      good(await add(p, { feature: "boolean", operation: "intersect", bodies: [other.body] }), 10 * 5 * 3);
      good(await suppress(a.changed[0]!, true), 10 * 10 * 3);
    }
    const p = await bring("Not over", PLATE), far = await bring("Far", box([100, 0, 0], [110, 10, 10])), on = await bring("On", box([0, 0, 5], [40, 20, 9])), round = await bring("Round", box([-1, -1, -1], [41, 21, 6]));
    bad(await add(p, { feature: "boolean", operation: "intersect", bodies: [far.body] }), /don't overlap/, 4000);
    await undo();
    bad(await add(p, { feature: "boolean", operation: "intersect", bodies: [on.body] }), /at most they touch/, 4000);
    await undo();
    bad(await add(p, { feature: "boolean", operation: "intersect", bodies: [round.body] }), /wholly in the other/, 4000);
    expect(readFileSync(join(dir, p.step)).equals(stl(PLATE))).toBe(true);
  }, 300_000);

  it("moved, turned, scaled and mirrored whole: names go along, a mirror image faces out, inches stay inches; edited, suppressed, undone, built again", async () => {
    const p = await bring("Ell", ELL), end = await name(p.body, "End", [30, 5, 2.5]), top0 = (await s.call("niulang.body.faces", { body: p.body })).faces.find((f) => (f.dir?.[2] ?? 0) > 0.99)!;
    const top = await s.call("niulang.ref.name", { body: p.body, name: "Top", faces: [top0.face] });
    const cut = await add(p, { feature: "pocket", sketch: rect([2, 2], 5, 5, at(5)), length: 2 });
    good(cut, 1950, 2);
    const a = good(await direct(p, "move-body", { move: [100, 0, 7] }), 1950, 2);
    expect(box3(a)).toEqual([100, 0, 7, 130, 20, 12]);
    near((await refAt(p.item, end.id)).geometry.origin, [130, 5, 9.5]);
    near((await refAt(p.item, `ref-${cut.changed[0]}-end`)).geometry.origin, [104.5, 4.5, 10]);
    // Across its own end face, by name: the L now points the other way, and still faces out.
    const m = good(await direct(p, "mirror-body", { planeRef: "End" }), 1950, 2);
    expect(box3(m)).toEqual([130, 0, 7, 160, 20, 12]);
    const e = await refAt(p.item, end.id), t = await refAt(p.item, top.id);
    near(e.geometry.normal, [-1, 0, 0], 4);
    near(t.geometry.normal, [0, 0, 1], 4);
    expect(e.lost || t.lost).toBeFalsy();
    // A cut on the mirrored one goes into it, not out of it.
    good(await add(p, { feature: "pocket", sketch: rect([132, 2], 5, 5, at(12)), length: 1 }), 1925, 2);
    // Turned about z through the origin, and twice as large.
    const r = good(await direct(p, "rotate-body", { axis: { dir: [0, 0, 1] }, angle: 90 }), 1925, 2);
    expect(box3(r)).toEqual([-20, 130, 7, 0, 160, 12]);
    const z = good(await direct(p, "scale-body", { factor: 2, about: [0, 130, 7] }), 8 * 1925, 1);
    expect(box3(z)).toEqual([-40, 130, 7, 0, 190, 17]);
    expect((await refAt(p.item, end.id)).faces[0]!.area).toBeCloseTo(4 * 50, 1);
    // An earlier step edited: all the later ones follow. The mirror's face moved with the first move, so the L did too.
    const b = await edit(a.changed.at(-1)!, { by: [0, 0, 7] });
    expect(b.features.map((f) => f.status.status)).toContain("failed"); // the second pocket's sketch stayed where it was
    expect(b.features.find((f) => f.feature.id === a.changed.at(-1)!)!.status.status).toBe("ok");
    await undo();
    const back = await get(p.body);
    expect(vol(back)).toBeCloseTo(8 * 1925, 1);
    good(await suppress(cut.changed[0]!, true), 8 * 1975, 1);
    good(await suppress(cut.changed[0]!, false), 8 * 1925, 1);
    expect((await refAt(p.item, top.id)).lost).toBeFalsy();
    rmSync(join(dir, back.step), { force: true });
    await s.call("niulang.item.get", { item: p.item });
    expect(vol(await s.call("niulang.body.recompute", { body: p.body }) as Got)).toBeCloseTo(8 * 1925, 1);
    expect((await refAt(p.item, end.id)).lost).toBeFalsy();
    expect(readFileSync(join(dir, p.step)).equals(stl(ELL))).toBe(true);

    const inch = await bring("Inch", box([0, 0, 0], [1, 1, 1]), "inch");
    good(await direct(inch, "scale-body", { factor: 0.5 }), 12.7 ** 3, 1);
  }, 300_000);

  it("a comb moved by one tooth: each tooth keeps its own name; so does one named after the move, when the move changes", async () => {
    const teeth = [0, 1, 2, 3].flatMap((i) => box([10 * i, 0, 0], [10 * i + 4, 10, 10])); // four loose blocks, all alike
    const p = await bring("Comb", teeth), second = await name(p.body, "Second", [12, 5, 10]);
    const m = good(await direct(p, "move-body", { move: [10, 0, 0] }), 1600, 2);
    near((await refAt(p.item, second.id)).geometry.origin, [22, 5, 10]);
    const third = await name(p.body, "Third", [32, 5, 10]); // stands where the fourth stood
    await edit(m.changed.at(-1)!, { by: [20, 0, 0] });
    near((await refAt(p.item, second.id)).geometry.origin, [32, 5, 10]);
    near((await refAt(p.item, third.id)).geometry.origin, [42, 5, 10]);
    await suppress(m.changed.at(-1)!, true);
    near((await refAt(p.item, second.id)).geometry.origin, [12, 5, 10]);
    near((await refAt(p.item, third.id)).geometry.origin, [22, 5, 10]);
    await suppress(m.changed.at(-1)!, false);
    near((await refAt(p.item, third.id)).geometry.origin, [42, 5, 10]);
  }, 180_000);

  it("the opposite hand as a new body follows the first one; too far off, or a plane that isn't there, is refused", async () => {
    const p = await bring("Hand", ELL), end = await name(p.body, "Tip", [30, 5, 2.5]);
    const c = await direct(p, "mirror-body", { plane: { normal: [1, 0, 0] }, copy: true });
    expect(c.body.id).not.toBe(p.body);
    expect(c.tree.bodyKind).toBe("mesh");
    expect(box3(good(c, 2000, 2))).toEqual([-30, 0, 0, 0, 20, 5]);
    const tip = (await refs(p.item)).find((r) => r.id.endsWith(end.id.replace(/^ref-/, "")) && r.id !== end.id)!;
    near(tip.geometry.origin, [-30, 5, 2.5]);
    near(tip.geometry.normal, [-1, 0, 0], 4);
    await add(p, { feature: "pocket", sketch: rect([2, 2], 5, 5, at(5)), type: "through-all" });
    expect(vol(await get(p.body))).toBeCloseTo(1875, 2);
    expect(vol(await get(c.body.id))).toBeCloseTo(1875, 2);
    bad(await direct(p, "move-body", { move: [2e6, 0, 0] }), /kilometre/, 1875);
    await undo();
    await expect(direct(p, "mirror-body", { planeRef: "No such face" })).rejects.toThrow(/no ref/i);
    await expect(direct(p, "scale-body", { factor: -1 })).rejects.toThrow(/greater than zero/);
  }, 180_000);

  it("cut by a plane, one side or both, closed; by a face's plane; later moved; askew", async () => {
    const p = await bring("Halves", PLATE), top = await name(p.body, "Top", [20, 10, 5]);
    const a = await add(p, { feature: "split", plane: { origin: [15, 0, 0], normal: [1, 0, 0] }, keep: "back", otherSide: true });
    good(a, 1500, 2);
    const other = a.changed.map((id) => id).at(-1)!, otherBody = (await s.call("niulang.item.get", { item: p.item }) as unknown as { bodies: { body: { id: string } }[] }).bodies.map((b) => b.body.id).find((b) => b !== p.body)!;
    expect(other).not.toBe(a.changed[0]);
    good(await get(otherBody), 2500, 2);
    expect((await get(otherBody)).tree.bodyKind).toBe("mesh");
    const face = await refAt(p.item, `ref-${a.changed[0]}-cut`);
    near(face.geometry.normal, [1, 0, 0], 4);
    expect(face.faces[0]!.area).toBeCloseTo(100, 2);
    const faceB = await refAt(p.item, `ref-${other}-cut`);
    near(faceB.geometry.normal, [-1, 0, 0], 4);
    // 2 mm under the top, by its name: what is over it goes. Then moved: the cut stays where it is on the body.
    const b = good(await add(p, { feature: "split", face: "Top", offset: -2, keep: "back" }), 900, 2);
    good(await direct(p, "move-body", { move: [0, 0, 50] }), 900, 2);
    good(await s.call("niulang.body.recompute", { body: p.body }) as Got, 900, 2);
    expect((await refAt(p.item, top.id)).lost).toBe(true);
    good(await edit(b.changed[0]!, { offset: -1 }), 1200, 2);
    good(await get(otherBody), 2500, 2); // it splits from what was before the first cut
    good(await edit(a.changed[0]!, { plane: { origin: [25, 0, 0], normal: [1, 0, 0] } }), 25 * 20 * 4, 2);
    good(await get(otherBody), 1500, 2);
    bad(await add(p, { feature: "split", plane: { origin: [90, 0, 0], normal: [1, 0, 0] }, keep: "back" }), /doesn't go through the body/, 2000);
    await undo();
    bad(await add(p, { feature: "split", plane: { origin: [90, 0, 0], normal: [1, 0, 0] }, keep: "front" }), /nothing of the body lies on the side/, 2000);
    const q = await bring("Askew halves", askew(PLATE)), n = turn([1, 1, 0]);
    good(await add(q, { feature: "split", plane: { origin: turn([20, 10, 0]), normal: n }, keep: "front" }), 2000, 1);
  }, 300_000);

  it("mended: looked at first, then done as a step; a hole too wide stays and nothing is kept; undone it is open again", async () => {
    const broken = [...PLATE.slice(1).map((t, i): Tri => (i === 6 ? [t[0], t[2], t[1]] : t)), PLATE[5]!];
    const p = await bring("Broken", broken);
    await expect(add(p, { feature: "pocket", sketch: rect([5, 5], 10, 6, at(5)), length: 1 })).rejects.toThrow(/isn't closed.*Mend it first/);
    const look = await s.call("niulang.mesh.look", { body: p.body });
    expect(look).toMatchObject({ sound: false, closes: false, holes: [{ sides: 3, filled: false }] });
    expect(look.holes[0]!.size).toBeCloseTo(Math.hypot(40, 20), 3);
    expect(look.text).toMatch(/turn 1 triangle to face out/);
    expect(look.text).toMatch(/Still open: a hole 44\.8 mm across/);
    await expect(direct(p, "mend-body", { hole: 44 })).rejects.toThrow(/a hole 44\.8 mm across[\s\S]*Nothing was changed/);
    await expect(get(p.body)).rejects.toThrow(); // no history was started
    expect((await s.call("niulang.mesh.look", { body: p.body, hole: 45 })).closes).toBe(true);
    const a = good(await direct(p, "mend-body", { hole: 45 }), 4000, 2);
    expect(last(a).note).toMatch(/1 doubled triangle dropped, 1 triangle turned to face out, 1 hole filled/);
    expect(a.text).toMatch(/1 hole filled/);
    const b = good(await add(p, { feature: "pocket", sketch: rect([5, 5], 10, 6, at(5)), length: 1 }), 3940, 2);
    expect((await s.call("niulang.mesh.look", { body: p.body })).sound).toBe(true);
    await expect(direct(p, "mend-body", { hole: 5 })).rejects.toThrow(/nothing to mend/);
    // The hole made too small in the history: that step fails, what comes after waits; put right again.
    const c = await edit(a.changed.at(-1)!, { hole: 3 });
    expect(c.features.map((f) => f.status.status)).toEqual(["ok", "failed", "waiting"]);
    good(await edit(a.changed.at(-1)!, { hole: 45 }), 3940, 2);
    expect(b.changed.length).toBe(1);
    await undo(); await undo(); await undo(); await undo();
    expect((await s.call("niulang.mesh.look", { body: p.body })).closes).toBe(false);
    expect(readFileSync(join(dir, p.step)).equals(stl(broken))).toBe(true);
    const solid = await s.call("niulang.feature.add", { item: "block", itemTitle: "Block", feature: { feature: "pad", sketch: rect([0, 0], 5, 5, at(0)), length: 5 } as never });
    await expect(direct({ body: solid.body.id }, "mend-body", { hole: 1 })).rejects.toThrow(/is for a mesh/);
    await expect(s.call("niulang.mesh.look", { body: solid.body.id })).rejects.toThrow(/exact body/);
  }, 300_000);

  it("fewer triangles: the distance is measured and said; a named flat stays; an agent's is a proposal; refused when nothing can go", async () => {
    const p = await bring("Ball", [...ball(40, 10), ...box([20, -5, -5], [30, 5, 5])]), flat = await name(p.body, "Flat", [30, 0, 0]);
    const ai = await connect({ kind: "agent", id: "chat-1", model: "test-model", provider: "test (local)", onBehalfOf: "Ben" });
    const mode = process.env.ZHINU_AGENT_EDITS;
    process.env.ZHINU_AGENT_EDITS = "propose";
    const a = (await ai.call("niulang.direct", { op: "thin-body", body: p.body, within: 0.1, reason: "a lighter file" } as never)) as Got;
    expect(last(a).status).toBe("ok");
    const [, from, to, off] = /^(\d+) triangles made (\d+); no point is more than ([\d.]+) mm from the shape before, 0\.1 mm was allowed$/.exec(last(a).note!)!;
    expect(Number(from)).toBe(6240 + 12);
    expect(Number(to)).toBeLessThan(2000);
    expect(Number(off)).toBeLessThanOrEqual(0.1);
    expect((await s.call("niulang.mesh.look", { body: p.body })).triangles).toBe(Number(to));
    // The ball less a shell of 0.1 mm at most, and the block whole.
    expect(vol(a)).toBeGreaterThan(1000 + (4 / 3) * Math.PI * 9.87 ** 3);
    expect(vol(a)).toBeLessThan(1000 + (4 / 3) * Math.PI * 1000);
    const f = await refAt(p.item, flat.id);
    expect(f.lost).toBeFalsy();
    expect(f.faces[0]!.area).toBeCloseTo(100, 2);
    expect((a.features.at(-1)!.feature as { proposal?: { by: string } }).proposal!.by).toMatch(/test-model/);
    if (mode === undefined) delete process.env.ZHINU_AGENT_EDITS; else process.env.ZHINU_AGENT_EDITS = mode;
    ai.close();
    const q = await bring("Plain", PLATE);
    bad(await direct(q, "thin-body", { within: 0.01 }), /no triangle can go/, 4000);
    await expect(direct(q, "thin-body", { within: 0 })).rejects.toThrow(/more than 0/);
  }, 300_000);
});
