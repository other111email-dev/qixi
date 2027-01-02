/**
 * The datasheet as records (Qixi Q0036, batch 37 X1) on top of the grammar in `@zhinu/kb` (datasheet-records.ts):
 *
 * - `readingFromView` / `viewFromReading`: the records are what is stored; the reading tools have always worked on
 *   (`DatasheetDoc`: pins, characteristics, figures, drawings, revisions, disputes, edits) is derived from them on read
 *   and written back into them on save, so its readers (symbol and footprint proposals, model checks, cross-checks)
 *   stay as they are. Records the reading has no place for (variants, ordering, claims with conditions or variants, a
 *   family's column claims, issues, second sources) are kept as they are when a reading is saved.
 * - `migrateReadingV3`: a `datasheet.json` (D0135, datasheetSchemaVersion 3) → records (kbSchemaVersion 18).
 * - The record tools: add / edit a claim, add a figure from traced points (CSV), raise an issue, add a source, list
 *   claims by quantity / variant / condition; `datasheetFindings` (unknown words, unreadable lines) and
 *   `pinFindings` (the symbol against the pin claims: a mismatch is a finding, never an overwrite; Ben, 2026-12-14:
 *   "Pins as claims. I've seen them be wrong before").
 *
 * Portable (D0019): files come in and go out as text.
 */
import {
  agentBy, csvColumn, csvHeader, csvText, datasheetRecordsText, DATASHEET_RECORDS_SCHEMA_VERSION, type DsHeader, type DsParsed, type DsProblem, type DsRecord, type DsRecordBy, type DsSource,
  isDataFile, ISSUE_TYPES, parseCsv, parseDatasheetRecords, recordProblem,
} from "@zhinu/kb";
import { type DatasheetDoc, DatasheetDoc as DatasheetDocSchema, DATASHEET_KIND, DATASHEET_SCHEMA_VERSION, datasheetSlug, type DsBy, type DsCharRow, type DsDispute, type DsDrawing, type DsEdit, type DsFigure, type DsPinRow, type DsRef, migrateDatasheet } from "./datasheet.ts";
import { knownQuantity, quantityFor } from "./quantities.ts";
import type { DatasheetViewResult } from "./datasheet-protocol.ts";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** A datasheet view in memory: the parsed datasheet.jsonl and its data files (view-relative paths → text). */
export interface DatasheetView extends DsParsed {
  header: DsHeader;
  files: Record<string, string>;
}

/** datasheet.jsonl's text and its data files → a view (a file with no header gets an empty one, said in problems). */
export function parseDatasheetView(text: string, files: Record<string, string> = {}, mpn = ""): DatasheetView {
  const p = parseDatasheetRecords(text);
  return { ...p, header: p.header ?? { kind: "datasheet", schemaVersion: DATASHEET_RECORDS_SCHEMA_VERSION, part: { mpn }, sources: [] }, files };
}
/** A view → datasheet.jsonl's text. */
export const datasheetViewText = (v: Pick<DatasheetView, "header" | "records" | "kept">) => datasheetRecordsText(v.header, v.records, v.kept);
/** The data files a view's records name (view-relative). */
export const viewDataFiles = (records: DsRecord[]) => [...new Set(records.flatMap((r) => [r.data, r.table, typeof r.column === "string" ? r.column.split("#")[0] : undefined]).filter(isDataFile))];

// ---------------------------------------------------------------------------------------------------------------------
// Provenance and places

const byToRecord = (b: DsBy, prev?: DsRecordBy): DsRecordBy => {
  const same = prev && prev.kind === b.kind && prev.id === b.id;
  return { ...(same ? prev : {}), kind: b.kind, id: b.id, ...(b.at ? { at: b.at } : {}), ...(b.kind === "agent" && !(same && prev?.model) ? { model: b.id || "model not reported" } : {}) };
};
const byFromRecord = (b: DsRecordBy | undefined): DsBy => (b ? { kind: b.kind, id: b.id, ...(b.at ? { at: b.at } : {}) } : { kind: "extracted", id: "unknown" });
const refToFrom = (ref: DsRef | undefined, source: string | undefined, prev?: Obj): Obj | undefined => {
  if (!ref) return isObj(prev) ? prev : source ? { source } : undefined;
  return { ...(isObj(prev) ? prev : {}), ...(source ? { source } : {}), page: ref.page, box: { x: ref.x, y: ref.y, w: ref.w, h: ref.h } };
};
const fromToRef = (from: unknown): DsRef | undefined => {
  if (!isObj(from) || typeof from.page !== "number" || !isObj(from.box)) return undefined;
  const b = from.box as { x: number; y: number; w: number; h: number };
  return { page: from.page, x: b.x, y: b.y, w: b.w, h: b.h };
};
/** Conditions as text, from `at` ({ illuminance: "10 lx" } → "illuminance = 10 lx"). */
export const conditionsText = (at: unknown) => (isObj(at) ? Object.entries(at).map(([k, v]) => `${k} = ${String(v)}`).join(", ") : "");

// ---------------------------------------------------------------------------------------------------------------------
// Records → the reading

/** The current source (the first not replaced). */
export const currentSource = (h: DsHeader): DsSource | undefined => h.sources.find((s) => !s.replaced);

