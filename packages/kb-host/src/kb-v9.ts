/**
 * Batch 32's migration (kbSchemaVersion 8 → 9; Qixi Q0020): model entries are views, the same in every cell.
 *
 * One shared step list, `V9_STEPS`, like batch 31's `V8_STEPS`. **Other groups add their steps here** (in their own
 * block, after `models-view`):
 *   1. `models-view`  (M, g8 / Q0020)  every cell's `views/spice/model.json` (a library cell's KiCad Sim.* fields) →
 *                                      its `kicad` entry, `views/models/kicad/`; every `common/sim-models/<slug>/`
 *                                      record (D0122) → an entry of the library cell its part number belongs to, or of
 *                                      a new cell in the knowledge base's own library (`libraries/parts/`) when none
 *                                      does (reported)
 *
 * The same crash-safe machinery as batch 31's (cell-layout.ts `runKbStep`, tag "v9"): each step's whole plan goes to
 * `_kb/local/migrations/.v9-<step>-pending.json` before anything changes; a run that finds one finishes it first, so a
 * crash halfway and a second start end in the same place. **A backup first, nothing deleted:** every old file moves to
 * `_kb/local/backups/kb-v9/<its path>` (the new entries are written from them, the model text unchanged). Which steps a
 * knowledge base has had is in `kb.json` (`kbV9Steps`). The version is bumped last; the log is
 * `_kb/local/migrations/kb-v9-<time>.json`. Old ids (`sim-model:<slug>`) stay findable through `formerIds`, so a part's
 * `Zhinu.Sim.Model` field keeps working.
 */
import { inFolder, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "./confined-fs.ts";
import { basename, dirname, join } from "node:path";
import { isPlainName, KB_BACKUPS_DIR, KB_CONFIG_PATH, KB_MIGRATIONS_DIR, MODELS_VIEW_KB_VERSION, OLD_LIBRARY_MODEL_FILE, OLD_SIM_MODELS_DIR, kicadModelEntry, KICAD_MODEL_ENTRY } from "@zhinu/kb";
import { sourceKindOfV1, uniqueEntryId, upgradeSidecarV1 } from "@zhinu/core";
import { kbStepPending, rewritePaths, runKbStep, type StepContext, type V6Move, type V6Step } from "./cell-layout.ts";
import { cellFm, cellForPart, cellInfos, newModelCell } from "./model-cells.ts";

const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
const lstat = (p: string) => {
  try {
    return lstatSync(p);
  } catch {
    return undefined;
  }
};
const isDir = (p: string) => !!lstat(p)?.isDirectory();
const isFile = (p: string) => !!lstat(p)?.isFile();
const isLink = (p: string) => !!lstat(p)?.isSymbolicLink();
/**
 * An old model file name the migration can read beside its sidecar: one path component, not `.`/`..` (D0510 review).
 * `modelSlug` makes names `isPlainName` refuses (84 characters with `.lib`, a leading `-`, `..` from `A..B`); those are
 * read and written under the entry's own name, not left only in the backups.
 */
const isOneName = (s: unknown): s is string => typeof s === "string" && !!s && s.length <= 255 && !/[/\\\0]/.test(s) && s !== "." && s !== "..";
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
const stable = (v: unknown): string => `${JSON.stringify(sortKeys(v), null, 2)}\n`;
function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]));
  return v;
}

export type V9Step = V6Step;

/** Where the old files go (nothing is deleted). */
export const V9_BACKUP = `${KB_BACKUPS_DIR}/kb-v9`;

/** The text files (knowledge, READMEs) that may name an old model path; never runs, history, derived, _kb/local or chat/. */
function textFiles(kb: string, rel = "", depth = 0, out: string[] = []): string[] {
  if (depth > 10) return out;
  for (const n of entries(join(kb, rel))) {
    if (n.startsWith(".") || n === "node_modules" || n === "history" || n === "derived" || n === "runs") continue;
    const r = rel ? `${rel}/${n}` : n;
    if (r === "_kb/local" || r === "_kb/index" || r === "_kb/backups" || r === "chat" || r === OLD_SIM_MODELS_DIR) continue;
    const st = lstat(join(kb, r));
    if (!st) continue;
    if (st.isDirectory()) textFiles(kb, r, depth + 1, out);
    else if (st.isFile() && /\.(md|json|jsonl)$/i.test(n) && st.size < 4 * 1024 * 1024) out.push(r);
  }
  return out;
}

