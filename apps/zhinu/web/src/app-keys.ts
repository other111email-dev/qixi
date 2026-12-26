/**
 * Zhinü's keys on the shell's key listener (@qixi/workbench shell/keys.ts; Zhinü next-batch item 16,
 * shared in batch 11 item 9, D0256).
 *
 * App-wide actions (`APP_ACTIONS` in core keymap.ts) are done whatever is open; schematic actions go to the
 * front schematic view (views.ts), whichever window it is in, and with none open a short toast says to open
 * one. Typing, dialogs, `data-own-keys` windows and keys already used are left alone (the shell's rules).
 */
import { APP_ACTIONS, type EditAction, type Keymap } from "@zhinu/core";
import { handleAppKey, releaseSelects, type ShellKeys, typingIn } from "@qixi/workbench";
import { threeDKeys } from "./three-d-windows.ts";
import { views } from "./views.ts";

export { releaseSelects, typingIn };

export interface AppKeys {
  keymap: Keymap;
  /** A dialog that takes the keys itself is open (hotkey list, new design…). */
  blocked(): boolean;
  /** Do an app-wide action. */
  run(action: EditAction): void;
  notify(text: string): void;
}

/** Schematic keys that say nothing with no schematic: they mean something elsewhere too (Esc, copy, paste, Delete, Space). */
const QUIET = new Set<EditAction>(["cancel", "talk", "copy", "paste", "remove"]);
const APP = new Set<EditAction>(APP_ACTIONS);

const shell = (k: AppKeys): ShellKeys<EditAction> => ({
  keymap: k.keymap,
  blocked: k.blocked,
  app: APP,
  run: k.run,
  other(e, action) {
    // A 3D window or a sketch is in front (Qixi Q0089): a schematic's key does nothing to a schematic behind it.
    if (threeDKeys.here()) return;
    const front = views.front();
    const keys = front ? views.keysOf(front) : undefined;
    if (keys) {
      if (keys(e)) e.preventDefault();
      return;
    }
    if (!QUIET.has(action) && !e.repeat) k.notify("Open a schematic first: that key works on a schematic.");
  },
});

let current: ShellKeys<EditAction> | undefined;
/** The app sets what its keys do (from App's render, so it is always the newest). */
export function setAppKeys(k: AppKeys): void {
  current = shell(k);
}

/** What a key does, for the window it was pressed in. Exported for tests. */
export function onAppKey(e: KeyboardEvent, k?: AppKeys): void {
  // Niulang's own keys first while one of its windows is in front; the page's (find, new cell…) still work there.
  if (threeDKeys.take(e)) return;
  handleAppKey(e, k ? shell(k) : current);
}

const installed = new WeakSet<Window>();
/** Listen in this window (main or pop-out). Safe to call again. */
export function installAppKeys(win: Window): void {
  if (installed.has(win)) return;
  installed.add(win);
  win.addEventListener("keydown", (e) => onAppKey(e));
  releaseSelects(win);
}
