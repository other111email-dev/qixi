/**
 * A cell's ink in the knowledge base's `chat/ink/` (Qixi Q0024, batch 33 m2; finishes D0460 point 5, as D0468 did for
 * whiteboards).
 *
 * A save (design format v29) writes a cell's ink as `ink/<place>.json` keys of its file map (core cell-ink.ts). For a
 * cell in a project of a knowledge base (the cells whose whiteboards are in `chat/whiteboards/`, `boardsHome`), those
 * files are kept in `chat/ink/<project>_<cell>--<place>.json`, each naming its cell (`item`: `<project>/<cell>`; a file
 * naming the folder only is read while that name is unique, core cell-ink.ts `isChatCellItem`; M review fix 1), beside the knowledge base's and
 * Niulang's ink; any other design folder keeps them in its own `ink/` (the generic path: they are managed files).
 * Files of another cell, `kb.ink` nodes (kind `ink`) and anything else in `chat/ink/` are never touched.
 */
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CELL_INK_DIR, type ChatCell, cellInkFileName, cellInkText, chatInkFileName, type FileMap, isCellInkKey, isChatCellItem, parseCellInk } from "@zhinu/core";
import { CHAT_INK_DIR } from "@zhinu/kb";


export const splitInk = (files: FileMap): [FileMap, FileMap] => {
  const ink: FileMap = {}, rest: FileMap = {};
  for (const [k, v] of Object.entries(files)) (isCellInkKey(k) ? ink : rest)[k] = v;
  return [ink, rest];
};

interface OnDisk { path: string; text: string; space: string }

/** This cell's ink files in chat/ink/, by place (a second file for the same place is left as it is). */
function chatInk(kb: string, cell: ChatCell): Map<string, OnDisk> {
  const out = new Map<string, OnDisk>();
  const dir = join(kb, CHAT_INK_DIR);
  let names: string[];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith(".json") && !n.startsWith(".")).sort();
  } catch {
    return out;
  }
  for (const n of names) {
    const path = join(dir, n);
    try {
      const st = lstatSync(path);
      if (!st.isFile() || st.size > 16 * 1024 * 1024) continue;
    } catch {
      continue;
    }
    const text = readFileSync(path, "utf8"), f = parseCellInk(text);
    if (f && isChatCellItem(f.item, cell) && !out.has(f.space)) out.set(f.space, { path, text, space: f.space });
  }
  return out;
}

/** The cell's ink as the design's file map has it (`ink/<place>.json`, as saveProject names them). */
export function readCellInkFiles(home: ChatCell & { kb: string }): FileMap {
  const out: FileMap = {};
  for (const [space, f] of chatInk(home.kb, home)) out[`${CELL_INK_DIR}/${cellInkFileName(space)}`] = f.text;
  return out;
}

/** Write the cell's ink (the `ink/…` keys of a design save) to chat/ink/; places with no ink left lose their file. */
export function writeCellInkFiles(home: ChatCell & { kb: string }, ink: FileMap): void {
  const into = join(home.kb, CHAT_INK_DIR);
  const have = chatInk(home.kb, home);
  const keep = new Set<string>();
  for (const text of Object.values(ink)) {
    const f = parseCellInk(text);
    if (!f) continue;
    keep.add(f.space);
    const next = cellInkText(f.space, f.overlays, home.key);
    const cur = have.get(f.space);
    if (cur?.text === next) continue;
    let path = cur?.path;
    for (let k = 1; !path; k++) {
      const name = chatInkFileName(home.key, f.space);
      const p = join(into, k === 1 ? name : name.replace(/\.json$/, ` (${k}).json`));
      if (!existsSync(p)) path = p;
    }
    mkdirSync(into, { recursive: true });
    writeFileSync(`${path}.tmp`, next);
    renameSync(`${path}.tmp`, path);
  }
  for (const [space, f] of have) if (!keep.has(space)) rmSync(f.path, { force: true });
}
