/**
 * Is the cell that is to be made there already (Qixi Q0101)? One look for both apps, by hand and through an agent.
 */
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { type CellThere, cellFolderName, takenWords } from "@zhinu/core";
import { folderSlug, PROJECTS_DIR, readCellReadme } from "@zhinu/kb";
import { hasDesignFile } from "./design-dir.ts";
import { cellIdOfEntry } from "./cell-ids.ts";
import { type CellEntry, cellIndex } from "./cell-index.ts";
import { itemDirMap, readProjectMeta } from "./projects.ts";

/** Nothing was made: a cell has the name. The session adds whose it is (`there.by`) and says it again. */
export class CellTaken extends Error {
  readonly there: CellThere;
  constructor(there: CellThere) {
    super(takenWords(there));
    this.there = there;
  }
}

const said = (kb: string, c: CellEntry, index: CellEntry[], why: CellThere["why"]): CellThere => ({
  cell: cellIdOfEntry(c, index), title: c.name ?? c.title, dir: c.dir, why,
  schematic: ["views/schematic", "hardware"].some((v) => hasDesignFile(join(kb, c.dir, v))),
  home: c.top === "libraries" ? c.home : (readProjectMeta(join(kb, c.top, c.home))?.title ?? c.home),
  ...(c.top === "libraries" ? { library: true as const } : {}),
});

/** The README key an imported cell keeps the hash of its files under. */
export const IMPORTED_HASH = "importedHash";

/** Where the new one goes: a project (its folder, or a new one's name), a library, or neither: a project of its own. */
export interface NewHome { project?: string | undefined; library?: string | undefined }

/** The cell with this id or folder, wherever it is: an id is one cell's in the whole knowledge base. */
export function cellOfId(kb: string, id: string): CellThere | undefined {
  const index = cellIndex(kb), low = id.trim().toLowerCase(), c = index.find((e) => e.id.toLowerCase() === low) ?? index.find((e) => e.folder.toLowerCase() === low);
  if (c) return said(kb, c, index, "name");
  // A folder no cell can be read from yet: one being made this moment, or with a README that can't be read.
  const dir = [...itemDirMap(kb)].find(([folder]) => folder.toLowerCase() === low)?.[1];
  return dir ? { cell: basename(dir), title: basename(dir), dir: dir.slice(kb.length).replace(/\\/g, "/").replace(/^\/+/, ""), why: "name", schematic: false } : undefined;
}

/**
 * The cells a new one's name means: by id, by folder, or, in a project, by title as names are written in a folder (so
 * "Tube preamp" finds tube-preamp). A library's cell counts by its id and its folder only: parts have short titles.
 * `there`: in the place the new one goes, so the name is taken. `also`: in another project or a library, where the same
 * name may well mean something else. All projects of one cell of its own count as one place: they are where cells without a
 * project go.
 */
export function cellsOfName(kb: string, name: string, to: NewHome = {}): { there?: CellThere; also?: CellThere } {
  const index = cellIndex(kb), want = cellFolderName(name), low = name.trim().toLowerCase();
  const is = (s: string) => s.toLowerCase() === low || s.toLowerCase() === want;
  const asked = to.project?.trim(), home = asked && (existsSync(join(kb, PROJECTS_DIR, asked)) ? asked : folderSlug(asked));
  const here = (e: CellEntry) => (to.library ? e.top === "libraries" && e.home === to.library : e.top !== "libraries" && (home ? e.home === home : e.home === e.folder || e.home === folderSlug(name)));
  const rank = (e: CellEntry): number => (is(e.id) ? 0 : is(e.folder) ? 1 : e.top !== "libraries" && cellFolderName(e.title) === want ? 2 : 9);
  const hits = index.filter((e) => rank(e) < 9).sort((a, b) => Number(a.top === "libraries") - Number(b.top === "libraries") || rank(a) - rank(b));
  const there = hits.find(here), also = hits.find((e) => !here(e));
  return { ...(there ? { there: said(kb, there, index, "name") } : {}), ...(also ? { also: said(kb, also, index, "name") } : {}) };
}

/** The cell that was imported from these very files; of several, the one of this name, then the first by id. */
export function cellOfFiles(kb: string, hash: string, name: string): CellThere | undefined {
  const index = cellIndex(kb), want = cellFolderName(name);
  const c = index.filter((e) => e.top !== "libraries" && importedHash(join(kb, e.dir)) === hash)
    .sort((a, b) => Number(b.id === want) - Number(a.id === want) || (a.id < b.id ? -1 : 1))[0];
  return c && said(kb, c, index, "file");
}

const importedHash = (cell: string): unknown => {
  try {
    return readCellReadme(readFileSync(join(cell, "README.md"), "utf8"))?.meta[IMPORTED_HASH];
  } catch {
    return undefined;
  }
};
