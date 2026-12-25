/**
 * The `.jsonl` files on disk (Qixi Q0011): read and write them through @zhinu/kb's canonical writer, append history
 * months, find and decide conflict records, the `qixi` git merge driver and `zhinu kb git-setup`.
 *
 * Writes are atomic (a temporary file, then a rename) and only when the text changed, so saving without a change
 * touches nothing.
 */
import { execFileSync } from "node:child_process";
import { randomInt } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "./confined-fs.ts";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  appendHistory, diffKnowledge, historyMonthFile, isKnowledgePath, JSONL_FORMATS, readHistory, readKnowledgeFile, QIXI_MERGE_FILES, isCanonicalJsonl, jsonlConflicts, jsonlSpecFor, KB_GITATTRIBUTES_LINES, mergeGitattributes, mergeHistory, mergeJsonl, readJsonl, resolveJsonlConflict, writeJsonl,
  type HistoryEntry, type JsonlConflict, type JsonlDoc, type JsonlSpec,
} from "@zhinu/kb";
import { appendKnowledgeHistory } from "./knowledge-dir.ts";

const readText = (p: string) => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return undefined;
  }
};
function writeAtomic(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${basename(path)}.qixi-tmp-${process.pid}`);
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}
const cryptoRandom = () => randomInt(0, 36) / 36;

/** A `.jsonl` file (undefined when there's none). `fill`: each kind's defaults put back. */
export function readJsonlFile(path: string, opts: { spec?: JsonlSpec; fill?: boolean } = {}): JsonlDoc | undefined {
  const t = readText(path);
  return t === undefined ? undefined : readJsonl(t, opts.spec ?? jsonlSpecFor(path), { fill: !!opts.fill });
}

/** Write a `.jsonl` file the canonical way; nothing is written when the text is the same. Returns whether it wrote. */
export function writeJsonlFile(path: string, doc: JsonlDoc, spec: JsonlSpec = jsonlSpecFor(path)): boolean {
  const text = writeJsonl(doc, spec);
  if (readText(path) === text) return false;
  writeAtomic(path, text);
  return true;
}

/** Append one entry to `<historyDir>/YYYY-MM.jsonl` (the month of `at`); returns the entry's id and the file. */
export function appendHistoryFile(historyDir: string, entry: HistoryEntry, at: string = new Date().toISOString()): { id: string; file: string } {
  const file = join(historyDir, historyMonthFile(at));
  const { text, id } = appendHistory(readText(file), entry, at, cryptoRandom);
  writeAtomic(file, text);
  return { id, file };
}

// ---------------------------------------------------------------------------------------------------------------------
// Conflict records in a knowledge base.

/** Folders never looked into for conflicts: personal, this machine's, rebuilt. */
const SKIP_DIRS = new Set(["chat", "derived", "history", "node_modules", ".git"]);
function jsonlFilesUnder(root: string, rel = "", withHistory = false): string[] {
  const out: string[] = [];
  let names: string[];
  try {
    names = readdirSync(join(root, rel)).sort();
  } catch {
    return out;
  }
  for (const n of names) {
    if (n.startsWith(".")) continue;
    const r = rel ? `${rel}/${n}` : n;
    if (r === "_kb/local") continue;
    const st = lstatSync(join(root, r));
    if (st.isDirectory()) {
      if (!SKIP_DIRS.has(n) || (withHistory && n === "history")) out.push(...jsonlFilesUnder(root, r, withHistory));
    } else if (st.isFile() && n.endsWith(".jsonl")) out.push(r);
  }
  return out;
}

export interface KbConflict extends JsonlConflict {
  /** The file, relative to the knowledge base. */
  file: string;
}

/** Every open conflict record under `under` (a folder relative to the knowledge base; default: all of it). */
export function listConflicts(kb: string, under = ""): KbConflict[] {
  const out: KbConflict[] = [];
  for (const f of jsonlFilesUnder(kb, under.replace(/\/+$/, ""))) {
    const t = readText(join(kb, f));
    if (!t || !t.includes('"kind":"conflict"')) continue;
    for (const c of jsonlConflicts(t, jsonlSpecFor(f))) out.push({ ...c, file: f });
  }
  return out;
}

/** Folders a conflict is never decided in: personal, this machine's, rebuilt, or append-only. */
const NOT_DECIDED_IN = /(^|\/)(chat|derived|history)\/|^_kb\/local\//;

/**
 * Keep ours (the file as it is: Before) or take theirs (After) for one conflict record; the record goes. The file
 * must be a `.jsonl` in the knowledge base (and under `under`, a cell's folder, when given), outside chat/, derived/,
 * history/ and _kb/local/. The decision is a history line at the file's level (`<view or level>/history/YYYY-MM.jsonl`):
 * who, when, which side (D0016).
 */
export function resolveConflictInFile(kb: string, file: string, id: string, choice: "ours" | "theirs", opts: { by?: unknown; at?: string; under?: string } = {}): { file: string; text: string; history?: string } {
  const root = resolve(kb);
  const full = resolve(root, file);
  const rel = relative(root, full).split(sep).join("/");
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error(`${file} isn't in the knowledge base`);
  if (!rel.endsWith(".jsonl") || NOT_DECIDED_IN.test(rel)) throw new Error(`${rel} isn't a file a merge conflict is decided in`);
  if (opts.under !== undefined && opts.under !== "" && !rel.startsWith(`${opts.under.replace(/\/+$/, "")}/`)) throw new Error(`${rel} isn't in ${opts.under}`);
  if (lstatSync(full, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`${rel} is a link`);
  const t = readText(full);
  if (t === undefined) throw new Error(`no file ${rel}`);
  const spec = jsonlSpecFor(rel);
  const c = jsonlConflicts(t, spec).find((x) => x.id === id);
  if (!c) throw new Error(`no conflict ${id} in ${rel}`);
  const text = resolveJsonlConflict(t, id, choice, spec);
  writeAtomic(full, text);
  // A knowledge file (Qixi Q0042): taking a side changes a record, so its folder's history gets the line every other
  // knowledge writer leaves (fixK7: a decided conflict was the one knowledge change with no version to show or restore).
  if (isKnowledgePath(rel)) {
    try {
      const nodesOf = (s: string) => readKnowledgeFile(s, { fill: false, conflicts: false }).nodes;
      const changes = diffKnowledge(nodesOf(t), nodesOf(text), { by: typeof opts.by === "string" ? opts.by : "unknown", why: `merge conflict about ${c.about} decided: ${choice === "ours" ? "Before" : "After"}`, ...(opts.at ? { at: opts.at } : {}) });
      if (changes.length) appendKnowledgeHistory(dirname(full), changes);
    } catch (e) {
      console.error(`knowledge history of ${rel} not written: ${(e as Error).message}`);
    }
  }
  let history: string | undefined;
  if (opts.by !== undefined) {
    const at = opts.at ?? new Date().toISOString();
    // The level's history (M5): a view's file → `<view>/history/`; a level's `knowledge/knowledge.jsonl` → the level's.
    const level = basename(dirname(full)) === "knowledge" ? dirname(dirname(full)) : dirname(full);
    const h = appendHistoryFile(join(level, "history"), { by: opts.by, why: `merge conflict about ${c.about} decided: ${choice === "ours" ? "Before (kept as it was)" : "After (the other side's)"}`, changes: [{ cmd: "conflict.resolve", ids: [c.about], take: choice === "ours" ? "before" : "after", fields: c.fields.map((f) => f.path.join(".")) }] }, at);
    history = relative(root, h.file).split(sep).join("/");
  }
  return { file: rel, text, ...(history ? { history } : {}) };
}

/** Files written by Q0011's rules: the formats' own (by name) and history months. Older `.jsonl` (a unit's log, a cell's table, the counter-numbered `history/log.jsonl`) aren't. */
const isHistoryMonth = (rel: string) => {
  const parts = rel.split("/");
  return parts[parts.length - 2] === "history" && /^\d{4}-\d{2}\.jsonl$/.test(parts[parts.length - 1]!);
};
function isQ0011File(rel: string): boolean {
  const parts = rel.split("/");
  const name = parts[parts.length - 1]!;
  if (parts[parts.length - 2] === "history") return isHistoryMonth(rel);
  return name in JSONL_FORMATS || (QIXI_MERGE_FILES as readonly string[]).includes(name);
}

/** `kb check` findings: Q0011's files not written the canonical way, and open conflicts in any `.jsonl`. */
export function jsonlFindings(kb: string): { severity: "warning"; code: "non-canonical-jsonl" | "open-conflict" | "history-line"; path: string; message: string }[] {
  const out: ReturnType<typeof jsonlFindings> = [];
  for (const f of jsonlFilesUnder(kb, "", true)) {
    const t = readText(join(kb, f));
    if (t === undefined) continue;
    // A history month is append-only and merged by union: its lines needn't be in order; only unreadable lines and
    // one id on two different lines are worth saying.
    if (isHistoryMonth(f)) {
      const h = readHistory([t]);
      if (h.bad.length) out.push({ severity: "warning", code: "history-line", path: f, message: `${h.bad.length} line(s) can't be read as history entries (kept as they are)` });
      if (h.clashes.length) out.push({ severity: "warning", code: "history-line", path: f, message: `id ${h.clashes.join(", ")} is on two different lines (both kept)` });
      continue;
    }
    const spec = jsonlSpecFor(f);
    const ours = isQ0011File(f);
    if (!ours && !t.includes('"kind":"conflict"')) continue;
    let conflicts: JsonlConflict[] = [];
    try {
      readJsonl(t, spec);
      conflicts = jsonlConflicts(t, spec);
    } catch (e) {
      if (!ours) continue;
      out.push({ severity: "warning", code: "non-canonical-jsonl", path: f, message: `can't be read: ${(e as Error).message}` });
      continue;
    }
    if (ours && !isCanonicalJsonl(t, spec)) out.push({ severity: "warning", code: "non-canonical-jsonl", path: f, message: "not written the canonical way (Q0011): open and save it, or run the migration, so a save without a change gives no diff" });
    for (const c of conflicts) out.push({ severity: "warning", code: "open-conflict", path: f, message: `a merge left a conflict about ${c.about} (${c.fields.map((x) => x.path.join(".") || "the whole object").join(", ")}): choose Before or After in the app` });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// The qixi merge driver: `git merge` calls it with %O %A %B %P (base, ours, theirs, the path). It writes the result
// over %A and exits 0 (merged; conflicts are records in the file) or 1 (git's line merge left <<<<<<< markers).

export interface MergeDriverResult {
  code: 0 | 1;
  /** How it merged: object by object, union (history), or git's line merge (a side not readable as .jsonl). */
  how: "objects" | "history" | "lines";
  conflicts: number;
}

/**
 * `%P` is relative to the repository's top (git runs the driver there); a conflict record names its file relative to
 * the knowledge base (the folder above it holding `_kb/kb.json`), which may be a folder inside the repository.
 */
function kbRelative(path: string, cwd = process.cwd()): string {
  const full = resolve(cwd, path);
  for (let d = dirname(full); ; d = dirname(d)) {
    if (existsSync(join(d, "_kb", "kb.json"))) return relative(d, full).split(sep).join("/");
    if (dirname(d) === d) return path.split(sep).join("/");
  }
}

export function runMergeDriver(basePath: string, oursPath: string, theirsPath: string, path = oursPath, opts: { now?: string; by?: string; cwd?: string } = {}): MergeDriverResult {
  const base = readText(basePath) ?? "", ours = readText(oursPath) ?? "", theirs = readText(theirsPath) ?? "";
  const parts = path.split(/[\\/]/);
  if (parts[parts.length - 2] === "history") {
    writeAtomic(oursPath, mergeHistory(base, ours, theirs));
    return { code: 0, how: "history", conflicts: 0 };
  }
  const r = mergeJsonl(base, ours, theirs, jsonlSpecFor(path), { file: kbRelative(path, opts.cwd), ...(opts.now ? { now: opts.now } : {}), ...(opts.by ? { by: opts.by } : {}) });
  if (r) {
    writeAtomic(oursPath, r.text);
    return { code: 0, how: "objects", conflicts: r.conflicts.length };
  }
  // Not readable as one of ours: git's own line merge, markers and all.
  try {
    execFileSync("git", ["merge-file", "-L", "ours", "-L", "base", "-L", "theirs", oursPath, basePath, theirsPath], { stdio: "ignore" });
    return { code: 0, how: "lines", conflicts: 0 };
  } catch (e) {
    const n = (e as { status?: number }).status ?? 1;
    return { code: 1, how: "lines", conflicts: n > 0 && n < 128 ? n : 1 };
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// git-setup: .gitattributes in the knowledge base, the driver registered in this clone (.git/config: per clone,
// so it may name this machine's paths).

export interface GitSetupResult {
  /** The repository's top folder. */
  repo: string;
  gitattributes: { path: string; written: boolean };
  driver: string;
}

function gitTop(dir: string): string | undefined {
  try {
    return execFileSync("git", ["-C", dir, "rev-parse", "--show-toplevel"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || undefined;
  } catch {
    return undefined;
  }
}

/** Write the knowledge base's `.gitattributes` (missing lines only); undefined text = nothing to change. */
export function ensureGitattributes(kb: string): { path: string; written: boolean } {
  const p = join(kb, ".gitattributes");
  const cur = readText(p);
  const next = mergeGitattributes(cur);
  if (next === cur) return { path: p, written: false };
  writeAtomic(p, next);
  return { path: p, written: true };
}

/**
 * `zhinu kb git-setup <kb>`: the knowledge base must be in a git repository (`git init` it first). Writes
 * `.gitattributes` and registers `merge.qixi` in that clone's config (`script`: the driver git runs, the CLI's
 * `kb-merge-driver.ts`). Safe to run again.
 */
export function gitSetup(kb: string, opts: { node?: string; script: string }): GitSetupResult {
  const repo = gitTop(kb);
  if (!repo) throw new Error(`${kb} isn't in a git repository: run \`git init\` there first, then this again`);
  const gitattributes = ensureGitattributes(kb);
  const node = opts.node ?? process.execPath;
  const script = opts.script;
  if (!existsSync(script)) throw new Error(`the merge driver's script isn't at ${script}`);
  const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
  const driver = `${q(node)} ${q(script)} %O %A %B %P`;
  execFileSync("git", ["-C", repo, "config", "merge.qixi.name", "Qixi: .jsonl object by object (Q0011)"]);
  execFileSync("git", ["-C", repo, "config", "merge.qixi.driver", driver]);
  return { repo, gitattributes, driver };
}

/** The lines `.gitattributes` gets (for messages and tests). */
export const GITATTRIBUTES_LINES = KB_GITATTRIBUTES_LINES;
