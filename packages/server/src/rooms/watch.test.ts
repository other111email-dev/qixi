/** What ends a watch, and what doesn't (Q0124). Over HTTP, with the real curl: packages/mcp/src/rooms-watch.test.ts. */
import { EventEmitter } from "node:events";
import { mkdtempSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, ROOM_LIMITS, ROOM_WATCH_SAYS as SAYS, ROOM_WATCH_TOKEN } from "@zhinu/core";
import { afterEach, expect, it, vi } from "vitest";
import { Rooms, type RoomsWho } from "./rooms.ts";

/** An answer as Node would write it, and whether its caller is still there. */
class Res extends EventEmitter {
  status = 0;
  said = "";
  over = false;
  writableLength = 0;
  writeHead(s: number) { this.status = s; return this; }
  write(s: string) { this.said += s; return true; }
  end(s = "") { this.said += s; this.over = true; this.emit("finish"); this.emit("close"); return this; }
  destroy() { this.over = true; this.emit("close"); return this; }
  get last() { return this.said.trim().split("\n").at(-1); }
}
const MIN = 60_000;
type Person = { name: string; person: string; level: RoomsWho["level"] };
/** "Ben*" is Ben's agent; "Ben*2" a second window of it. */
function world(names: string[]) {
  vi.useFakeTimers({ now: Date.parse("2026-12-28T08:00:00Z") });
  const people: Person[] = names.map((n) => ({ name: n, person: `id-${n}`, level: "editor" })), told: string[] = [], gone = new Set<string>();
  const who = (c: string): RoomsWho | undefined => { const p = people.find((x) => x.name === c.replace(/\*.*$/, "")); return p && !gone.has(c) ? { ...p, ...(c.includes("*") ? { program: "x" } : {}) } : undefined; };
  const cfg = mkdtempSync(join(tmpdir(), "watch-")), kb = mkdtempSync(join(tmpdir(), "watch-kb-"));
  const rooms = new Rooms({ settings: cfg, general: true, kb: () => kb, people: () => people, accepted: () => true, agreed: () => true, blocked: () => false, connected: () => [], tell: (r) => void told.push(r), who, outside: (c) => (c.endsWith("chat") ? undefined : { who: () => who(c), url: "http://x/mcp/watch" }) });
  const h = rooms.handlers(), as = (n: string) => ({ id: n, actor: { kind: n.includes("*") ? "agent" : "human", id: n } as Actor });
  const token = async (n: string) => (vi.advanceTimersByTime(13_000), await h["rooms.watch"]({}, as(n))).token;
  const start = (t: string) => { const r = new Res(); rooms.watches.answer(r as unknown as ServerResponse, t); return r; };
  const listen = async (n: string) => start(await token(n));
  const write = async (n: string, text: string, room = "general") => { vi.advanceTimersByTime(15_000); return h["rooms.write"]({ room, text }, as(n)); };
  const mine = (n: string, whenCalled: "ask" | "itself" | "off") => h["rooms.mine"]({ whenCalled }, as(n));
  const read = async (n: string) => h["rooms.read"]({ room: "general", limit: 30, seen: true }, as(n));
  return { read, rooms, h, as, token, start, listen, write, mine, people, gone, told };
}
afterEach(() => void vi.useRealTimers());

it("ends on its own person's call, with nothing of who, where or what, and the same command listens again", async () => {
  const { token, start, write, read } = world(["Ben", "Mei"]), t = await token("Ben*");
  expect(t).toMatch(ROOM_WATCH_TOKEN);
  const a = start(t);
  expect([a.status, a.last, a.over]).toEqual([200, SAYS.listening, false]);
  await write("Mei", "just a word to everybody");
  await write("Mei", "@Ben come");
  vi.advanceTimersByTime(90_000);
  expect(a.over).toBe(false);
  await write("Ben", "@my agent the osmanthus");
  expect([a.over, a.said.replace(/ +/g, "")]).toEqual([true, `${SAYS.listening}\n\n${SAYS.called}\n`.replace(/ +/g, "")]);
  // Read and not answered: it doesn't end the next one at once.
  await read("Ben*");
  const b = start(t);
  expect(b.over).toBe(false);
  await write("Ben", "@my agent again");
  expect(b.last).toBe(SAYS.called);
});

