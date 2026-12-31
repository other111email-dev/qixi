/**
 * Discord's HTTP API (v10), as the bridge (Q0340) uses it. From docs.discord.com/developers, read 2026-12-29:
 *
 *  - "topics/rate-limits": limits are per route and per channel or webhook, their numbers come with each answer
 *    (`X-RateLimit-Bucket`, `-Remaining`, `-Reset-After`) and are never written into a program; a 429 says how long to wait, for
 *    this route or (`global`) for all. 10,000 answers of 401, 403 and 429 in ten minutes shut the whole address out.
 *  - "reference": the user agent, `Authorization: Bot …`, errors as `{ code, message }`, files as `files[n]` beside `payload_json`.
 *
 * So there is one queue for each route, which waits when Discord says so, before it asks again. Neither the token nor a
 * webhook's or an interaction's own token is ever in an error: what failed is named by its route's pattern.
 */
import { randomUUID } from "node:crypto";
import { SOURCE_REPO } from "../about.ts";

export const DISCORD_API = "https://discord.com/api/v10";
const AGENT = `DiscordBot (https://github.com/${SOURCE_REPO.owner}/${SOURCE_REPO.name}, 1)`;
/** One try; and how often one that Discord can't answer now is asked again. All chosen. */
const TRY_MS = 20_000, TRIES = 4, WAITS = 20;

/** Discord said no. `code`: its own number for why ("topics/opcodes-and-status-codes"). */
export class DiscordError extends Error {
  readonly status: number;
  readonly code: number;
  /** The fields it found something wrong with ("reference", error messages). */
  readonly fields: string[];
  constructor(what: string, status: number, code: number, said: string, fields: string[] = []) {
    super(`Discord answered ${status}${code ? ` (${code})` : ""} to ${what}${said ? `: ${said}` : ""}`);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}
/** Nobody knows whether it was done: the line broke, or no answer came. */
export class DiscordUnsure extends Error {}
/** It asks to wait for longer than the asker wants to (`Ask.most`): nothing was done. */
export class DiscordLater extends Error {
  readonly until: number;
  constructor(what: string, until: number) {
    super(`Discord asks to wait ${Math.max(1, Math.ceil((until - Date.now()) / 1000))} s with ${what}`);
    this.until = until;
  }
}

export interface Ask {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** `/channels/{channel}/messages`, with `{…}` for what `path` fills in. */
  route: string;
  path?: Record<string, string>;
  query?: Record<string, string | undefined>;
  body?: unknown;
  files?: { name: string; bytes: Uint8Array }[];
  /** With the bot's token; a webhook's and an interaction's address have their own. */
  bot?: boolean;
  /** The longest, in ms, that a limit may hold it up; over that it is a DiscordLater. */
  most?: number;
}

interface Bucket { left: number; until: number }

export class DiscordRest {
  private readonly token: string;
  private readonly base: string;
  /** The queue of each route, for each channel or webhook. */
  private readonly queues = new Map<string, Promise<unknown>>();
  private readonly buckets = new Map<string, Bucket>();
  /** Which of Discord's buckets a route turned out to use. */
  private readonly bucketOf = new Map<string, string>();
  private everybodyWaits = 0;
  private readonly stop = new AbortController();

  constructor(o: { token: string; base?: string }) {
    this.token = o.token;
    this.base = o.base ?? DISCORD_API;
  }
  close(): void {
    this.stop.abort();
  }

  /** The answer's JSON, undefined for none. Throws DiscordError, or DiscordUnsure for a POST nobody knows the end of. */
  ask<T = unknown>(a: Ask): Promise<T> {
    // The major parameters are in the queue's name: another channel's limit is another one.
    const major = a.path?.["guild"] ?? a.path?.["channel"] ?? a.path?.["webhook"] ?? a.path?.["interaction"] ?? "", key = `${a.method} ${a.route} ${major}`;
    const run = (this.queues.get(key) ?? Promise.resolve()).then(() => this.now<T>(a, key, major));
    const rest: Promise<unknown> = run.catch(() => undefined).then(() => this.queues.get(key) === rest && this.queues.delete(key));
    this.queues.set(key, rest);
    return run;
  }

  private wait(ms: number): Promise<void> {
    if (ms <= 0) return Promise.resolve();
    return new Promise((ok, no) => {
      const over = () => (clearTimeout(t), no(new Error("Qixi is stopping")));
      const t = setTimeout(() => (this.stop.signal.removeEventListener("abort", over), ok()), ms);
      if (this.stop.signal.aborted) over();
      else this.stop.signal.addEventListener("abort", over, { once: true });
    });
  }

