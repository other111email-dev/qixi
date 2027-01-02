/**
 * Versions of shared parts (Qixi Q0573). A shared part's version is its cell's `revision`; a design's parts say which
 * they were made with (`PartBinding.revision`). Before a newer version takes a part's place in `libraries/shared/`, the
 * one there is kept whole in `_kb/shared-versions/<part>/<version>/`, so every design goes on with its own: symbol,
 * simulation models, 3D shape. Nothing here is ever changed or removed by Qixi.
 *
 * A kept version is a library folder of one part (`README.md` and `<part>/`), so the library's own reader reads it. It
 * is outside `libraries/` (so its cell folder keeps the plain name), it is never listed, searched or placed as a part of its own.
 *
 * One version of a shared part per design: two versions of a simulation model have the same subcircuit name.
 */
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { cellDefaultPackage, cellHome, cellPackages, PUBLIC_LIBRARIES, publicLibrary, type Library, type LibraryCell, librariesOf, loadLibrary, makerFootprint, type Methods, type Project, type SharedPartVersions, type SimModelEntry } from "@zhinu/core";
import { parseFrontMatter } from "@zhinu/kb";
import { libraryCellDir, libraryCellRel, libraryFolderStamp, readLibraryFolderFiles } from "@zhinu/kb-host";
import type { PartLibraries } from "../part-libraries.ts";
import { loadModels, modelsIn } from "../sim/models.ts";
import { fileHash } from "./digest.ts";
import { folderOf, inWords, SHARED_LIBRARY } from "./plan.ts";

/** In `_kb/`, not `_kb/local/`: designs need it on every computer. */
export const SHARED_VERSIONS = "_kb/shared-versions";
/** Where a version of a part is kept, from the knowledge base's top. */
export const keptFolder = (part: string, version: number) => `${SHARED_VERSIONS}/${part}/${version}`;

const plainDir = (p: string) => !!lstatSync(p, { throwIfNoEntry: false })?.isDirectory();
/** A part's name as a folder name; never a path. */
const isName = (n: string) => /^[A-Za-z0-9][A-Za-z0-9._+-]*$/.test(n);

