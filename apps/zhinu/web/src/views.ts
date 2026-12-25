/**
 * Which schematic views are open, which sheet each shows, and which one is
 * "in front" (the one last used; else the first open). Walkthroughs, agents'
 * show_details and keys go to the front view, so closing any view, even the
 * first, never leaves the app without one that responds.
 */
import { useSyncExternalStore } from "react";

interface ViewsState {
  /** Panel ids in the order they opened. */
  ids: string[];
  /** Panel id → sheet path it shows. */
  paths: Record<string, string>;
  active?: string;
  /** Views turned to view only (batch 28 e3, D0488): their editing actions leave the strip, keys and find-a-command. */
  viewOnly?: string[];
}

/** Each view's key handler (app-keys.ts sends schematic keys to the front view's, from any window). Returns true if used. */
const keys = new Map<string, (e: KeyboardEvent) => boolean>();

let state: ViewsState = { ids: [], paths: {} };
const fns = new Set<() => void>();
const set = (next: ViewsState) => {
  state = next;
  for (const f of fns) f();
};

export const views = {
  get: () => state,
  subscribe(f: () => void) {
    fns.add(f);
    return () => fns.delete(f);
  },
  mount(id: string) {
    if (!state.ids.includes(id)) set({ ...state, ids: [...state.ids, id] });
  },
  unmount(id: string) {
    keys.delete(id);
    const { [id]: _, ...paths } = state.paths;
    // `active` stays, even when it is this one: a window in front that mounts again is still in front (front() skips a closed one).
    set({ ids: state.ids.filter((x) => x !== id), paths, ...(state.active ? { active: state.active } : {}), ...(state.viewOnly ? { viewOnly: state.viewOnly.filter((x) => x !== id) } : {}) });
  },
  setPath(id: string, path: string) {
    if (state.paths[id] !== path) set({ ...state, paths: { ...state.paths, [id]: path } });
  },
  activate(id: string) {
    if (state.active !== id) set({ ...state, active: id });
  },
  /** Set (or with undefined, clear) the keys of a view. */
  setKeys(id: string, f: ((e: KeyboardEvent) => boolean) | undefined) {
    if (f) keys.set(id, f);
    else keys.delete(id);
  },
  keysOf: (id: string) => keys.get(id),
  /** The view in front. */
  front: (): string | undefined => (state.active && state.ids.includes(state.active) ? state.active : state.ids[0]),
  setViewOnly(id: string, on: boolean) {
    const now = state.viewOnly ?? [];
    if (now.includes(id) === on) return;
    set({ ...state, viewOnly: on ? [...now, id] : now.filter((x) => x !== id) });
  },
  isViewOnly: (id: string | undefined): boolean => !!id && !!state.viewOnly?.includes(id),
  /** A view showing this sheet, if any. */
  showing: (path: string): string | undefined => state.ids.find((id) => state.paths[id] === path),
};

export function useFrontView(): string | undefined {
  return useSyncExternalStore(views.subscribe, views.front);
}

/** Whether the front schematic view is view only (its editing actions leave the strip and find-a-command). */
export function useFrontViewOnly(): boolean {
  return useSyncExternalStore(views.subscribe, () => views.isViewOnly(views.front()));
}
