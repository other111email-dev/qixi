/**
 * Batch 34 k2's migration (kbSchemaVersion 13 → 14; Qixi Q0027): the ownership homes follow the cell layout.
 *
 * One step (`V14_STEPS`), with batch 31's crash-safe machinery (cell-layout.ts `runKbStep`, tag "v14": the step's whole
 * plan goes to `_kb/local/migrations/.v14-<step>-pending.json` first; a run that finds one finishes it first):
 *   1. `library-homes`  `_kb/ownership.md`: every rule with a home in a project cell's folder (`projects/…/knowledge/**`,
 *                       `…/views/3d/**`, `…/views/assembly/**`, `…/views/layout/derived/**`) gains its twin in a library
 *                       cell's (`libraries/…/…`), and the datasheet rule (`projects/…/released/**`) gains the datasheet
 *                       view (`projects/…/views/datasheet/**`, `libraries/…/views/datasheet/**`; Q0023). Front matter
 *                       only, written as text (`withLibraryHomes`, packages/kb): comments, layout and the prose kept,
 *                       **`mode` never touched**, no home removed, no rule added. A rule whose home isn't one `[ … ]`
 *                       line is left as it is and named in the notes.
 *
 * **A backup first, nothing deleted:** the file as it was goes to `_kb/local/backups/kb-v14/_kb/ownership.md` in the same
 * plan (all-or-nothing with the edit). A symbolic link is never read or followed. Which steps a knowledge base has had is
 * in `kb.json` (`kbV14Steps`); the version is bumped last; the log is `_kb/local/migrations/kb-v14-<time>.json`.
 * Idempotent: a second run finds every home there.
 */
