/**
 * A made-up Google for tests and trials (Q0210): the made-up AI service of stub.ts behind the rules that Google's pages
 * give for its OpenAI-compatible address, and refusals in the form that people report. Nothing here asks the real one.
 *
 *   node packages/server/src/ai/gemini-stub.ts 6560      then QIXI_GEMINI_URL=http://127.0.0.1:6560/v1beta/openai, key stub-key
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { pathToFileURL } from "node:url";
import { type Stub, stubAi } from "./stub.ts";

type Refusal = { status: number; code: string; message: string; details?: unknown[] };
interface Call { id: string; function: { name: string; arguments: string }; extra_content?: { google?: { thought_signature?: string } } }
interface Msg { role: string; tool_calls?: Call[]; tool_call_id?: string }

export interface GeminiStub {
  url: string;
  /** Who answers behind it: its keys, its calls, how many tools at once. */
  ai: Stub;
  models: string[];
  /** The next answers, in order; the first that `for` fits is used once, or as often as `times` says. */
  refuse: (Refusal & { for?: (path: string, model: string) => boolean; times?: number })[];
  /** Answer with this instead, whole; a function is asked at each request. */
  say: unknown;
  /** The same, once a tool has answered. */
  sayAfter: unknown;
  /** Every request, with what was asked for. */
  asked: { path: string; key: string; model: string; body: string }[];
  close(): void;
}

export const REFUSALS = {
  wrong: { status: 400, code: "INVALID_ARGUMENT", message: "API key not valid. Please pass a valid API key.", details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "API_KEY_INVALID" }] },
  young: { status: 401, code: "UNAUTHENTICATED", message: "Request had invalid authentication credentials." },
  project: { status: 403, code: "PERMISSION_DENIED", message: "Your project has been denied access. Please contact support." },
  check: { status: 403, code: "PERMISSION_DENIED", message: "FREE_TIER_VERIFICATION_REQUIRED" },
  place: { status: 400, code: "FAILED_PRECONDITION", message: "User location is not supported for the API use." },
  gone: { status: 404, code: "NOT_FOUND", message: "models/x is not found for API version v1main" },
  minute: { status: 429, code: "RESOURCE_EXHAUSTED", message: "You exceeded your current quota. Please retry in 0.2s.", details: [{ violations: [{ quotaId: "GenerateRequestsPerMinutePerProjectPerModel-FreeTier" }] }, { retryDelay: "0.2s" }] },
  day: { status: 429, code: "RESOURCE_EXHAUSTED", message: "You exceeded your current quota.", details: [{ violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }] }] },
  none: { status: 429, code: "RESOURCE_EXHAUSTED", message: "Quota exceeded for metric: free_tier_requests, limit: 0" },
  busy: { status: 503, code: "UNAVAILABLE", message: "The model is overloaded." },
} satisfies Record<string, Refusal>;

/** Words of JSON Schema that no page of Google's shows for a tool: refused here, so a test sees one that slips through. */
const UNSHOWN = /"(\$schema|const|oneOf|additionalProperties|pattern|default|propertyNames|\$ref|maxLength)":/;

/** An object in a tool's arguments that names nothing in it: refused, as people report. */
const empty = (s: unknown): boolean => !!s && typeof s === "object" && ((s as { type?: unknown }).type === "object" && !Object.keys((s as { properties?: object }).properties ?? {}).length || Object.values(s).some(empty));

/** Why Google would refuse this conversation; undefined: it wouldn't. Only the current turn is checked (its page on thought signatures). */
function wrongIn(messages: Msg[], signed: ReadonlyMap<string, string>): string | undefined {
  for (const m of messages.slice(messages.findLastIndex((x) => x.role === "user") + 1)) {
    const c = m.tool_calls?.[0];
    if (c && c.extra_content?.google?.thought_signature !== signed.get(c.id)) return "Function call is missing a thought_signature in functionCall parts.";
  }
  for (const [i, m] of messages.entries()) {
    const ids = m.tool_calls?.map((c) => c.id) ?? [];
    if (ids.some((id, n) => messages[i + 1 + n]?.tool_call_id !== id)) return "Please ensure that the number of function response parts is equal to the number of function call parts of the function call turn.";
  }
  return undefined;
}

