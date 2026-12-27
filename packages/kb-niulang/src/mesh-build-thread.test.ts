/**
 * A mesh body built in a thread of its own (batch 44 M, Niulang 0253), through the session: the server answers others while a
 * large one's faces are found again, one that takes too long is stopped alone and nothing of it is kept, and the threads stay
 * within their bounds.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type NiulangSessionMethods, rectangleSketch, type Vec3 } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { box, stlBinary } from "@qixi/step/testing/meshes";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { serve } from "@zhinu/server";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { MESH_BUILD, meshBuildThreads } from "./mesh-build-thread.ts";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";

type V = [number, number, number];
type Tri = [V, V, V];
/** A 100 × 100 × 10 plate whose top and bottom are `n` × `n` squares of two triangles: large flat faces of very many triangles. */
function fineplate(n: number): Tri[] {
  const at = (i: number) => (100 * i) / n, out: Tri[] = [];
  const quad = (a: V, b: V, c: V, d: V) => { out.push([a, b, c], [a, c, d]); };
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      quad([at(i), at(j), 10], [at(i + 1), at(j), 10], [at(i + 1), at(j + 1), 10], [at(i), at(j + 1), 10]);
      quad([at(i), at(j), 0], [at(i), at(j + 1), 0], [at(i + 1), at(j + 1), 0], [at(i + 1), at(j), 0]);
    }
    quad([at(i), 0, 0], [at(i + 1), 0, 0], [at(i + 1), 0, 10], [at(i), 0, 10]);
    quad([at(i + 1), 100, 0], [at(i), 100, 0], [at(i), 100, 10], [at(i + 1), 100, 10]);
    quad([0, at(i + 1), 0], [0, at(i), 0], [0, at(i), 10], [0, at(i + 1), 10]);
    quad([100, at(i), 0], [100, at(i + 1), 0], [100, at(i + 1), 10], [100, at(i), 10]);
  }
  return out;
}
const stl = (t: Tri[]): Buffer => {
  const b = Buffer.alloc(84 + 50 * t.length);
  b.writeUInt32LE(t.length, 80);
  t.forEach((x, i) => x.forEach((v, j) => v.forEach((c, k) => b.writeFloatLE(c, 84 + 50 * i + 12 + 12 * j + 4 * k))));
  return b;
};
const SMALL = Buffer.from(stlBinary(box([0, 0, 0], [40, 20, 5])));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("a mesh body built in its own thread", () => {
  const usual = { ...MESH_BUILD };
  let dir: string, http: Server, ben: Awaited<ReturnType<typeof connect>>, mei: typeof ben;
  const connect = (who: Actor) => connectSession<Methods & NiulangSessionMethods>(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, who, WebSocket as never);
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-meshthread-"));
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    ben = await connect({ kind: "human", id: "Ben" });
    mei = await connect({ kind: "human", id: "Mei" });
  }, 60_000);
  afterEach(() => { Object.assign(MESH_BUILD, usual); });
  afterAll(() => { ben?.close(); mei?.close(); serverEngine().close(); http?.close(); delete process.env.ZHINU_FEATURES; rmSync(dir, { recursive: true, force: true }); });

  type S = typeof ben;
  const bring = (s: S, name: string, data: Buffer) => s.call("niulang.step.import", { file: `${name}.stl`, another: true, data: data.toString("base64"), unit: "mm" }) as Promise<{ item: string; body: string; step: string }>;
  const pocket = (s: S, p: { item: string; body: string }, at: [number, number], z: number) => {
    const { id: _i, ...sketch } = rectangleSketch({ id: "x", width: 5, height: 5, at, plane: { origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] } });
    return s.call("niulang.feature.add", { item: p.item, body: p.body, feature: { feature: "pocket", sketch, length: 2 } as never });
  };
  const top = async (s: S, p: { body: string }) => {
    const { faces } = await s.call("niulang.body.faces", { body: p.body, limit: 50 });
    return s.call("niulang.ref.name", { body: p.body, name: "Top", faces: [faces.find((f) => (f.dir?.[2] ?? 0) > 0.99)!.face] });
  };
  type Built = Awaited<ReturnType<typeof pocket>>;
  const topNow = async (s: S, p: { item: string }) => ((await s.call("niulang.item.get", { item: p.item })) as unknown as { bodies: { refs: { name: string; lost?: boolean; faces: { area: number; centroid: Vec3 }[] }[] }[] }).bodies[0]!.refs.find((r) => r.name === "Top")!;

  it("finds a large named face again, right, while someone else's small body is cut and calls are answered", async () => {
    const big = await bring(ben, "Large", stl(fineplate(130))), small = await bring(mei, "Small", SMALL); // 68 640 triangles
    await top(ben, big);
    const small1 = await pocket(mei, small, [2, 2], 5); // the engine and the threads are up
    expect(small1.tree.result!.volume).toBeCloseTo(4000 - 50, 1);
    let done = false;
    const building = pocket(ben, big, [20, 20], 10).then((a) => { done = true; return a; });
    const beside = await pocket(mei, small, [20, 2], 5);
    expect(beside.tree.result!.volume).toBeCloseTo(4000 - 100, 1);
    expect(done).toBe(false); // Mei's small one didn't wait for all of Ben's
    const a = (await building) as Built;
    expect(a.tree.result!.volume).toBeCloseTo(100_000 - 50, 0);
    const t = await topNow(ben, big);
    expect(t.lost).toBeFalsy();
    expect(t.faces).toHaveLength(1);
    expect(t.faces[0]!.area).toBeCloseTo(10_000 - 25, 0);
    expect(meshBuildThreads.now).toBeLessThanOrEqual(MESH_BUILD.threads);
  }, 180_000);

  it("a build that takes too long is stopped alone: refused in words, nothing of it kept, and the next one works", async () => {
    // Large, so that a stretch of its work is longer than the limit on any computer (a small one was done first on a fast
    // one: batch 46 item 1, seen on GitHub).
    const p = await bring(ben, "Slow", stl(fineplate(130)));
    const one = await pocket(ben, p, [20, 20], 10), file = readFileSync(join(dir, one.step));
    MESH_BUILD.ms = 20;
    await expect(pocket(ben, p, [40, 20], 10)).rejects.toThrow(/finding the mesh's faces again took over 0 s and was stopped/);
    Object.assign(MESH_BUILD, usual);
    const now = (await ben.call("niulang.body.get", { body: p.body })) as unknown as Built;
    expect(now.features).toHaveLength(2);
    expect(readFileSync(join(dir, one.step)).equals(file)).toBe(true);
    expect((await pocket(ben, p, [40, 20], 10)).tree.result!.volume).toBeCloseTo(100_000 - 100, 0);
  }, 180_000);

  it("many at once share the threads there may be, one after another reuses one, and idle ones end", async () => {
    MESH_BUILD.idleMs = 300;
    // Brought in and first cut one at a time: a body's record moves then, which another call reading the folder can trip over (batch 44 M's report).
    const parts: Awaited<ReturnType<typeof bring>>[] = [];
    for (const n of [1, 2, 3, 4, 5]) { const p = await bring(n % 2 ? ben : mei, `Many ${n}`, SMALL); await pocket(n % 2 ? ben : mei, p, [30, 2], 5); parts.push(p); }
    let most = 0;
    const look = setInterval(() => { most = Math.max(most, meshBuildThreads.now); }, 5);
    const all = await Promise.all(parts.map((p, i) => pocket(i % 2 ? mei : ben, p, [2, 2], 5)));
    expect(all.map((a) => Math.round(a.tree.result!.volume!))).toEqual([3900, 3900, 3900, 3900, 3900]);
    const before = meshBuildThreads.started;
    await pocket(ben, parts[0]!, [20, 2], 5);
    expect(meshBuildThreads.started - before).toBeLessThanOrEqual(1);
    // Asked just as the idle one ends: never given one that is ending.
    for (let i = 0; i < 6; i++) { await wait(270 + 12 * i); await pocket(ben, parts[0]!, [2 + 5.5 * i, 10], 5); }
    clearInterval(look);
    expect(most).toBeLessThanOrEqual(MESH_BUILD.threads);
    for (let i = 0; i < 100 && meshBuildThreads.now; i++) await wait(100);
    expect(meshBuildThreads.now).toBe(0);
  }, 180_000);
});
