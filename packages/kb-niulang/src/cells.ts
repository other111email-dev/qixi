/**
 * A part as a library cell (Niulang D0216, Zhinü D0347 rules 1, 4–6; batch 24 item 7): a person's or an agent's own
 * feature-tree part becomes a cell in the knowledge base's shared `libraries/<name>/` (the folder Zhinü's Library
 * view lists), its chosen parameters the inputs, its feature tree the function.
 *
 * - **The cell** (`cells/<name>.json`, library format v4): parameters = the exposed inputs (a range, choices, or a
 *   table's column), `views.model3d.generator` = `niulang.feature-tree` v1 naming the function's snapshot, and
 *   `views.model3d.stored` = a preview STEP of the part at the defaults (`models/<cell>-r<N>.step`), so both apps
 *   can show it without building anything. A part with no inputs that has no tree of its own (a bought part's STEP)
 *   is a stored cell: the STEP is the model.
 * - **The function** (`functions/<cell>/r<N>.json`, format `niulang-cell-function` v1, its own contract): the part's
 *   mechanical nodes as they were (features, sketches, parameters, named refs; provenance and build results left
 *   out). A new file only when the tree changed; a revision's function is the newest file at or below it.
 * - **Placing** copies the function into a new part with its ids renamed for the new item, sets the inputs as the
 *   part's parameters (niulang.params.set: sketches bound to them re-solve, D0196), builds it with the engine, and
 *   pins it in `views/3d/library.json` (library, cell, revision, inputs, generator), as the hardware does (D0131).
 *   The same cell, revision and inputs reuse the part.
 * - **Revisions** (D0347 rules 5–6): saving the same cell again makes the next revision when the tree or the
 *   inputs changed (core `reviseCell`), and the answer says which placed parts would change (pinned to a revision
 *   whose function differs from the newest). Placed parts keep their revision; nothing is changed under them.
 */
import { cellFileAt } from "./cell-files.ts";
import { readOldFile } from "./view-store.ts";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { exactOnly, applyExprs, cellFilePath, applySketchExprs, type AssemblyAnswer, type CellInput, editSketch, hasSketchExprs, type LibraryAddAnswer, type LibraryAddParams, type LibraryPin, type LibraryPlaceAnswer, type LibraryPlaceParams, type LibraryUse, type LibraryUsesAnswer, type Methods, type ParamsAnswer, parseParamTable, type ParamsView, resolveParams, type Sketch } from "@niulang/core";
import { type Actor, canonicalJson, cellFile, cellFolder, cellPoint, libraryCellId, FEATURE_TREE_GENERATOR, type Library, LibraryCell, type LibraryCellInput, loadLibrary, originOf, reviseCell, saveLibrary, STANDARD_HARDWARE_LIBRARY } from "@zhinu/core";
import type { NiulangData } from "./kb.ts";
import { bareCellPath, isTestbench, KB_BACKUPS_DIR, libraryCellNiulangStepFile, libraryCellStepFile, OLD_LIBRARY_MODELS_DIR, RESERVED_LIBRARY_NAMES, testbenchTests, type Writer } from "@zhinu/kb";
import { actorOf } from "./actor.ts";
import { moveToTrash, whoOf } from "@zhinu/server/trash";
import { isInside, isLibraryFolder, keepMachinePathsLocal, libraryFilePath, readLibraryFolderFiles, relKey, writeLibraryCells, writeLibraryFolderFiles } from "@zhinu/kb-host";

export const MY_PARTS_LIBRARY = "my-parts";
export const CELL_FUNCTION_FORMAT = "niulang-cell-function";
export const CELL_FUNCTION_SCHEMA_VERSION = 1;
export const FEATURE_TREE_GENERATOR_VERSION = 1;
/** The cell's 3D view files that make its function (Niulang D0216); everything else (measurements, drawings, the pin) is not part of it. */
const FUNCTION_FILES = ["features.json", "sketches.json", "parameters.json", "refs.json"] as const;
/** What decides whether the function changed: the refs carry geometry from the last build, so only their names count. */
const COMPARED = ["features.json", "sketches.json", "parameters.json"] as const;
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export interface CellFunction {
  format: typeof CELL_FUNCTION_FORMAT;
  schemaVersion: number;
  library: string;
  cell: string;
  /** The revision this snapshot was saved at. */
  revision: number;
  source: { item: string; title: string };
  /** File name (in the cell's 3D view, `views/3d/`) → its nodes by id. */
  files: Record<string, Record<string, Record<string, unknown>>>;
}

export interface CellContext {
  root: string;
  open(): Promise<NiulangData>;
  writer(by: string): Writer;
  /** A new cell's folder (in `project`, else a project of its own) with its README (the cell's identity) written. */
  newItem(id: string, title: string, project: string | undefined, by: string): Promise<string>;
  ensureCollection(path: string): void;
  writeMany(list: { path: string; node: Record<string, unknown> }[], by: string): Promise<void>;
  paramsGet(item: string): Promise<ParamsView>;
  paramsSet(p: Methods["params.set"]["params"]): Promise<ParamsAnswer>;
  recompute(body: string, by: string): Promise<{ status?: string; text: string }>;
  stepImport(p: Methods["step.import"]["params"]): Promise<Methods["step.import"]["result"]>;
  assemblyAdd(p: Methods["assembly.add"]["params"]): Promise<AssemblyAnswer>;
  assemblyCreate(p: Methods["assembly.create"]["params"]): Promise<AssemblyAnswer>;
  /** A coloured STEP of a cell (its assembly view's parts where they sit, else its bodies) to `out` (relative to the root). */
  exportStep(item: string, out: string, by: string): Promise<{ file: string }>;
  writePin(item: string, pin: LibraryPin, by: string): Promise<void>;
  readPin(item: string): Promise<LibraryPin | undefined>;
}

const stable = (v: unknown): string => JSON.stringify(sortKeys(v));
function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]));
  return v;
}
const pretty = (v: unknown) => JSON.stringify(sortKeys(v), null, 2) + "\n";
const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "x";
const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);
const cellBase = (name: string) => cellFile(name).slice("cells/".length, -".json".length);
/**
 * The folder / file base of a cell's functions and previews (review 1): its cell file's base, plus a short hash of the
 * name when characters were replaced, so "支架" and "外壳" (both `_`) or "Plate A" and "Plate_A" never share one.
 */
export const cellFilesBase = (name: string) => (cellBase(name) === name ? name : `${cellBase(name)}-${hash(name).slice(0, 8)}`);
/** A library folder: the name must be a plain folder name (review 9), so nothing is read outside libraries/. */
function libFolder(root: string, library: string): string {
  if (!NAME_RE.test(library) || library.includes("..")) throw new Error(`"${library}" isn't a library name (letters, digits, ".", "_" and "-")`);
  return join(root, "libraries", library);
}
/** A file a cell names (its function, its STEP), inside its library folder or refused (review 9). */
function inLibrary(root: string, library: string, rel: string): string {
  const dir = libFolder(root, library);
  const abs = resolve(libraryFilePath(dir, rel));
  if (isAbsolute(rel) || !isInside(abs, dir)) throw new Error(`${rel} is outside library ${library}'s folder`);
  return abs;
}

/** A file of a library as its cells name it (`<cell>/views/…`, `models/…`) → its path in the knowledge base: the cell's folder ends in .cell (Qixi Q0578). */
const inFolderRel = (root: string, folderRel: string, rel: string): string => relKey(root, libraryFilePath(join(root, folderRel), rel));

// ── library folders on disk (the same files packages/server's PartLibraries reads) ──

/** A workspace library, read and migrated in memory (Zhinü D0013); undefined when the folder isn't there. v5 (Qixi Q0009): README.md + a folder per cell; older: library.json + cells/. */
export function readWorkspaceLibrary(root: string, library: string): Library | undefined {
  const dir = libFolder(root, library);
  if (!isLibraryFolder(dir)) return undefined;
  return loadLibrary(readLibraryFolderFiles(dir));
}

/** The knowledge base's library folders (names). */
export function workspaceLibraries(root: string): string[] {
  const d = join(root, "libraries");
  if (!existsSync(d)) return [];
  // libraries/testbenches/ is never a library of parts (Qixi Q0045), whatever its README says (fixT review).
  return readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory() && NAME_RE.test(e.name) && !RESERVED_LIBRARY_NAMES.has(e.name.toLowerCase()) && isLibraryFolder(join(d, e.name))).map((e) => e.name).sort();
}

/**
 * Write a whole library (every cell at the current format, so the folder's version is true for all of them). A folder
 * still at v4 (library.json + cells/) gets the v5 files, then its old ones are moved to `_kb/local/backups/` (as
 * Zhinü's library migration does, packages/server/src/library-migrate.ts), never half one format and half the other.
 */
