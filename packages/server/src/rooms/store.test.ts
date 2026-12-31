import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { type Actor, ROOM_LIMITS } from "@zhinu/core";
import { Rooms, type RoomsWho } from "./rooms.ts";
import { isRoomFile, type KeptMessage, RoomFolder } from "./store.ts";

const actor = { kind: "human", id: "Ben" } as never;
const msg = (id: string, more: Partial<KeptMessage> = {}): KeptMessage => ({ id, at: new Date().toISOString(), by: "Ben", person: "p1", actor, text: `words ${id}`, ...more });

it("a line cut off by a crash loses itself only, and an answer to a call is there after a restart", () => {
  const dir = mkdtempSync(join(tmpdir(), "rooms-"));
  const r = new RoomFolder(dir).make({ id: "a", title: "A", history: [] });
  const m = msg("1", { calls: [{ name: "Mei", person: "p2", agent: true, state: "waiting" }] });
  r.add(m, []);
  r.decide(m.id, { name: "Mei", person: "p2", state: "yes", by: "Mei", at: "2026-12-27T00:00:00.000Z" });
  appendFileSync(join(dir, "a/messages.jsonl"), '{"id":"2","at":"x","by":"Ben","te');
  new RoomFolder(dir).get("a")!.add(msg("3"), []);
  const again = new RoomFolder(dir).get("a")!.messages();
  expect(again.map((x) => x.id)).toEqual(["1", "3"]);
  expect(again[0]!.calls![0]).toMatchObject({ state: "yes", by: "Mei" });
});

it("a room of a newer Qixi, a broken one and a name that is a path are no rooms, and stay as they are", () => {
  const dir = mkdtempSync(join(tmpdir(), "rooms-")), f = new RoomFolder(dir);
  mkdirSync(join(dir, "new"));
  writeFileSync(join(dir, "new/room.json"), JSON.stringify({ schemaVersion: 4, id: "new", title: "N", history: [] }));
  mkdirSync(join(dir, "broken"));
  writeFileSync(join(dir, "broken/room.json"), "{");
  for (const id of ["new", "broken", "..", "../new", "New", ""]) expect(f.get(id), id).toBeUndefined();
  expect(f.list()).toEqual([]);
  expect(JSON.parse(readFileSync(join(dir, "new/room.json"), "utf8")).schemaVersion).toBe(4);
});

// ---- What the second reader found (2026-12-27) ----------------------------------------------------------------------

const PEOPLE: Record<string, RoomsWho> = { v: { name: "Ann", person: "a", level: "viewer" }, b: { name: "Ben", person: "b", level: "owner" }, g: { name: "Ann", person: "a", level: "viewer", program: "x" } };
const call = (id: string) => ({ id, actor: { kind: "human", id: PEOPLE[id]!.name } as Actor }), v = call("v"), b = call("b"), g = call("g");
const rooms = (settings: string) => new Rooms({ settings, general: true, kb: () => undefined, who: (c) => PEOPLE[c], people: () => [PEOPLE["v"]!, PEOPLE["b"]!], accepted: () => true, agreed: () => true, blocked: () => false, connected: () => [], tell: () => undefined }).handlers();
const why = async (run: () => unknown) => { try { return await run(), ""; } catch (e) { return (e as Error).message; } };
/** A clock that this test moves. */
async function withClock(run: (on: (ms: number) => void) => Promise<void>): Promise<void> {
  const real = Date.now;
  let off = 0;
  Date.now = () => real() + off;
  try {
    await run((ms) => void (off += ms));
  } finally {
    Date.now = real;
  }
}

