/**
 * Batch 33 m1's migration (kbSchemaVersion 10 → 11; Qixi Q0023): a part's datasheet is a view of its cell.
 *
 * One shared step list, `V11_STEPS`, like batch 32's `V9_STEPS` / `V10_STEPS`:
 *   1. `datasheet-view`  (M, m1)  every reading kept in `common/datasheets/<slug>/` (D0387) whose part has a cell →
 *                                 that cell's `views/datasheet/` (the reading as `datasheet.json`, the PDF beside it,
 *                                 kept in git: the old `.gitignore` goes); a reading no cell has stays where it is
 *                                 (reported), its `.gitignore` goes too. The g13 pilot's hand-copied `<cell>/datasheet/`
 *                                 folders → the same view; a PDF identical (sha256) to one already there goes to the
 *                                 backups and its path points at the kept one.
 *
 * The same crash-safe machinery as batch 31's (cell-layout.ts `runKbStep`, tag "v11"): the step's whole plan goes to
 * `_kb/local/migrations/.v11-<step>-pending.json` before anything changes; a run that finds one finishes it first, so a
 * crash halfway and a second start end in the same place. **A backup first, nothing deleted:** every old file that
 * isn't moved into a view goes to `_kb/local/backups/kb-v11/<its path>` (an old reading whose paths are rewritten, a
 * `.gitignore`, a duplicate PDF, a file whose paths are rewritten, as it was). Which steps a knowledge base has had is in `kb.json` (`kbV11Steps`). The version is
 * bumped last; the log is `_kb/local/migrations/kb-v11-<time>.json`. Paths naming a moved file (READMEs' `datasheet` and
 * `datasheetFile.path`, knowledge, a placed part's Datasheet field) follow it; history, runs and chat/ never.
 */
