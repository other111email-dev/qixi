/**
 * Batch 43 rn2: n9's and n10's options (Niulang 0240, 0241) used awkwardly, through the session's commands: names that fit
 * several parts are refused with their ids; a copy of a copy follows; named faces survive an edit upstream; suppress,
 * rollback and undo; a part's opposite hand mirrored again, and one whose part got a body since.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FEATURE_SCHEMA_VERSION, type NiulangSessionMethods, rectangleSketch, type Vec3 } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { NIULANG_TOOLS } from "./tools.ts";

const rect = (x0: number, y0: number, x1: number, y1: number, z = 0) => {
  const { id: _i, kind: _k, schemaVersion: _v, ...sk } = rectangleSketch({ id: "x", width: x1 - x0, height: y1 - y0, at: [x0, y0], plane: { origin: [0, 0, z] as Vec3, normal: [0, 0, 1] as Vec3, xDir: [1, 0, 0] as Vec3 } });
  return sk;
};

describe("batch 43 rn2: awkward uses of the new shapes", () => {
  let dir: string, url: string, http: Server;
  const open = () => connectSession<Methods & NiulangSessionMethods>(url, { kind: "human", id: "Ben" } as Actor, WebSocket as never);
  const block = async (b: Awaited<ReturnType<typeof open>>, item: string, w = 40, h = 20, t = 10, title = "Pad 1") =>
    b.call("niulang.feature.add", { item, itemTitle: item, feature: { feature: "pad", title, sketch: rect(0, 0, w, h), length: t } });
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-awkward-"));
    for (const [p, t] of Object.entries(newKbFiles("Awkward test"))) {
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

  it("a title or a face name several parts have is refused with the ids; with the part it is that part's", async () => {
    const b = await open();
    await block(b, "one");
    await block(b, "two");
    const vol = async (item: string) => (await b.call("niulang.body.get", { item })).tree.result!.volume!;
    for (const [method, params] of [
      ["feature.edit", { feature: "Pad 1", set: { length: 30 } }], ["feature.delete", { feature: "pad 1" }], ["feature.suppress", { feature: "Pad 1", suppressed: true }],
      ["feature.rename", { feature: "Pad 1", title: "X" }], ["colour.set", { feature: "Pad 1", colour: "#ff0000" }],
      ["colour.set", { ref: "Pad 1 end face", colour: "#ff0000" }], ["ref.rename", { ref: "Pad 1 end face", name: "Top" }],
      ["direct", { op: "push-pull", faces: ["Pad 1 end face"], distance: 5 }],
    ] as const) await expect(b.call(`niulang.${method}` as never, { ...params, by: "Ben" } as never), method).rejects.toThrow(/fits 2 (features|faces): .*one-.*two-.*Give the id/);
    expect([await vol("one"), await vol("two")].map(Math.round)).toEqual([8000, 8000]);
    // The part says which: the second one's face moves, the first stays.
    const p = await b.call("niulang.direct", { op: "push-pull", faces: ["Pad 1 end face"], item: "two", distance: 5, by: "Ben" } as never);
    expect(p.body.id).toBe("two-body");
    expect([await vol("one"), await vol("two")].map(Math.round)).toEqual([8000, 12000]);
    // By id, as ever.
    await b.call("niulang.feature.edit", { feature: "two-pad-1", set: { length: 20 } });
    expect(Math.round(await vol("two"))).toBe(20000);
    b.close();
  }, 180_000);

  it("a part with several bodies: a whole-body move without saying which is refused", async () => {
    const b = await open();
    await block(b, "duo");
    const copy = await b.call("niulang.direct", { op: "mirror-body", item: "duo", plane: { normal: [1, 0, 0] }, copy: true, by: "Ben" } as never);
    await expect(b.call("niulang.direct", { op: "move-body", item: "duo", move: [1, 0, 0], by: "Ben" } as never)).rejects.toThrow(/has 2 bodies: say which one/);
    const mv = await b.call("niulang.direct", { op: "move-body", item: "duo", body: copy.body.id, move: [1, 0, 0], by: "Ben" } as never);
    expect(mv.body.id).toBe(copy.body.id);
    b.close();
  }, 180_000);

  it("a copy of a copy follows the first; suppressed, rolled back and undone", async () => {
    const b = await open();
    await block(b, "chain");
    const c1 = await b.call("niulang.direct", { op: "mirror-body", item: "chain", plane: { normal: [1, 0, 0] }, copy: true, by: "Ben" } as never);
    const c2 = await b.call("niulang.direct", { op: "scale-body", body: c1.body.id, factor: 2, copy: true, by: "Ben" } as never);
    const vol = async (body: string) => (await b.call("niulang.body.get", { body })).tree.result!.volume!;
    expect(await vol(c2.body.id)).toBeCloseTo(64000, 3);
    await b.call("niulang.feature.edit", { feature: "chain-pad-1", set: { length: 5 } });
    expect(await vol(c1.body.id)).toBeCloseTo(4000, 4);
    expect(await vol(c2.body.id)).toBeCloseTo(32000, 3);
    const scale = c2.features.at(-1)!.feature.id;
    await b.call("niulang.feature.suppress", { feature: scale, suppressed: true });
    expect(await vol(c2.body.id)).toBeCloseTo(4000, 4);
    await b.call("niulang.undo", {} as never);
    expect(await vol(c2.body.id)).toBeCloseTo(32000, 3);
    await b.call("niulang.body.rollback", { body: c2.body.id, to: c2.features[0]!.feature.id } as never);
    expect(await vol(c2.body.id)).toBeCloseTo(4000, 4);
    await b.call("niulang.body.rollback", { body: c2.body.id } as never);
    expect(await vol(c2.body.id)).toBeCloseTo(32000, 3);
    // Zero and negative scales are refused before anything is written.
    for (const factor of [0, -1]) await expect(b.call("niulang.direct", { op: "scale-body", body: c2.body.id, factor, by: "Ben" } as never)).rejects.toThrow();
    b.close();
  }, 240_000);

  it("a fillet named by faces stands after the taper, the copy and the end change upstream", async () => {
    const b = await open();
    await block(b, "keep");
    const refs = (await b.call("niulang.item.get", { item: "keep" })).bodies[0]!.refs;
    const side = refs.find((r) => r.geometry.type === "plane" && r.geometry.normal[1] === -1)!;
    const soft = await b.call("niulang.feature.add", { item: "keep", feature: { feature: "fillet", title: "Soft", edges: [{ between: [side.id, "Pad 1 end face"] }], radius: 1 } });
    expect(soft.features[1]!.status.error).toBeUndefined();
    expect(soft.features[1]!.feature).toMatchObject({ edges: [{ between: [side.id, "ref-keep-pad-1-end"] }] }); // by name, kept by id
    await b.call("niulang.direct", { op: "mirror-body", item: "keep", plane: { normal: [1, 0, 0] }, by: "Ben" } as never);
    for (const set of [{ taper: 5 }, { taper: null, length: 14 }, { sideType: "symmetric" }]) {
      const e = await b.call("niulang.feature.edit", { feature: "keep-pad-1", set } as never);
      expect(e.features.map((f) => f.status.error ?? f.status.status), JSON.stringify(set)).toEqual(["ok", "ok", "ok"]);
    }
    b.close();
  }, 180_000);

  it("a mirrored part mates by its own faces, and stays mated when the part it mirrors is edited", async () => {
    const b = await open();
    await block(b, "leg");
    const asm = await b.call("niulang.assembly.create", { title: "Legs", parts: [{ item: "leg" }] } as never);
    const one = asm.assembly.instances[0]!.id;
    const m = await b.call("niulang.assembly.mirror", { assembly: "legs", instances: [one], plane: { normal: [1, 0, 0], origin: [-15, 0, 0] } } as never);
    const two = m.placed[0]!.instance;
    const refOf = async (item: string, title: string) => (await b.call("niulang.item.get", { item })).bodies[0]!.refs.find((r) => r.name.toLowerCase().includes(title))!;
    const [top, other] = [await refOf("leg", "end face"), await refOf(m.placed[0]!.item, "end face")];
    const p = await b.call("niulang.mate.propose", { assembly: "legs", from: { instance: two, ref: `ref:${other.id}` }, to: { instance: one, ref: `ref:${top.id}` } } as never);
    const k = await b.call("niulang.mate.add", { assembly: "legs", mate: p.mate, by: "Ben" } as never);
    expect(k.mate.state).toBe("kept");
    const height = async () => {
      const v = await b.call("niulang.mates.get" as never, { assembly: "legs" } as never) as { solve: { status: string } };
      return v.solve.status;
    };
    const before = await height();
    expect(before).toBe("under"); // one flush pair: it still slides and turns
    await b.call("niulang.feature.edit", { feature: "leg-pad-1", set: { length: 14 } });
    expect(await height()).toBe(before);
    expect((await refOf(m.placed[0]!.item, "end face")).geometry).toMatchObject({ type: "plane" });
    b.close();
  }, 180_000);

  it("a mirror across a face of a suppressed feature says the face is gone; bringing it back mends it", async () => {
    const b = await open();
    await block(b, "wall");
    const boss = await b.call("niulang.feature.add", { item: "wall", feature: { feature: "pad", title: "Boss", sketch: rect(5, 5, 15, 15, 10), length: 6 } });
    const face = (await b.call("niulang.item.get", { item: "wall" })).bodies[0]!.refs.find((r) => r.name.toLowerCase().startsWith("boss end"))!;
    const m = await b.call("niulang.direct", { op: "mirror-body", body: boss.body.id, planeRef: face.id, by: "Ben" } as never);
    const v0 = m.tree.result!.volume!;
    const off = await b.call("niulang.feature.suppress", { feature: boss.changed[0]!, suppressed: true, by: "Ben" } as never).then((r) => JSON.stringify((r as typeof m).features.map((f) => f.status)), (e: Error) => e.message);
    expect(off).toMatch(/Boss end face|isn't there|is gone|uses/i);
    await b.call("niulang.undo", {} as never);
    expect((await b.call("niulang.body.get", { item: "wall" })).tree.result!.volume).toBeCloseTo(v0, 5);
    b.close();
  }, 180_000);

  it("an agent's new shapes wait for a person in Manual mode, and kept they stand", async () => {
    process.env.ZHINU_AGENT_EDITS = "propose";
    const b = await open();
    const agent = await connectSession<Methods & NiulangSessionMethods>(url, { kind: "agent", id: "chat-1", model: "claude-opus-5-6", provider: "anthropic", onBehalfOf: "Ben" } as Actor, WebSocket as never);
    try {
      await block(b, "ask");
      // Dropped, an edit that brought new fields (a taper, an end at a face) leaves none of them.
      const was = (await b.call("niulang.body.get", { item: "ask" })).features[0]!.feature;
      const e = await agent.call("niulang.feature.edit", { feature: "ask-pad-1", set: { taper: 5, taper2: 3, sideType: "two-sides", length2: 4 } } as never);
      expect(e.features[0]!.status.error).toBeUndefined();
      expect(e.pending).toEqual(["ask-pad-1"]);
      const back = await b.call("niulang.feature.decide", { feature: "ask-pad-1", keep: false, by: "Ben" } as never);
      const bare = (f: object) => { const { provenance: _p, ...x } = f as { provenance?: unknown }; return x; };
      expect(bare(back.features[0]!.feature)).toEqual(bare(was));
      expect(back.tree.result!.volume).toBeCloseTo(8000, 5);
      const c = await agent.call("niulang.direct", { op: "move-body", item: "ask", move: [0, 0, 30], copy: true } as never);
      const mine = c.features.map((f) => f.feature.id);
      expect(mine).toHaveLength(2);
      expect(c.pending).toEqual(mine);
      const kept = await b.call("niulang.feature.decide", { body: c.body.id, keep: true, by: "Ben" } as never);
      expect(kept.features.map((f) => f.status.error ?? f.status.status)).toEqual(["ok", "ok"]);
      expect(kept.tree.result!.volume).toBeCloseTo(8000, 5);
    } finally {
      delete process.env.ZHINU_AGENT_EDITS;
      agent.close();
      b.close();
    }
  }, 180_000);

  it("a feature file from before (v13, v15) opens as it is, byte for byte, and an edit goes on from it", async () => {
    const b = await open();
    await block(b, "old");
    await b.call("niulang.feature.add", { item: "old", feature: { feature: "pocket", title: "Cut", sketch: rect(5, 5, 15, 15, 10), length: 4 } });
    const file = readdirSync(dir, { recursive: true, encoding: "utf8" }).map((f) => join(dir, f)).find((f) => /\/old\.cell\/.*3d\.jsonl$/.test(f))!;
    let v = 13;
    const now = readFileSync(file, "utf8"), before = now.replace(new RegExp(`("schemaVersion":\\s*)${FEATURE_SCHEMA_VERSION}\\b`, "g"), (_x, k: string) => `${k}${(v = 28 - v)}`); // 15, 13
    expect(before).not.toBe(now);
    writeFileSync(file, before);
    for (let i = 0; i < 2; i++) {
      const o = await b.call("niulang.body.get", { item: "old" });
      expect(o.tree.result!.volume).toBeCloseTo(7600, 5);
      expect(o.features.map((f) => f.status.status)).toEqual(["ok", "ok"]);
      expect(readFileSync(file, "utf8")).toBe(before);
    }
    const e = await b.call("niulang.feature.edit", { feature: "old-pad-1", set: { length: 12, taper: 0 } });
    expect(e.tree.result!.volume).toBeCloseTo(9200, 5);
    b.close();
  }, 120_000);

  it("an agent's tool and a person's command make the same shape", async () => {
    const b = await open();
    await block(b, "hand-made");
    await block(b, "agent-made");
    const asked = { op: "scale-body", factor: 1.5, about: [0, 0, 0] };
    await b.call("niulang.direct", { ...asked, item: "hand-made", by: "Ben" } as never);
    await NIULANG_TOOLS.find((t) => t.name === "niulang_direct_edit")!.run({ ...asked, item: "agent-made" }, ((method: string, p: object) => b.call(`niulang.${method}` as never, { by: "Ben", ...p } as never)) as never);
    const [x, y] = [await b.call("niulang.body.get", { item: "hand-made" }), await b.call("niulang.body.get", { item: "agent-made" })];
    expect(y.tree.result!.volume).toBe(x.tree.result!.volume);
    expect((y.features.at(-1)!.feature as { params: unknown }).params).toEqual((x.features.at(-1)!.feature as { params: unknown }).params);
    b.close();
  }, 180_000);

  it("the opposite hand of an opposite hand is the part again; a body added later is mirrored too", async () => {
    const b = await open();
    await block(b, "arm");
    const asm = await b.call("niulang.assembly.create", { title: "Pair", parts: [{ item: "arm" }] } as never);
    const m = await b.call("niulang.assembly.mirror", { assembly: "pair", instances: [asm.assembly.instances[0]!.id], plane: { normal: [1, 0, 0] } } as never);
    expect(m.placed[0]!.item).toBe("arm-opposite");
    const back = await b.call("niulang.assembly.mirror", { assembly: "pair", instances: [m.placed[0]!.instance], plane: { normal: [1, 0, 0] } } as never);
    expect(back.placed[0]!.item).toBe("arm");
    // Mirrored there and back it stands where the first does.
    const at = (id: string) => back.assembly.instances.find((x) => x.id === id)!.transform;
    at(back.placed[0]!.instance).translate.forEach((v, i) => expect(v).toBeCloseTo(at(asm.assembly.instances[0]!.id).translate[i]!, 6));
    expect(Math.abs(at(back.placed[0]!.instance).rotate[3])).toBeCloseTo(1, 6);
    await expect(b.call("niulang.item.get", { item: "arm-opposite-opposite" })).rejects.toThrow();

    await b.call("niulang.feature.add", { item: "arm", newBody: true, feature: { feature: "pad", title: "Pin", sketch: rect(60, 0, 65, 5), length: 4 } } as never);
    await b.call("niulang.assembly.mirror", { assembly: "pair", instances: [asm.assembly.instances[0]!.id], plane: { normal: [0, 1, 0] } } as never);
    const hand = await b.call("niulang.item.get", { item: "arm-opposite" });
    expect(hand.bodies).toHaveLength(2);
    // A face of another part doesn't say this instance's plane.
    await block(b, "other", 10, 10, 10, "Lid");
    const lid = (await b.call("niulang.item.get", { item: "other" })).bodies[0]!.refs.find((r) => r.geometry.type === "plane")!;
    await expect(b.call("niulang.assembly.mirror", { assembly: "pair", instances: [asm.assembly.instances[0]!.id], plane: { instance: asm.assembly.instances[0]!.id, ref: lid.id } } as never)).rejects.toThrow(/has no face called/);
    b.close();
  }, 240_000);
});
