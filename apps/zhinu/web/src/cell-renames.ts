/**
 * Cells whose id this page has seen change (Qixi Q0084): an old link opened (`?design=my/knob-arm` is `knob-arm`), or a
 * KiCad file kept as a cell for the first time. The session says so; what holds a cell's id in the page (its windows)
 * goes on with the new one, so the page never shows one cell as two.
 */
import { useSyncExternalStore } from "react";

let names: ReadonlyMap<string, string> = new Map();
const fns = new Set<() => void>();

export function cellRenamed(from: string, to: string): void {
  if (from === to || names.get(from) === to) return;
  const next = new Map([...names].map(([k, v]) => [k, v === from ? to : v] as const));
  next.delete(to);
  names = next.set(from, to);
  for (const f of told) f(from, to);
  for (const f of fns) f();
}
const told = new Set<(from: string, to: string) => void>();
/** For what is kept outside React under a cell's id (the unsaved texts). */
export const onCellRenamed = (f: (from: string, to: string) => void): void => void told.add(f);
const subscribe = (f: () => void) => {
  fns.add(f);
  return () => void fns.delete(f);
};
export const cellNow = (id: string): string => names.get(id) ?? id;
/** Today's id of a cell this page holds; drawn again when it changes. */
export const useCellNow = <T extends string | undefined>(id: T): T => {
  const now = useSyncExternalStore(subscribe, () => names);
  return (id === undefined ? id : (now.get(id) ?? id)) as T;
};
