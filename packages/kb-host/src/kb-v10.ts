/**
 * Batch 32 g9's migration (kbSchemaVersion 9 → 10; Qixi Q0021): the cell's table becomes its config view.
 *
 * One shared step list, `V10_STEPS`, like batch 31's `V8_STEPS` and g8's `V9_STEPS`:
 *   1. `config-view`          (C, g9)  every cell's `table.jsonl` (Q0007, format v1) → `views/config/config.jsonl`
 *                                      (format v2: per-part changes, options as limited replacements). A library
 *                                      cell's `table.jsonl` (its ordering codes, M5) isn't a config table: left alone.
 *   2. `niulang-configurations` (C, g9) Niulang's configurations (named parameter sets, Niulang 0165; in the
 *                                      `parameters` of a cell's `views/3d/3d.jsonl`) → configs of the same config view,
 *                                      with the parameter values as the config's `params`; the 3D view keeps its
 *                                      parameters and which configuration is active.
 *
 * The same crash-safe machinery as batch 31's (cell-layout.ts `runKbStep`, tag "v10"): each step's whole plan goes to
 * `_kb/local/migrations/.v10-<step>-pending.json` before anything changes; a run that finds one finishes it first, so
 * a crash halfway and a second start end in the same place. **A backup first, nothing deleted:** every old file goes to
 * `_kb/local/backups/kb-v10/<its path>` (a moved `table.jsonl`, or a copy of a `3d.jsonl` before its configurations
 * leave it). Which steps a knowledge base has had is in `kb.json` (`kbV10Steps`). The version is bumped last; the log
 * is `_kb/local/migrations/kb-v10-<time>.json`. Old `table.jsonl` files are still read for one version.
 */
