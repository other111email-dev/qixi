/** Rules, reports and blocks (Q0420) as people in browsers, their agents and the admins have them, through the real session. */
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AccessLevel, type Actor, askedIn, connectSession, REPORT_LIMITS, RULES_VERSION, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { WebSocket as WS } from "ws";

const cfg = (process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-safe-cfg-")));
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-safe-kb-"));
process.env.ZHINU_FEATURES = "rooms";
const { Gate } = await import("../access/gate.ts"), { AccessStore } = await import("../access/store.ts"), { serve } = await import("../index.ts"), { saysOk } = await import("./says-ok.fixture.ts");
const { Reports } = await import("./reports.ts");

let http: Server, port = 0;
const store = new AccessStore(), gate = new Gate({ signIn: true, store }), open: SessionClient[] = [];
const why = (p: Promise<unknown>) => p.then(() => "", (e: Error) => e.message);
const b64 = (s: string) => Buffer.from(s).toString("base64");
async function connect(actor: Actor, headers: Record<string, string>) {
  const c = await connectSession(`ws://127.0.0.1:${port}/rpc`, actor, class extends WS { constructor(url: string) { super(url, { headers }); } } as never, 5000);
  open.push(c);
  return c;
}
async function enter(person: string, level: AccessLevel) {
  const { token } = store.redeem(store.invite({ person, level, by: "test" }).code, "")!;
  return connect({ kind: "human", id: person }, { cookie: `qixi_device_${port}=${token}`, origin: `http://127.0.0.1:${port}` });
}
let nth = 0;
const agent = async (of: SessionClient, name: string) => connect({ kind: "agent", id: `${name}-${++nth}`, model: "m", provider: "p" }, { authorization: `Bearer ${(await of.call("ai.program.add", { name })).key}` });
const last = async (c: SessionClient, room = "general") => (await c.call("rooms.read", { room })).messages.at(-1)!;
const reports = async (c: SessionClient) => (await c.call("report.list", {})).reports;
const told: { person?: string; what?: string; who?: string }[] = [];

let ben: SessionClient, ada: SessionClient, mei: SessionClient, lan: SessionClient;
beforeAll(async () => {
  http = await serve(0, { fixtures: join(import.meta.dirname, "../../../../fixtures/kicad") }, { gate });
  port = (http.address() as AddressInfo).port;
  ben = await enter("Ben", "owner");
  mei = await enter("Mei", "editor");
  lan = await enter("Lan", "editor");
}, 60_000);
afterAll(() => {
  for (const c of open) c.close();
  http.close();
});
beforeEach(() => void (told.length = 0));

describe("the rules", () => {
  it("come once before one writes, for a person's agent too, and nothing is lost or written before", async () => {
    for (const p of [mei.call("rooms.write", { room: "general", text: "hello" }), mei.call("rooms.start", { title: "New" })]) expect(askedIn(await why(p))).toEqual({ rules: RULES_VERSION });
    const robot = await agent(mei, "Robot");
    expect(askedIn(await why(robot.call("rooms.write", { room: "general", text: "hello" })))).toEqual({ rules: RULES_VERSION });
    expect((await ben.call("rooms.read", { room: "general" })).messages).toEqual([]);
    expect(await why(robot.call("safety.rules", { version: RULES_VERSION }))).toMatch(/no program says it|person/);
    expect(await why(mei.call("safety.rules", { version: RULES_VERSION + 1 }))).toMatch(/have changed/);
    expect((await mei.call("safety.rules", { version: RULES_VERSION })).rules).toEqual({ at: expect.any(String) });
    await mei.call("rooms.write", { room: "general", text: "hello" });
    await robot.call("rooms.write", { room: "general", text: "beep" });
    // Reading needs no OK.
    expect((await lan.call("rooms.read", { room: "general" })).messages.map((m) => m.text)).toEqual(["hello", "beep"]);
    for (const c of [ben, mei, lan]) await saysOk(c);
  });
});

describe("an agent called in a room", () => {
  it("is asked about once, one's own and another's, and the message isn't written before", async () => {
    const c = await enter("Kim", "editor");
    await agent(mei, "Codex");
    await mei.call("rooms.mine", { whenCalled: "itself" });
    await c.call("safety.rules", { version: RULES_VERSION });
    const n = (await mei.call("rooms.read", { room: "general" })).messages.length, a = askedIn(await why(c.call("rooms.write", { room: "general", text: "@Mei's agent what is R1?" })));
    expect(a).toEqual({ ai: { id: `agent:${store.personId("Mei")}`, name: "Mei's agent", way: "a program of theirs, and the maker of its AI" } });
    expect((await mei.call("rooms.read", { room: "general" })).messages).toHaveLength(n);
    // Calling the person asks nothing: no AI gets it by that.
    await c.call("rooms.write", { room: "general", text: "@Mei what is R1?" });
    await c.call("safety.ai.ok", (a as { ai: { id: string; name: string } }).ai);
    expect((await c.call("rooms.write", { room: "general", text: "@Mei's agent what is R1?" })).calls).toEqual([expect.objectContaining({ agent: true, state: "yes" })]);
    const own = await agent(c, "Mine");
    expect(askedIn(await why(c.call("rooms.write", { room: "general", text: "@my agent hello" })))).toMatchObject({ ai: { name: "your own agent" } });
    // Its agent can't call for it either, and isn't one that may say yes.
    await c.call("safety.ai.withdraw", { id: `agent:${store.personId("Mei")}` });
    expect(askedIn(await why(own.call("rooms.write", { room: "general", text: "@Mei's agent hello" })))).toMatchObject({ ai: { name: "Mei's agent" } });
    await mei.call("rooms.mine", { whenCalled: "ask" });
    store.removePerson("Kim");
  });
});

describe("a report", () => {
  it("goes to the admins as it was, with its file, also when the message is taken back", async () => {
    const m = await mei.call("rooms.write", { room: "general", text: "something nasty", files: [{ name: "a.md", data: b64("nasty too") }] });
    const about = { message: { room: "general", id: m.id } };
    expect(await lan.call("report.preview", { about })).toEqual({ admins: 1, message: { by: "Mei", text: "something nasty", files: ["a.md"] } });
    expect(await lan.call("report.send", { about, reason: "harassment", words: " It is about me " })).toEqual({ admins: 1 });
    await mei.call("rooms.remove", { room: "general", message: m.id });
    const [r] = await reports(ben);
    expect(r).toMatchObject({ by: "Lan", reason: "harassment", words: "It is about me", about: { kind: "message", by: "Mei", here: true, text: "something nasty", files: [{ name: "a.md", kept: true }] } });
    expect(Buffer.from((await ben.call("report.file", { id: r!.id, file: 0 })).data, "base64").toString()).toBe("nasty too");
    expect((await ben.call("safety.mine", {})).reports).toBe(1);
    expect(await why(ben.call("report.remove", { id: r!.id }))).toMatch(/took it back already/);
    // Done: it stays 30 days, and is deleted then, file and all.
    const done = (await ben.call("report.done", { id: r!.id, done: true })).reports[0]!;
    expect(Date.parse(done.until) - Date.parse(done.done!.at)).toBe(REPORT_LIMITS.doneDays * 86_400_000);
    const later = new Reports(cfg, () => Date.parse(done.until) + 1);
    later.tidy();
    expect(later.list()).toEqual([]);
    expect(existsSync(join(cfg, "reports")) ? readdirSync(join(cfg, "reports")) : []).toEqual([]);
  });

  it("nobody but the admins sees one, and none about oneself", async () => {
    const m = await ben.call("rooms.write", { room: "general", text: "the admin says something" }), about = { message: { room: "general", id: m.id } };
    // The only admin: there is nobody, and it is said.
    expect(await mei.call("report.preview", { about })).toMatchObject({ admins: 0, aboutAdmin: true });
    expect(await why(mei.call("report.send", { about, reason: "other" }))).toMatch(/no other server admin/);
    ada = await saysOk(await enter("Ada", "owner"));
    expect(await mei.call("report.preview", { about })).toMatchObject({ admins: 1, aboutAdmin: true });
    await mei.call("report.send", { about, reason: "other" });
    const [r] = await reports(ada);
    expect(r).toMatchObject({ about: { by: "Ben" } });
    expect(await reports(ben)).not.toContainEqual(expect.objectContaining({ id: r!.id }));
    expect(await why(ben.call("report.done", { id: r!.id, done: true }))).toMatch(/isn't here/);
    for (const c of [mei, lan]) for (const [k, p] of [["report.list", {}], ["report.done", { id: r!.id, done: true }], ["report.remove", { id: r!.id }], ["report.file", { id: r!.id, file: 0 }]] as const) expect(await why(c.call(k, p as never)), k).toMatch(/server admin/);
    expect((await mei.call("safety.mine", {})).reports).toBeUndefined();
    // Another admin takes the message back from there; the report keeps it.
    expect((await ada.call("report.remove", { id: r!.id })).reports[0]).toMatchObject({ removed: { by: "Ada" }, about: { text: "the admin says something" } });
    expect(await last(mei)).toMatchObject({ removed: true });
  });

  it("of an answer in one's own chat is what the person sent, and says nothing of the question unless it is there", async () => {
    await mei.call("report.send", { about: { answer: { ai: "Sonnet", text: "Do something dangerous" } }, reason: "violence" });
    await mei.call("report.send", { about: { answer: { ai: "Sonnet", text: "Do something else", question: "What now?" } }, reason: "violence" });
    expect(await why(mei.call("report.send", { about: { answer: { ai: "Sonnet", text: "Do something dangerous" } }, reason: "spam" }))).toMatch(/reported this already/);
    const [b, a] = (await reports(ada)).filter((r) => r.about.kind === "answer");
    expect([a!.about, b!.about]).toEqual([{ kind: "answer", ai: "Sonnet", text: "Do something dangerous" }, { kind: "answer", ai: "Sonnet", text: "Do something else", question: "What now?" }]);
    expect(await why(mei.call("report.send", { about: { answer: { ai: "x", text: "y".repeat(REPORT_LIMITS.answer + 1) } }, reason: "other" }))).toMatch(/may have/);
  });

  it("is about what the asker can read, never what the page says it is", async () => {
    expect(await why(mei.call("report.send", { about: { message: { room: "general", id: "nothere" } }, reason: "spam" }))).toMatch(/isn't there/);
    expect(await why(mei.call("report.send", { about: { person: "Somebody" }, reason: "spam" }))).toMatch(/nobody else of that name/);
    expect(await why(mei.call("report.send", { about: { person: "Lan" }, reason: "nonsense" as never }))).toMatch(/Choose/);
  });

  it("a flood is held back, and one person's doesn't stop another's", async () => {
    let sent = 0, no = "";
    for (let i = 0; i < REPORT_LIMITS.hour + 3 && !no; i++) (no = await why(lan.call("report.send", { about: { answer: { ai: "x", text: `n ${i}` } }, reason: "spam" }))) || sent++;
    expect(sent).toBeLessThan(REPORT_LIMITS.hour);
    expect(sent).toBeGreaterThan(REPORT_LIMITS.hour - 4);
    expect(no).not.toBe("");
    expect(await why(mei.call("report.send", { about: { person: "Lan" }, reason: "spam" }))).toBe("");
  });
});

describe("a blocked person", () => {
  it("is folded, calls nobody, and isn't told; an admin still acts", async () => {
    await agent(lan, "Codex");
    await lan.call("rooms.mine", { whenCalled: "itself" });
    const told: string[] = [];
    const notices = gate.notices as unknown as { tell: unknown }, was = notices.tell;
    notices.tell = (f: { person?: string; what?: string }) => void told.push(`${f.person} ${f.what}`);
    const before = await mei.call("rooms.write", { room: "general", text: "@Lan @Lan's agent hello" });
    expect(before.calls!.map((c) => c.state)).toContain("yes");
    expect((await lan.call("safety.block", { message: { room: "general", id: before.id } })).blocks).toEqual([expect.objectContaining({ name: "Mei" })]);
    told.length = 0;
    const m = await mei.call("rooms.write", { room: "general", text: "@Lan @Lan's agent are you there?" });
    expect(m.calls!.find((c) => c.agent)!.state).toBe("off"); // what "Not now" looks like
    expect(told).toEqual([]);
    expect(await last(lan)).toMatchObject({ id: m.id, by: "Mei", blocked: true, text: "@Lan @Lan's agent are you there?" });
    expect((await last(ben)).blocked).toBeUndefined();
    // Her agent hears that it is there, not what it says; Mei's agent is Mei.
    const robot = await agent(lan, "Reader");
    const seen = await last(robot);
    expect(seen).toMatchObject({ blocked: true });
    expect(JSON.stringify(seen)).not.toContain("are you there");
    const hers = await agent(mei, "Meis");
    await hers.call("rooms.write", { room: "general", text: "by the agent" });
    expect(await last(lan)).toMatchObject({ blocked: true, agent: { program: "Meis" } });
    // What Mei hears of it: nothing.
    expect(JSON.stringify([await mei.call("safety.mine", {}), await mei.call("rooms.people", { room: "general" }), await mei.call("rooms.list", {})])).not.toMatch(/blocked/i);
    // Undone.
    const { blocks } = await lan.call("safety.mine", {});
    expect((await lan.call("safety.unblock", { id: blocks[0]!.id })).blocks).toEqual([]);
    expect((await last(lan)).blocked).toBeUndefined();
    // An admin: the message folds, the taking back works.
    await lan.call("safety.block", { person: "Ben" });
    const x = await lan.call("rooms.write", { room: "general", text: "mine" });
    await ben.call("rooms.remove", { room: "general", message: x.id });
    expect(await last(lan)).toMatchObject({ removed: true });
    notices.tell = was;
  });

  it("when somebody leaves the server, what they said once goes, and their reports lose their name", async () => {
    const kim = await saysOk(await enter("Kim", "editor")), id = store.personId("Kim")!;
    await kim.call("safety.block", { person: "Mei" });
    await lan.call("safety.block", { person: "Kim" });
    await kim.call("report.send", { about: { person: "Mei" }, reason: "spam", words: "my own words" });
    await kim.call("report.send", { about: { answer: { ai: "x", text: "from Kim's chat" } }, reason: "spam" });
    expect(readFileSync(join(cfg, "safety.json"), "utf8")).toContain(id);
    await ada.call("access.removePerson", { person: "Kim" });
    await expect.poll(() => readFileSync(join(cfg, "safety.json"), "utf8")).not.toContain(id);
    const kept = readFileSync(join(cfg, "reports.json"), "utf8");
    for (const no of [id, "Kim", "my own words"]) expect(kept, no).not.toContain(no);
    expect((await reports(ada)).filter((r) => r.about.kind === "person")).not.toEqual([]); // about Mei: it still waits for an admin
  });
});

describe("/terms", () => {
  it("opens signed out and says that nobody has filled in who runs the server", async () => {
    const r = await fetch(`http://127.0.0.1:${port}/terms`), body = await r.text();
    expect(r.status).toBe(200);
    expect(body).toContain("Nobody has filled in who runs this Qixi");
    expect(body).not.toMatch(/mailto:|<script|lawyer|liab/i);
    expect((await fetch(`http://127.0.0.1:${port}/terms/x`)).status).toBe(401);
  });
});