/** Two sentences joined with a full stop between them (batch 37 s2: "…by Ben Before r3 …" read as one), none added when the first already ends one. */
export function joinSentences(first: string, second: string): string {
  const a = first.trim(), b = second.trim();
  if (!a || !b) return a || b;
  return `${/[.!?…]["')\]]?$/.test(a) ? a : `${a}.`} ${b}`;
}

/**
 * A revised cell's provenance (Zhinü D0016): this change's actor, time and reason. An agent's change is unverified,
 * whatever the cell said. The earlier `why` was someone else's reason for an earlier change (batch 36 fixP: Ben's pilot
 * note stayed beside an agent's `modifiedBy`, reading as the agent's): it is never left as this change's reason. When
 * the revisions don't record it already, it is kept quoted as what the reason read before this revision, with no
 * claim of who wrote it (the schema keeps one `why`, not its history).
 */
export function revisedProvenance(prev: LibraryCell, cell: LibraryCell, actor: Actor, writer: Writer, now: string, reason: string): LibraryCell["provenance"] {
  const old = prev.provenance.why?.trim();
  const notes = new Set(prev.revisions.map((r) => r.note?.trim()).filter(Boolean));
  // A reason this code wrote last time starts with that revision's note: only what it carried from before is kept.
  const lastNote = prev.revisions.at(-1)?.note?.trim();
  // (The stop this code put after that note, batch 37 s2, goes with it.)
  const carried = old && lastNote && old.startsWith(lastNote) ? old.slice(lastNote.length).replace(/^\.?\s*/, "") : old && !notes.has(old) ? `Before r${cell.revision} the cell's reason read: "${old}"` : "";
  const why = joinSentences(reason, carried);
  const { why: _earlier, ...rest } = cell.provenance;
  const v = cell.provenance.verification;
  return { ...rest, modifiedBy: actor, modifiedAt: now, why, verification: { ...v, level: writer.kind === "agent" ? "unverified" : v.level, stale: v.level !== "unverified" } };
}

/**
 * The library as it will be written, read back in memory first (batch 36 fixP): a cell that wouldn't read (an agent's
 * provenance with no provider did) is refused before any file of the save is written, so a failed save leaves the cell
 * and its library as they were, and readable.
 */
function checkReadable(lib: Library, cellName: string): void {
  try {
    const left = Object.entries(loadLibrary(saveLibrary(lib)).leftOut ?? {})[0];
    if (left) throw new Error(`${left[0]}: ${left[1]}`);
  } catch (e) {
    throw new Error(`${cellName} wasn't saved: library ${lib.name} wouldn't read back with it (${(e as Error).message}). Nothing was written.`);
  }
}

function writeLibrary(root: string, lib: Library, changed: string[] = []): void {
  const dir = libFolder(root, lib.name);
  for (const n of changed) if (lib.leftOut?.[n]) throw new Error(`${lib.name} already has a ${n} that this Qixi left out: ${lib.leftOut[n]}. Its files were kept as they are; put that right, or use another name`);
  checkReadable(lib, changed.join(", ") || lib.name);
  // A path on this computer stays in _kb/local/ (Q0005); views a changed cell no longer has are removed (Q0009).
  const cells = keepMachinePathsLocal(root, lib.cells, (c) => c.id ?? libraryCellId(lib.name, c.name), changed);
  const { "README.md": readme, ...rest } = saveLibrary({ ...lib, cells });
  writeLibraryCells(dir, rest, changed.map((c) => cellFolder(c)));
  writeLibraryFolderFiles(dir, { "README.md": readme! });
  const old = ["library.json", "cells"].filter((n) => existsSync(join(dir, n)));
  if (old.length) {
    const to = join(root, KB_BACKUPS_DIR, "libraries-v4", `${lib.name}-${new Date().toISOString().replace(/[:.]/g, "-")}`);
    mkdirSync(to, { recursive: true });
    for (const n of old) renameSync(join(dir, n), join(to, n));
  }
}

function readFunction(root: string, library: string, rel: string): CellFunction {
  const raw = JSON.parse(readFileSync(inLibrary(root, library, rel), "utf8")) as CellFunction;
  if (raw.format !== CELL_FUNCTION_FORMAT) throw new Error(`${rel} isn't a Niulang cell function`);
  if (raw.schemaVersion > CELL_FUNCTION_SCHEMA_VERSION) throw new Error(`${rel} is cell function format v${raw.schemaVersion}; this Niulang reads up to v${CELL_FUNCTION_SCHEMA_VERSION}. Please update Niulang.`);
  return raw;
}

/** The function file a revision uses: the newest `functions/<cell>/r<k>.json` with k ≤ revision. */
export function functionFileFor(root: string, library: string, cell: string, revision: number): string | undefined {
  const dir = join(libFolder(root, library), "functions", cellFilesBase(cell));
  if (!existsSync(dir)) return undefined;
  const ks = readdirSync(dir).map((f) => /^r(\d+)\.json$/.exec(f)).filter((m): m is RegExpExecArray => !!m).map((m) => Number(m[1])).filter((k) => k <= revision).sort((a, b) => b - a);
  return ks.length ? `functions/${cellFilesBase(cell)}/r${ks[0]}.json` : undefined;
}

// ── the function: a snapshot of the part ──

const isNode = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v) && typeof (v as { kind?: unknown }).kind === "string";

/** The cell's function as it is now: its 3D view's nodes, provenance and build results left out. */
function snapshotOf(d: NiulangData, item: string, opts: { allowProposals?: boolean } = {}): { files: CellFunction["files"]; title: string; trees: string[]; imported: boolean } {
  const it = d.items.get(item);
  if (!it) throw new Error(`no cell ${item} (niulang_cells lists them)`);
  if (it.value.cellKind !== "mechanical") throw new Error(`${it.value.title} is a ${it.value.cellKind} cell; a library cell is made from a part (a mechanical cell)`);
  const files: CellFunction["files"] = {};
  for (const f of FUNCTION_FILES) {
    // The 3D view's file (kbSchemaVersion 7: 3d.jsonl, its nodes of this old file's kinds; 6: the map file), else
    // the old mechanical/ one (cellFileAt's fallbacks).
    const rel = cellFileAt(d.root, it.dir, f);
    if (!existsSync(join(d.root, rel))) continue;
    const raw = readOldFile(d.root, rel, f) as Record<string, unknown>;
    const nodes: Record<string, Record<string, unknown>> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (!isNode(v)) continue;
      const { provenance: _p, ...rest } = v;
      if (rest.kind === "body-tree") delete rest.result;
      nodes[k] = rest;
    }
    if (Object.keys(nodes).length) files[f] = nodes;
  }
  const trees = [...d.trees.values()].filter((t) => t.item === item && t.stored).map((t) => t.value.body);
  const feats = Object.values(files["features.json"] ?? {}).filter((n) => n.kind === "feature" && !n.deleted);
  const unkept = feats.filter((n) => n.proposal);
  if (unkept.length && !opts.allowProposals) throw new Error(`${it.value.title} has proposals not kept yet (${unkept.map((n) => String(n.title)).join(", ")}): keep or drop them first, so the cell is what the part is`);
  return { files, title: it.value.title, trees, imported: feats.some((n) => n.feature === "imported") };
}

/** What decides a new revision: features, sketches and parameters as stored, and the refs' names. */
function functionKey(files: CellFunction["files"]): string {
  const refs = Object.fromEntries(Object.entries(files["refs.json"] ?? {}).map(([k, v]) => [k, [v.name, v.aliases]]));
  return stable({ ...Object.fromEntries(COMPARED.map((f) => [f, files[f] ?? {}])), refs });
}

/** Numbers rounded for comparing two worked-out functions: a sketch re-solved from other starting geometry lands within 1e-6. */
function rounded(v: unknown): unknown {
  if (typeof v === "number") return Number.isFinite(v) ? Math.round(v * 1e6) / 1e6 : v;
  if (Array.isArray(v)) return v.map(rounded);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, rounded(x)]));
  return v;
}

/**
 * The function as a part placed at these inputs would have it (batch 25 c6): the inputs set as the parameters'
 * expressions (as placing does through niulang.params.set: the active configuration's value if it has one, else the
 * parameter's own), the parameters worked out, every feature's expressions applied and every sketch with bound
 * dimensions solved again. Undefined when it doesn't work out (the caller then counts the revision as a change).
 * Sketches that only follow a moved sketch (projections, D0196) aren't followed here: they keep the source's
 * geometry, so a values-only revision of such a part still counts as a change (over-reports, never under-reports).
 */
