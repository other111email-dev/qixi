/**
 * Answers that go on without their page (Qixi Q0250). A phone ends a page's connection whenever its person looks at
 * another app: the answer goes on here for a while, and what it said and did meanwhile is kept, so that the person's
 * next page shows it. This file keeps the answers (`Turns`), and which were being given, on the disk, so that one a stop of the
 * server cut off is said and not lost (`AskedStore`). What runs them is chat.ts; who may, session.ts.
 */
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { isOf, type Named } from "./access/store.ts";
import { join } from "node:path";
import type { AiChoice, ChatAttachment, ChatEvent, SavedAttachment } from "@zhinu/core";
import { z } from "zod";

/**
 * Minutes an answer goes on with nobody's page there ($QIXI_ANSWER_MINUTES). A choice: longer than a phone is usually put
 * away for while its person waits, and as long as a knowledge base stays awake that nobody uses (QIXI_KB_SLEEP_MINUTES),
 * so that an answer, or a card nobody presses, takes its place from others no longer than an open page would have. 0: it ends with the page.
 */
export const GOES_ON_MIN = 15;
export function goesOnMs(env: Record<string, string | undefined> = process.env): number {
  const said = env["QIXI_ANSWER_MINUTES"]?.trim(), n = said ? Number(said) : GOES_ON_MIN;
  return (Number.isFinite(n) && n >= 0 ? Math.min(n, 24 * 60) : GOES_ON_MIN) * 60_000;
}
/** Answers of one person that go on without a page at once: a phone and a laptop that went to sleep with two windows. A choice; the oldest ends for another one. */
export const MOST_AWAY = 3;
/** Characters kept of one answer: its words always, tools' results only up to here, each cut at `RESULT_MAX`. The page showed them whole while it was there; the model has them whole. */
export const TURN_MAX = 300_000, RESULT_MAX = 4000;
/** Answers that are over and wait to be shown, of everybody. The saved chat has their words anyway. */
const MOST_OVER = 60;

/** Why an answer isn't whole, as its person reads it. */
export const ENDED = {
  time: (ms: number) => `This answer isn't finished: Qixi went on with it for ${minutes(ms)} while no page of yours was open, then stopped.`,
  many: `This answer isn't finished: Qixi goes on with at most ${MOST_AWAY} answers for you while your pages are closed, and this was the oldest.`,
  restart: "This answer isn't finished: Qixi was stopped or started again in the middle of it.",
  signedOut: "This answer isn't finished: the device it was asked on was signed out.",
  role: "This answer isn't finished: what you may do here was changed in the middle of it.",
  ai: "This answer isn't finished: which AI answers was changed in the middle of it.",
  newChat: "This answer isn't finished: a new chat was started.",
  stopped: "You stopped this answer.",
  place: "This answer isn't finished: Qixi couldn't tell any more which cell it was working in.",
  page: "This answer isn't finished: the page it was asked on was closed.",
  nothing: "The AI ended without an answer.",
} as const;
const minutes = (ms: number) => (ms >= 60_000 ? `${Math.round(ms / 60_000)} minute${Math.round(ms / 60_000) === 1 ? "" : "s"}` : `${Math.round(ms / 1000)} seconds`);

/** What stands in the files for a page's secret name of its question: agents may read those. */
export const askedKey = (ask: string): string => createHash("sha256").update(ask).digest("hex").slice(0, 32);
/** A page's name for a question it sends: long enough that nobody guesses it. */
export const isAsk = (x: unknown): x is string => typeof x === "string" && /^[\w-]{20,64}$/.test(x);

/** What an AI is told of an answer before it beside its words (`recap`): which tools ran, how often, and that it wasn't whole. So nothing is done twice. */
export function didOf(x: { tools?: readonly string[]; ended?: string }): string {
  const n = new Map<string, number>();
  for (const t of x.tools ?? []) n.set(t, (n.get(t) ?? 0) + 1);
  const names = [...n].slice(-12).map(([t, k]) => (k > 1 ? `${t} ×${k}` : t)), line = (s: string, most: number) => s.replace(/\s+/g, " ").slice(0, most);
  return `${names.length ? ` [tools it ran: ${line(names.join(", "), 300)}]` : ""}${x.ended !== undefined ? ` [not whole: ${line(x.ended, 160)}${names.length ? " Look at what is there before you do any of it again." : ""}]` : ""}`;
}

