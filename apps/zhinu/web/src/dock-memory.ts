/**
 * The dock layout survives a reload (batch 36 q2, D0520): where each window sits and each window's own choices (View only
 * D0488, Layers D0489, kept in its dock parameters) are saved per cell in the person's prefs, never in the cell, and come
 * back when the page opens on that cell again.
 *
 * Saved a moment after the layout settles (a divider drag, a window opened, View only turned on); restored once per page
 * load, when the person's prefs have arrived from the server and the page has its cell. Pop-out and floating windows are
 * not kept (a pop-out would open a browser window on load); a window kind this page doesn't have (an add-on turned off)
 * is left out. A phone keeps its own tabs (D0050): nothing saved or restored there.
 */
import { isThreeD } from "./three-d-open.ts";
import { checkDockLayouts, DOCK_LAYOUT_MAX_BYTES, dockLayoutOf, type DockLayouts } from "@zhinu/core";

/**
 * Off under a browser test driver (Playwright), unless the spec turns it on (`localStorage["zhinu.e2e.dockMemory"] = "on"`):
 * the e2e specs share one server's prefs, and a layout one spec left would otherwise open with the next spec's cell.
 */
export function dockMemoryOn(): boolean {
  if (typeof navigator === "undefined" || navigator.webdriver !== true) return true;
  try {
    return localStorage.getItem("zhinu.e2e.dockMemory") === "on";
  } catch {
    return false;
  }
}

/** The app's key in `prefs.dockLayouts`. */
export const DOCK_APP = "zhinu";

interface GridNode {
  type: "leaf" | "branch";
  data: unknown;
  size?: number;
  visible?: boolean;
}
interface LeafData {
  id: string;
  views: string[];
  activeView?: string;
}
export interface PanelState {
  id: string;
  contentComponent?: string;
  params?: Record<string, unknown>;
}

/** Parameters that only mean something at the moment they were set (D0471's `pathAt`: when a page was last asked for). */
const PASSING_PARAMS = ["pathAt"];

/**
 * The layout as it is saved: the grid and its windows only (no pop-outs, floating or edge groups), passing parameters
 * dropped. Undefined if it has no grid or is too large.
 */
export function savableLayout(json: unknown): Record<string, unknown> | undefined {
  if (typeof json !== "object" || json === null) return undefined;
  const { grid, panels, activeGroup } = json as { grid?: unknown; panels?: Record<string, PanelState>; activeGroup?: string };
  if (typeof grid !== "object" || grid === null || !panels) return undefined;
  const clean: Record<string, PanelState> = {};
  for (const [id, p] of Object.entries(panels)) {
    if (!p.params) {
      clean[id] = p;
      continue;
    }
    const params = { ...p.params };
    for (const k of PASSING_PARAMS) delete params[k];
    clean[id] = { ...p, params };
  }
  const out = { grid, panels: clean, ...(typeof activeGroup === "string" ? { activeGroup } : {}) };
  return JSON.stringify(out).length <= DOCK_LAYOUT_MAX_BYTES ? out : undefined;
}

/**
 * A saved layout made safe to restore on this page: windows of a kind it doesn't know, or that `allowed` refuses (an
 * add-on that is off), are left out (an empty window or row goes with them), and pop-out, floating and edge groups are dropped. Undefined if nothing is left or the shape is off.
 */
