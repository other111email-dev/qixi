/** The cells an agent made that the person hasn't seen yet, for one line about them (AgentMade.tsx). */
import type { Prefs } from "@zhinu/core";

export interface Made { cell: string; title: string; at: number }

/** The newest last; one made again under the same id once. */
export const withMade = (list: readonly Made[], m: Made): Made[] => [...list.filter((x) => x.cell !== m.cell), m];

/** Without the cell shown here, and those opened since in either app. The same list when nothing changed. */
export function openedSince(list: Made[], shown: string | undefined, recent: Prefs["recent"]): Made[] {
  const at = (cell: string) => Math.max(0, ...Object.values(recent ?? {}).flatMap((l) => (l ?? []).filter((e) => e.id === cell).map((e) => Date.parse(e.at) || 0)));
  const left = list.filter((m) => m.cell !== shown && at(m.cell) < m.at);
  return left.length === list.length ? list : left;
}
