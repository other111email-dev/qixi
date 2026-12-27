/**
 * Is the cell that is to be made there already (Qixi Q0101)? One look for both apps, by hand and through an agent.
 */
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { type CellThere, cellFolderName, takenWords } from "@zhinu/core";
import { readCellReadme } from "@zhinu/kb";
import { hasDesignFile } from "./design-dir.ts";
import { cellIdOfEntry } from "./cell-ids.ts";
import { type CellEntry, cellIndex } from "./cell-index.ts";
import { itemDirMap } from "./projects.ts";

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
  ...(c.top === "libraries" ? { library: true as const } : {}),
});

/** The README key an imported cell keeps the hash of its files under. */
export const IMPORTED_HASH = "importedHash";

/**
 * The cell a new one's name means: by its id, its folder's name, or, in a project, its title, as names are written in a
 * folder (so "Tube preamp" finds tube-preamp). A library's cell counts by its id and its folder only: parts have short titles.
 */
export function cellOfName(kb: string, name: string): CellThere | undefined {
  const index = cellIndex(kb), want = cellFolderName(name), low = name.trim().toLowerCase();
  const own = index.filter((c) => c.top !== "libraries");
  const is = (s: string) => s.toLowerCase() === low || s.toLowerCase() === want;
  const c = own.find((e) => is(e.id)) ?? own.find((e) => is(e.folder)) ?? own.find((e) => cellFolderName(e.title) === want) ?? index.find((e) => is(e.id) || is(e.folder));
  if (c) return said(kb, c, index, "name");
  // A folder no cell can be read from yet: one being made this moment, or with a README that can't be read.
  const dir = [...itemDirMap(kb)].find(([folder]) => is(folder))?.[1];
  return dir ? { cell: basename(dir), title: basename(dir), dir: dir.slice(kb.length).replace(/\\/g, "/").replace(/^\/+/, ""), why: "name", schematic: false } : undefined;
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
