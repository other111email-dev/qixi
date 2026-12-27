/**
 * Mesh bodies built while others work (batch 44 rME, a review of Niulang 0253): a thread used again works for the person who
 * asked now; a stopped build leaves no shape in the engine; and what comes in while a build runs (a feature, a name) isn't
 * lost when its older result arrives.
 */
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Engine, type NiulangSessionMethods, rectangleSketch } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { box, stlBinary } from "@qixi/step/testing/meshes";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { serve } from "@zhinu/server";
import { asPerson, whose } from "@zhinu/server/turns";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { bodyBuildsNow } from "./body.ts";
import { buildMeshInThread, MESH_BUILD } from "./mesh-build-thread.ts";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";

const usual = { ...MESH_BUILD };
afterEach(() => { Object.assign(MESH_BUILD, usual); });

type V = [number, number, number];
type Tri = [V, V, V];
/** A 100 × 100 × 10 plate of `n` × `n` squares above and below. */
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

describe("one build's thread", () => {
  let dir: string, file: string;
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "niulang-meshbuild-")); file = join(dir, "part.stl"); writeFileSync(file, SMALL); });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const sketch = rectangleSketch({ id: "s", width: 5, height: 5, at: [5, 5], plane: { origin: [0, 0, 5], normal: [0, 0, 1], xDir: [1, 0, 0] } });
  /** A pocket on the small part, the engine played by `call`. */
  const build = (call: (method: string, params: Record<string, unknown>) => Promise<unknown>) => buildMeshInThread({ call, close() { /* none */ } } as unknown as Engine, {
    by: "Ben", original: file, others: {}, refs: [], copied: undefined,
    plan: [{ feature: { id: "f0", feature: "imported", title: "Part", mesh: { format: "stl", unit: "mm" } } }, { feature: { id: "f1", feature: "pocket", title: "Pocket" } }] as never,
    steps: [{ id: "f0", op: "imported", step: "" }, { id: "f1", op: "pocket", sketch, length: 2 }] as never,
  });

  it("asks for the person whose build it is, also in a thread started for someone else", async () => {
    const heard: string[] = [];
    for (const who of ["Ben", "Mei"]) await asPerson(who, () => build(async () => { heard.push(whose()); throw new Error("no engine here"); }));
    expect(heard).toEqual(["Ben", "Mei"]);
  }, 60_000);

  it("stopped, it leaves nothing in the engine: not what it held, nor what was still being made", async () => {
    const big = fineplate(60).flat(2);
    const run = async (slow: "tessellate" | "build") => {
      const held = new Set<string>();
      let n = 0;
      await expect(build(async (method, params) => {
        if (method === "release") { for (const s of params.shapes as string[]) held.delete(s); return { released: 1 }; }
        if (method === "tessellate") { MESH_BUILD.ms = 0; return { position: big, index: big.slice(0, big.length / 3).map((_, i) => i), faces: [{ first: 0, last: big.length / 9 - 1 }] }; }
        held.add(`s${++n}`);
        if (slow === "build") MESH_BUILD.ms = 0;
        return { shape: `s${n}`, steps: [{ feature: "f1", status: "ok" }], names: [] };
      })).rejects.toThrow(/was stopped/);
      Object.assign(MESH_BUILD, usual);
      await expect.poll(() => [...held]).toEqual([]);
      expect(n).toBe(1);
    };
    await run("tessellate");
    await run("build");
  }, 60_000);
});

