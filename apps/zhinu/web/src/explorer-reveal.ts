/**
 * "Show in explorer" for a file of the open design (D0158, using D0139's
 * reveal): the explorer opens, unfolds the way to the file, scrolls to it and
 * marks it. `path` is the file's path in the design's folder ("sims/main.cir");
 * the explorer finds it in whichever root shows the design.
 */
import { useSyncExternalStore } from "react";
import { filesWindow } from "@qixi/workbench";

let value: { path: string; n: number } | undefined;
const fns = new Set<() => void>();

export const explorerReveal = {
  get: () => value,
  subscribe(f: () => void) {
    fns.add(f);
    return () => void fns.delete(f);
  },
};

export function revealInExplorer(path: string): void {
  value = { path, n: (value?.n ?? 0) + 1 };
  for (const f of fns) f();
  // The Files window on its Files tab (D0462).
  filesWindow.set("files");
  window.dispatchEvent(new CustomEvent("zhinu-panel", { detail: "explorer" }));
}

export const useExplorerReveal = () => useSyncExternalStore(explorerReveal.subscribe, explorerReveal.get);
