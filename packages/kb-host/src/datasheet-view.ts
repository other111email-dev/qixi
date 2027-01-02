/**
 * The datasheet view (Qixi Q0023, batch 33 m1, b2): where a part's datasheet lives, shared by the kbSchemaVersion 11
 * migration (kb-v11.ts) and the datasheet tools (packages/server/src/datasheet.ts), so both put a reading in the same
 * place.
 *
 *   <cell>/views/datasheet/datasheet.json     the reading (was common/datasheets/<slug>/<slug>.datasheet.json, D0387)
 *   <cell>/views/datasheet/<the maker's>.pdf  the PDF, kept in git (Ben, 2026-12-11: "why don't just include it for
 *                                             convinience, that way in future if maker url goes down we'll still have
 *                                             it"; supersedes D0387's `.gitignore`)
 *   <cell>/views/datasheet/knowledge/         what was learned reading it
 *   <cell>/views/datasheet/derived/           page text and images (git-ignored, as every derived/)
 *
 * Which cell a reading belongs to: the cell whose README names it (`datasheetFile.reading`, or a `datasheet` /
 * `datasheetFile.path` inside the reading's old folder), else the cell its part number belongs to (model-cells.ts's
 * rule: a library cell by name, part number or alternate, then a project cell). A reading no cell has yet stays in
 * `common/datasheets/<slug>/` until one does (it moves when a person keeps the family made from it).
 */
import { lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from "./confined-fs.ts";
import { basename, dirname, join } from "node:path";
import { datasheetFindings, linkFindings, type DatasheetFinding, type DatasheetView, datasheetSlug, datasheetViewText, migrateReadingV3, parseDatasheetView, viewDataFiles } from "@zhinu/core";
import { DATASHEET_RECORDS_FILE, DATASHEET_VIEW, DATASHEET_VIEW_FILE, isDataFile, OLD_DATASHEETS_DIR, parseDatasheetRecords, spliceFamilyRecords, VIEWS_DIR } from "@zhinu/kb";
import { cellFolders, rewritePaths } from "./cell-layout.ts";
import { cellFm, cellIdOf, cellForPart, cellInfos } from "./model-cells.ts";

const lstat = (p: string) => {
  try {
    return lstatSync(p);
  } catch {
    return undefined;
  }
};
const isFile = (p: string) => !!lstat(p)?.isFile();
const isDir = (p: string) => !!lstat(p)?.isDirectory();
const entries = (p: string) => {
  try {
    return readdirSync(p).sort();
  } catch {
    return [];
  }
};
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const norm = (s: string) => s.toUpperCase().replace(/[\s_-]+/g, "");

/** A cell's datasheet view folder (relative). */
export const datasheetViewDir = (cellDir: string) => `${cellDir}/${VIEWS_DIR}/${DATASHEET_VIEW}`;
/** A cell's reading before kbSchemaVersion 18 (`datasheet.json`, relative); the v11 migration's target. */
export const datasheetViewFile = (cellDir: string) => `${datasheetViewDir(cellDir)}/${DATASHEET_VIEW_FILE}`;
/** A cell's datasheet records (kbSchemaVersion 18, Q0036; relative). */
export const datasheetRecordsFile = (cellDir: string) => `${datasheetViewDir(cellDir)}/${DATASHEET_RECORDS_FILE}`;
/** A reading's old place (D0387). */
export const oldReadingFile = (slug: string) => `${OLD_DATASHEETS_DIR}/${slug}/${slug}.datasheet.json`;
/** A reading with no cell yet, as records (kbSchemaVersion 18): `common/datasheets/<slug>/datasheet.jsonl`. */
export const looseRecordsFile = (slug: string) => `${OLD_DATASHEETS_DIR}/${slug}/${DATASHEET_RECORDS_FILE}`;

/**
 * Every reading in the knowledge base (relative paths): each cell's view, then the ones with no cell yet. The records
 * (`datasheet.jsonl`) where there are; a `datasheet.json` a knowledge base not yet at 18 still has is read too.
 */
export function readingFiles(kb: string): string[] {
  const out: string[] = [];
  for (const d of cellFolders(kb)) {
    if (isFile(join(kb, datasheetRecordsFile(d)))) out.push(datasheetRecordsFile(d));
    else if (isFile(join(kb, datasheetViewFile(d)))) out.push(datasheetViewFile(d));
  }
  for (const slug of entries(join(kb, OLD_DATASHEETS_DIR))) {
    if (isFile(join(kb, looseRecordsFile(slug)))) out.push(looseRecordsFile(slug));
    else if (isFile(join(kb, oldReadingFile(slug)))) out.push(oldReadingFile(slug));
  }
  return out;
}

/** Inside the view folder, a plain file (never through a link). */
const viewFileSafe = (kb: string, viewDir: string, rel: string) => {
  const parts = `${viewDir}/${rel}`.split("/");
  for (let i = 1; i <= parts.length; i++) if (lstat(join(kb, parts.slice(0, i).join("/")))?.isSymbolicLink()) return false;
  return true;
};

/**
 * A datasheet view from its file (relative): `datasheet.jsonl` with the data files its records name, or a reading
 * before 18 (`datasheet.json`, brought up as it is read, D0013). Throws for a newer schema.
 */
export function loadDatasheetView(kb: string, rel: string): DatasheetView {
  const viewDir = dirname(rel);
  const text = readFileSync(join(kb, rel), "utf8");
  if (!rel.endsWith(".jsonl")) return migrateReadingV3(JSON.parse(text), viewDir);
  const v = parseDatasheetView(text);
  for (const f of viewDataFiles(v.records)) {
    if (!viewFileSafe(kb, viewDir, f)) continue;
    try {
      v.files[f] = readFileSync(join(kb, viewDir, f), "utf8");
    } catch {
      // named but missing: datasheetFindings says so
    }
  }
  // Data files in data/ the records don't name (yet) are read too, so a tool can point a claim at them.
  for (const n of entries(join(kb, viewDir, "data"))) {
    const f = `data/${n}`;
    if (v.files[f] === undefined && isDataFile(f) && viewFileSafe(kb, viewDir, f) && isFile(join(kb, viewDir, f))) v.files[f] = readFileSync(join(kb, viewDir, f), "utf8");
  }
  return v;
}

/**
 * Write a datasheet view (`viewDir` relative): its data files first, then datasheet.jsonl, each atomically; a
 * figure's data file the view dropped is removed. Never through a symbolic link, never outside the view's data/.
 * Returns the records file (relative). A view still at `datasheet.json` is written as records beside it, the old file
 * moved to `_kb/local/backups/kb-v18/` (nothing deleted).
 */
export function writeDatasheetView(kb: string, viewDir: string, v: DatasheetView, prevFiles: Record<string, string> = {}): string {
  for (const p of [viewDir, `${viewDir}/data`]) if (lstat(join(kb, p))?.isSymbolicLink()) throw new Error(`${p} is a symbolic link: the datasheet isn't written through it`);
  for (const [f, t] of Object.entries(v.files)) {
    if (!isDataFile(f)) throw new Error(`${f} isn't a data file of the view (data/<name>.csv)`);
    if (prevFiles[f] === t && isFile(join(kb, viewDir, f))) continue;
    writeAtomic(join(kb, viewDir, f), t);
  }
  for (const f of Object.keys(prevFiles)) if (!(f in v.files) && isDataFile(f) && isFile(join(kb, viewDir, f))) unlinkSync(join(kb, viewDir, f));
  const rel = `${viewDir}/${DATASHEET_RECORDS_FILE}`;
  writeAtomic(join(kb, rel), datasheetViewText(v));
  const old = [`${viewDir}/${DATASHEET_VIEW_FILE}`, `${viewDir}/${basename(viewDir)}.datasheet.json`].find((o) => isFile(join(kb, o)));
  if (old) {
    let to = `_kb/local/backups/kb-v18/${old}`;
    for (let k = 2; lstat(join(kb, to)); k++) to = `_kb/local/backups/kb-v18/${old}.${k}`;
    mkdirSync(dirname(join(kb, to)), { recursive: true });
    renameSync(join(kb, old), join(kb, to));
  }
  return rel;
}

/**
 * The cell a reading belongs to (see the top of this file), or undefined. `slug`: the reading's old folder name, so a
 * README pointing into it (`datasheetFile.path: common/datasheets/GL5528/C125627.pdf`) finds its cell.
 */
export function datasheetCellFor(kb: string, part: { mpn: string; aliases?: string[]; slug?: string }): { dir: string; id: string } | undefined {
  const want = [part.mpn, ...(part.aliases ?? [])].map(norm).filter(Boolean);
  const oldDir = part.slug ? `${OLD_DATASHEETS_DIR}/${part.slug}/` : undefined;
  const order = (d: string) => (d.startsWith("libraries/") ? 0 : 1);
  for (const d of [...cellFolders(kb)].sort((a, b) => order(a) - order(b) || a.localeCompare(b))) {
    const fm = cellFm(kb, d);
    if (!fm) continue;
    const df = isObj(fm.datasheetFile) ? fm.datasheetFile : {};
    const reading = typeof df.reading === "string" ? df.reading : undefined;
    const paths = [df.path, fm.datasheet].filter((x): x is string => typeof x === "string");
    if ((reading && want.includes(norm(reading))) || (oldDir && paths.some((p) => p.startsWith(oldDir)))) return { dir: d, id: cellIdOf(d, fm) };
  }
  const c = cellForPart(cellInfos(kb), part.mpn, part.aliases ?? []);
  return c ? { dir: c.dir, id: c.id } : undefined;
}

function writeAtomic(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${basename(path)}.qixi-tmp-${process.pid}`);
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

/** The files of text a moved reading may be named in: the cell's README and the cell's other views' JSON. */
function cellTextFiles(kb: string, cellDir: string, rel = cellDir, depth = 0, out: string[] = []): string[] {
  if (depth > 6) return out;
  for (const n of entries(join(kb, rel))) {
    if (n.startsWith(".") || n === "history" || n === "derived" || n === "runs") continue;
    const r = `${rel}/${n}`;
    const st = lstat(join(kb, r));
    if (st?.isDirectory()) cellTextFiles(kb, cellDir, r, depth + 1, out);
    else if (st?.isFile() && /\.(md|json|jsonl)$/i.test(n) && st.size < 4 * 1024 * 1024) out.push(r);
  }
  return out;
}

/**
 * Move a reading kept in `common/datasheets/<slug>/` into its cell's datasheet view (at runtime: when a person keeps the
 * family made from it, or a reading is saved for a part a cell now has). Every file of the old folder moves (the PDF
 * kept, not git-ignored any more; an old `.gitignore` is dropped); the reading's `source.kept` and every path in the
 * cell's own files that named the old folder follow. Nothing happens when the cell already has a reading (said in the
 * result). Returns the moves made (old → new, relative).
 */
export function adoptReading(kb: string, slug: string, cellDir: string): { moved: [string, string][]; note?: string } {
  // A slug is one plain folder name (M review fix 3): never "..", "." or a path, which would reach out of common/datasheets/.
  if (!slug || slug !== datasheetSlug(slug) || /^\.+$/.test(slug)) return { moved: [], note: `${JSON.stringify(slug)} isn't a reading's folder name` };
  const from = `${OLD_DATASHEETS_DIR}/${slug}`;
  const to = datasheetViewDir(cellDir);
  if (!isDir(join(kb, from)) || lstat(join(kb, from))?.isSymbolicLink()) return { moved: [], note: `${from} isn't there` };
  // Never through a symbolic link: not the cell's folder, its views/ or views/datasheet/ (nor any folder above them).
  const parts = to.split("/");
  for (let i = 1; i <= parts.length; i++) {
    const p = parts.slice(0, i).join("/");
    if (p === ".." || p.endsWith("/..")) return { moved: [], note: `${cellDir} isn't a cell folder` };
    if (lstat(join(kb, p))?.isSymbolicLink()) return { moved: [], note: `${p} is a symbolic link: ${from} stays` };
  }
  // A records file holding only the library's family records (no sources: no reading yet) takes the reading in (Q0036):
  // it is set aside and spliced back into the moved reading.
  let familyOnly: string | undefined;
  if (isFile(join(kb, datasheetRecordsFile(cellDir)))) {
    const t = readFileSync(join(kb, datasheetRecordsFile(cellDir)), "utf8");
    try {
      const p = parseDatasheetRecords(t);
      if (p.header && !p.header.sources.length && p.records.every((r) => r.family) && !p.kept.length) familyOnly = t;
    } catch {
      // unreadable: treated as a reading
    }
  }
  if (isFile(join(kb, datasheetViewFile(cellDir))) || (isFile(join(kb, datasheetRecordsFile(cellDir))) && familyOnly === undefined)) return { moved: [], note: `${cellDir} has a reading already; ${from} stays` };
  if (familyOnly !== undefined) {
    // A reading still at <slug>.datasheet.json would land beside the family's datasheet.jsonl, which hides it
    // (readingFiles prefers the records): it stays until the v18 migration has made it records (fixA).
    if (isFile(join(kb, from, `${slug}.datasheet.json`)) && !isFile(join(kb, from, DATASHEET_RECORDS_FILE))) return { moved: [], note: `${from} is a reading before kbSchemaVersion 18 and ${cellDir} has family records: run zhinu kb migrate first; ${from} stays` };
    // Kept in the backups before it is set aside, so a run cut short never loses the family records (fixA).
    let bak = `_kb/local/backups/kb-v18/${datasheetRecordsFile(cellDir)}.before-adopt`;
    for (let k = 2; lstat(join(kb, bak)); k++) bak = `_kb/local/backups/kb-v18/${datasheetRecordsFile(cellDir)}.before-adopt.${k}`;
    writeAtomic(join(kb, bak), familyOnly);
    unlinkSync(join(kb, datasheetRecordsFile(cellDir)));
  }
  const moves = new Map<string, string>();
  const moved: [string, string][] = [];
  // The records' data/ and source/ folders move with it (kbSchemaVersion 18), file by file.
  const files = entries(join(kb, from)).flatMap((f) => (["data", "source"].includes(f) && isDir(join(kb, from, f)) && !lstat(join(kb, from, f))?.isSymbolicLink() ? entries(join(kb, from, f)).map((n) => `${f}/${n}`) : [f]));
  for (const f of files) {
    const src = `${from}/${f}`;
    if (!isFile(join(kb, src))) continue;
    if (f === ".gitignore") {
      unlinkSync(join(kb, src));
      continue;
    }
    // A name the view has (or another file of this move takes) gets the slug in front, then a number: never overwritten.
    let dst = f === `${slug}.datasheet.json` ? datasheetViewFile(cellDir) : f === DATASHEET_RECORDS_FILE ? datasheetRecordsFile(cellDir) : `${to}/${f}`;
    const taken = (d: string) => !!lstat(join(kb, d)) || [...moves.values()].includes(d);
    if (f !== `${slug}.datasheet.json` && f !== DATASHEET_RECORDS_FILE) for (let k = 1; taken(dst); k++) dst = `${to}/${dirname(f) === "." ? "" : `${dirname(f)}/`}${slug}-${k === 1 ? "" : `${k}-`}${basename(f)}`;
    moves.set(src, dst);
  }
  mkdirSync(join(kb, to), { recursive: true });
  for (const [s, d] of moves) {
    mkdirSync(dirname(join(kb, d)), { recursive: true });
    if (/\.jsonl?$/.test(d)) {
      const t = rewritePaths(readFileSync(join(kb, s), "utf8"), moves);
      writeAtomic(join(kb, d), t);
      unlinkSync(join(kb, s));
    } else renameSync(join(kb, s), join(kb, d));
    moved.push([s, d]);
  }
  if (familyOnly !== undefined) {
    const rf = join(kb, datasheetRecordsFile(cellDir));
    const merged = isFile(rf) ? spliceFamilyRecords(readFileSync(rf, "utf8"), familyOnly) : familyOnly;
    if (merged !== undefined) writeAtomic(rf, merged);
  }
  for (const sub of ["data", "source"]) if (isDir(join(kb, from, sub)) && !entries(join(kb, from, sub)).length) rmdirSync(join(kb, from, sub));
  if (!entries(join(kb, from)).length) rmdirSync(join(kb, from));
  if (!entries(join(kb, OLD_DATASHEETS_DIR)).length && isDir(join(kb, OLD_DATASHEETS_DIR))) {
    rmdirSync(join(kb, OLD_DATASHEETS_DIR));
    if (!entries(join(kb, dirname(OLD_DATASHEETS_DIR))).length) rmdirSync(join(kb, dirname(OLD_DATASHEETS_DIR)));
  }
  // The cell's README (datasheet, datasheetFile.path) and its views (a symbol's Datasheet field) follow.
  for (const f of cellTextFiles(kb, cellDir)) {
    if (f === datasheetViewFile(cellDir) || f === datasheetRecordsFile(cellDir)) continue;
    const t = readFileSync(join(kb, f), "utf8");
    if (!t.includes(from)) continue;
    const n = rewritePaths(t, moves);
    if (n !== t) writeAtomic(join(kb, f), n);
  }
  return { moved };
}

/** What a view says it keeps elsewhere, or belongs to, against the cell's registers.jsonl and errata.jsonl (`rel`: the view's datasheet.jsonl). */
export function viewLinkFindings(kb: string, rel: string, v: Pick<DatasheetView, "records">): DatasheetFinding[] {
  const dir = dirname(rel), regs = join(kb, dir, "registers.jsonl");
  return linkFindings(v, { ...(isFile(regs) ? { registers: readFileSync(regs, "utf8") } : {}), errata: isFile(join(kb, dir, "../../knowledge/errata.jsonl")) });
}

/**
 * `zhinu kb check`'s findings for every datasheet view (Qixi Q0036): lines that can't be read (kept as they are),
 * quantity and condition words not in the shared list (allowed, flagged, like the knowledge engine's kinds), data
 * files named but missing, and a reading still at datasheet.json (the v18 migration hasn't run).
 */
export function datasheetRecordFindings(kb: string): { severity: "warning" | "info"; code: string; path: string; message: string }[] {
  const out: { severity: "warning" | "info"; code: string; path: string; message: string }[] = [];
  for (const rel of readingFiles(kb)) {
    if (!rel.endsWith(".jsonl")) {
      out.push({ severity: "warning", code: "datasheet-not-records", path: rel, message: "a reading before kbSchemaVersion 18: run zhinu kb migrate (Qixi Q0036)" });
      continue;
    }
    try {
      const view = loadDatasheetView(kb, rel);
      for (const f of [...datasheetFindings(view), ...viewLinkFindings(kb, rel, view)]) out.push({ severity: f.level === "info" ? "info" : "warning", code: f.level === "info" ? "datasheet-word" : "datasheet-record", path: rel, message: `${f.record ? `${f.record}: ` : ""}${f.message}` });
    } catch (e) {
      out.push({ severity: "warning", code: "datasheet-record", path: rel, message: (e as Error).message });
    }
  }
  return out;
}
