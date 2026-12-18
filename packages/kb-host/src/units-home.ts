/**
 * Where a unit lives (Qixi Q0005, Q0008; kbSchemaVersion 6): with its cell, `<cell>/production/units/<serial>/`,
 * found by its serial (serials are unique across the knowledge base). `production/units/<serial>/…` stays the unit's
 * name everywhere a path is built without knowing the cell (bring-up runs, diagnoses, captures, console logs): the
 * host maps it to the unit's folder (`resolveUnitPath`) when it reads or writes. A unit not found in any cell is at
 * the old place, `production/units/<serial>/` (before v6, or one the migration couldn't place).
 */
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { LIBRARIES_DIR, PROJECTS_DIR, UNITS_DIR } from "@zhinu/kb";

const isDir = (p: string) => {
  try {
    return lstatSync(p).isDirectory();
  } catch {
    return false;
  }
};
const dirs = (p: string) => {
  try {
    return readdirSync(p).filter((n) => !n.startsWith(".") && isDir(join(p, n))).sort();
  } catch {
    return [];
  }
};

/** Every cell's units folder that exists (relative): `projects/<p>/<cell>/production/units`, `libraries/…` too. */
export function unitFolders(root: string): string[] {
  const out: string[] = [];
  for (const top of [PROJECTS_DIR, LIBRARIES_DIR])
    for (const g of dirs(join(root, top)))
      for (const c of dirs(join(root, top, g))) {
        const u = `${top}/${g}/${c}/production/units`;
        if (isDir(join(root, u))) out.push(u);
      }
  if (isDir(join(root, UNITS_DIR))) out.push(UNITS_DIR);
  return out;
}

/** Every unit: serial → its folder (relative). A serial in two places: the first (cells before the old folder) wins. */
export function unitHomes(root: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of unitFolders(root)) for (const s of dirs(join(root, f))) if (!out.has(s)) out.set(s, `${f}/${s}`);
  return out;
}

/** A unit's folder (relative), or undefined when there's none yet. */
export function unitHome(root: string, serial: string): string | undefined {
  for (const f of unitFolders(root)) if (isDir(join(root, f, serial))) return `${f}/${serial}`;
  return undefined;
}

/** The folder a new unit of a cell goes in (relative): `<cell>/production/units/<serial>`; no cell: the old place. */
export const newUnitHome = (cellDir: string | undefined, serial: string) => (cellDir ? `${cellDir.replace(/\/+$/, "")}/production/units/${serial}` : `${UNITS_DIR}/${serial}`);

/** `production/units/<serial>/rest` → the unit's real folder + rest; any other path, or a unit not found, unchanged. */
export function resolveUnitPath(root: string, rel: string): string {
  const m = /^production\/units\/([^/]+)(\/.*)?$/.exec(rel.replace(/\\/g, "/"));
  if (!m) return rel;
  const home = unitHome(root, m[1]!);
  return home ? `${home}${m[2] ?? ""}` : rel;
}
