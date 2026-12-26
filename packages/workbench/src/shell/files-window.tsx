/**
 * The Files window, one window with two tabs, Workspace and Files, the same in Zhinü and Niulang (batch 25 c16,
 * Zhinü D0462, Niulang 0219). Ben, 2026-12-03: "having "Files" button in top bar open the window, and inside the
 * window have two tabs for "Workspace" and "Files"" · "lets keep "Files" button name, also because shorter and less
 * space".
 *
 * Before, Workspace (then "Items") and Files were two dock panels in one window: closing the window and pressing Files
 * brought back only Files. Now they are one dock panel (`FILES_PANEL`), so the button always opens both, they can't be
 * dragged apart, and Pop out / Maximise / Close act on both. The two tabs are drawn in the window's own bar by
 * `WindowTab` (as the chat's ☰ is, D0446); the window opens on the tab last used (remembered per app).
 */
import { closePanel } from "./before-close.ts";
import type { IDockviewPanelHeaderProps } from "dockview-react";
import { type ReactNode, useCallback, useSyncExternalStore } from "react";

/** The Files window's dock panel id, in both apps. */
export const FILES_PANEL = "explorer";

export type FilesTab = "workspace" | "files";
const NAMES: Record<FilesTab, string> = { workspace: "Workspace", files: "Files" };

let app = "qixi";
let tab: FilesTab = "files";
/** Shown for now and not remembered: `tab` is what the person chose. */
let shown: FilesTab | undefined;
let readFor: string | undefined;
const fns = new Set<() => void>();
const keyOf = () => `${app}.filesTab`;

function read(): void {
  if (readFor === app) return;
  readFor = app;
  try {
    const t = localStorage.getItem(keyOf());
    if (t === "workspace" || t === "files") tab = t;
  } catch {
    /* no storage (a private window): Files */
  }
}

/** Which tab the Files window shows; set by its tabs, by "Show in Files" (files) and by asking for the workspace. */
export const filesWindow = {
  /** The app whose last-used tab is remembered (setUpWindows calls it). */
  app(name: string): void {
    if (name === app) return;
    app = name;
    readFor = undefined;
    read();
    for (const f of fns) f();
  },
  get(): FilesTab {
    read();
    return shown ?? tab;
  },
  set(t: FilesTab): void {
    read();
    if (t === tab && !shown) return;
    shown = undefined;
    tab = t;
    try {
      localStorage.setItem(keyOf(), t);
    } catch {
      /* not remembered */
    }
    for (const f of fns) f();
  },
  /** Show a tab without remembering it; undefined: back to the person's own. A tab they pick ends it. */
  show(t: FilesTab | undefined): void {
    if (t === shown) return;
    shown = t;
    for (const f of fns) f();
  },
  /** This browser has a last-used tab for the app; without one an app may choose what it starts on. */
  remembered(): boolean {
    try {
      return localStorage.getItem(keyOf()) !== null;
    } catch {
      return false;
    }
  },
  subscribe(f: () => void): () => void {
    fns.add(f);
    return () => void fns.delete(f);
  },
};

export const useFilesTab = (): FilesTab => useSyncExternalStore(filesWindow.subscribe, filesWindow.get);

/** The window's two tabs, in its bar (drawn by `WindowTab` for `FILES_PANEL`). */
export function FilesWindowTab({ api, hideClose }: IDockviewPanelHeaderProps & { hideClose: boolean }) {
  const on = useFilesTab();
  // dockview makes the window's tab a role="tab"; with the two tabs inside it, it is only their frame (no tab in a tab),
  // so "the Files tab" is this window's Files tab and nothing else.
  const frame = useCallback((el: HTMLDivElement | null) => el?.closest(".dv-tab")?.setAttribute("role", "presentation"), []);
  return (
    <div ref={frame} className="dv-default-tab files-tab" role="tablist" aria-label="Workspace and Files">
      {(["workspace", "files"] as const).map((t) => (
        <button
          key={t}
          type="button"
          role="tab"
          className={`files-tab-button${on === t ? " on" : ""}`}
          aria-selected={on === t}
          data-files-tab={t}
          title={t === "workspace" ? "Your workspace: the cells you work under and their trees" : "The knowledge base's files (under the hood)"}
          // A press here picks the tab; a drag still moves the window (dockview starts its drag on pointer move).
          onClick={(e) => {
            e.stopPropagation();
            filesWindow.set(t);
            api.setActive();
          }}
        >
          {NAMES[t]}
        </button>
      ))}
      {!hideClose && (
        <button type="button" className="dv-default-tab-action" aria-label="Close tab" onPointerDown={(e) => e.preventDefault()} onClick={(e) => { e.preventDefault(); closePanel({ id: api.id, api }); }}>
          ×
        </button>
      )}
    </div>
  );
}

/**
 * The window's body: both tabs stay mounted (a filter typed, a folder opened, a scroll position survive switching), the
 * one not shown is hidden.
 */
export function FilesWindow({ workspace, files }: { workspace: ReactNode; files: ReactNode }) {
  const on = useFilesTab();
  return (
    <div className="files-window">
      <div className="files-window-pane" role="tabpanel" aria-label="Workspace" hidden={on !== "workspace"} data-files-pane="workspace">{workspace}</div>
      <div className="files-window-pane" role="tabpanel" aria-label="Files" hidden={on !== "files"} data-files-pane="files">{files}</div>
    </div>
  );
}