/** The reading (D0135's shape) the tools work on, from a view. `viewDir`: the view's folder, knowledge-base-relative. */
export function readingFromView(v: DatasheetView, viewDir: string): DatasheetDoc {
  const h = v.header;
  const cur = currentSource(h);
  const { kind: _k, schemaVersion: _s, sources: _so, part, id, title, partClass, packages, extraction, provenance, ...rest } = h as DsHeader & Obj;
  const claims = v.records.filter((r) => r.kind === "claim" && typeof r.column !== "string");
  const pins: DsPinRow[] = claims.filter((r) => r.quantity === "pin" && isObj(r.pin)).map((r) => {
    const p = r.pin as Obj;
    const ref = fromToRef(r.from);
    return { id: r.id, name: String(p.name ?? ""), numbers: (isObj(p.numbers) ? p.numbers : {}) as Record<string, string>, type: String(p.type ?? ""), description: String(p.description ?? ""), ...(ref ? { ref } : {}), by: byFromRecord(r.by), ...(isObj(r.checked) ? { checked: r.checked as { by: string; at: string } } : {}) };
  });
  const characteristics: DsCharRow[] = claims.filter((r) => r.quantity !== "pin").map((r) => {
    const ref = fromToRef(r.from);
    const cond = typeof r.conditions === "string" ? r.conditions : conditionsText(r.at);
    return {
      id: r.id, parameter: String(r.parameter ?? r.label ?? r.quantity ?? ""), symbol: String(r.symbol ?? ""), conditions: cond,
      min: String(r.min ?? ""), typ: String(r.typ ?? r.value ?? ""), max: String(r.max ?? ""), unit: String(r.unit ?? ""),
      ...(ref ? { ref } : {}), by: byFromRecord(r.by), ...(isObj(r.checked) ? { checked: r.checked as { by: string; at: string } } : {}),
    };
  });
  const figures: DsFigure[] = v.records.filter((r) => r.kind === "figure").map((r) => {
    const x = r.x as Obj, y = r.y as Obj;
    let points: DsFigure["points"] = [];
    if (isDataFile(r.data) && v.files[r.data] !== undefined) {
      const t = parseCsv(v.files[r.data]!);
      const refs = Array.isArray(r.refs) ? (r.refs as (DsRef | null)[]) : [];
      points = t.rows.map((row, i) => ({ x: Number(row[0]), y: Number(row[1]), ...(refs[i] ? { ref: refs[i]! } : {}) })).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
    } else if (Array.isArray(r.points)) points = r.points as DsFigure["points"];
    const from = isObj(r.from) ? r.from : {};
    return {
      id: r.id, title: String(r.title ?? r.id), ...(typeof r.curve === "string" ? { quantity: r.curve } : {}), page: typeof from.page === "number" ? from.page : 1,
      x: { name: String(x.name ?? x.quantity ?? "x"), unit: String(x.unit ?? ""), log: !!x.log }, y: { name: String(y.name ?? y.quantity ?? "y"), unit: String(y.unit ?? ""), log: !!y.log },
      ...(isObj(r.calibration) ? { calibration: r.calibration as DsFigure["calibration"] } : {}), conditions: typeof r.conditions === "string" ? r.conditions : conditionsText(r.at), points, by: byFromRecord(r.by),
      ...(isObj(r.checked) ? { checked: r.checked as { by: string; at: string } } : {}),
    } as DsFigure;
  });
  const drawings = v.records.filter((r) => r.kind === "drawing").map((r) => {
    const { kind: _x, by, family: _f, from: _fr, ...d } = r;
    return { ...d, by: byFromRecord(by as DsRecordBy) } as unknown as DsDrawing;
  });
  const disputes = v.records.filter((r) => r.kind === "issue" && r.type === "disputes").map((r) => {
    const { kind: _x, type: _t, by, about: _a, family: _f, text: _tx, ...d } = r;
    return { ...d, by: byFromRecord(by as DsRecordBy) } as unknown as DsDispute;
  });
  const edits = v.records.filter((r) => r.kind === "edit").map((r) => {
    const { kind: _x, id: _i, by, family: _f, ...e } = r;
    return { ...e, by: by?.id ?? "unknown" } as unknown as DsEdit;
  });
  const revisions = h.sources.filter((s) => s.replaced).map((s) => ({
    ...(s.rev ? { revision: s.rev } : {}), ...(s.date ? { date: s.date } : {}), name: s.name, ...(typeof s.origin === "string" ? { file: s.origin } : {}), ...(s.url ? { url: s.url } : {}),
    hash: s.hash ?? "", pages: s.pages ?? 0, replacedAt: s.replaced!.at, replacedBy: s.replaced!.by, changed: s.replaced!.changed,
  }));
  const kept = cur?.kept ?? (cur?.file ? `${viewDir}/${cur.file}` : undefined);
  const doc = {
    ...rest,
    id: typeof id === "string" ? id : `datasheet:${datasheetSlug(part.mpn || "part")}`,
    kind: DATASHEET_KIND,
    title: typeof title === "string" ? title : `Datasheet reading: ${part.mpn}`,
    datasheetSchemaVersion: DATASHEET_SCHEMA_VERSION,
    part,
    source: {
      name: cur?.name ?? "", ...(typeof cur?.origin === "string" ? { file: cur.origin } : {}), ...(cur?.url ? { url: cur.url } : {}), pages: cur?.pages ?? 0, hash: cur?.hash ?? "",
      ...(cur?.rev ? { revision: cur.rev } : {}), ...(cur?.date ? { date: cur.date } : {}), ...(cur?.literature ? { literature: cur.literature } : {}),
      ...(kept ? { kept } : {}), ...(cur?.sha256 ? { sha256: cur.sha256 } : {}),
    },
    partClass: typeof partClass === "string" ? partClass : "other",
    packages: Array.isArray(packages) ? packages : [],
    pins, characteristics, figures, drawings, revisions, disputes,
    extraction: isObj(extraction) ? extraction : { method: "", at: "", tables: [], notes: [] },
    edits,
    ...(isObj(provenance) ? { provenance } : {}),
  };
  return DatasheetDocSchema.parse(doc);
}

