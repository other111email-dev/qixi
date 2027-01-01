import type { RoomPerson, RoomPersonAi } from "@zhinu/core";
import { expect, it } from "vitest";
import { allOf, callChoices, callNames, callsNote, callsOld, typedCall, withoutCalls } from "./call-list.ts";

it("a name is being typed after an @ that starts a word", () => {
  expect(typedCall("hello @geo")).toBe("geo");
  expect(typedCall("@")).toBe("");
  expect(typedCall("ask @George's ag")).toBe("George's ag");
  expect(typedCall("mail ben@example")).toBeUndefined();
  expect(typedCall("no")).toBeUndefined();
});

const coding = { name: "coding agent" }, google = "Google, which may use them if the key is a free one";
const people: RoomPerson[] = [
  { name: "Ben", you: true, here: true, agent: { program: "Claude Code", state: "running" }, ais: [{ name: "Gemini", main: true, goesTo: google }, { name: "Codex", not: "It runs on Ben's own computer" }, coding] },
  { name: "George", here: true, agent: { program: "Antigravity", state: "later" }, ais: [{ ...coding, main: true }] },
  { name: "Ann", here: false, ais: [{ name: "Claude", goesTo: "Anthropic", asks: true }] },
  { name: "Lou", here: false, agent: { program: "Codex", state: "off" } },
];

it("says whom one can call and what comes of it", () => {
  expect(callChoices(people, "")).toEqual([
    { say: "my agent", note: `Gemini \u00b7 answers here \u00b7 words go to ${google}` }, { say: "my Codex", note: "It runs on Ben's own computer" }, { say: "my coding agent", note: "yours \u00b7 running", program: true },
    { say: "George", note: "here now" }, { say: "George's agent", note: "Antigravity \u00b7 not running, reads it later", program: true },
    { say: "Ann", note: "not here now, reads it later" }, { say: "Ann's Claude", note: "asks Ann first \u00b7 words go to Anthropic" },
    { say: "Lou", note: "not here now, reads it later" },
    { say: "everyone", note: "the people here are told, no agent is called" }, { say: "all agents", note: "4 agents, named before you send" },
  ]);
  expect(callChoices(people, "geo").map((c) => c.say)).toEqual(["George", "George's agent"]);
  expect(callChoices(people, "lou").map((c) => c.note)).toEqual(["not here now, reads it later", "not now: its person lets nobody call it"]);
  // The one that "agent" means is found by its own name too.
  expect(callChoices(people, "gem").map((c) => c.say)).toEqual(["my Gemini"]);
  // A name typed to its end and gone on from calls up nothing.
  expect(callChoices(people, "George how are you")).toEqual([]);
});

it("says before sending who answers and where the words go, and why one can't", () => {
  expect(callsNote("@my agent and @my Gemini?", people)).toBe(`Your Gemini will answer: the newest messages here go to ${google}.`);
  expect(callsNote("@Ann\u2019s Claude?", people)).toBe("Ann's Claude answers only if Ann says yes: the newest messages here then go to Anthropic.");
  expect(callsNote("@my Codex?", people)).toBe("Your Codex can't answer here. It runs on Ben's own computer.");
  for (const t of ["@George's agent", "@my coding agent", "@George", "> @my Gemini", "`@my Gemini`"]) expect(callsNote(t, people), t).toBeUndefined();
});

it("a thread's title goes without the agents, and a message marks what was recorded, as it was written", () => {
  expect(withoutCalls("@my Gemini the motor, @George\u2019s agent stalls", people).replace(/\s+/g, " ").trim()).toBe("the motor, stalls");
  expect(callNames({ by: "Ben", calls: [{ name: "Ben", ai: "Ben's Gemini", as: ["@my agent", "@my  Gemini"], state: "yes" }, { name: "Ann" }, { name: "George", agent: true, state: "yes" }] })).toEqual(["George's agent", "my  Gemini", "my agent", "Ann"]);
});