it("one person can't fill the disk or push out what others wrote; what goes takes its files along", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rooms-")), h = rooms(dir), at = join(dir, "rooms/general");
  await withClock(async (on) => {
    const first = await h["rooms.write"]({ room: "general", text: "Ben's words", files: [{ name: "a.md", data: "YQ==" }] }, b);
    await h["rooms.write"]({ room: "general", text: "Ann's own first" }, v);
    let most = 0;
    for (let i = 1; i <= 520; i++) {
      on(3001);
      await h["rooms.write"]({ room: "general", text: "\u4e2d".repeat(8000) }, v);
      if (i % 20 === 0) most = Math.max(most, readdirSync(at).filter((f) => f !== "files").reduce((n, f) => n + statSync(join(at, f)).size, 0));
    }
    expect(most).toBeLessThan(ROOM_LIMITS.shareBytes + 100_000);
    expect(readdirSync(at).sort()).toEqual(["files", "messages.jsonl", "room.json"]);
    const kept = new RoomFolder(join(dir, "rooms")).get("general")!.messages();
    expect(kept.map((m) => m.text)).toContain("Ben's words");
    expect(kept.map((m) => m.text)).not.toContain("Ann's own first");
    expect(readdirSync(join(at, "files"))).toEqual([first.files![0]!.id]);
    await h["rooms.remove"]({ room: "general", message: first.id }, b);
    expect(readdirSync(join(at, "files"))).toEqual([]);
    expect(readFileSync(join(at, "messages.jsonl"), "utf8")).not.toContain("Ben's words");
  });
}, 60_000);

it("over a room's most, the oldest of whoever has most there go", () => {
  const dir = mkdtempSync(join(tmpdir(), "rooms-")), r = new RoomFolder(dir).make({ id: "a", title: "A", history: [] });
  r.add(msg("mine", { files: [{ id: "f0", name: "a", size: 1, kind: "text" }] }), [{ id: "f0", bytes: new Uint8Array(1) }]);
  for (let i = 0; i < 8; i++) for (let j = 0; j < 19; j++) r.add(msg(`${i}-${j}`, { by: `P${i}`, person: `q${i}`, text: "x".repeat(100_000) }), []);
  const { words } = r.bytes();
  expect(words).toBeLessThanOrEqual(ROOM_LIMITS.roomBytes);
  expect(words).toBeGreaterThan(ROOM_LIMITS.roomBytes * 0.8);
  expect(r.messages()[0]!.id).toBe("mine");
  expect(new Set(r.messages().map((m) => m.person)).size).toBe(9);
  expect(existsSync(join(dir, "a/files/f0"))).toBe(true);
});

it("two programs over one folder see each other's messages and undo none", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rooms-")), A = rooms(dir), B = rooms(dir);
  const texts = async (h: typeof A) => (await h["rooms.read"]({ room: "general" }, b)).messages.map((x) => x.text);
  const one = await A["rooms.write"]({ room: "general", text: "one" }, v);
  expect(await texts(B)).toEqual(["one"]);
  await A["rooms.write"]({ room: "general", text: "two" }, v);
  expect(await texts(B)).toEqual(["one", "two"]);
  await B["rooms.remove"]({ room: "general", message: one.id }, b);
  await A["rooms.write"]({ room: "general", text: "three" }, v);
  for (const h of [A, B, rooms(dir)]) expect(await texts(h)).toEqual(["", "two", "three"]);
  await A["rooms.mine"]({ whenCalled: "off" }, v);
  await B["rooms.read"]({ room: "general", seen: true }, b);
  expect((await rooms(dir)["rooms.mine"]({}, v)).whenCalled).toBe("off");
});

it("one reaction for each person, kept over a restart, none for agents, and gone with the message", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rooms-")), h = rooms(dir), up = "\u{1f44d}", laugh = "\u{1f602}";
  const seen = async (x: typeof h, c: typeof b) => (await x["rooms.read"]({ room: "general" }, c)).messages[0]!.reactions;
  const m = await h["rooms.write"]({ room: "general", text: "one" }, b), on = (emoji: string | null, c: typeof b) => h["rooms.react"]({ room: "general", message: m.id, emoji }, c);
  await on(laugh, v);
  await on(up, v);
  await on(up, b);
  expect(await seen(h, b)).toMatchObject([{ emoji: up, by: [expect.any(String), expect.any(String)], mine: true }]);
  expect(await seen(rooms(dir), b)).toEqual(await seen(h, b));
  await on(null, b);
  const left = await seen(rooms(dir), b);
  expect([left!.length, left![0]!.mine]).toEqual([1, undefined]);
  expect(await why(() => on("x", b))).toMatch(/no such reaction/);
  await h["rooms.remove"]({ room: "general", message: m.id }, b);
  expect(await seen(rooms(dir), v)).toBeUndefined();
  expect(readFileSync(join(dir, "rooms/general/messages.jsonl"), "utf8")).not.toContain(up);
});

