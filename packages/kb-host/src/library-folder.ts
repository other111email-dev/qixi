/**
 * Library folders on disk (Qixi Q0009, batch 27 e12): the files a library format reads, as a path → text map, for both
 * apps' hosts (Zhinü's PartLibraries, Niulang's library cells, the migrations). Format-agnostic: core's `loadLibrary`
 * reads the map (v5: README.md + a folder per cell; v4 and older: library.json + cells/*.json).
 *
 * Read: the top `README.md`, `library.json`, `cells/*.json`, and in each cell folder its `README.md`, `table.jsonl`,
 * `views/<view>/*.json` and `knowledge/*.json`. Stored models (`models/`) and Niulang's snapshots (`functions/`) are
 * the hosts' own and not read here. Symbolic links aren't followed.
 */
import { lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "./confined-fs.ts";
import { basename, dirname, join } from "node:path";
import { cellFolderOf, cellNameOf, hasCellExt, familyFromRecords, FAMILY_CSV, familyVariantNames, frontMatterText, isAbsolutePath, KB_LOCAL_LIBRARIES, type LocalLibraryPaths, MODEL_FILE_RE, ORDERING_CSV, parseDatasheetRecords, parseFrontMatter, spliceFamilyRecords, trimReadmeFm } from "@zhinu/kb";

/** Folders a library keeps beside its cells (never a cell): matches core's LIBRARY_RESERVED. */
const RESERVED = new Set(["models", "functions", "cells", "views", "knowledge", "history", "releases", "derived"]);

const lstat = (p: string) => {
  try {
    return lstatSync(p);
  } catch {
    return undefined;
  }
};
const isDir = (p: string) => !!lstat(p)?.isDirectory();
const isFile = (p: string) => !!lstat(p)?.isFile();
const list = (p: string) => {
  try {
    return readdirSync(p).sort();
  } catch {
    return [];
  }
};

/**
 * A library's file map names each cell's folder without `.cell` (Qixi Q0578): that is the cell's name, it is the same for a
 * library from before kbSchemaVersion 22, and core's library format never sees the ending. These two say where a cell is
 * on the disk: its folder with the ending; one without it when that is what is there; with it for a new cell.
 */
export function libraryCellDir(dir: string, name: string): string {
  const now = join(dir, cellFolderOf(name));
  return !isDir(now) && isDir(join(dir, name)) ? join(dir, name) : now;
}
/** A file of the map (`<cell>/views/…`, `README.md`) → its place on the disk. */
export function libraryFilePath(dir: string, rel: string): string {
  const at = rel.indexOf("/"), top = at < 0 ? "" : rel.slice(0, at);
  return !top || RESERVED.has(top.toLowerCase()) ? join(dir, rel) : join(libraryCellDir(dir, top), rel.slice(at + 1));
}
/** A library cell's folder in the knowledge base (`libraries/<library>/<name>.cell`), from the folder's name without the ending. */
export const libraryCellRel = (kb: string, library: string, name: string): string => `libraries/${library}/${basename(libraryCellDir(join(kb, "libraries", library), name))}`;

/** A library folder: v5 (README.md with `format: zhinu-library`) or older (library.json). */
export function isLibraryFolder(dir: string): boolean {
  if (isFile(join(dir, "library.json"))) return true;
  if (!isFile(join(dir, "README.md"))) return false;
  try {
    return parseFrontMatter(readFileSync(join(dir, "README.md"), "utf8")).fm.format === "zhinu-library";
  } catch {
    return false;
  }
}

/** A cell's datasheet records (Q0036): the library format owns only its `family` records in it (spliceFamilyRecords). */
const DS_FILE = "views/datasheet/datasheet.jsonl";
const isDsFile = (rel: string) => /^[^/]+\/views\/datasheet\/datasheet\.jsonl$/.test(rel);
const readText = (p: string) => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return undefined;
  }
};

/**
 * What a library save writes for one file, given what is on disk (Q0036): a cell's datasheet.jsonl gets the save's
 * `family` records spliced into the file as it is (the reading's records kept); a cell's README loses what that
 * datasheet's header holds (the kept copy, the variant names). Everything else as given. undefined: write nothing
 * (or remove, for a datasheet.jsonl left with no records and no sources).
 */
function libraryWriteText(dir: string, rel: string, text: string | undefined): string | undefined {
  if (isDsFile(rel)) return spliceFamilyRecords(readText(libraryFilePath(dir, rel)), text);
  const m = /^([^/]+)\/README\.md$/.exec(rel);
  if (m && text !== undefined) {
    const cell = libraryCellDir(dir, m[1]!), ds = readText(join(cell, DS_FILE));
    if (ds === undefined) return text;
    try {
      const p = parseDatasheetRecords(ds);
      if (!p.header) return text;
      const fam = familyFromRecords(p.records, { [FAMILY_CSV]: readText(join(cell, "views/datasheet", FAMILY_CSV)), [ORDERING_CSV]: readText(join(cell, "views/datasheet", ORDERING_CSV)) });
      const { fm, body } = parseFrontMatter(text);
      const trimmed = trimReadmeFm(fm, p.header, familyVariantNames(fam));
      return JSON.stringify(trimmed) === JSON.stringify(fm) ? text : frontMatterText(trimmed, body);
    } catch {
      return text;
    }
  }
  return text;
}

