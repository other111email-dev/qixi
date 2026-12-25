/**
 * Batch 33 m2's migration (kbSchemaVersion 11 → 12; Qixi Q0024): where ink and review comments live.
 *
 * Steps (`V12_STEPS`), each with batch 31's crash-safe machinery (cell-layout.ts `runKbStep`, tag "v12": the step's
 * whole plan goes to `_kb/local/migrations/.v12-<step>-pending.json` first; a run that finds one finishes it first):
 *   1. `cell-ink`  (M, m2)  every cell's `views/schematic/overlays.json`: its ink (kind `ink`) → one file per place
 *                           (core cell-ink.ts's shape): a cell in a project → `chat/ink/<project>_<cell>--<place>.json`
 *                           naming the cell (`item`: `<project>/<cell>`, M review fix 1: two projects' cells of one
 *                           folder name never share a file), as a save does (server cell-ink-files.ts); any other cell (a library's)
 *                           → its own `views/schematic/ink/<place>.json`. What else overlays.json holds stays in it.
 *                           Finishes D0460 point 5 (D0468 did the whiteboards).
 *   2. `comments-knowledge`  every cell's `views/schematic/comments.json` (D0056) → `question` / `reply` nodes in
 *                           the view's `knowledge/knowledge.jsonl`, with each comment's provenance from its `prov`
 *                           line in `schematic.jsonl` (a node already there by that id is kept as it is).
 *
 * **A backup first, nothing deleted:** every file changed or emptied goes (as it was) to `_kb/local/backups/kb-v12/<its
 * path>` in the same plan: an old `comments.json` or an `overlays.json` with only ink is moved there, an `overlays.json`
 * or `knowledge.jsonl` that is rewritten is copied there first. Symbolic links are never read or followed. Which steps
 * a knowledge base has had is in `kb.json` (`kbV12Steps`); the version is bumped last; the log is
 * `_kb/local/migrations/kb-v12-<time>.json`. Idempotent: a second run finds nothing to do.
 */
