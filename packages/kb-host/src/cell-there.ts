/**
 * Is the cell that is to be made there already (Qixi Q0101)? One look for both apps, by hand and through an agent.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type CellThere, cellFolderName, cellNameKey, takenWords } from "@zhinu/core";
import { cellNameOf, folderSlug, PROJECTS_DIR, readCellReadme } from "@zhinu/kb";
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

/**
 * Cells whose folder is made and whose files are still being written (Niulang's writes wait): known from the first moment,
 * so of two people at once the second is told (Qixi Q0101). By knowledge base.
 */
interface Making extends CellEntry { as?: "part" | "assembly" | undefined; hash?: string | undefined; done: Promise<void> }
const making = new Map<string, Set<Making>>();

/** Say that a cell is being made; call the answer when its README is written, or when it failed. */
export function beginCell(kb: string, c: { id: string; dir: string; title: string; as?: "part" | "assembly" | undefined; hash?: string | undefined }): () => void {
  const [top = "", home = ""] = c.dir.split("/");
  let end!: () => void;
  const done = new Promise<void>((ok) => (end = ok)), m: Making = { ...c, folder: cellNameOf(c.dir), top, home, done }, all = making.get(kb) ?? new Set();
  making.set(kb, all.add(m));
  return () => (all.delete(m), end());
}
/** Is somebody bringing in these very files this moment? Then a promise for when they are in (or failed). */
export const comingIn = (kb: string, hash: string): Promise<void> | undefined => [...(making.get(kb) ?? [])].find((m) => m.hash === hash)?.done;
/** The cells there are, with those being made. */
const cellsNow = (kb: string): (CellEntry & { as?: Making["as"] })[] => {
  const index = cellIndex(kb), more = [...(making.get(kb) ?? [])];
  return more.length ? [...index.filter((e) => !more.some((m) => m.dir === e.dir)), ...more] : index;
};

const only = (kb: string, c: CellEntry & { as?: Making["as"] }): CellThere["only"] => {
  if (c.as) return c.as;
  const has = (v: string) => existsSync(join(kb, c.dir, "views", v));
  if (c.top === "libraries" || schematicOf(kb, c)) return undefined;
  const assembly = has("assembly/assembly.jsonl"), part = has("3d");
  return assembly === part ? undefined : assembly ? "assembly" : "part";
};
const schematicOf = (kb: string, c: CellEntry) => ["views/schematic", "hardware"].some((v) => hasDesignFile(join(kb, c.dir, v)));

const said = (kb: string, c: CellEntry, index: CellEntry[], why: CellThere["why"]): CellThere => ({
  cell: cellIdOfEntry(c, index), title: c.name ?? c.title, dir: c.dir, why,
  schematic: schematicOf(kb, c),
  // A cell straight under projects/ is in no project (Qixi Q0577).
  ...(c.top === "libraries" ? { home: c.home } : c.dir === `${PROJECTS_DIR}/${c.home}` ? {} : { home: readProjectMeta(join(kb, c.top, c.home))?.title ?? c.home }),
  ...((o) => (o ? { only: o } : {}))(only(kb, c)),
  ...(c.top === "libraries" ? { library: true as const } : {}),
});

/** The README key an imported cell keeps the hash of its files under. */
export const IMPORTED_HASH = "importedHash";

/**
 * Where the new one goes: a project (its folder, or a new one's name), a library, or neither: a project of its own. `as`:
 * it is only a part, or only an assembly; an assembly may have the name of a part in its project ("Hinge"), and the other way.
 */
export interface NewHome { project?: string | undefined; library?: string | undefined; as?: "part" | "assembly" | undefined }

/** Is a cell in the place a new one of this name goes? The cells straight under projects/, and the folders of one cell of its own name, count as one place. */
const inPlace = (kb: string, e: CellEntry, name: string, to: NewHome): boolean => {
  // The folder straight under projects/ is the place: a cell in another folder of the same project is still beside it.
  const asked = to.project?.trim().split("/")[0], home = asked && asked !== "." && (existsSync(join(kb, PROJECTS_DIR, asked)) ? asked : folderSlug(asked));
  return to.library ? e.top === "libraries" && e.home === to.library : e.top !== "libraries" && (home ? e.home === home : cellNameOf(e.home) === e.folder || e.home === folderSlug(name));
};

/** The cell with this id or folder, wherever it is: an id is one cell's in the whole knowledge base. */
export function cellOfId(kb: string, id: string): CellThere | undefined {
  const index = cellsNow(kb), low = id.trim().toLowerCase(), c = index.find((e) => e.id.toLowerCase() === low) ?? index.find((e) => e.folder.toLowerCase() === low);
  if (c) return said(kb, c, index, "name");
  // A folder no cell can be read from yet: one with a README that can't be read.
  const dir = [...itemDirMap(kb)].find(([folder]) => folder.toLowerCase() === low)?.[1];
  return dir ? { cell: cellNameOf(dir), title: cellNameOf(dir), dir: dir.slice(kb.length).replace(/\\/g, "/").replace(/^\/+/, ""), why: "name", schematic: false } : undefined;
}
/** The same, when it is where a new cell of that id is to go: the id means that cell. One elsewhere only makes the new one's id another. */
export function cellOfIdThere(kb: string, id: string, to: NewHome = {}): CellThere | undefined {
  const c = cellOfId(kb, id), [top = "", home = ""] = c?.dir.split("/") ?? [];
  return c && inPlace(kb, { id: c.cell, dir: c.dir, title: c.title, top, home, folder: cellNameOf(c.dir) }, id, to) ? c : undefined;
}

/**
 * The cells a new one's name means: by id, by folder, or, in a project, by title (`cellNameKey`: "Tube preamp" finds
 * tube-preamp, and "-5V supply" isn't "+5V supply"). A library's cell counts by its id and its folder only: parts have
 * short titles. `there`: in the place the new one goes, so the name is taken. `also`: in another project or a library, where
 * the same name may well mean something else, or an assembly beside the part of its name.
 */
export function cellsOfName(kb: string, name: string, to: NewHome = {}): { there?: CellThere; also?: CellThere } {
  const index = cellsNow(kb), want = cellNameKey(name), low = name.trim().toLowerCase();
  // An id or a folder has no signs. The cell's title does: where it differs only by them, it is another name.
  const other = (e: CellEntry) => cellNameKey(e.title) !== want && cellFolderName(e.title) === cellFolderName(name);
  const is = (s: string, e: CellEntry) => s.toLowerCase() === low || (cellNameKey(s) === want && !other(e));
  const here = (e: CellEntry) => inPlace(kb, e, name, to) && !(to.as && ((o) => o && o !== to.as)(only(kb, e)));
  const rank = (e: CellEntry): number => (is(e.id, e) ? 0 : is(e.folder, e) ? 1 : e.top !== "libraries" && cellNameKey(e.title) === want ? 2 : 9);
  const hits = index.filter((e) => rank(e) < 9).sort((a, b) => Number(a.top === "libraries") - Number(b.top === "libraries") || rank(a) - rank(b));
  const there = hits.find(here), also = hits.find((e) => !here(e));
  return { ...(there ? { there: said(kb, there, index, "name") } : {}), ...(also ? { also: said(kb, also, index, "name") } : {}) };
}

/** This name, or the first with a number that is free: for names Qixi gives, which nobody chose. */
export function freeCellName(kb: string, name: string, to: NewHome = {}): string {
  let free = name;
  for (let n = 2; cellsOfName(kb, free, to).there; n++) free = `${name} ${n}`;
  return free;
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
