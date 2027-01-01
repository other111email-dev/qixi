/** Each of a person's coding agents by its own name (Q0220): `@my Codex` reaches that program, and wakes no other. */
import { EventEmitter } from "node:events";
import { mkdtempSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { allNames, GENERAL_ROOM, ROOM_WATCH_SAYS as SAYS, type RoomsMethods } from "@zhinu/core";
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
let keys: Record<string, string>, main: string | undefined, rooms: Rooms, on: (RoomsWho & { called: number })[], settings: string, rang: string[];
/** "ben", or "ben:k1", the program with that key; "ben:=Gemini CLI" one without. */
const who = (c: string): RoomsWho | undefined => {
  const [p, k] = c.split(":") as [string, string?], w = p === "ben" ? ben : mei;
  if (k === undefined) return w;
  return k.startsWith("=") ? { ...w, program: k.slice(1), programId: programId(k.slice(1), undefined, false)! } : keys[k] === undefined ? undefined : { ...w, program: keys[k]!, programId: programId("", k, false)! };
};
const make = () => new Rooms({
  settings, general: true, kb: () => undefined, who, people: () => [ben, mei], accepted: () => true, agreed: () => true, blocked: () => false, connected: () => on, tell: () => undefined, called: (to, _by, _room, agent) => void rang.push(`${to.name}${agent ? "'s agent" : ""}`),
  programs: (w) => (w.name === "Ben" ? Object.entries(keys).map(([k, name]) => ({ id: programId("", k, false)!, name })) : []),
  outside: (c) => ({ who: () => who(c), url: "http://x/mcp/watch" }),
  ais: { named: () => ({ ...(main ? { main } : {}), ais: [{ id: "own:gemini", name: "Gemini" }, { id: "connect:codex", name: "Codex" }, { id: "program", name: "coding agent" }] }), of: (_w, ai) => (ai === "own:gemini" ? { model: "m", lent: false, goesTo: "Google" } : ai.startsWith("connect:") ? { model: "", lent: false, goesTo: "", not: "On their own computer" } : undefined), ask: async () => ({ text: "Yes.", model: "m" }) },
});
const call = async <K extends keyof RoomsMethods>(c: string, m: K, p: RoomsMethods[K]["params"]): Promise<RoomsMethods[K]["result"]> =>
  (vi.advanceTimersByTime(13_000), (rooms.handlers() as unknown as Record<string, (p: object, c: object) => RoomsMethods[K]["result"]>)[m]!(p, { id: c, actor: { kind: c.includes(":") ? "agent" : "human", id: c } }));
/** As the page does: with those that the box named just before. */
const write = async (c: string, text: string) => call(c, "rooms.write", { room: GENERAL_ROOM, text, ...(text.includes("@all agents") && !c.includes(":") ? { all: allNames(await call(c, "rooms.people", { room: GENERAL_ROOM })) } : {}) });
const read = async (c: string) => (await call(c, "rooms.read", { room: GENERAL_ROOM })).messages;
const news = async (c: string) => (await call(c, "rooms.news", {})).calls.map((x) => x.message.text);
const listen = async (c: string) => { const { token } = await call(c, "rooms.watch", {}), r = new Res(); rooms.watches.answer(r as unknown as ServerResponse, token); return r; };
const list = async (c: string, of = "Ben") => (await call(c, "rooms.people", { room: GENERAL_ROOM })).find((p) => p.name === of)!.ais?.map((a) => [a.name, a.runs]) ?? [];

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-30T08:00:00Z") });
  settings = mkdtempSync(join(tmpdir(), "programs-"));
  keys = { k1: "Claude Code", k2: "Codex" }, main = undefined, on = [], rang = [];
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

it("two of one name are told apart, one without a key has a name while it was here, and a program's call of its own person's other one waits for the yes", async () => {
  keys["k3"] = "Codex";
  expect((await write("ben", "@my Codex 2 and @my Codex")).calls!.map((c) => c.program)).toEqual(["Codex 2", "Codex"]);
  expect([await news("ben:k3"), await news("ben:k2")].map((x) => x.length)).toEqual([1, 1]);
  expect((await write("ben", "@my Gemini CLI hello")).calls).toMatchObject([{ ai: "Ben's Gemini" }]);
  on = [{ ...who("ben:=Gemini CLI")!, called: Date.now() }];
  expect((await write("ben", "@my Gemini CLI hello")).calls).toMatchObject([{ program: "Gemini CLI", state: "yes" }]);
  expect(await news("ben:=Gemini CLI")).toHaveLength(1);
  expect((await write("ben:k1", "@my Codex your turn")).calls).toMatchObject([{ program: "Codex", state: "waiting" }]);
  expect((await write("mei", "@Ben's Codex")).calls).toMatchObject([{ program: "Codex", state: "waiting" }]);
});

const calls = (m: { calls?: { name: string; agent?: true; ai?: string; program?: string }[] }) => (m.calls ?? []).map((c) => c.ai ?? `${c.name}${c.agent ? `'s ${c.program ?? "agent"}` : ""}`);
it("@all agents calls each that the writer may call, those that the list has; one more than a message may call isn't sent", async () => {
  const beside = await listen("ben:k1"), other = await listen("ben:k2");
  await write("mei:=Antigravity", "here"); // seen here, so it is in the list
  await call("mei", "rooms.mine", { whenCalled: "itself" });
  const m = await write("ben", "@all agents what do you need?");
  expect(calls(m)).toEqual(["Ben's Gemini", "Ben's Claude Code", "Ben's Codex", "Mei's Antigravity"]);
  expect(m.calls!.every((c) => c.as?.join() === "@all agents")).toBe(true);
  expect([beside.last, other.last]).toEqual([SAYS.called, SAYS.called]);
  expect(await news("mei:=Antigravity")).toEqual(["@all agents what do you need?"]);
  // A key of Ben's that was never here isn't among them.
  keys["k9"] = "Old laptop";
  expect(calls(await write("ben", "@all agents and now?"))).not.toContain("Ben's Old laptop");
  // Closed ones aren't called, and quoted words call nobody.
  await call("mei", "rooms.mine", { whenCalled: "off" });
  expect(calls(await write("ben", "@all agents"))).not.toContain("Mei's Antigravity");
  expect((await write("ben", "> @all agents")).calls).toBeUndefined();
  for (let i = 0; i < 9; i++) (keys[`x${i}`] = `P${i}`, await call(`ben:x${i}`, "rooms.news", {}));
  const n = (await read("ben")).length;
  await expect(write("ben", "@all agents")).rejects.toThrow(/would call 12 here, and a message may call 10/);
  expect(await read("ben")).toHaveLength(n);
});

it("@everyone tells the people and calls no agent; an agent writes neither, from Discord both are words", async () => {
  await write("ben:k2", "here");
  const ear = await listen("ben:k2");
  const m = await write("mei", "@everyone at nine");
  expect([m.everyone, m.calls]).toEqual([true, undefined]);
  expect(rang).toEqual(["Ben"]);
  expect(ear.last).toBe(SAYS.listening);
  for (const t of ["@everyone", "@all agents go", "do it, @All  Agents"]) await expect(write("ben:k2", t)).rejects.toThrow(/is for a person to write/);
  expect((await write("ben:k2", "it said `@all agents`")).calls).toBeUndefined();
  rang = [];
  await rooms.discord().put({ room: GENERAL_ROOM, messages: [{ id: "900000000000000001", user: "111111111111111111", name: "Kai", at: new Date().toISOString(), text: "@everyone @all agents", own: "@everyone @all agents" } as never] });
  expect((await read("ben")).at(-1)).toMatchObject({ discord: true, text: "@everyone @all agents" });
  expect((await read("ben")).at(-1)!.calls ?? (await read("ben")).at(-1)!.everyone).toBeUndefined();
  expect(rang).toEqual([]);
});

it("@all agents calls nobody whom the box didn't name", async () => {
  await write("mei:=Antigravity", "here");
  await call("mei", "rooms.mine", { whenCalled: "off" });
  await write("ben:k1", "here"), await write("ben:k2", "here");
  const send = async (all?: string[]) => call("ben", "rooms.write", { room: GENERAL_ROOM, text: "@all agents go", ...(all ? { all } : {}) });
  const named = allNames(await call("ben", "rooms.people", { room: GENERAL_ROOM })), n = (await read("ben")).length;
  expect(named).toEqual(["Ben's Gemini", "Ben's Claude Code", "Ben's Codex"]);
  await call("mei", "rooms.mine", { whenCalled: "itself" }); // in between
  await expect(send(named)).rejects.toThrow(/more than your box named: Mei's Antigravity too/);
  await expect(send()).rejects.toThrow(/more than your box named/);
  expect(await read("ben")).toHaveLength(n);
  expect(calls(await send([...named, "Mei's Antigravity"]))).toHaveLength(4);
  // One fewer than named is no harm.
  await call("mei", "rooms.mine", { whenCalled: "off" });
  expect(calls(await send([...named, "Mei's Antigravity"]))).toHaveLength(3);
});
