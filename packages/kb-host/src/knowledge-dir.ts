/**
 * A knowledge folder on disk (Qixi Q0042, batch 38 b7): its records in one file per kind (@zhinu/kb knowledge-files.ts),
 * its history in `history/YYYY-MM.jsonl`. Every knowledge writer goes through `writeKnowledgeDir` (or
 * `updateKnowledgeDir`): it splits the records by kind, writes only the files that changed (atomically: a temporary
 * file, then a rename), removes a file left with no records, and appends one history line per changed record.
 *
 * Reading: `readKnowledgeDir` (the records, one list) and `knowledgeDirTexts` (each file's text). A folder still at
 * kbSchemaVersion 19 (one `knowledge.jsonl`) reads the same; the first write through here splits it and moves the old
 * file into the knowledge base's backups (`_kb/local/backups/kb-v20/`), so nothing is lost or read twice.
 *
 * Links are never followed: a knowledge folder or file that is a symbolic link is refused for writing.
 */
import { randomInt } from "node:crypto";
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "./confined-fs.ts";
import { basename, dirname, join, relative, sep } from "node:path";
import {
  appendHistoryMany, combinedKnowledgeText, diffKnowledge, isKnowledgePath, historyMonthFile, historyTime, KB_BACKUPS_DIR, KB_CONFIG_PATH, KNOWLEDGE_FILES, KNOWLEDGE_HISTORY_DIR, knowledgeFileOf as knowledgeFileOfKind, knowledgeHistoryEntry, LEGACY_KNOWLEDGE_FILE, readHistory, readKnowledgeFile, readKnowledgeHistory, readKnowledgeTexts,
  recordVersions, splitKnowledge, type KnowledgeChange, type KnowledgeChangeKind, type KnowledgeFile, type KnowledgeNode,
} from "@zhinu/kb";

