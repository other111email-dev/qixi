/**
 * Design intent recorded unasked, and feature reasons kept as history (batch 16 item 9 = batch 15 item 11;
 * Niulang D0098, D0099). The floss pick replayed through the session with a scripted stand-in for a model (an
 * OpenAI-compatible server, no network): "holes here here here to save material" becomes an intent fact on the
 * three hole features quoting Ben, "on a midline" another, the first reason is still first after the edits,
 * and "what are those three holes for?" is answered from the knowledge base by niulang_why. Also: type names
 * ("Pocket 2") are stable through renames and never reused, keep / drop treat reasons as part of the change,
 * and a v2 features.json reads as v3.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FEATURE_SCHEMA_VERSION, type NiulangSessionMethods, rectangleSketch } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, type ChatEvent, connectSession, type Methods, type SessionClient } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadNiulang } from "./kb.ts";
import { NIULANG_ADDON_ID, NIULANG_PROMPT, niulangAddon } from "./session-addon.ts";
import { NIULANG_INTENT_RULE } from "./tools.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

type Client = SessionClient<Methods & NiulangSessionMethods>;
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "claude-opus-5-5", provider: "anthropic", onBehalfOf: "Ben" };
const join_ = (url: string, a: Actor): Promise<Client> => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never, 30_000, { app: "niulang" });
const top = (z: number) => ({ origin: [0, 0, z] as [number, number, number], normal: [0, 0, 1] as [number, number, number], xDir: [1, 0, 0] as [number, number, number] });
const plate = () => { const { id: _i, kind: _k, schemaVersion: _v, ...s } = rectangleSketch({ id: "s", width: 60, height: 12, at: [0, 0], plane: top(0) }); return s; };
const hole = (x: number, y: number) => ({ plane: top(2), elements: [{ id: "c", type: "circle" as const, center: [x, y] as [number, number], radius: 1.5 }] });
const call = (id: string, name: string, args: object) => ({ id, type: "function", function: { name, arguments: JSON.stringify(args) } });

const requests: { messages: { role: string; content: unknown }[]; tools: { function: { name: string; description: string } }[] }[] = [];
let script: object[] = [];

function ask(c: Client, text: string): Promise<ChatEvent[]> {
  return new Promise((resolve, reject) => {
    const events: ChatEvent[] = [];
    const off = c.on("chat", (e) => {
      events.push(e);
      if (e.type === "done") {
        off();
        resolve(events);
      }
    });
    c.call("chat.send", { text }).catch(reject);
  });
}
const results = (events: ChatEvent[]) => events.filter((e): e is Extract<ChatEvent, { type: "tool_result" }> => e.type === "tool_result");

describe("design intent in the knowledge base, reasons as history (Niulang D0098, D0099)", () => {
  let dir: string;
  let model: Server;
  let http: Server;
  let url = "";
  let modelUrl = "";
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-intent-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-intent-"));
    for (const [p, t] of Object.entries(newKbFiles("Intent test"))) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), t);
    }
    model = createServer((req, res) => {
      if (req.url === "/v1/models") return res.end(JSON.stringify({ data: [{ id: "fake-7b" }] }));
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        requests.push(JSON.parse(body));
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ choices: [{ message: script.shift() ?? { content: "(script ran out)" } }] }));
      });
    });
    await new Promise<void>((r) => model.listen(0, "127.0.0.1", r));
    modelUrl = `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`;
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  }, 60_000);
  afterAll(() => {
    serverEngine().close();
    model?.close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
  });

  it("replays the floss pick: intent noted unasked on the three holes, reasons kept, 'what are they for?' answered from the knowledge base", async () => {
    // The pick as the agent made it: a plate, three holes, each with its reason; Ben keeps them.
    const g = await join_(url, agent);
    await g.call("niulang.feature.add", { item: "floss-pick", itemTitle: "Floss pick", feature: { feature: "pad", title: "Handle", sketch: plate(), length: 2 }, reason: "the handle, 60 × 12 mm" });
    let a;
    for (const x of [15, 30, 45]) a = await g.call("niulang.feature.add", { item: "floss-pick", feature: { feature: "pocket", sketch: hole(x, 5), type: "through-all" }, reason: "holes where Ben pointed" });
    const holes = a!.features.filter((f) => f.feature.feature === "pocket").map((f) => f.feature.id);
    expect(a!.features.map((f) => f.feature.typeName)).toEqual(["Pad 1", "Pocket 1", "Pocket 2", "Pocket 3"]);
    const b = await join_(url, ben);
    await b.call("niulang.feature.decide", { body: a!.tree.body, keep: true });

    const c = await join_(url, ben);
    await c.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: modelUrl, model: "fake-7b" } });

    // 1. Ben says why: the model notes it without asking, quoting him.
    script = [
      { content: null, tool_calls: [call("n0", "find_tools", { names: ["niulang_note", "niulang_why", "niulang_feature_edit", "niulang_feature_add"] })] },
      { content: null, tool_calls: [call("n1", "niulang_note", { about: holes, kind: "intent", text: "lightening holes, to save material", words: "holes here here here to save material" })] },
      { content: "Noted in the knowledge base: lightening holes, to save material." },
    ];
    let ev = await ask(c, "holes here here here to save material");
    expect(ev.find((e) => e.type === "error")).toBeUndefined();
    expect(String(requests[0]!.messages[0]!.content)).toContain(NIULANG_PROMPT);
    expect(NIULANG_PROMPT).toContain(NIULANG_INTENT_RULE);
    expect(requests[0]!.tools.find((t) => t.function.name === "find_tools")!.function.description).toMatch(/niulang_note.*niulang_why/);
    expect(results(ev)[1]).toMatchObject({ isError: false, text: expect.stringContaining("Noted in the knowledge base (intent, unverified): Pocket 1, Pocket 2, Pocket 3: lightening holes, to save material") });

    // 2. "Line them up on a midline": the model moves them (its edits carry the reason) and notes the intent too.
    script = [
      ...holes.map((h, i) => ({ content: null, tool_calls: [call(`e${i}`, "niulang_feature_edit", { feature: h, set: { sketch: hole(15 * (i + 1), 6) }, reason: "on the midline (y = 6 mm)" })] })),
      { content: null, tool_calls: [call("n2", "niulang_note", { about: holes, kind: "intent", text: "lined up on the handle's midline", words: "line them up on a midline" })] },
      { content: "Moved to y = 6 mm, the midline. Noted in the knowledge base: lined up on the handle's midline." },
    ];
    ev = await ask(c, "line them up on a midline");
    expect(results(ev).every((r) => !r.isError)).toBe(true);
    await b.call("niulang.feature.decide", { body: a!.tree.body, keep: true });

    // The facts: on all three, the person's words, origin human, said by Ben, written by the agent, unverified.
    const d = loadNiulang(dir);
    const facts = [...d.facts.values()].map((f) => f.value);
    expect(facts.map((f) => [f.kind, f.words, f.origin, f.saidBy])).toEqual([
      ["intent", "holes here here here to save material", "human", "Ben"],
      ["intent", "line them up on a midline", "human", "Ben"],
    ]);
    for (const f of facts) expect(f.about.map((x) => x.subject)).toEqual(holes.map((h) => `feature:${h}`));
    expect(facts[0]!.provenance).toMatchObject({ origin: "ai", verification: { level: "unverified" } });
    expect([...d.facts.values()][0]!.file).toBe("projects/floss-pick/floss-pick/knowledge/roles.jsonl"); // Qixi Q0012; an intent in roles.jsonl (Q0042)

    // The reasons: the first (why it exists) stays first; the edit's is added, kept (no longer proposed).
    const h1 = d.features.get(holes[0]!)!.value;
    expect(h1.reasons.map((r) => [r.text, r.action, r.proposed])).toEqual([["holes where Ben pointed", "add", undefined], ["on the midline (y = 6 mm)", "edit", undefined]]);

    // 3. "What are those three holes for?" comes from the knowledge base.
    script = [
      { content: null, tool_calls: [call("w1", "niulang_why", { about: "Pocket 2" })] },
      { content: "They're lightening holes, to save material (your words, unverified), lined up on the midline." },
    ];
    ev = await ask(c, "can you tell me what those three holes are for? is it in knowledge base?");
    const why = results(ev)[0]!;
    expect(why.isError).toBe(false);
    expect(why.text).toContain("Why: lightening holes, to save material (\"holes here here here to save material\") (Ben, ");
    expect(why.text).toContain("unverified) [intent-floss-pick-1]");
    expect(why.text).toContain("Reasons given with its changes (oldest first): holes where Ben pointed");

    // Zhinü's kb_about finds the same facts by the feature's subject (the knowledge base engine, no Niulang code).
    const about = await c.call("kb.about", { ref: `feature:${holes[0]}` });
    expect(about.groups.flatMap((x) => x.items.map((i) => i.id))).toEqual(expect.arrayContaining(["intent-floss-pick-1", "intent-floss-pick-2"]));
    c.close();
    g.close();
    b.close();
  }, 120_000);

  it("refuses an intent without the person's words; the agent's own choice is a proposed decision", async () => {
    const g = await join_(url, agent);
    await expect(g.call("niulang.intent.add", { about: ["Pocket 1"], kind: "intent", text: "probably for weight" })).rejects.toThrow(/quote their words/);
    const r = await g.call("niulang.intent.add", { about: ["Pocket 1"], kind: "decision", text: "round holes, Ø3, not oval: easier to print" });
    expect(r.fact).toMatchObject({ origin: "ai", status: "proposed", level: "unverified" });
    expect(r.fact.saidBy).toBeUndefined();
    expect(r.fact.line).toMatch(/^Decision \(proposed by the agent\): round holes/);
    await expect(g.call("niulang.intent.add", { about: ["nothing-like-this"], kind: "decision", text: "x" })).rejects.toThrow(/nothing called/);
    g.close();
  }, 60_000);

  it("keeps type names through renames, never reuses a number, and drops a dropped change's reason", async () => {
    const b = await join_(url, ben);
    const g = await join_(url, agent);
    const first = (await b.call("niulang.body.get", { item: "floss-pick" })).features.find((f) => f.feature.typeName === "Pocket 1")!.feature.id;
    let t = await b.call("niulang.feature.rename", { feature: first, title: "Lightening hole A" });
    expect(t.features.find((f) => f.feature.id === first)!.feature).toMatchObject({ title: "Lightening hole A", typeName: "Pocket 1" });
    expect(t.text).toContain("Lightening hole A · Pocket 1 (");
    await expect(b.call("niulang.feature.edit", { feature: first, set: { typeName: "Pocket 9" } })).rejects.toThrow(/can't change typeName/);

    // Delete Pocket 3 and add another: it is Pocket 4, not 3 again.
    const third = t.features.find((f) => f.feature.typeName === "Pocket 3")!.feature.id;
    await b.call("niulang.feature.delete", { feature: third, reason: "two are enough" });
    t = await b.call("niulang.feature.add", { item: "floss-pick", feature: { feature: "pocket", sketch: hole(50, 6), type: "through-all" }, reason: "a new one" });
    expect(t.features.at(-1)!.feature.typeName).toBe("Pocket 4");
    expect(loadNiulang(dir).features.get(third)!.value.reasons.at(-1)).toMatchObject({ text: "two are enough", action: "delete", by: "Ben" });

    // The agent proposes an edit with a reason; Ben drops it: the reason goes with it.
    const before = loadNiulang(dir).features.get(first)!.value.reasons;
    await g.call("niulang.feature.edit", { feature: first, set: { sketch: hole(15, 4) }, reason: "off the midline after all" });
    expect(loadNiulang(dir).features.get(first)!.value.reasons.at(-1)).toMatchObject({ text: "off the midline after all", proposed: true });
    await b.call("niulang.feature.decide", { feature: first, keep: false });
    expect(loadNiulang(dir).features.get(first)!.value.reasons).toEqual(before);
    g.close();
    b.close();
  }, 120_000);

  it("reads a v2 features.json as v3: the proposal's reason first, type names given in build order", () => {
    const v2 = mkdtempSync(join(tmpdir(), "niulang-v2-"));
    try {
      for (const [p, t] of Object.entries(newKbFiles("v2"))) {
        mkdirSync(join(v2, p, ".."), { recursive: true });
        writeFileSync(join(v2, p), t);
      }
      mkdirSync(join(v2, "products/old/views/3d"), { recursive: true });
      writeFileSync(join(v2, "products/old/cell.json"), JSON.stringify({ id: "old", kind: "cell", schemaVersion: 2, is: { cell: "old" }, title: "Old", cellKind: "mechanical", children: [] }));
      const f = (id: string, feature: string, extra = {}) => ({ id, kind: "feature", schemaVersion: 2, feature, title: id, body: "old-body", sketch: "s", length: 2, ...extra });
      writeFileSync(join(v2, "products/old/views/3d/features.json"), JSON.stringify({
        "tree-old-body": { id: "tree-old-body", kind: "body-tree", schemaVersion: 2, body: "old-body", features: ["base", "cut-b", "cut-a"] },
        base: f("base", "pad"),
        "cut-a": f("cut-a", "pocket", { proposal: { action: "add", by: "claude-opus-5-5", at: "2026-11-27T09:00:00Z", reason: "to save material" } }),
        "cut-b": f("cut-b", "pocket"),
      }));
      const d = loadNiulang(v2);
      expect(d.problems).toEqual([]);
      expect(["base", "cut-b", "cut-a"].map((id) => d.features.get(id)!.value.typeName)).toEqual(["Pad 1", "Pocket 1", "Pocket 2"]);
      expect(d.features.get("cut-a")!.value).toMatchObject({ schemaVersion: FEATURE_SCHEMA_VERSION, reasons: [{ text: "to save material", by: "claude-opus-5-5", action: "add", proposed: true }] });
      expect(d.trees.get("old-body")!.value.schemaVersion).toBe(FEATURE_SCHEMA_VERSION);
      expect(JSON.parse(readFileSync(join(v2, "products/old/views/3d/features.json"), "utf8")).base.schemaVersion).toBe(2); // reads never write
    } finally {
      rmSync(v2, { recursive: true, force: true });
    }
  });
});
