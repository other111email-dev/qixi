/**
 * A Zhinü design's whiteboards in the knowledge base's `chat/whiteboards/` (D0468, the rest of D0460).
 *
 * Whiteboards are raw conversation (D0460), so from kbSchemaVersion 5 a design cell's own (`Project.sketches`, D0142)
 * are kept in `chat/whiteboards/<name>.json` beside the knowledge base's and Niulang's, each naming its cell
 * (`item`: the cell's path under `projects/`, `<project>/<cell>`; before batch 33's M review fix 1 its folder name, still
 * read while no other project has a cell of that name: core cell-ink.ts `isChatCellItem`), not in the cell's
 * `hardware/whiteboards/`. They keep the design's format (no
 * `kind`, so they aren't knowledge base nodes and two cells copied from one another may share board ids) and are
 * still part of the design: read and written with it, here, as `whiteboards/<name>.json` keys of its file map.
 *
 * A name another cell's board (or the knowledge base's own) has gets " (2)", " (3)", …; a board keeps its file while
 * its name gives the same one. A board left in the old place (`hardware/whiteboards/`, older code or a migration that
 * found a name taken) is read too, and moves to `chat/whiteboards/` on the next save.
 *
 * Only cells in a project (`projects/<p>/<cell>/hardware`) of a knowledge base at kbSchemaVersion 5 or later; any
 * other design folder keeps its whiteboards in `whiteboards/` as before.
 *
 * **From kbSchemaVersion 17 (Qixi Q0031) a whiteboard is a view of its cell**: `<cell>/views/whiteboard/<name>.json`,
 * each board a page, in the one board format both apps read and write (`qixi-whiteboard` v2, core kb-ink-protocol.ts;
 * Niulang's `kb.whiteboard.*` keeps the same files, kb-ink.ts). Nothing in `chat/whiteboards/` is read for a cell then
 * (the v17 migration moved each board to its cell; ones it couldn't place are listed by `kb check`). Both apps may edit
 * one cell's boards, so a save writes only the boards this design changed since it read them and removes only boards it
 * read: a board Niulang added or changed meanwhile is never overwritten or removed by an older copy here.
 */
import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { type ChatCell, cellWhiteboardFile, cellWhiteboardOf, type FileMap, isChatCellItem, stableJson, whiteboardFile, whiteboardPaths, type Sketch } from "@zhinu/core";
import { CHAT_LAYOUT_KB_VERSION, CHAT_WHITEBOARDS_DIR, KB_CONFIG_PATH, KB_TRASH_DIR, PROJECTS_DIR, WHITEBOARD_VIEW_DIR, WHITEBOARD_VIEW_KB_VERSION } from "@zhinu/kb";

/** Where a design folder's whiteboards (and ink) are kept in `chat/`: the knowledge base, and which cell's they are. */
export interface BoardsHome extends ChatCell {
  kb: string;
  /** The cell's folder name (as `name`; chats are filed by it). */
  cell: string;
  /** From kbSchemaVersion 17 (Q0031): the cell's whiteboard view folder (`<cell>/views/whiteboard`), where its boards are. */
  view?: string;
}

/** Whether no other project of the knowledge base has a cell folder named `name`. */
function uniqueCellName(projects: string, name: string): boolean {
  let n = 0;
  try {
    for (const p of readdirSync(projects)) {
      try {
        if (!p.startsWith(".") && lstatSync(join(projects, p, name)).isDirectory()) n++;
      } catch {
        /* none here */
      }
    }
  } catch {
    return true;
  }
  return n <= 1;
}

