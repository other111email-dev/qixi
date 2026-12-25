/**
 * Batch 37 X1's migration (kbSchemaVersion 17 → 18; Qixi Q0036): the datasheet as records.
 *
 * One step (`V18_STEPS`), with batch 31's crash-safe machinery (cell-layout.ts `runKbStep`, tag "v18"), one group per
 * cell (all or nothing: an old file goes to the backups only with the records that take its contents written):
 *   - `<cell>/views/datasheet/datasheet.json` (D0135, datasheetSchemaVersion 1–3) → `datasheet.jsonl` (schemaVersion 4):
 *     pins, characteristics, figures (points → `data/<id>.csv`), drawings, revisions (→ older sources), disputes
 *     (→ issues), edits → records, each with its provenance; the reading's `extraction` → the plain-code records' `how`.
 *     The old file to `_kb/local/backups/kb-v18/<path>`.
 *   - The view's PDFs → `views/datasheet/source/` (the header's sources say which is which; still kept in git, Q0023).
 *   - `<cell>/knowledge/family.json` (D0386) → the `ordering` record (parameters, part number template; constraints kept
 *     as rules with a `missing` issue: no rule is turned into a claim by guessing, an agent does that citing the page,
 *     p1), `data` → `data/family.csv` + a `variants` record + one claim per column. A single fixed part (only a fixed
 *     `value` that the symbol's Value already has) → nothing written. The old file to the backups in every case.
 *   - A library cell's `table.jsonl` (ordering codes, M5) → `data/ordering.csv` + a `variants` record (role ordering).
 *   - The cell's README loses what the header now holds (`datasheet` / `datasheetFile` when they are the kept copy,
 *     a datasheet `source` line, the variant names in `keywords`), and every path to a moved PDF in the cell's own text
 *     files (README, symbol's Datasheet field, model entries) follows.
 *   - `common/datasheets/<slug>/` (readings no cell has yet) the same way, in place.
 * Nothing is deleted. A symbolic link is never read, followed or moved. Which steps a knowledge base has had is in
 * `kb.json` (`kbV18Steps`); the version is bumped last; the log is `_kb/local/migrations/kb-v18-<time>.json`.
 * Idempotent: a second run finds no datasheet.json, family.json or library table.jsonl and changes nothing.
 */
