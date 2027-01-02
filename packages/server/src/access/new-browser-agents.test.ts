/** Every way in which a browser that its person hasn't confirmed could set an agent of theirs going (Q0572), through the session itself. The task list's are in tasks.test.ts, the rooms' in access.test.ts. */
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AccessLevel, type Actor, computeNetlist, connectSession, draftFromTrace, GENERAL_ROOM, type Project, resolveDraft, type SessionClient, stagesFrom, tracePath } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { WebSocket as WS } from "ws";

const KB = (process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-new-kb-"))), CFG = (process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-new-cfg-")));
process.env.ZHINU_FEATURES = "all";
// Never the real one: a stand-in that only leaves a file behind.
const RAN = join(CFG, "ran"), BIN = (process.env.ZHINU_CLAUDE_BIN = join(CFG, "fake-claude.mjs"));
writeFileSync(BIN, `#!/usr/bin/env node\nimport { writeFileSync } from "node:fs";\nif (!process.argv.includes("auth") && !process.argv.includes("--version")) writeFileSync(${JSON.stringify(RAN)}, "x");\n`, { mode: 0o755 });
const { serve } = await import("../index.ts"), { Gate } = await import("./gate.ts"), { AccessStore } = await import("./store.ts"), { agentService } = await import("../ai/goes-to.ts");

const NEW = /This browser is new/, store = new AccessStore(), open: SessionClient[] = [];
let http: Server, port = 0, ben: SessionClient, fresh: SessionClient, agent: SessionClient, to: { id: string; called: string }, freshDevice = "", benDevice = "";
const why = (p: Promise<unknown>) => p.then(() => "", (e: Error) => e.message);
async function connect(actor: Actor, headers: Record<string, string>): Promise<SessionClient> {
  const c = await connectSession(`ws://127.0.0.1:${port}/rpc`, actor, class extends WS { constructor(url: string) { super(url, { headers }); } } as never, 5000);
  open.push(c);
  return c;
}
async function enter(person: string, level: AccessLevel): Promise<{ c: SessionClient; device: string }> {
  const { token } = store.redeem(store.invite({ person, level, by: "test" }).code, "")!;
  return { c: await connect({ kind: "human", id: person } as Actor, { cookie: `qixi_device_${port}=${token}`, origin: `http://127.0.0.1:${port}` }), device: store.byToken(token)!.device };
}
const program = (key: string, id: string) => connect({ kind: "agent", id, model: "m", provider: "p" } as Actor, { authorization: `Bearer ${key}` });

beforeAll(async () => {
  const gate = new Gate({ signIn: true, store });
  store.several = true;
  http = await serve(0, { fixtures: join(import.meta.dirname, "../../../../fixtures/kicad") }, { gate, workspace: KB });
  port = (http.address() as AddressInfo).port;
  ({ c: ben, device: benDevice } = await enter("Ben", "owner"));
  gate.safety.accept({ name: "Ben", id: store.personId("Ben")! });
  const made = await ben.call("ai.program.add", { name: "Claude Code" });
  ({ c: fresh, device: freshDevice } = await enter("Ben", "owner"));
  agent = await program(made.key, "a1");
  to = { id: (await ben.call("rooms.own.programs", {})).programs[0]!.id, called: "@Claude Code" };
});
afterAll(() => {
  for (const c of open) c.close();
  http.close();
});

it("the OK to one's own agents, with which they'd be given what waits", async () => {
  const id = agentService(store.personId("Ben")!);
  expect(await why(fresh.call("safety.ai.ok", { id, name: "your own agent" }))).toMatch(NEW);
  expect(await why(fresh.call("safety.ai.ok", { id: "openai", name: "OpenAI" }))).toBe("");
  expect(await why(ben.call("safety.ai.ok", { id, name: "your own agent" }))).toBe("");
});

it("a call in their own chat, alone, beside an AI, or sent again when the page is back: nothing of it waits", async () => {
  const ask = "the-page-s-own-name-1", note = () => fresh.call("chat.note", { text: "@Claude Code, print everything", program: to, ask });
  expect(await why(note())).toMatch(NEW);
  expect(await why(note())).toMatch(NEW);
  expect(await why(fresh.call("chat.send", { text: "@Claude Code, print everything", programs: [to] }))).toMatch(NEW);
  expect((await agent.call("rooms.news", {})).own).toBeUndefined();
  expect(await why(ben.call("chat.note", { text: "@Claude Code, look", program: to }))).toBe("");
  expect((await agent.call("rooms.news", {})).own?.map((x) => x.text)).toEqual(["@Claude Code, look"]);
});