/** The knowledge base and cell a design folder's whiteboards are kept under in `chat/`, if they are (see above). */
export function boardsHome(dir: string): BoardsHome | undefined {
  // `<cell>/views/schematic` (Qixi Q0008, kbSchemaVersion 6) or `<cell>/hardware` (before).
  const view = basename(dir) === "schematic" && basename(dirname(dir)) === "views";
  if (!view && basename(dir) !== "hardware") return undefined;
  const cellDir = view ? dirname(dirname(dir)) : dirname(dir), projects = dirname(dirname(cellDir));
  if (basename(projects) !== PROJECTS_DIR) return undefined;
  const kb = dirname(projects);
  try {
    const v = Number((JSON.parse(readFileSync(join(kb, KB_CONFIG_PATH), "utf8")) as { kbSchemaVersion?: number }).kbSchemaVersion ?? 1);
    const name = basename(cellDir);
    return v >= CHAT_LAYOUT_KB_VERSION ? { kb, cell: name, name, key: `${basename(dirname(cellDir))}/${name}`, unique: uniqueCellName(projects, name), ...(v >= WHITEBOARD_VIEW_KB_VERSION ? { view: join(cellDir, WHITEBOARD_VIEW_DIR) } : {}) } : undefined;
  } catch {
    return undefined;
  }
}

const isBoardKey = (rel: string) => /^whiteboards\/[^/]+\.json$/.test(rel);
export const splitBoards = (files: FileMap): [FileMap, FileMap] => {
  const boards: FileMap = {}, rest: FileMap = {};
  for (const [k, v] of Object.entries(files)) (isBoardKey(k) ? boards : rest)[k] = v;
  return [boards, rest];
};

interface OnDisk { path: string; text: string; board: Record<string, unknown> & { id: string; name: string } }

const parse = (text: string): OnDisk["board"] | undefined => {
  try {
    const b = JSON.parse(text) as Record<string, unknown>;
    return b && typeof b.id === "string" && typeof b.name === "string" && !("kind" in b) ? (b as OnDisk["board"]) : undefined;
  } catch {
    return undefined;
  }
};
const files = (dir: string) => {
  try {
    return readdirSync(dir).filter((n) => n.endsWith(".json") && !n.startsWith(".") && lstatSync(join(dir, n)).isFile()).sort();
  } catch {
    return [];
  }
};

/** A design cell's board file in chat/whiteboards/ (for the Files tree, which opens it as the whiteboard): its id and cell. */
export function cellBoardOf(path: string): { id: string; item: string } | undefined {
  try {
    if (lstatSync(path).size > 8 * 1024 * 1024) return undefined;
    const b = parse(readFileSync(path, "utf8"));
    return b && typeof b.item === "string" ? { id: b.id, item: b.item } : undefined;
  } catch {
    return undefined;
  }
}

/** A board file in a cell's whiteboard view (Q0031): its id, and the cell (`<project>/<cell>`, given). */
export function cellViewBoardOf(path: string, item: string): { id: string; item: string } | undefined {
  try {
    const st = lstatSync(path);
    if (!st.isFile() || st.size > 8 * 1024 * 1024) return undefined;
    const b = cellWhiteboardOf(JSON.parse(readFileSync(path, "utf8")));
    return b ? { id: b.board.id, item } : undefined;
  } catch {
    return undefined;
  }
}

/** This cell's boards in chat/whiteboards/, by id (a second file with the same id is left as it is). */
function chatBoards(kb: string, cell: ChatCell): Map<string, OnDisk> {
  const out = new Map<string, OnDisk>();
  const dir = join(kb, CHAT_WHITEBOARDS_DIR);
  for (const n of files(dir)) {
    const path = join(dir, n), text = readFileSync(path, "utf8"), board = parse(text);
    if (board && isChatCellItem(board.item, cell) && !out.has(board.id)) out.set(board.id, { path, text, board });
  }
  return out;
}
/** Boards left in the cell's old whiteboards/ folder. */
function oldBoards(dir: string): Map<string, OnDisk> {
  const out = new Map<string, OnDisk>();
  for (const n of files(join(dir, "whiteboards"))) {
    const path = join(dir, "whiteboards", n), text = readFileSync(path, "utf8"), board = parse(text);
    if (board && !out.has(board.id)) out.set(board.id, { path, text, board });
  }
  return out;
}