import { createHash } from "node:crypto";
import { inFolder, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "./confined-fs.ts";
import { basename, dirname, join } from "node:path";
import { DATASHEET_VIEW_KB_VERSION, CONFIG_VIEW_KB_VERSION, KB_BACKUPS_DIR, KB_CONFIG_PATH, KB_MIGRATIONS_DIR, OLD_DATASHEETS_DIR, PILOT_DATASHEET_DIR } from "@zhinu/kb";
import { cellFolders, kbStepPending, rewritePaths, runKbStep, type StepContext, type V6Move, type V6Step } from "./cell-layout.ts";
import { datasheetCellFor, datasheetViewDir, datasheetViewFile, oldReadingFile } from "./datasheet-view.ts";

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
const sha = (p: string) => createHash("sha256").update(readFileSync(p)).digest("hex");
function writeAtomic(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${basename(path)}.qixi-tmp-${process.pid}`);
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

export type V11Step = V6Step;

/** Where the old files go (nothing is deleted). */
export const V11_BACKUP = `${KB_BACKUPS_DIR}/kb-v11`;

/** The text files that may name an old datasheet path; never runs, history, derived, _kb/local or chat/. */
function textFiles(kb: string, rel = "", depth = 0, out: string[] = []): string[] {
  if (depth > 10) return out;
  for (const n of entries(join(kb, rel))) {
    if (n.startsWith(".") || n === "node_modules" || n === "history" || n === "derived" || n === "runs") continue;
    const r = rel ? `${rel}/${n}` : n;
    if (r === "_kb/local" || r === "_kb/index" || r === "_kb/backups" || r === "chat") continue;
    const st = lstat(join(kb, r));
    if (!st) continue;
    if (st.isDirectory()) textFiles(kb, r, depth + 1, out);
    else if (st.isFile() && /\.(md|json|jsonl)$/i.test(n) && st.size < 4 * 1024 * 1024) out.push(r);
  }
  return out;
}

/** M (m1, Q0023): the datasheet view. */
export const datasheetViewStep: V11Step = {
  id: "datasheet-view",
  decisions: ["Q0023", "D0387", "Q0008"],
  plan(ctx: StepContext) {
    const { kb } = ctx;
    const pathMoves = new Map<string, string>();
    /** Per view folder: the PDFs it will hold, by sha256 → their path (so a pilot copy of the same PDF isn't kept twice). */
    const held = new Map<string, Map<string, string>>();
    const taken = new Map<string, Set<string>>();
    const hold = (view: string) => {
      if (!held.has(view)) {
        const m = new Map<string, string>(), t = new Set<string>();
        for (const f of entries(join(kb, view))) {
          t.add(f);
          if (/\.pdf$/i.test(f) && isFile(join(kb, view, f))) m.set(sha(join(kb, view, f)), `${view}/${f}`);
        }
        held.set(view, m);
        taken.set(view, t);
      }
      return { pdfs: held.get(view)!, names: taken.get(view)! };
    };
    const freeName = (view: string, f: string, prefix: string) => {
      const { names } = hold(view);
      let n = f;
      for (let i = 1; names.has(n); i++) n = i === 1 ? `${prefix}-${f}` : `${prefix}${i}-${f}`;
      names.add(n);
      return n;
    };

    // 1. common/datasheets/<slug>/ → the cell's views/datasheet/.
    const root = OLD_DATASHEETS_DIR;
    const rootLinked = isLink(join(kb, root)) || isLink(join(kb, dirname(root)));
    if (rootLinked) ctx.note(`${isLink(join(kb, root)) ? root : dirname(root)} is a symbolic link: its readings aren't migrated (they may be outside the knowledge base)`);
    for (const slug of rootLinked ? [] : entries(join(kb, root))) {
      const dir = `${root}/${slug}`;
      if (!isDir(join(kb, dir))) continue;
      const readingRel = oldReadingFile(slug);
      const doc = isFile(join(kb, readingRel)) ? readJson<Record<string, unknown>>(join(kb, readingRel)) : undefined;
      const part = isObj(doc) && isObj(doc.part) ? doc.part : undefined;
      const mpn = part && typeof part.mpn === "string" ? part.mpn : undefined;
      const aliases = isObj(doc) && Array.isArray(doc.aliases) ? (doc.aliases as unknown[]).filter((a): a is string => typeof a === "string") : [];
      const cell = mpn ? datasheetCellFor(kb, { mpn, aliases, slug }) : undefined;
      const names = entries(join(kb, dir));
      // A .gitignore (D0387's `*.pdf`) goes in every case: the PDFs are kept in git now (Q0023).
      if (names.includes(".gitignore") && isFile(join(kb, dir, ".gitignore"))) ctx.move(`${dir}/.gitignore`, `${V11_BACKUP}/${dir}/.gitignore`);
      if (!cell || !mpn) {
        ctx.note(`${dir}: ${mpn ? `no cell has ${mpn} yet` : "no reading in it"}; left where it is (it moves into a cell's datasheet view when one has the part)`);
        continue;
      }
      const view = datasheetViewDir(cell.dir);
      if (isFile(join(kb, datasheetViewFile(cell.dir))) || ctx.planned(datasheetViewFile(cell.dir))) {
        ctx.note(`${dir}: ${cell.dir} has a reading already; left where it is`);
        continue;
      }
      // All or nothing per reading (M review fix 6): the old reading goes to the backups only with the new one written.
      ctx.group(dir);
      const local = new Map<string, string>();
      for (const f of names) {
        if (f === ".gitignore" || f === `${slug}.datasheet.json` || f.startsWith(".")) continue;
        const src = `${dir}/${f}`;
        if (isLink(join(kb, src)) || !isFile(join(kb, src))) {
          ctx.note(`${src}: not a plain file; left where it is`);
          continue;
        }
        const dst = `${view}/${freeName(view, f, slug)}`;
        if (/\.pdf$/i.test(f)) hold(view).pdfs.set(sha(join(kb, src)), dst);
        ctx.move(src, dst);
        local.set(src, dst);
        pathMoves.set(src, dst);
      }
      // The reading: written in the view with its own paths (source.kept) following, the old file to the backups.
      const text = readText(join(kb, readingRel))!;
      ctx.write(datasheetViewFile(cell.dir), rewritePaths(text, local), undefined);
      hold(view).names.add("datasheet.json");
      ctx.move(readingRel, `${V11_BACKUP}/${readingRel}`);
      ctx.group(undefined);
      pathMoves.set(readingRel, datasheetViewFile(cell.dir));
      ctx.prune(dir);
      ctx.note(`${dir}/ → ${view}/ (${mpn}, cell ${cell.id})`);
    }
    if (!rootLinked && isDir(join(kb, root))) {
      ctx.prune(root);
      ctx.prune(dirname(root));
    }

    // 2. The pilot's hand-copied <cell>/datasheet/ → <cell>/views/datasheet/.
    for (const c of cellFolders(kb)) {
      const dir = `${c}/${PILOT_DATASHEET_DIR}`;
      if (isLink(join(kb, dir))) {
        ctx.note(`${dir} is a symbolic link: left as it is`);
        continue;
      }
      if (!isDir(join(kb, dir))) continue;
      const names = entries(join(kb, dir)).filter((f) => !f.startsWith("."));
      if (!names.some((f) => /\.pdf$/i.test(f))) {
        ctx.note(`${dir}: has no PDF; left as it is`);
        continue;
      }
      const view = datasheetViewDir(c);
      for (const f of names) {
        const src = `${dir}/${f}`;
        if (isLink(join(kb, src)) || !isFile(join(kb, src))) {
          ctx.note(`${src}: not a plain file; left where it is`);
          continue;
        }
        const same = /\.pdf$/i.test(f) ? hold(view).pdfs.get(sha(join(kb, src))) : undefined;
        if (same) {
          ctx.move(src, `${V11_BACKUP}/${src}`);
          pathMoves.set(src, same);
          ctx.note(`${src}: the same PDF as ${same}; the copy goes to the backups`);
          continue;
        }
        const dst = `${view}/${freeName(view, f, "pilot")}`;
        if (/\.pdf$/i.test(f)) hold(view).pdfs.set(sha(join(kb, src)), dst);
        ctx.move(src, dst);
        pathMoves.set(src, dst);
        ctx.note(`${src} → ${dst}`);
      }
      ctx.prune(dir);
    }

    // 3. Paths naming a moved file (READMEs, knowledge, placed parts' Datasheet fields) follow it.
    if (!pathMoves.size) return;
    for (const f of textFiles(kb)) {
      if (ctx.planned(f)) continue;
      const t = readText(join(kb, f));
      if (t === undefined || ![...pathMoves.keys()].some((k) => t.includes(k))) continue;
      const n = rewritePaths(t, pathMoves);
      if (n === t) continue;
      // A backup first (trial fix, batch 33 finding 3): the file as it was goes to the backups before it is rewritten.
      const to = `${V11_BACKUP}/${f}`;
      if (!ctx.planned(to) && readText(join(kb, to)) === undefined) ctx.write(to, t, undefined); // an older backup is never overwritten
      ctx.write(f, n, t);
    }
  },
};