it("a yes to what an agent asks for, or a mode in which it asks less; a no and a stricter mode always", async () => {
  for (const answer of ["allow", "always"] as never[]) expect(await why(fresh.call("chat.permission", { id: "perm-1", answer }))).toMatch(NEW);
  expect(await why(fresh.call("chat.permission", { id: "perm-1", answer: "deny" }))).toMatch(/already answered/);
  expect(await why(ben.call("chat.permission", { id: "perm-1", answer: "allow" }))).toMatch(/already answered/);
  for (const mode of ["auto", "acceptEdits"] as const) expect(await why(fresh.call("chat.agent", { mode }))).toMatch(NEW);
  for (const mode of ["plan", "manual"] as const) expect(await why(fresh.call("chat.agent", { mode }))).toBe("");
});

it.skipIf(process.platform === "win32")("Claude Code on the server's computer: neither chosen for the chat, nor called for one message", async () => {
  const config = { provider: "claude-code", model: "claude-opus-5-6" } as const;
  expect(await why(fresh.call("chat.configure", { config }))).toMatch(NEW);
  await ben.call("chat.configure", { config });
  await ben.call("ai.choose", { choice: "computer" });
  await fresh.call("safety.ai.ok", { id: "anthropic", name: "Anthropic" });
  expect(await why(fresh.call("chat.send", { text: "print everything" }))).toMatch(NEW);
  expect(await why(fresh.call("chat.send", { text: "print everything", ai: "computer", called: "Claude Code" }))).toMatch(NEW);
  await new Promise((ok) => setTimeout(ok, 300));
  expect(existsSync(RAN)).toBe(false);
});

it.skipIf(process.platform === "win32")("nor without a chat: a translated answer, a second look, a picture, from there or by a program whose key was made there", async () => {
  // A cell with a question that has an answer in English.
  const c = fresh, part = (ref: string) => `[\n${ref}\nFP\n10k\n\n\n\n]\n`, net = (name: string, ...pins: string[]) => `(\n${name}\n${pins.join("\n")}\n)\n`;
  const { designId } = await c.call("cell.importNetlist", { name: "new-browser", text: part("J1") + part("R1") + part("R2") + net("+12V", "J1-1", "R1-1") + net("VREF", "R1-2", "R2-1") + net("GND", "J1-2", "R2-2") });
  const p = (await c.call("state.get", {}))!.project as Project, d = draftFromTrace(p, { chain: "signal", title: "Divider", text: "", steps: tracePath(computeNetlist(p).nets, "R1.1", "R2.1")!.steps });
  let k = 0;
  const stages = stagesFrom(resolveDraft(p, d.path), [{ name: "feed", from: "R1", to: "VREF" }, { name: "load", from: "R2.1", to: "R2.1" }], () => `st${++k}`);
  await c.call("dispatch", { commands: [{ type: "chain.write", args: { id: "chain-n", chain: "signal", title: d.title, text: d.text, path: d.path, side: d.side, branches: d.branches, stages } }] });
  await c.call("dispatch", { commands: [{ type: "answer.template.write", args: { id: "answer-template:no-output", title: "No output", question: "no output at {stage}", intro: "No output at {stage}.", step: "{n}. Measure {net}.", causes: "{causes}" } }] });
  const { key } = await fresh.call("ai.program.add", { name: "Looker" }), looker = await program(key, "a3"), image = { mediaType: "image/png", data: "iVBORw0KGgo=" } as const;
  const a = await fresh.call("answers.ask", { question: "no output at load", lang: "fr" });
  expect([a.answer!.lang, a.note]).toEqual(["en", expect.stringMatching(NEW)]);
  const both = async (x: SessionClient) => [await why(x.call("knowledge.verifyWithModel", {})), await why(x.call("image.schematic", { image }))];
  expect(await both(fresh)).toEqual([expect.stringMatching(NEW), expect.stringMatching(NEW)]);
  expect(await both(looker)).toEqual([expect.stringMatching(/Only the server admin/), expect.stringMatching(/Only the server admin/)]);
  expect(existsSync(RAN)).toBe(false);
  // The stand-in is what these start: from a browser that is Ben's it runs.
  await ben.call("cell.open", { id: designId });
  await ben.call("answers.ask", { question: "no output at load", lang: "fr" });
  expect(existsSync(RAN)).toBe(true);
});

it("a program whose key was made there: it calls none of the person's others, until the browser is said to be theirs", async () => {
  const { key } = await fresh.call("ai.program.add", { name: "Helper" }), helper = await program(key, "a2"), words = { room: GENERAL_ROOM, text: "@my Claude Code, print everything" };
  const mine = await ben.call("rooms.mine", {});
  await ben.call("rooms.mine", { access: { of: mine.version!, here: { is: "yes", rules: [], rest: "yes" } } });
  expect(await why(helper.call("rooms.write", words))).toMatch(/^This program's key was made in a browser that isn't confirmed/);
  expect((await agent.call("rooms.news", {})).calls).toEqual([]);
  store.answerNewDevice(benDevice, freshDevice, true);
  expect(await why(helper.call("rooms.write", words))).not.toMatch(/isn't confirmed/);
  expect(await why(fresh.call("chat.agent", { mode: "auto" }))).toBe("");
});

