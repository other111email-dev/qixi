/** Each of a person's coding agents by its own name (Q0220): `@my Codex` reaches that program, and wakes no other. */
import { EventEmitter } from "node:events";
import { mkdtempSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GENERAL_ROOM, ROOM_WATCH_SAYS as SAYS, type RoomsMethods } from "@zhinu/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { programId } from "./program-name.ts";
import { Rooms, type RoomsWho } from "./rooms.ts";

class Res extends EventEmitter {
  said = "";
  over = false;
  writableLength = 0;
  writeHead() { return this; }
  write(s: string) { this.said += s; return true; }
  end(s = "") { this.said += s; this.over = true; this.emit("close"); return this; }
  destroy() { this.over = true; return this; }
  get last() { return this.said.trim().split("\n").at(-1); }
}
const ben = { name: "Ben", person: "p-ben", level: "owner" as const }, mei = { name: "Mei", person: "p-mei", level: "editor" as const };
let keys: Record<string, string>, main: string | undefined, rooms: Rooms, on: (RoomsWho & { called: number })[], settings: string;
/** "ben", or "ben:k1", the program with that key; "ben:=Gemini CLI" one without. */
const who = (c: string): RoomsWho | undefined => {
  const [p, k] = c.split(":") as [string, string?], w = p === "ben" ? ben : mei;
  if (k === undefined) return w;
  return k.startsWith("=") ? { ...w, program: k.slice(1), programId: programId(k.slice(1), undefined, false)! } : keys[k] === undefined ? undefined : { ...w, program: keys[k]!, programId: programId("", k, false)! };
};
const make = () => new Rooms({
  settings, general: true, kb: () => undefined, who, people: () => [ben, mei], accepted: () => true, agreed: () => true, blocked: () => false, connected: () => on, tell: () => undefined,
  programs: (w) => (w.name === "Ben" ? Object.entries(keys).map(([k, name]) => ({ id: programId("", k, false)!, name })) : []),
  outside: (c) => ({ who: () => who(c), url: "http://x/mcp/watch" }),
  ais: { named: () => ({ ...(main ? { main } : {}), ais: [{ id: "own:gemini", name: "Gemini" }, { id: "connect:codex", name: "Codex" }, { id: "program", name: "coding agent" }] }), of: (_w, ai) => (ai === "own:gemini" ? { model: "m", lent: false, goesTo: "Google" } : ai.startsWith("connect:") ? { model: "", lent: false, goesTo: "", not: "On their own computer" } : undefined), ask: async () => ({ text: "Yes.", model: "m" }) },
});
const call = async <K extends keyof RoomsMethods>(c: string, m: K, p: RoomsMethods[K]["params"]): Promise<RoomsMethods[K]["result"]> =>
  (vi.advanceTimersByTime(13_000), (rooms.handlers() as unknown as Record<string, (p: object, c: object) => RoomsMethods[K]["result"]>)[m]!(p, { id: c, actor: { kind: c.includes(":") ? "agent" : "human", id: c } }));
const write = (c: string, text: string) => call(c, "rooms.write", { room: GENERAL_ROOM, text });
const read = async (c: string) => (await call(c, "rooms.read", { room: GENERAL_ROOM })).messages;
const news = async (c: string) => (await call(c, "rooms.news", {})).calls.map((x) => x.message.text);
const listen = async (c: string) => { const { token } = await call(c, "rooms.watch", {}), r = new Res(); rooms.watches.answer(r as unknown as ServerResponse, token); return r; };
const list = async (c: string, of = "Ben") => (await call(c, "rooms.people", { room: GENERAL_ROOM })).find((p) => p.name === of)!.ais?.map((a) => [a.name, a.runs]) ?? [];

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-30T08:00:00Z") });
  settings = mkdtempSync(join(tmpdir(), "programs-"));
  keys = { k1: "Claude Code", k2: "Codex" }, main = undefined, on = [];
  rooms = make();
});
afterEach(() => (rooms.close(), void vi.useRealTimers()));