export interface Turn {
  id: string;
  /** Who asked: the name, and which person of the name where people sign in. */
  person: string;
  who: string | undefined;
  /** The connection whose chat it is now. */
  window: string;
  /** The other connections that show it. */
  readers: Set<string>;
  /** The chat it belongs to. */
  chat: { id: string; dir?: string; fresh?: boolean };
  /** Where it was asked (placeKey), for a page that comes with nothing chosen. */
  place: string | undefined;
  question: string;
  /** When it was asked. */
  at?: string;
  /** The AI it was put to with an @, as it was called (Q0450). */
  called?: string;
  calledAi?: AiChoice;
  /** In a message that calls several: how many answered before it. */
  follows?: number;
  /** What was shown with it: the pictures themselves while it runs, then where they are. */
  attachments: ChatAttachment[];
  saved?: SavedAttachment[];
  asked: string | undefined;
  events: ChatEvent[];
  size: number;
  running: boolean;
  /** Why it isn't whole. */
  why?: string;
  /** Its exchange's time in the saved chat. */
  savedAt?: string;
  /** No page of its person was there when it ended, and none has shown it since. */
  unseen?: boolean;
  /** When it was over (ms). */
  over?: number;
}

/** The answers being given, and those that are over and wait for a page. In memory: the saved chat has the words. */
export class Turns {
  private readonly list = new Set<Turn>();
  private readonly keepMs: number;
  private readonly now: () => number;
  constructor(keepMs: number, now: () => number = Date.now) {
    this.keepMs = keepMs;
    this.now = now;
  }

  start(t: Omit<Turn, "id" | "readers" | "events" | "size" | "running">): Turn {
    // The next question in this window: what was over there has been seen.
    for (const x of this.list) if (!x.running && (x.window === t.window || (x.person === t.person && x.chat.id === t.chat.id))) this.list.delete(x);
    const turn: Turn = { ...t, id: randomUUID(), readers: new Set(), events: [], size: 0, running: true };
    this.list.add(turn);
    return turn;
  }

  /** What a page that comes later needs of an event. */
  record(t: Turn, e: ChatEvent): void {
    if (e.type === "done" || e.type === "mode" || e.type === "resume") return;
    const kept: ChatEvent = e.type === "tool_result" && e.text.length > RESULT_MAX ? { ...e, text: `${e.text.slice(0, RESULT_MAX)}\n… (cut here)` }
      : e.type === "tool_call" && (JSON.stringify(e.args) ?? "").length > RESULT_MAX ? { ...e, args: { note: "too long to show again" } } : e;
    t.events.push(kept);
    t.size += sizeOf(kept);
    for (let i = 0; t.size > TURN_MAX && i < t.events.length; i++) {
      const x = t.events[i]!;
      if (x.type !== "tool_result" || x.text === "…") continue;
      t.size -= sizeOf(x);
      t.events[i] = { ...x, text: "…" };
      t.size += sizeOf(t.events[i]!);
    }
  }

  /** It is over. `unseen`: no page was there. */
  end(t: Turn, unseen: boolean, saved?: SavedAttachment[]): void {
    t.running = false;
    t.over = this.now();
    if (unseen) t.unseen = true;
    t.attachments = saved ? [] : t.attachments.map(({ image: _i, file: _f, ...a }) => a);
    if (saved) t.saved = saved;
    this.tidy();
  }

  /** One that was over before this server started (AskedStore). */
  addOver(t: Turn): void {
    this.list.add(t);
    this.tidy();
  }

  private tidy(): void {
    const over = [...this.list].filter((t) => !t.running).sort((a, b) => a.over! - b.over!);
    for (const [i, t] of over.entries()) if (this.now() - t.over! >= this.keepMs || i < over.length - MOST_OVER) this.list.delete(t);
  }

