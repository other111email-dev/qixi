/**
 * Batch 27 night B's migration (kbSchemaVersion 6 → 7; Qixi Q0011): the view and knowledge files become `.jsonl`
 * (one object per line, sorted by id, canonical, defaults omitted, provenance on the line; history by month).
 *
 * One shared step list, `V7_STEPS`, like night A's `V6_STEPS`: **F1–F4 add their steps here**, each in its own block,
 * in this order:
 *   1. `gitattributes`  (F0, Q0011)  `.gitattributes` at the top: union for history, the qixi driver for view files.
 *   2. `schematic`      (F1, e16 / D0482)   project.json + sheets/*.json + provenance / libraries / nets / masks → schematic.jsonl
 *   3. `layout`         (F2, e17 / D0483)   layout.json → layout.jsonl
 *   4. `3d-assembly`    (F3, e18 / Niulang 0226)
 *   5. `knowledge`      (F4, e19 / Q0012)   after `schematic`: net anchors need its object ids
 *
 * Same machinery as night A's (packages/kb-host/src/cell-layout.ts `runKbStep`): each step's whole plan (moves, and
 * every written text with a hash of what it was planned from) goes to `_kb/local/migrations/.v7-<step>-pending.json`
 * before anything changes; a run that finds one finishes it first. Nothing is deleted: an old file a step replaces is
 * moved to `_kb/local/backups/kb-v7/<its path>` (a `move` in the plan). Which steps a knowledge base has had is in
 * `kb.json` (`kbV7Steps`, shared: a clone has had them too), so a step added later runs once even at v7. The version
 * is bumped last; the log is `_kb/local/migrations/kb-v7-<time>.json`. A second run does nothing.
 */
import { inFolder, mkdirSync, readFileSync, renameSync, writeFileSync } from "./confined-fs.ts";
import { basename, dirname, join } from "node:path";
import { JSONL_KB_VERSION, KB_CONFIG_PATH, KB_MIGRATIONS_DIR, mergeGitattributes } from "@zhinu/kb";
import { kbStepPending, runKbStep, type V6Move, type V6Step } from "./cell-layout.ts";
import { layoutStep } from "./layout-v7.ts";
import { schematicStep } from "./schematic-v7.ts";
import { threeDAssemblyStep } from "./kb-v7-3d.ts";
import { knowledgeStep } from "./knowledge-v7.ts";

const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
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

/** Where a step puts an old file it replaces (never deleted). */
export const KB_V7_BACKUPS = "_kb/local/backups/kb-v7";

/** A night-B step: the same shape as night A's (plan moves and writes through the context; the runner does them). */
export type V7Step = V6Step;

/** F0 (Q0011): the knowledge base's `.gitattributes`, missing lines added (never removes the person's). */
export const gitattributesStep: V7Step = {
  id: "gitattributes",
  decisions: ["Q0011"],
  plan(ctx) {
    const cur = readText(join(ctx.kb, ".gitattributes"));
    const next = mergeGitattributes(cur);
    if (next !== cur) ctx.write(".gitattributes", next, cur);
  },
};

/**
 * Night B's steps, in order. **F1–F4 add theirs here**, each in its own line (see the top of this file); keep
 * `knowledge` after `schematic`.
 */
export const V7_STEPS: V7Step[] = [
  gitattributesStep,
  schematicStep, // F1 (e16, D0482): schematic views → schematic.jsonl, masks → the cell README
  layoutStep, // F2 (e17, D0483)
  threeDAssemblyStep, // F3 (e18, Niulang 0226): kb-v7-3d.ts
  knowledgeStep, // F4 (e19, Qixi Q0012): knowledge.jsonl at every level, fault library to derived/, vocabulary
];

/** The steps a v7 knowledge base without `kbV7Steps` is taken to have had (fixed: F0's; never grows). */
const V7_FIRST_STEPS = ["gitattributes"];

