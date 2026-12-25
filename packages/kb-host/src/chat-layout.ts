/**
 * The chat layout migration (Zhinü D0468, the rest of D0460; kbSchemaVersion 4 → 5), once per knowledge base:
 * each cell's own chats and whiteboards move out of the cell into the knowledge base's `chat/`.
 *
 *  1. A cell's chat folders (`projects/<p>/<cell>/hardware/chat/`, a Zhinü design's, D0057, D0315;
 *     `projects/<p>/<cell>/mechanical/chat/`, a Niulang item's, D0316) go into `chat/`: each chat's file to
 *     `chat/chats/<id>.jsonl` (a deleted one to `chat/trash/<id>.jsonl`), its images to `chat/attachments/`, and its
 *     entry into `chat/index.json` (chat index v3), naming the cell (`item`: the cell's folder name, as D0460's
 *     kept ink and whiteboards do). A chat from before D0315 (`transcript.jsonl`, listed as the chat `transcript`)
 *     gets an id of its own. An id or an image name already taken gets " (2)"-style suffixes (`-2` for ids), and the
 *     chat lines that name a renamed image are rewritten.
 *  2. A Zhinü design's whiteboards (`projects/<p>/<cell>/hardware/whiteboards/<name>.json`, D0142) go to
 *     `chat/whiteboards/<name>.json` (" (2)" when the name is taken), each with the cell named (`item`). They keep the
 *     design's format (no `kind`): they are still the design's whiteboards, read and written with it by the host
 *     (`packages/server/src/workspace.ts`), and two cells copied from one another may share board ids.
 *
 * Library cells and anything outside `projects/` are left alone. Files in a chat folder that aren't a chat, its index
 * or an image (e.g. `*.before-untangle-*` backups) stay where they are and are reported; the old folder then stays.
 *
 * Nothing is deleted: every file is moved (a rename). Crash-safe as the root layout (D0459): the whole plan (moves,
 * and every written text with a hash of what it was planned from) goes to `_kb/migrations/.chat-layout-pending.json`
 * before anything moves; a run that finds it finishes it first. Texts are written to a temporary file and renamed
 * over. The record goes to `_kb/migrations/`. Idempotent; symbolic links are never followed. `dryRun`: the plan only.
 */
import { createHash } from "node:crypto";
import { checkPlanned, inFolder, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from "./confined-fs.ts";
import { basename, dirname, join } from "node:path";
import { BACKUPS_DIR, CHAT_ATTACHMENTS_DIR, CHAT_CHATS_DIR, CHAT_DIR, CHAT_INDEX_PATH, CHAT_INDEX_V3, CELL_LAYOUT_KB_VERSION, CHAT_LAYOUT_KB_VERSION, CHAT_TRASH_DIR, CHAT_WHITEBOARDS_DIR, KB_CONFIG_PATH, PROJECTS_DIR } from "@zhinu/kb";
import { CELL_FILES_KB_VERSION } from "./cell-files.ts";

const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
const sortKeys = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(sortKeys) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys((v as Record<string, unknown>)[k])])) : v;
/** As a design's files are written (core's stableJson): sorted keys, 2-space indent. */
const stableJson = (v: unknown) => `${JSON.stringify(sortKeys(v), null, 2)}\n`;
const readJson = <T>(p: string): T | undefined => {
  try {
    return JSON.parse(readFileSync(p, "utf8")) as T;
  } catch {
    return undefined;
  }
};
const lstat = (p: string) => {
  try {
    return lstatSync(p);
  } catch {
    return undefined;
  }
};
const isDir = (p: string) => !!lstat(p)?.isDirectory();
const isFile = (p: string) => !!lstat(p)?.isFile();
const lexists = (p: string) => !!lstat(p);
const entries = (p: string) => {
  try {
    return readdirSync(p).sort();
  } catch {
    return [];
  }
};
const subdirs = (p: string) => entries(p).filter((n) => !n.startsWith(".") && !n.startsWith("_") && isDir(join(p, n)));
const sha = (t: string) => createHash("sha256").update(t).digest("hex");