function evaluatedKey(files: CellFunction["files"], inputs: Record<string, string>, units: Record<string, string | undefined>): string | undefined {
  try {
    const tables = Object.entries(files["parameters.json"] ?? {}).filter(([, n]) => n.kind === "parameters");
    if (tables.length !== 1) return undefined;
    const [tk, raw] = tables[0]!;
    const t = parseParamTable(structuredClone(raw));
    const conf = t.active ? t.configurations.find((c) => c.name === t.active) : undefined;
    for (const [name, v] of Object.entries(inputs)) {
      const e = exprOf(v, units[name]);
      if (conf && name in conf.values) conf.values[name] = e;
      else if (t.parameters.some((x) => x.name === name)) t.parameters = t.parameters.map((x) => (x.name === name ? { ...x, expr: e } : x));
      else return undefined;
    }
    const r = resolveParams(t);
    if (r.errors.size) return undefined;
    const features = Object.fromEntries(Object.entries(files["features.json"] ?? {}).map(([k, n]) => {
      if (n.kind !== "feature" || !n.exprs) return [k, n];
      const a = applyExprs(n, r.values);
      if (a.errors.length) throw new Error(a.errors.join("; "));
      return [k, a.feature];
    }));
    const sketches = Object.fromEntries(Object.entries(files["sketches.json"] ?? {}).map(([k, n]) => {
      if (n.kind !== "sketch" || !hasSketchExprs(n as unknown as Sketch)) return [k, n];
      const a = applySketchExprs(n as unknown as Sketch, r.values);
      if (a.errors.length) throw new Error(a.errors.join("; "));
      if (!a.changed.length) return [k, n];
      const solved = editSketch(a.sketch, [], { params: r.values });
      if (solved.report.status === "over" || solved.report.status === "failed") throw new Error(solved.report.text);
      return [k, { ...n, ...(solved.sketch as unknown as Record<string, unknown>) }];
    }));
    const params = { ...files["parameters.json"], [tk]: t as unknown as Record<string, unknown> };
    return stable(rounded(JSON.parse(functionKey({ ...files, "features.json": features, "sketches.json": sketches, "parameters.json": params }))));
  } catch {
    return undefined;
  }
}

/**
 * Whether a part placed from one function file at these inputs would be made as from the other (batch 25 c6): a
 * revision that only changed the source part's own values of the inputs (the cell saved again after trying another
 * length on the source part) builds every placed part the same, so it isn't a change for them.
 */
function sameAtInputs(root: string, library: string, a: string, b: string, inputs: Record<string, string>, units: Record<string, string | undefined>): boolean {
  if (a === b) return true;
  const fa = readFunction(root, library, a).files;
  const fb = readFunction(root, library, b).files;
  if (functionKey(fa) === functionKey(fb)) return true;
  const ka = evaluatedKey(fa, inputs, units);
  return ka !== undefined && ka === evaluatedKey(fb, inputs, units);
}

/**
 * Rename every id of the function for a new item (Niulang D0216): an id with the source item's id as a dash-separated
 * part gets the new item's there (`bracket-pad-1` → `bracket-40-pad-1`, `ref-bracket-pad-1-end` likewise); any other
 * (a sketch named by hand) is prefixed with it. The ids are the nodes' keys and ids and the bodies they name; strings
 * equal to one, `kind:id` subjects and collection keys follow. Other strings are never touched.
 */
export function renameFunction(files: CellFunction["files"], from: string, to: string): CellFunction["files"] {
  const ids = new Map<string, string>([[from, to]]);
  const esc = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const has = new RegExp(`(^|-)${esc}(?=-|$)`);
  const part = new RegExp(`(^|-)${esc}(?=-|$)`, "g");
  const add = (id: string) => {
    if (!ids.has(id)) ids.set(id, has.test(id) ? id.replace(part, `$1${to}`) : `${to}-${id}`);
  };
  // The ids are the nodes' keys and ids, and the bodies they name (review 8: only ids, never a value that merely
  // looks like one, so item "one" leaves sideType "one-side" alone).
  for (const nodes of Object.values(files)) {
    for (const [k, n] of Object.entries(nodes)) {
      add(k);
      if (typeof n.id === "string") add(n.id);
      if (typeof n.body === "string") add(n.body);
    }
  }
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") {
      if (ids.has(v)) return ids.get(v);
      const c = v.indexOf(":");
      if (c > 0 && /^[a-z-]+$/.test(v.slice(0, c)) && ids.has(v.slice(c + 1))) return `${v.slice(0, c)}:${ids.get(v.slice(c + 1))}`;
      return v;
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [ids.get(k) ?? k, walk(x)]));
    return v;
  };
  return walk(files) as CellFunction["files"];
}

// ── the cell's domain ──

/** A number written with or without the parameter's unit ("20", "20 mm") as the bare number; undefined if it isn't one. */
function bare(v: string, unit: string | undefined): string | undefined {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*([a-z°]*)\s*$/i.exec(v);
  if (!m || (m[2] && m[2] !== unit && !(unit === "deg" && m[2] === "°"))) return undefined;
  return String(+m[1]!);
}

/**
 * A cell input from what was asked and the part's parameter: its type, ends, choices and default, numbers bare in the
 * parameter's unit (review 4: "20 mm" → "20"; anything not a number in that unit refused, as are empty choices and a
 * table column with no values).
 */
function cellParameter(x: CellInput, p: ParamsView["parameters"][number] | undefined, rows: Record<string, string>[] | undefined) {
  const inTable = !!rows?.some((r) => r[x.name] !== undefined);
  const type = x.type ?? (x.choices?.length ? "choice" : x.min !== undefined || x.max !== undefined ? "range" : inTable ? "table" : "free");
  const unit = p?.unit && p.unit !== "" ? p.unit : undefined;
  const num = (v: string, what: string) => {
    const b = bare(v, unit);
    if (b === undefined) throw new Error(`${x.name}'s ${what} "${v}" isn't a number${unit ? ` in ${unit}` : ""}`);
    return b;
  };
  const choices = type === "choice" ? (x.choices ?? []).map((c) => num(c, "choice")) : undefined;
  if (type === "choice" && !choices!.length) throw new Error(`${x.name} is a choice with no choices: give the values (e.g. 20, 30, 40)`);
  if (type === "table" && !inTable) throw new Error(`${x.name} is a table column, but no row gives it a value`);
  const min = x.min !== undefined ? num(x.min, "minimum") : undefined;
  const max = x.max !== undefined ? num(x.max, "maximum") : undefined;
  const now = p?.value !== undefined ? String(+p.value.toFixed(6)) : undefined;
  const given = x.default !== undefined ? num(x.default, "default") : undefined;
  const dflt = given ?? (type === "choice" && now && !choices!.includes(now) ? choices![0] : type === "table" && rows?.length && now && !rows.some((r) => r[x.name] === now) ? rows[0]![x.name] : now);
  return {
    type,
    ...(dflt !== undefined ? { default: dflt } : {}),
    ...(choices ? { choices } : {}),
    ...(min !== undefined ? { min } : {}),
    ...(max !== undefined ? { max } : {}),
    ...(unit ? { unit } : {}),
    description: x.description ?? x.name,
  };
}

/** A value for a parameter: a bare number gets the parameter's unit ("40" → "40 mm"). */
const exprOf = (value: string, unit: string | undefined) => (unit && /^-?\d+(\.\d+)?$/.test(value.trim()) ? `${value.trim()} ${unit}` : value);

// ── where a cell is used ──

async function usesOf(ctx: CellContext, d: NiulangData, library: string, cell: LibraryCell): Promise<LibraryUse[]> {
  const latest = functionFileFor(ctx.root, library, cell.name, cell.revision);
  const units = Object.fromEntries(Object.entries(cell.parameters).map(([k, v]) => [k, v.unit]));
  const out: LibraryUse[] = [];
  for (const it of d.items.values()) {
    const pin = await ctx.readPin(it.value.id);
    if (!pin || pin.library !== library || pin.cell !== cell.name) continue;
    const fn = functionFileFor(ctx.root, library, cell.name, pin.revision);
    const assemblies = [...d.assemblies.values()].filter((a) => a.value.instances.some((x) => x.item === it.value.id)).map((a) => ({ id: a.value.id, title: d.items.get(a.item ?? "")?.value.title ?? a.value.id }));
    // Stored cells have no function file: a newer revision with another STEP changes them.
    // A feature-tree cell: the placed part's function against the newest, both worked out at its inputs (c6).
    const changes = pin.revision < cell.revision && (latest ? !fn || !sameAtInputs(ctx.root, library, fn, latest, pin.inputs, units) : pin.inputsHash !== storedHash(cell));
    out.push({ item: it.value.id, title: it.value.title, revision: pin.revision, inputs: pin.inputs, assemblies, wouldChange: changes });
  }
  return out.sort((a, b) => a.item.localeCompare(b.item));
}

const storedHash = (c: LibraryCell) => c.views.model3d?.stored?.hash ?? "";