/**
 * Whether a cell's whiteboard view may be read and written here (batch 35 fix W 3): `<cell>/views` and
 * `<cell>/views/whiteboard` are each missing or a real folder, never a symbolic link (one would send the boards, and
 * the removal of the last one, somewhere outside the cell). Exported for the tests.
 */
export function viewFolderSafe(view: string): boolean {
  for (const p of [dirname(view), view]) {
    try {
      const st = lstatSync(p);
      if (st.isSymbolicLink() || !st.isDirectory()) return false;
    } catch {
      // missing: made as a real folder when needed
    }
  }
  return true;
}

/** A cell's boards in its whiteboard view (Q0031), by id (either format; a second file with the same id is left as it is). */
function viewBoards(view: string): Map<string, OnDisk & { provenance?: Record<string, unknown> }> {
  const out = new Map<string, OnDisk & { provenance?: Record<string, unknown> }>();
  if (!viewFolderSafe(view)) return out;
  for (const n of files(view)) {
    const path = join(view, n);
    try {
      if (lstatSync(path).size > 8 * 1024 * 1024) continue;
      const text = readFileSync(path, "utf8"), b = cellWhiteboardOf(JSON.parse(text));
      if (b && !out.has(b.board.id)) out.set(b.board.id, { path, text, board: b.board, ...(b.provenance ? { provenance: b.provenance } : {}) });
    } catch {
      // not a board (kb check says which)
    }
  }
  return out;
}

/**
 * What this server last read or wrote of each cell's boards (view folder → board id → its text as the design has it):
 * a save writes a board only when the design changed it since, and removes only boards it had read (see the top).
 */
const seen = new Map<string, Map<string, string>>();
/**
 * The same boards as their files had them when this server last read or wrote them (view folder → board id → the
 * board as read back from the file): a save compares the file with this before writing or removing (batch 35 fix W 2),
 * so a board the other app changed or removed meanwhile is never overwritten, removed or written back.
 */
const seenOnDisk = new Map<string, Map<string, string>>();
/** A board this design saved as a copy after a clash (view folder → the design's board id → the copy's id and name). */
const forks = new Map<string, Map<string, { id: string; name: string }>>();
let tracking = false;
/**
 * Run `fn` (the read of a design folder that opens the design: session `cell.open`) so that the boards it reads are
 * what this design has seen. Every other read (a save's look at what is there, a closed cell's outline) leaves it.
 */
export function tracked<T>(fn: () => T): T {
  const was = tracking;
  tracking = true;
  try {
    return fn();
  } finally {
    tracking = was;
  }
}
const asDesign = (board: Record<string, unknown>) => stableJson(board);

/** The cell's whiteboards as the design's file map has them (`whiteboards/<name>.json`, as saveProject names them). */
export function readBoards(dir: string, home: BoardsHome): FileMap {
  if (home.view) {
    // Q0031: the cell's whiteboard view (and a board still in the design's old whiteboards/, moved there on the next save).
    const all = new Map<string, Record<string, unknown> & { id: string; name: string }>();
    for (const [id, b] of oldBoards(dir)) all.set(id, b.board);
    const mine = new Map<string, string>();
    for (const [id, b] of viewBoards(home.view)) {
      all.set(id, b.board);
      mine.set(id, asDesign(b.board));
    }
    if (tracking) {
      seen.set(home.view, mine);
      seenOnDisk.set(home.view, new Map(mine));
      forks.delete(home.view);
    }
    const sketches: Record<string, Sketch> = {};
    for (const [id, b] of all) sketches[id] = b as unknown as Sketch;
    const out: FileMap = {};
    for (const [key, k] of whiteboardPaths(sketches)) out[key] = stableJson(k);
    return out;
  }
  const all = new Map(oldBoards(dir));
  for (const [id, b] of chatBoards(home.kb, home)) all.set(id, b);
  const sketches: Record<string, Sketch> = {};
  for (const [id, b] of all) {
    const { item: _item, ...board } = b.board;
    sketches[id] = board as unknown as Sketch;
  }
  const out: FileMap = {};
  for (const [key, k] of whiteboardPaths(sketches)) out[key] = stableJson(k);
  return out;
}

