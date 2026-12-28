/**
 * Batch 35 t8's migration (kbSchemaVersion 16 → 17; Qixi Q0031): a whiteboard is a view of a cell, and only that.
 * Boards move from the knowledge base's `chat/whiteboards/` (D0468, Zhinü D0226) into their cell's
 * `views/whiteboard/<name>.json`, in the one board format (`qixi-whiteboard` v2, core kb-ink-protocol.ts).
 *
 * Ben, 2026-12-12: "then let's have whiteboards as views of cells and only that. no global knowledge whiteboard. only
 * global thing is the per user chat drawings"; "1: yes" (made only on purpose; empty auto-made boards to the trash).
 *
 * One step (`V17_STEPS`), with batch 31's crash-safe machinery (cell-layout.ts `runKbStep`, tag "v17"). Each file of
 * `chat/whiteboards/*.json`:
 *   - **empty** (no strokes, no shapes, and no pen ink of its own in `chat/ink/`, place `scratch:<board id>`): to the
 *     Qixi trash (`_kb/local/trash/<id>/`, format `zhinu-trash/1`, restorable from the Trash), never deleted;
 *   - with content and **its cell found** (by the board's `item`: a cell's `<project>/<cell>` key, its id, its folder
 *     name when no other project has one of that name, its title, or a name it had before (a move in an earlier
 *     migration's record)): written to `<cell>/views/whiteboard/<file name>.json` (a name the cell already has gets
 *     " (2)"), and the old file moved to the backups (`_kb/local/backups/kb-v17/chat/whiteboards/`), one group, all or
 *     nothing. The board keeps its id, so its pen ink in `chat/ink/` (by place, Q0024) still finds it.
 *   - with content and **no cell found** (no `item`: the knowledge base's own boards; or an `item` no cell answers to):
 *     **left where it is**, listed in `unmatched` (and by `zhinu kb check`).
 *   Then `chat/whiteboards/` goes if it is empty. A symbolic link or a folder there is never read, followed or moved.
 *
 * A backup folder already there (an earlier run) is never overwritten: this run's gets its own name, by time. Which
 * steps a knowledge base has had is in `kb.json` (`kbV17Steps`); the version is bumped last; the log is
 * `_kb/local/migrations/kb-v17-<time>.json`. Idempotent: a second run finds only the unmatched boards, and leaves them.
 */
