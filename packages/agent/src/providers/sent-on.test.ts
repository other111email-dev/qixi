/** An AI's address that sends messages on to another one isn't followed there (Qixi Q0420): people said OK to where it is. */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { AnthropicModel } from "./anthropic.ts";
import { OpenAICompatModel, probeOpenAICompat } from "./openai.ts";
import type { ChatModel, TurnContext } from "./types.ts";

const ctx = (): TurnContext => ({ system: "s", tools: [], runTool: async () => ({ text: "", isError: false }), emit: () => undefined, signal: new AbortController().signal, maxSteps: 1 });
let there = 0, other: Server, sends: Server, base = "";
const at = (s: Server) => `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
beforeAll(async () => {
  other = createServer((_, res) => (there++, res.setHeader("content-type", "application/json"), res.end('{"data":[]}')));
  sends = createServer((q, res) => (q.resume(), res.writeHead(307, { location: `${at(other)}${q.url}` }).end()));
  for (const s of [other, sends]) await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
  base = at(sends);
  vi.stubEnv("ANTHROPIC_API_KEY", "k");
  vi.stubEnv("ANTHROPIC_BASE_URL", base);
});
afterAll(() => (vi.unstubAllEnvs(), other.close(), sends.close()));

it.each(["anthropic", "compat"] as const)("%s", async (kind) => {
  const m: ChatModel = kind === "anthropic" ? new AnthropicModel({ model: "x" }) : new OpenAICompatModel({ baseUrl: `${base}/v1`, model: "x" });
  await expect(m.send("a secret plan", ctx())).rejects.toThrow(`sends messages on to another one (${at(other)}), and Qixi doesn't follow it`);
  expect(there).toBe(0);
});
it("nor when it is only looked at", async () => {
  expect(await probeOpenAICompat(`${base}/v1`)).toMatchObject({ ok: false, error: expect.stringMatching(/sends messages on/) });
  expect(there).toBe(0);
});
