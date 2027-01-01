/**
 * The calls to a model that people reach through this server (Q0080): the server puts the key in, asks before
 * each call whether this person may still make it, waits for the answer even when the person stopped reading, and counts
 * what it took. The chat's providers get a `fetch` that does all that (agent.ts, ModelAccess) and nothing else.
 */
import type { AiOffered, AiWhere } from "@zhinu/core";
import { scrub } from "../parts/keys.ts";
import { ANSWER_MAX } from "./address.ts";
import { geminiProblem } from "./gemini.ts";
import { NONE, type Tokens } from "./use.ts";

/**
 * A service saying that the conversation doesn't fit. Not any "too long": OpenAI's says "string too long" of one field
 * of a request, such as a tool's description, and a new chat wouldn't help that.
 */
export const TOO_LONG = /\b(prompt|input|conversation|chat|request|messages?)\b[\w ]{0,20}\btoo long\b|too many tokens|context (length|window|size)|maximum context/i;
/** A long answer of a slow model at home; after this the call is given up, and counted by its question. */
const CALL_MS = 10 * 60_000;
const LIST_MS = 15_000;
/** Calls of one person that may wait behind the one that runs (windows of theirs answering at once). A choice. */
const MAX_WAITING = 8;
export const NOT_NOW = "This AI doesn't answer right now";
export const NO_ANSWER = "Google didn't answer. Try again in a minute";
/** The longest that a question waits by itself because Google says when it may be asked again (Q0210), and how often. A choice: its limits are for each minute. */
const GOOGLE_WAIT_MS = 65_000, GOOGLE_WAITS = 3;

/** One service to call. */
export interface AiTarget {
  where: AiWhere;
  baseUrl: string;
  key?: string | undefined;
  /** A person's own Gemini key: its errors are told in Google's terms (gemini.ts). */
  gemini?: true;
  /** Reaches it: the global fetch for the owner's addresses, `guardedFetch` for anyone else's. */
  fetch: typeof fetch;
}

/** Anthropic's API, or where ANTHROPIC_BASE_URL sends this computer's calls to it. */
export const anthropicUrl = (): string => (process.env["ANTHROPIC_BASE_URL"] || "https://api.anthropic.com").replace(/\/+$/, "");

/** Something a person (or the owner) is told as it is. */
export class AiRefusal extends Error {
  /** Too long to be kept or sent: the provider takes the message out of the conversation again (agent package, `takenBack`). */
  readonly unsent: boolean;
  /** Another model that can go on with the chat, offered as a button under the message. */
  goOn?: { model: string; name: string };
  /** What a service answered with, for the log. */
  status?: number;
  constructor(message: string, unsent = false) {
    super(message);
    this.unsent = unsent;
  }
}

/** A key as it can go in a header, or why not. Never says it back. */
export function keyText(raw: unknown): string {
  const key = typeof raw === "string" ? raw.trim() : "";
  if (!key) throw new Error("Paste the key first");
  if (key.length > 1000 || !/^[\x21-\x7e]+$/.test(key)) throw new Error("That isn't a key: it is one piece, without spaces or line breaks");
  return key;
}

const headersOf = (t: AiTarget): Record<string, string> => (t.where === "anthropic" ? { "anthropic-version": "2023-06-01", ...(t.key ? { "x-api-key": t.key } : {}) } : t.key ? { authorization: `Bearer ${t.key}` } : {});

/** What a service said went wrong, short, in one line, and never with the key in it. */
export function said(body: string, key: string | undefined): string {
  let text = "";
  try {
    type Said = { error?: { message?: unknown } | string; message?: unknown };
    const b = JSON.parse(body) as Said | Said[], e = (Array.isArray(b) ? b[0] : b) ?? {}; // Google's comes in a list
    text = String((typeof e.error === "object" ? e.error?.message : e.error) ?? e.message ?? "");
  } catch {
    if (!/^\s*</.test(body)) text = body;
  }
  // Also a key a service shows in part ("sk-ab…yz"): nothing that looks like one is kept.
  return scrub(text.replace(/\s+/g, " ").trim(), key ? { key } : undefined).replace(/\b(sk|key|gsk|xai|pk)[-_][\w*.…-]{4,}/gi, "•••").slice(0, 200);
}

