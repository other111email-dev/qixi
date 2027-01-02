/**
 * Cells by id across the knowledge base (Qixi Q0007, batch 27 e10). Every cell lives in exactly one project (or
 * library); everything else links to it by id, from any project, never a copy. So a cell's id is unique across the
 * knowledge base, a link resolves wherever the cell lives now, and moving a cell between projects (`moveCell`,
 * `zhinu cell move`) keeps every link working.
 *
 * Also the cell's configs (its config view `<cell>/views/config/config.jsonl`, Q0021; `table.jsonl` before
 * kbSchemaVersion 10) on disk: `readCellTableText` / `writeCellTableText`; the format is packages/core/src/cell-table.ts.
 */
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { bareCellPath, cellFolderOf, cellNameOf, cellPaths, hasCellExt, frontMatterText, KB_BACKUPS_DIR, KB_LOCAL_DIR, LEGACY_CELL_JSON, LEGACY_ITEM_JSON, PROJECTS_DIR, parseFrontMatter, projectNode, readCellReadme, readProjectReadme, FORMER_PATHS, formerPathsOf, hasTestbenchMeta, inTestbenchesFolder, withTestbenchesPart, TESTBENCHES_DIR, TESTBENCHES_PATH, TESTBENCHES_README_BODY, TESTBENCHES_README_META, TESTBENCH_FOR, testbenchPlaceProblem, testbenchTests } from "@zhinu/kb";
import { isViewName, modelReported, VIEW_NAMES } from "@zhinu/core";
import { viewFolders } from "./breadboard-view.ts";
import { encoded, rewritePaths } from "./cell-layout.ts";
import { cellFolders, isCellInside, projectCellDirs } from "./cell-walk.ts";
import { projectFolderFor } from "./projects.ts";

export interface CellEntry {
  /** The cell's id (README front matter; an old cell.json's; else its folder name). */
  id: string;
  /** Its folder, relative to the knowledge base: `projects/…/<cell>.cell` or `libraries/<lib>/<cell>.cell` (without the ending: one from before kbSchemaVersion 22). */
  dir: string;
  /** Its folder's name without `.cell`: what the cell is called in names and links, never a path (that is `dir`). */
  folder: string;
  /** `projects` or `libraries`. */
  top: string;
  /** What it is in, straight under projects/ or libraries/: a project's or library's folder; for a cell that stands by itself under projects/, its own folder (`blink.cell`). */
  home: string;
  title: string;
  /** Folders it had before a move (README `formerPaths`, Qixi Q0045): an old path still finds it. */
  formerPaths?: string[];
  /** The KiCad file it was copied from, by its address (README `importedFrom.id`, e.g. `demo/ecc83`). */
  source?: string;
  /** A library cell's own name (README `name`). */
  name?: string;
}

const readText = (p: string) => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return undefined;
  }
};
const isDir = (p: string) => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};

/** One cell's id and title, from its README (v6), else its old cell.json / item.json, else its folder name. */
export function cellIdentity(kb: string, dir: string): { id: string; title: string; formerPaths?: string[]; source?: string; name?: string } {
  let r: ReturnType<typeof readCellReadme>;
  try {
    r = readCellReadme(readText(join(kb, dir, "README.md")) ?? "");
  } catch {
    r = undefined; // a README whose front matter can't be read: fall back like a cell without one
  }
  if (r) {
    // Only cell folders (formerPathsOf): a crafted `formerPaths: [projects]` would catch other cells' old paths (fixT).
    const former = formerPathsOf(r.meta as Record<string, unknown>).filter((f) => f !== dir);
    const from = r.meta.importedFrom as { id?: unknown } | undefined;
    return { id: r.meta.id, title: typeof r.meta.title === "string" ? r.meta.title : cellNameOf(dir), ...(former.length ? { formerPaths: former } : {}), ...(typeof from?.id === "string" ? { source: from.id } : {}), ...(typeof r.meta.name === "string" ? { name: r.meta.name } : {}) };
  }
  for (const n of [LEGACY_CELL_JSON, LEGACY_ITEM_JSON]) {
    try {
      const v = JSON.parse(readText(join(kb, dir, n)) ?? "") as { id?: unknown; title?: unknown };
      if (typeof v.id === "string") return { id: v.id, title: typeof v.title === "string" ? v.title : cellNameOf(dir) };
    } catch {
      /* none */
    }
  }
  return { id: cellNameOf(dir), title: cellNameOf(dir) };
}

