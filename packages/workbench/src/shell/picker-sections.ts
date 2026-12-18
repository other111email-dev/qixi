/**
 * The sections of the top-bar dropdown both apps share (batch 16 item 12, Zhinü D0361, Niulang D0106): This
 * project, Recent, All. Pure, so the apps' lists are tested without a browser; `useRecent` keeps the person's
 * recent list in their prefs on the session server.
 */
import { agoWords, pushRecent, RECENT_SHOW, type RecentEntry } from "@zhinu/core";
import { useEffect, useRef, useState } from "react";
import type { PickerItem, PickerSection } from "./DesignPicker.tsx";

export type { PickerItem, PickerSection };

/** Rows per group in All before "+ N more: type to filter". */
export const ALL_ROWS_PER_GROUP = 4;

/** The Recent section's rows: the newest `RECENT_SHOW` that still exist, each with "5 min ago"; not `open` (it heads This project). */
export function recentRows(recent: readonly RecentEntry[] | undefined, items: readonly PickerItem[], now = Date.now(), open?: string): PickerItem[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  const out: PickerItem[] = [];
  for (const e of recent ?? []) {
    const i = byId.get(e.id);
    if (!i || i.id === open || out.some((o) => o.id === i.id)) continue;
    const { group: _g, ...rest } = i;
    out.push({ ...rest, hint: agoWords(e.at, now) });
    if (out.length >= RECENT_SHOW) break;
  }
  return out;
}

/** `items` grouped in the order of `groups` (`[key, header]`), by title within a group; keys not listed go last under `rest`. */
export function groupRows<T>(items: readonly T[], keyOf: (i: T) => string, row: (i: T) => Omit<PickerItem, "group">, groups: readonly (readonly [string, string])[], rest = "Other"): PickerItem[] {
  const known = new Set(groups.map(([k]) => k));
  const sorted = (xs: T[]) => xs.map(row).sort((a, b) => a.label.localeCompare(b.label));
  return [
    ...groups.flatMap(([k, header]) => sorted(items.filter((i) => keyOf(i) === k)).map((r) => ({ ...r, group: header }))),
    ...sorted(items.filter((i) => !known.has(keyOf(i)))).map((r) => ({ ...r, group: rest })),
  ];
}

/** The three sections, top to bottom; Recent and This project are left out when empty. */
export function pickerSections(p: { project: PickerItem[]; projectNote?: string; recent: PickerItem[]; all: PickerItem[]; allNote?: string; rowsPerGroup?: number }): PickerSection[] {
  return [
    ...(p.project.length ? [{ id: "project", title: "This project", ...(p.projectNote ? { note: p.projectNote } : {}), items: p.project }] : []),
    ...(p.recent.length ? [{ id: "recent", title: "Recent", items: p.recent }] : []),
    { id: "all", title: "All", note: p.allNote ?? `${p.all.length}`, items: p.all, limit: p.rowsPerGroup ?? ALL_ROWS_PER_GROUP },
  ];
}

interface PrefsClient {
  call(method: "prefs.get", params: Record<string, never>): Promise<{ recent?: Partial<Record<string, RecentEntry[]>> }>;
  call(method: "prefs.set", params: { prefs: { recent: Record<string, RecentEntry[]> } }): Promise<{ recent?: Partial<Record<string, RecentEntry[]>> }>;
}

/**
 * The person's recently opened things in `app`, newest first, from their prefs (survives a reload and another
 * browser). Whenever `openId` changes to something new, it goes to the front and the list is saved. Without a
 * client (offline): an empty list.
 */
export function useRecent(client: unknown, app: string, openId: string | undefined): RecentEntry[] {
  const c = client as PrefsClient | undefined;
  const [list, setList] = useState<RecentEntry[]>();
  const listRef = useRef<RecentEntry[] | undefined>(undefined);
  listRef.current = list;
  useEffect(() => {
    if (!c) return;
    let live = true;
    c.call("prefs.get", {}).then((p) => live && setList(p.recent?.[app] ?? []), () => live && setList([]));
    return () => { live = false; };
  }, [c, app]);
  const loaded = list !== undefined;
  useEffect(() => {
    const cur = listRef.current;
    // Already at the front: only its time is refreshed, when it's older than a minute (opened again later, e.g. on
    // the next start), so Recent says when it was last opened, not first. Batch-16 merge fix: a stale front entry
    // (here written under companion.spec's fake 2026-09-02 clock) kept its old date.
    if (!c || !openId || !cur || (cur[0]?.id === openId && Date.now() - Date.parse(cur[0].at) < 60_000)) return;
    const next = pushRecent(cur, openId, new Date().toISOString());
    setList(next);
    void c.call("prefs.set", { prefs: { recent: { [app]: next } } }).then((p) => p.recent?.[app] && setList(p.recent[app]), () => undefined);
  }, [c, app, openId, loaded]);
  return list ?? [];
}
