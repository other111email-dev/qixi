/**
 * How the rest of the page opens a 3D window (Niulang's, batch 50 item 3, Qixi Q0089), apart from its code, which loads
 * when one first opens (batch 41 p2). App.tsx listens and puts the window in the dock.
 */
import type { DockviewApi, IDockviewPanel } from "dockview-react";

export const THREE_D_EVENT = "zhinu-3d";
/** The add-on that brings the window: off, there is none (`z.has(THREE_D_ADDON)`). */
export const THREE_D_ADDON = "niulang";

export interface ThreeDRequest {
  /** The cell to show. None: the 3D window that follows the open cell. */
  cell?: string | undefined;
  /** One more window, empty, its title the search (as the Schematic and Layout buttons). */
  another?: boolean;
  /** Show the cell's breadboard alone, or its whole assembly (also where the window has the breadboard alone now). */
  view?: "breadboard" | "assembly";
}

/** The 3D window that follows the open cell, brought forward or opened; or as asked. */
export function openThreeD(req: ThreeDRequest = {}): void {
  window.dispatchEvent(new CustomEvent<ThreeDRequest>(THREE_D_EVENT, { detail: req }));
}

/**
 * Niulang's other windows in this page (Qixi Q0100): a drawing, a sketch on its own part, and the mechanical library
 * (standard hardware, placed into the assembly in the 3D window). App.tsx listens and puts them in the dock.
 */
export type NiulangWindowRequest = { drawing: string } | { sketch: string; item: string; support?: unknown; title?: string } | { library: true };
export const NIULANG_WINDOW_EVENT = "zhinu-niulang-window";
export const NIULANG_LIBRARY = "nl-library";
export function openNiulangWindow(req: NiulangWindowRequest): void {
  window.dispatchEvent(new CustomEvent<NiulangWindowRequest>(NIULANG_WINDOW_EVENT, { detail: req }));
}

/** The 3D windows, up to four (Niulang 0221). The first follows the open cell until a cell of its own is picked in it. */
export const THREE_D_IDS = ["view", "view:1", "view:2", "view:3"] as const;
export const isThreeD = (id: string | undefined | null): boolean => !!id && (THREE_D_IDS as readonly string[]).includes(id);
/** Niulang's windows in Zhinü's frame: they go when its add-on is turned off. */
export const isNiulangWindow = (id: string | undefined | null): boolean => isThreeD(id) || id === NIULANG_LIBRARY || !!id?.startsWith("sketch:") || !!id?.startsWith("drawing:");

/** What a 3D window keeps in the dock. `cell`: its own ("": none yet); none: it follows the open cell. */
export interface ThreeDParams {
  cell?: string | undefined;
  view?: "breadboard" | undefined;
  /** The cell `view` was asked for on. */
  viewOf?: string | undefined;
  /** When `cell` or `view` was asked for from outside, so asking again counts. */
  asked?: number | undefined;
  searchFirst?: number | undefined;
}

type Dock = Pick<DockviewApi, "getPanel">;
const panelsOf = (d: Dock) => THREE_D_IDS.map((id) => d.getPanel(id)).filter((p): p is IDockviewPanel => !!p);
const cellOf = (p: IDockviewPanel) => (p.params as ThreeDParams | undefined)?.cell;

export type ThreeDPlan = { show: string; params?: ThreeDParams } | { add: string; params: ThreeDParams } | { full: true };

/**
 * Which window answers a request: one that shows the cell already; else, for another cell, one that is on a cell of its
 * own with nothing half done (`busy`), so links don't pile up windows (an empty one
 * first); else a new one. Pure, so it is tested without a dock.
 */
export function planThreeD(d: Dock, req: ThreeDRequest, openCell: string | undefined, now = Date.now(), busy: (id: string) => boolean = () => false): ThreeDPlan {
  const there = panelsOf(d);
  const free = THREE_D_IDS.find((id) => !d.getPanel(id));
  const asked: ThreeDParams = req.view === "breadboard" ? { view: req.view, viewOf: req.cell ?? openCell, asked: now } : req.view ? { view: undefined, viewOf: undefined, asked: now } : {};
  if (req.another) return free ? { add: free, params: { cell: "", searchFirst: now } } : { full: true };
  const follows = there.find((p) => cellOf(p) === undefined);
  const want = req.cell && req.cell !== openCell ? req.cell : undefined;
  if (want) {
    const on = there.find((p) => cellOf(p) === want);
    if (on) return { show: on.id, ...(req.view ? { params: { cell: want, ...asked } } : {}) };
    const own = there.filter((p) => cellOf(p) !== undefined && !busy(p.id)), idle = own.find((p) => cellOf(p) === "") ?? own[0];
    if (idle) return { show: idle.id, params: { cell: want, view: undefined, viewOf: undefined, searchFirst: undefined, asked: now, ...asked } };
    return free ? { add: free, params: { cell: want, ...asked } } : { full: true };
  }
  const on = follows ?? there.find((p) => !!openCell && cellOf(p) === openCell);
  if (on) return { show: on.id, ...(req.view ? { params: asked } : {}) };
  return free ? { add: free, params: asked } : { full: true };
}
