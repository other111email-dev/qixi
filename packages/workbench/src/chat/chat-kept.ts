/**
 * What waits in the chat's boxes when the page loads itself again (Zhinü D0534, Qixi Q0126): the words in one's own box and
 * in the rooms', messages that weren't sent, photos and files, and where the person was. The words are in the tab's storage
 * (sessionStorage), as unsaved programs are (code/drafts.ts): a second after the last key and when the page goes. Photos and
 * files are too big for that: they are put into the browser's database (IndexedDB) for the reload only, and taken out again.
 * For the same person, app and knowledge base; put back once, gone when sent or emptied. What was on its way comes back
 * with a line that says so, and is never sent by itself. What can't be kept holds the page.
 */
import type { ChatAttachment } from "@zhinu/core";
import { kbPrefix } from "@zhinu/core/kb-address";
import { keepOverReload } from "../reconnect.ts";
import { type PhoneBack, phoneNow, phoneSide } from "../shell/phone-side.ts";
import { boxText } from "./box-text.ts";
import type { ChatItem, ChatStore } from "./chat-store.ts";
import type { Attached } from "./rooms/files.ts";
import { roomBoxes } from "./rooms/room-box.ts";

/** Characters of words, and of photos and files (as text), that are kept. More holds the page. Choices: a tab's storage takes about 5 million characters in all. */
export const MOST_WORDS = 1_000_000, MOST_FILES = 60_000_000;
/** Photos of a tab that was closed before it came back are forgotten after this long. */
const OLD_MS = 86_400_000;
const COPY_MS = 1000;
export const MAYBE_SENT = "The page was loaded again while this message was on its way, so it may have been sent or not.";
const FILES_LOST = "The photos and files that waited here couldn't be kept while the page was loaded again. Add them again.";

/** What an app keeps beside the words (Zhinü: what the reference chips in them stand for). */
export interface KeptExtra { get(): unknown[]; set(list: unknown[]): void }
export interface ChatKept {
  /** The page is connected as `who`: what waited for them comes back. Someone else on this tab doesn't get it. */
  bringBack(who: string, app: string, extra?: KeptExtra): void;
}
interface Words {
  text?: string;
  /** What was said of it: not sent, and why. */
  line?: string;
  unsent?: { kind: "user" | "error"; text: string }[];
  rooms?: Record<string, { text: string; err?: string }>;
  extra?: unknown[];
  /** Where its photos and files are. */
  files?: string;
  /** Where the person was, for the page's own reload. */
  at?: { room?: string; side: "shared" | "me"; phone?: PhoneBack };
}
interface Files {
  key: string;
  who: string;
  at: number;
  mine: { a: ChatAttachment; gps?: { lat: number; lon: number; keep?: boolean } }[];
  rooms: Record<string, Attached[]>;
}