it("a call while nobody listened ends the next one at once, unless the agent had its words", async () => {
  const { h, as, listen, write } = world(["Ben"]);
  await write("Ben", "@my agent one");
  await h["rooms.hint"]({}, as("Ben*")); // only spoken of at the end of another answer
  expect((await listen("Ben*")).last).toBe(SAYS.called);
  await write("Ben", "@my agent two");
  await h["rooms.news"]({}, as("Ben*"));
  expect((await listen("Ben*")).over).toBe(false);
});

it("a call told on a line that got lost is told again, till it is read, and not without end", async () => {
  const { listen, token, start, write, read } = world(["Ben", "Mei"]), t = await token("Ben*");
  // The laptop slept: the server wrote its line all the same, into a buffer, and saw it go.
  const lost = start(t);
  await write("Ben", "@my agent one");
  expect(lost.last).toBe(SAYS.called);
  expect(start(t).last).toBe(SAYS.called);
  expect((await listen("Ben*2")).last).toBe(SAYS.called); // another window's too
  await read("Ben*");
  expect(start(await token("Ben*")).over).toBe(false);
  // Two windows woken together are one telling.
  const a = await listen("Ben*"), b = await listen("Ben*2");
  await write("Ben", "@my agent two");
  expect([a.last, b.last]).toEqual([SAYS.called, SAYS.called]);
  const u = await token("Ben*");
  for (let i = 1; i < ROOM_LIMITS.tellings; i++) expect(start(u).last, String(i)).toBe(SAYS.called);
  const still = start(u);
  expect(still.over).toBe(false);
  await write("Ben", "@my agent three"); // a new call has its own
  expect(still.last).toBe(SAYS.called);
});

it("another agent's call that was told already is told again though the hour's wakes are used up", async () => {
  const names = ["Ben", "A", "B", "C"], { listen, write, mine, read, token, start } = world(names);
  for (const n of names) await mine(n, "itself");
  for (let i = 0; i < ROOM_LIMITS.wakesByAgents; i++) {
    if (i) await read("Ben*");
    const r = await listen("Ben*");
    await write(`${names[1 + (i % 3)]}*`, "@Ben's agent and?");
    expect(r.last).toBe(SAYS.called);
  }
  const t = await token("Ben*");
  expect(start(t).last).toBe(SAYS.called); // the last one's line was lost
  await read("Ben*");
  const r = start(t);
  await write("A*", "@Ben's agent and now?");
  expect(r.over).toBe(false);
});

it("somebody else's call: after a yes, at once, or never, as the person set it", async () => {
  const { h, as, listen, write, mine, read } = world(["Ben", "Mei"]);
  const a = await listen("Ben*"), m = await write("Mei", "@Ben's agent hello");
  vi.advanceTimersByTime(60_000);
  expect(a.over).toBe(false);
  await h["rooms.answer"]({ room: "general", message: m.id, allow: false }, as("Ben"));
  expect(a.over).toBe(false);
  await h["rooms.answer"]({ room: "general", message: m.id, allow: true }, as("Ben"));
  expect(a.last).toBe(SAYS.called);
  await read("Ben*");
  await mine("Ben", "off");
  const b = await listen("Ben*");
  await write("Mei", "@Ben's agent hello?");
  vi.advanceTimersByTime(60_000);
  expect(b.over).toBe(false);
  await mine("Ben", "itself");
  expect(b.over).toBe(false); // what came before stays as it was
  await write("Mei", "@Ben's agent now?");
  expect(b.last).toBe(SAYS.called);
});

