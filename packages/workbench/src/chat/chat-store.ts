/**
 * The chat's conversation, kept outside the panel so closing and reopening it keeps the conversation
 * (Zhinü D0025, D0074, D0144; shared in batch 9, D0227). One store per app: what is said, what waits to
 * go with the next message (ink, images), whether an answer is coming.
 */
import type { AiChoice, ChatAttachment, ChatEvent, PermissionAnswer, PermissionRequest, SavedAttachment, ToProgram } from "@zhinu/core";
import { type ChatKept, keepChat } from "./chat-kept.ts";
import type { CallTo } from "./at-call.ts";
import { boxText } from "./box-text.ts";
import type { Video } from "../media/lens.ts";
import { preparePdf, prepareImage, prepareVideo } from "./images.ts";

/** What the button under an answer that isn't whole sends. */
export interface Again { text: string; files?: true; begun?: true; /** The AI that was called, by its name (Q0450). */ called?: string; /** Which one that is: its name may be another's later. */ ai?: AiChoice }

/** An attachment as the chat shows it: a thumbnail (data URL now, or a saved file to fetch) and its words. */
export type ShownAttachment = { title?: string; text?: string; src?: string; saved?: string; id?: string; own?: boolean; /** The video whose pictures these are (Q0390): here, or saved. */ film?: string; filmSaved?: string };

export type ChatItem =
  /** `called`: the AI it was put to with an @ (Q0450); `ai`: which one that is. `follows`: the same question, now to the next AI that it called. */
  | { kind: "user"; text: string; called?: string; ai?: AiChoice; follows?: true; attachments?: ShownAttachment[]; /** When it was written. */ at?: string; /** Of one from before Qixi kept that: a time of the same talk, for its day alone. */ day?: string }
  /** To oneself: no AI got it. */
  /** `to`: it went to a program of the person's own (Q0490), and what became of it. */
  | { kind: "note"; text: string; attachments?: ShownAttachment[]; to?: ToProgram; at?: string }
  /** That program's answer; `of`: how the message began that it answers. */
  | { kind: "program"; text: string; name: string; call: string; of: string; at?: string }
  /** `actions`: buttons under a command's answer, drawn by the app (`renderActions`). */
  /** `by`: who wrote it, as the saved chat keeps it (`ChatExchange.model`); nobody: Qixi itself; "": not said yet. */
  /** `at`: when the answer was over; its last words have it. */
  | { kind: "text"; text: string; actions?: unknown[]; by?: string; at?: string }
  | { kind: "tool"; id: string; name: string; args: unknown; result?: { text: string; isError: boolean } }
  /** `again`: the question to ask again, when the answer isn't whole (Qixi Q0250). `files`: pictures went with it, which it doesn't have any more. `begun`: part of it may be done, so it goes on instead. */
  | { kind: "info" | "error"; text: string; actions?: unknown[]; again?: Again; /** Also in a phone's small talk, which leaves plain notes out. */ shown?: true; /** Another model that goes on with this chat, at one tap (Qixi Q0210). */ goOn?: { model: string; name: string } }
  /** A line across the transcript: the person moved to another design or item while the chat went on (D0447). */
  | { kind: "divider"; text: string }
  /**
   * Claude Code asks (Qixi Q0015): a card with Allow, Allow for this chat, Always for this folder, Deny. `answered`: the
   * first answer (from any window), or "cancelled" when Claude Code took it back.
   */
  | { kind: "permission"; request: PermissionRequest; answered?: PermissionAnswer | "cancelled"; by?: string }
  /** Something only the app draws (Zhinü: a live card, D0148; the phone's QR code, D0145). */
  | { kind: "custom"; type: string; data: unknown };

export const shownOf = (a: ChatAttachment): ShownAttachment => ({ ...(a.title ? { title: a.title } : {}), ...(a.text ? { text: a.text } : {}), ...(a.image ? { src: `data:${a.image.mediaType};base64,${a.image.data}` } : {}), ...(a.video ? { film: `data:${a.video.mediaType};base64,${a.video.data}` } : {}), ...(a.id ? { id: a.id } : {}), ...(a.kind === "image" ? { own: true } : {}) });
export const shownSaved = (a: SavedAttachment): ShownAttachment => ({ ...(a.title ? { title: a.title } : {}), ...(a.text ? { text: a.text } : {}), ...(a.image ? { saved: a.image } : {}), ...(a.video ? { filmSaved: a.video } : {}), ...(a.id ? { id: a.id } : {}), ...(a.kind === "image" ? { own: true } : {}) });