const mtime = (p: string) => {
  try {
    // Most cells have no old cell file: an answer, not a thrown error, which costs many times the look itself.
    return statSync(p, { throwIfNoEntry: false })?.mtimeMs ?? -1;
  } catch {
    return -1;
  }
};
/** How often the index was looked at (every look asks for each cell's time stamps). Tests hold calls to one look, not one per cell. */
export const indexReads = { count: 0 };
/**
 * What the index depends on, by stat only: the homes' folders (a cell made, removed or moved changes them) and each
 * cell's README and old cell file (its id). Cheap next to reading every README.
 */
function indexStamp(kb: string): string {
  indexReads.count++;
  const parts: (string | number)[] = [];
  const cell = (d: string) => parts.push(d, mtime(join(kb, d, "README.md")), mtime(join(kb, d, LEGACY_CELL_JSON)));
  parts.push(mtime(join(kb, PROJECTS_DIR)));
  for (const d of projectCellDirs(kb, { seen: (rel, time) => parts.push(rel, time) })) cell(d);
  const libs = join(kb, "libraries");
  parts.push(mtime(libs));
  for (const h of names(libs)) {
    if (h.startsWith(".")) continue;
    parts.push(h, mtime(join(libs, h)));
    for (const c of names(join(libs, h))) if (!c.startsWith(".")) cell(`libraries/${h}/${c}`);
  }
  return parts.join("|");
}
const names = (p: string): string[] => {
  try {
    return readdirSync(p);
  } catch {
    return [];
  }
};
const cache = new Map<string, { stamp: string; index: CellEntry[] }>();

/** Forget a knowledge base's cached index (after a write the stamps can't see, e.g. within the same millisecond). */
export function invalidateCellIndex(kb?: string): void {
  if (kb === undefined) cache.clear();
  else cache.delete(kb);
}

/** Every cell of the knowledge base (projects and libraries), sorted by folder. Cached per knowledge base by stat stamps. */
export function cellIndex(kb: string): CellEntry[] {
  const stamp = indexStamp(kb);
  const hit = cache.get(kb);
  if (hit && hit.stamp === stamp) return hit.index;
  const index = cellFolders(kb)
    .sort()
    .map((dir) => {
      const [top, home] = dir.split("/") as [string, string];
      return { ...cellIdentity(kb, dir), dir, folder: cellNameOf(dir), top, home };
    });
  cache.set(kb, { stamp, index });
  return index;
}

/**
 * The index for one call: looked at when it is first asked for, and the same one after that. For a loop over cells or
 * names: `cellIndex` (and everything whose `index` is left out) looks at the whole knowledge base each time. Never kept
 * longer than the call, so a cell changed outside Qixi is seen by the next one.
 */
export function cellIndexOnce(kb: string): () => CellEntry[] {
  let index: CellEntry[] | undefined;
  return () => (index ??= cellIndex(kb));
}

/** A cell's id when it names that cell alone (two cells sharing an id: undefined, so a link keeps its path; Q0007). */
export function uniqueCellId(kb: string, ref: string, index = cellIndex(kb)): string | undefined {
  const c = findCellByRef(kb, ref, index);
  return c && index.filter((x) => x.id === c.id).length === 1 ? c.id : undefined;
}

/** `zhinu kb check`'s lines for cells (Q0007): every duplicate id, whatever gave the id (README, cell.json, folder name). */
export function cellIdFindings(kb: string): { severity: "error"; code: "duplicate-cell-id"; path: string; message: string }[] {
  return [...duplicateCellIds(kb)].map(([id, dirs]) => ({ severity: "error" as const, code: "duplicate-cell-id" as const, path: dirs[0]!, message: `cell id "${id}" is carried by ${dirs.join(" and ")}: cell ids are unique across the knowledge base (Q0007); links to it resolve to neither` }));
}

/** `kb check`'s lines for view folders that aren't in the list of views (Qixi Q0598): allowed, shown by their own name, and said here. */
export function viewFolderFindings(kb: string, index = cellIndex(kb)): { severity: "warning"; code: "unknown-view"; path: string; message: string }[] {
  return index.flatMap((c) => viewFolders(join(kb, c.dir)).filter((f) => !isViewName(f)).map((f) => ({ severity: "warning" as const, code: "unknown-view" as const, path: `${c.dir}/views/${f}`, message: `"${f}" isn't a view Qixi knows (${VIEW_NAMES.join(", ")}): windows list it by this name and can only show its files` })));
}

