/**
 * The chat's conversation, kept outside the panel so closing and reopening it keeps the conversation
 * (Zhinü D0025, D0074, D0144; shared in batch 9, D0227). One store per app: what is said, what waits to
 * go with the next message (ink, images), whether an answer is coming.
 */
import type { ChatAttachment, ChatEvent, PermissionAnswer, PermissionRequest, SavedAttachment } from "@zhinu/core";
import { type ChatKept, keepChat } from "./chat-kept.ts";
import { boxText } from "./box-text.ts";
import { preparePdf, prepareImage } from "./images.ts";

/** An attachment as the chat shows it: a thumbnail (data URL now, or a saved file to fetch) and its words. */
export type ShownAttachment = { title?: string; text?: string; src?: string; saved?: string; id?: string; own?: boolean };

export type ChatItem =
  | { kind: "user"; text: string; attachments?: ShownAttachment[] }
  /** `actions`: buttons under a command's answer, drawn by the app (`renderActions`). */
  | { kind: "text"; text: string; actions?: unknown[] }
  | { kind: "tool"; id: string; name: string; args: unknown; result?: { text: string; isError: boolean } }
  | { kind: "info" | "error"; text: string; actions?: unknown[]; /** Another model that goes on with this chat, at one tap (Qixi Q0210). */ goOn?: { model: string; name: string } }
  /** A line across the transcript: the person moved to another design or item while the chat went on (D0447). */
  | { kind: "divider"; text: string }
  /**
   * Claude Code asks (Qixi Q0015): a card with Allow, Allow for this chat, Always for this folder, Deny. `answered`: the
   * first answer (from any window), or "cancelled" when Claude Code took it back.
   */
  | { kind: "permission"; request: PermissionRequest; answered?: PermissionAnswer | "cancelled"; by?: string }
  /** Something only the app draws (Zhinü: a live card, D0148; the phone's QR code, D0145). */
  | { kind: "custom"; type: string; data: unknown };

export const shownOf = (a: ChatAttachment): ShownAttachment => ({ ...(a.title ? { title: a.title } : {}), ...(a.text ? { text: a.text } : {}), ...(a.image ? { src: `data:${a.image.mediaType};base64,${a.image.data}` } : {}), ...(a.id ? { id: a.id } : {}), ...(a.kind === "image" ? { own: true } : {}) });
export const shownSaved = (a: SavedAttachment): ShownAttachment => ({ ...(a.title ? { title: a.title } : {}), ...(a.text ? { text: a.text } : {}), ...(a.image ? { saved: a.image } : {}), ...(a.id ? { id: a.id } : {}), ...(a.kind === "image" ? { own: true } : {}) });

/** `key`: what was open when it was written (the app's `historyKey`). `held`: it goes only when the person sends it; `why`. */
export interface Queued { text: string; key?: unknown; held?: boolean; why?: string }
const OTHER_OPEN = "Not sent: you wrote it with something else open.";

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
  queue(text: string, key?: unknown): void;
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
    queue(text, key) {
      store.queued = [...store.queued, { text, key }];
      store.set(store.items);
    },
    unqueue(at) {
      store.queued = store.queued.filter((_, i) => i !== at);
      store.set(store.items);
    },
    release(at, key) {
      store.queued = store.queued.map((q, i) => (i === at ? { text: q.text, key } : q));
      store.set(store.items);
    },
    takeQueued(key) {
      if (store.sendingQueued || store.running) return undefined;
      let next: string | undefined;
      const left: Queued[] = [];
      for (const q of store.queued) {
        // What was written before anything was open belongs to what opened first.
        const here = !q.key || q.key === key;
        if (next !== undefined || q.held) left.push(q);
        else if (here) next = q.text;
        else if (key) left.push({ ...q, held: true, why: OTHER_OPEN });
        else return undefined;
      }
      if (next === undefined && left.every((q, i) => q === store.queued[i])) return undefined;
      store.queued = left;
      store.sendingQueued = next !== undefined;
      store.queuedGoing = next;
      store.set(store.items);
      return next;
    },
    queuedDone() {
      store.sendingQueued = false;
      store.queuedGoing = undefined;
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
      const items = [...store.items];
      if (e.type === "text") items.push({ kind: "text", text: e.text });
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
      store.set(items, e.type === "done" ? false : store.running);
    },
    attach(a) {
      store.pending = [...store.pending.slice(-7), a];
      store.set(store.items);
    },
    attachInk(list) {
      const now = new Set(list.flatMap((a) => a.overlays ?? []));
      store.pending = [...store.pending.filter((a) => !a.overlays?.some((x) => now.has(x))), ...list].slice(-8);
      store.set(store.items);
    },
    reading: 0,
    async addImages(files, src) {
      store.reading++;
      for (const f of files.slice(0, 8)) {
        try {
          const isPdf = f.type === "application/pdf" || /\.pdf$/i.test((f as File).name ?? "");
          const p = isPdf ? await preparePdf(f as File, src) : await prepareImage(f, src, (f as File).name);
          if (p.gps) store.removedGps.set(p.attachment, p.gps);
          store.pending = [...store.pending, p.attachment].slice(-8);
          store.set(store.items);
          if (p.attachment.codes?.length) o.onCodes?.(p.attachment.codes);
        } catch (e) {
          store.set([...store.items, { kind: "error", text: `Couldn't read that file: ${(e as Error).message}` }]);
        }
      }
      store.reading--;
    },
  };
  // Also while no chat is drawn.
  store.kept = keepChat(store);
  return store;
}

const GO_ON = "Go on where you stopped: ";
/**
 * What another model is told when it goes on (Qixi Q0210): the request, and that part of it may be done. Also when the
 * model that was to go on did nothing: what the one before it drew still stands, and the bare request would draw it twice.
 */
export function goOnWords(items: readonly ChatItem[]): string {
  const at = items.findLastIndex((x) => x.kind === "user"), asked = items[at];
  const text = asked?.kind === "user" ? asked.text : "", words = text.startsWith(GO_ON) ? text.slice(GO_ON.length) : text;
  const begun = text.startsWith(GO_ON) || items.slice(at + 1).some((x) => x.kind === "tool" || x.kind === "text");
  return !words ? "Go on where you stopped." : begun ? GO_ON + words : words;
}