/** `key`: what was open when it was written (the app's `historyKey`). `held`: it goes only when the person sends it; `why`. */
export interface Queued { text: string; key?: unknown; held?: boolean; why?: string; /** The AI it is for (Q0450). */ to?: CallTo }
const OTHER_OPEN = "Not sent: you wrote it with something else open.";

export interface AskedNow { id: string; raw: string; text: string; files: number; there?: true }
/** A name nobody can guess. Also where the page has no crypto.randomUUID (a phone on the Wi-Fi without HTTPS). */
export const newAsk = (): string => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");

/** Its answer is there: only the name is kept, by which the page finds this talk when it is loaded again; not the words. */
export const answered = (a: AskedNow): AskedNow => ({ id: a.id, raw: "", text: "", files: 0, there: true });

/** A question in the talk. The next AI's of a message that calls several is that message again: with what went with it, and not shown twice. */
export function askedItem(text: string, x: { called?: string; calledAi?: AiChoice; follows?: number; at?: string; day?: string }, files: readonly ShownAttachment[], before: readonly ChatItem[]): ChatItem {
  const first = x.follows ? before.findLast((i) => i.kind === "user") : undefined, had = first?.kind === "user" ? first.attachments : files;
  return { kind: "user", text, ...(x.called !== undefined ? { called: x.called } : {}), ...(x.calledAi ? { ai: x.calledAi } : {}), ...(first ? { follows: true as const } : x.at ? { at: x.at } : x.day ? { day: x.day } : {}), ...(had?.length ? { attachments: [...had] } : {}) };
}

/** The talk with one more event of an answer in it. */
const begins = (s: string): string => { const l = s.replace(/\s+/g, " ").trim(); return l.length > 60 ? `${l.slice(0, 59)}…` : l; };
/** An answer of a program of the person's own, under the message it answers (Q0490). */
export const programItem = (items: readonly ChatItem[], call: string, a: { name: string; text: string }, at?: string): ChatItem => {
  const q = items.find((x) => x.kind === "note" && x.to?.call === call);
  return { kind: "program", text: a.text, name: a.name, call, of: q?.kind === "note" ? begins(q.text) : "", ...(at ? { at } : {}) };
};
/** What became of a call of such a program. */
export function withProgram(before: readonly ChatItem[], e: Extract<ChatEvent, { type: "program" }>, running: boolean): ChatItem[] {
  const items = before.map((x): ChatItem => {
    if (x.kind !== "note" || x.to?.call !== e.call) return x;
    const { to, ...note } = x;
    return e.state === "back" && !to.with?.length ? note : { ...note, to: { ...to, state: e.state } };
  });
  if (!e.answer || items.some((x) => x.kind === "program" && x.call === e.call)) return items;
  // Not into the middle of an answer that is being written: before its question, where the saved chat has it too.
  const at = running ? items.findLastIndex((x) => x.kind === "user" && !x.follows) : -1;
  // To the question that is being answered itself (Q0510): under the lines that say whom it went to.
  const to = items.findIndex((x) => x.kind === "note" && x.to?.call === e.call);
  const under = at >= 0 && to > at ? items.findLastIndex((x) => x.kind === "note" && x.to?.beside === "question") + 1 : at;
  items.splice(at < 0 ? items.length : under, 0, programItem(items, e.call, e.answer, new Date().toISOString()));
  return items;
}

/** The answer is over: its last words get the time, as the saved chat has it. A "/" command's answer, which no AI wrote (no `by`), has its own. */
function withTime(items: ChatItem[], at = new Date().toISOString()): ChatItem[] {
  const i = items.findLastIndex((x) => x.kind === "text" && x.by !== undefined), x = items[i];
  return x?.kind === "text" && !x.at ? items.with(i, { ...x, at }) : items;
}

