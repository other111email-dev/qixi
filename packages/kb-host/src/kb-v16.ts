/**
 * Batch 35 v1's migration (kbSchemaVersion 15 → 16; Niulang 0234, amending Niulang 0229's storage point): a library
 * cell's stored STEP lives in the cell, `<cell>/views/3d/imported/<cell>.step`, not in the library's shared `models/`.
 *
 * One step (`V16_STEPS`), with batch 31's crash-safe machinery (cell-layout.ts `runKbStep`, tag "v16": a step's whole
 * plan goes to `_kb/local/migrations/.v16-<step>-pending.json` first; a run that finds one finishes it first):
 *   `library-step`  per library folder `libraries/<lib>/` with a `models/` folder, each file in it:
 *     - named by exactly one cell's `views/3d/model3d.json` (`stored.file`), that cell has no generator and has the
 *       record of where the STEP came from (`views/3d/model3d-source.json`, written by `add_model_file` with a cell):
 *       an imported source, so it moves to `<cell>/views/3d/imported/<cell>.step`, and `model3d.json` (`stored.file`,
 *       the hash kept) and `model3d-source.json` (`file`) follow. **One cell is one group, all or nothing.**
 *     - named by a cell with a generator (a Niulang feature tree's preview) or with no source record (a cell's 3D saved
 *       from Niulang: made from the cell's own 3D view, so derived, not imported), or by two cells: left where it is,
 *       said in the notes (not this migration's to decide).
 *     - named by one cell whose source record names another file (the cell's 3D saved from Niulang after an import:
 *       the record stays): left where it is, and the import the record names stays too (batch 35 review E #1).
 *     - named by no cell's 3D view but by a cell's source record, or an older Niulang history file of a known cell
 *       (`<cell>-r<N>.step`, `<cell>-3d-<hash>.step`, kept "for history"): left where it is (review E #2).
 *     - named by nothing at all: unused, it goes to the Qixi trash (`_kb/local/trash/<id>/`, format `zhinu-trash/1`,
 *       restorable from the Trash like any delete); not when a cell couldn't be read (it may name it).
 *     Then `models/` goes if it is empty. A symbolic link or a folder inside `models/` is never read, followed or moved;
 *     a cell whose `views/`, `views/3d/` or `views/3d/imported/` is a symbolic link is left whole (review E #4).
 *
 * **A backup first, nothing deleted:** the old `model3d.json` / `model3d-source.json` texts go to
 * `_kb/local/backups/kb-v16/<their path>` in the same group as the edit; the STEP itself moves (it is the same file). A
 * backup folder already there (an earlier run) is never overwritten: this run's gets its own name, by time. Which steps a
 * knowledge base has had is in `kb.json` (`kbV16Steps`); the version is bumped last; the log is
 * `_kb/local/migrations/kb-v16-<time>.json`. Idempotent: a second run finds nothing left in `models/` to move.
 *
 * The ownership home: the 3D view's rule (Niulang's, as kbSchemaVersion 6 rewrote it, with Q0027's library twin) gives
 * `libraries/**\/views/3d/**`, which holds `views/3d/imported/`; the shipped default names no home for Niulang's kinds.
 * Nothing to add to `_kb/ownership.md` (kb-v16.test.ts checks both).
 */