import { inFolder, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "./confined-fs.ts";
import { basename, dirname, join } from "node:path";
import { KB_BACKUPS_DIR, KB_CONFIG_PATH, KB_MIGRATIONS_DIR, LIBRARY_HOMES_KB_VERSION, OWNERSHIP_PATH, SHEET_NOTES_KB_VERSION, withLibraryHomes } from "@zhinu/kb";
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

export type V14Step = V6Step;

/** Where the old file goes (nothing is deleted). */
export const V14_BACKUP = `${KB_BACKUPS_DIR}/kb-v14`;

/**
 * Where this run keeps a file's old text (batch 35 r1, batch 34 review k2 #7 / d2 #4): `<dir>/<rel>`, unless an earlier
 * run left a different backup there; then this run's own folder, by time, so an earlier backup is never overwritten.
 * The same text already there (a run cut short and resumed) is the same backup.
 */
export function backupPathFor(ctx: Pick<StepContext, "kb" | "now">, dir: string, rel: string, text: string): string {
  const at = `${dir}/${rel}`;
  const was = readText(join(ctx.kb, at));
  return was === undefined || was === text ? at : `${dir}-${ctx.now.replace(/[:.]/g, "-")}/${rel}`;
}

/** Q0027: `_kb/ownership.md`'s rules gain the library cells' homes. */
export const libraryHomesStep: V14Step = {
  id: "library-homes",
  decisions: ["Q0027", "Q0023", "D0108"],
  plan(ctx: StepContext) {
    const abs = join(ctx.kb, OWNERSHIP_PATH);
    const st = lstat(abs);
    if (!st) return; // no ownership file: nothing to follow
    if (st.isSymbolicLink() || lstat(join(ctx.kb, "_kb"))?.isSymbolicLink()) {
      ctx.note(`${OWNERSHIP_PATH} is a symbolic link; left as it is (add the library homes by hand, Q0027)`);
      return;
    }
    if (!st.isFile()) return;
    const text = readText(abs);
    if (text === undefined) return;
    const edit = withLibraryHomes(text);
    for (const l of edit.left) ctx.note(`${OWNERSHIP_PATH}: ${l}`);
    if (!edit.added.length) return;
    ctx.group("ownership");
    const backup = backupPathFor(ctx, V14_BACKUP, OWNERSHIP_PATH, text);
    ctx.write(backup, text, readText(join(ctx.kb, backup)));
    if (backup !== `${V14_BACKUP}/${OWNERSHIP_PATH}`) ctx.note(`an earlier backup is in ${V14_BACKUP}/; this run's is ${backup}`);
    ctx.write(OWNERSHIP_PATH, edit.text, text);
    ctx.group(undefined);
    for (const a of edit.added) ctx.note(`home added: ${a}`);
  },
};

export const V14_STEPS: V14Step[] = [
  libraryHomesStep, // k2 (Q0027): the ownership homes follow the cell layout
];

export interface KbV14Migration {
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
 * Bring a knowledge base at kbSchemaVersion 13 to 14 (see the top of this file). `dryRun`: the plan only. Tests:
 * `_crashAfter` stops as a crash would after that many moves / writes.
 */
function migrateKbV14In(kb: string, opts: { dryRun?: boolean; now?: string; by?: string; steps?: V14Step[]; _crashAfter?: number } = {}): KbV14Migration {
  const cfgPath = join(kb, KB_CONFIG_PATH);
  const cfg = readJson<Record<string, unknown>>(cfgPath);
  const from = Number(cfg?.kbSchemaVersion ?? 1);
  const base: KbV14Migration = { already: true, from, to: from, steps: [], moved: [], rewritten: [], notes: [], left: [] };
  // Not a knowledge base, or one not yet at m3's (that migration runs first).
  if (!cfg || from < SHEET_NOTES_KB_VERSION) return base;
  const all = opts.steps ?? V14_STEPS;
  const recorded = Array.isArray(cfg.kbV14Steps) ? (cfg.kbV14Steps as unknown[]).filter((x): x is string => typeof x === "string") : undefined;
  const had = new Set(from >= LIBRARY_HOMES_KB_VERSION ? recorded ?? [] : []);
  const todo = all.filter((s) => !had.has(s.id) || kbStepPending(kb, s.id, "v14"));
  if (from >= LIBRARY_HOMES_KB_VERSION && !todo.length) return base;
  const now = opts.now ?? new Date().toISOString();
  const by = opts.by ?? "zhinu kb migrate";
  let n = 0;
  const crash = opts._crashAfter === undefined ? undefined : () => {
    if (n++ >= opts._crashAfter!) throw new Error(`kb v14 migration cut short after ${opts._crashAfter} step(s) (test)`);
  };
  const out: KbV14Migration = { already: false, from, to: Math.max(from, LIBRARY_HOMES_KB_VERSION), steps: [], moved: [], rewritten: [], notes: [], left: [] };
  for (const step of todo) {
    const r = runKbStep(kb, step, now, by, !!opts.dryRun, crash, "v14");
    out.steps.push({ id: step.id, moves: r.moves.length, edits: r.edits.length, notes: r.notes, left: r.left, ...(r.resumed ? { resumed: true } : {}) });
    out.moved.push(...r.moves);
    out.rewritten.push(...r.edits);
    out.notes.push(...r.notes.map((x) => `${step.id}: ${x}`));
    out.left.push(...r.left.map((x) => `${step.id}: ${x}`));
  }
  if (opts.dryRun) return out;
  const record = `${KB_MIGRATIONS_DIR}/kb-v14-${now.replace(/[:.]/g, "-")}.json`;
  writeAtomic(join(kb, record), json({ kind: "migration", migration: "kb-v14", decisions: [...new Set(todo.flatMap((s) => s.decisions))], from, to: out.to, at: now, by, steps: out.steps, moved: out.moved, rewritten: [...new Set(out.rewritten)].sort(), notes: out.notes, left: out.left }));
  const cur = readJson<Record<string, unknown>>(cfgPath) ?? cfg;
  const steps = [...new Set([...had, ...todo.map((t) => t.id)])];
  writeAtomic(cfgPath, json({ ...cur, kbSchemaVersion: Math.max(Number(cur.kbSchemaVersion ?? 1), out.to), kbV14Steps: steps }));
  return { ...out, record };
}

/** Held to its folder: a path a file made up can't lead out of it (confined-fs.ts). */
export function migrateKbV14(...a: Parameters<typeof migrateKbV14In>): ReturnType<typeof migrateKbV14In> {
  return inFolder(a[0], () => migrateKbV14In(...a));
}
