/**
 * The Files window, one window with two tabs, Workspace and Files, the same in Zhinü and Niulang (batch 25 c16,
 * Zhinü D0462, Niulang 0219). Ben, 2026-12-03: "having "Files" button in top bar open the window, and inside the
 * window have two tabs for "Workspace" and "Files"" · "lets keep "Files" button name, also because shorter and less
 * space".
 *
 * Before, Workspace (then "Items") and Files were two dock panels in one window: closing the window and pressing Files
 * brought back only Files. Now they are one dock panel (`FILES_PANEL`), so the button always opens both, they can't be
 * dragged apart, and Pop out / Maximise / Close act on both. The two tabs are drawn in the window's own bar by
 * `WindowTab` (as the chat's ☰ is, D0446); a page starts on the Workspace, and
 * keeps the tab last used while it is open (batch 50, Ben: "Can you have files sidetab default to display workspace
 * instead of files?").
 */
import { KbRow } from "../kbs/KbRow.tsx";
import { usePhoneLayout } from "./narrow.ts";
import { closePanel } from "./before-close.ts";
import type { IDockviewPanelHeaderProps } from "dockview-react";
import { type ReactNode, useEffect, useRef, useSyncExternalStore } from "react";

/** The Files window's dock panel id, in both apps. */
export const FILES_PANEL = "explorer";

export type FilesTab = "workspace" | "files";
const NAMES: Record<FilesTab, string> = { workspace: "Workspace", files: "Files" };

let app = "qixi";
let tab: FilesTab = "workspace";
let readFor: string | undefined;
const fns = new Set<() => void>();
const keyOf = () => `${app}.filesTab`;

function read(): void {
  if (readFor === app) return;
  readFor = app;
  try {
    const t = sessionStorage.getItem(keyOf());
    if (t === "workspace" || t === "files") tab = t;
  } catch {
    /* no storage: the Workspace */
  }
}

/** Which tab the Files window shows; set by its tabs, by "Show in Files" (files) and by asking for the workspace. */
export const filesWindow = {
  /** The app whose tab is kept, also when the page loads itself again (setUpWindows calls it). */
  app(name: string): void {
    if (name === app) return;
    app = name;
    readFor = undefined;
    tab = "workspace";
    read();
    for (const f of fns) f();
  },
  get(): FilesTab {
    read();
    return tab;
  },
  set(t: FilesTab): void {
    read();
    if (t === tab) return;
    tab = t;
    try {
      sessionStorage.setItem(keyOf(), t);
    } catch {
      /* not remembered */
    }
    for (const f of fns) f();
  },
  subscribe(f: () => void): () => void {
    fns.add(f);
    return () => void fns.delete(f);
  },
};

export const useFilesTab = (): FilesTab => useSyncExternalStore(filesWindow.subscribe, filesWindow.get);

function FilesTabs({ front }: { front?: () => void }) {
  const on = useFilesTab();
  return (
    <>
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
            front?.();
          }}
        >
          {NAMES[t]}
        </button>
      ))}
    </>
  );
}

/** The window's two tabs, in its bar (drawn by `WindowTab` for `FILES_PANEL`). */
export function FilesWindowTab({ api, containerApi, hideClose }: IDockviewPanelHeaderProps & { hideClose: boolean }) {
  // A phone's window has no title (Q0126): its two tabs are in the window.
  const narrow = usePhoneLayout() && api.location.type !== "popout";
  // dockview makes the window's tab a role="tab"; with the two tabs inside it, it is only their frame (no tab in a tab),
  // so "the Files tab" is this window's Files tab and nothing else.
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const say = () => frame.current?.closest(".dv-tab")?.setAttribute("role", "presentation");
    say();
    const moved = containerApi.onDidMovePanel(say); // a moved tab is a new element
    return () => moved.dispose();
  }, [containerApi]);
  return (
    <div ref={frame} className="dv-default-tab files-tab" role="tablist" aria-label="Workspace and Files">
      {!narrow && <FilesTabs front={() => api.setActive()} />}
      {!hideClose && (
        <button type="button" className="dv-default-tab-action" aria-label="Close tab" onPointerDown={(e) => e.preventDefault()} onClick={(e) => { e.preventDefault(); closePanel({ id: api.id, api }); }}>
          ×
        </button>
      )}
    </div>
  );
}

/**
 * The window's body. On a server with several knowledge bases, the one it shows is named above both tabs (Qixi Q0118). Both tabs stay mounted (a filter typed, a folder opened, a scroll position survive switching), the
 * one not shown is hidden.
 */
export function FilesWindow({ workspace, files }: { workspace: ReactNode; files: ReactNode }) {
  const on = useFilesTab(), narrow = usePhoneLayout();
  return (
    <div className="files-window" data-ink-taps>
      {narrow && <div className="files-tab in-window" role="tablist" aria-label="Workspace and Files"><FilesTabs /></div>}
      <KbRow />
      <div className="files-window-pane" role="tabpanel" aria-label="Workspace" hidden={on !== "workspace"} data-files-pane="workspace">{workspace}</div>
      <div className="files-window-pane" role="tabpanel" aria-label="Files" hidden={on !== "files"} data-files-pane="files">{files}</div>
    </div>
  );
}
