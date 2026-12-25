/**
 * Batch 34 d2's migration (kbSchemaVersion 14 → 15; Niulang 0231, superseding that point of Niulang 0226 / D0226):
 * a cell's drawings are its own view, `views/drawing/`.
 *
 * Two steps (`V15_STEPS`), with batch 31's crash-safe machinery (cell-layout.ts `runKbStep`, tag "v15": a step's whole
 * plan goes to `_kb/local/migrations/.v15-<step>-pending.json` first; a run that finds one finishes it first):
 *   1. `drawing-view`  per cell, `views/3d/drawings.json` and `views/assembly/drawings.json` become the one
 *                      `views/drawing/drawings.json` (drawings format v3: each node says the view it draws, `of`: `3d` or
 *                      `assembly`, from where it was; the paths in `exported.files` follow), and every file of
 *                      `views/<3d | assembly>/derived/drawings/` moves to `views/drawing/derived/`. **One cell is one
 *                      group, all or nothing** (never a half-moved drawing): anything in the way (a drawing id in two
 *                      files with different contents, an export already at its new place, a file that can't be read, a
 *                      symbolic link, a newer format) leaves that cell's drawings where they are, said in the notes.
 *   2. `drawing-home`  `_kb/ownership.md` gains the drawing kind's rule (`withDrawingHome`, packages/kb; Q0027's rules):
 *                      front matter only, as text, **`mode` never touched**, no home removed, only when no rule names
 *                      `drawing` yet.
 *
 * **A backup first, nothing deleted:** the old `drawings.json` files are moved (not copied) into
 * `_kb/local/backups/kb-v15/<their path>` in the same group as the new file, so the old file is the backup; the old
 * ownership file goes to `_kb/local/backups/kb-v15/_kb/ownership.md`. Exports are derived (rebuilt by Export) and move
 * as they are. A symbolic link is never read or followed. Which steps a knowledge base has had is in `kb.json`
 * (`kbV15Steps`); the version is bumped last; the log is `_kb/local/migrations/kb-v15-<time>.json`. Idempotent: a
 * second run finds nothing in the old places and the rule there.
 */