export function restorableLayout(saved: unknown, known: ReadonlySet<string>, allowed: (id: string, panel: PanelState) => boolean = () => true): Record<string, unknown> | undefined {
  if (typeof saved !== "object" || saved === null) return undefined;
  const { grid, panels, activeGroup } = saved as { grid?: { root?: GridNode; width?: number; height?: number; orientation?: string }; panels?: Record<string, PanelState>; activeGroup?: unknown };
  if (!grid || typeof grid !== "object" || !grid.root || !panels || typeof panels !== "object") return undefined;
  // Sizes dockview lays out with (review, chain C): a hand-edited or damaged prefs.json may hold anything, and dockview
  // doesn't always throw on a negative or absurd size, it lays the windows out wrong. Such a layout isn't restored.
  const sizeOk = (v: unknown) => v === undefined || (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100_000);
  if (!sizeOk(grid.width) || !sizeOk(grid.height)) return undefined;
  let odd = false;
  const keep = (id: string) => {
    if (!Object.hasOwn(panels, id)) return false;
    const p = panels[id];
    return !!p && typeof p === "object" && typeof p.contentComponent === "string" && known.has(p.contentComponent) && allowed(id, p);
  };
  const used = new Set<string>();
  const groups = new Set<string>();
  const prune = (n: GridNode): GridNode | undefined => {
    if (!n || typeof n !== "object") return undefined;
    if (!sizeOk(n.size)) {
      odd = true;
      return undefined;
    }
    if (n.type === "leaf") {
      const d = n.data as LeafData;
      if (!d || typeof d.id !== "string" || !Array.isArray(d.views)) return undefined;
      // Two windows with one id: dockview's groups are by id.
      if (groups.has(d.id)) {
        odd = true;
        return undefined;
      }
      const views = d.views.filter((v) => typeof v === "string" && keep(v) && !used.has(v));
      if (!views.length) return undefined;
      for (const v of views) used.add(v);
      groups.add(d.id);
      const activeView = d.activeView && views.includes(d.activeView) ? d.activeView : views[0];
      return { ...n, data: { ...d, views, activeView } };
    }
    if (n.type === "branch" && Array.isArray(n.data)) {
      const kids = (n.data as GridNode[]).map(prune).filter((k): k is GridNode => !!k);
      return kids.length ? { ...n, data: kids } : undefined;
    }
    return undefined;
  };
  const root = prune(grid.root);
  // The dock's root is always a row or column (a branch).
  if (odd || !root || root.type !== "branch") return undefined;
  const kept = Object.fromEntries([...used].map((id) => [id, panels[id]!]));
  return { grid: { ...grid, root }, panels: kept, ...(typeof activeGroup === "string" && groups.has(activeGroup) ? { activeGroup } : {}) };
}

/** A cell's saved layout for this app, made restorable (or undefined). */
export function layoutToRestore(all: DockLayouts | undefined, cell: string, known: ReadonlySet<string>, allowed?: (id: string, panel: PanelState) => boolean): Record<string, unknown> | undefined {
  const e = dockLayoutOf(all, DOCK_APP, cell);
  return e && typeof e === "object" ? restorableLayout(e.layout, known, allowed) : undefined;
}

/**
 * The Layout windows of a restored arrangement that showed the cell's assembly, before the 3D window did (Qixi Q0099):
 * they showed it by themselves where the cell has a breadboard and no PCB. For an arrangement saved before that (`savedBefore`). `views`: the cell's view folders. None when a
 * 3D window is there already. Pure, so it is tested without a dock.
 */
export function assemblyWindows(panels: readonly { id: string; params?: Record<string, unknown> | undefined }[], cell: string, views: readonly string[]): string[] {
  if (!views.includes("breadboard") || views.includes("layout") || panels.some((p) => isThreeD(p.id))) return [];
  return panels.filter((p) => p.id === "board" || (p.id.startsWith("board-") && p.params?.["cell"] === cell)).map((p) => p.id);
}

/**
 * What a layout saved from now on says of itself (Qixi Q0099): its Layout windows show the PCB. One without it was saved
 * while they could show the assembly, and only that one is changed. In `layout`, which is the app's own to fill.
 */
const PCB_ONLY = "layoutIsPcb";

/** This cell's saved layout is from before the Layout window was the PCB's only. */
export function savedBefore(all: DockLayouts | undefined, cell: string): boolean {
  const e = dockLayoutOf(all, DOCK_APP, cell);
  return !!e && e.layout?.[PCB_ONLY] !== true;
}

/** The prefs patch that saves this cell's layout (per cell; the server merges it over the person's others). */
export function saveLayoutPatch(cell: string, layout: Record<string, unknown>, at = new Date().toISOString()): DockLayouts {
  return { [DOCK_APP]: { [cell]: { at, layout: { ...layout, [PCB_ONLY]: true } } } };
}

/** Merges a patch over the prefs this page holds (as the server does), so a local copy keeps the other cells' layouts. */
export function mergeDockLayouts(cur: DockLayouts | undefined, patch: DockLayouts): DockLayouts {
  try {
    return checkDockLayouts(patch, cur);
  } catch {
    return cur ?? {};
  }
}