import { inFolder, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "./confined-fs.ts";
import { basename, dirname, join } from "node:path";
import { aboutOfAnchor, type ChatCell, cellInkFileName, cellInkSpace, cellInkText, chatInkFileName, commentNode, type Comment, isCellInk, isChatCellItem, type Overlay, parseCellInk } from "@zhinu/core";
import { CHAT_INK_DIR, DATASHEET_VIEW_KB_VERSION, INK_COMMENTS_KB_VERSION, KB_BACKUPS_DIR, KB_CONFIG_PATH, KB_MIGRATIONS_DIR, PROJECTS_DIR, readKnowledgeFile, writeKnowledgeFile, type KnowledgeNode } from "@zhinu/kb";
import { cellFolders, kbStepPending, runKbStep, type StepContext, type V6Move, type V6Step } from "./cell-layout.ts";

const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
const lstat = (p: string) => {
  try {
    return lstatSync(p);
  } catch {
    return undefined;
  }
};
const isFile = (p: string) => !!lstat(p)?.isFile();
const isLink = (p: string) => !!lstat(p)?.isSymbolicLink();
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
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
function writeAtomic(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${basename(path)}.qixi-tmp-${process.pid}`);
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}
const stableJson = (v: unknown): string => {
  const sort = (x: unknown): unknown => (Array.isArray(x) ? x.map(sort) : isObj(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sort(x[k])])) : x);
  return `${JSON.stringify(sort(v), null, 2)}\n`;
};

export type V12Step = V6Step;

/** Where the old files go (nothing is deleted). */
export const V12_BACKUP = `${KB_BACKUPS_DIR}/kb-v12`;
const SCHEMATIC_VIEW = "views/schematic";

/** A copy of a file as it is now into the backups, in the step's plan (before it is rewritten). */
function backup(ctx: StepContext, rel: string) {
  const to = `${V12_BACKUP}/${rel}`;
  const text = readText(join(ctx.kb, rel));
  if (text === undefined || ctx.planned(to)) return;
  ctx.write(to, text, readText(join(ctx.kb, to)));
}

/** A cell's schematic view folder, when it is a real folder (not a link) inside the cell. */
function viewOf(kb: string, cell: string): string | undefined {
  const v = `${cell}/${SCHEMATIC_VIEW}`;
  if (isLink(join(kb, cell, "views")) || isLink(join(kb, v))) return undefined;
  return lstat(join(kb, v))?.isDirectory() ? v : undefined;
}

/** M (m2, Q0024): a cell's ink out of overlays.json, one file per place. */
export const cellInkStep: V12Step = {
  id: "cell-ink",
  decisions: ["Q0024", "D0460", "D0468"],
  plan(ctx: StepContext) {
    const { kb } = ctx;
    const cells = cellFolders(kb);
    const projectNames = cells.filter((c) => c.startsWith(`${PROJECTS_DIR}/`)).map((c) => basename(c));
    for (const cell of cells) {
      const view = viewOf(kb, cell);
      if (!view) continue;
      const rel = `${view}/overlays.json`;
      if (isLink(join(kb, rel))) {
        ctx.note(`${rel} is a symbolic link: left as it is`);
        continue;
      }
      if (!isFile(join(kb, rel))) continue;
      const text = readText(join(kb, rel))!;
      const all = readJson<unknown>(join(kb, rel));
      if (!isObj(all)) {
        ctx.note(`${rel}: not an overlay file; left as it is`);
        continue;
      }
      const rest: Record<string, unknown> = {};
      const byPlace = new Map<string, Overlay[]>();
      for (const [id, o] of Object.entries(all)) {
        const ov = o as Overlay;
        if (isObj(o) && isCellInk({ ...ov, lifetime: ov.lifetime ?? "persisted" } as Overlay)) {
          const k = cellInkSpace(ov);
          (byPlace.get(k) ?? byPlace.set(k, []).get(k)!).push(ov);
        } else rest[id] = o;
      }
      if (!byPlace.size) continue;
      // All or nothing per cell (M review fix 6): overlays.json never goes to the backups while its ink's file was refused.
      ctx.group(rel);
      const inProject = cell.startsWith(`${PROJECTS_DIR}/`);
      const name = basename(cell);
      const who: ChatCell = { key: cell.slice(PROJECTS_DIR.length + 1), name, unique: projectNames.filter((n) => n === name).length <= 1 };
      for (const [space, list] of byPlace) {
        // A project cell's ink → chat/ink/ naming the cell; another cell's → its own view's ink/.
        const base = inProject ? `${CHAT_INK_DIR}/${chatInkFileName(who.key, space)}` : `${view}/ink/${cellInkFileName(space)}`;
        let target = base;
        let merged = list;
        for (let k = 2; ; k++) {
          const abs = join(kb, target);
          if (!lstat(abs) && !ctx.planned(target)) break; // free
          const cur = !isLink(abs) && isFile(abs) ? parseCellInk(readText(abs) ?? "") : undefined;
          // The same cell's file for this place (a save or an earlier run made it): merged, what is there wins.
          if (cur && cur.space === space && (inProject ? isChatCellItem(cur.item, who) : !cur.item)) {
            const have = new Set(cur.overlays.map((o) => o.uuid));
            const extra = list.filter((o) => !have.has(o.uuid));
            merged = extra.length ? [...cur.overlays, ...extra] : [];
            if (extra.length) backup(ctx, target);
            break;
          }
          target = base.replace(/\.json$/, ` (${k}).json`);
        }
        if (merged.length) {
          const before = isFile(join(kb, target)) ? readText(join(kb, target)) : undefined;
          ctx.write(target, cellInkText(space, merged, inProject ? who.key : undefined), before);
        }
        ctx.note(`${rel}: ${list.length} ink overlay(s) on ${space} → ${target}`);
      }
      if (Object.keys(rest).length) {
        backup(ctx, rel);
        ctx.write(rel, stableJson(rest), text);
      } else ctx.move(rel, `${V12_BACKUP}/${rel}`);
      ctx.group(undefined);
    }
  },
};

/** Each id's provenance line in a schematic.jsonl (`{ id, kind: "prov", prov }`). */
function provLines(text: string | undefined): Map<string, Record<string, unknown>> {
  const out = new Map<string, Record<string, unknown>>();
  for (const l of (text ?? "").split("\n")) {
    if (!l.includes('"prov"')) continue;
    try {
      const o = JSON.parse(l) as Record<string, unknown>;
      if (typeof o.id === "string" && isObj(o.prov) && !out.has(o.id)) out.set(o.id, o.prov);
    } catch {
      /* not a line */
    }
  }
  return out;
}

/** M (m2, Q0024): comments.json → question / reply nodes in the view's knowledge.jsonl. */
export const commentsKnowledgeStep: V12Step = {
  id: "comments-knowledge",
  decisions: ["Q0024", "D0056", "Q0012"],
  plan(ctx: StepContext) {
    const { kb } = ctx;
    for (const cell of cellFolders(kb)) {
      const view = viewOf(kb, cell);
      if (!view) continue;
      const rel = `${view}/comments.json`;
      if (isLink(join(kb, rel))) {
        ctx.note(`${rel} is a symbolic link: left as it is`);
        continue;
      }
      if (!isFile(join(kb, rel))) continue;
      const all = readJson<unknown>(join(kb, rel));
      if (!isObj(all)) {
        ctx.note(`${rel}: not a comment file; left as it is`);
        continue;
      }
      const kRel = `${view}/knowledge/knowledge.jsonl`;
      if (isLink(join(kb, kRel)) || isLink(join(kb, view, "knowledge"))) {
        ctx.note(`${kRel} is a symbolic link: ${rel} left as it is`);
        continue;
      }
      const kText = isFile(join(kb, kRel)) ? readText(join(kb, kRel)) : undefined;
      let file: ReturnType<typeof readKnowledgeFile>;
      try {
        file = kText ? readKnowledgeFile(kText, { fill: false, conflicts: true }) : { header: { kind: "knowledge", schemaVersion: 1 }, nodes: [] };
      } catch (e) {
        ctx.note(`${kRel}: can't be read (${(e as Error).message}); ${rel} left as it is`);
        continue;
      }
      const have = new Set(file.nodes.map((n) => n.id));
      // All or nothing per cell (M review fix 6): comments.json goes to the backups only with knowledge.jsonl written.
      ctx.group(rel);
      const prov = provLines(readText(join(kb, view, "schematic.jsonl")));
      const added: KnowledgeNode[] = [];
      for (const [id, c] of Object.entries(all)) {
        if (!isObj(c) || typeof c.text !== "string") {
          ctx.note(`${rel}: ${id} isn't a comment; left out (it stays in the backup)`);
          continue;
        }
        const comment = { ...c, uuid: typeof c.uuid === "string" ? c.uuid : id } as Comment;
        if (have.has(comment.uuid)) continue;
        const node = commentNode(comment, comment.replyTo ? undefined : aboutOfAnchor(undefined, comment.anchor));
        const p = prov.get(comment.uuid);
        added.push(p ? ({ ...node, prov: p } as KnowledgeNode) : node);
        have.add(comment.uuid);
      }
      if (added.length) {
        if (kText !== undefined) backup(ctx, kRel);
        const { kind: _k, schemaVersion: _v, ...header } = file.header;
        ctx.write(kRel, writeKnowledgeFile([...file.nodes, ...added], header), kText);
      }
      ctx.move(rel, `${V12_BACKUP}/${rel}`);
      ctx.group(undefined);
      ctx.note(`${rel}: ${added.length} comment(s) → ${kRel}`);
    }
  },
};

