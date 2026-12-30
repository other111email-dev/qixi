/**
 * Notifications (Q0260): who wants them where, and sending them. One for each server: in the process that signs people in
 * (the front, where there are several knowledge bases), so nothing of it is in a knowledge base's process or folder.
 *
 *  - A browser gives an address at its maker's push service (Web Push); the text goes there encrypted (webpush.ts).
 *  - The Android app asks this server itself, and nobody else hears of it.
 *  - Each belongs to a signed-in browser or app. With that it goes: signed out, removed, or somebody else signed in there.
 *  - Addresses come from browsers, so they are strangers' words: https at a browser maker's push service and nowhere else
 *    (`PUSH_HOSTS`), told apart before any name is looked up, so nobody makes this server ask for a name of theirs.
 *
 * `<config>/notices.json` (0600) has them and this server's key. What the app hasn't fetched is only in memory.
 */
import { mkdirSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { KB_ID, NOTICE_KINDS, type NoticeKind, type NoticesAsk, type NoticesMine, type NoticesNews, LOOKING_S } from "@zhinu/core";
import { z } from "zod";
import { SOURCE_REPO } from "../about.ts";
import { writeSecret } from "../access/accounts.ts";
import type { AccessStore } from "../access/store.ts";
import { allowedAddresses, guardedFetch } from "../ai/address.ts";
import { encrypt, goodKeys, makeKey, PADDED, publicKey, type PushTo, vapid } from "./webpush.ts";
import { isCall, type NoticeFact, noticeOpens, noticeWords } from "./words.ts";

export type { NoticeFact };
/** Where what happened is told: here, or over the line to the front. */
export interface NoticeSink {
  tell(f: NoticeFact): void;
  /** How many answers are being made for this person now. */
  answering(person: string, n: number): void;
}

/** All chosen. Browsers and apps of one person, as many as one account keeps signed in; the one turned on first goes for another. */
export const MOST_PLACES = 10;
/** Notices for one person in a minute: of their own answers and questions, and beside these, calls in rooms, of all and of one caller. */
export const MOST_A_MINUTE = 20, MOST_CALLS = 10, MOST_OF_A_CALLER = 3;
/** What one person's pages may ask in a minute, and how much of it may write the file, which is done at once in the front. */
export const MOST_ASKS = 120, MOST_CHANGES = 20;
/** What the app hasn't fetched: so many, and for a day. */
const KEPT = 20, KEPT_MS = 24 * 3600_000;
/** How long the app's question stays open: under the minute after which proxies and phone networks drop a silent connection. */
export const HOLD_MS = 55_000;
/** One try takes at most this; a service that can't now is asked once more. */
const SEND_MS = 10_000, AGAIN_MS = 10_000, AGAIN_MOST_MS = 60_000;
/** How long a push service keeps it for a phone that is off, in seconds. A question is soon over. */
const KEEPS: Record<NoticeKind, number> = { answer: 86_400, called: 86_400, asks: 3600 };

/** Whom a push service may ask about this server when it has no address of its own. */
const SOURCE = `https://github.com/${SOURCE_REPO.owner}/${SOURCE_REPO.name}`;

const Kinds = z.array(z.enum(NOTICE_KINDS)).max(NOTICE_KINDS.length);
const To = z.object({ endpoint: z.string(), p256dh: z.string(), auth: z.string() });
const File = z.object({
  schemaVersion: z.literal(1),
  /** This server's private key for Web Push (a JWK). */
  key: z.record(z.string(), z.unknown()),
  places: z.array(z.object({ device: z.string(), person: z.string(), way: z.enum(["web", "app"]), to: To.optional(), kinds: Kinds, names: z.boolean(), at: z.string() }).refine((p) => p.way === "app" || p.to !== undefined, "a browser has an address")),
});
type File = z.infer<typeof File>;
type Place = File["places"][number];

/** Where browsers' makers take messages, from their own pages (linked in Q0260). `.` first: any name under it too. */
const PUSH_HOSTS = ["fcm.googleapis.com", "updates.push.services.mozilla.com", ".push.apple.com", ".notify.windows.com"];

/** An address a browser gave: https at one of these, or at an origin the owner listed, nothing else in it. Asks nobody. */
export function goodEndpoint(raw: unknown, allowed: readonly string[] = []): raw is string {
  if (typeof raw !== "string" || raw.length > 1000) return false;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.username || u.password || u.hash) return false;
  if (allowed.includes(u.origin)) return true;
  return u.protocol === "https:" && u.port === "" && PUSH_HOSTS.some((h) => (h.startsWith(".") ? u.hostname.endsWith(h) : u.hostname === h));
}

