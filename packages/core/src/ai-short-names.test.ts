import { expect, it } from "vitest";
import { modelName, namedAis } from "./ai-short-names.ts";

it("names a person's AIs the same whatever order they are given in, with one held on a device last", () => {
  const l = [{ id: "program" as const }, { id: "own:compat" as const, model: "claude-x" }, { id: "server:1" as const, name: "Sonnet 5.6" }, { id: "own:anthropic" as const, held: true }, { id: "connect:codex" as const }, { id: "none" as const }];
  const names = [["server:1", "Sonnet 5.6"], ["own:compat", "Claude"], ["connect:codex", "Codex"], ["program", "coding agent"], ["own:anthropic", "Claude 2"]];
  expect(namedAis(l).map((a) => [a.id, a.name])).toEqual(names);
  expect(namedAis([...l].reverse()).map((a) => [a.id, a.name])).toEqual(names);
  expect(["claude-opus-5-6", "google/gemini-3", "gpt-6", "qwen3:8b", "gpt-oss-20b"].map(modelName)).toEqual(["Claude", "Gemini", "ChatGPT", "qwen3", "gpt-oss-20b"]);
});
