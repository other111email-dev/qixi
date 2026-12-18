/**
 * Zhinü's keys on the shell's key listener (@qixi/workbench shell/keys.ts; Zhinü next-batch item 16,
 * shared in batch 11 item 9, D0256).
 *
 * App-wide actions (`APP_ACTIONS` in core keymap.ts) are done whatever is open; schematic actions go to the
 * front schematic view (views.ts), whichever window it is in, and with none open a short toast says to open
 * one. Typing, dialogs, `data-own-keys` windows and keys already used are left alone (the shell's rules).
 */
import { APP_ACTIONS, type EditAction, type Keymap } from "@zhinu/core";
import { appKeyListener, handleAppKey, releaseSelects, type ShellKeys, typingIn } from "@qixi/workbench";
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
    const front = views.front();
    const keys = front ? views.keysOf(front) : undefined;
    if (keys) {
      if (keys(e)) e.preventDefault();
      return;
    }
    if (!QUIET.has(action) && !e.repeat) k.notify("Open a schematic first: that key works on a schematic.");
  },
});

const listener = appKeyListener<EditAction>();
/** The app sets what its keys do (from App's render, so it is always the newest). */
export function setAppKeys(k: AppKeys): void {
  listener.set(shell(k));
}

/** What a key does, for the window it was pressed in. Exported for tests. */
export function onAppKey(e: KeyboardEvent, k?: AppKeys): void {
  handleAppKey(e, k ? shell(k) : listener.current());
}

/** Listen in this window (main or pop-out). Safe to call again. */
export function installAppKeys(win: Window): void {
  listener.install(win);
}
