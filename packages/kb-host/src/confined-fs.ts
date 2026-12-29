/**
 * node:fs for the migrations, held to one folder (Qixi Q0063). A migration builds paths from names and from what files
 * say, and it may run on files somebody else made; `inFolder(kb, …)` makes the functions below refuse, by throwing before
 * anything happens, a path that isn't in `kb`: by its name (`..`, an absolute path) for reading, and also through a link
 * in one of its folders for moving, writing, making and deleting. This is the last line: a step still checks what it reads.
 *
 * A person may keep a top folder of their knowledge base elsewhere (`projects/` or `_kb/local/` a link to another disk).
 * Those that are links when `inFolder` begins are theirs, and what is in them is held to where they lead. Never one that
 * appears meanwhile, nor one further down.
 *
 * Outside `inFolder` they are node:fs's own (some helpers are shared with the running server). `migration-guard.test.ts`
 * fails when a migration takes a changing function from node:fs, or isn't run in `inFolder`.
 */
import * as fs from "node:fs";
import { refuseNewerKb } from "./newer.ts";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

export class OutsideFolderError extends Error {}

let root: { named: string; real: string; links: { named: string; real: string }[] } | undefined;

/** Run `fn` (which must not wait: the hold ends when it returns) with the functions below held to `folder`. */
export function inFolder<T>(folder: string, fn: () => T): T {
  const before = root, named = resolve(folder);
  if (!before) refuseNewerKb(named); // no migration knows what a newer format looks like (Q0111)
  // A step within a step stays in the outer folder as well as its own.
  if (before && !within(named, before.named)) throw new OutsideFolderError(`${folder} is outside the folder being migrated`);
  if (!fs.existsSync(named)) return fn(); // nothing there: nothing to move
  root = { named, real: fs.realpathSync(named), links: [...topLinks(named), ...topLinks(join(named, "_kb"))] };
  try {
    return fn();
  } finally {
    root = before;
  }
}

function topLinks(folder: string): { named: string; real: string }[] {
  let names: fs.Dirent[];
  try {
    names = fs.lstatSync(folder).isDirectory() ? fs.readdirSync(folder, { withFileTypes: true }) : [];
  } catch {
    return [];
  }
  return names.filter((e) => e.isSymbolicLink()).flatMap((e) => {
    const named = join(folder, e.name);
    try {
      return fs.statSync(named).isDirectory() ? [{ named, real: fs.realpathSync(named) }] : [];
    } catch {
      return []; // a link to nothing
    }
  });
}

function within(path: string, folder: string): boolean {
  const r = relative(folder, path);
  return r === "" || (r !== ".." && !r.startsWith(`..${sep}`) && !isAbsolute(r));
}
const refuse = (path: string): never => {
  throw new OutsideFolderError(`A migration step tried to reach outside the knowledge base (${path}), and was stopped`);
};
/** By its name only: a person's own link to a file elsewhere may be read. */
function named(path: fs.PathLike): void {
  if (root && !within(resolve(String(path)), root.named)) refuse(String(path));
}
/** By its name, and by where its folder really is. `through`: the change would go through a link at the path itself. */
function held(path: fs.PathLike, through = false): void {
  if (!root) return;
  const full = resolve(String(path));
  named(full);
  if (full === root.named) return;
  let at = through && fs.lstatSync(full, { throwIfNoEntry: false }) ? full : dirname(full);
  while (!fs.lstatSync(at, { throwIfNoEntry: false })) at = dirname(at);
  let real: string;
  try {
    real = fs.realpathSync(at);
  } catch {
    return refuse(full); // a link to nothing: writing would make the file elsewhere
  }
  // The link itself is moved or deleted like a file; only what is below it is where it leads.
  const link = root.links.find((l) => at === l.named || at.startsWith(l.named + sep));
  if (!within(real, link?.real ?? root.real)) refuse(full);
}

/**
 * Whether a step may plan to move or write `rel` in `kb`, asked before its plan is written down: refused halfway, a plan
 * would be tried again, and refused again, at every start.
 */
export function checkPlanned(kb: string, rel: string): void {
  // Also a name with a backslash: one name on Linux, a path once something makes it one.
  if (rel.split(/[/\\]/).some((p) => p === ".." || p === ".") || isAbsolute(rel)) refuse(rel);
  held(resolve(kb, rel));
}

export const existsSync = fs.existsSync, lstatSync = fs.lstatSync, statSync = fs.statSync;
export const readFileSync = ((path: fs.PathOrFileDescriptor, o?: never) => (typeof path === "number" ? undefined : named(path as fs.PathLike), fs.readFileSync(path, o))) as typeof fs.readFileSync;
export const readdirSync = ((path: fs.PathLike, o?: never) => (named(path), fs.readdirSync(path, o))) as typeof fs.readdirSync;
export const renameSync: typeof fs.renameSync = (from, to) => (held(from), held(to), fs.renameSync(from, to));
export const cpSync: typeof fs.cpSync = (from, to, o) => (held(String(from), true), held(String(to), true), fs.cpSync(from, to, o));
export const mkdirSync = ((path: fs.PathLike, o?: never) => (held(path, true), fs.mkdirSync(path, o))) as typeof fs.mkdirSync;
export const writeFileSync: typeof fs.writeFileSync = (path, data, o) => (typeof path === "number" ? undefined : held(path as fs.PathLike, true), fs.writeFileSync(path, data, o));
export const appendFileSync: typeof fs.appendFileSync = (path, data, o) => (typeof path === "number" ? undefined : held(path as fs.PathLike, true), fs.appendFileSync(path, data, o));
export const rmSync: typeof fs.rmSync = (path, o) => (held(path), fs.rmSync(path, o));
export const rmdirSync: typeof fs.rmdirSync = (path, o) => (held(path), fs.rmdirSync(path, o));
export const unlinkSync: typeof fs.unlinkSync = (path) => (held(path), fs.unlinkSync(path));
