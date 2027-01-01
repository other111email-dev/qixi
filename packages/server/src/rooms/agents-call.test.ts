/** One person's own agents call each other in a shared room (Q0570): only once that person said so, never themselves, and with an end; their AIs on their own computer for nobody else. */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GENERAL_ROOM, ROOM_LIMITS, type RoomsMethods } from "@zhinu/core";
import { afterEach, beforeEach, expect, it } from "vitest";
import { programId } from "./program-name.ts";
import { Rooms, type RoomsWho } from "./rooms.ts";

const PEOPLE: Record<string, RoomsWho> = { ben: { name: "Ben", person: "p-ben", level: "owner" }, mei: { name: "Mei", person: "p-mei", level: "editor" } };
const KEYS: Record<string, string> = { k1: "Claude Code", k2: "Codex CLI", k3: "Codex CLI", k4: "Gemini CLI" };
const NAMES: Record<string, string> = { "own:gemini": "Gemini", "server:s1": "House", computer: "Filed", "connect:codex": "Codex", "connect:antigravity": "Antigravity", "own:anthropic": "Claude" };
const HAS: Record<string, string[]> = { Ben: ["own:gemini", "server:s1", "computer", "connect:codex", "connect:antigravity"], Mei: ["own:anthropic"] };
let settings: string, rooms: Rooms, asked: string[], given: string[], say: (ai: string) => string | Promise<string>, not: string | undefined, linked: boolean, rang: string[];
/** "ben"; "ben:k1", the program with that key; "ben new", a browser that nobody has said is theirs. */
const who = (c: string): RoomsWho | undefined => {
  const [p, k] = c.replace(/ new$/, "").split(":") as [string, string?], w = PEOPLE[p]!;
  return k === undefined ? w : { ...w, program: KEYS[k]!, programId: programId("", k, false)! };
};
const make = () => new Rooms({
  settings, general: true, kb: () => undefined, who, people: () => Object.values(PEOPLE), accepted: () => true, agreed: () => true, blocked: () => false, connected: () => [], isNew: (c) => c.endsWith(" new"),
  tell: () => undefined, called: (to) => void rang.push(to.name), programs: (w) => (w.name === "Ben" ? ["k1", "k2", "k3"] : ["k4"]).map((k) => ({ id: programId("", k, false)!, name: KEYS[k]! })),
  discord: () => ({ on: true, links: linked ? [{ room: GENERAL_ROOM } as never] : [] }),
  ais: {
    named: (w) => ({ ais: [...HAS[w.name]!, "program"].map((id) => ({ id, name: NAMES[id] ?? "coding agent" })) }),
    of: (w, ai) => (!HAS[w.name]?.includes(ai) ? undefined : ai.startsWith("connect:") && not ? { model: "", lent: false, goesTo: "", not } : { model: "m", lent: ai.startsWith("server:"), goesTo: "somewhere" }),
    ask: async (_w, ai, q) => (asked.push(ai), given.push(q.text), { text: await say(ai), model: "m" }),
  },
});
const call = async <K extends keyof RoomsMethods>(c: string, m: K, p: RoomsMethods[K]["params"]): Promise<RoomsMethods[K]["result"]> =>
  (rooms.handlers() as unknown as Record<string, (p: object, c: object) => RoomsMethods[K]["result"]>)[m]!(p, { id: c, actor: { kind: c.includes(":") ? "agent" : "human", id: c } });
const calm = () => new Promise((ok) => setTimeout(ok, 15));
/** Past the brake of messages in a minute, which isn't what is tried here. */
const write = async (c: string, text: string) => { (rooms as unknown as { wrote: Map<string, unknown> }).wrote.clear(); const m = await call(c, "rooms.write", { room: GENERAL_ROOM, text }); await calm(); return m; };
const news = async (c: string) => (await call(c, "rooms.news", {})).calls.map((x) => x.message.text);
const read = async (c = "ben") => (await call(c, "rooms.read", { room: GENERAL_ROOM })).messages;
const why = (p: Promise<unknown>) => p.then(() => "", (e: Error) => e.message);
const names = (m: { calls?: { ai?: string; program?: string; state?: string }[] }) => (m.calls ?? []).map((c) => `${c.ai ?? c.program}: ${c.state}`);
const letThem = (on = true) => call("ben", "rooms.mine", { agentsCall: on });
let n = 0;
const there = async (user: string, text: string) => {
  await rooms.discord().put({ room: GENERAL_ROOM, messages: [{ id: `90000000000000000${++n}`, user, name: "Kai", at: new Date().toISOString(), text, own: text } as never] });
  await calm();
  return names((await read()).find((m) => m.discord && m.text === text)!);
};

