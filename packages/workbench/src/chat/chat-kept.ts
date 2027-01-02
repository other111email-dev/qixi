/**
 * What waits in the chat's boxes when the page loads itself again (Zhinü D0534, Qixi Q0126): the words in one's own box and
 * in the rooms', messages that weren't sent, photos and files, and where the person was. The words are in the tab's storage
 * (sessionStorage), as unsaved programs are (code/drafts.ts): a second after the last key and when the page goes. Photos and
 * files are too big for that: they are put into the browser's database (IndexedDB) for the reload only, and taken out again.
 * For the same person, app and knowledge base; put back once, gone when sent or emptied, and when the device is signed out
 * (`forgetChats`). What was on its way comes back with a line that says so; that, and what was queued, is never sent by
 * itself. What can't be kept holds the page; when the person has it loaded again all the same, the next page says what is gone.
 */
import type { ChatAttachment } from "@zhinu/core";
import { kbPrefix } from "@zhinu/core/kb-address";
import { keepOverReload } from "../reconnect.ts";
import { type PhoneBack, phoneNow, phoneSide } from "../shell/phone-side.ts";
import type { CallTo } from "./at-call.ts";
import { boxText } from "./box-text.ts";
import type { AskedNow, ChatItem, ChatStore } from "./chat-store.ts";
import type { Attached } from "./rooms/files.ts";
import { roomBoxes } from "./rooms/room-box.ts";

/** Characters of words, and of photos and files (as text), that are kept. More holds the page. Choices: a tab's storage takes about 5 million characters in all. */
export const MOST_WORDS = 1_000_000, MOST_FILES = 60_000_000;
/** Photos of a tab that was closed before it came back are forgotten after this long. */
const OLD_MS = 86_400_000;
const COPY_MS = 1000;
export const MAYBE_SENT = "The page was loaded again while this message was on its way, so it may have been sent or not.";
/** The same without a reload. */
export const LINE_WENT = "The connection went before the answer came, so this message may have been sent or not.";
/** Qixi was asked, and never had it (Qixi Q0250). */
export const NOT_THERE = "Not sent: this message didn't reach Qixi. Send it again.";
const BEFORE_ITS_TURN = "Not sent: the page was loaded again before its turn.";
const FILES_LOST = "The photos and files that waited here couldn't be kept while the page was loaded again. Add them again.";

