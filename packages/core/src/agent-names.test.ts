import { describe, expect, it } from "vitest";
import { agentCall, agentsMissing, agentsNamed, aiNames, unquoted } from "./agent-names.ts";

const ais = [{ id: "own:gemini", name: "Gemini" }, { id: "server:1", name: "Sonnet 5.6" }, { id: "x", name: "Sonnet 5" }, { id: "p", name: "Claude Code" }];
const people = [{ who: 1, name: "Ben", ais }, { who: 2, name: "Ben Two", ais: [{ id: "c", name: "Codex" }] }, { who: 3, name: "My" }];
const got = (t: string, chat = false) => agentsNamed(t, people, { ais, chat }).map((c) => [c.who ?? "me", c.ai?.id ?? "primary", t.slice(c.at, c.end)]);

describe("how an @ names an agent", () => {
  it("a person's primary agent, and one AI by its name", () => {
    expect(got("@Ben's agent and @my agent")).toEqual([[1, "primary", "@Ben's agent"], ["me", "primary", "@my agent"]]);
    expect(got("@ben’s gemini, @my Claude  code: hi")).toEqual([[1, "own:gemini", "@ben’s gemini"], ["me", "p", "@my Claude  code"]]);
  });
  it("the longest name, of people and of AIs", () => {
    expect(got("@Ben Two's Codex @Ben Two's Gemini")).toEqual([[2, "c", "@Ben Two's Codex"]]);
    expect(got("@my Sonnet 5.6. @my Sonnet 5. @my Sonnet 5.7")).toEqual([["me", "server:1", "@my Sonnet 5.6"], ["me", "x", "@my Sonnet 5"]]);
    expect(got("@My's agent")).toEqual([[3, "primary", "@My's agent"]]);
  });
  it("an AI alone only in one's own chat", () => {
    expect(got("@Gemini hi")).toEqual([]);
    expect(got("@Gemini hi", true)).toEqual([["me", "own:gemini", "@Gemini"]]);
  });
  it("no call: an e-mail address, a person alone, a longer word, a name nobody has", () => {
    expect(got("a@my agent, @Ben, @my agents, @my Geminis, @Eve's agent, @", true)).toEqual([]);
  });
  it("names with signs that mean something in a rule", () => {
    expect(agentsNamed("@A.(b)*'s C++ x", [{ who: 1, name: "A.(b)*", ais: [{ id: "c", name: "C++" }] }])).toHaveLength(1);
  });
  it("what a list offers is read back as the same", () => {
    for (const a of ais) {
      expect(got(agentCall("me", a))).toEqual([["me", a.id, agentCall("me", a)]]);
      expect(got(agentCall("chat", a), true)[0]![1]).toBe(a.id);
      expect(got(agentCall({ name: "Ben" }, a))[0]!.slice(0, 2)).toEqual([1, a.id]);
    }
    expect([agentCall("chat"), agentCall({ name: "Ben" })]).toEqual(["@my agent", "@Ben's agent"]);
  });
  it("a longer name that nobody has here is no call of a shorter one, and can be said", () => {
    const own = [{ id: "own:anthropic", name: "Claude" }, { id: "connect:codex", name: "Codex" }], ben = [{ who: 1, name: "Ben", ais: own }];
    const both = (t: string, chat = false) => [agentsNamed(t, ben, { ais: own, chat }).map((x) => x.ai?.name ?? "agent"), agentsMissing(t, ben, { ais: own, chat }).map((x) => [x.who ?? "me", x.missing, t.slice(x.at, x.end)])];
    // One's own chat.
    expect(both("@Claude Code run the tests", true)).toEqual([[], [["me", "Claude Code", "@Claude Code"]]]);
    expect(both("@Antigravity hi", true)).toEqual([[], [["me", "Antigravity", "@Antigravity"]]]);
    expect(both("@Codex 2 hi, @Sonnet hi", true)).toEqual([[], [["me", "Codex 2", "@Codex 2"]]]);
    // Rooms and Discord.
    expect(both("@my Claude Code")).toEqual([[], [["me", "Claude Code", "@my Claude Code"]]]);
    // There no box warns, so a number is the task and never makes the call go nowhere; nor after "agent" anywhere.
    expect(both("@Ben's Codex 2 motors, @Ben's agent 3 wheels")).toEqual([["Codex", "agent"], []]);
    expect(both("@my agent 2 parts", true)).toEqual([["agent"], []]);
    expect(agentsNamed("@Ben's Codex 2 motors", [{ who: 1, name: "Ben", ais: [...own, { id: "c2", name: "Codex 2" }] }]).map((x) => x.ai?.id)).toEqual(["c2"]);
    expect(both("@Ben's Antigravity")).toEqual([[], [[1, "Antigravity", "@Ben's Antigravity"]]]);
    // Not in one's own chat "@Codex" alone is nobody's.
    expect(both("@Claude Code, @Antigravity")).toEqual([[], []]);
    // Still a call: a number with a unit, one after a comma or on the next line, a word that goes on.
    expect(both("@Codex 10k is wrong, @Codex, 2 of them, @Codex\n2 parts, @Claude coder", true)).toEqual([["Codex", "Codex", "Codex", "Claude"], []]);
    // In the list it is one like the others.
    expect(agentsNamed("@Claude Code and @Codex 2", [], { ais: [...own, { id: "p", name: "Claude Code" }, { id: "c2", name: "Codex 2" }], chat: true }).map((x) => x.ai?.id)).toEqual(["p", "c2"]);
  });
  it("quotes and code call nobody, and everything else keeps its place", () => {
    for (const t of ["> @Gemini said this", "see `@Gemini`", "``a ` @Gemini``", "```\n@my agent\n```", "~~~\n```\n@Gemini", "a `b\n@Gemini` c"]) {
      expect(got(unquoted(t), true), t).toEqual([]);
      expect(unquoted(t)).toHaveLength(t.length);
    }
    const t = "> 😀 @Gemini\n`x` @Gemini look, it's 5` long";
    expect(unquoted(t)).toHaveLength(t.length);
    expect(agentsNamed(unquoted(t), [], { ais, chat: true }).map((c) => t.slice(c.at))).toEqual(["@Gemini look, it's 5` long"]);
    // Code between the words doesn't make one name of them.
    expect(got(unquoted("@my `x` agent"))).toEqual([]);
  });
  it("names that can be told apart", () => {
    expect(aiNames([{ id: "1", name: "Codex" }, { id: "2", name: "codex" }, { id: "3", name: "agent" }, { id: "4", name: " @ " }]).map((a) => a.name)).toEqual(["Codex", "codex 2", "agent 2", "AI"]);
  });
});