const network = (e: unknown): string => {
  const c = ((e as { cause?: { code?: string } }).cause ?? e) as { code?: string; name?: string };
  if (c.name === "TimeoutError") return "it didn't answer in time";
  return c.code === "ECONNREFUSED" ? "nothing answers at its address" : c.code === "ENOTFOUND" || c.code === "EAI_AGAIN" ? "its address isn't found" : `it can't be reached${c.code ? ` (${c.code})` : ""}`;
};

/** The whole answer as text, up to ANSWER_MAX. */
async function read(res: Response): Promise<string> {
  const parts: Uint8Array[] = [];
  let size = 0;
  if (res.body)
    for await (const b of res.body as unknown as AsyncIterable<Uint8Array>) {
      size += b.length;
      if (size > ANSWER_MAX) throw new Error("The answer is too long");
      parts.push(b);
    }
  return Buffer.concat(parts).toString("utf8");
}

/** A model that takes no effort setting refuses a call with one, so what the list says about it is kept. */
export type Offered = AiOffered & { effort?: boolean };

export interface Checked {
  models: Offered[];
  /** The address that has the list: the one given, or with /v1 after it. */
  baseUrl: string;
  /** The service said the key is right. False: it has no list, or gives it to anyone. */
  checked: boolean;
}

/** Asks a service which models there are: free, and most say whether a key is accepted. Throws why not, in words. */
export async function offered(t: AiTarget): Promise<Checked> {
  let at = t, models = await listOf(t);
  if (!models && t.where !== "anthropic" && !/\/v\d\w*$/.test(t.baseUrl)) {
    const v1 = { ...t, baseUrl: `${t.baseUrl}/v1` }, there = await listOf(v1);
    if (there) (at = v1), (models = there);
  }
  if (!models) return { models: [], baseUrl: t.baseUrl, checked: !t.key };
  if (!t.key || t.where === "anthropic") return { models, baseUrl: at.baseUrl, checked: true };
  // Some give their list to anyone: then it says nothing about this key.
  const { key: _k, ...open } = at;
  const anyone = await listOf(open).then((l) => !!l, () => false);
  return { models, baseUrl: at.baseUrl, checked: !anyone };
}

/** The list; undefined: there is none at this address. */
async function listOf(t: AiTarget): Promise<Offered[] | undefined> {
  let res: Response, body: string;
  try {
    res = await t.fetch(t.where === "anthropic" ? `${t.baseUrl}/v1/models?limit=1000` : `${t.baseUrl}/models`, { headers: headersOf(t), redirect: "manual", signal: AbortSignal.timeout(LIST_MS) });
    body = await read(res);
  } catch (e) {
    throw new Error((e as { cause?: unknown }).cause || (e as { code?: string }).code || (e as Error).name === "TimeoutError" ? `${t.where === "anthropic" ? "Anthropic's API" : "That address"}: ${network(e)}` : (e as Error).message);
  }
  if (res.status === 401 || res.status === 403) throw new Error(`The service refused ${t.key ? "this key" : "a call without a key"}${said(body, t.key) ? `: ${said(body, t.key)}` : ""}`);
  // A service may have none, and the model is typed then.
  if (res.status === 404 || res.status === 405) return undefined;
  if (res.status >= 300 && res.status < 400) throw new Error("That address sends calls on to another one: enter the one it sends to");
  if (!res.ok) throw new Error(`The service answered with an error (${res.status})${said(body, t.key) ? `: ${said(body, t.key)}` : ""}`);
  try {
    const list = (JSON.parse(body) as { data?: { id?: unknown; display_name?: unknown; capabilities?: { effort?: { supported?: unknown } } }[] }).data ?? [];
    return list.flatMap((m) => {
      if (typeof m?.id !== "string" || !m.id || m.id.length > 200) return [];
      const shown = typeof m.display_name === "string" ? m.display_name : m.id;
      return [{ id: m.id, name: shown.replace(/^Claude /, "").slice(0, 60), ...(m.capabilities?.effort?.supported === true ? { effort: true } : {}) }];
    }).slice(0, 1000);
  } catch {
    throw new Error("That address answers, but not as an AI service does");
  }
}

