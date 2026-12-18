/**
 * One key listener per window, the main one and every pop-out (Zhinü next-batch item 16; shared in batch 11
 * item 9, Zhinü D0256, Niulang D0025). Each app gives its keymap (core `ACTIONS_OF[app]` with the person's
 * changes) and says what its actions do; this decides when a key is the app's:
 *
 * - Typing in an input, textarea, select or contenteditable wins (so `?` typed in the chat still types).
 * - A dialog that takes the keys itself (the hotkey index…) wins: `blocked()`.
 * - A window that uses plain letters itself (`data-own-keys`) keeps them; any handler that already used
 *   the key (`defaultPrevented`) too.
 * - App-wide actions (`app`) are done here whatever is open; the rest go to the app's `other` (Zhinü: the
 *   front schematic view, whichever window it is in).
 */
import { actionIn, comboOf } from "@zhinu/core";

export interface ShellKeys<A extends string = string> {
  keymap: Record<A, readonly string[]>;
  /** A dialog that takes the keys itself is open (the hotkey index, new design…). */
  blocked(): boolean;
  /** Actions done here whatever window is open. */
  app: ReadonlySet<A>;
  run(action: A): void;
  /** Any other action of the keymap (the app's own routing); none: left alone. */
  other?(e: KeyboardEvent, action: A): void;
}

export const typingIn = (t: EventTarget | null): boolean => {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || !!el.isContentEditable);
};

/** What a key does, for the window it was pressed in. */
export function handleAppKey<A extends string>(e: KeyboardEvent, k: ShellKeys<A> | undefined): void {
  if (!k || e.defaultPrevented || typingIn(e.target) || k.blocked()) return;
  const combo = comboOf(e);
  // A window that uses plain letters itself (Zhinü's interconnect table's D = dispute) keeps them.
  if (!combo.includes("+") && (e.target as Element | null)?.closest?.("[data-own-keys]")) return;
  const action = actionIn(k.keymap, combo);
  if (!action) return;
  if (k.app.has(action)) {
    e.preventDefault();
    return k.run(action);
  }
  k.other?.(e, action);
}

/**
 * A `<select>` picked with the mouse gives focus back (Zhinü batch 3 item 4, D0172). Before, the theme
 * picker kept focus after a choice, the key listener rightly left keys in a SELECT alone, and the
 * browser's type-to-select took the next D as "Dark theme" instead of Draw. Every select has the
 * trap (header, panels), so this is done once per window, not per control. A select worked with
 * the keyboard (Tab to it, arrows or letters) keeps focus: there the keys are meant for it.
 */
export function releaseSelects(win: Window): void {
  const keyed = new WeakSet<HTMLSelectElement>();
  const isSelect = (t: EventTarget | null): t is HTMLSelectElement => (t as Element | null)?.tagName === "SELECT";
  win.addEventListener("keydown", (e) => void (isSelect(e.target) && keyed.add(e.target)), true);
  win.addEventListener("mousedown", (e) => void (isSelect(e.target) && keyed.delete(e.target)), true);
  win.addEventListener("change", (e) => {
    if (!isSelect(e.target) || keyed.has(e.target)) return;
    const el = e.target;
    // After React's own change handler (it may re-render the select): then let go.
    win.setTimeout(() => el.ownerDocument.activeElement === el && el.blur(), 0);
  });
  win.addEventListener("blur", (e) => void (isSelect(e.target) && keyed.delete(e.target)), true);
}

/** An app's keys: set what they do (from its render, so always the newest), and listen in each window. */
export interface AppKeyListener<A extends string> {
  set(k: ShellKeys<A>): void;
  current(): ShellKeys<A> | undefined;
  /** Listen in this window (main or pop-out). Safe to call again. */
  install(win: Window): void;
}

export function appKeyListener<A extends string>(): AppKeyListener<A> {
  let cur: ShellKeys<A> | undefined;
  const installed = new WeakSet<Window>();
  return {
    set: (k) => void (cur = k),
    current: () => cur,
    install(win) {
      if (installed.has(win)) return;
      installed.add(win);
      win.addEventListener("keydown", (e) => handleAppKey(e, cur));
      releaseSelects(win);
    },
  };
}

/** A KeyboardEvent for a combo ("ctrl+shift+z"), as the apps' key handlers read it. */
export function keyEventOf(combo: string): KeyboardEvent {
  const parts = combo.split("+");
  const k = parts.pop()!;
  const named: Record<string, string> = { escape: "Escape", delete: "Delete", backspace: "Backspace", enter: "Enter", home: "Home", end: "End", tab: "Tab", space: " ", pageup: "PageUp", pagedown: "PageDown" };
  return new KeyboardEvent("keydown", { key: named[k] ?? k, ctrlKey: parts.includes("ctrl"), altKey: parts.includes("alt"), shiftKey: parts.includes("shift"), metaKey: parts.includes("meta"), bubbles: true, cancelable: true });
}

/**
 * Do what a key does, as if pressed in the page (the hotkey index runs an action no command does this way, D0373):
 * sent to the page's body, so the app's own listener routes it as the real key. No key: nothing.
 */
export function pressKey(combo: string | undefined, doc: Document = document): void {
  if (combo) doc.body.dispatchEvent(keyEventOf(combo));
}
