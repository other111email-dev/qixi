/**
 * Agent changes in Niulang (Zhinü D0380): by default an agent's feature and mate are kept when made (Apply at
 * once), still the agent's; its person's "Manual" (Zhinü's prefs, through the session) makes them
 * proposals again (D0033, D0039). Also batch 17 item 17: a new project name makes that project.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type NiulangSessionMethods, rectangleSketch } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { runTool, type ToolContext } from "@zhinu/agent";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles, readProjectReadme } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildFixture, ECC83_PCB } from "./fixture.ts";
import { makeHandlers } from "./handlers.ts";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { readNodeMap as readNodes, writeNodeMap } from "./view-store.ts";
// A view file's nodes, loosely typed for the assertions (as JSON.parse gave them before e18).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const readNodeMap = (root: string, rel: string) => readNodes(root, rel) as Record<string, any>;
delete process.env.ZHINU_AGENT_EDITS; // the real default

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" };
const join_ = (url: string, a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);
const { id: _id, ...bar } = rectangleSketch({ id: "x", width: 60, height: 10, holes: [{ center: [30, 5], diameter: 4 }] });

describe("agent changes through the session", () => {
  let dir: string, url: string, http: Server;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-auto-"));
    for (const [p, t] of Object.entries(newKbFiles("Auto test"))) {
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

  it("an agent's pad is kept at once by default, in the new project it named; Manual makes the next one a proposal", { timeout: 120_000 }, async () => {
    const b = await join_(url, ben);
    const g = await join_(url, agent);
    expect((await b.call("prefs.get", {})).agentEdits).toBe("direct");
    const a = await g.call("niulang.pad", { item: "scissor-blade-a", itemTitle: "Blade A", project: "scissor-test", sketch: bar, length: 3, reason: "a flat bar with a hole in the middle", by: "ignored" });
    expect(a.feature.proposal).toBeUndefined();
    expect(a.feature.provenance).toMatchObject({ by: "claude-opus-5-5" });
    expect(a.step).toBe("projects/scissor-test/scissor-blade-a.cell/views/3d/derived/scissor-blade-a-body.step");
    expect(readProjectReadme(readFileSync(join(dir, "projects/scissor-test/README.md"), "utf8"))?.meta).toMatchObject({ title: "scissor-test" });
    // The reason is kept, not marked proposed (kept ≠ verified: it's still the agent's).
    expect(a.feature.reasons).toMatchObject([{ text: "a flat bar with a hole in the middle", by: "claude-opus-5-5" }]);
    expect(a.feature.reasons[0]).not.toHaveProperty("proposed");

    await b.call("prefs.set", { prefs: { agentEdits: "propose" } });
    const p = await g.call("niulang.pad", { item: "scissor-blade-b", itemTitle: "Blade B", project: "scissor-test", sketch: bar, length: 3 });
    expect(p.feature.proposal).toMatchObject({ action: "add", by: "claude-opus-5-5" });
    expect(existsSync(join(dir, "projects/scissor-test/scissor-blade-b.cell/README.md"))).toBe(true);
    await b.call("prefs.set", { prefs: { agentEdits: "direct" } });
    b.close();
    g.close();
  });

  it("make_box (Qixi Q0210): the same record of who, for whom and why as niulang_pad called by itself; a name that is taken gives the next one and says so", { timeout: 120_000 }, async () => {
    const g = await join_(url, agent), ctx: ToolContext = { call: ((m: never, p: never) => g.call(m, p)) as ToolContext["call"], project: async () => undefined };
    const text = async (name: string, args: object) => {
      const r = await runTool(name, args, ctx);
      expect(r.isError, r.text).toBeFalsy();
      return r.text;
    };
    const made = (item: string) => Object.values(readNodeMap(dir, `projects/boxes/${item}.cell/views/3d/3d.jsonl`)).find((x) => x.feature === "pad")!;
    const said = await text("make_box", { name: "Small box", width: 60, depth: 40, height: 20, project: "boxes", why: "to hold screws" });
    expect(said).toMatch(/volume 48000\.000 mm³/);
    expect(said).toMatch(/NOT checked: whether it fits, holds or can be made as wanted/);
    expect(said).not.toMatch(/Note:|already/); // today's argument names, nothing to say about them
    expect(await text("make_box", { name: "Small box", width: 10, depth: 10, height: 10, project: "boxes" })).toMatch(/There was a "Small box" already, untouched; this one is called "Small box 2"/);
    expect(made("small-box-2")).toBeDefined();
    // It joins the person's Workspace list, also when a program outside the page made it.
    const person = await join_(url, { kind: "human", id: "Ben" } as Actor);
    expect((await person.call("prefs.get", {})).workspace?.cells).toEqual(expect.arrayContaining(["small-box", "small-box-2"]));
    person.close();
    // It has no schematic: opening it shows its 3D view (Ben, 2026-12-31); one that isn't there is still refused.
    expect(await text("open_cell", { id: "small-box-2" })).toMatch(/small-box-2 has no schematic\. (Its 3D view is opened|Nobody has a Qixi window)/);
    expect((await runTool("open_cell", { id: "not-there" }, ctx)).text).toMatch(/No design not-there/);
    expect(said).not.toMatch(/waits as a proposal/);
    // Any cell can have a 3D, one with a schematic too (Q0006): in it, beside what is there; one that isn't there makes nothing.
    await g.call("cell.create", { name: "Lamp board", project: "boxes" });
    expect(await text("make_box", { name: "Cube", width: 20, depth: 20, height: 20, holes: [{ x: 0, y: 0, diameter: 5 }], cell: "lamp-board" })).toMatch(/volume 7607\.301 mm³/);
    expect(await text("make_box", { name: "Second", width: 10, depth: 10, height: 10, cell: "lamp-board" })).toMatch(/volume 1000\.000 mm³/);
    expect(await text("niulang_cells", {}).catch(() => (g.call("addons.tool.run", { name: "niulang_cells", args: {} }) as Promise<{ text: string }>).then((r) => r.text))).toMatch(/lamp-board: Lamp board \(.*has .*3d/);
    expect((await runTool("make_box", { name: "Nowhere", width: 1, depth: 1, height: 1, cell: "not-there" }, ctx)).text).toMatch(/no cell "not-there": nothing was made/);
    expect(await text("make_box", { name: "By its folder", width: 5, depth: 5, height: 5, cell: "projects/boxes/lamp-board.cell" })).toMatch(/volume 125\.000 mm³/);
    // A folder that is no cell stands before it in the project: no block goes into its neighbour.
    mkdirSync(join(dir, "projects/boxes/datasheets"), { recursive: true });
    writeFileSync(join(dir, "projects/boxes/datasheets/a.txt"), "x");
    // A project's name is no cell, nor is a folder of another's.
    for (const cell of ["boxes", "projects", "projects/nowhere/lamp-board.cell", "projects/boxes/datasheets"]) expect((await runTool("make_box", { name: "Nowhere", width: 1, depth: 1, height: 1, cell }, ctx)).text).toMatch(/nothing was made/);
    const b = await join_(url, ben);
    await b.call("prefs.set", { prefs: { agentEdits: "propose" } });
    expect(await text("make_box", { name: "Looked through", width: 10, depth: 10, height: 10, project: "boxes" })).toMatch(/waits as a proposal/);
    expect(made("looked-through").proposal).toMatchObject({ action: "add" });
    await b.call("prefs.set", { prefs: { agentEdits: "direct" } });
    b.close();
    const pad = await g.call("addons.tool.run", { name: "niulang_pad", args: { cell: "by-pad", project: "boxes", rectangle: { width: 60, height: 40 }, length: 20, reason: "to hold screws" } });
    expect(pad.isError, pad.text).toBe(false);
    const [box, own] = [made("small-box"), made("by-pad")];
    expect(box.provenance).toEqual({ ...own.provenance, date: box.provenance.date });
    expect(box.provenance).toMatchObject({ by: "claude-opus-5-5" });
    expect(box.reasons).toMatchObject([{ text: "to hold screws", by: "claude-opus-5-5" }]);
    g.close();
  });

  it("through the zhinu bridge as .mcp.json starts it, the feature is the model's, never \"unknown\" (batch 17 item 17)", { timeout: 120_000 }, async () => {
    const mcp = new Client({ name: "claude-code", version: "2.1.330" });
    const env = { ...process.env, ZHINU_URL: url, ZHINU_AGENT_MODEL: "claude-opus-5-5", ZHINU_HUMAN: "Ben" } as Record<string, string>;
    await mcp.connect(new StdioClientTransport({ command: process.execPath, args: ["--no-warnings", join(import.meta.dirname, "../../mcp/src/main.ts")], env }));
    try {
      await expect.poll(async () => (await mcp.listTools()).tools.map((t) => t.name), { timeout: 20_000 }).toContain("niulang_pad");
      const r = (await mcp.callTool({ name: "niulang_pad", arguments: { item: "dowel", project: "scissor-test", rectangle: { width: 6, height: 6 }, length: 12 } })) as { content: { text: string }[]; isError?: boolean };
      expect(r.isError, r.content[0]?.text).toBeFalsy();
      const feats = readNodeMap(dir, "projects/scissor-test/dowel.cell/views/3d/3d.jsonl") as Record<string, { provenance?: { by: string }; proposal?: unknown }>;
      const f = Object.values(feats).find((x) => x.provenance)!;
      expect(f.provenance!.by).toBe("claude-opus-5-5");
      expect(f.proposal).toBeUndefined();
    } finally {
      await mcp.close();
    }
  });
});

describe.skipIf(!existsSync(ECC83_PCB))("an agent's mate in both modes", () => {
  let dir: string, kb: string;
  const ASM = "ecc83-in-enclosure";
  beforeAll(async () => {
    process.env.NIULANG_FEATURES = "zhinu-link";
    dir = mkdtempSync(join(tmpdir(), "niulang-auto-mates-"));
    kb = join(dir, "kb");
    await buildFixture(kb, { kicadCli: false });
  }, 60_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("Auto keeps it and it places the parts; Manual proposes it", async () => {
    const h = makeHandlers(kb);
    for (const m of (await h["mates.get"]({ assembly: ASM })).mates) await h["mate.remove"]({ assembly: ASM, mate: m.id, by: "Ben" });
    const sug = await h["mate.suggest"]({ assembly: ASM });
    expect(sug.suggestions.length).toBeGreaterThan(1);
    const direct = makeHandlers(kb, { writerKind: "agent", onBehalfOf: "Ben" });
    const k = await direct["mate.add"]({ assembly: ASM, mate: { ...sug.suggestions[0]!.mate, reason: sug.suggestions[0]!.reason }, by: "claude-opus-5-5" });
    expect(k.mate.state).toBe("kept");
    expect(k.text).not.toMatch(/waiting for a person/);
    // Kept, so the agent may change its own mate too (in Manual only proposals are an agent's to change).
    await expect(direct["mate.edit"]({ assembly: ASM, mate: k.mate.id, title: "First pin", by: "claude-opus-5-5" })).resolves.toBeTruthy();

    const ask = makeHandlers(kb, { writerKind: "agent", onBehalfOf: "Ben", agentEdits: "propose" });
    const p = await ask["mate.add"]({ assembly: ASM, mate: { ...sug.suggestions[1]!.mate, reason: sug.suggestions[1]!.reason }, by: "claude-opus-5-5" });
    expect(p.mate.state).toBe("proposed");
    await expect(ask["mate.edit"]({ assembly: ASM, mate: k.mate.id, flip: true, by: "claude-opus-5-5" })).rejects.toThrow(/is kept \(Manual mode\)/);
    const mates = readNodeMap(kb, `projects/ecc83-pp/${ASM}.cell/views/assembly/assembly.jsonl`);
    expect(Object.values(mates).filter((m) => m.kind === "mate").map((m) => (m as { provenance: { by: string } }).provenance.by)).toEqual(["claude-opus-5-5", "claude-opus-5-5"]);
  });
});