// ---------------------------------------------------------------------------------------------------------------------
// The reading → records (a save)

/** A figure's CSV: x then y, header `name [unit]` (two columns of the same name get " (y)"). */
function figureCsv(f: DsFigure): string {
  const xh = csvHeader(f.x.name || "x", f.x.unit), yh0 = csvHeader(f.y.name || "y", f.y.unit);
  const yh = yh0 === xh ? csvHeader(`${f.y.name || "y"} (y)`, f.y.unit) : yh0;
  return csvText({ columns: [xh, yh], rows: f.points.map((p) => [String(p.x), String(p.y)]) });
}

/**
 * A reading → the view to store (records + the data files it writes). `prev`: the view as stored, whose records the
 * reading has no place for are kept, and whose records' extra fields (quantity, conditions, variants, page-only places,
 * how / model) carry over to the same records. `viewDir`: the view's folder, knowledge-base-relative.
 */
export function viewFromReading(doc: DatasheetDoc, prev: DatasheetView | undefined, viewDir: string): DatasheetView {
  const old = new Map((prev?.records ?? []).map((r) => [`${r.kind}:${r.id}`, r]));
  const p = (kind: string, id: string) => old.get(`${kind}:${id}`);
  // Sources: the reading's current one and its revisions, by their hash; the view's other sources kept.
  const prevSources = prev?.header.sources ?? [];
  const used = new Set<string>();
  const idFor = (hash: string | undefined, sha: string | undefined) => {
    const hit = prevSources.find((s) => !used.has(s.id) && ((hash && s.hash === hash) || (sha && s.sha256 === sha)));
    if (hit) return hit;
    return undefined;
  };
  const sources: DsSource[] = [];
  const newId = () => {
    let n = 1;
    while ([...prevSources, ...sources].some((s) => s.id === `s${n}`)) n++;
    return `s${n}`;
  };
  const s = doc.source;
  const curPrev = idFor(s.hash, s.sha256);
  const curId = curPrev?.id ?? newId();
  used.add(curId);
  const file = s.kept?.startsWith(`${viewDir}/`) ? s.kept.slice(viewDir.length + 1) : undefined;
  sources.push({
    ...(curPrev ?? {}), id: curId, name: s.name, ...(file ? { file } : {}), ...(s.kept ? { kept: s.kept } : {}), ...(s.file ? { origin: s.file } : {}), ...(s.url ? { url: s.url } : {}),
    ...(s.revision ? { rev: s.revision } : {}), ...(s.date ? { date: s.date } : {}), ...(s.literature ? { literature: s.literature } : {}), ...(s.sha256 ? { sha256: s.sha256 } : {}), hash: s.hash, pages: s.pages,
  });
  if (curPrev?.replaced) delete sources[0]!.replaced;
  for (const r of doc.revisions) {
    const hit = idFor(r.hash, undefined);
    const id = hit?.id ?? newId();
    used.add(id);
    sources.push({ ...(hit ?? {}), id, name: r.name, ...(r.file ? { origin: r.file } : {}), ...(r.url ? { url: r.url } : {}), ...(r.revision ? { rev: r.revision } : {}), ...(r.date ? { date: r.date } : {}), hash: r.hash, pages: r.pages, replaced: { at: r.replacedAt, by: r.replacedBy, changed: r.changed } });
  }
  for (const o of prevSources) if (!used.has(o.id)) sources.push(o);

  const { id, title, part, partClass, packages, extraction, provenance, kind: _k, datasheetSchemaVersion: _v, source: _s, pins, characteristics, figures, drawings, revisions: _r, disputes, edits, ...rest } = doc as DatasheetDoc & Obj;
  const header: DsHeader = { ...(prev?.header ?? {}), ...rest, kind: "datasheet", schemaVersion: DATASHEET_RECORDS_SCHEMA_VERSION, id, title, part, partClass, packages, extraction, ...(provenance ? { provenance } : {}), sources } as DsHeader;

  const records: DsRecord[] = [];
  const files: Record<string, string> = { ...(prev?.files ?? {}) };
  const merge = (n: DsRecord): DsRecord => {
    const o = p(n.kind, n.id);
    return o ? ({ ...o, ...n } as DsRecord) : n;
  };
  for (const r of pins) {
    const o = p("claim", r.id);
    const pinObj = { ...(isObj(o?.pin) ? o.pin : {}), name: r.name, numbers: r.numbers, type: r.type, description: r.description };
    records.push(merge({ kind: "claim", id: r.id, quantity: "pin", pin: pinObj, ...(refToFrom(r.ref, curId, o?.from as Obj) ? { from: refToFrom(r.ref, curId, o?.from as Obj) } : {}), by: byToRecord(r.by, o?.by), ...(r.checked ? { checked: r.checked } : {}) }));
    if (!r.checked) delete records[records.length - 1]!.checked;
  }
  for (const r of characteristics) {
    const o = p("claim", r.id);
    const n: DsRecord = {
      kind: "claim", id: r.id, parameter: r.parameter, by: byToRecord(r.by, o?.by),
      ...(o?.quantity ? {} : quantityFor(r.parameter) ?? quantityFor(r.symbol) ? { quantity: quantityFor(r.parameter) ?? quantityFor(r.symbol) } : {}),
    };
    for (const k of ["symbol", "min", "typ", "max", "unit"] as const) if (r[k]) n[k] = r[k];
    // Conditions as printed, unless they are the text of the record's structured `at` (then `at` is kept alone).
    if (r.conditions && r.conditions !== conditionsText(o?.at)) n.conditions = r.conditions;
    const from = refToFrom(r.ref, curId, o?.from as Obj);
    if (from) n.from = from;
    if (r.checked) n.checked = r.checked;
    const m = merge(n);
    for (const k of ["symbol", "min", "typ", "max", "unit", "conditions", "checked"]) if (!(k in n) && k in m && (k !== "conditions" || r.conditions !== conditionsText(o?.at))) delete m[k];
    if (o?.value !== undefined && !r.typ) delete m.value;
    records.push(m);
  }
  for (const f of figures) {
    const o = p("figure", f.id);
    const data = isDataFile(o?.data) ? o.data : `data/${datasheetSlug(f.id)}.csv`;
    if (f.points.length) files[data] = figureCsv(f);
    const refs = f.points.some((x) => x.ref) ? f.points.map((x) => x.ref ?? null) : undefined;
    const n: DsRecord = {
      kind: "figure", id: f.id, title: f.title, ...(f.quantity ? { curve: f.quantity } : {}),
      x: { ...(isObj(o?.x) ? o.x : {}), name: f.x.name, unit: f.x.unit, log: f.x.log }, y: { ...(isObj(o?.y) ? o.y : {}), name: f.y.name, unit: f.y.unit, log: f.y.log },
      ...(f.calibration ? { calibration: f.calibration } : {}), ...(f.conditions && f.conditions !== conditionsText(o?.at) ? { conditions: f.conditions } : {}),
      ...(f.points.length ? { data } : {}), from: { ...(isObj(o?.from) ? o.from : {}), source: curId, page: f.page }, by: byToRecord(f.by, o?.by), ...(f.checked ? { checked: f.checked } : {}),
    };
    const m = merge(n);
    if (refs) m.refs = refs;
    else delete m.refs;
    if (!f.points.length) delete m.data;
    delete m.points;
    records.push(m);
  }
  for (const d of drawings) {
    const o = p("drawing", d.id);
    const { by, ...rest2 } = d;
    records.push({ ...(o ?? {}), kind: "drawing", ...rest2, id: d.id, by: byToRecord(by, o?.by) } as DsRecord);
  }
  for (const x of disputes) {
    const o = p("issue", x.id);
    const { by, ...rest2 } = x;
    records.push({ ...(o ?? {}), kind: "issue", type: "disputes", about: [x.target], text: x.claim, ...rest2, id: x.id, by: byToRecord(by, o?.by) } as DsRecord);
  }
  // An edit's `by` is who made it (a name); as a record, `by` is its provenance ({ kind, id }).
  edits.forEach((e, i) => {
    const { by: who, ...rest3 } = clone(e);
    records.push({ kind: "edit", id: `e${i + 1}`, ...rest3, by: { kind: e.origin === "human" ? "human" : "agent", id: who } } as unknown as DsRecord);
  });
  // What the reading has no place for, kept: variants, ordering, family column claims, other issues.
  const doneKeys = new Set(records.map((r) => `${r.kind}:${r.id}`));
  const keep = (prev?.records ?? []).filter((r) => {
    if (doneKeys.has(`${r.kind}:${r.id}`)) return false;
    if (r.kind === "variants" || r.kind === "ordering") return true;
    if (r.kind === "claim") return typeof r.column === "string";
    if (r.kind === "issue") return r.type !== "disputes";
    return false; // pins, characteristics, figures, drawings, disputes and edits the reading dropped are gone
  });
  // A figure the reading dropped takes its data file with it (only one no other record names).
  const all = [...keep, ...records];
  for (const f of Object.keys(files)) if (!viewDataFiles(all).includes(f) && (prev?.records ?? []).some((r) => r.kind === "figure" && r.data === f)) delete files[f];
  return { header, records: [...keep, ...records], kept: prev?.kept ?? [], problems: [], files };
}

