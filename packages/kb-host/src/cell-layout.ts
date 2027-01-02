/**
 * Batch 27 night A's migration (kbSchemaVersion 5 → 6; Qixi Q0005, Q0006, Q0008): the top folder ready for a team,
 * one generalised cell, the cell layout. Files move as they are; only `cell.json` / `_project.json` /
 * `hardware/source.json` fold into README front matter (their contents change in night B, e16–e19).
 *
 * Steps, in order (each its own crash-safe plan; P and L add theirs to `V6_STEPS`):
 *   1. `kb-local`      `_kb/{index,metrics,backups,trash,migrations}` → `_kb/local/` (`technologies-seeded.json` stays shared);
 *                      leftover `*.before-*` / `*.from-*` copies anywhere → `_kb/local/backups/<their path>`.
 *   2. `project-slugs` project folders become slugs (`test LED` → `test-led`); paths naming them follow.
 *   3. `cells`         every cell to the e11 layout (`legacyCellTarget`): `hardware/` → `views/schematic|spice|layout`,
 *                      `mechanical/` → `views/3d|assembly`, the design's knowledge → `views/schematic/knowledge/`;
 *                      `cell.json` (+ `README.md`, `source.json`) → `README.md` front matter, `cellKind` dropped when
 *                      the views agree (else kept, logged), `children` dropped when the inside view says the same
 *                      (else kept, logged), machine paths → `_kb/local/cells.json`. Cells in `libraries/` too.
 *   4. `units`         `production/units/<serial>` → `<cell>/production/units/<serial>` (the unit's design / item);
 *                      a unit whose cell isn't found stays, logged. Paths naming a moved unit follow.
 *   5. `projects`      `_project.json` → the project's `README.md` (front matter), `main` = the top cell (e8's rule).
 *   (L, Q0009 / Q0010) `libraries` (library format v4 → v5, real-parts → parts) and `technologies` (`<id>.tech.json` →
 *                      `<id>/`): packages/kb-host/src/libraries-technologies-v6.ts.
 *   5b. `cell-ids`     (Q0007, group P) duplicate cell ids logged; system blocks linking a cell by folder get its id.
 *   6. `top`           `.gitignore`, the AGENTS.md / READMEs Zhinü wrote (only its own part), `_kb/ownership.md` homes.
 *
 * Crash-safe and resumable like D0460's: a step's whole plan (moves, and every written text with a hash of what it was
 * planned from) goes to `_kb/local/migrations/.v6-<step>-pending.json` before anything moves; a run that finds one
 * finishes it first. Nothing is deleted: moves are renames; an old copy goes to `_kb/local/backups/kb-v6/`. The
 * version is bumped last, after every step; the log is `_kb/local/migrations/kb-v6-<time>.json`. A second run does
 * nothing. Old paths are still read for one version (`cellPaths().legacy`, the readers' fallbacks).
 */
