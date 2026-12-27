/** Harder cases of batch 43 m1b (Niulang 0249): awkward meshes, limits, and histories that change under a moved or cut mesh. */
import { mkdtempSync, rmSync } from "node:fs";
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
const flip = (t: Tri[]) => t.map(([a, b, c]): Tri => [a, c, b]);
/** A tube along z: `n` sides, radii r and R. */
const tube = (n: number, r: number, R: number, h: number): Tri[] => {
  const at = (i: number, q: number, z: number): V => [q * Math.cos((2 * Math.PI * (i % n)) / n), q * Math.sin((2 * Math.PI * (i % n)) / n), z];
  const quad = (a: V, b: V, c: V, d: V): Tri[] => [[a, b, c], [a, c, d]];
  return Array.from({ length: n }, (_, i) => [
    ...quad(at(i, R, 0), at(i + 1, R, 0), at(i + 1, R, h), at(i, R, h)), ...quad(at(i + 1, r, 0), at(i, r, 0), at(i, r, h), at(i + 1, r, h)),
    ...quad(at(i, r, h), at(i, R, h), at(i + 1, R, h), at(i + 1, r, h)), ...quad(at(i + 1, r, 0), at(i + 1, R, 0), at(i, R, 0), at(i, r, 0)),
  ]).flat();
};
const stl = (tris: Tri[]): Buffer => {
  const b = Buffer.alloc(84 + 50 * tris.length);
  b.writeUInt32LE(tris.length, 80);
  tris.forEach((t, i) => t.forEach((v, j) => v.forEach((x, k) => b.writeFloatLE(x, 84 + 50 * i + 12 + 12 * j + 4 * k))));
  return b;
};
const TOP = (z: number): Plane => ({ origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] });