export interface KbV7Migration {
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
 * Bring a knowledge base at kbSchemaVersion 6 to 7 (see the top of this file). `dryRun`: the plan only. Tests:
 * `_crashAfter` stops as a crash would after that many moves / writes.
 */
function migrateKbV7In(kb: string, opts: { dryRun?: boolean; now?: string; by?: string; steps?: V7Step[]; _crashAfter?: number } = {}): KbV7Migration {
  const cfgPath = join(kb, KB_CONFIG_PATH);
  const cfg = readJson<Record<string, unknown>>(cfgPath);
  const from = Number(cfg?.kbSchemaVersion ?? 1);
  const base: KbV7Migration = { already: true, from, to: from, steps: [], moved: [], rewritten: [], notes: [], left: [] };
  // Not a knowledge base, or one not yet at night A's layout (that migration runs first).
  if (!cfg || from < JSONL_KB_VERSION - 1) return base;
  const all = opts.steps ?? V7_STEPS;
  // Which v7 steps it has had (`kbV7Steps`, shared). One at v7 without the list (made by \`zhinu kb init\`, which
  // doesn't know the steps) has had only F0's: every later step (F1–F4's) runs once, and must do nothing on files
  // already in the new format. A step added later runs even at v7, once.
  const recorded = Array.isArray(cfg.kbV7Steps) ? (cfg.kbV7Steps as unknown[]).filter((x): x is string => typeof x === "string") : undefined;
  const had = new Set(from >= JSONL_KB_VERSION ? recorded ?? V7_FIRST_STEPS : []);
  const todo = all.filter((s) => !had.has(s.id) || kbStepPending(kb, s.id, "v7"));
  if (from >= JSONL_KB_VERSION && !todo.length) return base;
  const now = opts.now ?? new Date().toISOString();
  const by = opts.by ?? "zhinu kb migrate";
  let n = 0;
  const crash = opts._crashAfter === undefined ? undefined : () => {
    if (n++ >= opts._crashAfter!) throw new Error(`kb v7 migration cut short after ${opts._crashAfter} step(s) (test)`);
  };
  const out: KbV7Migration = { already: false, from, to: Math.max(from, JSONL_KB_VERSION), steps: [], moved: [], rewritten: [], notes: [], left: [] };
  for (const step of todo) {
    const r = runKbStep(kb, step, now, by, !!opts.dryRun, crash, "v7");
    out.steps.push({ id: step.id, moves: r.moves.length, edits: r.edits.length, notes: r.notes, left: r.left, ...(r.resumed ? { resumed: true } : {}) });
    out.moved.push(...r.moves);
    out.rewritten.push(...r.edits);
    out.notes.push(...r.notes.map((x) => `${step.id}: ${x}`));
    out.left.push(...r.left.map((x) => `${step.id}: ${x}`));
  }
  if (opts.dryRun) return out;
  const record = `${KB_MIGRATIONS_DIR}/kb-v7-${now.replace(/[:.]/g, "-")}.json`;
  writeAtomic(join(kb, record), json({ kind: "migration", migration: "kb-v7", decisions: [...new Set(todo.flatMap((s) => s.decisions))], from, to: out.to, at: now, by, steps: out.steps, moved: out.moved, rewritten: [...new Set(out.rewritten)].sort(), notes: out.notes, left: out.left }));
  const cur = readJson<Record<string, unknown>>(cfgPath) ?? cfg;
  const steps = [...new Set([...had, ...todo.map((t) => t.id)])];
  writeAtomic(cfgPath, json({ ...cur, kbSchemaVersion: Math.max(Number(cur.kbSchemaVersion ?? 1), out.to), kbV7Steps: steps }));
  return { ...out, record };
}

/** Held to its folder: a path a file made up can't lead out of it (confined-fs.ts). */
export function migrateKbV7(...a: Parameters<typeof migrateKbV7In>): ReturnType<typeof migrateKbV7In> {
  return inFolder(a[0], () => migrateKbV7In(...a));
}
