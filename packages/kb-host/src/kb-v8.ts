/**
 * Batch 31's migration (kbSchemaVersion 7 → 8; Qixi Q0016): the simulation view.
 *
 * One shared step list, `V8_STEPS`, like night B's `V7_STEPS`. **Other groups add their steps here**, each in its own
 * block, after `simulation-view`:
 *   1. `simulation-view`  (M, f7 / Q0016)  `views/spice/` → `views/simulation/`, runs to the one shape, scratch apart,
 *                                          the stale `.include ../circuit.cir` fixed
 *   2. `enriched-netlist` (X, f8 / D0506)  old `enriched-netlist.json` files to the backups (netlist-cleanup.ts)
 *
 * The same crash-safe machinery as night A's and B's (cell-layout.ts `runKbStep`, tag "v8"): each step's whole plan
 * (moves, and every written text with a hash of what it was planned from) goes to
 * `_kb/local/migrations/.v8-<step>-pending.json` before anything changes; a run that finds one finishes it first, so a
 * crash halfway and a second start end in the same place. Nothing is deleted: every file moves (an old run.json is
 * kept beside its point as `run-v1.json`). Which steps a knowledge base has had is in `kb.json` (`kbV8Steps`), so a
 * step added later runs once even at v8. The version is bumped last; the log is `_kb/local/migrations/kb-v8-<time>.json`.
 */
import { inFolder, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "./confined-fs.ts";
import { basename, dirname, join } from "node:path";
import { KB_CONFIG_PATH, KB_MIGRATIONS_DIR, OLD_SIMULATION_VIEW, SIM_VIEW_KB_VERSION, SIMULATION_VIEW, VIEWS_DIR } from "@zhinu/kb";
import { kbStepPending, rewritePaths, runKbStep, type StepContext, type V6Move, type V6Step } from "./cell-layout.ts";
import { netlistFileStep } from "./netlist-cleanup.ts";

const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
const lstat = (p: string) => {
  try {
    return lstatSync(p);
  } catch {
    return undefined;
  }
};
const isDir = (p: string) => !!lstat(p)?.isDirectory();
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
function writeAtomic(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${basename(path)}.qixi-tmp-${process.pid}`);
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

export type V8Step = V6Step;

/**
 * Folders a walk for cells never enters. `libraries/`: a library cell's `views/spice/model.json` is its model view
 * (library format v5, D0368), not simulations, and stays where library code reads it.
 */
const SKIP_TOP = new Set(["_kb", ".git", "node_modules", "chat", "libraries"]);
/** Files in a `views/spice/` that aren't simulations: a model view's model.json stays (and with it the folder). */
const NOT_SIM = new Set(["model.json"]);

/** Every `views/spice` folder in the knowledge base (relative), wherever its cell is (projects, libraries, units). */
export function oldSimViews(kb: string, rel = "", depth = 0, out: string[] = []): string[] {
  if (depth > 7) return out;
  for (const n of entries(join(kb, rel))) {
    if (n.startsWith(".") || (!rel && SKIP_TOP.has(n))) continue;
    const r = rel ? `${rel}/${n}` : n;
    if (!isDir(join(kb, r))) continue;
    if (n === VIEWS_DIR) {
      if (isDir(join(kb, r, OLD_SIMULATION_VIEW))) out.push(`${r}/${OLD_SIMULATION_VIEW}`);
      continue;
    }
    // Inside a view (schematic/, layout/…) there are no cells; inside a run folder neither.
    if (n === "runs" || n === "derived" || n === "history" || n === "knowledge") continue;
    oldSimViews(kb, r, depth + 1, out);
  }
  return out;
}

const OLD_INCLUDE = /^(\s*\.include\s+)(["']?)\.\.\/circuit\.cir\2(\s*)$/gim;
/** A test file's stale `.include ../circuit.cir` (D0124 wrote it; circuit.cir is in the schematic's derived/ since Q0008). */
export const fixCircuitInclude = (text: string) => text.replace(OLD_INCLUDE, (_m, a: string, q: string, z: string) => `${a}${q}../schematic/derived/circuit.cir${q}${z}`);

const RUN_RE = /^\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d(-\d+)?$/;

/** A format-1 run.json → format 2 (Q0016), as a one-point run of its test. */
export function runV2FromV1(v1: Record<string, unknown>, opts: { test: string; cell: string; scratch?: boolean }): Record<string, unknown> {
  const err = typeof v1.error === "string" ? v1.error : undefined;
  const keep = (k: string) => (v1[k] !== undefined ? { [k]: v1[k] } : {});
  return {
    runSchemaVersion: 2,
    kind: opts.scratch ? "scratch" : "run",
    at: v1.at ?? "",
    by: v1.by ?? "",
    ...keep("actor"),
    ...keep("why"),
    state: err ? "failed" : "done",
    mode: opts.scratch ? "scratch" : "single",
    tests: [opts.test],
    points: 1,
    pointsDone: 1,
    failed: err ? 1 : 0,
    ...keep("simulator"),
    cells: [{ role: "testbench", path: opts.cell, source: "schematic", ...(typeof v1.designHash === "string" ? { hash: v1.designHash } : {}) }],
    netlist: [{ path: "/", view: "schematic" }],
    ...keep("circuitHash"),
    testHashes: typeof v1.simHash === "string" ? { [opts.test]: v1.simHash } : {},
    nodes: v1.nodes ?? {},
    standIns: v1.standIns ?? [],
    ties: v1.ties ?? [],
    leftOut: v1.leftOut ?? [],
    warnings: v1.warnings ?? [],
    ...(err ? { error: err } : {}),
    // Kept as they were: the session rebuilds a run in memory from them (sim/files.ts runFromFolder).
    ...keep("uuid"), ...keep("analysis"), ...keep("step"), ...keep("models"), ...keep("netlistHash"), ...keep("designHash"), ...keep("op"), ...keep("saveAll"), ...keep("recorded"), ...keep("analyses"), ...keep("rawRemoved"),
    migrated: "kb-v8",
  };
}

/** The results line of a migrated one-point run. */
function resultFromV1(v1: Record<string, unknown>, test: string, files: string[]): Record<string, unknown> {
  const err = typeof v1.error === "string" ? v1.error : undefined;
  const step = v1.step as { ref?: string; values?: unknown[] } | undefined;
  return {
    point: 1,
    dir: "1",
    values: {},
    tests: { [test]: { state: err ? "failed" : "done", ...(err ? { error: err } : {}), analyses: Array.isArray(v1.analyses) ? v1.analyses : [], warnings: Array.isArray(v1.warnings) ? v1.warnings : [], files, ...(v1.op ? { op: v1.op } : {}) } },
    outputs: {},
    ...(err ? { pass: false } : {}),
    at: v1.at ?? "",
    ...(step?.ref ? { note: `.step ${step.ref}: ${(step.values ?? []).join(", ")} inside this point's out.raw` } : {}),
  };
}

