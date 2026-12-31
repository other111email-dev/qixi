/** A notification for an answer whose page went away in the middle of it (Q0250, Q0260): once, and it leads to its chat. */
import { mkdtempSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, type NoticesNews, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { WebSocket as WS } from "ws";
import { Gate } from "../access/gate.ts";
import { AccessStore } from "../access/store.ts";
import { STUB_KEY, type Stub, stubAi } from "../ai/stub.ts";
import { serve } from "../index.ts";
import { Notices } from "./notices.ts";

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-told-kb-"));
const CFG = (process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-told-cfg-")));
delete process.env.ANTHROPIC_API_KEY;
vi.setConfig({ testTimeout: 60_000 });

let http: Server, port = 0, stub: Stub, token = "", device = "", notices: Notices, heard = 0;
let held: (() => void)[] = [], holding = false;
const release = () => { holding = false; held.splice(0).forEach((f) => f()); };
const until = (f: () => unknown) => expect.poll(f, { timeout: 8000, interval: 20 });
const open = (): Promise<SessionClient> => {
  const Socket = class extends WS { constructor(url: string) { super(url, { headers: { cookie: `qixi_device_${port}=${token}`, origin: `http://127.0.0.1:${port}` } }); } };
  return connectSession(`ws://127.0.0.1:${port}/rpc`, { kind: "human", id: "Ben" } as Actor, Socket as never, 5000);
};
/** What the app would be told since the test began, still there until it says it heard. */
const news = async () => (await notices.news(device, { after: heard, hold: false }, new AbortController().signal)).body as NoticesNews;

beforeAll(async () => {
  stub = await stubAi();
  stub.wait = () => (holding ? new Promise((ok) => held.push(ok)) : Promise.resolve());
  process.env.ANTHROPIC_BASE_URL = stub.anthropic;
  const store = new AccessStore(CFG), gate = new Gate({ signIn: true, store });
  notices = gate.notices = new Notices({ dir: CFG, store });
  http = await serve(0, { fixtures: join(import.meta.dirname, "../../../../fixtures/kicad") }, { gate });
  port = (http.address() as AddressInfo).port;
  token = store.redeem(store.invite({ person: "Ben", level: "owner", by: "test" }).code, "")!.token;
  device = store.byToken(token)!.device;
  notices.ask(device, { do: "on", way: "app" });
  const c = await open(), { id: key } = await c.call("ai.key.save", { name: "Key", where: "anthropic", key: STUB_KEY });
  const { models } = await c.call("ai.model.save", { name: "Sonnet 5.6", where: "anthropic", key, model: "claude-sonnet-5-6", price: { in: 2, out: 10 } });
  await c.call("ai.choose", { choice: `server:${models[0]!.id}` });
  c.close();
});
beforeEach(async () => { heard = (await news()).next; });
afterAll(() => {
  release();
  http.close();
  stub.close();
});
async function midway(q: string): Promise<SessionClient> {
  const c = await open();
  await c.call("chat.reset", {});
  holding = true;
  await c.call("chat.send", { text: q });
  await until(() => held.length).toBe(1);
  expect(await news()).toMatchObject({ running: true, notices: [] });
  return c;
}

it("the page's connection drops, the answer ends by itself: told once, with the address of its chat", async () => {
  const c = await midway("Which resistor?");
  c.close();
  await new Promise((ok) => setTimeout(ok, 200));
  expect(await news()).toMatchObject({ running: true, notices: [] });
  release();
  await until(async () => (await news()).running).toBe(false);
  const { notices: said } = await news();
  expect(said).toMatchObject([{ kind: "answer", title: "Your answer is ready" }]);
  const chat = new URLSearchParams(said[0]!.open.split("?")[1]).get("chat")!;
  const later = await open();
  expect((await later.call("chat.open", { id: chat })).at(-1)).toMatchObject({ question: "Which resistor?" });
  later.close();
  await new Promise((ok) => setTimeout(ok, 200));
  expect((await news()).notices).toHaveLength(1);
});

it("its person came back with another page meanwhile: once too, and nothing is counted on", async () => {
  const c = await midway("Which capacitor?");
  c.close();
  await new Promise((ok) => setTimeout(ok, 100));
  const again = await open();
  await again.call("chat.history", {});
  await again.call("chat.now", {});
  release();
  await until(async () => (await news()).running).toBe(false);
  expect((await news()).notices).toHaveLength(1);
  again.close();
});

it("an agent's question waits for its person also when telling them of it fails", async () => {
  const { ChatHost } = await import("../chat.ts"), told: string[] = [];
  const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const host = Object.create(ChatHost.prototype) as { onWaiting(): void; asked(q: object): void; asks(q: object): void };
  host.onWaiting = () => void told.push("waits");
  host.asked = () => { throw new Error("access.json can't be read"); };
  expect(() => host.asks({ window: "w", person: "Ben", ai: "x" })).not.toThrow();
  expect(told).toEqual(["waits"]);
  quiet.mockRestore();
});

it("stopped by its person: no news", async () => {
  const c = await midway("Which diode?");
  await c.call("chat.stop", {});
  await until(async () => (await news()).running).toBe(false);
  release();
  await new Promise((ok) => setTimeout(ok, 200));
  expect((await news()).notices).toEqual([]);
  c.close();
});
