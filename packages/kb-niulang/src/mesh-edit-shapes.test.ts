/**
 * A mesh cut into and added to, the harder shapes and histories (batch 43 m1, Niulang 0247): each against a volume worked out by
 * hand or the same features on an exact body of the same size. Grown from the script the review (rm1) wrote and had no turn to run.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FEATURE_SCHEMA_VERSION, type NiulangSessionMethods, rectangleSketch } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";

const ben: Actor = { kind: "human", id: "Ben" };
type V = [number, number, number];
type Tri = [V, V, V];
type Plane = { origin: V; normal: V; xDir: V };
function box(lo: V, hi: V): Tri[] {
  const p = (i: number): V => [i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]];
  return ([[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]] as const).flatMap(([a, b, c, d]): Tri[] => [[p(a), p(b), p(c)], [p(a), p(c), p(d)]]);
}
function stl(tris: Tri[]): Buffer {
  const b = Buffer.alloc(84 + 50 * tris.length);
  b.writeUInt32LE(tris.length, 80);
  tris.forEach((t, i) => t.forEach((v, j) => v.forEach((x, k) => b.writeFloatLE(x, 84 + 50 * i + 12 + 12 * j + 4 * k))));
  return b;
}
const plate = () => box([0, 0, 0], [40, 20, 5]); // 4000 mm³
// Turned so that no coordinate is round: faces and tools never meet to the last digit.
const [c1, s1, c2, s2] = [Math.cos(0.5), Math.sin(0.5), Math.cos(0.35), Math.sin(0.35)];
const turn = ([x, y, z]: V): V => { const u = c1 * x - s1 * y, w = s1 * x + c1 * y; return [u, c2 * w - s2 * z, s2 * w + c2 * z]; };
const askew = () => plate().map((t) => t.map(turn) as Tri);
const TOP: Plane = { origin: [0, 0, 5], normal: [0, 0, 1], xDir: [1, 0, 0] };
const at = (z: number): Plane => ({ ...TOP, origin: [0, 0, z] });
const ASKEW: Plane = { origin: turn([0, 0, 5]), normal: turn([0, 0, 1]), xDir: turn([1, 0, 0]) };

describe("a mesh cut into and added to: shapes and histories", () => {
  let dir: string, http: Server, s: Awaited<ReturnType<typeof connectSession<Methods & NiulangSessionMethods>>>;
  const connect = (who: Actor) => connectSession<Methods & NiulangSessionMethods>(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, who, WebSocket as never);
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-meshshapes-"));
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    s = await connect(ben);
  }, 60_000);
  afterAll(() => { s?.close(); serverEngine().close(); http?.close(); delete process.env.ZHINU_FEATURES; rmSync(dir, { recursive: true, force: true }); });

  type P = { item: string; body: string };
  const rect = (from: [number, number], w: number, h: number, plane: Plane = TOP) => { const { id: _i, ...r } = rectangleSketch({ id: "x", width: w, height: h, at: from, plane }); return r; };
  const points = (p: [number, number][], plane: Plane = TOP) => ({ title: "Holes", plane, elements: p.map((q, i) => ({ id: `p${i + 1}`, type: "point" as const, at: q })) });
  const hole = (p: [number, number][], plane: Plane = TOP, more: Record<string, unknown> = {}) => ({ feature: "hole", sketch: points(p, plane), size: "M3", hole: "simple", diameter: 3, ...more });
  const bring = async (name: string, bytes: Buffer, unit: "mm" | "inch" = "mm") => s.call("niulang.step.import", { file: `${name}.stl`, another: true, data: bytes.toString("base64"), unit });
  const add = (p: P, feature: Record<string, unknown>) => s.call("niulang.feature.add", { item: p.item, body: p.body, feature: feature as never });
  type Body = Awaited<ReturnType<typeof add>>;
  const get = async (p: P) => (await s.call("niulang.body.get", { body: p.body })) as unknown as Body;
  const vol = (a: Body) => a.tree.result!.volume!;
  const faces = (a: Body) => a.tree.result!.faces;
  const states = (a: Body) => a.features.map((f) => (f.status as { status: string }).status);
  const last = (a: Body) => a.features.at(-1)!.status as { status: string; error?: string };
  const good = (a: Body, volume: number, digits = 1) => { expect(last(a)).toMatchObject({ status: "ok" }); expect(vol(a)).toBeCloseTo(volume, digits); };
  const refs = async (item: string) => ((await s.call("niulang.item.get", { item })) as unknown as { bodies: { refs: { id: string; name: string; lost?: boolean; faces: { area: number; centroid: V }[]; geometry: { origin?: V } }[] }[] }).bodies.flatMap((b) => b.refs);
  const faceAt = async (body: string, near: V, surface = "plane") => (await s.call("niulang.body.faces", { body })).faces.filter((f) => f.surface === surface).map((x) => ({ x, d: Math.hypot(...x.at.map((v, k) => v - near[k]!)) })).sort((a, b) => a.d - b.d)[0]!;
  const name = async (body: string, n: string, near: V, surface = "plane") => { const f = await faceAt(body, near, surface); expect(f.d).toBeLessThan(0.05); return s.call("niulang.ref.name", { body, name: n, faces: [f.x.face] }); };

  it("the same as an exact body with the same feature: tilted sketches, both sides, tapers, blind holes", async () => {
    const a = 0.4, tilt: Plane = { origin: [20, 10, 5], normal: [Math.sin(a), 0, Math.cos(a)], xDir: [Math.cos(a), 0, -Math.sin(a)] };
    const cases: Record<string, Record<string, unknown>> = {};
    for (const [pn, plane, p] of [["mid", at(2), [5, 5]], ["tilt", tilt, [-4, -3]]] as [string, Plane, [number, number]][]) {
      const sketch = rect(p, 10, 6, plane);
      for (const feature of ["pad", "pocket"]) {
        cases[`${feature} ${pn}`] = { feature, sketch, length: 4 };
        cases[`${feature} ${pn} taper`] = { feature, sketch, length: 4, taper: 10 };
        cases[`${feature} ${pn} symmetric`] = { feature, sketch, length: 8, sideType: "symmetric" };
        cases[`${feature} ${pn} both, leaning`] = { feature, sketch, length: 4, length2: 1, sideType: "two-sides", taper: 10, taper2: -5 };
      }
      cases[`pocket ${pn} through`] = { feature: "pocket", sketch, type: "through-all" };
      cases[`pocket ${pn} through, both`] = { feature: "pocket", sketch, type: "through-all", sideType: "two-sides" };
      const two: [number, number][] = pn === "tilt" ? [[0, 0], [5, 3]] : [[8, 8], [20, 10]];
      cases[`hole ${pn} through`] = hole(two, plane);
      cases[`hole ${pn} blind`] = hole(two, plane, { depth: 1.5 });
    }
    cases["pocket top taper"] = { feature: "pocket", sketch: rect([5, 5], 10, 6), length: 1.5, taper: 10 };
    cases["pad top taper"] = { feature: "pad", sketch: rect([5, 5], 10, 6), length: 1.5, taper: -10 };
    cases["hole tilt countersink"] = hole([[0, 0]], tilt, { hole: "countersink", countersink: { diameter: 6, angle: 90 } });
    cases["hole tilt counterbore"] = hole([[0, 0]], tilt, { hole: "counterbore", counterbore: { diameter: 6, depth: 1 } });
    const m = await bring("M", stl(plate()));
    const x0 = await s.call("niulang.pad", { item: "exact", itemTitle: "Exact", sketch: rect([0, 0], 40, 20, at(0)), length: 5 } as never);
    const one = async (p: P, f: Record<string, unknown>) => { const r = await add(p, f), v = vol(r), st = last(r); await s.call("niulang.feature.delete", { feature: r.changed[0]! }); return { v, st: st.status, why: st.error }; };
    const off: string[] = [];
    for (const [n, f] of Object.entries(cases)) {
      const mm = await one(m, f), xx = await one({ item: "exact", body: x0.body.id }, f);
      // 0.35: a hole's flat sides (0.24 on 35 mm³) and what an end on a face goes past it.
      if (mm.st !== "ok" || xx.st !== "ok" || !(Math.abs(mm.v - xx.v) < 0.35) || Math.abs(xx.v - 4000) < 1) off.push(`${n}: mesh ${mm.v} ${mm.st} ${mm.why ?? ""} | exact ${xx.v} ${xx.st} ${xx.why ?? ""}`);
    }
    expect(off).toEqual([]);
  }, 600_000);

  it("a blind hole on a leaning face, an inch file, a cut that parts the body, a hollow closed and opened, an inside-out file", async () => {
    // A wedge: 40 × 20, 5 high at x 0 and 15 at x 40. A hole square to its leaning top.
    const w = plate().map((t) => t.map(([x, y, z]): V => [x, y, z === 5 ? 5 + x / 4 : 0]) as Tri), n: V = [-1 / Math.sqrt(17), 0, 4 / Math.sqrt(17)];
    const wedge = await bring("Wedge", stl(w)), a = await add(wedge, hole([[0, 0]], { origin: [20, 10, 10], normal: n, xDir: [4 / Math.sqrt(17), 0, 1 / Math.sqrt(17)] }, { depth: 4 }));
    expect(last(a).status).toBe("ok");
    expect(8000 - vol(a)).toBeGreaterThan(Math.PI * 1.495 ** 2 * 4 - 0.01);
    expect(8000 - vol(a)).toBeLessThan(Math.PI * 1.5 ** 2 * 4 + 0.01);

    const inch = await bring("Inch", stl(box([0, 0, 0], [2, 1, 0.5])), "inch");
    good(await add(inch, { feature: "pocket", sketch: rect([5, 5], 10, 6, at(12.7)), length: 2 }), 2 * 0.5 * 25.4 ** 3 - 120, 2);

    const two = await bring("Two", stl(plate()));
    const cut = await add(two, { feature: "pocket", sketch: rect([10, -1], 2, 22), type: "through-all" });
    good(cut, 3800, 2);
    expect(faces(cut)).toBe(12);

    // A lid over a pocket leaves a hollow: not a loose piece. 4000 - 300 + 14 × 10 × 1, then opened from below.
    const hollow = await bring("Hollow", stl(plate()));
    await add(hollow, { feature: "pocket", sketch: rect([5, 5], 10, 6), length: 3 });
    good(await add(hollow, { feature: "pad", sketch: rect([3, 3], 14, 10), length: 1 }), 4000 - 180 + 140, 0);
    good(await add(hollow, { feature: "pocket", sketch: rect([6, 6], 4, 4, at(0)), length: 2, reversed: true }), 3960 - 32, 0);

    const inv = await bring("Inside out", stl(plate().map(([p, q, r]) => [p, r, q] as Tri)));
    good(await add(inv, { feature: "pocket", sketch: rect([5, 5], 10, 6), length: 2 }), 3880, 2);
  }, 240_000);

  it("faces that lie on each other, on a part lying askew: no skin, no gap", async () => {
    const part = async (n: string) => bring(n, stl(askew()));
    const beside = async (p: P, sketch: ReturnType<typeof rect>, length: number, reversed = false) => (await s.call("niulang.pad", { item: p.item, newBody: true, sketch, length, reversed } as never)).body.id;
    const check = (a: Body, volume: number, count: number) => { good(a, volume, 0); expect(faces(a)).toBe(count); };
    // A pocket whose side lies on the body's outer side (rm1's open fault).
    check(await add(await part("Notch"), { feature: "pocket", sketch: rect([0, 5], 10, 6, ASKEW), length: 2 }), 3880, 10);
    check(await add(await part("Corner"), { feature: "pocket", sketch: rect([0, 0], 10, 6, ASKEW), type: "through-all" }), 3700, 8);
    for (const e of [1e-6, 1e-5, 1e-4]) check(await add(await part(`Near ${e}`), { feature: "pocket", sketch: rect([e, 5], 10, 6, ASKEW), length: 2 }), 3880, 10);
    // Leaning both ways from a sketch inside the plate, up to its top exactly: open there, with a floor and eight sides.
    const both2 = await add(await part("Leaning"), { feature: "pocket", sketch: rect([5, 5], 10, 6, { ...ASKEW, origin: turn([0, 0, 3]) }), length: 1, length2: 2, sideType: "two-sides", taper: 5, taper2: 5 });
    expect(last(both2)).toMatchObject({ status: "ok" });
    expect(faces(both2)).toBe(6 + 1 + 8);
    // A pad flush with two sides.
    const pad = await add(await part("Flush pad"), { feature: "pad", sketch: rect([0, 0], 10, 6, ASKEW), length: 3 });
    good(pad, 4180, 0);
    // Two pockets that share a side become one.
    const wall = await part("Shared wall");
    await add(wall, { feature: "pocket", sketch: rect([5, 5], 10, 6, ASKEW), length: 2 });
    const both = await add(wall, { feature: "pocket", sketch: rect([15, 5], 10, 6, ASKEW), length: 2 });
    good(both, 3760, 0);
    // Exact bodies standing on it, and flush in it.
    const join = await part("Stood on");
    check(await add(join, { feature: "boolean", operation: "join", bodies: [await beside(join, rect([5, 5], 10, 10, ASKEW), 3)] }), 4300, 11);
    const sub = await part("Flush cutter");
    check(await add(sub, { feature: "boolean", operation: "subtract", bodies: [await beside(sub, rect([5, 5], 10, 10, ASKEW), 2, true)] }), 3800, 11);
  }, 300_000);

  it("a tool, or a part of one, that changes nothing says so", async () => {
    const p = await bring("Idle", stl(plate()));
    const no = async (f: Record<string, unknown>, why: RegExp) => { const r = await add(p, f); expect(last(r)).toMatchObject({ status: "failed", error: expect.stringMatching(why) }); expect(r.tree.result!.status).toBe("failed"); expect(vol(r)).toBeCloseTo(4000, 3); await s.call("niulang.feature.delete", { feature: r.changed[0]! }); };
    await no({ feature: "pocket", sketch: rect([5, 5], 10, 6, at(0)), length: 2 }, /doesn't reach the body/);
    await no(hole([[8, 8], [60, 8]]), /doesn't reach the body/);
    await no(hole([[8, 8], [8, 8]]), /doesn't reach the body|lies in another/);
    const r2 = rect([50, 5], 5, 5), r1 = rect([5, 5], 10, 6);
    await no({ feature: "pocket", sketch: { ...r1, elements: [...r1.elements, ...r2.elements.map((e) => ({ ...e, id: `b-${e.id}` }))] }, length: 2 }, /one of its shapes doesn't reach/);
    await no({ feature: "pad", sketch: rect([5, 5], 10, 6, at(1)), length: 2 }, /adds nothing/);
  }, 180_000);

  it("a sketch with two outlines: both are cut, both are padded, and the end face is both", async () => {
    const p = await bring("Two outlines", stl(plate()));
    const two = (a: ReturnType<typeof rect>, b: ReturnType<typeof rect>) => ({ ...a, elements: [...a.elements, ...b.elements.map((e) => ({ ...e, id: `b-${e.id}` }))] });
    const a = await add(p, { feature: "pocket", sketch: two(rect([2, 2], 10, 6), rect([25, 2], 5, 5)), length: 2 });
    good(a, 4000 - 120 - 50, 2);
    expect((await refs(p.item)).find((r) => r.id === `ref-${a.changed[0]}-end`)!.faces.map((f) => Math.round(f.area)).sort()).toEqual([25, 60]);
    good(await add(p, { feature: "pad", sketch: two(rect([2, 12], 4, 4), rect([25, 12], 5, 5)), length: 3 }), 3830 + 48 + 75, 2);
  }, 120_000);

  it("another body used to cut is moved: the cut follows", async () => {
    const p = await bring("Follows", stl(plate()));
    const b = await s.call("niulang.pad", { item: p.item, newBody: true, sketch: rect([15, 5], 10, 10, at(3)), length: 10 } as never);
    good(await add(p, { feature: "boolean", operation: "subtract", bodies: [b.body.id] }), 3800, 2);
    await s.call("niulang.feature.add", { item: p.item, body: b.body.id, feature: { feature: "direct", op: "move-body", faces: [], params: { by: [20, 0, 0] } } as never });
    good(await get(p), 3900, 2); // x 35 … 45, half of it off the plate
    await s.call("niulang.feature.add", { item: p.item, body: b.body.id, feature: { feature: "direct", op: "move-body", faces: [], params: { by: [50, 0, 0] } } as never });
    const off = await get(p);
    expect(last(off)).toMatchObject({ status: "failed", error: expect.stringMatching(/doesn't reach the body/) });
    expect(vol(off)).toBeCloseTo(4000, 3);
  }, 180_000);

  it("three edits, the first changed, suppressed, deleted; undo and redo; the derived file gone; the original gone, changed, broken", async () => {
    const p = await bring("Three", stl(plate())), src = join(dir, p.step), bytes = readFileSync(src);
    const a = await add(p, { feature: "pad", sketch: rect([5, 5], 10, 10), length: 5 }); // to z 10
    await add(p, { feature: "pocket", sketch: rect([25, 5], 6, 6), length: 2 });
    const c = await add(p, hole([[10, 10]], at(10)));
    const r = 4500 - 72 - vol(c); // the hole: 10 mm of it
    expect(r / 10).toBeGreaterThan(Math.PI * 1.495 ** 2); expect(r / 10).toBeLessThan(Math.PI * 2.25 + 0.001);
    const e = await s.call("niulang.feature.edit", { feature: a.changed[0]!, set: { length: 3 } }); // the hole starts at z 10, in the air
    expect(states(e)).toEqual(["ok", "ok", "ok", "ok"]);
    expect(vol(e)).toBeCloseTo(4300 - 72 - 0.8 * r, 1);
    const q = await s.call("niulang.feature.suppress", { feature: a.changed[0]!, suppressed: true });
    expect(vol(q)).toBeCloseTo(4000 - 72 - 0.5 * r, 1);
    await s.call("niulang.undo", {} as never);
    expect(vol(await get(p))).toBeCloseTo(4300 - 72 - 0.8 * r, 1);
    await s.call("niulang.redo" as never, {} as never);
    expect(vol(await get(p))).toBeCloseTo(4000 - 72 - 0.5 * r, 1);
    const g = await s.call("niulang.feature.delete", { feature: a.changed[0]! });
    expect(vol(g)).toBeCloseTo(4000 - 72 - 0.5 * r, 1);
    expect(g.features).toHaveLength(3);
    const now = vol(g), derived = join(dir, c.step), was = readFileSync(derived, "utf8");
    rmSync(derived);
    await s.call("niulang.item.get", { item: p.item });
    expect(readFileSync(derived, "utf8")).toBe(was);

    // The original gone, another, or broken: each said, the change not taken, and nothing kept that the file doesn't say.
    const hid = c.changed[0]!, dia = async () => ((await get(p)).features.at(-1)!.feature as unknown as { diameter: number }).diameter;
    const tryAll = async (why: RegExp) => {
      await expect(s.call("niulang.feature.edit", { feature: hid, set: { diameter: 4 } })).rejects.toThrow(why);
      await expect(s.call("niulang.feature.suppress", { feature: hid, suppressed: true })).rejects.toThrow(why);
      await expect(s.call("niulang.feature.delete", { feature: hid })).rejects.toThrow(why);
      await expect(add(p, { feature: "pocket", sketch: rect([1, 1], 2, 2), length: 1 })).rejects.toThrow(why);
      await expect(s.call("niulang.body.recompute", { body: p.body })).rejects.toThrow(why);
      expect(await dia()).toBe(3);
      expect((await get(p)).features).toHaveLength(3);
      expect(vol(await get(p))).toBeCloseTo(now, 3);
    };
    rmSync(src); await tryAll(/isn't there any more/);
    writeFileSync(src, stl(box([0, 0, 0], [40, 30, 5]))); await tryAll(/isn't the file that was imported/);
    writeFileSync(src, "junk"); await tryAll(/isn't the file that was imported/);
    writeFileSync(src, bytes);
    expect(vol(await s.call("niulang.body.recompute", { body: p.body }))).toBeCloseTo(now, 3);
  }, 300_000);

  it("names: of two equal holes and two parallel faces each stays its own; a mate on a hole cut away says so", async () => {
    const p = await bring("Pair", stl(plate()));
    const h1 = await add(p, hole([[10, 10]])), h2 = await add(p, hole([[14, 10]]));
    const w1 = `ref-${h1.changed[0]}-1-wall`, w2 = `ref-${h2.changed[0]}-1-wall`;
    const of = async (id: string) => (await refs(p.item)).find((r) => r.id === id)!;
    expect((await of(w1)).geometry.origin![0]).toBeCloseTo(10, 2);
    expect((await of(w2)).geometry.origin![0]).toBeCloseTo(14, 2);
    const left = await name(p.body, "Left side", [0, 10, 2.5]);
    const peg = await s.call("niulang.pad", { item: "pin", itemTitle: "Pin", sketch: { title: "Pin", plane: at(0), elements: [{ id: "c", type: "circle", center: [0, 0], radius: 1.4 }] }, length: 8 } as never);
    const side = (await refs("pin")).find((r) => /side|wall/i.test(r.id))!;
    expect(peg.body.id).toBeTruthy();
    await s.call("niulang.assembly.create", { title: "Pinned", parts: [{ item: p.item }, { item: "pin" }] } as never);
    await s.call("niulang.mate.add", { assembly: "pinned", mate: { mate: "concentric", title: "In", a: { instance: "pin", ref: side.id }, b: { instance: "pair", ref: w1 } } } as never);
    // The first hole and the left side cut away, 6 mm of the plate: the second hole and the new side look just like them.
    const cut = await add(p, { feature: "pocket", sketch: rect([-1, -1], 13, 22), type: "through-all" });
    expect(last(cut).status).toBe("ok");
    expect(await of(w1)).toMatchObject({ lost: true });
    expect(await of(left.id)).toMatchObject({ lost: true });
    expect((await of(w2)).lost).toBeFalsy();
    expect((await of(w2)).geometry.origin![0]).toBeCloseTo(14, 2);
    // Said, and not solved onto the other hole; the same words as for an exact body.
    await expect(s.call("niulang.mates.get", { assembly: "pinned" } as never)).rejects.toThrow(/of Pair is lost/);
    // Back again: found again, the same hole.
    await s.call("niulang.feature.suppress", { feature: cut.changed[0]!, suppressed: true });
    expect((await of(w1)).lost).toBeFalsy();
    expect((await of(w1)).geometry.origin![0]).toBeCloseTo(10, 2);
    expect((await of(left.id)).lost).toBeFalsy();
    expect(((await s.call("niulang.mates.get", { assembly: "pinned" } as never)) as unknown as { mates: unknown[] }).mates).toHaveLength(1);
  }, 240_000);

  it("the thread doing the cut is killed: said, the shape is the file's own, and the next request is served", async () => {
    const p = await bring("Killed", stl(plate()));
    await add(p, { feature: "pocket", sketch: rect([1, 1], 3, 3), length: 1 });
    const kill = (w: { terminate(): unknown }) => void w.terminate();
    process.on("worker", kill as never);
    let a: Body;
    try { a = await add(p, { feature: "pocket", sketch: rect([5, 5], 10, 6), length: 2 }); } finally { process.off("worker", kill as never); }
    expect(a.tree.result!.status).toBe("failed");
    expect(a.features.map((f) => (f.status as { error?: string }).error ?? "").join()).toMatch(/working on the mesh/);
    expect(vol(a)).toBeCloseTo(4000, 3);
    const b = (await s.call("niulang.body.recompute", { body: p.body })) as unknown as Body;
    expect(states(b)).toEqual(["ok", "ok", "ok"]);
    expect(vol(b)).toBeCloseTo(4000 - 9 - 120, 2);
  }, 120_000);

  it("a mesh near the limit, 192 720 triangles: cut in time, in bounded memory", async () => {
    const n = 220, tris: Tri[] = [], P = (i: number, j: number): V => { const a = (Math.PI * i) / n, b = (Math.PI * (j % (2 * n))) / n; return i === 0 ? [0, 0, 30] : i === n ? [0, 0, -30] : [30 * Math.sin(a) * Math.cos(b), 30 * Math.sin(a) * Math.sin(b), 30 * Math.cos(a)]; };
    for (let i = 0; i < n; i++) for (let j = 0; j < 2 * n; j++) { if (i) tris.push([P(i, j), P(i + 1, j), P(i, j + 1)]); if (i < n - 1) tris.push([P(i, j + 1), P(i + 1, j), P(i + 1, j + 1)]); }
    expect(tris.length).toBe(192_720);
    const p = await bring("Ball", stl(tris)), before = process.memoryUsage().rss, t0 = performance.now();
    let most = before; const iv = setInterval(() => { most = Math.max(most, process.memoryUsage().rss); }, 20);
    const a = await add(p, { feature: "pocket", sketch: rect([-5, -5], 10, 10, at(0)), type: "through-all" });
    clearInterval(iv);
    console.log(`BALL ${(performance.now() - t0).toFixed(0)} ms, ${((most - before) / 1e6).toFixed(0)} MB more at the most`);
    expect(last(a).status).toBe("ok");
    expect(vol(a)).toBeLessThan((4 / 3) * Math.PI * 27000 - 100 * 29);
    expect((most - before) / 1e6).toBeLessThan(1500);
  }, 240_000);

  it("an open scan of 229 440 triangles: mended; what else is asked says to make it fewer first (batch 44 M, Niulang 0253)", async () => {
    const n = 240, tris: Tri[] = [], P = (i: number, j: number): V => { const a = (Math.PI * i) / n, b = (Math.PI * (j % (2 * n))) / n; return i === 0 ? [0, 0, 30] : i === n ? [0, 0, -30] : [30 * Math.sin(a) * Math.cos(b), 30 * Math.sin(a) * Math.sin(b), 30 * Math.cos(a)]; };
    for (let i = 0; i < n; i++) for (let j = 0; j < 2 * n; j++) { if (i) tris.push([P(i, j), P(i + 1, j), P(i, j + 1)]); if (i < n - 1) tris.push([P(i, j + 1), P(i + 1, j), P(i + 1, j + 1)]); }
    const p = await bring("Open ball", stl(tris.slice(1))), pocket = () => add(p, { feature: "pocket", sketch: rect([-5, -5], 10, 10, at(0)), type: "through-all" });
    const direct = (o: Record<string, unknown>) => s.call("niulang.direct", { body: p.body, ...o } as never) as Promise<Awaited<ReturnType<typeof add>>>;
    await expect(pocket()).rejects.toThrow(/isn't closed/);
    expect(last(await direct({ op: "mend-body", hole: 5 })).status).toBe("ok");
    await expect(pocket()).rejects.toThrow(/229440 triangles; the most .* Make them fewer first/);
  }, 240_000);

  it("two people at once: both edits are in, one after the other", async () => {
    const p = await bring("Shared", stl(plate())), eve = await connect({ kind: "human", id: "Eve" });
    try {
      await add(p, { feature: "pocket", sketch: rect([1, 1], 3, 3), length: 1 });
      const [a, b] = await Promise.allSettled([
        add(p, { feature: "pocket", sketch: rect([5, 5], 10, 6), length: 2 }),
        eve.call("niulang.feature.add", { item: p.item, body: p.body, feature: { feature: "pocket", sketch: rect([25, 5], 10, 6), length: 1 } as never }),
      ]);
      expect([a.status, b.status]).toEqual(["fulfilled", "fulfilled"]);
      const now = await get(p);
      expect(states(now)).toEqual(["ok", "ok", "ok", "ok"]);
      expect(vol(now)).toBeCloseTo(4000 - 9 - 120 - 60, 2);
    } finally { eve.close(); }
  }, 180_000);

  it("closed and opened again by another server; a history from before format 17 reads the same", async () => {
    const p = await bring("Reopened", stl(plate()));
    const a = await add(p, { feature: "pocket", sketch: rect([5, 5], 10, 6), length: 2 });
    const x = await s.call("niulang.pad", { item: "older", itemTitle: "Older", sketch: rect([0, 0], 10, 10, at(0)), length: 5 } as never);
    // The exact part's files as v16 wrote them: nothing but the number differs.
    const files = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => /older/.test(f) && /\.jsonl?$/.test(f) && !/derived|local/.test(f) && readFileSync(join(dir, f), "utf8").includes(`"schemaVersion":${FEATURE_SCHEMA_VERSION}`));
    expect(files.length).toBeGreaterThan(0);
    s.close(); http.close();
    const old = files.map((f) => { const t = readFileSync(join(dir, f), "utf8").replaceAll(`"schemaVersion":${FEATURE_SCHEMA_VERSION}`, '"schemaVersion":16'); writeFileSync(join(dir, f), t); return t; });
    rmSync(join(dir, a.step));
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    s = await connect(ben);
    await s.call("niulang.item.get", { item: p.item });
    expect(existsSync(join(dir, a.step))).toBe(true);
    good(await get(p), 3880, 2);
    const o = await get({ item: "older", body: x.body.id });
    expect(vol(o)).toBeCloseTo(500, 6);
    expect(files.map((f) => readFileSync(join(dir, f), "utf8"))).toEqual(old); // opening doesn't rewrite it
    const e = await s.call("niulang.feature.edit", { feature: x.feature.id, set: { length: 6 } });
    expect(vol(e)).toBeCloseTo(600, 6);
    expect(e.tree.bodyKind).toBe("brep");
  }, 180_000);
});