import { inFolder, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "./confined-fs.ts";
import { basename, dirname, join } from "node:path";
import { cellPaths, CONFIG_VIEW_KB_VERSION, decode3d, encode3d, KB_BACKUPS_DIR, KB_CONFIG_PATH, KB_MIGRATIONS_DIR, MODELS_VIEW_KB_VERSION, THREE_D_FILE } from "@zhinu/kb";
import { cellTableText, type CellRow, type CellRowsTable, emptyTable, parseCellTable } from "@zhinu/core";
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

export type V10Step = V6Step;

/** Where the old files go (nothing is deleted). */
export const V10_BACKUP = `${KB_BACKUPS_DIR}/kb-v10`;

/** C (g9, Q0021): `table.jsonl` → the config view. */
export const configViewStep: V10Step = {
  id: "config-view",
  decisions: ["Q0021", "Q0007"],
  plan(ctx: StepContext) {
    const { kb } = ctx;
    for (const dir of cellFolders(kb)) {
      const p = cellPaths(dir);
      if (!isFile(join(kb, p.table))) continue;
      // A library cell's table.jsonl is its ordering codes and sourcing (M5), not Q0007's rows.
      if (dir.startsWith("libraries/")) continue;
      const old = readText(join(kb, p.table))!;
      if (isFile(join(kb, p.config))) {
        ctx.note(`${p.table}: ${p.config} is there already; the old file goes to the backups`);
      } else {
        let t: CellRowsTable;
        try {
          t = parseCellTable(old, p.table);
        } catch (e) {
          ctx.note(`${p.table}: ${(e as Error).message}; left where it is (still read for one version)`);
          continue;
        }
        ctx.write(p.config, cellTableText(t), undefined);
        ctx.note(`${p.table} → ${p.config} (${t.rows.length} config${t.rows.length === 1 ? "" : "s"})`);
      }
      ctx.move(p.table, `${V10_BACKUP}/${p.table}`);
    }
  },
};

/** C (g9, Q0021, Niulang 0165): Niulang's configurations → configs of the config view. */
export const niulangConfigurationsStep: V10Step = {
  id: "niulang-configurations",
  decisions: ["Q0021"],
  plan(ctx: StepContext) {
    const { kb } = ctx;
    for (const dir of cellFolders(kb)) {
      const p = cellPaths(dir);
      const rel = p.view("3d").file(THREE_D_FILE);
      const text = readText(join(kb, rel));
      if (text === undefined) continue;
      let view: ReturnType<typeof decode3d>;
      try {
        view = decode3d(text);
      } catch (e) {
        ctx.note(`${rel}: ${(e as Error).message}; its configurations (if any) stay where they are`);
        continue;
      }
      const params = Object.values(view.nodes).find((n) => n.kind === "parameters");
      const configs = Array.isArray(params?.configurations) ? (params!.configurations as unknown[]).filter(isObj) : [];
      if (!params || !configs.length) continue;
      // The config view as it is now (step 1 has run): the configurations join it, a config of the same name gets the values.
      const cur = readText(join(kb, p.config));
      let t: CellRowsTable;
      try {
        t = cur !== undefined ? parseCellTable(cur, p.config) : emptyTable();
      } catch (e) {
        ctx.note(`${p.config}: ${(e as Error).message}; ${rel}'s configurations stay where they are`);
        continue;
      }
      const rows = [...t.rows];
      for (const c of configs) {
        const name = typeof c.name === "string" ? c.name.trim() : "";
        if (!name) continue;
        const values = isObj(c.values) ? Object.fromEntries(Object.entries(c.values).map(([k, v]) => [k, String(v)])) : {};
        const i = rows.findIndex((r) => r.row === name);
        if (i >= 0) {
          rows[i] = { ...rows[i]!, params: { ...(rows[i]!.params ?? {}), ...values } };
          ctx.note(`${rel}: configuration "${name}" joins the config of the same name in ${p.config}`);
        } else {
          const row: CellRow = { row: name, params: values };
          if (typeof c.note === "string" && c.note) row.note = c.note;
          rows.push(row);
        }
      }
      ctx.write(p.config, cellTableText({ ...t, rows }), cur);
      // The 3D view keeps its parameters and the active configuration's name; a copy of it as it was goes to the backups.
      const { configurations: _c, ...rest } = params;
      const nodes = Object.values(view.nodes).map((n) => (n === params ? { ...rest, configurations: [] } : n));
      const next = encode3d([...nodes, ...view.conflicts], { extra: view.extra, prev: text }).text;
      ctx.write(`${V10_BACKUP}/${rel}`, text, undefined);
      ctx.write(rel, next, text);
      ctx.note(`${rel}: ${configs.length} configuration${configs.length === 1 ? "" : "s"} → ${p.config}`);
    }
  },
};

/** Batch 32 g9's steps, in order. */
export const V10_STEPS: V10Step[] = [
  configViewStep, // C (g9, Q0021): table.jsonl → views/config/config.jsonl
  niulangConfigurationsStep, // C (g9, Q0021): Niulang's configurations → configs of the config view
];

export interface KbV10Migration {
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
 * Bring a knowledge base at kbSchemaVersion 9 to 10 (see the top of this file). `dryRun`: the plan only. Tests:
 * `_crashAfter` stops as a crash would after that many moves / writes.
 */
function migrateKbV10In(kb: string, opts: { dryRun?: boolean; now?: string; by?: string; steps?: V10Step[]; _crashAfter?: number } = {}): KbV10Migration {
  const cfgPath = join(kb, KB_CONFIG_PATH);
  const cfg = readJson<Record<string, unknown>>(cfgPath);
  const from = Number(cfg?.kbSchemaVersion ?? 1);
  const base: KbV10Migration = { already: true, from, to: from, steps: [], moved: [], rewritten: [], notes: [], left: [] };
  // Not a knowledge base, or one not yet at g8's (that migration runs first).
  if (!cfg || from < MODELS_VIEW_KB_VERSION) return base;
  const all = opts.steps ?? V10_STEPS;
  const recorded = Array.isArray(cfg.kbV10Steps) ? (cfg.kbV10Steps as unknown[]).filter((x): x is string => typeof x === "string") : undefined;
  const had = new Set(from >= CONFIG_VIEW_KB_VERSION ? recorded ?? [] : []);
  const todo = all.filter((s) => !had.has(s.id) || kbStepPending(kb, s.id, "v10"));
  if (from >= CONFIG_VIEW_KB_VERSION && !todo.length) return base;
  const now = opts.now ?? new Date().toISOString();
  const by = opts.by ?? "zhinu kb migrate";
  let n = 0;
  const crash = opts._crashAfter === undefined ? undefined : () => {
    if (n++ >= opts._crashAfter!) throw new Error(`kb v10 migration cut short after ${opts._crashAfter} step(s) (test)`);
  };
  const out: KbV10Migration = { already: false, from, to: Math.max(from, CONFIG_VIEW_KB_VERSION), steps: [], moved: [], rewritten: [], notes: [], left: [] };
  for (const step of todo) {
    const r = runKbStep(kb, step, now, by, !!opts.dryRun, crash, "v10");
    out.steps.push({ id: step.id, moves: r.moves.length, edits: r.edits.length, notes: r.notes, left: r.left, ...(r.resumed ? { resumed: true } : {}) });
    out.moved.push(...r.moves);
    out.rewritten.push(...r.edits);
    out.notes.push(...r.notes.map((x) => `${step.id}: ${x}`));
    out.left.push(...r.left.map((x) => `${step.id}: ${x}`));
  }
  if (opts.dryRun) return out;
  const record = `${KB_MIGRATIONS_DIR}/kb-v10-${now.replace(/[:.]/g, "-")}.json`;
  writeAtomic(join(kb, record), json({ kind: "migration", migration: "kb-v10", decisions: [...new Set(todo.flatMap((s) => s.decisions))], from, to: out.to, at: now, by, steps: out.steps, moved: out.moved, rewritten: [...new Set(out.rewritten)].sort(), notes: out.notes, left: out.left }));
  const cur = readJson<Record<string, unknown>>(cfgPath) ?? cfg;
  const steps = [...new Set([...had, ...todo.map((t) => t.id)])];
  writeAtomic(cfgPath, json({ ...cur, kbSchemaVersion: Math.max(Number(cur.kbSchemaVersion ?? 1), out.to), kbV10Steps: steps }));
  return { ...out, record };
}

/** Held to its folder: a path a file made up can't lead out of it (confined-fs.ts). */
export function migrateKbV10(...a: Parameters<typeof migrateKbV10In>): ReturnType<typeof migrateKbV10In> {
  return inFolder(a[0], () => migrateKbV10In(...a));
}