/**
 * The ids of the whiteboards in the Qixi trash (batch 36 f2): its entries' board files (`chat/whiteboards/*.json`, which
 * the kbSchemaVersion 17 migration trashed when empty, and `<cell>/views/whiteboard/*.json`), restored ones left out.
 * Read again only when the trash's list of entries changes.
 */
const trashedCache = new Map<string, { key: string; ids: Set<string> }>();
const BOARD_FILE = new RegExp(`^(${CHAT_WHITEBOARDS_DIR}|.+/${WHITEBOARD_VIEW_DIR})/[^/]+\\.json$`);
export function trashedBoardIds(kb: string): Set<string> {
  const dir = join(kb, KB_TRASH_DIR);
  let names: string[];
  try {
    names = readdirSync(dir).filter((n) => n !== "proposed" && !n.startsWith(".")).sort();
  } catch {
    return new Set();
  }
  // Each entry's entry.json time too (review A): a restore marks the entry restored in place, the names unchanged.
  const mtime = (n: string) => {
    try {
      return statSync(join(dir, n, "entry.json")).mtimeMs;
    } catch {
      return 0;
    }
  };
  const key = names.map((n) => `${n}@${mtime(n)}`).join("\n"), had = trashedCache.get(kb);
  if (had?.key === key) return had.ids;
  const ids = new Set<string>();
  for (const n of names) {
    let entry: { paths?: unknown; restored?: unknown } | undefined;
    try {
      entry = JSON.parse(readFileSync(join(dir, n, "entry.json"), "utf8")) as typeof entry;
    } catch {
      continue;
    }
    if (!entry || entry.restored || !Array.isArray(entry.paths)) continue;
    for (const p of entry.paths) {
      if (typeof p !== "string" || !BOARD_FILE.test(p) || p.split("/").includes("..")) continue;
      try {
        const b = JSON.parse(readFileSync(join(dir, n, "files", p), "utf8")) as { id?: unknown; board?: { id?: unknown } };
        const id = typeof b.id === "string" ? b.id : typeof b.board?.id === "string" ? b.board.id : undefined;
        if (id) ids.add(id);
      } catch {
        /* not a board we can read */
      }
    }
  }
  trashedCache.set(kb, { key, ids });
  return ids;
}

/**
 * The clean-up on opening a cell (batch 36 f2): a whiteboard in the Qixi trash (an empty one the kbSchemaVersion 17
 * migration moved there, or one a person removed) leaves no `prov` line in its cell's `schematic.jsonl`, so the file
 * names nothing that isn't there. A board of that id still in the cell (restored, or a copy) keeps its line. Writes the
 * file only when a line goes (atomically: a temporary file renamed over it), so a second open changes nothing. `files`
 * is the design's file map as read (its `schematic.jsonl` is replaced too). Returns the ids whose lines went.
 */
export function dropTrashedBoardProv(dir: string, home: BoardsHome, files: FileMap): string[] {
  const text = files["schematic.jsonl"];
  if (!home.view || !text || !text.includes('"kind":"prov"')) return [];
  const trashed = trashedBoardIds(home.kb);
  if (!trashed.size) return [];
  const here = new Set<string>();
  for (const [k, v] of Object.entries(files)) {
    if (!k.startsWith("whiteboards/")) continue;
    try {
      const id = (JSON.parse(v) as { id?: unknown }).id;
      if (typeof id === "string") here.add(id);
    } catch {
      /* none */
    }
  }
  const gone: string[] = [];
  const kept = text.split("\n").filter((line, i) => {
    if (i === 0 || !line.includes('"kind":"prov"')) return true;
    try {
      const l = JSON.parse(line) as { id?: unknown; kind?: unknown };
      // A prov line's id may carry "@prov" (or "@prov~2") when it had to be told apart (schematic-jsonl.ts `uniq`).
      const id = l.kind === "prov" && typeof l.id === "string" ? l.id.replace(/@prov(~\d+)?$/, "") : undefined;
      if (id && trashed.has(id) && !here.has(id)) return void gone.push(id), false;
    } catch {
      /* not ours to judge */
    }
    return true;
  });
  if (!gone.length) return [];
  const next = kept.join("\n"), path = join(dir, "schematic.jsonl");
  const tmp = join(dir, `.schematic.jsonl.qixi-tmp-${process.pid}`);
  try {
    // Review A: the file as read, still (another process may have saved it since: its save wins, the line goes on a
    // later open); and a folder that can't be written (read-only, a mounted copy) still opens, the line kept.
    if (readFileSync(path, "utf8") !== text) return [];
    writeFileSync(tmp, next);
    renameSync(tmp, path);
  } catch {
    rmSync(tmp, { force: true });
    return [];
  }
  files["schematic.jsonl"] = next;
  return gone;
}

