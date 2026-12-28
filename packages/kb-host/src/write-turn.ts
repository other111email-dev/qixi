/**
 * Writes to one knowledge base take turns, and none overwrites what it hasn't seen (batch 46 item 1).
 *
 * A write reads a file, plans its whole new text, checks the knowledge base as it would be (a wait), then writes that
 * text. A second write to the file during the check was lost, though it answered "Created". So:
 *  - `inTurn`: the next write starts when the one before is done, an error included. One that hangs is waited for
 *    `WRITE_TURN.ms`, then passed.
 *  - `untilFresh` with `FileChanged`: just before writing, the files must be as they were when read (`seen`). If not (a
 *    hand edit, code that writes the file itself, another process, a write that was passed), nothing is written and it
 *    is planned again from the file as it is now.
 *
 * In memory, so for one process. Against another process (the command line, the knowledge base's own MCP server) only
 * the look just before writing helps: a write landing between that look and the rename is still overwritten.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { setImmediate as soon, setTimeout as after } from "node:timers";

/** How long a write is waited for by the next one, from its start; more than any check of a knowledge base takes. */
export const WRITE_TURN = { ms: 60_000, tries: 20 };

const turns = new Map<string, Promise<void>>();

/** A moment for others. Only between tries: see `inTurn` for why not between writes. */
const breathe = (ms = 0) => new Promise<void>((go) => (ms ? void after(go, ms) : void soon(go)));
/** Between tries (ms), from the second on: a file that changes all the time is left alone for a moment. */
const TRY_AGAIN_MS = 25;

/**
 * `f` after those before it with the same `key`. Never call it from within `f` with the same key: that waits for itself
 * (until the limit).
 */
export function inTurn<T>(key: string, f: () => Promise<T>): Promise<T> {
  // No pause here: many commands read (the next free serial, a whole run) and then write; one more window's command must not
  // get in between and read the same (batch 46: two windows made one unit where there should have been two).
  const before = turns.get(key) ?? Promise.resolve();
  const mine = before.then(f);
  const end = before.then(() => new Promise<void>((done) => {
    const limit = setTimeout(done, WRITE_TURN.ms);
    const over = () => { clearTimeout(limit); done(); };
    mine.then(over, over);
  }));
  turns.set(key, end);
  void end.then(() => { if (turns.get(key) === end) turns.delete(key); });
  return mine;
}

/** The key of a knowledge base's writes. */
export const writesOf = (root: string) => `writes:${resolve(root)}`;

/** A file changed between being read and being written: nothing was written. */
export class FileChanged extends Error {
  constructor(path: string) {
    super(`${path} kept changing while it was being written, so nothing was written. Try again.`);
  }
}

/** `f` again as long as a file changed under it. */
export async function untilFresh<T>(f: () => Promise<T>): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await f();
    } catch (e) {
      if (!(e instanceof FileChanged) || i >= WRITE_TURN.tries) throw e;
      await breathe(i > 1 ? TRY_AGAIN_MS : 0);
    }
  }
}

/** The nearest folder above a file that is there (a cell's own, when it has no `knowledge/` yet). */
function folderOver(root: string, path: string): string {
  let d = dirname(path);
  while (!existsSync(join(root, d)) && dirname(d) !== d) d = dirname(d);
  return d;
}

/** Files as they were read: their text (undefined: none), and the nearest folder there was. */
export type Seen = Map<string, { text: string | undefined; folder: string }>;

const now = (root: string, path: string) => {
  const abs = join(root, path);
  return { text: existsSync(abs) ? readFileSync(abs, "utf8") : undefined, folder: folderOver(root, path) };
};

/** Keep what a file is now (the first look counts). */
export function see(root: string, seen: Seen, path: string): string | undefined {
  const s = seen.get(path) ?? now(root, path);
  seen.set(path, s);
  return s.text;
}

/** Throws `FileChanged` when a file isn't as it was seen. Call it right before writing, with no wait between. */
export function sameAsSeen(root: string, seen: Seen): void {
  for (const [path, was] of seen) {
    const is = now(root, path);
    if (is.text !== was.text || !existsSync(join(root, was.folder))) throw new FileChanged(path);
  }
}

/**
 * Asked at once when a write is asked for: the check to run when its turn comes, and again after its first open, just
 * before the file is read. A cell moved or deleted meanwhile would
 * otherwise be made again at its old place with only this record in it.
 */
export function foldersStay(root: string, paths: readonly string[]): () => void {
  const there = [...new Set(paths.map((p) => folderOver(root, p)))];
  return () => {
    const gone = there.find((d) => !existsSync(join(root, d)));
    if (gone !== undefined) throw new Error(`Not written: the folder ${gone} was moved or deleted while this write waited. Find where it is now and write there.`);
  };
}
