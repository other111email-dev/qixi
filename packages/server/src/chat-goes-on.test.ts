/** A chat's answer when its page goes away (Q0250): people signed in, a made-up AI held in the middle of a turn. */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AccessLevel, type Actor, CHAT_LIST_VERSION, type ChatEvent, connectSession, type SessionClient } from "@zhinu/core";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { WebSocket as WS } from "ws";
import { Gate } from "./access/gate.ts";
import { AccessStore } from "./access/store.ts";
import { STUB_KEY, type Stub, stubAi } from "./ai/stub.ts";
import { serve } from "./index.ts";

const KB = (process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-goes-on-kb-")));
const CFG = (process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-goes-on-cfg-")));
process.env.ZHINU_FEATURES = "all";
// No list of Arduino's libraries here, and none is fetched: an agent has to ask for it.
for (const k of ["ZHINU_CACHE_DIR", "ARDUINO_DIRECTORIES_USER", "ARDUINO_DIRECTORIES_DATA"]) process.env[k] = mkdtempSync(join(tmpdir(), "zhinu-goes-on-none-"));
process.env.QIXI_ARDUINO_DOWNLOADS = "http://127.0.0.1:9";
delete process.env.ANTHROPIC_API_KEY;
const REPO = join(import.meta.dirname, "../../..");

vi.setConfig({ testTimeout: 60_000 });
let http: Server, port = 0, stub: Stub;
const store = new AccessStore();
type Device = { id: string; token: string };
const device = (person: string, level: AccessLevel): Device => {
  const { token } = store.redeem(store.invite({ person, level, by: "test" }).code, "")!;
  return { id: store.byToken(token)!.device, token };
};
interface Page { c: SessionClient; events: ChatEvent[] }
const pages: Page[] = [];
async function open(person: string, d: Device): Promise<Page> {
  const Socket = class extends WS { constructor(url: string) { super(url, { headers: { cookie: `qixi_device_${port}=${d.token}`, origin: `http://127.0.0.1:${port}` } }); } };
  const c = await connectSession(`ws://127.0.0.1:${port}/rpc`, { kind: "human", id: person } as Actor, Socket as never, 5000);
  const page: Page = { c, events: [] };
  c.on("chat", (e) => page.events.push(e));
  pages.push(page);
  return page;
}
const start = async () => {
  http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") }, { gate: new Gate({ signIn: true, store }) });
  port = (http.address() as AddressInfo).port;
};
const until = (f: () => unknown, ms = 5000) => expect.poll(f, { timeout: ms, interval: 20 });

/** The AI waits before each answer until it is let go on. */
let held: (() => void)[] = [], holding = false;
const letGo = () => (held.splice(0).forEach((f) => f()));
const release = () => ((holding = false), letGo());

let ben: Page, benDevice: Device, meiDevice: Device;
beforeAll(async () => {
  stub = await stubAi();
  stub.wait = () => (holding ? new Promise((ok) => held.push(ok)) : Promise.resolve());
  process.env.ANTHROPIC_BASE_URL = stub.anthropic;
  await start();
  benDevice = device("Ben", "owner");
  meiDevice = device("Mei", "editor");
  ben = await open("Ben", benDevice);
  const { id: key } = await ben.c.call("ai.key.save", { name: "Key", where: "anthropic", key: STUB_KEY });
  const { models } = await ben.c.call("ai.model.save", { name: "Sonnet 5.6", where: "anthropic", key, model: "claude-sonnet-5-6", price: { in: 2, out: 10 } });
  await ben.c.call("ai.choose", { choice: `server:${models[0]!.id}` });
  await ben.c.call("ai.person", { person: "Mei", model: models[0]!.id, may: true, sure: true });
});
afterEach(async () => {
  release();
  for (const p of pages.splice(0)) if (p !== ben) p.c.close();
});
afterAll(() => {
  ben.c.close();
  http.close();
  stub.close();
});

const saved = () => (existsSync(join(KB, "chat/chats")) ? readdirSync(join(KB, "chat/chats")).flatMap((f) => readFileSync(join(KB, "chat/chats", f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { question: string; answer: string; tools: string[]; by: string; ended?: string; asked?: string; permissions?: { answer: string }[] })) : []);
const lastOf = (question: string) => saved().filter((x) => x.question === question).at(-1);
type Resume = Extract<ChatEvent, { type: "resume" }>;
const resumes = (p: Page) => p.events.filter((e): e is Resume => e.type === "resume");
const texts = (events: ChatEvent[]) => events.flatMap((e) => (e.type === "text" ? [e.text] : []));
const pause = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const answering = () => (existsSync(join(CFG, "chat-answering")) ? readdirSync(join(CFG, "chat-answering")) : []).filter((f) => f.endsWith(".json"));
let n = 0;
/** What a page calls its question. */
const name = () => `a-name-nobody-guesses-${++n}`;
/** A page that comes: the saved chat, then what is being answered. */
const back = async (p: Page, ask?: string) => {
  const h = await p.c.call("chat.history", ask ? { ask } : {});
  return { h, now: await p.c.call("chat.now", { ...(ask ? { ask } : {}), ...(h.length ? { have: h.at(-1)!.at } : {}) }) };
};
/** Asked, and the AI is held in the middle: after the tool, before the words. */
async function midway(p: Page, q: string, ask?: string) {
  holding = true;
  await p.c.call("chat.reset", {});
  await p.c.call("chat.send", { text: q, ...(ask ? { ask } : {}) });
  // It finds the tool, calls it, and is held before the words.
  for (let i = 0; i < 2; i++) {
    await until(() => held.length).toBe(1);
    letGo();
  }
  await until(() => held.length).toBe(1);
}

it("goes on when the page's connection ends in the middle of a turn with tools", async () => {
  const mei = await open("Mei", meiDevice), q = "Please\ncall get_hotkeys {}";
  await midway(mei, q);
  mei.c.close();
  await pause(200);
  release();
  await until(() => lastOf(q)?.answer).toMatch(/^The tool said: /);
  expect(lastOf(q)!.ended).toBeUndefined();
  // Seen, so that it isn't what the next test's page is shown.
  await back(await open("Mei", meiDevice));
});

it("the page that comes back shows the question, the steps and the rest, once; and the next question goes on there", async () => {
  const mei = await open("Mei", meiDevice), q = "Second\ncall get_hotkeys {}", ask = name();
  await midway(mei, q, ask);
  mei.c.close();
  await pause(100);
  const again = await open("Mei", meiDevice), { h, now } = await back(again, ask);
  expect(h.map((x) => x.question)).not.toContain(q);
  expect(now).toMatchObject({ arrived: true });
  expect(resumes(again)).toMatchObject([{ question: q, running: true }]);
  expect(resumes(again)[0]!.events.map((e) => e.type)).toEqual(["tool_call", "tool_result", "tool_call", "tool_result"]);
  await expect(again.c.call("chat.send", { text: "Too early" })).rejects.toThrow(/Still answering|still being answered/);
  release();
  await until(() => again.events.at(-1)?.type).toBe("done");
  expect(texts(again.events)).toHaveLength(1);
  expect(saved().filter((x) => x.question === q)).toHaveLength(1);
  // Loaded once more: from the saved chat alone, and its name isn't in the files.
  const third = await open("Mei", meiDevice), b = await back(third, ask);
  expect(b.h.filter((x) => x.question === q)).toHaveLength(1);
  expect(b.now).toMatchObject({ arrived: true });
  expect(JSON.stringify(saved())).not.toContain(ask);
  await again.c.call("chat.send", { text: "And then?" });
  await until(() => lastOf("And then?")?.answer).toContain("heard");
  // The file may be there a moment before the page hears.
  await until(() => again.events.filter((e) => e.type === "done").length).toBe(2);
  expect(texts(again.events)).toHaveLength(2);
});

it("an answer that ended with nobody there is shown with its steps, in place of the saved one, once", async () => {
  const mei = await open("Mei", meiDevice), q = "Third\ncall get_hotkeys {}";
  await midway(mei, q);
  mei.c.close();
  await pause(100);
  release();
  await until(() => lastOf(q)).toBeTruthy();
  const again = await open("Mei", meiDevice), { h } = await back(again);
  expect(h.at(-1)!.question).toBe(q);
  expect(resumes(again)).toMatchObject([{ question: q, running: false, instead: true }]);
  expect(resumes(again)[0]!.events.map((e) => e.type)).toEqual(["tool_call", "tool_result", "tool_call", "tool_result", "text", "by"]);
  const third = await open("Mei", meiDevice);
  await back(third);
  expect(resumes(third)).toEqual([]);
});

it("Stop works in the page that came back, and says so in the saved chat", async () => {
  const mei = await open("Mei", meiDevice), q = "Fourth\ncall get_hotkeys {}";
  await midway(mei, q);
  mei.c.close();
  await pause(100);
  const again = await open("Mei", meiDevice);
  await back(again);
  await again.c.call("chat.stop", {});
  release();
  await until(() => again.events.at(-1)?.type).toBe("done");
  await until(() => lastOf(q)?.ended).toBe("You stopped this answer.");
});

it("another tab shows the same answer while the first is open, may stop it, and can't ask into it", async () => {
  const mei = await open("Mei", meiDevice), q = "Fifth\ncall get_hotkeys {}";
  await midway(mei, q);
  const tab = await open("Mei", meiDevice);
  // The same place and nothing chosen: it is offered the chat that is being answered.
  await back(tab);
  expect(resumes(tab)).toMatchObject([{ question: q, running: true }]);
  await expect(tab.c.call("chat.send", { text: "Me too" })).rejects.toThrow(/still being answered/);
  // The first page goes: the tab that shows it has it, without a word.
  mei.c.close();
  await pause(100);
  release();
  await until(() => tab.events.at(-1)?.type).toBe("done");
  expect(texts(tab.events)).toHaveLength(1);
  expect(lastOf(q)!.ended).toBeUndefined();
});

it("a chat opened again shows its own questions only, not the answer just given in the chat before it; and each is kept once", async () => {
  const mei = await open("Mei", meiDevice), done = () => mei.events.filter((e) => e.type === "done").length;
  await mei.c.call("chat.reset", {});
  await mei.c.call("chat.send", { text: "First chat" });
  await until(done).toBe(1);
  await mei.c.call("chat.reset", {});
  await mei.c.call("chat.send", { text: "Other chat" });
  await until(done).toBe(2);
  const { chats } = await mei.c.call("chat.list", { chatIndex: 4 });
  const h = await mei.c.call("chat.open", { id: chats.find((c) => c.title === "First chat")!.id });
  expect(h.map((x) => x.question)).toEqual(["First chat"]);
  await mei.c.call("chat.now", { have: h.at(-1)!.at });
  expect(resumes(mei)).toEqual([]);
  for (const q of ["First chat", "Other chat"]) expect(saved().filter((x) => x.question === q)).toHaveLength(1);
});

it("nobody else sees it, comes into it or stops it", async () => {
  const mei = await open("Mei", meiDevice), q = "Sixth\ncall get_hotkeys {}", ask = name();
  await midway(mei, q, ask);
  mei.c.close();
  await pause(100);
  const p = await open("Ben", benDevice), { now } = await back(p, ask);
  expect(now).toMatchObject({ arrived: false });
  expect(p.events).toEqual([]);
  await p.c.call("chat.stop", {});
  release();
  await until(() => lastOf(q)?.answer).toMatch(/^The tool said/);
});

it("New chat ends it at once, and what was said stays in the old chat with why", async () => {
  const mei = await open("Mei", meiDevice), q = "Seventh\ncall get_hotkeys {}";
  await midway(mei, q);
  mei.c.close();
  await pause(100);
  const again = await open("Mei", meiDevice);
  await back(again);
  await again.c.call("chat.reset", {});
  expect(lastOf(q)).toMatchObject({ tools: ["find_tools", "get_hotkeys"], ended: expect.stringMatching(/new chat/) });
  release();
  await pause(200);
  expect(saved().filter((x) => x.question === q)).toHaveLength(1);
});

it("signing out, or another level, ends it at once, also while its page is away", async () => {
  const phone = device("Mei", "editor"), mei = await open("Mei", phone), q = "Eighth\ncall get_hotkeys {}";
  await midway(mei, q);
  mei.c.close();
  await pause(100);
  const calls = stub.calls.length;
  store.removeDevice(phone.id);
  await until(() => lastOf(q)?.ended).toMatch(/signed out/);
  release();
  await pause(200);
  expect(stub.calls.length).toBe(calls);
  const other = await open("Mei", meiDevice), r = "Ninth\ncall get_hotkeys {}";
  await midway(other, r);
  other.c.close();
  await pause(100);
  store.setLevel("Mei", "viewer");
  await until(() => lastOf(r)?.ended).toMatch(/what you may do here was changed/);
  store.setLevel("Mei", "editor");
});

it("at most three go on without a page; the oldest ends for a fourth and says why", async () => {
  const qs = [1, 2, 3, 4].map((i) => `Many ${i}`);
  holding = true;
  for (const q of qs) {
    const p = await open("Mei", meiDevice);
    await p.c.call("chat.reset", {});
    await p.c.call("chat.send", { text: q });
    await pause(100); // one of a person's calls goes to the AI at a time
    p.c.close();
    await pause(100);
  }
  await until(() => lastOf(qs[0]!)?.ended).toMatch(/at most 3 answers/);
  release();
  for (const q of qs.slice(1)) await until(() => lastOf(q)?.answer).toContain("heard");
});

it("says whether a question reached Qixi", async () => {
  const mei = await open("Mei", meiDevice);
  expect((await back(mei, name())).now).toMatchObject({ arrived: false });
  const ask = name();
  await mei.c.call("chat.send", { text: "Short one", ask });
  await until(() => lastOf("Short one")).toBeTruthy();
  expect((await back(await open("Mei", meiDevice), ask)).now).toMatchObject({ arrived: true });
});

it("an error, and an AI that ends without a word, are said and kept", async () => {
  const mei = await open("Mei", meiDevice);
  await mei.c.call("chat.reset", {});
  stub.fail = { status: 400, body: { type: "error", error: { type: "invalid_request_error", message: "No such luck" } } };
  await mei.c.call("chat.send", { text: "Fails" });
  await until(() => lastOf("Fails")?.ended).toMatch(/^This answer isn't finished: /);
  stub.fail = { status: 200, body: { id: "m", type: "message", role: "assistant", model: "x", content: [], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 0 } } };
  await mei.c.call("chat.send", { text: "Says nothing" });
  await until(() => lastOf("Says nothing")?.ended).toBeTruthy();
  stub.fail = undefined;
  await until(() => mei.events.some((e) => e.type === "error" && /ended without/.test(e.text))).toBe(true); // the file can be there before the word is
});

it("a card waits for its person: nothing is allowed while they are away, and the page that comes back answers it", async () => {
  const p = await open("Ben", benDevice), q = 'Lib\ncall arduino_library_find {"header":"K.h","why":"The program needs K.h"}';
  await p.c.call("chat.reset", {});
  await p.c.call("chat.send", { text: q });
  await until(() => p.events.filter((e) => e.type === "permission").length, 10_000).toBe(1);
  p.c.close();
  // The other window of theirs was open before the agent asked, so it had the card too; it is left alone here.
  await pause(300);
  expect(lastOf(q)).toBeUndefined();
  const again = await open("Ben", benDevice);
  await back(again);
  const card = resumes(again)[0]!.events.find((e) => e.type === "permission") as Extract<ChatEvent, { type: "permission" }>;
  expect(resumes(again)[0]!.events.some((e) => e.type === "permission_done")).toBe(false);
  await again.c.call("chat.permission", { id: card.request.id, answer: "deny" });
  await until(() => lastOf(q)?.answer, 10_000).toMatch(/said no/);
  expect(lastOf(q)!.permissions?.map((x) => x.answer)).toEqual(["deny"]);
});

it("no page for the time it goes on: it ends and says so; a server that stops says so too, and one that was killed", async () => {
  const restart = async () => {
    for (const p of [ben, ...pages.splice(0)]) p.c.close();
    await new Promise<void>((ok) => (http.close(() => ok()), http.closeAllConnections()));
    await start();
    ben = await open("Ben", benDevice);
  };
  process.env.QIXI_ANSWER_MINUTES = "0.01";
  await restart();
  const mei = await open("Mei", meiDevice), q = "Time\ncall get_hotkeys {}";
  await midway(mei, q);
  mei.c.close();
  await until(() => lastOf(q)?.ended).toMatch(/while no page of yours was open, then stopped/);
  release();
  delete process.env.QIXI_ANSWER_MINUTES;
  await restart();
  const again = await open("Mei", meiDevice), r = "Stopped\ncall get_hotkeys {}";
  await midway(again, r);
  expect(answering()).toHaveLength(1);
  const note = readFileSync(join(CFG, "chat-answering", answering()[0]!), "utf8");
  await restart();
  release();
  await until(() => lastOf(r)?.ended).toMatch(/stopped or started again/);
  expect(answering()).toEqual([]);
  // Killed: only the note is there. Said once, in its chat.
  await restart();
  const killed = { ...JSON.parse(note), question: "Killed", asked: "0".repeat(32), pid: 2 ** 22 + 7 };
  mkdirSync(join(CFG, "chat-answering"), { recursive: true });
  writeFileSync(join(CFG, "chat-answering/killed.json"), JSON.stringify(killed));
  const third = await open("Mei", meiDevice), b = await back(third);
  expect(b.h.at(-1)).toMatchObject({ question: "Killed", answer: "", ended: expect.stringMatching(/stopped or started again/) });
  expect(answering()).toEqual([]);
});

/** Two cells, and how wide the first page of each is: a tool that names no page shows which one an answer worked in. */
async function twoCells() {
  const p = await open("Mei", meiDevice), x = (await p.c.call("cell.create", { name: `Asked in ${++n}` })).designId, y = (await p.c.call("cell.create", { name: `Other ${n}` })).designId;
  p.c.close();
  const in_ = async (id: string) => {
    const page = await open("Mei", meiDevice);
    await page.c.call("cell.open", { id });
    return page;
  };
  const width = async (id: string) => Number(/"paper":\{"x":(\d+)/.exec(JSON.stringify(await (await in_(id)).c.call("state.get", {})))?.[1]);
  return { x, y, in_, width };
}

it("an answer works on in the cell it was asked in, also when the page that had it for a while asks something else and goes", async () => {
  const { x, y, in_, width } = await twoCells(), before = await width(y), ask = name(), q = 'Paper 1\ncall set_page_size {"size":"A2"}';
  holding = true;
  const a = await in_(x);
  await a.c.call("chat.reset", {});
  await a.c.call("chat.send", { text: q, ask });
  await until(() => held.length).toBe(1);
  a.c.close();
  await pause(80);
  const b = await in_(y);
  await back(b); // it has the answer now
  const again = await in_(y);
  await back(again, ask);
  await b.c.call("chat.reset", {});
  await b.c.call("chat.send", { text: "Beside it 1" });
  await pause(80);
  b.c.close();
  await pause(80);
  release();
  await until(() => lastOf(q)?.answer, 10_000).toMatch(/594/);
  expect(lastOf(q)!.ended).toBeUndefined();
  await until(() => lastOf("Beside it 1")?.answer).toContain("heard");
  expect([await width(x), await width(y)]).toEqual([594, before]);
});

it("nor does it move when the page it was asked in is still open, gave it away, and works on in another cell; nor on its way back", async () => {
  const { x, y, in_, width } = await twoCells(), before = await width(y);
  for (const [i, size, wide, home] of [[2, "A2", 594, false], [3, "A1", 841, true]] as const) {
    const ask = name(), q = `Paper ${i}\ncall set_page_size {"size":"${size}"}`;
    holding = true;
    const a = await in_(x);
    await a.c.call("chat.reset", {});
    await a.c.call("chat.send", { text: q, ask });
    await until(() => held.length).toBe(1);
    const tab = await in_(y);
    await back(tab, ask); // the same tab, opened twice
    if (home) await back(a, ask);
    await a.c.call("cell.open", { id: y });
    const other = home ? tab : a;
    await other.c.call("chat.reset", {});
    await other.c.call("chat.send", { text: `Beside it ${i}` });
    await pause(80);
    other.c.close();
    await pause(80);
    release();
    await until(() => lastOf(q)?.answer, 10_000).toContain(String(wide));
    expect(lastOf(q)!.ended).toBeUndefined();
    await until(() => lastOf(`Beside it ${i}`)?.answer).toContain("heard");
    expect([await width(x), await width(y)]).toEqual([wide, before]);
  }
});

it("asked with no cell open, it goes into none, also when the person opens one elsewhere", async () => {
  const { y, in_, width } = await twoCells(), before = await width(y), q = 'Paper 4\ncall set_page_size {"size":"A2"}';
  for (const p of pages.splice(0)) if (p !== ben) p.c.close();
  await pause(80);
  const a = await open("Mei", meiDevice);
  holding = true;
  await a.c.call("chat.reset", {});
  await a.c.call("chat.send", { text: q });
  await until(() => held.length).toBe(1);
  a.c.close();
  await pause(80);
  const tab = await in_(y);
  release();
  await until(() => lastOf(q)?.answer, 10_000).toBeTruthy();
  expect(await width(y)).toBe(before);
  tab.c.close();
});

it("another agent that follows the page asked in stays with that page when the answer goes to another", async () => {
  const { x, y, in_ } = await twoCells(), ask = name(), q = "Slowly";
  const a = await in_(x), agent = await connectSession(`ws://127.0.0.1:${port}/rpc`, { kind: "agent", id: "own-agent", model: "m", provider: "p", onBehalfOf: "Mei" } as Actor, class extends WS { constructor(url: string) { super(url, { headers: { cookie: `qixi_device_${port}=${meiDevice.token}`, origin: `http://127.0.0.1:${port}` } }); } } as never, 5000, undefined, { follow: a.c.hello.connection });
  const at = async () => (await agent.call("state.get", {}))?.designId;
  expect(await at()).toBe(x);
  holding = true;
  await a.c.call("chat.reset", {});
  await a.c.call("chat.send", { text: q, ask });
  await until(() => held.length).toBe(1);
  const tab = await open("Mei", meiDevice);
  await back(tab, ask);
  await a.c.call("cell.open", { id: y });
  expect(await at()).toBe(y);
  agent.close();
});

it("too many steps, too long, or declined: said as what it is, also when there were some words", async () => {
  const mei = await open("Mei", meiDevice);
  await mei.c.call("chat.reset", {});
  const say = (content: unknown[], stop_reason: string) => (stub.fail = { status: 200, body: { id: "m", type: "message", role: "assistant", model: "claude-sonnet-5-6", content, stop_reason, usage: { input_tokens: 1, output_tokens: 1 } } });
  const cases: [string, unknown[], string, RegExp][] = [
    ["Steps", [{ type: "text", text: "Looking." }, { type: "tool_use", id: "t1", name: "get_hotkeys", input: {} }], "tool_use", /isn't finished: Qixi stops the AI after 12 steps/],
    ["Long", [{ type: "text", text: "Once upon" }], "max_tokens", /isn't finished: it became longer/],
    ["Declined", [], "refusal", /declined/],
  ];
  for (const [q, content, stop, why] of cases) {
    say(content, stop);
    mei.events.length = 0;
    await mei.c.call("chat.reset", {});
    await mei.c.call("chat.send", { text: q });
    await until(() => lastOf(q)?.ended, 15_000).toMatch(why);
    await until(() => mei.events.at(-1)?.type).toBe("done");
    expect(mei.events.filter((e) => e.type === "error" || e.type === "info").map((e) => (e as { text: string }).text)).toEqual([lastOf(q)!.ended]);
    expect(!!lastOf(q)!.answer).toBe(q !== "Declined");
  }
  stub.fail = undefined;
});

it("the AI that goes on after an answer nobody was there for is told which tools ran, and that it wasn't whole", async () => {
  const mei = await open("Mei", meiDevice), q = "Draw it";
  await mei.c.call("chat.reset", {});
  holding = true;
  stub.fail = { status: 200, body: { id: "m", type: "message", role: "assistant", model: "claude-sonnet-5-6", content: [{ type: "tool_use", id: "t1", name: "get_hotkeys", input: {} }], stop_reason: "tool_use", usage: { input_tokens: 1, output_tokens: 1 } } };
  await mei.c.call("chat.send", { text: q });
  await until(() => held.length).toBe(1);
  mei.c.close();
  await pause(80);
  release();
  await until(() => lastOf(q)?.ended, 15_000).toMatch(/after 12 steps/);
  stub.fail = undefined;
  expect(lastOf(q)).toMatchObject({ answer: "" });
  const again = await open("Mei", meiDevice);
  await back(again);
  await again.c.call("chat.send", { text: "Go on where you stopped: Draw it" });
  await until(() => lastOf("Go on where you stopped: Draw it")?.answer).toContain("heard");
  const heard = JSON.stringify(stub.calls.at(-1)!.body["messages"]);
  expect(heard).toMatch(/Mei: Draw it\\nAssistant \([^)]+\):  \[tools it ran: get_hotkeys ×1\d\] \[not whole: This answer isn't finished: Qixi stops the AI after 12 steps[^\]]*Look at what is there before you do any of it again\.\]/);
});

it("Stop while the service is busy: it isn't asked again", async () => {
  const mei = await open("Mei", meiDevice);
  await mei.c.call("chat.reset", {});
  stub.fail = { status: 529, body: { type: "error", error: { type: "overloaded_error", message: "busy" } } };
  const before = stub.calls.length;
  await mei.c.call("chat.send", { text: "Busy" });
  await until(() => stub.calls.length).toBe(before + 1);
  await pause(100);
  await mei.c.call("chat.stop", {});
  await until(() => lastOf("Busy")?.ended).toMatch(/You stopped/);
  await pause(1500); // the first wait is one second
  stub.fail = undefined;
  expect(stub.calls.length).toBe(before + 1);
});

it("another page of the person's in the same chat shows a question and its answer as they come, and nobody else's does", async () => {
  const phone = await open("Mei", meiDevice), laptop = await open("Mei", meiDevice), elsewhere = await open("Mei", meiDevice), q = "asked on the phone";
  release();
  await laptop.c.call("chat.reset", {});
  await laptop.c.call("chat.send", { text: "asked on the laptop" });
  await until(() => laptop.events.some((e) => e.type === "done")).toBe(true);
  const { chats } = await laptop.c.call("chat.list", { chatIndex: CHAT_LIST_VERSION });
  const { id } = chats[0]!;
  await phone.c.call("chat.open", { id });
  await elsewhere.c.call("chat.reset", {});
  for (const p of [laptop, elsewhere, ben]) p.events.length = 0;
  await phone.c.call("chat.send", { text: q });
  await until(() => laptop.events.at(-1)?.type).toBe("done");
  expect(resumes(laptop).map((r) => [r.question, r.running])).toEqual([[q, true]]);
  expect(texts([...resumes(laptop)[0]!.events, ...laptop.events]).join("")).toBe(texts(phone.events).join(""));
  expect([elsewhere.events, ben.events]).toEqual([[], []]);
  // Asked next on the laptop, the AI is told what was said on the phone.
  laptop.events.length = 0;
  await laptop.c.call("chat.send", { text: "and now here" });
  await until(() => laptop.events.at(-1)?.type).toBe("done");
  expect(JSON.stringify(stub.calls.at(-1)!.body)).toContain(q);
  // Two pages that were just loaded, nothing asked in either.
  const one = await open("Mei", meiDevice), two = await open("Mei", meiDevice), both = [await one.c.call("chat.history", {}), await two.c.call("chat.history", {})];
  expect(both[0]!.length).toBeGreaterThan(0);
  expect(both[1]).toEqual(both[0]);
  await one.c.call("chat.send", { text: "the first here" });
  await until(() => two.events.at(-1)?.type).toBe("done");
  expect(resumes(two).map((r) => r.question)).toEqual(["the first here"]);
});