/** Where an interrupted run's plan is (a dot-file: never indexed). */
export const CHAT_LAYOUT_PENDING = "_kb/migrations/.chat-layout-pending.json";

/** A chat's entry in a chat folder's index.json (as `packages/server/src/chat-folder.ts` writes it). */
interface ChatEntry {
  id: string;
  title: string;
  titleBy?: string;
  created: string;
  last: string;
  model?: string;
  by?: string;
  exchanges: number;
  file: string;
  app?: string;
  trashed?: { at: string; by: string };
  /** The cell the chat is about (chat index v3, D0468): its folder name. None: the knowledge base's own. */
  item?: string;
  /** A chat from before D0315 (a design's one transcript): listed for everyone, as before. */
  legacy?: boolean;
}

export interface ChatLayoutMove {
  from: string;
  to: string;
  /** Why it moved under another name: "taken" (the name was), or "unreadable" (an index kept with the backups). */
  renamed?: string;
}

export interface ChatLayoutMigration {
  /** Nothing to do. */
  already: boolean;
  from: number;
  to: number;
  moved: ChatLayoutMove[];
  /** Files written: chat/index.json, chats whose image names changed, whiteboards (the cell named). */
  rewritten: string[];
  /** Chats moved, per cell (folder name → count). */
  chats: Record<string, number>;
  /** Whiteboards moved, per cell. */
  whiteboards: Record<string, number>;
  /** Files left in a cell's chat or whiteboards folder (not ours, or changed since the plan). */
  left: string[];
  resumed?: boolean;
  /** The record under _kb/migrations/ (relative). */
  record?: string;
}

interface PlannedEdit {
  rel: string;
  /** Hash of the text it was planned from ("" for a file that didn't exist). */
  before: string;
  text: string;
  /**
   * How to make it again from the file as it is, when the file changed since the plan (review fix 8): the cells'
   * entries to merge into chat/index.json, the cell to name in a whiteboard, the image names to change in a chat.
   */
  redo?: { index: ChatEntry[] } | { board: string } | { images: [string, string][] };
}
interface Plan {
  kind: "chat-layout-plan";
  from: number;
  to: number;
  at: string;
  by: string;
  moves: ChatLayoutMove[];
  edits: PlannedEdit[];
  chats: Record<string, number>;
  whiteboards: Record<string, number>;
  left: string[];
  /** Folders emptied by the moves (removed when empty). */
  folders: string[];
}