/** The version a part's README says (none: 1); undefined when it can't be read. */
export function versionIn(partDir: string): number | undefined {
  try {
    const v = parseFrontMatter(readFileSync(join(partDir, "README.md"), "utf8")).fm.revision;
    return v === undefined ? 1 : Number.isInteger(v) && (v as number) > 0 ? (v as number) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Keep the version of `part` that is here now, if it is the library's as it came (`files`: the hash of each file) and
 * isn't kept yet. Written beside its place and renamed, so a stop halfway never leaves half a version.
 */
export function keepVersion(kb: string, part: string, files: Readonly<Record<string, string>>, library: string = SHARED_LIBRARY): void {
  const from = libraryCellDir(join(kb, folderOf(library)), part), names = Object.keys(files);
  const whole = names.length > 0 && names.every((p) => lstatSync(join(from, p), { throwIfNoEntry: false })?.isFile() && (p.startsWith("knowledge/") || fileHash(readFileSync(join(from, p))) === files[p]));
  const version = whole ? versionIn(from) : undefined;
  if (version === undefined || !isName(part) || existsSync(join(kb, keptFolder(part, version)))) return;
  const to = join(kb, keptFolder(part, version)), tmp = `${to}.qixi-tmp-${process.pid}`;
  rmSync(tmp, { recursive: true, force: true });
  for (const p of names) {
    mkdirSync(dirname(join(tmp, part, p)), { recursive: true });
    copyFileSync(join(from, p), join(tmp, part, p));
  }
  copyFileSync(join(kb, folderOf(library), "README.md"), join(tmp, "README.md"));
  renameSync(tmp, to);
}

/** The versions of a part that are kept, oldest first. */
export function keptVersions(kb: string, part: string): number[] {
  const dir = join(kb, SHARED_VERSIONS, part);
  return isName(part) && plainDir(dir) ? readdirSync(dir).filter((n) => /^[1-9]\d{0,6}$/.test(n) && plainDir(join(dir, n))).map(Number).sort((a, b) => a - b) : [];
}

/** The version of each shared part a design uses: its cell's name → the lowest its parts were made with. */
export function versionsUsed(project: Project | undefined): Map<string, number> {
  const used = new Map<string, number>();
  if (!project) return used;
  const { bindings } = librariesOf(project);
  for (const sheet of Object.values(project.sheets)) for (const s of sheet.symbols) {
    const b = bindings[s.uuid];
    if (b && publicLibrary(b.library)) used.set(b.cell, Math.min(used.get(b.cell) ?? Infinity, b.revision ?? 1));
  }
  return used;
}

const read = new Map<string, { stamp: number; lib: Library }>();
/** A kept version as a library of one cell; undefined when it isn't kept or can't be read. Bounded: the 64 last read. */
function keptLibrary(kb: string, part: string, version: number): Library | undefined {
  const dir = join(kb, keptFolder(part, version));
  if (!isName(part) || !plainDir(dir)) return undefined;
  const stamp = libraryFolderStamp(dir), had = read.get(dir);
  if (had?.stamp === stamp) return had.lib;
  try {
    const lib = loadLibrary(readLibraryFolderFiles(dir));
    read.delete(dir);
    read.set(dir, { stamp, lib });
    if (read.size > 64) read.delete(read.keys().next().value!);
    return lib;
  } catch {
    return undefined;
  }
}

export interface CellHere {
  lib: Library;
  cell: LibraryCell | undefined;
  /** The folder its stored files are named from (`views.model3d.stored.file`). */
  folder: string;
}

const getter = (libraries: PartLibraries) => (n: string) => libraries.get(n);
/** The library a public library's part is in here now: its own, or the one it moved to (Q0577). */
const homeNow = (libraries: PartLibraries, part: string) => cellHome(getter(libraries), SHARED_LIBRARY, part);

/**
 * A library's cell as this design has it: the version its parts were made with. The library's own when the design has
 * none of it yet, has the newest, or its version isn't kept here (`libraries.versions` says so).
 */
export function cellFor(libraries: PartLibraries, project: Project | undefined, library: string, name: string): CellHere {
  const home = cellHome(getter(libraries), library, name);
  const lib = home?.lib ?? libraries.get(library), cell = home?.cell, here = { lib, cell, folder: folderOf(lib.name) };
  const kb = libraries.kbRoot();
  if (!publicLibrary(lib.name) || !kb || !cell) return here;
  const version = versionsUsed(project).get(name);
  if (version === undefined || version >= cell.revision) return here;
  const kept = keptLibrary(kb, name, version)?.cells[name];
  return kept ? { lib: { ...lib, cells: { ...lib.cells, [name]: kept } }, cell: kept, folder: keptFolder(name, version) } : here;
}

const libraryHere = (kb: string, part: string) => PUBLIC_LIBRARIES.map((l) => l.name).sort((a, b) => Number(b === SHARED_LIBRARY) - Number(a === SHARED_LIBRARY)).find((l) => existsSync(libraryCellDir(join(kb, folderOf(l)), part))) ?? SHARED_LIBRARY;

/** The knowledge base's simulation models as this design has them: a shared part's are those of its version. */
export function modelsFor(kb: string | undefined, project: Project | undefined): SimModelEntry[] {
  let all = loadModels(kb);
  if (!kb) return all;
  for (const [part, version] of versionsUsed(project)) {
    const own = libraryCellRel(kb, libraryHere(kb, part), part), now = versionIn(join(kb, own));
    if (now === undefined || version >= now || !keptLibrary(kb, part, version)) continue;
    const kept = modelsIn(kb, `${keptFolder(part, version)}/${part}`).map((m) => ({ ...m, cellDir: own })), at = all.findIndex((m) => m.cellDir === own);
    all = all.filter((m) => m.cellDir !== own);
    all.splice(at < 0 ? all.length : at, 0, ...kept);
  }
  return all;
}

const filesIn = (dir: string): Map<string, string> => {
  const out = new Map<string, string>();
  const walk = (rel: string) => {
    for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory() && e.name !== "derived") walk(p);
      else if (e.isFile() && !/\.mesh$|^\./.test(e.name)) out.set(p, fileHash(readFileSync(join(dir, p))));
    }
  };
  walk("");
  return out;
};