  all(): Turn[] {
    this.tidy();
    return [...this.list];
  }
  running(): Turn[] {
    return [...this.list].filter((t) => t.running);
  }
  /** The answer being given in this window's chat. */
  of(window: string): Turn | undefined {
    return this.running().find((t) => t.window === window);
  }
  /** The one this window shows, its own or another page's. */
  shownIn(window: string): Turn | undefined {
    return this.of(window) ?? this.running().find((t) => t.readers.has(window));
  }
  forget(t: Turn): void {
    this.list.delete(t);
  }
  /** A page is gone. */
  left(window: string): void {
    for (const t of this.list) t.readers.delete(window);
  }
}
const sizeOf = (e: ChatEvent): number => (e.type === "text" || e.type === "info" || e.type === "error" ? e.text.length : e.type === "tool_result" ? e.text.length + 60 : e.type === "tool_call" ? (JSON.stringify(e.args) ?? "").length + 60 : 400);

/** A question on the disk while it is being answered. */
const Asked = z.object({
  schemaVersion: z.literal(1),
  kb: z.string(),
  pid: z.number().int(),
  at: z.string(),
  person: z.string(),
  who: z.string().optional(),
  model: z.string(),
  question: z.string(),
  asked: z.string().optional(),
  /** Of a message that calls several AIs (Q0450): how many answered before, and the names of those still to come. */
  follows: z.number().int().optional(),
  next: z.array(z.string()).optional(),
  /** The chat's folder in the knowledge base, and the chat. */
  dir: z.string(),
  chat: z.string(),
  /** What the exchange says of where it was asked. */
  app: z.string().optional(),
  design: z.string().optional(),
  item: z.string().optional(),
  place: z.string().optional(),
  window: z.string().optional(),
  cell: z.string().optional(),
});
export type Asked = z.infer<typeof Asked>;

/**
 * The questions being answered now, a file each in the settings folder (`chat-answering/<id>.json`, schemaVersion 1, read by its owner only),
 * away again with the answer. One that is there when no server works on it was cut off: its chat then says so.
 * Several servers may share the folder (a trial beside one's own), so each takes only its knowledge base's.
 */
export class AskedStore {
  private readonly dir: string;
  constructor(configDir: string) {
    this.dir = join(configDir, "chat-answering");
  }
  put(id: string, a: Omit<Asked, "schemaVersion" | "pid">): void {
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(join(this.dir, `${id}.json`), `${JSON.stringify({ schemaVersion: 1, pid: process.pid, ...a } satisfies Asked)}\n`, { mode: 0o600 });
  }
  done(id: string): void {
    rmSync(join(this.dir, `${id}.json`), { force: true });
    try {
      rmdirSync(this.dir); // with the last one
    } catch { /* others are being answered */ }
  }
  /** Their account is deleted (Q0400): questions of theirs that were cut off and that nobody came back for. */
  forget(who: Named): void {
    for (const n of existsSync(this.dir) ? readdirSync(this.dir).filter((x) => x.endsWith(".json")) : []) {
      try {
        const a = Asked.parse(JSON.parse(readFileSync(join(this.dir, n), "utf8")));
        if (isOf({ by: a.person, person: a.who }, who)) this.done(n.slice(0, -5));
      } catch { /* half written, or a newer Qixi's */ }
    }
  }
  /** Those of this knowledge base that nobody answers any more. `mine`: the ones this server is answering. */
  cutOff(kb: string, mine: (id: string) => boolean, alive: (pid: number) => boolean = isRunning): { id: string; asked: Asked }[] {
    let names: string[];
    try {
      names = readdirSync(this.dir);
    } catch {
      return [];
    }
    return names.filter((n) => n.endsWith(".json")).flatMap((n) => {
      const id = n.slice(0, -5);
      try {
        const a = Asked.parse(JSON.parse(readFileSync(join(this.dir, n), "utf8")));
        // A number is given again: after a day it is another program's.
        return a.kb !== kb || mine(id) || (a.pid !== process.pid && alive(a.pid) && Date.now() - Date.parse(a.at) < 86_400_000) ? [] : [{ id, asked: a }];
      } catch {
        return []; // half written, or a newer Qixi's
      }
    }).sort((x, y) => (x.asked.at < y.asked.at ? -1 : 1));
  }
}
const isRunning = (pid: number): boolean => {
  try {
    process.kill(pid, 0); // asks only
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};
