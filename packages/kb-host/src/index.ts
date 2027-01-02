/**
 * Node host for the knowledge base engine (D0108, D0109): lists a folder,
 * reads files, and keeps the index between runs.
 *
 * Where the index goes:
 *   - a Zhinü knowledge base (has _kb/kb.json): `_kb/index/` inside it
 *     (generated, safe to delete);
 *   - any other folder: a cache outside it (~/.cache/zhinu/kb/<hash>/), so
 *     auditing someone's folder never writes into it.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { threadId } from "node:worker_threads";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { refuseNewerKb } from "./newer.ts";
import { buildIndex, INDEX_FORMAT, isIgnored, KB_CONFIG_PATH, OWNERSHIP_PATH, parseOwnership, type FileEntry, type Finding, type KbConfig, type KbIndex, type Ownership, type KbPlugin, hashText, readKbConfig } from "@zhinu/kb";

export interface OpenedKb {
  root: string;
  kb?: KbConfig;
  index: KbIndex;
  /** Where the index cache lives. */
  indexDir: string;
  /** Files re-read this time (the rest came from the cache). */
  reread: number;
}

export function listFiles(root: string, kb?: KbConfig): FileEntry[] {
  const out: FileEntry[] = [];
  const walk = (rel: string) => {
    let names: string[];
    try {
      names = readdirSync(join(root, rel));
    } catch {
      return;
    }
    for (const name of names) {
      const r = rel ? `${rel}/${name}` : name;
      if (isIgnored(r, kb)) continue;
      let st;
      try {
        st = statSync(join(root, r));
      } catch {
        continue;
      }
      if (st.isDirectory()) walk(r);
      else if (st.isFile()) out.push({ path: r, size: st.size, mtime: Math.round(st.mtimeMs), stamp: fileStamp(st, now) });
    }
  };
  const now = Date.now();
  walk("");
  return out;
}

/**
 * Files changed this recently aren't trusted to have a stamp that says so (git's racy-clean rule, as kb-zhinu's design
 * cache does, D0120): an edit of the same size within one timestamp tick (a coarse clock, a file system with 1 or 2 s
 * times, a time set back) would look unchanged. Their stamp never matches another open's, so they are read again.
 */
let racyMs = 2000;
let racyN = 0;
/** For tests that count re-reads of files they have just written: the racy window, returning the old one. */
export function setRacyWindowMs(ms: number): number {
  const was = racyMs;
  racyMs = ms;
  return was;
}

/**
 * A file's stamp (batch 36 review): size, modification and change times, inode. The change time can't be set back and
 * moves on every write; an editor's save-by-rename or a restored copy gets a new inode.
 */
export function fileStamp(st: { size: number; mtimeMs: number; ctimeMs: number; ino: number }, now: number): string {
  const stamp = `${st.size}-${st.mtimeMs}-${st.ctimeMs}-${st.ino}`;
  // racyMs 0 (tests) means never racy: a file time a fraction of a millisecond ahead of Date.now() (Windows keeps
  // 100 ns times) isn't a reason then (batch 40 q6).
  return racyMs > 0 && now - Math.max(st.mtimeMs, st.ctimeMs) < racyMs ? `${stamp}~racy${++racyN}` : stamp;
}

export function readConfig(root: string): KbConfig | undefined {
  const p = join(root, KB_CONFIG_PATH);
  return existsSync(p) ? readKbConfig(readFileSync(p, "utf8")) : undefined;
}