function usesText(cell: string, revision: number, uses: LibraryUse[]): string {
  if (!uses.length) return `${cell} r${revision} isn't placed anywhere yet.`;
  const changing = uses.filter((u) => u.wouldChange);
  const line = (u: LibraryUse) => `${u.title} (r${u.revision}${Object.keys(u.inputs).length ? `, ${Object.entries(u.inputs).map(([k, v]) => `${k} ${v}`).join(", ")}` : ""}${u.assemblies.length ? `, in ${u.assemblies.map((a) => a.title).join(", ")}` : ""})`;
  return [
    `Placed: ${uses.length} part${uses.length === 1 ? "" : "s"}.`,
    changing.length ? `Would change with r${revision}: ${changing.map(line).join("; ")}. They stay pinned to their revision until placed again.` : `None would change with r${revision}.`,
  ].join(" ");
}

export async function libraryUses(ctx: CellContext, p: { library?: string; cell: string }): Promise<LibraryUsesAnswer> {
  const { library, cell } = findCell(ctx.root, p.library, p.cell);
  const d = await ctx.open();
  const uses = await usesOf(ctx, d, library, cell);
  const src = (cell.views.model3d?.generator?.settings as { source?: { item?: string } } | undefined)?.source?.item;
  let sourceChanged: boolean | undefined;
  const fnFile = functionFileFor(ctx.root, library, cell.name, cell.revision);
  if (src && fnFile && d.items.has(src)) sourceChanged = functionKey(snapshotOf(d, src, { allowProposals: true }).files) !== functionKey(readFunction(ctx.root, library, fnFile).files);
  const srcTitle = src ? d.items.get(src)?.value.title ?? src : undefined;
  const text = [`${cell.name} (library ${library}) is at r${cell.revision}.`, usesText(cell.name, cell.revision, uses), sourceChanged ? `${srcTitle}'s feature tree changed since r${cell.revision}: save it as the cell again (niulang_library_add) to make r${cell.revision + 1}.` : ""].filter(Boolean).join(" ");
  return { library, cell: cell.name, revision: cell.revision, uses, ...(sourceChanged !== undefined ? { sourceChanged } : {}), text };
}

/** A cell by name in a workspace library (the given one, else the first that has it). */
export function findCell(root: string, library: string | undefined, name: string): { library: string; cell: LibraryCell; lib: Library } {
  if (library) libFolder(root, library); // a plain folder name, or refused (review 9)
  const names = library ? [library] : workspaceLibraries(root);
  for (const n of names) {
    const lib = readWorkspaceLibrary(root, n);
    if (!lib) continue;
    const c = lib.cells[name] ?? Object.values(lib.cells).find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (c) return { library: n, cell: c, lib };
  }
  throw new Error(library ? `no cell ${name} in library ${library}` : `no cell ${name} in the knowledge base's libraries (${names.join(", ") || "none yet"}) or the standard hardware`);
}

// ── saving a part as a cell ──

/** The part a cell was made from: its generator's source, or for a stored cell its source ref "Title (item)" (review 2). */
function sourceItemOf(c: LibraryCell): string | undefined {
  const g = (c.views.model3d?.generator?.settings as { source?: { item?: string } } | undefined)?.source?.item;
  if (g) return g;
  return c.source?.kind === "part" ? /\(([a-z0-9][a-z0-9-]*)\)$/.exec(c.source.ref ?? "")?.[1] : undefined;
}

/** A cell Niulang made (a part saved by library.add), as opposed to one Zhinü made (a symbol, a footprint, a datasheet's family). */
const niulangMade = (c: LibraryCell) => c.source?.kind === "part" && (c.keywords ?? []).includes("mechanical");

