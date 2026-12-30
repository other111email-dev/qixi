/**
 * An agent asks for a library (D0540) through the command API and its own tools: the card goes to its person's chat window,
 * only they answer, and only they choose "Go ahead". From a stand-in for Arduino's server; nothing here uses the network.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { type Actor, type ChatEvent, connectSession, type PermissionRequest } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { TOOLS, type ToolContext } from "../../../agent/src/tools.ts";
import { writeZip } from "../zip.ts";

const tmp = mkdtempSync(join(tmpdir(), "zhinu-ask-"));
for (const [k, d] of Object.entries({ ZHINU_KB: "kb", ZHINU_CONFIG_DIR: "cfg", ZHINU_CACHE_DIR: "cache", ARDUINO_DIRECTORIES_USER: "Arduino" })) mkdirSync((process.env[k] = join(tmp, d)));
const zip = writeZip([["K-1/library.properties", "name=K\nversion=1.0.0\n"], ["K-1/src/K.h", ""]].map(([name, t]) => ({ name: name!, data: new TextEncoder().encode(t!) })));
const list = gzipSync(JSON.stringify({ libraries: [{ name: "K", version: "1.0.0", author: "Ann", sentence: "Reads a K", license: "MIT", architectures: ["*"], url: "https://downloads.arduino.cc/libraries/K-1.zip", size: zip.length, checksum: `SHA-256:${createHash("sha256").update(zip).digest("hex")}` }] }));
const fetched: string[] = [];
const arduino = createServer((q, a) => (fetched.push(q.url!), a.end(q.url!.endsWith(".gz") ? list : zip)));
const { serve } = await import("../index.ts");
let url = "", close = () => {};
beforeAll(async () => {
  await new Promise<void>((r) => arduino.listen(0, "127.0.0.1", r));
  process.env["QIXI_ARDUINO_DOWNLOADS"] = `http://127.0.0.1:${(arduino.address() as AddressInfo).port}`;
  const http = await serve(0, {});
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => void http.close();
});
afterAll(() => {
  close();
  arduino.close();
  rmSync(tmp, { recursive: true, force: true });
});

const ben: Actor = { kind: "human", id: "Ben" };
const bot = (id: string): Actor => ({ kind: "agent", id, model: "test-model", provider: "none", onBehalfOf: "Ben" });
const connect = (who: Actor, follow?: string) => connectSession(url, who, WebSocket as never, 5000, undefined, follow ? { follow } : undefined);

it("asks its person in the chat, takes no other answer, and goes ahead only when they chose that", { timeout: 60_000 }, async () => {
  const nobody = await connect(bot("early"));
  await expect(nobody.call("arduino.getList", { why: "x" })).rejects.toThrow(/no Qixi window open/);

  const win = await connect(ben), eve = await connect({ kind: "human", id: "Eve" });
  const seen: ChatEvent[] = [], eves: ChatEvent[] = [];
  win.on("chat", (e) => void seen.push(e as ChatEvent));
  eve.on("chat", (e) => void eves.push(e as ChatEvent));
  const agent = await connect(bot("a"), win.hello.connection);
  const run = (name: string, args: Record<string, unknown>) => TOOLS.find((t) => t.name === name)!.run(args as never, { call: agent.call.bind(agent) } as unknown as ToolContext);
  const card = async (n: number): Promise<PermissionRequest> => {
    await expect.poll(() => seen.filter((e) => e.type === "permission").length, { timeout: 10_000 }).toBe(n);
    return (seen.filter((e) => e.type === "permission").at(-1) as { request: PermissionRequest }).request;
  };

  // The list: no is no, and nothing was fetched.
  const no = run("arduino_library_find", { header: "K.h", why: "The program needs K.h" }).catch((e: Error) => e.message);
  const first = await card(1);
  expect(first).toMatchObject({ title: "Get Arduino's list of libraries", reason: "The program needs K.h", from: "The agent", offers: ["allow", "deny"] });
  const late = await connect(ben);
  await expect(agent.call("chat.permission", { id: first.id, answer: "allow" })).rejects.toThrow(/Only the person/);
  await expect(eve.call("chat.permission", { id: first.id, answer: "allow" })).rejects.toThrow(/another person's/);
  await expect(late.call("chat.permission", { id: first.id, answer: "allow" })).rejects.toThrow(/opened after the agent asked/);
  await expect(win.call("chat.permission", { id: first.id, answer: "allow-chat" })).rejects.toThrow(/isn't offered/);
  expect((await win.call("chat.agent", {})).waiting.map((x) => x.id)).toEqual([first.id]); // for a window that opens the chat later
  await win.call("chat.permission", { id: first.id, answer: "deny" });
  expect(await no).toMatch(/Ben said no in the chat/);
  expect(fetched).toEqual([]);
  expect(eves.filter((e) => e.type === "permission")).toEqual([]);

  // Allowed: the list, then the library, each on its own yes.
  const find = run("arduino_library_find", { header: "K.h" });
  await win.call("chat.permission", { id: (await card(2)).id, answer: "allow" });
  expect(await find).toMatch(/K 1\.0\.0\. Author: Ann\. Licence: MIT\. Size: 1 KB/);
  const add = run("arduino_library_add", { name: "K", why: "The program reads a K" });
  const asks = await card(3);
  expect(asks).toMatchObject({ title: "Add the Arduino library K 1.0.0", reason: "The program reads a K" });
  expect(existsSync(join(tmp, "Arduino/libraries/K"))).toBe(false);
  expect(fetched).toHaveLength(1);
  await win.call("chat.permission", { id: asks.id, answer: "allow" });
  expect(await add).toMatch(/^Added K 1\.0\.0/);
  expect(existsSync(join(tmp, "Arduino/libraries/K/src/K.h"))).toBe(true);

  // "Go ahead" is the person's to choose: not by the method, and set_preference has no such argument.
  await expect(agent.call("prefs.set", { prefs: { agentLibraries: "go" } })).rejects.toThrow(/Only the person/);
  const set = TOOLS.find((t) => t.name === "set_preference")!;
  expect(Object.keys(set.input.shape)).not.toContain("agentLibraries");
  await run("set_preference", { agentLibraries: "go" }).catch(() => undefined);
  expect((await win.call("prefs.get", {})).agentLibraries).toBeUndefined();
  await win.call("prefs.set", { prefs: { agentLibraries: "go" } });
  await run("arduino_library_find", { query: "K", newest: true });
  expect(fetched).toHaveLength(3);
  expect(seen.filter((e) => e.type === "permission")).toHaveLength(3);
  for (const c of [nobody, eve, late]) c.close();

  // A card ends with its chat, its window and its agent: a yes after that would be for nobody.
  await win.call("prefs.set", { prefs: { agentLibraries: "ask" } });
  const ended = () => seen.filter((e) => e.type === "permission_done").at(-1);
  const list = (c = agent) => c.call("arduino.getList", { why: "x" }).catch((e: Error) => e.message);
  const waits = list(), of = await card(4);
  await win.call("chat.reset", {});
  expect(await waits).toMatch(/nobody answered/);
  await expect(win.call("chat.permission", { id: of.id, answer: "allow" })).rejects.toThrow(/already answered or taken back/);
  const short = await connect(bot("b"), win.hello.connection);
  void list(short);
  const gone = await card(5);
  short.close();
  await expect.poll(ended).toMatchObject({ id: gone.id, answer: "cancelled" });
  const last = list();
  await card(6);
  win.close();
  expect(await last).toMatch(/nobody answered/);
  expect(fetched).toHaveLength(3);
  agent.close();
});

it("Claude Code in the chat may not write Qixi's settings", async () => {
  const { ChatHost } = await import("../chat.ts");
  const chat = new ChatHost(WebSocket as never, () => undefined, join(tmp, "cfg"));
  chat.kb = () => join(tmp, "kb");
  const ask = (tool: string, file_path: string) => (chat as unknown as { ask(...a: unknown[]): Promise<{ behavior: string; message?: string }> }).ask({ window: "w", allowed: new Set(["Write\u0000."]), waiting: new Map(), person: "Ben" }, { tool, input: { file_path } }, new AbortController().signal, () => undefined);
  for (const f of [join(tmp, "cfg/prefs.json"), "../cfg/prefs.json", join(tmp, "kb/../cfg/new/x.json")]) expect(await ask("Write", f), f).toMatchObject({ behavior: "deny", message: expect.stringMatching(/Qixi's own settings/) });
  expect(await ask("Write", join(tmp, "kb/a.txt"))).toEqual({ behavior: "allow" });
});