import { inFolder, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "./confined-fs.ts";
import { basename, dirname, join } from "node:path";
import { acrossPlaces, cellWhiteboardFile, cellWhiteboardOf, isAcrossFileName, parseInkAcrossFile, whiteboardFileName, whiteboardHasContent } from "@zhinu/core";
import { CHAT_INK_DIR, CHAT_WHITEBOARDS_DIR, KB_BACKUPS_DIR, KB_CONFIG_PATH, KB_MIGRATIONS_DIR, KB_TRASH_DIR, LIBRARY_STEP_KB_VERSION, PROJECTS_DIR, WHITEBOARD_VIEW_DIR, WHITEBOARD_VIEW_KB_VERSION } from "@zhinu/kb";
import { kbStepPending, runKbStep, type StepContext, type V6Move, type V6Step } from "./cell-layout.ts";

const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
const lstat = (p: string) => {
  try {
    return lstatSync(p);
  } catch {
    return undefined;
  }
};
const readText = (p: string) => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return undefined;
  }
};
const readJson = <T>(p: string): T | undefined => {
  const t = readText(p);
  if (t === undefined) return undefined;
  try {
    return JSON.parse(t) as T;
  } catch {
    return undefined;
  }
};
function writeAtomic(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${basename(path)}.qixi-tmp-${process.pid}`);
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}
const entries = (p: string) => {
  try {
    return readdirSync(p).sort();
  } catch {
    return [];
  }
};
const isDir = (p: string) => {
  const st = lstat(p);
  return !!st && !st.isSymbolicLink() && st.isDirectory();
};

export type V17Step = V6Step;

/** Who a trash entry made by this migration says moved the files (fix W 7). */
const MIGRATION_BY = "zhinu kb migrate";

/** Where the moved boards' old files go (nothing is deleted). */
export const V17_BACKUP = `${KB_BACKUPS_DIR}/kb-v17`;

/** A project cell, by everything a board's `item` may name it with. */
interface CellRef {
  /** `projects/<p>/<cell>` */
  rel: string;
  /** `<p>/<cell>` */
  key: string;
  folder: string;
  id?: string;
  title?: string;
}

/** The front matter's `id:` and `title:` of a cell README (plain `key: value` lines; quotes taken off). */
function readmeIds(text: string | undefined): { id?: string; title?: string } {
  if (!text?.startsWith("---")) return {};
  const end = text.indexOf("\n---", 3);
  const head = end < 0 ? "" : text.slice(3, end);
  const val = (k: string) => {
    const m = new RegExp(`^${k}:\\s*(.+?)\\s*$`, "m").exec(head);
    if (!m) return undefined;
    let v = m[1]!;
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    return v || undefined;
  };
  const id = val("id"), title = val("title");
  return { ...(id ? { id } : {}), ...(title ? { title } : {}) };
}

/** Every project cell (`projects/<p>/<cell>/` with a README or a `views/` folder). */
export function projectCells(kb: string): CellRef[] {
  const out: CellRef[] = [];
  const projects = join(kb, PROJECTS_DIR);
  if (!isDir(projects)) return out;
  for (const p of entries(projects)) {
    if (p.startsWith(".") || !isDir(join(projects, p))) continue;
    for (const c of entries(join(projects, p))) {
      const dir = join(projects, p, c);
      if (c.startsWith(".") || !isDir(dir)) continue;
      const readme = readText(join(dir, "README.md"));
      if (readme === undefined && !isDir(join(dir, "views"))) continue;
      out.push({ rel: `${PROJECTS_DIR}/${p}/${c}`, key: `${p}/${c}`, folder: c, ...readmeIds(readme) });
    }
  }
  return out;
}

/**
 * The names cells had before (a former folder name or `<project>/<cell>` key → the cell), from earlier migrations'
 * records (`moved: [{ from, to }]` whose `to` is a cell folder now). A name two cells had is left out.
 */
function formerNames(kb: string, cells: CellRef[]): Map<string, CellRef> {
  const byRel = new Map(cells.map((c) => [c.rel, c]));
  const seen = new Map<string, CellRef | null>();
  const add = (name: string, c: CellRef) => {
    const had = seen.get(name);
    seen.set(name, had === undefined || had === c ? c : null);
  };
  for (const dir of [KB_MIGRATIONS_DIR, "_kb/migrations"]) {
    for (const n of entries(join(kb, dir))) {
      if (!n.endsWith(".json") || n.startsWith(".")) continue;
      const rec = readJson<{ moved?: unknown }>(join(kb, dir, n));
      if (!rec || !Array.isArray(rec.moved)) continue;
      for (const m of rec.moved as { from?: unknown; to?: unknown }[]) {
        if (typeof m?.from !== "string" || typeof m?.to !== "string") continue;
        const c = byRel.get(m.to.replace(/\/+$/, ""));
        if (!c) continue;
        const from = m.from.replace(/\/+$/, "");
        add(basename(from), c);
        const parts = from.split("/");
        if (parts.length >= 2) add(parts.slice(-2).join("/"), c);
      }
    }
  }
  const out = new Map<string, CellRef>();
  for (const [k, c] of seen) if (c) out.set(k, c);
  return out;
}

/** The cell a board's `item` names (see the top of the file), or why none. */
export function findCell(item: string, cells: CellRef[], former: Map<string, CellRef>): { cell?: CellRef; how?: string; why?: string } {
  // A name that is one cell's now and another's before (a cell renamed, another given its old name) is ambiguous: the
  // board is left, and recorded (fix W 6).
  const formerly = former.get(item);
  const one = (list: CellRef[], how: string) =>
    list.length === 1
      ? formerly && formerly !== list[0] ? { why: `"${item}" is ${list[0]!.key}'s ${how} and a name ${formerly.key} had before` } : { cell: list[0]!, how }
      : list.length > 1 ? { why: `${list.length} cells answer to "${item}" (${how})` } : undefined;
  return (
    one(cells.filter((c) => c.key === item), "its project and folder") ??
    one(cells.filter((c) => c.id === item), "its id") ??
    one(cells.filter((c) => c.folder === item), "its folder name") ??
    one(cells.filter((c) => c.title === item), "its title") ??
    (former.has(item) ? { cell: former.get(item)!, how: "a name it had before" } : undefined) ?? { why: `no cell answers to "${item}"` }
  );
}