import { inFolder, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "./confined-fs.ts";
import { basename, dirname, join } from "node:path";
import { createHash } from "node:crypto";
import { DRAWING_VIEW_KB_VERSION, KB_BACKUPS_DIR, KB_CONFIG_PATH, KB_MIGRATIONS_DIR, KB_TRASH_DIR, LIBRARY_RESERVED, LIBRARY_STEP_KB_VERSION, libraryCellStepFile, OLD_LIBRARY_MODELS_DIR } from "@zhinu/kb";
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
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const entries = (p: string) => {
  try {
    return readdirSync(p).sort();
  } catch {
    return [];
  }
};

export type V16Step = V6Step;

/** Where the old texts go (nothing is deleted). */
export const V16_BACKUP = `${KB_BACKUPS_DIR}/kb-v16`;

interface Ref {
  /** The cell folder, relative to the library (`GL55-GL56`). */
  cell: string;
  /** `views/3d/model3d.json`'s path and text. */
  rel: string;
  text: string;
  model3d: Record<string, unknown>;
  stored: Record<string, unknown>;
  generator: boolean;
}

/** Niulang 0234: each library cell's stored STEP into its own `views/3d/imported/` (see the top of the file). */
export const libraryStepStep: V16Step = {
  id: "library-step",
  decisions: ["Niulang 0234", "Niulang 0229", "Q0008", "D0327"],
  plan(ctx: StepContext) {
    const backups = lstat(join(ctx.kb, V16_BACKUP)) ? `${V16_BACKUP}-${ctx.now.replace(/[:.]/g, "-")}` : V16_BACKUP;
    const libs = lstat(join(ctx.kb, "libraries"));
    if (!libs || libs.isSymbolicLink() || !libs.isDirectory()) return;
    for (const lib of entries(join(ctx.kb, "libraries"))) {
      if (lib.startsWith(".")) continue;
      const st = lstat(join(ctx.kb, "libraries", lib));
      if (!st || st.isSymbolicLink() || !st.isDirectory()) continue;
      planLibrary(ctx, `libraries/${lib}`, backups);
    }
  },
};

function planLibrary(ctx: StepContext, libRel: string, backups: string) {
  const modelsRel = `${libRel}/${OLD_LIBRARY_MODELS_DIR}`;
  const mst = lstat(join(ctx.kb, modelsRel));
  if (!mst) return;
  if (mst.isSymbolicLink() || !mst.isDirectory()) {
    ctx.note(`${modelsRel} is a symbolic link or not a folder; left as it is`);
    return;
  }
  // Which cells name which file in models/.
  const refs = new Map<string, Ref[]>();
  // Which file in models/ a cell's source record names (batch 35 review E #1): the import, even when model3d.json has
  // since moved on to a 3D saved from Niulang; never trashed as unused.
  const sourceRefs = new Map<string, string[]>();
  // Every cell folder name: Niulang's history files (`<cell>-r<N>.step`, `<cell>-3d-<hash>.step`) are recognised by it.
  const folders: string[] = [];
  // Cells not read because a folder on the way is a symbolic link (review E #4): what they name is unknown.
  const unread: string[] = [];
  for (const c of entries(join(ctx.kb, libRel))) {
    if (c.startsWith(".") || LIBRARY_RESERVED.has(c.toLowerCase())) continue;
    const cst = lstat(join(ctx.kb, libRel, c));
    if (!cst || cst.isSymbolicLink() || !cst.isDirectory()) continue;
    folders.push(c);
    // A folder on the way that is a symbolic link (batch 35 review E #4, as v15's drawing step): reading or moving
    // through it would touch another place's files; the cell is left whole and said.
    const link = [`views`, `views/3d`, `views/3d/imported`].map((f) => `${libRel}/${c}/${f}`).find((f) => lstat(join(ctx.kb, f))?.isSymbolicLink());
    if (link) {
      ctx.note(`${libRel}/${c}: left whole (${link} is a symbolic link)`);
      unread.push(c);
      continue;
    }
    const srcRel = `${libRel}/${c}/views/3d/model3d-source.json`;
    const sst = lstat(join(ctx.kb, srcRel));
    if (sst && !sst.isSymbolicLink() && sst.isFile()) {
      const src = readJson<unknown>(join(ctx.kb, srcRel));
      if (isObj(src) && typeof src.file === "string") sourceRefs.set(src.file, [...(sourceRefs.get(src.file) ?? []), c]);
    }
    const rel = `${libRel}/${c}/views/3d/model3d.json`;
    const fst = lstat(join(ctx.kb, rel));
    if (!fst) continue;
    if (fst.isSymbolicLink() || !fst.isFile()) {
      ctx.note(`${rel} is a symbolic link or not a file; not read`);
      continue;
    }
    const text = readText(join(ctx.kb, rel));
    let model3d: unknown;
    try {
      model3d = JSON.parse(text ?? "");
    } catch {
      ctx.note(`${rel} can't be read as JSON; not read`);
      continue;
    }
    if (!isObj(model3d) || !isObj(model3d.stored) || typeof model3d.stored.file !== "string") continue;
    const file = model3d.stored.file.replace(/^\.\//, "");
    const list = refs.get(file) ?? [];
    list.push({ cell: c, rel, text: text!, model3d, stored: model3d.stored, generator: !!model3d.generator });
    refs.set(file, list);
  }

  const unused: string[] = [];
  for (const n of entries(join(ctx.kb, modelsRel))) {
    const fileRel = `${modelsRel}/${n}`;
    const fst = lstat(join(ctx.kb, fileRel));
    if (!fst) continue;
    if (fst.isSymbolicLink() || !fst.isFile()) {
      ctx.note(`${fileRel} is a symbolic link or a folder; left where it is`);
      continue;
    }
    const by = refs.get(`${OLD_LIBRARY_MODELS_DIR}/${n}`) ?? [];
    if (!by.length) {
      const imp = sourceRefs.get(fileRel);
      if (imp) {
        ctx.note(`${fileRel}: the imported STEP ${imp.join(" and ")}'s model3d-source.json names (its 3D view names another); left where it is`);
        continue;
      }
      const maker = madeBy(n, folders);
      if (maker) {
        ctx.note(`${fileRel}: an earlier ${/-r\d+\.step$/.test(n) ? "preview" : "saved 3D"} of ${maker} Niulang keeps for history; left where it is`);
        continue;
      }
      unused.push(fileRel);
      continue;
    }
    if (by.length > 1) {
      ctx.note(`${fileRel} is the 3D model of ${by.map((r) => r.cell).join(" and ")}; left where it is (which cell's is it?)`);
      continue;
    }
    const r = by[0]!;
    if (r.generator) {
      ctx.note(`${fileRel}: ${r.cell}'s generator's preview (Niulang's); left where it is`);
      continue;
    }
    const srcRel = `${libRel}/${r.cell}/views/3d/model3d-source.json`;
    const sst = lstat(join(ctx.kb, srcRel));
    if (!sst || sst.isSymbolicLink() || !sst.isFile()) {
      ctx.note(`${fileRel}: ${r.cell}'s 3D saved from Niulang (no record of an imported source); left where it is`);
      continue;
    }
    planMove(ctx, libRel, fileRel, r, srcRel, backups);
  }

  if (unused.length && unread.length) {
    // A cell not read may name any of them: nothing is trashed in this library.
    ctx.note(`${unused.length} file(s) of ${modelsRel} no cell read names (${unused.map((p) => basename(p)).join(", ")}): left where they are, since ${unread.join(", ")} couldn't be read`);
  } else if (unused.length) {
    // The Qixi trash (D0327's format, server trash.ts): restorable from the Trash like any delete.
    const base = `${ctx.now.replace(/[:.]/g, "-")}-kb-v16-${basename(libRel).replace(/[^\w-]/g, "_")}`;
    let id = base;
    for (let i = 2; lstat(join(ctx.kb, KB_TRASH_DIR, id)) || ctx.planned(`${KB_TRASH_DIR}/${id}/entry.json`); i++) id = `${base}-${i}`;
    const bytes = unused.reduce((s, p) => s + (lstat(join(ctx.kb, p))?.size ?? 0), 0);
    const entry = {
      format: "zhinu-trash/1", id, paths: unused, at: ctx.now, by: ctx.by, origin: "human",
      why: `Unused: no cell's 3D view names it (moved by the kbSchemaVersion 16 migration, Niulang 0234, not by a person)`,
      derived: false, bytes,
    };
    ctx.group(`unused STEPs of ${libRel}`);
    for (const p of unused) ctx.move(p, `${KB_TRASH_DIR}/${id}/files/${p}`);
    ctx.write(`${KB_TRASH_DIR}/${id}/entry.json`, json(entry), undefined);
    ctx.group(undefined);
    ctx.note(`${unused.length} unused file(s) of ${modelsRel} to the trash (${KB_TRASH_DIR}/${id}): ${unused.map((p) => basename(p)).join(", ")}`);
  }
  ctx.prune(modelsRel);
}

/**
 * The cell whose Niulang history file this is, if any (batch 35 review E #2): a feature tree's preview
 * `<base>-r<N>.step` or a saved 3D `<base>-3d-<hash>.step` (kb-niulang cells.ts; older ones are kept there "for
 * history"), `<base>` = the cell's folder name, plus `-<8 hex>` when the name had characters replaced (`cellFilesBase`).
 */
function madeBy(name: string, folders: string[]): string | undefined {
  const m = /^(.+)-(?:r\d+|3d-[0-9a-f]+)\.step$/.exec(name);
  if (!m) return undefined;
  const base = m[1]!;
  return folders.find((f) => base === f || (base.startsWith(`${f}-`) && /^[0-9a-f]{8}$/.test(base.slice(f.length + 1))));
}

function planMove(ctx: StepContext, libRel: string, fileRel: string, r: Ref, srcRel: string, backups: string) {
  const newFile = libraryCellStepFile(r.cell);
  const target = `${libRel}/${newFile}`;
  const leave = (why: string) => ctx.note(`${fileRel}: left where it is (${why})`);
  if (lstat(join(ctx.kb, target)) || ctx.planned(target)) return leave(`${target} is already there`);
  for (const p of [r.rel, srcRel]) if (lstat(join(ctx.kb, `${backups}/${p}`))) return leave(`its backup ${backups}/${p} is already there`);
  const srcText = readText(join(ctx.kb, srcRel));
  if (srcText === undefined) return leave(`${srcRel} can't be read`);
  let src: unknown;
  try {
    src = JSON.parse(srcText);
  } catch {
    return leave(`${srcRel} can't be read as JSON`);
  }
  if (!isObj(src)) return leave(`${srcRel} isn't a record`);
  // The source record stays after Niulang saves the cell's own 3D (cells.ts libraryCellOwn3d writes only model3d.json,
  // batch 35 review E #1): the file is the import only when the record names it (or its hash is the import's).
  const hash0 = typeof r.stored.hash === "string" ? r.stored.hash : undefined;
  if (src.file !== fileRel && !(hash0 && typeof src.sha256 === "string" && src.sha256.startsWith(hash0)))
    return leave(`${r.cell}'s 3D saved from Niulang after an import: ${srcRel} names ${typeof src.file === "string" ? src.file : "another file"}, so both stay`);
  // The hash is kept as it was (the same bytes); one that doesn't match the file is said, not changed.
  const hash = typeof r.stored.hash === "string" ? r.stored.hash : undefined;
  if (hash) {
    const h = createHash("sha256").update(readFileSync(join(ctx.kb, fileRel))).digest("hex");
    if (!h.startsWith(hash)) ctx.note(`${fileRel}: its hash isn't the one ${r.rel} says (${hash}); moved as it is`);
  }
  const model3d = { ...r.model3d, stored: { ...r.stored, file: newFile } };
  const nextSrc = src.file === fileRel ? { ...src, file: target } : src;
  ctx.group(`3D model of ${libRel}/${r.cell}`);
  ctx.write(`${backups}/${r.rel}`, r.text, undefined);
  ctx.write(`${backups}/${srcRel}`, srcText, undefined);
  ctx.move(fileRel, target);
  ctx.write(r.rel, json(model3d), r.text);
  if (nextSrc !== src) ctx.write(srcRel, json(nextSrc), srcText);
  ctx.group(undefined);
  ctx.note(`${fileRel} → ${target} (${r.rel}${nextSrc !== src ? ` and ${srcRel}` : ""} follow; old texts in ${backups}/)`);
}

export const V16_STEPS: V16Step[] = [
  libraryStepStep, // v1 (Niulang 0234): a library cell's stored STEP inside the cell
];

export interface KbV16Migration {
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
 * Bring a knowledge base at kbSchemaVersion 15 to 16 (see the top of this file). `dryRun`: the plan only. Tests:
 * `_crashAfter` stops as a crash would after that many moves / writes.
 */
function migrateKbV16In(kb: string, opts: { dryRun?: boolean; now?: string; by?: string; steps?: V16Step[]; _crashAfter?: number } = {}): KbV16Migration {
  const cfgPath = join(kb, KB_CONFIG_PATH);
  const cfg = readJson<Record<string, unknown>>(cfgPath);
  const from = Number(cfg?.kbSchemaVersion ?? 1);
  const base: KbV16Migration = { already: true, from, to: from, steps: [], moved: [], rewritten: [], notes: [], left: [] };
  // Not a knowledge base, or one not yet at d2's (that migration runs first).
  if (!cfg || from < DRAWING_VIEW_KB_VERSION) return base;
  const all = opts.steps ?? V16_STEPS;
  const recorded = Array.isArray(cfg.kbV16Steps) ? (cfg.kbV16Steps as unknown[]).filter((x): x is string => typeof x === "string") : undefined;
  // A knowledge base made at 16 or later never had a shared models/ written by add_model_file: nothing to do.
  const had = new Set(from >= LIBRARY_STEP_KB_VERSION ? recorded ?? all.map((s) => s.id) : []);
  const todo = all.filter((s) => !had.has(s.id) || kbStepPending(kb, s.id, "v16"));
  if (from >= LIBRARY_STEP_KB_VERSION && !todo.length) return base;
  const now = opts.now ?? new Date().toISOString();
  const by = opts.by ?? "zhinu kb migrate";
  let n = 0;
  const crash = opts._crashAfter === undefined ? undefined : () => {
    if (n++ >= opts._crashAfter!) throw new Error(`kb v16 migration cut short after ${opts._crashAfter} step(s) (test)`);
  };
  const out: KbV16Migration = { already: false, from, to: Math.max(from, LIBRARY_STEP_KB_VERSION), steps: [], moved: [], rewritten: [], notes: [], left: [] };
  for (const step of todo) {
    const r = runKbStep(kb, step, now, by, !!opts.dryRun, crash, "v16");
    out.steps.push({ id: step.id, moves: r.moves.length, edits: r.edits.length, notes: r.notes, left: r.left, ...(r.resumed ? { resumed: true } : {}) });
    out.moved.push(...r.moves);
    out.rewritten.push(...r.edits);
    out.notes.push(...r.notes.map((x) => `${step.id}: ${x}`));
    out.left.push(...r.left.map((x) => `${step.id}: ${x}`));
  }
  if (opts.dryRun) return out;
  const record = `${KB_MIGRATIONS_DIR}/kb-v16-${now.replace(/[:.]/g, "-")}.json`;
  writeAtomic(join(kb, record), json({ kind: "migration", migration: "kb-v16", decisions: [...new Set(todo.flatMap((s) => s.decisions))], from, to: out.to, at: now, by, steps: out.steps, moved: out.moved, rewritten: [...new Set(out.rewritten)].sort(), notes: out.notes, left: out.left }));
  const cur = readJson<Record<string, unknown>>(cfgPath) ?? cfg;
  const steps = [...new Set([...had, ...todo.map((t) => t.id)])];
  writeAtomic(cfgPath, json({ ...cur, kbSchemaVersion: Math.max(Number(cur.kbSchemaVersion ?? 1), out.to), kbV16Steps: steps }));
  return { ...out, record };
}

/** Held to its folder: a path a file made up can't lead out of it (confined-fs.ts). */
export function migrateKbV16(...a: Parameters<typeof migrateKbV16In>): ReturnType<typeof migrateKbV16In> {
  return inFolder(a[0], () => migrateKbV16In(...a));
}
