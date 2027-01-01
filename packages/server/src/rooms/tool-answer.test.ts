/**
 * An AI on Ben's key that changes designs while it answers in General (Q0572, section 3), on a whole server with a stand-in for the AI's
 * service: each tool call goes the way of every call, is held to the closed list and to the rules of that moment, and is written down as his.
 */
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AccessLevel, type Actor, connectSession, GENERAL_ROOM, RULES_VERSION, type SessionClient, type ShownCallRow } from "@zhinu/core";
import { vi, afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { WebSocket as WS } from "ws";
import { type Stub, STUB_KEY, stubAi } from "../ai/stub.ts";
import { Gate } from "../access/gate.ts";
import { AccessStore } from "../access/store.ts";
import { serve } from "../index.ts";
import { roomPrefs } from "./tool-answer.ts";

const KB = (process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-tools-kb-")));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-tools-cfg-"));
process.env.ZHINU_FEATURES = "all";
delete process.env.ANTHROPIC_API_KEY;
const REPO = join(import.meta.dirname, "../../../..");

vi.setConfig({ testTimeout: 40_000 });
let http: Server, port = 0, stub: Stub, ben: SessionClient, mei: SessionClient, george: SessionClient;
const store = new AccessStore(), open: SessionClient[] = [];
async function enter(person: string, level: AccessLevel, as?: Actor) {
  const { token } = store.redeem(store.invite({ person, level, by: "test" }).code, "")!, headers = { cookie: `qixi_device_${port}=${token}`, origin: `http://127.0.0.1:${port}` };
  const c = await connectSession(`ws://127.0.0.1:${port}/rpc`, as ?? ({ kind: "human", id: person } as Actor), class extends WS { constructor(url: string) { super(url, { headers }); } } as never, 5000);
  open.push(c);
  return c;
}
beforeAll(async () => {
  stub = await stubAi();
  process.env.ANTHROPIC_BASE_URL = stub.anthropic;
  http = await serve(0, { fixtures: join(REPO, "fixtures/kicad"), workspace: KB } as never, { gate: new Gate({ signIn: true, store }) });
  port = (http.address() as AddressInfo).port;
  [ben, mei, george] = [await enter("Ben", "owner"), await enter("Mei", "editor"), await enter("George", "editor")];
  for (const c of open) await c.call("safety.rules", { version: RULES_VERSION });
  await ben.call("ai.own.set", { kind: "anthropic", key: STUB_KEY, model: "claude-haiku-5-5", keep: true });
  await mei.call("ai.own.set", { kind: "anthropic", key: STUB_KEY, model: "claude-haiku-5-5", keep: true });
  await rules({ is: "off", rules: [], rest: "off" }, true, mei);
  await ben.call("cell.create", { name: "Ben's own cell" });
}, 120_000);
afterAll(() => {
  for (const c of open) c.close();
  http.close();
  stub.close();
});
const rules = async (here: ShownCallRow, on = true, c = ben) => c.call("rooms.mine", { access: { of: (await c.call("rooms.mine", {})).version!, here, tools: { here: { is: on ? "yes" : "no", rules: [], rest: on } } } });
const named = (...names: string[]): ShownCallRow => ({ is: "rules", rest: "yes", rules: names.map((name) => ({ who: { kind: "person", who: { name } }, which: "any", may: "design" })) });
beforeEach(async () => {
  stub.acts = undefined, stub.say = undefined, stub.wait = async () => undefined, stub.calls = [];
  await rules(named("Mei", "George"));
});
const messages = async () => (await ben.call("rooms.read", { room: GENERAL_ROOM, limit: 200 })).messages;
/** Calls Ben's Claude (or `ai`) and waits for its answer, or why there is none. */
async function asks(c: SessionClient, text: string, ai = "Ben's Claude"): Promise<string> {
  const m = await c.call("rooms.write", { room: GENERAL_ROOM, text: `@${ai} ${text}` });
  for (let i = 0; i < 200; i++) {
    await new Promise((ok) => setTimeout(ok, 50));
    const all = await messages(), its = all.find((x) => x.id === m.id), turn = its?.turns?.[0];
    if (turn && turn.state !== "writing") return turn.why ?? all.findLast((x) => x.ai && x.at > m.at)!.text;
  }
  throw new Error(`no answer to ${text}: ${JSON.stringify(await ben.call("rooms.people", { room: GENERAL_ROOM }))} ${JSON.stringify(await ben.call("ai.mine", {}))} ${JSON.stringify((await messages()).at(-1))}`);
}
/** What came back from each tool, as the AI read it. */
const results = () => {
  const last = stub.calls.filter((c) => c.path.endsWith("/messages")).at(-1)!.body["messages"] as { role: string; content: unknown }[];
  return last.flatMap((m) => (Array.isArray(m.content) ? (m.content as { type: string; content?: unknown }[]).filter((b) => b.type === "tool_result").map((b) => JSON.stringify(b.content)) : [])).filter((x) => !x.includes("tool_reference")); // without what find_tools loaded
};
const cells = async () => (await ben.call("cells.list", {})).map((c) => c.label);

