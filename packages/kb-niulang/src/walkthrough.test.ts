/**
 * An assembly's walkthroughs through the session (batch 46 item 12, Niulang 0260): a person makes and changes one, an
 * agent drafts one from the mates and plays it in the one window that shows the assembly; steps say what changed under
 * them; undo; what a newer Qixi made is left alone; the assembly itself never changes.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NiulangSessionMethods, Vec3 } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Events, type JoinOptions, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { stepReads } from "./step.ts";
import { NIULANG_TOOLS } from "./tools.ts";
import { facesOf } from "./walkthrough.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const ada: Actor = { kind: "human", id: "Ada" };
const bot: Actor = { kind: "agent", id: "walk-agent", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };
type P = [number, number];
const block = (title: string, w: number, h: number, length: number) => ({
  feature: "pad" as const, title, length,
  sketch: { title, plane: { origin: [0, 0, 0] as Vec3, normal: [0, 0, 1] as Vec3, xDir: [1, 0, 0] as Vec3 }, elements: ([["a", [0, 0], [w, 0]], ["b", [w, 0], [w, h]], ["c", [w, h], [0, h]], ["d", [0, h], [0, 0]]] as [string, P, P][]).map(([id, from, to]) => ({ id, type: "line" as const, from, to })) },
});

describe("walkthroughs of an assembly (Niulang 0260)", () => {
  let dir: string, url: string, http: Server;
  const connect = (a: Actor, o?: JoinOptions) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never, undefined, undefined, o);
  type C = Awaited<ReturnType<typeof connect>>;
  const plays = (c: C) => { const got: Events["play"][] = []; c.on("play", (d) => got.push(d)); return got; };
  const settle = () => new Promise((r) => setTimeout(r, 200));
  const tool = (c: C, name: string, a: Record<string, unknown>) => NIULANG_TOOLS.find((t) => t.name === name)!.run(a, ((m: string, p: unknown) => c.call(`niulang.${m}` as never, p as never)) as never);
  const file = () => join(dir, asmDir, "knowledge/answers.jsonl");
  const assemblyBytes = () => readFileSync(join(dir, asmDir, "views/assembly/assembly.jsonl"), "utf8");
  let asmDir = "", b: C;

  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-walk-"));
    for (const [p, t] of Object.entries(newKbFiles("Walkthrough test"))) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), t);
    }
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
    b = await connect(ben);
    await b.call("niulang.feature.add", { item: "box", itemTitle: "Box", feature: block("Box", 20, 20, 10) });
    await b.call("niulang.feature.add", { item: "lid", itemTitle: "Lid", feature: block("Lid", 20, 20, 2) });
    await b.call("niulang.feature.add", { item: "foot", itemTitle: "Foot", feature: block("Foot", 4, 4, 3) });
    await b.call("niulang.assembly.create", { title: "Boxed", parts: [{ item: "box" }, { item: "lid" }, { item: "foot" }] });
    await b.call("niulang.mate.add", { assembly: "boxed", mate: { mate: "ground", title: "Box held", a: { instance: "Box", ref: "ref:ref-box-pad-1-start" } } } as never);
    await b.call("niulang.mate.add", { assembly: "boxed", mate: { mate: "coincident", title: "Lid on Box", a: { instance: "Lid", ref: "ref:ref-lid-pad-1-start" }, b: { instance: "Box", ref: "ref:ref-box-pad-1-end" } } } as never);
    asmDir = (await b.call("niulang.items.list", {})).find((r) => r.id === "boxed")!.dir;
  }, 240_000);
  afterAll(() => {
    b?.close();
    serverEngine().close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
  });

  it("a person makes one: steps with parts, state and angle; add, edit, move, drop; stored with its version; undone", async () => {
    const before = assemblyBytes();
    expect((await b.call("niulang.walkthrough.get", { item: "boxed" })).text).toBe("Boxed has no walkthrough yet.");
    const made = await b.call("niulang.walkthrough.set", { item: "boxed", title: "Closing the box", steps: [{ title: "The box", parts: ["Box"] }, { title: "The lid", text: "Put the lid on.", parts: ["lid"], state: "apart", direction: [0, 0, 1], distance: 20, look: [1, -1, 0.5] }] });
    const w = made.walkthrough!.walkthrough;
    expect(w).toMatchObject({ id: "walk-boxed-1", schemaVersion: 1, title: "Closing the box", assembly: "boxed", provenance: { by: "Ben", origin: "human" } });
    expect(w.proposed).toBeUndefined();
    expect(w.steps.map((s) => s.text)).toEqual(["", "Put the lid on."]);
    expect(made.walkthrough!.unused).toHaveLength(1);
    expect(Object.values(w.steps[1]!.was)[0]).toMatchObject({ alias: "Lid", item: "lid", shape: { faces: 6 } });
    const line = readFileSync(file(), "utf8").split("\n").find((l) => l.includes("walk-boxed-1"))!;
    expect(JSON.parse(line)).toMatchObject({ kind: "assembly-walkthrough", schemaVersion: 1, prov: { by: "Ben" } });

    await b.call("niulang.walkthrough.set", { item: "boxed", add: { title: "The foot", parts: ["Foot"], at: 1 } });
    await b.call("niulang.walkthrough.set", { item: "boxed", move: { step: 1, to: 3 } });
    const e = await b.call("niulang.walkthrough.set", { item: "boxed", edit: { step: 2, distance: null, bullets: ["Mind the rim"] } });
    expect(e.walkthrough!.walkthrough.steps.map((s) => s.title)).toEqual(["The box", "The lid", "The foot"]);
    expect(e.walkthrough!.walkthrough.steps[1]).toMatchObject({ bullets: ["Mind the rim"], direction: [0, 0, 1] });
    expect(e.walkthrough!.walkthrough.steps[1]!.distance).toBeUndefined();
    expect(e.walkthrough!.unused).toEqual([]);
    const d = await b.call("niulang.walkthrough.set", { item: "boxed", drop: 3 });
    expect(d.walkthrough!.walkthrough.steps).toHaveLength(2);
    // Undo puts the step back; redo takes it away again.
    expect(await b.call("niulang.undo", {})).toMatchObject({ text: "Undid: changed Closing the box of boxed (you)" });
    expect((await b.call("niulang.walkthrough.get", { item: "boxed" })).walkthroughs[0]!.walkthrough.steps).toHaveLength(3);
    await b.call("niulang.redo", {});
    expect((await b.call("niulang.walkthrough.get", { item: "boxed" })).walkthroughs[0]!.walkthrough.steps).toHaveLength(2);
    await expect(b.call("niulang.walkthrough.set", { item: "boxed", add: { parts: ["Hinge"] } })).rejects.toThrow(/no part "Hinge" in Boxed \(its parts: Box, Lid, Foot\)/);
    await expect(b.call("niulang.walkthrough.set", { item: "boxed", edit: { step: 9, text: "x" } })).rejects.toThrow(/no step 9/);
    await expect(b.call("niulang.walkthrough.set", { item: "boxed", add: { state: "exploded" } })).rejects.toThrow(/no exploded view yet/);
    expect(assemblyBytes()).toBe(before);
  }, 240_000);

  it("an agent drafts one from the mates: proposed, only what the mates say; only a person keeps it; it removes only its own", async () => {
    const a = await connect(bot);
    const text = await tool(a, "niulang_walkthrough", { item: "boxed", draft: true });
    expect(text).toMatch(/^Made Draft from the mates .*Proposed from the mates, not checked\. The order follows the mates/);
    expect(text).toMatch(/Mated to Box: Lid on Box \(coincident\)\./);
    expect(text).toMatch(/No mate joins these to the parts before\./);
    const id = (await a.call("niulang.walkthrough.get", { item: "boxed" })).walkthroughs.find((w) => w.walkthrough.proposed)!.walkthrough;
    expect(id.proposed).toEqual({ by: "test-model", from: "mates" });
    expect(id.steps[1]).toMatchObject({ state: "apart", direction: [0, 0, 1] });
    expect(id.steps.every((s) => s.distance === undefined)).toBe(true);
    await expect(a.call("niulang.walkthrough.set", { item: "boxed", walkthrough: id.id, keep: true })).rejects.toThrow(/only a person keeps/);
    await expect(a.call("niulang.walkthrough.set", { item: "boxed", walkthrough: "Closing the box", remove: true })).rejects.toThrow(/isn't yours to remove/);
    await expect(a.call("niulang.walkthrough.set", { item: "boxed", add: { text: "x" } })).rejects.toThrow(/several walkthroughs/);
    const kept = await b.call("niulang.walkthrough.set", { item: "boxed", walkthrough: id.id, keep: true });
    expect(kept.walkthrough!.walkthrough.proposed).toBeUndefined();
    // An agent changes what a person kept: proposed again.
    const again = await a.call("niulang.walkthrough.set", { item: "boxed", walkthrough: id.id, edit: { step: 1, text: "Start with the box." } });
    expect(again.walkthrough!.walkthrough.proposed).toEqual({ by: "test-model", from: "agent" });
    // A person kept it: no longer the agent's to remove.
    await expect(a.call("niulang.walkthrough.set", { item: "boxed", walkthrough: id.id, remove: true })).rejects.toThrow(/isn't yours to remove/);
    await b.call("niulang.walkthrough.set", { item: "boxed", walkthrough: id.id, remove: true });
    expect((await b.call("niulang.walkthrough.get", { item: "boxed" })).walkthroughs.map((w) => w.walkthrough.title)).toEqual(["Closing the box"]);
    a.close();
  }, 240_000);

  it("an agent that changed a word of a person's walkthrough, or whose own a person changed, can't remove it; its untouched own it can", async () => {
    const a = await connect(bot), set = (c: C, p: object) => c.call("niulang.walkthrough.set", { item: "boxed", ...p });
    await set(b, { title: "Ben's", steps: [{ text: "Mine", parts: ["Box"] }] });
    await set(a, { walkthrough: "Ben's", edit: { step: 1, title: "One" } });
    await expect(set(a, { walkthrough: "Ben's", remove: true })).rejects.toThrow(/isn't yours to remove/);
    await set(a, { title: "Bot's", steps: [{ text: "Mine", parts: ["Box"] }] });
    await set(b, { walkthrough: "Bot's", edit: { step: 1, text: "Better" } });
    await expect(set(a, { walkthrough: "Bot's", remove: true })).rejects.toThrow(/isn't yours to remove/);
    await set(a, { walkthrough: "Bot's", steps: [{ text: "Again", parts: ["Box"] }] }); // replacing them all doesn't make it the agent's
    await expect(set(a, { walkthrough: "Bot's", remove: true })).rejects.toThrow(/isn't yours to remove/);
    await set(a, { title: "Bot's own", steps: [{ parts: ["Box"] }] });
    await set(a, { walkthrough: "Bot's own", remove: true });
    for (const t of ["Ben's", "Bot's"]) await set(b, { walkthrough: t, remove: true });
    a.close();
  }, 240_000);

  it("an agent's words are never labelled as the mates'; keeping them doesn't make them the person's", async () => {
    const a = await connect(bot), set = async (c: C, p: object) => (await c.call("niulang.walkthrough.set", { item: "boxed", ...p }));
    const made = (await set(a, { title: "Told", draft: true })).walkthrough!.walkthrough;
    expect(made.proposed!.from).toBe("mates");
    const told = await set(a, { walkthrough: made.id, steps: [{ text: "Tighten to 5 Nm.", parts: ["Lid"] }] });
    expect(told.walkthrough!.walkthrough.proposed).toEqual({ by: "test-model", from: "agent" });
    expect(told.text).toMatch(/Proposed by test-model, not checked/);
    const kept = await set(b, { walkthrough: made.id, keep: true });
    expect(kept.walkthrough!.walkthrough).toMatchObject({ madeBy: { by: "test-model", kind: "agent" }, writers: [{ by: "test-model", kind: "agent", model: "test-model" }], keptBy: { by: "Ben" } });
    expect(kept.text).toMatch(/By test-model, kept by Ben\./);
    const more = await set(b, { walkthrough: made.id, edit: { step: 1, title: "Lid" } });
    expect(more.walkthrough!.walkthrough.writers.map((x) => x.by)).toEqual(["test-model", "Ben"]);
    await set(b, { walkthrough: made.id, remove: true });
    a.close();
  }, 240_000);

  it("changes at the same moment are all kept, two quick clicks on two parts too", async () => {
    const c2 = await connect(ada), set = async (c: C, p: object) => (await c.call("niulang.walkthrough.set", { item: "boxed", walkthrough: "Both", ...p })).walkthrough!.walkthrough;
    await b.call("niulang.walkthrough.set", { item: "boxed", title: "Both", steps: [{ parts: ["Box", "Lid", "Foot"] }] });
    await Promise.all([set(b, { add: { text: "one" } }), set(c2, { add: { text: "two" } }), set(b, { add: { text: "three" } })]);
    await Promise.all([set(b, { edit: { step: 1, withoutParts: ["Box"] } }), set(b, { edit: { step: 1, withoutParts: ["Lid"] } })]);
    const w = await set(b, { title: "Both" });
    expect(w.steps.map((x) => x.text).sort()).toEqual(["", "one", "three", "two"]);
    expect(w.steps[0]!.parts).toHaveLength(1);
    await b.call("niulang.walkthrough.set", { item: "boxed", walkthrough: "Both", remove: true });
    c2.close();
  }, 240_000);

  it("a part of a name is never taken for a change; one that fits several is asked back", async () => {
    const set = (p: object) => b.call("niulang.walkthrough.set", { item: "boxed", ...p });
    for (const title of ["Opening the lid", "Closing the lid"]) await set({ title, steps: [{ text: title }] });
    await expect(set({ walkthrough: "lid", remove: true })).rejects.toThrow(/Did you mean "Closing the lid" \(walk-boxed-\d\), "Opening the lid" \(walk-boxed-\d\)\?/);
    await expect(set({ walkthrough: "opening", remove: true })).rejects.toThrow(/whole title or the id/);
    await expect(b.call("niulang.walkthrough.play", { item: "boxed", walkthrough: "lid" })).rejects.toThrow(/several fit "lid"/);
    for (const title of ["Opening the lid", "closing the LID"]) await set({ walkthrough: title, remove: true });
    expect((await b.call("niulang.walkthrough.get", { item: "boxed" })).walkthroughs.map((w) => w.walkthrough.title)).toEqual(["Closing the box"]);
  }, 240_000);

  it("a change inside a sub-assembly shows: a part's shape, another part put in", async () => {
    await b.call("niulang.assembly.create", { title: "Sub", parts: [{ item: "foot" }] });
    await b.call("niulang.assembly.create", { title: "Whole", parts: [{ item: "sub" }, { item: "box" }] });
    await b.call("niulang.walkthrough.set", { item: "whole", title: "W", steps: [{ parts: ["Sub"] }] });
    const issues = async () => (await b.call("niulang.walkthrough.get", { item: "whole" })).walkthroughs[0]!.issues[0]!.map((i) => i.text);
    expect(await issues()).toEqual([]);
    await b.call("niulang.feature.edit", { feature: "foot-pad-1", set: { length: 30 } });
    expect(await issues()).toEqual(["Something in Sub has another shape or place now."]);
    await b.call("niulang.feature.edit", { feature: "foot-pad-1", set: { length: 3 } });
    expect(await issues()).toEqual([]); // built again the same: no change
    await b.call("niulang.assembly.add", { assembly: "sub", item: "lid" });
    expect(await issues()).toEqual(["Sub has other parts in it now."]);
  }, 240_000);

  it("reading them again reads no part's file again, however many there are", async () => {
    const at = join(dir, "libraries-of-steps"), paths: string[] = [];
    const src = join(dir, (await b.call("niulang.item.get", { item: "box" })).bodies[0]!.step), text = readFileSync(src, "utf8");
    mkdirSync(at, { recursive: true });
    for (let k = 0; k < 40; k++) { const p = join(at, `${k}.step`); writeFileSync(p, text.replace(/^(HEADER;)/m, `$1\n/* ${k} */`)); paths.push(p); }
    for (const p of paths) await facesOf(p);
    const before = stepReads(), n = before.worker + before.here;
    for (const p of paths) expect((await facesOf(p)).length).toBe(6);
    const after = stepReads();
    expect(after.worker + after.here).toBe(n);
    rmSync(at, { recursive: true });
  }, 240_000);

  it("plays in the one window of the person that shows the assembly, never another person's", async () => {
    const w1 = await connect(ben), w2 = await connect(ben), other = await connect(ada);
    const p1 = plays(w1), p2 = plays(w2), p3 = plays(other);
    await other.call("niulang.view.set", { item: "boxed" });
    const a = await connect(bot, { follow: w1.hello.connection });
    expect(await tool(a, "niulang_walkthrough_play", { item: "boxed" })).toMatch(/Nobody has Boxed open/);
    await w1.call("niulang.view.set", { item: "boxed" });
    await w2.call("niulang.view.set", { item: "boxed" });
    expect(await tool(a, "niulang_walkthrough_play", { item: "Boxed", walkthrough: "closing", step: 2 })).toMatch(/It is playing in the person's window now, from step 2/);
    await settle();
    expect(p1).toEqual([{ item: "boxed", walkthrough: "walk-boxed-1", step: 1, by: expect.objectContaining({ id: "walk-agent" }) }]);
    // The followed window shows something else now: the one that has it.
    await w1.call("niulang.view.set", { item: "lid" });
    await a.call("niulang.walkthrough.play", { item: "boxed", step: 99 });
    await settle();
    expect(p1).toHaveLength(1);
    expect(p2.map((p) => p.step)).toEqual([1]);
    expect(p3).toEqual([]);
    for (const c of [a, w1, w2, other]) c.close();
  }, 120_000);

  it("a step says what changed under it: another shape, a removed part; a person says it is still right", async () => {
    const steps = async () => (await b.call("niulang.walkthrough.get", { item: "boxed" })).walkthroughs[0]!;
    // A second walkthrough, so the exact words of both kinds of change are seen on their own steps.
    expect((await steps()).issues).toEqual([[], []]);
    await b.call("niulang.feature.edit", { feature: "lid-pad-1", set: { length: 3 } });
    expect((await steps()).issues[1]!.map((i) => i.text)).toEqual(["Lid has another shape now."]);
    // Changing its words doesn't say it was looked at.
    await b.call("niulang.walkthrough.set", { item: "boxed", edit: { step: 2, text: "Lid on." } });
    expect((await steps()).issues[1]).toHaveLength(1);
    const a = await connect(bot);
    await expect(a.call("niulang.walkthrough.set", { item: "boxed", recheck: 2 })).rejects.toThrow(/only a person says a step is still right/);
    a.close();
    expect((await b.call("niulang.walkthrough.set", { item: "boxed", recheck: 2 })).walkthrough!.issues).toEqual([[], []]);
    const lid = (await b.call("niulang.assembly.get", { item: "boxed" })).instances.find((i) => i.alias === "Lid")!.id;
    await b.call("niulang.assembly.remove", { assembly: "boxed", instance: lid } as never);
    const gone = await steps();
    expect(gone.issues[1]!.map((i) => i.text)).toEqual(["Lid isn't in the assembly any more."]);
    // Its other words can still be changed.
    await b.call("niulang.walkthrough.set", { item: "boxed", edit: { step: 2, title: "Lid (gone)", parts: [lid] } });
    const all = await b.call("niulang.walkthrough.set", { item: "boxed", recheck: true });
    expect(all.walkthrough!.walkthrough.steps[1]).toMatchObject({ parts: [], state: "together" });
    expect(all.walkthrough!.issues).toEqual([[], []]);
  }, 240_000);

  it("a damaged line is said to be damaged, not newer; a person can remove it", async () => {
    writeFileSync(file(), `${readFileSync(file(), "utf8").trimEnd()}\n${JSON.stringify({ kind: "assembly-walkthrough", id: "walk-bad", title: "Bad", schemaVersion: 1, steps: [{ parts: "x" }], prov: { by: "Ben", at: "2026-12-25T00:00:00Z" } })}\n`);
    const r = await b.call("niulang.walkthrough.get", { item: "boxed" });
    expect(r.broken).toEqual([{ id: "walk-bad", title: "Bad" }]);
    expect(r.newer).toBeUndefined();
    const a = await connect(bot);
    await expect(a.call("niulang.walkthrough.set", { item: "boxed", walkthrough: "walk-bad", remove: true })).rejects.toThrow(/can't be read/);
    a.close();
    await b.call("niulang.walkthrough.set", { item: "boxed", walkthrough: "walk-bad", remove: true });
    expect((await b.call("niulang.walkthrough.get", { item: "boxed" })).broken).toBeUndefined();
  }, 60_000);

  it("one a newer Qixi made is named and left as it is", async () => {
    const lines = readFileSync(file(), "utf8").trimEnd();
    const newer = JSON.stringify({ kind: "assembly-walkthrough", id: "walk-later", title: "From later", schemaVersion: 2, steps: [{ hologram: true }], prov: { by: "Ben", at: "2027-01-01T00:00:00Z" } });
    writeFileSync(file(), `${lines}\n${newer}\n`);
    const r = await b.call("niulang.walkthrough.get", { item: "boxed" });
    expect(r.newer).toEqual([{ id: "walk-later", title: "From later" }]);
    await expect(b.call("niulang.walkthrough.set", { item: "boxed", walkthrough: "walk-later", title: "x" })).rejects.toThrow(/made by a newer Qixi/);
    await b.call("niulang.walkthrough.set", { item: "boxed", walkthrough: "walk-boxed-1", remove: true });
    expect(readFileSync(file(), "utf8")).toContain("hologram");
  }, 60_000);
});