type BenchFinding = { severity: "error" | "warning"; code: "testbench-metadata" | "testbench-outside" | "testbench-tests" | "testbenches-readme"; path: string; message: string };

/** Whether a cell id is a library part: a cell in a library of parts (not in testbenches/) that isn't a testbench. */
export function isLibraryPartId(kb: string, id: string, index = cellIndex(kb)): boolean {
  const c = index.find((x) => x.id === id);
  if (!c || c.top !== "libraries" || c.home === TESTBENCHES_DIR) return false;
  return !hasTestbenchMeta(cellFrontMatter(kb, c.dir));
}

/** A cell's README front matter (undefined when it can't be read). */
export function cellFrontMatter(kb: string, dir: string): Record<string, unknown> | undefined {
  try {
    return parseFrontMatter(readText(join(kb, dir, "README.md")) ?? "").fm as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

/** The text `libraries/README.md` and `libraries/testbenches/README.md` should have (Qixi Q0045). */
export function testbenchesReadmeTexts(librariesNow?: string): { libraries: string; testbenches: string } {
  return { libraries: withTestbenchesPart(librariesNow), testbenches: frontMatterText({ ...TESTBENCHES_README_META }, TESTBENCHES_README_BODY) };
}

/**
 * Write the two READMEs (Qixi Q0045) when missing or not current: `libraries/testbenches/README.md` (reserved, written
 * whole), and `libraries/README.md` (the testbenches part added when it doesn't mention `testbenches/`; the rest kept).
 * Never through a symbolic link. Returns the paths written.
 */
export function writeTestbenchesReadmes(kb: string): string[] {
  const out: string[] = [];
  const libs = join(kb, "libraries");
  const want = testbenchesReadmeTexts(readText(join(libs, "README.md")));
  if (isLinkPath(libs) || isLinkPath(join(libs, TESTBENCHES_DIR))) return out;
  mkdirSync(join(libs, TESTBENCHES_DIR), { recursive: true });
  const put = (rel: string, text: string) => {
    const p = join(kb, rel);
    if (isLinkPath(p)) return;
    writeNoFollow(p, text);
    out.push(rel);
  };
  if (readText(join(kb, TESTBENCHES_PATH, "README.md")) !== want.testbenches) put(`${TESTBENCHES_PATH}/README.md`, want.testbenches);
  if (readText(join(libs, "README.md")) !== want.libraries) put("libraries/README.md", want.libraries);
  return out;
}
/**
 * Write a file through a fresh temp file opened exclusively (`wx`: never an existing file or a symbolic link planted at
 * the temp name), then renamed over it (fixT review: a fixed `<file>.tmp` name could be a link pointing anywhere).
 */
function writeNoFollow(p: string, text: string): void {
  const tmp = join(dirname(p), `.${basename(p)}.qixi-tmp-${process.pid}-${Math.random().toString(36).slice(2)}`);
  writeFileSync(tmp, text, { flag: "wx" });
  renameSync(tmp, p);
}
const isLinkPath = (p: string) => {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
};

/**
 * `zhinu kb check`'s testbench lines (Qixi Q0045; the `-tb-` name warning of Q0023 is gone: the folder or the metadata
 * says it). Errors: a cell in `libraries/testbenches/` without testbench metadata; a testbench in any other library; a
 * library testbench whose `tests:` names something that isn't a library part. Warnings: the two READMEs missing or not
 * the engine's (`writeTestbenchesReadmes` writes them; the migration does), only when `testbenches/` exists.
 */
export function testbenchFindings(kb: string, index = cellIndex(kb)): BenchFinding[] {
  const out: BenchFinding[] = [];
  for (const c of index) {
    const fm = cellFrontMatter(kb, c.dir);
    if (fm === undefined && !inTestbenchesFolder(c.dir)) continue; // a README that can't be read is reported elsewhere
    const p = testbenchPlaceProblem(c.dir, fm, (id) => isLibraryPartId(kb, id, index));
    if (p) out.push({ severity: "error", code: p.code, path: c.dir, message: p.message });
  }
  if (existsSync(join(kb, TESTBENCHES_PATH))) {
    const libsNow = readText(join(kb, "libraries", "README.md"));
    const want = testbenchesReadmeTexts(libsNow);
    if (readText(join(kb, TESTBENCHES_PATH, "README.md")) !== want.testbenches) out.push({ severity: "warning", code: "testbenches-readme", path: `${TESTBENCHES_PATH}/README.md`, message: "missing or not the engine's text (it says the folder is reserved for testbenches); zhinu kb check --fix-readmes writes it" });
    if (libsNow !== want.libraries) out.push({ severity: "warning", code: "testbenches-readme", path: "libraries/README.md", message: "missing, or doesn't say testbenches/ is the one reserved folder (every other library cell is placeable); zhinu kb check --fix-readmes adds that part" });
  }
  return out;
}

/** @deprecated Q0023's name warnings are gone (Q0045); kept as an alias of `testbenchFindings`. */
export const testbenchNameFindings = testbenchFindings;

/**
 * Library entries an agent wrote without saying which model it is (batch 33 c8, from the g13 pilot: "A shared library
 * needs the model id"). Every provenance in a library cell's README front matter and its `.json` / `.jsonl` files
 * (not `derived/`): an agent's (`createdBy` / `modifiedBy` of kind agent, or `origin: ai` with `model`) whose model is
 * missing, "unknown" or marked "model not reported" (`modelReported`). Warnings, one per file: the record is kept, and
 * who made it can only be filled in by someone who knows.
 */
export function modelNotReportedFindings(kb: string, index = cellIndex(kb)): { severity: "warning"; code: "model-not-reported"; path: string; message: string }[] {
  const out: { severity: "warning"; code: "model-not-reported"; path: string; message: string }[] = [];
  for (const c of index) {
    if (c.top !== "libraries") continue;
    for (const rel of libraryRecordFiles(join(kb, c.dir), "")) {
      const text = readText(join(kb, c.dir, rel));
      if (text === undefined) continue;
      let records: unknown[] = [];
      try {
        records = rel.endsWith(".md") ? [parseFrontMatter(text).fm] : rel.endsWith(".jsonl") ? text.split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l) as unknown) : [JSON.parse(text) as unknown];
      } catch {
        continue; // unreadable files are reported by the other checks
      }
      let n = 0;
      for (const r of records) n += unreportedIn(r);
      if (n) out.push({ severity: "warning", code: "model-not-reported", path: `${c.dir}/${rel}`, message: `${n === 1 ? "a record" : `${n} records`} written by an agent that didn't report its model (model not reported): a shared library entry needs the model id; start the MCP bridge with ZHINU_AGENT_MODEL set (.mcp.json passes it), and a person who knows the model may fill it in` });
    }
  }
  return out;
}

