/**
 * A cell this page has open got another id (Qixi Q0084): an old link opened (`?design=my/knob-arm` is `knob-arm`), or a
 * KiCad file became a cell at its first save. The session says so, and what holds the id in the page at that moment (its
 * windows, unsaved texts, an open Draw text) goes on with the new one. Told once and not kept: the old name may be
 * used again later, for another cell.
 */
import { useRef } from "react";

export interface CellRename {
  from: string;
  to: string;
  /** Only by its folder's name (an old link): what was typed for `from` isn't handed to it. */
  guess?: boolean;
}
const told = new Set<(r: CellRename) => void>();
export const onCellRenamed = (f: (r: CellRename) => void): (() => void) => {
  told.add(f);
  return () => void told.delete(f);
};

let last: CellRename | undefined, arrived = false;
export function cellRenamed(from: string, to: string, guess?: boolean): void {
  if (from === to) return;
  last = { from, to, ...(guess ? { guess } : {}) };
  arrived = false;
  for (const f of told) f(last);
}
/** Whether going from `was` to `now` is the same cell under its new id, not another cell opened. A guess isn't sure to be: nothing is carried over. */
export const sameCell = (was: string | undefined, now: string | undefined): boolean => was === now || (last !== undefined && !last.guess && last.from === was && last.to === now);

/** The page shows this cell now (App.tsx, once what goes by `sameCell` has looked): a new id is forgotten when the page goes on from it, since its old name may be another cell's by then. */
export function cellShown(id: string | undefined): void {
  if (id === last?.to) arrived = true;
  else if (arrived || id !== last?.from) last = undefined;
}

/**
 * A number that changes when another cell is opened and stays when the same cell goes on under its new id: what a window
 * resets for another cell (its page, its open details) goes by this, not by the id.
 */
export function useCellVisit(cell: string | undefined): number {
  const at = useRef({ cell, n: 0 });
  if (at.current.cell !== cell) at.current = { cell, n: at.current.n + (sameCell(at.current.cell, cell) ? 0 : 1) };
  return at.current.n;
}

/** A window's parameters with the new id where they had the old one; undefined: it isn't about that cell. */
export function renamedParams(params: Record<string, unknown> | undefined, r: CellRename): Record<string, unknown> | undefined {
  const keys = ["cell", "cellId"].filter((k) => params?.[k] === r.from);
  return keys.length ? { ...params, ...Object.fromEntries(keys.map((k) => [k, r.to])) } : undefined;
}
