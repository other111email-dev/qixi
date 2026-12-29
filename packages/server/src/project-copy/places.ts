/**
 * Where a knowledge base is on its computer (`/home/<name>/…`) stands in what a simulation run left: its deck, log and
 * results. That isn't for whoever gets the project, so a project file has `(knowledge base)` there instead (Qixi Q0063).
 */
import { homedir } from "node:os";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { BUYING_FILE, emptyPlan, parsePlan, planText } from "@zhinu/core";
import { CELL_PRODUCTION_DIR } from "@zhinu/kb";

const RUN = /(^|\/)(runs|scratch)\//;
const TEXT = /\.(cir|txt|log|jsonl?|csv|net|sp|inc|lib)$/i;
const HERE = "(knowledge base)", HOME = "(home folder)";

/** The spellings a path has in files: as it is, in JSON (Windows), and with `/`. */
const spelled = (p: string) => [...new Set([p, JSON.stringify(p).slice(1, -1), p.split(sep).join("/")])];

const BUYING = new RegExp(`(^|/)${CELL_PRODUCTION_DIR}/${BUYING_FILE.replace(".", "\\.")}$`);
/**
 * A cell's buying file (Q0115) as it goes along: how many are built, and whether boards are bought bare or assembled,
 * are about the product. What somebody has and ordered, and whose part they chose, are about them. `undefined`: it can't be read, so it stays.
 */
export function withoutOwn(path: string, data: Buffer): Buffer | undefined {
  if (!BUYING.test(path)) return data;
  try {
    const p = parsePlan(data.toString("utf8"));
    return Buffer.from(planText({ ...emptyPlan(), build: p.build, boards: p.boards }));
  } catch {
    return undefined;
  }
}

/** Another's version of a cell takes the place of the one here: what one has and ordered here stays one's own. `cell`: the one coming in, `here`: the one it replaces. */
export function keepOwn(cell: string, here: string): void {
  const rel = join(CELL_PRODUCTION_DIR, BUYING_FILE), to = join(cell, rel);
  if (!existsSync(join(here, rel))) return;
  const mine = readFileSync(join(here, rel), "utf8");
  let text = mine;
  try {
    const p = parsePlan(mine), theirs = existsSync(to) ? parsePlan(readFileSync(to, "utf8")) : p;
    text = planText({ ...p, build: theirs.build, boards: theirs.boards });
  } catch {
    /* one of them can't be read: the file here stays as it is */
  }
  mkdirSync(join(cell, CELL_PRODUCTION_DIR), { recursive: true });
  writeFileSync(to, text);
}

export function withoutPlaces(path: string, data: Buffer, kb: string): Buffer {
  if (!RUN.test(path) || !TEXT.test(path)) return data;
  const text = data.toString("latin1"); // byte for byte, whatever the file's encoding
  let next = text;
  for (const [places, word] of [[spelled(kb), HERE], [spelled(homedir()), HOME]] as const)
    for (const p of places) if (p.length > 3) next = next.split(Buffer.from(p).toString("latin1")).join(word);
  return next === text ? data : Buffer.from(next, "latin1");
}