describe("mesh editing, harder", () => {
  let dir: string, http: Server, s: Awaited<ReturnType<typeof connectSession<Methods & NiulangSessionMethods>>>;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-meshhard-"));
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    s = await connectSession<Methods & NiulangSessionMethods>(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, ben, WebSocket as never);
  }, 60_000);
  afterAll(() => { s?.close(); serverEngine().close(); http?.close(); delete process.env.ZHINU_FEATURES; rmSync(dir, { recursive: true, force: true }); });
  type P = { item: string; body: string };
  type As = { item: { id: string }; placed: { instance: string }[] };
  const bring = (name: string, t: Tri[]) => s.call("niulang.step.import", { file: `${name}.stl`, another: true, data: stl(t).toString("base64"), unit: "mm" }) as Promise<P>;
  const rect = (from: [number, number], w: number, h: number, plane: Plane) => { const { id: _i, ...r } = rectangleSketch({ id: "x", width: w, height: h, at: from, plane }); return r; };
  const add = (p: P, feature: Record<string, unknown>) => s.call("niulang.feature.add", { item: p.item, body: p.body, feature: feature as never });
  type Got = Awaited<ReturnType<typeof add>>;
  const direct = (p: { body: string }, op: string, more: Record<string, unknown>) => s.call("niulang.direct", { op, body: p.body, ...more } as never) as Promise<Got>;
  const good = (a: Got, volume: number, digits = 1) => { expect(a.features.map((f) => f.status.error ?? f.status.status).filter((x) => x !== "ok" && x !== "suppressed")).toEqual([]); expect(a.tree.result!.volume!).toBeCloseTo(volume, digits); return a; };
  const face = async (body: string, near: V) => {
    const { faces } = await s.call("niulang.body.faces", { body, limit: 500 });
    const f = faces.map((x) => ({ x, d: Math.hypot(...x.at.map((v, k) => v - near[k]!)) })).sort((a, b) => a.d - b.d)[0]!;
    expect(f.d).toBeLessThan(0.05);
    return f.x.face;
  };
  const refAt = async (item: string, id: string) => ((await s.call("niulang.item.get", { item })) as unknown as { bodies: { refs: { id: string; lost?: boolean; faces: { area: number }[]; geometry: { origin?: V; normal?: V; dir?: V } }[] }[] }).bodies.flatMap((b) => b.refs).find((r) => r.id === id)!;

  it("a shape with an empty room inside: moved, mirrored, scaled and cut through the room, it stays hollow", async () => {
    const p = await bring("Hollow", [...box([0, 0, 0], [30, 30, 30]), ...flip(box([10, 10, 10], [20, 20, 20]))]);
    good(await direct(p, "mirror-body", { plane: { normal: [1, 1, 0] } }), 26000, 1);
    good(await direct(p, "scale-body", { factor: 0.1 }), 26, 3);
    good(await direct(p, "scale-body", { factor: 10 }), 26000, 0);
    // Mirrored across x + y = 0: it lies from −30 to 0. Cut through the middle of the room.
    good(await add(p, { feature: "split", plane: { origin: [-15, 0, 0], normal: [1, 0, 0] }, keep: "front" }), 13000, 0);
  }, 180_000);

  it("a tube: turned about its own bore by name, scaled about a point off it, its bore still a cylinder of the right size", async () => {
    const n = 96, one = (n / 2) * Math.sin((2 * Math.PI) / n) * (100 - 25) * 20;
    const p = await bring("Tube", tube(n, 5, 10, 20));
    const { faces } = await s.call("niulang.body.faces", { body: p.body }), bore = faces.find((f) => f.surface === "cylinder" && f.hollow)!;
    const ref = await s.call("niulang.ref.name", { body: p.body, name: "Bore", faces: [bore.face] });
    await direct(p, "rotate-body", { axisRef: "Bore", angle: 30 });
    await direct(p, "rotate-body", { axis: { origin: [0, 0, 0], dir: [1, 0, 0] }, angle: 90 });
    const a = good(await direct(p, "scale-body", { factor: 3, about: [100, 0, 0] }), 27 * one, 0);
    const r = await refAt(p.item, ref.id);
    expect(r.lost).toBeFalsy();
    const big = (await s.call("niulang.body.faces", { body: p.body })).faces.find((f) => f.surface === "cylinder" && f.hollow)!;
    expect(big.ref).toBe("Bore");
    expect(big.radius).toBeCloseTo(15, 1);
    expect(Math.abs(big.dir![1])).toBeCloseTo(1, 5);
    // Fewer triangles in the round part, still within the distance; the bore stays a bore, or is said lost, never another face.
    const t = await direct(p, "thin-body", { within: 0.05 });
    expect(["ok", "failed"]).toContain(t.features.at(-1)!.status.status);
    const now = await refAt(p.item, ref.id), named = (await s.call("niulang.body.faces", { body: p.body })).faces.filter((f) => f.ref === "Bore");
    expect(!!now.lost || named.every((f) => f.surface === "cylinder" && f.hollow === true)).toBe(true);
    expect(a.changed.length).toBeGreaterThan(0);
  }, 180_000);

  it("a pocket's own face as the mirror plane; the plane goes with an edit of the pocket and of a move before it", async () => {
    const p = await bring("By a pocket", box([0, 0, 0], [40, 20, 5]));
    const k = await add(p, { feature: "pocket", sketch: rect([30, 5], 10, 10, TOP(5)), type: "through-all" }); // open to the +x end; its back wall is at x = 30
    good(k, 3500, 2);
    const m = await direct(p, "move-body", { move: [100, 0, 0] });
    const wall = await s.call("niulang.ref.name", { body: p.body, name: "Back wall", faces: [await face(p.body, [130, 10, 2.5])] });
    const a = good(await direct(p, "mirror-body", { planeRef: "Back wall" }), 3500, 2);
    expect(a.tree.result!.bbox![0][0]).toBeCloseTo(120, 3);
    expect(a.tree.result!.bbox![1][0]).toBeCloseTo(160, 3);
    expect((await refAt(p.item, wall.id)).geometry.origin![0]).toBeCloseTo(130, 3);
    const b = good(await s.call("niulang.feature.edit", { feature: m.changed.at(-1)!, set: { by: [0, 0, 0.5] } }) as Got, 3500, 2);
    expect(b.tree.result!.bbox![1][0]).toBeCloseTo(60, 3); // mirrored across x = 30
    expect(b.tree.result!.bbox![0][0]).toBeCloseTo(20, 3);
  }, 180_000);

  it("a copy of a comb, a tooth of the copy named by hand: the comb moved by one tooth, the name stays with its tooth", async () => {
    const p = await bring("Comb", [0, 1, 2, 3].flatMap((i) => box([10 * i, 0, 0], [10 * i + 4, 10, 10])));
    const c = await direct(p, "move-body", { move: [0, 50, 0], copy: true });
    const third = await s.call("niulang.ref.name", { body: c.body.id, name: "Third", faces: [await face(c.body.id, [22, 55, 10])] });
    const m = await direct(p, "move-body", { move: [10, 0, 0] });
    const where = async () => { const r = await refAt(p.item, third.id); expect(r.lost).toBeFalsy(); return r.geometry.origin!.map((x) => +x.toFixed(3)); };
    expect(await where()).toEqual([32, 55, 10]);
    await s.call("niulang.feature.edit", { feature: m.changed.at(-1)!, set: { by: [-10, 0, 0] } });
    expect(await where()).toEqual([12, 55, 10]);
    await s.call("niulang.undo", {} as never);
    await s.call("niulang.undo", {} as never);
    expect(await where()).toEqual([22, 55, 10]);
  }, 180_000);

  it("against an exact twin, nothing square to an axis: turned, scaled, mirrored, split and overlapped, the same volume, area and box each time", async () => {
    const m = await bring("Twin mesh", box([0, 0, 0], [40, 20, 5]));
    const pad = async (item: string, from: [number, number], w: number, h: number, z: number, length: number) => { const a = await s.call("niulang.feature.add", { item, itemTitle: item, newBody: true, feature: { feature: "pad", sketch: rect(from, w, h, TOP(z)), length } as never }); return { item, body: a.body.id }; };
    const e = await pad("twin-exact", [0, 0], 40, 20, 0, 5);
    const steps: ((p: P) => Promise<Got>)[] = [
      (p) => direct(p, "rotate-body", { axis: { origin: [3, 1, 0], dir: [1, 2, 3] }, angle: 37 }),
      (p) => direct(p, "scale-body", { factor: 1.7, about: [5, -4, 2] }),
      (p) => direct(p, "mirror-body", { plane: { origin: [3, 1, 2], normal: [1, 2, -1] } }),
      (p) => add(p, { feature: "split", plane: { origin: [-10, -20, 28], normal: [1, 1, 1] }, keep: "front" }),
      async (p) => { const t = await pad(p.item, [-200, -200], 400, 195, -100, 300); return add(p, { feature: "boolean", operation: "intersect", bodies: [t.body] }); },
      (p) => direct(p, "move-body", { move: [1.234, -5.678, 9.1] }),
    ];
    const seen: number[] = [];
    for (const [i, step] of steps.entries()) {
      const [a, b] = [await step(m), await step(e)];
      const [x, y] = [a, b].map((g) => { expect(g.features.map((f) => f.status.error ?? f.status.status), `step ${i}`).toEqual(g.features.map(() => "ok")); return g.tree.result!; });
      expect(x!.volume! / y!.volume!, `step ${i}`).toBeCloseTo(1, 5);
      expect(x!.area! / y!.area!, `step ${i}`).toBeCloseTo(1, 5);
      x!.bbox!.flat().forEach((v, k) => expect(Math.abs(v - y!.bbox!.flat()[k]!), `step ${i}`).toBeLessThan(0.01));
      seen.push(Math.round(y!.volume!));
    }
    // The cuts did cut something, or they'd prove nothing.
    expect(seen[3]).toBeLessThan(seen[2]!);
    expect(seen[4]).toBeLessThan(seen[3]!);
  }, 240_000);

  it("overlap: names on both, a tool with two pieces, and a face lying on a face leaves no skin", async () => {
    const p = await bring("Flush", box([0, 0, 0], [40, 20, 5])), q = await bring("Two posts", [...box([0, 0, 0], [10, 20, 9]), ...box([30, 0, -3], [40, 20, 5])]);
    const a = good(await add(p, { feature: "boolean", operation: "intersect", bodies: [q.body] }), 2000, 0);
    expect(a.tree.result!.bbox!.flat().map((x) => +x.toFixed(2) + 0)).toEqual([0, 0, 0, 40, 20, 5]);
    expect((await s.call("niulang.body.faces", { body: p.body })).total).toBe(12); // two plain blocks, nothing thin beside them
  }, 120_000);

  it("a big opening is never closed unasked, and a mend that would run into the part is refused", async () => {
    const cup = box([0, 0, 0], [30, 30, 30]).slice(0, 2).concat(box([0, 0, 0], [30, 30, 30]).slice(4)); // no top
    const p = await bring("Cup", cup);
    await expect(direct(p, "mend-body", { hole: 20 })).rejects.toThrow(/a hole 42\.5 mm across.*near \(15, 15, 30\)/);
    await expect(direct(p, "mend-body", {})).rejects.toThrow(/hole/);
    good(await direct(p, "mend-body", { hole: 42.5 }), 27000, 1);
    // Every triangle the wrong way round is turned; one flat sheet has no inside to give.
    const inside = await bring("Inside out", [...flip(box([0, 0, 0], [10, 10, 10]).slice(1))]);
    good(await direct(inside, "mend-body", { hole: 15 }), 1000, 2);
    const sheet = await bring("Sheet", box([0, 0, 0], [10, 10, 10]).slice(0, 2));
    await expect(direct(sheet, "mend-body", { hole: 100 })).rejects.toThrow(/closing it would run into the part[\s\S]*Nothing was changed/);
  }, 180_000);

  it("the assembly's opposite hand of a mesh part: made, or refused in words with nothing kept", async () => {
    const p = await bring("Left", [...box([0, 0, 0], [30, 10, 5]), ...box([0, 20, 0], [10, 30, 8])]);
    const id = async () => ((await s.call("niulang.items.list", {})) as { id: string; title: string }[]).map((x) => x.id);
    const as = (await s.call("niulang.assembly.create", { title: "Pair", parts: [{ item: p.item }] } as never)) as unknown as As;
    await s.call("niulang.assembly.mirror", { assembly: as.item.id, instances: [as.placed[0]!.instance], plane: { normal: [1, 0, 0] } } as never);
    const other = (await id()).find((x) => x.includes("opposite"))!;
    const v = (await s.call("niulang.item.get", { item: other })) as unknown as { bodies: { body: { id: string; mesh?: unknown } }[] };
    expect(v.bodies).toHaveLength(1);
    expect(v.bodies[0]!.body.mesh).toBeTruthy();
    good((await s.call("niulang.body.get", { body: v.bodies[0]!.body.id })) as unknown as Got, 2300, 2);
    const open = await bring("Open left", box([0, 0, 0], [30, 10, 5]).slice(1)), had = (await id()).length;
    const as2 = (await s.call("niulang.assembly.create", { title: "Pair 2", parts: [{ item: open.item }] } as never)) as unknown as As;
    await expect(s.call("niulang.assembly.mirror", { assembly: as2.item.id, instances: [as2.placed[0]!.instance], plane: { normal: [1, 0, 0] } } as never)).rejects.toThrow(/isn't closed/);
    expect((await id()).length).toBe(had + 1); // the assembly only
  }, 120_000);
});