it("a program is called by its name, also when \"agent\" is a chat AI, and only that one is woken and told", async () => {
  main = "own:gemini";
  const claude = await listen("ben:k1"), codex = await listen("ben:k2");
  const m = await write("ben", "@my Codex the pinout?");
  expect(m.calls).toEqual([{ name: "Ben", agent: true, program: "Codex", you: true, state: "yes", as: ["@my Codex"] }]);
  expect([codex.last, claude.over]).toEqual([SAYS.called, false]);
  expect([await news("ben:k1"), await news("ben:k2")]).toEqual([[], ["@my Codex the pinout?"]]);
  expect((await call("ben:k1", "rooms.hint", {})).calls).toEqual([]);
  // The other one reads the room, sees that it isn't meant, and takes nothing from the one that is.
  expect((await read("ben:k1")).at(-1)!.calls).toMatchObject([{ program: "Codex", other: true }]);
  expect((await read("ben:k1")).at(-1)!.calls![0]!.you).toBeUndefined();
  await write("ben:k1", "I don't know.");
  expect(await news("ben:k2")).toHaveLength(1);
  await write("ben:k2", "Pin 3.");
  expect(await news("ben:k2")).toEqual([]);
  expect((await write("ben", "@my agent hello")).calls).toMatchObject([{ ai: "Ben's Gemini" }]);
});

it("read by one of them, a call for the other still wakes that one; a call to \"agent\" is for whichever looks first, as before", async () => {
  await write("ben", "@my Codex one");
  await read("ben:k1");
  expect((await listen("ben:k2")).last).toBe(SAYS.called);
  await write("ben:k2", "done");
  const both = [await listen("ben:k1"), await listen("ben:k2")];
  const m = await write("ben", "@my agent two");
  expect(m.calls).toEqual([{ name: "Ben", agent: true, you: true, state: "yes", as: ["@my agent"] }]);
  expect(both.map((r) => r.last)).toEqual([SAYS.called, SAYS.called]);
  await write("ben:k1", "me");
  expect(await news("ben:k2")).toEqual([]);
});

it("somebody else's call of one or several of them waits for the same yes, one for all; nobody means nobody", async () => {
  const m = await write("mei", "@Ben\u2019s Claude Code and @Ben's Codex, ready?");
  expect(m.calls!.map((c) => [c.program, c.state])).toEqual([["Claude Code", "waiting"], ["Codex", "waiting"]]);
  expect((await read("ben:k1")).at(-1)).toMatchObject({ withheld: true, text: "" });
  expect([await news("ben:k1"), await news("ben:k2")]).toEqual([[], []]);
  await call("ben", "rooms.answer", { room: GENERAL_ROOM, message: m.id, allow: true });
  expect([await news("ben:k1"), await news("ben:k2")].map((x) => x.length)).toEqual([1, 1]);
  rooms.close();
  rooms = make(); // after a restart too
  await write("ben:k1", "Yes.");
  expect([await news("ben:k1"), await news("ben:k2")].map((x) => x.length)).toEqual([0, 1]);
  await call("ben", "rooms.mine", { whenCalled: "off" });
  expect((await write("mei", "@Ben's Codex?")).calls).toMatchObject([{ program: "Codex", state: "off" }]);
  expect(await list("mei")).toEqual([]);
});

it("the list says of each whether it runs; others see those that were here, and an ended one is nobody's name", async () => {
  expect((await list("ben")).filter(([, runs]) => runs !== undefined)).toEqual([]); // none was ever here
  await read("ben:k2");
  const open = await listen("ben:k2");
  // The program has the name in a room, not the AI of that name which answers only at home.
  expect(await list("ben")).toEqual([["Gemini", undefined], ["coding agent", undefined], ["Claude Code", false], ["Codex", true], ["Codex 2", undefined]]);
  await call("ben", "rooms.mine", { whenCalled: "itself" });
  expect(await list("mei")).toEqual([["coding agent", undefined], ["Codex", true]]);
  open.destroy();
  delete keys["k2"];
  rooms.peopleChanged();
  // Its name goes back to the AI at home.
  expect((await write("ben", "@my Codex hello")).calls?.[0]?.program).toBeUndefined();
});

it("two of one name are told apart, one without a key has a name while it was here, and a program calls none of its own person's", async () => {
  keys["k3"] = "Codex";
  expect((await write("ben", "@my Codex 2 and @my Codex")).calls!.map((c) => c.program)).toEqual(["Codex 2", "Codex"]);
  expect([await news("ben:k3"), await news("ben:k2")].map((x) => x.length)).toEqual([1, 1]);
  expect((await write("ben", "@my Gemini CLI hello")).calls).toMatchObject([{ ai: "Ben's Gemini" }]);
  on = [{ ...who("ben:=Gemini CLI")!, called: Date.now() }];
  expect((await write("ben", "@my Gemini CLI hello")).calls).toMatchObject([{ program: "Gemini CLI", state: "yes" }]);
  expect(await news("ben:=Gemini CLI")).toHaveLength(1);
  expect((await write("ben:k1", "@my Codex your turn")).calls).toBeUndefined();
  expect((await write("mei", "@Ben's Codex")).calls).toMatchObject([{ program: "Codex", state: "waiting" }]);
});