/** What differs between a kept version and the library's, in words. Kept while neither folder changes: 3D files are large. */
const differs = new Map<string, string[]>();
function differences(was: string, is: string): string[] {
  const key = [was, is].flatMap((d) => [d, libraryFolderStamp(dirname(d))]).join("\n"), had = differs.get(key);
  if (had) return had;
  const a = filesIn(was), b = filesIn(is);
  const out = inWords([...new Set([...a.keys(), ...b.keys()])].filter((p) => p !== "README.md" && !p.startsWith("knowledge/") && a.get(p) !== b.get(p)));
  if (differs.size >= 256) differs.clear();
  differs.set(key, out);
  return out;
}

/** The footprint a cell stands on: the maker's pads, else the one stored for its usual package. */
export function cellFootprint(library: string, c: LibraryCell): string | undefined {
  const pkg = cellDefaultPackage(c) ?? Object.keys(cellPackages(c))[0], maker = makerFootprint(library, c, pkg);
  return maker.asked && maker.why === undefined ? maker.libId : pkg ? cellPackages(c)[pkg]?.footprint : undefined;
}
const looks = (library: string, c: LibraryCell) => {
  const footprint = cellFootprint(library, c);
  return { symbol: c.symbol, ...(footprint ? { footprint } : {}) };
};

/** `libraries.versions`: the shared parts in a design, each with the version it has and the library's. Reads only. */
export function versionsInDesign(libraries: PartLibraries, project: Project | undefined): Methods["libraries.versions"]["result"] {
  const kb = libraries.kbRoot(), parts: SharedPartVersions[] = [];
  if (!kb || !project) return { parts };
  const { bindings } = librariesOf(project);
  for (const [name, uses] of [...versionsUsed(project)].sort(([a], [b]) => a.localeCompare(b))) {
    const home = homeNow(libraries, name), now = home?.cell;
    if (!now) continue; // not here: nothing to offer
    const library = home.lib.name;
    const refs = Object.values(project.sheets).flatMap((d) => d.symbols).filter((s) => publicLibrary(bindings[s.uuid]?.library) && bindings[s.uuid]?.cell === name).map((s) => s.annotations[0]?.reference ?? s.fields["Reference"] ?? "?");
    const mistakeIn = (v: number) => now.revisions.find((r) => r.revision === v && r.mistake)?.mistake;
    const mistake = mistakeIn(uses), newestMistake = mistakeIn(now.revision);
    const out: SharedPartVersions = {
      library, cell: name, parts: [...new Set(refs)].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), uses, newest: now.revision,
      kept: uses >= now.revision, ...(mistake ? { mistake } : {}), ...(newestMistake ? { newestMistake } : {}),
      changes: now.revisions.filter((r) => r.revision > uses).map((r) => ({ version: r.revision, ...(r.note ? { note: r.note } : {}) })),
    };
    if (uses < now.revision) {
      const kept = keptLibrary(kb, name, uses)?.cells[name];
      out.after = looks(library, now);
      if (kept) {
        out.kept = true;
        out.before = looks(library, kept);
        out.what = differences(join(kb, keptFolder(name, uses), name), libraryCellDir(join(kb, folderOf(library)), name));
      }
    }
    parts.push(out);
  }
  return { parts };
}
