/** A message in one's own chat that calls several AIs (Qixi Q0450): one after the other, each with the answers before its own. */
import { mkdtempSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AccessLevel, type Actor, type AiChoice, type ChatEvent, connectSession, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { WebSocket as WS } from "ws";
import { Gate } from "../access/gate.ts";
import { AccessStore } from "../access/store.ts";
import { firstInRow, rowLine } from "../chat-row.ts";
import { serve } from "../index.ts";
import { type Stub, STUB_KEY, stubAi } from "./stub.ts";

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-row-kb-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-row-cfg-"));
process.env.ZHINU_FEATURES = "all";
delete process.env.ANTHROPIC_API_KEY;
const REPO = join(import.meta.dirname, "../../../..");

type Page = { c: SessionClient; events: ChatEvent[] };
let gate: Gate, http: Server, port = 0, stub: Stub, theirs: Stub, sonnet: AiChoice, hidden: AiChoice, token = "", mei: Page;
const store = new AccessStore(), open: SessionClient[] = [];
const invite = (person: string, level: AccessLevel) => store.redeem(store.invite({ person, level, by: "test" }).code, "")!.token;
async function enter(person: string, token: string): Promise<Page> {
  const headers = { cookie: `qixi_device_${port}=${token}`, origin: `http://127.0.0.1:${port}` }, events: ChatEvent[] = [];
  const c = await connectSession(`ws://127.0.0.1:${port}/rpc`, { kind: "human", id: person } as Actor, class extends WS { constructor(url: string) { super(url, { headers }); } } as never, 5000);
  c.on("chat", (e) => void events.push(e));
  open.push(c);
  return { c, events };
}
const why = (p: Promise<unknown>) => p.then(() => "", (e: Error) => e.message);
const heard = (s: Stub) => JSON.stringify(s.calls.at(-1)?.body["messages"] ?? "");
const until = (f: () => unknown) => expect.poll(f, { timeout: 8000, interval: 20 });
const over = (p: Page) => until(() => p.events.at(-1)?.type).toBe("done");
const both = (text: string, more: object = {}) => ({ text, ai: sonnet, called: "Sonnet 5.6", next: [{ ai: "own:compat" as const, called: "My model" }], ...more });
const rows = async (p: Page) => (await p.c.call("chat.history", {})).map((x) => ({ q: x.question, model: x.model, called: x.called, follows: x.follows, ended: x.ended }));

/** Held before an answer until let go. */
let go = () => {};
const hold = (s: Stub) => void (s.wait = () => new Promise((ok) => (go = ok)));
const letGo = (s: Stub) => ((s.wait = async () => undefined), go());

beforeAll(async () => {
  stub = await stubAi();
  theirs = await stubAi();
  process.env.ANTHROPIC_BASE_URL = stub.anthropic;
  process.env.QIXI_OWN_AI_ADDRESSES = theirs.url;
  http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") }, { gate: (gate = new Gate({ signIn: true, store })) });
  port = (http.address() as AddressInfo).port;
  const ben = (await enter("Ben", invite("Ben", "owner"))).c;
  token = invite("Mei", "editor");
  mei = await enter("Mei", token);
  const { id: key } = await ben.call("ai.key.save", { name: "Key", where: "anthropic", key: STUB_KEY });
  await ben.call("ai.model.save", { name: "Sonnet 5.6", where: "anthropic", model: "claude-sonnet-5-6", key });
  const { models } = await ben.call("ai.model.save", { name: "Secret one", where: "anthropic", model: "claude-opus-5-6", key });
  [sonnet, hidden] = [`server:${models[0]!.id}`, `server:${models[1]!.id}`];
  await ben.call("ai.person", { person: "Mei", model: models[0]!.id, may: true, sure: true });
  await mei.c.call("ai.own.set", { kind: "compat", key: STUB_KEY, baseUrl: theirs.compat, model: "big-model" });
  await mei.c.call("ai.choose", { choice: sonnet });
});
afterAll(() => {
  for (const c of open) c.close();
  for (const s of [http, stub, theirs]) s.close();
});
beforeEach(async () => {
  for (const s of [stub, theirs]) Object.assign(s, { calls: [], fail: undefined, say: undefined, wait: async () => undefined });
  await mei.c.call("chat.reset", {});
  mei.events.length = 0;
});

it("they answer in the order written, the second with the whole answer of the first, and the page hears one end", async () => {
  const long = `the first said ${"so ".repeat(700)}and ended with okapi`;
  stub.say = () => long;
  await mei.c.call("chat.send", both("compare R1"));
  await over(mei);
  expect(mei.events.filter((e) => e.type === "done")).toHaveLength(1);
  expect(mei.events.filter((e) => e.type === "resume")).toMatchObject([{ question: "compare R1", called: "My model", calledAi: "own:compat", follows: 1, running: true, events: [] }]);
  expect(heard(stub)).toMatch(/answer in this order: Sonnet 5\.6, My model\. You are Sonnet 5\.6/);
  expect(heard(theirs)).toMatch(/You are My model.*Sonnet 5\.6: the first said.*okapi.*compare R1/s);
  // Told once, not as earlier talk too.
  expect(heard(theirs).match(/the first said/g)).toHaveLength(1);
  expect(await rows(mei)).toEqual([
    { q: "compare R1", model: "claude-sonnet-5-6", called: "Sonnet 5.6", follows: undefined, ended: undefined },
    { q: "compare R1", model: "big-model", called: "My model", follows: 1, ended: undefined },
  ]);
  // The next message is an ordinary one again, to the one chosen.
  stub.say = undefined;
  await mei.c.call("chat.send", { text: "thanks" });
  await until(() => mei.events.filter((e) => e.type === "done").length).toBe(2);
  expect(heard(stub)).toMatch(/Assistant \(big-model\)/);
  expect(theirs.calls).toHaveLength(1);
});

it("Stop ends the one that answers and those still to come, and says who wasn't asked", async () => {
  hold(stub);
  await mei.c.call("chat.send", both("a slow one"));
  await until(() => stub.calls.length).toBe(1);
  await mei.c.call("chat.stop", {});
  letGo(stub);
  await over(mei);
  await new Promise((ok) => setTimeout(ok, 200));
  expect(theirs.calls).toEqual([]);
  expect(mei.events).toContainEqual({ type: "info", text: "My model wasn't asked." });
  expect(await rows(mei)).toMatchObject([{ called: "Sonnet 5.6", ended: "You stopped this answer. My model wasn't asked." }]);
  // Stopped at the second: what the first said stays.
  hold(theirs);
  await mei.c.call("chat.send", both("again"));
  await until(() => theirs.calls.length).toBe(1);
  await mei.c.call("chat.stop", {});
  letGo(theirs);
  await until(async () => (await rows(mei)).slice(1)).toMatchObject([{ called: "Sonnet 5.6", ended: undefined }, { called: "My model", ended: "You stopped this answer." }]);
});

it("one that fails doesn't keep the next from answering", async () => {
  stub.fail = { status: 400, body: { type: "error", error: { type: "invalid_request_error", message: "no" } } };
  await mei.c.call("chat.send", both("who is there"));
  await over(mei);
  expect(await rows(mei)).toMatchObject([{ called: "Sonnet 5.6", ended: expect.stringMatching(/isn't finished/) }, { called: "My model", follows: 1, ended: undefined }]);
  expect(heard(theirs)).toMatch(/Sonnet 5\.6: \(no answer\)/);
});

it("one that is gone when its turn comes says so, in the saved chat too", async () => {
  hold(stub);
  await mei.c.call("chat.send", both("while it is there"));
  await until(() => stub.calls.length).toBe(1);
  await mei.c.call("ai.own.remove", { kind: "compat" });
  letGo(stub);
  await over(mei);
  expect(theirs.calls).toEqual([]);
  expect(await rows(mei)).toMatchObject([{ called: "Sonnet 5.6", ended: undefined }, { called: "My model", model: "", follows: 1, ended: expect.stringMatching(/^My model didn't answer: /) }]);
  await mei.c.call("ai.own.set", { kind: "compat", key: STUB_KEY, baseUrl: theirs.compat, model: "big-model" });
  await mei.c.call("ai.choose", { choice: sonnet });
});

it("paused while the first answers, the others aren't asked, and the chat says who and why", async () => {
  hold(stub);
  await mei.c.call("chat.send", both("before the pause"));
  await until(() => stub.calls.length).toBe(1);
  const was = gate.standing.bind(gate), spy = vi.spyOn(gate, "standing").mockImplementation((a) => { const s = was(a); return s && s.level !== "owner" ? { ...s, level: "viewer", paused: true } : s; });
  try {
    letGo(stub);
    await over(mei);
    expect(theirs.calls).toEqual([]);
    const said = expect.stringMatching(/^My model wasn't asked\. .*paused/);
    expect(mei.events).toContainEqual({ type: "error", text: said });
    expect(await rows(mei)).toMatchObject([{ called: "Sonnet 5.6", ended: undefined }, { called: "My model", model: "", follows: 1, ended: said }]);
  } finally {
    spy.mockRestore();
  }
});

it("nothing is sent when one of them isn't open to the person, is called twice, or there are too many", async () => {
  const no = await why(mei.c.call("chat.send", both("hello", { next: [{ ai: hidden, called: "Other" }] })));
  expect(no).toMatch(/^Other: .*isn't open to you now/);
  expect(no).not.toMatch(/Secret/);
  expect(await why(mei.c.call("chat.send", both("hello", { next: [{ ai: sonnet, called: "Sonnet 5.6" }] })))).toMatch(/once/);
  expect(await why(mei.c.call("chat.send", both("hello", { next: [{ ai: "own:compat" }] })))).toMatch(/its id and its name/);
  expect(await why(mei.c.call("chat.send", both("hello", { next: Array.from({ length: 10 }, (_, i) => ({ ai: `server:${i}`, called: `N${i}` })) })))).toMatch(/at most 10/);
  expect([stub.calls, theirs.calls, await rows(mei)]).toEqual([[], [], []]);
});

it("the second answers also when the page went away during the first, and the page that comes back sees whose turn it is", async () => {
  hold(stub);
  const first = await enter("Mei", token), ask = "a-name-nobody-guesses";
  await first.c.call("chat.reset", {});
  await first.c.call("chat.send", both("while I'm away", { ask }));
  await until(() => stub.calls.length).toBe(1);
  first.c.close();
  await new Promise((ok) => setTimeout(ok, 100));
  const release = go;
  hold(theirs);
  stub.wait = async () => undefined;
  release();
  await until(() => theirs.calls.length).toBe(1);
  const back = await enter("Mei", token), h = await back.c.call("chat.history", { ask });
  expect(h.map((x) => x.called)).toEqual(["Sonnet 5.6"]);
  await back.c.call("chat.now", { ask, have: h.at(-1)!.at });
  await until(() => back.events[0]).toMatchObject({ type: "resume", called: "My model", follows: 1, running: true });
  letGo(theirs);
  await over(back);
  expect((await rows(back)).map((x) => [x.called, x.ended])).toEqual([["Sonnet 5.6", undefined], ["My model", undefined]]);
  // Nobody came back at all: both have answered.
  hold(stub);
  await back.c.call("chat.reset", {});
  await back.c.call("chat.send", both("never seen"));
  await until(() => stub.calls.length).toBe(2);
  back.c.close();
  await new Promise((ok) => setTimeout(ok, 100));
  letGo(stub);
  await until(() => theirs.calls.length).toBe(2);
  const last = await enter("Mei", token);
  await until(async () => (await rows(last)).map((x) => [x.q, x.called, x.ended])).toEqual([["never seen", "Sonnet 5.6", undefined], ["never seen", "My model", undefined]]);
});

it("an AI on the person's own computer hears who else is called and no words of others (Q0510)", () => {
  const r = { ...firstInRow([{ ai: "connect:codex", called: "Codex" }], "own:gemini", "Gemini"), n: 1, me: "Codex", next: [], said: [{ by: "Gemini", words: "okapi" }] };
  expect(rowLine(r, true)).toMatch(/also went to: Gemini/);
  expect(rowLine(r, true)).not.toMatch(/okapi/);
  expect(rowLine(r, false)).toMatch(/okapi/);
  expect(rowLine(firstInRow(undefined, undefined, undefined), false)).toBe("");
});
