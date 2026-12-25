/** Whose Play and Step buttons are on screen in the Code window, so the Plot beside it doesn't show them again (D0530). */
import { useSyncExternalStore } from "react";

let shown: string | undefined;
const listeners = new Set<() => void>();
const set = (program: string | undefined) => {
  if (program === shown) return;
  shown = program;
  listeners.forEach((f) => f());
};
/** Watch these buttons for as long as they exist; hidden behind another tab or in another browser window they don't count. */
export function watchControls(el: Element, program: string): () => void {
  const see = new IntersectionObserver((e) => set(e.at(-1)!.isIntersecting ? program : undefined));
  see.observe(el);
  return () => (see.disconnect(), set(undefined));
}
export const useControlsInView = (): string | undefined => useSyncExternalStore((f) => (listeners.add(f), () => void listeners.delete(f)), () => shown);