/** What went wrong with a service, for the owner's list. */
export interface AiProblem {
  /** The key itself is refused (or its account can't pay), rather than the service being away. */
  key: boolean;
  why: string;
}

export interface AiCaller {
  /** Now, before each call: whom it is sent to, or why not (told as it is). */
  target(): AiTarget;
  /** What an answer took; undefined: nobody counts it, so it isn't worked out either. */
  used: ((t: Tokens) => void) | undefined;
  /** It answered (undefined) or not. */
  state(p: AiProblem | undefined): void;
  /** Google has the model no more (Q0210): takes the next one for the person, and says its name. */
  gone?(): string | undefined;
  /** This model's day is used up (Q0210): another free one of the same key whose day isn't, to offer. Changes nothing. */
  day?(): { model: string; name: string } | undefined;
  /** Say the service's own reason to the person: it is their own key, or they are the owner. */
  reasons: boolean;
  /** May a conversation this long be kept and sent? Throws if not. */
  room(bytes: number): void;
  /** One at a time under this name, so what one call took is counted before the next is let through. */
  turn: string;
  wait?: (ms: number, signal?: AbortSignal | null) => Promise<void>;
}

const turns = new Map<string, (() => void)[]>();
/** At most one call at a time under a name, the others in order. */
export async function inTurn<T>(name: string, fn: () => Promise<T>, busy = "This AI is still answering you in other windows: wait for one of them"): Promise<T> {
  const line = turns.get(name);
  if (line) {
    if (line.length >= MAX_WAITING) throw new AiRefusal(busy);
    await new Promise<void>((ok) => line.push(ok));
  } else turns.set(name, []);
  try {
    return await fn();
  } finally {
    const next = turns.get(name)!.shift();
    if (next) next();
    else turns.delete(name);
  }
}

/** Waits, or ends when the person stopped. */
const sleep = (ms: number, signal?: AbortSignal | null) => new Promise<void>((ok) => {
  const end = () => (clearTimeout(t), signal?.removeEventListener("abort", end), ok()), t = setTimeout(end, ms);
  signal?.addEventListener("abort", end, { once: true });
});

/** About how many tokens a text is, where the service doesn't say: four letters each (FITTED), a picture as 1,600. */
export const guess = (body: string): number => {
  // One pass over the letters, no pattern: a service can answer with what makes a pattern start over at every letter.
  let pictures = 0, letters = 0, run = 0;
  for (let i = 0; i <= body.length; i++) {
    const c = i < body.length ? body.charCodeAt(i) : 0;
    if ((c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 47 && c <= 57) || c === 43 || c === 61) {
      run++;
      continue;
    }
    if (run >= 2000) pictures++;
    else letters += run;
    run = 0;
    letters++;
  }
  return Math.ceil((letters - 1) / 4) + pictures * 1600;
};

/** Tokens a service says an answer took; undefined: it doesn't say. */
function usage(where: AiWhere, body: unknown): Tokens | undefined {
  const n = (x: unknown) => (typeof x === "number" && x > 0 ? Math.min(x, 1e9) : 0); // more than any answer takes: a sum stays a number
  const u = (body as { usage?: Record<string, unknown> } | undefined)?.usage;
  if (!u) return undefined;
  if (where === "anthropic") {
    const t = { in: n(u["input_tokens"]), cached: n(u["cache_read_input_tokens"]), written: n(u["cache_creation_input_tokens"]), out: n(u["output_tokens"]) };
    return t.in + t.cached + t.written + t.out > 0 ? t : undefined;
  }
  const all = n(u["prompt_tokens"]), cached = Math.min(all, n((u["prompt_tokens_details"] as Record<string, unknown> | undefined)?.["cached_tokens"]));
  const t = { in: all - cached, cached, written: 0, out: n(u["completion_tokens"]) };
  return t.in + t.cached + t.out > 0 ? t : undefined;
}

