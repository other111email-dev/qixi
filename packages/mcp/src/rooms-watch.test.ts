/** An outside agent that listens (Q0124): the very command it is given, run with the real curl against a throwaway server. */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import type { Server } from "node:http";
import { type AddressInfo, connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { type AccessLevel, type Actor, connectSession, ROOM_WATCH_SAYS as SAYS, type SessionClient } from "@zhinu/core";
import { saysOk } from "../../server/src/safety/says-ok.fixture.ts";
import { afterAll, beforeAll, expect, it } from "vitest";

const kb = (process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-watch-kb-")));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-watch-cfg-"));
process.env.ZHINU_FEATURES = "rooms";
const { serve, Gate, AccessStore } = await import("@zhinu/server");

let http: Server, base = "";
const store = new AccessStore(), open: { close(): unknown }[] = [], running: ChildProcess[] = [];
const withHeaders = (headers: Record<string, string>) => class extends WebSocket { constructor(url: string) { super(url, { headers } as never); } } as never;
async function person(name: string, level: AccessLevel): Promise<SessionClient> {
  const { token } = store.redeem(store.invite({ person: name, level, by: "test" }).code, "")!;
  const c = await connectSession(`${base.replace("http", "ws")}/rpc`, { kind: "human", id: name } as Actor, withHeaders({ cookie: `qixi_device_${new URL(base).port}=${token}`, origin: base }), 5000);
  open.push(c);
  return saysOk(c);
}
/** Its first call without asking for the list of tools, as a program does that knows them. */
async function agent(of: SessionClient): Promise<{ c: Client; key: string }> {
  const { key } = await of.call("ai.program.add", { name: "Outside" });
  const c = new Client({ name: "x", version: "9" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${key}` } } }) as never);
  open.push(c);
  return { c, key };
}
const said = async (c: Client, name: string, args: Record<string, unknown> = {}) => {
  const r = (await c.callTool({ name, arguments: args })) as { content: { text?: string }[]; isError?: boolean };
  return { text: r.content.map((x) => x.text ?? "").join("\n"), error: !!r.isError };
};
const curl = process.platform === "win32" ? "curl.exe" : "curl";
const hasCurl = (() => { try { return !!execFileSync(curl, ["--version"]); } catch { return false; } })();
/** The command as it was given, by the system's own shell. */
function run(command: string): { out: () => string; ended: Promise<number | null> } {
  let out = "";
  const p = spawn(process.platform === "win32" ? command.replace(/^curl /, "curl.exe ") : `exec ${command}`, { shell: true });
  running.push(p);
  p.stdout.on("data", (d) => (out += d));
  p.stderr.on("data", (d) => (out += d));
  return { out: () => out, ended: new Promise((r) => p.once("close", r)) };
}
const commandIn = (text: string) => /^curl .*$/m.exec(text)![0];

let ben: SessionClient, mei: SessionClient;
beforeAll(async () => {
  http = await serve(0, { fixtures: join(import.meta.dirname, "../../../fixtures/kicad") }, { gate: new Gate({ signIn: true, store }), workspace: kb, mcp: () => import("./http.ts").then((m) => m.mcpHttp) } as never);
  base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  ben = await person("Ben", "owner");
  mei = await person("Mei", "editor");
});
afterAll(() => {
  for (const p of running) if (p.exitCode === null) p.kill();
  for (const c of open) void c.close();
  http.close();
});

it("a call to an add-on's tool right after connecting is answered; one whose add-on is off says what to do", async () => {
  const { c } = await agent(ben);
  expect(await said(c, "rooms_read")).toMatchObject({ error: false, text: expect.stringContaining("Rooms:") });
  const { c: d } = await agent(ben);
  expect(await said(d, "lab_devices").catch((e: Error) => ({ text: e.message, error: true }))).not.toMatchObject({ text: expect.stringContaining("disabled") });
  await ben.call("features.set", { id: "rooms", on: false });
  const off = await said(d, "rooms_read");
  expect(off).toMatchObject({ error: true, text: expect.stringMatching(/^rooms_read belongs to the add-on "Shared rooms", which is off/) });
  await ben.call("features.set", { id: "rooms", on: true });
  expect((await said(d, "rooms_read")).error).toBe(false);
}, 40_000);

it.skipIf(!hasCurl)("the command ends when its agent is called, and with the key; it holds neither the key nor a word of the room", async () => {
  const { c, key } = await agent(ben), text = (await said(c, "rooms_watch")).text, command = commandIn(text);
  expect(text).not.toContain(key);
  expect(new URL(/"(http[^"]+)"$/.exec(command)![1]!).pathname).toBe("/mcp/watch"); // the token is in a header
  const a = run(command);
  await expect.poll(a.out, { timeout: 10_000 }).toContain(SAYS.listening);
  await expect.poll(async () => (await ben.call("rooms.list", {})).listening).toBe(true);
  expect((await mei.call("rooms.list", {})).listening).toBeUndefined();
  const m = await mei.call("rooms.write", { room: "general", text: "@Ben's agent the secret is osmanthus" });
  await new Promise((r) => setTimeout(r, 300));
  expect(a.out()).not.toContain(SAYS.called);
  await ben.call("rooms.answer", { room: "general", message: m.id, allow: true });
  expect(await a.ended).toBe(0);
  expect(a.out().trim().split("\n").at(-1)).toBe(SAYS.called);
  expect(a.out()).not.toMatch(/osmanthus|Mei|general/i);

  expect((await said(c, "rooms_read")).text).toContain("osmanthus"); // unread, it would end the next one too
  const b = run(command);
  await expect.poll(b.out, { timeout: 10_000 }).toContain(SAYS.listening);
  for (const p of (await ben.call("ai.programs", {})).programs) await ben.call("ai.program.end", { id: p.id });
  expect(await b.ended).toBe(0);
  expect(b.out().trim().split("\n").at(-1)).toBe(SAYS.ended);
  // What its program gets from then on, as an MCP client shows it: the same for a key that never was one.
  const refused = await said(c, "rooms_read").then((r) => r.text, (e: Error) => e.message);
  expect(refused).toContain("Add an AI");
  const plain = (k?: string) => fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(k ? { authorization: `Bearer ${k}` } : {}) }, body: "{}" }).then(async (r) => [r.status, r.headers.get("content-type"), await r.text()]);
  const ended = await plain(key);
  expect(ended).toEqual([401, expect.stringMatching(/^text\/plain/), expect.stringMatching(/missing, wrong or has ended.*Your account, Add an AI/)]);
  for (const k of ["x".repeat(43), undefined]) expect(await plain(k)).toEqual(ended);
}, 40_000);

it.skipIf(!hasCurl)("signed out everywhere, or with another permission, it says which", async () => {
  const lou = await person("Lou", "editor"), { c } = await agent(lou), a = run(commandIn((await said(c, "rooms_watch")).text));
  await expect.poll(a.out, { timeout: 10_000 }).toContain(SAYS.listening);
  await ben.call("access.setLevel", { person: "Lou", level: "viewer" });
  await a.ended;
  expect(a.out().trim().split("\n").at(-1)).toBe(SAYS.changed);
  const b = run(commandIn((await said(c, "rooms_watch")).text));
  await expect.poll(b.out, { timeout: 10_000 }).toContain(SAYS.listening);
  await ben.call("access.signOutPerson", { person: "Lou" });
  await b.ended;
  expect(b.out().trim().split("\n").at(-1)).toBe(SAYS.ended);
}, 40_000);

it.skipIf(!hasCurl)("a call told to a computer that sleeps is told again to the same command, until it is read", async () => {
  const { c } = await agent(ben), command = commandIn((await said(c, "rooms_watch")).text), [, token] = /Bearer (\S+)"/.exec(command)!;
  // It asks, never reads, and its line is reset.
  const s = connect(Number(new URL(base).port), "127.0.0.1").pause();
  s.on("error", () => undefined);
  s.write(`GET /mcp/watch HTTP/1.1\r\nHost: ${new URL(base).host}\r\nAuthorization: Bearer ${token}\r\n\r\n`);
  await expect.poll(async () => (await ben.call("rooms.list", {})).listening, { timeout: 10_000 }).toBe(true);
  await ben.call("rooms.write", { room: "general", text: "@my agent are you there?" });
  await expect.poll(async () => (await ben.call("rooms.list", {})).listening, { timeout: 10_000 }).toBeUndefined();
  s.resetAndDestroy();
  const a = run(command);
  await a.ended;
  expect(a.out().trim().split("\n").at(-1)).toBe(SAYS.called);
  expect((await said(c, "rooms_read")).text).toContain("are you there?");
  const b = run(command);
  await expect.poll(b.out, { timeout: 10_000 }).toContain(SAYS.listening);
  await new Promise((r) => setTimeout(r, 500));
  expect(b.out()).not.toContain(SAYS.called);
  running.at(-1)!.kill();
  await b.ended;
}, 40_000);

it("the address answers a program with a watch token only, and that token opens nothing else", async () => {
  const { c, key } = await agent(mei), command = commandIn((await said(c, "rooms_watch")).text), token = /Bearer (\S+)"/.exec(command)![1]!;
  const at = (path: string, headers: Record<string, string>, method = "GET") => fetch(`${base}${path}`, { headers, method }).then(async (r) => [r.status, r.status < 300 ? "" : await r.text()] as const);
  const auth = { authorization: `Bearer ${token}` };
  for (const h of [{}, { authorization: `Bearer ${key}` }, { authorization: "Bearer x" }]) expect(await at("/mcp/watch", h as Record<string, string>)).toEqual([401, `${SAYS.stop}\n`]);
  expect((await at(`/mcp/watch?token=${token}`, {}))[0]).toBe(401);
  expect((await at("/mcp/watch", auth, "POST"))[0]).toBe(405);
  expect((await at("/mcp/watch", { ...auth, origin: base }))[0]).toBe(403);
  for (const [path, method] of [["/mcp", "POST"], ["/mcp", "GET"], ["/api/whoami", "GET"], ["/kb-file/README.md", "GET"], ["/", "GET"]] as const) expect((await at(path, auth, method))[0], path).toBeGreaterThanOrEqual(401);
  await expect(connectSession(`${base.replace("http", "ws")}/rpc`, { kind: "human", id: "Mei" } as Actor, withHeaders(auth), 3000)).rejects.toThrow();
}, 40_000);

it.skipIf(!hasCurl)("turning the add-on off ends it; a line that is cut frees its place", async () => {
  const { c } = await agent(ben), command = commandIn((await said(c, "rooms_watch")).text), a = run(command);
  await expect.poll(async () => (await ben.call("rooms.list", {})).listening, { timeout: 10_000 }).toBe(true);
  running.at(-1)!.kill();
  await expect.poll(async () => (await ben.call("rooms.list", {})).listening, { timeout: 10_000 }).toBeUndefined();
  await a.ended;
  const b = run(command);
  await expect.poll(b.out, { timeout: 10_000 }).toContain(SAYS.listening);
  await ben.call("features.set", { id: "rooms", on: false });
  await b.ended;
  expect(b.out().trim().split("\n").at(-1)).toBe(SAYS.off);
  await ben.call("features.set", { id: "rooms", on: true });
}, 40_000);