/** Written whole or not at all: a temporary dot-file beside it, renamed over. */
function writeAtomic(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${basename(path)}.qixi-tmp-${process.pid}`);
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}
function pruneEmpty(dir: string) {
  if (!isDir(dir)) return;
  for (const n of entries(dir)) pruneEmpty(join(dir, n));
  if (!entries(dir).length) {
    try {
      rmdirSync(dir);
    } catch {
      /* stays */
    }
  }
}

const TITLE_MAX = 80;
const titleFrom = (q: string) => {
  const t = q.replace(/\s+/g, " ").trim();
  return t.length > TITLE_MAX ? `${t.slice(0, TITLE_MAX - 1)}…` : t || "Chat";
};
interface Exchange { question?: string; at?: string; model?: string; by?: string; app?: string; attachments?: { image?: string }[] }
const exchanges = (p: string): Exchange[] => {
  try {
    return readFileSync(p, "utf8").split("\n").filter(Boolean).flatMap((l) => {
      try {
        return [JSON.parse(l) as Exchange];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
};

/** A chat's file as a cell's old index names it: in its folder, or its folder's chats/ or trash/. */
const CHAT_FILE = /^((trash|chats)\/)?[^/\\]+\.jsonl$/;

/** An index.json's entries, or undefined when it can't be read as one. */
function indexEntries(raw: string): ChatEntry[] | undefined {
  let idx: { schemaVersion?: number; chats?: ChatEntry[] } | undefined;
  try {
    idx = JSON.parse(raw) as typeof idx;
  } catch {
    return undefined;
  }
  return idx && typeof idx === "object" && idx.schemaVersion !== undefined && Array.isArray(idx.chats) ? idx.chats.filter((c) => c && typeof c.id === "string" && typeof c.file === "string") : undefined;
}

/** A cell's chat folder's entries, as the server reads them (chat-folder.ts `readIndex`): index.json, else its transcript. */
function folderEntries(dir: string): ChatEntry[] {
  const raw = isFile(join(dir, "index.json")) ? readFileSync(join(dir, "index.json"), "utf8") : undefined;
  const listed = raw === undefined ? undefined : indexEntries(raw);
  if (listed) return listed;
  const all = exchanges(join(dir, "transcript.jsonl"));
  if (!all.length) return [];
  const first = all[0]!, last = all.at(-1)!;
  return [{ id: "transcript", title: titleFrom(first.question ?? ""), titleBy: "question", created: first.at ?? "", last: last.at ?? "", ...(last.model ? { model: last.model } : {}), ...(first.by ? { by: first.by } : {}), exchanges: all.length, file: "transcript.jsonl" }];
}

const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/;
const idSlug = (s: string) => s.normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "cell";

/** The cells whose chats and whiteboards move: every cell folder in a project, with what it has. */
function cellPlaces(kb: string): { cell: string; rel: string; chats: string[]; boards?: string }[] {
  const out: { cell: string; rel: string; chats: string[]; boards?: string }[] = [];
  for (const p of subdirs(join(kb, PROJECTS_DIR)))
    for (const c of subdirs(join(kb, PROJECTS_DIR, p))) {
      const rel = `${PROJECTS_DIR}/${p}/${c}`;
      const chats = ["hardware/chat", "mechanical/chat"].map((s) => `${rel}/${s}`).filter((d) => isDir(join(kb, d)));
      const boards = isDir(join(kb, rel, "hardware/whiteboards")) ? `${rel}/hardware/whiteboards` : undefined;
      if (chats.length || boards) out.push({ cell: c, rel, chats, ...(boards ? { boards } : {}) });
    }
  return out;
}

function applyPlan(kb: string, plan: Plan, crashAfter?: number): { record: string; left: string[] } {
  const left = [...plan.left];
  let steps = 0;
  const step = () => {
    if (crashAfter !== undefined && steps++ >= crashAfter) throw new Error(`chat layout migration cut short after ${crashAfter} step(s) (test)`);
  };
  for (const m of plan.moves) {
    const src = join(kb, m.from), dst = join(kb, m.to);
    if (!lexists(src)) continue; // moved already
    if (lexists(dst)) {
      left.push(`${m.from} (its place ${m.to} was taken since the plan)`);
      continue;
    }
    step();
    mkdirSync(dirname(dst), { recursive: true });
    renameSync(src, dst);
  }
  for (const e of plan.edits) {
    let cur: string | undefined;
    try {
      cur = readFileSync(join(kb, e.rel), "utf8");
    } catch {
      cur = undefined;
    }
    if (cur === e.text) continue; // written already
    let text = e.text;
    if ((cur === undefined ? "" : sha(cur)) !== e.before) {
      // Changed since the plan (e.g. the server added a chat before an interrupted run was finished): made again from
      // the file as it is, so the cells' chats are listed whatever happened (review fix 8).
      const again = cur === undefined ? undefined : redo(kb, e, cur);
      if (again === undefined) {
        left.push(`${e.rel} (changed since the plan, and can't be made again from it; not rewritten)`);
        continue;
      }
      if (again === cur) continue;
      text = again;
    }
    step();
    writeAtomic(join(kb, e.rel), text);
  }
  for (const d of plan.folders) pruneEmpty(join(kb, d));
  step();
  const cfgPath = join(kb, KB_CONFIG_PATH);
  const cfg = readJson<{ kbSchemaVersion?: number } & Record<string, unknown>>(cfgPath) ?? {};
  if (Number(cfg.kbSchemaVersion ?? 1) < plan.to) writeAtomic(cfgPath, json({ ...cfg, kbSchemaVersion: plan.to }));
  const record = `_kb/migrations/chat-layout-${plan.at.replace(/[:.]/g, "-")}.json`;
  writeAtomic(join(kb, record), json({
    kind: "migration", migration: "chat-layout", decisions: ["D0460", "D0468"], from: plan.from, to: plan.to, at: plan.at, by: plan.by,
    moved: plan.moves, rewritten: plan.edits.map((e) => e.rel).sort(), chats: plan.chats, whiteboards: plan.whiteboards, ...(left.length ? { left } : {}),
  }));
  try {
    unlinkSync(join(kb, CHAT_LAYOUT_PENDING));
  } catch {
    /* none */
  }
  return { record, left };
}

