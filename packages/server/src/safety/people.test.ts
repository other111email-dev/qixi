/** Rules, reports and blocks (Q0420) as people in browsers, their agents and the admins have them, through the real session. */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AccessLevel, type Actor, askedOf, connectSession, REPORT_LIMITS, RULES_VERSION, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket as WS } from "ws";

const cfg = (process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-safe-cfg-")));
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-safe-kb-"));
process.env.ZHINU_FEATURES = "rooms";
const { Gate } = await import("../access/gate.ts"), { AccessStore } = await import("../access/store.ts"), { serve } = await import("../index.ts"), { saysOk } = await import("./says-ok.fixture.ts");
const { Reports } = await import("./reports.ts"), { SafetyOfKb, SafetyStore } = await import("./store.ts"), { Room } = await import("../rooms/store.ts"), { backFromOlder, FOR_NEWER } = await import("./kept.ts");

let http: Server, port = 0;
const store = new AccessStore(), gate = new Gate({ signIn: true, store }), open: SessionClient[] = [];
const err = (p: Promise<unknown>) => p.then(() => undefined, (e: Error) => e);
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
    for (const p of [mei.call("rooms.write", { room: "general", text: "hello" }), mei.call("rooms.start", { title: "New" })]) expect(askedOf(await err(p))).toEqual({ rules: RULES_VERSION });
    const robot = await agent(mei, "Robot");
    expect(askedOf(await err(robot.call("rooms.write", { room: "general", text: "hello" })))).toEqual({ rules: RULES_VERSION });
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
    const n = (await mei.call("rooms.read", { room: "general" })).messages.length, a = askedOf(await err(c.call("rooms.write", { room: "general", text: "@Mei's agent what is R1?" })));
    expect(a).toEqual({ ai: { id: `agent:${store.personId("Mei")}`, name: "Mei's agent", way: "a program of theirs, and the maker of its AI" } });
    expect((await mei.call("rooms.read", { room: "general" })).messages).toHaveLength(n);
    // Calling the person asks nothing: no AI gets it by that.
    await c.call("rooms.write", { room: "general", text: "@Mei what is R1?" });
    await c.call("safety.ai.ok", (a as { ai: { id: string; name: string } }).ai);
    expect((await c.call("rooms.write", { room: "general", text: "@Mei's agent what is R1?" })).calls).toEqual([expect.objectContaining({ agent: true, state: "yes" })]);
    const own = await agent(c, "Mine");
    expect(askedOf(await err(c.call("rooms.write", { room: "general", text: "@my agent hello" })))).toMatchObject({ ai: { name: "your own agent" } });
    await mei.call("rooms.mine", { whenCalled: "ask" });
    store.removePerson("Kim");
  });

  it("by somebody's own agent: it is told plainly that only its person can say OK, and the person finds the question in Your account", async () => {
    const c = await saysOk(await enter("Joe", "editor")), to = `agent:${store.personId("Mei")}`, tells: { person?: string; what?: string }[] = [];
    const notices = gate.notices as unknown as { tell: unknown }, was = notices.tell;
    notices.tell = (f: { person?: string; what?: string }) => void tells.push(f);
    const own = await agent(c, "Mine"), n = (await mei.call("rooms.read", { room: "general" })).messages.length;
    const no = (await err(own.call("rooms.write", { room: "general", text: "@Mei's agent hello" })))!;
    expect(no.message).toMatch(/^Nothing was written\. .*Mei's agent.*only they can.*"Your account".*"OK, it may".*Without calling it you can write it now\.$/);
    expect(no.message).not.toMatch(/qixi-asks/);
    await why(own.call("rooms.write", { room: "general", text: "@Mei's agent hello?" }));
    expect((await mei.call("rooms.read", { room: "general" })).messages).toHaveLength(n);
    // Told once, not at each try.
    expect(tells.filter((t) => t.what === "ok")).toEqual([expect.objectContaining({ person: store.personId("Joe") })]);
    const { asks } = await c.call("chat.status", {});
    expect(asks).toEqual([expect.objectContaining({ id: to, name: "Mei's agent" })]);
    // Nobody else's question, and not the agent's to answer.
    expect((await mei.call("chat.status", {})).asks).toBeUndefined();
    expect((await own.call("chat.status", {})).asks).toBeUndefined();
    expect(await why(own.call("safety.ai.ok", { id: to, name: "Mei's agent" }))).not.toBe("");
    await c.call("safety.ai.ok", { id: to, name: asks![0]!.name });
    expect((await c.call("chat.status", {})).asks).toBeUndefined();
    await own.call("rooms.write", { room: "general", text: "@Mei's agent hello" });
    expect(await last(mei)).toMatchObject({ text: "@Mei's agent hello" });
    notices.tell = was;
    store.removePerson("Joe");
  });
});

