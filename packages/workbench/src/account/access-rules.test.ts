import type { AgentDoor, ShownCallRow } from "@zhinu/core";
import { expect, it } from "vitest";
import { anyYes, fineCalls, fineTools, matesCall, opens, paysFor, personKey, mayChoices, mayFor, notHeld, toolAgents, waitsForTools, whichChoices, type Who, whoChoices, wordsOnly } from "./access-rules.ts";

const door = {
  allow: [{ name: "Mei" }], others: [{ name: "George" }, { name: "Kai", discord: "1111" }, { name: "Kai", discord: "2222" }],
  agents: [{ id: "program:a", name: "Claude Code", is: "program" }, { id: "own:gemini", name: "Gemini", is: "key" }, { id: "connect:codex", name: "Codex", is: "connect" }, { id: "connect:claude", name: "Claude Code at home", is: "connect" }, { id: "server:x", name: "Server's", is: "server" }],
} as unknown as AgentDoor;
const row = (r: Partial<ShownCallRow>): ShownCallRow => ({ is: "rules", rules: [], rest: "off", ...r });

it("offers people here in one form and accounts there in the other, two of one name told apart", () => {
  expect(whoChoices(door, false).map((c) => c.label)).toEqual(["George", "George's agents", "Mei", "Mei's agents", "My own agents", "All people", "All agents"]);
  expect(whoChoices(door, true).map((c) => c.label)).toEqual(["Kai (…1111)", "Kai (…2222)", "All people there"]);
});
it("offers the agents a rule can open: one on the computer to one's own agents alone, the server's to nobody", () => {
  expect(whichChoices(door, { kind: "people" }).map((c) => c.label)).toEqual(["Any", "My AIs with a key", "Claude Code", "Gemini"]);
  expect(whichChoices(door, { kind: "myAgents" }).map((c) => c.label)).toContain("Codex");
});
it("tools: names those that Qixi can't hold to it", () => {
  expect([toolAgents(door, "here").map((a) => a.name), notHeld(door), wordsOnly(door)]).toEqual([["Gemini"], ["Claude Code"], ["Codex", "Server's"]]);
  expect(toolAgents(door, "me").map((a) => a.name)).toEqual(["Gemini", "Codex", "Claude Code at home", "Server's"]);
});
it("Change designs is offered for somebody named and for one's own agents alone, and goes when a rule is for all", () => {
  const may = (who: Who) => mayChoices(who).some((m) => m.value === "design"), mei = { name: "Mei" };
  expect([may({ kind: "person", who: mei }), may({ kind: "personsAgents", who: mei }), may({ kind: "myAgents" }), may({ kind: "people" }), may({ kind: "agents" }), mayChoices().length]).toEqual([true, true, true, false, false, 3]);
  expect([mayFor({ kind: "people" }, "design"), mayFor({ kind: "myAgents" }, "design"), mayFor({ kind: "people" }, "off")]).toEqual(["yes", "design", "off"]);
  const rules = row({ rules: [{ who: { kind: "person", who: mei }, which: "any", may: "design" }] }), tools = (is: "yes" | "no") => ({ ...door, access: { tools: { here: { is, rules: [], rest: true } } } }) as unknown as AgentDoor;
  expect([waitsForTools(tools("no"), rules, "here"), waitsForTools(tools("yes"), rules, "here"), waitsForTools(tools("no"), row({ rest: "yes" }), "here")]).toEqual([true, false, false]);
});
it("Fine grained begins with the simple answer, and never again over rules that are there", () => {
  const mine = { who: { kind: "myAgents" }, which: "any", may: "ask" } as const;
  expect(fineCalls({ is: "yes", rules: [], rest: "off" })).toEqual({ is: "rules", rules: [], rest: "yes" });
  expect(fineCalls({ is: "yes", rules: [mine], rest: "off" })).toEqual({ is: "rules", rules: [mine], rest: "off" });
  expect(fineTools({ is: "yes", rules: [], rest: false })).toEqual({ is: "rules", rules: [], rest: true });
});
it("says that one's agents call each other where they may", () => {
  const calls = (r: Partial<ShownCallRow>) => matesCall(door, row(r));
  expect([calls({ is: "off" }), calls({ is: "ask" }), calls({}), calls({ rules: [{ who: { kind: "myAgents" }, which: "any", may: "ask" }] }), calls({ rules: [{ who: { kind: "people" }, which: "any", may: "yes" }] })]).toEqual([false, true, false, true, false]);
  // My own agents: No goes before everyone else, and before all agents.
  const no = { who: { kind: "myAgents" }, which: "any", may: "off" } as const;
  expect([calls({ rest: "yes", rules: [no] }), calls({ rules: [no, { who: { kind: "agents" }, which: "any", may: "yes" }] }), calls({ rules: [no, { who: { kind: "myAgents" }, which: { one: "connect:codex" }, may: "ask" }] })]).toEqual([false, false, true]);
});
it("rules that open something by one click are known before, and two people of one name are two", () => {
  const was = row({ is: "off", rest: "yes", rules: [] }), george = (key: string, may: "yes" | "off") => ({ who: { kind: "person", who: { name: "George", key } }, which: "any", may }) as const;
  expect([opens(was, fineCalls({ ...was, rules: [george("a", "off")] }), false), opens(row({ is: "off" }), fineCalls(row({ is: "off" })), false), opens(row({ is: "yes", rest: "yes" }), fineCalls(row({ is: "yes", rules: [george("a", "off")], rest: "yes" })), false)]).toEqual([true, false, false]);
  expect(opens(row({ rules: [george("a", "yes")] }), row({ rules: [george("b", "yes")] }), false)).toBe(true);
  expect(personKey({ name: "George", key: "a" })).not.toBe(personKey({ name: "George", key: "b" }));
  expect([anyYes(row({ is: "yes" })), anyYes(row({ rules: [george("a", "yes")] })), anyYes(row({ rules: [george("a", "off")] }))]).toEqual([true, true, false]);
});
it("a Yes that lets somebody use an AI with a key says at once whose cost it is, and not where a stricter rule keeps those out", () => {
  const who = { kind: "person", who: { name: "George", key: "a" } } as const, ALSO = "Also my AIs with a key: I pay", any = { who, which: "any", may: "yes" } as const, keys = { who: { kind: "people" }, which: "keys", may: "off" } as const;
  const says = (r: Partial<ShownCallRow>, i?: number) => paysFor(door, row(r), i);
  expect([says({ rules: [any] }, 0), says({ rules: [{ ...any, may: "ask" }] }, 0), says({ rules: [any, keys] }, 0)]).toEqual([ALSO, undefined, undefined]);
  expect([says({ rules: [{ ...any, which: "keys" }] }, 0), says({ rules: [{ ...any, which: { one: "own:gemini" } }] }, 0), says({ rules: [{ ...any, which: { one: "program:a" } }] }, 0)]).toEqual(["I pay", "I pay", undefined]);
  expect([says({}), says({ rest: "yes" }), says({ rules: [{ who: { kind: "myAgents" }, which: "any", may: "yes" }] }, 0)]).toEqual([undefined, ALSO, ALSO]);
  // Change designs costs as Talk does.
  expect([says({ rules: [{ ...any, may: "design" }] }, 0), says({ rules: [{ ...any, may: "design" }, keys] }, 0), says({ rules: [{ ...any, which: { one: "own:gemini" }, may: "design" }] }, 0)]).toEqual([ALSO, undefined, "I pay"]);
  // One that has none yet may add one.
  expect(paysFor({ allow: [], others: [] } as unknown as AgentDoor, row({ rules: [any] }), 0)).toBe(ALSO);
});