/**
 * How many pen marks each board has in `chat/ink/` (place `scratch:<id>`; both ink file formats: `marks`, `overlays`;
 * and strokes across places, `across--*.json`, with an anchor on the board).
 */
function boardInk(kb: string): Map<string, number> {
  const out = new Map<string, number>();
  const dir = join(kb, CHAT_INK_DIR);
  for (const n of entries(dir)) {
    if (!n.endsWith(".json") || n.startsWith(".")) continue;
    const st = lstat(join(dir, n));
    if (!st?.isFile() || st.size > 32 * 1024 * 1024) continue;
    if (isAcrossFileName(n)) {
      // A stroke across places (`across--<id>.json`, anchors in several spaces; fix W 5): it counts as the ink of each
      // board one of its anchors is on (place `scratch:<board id>`).
      const a = parseInkAcrossFile(readText(join(dir, n)) ?? "");
      if (!a) continue;
      for (const place of acrossPlaces(a)) if (place.startsWith("scratch:")) out.set(place.slice("scratch:".length), (out.get(place.slice("scratch:".length)) ?? 0) + 1);
      continue;
    }
    const f = readJson<{ space?: unknown; marks?: unknown; overlays?: unknown }>(join(dir, n));
    if (!f || typeof f.space !== "string" || !f.space.startsWith("scratch:")) continue;
    const id = f.space.slice("scratch:".length);
    const k = (Array.isArray(f.marks) ? f.marks.length : 0) + (Array.isArray(f.overlays) ? f.overlays.length : 0);
    out.set(id, (out.get(id) ?? 0) + k);
  }
  return out;
}

/** Where each board went (the report's list; also written to the migration's record). */
export interface BoardMove {
  file: string;
  name: string;
  item?: string;
  to: "cell" | "trash" | "left";
  /** The new file (cell), the trash entry (trash). */
  at?: string;
  why: string;
}

