/**
 * What the review of batch 43 m1b (Niulang 0249) tried to break: names on a part that is the same both ways round, copies and other halves
 * whose first body changes, a cut along a face of a part lying askew, an agent's edits, and how long the server's thread is held.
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
import { monitorEventLoopDelay } from "node:perf_hooks";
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

describe("the rest of mesh editing, tried to break", () => {
  let dir: string, http: Server, s: Awaited<ReturnType<typeof connectSession<Methods & NiulangSessionMethods>>>;
  const connect = (who: Actor) => connectSession<Methods & NiulangSessionMethods>(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, who, WebSocket as never);
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-meshrev-"));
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

  const drop = (feature: string) => s.call("niulang.feature.delete", { feature } as never) as Promise<unknown>;
  const bodies = async (item: string) => ((await s.call("niulang.item.get", { item })) as unknown as { bodies: { body: { id: string } }[] }).bodies.map((b) => b.body.id);

  it("a plate mirrored across its own middle: the two ends change places, their names with them; so does one named after, when the mirror goes", async () => {
    const p = await bring("Same", PLATE), l = await name(p.body, "Left", [0, 10, 2.5]), r = await name(p.body, "Right", [40, 10, 2.5]);
    const m = good(await direct(p, "mirror-body", { plane: { origin: [20, 0, 0], normal: [1, 0, 0] } }), 4000, 2);
    near((await refAt(p.item, l.id)).geometry.origin, [40, 10, 2.5]); near((await refAt(p.item, l.id)).geometry.normal, [1, 0, 0], 4);
    near((await refAt(p.item, r.id)).geometry.origin, [0, 10, 2.5]);
    const top = await name(p.body, "After", [20, 0, 2.5]);
    const t = good(await direct(p, "rotate-body", { axis: { origin: [20, 10, 0], dir: [0, 0, 1] }, angle: 180 }), 4000, 2); // lies as it did again
    near((await refAt(p.item, l.id)).geometry.origin, [0, 10, 2.5]);
    near((await refAt(p.item, top.id)).geometry.origin, [20, 20, 2.5]);
    await drop(m.changed.at(-1)!); // the turn alone is left
    near((await refAt(p.item, l.id)).geometry.origin, [40, 10, 2.5]);
    near((await refAt(p.item, top.id)).geometry.origin, [20, 20, 2.5]);
    await undo();
    near((await refAt(p.item, l.id)).geometry.origin, [0, 10, 2.5]);
    await suppress(t.changed.at(-1)!, true);
    near((await refAt(p.item, top.id)).geometry.origin, [20, 0, 2.5]);
    near((await refAt(p.item, r.id)).geometry.origin, [0, 10, 2.5]);
  }, 240_000);

  it("a copy whose first body loses the named face: the copy's name is lost or gone, never on another face; its first body undone, it is back", async () => {
    const p = await bring("First", PLATE), end = await name(p.body, "End", [40, 10, 2.5]);
    const c = good(await direct(p, "move-body", { move: [0, 100, 0], copy: true }), 4000, 2);
    const mine = async () => (await refs(p.item)).find((r) => r.id !== end.id && r.id.endsWith(end.id.replace(/^ref-/, "")));
    near((await mine())!.geometry.origin, [40, 110, 2.5]);
    await add(p, { feature: "split", plane: { origin: [30, 0, 0], normal: [1, 0, 0] }, keep: "back" }); // End goes
    good(await get(c.body.id), 3000, 2);
    const gone = await mine();
    expect(!gone || gone.lost).toBe(true);
    await undo();
    good(await get(c.body.id), 4000, 2);
    const again = await mine();
    expect(again?.lost).toBeFalsy();
    near(again!.geometry.origin, [40, 110, 2.5]);
  }, 240_000);

  it("the other half after the first body's split is suppressed, edited or deleted: it follows, or says why it can't", async () => {
    const p = await bring("Two", PLATE), a = await add(p, { feature: "split", plane: { origin: [15, 0, 0], normal: [1, 0, 0] }, keep: "back", otherSide: true });
    const other = (await bodies(p.item)).find((b) => b !== p.body)!, half = a.changed[0]!;
    good(await get(other), 2500, 2);
    const cut = await s.call("niulang.feature.add", { item: p.item, body: other, feature: { feature: "pocket", sketch: rect([30, 5], 5, 5, at(5)), length: 2 } as never }) as Got;
    good(cut, 2450, 2);
    await edit(half, { plane: { origin: [10, 0, 0], normal: [1, 0, 0] } });
    good(await get(other), 2950, 2);
    good(await add(p, { feature: "pocket", sketch: rect([2, 2], 4, 4, at(5)), length: 1 }), 984, 2); // after the split: the other half doesn't have it
    good(await get(other), 2950, 2);
    await suppress(half, true);
    const now = await get(other), said = now.features[0]!.status;
    expect(said.status === "ok" ? vol(now) : said.error ?? said.status).toBeDefined();
    if (said.status === "ok") expect(vol(now)).toBeCloseTo(2950, 1);
    await suppress(half, false);
    good(await get(other), 2950, 2);
    // Deleted, the other half keeps its last shape and, built again, says why it can't be (as an exact one does, Niulang D0155).
    await drop(half);
    expect(vol(await get(other))).toBeCloseTo(2950, 2);
    await expect(s.call("niulang.body.recompute", { body: other })).rejects.toThrow(/to take the other side of/);
    await undo();
    good(await get(other), 2950, 2);
  }, 300_000);

  it("a step lying askew, cut along the step's own face by its name: only what stands on it stays", async () => {
    const p = await bring("Step", askew(PLATE)), up = await bring("Tower", askew(box([5, 5, 4], [15, 15, 20])));
    good(await add(p, { feature: "boolean", operation: "join", bodies: [up.body] }), 5500, 1);
    await s.call("niulang.ref.name", { body: p.body, name: "Shoulder", faces: [(await s.call("niulang.body.faces", { body: p.body, limit: 500 })).faces.map((x) => ({ x, d: Math.hypot(...x.at.map((v, k) => v - turn([20, 10, 5])[k]!)) })).filter((f) => f.x.area !== undefined && Math.abs(f.x.area - 700) < 1)[0]!.x.face] });
    const a = good(await add(p, { feature: "split", face: "Shoulder", keep: "front" }), 1500, 1);
    expect(a.tree.result!.area!).toBeCloseTo(200 + 4 * 150, 0); // with a skin of the shoulder on it: 1400 more
  }, 240_000);

  it("an agent's mend, move and cut each wait as a proposal", async () => {
    const ai = await connect({ kind: "agent", id: "chat-2", model: "test-model", provider: "test (local)", onBehalfOf: "Ben" }), mode = process.env.ZHINU_AGENT_EDITS;
    process.env.ZHINU_AGENT_EDITS = "propose";
    try {
      const p = await bring("Agents", PLATE.slice(1));
      const did = [await ai.call("niulang.direct", { op: "mend-body", body: p.body, hole: 50, reason: "it is open" } as never), await ai.call("niulang.direct", { op: "move-body", body: p.body, move: [1, 0, 0], reason: "to the edge" } as never), await ai.call("niulang.feature.add", { item: p.item, body: p.body, feature: { feature: "split", plane: { origin: [21, 0, 0], normal: [1, 0, 0] }, keep: "back" } as never, reason: "half" })] as Got[];
      for (const a of did) expect((a.features.at(-1)!.feature as { proposal?: { by: string } }).proposal?.by).toMatch(/test-model/);
      expect(vol(did[2]!)).toBeCloseTo(2000, 2);
    } finally { if (mode === undefined) delete process.env.ZHINU_AGENT_EDITS; else process.env.ZHINU_AGENT_EDITS = mode; ai.close(); }
  }, 180_000);

  it("a large mesh with named faces, moved and cut: the server's thread is not held for long", async () => {
    const N = 200, top: Tri[] = Array.from({ length: N * N }, (_, m): Tri[] => { const i = m % N, j = Math.floor(m / N), q = (a: number, b: number): V => [a / 2, b / 2, 5]; return [[q(i, j), q(i + 1, j), q(i + 1, j + 1)], [q(i, j), q(i + 1, j + 1), q(i, j + 1)]]; }).flat();
    const rim: Tri[] = [], c: V = [50, 50, 0];
    for (let i = 0; i < N; i++) for (const [a, b] of [[[i / 2, 0], [(i + 1) / 2, 0]], [[100, i / 2], [100, (i + 1) / 2]], [[100 - i / 2, 100], [100 - (i + 1) / 2, 100]], [[0, 100 - i / 2], [0, 100 - (i + 1) / 2]]] as [number, number][][]) { const [p, q] = [a!, b!]; rim.push([[...p, 0], [...q, 0], [...q, 5]], [[...p, 0], [...q, 5], [...p, 5]], [c, [...q, 0], [...p, 0]]); }
    const p = await bring("Large", [...top, ...rim]);
    await name(p.body, "Top", [50, 50, 5]);
    const h = monitorEventLoopDelay({ resolution: 5 });
    h.enable();
    good(await direct(p, "move-body", { move: [0, 0, 10] }), 50_000, 0);
    const moved = h.max / 1e6; h.reset();
    good(await add(p, { feature: "split", plane: { origin: [50, 0, 0], normal: [1, 0, 0] }, keep: "back" }), 25_000, 0);
    const cut = h.max / 1e6; h.disable();
    process.stderr.write(`HELD moved ${Math.round(moved)} ms, cut ${Math.round(cut)} ms, ${top.length + rim.length} triangles\n`);
  }, 300_000);
});