describe("a body others change while it is built", () => {
  let dir: string, http: Server, ben: Awaited<ReturnType<typeof connect>>, mei: typeof ben;
  const connect = (who: Actor) => connectSession<Methods & NiulangSessionMethods>(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, who, WebSocket as never);
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-meshtogether-"));
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    ben = await connect({ kind: "human", id: "Ben" });
    mei = await connect({ kind: "human", id: "Mei" });
  }, 60_000);
  afterAll(() => { ben?.close(); mei?.close(); serverEngine().close(); http?.close(); delete process.env.ZHINU_FEATURES; rmSync(dir, { recursive: true, force: true }); });

  type S = typeof ben;
  type P = { item: string; body: string; step: string };
  const bring = (s: S, name: string, data: Buffer) => s.call("niulang.step.import", { file: `${name}.stl`, another: true, data: data.toString("base64"), unit: "mm" }) as Promise<P>;
  const pocket = (s: S, p: P, at: V) => {
    const { id: _i, ...sketch } = rectangleSketch({ id: "x", width: 5, height: 5, at: [at[0], at[1]], plane: { origin: [0, 0, at[2]], normal: [0, 0, 1], xDir: [1, 0, 0] } });
    return s.call("niulang.feature.add", { item: p.item, body: p.body, feature: { feature: "pocket", sketch, length: 2 } as never });
  };
  const get = (s: S, p: P) => s.call("niulang.body.get", { body: p.body });

  it("two people's features on one body both stay, though the later build is done first", async () => {
    const p = await bring(ben, "Shared", SMALL);
    await pocket(ben, p, [2, 2, 5]);
    // His build is held up in the engine, as by a long one of his before it.
    const e = serverEngine(), call = e.call;
    let go = () => {};
    const held = new Promise<void>((f) => { go = f; });
    e.call = (async (m: string, params: never, opts?: { by?: string }) => { if (m === "build" && opts?.by === "Ben") await held; return call.call(e, m as never, params, opts as never); }) as typeof call;
    let his: ReturnType<typeof pocket>;
    try {
      his = pocket(ben, p, [12, 2, 5]);
      await expect.poll(async () => (await get(mei, p)).text, { timeout: 30_000 }).toContain("Building now");
      const hers = await pocket(mei, p, [22, 2, 5]);
      expect(hers.tree.result!.volume).toBeCloseTo(4000 - 150, 1);
    } finally {
      go();
      e.call = call;
    }
    const a = await his;
    expect(a.features).toHaveLength(4);
    for (const x of [a, await get(ben, p)]) expect(x.tree.result!.volume).toBeCloseTo(4000 - 150, 1);
    const faces = await ben.call("niulang.body.faces", { body: p.body, limit: 100 }); // the file itself
    expect(faces.faces.filter((f) => f.area > 24.9 && f.area < 25.1)).toHaveLength(3); // three pockets' floors
    expect(bodyBuildsNow()).toBe(0);
  }, 180_000);

  it("a name given to a face while it is built is kept", async () => {
    const p = await bring(ben, "Named", stl(fineplate(80)));
    const { faces } = await ben.call("niulang.body.faces", { body: p.body, limit: 50 });
    const ref = await ben.call("niulang.ref.name", { body: p.body, name: "Top", faces: [faces.find((f) => (f.dir?.[2] ?? 0) > 0.99)!.face] });
    await pocket(ben, p, [20, 20, 10]);
    const building = pocket(ben, p, [40, 20, 10]);
    await expect.poll(async () => (await get(mei, p)).text, { timeout: 60_000 }).toContain("Building now");
    await mei.call("niulang.ref.rename", { ref: ref.id, name: "Lid side" } as never);
    await building;
    const item = (await ben.call("niulang.item.get", { item: p.item })) as unknown as { bodies: { refs: { id: string; name: string; faces: { area: number }[] }[] }[] };
    const now = item.bodies[0]!.refs.find((r) => r.id === ref.id)!;
    expect(now.name).toBe("Lid side");
    expect(now.faces[0]!.area).toBeCloseTo(10_000 - 50, 0);
  }, 180_000);

  it("no half-written or temporary file is left beside the built shapes", () => {
    const left = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tmp") && !f.includes("_kb"));
    expect(left).toEqual([]);
    expect(existsSync(dir)).toBe(true);
  });
});
