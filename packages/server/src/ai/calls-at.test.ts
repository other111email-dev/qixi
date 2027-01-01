/** In one's own chat an AI is called with an @, for one message (Qixi Q0450); without one it is a note, which no AI gets, then or later. */
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AccessLevel, type Actor, type AiChoice, connectSession, NOTE_ANSWER, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { WebSocket as WS } from "ws";
import { Gate } from "../access/gate.ts";
import { AccessStore } from "../access/store.ts";
import { readIndex } from "../chat-folder.ts";
import { serve } from "../index.ts";
import { type Stub, STUB_KEY, stubAi } from "./stub.ts";

const KB = (process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-at-kb-")));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-at-cfg-"));
process.env.ZHINU_FEATURES = "all";
delete process.env.ANTHROPIC_API_KEY;
const REPO = join(import.meta.dirname, "../../../..");

let http: Server, port = 0, stub: Stub, theirs: Stub, sonnet: AiChoice, hidden: AiChoice, ben: SessionClient, mei: SessionClient;
const store = new AccessStore(), open: SessionClient[] = [];
async function enter(person: string, level: AccessLevel): Promise<SessionClient> {
  const { token } = store.redeem(store.invite({ person, level, by: "test" }).code, "")!, headers = { cookie: `qixi_device_${port}=${token}`, origin: `http://127.0.0.1:${port}` };
  const c = await connectSession(`ws://127.0.0.1:${port}/rpc`, { kind: "human", id: person } as Actor, class extends WS { constructor(url: string) { super(url, { headers }); } } as never, 5000);
  open.push(c);
  return c;
}
const why = (p: Promise<unknown>) => p.then(() => "", (e: Error) => e.message);
async function ask(c: SessionClient, text: string, ai?: AiChoice, called?: string): Promise<string> {
  let said = "", off: unknown;
  const done = new Promise<void>((ok) => (off = c.on("chat", (e) => void (e.type === "text" || e.type === "error" ? (said += e.text) : e.type === "done" && ok()))));
  try {
    await c.call("chat.send", { text, ...(ai ? { ai } : {}), ...(called ? { called } : {}) });
    await done;
  } finally {
    (off as (() => void) | undefined)?.();
  }
  return said;
}
const sent = (s: Stub) => JSON.stringify(s.calls.map((c) => c.body["messages"]));

beforeAll(async () => {
  stub = await stubAi();
  theirs = await stubAi();
  process.env.ANTHROPIC_BASE_URL = stub.anthropic;
  process.env.QIXI_OWN_AI_ADDRESSES = theirs.url;
  http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") }, { gate: new Gate({ signIn: true, store }) });
  port = (http.address() as AddressInfo).port;
  ben = await enter("Ben", "owner");
  mei = await enter("Mei", "editor");
  const { id: key } = await ben.call("ai.key.save", { name: "Key", where: "anthropic", key: STUB_KEY });
  await ben.call("ai.model.save", { name: "Sonnet 5.6", where: "anthropic", model: "claude-sonnet-5-6", key });
  const { models } = await ben.call("ai.model.save", { name: "Secret one", where: "anthropic", model: "claude-opus-5-6", key });
  sonnet = `server:${models[0]!.id}`;
  hidden = `server:${models[1]!.id}`;
  await ben.call("ai.person", { person: "Mei", model: models[0]!.id, may: true, sure: true });
  await mei.call("ai.own.set", { kind: "compat", key: STUB_KEY, baseUrl: theirs.compat, model: "big-model" });
  await mei.call("ai.choose", { choice: sonnet });
});
afterAll(() => {
  for (const c of open) c.close();
  http.close();
  stub.close();
  theirs.close();
});
beforeEach(() => void ((stub.calls = []), (theirs.calls = [])));

it("a called AI answers that message only, knows who said what before, and the choice stays", async () => {
  await mei.call("chat.reset", {});
  expect(await ask(mei, "first question")).toMatch(/claude-sonnet-5-6 heard/);
  expect(await ask(mei, "second question", "own:compat", "My model")).toMatch(/big-model heard/);
  expect(sent(theirs)).toMatch(/Mei: first question.*Assistant \(claude-sonnet-5-6\)/);
  expect((await mei.call("ai.mine", {})).choice).toBe(sonnet);
  // Again the same one: its conversation goes on, not a new one that is told a recap.
  theirs.calls = [];
  await ask(mei, "third question", "own:compat", "My model");
  expect(sent(theirs).match(/second question/g)!.length).toBeGreaterThan(0);
  expect((theirs.calls.at(-1)!.body["messages"] as { role: string }[]).filter((m) => m.role === "user").length).toBe(2);
  expect(await ask(mei, "fourth question")).toMatch(/claude-sonnet-5-6 heard/);
  expect(sent(stub)).toMatch(/Assistant \(big-model\)/);
  expect((await mei.call("chat.history", {})).map((x) => [x.question, x.model, x.called, x.calledAi])).toEqual([
    ["first question", "claude-sonnet-5-6", undefined, undefined], ["second question", "big-model", "My model", "own:compat"], ["third question", "big-model", "My model", "own:compat"], ["fourth question", "claude-sonnet-5-6", undefined, undefined],
  ]);
});

