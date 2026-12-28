/** The bridge's agent identity (D0016; batch 17 item 17): never "unknown". */
import { modelDisplayName, saidModelId } from "@zhinu/core";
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

// Batch 55 item 8: a program that is shown only a name for its model ("Gemini Helium (High)", Antigravity).
it("keeps a display name as said, marked as a name wherever the model is written, and never over an id", () => {
  for (const [said, name] of [["Gemini Helium (High)", "Gemini Helium (High)"], ["  Claude  Opus 5.6 ", "Claude Opus 5.6"], ["Modèle Été", "Modèle Été"], ["Gemini", "Gemini"],
    ["Gemini 3 Pro/Flash", "Gemini 3 Pro/Flash"], ["GPT-5.1: Thinking", "GPT-5.1: Thinking"], ["Gemini 2.5 Pro (High, preview)", "Gemini 2.5 Pro (High, preview)"], ["जेमिनी प्रो", "जेमिनी प्रो"]] as const) {
    expect(saidModelId(said)).toBeUndefined();
    expect(modelDisplayName(said)).toBe(name);
  }
  for (const id of ["claude-opus-5-5", "qwen3-coder:30b", "gpt-5.1"]) expect(saidModelId(id)).toBe(id);
  for (const bad of ["", "x".repeat(61), "a, b", "x\ny", "<b>x</b>", "me@example.com", "see https://x.example", "arn:aws:bedrock:us-east-1:123456789012:x", "unknown", "x model not reported", "Opus as it calls itself", "Opus (x, as it calls itself)", "Opus, checked by Ben", "Opus (a), b", "Opus [as it cálls itself]", "Opus: as-it-calls-itself", "n/a", "N/A", "arn:aws x", "Gem\u034fini", "Gem\ufe0fini", "Gem\u3164ini", "Ge\u0301\u0302\u0303\u0304\u0305m", "Gem\u202eini", 7, undefined]) {
    expect(saidModelId(bad), String(bad)).toBeUndefined();
    expect(modelDisplayName(bad), String(bad)).toBeUndefined();
  }
  const a = bridgeActor({ model: "Gemini Helium (High)", modelFrom: "agent-name", client: { name: "antigravity-client", version: "v1.0.0" }, session: "s" });
  expect(a).toMatchObject({ model: "Gemini Helium (High), as it calls itself", provider: "antigravity-client v1.0.0 (model's name said by the agent, no id)" });
  expect(saidModelId((a as { model: string }).model)).toBeUndefined();
  const s = new ModelState(undefined);
  expect(s.saidByAgent("Gemini Helium (High)", "agent-name")).toBe(true);
  expect(s.saidByAgent("gemini-9-helium")).toBe(true); // an id said later is better
  expect(s.saidByAgent("Gemini Helium (High)", "agent-name")).toBe(false);
  expect(s.current()).toEqual({ model: "gemini-9-helium", from: "agent" });
});

it("over HTTP the note says only what can be done there", () => {
  const n = modelNotReportedNote(undefined, () => ({ name: "antigravity-client", version: "v1.0.0" }), true).take()!;
  expect(n).toContain("say_model");
  expect(n).not.toMatch(/ZHINU_AGENT_MODEL|--model|\.mcp\.json/);
});

// Batch 40 q3: a computer with no git user name (most testers) — the agent acts for the person the pages name, "Guest".
it("acts for the person given, else git's user name, else the pages' Guest", () => {
  expect(personAtThisComputer("Ada", () => "Ben")).toBe("Ada");
  expect(personAtThisComputer(undefined, () => "Ben")).toBe("Ben");
  expect(personAtThisComputer("  ", () => " Ben ")).toBe("Ben");
  expect(personAtThisComputer(undefined, () => undefined)).toBe(UNNAMED_PERSON);
  expect(personAtThisComputer("", () => "")).toBe("Guest");
});