/** A stored reading at datasheetSchemaVersion 1–3 (`datasheet.json`) → a view (kbSchemaVersion 18, Q0036). */
export function migrateReadingV3(raw: unknown, viewDir: string): DatasheetView {
  const doc = migrateDatasheet(raw);
  // The reading's `extraction` becomes each plain-code record's `how` (its method), so the claims say how they were read.
  const v = viewFromReading(doc, undefined, viewDir);
  const how = doc.extraction.method;
  if (how) for (const r of v.records) if (r.by?.kind === "extracted" && !r.by.how) r.by = { ...r.by, how };
  return v;
}

// ---------------------------------------------------------------------------------------------------------------------
// The record tools (people and agents; Q0036)

export interface RecordActor {
  kind: "human" | "agent";
  /** A person's handle; an agent's model id (empty: "model not reported", accepted). */
  id: string;
}
const recordBy = (a: RecordActor, at: string, how?: string): DsRecordBy => (a.kind === "agent" ? agentBy(a.id, at, how) : { kind: "human", id: a.id, at, ...(how ? { how } : {}) });
const nextId = (records: DsRecord[], kind: string, prefix: string) => {
  let n = 1;
  while (records.some((r) => r.kind === kind && r.id === `${prefix}${n}`)) n++;
  return `${prefix}${n}`;
};

export interface ClaimInput {
  id?: string;
  quantity: string;
  /** As printed, when it differs from the quantity's name. */
  parameter?: string;
  symbol?: string;
  value?: string;
  min?: string;
  typ?: string;
  max?: string;
  unit?: string;
  /** A family table's column instead of a value: "data/family.csv#r10". */
  column?: string;
  /** Conditions: { illuminance: "10 lx", temperature: "25 Cel" }. */
  at?: Record<string, string>;
  /** For which variants (their names, or a group's id). */
  variants?: string[];
  from?: { source?: string; page?: number; box?: { x: number; y: number; w: number; h: number }; table?: string; figure?: string };
  /** A person's own estimate (never an agent's: an agent leaves a value blank where nothing firm exists). */
  estimated?: boolean;
  /** For your own part: a requirement (target), a simulation run (expected), bench readings (measured, with spread). */
  evidence?: { kind: "requirement" | "simulation" | "measured"; ref?: string; note?: string; units?: number; spread?: string }[];
  pin?: { name: string; numbers?: Record<string, string>; type?: string; description?: string };
  note?: string;
}

