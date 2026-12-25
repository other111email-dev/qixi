/**
 * Text someone typed and hasn't saved (D0534). Kept here, apart from the windows, so another file, view or cell in
 * front loses nothing; leaving the page asks. Only what differs from the file is a draft. Never sent, and in this page
 * only, but for one case: when the page loads itself again after the server was away, the tab keeps them over that
 * (sessionStorage), for the same person. Small: the first screen carries it, the editor loads later (AGENTS.md, Small first screen).
 */
import { keepOverReload } from "@qixi/workbench/reconnect";
import type { SessionClient, TextFile } from "@zhinu/core";
import { useSyncExternalStore } from "react";

/** Where a text is kept, and how it is read and written. */
export interface TextPlace {
  /** The same for the same file: cell, then program and file, or the file's path. */
  key: string;
  /** The file's name, for people. */
  name: string;
  cell: string;
  cellName: string;
  /** The program it belongs to. */
  program?: string;
  /** A file that isn't a program's: as `files.text` names it. */
  at?: { root: "design" | "kb" | "workspace"; path: string };
  write(text: string, baseHash: string): Promise<TextFile>;
}
export interface Draft {
  place: TextPlace;
  text: string;
  /** The file it was typed in, and that file's hash: what a save says it read. */
  base: string;
  hash: string;
  /** The editor's own state (undo), while it isn't on screen. */
  state?: unknown;
  /** Brought over a reload, and not touched since. */
  kept?: boolean;
}

/** Where a program's source is kept: read and written through the session. */
export function programPlace(client: Pick<SessionClient, "call">, at: { cell: string; cellName: string; program: string; file: string }): TextPlace {
  const { cell, cellName, program, file } = at;
  return {
    key: `${cell}\ncode\n${program}\n${file}`, name: file, cell, cellName, program,
    // What this write left, from its own answer. Read again, the file could be someone else's by then, and theirs would pass for saved.
    write: async (text, hash): Promise<TextFile> => {
      const w = (await client.call("code.write", { program, files: { [file]: text }, fileHashes: { [file]: hash }, cell })).wrote![file]!;
      return { text, ...w };
    },
  };
}
/** Any other text file's (`key`: the window's own). */
export const filePlace = (client: Pick<SessionClient, "call">, p: { key: string; name: string; cell: string; cellName: string; at: NonNullable<TextPlace["at"]> }): TextPlace => ({
  ...p, write: (text, baseHash) => client.call("files.write", { ...p.at, text, baseHash, cell: p.cell }),
});

const KEEP = "zhinu.unsaved";
type Kept = Pick<TextPlace, "key" | "name" | "cell" | "cellName" | "program" | "at"> & Pick<Draft, "text" | "base" | "hash">;
let person: string | undefined, leaving = false;
/** For the reload the page does by itself. False: they don't fit, so the page has to stay. */
export function keepDrafts(): boolean {
  leaving = true;
  changed(); // asks no more: nothing is lost
  return leaving;
}
function stored(): boolean {
  try {
    const kept: Kept[] = [...drafts.values()].map(({ place: { write: _, ...p }, text, base, hash }) => ({ ...p, text, base, hash }));
    if (kept.length) sessionStorage.setItem(KEEP, JSON.stringify({ person, drafts: kept }));
    else sessionStorage.removeItem(KEEP);
    return true;
  } catch {
    return false;
  }
}
/** What was kept, once the page is connected again as `me`. Someone else on this tab doesn't get it. */
export function bringBack(client: Pick<SessionClient, "call">, me: string): void {
  person = me;
  try {
    const had = JSON.parse(sessionStorage.getItem(KEEP) ?? "null") as { person?: string; drafts: Kept[] } | null;
    if (!had || had.person !== me) return;
    sessionStorage.removeItem(KEEP);
    for (const { text, base, hash, program, at, ...p } of had.drafts) {
      const place = program !== undefined ? programPlace(client, { ...p, program, file: p.name }) : at && filePlace(client, { ...p, at });
      if (place && !drafts.has(p.key)) drafts.set(p.key, { place, text, base, hash, kept: true });
    }
    changed();
  } catch { /* not ours to read: nothing comes back */ }
}
/** For the bar, until each is saved, dropped or typed in. */
export function keptWords(ds: readonly Draft[]): string | undefined {
  const k = ds.filter((d) => d.kept);
  return k.length ? `Kept while Qixi was away, not saved yet: ${k.map((d) => `${d.place.name} in ${d.place.cellName}`).join(", ")}` : undefined;
}
export const useKeptWords = (): string | undefined => useSyncExternalStore(subscribe, () => keptWords(all));