it("answers, settings and renames are counted, and the same one again writes nothing", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rooms-")), h = rooms(dir);
  const m = await h["rooms.write"]({ room: "general", text: "@Ann's agent x" }, b), file = join(dir, "rooms/general/messages.jsonl"), before = statSync(file).size;
  let done = 0, last = "";
  for (let i = 0; i < 200 && !last; i++) (last = await why(() => h["rooms.answer"]({ room: "general", message: m.id, allow: !(i % 2) }, v))) || done++;
  expect([done, last]).toEqual([ROOM_LIMITS.changesPerMinute, expect.stringMatching(/changes in a minute/)]);
  expect(statSync(file).size - before).toBeLessThan(10_000);
  for (let i = 0; i < 100; i++) await h["rooms.answer"]({ room: "general", message: m.id, allow: false }, v); // as it is already
});

it("a fourth agent of one person that would wait is told so, and ends none of the others", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rooms-"));
  const r = new Rooms({ settings: dir, general: true, kb: () => undefined, who: () => PEOPLE["g"], people: () => [PEOPLE["v"]!], accepted: () => true, agreed: () => true, blocked: () => false, connected: () => [], tell: () => undefined }), h = r.handlers();
  let ended = 0;
  const three = [1, 2, 3].map((i) => Promise.resolve(h["rooms.news"]({ seconds: 30 }, { ...g, id: `g${i}` })).then(() => ended++));
  expect(await why(() => h["rooms.news"]({ seconds: 30 }, { ...g, id: "g4" }))).toMatch(/3 agents of Ann wait here already/);
  expect(ended).toBe(0);
  r.close();
  await Promise.all(three);
});

it("a room's file is known as one, through a link too", () => {
  const dir = mkdtempSync(join(tmpdir(), "x-")), f = new RoomFolder(join(dir, "chat/rooms"));
  f.make({ id: "a", title: "A", history: [] }).add(msg("1", { files: [{ id: "f", name: "a", size: 1, kind: "text" }] }), [{ id: "f", bytes: new Uint8Array(1) }]);
  for (const p of ["a/messages.jsonl", "a/files/f", "a/room.json", "people.json"]) expect(isRoomFile(join(dir, "chat/rooms", p)), p).toBe(true);
  mkdirSync(join(dir, "models"));
  writeFileSync(join(dir, "models/a.lib"), "");
  expect(isRoomFile(join(dir, "models/a.lib"))).toBe(false);
});

// ---- And in its second reading --------------------------------------------------------------------------------------

/** People "Ben", "Ann" ...; "Ben*" is Ben's agent. General and threads. */
function world(names: string[], level: RoomsWho["level"] = "editor") {
  const cfg = mkdtempSync(join(tmpdir(), "rooms-")), kb = mkdtempSync(join(tmpdir(), "rooms-kb-")), people = names.map((n) => ({ name: n, person: `id-${n}`, level }));
  const h = new Rooms({ settings: cfg, general: true, kb: () => kb, people: () => people, accepted: () => true, agreed: () => true, blocked: () => false, connected: () => [], tell: () => undefined, who: (c) => { const p = people.find((x) => x.name === c.replace("*", "")); return p && { ...p, ...(c.endsWith("*") ? { program: "x" } : {}) }; } }).handlers();
  const as = (n: string) => ({ id: n, actor: { kind: n.endsWith("*") ? "agent" : "human", id: n } as Actor });
  return { h, as, cfg, kb };
}
const LONG = "\u4e2d".repeat(8000), FILE = [{ name: "a.md", data: "YQ==" }];

it("an agent's writing takes away its own oldest messages, never its person's words and files", async () => {
  const { h, as, cfg } = world(["Ben"]);
  await withClock(async (on) => {
    const first = await h["rooms.write"]({ room: "general", text: "my decision", files: FILE }, as("Ben")), its = await h["rooms.write"]({ room: "general", text: "its first", files: FILE }, as("Ben*"));
    for (let i = 0; i < 120; i++) {
      on(91_000);
      await h["rooms.write"]({ room: "general", text: LONG }, as("Ben*"));
    }
    const kept = new RoomFolder(join(cfg, "rooms")).get("general")!;
    expect(kept.messages()[0]).toMatchObject({ id: first.id, text: "my decision" });
    expect(kept.messages().some((m) => m.id === its.id)).toBe(false);
    expect(readdirSync(join(cfg, "rooms/general/files"))).toEqual([first.files![0]!.id]);
    expect(kept.bytes({ name: "Ben", person: "id-Ben" }, true).words).toBeLessThanOrEqual(ROOM_LIMITS.agentShareBytes);
  });
}, 60_000);