/** M (g8, Q0020): the model view. */
export const modelsViewStep: V9Step = {
  id: "models-view",
  decisions: ["Q0020", "D0122", "Q0008"],
  plan(ctx: StepContext) {
    const { kb } = ctx;
    const cells = cellInfos(kb, ctx.note);
    const pathMoves = new Map<string, string>();

    // 1. A cell's views/spice/model.json (a library cell's KiCad Sim.* fields; kb-v8 left these) → its `kicad` entry.
    for (const c of cells) {
      const old = `${c.dir}/${OLD_LIBRARY_MODEL_FILE}`;
      if (isLink(join(kb, old))) {
        ctx.note(`${old} is a symbolic link: not read (it may point outside the knowledge base); left as it is`);
        continue;
      }
      if (!isFile(join(kb, old))) continue;
      const model = readJson<Record<string, unknown>>(join(kb, old));
      if (!isObj(model)) {
        ctx.note(`${old}: not JSON; left where it is`);
        continue;
      }
      const entryDir = `${c.dir}/views/models/${KICAD_MODEL_ENTRY}`;
      if (!isFile(join(kb, entryDir, "entry.json"))) {
        const fm = cellFm(kb, c.dir, ctx.note) ?? {};
        const sourcing = isObj(fm.sourcing) ? fm.sourcing : {};
        const k = kicadModelEntry({ cellId: c.id, name: String(fm.name ?? basename(c.dir)), ...(typeof sourcing.mpn === "string" ? { mpn: sourcing.mpn } : {}), ...(typeof fm.datasheet === "string" ? { datasheet: fm.datasheet } : {}), model });
        ctx.write(`${entryDir}/entry.json`, stable(k.doc), undefined);
        if (k.text !== undefined) ctx.write(`${entryDir}/${String(k.doc.file)}`, k.text, undefined);
        c.taken.add(KICAD_MODEL_ENTRY);
        ctx.note(`${old} → ${entryDir}/`);
      } else ctx.note(`${old}: ${entryDir}/ is there already; the old file goes to the backups`);
      ctx.move(old, `${V9_BACKUP}/${old}`);
      ctx.prune(dirname(old));
    }

    // 2. common/sim-models/<slug>/ (D0122) → an entry of the part's cell.
    const root = OLD_SIM_MODELS_DIR;
    const libReadmes = new Map<string, boolean>(); // a new library's README, written once
    // A linked folder isn't read or moved (D0510 review): it may point outside the knowledge base, or to another disk
    // (a rename across disks fails, so a pending plan would fail on every start).
    const rootLinked = isLink(join(kb, root)) || isLink(join(kb, dirname(root)));
    if (rootLinked) ctx.note(`${isLink(join(kb, root)) ? root : dirname(root)} is a symbolic link: its models aren't migrated (they may be outside the knowledge base); copy them in as a folder and start again`);
    for (const slug of rootLinked ? [] : entries(join(kb, root))) {
      const dir = `${root}/${slug}`;
      if (!isDir(join(kb, dir))) {
        if (isLink(join(kb, dir))) ctx.note(`${dir} is a symbolic link: moved to the backups as it is (the link, not what it points to)`);
        ctx.move(dir, `${V9_BACKUP}/${dir}`);
        continue;
      }
      const names = entries(join(kb, dir));
      const handled = new Set<string>();
      for (const f of names) {
        if (!/\.(lib|va)\.json$/.test(f)) continue;
        if (!isFile(join(kb, dir, f))) {
          ctx.note(`${dir}/${f}: ${isLink(join(kb, dir, f)) ? "a symbolic link, not read" : "not a file"}; moved to the backups as it is`);
          continue;
        }
        const doc = readJson<Record<string, unknown>>(join(kb, dir, f));
        const part = isObj(doc) && isObj(doc.part) ? doc.part : undefined;
        if (!isObj(doc) || doc.kind !== "sim-model" || !part || typeof part.mpn !== "string" || !isOneName(doc.file)) {
          ctx.note(`${dir}/${f}: not a model sidecar; moved to the backups as it is`);
          continue;
        }
        const modelFile = doc.file;
        if (isLink(join(kb, dir, modelFile))) {
          ctx.note(`${dir}/${f}: its model file ${modelFile} is a symbolic link, not read; moved to the backups as it is`);
          continue;
        }
        const text = isFile(join(kb, dir, modelFile)) ? readText(join(kb, dir, modelFile)) : undefined;
        if (text === undefined) {
          ctx.note(`${dir}/${f}: its model file ${modelFile} is missing; moved to the backups as it is`);
          continue;
        }
        const aliases = Array.isArray(part.aliases) ? (part.aliases as unknown[]).filter((a): a is string => typeof a === "string") : [];
        let cell = cellForPart(cells, part.mpn, aliases);
        if (!cell) {
          // No cell has this part number: a new cell in the knowledge base's own library, to hold it (reported).
          const made = newModelCell(kb, { mpn: part.mpn, ...(typeof part.manufacturer === "string" ? { manufacturer: part.manufacturer } : {}) }, Array.isArray(doc.ports) ? (doc.ports as unknown[]).map(String) : [], isObj(doc.provenance) ? doc.provenance : {}, { now: ctx.now, by: ctx.by, why: `kbSchemaVersion 9 migration (${ctx.by}): a cell for the model in ${dir}/`, from: `${dir}/`, taken: cells.map((x) => x.dir), plain: true });
          for (const [p, t] of Object.entries(made.files)) if (!libReadmes.get(p)) {
            ctx.write(p, t, undefined);
            if (p.endsWith("/README.md") && p.split("/").length === 3) libReadmes.set(p, true);
          }
          cell = { dir: made.dir, id: made.id, library: made.library, names: [part.mpn, ...aliases], taken: new Set() };
          cells.unshift(cell);
          ctx.note(`${part.mpn}: no library cell has this part number, so a new cell ${cell.dir}/ holds its model (a box symbol; replace it with the real one)`);
        }
        const entry = uniqueEntryId(sourceKindOfV1(doc), cell.taken);
        cell.taken.add(entry);
        // A name the entry can't keep (see isOneName) is written under the entry's own: <entry>.lib / .va.
        const newFile = isPlainName(modelFile) ? modelFile : `${entry}.${doc.form === "verilog-a" ? "va" : "lib"}`;
        if (newFile !== modelFile) ctx.note(`${dir}/${modelFile}: renamed ${newFile} in its entry (the old name isn't a plain file name)`);
        const next = { ...upgradeSidecarV1({ ...doc, file: newFile }, cell.id, entry), file: newFile };
        const to = `${cell.dir}/views/models/${entry}`;
        ctx.write(`${to}/entry.json`, json(next), undefined);
        ctx.write(`${to}/${newFile}`, text, undefined);
        pathMoves.set(`${dir}/${f}`, `${to}/entry.json`);
        pathMoves.set(`${dir}/${modelFile}`, `${to}/${newFile}`);
        handled.add(f);
        handled.add(modelFile);
        ctx.note(`${dir}/${f} → ${to}/ (${part.mpn})`);
      }
      // Every file of the old folder to the backups (the entries above are written from them).
      for (const f of names) ctx.move(`${dir}/${f}`, `${V9_BACKUP}/${dir}/${f}`);
      if (names.some((f) => !handled.has(f))) ctx.note(`${dir}: ${names.filter((f) => !handled.has(f)).join(", ")} only in the backups (${V9_BACKUP}/${dir}/)`);
      ctx.prune(dir);
    }
    if (isDir(join(kb, root))) {
      ctx.prune(root);
      ctx.prune(dirname(root));
    }

    // 3. Paths naming a moved record (knowledge, READMEs) follow it; history, runs and chat/ never.
    if (!pathMoves.size) return;
    for (const f of textFiles(kb)) {
      if (ctx.planned(f)) continue;
      const t = readText(join(kb, f));
      if (t === undefined || !t.includes(OLD_SIM_MODELS_DIR)) continue;
      const n = rewritePaths(t, pathMoves);
      if (n !== t) ctx.write(f, n, t);
    }
  },
};

