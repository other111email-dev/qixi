/**
 * Library folders laid out like projects (Qixi Q0009, batch 27 e12; library format v5): one library level (what is
 * owned, updated or pinned as a whole), no `cells/` level, every library cell an ordinary cell folder (Q0008):
 *
 *   README.md                               front matter { format: "zhinu-library", schemaVersion, id, kind: library,
 *                                           name, title, owner?, version?, pin? }; the body is the description
 *   <cell>/README.md                        the cell's identity (id, kind: cell, library, name, partKind, role, sourcing,
 *                                           revisions, provenance, …); the body is its description
 *   <cell>/views/symbol/symbol.json         the symbol (symbol, styles, its generator)
 *   <cell>/views/layout/footprint.json      the footprint view (a footprint is the cell's layout view)
 *   <cell>/views/3d/model3d.json            the 3D view
 *   <cell>/views/models/<entry>/entry.json  the model view (library format v7, Qixi Q0020): one folder per entry, its
 *                                           metadata and pin map; the model file beside it. KiCad's Sim.* fields are the
 *                                           `kicad` entry (was views/spice/model.json, still read for one version)
 *   <cell>/views/datasheet/datasheet.jsonl  a bought part's domain, as records of its datasheet view (kbSchemaVersion 18,
 *     + data/family.csv, data/ordering.csv  Qixi Q0036): `ordering` (inputs, part number template, rules not yet claims),
 *                                           `variants` over data/family.csv (data per point) with one claim a column, and
 *                                           `variants` over data/ordering.csv (the ordering codes). All marked `family`;
 *                                           the reading's own records in the same file are the datasheet tools' (a save
 *                                           here replaces only the `family` ones: the host splices, kb-host
 *                                           library-folder.ts). Were knowledge/family.json and table.jsonl (still read).
 *   <cell>/views/3d/imported/<cell>.step    a stored STEP (kbSchemaVersion 16, Niulang 0234; was models/ at the top)
 *   models/  functions/                     Niulang's feature-tree previews and snapshots
 *
 * Here: the split of one cell's JSON (library format v4's `cells/<name>.json`, its content unchanged) into those files
 * and back, on plain JSON, so both core's library format (`packages/core/src/library.ts`) and the knowledge base
 * migration (`packages/kb-host`, kbSchemaVersion 6) use one definition. Portable (D0019).
 */
import { parseFrontMatter } from "./write.ts";
import { frontMatterText } from "./cell-paths.ts";
import { listedViewFolders } from "./view-kinds.ts";
import { datasheetRecordsText, emptyHeader, FAMILY_CSV, familyFromRecords, familyHasContent, type FamilyJson, familyToRecords, familyVariantNames, ORDERING_CSV, parseDatasheetRecords, readmeFieldsFromHeader } from "./datasheet-records.ts";

export const LIBRARY_V5 = 5;
/** Folders a library keeps beside its cells (never a cell's folder). */
export const LIBRARY_RESERVED = new Set(["models", "functions", "cells", "views", "knowledge", "history", "releases", "derived"]);
/** The library everyone's own approved parts go in (was `real-parts`, e12). */
export const OWN_PARTS_LIBRARY = "parts";
export const OLD_OWN_PARTS_LIBRARY = "real-parts";

type Obj = Record<string, unknown>;
export type LibraryFileMap = Record<string, string>;

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys((v as Obj)[k])]));
  return v;
}
const stable = (v: unknown): string => `${JSON.stringify(sortKeys(v), null, 2)}\n`;

/** A cell's folder in a library: its name with anything but letters, digits, `.`, `_` and `-` replaced (a reserved name gets a trailing `_`). */
export function libraryCellFolder(name: string): string {
  const b = name.replace(/[^A-Za-z0-9._-]+/g, "_");
  return LIBRARY_RESERVED.has(b.toLowerCase()) || b.startsWith(".") ? `${b}_` : b;
}
/** The files of one cell, relative to the library folder. */
export function libraryCellFiles(name: string) {
  const d = libraryCellFolder(name);
  return { dir: d, readme: `${d}/README.md`, symbol: `${d}/views/symbol/symbol.json`, footprint: `${d}/views/layout/footprint.json`, model3d: `${d}/views/3d/model3d.json`, models: `${d}/views/models`, spice: `${d}/views/spice/model.json`, family: `${d}/knowledge/family.json`, table: `${d}/table.jsonl`, datasheet: `${d}/views/datasheet/datasheet.jsonl`, familyCsv: `${d}/views/datasheet/${FAMILY_CSV}`, orderingCsv: `${d}/views/datasheet/${ORDERING_CSV}` };
}

