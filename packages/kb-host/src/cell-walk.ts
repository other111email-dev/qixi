/**
 * Where the cells are (Qixi Q0577, Q0578). Under `projects/` folders are free: a cell sits straight in it or in folders of
 * one's own, to any depth, and a cell never holds another cell, so nothing below one is looked at. A library stays flat:
 * `libraries/<library>/<cell>`. One walk for every reader, so that they all see the same cells.
 *
 * A folder is a cell when its name ends in `.cell`, when its README says `kind: cell` or it has an old cell file, or, where
 * cells were before kbSchemaVersion 22 (`projects/<p>/<cell>`, a library's), when it holds Qixi's own views/, hardware/ or
 * mechanical/. Links aren't followed, but for a person's own folder straight under `projects/` (`links`), as before.
 */
import { lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { CELL_PRODUCTION_DIR, cellNameOf, DERIVED_DIR, hasCellExt, HISTORY_DIR, KNOWLEDGE_DIR, LEGACY_CELL_JSON, LEGACY_HARDWARE_DIR, LEGACY_ITEM_JSON, LEGACY_MECHANICAL_DIR, LIBRARIES_DIR, PROJECT_FILE, PROJECTS_DIR, readCellReadme, readProjectReadme, RELEASES_DIR, VIEW_NAMES, VIEWS_DIR } from "@zhinu/kb";

/** Folders in a project that never hold cells: what its cells share, knowledge, a tool's own. One straight under `projects/` is a project, whatever its name. */
const NOT_LOOKED_IN = new Set([CELL_PRODUCTION_DIR, KNOWLEDGE_DIR, HISTORY_DIR, RELEASES_DIR, DERIVED_DIR, VIEWS_DIR, "chat", "node_modules"]);
/** Never looked into for a cell a folder may hold. */
const NEVER_A_CELL = new Set([CELL_PRODUCTION_DIR, DERIVED_DIR, "node_modules"]);
/** Whether cells in a folder of this name are not found, `depth` folders below `projects/`: none may be put there. */
export const notLookedIn = (name: string, depth: number): boolean => (depth > 0 ? NOT_LOOKED_IN.has(name) : name === "node_modules");
/** Deeper than anybody sorts by hand: a stop for a folder made by a program gone wrong. */
const MAX_DEPTH = 32;
const CELL_FILES = [LEGACY_CELL_JSON, LEGACY_ITEM_JSON];
/** A cell's folders before kbSchemaVersion 6. People call their own so too. */
const OLD_CELL_DIRS = [LEGACY_HARDWARE_DIR, LEGACY_MECHANICAL_DIR];
/** What Qixi wrote in the two old ones: a folder of one's own has a parts list or a drawing in it, not these. */
const OLD_CELL_FILES = new Set(["project.json", "sheets", "schematic.jsonl", "source.json", "features.json", "assembly.json", "sketches.json", "refs.json", "interfaces.json", "parameters.json"]);
/** The views Qixi makes: a folder of one's own called views has pages or pictures in it. */
const OWN_VIEWS = new Set<string>([...VIEW_NAMES, "spice"]);
/** What a folder's README says it is. One whose front matter can't be read (a merge conflict in it) still hides no cell. */
const readmeSays = (abs: string): "cell" | "project" | undefined => {
  let text: string;
  try {
    text = readFileSync(join(abs, "README.md"), "utf8");
  } catch {
    return undefined;
  }
  try {
    return readCellReadme(text) ? "cell" : readProjectReadme(text) ? "project" : undefined;
  } catch {
    return hasCellExt(abs) || /^kind: *["']?(cell|item)\b/m.test(text) ? "cell" : /^kind: *["']?project\b/m.test(text) ? "project" : undefined;
  }
};
/** Whether a cell that says so itself is somewhere below. Asked only of a folder that has a cell's folders and no word on what it is. */
function cellsBelow(abs: string, depth = 0): boolean {
  return names(abs).some((n) => {
    if (n.startsWith(".") || NEVER_A_CELL.has(n) || (depth === 0 && n === VIEWS_DIR) || !stat(join(abs, n))?.isDirectory()) return false;
    return hasCellExt(n) || readmeSays(join(abs, n)) === "cell" || CELL_FILES.some((f) => !!stat(join(abs, n, f))) || (depth < MAX_DEPTH && cellsBelow(join(abs, n), depth + 1));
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

/** What a folder is, by what is in it, kept while neither it nor its README changed: the walk asks at every look. "maybe": only its folders say so. */
const known = new Map<string, { at: string; cell: boolean | "maybe" }>();
const KNOWN_MAX = 20_000;
function holdsCell(abs: string, dirTime: number): boolean | "maybe" {
  const readme = join(abs, "README.md"), at = [dirTime, ...[readme, join(abs, VIEWS_DIR), ...OLD_CELL_DIRS.map((n) => join(abs, n))].map((p) => stat(p)?.mtimeMs ?? -1)].join("|"), had = known.get(abs);
  if (had?.at === at) return had.cell;
  const says = readmeSays(abs);
  // A project that keeps a folder of such a name beside its cells is still a project.
  const cell = says === "cell" ? true
    : says === "project" || stat(join(abs, PROJECT_FILE)) ? false
    : CELL_FILES.some((n) => !!stat(join(abs, n))) ? true
    : names(join(abs, VIEWS_DIR)).some((v) => OWN_VIEWS.has(v)) || OLD_CELL_DIRS.some((n) => names(join(abs, n)).some((f) => OLD_CELL_FILES.has(f))) ? "maybe" : false;
  if (known.size >= KNOWN_MAX) known.clear();
  known.set(abs, { at, cell });
  return cell;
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
      if (n === "node_modules") continue;
      const d = `${rel}/${n}`, abs = join(kb, d), st = stat(abs, opts.links && depth < 2);
      if (!st?.isDirectory()) continue;
      if (hasCellExt(n)) out.push(d);
      else {
        if (!closed) opts.seen?.(d, st.mtimeMs);
        // By its folders alone only where cells were before kbSchemaVersion 22 (`projects/<p>/<cell>`), and with no cell
        // below it: a cell never holds another. Any other folder is a person's own, whatever is in it.
        const holds = holdsCell(abs, st.mtimeMs);
        if (holds === true || (holds && depth === 1 && !closed && !cellsBelow(abs))) out.push(d);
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
export const isCellInside = (abs: string): boolean => !!holdsCell(abs, stat(abs)?.mtimeMs ?? -1);
/** Whether a folder's README, or an old cell file, says it is a cell: what counts anywhere, not only where cells were before. */
export const saysItIsCell = (abs: string): boolean => holdsCell(abs, stat(abs)?.mtimeMs ?? -1) === true;

/** Every cell folder (relative), projects then libraries, that has a cell's files in it. */
export const cellFolders = (kb: string): string[] => [...projectCellDirs(kb).filter((d) => !hasCellExt(d) || isCellInside(join(kb, d))), ...libraryCellDirsOf(kb).filter((d) => isCellInside(join(kb, d)))];