/** What an app keeps beside the words (Zhinü: what the reference chips in them stand for). */
export interface KeptExtra { get(): unknown[]; set(list: unknown[]): void }
export interface ChatKept {
  /** The page is connected as `who` (their id, where there is one: a name can be somebody else's later): what waited for them comes back. Someone else on this tab doesn't get it. */
  bringBack(who: string, app: string, extra?: KeptExtra): void;
  /** Whether the question that was on its way when the line went reached Qixi (Q0250): it leaves the box when it did; else it stays, and that is said. */
  arrived(yes: boolean): void;
}
interface Words {
  text?: string;
  /** Its filled-in @ was taken out (Q0450): it is a note, or calls another AI itself. */
  plain?: true;
  /** What was said of it: not sent, and why. */
  line?: string;
  unsent?: { kind: "user" | "error"; text: string; told?: true }[];
  rooms?: Record<string, { text: string; err?: string }>;
  queued?: { text: string; why: string; to?: CallTo }[];
  extra?: unknown[];
  /** The question that is being answered, or may be (Q0250). */
  asked?: AskedNow;
  /** Where its photos and files are. */
  files?: string;
  /** Some of them couldn't be put away. */
  lost?: true;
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

/** This device was signed out: nothing more is kept. */
let gone = false;
/** `ALL`: the names of what this tab keeps, of every app and knowledge base: a page in one can't list what the storage holds (kb-address.ts), and these names it can reach. */
const HERE = "qixi.chat:", ALL = "qixi.chats", OUT = "qixi.signedOut";
const all = (): string[] => {
  const l = JSON.parse(sessionStorage.getItem(ALL) ?? "[]") as unknown;
  return Array.isArray(l) ? l.filter((x): x is string => typeof x === "string" && x.startsWith(HERE)) : [];
};
/** `name` (it begins as `HERE` does) is kept in this tab from now: signing out takes it away. */
export function keptInTab(name: string): void {
  if (!all().includes(name)) sessionStorage.setItem(ALL, JSON.stringify([...all(), name]));
}
export const isSignedOut = (): boolean => gone;
function forgetHere(): void {
  gone = true;
  try {
    for (const k of [...all(), ALL]) sessionStorage.removeItem(k);
  } catch { /* a private window kept nothing */ }
}
/** Takes away all that is kept of the chat in this browser, in its other tabs too. Done when the disk is empty. */
export async function forgetChats(): Promise<void> {
  forgetHere();
  try {
    localStorage.setItem(OUT, String(Date.now())); // the other tabs hear it
  } catch { /* they keep theirs until they are closed */ }
  try {
    // Whole, of every knowledge base; where a browser can't list them, this page's own is emptied.
    if (!indexedDB.databases) return void (await inFiles("readwrite", (s) => s.clear()));
    await Promise.all((await indexedDB.databases()).filter(ours).map((d) => new Promise<void>((ok) => {
      const r = indexedDB.deleteDatabase(d.name!);
      r.onsuccess = r.onerror = () => ok();
    })));
  } catch { /* a private window kept nothing */ }
}

export function keepChat(store: ChatStore): ChatKept {
  let name: string | undefined, extra: KeptExtra | undefined;
  /** `going`: the page loads itself again now. The old one lives on until the new one answers, and somebody may type in it, so every change is kept at once. `bringing`: the files that are being taken out. */
  let going = false, bringing: string | undefined, later: ReturnType<typeof setTimeout> | undefined, stranger = false;
  /** The message on its way took photos with it: they are nowhere else until it has gone, or is back. */
  let took = false;
  /** So many of the files that are still being taken out had gone with a message that arrived. */
  let wentWith = 0;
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
      // Where a photo was taken only if the person chose to send it along: else it is nowhere but in this page.
      mine: store.pending.map((a) => ({ a, ...(store.removedGps.get(a)?.keep ? { gps: store.removedGps.get(a)! } : {}) })),
      rooms: Object.fromEntries([...roomBoxes.all()].flatMap(([id, b]) => (b.files.length ? [[id, b.files]] : []))),
    };
    let size = 0;
    for (const x of f.mine) size += (x.a.image?.data.length ?? 0) + (x.a.video?.data.length ?? 0) + (x.a.text?.length ?? 0);
    for (const l of Object.values(f.rooms)) for (const x of l) size += x.data.length;
    if (size > MOST_FILES) return void (it.is = "no");
    inFiles("readwrite", (s) => s.put(f)).then(() => (it.is = "there"), () => (it.is = "no"));
  };

  /** By now it is only a picture in the talk. */
  const unsentPicture = () => store.items.some((x) => store.unsent.has(x) && x.kind === "user" && !!x.attachments?.length);
  const words = (go: boolean): Words => {
    const w: Words = {}, text = boxText.get();
    const line = boxText.sending() ? MAYBE_SENT : store.notSent?.kind === "error" && store.items.includes(store.notSent) ? store.notSent.text : undefined;
    if (store.asked) w.asked = store.asked;
    // A photo can go without a word, and while it does it isn't in the box any more.
    if (line && (text.trim() || store.pending.length || boxText.sending())) w.line = line;
    if (text.trim()) {
      w.text = text;
      if (boxText.plain()) w.plain = true;
      const more = extra?.get();
      if (more?.length) w.extra = more;
    }
    const unsent = store.items.flatMap((x) => (store.unsent.has(x) && (x.kind === "user" || x.kind === "error") ? [{ kind: x.kind, text: x.text, ...(store.told.has(x) ? { told: true as const } : {}) }] : []));
    if (unsent.length) w.unsent = unsent;
    const rooms = [...roomBoxes.all()].flatMap(([id, b]) => {
      const err = b.busy ? MAYBE_SENT : b.err;
      return b.text.trim() || (err && b.files.length) ? [[id, { text: b.text, ...(err ? { err } : {}) }] as const] : [];
    });
    if (rooms.length) w.rooms = Object.fromEntries(rooms);
    const queued = [...(store.sendingQueued && store.queuedGoing !== undefined ? [{ text: store.queuedGoing, why: MAYBE_SENT, ...(store.queuedTo ? { to: store.queuedTo } : {}) }] : []), ...store.queued.map((q) => ({ text: q.text, why: q.why ?? BEFORE_ITS_TURN, ...(q.to ? { to: q.to } : {}) }))];
    if (queued.length) w.queued = queued;
    if (took && boxText.sending() && !store.pending.length) w.lost = true;
    // Until they are in the box they are only there.
    if (bringing !== undefined) w.files = bringing;
    if (go) {
      const files = anyFiles();
      // One still being written may get there: the next page looks, and says so if it didn't.
      const kept = files && bringing === undefined && put !== undefined && put.is !== "no" && sameFiles();
      if (kept) w.files = put!.key;
      if ((files && !kept) || unsentPicture()) w.lost = true;
      const room = store.place.room?.id, phone = phoneNow();
      if (room !== undefined || phone) w.at = { ...(room !== undefined ? { room } : {}), side: store.place.side, ...(phone ? { phone } : {}) };
    }
    return w;
  };
  /** False when they don't fit. Before `bringBack` nothing is known of the person, and what the last page kept must stay. */
  const stored = (go = false): boolean => {
    clearTimeout(later);
    const w = words(go), nothing = !w.text && !w.unsent && !w.rooms && !w.queued && !anyFiles();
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
  const state = () => `${boxText.sending()} ${!boxText.get().trim()} ${[...roomBoxes.all()].map(([id, b]) => `${id} ${b.busy} ${!b.text.trim()}`)} ${store.items.filter((x) => store.unsent.has(x)).length} ${store.queued.length} ${store.sendingQueued} ${store.asked?.id} ${store.asked?.there}`;
  let was = state();
  const changed = () => {
    took = boxText.sending() && (took || store.pending.length > 0);
    if (gone || bringing !== undefined || name === undefined) return;
    if (put && !sameFiles()) forget(); // sent, or taken out
    if (going && anyFiles() && !put) putAway();
    const now = state();
    if (going || now !== was) stored(going);
    else {
      clearTimeout(later);
      later = setTimeout(() => void (!gone && stored(going)), COPY_MS);
    }
    was = now;
  };
  boxText.subscribe(changed);
  roomBoxes.subscribe(changed);
  store.subscribe(changed);
  /** The page goes, whatever could be kept. */
  const leave = () => {
    if (gone) return;
    going = true;
    stored(true);
  };
  keepOverReload({
    keep() {
      if (gone) return true;
      if (bringing !== undefined || store.reading || boxText.sending() || store.sendingQueued || [...roomBoxes.all().values()].some((b) => b.busy || b.reading)) return "wait";
      if (name !== undefined && anyFiles()) {
        if (!sameFiles()) {
          forget();
          putAway();
        }
        if (put!.is === "going") return "wait";
        if (put!.is === "no") return stored() && false;
      }
      return stored() && !unsentPicture();
    },
    leave,
    lose: leave,
    loses() {
      if (gone) return undefined;
      const files = unsentPicture() || (anyFiles() && put?.is === "no" && sameFiles());
      return [...(stored() ? [] : ["what you wrote in the chat"]), ...(files ? ["the photos and files in the chat"] : [])].join(" and ") || undefined;
    },
  });
  if (typeof window !== "undefined") {
    // Any reload, and a phone that ends the page. (By the page's own, `leave` has just kept all: asked again now, a tablet's
    // page no longer says that it is one, and where the person was would be lost.)
    window.addEventListener("pagehide", () => void (!gone && !going && stored()));
    window.addEventListener("storage", (e) => e.key === OUT && forgetHere());
  }

  const say = (text: string): ChatItem => {
    const line: ChatItem = { kind: "error", text };
    store.told.add(line);
    return line;
  };
  const lone = (text: string): ChatItem => {
    const line = say(text);
    store.unsent.add(line);
    return line;
  };
  const bringFiles = async (key: string) => {
    bringing = key;
    let f: Files | undefined;
    try {
      f = await inFiles<Files>("readonly", (s) => s.get(key));
    } catch { /* said below */ }
    if (gone || stranger) return;
    const there = f?.who === name;
    if (!f || !there) store.tell(FILES_LOST);
    else {
      for (const x of f.mine) if (x.gps) store.removedGps.set(x.a, x.gps);
      const mine = [...f.mine.slice(wentWith).map((x) => x.a), ...store.pending];
      wentWith = 0;
      store.seen.pending = mine.length; // nothing new: the room that is open stays open
      store.pending = mine;
      store.set(store.items);
      for (const [id, files] of Object.entries(f.rooms)) roomBoxes.set(id, (b) => ({ files: [...files, ...b.files] }));
    }
    bringing = undefined;
    // In the box now: the tab forgets where they were, then they leave the disk, until the next time.
    stored(going);
    if (there) void inFiles("readwrite", (s) => s.delete(key)).catch(() => undefined);
    changed();
  };

  return {
    arrived(yes) {
      const a = store.asked;
      if (!a || a.there) return;
      const maybe = (x: ChatItem | undefined): x is Extract<ChatItem, { kind: "error" }> => x?.kind === "error" && (x.text === MAYBE_SENT || x.text === LINE_WENT);
      const boxed = maybe(store.notSent) && store.items.includes(store.notSent) ? store.notSent : undefined;
      if (yes) {
        store.asked = { ...a, there: true };
        let items = store.items;
        if (boxed) {
          items = items.filter((x) => x !== boxed);
          store.notSent = undefined;
          const t = boxText.get();
          if (t.startsWith(a.raw)) boxText.left(t.slice(a.raw.length).replace(/^\n/, ""));
          if (bringing !== undefined) wentWith = a.files;
          else store.pending = store.pending.slice(a.files);
          store.seen.pending = store.pending.length;
        }
        // One that didn't come from the box stands in the talk, with its line under it.
        const i = items.findLastIndex((x) => store.unsent.has(x) && x.kind === "user" && x.text.replace(/^🎤 /, "") === a.text);
        if (i >= 0) items = items.filter((x, k) => k !== i && !(k === i + 1 && maybe(x)));
        store.queued = store.queued.filter((q) => !(q.why === MAYBE_SENT && q.text === a.raw));
        store.set(items);
        return;
      }
      store.asked = undefined;
      store.queued = store.queued.map((q) => (q.why === MAYBE_SENT && q.text === a.raw ? { ...q, why: NOT_THERE } : q));
      store.set(store.items.map((x) => {
        if (!maybe(x)) return x;
        const line: ChatItem = { kind: "error", text: NOT_THERE };
        if (x === store.notSent) store.notSent = line;
        if (store.told.has(x)) store.told.add(line);
        if (store.unsent.has(x)) store.unsent.add(line);
        return line;
      }));
    },
    bringBack(me, app, more) {
      const at = `${HERE}${app}${kbPrefix()}:${me}`;
      if (gone || stranger) return;
      if (name !== undefined) {
        if (at === name) return;
        // Somebody else on the same page: nothing for them, and nothing of what stands here is written under either name any more.
        stored();
        name = undefined;
        stranger = true;
        return;
      }
      name = at;
      extra = more;
      try {
        keptInTab(at);
      } catch { /* full, or a private window: it keeps nothing then */ }
      const had = read(at);
      if (had.asked) store.asked = had.asked;
      if (had.extra?.length) extra?.set(had.extra);
      const typed = boxText.get(); // before the page was connected
      if (had.text) boxText.put(typed.trim() ? `${had.text}\n${typed}` : had.text, !!had.plain || (!!typed.trim() && boxText.plain()));
      const items: ChatItem[] = (had.unsent ?? []).map((x) => ({ kind: x.kind, text: x.text }));
      items.forEach((x, i) => {
        store.unsent.add(x);
        if (had.unsent![i]!.told) store.told.add(x);
      });
      // With nothing in the box that it is about, it stands for itself.
      if (had.line) items.push(had.text || had.files ? (store.notSent = say(had.line)) : lone(had.line));
      if (had.lost) items.push(lone(FILES_LOST));
      if (had.queued?.length) store.queued = [...had.queued.map((q) => ({ ...q, held: true })), ...store.queued];
      for (const [id, b] of Object.entries(had.rooms ?? {})) roomBoxes.set(id, (x) => ({ text: b.text.trim() && x.text.trim() ? `${b.text}\n${x.text}` : b.text.trim() ? b.text : x.text, err: b.err }));
      if (had.at) {
        store.goTo({ side: had.at.side, ...(had.at.room !== undefined ? { room: { id: had.at.room } } : {}) });
        if (had.at.phone) phoneSide.bringBack(had.at.phone);
      }
      if (items.length || had.queued?.length) store.set([...store.items, ...items]);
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
/** In a list of the browser's databases the name begins with the knowledge base's address (kb-address.ts). */
const ours = (d: IDBDatabaseInfo) => d.name === DB || !!d.name?.endsWith(`:${DB}`);
/** One step in the browser's database, done when it is on the disk. `ifThere`: not worth making the database for. */
async function inFiles<T = unknown>(mode: IDBTransactionMode, go: (s: IDBObjectStore) => IDBRequest | void, ifThere = false): Promise<T | undefined> {
  if (ifThere && !(await indexedDB.databases?.())?.some(ours)) return undefined;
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