/** Batch 32's steps, in order. **Other groups add theirs here**, each in its own line, after `models-view`. */
export const V9_STEPS: V9Step[] = [
  modelsViewStep, // M (g8, Q0020): views/spice/model.json and common/sim-models/ → views/models/<entry>/
];

export interface KbV9Migration {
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
 * Bring a knowledge base at kbSchemaVersion 8 to 9 (see the top of this file). `dryRun`: the plan only. Tests:
 * `_crashAfter` stops as a crash would after that many moves / writes.
 */
function migrateKbV9In(kb: string, opts: { dryRun?: boolean; now?: string; by?: string; steps?: V9Step[]; _crashAfter?: number } = {}): KbV9Migration {
  const cfgPath = join(kb, KB_CONFIG_PATH);
  const cfg = readJson<Record<string, unknown>>(cfgPath);
  const from = Number(cfg?.kbSchemaVersion ?? 1);
  const base: KbV9Migration = { already: true, from, to: from, steps: [], moved: [], rewritten: [], notes: [], left: [] };
  // Not a knowledge base, or one not yet at batch 31's (that migration runs first).
  if (!cfg || from < MODELS_VIEW_KB_VERSION - 1) return base;
  const all = opts.steps ?? V9_STEPS;
  const recorded = Array.isArray(cfg.kbV9Steps) ? (cfg.kbV9Steps as unknown[]).filter((x): x is string => typeof x === "string") : undefined;
  const had = new Set(from >= MODELS_VIEW_KB_VERSION ? recorded ?? [] : []);
  const todo = all.filter((s) => !had.has(s.id) || kbStepPending(kb, s.id, "v9"));
  if (from >= MODELS_VIEW_KB_VERSION && !todo.length) return base;
  const now = opts.now ?? new Date().toISOString();
  const by = opts.by ?? "zhinu kb migrate";
  let n = 0;
  const crash = opts._crashAfter === undefined ? undefined : () => {
    if (n++ >= opts._crashAfter!) throw new Error(`kb v9 migration cut short after ${opts._crashAfter} step(s) (test)`);
  };
  const out: KbV9Migration = { already: false, from, to: Math.max(from, MODELS_VIEW_KB_VERSION), steps: [], moved: [], rewritten: [], notes: [], left: [] };
  for (const step of todo) {
    const r = runKbStep(kb, step, now, by, !!opts.dryRun, crash, "v9");
    out.steps.push({ id: step.id, moves: r.moves.length, edits: r.edits.length, notes: r.notes, left: r.left, ...(r.resumed ? { resumed: true } : {}) });
    out.moved.push(...r.moves);
    out.rewritten.push(...r.edits);
    out.notes.push(...r.notes.map((x) => `${step.id}: ${x}`));
    out.left.push(...r.left.map((x) => `${step.id}: ${x}`));
  }
  if (opts.dryRun) return out;
  const record = `${KB_MIGRATIONS_DIR}/kb-v9-${now.replace(/[:.]/g, "-")}.json`;
  writeAtomic(join(kb, record), json({ kind: "migration", migration: "kb-v9", decisions: [...new Set(todo.flatMap((s) => s.decisions))], from, to: out.to, at: now, by, steps: out.steps, moved: out.moved, rewritten: [...new Set(out.rewritten)].sort(), notes: out.notes, left: out.left }));
  const cur = readJson<Record<string, unknown>>(cfgPath) ?? cfg;
  const steps = [...new Set([...had, ...todo.map((t) => t.id)])];
  writeAtomic(cfgPath, json({ ...cur, kbSchemaVersion: Math.max(Number(cur.kbSchemaVersion ?? 1), out.to), kbV9Steps: steps }));
  return { ...out, record };
}

/** Held to its folder: a path a file made up can't lead out of it (confined-fs.ts). */
export function migrateKbV9(...a: Parameters<typeof migrateKbV9In>): ReturnType<typeof migrateKbV9In> {
  return inFolder(a[0], () => migrateKbV9In(...a));
}
