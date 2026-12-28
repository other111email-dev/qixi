/** A person's own Claude Code over HTTP (Q0081): with their key, at their level, never above Edit, until it ends. */
import { mkdtempSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { type AccessLevel, type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-mcp-kb-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-mcp-cfg-"));
process.env.ZHINU_FEATURES = "all";
const { serve, Gate, AccessStore } = await import("@zhinu/server");

let http: Server, base = "";
const store = new AccessStore();
const open: { close(): unknown }[] = [];
const withHeaders = (headers: Record<string, string>) =>
  class extends WebSocket {
    constructor(url: string) {
      super(url, { headers } as never);
    }
  } as never;
const why = (p: Promise<unknown>) => p.then(() => "", (e: Error) => e.message);

async function person(name: string, level: AccessLevel): Promise<SessionClient> {
  const { token } = store.redeem(store.invite({ person: name, level, by: "test" }).code, "")!;
  const c = await connectSession(`${base.replace("http", "ws")}/rpc`, { kind: "human", id: name } as Actor, withHeaders({ cookie: `qixi_device_${new URL(base).port}=${token}`, origin: base }), 5000);
  open.push(c);
  return c;
}
async function claude(key: string): Promise<Client> {
  const c = new Client({ name: "claude-code", version: "9.9" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${key}` } } }) as never);
  open.push(c);
  return c;
}
const said = async (c: Client, name: string, args: Record<string, unknown> = {}) => {
  const r = (await c.callTool({ name, arguments: args })) as { content: { text?: string }[]; isError?: boolean };
  return { text: r.content.map((x) => x.text ?? "").join("\n"), error: !!r.isError };
};
const post = (path: string, headers: Record<string, string>) => fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "1" } } }) });

let ben: SessionClient, mei: SessionClient, ann: SessionClient;
beforeAll(async () => {
  http = await serve(0, { fixtures: join(import.meta.dirname, "../../../fixtures/kicad") }, { gate: new Gate({ signIn: true, store }), mcp: () => import("./http.ts").then((m) => m.mcpHttp) });
  base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  ben = await person("Ben", "owner");
  mei = await person("Mei", "editor");
  ann = await person("Ann", "viewer");
});
afterAll(() => {
  for (const c of open) void c.close();
  http.close();
});

describe("a key for a program", () => {
  it("opens /mcp and nothing else, and not from a web page", async () => {
    const { key, program } = await mei.call("ai.program.add", { name: "Claude Code" });
    expect(program.name).toBe("Claude Code");
    expect(JSON.stringify(await mei.call("ai.programs", {}))).not.toContain(key);
    const mine = async () => (await mei.call("ai.programs", {})).programs.find((p) => p.id === program.id)!;
    expect((await mine()).lastSeen).toBeUndefined(); // making the key is no call
    expect((await post("/mcp", {})).status).toBe(401);
    expect((await post("/mcp", { authorization: "Bearer nothing-like-a-key" })).status).toBe(401);
    expect((await post("/mcp", { authorization: `Bearer ${key}`, origin: "https://elsewhere.example" })).status).toBe(401);
    expect((await fetch(`${base}/`, { headers: { authorization: `Bearer ${key}` } })).status).toBe(403);
    // As a browser's cookie it is nothing.
    expect((await fetch(`${base}/`, { headers: { cookie: `qixi_device_${new URL(base).port}=${key}` } })).status).toBe(401);
    expect((await post("/mcp", { authorization: `Bearer ${key}` })).status).toBe(200);
    const first = (await mine()).lastSeen!;
    expect(Date.now() - Date.parse(first)).toBeLessThan(10_000);
    await new Promise((r) => setTimeout(r, 5));
    await post("/mcp", { authorization: `Bearer ${key}` });
    expect((await mine()).lastSeen! > first).toBe(true); // each call, not once a day
    // That is for her: an owner's list of devices says the day, as for a browser.
    const row = (await ben.call("access.list", {})).devices.find((d) => d.id === program.id)!;
    expect(row.lastSeen).toBe(row.at);
    expect(row).not.toHaveProperty("called");
  });

  it("works at its person's level: Mei's edits, Ann's only looks", async () => {
    const m = await claude((await mei.call("ai.program.add", { name: "Claude Code" })).key);
    expect((await m.listTools()).tools.map((t) => t.name)).toContain("list_cells");
    expect((await said(m, "list_cells")).error).toBe(false);
    expect(await said(m, "create_cell", { name: "From Mei's Claude" })).toMatchObject({ error: false });
    const a = await claude((await ann.call("ai.program.add", { name: "Claude Code" })).key);
    expect((await said(a, "list_cells")).error).toBe(false);
    const no = await said(a, "create_cell", { name: "Not allowed" });
    expect(no.error, no.text).toBe(true);
    expect(no.text).toMatch(/look|view|edit/i);
  });

  it("is an editor's at most, an owner's own too, and no person", async () => {
    const { key } = await ben.call("ai.program.add", { name: "Claude Code" });
    const c = await claude(key);
    expect((await said(c, "server_status")).error).toBe(true);
    const join = (actor: Actor) => connectSession(`${base.replace("http", "ws")}/rpc`, actor, withHeaders({ authorization: `Bearer ${key}` }), 5000);
    expect(await why(join({ kind: "human", id: "Ben" } as Actor))).toMatch(/not as a person/);
    // The lab's tools are there, for scopes on people's own desks (Q0116); the server's own bench isn't its.
    expect((await c.listTools()).tools.map((t) => t.name)).toContain("lab_instruments");
    expect(await said(c, "lab_instruments")).toMatchObject({ error: false, text: expect.stringContaining("This Qixi's own instruments are its owner's") });
    const raw = await join({ kind: "agent", id: "claude-x", model: "m", provider: "p" } as Actor);
    open.push(raw);
    for (const [m, p] of [["access.list", {}], ["ai.state", {}], ["server.state", {}], ["ai.program.add", { name: "more" }], ["ai.own.set", { kind: "anthropic", key: "x" }], ["chat.agent", { mode: "auto" }], ["chat.permission", { id: "x", answer: "allow" }], ["chat.send", { text: "hi" }]] as const) expect(await why(raw.call(m, p as never)), m).not.toBe("");
  });

  it("was last heard from when it called, not when its connection ended", async () => {
    const { key, program } = await mei.call("ai.program.add", { name: "Idle" });
    const mine = async () => (await mei.call("ai.programs", {})).programs.find((p) => p.id === program.id)!.lastSeen;
    const c = await connectSession(`${base.replace("http", "ws")}/rpc`, { kind: "agent", id: "idle", model: "m", provider: "p" } as Actor, withHeaders({ authorization: `Bearer ${key}` }), 5000);
    const called = await mine();
    expect(called).toBeDefined();
    await new Promise((r) => setTimeout(r, 20));
    c.close();
    await vi.waitFor(async () => expect((await ben.call("access.list", {})).devices.find((d) => d.id === program.id)!.connected).toBe(false));
    expect(await mine()).toBe(called);
  });

  it("ends when its person ends it, in the middle of its session, and is nobody else's to end", async () => {
    const { key, program } = await mei.call("ai.program.add", { name: "Laptop" });
    const c = await claude(key);
    expect(await why(ann.call("ai.program.end", { id: program.id }))).toMatch(/ended already/);
    expect((await said(c, "list_cells")).error).toBe(false);
    await mei.call("ai.program.end", { id: program.id });
    expect(await why(c.callTool({ name: "list_cells", arguments: {} }))).not.toBe("");
    expect((await post("/mcp", { authorization: `Bearer ${key}` })).status).toBe(401);
  });

  it("builds nothing for a call that doesn't start a session, and few sessions a minute", async () => {
    const { key } = await mei.call("ai.program.add", { name: "Busy" });
    const say = (body: string) => fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${key}` }, body });
    expect((await say('{"jsonrpc":"2.0","id":1,"method":"tools/list"}')).status).toBe(400);
    expect((await say("not json")).status).toBe(400);
    expect((await say(" ".repeat(70_000))).status).toBe(413);
    expect((await fetch(`${base}/mcp`, { headers: { authorization: `Bearer ${key}` } })).status).toBe(405);
    const got: number[] = [];
    for (let i = 0; i < 12; i++) got.push((await post("/mcp", { authorization: `Bearer ${key}` })).status);
    expect(got).toEqual([...Array<number>(10).fill(200), 429, 429]);
    // Somebody else's key isn't held up by it.
    expect((await post("/mcp", { authorization: `Bearer ${(await ann.call("ai.program.add", { name: "Quiet" })).key}` })).status).toBe(200);
  });
});

