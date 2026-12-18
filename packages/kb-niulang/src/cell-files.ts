/**
 * Where a cell's Niulang files are on disk (Qixi Q0008; kbSchemaVersion 7, e18 / Niulang 0226): the paths come from
 * @niulang/core's `cellFilePath` (no code here spells a folder); this adds the fallbacks to the places a knowledge
 * base not migrated yet still has them: kbSchemaVersion 6's map files in the views (`views/3d/features.json`, …), and
 * before that the old `mechanical/` folder.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { cellFilePath, cellFilePathV6 } from "@niulang/core";
import { THREE_D_FILE, view3dFileFor } from "@zhinu/core";

/**
 * A Niulang file of a cell on disk: its view's file (`cellFilePath`, kbSchemaVersion 7: `views/3d/3d.jsonl`,
 * `views/assembly/assembly.jsonl`), or the kbSchemaVersion 6 map file, or the old `mechanical/<file>`, whichever is
 * there first (one-version fallback: a folder not migrated yet keeps being written in place, so its parts never
 * split). Nothing there: the kbSchemaVersion 7 place.
 */
export function cellFileAt(root: string, dir: string, file: string): string {
  const now = cellFilePath(dir, file);
  if (existsSync(join(root, now))) return now;
  const v6 = cellFilePathV6(dir, file);
  if (v6 !== now && existsSync(join(root, v6))) return v6;
  const d = dir.replace(/\/+$/, "");
  const old = `${d ? `${d}/` : ""}mechanical/${file}`;
  return existsSync(join(root, old)) ? old : now;
}

/**
 * A Niulang file by its old name in a 3D or assembly view folder already known (a tree's `views/3d`, or an old
 * `mechanical/`): the view's `.jsonl` (kbSchemaVersion 7), or the old map file when only that one is there.
 */
export function viewFileIn(root: string, viewDir: string, file: string): string {
  const d = viewDir.replace(/\\/g, "/").replace(/\/+$/, "");
  const view = view3dFileFor(file);
  if (!view || !/(^|\/)views\/(3d|assembly)$/.test(d)) return `${d ? `${d}/` : ""}${file}`;
  const now = `${d.replace(/(3d|assembly)$/, view === THREE_D_FILE ? "3d" : "assembly")}/${view}`;
  const old = `${d}/${file}`;
  return !existsSync(join(root, now)) && existsSync(join(root, old)) ? old : now;
}