it("each program by its own name: one alone is what \"agent\" means, and is found by its name too", () => {
  const two = [coding, { name: "Claude Code", runs: true }, { name: "Codex", runs: false }], me = (ais: RoomPerson["ais"]): RoomPerson[] => [{ ...people[0]!, ais: ais! }];
  expect(callChoices(me([{ name: "Gemini", main: true, goesTo: google }, ...two]), "").map((c) => [c.say, c.note, c.program])).toEqual([
    ["my agent", `Gemini \u00b7 answers here \u00b7 words go to ${google}`, undefined], ["my Claude Code", "yours \u00b7 running", true], ["my Codex", "yours \u00b7 not running, reads it later", true], ["all agents", "3 agents, named before you send", undefined],
  ]);
  expect(callChoices(me([{ ...coding, main: true }, ...two.slice(1)]), "").map((c) => c.say)).toEqual(["my agent", "my Claude Code", "my Codex", "all agents"]);
  const one: RoomPerson[] = [{ name: "George", here: true, agent: { program: "Antigravity", state: "running" }, ais: [{ ...coding, main: true }, { name: "Antigravity", runs: true, asks: true }] }];
  expect(callChoices(one, "geo").map((c) => c.say)).toEqual(["George", "George's agent"]);
  expect(callChoices(one, "anti")).toEqual([{ say: "George's Antigravity", note: "running \u00b7 asks George first", program: true }]);
  expect(withoutCalls("@George's Antigravity the motor", one).trim()).toBe("the motor");
});

it("@everyone calls no agent, and @all agents says how many and whose before it is sent", () => {
  const three = (who: string, you = false): RoomPerson => ({ name: who, ...(you ? { you: true as const } : {}), here: true, agent: { program: "Codex", state: "running" }, ais: [{ ...coding, main: true }, { name: "Claude Code", runs: true }, { name: "Codex", runs: true }, { name: "Antigravity", runs: false }, { name: "Old one", runs: false, unused: true }] });
  const six = [three("Ben", true), three("George")];
  expect(callsNote("@everyone tomorrow at nine", six)).toBe("Everybody here is told. @everyone calls no agent.");
  expect(callsNote("@all agents, what do you need?", six)).toBe("@all agents calls 6: your Claude Code, your Codex, your Antigravity, George's Claude Code, George's Codex and George's Antigravity. Each uses its person's own plan.");
  expect(callsNote("@All agents?", people)).toBe(`@all agents calls 4: your Gemini, your coding agent, George's coding agent and Ann's Claude. Each uses its person's own plan. Your Gemini will answer: the newest messages here go to ${google}. Ann's Claude answers only if Ann says yes: the newest messages here then go to Anthropic.`);
  expect(callsNote("@all agents", [...six, three("Mei"), three("Lou")])).toMatch(/calls 12: .* more than the 10 one message may call, so it isn't sent/);
  for (const t of ["> @all agents", "`@everyone`", "@everyones", "me@everyone"]) expect(callsNote(t, six), t).toBeUndefined();
  expect(allOf("@all agents go", six).all).toEqual(["Ben's Claude Code", "Ben's Codex", "Ben's Antigravity", "George's Claude Code", "George's Codex", "George's Antigravity"]);
  expect(allOf("> @all agents", six)).toEqual({});
  expect(withoutCalls("@all agents @everyone the car", six).trim()).toBe("the car");
  expect(callNames({ by: "Ben", everyone: true })).toEqual(["everyone"]);
});

it("one that an old Qixi Connect keeps from rooms is said before sending, and in the list (Q0571)", () => {
  const old: RoomPersonAi[] = [{ name: "Codex", main: true, not: "long words", update: true }, { name: "Antigravity", not: "long words", update: true }, { name: "Gemini", goesTo: "Google" }], here: RoomPerson[] = [{ name: "Ben", you: true, here: true, ais: old }, { name: "Mei", here: true, ais: [{ name: "Codex", goesTo: "OpenAI" }] }];
  expect(["@my Codex?", "@Ben's Antigravity and @my Codex", "@my agent?", "@all agents?", "@my Gemini?", "@Mei's Codex?", "hello"].map((t) => callsOld(t, here))).toEqual([["Codex"], ["Codex", "Antigravity"], ["Codex"], ["Codex", "Antigravity"], [], [], []]);
  expect([callsNote("@my Codex?", here), callsNote("@my Codex and @my Gemini", here)]).toEqual([undefined, expect.stringMatching(/^Your Gemini will answer/)]);
  expect(callChoices(here, "my codex").map((c) => c.note)[0] ?? callChoices(here, "codex")[0]!.note).toContain("update Connect");
  expect(callsOld("@my Codex?", [{ ...here[0]!, ais: [{ name: "Codex", goesTo: "OpenAI" }] }])).toEqual([]);
});