export function keepChat(store: ChatStore): ChatKept {
  let name: string | undefined, extra: KeptExtra | undefined;
  let leaving = false, bringing = false, later: ReturnType<typeof setTimeout> | undefined;
  /** The files as they were last put away, and whether that is done. */
  let put: { of: unknown[]; key: string; is: "going" | "there" | "no" } | undefined;

  /** The files that wait, by identity: every change of a list is a new one. */
  const lists = (): unknown[] => [store.pending, ...store.pending.map((a) => store.removedGps.get(a)?.keep), ...[...roomBoxes.all().values()].map((b) => b.files)];
  const anyFiles = () => store.pending.length > 0 || [...roomBoxes.all().values()].some((b) => b.files.length > 0);
  const sameFiles = () => {
    const now = lists();
    return !!put && put.of.length === now.length && put.of.every((x, i) => x === now[i]);
  };
  const forget = () => {
    const old = put;
    if (old && old.is !== "no") void inFiles("readwrite", (s) => s.delete(old.key)).catch(() => undefined);
    put = undefined;
  };
  const putAway = () => {
    const key = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
    const it: NonNullable<typeof put> = (put = { of: lists(), key, is: "going" });
    const f: Files = {
      key, who: name!, at: Date.now(),
      mine: store.pending.map((a) => ({ a, ...(store.removedGps.has(a) ? { gps: store.removedGps.get(a)! } : {}) })),
      rooms: Object.fromEntries([...roomBoxes.all()].flatMap(([id, b]) => (b.files.length ? [[id, b.files]] : []))),
    };
    let size = 0;
    for (const x of f.mine) size += (x.a.image?.data.length ?? 0) + (x.a.text?.length ?? 0);
    for (const l of Object.values(f.rooms)) for (const x of l) size += x.data.length;
    if (size > MOST_FILES) return void (it.is = "no");
    inFiles("readwrite", (s) => s.put(f)).then(() => (it.is = "there"), () => (it.is = "no"));
  };

  const words = (go: boolean): Words => {
    const w: Words = {}, text = boxText.get();
    if (text.trim()) {
      w.text = text;
      const line = boxText.sending() ? MAYBE_SENT : store.notSent?.kind === "error" && store.items.includes(store.notSent) ? store.notSent.text : undefined;
      if (line) w.line = line;
      const more = extra?.get();
      if (more?.length) w.extra = more;
    }
    const unsent = store.items.flatMap((x) => (store.unsent.has(x) && (x.kind === "user" || x.kind === "error") ? [{ kind: x.kind, text: x.text }] : []));
    if (unsent.length) w.unsent = unsent;
    const rooms = [...roomBoxes.all()].flatMap(([id, b]) => {
      const err = b.busy ? MAYBE_SENT : b.err;
      return b.text.trim() ? [[id, { text: b.text, ...(err ? { err } : {}) }] as const] : [];
    });
    if (rooms.length) w.rooms = Object.fromEntries(rooms);
    if (go) {
      if (put?.is === "there") w.files = put.key;
      const room = store.place.room?.id, phone = phoneNow();
      if (room !== undefined || phone) w.at = { ...(room !== undefined ? { room } : {}), side: store.place.side, ...(phone ? { phone } : {}) };
    }
    return w;
  };
  /** False when they don't fit. Before `bringBack` nothing is known of the person, and what the last page kept must stay. */
  const stored = (go = false): boolean => {
    clearTimeout(later);
    const w = words(go), nothing = !w.text && !w.unsent && !w.rooms && !anyFiles();
    if (name === undefined) return nothing;
    try {
      const s = JSON.stringify(w);
      if (s === "{}") sessionStorage.removeItem(name);
      else if (s.length > MOST_WORDS) return false;
      else sessionStorage.setItem(name, s);
      return true;
    } catch {
      return nothing; // full, or a private window
    }
  };

  /** On its way, or emptied: at once, so that it isn't offered again as if nothing had happened. */
  const state = () => `${boxText.sending()} ${!boxText.get().trim()} ${[...roomBoxes.all()].map(([id, b]) => `${id} ${b.busy} ${!b.text.trim()}`)} ${store.items.filter((x) => store.unsent.has(x)).length}`;
  let was = state();
  const changed = () => {
    if (leaving || bringing || name === undefined) return;
    if (put && !sameFiles()) forget(); // sent, or taken out
    const now = state();
    if (now !== was) stored();
    else {
      clearTimeout(later);
      later = setTimeout(() => void (!leaving && stored()), COPY_MS);
    }
    was = now;
  };
  boxText.subscribe(changed);
  roomBoxes.subscribe(changed);
  store.subscribe(changed);
  keepOverReload({
    keep() {
      // Queued ones go by themselves once an answer ends: the person decides. A photo of an unsent message is only a picture in the talk by now.
      if (store.queued.length || store.items.some((x) => store.unsent.has(x) && x.kind === "user" && x.attachments?.length)) return false;
      if (bringing || store.reading || boxText.sending() || store.sendingQueued || [...roomBoxes.all().values()].some((b) => b.busy || b.reading)) return "wait";
      if (name !== undefined && anyFiles()) {
        if (!sameFiles()) {
          forget();
          putAway();
        }
        if (put!.is !== "there") return put!.is === "going" && "wait";
      }
      return stored();
    },
    leave: () => (stored(true), (leaving = true)),
  });
  // Any reload, and a phone that ends the page.
  if (typeof window !== "undefined") window.addEventListener("pagehide", () => void (!leaving && stored()));

  const bringFiles = async (key: string) => {
    bringing = true;
    let f: Files | undefined;
    try {
      f = await inFiles<Files>("readonly", (s) => s.get(key));
    } catch { /* said below */ }
    if (!f || f.who !== name) store.set([...store.items, { kind: "error", text: FILES_LOST }]);
    else {
      for (const x of f.mine) if (x.gps) store.removedGps.set(x.a, x.gps);
      const mine = [...f.mine.map((x) => x.a), ...store.pending];
      store.seen.pending = mine.length; // nothing new: the room that is open stays open
      store.pending = mine;
      store.set(store.items);
      for (const [id, files] of Object.entries(f.rooms)) roomBoxes.set(id, (b) => ({ files: [...files, ...b.files] }));
    }
    bringing = false;
    // Until the next time it is needed; and what a closed tab left behind.
    void inFiles("readwrite", (s) => s.delete(key)).catch(() => undefined);
    changed();
  };

  return {
    bringBack(me, app, more) {
      const at = `qixi.chat:${app}${kbPrefix()}:${me}`;
      if (at === name) return;
      name = at;
      extra = more;
      const had = read(at);
      if (had.extra?.length) extra?.set(had.extra);
      if (had.text) boxText.set((t) => (t.trim() ? `${had.text}\n${t}` : had.text!)); // typed before the page was connected
      const items: ChatItem[] = (had.unsent ?? []).map((x) => ({ kind: x.kind, text: x.text }));
      for (const x of items) store.unsent.add(x);
      if (had.text && had.line) items.push((store.notSent = { kind: "error", text: had.line }));
      for (const [id, b] of Object.entries(had.rooms ?? {})) roomBoxes.set(id, (x) => ({ text: x.text.trim() ? `${b.text}\n${x.text}` : b.text, err: b.err }));
      if (had.at) {
        store.goTo({ side: had.at.side, ...(had.at.room !== undefined ? { room: { id: had.at.room } } : {}) });
        if (had.at.phone) phoneSide.bringBack(had.at.phone);
      }
      if (items.length) store.set([...store.items, ...items]);
      was = state();
      if (had.files) void bringFiles(had.files);
      else stored();
      void inFiles("readwrite", (s) => {
        const c = s.openCursor();
        c.onsuccess = () => {
          if (!c.result) return;
          if (!((c.result.value as Files).at > Date.now() - OLD_MS)) c.result.delete();
          c.result.continue();
        };
      }, true).catch(() => undefined);
    },
  };
}

function read(name: string): Words {
  try {
    const w = JSON.parse(sessionStorage.getItem(name) ?? "{}") as unknown;
    return w && typeof w === "object" ? (w as Words) : {};
  } catch {
    return {}; // not ours to read
  }
}

const DB = "qixi-chat", FILES = "files";
/** One step in the browser's database, done when it is on the disk. `ifThere`: not worth making the database for. */
async function inFiles<T = unknown>(mode: IDBTransactionMode, go: (s: IDBObjectStore) => IDBRequest | void, ifThere = false): Promise<T | undefined> {
  if (ifThere && !(await indexedDB.databases?.())?.some((d) => d.name === DB)) return undefined;
  const db = await new Promise<IDBDatabase>((ok, no) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => void r.result.createObjectStore(FILES, { keyPath: "key" });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
  try {
    return await new Promise<T | undefined>((ok, no) => {
      const t = db.transaction(FILES, mode), r = go(t.objectStore(FILES));
      t.oncomplete = () => ok(r ? (r.result as T) : undefined);
      t.onerror = t.onabort = () => no(t.error);
    });
  } finally {
    db.close();
  }
}