export async function libraryAdd(ctx: CellContext, p: LibraryAddParams): Promise<LibraryAddAnswer> {
  // The item is a library cell itself (Niulang 0229): its 3D is modelled in its own folder, so saving it records that 3D
  // as the cell's model (what Zhinü's Library view and a board's footprint show), nothing is copied.
  const self = (await ctx.open()).items.get(p.item);
  if (self?.library) return libraryCellOwn3d(ctx, p, self.library);
  const library = p.library?.trim() || MY_PARTS_LIBRARY;
  if (!NAME_RE.test(library)) throw new Error(`a library name is letters, digits, ".", "_" and "-" (not "${library}")`);
  if (library === STANDARD_HARDWARE_LIBRARY || library === "generic") throw new Error(`the ${library} library is built in; save the part in a library of your own (default ${MY_PARTS_LIBRARY})`);
  const d = await ctx.open();
  const snap = snapshotOf(d, p.item);
  const inputs = p.inputs ?? [];
  const bodies = [...d.bodies.values()].filter((b) => b.item === p.item);
  // Stored: a part with no tree of its own (a bought part's STEP), or one that starts from an imported STEP, with no inputs.
  const stored = !snap.trees.length || snap.imported;
  if (stored && inputs.length) throw new Error(`${snap.title} ${snap.trees.length ? "starts from an imported STEP" : "has no feature tree (it is a STEP as it came)"}: it can be a cell as it is, with no inputs; inputs need a part modelled with features and parameters`);
  if (stored && bodies.length !== 1) throw new Error(`${snap.title} has ${bodies.length} bodies; a cell made from a STEP takes one body`);
  if (!stored && !snap.trees.length) throw new Error(`${snap.title} has no body to make a cell from`);

  // The inputs are the part's parameters (niulang_params).
  const params = inputs.length ? await ctx.paramsGet(p.item) : undefined;
  const parameters: Record<string, ReturnType<typeof cellParameter>> = {};
  /** The values the part has now: what its preview STEP shows (review 5). */
  const actual: Record<string, string> = {};
  for (const x of inputs) {
    const pv = params?.parameters.find((y) => y.name === x.name);
    if (!pv) throw new Error(`${snap.title} has no parameter ${x.name} (its parameters: ${params?.parameters.map((y) => y.name).join(", ") || "none"}). Add it with niulang_params and use it in the feature (a value written as its name), then save the cell`);
    if (!pv.usedBy.length) throw new Error(`parameter ${x.name} isn't used by any feature or sketch of ${snap.title}, so changing it would change nothing`);
    parameters[x.name] = cellParameter(x, pv, p.rows);
    if (pv.value !== undefined) actual[x.name] = String(+pv.value.toFixed(6));
  }
  const tableCols = Object.entries(parameters).filter(([, v]) => v.type === "table").map(([k]) => k);
  if (tableCols.length && !p.rows?.length) throw new Error(`inputs ${tableCols.join(", ")} are a table's columns: give the rows`);
  const table = tableCols.length ? { columns: tableCols, rows: p.rows!.map((r) => ({ values: Object.fromEntries(tableCols.filter((c) => r[c] !== undefined).map((c) => [c, String(r[c])])) })) } : undefined;

  const name = p.cell?.trim() || snap.title;
  let lib = readWorkspaceLibrary(ctx.root, library);
  const created = !lib;
  if (!lib) lib = { name: library, title: p.libraryTitle?.trim() || (library === MY_PARTS_LIBRARY ? "My parts" : library), description: library === MY_PARTS_LIBRARY ? "Parts made in this knowledge base (Niulang feature trees and STEP files), grown as they are used (D0347 rule 12)" : "", cells: {} };
  const prev = lib.cells[name];
  // A cell Zhinü made (a bought part's symbol, footprint, datasheet; Niulang 0229) takes this part as its 3D view: it
  // keeps everything else. Inputs need a family of Niulang's own, and a 3D view another tool generates isn't replaced.
  const electrical = !!prev && !niulangMade(prev);
  if (electrical && inputs.length) throw new Error(`${name} in ${library} is a cell of its own (made in Zhinü): its 3D view can be this part as it is, with no inputs`);
  if (electrical && prev.views.model3d?.generator && prev.views.model3d.generator.id !== FEATURE_TREE_GENERATOR) throw new Error(`${name} in ${library}'s 3D view is made by ${prev.views.model3d.generator.id}; pick another name`);
  // A taken name is this part's cell or refused (review 2): a cell of another generator, another part's.
  if (prev && !electrical && (!prev.views.model3d || (prev.views.model3d.generator && prev.views.model3d.generator.id !== FEATURE_TREE_GENERATOR))) throw new Error(`${name} in ${library} isn't a Niulang part's cell; pick another name`);
  const prevSource = prev ? sourceItemOf(prev) : undefined;
  if (prev && prevSource !== p.item && !(electrical && !prev.views.model3d?.generator)) throw new Error(`${name} in ${library} is made from ${prevSource ?? "something else"}, not ${p.item}; pick another name`);
  // Two names, one file (review 1): "Plate A" and "Plate_A", or two names in Chinese, would overwrite each other.
  const clash = Object.values(lib.cells).find((c) => c.name !== name && cellFolder(c.name).toLowerCase() === cellFolder(name).toLowerCase());
  if (clash) throw new Error(`${name} and ${clash.name} would be saved in the same folder (${cellFolder(name)}/): add letters or digits to the name (e.g. "${name} 2" or a Latin word beside it)`);

  const now = new Date().toISOString();
  const writer = ctx.writer(p.by);
  const actor = actorOf(writer);
  const base = cellFilesBase(name);
  const nextRev = (prev?.revision ?? 0) + 1;
  const files: string[] = [];
  const folderRel = `libraries/${library}`;

  // The function: a new file only when the tree changed.
  let fnRel: string | undefined;
  let modelRel: string;
  let modelHash: string | undefined;
  const firstBody = stored ? bodies[0]! : d.bodies.get(snap.trees[0]!);
  if (!firstBody || !existsSync(join(ctx.root, firstBody.step))) throw new Error(`${snap.title} isn't built yet (no STEP of its body): build it first`);
  exactOnly(firstBody.value, "a library cell");
  const stepBytes = readFileSync(join(ctx.root, firstBody.step));
  const stepHash = createHash("sha256").update(stepBytes).digest("hex").slice(0, 16);
  if (!stored) {
    const prevFn = prev ? functionFileFor(ctx.root, library, name, prev.revision) : undefined;
    const same = prevFn && functionKey(readFunction(ctx.root, library, prevFn).files) === functionKey(snap.files);
    fnRel = same ? prevFn! : `functions/${base}/r${nextRev}.json`;
    const prevModel = prev?.views.model3d?.stored;
    modelRel = same && prevModel ? prevModel.file : `models/${base}-r${nextRev}.step`;
    modelHash = same && prevModel?.hash ? prevModel.hash : stepHash;
  } else {
    const prevModel = prev?.views.model3d?.stored;
    // A Zhinü-made library cell taking this part's STEP as it is (no generator): in the cell (batch 36 f1, Niulang
    // 0234's rule). A part cell of Niulang's own keeps `models/<cell>-r<N>.step`, as Niulang 0234 leaves it.
    const inCell = electrical ? libraryCellNiulangStepFile(cellFolder(name)) : undefined;
    const same = prevModel?.hash === stepHash && (!inCell || prevModel.file === inCell);
    modelRel = same ? prevModel!.file : inCell ?? `models/${base}-r${nextRev}.step`;
    modelHash = stepHash;
  }
  const defaults: Record<string, string> = Object.fromEntries(Object.entries(parameters).filter(([, v]) => v.default !== undefined).map(([k, v]) => [k, v.default!]));
  const model3d = {
    ...(stored ? {} : { generator: { id: FEATURE_TREE_GENERATOR, version: FEATURE_TREE_GENERATOR_VERSION, settings: { function: fnRel, source: { item: p.item } } } }),
    stored: { file: modelRel, hash: modelHash, ...(stored ? {} : { inputs: actual }) },
  };
  const next = electrical ? LibraryCell.parse({ ...prev, views: { ...prev.views, model3d } }) : LibraryCell.parse({
    name, kind: "other", role: "family", source: { kind: "part", ref: `${snap.title} (${p.item})` },
    description: p.description?.trim() || prev?.description || `${snap.title}, a Niulang part${inputs.length ? ` with ${inputs.map((x) => x.name).join(", ")} as inputs` : ""}`,
    keywords: [...new Set([...(prev?.keywords ?? []), "mechanical", "category:Parts"])],
    symbol: { libId: `${library}:${name}`, fields: { Reference: "M", Value: name }, power: "none", unitCount: 1, pins: [], graphics: [], pinNames: { offset: 0, hidden: true }, pinNumbersHidden: true },
    parameters, constraints: [], ...(table ? { table } : {}),
    views: {
      model3d: {
        ...(stored ? {} : { generator: { id: FEATURE_TREE_GENERATOR, version: FEATURE_TREE_GENERATOR_VERSION, settings: { function: fnRel, source: { item: p.item } } } }),
        stored: { file: modelRel, hash: modelHash, ...(stored ? {} : { inputs: actual }) },
      },
    },
    revision: prev?.revision ?? 1, revisions: prev?.revisions ?? [],
    provenance: prev?.provenance ?? { origin: originOf(actor), createdBy: actor, createdAt: now, verification: { level: "unverified", stale: false, history: [] } },
  } satisfies LibraryCellInput);
  // The default point must be one of the cell's own (review 4).
  const dp = cellPoint(next, defaults);
  if (!dp.check.ok) throw new Error(`the default inputs (${Object.entries(defaults).map(([k, v]) => `${k} ${v}`).join(", ")}) aren't in the cell's domain: ${dp.check.problems.join("; ")}`);
  // This change's reason: the revision's note and, on a revision, the provenance's `why` (batch 36 fixP).
  const reason = p.note?.trim() || (!prev ? `made from ${snap.title}` : electrical ? `3D model saved from Niulang (${snap.title})` : `saved again from ${snap.title} in Niulang`);
  const cell = reviseCell(prev, next, writer.id, reason, now);
  const revised = !prev || cell.revision !== prev.revision;
  // An agent's change is unverified, whatever the cell said (Zhinü D0016).
  if (revised && prev) cell.provenance = revisedProvenance(prev, cell, actor, writer, now, reason);

  // Checked before any file is written (batch 36 fixP): a refusal leaves the cell and the library as they were.
  if (revised) checkReadable({ ...lib, cells: { ...lib.cells, [name]: cell } }, name);

  if (revised) {
    const dir = libFolder(ctx.root, library);
    // A new function or preview file is written even if one is there (review 1: a cell deleted and saved again must not
    // pick up the old one's); one this revision shares with the last is left as it is.
    const prevFnRel = (prev?.views.model3d?.generator?.settings as { function?: string } | undefined)?.function;
    if (fnRel && fnRel !== prevFnRel) {
      const fn: CellFunction = { format: CELL_FUNCTION_FORMAT, schemaVersion: CELL_FUNCTION_SCHEMA_VERSION, library, cell: name, revision: cell.revision, source: { item: p.item, title: snap.title }, files: snap.files };
      mkdirSync(dirname(libraryFilePath(dir, fnRel)), { recursive: true });
      writeFileSync(libraryFilePath(dir, fnRel), pretty(fn));
      files.push(inFolderRel(ctx.root, folderRel, fnRel));
    }
    const intoCell = stored && electrical && !(modelRel === prev?.views.model3d?.stored?.file && modelHash === prev?.views.model3d?.stored?.hash);
    if (intoCell) {
      modelIntoCell(ctx.root, folderRel, name, modelRel, { copy: firstBody.step }, actor, now);
      files.push(inFolderRel(ctx.root, folderRel, modelRel));
    } else if (modelRel !== prev?.views.model3d?.stored?.file) {
      mkdirSync(dirname(libraryFilePath(dir, modelRel)), { recursive: true });
      copyFileSync(join(ctx.root, firstBody.step), libraryFilePath(dir, modelRel));
      files.push(inFolderRel(ctx.root, folderRel, modelRel));
    }
    writeLibrary(ctx.root, { ...lib, cells: { ...lib.cells, [name]: cell } }, [name]);
    if (intoCell) oldModelToTrash(ctx.root, folderRel, lib, name, prev?.views.model3d?.stored?.file, modelRel, actor, now);
    files.push(inFolderRel(ctx.root, folderRel, `${cellFolder(name)}/README.md`));
  }

  const uses = await usesOf(ctx, await ctx.open(), library, cell);
  const domain = Object.entries(parameters).map(([k, v]) => `${k} ${v.type === "choice" ? (v.choices ?? []).join(" / ") : v.type === "range" ? `${v.min ?? "…"}–${v.max ?? "…"}` : v.type === "table" ? `from the table (${table!.rows.length} rows)` : "any"}${v.unit ? ` ${v.unit}` : ""} (default ${v.default ?? "none"})`).join("; ");
  const head = !revised
    ? `${name} in ${lib.title} is unchanged: still r${cell.revision}.`
    : created || !prev
      ? `Saved ${snap.title} as ${name} r1 in ${lib.title} (libraries/${library})${stored ? ", its STEP as the model" : `: inputs ${domain || "none"}`}. Zhinü's and Niulang's Library views list it; place it with niulang_library_place.`
      : `Saved ${name} r${cell.revision} in ${lib.title}${fnRel && files.some((f) => f.endsWith(fnRel!)) ? " (the feature tree changed)" : " (the inputs changed)"}.`;
  return { library, cell: name, revision: cell.revision, created: !prev, revised, files, uses, text: `${head} ${usesText(name, cell.revision, uses)}` };
}