export function indexDirFor(root: string, kb: KbConfig | undefined): string {
  // This machine's (Qixi Q0005): `_kb/local/index/` (`_kb/index/` before v6; rebuilt, so never read from there).
  if (kb) return join(root, "_kb", "local", "index");
  const base = process.env.ZHINU_CACHE_DIR ?? join(process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache"), "zhinu");
  return join(base, "kb", createHash("sha256").update(resolve(root)).digest("hex").slice(0, 16));
}

const CACHE_FILE = "cache.json";

/**
 * The file records of the last index built for each index folder in this process (batch 36 f4). The server opens the
 * knowledge base for every Knowledge panel question and three times per write; parsing the saved cache.json (10 MB on
 * Ben's workspace) each time cost ~0.2 s. Only `files` is used, as `previous`, and a file's record is reused only when
 * its stamp still matches, so an older build here (another process wrote cache.json since) gives the same answers as the
 * newer one on disk: it only re-reads more files. A few folders, the most recent kept; only the records are kept (not
 * the nodes, edges and aliases), and what was written for a folder is forgotten with it (batch 36 review: memory in the
 * long-running server).
 */
const builtHere = new Map<string, KbIndex["files"]>();
const KEEP_BUILT = 4;

function keepBuilt(dir: string, files: KbIndex["files"]) {
  builtHere.delete(dir);
  builtHere.set(dir, files);
  while (builtHere.size > KEEP_BUILT) {
    const gone = builtHere.keys().next().value!;
    builtHere.delete(gone);
    for (const k of [...writtenHere.keys()]) if (dirname(k) === gone) writtenHere.delete(k);
    cacheFilesHere.delete(join(gone, CACHE_FILE));
  }
}

/** How many index folders this process keeps records and written text for (tests: it stays bounded). */
export function keptIndexFolders(): { built: number; written: number; cache: number } {
  return { built: builtHere.size, written: new Set([...writtenHere.keys()].map((k) => dirname(k))).size, cache: cacheFilesHere.size };
}

/** Forget what this process keeps of indexes (for tests that time a cold open). */
export function forgetBuiltIndexes(): void {
  keptOpen = undefined;
  builtHere.clear();
  writtenHere.clear();
  cacheFilesHere.clear();
}

function loadCache(dir: string): Pick<KbIndex, "files"> | undefined {
  const here = builtHere.get(dir);
  if (here) return { files: here };
  try {
    const path = join(dir, CACHE_FILE);
    const stamp = stampOf(path);
    const v = JSON.parse(readFileSync(path, "utf8")) as KbIndex;
    if (v.indexFormat !== INDEX_FORMAT) return undefined;
    // What is on disk is what writeIndex would write again while every record is reused (batch 41 n1): a process's
    // first open no longer rewrites an unchanged cache.json (13 MB on Ben's knowledge base). Only when the file wasn't
    // changed between the stat and the read.
    // Bounded as the rest (KEEP_BUILT folders): the oldest goes.
    if (stamp && stamp === stampOf(path)) {
      cacheFilesHere.delete(path);
      cacheFilesHere.set(path, { files: v.files, stamp });
      while (cacheFilesHere.size > KEEP_BUILT) cacheFilesHere.delete(cacheFilesHere.keys().next().value!);
    }
    return v;
  } catch {
    return undefined;
  }
}

/**
 * A temp file of its own, then a rename. Not one fixed `<file>.tmp`: the server's threads (the main thread, Niulang's
 * read worker, the ink index worker) each open the knowledge base and may write its index at the same moment; with one
 * temp name the first rename took the file and the second failed with ENOENT, failing that thread's call (batch 41 fx5,
 * seen in drive.spec on a fresh server). The last rename wins; both wrote an index of the same files.
 */
function writeAtomic(path: string, text: string) {
  const tmp = `${path}.${process.pid}-${threadId}-${Math.random().toString(36).slice(2)}.tmp`;
  try {
    writeFileSync(tmp, text);
    renameSync(tmp, path);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

/**
 * What this process last wrote to each index file, with the file's stamp after writing (batch 36 f4): opening the
 * knowledge base again with nothing changed rebuilds the same index, and writing its ~16 MB again was most of an
 * open's cost. A file is skipped only when its text is the same and the file on disk is still the one written
 * (same size and modification time), so a deleted or changed index file is written again.
 */
const writtenHere = new Map<string, { text: string; stamp: string }>();
/** The files map last written to each cache.json, with the file's stamp after writing. */
const cacheFilesHere = new Map<string, { files: KbIndex["files"]; stamp: string }>();

/** The same paths with the very same records (records are reused whole when a file's stamp is unchanged). */
function sameRecords(a: KbIndex["files"], b: KbIndex["files"]): boolean {
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  for (const k of ka) if (!Object.hasOwn(b, k) || a[k] !== b[k]) return false;
  return true;
}

function stampOf(path: string): string | undefined {
  try {
    const st = statSync(path);
    // The inode too (batch 36 review): every write here is a rename, so another process's write is a new file even
    // when its size and time come out the same.
    return `${st.size}-${st.mtimeMs}-${st.ctimeMs}-${st.ino}`;
  } catch {
    return undefined;
  }
}

function writeIfChanged(path: string, text: string) {
  const was = writtenHere.get(path);
  if (was && was.text === text && was.stamp === stampOf(path)) return;
  // Not written by this process yet (its first open, batch 41 n1): the file on disk, when it is this very text, isn't
  // written again. Its size first, so a changed index is rewritten without reading the old one.
  if (!was && sameOnDisk(path, text)) {
    const stamp = stampOf(path);
    if (stamp) writtenHere.set(path, { text, stamp });
    return;
  }
  writeAtomic(path, text);
  const stamp = stampOf(path);
  if (stamp) writtenHere.set(path, { text, stamp });
  else writtenHere.delete(path);
}

/** Is the file at `path` exactly `text` (UTF-8)? Reads it only when its size matches. */
function sameOnDisk(path: string, text: string): boolean {
  try {
    if (statSync(path).size !== Buffer.byteLength(text)) return false;
    return readFileSync(path, "utf8") === text;
  } catch {
    return false;
  }
}

/**
 * The readable index files (D0108 §5): one JSON object per line, so they diff
 * and grep well. cache.json additionally keeps per-file extraction for
 * incremental rebuilds.
 */
/** How many times an index was saved by this process (tests: one save per command, batch 41 n3). */
let indexSaves = 0;
export function indexSaveCount(): number {
  return indexSaves;
}

function writeIndex(dir: string, index: KbIndex) {
  indexSaves++;
  mkdirSync(dir, { recursive: true });
  const jsonl = (rows: unknown[]) => rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : "");
  writeIfChanged(join(dir, "nodes.jsonl"), jsonl(Object.values(index.nodes)));
  writeIfChanged(join(dir, "edges.jsonl"), jsonl(index.edges));
  writeIfChanged(join(dir, "aliases.jsonl"), jsonl(Object.entries(index.aliases).map(([alias, targets]) => ({ alias, targets }))));
  writeIfChanged(join(dir, "README.md"), "# Generated index\n\nBuilt by `zhinu kb index` (D0108). Safe to delete; it is rebuilt from the files.\n");
  // cache.json is read only for its files (`previous`): while they are the same records as the ones last written there
  // and that file is untouched, writing it again (JSON of the whole index, ~10 MB) would change nothing it is used for.
  const cachePath = join(dir, CACHE_FILE);
  const was = cacheFilesHere.get(cachePath);
  if (was && sameRecords(was.files, index.files) && was.stamp === stampOf(cachePath)) return;
  writeAtomic(cachePath, JSON.stringify(index));
  const stamp = stampOf(cachePath);
  if (stamp) cacheFilesHere.set(cachePath, { files: index.files, stamp });
}

export function readOwnership(root: string): { ownership?: Ownership; problems: Finding[] } {
  const p = join(root, OWNERSHIP_PATH);
  return existsSync(p) ? parseOwnership(readFileSync(p, "utf8")) : { problems: [] };
}

/**
 * Open a folder: list it, rebuild the index incrementally, and save the index.
 * `override` (or several, `overrides`) lets a caller see the tree as it would be after a write, without
 * writing (each path → its would-be text).
 */
export async function openKb(rootArg: string, opts: OpenOptions = {}): Promise<OpenedKb> {
  // Someone else may move or delete a file between the listing and the reading (a body's record moves at its first cut):
  // listed again then, so it is found where it is now (batch 44 rME). A few times only, so a fault that stays is said.
  for (let left = OPEN_AGAIN; ; left--) {
    try {
      return await openOnce(rootArg, opts);
    } catch (e) {
      if (!(left > 0 && e instanceof ListedFileGone)) throw e instanceof ListedFileGone ? e.cause : e;
    }
  }
}
interface OpenOptions { save?: boolean; override?: { path: string; text: string }; overrides?: readonly { path: string; text: string }[]; plugins?: KbPlugin[] }
const OPEN_AGAIN = 5;
/** A file that was listed isn't there when it is read; `cause` is the file system's own error. */
class ListedFileGone extends Error {}

async function openOnce(rootArg: string, opts: OpenOptions): Promise<OpenedKb> {
  const root = resolve(rootArg);
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new Error(`${rootArg} is not a folder`);
  const kb = readConfig(root);
  const { ownership, problems } = readOwnership(root);
  const indexDir = indexDirFor(root, kb);
  let entries = listFiles(root, kb);
  // Several overrides at once (batch 41 n3): a batch of writes checked in one open instead of one per file.
  const ovs = new Map<string, string>([...(opts.override ? [opts.override] : []), ...(opts.overrides ?? [])].filter((o) => !isIgnored(o.path, kb)).map((o) => [o.path, o.text] as const));
  const ov = ovs.size > 0;
  // A plain open (no plugins, no override) of a tree that is as the last plain open saw it is that open (batch 37 s1).
  const plain = !ov && !opts.plugins?.length;
  const settings = JSON.stringify([kb ?? null, ownership ?? null, problems]);
  if (plain) {
    const kept = keptOpenFor(root, indexDir, settings, entries);
    if (kept) {
      keepBuilt(indexDir, kept.index.files);
      if (opts.save !== false) saveIndex(indexDir, kept.index);
      return { ...kept, reread: 0 };
    }
  }
  const previous = loadCache(indexDir);
  if (ov) entries = [...entries.filter((e) => !ovs.has(e.path)), ...[...ovs].map(([path, text]) => ({ path, size: text.length, stamp: `pending-${text.length}-${hashText(text)}` }))];
  // Racy files' content hashes (batch 37 s1), for every open now (batch 41 n3): a plain open is kept by them, and a
  // checked batch of writes (`adoptOpen`) becomes the kept open by them.
  const racy = new Set(entries.filter((e) => isRacy(e.stamp)).map((e) => e.path));
  const racyHashes = new Map<string, string>();
  let reread = 0;
  const index = await buildIndex(entries, async (p) => {
    reread++;
    let text: string;
    try {
      text = ovs.has(p) ? ovs.get(p)! : readFileSync(join(root, p), "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") throw new ListedFileGone(p, { cause: e });
      throw e;
    }
    if (racy.has(p)) racyHashes.set(p, contentHash(text));
    return text;
  }, { ...(previous ? { previous } : {}), ...(kb ? { kb } : {}), ...(ownership ? { ownership } : {}), ...(opts.plugins?.length ? { plugins: opts.plugins } : {}) });
  index.findings.push(...problems);
  if (!ov) keepBuilt(indexDir, index.files);
  if (opts.save !== false && !ov) saveIndex(indexDir, index);
  const opened: OpenedKb = { root, ...(kb ? { kb } : {}), index, indexDir, reread };
  if (plain) keepOpen(opened, settings, entries, racyHashes);
  else if (ov && !opts.plugins?.length) checkedOpens.set(opened, { settings, entries: new Map(entries.map((e) => [e.path, e.stamp] as const)), racyHashes, overrides: ovs });
  return opened;
}

/**
 * What a plain open with overrides saw (batch 41 n3), so `adoptOpen` can make it the kept open once those texts are
 * written. Weak: gone with the open.
 */
const checkedOpens = new WeakMap<OpenedKb, { settings: string; entries: Map<string, string>; racyHashes: Map<string, string>; overrides: Map<string, string> }>();

/**
 * A batch of writes checked by one open with overrides, then written (batch 41 n3): that open is the knowledge base as it
 * is now, so it becomes the kept open and its index is saved, instead of opening (indexing) everything again after
 * writing. Only when the tree is exactly that: every other file has the stamp the open saw, and every overridden file
 * holds the very text the open saw (read back and compared). Anything else (another process wrote meanwhile) adopts
 * nothing, and the next open builds as before. Returns whether it was adopted.
 */
export function adoptOpen(opened: OpenedKb): boolean {
  const c = checkedOpens.get(opened);
  checkedOpens.delete(opened);
  if (!c) return false;
  // The other files are taken as the open listed them, without walking the folder again: the next plain open lists
  // it and compares every stamp (keptOpenFor), so a file another process changed meanwhile is still noticed then.
  const racyHashes = new Map(c.racyHashes);
  const files = { ...opened.index.files };
  const entries: FileEntry[] = [];
  const now = Date.now();
  for (const [path, stamp] of c.entries) {
    const text = c.overrides.get(path);
    if (text === undefined) {
      entries.push({ path, size: 0, stamp });
      continue;
    }
    let disk: string;
    let st;
    try {
      st = statSync(join(opened.root, path));
      disk = readFileSync(join(opened.root, path), "utf8");
    } catch {
      return false; // not written (refused), or gone
    }
    if (disk !== text) return false;
    const e = { path, size: st.size, stamp: fileStamp(st, now) };
    entries.push(e);
    const rec = Object.hasOwn(files, path) ? files[path] : undefined;
    if (rec) files[path] = { ...rec, stamp: e.stamp };
    if (isRacy(e.stamp)) racyHashes.set(path, contentHash(text));
  }
  const adopted: OpenedKb = { ...opened, index: { ...opened.index, files }, reread: 0 };
  keepBuilt(opened.indexDir, files);
  saveIndex(opened.indexDir, adopted.index);
  keepOpen(adopted, c.settings, entries, racyHashes);
  return true;
}

/**
 * Saving the index, held while a command runs (batch 41 n3). A command that writes opens the knowledge base several
 * times (before and after each write, Niulang's own opens with its plugins), and each open saved the whole index
 * (~16 MB on Ben's knowledge base: 34 % of a feature edit's CPU, measured). While a hold is on, only the last index
 * per folder is kept and written once when the last hold ends (on the next turn of the event loop, so a command's
 * answer goes out first), or when the process exits. The index on disk is a cache (cache.json's records are reused by
 * their stamps; the .jsonl files are for people), so writing it a moment later never changes an answer.
 */
let holds = 0;
/** Bound: one index per folder, at most KEEP_BUILT folders (the oldest is written at once to make room). */
const pendingSaves = new Map<string, KbIndex>();
let exitHook = false;
let flushQueued = false;

function saveIndex(dir: string, index: KbIndex) {
  if (holds <= 0) {
    pendingSaves.delete(dir);
    writeIndex(dir, index);
    return;
  }
  pendingSaves.delete(dir);
  pendingSaves.set(dir, index);
  while (pendingSaves.size > KEEP_BUILT) {
    const [d, i] = pendingSaves.entries().next().value!;
    pendingSaves.delete(d);
    writeIndex(d, i);
  }
  if (!exitHook) {
    exitHook = true;
    process.once("exit", () => flushIndexSaves());
  }
}

/** Hold index saves until the returned function is called (each hold released once; holds nest). */
export function holdIndexSaves(): () => void {
  holds++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds--;
    if (holds > 0 || !pendingSaves.size || flushQueued) return;
    flushQueued = true;
    setImmediate(() => {
      flushQueued = false;
      if (holds <= 0) flushIndexSaves();
    }).unref();
  };
}

/** Write every held index now (tests, and at exit). */
export function flushIndexSaves(): void {
  for (const [d, i] of [...pendingSaves]) {
    pendingSaves.delete(d);
    try {
      writeIndex(d, i);
    } catch (e) {
      console.error(`index of ${d} not saved: ${(e as Error).message}`);
    }
  }
}

/** Held index saves waiting (tests: the bound). */
export function pendingIndexSaves(): number {
  return pendingSaves.size;
}

/**
 * The last plain open (batch 37 s1, batch 36 f4 "Left"). A write opens the knowledge base before, as it would be, and
 * after; Niulang's build writes twice (its view files, then the rest), and the next write's "before" is the last one's
 * "after", so a build opened the same tree several times over. The last plain open (no plugins, no override) is kept
 * and handed back while the tree is the very same:
 *   - the same files, each with the same stamp (size, mtime, ctime, inode: batch 36 review);
 *   - a file inside the racy window then or now (written in the last 2 s, so a same-size edit in the same clock tick
 *     could keep its stamp) counts as the same only when its content hashes the same (SHA-256), read again now;
 *   - the same kb.json, ownership and their problems, root and index folder.
 * Anything else builds as before. Only one open is kept (the whole index; memory in the long-running server).
 */
interface KeptOpen {
  opened: OpenedKb;
  settings: string;
  files: Map<string, { stamp: string; hash?: string }>;
}
let keptOpen: KeptOpen | undefined;

const isRacy = (stamp: string) => stamp.includes("~racy");
const baseStamp = (stamp: string) => (isRacy(stamp) ? stamp.slice(0, stamp.indexOf("~racy")) : stamp);
const contentHash = (text: string) => createHash("sha256").update(text).digest("hex");

function keepOpen(opened: OpenedKb, settings: string, entries: FileEntry[], racyHashes: Map<string, string>) {
  const files = new Map<string, { stamp: string; hash?: string }>();
  for (const e of entries) {
    if (isRacy(e.stamp)) {
      const hash = racyHashes.get(e.path);
      // A racy file not read this time (its record reused): its content isn't known, so this open isn't kept.
      if (hash === undefined) {
        keptOpen = undefined;
        return;
      }
      files.set(e.path, { stamp: baseStamp(e.stamp), hash });
    } else files.set(e.path, { stamp: e.stamp });
  }
  keptOpen = { opened, settings, files };
}

function keptOpenFor(root: string, indexDir: string, settings: string, entries: FileEntry[]): OpenedKb | undefined {
  const k = keptOpen;
  if (!k || k.opened.root !== root || k.opened.indexDir !== indexDir || k.settings !== settings || k.files.size !== entries.length) return undefined;
  for (const e of entries) {
    const was = k.files.get(e.path);
    if (!was || was.stamp !== baseStamp(e.stamp)) return undefined;
    if (was.hash === undefined && !isRacy(e.stamp)) continue;
    let text: string;
    try {
      text = readFileSync(join(root, e.path), "utf8");
    } catch {
      return undefined;
    }
    if (was.hash === undefined || contentHash(text) !== was.hash) return undefined;
  }
  return k.opened;
}

/** Forget the kept plain open (tests). */
export function forgetKeptOpen(): void {
  keptOpen = undefined;
}

export { writeNode, writeNodeAlone, writeNodes, writeChecked, type PlannedWrite, fixLinks, writeMetrics, recordWrite, type WriteResult, type OpenFn, type MetricLine } from "./write.ts";
export { NewerKbError, UnreadableKbError, whyKbShut, newerKb, refuseNewerKb, refuseInNewerKb } from "./newer.ts";
export { foldersStay, inTurn, sameAsSeen, see, type Seen, untilFresh, writesOf, WRITE_TURN } from "./write-turn.ts";

export { formatShow, formatAbout, formatCheck, formatSearch } from "./format.ts";

/** Create a new knowledge base in a folder (existing files are never overwritten). Returns the files written. */
export function initKb(rootArg: string, files: Record<string, string>): string[] {
  const root = resolve(rootArg);
  refuseNewerKb(root);
  mkdirSync(root, { recursive: true });
  const written: string[] = [];
  for (const [rel, text] of Object.entries(files)) {
    const p = join(root, rel);
    if (existsSync(p)) continue;
    mkdirSync(join(p, ".."), { recursive: true });
    writeFileSync(p, text);
    written.push(rel);
  }
  return written;
}
export { migrateRootLayout, type RootLayoutMigration, type RootLayoutMove } from "./root-layout.ts";
export { migrateCellFiles, upgradeCellFile, rewriteOwnershipForCells, CELL_FILES_KB_VERSION, type CellFilesMigration } from "./cell-files.ts";
export { migrateChatLayout, CHAT_LAYOUT_PENDING, type ChatLayoutMigration, type ChatLayoutMove } from "./chat-layout.ts";
export { migrateChatIndexV4, chatLinesWhere, type ChatIndexV4Migration } from "./chat-index-v4.ts";
export { beginCell, comingIn, cellOfFiles, cellOfId, cellOfIdThere, cellsOfName, CellTaken, freeCellName, IMPORTED_HASH, type NewHome } from "./cell-there.ts";
export { listProjects, readProjectMeta, writeProjectMeta, findItemDir, itemDirMap, itemNames, projectOfDir, cellHomeOf, projectFolderFor, newItemPath, newLibraryItemPath, libraryDesignDir, libraryFolderTaken, isSafeFolderName, migrateToProjects, type ProjectOnDisk, type ProjectsMigration } from "./projects.ts";
export { migrateKbV6, V6_STEPS, runKbStep, kbStepPending, cellFolders, pickMain, rewritePaths, type V6Step, type StepContext, type KbV6Migration, type V6Move, type V6Edit } from "./cell-layout.ts";
export { unitFolders, unitHomes, unitHome, newUnitHome, resolveUnitPath } from "./units-home.ts";
export { agentRuleFiles, agentRulesText } from "./agent-rules.ts";
export { callOf, isAgentRules, mayWriteRules, RULES_ARE_OWNERS } from "./rule-files.ts";
export { cellIndex, cellIndexOnce, indexReads, cellIdentity, cellIdFindings, viewFolderFindings, testbenchNameFindings, testbenchFindings, writeTestbenchesReadmes, testbenchesReadmeTexts, isLibraryPartId, cellFrontMatter, modelNotReportedFindings, duplicateCellIds, findCellByRef, invalidateCellIndex, cellAtPath, uniqueCellId, assertCellIdFree, readCellTableText, writeCellTableText, moveCell, type CellEntry, type CellMove } from "./cell-index.ts";
export { isLibraryFolder, libraryCellDir, libraryFilePath, libraryCellRel, readLibraryFolderFiles, libraryFolderStamp, writeLibraryFolderFiles, removeLibraryCellFiles, writeLibraryCells, keepMachinePathsLocal, localLibraryPaths } from "./library-folder.ts";
export { librariesStep, technologiesStep, technologyReadmeFor, LIBRARIES_README_V6, TECHNOLOGIES_README_V6, OLD_LIBRARIES_READMES, OLD_TECHNOLOGIES_READMES } from "./libraries-technologies-v6.ts";
// Batch 27 night B (Qixi Q0011): the .jsonl files on disk, the qixi merge driver, git-setup, conflicts; the v7 step list.
export { readJsonlFile, writeJsonlFile, appendHistoryFile, listConflicts, resolveConflictInFile, jsonlFindings, runMergeDriver, gitSetup, ensureGitattributes, GITATTRIBUTES_LINES, type KbConflict, type MergeDriverResult, type GitSetupResult } from "./jsonl-files.ts";
export { migrateKbV8, V8_STEPS, simulationViewStep, fixCircuitInclude, runV2FromV1, oldSimViews, type V8Step, type KbV8Migration } from "./kb-v8.ts";
export { cellFm, cellIdOf, cellInfos, cellForPart, cellByRef, newModelCell, type ModelCellInfo } from "./model-cells.ts";
export { migrateKbV9, V9_STEPS, modelsViewStep, V9_BACKUP, type V9Step, type KbV9Migration } from "./kb-v9.ts";
export { migrateKbV11, V11_STEPS, datasheetViewStep, V11_BACKUP, type V11Step, type KbV11Migration } from "./kb-v11.ts";
export { migrateKbV12, V12_STEPS, cellInkStep, commentsKnowledgeStep, V12_BACKUP, type V12Step, type KbV12Migration } from "./kb-v12.ts";
export { migrateKbV13, V13_STEPS, sheetNotesStep, V13_BACKUP, type V13Step, type KbV13Migration } from "./kb-v13.ts";
export { migrateKbV14, V14_STEPS, libraryHomesStep, backupPathFor, V14_BACKUP, type V14Step, type KbV14Migration } from "./kb-v14.ts";
export { migrateKbV15, V15_STEPS, drawingViewStep, drawingHomeStep, drawingNodeV3, drawingsLeftBehindFindings, V15_BACKUP, type V15Step, type KbV15Migration } from "./kb-v15.ts";
export { migrateKbV19, oneKnowledgeHomeStep, fmeaRowsStep, knowledgeCellFolders, viewKnowledgeFindings, V19_BACKUP, type V19Step, type KbV19Migration, type CellMerge } from "./kb-v19.ts";
export { migrateKbV20, knowledgeByKindStep, ownershipKnowledgeStep, gitattributesV20Step, knowledgeFolders, knowledgeKindFindings, KNOWLEDGE_CHANGE_WORDS, V20_BACKUP, type V20Step, type KbV20Migration, type FolderSplit } from "./kb-v20.ts";
export { knowledgeDirTexts, readKnowledgeDir, hasKnowledge, writeKnowledgeDir, updateKnowledgeDir, upsertKnowledgeDir, appendKnowledgeHistory, readKnowledgeDirHistory, knowledgeRecordHistory, restoreKnowledgeVersion, splitLegacyKnowledge, knowledgeTextAt, type KnowledgeWriteOpts } from "./knowledge-dir.ts";
export { migrateKbV17, V17_STEPS, whiteboardViewStep, V17_BACKUP, projectCells, findCell, leftoverWhiteboards, leftoverWhiteboardFindings, type V17Step, type KbV17Migration, type BoardMove } from "./kb-v17.ts";
export { migrateKbV16, V16_STEPS, libraryStepStep, V16_BACKUP, type V16Step, type KbV16Migration } from "./kb-v16.ts";
export { datasheetCellFor, datasheetViewDir, datasheetViewFile, datasheetRecordsFile, looseRecordsFile, oldReadingFile, readingFiles, adoptReading, loadDatasheetView, viewLinkFindings, writeDatasheetView, datasheetRecordFindings } from "./datasheet-view.ts";
export { migrateKbV10, V10_STEPS, configViewStep, niulangConfigurationsStep, V10_BACKUP, type V10Step, type KbV10Migration } from "./kb-v10.ts";
export { migrateKbV7, V7_STEPS, gitattributesStep, KB_V7_BACKUPS, type V7Step, type KbV7Migration } from "./kb-v7.ts";
export { layoutStep, planCellLayout, setLayoutFootprintSource, type LayoutFootprintSource, type LayoutV7Plan } from "./layout-v7.ts";
export { DESIGN_MARKERS, hasDesignFile, isZhinuDesignDir, designMeta, readFirstLine } from "./design-dir.ts";
export { schematicStep, convertCellSchematic, readCellDesignFiles } from "./schematic-v7.ts";
export { threeDAssemblyStep, findViewDirs } from "./kb-v7-3d.ts";
export { knowledgeStep, mapNodeToLine, type KnowledgeCounts } from "./knowledge-v7.ts";
export { netlistFileStep, removeEnrichedNetlists, backupEnrichedNetlist, findEnrichedNetlists, ENRICHED_NETLIST_BACKUPS } from "./netlist-cleanup.ts";
export { migrateKbV18, datasheetRecordsStep, V18_BACKUP, type V18Step, type V18Converted, type KbV18Migration } from "./kb-v18.ts";
export { migrateKbV22, V22_STEPS, V22_BACKUP, type KbV22Migration } from "./kb-v22.ts";
export { projectCellDirs, libraryCellDirsOf, isCellInside } from "./cell-walk.ts";
export { migrateKbV21, testbenchesStep, testbenchesReadmeStep, slotOfBench, V21_BACKUP, type KbV21Migration, type BenchMove } from "./kb-v21.ts";
export { expandHome, isInside, toKey, relKey, leavesBase, type PathModule } from "./os-path.ts";
export { orphanMeshes, orphanMeshFindings, removeOrphanMeshes, type OrphanMeshFinding } from "./mesh-files.ts";
export { kicadStub, viewFolders, withBreadboard } from "./breadboard-view.ts";
export { CELL_PARAMS, cellIdAt, cellIdNow, cellNames, cellNamesNow, cellOfOldLink, cellToWrite, cellIdOfEntry, isOldCellName, resolveCell } from "./cell-ids.ts";