import { createHash } from "node:crypto";
import { inFolder, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "./confined-fs.ts";
import { basename, dirname, join } from "node:path";
import { datasheetSlug, datasheetViewText, migrateReadingV3, parseDatasheetView, quantityFor, type DatasheetView } from "@zhinu/core";
import {
  DATASHEET_RECORDS_KB_VERSION, emptyHeader, familyFromRecords, familyHasContent, type FamilyJson, familyToRecords, familyVariantNames, frontMatterText, KB_BACKUPS_DIR, KB_CONFIG_PATH, KB_MIGRATIONS_DIR,
  LIBRARY_STEP_KB_VERSION, OLD_DATASHEETS_DIR, parseDatasheetRecords, parseFrontMatter, trimReadmeFm,
} from "@zhinu/kb";
import { cellFolders, kbStepPending, rewritePaths, runKbStep, type StepContext, type V6Step } from "./cell-layout.ts";

const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
const lstat = (p: string) => {
  try {
    return lstatSync(p);
  } catch {
    return undefined;
  }
};
const isLink = (p: string) => !!lstat(p)?.isSymbolicLink();
const isFile = (p: string) => {
  const s = lstat(p);
  return !!s && !s.isSymbolicLink() && s.isFile();
};
const isDir = (p: string) => {
  const s = lstat(p);
  return !!s && !s.isSymbolicLink() && s.isDirectory();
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
const entries = (p: string) => {
  try {
    return readdirSync(p).sort();
  } catch {
    return [];
  }
};
function writeAtomic(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${basename(path)}.qixi-tmp-${process.pid}`);
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const sha = (p: string) => createHash("sha256").update(readFileSync(p)).digest("hex");

export type V18Step = V6Step;
export const V18_BACKUP = `${KB_BACKUPS_DIR}/kb-v18`;
const MIGRATION_BY = { kind: "extracted" as const, id: "zhinu kb migrate", how: "kbSchemaVersion 18 migration (Qixi Q0036) from knowledge/family.json / table.jsonl" };

/** What one view folder (a cell's views/datasheet, or common/datasheets/<slug>) became. */
export interface V18Converted {
  view: string;
  cell?: string;
  reading?: string;
  family?: "records" | "fixed part: nothing to keep" | "left";
  table?: boolean;
  records: number;
  pdfs: string[];
}

/** Every path a step writes or moves stays under the knowledge base and never goes through a link. */
const linkedOnPath = (kb: string, rel: string) => {
  const parts = rel.split("/");
  for (let i = 1; i <= parts.length; i++) if (isLink(join(kb, parts.slice(0, i).join("/")))) return parts.slice(0, i).join("/");
  return undefined;
};

/** The cell's text files a moved PDF may be named in (README and its views' JSON / JSONL; not history, derived, runs). */
function cellTextFiles(kb: string, rel: string, depth = 0, out: string[] = []): string[] {
  if (depth > 6) return out;
  for (const n of entries(join(kb, rel))) {
    if (n.startsWith(".") || n === "history" || n === "derived" || n === "runs") continue;
    const r = `${rel}/${n}`;
    const st = lstat(join(kb, r));
    if (!st || st.isSymbolicLink()) continue;
    if (st.isDirectory()) cellTextFiles(kb, r, depth + 1, out);
    else if (st.isFile() && /\.(md|json|jsonl)$/i.test(n) && st.size < 4 * 1024 * 1024) out.push(r);
  }
  return out;
}

/** A family that is one fixed part whose fixed value the symbol already has (TPS-24-360W, ZHO-0420S-05A4.5): nothing to keep. */
function fixedPartOnSymbol(kb: string, cellDir: string, f: FamilyJson): boolean {
  if (f.data || f.mpn || f.table || f.constraints?.length) return false;
  const params = Object.entries(f.parameters ?? {});
  if (params.length !== 1 || params[0]![0] !== "value") return false;
  const p = params[0]![1] as Record<string, unknown>;
  if (p.fixed !== true || typeof p.default !== "string") return false;
  const sym = readJson<{ symbol?: { fields?: Record<string, unknown>; value?: unknown } }>(join(kb, cellDir, "views/symbol/symbol.json"));
  const fields = sym?.symbol?.fields ?? {};
  const value = typeof fields["Value"] === "string" ? fields["Value"] : typeof sym?.symbol?.value === "string" ? sym.symbol.value : undefined;
  return value === p.default;
}

/**
 * Plan one view folder (`view`, relative) of a cell (`cellDir`; undefined for common/datasheets/<slug>): its reading,
 * PDFs, the cell's family and table, its README. Returns what it plans, or undefined when there's nothing to do.
 */
function planView(ctx: StepContext, view: string, cellDir: string | undefined, out: V18Converted[]): void {
  const kb = ctx.kb;
  const recordsRel = `${view}/datasheet.jsonl`;
  const oldReading = cellDir ? `${view}/datasheet.json` : (() => {
    const slug = basename(view);
    return `${view}/${slug}.datasheet.json`;
  })();
  const familyRel = cellDir ? `${cellDir}/knowledge/family.json` : undefined;
  const tableRel = cellDir?.startsWith("libraries/") ? `${cellDir}/table.jsonl` : undefined;
  const hasReading = isFile(join(kb, oldReading));
  const hasFamily = !!familyRel && isFile(join(kb, familyRel));
  const hasTable = !!tableRel && isFile(join(kb, tableRel));
  if (!hasReading && !hasFamily && !hasTable) return;
  const linked = [view, recordsRel, familyRel, tableRel].filter((x): x is string => !!x).map((x) => linkedOnPath(kb, x)).find(Boolean);
  if (linked) {
    ctx.note(`${view}: ${linked} is a symbolic link; left as it is`);
    return;
  }
  const res: V18Converted = { view, ...(cellDir ? { cell: cellDir } : {}), records: 0, pdfs: [] };
  // 1. The records: the existing datasheet.jsonl (a re-run after a cut-short run, or one written by tools), else the reading's.
  let v: DatasheetView | undefined;
  const pdfMoves = new Map<string, string>();
  if (hasReading) {
    const raw = readJson<unknown>(join(kb, oldReading));
    if (raw === undefined) {
      ctx.note(`${oldReading} can't be read as JSON; left where it is`);
      return;
    }
    if (isFile(join(kb, recordsRel)) || ctx.planned(recordsRel)) {
      ctx.note(`${view}: has both datasheet.json and datasheet.jsonl; datasheet.json left where it is (look at both, keep one)`);
      return;
    }
    try {
      v = migrateReadingV3(raw, view);
    } catch (e) {
      ctx.note(`${oldReading}: ${(e as Error).message.split("\n")[0]}; left where it is`);
      return;
    }
    res.reading = oldReading;
  } else if (isFile(join(kb, recordsRel))) {
    // No datasheet.json but a datasheet.jsonl already (written by the record tools or a library save before this ran):
    // the family's records join it; it is never replaced by the family's alone (fixA).
    try {
      const text = readText(join(kb, recordsRel)) ?? "";
      v = parseDatasheetView(text);
      if (!parseDatasheetRecords(text).header) throw new Error("its header line can't be read");
    } catch (e) {
      ctx.note(`${recordsRel}: ${(e as Error).message.split("\n")[0]}; ${familyRel ?? tableRel ?? view} left where it is`);
      return;
    }
  }
  // 2. PDFs at the view's top → source/ (the header's kept paths follow).
  for (const f of entries(join(kb, view))) {
    if (!/\.pdf$/i.test(f) || f.startsWith(".")) continue;
    const src = `${view}/${f}`;
    if (!isFile(join(kb, src))) continue;
    let dst = `${view}/source/${f}`;
    for (let k = 2; lstat(join(kb, dst)) || ctx.planned(dst); k++) dst = `${view}/source/${f.replace(/\.pdf$/i, "")}-${k}.pdf`;
    pdfMoves.set(src, dst);
    res.pdfs.push(dst);
  }
  if (v) {
    for (const s of v.header.sources) {
      const to = s.kept ? pdfMoves.get(s.kept) : undefined;
      if (to) Object.assign(s, { kept: to, file: to.slice(view.length + 1) });
      else if (s.kept && !s.file && s.kept.startsWith(`${view}/source/`)) s.file = s.kept.slice(view.length + 1);
    }
    // A PDF the reading doesn't name yet (a revision kept under its hash): a source of its own when its sha matches one.
    for (const [from, to] of pdfMoves) {
      if (v.header.sources.some((s) => s.kept === to)) continue;
      const h = sha(join(kb, from));
      const s = v.header.sources.find((x) => x.sha256 === h && !x.kept);
      if (s) Object.assign(s, { kept: to, file: to.slice(view.length + 1) });
    }
  }
  // 3. The family and the library table.
  let familyDone: V18Converted["family"];
  if (hasFamily || hasTable) {
    const fam: FamilyJson = hasFamily ? readJson<FamilyJson>(join(kb, familyRel!)) ?? {} : {};
    if (hasFamily && readText(join(kb, familyRel!)) !== undefined && readJson(join(kb, familyRel!)) === undefined) {
      ctx.note(`${familyRel} can't be read as JSON; left where it is`);
      familyDone = "left";
    }
    if (hasTable && familyDone !== "left") {
      const lines = (readText(join(kb, tableRel!)) ?? "").split("\n").filter((l) => l.trim());
      try {
        const rows = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
        if (rows[0]?.kind !== "table") throw new Error("its first line isn't the header");
        fam.table = { columns: (rows[0].columns as string[]) ?? [], rows: rows.slice(1) as NonNullable<FamilyJson["table"]>["rows"] };
        res.table = true;
      } catch (e) {
        ctx.note(`${tableRel}: ${(e as Error).message}; left where it is`);
        familyDone = "left";
      }
    }
    if (familyDone !== "left") {
      if (cellDir && !fam.table && fixedPartOnSymbol(kb, cellDir, fam)) familyDone = "fixed part: nothing to keep";
      else if (familyHasContent(fam)) {
        v ??= { header: emptyHeader(readCellName(kb, cellDir) ?? basename(view)), records: [], kept: [], problems: [], files: {} };
        const src = v.header.sources.find((s) => !s.replaced)?.id;
        const by = { ...MIGRATION_BY, at: ctx.now };
        const { records, files } = familyToRecords(fam, by, src, (n, l) => quantityFor(n) ?? (l ? quantityFor(l) : undefined));
        // Records the view already has (a re-run) aren't doubled.
        const have = new Set(v.records.map((r) => `${r.kind}:${r.id}`));
        v.records.push(...records.filter((r) => !have.has(`${r.kind}:${r.id}`)));
        for (const [p, t] of Object.entries(files)) v.files[p] ??= t;
        familyDone = "records";
      } else familyDone = "fixed part: nothing to keep";
    }
    res.family = familyDone;
  }
  // 4. Write it, one group per view: records and data files first, then the old files to the backups.
  ctx.group(view);
  if (v) {
    ctx.write(recordsRel, datasheetViewText(v), readText(join(kb, recordsRel)));
    res.records = v.records.length;
    for (const [p, t] of Object.entries(v.files)) {
      const rel = `${view}/${p}`;
      if (lstat(join(kb, rel)) && readText(join(kb, rel)) !== t) {
        ctx.note(`${rel} is there already and differs; kept, the migration's copy not written`);
        continue;
      }
      ctx.write(rel, t, readText(join(kb, rel)));
    }
  }
  if (hasReading) ctx.move(oldReading, `${V18_BACKUP}/${oldReading}`);
  if (familyDone && familyDone !== "left") {
    if (hasFamily) ctx.move(familyRel!, `${V18_BACKUP}/${familyRel}`);
    if (hasTable) ctx.move(tableRel!, `${V18_BACKUP}/${tableRel}`);
  }
  for (const [from, to] of pdfMoves) ctx.move(from, to);
  // 5. Paths to the moved PDFs in the cell's text files, and the README's fields the header now holds.
  if (cellDir) {
    const readmeRel = `${cellDir}/README.md`;
    for (const f of cellTextFiles(kb, cellDir)) {
      if (f === oldReading || f === familyRel || f === recordsRel) continue;
      const t = readText(join(kb, f));
      if (t === undefined) continue;
      let n = pdfMoves.size ? rewritePaths(t, pdfMoves) : t;
      if (f === readmeRel && v) {
        try {
          const { fm, body } = parseFrontMatter(n);
          const trimmed = trimReadmeFm(fm, v.header, familyVariantNames(familyFromRecords(v.records, v.files)));
          if (JSON.stringify(trimmed) !== JSON.stringify(fm)) n = frontMatterText(trimmed, body);
        } catch {
          ctx.note(`${readmeRel}: front matter can't be read; left as it is`);
        }
      }
      if (n !== t) ctx.write(f, n, t);
    }
  }
  ctx.group(undefined);
  if (cellDir) ctx.prune(`${cellDir}/knowledge`);
  ctx.note(`${view}: ${[res.reading ? `${res.reading} → datasheet.jsonl` : "", res.family ? `family: ${res.family}` : "", res.table ? "table.jsonl → data/ordering.csv" : "", res.pdfs.length ? `${res.pdfs.length} PDF(s) → source/` : ""].filter(Boolean).join("; ")}`);
  out.push(res);
}

