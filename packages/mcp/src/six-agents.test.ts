/**
 * A rehearsal of an evening on which six agents of two people build one thing together (Q0125, docs/car-swarm.md): stand-ins without a
 * model, over the real /mcp of a real Qixi in its own process, which is stopped and started in the middle. The second test counts which
 * limit stands in the way first; ZHINU_SHOW=1 prints the numbers.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { type Actor, connectSession, ROOM_LIMITS, ROOM_WATCH_SAYS as SAYS, type SessionClient, TASK_LIMITS } from "@zhinu/core";
import { saysOk } from "../../server/src/safety/says-ok.fixture.ts";
import { afterAll, beforeAll, expect, it } from "vitest";

const top = mkdtempSync(join(tmpdir(), "zhinu-six-")), kb = join(top, "kb"), cfg = (process.env.ZHINU_CONFIG_DIR = join(top, "config"));
process.env.ZHINU_KB = kb;
for (const d of [kb, cfg]) mkdirSync(d);
const { AccessStore } = await import("@zhinu/server");
const NAMES = ["Claude Code", "Codex", "Antigravity"] as const, PEOPLE = ["Ben", "George"] as const;
type Name = (typeof NAMES)[number];

let port = 0, server: ChildProcess | undefined, said = "";
const open: { close(): unknown }[] = [], base = () => `http://127.0.0.1:${port}`;
const freePort = () => new Promise<number>((ok) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = (s.address() as AddressInfo).port; s.close(() => ok(p)); }); });
async function start(): Promise<void> {
  const { QIXI_SERVER: _s, ...env } = process.env;
  server = spawn(process.execPath, ["--no-warnings", join(import.meta.dirname, "../../../apps/qixi/src/main.ts")], {
    env: { ...env, QIXI_NODE: "source", QIXI_NO_PAGES: "1", QIXI_SIGN_IN: "1", QIXI_PORT: String(port), ZHINU_KB: kb, ZHINU_CONFIG_DIR: cfg, ZHINU_CACHE_DIR: join(top, "cache"), ZHINU_FEATURES: "rooms" }, stdio: ["ignore", "pipe", "pipe"],
  });
  for (const s of [server.stdout!, server.stderr!]) s.on("data", (d) => (said = (said + d).slice(-4000)));
  for (const until = Date.now() + 90_000; ; await new Promise((r) => setTimeout(r, 200))) {
    if (server.exitCode !== null || Date.now() > until) throw new Error(`Qixi didn't start: ${said}`);
    if ((await fetch(`${base()}/mcp`, { method: "POST" }).then((r) => r.status, () => 0)) === 401) return;
  }
}
/** Only the child that this file started, by its handle. */
async function stop(): Promise<void> {
  for (const c of open.splice(0)) await Promise.resolve(c.close()).catch(() => undefined);
  if (!server || server.exitCode !== null || server.signalCode !== null) return;
  const gone = new Promise((ok) => server!.once("exit", ok));
  server.kill("SIGTERM");
  await gone;
}