const readText = (p: string) => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return undefined;
  }
};
const isLink = (p: string) => {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
};
function writeAtomic(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${basename(path)}.qixi-tmp-${process.pid}`);
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

/** Each knowledge file of a folder by name (`knowledge.jsonl` too while it's there); a link is not read. */
export function knowledgeDirTexts(dir: string): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  if (isLink(dir)) return out;
  for (const f of [LEGACY_KNOWLEDGE_FILE, ...KNOWLEDGE_FILES]) {
    const p = join(dir, f);
    if (isLink(p)) continue;
    const t = readText(p);
    if (t !== undefined) out[f] = t;
  }
  return out;
}

/** The folder's records as one list (empty when there are none). */
export function readKnowledgeDir(dir: string, opts: { fill?: boolean; conflicts?: boolean } = {}): KnowledgeFile {
  return readKnowledgeTexts(knowledgeDirTexts(dir), { fill: opts.fill ?? false, conflicts: opts.conflicts ?? true });
}

/** Whether a folder has any knowledge file. */
export const hasKnowledge = (dir: string) => Object.keys(knowledgeDirTexts(dir)).length > 0;

/** The knowledge base a path is in (the folder above holding `_kb/kb.json`), or undefined. */
function kbOf(path: string): string | undefined {
  for (let d = dirname(path); ; d = dirname(d)) {
    if (existsSync(join(d, KB_CONFIG_PATH))) return d;
    if (dirname(d) === d) return undefined;
  }
}

export interface KnowledgeWriteOpts {
  /** Who wrote (a person's handle or a model id): for deletes and records without provenance. */
  by?: string;
  why?: string;
  at?: string;
  /** Override the history word (a restore). */
  change?: KnowledgeChangeKind;
  /** A restore: the history line whose version it brings back. */
  from?: string;
  /** The records as the writer last read them (a session's merge base); default: the folder as it is now. */
  before?: readonly KnowledgeNode[];
  /** Don't log (a migration writing what was already there). */
  noHistory?: boolean;
  /**
   * The folder as the writer just read it (readKnowledgeDir's result, with its `fileOf`), the header unchanged: a file
   * whose records are all the very same objects isn't serialised again (fixK7, the b7 measurement: a role edit
   * stringified every record of every file). `updateKnowledgeDir` passes it.
   */
  disk?: { nodes: readonly KnowledgeNode[]; fileOf: ReadonlyMap<string, string> };
}

/**
 * The files whose records are exactly the objects `disk` read from them (by reference), so their text is unchanged
 * (fixK7). None when conflict records are about (a conflict lives in another record's file) or the old file is there.
 */
function untouchedFiles(nodes: readonly KnowledgeNode[], disk: NonNullable<KnowledgeWriteOpts["disk"]>, texts: Readonly<Record<string, string | undefined>>): Set<string> {
  const out = new Set<string>();
  if (texts[LEGACY_KNOWLEDGE_FILE] !== undefined || nodes.some((n) => n.kind === "conflict") || disk.nodes.some((n) => n.kind === "conflict")) return out;
  const diskBy = new Map<string, Set<KnowledgeNode>>();
  for (const n of disk.nodes) {
    const f = disk.fileOf.get(n.id);
    if (f === undefined) return out;
    (diskBy.get(f) ?? diskBy.set(f, new Set()).get(f)!).add(n);
  }
  const newBy = new Map<string, KnowledgeNode[]>();
  for (const n of nodes) {
    const f = knowledgeFileOfKind(n.kind);
    (newBy.get(f) ?? newBy.set(f, []).get(f)!).push(n);
  }
  for (const f of KNOWLEDGE_FILES) {
    const a = diskBy.get(f), b = newBy.get(f);
    if (!a || !b || a.size !== b.length || texts[f] === undefined) continue;
    if (b.every((n) => a.has(n))) out.add(f);
  }
  return out;
}

/**
 * Write a folder's whole record list (header fields kept): each kind's file when its text changed, a file left empty
 * removed, a leftover `knowledge.jsonl` moved to the backups once its records are in the new files, one history line
 * per changed record. Returns the changes logged and the files written.
 */
export function writeKnowledgeDir(dir: string, nodes: readonly KnowledgeNode[], header: Record<string, unknown> = {}, opts: KnowledgeWriteOpts = {}): { changes: KnowledgeChange[]; written: string[]; removed: string[] } {
  if (isLink(dir)) throw new Error(`${dir} is a symbolic link; knowledge isn't written through a link`);
  const texts = knowledgeDirTexts(dir);
  const was = opts.before ?? readKnowledgeTexts(texts, { fill: false, conflicts: true }).nodes;
  // Talk is append-only (batch 38 b7 / fixK7): a write never drops a topic or reply that is on disk. A writer whose list
  // left one out (a stale merge base, a writer that only knows its own kinds) gets it back as it is on disk.
  const talkOnDisk = texts[TALK_FILE] !== undefined ? readKnowledgeFile(texts[TALK_FILE]!, { fill: false, conflicts: false }).nodes : [];
  if (talkOnDisk.length) {
    const ids = new Set(nodes.map((n) => n.id));
    const lost = talkOnDisk.filter((n) => !ids.has(n.id));
    if (lost.length) nodes = [...nodes, ...lost];
  }
  const same = opts.disk ? untouchedFiles(nodes, opts.disk, texts) : new Set<string>();
  const parts: Partial<Record<string, string>> = same.size ? splitKnowledge(nodes.filter((n) => !same.has(knowledgeFileOfKind(n.kind))), header) : splitKnowledge(nodes, header);
  for (const f of same) parts[f] = texts[f];
  // Never overwrite or remove a file this version can't read (fixK7): a newer format's file, or one a hand edit or a
  // merge broke. Its records aren't in `nodes` (the reader couldn't see them), so writing would lose them.
  for (const f of KNOWLEDGE_FILES) {
    if (texts[f] === undefined || parts[f] === texts[f]) continue;
    try {
      if (parts[f] === undefined) readKnowledgeFile(texts[f]!, { fill: false, conflicts: true });
      else knowledgeHeaderCheck(texts[f]!);
    } catch (e) {
      throw new Error(`${join(dir, f)} can't be read (${(e as Error).message}); knowledge isn't written over it`);
    }
  }
  const written: string[] = [], removed: string[] = [];
  for (const f of KNOWLEDGE_FILES) {
    const p = join(dir, f);
    if (isLink(p)) throw new Error(`${p} is a symbolic link; knowledge isn't written through a link`);
    const next = parts[f];
    if (next !== undefined) {
      if (texts[f] !== next) {
        writeAtomic(p, next);
        written.push(f);
      }
    } else if (texts[f] !== undefined) {
      rmSync(p, { force: true });
      removed.push(f);
    }
  }
  // kbSchemaVersion 19's one file: its records are in the files above now; keep a copy in the backups, then remove it.
  if (texts[LEGACY_KNOWLEDGE_FILE] !== undefined) {
    const kb = kbOf(dir);
    const rel = kb ? relative(kb, join(dir, LEGACY_KNOWLEDGE_FILE)).split(sep).join("/") : undefined;
    const to0 = kb && rel ? join(kb, KB_BACKUPS_DIR, "kb-v20-on-write", rel) : join(dir, ".backup", LEGACY_KNOWLEDGE_FILE);
    // A backup already there with other text (an earlier split; the file came back from a git pull or a copy): this
    // one beside it, never skipped (fixK7: the second file was removed with no copy kept).
    let to = to0;
    for (let k = 2; existsSync(to) && readText(to) !== texts[LEGACY_KNOWLEDGE_FILE]; k++) to = `${to0}.${k}`;
    if (!existsSync(to)) writeAtomic(to, texts[LEGACY_KNOWLEDGE_FILE]!);
    rmSync(join(dir, LEGACY_KNOWLEDGE_FILE), { force: true });
    removed.push(LEGACY_KNOWLEDGE_FILE);
  }
  // History: only the records of files that changed (fixK7, the b7 measurement): a file whose text is the same holds the
  // same records, so diffing them again found nothing and cost a stringify of every record on every save.
  const touched = new Set<string>([...written, ...removed]);
  const inTouched = (n: KnowledgeNode) => touched.has(LEGACY_KNOWLEDGE_FILE) || touched.has(knowledgeFileOfKind(n.kind));
  const changes = opts.noHistory || !touched.size ? [] : diffKnowledge(was.filter(inTouched), nodes.filter(inTouched), { ...(opts.by ? { by: opts.by } : {}), ...(opts.why ? { why: opts.why } : {}), ...(opts.at ? { at: opts.at } : {}), ...(opts.change ? { change: opts.change } : {}), ...(opts.from ? { from: opts.from } : {}) });
  if (changes.length) appendKnowledgeHistory(dir, changes);
  return { changes, written, removed };
}