/** The view and knowledge files of a library part the library format reads (besides the model view's entries). */
const LIBRARY_VIEW_FILES = ["views/symbol/symbol.json", "views/layout/footprint.json", "views/3d/model3d.json", "views/spice/model.json", "knowledge/family.json", DS_FILE, `views/datasheet/${FAMILY_CSV}`, `views/datasheet/${ORDERING_CSV}`];

/** A cell README a library reads as a part (`kind: cell` with a `partKind`, as libraryCellFromFiles). */
function isLibraryPart(readme: string | undefined): boolean {
  if (readme === undefined) return false;
  try {
    const { fm } = parseFrontMatter(readme);
    return fm.kind === "cell" && fm.partKind !== undefined;
  } catch {
    return true; // unreadable: let the library's reader say so
  }
}

/** The library format's files of a folder (relative paths, a cell's folder without `.cell` → text). */
export function readLibraryFolderFiles(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const add = (rel: string, at = join(dir, rel)) => {
    if (isFile(at)) out[rel] = readFileSync(at, "utf8");
  };
  add("README.md");
  add("library.json");
  for (const f of list(join(dir, "cells"))) if (f.endsWith(".json")) add(`cells/${f}`);
  const all = new Set(list(dir));
  for (const folder of all) {
    const d = cellNameOf(folder), base = join(dir, folder);
    if (folder.startsWith(".") || RESERVED.has(folder.toLowerCase()) || !isDir(base)) continue;
    // Both `X` and `X.cell`: the one with the ending is the cell (kb check says that two have its id).
    if (!hasCellExt(folder) && all.has(cellFolderOf(folder))) continue;
    if (!isFile(join(base, "README.md"))) continue;
    const addIn = (rel: string) => add(`${d}/${rel}`, join(base, rel));
    addIn("README.md");
    // Only a library part's files (batch 35 r1, batch 34 review B #3): a bench or a designed cell beside the parts
    // (`testbench_for`, cell.create in a library, D0514) has no partKind, and its schematic, simulations and knowledge
    // aren't the library format's. Not read (the library cache doesn't parse them), so a save never touches them.
    if (!isLibraryPart(out[`${d}/README.md`])) continue;
    addIn("table.jsonl");
    // Exactly the files the library format reads (library-layout.ts's libraryCellFiles and libraryCellFromFiles): other
    // files in the cell's views and knowledge (the datasheet view, Niulang's 3D and assembly, a drawing, knowledge.jsonl)
    // are the other tools', so writeLibraryCells can't remove them.
    for (const v of LIBRARY_VIEW_FILES) addIn(v);
    // The model view (library format v7, Qixi Q0020): each entry's entry.json and its model file.
    for (const e of list(join(base, "views", "models"))) for (const f of list(join(base, "views", "models", e))) if (f === "entry.json" || MODEL_FILE_RE.test(f)) addIn(`views/models/${e}/${f}`);
  }
  return out;
}

/** Newest change among a library folder's format files (for a reader's cache). */
export function libraryFolderStamp(dir: string): number {
  let t = 0;
  for (const rel of Object.keys(readLibraryFolderFiles(dir))) t = Math.max(t, statSync(libraryFilePath(dir, rel)).mtimeMs);
  for (const d of [dir, join(dir, "cells")]) if (isDir(d)) t = Math.max(t, statSync(d).mtimeMs);
  return t;
}

