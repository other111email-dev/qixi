/**
 * One id for a cell (Qixi Q0084). Until batch 50 a cell had two: Zhinü's `my/<folder>` (or, for a copy of a KiCad file,
 * the file's address `demo/<name>`) and Niulang's, the id its README carries. The README's is the one: it is unique in
 * the knowledge base (Q0007), links and units already use it, and it stays when the cell moves.
 *
 *  - `cellIdAt` says a cell's id. Two cells that carry the same id (a folder copied by hand) are each called by their
 *    folder, `projects/<project>/<cell>`: a name that means two cells never opens one of them by chance.
 *  - `resolveCell` is the only place an older name is turned into the cell it means. Nothing else translates.
 */
import { basename } from "node:path";
import { cellIndex, type CellEntry, findCellByRef } from "./cell-index.ts";

/** Every cell's id by its folder, worked out once per index (`cellIndex` gives the same one while nothing changed). */
const idsOf = new WeakMap<readonly CellEntry[], Map<string, string>>();
function idsByDir(index: readonly CellEntry[]): Map<string, string> {
  let ids = idsOf.get(index);
  if (!ids) {
    const times = new Map<string, number>();
    for (const c of index) times.set(c.id, (times.get(c.id) ?? 0) + 1);
    ids = new Map(index.map((c) => [c.dir, times.get(c.id)! > 1 ? c.dir : c.id]));
    idsOf.set(index, ids);
  }
  return ids;
}

/** A cell's id: its README's when no other cell carries it, else its folder in the knowledge base. */
export const cellIdOfEntry = (c: CellEntry, index: readonly CellEntry[]): string => idsByDir(index).get(c.dir) ?? c.id;

/** The id of the cell in `dir` (relative to the knowledge base); undefined: no cell folder there. */
export const cellIdAt = (kb: string, dir: string, index: readonly CellEntry[] = cellIndex(kb)): string | undefined => idsByDir(index).get(dir);

/** Everything that means this cell and no other: for finding it in what was written with an older name (a chat's lines, a part's Design field). */
export const cellNames = (kb: string, c: CellEntry, index: CellEntry[]): string[] => [...new Set([cellIdOfEntry(c, index), c.id, `my/${c.folder}`, ...(c.source ? [c.source] : [])])].filter((n) => resolveCell(kb, n, index)?.dir === c.dir);

const only = (list: CellEntry[]): CellEntry | undefined => (list.length === 1 ? list[0] : undefined);

/** Names from before Q0084, each kind by its own rule: they were folders and addresses, so never tried as ids first. */
const OLD_NAME = /^(my\/|lib:|demo\/|fixture\/)/;
export const isOldCellName = (ref: string): boolean => OLD_NAME.test(ref);

/**
 * The cell a name means: today's id, a folder, or a name from before:
 *  - `my/<folder>`: Zhinü's for a cell made in it. The folder it has, then one it had before a move,
 *    then the id it was made with (a cell's id was its folder's name, and stays when the cell goes to a library under another).
 *  - `demo/<name>`, `fixture/<name>`: a KiCad file's address, for the copy kept of it.
 *  - `lib:<library>/<name>`: a library cell kept in Zhinü's Workspace.
 * A folder name or an address that two cells share means the one the old name opened: the first project's.
 * Undefined when there is no such cell, or when an id or a title means several.
 */
export function resolveCell(kb: string, ref: string, index = cellIndex(kb)): CellEntry | undefined {
  const first = (list: CellEntry[]) => list.find((c) => c.top === "projects") ?? list[0];
  if (ref.startsWith("my/")) {
    const folder = ref.slice(3).replace(/\/+$/, "");
    if (!folder) return undefined;
    return first(index.filter((c) => c.folder === folder)) ?? only(index.filter((c) => (c.formerPaths ?? []).some((f) => basename(f) === folder))) ?? only(index.filter((c) => c.id === folder));
  }
  if (ref.startsWith("lib:")) {
    const [library, ...rest] = ref.slice(4).split("/");
    const name = rest.join("/");
    const inLib = index.filter((c) => c.top === "libraries" && c.home === library);
    return only(inLib.filter((c) => c.folder === name)) ?? only(inLib.filter((c) => c.name === name)) ?? only(inLib.filter((c) => c.title === name));
  }
  if (OLD_NAME.test(ref)) return first(index.filter((c) => c.source === ref));
  return findCellByRef(kb, ref, index);
}

/** Today's id of the cell `ref` means, or `ref` itself when it means none (a KiCad file not kept yet, a cell deleted since). */
export function cellIdNow(kb: string, ref: string, index = cellIndex(kb)): string {
  const c = resolveCell(kb, ref, index);
  return c ? cellIdOfEntry(c, index) : ref;
}

/** The parameters of a call that name a cell. `id` only in `cell.*` calls: elsewhere it is something else's. */
const CELL_KEYS = ["cell", "design", "item", "assembly", "cells", "items", "assemblies"];
/**
 * A call's parameters with every old cell name in them as today's id (the session's calls, Niulang's commands, agents'
 * tools: everything that arrives goes through here). Only names that look like the old ones are touched, for elsewhere
 * a cell may be named by its folder; `cell.*` calls and Niulang's take any name. The same object when nothing changed.
 */
export function cellNamesNow<T>(kb: string, method: string, params: T): T {
  if (!params || typeof params !== "object" || Array.isArray(params)) return params;
  const p = params as Record<string, unknown>;
  let out: Record<string, unknown> | undefined;
  const set = (k: string, v: unknown) => void ((out ??= { ...p })[k] = v);
  const any = method.startsWith("niulang.");
  const old = (v: unknown): v is string => typeof v === "string" && v !== "" && (any || OLD_NAME.test(v));
  const index = CELL_KEYS.some((k) => old(p[k]) || Array.isArray(p[k])) ? cellIndex(kb) : [];
  for (const k of CELL_KEYS) {
    const v = p[k];
    if (old(v)) {
      const now = cellIdNow(kb, v, index);
      if (now !== v) set(k, now);
    }
    else if (Array.isArray(v) && v.some(old)) set(k, v.map((x) => (old(x) ? cellIdNow(kb, x, index) : x)));
  }
  if (method.startsWith("cell.") && typeof p["id"] === "string" && p["id"]) {
    const now = cellIdNow(kb, p["id"]);
    if (now !== p["id"]) set("id", now);
  }
  return (out ?? p) as T;
}
