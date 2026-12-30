/**
 * What a cell's folder has of the files a save writes over (Qixi Q0102): the schematic, its KiCad copies and history, the
 * simulation texts, proposals. Its knowledge, whiteboards, ink and layout aren't in it: a save merges those or leaves them alone.
 */
import { createHash } from "node:crypto";
import { type BigIntStats, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { designKeyOfCellPath } from "@zhinu/kb";
import { isManaged } from "./workspace.ts";

const MERGED = /^(knowledge|whiteboards|sketches|ink|sim)\/|^layout\.json$/;
const OLD = ["hardware/schematic.jsonl", "hardware/project.json"];
/** Files by their path in the cell, in one order. */
function files(cell: string): [rel: string, at: BigIntStats][] {
  const out: [string, BigIntStats][] = [];
  const walk = (rel: string) => {
    let names: string[];
    try {
      names = readdirSync(join(cell, rel)).sort();
    } catch {
      return;
    }
    for (const name of names) {
      if (name.startsWith(".") || name.endsWith(".tmp")) continue;
      const r = `${rel}/${name}`, st = statSync(join(cell, r), { bigint: true, throwIfNoEntry: false });
      if (!st) continue;
      if (st.isDirectory()) {
        if (designKeyOfCellPath(`${r}/x.json`) !== undefined || designKeyOfCellPath(`${r}/x.kicad`) !== undefined) walk(r);
        continue;
      }
      const key = designKeyOfCellPath(r);
      if (key !== undefined && isManaged(key) && !MERGED.test(key)) out.push([r, st]);
    }
  };
  walk("views/schematic");
  walk("views/spice");
  walk("views/simulation");
  for (const f of out.length ? [] : OLD) {
    const st = statSync(join(cell, f), { bigint: true, throwIfNoEntry: false });
    if (st) return [[f, st]];
  }
  return out;
}

const RECENT_MS = 2000;
const known = new Map<string, { is: string; hash: string }>();

/** One name for what those files say; "" when there are none. A file another program is taking away meanwhile isn't there. */
export function drawingOnDisk(cell: string): string {
  const h = createHash("sha1"), now = Date.now();
  let any = false;
  for (const [rel, st] of files(cell)) {
    const path = join(cell, rel), is = `${st.ino} ${st.size} ${st.mtimeNs} ${st.ctimeNs}`, had = known.get(path);
    let hash = had?.is === is ? had.hash : undefined;
    if (hash === undefined) {
      try {
        hash = createHash("sha1").update(readFileSync(path)).digest("hex");
      } catch {
        continue;
      }
      // Changed a moment ago: another change could leave the same time and size, so it isn't gone by yet (as git does).
      if (now - Number(st.ctimeMs) > RECENT_MS && now - Number(st.mtimeMs) > RECENT_MS) known.set(path, { is, hash });
      else known.delete(path);
    }
    any = true;
    h.update(`${rel}\0${hash}\0`);
  }
  return any ? h.digest("hex") : "";
}

/**
 * Is it whole? Another program may be in the middle of writing: every line of the schematic is JSON and the last one ends,
 * and each KiCad copy is closed.
 */
export function drawingWhole(files: Record<string, string>): boolean {
  const text = files["schematic.jsonl"];
  if (text !== undefined) {
    if (!text.endsWith("\n")) return false;
    try {
      for (const l of text.split("\n")) if (l) JSON.parse(l);
    } catch {
      return false;
    }
  }
  return Object.entries(files).every(([k, t]) => !k.startsWith("kicad/") || t.trimEnd().endsWith(")"));
}

/** A `git` is busy in the repository a folder is in (it holds `index.lock` while it writes files). */
export function gitAtWork(dir: string): boolean {
  for (let d = dir; ; d = dirname(d)) {
    if (existsSync(join(d, ".git"))) return existsSync(join(d, ".git", "index.lock"));
    if (dirname(d) === d) return false;
  }
}