/** Tools one answer may ask for. A choice: far over what a model asks for at once; each takes the server some ms. */
export const CALLS_MAX = 100;
function toolCalls(body: unknown): number {
  const b = body as { content?: unknown; choices?: { message?: { tool_calls?: unknown } }[] } | null;
  const asked = b?.choices?.[0]?.message?.tool_calls;
  return (Array.isArray(asked) ? asked.length : 0) + (Array.isArray(b?.content) ? b.content.filter((x) => (x as { type?: unknown } | null)?.type === "tool_use").length : 0);
}

/** A model that can't take a picture or call tools, or names the longest answer otherwise (say.ts), says so with a 4xx, which the provider answers by asking again without. */
const RETRIED_WITHOUT = /image|vision|multimodal|mmproj|support (tools|tool)|tools? (are|is) not supported|max_(completion_)?tokens/i;

/** What a question may bring along beside its body. */
export interface Asked {
  /** Told when it waits for Google by itself. */
  waiting?: (words: string) => void;
  /** The longest that it may wait for Google altogether (ms): whoever gives up after a while themselves says so. */
  patience?: number;
}

async function call(c: AiCaller, url: URL, body: string, beta: string | null, signal: AbortSignal | null | undefined, asked: Asked, seen: { status?: number }): Promise<Response> {
  const t = c.target();
  const to = t.where === "anthropic" ? `${t.baseUrl}/v1/messages${url.search}` : `${t.baseUrl}/chat/completions`;
  const failed = (p: AiProblem): never => {
    c.state(p);
    throw new AiRefusal(c.reasons ? `${NOT_NOW}: ${p.why}` : NOT_NOW);
  };
  let waits = 0, patience = asked.patience ?? Infinity;
  for (let again = 0; ; again++) {
    let res: Response, text: string;
    try {
      res = await t.fetch(to, { method: "POST", headers: { "content-type": "application/json", ...headersOf(t), ...(beta && t.where === "anthropic" ? { "anthropic-beta": beta } : {}) }, body, redirect: "manual", signal: AbortSignal.timeout(CALL_MS) });
      text = await read(res);
    } catch (e) {
      // It had the question and may well have answered and charged for it (no answer in time, a line cut off, too long).
      if ((e as { sent?: boolean }).sent) c.used?.({ ...NONE, in: guess(body) });
      return failed({ key: false, why: network(e) });
    }
    if (res.ok) {
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        c.used?.({ ...NONE, in: guess(body), out: guess(text) });
        return failed({ key: false, why: "its answer isn't one of an AI service" });
      }
      c.used?.(usage(t.where, json) ?? { ...NONE, in: guess(body), out: guess(text) });
      c.state(undefined);
      const n = toolCalls(json);
      if (n > CALLS_MAX) throw new AiRefusal(`This AI asked for ${n} tools in one answer, and ${CALLS_MAX} is the most: nothing of it was done. Ask again, for less at a time`);
      return new Response(text, { status: 200, headers: { "content-type": "application/json" } });
    }
    seen.status = res.status;
    const why = said(text, t.key);
    if (t.gemini) {
      const p = geminiProblem(res.status, text, why, Date.now());
      const ms = p.kind === "minute" && p.waitMs !== undefined && p.waitMs <= Math.min(GOOGLE_WAIT_MS, patience) && waits < GOOGLE_WAITS ? p.waitMs + 500 : p.kind === "busy" && again < 2 ? 1000 * 4 ** again : undefined;
      if (ms !== undefined) {
        if (p.kind === "minute") {
          waits++;
          patience -= ms;
          const s = Math.ceil(ms / 1000);
          asked.waiting?.(`Google's limit for this minute is reached. Qixi goes on by itself in ${s} second${s === 1 ? "" : "s"}.`);
        }
        await (c.wait ?? sleep)(ms, signal);
        if (signal?.aborted) throw signal.reason; // stopped while it waited: not asked again
        c.target();
        continue;
      }
      c.state({ key: ["key", "new", "account"].includes(p.kind), why: p.words });
      if (res.status >= 400 && res.status < 500 && TOO_LONG.test(why)) throw new AiRefusal("This chat has become too long for this AI: start a new chat");
      if (p.kind === "other" && RETRIED_WITHOUT.test(why)) return new Response(JSON.stringify({ error: { message: why } }), { status: 400, headers: { "content-type": "application/json" } });
      if (p.kind === "day") {
        const other = c.day?.();
        const e = new AiRefusal(`${p.words}. ${other ? `${other.name} can go on now` : "Your key's other free models are used up for today too, or there are none. You can use another AI until then"}`);
        if (other) e.goOn = other;
        throw e;
      }
      const next = p.kind === "gone" ? c.gone?.() : undefined;
      throw new AiRefusal(next ? `${p.words}. Qixi uses ${next} from now on: send your message again` : p.kind === "gone" ? `${p.words}. Enter your key again in Your account, under Your AIs, and Qixi looks for another` : p.words);
    }
    if ([429, 500, 502, 503, 529].includes(res.status) && again < 2) {
      const after = Number(res.headers.get("retry-after"));
      if (!(after > 20)) {
        await (c.wait ?? sleep)(after > 0 ? after * 1000 : 1000 * 4 ** again, signal);
        if (signal?.aborted) throw signal.reason; // stopped while it waited: not asked again
        // Something may have changed in the meantime: a person taken off, everything turned off.
        c.target();
        continue;
      }
    }
    if (res.status === 401 || res.status === 403) return failed({ key: true, why: `the service refused its key${why ? `: ${why}` : ""}` });
    if (res.status === 402 || /credit balance|billing|quota|spend/i.test(why)) return failed({ key: true, why: why || "its account can't pay" });
    if (res.status === 404) return failed({ key: false, why: `the service doesn't have this model${why ? `: ${why}` : ""}` });
    if (res.status >= 400 && res.status < 500 && ![408, 429].includes(res.status)) {
      if (t.where !== "anthropic" && RETRIED_WITHOUT.test(why)) return new Response(JSON.stringify({ error: { message: why } }), { status: 400, headers: { "content-type": "application/json" } });
      if (TOO_LONG.test(why)) throw new AiRefusal("This chat has become too long for this AI: start a new chat");
      throw new AiRefusal(c.reasons && why ? `This AI couldn't take the message: ${why}` : "This AI couldn't take the message");
    }
    return failed({ key: false, why: why ? `${why} (${res.status})` : `it answered with an error (${res.status})` });
  }
}

