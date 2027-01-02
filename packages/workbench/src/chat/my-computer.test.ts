/** Who an answer is from, by name: the AI on the person's own computer with its model, and over each answer whoever wrote it. */
import type { AiMine } from "@zhinu/core";
import { expect, it } from "vitest";
import { fromOf, savedItems } from "./Chat.tsx";
import { createChatStore } from "./chat-store.ts";
import { modelWords, writerWords } from "./model-words.ts";
import { myComputerName } from "./MyComputer.tsx";

const LUNA = "Codex, model “gpt-6-luna” as the program on their computer says";
const mine = (model?: string) => ({ choice: "connect", ready: true, connect: { has: true, connected: true, ais: [{ ai: "codex", state: "ready", ...(model ? { model } : {}) }] } }) as unknown as AiMine;
it("a model's id becomes its name, and one that isn't known stays", () => {
  expect([myComputerName(mine()), myComputerName(mine("gpt-6-luna"))]).toEqual(["Codex on my computer", "Codex (GPT-6 Luna) on my computer"]);
  expect(["gpt-6.3-astra", "gpt-5.5", "claude-opus-5-6", "claude-haiku-5-5-20261001", "gemini-3.5-flash", "qwen3-coder:30b"].map(modelWords)).toEqual(["GPT-6.3 Astra", "GPT-5.5", "Claude Opus 5.6", "Claude Haiku 5.5", "Gemini 3.5 Flash", "qwen3-coder:30b"]);
  expect([LUNA, "Codex, model not reported", "claude-sonnet-5-6", "unknown"].map(writerWords)).toEqual(["GPT-6 Luna (Codex)", "Codex", "Claude Sonnet 5.6", "AI"]);
});
it("the name stands once over each answer, live and from the saved chat; Qixi's own words have none", () => {
  const s = createChatStore();
  s.set([{ kind: "text", text: "Hello from Qixi" }, { kind: "user", text: "a" }], true);
  s.onEvent({ type: "text", text: "one" });
  s.onEvent({ type: "by", model: LUNA });
  // A command answered in between is Qixi's own word.
  s.set([...s.items, { kind: "user", text: "/help" }, { kind: "text", text: "Commands" }]);
  s.onEvent({ type: "text", text: "two" });
  s.onEvent({ type: "by", model: LUNA });
  s.onEvent({ type: "done" });
  s.set([...s.items, { kind: "user", text: "b" }], true);
  s.onEvent({ type: "text", text: "three" });
  s.onEvent({ type: "by", model: "claude-sonnet-5-6" });
  expect(s.items.map((_, i) => fromOf(s.items, i))).toEqual([undefined, undefined, "GPT-6 Luna (Codex)", undefined, undefined, "GPT-6 Luna (Codex)", undefined, "Claude Sonnet 5.6"]);
  const saved = savedItems([{ question: "a", answer: "one", model: LUNA, tools: [], at: "", by: "Ben" }] as never);
  expect(fromOf(saved, 1)).toBe("GPT-6 Luna (Codex)");
});