/** A library cell's README and record files, relative to it (no `derived/`, nothing over 2 MB). */
function libraryRecordFiles(root: string, rel: string): string[] {
  const out: string[] = [];
  let names: string[];
  try {
    names = readdirSync(join(root, rel));
  } catch {
    return out;
  }
  for (const name of names.sort()) {
    const r = rel ? `${rel}/${name}` : name;
    const p = join(root, r);
    let st;
    try {
      st = lstatSync(p);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      if (name !== "derived" && !name.startsWith(".")) out.push(...libraryRecordFiles(root, r));
    } else if (st.isFile() && st.size <= 2_000_000 && (r === "README.md" || /\.jsonl?$/.test(name))) out.push(r);
  }
  return out;
}

/** How many agent provenances under `v` have no reported model. */
function unreportedIn(v: unknown, depth = 0): number {
  if (!v || typeof v !== "object" || depth > 12) return 0;
  if (Array.isArray(v)) return v.reduce<number>((n, x) => n + unreportedIn(x, depth + 1), 0);
  let n = 0;
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (k === "provenance" && x && typeof x === "object" && !Array.isArray(x)) {
      const p = x as Record<string, unknown>;
      const actors = [p["createdBy"], p["modifiedBy"]].filter((a): a is Record<string, unknown> => !!a && typeof a === "object" && (a as Record<string, unknown>)["kind"] === "agent");
      const bad = actors.length ? actors.some((a) => !modelReported(a["model"])) : p["origin"] === "ai" && !modelReported(p["model"]);
      if (bad) n++;
    } else n += unreportedIn(x, depth + 1);
  }
  return n;
}

/** Ids carried by more than one cell: id → their folders. */
export function duplicateCellIds(kb: string, index = cellIndex(kb)): Map<string, string[]> {
  const by = new Map<string, string[]>();
  for (const c of index) (by.get(c.id) ?? by.set(c.id, []).get(c.id)!).push(c.dir);
  return new Map([...by].filter(([, ds]) => ds.length > 1));
}