/**
 * A library cell's 3D STEP into the cell (batch 36 f1, Niulang 0234's rule): `src` (a file in the knowledge base) becomes
 * `<library>/<modelRel>`; a different one there before goes to the Qixi trash (restorable, D0327), never overwritten.
 * A STEP brought in (`<cell>/views/3d/imported/<cell>.step`, `add_model_file`) is source and stays: the cell's Niulang
 * bodies may be built from it. The new file is complete beside its place before the old one goes (review A: a failed
 * copy never leaves the cell pointing at nothing); the earlier save in `models/` goes after the cell is written
 * (`oldModelToTrash`). Returns what went to the trash.
 */
function modelIntoCell(root: string, folderRel: string, cellName: string, modelRel: string, src: { move: string } | { copy: string }, by: Actor, at: string): string[] {
  const why = `${cellName}'s 3D model replaced by its 3D saved from Niulang`;
  const dest = join(root, inFolderRel(root, folderRel, modelRel));
  mkdirSync(dirname(dest), { recursive: true });
  let ready: string;
  if ("move" in src) ready = join(root, src.move);
  else {
    ready = join(dirname(dest), `.${basename(modelRel, ".step")}-copy-${process.pid}.step`);
    try {
      copyFileSync(join(root, src.copy), ready);
    } catch (e) {
      rmSync(ready, { force: true });
      throw e;
    }
  }
  const trashed: string[] = [];
  if (existsSync(dest)) {
    moveToTrash(root, [inFolderRel(root, folderRel, modelRel)], { who: whoOf(by), at, why });
    trashed.push(inFolderRel(root, folderRel, modelRel));
  }
  renameSync(ready, dest);
  return trashed;
}

/**
 * The cell's earlier model in the library's shared `models/` (`models/<cell>-…`, from before f1; the v16 migration leaves
 * it) to the Qixi trash, once the cell names its new one, when no other cell names it; `models/` with it once empty.
 * Only a plain file name in `models/` (review A: a `stored.file` with `..` from a library file someone else wrote never
 * moves anything outside the folder).
 */
function oldModelToTrash(root: string, folderRel: string, lib: Library, cellName: string, prevFile: string | undefined, modelRel: string, by: Actor, at: string): string[] {
  if (!prevFile || prevFile === modelRel) return [];
  const prefix = `${OLD_LIBRARY_MODELS_DIR}/${cellFilesBase(cellName)}-`;
  if (!prevFile.startsWith(prefix) || !/^[^/\\]+$/.test(prevFile.slice(OLD_LIBRARY_MODELS_DIR.length + 1)) || prevFile.split("/").includes("..")) return [];
  if (Object.values(lib.cells).some((c) => c.name !== cellName && c.views.model3d?.stored?.file === prevFile) || !existsSync(join(root, inFolderRel(root, folderRel, prevFile)))) return [];
  moveToTrash(root, [inFolderRel(root, folderRel, prevFile)], { who: whoOf(by), at, why: `${cellName}'s 3D model replaced by its 3D saved from Niulang` });
  const modelsDir = join(root, folderRel, OLD_LIBRARY_MODELS_DIR);
  try {
    if (existsSync(modelsDir) && !readdirSync(modelsDir).length) rmdirSync(modelsDir);
  } catch {
    /* another file just arrived: the folder stays */
  }
  return [inFolderRel(root, folderRel, prevFile)];
}

/**
 * `library.add` on a library cell itself (Niulang 0229): its 3D view (`views/3d/3d.jsonl`, several bodies) and its
 * assembly view (its own bodies placed, the parts supplied with it) are in its own folder already. Saving records a
 * coloured STEP of all of it as the cell's stored model, in the cell (`<cell>/views/3d/imported/<cell>-3d.step`, batch
 * 36 f1 after Niulang 0234; before, the library's shared `models/<cell>-3d-<hash>.step`), what Zhinü's Library view and
 * a footprint show; the cell's symbol, footprint, models and datasheet are kept. The same STEP again changes nothing;
 * another replaces it, the earlier one going to the Qixi trash (restorable), never overwritten.
 * No inputs (a bought part is one thing); no function snapshot (the tree is the cell's own, not copied).
 */