// ---------------------------------------------------------------------------------------------------------------------
// The model view (library format v7, Qixi Q0020): `views/models/<entry>/entry.json` + the model file beside it.

/** A model entry's knowledge base id (a node id has no `/`): `model:<cell id>:<entry id>`. */
export const modelEntryDocId = (cellId: string, entry: string) => `model:${cellId}:${entry}`;

/** The entry KiCad's Sim.* fields of a library cell are (library format v5's `views/spice/model.json`). */
export const KICAD_MODEL_ENTRY = "kicad";
/** A name that stays inside its folder: no separators, not "." or "..", no leading dot (an entry id, a model file's name). */
export const isPlainName = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9_][A-Za-z0-9._+-]{0,79}$/.test(s) && !s.includes("..");

/** Model text files an entry may keep beside its entry.json. */
export const MODEL_FILE_RE = /\.(lib|va|cir|sub|mod|inc|txt|sp|spice|ckt)$/i;

/** KiCad's Sim.Pins ("1=+ 2=-", symbol pin = model pin) as a map, in order. */
export function simPinsMap(text: string | undefined): [string, string][] {
  if (!text?.trim()) return [];
  return text.trim().split(/\s+/).map((p) => p.split("=")).filter((x) => x.length === 2 && x[0] && x[1]).map((x) => [x[0]!, x[1]!]);
}

/**
 * The `kicad` entry's sidecar (and its .subckt file, if any) for a library cell's model (`{ fields, subckt?, note? }`,
 * KiCad's Sim.* fields). `prev`: the entry as it was, whose other metadata (level, source, review…) is kept.
 */
export function kicadModelEntry(o: { cellId: string; name: string; mpn?: string; datasheet?: string; model: Obj; prev?: Obj }): { doc: Obj; text?: string } {
  const fields = (o.model.fields ?? {}) as Record<string, string>;
  const subckt = typeof o.model.subckt === "string" && o.model.subckt.trim() ? o.model.subckt : undefined;
  const pins = simPinsMap(fields["Sim.Pins"]);
  const prev = o.prev ?? {};
  const prevPart = (prev.part ?? {}) as Obj;
  const doc: Obj = {
    ...prev,
    id: modelEntryDocId(o.cellId, KICAD_MODEL_ENTRY),
    kind: "sim-model",
    title: typeof prev.title === "string" ? prev.title : `KiCad model: ${o.name}`,
    simModelSchemaVersion: 2,
    entry: KICAD_MODEL_ENTRY,
    cell: o.cellId,
    part: { ...prevPart, mpn: o.mpn ?? o.name, aliases: Array.isArray(prevPart.aliases) ? prevPart.aliases : [] },
    form: "kicad",
    language: "kicad",
    level: prev.level ?? "electrical",
    source: prev.source ?? { kind: "library", ...(o.datasheet ? { datasheet: o.datasheet } : {}) },
    fields,
    file: subckt ? `${KICAD_MODEL_ENTRY}.lib` : "",
    name: fields["Sim.Name"] ?? o.name,
    ports: pins.map((p) => p[1]),
    pins: Object.fromEntries(pins),
    method: typeof prev.method === "string" ? prev.method : "KiCad Sim.* fields of the library cell",
    numbers: Array.isArray(prev.numbers) ? prev.numbers : [],
    checks: Array.isArray(prev.checks) ? prev.checks : [],
    default: prev.default ?? true,
  };
  if (typeof o.model.note === "string") doc.note = o.model.note;
  else delete doc.note;
  return { doc, ...(subckt ? { text: subckt } : {}) };
}