it("in a full room agents' messages go first, and an agent is refused where only people's are left", () => {
  const r = new RoomFolder(mkdtempSync(join(tmpdir(), "rooms-"))).make({ id: "a", title: "A", history: [] }), big = "x".repeat(100_000);
  r.add(msg("bot", { by: "Z", person: "z", program: "x", text: big }), []);
  for (let i = 0; i < 5; i++) for (let j = 0; j < 20; j++) r.add(msg(`${i}-${j}`, { by: `P${i}`, person: `q${i}`, text: big }), []);
  for (let j = 0; j < 4; j++) r.add(msg(`e${j}`, { by: "E", person: "e", text: big }), []);
  expect(r.messages().some((m) => m.id === "bot")).toBe(false);
  expect(r.messages().filter((m) => m.person?.startsWith("q"))).toHaveLength(100);
  const n = r.messages().length;
  expect(() => r.add(msg("bot2", { by: "P0", person: "q0", program: "x", text: big }), [])).toThrow(/full of what people wrote/);
  expect(r.messages()).toHaveLength(n);
});

it("an agent uses up neither its person's files nor their threads; finished ones don't count", async () => {
  const { h, as, kb } = world(["Mei"]);
  await withClock(async (on) => {
    const data = Buffer.alloc(ROOM_LIMITS.fileBytes, 97).toString("base64"), files = [{ name: "a.txt", data }];
    let last = "";
    for (let i = 0; i < 10 && !last; i++) (on(61_000), last = await why(() => h["rooms.write"]({ room: "general", text: "", files }, as("Mei*"))));
    expect(last).toMatch(/An agent may add 5.0 MB of files a day/);
    await h["rooms.write"]({ room: "general", text: "", files }, as("Mei"));

    let n = 0;
    for (last = ""; n < 50 && !last; ) (on(91_000), (last = await why(() => h["rooms.start"]({ title: `t${n}` }, as("Mei*")))) || n++);
    expect([n, last]).toEqual([ROOM_LIMITS.agentThreads, expect.stringMatching(/10 open threads/)]);
    const own = await h["rooms.start"]({ title: "Mine" }, as("Mei"));
    const its = (await h["rooms.list"]({}, as("Mei"))).rooms.find((r) => r.title === "t0")!;
    await h["rooms.set"]({ room: its.id, finished: true }, as("Mei"));
    on(91_000);
    await h["rooms.start"]({ title: "another" }, as("Mei*"));
    expect(await why(() => h["rooms.set"]({ room: its.id, finished: false }, as("Mei")))).toMatch(/10 open threads/);
    await h["rooms.delete"]({ room: own.id }, as("Mei"));
    expect(existsSync(join(kb, "chat/rooms", own.id))).toBe(false);
  });
});

it("somebody whose oldest messages go is told before, once, and nobody else is", async () => {
  const { h, as, cfg } = world(["Ben", "Ann"]), says = async (n: string) => (await h["rooms.read"]({ room: "general" }, as(n))).room.makesRoom;
  await withClock(async (on) => {
    const first = await h["rooms.write"]({ room: "general", text: "my first" }, as("Ann"));
    const there = () => new RoomFolder(join(cfg, "rooms")).get("general")!.messages().some((m) => m.id === first.id);
    for (let i = 0; i < 200 && !(await says("Ann")); i++) (on(3001), await h["rooms.write"]({ room: "general", text: LONG }, as("Ann")));
    expect([await says("Ann"), await says("Ben"), await says("Ann*"), there()]).toEqual([["you"], undefined, undefined, true]);
    await h["rooms.mine"]({ knows: "general" }, as("Ann*")); // an agent can't say it for them
    expect(await says("Ann")).toEqual(["you"]);
    await h["rooms.mine"]({ knows: "general" }, as("Ann"));
    for (let i = 0; i < 40; i++) (on(3001), await h["rooms.write"]({ room: "general", text: LONG }, as("Ann")));
    expect([await says("Ann"), there()]).toEqual([undefined, false]);
    // Of their agent's they are told too.
    for (let i = 0; i < 60 && !(await says("Ann")); i++) (on(91_000), await h["rooms.write"]({ room: "general", text: LONG }, as("Ann*")));
    expect(await says("Ann")).toEqual(["agent"]);
  });
}, 60_000);

