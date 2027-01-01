/**
 * A made-up AI service for tests and trials (batch 49): it speaks Anthropic's Messages API and the OpenAI-compatible
 * chat API, knows a few keys, says what an answer took, and can be told to fail. No real key and no paid service.
 *
 *   node packages/server/src/ai/stub.ts 6559      a stub to try the pages with: key stub-key
 *
 * What a question says decides the answer: "call <tool> <json>" calls that tool first, then answers with its result.
 * As a real model has to (Q0091), it loads a tool it wasn't given with find_tools before it calls it.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { pathToFileURL } from "node:url";

export interface StubCall {
  path: string;
  key: string | undefined;
  headers: Record<string, string | string[] | undefined>;
  body: Record<string, unknown>;
}

export interface Stub {
  url: string;
  /** For ANTHROPIC_BASE_URL. */
  anthropic: string;
  /** For an OpenAI-compatible address. */
  compat: string;
  calls: StubCall[];
  /** Keys it accepts; "" is no key. */
  keys: Set<string>;
  /** Answer the next calls with this instead (kept until it is cleared). */
  fail: { status: number; body: unknown; headers?: Record<string, string> } | undefined;
  /** Tokens each answer says it took; undefined: it doesn't say. */
  tokens: { in: number; out: number; cached?: number } | undefined;
  /** Tools asked for at once by an answer that asks for one (default 1). */
  times: number;
  /** What it answers, by the question; undefined: that it heard it. */
  say: ((question: string, body: Record<string, unknown>) => string) | undefined;
  /** Tools it calls one after the other before it answers, whatever the question says; arguments may be made from what came back so far. */
  acts: readonly [string, object | ((results: string[]) => object)][] | undefined;
  /** Before each answer. */
  wait: () => Promise<void>;
  /** Before each list of models, which it answers with this status when it says one. */
  list: (path: string, key: string | undefined) => Promise<number | void>;
  close(): void;
  http: Server;
}

export const STUB_KEY = "stub-key";
const MODELS = [
  { id: "claude-opus-5-6", display_name: "Claude Opus 5.6" },
  { id: "claude-sonnet-5-6", display_name: "Claude Sonnet 5.6" },
  { id: "claude-haiku-5-5", display_name: "Claude Haiku 5.5" },
];

type Block = { type: string; text?: string; content?: unknown; name?: string };
type Message = { role: string; content: unknown; tool_calls?: { function: { name: string } }[] };
/** The tool an answer before asked for. */
const askedFor = (m: Message | undefined) => m?.tool_calls?.[0]?.function.name ?? (Array.isArray(m?.content) ? (m.content as Block[]).find((b) => b.type === "tool_use")?.name : undefined);
const words = (c: unknown): string => (typeof c === "string" ? c : Array.isArray(c) ? (c as Block[]).map((b) => b.text ?? (b.type === "tool_result" ? words(b.content) : "")).join("\n") : "");