const STR_FIELDS = ["parameter", "symbol", "value", "min", "typ", "max", "unit", "column", "note"] as const;
/** The fields a claim edit may change (ClaimInput's, not its id): never `by`, `checked`, `kind`, `id` or `family` (D0016, Q0040). */
const EDITABLE_CLAIM_FIELDS = new Set<string>([...STR_FIELDS, "quantity", "at", "variants", "from", "estimated", "evidence", "pin"]);

/** An add with an existing id replaces that record; an agent never replaces a person's record or a checked one (edit it). */
function refuseReplace(v: DatasheetView, kind: string, id: string, who: RecordActor) {
  const o = v.records.find((r) => r.kind === kind && r.id === id);
  if (o && who.kind !== "human" && (o.by?.kind === "human" || o.checked)) throw new Error(`${kind} ${id} is ${o.checked ? "checked" : "a person's"}: an agent doesn't replace it (edit it, or use a new id)`);
}

/** Add a claim (or replace one with the same id). Returns the view and the claim. */
export function addClaim(v: DatasheetView, c: ClaimInput, who: RecordActor, at = new Date().toISOString(), how?: string): { view: DatasheetView; claim: DsRecord } {
  if (c.estimated && who.kind !== "human") throw new Error("Only a person may enter an estimate (Ben, 2026-12-14: no invented numbers); an agent leaves the value blank and raises a missing issue");
  if (c.column) {
    const [file, col] = c.column.split("#");
    if (!isDataFile(file) || !col) throw new Error(`column is "data/<file>.csv#<column>", not ${c.column}`);
    const t = v.files[file!];
    if (t === undefined) throw new Error(`${file} isn't in this datasheet view`);
    if (!parseCsv(t).columns.some((x) => x.name === col)) throw new Error(`${file} has no column ${col} (it has ${parseCsv(t).columns.map((x) => x.name).join(", ")})`);
  }
  const source = c.from?.source ?? currentSource(v.header)?.id;
  if (c.from?.source && !v.header.sources.some((s) => s.id === c.from!.source)) throw new Error(`No source ${c.from.source} (sources: ${v.header.sources.map((s) => s.id).join(", ") || "none"})`);
  const id = c.id ?? (c.quantity === "pin" ? nextId(v.records, "claim", "p") : nextId(v.records, "claim", "q"));
  refuseReplace(v, "claim", id, who);
  const r: DsRecord = { kind: "claim", id, quantity: c.quantity, by: recordBy(who, at, how) };
  for (const k of STR_FIELDS) if (c[k] !== undefined && c[k] !== "") r[k] = c[k];
  if (c.at && Object.keys(c.at).length) r.at = c.at;
  if (c.variants?.length) r.variants = c.variants;
  if (c.from || source) r.from = { ...(source ? { source } : {}), ...(c.from ?? {}) };
  if (c.estimated) r.estimated = true;
  if (c.evidence?.length) r.evidence = c.evidence;
  if (c.pin) r.pin = { numbers: {}, type: "", description: "", ...c.pin };
  const bad = recordProblem(r);
  if (bad) throw new Error(bad);
  return { view: { ...v, records: [...v.records.filter((x) => !(x.kind === "claim" && x.id === id)), r] }, claim: r };
}

/** Edit a claim's fields (an empty string clears one). Who edits becomes its `by`; a person's check is dropped. */
export function editClaim(v: DatasheetView, id: string, set: Partial<ClaimInput>, who: RecordActor, at = new Date().toISOString()): { view: DatasheetView; claim: DsRecord } {
  const o = v.records.find((r) => r.kind === "claim" && r.id === id);
  if (!o) throw new Error(`No claim ${id}`);
  if (set.estimated && who.kind !== "human") throw new Error("Only a person may enter an estimate (no invented numbers)");
  const bad0 = Object.keys(set).filter((k) => !EDITABLE_CLAIM_FIELDS.has(k));
  if (bad0.length) throw new Error(`A claim edit can't set ${bad0.join(", ")} (who made it and who checked it are recorded, not given)`);
  const r: DsRecord = { ...clone(o), by: recordBy(who, at) };
  delete r.checked;
  for (const [k, val] of Object.entries(set)) {
    if (val === "" || val === null) delete r[k];
    else r[k] = val as unknown;
  }
  const bad = recordProblem(r);
  if (bad) throw new Error(bad);
  return { view: { ...v, records: v.records.map((x) => (x === o ? r : x)) }, claim: r };
}

export interface FigureInput {
  id?: string;
  title: string;
  x: { quantity: string; unit?: string; log?: boolean };
  y: { quantity: string; unit?: string; log?: boolean };
  /** The traced points, as CSV text (header `x [unit],y [unit]`) or as pairs. */
  csv?: string;
  points?: [number, number][];
  at?: Record<string, string>;
  variants?: string[];
  from?: { source?: string; page?: number; figure?: string };
  /** A reading error per axis, only when code computed it (from the axis calibration and the traced image's pixel size); `method` says how. */
  error?: { x?: number; y?: number; method: string };
  /** How it was read: "traced by eye off page 5" (no error), "traced in the PDF tab, code-calibrated". */
  how?: string;
}