// Batch 55 items 7 to 9: the first evening of somebody's own agent (Antigravity). Its client gave the model the tools' names only.
describe("an agent whose person has a window with nothing open", () => {
  it("says once what matters, keeps its model's name, and what it made is told and listed, not opened", async () => {
    const leo = await person("Leo", "editor"), eve = await person("Eve", "editor");
    const made: unknown[] = [], others: unknown[] = [], opened: unknown[] = [];
    leo.on("agentMade", (m) => made.push(m));
    leo.on("opened", (m) => opened.push(m));
    eve.on("agentMade", (m) => others.push(m));
    const c = await claude((await leo.call("ai.program.add", { name: "Antigravity" })).key);

    const first = await said(c, "list_cells");
    for (const w of ["schematic_drawing_guide", "check_readability", "check_cell", "say_model", "window"]) expect(first.text).toContain(w);
    expect(first.text).not.toMatch(/ZHINU_AGENT_MODEL|--model/);
    expect((await said(c, "list_cells")).text).not.toMatch(/said once|say_model/);

    expect(await said(c, "say_model", { model: "Leo" })).toMatchObject({ error: true });
    expect((await said(c, "say_model", { model: "Gemini Helium (High)" })).text).toContain("a name and not a model id");

    const r = await said(c, "create_cell", { name: "Leo test", project: "Leo first" });
    expect(r.error, r.text).toBe(false);
    expect(r.text).toMatch(/^Created "Leo test"/);
    expect(r.text).toMatch(/the person doesn't see it yet.*Show it/s);
    const cell = /\(([\w-]+)\)/.exec(r.text)![1]!;
    await expect.poll(() => made).toMatchObject([{ cell, title: "Leo test", by: { model: "Gemini Helium (High), as it calls itself" } }]);
    expect((await leo.call("prefs.get", {})).workspace?.cells).toEqual([cell]);
    expect([others, opened]).toEqual([[], []]);
    expect((await eve.call("prefs.get", {})).workspace?.cells ?? []).toEqual([]);

    // The person opens it: from then on they see it, and the agent is told so.
    await leo.call("cell.open", { id: cell });
    expect((await said(c, "open_cell", { id: cell })).text).not.toMatch(/doesn't see/);
    const { project } = (await leo.call("state.get", {}))!;
    expect(project.name).toBe("Leo test");
    expect(JSON.stringify(await leo.call("query.history", {}))).toContain("Gemini Helium (High), as it calls itself");
  });

  it("with a cell open in their window it opens there as before, and nothing more is said", async () => {
    const kim = await person("Kim", "editor");
    const made: unknown[] = [];
    kim.on("agentMade", (m) => made.push(m));
    await kim.call("cell.create", { name: "Kim one" });
    const c = await claude((await kim.call("ai.program.add", { name: "Claude Code" })).key);
    const r = await said(c, "create_cell", { name: "Kim two" });
    expect(r.text).toMatch(/^Created and opened "Kim two"/);
    expect(r.text).not.toMatch(/doesn't see/);
    expect((await kim.call("state.get", {}))!.project.name).toBe("Kim two");
    expect((await kim.call("prefs.get", {})).workspace?.cells).toHaveLength(1);
    expect(made).toEqual([]);
  });

  it("with no window at all it says how they find it", async () => {
    const zoe = await person("Zoe", "editor");
    const { key } = await zoe.call("ai.program.add", { name: "Claude Code" });
    zoe.close();
    await zoe.closed;
    const r = await said(await claude(key), "create_cell", { name: "Zoe test" });
    expect(r.text).toMatch(/no Qixi window open.*Workspace/s);
  });
});