function withEvent(before: ChatItem[], e: ChatEvent): ChatItem[] {
  const items = [...before];
  // An AI's words wait for a name (""); Qixi's own, the answer to a "/" command between them, have none to wait for.
  // The message went to programs of their own too (Q0510): once, also for a page that has it from the saved chat.
  if (e.type === "called") {
    const q = items.findLast((x) => x.kind === "user"), text = q?.kind === "user" ? q.text : "";
    items.push(...e.to.filter((t) => !items.some((x) => x.kind === "note" && x.to?.call === t.call)).map((to): ChatItem => ({ kind: "note", text, to })));
  } else if (e.type === "text") items.push({ kind: "text", text: e.text, by: "" });
  else if (e.type === "by") return items.map((x) => (x.kind === "text" && x.by === "" ? { ...x, by: e.model } : x));
  else if (e.type === "tool_call") items.push({ kind: "tool", id: e.id, name: e.name, args: e.args });
  else if (e.type === "tool_result") {
    const i = items.findLastIndex((x) => x.kind === "tool" && x.id === e.id);
    if (i >= 0) items[i] = { ...(items[i] as Extract<ChatItem, { kind: "tool" }>), result: { text: e.text, isError: e.isError } };
  } else if (e.type === "info" && e.actions?.length) items.push({ kind: "info", text: e.text, actions: e.actions });
  else if (e.type === "error" && e.goOn) items.push({ kind: "error", text: e.text, goOn: e.goOn });
  else if (e.type === "info" || e.type === "error") items.push({ kind: e.type, text: e.text });
  else if (e.type === "permission") {
    if (!items.some((x) => x.kind === "permission" && x.request.id === e.request.id)) items.push({ kind: "permission", request: e.request });
  } else if (e.type === "permission_done") {
    const i = items.findIndex((x) => x.kind === "permission" && x.request.id === e.id);
    if (i >= 0) items[i] = { ...(items[i] as Extract<ChatItem, { kind: "permission" }>), answered: e.answer, ...(e.by ? { by: e.by } : {}) };
  }
  return items;
}
/** As core's (connect-protocol.ts; a test compares them): this file takes only types from there, so that it loads fast. */
export const PART_DONE = "Part of it may be done";
/** The request once more, or to go on with it: asked again after a tool has run, it could be done twice. */
export const againOf = (q: { text: string; files: boolean; called?: string | undefined; ai?: AiChoice | undefined }, tools: boolean, why: string): Again => ({ text: q.text, ...(q.called !== undefined ? { called: q.called } : {}), ...(q.ai ? { ai: q.ai } : {}), ...(q.files ? { files: true as const } : {}), ...(tools || why.includes(PART_DONE) || q.text.startsWith(GO_ON) ? { begun: true as const } : {}) });
/** An answer that ended on an error says how to ask again; not when another model goes on with it at one tap. */
function withAgain(items: ChatItem[]): ChatItem[] {
  const last = items.at(-1), at = items.findLastIndex((x) => x.kind === "user"), q = items[at];
  if (last?.kind !== "error" || last.again || last.goOn || q?.kind !== "user") return items;
  return [...items.slice(0, -1), { ...last, again: againOf({ text: q.text.replace(/^🎤 /, ""), files: !!q.attachments?.length, called: q.called, ai: q.ai }, items.slice(at).some((x) => x.kind === "tool"), last.text) }];
}

