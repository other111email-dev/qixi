/**
 * A made-up OpenAI for tests and trials of "Continue with ChatGPT" (Qixi Q0190): its sign-in, its keys and its Responses
 * API, as far as their pages describe them, on this computer. It knows one made-up account and refuses what the pages
 * say is refused. A Qixi uses it with QIXI_CHATGPT_AT=<its address>; nothing here is OpenAI's, and it isn't a check of the real one.
 *
 *   node packages/server/src/ai/chatgpt-stub.ts 6561
 *
 * What a question says decides the answer: "call <tool> <json>" calls that tool first, then answers with its result.
 */
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { pathToFileURL } from "node:url";

type Obj = Record<string, unknown>;
interface Input extends Obj {
  type?: string;
  role?: string;
  name?: string;
  content?: { type: string; text?: string }[];
  output?: string;
  arguments?: string;
}
/** Of the preview's limits: a request with one of these is refused. */
export const UNSUPPORTED = ["background", "conversation", "max_output_tokens", "max_tool_calls", "metadata", "moderation", "multi_agent", "prompt", "prompt_cache_retention", "safety_identifier", "temperature", "top_logprobs", "top_p", "truncation", "user", "previous_response_id"];
export const STUB_PLAN = "chatgpt.tokens.use.direct";

export interface ChatGptStub {
  url: string;
  http: Server;
  /** Everything asked, in order; forms as their fields. */
  calls: { path: string; bearer: string | undefined; body: Obj }[];
  /** Who signs in on the made-up page. */
  account: string;
  /** What the next ID tokens say instead (null: leave it out). */
  claims: Obj;
  /** ID tokens are signed with a key that isn't in the list. */
  strangeKey: boolean;
  /** The use of the plan is allowed. */
  plan: boolean;
  /** Seconds an access token lasts. */
  lasts: number;
  models: Obj[];
  /** The next answers: refused before they start, or an event that ends them after half a sentence. */
  refuse: { status: number; body: unknown } | undefined;
  breakOff: Obj | "cut" | undefined;
  /** The token endpoint answers this instead. */
  tokenFails: { status: number; body: unknown } | undefined;
  /** Before each answer of the token endpoint. */
  wait: () => Promise<void>;
  /** Every token it ever gave out. */
  tokens: string[];
  /** Access tokens it takes. */
  valid: Set<string>;
  /** What the page's "Allow" leads to, for a test that doesn't look at the page. `change` spoils it. */
  allow(authorizeUrl: string, change?: Record<string, string | null>): string;
  close(): void;
}

