/** Whether this tab shares a scope (Qixi Q0116): set by bench/share.ts, and all the first screen knows of it, so Lab's code comes only with Lab. */
import { useSyncExternalStore } from "react";

let on = false;
const listeners = new Set<() => void>();
export const scopeSharing = (now: boolean): void => {
  if (now === on) return;
  on = now;
  for (const l of listeners) l();
};
export const useScopeSharing = (): boolean => useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), () => on);
