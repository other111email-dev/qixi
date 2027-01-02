/**
 * Library folders to the current library format, on disk (library format v2, D0368; v5, Qixi Q0009).
 *
 * Every `libraries/<name>/` older than LIBRARY_SCHEMA_VERSION is read (loadLibrary migrates it in memory) and written
 * forward: since v5 a README.md and a folder per cell (`@zhinu/kb` library-layout.ts) instead of library.json +
 * cells/<name>.json; the old files go to `_kb/local/backups/libraries-v4/<name>-<time>/` (nothing is deleted). Files
 * the library format doesn't know (models/, functions/) are left where they are. A folder already at the current
 * version is not touched, so running it again changes nothing. A folder that can't be read is reported and left.
 *
 * Crash-safe without a plan file: the new files are written first (each atomically), the README last (it is what makes
 * the folder read as v5); the old files are moved away after. A folder found with both (a crash between) reads as v5
 * (the README wins) and its old files are moved away on the next run.
 *
 * Designs aren't rewritten here: like every design format bump (D0013) they migrate when opened.
 */
import { existsSync, inFolder, mkdirSync, readdirSync, renameSync, rmdirSync, writeFileSync } from "@zhinu/kb-host/confined-fs";
import { dirname, join } from "node:path";
import { LIBRARY_SCHEMA_VERSION, libraryFilesVersion, loadLibrary, migrateLibraryFiles } from "@zhinu/core";
import { KB_BACKUPS_DIR } from "@zhinu/kb";
import { isLibraryFolder, readLibraryFolderFiles, writeLibraryFolderFiles } from "@zhinu/kb-host";

export interface LibraryMigration {
  library: string;
  from: number;
  to: number;
  cells: number;
  /** Written (false: already current, or `check`). */
  written: boolean;
  /** Where the old files went (relative to the knowledge base). */
  backup?: string;
  error?: string;
}

/**
 * Move a v4 folder's own files (library.json, cells/) out of a folder that is v5 now, and (v7, Qixi Q0020) each cell's
 * `views/spice/model.json` once its `views/models/kicad/entry.json` is written.
 */
function moveOldFiles(kb: string, rel: string, name: string): string | undefined {
  const dir = join(kb, rel);
  const spice = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(join(dir, d.name, "views", "spice", "model.json")) && existsSync(join(dir, d.name, "views", "models", "kicad", "entry.json"))).map((d) => `${d.name}/views/spice/model.json`);
  const old = [...["library.json", "cells"].filter((n) => existsSync(join(dir, n))), ...spice];
  if (!old.length) return undefined;
  const to = `${KB_BACKUPS_DIR}/libraries-v4/${name}-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  mkdirSync(join(kb, to), { recursive: true });
  for (const n of old) {
    mkdirSync(dirname(join(kb, to, n)), { recursive: true });
    renameSync(join(dir, n), join(kb, to, n));
    if (n.endsWith("/views/spice/model.json")) {
      try {
        rmdirSync(join(dir, dirname(n))); // views/spice, when nothing else is in it
      } catch {
        // something else is there: kept
      }
    }
  }
  return to;
}

/**
 * One library folder (`rel`, relative to the knowledge base) to the current format, written forward when older.
 * Returns what it did; `check` writes nothing.
 */
export function upgradeLibraryFolder(kb: string, rel: string, opts: { check?: boolean } = {}): LibraryMigration {
  const name = rel.split("/").pop()!;
  const dir = join(kb, rel);
  const files = readLibraryFolderFiles(dir);
  let from = 0;
  try {
    from = libraryFilesVersion(files);
  } catch (err) {
    return { library: name, from: 0, to: 0, cells: 0, written: false, error: `library.json: ${(err as Error).message}` };
  }
  if (from < 0) return { library: name, from, to: from, cells: 0, written: false }; // not a library (yet): nothing to do
  if (from >= LIBRARY_SCHEMA_VERSION) {
    // Finished before, or a crash left the old files beside the new: move them away now.
    const backup = opts.check ? undefined : moveOldFiles(kb, rel, name);
    return { library: name, from, to: from, cells: 0, written: !!backup, ...(backup ? { backup } : {}) };
  }
  try {
    const lib = loadLibrary(files);
    const next = migrateLibraryFiles(files).files;
    if (opts.check) return { library: name, from, to: LIBRARY_SCHEMA_VERSION, cells: Object.keys(lib.cells).length, written: false };
    // A v5 folder (or newer): the files the steps rewrite are copied first (D0507's v5 → v6 rewrites each cell's
    // views/symbol/symbol.json), into the knowledge base's backups; files the steps drop are moved there after (moveOldFiles).
    const changed = from >= 5 ? Object.keys(files).filter((p) => next[p] !== undefined && next[p] !== files[p]) : [];
    let copied: string | undefined;
    if (changed.length) {
      copied = `${KB_BACKUPS_DIR}/libraries-v${from}/${name}-${new Date().toISOString().replace(/[:.]/g, "-")}`;
      for (const p of changed) {
        mkdirSync(dirname(join(kb, copied, p)), { recursive: true });
        writeFileSync(join(kb, copied, p), files[p]!);
      }
    }
    const { "README.md": readme, ...rest } = next;
    // Only files a step changed: writing one as it was still sorts a datasheet's records, and then an installed shared
    // part no longer has the text it came with and counts as edited here (shared-library/plan.ts), so it gets no updates.
    writeLibraryFolderFiles(dir, Object.fromEntries(Object.entries(rest).filter(([p, text]) => p !== "library.json" && !p.startsWith("cells/") && text !== files[p])));
    writeLibraryFolderFiles(dir, { "README.md": readme! });
    const moved = moveOldFiles(kb, rel, name);
    const backup = [copied, moved].filter(Boolean).join(", ") || undefined;
    return { library: name, from, to: LIBRARY_SCHEMA_VERSION, cells: Object.keys(lib.cells).length, written: true, ...(backup ? { backup } : {}) };
  } catch (err) {
    return { library: name, from, to: from, cells: 0, written: false, error: (err as Error).message };
  }
}

/** Migrate (or with `check`, only list) the knowledge base's library folders. */
function migrateLibraryFoldersIn(workspace: string, opts: { check?: boolean } = {}): LibraryMigration[] {
  const root = join(workspace, "libraries");
  if (!existsSync(root)) return [];
  const out: LibraryMigration[] = [];
  for (const e of readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!isLibraryFolder(join(root, e.name))) continue;
    out.push(upgradeLibraryFolder(workspace, `libraries/${e.name}`, opts));
  }
  return out;
}

export const migrationLine = (m: LibraryMigration) =>
  m.error ? `${m.library}: can't migrate (${m.error}); left as it was` : m.from === m.to ? `${m.library}: already library format v${m.to}${m.backup ? ` (old files moved to ${m.backup})` : ""}` : `${m.library}: library format v${m.from} → v${m.to}, ${m.cells} cell${m.cells === 1 ? "" : "s"}${m.written ? "" : " (not written)"}${m.backup ? `; old files in ${m.backup}` : ""}`;

/** Held to its folder: a path a file made up can't lead out of it (confined-fs.ts). */
export function migrateLibraryFolders(...a: Parameters<typeof migrateLibraryFoldersIn>): ReturnType<typeof migrateLibraryFoldersIn> {
  return inFolder(a[0], () => migrateLibraryFoldersIn(...a));
}
