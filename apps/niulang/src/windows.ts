/**
 * Which dock windows are open, and asking the app (App.tsx) for one, from anywhere (Niulang D0215): the 3D view and
 * the whiteboards are reached from Items now, not the top bar (batch 24 items 2 and 5, as Zhinü D0440 moved one
 * design's windows into its Items). App publishes the open windows here; Items reads them for its "on" rows.
 */

let open: Record<string, boolean> = {};
const fns = new Set<() => void>();

/** The open dock windows by id (`view`, `whiteboard`, …), live (useSyncExternalStore). */
export const openWindows = {
  get: () => open,
  set(next: Record<string, boolean>) {
    open = next;
    for (const f of fns) f();
  },
  subscribe(f: () => void) {
    fns.add(f);
    return () => void fns.delete(f);
  },
};

/** Open a window, or close it when it is open and in front (the old bar button's toggle). Detail: the window id. */
export const TOGGLE_WINDOW_EVENT = "niulang-toggle-window";
export const toggleWindowNamed = (id: string) => window.dispatchEvent(new CustomEvent(TOGGLE_WINDOW_EVENT, { detail: id }));

/** Open the whiteboard window on this board. Detail: the board's id. */
export const OPEN_WHITEBOARD_EVENT = "niulang-open-whiteboard";
export const openWhiteboard = (id: string) => window.dispatchEvent(new CustomEvent(OPEN_WHITEBOARD_EVENT, { detail: id }));

/**
 * The 3D windows (batch 26 N3, Niulang 0221): up to four, each on its own cell, ids `view`, `view:1`, `view:2`,
 * `view:3`. The one in front (last focused) is the one the keys, the chat, the Workspace and "view" (a window asked for
 * by that name) mean.
 */
export const VIEW_IDS = ["view", "view:1", "view:2", "view:3"] as const;
export const isViewId = (id: string | undefined): boolean => !!id && (VIEW_IDS as readonly string[]).includes(id);
let front = 0;
export const frontView = {
  /** The front 3D window's slot. */
  index: () => front,
  /** Its panel id. */
  id: () => VIEW_IDS[front]!,
  set(i: number) {
    front = i;
  },
};
/** Open a new, empty 3D window (the top bar's 3D button). */
export const NEW_VIEW_EVENT = "niulang-new-view";