function writeAtomic(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${basename(path)}.qixi-tmp-${process.pid}`);
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

/** Write a library's files (each atomically); only the files that changed. */
export function writeLibraryFolderFiles(dir: string, files: Record<string, string>, only?: readonly string[]): string[] {
  const written: string[] = [];
  // The datasheet records first, so a README trimmed against them sees this save's family.
  const order = Object.entries(files).sort(([a], [b]) => Number(isDsFile(b)) - Number(isDsFile(a)) || Number(/\.csv$/.test(b)) - Number(/\.csv$/.test(a)));
  for (const [rel, given] of order) {
    if (only && !only.includes(rel)) continue;
    const p = libraryFilePath(dir, rel);
    const text = libraryWriteText(dir, rel, given);
    if (text === undefined) {
      if (isDsFile(rel) && isFile(p)) {
        unlinkSync(p);
        written.push(rel);
      }
      continue;
    }
    if (isFile(p) && readFileSync(p, "utf8") === text) continue;
    writeAtomic(p, text);
    written.push(rel);
  }
  return written;
}

/** Remove one cell's folder files (v5) and the folder when nothing else is left in it; a v4 `cells/<f>.json` too. */
export function removeLibraryCellFiles(dir: string, folder: string, legacyFile?: string): void {
  const base = libraryCellDir(dir, folder);
  const known = Object.keys(readLibraryFolderFiles(dir)).filter((r) => r.startsWith(`${folder}/`));
  for (const r of known) unlinkSync(libraryFilePath(dir, r));
  const prune = (p: string) => {
    if (!isDir(p)) return;
    for (const n of list(p)) prune(join(p, n));
    if (!list(p).length) rmdirSync(p);
  };
  prune(base);
  if (legacyFile && isFile(join(dir, legacyFile))) unlinkSync(join(dir, legacyFile));
}

/**
 * Write a library's files and, for each cell folder written (`folders`), remove the view / knowledge / table files that
 * folder had and the new files don't (a footprint, a spice model, a table taken away must not come back on load).
 * Returns the files written and removed.
 */
export function writeLibraryCells(dir: string, files: Record<string, string>, folders: readonly string[], only?: readonly string[]): { written: string[]; removed: string[] } {
  const before = Object.keys(readLibraryFolderFiles(dir));
  const written = writeLibraryFolderFiles(dir, files, only);
  const removed: string[] = [];
  for (const f of folders) {
    const cell = libraryCellDir(dir, f);
    for (const rel of before) {
      if (!rel.startsWith(`${f}/`) || rel === `${f}/README.md` || rel in files) continue;
      // Model entries other than `kicad` (Qixi Q0020) are the model tools' (sim.model.*): a cell save never removes them.
      if (rel.startsWith(`${f}/views/models/`) && !rel.startsWith(`${f}/views/models/kicad/`)) continue;
      // A datasheet.jsonl the save has no family for keeps its reading: only its family records go (Q0036).
      if (isDsFile(rel)) {
        const t = libraryWriteText(dir, rel, undefined);
        if (t !== undefined) {
          if (t !== readText(libraryFilePath(dir, rel))) writeAtomic(libraryFilePath(dir, rel), t);
          continue;
        }
      }
      unlinkSync(libraryFilePath(dir, rel));
      removed.push(rel);
    }
    const prune = (p: string) => {
      if (!isDir(p)) return;
      for (const n of list(p)) prune(join(p, n));
      if (p !== cell && !list(p).length) rmdirSync(p);
    };
    prune(cell);
  }
  return { written, removed };
}

/**
 * Keep library cells' paths on this computer out of the shared files (Qixi Q0005, Q0009): a cell whose `datasheet` is
 * an absolute path is saved without it, the path recorded in `_kb/local/libraries.json` by the cell's id. Returns the
 * cells as they are to be saved (others unchanged). `idOf` gives a cell's id (its own, or the one it will be saved with).
 * `changed`: the cells this save is about; one of them saved with no datasheet drops its kept path (taken away on purpose).
 */
export function keepMachinePathsLocal<C extends { name: string; id?: string | undefined; datasheet?: string | undefined }>(kb: string, cells: Record<string, C>, idOf: (c: C) => string, changed: readonly string[] = []): Record<string, C> {
  const local: Record<string, { datasheet?: string }> = {};
  const drop = changed.filter((n) => cells[n] && !cells[n]!.datasheet).map((n) => idOf(cells[n]!));
  const out: Record<string, C> = {};
  for (const [n, c] of Object.entries(cells)) {
    if (typeof c.datasheet === "string" && isAbsolutePath(c.datasheet)) {
      local[idOf(c)] = { datasheet: c.datasheet };
      const { datasheet: _d, ...rest } = c;
      out[n] = rest as C;
    } else out[n] = c;
  }
  if (Object.keys(local).length || drop.length) {
    const file = join(kb, KB_LOCAL_LIBRARIES);
    let cur: LocalLibraryPaths = { schemaVersion: 1, kind: "library-machine-paths", cells: {} };
    try {
      cur = JSON.parse(readFileSync(file, "utf8")) as LocalLibraryPaths;
    } catch {
      // a new file
    }
    const kept = Object.fromEntries(Object.entries(cur.cells ?? {}).filter(([id]) => !drop.includes(id)));
    const next = { ...cur, cells: { ...kept, ...local } };
    if (JSON.stringify(next) !== JSON.stringify(cur)) writeAtomic(file, `${JSON.stringify(next, null, 2)}\n`);
  }
  return out;
}

/** The paths `keepMachinePathsLocal` keeps for this computer, by cell id. */
export function localLibraryPaths(kb: string): LocalLibraryPaths["cells"] {
  try {
    return (JSON.parse(readFileSync(join(kb, KB_LOCAL_LIBRARIES), "utf8")) as LocalLibraryPaths).cells ?? {};
  } catch {
    return {};
  }
}
