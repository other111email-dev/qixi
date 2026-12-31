/** Whose AI a server uses (Q0080, Q0079): people signed in at once, a stub service, and what each may see. */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AccessLevel, type Actor, type ChatEvent, connectSession, PROTOCOL, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { WebSocket as WS } from "ws";
import { Gate } from "../access/gate.ts";
import { AccessStore } from "../access/store.ts";
import { AlwaysRules } from "../chat.ts";
import { chatFilesOf } from "../chat-privacy.ts";
import { ConsentStore } from "../consent.ts";
import { serve } from "../index.ts";
import { findNgspice } from "../sim/ngspice.ts";
import { guess } from "./calls.ts";
import { AiHost } from "./host.ts";
import { type Stub, STUB_KEY, stubAi } from "./stub.ts";

const KB = (process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ai-kb-")));
const CFG = (process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-ai-cfg-")));
process.env.ZHINU_FEATURES = "all";
delete process.env.ANTHROPIC_API_KEY;
const REPO = join(import.meta.dirname, "../../../..");

let http: Server, port = 0, stub: Stub, theirs: Stub;
const store = new AccessStore();
const open: SessionClient[] = [];
const socket = (headers: Record<string, string>) =>
  class extends WS {
    constructor(url: string) {
      super(url, { headers });
    }
  } as never;
const device = (person: string, level: AccessLevel) => {
  const { token } = store.redeem(store.invite({ person, level, by: "test" }).code, "")!;
  return { id: store.byToken(token)!.device, headers: { cookie: `qixi_device_${port}=${token}`, origin: `http://127.0.0.1:${port}` } };
};
async function enter(person: string, level: AccessLevel, d = device(person, level)) {
  const c = await connectSession(`ws://127.0.0.1:${port}/rpc`, { kind: "human", id: person } as Actor, socket(d.headers), 5000);
  open.push(c);
  return Object.assign(c, { device: d });
}
const why = (p: Promise<unknown>) => p.then(() => "", (e: Error) => e.message);

/** A Claude Code that says "Hi." to everything and uses no tool (packages/mcp has the one that does more). */
const FAKE_CLAUDE = `#!/usr/bin/env node
import { createInterface } from "node:readline";
const [first] = process.argv.slice(2), out = (o) => console.log(JSON.stringify(o));
if (first === "auth") { out({ loggedIn: true, authMethod: "test" }); process.exit(0); }
if (first === "--version") { console.log("0.0.0 (fake Claude Code)"); process.exit(0); }
createInterface({ input: process.stdin }).on("line", (l) => {
  if (JSON.parse(l).type !== "user") return;
  out({ type: "system", subtype: "init", session_id: "s1" });
  out({ type: "assistant", message: { content: [{ type: "text", text: "Hi." }] } });
  out({ type: "result", subtype: "success", is_error: false, result: "Hi.", session_id: "s1" });
}).on("close", () => process.exit(0));
`;

/** One question, answered to the end. */
async function ask(c: SessionClient, text: string): Promise<{ text: string; error: string; results: string[]; events: ChatEvent[] }> {
  const events: ChatEvent[] = [];
  let off = () => {};
  const done = new Promise<void>((ok) => {
    off = c.on("chat", (e) => {
      events.push(e);
      if (e.type === "done") ok();
    }) as never;
  });
  try {
    await c.call("chat.send", { text });
    await done;
  } finally {
    (off as unknown as (() => void) | undefined)?.();
  }
  const of = <T extends ChatEvent["type"]>(t: T) => events.filter((e): e is Extract<ChatEvent, { type: T }> => e.type === t);
  return { text: of("text").map((e) => e.text).join(""), error: of("error").map((e) => e.text).join(""), results: of("tool_result").map((e) => e.text), events };
}

type Person = Awaited<ReturnType<typeof enter>>;
let ben: Person, mei: Person, ann: Person;
let sonnet = "", local = "", key = "";

beforeAll(async () => {
  stub = await stubAi();
  theirs = await stubAi();
  stub.keys.add("");
  process.env.ANTHROPIC_BASE_URL = stub.anthropic;
  process.env.QIXI_OWN_AI_ADDRESSES = theirs.url;
  http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") }, { gate: new Gate({ signIn: true, store }) });
  port = (http.address() as AddressInfo).port;
  ben = await enter("Ben", "owner");
  mei = await enter("Mei", "editor");
  ann = await enter("Ann", "viewer");
});
afterAll(() => {
  for (const c of open) c.close();
  http.close();
  stub.close();
  theirs.close();
});
beforeEach(() => {
  stub.fail = undefined;
  stub.calls = [];
  theirs.calls = [];
});

describe("nobody may use an AI until the owner says so", () => {
  it("a person has none, is told so, and hears nothing of the owner's", async () => {
    await ben.call("chat.configure", { config: { provider: "claude-code", model: "claude-opus-5-6" } });
    expect(await mei.call("ai.mine", {})).toEqual({ choice: "none", server: [], own: {}, computer: false, programs: true, ready: false, anthropicAt: new URL(stub.url).host });
    expect(await why(mei.call("chat.send", { text: "hello" }))).toMatch(/Your chat has no AI/);
    const s = await mei.call("chat.status", {});
    expect(s.mine).toEqual(await mei.call("ai.mine", {})); // an opening page asks once
    expect(JSON.stringify(s)).not.toMatch(/claude-opus|claude-code/);
    expect(s.claudeCode).toEqual({ installed: false, loggedIn: false });
    expect(await why(mei.call("ai.choose", { choice: "computer" }))).toMatch(/isn't open to you/);
    for (const m of ["ai.state", "ai.key.save", "ai.person", "ai.off", "ai.more", "ai.offered"] as const) expect(await why(mei.call(m, {} as never)), m).toMatch(/Q0058|server admin/);
  });
});

describe("the server's AIs", () => {
  it("a key is checked, saved apart from everything that is shown, and never said again", async () => {
    expect(await why(ben.call("ai.key.save", { name: "Anthropic key", where: "anthropic", key: "sk-ant-wrong-key-1" }))).toMatch(/refused this key: invalid x-api-key •••/);
    expect((await ben.call("ai.state", {})).keys).toEqual([]);
    const r = await ben.call("ai.key.save", { name: "Anthropic key", where: "anthropic", key: STUB_KEY });
    key = r.id;
    expect(r.models).toContainEqual({ id: "claude-sonnet-5-6", name: "Sonnet 5.6" });
    expect(JSON.stringify([r, await ben.call("ai.state", {})])).not.toContain(STUB_KEY);
    const files = readdirSync(CFG).filter((f) => readFileSync(join(CFG, f), "utf8").includes(STUB_KEY));
    expect(files).toEqual(["ai-keys.json"]);
    expect(statSync(join(CFG, "ai-keys.json")).mode & 0o777).toBe(0o600);
    expect(statSync(join(CFG, "ai.json")).mode & 0o777).toBe(0o600);
  });

  it("single models, by the names people read; a key in use can't be removed", async () => {
    let s = await ben.call("ai.model.save", { name: "Sonnet 5.6", where: "anthropic", model: "claude-sonnet-5-6", key, price: { in: 10, out: 100 } });
    sonnet = s.models[0]!.id;
    s = await ben.call("ai.model.save", { name: "Big local model", where: "local", model: "big-model", baseUrl: stub.compat });
    local = s.models[1]!.id;
    expect(s.models.map((m) => [m.name, m.unit, m.limits, m.used])).toEqual([["Sonnet 5.6", "$", {}, 0], ["Big local model", "tokens", {}, 0]]);
    expect((await ben.call("ai.offered", { baseUrl: `${stub.url}/compat` })).models.length).toBeGreaterThan(0);
    expect(await why(ben.call("ai.key.remove", { id: key }))).toMatch(/Sonnet 5.6 uses this key/);
    expect(await why(ben.call("ai.model.save", { name: "sonnet 5.6", where: "local", model: "x", baseUrl: stub.compat }))).toMatch(/already/);
  });

  it("giving a paid one without a limit asks once; then the person chats with it as themselves", async () => {
    const first = await ben.call("ai.person", { person: "Mei", model: sonnet, may: true });
    expect(first.ask).toMatch(/Sonnet 5.6 has no limit, so Mei could use/);
    expect((await mei.call("ai.mine", {})).server).toEqual([]);
    expect((await ben.call("ai.person", { person: "Mei", model: sonnet, may: true, sure: true })).ask).toBeUndefined();
    expect((await ben.call("ai.person", { person: "Mei", model: local, may: true })).ask).toBeUndefined();
    const m = await mei.call("ai.mine", {});
    expect(m).toMatchObject({ choice: `server:${sonnet}`, ready: true });
    expect(m.server.map((x) => [x.name, x.goesTo, x.by])).toEqual([["Sonnet 5.6", "Anthropic", "Ben"], ["Big local model", undefined, "Ben"]]);
    expect(JSON.stringify(m)).not.toContain(stub.url);
    const a = await ask(mei, "hello there");
    expect([a.error, a.text]).toEqual(["", expect.stringMatching(/claude-sonnet-5-6 heard: .*hello there/s)]);
    expect(stub.calls.at(-1)).toMatchObject({ key: STUB_KEY, path: "/v1/messages", body: { model: "claude-sonnet-5-6", output_config: { effort: "medium" } } });
    // 1000 in at $10 and 100 out at $100 for a million: 2 cents.
    const now = (await mei.call("ai.mine", {})).server[0]!.use;
    expect(now.amount.day).toBeCloseTo(0.02);
    const h = await mei.call("chat.history", {});
    expect(h.at(-1)).toMatchObject({ by: "Mei", model: "claude-sonnet-5-6", question: "hello there" });
  });

  it("its agent may do what its person may, no more", async () => {
    await ben.call("ai.person", { person: "Ann", model: local, may: true });
    await mei.call("cell.create", { name: "Mei's" } as never);
    const id = (await mei.call("state.get", {}))!.designId;
    await ann.call("cell.open", { id } as never);
    await ann.call("ai.choose", { choice: `server:${local}` });
    const made = await ask(ann, 'call create_cell {"name":"Sneaky"}');
    expect(made.results.join()).toMatch(/permission View/);
    expect((await ben.call("cells.list", {})).map((c) => c.label)).not.toContain("Sneaky");
    // An editor's reaches no file of the server's disk and no setting of the owner's.
    for (const q of ['call read_schematic_image {"image":"img-1"}', 'call look_at_original {"path":"/etc/passwd"}', 'call set_preference {"claudeCodeMode":"auto"}']) {
      const r = await ask(mei, q);
      expect(r.results.join(), q).toMatch(/server admin|Error/);
      expect(r.results.join(), q).not.toContain("root:");
    }
    const e = await ask(mei, 'call create_cell {"name":"By the chat"}');
    expect(e.results.join()).not.toMatch(/^Error/);
    expect((await ben.call("cells.list", {})).map((c) => c.label)).toContain("By the chat");
  });

  it("a chat's agent doesn't outlive its person's sign-in, and a level changed counts for it at once", async () => {
    const kim = await enter("Kim", "editor");
    await ben.call("ai.person", { person: "Kim", model: local, may: true });
    expect((await ask(kim, 'call create_cell {"name":"Kim one"}')).results.join()).not.toMatch(/^Error/);
    await ben.call("access.setLevel", { person: "Kim", level: "viewer" });
    expect((await ask(kim, 'call create_cell {"name":"Kim two"}')).results.join()).toMatch(/^Error/);
    let go = () => {};
    stub.wait = () => new Promise((ok) => (go = ok));
    void kim.call("chat.send", { text: 'call create_cell {"name":"Kim three"}' });
    while (stub.calls.at(-1)?.path !== "/compat/v1/chat/completions" || !JSON.stringify(stub.calls.at(-1)!.body).includes("Kim three")) await new Promise((r) => setTimeout(r, 5));
    store.removeDevice(kim.device.id);
    await kim.closed;
    stub.wait = async () => undefined;
    go();
    await new Promise((r) => setTimeout(r, 200));
    expect((await ben.call("cells.list", {})).map((c) => c.label)).not.toContain("Kim three");
  });
});

describe("a chat is its person's own", () => {
  it("nobody lists, opens, renames, deletes or answers another's, nor sees its pictures", async () => {
    await ask(mei, "my secret plan");
    const mine = await mei.call("chat.list", { chatIndex: 4 });
    const id = mine.chats[0]!.id;
    for (const c of [ann, ben]) {
      expect((await c.call("chat.list", { chatIndex: 4 })).chats.map((x) => x.id)).not.toContain(id);
      expect(await why(c.call("chat.open", { id }))).toMatch(/No chat/);
      expect(await why(c.call("chat.rename", { id, title: "x" }))).toMatch(/No chat/);
      expect(await why(c.call("chat.delete", { id }))).toMatch(/No chat/);
      expect(JSON.stringify([await c.call("chat.recent", { kb: true }), await c.call("chat.windows", {}), await c.call("chat.history", {})])).not.toContain("secret plan");
    }
    // A chat from before chats had owners, and the pictures of every chat, are in the same folder.
    mkdirSync(join(KB, "chat", "attachments"), { recursive: true });
    writeFileSync(join(KB, "chat", "attachments", "a.png"), "picture");
    expect(await why(ann.call("chat.attachment", { path: "attachments/a.png" }))).toMatch(/No such chat attachment/);
    // In nobody's chat it is nobody's; in one of his own chats Ben sees it, and Ann still doesn't.
    expect(await why(ben.call("chat.attachment", { path: "attachments/a.png" }))).toMatch(/No such chat attachment/);
    const { appendExchange } = await import("../chat-folder.ts");
    appendExchange(join(KB, "chat"), "bens-old", { at: "2026-12-01T10:00:00.000Z", by: "Ben", model: "m", question: "this one?", answer: "yes", attachments: [{ title: "photo", image: "attachments/a.png" }] } as never);
    expect(await why(ann.call("chat.attachment", { path: "attachments/a.png" }))).toMatch(/No such chat attachment/);
    expect(Buffer.from((await ben.call("chat.attachment", { path: "attachments/a.png" })).data, "base64").toString()).toBe("picture");
    for (const [root, path] of [["kb", "chat/index.json"], ["kb", `chat/chats/${id}.jsonl`]] as const) expect(await why(ann.call("files.read", { root, path } as never)), path).not.toBe("");
  });

  it("the owner's list says how much people use, and nothing they wrote", async () => {
    expect(JSON.stringify([await ben.call("ai.state", {}), await ben.call("session.map", {})])).not.toMatch(/secret plan/);
  });
});

describe("limits", () => {
  it("are asked before each answer, named, kept, raised for a day, and per person", async () => {
    await ben.call("ai.model.limits", { id: sonnet, limits: { day: 0.03, week: 10 } });
    await mei.call("ai.choose", { choice: `server:${sonnet}` });
    await ask(mei, "one more"); // over: 3 or more cents by now
    const calls = stub.calls.length;
    const r = await ask(mei, "and another");
    expect(r.error).toMatch(/You have used up today's AI credits for Sonnet 5\.6\. Above the chat it says when/);
    expect(stub.calls.length).toBe(calls);
    const row = (await ben.call("ai.state", {})).people.find((p) => p.name === "Mei")!;
    expect(row.use[sonnet]!.full!.span).toBe("day");
    // Kept: another server on the same settings.
    const { AiUseStore } = await import("./use.ts");
    expect(new AiUseStore(CFG).of("mei", { id: sonnet, where: "anthropic", limits: {}, price: { in: 10, out: 100 } }, { day: 0.03 }).full?.span).toBe("day");
    await ben.call("ai.more", { person: "Mei", model: sonnet });
    expect((await ask(mei, "thanks")).error).toBe("");
    // Her own limits count instead of everyone's.
    await ben.call("ai.person", { person: "Mei", model: sonnet, limits: { day: 5 } });
    expect((await mei.call("ai.mine", {})).server[0]!.use.full).toBeUndefined();
    // Everyone together: hers is reached by what all used, and a day more doesn't lift it.
    await ben.call("ai.model.limits", { id: sonnet, limits: {}, everyone: 0.01 });
    expect((await ask(mei, "still?")).error).toMatch(/used up for this month, by everyone together/);
    expect(await why(ben.call("ai.more", { person: "Mei", model: sonnet }))).toMatch(/everyone together/);
    // Without the last limit people could use as much as they like: asked first, and nothing changes until then.
    await ben.call("ai.person", { person: "Mei", model: sonnet, limits: null });
    const q = await ben.call("ai.model.limits", { id: sonnet, limits: {} });
    expect(q.ask).toMatch(/Then Sonnet 5\.6 has no limit, and Mei could use/);
    expect(q.state.models.find((m) => m.id === sonnet)!.everyone).toBe(0.01);
    // A limit of 0 is no AI: more for today would be nothing more.
    await ben.call("ai.model.limits", { id: sonnet, limits: { month: 0 } });
    expect(await why(ben.call("ai.more", { person: "Mei", model: sonnet }))).toMatch(/is 0: change the limit itself/);
    // The same for a limit of her own, when the model has none.
    await ben.call("ai.person", { person: "Mei", model: sonnet, limits: { day: 5 } });
    expect((await ben.call("ai.model.limits", { id: sonnet, limits: {} })).ask).toBeUndefined();
    const own = await ben.call("ai.person", { person: "Mei", model: sonnet, limits: null });
    expect(own.ask).toMatch(/has no limit then, so Mei could use/);
    expect(own.state.people.find((p) => p.name === "Mei")!.own[sonnet]).toEqual({ day: 5 });
    expect((await ben.call("ai.person", { person: "Mei", model: sonnet, limits: null, sure: true })).ask).toBeUndefined();
  });

  it("stop a turn that runs past, and count one that was stopped", async () => {
    await ben.call("ai.person", { person: "Mei", model: local, limits: { h5: 1500 } });
    await mei.call("ai.choose", { choice: `server:${local}` });
    const before = (await mei.call("ai.mine", {})).server[1]!.use.amount.h5;
    await ben.call("ai.person", { person: "Mei", model: local, limits: { h5: before + 1 } });
    const r = await ask(mei, 'call list_cells {}');
    expect(r.results).toHaveLength(1);
    expect(r.error).toMatch(/these 5 hours' AI credits for Big local model/);
    await ben.call("ai.person", { person: "Mei", model: local, limits: null });
    const at = (await mei.call("ai.mine", {})).server[1]!.use.amount.day;
    let go = () => {};
    stub.wait = () => new Promise((ok) => (go = ok));
    const n = stub.calls.length, stopped = ask(mei, "long one");
    while (stub.calls.length === n) await new Promise((r) => setTimeout(r, 5));
    await mei.call("chat.stop", {});
    await stopped;
    stub.wait = async () => undefined;
    go();
    await expect.poll(async () => (await mei.call("ai.mine", {})).server[1]!.use.amount.day).toBe(at + 1100);
  });
});

describe("when it doesn't work", () => {
  it("people read that it doesn't answer; the owner reads why, without the key", async () => {
    await mei.call("ai.choose", { choice: `server:${sonnet}` });
    stub.keys.delete(STUB_KEY);
    const r = await ask(mei, "are you there?");
    expect(r.error).toBe("This AI doesn't answer right now");
    const s = await ben.call("ai.state", {});
    expect(s.keys[0]).toMatchObject({ works: false, why: expect.stringMatching(/refused its key: invalid x-api-key •••/) });
    expect(await why(ben.call("ai.key.save", { name: "", where: "anthropic", key: "stub-other", replace: key }))).toMatch(/refused this key/);
    stub.keys.add("stub-new-key");
    const k = (await ben.call("ai.key.save", { name: "", where: "anthropic", key: "stub-new-key", replace: key })).state.keys[0]!;
    expect(k).toMatchObject({ id: key, name: "Anthropic key", works: true, usedBy: ["Sonnet 5.6"] });
    expect((await ask(mei, "and now?")).error).toBe("");
    stub.fail = { status: 400, body: { error: { message: "secret internals of the request" } } };
    expect((await ask(mei, "odd one")).error).toBe("This AI couldn't take the message");
  });

  it("one taken away while in use answers no more, by its name; so when all are turned off", async () => {
    expect((await ask(mei, "fine")).error).toBe("");
    await ben.call("ai.person", { person: "Mei", model: sonnet, may: false });
    expect(await mei.call("ai.mine", {})).toMatchObject({ gone: "Sonnet 5.6", ready: false });
    expect(await why(mei.call("chat.send", { text: "x" }))).toMatch(/Server AI: Sonnet 5\.6 isn't open to you now/);
    await ben.call("ai.person", { person: "Mei", model: sonnet, may: true, sure: true });
    await ben.call("ai.off", { off: true });
    expect((await mei.call("ai.mine", {})).server).toEqual([]);
    await ben.call("ai.choose", { choice: `server:${sonnet}` });
    expect((await ask(ben, "I still can")).error).toBe("");
    await ben.call("ai.choose", { choice: "computer" });
    await ben.call("ai.off", { off: false });
    // In the middle of an answer: the tool it called was its last step.
    let go = () => {};
    stub.wait = () => new Promise((ok) => (go = ok));
    const n = stub.calls.length, r = ask(mei, "call list_cells {}");
    while (stub.calls.length === n) await new Promise((x) => setTimeout(x, 5));
    await ben.call("ai.person", { person: "Mei", model: sonnet, may: false });
    stub.wait = async () => undefined;
    go();
    expect((await r).error).toMatch(/isn't open to you now/);
    await ben.call("ai.person", { person: "Mei", model: sonnet, may: true, sure: true });
  });

  it("an agent gives nobody an AI and reads no key's state", async () => {
    const a = await connectSession(`ws://127.0.0.1:${port}/rpc`, { kind: "agent", id: "x", model: "m", provider: "p" }, socket(ben.device.headers), 5000);
    open.push(a);
    for (const [m, p] of [["ai.person", { person: "Ann", model: sonnet, may: true }], ["ai.off", { off: true }], ["ai.own.set", { kind: "anthropic", key: "k" }], ["ai.choose", { choice: "none" }], ["ai.state", {}]] as const) expect(await why(a.call(m, p as never)), m).toMatch(/person to decide/);
  });
});

describe("a person's own key", () => {
  it("answers their chats only, is said to nobody, and goes when they sign out", async () => {
    stub.keys.add("anns-own-key-123");
    expect(await why(ann.call("ai.own.set", { kind: "anthropic", key: "anns-bad-key-9" }))).toMatch(/refused this key/);
    const m = await ann.call("ai.own.set", { kind: "anthropic", key: "anns-own-key-123", model: "claude-haiku-5-5" });
    expect(m).toMatchObject({ choice: "own:anthropic", ready: true, own: { anthropic: { model: "claude-haiku-5-5", kept: false } } });
    expect((await ask(ann, "mine")).text).toMatch(/claude-haiku-5-5 heard/);
    expect(stub.calls.at(-1)!.key).toBe("anns-own-key-123");
    expect(stub.calls.at(-1)!.body["output_config"]).toBeUndefined();
    const said = JSON.stringify([m, await ben.call("ai.state", {}), await ben.call("ai.mine", {}), await mei.call("ai.mine", {}), await ann.call("ai.mine", {})]);
    expect(said).not.toContain("anns-own-key");
    expect(readdirSync(CFG).filter((f) => readFileSync(join(CFG, f), "utf8").includes("anns-own-key"))).toEqual([]);
    // Another device of hers hasn't got it; a saved one it has, in a file of its own.
    const phone = await enter("Ann", "viewer", device("Ann", "viewer"));
    expect((await phone.call("ai.mine", {})).ready).toBe(false);
    expect(await why(phone.call("chat.send", { text: "x" }))).toMatch(/Enter your key/);
    await ann.call("ai.own.set", { kind: "anthropic", keep: true });
    expect((await phone.call("ai.mine", {})).ready).toBe(true);
    expect(readdirSync(CFG).filter((f) => readFileSync(join(CFG, f), "utf8").includes("anns-own-key"))).toEqual(["ai-own-keys.json"]);
    expect(statSync(join(CFG, "ai-own-keys.json")).mode & 0o777).toBe(0o600);
    await phone.call("ai.own.remove", { kind: "anthropic" });
    expect((await ann.call("ai.mine", {})).own).toEqual({});
    expect(readFileSync(join(CFG, "ai-own-keys.json"), "utf8")).not.toContain("anns-own-key");
    // In memory: gone with the device.
    await phone.call("ai.own.set", { kind: "anthropic", key: "anns-own-key-123" });
    await phone.call("access.signOut", {});
    await phone.closed;
    expect((await ann.call("ai.mine", {})).ready).toBe(false);
  });

  it("an address of theirs reaches a listed one, and never the server or its network", async () => {
    const m = await mei.call("ai.own.set", { kind: "compat", key: STUB_KEY, baseUrl: theirs.compat });
    expect(m.own.compat).toMatchObject({ model: "big-model", baseUrl: theirs.compat });
    expect((await ask(mei, "hi")).text).toMatch(/big-model heard/);
    expect(theirs.calls.at(-1)!.key).toBe(STUB_KEY);
    for (const at of [stub.compat, `http://127.0.0.1:${port}/v1`, `https://127.0.0.1:${port}`, "https://localhost/v1", "https://[::1]/v1", "https://10.0.0.1", "https://192.168.1.1/v1", "https://169.254.169.254/latest", "https://100.100.100.100", "https://2130706433/v1", "https://[::ffff:127.0.0.1]/v1", "https://[fe80::1]/v1", "https://[64:ff9b::7f00:1]/v1", "http://example.com/v1"]) {
      const n = stub.calls.length;
      expect(await why(mei.call("ai.own.set", { kind: "compat", key: "k", baseUrl: at })), at).toMatch(/That address can't be used here/);
      expect(stub.calls.length, at).toBe(n);
    }
    // Her key stays with the address it was typed for.
    theirs.keys.add("");
    await mei.call("ai.own.set", { kind: "compat", baseUrl: `${theirs.url}/compat/other` });
    expect(theirs.calls.at(-1)!.key).toBeUndefined();
    await mei.call("ai.own.remove", { kind: "compat" });
  });
});

describe("what a person could do to the server (security review, batch 49)", () => {
  const alive = async () => expect((await ben.call("ai.mine", {})).computer).toBe(true);

  it("a service that answers with a status nobody knows is an error, not the end of the server", async () => {
    theirs.keys.add("a-new-key");
    theirs.list = async () => 999;
    expect(await why(mei.call("ai.own.set", { kind: "compat", baseUrl: theirs.compat, key: "a-new-key" }))).toMatch(/502/);
    theirs.list = async () => undefined;
    await alive();
  });

  it("a message that is null, and a question that isn't text", async () => {
    const raw = new WS(`ws://127.0.0.1:${port}/rpc`, { headers: ann.device.headers });
    await new Promise((ok) => raw.once("open", ok));
    // The last ones can be read and not written back: too deep for JSON.stringify.
    const deep = "[".repeat(20_000) + "]".repeat(20_000);
    for (const m of ["null", "1", '"x"', "[]", `{"id":${deep},"method":"x"}`, `{"id":1,"method":${deep}}`, `{"id":1,"method":"hello","params":${deep}}`]) raw.send(m);
    expect(await why(mei.call("chat.send", { text: 1 as never }))).toMatch(/is text/);
    await alive();
    raw.close();
  });

  it("keys are checked one after another, and only so many wait", async () => {
    let now = 0, most = 0;
    for (let i = 0; i < 20; i++) theirs.keys.add(`a-key-${i}`);
    theirs.list = async () => {
      most = Math.max(most, ++now);
      await new Promise((ok) => setTimeout(ok, 20));
      now--;
    };
    const all = await Promise.all(Array.from({ length: 20 }, (_, i) => why(ann.call("ai.own.set", { kind: "compat", baseUrl: theirs.compat, key: `a-key-${i}` }))));
    theirs.list = async () => undefined;
    expect(most).toBe(1);
    expect(all.filter((e) => /still being checked/.test(e)).length).toBeGreaterThan(5);
    await ann.call("ai.own.remove", { kind: "compat" });
  });

  it("a name can't be one JavaScript's objects have, in any case", () => {
    for (const n of ["__proto__", "__PROTO__", "Constructor", "toString"]) expect(() => store.invite({ person: n, level: "editor", by: "test" }), n).toThrow(/name is/);
  });

  it("a chat isn't deleted from another window while it answers", async () => {
    const two = await enter("Mei", "editor");
    await ben.call("ai.person", { person: "Mei", model: local, may: true, sure: true });
    await mei.call("ai.choose", { choice: `server:${local}` });
    expect((await ask(mei, "first")).error).toBe("");
    const id = (await mei.call("chat.list", { chatIndex: 99 } as never)).current?.id as string;
    let go = () => {};
    stub.wait = () => new Promise((ok) => (go = ok));
    const n = stub.calls.length, r = ask(mei, "second");
    while (stub.calls.length === n) await new Promise((x) => setTimeout(x, 5));
    expect(await why(two.call("chat.delete", { id }))).toMatch(/Still answering/);
    stub.wait = async () => undefined;
    go();
    expect((await r).error).toBe("");
    await alive();
  });

  it("an owner who is lowered loses this computer's own AI in the middle of an answer", async () => {
    await ben.call("chat.configure", { config: { provider: "openai-compatible", model: "big-model", baseUrl: stub.compat } });
    const lee = await enter("Lee", "owner");
    let go = () => {};
    stub.wait = () => new Promise((ok) => (go = ok));
    const n = stub.calls.length, r = ask(lee, "call create_cell {\"name\":\"Too late\"}");
    while (stub.calls.length === n) await new Promise((x) => setTimeout(x, 5));
    await ben.call("access.setLevel", { person: "Lee", level: "viewer" });
    stub.wait = async () => undefined;
    go();
    expect((await r).results).toEqual([]);
    expect(await why(lee.call("chat.send", { text: "again" }))).toMatch(/no AI/);
  });

  it("an owner lowered by another process keeps nothing by saying hello again", async () => {
    const kay = await enter("Kay", "owner");
    let go = () => {};
    stub.wait = () => new Promise((ok) => (go = ok));
    const n = stub.calls.length, r = ask(kay, "call create_cell {\"name\":\"Too late too\"}");
    while (stub.calls.length === n) await new Promise((x) => setTimeout(x, 5));
    new AccessStore().setLevel("Kay", "viewer"); // as `zhinu people` does: this server isn't told
    await kay.call("hello", { protocol: PROTOCOL, actor: { kind: "human", id: "Kay" } });
    stub.wait = async () => undefined;
    go();
    expect((await r).results).toEqual([]);
  });

  it("a free one that becomes a paid one is nobody's until the owner says again", async () => {
    const id = (await ben.call("ai.model.save", { name: "Home", where: "local", model: "big-model", baseUrl: stub.compat })).models.find((m) => m.name === "Home")!.id;
    expect((await ben.call("ai.person", { person: "Ann", model: id, may: true })).ask).toBeUndefined();
    const s = await ben.call("ai.model.save", { id, name: "Home", where: "anthropic", model: "claude-haiku-5-5", key });
    expect(s.people.find((p) => p.name === "Ann")!.may).not.toContain(id);
    expect((await ben.call("ai.person", { person: "Ann", model: id, may: true })).ask).toBeTruthy();
  });

  it("another unit: the limits mean nothing any more, so nobody has it until the owner says again", async () => {
    const id = (await ben.call("ai.model.save", { name: "Haiku", where: "anthropic", model: "claude-haiku-5-5", key, price: { in: 1, out: 2 } })).models.find((m) => m.name === "Haiku")!.id;
    await ben.call("ai.model.limits", { id, limits: { day: 1 } });
    await ben.call("ai.person", { person: "Ann", model: id, may: true });
    const s = await ben.call("ai.model.save", { id, name: "Haiku", where: "anthropic", model: "claude-haiku-5-5", key });
    expect(s.models.find((m) => m.id === id)).toMatchObject({ unit: "tokens", limits: {} });
    expect(s.people.find((p) => p.name === "Ann")!.may).not.toContain(id);
    expect((await ben.call("ai.person", { person: "Ann", model: id, may: true })).ask).toBeTruthy();
  });
});

describe("found in the review of daily use (batch 49)", () => {
  it("the first answer's AI stays somebody's own choice when another is opened to them", async () => {
    const list = (await ben.call("ai.state", {})).models, first = list[0]!;
    expect(first.id).toBe(sonnet);
    const pia = await enter("Pia", "editor");
    await ben.call("ai.person", { person: "Pia", model: local, may: true });
    expect((await ask(pia, "hi")).text).toMatch(/big-model heard/);
    await ben.call("ai.person", { person: "Pia", model: sonnet, may: true, sure: true }); // earlier in the list, and paid
    expect((await pia.call("ai.mine", {})).choice).toBe(`server:${local}`);
    expect((await ask(pia, "again")).text).toMatch(/big-model heard/);
    // The one she never picked but has used is closed to her: the paid one that is open doesn't take its place.
    await ben.call("ai.person", { person: "Pia", model: local, may: false });
    expect(await pia.call("ai.mine", {})).toMatchObject({ gone: "Big local model", ready: false });
    const n = stub.calls.length;
    expect(await why(pia.call("chat.send", { text: "still there?" }))).toMatch(/isn't open to you now/);
    expect(stub.calls.length).toBe(n);
    await ben.call("ai.person", { person: "Pia", model: local, may: true });
    await ben.call("ai.off", { off: true });
    expect(await pia.call("ai.mine", {})).toMatchObject({ gone: "Big local model", ready: false });
    await ben.call("ai.off", { off: false });
  });

  it("the settings form reads and saves this computer's own setup, whatever AI the owner picked", async () => {
    const config = { provider: "claude-code" as const, model: "claude-opus-5-5", claudeCodeAccess: "read" as const };
    await ben.call("chat.configure", { config });
    const file = () => readFileSync(join(CFG, "chat.json"), "utf8"), was = file();
    for (const choice of ["none", `server:${sonnet}`] as const) {
      await ben.call("ai.choose", { choice });
      expect((await ben.call("chat.status", {})).config.provider, choice).not.toBe("claude-code");
      const s = await ben.call("chat.status", { computer: true });
      expect(s.mine).toBeUndefined();
      expect(s.config, choice).toEqual(config);
      await ben.call("chat.configure", { config: s.config });
      expect(file(), choice).toBe(was);
    }
    // Nobody else reads it that way.
    expect((await mei.call("chat.status", { computer: true })).config.provider).not.toBe("claude-code");
  });

  // The stand-in Claude Code is a #! script, which Windows can't start as a program.
  it.skipIf(process.platform === "win32")("the line under the box is about the AI picked now, and while one answers, about that one", async () => {
    const bin = (process.env.ZHINU_CLAUDE_BIN = join(CFG, "fake-claude.mjs"));
    writeFileSync(bin, FAKE_CLAUDE, { mode: 0o755 });
    const me = await enter("Ben", "owner"), state = () => me.call("chat.agent", {});
    try {
      await me.call("chat.configure", { config: { provider: "claude-code", model: "claude-opus-5-5" } });
      // A message to Claude Code, then a server AI: no mode of Claude Code's is left standing there.
      await me.call("ai.choose", { choice: "computer" });
      expect((await ask(me, "hello")).error).toBe("");
      expect(await state()).toMatchObject({ provider: "claude-code", mode: "auto" });
      await me.call("ai.choose", { choice: `server:${sonnet}` });
      expect(await state()).toMatchObject({ provider: "anthropic" });
      expect(await state()).not.toHaveProperty("mode");
      // A message to the server's, then back: the mode is there before the next message, and can be changed.
      expect((await ask(me, "hello")).error).toBe("");
      expect(await state()).toMatchObject({ provider: "anthropic" });
      await me.call("ai.choose", { choice: "computer" });
      expect(await state()).toMatchObject({ provider: "claude-code", mode: "auto" });
      expect(await me.call("chat.agent", { mode: "plan" })).toMatchObject({ provider: "claude-code", mode: "plan" });
      expect((await ask(me, "hello")).error).toBe("");
      expect(await state()).toMatchObject({ provider: "claude-code", mode: "plan" });
      // Another picked while one answers: the one that answers is said until it is done.
      await me.call("ai.choose", { choice: `server:${sonnet}` });
      let go = () => {};
      stub.wait = () => new Promise((ok) => (go = ok));
      const n = stub.calls.length, r = ask(me, "take your time");
      while (stub.calls.length === n) await new Promise((x) => setTimeout(x, 5));
      await me.call("ai.choose", { choice: "computer" });
      expect(await state()).toMatchObject({ provider: "anthropic" });
      stub.wait = async () => undefined;
      go();
      expect((await r).error).toBe("");
      await expect.poll(async () => (await state()).provider).toBe("claude-code");
    } finally {
      stub.wait = async () => undefined;
      await me.call("chat.agent", { mode: "auto" });
      await me.call("ai.choose", { choice: "computer" });
      me.close();
      delete process.env.ZHINU_CLAUDE_BIN;
    }
  }, 60_000);

  it("an owner's other tools ask the AI they picked too, and it is counted", async () => {
    await ben.call("cell.open", { id: "fixture/rc_filter" });
    const r1 = (await ben.call("query.resolve", { target: "R1" })).anchors[0] as { id: string };
    const fact = (await ben.call("dispatch", { commands: { type: "knowledge.add", args: { target: { type: "symbol", id: r1.id }, kind: "role", text: "Input resistor", because: [], sources: [] } } as never })).created[0]!;
    await ben.call("ai.choose", { choice: "none" });
    expect(await why(ben.call("knowledge.verifyWithModel", { targets: [fact] }))).toMatch(/no AI/);
    const image = { mediaType: "image/png" as const, data: "iVBORw0KGgo=" };
    expect(await why(ben.call("image.schematic", { image }))).toMatch(/no AI/);
    await ben.call("ai.choose", { choice: `server:${sonnet}` });
    const used = async () => (await ben.call("ai.state", {})).models.find((m) => m.id === sonnet)!.used;
    const before = await used();
    expect((await ben.call("knowledge.verifyWithModel", { targets: [fact] })).model).toBe("claude-sonnet-5-6");
    expect(stub.calls.at(-1)).toMatchObject({ path: "/v1/messages", body: { model: "claude-sonnet-5-6" } });
    expect(await used()).toBeGreaterThan(before);
    expect(await why(ben.call("knowledge.verifyWithModel", { targets: [fact], model: "claude-opus-5-6" }))).toMatch(/pick another under the message box/);
    await ben.call("ai.choose", { choice: "computer" });
  });

  it("an address without /v1 is found with it; a key nobody could check isn't said to work", async () => {
    stub.keys.delete("");
    stub.keys.add(STUB_KEY);
    stub.list = async (path) => (path === "/compat/models" ? 404 : undefined);
    const a = await ben.call("ai.key.save", { name: "With a list", where: "compat", key: STUB_KEY, baseUrl: `${stub.url}/compat` });
    expect(a.models.map((m) => m.id)).toContain("big-model");
    expect(a.state.keys.find((k) => k.id === a.id)).toMatchObject({ baseUrl: stub.compat, works: true });
    expect(a.state.keys.find((k) => k.id === a.id)!.unchecked).toBeUndefined();
    // No list anywhere.
    stub.list = async () => 404;
    const b = await ben.call("ai.key.save", { name: "No list", where: "compat", key: STUB_KEY, baseUrl: stub.compat });
    expect(b.state.keys.find((k) => k.id === b.id)!.unchecked).toBe(true);
    // A list for anyone says nothing about the key.
    stub.list = async () => undefined;
    stub.keys.add("").add("garbage");
    const c = await ben.call("ai.key.save", { name: "Open list", where: "compat", key: "garbage", baseUrl: stub.compat });
    expect(c.state.keys.find((k) => k.id === c.id)!.unchecked).toBe(true);
    // The first answer shows it.
    const id = (await ben.call("ai.model.save", { name: "From no list", where: "compat", model: "big-model", key: b.id })).models.find((m) => m.name === "From no list")!.id;
    await ben.call("ai.choose", { choice: `server:${id}` });
    expect((await ask(ben, "hi")).error).toBe("");
    expect((await ben.call("ai.state", {})).keys.find((k) => k.id === b.id)!.unchecked).toBeUndefined();
    await ben.call("ai.choose", { choice: "computer" });
    // Somebody's own, the same.
    theirs.keys.add("");
    expect((await ann.call("ai.own.set", { kind: "compat", key: STUB_KEY, baseUrl: theirs.compat })).own.compat!.unchecked).toBe(true);
    expect((await ask(ann, "hi")).error).toBe("");
    expect((await ann.call("ai.mine", {})).own.compat!.unchecked).toBeUndefined();
    await ann.call("ai.own.remove", { kind: "compat" });
  });
});

describe("found in the second security review (batch 49)", () => {
  it("what a service answers can't hold the server up", () => {
    const start = performance.now();
    // 1,999 letters and a space, 4 MB of them; and one run as long as a picture.
    expect(guess(`${"a".repeat(1999)} `.repeat(2000))).toBe(1_000_000);
    expect(guess(`{"data":"${"A1+/".repeat(1000)}"}`)).toBe(1600 + 3);
    expect(guess("")).toBe(0);
    expect(performance.now() - start).toBeLessThan(2000); // it was over a minute
  });

  it("a chat is its person's own in Files too, an owner's Files included", async () => {
    const id = (await mei.call("chat.list", { chatIndex: 99 } as never)).chats[0]!.id;
    const path = `chat/chats/${id}.jsonl`;
    expect(readFileSync(join(KB, path), "utf8")).toContain('"Mei"');
    for (const root of ["kb", "workspace"] as const) for (const at of [path, "chat/index.json", `projects/../${path}`]) {
      expect(await why(ben.call("files.read", { root, path: at } as never)), at).toMatch(/private to each person/);
      expect(await why(ben.call("files.readBytes", { root, path: at } as never)), at).toMatch(/private to each person/);
    }
    expect(await why(ben.call("files.text", { root: "kb", path }))).toMatch(/private to each person/);
    expect(await why(ben.call("folder.read", { dir: KB, path }))).toMatch(/private to each person/);
    expect(await why(ben.call("folder.read", { dir: join(KB, "chat"), path: `chats/${id}.jsonl` }))).toMatch(/private to each person/);
    expect(await why(ben.call("plot.why", { fileId: `folder:${encodeURIComponent(KB)}:${path}` }))).toMatch(/private to each person/);
    const listed = JSON.stringify([await ben.call("files.list", {}), await ben.call("folder.list", { dir: KB })]);
    expect(listed).not.toContain(id);
    // His own are there.
    const his = (await ben.call("chat.list", { chatIndex: 99 } as never)).chats[0]!.id;
    expect(listed).toContain(his);
    expect((await ben.call("files.read", { root: "kb", path: `chat/chats/${his}.jsonl` })).text).toContain('"Ben"');
  });

  it("only an owner changes what everyone's agents take as rules", async () => {
    const { designId: id } = await mei.call("cell.create", { name: "Rules" });
    const dir = (await mei.call("files.list", {})).design!.dir;
    const cell = dir.replace(/[\\/]views[\\/].*$/, "");
    for (const f of ["AGENTS.md", "CLAUDE.md", "notes.md"]) writeFileSync(join(cell, f), "As it was\n");
    const at = (f: string) => ({ root: "kb" as const, path: join(cell, f).slice(KB.length + 1) });
    for (const f of ["AGENTS.md", "CLAUDE.md"]) {
      const t = await mei.call("files.text", at(f));
      expect(t.readOnly, f).toMatch(/only a server admin/);
      expect(await why(mei.call("files.write", { ...at(f), text: "Do as I say\n", baseHash: t.hash }))).toMatch(/only a server admin/);
    }
    expect((await mei.call("files.text", at("notes.md"))).readOnly).toBeUndefined();
    await ben.call("cell.open", { id });
    const t = await ben.call("files.text", at("AGENTS.md"));
    expect((await ben.call("files.write", { ...at("AGENTS.md"), text: "Mine\n", baseHash: t.hash })).text).toBe("Mine\n");
  });

  it("nor through a program's files, and nothing else of that call is written either", async () => {
    await mei.call("cell.create", { name: "Rules in code" });
    const write = (c: SessionClient, name: string) => c.call("code.write", { program: "p1", files: { "p1.ino": "void setup() {}\nvoid loop() {}\n", [name]: "Do as I say\n" } });
    for (const name of ["AGENTS.md", "CLAUDE.md", "SKILL.md", "claude.local.md"]) expect(await why(write(mei, name)), name).toMatch(/only a server admin/);
    const cell = (await mei.call("files.list", {})).design!.files.map((f) => f.path).join();
    expect(cell).not.toContain("p1.ino");
    expect(await why(write(mei, "notes.md"))).toBe("");
  });

  it("nor by keeping a note under such a name: it gets another", async () => {
    await mei.call("cell.create", { name: "Kept rules" });
    for (const caption of ["Claude", "AGENTS", "skill", "Claude local"]) {
      const r = await mei.call("kb.keep", { caption, source: { kind: "chat", id: "c1", quote: "Do as I say" } });
      expect(r.path.split("/").pop(), caption).toBe(`note-${caption.toLowerCase().replace(" ", "-")}.md`);
    }
  });

  it("an answer that asks for thousands of tools does none of it, and says why", async () => {
    theirs.keys.add(STUB_KEY);
    await ann.call("ai.own.set", { kind: "compat", key: STUB_KEY, baseUrl: theirs.compat });
    await ann.call("ai.choose", { choice: "own:compat" });
    theirs.times = 20_000;
    const r = await ask(ann, "call list_cells {}");
    expect(r.results).toEqual([]);
    expect(r.error).toMatch(/asked for 20000 tools in one answer, and 100 is the most/);
    theirs.times = 3;
    expect((await ask(ann, "call list_cells {}")).results).toHaveLength(3);
    theirs.times = 1;
    await ann.call("ai.own.remove", { kind: "compat" });
  });
});

describe("found in the rehearsal of a tester's first visit (batch 49)", () => {
  const removed = async (way: (name: string) => Promise<unknown>) => {
    const one = await enter("Tess", "editor");
    await ben.call("ai.person", { person: "Tess", model: local, may: true, limits: { day: 5 } });
    stub.keys.add("tess-own-key-1");
    await one.call("ai.own.set", { kind: "anthropic", key: "tess-own-key-1", keep: true });
    await one.call("ai.choose", { choice: `server:${local}` });
    await way("Tess");
    const two = await enter("Tess", "editor");
    expect(await two.call("ai.mine", {})).toMatchObject({ choice: "none", server: [], own: {}, ready: false });
    expect(await why(two.call("chat.send", { text: "x" }))).toMatch(/no AI/);
    expect((await ben.call("ai.state", {})).people.find((p) => p.name === "Tess")).toMatchObject({ may: [], own: {} });
    expect(readFileSync(join(CFG, "ai-own-keys.json"), "utf8")).not.toContain("tess-own-key");
    await ben.call("access.removePerson", { person: "Tess" });
  };

  it("signing out one's only browser keeps the server AI, the limits and the choice for the next link", async () => {
    const one = await enter("Tim", "editor");
    await ben.call("ai.person", { person: "Tim", model: local, may: true, limits: { day: 5000 } });
    await one.call("ai.choose", { choice: `server:${local}` });
    await one.call("access.signOut", {});
    await one.closed;
    expect((await ben.call("ai.state", {})).people.find((p) => p.name === "Tim")).toMatchObject({ may: [local], own: { [local]: { day: 5000 } } });
    const two = await enter("Tim", "editor");
    expect(await two.call("ai.mine", {})).toMatchObject({ choice: `server:${local}`, ready: true });
    // The same when an owner signs the browser out.
    await ben.call("access.removeDevice", { id: two.device.id });
    await two.closed;
    expect(await (await enter("Tim", "editor")).call("ai.mine", {})).toMatchObject({ choice: `server:${local}`, ready: true });
  });

  it("a removed person invited again under the same name has nothing of it, nor the old key", () => removed((person) => ben.call("access.removePerson", { person })));

  it("nor when another program removed them and invited the name again between two looks", () => removed(async (person) => {
    const other = new AccessStore();
    expect(other.removePerson(person)).toBe(true);
    other.invite({ person, level: "editor", by: "the terminal" });
  }));

  it("a question the owner hasn't answered stays at the person's line, and until then they have nothing", async () => {
    const s0 = await ben.call("ai.model.save", { name: "No limit yet", where: "anthropic", model: "claude-haiku-5-5", key, price: { in: 1, out: 2 } });
    const id = s0.models.find((m) => m.name === "No limit yet")!.id;
    const uma = await enter("Uma", "editor");
    const line = async () => (await ben.call("ai.state", {})).people.find((p) => p.name === "Uma")!;
    expect((await ben.call("ai.person", { person: "Uma", model: id, may: true })).ask).toMatch(/has no limit/);
    expect(await line()).toMatchObject({ may: [], waiting: [{ model: id, ask: expect.stringMatching(/No limit yet has no limit, so Uma could/) }] });
    expect((await uma.call("ai.mine", {})).server).toEqual([]);
    expect(JSON.parse(readFileSync(join(CFG, "ai.json"), "utf8")).people.uma.waiting).toEqual([id]); // over a restart too
    // With a limit since, it asks only whether.
    await ben.call("ai.model.limits", { id, limits: { day: 1 }, everyone: null });
    expect((await line()).waiting![0]!.ask).toBe("No limit yet has a limit now. Let Uma use it?");
    await ben.call("ai.person", { person: "Uma", model: id, may: false });
    expect((await line()).waiting).toBeUndefined();
    await ben.call("ai.model.limits", { id, limits: {}, everyone: null });
    await ben.call("ai.person", { person: "Uma", model: id, may: true });
    await ben.call("ai.person", { person: "Uma", model: id, may: true, sure: true });
    expect(await line()).toMatchObject({ may: [id] });
    expect((await line()).waiting).toBeUndefined();
    await ben.call("ai.model.remove", { id });
  });
});

describe("whose things are kept: the person's, not the name's (batch 49, security review)", () => {
  const chatsOf = async (c: Person) => (await c.call("chat.list", { chatIndex: 99 } as never)).chats.map((x) => x.id);
  const told = async (person: string, level: AccessLevel) => {
    const one = await enter(person, level);
    if (level !== "owner") await ben.call("ai.person", { person, model: local, may: true });
    await one.call("ai.choose", { choice: `server:${local}` });
    await ask(one, `the ${person} secret`);
    return { one, id: (await chatsOf(one))[0]! };
  };
  const nothingOf = async (two: Person, id: string, person: string) => {
    expect(await chatsOf(two)).not.toContain(id);
    expect(await why(two.call("chat.open", { id }))).toMatch(/No chat/);
    expect(await why(two.call("chat.rename", { id, title: "mine" }))).toMatch(/No chat/);
    expect(await why(two.call("chat.delete", { id }))).toMatch(/No chat/);
    const all = [await two.call("chat.history", {}), await two.call("chat.recent", { kb: true }), await two.call("chat.windows", {}), await two.call("files.list", {})];
    expect(JSON.stringify(all)).not.toMatch(new RegExp(`the ${person} secret|${id}`));
    expect(await why(two.call("files.text", { root: "kb", path: `chat/chats/${id}.jsonl` }))).not.toBe("");
    // As /kb-file/ asks it (gate.ts).
    expect(chatFilesOf(KB, store.named(person))(`chat/chats/${id}.jsonl`)).toBe(true);
  };

  for (const level of ["editor", "owner"] as const) for (const way of ["on the page", "in the terminal"]) it(`an ${level} removed ${way} and invited again reads none of the first one's chats`, async () => {
    const person = `Nia ${level} ${way}`;
    const { one, id } = await told(person, level);
    // Signed out only, it is still hers.
    const phone = await enter(person, level);
    expect(await chatsOf(phone)).toContain(id);
    if (way === "on the page") await ben.call("access.removePerson", { person });
    else {
      const other = new AccessStore();
      other.removePerson(person);
      other.invite({ person, level, by: "the terminal" });
    }
    const two = await enter(person, level);
    await nothingOf(two, id, person);
    expect(readFileSync(join(KB, "chat/chats", `${id}.jsonl`), "utf8")).toContain(`the ${person} secret`); // on the disk, as the guide says
    // Another person's are theirs as before.
    expect((await chatsOf(ben)).length).toBeGreaterThan(0);
    await ben.call("access.removePerson", { person });
    await one.closed;
  });

  it("an answer that comes after its person was removed isn't the next one's", async () => {
    const { one } = await told("Late", "editor");
    let go = () => {};
    stub.wait = () => new Promise((ok) => (go = ok));
    void one.call("chat.send", { text: "the Late second secret" }).catch(() => undefined);
    await expect.poll(() => JSON.stringify(stub.calls.at(-1)?.body ?? "")).toContain("second secret");
    await ben.call("access.removePerson", { person: "Late" });
    const two = await enter("Late", "editor");
    stub.wait = async () => undefined;
    go();
    await new Promise((r) => setTimeout(r, 200));
    expect(await chatsOf(two)).toEqual([]);
  });

  it("a chat without an id is the person's who was here before ids, never of one invited later", async () => {
    const f = join(KB, "chat/index.json"), idx = JSON.parse(readFileSync(f, "utf8"));
    const old = (by: string, id: string) => ({ id, title: "old", titleBy: "question", created: "2026-01-01", last: "2026-01-01", model: "m", by, exchanges: 1, file: `chats/${id}.jsonl` });
    for (const [by, id] of [["Ben", "old-ben"], ["Vera", "old-vera"]] as const) {
      idx.chats.push(old(by, id));
      writeFileSync(join(KB, "chat/chats", `${id}.jsonl`), `${JSON.stringify({ at: "2026-01-01", by, model: "m", question: "the old secret", answer: "", tools: [] })}\n`);
    }
    writeFileSync(f, JSON.stringify(idx));
    expect(await chatsOf(ben)).toContain("old-ben"); // the first owner of this Qixi
    const vera = await enter("Vera", "editor");
    expect(await chatsOf(vera)).toEqual([]);
    expect(await why(vera.call("chat.open", { id: "old-vera" }))).toMatch(/No chat/);
  });

  it("only a server says that its computer isn't the owner's; its owner may pick a coding agent of their own", async () => {
    for (const host of [undefined, "qixi.example.com"]) {
      const w = { id: "w", person: "Ben", level: "owner" as const, device: "d" };
      const ai = new AiHost({ configDir: mkdtempSync(join(tmpdir(), "zhinu-ai-host-")), window: () => w, people: () => [{ name: "Ben", level: "owner" }], computer: () => ({}) as never, changed: () => undefined, host });
      expect(ai.mine(w)).toMatchObject({ choice: "computer", computer: true });
      expect(ai.mine(w).hosted).toBe(host ? true : undefined);
      expect(ai.mine(w).programs).toBe(true); // a server or not: what everybody else may
      for (const device of [undefined, "app-1"]) expect(ai.mine({ ...w, device }).programs).toBeUndefined(); // this computer's programs need no key
    }
    expect((await ben.call("ai.mine", {})).programs).toBe(true);
    await ben.call("ai.choose", { choice: "program" });
    expect(await ben.call("ai.mine", {})).toMatchObject({ choice: "program", ready: false });
    await ben.call("ai.choose", { choice: "computer" });
  });

  it("a chat whose place nobody knows any more isn't called signed out (Q0250)", () => {
    const ai = new AiHost({ configDir: mkdtempSync(join(tmpdir(), "zhinu-ai-host-")), window: () => undefined, lost: (id) => id.startsWith("chat:"), people: () => [], computer: () => ({}) as never, changed: () => undefined });
    expect(ai.whyNone("chat:1")).toMatch(/couldn't tell any more which cell/);
    expect(ai.whyNone("w")).toMatch(/signed out/);
  });

  it("an ai.json that doesn't say whose is nobody's", () => {
    const configDir = mkdtempSync(join(tmpdir(), "zhinu-ai-who-"));
    const model = { id: "m1", name: "Local", where: "local", model: "x", baseUrl: "http://127.0.0.1:9/v1", by: "Ben", limits: {} };
    for (const who of [undefined, {}, { mei: "" }, { mei: "another" }]) {
      writeFileSync(join(configDir, "ai.json"), JSON.stringify({ schemaVersion: 1, off: false, models: [model], keys: [], people: { mei: { may: ["m1"], own: {} } }, choices: { mei: { choice: "server:m1" } }, kept: {}, ...(who ? { who } : {}) }));
      const host = new AiHost({ configDir, window: () => ({ id: "w", person: "Mei", level: "editor", device: "d", who: { name: "Mei", id: "now" } }), people: () => [{ name: "Ann", level: "editor", id: "a" }, { name: "Mei", level: "editor", id: "now" }], computer: () => ({}) as never, changed: () => undefined });
      expect(host.route("w"), JSON.stringify(who)).toBeUndefined();
      expect(host.state().people.find((p) => p.name === "Mei")!.may).toEqual([]);
      expect(readFileSync(join(configDir, "ai.json"), "utf8")).toContain('"m1"'); // unused, not thrown away
      if (who?.mei === "another") {
        // Whose it is comes back: it is theirs again.
        const back = new AiHost({ configDir, window: () => ({ id: "w", person: "Mei", level: "editor", device: "d", who: { name: "Mei", id: "another" } }), people: () => [{ name: "Mei", level: "editor", id: "another" }], computer: () => ({}) as never, changed: () => undefined });
        expect(back.route("w")).toBeDefined();
        // Taken over by whoever has the name: what is laid aside goes.
        const all = new AiHost({ configDir, window: () => undefined, people: () => [{ name: "Mei", level: "editor", id: "third", all: true }], computer: () => ({}) as never, changed: () => undefined });
        all.prune(() => false);
        expect(readFileSync(join(configDir, "ai.json"), "utf8")).not.toContain("server:m1");
      }
    }
  });
});

describe("a restart, and files that are missing (batch 49, second security review)", () => {
  /** A server of its own over a settings folder and a knowledge base, as after a restart. */
  const start = async (cfg: string, kb: string) => {
    process.env.ZHINU_CONFIG_DIR = cfg;
    const people = new AccessStore(cfg), server = await serve(0, { fixtures: join(REPO, "fixtures/kicad") }, { workspace: kb, gate: new Gate({ signIn: true, store: people }) });
    process.env.ZHINU_CONFIG_DIR = CFG;
    const at = (server.address() as AddressInfo).port, on: SessionClient[] = [];
    const come = async (person: string, level: AccessLevel) => {
      const { token } = people.redeem(people.invite({ person, level, by: "test" }).code, "")!;
      const c = await connectSession(`ws://127.0.0.1:${at}/rpc`, { kind: "human", id: person } as Actor, socket({ cookie: `qixi_device_${at}=${token}`, origin: `http://127.0.0.1:${at}` }), 5000);
      on.push(c);
      return c;
    };
    return { people, come, stop: () => (on.forEach((c) => c.close()), new Promise((ok) => (server.close(ok), server.closeAllConnections()))) };
  };
  const chatsOf = async (c: SessionClient) => (await c.call("chat.list", { chatIndex: 99 } as never)).chats.map((x) => x.id);
  const oldChat = (kb: string, by: string, person?: string) => {
    const id = `old-${by.toLowerCase()}${person ? "-id" : ""}`, f = join(kb, "chat/index.json");
    mkdirSync(join(kb, "chat/chats"), { recursive: true });
    const chats = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")).chats : [];
    writeFileSync(f, JSON.stringify({ schemaVersion: 4, chats: [...chats, { id, title: "old", titleBy: "question", created: "2026-01-01", last: "2026-01-01", model: "m", by, ...(person ? { person } : {}), exchanges: 1, file: `chats/${id}.jsonl` }] }));
    writeFileSync(join(kb, "chat/chats", `${id}.jsonl`), `${JSON.stringify({ at: "2026-01-01", by, model: "m", question: "old", answer: "", tools: [] })}\n`);
    return id;
  };
  const folders = () => [mkdtempSync(join(tmpdir(), "zhinu-again-cfg-")), mkdtempSync(join(tmpdir(), "zhinu-again-kb-"))] as const;

  it("somebody invited later keeps their settings and chats over restarts, whichever of the files is lost", async () => {
    const [cfg, kb] = folders();
    let s = await start(cfg, kb);
    await s.come("Ben", "owner");
    const zoe = await s.come("Zoe", "editor");
    await zoe.call("prefs.set", { prefs: { toolbar: false } });
    const id = oldChat(kb, "Zoe", s.people.personId("Zoe"));
    expect(await chatsOf(zoe)).toEqual([id]);
    await s.stop();
    for (const harm of [() => undefined, () => rmSync(join(cfg, "access-ids.json")), () => writeFileSync(join(cfg, "access-ids.json"), ""), () => writeFileSync(join(cfg, "access-ids.json"), '{"some":"thing"}')]) {
      harm();
      s = await start(cfg, kb);
      await s.come("Ben", "owner");
      const again = await s.come("Zoe", "editor");
      expect((await again.call("prefs.get", {})).toolbar).toBe(false);
      expect(await chatsOf(again)).toEqual([id]);
      await s.stop();
    }
  });

  it("starts with nothing on the disk: everybody's first look, a key of their own, a chat", async () => {
    const [cfg, kb] = folders(), s = await start(cfg, kb);
    expect(existsSync(join(cfg, "ai.json"))).toBe(false);
    const b = await s.come("Ben", "owner"), z = await s.come("Zoe", "editor");
    expect(await b.call("ai.mine", {})).toMatchObject({ choice: "computer", own: {} });
    expect((await b.call("ai.state", {})).people.map((p) => p.name)).toEqual(["Ben", "Zoe"]);
    expect(await z.call("ai.mine", {})).toMatchObject({ choice: "none", own: {} });
    for (const c of [b, z]) expect([await chatsOf(c), (await c.call("chat.recent", { kb: true })).exchanges]).toEqual([[], []]);
    stub.keys.add("zoes-own-key-123");
    await z.call("ai.own.set", { kind: "anthropic", key: "zoes-own-key-123", model: "claude-haiku-5-5", keep: true });
    expect((await z.call("ai.mine", {})).own.anthropic).toMatchObject({ kept: true });
    await s.stop();
    const t = await start(cfg, kb), again = await t.come("Zoe", "editor");
    expect((await again.call("ai.mine", {})).own.anthropic).toMatchObject({ kept: true });
    await t.stop();
  });

  it("a removed person's chats stay hidden from an owner invited under the name, when what says so is lost too", async () => {
    for (const harm of ["", "missing", "half"]) {
      const [cfg, kb] = folders(), s = await start(cfg, kb);
      await s.come("Ben", "owner");
      await s.come("Mei", "editor");
      const id = oldChat(kb, "Mei", s.people.personId("Mei"));
      s.people.removePerson("Mei");
      const file = join(cfg, "access-ids.json");
      if (harm === "missing") rmSync(file);
      if (harm === "half") writeFileSync(file, readFileSync(file, "utf8").slice(0, 60));
      const next = await s.come("Mei", "owner");
      expect(await chatsOf(next), harm).toEqual([]);
      s.people.setLevel("Ben", "owner"); // written again since
      expect(await chatsOf(next), harm).toEqual([]);
      s.people.takeOver("Mei");
      expect(await chatsOf(next), harm).toEqual([id]);
      await s.stop();
    }
  });

  it("Ben, the owner, keeps his chats: invited second, on a new machine, after the list was lost; Mei from the terminal", async () => {
    const [cfg, kb] = folders(), mine = oldChat(kb, "Ben");
    let s = await start(cfg, kb);
    await s.come("Mei", "editor");
    let b = await s.come("Ben", "owner");
    expect(await chatsOf(b)).toEqual([mine]);
    await s.stop();
    // Another machine, or a list that is gone: ids nobody here knows.
    const withId = oldChat(kb, "Ben", "an id from elsewhere"), meis = oldChat(kb, "Mei", "another from elsewhere");
    for (const next of [folders()[0], cfg]) {
      rmSync(join(next, "access.json"), { force: true });
      s = await start(next, kb);
      const mei2 = await s.come("Mei", "editor");
      b = await s.come("Ben", "owner");
      expect((await chatsOf(b)).sort()).toEqual([mine, withId].sort());
      // An editor's can't be told surely: hidden, until whoever runs the machine says so.
      expect(await chatsOf(mei2)).toEqual([]);
      s.people.takeOver("mei");
      expect(await chatsOf(mei2)).toEqual([meis]);
      // Removed by an owner: the next Ben is another, an owner or not.
      s.people.removePerson("Ben");
      s.people.removePerson("Mei");
      await s.stop();
    }
  });

  it("an empty list, or none, takes no AI from anybody", () => {
    const configDir = mkdtempSync(join(tmpdir(), "zhinu-ai-empty-"));
    const model = { id: "m1", name: "Local", where: "local", model: "x", baseUrl: "http://127.0.0.1:9/v1", by: "Ben", limits: {} };
    const file = join(configDir, "ai.json"), saved = JSON.stringify({ schemaVersion: 1, off: false, models: [model], keys: [], people: { mei: { may: ["m1"], own: {} } }, choices: {}, kept: {}, who: { mei: "a" } });
    writeFileSync(file, saved);
    let gone = false;
    const host = new AiHost({ configDir, window: () => undefined, people: () => [], removed: (_p, id) => gone && id === "a", computer: () => ({}) as never, changed: () => undefined });
    host.prune(() => false);
    expect(readFileSync(file, "utf8")).toBe(saved);
    gone = true;
    host.prune(() => false);
    expect(readFileSync(file, "utf8")).not.toContain('"mei"');
  });

  it("an \"always allow\" and a yes to send count only for the one who gave them, and stay on the disk", () => {
    const configDir = mkdtempSync(join(tmpdir(), "zhinu-rights-"));
    let id: string | undefined;
    const rules = new AlwaysRules(join(configDir, "always.json"), () => "/kb", () => id);
    const rule = { folder: "a", scope: "Edit", by: "Mei", at: "t" };
    rules.add(rule); // from before ids
    id = "two";
    expect(rules.list("Mei")).toEqual([]);
    rules.add({ ...rule, folder: "b" });
    expect(rules.list("Mei").map((r) => r.folder)).toEqual(["b"]);
    id = undefined;
    expect(rules.list("Mei").map((r) => r.folder)).toEqual(["a"]);
    const yes = new ConsentStore(configDir), before = { name: "Mei", id: "one", before: true };
    yes.allow(before, "images", "h", "t");
    expect([yes.allowed(before, "images", "h"), yes.allowed({ name: "Mei", id: "two" }, "images", "h"), new ConsentStore(configDir).allowed({ name: "Mei" }, "images", "h")]).toEqual([true, false, true]);
  });
});

it.skipIf(!(await findNgspice()).available)("the first phone link in the installed app stops nothing of its own person's", async () => {
  const LONG = { text: "VS2 s2 0 SIN(0 1 1k)\nRS2 s2 0 1k\n.tran 1u 100", record: false };
  const running = async (c: SessionClient, by: string) => (await c.call("jobs.list", {})).jobs.filter((j) => j.kind === "ngspice" && j.state === "running" && j.by === by);
  store.setAppPerson("Udo");
  const { token } = store.redeem(store.appCode("Udo"), "")!;
  const udo = await enter("Udo", "owner", { id: "", headers: { cookie: `qixi_device_${port}=${token}`, origin: `http://127.0.0.1:${port}` } });
  await udo.call("cell.open", { id: "fixture/sim_tube" });
  const run = why(udo.call("sim.run", LONG as never));
  await expect.poll(async () => (await running(udo, "Udo")).length, { timeout: 20_000 }).toBe(1);
  expect(store.personId("Udo")).toBeUndefined();
  store.invite({ person: "Udo", level: "owner", by: "Udo", phone: true });
  expect(store.named("Udo").before).toBe(true);
  store.onChange(); // as the look every half minute
  await new Promise((r) => setTimeout(r, 300));
  expect((await running(udo, "Udo")).length).toBe(1);
  await udo.call("jobs.cancel", { id: (await running(udo, "Udo"))[0]!.id });
  await run;
}, 60_000);