/** The file name a key's board wants (`whiteboards/Idea 1.json` → "Idea 1"), and whether `name` is that or a numbered one. */
const stemOf = (key: string) => key.slice("whiteboards/".length, -".json".length);
const isOwnName = (name: string, stem: string) => name === `${stem}.json` || new RegExp(`^${stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\(\\d+\\)\\.json$`).test(name);

/** Write the cell's boards (the `whiteboards/…` keys of a design save) to chat/whiteboards/; boards no longer in the design go. */
export function writeBoards(dir: string, home: BoardsHome, boards: FileMap): void {
  if (home.view) return writeViewBoards(dir, home.view, boards);
  const into = join(home.kb, CHAT_WHITEBOARDS_DIR);
  const have = chatBoards(home.kb, home), old = oldBoards(dir);
  const keep = new Set<string>();
  for (const [key, text] of Object.entries(boards)) {
    const board = parse(text);
    if (!board) continue;
    keep.add(board.id);
    const next = stableJson({ ...board, item: home.key });
    const cur = have.get(board.id);
    const stem = stemOf(key);
    let path = cur && isOwnName(basename(cur.path), stem) ? cur.path : undefined;
    for (let k = 1; !path; k++) {
      const p = join(into, k === 1 ? `${stem}.json` : `${stem} (${k}).json`);
      if (!existsSync(p)) path = p;
    }
    if (cur?.path === path && cur.text === next) continue;
    mkdirSync(into, { recursive: true });
    writeFileSync(`${path}.tmp`, next);
    renameSync(`${path}.tmp`, path);
    if (cur && cur.path !== path) rmSync(cur.path, { force: true });
  }
  for (const [id, b] of have) if (!keep.has(id)) rmSync(b.path, { force: true });
  // Boards in the old place are in chat/ now (or were deleted from the design): the old files go, the folder when empty.
  for (const b of old.values()) rmSync(b.path, { force: true });
  try {
    if (old.size && !readdirSync(join(dir, "whiteboards")).length) rmdirSync(join(dir, "whiteboards"));
  } catch {
    /* gone */
  }
}

/**
 * Q0031: write the cell's boards into its whiteboard view (`qixi-whiteboard` v2, the provenance a file had kept). Both
 * apps edit one cell's boards, so (batch 35 fix W 2) each board is compared three ways, the design's copy, what this
 * server last read or wrote, and the file now:
 *  - the design didn't change it: not written (Niulang may have changed or removed it since; a removed one stays gone);
 *  - the design changed it and the file is still as read: written;
 *  - both changed it: the file is left as it is and the design's version is written beside it as a copy, a new id and
 *    the name "<name> (2)" (later saves of that board go to the same copy while it is as written); nothing is lost;
 *  - no longer in the design: removed only if this server had read it and the file is still as read.
 * A board this server has no record of (no open read before) is written as before. A view folder (or `views`) that is a
 * symbolic link or not a folder is left whole: no board is written or removed there (fix W 3).
 */
