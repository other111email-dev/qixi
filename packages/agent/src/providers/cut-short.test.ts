/** What ended an answer before it was whole is said as that (Qixi Q0250), by either kind of service. */
import { expect, it } from "vitest";
import type { ChatEvent } from "@zhinu/core";
import { AnthropicModel } from "./anthropic.ts";
import { OpenAICompatModel } from "./openai.ts";
import type { TurnContext } from "./types.ts";

const claude = (stop_reason: string, content: unknown[]) => ({ id: "m", type: "message", role: "assistant", model: "x", content, stop_reason, usage: { input_tokens: 1, output_tokens: 1 } });
const compat = (finish_reason: string, message: object) => ({ choices: [{ message, finish_reason }] });
const words = [{ type: "text", text: "Some words" }];

it.each([
  ["length", claude("max_tokens", words), compat("length", { content: "Some words" }), /became longer/],
  ["length, not a word", claude("max_tokens", []), compat("length", { content: null }), /became longer/],
  ["declined", claude("refusal", []), compat("content_filter", { content: "Some words" }), /declined/],
  ["steps", claude("tool_use", [...words, { type: "tool_use", id: "t", name: "x", input: {} }]), compat("tool_calls", { content: "Some words", tool_calls: [{ id: "t", type: "function", function: { name: "x", arguments: "{}" } }] }), /after 2 steps/],
  ["whole", claude("end_turn", words), compat("stop", { content: "Some words" }), undefined],
])("%s", async (_what, a, b, why) => {
  for (const [body, make] of [[a, (fetch: typeof globalThis.fetch) => new AnthropicModel({ model: "x", access: { fetch } } as never)], [b, (fetch: typeof globalThis.fetch) => new OpenAICompatModel({ baseUrl: "http://x/v1", model: "x", fetch })]] as const) {
    const events: ChatEvent[] = [];
    const ctx: TurnContext = { system: "s", tools: [], runTool: async () => ({ text: "", isError: false }), emit: (e) => events.push(e), signal: new AbortController().signal, maxSteps: 2 };
    await make((async () => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } })) as typeof globalThis.fetch).send("Q", ctx);
    const short = events.filter((e) => e.type === "info" && e.short);
    expect(short).toHaveLength(why ? 1 : 0);
    if (why) expect((short[0] as { text: string }).text).toMatch(why);
  }
});

it("writes no more tokens than one answer may, all its steps together, and is given no step beyond", async () => {
  const call = { type: "tool_use", id: "t", name: "x", input: {} }, of = (out: number | undefined) => ({ ...claude("tool_use", [call]), usage: out === undefined ? undefined : { input_tokens: 1, output_tokens: out } });
  const their = (out: number | undefined) => ({ ...compat("tool_calls", { content: null, tool_calls: [{ id: "t", type: "function", function: { name: "x", arguments: "{}" } }] }), ...(out === undefined ? {} : { usage: { prompt_tokens: 1, completion_tokens: out } }) });
  for (const claudes of [true, false])
    for (const [out, asked] of [[400, [1000, 600, 200]], [1000, [1000]]] as const) {
      const caps: unknown[] = [], events: ChatEvent[] = [];
      const fetch = (async (_url: unknown, init: RequestInit) => {
        const b = JSON.parse(String(init.body)) as Record<string, unknown>;
        // As a service that knows the older name alone.
        if (b["max_completion_tokens"] !== undefined) return new Response('{"error":"unknown field max_completion_tokens"}', { status: 400 });
        caps.push(b["max_tokens"]);
        return new Response(JSON.stringify(claudes ? of(out) : their(out)), { headers: { "content-type": "application/json" } });
      }) as typeof globalThis.fetch;
      const model = claudes ? new AnthropicModel({ model: "x", access: { fetch } } as never) : new OpenAICompatModel({ baseUrl: "http://x/v1", model: "x", fetch });
      await model.send("Q", { system: "s", tools: [], runTool: async () => ({ text: "", isError: false }), emit: (e) => events.push(e), signal: new AbortController().signal, maxSteps: 50, tokens: 1000 });
      expect(caps).toEqual(asked);
      expect(events.filter((e) => e.type === "info" && e.short).map((e) => (e as { text: string }).text)).toEqual([expect.stringMatching(/at most 1,000 tokens/)]);
    }
  // A service that doesn't say how much it was: counted by length, so it ends too.
  let n = 0;
  await new OpenAICompatModel({ baseUrl: "http://x/v1", model: "x", fetch: (async () => (n++, new Response(JSON.stringify(their(undefined)), { headers: { "content-type": "application/json" } }))) as typeof globalThis.fetch })
    .send("Q", { system: "s", tools: [], runTool: async () => ({ text: "", isError: false }), emit: () => undefined, signal: new AbortController().signal, maxSteps: 500, tokens: 1000 });
  expect(n).toBeLessThan(60);
});