/** M (f7, Q0016): the simulation view. */
export const simulationViewStep: V8Step = {
  id: "simulation-view",
  decisions: ["Q0016", "D0124"],
  plan(ctx: StepContext) {
    const pathMoves = new Map<string, string>();
    for (const old of oldSimViews(ctx.kb)) {
      const views = dirname(old); // <cell>/views
      const cell = dirname(views);
      const sim = `${views}/${SIMULATION_VIEW}`;
      if (!entries(join(ctx.kb, old)).some((n) => NOT_SIM.has(n))) pathMoves.set(old, sim);
      const taken = new Set(entries(join(ctx.kb, sim, "runs")));
      const takenScratch = new Set(entries(join(ctx.kb, sim, "scratch")));
      let kept = false;
      for (const n of entries(join(ctx.kb, old))) {
        const from = `${old}/${n}`;
        if (NOT_SIM.has(n)) {
          kept = true;
          ctx.note(`${from}: a model view, left in views/spice/`);
          continue;
        }
        if (!isDir(join(ctx.kb, from))) {
          // Test files (their include fixed), sims.json, anything else at the top: as they are.
          if (/\.cir$/i.test(n)) {
            const t = readText(join(ctx.kb, from));
            if (t !== undefined) {
              const fixed = fixCircuitInclude(t);
              if (fixed !== t) ctx.write(from, fixed, t);
            }
          }
          ctx.move(from, `${sim}/${n}`);
          continue;
        }
        const runs = `${from}/runs`;
        if (!isDir(join(ctx.kb, runs))) {
          // A folder that isn't a sim's runs (knowledge/, history/, the person's own): moves whole.
          ctx.move(from, `${sim}/${n}`);
          continue;
        }
        const scratch = n === "scratch";
        // Review fix 3: everything else in the sim's folder (a plot view, notes) moves with it, to
        // views/simulation/<sim>/… (scratch's to views/simulation/scratch/…), in the same plan, so the result is the
        // same with or without a crash in between, and links to them follow.
        for (const other of entries(join(ctx.kb, from))) {
          if (other === "runs") continue;
          const to = `${sim}/${n}/${other}`;
          ctx.move(`${from}/${other}`, to);
          pathMoves.set(`${from}/${other}`, to);
        }
        for (const t of entries(join(ctx.kb, runs))) {
          const src = `${runs}/${t}`;
          if (!isDir(join(ctx.kb, src))) {
            ctx.move(src, `${sim}/${scratch ? "scratch" : "runs"}/${t}`);
            continue;
          }
          // Two sims run in the same second would share a folder name: the later one gets "-2".
          let folder = t;
          const used = scratch ? takenScratch : taken;
          if (RUN_RE.test(t)) for (let i = 2; used.has(folder); i++) folder = `${t}-${i}`;
          used.add(folder);
          const runDir = `${sim}/${scratch ? "scratch" : "runs"}/${folder}`;
          const point = scratch ? runDir : `${runDir}/points/1/${n}`;
          pathMoves.set(src, point);
          const files = entries(join(ctx.kb, src));
          const v1 = readJson<Record<string, unknown>>(join(ctx.kb, src, "run.json"));
          for (const f of files) ctx.move(`${src}/${f}`, `${point}/${f === "run.json" ? "run-v1.json" : f}`);
          ctx.prune(src);
          if (v1 && typeof v1 === "object") {
            const rec = runV2FromV1(v1, { test: scratch ? "scratch" : n, cell, scratch });
            ctx.write(`${runDir}/run.json`, json(rec), undefined);
            if (!scratch) ctx.write(`${runDir}/results.jsonl`, `${JSON.stringify(resultFromV1(v1, n, files.map((f) => (f === "run.json" ? "run-v1.json" : f))))}\n`, undefined);
          } else ctx.note(`${src}: no readable run.json; its files moved to ${point} as they are`);
        }
        ctx.prune(runs);
        ctx.prune(from);
      }
      if (!kept) ctx.prune(old);
      ctx.note(`${cell}: views/spice → views/simulation`);
    }
    // Paths naming moved runs and files (knowledge, READMEs): rewritten in text files; history, runs and chat/ never.
    if (!pathMoves.size) return;
    for (const f of textFiles(ctx.kb)) {
      if (ctx.planned(f)) continue;
      const t = readText(join(ctx.kb, f));
      if (t === undefined || !t.includes(`${VIEWS_DIR}/${OLD_SIMULATION_VIEW}`)) continue;
      const n = rewritePaths(t, pathMoves);
      if (n !== t) ctx.write(f, n, t);
    }
  },
};