export interface ChatStore {
  items: ChatItem[];
  /** Attached to the next message (D0074). */
  pending: ChatAttachment[];
  running: boolean;
  /**
   * Messages queued while an answer runs (Ctrl+Enter, D0444), in order. Here and not in the chat's window, which is drawn
   * anew when the page changes between the computer's and the phone's layout (Q0126).
   */
  queued: readonly Queued[];
  queue(text: string, key?: unknown, to?: CallTo): void;
  unqueue(at: number): void;
  /** The person sends a held one after all: it goes with what is open now, at its place in the order. */
  release(at: number, key: unknown): void;
  /**
   * The next one to send, taken out; `key`: what is open now. One written while something else was open is held for the
   * person, and those after it go on; while nothing is open it waits. undefined: none, or not now. Nothing more is given until `queuedDone`, so each goes
   * once and in order, also while two chats are drawn.
   */
  takeQueued(key?: unknown): string | undefined;
  queuedDone(): void;
  /** One that was taken is on its way. */
  sendingQueued: boolean;
  queuedGoing?: string | undefined;
  /** Whom the one that was taken is for. */
  queuedTo?: CallTo | undefined;
  /** Messages that stand in the talk but were never sent, and aren't back in the box either; and the lines that say so. */
  unsent: WeakSet<ChatItem>;
  /** The line saying that the message still in the box wasn't sent; the next try takes it off. */
  notSent?: ChatItem | undefined;
  /** Lines that say what became of something over a reload, or of speech when the line went. */
  told: WeakSet<ChatItem>;
  /** Says what was lost; it is kept over reloads as well, until a message has gone (`wentOn`). */
  tell(text: string, running?: boolean): void;
  wentOn(): void;
  /** The items a saved chat, loaded over the talk, must not take away: what was never sent. */
  stays(): ChatItem[];
  /** What waited before the page was loaded again (chat-kept.ts). */
  kept: ChatKept;
  /** The shared room shown instead of the person's own chat, and the side of ☰ (Q0122). `room` is a new object each time one is opened. */
  place: { room?: { id: string } | undefined; side: "shared" | "me" };
  goTo(p: Partial<ChatStore["place"]>): void;
  /** What the chat has seen put into the person's own chat from elsewhere: how much waited, and which insert was the last. */
  seen: { pending: number; insert?: number };
  /**
   * The last question sent, by the name this page gave it (Qixi Q0250): the page that comes after a reload finds its answer by it. `raw`: as it stood
   * in the box, `text`: as it went, with `files` pictures or files. `there`: Qixi has it; until then nobody knows.
   */
  asked?: AskedNow | undefined;
  /** The last exchange of the saved chat that is shown: the same one with its steps takes its place. */
  lastSaved?: ChatItem[] | undefined;
  /** The question of an answer that came back (`resume`), and which answer: sent again, it takes its own place. */
  cameBack?: { id: string; at: ChatItem } | undefined;
  /** How long an answer goes on in Qixi without this page (ms), once it has said so. */
  goesOnMs?: number | undefined;
  /** Something was asked in this visit (the saved chat is then left alone). */
  sent: boolean;
  /** Counts Claude Code's mode being set from outside this chat (the session map, Qixi Q0087): the chat then reads it again. */
  modeSet: number;
  /** What was open when the chat shown was loaded or asked in (the app's `historyKey`, D0315). */
  historyKey?: unknown;
  /** Locations taken out of photos before sending (D0144), kept only if the person says so. */
  removedGps: WeakMap<ChatAttachment, { lat: number; lon: number; keep?: boolean }>;
  set(items: ChatItem[], running?: boolean): void;
  subscribe(f: () => void): () => void;
  /** Listen for the answer's events from this source (once per source; a new source is a new conversation). */
  connect(source: unknown, on: (fn: (e: ChatEvent) => void) => () => void): void;
  onEvent(e: ChatEvent): void;
  /** Attach something to the next message (D0074). */
  attach(a: ChatAttachment): void;
  /** Attach ink from several places at once (D0107); ink already waiting is replaced by its newer picture. */
  attachInk(list: ChatAttachment[]): void;
  /** Add the person's own images to the next message (D0144): scaled, codes read, EXIF location removed. */
  addImages(files: Blob[], source: NonNullable<ChatAttachment["source"]>): Promise<void>;
  /** A video from the camera (Q0390): its pictures on one sheet for the AI, and the video itself. */
  /** With these photos: all of it or nothing, and then why. `only`: in place of what waits. */
  addVideo(v: Video, photos: Blob[], only: boolean): Promise<string | undefined>;
  /** How many of these are being read. */
  reading: number;
}

