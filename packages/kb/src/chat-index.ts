/**
 * The chat index v4 (Qixi Q0019, batch 32 g4): a chat belongs to the knowledge base, not to a cell. Portable (no Node).
 *
 * Version 3 (Zhinü D0468) filed each chat under one cell (`item`: the cell's folder name), and a window's chat list
 * grouped by it. Version 4 drops that home: an entry lists the cells the chat touched (`cells`), read from its lines
 * (each exchange says where the person was: `design` / `item` id, `place` its name, D0447), plus the v3 `item` it was
 * filed under, so old cell chats still show their cell. The index stays derived: nothing in the chat files changes.
 */

/** A cell a chat touched: its id as the session knows it (`my/divider`, a Niulang item id), its name, its folder. */
export interface ChatCellRef {
  id?: string;
  name: string;
  /** The cell's folder name in a project (what v3's `item` was), when known. */
  folder?: string;
}

/** Where an exchange was asked (the fields of a chat line that say so, D0447). */
export interface ChatLineWhere {
  design?: string;
  item?: string;
  place?: string;
}

/** The cell an exchange was asked on, if it says. `folder`: the cell's folder name, when the caller knows it. */
export function cellOfLine(x: ChatLineWhere, folder?: string): ChatCellRef | undefined {
  const id = x.design ?? x.item;
  const name = x.place ?? folder ?? (id ? id.replace(/^my\//, "") : undefined);
  if (!name) return undefined;
  return { ...(id ? { id } : {}), name, ...(folder ? { folder } : {}) };
}

const same = (a: ChatCellRef, b: ChatCellRef) =>
  (!!a.id && a.id === b.id) || (!!a.folder && a.folder === b.folder) || ((!a.id || !b.id) && a.name === b.name);

/** `cells` with `add` in it: merged into an entry that is the same cell (by id, folder, or name when one has no id). */
export function addCell(cells: readonly ChatCellRef[] | undefined, add: ChatCellRef | undefined): ChatCellRef[] {
  const out = [...(cells ?? [])];
  if (!add) return out;
  const i = out.findIndex((c) => same(c, add));
  if (i < 0) out.push(add);
  else out[i] = { ...(out[i]!.id ?? add.id ? { id: out[i]!.id ?? add.id } : {}), name: out[i]!.name, ...(out[i]!.folder ?? add.folder ? { folder: out[i]!.folder ?? add.folder } : {}) };
  return out;
}

/**
 * A cell's folder name from the id its lines carry, when that can be told without the session (batch 32 review fix):
 * Zhinü's own designs are `my/<folder>`, a Niulang item's id is its folder. Others (`demo/ecc83`, a KiCad copy) need
 * the caller's resolver (the server's: the design's folder in the knowledge base).
 */
export function folderOfCellId(id: string): string | undefined {
  if (id.startsWith("my/")) return id.slice(3) || undefined;
  return id && !id.includes("/") && !id.includes(":") ? id : undefined;
}

/** Turns a cell id into its folder name (undefined: not known). */
export type CellFolderOf = (id: string) => string | undefined;

/**
 * The cells a chat touched, from its lines, oldest first, and the v3 `item` it was filed under (if any). `folderOf`
 * names each line's folder from its id (default `folderOfCellId`), so a line on the v3 cell is that cell even when its
 * label isn't its folder ("KiCad demo: ecc83-pp" in `ecc83-pp`; batch 32 review fix).
 */
export function chatCellsOf(lines: readonly ChatLineWhere[], item?: string, folderOf: CellFolderOf = folderOfCellId): ChatCellRef[] {
  let cells: ChatCellRef[] = [];
  for (const x of lines) {
    const id = x.design ?? x.item;
    let folder: string | undefined;
    try {
      folder = id ? folderOf(id) ?? folderOfCellId(id) : undefined;
    } catch {
      folder = id ? folderOfCellId(id) : undefined;
    }
    cells = addCell(cells, cellOfLine(x, folder));
  }
  // v3's cell: the folder name. A line whose folder (or name) is the folder's is the same cell (its folder is filled in).
  if (item) cells = addCell(cells, { name: item, folder: item });
  return cells;
}

/** Whether a chat touched a cell, named by its folder, id or name. */
export const touches = (cells: readonly ChatCellRef[] | undefined, cell: string) => !!cells?.some((c) => c.folder === cell || c.id === cell || c.name === cell);

/**
 * One v3 (or older) index entry as v4: `item` becomes one of its `cells` (with those read from its lines), and goes.
 * An entry already in v4 (no `item`) is returned as it is.
 */
export function entryToV4<T extends { item?: string; cells?: ChatCellRef[] }>(entry: T, lines: () => readonly ChatLineWhere[], folderOf?: CellFolderOf): Omit<T, "item"> & { cells?: ChatCellRef[] } {
  if (!("item" in entry) && entry.cells) return entry;
  const { item, ...rest } = entry;
  const cells = addCellsInto(entry.cells, chatCellsOf(lines(), typeof item === "string" ? item : undefined, folderOf));
  return { ...rest, ...(cells.length ? { cells } : {}) };
}

function addCellsInto(a: readonly ChatCellRef[] | undefined, b: readonly ChatCellRef[]): ChatCellRef[] {
  let out = [...(a ?? [])];
  for (const c of b) out = addCell(out, c);
  return out;
}