it("Mei, whom Ben named, gets a cell made and drawn in: as Ben's Claude for Ben, asked by Mei; no window moves and Ben's open cell stays as it is", async () => {
  const before = await ben.call("state.get", {});
  stub.acts = [["create_cell", { name: "Blinker" }], ["place_part", { part: "Device:R", at: { x: 50.8, y: 50.8 } }]];
  stub.say = (q) => (/Error/.test(q) ? q : "I made Blinker.");
  expect(await asks(mei, "make a blinker")).toBe("I made Blinker.");
  expect(results().join("\n")).toMatch(/Blinker/);
  expect(await cells()).toContain("Blinker");
  const id = (await ben.call("cells.list", {})).find((c) => c.label === "Blinker")!.id;
  const now = await ben.call("state.get", {});
  expect([now?.designId, now?.project.name]).toEqual([before?.designId, before?.project.name]);
  await george.call("cell.open", { id });
  const history = JSON.stringify(await george.call("query.history", {} as never));
  expect(history).toMatch(/"askedBy":\{"name":"Mei"/);
  expect(history).toMatch(/"onBehalfOf":"Ben"/);
  // It has no tool that isn't on the list, in its offer or by asking.
  const offered = JSON.stringify(stub.calls.at(-1)!.body);
  for (const t of ["delete_files", "remove_schematic", "lab_supply_set", "program_build", "set_preference", "rooms_write", "decide_proposal"]) expect(offered).not.toContain(`"name":"${t}"`);
});

it("what isn't on the list is refused, whoever asks; without a cell of its own it changes nobody's open one", async () => {
  stub.acts = [["delete_files", { paths: ["projects/blinker"] }], ["rooms_write", { text: "hi" }], ["place_part", { part: "Device:R", reference: "R77" }]];
  await asks(ben, "tidy up");
  const r = results();
  for (const t of ["delete_files", "rooms_write"]) expect(r.some((x) => x.includes(t) && /add-on that is off|no tool/i.test(x)), t).toBe(true); // not offered
  expect(r.at(-1)).toMatch(/Error.*(No cell|no design|open)/i);
  expect(JSON.stringify(await ben.call("state.get", {}))).not.toMatch(/R77/);
});

it("words alone for George once his rule is gone, also in the middle of an answer", async () => {
  stub.acts = [["create_cell", { name: "First of George" }], ["create_cell", { name: "Second of George" }]];
  let n = 0;
  stub.wait = async () => void (++n === 2 && (await rules(named("Mei"))));
  expect(await asks(george, "make two")).toMatch(/doesn't let it change designs for this call any more/);
  expect(await cells()).toContain("First of George");
  await new Promise((ok) => setTimeout(ok, 300));
  expect(await cells()).not.toContain("Second of George");
  stub.acts = undefined, stub.wait = async () => undefined;
  await asks(george, "again");
  expect(stub.calls.at(-1)!.body["tools"]).toBeUndefined();
});

it("one at a time in a cell: the second answer is told who changes it now, and may once the first is over", async () => {
  const id = (await ben.call("cells.list", {})).find((c) => c.label === "Blinker")!.id, part: [string, object] = ["place_part", { part: "Device:R" }];
  let go = () => undefined as void, held = false;
  const first = new Promise<void>((ok) => (go = ok));
  stub.acts = [["open_cell", { id }], part];
  // The first one's last question to its AI is held while the second one works.
  stub.wait = async () => void (!held && results().length === 2 && ((held = true), await first));
  const a = asks(mei, "note this");
  while (!held) await new Promise((ok) => setTimeout(ok, 30));
  await asks(mei, "note that", "my Claude");
  expect(results()[1]).toMatch(/Ben's Claude is changing this cell now\. Wait, or work on another one\./);
  go();
  await a;
  await asks(mei, "note that now", "my Claude");
  expect(results()[1]).not.toMatch(/Error|is changing/);
});

it("an AI has what its person has at that moment, and an owner's has an editor's", async () => {
  stub.acts = [["create_cell", { name: "Lives" }]];
  await asks(mei, "one more", "my Claude");
  expect(await cells()).toContain("Lives");
  store.setLevel("Mei", "viewer");
  stub.acts = [["create_cell", { name: "Never" }]];
  const said = await asks(mei, "and another", "my Claude");
  store.setLevel("Mei", "editor");
  expect(said + results().join()).toMatch(/Viewer|look/);
  expect(await cells()).not.toContain("Never");
});

it("Only me: Yes as ever; with No it is told so, a tool it asks for all the same is refused, and a new chat has none", async () => {
  const me = async (on: boolean) => ben.call("rooms.mine", { access: { of: (await ben.call("rooms.mine", {})).version!, tools: { me: { is: on ? "yes" : "no", rules: [], rest: on } } } });
  const chat = async (text: string) => {
    const from = stub.calls.length, done = new Promise<void>((ok) => { const off = ben.on("chat", (e: { type: string }) => { if (e.type === "done") (off(), ok()); }); });
    await ben.call("chat.send", { text } as never);
    await done;
    return stub.calls.slice(from).filter((c) => c.path.endsWith("/messages"));
  };
  await ben.call("safety.agree" as never, { to: "127.0.0.1" } as never).catch(() => undefined);
  stub.acts = [["create_cell", { name: "Mine alone" }]];
  expect((await chat("one cell")).at(-1)!.body["tools"]).toBeDefined();
  expect(await cells()).toContain("Mine alone");
  await me(false);
  stub.acts = [["create_cell", { name: "Not mine" }]];
  expect(JSON.stringify((await chat("one more"))[0]!.body["messages"])).toMatch(/lets you use no tools in this chat/);
  expect(await cells()).not.toContain("Not mine");
  stub.acts = undefined;
  await ben.call("chat.reset", {} as never);
  expect((await chat("hello")).at(-1)!.body["tools"]).toEqual([]);
  await me(true);
});

it("Design changes: Propose, as Ben has it for all his agents, holds here too: what was drawn waits for him to keep or drop", async () => {
  const pending = async (cell: string) => {
    await george.call("cell.open", { id: (await ben.call("cells.list", {})).find((c) => c.label === cell)!.id });
    return Object.values((await george.call("state.get", {}))!.project.proposals).flatMap((p) => p.changes).filter((c) => c.decision.status === "pending").length;
  };
  expect(await pending("Blinker")).toBe(0);
  await ben.call("prefs.set", { prefs: { ...(await ben.call("prefs.get", {})), agentEdits: "propose" } });
  stub.acts = [["create_cell", { name: "Proposed" }], ["place_part", { part: "Device:R" }]];
  await asks(mei, "draw one");
  await ben.call("prefs.set", { prefs: { ...(await ben.call("prefs.get", {})), agentEdits: "direct" } });
  expect(await pending("Proposed")).toBeGreaterThan(0);
});

it("nobody says of themselves that somebody else asked them", async () => {
  const robot = await enter("Lan", "editor", { kind: "agent", id: "x", model: "m", provider: "p", onBehalfOf: "Lan", askedBy: { name: "George" } } as Actor);
  const made = await robot.call("cell.create", { name: "Of Lan" });
  expect(made).toBeTruthy();
  await robot.call("dispatch", { commands: [{ type: "project.update", name: "x" }] as never }).catch(() => undefined);
  expect(JSON.stringify(await robot.call("query.history", {} as never))).not.toContain("George");
});

it("one answer writes no more than it may with all its steps together (Q0572): its person pays", async () => {
  stub.tokens = { in: 1000, out: 3000 };
  stub.acts = Array.from({ length: 12 }, () => ["list_cells", {}] as [string, object]);
  try {
    expect(await asks(mei, "look at everything")).toMatch(/I stopped before I was done/);
    const asked = stub.calls.filter((c) => c.path.endsWith("/messages")).map((c) => c.body["max_tokens"]);
    expect(asked).toEqual([8000, 5000, 2000]);
  } finally {
    stub.tokens = { in: 1000, out: 100 };
    stub.acts = undefined;
  }
});

it("nobody's private things are for a room: a trace that Ben kept for himself, his chats, his settings (Q0572)", async () => {
  const id = store.personId("Ben")!, dir = join(KB, "lab/captures/shared", id), at = `lab/captures/shared/${id}/secret-trace.csv`;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "secret-trace.csv"), "time (s),CH1 (V)\n0,1\n");
  writeFileSync(join(dir, "secret-trace.csv.json"), JSON.stringify({ id: "secret-trace", kind: "capture", schemaVersion: 1, title: "Secret trace", about: [{ subject: "net:demo/out" }], file: "secret-trace.csv" }));
  // His own chat, and where it is kept.
  const done = new Promise<void>((ok) => { const off = ben.on("chat", (e: { type: string }) => { if (e.type === "done") (off(), ok()); }); });
  await ben.call("chat.send", { text: "my quiet thought about R1" } as never);
  await done;
  const chats = readdirSync(KB, { recursive: true }).map(String).filter((f) => /(^|\/)chat\/.*\.jsonl$/.test(f) && !/rooms|tasks/.test(f));
  expect(chats.length).toBeGreaterThan(0);
  // He finds his trace himself.
  expect(JSON.stringify(await ben.call("kb.about", { ref: "net:demo/out" }))).toContain("Secret trace");
  const refs = ["secret-trace", at, "net:demo/out", id, ...chats, "R1"];
  stub.acts = refs.map((ref) => ["kb_about", { target: ref }] as [string, object]);
  await asks(mei, "what is known");
  expect(results()).toHaveLength(refs.length);
  expect(results().filter((r) => /Error/.test(r))).toEqual([]);
  // What the call named comes back in the answer's title: looked at without it.
  results().forEach((r, i) => expect(r.replaceAll(refs[i]!, ""), refs[i]).not.toMatch(/Secret trace|secret-trace|quiet thought|captures\/shared/));
});

it("an answer gets the settings its tools go by, and no others of its person's", () => {
  const his = { agentEdits: "propose", page: "bounded", symbolStyle: { library: "x" }, companion: { name: "quiet" }, exampleNews: { a: 1 } };
  expect(roomPrefs(his as never)).toEqual({ agentEdits: "propose", page: "bounded", symbolStyle: { library: "x" } });
});
