/**
 * One statement, one knowledge node (Qixi Q0013, batch 28 e1). Ben's test on 2026-12-07: "this cube pyramid is supposed
 * to have top smallest cube red, then next cube green, then blue, and bottom largest is white. please document" made
 * four intent nodes, each repeating his sentence, a title, `at` twice and `prov.model`. Now: one node with four parts,
 * no stored copies, the header line on the new file; niulang_why on one cube answers its colour (date in local time);
 * a later change to one cube is a node that amends the old one (the person's words only); and `kb check` says
 * "merge?" for the old split shape (nothing merged on its own).
 */
import { knowledgeTextAt } from "@zhinu/kb-host";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type NiulangSessionMethods, rectangleSketch } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, localDay, type Methods, type SessionClient } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadNiulang } from "./kb.ts";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { NIULANG_INTENT_RULE, TOOLS_AS_WRITTEN } from "./tools.ts";

type Client = SessionClient<Methods & NiulangSessionMethods>;
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "claude-opus-5-5", model: "claude-opus-5-5", provider: "anthropic", onBehalfOf: "Ben" };
const join_ = (url: string, a: Actor): Promise<Client> => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never, 30_000, { app: "niulang" });
const plane = (z: number) => ({ origin: [0, 0, z] as [number, number, number], normal: [0, 0, 1] as [number, number, number], xDir: [1, 0, 0] as [number, number, number] });
const square = (side: number, z: number) => {
  const { id: _i, kind: _k, schemaVersion: _v, ...s } = rectangleSketch({ id: "s", width: side, height: side, at: [-side / 2, -side / 2], plane: plane(z) });
  return s;
};
const SAID = "this cube pyramid is supposed to have top smallest cube red, then next cube green, then blue, and bottom largest is white";
const FILE = "projects/cube-pyramid/cube-pyramid/knowledge/knowledge.jsonl";

