/** What a phone's page shows (Qixi Q0126, Q0280): which window, which menu; and whether the talk is hidden. */
import type { IDockviewPanel } from "dockview-react";
import { useSyncExternalStore } from "react";
import { phoneLayout } from "./narrow.ts";
import { CHAT_PLACE, FILES_PLACE, leave, type Places, put, resized, type Room, roomOf } from "./phone-places.ts";

/** Where a phone's page was before it loaded itself again (chat-kept.ts keeps it): its cell, its windows with the one in front, and whether the Chat or the files were seen. */
export interface PhoneBack {
  here: string;
  front?: string;
  windows: { id: string; component: string; title: string; params: Record<string, unknown> }[];
  chat: boolean;
  files: boolean;
  tucked: boolean;
  /** All that was seen, where it was two windows. */
  seen?: string[];
}
export interface PhoneSide extends Places {
  /** The Chat window is seen, as `seen` says: set either way. */
  chat: boolean;
  /** Workspace and files is seen. */
  files: boolean;
  /** The last messages over the drawing are put away. */
  tucked: boolean;
  /** How much of them is seen at most, in percent of the page's height: the person's own line (talk-height.ts). Undefined: as the styles say. */
  talk?: number | undefined;
  menu: "windows" | "tools" | undefined;
  /** Whether two windows have room, and how (Q0281). */
  room: Room;
  /** The first one's part of the page, in percent: the divider between two. */
  cut: number;
  /** Where the drawing tools go: a place in the row at the bottom (UniversalInk.tsx puts them there). */
  ink: HTMLElement | null;
  /** Beside "Hide chat": where Draw's "Add to chat" goes (Q0126). */
  inkTalk: HTMLElement | null;
  /** To be put back once its cell is there (PhoneFoot.tsx). */
  back?: PhoneBack | undefined;
}
/** The page's size: not the window's `innerWidth`, which stays that of what sticks out (a dock not yet as small as the page). */
export const pageSize = (): { width: number; height: number } => {
  const d = typeof document === "undefined" ? undefined : document.documentElement;
  return { width: d?.clientWidth || window.innerWidth, height: d?.clientHeight || window.innerHeight };
};
export const roomNow = (): Room => {
  const { width, height } = pageSize();
  return roomOf(width, height, window.screen);
};
let state: PhoneSide = { seen: [], used: undefined, chat: false, files: false, tucked: false, menu: undefined, ink: null, inkTalk: null, room: typeof window === "undefined" || !window.innerWidth ? "one" : roomNow(), cut: 50 };
/** What was seen when there was room for two. */
let before: Places | undefined;
/** What is seen, and nothing else of the state. */
const places = (): Places => ({ seen: state.seen, used: state.used });
const fns = new Set<() => void>();
const SIDES = [["chat", CHAT_PLACE], ["files", FILES_PLACE]] as const;
function commit(next: PhoneSide): void {
  for (const [k, id] of SIDES) next[k] = next.seen.includes(id);
  if ((Object.keys(next) as (keyof PhoneSide)[]).every((k) => next[k] === state[k])) return;
  state = next;
  for (const f of [...fns]) f();
}

export const phoneSide = {
  get: (): PhoneSide => state,
  set(p: Partial<Omit<PhoneSide, keyof Places>>): void {
    let at = places();
    for (const [k, id] of SIDES) if (p[k] === false && at.seen.includes(id)) at = leave(at, id, phoneSide.front?.());
    for (const [k, id] of SIDES) if (p[k]) at = put(at, id, phoneSide.room());
    commit({ ...state, ...p, ...at });
  },
  /** This one is to be seen: a window of the dock by its id, the Chat, or the files. */
  see(id: string, p: Partial<Pick<PhoneSide, "menu" | "back">> = { menu: undefined }): void {
    commit({ ...state, ...p, ...put(places(), id, phoneSide.room()) });
  },
  /** A window that is gone. */
  gone(id: string): void {
    if (before?.seen.includes(id)) before = undefined; // of the two only one is left
    if (state.seen.includes(id)) commit({ ...state, ...leave(places(), id, phoneSide.front?.()) });
  },
  /** How many windows are seen at once. */
  room: (): number => (state.room === "one" ? 1 : 2),
  /** The page has another size. */
  fit(room: Room): void {
    if (room === state.room) return;
    const r = resized(places(), room === "one" ? 1 : 2, before);
    before = r.before;
    commit({ ...state, ...r.now, room });
  },
  /** Exactly these: one alone, or two put back. */
  only(ids: readonly string[], used = ids[0]): void {
    if (!ids.length) return;
    before = undefined;
    commit({ ...state, seen: ids.slice(0, phoneSide.room()), used: ids.slice(0, phoneSide.room()).includes(used!) ? used : ids[0], menu: undefined });
  },
  /** The dock's window in front (set by phone-dock.ts): what is seen when the Chat or the files are left. */
  front: undefined as (() => string | undefined) | undefined,
  subscribe(f: () => void): () => void {
    fns.add(f);
    return () => void fns.delete(f);
  },
  /** The cell shown, and the dock's windows (set by PhoneFoot.tsx and phone-dock.ts). */
  here: "",
  windows: undefined as (() => Pick<PhoneBack, "front" | "windows">) | undefined,
  /** The Chat or the files at once, the windows when the page has its cell. */
  bringBack(b: PhoneBack): void {
    if (phoneLayout()) phoneSide.set({ chat: b.chat, files: b.files, tucked: b.tucked, back: b });
  },
  /** Opens the chat or the files as a window of the dock (set by the app: each has its own place for them). */
  /** Into a window of its own (the shell's): Settings offers it for what is seen. */
  popOut: undefined as ((panel: IDockviewPanel) => void) | undefined,
  asWindow: undefined as ((id: string) => void) | undefined,
  /**
   * The app was asked for the Chat or the files, which a phone doesn't have in its dock: true if it is dealt with. The chat's line is always there, so
   * what only wants the chat in sight ("Show the chat", "Ask about this") opens nothing; the person's own toggle opens the window.
   */
  took(id: string, how: "show" | "toggle"): boolean {
    if (!phoneLayout() || (id !== "chat" && id !== "explorer")) return false;
    if (id === "explorer") phoneSide.set({ files: how === "show" || !state.files, menu: undefined });
    else if (how === "show") phoneSide.set({ tucked: false, menu: undefined });
    else phoneSide.set({ chat: !state.chat, menu: undefined });
    return true;
  },
};
/** Where this page is now, on a phone. */
export function phoneNow(): PhoneBack | undefined {
  if (!phoneLayout()) return undefined;
  // Still being put back: what was there before stands.
  return state.back ?? { here: phoneSide.here, windows: [], ...phoneSide.windows?.(), chat: state.chat, files: state.files, tucked: state.tucked, ...(state.seen.length > 1 ? { seen: [...state.seen] } : {}) };
}
export const usePhoneSide = (): PhoneSide => useSyncExternalStore(phoneSide.subscribe, phoneSide.get, phoneSide.get);
