/**
 * Batch 33 m3's migration (kbSchemaVersion 12 → 13; Qixi Q0026): sheet text becomes knowledge.
 *
 * One step (`V13_STEPS`), with batch 31's crash-safe machinery (cell-layout.ts `runKbStep`, tag "v13": the step's whole
 * plan goes to `_kb/local/migrations/.v13-<step>-pending.json` first; a run that finds one finishes it first):
 *   1. `sheet-notes`  (M, m3)  every cell's schematic view whose pages hold text (a `text` line in `schematic.jsonl`,
 *                             or a KiCad copy's `text` / `text_box` pass-through item) is read and written back as
 *                             design format v30 does (core storage.ts: loadProject lifts the text, saveProject writes
 *                             it): each text becomes a `note` knowledge node with its place on the page, in
 *                             `knowledge/knowledge.jsonl` (file v2), ticked for the KiCad export so a round trip keeps
 *                             it; the text lines leave `schematic.jsonl` and the KiCad copy's pass-through. Only those
 *                             three kinds of file are written; nothing else of the view is touched.
 *
 * **A backup first, nothing deleted:** every file rewritten is copied (as it was) to `_kb/local/backups/kb-v13/<its
 * path>` in the same plan. Symbolic links are never read or followed. Which steps a knowledge base has had is in
 * `kb.json` (`kbV13Steps`); the version is bumped last; the log is `_kb/local/migrations/kb-v13-<time>.json`.
 * Idempotent: a second run finds nothing to do (no text is left on any page).
 */
import { inFolder, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "./confined-fs.ts";
import { basename, dirname, join } from "node:path";
import { loadProject, saveProject } from "@zhinu/core";
import { INK_COMMENTS_KB_VERSION, KB_BACKUPS_DIR, KB_CONFIG_PATH, KB_MIGRATIONS_DIR, SHEET_NOTES_KB_VERSION } from "@zhinu/kb";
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
function writeAtomic(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${basename(path)}.qixi-tmp-${process.pid}`);
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

export type V13Step = V6Step;

/** Where the old files go (nothing is deleted). */
export const V13_BACKUP = `${KB_BACKUPS_DIR}/kb-v13`;
const SCHEMATIC_VIEW = "views/schematic";
/** The files of a view the step writes back (relative to the view). */
const WRITTEN = (key: string) => key === "schematic.jsonl" || key === "knowledge/knowledge.jsonl" || /^kicad\/[^/]+\.kicad$/.test(key);
/** Folders of a view the design reader never needs (exports, derived files, run folders). */
const SKIP_DIRS = new Set(["derived", "exports", "runs", ".git"]);

/** A copy of a file as it is now into the backups, in the step's plan (before it is rewritten). */
function backup(ctx: StepContext, rel: string) {
  const to = `${V13_BACKUP}/${rel}`;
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

/** Every text file of a view by its key (relative path), links and skipped folders left out; undefined when a link is in the way of a written file. */
function viewFiles(abs: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string, pre: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      const st = lstat(p);
      if (!st || st.isSymbolicLink()) continue;
      if (st.isDirectory()) {
        if (!SKIP_DIRS.has(name)) walk(p, `${pre}${name}/`);
      } else if (st.isFile() && st.size < 32 * 1024 * 1024 && !/\.(pdf|png|jpe?g|step|stp|wrl|glb|zip)$/i.test(name)) {
        const t = readText(p);
        if (t !== undefined) out[`${pre}${name}`] = t;
      }
    }
  };
  walk(abs, "");
  return out;
}

/** Whether a view's files hold sheet text to lift (cheap: text only, before reading the design). */
function hasText(abs: string): boolean {
  const sch = readText(join(abs, "schematic.jsonl")) ?? "";
  // A page's text is a line of its own (`"kind":"text"`); a library symbol's text graphics sit inside a `symbol` line.
  for (const l of sch.split("\n")) {
    if (!l.includes('"text"')) continue;
    try {
      if ((JSON.parse(l) as { kind?: unknown }).kind === "text") return true;
    } catch {
      /* not a line */
    }
  }
  const kdir = join(abs, "kicad");
  if (!lstat(kdir)?.isDirectory() || isLink(kdir)) return false;
  return readdirSync(kdir).some((n) => n.endsWith(".kicad") && !isLink(join(kdir, n)) && /\(passthrough \((text|text_box) "/.test(readText(join(kdir, n)) ?? ""));
}

/** M (m3, Q0026): sheet text → `note` knowledge nodes shown on their page. */
export const sheetNotesStep: V13Step = {
  id: "sheet-notes",
  decisions: ["Q0026", "Q0012"],
  plan(ctx: StepContext) {
    const { kb } = ctx;
    for (const cell of cellFolders(kb)) {
      const view = viewOf(kb, cell);
      if (!view) continue;
      const abs = join(kb, view);
      if (!isFile(join(abs, "schematic.jsonl")) || !hasText(abs)) continue;
      const files = viewFiles(abs);
      let saved: Record<string, string>;
      let made = 0;
      try {
        const { project, history } = loadProject(files, { now: ctx.now });
        made = Object.values(project.knowledgeNodes ?? {}).filter((n) => (n as { from?: unknown }).from === "kicad" || (n as { from?: unknown }).from === "sheet-text").length;
        saved = saveProject(project, history) as Record<string, string>;
      } catch (e) {
        ctx.note(`${view}: can't be read (${(e as Error).message}); left as it is`);
        continue;
      }
      // Nothing lifted (only drawings, or text that was blank): leave the cell's files as they are.
      if (!made) continue;
      // All or nothing per cell (M review fix 5): schematic.jsonl loses its text only with the notes written to
      // knowledge.jsonl. A file (or its folder) that is a symbolic link leaves the whole cell as it is; a file that
      // changed since the plan holds back the cell's other writes too (StepContext.group).
      const todo = Object.entries(saved).filter(([key, text]) => WRITTEN(key) && files[key] !== text);
      const linked = todo.map(([key]) => `${view}/${key}`).find((rel) => isLink(join(kb, rel)) || isLink(dirname(join(kb, rel))));
      if (linked) {
        ctx.note(`${linked} is a symbolic link: ${view} left as it is`);
        continue;
      }
      ctx.group(view);
      let wrote = 0;
      for (const [key, text] of todo) {
        const rel = `${view}/${key}`;
        if (files[key] !== undefined) backup(ctx, rel);
        ctx.write(rel, text, files[key]);
        wrote++;
      }
      ctx.group(undefined);
      // A KiCad copy whose page has gone isn't in the save; with text in it, it would be read again: never, so leave it.
      ctx.note(`${view}: ${made} note(s) from sheet text, ${wrote} file(s) written`);
    }
  },
};