function writeViewBoards(dir: string, view: string, boards: FileMap): void {
  if (!viewFolderSafe(view)) {
    console.warn(`zhinu: ${view} (or its views folder) is a symbolic link or not a folder; the cell's whiteboards weren't saved there`);
    return;
  }
  const have = viewBoards(view), old = oldBoards(dir);
  const known = seen.get(view) ?? new Map<string, string>();
  const onDisk = seenOnDisk.get(view) ?? new Map<string, string>();
  const fork = forks.get(view) ?? new Map<string, { id: string; name: string }>();
  const keep = new Set<string>();
  const taken = new Set(files(view));
  const names = new Set([...have.values()].map((b) => b.board.name.toLowerCase()));
  const fileForm = (text: string) => asDesign(cellWhiteboardOf(JSON.parse(text))!.board);
  for (const [key, text] of Object.entries(boards)) {
    const board = parse(text);
    if (!board) continue;
    keep.add(board.id);
    const { item: _item, ...plain } = board;
    const design = asDesign(plain);
    if (known.has(board.id) && known.get(board.id) === design) {
      // Unchanged here: never over someone else's newer edit, never back over their removal.
      const f = fork.get(board.id);
      if (f) keep.add(f.id);
      continue;
    }
    let cur = have.get(board.id);
    let target: Record<string, unknown> & { id: string; name: string } = plain;
    let stem = stemOf(key);
    const base = onDisk.get(board.id);
    const theirs = cur ? asDesign(cur.board) : undefined;
    const clash = known.has(board.id) && (cur ? theirs !== base : false);
    if (clash) {
      // Both changed it: theirs stays; ours goes to (or stays in) a copy.
      const f = fork.get(board.id);
      const copy = f ? have.get(f.id) : undefined;
      if (f && (!copy || asDesign(copy.board) === onDisk.get(f.id))) {
        target = { ...plain, id: f.id, name: f.name };
        cur = copy;
      } else {
        let k = 2;
        while (names.has(`${plain.name} (${k})`.toLowerCase())) k++;
        const name = `${plain.name} (${k})`;
        const id = `wb-${randomUUID().slice(0, 8)}`;
        fork.set(board.id, { id, name });
        target = { ...plain, id, name };
        cur = undefined;
      }
      stem = whiteboardStem(target.name);
      names.add(target.name.toLowerCase());
      keep.add(target.id);
    }
    let path = cur && isOwnName(basename(cur.path), stem) ? cur.path : undefined;
    for (let k = 1; !path; k++) {
      const n = k === 1 ? `${stem}.json` : `${stem} (${k}).json`;
      if (!taken.has(n) && !existsSync(join(view, n))) path = join(view, n);
    }
    const next = stableJson(cellWhiteboardFile(target, cur?.provenance));
    onDisk.set(target.id, fileForm(next));
    known.set(board.id, design);
    if (clash) known.set(target.id, design);
    if (cur?.path === path && cur.text === next) continue;
    mkdirSync(view, { recursive: true });
    writeFileSync(`${path}.tmp`, next);
    renameSync(`${path}.tmp`, path);
    taken.add(basename(path));
    if (cur && cur.path !== path) rmSync(cur.path, { force: true });
  }
  for (const [id, b] of have) {
    if (keep.has(id) || !known.has(id)) continue;
    // Changed by the other app since this server read it: left as it is.
    if (asDesign(b.board) !== onDisk.get(id)) continue;
    rmSync(b.path, { force: true });
    known.delete(id);
    onDisk.delete(id);
  }
  seen.set(view, known);
  seenOnDisk.set(view, onDisk);
  forks.set(view, fork);
  for (const b of old.values()) rmSync(b.path, { force: true });
  try {
    if (old.size && !readdirSync(join(dir, "whiteboards")).length) rmdirSync(join(dir, "whiteboards"));
  } catch {
    /* gone */
  }
  // An empty view folder is no view (Q0029): the last board removed takes the folder with it, only when truly empty
  // (fix W 4: a dot file there may be the other app's board being written).
  try {
    if (readdirSync(view).length === 0) rmdirSync(view);
  } catch {
    /* none */
  }
}

/** A board's file stem from its name (as the design names `whiteboards/<stem>.json`). */
const whiteboardStem = (name: string) => stemOf(whiteboardFile(name, new Set()));
