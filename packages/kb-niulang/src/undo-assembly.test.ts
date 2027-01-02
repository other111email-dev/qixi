/**
 * Undo your own covers the rest (Niulang D0117; batch 17 item 1), through the session: making an assembly (its new
 * project folder goes too), mates, Keep this angle (drive with keep), drive limits (D0119), intent notes, kept
 * measurements, clash settings and taking a part out, each undone by the person who did it, the others' changes
 * left alone; and the agent's own undo tool (niulang_undo).
 */
import { knowledgeTextAt } from "@zhinu/kb-host";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type NiulangSessionMethods, rectangleSketch } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { decodeView3d, newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { NIULANG_TOOLS } from "./tools.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" };
type S = Methods & NiulangSessionMethods;
const join_ = (url: string, a: Actor) => connectSession<S>(url, a, WebSocket as never);
const { id: _id, ...plate } = rectangleSketch({ id: "x", width: 40, height: 20, holes: [{ center: [5, 10], diameter: 4 }] });
const HINGE = "projects/hinge/hinge";
const end = (instance: string, ref: string) => ({ instance, ref });

describe("undo your own: assemblies, mates, keep, limits, notes, measurements, clash settings (D0117)", () => {
  let dir: string, url: string, http: Server;
  let b: Awaited<ReturnType<typeof join_>>, g: Awaited<ReturnType<typeof join_>>;
  const read = (p: string) => readFileSync(join(dir, p), "utf8");
  const json = (p: string) => JSON.parse(read(p)) as Record<string, Record<string, unknown>>;
  // The assembly view's one file (e18, Niulang 0226): the assembly node (instances), mates and drive limits by id.
  const ASM = `${HINGE}/views/assembly/assembly.jsonl`;
  const view = () => decodeView3d(ASM, read(ASM)).nodes;
  const ofKind = (k: string) => Object.values(view()).filter((n) => n.kind === k);
  const asmNode = () => JSON.stringify(ofKind("assembly")[0]);
  const agentCall = ((m: string, p: unknown) => g.call(`niulang.${m}` as never, p as never)) as Parameters<(typeof NIULANG_TOOLS)[number]["run"]>[1];
  const undoTool = (args: Record<string, unknown> = {}) => NIULANG_TOOLS.find((t) => t.name === "niulang_undo")!.run(args, agentCall);

  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    // Written for Manual: the agent's mate below is a proposal, which moves nothing. Since D0380 (batch 17) an agent's
    // changes apply at once by default, so its mate would be kept and solved, rewrite assembly.json and (rightly)
    // block Ben's undo of his own mate behind it: these tests failed from then on (batch 21 item I).
    process.env.ZHINU_AGENT_EDITS = "propose";
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-undo-asm-"));
    for (const [p, t] of Object.entries(newKbFiles("Undo test"))) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), t);
    }
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
    b = await join_(url, ben);
    g = await join_(url, agent);
    await b.call("niulang.pad", { item: "plate-a", itemTitle: "Plate A", sketch: plate, length: 2 });
    await b.call("niulang.pad", { item: "plate-b", itemTitle: "Plate B", sketch: plate, length: 2 });
  }, 120_000);
  afterAll(() => {
    b?.close();
    g?.close();
    serverEngine().close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    delete process.env.ZHINU_AGENT_EDITS;
    rmSync(dir, { recursive: true, force: true });
  });

  it("making an assembly: undo takes it out with the project folder made for it; redo brings it back", async () => {
    await b.call("niulang.assembly.create", { title: "Hinge", parts: [{ item: "plate-a" }, { item: "plate-b" }] });
    expect(existsSync(join(dir, ASM))).toBe(true);
    expect(existsSync(join(dir, "projects/hinge/README.md"))).toBe(true);
    expect(await b.call("niulang.undo", {})).toMatchObject({ text: "Undid: made assembly Hinge (you)" });
    expect(existsSync(join(dir, "projects/hinge"))).toBe(false);
    expect((await b.call("niulang.items.list", {})).map((i) => i.id)).not.toContain("hinge");
    expect(await b.call("niulang.redo", {})).toMatchObject({ text: "Redid: made assembly Hinge (you)" });
    expect((await b.call("niulang.assembly.get", { item: "hinge" })).instances.map((i) => i.alias)).toEqual(["Plate A", "Plate B"]);
  }, 60_000);

  it("mates: Ben's undo takes back his mate (and the move it made), not the agent's proposal after it", async () => {
    const before = asmNode();
    await b.call("niulang.mate.add", { assembly: "hinge", mate: { mate: "concentric", title: "Pin", a: end("plate-b", "Pad 1 side hole1"), b: end("plate-a", "Pad 1 side hole1") } });
    expect(asmNode()).not.toBe(before); // the solve moved Plate B
    await g.call("niulang.mate.add", { assembly: "hinge", mate: { mate: "coincident", title: "Agent's B on A", a: end("plate-b", "Pad 1 start face"), b: end("plate-a", "Pad 1 end face") } });
    expect(await b.call("niulang.undo", {})).toMatchObject({ text: "Undid: added mate Pin (you)" });
    const mates = (await b.call("niulang.mates.get", { assembly: "hinge" })).mates;
    expect(mates.map((m) => [m.title, m.state])).toEqual([["Agent's B on A", "proposed"]]);
    expect(asmNode()).toBe(before);
    // The agent's own undo tool takes back its proposal, and says so as the agent's.
    expect(await undoTool()).toBe("Undid: added mate Agent's B on A (yours)");
    expect((await b.call("niulang.mates.get", { assembly: "hinge" })).mates).toEqual([]);
    expect(await undoTool()).toMatch(/^Nothing of yours to undo/);
    expect(await undoTool({ redo: true })).toBe("Redid: added mate Agent's B on A (yours)");
    expect(await undoTool()).toBe("Undid: added mate Agent's B on A (yours)");
    // Ben's redo: his mate back.
    expect(await b.call("niulang.redo", {})).toMatchObject({ text: "Redid: added mate Pin (you)" });
    await b.call("niulang.mate.add", { assembly: "hinge", mate: { mate: "coincident", title: "B on A", a: end("plate-b", "Pad 1 start face"), b: end("plate-a", "Pad 1 end face") } });
    expect((await b.call("niulang.mates.get", { assembly: "hinge" })).solve.text).toMatch(/Plate B can still turn/);
  }, 60_000);

  it("editing and removing a mate are undone", async () => {
    const id = (await b.call("niulang.mates.get", { assembly: "hinge" })).mates.find((m) => m.title === "B on A")!.id;
    await b.call("niulang.mate.edit", { assembly: "hinge", mate: id, suppressed: true });
    expect(await b.call("niulang.undo", {})).toMatchObject({ text: "Undid: changed mate B on A (you)" });
    expect((await b.call("niulang.mates.get", { assembly: "hinge" })).mates.find((m) => m.id === id)!.suppressed).toBe(false);
    await b.call("niulang.mate.remove", { assembly: "hinge", mate: id });
    expect(await b.call("niulang.undo", {})).toMatchObject({ text: `Undid: removed mate ${id} (you)` });
    expect((await b.call("niulang.mates.get", { assembly: "hinge" })).mates.map((m) => m.title).sort()).toEqual(["B on A", "Pin"]);
  }, 60_000);

  it("Keep this angle: undo puts the parts back where they were", async () => {
    const before = asmNode();
    const k = await b.call("niulang.drive", { assembly: "hinge", instance: "Plate B", value: 30, keep: true });
    expect(k.text).toMatch(/^Kept Plate B: turn about .* at 30°/);
    expect(asmNode()).not.toBe(before);
    expect(await b.call("niulang.undo", {})).toMatchObject({ text: expect.stringMatching(/^Undid: kept Plate B: turn about .*'s axis at 30° \(you\)$/) });
    expect(asmNode()).toBe(before);
  }, 60_000);

  it("drive limits are stored on the joint (D0119), read back by mates.get and the drive, and undone", async () => {
    const d = await b.call("niulang.drive", { assembly: "hinge", instance: "Plate B", value: 0, min: -10, max: 50 });
    expect(d.drive).toMatchObject({ min: -10, max: 50 });
    const key = "free:plate-b:0";
    expect((await b.call("niulang.mates.get", { assembly: "hinge" })).limits).toEqual({ [key]: { min: -10, max: 50 } });
    // A later drive with no limits uses the stored ones; one end given keeps the other.
    expect((await b.call("niulang.drive", { assembly: "hinge", instance: "Plate B", value: 5 })).drive).toMatchObject({ min: -10, max: 50 });
    await b.call("niulang.drive", { assembly: "hinge", instance: "Plate B", value: 5, max: 40 });
    expect((await b.call("niulang.mates.get", { assembly: "hinge" })).limits?.[key]).toEqual({ min: -10, max: 40 });
    expect(await b.call("niulang.undo", {})).toMatchObject({ text: "Undid: set the limits of Plate B: turn about Pad 1 side hole1's axis to -10–40° (you)" });
    expect((await b.call("niulang.mates.get", { assembly: "hinge" })).limits?.[key]).toEqual({ min: -10, max: 50 });
    // The agent's limits (Ben's scissor test: niulang_drive min/max weren't stored) are stored as the agent's.
    await NIULANG_TOOLS.find((t) => t.name === "niulang_drive")!.run({ assembly: "hinge", instance: "Plate B", value: 0, min: 0, max: 60 }, agentCall);
    const node = ofKind("drive-limits")[0]!;
    expect(node).toMatchObject({ kind: "drive-limits", joint: key, min: 0, max: 60 });
    expect((node.provenance as { by: string }).by).toBe("claude-opus-5-5");
    expect(await undoTool()).toMatch(/^Undid: set the limits of Plate B: turn .* to 0–60° \(yours\)$/);
    expect((await b.call("niulang.mates.get", { assembly: "hinge" })).limits?.[key]).toEqual({ min: -10, max: 50 });
    // Ben's first limits are his to undo: the node goes (it was made by that drive; the view file stays, e18).
    expect(await b.call("niulang.undo", {})).toMatchObject({ text: expect.stringMatching(/^Undid: set the limits of Plate B: turn .* to -10–50° \(you\)$/) });
    expect(ofKind("drive-limits")).toEqual([]);
  }, 60_000);

  it("an intent note, a kept measurement and the clash tolerance are each undone", async () => {
    await b.call("niulang.intent.add", { about: ["plate-a"], kind: "intent", text: "the pin goes through here", words: "pin goes here" });
    // A part's intent is in its 3D view's knowledge (e18: the lowest level that holds it).
    expect(knowledgeTextAt(join(dir, "projects/plate-a/plate-a/knowledge/knowledge.jsonl")).trim().split("\n").map((l) => JSON.parse(l) as { text?: string }).filter((f) => f.text).map((f) => f.text)).toEqual(["the pin goes through here"]); // Qixi Q0012
    expect(await b.call("niulang.undo", {})).toMatchObject({ text: "Undid: noted an intent: the pin goes through here (you)" });
    expect(existsSync(join(dir, "projects/plate-a/plate-a/knowledge/knowledge.jsonl"))).toBe(false);

    const m = await b.call("niulang.measure", { item: "plate-a", a: { ref: "Pad 1 side hole1" }, show: true });
    expect(m.kept).toBeDefined();
    expect(await b.call("niulang.measurements.get", { item: "plate-a" })).toHaveLength(1);
    expect(await b.call("niulang.undo", {})).toMatchObject({ text: expect.stringMatching(/^Undid: kept a measurement on plate-a .*\(you\)$/) });
    expect(await b.call("niulang.measurements.get", { item: "plate-a" })).toEqual([]);

    await b.call("niulang.clash.settings", { assembly: "hinge", tolerance: 0.05 });
    expect(await b.call("niulang.undo", {})).toMatchObject({ text: "Undid: set the clash tolerance of hinge to 0.05 mm (you)" });
    expect((await b.call("niulang.clash.settings", { assembly: "hinge" })).tolerance).toBe(0.01);
  }, 60_000);

  it("taking a part out (with its mates) is undone: the part and its mates come back", async () => {
    const asm = read(ASM);
    const r = await b.call("niulang.assembly.remove", { assembly: "hinge", instance: "Plate B" });
    expect(r.removed.mates.sort()).toEqual(["B on A", "Pin"]);
    expect(await b.call("niulang.undo", {})).toMatchObject({ text: "Undid: took Plate B out of Hinge (you)" });
    expect(read(ASM)).toBe(asm); // the instance and its mates, the same bytes (canonical writing, Q0011)
  }, 60_000);

  it("adding a part is undone", async () => {
    await b.call("niulang.assembly.add", { assembly: "hinge", item: "plate-a" });
    expect((await b.call("niulang.assembly.get", { item: "hinge" })).instances).toHaveLength(3);
    expect(await b.call("niulang.undo", {})).toMatchObject({ text: "Undid: added Plate A 2 to Hinge (you)" });
    expect((await b.call("niulang.assembly.get", { item: "hinge" })).instances).toHaveLength(2);
  }, 60_000);
});
