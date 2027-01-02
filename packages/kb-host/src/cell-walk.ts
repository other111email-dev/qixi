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
import { CELL_PRODUCTION_DIR, cellNameOf, DERIVED_DIR, hasCellExt, HISTORY_DIR, KNOWLEDGE_DIR, LEGACY_CELL_JSON, LEGACY_HARDWARE_DIR, LEGACY_ITEM_JSON, LEGACY_MECHANICAL_DIR, LIBRARIES_DIR, PROJECT_FILE, PROJECTS_DIR, readCellReadme, readProjectReadme, RELEASES_DIR, VIEWS_DIR } from "@zhinu/kb";

/** Folders in a project that never hold cells: what its cells share, knowledge, a tool's own. One straight under `projects/` is a project, whatever its name. */
const NOT_LOOKED_IN = new Set([CELL_PRODUCTION_DIR, KNOWLEDGE_DIR, HISTORY_DIR, RELEASES_DIR, DERIVED_DIR, VIEWS_DIR, "chat", "node_modules"]);
/** Of those, the ones that are no cell either, whatever is in them. */
const NEVER_A_CELL = new Set([CELL_PRODUCTION_DIR, DERIVED_DIR, "node_modules"]);
/** Whether cells in a folder of this name are not found, `depth` folders below `projects/`: none may be put there. */
export const notLookedIn = (name: string, depth: number): boolean => (depth > 0 ? NOT_LOOKED_IN.has(name) : name === "node_modules");
/** Deeper than anybody sorts by hand: a stop for a folder made by a program gone wrong. */
const MAX_DEPTH = 32;
const CELL_FILES = [LEGACY_CELL_JSON, LEGACY_ITEM_JSON];
/** A cell's folders before kbSchemaVersion 6. People call their own so too. */
const OLD_CELL_DIRS = [LEGACY_HARDWARE_DIR, LEGACY_MECHANICAL_DIR];
/** What Qixi wrote in the two old ones: a folder of one's own has a parts list or a drawing in it, not these. */
const OLD_CELL_FILES = new Set(["project.json", "schematic.jsonl", "source.json", "features.json", "assembly.json", "sketches.json", "refs.json", "interfaces.json", "parameters.json"]);
const saysCell = (abs: string) => {
  try {
    return !!readCellReadme(readFileSync(join(abs, "README.md"), "utf8"));
  } catch {
    return false;
  }
};
/** Whether a cell that says so itself is somewhere below. Asked only of a folder that has a cell's folders and no word on what it is. */
function cellsBelow(abs: string, depth = 0): boolean {
  return names(abs).some((n) => {
    if (n.startsWith(".") || NEVER_A_CELL.has(n) || (depth === 0 && n === VIEWS_DIR) || !stat(join(abs, n))?.isDirectory()) return false;
    return hasCellExt(n) || saysCell(join(abs, n)) || CELL_FILES.some((f) => !!stat(join(abs, n, f))) || (depth < MAX_DEPTH && cellsBelow(join(abs, n), depth + 1));
  });
}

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
const known = new Map<string, { at: string; cell: boolean | "maybe" }>();
const KNOWN_MAX = 20_000;
function holdsCell(abs: string, dirTime: number): boolean {
  const readme = join(abs, "README.md"), at = [dirTime, ...[readme, ...OLD_CELL_DIRS.map((n) => join(abs, n))].map((p) => stat(p)?.mtimeMs ?? -1)].join("|"), had = known.get(abs);
  let cell = had?.at === at ? had.cell : undefined;
  if (cell === undefined) {
    let text = "";
    try {
      text = readFileSync(readme, "utf8");
    } catch {
      /* none, or one that can't be read */
    }
    // A project that keeps a folder of such a name beside its cells is still a project.
    if (readCellReadme(text)) cell = true;
    else if (readProjectReadme(text) || stat(join(abs, PROJECT_FILE))) cell = false;
    else if (CELL_FILES.some((n) => !!stat(join(abs, n)))) cell = true;
    else cell = stat(join(abs, VIEWS_DIR)) || OLD_CELL_DIRS.some((n) => names(join(abs, n)).some((f) => OLD_CELL_FILES.has(f))) ? "maybe" : false;
    if (known.size >= KNOWN_MAX) known.clear();
    known.set(abs, { at, cell });
  }
  // By its folders alone it is one only when no cell is below it: a cell never holds another. Looked at each time, as one may be made further down.
  return cell === "maybe" ? !cellsBelow(abs) : cell;
}

/**
 * Every cell folder under `projects/` (relative to the knowledge base), one just made with nothing in it yet too. `seen`
 * gets each folder looked into. `named`: a cell of this name counts also when it starts with `_` (one asked for by name);
 * `hidden`: all of those do.
 */
export function projectCellDirs(kb: string, opts: { links?: boolean; named?: string; hidden?: boolean; seen?: (rel: string, time: number) => void } = {}): string[] {
  const out: string[] = [];
  const look = (rel: string, depth: number) => {
    for (const n of names(join(kb, rel))) {
      if (n.startsWith(".") || (n.startsWith("_") && !opts.hidden && (opts.named === undefined || cellNameOf(n) !== opts.named))) continue;
      const closed = notLookedIn(n, depth);
      if (closed && NEVER_A_CELL.has(n)) continue;
      const d = `${rel}/${n}`, abs = join(kb, d), st = stat(abs, opts.links && depth < 2);
      if (!st?.isDirectory()) continue;
      if (hasCellExt(n)) out.push(d);
      else {
        if (!closed) opts.seen?.(d, st.mtimeMs);
        if (holdsCell(abs, st.mtimeMs)) out.push(d);
        else if (!closed && depth < MAX_DEPTH) look(d, depth + 1);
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