/** Q0031: each board of `chat/whiteboards/` into its cell's whiteboard view (see the top of the file). */
export function whiteboardViewStep(report: BoardMove[] = []): V17Step {
  return {
    id: "whiteboard-view",
    decisions: ["Q0031", "D0468", "D0142", "D0348", "D0453"],
    plan(ctx: StepContext) {
      const dirRel = CHAT_WHITEBOARDS_DIR;
      const dst = lstat(join(ctx.kb, dirRel));
      if (!dst) return;
      if (dst.isSymbolicLink() || !dst.isDirectory()) {
        ctx.note(`${dirRel} is a symbolic link or not a folder; left as it is`);
        return;
      }
      const backups = lstat(join(ctx.kb, V17_BACKUP)) ? `${V17_BACKUP}-${ctx.now.replace(/[:.]/g, "-")}` : V17_BACKUP;
      const cells = projectCells(ctx.kb);
      const former = formerNames(ctx.kb, cells);
      const ink = boardInk(ctx.kb);
      const empty: { rel: string; name: string; item?: string }[] = [];
      for (const n of entries(join(ctx.kb, dirRel))) {
        if (n.startsWith(".")) continue;
        const rel = `${dirRel}/${n}`;
        const st = lstat(join(ctx.kb, rel));
        if (!st || st.isSymbolicLink() || !st.isFile() || !n.endsWith(".json")) {
          ctx.note(`${rel} isn't a whiteboard file; left where it is`);
          continue;
        }
        const text = readText(join(ctx.kb, rel));
        let raw: unknown;
        try {
          raw = JSON.parse(text ?? "");
        } catch {
          ctx.note(`${rel} can't be read as JSON; left where it is`);
          report.push({ file: rel, name: n, to: "left", why: "can't be read as JSON" });
          continue;
        }
        const b = cellWhiteboardOf(raw);
        if (!b) {
          ctx.note(`${rel} isn't a whiteboard this version reads; left where it is`);
          report.push({ file: rel, name: n, to: "left", why: "not a whiteboard this version reads" });
          continue;
        }
        const item = typeof (raw as { item?: unknown }).item === "string" ? ((raw as { item: string }).item) : undefined;
        const marks = ink.get(b.board.id) ?? 0;
        if (!whiteboardHasContent(b.board) && !marks) {
          empty.push({ rel, name: b.board.name, ...(item ? { item } : {}) });
          continue;
        }
        const found = item ? findCell(item, cells, former) : { why: "it names no cell (a knowledge base whiteboard)" };
        if (!found.cell) {
          ctx.note(`unmatched: ${rel} ("${b.board.name}"): ${found.why}; left where it is`);
          report.push({ file: rel, name: b.board.name, ...(item ? { item } : {}), to: "left", why: found.why ?? "no cell" });
          continue;
        }
        const view = `${found.cell.rel}/${WHITEBOARD_VIEW_DIR}`;
        // `<cell>/views` and `<cell>/views/whiteboard` each missing or a real folder, never a link (fix W 3).
        const unsafe = [`${found.cell.rel}/views`, view].some((p) => {
          const st = lstat(join(ctx.kb, p));
          return !!st && (st.isSymbolicLink() || !st.isDirectory());
        });
        if (unsafe) {
          ctx.note(`unmatched: ${rel}: ${view} (or its views folder) is a symbolic link or not a folder; left where it is`);
          report.push({ file: rel, name: b.board.name, ...(item ? { item } : {}), to: "left", why: `${view} isn't a folder` });
          continue;
        }
        const stem = whiteboardFileName(b.board.name);
        let target = "";
        for (let k = 1; !target; k++) {
          const t = `${view}/${k === 1 ? stem : `${stem} (${k})`}.json`;
          if (!lstat(join(ctx.kb, t)) && !ctx.planned(t)) target = t;
        }
        const backup = `${backups}/${rel}`;
        if (lstat(join(ctx.kb, backup)) || ctx.planned(backup)) {
          ctx.note(`${rel}: its backup ${backup} is already there; left where it is`);
          report.push({ file: rel, name: b.board.name, ...(item ? { item } : {}), to: "left", why: "its backup is already there" });
          continue;
        }
        ctx.group(`whiteboard ${rel}`);
        ctx.move(rel, backup);
        ctx.write(target, json(cellWhiteboardFile(b.board, b.provenance)), undefined);
        ctx.group(undefined);
        const why = `${found.cell.key} by ${found.how}${marks ? `; ${marks} pen mark(s) in ${CHAT_INK_DIR}/ stay there (by place)` : ""}`;
        ctx.note(`${rel} → ${target} (${why}; old file in ${backups}/)`);
        report.push({ file: rel, name: b.board.name, ...(item ? { item } : {}), to: "cell", at: target, why });
      }
      if (empty.length) {
        const base = `${ctx.now.replace(/[:.]/g, "-")}-kb-v17-whiteboards`;
        let id = base;
        for (let i = 2; lstat(join(ctx.kb, KB_TRASH_DIR, id)) || ctx.planned(`${KB_TRASH_DIR}/${id}/entry.json`); i++) id = `${base}-${i}`;
        const paths = empty.map((e) => e.rel);
        const bytes = paths.reduce((s, p) => s + (lstat(join(ctx.kb, p))?.size ?? 0), 0);
        const entry = {
          // Made by the migration, not by a person (fix W 7): `by` names it whoever ran it; `origin` stays "human" as the
          // trash format has only human / ai (v16's entries the same), and `why` says who ran it.
          format: "zhinu-trash/1", id, paths, at: ctx.now, by: MIGRATION_BY, origin: "human",
          why: `Empty whiteboards (no strokes, shapes or pen ink), made when a window opened, not on purpose: moved by zhinu kb migrate, the kbSchemaVersion 17 migration (Qixi Q0031), not by a person${ctx.by !== MIGRATION_BY ? ` (run by ${ctx.by})` : ""}`,
          derived: false, bytes,
        };
        ctx.group("empty whiteboards");
        for (const p of paths) ctx.move(p, `${KB_TRASH_DIR}/${id}/files/${p}`);
        ctx.write(`${KB_TRASH_DIR}/${id}/entry.json`, json(entry), undefined);
        ctx.group(undefined);
        ctx.note(`${empty.length} empty whiteboard(s) to the trash (${KB_TRASH_DIR}/${id}): ${paths.map((p) => basename(p)).join(", ")}`);
        for (const e of empty) report.push({ file: e.rel, name: e.name, ...(e.item ? { item: e.item } : {}), to: "trash", at: `${KB_TRASH_DIR}/${id}`, why: "empty" });
      }
      ctx.prune(dirRel);
    },
  };
}