import { inFolder, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "./confined-fs.ts";
import { basename, dirname, join } from "node:path";
import { DRAWING_VIEW_KB_VERSION, KB_BACKUPS_DIR, KB_CONFIG_PATH, KB_MIGRATIONS_DIR, LIBRARY_HOMES_KB_VERSION, OWNERSHIP_PATH, withDrawingHome } from "@zhinu/kb";
import { cellFolders, kbStepPending, runKbStep, type StepContext, type V6Move, type V6Step } from "./cell-layout.ts";
import { backupPathFor } from "./kb-v14.ts";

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
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** The same JSON, keys in any order. */
const same = (a: unknown, b: unknown): boolean => {
  const s = (v: unknown): string => JSON.stringify(v, (_k, x) => (isObj(x) ? Object.fromEntries(Object.entries(x).sort(([p], [q]) => p.localeCompare(q))) : x));
  return s(a) === s(b);
};

export type V15Step = V6Step;

/** Where the old files go (nothing is deleted). */
export const V15_BACKUP = `${KB_BACKUPS_DIR}/kb-v15`;
/** The Drawing view and its file (Niulang 0231; @niulang/core format.ts says the same, kb-host doesn't import Niulang). */
const DRAWING_VIEW = "drawing";
const DRAWINGS_FILE = "drawings.json";
/** The views a drawing was kept in before kbSchemaVersion 15. */
const OLD_VIEWS = ["3d", "assembly"] as const;
/** The drawings format this migration writes (@niulang/core DRAWINGS_SCHEMA_VERSION). */
const DRAWINGS_V3 = 3;

/**
 * A stored drawing node brought to format v3 (as @niulang/core's `migrateDrawing` would, without parsing the rest):
 * v1 → v2 empty `notes`, v2 → v3 `of` = the view it was kept in; export paths moved. `undefined` for a newer format.
 */
export function drawingNodeV3(raw: Record<string, unknown>, of: string, exportFrom: string, exportTo: string): Record<string, unknown> | undefined {
  const o: Record<string, unknown> = { ...raw };
  const v = typeof o.schemaVersion === "number" ? o.schemaVersion : 1;
  if (v > DRAWINGS_V3) return undefined;
  if (v < 2) o.notes ??= [];
  if (v < 3) o.of ??= of;
  o.schemaVersion = DRAWINGS_V3;
  if (isObj(o.exported) && Array.isArray(o.exported.files))
    o.exported = { ...o.exported, files: o.exported.files.map((f) => (typeof f === "string" && f.startsWith(exportFrom) ? exportTo + f.slice(exportFrom.length) : f)) };
  return o;
}

/** Niulang 0231: each cell's drawings into its own Drawing view (see the top of the file). */
export const drawingViewStep: V15Step = {
  id: "drawing-view",
  decisions: ["Niulang 0231", "Niulang 0226", "Q0008"],
  plan(ctx: StepContext) {
    // A backup folder already used (a run before, cut short and redone by hand): this run's own, by time.
    const backups = lstat(join(ctx.kb, V15_BACKUP)) ? `${V15_BACKUP}-${ctx.now.replace(/[:.]/g, "-")}` : V15_BACKUP;
    for (const d of cellFolders(ctx.kb)) planCell(ctx, d, backups);
  },
};

function planCell(ctx: StepContext, d: string, backups: string) {
  const views = `${d}/views`;
  const target = `${views}/${DRAWING_VIEW}/${DRAWINGS_FILE}`;
  const targetDerived = `${views}/${DRAWING_VIEW}/derived`;
  const sources: { view: string; rel: string; text: string }[] = [];
  const exports: { from: string; to: string }[] = [];
  const leave = (why: string) => ctx.note(`${d}: its drawings are left where they are (${why})`);
  // A folder on the way that is a symbolic link (batch 35 r1, batch 34 review d2): moving through it would move another
  // place's files; left whole and said, as a symlinked file is.
  for (const f of [views, ...OLD_VIEWS.flatMap((v) => [`${views}/${v}`, `${views}/${v}/derived`]), `${views}/${DRAWING_VIEW}`, targetDerived])
    if (lstat(join(ctx.kb, f))?.isSymbolicLink()) return leave(`${f} is a symbolic link`);
  for (const v of OLD_VIEWS) {
    const rel = `${views}/${v}/${DRAWINGS_FILE}`;
    const st = lstat(join(ctx.kb, rel));
    if (st) {
      if (st.isSymbolicLink() || !st.isFile()) return leave(`${rel} is a symbolic link or not a file`);
      const text = readText(join(ctx.kb, rel));
      if (text === undefined) return leave(`${rel} can't be read`);
      sources.push({ view: v, rel, text });
    }
    const der = `${views}/${v}/derived/drawings`;
    const dst = lstat(join(ctx.kb, der));
    if (dst) {
      if (dst.isSymbolicLink() || !dst.isDirectory()) return leave(`${der} is a symbolic link or not a folder`);
      for (const n of readdirSync(join(ctx.kb, der)).sort()) exports.push({ from: `${der}/${n}`, to: `${targetDerived}/${n}` });
    }
  }
  if (!sources.length && !exports.length) return;

  // The new file: what is there already (a drawing made after an upgrade, before this ran), then each old file's.
  const tst = lstat(join(ctx.kb, target));
  if (tst && (tst.isSymbolicLink() || !tst.isFile())) return leave(`${target} is a symbolic link or not a file`);
  const before = tst ? readText(join(ctx.kb, target)) : undefined;
  let all: Record<string, unknown> = {};
  if (before !== undefined) {
    try {
      const p = JSON.parse(before) as unknown;
      if (!isObj(p)) throw new Error("not a map");
      all = { ...p };
    } catch {
      return leave(`${target} can't be read as JSON`);
    }
  }
  for (const s of sources) {
    let map: unknown;
    try {
      map = JSON.parse(s.text);
    } catch {
      return leave(`${s.rel} can't be read as JSON`);
    }
    if (!isObj(map)) return leave(`${s.rel} isn't a map of drawings`);
    for (const [k, raw] of Object.entries(map)) {
      let node = raw;
      if (isObj(raw) && raw.kind === "drawing") {
        node = drawingNodeV3(raw, s.view, `${views}/${s.view}/derived/drawings/`, `${targetDerived}/`);
        if (!node) return leave(`${s.rel}: drawing ${k} is a newer format than this Niulang knows`);
      }
      if (k in all && !same(all[k], node)) return leave(`drawing ${k} is in ${s.rel} and in ${target} with different contents`);
      all[k] = node;
    }
  }
  for (const e of exports) if (lstat(join(ctx.kb, e.to)) || ctx.planned(e.to)) return leave(`${e.to} is already there`);
  // The 3D and the assembly view's exports with the same name would land on one file (batch 35 r1, d2): left whole.
  const twice = exports.find((e, i) => exports.findIndex((x) => x.to === e.to) !== i);
  if (twice) return leave(`two exports would both be ${twice.to}`);
  for (const s of sources) if (lstat(join(ctx.kb, `${backups}/${s.rel}`))) return leave(`its backup ${backups}/${s.rel} is already there`);

  ctx.group(`drawings of ${d}`);
  for (const e of exports) ctx.move(e.from, e.to);
  for (const s of sources) ctx.move(s.rel, `${backups}/${s.rel}`);
  if (sources.length) ctx.write(target, json(all), before);
  ctx.group(undefined);
  // Only the emptied exports folder goes (nothing else of the 3D or assembly view is touched).
  for (const v of OLD_VIEWS) ctx.prune(`${views}/${v}/derived/drawings`);
  const n = Object.values(all).filter((x) => isObj(x) && x.kind === "drawing").length;
  ctx.note(`${d}: ${n} drawing(s) into ${target}${sources.length ? ` (from ${sources.map((s) => s.rel).join(", ")}; old file(s) kept in ${backups}/)` : ""}${exports.length ? `, ${exports.length} export(s) into ${targetDerived}/` : ""}`);
}

/** Niulang 0231 with Q0027's rules: `_kb/ownership.md` gains the drawing kind's home. */
export const drawingHomeStep: V15Step = {
  id: "drawing-home",
  decisions: ["Niulang 0231", "Q0027", "D0108"],
  plan(ctx: StepContext) {
    const abs = join(ctx.kb, OWNERSHIP_PATH);
    const st = lstat(abs);
    if (!st) return; // no ownership file: nothing to follow
    if (st.isSymbolicLink() || lstat(join(ctx.kb, "_kb"))?.isSymbolicLink()) {
      ctx.note(`${OWNERSHIP_PATH} is a symbolic link; left as it is (add the drawing rule by hand, Niulang 0231)`);
      return;
    }
    if (!st.isFile()) return;
    const text = readText(abs);
    if (text === undefined) return;
    const edit = withDrawingHome(text);
    if (edit.left) ctx.note(`${OWNERSHIP_PATH}: ${edit.left}`);
    if (!edit.added) return;
    ctx.group("ownership");
    const backup = backupPathFor(ctx, V15_BACKUP, OWNERSHIP_PATH, text);
    ctx.write(backup, text, readText(join(ctx.kb, backup)));
    if (backup !== `${V15_BACKUP}/${OWNERSHIP_PATH}`) ctx.note(`an earlier backup is in ${V15_BACKUP}/; this run's is ${backup}`);
    ctx.write(OWNERSHIP_PATH, edit.text, text);
    ctx.group(undefined);
    ctx.note("rule added: drawing → projects/**/views/drawing/**, libraries/**/views/drawing/** (mechanical engineering)");
  },
};

export const V15_STEPS: V15Step[] = [
  drawingViewStep, // d2 (Niulang 0231): drawings are their own view
  drawingHomeStep, // d2: the drawing kind's home
];

export interface KbV15Migration {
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
 * Bring a knowledge base at kbSchemaVersion 14 to 15 (see the top of this file). `dryRun`: the plan only. Tests:
 * `_crashAfter` stops as a crash would after that many moves / writes.
 */
function migrateKbV15In(kb: string, opts: { dryRun?: boolean; now?: string; by?: string; steps?: V15Step[]; _crashAfter?: number } = {}): KbV15Migration {
  const cfgPath = join(kb, KB_CONFIG_PATH);
  const cfg = readJson<Record<string, unknown>>(cfgPath);
  const from = Number(cfg?.kbSchemaVersion ?? 1);
  const base: KbV15Migration = { already: true, from, to: from, steps: [], moved: [], rewritten: [], notes: [], left: [] };
  // Not a knowledge base, or one not yet at k2's (that migration runs first).
  if (!cfg || from < LIBRARY_HOMES_KB_VERSION) return base;
  const all = opts.steps ?? V15_STEPS;
  const recorded = Array.isArray(cfg.kbV15Steps) ? (cfg.kbV15Steps as unknown[]).filter((x): x is string => typeof x === "string") : undefined;
  const had = new Set(from >= DRAWING_VIEW_KB_VERSION ? recorded ?? [] : []);
  const todo = all.filter((s) => !had.has(s.id) || kbStepPending(kb, s.id, "v15"));
  if (from >= DRAWING_VIEW_KB_VERSION && !todo.length) return base;
  const now = opts.now ?? new Date().toISOString();
  const by = opts.by ?? "zhinu kb migrate";
  let n = 0;
  const crash = opts._crashAfter === undefined ? undefined : () => {
    if (n++ >= opts._crashAfter!) throw new Error(`kb v15 migration cut short after ${opts._crashAfter} step(s) (test)`);
  };
  const out: KbV15Migration = { already: false, from, to: Math.max(from, DRAWING_VIEW_KB_VERSION), steps: [], moved: [], rewritten: [], notes: [], left: [] };
  for (const step of todo) {
    const r = runKbStep(kb, step, now, by, !!opts.dryRun, crash, "v15");
    out.steps.push({ id: step.id, moves: r.moves.length, edits: r.edits.length, notes: r.notes, left: r.left, ...(r.resumed ? { resumed: true } : {}) });
    out.moved.push(...r.moves);
    out.rewritten.push(...r.edits);
    out.notes.push(...r.notes.map((x) => `${step.id}: ${x}`));
    out.left.push(...r.left.map((x) => `${step.id}: ${x}`));
  }
  if (opts.dryRun) return out;
  const record = `${KB_MIGRATIONS_DIR}/kb-v15-${now.replace(/[:.]/g, "-")}.json`;
  writeAtomic(join(kb, record), json({ kind: "migration", migration: "kb-v15", decisions: [...new Set(todo.flatMap((s) => s.decisions))], from, to: out.to, at: now, by, steps: out.steps, moved: out.moved, rewritten: [...new Set(out.rewritten)].sort(), notes: out.notes, left: out.left }));
  const cur = readJson<Record<string, unknown>>(cfgPath) ?? cfg;
  const steps = [...new Set([...had, ...todo.map((t) => t.id)])];
  writeAtomic(cfgPath, json({ ...cur, kbSchemaVersion: Math.max(Number(cur.kbSchemaVersion ?? 1), out.to), kbV15Steps: steps }));
  return { ...out, record };
}

/**
 * `kb check` (batch 35 r1, batch 34 review d2): a cell whose drawings the v15 step left in the 3D or assembly view (a
 * conflict, a taken export place, a symbolic link: said once in the migration's notes) is said again on every check,
 * so it isn't left behind quietly. Only in a base already at 15; one warning per cell.
 */
export function drawingsLeftBehindFindings(kb: string): { severity: "warning"; code: "drawings-left-behind"; path: string; message: string }[] {
  const cfg = readJson<Record<string, unknown>>(join(kb, KB_CONFIG_PATH));
  if (!cfg || Number(cfg.kbSchemaVersion ?? 1) < DRAWING_VIEW_KB_VERSION) return [];
  const out: { severity: "warning"; code: "drawings-left-behind"; path: string; message: string }[] = [];
  for (const d of cellFolders(kb)) {
    const left = OLD_VIEWS.flatMap((v) => [`${d}/views/${v}/${DRAWINGS_FILE}`, `${d}/views/${v}/derived/drawings`]).filter((rel) => {
      const st = lstat(join(kb, rel));
      if (!st) return false;
      if (st.isDirectory()) {
        try {
          return readdirSync(join(kb, rel)).length > 0;
        } catch {
          return true;
        }
      }
      return true;
    });
    if (left.length) out.push({ severity: "warning", code: "drawings-left-behind", path: d, message: `drawings still in the old place (${left.join(", ")}): the drawing view's migration (kbSchemaVersion 15, Niulang 0231) left them, see _kb/local/migrations/kb-v15-*.json for why; move them into ${d}/views/${DRAWING_VIEW}/ by hand or fix what stopped it and run zhinu kb migrate` });
  }
  return out;
}

/** Held to its folder: a path a file made up can't lead out of it (confined-fs.ts). */
export function migrateKbV15(...a: Parameters<typeof migrateKbV15In>): ReturnType<typeof migrateKbV15In> {
  return inFolder(a[0], () => migrateKbV15In(...a));
}