const drafts = new Map<string, Draft>(), listeners = new Set<() => void>();
let all: readonly Draft[] = [];
const ask = (e: BeforeUnloadEvent) => e.preventDefault();

function changed(): void {
  all = [...drafts.values()];
  // Something else on the page may hold it back (reconnect.ts): what is typed meanwhile is kept too.
  if (leaving) leaving = stored();
  if (typeof window !== "undefined") (all.length && !leaving ? window.addEventListener : window.removeEventListener).call(window, "beforeunload", ask as EventListener);
  listeners.forEach((f) => f());
}
keepOverReload(keepDrafts);
const subscribe = (f: () => void) => (listeners.add(f), () => void listeners.delete(f));

export const draftOf = (key: string): Draft | undefined => drafts.get(key);
export const allDrafts = (): readonly Draft[] => all;
export const useDraft = (key: string | undefined): Draft | undefined => useSyncExternalStore(subscribe, () => (key === undefined ? undefined : drafts.get(key)));
export const useDrafts = (): readonly Draft[] => useSyncExternalStore(subscribe, allDrafts);

/** Text typed in a file that is `file` now. Back at the file's own text, there is no draft. */
export function type(place: TextPlace, text: string, file: Pick<TextFile, "text" | "hash">): void {
  const old = drafts.get(place.key), base = old?.base ?? file.text, hash = old?.hash ?? file.hash;
  if (text === base) drafts.delete(place.key);
  else drafts.set(place.key, { place, text, base, hash });
  changed();
}
export function drop(...keys: string[]): void {
  if (keys.map((k) => drafts.delete(k)).some(Boolean)) changed();
}
/** The person saw the file as it is now and keeps their own text: the next save is over that one. */
export function keepMine(key: string, file: Pick<TextFile, "text" | "hash">): void {
  const d = drafts.get(key);
  if (!d) return;
  if (d.text === file.text) drafts.delete(key);
  else drafts.set(key, { ...d, base: file.text, hash: file.hash });
  changed();
}
export function keepState(key: string, state: unknown): void {
  const d = drafts.get(key);
  if (d) d.state = state;
}

/** Order of reads and saves: a window shows what came last, and never the old text for a moment after a save. */
let order = 0;
export const nextOrder = () => ++order;
const saved = new Map<string, { n: number; file: TextFile }>();
export const savedAs = (key: string) => saved.get(key);

const saving = new Map<string, Promise<TextFile | undefined>>();
/** Write a draft; the file as it is then, or undefined when there is none. Refused (an error in words) when the file changed meanwhile: the draft stays. */
export function save(key: string): Promise<TextFile | undefined> {
  const now = saving.get(key);
  if (now) return now;
  const d = drafts.get(key);
  if (!d) return Promise.resolve(undefined);
  const one = d.place.write(d.text, d.hash).then((f) => {
    saved.set(key, { n: nextOrder(), file: f });
    // What was typed while it was sent isn't saved yet.
    const is = drafts.get(key);
    if (is && is.text !== f.text) drafts.set(key, { ...is, base: f.text, hash: f.hash });
    else drafts.delete(key);
    changed();
    return f;
  }).finally(() => saving.delete(key));
  saving.set(key, one);
  return one;
}

export const namesOf = (ds: readonly Draft[]) => ds.map((d) => d.place.name).join(", ");
/** Whether these may be lost: asks the person when there are any, and forgets them on a yes. */
export function mayLose(ds: readonly Draft[], win: Pick<Window, "confirm"> = window): boolean {
  if (!ds.length) return true;
  if (!win.confirm(`${namesOf(ds)} ${ds.length === 1 ? "isn't" : "aren't"} saved. Close it and lose what you typed?`)) return false;
  drop(...ds.map((d) => d.place.key));
  return true;
}
