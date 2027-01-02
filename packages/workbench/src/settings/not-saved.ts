/**
 * A setting, or the window layout, that couldn't be saved (batch 47 item 7). They show at once and are saved behind the
 * person's back, so a save that fails was never said and the old ones were back after a reload. Said under the bar, in
 * popped-out windows too, until a save of the same thing works.
 */
import { useSyncExternalStore } from "react";
import { plainError } from "../plain-error.ts";
import { holder } from "../reconnect.ts";

/** What a person calls them; the rest are "your settings". */
const nameOf = (key: string) => NAMES[key.split(":")[0]!] ?? "your settings";
const NAMES: Record<string, string> = {
  dockLayouts: "the window layout", library: "the library window's layout", keymap: "your keys", keymaps: "your keys", companion: "the companion's settings",
  workspace: "your list of cells in the Workspace", agentEdits: "how agents' changes are kept", claudeCodeMode: "Claude Code's mode", agentLibraries: "whether agents ask before they add a library", secondReader: "which AI reads what agents wrote down", documentTurn: "whether the chat's AI is asked once more to explain what it drew",
};
/** Written by the page itself, about nothing the person set. */
const QUIET = new Set(["recent"]);

let failed: ReadonlyMap<string, string> = new Map();
let words: string | undefined;
const listeners = new Set<() => void>();
const set = (next: ReadonlyMap<string, string>) => {
  failed = next;
  const names = [...new Set([...failed.keys()].map(nameOf))], why = [...failed.values()].at(-1);
  words = names.length ? `Not saved: ${names.join(", ")}. ${why!.replace(/[.\s]*$/, ".")} When this page loads again, it is as it was before.` : undefined;
  listeners.forEach((f) => f());
};

/** What a patch sets: a window layout per app and cell, as saving one cell's says nothing of another's. */
const keysOf = (prefs: object) => Object.entries(prefs).flatMap(([k, v]) => {
  if (QUIET.has(k)) return [];
  const layouts = k === "dockLayouts" ? Object.entries((v as object | null) ?? {}).flatMap(([app, cells]) => Object.keys((cells as object | null) ?? {}).map((c) => `${k}:${app}:${c}`)) : [];
  return layouts.length ? layouts : [k];
});

/** Around every `prefs.set`: the answer, or undefined when it failed (then it is said). */
export async function savingPrefs<R>(prefs: object, answer: Promise<R> | undefined): Promise<R | undefined> {
  const keys = keysOf(prefs);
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

/** Words that were refused when their box was gone (its window closed, another cell opened, a cell of a table that closes before it saves): said until the person closes the line. */
let lost: readonly string[] = [];
/** They are nowhere else, so the page stays while a line shows them. */
const holds = holder();
export const lostWords = (text: string, why: string): void => {
  if (!text.trim()) return;
  lost = [...lost, `Not saved: “${text.trim()}”. ${why}`];
  holds(true);
  listeners.forEach((f) => f());
};
export const closeLostWords = (line: string): void => {
  lost = lost.filter((x) => x !== line);
  holds(lost.length > 0);
  listeners.forEach((f) => f());
};
export const lostWordsNow = (): readonly string[] => lost;
export const useLostWords = (): readonly string[] => useSyncExternalStore((f) => (listeners.add(f), () => void listeners.delete(f)), lostWordsNow);
