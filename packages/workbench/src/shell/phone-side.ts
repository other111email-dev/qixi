/** What is open round the one window on a phone (Qixi Q0126): the whole chat, the files, a menu; and whether the talk is hidden. */
import { useSyncExternalStore } from "react";
import { phoneLayout } from "./narrow.ts";

/** Where a phone's page was before it loaded itself again (chat-kept.ts keeps it): its cell, its windows with the one in front, its sides. */
export interface PhoneBack {
  here: string;
  front?: string;
  windows: { id: string; component: string; title: string; params: Record<string, unknown> }[];
  chat: boolean;
  files: boolean;
  tucked: boolean;
}
export interface PhoneSide {
  /** The whole chat, at the right. */
  chat: boolean;
  /** Workspace and Files, at the left. */
  files: boolean;
  /** The last messages over the drawing are put away. */
  tucked: boolean;
  menu: "windows" | "tools" | "readers" | undefined;
  /** Where the drawing tools go: a place in the row at the bottom (UniversalInk.tsx puts them there). */
  ink: HTMLElement | null;
  /** To be put back once its cell is there (PhoneFoot.tsx). */
  back?: PhoneBack | undefined;
}
let state: PhoneSide = { chat: false, files: false, tucked: false, menu: undefined, ink: null };
const fns = new Set<() => void>();

export const phoneSide = {
  get: (): PhoneSide => state,
  set(p: Partial<PhoneSide>): void {
    const next = { ...state, ...p };
    if ((Object.keys(next) as (keyof PhoneSide)[]).every((k) => next[k] === state[k])) return;
    state = next;
    for (const f of [...fns]) f();
  },
  subscribe(f: () => void): () => void {
    fns.add(f);
    return () => void fns.delete(f);
  },
  /** The cell shown, and the dock's windows (set by PhoneFoot.tsx and phone-dock.ts). */
  here: "",
  windows: undefined as (() => Pick<PhoneBack, "front" | "windows">) | undefined,
  /** The sides at once, the windows when the page has its cell. */
  bringBack(b: PhoneBack): void {
    if (phoneLayout()) phoneSide.set({ chat: b.chat, files: b.files, tucked: b.tucked, back: b });
  },
  /** Opens the chat or the files as a window of the dock (set by the app: each has its own place for them). */
  asWindow: undefined as ((id: string) => void) | undefined,
  /**
   * The app was asked for a window that a phone has at its side: true if it is dealt with. The chat's line is always there, so
   * what only wants the chat in sight ("Show the chat", "Ask about this") opens nothing; the person's own toggle opens all of it.
   */
  took(id: string, how: "show" | "toggle"): boolean {
    if (!phoneLayout() || (id !== "chat" && id !== "explorer")) return false;
    if (id === "explorer") phoneSide.set({ files: how === "show" || !state.files, menu: undefined, ...(wide() ? {} : { chat: false }) });
    else if (how === "show") phoneSide.set({ tucked: false, menu: undefined });
    else phoneSide.set({ chat: !state.chat, menu: undefined, ...(wide() ? {} : { files: false }) });
    return true;
  },
};
/** Where this page is now, on a phone. */
export function phoneNow(): PhoneBack | undefined {
  if (!phoneLayout()) return undefined;
  // Still being put back: what was there before stands.
  return state.back ?? { here: phoneSide.here, windows: [], ...phoneSide.windows?.(), chat: state.chat, files: state.files, tucked: state.tucked };
}
export const usePhoneSide = (): PhoneSide => useSyncExternalStore(phoneSide.subscribe, phoneSide.get, phoneSide.get);
/** Room for a panel beside the window (style.css has the same width); else it lies over most of it. */
export const wide = (): boolean => window.matchMedia("(min-width: 701px)").matches;