/** What a cell's folder holds, today and before. */
const CELL_PARTS = new Set(["README.md", "table.jsonl", "views", "knowledge", "history", "releases", "released", "production", "derived", "runs", "sim", "code", "chat", "hardware", "mechanical", "drawings", LEGACY_CELL_JSON, LEGACY_ITEM_JSON]);

/**
 * The cell a path is, or is in: as it is written; then without `.cell` on its folders, which is how every path was written
 * before kbSchemaVersion 22 (Qixi Q0578), the longest that fits; then by a folder the cell had before a move (Q0045). A
 * cell straight under `projects/` isn't meant where cells are in a folder of its name: then the path is that folder's.
 */
export function cellAtPath(path: string, index: readonly CellEntry[]): CellEntry | undefined {
  const at = (p: string, dir: string) => p === dir || p.startsWith(`${dir}/`);
  // Never in a cell when a folder further down is one, as `projects/blink/button.cell`. Straight under projects/ an old path
  // meant a project: `projects/blink/button` is in the cell `projects/blink.cell` only if that is a cell's own part.
  const inCell = (dir: string) => {
    const depth = dir.split("/").length, rest = path.split("/").slice(depth);
    return at(bareCellPath(path), bareCellPath(dir)) && !rest.some(hasCellExt) && (!rest.length || depth > 2 || CELL_PARTS.has(rest[0]!));
  };
  const now = index.find((c) => at(path, c.dir));
  if (now) return now;
  const bare = bareCellPath(path), fits = index.filter((c) => inCell(c.dir)), most = Math.max(...fits.map((c) => bareCellPath(c.dir).length));
  const same = fits.filter((c) => bareCellPath(c.dir).length === most && !(c.dir === `${PROJECTS_DIR}/${cellFolderOf(c.folder)}` && index.some((o) => o.dir.startsWith(`${bareCellPath(c.dir)}/`))));
  if (same.length) return same.length === 1 ? same[0] : undefined;
  const former = index.filter((c) => (c.formerPaths ?? []).some((f) => at(bare, bareCellPath(f))));
  return former.length === 1 ? former[0] : undefined;
}

/**
 * A cell from a link: its id first (wherever it lives), then a path to it or inside it (`projects/p/c`,
 * `projects/p/c/views/schematic`, an old `…/hardware`), then a bare folder name. Undefined when none matches; an
 * id two cells carry resolves to neither (`kb check` reports it).
 */
export function findCellByRef(kb: string, ref: string, index = cellIndex(kb)): CellEntry | undefined {
  const r = ref.replace(/\\/g, "/").replace(/\/+$/, "").trim();
  if (!r) return undefined;
  const byId = index.filter((c) => c.id === r);
  if (byId.length === 1) return byId[0];
  if (byId.length > 1) return undefined;
  const byPath = cellAtPath(r, index);
  if (byPath) return byPath;
  // An old path whose project folder was renamed (e8's slugs) or whose cell moved: the cell by its folder name.
  const m = /^(?:projects|products)\/(?:.+\/)?([^/]+)$/.exec(r.replace(/\/(?:hardware|mechanical|views)(?:\/.*)?$/, ""));
  const name = m ? cellNameOf(m[1]!) : r.includes("/") ? undefined : cellNameOf(r);
  if (!name) return undefined;
  const byFolder = index.filter((c) => c.folder === name);
  return byFolder.length === 1 ? byFolder[0] : undefined;
}

/** Throws when an id is taken by a cell other than `except` (a folder): ids are unique across the knowledge base (Q0007). */
export function assertCellIdFree(kb: string, id: string, except?: string): void {
  const other = cellIndex(kb).find((c) => c.id === id && c.dir !== except);
  if (other) throw new Error(`A cell with id "${id}" already lives in ${other.dir}: cell ids are unique across the knowledge base (link to it instead of making another)`);
}

// ---------------------------------------------------------------------------------------------------------------------
// The table.

/**
 * A cell's configs as text (the cell's folder, relative or absolute): its config view, `views/config/config.jsonl`
 * (Qixi Q0021, kbSchemaVersion 10), else its old `table.jsonl` (read for one version); undefined when it has neither.
 * `parseCellTable` reads both.
 */