/** A library cell's model (`{ fields, subckt?, note? }`) from its `kicad` entry. */
export function modelOfKicadEntry(doc: Obj, text: string | undefined): Obj {
  return { fields: (doc.fields ?? {}) as Obj, ...(text?.trim() ? { subckt: text } : {}), ...(typeof doc.note === "string" ? { note: doc.note } : {}) };
}

/** The model entries in a cell folder's files (`dir`: the cell's folder in the map), each its sidecar + `text` (the model file). Broken sidecars are skipped (kb check reports them). */
export function modelEntriesOf(files: LibraryFileMap, dir: string): Obj[] {
  const out: Obj[] = [];
  const re = new RegExp(`^${dir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/views/models/([^/]+)/entry\\.json$`);
  for (const p of Object.keys(files).sort()) {
    const m = re.exec(p);
    if (!m) continue;
    let doc: Obj;
    try {
      doc = JSON.parse(files[p]!) as Obj;
    } catch {
      continue;
    }
    if (!doc || typeof doc !== "object" || Array.isArray(doc)) continue;
    const file = isPlainName(doc.file) ? doc.file : undefined; // never a path out of the entry's folder
    const text = file ? files[`${dir}/views/models/${m[1]}/${file}`] : undefined;
    out.push({ ...doc, entry: typeof doc.entry === "string" ? doc.entry : m[1], ...(text !== undefined ? { text } : {}) });
  }
  return out.sort((a, b) => (a.entry === KICAD_MODEL_ENTRY ? -1 : b.entry === KICAD_MODEL_ENTRY ? 1 : String(a.entry).localeCompare(String(b.entry))));
}
/** A library cell's id when it has none yet: the library and the cell's folder. */
export const libraryCellId = (library: string, name: string) => `${library}-${libraryCellFolder(name)}`.toLowerCase();

