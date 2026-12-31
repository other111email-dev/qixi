/**
 * Text someone typed and hasn't saved (D0534). Kept here, apart from the windows, so another file, view or cell in
 * front loses nothing; leaving the page asks. Only what differs from the file is a draft. Never sent, and in this page
 * only, but for one case: the tab keeps them over a reload (sessionStorage), whoever caused it, for the same person. Small: the first screen carries it, the editor loads later (AGENTS.md, Small first screen).
 */
import { keepOverReload } from "@qixi/workbench/reconnect";
import type { SessionClient, TextFile } from "@zhinu/core";
import { useSyncExternalStore } from "react";
import { cellRenamed, onCellRenamed } from "../cell-renames.ts";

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

const keepAs = (who: string) => `zhinu.unsaved:${who}`;
type Kept = Pick<TextPlace, "key" | "name" | "cell" | "cellName" | "program" | "at"> & Pick<Draft, "text" | "base" | "hash">;
let person: string | undefined, leaving = false, later: ReturnType<typeof setTimeout> | undefined, waiting: string | undefined, waitingFor: Kept[] = [];
/** False when they don't fit. Before `bringBack` there is nothing here, and what the last page kept must stay. */
function stored(): boolean {
  if (person === undefined) return !drafts.size;
  try {
    const kept: Kept[] = [...drafts.values()].map(({ place: { write: _, ...p }, text, base, hash }) => ({ ...p, text, base, hash }));
    if (kept.length) sessionStorage.setItem(keepAs(person), JSON.stringify(kept));
    else sessionStorage.removeItem(keepAs(person));
    return true;
  } catch {
    return false;
  }
}
/** What was kept, once the page is connected again as `me`. Someone else on this tab doesn't get it. */
export function bringBack(client: Pick<SessionClient, "call">, me: string): void {
  person = me;
  waiting = undefined;
  for (const { text, base, hash, program, at, ...p } of keptFor(me)) {
    const place = program !== undefined ? programPlace(client, { ...p, program, file: p.name }) : at && filePlace(client, { ...p, at });
    if (place && !drafts.has(p.key)) drafts.set(p.key, { place, text, base, hash, kept: true });
  }
  changed();
  // Kept under a name the cell had before (Qixi Q0084): found by its id, and with it the window on its file.
  for (const cell of new Set([...drafts.values()].filter((d) => d.kept).map((d) => d.place.cell)))
    void Promise.resolve(client.call("cell.find", { ref: cell })).then((r) => r?.cell && !r.guess && cellRenamed(cell, r.cell.id), () => undefined);
}
/** Keys whose cell has another id now: a save under way when it changed ends on the new one. */
const rekeyed = new Map<string, string>();
onCellRenamed(({ from, to, guess }) => {
  if (guess) return; // an old link that may mean another cell: the text stays with the name it was typed for
  let any = false;
  for (const [key, d] of [...drafts]) {
    if (d.place.cell !== from) continue;
    const now = key.startsWith(`${from}\n`) ? `${to}${key.slice(from.length)}` : key;
    drafts.delete(key);
    drafts.set(now, { ...d, place: { ...d.place, key: now, cell: to } });
    if (now !== key) rekeyed.set(key, now);
    any = true;
  }
  if (any) changed();
});
function keptFor(who: string): Kept[] {
  try {
    const had = JSON.parse(sessionStorage.getItem(keepAs(who)) ?? "[]") as unknown;
    return Array.isArray(had) ? (had as Kept[]) : [];
  } catch {
    return []; // not ours to read
  }
}
/** The page came back but has no connection yet: say what is kept for `who`, and ask before the tab is closed. */
export function stillKept(who: string): void {
  const had = (waitingFor = keptFor(who));
  waiting = had.length ? `Kept, and shown again once Qixi can be reached: ${had.map((d) => `${d.name} in ${d.cellName}`).join(", ")}` : undefined;
  changed();
}
/** For the bar after a reload, until each is saved, dropped or typed in. */
export function keptWords(ds: readonly Draft[]): string | undefined {
  const k = ds.filter((d) => d.kept);
  return k.length ? `Kept over the reload, not saved yet: ${k.map((d) => `${d.place.name} in ${d.place.cellName}`).join(", ")}` : undefined;
}
export const keptNow = (): string | undefined => waiting ?? keptWords(all);
export const useKeptWords = (): string | undefined => useSyncExternalStore(subscribe, keptNow);
/** The kept texts one after another, for a person whose file or cell is gone. */
export const keptText = (): string => (waiting === undefined ? all.filter((d) => d.kept) : waitingFor).map((d) => d.text).join("\n\n");

const drafts = new Map<string, Draft>(), listeners = new Set<() => void>();
let all: readonly Draft[] = [];
const ask = (e: BeforeUnloadEvent) => e.preventDefault();

/** How long after the last key a copy is put in the tab's storage. */
const COPY_MS = 1000;
function changed(): void {
  const fewer = drafts.size < all.length;
  all = [...drafts.values()];
  // A browser or a phone can end a page without a word. One saved or dropped goes at once, so it isn't offered again.
  clearTimeout(later);
  if (fewer) stored();
  else later = setTimeout(() => void stored(), COPY_MS);
  if (typeof window !== "undefined") ((all.length || waiting) && !leaving ? window.addEventListener : window.removeEventListener).call(window, "beforeunload", ask as EventListener);
  listeners.forEach((f) => f());
}
keepOverReload({ keep: stored, leave: () => ((leaving = true), changed()), stay: () => ((leaving = false), changed()) });
// Any reload, not only the page's own after the server was away: Vite's dev pages do that too, and first now and then
// (run 51789155030), and so does a person with F5.
if (typeof window !== "undefined") window.addEventListener("pagehide", () => void stored());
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
  const asked = key;
  const one = d.place.write(d.text, d.hash).then((f) => {
    const key = rekeyed.get(asked) ?? asked;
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
