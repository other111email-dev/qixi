/** Over which windows a phone's talk is see-through (pref `clearTalk`; Ben, 2026-12-30: good over a drawing, not over text). */
import { TALK_WINDOWS, type TalkWindow } from "@zhinu/core";
import { useEffect, useSyncExternalStore } from "react";

let wanted: readonly string[] = [];
const fns = new Set<() => void>();
const set = (l: readonly string[]) => {
  wanted = l;
  for (const f of [...fns]) f();
};
/** The person's choice, told by the app that has their preferences. */
export function useClearTalk(windows: readonly TalkWindow[] | undefined): void {
  const key = windows?.join(" ") ?? "";
  useEffect(() => {
    set(key ? key.split(" ") : []);
    return () => set([]);
  }, [key]);
}
/** The window of the list that a panel of the dock is, by its component. */
export const talkWindowOf = (component: string): TalkWindow => TALK_WINDOWS.find((w) => (w.panels as readonly string[]).includes(component))?.id ?? "other";
/** Clear only where every window seen was chosen: the talk may lie over either of two. */
export const isClear = (chosen: readonly string[], seen: readonly string[]): boolean => seen.length > 0 && seen.every((c) => chosen.includes(talkWindowOf(c)));
export const useClearOver = (seen: readonly string[]): boolean => isClear(useSyncExternalStore((f) => (fns.add(f), () => void fns.delete(f)), () => wanted, () => wanted), seen);