/** The `fetch` a chat's provider gets. */
export function callingFetch(c: AiCaller): typeof fetch {
  return (input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    let body = typeof init?.body === "string" ? init.body : "";
    const beta = new Headers(init?.headers).get("anthropic-beta");
    const signal = init?.signal;
    const stopped = () => signal?.reason ?? new DOMException("Stopped", "AbortError");
    // First of all, also for a question already stopped: the conversation is in memory either way.
    try {
      c.room(Buffer.byteLength(body));
    } catch (e) {
      return Promise.reject(e as Error);
    }
    if (signal?.aborted) return Promise.reject(stopped());
    let sent = false;
    // A stopped question isn't sent any more if it still waits; one that is on its way is paid for, so it is counted.
    const answer = inTurn(c.turn, async () => {
      if (signal?.aborted) throw stopped();
      sent = true;
      const seen: { status?: number } = {};
      try {
        return await call(c, url, body, beta, signal, (init ?? {}) as Asked, seen);
      } catch (e) {
        if (e instanceof AiRefusal && seen.status !== undefined) e.status = seen.status;
        throw e;
      }
    });
    if (!signal) return answer;
    return new Promise((ok, no) => {
      signal.addEventListener("abort", () => {
        if (!sent) body = ""; // it only waits for its turn now: not with all its pictures
        no(stopped());
      }, { once: true });
      answer.then(ok, no);
    });
  };
}