const readmeBody = (title: string, description: string) => `# ${title}\n${description.trim() ? `\n${description.trim()}\n` : ""}`;
/** The description from a README body written by `readmeBody`: its heading and the blank lines round it dropped. */
const descriptionOf = (body: string) => body.replace(/^\s*#[^\n]*\n?/, "").trim();

/** Cell fields that are its identity (README front matter); the rest goes to its views, knowledge and table. */
const IDENTITY = ["id", "implements", "source", "keywords", "categories", "datasheet", "datasheetFile", "sourcing", "board", "plugsInto", "testbench_for", "tests", "fits", "slot", "formerPaths", "proposal", "revision", "revisions", "provenance"];

/** One cell's JSON (as library format v4 stored it) → the files of its folder. */
export function libraryCellToFiles(library: string, cell: Obj): LibraryFileMap {
  const name = String(cell.name);
  const f = libraryCellFiles(name);
  const out: LibraryFileMap = {};
  const views = (cell.views ?? {}) as Obj;
  const ident: Obj = { id: cell.id ?? libraryCellId(library, name), kind: "cell", schemaVersion: 3, title: name, library, name, partKind: cell.kind, ...(cell.role !== undefined ? { role: cell.role } : {}) };
  for (const k of IDENTITY) if (k !== "id" && cell[k] !== undefined && !(Array.isArray(cell[k]) && !(cell[k] as unknown[]).length && k !== "revisions")) ident[k] = cell[k];
  out[f.readme] = frontMatterText(JSON.parse(JSON.stringify(ident)) as Obj, readmeBody(name, String(cell.description ?? "")));
  const sym = views.symbol as { generator?: unknown } | undefined;
  out[f.symbol] = stable({ symbol: cell.symbol, ...(cell.styles !== undefined ? { styles: cell.styles } : {}), ...(sym?.generator !== undefined ? { generator: sym.generator } : {}) });
  if (views.footprint !== undefined) out[f.footprint] = stable(views.footprint);
  if (views.model3d !== undefined) out[f.model3d] = stable(views.model3d);
  // The model view (v7, Q0020): every entry in its folder; the cell's `model` (KiCad's Sim.* fields) is the `kicad` entry.
  const cellId = String(ident.id);
  // Only entries whose id and file are plain names: a cell's JSON (libraries.putCell) can't write outside its folder.
  const entries = (Array.isArray(cell.models) ? (cell.models as Obj[]) : []).filter((e) => e && isPlainName(e.entry) && (e.file === undefined || e.file === "" || isPlainName(e.file)));
  const prevKicad = entries.find((e) => e.entry === KICAD_MODEL_ENTRY);
  const write = entries.filter((e) => e.entry !== KICAD_MODEL_ENTRY);
  if (cell.model !== undefined && cell.model !== null) {
    const sourcing = (cell.sourcing ?? {}) as Obj;
    const k = kicadModelEntry({ cellId, name, ...(typeof sourcing.mpn === "string" ? { mpn: sourcing.mpn } : {}), ...(typeof cell.datasheet === "string" ? { datasheet: cell.datasheet } : {}), model: cell.model as Obj, ...(prevKicad ? { prev: (({ text: _t, ...rest }) => rest)(prevKicad) } : {}) });
    write.unshift({ ...k.doc, ...(k.text !== undefined ? { text: k.text } : {}) });
  }
  for (const e of write) {
    const { text, ...doc } = e;
    const eid = String(doc.entry);
    out[`${f.models}/${eid}/entry.json`] = stable(doc);
    if (typeof doc.file === "string" && doc.file && typeof text === "string") out[`${f.models}/${eid}/${doc.file}`] = text;
  }
  // A bought part's domain as datasheet records (Q0036): only when it has one (a single fixed part has none).
  const fam: FamilyJson = { parameters: (cell.parameters ?? {}) as Obj, constraints: (cell.constraints ?? []) as Obj[], ...(cell.mpn !== undefined ? { mpn: cell.mpn as Obj } : {}), ...(cell.data !== undefined ? { data: cell.data as FamilyJson["data"] } : {}), ...(cell.table !== undefined ? { table: cell.table as FamilyJson["table"] } : {}) };
  if (familyHasContent(fam)) {
    const sourcing = (cell.sourcing ?? {}) as Obj;
    const { records, files } = familyToRecords(fam, LIBRARY_FAMILY_BY);
    out[f.datasheet] = datasheetRecordsText(emptyHeader(typeof sourcing.mpn === "string" ? sourcing.mpn : name), records);
    for (const [rel, text] of Object.entries(files)) out[`${f.dir}/views/datasheet/${rel}`] = text;
  }
  return out;
}

/**
 * A library cell's views, as its windows list them (Qixi Q0598): the folders it has, `folders` as read from the disk, or
 * for a cell that isn't in a folder (built in, KiCad's) those its files would be written to. A mechanical part's symbol
 * file holds no drawing: as an empty folder, no view. Nor is there a Datasheet in a cell without a folder that names no
 * datasheet (a generic resistor): what would be written there is its inputs' rules.
 */
export function libraryCellViews(library: string, cell: Obj, folders?: readonly string[]): string[] {
  const at = `${libraryCellFiles(String(cell.name)).dir}/views/`;
  const have = folders ?? Object.keys(libraryCellToFiles(library, cell)).filter((f) => f.startsWith(at)).map((f) => f.slice(at.length).split("/")[0]!);
  const s = (cell.symbol ?? {}) as { pins?: unknown[]; graphics?: unknown[] }, drawn = !!s.pins?.length || !!s.graphics?.length;
  const sheet = !!folders || !!cell.datasheet || !!cell.datasheetFile;
  return listedViewFolders(have.filter((f) => (f !== "symbol" || drawn || !(cell.views as Obj | undefined)?.model3d) && (f !== "datasheet" || sheet)));
}

/** Who wrote a library cell's family records: the library format, from the cell (its revisions say who changed it). */
export const LIBRARY_FAMILY_BY = { kind: "extracted" as const, id: "zhinu library", how: "the library cell's domain, written by the library format (who changed it: the cell's revisions)" };

export class LibraryLayoutError extends Error {}

/** A cell folder's files → the cell's JSON (as v4 stored it); undefined when its README isn't a library cell's. */
export function libraryCellFromFiles(files: LibraryFileMap, dir: string): Obj | undefined {
  const get = (rel: string): unknown => {
    const t = files[`${dir}/${rel}`];
    if (t === undefined) return undefined;
    try {
      return JSON.parse(t);
    } catch (e) {
      throw new LibraryLayoutError(`${dir}/${rel}: invalid JSON (${(e as Error).message})`);
    }
  };
  const { fm, body } = parseFrontMatter(files[`${dir}/README.md`] ?? "");
  if (fm.kind !== "cell" || typeof fm.name !== "string" || fm.partKind === undefined) return undefined;
  const { kind: _k, schemaVersion: _s, title: _t, library: _l, partKind, name, ...ident } = fm;
  const sym = (get("views/symbol/symbol.json") ?? {}) as { symbol?: unknown; styles?: unknown; generator?: unknown };
  // The domain: datasheet records (Q0036, kbSchemaVersion 18), else the old knowledge/family.json + table.jsonl.
  const dsText = files[`${dir}/views/datasheet/datasheet.jsonl`];
  let ds: ReturnType<typeof parseDatasheetRecords> | undefined;
  try {
    ds = dsText !== undefined ? parseDatasheetRecords(dsText) : undefined;
  } catch (e) {
    throw new LibraryLayoutError(`${dir}/views/datasheet/datasheet.jsonl: ${(e as Error).message}`);
  }
  const fromRecords = ds ? familyFromRecords(ds.records, { [FAMILY_CSV]: files[`${dir}/views/datasheet/${FAMILY_CSV}`], [ORDERING_CSV]: files[`${dir}/views/datasheet/${ORDERING_CSV}`] }) : undefined;
  const { table: recTable, ...recFam } = fromRecords ?? {};
  const fam = (get("knowledge/family.json") ?? (fromRecords ? recFam : {})) as Obj;
  const views: Obj = {};
  const fp = get("views/layout/footprint.json");
  if (fp !== undefined) views.footprint = fp;
  if (sym.generator !== undefined) views.symbol = { generator: sym.generator };
  const m3 = get("views/3d/model3d.json");
  if (m3 !== undefined) views.model3d = m3;
  // What the header now holds comes back for the cell's readers (the kept copy, the variant names as keywords).
  const back = readmeFieldsFromHeader(ds?.header);
  if (ident.datasheet === undefined && back.datasheet) ident.datasheet = back.datasheet;
  if (ident.datasheetFile === undefined && back.datasheetFile) ident.datasheetFile = back.datasheetFile;
  const variants = familyVariantNames(fromRecords);
  if (variants.length) {
    const kw = Array.isArray(ident.keywords) ? (ident.keywords as unknown[]) : [];
    const add = variants.filter((v) => !kw.includes(v));
    if (add.length) ident.keywords = [...kw, ...add];
  }
  const json: Obj = { ...ident, name, kind: partKind, description: descriptionOf(body), symbol: sym.symbol, ...(sym.styles !== undefined ? { styles: sym.styles } : {}), ...fam, views };
  // The model view (v7, Q0020); a v5 / v6 cell's views/spice/model.json is read when it has no kicad entry (one version).
  const entries = modelEntriesOf(files, dir);
  if (entries.length) json.models = entries;
  const kicad = entries.find((e) => e.entry === KICAD_MODEL_ENTRY && e.form === "kicad");
  const model = kicad ? modelOfKicadEntry(kicad, typeof kicad.text === "string" ? kicad.text : undefined) : get("views/spice/model.json");
  if (model !== undefined) json.model = model;
  const tableText = files[`${dir}/table.jsonl`];
  if (tableText !== undefined) {
    const lines = tableText.split("\n").filter((l) => l.trim());
    const rows = lines.map((l, i) => {
      try {
        return JSON.parse(l) as Obj;
      } catch (e) {
        throw new LibraryLayoutError(`${dir}/table.jsonl line ${i + 1}: invalid JSON (${(e as Error).message})`);
      }
    });
    if (rows[0]?.kind !== "table") throw new LibraryLayoutError(`${dir}/table.jsonl: the first line is the header ({"kind":"table","columns":[…]})`);
    json.table = { columns: rows[0].columns, rows: rows.slice(1) };
  } else if (recTable) json.table = recTable;
  return json;
}

/** A library's README (v5). */
export function libraryReadmeText(meta: { name: string; title?: string; description?: string; id?: string; owner?: string; version?: string; pin?: unknown; tagFields?: unknown; schemaVersion?: number }): string {
  const fm: Obj = { format: "zhinu-library", schemaVersion: meta.schemaVersion ?? LIBRARY_V5, id: meta.id ?? `library-${meta.name}`.toLowerCase(), kind: "library", name: meta.name, title: meta.title ?? "", ...(meta.owner ? { owner: meta.owner } : {}), ...(meta.version ? { version: meta.version } : {}), ...(meta.pin ? { pin: meta.pin } : {}), ...(meta.tagFields ? { tagFields: meta.tagFields } : {}) };
  return frontMatterText(fm, readmeBody(meta.title || meta.name, meta.description ?? ""));
}

/** A library README's metadata (front matter + the description), or undefined when it isn't one. */
export function readLibraryReadmeMeta(text: string): Obj | undefined {
  const { fm, body } = parseFrontMatter(text);
  if (fm.format !== "zhinu-library" || fm.kind !== "library") return undefined;
  return { ...fm, description: descriptionOf(body) };
}

/** The cell folders of a v5 library's files: each `<dir>/README.md` one level down that isn't a reserved folder. */
export const libraryCellDirs = (files: LibraryFileMap) => [...new Set(Object.keys(files).map((p) => /^([^/]+)\/README\.md$/.exec(p)?.[1]).filter((d): d is string => !!d && !LIBRARY_RESERVED.has(d.toLowerCase())))].sort();

/**
 * A v4 library folder's files → v5 (`library.json` → README.md, each `cells/<name>.json` → its folder). The cells'
 * content is not checked or changed; files the format doesn't know (models/, functions/) are kept. `rename` gives the
 * library a new name (e12: `real-parts` → `parts`). Two cells that would share a folder are refused.
 */
export function libraryFilesV4toV5(files: LibraryFileMap, opts: { rename?: string; description?: string } = {}): LibraryFileMap {
  let meta: Obj;
  try {
    meta = JSON.parse(files["library.json"] ?? "") as Obj;
  } catch (e) {
    throw new LibraryLayoutError(`library.json: invalid JSON (${(e as Error).message})`);
  }
  const name = opts.rename ?? String(meta.name);
  const out: LibraryFileMap = {};
  const folders = new Map<string, string>();
  const cells: Obj[] = [];
  for (const [p, text] of Object.entries(files)) {
    if (p === "library.json") continue;
    if (!/^cells\/[^/]+\.json$/.test(p)) {
      out[p] = text;
      continue;
    }
    let c: Obj;
    try {
      c = JSON.parse(text) as Obj;
    } catch (e) {
      throw new LibraryLayoutError(`${p}: invalid JSON (${(e as Error).message})`);
    }
    if (typeof c.name !== "string") throw new LibraryLayoutError(`${p}: a cell has a name`);
    const d = libraryCellFolder(c.name).toLowerCase();
    if (folders.has(d)) throw new LibraryLayoutError(`cells ${folders.get(d)} and ${c.name} would share the folder ${libraryCellFolder(c.name)}`);
    folders.set(d, c.name);
    cells.push(c);
  }
  out["README.md"] = libraryReadmeText({ name, title: String(meta.title ?? ""), description: opts.description ?? String(meta.description ?? "") });
  for (const c of cells) Object.assign(out, libraryCellToFiles(name, c));
  return out;
}

/** This machine's paths for library cells (Q0005: never in a shared file), by cell id: a datasheet kept outside the knowledge base. */
export const KB_LOCAL_LIBRARIES = "_kb/local/libraries.json";
export interface LocalLibraryPaths {
  schemaVersion: 1;
  kind: "library-machine-paths";
  cells: Record<string, { datasheet?: string }>;
}