const store = new AccessStore(), cookies = new Map<string, string>(), keys = new Map<string, string>();
async function person(name: string): Promise<SessionClient> {
  const headers = { cookie: `qixi_device_${port}=${cookies.get(name)}`, origin: base() };
  const Socket = class extends WebSocket { constructor(url: string) { super(url, { headers } as never); } };
  const c = await connectSession(`${base().replace("http", "ws")}/rpc`, { kind: "human", id: name } as Actor, Socket as never, 30_000);
  open.push(c);
  return saysOk(c);
}
interface Standin { who: string; name: Name; id: string; c: Client }
async function standin(who: string, name: Name): Promise<Standin> {
  const id = `${who}'s ${name}`, c = new Client({ name: name.toLowerCase().replace(" ", "-"), version: "0" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base()}/mcp`), { requestInit: { headers: { authorization: `Bearer ${keys.get(id)}` } } }) as never);
  await c.listTools();
  open.push(c);
  return { who, name, id, c };
}
const all = () => Promise.all(PEOPLE.flatMap((p) => NAMES.map((n) => standin(p, n))));
const tool = async (s: Standin, name: string, args: Record<string, unknown> = {}) => {
  const r = (await s.c.callTool({ name, arguments: args })) as { content: { text?: string }[]; isError?: boolean };
  return { text: r.content.map((x) => x.text ?? "").join("\n"), error: !!r.isError };
};
const ok = async (s: Standin, name: string, args: Record<string, unknown> = {}) => {
  const r = await tool(s, name, args);
  if (r.error) throw new Error(`${s.id}, ${name}: ${r.text}`);
  return r.text;
};
/** What a program that listens hears, as curl would. `again`: the same command once more, as it is told to. */
interface Ear { out(): string; ended: Promise<void>; again(): Promise<Ear> }
async function listen(s: Standin): Promise<Ear> {
  const m = /Bearer (\S+)" "(http[^"]+)"/.exec(await ok(s, "rooms_watch"))!;
  const run = async (): Promise<Ear> => {
    let out = "";
    const r = await fetch(m[2]!, { headers: { authorization: `Bearer ${m[1]}` } }), read = r.body!.getReader(), text = new TextDecoder();
    const ended = (async () => { for (;;) { const x = await read.read(); if (x.done) return; out += text.decode(x.value); } })().catch(() => undefined);
    await expect.poll(() => out).toContain(SAYS.listening);
    return { out: () => out, ended, again: run };
  };
  return run();
}
const heard = (x: Ear): string => Object.entries(SAYS).filter(([k, v]) => k !== "listening" && x.out().includes(v)).map(([k]) => k).join();
const log = () => readFileSync(join(kb, "chat/tasks/log.jsonl"), "utf8").trim().split("\n").flatMap((l) => JSON.parse(l) as { task: string; did: string; by?: { name: string; agent?: true; program?: string }; holder?: { name: string; program?: string } }[]);
const whose = (d: { name: string; program?: string } | undefined) => (d ? `${d.name}'s ${d.program}` : "nobody");

beforeAll(async () => {
  port = await freePort();
  for (const name of PEOPLE) {
    cookies.set(name, store.redeem(store.invite({ person: name, level: name === "Ben" ? "owner" : "editor", by: "test" }).code, "")!.token);
    for (const n of NAMES) keys.set(`${name}'s ${n}`, store.addProgram(name, n).key);
  }
  await start();
}, 120_000);
afterAll(stop, 60_000);

const WORK = [
  { id: "Ben's Claude Code", cell: "car", title: "Write down the pins between the boards", part: "R11" },
  { id: "Ben's Codex", cell: "car-code", title: "Write the program for the motors", part: "R12" },
  { id: "Ben's Antigravity", cell: "car-parts", title: "List the parts with their sources", part: "R13" },
  { id: "George's Claude Code", cell: "car-power", title: "Draw the supply and the motor driver", part: "R14" },
  { id: "George's Antigravity", cell: "car-chassis", title: "Place the holes for the board", part: "R15" },
  { id: "George's Codex", cell: "car-wires", title: "List the wires to the motors", part: "R16" },
] as const;

it("each does its own at the same time, through a stop and a start; nothing goes to the wrong one, is done twice or lost", async () => {
  let ben = await person("Ben"), george = await person("George"), six = await all();
  const of = (id: string) => six.find((s) => s.id === id)!, cells = new Map<string, string>();
  for (const w of WORK) cells.set(w.cell, (await ben.call("cell.create", { name: w.cell, project: "car" } as never) as { designId: string }).designId);

  // All six listen at once: three for each person.
  const ears = new Map<string, Ear>();
  for (const s of six) ears.set(s.id, await listen(s));
  expect([...ears.values()].map(heard)).toEqual(["", "", "", "", "", ""]);

  // The lead suggests; the two people add, and each gives to a program of theirs by its name. Each giving wakes that one alone.
  for (const w of WORK) await ok(of("Ben's Claude Code"), "tasks_suggest", { what: w.title, where: `${w.cell}, ${w.part}`, doneWhen: `${w.part} is there`, kind: "change" });
  const suggested = (await ben.call("tasks.list", { state: "open" })).tasks, ids = new Map<string, string>();
  expect(suggested.map((t) => t.title).sort()).toEqual(WORK.map((w) => w.title).sort());
  for (const [i, w] of WORK.entries()) {
    const [who, program] = w.id.split("'s ") as [string, Name], t = suggested.find((x) => x.title === w.title)!, me = who === "Ben" ? ben : george;
    ids.set(w.id, t.id);
    const added = await (i % 2 ? ben : george).call("tasks.do", { task: t.id, lease: t.lease, what: "add" });
    await me.call("tasks.do", { task: t.id, lease: added.lease, what: "give", program });
    await ears.get(w.id)!.ended;
    expect(WORK.map((x) => heard(ears.get(x.id)!))).toEqual(WORK.map((_, k) => (k <= i ? "task" : "")));
  }

  // Each reads its own and nothing else, and all six work at once.
  const reads = async () => new Map(await Promise.all(six.map(async (s) => [s.id, await ok(s, "tasks_read")] as const)));
  const only = (texts: Map<string, string>) => { for (const w of WORK) for (const x of WORK) expect(texts.get(w.id)!.includes(x.title), `${w.id} about ${x.title}`).toBe(w === x); };
  only(await reads());
  await Promise.all(WORK.map(async (w) => {
    await ok(of(w.id), "open_cell", { id: cells.get(w.cell) });
    await ok(of(w.id), "place_part", { part: "Device:R", kicad: true, at: { x: 50, y: 50 }, reference: w.part, value: "1k" });
  }));
  // Ben's window stays where he left it, and George's, who has none open, too.
  expect((await ben.call("state.get", {}))!.designId).toBe(cells.get("car-wires"));
  expect((await tool(await standin("George", "Codex"), "cell_summary")).text).not.toMatch(/car-power|car-chassis|car-wires/);
  expect((await george.call("tasks.here", { id: cells.get("car-code")! })).map((x) => [x.who.name, x.who.agent])).toEqual([["Ben", { program: "Codex", one: true }]]);
  expect((await ben.call("tasks.here", { id: cells.get("car-chassis")! })).map((x) => [x.who.name, x.who.agent])).toEqual([["George", { program: "Antigravity", one: true }]]);
  // Another's task isn't handed in by a program of the same person, nor by one of the same name.
  for (const s of six.filter((x) => x.id !== "Ben's Codex")) expect((await tool(s, "tasks_update", { task: ids.get("Ben's Codex"), number: 1, what: "done", text: "mine" })).error, s.id).toBe(true);

  // All hand in, and Qixi is stopped in the middle of it. What it said yes to is kept; who heard nothing asks again.
  const first = WORK.map((w) => tool(of(w.id), "tasks_update", { task: ids.get(w.id), number: 1, what: "done", text: `Done: ${w.part}` }).then((r) => !r.error, () => false));
  await Promise.race(first);
  await stop();
  const yes = await Promise.all(first), before = log().filter((e) => e.did === "finished").map((e) => e.task);
  for (const [i, w] of WORK.entries()) if (yes[i]) expect(before).toContain(ids.get(w.id));
  await start();
  [ben, george, six] = [await person("Ben"), await person("George"), await all()];
  const left = await reads();
  for (const [i, w] of WORK.entries()) {
    for (const x of WORK) if (x !== w) expect(left.get(w.id)).not.toContain(x.title);
    // Again, also by one that had its yes: it is the same handing in.
    if (!yes[i] || i === 0) await ok(of(w.id), "tasks_update", { task: ids.get(w.id), number: 1, what: "done", text: `Done: ${w.part}` });
  }
  const check = (await ben.call("tasks.list", { state: "check" })).tasks;
  expect(check.map((t) => t.id).sort()).toEqual([...ids.values()].sort());

  // George asks one program by its name for its opinion of what the others did, his own Claude's among it; its own it can't look at.
  const eye = await listen(of("George's Codex")), deaf = await listen(of("George's Claude Code"));
  const looked: string[] = [];
  for (const t of check.filter((x) => x.id !== ids.get("George's Codex"))) {
    const asked = await george.call("tasks.do", { task: t.id, lease: t.lease, what: "look", program: "Codex" });
    looked.push(asked.id);
  }
  await expect(george.call("tasks.do", { task: ids.get("George's Codex")!, lease: 1, what: "look", program: "Codex" })).rejects.toThrow();
  await eye.ended;
  expect([heard(eye), heard(deaf)]).toEqual(["task", ""]);
  const toLook = await ok(of("George's Codex"), "tasks_read");
  for (const id of looked) expect(toLook).toContain(id);
  for (const id of looked) await ok(of("George's Codex"), "tasks_update", { task: id, number: 1, what: "opinion", text: "Looks right", good: true });
  const seen = await Promise.all([...ids.values()].map((id) => ben.call("tasks.get", { task: id })));
  expect(seen.map((t) => t.opinions?.map((o) => [o.by.name, o.by.agent?.program, !!o.own]))).toEqual(WORK.map((w) => (w.id === "George's Codex" ? undefined : [["George", "Codex", w.id.startsWith("George")]])));
  expect(seen.every((t) => t.state === "check")).toBe(true); // an opinion accepts nothing

  for (const [i, t] of seen.entries()) await (i % 2 ? ben : george).call("tasks.do", { task: t.id, lease: t.lease, what: "accept" });
  expect((await ben.call("tasks.list", { state: "done" })).tasks).toHaveLength(6);

  // In the file: each given once, started and finished once, by the one it was given to.
  const kept = log();
  for (const w of WORK) {
    const mine = kept.filter((e) => e.task === ids.get(w.id)), did = (d: string) => mine.filter((e) => e.did === d);
    expect(["taken", "started", "finished", "accepted"].map((d) => did(d).length), w.id).toEqual([1, 1, 1, 1]);
    expect([whose(did("taken")[0]!.holder), whose(did("started")[0]!.by), whose(did("finished")[0]!.by)]).toEqual([w.id, w.id, w.id]);
    expect(did("accepted")[0]!.by!.agent).toBeUndefined();
  }
  // And each cell has its one part, after the stop as before.
  for (const w of WORK) {
    await ben.call("cell.open", { id: cells.get(w.cell)! } as never);
    const text = JSON.stringify(await ben.call("state.get", {} as never));
    for (const x of WORK) expect(text.includes(`"${x.part}"`), `${x.part} in ${w.cell}`).toBe(x === w);
  }
}, 170_000);

it("which limits such an evening meets first", async () => {
  await stop();
  await start(); // what was counted in the last minute is forgotten
  const ben = await person("Ben"), george = await person("George"), six = await all(), of = (id: string) => six.find((s) => s.id === id)!;
  const lead = of("Ben's Claude Code"), found: Record<string, unknown> = {};
  const until = async (most: number, run: (i: number) => Promise<{ error: boolean; text: string }>) => { for (let i = 0; i < most; i++) { const r = await run(i); if (r.error) return { went: i, why: r.text }; } return { went: most, why: "" }; };
  await george.call("rooms.mine", { whenCalled: "itself" });
  await ben.call("rooms.mine", { whenCalled: "itself" });
  const room = (await ben.call("rooms.start", { title: "The car" })).id, go = () => ben.call("rooms.write", { room, text: "Go on" });

  // The lead can't call the other programs of its own person: the task list reaches them.
  await go();
  const own = await tool(lead, "rooms_write", { room, text: "@my Codex your turn" });
  found["a call to another program of the same person"] = own.text;
  expect(await ok(of("Ben's Codex"), "rooms_read")).not.toMatch(/A call to you|calls you in/);

  // Neither person has said OK to the other's agents yet: the first call says so, and only they can.
  await go();
  const asked = await tool(lead, "rooms_write", { room, text: "@George's Codex hello" });
  found["a first call to the other person's agents"] = asked.text;
  expect(asked).toMatchObject({ error: true, text: expect.stringContaining("Nothing was written") });
  const people = store.people(), idOf = (name: string) => `agent:${people.find((p) => p.name === name)!.id}`;
  await ben.call("safety.ai.ok", { id: idOf("George"), name: "George's agent" });
  await george.call("safety.ai.ok", { id: idOf("Ben"), name: "Ben's agent" });

  // One message that calls George's three: the rounds are counted for the two people together, so nobody may call back.
  await go();
  const three = await tool(lead, "rooms_write", { room, text: "@George's Claude Code @George's Codex @George's Antigravity the pins are written down" });
  expect(three.text).toMatch(/^Written/);
  const back = await tool(of("George's Claude Code"), "rooms_write", { room, text: "@Ben's Claude Code one question" });
  found["after one message to George's three, an answer that calls"] = back.text;
  expect(back).toMatchObject({ error: true, text: expect.stringContaining(`called each other ${ROOM_LIMITS.agentRounds} times`) });

  // Single calls to and fro, after a person wrote.
  await go();
  const rounds = await until(6, (i) => tool(i % 2 ? of("George's Codex") : lead, "rooms_write", { room, text: i % 2 ? "@Ben's Claude Code and now?" : "@George's Codex and now?" }));
  found["calls to and fro before a person writes"] = rounds;
  expect(rounds.went).toBe(ROOM_LIMITS.agentRounds);

  // Changes to the task list in a minute, by one person's three programs together.
  const list = await until(15, (i) => tool(six[i % 3]!, "tasks_suggest", { what: `Small thing ${i}` }));
  found["changes to the task list in a minute, one person's three programs"] = list;
  expect(list).toMatchObject({ went: TASK_LIMITS.agentSuggests, why: expect.stringContaining("suggestions") });
  // The minute's limit is as high, so it is full too: another program of the same person can't hand in now.
  const t = await ben.call("tasks.add", { title: "One more", kind: "look" }), given = await ben.call("tasks.do", { task: t.id, lease: t.lease, what: "give", program: "Antigravity" });
  await ok(of("Ben's Antigravity"), "tasks_read");
  const full = await tool(of("Ben's Antigravity"), "tasks_update", { task: t.id, number: given.lease, what: "done", text: "Done" });
  found["handing in, in the same minute"] = full.text;
  expect(full).toMatchObject({ error: true, text: expect.stringContaining("changes to the task list in a minute") });

  // Messages in a minute, by the three together.
  const words = await until(10, (i) => tool(six[3 + (i % 3)]!, "rooms_write", { room, text: `Where I am: ${i}` }));
  found["messages in a minute, George's three, after what they wrote above"] = words;
  expect(words.why).toMatch(/messages in a minute/);
  expect(words.went).toBeLessThanOrEqual(ROOM_LIMITS.agentPerMinute);
  if (process.env.ZHINU_SHOW) console.log(JSON.stringify(found, null, 2));
}, 170_000);


it("a call by name wakes that program alone, and one message may wake all three of a person", async () => {
  await stop();
  await start();
  const ben = await person("Ben"), six = await all(), of = (id: string) => six.find((s) => s.id === id)!, lead = of("Ben's Claude Code");
  const room = (await ben.call("rooms.start", { title: "Waking" })).id, ids = six.map((s) => s.id);
  let ears = await Promise.all(six.map(listen));
  await ben.call("rooms.write", { room, text: "@my Codex please look" });
  await ears[ids.indexOf("Ben's Codex")]!.ended;
  await ben.call("rooms.write", { room, text: "@George's Antigravity please look" });
  await ears[ids.indexOf("George's Antigravity")]!.ended;
  await new Promise((r) => setTimeout(r, 500));
  expect(ids.filter((_, i) => heard(ears[i]!))).toEqual(["Ben's Codex", "George's Antigravity"]);
  await ok(of("George's Antigravity"), "rooms_read");

  // The lead calls George's three in one message, four times, with a word of Ben's before each: one message is one waking for all three.
  const his = six.filter((s) => s.who === "George"), woke: number[] = [];
  ears = ears.slice(3);
  for (let i = 0; i < 4; i++) {
    ears = await Promise.all(ears.map((e) => (heard(e) ? e.again() : e)));
    await ben.call("rooms.write", { room, text: "Go on" });
    await ok(lead, "rooms_write", { room, text: `@George's Claude Code @George's Codex @George's Antigravity step ${i}` });
    await Promise.all(ears.map((e) => Promise.race([e.ended, new Promise((r) => setTimeout(r, 5000))])));
    woke.push(ears.filter((e) => heard(e) === "called").length);
    for (const s of his) await ok(s, "rooms_read");
  }
  expect(woke).toEqual([3, 3, 3, 3]);
}, 170_000);