/** Add a figure (a curve) with its traced points in data/<id>.csv. Traced points are sources, not derived. */
export function addFigure(v: DatasheetView, f: FigureInput, who: RecordActor, at = new Date().toISOString()): { view: DatasheetView; figure: DsRecord; file: string } {
  if (f.error && (!f.error.method?.trim() || (f.error.x === undefined && f.error.y === undefined))) throw new Error("A reading error is only kept with the method code used to compute it (error.method); leave it out when reading by eye");
  const id = f.id ?? nextId(v.records, "figure", "fig");
  refuseReplace(v, "figure", id, who);
  const file = `data/${datasheetSlug(id)}.csv`;
  // Two ids with one file name ("fig 4", "fig_4") would share data/: the second never overwrites the first's points (fixA).
  const other = v.records.find((r) => r.id !== id && (r.data === file || r.table === file || (typeof r.column === "string" && r.column.startsWith(`${file}#`))));
  if (other) throw new Error(`${file} is ${other.kind} ${other.id}'s data: give the figure another id`);
  let rows: string[][];
  if (f.csv !== undefined) {
    const t = parseCsv(f.csv);
    if (t.columns.length < 2) throw new Error("The CSV needs two columns: x, then y");
    rows = t.rows.map((r) => [r[0] ?? "", r[1] ?? ""]);
  } else rows = (f.points ?? []).map(([x, y]) => [String(x), String(y)]);
  for (const [i, r] of rows.entries()) if (!r.every((x) => Number.isFinite(Number(x)) && x.trim() !== "")) throw new Error(`Point ${i + 1} isn't two numbers: ${r.join(", ")}`);
  if (!rows.length) throw new Error("A figure needs its traced points (csv or points)");
  const xh = csvHeader(f.x.quantity, f.x.unit), yh0 = csvHeader(f.y.quantity, f.y.unit);
  const text = csvText({ columns: [xh, yh0 === xh ? csvHeader(`${f.y.quantity} (y)`, f.y.unit) : yh0], rows });
  const source = f.from?.source ?? currentSource(v.header)?.id;
  const r: DsRecord = {
    kind: "figure", id, title: f.title, x: { quantity: f.x.quantity, name: f.x.quantity, unit: f.x.unit ?? "", log: !!f.x.log }, y: { quantity: f.y.quantity, name: f.y.quantity, unit: f.y.unit ?? "", log: !!f.y.log },
    data: file, ...(f.at && Object.keys(f.at).length ? { at: f.at } : {}), ...(f.variants?.length ? { variants: f.variants } : {}), ...(f.error ? { error: f.error } : {}),
    from: { ...(source ? { source } : {}), ...(f.from ?? {}) }, by: recordBy(who, at, f.how),
  };
  const bad = recordProblem(r);
  if (bad) throw new Error(bad);
  return { view: { ...v, records: [...v.records.filter((x) => !(x.kind === "figure" && x.id === id)), r], files: { ...v.files, [file]: text } }, figure: r, file };
}

export interface IssueInput {
  id?: string;
  type: (typeof ISSUE_TYPES)[number];
  /** The records it is about (claim, figure, variants ids). */
  about: string[];
  text: string;
  variants?: string[];
  /** Which side a model follows ("q3", "the table row", a figure id). */
  follows?: string;
  /** For `contradicts`: how far apart, when code computed it ("32–49 %"); never estimated. */
  by_how_much?: string;
}

/** Raise an issue: contradicts, unreadable, missing, conflicting-sources (disputes come from the reading's dispute tool). */
export function raiseIssue(v: DatasheetView, i: IssueInput, who: RecordActor, at = new Date().toISOString()): { view: DatasheetView; issue: DsRecord } {
  if (!(ISSUE_TYPES as readonly string[]).includes(i.type)) throw new Error(`An issue's type is one of ${ISSUE_TYPES.join(", ")}`);
  const ids = new Set(v.records.map((r) => r.id));
  const unknown = i.about.filter((a) => !ids.has(a));
  if (unknown.length) throw new Error(`No record ${unknown.join(", ")} in this datasheet view`);
  if (!i.text.trim()) throw new Error("Say what the issue is (text)");
  const id = i.id ?? nextId(v.records, "issue", "i");
  refuseReplace(v, "issue", id, who);
  const r: DsRecord = { kind: "issue", id, type: i.type, about: i.about, text: i.text.trim(), status: "open", at, by: recordBy(who, at), ...(i.variants?.length ? { variants: i.variants } : {}), ...(i.follows ? { follows: i.follows } : {}), ...(i.by_how_much ? { by_how_much: i.by_how_much } : {}) };
  return { view: { ...v, records: [...v.records.filter((x) => !(x.kind === "issue" && x.id === id)), r] }, issue: r };
}

/** Group a variants record's rows (by name lists): groups: [{ id, name, variants }]. */
export function setGroups(v: DatasheetView, variantsId: string, groups: { id: string; name?: string; variants: string[] }[], who: RecordActor, at = new Date().toISOString()): DatasheetView {
  const o = v.records.find((r) => r.kind === "variants" && r.id === variantsId);
  if (!o) throw new Error(`No variants ${variantsId}`);
  const names = new Set(variantNames(v, o));
  const bad = groups.flatMap((g) => g.variants.filter((n) => !names.has(n)));
  if (bad.length) throw new Error(`Not variants of ${variantsId}: ${bad.join(", ")}`);
  return { ...v, records: v.records.map((r) => (r === o ? { ...r, groups, by: recordBy(who, at) } : r)) };
}

/** The variant names of a variants record (its table's key column values). */
export function variantNames(v: DatasheetView, rec: DsRecord): string[] {
  if (!isDataFile(rec.table) || v.files[rec.table] === undefined) return [];
  const t = parseCsv(v.files[rec.table]!);
  const keys = Array.isArray(rec.keys) ? (rec.keys as string[]) : [];
  const i = t.columns.findIndex((c) => keys.includes(c.name) || keys.includes(c.name.replace(/^when\./, "")));
  return i < 0 ? [] : t.rows.flatMap((r) => (r[i] ?? "").split("|")).filter(Boolean);
}