export function readCellTableText(kb: string, cellDir: string): string | undefined {
  const rel = cellDir.replace(/\\/g, "/").replace(`${kb.replace(/\\/g, "/").replace(/\/+$/, "")}/`, "");
  const view = readText(join(kb, cellPaths(rel).config));
  if (view !== undefined) return view;
  // A library cell's `table.jsonl` is its ordering codes and sourcing (M5, e12, night B), not e10's rows: not read
  // as configs (it isn't migrated either).
  if (/^libraries\//.test(rel)) return undefined;
  return readText(join(kb, cellPaths(rel).table));
}

/** Write a cell's configs into its config view (atomic: a temp file, then a rename). Returns the path written (relative). */
export function writeCellTableText(kb: string, cellDir: string, text: string): string {
  const rel = cellPaths(cellDir).config;
  const p = join(kb, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(`${p}.tmp`, text);
  renameSync(`${p}.tmp`, p);
  return rel;
}

// ---------------------------------------------------------------------------------------------------------------------
// Moving a cell between projects.

export interface CellMove {
  id: string;
  from: string;
  to: string;
  /** Shared text files whose path mentions were rewritten (links by id needed nothing). */
  rewritten: string[];
  notes: string[];
}

const TEXT_FILE = /\.(md|json|jsonl|txt|yaml|yml)$/i;
/** Files a move looks into for path mentions: shared text, not history (kept as written), not this machine's. */
function textFiles(kb: string, rel: string, out: string[] = []): string[] {
  let names: string[];
  try {
    names = readdirSync(join(kb, rel));
  } catch {
    return out;
  }
  for (const n of names) {
    if (n.startsWith(".")) continue;
    const r = rel ? `${rel}/${n}` : n;
    if (r === KB_LOCAL_DIR || r === "chat" || n === "history" || n === "derived" || n === "node_modules") continue;
    const st = lstatSync(join(kb, r));
    if (st.isDirectory()) textFiles(kb, r, out);
    else if (st.isFile() && TEXT_FILE.test(n) && st.size < 8 * 1024 * 1024) out.push(r);
  }
  return out;
}

/**
 * Move a cell into another project (Q0007): its folder moves, its id stays, so links by id keep working; files that
 * still name its old folder (a system block's old path, a unit record's `item:`, ownership rules) are rewritten to
 * the new one. A project that doesn't exist yet is made (README front matter, its folder a slug). The old project's
 * `main` is cleared when it was this cell (logged). Refuses a library cell, a taken folder or a project of the same
 * cell.
 */
export function moveCell(kb: string, ref: string, project: string, opts: { by?: string; onBehalfOf?: string; now?: string; dryRun?: boolean; library?: string; folder?: string; testbench?: boolean } = {}): CellMove {
  const index = cellIndex(kb);
  const cell = findCellByRef(kb, ref, index);
  if (!cell) throw new Error(`No cell "${ref}" in this knowledge base`);
  // A testbench in a library (in libraries/testbenches/, or one left beside its part before kbSchemaVersion 21) moves
  // into a project or into testbenches/ (Qixi Q0045); every other library cell stays in its library.
  const libBench = cell.top !== PROJECTS_DIR && (cell.home === TESTBENCHES_DIR || hasTestbenchMeta(cellFrontMatter(kb, cell.dir)));
  if (cell.top !== PROJECTS_DIR && !libBench) throw new Error(`${cell.dir} is a library cell; only project cells (and testbenches) move between projects`);
  // Into a library (Zhinü D0514): a project cell that belongs beside a library part (its bench, Qixi Q0023), maybe
  // renamed `<part>-tb-<test>`. The library must exist; the folder must be free in every library and project.
  if (opts.library !== undefined) return moveCellToLibrary(kb, cell, opts.library, opts);
  if (opts.folder !== undefined) throw new Error("A new folder name is only for a move into a library");
  const asked = project.trim();
  const { folder } = projectFolderFor(kb, asked), into = folder ? `${PROJECTS_DIR}/${folder}` : PROJECTS_DIR;
  if (cell.top === PROJECTS_DIR && dirname(cell.dir) === into) throw new Error(`${cell.id} is already in ${into}`);
  const to = `${into}/${cellFolderOf(cell.folder)}`;
  if (existsSync(join(kb, to)) || isCellInside(join(kb, into, cell.folder))) throw new Error(`${to} is taken`);
  return moveCellTo(kb, cell, to, { ...opts, title: asked.split("/")[0]! });
}

const SAFE_FOLDER = (n: string) => !!n && !/[\\/\0]/.test(n) && n !== "." && n !== ".." && !n.startsWith(".") && !n.startsWith("_");

/** A project cell into `libraries/<library>/<folder>` (D0514): checked, then moved as between projects. */
function moveCellToLibrary(kb: string, cell: CellEntry, library: string, opts: { by?: string; now?: string; dryRun?: boolean; folder?: string; testbench?: boolean }): CellMove {
  const benches = library === TESTBENCHES_DIR;
  const marked = hasTestbenchMeta(cellFrontMatter(kb, cell.dir));
  // Q0045: libraries/testbenches/ takes only testbenches (its README is made with the first one); a library of parts
  // takes no testbench (every library cell must be placeable).
  if (benches && !marked && !opts.testbench) throw new Error(`${cell.id} isn't a testbench (its README says neither tests: nor fits:): only testbenches go into ${TESTBENCHES_PATH}/`);
  if (!benches && marked) throw new Error(`${cell.id} is a testbench: it goes into ${TESTBENCHES_PATH}/ (library "${TESTBENCHES_DIR}"), not into a library of parts, whose cells must all be placeable`);
  if (!benches && (!SAFE_FOLDER(library) || !existsSync(join(kb, "libraries", library, "README.md")))) throw new Error(`No library "${library}" in this knowledge base`);
  if (cell.top !== PROJECTS_DIR && cell.home === library) {
    if (opts.folder === undefined || opts.folder.trim() === cell.folder) throw new Error(`${cell.id} is already in libraries/${library}`);
  }
  const folder = (opts.folder ?? cell.folder).trim();
  if (!SAFE_FOLDER(folder)) throw new Error(`"${opts.folder}" can't be a cell folder name`);
  const to = `libraries/${library}/${cellFolderOf(folder)}`;
  if (existsSync(join(kb, to)) || existsSync(join(kb, "libraries", library, folder))) throw new Error(`${to} is taken`);
  if (benches && !opts.dryRun) writeTestbenchesReadmes(kb);
  // A library cell is found by its schematic view (libraryDesignDir): one without would vanish from the Workspace
  // with nothing saying why (batch 34 review, chain B #1).
  if (!isDir(join(kb, cell.dir, "views", "schematic"))) throw new Error(`${cell.id} has no schematic view (views/schematic/): only a cell with one can move into a library`);
  // A cell's `my/<folder>` id is its folder name: another cell of that folder name anywhere would make it ambiguous.
  if (folder !== cell.folder && cellIndex(kb).some((c) => c.folder === folder)) throw new Error(`A cell folder ${folder} already exists in this knowledge base`);
  return moveCellTo(kb, cell, to, opts);
}

/** Add a folder the cell had to its README's `formerPaths` (Q0045: the old path stays an alias). */
function addFormerPath(kb: string, dir: string, former: string): void {
  const p = join(kb, dir, "README.md");
  const text = readText(p);
  if (text === undefined || isLinkPath(p)) return;
  let r: ReturnType<typeof parseFrontMatter>;
  try {
    r = parseFrontMatter(text);
  } catch {
    return;
  }
  const fm = r.fm as Record<string, unknown>;
  const had = Array.isArray(fm[FORMER_PATHS]) ? (fm[FORMER_PATHS] as unknown[]).filter((x): x is string => typeof x === "string") : [];
  // Never its own folder (a cell moved back where it was).
  const next = [...new Set([...had, former])].filter((x) => x !== dir);
  if (next.length === had.length && next.every((x, i) => x === had[i])) return;
  writeNoFollow(p, frontMatterText({ ...fm, [FORMER_PATHS]: next }, r.body));
}

function moveCellTo(kb: string, cell: CellEntry, to: string, opts: { by?: string; onBehalfOf?: string; now?: string; dryRun?: boolean; title?: string }): CellMove {
  // The folder straight under projects/ it goes into; undefined: into none.
  const folder = to.split("/").length > 2 ? to.split("/")[1]! : undefined;
  const asked = opts.title ?? folder;
  const notes: string[] = [];
  const moves = new Map([[cell.dir, to]]);
  const beside = dirname(cell.dir), stay = readdirSync(join(kb, beside)).map((n) => `${beside}/${n}`);
  // Every shared text file naming the old folder, the moved cell's own ones included (its README, knowledge, unit
  // records); history stays as written. A file inside the cell is written at its new place.
  const files = textFiles(kb, "");
  const rewrites: { f: string; text: string }[] = [];
  for (const f of files) {
    const t = readText(join(kb, f));
    if (t === undefined || (!t.includes(cell.dir) && !t.includes(encoded(cell.dir)))) continue;
    const n = rewritePaths(t, moves, undefined, stay);
    if (n !== t) rewrites.push({ f: f.startsWith(`${cell.dir}/`) ? `${to}${f.slice(cell.dir.length)}` : f, text: n });
  }
  const fromProject = cell.top === PROJECTS_DIR;
  // A cell that stood by itself under projects/ leaves no project behind.
  const wasLone = hasCellExt(cell.home) || cell.dir === `${PROJECTS_DIR}/${cell.home}`;
  const oldProject = join(kb, PROJECTS_DIR, cell.home);
  const oldReadme = fromProject && !wasLone ? readText(join(oldProject, "README.md")) : undefined;
  const oldMeta = oldReadme !== undefined ? readProjectReadme(oldReadme) : undefined;
  if (opts.dryRun) return { id: cell.id, from: cell.dir, to, rewritten: rewrites.map((r) => r.f), notes };
  if (folder !== undefined && to.startsWith(`${PROJECTS_DIR}/`) && !isDir(join(kb, PROJECTS_DIR, folder))) {
    const newProject = join(kb, PROJECTS_DIR, folder);
    mkdirSync(newProject, { recursive: true });
    const node = projectNode(folder, asked!, undefined, opts.by ?? "zhinu", opts.now ?? new Date().toISOString(), `made when ${cell.id} moved here`, opts.onBehalfOf);
    writeFileSync(join(newProject, "README.md"), frontMatterText({ ...node, schemaVersion: 2 }, `# ${node.title}\n`));
    notes.push(`${PROJECTS_DIR}/${folder}: a new project`);
  }
  mkdirSync(dirname(join(kb, to)), { recursive: true });
  renameSync(join(kb, cell.dir), join(kb, to));
  invalidateCellIndex(kb);
  for (const r of rewrites) {
    const p = join(kb, r.f);
    writeFileSync(`${p}.tmp`, r.text);
    renameSync(`${p}.tmp`, p);
  }
  // Into or out of a library (Q0045): the old folder stays an alias (history and chats keep naming it as written).
  if (!fromProject || to.startsWith("libraries/")) {
    addFormerPath(kb, to, cell.dir);
    invalidateCellIndex(kb);
  }
  if (!fromProject || wasLone) return { id: cell.id, from: cell.dir, to, rewritten: rewrites.map((r) => r.f), notes };
  // Plain folders it leaves empty go with it; the project's own folder is looked at below.
  for (let d = dirname(join(kb, cell.dir)); d !== oldProject && d.startsWith(oldProject); d = dirname(d)) {
    try {
      rmdirSync(d);
    } catch {
      break; // something else is in it
    }
  }
  // A project left with only its README (it held just this cell): its README to the backups, the folder gone,
  // so `projects/` keeps only projects (M5). Anything else in it: it stays a project.
  const left = readdirSync(oldProject).filter((n) => !n.startsWith("."));
  if (left.length === 1 && left[0] === "README.md") {
    const bk = join(kb, KB_BACKUPS_DIR, "cell-move", PROJECTS_DIR, cell.home);
    mkdirSync(bk, { recursive: true });
    renameSync(join(oldProject, "README.md"), join(bk, "README.md"));
    try {
      rmdirSync(oldProject);
      notes.push(`${PROJECTS_DIR}/${cell.home}: empty now; removed (its README is in ${KB_BACKUPS_DIR}/cell-move/)`);
    } catch {
      /* something else appeared: leave it */
    }
  } else if (oldMeta && typeof oldMeta.meta.main === "string" && cellNameOf(oldMeta.meta.main) === cell.folder && !to.startsWith(`${PROJECTS_DIR}/${cell.home}/`)) {
    notes.push(`${PROJECTS_DIR}/${cell.home}: its main cell was ${cell.folder}; main cleared (set it again in its README)`);
    const { main: _m, ...rest } = oldMeta.meta as Record<string, unknown>;
    writeFileSync(join(oldProject, "README.md"), frontMatterText(rest, oldMeta.body));
  }
  return { id: cell.id, from: cell.dir, to, rewritten: rewrites.map((r) => r.f), notes };
}
