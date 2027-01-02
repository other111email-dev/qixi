/**
 * Where the cells are (Qixi Q0577, Q0578). Under `projects/` folders are free: a cell sits straight in it or in folders of
 * one's own, to any depth, and a cell never holds another cell, so nothing below one is looked at. A library stays flat:
 * `libraries/<library>/<cell>`. One walk for every reader, so that they all see the same cells.
 *
 * A folder is a cell when its name ends in `.cell`, or, as before kbSchemaVersion 22, when it holds a cell's files: views/,
 * hardware/, mechanical/, an old cell file, or a README that says `kind: cell`. Links aren't followed, but for a person's own
 * folder straight under `projects/` (`links`), as before.
 */
import { lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { CELL_PRODUCTION_DIR, DERIVED_DIR, hasCellExt, HISTORY_DIR, KNOWLEDGE_DIR, LEGACY_CELL_JSON, LEGACY_HARDWARE_DIR, LEGACY_ITEM_JSON, LEGACY_MECHANICAL_DIR, LIBRARIES_DIR, PROJECTS_DIR, readCellReadme, readProjectReadme, RELEASES_DIR, VIEWS_DIR } from "@zhinu/kb";

/** Folders beside cells that never hold one: what a project's cells share, knowledge, a tool's own. */
const NOT_LOOKED_IN = new Set([CELL_PRODUCTION_DIR, KNOWLEDGE_DIR, HISTORY_DIR, RELEASES_DIR, DERIVED_DIR, VIEWS_DIR, "chat", "node_modules"]);
/** Deeper than anybody sorts by hand: a stop for a folder made by a program gone wrong. */
const MAX_DEPTH = 32;
const CELL_FILES = [VIEWS_DIR, LEGACY_CELL_JSON, LEGACY_ITEM_JSON, LEGACY_HARDWARE_DIR, LEGACY_MECHANICAL_DIR];

const stat = (p: string, links = false) => {
  try {
    return (links ? statSync : lstatSync)(p, { throwIfNoEntry: false });
  } catch {
    return undefined;
  }
};
const names = (p: string): string[] => {
  try {
    return readdirSync(p).sort();
  } catch {
    return [];
  }
};

/** What a folder without the ending is, by what is in it, kept while neither it nor its README changed: the walk asks at every look. */
const known = new Map<string, { at: string; cell: boolean }>();
const KNOWN_MAX = 20_000;
function holdsCell(abs: string, dirTime: number): boolean {
  const readme = join(abs, "README.md"), at = `${dirTime}|${stat(readme)?.mtimeMs ?? -1}`, had = known.get(abs);
  if (had?.at === at) return had.cell;
  let cell = false, project = false;
  try {
    const text = readFileSync(readme, "utf8");
    cell = !!readCellReadme(text);
    project = !cell && !!readProjectReadme(text);
  } catch {
    /* none, or one that can't be read */
  }
  // A project that keeps a folder of such a name beside its cells is still a project.
  cell ||= !project && CELL_FILES.some((n) => !!stat(join(abs, n)));
  if (known.size >= KNOWN_MAX) known.clear();
  known.set(abs, { at, cell });
  return cell;
}

/** Every cell folder under `projects/` (relative to the knowledge base), one just made with nothing in it yet too. `seen` gets each folder looked into. */
export function projectCellDirs(kb: string, opts: { links?: boolean; seen?: (rel: string, time: number) => void } = {}): string[] {
  const out: string[] = [];
  const look = (rel: string, depth: number) => {
    for (const n of names(join(kb, rel))) {
      if (n.startsWith(".") || n.startsWith("_") || NOT_LOOKED_IN.has(n)) continue;
      const d = `${rel}/${n}`, abs = join(kb, d), st = stat(abs, opts.links && depth < 2);
      if (!st?.isDirectory()) continue;
      if (hasCellExt(n)) out.push(d);
      else {
        opts.seen?.(d, st.mtimeMs);
        if (holdsCell(abs, st.mtimeMs)) out.push(d);
        else if (depth < MAX_DEPTH) look(d, depth + 1);
      }
    }
  };
  look(PROJECTS_DIR, 0);
  return out;
}

/** The folders of every library that may be cells (relative), whatever is in them. */
export function libraryCellDirsOf(kb: string): string[] {
  const out: string[] = [];
  const isDir = (p: string) => !!stat(p)?.isDirectory();
  for (const l of names(join(kb, LIBRARIES_DIR))) {
    if (l.startsWith(".") || !isDir(join(kb, LIBRARIES_DIR, l))) continue;
    for (const c of names(join(kb, LIBRARIES_DIR, l))) if (!c.startsWith(".") && !c.startsWith("_") && isDir(join(kb, LIBRARIES_DIR, l, c))) out.push(`${LIBRARIES_DIR}/${l}/${c}`);
  }
  return out;
}

/** Whether there is a cell to read in a folder: any of a cell's files, or a README that says it is one. */
export const isCellInside = (abs: string): boolean => holdsCell(abs, stat(abs)?.mtimeMs ?? -1);

/** Every cell folder (relative), projects then libraries, that has a cell's files in it. */
export const cellFolders = (kb: string): string[] => [...projectCellDirs(kb), ...libraryCellDirsOf(kb)].filter((d) => isCellInside(join(kb, d)));
