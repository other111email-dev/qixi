/**
 * The cells in a person's settings (Qixi Q0084). Until batch 50 each app kept its own Workspace list under its own
 * names for the cells (`workspace: { zhinu: ["my/knob-arm"], niulang: ["knob-arm"] }`). From `PREFS_SCHEMA_VERSION` 2
 * there is one list, `workspace: { cells: ["knob-arm"] }`, the same in both apps. What was opened last, and the window
 * layout, stay per app: those say what the person did in that app.
 *
 * Portable (D0019): who knows the cells passes `idNow`, any name of a cell to its id (kb-host's `cellIdNow`).
 */
import type { DockLayouts } from "./dock-layouts.ts";
import type { Prefs } from "./keymap.ts";
import type { RecentEntry } from "./recent.ts";

/** A person's settings as this Qixi writes them (`schemaVersion` in each person's; none: 1). */
export const PREFS_SCHEMA_VERSION = 2;

/** The one list out of a list per app: Zhinü's in its order, then the cells only Niulang's had, in theirs. */
export function joinWorkspace(w: Record<string, string[] | undefined>): string[] {
  const apps = ["cells", "zhinu", "niulang"];
  return [...new Set([...apps, ...Object.keys(w).filter((k) => !apps.includes(k)).sort()].flatMap((k) => w[k] ?? []))];
}

/** Settings with every cell under its id. Two names of one cell become one entry: the first place in the Workspace, the newest opening, the newest layout. */
export function prefsNow(p: Prefs, idNow: (id: string) => string): Prefs {
  const out: Prefs = { ...p };
  if (p.workspace) out.workspace = Object.fromEntries(Object.entries(p.workspace).map(([k, ids]) => [k, [...new Set((ids ?? []).map(idNow))]]));
  if (p.recent) {
    out.recent = Object.fromEntries(Object.entries(p.recent).map(([app, list]) => {
      const newest = new Map<string, RecentEntry>();
      for (const e of list ?? []) {
        const id = idNow(e.id), had = newest.get(id);
        if (!had || Date.parse(e.at) > Date.parse(had.at)) newest.set(id, { id, at: e.at });
      }
      return [app, [...newest.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))];
    }));
  }
  if (p.dockLayouts) {
    const layouts: DockLayouts = {};
    for (const [app, cells] of Object.entries(p.dockLayouts)) {
      const mine = new Map<string, NonNullable<typeof cells>[string]>();
      for (const [cell, e] of Object.entries(cells ?? {})) {
        const id = idNow(cell), had = mine.get(id);
        if (had === undefined || had === null || (e && e.at > had.at)) mine.set(id, e && { ...e, layout: layoutNow(e.layout, idNow) });
      }
      layouts[app] = Object.fromEntries(mine);
    }
    out.dockLayouts = layouts;
  }
  return out;
}

/** A saved layout whose windows are on cells by today's id (a window's cell is in its dock parameters, D0456). */
function layoutNow(layout: Record<string, unknown>, idNow: (id: string) => string): Record<string, unknown> {
  const panels = layout?.["panels"];
  if (!panels || typeof panels !== "object") return layout;
  let changed = false;
  const now = Object.fromEntries(Object.entries(panels as Record<string, { params?: Record<string, unknown> }>).map(([k, p]) => {
    const cell = p?.params?.["cell"], id = typeof cell === "string" && cell ? idNow(cell) : cell;
    if (id === cell) return [k, p];
    changed = true;
    return [k, { ...p, params: { ...p.params, cell: id } }];
  }));
  return changed ? { ...layout, panels: now } : layout;
}

/** One person's settings brought to `PREFS_SCHEMA_VERSION`. The same object when they already are, so running it twice changes nothing. */
export function migratePrefs(p: Prefs, idNow: (id: string) => string = (id) => id): Prefs {
  const old = Object.keys(p.workspace ?? {}).some((k) => k !== "cells"); // also written by an older Qixi since
  if ((p.schemaVersion ?? 1) >= PREFS_SCHEMA_VERSION && !old) return p;
  const now = prefsNow(p, idNow);
  return { ...now, schemaVersion: Math.max(p.schemaVersion ?? 1, PREFS_SCHEMA_VERSION), ...(now.workspace ? { workspace: { cells: joinWorkspace(now.workspace) } } : {}) };
}

/** The Workspace in the order both apps show it: opened last in either app first, then the cells never opened, as added. */
export function workspaceOrder(cells: readonly string[], recent: Prefs["recent"]): string[] {
  const at = new Map<string, number>();
  for (const list of Object.values(recent ?? {})) for (const e of list ?? []) at.set(e.id, Math.max(at.get(e.id) ?? 0, Date.parse(e.at) || 0));
  return cells.map((id, i) => ({ id, i, t: at.get(id) ?? 0 })).sort((a, b) => b.t - a.t || a.i - b.i).map((x) => x.id);
}
