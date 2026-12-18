/**
 * Images reach the models that can see them (D0074): Anthropic gets image
 * content blocks before the text. Against a stand-in for the Messages API;
 * no network, no key.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AnthropicModel } from "./anthropic.ts";
import type { TurnContext } from "./types.ts";

let server: Server;
const bodies: { messages: { role: string; content: unknown }[] }[] = [];
/** Replies queued before the default text answer (a tool_use first, for the tool-picture test). */
const replies: unknown[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      bodies.push(JSON.parse(body));
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(replies.shift() ?? { id: "m1", type: "message", role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: "I see R1 circled." }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.ANTHROPIC_API_KEY = "test-key-not-real";
});
afterAll(() => {
  server.close();
  delete process.env.ANTHROPIC_BASE_URL;
  delete process.env.ANTHROPIC_API_KEY;
});

const ctx = (events: unknown[]): TurnContext => ({ system: "s", tools: [], runTool: async () => ({ text: "", isError: false }), emit: (e) => events.push(e), signal: new AbortController().signal, maxSteps: 2 });

describe("Anthropic provider with images", () => {
  it("sends image blocks first, then the text", async () => {
    const events: unknown[] = [];
    const m = new AnthropicModel({ model: "claude-opus-5-5", fallbacks: false });
    await m.send("What did I circle?\n\nOn the top sheet: circled R1.", ctx(events), [{ mediaType: "image/png", data: "iVBORw0KGgo=" }]);
    expect(bodies[0]!.messages[0]).toEqual({
      role: "user",
      content: [
        { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgo=" } },
        { type: "text", text: "What did I circle?\n\nOn the top sheet: circled R1." },
      ],
    });
    expect(events).toContainEqual({ type: "text", text: "I see R1 circled." });
    // Without images the content stays a plain string.
    await m.send("thanks", ctx(events));
    expect(bodies[1]!.messages.at(-1)).toEqual({ role: "user", content: "thanks" });
  });
});

describe("Anthropic provider with a tool's picture (D0308)", () => {
  it("puts the tool's image blocks in its tool_result, before the words; the event carries words only", async () => {
    bodies.length = 0;
    replies.push({ id: "m2", type: "message", role: "assistant", model: "claude-opus-5-5", content: [{ type: "tool_use", id: "tu1", name: "show_footprint", input: { ref: "J1" } }], stop_reason: "tool_use", usage: { input_tokens: 1, output_tokens: 1 } });
    const events: unknown[] = [];
    const m = new AnthropicModel({ model: "claude-opus-5-5", fallbacks: false });
    await m.send("show me J1's footprint", { ...ctx(events), runTool: async () => ({ text: "Picture of J1", isError: false, images: [{ mediaType: "image/png", data: "iVBORw0KGgo=" }] }) });
    expect(bodies[1]!.messages.at(-1)).toEqual({
      role: "user",
      content: [{ type: "tool_result", tool_use_id: "tu1", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgo=" } }, { type: "text", text: "Picture of J1" }] }],
    });
    expect(events).toContainEqual({ type: "tool_result", id: "tu1", text: "Picture of J1", isError: false });
  });
});
