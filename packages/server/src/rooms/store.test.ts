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
  writeFileSync(join(dir, "new/room.json"), JSON.stringify({ schemaVersion: 2, id: "new", title: "N", history: [] }));
  mkdirSync(join(dir, "broken"));
  writeFileSync(join(dir, "broken/room.json"), "{");
  for (const id of ["new", "broken", "..", "../new", "New", ""]) expect(f.get(id), id).toBeUndefined();
  expect(f.list()).toEqual([]);
  expect(JSON.parse(readFileSync(join(dir, "new/room.json"), "utf8")).schemaVersion).toBe(2);
});

// ---- What the second reader found (2026-12-27) ----------------------------------------------------------------------

const PEOPLE: Record<string, RoomsWho> = { v: { name: "Ann", person: "a", level: "viewer" }, b: { name: "Ben", person: "b", level: "owner" }, g: { name: "Ann", person: "a", level: "viewer", program: "x" } };
const call = (id: string) => ({ id, actor: { kind: "human", id: PEOPLE[id]!.name } as Actor }), v = call("v"), b = call("b"), g = call("g");
const rooms = (settings: string) => new Rooms({ settings, general: true, kb: () => undefined, who: (c) => PEOPLE[c], people: () => [PEOPLE["v"]!, PEOPLE["b"]!], connected: () => [], tell: () => undefined }).handlers();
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
  const r = new Rooms({ settings: dir, general: true, kb: () => undefined, who: () => PEOPLE["g"], people: () => [PEOPLE["v"]!], connected: () => [], tell: () => undefined }), h = r.handlers();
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