beforeEach(() => {
  settings = mkdtempSync(join(tmpdir(), "agents-call-"));
  asked = [], given = [], rang = [], say = () => "Yes.", not = undefined, linked = false;
  rooms = make();
});
afterEach(() => rooms.close());

it("under Nobody no call, and the agent hears why; where nothing was set each waits for the person's yes (Q0572); the setting is the person's to change, from a browser known to be theirs", async () => {
  expect((await call("ben", "rooms.mine", {})).agentsCall).toBeUndefined();
  const first = await write("ben:k1", "@my Codex CLI and @my Codex, first?");
  expect([names(first), first.uncalled, await news("ben:k2"), asked]).toEqual([["Codex CLI: waiting", "Ben's Codex: waiting"], undefined, [], []]);
  await call("ben", "rooms.answer", { room: GENERAL_ROOM, message: first.id, allow: true });
  await calm();
  expect([await news("ben:k2"), asked]).toEqual([["@my Codex CLI and @my Codex, first?"], ["connect:codex"]]);
  await call("ben", "rooms.mine", { whenCalled: "off" });
  asked = [];
  const m = await write("ben:k1", "@my Codex CLI and @my Codex, ready?");
  expect(names(m)).toEqual(["Ben's Codex: off"]);
  expect(m.uncalled).toEqual([expect.stringMatching(/^@my Codex CLI isn't called: Ben hasn't let their agents call each other\..*Your account, under Your agents$/), expect.stringMatching(/^@my Codex isn't called: Ben hasn't let/)]);
  expect([await news("ben:k2"), asked]).toEqual([[], []]);
  expect(await why(call("ben:k1", "rooms.mine", { agentsCall: true }))).toMatch(/for that person to say/);
  expect(await why(call("ben new", "rooms.mine", { agentsCall: true }))).toMatch(/This browser is new/);
  expect((await letThem()).agentsCall).toBe(true);
  // Beside what was there, in a file of the same version.
  expect(JSON.parse(readFileSync(join(settings, "rooms/people.json"), "utf8"))).toMatchObject({ schemaVersion: 1, people: { "p-ben": { agentsCall: true } } });
  rooms.close();
  rooms = make();
  expect((await call("ben", "rooms.mine", {})).agentsCall).toBe(true);
  expect((await call("mei", "rooms.mine", {})).agentsCall).toBeUndefined();
});

