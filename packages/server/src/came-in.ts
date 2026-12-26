/**
 * Cells that came from another Qixi (Q0063). Nothing in one is trusted because it came along: whatever its files say about
 * who wrote a simulation or approved it, its simulations are held to what an agent's are (D0124) until a person here writes
 * or approves that very text. This is the one place that decides it, and it is asked where a cell is read (readProjectDir),
 * after its files have their names in the design: so it holds for every folder and name a cell's simulations are read from.
 *
 * What it goes by is `history/came-in.json` in the cell, written when the cell is taken in, over whatever a file had there.
 * It stays with the cell when that is renamed, moved or restored, and never leaves in a project file.
 */
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type FileMap, simTextHash } from "@zhinu/core";
import { HISTORY_DIR } from "@zhinu/kb";

const FILE = `${HISTORY_DIR}/came-in.json`;
/** Whether a file is such a mark (a path in a cell or above it). */
export const isCameInMark = (path: string) => /(^|\/)history\/came-in\.json$/i.test(path);

/** Why a text may run here: a person here wrote it, or approved it. */
interface Yes { hash: string; approved?: { by: string; at: string } }
interface Mark {
  kind: "came-in";
  schemaVersion: 1;
  yes: Yes[];
}

/** A cell's texts are saved with a line end; the same text without one is the same text. */
const hashOf = (text: string) => {
  const t = text.replace(/\r/g, "");
  let end = t.length;
  while (end && t[end - 1] === "\n") end--;
  return simTextHash(`${t.slice(0, end)}\n`);
};
const nameIn = (key: string) => /^sims\/([^/]+)\.cir$/.exec(key)?.[1];

/** The mark of a cell that came in; undefined: it is from here. One that can't be read counts, with nothing approved. */
function markOf(cell: string): Mark | undefined {
  const file = join(cell, FILE);
  if (!lstatSync(file, { throwIfNoEntry: false })) return undefined;
  try {
    const m = JSON.parse(readFileSync(file, "utf8")) as Mark;
    if (m.schemaVersion === 1 && Array.isArray(m.yes)) return { kind: "came-in", schemaVersion: 1, yes: m.yes.filter((y) => typeof y?.hash === "string") };
  } catch {
    /* held */
  }
  return { kind: "came-in", schemaVersion: 1, yes: [] };
}
export const cameIn = (cell: string): boolean => !!markOf(cell);

function write(cell: string, yes: Yes[]): void {
  const file = join(cell, FILE);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify({ kind: "came-in", schemaVersion: 1, yes } satisfies Mark, null, 1)}\n`);
  renameSync(`${file}.tmp`, file);
}

type Meta = Record<string, { uuid?: string; author?: string; approved?: { hash?: string; by?: string; at?: string } }>;
function metaOf(files: FileMap): Meta {
  try {
    const v = JSON.parse(files["sims/sims.json"] ?? "{}") as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Meta) : {};
  } catch {
    return {};
  }
}
const entry = (m: Meta, name: string) => (Object.hasOwn(m, name) && m[name] && typeof m[name] === "object" ? m[name] : undefined);

/** A cell as it was read: if it came in, a simulation in it is what the mark says of its text, else an agent's, unapproved. */
export function holdCameIn(cell: string, files: FileMap): void {
  const mark = markOf(cell);
  if (!mark) return;
  const yes = new Map(mark.yes.map((y) => [y.hash, y])), was = metaOf(files);
  const held = Object.keys(files).flatMap((k) => {
    const name = nameIn(k);
    if (name === undefined) return [];
    const text = files[k]!, y = yes.get(hashOf(text)), id = entry(was, name)?.uuid;
    return [[name, { uuid: typeof id === "string" && id ? id : `sim-${name}`, author: y && !y.approved ? "human" : "agent", ...(y?.approved ? { approved: { hash: simTextHash(text), ...y.approved } } : {}) }] as const];
  });
  // `*`: one that is only made while the design is read (an older format's) is held too (storage.ts simsFiles).
  files["sims/sims.json"] = JSON.stringify(Object.fromEntries([...held, ["*", { author: "agent" }]]));
}

/** The simulation texts of a cell that a person here wrote or approved, from the cell as it is read or saved here. */
function said(files: FileMap): Yes[] {
  const m = metaOf(files);
  return Object.entries(files).flatMap(([k, text]): Yes[] => {
    const name = nameIn(k);
    if (name === undefined) return [];
    const e = entry(m, name) ?? { author: "human" }, a = e.approved; // no line: a person's (storage.ts simsFiles)
    if ((e.author ?? "human") === "human") return [{ hash: hashOf(text) }];
    return a && [text, text.replace(/\n$/, "")].some((t) => simTextHash(t) === a.hash) ? [{ hash: hashOf(text), approved: { by: String(a.by), at: String(a.at) } }] : [];
  });
}

/** A cell that came in is saved: what a person here wrote or approved meanwhile is theirs from now on. */
export function keepYeses(cell: string, files: FileMap): void {
  const mark = markOf(cell);
  if (!mark) return;
  const have = new Set(mark.yes.map((y) => y.hash)), more = said(files).filter((y) => !have.has(y.hash));
  if (more.length) write(cell, [...mark.yes, ...more]);
}

/** Mark a cell that is being taken in. `before`: the cell here it replaces, as read; what was said yes to there still is. */
export function markCameIn(cell: string, before?: FileMap): void {
  rmSync(join(cell, FILE), { recursive: true, force: true });
  write(cell, before ? said(before) : []);
}