/**
 * Groups from a family column whose values split the variants (e.g. the spectral peak: 540 nm and 560 nm), computed
 * from the table (plain code, a firm basis): one group per distinct value.
 */
export function groupsByColumn(v: DatasheetView, variantsId: string, column: string): { id: string; name: string; variants: string[] }[] {
  const rec = v.records.find((r) => r.kind === "variants" && r.id === variantsId);
  if (!rec || !isDataFile(rec.table) || v.files[rec.table] === undefined) throw new Error(`No variants table ${variantsId}`);
  const t = parseCsv(v.files[rec.table]!);
  const ci = t.columns.findIndex((c) => c.name === column);
  if (ci < 0) throw new Error(`${rec.table} has no column ${column}`);
  const names = variantNames(v, rec);
  const unit = t.columns[ci]!.unit;
  const by = new Map<string, string[]>();
  t.rows.forEach((r, i) => {
    const val = r[ci] ?? "";
    by.set(val, [...(by.get(val) ?? []), names[i] ?? ""]);
  });
  return [...by].map(([val, vs]) => ({ id: `${column}-${datasheetSlug(val)}`, name: `${column} ${val}${unit ? ` ${unit}` : ""}`, variants: vs.filter(Boolean) }));
}

/** Add a source (a maker's revision, a second source, a distributor page) to the header. */
export function addSource(v: DatasheetView, s: Omit<DsSource, "id"> & { id?: string }): { view: DatasheetView; source: DsSource } {
  let n = 1;
  while (v.header.sources.some((x) => x.id === `s${n}`)) n++;
  const src = { ...s, id: s.id ?? `s${n}` } as DsSource;
  if (v.header.sources.some((x) => x.id === src.id)) throw new Error(`A source ${src.id} is there already`);
  return { view: { ...v, header: { ...v.header, sources: [...v.header.sources, src] } }, source: src };
}