export interface NoticesOptions {
  dir: string;
  store: Pick<AccessStore, "byDevice" | "personId">;
  /** This server's address: push services see it, and it is none that a browser may give. */
  origin?: string | undefined;
  now?: () => number;
  fetch?: typeof fetch;
  /** Origins that may be at home: QIXI_PUSH_ADDRESSES (a push service of one's own; the tests' made-up one). */
  allowed?: string[];
  againMs?: number;
  /** Where there are several knowledge bases: whether that person is in that one now. Asked anew when something kept is given out. */
  isIn?: (kb: string, person: string) => boolean;
}
export interface Said { status: number; body: unknown; /** Seconds, for Retry-After. */ after?: number }

export class Notices {
  private readonly o: NoticesOptions;
  private readonly now: () => number;
  private readonly allowed: string[];
  private readonly send: typeof fetch;
  private data: File | undefined;
  /** What each app hasn't said it heard, by device; and whether Android shows them there. */
  private readonly kept = new Map<string, { at: number; kb: string; call: boolean; n: NoticesNews["notices"][number] }[]>();
  private readonly shown = new Map<string, boolean>();
  private readonly waits = new Map<string, (replaced?: boolean) => void>();
  /** Answers under way: by knowledge base, then person. */
  private readonly answers = new Map<string, Map<string, number>>();
  /** Who looks at which knowledge base, by person and device. */
  private readonly looks = new Map<string, Map<string, { kb: string; until: number }>>();
  private readonly lately = new Map<string, { at: number; by: string }[]>();
  private last = 0;

  constructor(o: NoticesOptions) {
    this.o = o;
    this.now = o.now ?? Date.now;
    this.allowed = o.allowed ?? allowedAddresses(process.env["QIXI_PUSH_ADDRESSES"], "QIXI_PUSH_ADDRESSES");
    this.send = o.fetch ?? guardedFetch({ allowed: this.allowed, ...(o.origin ? { own: new URL(o.origin).hostname } : {}) });
  }

