/**
 * Whether 3D views show the view cube, its axes and the buttons round it (batch 50 item 16; Ben, 2026-12-26, on a phone:
 * "I'd have this off by default since gets in the way"). On by default on a wider screen, off on a phone's. Kept in this
 * browser, one choice for each kind of screen, so a phone's doesn't change the laptop's. Changed by the command "View
 * cube" (settings/commands.ts) and by the chat's set_preference (`view.setLocal`).
 */
import { useSyncExternalStore } from "react";

export type ScreenKind = "phone" | "computer";
/** This window's kind, by narrowWindow's width (windows.tsx; not imported, to keep this small). */
export const screenKind = (): ScreenKind => (typeof window !== "undefined" && window.innerWidth <= 700 ? "phone" : "computer");

const KEY = "qixi.viewCube.";
const chosen: Partial<Record<ScreenKind, boolean>> = {};
const listeners = new Set<() => void>();

export function viewCubeShown(kind: ScreenKind = screenKind()): boolean {
  if (chosen[kind] === undefined) {
    try {
      const kept = globalThis.localStorage?.getItem(KEY + kind);
      if (kept === "1" || kept === "0") chosen[kind] = kept === "1";
    } catch {
      /* private window: the default */
    }
  }
  return chosen[kind] ?? kind === "computer";
}

export function setViewCubeShown(on: boolean, kind: ScreenKind = screenKind()): void {
  chosen[kind] = on;
  try {
    globalThis.localStorage?.setItem(KEY + kind, on ? "1" : "0");
  } catch {
    /* private window: for this page only */
  }
  for (const l of listeners) l();
}

/** An agent's `view.setLocal`: each kind of screen it names; the words for the note that says who changed it. */
export function applyViewCube(v: Partial<Record<ScreenKind, boolean>> | undefined): string {
  return (["phone", "computer"] as const).flatMap((k) => {
    const on = v?.[k];
    if (on === undefined) return [];
    setViewCubeShown(on, k);
    return [`the view cube to ${on ? "shown" : "hidden"} on ${k === "phone" ? "phones" : "computers"}`];
  }).join(" and ");
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  window.addEventListener("resize", l);
  return () => (listeners.delete(l), window.removeEventListener("resize", l));
};
export const useViewCubeShown = (): boolean => useSyncExternalStore(subscribe, () => viewCubeShown(), () => true);