describe("one statement, one knowledge node (Qixi Q0013)", () => {
  let dir: string;
  let http: Server;
  let url = "";
  let cubes: Record<string, string> = {};
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-onenode-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-onenode-"));
    for (const [p, t] of Object.entries(newKbFiles("One node test"))) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), t);
    }
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
    // The pyramid: 40 mm at the bottom, then 30, 20, 10 on top, each its own pad.
    const b = await join_(url, ben);
    let z = 0;
    let a;
    for (const side of [40, 30, 20, 10]) {
      a = await b.call("niulang.feature.add", { item: "cube-pyramid", itemTitle: "Cube pyramid", feature: { feature: "pad", title: `Cube ${side} mm`, sketch: square(side, z), length: side } });
      z += side;
    }
    cubes = Object.fromEntries(a!.features.map((f) => [f.feature.title, f.feature.id]));
    b.close();
  }, 120_000);
  afterAll(() => {
    serverEngine().close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
    rmSync(process.env.ZHINU_CONFIG_DIR!, { recursive: true, force: true });
  });

  it("says the rule in the tool texts", () => {
    expect(NIULANG_INTENT_RULE).toContain("One statement, one node");
    const note = TOOLS_AS_WRITTEN.find((t) => t.name === "niulang_note")!;
    expect(note.description).toContain("One statement is one note");
    expect(Object.keys(note.input)).toEqual(expect.arrayContaining(["parts", "amends"]));
  });

  it("writes the cube pyramid sentence as one node with four parts, no stored copies, the header line first", async () => {
    const g = await join_(url, agent);
    const r = await g.call("niulang.intent.add", {
      about: [], kind: "intent", text: "top to bottom: red, green, blue, white", words: SAID,
      parts: [{ about: "Cube 10 mm", value: "red" }, { about: "Cube 20 mm", value: "green" }, { about: "Cube 30 mm", value: "blue" }, { about: "Cube 40 mm", value: "white" }],
    });
    expect(r.text).toMatch(/^Noted in the knowledge base \(intent, unverified\): Cube 10 mm, Cube 20 mm, Cube 30 mm, Cube 40 mm: top to bottom: red, green, blue, white \(Cube 10 mm: red; Cube 20 mm: green; Cube 30 mm: blue; Cube 40 mm: white\) \[intent-cube-pyramid-1\]\.$/);

    const lines = knowledgeTextAt(join(dir, FILE)).trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines[0]).toEqual({ kind: "knowledge", schemaVersion: 1 });
    expect(lines).toHaveLength(2); // the header and one node
    const node = lines[1]!;
    expect(node.parts).toEqual([
      { subject: `feature:${cubes["Cube 10 mm"]}`, value: "red" },
      { subject: `feature:${cubes["Cube 20 mm"]}`, value: "green" },
      { subject: `feature:${cubes["Cube 30 mm"]}`, value: "blue" },
      { subject: `feature:${cubes["Cube 40 mm"]}`, value: "white" },
    ]);
    expect((node.about as unknown[]).length).toBe(4);
    expect(node.words).toBe(SAID);
    // No stored copies: no title, `at` only in prov, no schemaVersion on the line, prov.model only when it differs from by.
    for (const k of ["title", "at", "schemaVersion"]) expect(node).not.toHaveProperty(k);
    expect(node.prov).toMatchObject({ by: "claude-opus-5-5", for: "Ben", origin: "ai" });
    expect(node.prov).not.toHaveProperty("model");
    expect(typeof (node.prov as { at?: unknown }).at).toBe("string");
    expect(JSON.stringify(lines).split(SAID).length - 1).toBe(1); // Ben's sentence once

    // Read back: the title from the aliases, `at` from prov.
    const fact = [...loadNiulang(dir).facts.values()];
    expect(fact).toHaveLength(1);
    expect(r.fact.title).toBe("Cube 10 mm, Cube 20 mm, Cube 30 mm, Cube 40 mm: top to bottom: red, green, blue…"); // 80 characters, as titles were
    expect(r.fact.at).toBe((node.prov as { at: string }).at);
    g.close();
  }, 60_000);

  it("answers niulang_why on one cube with its part, in local time", async () => {
    const g = await join_(url, agent);
    const a = await g.call("niulang.intent.about", { about: "Cube 20 mm" });
    expect(a.facts).toHaveLength(1);
    expect(a.facts[0]!.part).toBe("green");
    const day = localDay(a.facts[0]!.at);
    expect(a.text).toContain(`- Why: green (of: top to bottom: red, green, blue, white) ("${SAID}") (Ben, ${day}, unverified) [intent-cube-pyramid-1]`);
    // The engine finds it from any one subject too (kb_about), titled from the aliases.
    const kb = await g.call("kb.about", { ref: `feature:${cubes["Cube 30 mm"]}` });
    const hit = kb.groups.flatMap((x) => x.items).find((i) => i.id === "intent-cube-pyramid-1");
    expect(hit?.title).toBe("Cube 10 mm, Cube 20 mm, Cube 30 mm, Cube 40 mm: top to bottom: red, green, blue…"); // 80 characters, as titles were
    g.close();
  }, 60_000);

  it("changes one part later with a node that amends the old one, on the person's words only", async () => {
    const g = await join_(url, agent);
    await expect(g.call("niulang.intent.add", { about: [], kind: "decision", text: "yellow looks better", parts: [{ about: "Cube 20 mm", value: "yellow" }], amends: "intent-cube-pyramid-1" })).rejects.toThrow(/only a person changes what was said/);
    await expect(g.call("niulang.intent.add", { about: ["Cube 20 mm"], kind: "intent", text: "the 20 mm cube is yellow", words: "make the 20 mm one yellow", amends: "intent-cube-pyramid-1" })).rejects.toThrow(/name the changed part/);
    const r = await g.call("niulang.intent.add", { about: [], kind: "intent", text: "the 20 mm cube is yellow now", words: "make the 20 mm one yellow", parts: [{ about: "Cube 20 mm", value: "yellow" }], amends: "intent-cube-pyramid-1" });
    expect(r.text).toContain("amending intent-cube-pyramid-1");
    expect(r.fact.amends).toBe("intent-cube-pyramid-1");

    // On the 20 mm cube: the old one shows as amended, the new one says yellow. On the 10 mm cube: nothing amended.
    const a20 = await g.call("niulang.intent.about", { about: "Cube 20 mm" });
    expect(a20.facts.map((f) => [f.id, f.part, f.amendedBy])).toEqual([["intent-cube-pyramid-1", "green", [r.fact.id]], [r.fact.id, "yellow", undefined]]);
    expect(a20.text).toContain(`amended by ${r.fact.id}`);
    const a10 = await g.call("niulang.intent.about", { about: "Cube 10 mm" });
    expect(a10.facts.map((f) => [f.id, f.part, f.amendedBy])).toEqual([["intent-cube-pyramid-1", "red", undefined]]);

    // The old node stays as it was; the new one links to it.
    const lines = knowledgeTextAt(join(dir, FILE)).trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines.find((l) => l.id === "intent-cube-pyramid-1")!.parts).toHaveLength(4);
    expect(lines.find((l) => l.id === r.fact.id)!.links).toEqual([{ rel: "amends", to: "intent-cube-pyramid-1" }]);
    g.close();
  }, 60_000);

  it("kb check says merge? for one sentence split into several nodes, and merges nothing", async () => {
    const g = await join_(url, agent);
    // The old shape: one node per cube, each with Ben's whole sentence, written within a minute.
    await g.call("niulang.intent.add", { about: ["Cube 30 mm"], kind: "intent", text: "Third cube is blue", words: "blue, then white below" });
    await g.call("niulang.intent.add", { about: ["Cube 40 mm"], kind: "intent", text: "Bottom cube is white", words: "blue, then white below" });
    const before = knowledgeTextAt(join(dir, FILE));
    const check = await g.call("kb.check", { all: true }); // a note (info), like an unknown kind
    expect(check.text).toMatch(/merge\? 2 nodes say the same words by claude-opus-5-5 within a minute \(intent-cube-pyramid-\d+, intent-cube-pyramid-\d+\)/);
    expect(check.text).not.toMatch(/merge\?[^\n]*intent-cube-pyramid-1\b/); // the one-node statement isn't flagged
    expect(knowledgeTextAt(join(dir, FILE))).toBe(before);
    g.close();
  }, 60_000);
});
