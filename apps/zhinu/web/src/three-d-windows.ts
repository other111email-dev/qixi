/**
 * Niulang's windows open in this page and which of them is in front (batch 50 item 3, Qixi Q0089). Small and without any
 * of Niulang's code, since the first screen has it: the keys (app-keys.ts), the ink (ink/UniversalInk.tsx) and the page's
 * host of those windows (three-d/ThreeDHost.tsx, loaded with the first one) meet here.
 */
import type { InkStore } from "@qixi/workbench";
import { isThreeD, NIULANG_LIBRARY, type ThreeDParams } from "./three-d-open.ts";

/** What a sketch window is on: its own part, whatever cell is open. A drawing's window is one with no part (""): undo there must not reach the part. */
export interface SketchWin { sketch: string; item: string }

export interface ThreeDWindows {
  /** The open 3D windows, by panel id. */
  views: Readonly<Record<string, ThreeDParams>>;
  sketches: Readonly<Record<string, SketchWin>>;
  /** Other windows of Niulang's that need its host (the mechanical library). */
  others: readonly string[];
  /** The 3D window last in front. */
  view?: string | undefined;
  /** The sketch or drawing in front of the page, while it is. */
  sketch?: string | undefined;
  /** The mechanical library in front of the page, while it is: undo there is the 3D window's, where its parts are placed (Q0100). */
  other?: string | undefined;
  /** One of these windows is the last main window in front: the page's keys are its. */
  keys: boolean;
}

let state: ThreeDWindows = { views: {}, sketches: {}, others: [], keys: false };
const fns = new Set<() => void>();
const set = (next: ThreeDWindows) => { state = next; for (const f of fns) f(); };
const without = <T,>(o: Readonly<Record<string, T>>, id: string): Record<string, T> => Object.fromEntries(Object.entries(o).filter(([k]) => k !== id));

export const threeDWindows = {
  get: () => state,
  subscribe(f: () => void) { fns.add(f); return () => void fns.delete(f); },
  /** Whether any is open: the host is mounted while one is. */
  any: () => Object.keys(state.views).length + Object.keys(state.sketches).length + state.others.length > 0,
  /** Whether one shows this cell (`params.cell` undefined: it follows the open cell, which is this one). */
  shows: (openCell: string) => Object.values(state.views).some((p) => (p.cell ?? openCell) === openCell),
  putView(id: string, params: ThreeDParams) { set({ ...state, views: { ...state.views, [id]: params }, ...(state.view ? {} : { view: id }) }); },
  putSketch(id: string, s: SketchWin) { set({ ...state, sketches: { ...state.sketches, [id]: s } }); },
  putOther(id: string) { if (!state.others.includes(id)) set({ ...state, others: [...state.others, id] }); },
  drop(id: string) {
    if (state.others.includes(id)) return set({ ...state, others: state.others.filter((x) => x !== id), ...(state.other === id ? { other: undefined, keys: false } : {}) });
    const views = without(state.views, id), sketches = without(state.sketches, id);
    const left = Object.keys(views)[0];
    const next = { ...state, views, sketches, ...(state.view === id ? { view: left } : {}), ...(state.sketch === id ? { sketch: undefined } : {}) };
    // The window with the keys closed: they go back to the page's until another of these comes to the front.
    set({ ...next, keys: state.keys && ((state.other ?? state.sketch ?? state.view) === id ? false : left !== undefined || Object.keys(sketches).length > 0 || state.others.length > 0) });
  },
  /** A window came to the front. `side`: the chat or the Workspace, which leave the keys where they were. */
  active(id: string | undefined, side: boolean) {
    if (!id || side) return;
    if (isThreeD(id)) { if (state.view !== id || state.sketch || state.other || !state.keys) set({ ...state, view: id, sketch: undefined, other: undefined, keys: true }); }
    else if (id.startsWith("sketch:") || id.startsWith("drawing:")) { if (state.sketch !== id || state.other || !state.keys) set({ ...state, sketch: id, other: undefined, keys: true }); }
    // Not the schematic's: Ctrl+Z after a screw was placed took back the schematic's last change.
    else if (id === NIULANG_LIBRARY) { if (state.other !== id || !state.keys) set({ ...state, sketch: undefined, other: id, keys: true }); }
    else if (state.keys) set({ ...state, sketch: undefined, other: undefined, keys: false });
  },
};

/** The keys of those windows, while their host is there: true when a key is theirs. */
export interface ThreeDKeys { take(e: KeyboardEvent): boolean; busy(panelId: string): boolean }
let keys: ThreeDKeys | undefined;
export const threeDKeys = {
  set(k: ThreeDKeys | undefined) { keys = k; },
  /** Whether a 3D window or a sketch has the page's keys now. */
  here: () => state.keys && !!keys,
  /** Whether a 3D window has something half done. */
  busy: (id: string): boolean => !!keys?.busy(id),
  take: (e: KeyboardEvent): boolean => state.keys && !!keys && keys.take(e),
};

/** The 3D windows with a Find of their own (three-d/FindInCell.tsx): Ctrl+F goes to the one in front. */
const finds = new Set<string>();
export const threeDFind = {
  add(id: string) { finds.add(id); return () => void finds.delete(id); },
  front: (): string | undefined => (state.keys && !state.sketch && !state.other && state.view && finds.has(state.view) ? state.view : undefined),
};

/** Where ink drawn over a 3D window is kept: with the cell it shows (Niulang's store), while the host is there. */
let ink: InkStore | undefined;
const inkFns = new Set<() => void>();
export const threeDInk = {
  get: () => ink,
  subscribe(f: () => void) { inkFns.add(f); return () => void inkFns.delete(f); },
  set(s: InkStore | undefined) { ink = s; for (const f of inkFns) f(); },
};