/** Batch 33's v12 steps, in order. */
export const V12_STEPS: V12Step[] = [
  cellInkStep, // M (m2, Q0024): overlays.json's ink → chat/ink/ (or the view's ink/)
  commentsKnowledgeStep, // M (m2, Q0024): comments.json → question / reply knowledge nodes
];

export interface KbV12Migration {
  already: boolean;
  from: number;
  to: number;
  steps: { id: string; moves: number; edits: number; notes: string[]; left: string[]; resumed?: boolean }[];
  moved: V6Move[];
  rewritten: string[];
  notes: string[];
  left: string[];
  record?: string;
}

/**
 * Bring a knowledge base at kbSchemaVersion 11 to 12 (see the top of this file). `dryRun`: the plan only. Tests:
 * `_crashAfter` stops as a crash would after that many moves / writes.
 */
function migrateKbV12In(kb: string, opts: { dryRun?: boolean; now?: string; by?: string; steps?: V12Step[]; _crashAfter?: number } = {}): KbV12Migration {
  const cfgPath = join(kb, KB_CONFIG_PATH);
  const cfg = readJson<Record<string, unknown>>(cfgPath);
  const from = Number(cfg?.kbSchemaVersion ?? 1);
  const base: KbV12Migration = { already: true, from, to: from, steps: [], moved: [], rewritten: [], notes: [], left: [] };
  // Not a knowledge base, or one not yet at m1's (that migration runs first).
  if (!cfg || from < DATASHEET_VIEW_KB_VERSION) return base;
  const all = opts.steps ?? V12_STEPS;
  const recorded = Array.isArray(cfg.kbV12Steps) ? (cfg.kbV12Steps as unknown[]).filter((x): x is string => typeof x === "string") : undefined;
  const had = new Set(from >= INK_COMMENTS_KB_VERSION ? recorded ?? [] : []);
  const todo = all.filter((s) => !had.has(s.id) || kbStepPending(kb, s.id, "v12"));
  if (from >= INK_COMMENTS_KB_VERSION && !todo.length) return base;
  const now = opts.now ?? new Date().toISOString();
  const by = opts.by ?? "zhinu kb migrate";
  let n = 0;
  const crash = opts._crashAfter === undefined ? undefined : () => {
    if (n++ >= opts._crashAfter!) throw new Error(`kb v12 migration cut short after ${opts._crashAfter} step(s) (test)`);
  };
  const out: KbV12Migration = { already: false, from, to: Math.max(from, INK_COMMENTS_KB_VERSION), steps: [], moved: [], rewritten: [], notes: [], left: [] };
  for (const step of todo) {
    const r = runKbStep(kb, step, now, by, !!opts.dryRun, crash, "v12");
    out.steps.push({ id: step.id, moves: r.moves.length, edits: r.edits.length, notes: r.notes, left: r.left, ...(r.resumed ? { resumed: true } : {}) });
    out.moved.push(...r.moves);
    out.rewritten.push(...r.edits);
    out.notes.push(...r.notes.map((x) => `${step.id}: ${x}`));
    out.left.push(...r.left.map((x) => `${step.id}: ${x}`));
  }
  if (opts.dryRun) return out;
  const record = `${KB_MIGRATIONS_DIR}/kb-v12-${now.replace(/[:.]/g, "-")}.json`;
  writeAtomic(join(kb, record), json({ kind: "migration", migration: "kb-v12", decisions: [...new Set(todo.flatMap((s) => s.decisions))], from, to: out.to, at: now, by, steps: out.steps, moved: out.moved, rewritten: [...new Set(out.rewritten)].sort(), notes: out.notes, left: out.left }));
  const cur = readJson<Record<string, unknown>>(cfgPath) ?? cfg;
  const steps = [...new Set([...had, ...todo.map((t) => t.id)])];
  writeAtomic(cfgPath, json({ ...cur, kbSchemaVersion: Math.max(Number(cur.kbSchemaVersion ?? 1), out.to), kbV12Steps: steps }));
  return { ...out, record };
}

/** Held to its folder: a path a file made up can't lead out of it (confined-fs.ts). */
export function migrateKbV12(...a: Parameters<typeof migrateKbV12In>): ReturnType<typeof migrateKbV12In> {
  return inFolder(a[0], () => migrateKbV12In(...a));
}
