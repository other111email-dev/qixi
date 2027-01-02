/** Walking folders for a project file (Qixi Q0063): plain files only, links never followed. */
import type { Dirent } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { cellDirOfPath, DERIVED_DIR, FRONT_MATTER, hasCellExt } from "@zhinu/kb";
import { isCameInMark } from "../came-in.ts";

const MB = 1024 * 1024;

/** Text an agent working in the folder would take as instructions: it stays with its own knowledge base, both ways. */
const AGENT_TEXT = new Set(["agents.md", "claude.md", "claude.local.md", "agents.override.md", "gemini.md", "copilot-instructions.md", "skill.md"]);
export const isAgentText = (name: string) => AGENT_TEXT.has(name.toLowerCase());

/** The files read as data by what they are called, as the knowledge engine has it (kb extract.ts). */
export const isPage = (path: string) => /\.(md|markdown)$/i.test(path);
export const isLines = (path: string) => /\.(jsonl|ndjson)$/i.test(path);

/**
 * The past in a cell (a path in it): what happened and what ran, kept as it was written, and read by nobody as today's
 * word. These places and no other: a folder elsewhere that is called `runs` is a folder like any.
 */
export const isPast = (path: string) => /^((views\/[^/]+\/)?history\/[^/]+\.jsonl|releases\/.+|views\/simulation\/(runs|scratch)\/.+)$/.test(path);
/**
 * The same for a path in the knowledge base. A project, a cell or a folder of one's own may be called `scratch` or `history`
 * (Qixi Q0577): only what is inside a cell, or a project's own history and releases, is the past.
 * A cell's folder (`.cell`) that somebody keeps in a project's history is a cell still, though no list of cells looks there.
 * `cells`: the folders of the cells there, for one from before kbSchemaVersion 22 that is called so, or is deeper down.
 */
export const isPastInKb = (path: string, cells?: ReadonlySet<string>): boolean => {
  if (!/^(projects|libraries)\//.test(path)) return /(^|\/)(history|releases|runs|scratch)\//.test(path);
  const at = path.split("/"), known = at.map((_, i) => at.slice(0, i).join("/")).find((d) => cells?.has(d)), cell = known ?? cellDirOfPath(path);
  const inCell = cell === undefined ? "" : path.slice(cell.length + 1);
  return isPast(inCell) || /^knowledge\/history\/[^/]+\.jsonl$/.test(inCell) || (!known && !hasCellExt(cell ?? "") && /^projects\/[^/]+\/(history|releases)\//.test(path));
};

/**
 * Text that takes the server far more memory and time to read than its size says: a hundred megabytes of empty lists pack
 * into a hundred kilobytes (Qixi Q0063). Counted without reading it as JSON. The limits are choices, on the safe side of
 * what stopped a server: one value of a JSON file (or one line of a .jsonl), and one whole file, which is read in one go.
 * The largest file in this repository's test designs has a thirtieth of them. The first part of a page (YAML) takes far
 * longer for its size: 32 KB took 2.6 s; the longest one in this repository has 3.7 KB.
 */
const VALUE = { bytes: 32 * MB, parts: 1_000_000, deep: 200 }, FILE_PARTS = 4_000_000, ALL_PARTS = 16_000_000;
const HEAD = { bytes: 16 * 1024, lines: 400, parts: 1000 }, ALL_HEADS = 4 * MB;
/** What the files of one project file came to so far. */
export interface TextSpent { parts: number; heads: number }
export function tooMuchText(path: string, data: Buffer, spent: TextSpent): string | undefined {
  if (isPage(path)) {
    // Only its first part is read as data, found by the readers' own rule; all of it is shown.
    if (data.length > VALUE.bytes) return "it is too long";
    const head = FRONT_MATTER.exec(data.toString("latin1"))?.[1];
    if (head === undefined) return undefined; // it has none: read as text
    if (head.length > HEAD.bytes || head.split("\n").length > HEAD.lines || (head.match(/[[{,]/g)?.length ?? 0) > HEAD.parts) return "its first part is too long";
    return (spent.heads += head.length) > ALL_HEADS ? "all pages together have too much in their first parts" : undefined;
  }
  const lines = isLines(path);
  if (!lines && !/\.json$/i.test(path)) return undefined;
  let parts = 0, inAll = 0, depth = 0, start = 0, quoted = false;
  for (let i = 0; i < data.length; i++) {
    const c = data[i]!;
    if (c === 10 && lines) {
      parts = depth = 0;
      quoted = false;
      start = i + 1;
      continue;
    }
    if (i - start >= VALUE.bytes) return "one value in it is too long";
    if (quoted) {
      if (c === 92) i += lines && data[i + 1] === 10 ? 0 : 1; // a line ends whatever stands before
      else if (c === 34) quoted = false;
    } else if (c === 34) quoted = true;
    else if (c === 91 || c === 123 || c === 44) {
      if (c !== 44 && ++depth > VALUE.deep) return "it is nested too deep";
      if (++parts > VALUE.parts || ++inAll > FILE_PARTS) return "it has too many parts";
      if (++spent.parts > ALL_PARTS) return "all files together have too many parts";
    } else if (c === 93 || c === 125) depth--;
  }
  return undefined;
}

export interface Walked {
  /** Relative to the root, `/` between folders, sorted. */
  files: { path: string; size: number }[];
  derived: number;
  hidden: string[];
  links: string[];
  agentText: string[];
  /** Folders that couldn't be listed. */
  unread: string[];
}

/** `cells`: as in `isPastInKb`, for a cell called `derived`. */
export async function walk(root: string, rel = "", cells?: ReadonlySet<string>): Promise<Walked> {
  const out: Walked = { files: [], derived: 0, hidden: [], links: [], agentText: [], unread: [] };
  const todo = [rel];
  for (let d = todo.pop(); d !== undefined; d = todo.pop()) {
    let list: Dirent[];
    try {
      list = await readdir(join(root, d), { withFileTypes: true });
    } catch {
      out.unread.push(d);
      continue;
    }
    for (const e of list) {
      const p = d ? `${d}/${e.name}` : e.name;
      if (e.name.startsWith(".")) out.hidden.push(p);
      else if (e.isDirectory()) {
        // A project or a cell may have that name; anywhere else it is what can be made again.
        if (e.name === DERIVED_DIR && p !== `projects/${DERIVED_DIR}` && !cells?.has(p)) out.derived++;
        else todo.push(p);
      } else if (!e.isFile()) out.links.push(p);
      else if (isCameInMark(p)) continue; // this Qixi's own (came-in.ts): neither sent, compared nor taken in
      else if (isAgentText(e.name)) out.agentText.push(p);
      else out.files.push({ path: p, size: (await lstat(join(root, p))).size });
    }
  }
  out.files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return out;
}