export const V17_STEPS: V17Step[] = [whiteboardViewStep()];

export interface KbV17Migration {
  already: boolean;
  from: number;
  to: number;
  steps: { id: string; moves: number; edits: number; notes: string[]; left: string[]; resumed?: boolean }[];
  moved: V6Move[];
  rewritten: string[];
  notes: string[];
  left: string[];
  /** Where each board went (this run's plan). */
  boards: BoardMove[];
  record?: string;
}

/** Where each board of a plan cut short went (from its moves and writes; for the record of the run that finishes it). */
function replayedBoards(plan: { moves?: V6Move[]; edits?: { rel: string; text: string; group?: string }[] }): BoardMove[] {
  const out: BoardMove[] = [];
  for (const m of plan.moves ?? []) {
    if (!m.from.startsWith(`${CHAT_WHITEBOARDS_DIR}/`)) continue;
    const stem = basename(m.from).replace(/\.json$/, "");
    if (m.to.startsWith(`${KB_TRASH_DIR}/`)) {
      out.push({ file: m.from, name: stem, to: "trash", at: m.to.slice(0, m.to.indexOf("/files/")), why: "empty (finished from a run cut short)" });
      continue;
    }
    const e = (plan.edits ?? []).find((x) => x.group !== undefined && x.group === m.group && x.rel.includes(`/${WHITEBOARD_VIEW_DIR}/`));
    if (!e) continue;
    let name = stem;
    try {
      name = cellWhiteboardOf(JSON.parse(e.text))?.board.name ?? stem;
    } catch {
      /* the file name, then */
    }
    out.push({ file: m.from, name, to: "cell", at: e.rel, why: "finished from a run cut short" });
  }
  return out;
}

/**
 * Bring a knowledge base at kbSchemaVersion 16 to 17 (see the top of this file). `dryRun`: the plan only. Tests:
 * `_crashAfter` stops as a crash would after that many moves / writes.
 */