/** A planned edit made again from the file's text now (see PlannedEdit.redo); undefined: it can't be. */
function redo(kb: string, e: PlannedEdit, cur: string): string | undefined {
  if (!e.redo) return undefined;
  if ("images" in e.redo) {
    let next = cur;
    for (const [a, b] of e.redo.images) next = next.split(JSON.stringify(a)).join(JSON.stringify(b));
    return next;
  }
  if ("board" in e.redo) {
    let board: Record<string, unknown> | undefined;
    try {
      board = JSON.parse(cur) as Record<string, unknown>;
    } catch {
      return undefined;
    }
    if (!board || typeof board !== "object" || typeof board.id !== "string" || typeof board.name !== "string" || "kind" in board) return undefined;
    return board.item === e.redo.board ? cur : stableJson({ ...board, item: e.redo.board });
  }
  // chat/index.json: its entries as they are now, then each cell's not yet in it (by file: an id taken since gets -k).
  let now = indexEntries(cur);
  if (!now) {
    // Unreadable: kept with the backups (review fix 9), and the cells' entries make a new one.
    const dir = `${BACKUPS_DIR}/chat-layout/chat`;
    let n = "index.json";
    for (let k = 2; lexists(join(kb, dir, n)); k++) n = `index (${k}).json`;
    mkdirSync(join(kb, dir), { recursive: true });
    renameSync(join(kb, e.rel), join(kb, dir, n));
    now = [];
  }
  const ids = new Set(now.map((c) => c.id)), files = new Set(now.map((c) => c.file));
  const add: ChatEntry[] = [];
  for (const c of e.redo.index) {
    if (files.has(c.file)) continue;
    let id = c.id;
    for (let k = 2; ids.has(id); k++) id = `${c.id.slice(0, 76)}-${k}`;
    ids.add(id);
    add.push({ ...c, id });
  }
  return json({ schemaVersion: CHAT_INDEX_V3, chats: [...now, ...add] });
}