async function libraryCellOwn3d(ctx: CellContext, p: LibraryAddParams, library: string): Promise<LibraryAddAnswer> {
  if (p.library?.trim() && p.library.trim() !== library) throw new Error(`${p.item} is a cell of library ${library}: its 3D is saved there (not in ${p.library})`);
  if (p.inputs?.length) throw new Error(`${p.item} is a library cell modelled in its own folder: it is saved as it is, with no inputs (a family with inputs is a part saved from a project)`);
  const d = await ctx.open();
  const it = d.items.get(p.item)!;
  const lib = readWorkspaceLibrary(ctx.root, library);
  const prev = lib && Object.values(lib.cells).find((c) => libraryCellId(library, c.name) === p.item || (c as { id?: string }).id === p.item);
  if (!lib || !prev) throw new Error(`${p.item} isn't a cell of library ${library} any more`);
  const bodies = [...d.bodies.values()].filter((b) => b.item === p.item);
  if (!bodies.length && !d.assemblies.has(p.item)) throw new Error(`${it.value.title} has no 3D yet: model its bodies first (niulang_feature_add with item ${p.item})`);
  if (prev.views.model3d?.generator && prev.views.model3d.generator.id !== FEATURE_TREE_GENERATOR) throw new Error(`${prev.name}'s 3D view is made by ${prev.views.model3d.generator.id}; it isn't replaced`);
  const writer = ctx.writer(p.by);
  const actor = actorOf(writer);
  const now = new Date().toISOString();
  const folderRel = `libraries/${library}`;
  // The maker's STEP is the model (batch 37 s4, Niulang 0236): Niulang writes its own only when it is missing or bad.
  const brought = broughtInStep(ctx.root, folderRel, prev.name);
  const badNow = p.makerStepBad?.trim();
  if (badNow && (!brought || brought.niulangMade)) throw new Error(`${prev.name} has no maker's STEP to call bad (${brought ? `${brought.rel} was made in Niulang` : `nothing at ${libraryCellStepFile(cellFolder(prev.name))}`}); save without makerStepBad`);
  if (brought && !brought.niulangMade && !badNow && !brought.bad) return makerStepAsModel(ctx.root, folderRel, library, lib, prev, brought, p, writer, actor, now, it.value.title, bodies.length);
  const makerBad = brought && !brought.niulangMade ? (badNow ?? brought.bad) : undefined;
  // In the cell (batch 36 f1, Niulang 0234's rule): `<cell>/views/3d/imported/<cell>-3d.step`, never the library's
  // shared `models/`. Exported first to a scratch name beside it, then renamed into place.
  const modelRel = libraryCellNiulangStepFile(cellFolder(prev.name));
  const tmpRel = inFolderRel(ctx.root, folderRel, `${dirname(modelRel)}/.${basename(modelRel, ".step")}-new.step`);
  // The STEP's header carries the time it was written: the hash is of the rest, so the same model is the same file.
  const hashOf = (b: Buffer) => createHash("sha256").update(b.toString("utf8").replace(/FILE_NAME\([^;]*;/, "")).digest("hex").slice(0, 16);
  const prevStored = prev.views.model3d?.stored;
  let cell: LibraryCell, trashed: string[];
  try {
    await ctx.exportStep(p.item, tmpRel, p.by);
    const h = hashOf(readFileSync(join(ctx.root, tmpRel)));
    if (prevStored?.hash === h && prevStored.file === modelRel && existsSync(join(ctx.root, inFolderRel(ctx.root, folderRel, modelRel)))) {
      rmSync(join(ctx.root, tmpRel), { force: true });
      if (makerBad) markMakerRejected(ctx.root, folderRel, brought!, makerBad, actor, now);
      const gone = brought?.niulangMade ? earlierNiulangStepToTrash(ctx.root, folderRel, prev.name, brought, actor, now) : [];
      return { library, cell: prev.name, revision: prev.revision, created: false, revised: false, files: [], uses: [], text: `${prev.name} in ${lib.title}: its 3D model is unchanged (${prevStored.file}).${gone.length ? ` Its earlier STEP made in Niulang is in the trash (${gone.join(", ")}), restorable: one STEP per cell.` : ""}` };
    }
    const next = LibraryCell.parse({ ...prev, views: { ...prev.views, model3d: { stored: { file: modelRel, hash: h } } } });
    const reason = p.note?.trim() || `3D view saved as its model (${bodies.length} bod${bodies.length === 1 ? "y" : "ies"}${d.assemblies.has(p.item) ? ", with its assembly view" : ""})${makerBad ? `, the maker's STEP being bad: ${makerBad}` : ""}`;
    cell = reviseCell(prev, next, writer.id, reason, now);
    // An agent's change is unverified, whatever the cell said (Zhinü D0016).
    cell.provenance = revisedProvenance(prev, cell, actor, writer, now, reason);
    // The cell as it will be read, checked before its STEP goes in (batch 36 fixP): a refusal leaves the cell as it was.
    checkReadable({ ...lib, cells: { ...lib.cells, [prev.name]: cell } }, prev.name);
    trashed = modelIntoCell(ctx.root, folderRel, prev.name, modelRel, { move: tmpRel }, actor, now);
  } catch (e) {
    // A failed export or check leaves no half-written scratch file in the cell (review A).
    rmSync(join(ctx.root, tmpRel), { force: true });
    throw e;
  }
  writeLibrary(ctx.root, { ...lib, cells: { ...lib.cells, [prev.name]: cell } }, [prev.name]);
  trashed.push(...oldModelToTrash(ctx.root, folderRel, lib, prev.name, prevStored?.file, modelRel, actor, now));
  if (makerBad) markMakerRejected(ctx.root, folderRel, brought!, makerBad, actor, now);
  if (brought?.niulangMade) trashed.push(...earlierNiulangStepToTrash(ctx.root, folderRel, prev.name, brought, actor, now));
  const files = [inFolderRel(ctx.root, folderRel, modelRel), inFolderRel(ctx.root, folderRel, `${cellFolder(prev.name)}/README.md`)];
  const badText = makerBad ? ` The maker's STEP (${brought!.rel}) stays as it came, its record marked rejected: ${makerBad}.` : "";
  return { library, cell: prev.name, revision: cell.revision, created: false, revised: true, files, uses: [], text: `Saved ${it.value.title}'s 3D (${bodies.length} bod${bodies.length === 1 ? "y" : "ies"}${d.assemblies.has(p.item) ? " and its assembly view: its own bodies and what comes with it" : ""}) as ${prev.name}'s 3D model in ${lib.title} (${inFolderRel(ctx.root, folderRel, modelRel)}); Zhinü's Library view shows it.${trashed.length ? ` The earlier one is in the trash (${trashed.join(", ")}), restorable.` : ""} Its symbol, footprint, models and datasheet are as they were.${badText}` };
}

/**
 * The cell's STEP brought in (`<cell>/views/3d/imported/<cell>.step`, `add_model_file`) and what its record
 * (`views/3d/model3d-source.json`, when it names this file) says (batch 37 s4, Niulang 0236). `niulangMade`: the record's
 * source is `niulang-from-datasheet`, an earlier Niulang export brought in by hand, not the maker's. A file with no record
 * is taken as the maker's (nothing says otherwise, and it is never trashed). `bad`: not a STEP file, or its record
 * already rejected. Not a plain file (a link, a folder): none.
 */
type BroughtIn = { rel: string; srcRel: string; record?: Record<string, unknown>; niulangMade: boolean; bad?: string };
function broughtInStep(root: string, folderRel: string, cellName: string): BroughtIn | undefined {
  const rel = libraryCellStepFile(cellFolder(cellName));
  const abs = join(root, inFolderRel(root, folderRel, rel));
  try {
    if (!lstatSync(abs).isFile()) return undefined;
  } catch {
    return undefined;
  }
  const srcRel = `${cellFolder(cellName)}/views/3d/model3d-source.json`;
  let record: Record<string, unknown> | undefined;
  try {
    const r = JSON.parse(readFileSync(join(root, inFolderRel(root, folderRel, srcRel)), "utf8")) as unknown;
    if (r && typeof r === "object" && !Array.isArray(r) && bareCellPath(String((r as { file?: unknown }).file)) === `${folderRel}/${rel}`) record = r as Record<string, unknown>;
  } catch {
    /* no record, or one that can't be read: the file's source is unknown */
  }
  const niulangMade = (record?.source as { kind?: unknown } | undefined)?.kind === "niulang-from-datasheet";
  const head = readFileSync(abs).subarray(0, 64).toString("latin1").trimStart();
  const bad = !head.startsWith("ISO-10303-21") ? "it isn't a STEP file (no ISO-10303-21 header)" : record?.status === "rejected" ? String(record.note ?? "its record says rejected") : undefined;
  return { rel, srcRel, ...(record ? { record } : {}), niulangMade, ...(bad ? { bad } : {}) };
}

/**
 * The maker's STEP as the cell's 3D model (batch 37 s4, Niulang 0236; Ben: "If maker already provides step, I don't see
 * why niulang would need make another"): the cell's `stored` names it with its hash (16 hex of the sha256, as
 * `add_model_file` writes), no STEP is exported, and a copy Niulang made before (`<cell>-3d.step`) goes to the Qixi trash
 * once the cell no longer names it. The cell's Niulang 3D view stays as it is.
 */
function makerStepAsModel(root: string, folderRel: string, library: string, lib: Library, prev: LibraryCell, brought: BroughtIn, p: LibraryAddParams, writer: Writer, actor: Actor, now: string, title: string, bodies: number): LibraryAddAnswer {
  const h = createHash("sha256").update(readFileSync(join(root, inFolderRel(root, folderRel, brought.rel)))).digest("hex").slice(0, 16);
  const copyRel = libraryCellNiulangStepFile(cellFolder(prev.name));
  const hadCopy = existsSync(join(root, inFolderRel(root, folderRel, copyRel)));
  const prevStored = prev.views.model3d?.stored;
  const same = prevStored?.file === brought.rel && prevStored.hash === h;
  const own = bodies ? ` Its Niulang 3D view (${bodies} bod${bodies === 1 ? "y" : "ies"}) stays as it is; it isn't saved as a STEP while the maker's is good. If the maker's is wrong (units, orientation, broken solids), save again with makerStepBad saying what.` : "";
  if (same && !hadCopy) return { library, cell: prev.name, revision: prev.revision, created: false, revised: false, files: [], uses: [], text: `${prev.name} in ${lib.title}: its 3D model is the maker's STEP (${brought.rel}), unchanged.${own}` };
  let cell = prev;
  if (!same) {
    const next = LibraryCell.parse({ ...prev, views: { ...prev.views, model3d: { stored: { file: brought.rel, hash: h } } } });
    const reason = p.note?.trim() || "the maker's STEP as its 3D model (Niulang makes none while the maker's is good)";
    cell = reviseCell(prev, next, writer.id, reason, now);
    cell.provenance = revisedProvenance(prev, cell, actor, writer, now, reason);
    checkReadable({ ...lib, cells: { ...lib.cells, [prev.name]: cell } }, prev.name);
    writeLibrary(root, { ...lib, cells: { ...lib.cells, [prev.name]: cell } }, [prev.name]);
  }
  // Only once the cell names the maker's file: Niulang's copy is never the model any more.
  const trashed: string[] = [];
  if (hadCopy) {
    moveToTrash(root, [inFolderRel(root, folderRel, copyRel)], { who: whoOf(actor), at: now, why: `${prev.name}'s 3D model is the maker's STEP; Niulang's copy isn't needed (batch 37 s4)` });
    trashed.push(inFolderRel(root, folderRel, copyRel));
  }
  trashed.push(...oldModelToTrash(root, folderRel, lib, prev.name, prevStored?.file, brought.rel, actor, now));
  const files = same ? [] : [inFolderRel(root, folderRel, `${cellFolder(prev.name)}/README.md`)];
  return { library, cell: prev.name, revision: cell.revision, created: false, revised: !same, files, uses: [], text: `${title}'s 3D model is the maker's STEP (${inFolderRel(root, folderRel, brought.rel)})${same ? ", as it was" : `, r${cell.revision}`}; Niulang wrote none.${trashed.length ? ` Niulang's earlier copy is in the trash (${trashed.join(", ")}), restorable.` : ""}${own}` };
}

/** The maker's STEP said to be bad: its record marked rejected with the reason, who and when (written whole, then renamed). */
function markMakerRejected(root: string, folderRel: string, brought: BroughtIn, reason: string, by: Actor, at: string): void {
  if (!brought.record) return; // no record to mark: the reason is in the cell's revision
  if (brought.record.status === "rejected" && String(brought.record.note ?? "").startsWith(reason)) return; // said already
  const note = `${reason} (said by ${whoOf(by).by}, ${at.slice(0, 10)}; Niulang's own STEP is the cell's model, batch 37 s4)`;
  const f = join(root, inFolderRel(root, folderRel, brought.srcRel));
  const tmp = `${f}.tmp-${process.pid}`;
  writeFileSync(tmp, canonicalJson({ ...brought.record, status: "rejected", note }) + "\n");
  renameSync(tmp, f);
}

/**
 * An earlier Niulang export brought in by hand as the cell's model (`<cell>.step`, source `niulang-from-datasheet`), once
 * the cell names Niulang's own STEP: to the Qixi trash with its record (restorable), so the cell has one STEP (batch 37
 * s4; Ben: "if there was maker step then keep that and trash others").
 */
function earlierNiulangStepToTrash(root: string, folderRel: string, cellName: string, brought: BroughtIn, by: Actor, at: string): string[] {
  const paths = [inFolderRel(root, folderRel, brought.rel), ...(existsSync(join(root, inFolderRel(root, folderRel, brought.srcRel))) ? [inFolderRel(root, folderRel, brought.srcRel)] : [])];
  moveToTrash(root, paths, { who: whoOf(by), at, why: `${cellName}'s 3D model is its STEP saved from Niulang; the earlier Niulang export isn't needed (batch 37 s4)` });
  return paths;
}

// ── placing a cell of the knowledge base's own ──

/** A placed part's function as it is now (its tree, or for a STEP part its body's STEP hash): edited by hand, it differs. */
export function placedHash(d: NiulangData, item: string): string {
  const snap = snapshotOf(d, item, { allowProposals: true });
  const steps = [...d.bodies.values()].filter((b) => b.item === item && !snap.trees.length).map((b) => (b.value as { stepHash?: string }).stepHash ?? "");
  return hash(functionKey(snap.files) + steps.join(","));
}

export async function placeOwnCell(ctx: CellContext, p: LibraryPlaceParams): Promise<LibraryPlaceAnswer> {
  const { library, cell } = findCell(ctx.root, p.library, p.cell);
  // A testbench is never placed (Qixi Q0045; the one test, isTestbench): fixT review, Niulang's placing path too.
  if (isTestbench(cell, `libraries/${library}/${cell.name}`)) throw new Error(`${cell.name} is a testbench (it tests ${testbenchTests(cell).join(", ") || "what fits its slot"}), not a part: it can't be placed (Q0045)`);
  const point = cellPoint(cell, p.inputs ?? {});
  if (!point.check.ok) throw new Error(`${cell.name} can't be made with these inputs: ${point.check.problems.join("; ")}`);
  const g = cell.views.model3d?.generator;
  const st = cell.views.model3d?.stored;
  if (!g && !st) throw new Error(`${cell.name} has no 3D view to place`);
  if (g && g.id !== FEATURE_TREE_GENERATOR) throw new Error(`${cell.name}'s 3D view is made by ${g.id}, which Niulang can't run yet`);
  const inputs = point.inputs;
  const vals = Object.values(inputs);
  const base = slug([cell.name, ...vals].join("-")) + (cell.revision > 1 ? `-r${cell.revision}` : "");
  const title = `${cell.name}${vals.length ? ` ${Object.entries(inputs).map(([k, v]) => `${k} ${v}`).join(", ")}` : ""}`;
  const inputsHash = g ? hash(stable({ fn: (g.settings as { function?: string } | undefined)?.function, inputs })) : (st?.hash ?? "");
  const pin: LibraryPin = { library, cell: cell.name, revision: cell.revision, inputs, generator: g ? g.id : "stored", version: g ? g.version : 1, inputsHash };

  let d = await ctx.open();
  let built = false;
  let note = "";
  // The part's id: the cell and its inputs; one taken by another part (the source part itself, for a cell with no
  // inputs) gets -2, -3, …; one already made from the same cell, revision and inputs is reused.
  let id = base, changed: string | undefined;
  // Reused only while it is still what was placed (review 7): its function as built, hashed into the pin.
  for (let k = 2; d.items.has(id); k++) {
    const had = await ctx.readPin(id);
    if (had && had.library === library && had.cell === cell.name && had.revision === cell.revision && stable(had.inputs) === stable(inputs) && had.functionHash !== undefined && had.functionHash === placedHash(d, id)) break;
    if (had?.cell === cell.name && had.library === library) changed ??= id;
    id = `${base}-${k}`;
  }
  const existing = d.items.get(id);
  if (existing) {
    // reused
  } else if (!g) {
    // A stored cell: its STEP as a new part (the same import a person does, Niulang D0120).
    const r = await ctx.stepImport({ item: id, title, ...(p.project ? { project: p.project } : {}), file: st!.file, path: inLibrary(ctx.root, library, st!.file), by: p.by });
    await ctx.writePin(r.item, { ...pin, functionHash: placedHash(await ctx.open(), r.item) }, p.by);
    built = true;
  } else {
    const rel = (g.settings as { function?: string } | undefined)?.function;
    if (!rel) throw new Error(`${cell.name} r${cell.revision} names no function file`);
    const fn = readFunction(ctx.root, library, rel);
    const files = renameFunction(fn.files, fn.source.item, id);
    const dir = await ctx.newItem(id, title, p.project, p.by);
    const writes: { path: string; node: Record<string, unknown> }[] = [];
    for (const [f, nodes] of Object.entries(files)) {
      ctx.ensureCollection(cellFilePath(dir, f));
      for (const n of Object.values(nodes)) writes.push({ path: cellFilePath(dir, f), node: { ...n, ...(n.kind === "parameters" ? { item: id } : {}) } });
    }
    await ctx.writeMany(writes, p.by);
    // The inputs as the part's parameters: features and bound sketch dimensions follow, bodies are rebuilt.
    const pv = await ctx.paramsGet(id);
    const set: Record<string, string> = {};
    for (const [k, v] of Object.entries(inputs)) {
      const cur = pv.parameters.find((x) => x.name === k);
      if (!cur) throw new Error(`${cell.name} r${cell.revision}'s function has no parameter ${k}`);
      const e = exprOf(v, cell.parameters[k]?.unit);
      if (cur.using !== e) set[k] = e;
    }
    if (Object.keys(set).length) await ctx.paramsSet({ item: id, set, by: p.by });
    d = await ctx.open();
    const failed: string[] = [];
    for (const t of [...d.trees.values()].filter((x) => x.item === id)) {
      if (!d.bodies.has(t.value.body) || !t.value.result) {
        const r = await ctx.recompute(t.value.body, p.by);
        if (r.status && r.status !== "ok") failed.push(r.text);
      } else if (t.value.result.status !== "ok") failed.push(`${t.value.body} is ${t.value.result.status}`);
    }
    if (failed.length) note = ` It didn't build cleanly for these inputs: ${failed.join("; ")}.`;
    await ctx.writePin(id, { ...pin, functionHash: placedHash(await ctx.open(), id) }, p.by);
    built = true;
  }
  d = await ctx.open();
  const dir = d.items.get(id)?.dir;
  const refs = Object.fromEntries([...d.refs.values()].filter((r) => dir !== undefined && r.file.startsWith(`${dir}/`) && !r.value.lost).map((r) => [r.value.name, r.value.id]));
  let assembly: AssemblyAnswer | undefined;
  if (p.assembly) assembly = await ctx.assemblyAdd({ assembly: p.assembly, item: id, by: p.by });
  else if (p.assemblyTitle) assembly = await ctx.assemblyCreate({ title: p.assemblyTitle, parts: [{ item: id }], ...(p.project ? { project: p.project } : {}), by: p.by });
  const instance = assembly?.assembly.instances.filter((x) => x.item === id).at(-1)?.id;
  const text = `${title} (${cell.name} r${cell.revision} from ${library}): ${built ? "built" : "already in the project, reused"} (${id})${built && changed ? `, a part of its own beside ${changed}, which was changed or is of another revision` : ""}${assembly ? `, placed in ${assembly.assembly.id} as ${instance}` : ""}.${note} Refs: ${Object.keys(refs).slice(0, 8).join(", ") || "none"}${Object.keys(refs).length > 8 ? ", …" : ""}.`;
  return { item: id, title, built, refs, ...(assembly ? { assembly } : {}), ...(instance ? { instance } : {}), pin, text };
}

/** The knowledge base's own 3D cells in words (matching `text` when given), for niulang_library_find. */
export function ownCellsText(root: string, text?: string): string {
  const words = (text ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  for (const n of workspaceLibraries(root)) {
    let lib: Library | undefined;
    try {
      lib = readWorkspaceLibrary(root, n);
    } catch (e) {
      lines.push(`- library ${n} can't be read: ${(e as Error).message}`);
      continue;
    }
    for (const c of Object.values(lib?.cells ?? {})) {
      if (!c.views.model3d || isTestbench(c)) continue; // a testbench is never offered (Q0045)
      if (!words.every((w) => `${c.name} ${c.description} ${c.keywords.join(" ")}`.toLowerCase().includes(w))) continue;
      const ins = Object.entries(c.parameters).map(([k, v]) => `${k} ${v.type === "choice" ? (v.choices ?? []).join("/") : v.type === "range" ? `${v.min ?? "…"}–${v.max ?? "…"}` : v.type === "table" ? (c.table?.rows ?? []).map((r) => r.values[k]).filter(Boolean).join("/") : "any"}${v.unit ? ` ${v.unit}` : ""} (default ${v.default ?? "-"})`);
      lines.push(`- ${c.name} (library ${n}, r${c.revision}): ${c.description}. Inputs: ${ins.join("; ") || "none"}.`);
    }
  }
  return lines.length ? ["The knowledge base's own parts:", ...lines].join("\n") : "";
}