import { cellIndex, duplicateCellIds, findCellByRef, uniqueCellId } from "./cell-index.ts";
import { createHash } from "node:crypto";
import { checkPlanned, inFolder, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from "./confined-fs.ts";
import { basename, dirname, join } from "node:path";
import { LOCAL_EXPLORER_ROOTS_FILE, splitMachineRoots } from "@zhinu/kb";
import {
  absolutePathsIn, CELL_LAYOUT_KB_VERSION, CELL_README_SCHEMA_VERSION, cellFacts, cellReadmeText, folderSlug, isLeftoverCopy, KB_BACKUPS_DIR, KB_CONFIG_PATH, KB_LOCAL_CELLS, KB_LOCAL_DIR,
  KB_MIGRATIONS_DIR, LEGACY_CELL_JSON, LEGACY_HARDWARE_DIR, LEGACY_ITEM_JSON, LEGACY_KB_LOCAL, LEGACY_MECHANICAL_DIR, legacyCellTarget, legacyViews, frontMatterText, mergeGitignore, OWNERSHIP_PATH, parseFrontMatter,
  PROJECT_FILE, PROJECTS_DIR, readCellReadme, readProjectReadme, UNITS_DIR, VIEWS_DIR, viewsAgreeWithKind,
  KB_AGENTS_PART, OLD_AGENTS, OLD_PROJECTS_READMES, PROJECTS_README_V6, rewriteOwnershipV6, withZhinuPart,
} from "@zhinu/kb";
import { cellFolders } from "./cell-walk.ts";
export { cellFolders };
import { librariesStep, technologiesStep } from "./libraries-technologies-v6.ts";

// ---------------------------------------------------------------------------------------------------------------------
// Small file helpers (symbolic links are never followed).

const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
const sha = (t: string) => createHash("sha256").update(t).digest("hex");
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
function pruneEmpty(dir: string): void {
  if (!isDir(dir)) return;
  for (const n of entries(dir)) if (isDir(join(dir, n))) pruneEmpty(join(dir, n));
  if (!entries(dir).length) {
    try {
      rmdirSync(dir);
    } catch {
      /* stays */
    }
  }
}
/** Every file under `rel` (relative paths), not following links, dot-files skipped. */
function walkFiles(kb: string, rel: string): string[] {
  const out: string[] = [];
  const walk = (r: string) => {
    for (const n of entries(join(kb, r))) {
      if (n.startsWith(".")) continue;
      const x = r ? `${r}/${n}` : n;
      const st = lstat(join(kb, x));
      if (st?.isDirectory()) walk(x);
      else if (st?.isFile()) out.push(x);
    }
  };
  walk(rel);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Plans: moves and writes, crash-safe.

export interface V6Move {
  from: string;
  to: string;
  /** StepContext.group: done only with the rest of its group (batch 33 M review fixes 5, 6). */
  group?: string;
}
export interface V6Edit {
  rel: string;
  /** Hash of the text it was planned from ("" for a new file). */
  before: string;
  text: string;
  group?: string;
}
interface StepPlan {
  kind: `kb-${string}-step`;
  step: string;
  at: string;
  moves: V6Move[];
  edits: V6Edit[];
  /** Folders to remove when the moves leave them empty. */
  prune: string[];
  notes: string[];
}

/** What a step plans; the runner writes it down, then carries it out. */
export interface StepContext {
  kb: string;
  now: string;
  by: string;
  move(from: string, to: string): void;
  /** Write a file (relative); `before` is the current text (undefined: new). */
  write(rel: string, text: string, before: string | undefined): void;
  prune(rel: string): void;
  note(msg: string): void;
  /** Whether a path is already a target of this step's plan. */
  planned(rel: string): boolean;
  /**
   * Moves and writes planned from here on belong to `id` (undefined: to none) and are all-or-nothing (batch 33 M review
   * fixes 5, 6): before anything is carried out, every write of a group is checked; when one of its files changed since
   * the plan, none of the group's moves or writes is done (it is said in `left`), so e.g. an old file never goes to the
   * backups while the edit that takes its contents was refused.
   */
  group(id: string | undefined): void;
}

export interface V6Step {
  id: string;
  /** The decisions behind it (Q ids, D ids). */
  decisions: string[];
  plan(ctx: StepContext): void;
}

/** A step's plan while it runs; kb-local's beside `_kb/` (it makes `_kb/local/`, so its plan can't be in there). */
const pendingPath = (step: string, tag = "v6") => (step === "kb-local" && tag === "v6" ? "_kb/.v6-kb-local-pending.json" : `${KB_MIGRATIONS_DIR}/.${tag}-${step}-pending.json`);
/** Whether a step's plan is still waiting from an interrupted run (`tag`: "v6" night A, "v7" night B). */
export const kbStepPending = (kb: string, step: string, tag = "v6") => lexists(join(kb, pendingPath(step, tag)));

/** Two paths naming the same file or folder (a case-insensitive filesystem). */
function sameEntry(a: string, b: string): boolean {
  const x = lstat(a), y = lstat(b);
  return !!x && !!y && x.ino === y.ino && x.dev === y.dev && x.ino !== 0;
}

/** Front matter, or undefined when it can't be read (logged by name: one bad file must not stop the migration). */
function frontMatterOf(ctx: Pick<StepContext, "note">, rel: string, text: string): ReturnType<typeof parseFrontMatter> | undefined {
  try {
    return parseFrontMatter(text);
  } catch (e) {
    ctx.note(`${rel}: its front matter can't be read (${(e as Error).message.split("\n")[0]}); skipped, left as it is`);
    return undefined;
  }
}
const quiet = { note: () => {} };
const safeCellReadme = (ctx: Pick<StepContext, "note">, rel: string, text: string) => (frontMatterOf(ctx, rel, text) ? readCellReadme(text) : undefined);
const safeProjectReadme = (ctx: Pick<StepContext, "note">, rel: string, text: string) => (frontMatterOf(ctx, rel, text) ? readProjectReadme(text) : undefined);

function applyStep(kb: string, p: StepPlan, crash?: () => void, tag = "v6"): { left: string[] } {
  const left: string[] = [];
  // Groups (StepContext.group): a write whose file changed since the plan (and isn't already written) holds back its group.
  const held = new Set<string>();
  for (const e of p.edits) {
    if (!e.group || held.has(e.group)) continue;
    const m = p.moves.find((x) => e.rel === x.to || e.rel.startsWith(`${x.to}/`));
    const at = m && lexists(join(kb, m.from)) ? m.from + e.rel.slice(m.to.length) : e.rel;
    const cur = readText(join(kb, at));
    if (cur !== e.text && readText(join(kb, e.rel)) !== e.text && (cur === undefined ? "" : sha(cur)) !== e.before) {
      held.add(e.group);
      left.push(`${e.group} (${e.rel} changed since the plan: nothing of it was moved or rewritten)`);
    }
  }
  for (const m of p.moves) {
    if (m.group && held.has(m.group)) continue;
    const src = join(kb, m.from), dst = join(kb, m.to);
    if (!lexists(src)) continue; // moved already
    if (lexists(dst)) {
      // A case-only rename on a case-insensitive filesystem: dst is src itself. Through a temporary name.
      if (sameEntry(src, dst) && m.from !== m.to) {
        crash?.();
        const tmp = `${src}.v6-rename-${process.pid}`;
        renameSync(src, tmp);
        renameSync(tmp, dst);
        continue;
      }
      left.push(`${m.from} (${m.to} is taken; left where it is)`);
      continue;
    }
    crash?.();
    mkdirSync(dirname(dst), { recursive: true });
    renameSync(src, dst);
  }
  for (const e of p.edits) {
    if (e.group && held.has(e.group)) continue;
    const cur = readText(join(kb, e.rel));
    if (cur === e.text) continue;
    if ((cur === undefined ? "" : sha(cur)) !== e.before) {
      left.push(`${e.rel} (changed since the plan; not rewritten)`);
      continue;
    }
    crash?.();
    writeAtomic(join(kb, e.rel), e.text);
  }
  for (const d of p.prune) pruneEmpty(join(kb, d));
  // Said loudly (M review fix 6): what was left, and where the step's backups are.
  if (left.length) console.warn(`Zhinü: kb ${tag} step ${p.step} left ${left.length} thing(s) as they were (backups under ${KB_BACKUPS_DIR}/, log under ${KB_MIGRATIONS_DIR}/):\n  ${left.join("\n  ")}`);
  try {
    unlinkSync(join(kb, pendingPath(p.step, tag)));
  } catch {
    /* none */
  }
  return { left };
}

/**
 * Run one step crash-safely (its plan written down first, then carried out). `tag` names the night's migration
 * ("v6" night A, "v7" night B, Qixi Q0011): its pending plans are `.<tag>-<step>-pending.json`.
 */
export function runKbStep(kb: string, step: V6Step, now: string, by: string, dryRun: boolean, crash?: () => void, tag = "v6"): { moves: V6Move[]; edits: string[]; notes: string[]; left: string[]; resumed?: boolean } {
  const pending = readJson<StepPlan>(join(kb, pendingPath(step.id, tag)));
  let resumed = false;
  const done: { moves: V6Move[]; edits: string[]; notes: string[]; left: string[] } = { moves: [], edits: [], notes: [], left: [] };
  if (pending?.kind === `kb-${tag}-step` && !dryRun) {
    const r = applyStep(kb, pending, crash, tag);
    done.moves.push(...pending.moves);
    done.edits.push(...pending.edits.map((e) => e.rel));
    done.notes.push(...pending.notes);
    done.left.push(...r.left);
    resumed = true;
  }
  const moves: V6Move[] = [], edits: V6Edit[] = [], prune: string[] = [], notes: string[] = [];
  const targets = new Set<string>();
  let group: string | undefined;
  const ctx: StepContext = {
    kb, now, by,
    move: (from, to) => {
      if (from === to) return;
      checkPlanned(kb, from);
      checkPlanned(kb, to);
      moves.push({ from, to, ...(group ? { group } : {}) });
      targets.add(to);
    },
    write: (rel, text, before) => {
      if (before === text) return;
      checkPlanned(kb, rel);
      const i = edits.findIndex((e) => e.rel === rel);
      const e = { rel, before: before === undefined ? "" : sha(before), text, ...(group ? { group } : {}) };
      if (i >= 0) edits[i] = { ...e, before: edits[i]!.before };
      else edits.push(e);
      targets.add(rel);
    },
    prune: (rel) => prune.push(rel),
    note: (m) => notes.push(m),
    planned: (rel) => targets.has(rel),
    group: (id) => {
      group = id;
    },
  };
  step.plan(ctx);
  // Edits planned on a file that also moves are made at its new place (moves run first).
  for (const e of edits) {
    const m = moves.find((x) => e.rel === x.from || e.rel.startsWith(`${x.from}/`));
    if (m) e.rel = m.to + e.rel.slice(m.from.length);
  }
  if (!moves.length && !edits.length) return { ...done, notes: [...done.notes, ...notes], ...(resumed ? { resumed } : {}) };
  const plan: StepPlan = { kind: `kb-${tag}-step`, step: step.id, at: now, moves, edits, prune, notes };
  if (dryRun) return { moves, edits: edits.map((e) => e.rel), notes, left: [] };
  writeAtomic(join(kb, pendingPath(step.id, tag)), json(plan));
  const r = applyStep(kb, plan, crash, tag);
  return { moves: [...done.moves, ...moves], edits: [...done.edits, ...edits.map((e) => e.rel)], notes: [...done.notes, ...notes], left: [...done.left, ...r.left], ...(resumed ? { resumed } : {}) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Text rewrites for paths that moved.

const NAME_CHAR = /[\w.\-]/;
/** As in a Markdown link; a name that isn't valid text stays as it is. */
export const encoded = (p: string): string => {
  try {
    return encodeURI(p);
  } catch {
    return p;
  }
};
/**
 * Replace whole-segment mentions of `from` paths by `to`, the longest that fits at each place, in one pass: what was put
 * in is never matched again. Same string when nothing matched. A key in `exact` matches only itself, not as a prefix of a
 * longer path (a folder whose files went to different places). `stay`: paths that don't move but may begin like one that
 * does (`amp 2` or `电机座` beside `amp` and `电机`): a mention of one is left whole.
 */
export function rewritePaths(text: string, moves: ReadonlyMap<string, string>, exact: ReadonlySet<string> = new Set(), stay: Iterable<string> = []): string {
  // A Markdown link has a path with its spaces and letters encoded.
  const both = (p: string, q: string): [string, string][] => (encoded(p) === p ? [[p, q]] : [[encoded(p), encoded(q)], [p, q]]);
  const to = new Map([...[...stay].flatMap((p) => both(p, p)), ...[...moves].flatMap(([p, q]) => both(p, q))]);
  // By how they begin, so that a place in the text is compared with few of them.
  const byStart = new Map<string, string[]>();
  for (const from of [...to.keys()].filter(Boolean).sort((a, b) => b.length - a.length || (a < b ? -1 : 1))) {
    const start = /^[^/]*\/?/.exec(from)![0];
    (byStart.get(start) ?? byStart.set(start, []).get(start)!).push(from);
  }
  const hits = (from: string, i: number): boolean => {
    if (!text.startsWith(from, i)) return false;
    const end = i + from.length, next = text[end] ?? "";
    // A full stop that ends a sentence is no part of the name.
    const after = next === "." && !NAME_CHAR.test(text[end + 1] ?? "") ? "" : next;
    return (!after || !NAME_CHAR.test(after)) && !(after === "/" && exact.has(from));
  };
  const found: { at: number; from: string }[] = [];
  for (const [start, keys] of byStart)
    for (let i = text.indexOf(start); i >= 0; i = text.indexOf(start, i + 1)) {
      const before = i > 0 ? text[i - 1]! : "";
      if (before && (NAME_CHAR.test(before) || before === "/")) continue;
      const from = keys.find((k) => hits(k, i));
      if (from) found.push({ at: i, from });
    }
  if (!found.length) return text;
  let out = "", last = 0;
  for (const { at, from } of found.sort((a, b) => a.at - b.at || b.from.length - a.from.length)) {
    if (at < last) continue;
    out += text.slice(last, at) + to.get(from)!;
    last = at + from.length;
  }
  return out + text.slice(last);
}

/** Text files a path rewrite looks into (never the design's sheets: they don't name folders). */
const TEXT_FILE = /\.(md|json|jsonl|txt|yaml|yml)$/i;
function rewriteAll(ctx: StepContext, roots: string[], moves: Map<string, string>, skip: (rel: string) => boolean = () => false, exact: ReadonlySet<string> = new Set()) {
  if (!moves.size) return;
  for (const root of roots)
    for (const f of walkFiles(ctx.kb, root)) {
      if (!TEXT_FILE.test(f) || skip(f) || ctx.planned(f) || f.startsWith(`${KB_LOCAL_DIR}/`) || f.startsWith("_kb/index/") || f.startsWith("_kb/backups/")) continue;
      const st = lstat(join(ctx.kb, f));
      if (!st || st.size > 8 * 1024 * 1024) continue;
      const t = readText(join(ctx.kb, f));
      if (t === undefined) continue;
      const n = rewritePaths(t, moves, exact);
      if (n !== t) ctx.write(f, n, t);
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// The cells.

/** e8's main-cell rule, Ben's explicit choice for his ecc83-pp (two tops; "main: ecc83-in-enclosure"). */
const EXPLICIT_MAIN: Record<string, string> = { "project-ecc83-pp": "ecc83-in-enclosure" };

/** Machine paths in `_kb/local/cells.json`, keyed by cell id. */
type LocalCells = Record<string, Record<string, unknown>>;

/** A cell's identity before v6: its cell.json / item.json, upgraded field names (D0467). */
function legacyCellMeta(kb: string, d: string): Record<string, unknown> | undefined {
  for (const n of [LEGACY_CELL_JSON, LEGACY_ITEM_JSON]) {
    const v = readJson<unknown>(join(kb, d, n));
    if (isObj(v) && (v.kind === "cell" || v.kind === "item")) {
      const { itemKind, ...o } = v;
      return { ...o, kind: "cell", ...(o.cellKind === undefined && itemKind !== undefined ? { cellKind: itemKind } : {}) };
    }
  }
  return undefined;
}

const cellsStep: V6Step = {
  id: "cells",
  decisions: ["Q0006", "Q0008"],
  plan(ctx) {
    const { kb } = ctx;
    const local = readJson<LocalCells>(join(kb, KB_LOCAL_CELLS)) ?? {};
    const localBefore = readText(join(kb, KB_LOCAL_CELLS));
    let localChanged = false;
    const pathMoves = new Map<string, string>();
    const exact = new Set<string>();
    for (const d of cellFolders(kb)) {
      const readmeText = readText(join(kb, d, "README.md"));
      if (readmeText !== undefined && !frontMatterOf(ctx, `${d}/README.md`, readmeText)) continue;
      const files = walkFiles(kb, d).map((f) => f.slice(d.length + 1));
      const design = files.includes(`${LEGACY_HARDWARE_DIR}/project.json`);
      const features = files.includes(`${LEGACY_MECHANICAL_DIR}/features.json`);
      // 1. Files by the e11 table.
      for (const f of files) {
        // One name with a backslash in it (Linux, macOS) isn't the path the table would read: `hardware\\..\\..` leads out.
        if (f.includes("\\")) {
          ctx.note(`${d}/${f}: not moved (a backslash in its name)`);
          continue;
        }
        const to = legacyCellTarget(f, { design, features });
        if (to) {
          ctx.move(`${d}/${f}`, `${d}/${to}`);
          pathMoves.set(`${d}/${f}`, `${d}/${to}`);
        } else if (f.startsWith(`${LEGACY_HARDWARE_DIR}/`) && f !== `${LEGACY_HARDWARE_DIR}/source.json`) ctx.note(`${d}/${f}: not moved (no place in the table)`);
      }
      // Paths naming a moved file follow it; a folder by the table (`hardware/sims` → `views/spice`); the old view folders
      // themselves only as a whole (`item: …/hardware` → `…/views/schematic`), never as a prefix: their files split.
      const folders = new Set<string>();
      for (const f of files) for (let i = f.indexOf("/"); i > 0; i = f.indexOf("/", i + 1)) folders.add(f.slice(0, i));
      for (const f of folders) {
        if (f === LEGACY_HARDWARE_DIR || f === LEGACY_MECHANICAL_DIR || f === "knowledge") continue;
        const to = legacyCellTarget(f, { design, features });
        if (to) pathMoves.set(`${d}/${f}`, `${d}/${to}`);
      }
      if (design) {
        pathMoves.set(`${d}/${LEGACY_HARDWARE_DIR}`, `${d}/${VIEWS_DIR}/schematic`);
        exact.add(`${d}/${LEGACY_HARDWARE_DIR}`);
      }
      ctx.prune(`${d}/${LEGACY_HARDWARE_DIR}`);
      ctx.prune(`${d}/${LEGACY_MECHANICAL_DIR}`);
      ctx.prune(`${d}/knowledge`);
      ctx.prune(`${d}/drawings`);
      // 2. Identity → README front matter.
      const legacy = legacyCellMeta(kb, d);
      const existing = readmeText !== undefined ? readCellReadme(readmeText) : undefined;
      const source = readJson<Record<string, unknown>>(join(kb, d, LEGACY_HARDWARE_DIR, "source.json"));
      if (!legacy && !design && !existing && !source) continue;
      if (existing && !legacy && !source) continue; // migrated already
      const folder = basename(d);
      const views = new Set<string>();
      for (const f of files) {
        const to = legacyCellTarget(f, { design, features }) ?? f;
        const m = /^views\/([^/]+)\//.exec(to);
        if (m && !/^views\/[^/]+\/derived\//.test(to)) views.add(m[1]!);
        else if (m && /^views\/layout\/derived\//.test(to)) views.add("layout");
      }
      if (files.some((f) => f.startsWith(`${LEGACY_HARDWARE_DIR}/layout/`))) views.add("layout");
      const old: Record<string, unknown> = { ...(existing?.meta ?? {}), ...(legacy ?? {}) };
      const { cellKind, children, is: _is, kind: _k, schemaVersion: _s, id, board, ...rest } = old;
      const meta: Record<string, unknown> = { id: typeof id === "string" ? id : folder, kind: "cell", schemaVersion: CELL_README_SCHEMA_VERSION, ...rest };
      if (!meta.title) meta.title = folder;
      const viewList = [...views].sort();
      // cellKind: dropped when the views agree (Q0006); else kept, logged.
      if (typeof cellKind === "string") {
        if (!viewsAgreeWithKind(cellKind, viewList.length ? viewList : legacyViews(design, []))) {
          meta.cellKind = cellKind;
          ctx.note(`${d}: cellKind "${cellKind}" kept: its views (${viewList.join(", ") || "none"}) say "${cellFacts(viewList).kind}"`);
        }
      }
      // children: the inside view says them (assembly instances); kept when they say something else.
      if (Array.isArray(children) && children.length) {
        const asm = readJson<{ instances?: { item?: string; cell?: string }[] }>(join(kb, d, LEGACY_MECHANICAL_DIR, "assembly.json"));
        const count = new Map<string, number>();
        for (const i of asm?.instances ?? []) {
          const c = i.cell ?? i.item;
          if (c) count.set(c, (count.get(c) ?? 0) + 1);
        }
        const listed = children.map((c) => (isObj(c) ? (c.cell ?? c.item) : c));
        // A quantity the instances don't show (two listed, one placed) is something the view doesn't say: kept too.
        const qtyOff = children.filter((c) => isObj(c) && typeof c.qty === "number" && c.qty !== count.get((c.cell ?? c.item) as string));
        if (!listed.every((c) => count.has(c as string)) || qtyOff.length) {
          meta.children = children;
          ctx.note(`${d}: children kept: ${qtyOff.length ? `a quantity differs from its assembly view (${qtyOff.map((c) => `${(c as Record<string, unknown>).cell ?? (c as Record<string, unknown>).item} × ${(c as Record<string, unknown>).qty}`).join(", ")})` : `not all in its assembly view (${listed.join(", ")})`}`);
        }
      }
      // The board file KiCad reads in place: machine paths go to _kb/local (e8: no absolute paths in shared files).
      if (isObj(board)) {
        const abs = absolutePathsIn(board);
        const keep = Object.fromEntries(Object.entries(board).filter(([k]) => !abs.some((a) => a.at === k)));
        if (Object.keys(keep).length) meta.board = keep;
        if (abs.length) {
          local[meta.id as string] = { ...(local[meta.id as string] ?? {}), board: Object.fromEntries(abs.map((a) => [a.at, a.path])) };
          localChanged = true;
        }
      }
      if (source && typeof source.id === "string") {
        meta.importedFrom = { id: source.id, ...(source.linked === false ? { linked: false } : {}) };
        if (typeof source.from === "string") {
          local[meta.id as string] = { ...(local[meta.id as string] ?? {}), importedFrom: source.from };
          localChanged = true;
        }
      }
      for (const a of absolutePathsIn(meta)) ctx.note(`${d}/README.md: a machine path at ${a.at} (${a.path}) stays: move it to ${KB_LOCAL_CELLS}`);
      const body = existing?.body ?? (readmeText !== undefined && !existing ? readmeText : "");
      ctx.write(`${d}/README.md`, cellReadmeText(meta, body), readmeText);
      const bk = `${KB_BACKUPS_DIR}/kb-v6/${d}`;
      for (const n of [LEGACY_CELL_JSON, LEGACY_ITEM_JSON]) if (isFile(join(kb, d, n))) ctx.move(`${d}/${n}`, `${bk}/${n}`);
      if (source) ctx.move(`${d}/${LEGACY_HARDWARE_DIR}/source.json`, `${bk}/${LEGACY_HARDWARE_DIR}/source.json`);
    }
    if (localChanged) ctx.write(KB_LOCAL_CELLS, json(local), localBefore);
    // Shared text files naming a moved file or folder follow it: unit records (`item: projects/p/c/hardware`), a
    // feature tree's imported STEP (`step: …/mechanical/lid.imported.step`), lab captures, library cells. Never a
    // design's sheets or a history (they record what was), nor sim runs (big, rebuilt).
    rewriteAll(ctx, [UNITS_DIR, PROJECTS_DIR, "lab", "libraries", "_kb"].filter((r) => isDir(join(kb, r))), pathMoves, (f) => f === OWNERSHIP_PATH || /\/(sheets|history|runs|derived|exports)\//.test(f), exact);
  },
};

// ---------------------------------------------------------------------------------------------------------------------

const kbLocalStep: V6Step = {
  id: "kb-local",
  decisions: ["Q0005"],
  plan(ctx) {
    const { kb } = ctx;
    for (const [from, to] of Object.entries(LEGACY_KB_LOCAL)) {
      if (!lexists(join(kb, from))) continue;
      if (!lexists(join(kb, to))) ctx.move(from, to);
      else if (isDir(join(kb, from))) {
        for (const f of walkFiles(kb, from)) {
          const t = `${to}/${f.slice(from.length + 1)}`;
          ctx.move(f, lexists(join(kb, t)) ? `${to}/from-kb-v5/${f.slice(from.length + 1)}` : t);
        }
        ctx.prune(from);
      }
    }
    // Leftover copies beside live files (`README.md.before-projects`, `_kb/ownership.md.before-niulang`).
    const walk = (r: string, depth: number) => {
      if (depth > 6) return;
      for (const n of entries(join(kb, r))) {
        const x = r ? `${r}/${n}` : n;
        if (n.startsWith(".") || x === KB_LOCAL_DIR || x === "chat" || x === "_kb/backups" || x === "_kb/index") continue;
        const st = lstat(join(kb, x));
        if (st?.isDirectory() && !/\/(views|hardware|mechanical|sheets|history)$/.test(`/${x}`)) walk(x, depth + 1);
        else if (st?.isFile() && isLeftoverCopy(n)) ctx.move(x, `${KB_BACKUPS_DIR}/${x}`);
      }
    };
    walk("", 0);
  },
};

const projectSlugsStep: V6Step = {
  id: "project-slugs",
  decisions: ["Q0005"],
  plan(ctx) {
    const { kb } = ctx;
    const names = entries(join(kb, PROJECTS_DIR)).filter((n) => !n.startsWith(".") && isDir(join(kb, PROJECTS_DIR, n)));
    const moves = new Map<string, string>();
    // Taken: every other folder's name (any case: a case-insensitive filesystem can't hold both) and the names planned.
    const planned = new Set<string>();
    for (const n of names) {
      const s = folderSlug(n);
      if (s === n) continue;
      const taken = (x: string) => planned.has(x.toLowerCase()) || names.some((o) => o !== n && o.toLowerCase() === x.toLowerCase());
      let t = s;
      for (let k = 2; taken(t); k++) t = `${s}-${k}`;
      planned.add(t.toLowerCase());
      ctx.move(`${PROJECTS_DIR}/${n}`, `${PROJECTS_DIR}/${t}`);
      moves.set(`${PROJECTS_DIR}/${n}`, `${PROJECTS_DIR}/${t}`);
      ctx.note(`project folder "${n}" → "${t}" (the title keeps the words)`);
      // The title keeps the words: a project without one gets its old folder name as title.
      const pj = readJson<Record<string, unknown>>(join(kb, PROJECTS_DIR, n, PROJECT_FILE));
      if (pj && !pj.title) ctx.note(`${n}: no title in ${PROJECT_FILE}; the README will use "${n}"`);
    }
    // Paths naming them, in shared text files (units, READMEs, knowledge); chat/ names cells by folder name.
    rewriteAll(ctx, ["production", PROJECTS_DIR, "_kb", "libraries", "lab"].filter((r) => isDir(join(kb, r))), moves, (f) => /\/(hardware\/sheets|views\/schematic\/sheets)\//.test(f));
  },
};

/** Where a unit's cell is: its record's `item` (a design folder) / `about: design:` / `design` (a folder name). */
function unitCell(kb: string, fm: Record<string, unknown>, cells: string[]): string | undefined {
  const strip = (p: string) => p.replace(/\/+$/, "").replace(/\/(hardware|views\/[^/]+)$/, "");
  const cands: string[] = [];
  if (typeof fm.item === "string") cands.push(strip(fm.item));
  for (const a of Array.isArray(fm.about) ? fm.about : []) if (isObj(a) && typeof a.design === "string") cands.push(strip(a.design));
  if (typeof fm.design === "string") cands.push(fm.design);
  for (const c of cands) {
    if (cells.includes(c)) return c;
    const byName = cells.filter((x) => basename(x) === c || basename(x).toLowerCase() === c.toLowerCase());
    if (byName.length === 1) return byName[0];
    const bySlug = cells.filter((x) => x.toLowerCase() === c.toLowerCase().replace(/^projects\/([^/]+)/, (_m, p: string) => `projects/${folderSlug(p)}`));
    if (bySlug.length === 1) return bySlug[0];
  }
  return undefined;
}

const unitsStep: V6Step = {
  id: "units",
  decisions: ["Q0005", "Q0008"],
  plan(ctx) {
    const { kb } = ctx;
    const cells = cellFolders(kb);
    const moves = new Map<string, string>();
    for (const serial of entries(join(kb, UNITS_DIR))) {
      if (serial.startsWith(".") || !isDir(join(kb, UNITS_DIR, serial))) continue;
      const rec = readText(join(kb, UNITS_DIR, serial, "record.md"));
      const recFm = rec !== undefined ? frontMatterOf(ctx, `${UNITS_DIR}/${serial}/record.md`, rec) : undefined;
      const cell = recFm ? unitCell(kb, recFm.fm, cells) : undefined;
      if (!cell) {
        ctx.note(`${UNITS_DIR}/${serial}: no cell found for it; left where it is (old paths still read)`);
        continue;
      }
      const to = `${cell}/production/units/${serial}`;
      ctx.move(`${UNITS_DIR}/${serial}`, to);
      moves.set(`${UNITS_DIR}/${serial}`, to);
    }
    // The units README goes with the backups once every unit has moved; production/ goes when empty.
    // (Also when there were no units: the shared production/ then holds only READMEs.)
    if (isDir(join(kb, "production")) && entries(join(kb, UNITS_DIR)).every((n) => n === "README.md" || moves.has(`${UNITS_DIR}/${n}`))) {
      // Its serial settings (D0119, front matter) are shared settings: `_kb/units.md`; a plain README goes with the backups.
      const ur = readText(join(kb, UNITS_DIR, "README.md"));
      if (ur !== undefined) {
        const fm = frontMatterOf(ctx, `${UNITS_DIR}/README.md`, ur)?.fm ?? {};
        const settings = fm.serial_prefix !== undefined || fm.serial_pattern !== undefined;
        ctx.move(`${UNITS_DIR}/README.md`, settings && !lexists(join(kb, "_kb/units.md")) ? "_kb/units.md" : `${KB_BACKUPS_DIR}/kb-v6/${UNITS_DIR}/README.md`);
      }
      if (entries(join(kb, "production")).every((n) => n === "README.md" || n === "units") && isFile(join(kb, "production", "README.md"))) ctx.move("production/README.md", `${KB_BACKUPS_DIR}/kb-v6/production/README.md`);
      ctx.prune("production");
    }
    rewriteAll(ctx, [PROJECTS_DIR, "production", "lab", "_kb"].filter((r) => isDir(join(kb, r))), moves, (f) => f === OWNERSHIP_PATH || /\/(views\/schematic\/sheets)\//.test(f));
  },
};

/** The top cells of a project (no other cell in it contains them), from the assembly views and old `children`. */
function topCells(kb: string, p: string): string[] {
  const cells = entries(join(kb, PROJECTS_DIR, p)).filter((c) => !c.startsWith(".") && !c.startsWith("_") && isDir(join(kb, PROJECTS_DIR, p, c)) && c !== "production");
  const idOf = new Map<string, string>();
  const contained = new Set<string>();
  for (const c of cells) {
    const r = safeCellReadme(quiet, c, readText(join(kb, PROJECTS_DIR, p, c, "README.md")) ?? "");
    idOf.set(r?.meta.id ?? c, c);
  }
  for (const c of cells) {
    const r = safeCellReadme(quiet, c, readText(join(kb, PROJECTS_DIR, p, c, "README.md")) ?? "");
    const asm = readJson<{ instances?: { item?: string; cell?: string }[] }>(join(kb, PROJECTS_DIR, p, c, VIEWS_DIR, "assembly", "assembly.json")) ?? readJson(join(kb, PROJECTS_DIR, p, c, LEGACY_MECHANICAL_DIR, "assembly.json"));
    for (const i of asm?.instances ?? []) {
      const x = idOf.get((i.cell ?? i.item) as string);
      if (x && x !== c) contained.add(x);
    }
    for (const ch of Array.isArray(r?.meta.children) ? r!.meta.children : []) {
      const x = idOf.get(isObj(ch) ? (ch.cell as string) : (ch as string));
      if (x && x !== c) contained.add(x);
    }
  }
  return cells.filter((c) => !contained.has(c)).sort();
}

/** e8's main rule: the only top cell; else the one named like the project; else none (logged). */
export function pickMain(project: string, tops: string[], explicit?: string): string | undefined {
  if (explicit && tops.includes(explicit)) return explicit;
  if (tops.length === 1) return tops[0];
  const named = tops.filter((t) => t === project);
  return named.length === 1 ? named[0] : undefined;
}

const projectsStep: V6Step = {
  id: "projects",
  decisions: ["Q0005"],
  plan(ctx) {
    const { kb } = ctx;
    for (const p of entries(join(kb, PROJECTS_DIR))) {
      if (p.startsWith(".") || !isDir(join(kb, PROJECTS_DIR, p))) continue;
      const dir = `${PROJECTS_DIR}/${p}`;
      const pjText = readText(join(kb, dir, PROJECT_FILE));
      const readme = readText(join(kb, dir, "README.md"));
      if (readme !== undefined && !frontMatterOf(ctx, `${dir}/README.md`, readme)) continue;
      const have = readme !== undefined ? readProjectReadme(readme) : undefined;
      if (have && pjText === undefined) continue;
      let pj: Record<string, unknown> = {};
      try {
        pj = pjText ? (JSON.parse(pjText) as Record<string, unknown>) : {};
      } catch {
        ctx.note(`${dir}/${PROJECT_FILE} isn't JSON; the README starts from the folder`);
      }
      const id = typeof pj.id === "string" ? pj.id : `project-${p}`;
      const tops = topCells(kb, p);
      const old = typeof pj.main === "string" ? pj.main : undefined;
      const main = pickMain(p, tops, EXPLICIT_MAIN[id] ?? (old && tops.includes(old) ? old : undefined));
      if (!main) ctx.note(`${dir}: no main cell picked (top cells: ${tops.join(", ") || "none"}); the Workspace asks`);
      else if (old && old !== main) ctx.note(`${dir}: main "${old}" → "${main}" (the top cell, e8)`);
      const title = typeof pj.title === "string" ? pj.title : p;
      const meta: Record<string, unknown> = { ...(have?.meta ?? {}), id, kind: "project", schemaVersion: 2, title, ...(main ? { main } : {}), ...(pj.provenance ? { provenance: pj.provenance } : {}) };
      if (!main) delete meta.main;
      const others = entries(join(kb, dir)).filter((c) => !c.startsWith(".") && !c.startsWith("_") && c !== main && c !== "production" && isDir(join(kb, dir, c)));
      const body = have?.body ?? (readme !== undefined && !have ? readme : `\n# ${title}\n\n${main ? `Main cell: \`${main}\` (what this project makes).` : "No main cell yet."}${others.length ? ` Also here: ${others.map((o) => `\`${o}\``).join(", ")}.` : ""}\n`);
      ctx.write(`${dir}/README.md`, frontMatterText(meta, body), readme);
      if (pjText !== undefined) ctx.move(`${dir}/${PROJECT_FILE}`, `${KB_BACKUPS_DIR}/kb-v6/${dir}/${PROJECT_FILE}`);
    }
  },
};

// The top: `.gitignore`, Zhinü's own part of AGENTS.md and the READMEs, the ownership homes.

const topStep: V6Step = {
  id: "top",
  decisions: ["Q0005"],
  plan(ctx) {
    const { kb } = ctx;
    const gi = readText(join(kb, ".gitignore"));
    ctx.write(".gitignore", mergeGitignore(gi), gi);
    const ag = readText(join(kb, "AGENTS.md"));
    ctx.write("AGENTS.md", withZhinuPart(ag, KB_AGENTS_PART, OLD_AGENTS), ag);
    const pr = readText(join(kb, PROJECTS_DIR, "README.md"));
    if (pr !== undefined || isDir(join(kb, PROJECTS_DIR))) ctx.write(`${PROJECTS_DIR}/README.md`, withZhinuPart(pr, PROJECTS_README_V6, OLD_PROJECTS_READMES), pr);
    const own = readText(join(kb, OWNERSHIP_PATH));
    if (own !== undefined) ctx.write(OWNERSHIP_PATH, rewriteOwnershipV6(own), own);
    // The explorer's shared roots: a folder on this machine goes to _kb/local/ (no machine paths in shared files).
    const exText = readText(join(kb, "_kb/explorer.json"));
    const ex = readJson<{ roots?: { kind: string; dir?: string }[] }>(join(kb, "_kb/explorer.json"));
    if (exText !== undefined && isObj(ex) && Array.isArray(ex.roots) && !lexists(join(kb, LOCAL_EXPLORER_ROOTS_FILE))) {
      const { shared, local } = splitMachineRoots(ex as { roots: { kind: string; dir?: string }[] });
      if (local) {
        ctx.write(LOCAL_EXPLORER_ROOTS_FILE, json(local), undefined);
        ctx.write("_kb/explorer.json", json(shared), exText);
        ctx.note(`_kb/explorer.json: ${local.roots.length} folder root(s) on this machine moved to ${LOCAL_EXPLORER_ROOTS_FILE}`);
      }
    }
  },
};

/**
 * Night A's steps, in order. **P and L add theirs here** (e10's table.jsonl and ids, e12's libraries, e13's
 * technologies): each a `V6Step` whose plan looks at the folder as the earlier steps left it, and does nothing when
 * there is nothing left to do.
 */
/**
 * Cells by id (Qixi Q0007, batch 27 e10, group P): every cell already has an id in its README (the cells step gives
 * one from the folder when it had none). Ids must be unique across the knowledge base: a duplicate is logged, never
 * renamed (that would break links). A system block that links its cell by folder (`Zhinu_Item`, D0114:
 * `projects/<p>/<cell>/hardware`, the path before this version) gets the cell's id, so moving the cell between
 * projects needs nothing; a path that names no cell, or an id two cells share, is left as it is (logged).
 */
const cellIdsStep: V6Step = {
  id: "cell-ids",
  decisions: ["Q0007"],
  plan(ctx) {
    const { kb } = ctx;
    const index = cellIndex(kb);
    for (const [id, dirs] of duplicateCellIds(kb, index)) ctx.note(`cell id "${id}" is carried by ${dirs.join(" and ")}: ids must be unique (Q0007); give one a new id by hand`);
    const ITEM = /("Zhinu_Item"\s*:\s*)"((?:[^"\\]|\\.)*)"/g;
    for (const c of index) {
      const dir = `${c.dir}/${VIEWS_DIR}/schematic`;
      for (const f of walkFiles(kb, dir)) {
        if (!/\.json$/.test(f) || /\/(derived|history)\//.test(f) || ctx.planned(f)) continue;
        const t = readText(join(kb, f));
        if (t === undefined || !t.includes("Zhinu_Item")) continue;
        const n = t.replace(ITEM, (all, key: string, value: string) => {
          if (!value.includes("/")) return all;
          const target = findCellByRef(kb, value, index);
          if (!target) {
            ctx.note(`${f}: a block links ${value}, which names no cell; left as it is`);
            return all;
          }
          const id = uniqueCellId(kb, value, index);
          if (!id) {
            ctx.note(`${f}: a block links ${value}, whose cell id "${target.id}" another cell carries too; left as a path`);
            return all;
          }
          return `${key}${JSON.stringify(id)}`;
        });
        if (n !== t) ctx.write(f, n, t);
      }
    }
  },
};

export const V6_STEPS: V6Step[] = [kbLocalStep, projectSlugsStep, cellsStep, unitsStep, projectsStep, librariesStep, technologiesStep, cellIdsStep, topStep];

/** The steps a knowledge base migrated before `kbV6Steps` was recorded has had (all of night A: S, L, P). */
const NIGHT_A_STEPS = ["kb-local", "project-slugs", "cells", "units", "projects", "libraries", "technologies", "cell-ids", "top"];

export interface KbV6Migration {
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
 * Bring a knowledge base at kbSchemaVersion 5 to 6 (see the top of this file). `dryRun`: the plan only (each step
 * planned against the folder as it is, so later steps' plans are approximate). Tests: `_crashAfter` stops as a
 * crash would after that many moves / writes.
 */
function migrateKbV6In(kb: string, opts: { dryRun?: boolean; now?: string; by?: string; steps?: V6Step[]; _crashAfter?: number } = {}): KbV6Migration {
  const cfgPath = join(kb, KB_CONFIG_PATH);
  const cfg = readJson<Record<string, unknown>>(cfgPath);
  const from = Number(cfg?.kbSchemaVersion ?? 1);
  const base: KbV6Migration = { already: true, from, to: from, steps: [], moved: [], rewritten: [], notes: [], left: [] };
  // Not a knowledge base, or one not yet at the chat layout (those migrations run first).
  if (!cfg || from < 5) return base;
  // Which v6 steps this knowledge base has had (`kbV6Steps` in kb.json, shared: a clone has had them too). One
  // migrated before steps were recorded had night A's. A step added later (P's, L's) runs even at v6, once.
  const all = opts.steps ?? V6_STEPS;
  const recorded = Array.isArray(cfg.kbV6Steps) ? (cfg.kbV6Steps as unknown[]).filter((x): x is string => typeof x === "string") : undefined;
  const had = new Set(from >= CELL_LAYOUT_KB_VERSION ? recorded ?? NIGHT_A_STEPS : []);
  const todo = all.filter((s) => !had.has(s.id) || kbStepPending(kb, s.id));
  if (from >= CELL_LAYOUT_KB_VERSION && !todo.length) return base;
  const now = opts.now ?? new Date().toISOString();
  const by = opts.by ?? "zhinu kb migrate";
  let n = 0;
  const crash = opts._crashAfter === undefined ? undefined : () => {
    if (n++ >= opts._crashAfter!) throw new Error(`kb v6 migration cut short after ${opts._crashAfter} step(s) (test)`);
  };
  const out: KbV6Migration = { already: false, from, to: Math.max(from, CELL_LAYOUT_KB_VERSION), steps: [], moved: [], rewritten: [], notes: [], left: [] };
  for (const step of todo) {
    const r = runKbStep(kb, step, now, by, !!opts.dryRun, crash);
    out.steps.push({ id: step.id, moves: r.moves.length, edits: r.edits.length, notes: r.notes, left: r.left, ...(r.resumed ? { resumed: true } : {}) });
    out.moved.push(...r.moves);
    out.rewritten.push(...r.edits);
    out.notes.push(...r.notes.map((x) => `${step.id}: ${x}`));
    out.left.push(...r.left.map((x) => `${step.id}: ${x}`));
  }
  if (opts.dryRun) return out;
  const record = `${KB_MIGRATIONS_DIR}/kb-v6-${now.replace(/[:.]/g, "-")}.json`;
  writeAtomic(join(kb, record), json({ kind: "migration", migration: "kb-v6", decisions: ["Q0005", "Q0006", "Q0008"], from, to: out.to, at: now, by, steps: out.steps, moved: out.moved, rewritten: [...new Set(out.rewritten)].sort(), notes: out.notes, left: out.left }));
  const cur = readJson<Record<string, unknown>>(cfgPath) ?? cfg;
  const steps = [...new Set([...had, ...todo.map((t) => t.id)])];
  writeAtomic(cfgPath, json({ ...cur, kbSchemaVersion: Math.max(Number(cur.kbSchemaVersion ?? 1), out.to), kbV6Steps: steps }));
  return { ...out, record };
}

/** Held to its folder: a path a file made up can't lead out of it (confined-fs.ts). */
export function migrateKbV6(...a: Parameters<typeof migrateKbV6In>): ReturnType<typeof migrateKbV6In> {
  return inFolder(a[0], () => migrateKbV6In(...a));
}
