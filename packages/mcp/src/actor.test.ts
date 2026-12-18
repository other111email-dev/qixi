/** The bridge's agent identity (D0016; batch 17 item 17): never "unknown". */
import { expect, it } from "vitest";
import { bridgeActor, ModelState, modelNotReportedNote, personAtThisComputer, UNNAMED_PERSON } from "./actor.ts";

it("records the model given, else the MCP client's name and version with the model marked not reported", () => {
  expect(bridgeActor({ model: "claude-opus-5-5", provider: "anthropic (cloud)", client: { name: "claude-code", version: "2.1.330" }, onBehalfOf: "Ben", session: "ab12" }))
    .toEqual({ kind: "agent", id: "claude-code-ab12", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" });
  // .mcp.json passes ZHINU_AGENT_MODEL through, empty when it isn't set: that's no model.
  const a = bridgeActor({ model: "", client: { name: "claude-code", version: "2.1.330" }, onBehalfOf: "Ben", session: "ab12" });
  expect(a).toMatchObject({ kind: "agent", model: "claude-code 2.1.330, model not reported", provider: "claude-code 2.1.330 (model not reported)" });
  expect(JSON.stringify(a)).not.toMatch(/unknown/);
  expect(bridgeActor({ session: "x" })).toMatchObject({ model: "mcp-client, model not reported" });
});

// Batch 37 s2: no model id → the first answer carries one note; never refused, never repeated.
it("notes once when no model id was given", () => {
  const client = () => ({ name: "claude-code", version: "2.1.325" });
  const none = modelNotReportedNote(undefined, client);
  const first = none.take();
  expect(first).toContain('"claude-code 2.1.325, model not reported"');
  expect(first).toContain("ZHINU_AGENT_MODEL");
  expect(none.take()).toBeUndefined();
  expect(modelNotReportedNote("  ", () => undefined).take()).toContain('"mcp-client, model not reported"');
  expect(modelNotReportedNote("unknown", client).take()).toBeDefined();
  expect(modelNotReportedNote("claude-opus-5-5", client).take()).toBeUndefined();
});

// Batch 38 b5 (Q0046): where the model id came from is said in `provider`; given wins, then the client's log, then the agent's word.
it("says where the model id came from, and keeps the order given > client log > agent", () => {
  const client = { name: "claude-code", version: "2.1.335" };
  expect(bridgeActor({ model: "claude-haiku-5-5", modelFrom: "client-log", client, session: "s" }))
    .toMatchObject({ model: "claude-haiku-5-5", provider: "claude-code 2.1.335 (model from the client's session log)" });
  expect(bridgeActor({ model: "qwen3-coder:30b", modelFrom: "agent", provider: "ollama (local)", client, session: "s" }))
    .toMatchObject({ model: "qwen3-coder:30b", provider: "ollama (local) (model said by the agent)" });

  const s = new ModelState(undefined);
  expect(s.current()).toBeUndefined();
  expect(s.saidByAgent("claude-opus-5-5")).toBe(true);
  expect(s.current()).toEqual({ model: "claude-opus-5-5", from: "agent" });
  expect(s.fromClientLog(undefined)).toBe(false);
  expect(s.fromClientLog("claude-haiku-5-5")).toBe(true);
  expect(s.current()).toEqual({ model: "claude-haiku-5-5", from: "client-log" });
  expect(s.saidByAgent("claude-opus-5-5")).toBe(false); // the log beats the agent's word
  expect(s.fromClientLog("claude-opus-5-5")).toBe(true); // a /model switch is followed
  // fixABV: a call whose line isn't found (e.g. another agent's) is not recorded under the last call's model.
  expect(s.fromClientLog(undefined)).toBe(true);
  expect(s.current()).toEqual({ model: "claude-opus-5-5", from: "agent" }); // back to the agent's own word
  const n = new ModelState(undefined);
  n.fromClientLog("claude-haiku-5-5");
  n.fromClientLog(undefined);
  expect(n.current()).toBeUndefined();
  const g = new ModelState("test-model");
  expect(g.fromClientLog("claude-haiku-5-5")).toBe(false);
  expect(g.saidByAgent("x-model")).toBe(false);
  expect(g.current()).toEqual({ model: "test-model", from: "given" });
  expect(new ModelState("  ").current()).toBeUndefined();
});

// Batch 40 q3: a computer with no git user name (most testers) — the agent acts for the person the pages name, "Guest".
it("acts for the person given, else git's user name, else the pages' Guest", () => {
  expect(personAtThisComputer("Ada", () => "Ben")).toBe("Ada");
  expect(personAtThisComputer(undefined, () => "Ben")).toBe("Ben");
  expect(personAtThisComputer("  ", () => " Ben ")).toBe("Ben");
  expect(personAtThisComputer(undefined, () => undefined)).toBe(UNNAMED_PERSON);
  expect(personAtThisComputer("", () => "")).toBe("Guest");
});