const TALK_FILE = "talk.jsonl";

/** The header line of a knowledge file is one this version reads (a newer format throws, as `readKnowledgeFile` would). */
function knowledgeHeaderCheck(text: string): void {
  const nl = text.indexOf("\n");
  const first = (nl < 0 ? text : text.slice(0, nl)).trim();
  if (!first) return;
  readKnowledgeFile(`${first}\n`, { fill: false, conflicts: true });
}

/**
 * Read, change and write a folder's records in one step (`change` returns the new list). A changed record is a new
 * object: `change` never edits one in place (an unchanged object is how the write knows its file and its history line
 * can be skipped).
 */
export function updateKnowledgeDir(dir: string, change: (nodes: KnowledgeNode[]) => KnowledgeNode[], opts: KnowledgeWriteOpts = {}): { changes: KnowledgeChange[]; written: string[]; removed: string[] } {
  const k = readKnowledgeDir(dir);
  const { kind: _k, schemaVersion: _v, ...header } = k.header;
  const fileOf = (k as KnowledgeFile & { fileOf?: Map<string, string> }).fileOf;
  return writeKnowledgeDir(dir, change([...k.nodes]), header, { before: k.nodes, ...(fileOf ? { disk: { nodes: k.nodes, fileOf } } : {}), ...opts });
}

