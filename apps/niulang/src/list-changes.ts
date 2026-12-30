/**
 * Whether a change to the knowledge base can change the list of cells (`items.list`), so the page reads the list again
 * only then (batch 41 v1: an edit inside a part read it again on every change). Conservative: anything it isn't sure
 * of (a README, knowledge, a file outside a known cell, a view folder the row doesn't list yet) says yes; only files
 * inside a view folder the cell already shows say no. A cell made or removed always says yes (Niulang D0052).
 */
import type { Methods } from "@niulang/core";

type ItemRow = Pick<Methods["items.list"]["result"][number], "dir" | "views" | "noBody">;

export function listMayChange(c: { paths: readonly string[]; items: { created: readonly string[]; removed: readonly string[] } }, rows: readonly ItemRow[]): boolean {
  if (c.items.created.length || c.items.removed.length) return true;
  return c.paths.some((p) => {
    const row = rows.filter((r) => r.dir && p.startsWith(`${r.dir}/`)).sort((a, b) => b.dir.length - a.dir.length)[0];
    if (!row || row.noBody) return true;
    const m = /^views\/([^/]+)\/(.+)$/.exec(p.slice(row.dir.length + 1));
    if (!m || !(row.views ?? []).includes(m[1]!)) return true;
    // A cell's identity, and the drawings that make a Drawing view (cellViewFolders).
    return /(^|\/)(README\.md|drawings\.json)$/.test(m[2]!);
  });
}

/** Whether none of these files, all of the open cell, says where a part is or what it looks like: the 3D view needn't be read again. */
export const movesNoPart = (paths: readonly string[]): boolean =>
  paths.every((p) => /(^|\/)(sketches|measurements|drives|strength|motion|vibration|heat)\.json$|(^|\/)knowledge\/answers\.jsonl$|\/derived\/(strength|motion|vibration|heat)-[^/]*\.json$|(^|\/)views\/breadboard\/[^/]+$/.test(p));