function readCellName(kb: string, cellDir: string | undefined): string | undefined {
  if (!cellDir) return undefined;
  try {
    const { fm } = parseFrontMatter(readText(join(kb, cellDir, "README.md")) ?? "");
    const s = isObj(fm.sourcing) && typeof fm.sourcing.mpn === "string" ? fm.sourcing.mpn : undefined;
    return s ?? (typeof fm.name === "string" ? fm.name : undefined);
  } catch {
    return undefined;
  }
}

/** The step: every cell's datasheet view (and family, library table), then common/datasheets/<slug>/. */
export function datasheetRecordsStep(out: V18Converted[]): V18Step {
  return {
    id: "datasheet-records",
    decisions: ["Q0036", "Q0023", "D0135", "D0386"],
    plan(ctx) {
      for (const d of cellFolders(ctx.kb)) {
        if (isLink(join(ctx.kb, d))) continue;
        planView(ctx, `${d}/views/datasheet`, d, out);
      }
      const root = OLD_DATASHEETS_DIR;
      if (isLink(join(ctx.kb, root)) || isLink(join(ctx.kb, dirname(root)))) ctx.note(`${root} is a symbolic link: its readings aren't migrated`);
      else for (const slug of entries(join(ctx.kb, root))) if (isDir(join(ctx.kb, root, slug)) && slug === datasheetSlug(slug)) planView(ctx, `${root}/${slug}`, undefined, out);
    },
  };
}

