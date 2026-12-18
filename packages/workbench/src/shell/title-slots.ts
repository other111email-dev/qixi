/**
 * A window whose purple bar shows more than a plain title (batch 25 c11 / L7 / c12, Zhinü D0456, D0458): the panel
 * claims its bar, the window's title tab gives it an element there, and the panel draws into it with a React portal
 * (so what it draws keeps the panel's own context: its cell, its find). Other windows keep the plain title.
 *
 * Ben, 2026-12-03: "or what if we put in purple part, also cuts redundancy, then can completely get rid of white".
 */
import { useEffect, useSyncExternalStore } from "react";

const claimed = new Map<string, number>();
const slots = new Map<string, HTMLElement>();
const fns = new Set<() => void>();
let rev = 0;
const changed = () => {
  rev++;
  for (const f of fns) f();
};
const subscribe = (f: () => void) => {
  fns.add(f);
  return () => void fns.delete(f);
};

export const titleSlots = {
  subscribe,
  rev: () => rev,
  /** Whether the panel draws its own bar. */
  claimed: (panelId: string) => (claimed.get(panelId) ?? 0) > 0,
  claim(panelId: string): () => void {
    claimed.set(panelId, (claimed.get(panelId) ?? 0) + 1);
    changed();
    return () => {
      const n = (claimed.get(panelId) ?? 1) - 1;
      if (n > 0) claimed.set(panelId, n);
      else claimed.delete(panelId);
      changed();
    };
  },
  /** The title tab's element for the panel (the tab sets it when it mounts; a pop-out remounts it in the other window). */
  setSlot(panelId: string, el: HTMLElement): void {
    if (slots.get(panelId) === el) return;
    slots.set(panelId, el);
    changed();
  },
  /** The tab's element went (only that one: the pop-out's new tab may have come first). */
  dropSlot(panelId: string, el: HTMLElement): void {
    if (slots.get(panelId) !== el) return;
    slots.delete(panelId);
    changed();
  },
  slot: (panelId: string) => slots.get(panelId),
};

/** In a panel: claim the window's bar and get the element to portal into (undefined until the tab is there). */
export function useTitleSlot(panelId: string | undefined, on = true): HTMLElement | undefined {
  useEffect(() => (panelId && on ? titleSlots.claim(panelId) : undefined), [panelId, on]);
  useSyncExternalStore(subscribe, titleSlots.rev);
  return panelId && on ? titleSlots.slot(panelId) : undefined;
}

/** In the title tab: whether its panel draws its own bar. */
export function useTitleClaimed(panelId: string): boolean {
  useSyncExternalStore(subscribe, titleSlots.rev);
  return titleSlots.claimed(panelId);
}
