/**
 * Sketches through the session (Niulang D0036, D0037; one command API, Zhinü D0004): Ben draws and fully
 * constrains the bracket, pads it, changes one dimension and the pad follows; an agent's values are
 * proposals; an over-constrained sketch names its conflict; a v1 sketch on disk reads as v2; the agent tools
 * answer in words.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BRACKET_OPS, type NiulangSessionMethods } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { formatSketch, NIULANG_TOOLS } from "./tools.ts";
import { readNodeMap as readNodes, writeNodeMap } from "./view-store.ts";
// A view file's nodes, loosely typed for the assertions (as JSON.parse gave them before e18).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const readNodeMap = (root: string, rel: string) => readNodes(root, rel) as Record<string, any>;
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" };
const join_ = (url: string, a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);
const L_AREA = 60 * 8 + 10 * 32 - Math.PI * 3.3 * 3.3;

describe("niulang.sketch.* in the session", () => {
  let dir: string;
  let url: string;
  let http: Server;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-sketch-"));
    for (const [p, t] of Object.entries(newKbFiles("Sketch test"))) {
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

  it("a pad never writes back an older sketch: by id it takes the saved one, an old copy is refused, the same copy is fine", async () => {
    const b = await join_(url, ben), g = await join_(url, agent), P = { item: "late", length: 5 };
    const box = [{ op: "box", from: [0, 0], to: [20, 10] }] as never;
    const was = (await b.call("niulang.sketch.edit", { sketch: "late-outline", item: "late", itemTitle: "Late", ops: box })).sketch;
    const { feature } = await b.call("niulang.pad", { ...P, sketch: was });
    expect(feature.sketch).toBe("late-outline");
    await g.call("niulang.sketch.edit", { sketch: "late-outline", ops: [{ op: "add", infer: false, element: { id: "later", type: "circle", center: [10, 5], radius: 2 } }] as never });
    const saved = async () => (await b.call("niulang.sketch.get", { sketch: "late-outline" })).sketch;
    const holes = async () => (await saved()).elements.filter((e) => e.type === "circle").length;
    for (const c of [b, g]) {
      await expect(c.call("niulang.pad", { ...P, feature: feature.id, sketch: was })).rejects.toThrow(/isn't this copy of it any more.*Nothing was made.*late-outline/);
      await expect(c.call("niulang.pad", { ...P, sketch: was })).rejects.toThrow(/isn't this copy/);
      await expect(c.call("niulang.feature.edit", { feature: feature.id, set: { sketch: was } } as never)).rejects.toThrow(/isn't this copy/);
      expect(await holes()).toBe(1);
    }
    // Through the agent's tools too, which complete a new outline's constraints and drop its id.
    const viaTool = (name: string, a: object) => NIULANG_TOOLS.find((t) => t.name === name)!.run(a as never, ((m: string, p: object) => g.call(`niulang.${m}` as never, p as never)) as never);
    await expect(viaTool("niulang_pad", { ...P, feature: feature.id, sketch: was })).rejects.toThrow(/isn't this copy/);
    await expect(viaTool("niulang_feature_add", { item: "late", feature: { feature: "pocket", length: 1, sketch: was } })).rejects.toThrow(/isn't this copy/);
    expect(await holes()).toBe(1);
    expect((await b.call("niulang.sketch.list", { item: "late" })).map((s) => s.id)).toEqual(["late-outline"]);
    const again = await b.call("niulang.pad", { ...P, feature: feature.id, sketch: "late-outline" });
    expect(again.props.volume).toBeCloseTo((200 - 4 * Math.PI) * 5, 3);
    // The copy as it is saved now goes too, and changes nothing in it.
    expect((await b.call("niulang.pad", { ...P, feature: feature.id, sketch: await saved() })).props.volume).toBeCloseTo(again.props.volume, 6);
    expect(await viaTool("niulang_pad", { ...P, feature: feature.id, sketch: await saved() })).toMatch(/made body/);
    expect(await holes()).toBe(1);
    await expect(b.call("niulang.pad", { ...P, sketch: "no-such" })).rejects.toThrow(/no sketch "no-such"/);
  }, 120_000);

  it("Ben draws the bracket on XY, constrains it fully, pads it, and a changed width re-pads", async () => {
    const b = await join_(url, ben);
    const s = await b.call("niulang.sketch.edit", { sketch: "bracket-profile", item: "bracket", itemTitle: "Bracket", title: "Base sketch", support: { kind: "datum", plane: "XY" }, ops: BRACKET_OPS });
    expect(s.report.status).toBe("fully");
    expect(s.report.dof).toBe(0);
    expect(s.sketch.provenance).toBeUndefined();
    const stored = readNodeMap(dir, "projects/bracket/bracket/views/3d/3d.jsonl")["bracket-profile"]!;
    expect(stored).toMatchObject({ schemaVersion: 6, kind: "sketch", support: { kind: "datum", plane: "XY" }, provenance: { by: "Ben" } });
    expect(stored.constraints).toHaveLength(20);

    const pad = await b.call("niulang.pad", { item: "bracket", sketch: s.sketch, length: 8 });
    expect(pad.feature.sketch).toBe("bracket-profile");
    expect(pad.props.volume).toBeCloseTo(L_AREA * 8, 4);

    const w = await b.call("niulang.sketch.edit", { sketch: "bracket-profile", ops: [{ op: "set", constraint: "Width", value: 75 }] });
    expect(w.report.status).toBe("fully");
    expect(w.usedBy).toHaveLength(1);
    expect(w.usedBy[0]!.result).toMatch(/^volume/);
    const after = await b.call("niulang.item.get", { item: "bracket" });
    expect(after.bodies).toHaveLength(1);
    // With feature trees (Niulang D0031) the result is the body tree's, not the feature's.
    const tree = await b.call("niulang.body.get", { item: "bracket" });
    expect(tree.tree.result?.volume).toBeCloseTo((L_AREA + 15 * 8) * 8, 4);
    expect((await b.call("niulang.sketch.list", { item: "bracket" }))[0]).toMatchObject({ id: "bracket-profile", status: "fully", dof: 0, constraints: 20 });
  }, 120_000);

  it("an agent's value is a proposal (dashed) until Ben keeps it", async () => {
    const a = await join_(url, agent);
    const r = await a.call("niulang.sketch.edit", { sketch: "bracket-profile", repad: false, ops: [{ op: "set", constraint: "height", value: 45 }] });
    const h = r.sketch.constraints.find((c) => c.id === "height")!;
    expect(h).toMatchObject({ value: 45, proposed: true, source: "agent" });
    const b = await join_(url, ben);
    const k = await b.call("niulang.sketch.edit", { sketch: "bracket-profile", repad: false, ops: [{ op: "accept" }] });
    expect(k.sketch.constraints.find((c) => c.id === "height")!.proposed).toBeUndefined();
  }, 60_000);

  it("over-constrained: the conflict is named in words, nothing is padded, the dry run writes nothing", async () => {
    const b = await join_(url, ben);
    const before = readFileSync(join(dir, "projects/bracket/bracket/views/3d/3d.jsonl"), "utf8");
    const dry = await b.call("niulang.sketch.solve", { sketch: (await b.call("niulang.sketch.get", { sketch: "bracket-profile" })).sketch, ops: [{ op: "constrain", constraint: { type: "distance", refs: ["foot"], value: 58 } }] });
    expect(dry.report.status).toBe("over");
    expect(dry.report.text).toMatch(/distance 58 mm \(foot\) conflicts with Width 75 mm/);
    expect(readFileSync(join(dir, "projects/bracket/bracket/views/3d/3d.jsonl"), "utf8")).toBe(before);
    const r = await b.call("niulang.sketch.edit", { sketch: "bracket-profile", ops: [{ op: "constrain", constraint: { id: "w2", type: "distance", refs: ["foot"], value: 58 } }] });
    expect(r.report.status).toBe("over");
    expect(r.usedBy[0]!.error).toMatch(/doesn't solve/);
    await b.call("niulang.sketch.edit", { sketch: "bracket-profile", repad: false, ops: [{ op: "remove", ids: ["w2"] }] });
  }, 60_000);

  it("a v1 sketch on disk reads as v3 (migration, D0094), and the tools answer in words", async () => {
    const f = "projects/bracket/bracket/views/3d/3d.jsonl";
    const all = readNodeMap(dir, f);
    all["old-plate"] = { id: "old-plate", kind: "sketch", schemaVersion: 1, title: "Old plate", plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [{ id: "c", type: "circle", center: [0, 0], radius: 5 }] };
    writeNodeMap(dir, f, all);
    const b = await join_(url, ben);
    const g = await b.call("niulang.sketch.get", { sketch: "old-plate" });
    expect(g.sketch.schemaVersion).toBe(6);
    expect(g.report.text).toMatch(/Under-constrained: 3 degrees of freedom left/);
    const text = formatSketch(await b.call("niulang.sketch.get", { sketch: "bracket-profile" }));
    expect(text).toMatch(/^Sketch bracket-profile \(Base sketch\) on the XY plane: Fully constrained/);
    expect(text).toMatch(/foot line \(0, 0\) → \(75, 0\), length 75/);
    const tool = NIULANG_TOOLS.find((t) => t.name === "niulang_sketch_edit")!;
    expect(tool.description).toMatch(/tangent \[line, circle\|arc\]/);
  }, 60_000);
});