export interface KbV18Migration {
  already: boolean;
  from: number;
  to: number;
  steps: { id: string; moves: number; edits: number; notes: string[]; left: string[]; resumed?: boolean }[];
  moved: { from: string; to: string }[];
  rewritten: string[];
  notes: string[];
  left: string[];
  converted: V18Converted[];
  record?: string;
}

/** Bring a knowledge base at kbSchemaVersion 17 to 18 (see the top of this file). `dryRun`: the plan only. */
function migrateKbV18In(kb: string, opts: { dryRun?: boolean; now?: string; by?: string; _crashAfter?: number } = {}): KbV18Migration {
  const cfgPath = join(kb, KB_CONFIG_PATH);
  const cfg = readJson<Record<string, unknown>>(cfgPath);
  const from = Number(cfg?.kbSchemaVersion ?? 1);
  const base: KbV18Migration = { already: true, from, to: from, steps: [], moved: [], rewritten: [], notes: [], left: [], converted: [] };
  if (!cfg || from < LIBRARY_STEP_KB_VERSION) return base;
  const converted: V18Converted[] = [];
  const all = [datasheetRecordsStep(converted)];
  const recorded = Array.isArray(cfg.kbV18Steps) ? (cfg.kbV18Steps as unknown[]).filter((x): x is string => typeof x === "string") : undefined;
  const had = new Set(from >= DATASHEET_RECORDS_KB_VERSION ? recorded ?? all.map((s) => s.id) : []);
  const todo = all.filter((s) => !had.has(s.id) || kbStepPending(kb, s.id, "v18"));
  if (from >= DATASHEET_RECORDS_KB_VERSION && !todo.length) return base;
  const now = opts.now ?? new Date().toISOString();
  const by = opts.by ?? "zhinu kb migrate";
  let n = 0;
  const crash = opts._crashAfter === undefined ? undefined : () => {
    if (n++ >= opts._crashAfter!) throw new Error(`kb v18 migration cut short after ${opts._crashAfter} step(s) (test)`);
  };
  const out: KbV18Migration = { already: false, from, to: Math.max(from, DATASHEET_RECORDS_KB_VERSION), steps: [], moved: [], rewritten: [], notes: [], left: [], converted };
  for (const step of todo) {
    const r = runKbStep(kb, step, now, by, !!opts.dryRun, crash, "v18");
    out.steps.push({ id: step.id, moves: r.moves.length, edits: r.edits.length, notes: r.notes, left: r.left, ...(r.resumed ? { resumed: true } : {}) });
    out.moved.push(...r.moves);
    out.rewritten.push(...r.edits);
    out.notes.push(...r.notes.map((x) => `${step.id}: ${x}`));
    out.left.push(...r.left.map((x) => `${step.id}: ${x}`));
  }
  if (opts.dryRun) return out;
  const record = `${KB_MIGRATIONS_DIR}/kb-v18-${now.replace(/[:.]/g, "-")}.json`;
  writeAtomic(join(kb, record), json({ kind: "migration", migration: "kb-v18", decisions: [...new Set(todo.flatMap((s) => s.decisions))], from, to: out.to, at: now, by, steps: out.steps, moved: out.moved, rewritten: [...new Set(out.rewritten)].sort(), notes: out.notes, left: out.left, converted }));
  const cur = readJson<Record<string, unknown>>(cfgPath) ?? cfg;
  const steps = [...new Set([...had, ...todo.map((t) => t.id)])];
  writeAtomic(cfgPath, json({ ...cur, kbSchemaVersion: Math.max(Number(cur.kbSchemaVersion ?? 1), out.to), kbV18Steps: steps }));
  return { ...out, record };
}

/** Held to its folder: a path a file made up can't lead out of it (confined-fs.ts). */
export function migrateKbV18(...a: Parameters<typeof migrateKbV18In>): ReturnType<typeof migrateKbV18In> {
  return inFolder(a[0], () => migrateKbV18In(...a));
}
