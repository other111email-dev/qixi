/**
 * The dock layout as the person left it, per app and per cell (batch 36 q2, D0520): where each window sits, and each
 * window's own choices kept in its dock parameters (View only D0488, Layers D0489). Kept in the person's prefs (D0035),
 * never in the cell: it's how one person arranges their screen, not part of the design.
 *
 * `layout` is the dock's own serialised form (dockview's `toJSON()`), opaque here: the app checks it against its window
 * kinds before restoring, and falls back to its default layout if anything is off. Portable (D0019).
 */

/** One cell's saved layout. */
export interface DockLayoutEntry {
  /** When it was saved (ISO); the oldest are dropped past `DOCK_LAYOUT_MAX_CELLS`. */
  at: string;
  /** The dock's serialised layout (dockview `toJSON()`): an object with a `grid`. */
  layout: Record<string, unknown>;
}

/** Per app (`zhinu`, `niulang`), per cell id. In a patch, `null` drops that cell's layout. */
export type DockLayouts = Partial<Record<string, Record<string, DockLayoutEntry | null>>>;

/** A cell's layout larger than this (as JSON) is refused: a dock of a dozen windows is a few kB. */
export const DOCK_LAYOUT_MAX_BYTES = 64_000;
/** Cells kept per app; older layouts go first. */
export const DOCK_LAYOUT_MAX_CELLS = 40;

/**
 * The apps that keep a dock layout. A closed list (batch 36 chain C review): with any app id allowed, a patch could add
 * app after app, each with 40 cells of 64 kB, and prefs.json (read and rewritten whole on every change) grew without bound.
 */
export const DOCK_LAYOUT_APPS = ["zhinu", "niulang"] as const;

/** A dock-layouts patch, checked and merged over what the person has (per app, per cell; null drops one). Throws in words. */
export function checkDockLayouts(patch: unknown, cur: DockLayouts = {}): DockLayouts {
  if (typeof patch !== "object" || patch === null || Array.isArray(patch)) throw new Error("dockLayouts is { <app>: { <cell>: { at, layout } | null } }");
  const out: DockLayouts = { ...cur };
  for (const [app, cells] of Object.entries(patch as Record<string, unknown>)) {
    if (!(DOCK_LAYOUT_APPS as readonly string[]).includes(app)) throw new Error(`dockLayouts: "${app}" is not an app id (${DOCK_LAYOUT_APPS.join(", ")})`);
    if (typeof cells !== "object" || cells === null || Array.isArray(cells)) throw new Error(`dockLayouts.${app} is { <cell>: { at, layout } | null }`);
    const mine: Record<string, DockLayoutEntry> = { ...((cur[app] ?? {}) as Record<string, DockLayoutEntry>) };
    for (const [cell, e] of Object.entries(cells as Record<string, unknown>)) {
      if (!cell || cell.length > 300) throw new Error("dockLayouts: a cell id is 1 to 300 characters");
      // A plain object's own key, never its prototype (`mine["__proto__"] = …` would swap the prototype instead).
      if (cell === "__proto__") throw new Error('dockLayouts: "__proto__" is not a cell id');
      if (e === null) {
        delete mine[cell];
        continue;
      }
      if (typeof e !== "object" || Array.isArray(e)) throw new Error(`dockLayouts.${app}["${cell}"] is { at, layout } or null`);
      const { at, layout, ...rest } = e as Record<string, unknown>;
      if (Object.keys(rest).length) throw new Error(`dockLayouts.${app}["${cell}"] has no "${Object.keys(rest)[0]}"`);
      if (typeof at !== "string" || Number.isNaN(Date.parse(at))) throw new Error(`dockLayouts.${app}["${cell}"].at is an ISO time`);
      if (typeof layout !== "object" || layout === null || Array.isArray(layout) || typeof (layout as Record<string, unknown>)["grid"] !== "object") throw new Error(`dockLayouts.${app}["${cell}"].layout is the dock's layout (an object with a grid)`);
      const size = JSON.stringify(layout).length;
      if (size > DOCK_LAYOUT_MAX_BYTES) throw new Error(`dockLayouts.${app}["${cell}"].layout is ${size} bytes, over ${DOCK_LAYOUT_MAX_BYTES}`);
      // Kept as ISO, so the newest-first order below is by time (any other date form Date.parse takes sorts wrongly as text).
      mine[cell] = { at: new Date(at).toISOString(), layout: layout as Record<string, unknown> };
    }
    const keep = Object.entries(mine).sort((a, b) => b[1].at.localeCompare(a[1].at)).slice(0, DOCK_LAYOUT_MAX_CELLS);
    out[app] = Object.fromEntries(keep);
  }
  return out;
}

/** A cell's saved layout in an app, if any. */
export function dockLayoutOf(all: DockLayouts | undefined, app: string, cell: string): DockLayoutEntry | undefined {
  return all?.[app]?.[cell] ?? undefined;
}
