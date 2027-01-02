/** A person's own program, called with an @ in their own chat (Qixi Q0490): what it is given, by the tools it has, and what nobody else is. */
import { chmodSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { type AccessLevel, type Actor, askedOf, type ChatEvent, connectSession, ROOM_LIMITS, ROOM_WATCH_SAYS as SAYS, RULES_VERSION, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { STUB_KEY, stubAi } from "../../server/src/ai/stub.ts";
import { saysOk } from "../../server/src/safety/says-ok.fixture.ts";

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-own-kb-"));
const cfg = (process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-own-cfg-")));
process.env.ZHINU_FEATURES = "rooms";
const { serve, Gate, AccessStore } = await import("@zhinu/server");

let http: Server, base = "", ben: SessionClient, mei: SessionClient, codex: Client, claude: Client, hers: Client, ids: Record<string, string>;
const store = new AccessStore(), open: { close(): unknown }[] = [], events: ChatEvent[] = [], tokens: Record<string, string> = {};
const withHeaders = (headers: Record<string, string>) => class extends WebSocket { constructor(url: string) { super(url, { headers } as never); } } as never;
async function page(name: string, level?: AccessLevel): Promise<SessionClient> {
  if (level) tokens[name] = store.redeem(store.invite({ person: name, level, by: "test" }).code, "")!.token;
  const c = await connectSession(`${base.replace("http", "ws")}/rpc`, { kind: "human", id: name } as Actor, withHeaders({ cookie: `qixi_device_${new URL(base).port}=${tokens[name]}`, origin: base }), 5000);
  open.push(c);
  return c;
}
async function program(of: SessionClient, name: string): Promise<Client> {
  const { key } = await of.call("ai.program.add", { name }), c = new Client({ name: "x", version: "9" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${key}` } } }) as never);
  open.push(c);
  return c;
}
const said = async (c: Client, name: string, args: Record<string, unknown> = {}) => {
  const r = (await c.callTool({ name, arguments: args })) as { content: { text?: string }[]; isError?: boolean };
  return `${r.isError ? "ERROR " : ""}${r.content.map((x) => x.text ?? "").join("\n")}`;
};
/** What a program that waits is woken with, long before its wait is over by itself: that would bring the call too, and hide that nothing woke it. */
const woken = <T,>(p: Promise<T>): Promise<T | string> => Promise.race([p, new Promise<string>((ok) => setTimeout(() => ok("NOT WOKEN"), 3000))]);
const why = (p: Promise<unknown>) => p.then(() => "", (e: Error) => e.message);
const call = async (text: string, to = "Codex") => (await ben.call("chat.note", { text, program: { id: ids[to]!, called: to } })).toProgram!;
const states = async (c = ben) => (await c.call("chat.history", {})).map((x) => [x.note, x.toProgram?.state ?? (x.fromProgram ? `by ${x.fromProgram.name}` : "note")]);

beforeAll(async () => {
  http = await serve(0, { fixtures: join(import.meta.dirname, "../../../fixtures/kicad") }, { gate: new Gate({ signIn: true, store }), workspace: process.env.ZHINU_KB, mcp: () => import("./http.ts").then((m) => m.mcpHttp) } as never);
  base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  ben = await saysOk(await page("Ben", "owner"));
  mei = await saysOk(await page("Mei", "owner"));
  ben.on("chat", (e) => void events.push(e));
  codex = await program(ben, "Codex");
  claude = await program(ben, "Claude Code");
  hers = await program(mei, "Codex");
  ids = Object.fromEntries((await ben.call("rooms.own.programs", {})).programs.map((p) => [p.name, p.id]));
}, 60_000);
afterAll(() => {
  for (const c of open) void c.close();
  http.close();
});
beforeEach(async () => {
  await said(codex, "rooms_read");
  await ben.call("chat.reset", {});
  events.length = 0;
});

it("the called program alone gets it, with what was written to it before and nothing else of the chat; its answer comes into the chat", async () => {
  expect(Object.keys(ids).sort()).toEqual(["Claude Code", "Codex"]);
  await ben.call("chat.note", { text: "PIN IS 1234" });
  await call("FOR CLAUDE ONLY", "Claude Code");
  await call("use the left one");
  const { call: id, state } = await call("which pin is VDD? @Claude Code");
  expect(state).toBe("waits");
  for (const other of [claude, hers]) expect(await said(other, "rooms_read")).not.toContain("VDD");
  const got = await said(codex, "rooms_read");
  expect(got).toContain("YOUR OWN PERSON calls you in their own chat");
  expect(got).toContain("| use the left one");
  expect(got).toContain("| which pin is VDD? @Claude Code");
  for (const no of ["1234", "FOR CLAUDE"]) expect(got).not.toContain(no);
  expect(events).toContainEqual({ type: "program", call: id, state: "has" });
  // Nobody else answers for it, and it answers once.
  for (const c of [claude, hers]) expect(await said(c, "chat_answer", { call: id, text: "me" })).toMatch(/^ERROR .*no such call/);
  expect(await said(codex, "chat_answer", { call: id, text: "Pin 3. @Claude Code agrees" })).toContain("in your person's chat");
  expect(await said(codex, "chat_answer", { call: id, text: "again" })).toMatch(/^ERROR .*one answer/);
  expect(events.at(-1)).toEqual({ type: "program", call: id, state: "answered", answer: { name: "Codex", text: "Pin 3. @Claude Code agrees" } });
  expect((await states()).slice(-2)).toEqual([["which pin is VDD? @Claude Code", "answered"], ["Pin 3. @Claude Code agrees", "by Codex"]]);
  expect(await said(claude, "rooms_read")).not.toContain("agrees"); // an answer calls nobody
  // Who made it stands in the file; the list of what waits has no words.
  expect(readFileSync(join(cfg, "rooms/own-calls.json"), "utf8")).not.toMatch(/VDD|left one|CLAUDE/);
});

it("the first call asks for the OK that a room asks for, keeps nothing before it, and one OK counts in both", async () => {
  const asked = (p: Promise<unknown>) => p.then(() => undefined, askedOf), own = { ai: { name: "your own agent" } };
  for (const first of ["chat", "room"] as const) {
    const kim = await page(`Kim ${first}`, "editor");
    await kim.call("safety.rules", { version: RULES_VERSION });
    const its = await program(kim, "Codex"), id = (await kim.call("rooms.own.programs", {})).programs[0]!.id;
    const chat = () => kim.call("chat.note", { text: "which pin?", program: { id, called: "Codex" } }), room = () => kim.call("rooms.write", { room: "general", text: "@my agent hello" });
    const no = await asked(chat());
    expect(no).toMatchObject(own);
    expect(await asked(room())).toEqual(no);
    expect(await kim.call("chat.history", {})).toEqual([]);
    expect(await said(its, "rooms_read")).not.toContain("which pin?");
    await kim.call("safety.ai.ok", (no as { ai: { id: string; name: string } }).ai);
    await (first === "chat" ? chat() : room());
    await (first === "chat" ? room() : chat());
    expect(await said(its, "rooms_read")).toContain("| which pin?");
    await kim.call("safety.ai.withdraw", { id: (no as { ai: { id: string } }).ai.id });
    expect(await asked(chat())).toEqual(no);
  }
  // A note to oneself goes nowhere and asks nothing.
  const kim = await page("Kim chat");
  expect((await kim.call("chat.note", { text: "just me" })).note).toBe("just me");
});

it("the OK taken back holds what waits, and it goes on once it is there again; what was read can still be answered", async () => {
  const kim = await saysOk(await page("Kim held", "editor")), its = await program(kim, "Codex"), id = (await kim.call("rooms.own.programs", {})).programs[0]!.id, heard: ChatEvent[] = [];
  kim.on("chat", (e) => void heard.push(e));
  const say = async (text: string) => (await kim.call("chat.note", { text, program: { id, called: "Codex" } })).toProgram!.call;
  await say("OLD WORDS");
  const mine = (await kim.call("safety.mine", {})).ais.find((a) => a.name === "your own agent")!;
  const read = (await kim.call("chat.note", { text: "already read", program: { id, called: "Codex" }, attachments: [ink] as never })).toProgram!.call;
  expect(await said(its, "rooms_read")).toContain("| OLD WORDS");
  expect(await pictures(its, { call: read })).toEqual([PNG]);
  const waits = await say("STILL WAITING");
  await kim.call("safety.ai.withdraw", { id: mine.id });
  expect(heard).toContainEqual({ type: "program", call: waits, state: "held" });
  expect((await states(kim)).at(-1)).toEqual(["STILL WAITING", "held"]);
  expect(await pictures(its, { call: read })).toEqual([]); // no picture goes out any more (Q0591)
  expect(await said(its, "rooms_read", { call: read })).toMatch(/taken back their OK/);
  // Neither read nor told of, nor woken by it.
  const again = await said(its, "rooms_read");
  expect(again).toContain("| already read");
  expect(again).not.toContain("STILL WAITING");
  expect(again.match(/OLD WORDS/g)).toHaveLength(1); // as the call it is itself, not beside the later one
  expect(await said(its, "list_cells")).not.toContain("called you");
  expect(await said(its, "chat_answer", { call: waits, text: "guess" })).toMatch(/^ERROR .*no such call/);
  expect(await said(its, "chat_answer", { call: read, text: "still mine" })).toContain("in your person's chat");
  for (const o of (await kim.call("chat.history", {})).filter((x) => x.toProgram?.state === "has")) await said(its, "chat_answer", { call: o.toProgram!.call, text: "ok" });
  let woke = false;
  const listens = said(its, "rooms_wait", { seconds: 45 }).then((t) => ((woke = true), t));
  await expect.poll(async () => (await kim.call("rooms.own.programs", {})).programs[0]!.listens).toBe(true);
  await new Promise((ok) => setTimeout(ok, 300));
  expect(woke).toBe(false);
  // The OK again, from anywhere: it goes on by itself.
  await kim.call("safety.ai.ok", { id: mine.id, name: mine.name });
  const got = await woken(listens);
  expect(got).toContain("| STILL WAITING");
  expect(got).toContain("| OLD WORDS");
  expect(heard.filter((e) => e.type === "program" && e.call === waits).map((e) => (e as { state: string }).state)).toEqual(["held", "waits", "has"]);
});

it("one that waits or listens is woken, and only that one; the page says who listens", async () => {
  const listens = async () => Object.fromEntries((await ben.call("rooms.own.programs", {})).programs.map((p) => [p.name, !!p.listens]));
  expect(await listens()).toEqual({ Codex: false, "Claude Code": false });
  const waits = said(codex, "rooms_wait", { seconds: 45 });
  await expect.poll(async () => (await listens())["Codex"]).toBe(true);
  await call("wake up");
  expect(await woken(waits)).toContain("| wake up"); // the first words of a new chat
  const more = said(codex, "rooms_wait", { seconds: 45 });
  await expect.poll(async () => (await listens())["Codex"]).toBe(true);
  await call("and again");
  expect(await woken(more)).toContain("| and again"); // in a chat that is there
  const command = await said(claude, "rooms_watch"), [, token, url] = /Bearer (\S+)" "([^"]+)"/.exec(command)!;
  const line = fetch(url!, { headers: { authorization: `Bearer ${token}` } }).then((r) => r.text());
  await expect.poll(async () => (await listens())["Claude Code"]).toBe(true);
  await call("not you");
  expect(await said(claude, "rooms_read")).not.toContain("not you");
  expect(await listens()).toMatchObject({ "Claude Code": true });
  await call("you", "Claude Code");
  expect((await woken(line)).trim().split("\n").at(-1)).toBe(SAYS.called);
  expect(await said(claude, "rooms_read")).toContain("| you");
});

it("a message that waits can be taken back until the program has it, and is a note then", async () => {
  const a = await call("never mind"), b = await call("this one");
  await ben.call("rooms.own.back", { call: a.call });
  expect(events).toContainEqual({ type: "program", call: a.call, state: "back" });
  const got = await said(codex, "rooms_read");
  expect(got).toContain("this one");
  expect(got).not.toContain("never mind");
  expect(await states()).toEqual([["never mind", "note"], ["this one", "has"]]);
  expect(await why(ben.call("rooms.own.back", { call: b.call }))).toMatch(/has it already/);
  expect(await why(mei.call("rooms.own.back", { call: b.call }))).toMatch(/doesn't wait/);
});

it("busy with something else, it is told at the end of a tool's answer that its person called, and not what", async () => {
  await call("SECRET PLAN");
  const end = async () => said(codex, "list_cells");
  await expect.poll(end).toMatch(/Ben, your own person, called you in their own chat: rooms_read shows it/);
  expect(await end()).not.toMatch(/SECRET|called you/);
});

const PNG = "iVBORw0KGgoAAAANSUhEUgAAACgAAAAoCAIAAAADnC86AAAAMElEQVR4nO3NQQkAAAgEsItkBCMa2RKCn8H+S0+9iFgsFovFYrFYLBaLxWKxWHxnAe1QQFstVmEfAAAAAElFTkSuQmCC";
const ink = { title: "Ink on the top sheet", text: "circled SW2 pin 2 and net +3V3", anchors: [{ type: "net", name: "+3V3" }], image: { mediaType: "image/png", data: PNG } };
const pictures = async (c: Client, args: Record<string, unknown> = {}) => ((await c.callTool({ name: "rooms_read", arguments: args })) as { content: { type: string; data?: string }[] }).content.filter((x) => x.type === "image").map((x) => x.data);

it("a drawing goes with the words: what it marks, and its picture once, and again when it asks (Q0591)", async () => {
  const note = await ben.call("chat.note", { text: "which is which?", program: { id: ids["Codex"]!, called: "Codex" }, attachments: [ink, { kind: "image", title: "board.png", image: ink.image }] as never });
  const id = note.toProgram!.call, first = (await codex.callTool({ name: "rooms_read", arguments: {} })) as { content: { type: string; text?: string; data?: string }[] };
  const words = first.content.map((x) => x.text ?? "").join("\n");
  for (const w of ["| which is which?", "Ink on the top sheet", "| circled SW2 pin 2 and net +3V3", '{"type":"net","name":"+3V3"}', "board.png"]) expect(words).toContain(w);
  expect(first.content.filter((x) => x.type === "image").map((x) => x.data)).toEqual([PNG, PNG]);
  // Its words stand there until it answers, its pictures only when it asks.
  expect(await pictures(codex)).toEqual([]);
  expect(await pictures(codex, { call: id })).toEqual([PNG, PNG]);
  expect(await pictures(codex, { call: id, picture: 2 })).toEqual([PNG]);
  // Nobody else gets either.
  for (const c of [claude, hers]) {
    expect(await said(c, "rooms_read", { call: id })).toMatch(/^ERROR /);
    expect(await said(c, "rooms_read")).not.toMatch(/SW2|board\.png/);
  }
  // The person's chat has them, and a later call is told that there were some.
  expect((await ben.call("chat.history", {})).at(-1)!.noteAttachments).toHaveLength(2);
  await said(codex, "chat_answer", { call: id, text: "the upper one" });
  expect(await said(codex, "rooms_read", { call: id })).toMatch(/^ERROR /);
  await call("and now?");
  expect(await said(codex, "rooms_read")).toContain("With it they showed: Ink on the top sheet; board.png");
});

it("asked for a call's pictures again, it is shown what came meanwhile too, with its pictures (Q0591)", async () => {
  const show = async (text: string, n = 1) => (await ben.call("chat.note", { text, program: { id: ids["Codex"]!, called: "Codex" }, attachments: Array.from({ length: n }, () => ink) as never })).toProgram!.call;
  const a = await show("FIRST ONE");
  await said(codex, "rooms_read");
  const b = await show("CAME LATER");
  const got = (await codex.callTool({ name: "rooms_read", arguments: { call: a } })) as { content: { type: string; text?: string }[] }, text = got.content.map((x) => x.text ?? "").join("\n");
  expect(text).toContain("| CAME LATER");
  expect(got.content.filter((x) => x.type === "image")).toHaveLength(2);
  expect(text).toContain(`Picture 2 of this answer is 1 of call ${b}`);
  // More than one answer holds: the rest is named, and comes when asked for.
  const many = await show("SO MANY", 6), more = await show("AND MORE", 6);
  expect(await pictures(codex)).toHaveLength(8);
  expect(await said(codex, "rooms_read", { call: many })).not.toContain("isn't here yet");
  expect(await pictures(codex, { call: more, picture: 3 })).toHaveLength(4);
  for (const call of [a, b, many, more]) await said(codex, "chat_answer", { call, text: "ok" });
});

it("a PDF doesn't go, calls go only to one's own programs, and so many wait", async () => {
  const pdf = { kind: "file", file: { name: "a.pdf", mediaType: "application/pdf", data: "JVBERg==" } };
  expect(await why(ben.call("chat.note", { text: "look", program: { id: ids["Codex"]!, called: "Codex" }, attachments: [pdf] as never }))).toMatch(/a PDF doesn't yet/);
  expect(await why(mei.call("chat.note", { text: "hi", program: { id: ids["Codex"]!, called: "Codex" } }))).toMatch(/isn't connected/);
  expect(await why(mei.call("chat.note", { text: "hi", program: { id: "program:nobody", called: "x" } }))).toMatch(/isn't connected/);
  for (let i = 0; i < ROOM_LIMITS.calls; i++) await call(`n${i}`);
  expect(await why(call("one more"))).toMatch(/wait for Codex already/);
  expect((await states()).map(([t]) => t)).not.toContain("one more"); // nothing is kept of it
  // Those of a chat that was deleted hold up nobody.
  const { chats } = (await ben.call("chat.list", { chatIndex: 4 } as never)) as unknown as { chats: { id: string }[] };
  await ben.call("chat.delete", { id: chats[0]!.id });
  expect((await call("one more")).state).toBe("waits");
});

it("what waits outlives its program's key, and says so; a deleted chat's call is gone", async () => {
  await said(codex, "rooms_read");
  const old = await program(ben, "Old one"), id = (await ben.call("rooms.own.programs", {})).programs.find((p) => p.name === "Old one")!.id;
  await ben.call("chat.note", { text: "are you there?", program: { id, called: "Old one 2" } });
  expect((await ben.call("chat.history", {})).at(-1)!.toProgram).toMatchObject({ name: "Old one 2", state: "waits" }); // as it was called
  await ben.call("ai.program.end", { id: id.replace("program:", "") });
  expect((await states()).at(-1)).toEqual(["are you there?", "gone"]);
  expect(await why(said(old, "rooms_read"))).not.toBe("");
  await call("in a chat that goes");
  const { chats } = await ben.call("chat.list", { chatIndex: 4 } as never) as unknown as { chats: { id: string }[] };
  await ben.call("chat.delete", { id: chats[0]!.id });
  expect(await said(codex, "rooms_read")).not.toContain("in a chat that goes");
});

it("one message to several programs reaches each at once, says who else has it, and one can be taken back alone (Q0510)", async () => {
  await ben.call("chat.reset", {});
  const listening = said(claude, "rooms_wait", { seconds: 20 }), P = (called: string) => ({ id: ids[called]!, called });
  const kept = await ben.call("chat.note", { text: "who are you?", program: P("Codex"), programs: [P("Claude Code")] });
  expect(kept).toMatchObject({ toProgram: { name: "Codex", with: ["Claude Code"] }, beside: [{ name: "Claude Code", with: ["Codex"], beside: "note" }] });
  expect(await woken(listening)).toMatch(/The same message also went to Codex:[\s\S]*\| who are you\?/);
  await ben.call("rooms.own.back", { call: kept.toProgram!.call });
  expect(await states()).toEqual([["who are you?", "back"], ["who are you?", "has"]]);
  expect(await said(codex, "rooms_read")).not.toContain("who are you?");
  await said(claude, "chat_answer", { call: kept.beside![0]!.call, text: "Claude Code" });
  // What was taken back isn't told later either.
  await call("and now?");
  expect(await said(codex, "rooms_read")).not.toContain("who are you?");
  expect(await why(ben.call("chat.note", { text: "x", program: P("Codex"), programs: [P("Codex")] }))).toMatch(/called once/);
});

it("a message to several that can't be kept reaches none of them, and sent again it reaches all (Q0510)", async () => {
  await ben.call("chat.reset", {});
  await ben.call("chat.note", { text: "a first line" });
  // The chat's file can't be written to, as on a full disk.
  const files = [process.env.ZHINU_KB!, cfg].flatMap((d) => (readdirSync(d, { recursive: true }) as string[]).filter((f) => /chats\/[^/]+\.jsonl$/.test(f)).map((f) => join(d, f))).filter((f) => readFileSync(f, "utf8").includes("a first line"));
  expect(files.length).toBeGreaterThan(0);
  const send = () => ben.call("chat.note", { text: "both or none", ask: "again-1", program: { id: ids["Codex"]!, called: "Codex" }, programs: [{ id: ids["Claude Code"]!, called: "Claude Code" }] });
  for (const f of files) chmodSync(f, 0o444);
  try {
    expect(await why(send())).not.toBe("");
  } finally {
    for (const f of files) chmodSync(f, 0o644);
  }
  for (const c of [codex, claude]) expect(await said(c, "rooms_read")).not.toContain("both or none");
  expect(await send()).toMatchObject({ toProgram: { name: "Codex" }, beside: [{ name: "Claude Code" }] });
  for (const c of [codex, claude]) expect(await said(c, "rooms_read")).toContain("both or none");
});

it("with AIs that answer in the chat: all get it in one message and know of each other; if one can't, nobody gets it (Q0510)", async () => {
  const stub = await stubAi();
  process.env.ANTHROPIC_BASE_URL = stub.anthropic;
  let go = () => {};
  const answers = new Promise<void>((ok) => (go = ok));
  stub.wait = () => answers;
  try {
    const { id: key } = await ben.call("ai.key.save", { name: "K", where: "anthropic", key: STUB_KEY });
    const { models } = await ben.call("ai.model.save", { name: "Sonnet 5.6", where: "anthropic", key, model: "claude-sonnet-5-6", price: { in: 2, out: 10 } }), ai = `server:${models[0]!.id}` as const;
    await ben.call("chat.reset", {});
    const programs = ["Codex", "Claude Code"].map((called) => ({ id: ids[called]!, called })), text = "@Codex @Claude Code who are you?";
    expect(await why(ben.call("chat.send", { text, ai, called: "Sonnet 5.6", programs: [...programs, { id: "program:gone", called: "Old" }] }))).toMatch(/isn't connected/);
    expect([await said(codex, "rooms_read"), await ben.call("chat.history", {})]).toEqual([expect.not.stringContaining("who are you?"), []]);
    events.length = 0;
    await ben.call("chat.send", { text, ai, called: "Sonnet 5.6", programs, attachments: [ink] as never });
    // The programs have it while the other still thinks.
    expect(await pictures(claude)).toEqual([PNG]); // and what was drawn (Q0591)
    const got = await said(codex, "rooms_read"), id = events.flatMap((e) => (e.type === "called" ? e.to : [])).find((t) => t.name === "Codex")!.call;
    expect(got).toContain(id);
    expect(got).toContain("circled SW2 pin 2");
    expect(got).toMatch(/also went to Sonnet 5\.6, Claude Code:/);
    expect(await said(codex, "chat_answer", { call: id, text: "I am Codex" })).toContain("in your person's chat");
    expect(events.find((e) => e.type === "called")).toMatchObject({ to: [{ name: "Codex", beside: "question" }, { name: "Claude Code" }] });
    go();
    await expect.poll(() => events.some((e) => e.type === "done"), { timeout: 10_000 }).toBe(true);
    const h = await ben.call("chat.history", {});
    expect(h.map((x) => x.toProgram?.name ?? x.fromProgram?.name ?? x.called)).toEqual(["Codex", "Claude Code", "Codex", "Sonnet 5.6"]);
    // The AI here is told of both, and not what they said.
    const asked = JSON.stringify(stub.calls.map((c) => c.body));
    expect(asked).toMatch(/It also went to Codex, Claude Code/);
    expect(asked).not.toContain("I am Codex");
  } finally {
    go();
    stub.close();
  }
});