/** Add or replace records by id (a new folder when there is none). */
export function upsertKnowledgeDir(dir: string, nodes: readonly KnowledgeNode[], opts: KnowledgeWriteOpts = {}) {
  return updateKnowledgeDir(dir, (all) => {
    const byId = new Map(all.map((n) => [n.id, n]));
    for (const n of nodes) byId.set(n.id, n);
    return [...byId.values()];
  }, opts);
}

const random = () => randomInt(0, 36) / 36;

/** Append changes to `<dir>/history/YYYY-MM.jsonl` (each in its month; append-only). */
export function appendKnowledgeHistory(dir: string, changes: readonly KnowledgeChange[]): string[] {
  const hist = join(dir, KNOWLEDGE_HISTORY_DIR);
  if (isLink(hist)) throw new Error(`${hist} is a symbolic link; history isn't written through a link`);
  const now = new Date().toISOString();
  const byFile = new Map<string, KnowledgeChange[]>();
  for (const c0 of changes) {
    // A time no month file can be named by (a caller's own `at`): filed now, never thrown after the records were written.
    const c = historyTime(c0.at) ? c0 : { ...c0, at: now };
    const f = historyMonthFile(c.at);
    (byFile.get(f) ?? byFile.set(f, []).get(f)!).push(c);
  }
  const ids: string[] = [];
  for (const [f, cs] of byFile) {
    const p = join(hist, f);
    if (isLink(p)) throw new Error(`${p} is a symbolic link; history isn't written through a link`);
    // Append-only (fixK7): the new lines are appended (O_APPEND), never the month read and written back whole, so a
    // writer in another process (the CLI, the kb MCP server) appending at the same time loses nothing, and a save's
    // cost doesn't grow with the month. The ids already there are read to keep new ones unique, cached by the file's
    // size (a size this process didn't leave means another writer appended: read again).
    const known = historyIdsOf(p);
    const r = appendHistoryMany(undefined, cs.map((c) => ({ entry: knowledgeHistoryEntry(c), at: c.at })), random, known.ids);
    ids.push(...r.ids);
    mkdirSync(hist, { recursive: true });
    const lead = known.size > 0 && !known.endsWithNewline ? "\n" : "";
    const text = `${lead}${r.text}`;
    appendFileSync(p, text);
    for (const id of r.ids) known.ids.add(id);
    known.size += Buffer.byteLength(text);
    known.endsWithNewline = text.endsWith("\n");
  }
  return ids;
}

