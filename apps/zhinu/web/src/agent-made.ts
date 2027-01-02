/** The cells an agent made that the person hasn't seen yet, for one line about them (AgentMade.tsx). */
import type { Prefs } from "@zhinu/core";

export interface Made { cell: string; title: string; at: number; /** Shown in 3D: it has no schematic. */ threeD?: boolean }

/** The newest last; one made again under the same id once. */
export const withMade = (list: readonly Made[], m: Made): Made[] => [...list.filter((x) => x.cell !== m.cell), m];

/** Those left when these cells were put away in another page of the same browser. The same list when none was here. */
export function without(list: Made[], cells: readonly string[]): Made[] {
  const left = list.filter((m) => !cells.includes(m.cell));
  return left.length === list.length ? list : left;
}

/** Without the cell shown here, and those opened since in either app. The same list when nothing changed. */
export function openedSince(list: Made[], shown: string | undefined, recent: Prefs["recent"]): Made[] {
  const at = (cell: string) => Math.max(0, ...Object.values(recent ?? {}).flatMap((l) => (l ?? []).filter((e) => e.id === cell).map((e) => Date.parse(e.at) || 0)));
  const left = list.filter((m) => m.cell !== shown && at(m.cell) < m.at);
  return left.length === list.length ? list : left;
}