export function createChatStore(o: { onCodes?: (codes: NonNullable<ChatAttachment["codes"]>) => void } = {}): ChatStore {
  const fns = new Set<() => void>();
  let source: unknown;
  let off: (() => void) | undefined;
  const store: ChatStore = {
    items: [],
    pending: [],
    running: false,
    queued: [],
    sendingQueued: false,
    queue(text, key, to) {
      store.queued = [...store.queued, { text, key, ...(to ? { to } : {}) }];
      store.set(store.items);
    },
    unqueue(at) {
      store.queued = store.queued.filter((_, i) => i !== at);
      store.set(store.items);
    },
    release(at, key) {
      store.queued = store.queued.map((q, i) => (i === at ? { text: q.text, key, ...(q.to ? { to: q.to } : {}) } : q));
      store.set(store.items);
    },
    takeQueued(key) {
      if (store.sendingQueued || store.running) return undefined;
      let next: string | undefined, to: CallTo | undefined;
      const left: Queued[] = [];
      for (const q of store.queued) {
        // What was written before anything was open belongs to what opened first.
        const here = !q.key || q.key === key;
        if (next !== undefined || q.held) left.push(q);
        else if (here) (next = q.text), (to = q.to);
        else if (key) left.push({ ...q, held: true, why: OTHER_OPEN });
        else return undefined;
      }
      if (next === undefined && left.every((q, i) => q === store.queued[i])) return undefined;
      store.queued = left;
      store.sendingQueued = next !== undefined;
      store.queuedGoing = next;
      store.queuedTo = to;
      store.set(store.items);
      return next;
    },
    queuedDone() {
      store.sendingQueued = false;
      store.queuedGoing = store.queuedTo = undefined;
      store.set(store.items);
    },
    unsent: new WeakSet(),
    told: new WeakSet(),
    tell(text, running) {
      const line: ChatItem = { kind: "error", text };
      store.told.add(line);
      store.unsent.add(line);
      store.set([...store.items, line], running);
    },
    wentOn() {
      const old = store.items.filter((x) => store.told.has(x) && store.unsent.delete(x));
      if (old.length) store.set(store.items);
    },
    stays: () => store.items.filter((x) => store.unsent.has(x) || store.told.has(x) || (x === store.notSent && (!!boxText.get().trim() || store.pending.length > 0))),
    kept: undefined as never, // below
    place: { side: "me" },
    goTo(p) {
      const next = { ...store.place, ...p };
      if (next.room === store.place.room && next.side === store.place.side) return;
      store.place = next;
      store.set(store.items);
    },
    seen: { pending: 0 },
    sent: false,
    modeSet: 0,
    removedGps: new WeakMap(),
    set(items, running) {
      store.items = items;
      if (running !== undefined) store.running = running;
      for (const f of fns) f();
    },
    subscribe(f) {
      fns.add(f);
      return () => void fns.delete(f);
    },
    connect(s, on) {
      if (source === s) return;
      off?.();
      // Another connection is another person, or another Qixi: nothing written for the one before goes there.
      if (source !== undefined) {
        store.queued = [];
        store.place = { side: "me" };
      }
      // A new connection is a new conversation on the server; what came over a reload is this person's still.
      const stays = source === undefined ? store.stays() : [];
      if (source !== undefined) store.asked = store.lastSaved = undefined;
      source = s;
      store.set(stays, false);
      off = on((e) => store.onEvent(e));
    },
    onEvent(e) {
      if (e.type === "mode") {
        store.modeSet++;
        store.set(store.items);
        return;
      }
      if (e.type === "program") return store.set(withProgram(store.items, e, store.running), store.running);
      if (e.type === "resume") {
        // An answer that went on while this page was away (Q0250): its question and all of it so far, once. Its cards may be here already.
        const cards = new Set(e.events.flatMap((x) => (x.type === "permission" ? [x.request.id] : [])));
        const shown = [...(e.saved?.map(shownSaved) ?? []), ...(e.attachments?.map(shownOf) ?? [])];
        // Lines of this very message, which the saved chat has before its question (Q0510), and what came to them: they go under it.
        const its = new Set(e.events.flatMap((x) => (x.type === "called" ? x.to.map((t) => t.call) : []))), loose = (x: ChatItem) => (x.kind === "note" && !!x.to && its.has(x.to.call)) || (x.kind === "program" && its.has(x.call));
        // A page that loads asks more than once: before it knows its cell, and after.
        const again = store.cameBack?.id === e.id ? store.items.indexOf(store.cameBack.at) : -1;
        const before = (again >= 0 ? store.items.slice(0, again) : store.items).filter((x) => !(x.kind === "permission" && cards.has(x.request.id)) && !(e.instead && store.lastSaved?.includes(x)) && !loose(x));
        const said = askedItem(e.question, e, shown, before);
        // The answer before it is over: one that isn't whole says how to ask again.
        const items = e.events.reduce(withEvent, [...(e.follows ? withAgain(store.running ? withTime(before) : before) : before), said, ...store.items.filter(loose)]);
        store.cameBack = { id: e.id, at: said };
        if (e.instead) store.lastSaved = undefined;
        // One its person stopped has no error to end on.
        if (e.ended !== undefined && items.at(-1)?.kind !== "error") items.push({ kind: "info", text: e.ended, again: againOf({ text: e.question, files: shown.length > 0, called: e.called, ai: e.calledAi }, e.events.some((x) => x.type === "tool_call"), e.ended) });
        store.set(e.running ? items : withAgain(e.over ? withTime(items, e.over) : items), e.running);
        return;
      }
      if (e.type === "done") {
        if (store.asked?.there) store.asked = answered(store.asked);
        store.set(store.running ? withAgain(withTime(store.items)) : store.items, false);
        return;
      }
      store.set(withEvent(store.items, e), store.running);
    },
    attach(a) {
      store.pending = [...store.pending.slice(-7), a];
      store.set(store.items);
    },
    attachInk(list) {
      const now = new Set(list.flatMap((a) => a.overlays ?? []));
      // What the person added never makes room for ink: ink that doesn't fit is left out, and that is said.
      let all = store.pending.filter((a) => !a.overlays?.some((x) => now.has(x))), left = 0;
      for (const a of list) if (tooMuch([...all, a])) left++; else all = [...all, a];
      store.pending = all;
      if (left) store.items = [...store.items, { kind: "info", text: `${left === 1 ? "A drawing" : `${left} drawings`} didn't fit into this message. Say so in the next one, and it can look at them.` }];
      store.set(store.items);
    },
    reading: 0,
    async addImages(files, src) {
      store.reading++;
      for (const f of files.slice(0, 8)) {
        try {
          const isPdf = f.type === "application/pdf" || /\.pdf$/i.test((f as File).name ?? "");
          const p = isPdf ? await preparePdf(f as File, src) : await prepareImage(f, src, (f as File).name);
          const why = tooMuch([...store.pending, p.attachment]);
          if (why) {
            store.set([...store.items, { kind: "error", text: `${p.attachment.title ?? "A file"} wasn't added. ${why} Send what waits first.` }]);
            continue;
          }
          if (p.gps) store.removedGps.set(p.attachment, p.gps);
          store.pending = [...store.pending, p.attachment];
          store.set(store.items);
          if (p.attachment.codes?.length) o.onCodes?.(p.attachment.codes);
        } catch (e) {
          store.set([...store.items, { kind: "error", text: `Couldn't read that file: ${(e as Error).message}` }]);
        }
      }
      store.reading--;
    },
    async addVideo(v, photos, only) {
      store.reading++;
      try {
        const list = [await prepareVideo(v)];
        for (const [i, p] of photos.entries()) list.push((await prepareImage(p, "camera", `Photo ${i + 1}`)).attachment);
        const now = only ? [] : store.pending, why = tooMuch([...now, ...list]);
        if (why) return why;
        store.pending = [...now, ...list];
        store.set(store.items);
        return undefined;
      } finally {
        store.reading--;
      }
    },
  };
  // Also while no chat is drawn.
  store.kept = keepChat(store);
  return store;
}