export async function stubGemini(port = 0): Promise<GeminiStub> {
  const ai = await stubAi(), signed = new Map<string, string>();
  const s: Omit<GeminiStub, "url"> = { ai, models: ["models/gemini-3.5-flash-lite", "models/gemini-4-carbon", "models/gemini-4-hydrogen", "models/gemini-4-live", "models/gemini-embedding-2", "models/gemini-helium"], refuse: [], say: undefined, sayAfter: undefined, asked: [], close: () => (ai.close(), http.close()) };
  const http = createServer((req, res) => void (async () => {
    let raw = "";
    for await (const b of req) raw += b;
    const send = (status: number, b: unknown) => (res.writeHead(status, { "content-type": "application/json" }), res.end(typeof b === "string" ? b : JSON.stringify(b)));
    const no = (r: Refusal) => send(r.status, [{ error: { code: r.status, message: r.message, status: r.code, ...(r.details ? { details: r.details } : {}) } }]);
    const path = (req.url ?? "").replace(/^\/v1beta\/openai/, ""), key = String(req.headers.authorization ?? "").replace(/^Bearer /, "");
    const body = (raw ? JSON.parse(raw) : {}) as { model?: string; messages?: Msg[]; tools?: unknown };
    const model = body.model ?? "";
    s.asked.push({ path, key, model, body: raw });
    if (!ai.keys.has(key) || !key) return no(REFUSALS.wrong);
    const at = s.refuse.findIndex((r) => !r.for || r.for(path, model));
    if (at >= 0) {
      const r = s.refuse[at]!;
      if ((r.times = (r.times ?? 1) - 1) <= 0) s.refuse.splice(at, 1);
      return no(r);
    }
    if (path === "/models") return send(200, { object: "list", data: s.models.map((id) => ({ id, object: "model", owned_by: "google" })) });
    if (!s.models.includes(`models/${model}`)) return no({ ...REFUSALS.gone, message: `models/${model} is not found for API version v1main` });
    const bad = UNSHOWN.exec(JSON.stringify(body.tools ?? ""));
    if (bad) return no({ status: 400, code: "INVALID_ARGUMENT", message: `Invalid JSON payload received. Unknown name ${bad[1]}` });
    if (empty(body.tools)) return no({ status: 400, code: "INVALID_ARGUMENT", message: "function_declarations[0].parameters.properties: should be non-empty for OBJECT type" });
    const why = wrongIn(body.messages ?? [], signed);
    if (why) return no({ status: 400, code: "INVALID_ARGUMENT", message: why });
    if (s.say !== undefined) return send(200, typeof s.say === "function" ? s.say() : s.say);
    if (s.sayAfter !== undefined && body.messages?.at(-1)?.role === "tool") return send(200, s.sayAfter);
    const r = await fetch(`${ai.compat}/chat/completions`, { method: "POST", headers: { authorization: `Bearer ${key}` }, body: raw });
    const answer = (await r.json()) as { choices?: { message: { tool_calls?: Call[] } }[] };
    // On the first of several calls only.
    const first = answer.choices?.[0]?.message.tool_calls?.[0];
    // As it was told: call_tool's arguments are words.
    for (const c of answer.choices?.[0]?.message.tool_calls ?? []) {
      if (c.function.name !== "call_tool") continue;
      const a = JSON.parse(c.function.arguments) as { arguments?: unknown };
      c.function.arguments = JSON.stringify({ ...a, arguments: JSON.stringify(a.arguments ?? {}) });
    }
    if (first) {
      signed.set(first.id, `signature-of-${first.id}`);
      first.extra_content = { google: { thought_signature: signed.get(first.id)! } };
    }
    send(r.status, answer);
  })().catch((e: Error) => {
    if (!res.headersSent) res.writeHead(500);
    res.end(e.message);
  }));
  await new Promise<void>((ok) => http.listen(port, "127.0.0.1", ok));
  return Object.assign(s, { url: `http://127.0.0.1:${(http.address() as AddressInfo).port}/v1beta/openai` });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const s = await stubGemini(Number(process.argv[2] ?? 6560));
  console.log(`Stub Gemini: QIXI_GEMINI_URL=${s.url}, key stub-key`);
}
