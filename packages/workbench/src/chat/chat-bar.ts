/**
 * The chat's window bar (batch 24 items 1 and 3, Zhinü D0446): what the chat shows in its window's purple title bar
 * (☰, the chat's title and what it is working on) and how it widens its own window when ☰ opens the list in a narrow
 * chat. The chat (Chat.tsx) writes here; the window's title tab (shell/windows.tsx `WindowTab`, for the panel with id
 * `CHAT_PANEL`) reads it and hands back its dock group. One chat per app page, so one store; pop-outs share the page's
 * JavaScript, so it holds there too.
 */
import type { RoomsState } from "./rooms/use-rooms.ts";
import type { WindowGroup } from "../shell/windows.tsx";
import type { AiShort } from "./AiPicker.tsx";

/** The chat's panel id in both apps' docks. */
export const CHAT_PANEL = "chat";

export interface ChatBarState {
  /** The chat has a list of chats: ☰ is shown. */
  hasList: boolean;
  listOpen: boolean;
  /** The chat's window tab is up and shows ☰ (else the chat shows it in its own head). */
  inBar?: boolean;
  /** The chat's own title, once it has one (named by the person or the model). */
  title?: string | undefined;
  /** A shared room is open (Qixi Q0122): its name. */
  room?: string | undefined;
  /** Who reads what is shown; only where there is somebody else. */
  readers?: string | undefined;
  /** The shared rooms, for the button beside the chat's line on a phone (Qixi Q0126). */
  rooms?: RoomsState | undefined;
  /** Which AI answers, and what opens the choice (a phone's button beside the chat's line). */
  ai?: { label: string; answers: boolean; short: AiShort[]; choose(): void } | undefined;
  /** Something new in a shared room that isn't open. */
  news?: boolean;
  /** What the chat is working on now: the open design (Zhinü), the open item (Niulang). */
  where?: string | undefined;
  /** The window in front: the last one used other than the chat, by its title (D0447). */
  front?: string | undefined;
  /** How many times the chat's window tab has come up (a pop-out, a dock move): the chat re-watches its size. */
  tabMounts?: number;
  /**
   * px the chat's docked window is wider than the person left it, while ☰'s list is open in a window grown for it
   * (batch 25 c3): a side-window width keeper adds it to the chat's remembered width (`keptChatWidth`), so opening or
   * closing another window doesn't shrink the chat back and close the list. 0 or absent: not grown.
   */
  grown?: number;
}

let state: ChatBarState = { hasList: false, listOpen: false };
const subs = new Set<() => void>();

export const chatBar = {
  get: (): ChatBarState => state,
  subscribe(f: () => void): () => void {
    subs.add(f);
    return () => void subs.delete(f);
  },
  set(p: Partial<ChatBarState>): void {
    const next = { ...state, ...p };
    if ((Object.keys(next) as (keyof ChatBarState)[]).every((k) => next[k] === state[k])) return;
    state = next;
    for (const f of [...subs]) f();
  },
  /** ☰ clicked (set by the chat). */
  toggle: undefined as (() => void) | undefined,
  /** The chat's dock group (set by its title tab). */
  group: undefined as (() => WindowGroup | undefined) | undefined,
};

/**
 * The width a side-window width keeper holds the chat at (batch 25 c3): the width the person left it at, plus what
 * ☰ grew it by while the list is open. `remember` is the inverse, for a divider drag while grown: the person's width
 * without the list's share, so closing the list (which gives back only the gain) lands on it.
 */
export const keptChatWidth = (remembered: number, s: Pick<ChatBarState, "grown" | "listOpen"> = state) => remembered + (s.listOpen ? s.grown ?? 0 : 0);
export const rememberedChatWidth = (width: number, s: Pick<ChatBarState, "grown" | "listOpen"> = state) => Math.max(0, width - (s.listOpen ? s.grown ?? 0 : 0));

/** What a grow did, so closing the list can give it back. */
export interface Grown {
  /** px the window got wider. */
  gained: number;
  /** px a pop-out was moved left to make room (at the screen's right edge). */
  moved: number;
}

/** The part of a pop-out window a grow uses (a fake in the unit test). */
export interface GrowableWindow {
  screenX: number;
  outerWidth: number;
  screen: { availWidth: number; availLeft?: number };
  resizeBy(dx: number, dy: number): void;
  moveBy(dx: number, dy: number): void;
}

/**
 * Widens the chat's window by `dx` px: in the tiled layout its dock window (dockview takes the room from its
 * neighbours; the way the apps already keep side windows at their widths, App.tsx `restore`), in a pop-out the OS
 * window (capped to the screen: to the right while there is room, else moved left). Returns what it got; nothing
 * (gained 0) when it can't grow: maximised, a phone's tabs, no group. The caller then opens the list over the
 * transcript instead.
 */
export function growWindow(g: WindowGroup | undefined, dx: number): Grown {
  const none = { gained: 0, moved: 0 };
  if (!g || dx <= 0) return none;
  const loc = g.api.location;
  if (loc.type === "grid") {
    if (g.api.isMaximized()) return none;
    const before = g.api.width;
    sizeTo(g, before + dx);
    return { gained: Math.max(0, Math.round(g.api.width - before)), moved: 0 };
  }
  if (loc.type === "popout") return growPopout(loc.getWindow() as unknown as GrowableWindow, dx);
  return none;
}

/**
 * A docked window to `width` px. setSize counts a share of the gaps between windows (dockview's spaced theme), so it
 * comes out a few px off: ask again for the difference (as Zhinü's App.tsx `restore` does).
 */
function sizeTo(g: WindowGroup, width: number): void {
  for (let i = 0; i < 3 && Math.abs(g.api.width - width) > 1; i++) g.api.setSize({ width: width + (i ? width - g.api.width : 0) });
}

/** A pop-out made `dx` wider, within the screen. */
export function growPopout(w: GrowableWindow, dx: number): Grown {
  const left = w.screen.availLeft ?? 0;
  const roomRight = Math.max(0, left + w.screen.availWidth - (w.screenX + w.outerWidth));
  const roomLeft = Math.max(0, w.screenX - left);
  const take = Math.min(dx, roomRight + roomLeft);
  if (take <= 0) return { gained: 0, moved: 0 };
  const moved = Math.max(0, take - roomRight);
  if (moved) w.moveBy(-moved, 0);
  w.resizeBy(take, 0);
  return { gained: take, moved };
}

/** Gives a grow back when the list closes: the window as narrow as before (and a moved pop-out back where it was). */
export function giveBack(g: WindowGroup | undefined, grown: Grown): void {
  if (!g || grown.gained <= 0) return;
  const loc = g.api.location;
  if (loc.type === "grid") {
    if (g.api.isMaximized()) return;
    // Only what was gained (review fix 7): a width the person set by hand while the list was open is kept, less the list.
    sizeTo(g, Math.max(0, g.api.width - grown.gained));
  } else if (loc.type === "popout") {
    const w = loc.getWindow();
    w.resizeBy(-grown.gained, 0);
    if (grown.moved) w.moveBy(grown.moved, 0);
  }
}