/** What goes with one message: so many things, and as sent so much. A server takes 16 MB at once from a person, words and all. One thing alone is measured by its own limit. */
export const TOGETHER = 8;
const TOGETHER_MOST = 15_000_000;
const sizeOf = (a: ChatAttachment): number => (a.image?.data.length ?? 0) + (a.video?.data.length ?? 0) + (a.file?.data.length ?? 0);
export function tooMuch(l: readonly ChatAttachment[]): string | undefined {
  if (l.length > TOGETHER) return `At most ${TOGETHER} things go with one message.`;
  return l.length > 1 && l.reduce((n, a) => n + sizeOf(a), 0) > TOGETHER_MOST ? "That is too large for one message." : undefined;
}

const GO_ON = "Go on where you stopped: ";
/** To go on with a request that may be begun. */
export const toGoOn = (asked: string): string => (!asked ? "Go on where you stopped." : asked.startsWith(GO_ON) ? asked : GO_ON + asked);
/**
 * What another model is told when it goes on (Qixi Q0210): the request, and that part of it may be done. Also when the
 * model that was to go on did nothing: what the one before it drew still stands, and the bare request would draw it twice.
 */
export function goOnWords(items: readonly ChatItem[]): string {
  const at = items.findLastIndex((x) => x.kind === "user"), asked = items[at];
  const text = asked?.kind === "user" ? asked.text : "", words = text.startsWith(GO_ON) ? text.slice(GO_ON.length) : text;
  const begun = text.startsWith(GO_ON) || items.slice(at + 1).some((x) => x.kind === "tool" || x.kind === "text");
  return begun || !words ? toGoOn(words) : words;
}
