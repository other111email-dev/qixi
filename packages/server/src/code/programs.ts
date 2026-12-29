/**
 * A cell's programs on disk (D0528): `<cell>/views/code/<program>/` with code.json, the sources beside it and `build/`.
 * Names are plain (no folders, no "..") and nothing is read or written through a symbolic link, since a cell may come from someone else.
 */
import { closeSync, constants, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { basename, dirname, join } from "node:path";
import { CODE_DIR, CODE_FILE, CODE_LOG_FILE, CODE_TARGETS, type CodeJson, type CodeLogEntry, CODE_SCHEMA_VERSION, codeVersionFor, fnv1a64, upgradeCode } from "@zhinu/core";
import { mayWriteRules } from "@zhinu/kb-host";
import { simViewDir } from "../sim/view.ts";

export const SOURCE_MAX = 512 * 1024;
/** All sources of a program together. */
export const PROGRAM_MAX = 1024 * 1024;
const PROGRAMS_MAX = 100;
const FILES_MAX = 60;

/** The code view of a design's folder. */
export const codeDir = (designDir: string) => join(dirname(simViewDir(designDir)), CODE_DIR);
export const programNameOk = (n: string) => /^[A-Za-z0-9][\w-]{0,60}$/.test(n);
export const sourceNameOk = (n: string) => /^[A-Za-z0-9_][\w.-]{0,80}\.(ino|c|cc|cpp|h|hpp|md|txt)$/i.test(n) && !n.includes("..");

const isReal = (p: string, kind: "file" | "dir") => {
  try {
    const s = lstatSync(p);
    return kind === "file" ? s.isFile() : s.isDirectory();
  } catch {
    return false;
  }
};

export function writeFileWhole(path: string, data: string | Uint8Array): void {
  mayWriteRules(path);
  notLinked(dirname(path));
  mkdirSync(dirname(path), { recursive: true });
  // A name nobody can have put a link under, and "wx": never through one.
  const tmp = join(dirname(path), `.${basename(path)}.tmp-${randomBytes(6).toString("hex")}`);
  try {
    writeFileSync(tmp, data, { flag: "wx" });
    renameSync(tmp, path);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

/** Throws when something is a symbolic link; what isn't there is fine. */
export function notLinked(...paths: string[]): void {
  for (const p of paths) if (lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`${basename(p)} is a symbolic link: nothing is read or written through it`);
}

/** The text of a file of a cell that may come from someone else, or undefined: `folder` below `root`, no link on the way, `max` bytes. */
export function readPlain(root: string, folder: string[], file: string, max: number): string | undefined {
  let p = root;
  for (const d of [...folder, file]) notLinked((p = join(p, d)));
  if (!isReal(p, "file")) return undefined;
  if (lstatSync(p).size > max) throw new Error(`${file} is over ${max / 1024} KB`);
  return readFileSync(p, "utf8");
}

/** A program's folder; refuses a name with a path in it and a link in its place. */
export function programDir(code: string, name: string): string {
  if (!programNameOk(name)) throw new Error(`"${name.slice(0, 80)}" can't be a program's name: letters, digits, "-" and "_"`);
  notLinked(dirname(code), code, join(code, name));
  return join(code, name);
}

export function programNames(code: string): string[] {
  try {
    return readdirSync(code).filter((n) => programNameOk(n) && isReal(join(code, n), "dir")).sort().slice(0, PROGRAMS_MAX);
  } catch {
    return [];
  }
}

export function sourceFiles(dir: string): string[] {
  try {
    return readdirSync(dir).filter((n) => sourceNameOk(n) && isReal(join(dir, n), "file")).sort().slice(0, FILES_MAX);
  } catch {
    return [];
  }
}

export function readSource(dir: string, file: string): string {
  if (!sourceNameOk(file)) throw new Error(`"${file.slice(0, 80)}" isn't a source file's name (a plain name ending in .ino, .c, .cpp, .h, .hpp, .md or .txt)`);
  const p = join(dir, file);
  if (!isReal(p, "file")) throw new Error(`No file ${file} in ${basename(dir)}`);
  if (lstatSync(p).size > SOURCE_MAX) throw new Error(`${file} is over ${SOURCE_MAX / 1024} KB`);
  return readFileSync(p, "utf8");
}

export function sourcesOf(dir: string): Record<string, string> {
  let size = 0;
  return Object.fromEntries(sourceFiles(dir).map((f) => {
    if ((size += lstatSync(join(dir, f)).size) > PROGRAM_MAX) throw new Error(`${basename(dir)}'s sources are over ${PROGRAM_MAX / 1024} KB together`);
    return [f, readSource(dir, f)];
  }));
}

/** One hash over the sources: their names and text (line ends aside; notes beside them don't count). */
export const sourceHashOf = (sources: Record<string, string>): string =>
  fnv1a64(Object.keys(sources).filter((f) => !/\.(md|txt)$/i.test(f)).sort().map((f) => `${f}\n${sources[f]!.replace(/\r/g, "")}`).join("\0"));

export function readCode(dir: string): CodeJson {
  const p = join(dir, CODE_FILE);
  if (!isReal(p, "file") || lstatSync(p).size > SOURCE_MAX) throw new Error(`${basename(dir)} has no ${CODE_FILE}`);
  let j: Partial<CodeJson>;
  try {
    j = upgradeCode(JSON.parse(readFileSync(p, "utf8"))) as Partial<CodeJson>;
  } catch {
    throw new Error(`${basename(dir)}/${CODE_FILE} can't be read: it isn't valid JSON`);
  }
  if (j?.schemaVersion !== 3 && j?.schemaVersion !== CODE_SCHEMA_VERSION) throw new Error(`${basename(dir)}/${CODE_FILE} is of a version this Qixi doesn't know (${String(j?.schemaVersion)})`);
  if (typeof j.title !== "string" || typeof j.main !== "string" || !sourceNameOk(j.main) || !j.target || !(j.target in CODE_TARGETS)) throw new Error(`${basename(dir)}/${CODE_FILE} has no usable title, main or target`);
  const b = j.build;
  // What a build left is used by name only, inside build/.
  if (b && (!Array.isArray(b.problems) || [b.hex, b.elf].some((f) => f !== undefined && !/^build\/[\w-]+\.(hex|elf)$/.test(f)) || (b.image !== undefined && !/^build\/[\w-]+\.(uf2|elf|bin)$/.test(b.image)))) delete j.build;
  return j as CodeJson;
}

export const writeCode = (dir: string, c: CodeJson): void => writeFileWhole(join(dir, CODE_FILE), `${JSON.stringify({ ...c, schemaVersion: codeVersionFor(c.target) }, null, 2)}\n`);

export function readBuilt(dir: string, rel: string): Buffer | undefined {
  const p = join(dir, rel);
  return isReal(join(dir, "build"), "dir") && isReal(p, "file") && lstatSync(p).size < 32 << 20 ? readFileSync(p) : undefined;
}

/** Adds a line to the program's log. */
export function logCode(dir: string, e: Omit<CodeLogEntry, "schemaVersion" | "at">): void {
  const p = join(dir, CODE_LOG_FILE);
  notLinked(dir, p);
  const f = openSync(p, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0), 0o644);
  try {
    writeFileSync(f, `${JSON.stringify({ schemaVersion: 1, at: new Date().toISOString(), ...e } satisfies CodeLogEntry)}\n`);
  } finally {
    closeSync(f);
  }
}

/** The end of the log is enough for the last write and build. */
const LOG_TAIL = 64 * 1024;
/** The program's log, or its end when it is long; oldest first. */
export function programLog(dir: string): CodeLogEntry[] {
  const p = join(dir, CODE_LOG_FILE);
  if (!isReal(p, "file")) return [];
  const { size } = lstatSync(p), text = Buffer.alloc(Math.min(size, LOG_TAIL)), f = openSync(p, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    readSync(f, text, 0, text.length, size - text.length);
  } finally {
    closeSync(f);
  }
  const out: CodeLogEntry[] = [];
  for (const line of text.toString("utf8").split("\n")) {
    try {
      const e = JSON.parse(line) as CodeLogEntry;
      if (e?.schemaVersion !== 1 || typeof e.at !== "string" || typeof e.by !== "object" || !e.by) continue;
      if (e.files !== undefined && !(Array.isArray(e.files) && e.files.every((f) => typeof f === "string"))) continue;
      out.push(e);
    } catch {
      // The line the tail begins in, or one someone else broke.
    }
  }
  return out;
}

/** The last write (of `file`, when given) and the last build. */
export function lastLogged(dir: string, file?: string): { written?: CodeLogEntry; built?: CodeLogEntry } {
  const all = programLog(dir).reverse();
  const written = all.find((e) => e.what === "write" && (file === undefined || e.files?.includes(file))), built = all.find((e) => e.what === "build");
  return { ...(written ? { written } : {}), ...(built ? { built } : {}) };
}