it("a token is only for its own watch: wrong, over and another's say the same, and it ends with key, person and permission", async () => {
  const { h, as, token, start, listen, people, gone, rooms } = world(["Ben", "Mei", "Ann"]);
  for (const t of ["", "x", `qixi-watch-${"a".repeat(43)}`, "a".repeat(43)]) expect([start(t).status, start(t).last]).toEqual([401, SAYS.stop]);
  await expect(async () => h["rooms.watch"]({}, as("Ben"))).rejects.toThrow(/person's agent/);
  await expect(async () => h["rooms.watch"]({}, as("Ben*chat"))).rejects.toThrow(/nothing wakes it/);
  const tb = await token("Ben*"), b = start(tb), m = await listen("Mei*"), a = await listen("Ann*");
  gone.add("Ben*"); // its key was taken away
  rooms.peopleChanged();
  expect([b.last, start(tb).status, m.over]).toEqual([SAYS.stop, 401, false]);
  people.find((p) => p.name === "Mei")!.level = "viewer";
  rooms.peopleChanged();
  expect([m.last, a.over]).toEqual([SAYS.stop, false]);
  people.splice(people.findIndex((p) => p.name === "Ann"), 1, { name: "Ann", person: "somebody-new", level: "editor" });
  vi.advanceTimersByTime(30_000); // noticed also when nobody says that something changed
  expect(a.last).toBe(SAYS.stop);
});

it("ends when its time is over, and with the add-on and the server, each with its own line", async () => {
  const { token, start, rooms, h, as } = world(["Ben"]);
  const { token: t, until } = await h["rooms.watch"]({}, as("Ben*"));
  expect(Date.parse(until) - Date.now()).toBe(ROOM_LIMITS.watchMinutes * MIN);
  const a = start(t);
  vi.advanceTimersByTime(ROOM_LIMITS.watchMinutes * MIN - MIN);
  expect(a.over).toBe(false);
  expect(a.said.length).toBeGreaterThan(SAYS.listening.length + 300); // a byte twice a minute
  vi.advanceTimersByTime(2 * MIN);
  expect([a.last, start(t).status]).toEqual([SAYS.over, 401]);
  for (const why of ["stop", "away"] as const) {
    const b = start(await token("Ben*"));
    rooms.close(why);
    expect([b.last, vi.getTimerCount()]).toEqual([SAYS[why], 0]);
  }
});

it("one for each window, three for a person; one that nobody holds open gives way first; a broken line frees its place", async () => {
  const { token, start, listen, rooms, h, as } = world(["Ben", "Mei"]);
  const a = await listen("Ben*"), a2 = await listen("Ben*");
  expect([a.last, a2.over]).toEqual([SAYS.newer, false]);
  const idle = await token("Ben*2"), c = await listen("Ben*3"), d = await listen("Ben*4"), mei = await listen("Mei*");
  expect([start(idle).status, a2.over, c.over, d.over]).toEqual([401, false, false, false]);
  const e = await listen("Ben*5");
  expect([a2.last, c.over, d.over, e.over, mei.over]).toEqual([SAYS.newer, false, false, false, false]);
  expect((await h["rooms.list"]({}, as("Ben"))).listening).toBe(true);
  expect((await h["rooms.people"]({ room: "general" }, as("Mei"))).find((p) => p.name === "Ben")?.agent ?? { state: "running" }).toMatchObject({ state: "running" });
  for (const r of [c, d, e]) r.destroy();
  expect(rooms.watches.open()).toHaveLength(1);
  expect((await h["rooms.list"]({}, as("Ben"))).listening).toBeUndefined();
  // Somebody whose line takes no more bytes is gone too.
  mei.writableLength = 1;
  vi.advanceTimersByTime(30_000);
  expect(rooms.watches.open()).toHaveLength(0);
});

it("a token can't be started without end, and the server has a most for all", async () => {
  const { token, start } = world(["Ben"]), t = await token("Ben*");
  for (let i = 0; i < ROOM_LIMITS.watchStarts; i++) expect(start(t).status).toBe(200);
  expect([start(t).status, start(t).status]).toEqual([429, 401]);
  const many = world(Array.from({ length: ROOM_LIMITS.allWatches + 1 }, (_, i) => `P${i}`));
  for (let i = 0; i < ROOM_LIMITS.allWatches; i++) await many.token(`P${i}*`);
  await expect(many.token(`P${ROOM_LIMITS.allWatches}*`)).rejects.toThrow(/As many agents/);
});

it("agents wake each other only so often: the calls between two stop, and all others' together have a most in an hour", async () => {
  const names = ["Ben", "A", "B", "C", "D"], { listen, write, mine, read } = world(names);
  for (const n of names) await mine(n, "itself");
  let woken = 0;
  for (let i = 0; i < 4; i++)
    for (const n of ["A", "B", "C", "D"]) {
      if (i > 2) await expect(write(`${n}*`, "@Ben's agent and?")).rejects.toThrow(/have called each other/);
      else {
        const r = await listen("Ben*");
        await write(`${n}*`, "@Ben's agent and?");
        if (r.over) woken++;
        await read("Ben*");
      }
    }
  expect(woken).toBe(ROOM_LIMITS.wakesByAgents);
  // A person's call goes through all the same; what waited wakes it when the hour is over.
  const r = await listen("Ben*");
  await write("A", "@Ben's agent it's me");
  expect(r.last).toBe(SAYS.called);
  await read("Ben*");
  await write("B", "ok"); // B may call again
  const s = await listen("Ben*");
  await write("B*", "@Ben's agent once more");
  expect(s.over).toBe(false);
  vi.advanceTimersByTime(61 * MIN);
  expect(s.last).toBe(SAYS.called);
});

it("what a person writes soon after their agent's answer is for it too, said so, and nothing else is", async () => {
  const { h, as, listen, write, mine } = world(["Ben", "Mei"]), FOLLOW = [{ name: "Ben", agent: true, you: true, state: "yes", follow: true }];
  expect((await write("Ben", "no agent here yet")).calls).toBeUndefined();
  await write("Ben", "@my agent which resistor?");
  expect((await write("Ben", "the one at the LED")).calls).toBeUndefined(); // not answered yet
  await write("Ben*", "R1");
  const r = await listen("Ben*");
  expect((await write("Mei", "I think so too")).calls).toBeUndefined();
  expect(r.over).toBe(false);
  expect((await write("Ben", "and its value?")).calls).toEqual(FOLLOW);
  expect(r.last).toBe(SAYS.called);
  expect((await h["rooms.news"]({}, as("Ben*"))).calls.map((c) => c.message.text)).toContain("and its value?");
  await write("Ben*", "330 ohm");
  for (const text of ["@Mei is that right?", "@Mei's agent check it", "@Nobody look"]) expect((await write("Ben", text)).calls?.some((c) => c.follow), text).toBeFalsy();
  const t = await h["rooms.start"]({ title: "Other" }, as("Ben"));
  expect((await write("Ben", "another room", t.id)).calls).toBeUndefined();
  await mine("Ben", "off");
  expect((await write("Ben", "thanks")).calls).toBeUndefined();
  await mine("Ben", "ask");
  vi.advanceTimersByTime(ROOM_LIMITS.followMinutes * MIN);
  expect((await write("Ben", "much later")).calls).toBeUndefined();
  // An answer to somebody else doesn't open it.
  const m = await write("Mei", "@Ben's agent and the LED?");
  await h["rooms.answer"]({ room: "general", message: m.id, allow: true }, as("Ben"));
  await write("Ben*", "Red");
  for (const n of ["Ben", "Mei"]) expect((await write(n, "good")).calls, n).toBeUndefined();
});