export async function stubAi(port = 0): Promise<Stub> {
  const s: Omit<Stub, "url" | "anthropic" | "compat"> = { calls: [], keys: new Set([STUB_KEY]), fail: undefined, tokens: { in: 1000, out: 100 }, times: 1, say: undefined, acts: undefined, wait: async () => undefined, list: async () => undefined, close: () => http.close(), http: undefined as never };
  const http = createServer((req, res) => void (async () => {
    let raw = "";
    for await (const b of req) raw += b;
    const body = (raw ? JSON.parse(raw) : {}) as Record<string, unknown>;
    const path = new URL(req.url ?? "/", "http://x").pathname;
    const claude = !path.startsWith("/compat/");
    const key = claude ? (req.headers["x-api-key"] as string | undefined) : req.headers.authorization?.replace(/^Bearer /, "");
    const send = (status: number, b: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { "content-type": "application/json", ...headers });
      res.end(JSON.stringify(b));
    };
    s.calls.push({ path, key, headers: req.headers, body });
    if (!s.keys.has(key ?? "")) return send(401, { type: "error", error: { type: "authentication_error", message: `invalid x-api-key ${key}` } });
    const odd = path.endsWith("/models") ? await s.list(path, key) : undefined;
    if (odd) return send(odd, {});
    if (path.endsWith("/models")) return send(200, { data: claude ? MODELS.map((m) => ({ ...m, type: "model", capabilities: { effort: { supported: m.id !== "claude-haiku-5-5" } } })) : [{ id: "big-model" }, { id: "small-model" }] });
    await s.wait();
    if (s.fail) return send(s.fail.status, s.fail.body, s.fail.headers);
    const messages = body["messages"] as Message[];
    const last = messages.at(-1)!, asked = words(last.content);
    const isResult = (m: Message) => m.role === "tool" || (Array.isArray(m.content) && (m.content as Block[])[0]?.type === "tool_result");
    const found = isResult(last) && askedFor(messages.findLast((m) => m.role === "assistant")) === "find_tools";
    // The question itself, also after its tool was loaded.
    const question = found ? messages.findLast((m) => m.role === "user" && !isResult(m)) : last;
    let call: string[] | null = question?.role === "user" ? /(?:^|\n)call (\S+)(?: (\{.*\}))?\s*$/.exec(words(question.content)) : null;
    if (s.acts) {
      const asked_ = messages.flatMap((m) => (m.role !== "assistant" ? [] : m.tool_calls?.map((c) => c.function.name) ?? (Array.isArray(m.content) ? (m.content as Block[]).filter((b) => b.type === "tool_use").map((b) => b.name) : []))).filter((x) => x !== "find_tools");
      const next = s.acts[asked_.length], results = messages.flatMap((m, i) => (isResult(m) && askedFor(messages[i - 1]) !== "find_tools" ? [words(m.content)] : []));
      call = next ? ["", next[0], JSON.stringify(typeof next[1] === "function" ? (next[1] as (r: string[]) => object)(results) : next[1])] : null;
    }
    const given = ((body["tools"] ?? []) as { name?: string; function?: { name: string } }[]).map((t) => t.name ?? t.function?.name);
    const load = !!call && !found && !given.includes(call[1]) && given.includes("find_tools"), times = load ? 1 : s.times;
    if (call && load) call = ["", "find_tools", JSON.stringify({ names: [call[1]] })];
    else if (call && !claude && !given.includes(call[1]) && given.includes("call_tool")) call = ["", "call_tool", JSON.stringify({ name: call[1], arguments: JSON.parse(call[2] ?? "{}") })];
    const result = isResult(last);
    const text = result && !(s.acts && s.say) ? `The tool said: ${asked.slice(0, 2000)}` : s.say?.(asked, body) ?? `${body["model"]} heard: ${asked.slice(-200)}`;
    const t = s.tokens;
    if (claude)
      return send(200, {
        id: "msg_stub", type: "message", role: "assistant", model: body["model"], stop_sequence: null,
        content: call ? Array.from({ length: times }, (_, i) => ({ type: "tool_use", id: `toolu_${s.calls.length}_${i}`, name: call![1], input: JSON.parse(call![2] ?? "{}") })) : [{ type: "text", text }], stop_reason: call ? "tool_use" : "end_turn",
        ...(t ? { usage: { input_tokens: t.in, output_tokens: t.out, cache_read_input_tokens: t.cached ?? 0, cache_creation_input_tokens: 0 } } : {}),
      });
    return send(200, {
      choices: [{ message: call ? { role: "assistant", content: null, tool_calls: Array.from({ length: times }, (_, i) => ({ id: `call_${s.calls.length}_${i}`, type: "function", function: { name: call![1], arguments: call![2] ?? "{}" } })) } : { role: "assistant", content: text }, finish_reason: call ? "tool_calls" : "stop" }],
      ...(t ? { usage: { prompt_tokens: t.in + (t.cached ?? 0), completion_tokens: t.out, prompt_tokens_details: { cached_tokens: t.cached ?? 0 } } } : {}),
    });
  })().catch((e: Error) => {
    if (!res.headersSent) res.writeHead(500);
    res.end(e.message);
  }));
  s.http = http;
  await new Promise<void>((ok) => http.listen(port, "127.0.0.1", ok));
  const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  return Object.assign(s, { url, anthropic: url, compat: `${url}/compat/v1` });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const s = await stubAi(Number(process.argv[2] ?? 6559));
  s.keys.add("");
  console.log(`Stub AI: ANTHROPIC_BASE_URL=${s.anthropic}, OpenAI-compatible ${s.compat}, key ${STUB_KEY}`);
}
