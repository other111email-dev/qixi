/** What an AI on the person's own computer is called: with its model, once its program has said it; in a few letters on a phone. */
import type { AiMine } from "@zhinu/core";
import { expect, it } from "vitest";
import { modelWords, myComputerBrief, myComputerName } from "./MyComputer.tsx";

const mine = (model?: string, connected = true) => ({ choice: "connect", ready: true, connect: { has: true, connected, ais: [{ ai: "codex", state: "ready", ...(model ? { model } : {}) }] } }) as unknown as AiMine;
it("says the model once it is known, and is short beside a phone's box", () => {
  expect([myComputerName(mine()), myComputerBrief(mine())]).toEqual(["Codex on my computer", "Codex"]);
  expect([myComputerName(mine("gpt-6-luna")), myComputerBrief(mine("gpt-6-luna"))]).toEqual(["Codex (GPT-6 Luna) on my computer", "Luna"]);
  expect([myComputerBrief(mine("gpt-5.5")), myComputerBrief(mine("something-long-of-its-own")), myComputerBrief(mine("gpt-6-luna", false))]).toEqual(["GPT-5.5", "Codex", "My computer"]);
  expect([modelWords("gpt-6.3-astra"), modelWords("other-1")]).toEqual(["GPT-6.3 Astra", "other-1"]);
});