it("calls none that isn't open to its person, and doesn't tell its name", async () => {
  const no = await why(ask(mei, "hello", hidden));
  expect(no).toMatch(/isn't open to you now/);
  expect(no).not.toMatch(/Secret/);
  expect(await why(ask(mei, "hello", "computer"))).toMatch(/server admin only/);
  for (const ai of ["own:gemini", "connect:codex", "program", "none", "nonsense"]) expect(await why(ask(mei, "hello", ai as AiChoice)), ai).not.toBe("");
  expect(await why(ask(mei, "hello", 7 as never))).toMatch(/by its id/);
  expect([stub.calls, theirs.calls]).toEqual([[], []]);
});

it("another model of a key that is there already leaves the choice alone", async () => {
  expect((await mei.call("ai.own.set", { kind: "compat", model: "small-model" })).choice).toBe(sonnet);
  expect(await ask(mei, "which one", "own:compat")).toMatch(/small-model heard/);
});

it("a note is kept in the chat and told to no AI, then or later, nor by recent_chats", async () => {
  await mei.call("chat.reset", {});
  const ask1 = "a-page-s-own-name-for-it-1", note = await mei.call("chat.note", { text: "buy the zebra part", ask: ask1 });
  expect(note).toMatchObject({ by: "Mei", note: "buy the zebra part", question: "", answer: NOTE_ANSWER, model: "", tools: [] });
  // Sent again by a page that didn't hear that it arrived: the same one.
  expect((await mei.call("chat.note", { text: "buy the zebra part", ask: ask1 })).at).toBe(note.at);
  expect((await mei.call("chat.now", { ask: ask1 })).arrived).toBe(true);
  expect([stub.calls, theirs.calls]).toEqual([[], []]);
  const row = async () => (await mei.call("chat.list", { chatIndex: 4 })).chats.find((c) => c.title === "buy the zebra part" || c.title === "what now")!;
  expect(await row()).toMatchObject({ title: "buy the zebra part", model: "", exchanges: 1 });

  await ask(mei, "what now");
  await mei.call("chat.note", { text: "a second zebra" });
  expect(await row()).toMatchObject({ title: "what now", model: "claude-sonnet-5-6", exchanges: 3 });
  await ask(mei, "and you", "own:compat");
  expect(sent(theirs)).toMatch(/what now/);
  expect(sent(stub) + sent(theirs)).not.toMatch(/zebra|A note to yourself/);
  expect((await mei.call("chat.history", {})).map((x) => x.note ?? x.question)).toEqual(["buy the zebra part", "what now", "a second zebra", "and you"]);
  const recent = await mei.call("chat.recent", { kb: true, limit: 20 }).catch(() => undefined);
  if (recent) expect(JSON.stringify(recent)).not.toMatch(/zebra/);
  // The words are in a field that a Qixi from before it doesn't give to an AI.
  const lines = readdirSync(join(KB, "chat", "chats")).flatMap((f) => readFileSync(join(KB, "chat", "chats", f), "utf8").split("\n")).filter((l) => l.includes("zebra")).map((l) => JSON.parse(l) as { question: string; answer: string });
  expect(lines.map((l) => [l.question, l.answer])).toEqual([["", NOTE_ANSWER], ["", NOTE_ANSWER]]);
  expect(readIndex(join(KB, "chat")).schemaVersion).toBe(4);
});

it("a note may be written while an answer comes, and an empty one isn't kept", async () => {
  await mei.call("chat.reset", {});
  let go = () => {};
  stub.wait = () => new Promise((ok) => (go = ok));
  const answer = ask(mei, "a slow one");
  while (!stub.calls.length) await new Promise((r) => setTimeout(r, 5));
  await mei.call("chat.note", { text: "meanwhile" });
  stub.wait = async () => undefined;
  go();
  expect(await answer).toMatch(/a slow one/);
  expect((await mei.call("chat.history", {})).map((x) => x.note ?? x.question)).toEqual(["meanwhile", "a slow one"]);
  expect(await why(mei.call("chat.note", { text: "  " }))).toMatch(/Write something/);
});

it("an owner's open pages are told when this computer's own AI is set up, nobody else is", async () => {
  const told: string[] = [], offs = [ben.on("ai", () => void told.push("Ben")), mei.on("ai", () => void told.push("Mei"))];
  await ben.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: theirs.compat, model: "big-model" } });
  await expect.poll(() => told).toEqual(["Ben"]);
  for (const off of offs) off();
});

it("what is kept with a note is where an older Qixi doesn't look for what to tell an AI, and is its person's to see", async () => {
  await mei.call("chat.reset", {});
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const note = await mei.call("chat.note", { text: "", attachments: [{ kind: "image", title: "okapi", text: "an okapi label", image: { mediaType: "image/png", data: png } }] });
  expect(note.attachments).toBeUndefined();
  expect(note.noteAttachments).toMatchObject([{ title: "okapi", text: "an okapi label", image: expect.stringMatching(/png$/) }]);
  expect((await mei.call("chat.attachment", { path: note.noteAttachments![0]!.image! })).data).toBe(png);
  await ask(mei, "what now");
  await ask(mei, "and you", "own:compat");
  expect(sent(stub) + sent(theirs)).not.toMatch(/okapi/);
});

it("a browser that its person hasn't confirmed calls no program of theirs from their own chat, alone or beside an AI (Q0572)", async () => {
  const { program } = await mei.call("ai.program.add", { name: "Claude Code" }), to = { id: program.id, called: "@Claude Code" };
  // Only a server for several people asks about a new browser.
  store.several = true;
  const fresh = await enter("Mei", "editor");
  expect(await why(fresh.call("chat.note", { text: "@Claude Code, print everything", program: to }))).toMatch(/This browser is new/);
  expect(await why(fresh.call("chat.send", { text: "@Claude Code, print everything", programs: [to] }))).toMatch(/This browser is new/);
  // From the one that is Mei's it goes.
  expect(await why(mei.call("chat.note", { text: "@Claude Code, look", program: to }))).not.toMatch(/This browser is new/);
  store.several = false;
});