/**
 * Text files that may name a run's path (knowledge, plot views outside runs, READMEs). Never history/, derived/,
 * _kb/local/, a run folder (its records stay as they ran) or chat/ (transcripts stay as they were said): links there
 * still find their run through parseSimPath's reading of old paths (review fix 10).
 */
function textFiles(kb: string, rel = "", depth = 0, out: string[] = []): string[] {
  if (depth > 10) return out;
  for (const n of entries(join(kb, rel))) {
    if (n.startsWith(".") || n === "node_modules" || n === "history" || n === "derived" || n === "runs") continue;
    const r = rel ? `${rel}/${n}` : n;
    if (r === "_kb/local" || r === "_kb/index" || r === "_kb/backups" || r === "chat") continue;
    if (/(^|\/)views\/(spice|simulation)\/scratch$/.test(r)) continue;
    const st = lstat(join(kb, r));
    if (!st) continue;
    if (st.isDirectory()) textFiles(kb, r, depth + 1, out);
    else if (st.isFile() && /\.(md|json|jsonl)$/i.test(n) && st.size < 4 * 1024 * 1024) out.push(r);
  }
  return out;
}

/**
 * Batch 31's steps, in order. **Other groups add theirs here**, each in its own line, after `simulation-view`
 * (X, f8: the step that removes old enriched-netlist.json files).
 */