/** Batch 33's v13 steps, in order. */
export const V13_STEPS: V13Step[] = [
  sheetNotesStep, // M (m3, Q0026): sheet text → note knowledge nodes shown on their page
];

export interface KbV13Migration {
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
 * Bring a knowledge base at kbSchemaVersion 12 to 13 (see the top of this file). `dryRun`: the plan only. Tests:
 * `_crashAfter` stops as a crash would after that many moves / writes.
 */
function migrateKbV13In(kb: string, opts: { dryRun?: boolean; now?: string; by?: string; steps?: V13Step[]; _crashAfter?: number } = {}): KbV13Migration {
  const cfgPath = join(kb, KB_CONFIG_PATH);
  const cfg = readJson<Record<string, unknown>>(cfgPath);
  const from = Number(cfg?.kbSchemaVersion ?? 1);
  const base: KbV13Migration = { already: true, from, to: from, steps: [], moved: [], rewritten: [], notes: [], left: [] };
  // Not a knowledge base, or one not yet at m2's (that migration runs first).
  if (!cfg || from < INK_COMMENTS_KB_VERSION) return base;
  const all = opts.steps ?? V13_STEPS;
  const recorded = Array.isArray(cfg.kbV13Steps) ? (cfg.kbV13Steps as unknown[]).filter((x): x is string => typeof x === "string") : undefined;
  const had = new Set(from >= SHEET_NOTES_KB_VERSION ? recorded ?? [] : []);
  const todo = all.filter((s) => !had.has(s.id) || kbStepPending(kb, s.id, "v13"));
  if (from >= SHEET_NOTES_KB_VERSION && !todo.length) return base;
  const now = opts.now ?? new Date().toISOString();
  const by = opts.by ?? "zhinu kb migrate";
  let n = 0;
  const crash = opts._crashAfter === undefined ? undefined : () => {
    if (n++ >= opts._crashAfter!) throw new Error(`kb v13 migration cut short after ${opts._crashAfter} step(s) (test)`);
  };
  const out: KbV13Migration = { already: false, from, to: Math.max(from, SHEET_NOTES_KB_VERSION), steps: [], moved: [], rewritten: [], notes: [], left: [] };
  for (const step of todo) {
    const r = runKbStep(kb, step, now, by, !!opts.dryRun, crash, "v13");
    out.steps.push({ id: step.id, moves: r.moves.length, edits: r.edits.length, notes: r.notes, left: r.left, ...(r.resumed ? { resumed: true } : {}) });
    out.moved.push(...r.moves);
    out.rewritten.push(...r.edits);
    out.notes.push(...r.notes.map((x) => `${step.id}: ${x}`));
    out.left.push(...r.left.map((x) => `${step.id}: ${x}`));
  }
  if (opts.dryRun) return out;
  const record = `${KB_MIGRATIONS_DIR}/kb-v13-${now.replace(/[:.]/g, "-")}.json`;
  writeAtomic(join(kb, record), json({ kind: "migration", migration: "kb-v13", decisions: [...new Set(todo.flatMap((s) => s.decisions))], from, to: out.to, at: now, by, steps: out.steps, moved: out.moved, rewritten: [...new Set(out.rewritten)].sort(), notes: out.notes, left: out.left }));
  const cur = readJson<Record<string, unknown>>(cfgPath) ?? cfg;
  const steps = [...new Set([...had, ...todo.map((t) => t.id)])];
  writeAtomic(cfgPath, json({ ...cur, kbSchemaVersion: Math.max(Number(cur.kbSchemaVersion ?? 1), out.to), kbV13Steps: steps }));
  return { ...out, record };
}

/** Held to its folder: a path a file made up can't lead out of it (confined-fs.ts). */
export function migrateKbV13(...a: Parameters<typeof migrateKbV13In>): ReturnType<typeof migrateKbV13In> {
  return inFolder(a[0], () => migrateKbV13In(...a));
}
