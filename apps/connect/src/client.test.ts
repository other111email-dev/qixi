import { mkdirSync, mkdtempSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { ConnectJob, ConnectSaid, NextReply, NextRequest, TellRequest } from "../../../packages/core/src/connect-protocol.ts";
import type { Agent, Ask } from "./agent.ts";
import { connect, pair, type Client } from "./client.ts";
import { startByItself, dontStartByItself, unitFile, unitText, wontStay } from "./service.ts";
import { shownLines } from "./shown.ts";
import { knowsConversation, loadLink, pastedAddress, rememberConversation, sameQixi, saidYes, saveLink, sayNo, sayYes } from "./store.ts";

const LINK = `qixi-computer-${"a".repeat(43)}`, KEY = "qixi-key-0123456789abcdef";
let server: Server, qixi: string, dir: string, client: Client | undefined, log: string[];
let seen: { path: string; headers: IncomingMessage["headers"]; body: any }[];
/** What the stand-in Qixi answers; undefined: the default. */
let answer: (path: string, body: any, res: ServerResponse) => boolean | void;
let give: NextReply[], held: ((r: NextReply) => void) | undefined;
const send = (res: ServerResponse, status: number, v: unknown, headers = {}) => res.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(v));
const offer = (r: Partial<NextReply>) => {
  const whole = { v: 1, jobs: [], stop: [], ...r };
  if (held) held(whole), (held = undefined);
  else give.push(whole);
};
const tells = () => seen.filter((s) => s.path === "/computer/tell").map((s) => s.body as TellRequest);
const said = (job = "j1") => [...new Map(tells().filter((t) => t.job === job).map((t) => [t.n, t])).values()].flatMap((t) => t.said);
const until = async (ok: () => unknown) => {
  for (let i = 0; i < 400; i++) {
    if (ok()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`Never: ${ok}\n${JSON.stringify(seen.slice(-5))}\n${log.join("\n")}`);
};
const job = (more: Partial<ConnectJob> = {}): ConnectJob => ({ id: "j1", chat: "c", ai: "codex", text: "hello", minutes: 5, ...more });

/** Asked for words, says them; "wait" goes on until it is stopped. */
let asked: Ask[];
const fake: Agent = {
  ai: "codex", from: "", signIn: "",
  look: async () => ({ ai: "codex", state: "ready" }),
  ask: async (_h, a) => {
    asked.push(a);
    a.say({ type: "conversation", id: "conversation-1" });
    if (a.text === "long") for (let i = 0; i < 20; i++) a.say({ type: "text", text: "\u0001".repeat(16_000) });
    if (a.text === "slow to end") return new Promise((r) => a.signal.addEventListener("abort", () => setTimeout(() => r({ type: "error", kind: "stopped" }), 600)));
    if (a.text === "names") a.say({ type: "tool", id: "a b", name: "place part/x" }), a.say({ type: "conversation", id: "--last" });
    if (a.text === "wait") return new Promise((r) => a.signal.addEventListener("abort", () => r({ type: "error", kind: "stopped" })));
    a.say({ type: "text", text: "Hi." });
    return { type: "done" };
  },
};
const start = () => (client = connect({ dir, host: { home: dir, own: dir }, link: loadLink(dir)!, agents: [fake], log: (s) => log.push(s), pace: { retry: 20, tell: 5 } }));

beforeEach(async () => {
  seen = [], give = [], asked = [], log = [], held = undefined, answer = () => {};
  dir = mkdtempSync(join(tmpdir(), "zhinu-connect-"));
  server = createServer(async (req, res) => {
    let s = "";
    for await (const d of req) s += d;
    const path = req.url!, body = JSON.parse(s);
    seen.push({ path, headers: req.headers, body });
    if (answer(path, body, res)) return;
    if (path === "/computer/pair") return send(res, 200, { v: 1, link: LINK, key: KEY, mcp: `${qixi}/mcp`, person: "Ben", level: "edit" });
    if (path !== "/computer/next") return send(res, 200, {});
    const r = give.shift();
    if (r) return send(res, 200, r);
    held = (x) => send(res, 200, x);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  qixi = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  saveLink(dir, { qixi, link: LINK, key: KEY, mcp: `${qixi}/mcp`, person: "Ben", level: "edit" });
});
afterEach(async () => {
  client?.stop();
  await client?.over;
  client = undefined;
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
});

it("pairs with the code, and keeps what it gets for this account only", async () => {
  const l = await pair(qixi, "the-one-time-code", "Laptop");
  saveLink(dir, l);
  expect(seen[0]).toMatchObject({ path: "/computer/pair", body: { v: 1, code: "the-one-time-code", name: "Laptop" } });
  expect(seen[0]!.headers.authorization).toBeUndefined();
  expect(seen[0]!.headers.origin).toBeUndefined();
  expect(loadLink(dir)).toEqual(l);
  expect(statSync(join(dir, "link.json")).mode & 0o777).toBe(0o600);
  expect(statSync(dir).mode & 0o777).toBe(0o700);
});

it("takes no key for another address, and follows no other address", async () => {
  answer = (p, _b, res) => (send(res, 200, { v: 1, link: LINK, key: KEY, mcp: "https://elsewhere.test/mcp", person: "Ben", level: "edit" }), true);
  await expect(pair(qixi, "the-one-time-code", "x")).rejects.toThrow();
  answer = (p, _b, res) => (res.writeHead(307, { location: "http://127.0.0.1:1/" }).end(), true);
  await expect(pair(qixi, "the-one-time-code", "x")).rejects.toThrow();
  expect(sameQixi("http://elsewhere.test", "http://elsewhere.test/mcp")).toBe(false);
  expect(sameQixi("https://a.test/k/one", "https://a.test/k/one/mcp")).toBe(true);
});

it("a message: taken first and alone, then the answer; the key is in no log", async () => {
  start();
  offer({ jobs: [job()] });
  await until(() => said().some((s) => s.type === "done"));
  expect(tells()[0]!.said).toEqual([{ type: "taken" }]);
  expect(said()).toEqual([{ type: "taken" }, { type: "starting" }, { type: "conversation", id: "conversation-1" }, { type: "text", text: "Hi." }, { type: "done" }]);
  const next = seen.find((s) => s.path === "/computer/next")!;
  expect(next.body as NextRequest).toMatchObject({ v: 1, ais: [{ ai: "codex", state: "ready" }], jobs: [] });
  expect(next.headers.authorization).toBe(`Bearer ${LINK}`);
  expect(asked[0]!.qixi).toEqual({ mcp: `${qixi}/mcp`, key: KEY });
  expect(JSON.stringify(seen)).not.toContain(KEY);
  expect(log.join()).not.toMatch(/hello|qixi-key|qixi-computer/);
});

it("starts nothing before Qixi has heard that it was taken, and the same job only once", async () => {
  let no = 3;
  answer = (p, b, res) => (p === "/computer/tell" && b.n === 1 && no-- > 0 ? (expect(asked).toHaveLength(0), send(res, 502, "a proxy's page"), true) : undefined);
  start();
  offer({ jobs: [job()] });
  await until(() => seen.length > 2);
  offer({ jobs: [job()] });
  await until(() => said().some((s) => s.type === "done"));
  offer({ jobs: [job()] });
  await new Promise((r) => setTimeout(r, 100));
  expect(asked).toHaveLength(1);
  expect(tells().filter((t) => t.n === 1)).toHaveLength(4);
});

it("a job that Qixi has given up isn't started", async () => {
  answer = (p, _b, res) => (p === "/computer/tell" ? (send(res, 410, { error: "gone", says: "" }), true) : undefined);
  start();
  offer({ jobs: [job()] });
  await until(() => tells().length);
  await new Promise((r) => setTimeout(r, 100));
  expect(asked).toHaveLength(0);
});

it("Stop comes by next and by tell", async () => {
  start();
  offer({ jobs: [job({ text: "wait" })] });
  await until(() => asked.length);
  offer({ stop: ["j1"] });
  await until(() => said().some((s) => s.type === "error" && s.kind === "stopped"));
  answer = (p, b, res) => (p === "/computer/tell" && b.n > 1 ? (send(res, 200, { stop: true }), true) : undefined);
  offer({ jobs: [job({ id: "j2", text: "wait" })] });
  await until(() => said("j2").some((s) => s.type === "error" && s.kind === "stopped"));
});

it("Stop is over at once for the person, and the chat's next message waits until the AI is gone", async () => {
  start();
  offer({ jobs: [job({ text: "slow to end" })] });
  await until(() => asked.length);
  offer({ stop: ["j1"] });
  await until(() => said().some((s) => s.type === "error"));
  expect(said().filter((s) => s.type === "error" || s.type === "done")).toEqual([{ type: "error", kind: "stopped" }]);
  await until(() => client!.status().jobs === 0);
  offer({ jobs: [job({ id: "j2" }), job({ id: "j3", chat: "another" })] });
  await until(() => said("j3").some((s) => s.type === "done"));
  expect(asked).toHaveLength(2);
  await until(() => said("j2").some((s) => s.type === "done"));
});

it("Stop in the answer to a `taken` that was sent again: nothing starts", async () => {
  let no = 1;
  answer = (p, b, res) => (p === "/computer/tell" && b.n === 1 ? (no-- > 0 ? res.destroy() : send(res, 200, { stop: true }), true) : undefined);
  start();
  offer({ jobs: [job()] });
  await until(() => said().some((s) => s.type === "error"));
  expect(said()).toEqual([{ type: "taken" }, { type: "error", kind: "stopped" }]);
  expect(asked).toHaveLength(0);
});

it("counts the messages of an hour itself", async () => {
  start();
  for (let i = 0; i < 61; i++) {
    offer({ jobs: [job({ id: `h${i}` })] });
    await until(() => said(`h${i}`).some((s) => s.type === "done" || s.type === "error"));
    await until(() => client!.status().jobs === 0);
  }
  expect(asked).toHaveLength(60);
  expect(said("h60")).toContainEqual({ type: "error", kind: "failed", says: "Not started: this computer takes 60 messages an hour." });
}, 30_000);

it("an AI that is off isn't started", async () => {
  start();
  offer({ jobs: [job({ ai: "antigravity" })] });
  await until(() => said().some((s) => s.type === "error"));
  expect(said()).toContainEqual({ type: "error", kind: "failed", says: expect.stringContaining("allow antigravity") });
});

it("goes on only with a conversation that was begun here", async () => {
  start();
  offer({ jobs: [job({ conversation: "0199a213-81c0-7800-8aa1-bbab2a035a53" })] });
  await until(() => asked.length === 1);
  expect(asked[0]!.conversation).toBeUndefined();
  await until(() => said().some((s) => s.type === "done"));
  offer({ jobs: [job({ id: "j2", conversation: "conversation-1" })] });
  await until(() => asked.length === 2);
  expect(asked[1]!.conversation).toBe("conversation-1");
  rememberConversation(dir, "--last");
  expect(knowsConversation(dir, "--last")).toBe(false);
});

it("a long answer goes in pieces that Qixi takes", async () => {
  start();
  offer({ jobs: [job({ text: "long" })] });
  await until(() => said().some((s) => s.type === "done"));
  expect(Math.max(...tells().map((t) => Buffer.byteLength(JSON.stringify(t))))).toBeLessThanOrEqual(128_000);
  expect(said().filter((s: ConnectSaid) => s.type === "text")).toHaveLength(21);
});

it("an AI's odd names are made ones that Qixi reads", async () => {
  start();
  offer({ jobs: [job({ text: "names" })] });
  await until(() => said().some((s) => s.type === "done"));
  expect(said()).toContainEqual({ type: "tool", id: "a_b", name: "place_part_x" });
  expect(JSON.stringify(said())).not.toContain("--last");
});

it("connects again after a server that was away; an ended link is forgotten; a newer run takes over", async () => {
  let no = 2;
  answer = (p, _b, res) => (p === "/computer/next" && no-- > 0 ? (res.destroy(), true) : undefined);
  start();
  await until(() => held);
  offer({});
  await until(() => client!.status().connected);
  answer = (p, _b, res) => (p === "/computer/next" ? (send(res, 409, { error: "newer", says: "" }), true) : undefined);
  offer({});
  expect(await client!.over).toBe("newer");
  expect(loadLink(dir)).toBeDefined();
  answer = (p, _b, res) => (p === "/computer/next" ? (send(res, 401, { error: "ended", says: "" }), true) : undefined);
  start();
  expect(await client!.over).toBe("ended");
  expect(loadLink(dir)).toBeUndefined();
});

it("an ended connection takes no newer one with it", async () => {
  answer = (p, _b, res) => (p === "/computer/next" ? (saveLink(dir, { ...loadLink(dir)!, link: `qixi-computer-${"b".repeat(43)}`, person: "New" }), send(res, 401, { error: "ended", says: "" }), true) : undefined);
  start();
  expect(await client!.over).toBe("ended");
  expect(loadLink(dir)?.person).toBe("New");
});

it("names and words of a server are shown without orders to the terminal", async () => {
  const evil = "Ben\u001b]52;c;ZXZpbA==\u0007\u202e\u200b\u009b2K\r\n\u2028Ann";
  answer = (p, _b, res) => (send(res, 200, { v: 1, link: LINK, key: KEY, mcp: `${qixi}/mcp`, person: evil, level: "edit" }), true);
  expect((await pair(qixi, "the-one-time-code", "x")).person).toBe("Ben ]52;c;ZXZpbA== 2K Ann");
  answer = (p, _b, res) => (send(res, 404, { error: "code", says: evil }), true);
  await expect(pair(qixi, "the-one-time-code", "x")).rejects.toThrow("Ben ]52;c;ZXZpbA== 2K Ann");
  expect(shownLines("a\u001b[2K\nb\r")).toBe("a [2K\nb ");
  expect(pastedAddress("https://a.test/k/one-2/")).toBe("https://a.test/k/one-2");
  expect(pastedAddress("https://\u0430.test")).toBe("https://xn--80a.test");
  for (const a of ["https://a.test/\u001b[2K", "https://a.test/%1b", "https://a.test/a b", "https://u@a.test", "https://a.test/\u202e", "https://a.test//b.test", "ftp://a.test"]) expect(pastedAddress(a), a).toBeUndefined();
});

it("doesn't start by itself from a copy that won't stay", () => {
  mkdirSync(join(dir, "main/.git"), { recursive: true });
  mkdirSync(join(dir, "tree/apps"), { recursive: true });
  writeFileSync(join(dir, "tree/.git"), "gitdir: elsewhere");
  for (const f of ["main/x.ts", "tree/apps/x.ts"]) writeFileSync(join(dir, f), "");
  expect(wontStay(join(dir, "main/x.ts"))).toMatch(/temporary/);
  expect(wontStay(join(dir, "main/x.ts"), [])).toBeUndefined();
  expect(wontStay(join(dir, "tree/apps/x.ts"), [])).toMatch(/worktree/);
});

it("starts by itself with a unit of its own, which goes again", () => {
  const before = process.env["XDG_CONFIG_HOME"], did: string[] = [];
  process.env["XDG_CONFIG_HOME"] = dir;
  try {
    expect(startByItself((...a) => (did.push(a.join(" ")), true), "/n/node", "/q/main.ts", [])).toBe(true);
    expect(statSync(unitFile()).mode & 0o777).toBe(0o600);
    dontStartByItself((...a) => (did.push(a.join(" ")), true));
    expect(() => statSync(unitFile())).toThrow();
    expect(did).toEqual(["daemon-reload", "enable qixi-connect.service", "restart qixi-connect.service", "disable --now qixi-connect.service", "daemon-reload"]);
    expect(unitText("/a b/node", `/50%/"x"$HOME.ts`, [])).toContain(`ExecStart="/a b/node" "/50%%/\\"x\\"$$HOME.ts" "run"`);
  } finally {
    if (before === undefined) delete process.env["XDG_CONFIG_HOME"];
    else process.env["XDG_CONFIG_HOME"] = before;
  }
});

/** One that would answer as Claude Code; how often it was looked for. */
const second = () => {
  let looks = 0;
  const agent: Agent = { ...fake, ai: "claude", look: async () => (looks++, { ai: "claude", state: "ready" }) };
  return { agent, looks: () => looks };
};
const both = (agent: Agent) => (client = connect({ dir, host: { home: dir, own: dir }, link: loadLink(dir)!, agents: [fake, agent], log: (s) => log.push(s), pace: { retry: 20, tell: 5 } }));
const spoken = () => seen.filter((s) => s.path === "/computer/next").map((s) => (s.body as NextRequest).ais.map((a) => a.ai).join());

it("a Qixi that doesn't offer Claude Code, or is from before it, never hears of it, and it is neither looked for nor started (Q0470)", async () => {
  const c = second();
  both(c.agent);
  offer({ jobs: [job({ ai: "claude" })] });
  await until(() => said().some((s) => s.type === "error"));
  expect(said().at(-1)).toMatchObject({ kind: "failed", says: "Not started: it is off in Qixi Connect on this computer." });
  await until(() => spoken().length > 1);
  expect([...new Set(spoken())]).toEqual(["codex"]);
  expect([c.looks(), asked.length]).toEqual([0, 0]);
});

it("where it is offered it is looked for, said and started, and no more once it isn't", async () => {
  const c = second();
  sayYes(dir, qixi, "claude");
  both(c.agent);
  offer({ more: ["claude", "something-newer" as never] });
  await until(() => spoken().at(-1) === "codex,claude");
  expect(loadLink(dir)?.more).toEqual(["claude"]);
  offer({ more: ["claude"], jobs: [job({ ai: "claude" })] });
  await until(() => said().some((s) => s.type === "done"));
  expect(log).toContain("A message for Claude Code.");
  await until(() => held);
  offer({});
  await until(() => spoken().at(-1) === "codex");
  expect(loadLink(dir)?.more).toBeUndefined();
  offer({ jobs: [job({ id: "j2", ai: "claude" })] });
  await until(() => said("j2").some((s) => s.type === "error"));
  expect(asked).toHaveLength(1);
});

it("a server that names Claude Code can't have it started: only a yes at this computer, for this Qixi, does, and it counts at once", async () => {
  const c = second();
  sayYes(dir, "https://another.test", "claude");
  both(c.agent);
  offer({ more: ["claude"], jobs: [job({ ai: "claude" })] });
  await until(() => said().some((s) => s.type === "error"));
  expect(said().at(-1)).toMatchObject({ kind: "failed", says: expect.stringMatching(/^Not started: .*say yes.*qixi-connect allow claude$/) });
  await until(() => spoken().length > 1);
  expect([[...new Set(spoken())], c.looks(), asked.length]).toEqual([["codex"], 0, 0]);
  expect(client!.status().ais.find((l) => l.ai === "claude")?.off).toContain("allow claude");
  // Codex goes on without a question.
  offer({ more: ["claude"], jobs: [job({ id: "j2" })] });
  await until(() => said("j2").some((s) => s.type === "done"));
  sayYes(dir, qixi, "claude");
  offer({ more: ["claude"], jobs: [] });
  await until(() => spoken().at(-1) === "codex,claude");
  offer({ more: ["claude"], jobs: [job({ id: "j3", ai: "claude" })] });
  await until(() => said("j3").some((s) => s.type === "done"));
  expect(client!.status().ais).toHaveLength(2);
});

it("a question from a shared room goes without Qixi, key and conversation, is counted apart, and leaves the person's own chat its places (Q0570)", async () => {
  rememberConversation(dir, "conversation-0");
  start();
  await until(() => held);
  offer({ jobs: [job({ id: "r1", chat: "room", text: "wait", words: true, conversation: "conversation-0", minutes: 20 }), job({ id: "r2", chat: "room 2", text: "wait", words: true }), job({ id: "r3", chat: "room 3", text: "wait", words: true })] });
  await until(() => asked.length === 2);
  for (const a of asked) expect([a.qixi, a.conversation, a.ms]).toEqual([undefined, undefined, expect.any(Number)]);
  expect(asked[0]!.ms).toBe(120_000);
  // Both of the person's own places are free all the same.
  offer({ jobs: [job({ id: "j1", text: "hello" }), job({ id: "j2", chat: "d", text: "wait" })] });
  await until(() => asked.length === 4);
  expect(asked.slice(2).every((a) => a.qixi?.key === KEY)).toBe(true);
  await until(() => said("j1").some((s) => s.type === "done"));
  expect(said("j1").some((s) => s.type === "conversation")).toBe(true);
  expect(said("r1").some((s) => s.type === "conversation")).toBe(false);
  expect(said("r3")).toEqual([]); // One too many: never taken.
  offer({ stop: ["r1", "r2", "j2"] });
  await until(() => said("r1").at(-1)?.type === "error" && said("r2").at(-1)?.type === "error");
  // The place is free again.
  offer({ jobs: [job({ id: "r4", chat: "room", text: "hello", words: true })] });
  await until(() => said("r4").some((s) => s.type === "done"));
  expect(seen.find((s) => s.path === "/computer/next")!.body.program).toBe("0.6.0");
});

/** One that would answer as Antigravity. */
const agy = () => both({ ...fake, ai: "antigravity", there: () => true, look: async () => ({ ai: "antigravity", state: "ready" }) });
const asksNow = () => (seen.findLast((s) => s.path === "/computer/next")!.body as NextRequest).asks;

it("no word of a server starts Antigravity: only a yes at this computer, for this Qixi, does (Q0571)", async () => {
  sayYes(dir, "https://another.test", "antigravity");
  agy();
  // All that a server could say of it: nothing is off, and names that no Qixi has.
  offer({ more: ["antigravity" as never], off: [], ...({ on: ["antigravity"], yes: ["antigravity"] } as object), jobs: [job({ ai: "antigravity" }), job({ id: "r1", ai: "antigravity", words: true })] });
  await until(() => said().some((s) => s.type === "error") && said("r1").some((s) => s.type === "error"));
  expect(said().at(-1)).toMatchObject({ says: expect.stringMatching(/^Not started: .*say yes.*qixi-connect allow antigravity$/) });
  await until(() => spoken().length > 1);
  expect([[...new Set(spoken())], asked.length, asksNow()]).toEqual([["codex"], 0, ["antigravity"]]);
  sayYes(dir, qixi, "antigravity");
  offer({});
  await until(() => spoken().at(-1) === "codex,antigravity");
  expect(asksNow()).toBeUndefined();
  offer({ jobs: [job({ id: "j2", ai: "antigravity" })] });
  await until(() => said("j2").some((s) => s.type === "done"));
});

it("turned off in Qixi it isn't looked for or started, also after a restart, until it is turned on there (Q0571)", async () => {
  sayYes(dir, qixi, "antigravity");
  agy();
  await until(() => held && spoken().at(-1) === "codex,antigravity");
  offer({ off: ["antigravity", "codex" as never, "something-newer" as never] });
  await until(() => spoken().at(-1) === "codex");
  expect([loadLink(dir)?.off, asksNow()]).toEqual([["antigravity"], undefined]);
  expect(client!.status().ais.find((a) => a.ai === "antigravity")?.off).toMatch(/turned off in Qixi/);
  offer({ off: ["antigravity"], jobs: [job({ ai: "antigravity" })] });
  await until(() => said().some((s) => s.type === "error"));
  expect(said().at(-1)).toMatchObject({ says: expect.stringMatching(/^Not started: turned off in Qixi/) });
  client!.stop();
  await client!.over;
  seen = [], held = undefined;
  agy();
  await until(() => held);
  expect(spoken()[0]).not.toContain("antigravity");
  offer({});
  await until(() => spoken().at(-1) === "codex,antigravity");
  expect(loadLink(dir)?.off).toBeUndefined();
  expect(asked).toHaveLength(0);
});

it("a yes is for one Qixi, whichever of its knowledge bases the line came from, and can be taken back (Q0571)", () => {
  sayYes(dir, "https://qixi.test/k/one", "antigravity");
  expect(["https://qixi.test", "https://qixi.test/k/two", "https://qixi.test:8443", "https://other.test", "http://qixi.test"].map((q) => saidYes(dir, q, "antigravity"))).toEqual([true, true, false, false, false]);
  expect(saidYes(dir, "https://qixi.test", "claude")).toBe(false);
  sayNo(dir, "https://qixi.test/k/two", "antigravity");
  expect(saidYes(dir, "https://qixi.test/k/one", "antigravity")).toBe(false);
});

it("a no in a terminal ends the answer that runs, and no other one (Q0571)", async () => {
  sayYes(dir, qixi, "antigravity");
  agy();
  await until(() => held);
  offer({ jobs: [job({ ai: "antigravity", text: "wait" }), job({ id: "j2", chat: "d", text: "wait" })] });
  await until(() => asked.length === 2);
  sayNo(dir, qixi, "antigravity");
  await until(() => asked.find((a) => a.signal.aborted));
  await until(() => said().at(-1)?.type === "error");
  expect(asked.filter((a) => a.signal.aborted)).toHaveLength(1);
  expect(said("j2").some((s) => s.type === "error")).toBe(false);
});