  private async now<T>(a: Ask, key: string, major: string): Promise<T> {
    const what = `${a.method} ${a.route}`;
    let path = a.route;
    for (const [k, v] of Object.entries(a.path ?? {})) path = path.replace(`{${k}}`, encodeURIComponent(v));
    const url = new URL(this.base + path);
    for (const [k, v] of Object.entries(a.query ?? {})) if (v !== undefined) url.searchParams.set(k, v);
    const headers: Record<string, string> = { "user-agent": AGENT, ...(a.bot === false ? {} : { authorization: `Bot ${this.token}` }) };
    let body: string | FormData | undefined;
    if (a.files?.length) {
      const f = new FormData();
      f.set("payload_json", JSON.stringify(a.body ?? {}));
      a.files.forEach((x, i) => f.set(`files[${i}]`, new Blob([x.bytes as Uint8Array<ArrayBuffer>]), x.name));
      body = f;
    } else if (a.body !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(a.body);
    }
    let held = 0;
    const hold = (ms: number) => {
      if (a.most !== undefined && ms > 0 && (held += ms) > a.most) throw new DiscordLater(what, Date.now() + ms);
      return this.wait(ms);
    };
    for (let tries = 0, waits = 0; ; ) {
      const bucket = this.buckets.get(`${this.bucketOf.get(key) ?? key} ${major}`);
      await hold(Math.max(this.everybodyWaits - Date.now(), bucket && bucket.left <= 0 ? bucket.until - Date.now() : 0));
      let r: Response, text: string;
      try {
        r = await fetch(url, { method: a.method, headers, ...(body !== undefined ? { body } : {}), redirect: "error", signal: AbortSignal.any([this.stop.signal, AbortSignal.timeout(TRY_MS)]) });
        text = await r.text();
      } catch (e) {
        if (this.stop.signal.aborted) throw new Error("Qixi is stopping");
        const why = ((e as Error).cause as { code?: string } | undefined)?.code ?? (e as Error).name;
        // Asked twice, a POST could be done twice.
        if (a.method === "POST") throw new DiscordUnsure(`Discord gave no answer to ${what} (${why})`);
        if (++tries >= TRIES) throw new DiscordUnsure(`Discord can't be reached for ${what} (${why})`);
        await this.wait(500 * 2 ** tries);
        continue;
      }
      this.learn(r, key, major);
      let said: Record<string, unknown> = {};
      try {
        said = JSON.parse(text) as Record<string, unknown>;
      } catch {
        // none, or a proxy's page
      }
      if (r.status === 429) {
        const s = Number(r.headers.get("retry-after") ?? said["retry_after"]), ms = Math.ceil(Math.min(Math.max(Number.isFinite(s) ? s : 5, 0.05), 3600) * 1000);
        if (said["global"] === true || r.headers.get("x-ratelimit-global") === "true") this.everybodyWaits = Date.now() + ms;
        if (++waits > WAITS) throw new DiscordError(what, 429, 0, "it asks to wait, again and again");
        await hold(ms);
        continue;
      }
      if (r.status >= 500) {
        if (a.method === "POST") throw new DiscordUnsure(`Discord answered ${r.status} to ${what}`);
        if (++tries >= TRIES) throw new DiscordUnsure(`Discord answered ${r.status} to ${what}`);
        await this.wait(500 * 2 ** tries);
        continue;
      }
      if (!r.ok) throw new DiscordError(what, r.status, typeof said["code"] === "number" ? said["code"] : 0, typeof said["message"] === "string" ? said["message"].slice(0, 200) : "", Object.keys(typeof said["errors"] === "object" && said["errors"] ? said["errors"] : {}));
      return (text ? said : undefined) as T;
    }
  }

  private learn(r: Response, key: string, major: string): void {
    const id = r.headers.get("x-ratelimit-bucket"), left = r.headers.get("x-ratelimit-remaining"), after = r.headers.get("x-ratelimit-reset-after");
    if (id) this.bucketOf.set(key, id);
    if (left !== null && after !== null) this.buckets.set(`${id ?? key} ${major}`, { left: Number(left), until: Date.now() + Number(after) * 1000 });
    if (this.buckets.size > 500) for (const [k, b] of this.buckets) if (b.until < Date.now()) this.buckets.delete(k);
    if (this.bucketOf.size > 1000) this.bucketOf.clear();
  }
}

/** The places Discord keeps attachments ("reference", CDN). Nothing else a message names is ever fetched. */
const CDN = ["cdn.discordapp.com", "media.discordapp.net"];
/** An attachment's bytes, at most `most`; undefined when it can't be had. `local`: a test's own address. */
export async function attachment(address: string, most: number, local?: string): Promise<Uint8Array | undefined> {
  try {
    const u = new URL(address);
    if (!(u.protocol === "https:" && CDN.includes(u.host)) && !(local && u.origin === new URL(local).origin)) return undefined;
    const r = await fetch(u, { redirect: "error", headers: { "user-agent": AGENT }, signal: AbortSignal.timeout(TRY_MS) });
    if (!r.ok || !r.body) return undefined;
    const parts: Uint8Array[] = [];
    let n = 0;
    for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) {
      n += c.length;
      if (n > most) return undefined; // its size was told wrongly
      parts.push(c);
    }
    return new Uint8Array(Buffer.concat(parts));
  } catch {
    return undefined;
  }
}

/** For a name that must be new. */
export const fresh = (): string => randomUUID().slice(0, 8);