function migrateChatLayoutIn(kb: string, opts: { dryRun?: boolean; now?: string; by?: string; /** tests only */ _crashAfter?: number } = {}): ChatLayoutMigration {
  const cfg = readJson<{ kbSchemaVersion?: number }>(join(kb, KB_CONFIG_PATH));
  const from = Number(cfg?.kbSchemaVersion ?? 1);
  const base: ChatLayoutMigration = { already: true, from, to: from, moved: [], rewritten: [], chats: {}, whiteboards: {}, left: [] };
  // Not a knowledge base, or one not yet at the root layout (it makes chat/) and the cell files (D0467): those run first.
  if (!cfg || from < CELL_FILES_KB_VERSION) return base;

  const pending = readJson<Plan>(join(kb, CHAT_LAYOUT_PENDING));
  if (pending?.kind === "chat-layout-plan") {
    const report = (record?: string, left = pending.left): ChatLayoutMigration => ({
      already: false, from: pending.from, to: pending.to, moved: pending.moves, rewritten: pending.edits.map((e) => e.rel).sort(), chats: pending.chats, whiteboards: pending.whiteboards, left, resumed: true, ...(record ? { record } : {}),
    });
    if (opts.dryRun) return report();
    const done = applyPlan(kb, pending);
    if (lexists(join(kb, CHAT_LAYOUT_PENDING))) throw new Error(`Couldn't remove ${CHAT_LAYOUT_PENDING} after finishing it`);
    const next = migrateChatLayout(kb, { ...opts, _crashAfter: undefined }); // anything a cell gained since
    return next.already ? report(done.record, done.left) : { ...next, resumed: true, left: [...done.left, ...next.left] };
  }
  // From v6 (Qixi Q0008) cells have views, not hardware/ and mechanical/: no old chat places are left to look in.
  if (from >= CELL_LAYOUT_KB_VERSION) return base;

  const to = Math.max(from, CHAT_LAYOUT_KB_VERSION);
  const now = opts.now ?? new Date().toISOString();
  const by = opts.by ?? "zhinu kb migrate";
  const moves: ChatLayoutMove[] = [];
  const edits: PlannedEdit[] = [];
  const left: string[] = [];
  const folders: string[] = [];
  const chats: Record<string, number> = {}, whiteboards: Record<string, number> = {};
  const taken = new Set<string>();
  /** A free name in `dir` (relative): the name, else "<stem> (2)<ext>", … */
  const free = (dir: string, name: string) => {
    const dot = name.lastIndexOf(".");
    const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
    let n = name;
    for (let k = 2; lexists(join(kb, dir, n)) || taken.has(`${dir}/${n}`.toLowerCase()); k++) n = `${stem} (${k})${ext}`;
    taken.add(`${dir}/${n}`.toLowerCase());
    return n;
  };
  const move = (fromRel: string, toDir: string, name: string) => {
    checkPlanned(kb, fromRel);
    const n = free(toDir, name);
    moves.push({ from: fromRel, to: `${toDir}/${n}`, ...(n !== name ? { renamed: "taken" } : {}) });
    return n;
  };

  // The knowledge base's own index: its entries stay first, as they are.
  const topIdxPath = join(kb, CHAT_INDEX_PATH);
  const topRaw = lexists(topIdxPath) ? readFileSync(topIdxPath, "utf8") : undefined;
  // Unreadable (not JSON, or not an index): read as empty, so it is kept with the backups before a new one is written
  // (review fix 9), never overwritten.
  const topUnreadable = topRaw !== undefined && indexEntries(topRaw) === undefined;
  const top = topUnreadable ? [] : folderEntries(join(kb, CHAT_DIR));
  const ids = new Set(top.map((c) => c.id));
  const added: ChatEntry[] = [];

  for (const place of cellPlaces(kb)) {
    for (const dirRel of place.chats) {
      const dir = join(kb, dirRel);
      const list = folderEntries(dir), moved = new Set<string>();
      // Images first: a renamed one is rewritten in the chats that name it.
      const images = new Map<string, string>();
      for (const n of entries(join(dir, "attachments"))) {
        const p = `${dirRel}/attachments/${n}`;
        if (n.startsWith(".") || !isFile(join(kb, p))) {
          left.push(p);
          continue;
        }
        const nn = move(p, CHAT_ATTACHMENTS_DIR, n);
        if (nn !== n) images.set(`attachments/${n}`, `attachments/${nn}`);
      }
      for (const c of list) {
        // The index's words: only a chat's file in this very folder. `../` would move any file away (Q0063's review).
        if (!CHAT_FILE.test(c.file) || moved.has(c.file)) {
          left.push(`${dirRel}/index.json: the entry ${JSON.stringify(c.file.slice(0, 120))} (not a chat of this folder, or listed twice)`);
          continue;
        }
        moved.add(c.file);
        const src = join(dir, c.file);
        if (!isFile(src)) continue; // listed but gone: its entry is dropped (the server didn't show it either)
        let id = c.id === "transcript" ? `transcript-${idSlug(place.cell)}` : c.id;
        if (!SAFE_ID.test(id)) id = `chat-${sha(`${place.rel}/${c.id}`).slice(0, 12)}`;
        for (let k = 2, b = id; ids.has(id); k++) id = `${b.slice(0, 76)}-${k}`;
        ids.add(id);
        const intoDir = c.trashed ? CHAT_TRASH_DIR : CHAT_CHATS_DIR;
        const name = move(`${dirRel}/${c.file}`, intoDir, `${id}.jsonl`);
        const file = `${intoDir.slice(CHAT_DIR.length + 1)}/${name}`;
        if (images.size) {
          const text = readFileSync(src, "utf8");
          let next = text;
          for (const [a, b] of images) next = next.split(JSON.stringify(a)).join(JSON.stringify(b));
          if (next !== text) edits.push({ rel: `${CHAT_DIR}/${file}`, before: sha(text), text: next, redo: { images: [...images] } });
        }
        const { item: _i, legacy: _l, ...rest } = c;
        added.push({ ...rest, id, file, item: place.cell, ...(c.id === "transcript" || c.file === "transcript.jsonl" ? { legacy: true } : {}) });
        chats[place.cell] = (chats[place.cell] ?? 0) + 1;
      }
      // Files that aren't listed chats or images (backups, a chat the index lost) stay where they are, reported.
      const isMoved = (rel: string) => moves.some((m) => m.from === rel);
      const walk = (rel: string) => {
        for (const n of entries(join(kb, rel))) {
          const r = `${rel}/${n}`;
          if (isDir(join(kb, r))) walk(r);
          else if (r !== `${dirRel}/index.json` && !isMoved(r)) left.push(r);
        }
      };
      walk(dirRel);
      // The cell's index is folded into chat/index.json; the old one is kept with the migration backups.
      if (isFile(join(dir, "index.json"))) move(`${dirRel}/index.json`, `${BACKUPS_DIR}/chat-layout/${dirRel.slice(PROJECTS_DIR.length + 1)}`, "index.json");
      folders.push(dirRel);
    }
    if (place.boards) {
      for (const n of entries(join(kb, place.boards))) {
        const p = `${place.boards}/${n}`;
        const raw = n.endsWith(".json") && isFile(join(kb, p)) ? readFileSync(join(kb, p), "utf8") : undefined;
        let board: Record<string, unknown> | undefined;
        try {
          board = raw === undefined ? undefined : (JSON.parse(raw) as Record<string, unknown>);
        } catch {
          board = undefined;
        }
        // A design's whiteboard has an id and a name and no kind; anything else is the person's, left alone.
        if (!board || typeof board.id !== "string" || typeof board.name !== "string" || "kind" in board) {
          left.push(p);
          continue;
        }
        const nn = move(p, CHAT_WHITEBOARDS_DIR, n);
        edits.push({ rel: `${CHAT_WHITEBOARDS_DIR}/${nn}`, before: sha(raw!), text: stableJson({ ...board, item: place.cell }), redo: { board: place.cell } });
        whiteboards[place.cell] = (whiteboards[place.cell] ?? 0) + 1;
      }
      folders.push(place.boards);
    }
  }

  if (from >= CHAT_LAYOUT_KB_VERSION && !moves.length) return { ...base, left };
  if (added.length) {
    const text = json({ schemaVersion: CHAT_INDEX_V3, chats: [...top, ...added] });
    let before = topRaw === undefined ? "" : sha(topRaw);
    if (topUnreadable) {
      const n = free(`${BACKUPS_DIR}/chat-layout/chat`, "index.json");
      moves.push({ from: CHAT_INDEX_PATH, to: `${BACKUPS_DIR}/chat-layout/chat/${n}`, renamed: "unreadable" });
      before = ""; // moved away first: written new
    }
    edits.unshift({ rel: CHAT_INDEX_PATH, before, text, redo: { index: added } });
  }
  const report: ChatLayoutMigration = { already: false, from, to, moved: moves, rewritten: edits.map((e) => e.rel).sort(), chats, whiteboards, left };
  if (opts.dryRun) return report;
  const p: Plan = { kind: "chat-layout-plan", from, to, at: now, by, moves, edits, chats, whiteboards, left, folders };
  writeAtomic(join(kb, CHAT_LAYOUT_PENDING), json(p));
  const done = applyPlan(kb, p, opts._crashAfter);
  return { ...report, left: done.left, record: done.record };
}

/** Held to its folder: a path a file made up can't lead out of it (confined-fs.ts). */
export function migrateChatLayout(...a: Parameters<typeof migrateChatLayoutIn>): ReturnType<typeof migrateChatLayoutIn> {
  return inFolder(a[0], () => migrateChatLayoutIn(...a));
}
