/**
 * Snap fits through the session's commands (batch 44 n3, Niulang 0252): a box and its lid, drawn closed in one part. The
 * halves line up when either body changes, closed nothing clashes, they are added, left out, dropped and undone as one.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { BodyAnswer, FeatureView, NiulangSessionMethods, Vec3 } from "@niulang/core";
import { freecadAvailable, freecadRead, serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeHandlers } from "./handlers.ts";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { NIULANG_TOOLS } from "./tools.ts";

const to = (url: string, a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);
type S = Awaited<ReturnType<typeof to>>;
const flat = (z: number) => ({ origin: [0, 0, z] as Vec3, normal: [0, 0, 1] as Vec3, xDir: [1, 0, 0] as Vec3 });
const rect = (x: number, y: number, w: number, h: number) => { const p = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]] as const; return p.map((a, i) => ({ id: `s${i}`, type: "line", from: a, to: p[(i + 1) % 4]! })); };
const sketch = (z: number, e: unknown[]) => ({ title: "Outline", plane: flat(z), elements: e });
const SNAP = { length: 12, thickness: 1.2, width: 6, hook: 1, gap: 0.2, leadIn: 30 };
const ramp = 1 / Math.tan(Math.PI / 6);

describe("a snap fit: a box and its lid", () => {
  let dir: string, cfg: string, http: Server, b: S, a: S, n = 0;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    cfg = process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    const base = join(homedir(), ".cache", "niulang", "tests");
    mkdirSync(base, { recursive: true });
    dir = mkdtempSync(join(base, "snap-"));
    for (const [p, t] of Object.entries(newKbFiles("Snap test"))) { mkdirSync(join(dir, p, ".."), { recursive: true }); writeFileSync(join(dir, p), t); }
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    const url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
    b = await to(url, { kind: "human", id: "Ben" });
    a = await to(url, { kind: "agent", id: "claude-opus-5-6", model: "claude-opus-5-6", provider: "anthropic" } as Actor);
  }, 60_000);
  afterAll(() => {
    b?.close(); a?.close();
    serverEngine().close();
    http?.close();
    delete process.env.ZHINU_FEATURES; delete process.env.ZHINU_CONFIG_DIR;
    for (const d of [dir, cfg]) rmSync(d, { recursive: true, force: true });
  });

  /** A box 40 × 30 × 20 with walls 2 thick, open at the top, and a lid 2 thick lying on it. */
  const make = async () => {
    const item = `case-${++n}`, add = (feature: object, more: object = {}) => b.call("niulang.feature.add", { item, itemTitle: `Case ${n}`, feature: feature as never, ...more });
    const outer = await add({ feature: "pad", title: "Box", sketch: sketch(0, rect(0, 0, 40, 30)), length: 20 });
    const hollow = await add({ feature: "pocket", title: "Hollow", sketch: sketch(20, rect(2, 2, 36, 26)), length: 18 });
    const lid = await add({ feature: "pad", title: "Lid", sketch: sketch(20, rect(0, 0, 40, 30)), length: 2 }, { newBody: true });
    return { item, box: outer.body.id, lid: lid.body.id, outer: outer.changed[0]!, hollow: hollow.changed[0]!, plate: lid.changed[0]! };
  };
  const faceAt = async (item: string, body: string, normal: Vec3, at: Vec3): Promise<string> => {
    const v = (await b.call("niulang.item.get", { item })).bodies.find((x) => x.body.id === body)!;
    const hit = v.refs.find((r) => !r.lost && r.geometry.type === "plane" && r.geometry.normal.every((x, i) => Math.abs(x - normal[i]!) < 1e-6) && Math.abs(r.geometry.origin.reduce((s, x, i) => s + (x - at[i]!) * normal[i]!, 0)) < 1e-6);
    if (!hit) throw new Error(`no face there: ${v.refs.map((r) => `${r.id} ${JSON.stringify(r.geometry)}`).join("; ")}`);
    return hit.id;
  };
  const faces = async (m: { item: string; lid: string; box: string }) => ({ face: await faceAt(m.item, m.lid, [0, 0, -1], [0, 0, 20]), wall: await faceAt(m.item, m.box, [1, 0, 0], [2, 0, 0]) });
  const snap = async (m: Awaited<ReturnType<typeof make>>, more: object = {}, who = b): Promise<BodyAnswer> => who.call("niulang.feature.add", { item: m.item, feature: { feature: "snap-clip", ...(await faces(m)), at: [2, 15, 10], ...SNAP, ...more } as never });
  const tree = (body: string) => b.call("niulang.body.get", { body });
  const row = async (body: string, kind: string): Promise<FeatureView> => (await tree(body)).features.find((f) => f.feature.feature === kind)!;
  const middle = async (item: string, ref: string) => (await b.call("niulang.item.get", { item })).bodies.flatMap((x) => x.refs).find((r) => r.id === ref)!.faces[0]!.centroid;
  const closed = async (item: string, bodies: string[]) => {
    const asm = await b.call("niulang.assembly.create", { title: `${item} closed`, id: item, parts: bodies.map((body) => ({ item, body })) } as never);
    return b.call("niulang.clash.check", { assembly: asm.item.id });
  };

  it("one command makes both halves: their sizes, nothing clashes closed, the estimate on both rows", async () => {
    const m = await make();
    await b.call("niulang.params.set", { item: m.item, material: "pc" });
    const boxWas = (await tree(m.box)).tree.result!.volume!, lidWas = (await tree(m.lid)).tree.result!.volume!;
    const r = await snap(m);
    expect(r.body.id).toBe(m.lid);
    expect(r.changed).toHaveLength(2);
    const clip = await row(m.lid, "snap-clip"), hold = await row(m.box, "snap-catch");
    expect(clip.status, JSON.stringify(clip.status)).toMatchObject({ status: "ok" });
    expect(hold.status, JSON.stringify(hold.status)).toMatchObject({ status: "ok" });
    // The beam to its ledge, the beam behind the hook, and the hook's wedge.
    expect((await tree(m.lid)).tree.result!.volume! - lidWas).toBeCloseTo(6 * (1.2 * (12 + ramp) + (1 * ramp) / 2), 3);
    expect(boxWas - (await tree(m.box)).tree.result!.volume!).toBeCloseTo(6.4 * 1 * (ramp + 0.4), 3);
    expect(clip.snap).toMatchObject({ estimate: { bend: 0.8, verdict: "ok", allowed: { once: 0.04 } } });
    expect(clip.snap!.estimate.strain).toBeCloseTo((1.5 * 0.8 * 1.2) / 144, 9);
    expect(clip.snap!.problem).toBeUndefined();
    expect(hold.snap!.clip.id).toBe(clip.feature.id);
    expect((await tree(m.lid)).text).toMatch(/about 1 % strain.*Polycarbonate allows 4 %.*An estimate/s);
    const ledge = await middle(m.item, `ref-${hold.feature.id}-side-ledge`);
    expect(ledge.map((x) => +x.toFixed(6))).toEqual([1.5, 15, 8.2]);
    const c = await closed(m.item, [m.box, m.lid]);
    expect(c.clashes, c.text).toEqual([]);
  }, 120_000);

  it("the hook reaches into its catch: lifted by more than the gap, it clashes", async () => {
    const m = await make();
    await snap(m);
    const asm = await b.call("niulang.assembly.create", { title: "Lifted", id: m.item, parts: [{ item: m.item, body: m.box }, { item: m.item, body: m.lid }] } as never);
    const lid = asm.placed[1]!.instance;
    const up = (z: number) => ({ [lid]: { translate: [0, 0, z], rotate: [0, 0, 0, 1] } }) as never;
    expect((await b.call("niulang.clash.check", { assembly: m.item, transforms: up(0.15) })).clashes).toEqual([]);
    expect((await b.call("niulang.clash.check", { assembly: m.item, transforms: up(0.4) })).clashes).toHaveLength(1);
  }, 120_000);

  it("changing either body keeps them lined up", async () => {
    const m = await make();
    await snap(m);
    const clip = (await row(m.lid, "snap-clip")).feature.id, hold = (await row(m.box, "snap-catch")).feature.id;
    const both = async () => ({ hook: await middle(m.item, `ref-${clip}-side-ledge`), ledge: await middle(m.item, `ref-${hold}-side-ledge`) });
    const ok = async () => { for (const [x, k] of [[m.lid, "snap-clip"], [m.box, "snap-catch"]] as const) { const r = await row(x, k); expect(r.status, r.status.error).toMatchObject({ status: "ok" }); expect(r.snap!.problem).toBeUndefined(); } };
    // The wall moves in by 1 mm (its hollow is redrawn): the clip follows.
    await b.call("niulang.feature.edit", { feature: m.hollow, set: { sketch: sketch(20, rect(3, 2, 35, 26)) } });
    await ok();
    let at = await both();
    expect(at.hook[0]).toBeCloseTo(3 + 0.2 + -0.5, 6);
    expect(at.ledge[0]).toBeCloseTo(3 - 0.5, 6);
    // The lid is drawn 1 mm lower: the catch follows.
    await b.call("niulang.feature.edit", { feature: m.plate, set: { sketch: sketch(19, rect(0, 0, 40, 30)) } });
    await ok();
    at = await both();
    expect(at.hook[2]).toBeCloseTo(7, 6);
    expect(at.ledge[2]).toBeCloseTo(7.2, 6);
    // The clip's own numbers, from either half.
    await b.call("niulang.feature.edit", { feature: hold, set: { length: 10, along: 12, through: true } });
    await ok();
    at = await both();
    expect([at.hook[1], at.hook[2], at.ledge[1], at.ledge[2]].map((x) => +x.toFixed(6))).toEqual([12, 9, 12, 9.2]);
    expect((await row(m.box, "snap-catch")).feature).toMatchObject({ through: true });
    // From an expression, and the parameter changed after.
    await b.call("niulang.params.set", { item: m.item, set: { reach: "9 mm" } });
    await b.call("niulang.feature.edit", { feature: clip, set: { length: "reach" } as never });
    await ok();
    expect((await both()).ledge[2]).toBeCloseTo(10.2, 6);
    await b.call("niulang.params.set", { item: m.item, set: { reach: "11 mm" } });
    expect((await both()).hook[2]).toBeCloseTo(8, 6);
    expect((await both()).ledge[2]).toBeCloseTo(8.2, 6);
  }, 180_000);

  it("a move after the clip, and a wall that ends before the hook, are said", async () => {
    const m = await make();
    await snap(m);
    await b.call("niulang.direct", { body: m.lid, op: "move-body", move: [0, 3, 0] } as never);
    expect((await row(m.lid, "snap-clip")).snap!.problem).toMatch(/3 mm from where its catch expects it/);
    const k = await make();
    await snap(k, { length: 30 });
    const r = (await row(k.box, "snap-catch"));
    expect(`${r.snap!.problem ?? ""}${r.status.error ?? ""}`).not.toBe("");
  }, 120_000);

  it("one step to undo; left out, deleted and put back together", async () => {
    const m = await make();
    const kinds = async () => [...(await tree(m.lid)).features, ...(await tree(m.box)).features].map((f) => f.feature.feature).filter((k) => k.startsWith("snap"));
    await snap(m);
    await b.call("niulang.undo", {} as never);
    expect(await kinds()).toEqual([]);
    await snap(m);
    const clip = (await row(m.lid, "snap-clip")).feature.id, hold = (await row(m.box, "snap-catch")).feature.id;
    await b.call("niulang.feature.suppress", { feature: hold, suppressed: true });
    expect([(await row(m.lid, "snap-clip")).status.status, (await row(m.box, "snap-catch")).status.status]).toEqual(["suppressed", "suppressed"]);
    await b.call("niulang.feature.suppress", { feature: clip, suppressed: false });
    expect([(await row(m.lid, "snap-clip")).status.status, (await row(m.box, "snap-catch")).status.status]).toEqual(["ok", "ok"]);
    await expect(b.call("niulang.feature.delete", { feature: m.plate })).rejects.toThrow(/Snap clip 1/);
    const was = (await tree(m.box)).tree.result!.volume!;
    await b.call("niulang.feature.delete", { feature: hold });
    expect(await kinds()).toEqual([]);
    expect((await tree(m.box)).tree.result!.volume!).toBeGreaterThan(was);
    await b.call("niulang.undo", {} as never);
    expect((await kinds()).sort()).toEqual(["snap-catch", "snap-clip"]);
  }, 180_000);

  it("what can't be made is refused before anything is written", async () => {
    const m = await make(), f = await faces(m);
    const before = [await tree(m.lid), await tree(m.box)].map((t) => t.features.length);
    await expect(snap(m, { hook: 0.1 })).rejects.toThrow(/deeper than the gap/);
    await expect(snap(m, { wall: f.face })).rejects.toThrow(/one body/);
    await expect(snap(m, { wall: await faceAt(m.item, m.box, [0, 0, -1], [0, 0, 0]) })).rejects.toThrow(/square/);
    const other = await make();
    await expect(snap(m, { wall: (await faces(other)).wall })).rejects.toThrow(/same part/);
    await expect(b.call("niulang.feature.add", { item: m.item, feature: { feature: "snap-catch", clip: { body: m.lid, feature: "none" }, wall: f.wall } as never })).rejects.toThrow(/snap-clip/);
    expect([await tree(m.lid), await tree(m.box)].map((t) => t.features.length)).toEqual(before);
    await snap(m);
    const clip = (await row(m.lid, "snap-clip")).feature.id;
    await expect(b.call("niulang.feature.edit", { feature: clip, set: { hook: 0.1 } })).rejects.toThrow(/deeper/);
    await expect(b.call("niulang.feature.edit", { feature: clip, set: { wall: f.face } as never })).rejects.toThrow(/keeps the faces/);
  }, 120_000);

  it("an agent adds one with its tool; in Manual mode a person keeps or drops both at once", async () => {
    const m = await make(), f = await faces(m);
    const tool = NIULANG_TOOLS.find((t) => t.name === "niulang_feature_add")!;
    const said = await tool.run({ item: m.item, feature: { feature: "snap-clip", ...f, ...SNAP }, reason: "holds the lid" } as never, ((x: string, p: object) => a.call(`niulang.${x}` as never, p as never)) as never);
    expect(said).toMatch(/Snap clip 1.*strain/s);
    expect((await row(m.box, "snap-catch")).feature.provenance).toMatchObject({ by: "claude-opus-5-6" });
    const k = await make(), g = await faces(k);
    const ask = makeHandlers(dir, { writerKind: "agent", onBehalfOf: "Ben", agentEdits: "propose" }), me = makeHandlers(dir);
    const add = () => ask["feature.add"]({ item: k.item, feature: { feature: "snap-clip", ...g, ...SNAP }, by: "claude-opus-5-6" });
    const first = await add();
    expect(first.features.find((x) => x.feature.id === first.changed[0])!.feature.proposal).toMatchObject({ action: "add" });
    await me["feature.decide"]({ feature: first.changed[1]!, keep: false, by: "Ben" });
    for (const x of [k.lid, k.box]) expect((await me["body.get"]({ body: x })).text).not.toMatch(/Snap/);
    const second = await add();
    await me["feature.decide"]({ feature: second.changed[0]!, keep: true, by: "Ben" });
    for (const x of [k.lid, k.box]) expect((await me["body.get"]({ body: x })).pending).toEqual([]);
  }, 180_000);

  it("in Manual mode a change to both halves is kept or dropped as one", async () => {
    const m = await make();
    const made = await snap(m);
    const [clip, hold] = made.changed as [string, string];
    const ask = makeHandlers(dir, { writerKind: "agent", onBehalfOf: "Ben", agentEdits: "propose" }), me = makeHandlers(dir);
    const now = async () => [(await row(m.lid, "snap-clip")), (await row(m.box, "snap-catch"))].map((f) => [f.feature.suppressed, !!f.feature.proposal]);
    await ask["feature.suppress"]({ feature: clip, suppressed: true, by: "claude-opus-5-6" });
    expect(await now()).toEqual([[true, true], [true, true]]);
    const r = await me["feature.decide"]({ feature: clip, keep: false, by: "Ben" });
    expect(r.decided.features.sort()).toEqual([hold, clip].sort());
    expect(await now()).toEqual([[false, false], [false, false]]);
    await ask["feature.suppress"]({ feature: hold, suppressed: true, by: "claude-opus-5-6" });
    await me["feature.decide"]({ feature: hold, keep: true, by: "Ben" });
    expect(await now()).toEqual([[true, false], [true, false]]);
  }, 120_000);

  it("undo of a wall's change takes the clip back with it; both halves keep their link when renamed", async () => {
    const m = await make();
    const [clip, hold] = (await snap(m)).changed as [string, string];
    const places = async () => [await middle(m.item, `ref-${clip}-side-ledge`), await middle(m.item, `ref-${hold}-side-ledge`)].map((p) => p.map((x) => +x.toFixed(6)));
    const was = await places();
    await b.call("niulang.feature.edit", { feature: m.hollow, set: { sketch: sketch(20, rect(3, 2, 35, 26)) } });
    expect(await places()).not.toEqual(was);
    await b.call("niulang.undo", {} as never);
    expect(await places()).toEqual(was);
    await b.call("niulang.feature.edit", { feature: clip, set: { length: 10, through: true } });
    await b.call("niulang.undo", {} as never);
    expect(await places()).toEqual(was);
    expect((await row(m.box, "snap-catch")).feature).toMatchObject({ through: false });
    await b.call("niulang.feature.rename", { feature: clip, title: "Front clip" });
    await b.call("niulang.feature.rename", { feature: hold, title: "Front catch" });
    await b.call("niulang.ref.rename", { ref: (await faces(m)).wall, name: "Inner wall" } as never);
    await b.call("niulang.feature.edit", { feature: "Front catch", set: { length: 11 } });
    expect((await row(m.lid, "snap-clip")).feature).toMatchObject({ title: "Front clip", length: 11 });
    expect((await row(m.box, "snap-catch")).snap!.problem).toBeUndefined();
    expect((await places())[1]![2]).toBeCloseTo(9.2, 6);
  }, 180_000);

  it("the other side of a split keeps the clip where it stood, though its face was moved after it", async () => {
    const m = await make();
    const [clip] = (await snap(m)).changed as [string, string];
    await b.call("niulang.direct", { op: "push-pull", faces: [(await faces(m)).face], distance: 1 } as never);
    const top = await faceAt(m.item, m.lid, [0, -1, 0], [0, 0, 0]);
    const whole = (await tree(m.lid)).tree.result!.volume!;
    const cut = await b.call("niulang.feature.add", { item: m.item, body: m.lid, feature: { feature: "split", face: top, offset: -15, keep: "back", otherSide: true } as never });
    const other = (await b.call("niulang.item.get", { item: m.item })).bodies.map((x) => x.body.id).find((x) => x !== m.lid && x !== m.box)!;
    expect(clip && cut).toBeTruthy();
    expect((await tree(m.lid)).tree.result!.volume! + (await tree(other)).tree.result!.volume!).toBeCloseTo(whole, 3);
  }, 180_000);

  it("a lid that came as a STEP: refused from another part, and with a box drawn round it in its own part it takes a clip", async () => {
    const m = await make();
    const lid = await b.call("niulang.body.get", { body: m.lid });
    const step = readFileSync(join(dir, lid.step));
    const came = await b.call("niulang.step.import", { file: "bought.step", title: "Bought lid", data: step.toString("base64") } as never);
    // Its body isn't in the box's part, so it is refused with why.
    const under = await b.call("niulang.ref.name", { body: came.body, name: "Underside", faces: [(await b.call("niulang.body.faces", { body: came.body, limit: 50 })).faces.find((x) => Math.abs(x.at[2]! - 20) < 1e-6)!.face] } as never);
    expect(under).toBeTruthy();
    await expect(b.call("niulang.feature.add", { item: m.item, feature: { feature: "snap-clip", face: "Underside", wall: (await faces(m)).wall, ...SNAP } as never })).rejects.toThrow(/same part/);
    const add = (feature: object, more: object) => b.call("niulang.feature.add", { item: came.item, feature: feature as never, ...more });
    const box = await add({ feature: "pad", sketch: sketch(0, rect(0, 0, 40, 30)), length: 20 }, { newBody: true });
    await add({ feature: "pocket", sketch: sketch(20, rect(2, 2, 36, 26)), length: 18 }, { body: box.body.id });
    const wall = await faceAt(came.item, box.body.id, [1, 0, 0], [2, 0, 0]);
    await add({ feature: "snap-clip", face: "Underside", wall, ...SNAP }, {});
    for (const [x, k] of [[came.body, "snap-clip"], [box.body.id, "snap-catch"]] as const) { const r = await row(x, k); expect(r.status, r.status.error).toMatchObject({ status: "ok" }); expect(r.snap!.problem).toBeUndefined(); }
    expect((await closed(came.item, [box.body.id, came.body])).clashes).toEqual([]);
  }, 180_000);

  it.skipIf(!freecadAvailable())("FreeCAD opens both STEPs: the same volumes, valid", async () => {
    const m = await make();
    await snap(m);
    const [x, y] = [await tree(m.lid), await tree(m.box)];
    const seen = freecadRead({ lid: readFileSync(join(dir, x.step), "utf8"), box: readFileSync(join(dir, y.step), "utf8") });
    for (const [name, t] of [["lid", x], ["box", y]] as const) {
      expect(seen[name]!.valid).toBe(true);
      expect(seen[name]!.volume).toBeCloseTo(t.tree.result!.volume!, 3);
    }
  }, 180_000);
});
