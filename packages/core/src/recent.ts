/**
 * Recently opened things, per person and per app (batch 16 item 12, Zhinü D0361, Niulang D0106): the top-bar
 * dropdown's Recent section. Kept by the session server in the person's prefs (`recent`), like the theme, so it
 * survives a reload and another browser. Each app's list is its own ("zhinu", "niulang"), cell ids (Qixi Q0084),
 * newest first, at most `RECENT_KEEP` entries.
 */
import type { Prefs } from "./keymap.ts";
import { joinWorkspace } from "./prefs-cells.ts";

export interface RecentEntry {
  /** A cell's id. */
  id: string;
  /** When it was opened (ISO time). */
  at: string;
}

/**
 * How many entries each app keeps: every Workspace cell's "opened … ago" and its place in the Workspace's order
 * (batch 26 d4; core review 6: 10 dropped the rest), plus a few beyond. The cell search shows `RECENT_SHOW` of others.
 */
export const RECENT_KEEP = 100;
export const RECENT_SHOW = 5;

/** `list` with `id` opened at `at`: moved (or added) to the front, the oldest dropped past `RECENT_KEEP`. */
export function pushRecent(list: readonly RecentEntry[] | undefined, id: string, at: string): RecentEntry[] {
  return [{ id, at }, ...(list ?? []).filter((e) => e.id !== id)].slice(0, RECENT_KEEP);
}

/** "just now", "5 min ago", "3 h ago", "yesterday", "4 days ago", or the date. */
export function agoWords(at: string, now = Date.now()): string {
  const t = Date.parse(at);
  if (!Number.isFinite(t)) return "";
  const s = Math.max(0, (now - t) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 2 * 86400) return "yesterday";
  if (s < 14 * 86400) return `${Math.floor(s / 86400)} days ago`;
  return new Date(t).toISOString().slice(0, 10);
}

/**
 * Checks a `recent` patch (the session's prefs.set): `{ <app>: [{ id, at }] }`. Each app in the patch is merged into
 * that app's list: one entry per id with its newest time, newest first, trimmed to `RECENT_KEEP`; other apps are kept.
 * Merged, not replaced (batch 26 core review 7): each window writes the list from its own copy of the prefs, so a
 * replace let the last writer drop what another window had just pushed.
 */
export function checkRecent(patch: unknown, cur: Prefs["recent"] = {}): NonNullable<Prefs["recent"]> {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new Error("recent is { <app>: [{ id, at }] }");
  const out: NonNullable<Prefs["recent"]> = { ...cur };
  for (const [app, list] of Object.entries(patch as Record<string, unknown>)) {
    if (!/^[a-z][a-z0-9-]{0,31}$/.test(app)) throw new Error(`recent: "${app}" isn't an app name`);
    if (!Array.isArray(list)) throw new Error(`recent.${app} is a list of { id, at }`);
    const newest = new Map<string, RecentEntry>();
    const keep = (e: RecentEntry) => {
      const had = newest.get(e.id);
      if (!had || Date.parse(e.at) > Date.parse(had.at)) newest.set(e.id, e);
    };
    for (const e of list as unknown[]) {
      const { id, at } = (e ?? {}) as { id?: unknown; at?: unknown };
      if (typeof id !== "string" || !id || id.length > 300) throw new Error(`recent.${app}: each entry has an id`);
      if (typeof at !== "string" || !Number.isFinite(Date.parse(at))) throw new Error(`recent.${app}: "${id}" needs a time (at)`);
      keep({ id, at });
    }
    for (const e of cur[app] ?? []) keep(e);
    out[app] = [...newest.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, RECENT_KEEP);
  }
  return out;
}

/** At most this many cells in a person's Workspace (L7, D0456); 100 since the two apps' lists of 50 are one (Qixi Q0084). */
export const WORKSPACE_KEEP = 100;

/**
 * The cells a person keeps in their Workspace (batch 25 L7, Zhinü D0456; D0452 §2: "per person, saved, reopens as
 * left"): `{ cells: ["<cell id>", …] }` in the order they were added, the same in both apps (Qixi Q0084). A patch with
 * `cells` is the whole list. One under an app's name, as pages and agents from before send it, only adds its cells: it
 * was written from that app's own list, and what it leaves out may be the other app's.
 */
export function checkWorkspaceCells(patch: unknown, cur: Prefs["workspace"] = {}): NonNullable<Prefs["workspace"]> {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new Error("workspace is { cells: [<cell id>, …] }");
  const { cells, ...old } = patch as Record<string, unknown>;
  const read = (name: string, list: unknown): string[] => {
    if (!/^[a-z][a-z0-9-]{0,31}$/.test(name)) throw new Error(`workspace: "${name}" isn't an app name`);
    if (!Array.isArray(list)) throw new Error(`workspace.${name} is a list of cell ids`);
    for (const id of list as unknown[]) if (typeof id !== "string" || !id || id.length > 300) throw new Error(`workspace.${name}: each entry is a cell id`);
    return list as string[];
  };
  const now = cells === undefined ? joinWorkspace(cur) : read("cells", cells);
  const added = Object.entries(old).flatMap(([app, list]) => read(app, list));
  // Over the cap, the earliest added go: a cell just added (at the end) is never the one dropped (batch 30 W: the
  // 51st cell added from Find a cell… vanished, with a toast saying it was added).
  return { cells: [...new Set([...now, ...added])].slice(-WORKSPACE_KEEP) };
}