/** Claims for a quantity / variant / condition (each optional). A claim with no variants holds for all. */
export function listClaims(v: DatasheetView, f: { quantity?: string; variant?: string; condition?: string } = {}): DsRecord[] {
  const groupsOf = (name: string) => v.records.filter((r) => r.kind === "variants").flatMap((r) => (Array.isArray(r.groups) ? (r.groups as { id: string; variants: string[] }[]) : [])).filter((g) => g.variants.includes(name)).map((g) => g.id);
  return v.records.filter((r) => r.kind === "claim").filter((r) => {
    if (f.quantity && r.quantity !== f.quantity && r.parameter !== f.quantity) return false;
    if (f.variant && Array.isArray(r.variants) && r.variants.length && !(r.variants as string[]).some((x) => x === f.variant || groupsOf(f.variant!).includes(x))) return false;
    if (f.condition && !(isObj(r.at) && f.condition in r.at)) return false;
    return true;
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Findings

export interface DatasheetFinding {
  level: "info" | "warning" | "error";
  record?: string;
  message: string;
}

/** What `zhinu kb check` and the datasheet tools say about a view: unreadable lines, unknown words (allowed, flagged), missing data files. */
export function datasheetFindings(v: Pick<DatasheetView, "records" | "problems" | "files"> & { header?: DsHeader }, ownWords: readonly string[] = []): DatasheetFinding[] {
  const out: DatasheetFinding[] = [];
  for (const p of v.problems as DsProblem[]) out.push({ level: "error", message: `line ${p.line}: ${p.message} (kept as it is)` });
  for (const r of v.records) {
    if (r.kind === "claim" && typeof r.quantity === "string" && !knownQuantity(r.quantity, ownWords)) out.push({ level: "info", record: r.id, message: `quantity "${r.quantity}" isn't in the shared list (allowed; add it to the knowledge base's words if it is meant)` });
    for (const k of isObj(r.at) ? Object.keys(r.at) : []) if (!knownQuantity(k, ownWords)) out.push({ level: "info", record: r.id, message: `condition "${k}" isn't in the shared list (allowed, flagged)` });
    for (const ax of ["x", "y"] as const) if (r.kind === "figure" && isObj(r[ax]) && typeof (r[ax] as Obj).quantity === "string" && !knownQuantity(String((r[ax] as Obj).quantity), ownWords)) out.push({ level: "info", record: r.id, message: `${ax} quantity "${String((r[ax] as Obj).quantity)}" isn't in the shared list (allowed, flagged)` });
    for (const f of viewDataFiles([r])) if (v.files[f] === undefined) out.push({ level: "warning", record: r.id, message: `${f} is named but isn't in the view` });
    if (r.by?.kind === "agent" && (r.by.model === "model not reported" || r.by.id === "model not reported")) out.push({ level: "info", record: r.id, message: "made by an agent that gave no model id (accepted; its provenance is weaker)" });
  }
  return out;
}

/**
 * The symbol's pins against the pin claims of one package (Ben: "Pins as claims. I've seen them be wrong before"): a
 * mismatch is a finding, never an overwrite of either side.
 */
export function pinFindings(v: Pick<DatasheetView, "records">, symbolPins: { number: string; name: string }[], pkg?: string): DatasheetFinding[] {
  const claims = v.records.filter((r) => r.kind === "claim" && r.quantity === "pin" && isObj(r.pin));
  if (!claims.length) return [];
  const byNumber = new Map<string, { id: string; name: string }>();
  for (const c of claims) {
    const p = c.pin as { name?: string; numbers?: Record<string, string> };
    const nums = isObj(p.numbers) ? p.numbers : {};
    const keys = pkg ? [pkg] : Object.keys(nums);
    for (const k of keys) for (const n of String(nums[k] ?? "").split(/[,\s]+/).filter((x) => x && x !== "—" && x !== "-")) byNumber.set(n, { id: c.id, name: String(p.name ?? "") });
  }
  const norm = (s: string) => s.toUpperCase().replace(/[\s_~/{}]+/g, "");
  const out: DatasheetFinding[] = [];
  for (const sp of symbolPins) {
    const c = byNumber.get(sp.number);
    if (!c) out.push({ level: "warning", message: `symbol pin ${sp.number} (${sp.name}) has no pin claim${pkg ? ` for ${pkg}` : ""}` });
    else if (norm(c.name) !== norm(sp.name)) out.push({ level: "warning", record: c.id, message: `symbol pin ${sp.number} is "${sp.name}", the datasheet's pin claim ${c.id} says "${c.name}"` });
  }
  for (const [n, c] of byNumber) if (!symbolPins.some((p) => p.number === n)) out.push({ level: "warning", record: c.id, message: `pin claim ${c.id} (${n} ${c.name}) has no pin on the symbol` });
  return out;
}

/** CSV column of a claim, as numbers per variant (for model checks pointing at a claim instead of copying numbers). */
export function claimColumn(v: DatasheetView, claimId: string): { unit: string; values: { variant: string; text: string }[] } | undefined {
  const c = v.records.find((r) => r.kind === "claim" && r.id === claimId);
  if (!c || typeof c.column !== "string") return undefined;
  const [file, col] = c.column.split("#");
  const text = v.files[file!];
  if (text === undefined) return undefined;
  const t = parseCsv(text);
  const ci = t.columns.findIndex((x) => x.name === col);
  if (ci < 0) return undefined;
  const ki = t.columns.findIndex((x) => x.name.startsWith("when."));
  return { unit: t.columns[ci]!.unit, values: t.rows.map((r) => ({ variant: ki >= 0 ? r[ki] ?? "" : "", text: r[ci] ?? "" })) };
}

/** A datasheet view as compact text (the agent's datasheet_records, `zhinu datasheet show`; Q0036). */
export function datasheetViewSummary(v: DatasheetViewResult, only?: DsRecord[]): string {
  const h = v.header;
  const L = [`${h.part.mpn}${h.part.manufacturer ? ` (${h.part.manufacturer})` : ""}: datasheet view ${v.dir} (schema ${h.schemaVersion}).`];
  L.push(`Sources: ${h.sources.map((s) => `${s.id} ${s.name}${s.rev ? ` rev ${s.rev}` : ""}${s.kept ? ` (${s.kept})` : ""}${s.replaced ? " [replaced]" : ""}`).join("; ") || "none"}.`);
  const where = (r: DsRecord) => {
    const f = (r.from ?? {}) as { source?: string; page?: number; box?: unknown };
    return f.page ? ` p${f.page}${f.box ? " (box)" : ""}` : "";
  };
  const by = (r: DsRecord) => (r.by ? ` [${r.by.kind}: ${r.by.id}]` : "");
  const recs = only ?? v.records;
  for (const r of recs) {
    if (r.kind === "claim") {
      const pin = r.pin as { name?: string; numbers?: Record<string, string> } | undefined;
      const val = r.column ? `column ${String(r.column)}` : [r.min ? `min ${String(r.min)}` : "", r.typ ? `typ ${String(r.typ)}` : "", r.max ? `max ${String(r.max)}` : "", r.value ? String(r.value) : ""].filter(Boolean).join(" ");
      L.push(`claim ${r.id}: ${String(r.quantity ?? r.parameter)}${pin ? ` ${pin.name} ${JSON.stringify(pin.numbers ?? {})}` : ""} ${val}${r.unit ? ` ${String(r.unit)}` : ""}${r.at ? ` at ${JSON.stringify(r.at)}` : r.conditions ? ` (${String(r.conditions)})` : ""}${r.variants ? ` for ${JSON.stringify(r.variants)}` : ""}${where(r)}${by(r)}`);
    } else if (r.kind === "variants") L.push(`variants ${r.id}: ${String(r.table)} keys ${JSON.stringify(r.keys ?? [])}${Array.isArray(r.groups) && r.groups.length ? `, groups ${(r.groups as { id: string; variants: string[] }[]).map((g) => `${g.id}=${g.variants.join("|")}`).join("; ")}` : ""}`);
    else if (r.kind === "ordering") L.push(`ordering: inputs ${Object.keys((r.inputs ?? {}) as object).join(", ") || "none"}${r.code ? `, part number ${JSON.stringify((r.code as { template?: string }).template)}` : ""}${Array.isArray(r.rules) ? `, ${r.rules.length} rule(s) not yet claims` : ""}`);
    else if (r.kind === "figure") L.push(`figure ${r.id} "${String(r.title)}": ${JSON.stringify(r.x)} vs ${JSON.stringify(r.y)}${r.data ? ` in ${String(r.data)}` : ""}${r.error ? ` error ${JSON.stringify(r.error)}` : ""}${where(r)}${by(r)}`);
    else if (r.kind === "issue") L.push(`ISSUE ${r.id} ${String(r.type)} [${String(r.status ?? "open")}] about ${JSON.stringify(r.about)}: ${String(r.text ?? r.claim ?? "")}${r.follows ? `; a model follows ${String(r.follows)}` : ""}`);
  }
  if (!only) for (const f of v.findings) L.push(`finding (${f.level})${f.record ? ` ${f.record}` : ""}: ${f.message}`);
  return L.join("\n");
}

export { csvColumn, parseCsv as parseDatasheetCsv };
export type { DsHeader, DsRecord, DsSource };