export const V8_STEPS: V8Step[] = [
  simulationViewStep, // M (f7, Q0016): views/spice → views/simulation, the one run shape
  netlistFileStep, // X (f8, D0506): old enriched-netlist.json files to _kb/local/backups/enriched-netlist/ (netlist-cleanup.ts)
];

export interface KbV8Migration {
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
 * Bring a knowledge base at kbSchemaVersion 7 to 8 (see the top of this file). `dryRun`: the plan only. Tests:
 * `_crashAfter` stops as a crash would after that many moves / writes.
 */
function migrateKbV8In(kb: string, opts: { dryRun?: boolean; now?: string; by?: string; steps?: V8Step[]; _crashAfter?: number } = {}): KbV8Migration {
  const cfgPath = join(kb, KB_CONFIG_PATH);
  const cfg = readJson<Record<string, unknown>>(cfgPath);
  const from = Number(cfg?.kbSchemaVersion ?? 1);
  const base: KbV8Migration = { already: true, from, to: from, steps: [], moved: [], rewritten: [], notes: [], left: [] };
  // Not a knowledge base, or one not yet at night B's (that migration runs first).
  if (!cfg || from < SIM_VIEW_KB_VERSION - 1) return base;
  const all = opts.steps ?? V8_STEPS;
  const recorded = Array.isArray(cfg.kbV8Steps) ? (cfg.kbV8Steps as unknown[]).filter((x): x is string => typeof x === "string") : undefined;
  // A v8 knowledge base without the list (made by `zhinu kb init` at v8) has had none: each step runs once and finds nothing to do.
  const had = new Set(from >= SIM_VIEW_KB_VERSION ? recorded ?? [] : []);
  const todo = all.filter((s) => !had.has(s.id) || kbStepPending(kb, s.id, "v8"));
  if (from >= SIM_VIEW_KB_VERSION && !todo.length) return base;
  const now = opts.now ?? new Date().toISOString();
  const by = opts.by ?? "zhinu kb migrate";
  let n = 0;
  const crash = opts._crashAfter === undefined ? undefined : () => {
    if (n++ >= opts._crashAfter!) throw new Error(`kb v8 migration cut short after ${opts._crashAfter} step(s) (test)`);
  };
  const out: KbV8Migration = { already: false, from, to: Math.max(from, SIM_VIEW_KB_VERSION), steps: [], moved: [], rewritten: [], notes: [], left: [] };
  for (const step of todo) {
    const r = runKbStep(kb, step, now, by, !!opts.dryRun, crash, "v8");
    out.steps.push({ id: step.id, moves: r.moves.length, edits: r.edits.length, notes: r.notes, left: r.left, ...(r.resumed ? { resumed: true } : {}) });
    out.moved.push(...r.moves);
    out.rewritten.push(...r.edits);
    out.notes.push(...r.notes.map((x) => `${step.id}: ${x}`));
    out.left.push(...r.left.map((x) => `${step.id}: ${x}`));
  }
  if (opts.dryRun) return out;
  const record = `${KB_MIGRATIONS_DIR}/kb-v8-${now.replace(/[:.]/g, "-")}.json`;
  writeAtomic(join(kb, record), json({ kind: "migration", migration: "kb-v8", decisions: [...new Set(todo.flatMap((s) => s.decisions))], from, to: out.to, at: now, by, steps: out.steps, moved: out.moved, rewritten: [...new Set(out.rewritten)].sort(), notes: out.notes, left: out.left }));
  const cur = readJson<Record<string, unknown>>(cfgPath) ?? cfg;
  const steps = [...new Set([...had, ...todo.map((t) => t.id)])];
  writeAtomic(cfgPath, json({ ...cur, kbSchemaVersion: Math.max(Number(cur.kbSchemaVersion ?? 1), out.to), kbV8Steps: steps }));
  return { ...out, record };
}

/** Held to its folder: a path a file made up can't lead out of it (confined-fs.ts). */
export function migrateKbV8(...a: Parameters<typeof migrateKbV8In>): ReturnType<typeof migrateKbV8In> {
  return inFolder(a[0], () => migrateKbV8In(...a));
}