/** History ids per month file, by its size (this process's appends keep it current). */
const historyIdCache = new Map<string, { size: number; ids: Set<string>; endsWithNewline: boolean }>();
function historyIdsOf(p: string): { size: number; ids: Set<string>; endsWithNewline: boolean } {
  let size = 0;
  try {
    size = lstatSync(p).size;
  } catch {
    size = 0;
  }
  const c = historyIdCache.get(p);
  if (c && c.size === size) return c;
  const ids = new Set<string>();
  const t = size ? readText(p) ?? "" : "";
  for (const m of t.matchAll(/^\{"id":"([^"]+)"/gm)) ids.add(m[1]!);
  const fresh = { size: Buffer.byteLength(t), ids, endsWithNewline: !t || t.endsWith("\n") };
  if (historyIdCache.size > 256) historyIdCache.clear();
  historyIdCache.set(p, fresh);
  return fresh;
}

/** Every change logged in a folder's history, oldest first (lines that aren't record changes left out). */
export function readKnowledgeDirHistory(dir: string): (KnowledgeChange & { id?: string })[] {
  const hist = join(dir, KNOWLEDGE_HISTORY_DIR);
  if (isLink(hist)) return [];
  let names: string[] = [];
  try {
    names = readdirSync(hist).filter((n) => /^\d{4}-\d{2}\.jsonl$/.test(n)).sort();
  } catch {
    return [];
  }
  const texts = names.map((n) => (isLink(join(hist, n)) ? "" : readText(join(hist, n)) ?? ""));
  return readKnowledgeHistory(readHistory(texts).entries);
}

/** One record's versions, oldest first. */
export function knowledgeRecordHistory(dir: string, id: string): (KnowledgeChange & { id?: string })[] {
  return recordVersions(readKnowledgeDirHistory(dir), id) as (KnowledgeChange & { id?: string })[];
}

/**
 * Restore a record to the version a history line holds: a new change in the restorer's name (`restored`, `from` the
 * line), nothing erased. A deleted record's last version comes back; a delete line can't be restored to (no version).
 */
export function restoreKnowledgeVersion(dir: string, historyId: string, by: string, opts: { why?: string; at?: string; model?: string; provider?: string; onBehalfOf?: string } = {}): KnowledgeChange {
  const line = readKnowledgeDirHistory(dir).find((c) => c.id === historyId);
  if (!line) throw new Error(`no history line ${historyId} in ${dir}`);
  if (!line.after) throw new Error(`${historyId} is a delete; it holds no version to restore`);
  const at = opts.at ?? new Date().toISOString();
  const prevProv = line.after.prov && typeof line.after.prov === "object" ? (line.after.prov as Record<string, unknown>) : {};
  // Who wrote the old version isn't who restores it (fixK6): its model, agent, origin, provider and on-whose-behalf
  // go, so a person restoring an agent's version isn't shown as the model, nor an agent restoring a person's as a person.
  const { ver: _ver, model: _m, agent: _a, origin: _o, provider: _p, for: _f, ...provRest } = prevProv;
  const restored: KnowledgeNode = { ...line.after, prov: { ...provRest, by, origin: opts.model ? "ai" : "human", ...(opts.model ? { model: opts.model } : {}), ...(opts.provider ? { provider: opts.provider } : {}), ...(opts.onBehalfOf ? { for: opts.onBehalfOf } : {}), at, why: opts.why ?? `restored the version of ${line.at.slice(0, 16).replace("T", " ")}` } };
  const r = upsertKnowledgeDir(dir, [restored], { by, at, change: "restored", from: historyId, ...(opts.why ? { why: opts.why } : {}) });
  return r.changes.find((c) => c.record === line.record) ?? { record: line.record, recordKind: line.recordKind, change: "restored", by, at, from: historyId };
}

/**
 * A folder still at kbSchemaVersion 19 (one `knowledge.jsonl`) split by kind before a write into it (Qixi Q0042), so a
 * record is never in two files; the old file kept in the backups. Nothing else changes, nothing is logged. Returns
 * whether it split.
 */
export function splitLegacyKnowledge(dir: string): boolean {
  if (isLink(dir) || isLink(join(dir, LEGACY_KNOWLEDGE_FILE))) return false;
  if (readText(join(dir, LEGACY_KNOWLEDGE_FILE)) === undefined) return false;
  try {
    updateKnowledgeDir(dir, (n) => n, { noHistory: true });
    return true;
  } catch {
    return false; // a file this version can't read: left, the write says why
  }
}

/**
 * A knowledge folder's records as one `knowledge.jsonl`-shaped text, given a path in the folder (its old
 * `knowledge/knowledge.jsonl` as tests and older callers name it). Throws like readFileSync when there is no knowledge.
 */
export function knowledgeTextAt(path: string): string {
  const dir = isKnowledgePath(path) ? dirname(path) : path;
  const t = combinedKnowledgeText(knowledgeDirTexts(dir));
  if (t === undefined) throw Object.assign(new Error(`ENOENT: no knowledge in ${dir}`), { code: "ENOENT" });
  return t;
}