export async function chatGptStub(port = 0): Promise<ChatGptStub> {
  const key = generateKeyPairSync("rsa", { modulusLength: 2048 }), other = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const codes = new Map<string, { client: string; challenge: string; redirect: string; nonce: string; account: string }>();
  const refreshes = new Map<string, string>(); // token → client
  const clients = new Map<string, string>(); // client → account
  const random = (what: string) => `${what}-${randomBytes(12).toString("hex")}`;
  const b64 = (x: unknown) => Buffer.from(JSON.stringify(x)).toString("base64url");
  let n = 0;
  const give = () => {
    const access_token = random("made-up-access"), refresh_token = random("made-up-refresh");
    s.tokens.push(access_token, refresh_token);
    s.valid.add(access_token);
    return { access_token, refresh_token, token_type: "Bearer", expires_in: s.lasts, scope: `openid profile email offline_access resource.invoke${s.plan ? ` ${STUB_PLAN}` : ""}` };
  };

  const http = createServer((req, res) => void (async () => {
    let raw = "";
    for await (const b of req) raw += b;
    const u = new URL(req.url ?? "/", s.url), path = u.pathname, form = req.headers["content-type"]?.includes("urlencoded");
    const body = (raw ? (form ? Object.fromEntries(new URLSearchParams(raw)) : JSON.parse(raw)) : {}) as Obj;
    const bearer = req.headers.authorization?.replace(/^Bearer /, "");
    s.calls.push({ path, bearer, body });
    const send = (status: number, b: unknown) => {
      res.writeHead(status, { "content-type": "application/json", "x-request-id": "req_made_up" });
      res.end(JSON.stringify(b));
    };
    if (path === "/api/accounts/authorize") {
      res.writeHead(200, { "content-type": "text/html" });
      return res.end(`<!doctype html><html lang="en"><title>Made-up OpenAI</title><h1>A made-up sign-in, for tests</h1><p><a href="${s.allow(u.href).replaceAll("&", "&amp;")}">Allow</a></p></html>`);
    }
    if (path === "/.well-known/openid-configuration") return send(200, { issuer: s.url, jwks_uri: `${s.url}/keys`, revocation_endpoint: `${s.url}/revoke` });
    if (path === "/keys") return send(200, { keys: [{ ...key.publicKey.export({ format: "jwk" }), kid: "k1", use: "sig", alg: "RS256" }] });
    if (path === "/revoke") {
      refreshes.delete(String(body["token"]));
      return send(200, {});
    }
    if (path === "/api/accounts/oauth/token") {
      await s.wait();
      if (s.tokenFails) return send(s.tokenFails.status, s.tokenFails.body);
      if (!form || body["resource"] !== `${s.url}/v1`) return send(400, { error: "invalid_request" });
      if (body["grant_type"] === "refresh_token") {
        const t = String(body["refresh_token"]);
        if (refreshes.get(t) !== body["client_id"]) return send(400, { error: { code: "refresh_token_reused", message: `no good any more: ${t}` } });
        refreshes.delete(t);
        const g = give();
        refreshes.set(g.refresh_token, String(body["client_id"]));
        return send(200, g);
      }
      const c = codes.get(String(body["code"]));
      codes.delete(String(body["code"]));
      if (!c || c.client !== body["client_id"] || c.redirect !== body["redirect_uri"] || createHash("sha256").update(String(body["code_verifier"])).digest("base64url") !== c.challenge) return send(400, { error: "invalid_grant" });
      const now = Math.floor(Date.now() / 1000);
      const claims = Object.fromEntries(Object.entries({ iss: s.url, aud: c.client, sub: c.account, exp: now + 3600, iat: now, nonce: c.nonce, email: "someone@example.com", ...s.claims }).filter(([, v]) => v !== null));
      const signed = `${b64({ alg: "RS256", kid: "k1" })}.${b64(claims)}`, g = give();
      refreshes.set(g.refresh_token, c.client);
      const id_token = `${signed}.${sign("RSA-SHA256", Buffer.from(signed), (s.strangeKey ? other : key).privateKey).toString("base64url")}`;
      s.tokens.push(id_token);
      return send(200, { ...g, id_token });
    }
    if (!s.valid.has(bearer ?? "")) return send(401, { error: { code: "invalid_token", message: `not a token: ${bearer}` } });
    if (path === "/v1/models") return send(200, { models: s.models });
    if (path !== "/v1/responses") return send(404, {});
    if (s.refuse) return send(s.refuse.status, s.refuse.body);
    const odd = UNSUPPORTED.find((f) => f in body), tools = (body["tools"] ?? []) as { type: string; name: string; tools?: { name: string }[] }[];
    const param = odd ?? (body["store"] !== false ? "store" : body["stream"] !== true ? "stream" : !Array.isArray(body["input"]) ? "input" : tools.some((t) => t.type !== "namespace") ? "tools" : undefined);
    if (param) return send(400, { error: { code: "subscription_sharing_unsupported_capability", param, message: "not here" } });
    const input = body["input"] as Input[], last = input.at(-1)!, result = last.type === "function_call_output";
    if (input.some((i, k) => i.type === "function_call_output" && !input.slice(0, k).some((c) => c.type === "function_call" && c["call_id"] === i["call_id"]))) return send(400, { error: { code: "invalid_request_error", param: "input", message: "an output without its call" } });

    const id = ++n, words = (i: Input | undefined) => (i?.content ?? []).map((c) => c.text ?? "").join("\n");
    const found = result && input.findLast((i) => i.type === "function_call")?.name === "find_tools";
    const question = found ? input.findLast((i) => i.role === "user") : last;
    const asked = question?.role === "user" ? /(?:^|\n)call (\S+)(?: (\{.*\}))?\s*$/.exec(words(question)) : null;
    const given = tools.flatMap((t) => t.tools?.map((f) => f.name) ?? []);
    const args = asked && JSON.parse(asked[2] ?? "{}");
    const call = !asked ? undefined : given.includes(asked[1]!) ? { name: asked[1], args } : found ? { name: "call_tool", args: { name: asked[1], arguments: args } } : { name: "find_tools", args: { names: [asked[1]] } };
    const text = result ? `The tool said: ${last.output!.slice(0, 2000)}` : `${body["model"]} heard: ${words(last).slice(-200)}`;
    const item: Obj = call
      ? { id: `fc_${id}`, type: "function_call", status: "completed", call_id: `call_${id}`, namespace: tools[0]!.name, name: call.name, arguments: JSON.stringify(call.args) }
      : { id: `msg_${id}`, type: "message", status: "completed", role: "assistant", content: [{ type: "output_text", text, annotations: [] }] };
    const thought: Obj = { id: `rs_${id}`, type: "reasoning", summary: [], encrypted_content: `sealed-${id}` };

    res.writeHead(200, { "content-type": "text/event-stream", "x-request-id": "req_made_up" });
    const event = (e: Obj) => res.write(`event: ${e["type"]}\ndata: ${JSON.stringify(e)}\n\n`);
    event({ type: "response.created", response: { id: `resp_${id}`, status: "in_progress" } });
    if (s.breakOff) {
      event({ type: "response.output_text.delta", delta: "Half an ans" });
      if (s.breakOff !== "cut") event(s.breakOff);
      return res.end();
    }
    event({ type: "response.output_item.done", output_index: 0, item: thought });
    if (!call) for (const w of text.match(/.{1,40}/gs) ?? []) event({ type: "response.output_text.delta", delta: w });
    event({ type: "response.output_item.done", output_index: 1, item });
    event({ type: "response.completed", response: { id: `resp_${id}`, status: "completed", output: [thought, item], usage: { input_tokens: 1000, output_tokens: 100 } } });
    res.end();
  })().catch((e: Error) => {
    if (!res.headersSent) res.writeHead(500);
    res.end(e.message);
  }));

  const s: ChatGptStub = {
    url: "", http, calls: [], account: "made-up-account", claims: {}, strangeKey: false, plan: true, lasts: 3600, refuse: undefined, breakOff: undefined, tokenFails: undefined, tokens: [], valid: new Set(), wait: async () => undefined,
    models: [{ slug: "made-up-large", display_name: "Made-up Large", visibility: "list" }, { slug: "made-up-small", display_name: "Made-up Small", visibility: "list" }, { slug: "made-up-hidden", display_name: "Hidden", visibility: "hide" }],
    allow(authorizeUrl, change = {}) {
      const q = new URL(authorizeUrl).searchParams, first = q.get("client_id") === "dynamic_agent_client", want = (k: string) => {
        const v = q.get(k);
        if (!v) throw new Error(`the sign-in address has no ${k}`);
        return v;
      };
      if (!first && !clients.has(want("client_id"))) throw new Error("an unknown client id");
      if (want("response_type") !== "code" || want("code_challenge_method") !== "S256" || want("resource") !== `${s.url}/v1` || !want("ext_agent_host_id").startsWith("urn:uuid:") || !want("scope").split(" ").includes(STUB_PLAN)) throw new Error("a sign-in address that isn't as the pages say");
      const client = first ? random("made-up-client") : want("client_id"), code = random("made-up-code");
      clients.set(client, s.account);
      codes.set(code, { client, challenge: want("code_challenge"), redirect: want("redirect_uri"), nonce: want("nonce"), account: s.account });
      const back = new URL(want("redirect_uri"));
      for (const [k, v] of Object.entries({ code, state: want("state"), ...(first ? { client_id: client } : {}), ...change })) if (v !== null) back.searchParams.set(k, v);
      return back.href;
    },
    close: () => {
      http.close();
      http.closeAllConnections();
    },
  };
  await new Promise<void>((ok) => http.listen(port, "127.0.0.1", ok));
  s.url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  return s;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const s = await chatGptStub(Number(process.argv[2] ?? 6561));
  console.log(`Made-up OpenAI: QIXI_CHATGPT_AT=${s.url}`);
}
