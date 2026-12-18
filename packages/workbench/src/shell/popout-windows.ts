/**
 * The popped-out OS windows open now (batch 37 s7, D0107 amended, Qixi Q0030): each gets its own Draw canvas, so the
 * one ink layer (UniversalInk) asks this list which windows to draw into. Fed by `setUpWindows` (windows.tsx) from the
 * dock's pop-out events, in both apps; a window leaves the list when the dock takes its group back or the window goes.
 */
import { useSyncExternalStore } from "react";

let list: Window[] = [];
const fns = new Set<() => void>();
const emit = () => fns.forEach((f) => f());

export const popoutWindows = {
  list: (): readonly Window[] => list,
  add(w: Window) {
    if (list.includes(w) || w === window) return;
    list = [...list, w];
    // Closed with the OS's ×: gone at once, before the dock's own watch notices.
    w.addEventListener("pagehide", () => popoutWindows.remove(w), { once: true });
    emit();
  },
  remove(w: Window) {
    if (!list.includes(w)) return;
    list = list.filter((x) => x !== w);
    emit();
  },
  subscribe(f: () => void) {
    fns.add(f);
    return () => void fns.delete(f);
  },
};

const none: readonly Window[] = [];
/** The pop-outs open now (re-renders when one opens or closes). */
export const usePopoutWindows = () => useSyncExternalStore(popoutWindows.subscribe, popoutWindows.list, () => none);