/** Batch 33's steps, in order. **Other items add theirs here**, each in its own line. */
export const V11_STEPS: V11Step[] = [
  datasheetViewStep, // M (m1, Q0023): common/datasheets/ and <cell>/datasheet/ → views/datasheet/
];

export interface KbV11Migration {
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
 * Bring a knowledge base at kbSchemaVersion 10 to 11 (see the top of this file). `dryRun`: the plan only. Tests:
 * `_crashAfter` stops as a crash would after that many moves / writes.
 */
function migrateKbV11In(kb: string, opts: { dryRun?: boolean; now?: string; by?: string; steps?: V11Step[]; _crashAfter?: number } = {}): KbV11Migration {
  const cfgPath = join(kb, KB_CONFIG_PATH);
  const cfg = readJson<Record<string, unknown>>(cfgPath);
  const from = Number(cfg?.kbSchemaVersion ?? 1);
  const base: KbV11Migration = { already: true, from, to: from, steps: [], moved: [], rewritten: [], notes: [], left: [] };
  // Not a knowledge base, or one not yet at g9's (that migration runs first).
  if (!cfg || from < CONFIG_VIEW_KB_VERSION) return base;
  const all = opts.steps ?? V11_STEPS;
  const recorded = Array.isArray(cfg.kbV11Steps) ? (cfg.kbV11Steps as unknown[]).filter((x): x is string => typeof x === "string") : undefined;
  const had = new Set(from >= DATASHEET_VIEW_KB_VERSION ? recorded ?? [] : []);
  const todo = all.filter((s) => !had.has(s.id) || kbStepPending(kb, s.id, "v11"));
  if (from >= DATASHEET_VIEW_KB_VERSION && !todo.length) return base;
  const now = opts.now ?? new Date().toISOString();
  const by = opts.by ?? "zhinu kb migrate";
  let n = 0;
  const crash = opts._crashAfter === undefined ? undefined : () => {
    if (n++ >= opts._crashAfter!) throw new Error(`kb v11 migration cut short after ${opts._crashAfter} step(s) (test)`);
  };
  const out: KbV11Migration = { already: false, from, to: Math.max(from, DATASHEET_VIEW_KB_VERSION), steps: [], moved: [], rewritten: [], notes: [], left: [] };
  for (const step of todo) {
    const r = runKbStep(kb, step, now, by, !!opts.dryRun, crash, "v11");
    out.steps.push({ id: step.id, moves: r.moves.length, edits: r.edits.length, notes: r.notes, left: r.left, ...(r.resumed ? { resumed: true } : {}) });
    out.moved.push(...r.moves);
    out.rewritten.push(...r.edits);
    out.notes.push(...r.notes.map((x) => `${step.id}: ${x}`));
    out.left.push(...r.left.map((x) => `${step.id}: ${x}`));
  }
  if (opts.dryRun) return out;
  const record = `${KB_MIGRATIONS_DIR}/kb-v11-${now.replace(/[:.]/g, "-")}.json`;
  writeAtomic(join(kb, record), json({ kind: "migration", migration: "kb-v11", decisions: [...new Set(todo.flatMap((s) => s.decisions))], from, to: out.to, at: now, by, steps: out.steps, moved: out.moved, rewritten: [...new Set(out.rewritten)].sort(), notes: out.notes, left: out.left }));
  const cur = readJson<Record<string, unknown>>(cfgPath) ?? cfg;
  const steps = [...new Set([...had, ...todo.map((t) => t.id)])];
  writeAtomic(cfgPath, json({ ...cur, kbSchemaVersion: Math.max(Number(cur.kbSchemaVersion ?? 1), out.to), kbV11Steps: steps }));
  return { ...out, record };
}

/** Held to its folder: a path a file made up can't lead out of it (confined-fs.ts). */
export function migrateKbV11(...a: Parameters<typeof migrateKbV11In>): ReturnType<typeof migrateKbV11In> {
  return inFolder(a[0], () => migrateKbV11In(...a));
}