function migrateKbV17In(kb: string, opts: { dryRun?: boolean; now?: string; by?: string; _crashAfter?: number } = {}): KbV17Migration {
  const cfgPath = join(kb, KB_CONFIG_PATH);
  const cfg = readJson<Record<string, unknown>>(cfgPath);
  const from = Number(cfg?.kbSchemaVersion ?? 1);
  const base: KbV17Migration = { already: true, from, to: from, steps: [], moved: [], rewritten: [], notes: [], left: [], boards: [] };
  // Not a knowledge base, or one not yet at v1's (that migration runs first).
  if (!cfg || from < LIBRARY_STEP_KB_VERSION) return base;
  const boards: BoardMove[] = [];
  const all = [whiteboardViewStep(boards)];
  const recorded = Array.isArray(cfg.kbV17Steps) ? (cfg.kbV17Steps as unknown[]).filter((x): x is string => typeof x === "string") : undefined;
  // A knowledge base made at 17 or later never had boards in chat/whiteboards/ written by this code: nothing to do.
  const had = new Set(from >= WHITEBOARD_VIEW_KB_VERSION ? recorded ?? all.map((s) => s.id) : []);
  const todo = all.filter((s) => !had.has(s.id) || kbStepPending(kb, s.id, "v17"));
  if (from >= WHITEBOARD_VIEW_KB_VERSION && !todo.length) return base;
  const now = opts.now ?? new Date().toISOString();
  const by = opts.by ?? "zhinu kb migrate";
  let n = 0;
  const crash = opts._crashAfter === undefined ? undefined : () => {
    if (n++ >= opts._crashAfter!) throw new Error(`kb v17 migration cut short after ${opts._crashAfter} step(s) (test)`);
  };
  const out: KbV17Migration = { already: false, from, to: Math.max(from, WHITEBOARD_VIEW_KB_VERSION), steps: [], moved: [], rewritten: [], notes: [], left: [], boards };
  for (const step of todo) {
    // A run cut short is finished first (runKbStep replays its plan): its boards go in the record too (fix W 7).
    const pending = opts.dryRun ? undefined : readJson<{ moves?: V6Move[]; edits?: { rel: string; text: string; group?: string }[] }>(join(kb, KB_MIGRATIONS_DIR, `.v17-${step.id}-pending.json`));
    if (pending) boards.push(...replayedBoards(pending));
    const r = runKbStep(kb, step, now, by, !!opts.dryRun, crash, "v17");
    out.steps.push({ id: step.id, moves: r.moves.length, edits: r.edits.length, notes: r.notes, left: r.left, ...(r.resumed ? { resumed: true } : {}) });
    out.moved.push(...r.moves);
    out.rewritten.push(...r.edits);
    out.notes.push(...r.notes.map((x) => `${step.id}: ${x}`));
    out.left.push(...r.left.map((x) => `${step.id}: ${x}`));
  }
  if (opts.dryRun) return out;
  const record = `${KB_MIGRATIONS_DIR}/kb-v17-${now.replace(/[:.]/g, "-")}.json`;
  writeAtomic(join(kb, record), json({ kind: "migration", migration: "kb-v17", decisions: [...new Set(todo.flatMap((s) => s.decisions))], from, to: out.to, at: now, by, steps: out.steps, moved: out.moved, rewritten: [...new Set(out.rewritten)].sort(), notes: out.notes, left: out.left, boards }));
  const cur = readJson<Record<string, unknown>>(cfgPath) ?? cfg;
  const steps = [...new Set([...had, ...todo.map((t) => t.id)])];
  writeAtomic(cfgPath, json({ ...cur, kbSchemaVersion: Math.max(Number(cur.kbSchemaVersion ?? 1), out.to), kbV17Steps: steps }));
  return { ...out, record };
}

/**
 * Boards still in `chat/whiteboards/` (a migration found no cell for them): for `zhinu kb check` and the migration's
 * report. Names only; reads nothing but the folder.
 */
export function leftoverWhiteboards(kb: string): string[] {
  return entries(join(kb, CHAT_WHITEBOARDS_DIR)).filter((n) => n.endsWith(".json") && !n.startsWith(".")).map((n) => `${CHAT_WHITEBOARDS_DIR}/${n}`);
}

/** `zhinu kb check`'s finding for each board still in `chat/whiteboards/` at kbSchemaVersion 17 (Qixi Q0031). */
export function leftoverWhiteboardFindings(kb: string): { severity: "warning"; code: "whiteboard-outside-cell"; path: string; message: string }[] {
  const cfg = readJson<{ kbSchemaVersion?: unknown }>(join(kb, KB_CONFIG_PATH));
  if (Number(cfg?.kbSchemaVersion ?? 1) < WHITEBOARD_VIEW_KB_VERSION) return [];
  return leftoverWhiteboards(kb).map((path) => ({
    severity: "warning" as const,
    code: "whiteboard-outside-cell" as const,
    path,
    message: "a whiteboard outside a cell: a whiteboard is a view of a cell (Qixi Q0031), and the kbSchemaVersion 17 migration found no cell this one names; move it into a cell's views/whiteboard/ (or to the trash) by hand",
  }));
}

/** Held to its folder: a path a file made up can't lead out of it (confined-fs.ts). */
export function migrateKbV17(...a: Parameters<typeof migrateKbV17In>): ReturnType<typeof migrateKbV17In> {
  return inFolder(a[0], () => migrateKbV17In(...a));
}
