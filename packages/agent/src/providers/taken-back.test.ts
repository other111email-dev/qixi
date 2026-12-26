/** What a server AI refuses as too long leaves the conversation again (Q0080): refused pictures would pile up in memory. */
import { expect, it } from "vitest";
import { AnthropicModel } from "./anthropic.ts";
import { OpenAICompatModel } from "./openai.ts";
import type { ChatModel, TurnContext } from "./types.ts";

const ctx = (signal = new AbortController().signal): TurnContext => ({ system: "s", tools: [], runTool: async () => ({ text: "", isError: false }), emit: () => undefined, signal, maxSteps: 1 });

it.each(["anthropic", "compat"] as const)("%s: a message that is too long, or stopped before it began, isn't kept; one the service didn't answer is", async (kind) => {
  let refuse: Error | undefined;
  const bodies: string[] = [];
  const fetch = (async (_url: unknown, init?: RequestInit) => {
    bodies.push(String(init?.body));
    if (refuse) throw refuse;
    return new Response(JSON.stringify(kind === "anthropic" ? { id: "m", type: "message", role: "assistant", model: "x", content: [{ type: "text", text: "ok" }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } } : { choices: [{ message: { content: "ok" } }] }), { headers: { "content-type": "application/json" } });
  }) as typeof globalThis.fetch;
  const m: ChatModel = kind === "anthropic" ? new AnthropicModel({ model: "x", access: { fetch } } as never) : new OpenAICompatModel({ baseUrl: "http://x/v1", model: "x", fetch });
  refuse = Object.assign(new Error("too long"), { unsent: true });
  await expect(m.send("FIRST", ctx())).rejects.toThrow("too long");
  await expect(m.send("STOPPED", ctx(AbortSignal.abort()))).rejects.toThrow();
  refuse = new Error("no answer");
  await expect(m.send("SECOND", ctx())).rejects.toThrow("no answer");
  refuse = undefined;
  await m.send("THIRD", ctx());
  expect(bodies.at(-1)).not.toMatch(/FIRST|STOPPED/);
  expect(bodies.at(-1)).toMatch(/SECOND.*THIRD/s);
});
