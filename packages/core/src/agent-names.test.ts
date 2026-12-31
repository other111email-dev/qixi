import { describe, expect, it } from "vitest";
import { agentCall, agentsNamed, aiNames } from "./agent-names.ts";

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
  it("names that can be told apart", () => {
    expect(aiNames([{ id: "1", name: "Codex" }, { id: "2", name: "codex" }, { id: "3", name: "agent" }, { id: "4", name: " @ " }]).map((a) => a.name)).toEqual(["Codex", "codex 2", "agent 2", "AI"]);
  });
});