  private file(): File {
    if (this.data) return this.data;
    const at = join(this.o.dir, "notices.json");
    let text: string | undefined;
    try {
      text = readFileSync(at, "utf8");
    } catch (e) {
      // It may be a good one that can't be read just now: nothing is told or changed until it can.
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
    if (text !== undefined) try {
      const f = File.parse(JSON.parse(text));
      publicKey(f.key);
      return (this.data = f);
    } catch {
      // Damaged, or a newer Qixi's: never written over. Can't it be moved, nothing is turned on or sent.
      const aside = `${at}.set-aside-${this.now()}`;
      renameSync(at, aside);
      console.error(`Qixi: notices.json isn't one this Qixi understands, so it is kept as ${aside} and notifications start anew: each browser has to turn them on again`);
    }
    return (this.data = { schemaVersion: 1, key: makeKey() as Record<string, unknown>, places: [] }); // written with the first place
  }
  private write(f: File): void {
    mkdirSync(this.o.dir, { recursive: true, mode: 0o700 });
    writeSecret(join(this.o.dir, "notices.json"), f);
    this.data = f;
  }
  private places(f: (p: Place[]) => Place[]): void {
    const now = this.file();
    const next = f(now.places);
    if (next.length !== now.places.length || next.some((p, i) => p !== now.places[i])) this.write({ ...now, places: next });
  }

  /** Who is signed in there; undefined: nobody. Throws when the list can't be read. */
  private personAt(device: string): string | undefined {
    const d = this.o.store.byDevice(device);
    return d && !d.program ? this.o.store.personId(d.person) : undefined;
  }

  /** What belongs to nobody signed in any more goes. Asked whenever the list of people or browsers may have changed. */
  tidy(): void {
    try {
      const gone = this.data?.places.filter((p) => this.personAt(p.device) !== p.person) ?? [];
      if (!gone.length) return;
      this.places((all) => all.filter((p) => !gone.includes(p)));
      for (const p of gone) this.forget(p.device);
    } catch (e) {
      console.error(`Qixi: notifications of who left couldn't be ended: ${(e as Error).message}`); // none is sent to them either
    }
  }
  private forget(device: string): void {
    this.kept.delete(device);
    this.shown.delete(device);
    this.waits.get(device)?.();
  }

  private mine(device: string, person: string): NoticesMine {
    const f = this.file(), p = f.places.find((x) => x.device === device), shown = this.shown.get(device);
    return {
      key: publicKey(f.key), anywhere: f.places.some((x) => x.person === person),
      ...(p ? { here: { way: p.way, kinds: p.kinds, names: p.names, ...(p.way === "app" && shown !== undefined ? { shown } : {}) } } : {}),
    };
  }

  /** What a page asks (`POST`), or what is on here (`undefined`). */
  ask(device: string, raw: unknown): Said {
    const person = this.personAt(device);
    if (person === undefined) return { status: 403, body: { refused: true, signIn: true } };
    const no = (error: string): Said => ({ status: 400, body: { error } });
    const ok = (): Said => ({ status: 200, body: this.mine(device, person) });
    if (raw === undefined) return ok();
    const a = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    // Turning it off always works: it writes only after a turning on, which is counted.
    const late = (): Said => ({ status: 429, body: { error: "That was a lot at once. Try again in a minute" }, after: 60 });
    if (a["do"] !== "off" && !this.few("asks", person, MOST_ASKS)) return late();
    const at = this.file().places.find((p) => p.device === device);
    switch (a["do"] as NoticesAsk["do"]) {
      case "on":
      case "moved": {
        if (a["do"] === "moved" && at?.way !== "web") return ok();
        const way = a["do"] === "moved" ? "web" : a["way"];
        if (way !== "web" && way !== "app") return no("Say whether this is a browser or the app");
        const t = To.safeParse(a["to"]).data;
        if (way === "web" && !(t && goodEndpoint(t.endpoint, this.allowed) && goodKeys(t.p256dh, t.auth))) return no("This browser gave no address that Qixi can send notifications to");
        if (at?.way === way && at.person === person && (way === "app" || (at.to?.endpoint === t!.endpoint && at.to.p256dh === t!.p256dh && at.to.auth === t!.auth))) return ok(); // each page says it again
        if (!this.few("changes", person, MOST_CHANGES)) return late();
        const place: Place = { device, person, way, ...(way === "web" ? { to: t! } : {}), kinds: at?.kinds ?? [...NOTICE_KINDS], names: at?.names ?? false, at: new Date(this.now()).toISOString() };
        this.places((all) => {
          // One browser is one place, also when it signed in anew.
          const others = all.filter((p) => p.device !== device && (!t || p.to?.endpoint !== t.endpoint)), theirs = others.filter((p) => p.person === person);
          const over = new Set(theirs.slice(0, Math.max(0, theirs.length - MOST_PLACES + 1)));
          for (const p of over) this.forget(p.device);
          return [...others.filter((p) => !over.has(p)), place];
        });
        return ok();
      }
      case "set": {
        const kinds = a["kinds"] === undefined ? undefined : Kinds.safeParse(a["kinds"]).data;
        if ((a["kinds"] !== undefined && !kinds) || !["undefined", "boolean"].includes(typeof a["names"])) return no("That can't be set");
        if (!at) return ok();
        const next = { ...at, ...(kinds ? { kinds: NOTICE_KINDS.filter((k) => kinds.includes(k)) } : {}), ...(typeof a["names"] === "boolean" ? { names: a["names"] } : {}) };
        if (next.names === at.names && next.kinds.join() === at.kinds.join()) return ok();
        if (!this.few("changes", person, MOST_CHANGES)) return late();
        this.places((all) => all.map((p) => (p === at ? next : p)));
        return ok();
      }
      case "try":
        if (at && this.few("own", person, MOST_A_MINUTE)) this.to(at, "answer", { title: "Notifications work", body: "" }, "/");
        return ok();
      case "off":
        if (at) this.places((all) => all.filter((p) => p !== at));
        this.forget(device);
        return ok();
      case "looking": {
        const kb = typeof a["kb"] === "string" && KB_ID.test(a["kb"]) ? a["kb"] : "", mine = this.looks.get(person) ?? new Map<string, { kb: string; until: number }>();
        for (const [d, l] of mine) if (l.until < this.now()) mine.delete(d);
        if (a["on"] === true) mine.set(device, { kb, until: this.now() + (LOOKING_S + 25) * 1000 });
        // The page before this one of the same browser may say late that it is gone.
        else if (mine.get(device)?.kb === kb) mine.delete(device);
        if (mine.size) this.looks.set(person, mine);
        else this.looks.delete(person);
        return ok();
      }
      default:
        return no("That isn't something Qixi knows");
    }
  }

  /** Nothing of a knowledge base for who isn't in it any more, also when it was kept from before. */
  private inIt(kb: string, person: string): boolean {
    return !kb || !this.o.isIn || this.o.isIn(kb, person);
  }
  private looking(person: string, kb: string): boolean {
    return [...(this.looks.get(person)?.values() ?? [])].some((l) => l.kb === kb && l.until >= this.now());
  }
  /** Whether one more of these is within what a person has in a minute; it counts then. `by`: whose it is, of whom each has only `each`. */
  private few(what: "own" | "calls" | "asks" | "changes", person: string, most: number, by = "", each = most): boolean {
    const since = this.now() - 60_000, key = `${what} ${person}`, all = (this.lately.get(key) ?? []).filter((x) => x.at > since);
    const ok = all.length < most && all.filter((x) => x.by === by).length < each;
    if (ok) all.push({ at: this.now(), by });
    this.lately.set(key, all);
    return ok;
  }
  /** Calls have their own, smaller number: others' words in a room never use up what a person's own answers have. */
  private may(f: NoticeFact): boolean {
    return isCall(f) ? this.few("calls", f.person, MOST_CALLS, f.from ?? f.who, MOST_OF_A_CALLER) : this.few("own", f.person, MOST_A_MINUTE);
  }

  /** Where something of one knowledge base is told; `kb`: its id on a server with several. */
  of(kb = ""): NoticeSink {
    return { tell: (f) => this.tell(f, kb), answering: (person, n) => this.answering(person, n, kb) };
  }
  /** Its process ended: nothing is being answered there any more. */
  ended(kb: string): void {
    this.answers.delete(kb);
    this.wake();
  }
  private answering(person: string, n: number, kb: string): void {
    const at = this.answers.get(kb) ?? new Map<string, number>();
    if (n > 0) at.set(person, n);
    else at.delete(person);
    if (at.size) this.answers.set(kb, at);
    else this.answers.delete(kb);
    this.wake();
  }
  private running = (person: string): boolean => [...this.answers.values()].some((m) => m.has(person));
  private wake(): void {
    for (const f of [...this.waits.values()]) f();
  }

  private tell(f: NoticeFact, kb: string): void {
    try {
      const wanted = this.file().places.filter((p) => p.person === f.person && p.kinds.includes(f.kind) && this.personAt(p.device) === f.person);
      if (!wanted.length || !this.inIt(kb, f.person) || this.looking(f.person, kb) || !this.may(f)) return;
      for (const p of wanted) this.to(p, f.kind, noticeWords(f, p.names), noticeOpens(f, kb || undefined), kb, isCall(f));
    } catch (e) {
      console.error(`Qixi: a notification couldn't be sent: ${(e as Error).message}`);
    }
  }
  private to(p: Place, kind: NoticeKind, words: { title: string; body: string }, open: string, kb = "", call = false): void {
    // Numbers go on after a restart, since they are never lower than the clock.
    this.last = Math.max(this.last + 1, this.now());
    const n = { id: this.last, kind, ...words, open };
    if (p.way === "web") return void this.push(p, n, kb);
    const all = [...(this.kept.get(p.device) ?? []), { at: this.now(), kb, call, n }];
    // Too many: the oldest call goes first, so calls never push out an answer.
    if (all.length > KEPT) all.splice(Math.max(0, all.findIndex((x) => x.call)), 1);
    this.kept.set(p.device, all);
    this.waits.get(p.device)?.();
  }

  private async push(p: Place, n: NoticesNews["notices"][number], kb: string, again = true): Promise<void> {
    const to = p.to as PushTo;
    let host = "a push service";
    const still = () => this.data?.places.some((x) => x.device === p.device && x.person === p.person && x.to?.endpoint === to.endpoint) && this.personAt(p.device) === p.person && this.inIt(kb, p.person);
    const later = (ms: number) => again && void setTimeout(() => void this.push(p, n, kb, false), ms).unref();
    try {
      if (!still() || !goodEndpoint(to.endpoint, this.allowed)) return;
      host = new URL(to.endpoint).host;
      const r = await this.send(to.endpoint, {
        method: "POST", signal: AbortSignal.timeout(SEND_MS),
        headers: { authorization: vapid(this.file().key, to.endpoint, this.o.origin ?? SOURCE, this.now()), "content-type": "application/octet-stream", "content-encoding": "aes128gcm", ttl: String(KEEPS[n.kind]), urgency: "high" },
        body: new Uint8Array(encrypt(Buffer.from(JSON.stringify({ title: n.title, body: n.body, open: n.open, tag: `${n.kind} ${n.open}` })), to, { pad: PADDED })),
      });
      // The service knows it no more: turned off in the browser, or the app was taken off the phone.
      if (r.status === 404 || r.status === 410) this.places((all) => all.filter((x) => x.to?.endpoint !== to.endpoint));
      else if (r.status === 429 || r.status >= 500) later(Math.min(AGAIN_MOST_MS, (Number(r.headers.get("retry-after")) || 0) * 1000 || (this.o.againMs ?? AGAIN_MS)));
      else if (!r.ok) console.warn(`Qixi: ${host} refused a notification (${r.status})`);
    } catch (e) {
      if (again) later(this.o.againMs ?? AGAIN_MS);
      else console.warn(`Qixi: ${host} couldn't be reached for a notification: ${(e as Error).message}`);
    }
  }

  /** The app's question (the contract in Q0260). `gone`: it went. */
  async news(device: string, q: { after: number; hold: boolean; shown?: boolean }, gone: AbortSignal, holdMs = HOLD_MS): Promise<Said> {
    if (q.shown !== undefined) this.shown.set(device, q.shown);
    const until = this.now() + holdMs;
    for (;;) {
      const person = this.personAt(device);
      if (person === undefined) return { status: 403, body: { refused: true, signIn: true } };
      const on = this.file().places.some((p) => p.device === device && p.way === "app");
      // A number nobody gave (the clock was set back, or another server's): everything there is, never silence.
      const after = q.after > this.last ? 0 : q.after, day = this.now() - KEPT_MS;
      const all = on ? (this.kept.get(device) ?? []).filter((x) => x.n.id > after && x.at > day && this.inIt(x.kb, person)) : [];
      if (on && all.length) this.kept.set(device, all);
      else this.kept.delete(device);
      const running = on && this.running(person), left = until - this.now();
      if (!q.hold || !on || !running || all.length || left <= 0 || gone.aborted) return { status: 200, body: { on, running, next: all.at(-1)?.n.id ?? after, notices: all.map((x) => x.n) } satisfies NoticesNews };
      // One open question for each app: a new one ends the one before, and two that take turns do so slowly.
      this.waits.get(device)?.(true);
      const replaced = await new Promise<boolean>((done) => {
        const over = (by: boolean) => {
          clearTimeout(timer);
          gone.removeEventListener("abort", end);
          if (this.waits.get(device) === go) this.waits.delete(device);
          done(by);
        };
        const go = (by = false) => over(by), end = () => over(false), timer = setTimeout(end, left);
        gone.addEventListener("abort", end, { once: true });
        this.waits.set(device, go);
      });
      if (replaced) return { status: 429, body: {}, after: 30 };
    }
  }
}
