/**
 * A setting, or the window layout, that couldn't be saved (batch 47 item 7). They show at once and are saved behind the
 * person's back, so a save that fails was never said and the old ones were back after a reload. Said under the bar, in
 * popped-out windows too, until a save of the same thing works.
 */
import { useSyncExternalStore } from "react";
import { plainError } from "../plain-error.ts";

/** What a person calls them; the rest are "your settings". */
const NAMES: Record<string, string> = {
  dockLayouts: "the window layout", library: "the library window's layout", keymap: "your keys", keymaps: "your keys", companion: "the companion's settings",
  workspace: "your list of cells in the Workspace", agentEdits: "how agents' changes are kept", claudeCodeMode: "Claude Code's mode",
};
/** Written by the page itself, about nothing the person set. */
const QUIET = new Set(["recent"]);

let failed: ReadonlyMap<string, string> = new Map();
let words: string | undefined;
const listeners = new Set<() => void>();
const set = (next: ReadonlyMap<string, string>) => {
  failed = next;
  const names = [...new Set([...failed.keys()].map((k) => NAMES[k] ?? "your settings"))], why = [...failed.values()].at(-1);
  words = names.length ? `Not saved: ${names.join(", ")}. ${why!.replace(/[.\s]*$/, ".")} When this page loads again, it is as it was before.` : undefined;
  listeners.forEach((f) => f());
};

/** Around every `prefs.set`: the answer, or undefined when it failed (then it is said). */
export async function savingPrefs<R>(prefs: object, answer: Promise<R> | undefined): Promise<R | undefined> {
  const keys = Object.keys(prefs).filter((k) => !QUIET.has(k));
  try {
    const r = await answer;
    if (keys.some((k) => failed.has(k))) set(new Map([...failed].filter(([k]) => !keys.includes(k))));
    return r;
  } catch (e) {
    if (keys.length) set(new Map([...[...failed].filter(([k]) => !keys.includes(k)), ...keys.map((k) => [k, plainError(e)] as const)]));
    return undefined;
  }
}
export const notSaved = (): string | undefined => words;
export const hideNotSaved = (): void => set(new Map());
export const useNotSaved = (): string | undefined => useSyncExternalStore((f) => (listeners.add(f), () => void listeners.delete(f)), notSaved);