describe("a report", () => {
  it("goes to the admins as it was, with its file, also when the message is taken back", async () => {
    const m = await mei.call("rooms.write", { room: "general", text: "something nasty", files: [{ name: "a.md", data: b64("nasty too") }] });
    const about = { message: { room: "general", id: m.id } };
    expect(await lan.call("report.preview", { about })).toEqual({ admins: 1, message: { by: "Mei", text: "something nasty", files: ["a.md"], at: m.at, title: (await ben.call("rooms.read", { room: "general" })).room.title } });
    expect(await lan.call("report.send", { about, reason: "harassment", words: " It is about me " })).toEqual({ admins: 1 });
    await mei.call("rooms.remove", { room: "general", message: m.id });
    const [r] = await reports(ben);
    expect(r).toMatchObject({ by: "Lan", reason: "harassment", words: "It is about me", about: { kind: "message", by: "Mei", here: true, text: "something nasty", files: [{ name: "a.md", kept: true }] } });
    expect(Buffer.from((await ben.call("report.file", { id: r!.id, file: 0 })).data, "base64").toString()).toBe("nasty too");
    const was = await ben.call("safety.mine", {});
    expect(was.reports).toBe(1);
    expect(await why(ben.call("report.remove", { id: r!.id }))).toMatch(/took it back already/);
    // Done: it stays 30 days, and is deleted then, file and all.
    const done = (await ben.call("report.done", { id: r!.id, done: true })).reports[0]!;
    const now = (await ben.call("safety.mine", {})).reportsAs;
    expect([now === was.reportsAs, (await ben.call("report.list", {})).as]).toEqual([false, now]);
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
    // In the same millisecond, as it happens on a fast computer: the list still has a firm order.
    const clock = gate.reports as unknown as { now: () => number }, was = clock.now, at = Date.now();
    clock.now = () => at;
    await mei.call("report.send", { about: { answer: { ai: "Sonnet", text: "Do something dangerous" } }, reason: "violence" });
    await mei.call("report.send", { about: { answer: { ai: "Sonnet", text: "Do something else", question: "What now?" } }, reason: "violence" });
    clock.now = was;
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

  it("many at once: one is on its way at a time, and only its files are read", async () => {
    const m = await mei.call("rooms.write", { room: "general", text: "look at this", files: [{ name: "big.md", data: b64("x".repeat(50_000)) }] }), reads = vi.spyOn(Room.prototype, "file_");
    const all = await Promise.all(Array.from({ length: 60 }, () => why(lan.call("report.send", { about: { message: { room: "general", id: m.id } }, reason: "spam" }))));
    expect(all.filter((x) => x === "")).toHaveLength(1);
    expect(all.filter((x) => x && !/still being sent|already/.test(x))).toEqual([]);
    expect(reads).toHaveBeenCalledTimes(1);
    reads.mockRestore();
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

  it("who isn't in the knowledge base any more stays folded, and its process hears no name of them", () => {
    const s = new SafetyStore(mkdtempSync(join(tmpdir(), "zhinu-blocks-"))), of = new SafetyOfKb();
    s.block({ id: "l", name: "Lan" }, { name: "Mei", person: "m" });
    of.set(JSON.parse(JSON.stringify(s.here(["l"])))); // Mei isn't in it
    expect(of.blocked({ name: "Lan", id: "l" }, { person: "m" })).toBe(true);
    expect(of.blocked({ name: "Lan", id: "l" }, { person: "x" })).toBe(false);
    expect(JSON.stringify(s.here(["l"]))).not.toContain("Mei");
    expect(s.here([])).toEqual([]);
  });

  it("a deleted account leaves an id without a name in others' blocks, also beside a Discord number, and none of their OKs to its agent", () => {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-gone-")), s = new SafetyStore(dir), lan = { id: "l", name: "Lan" };
    s.block(lan, { name: "Mei Secretname", person: "m", discord: "42" });
    s.agree(lan, { id: "agent:m", name: "Mei Secretname's agent" });
    s.agree(lan, { id: "anthropic", name: "Anthropic" });
    s.forget("m");
    s.forget("m");
    expect(readFileSync(join(dir, "safety.json"), "utf8")).not.toContain("Secretname");
    expect([s.blocked(lan, { person: "m" }), s.blocked(lan, { discord: "42" }), s.agreed(lan, "agent:m"), s.agreed(lan, "anthropic")]).toEqual([true, true, false, true]);
    expect(s.mine(lan).blocks).toEqual([expect.objectContaining({ name: "Somebody who isn't here any more" })]);
  });

  it("when somebody leaves the server, what they said once goes, and their reports lose their name", async () => {
    const kim = await saysOk(await enter("Kim", "editor")), id = store.personId("Kim")!;
    await kim.call("safety.block", { person: "Mei" });
    await lan.call("safety.block", { person: "Kim" });
    await kim.call("report.send", { about: { person: "Mei" }, reason: "spam", words: "my own words" });
    await kim.call("report.send", { about: { answer: { ai: "x", text: "from Kim's chat" } }, reason: "spam" });
    expect(readFileSync(join(cfg, "safety.json"), "utf8")).toContain(id);
    await ada.call("access.removePerson", { person: "Kim" });
    const said = () => JSON.parse(readFileSync(join(cfg, "safety.json"), "utf8")) as { people: Record<string, unknown> };
    await expect.poll(() => said().people[id]).toBeUndefined();
    // Whom Lan blocked: the id alone, so what Kim wrote stays folded.
    expect(JSON.stringify(said())).not.toContain("Kim");
    expect((await lan.call("safety.mine", {})).blocks).toContainEqual(expect.objectContaining({ name: "Somebody who isn't here any more" }));
    const kept = readFileSync(join(cfg, "reports.json"), "utf8");
    for (const no of [id, "Kim", "my own words"]) expect(kept, no).not.toContain(no);
    expect((await reports(ada)).filter((r) => r.about.kind === "person")).not.toEqual([]); // about Mei: it still waits for an admin
  });
});

describe("back from an older version", () => {
  it("what was put aside is there again at the start; what is there already isn't overwritten", () => {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-back-")), aside = join(dir, FOR_NEWER), lan = { id: "l", name: "Lan" };
    mkdirSync(aside);
    new SafetyStore(aside).block(lan, { name: "Mei", person: "m" });
    new Reports(aside).add({ by: { name: "Lan", person: "l" }, reason: "spam", words: "", about: { kind: "answer", ai: "x", text: "y" } } as never, []);
    const g = new Gate({ signIn: true, store: new AccessStore(dir) });
    expect([g.safety.blocked(lan, { person: "m" }), existsSync(aside)]).toEqual([true, false]);
    g.close();
    mkdirSync(aside);
    writeFileSync(join(aside, "safety.json"), "older");
    const said = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(backFromOlder(dir)).toEqual([]);
    expect(said.mock.calls.join()).toMatch(/there twice/);
    said.mockRestore();
    expect(new SafetyStore(dir).blocked(lan, { person: "m" })).toBe(true);
  });

  it("whose account waits to be deleted has all seven days again after an older version ran, which told them nothing (Q0400)", () => {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-back-")), aside = join(dir, FOR_NEWER), now = Date.parse("2026-12-30T12:00:00.000Z"), old = "2026-12-20T00:00:00.000Z";
    const l = (id: string, more = {}) => ({ id, name: id, at: old, until: old, seen: old, done: [], ...more }), file = join(dir, "leaving.json");
    mkdirSync(aside);
    writeFileSync(join(aside, "leaving.json"), JSON.stringify({ schemaVersion: 1, leaving: [l("mei", { wait: old }), l("gus", { gone: true, done: ["shared"] })] }));
    expect(backFromOlder(dir, now)).toEqual(["leaving.json"]);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ schemaVersion: 1, leaving: [l("mei", { until: "2027-01-06T12:00:00.000Z", seen: "2026-12-30T12:00:00.000Z" }), l("gus", { gone: true, done: ["shared"] })] });
    expect(existsSync(aside)).toBe(false);
    // One that can't be read comes back as it is: it deletes nobody.
    rmSync(file);
    mkdirSync(aside);
    writeFileSync(join(aside, "leaving.json"), "{");
    expect(backFromOlder(dir, now)).toEqual(["leaving.json"]);
    expect(readFileSync(file, "utf8")).toBe("{");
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