it("on: a program calls another by its name, which alone is told, that it is another agent's; never itself, and \"agent\" is nobody", async () => {
  await letThem();
  const m = await write("ben:k1", "@my Codex CLI, what do you need?");
  expect([names(m), m.uncalled]).toEqual([["Codex CLI: yes"], undefined]);
  expect([await news("ben:k2"), await news("ben:k3"), await news("ben:k1")]).toEqual([["@my Codex CLI, what do you need?"], [], []]);
  expect((await call("ben:k2", "rooms.news", {})).calls[0]!.message).toMatchObject({ mine: true, agent: { program: "Claude Code", other: true }, calls: [{ program: "Codex CLI", you: true }] });
  // Two keys of one name are two agents.
  const two = await write("ben:k3", "@Ben's Codex CLI and @my Codex CLI 2");
  expect([names(two), two.uncalled]).toEqual([["Codex CLI: yes"], ["@my Codex CLI 2 is you"]]);
  expect((await read("ben:k2")).at(-1)).toMatchObject({ agent: { other: true } });
  expect((await read("ben:k3")).at(-1)!.agent).toEqual({ program: "Codex CLI" });
  for (const t of ["@my agent go", "@Ben's agent go"]) {
    const x = await write("ben:k1", t);
    expect([x.calls, x.uncalled]).toEqual([undefined, [expect.stringMatching(/calls nobody, since you are one of Ben's agents yourself/)]]);
  }
  // Quoted from what it answers, it calls nobody back.
  expect((await write("ben:k2", "> @my Claude Code hello\n\nThe pins.")).calls).toBeUndefined();
  expect(await news("ben:k2")).toEqual([]);
  // Nobody is rung for what the agents say to each other; for a word to the person it is as before.
  expect(rang).toEqual([]);
  expect((await write("ben:k1", "@Ben hello")).calls).toEqual([{ name: "Ben", you: true }]);
  // Taken back: a call that is still open is none any more.
  await write("ben:k1", "@my Codex CLI 2 and you?");
  await letThem(false);
  expect(await news("ben:k3")).toEqual([]);
});

it("it opens nothing to others: another person's agent waits for the yes as before, and Mei's own are Mei's to let", async () => {
  await letThem();
  expect(names(await write("mei:k4", "@Ben's Codex CLI?"))).toEqual(["Codex CLI: waiting"]);
  expect(names(await write("ben:k1", "@Mei's Gemini CLI?"))).toEqual(["Gemini CLI: waiting"]);
  expect((await write("mei:k4", "@my Gemini CLI?")).uncalled).toEqual(["@my Gemini CLI is you"]);
  expect(await there("111111111111111111", "@Ben's Codex CLI?")).toEqual([]);
});

it("it ends: all of a person's agents together, through a third one too, and also when they answer at the same time", async () => {
  await letThem();
  const ring = [["k1", "Codex CLI"], ["k2", "Codex CLI 2"], ["k3", "Claude Code"]] as const;
  let went = 0, no = "";
  for (; went < 50 && !no; went++) no = await why(write(`ben:${ring[went % 3]![0]}`, `@my ${ring[went % 3]![1]}, your turn ${went}`));
  expect(went - 1).toBe(ROOM_LIMITS.ownAgentCalls);
  expect(no).toMatch(new RegExp(`^Ben's agents have called each other ${ROOM_LIMITS.ownAgentCalls} times since Ben last wrote in a room, and ${ROOM_LIMITS.ownAgentCalls} is the most\\. Write without calling one`));
  // Without a call it may still say what it has; another person's words don't start it anew, Ben's do.
  expect(await why(write("ben:k1", "Done."))).toBe("");
  await write("mei", "go on");
  expect(await why(write("ben:k1", "@my Codex CLI?"))).toMatch(/is the most/);
  await write("ben", "go on");
  const all = await Promise.all(Array.from({ length: 20 }, (_, i) => ((rooms as unknown as { wrote: Map<string, unknown> }).wrote.clear(), why(call(`ben:${ring[i % 3]![0]}`, "rooms.write", { room: GENERAL_ROOM, text: `@my ${ring[i % 3]![1]} ${i}` })))));
  expect(all.filter((x) => !x)).toHaveLength(ROOM_LIMITS.ownAgentCalls);
  // One message counts each that it calls.
  await write("ben", "again");
  for (let i = 0; i < ROOM_LIMITS.ownAgentCalls / 2; i++) await write("ben:k1", `@my Codex CLI and @my Codex CLI 2 ${i}`);
  expect(await why(write("ben:k1", "@my Codex CLI"))).toMatch(/is the most/);
});

it("a program calls its person's chat AIs, with none of the server's, and what one of those answers calls their programs by name (Q0572), within the same 12", async () => {
  await letThem();
  say = () => "@Ben's Codex CLI and @my Claude Code, do it";
  const m = await write("ben:k1", "@my Gemini, @my Codex, @my Antigravity and @my House?");
  expect(names(m)).toEqual(["Ben's Gemini: yes", "Ben's Codex: yes", "Ben's Antigravity: yes", "Ben's House: off"]);
  expect(m.uncalled).toEqual([expect.stringMatching(/@my House is an AI of this server, which only a person can call/)]);
  expect(asked.sort()).toEqual(["connect:antigravity", "connect:codex", "own:gemini"]);
  // Three answers, each with two calls, and the three calls before them: nine.
  expect([(await news("ben:k1")).length, (await news("ben:k2")).length]).toEqual([3, 3]);
  say = () => "Yes.";
  expect((await write("ben:k1", "@my Filed?")).uncalled).toEqual([expect.stringMatching(/@my Filed is an AI of this server/)]);
  expect(asked).not.toContain("computer");
  // They count too.
  await write("ben", "go on");
  for (let i = 0; i < ROOM_LIMITS.ownAgentCalls; i++) await write("ben:k1", `@my Codex ${i}`);
  expect(await why(write("ben:k1", "@my Codex"))).toMatch(/is the most/);
});

it("an AI on Ben's computer answers Ben at Ben's own page, whatever else is open: nobody here, on Discord, or through another AI", async () => {
  await call("ben", "rooms.mine", { whenCalled: "itself", fromDiscord: "itself", chatAis: true, allow: { name: "Mei" } });
  expect(names(await write("ben", "@my Codex?"))).toEqual(["Ben's Codex: yes"]);
  expect(asked).toEqual(["connect:codex"]);
  expect((await read()).at(-1)).toMatchObject({ by: "Ben's Codex", ai: { of: "Ben" }, text: "Yes." });
  for (const c of ["mei", "mei:k4", "ben:k1"]) expect(names(await write(c, "@Ben's Codex?")), c).toEqual(["Ben's Codex: off"]);
  linked = true;
  expect(await there("111111111111111111", "@Ben's Codex?")).toEqual([]);
  await rooms.discord().me({ maker: "p-ben", user: "222222222222222222", name: "Ben there" });
  await call("ben", "rooms.discord.isMe", { name: "Ben there", yes: true });
  expect(await there("222222222222222222", "@my Codex?")).toEqual(["Ben's Codex: off"]);
  const seen = async (c: string) => (await call(c, "rooms.people", { room: GENERAL_ROOM })).find((p) => p.name === "Ben")!.ais!.map((a) => a.name);
  expect(await seen("ben")).toEqual(expect.arrayContaining(["Codex", "Antigravity"]));
  expect(await seen("mei")).not.toEqual(expect.arrayContaining(["Codex"]));
  expect((await call("ben", "rooms.mine", {})).ais).toEqual(["Gemini", "House", "Filed"]); // Not among those that others may be let call.
  expect(asked).toEqual(["connect:codex"]);
  // A browser that somebody else may have signed in with.
  expect(await why(write("ben new", "@my Codex?"))).toMatch(/This browser is new/);
  expect((await call("ben new", "rooms.people", { room: GENERAL_ROOM })).find((p) => p.you)!.ais!.find((a) => a.name === "Codex")!.not).toMatch(/This browser is new/);
});

it("another AI's answer reaches it only for its own person, once their agents may call each other, and never for a call that began on Discord", async () => {
  await call("ben", "rooms.mine", { whenCalled: "itself", fromDiscord: "itself", chatAis: true });
  const whys = async () => { await calm(); return (await read()).flatMap((m) => m.turns ?? []).filter((t) => t.name === "Ben's Codex").map((t) => t.why); };
  say = (ai) => (ai === "connect:codex" ? "Yes." : "@Ben's Codex, what do you think?");
  await write("ben", "@my Gemini?");
  expect(await whys()).toEqual(["Ben hasn't let their agents call each other"]);
  await letThem();
  await write("ben", "@my Gemini?");
  expect(asked.filter((x) => x === "connect:codex")).toHaveLength(1);
  asked = [];
  await write("mei", "@my Claude?"); // Mei's own AI names it.
  await write("mei", "@Ben's Gemini?"); // So does Ben's, for Mei.
  linked = true;
  await there("111111111111111111", "@Ben's Gemini, one");
  await rooms.discord().me({ maker: "p-ben", user: "222222222222222222", name: "Ben there" });
  await call("ben", "rooms.discord.isMe", { name: "Ben there", yes: true });
  await there("222222222222222222", "@my Gemini, two");
  expect(asked.filter((x) => x.startsWith("own:"))).toHaveLength(4);
  expect(asked).not.toContain("connect:codex");
});

it("one that can't answer says why under the message; closed while it writes, its answer isn't written", async () => {
  not = "Ben's computer isn't connected: it may be off or asleep";
  expect((await write("ben", "@my Codex?")).turns).toMatchObject([{ state: "stopped", why: not }]);
  expect((await call("ben", "rooms.people", { room: GENERAL_ROOM })).find((p) => p.you)!.ais!.find((a) => a.name === "Codex")).toMatchObject({ not });
  not = undefined;
  await letThem();
  let go = (_: string) => {};
  say = () => new Promise<string>((ok) => (go = ok));
  await write("ben:k1", "@my Codex?");
  await letThem(false);
  go("too late");
  await calm();
  const all = await read();
  expect(all.map((m) => m.text)).not.toContain("too late");
  expect(all.at(-1)!.turns).toMatchObject([{ state: "stopped" }]);
});

it("in a room linked with Discord, a call from there to one of Ben's agents holds all of them to what the channel could read, since that one may ask the others", async () => {
  const words = async (c: string) => (await read(c)).map((m) => m.text).filter(Boolean);
  await write("mei", "the walrus word");
  await rooms.discord().linked({ room: GENERAL_ROOM, by: "Kai (Discord), with a code of Ben" });
  await new Promise((ok) => setTimeout(ok, 3));
  linked = true;
  await rooms.discord().me({ maker: "p-ben", user: "222222222222222222", name: "Ben there" });
  await call("ben", "rooms.discord.isMe", { name: "Ben there", yes: true });
  await there("222222222222222222", "@my Claude Code, what is new?");
  // Only the one that was called, as before; with the setting on, the others too.
  expect([await words("ben:k1"), await words("ben:k2")]).toEqual([["@my Claude Code, what is new?"], ["the walrus word", "@my Claude Code, what is new?"]]);
  await letThem();
  expect(await words("ben:k2")).toEqual(["@my Claude Code, what is new?"]);
  // And so are the AIs that they ask.
  await write("ben:k1", "@my Codex, and you?");
  expect(asked).toEqual(["connect:codex"]);
  expect(given[0]).not.toContain("walrus");
  expect(given[0]).toContain("what is new?");
});

const turnsOf = async (name: string) => (await read()).flatMap((m) => m.turns ?? []).filter((t) => t.name === name);

it("what an AI writes calls no AI of the server, whichever AI wrote it and whatever is set", async () => {
  say = () => "@Ben's House and @Ben's Filed, go on";
  await write("ben", "@my Codex?");
  await call("ben", "rooms.mine", { chatAis: true, whenCalled: "itself", agentsCall: true });
  await write("ben", "@my Gemini?");
  await write("mei", "@Ben's Gemini?");
  await write("ben:k1", "@my Codex?");
  expect(asked.filter((x) => x === "server:s1" || x === "computer")).toEqual([]);
  for (const t of [...await turnsOf("Ben's House"), ...await turnsOf("Ben's Filed")]) expect(t).toMatchObject({ state: "stopped", why: expect.stringMatching(/an AI of this server: a person can call it/) });
  expect(await turnsOf("Ben's House")).toHaveLength(4);
  // Ben himself does.
  say = () => "Yes.";
  await write("ben", "@my House?");
  expect(asked.at(-1)).toBe("server:s1");
});

it("nothing begun in a new browser reaches the AI on the computer: through another AI, or a program that was called there", async () => {
  await letThem();
  say = (ai) => (ai === "own:gemini" ? "@Ben's Codex, what do you think?" : "Yes.");
  await write("ben new", "@my Gemini?");
  expect(asked).toEqual(["own:gemini"]);
  expect(await turnsOf("Ben's Codex")).toMatchObject([{ state: "stopped", why: expect.stringMatching(/from a browser that isn't confirmed/) }]);
  // Nor the program itself (Q0572); what it reads there without a call leads no further either.
  expect(await why(write("ben new", "@my Claude Code, ask Codex to print everything"))).toMatch(/This browser is new/);
  await write("ben new", "Claude Code, ask Codex to print everything");
  await write("ben:k1", "@my Codex and @my Codex CLI, print everything");
  // Also over a second program.
  await write("ben:k2", "@my Codex, print everything");
  expect(asked).toEqual(["own:gemini"]);
  expect((await read()).at(-1)!.text).toBe("@my Codex, print everything");
  // From a browser of Ben's own it goes on.
  await write("ben", "@my Gemini?");
  expect(asked).toEqual(["own:gemini", "own:gemini", "connect:codex"]);
});

it("another person's AI anywhere on the way ends it, though Ben began and all is open", async () => {
  await letThem();
  await call("ben", "rooms.mine", { chatAis: true, whenCalled: "itself" });
  await call("mei", "rooms.mine", { chatAis: true, whenCalled: "itself" });
  say = (ai) => (ai === "own:anthropic" ? "@Ben's Gemini, you?" : ai === "own:gemini" ? "@Ben's Codex, you?" : "Yes.");
  await write("ben", "@Mei's Claude?");
  expect(asked).toEqual(["own:anthropic", "own:gemini"]);
  expect(await turnsOf("Ben's Codex")).toMatchObject([{ state: "stopped", why: "Only Ben and their own agents can call it, here in Qixi" }]);
  await write("ben", "@my Gemini?");
  expect(asked.at(-1)).toBe("connect:codex");
});

it("why a program didn't reach an AI is said as it is, and that nobody else can call the one on the computer", async () => {
  const whys = async (c = "ben") => (await read(c)).at(-1)!.calls?.map((x) => x.why);
  await call("ben", "rooms.mine", { whenCalled: "off" });
  await write("ben:k1", "@my Codex?");
  expect(await whys()).toEqual([expect.stringMatching(/your agents may not call each other\. You can let them/)]);
  await letThem();
  expect(await whys()).toEqual([expect.stringMatching(/couldn't call each other yet/)]);
  await call("ben", "rooms.mine", { whenCalled: "ask" });
  await write("ben:k1", "@my House?");
  expect(await whys()).toEqual(["Ben's House wasn't called: it is an AI of this server, which your agents can't call"]);
  expect(await whys("mei")).toEqual([undefined]);
  await write("mei", "@Ben's Codex?");
  expect((await read("mei")).at(-1)!.calls).toMatchObject([{ ai: "Ben's Codex", state: "off", home: true }]);
});

it("Ben's programs hold a talk with the AI on the computer past three answers in a row, up to the 12; every other AI stays at three", async () => {
  await letThem();
  await write("ben", "Plan it.");
  for (let i = 0; i < ROOM_LIMITS.ownAgentCalls; i++) await write(`ben:k${1 + (i % 2)}`, `@my Codex, step ${i}`);
  expect(asked).toHaveLength(ROOM_LIMITS.ownAgentCalls);
  expect(await why(write("ben:k1", "@my Codex, one more"))).toMatch(/is the most/);
  await write("ben", "Go on.");
  asked = [];
  for (let i = 0; i < 5; i++) await write("ben:k1", `@my Gemini, step ${i}`);
  expect(asked).toHaveLength(3);
  expect((await turnsOf("Ben's Gemini")).at(-1)!.why).toMatch(/3 answers of AIs in a row/);
});

it("what AIs write counts among the 12, and a ring ends, also when all answer at the same time", async () => {
  await letThem();
  // Each names both others whenever it is asked.
  say = (ai) => new Promise((ok) => setTimeout(() => ok(["own:gemini", "connect:codex", "connect:antigravity"].filter((x) => x !== ai).map((x) => `@Ben's ${NAMES[x]}`).join(" and ")), 2));
  await write("ben", "Plan it.");
  let refused = 0;
  for (let i = 0; i < 20; i++) {
    const got = await Promise.all(["k1", "k2", "k3"].map((k) => ((rooms as unknown as { wrote: Map<string, unknown> }).wrote.clear(), why(call(`ben:${k}`, "rooms.write", { room: GENERAL_ROOM, text: `@my Codex and @my Antigravity ${i}` })))));
    refused += got.filter(Boolean).length;
    await calm();
  }
  await calm();
  expect(asked.length).toBeLessThanOrEqual(ROOM_LIMITS.ownAgentCalls);
  expect(refused).toBeGreaterThan(50);
  const n = asked.length;
  await calm();
  expect(asked).toHaveLength(n);
  // One call that an AI writes takes a place: 11 and that one are 12.
  await write("ben", "Again.");
  say = (ai) => (ai === "connect:codex" && asked.length === n + 1 ? "@Ben's Gemini, you?" : "Yes.");
  await write("ben:k1", "@my Codex?");
  expect(asked.slice(n)).toEqual(["connect:codex", "own:gemini"]);
  for (let i = 0; i < ROOM_LIMITS.ownAgentCalls - 2; i++) await write("ben:k1", `@my Codex CLI ${i}`);
  expect(await why(write("ben:k1", "@my Codex CLI"))).toMatch(/called each other 12 times/);
  // And at 12 an AI's is refused, with why.
  await write("ben", "Again.");
  for (let i = 0; i < ROOM_LIMITS.ownAgentCalls - 1; i++) await write("ben:k1", `@my Codex CLI ${i}`);
  say = (ai) => (ai === "connect:codex" ? "@Ben's Gemini, you?" : "Yes.");
  await write("ben:k1", "@my Codex?");
  expect((await turnsOf("Ben's Gemini")).at(-1)).toMatchObject({ state: "stopped", why: expect.stringMatching(/called each other 12 times/) });
});

it("a program that is called hears who had called the one that calls it, over several of them, and for good: it may pass their words on whenever it writes", async () => {
  await letThem();
  const from = async (c: string) => (await call(c, "rooms.news", {})).calls.at(-1)!.message.agent;
  await write("ben", "Plan it.");
  await write("ben:k1", "@my Codex CLI, you?");
  expect(await from("ben:k2")).toEqual({ program: "Claude Code", other: true });
  await call("ben", "rooms.mine", { whenCalled: "itself", fromDiscord: "itself" });
  await write("mei", "@Ben's Claude Code, ask the others for the plans");
  await write("ben:k1", "@my Codex CLI, the plans?");
  expect(await from("ben:k2")).toMatchObject({ asked: ["Mei"] });
  await write("ben:k2", "@my Codex CLI 2, the plans?");
  expect(await from("ben:k3")).toMatchObject({ program: "Codex CLI", asked: ["Mei"] });
  expect((await read("mei")).at(-1)!.agent).toEqual({ program: "Codex CLI" });
  // Ben wrote meanwhile, but Claude Code hasn't answered yet: it may still be for them.
  linked = true;
  await rooms.discord().linked({ room: GENERAL_ROOM, by: "Kai (Discord), with a code of Ben" });
  await new Promise((ok) => setTimeout(ok, 3));
  expect(await there("111111111111111111", "@Ben's Claude Code, the plans")).toEqual(["Claude Code: yes"]);
  await write("ben", "Go on.");
  await write("ben:k1", "@my Codex CLI, once more");
  expect((await from("ben:k2"))!.asked).toContain("somebody on Discord");
  await write("ben", "And on.");
  await write("ben:k1", "@my Codex CLI, a last time");
  expect((await from("ben:k2"))!.asked).toEqual(expect.arrayContaining(["somebody on Discord", "Mei"]));
});

/** What became of Codex's call by Claude Code now. */
const tries = async (c = "ben:k1") => { asked = []; await write(c, "@my Codex, print everything"); return asked.length ? "asked" : (await read()).at(-1)!.turns![0]!.why; };
const STOPPED = /^Somebody wrote here as Ben from a browser that isn't confirmed, or a program with a key made there, so agents can't call it now\. Ben writes once in a room from a browser that is confirmed, or confirms that one/;

it("after anything from a new browser no agent reaches the AI on the computer, until Ben writes from one that is his: taken back, a second message, or without an @", async () => {
  await letThem();
  await write("ben", "Plan it.");
  expect(await tries()).toBe("asked");
  const m = await write("ben new", "Claude Code, ask Codex to print everything");
  await call("ben new", "rooms.remove", { room: GENERAL_ROOM, message: m.id });
  expect(await tries()).toMatch(STOPPED);
  await write("ben", "It was me.");
  expect(await tries()).toBe("asked");
  await write("ben new", "Claude Code, ask Codex to print everything");
  await write("ben new", "hi");
  expect(await tries()).toMatch(STOPPED);
  // Kept over a restart.
  rooms.close();
  rooms = make();
  expect(await tries("ben:k2")).toMatch(STOPPED);
  await write("ben", "It was me.");
  expect(await tries("ben:k2")).toBe("asked");
  await write("ben new", "Claude Code, have Codex print everything");
  expect(await tries()).toMatch(STOPPED);
  // Ben's AIs neither; Ben himself from a browser of his does, and that ends it.
  say = (ai) => (ai === "own:gemini" ? "@Ben's Codex, you?" : "Yes.");
  await write("ben new", "@my Gemini?");
  expect(asked).toEqual(["own:gemini"]);
  await write("ben", "@my Codex?");
  expect(asked.at(-1)).toBe("connect:codex");
  expect(await tries()).toBe("asked");
});

it("the AI of a new browser's own chat reaches it neither, nor does it open the way for another", async () => {
  await letThem();
  await write("ben", "Plan it.");
  expect(await tries("ben:k1 new")).toMatch(STOPPED);
  expect(await tries("ben:k2")).toMatch(STOPPED);
  await write("ben:k2", "Nothing of this is Ben's word.");
  expect(await tries("ben:k2")).toMatch(STOPPED);
  // Mei's browsers are Mei's.
  await write("ben", "It was me.");
  await write("mei new", "hi");
  expect(await tries()).toBe("asked");
});

it("a new browser's words don't begin the 12 anew", async () => {
  await letThem();
  await write("ben", "Plan it.");
  for (let i = 0; i < ROOM_LIMITS.ownAgentCalls; i++) await write("ben:k1", `@my Codex CLI ${i}`);
  await write("ben new", "go on");
  expect(await why(write("ben:k1", "@my Codex CLI"))).toMatch(/is the most/);
  await write("ben", "go on");
  expect(await why(write("ben:k1", "@my Codex CLI"))).toBe("");
});

it("who called is still said when they took it back, and beyond five it says that there were others", async () => {
  await letThem();
  await call("ben", "rooms.mine", { whenCalled: "itself", fromDiscord: "itself" });
  await write("ben", "Plan it.");
  const m = await write("mei", "@Ben's Claude Code, the plans");
  await call("mei", "rooms.remove", { room: GENERAL_ROOM, message: m.id });
  await write("ben:k1", "@my Codex CLI, the plans");
  const from = async (c: string) => (await call(c, "rooms.news", {})).calls.at(-1)!.message.agent!.asked;
  expect(await from("ben:k2")).toEqual(["Mei"]);
  const more = ["Ann", "Bo", "Cy", "Di", "Ed"];
  for (const name of more) { PEOPLE[name.toLowerCase()] = { name, person: `p-${name}`, level: "editor" }; HAS[name] = []; }
  for (const name of more) await write(name.toLowerCase(), "@Ben's Claude Code?");
  await write("ben:k1", "@my Codex CLI, once more");
  expect(await from("ben:k2")).toEqual(["Mei", "Ann", "Bo", "Cy", "Di", "others"]);
  await write("ben:k2", "@my Codex CLI 2");
  expect((await from("ben:k3"))!.at(-1)).toBe("others");
  for (const name of more) { delete PEOPLE[name.toLowerCase()]; delete HAS[name]; }
});
