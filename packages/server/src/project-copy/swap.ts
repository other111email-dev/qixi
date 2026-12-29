/**
 * Putting a project file's folders in place (Qixi Q0063): all of it, or none. What will be done is written down first
 * (`_kb/local/taking-in.json`), so when something fails, or the computer stops halfway, `undoSwap` puts back what was here:
 * at once, or when the server next starts, before anyone can work on it. It never waits, so nobody can save in between.
 * An undo at a later start deletes nothing: people may have gone on working in what was put in place, so what is there
 * goes to the trash, where they find it.
 */
import { closeSync, cpSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import type { TrashEntry, TrashWho } from "@zhinu/core";
import { DERIVED_DIR, KB_LOCAL_DIR } from "@zhinu/kb";
import { inFolder, checkPlanned } from "@zhinu/kb-host/confined-fs";
import { moveToTrash, newTrashId, TRASH_DIR } from "../trash.ts";

const TAKING_IN = `${KB_LOCAL_DIR}/taking-in.json`;
export const thereIs = (p: string) => !!lstatSync(p, { throwIfNoEntry: false });

interface Swap {
  kind: "taking-in";
  schemaVersion: 1;
  /** Folders and files put in place, relative to the knowledge base. */
  puts: string[];
  /** Those of them that take the place of something, which is in this trash entry then. */
  replaced: string[];
  trash?: string;
  /** Folders that weren't here, the deepest first. */
  made: string[];
}

/** What would show that something in a folder was changed: names, sizes and times, links and hidden files too. Not what Qixi makes again. */
export function lookOf(path: string): string {
  const out: string[] = [];
  const walk = (p: string, name: string) => {
    const s = lstatSync(p, { bigint: true, throwIfNoEntry: false });
    if (!s) return void out.push(`${name} -`);
    out.push(s.isDirectory() ? name : `${name} ${s.ino} ${s.size} ${s.mtimeNs} ${s.ctimeNs}`);
    if (s.isDirectory()) for (const n of readdirSync(p).sort()) if (n !== DERIVED_DIR) walk(join(p, n), `${name}/${n}`);
  };
  walk(path, "");
  return out.join("\n");
}

function move(from: string, to: string): void {
  mkdirSync(dirname(to), { recursive: true });
  try {
    renameSync(from, to);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EXDEV") throw e;
    cpSync(from, to, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true });
    rmSync(from, { recursive: true, force: true });
  }
}

/** On the disk, not only on its way there, before anything it speaks of is touched. */
function writeSafely(file: string, text: string): void {
  const fd = openSync(`${file}.tmp`, "w");
  try {
    writeSync(fd, text);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(`${file}.tmp`, file);
  if (process.platform === "win32") return; // a folder can't be flushed there
  const d = openSync(dirname(file), "r");
  try {
    fsyncSync(d);
  } finally {
    closeSync(d);
  }
}

/** `puts`: from anywhere, to a place in the knowledge base. Throws with everything as it was, or saying what isn't. */
export function swapIn(kb: string, puts: { from: string; to: string }[], replaced: string[], meta: { who: TrashWho; at: string; why: string }): TrashEntry | undefined {
  // Read at the start only: an earlier one that couldn't be undone has to be, before anything else is written over it.
  if (thereIs(join(kb, TAKING_IN)) && readPlan(kb)) throw new Error("an earlier one stopped halfway: start Qixi again, so it can put things back");
  const made = new Set<string>(), old = new Set(replaced);
  inFolder(kb, () => {
    for (const { to } of puts) {
      checkPlanned(kb, to);
      if (!old.has(to) && thereIs(join(kb, to))) throw new Error(`${to} appeared here meanwhile`);
      for (let d = dirname(to); d !== "." && !thereIs(join(kb, d)); d = dirname(d)) made.add(d);
    }
  });
  const plan: Swap = { kind: "taking-in", schemaVersion: 1, puts: puts.map((p) => p.to), replaced, made: [...made].sort((a, b) => b.length - a.length), ...(replaced.length ? { trash: newTrashId(meta.at) } : {}) };
  mkdirSync(join(kb, KB_LOCAL_DIR), { recursive: true });
  writeSafely(join(kb, TAKING_IN), `${JSON.stringify(plan, null, 2)}\n`);
  try {
    const entry = plan.trash ? moveToTrash(kb, replaced, { ...meta, id: plan.trash }) : undefined;
    for (const p of puts) move(p.from, join(kb, p.to));
    rmSync(join(kb, TAKING_IN));
    return entry;
  } catch (e) {
    const why = (e as Error).message;
    try {
      undoSwap(kb, true);
    } catch (e2) {
      throw new Error(`${why}. Putting everything back failed too (${(e2 as Error).message})${plan.trash ? `: what was replaced is in the trash (${plan.trash})` : ""}. Qixi tries again when it starts`);
    }
    throw new Error(`${why}. Everything here is as it was`);
  }
}

/** What an earlier swap that didn't end had written down. */
function readPlan(kb: string): Swap {
  try {
    const p = JSON.parse(readFileSync(join(kb, TAKING_IN), "utf8")) as Swap;
    if ([p.puts, p.replaced, p.made].every((l) => Array.isArray(l) && l.every((x) => typeof x === "string")) && (p.trash === undefined || /^[\w-]+$/.test(p.trash))) return p;
  } catch {
    /* said below */
  }
  throw new Error(`${join(kb, TAKING_IN)} can't be read, so Qixi doesn't know what was half done. Look at the newest entries in the trash and at your newest cells; when they are as you want them, delete that file, and project files can be taken in again`);
}

/**
 * Undo what a swap that didn't end had done. What was put back, in words; undefined when there was none. `atOnce`: in the
 * same breath, so what is there is only what was just put there and needn't be kept.
 */
export function undoSwap(kb: string, atOnce = false): string | undefined {
  if (!thereIs(join(kb, TAKING_IN))) return undefined;
  const p = readPlan(kb), { puts, made } = p, replaced = new Set(p.replaced);
  const kept = (rel: string) => join(kb, TRASH_DIR, p.trash ?? "", "files", rel);
  inFolder(kb, () => [...puts, ...made].forEach((r) => checkPlanned(kb, r)));
  // One that was never moved away: what is there is the person's.
  const undo = [...puts].reverse().filter((rel) => !replaced.has(rel) || thereIs(kept(rel)));
  const there = undo.filter((rel) => thereIs(join(kb, rel)));
  let aside: string | undefined;
  if (atOnce) for (const rel of there) rmSync(join(kb, rel), { recursive: true, force: true });
  else if (there.length) {
    aside = moveToTrash(kb, there, { who: { by: "Qixi", origin: "human" }, at: new Date().toISOString(), why: "What was in place of a project file that was only half taken in, with anything changed there since" }).id;
  }
  for (const rel of undo) if (replaced.has(rel)) move(kept(rel), join(kb, rel));
  for (const d of made) if (existsSync(join(kb, d)) && !readdirSync(join(kb, d)).length) rmdirSync(join(kb, d));
  const gone = [...replaced].filter((r) => !thereIs(join(kb, r)));
  if (gone.length) throw new Error(`${gone.join(", ")} isn't back`);
  if (p.trash) rmSync(join(kb, TRASH_DIR, p.trash), { recursive: true, force: true });
  rmSync(join(kb, TAKING_IN));
  return `a project file was being taken in when Qixi stopped: undone (${puts.length} place${puts.length === 1 ? "" : "s"}), everything is as it was before${aside ? `. What had been put there, with anything changed in it since, is in the trash (${aside})` : ""}`;
}