it("a call says whose it is, the same for the person and their agent: each caller has only some notifications (Q0260)", async () => {
  const from: unknown[] = [], dir = mkdtempSync(join(tmpdir(), "rooms-"));
  const h = new Rooms({ settings: dir, general: true, kb: () => undefined, who: (c) => PEOPLE[c], people: () => [PEOPLE["v"]!, PEOPLE["b"]!], accepted: () => true, agreed: () => true, blocked: () => false, connected: () => [], tell: () => undefined, called: (to, by, _room, _agent, w) => void from.push([to.person, by, w.person]) }).handlers();
  await h["rooms.write"]({ room: "general", text: "@Ben look" }, v);
  await h["rooms.write"]({ room: "general", text: "@Ben look" }, g);
  expect(from).toEqual([["b", "Ann", "a"], ["b", "Ann's agent", "a"]]);
});

it("a room with an AI's answer is left alone by a Qixi that doesn't know its version, and is there again after", async () => {
  // An older Qixi meets version 3 as this one meets 4: the same check, `RoomFolder.get`, with its own list of versions.
  const dir = mkdtempSync(join(tmpdir(), "rooms-")), at = join(dir, "rooms/general"), h = rooms(dir);
  await h["rooms.write"]({ room: "general", text: "one" }, b);
  const r = new RoomFolder(join(dir, "rooms")).get("general")!;
  r.withAi();
  r.add(msg("ai", { by: "Claude", person: "ai:1", program: "m", ai: { of: { name: "Ben", person: "b" }, to: "x" } }), []);
  const files = () => ["room.json", "messages.jsonl"].map((f) => readFileSync(join(at, f), "utf8")), three = files();
  expect(JSON.parse(three[0]!).schemaVersion).toBe(3);
  writeFileSync(join(at, "room.json"), three[0]!.replace('"schemaVersion": 3', '"schemaVersion": 4'));
  const four = files(), old = rooms(dir);
  expect((await old["rooms.list"]({}, b)).rooms).toEqual([]);
  expect(await why(() => old["rooms.write"]({ room: "general", text: "two" }, b))).toMatch(/no such room/);
  expect(files()).toEqual(four);
  writeFileSync(join(at, "room.json"), three[0]!);
  expect((await rooms(dir)["rooms.read"]({ room: "general" }, b)).messages.map((m) => m.text)).toEqual(["one", "words ai"]);
});

it("an AI's answer is kept from an agent while one of the 30 messages it was given is, also when that one is an answer itself", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rooms-")), r = new RoomFolder(join(dir, "rooms")).draft({ id: "general", title: "General", history: [] }), shown = async () => (await rooms(dir)["rooms.read"]({ room: "general", limit: 200 }, g)).messages.filter((m) => m.ai).map((m) => !m.withheld);
  const ai = (id: string, to: string) => r.add(msg(id, { by: "Claude", person: "ai:1", program: "m", ai: { of: { name: "Ben", person: "b" }, to } }), []);
  const ask = (n: number, id: string) => { for (let i = 1; i < n; i++) r.add(msg(`${id}-${i}`, { person: "b" }), []); r.add(msg(id, { person: "b" }), []); };
  ask(1, "before"), ai("a0", "before");
  r.add(msg("call", { person: "b", calls: [{ name: "Ann", person: "a", agent: true, state: "waiting" }] }), []);
  ask(29, "last given"), ai("a1", "last given"); // the call is the first of its 30
  ask(1, "first not"), ai("a2", "last given-1"), ai("a3", "first not"); // this one was given a1
  ask(30, "far"), ai("a4", "far");
  expect(await shown()).toEqual([true, false, false, false, true]);
  r.decide("call", { name: "Ann", person: "a", state: "yes", by: "Ann", at: "2026-12-29T00:00:00.000Z" });
  expect(await shown()).toEqual([true, true, true, true, true]);
});
