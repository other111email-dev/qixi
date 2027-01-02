/**
 * The datasheet as records (Qixi Q0036, batch 37 X1; kbSchemaVersion 18): a cell's datasheet view is
 *
 *   <cell>/views/datasheet/
 *     datasheet.jsonl   line 1 the header (kind "datasheet", schemaVersion 6, part, sources); then one record a line,
 *                       each with its own provenance (`by`): claim · variants · ordering · figure ·
 *                       table · issue · drawing · inventory · edit
 *     data/*.csv        family tables and traced curves as plain CSV, header `quantity [unit]`; what a column means is
 *                       said in datasheet.jsonl (a claim's `column`, a figure's axes, a variants record's `table`)
 *     source/*.pdf      the makers' PDFs (several sources in one view, Ben 2026-12-14: "Yes I'm thinking several sources in a view")
 *     knowledge/        as before
 *     derived/          page text and images (rebuildable)
 *
 * Here: the plain grammar (portable, D0019, no Node), shared by core's reading (`packages/core/src/datasheet.ts`, which
 * turns records into the reading tools work on and back), the library format (a bought part's domain: the `ordering`
 * and `variants` records and `data/family.csv`, which replace `knowledge/family.json` and a library cell's
 * `table.jsonl`) and the kbSchemaVersion 18 migration (`packages/kb-host/src/kb-v18.ts`).
 *
 * Reading is forgiving, as the knowledge engine is: a line that isn't JSON or isn't a record is a problem (said, kept
 * as it is when the file is written again), never a refusal of the whole file; an unknown quantity or condition word
 * is allowed and flagged (`zhinu kb check`, `datasheet issues`). An agent's record without a model id is accepted,
 * marked "model not reported" (Ben, 2026-12-14: "No need refuse AI made entries without model id ... but strongly
 * encourage"). No trust grade anywhere (Ben: "Let each user decide from the facts").
 *
 * A claim keeps the datasheet's words beside ours (schemaVersion 5, Q0579):
 *
 *   {"kind":"claim","id":"q7","quantity":"thermal_resistance_junction_ambient","unit":"K/W","max":"357",
 *    "printed":{"symbol":"RθJA","name":"Thermal Resistance From Junction To Ambient","unit":"℃/W"},
 *    "matched":{"kind":"agent","id":"…","model":"…","at":"2027-01-01T…","how":"read off page 1","list":"1"},
 *    "from":{"source":"s1","page":1},"by":{…}}
 *
 * - `printed`: the symbol, name and unit as they stand on the page (`from`), letter for letter as far as text can. Only
 *   what somebody or plain code read there: what isn't known is left out. A later standard never changes it.
 * - `quantity`, `unit` and the names in `at`: Qixi's own, from the shared list (core's quantities.ts). The unit keeps the
 *   printed prefix, so min, typ, max and value are the page's numbers.
 * - `matched`: who put the two together and when (DsMatched). None: nobody has; the words may still be right.
 * - `symbol` and `parameter` beside them are what Qixi had before schema 5, or a name of ours: not known to be the page's.
 *   `label` is a short name in our words, for people.
 *
 * What isn't a number is a claim too: its quantity is one of the list's words that are said in words (rohs,
 * moisture_sensitivity, marking, application_advice, …) and its `value` a short statement of ours, never the page's prose.
 *
 * A `table` is a table of the page that isn't rows of one quantity over the part's variants (a function table, commands,
 * the bits of a register, tape sizes): `data` holds the cells, `columns` what each column is.
 *
 * `inventory` (Q0583): a line for each table, figure, drawing, note and section of each source, saying whether it was taken:
 *
 *   {"kind":"inventory","id":"p5-fig3","from":{"source":"s1","page":5},"what":"figure","name":"Fig. 3",
 *    "taken":"part","records":["fig3-25c"],"why":"the curve at -55 °C can't be told from the grid","by":{…}}
 *
 * `taken`: yes (every fact of it), part or no, and then `why`. A page on which nothing is to be taken has a line too, so a
 * gap is seen. `pages` lists the other pages of something longer than one. A table or drawing that was taken also says what
 * stands over its rows (`heads`: a column's or the table's conditions, a line above a group; `at` in Qixi's names, or the
 * words that each row's `conditions` has; `unless`: "unless otherwise noted", a row may have its own) and how many numbers
 * and rows the page has for this part (`count`, with `why` where as many aren't recorded). Lost conditions and lost rows
 * were what second readers found (2027-01-01); the library's check compares both with the records.
 *
 * A fact has one home. What is kept beside the datasheet's records is named, not copied: an inventory line's `kept` says
 * `registers.jsonl`, `errata.jsonl` or `cell:<id>` (a linked circuit, Q0594 to Q0596), and then needs no `records`; a claim's `of`
 * names the commands and registers it belongs to (`cmd:sector-erase`, `reg:RCC.CFGR.HPRE`), so an erase time is its command's.
 *
 * A claim that qualifies other records (a footnote) names them in `about`. A `table` with `layout: "timing"` is a timing
 * diagram: one time a row, from one signal's edge and level to another's (TIMING_COLUMNS).
 *
 * No invented numbers (Ben, 2026-12-14): a value, range or uncertainty is only ever what a source printed, what code
 * computed (with its method), or what a person entered (kind `estimated` when they say so). A figure's reading error
 * is only there when code computed it (`error.method`).
 *
 * Schema 6 (Q0583, the format's number 2): `partClass` is one of PART_CLASSES (part-classes.ts, where the chapters a view is
 * shown in and each class's main values are); a table without a layout says its `topic`; an inventory line may be `later`; a
 * misfit that lacks a name, unit, category, class or topic proposes one and says why the nearest existing ones aren't it.
 */

import { CHAPTERS, TOPICS } from "./part-classes.ts";

export const DATASHEET_RECORDS_SCHEMA_VERSION = 6;
export const DATASHEET_RECORDS_FILE = "datasheet.jsonl";
export const DATASHEET_DATA_DIR = "data";
export const DATASHEET_SOURCE_DIR = "source";
/** The library format's family table and ordering-code table inside the view (were family.json's `data` and table.jsonl). */
export const FAMILY_CSV = `${DATASHEET_DATA_DIR}/family.csv`;
export const ORDERING_CSV = `${DATASHEET_DATA_DIR}/ordering.csv`;
export const MODEL_NOT_REPORTED = "model not reported";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

/** Who wrote a record and how (D0016): read by plain code ("extracted"), by an agent (its model id), typed by a person. */
export interface DsRecordBy {
  kind: "extracted" | "human" | "agent";
  id: string;
  at?: string;
  /** How: "pdf-text: pdf.js text positions, plain code", "read off page 3 by eye", "typed", "traced, code-calibrated". */
  how?: string;
  /** An agent's model id; "model not reported" when it gave none (accepted, weaker provenance). */
  model?: string;
}

/** A claim's words as they stand on the page; each only when it is known to be the page's (Q0579). */
export interface DsPrinted {
  symbol?: string;
  name?: string;
  unit?: string;
}
export const PRINTED_FIELDS = ["symbol", "name", "unit"] as const;

/** Who matched a claim's printed words with Qixi's name and unit, and when (Q0579). */
export interface DsMatched extends DsRecordBy {
  /** The state of the shared list it was matched with (core's QUANTITIES_VERSION). */
  list?: string;
  /** What stood in the record before plain code changed it to today's name or spelling: not said to be the page's. */
  from?: { quantity?: string; unit?: string; at?: Record<string, string> };
}

/** Where on which source a record came from. */
export interface DsFrom {
  source?: string;
  page?: number;
  box?: { x: number; y: number; w: number; h: number };
  table?: string;
  figure?: string;
}

export interface DsSource {
  id: string;
  name: string;
  /** View-relative ("source/C125627.pdf"). */
  file?: string;
  /** Knowledge-base-relative path of the same file (what readers and links use; follows the cell when it moves). */
  kept?: string;
  url?: string;
  rev?: string;
  date?: string;
  literature?: string;
  sha256?: string;
  /** Hash of the PDF's text (the reader's: says whether a reading belongs to a PDF). */
  hash?: string;
  pages?: number;
  /** Where the reader got it (a PDF tab's file id, D0135's `source.file`). */
  origin?: string;
  /** What kind of source: the maker's datasheet (default), a second source, a distributor page, errata. */
  role?: string;
  /** An older revision, replaced by a newer one (D0245). */
  replaced?: { at: string; by: string; changed: string[] };
}

/** Someone who didn't take the datasheet read the view against its pages (Q0583): who, when, and what they didn't look at. */
export interface DsSecondReading {
  by: DsRecordBy;
  at: string;
  /** What wasn't read, in plain words; left out when all was. */
  notRead?: string;
}

export interface DsHeader {
  kind: "datasheet";
  schemaVersion: number;
  id?: string;
  title?: string;
  part: { mpn: string; manufacturer?: string; description?: string };
  sources: DsSource[];
  secondReadings?: DsSecondReading[];
  [k: string]: unknown;
}

export const RECORD_KINDS = ["claim", "variants", "ordering", "figure", "table", "issue", "drawing", "misfit", "inventory", "edit"] as const;
export type DsRecordKind = (typeof RECORD_KINDS)[number];
/** What an inventory line is about, whether it was taken, and by how a figure's points were read (Q0583). */
export const INVENTORY_WHAT = ["table", "figure", "drawing", "circuit", "block diagram", "note", "section", "page"] as const;
/** The columns of a timing diagram's table (`layout: "timing"`); an edge is rise, fall or change, `records` are separated by ";". */
export const TIMING_COLUMNS = ["time", "from", "from edge", "from level", "to", "to edge", "to level", "records"] as const;
/** The columns of a table with `layout: "dimensions"` (an outline, a tape, a reel, pads): one dimension a row, every number as printed (Q0583). */
export const DIMENSION_COLUMNS = ["for", "letter", "what", "min", "nominal", "max", "tolerance", "unit", "note"] as const;
/** The table layouts there are, with their fixed columns. */
export const TABLE_LAYOUTS = { timing: TIMING_COLUMNS, dimensions: DIMENSION_COLUMNS } as const;
export type TableLayout = keyof typeof TABLE_LAYOUTS;
/** Where something of a page is kept when it isn't a record of datasheet.jsonl: a file of the same cell, or a linked cell. */
export const KEPT = /^(registers\.jsonl|errata\.jsonl|cell:[a-z0-9][a-z0-9._-]{0,79})$/;
/** What a claim belongs to, in the cell's registers.jsonl: a command, sequence, value or bus by its id, a register or field by its path. */
export const OF = /^(?:(?:cmd|seq|value|bus):[a-z0-9][a-z0-9._-]{0,79}|reg:[A-Za-z_][\w%[\]-]*(?:\.[A-Za-z_][\w%[\]-]*)*)$/;
/** What the format lacks for a fact that doesn't fit yet (kind "misfit", Q0583). */
/** For the first five `proposed` is the new name, and `isnt` says why the nearest existing ones aren't it. */
export const MISFIT_LACKS = ["name", "unit", "category", "class", "topic", "value", "layout", "drawing", "relation", "other"] as const;
/** A curve that is a limit: nothing may be above it ("max": derating, a safe operating area), or below it ("min"). */
export const FIGURE_BOUNDS = ["max", "min"] as const;
/**
 * "yes": in full. "part". "facts": advice and text, of which the facts are here in our words. "no": nothing in it for this part (legal
 * text, contents, another part). "later": it is for this part, and nobody has read it yet. "skipped": not read on purpose
 * (other packages, reels, the maker's list of changes, a circuit without a cell yet); it names the `chapter` it would be in. So an empty
 * chapter isn't taken for the maker's silence. An example circuit or block diagram is a cell of its own, linked by `kept` (Q0596).
 */
export const INVENTORY_TAKEN = ["yes", "part", "facts", "no", "later", "skipped"] as const;
export const POINTS_READ = ["vectors", "pixels", "eye"] as const;
export const ISSUE_TYPES = ["contradicts", "unreadable", "missing", "conflicting-sources", "disputes"] as const;

/** One record (line 2 on). Fields beyond `kind`, `id` and `by` depend on the kind; unknown fields are kept. */
export interface DsRecord {
  kind: DsRecordKind;
  id: string;
  by?: DsRecordBy;
  /** Written by the library format (the bought part's domain): replaced as a whole when a library cell is saved. */
  family?: boolean;
  [k: string]: unknown;
}

export interface DsProblem {
  line: number;
  message: string;
}

export interface DsParsed {
  header?: DsHeader;
  records: DsRecord[];
  /** Lines that couldn't be read, kept verbatim (written back as they are). */
  kept: { line: number; text: string }[];
  problems: DsProblem[];
}

/** One header line's object → the header, or a reason it isn't one. */
function headerOf(o: unknown): DsHeader | string {
  if (!isObj(o) || o.kind !== "datasheet") return 'line 1 is the header ({"kind":"datasheet","schemaVersion":6,"part":{…},"sources":[…]})';
  if (typeof o.schemaVersion !== "number") return "the header has no schemaVersion";
  if (o.schemaVersion > DATASHEET_RECORDS_SCHEMA_VERSION) return `datasheet schema ${o.schemaVersion} is newer than this Zhinü (${DATASHEET_RECORDS_SCHEMA_VERSION}); update Zhinü`;
  const part = isObj(o.part) && typeof o.part.mpn === "string" ? (o.part as DsHeader["part"]) : { mpn: "" };
  const sources = Array.isArray(o.sources) ? (o.sources as unknown[]).filter((s): s is DsSource => isObj(s) && typeof s.id === "string" && typeof s.name === "string") : [];
  return { ...o, kind: "datasheet", schemaVersion: o.schemaVersion, part, sources };
}

/** Why a record line isn't a record (undefined: it is one). */
export function recordProblem(o: unknown): string | undefined {
  if (!isObj(o)) return "not a JSON object";
  if (typeof o.kind !== "string" || !(RECORD_KINDS as readonly string[]).includes(o.kind)) return `unknown record kind ${JSON.stringify(o.kind)} (${RECORD_KINDS.join(", ")})`;
  if (typeof o.id !== "string" || !o.id) return `a ${o.kind} has an id`;
  if (o.by !== undefined) {
    const b = o.by;
    if (!isObj(b) || !["extracted", "human", "agent"].includes(String(b.kind)) || typeof b.id !== "string") return `${o.id}: by is { kind: extracted | human | agent, id }`;
  }
  if (o.kind === "claim") {
    if (o.printed !== undefined) {
      if (!isObj(o.printed)) return `${o.id}: printed is { symbol, name, unit } as they stand on the page`;
      for (const [k, v] of Object.entries(o.printed)) if (!(PRINTED_FIELDS as readonly string[]).includes(k) || typeof v !== "string" || !v) return `${o.id}: printed has symbol, name and unit, each the page's own text; leave out what isn't known`;
    }
    if (o.matched !== undefined && (!isObj(o.matched) || !["extracted", "human", "agent"].includes(String(o.matched.kind)) || typeof o.matched.id !== "string")) return `${o.id}: matched is who matched it: { kind: extracted | human | agent, id, at }`;
    if (!["quantity", "parameter", "label"].some((f) => typeof o[f] === "string") && !(isObj(o.printed) && typeof o.printed.name === "string")) return `${o.id}: a claim names its quantity (or the parameter as printed, or has a label)`;
    for (const f of ["min", "typ", "max", "value"]) if (o[f] !== undefined && typeof o[f] !== "string") return `${o.id}: ${f} is text as printed ("4.7", "-30 to +70")`;
    if (o.column !== undefined && (typeof o.column !== "string" || !/^data\/[^/#]+\.csv#.+$/.test(o.column))) return `${o.id}: column is "data/<file>.csv#<column>"`;
    if (o.at !== undefined && !isObj(o.at)) return `${o.id}: at is { condition: "value unit" }`;
    if (o.about !== undefined && !(Array.isArray(o.about) && o.about.length && o.about.every((x) => typeof x === "string"))) return `${o.id}: about is a list of record ids`;
    if (o.of !== undefined && !(Array.isArray(o.of) && o.of.length && o.of.every((x) => typeof x === "string" && OF.test(x)))) return `${o.id}: of is a list of what it belongs to in registers.jsonl ("cmd:sector-erase", "reg:RCC.CFGR.HPRE")`;
  }
  if (o.kind === "figure") {
    if (!isObj(o.x) || !isObj(o.y)) return `${o.id}: a figure has x and y axes ({ quantity, unit, log })`;
    if (o.data !== undefined && (typeof o.data !== "string" || !/^data\/[^/]+\.csv$/.test(o.data))) return `${o.id}: data is "data/<file>.csv"`;
    if (o.read !== undefined && !(POINTS_READ as readonly unknown[]).includes(o.read)) return `${o.id}: read is how the points were read: ${POINTS_READ.join(", ")}`;
    if (o.bound !== undefined && !(FIGURE_BOUNDS as readonly unknown[]).includes(o.bound)) return `${o.id}: bound says that the curve is a limit: ${FIGURE_BOUNDS.join(" or ")}`;
    if (o.error !== undefined && (!isObj(o.error) || typeof o.error.method !== "string" || !o.error.method)) return `${o.id}: a reading error is only kept with the method code used to compute it (error.method)`;
  }
  if (o.kind === "table") {
    if (typeof o.title !== "string" || !o.title) return `${o.id}: a table has a title, in our words`;
    if (!isDataFile(o.data)) return `${o.id}: data is "data/<file>.csv"`;
    if (o.columns !== undefined && !isObj(o.columns)) return `${o.id}: columns is { column: what it is }`;
    if (o.layout !== undefined && !(typeof o.layout === "string" && Object.hasOwn(TABLE_LAYOUTS, o.layout))) return `${o.id}: a table's layout is one of ${Object.keys(TABLE_LAYOUTS).join(", ")}`;
  }
  if (o.kind === "table" && o.topic !== undefined && !(typeof o.topic === "string" && Object.hasOwn(TOPICS, o.topic))) return `${o.id}: a table's topic says what it is about: ${Object.keys(TOPICS).join(", ")}`;
  if (o.kind === "misfit") {
    if (typeof o.title !== "string" || !o.title || typeof o.text !== "string" || !o.text) return `${o.id}: what doesn't fit has a title and the whole fact in plain words (text)`;
    if (!(MISFIT_LACKS as readonly unknown[]).includes(o.lacks)) return `${o.id}: lacks is what the format has no place for: ${MISFIT_LACKS.join(", ")}`;
    if (!isObj(o.from) || typeof o.from.page !== "number") return `${o.id}: from says the source and page`;
    if (o.about !== undefined && !(Array.isArray(o.about) && o.about.length && o.about.every((x) => typeof x === "string"))) return `${o.id}: about is a list of record ids`;
    if (o.proposal !== undefined && typeof o.proposal !== "string") return `${o.id}: proposal is text`;
    if (o.proposed !== undefined && typeof o.proposed !== "string") return `${o.id}: proposed is the new name`;
    if (o.isnt !== undefined && !(isObj(o.isnt) && Object.values(o.isnt).every((x) => typeof x === "string" && x))) return `${o.id}: isnt is { an existing name: why it isn't that }`;
  }
  if (o.kind === "inventory") {
    if (!(INVENTORY_WHAT as readonly unknown[]).includes(o.what) || typeof o.name !== "string" || !o.name) return `${o.id}: an inventory line says what (${INVENTORY_WHAT.join(", ")}) and its name on the page ("Fig. 3", "Table 7", "Features")`;
    if (!(INVENTORY_TAKEN as readonly unknown[]).includes(o.taken)) return `${o.id}: taken is ${INVENTORY_TAKEN.join(", ")}`;
    if (!isObj(o.from) || typeof o.from.page !== "number") return `${o.id}: from says the source and page`;
    if (o.pages !== undefined && !(Array.isArray(o.pages) && o.pages.every((x) => Number.isInteger(x) && x > 0))) return `${o.id}: pages is a list of page numbers`;
    if (o.records !== undefined && !(Array.isArray(o.records) && o.records.every((x) => typeof x === "string"))) return `${o.id}: records is a list of record ids`;
    if (o.kept !== undefined && !(Array.isArray(o.kept) && o.kept.length && o.kept.every((x) => typeof x === "string" && KEPT.test(x)))) return `${o.id}: kept is a list of registers.jsonl, errata.jsonl, cell:<id>`;
    if (["yes", "part", "facts"].includes(String(o.taken)) && !(o.records as unknown[] | undefined)?.length && !o.kept) return `${o.id}: taken, so it names the records that hold it, or where else it is kept`;
    if (o.chapter !== undefined ? !CHAPTERS.some(([id]) => id === o.chapter) || !["later", "skipped"].includes(String(o.taken)) : o.taken === "skipped") return `${o.id}: what is skipped (or left for later) says the chapter it would be in: ${CHAPTERS.map(([id]) => id).join(", ")}`;
    if (!["yes", "facts"].includes(String(o.taken)) && (typeof o.why !== "string" || !o.why)) return `${o.id}: not taken in full, so it says why`;
    if (o.heads !== undefined && !(Array.isArray(o.heads) && o.heads.every((h) => isObj(h) && typeof h.says === "string" && !!h.says && (h.at === undefined || isObj(h.at))))) return `${o.id}: heads is a list of { says, at, unless, records }, [] when nothing stands over the rows`;
    if (o.count !== undefined && !(isObj(o.count) && [o.count.numbers, o.count.rows].every((n) => n === undefined || (Number.isInteger(n) && (n as number) >= 0)))) return `${o.id}: count is { numbers, rows, why }: how many the page has for this part`;
  }
  if (o.kind === "variants" && o.table !== undefined && (typeof o.table !== "string" || !/^data\/[^/]+\.csv$/.test(o.table))) return `${o.id}: table is "data/<file>.csv"`;
  if (o.kind === "issue" && !(ISSUE_TYPES as readonly string[]).includes(String(o.type))) return `${o.id}: an issue's type is one of ${ISSUE_TYPES.join(", ")}`;
  return undefined;
}

/** datasheet.jsonl's text → header, records, and what couldn't be read (never throws for a bad line; only for a newer schema). */
export function parseDatasheetRecords(text: string): DsParsed {
  const out: DsParsed = { records: [], kept: [], problems: [] };
  const lines = text.split("\n");
  let first = true;
  const ids = new Set<string>();
  lines.forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    let o: unknown;
    try {
      o = JSON.parse(line);
    } catch (e) {
      out.problems.push({ line: i + 1, message: `invalid JSON (${(e as Error).message})` });
      out.kept.push({ line: i + 1, text: raw });
      first = false;
      return;
    }
    if (first) {
      first = false;
      const h = headerOf(o);
      if (typeof h === "string") {
        if (/newer than this Zhinü/.test(h)) throw new Error(h);
        out.problems.push({ line: i + 1, message: h });
        out.kept.push({ line: i + 1, text: raw });
      } else out.header = h;
      return;
    }
    const p = recordProblem(o);
    if (p) {
      out.problems.push({ line: i + 1, message: p });
      out.kept.push({ line: i + 1, text: raw });
      return;
    }
    const r = o as DsRecord;
    if (ids.has(`${r.kind}:${r.id}`)) out.problems.push({ line: i + 1, message: `a second ${r.kind} ${r.id} (the later one is used)` });
    ids.add(`${r.kind}:${r.id}`);
    out.records.push(r);
  });
  // Later duplicates win (an append is an edit).
  const last = new Map<string, number>();
  out.records.forEach((r, i) => last.set(`${r.kind}:${r.id}`, i));
  out.records = out.records.filter((r, i) => last.get(`${r.kind}:${r.id}`) === i);
  return out;
}

/** Those of a claim's `of` that a cell's registers.jsonl doesn't have. Repeated (`%s`) and derived peripherals, clusters and registers count. */
export function notInRegisters(of: readonly string[], text: string): string[] {
  const lines: Obj[] = text.split("\n").flatMap((l) => {
    try {
      const o: unknown = JSON.parse(l);
      return isObj(o) && typeof o.id === "string" ? [o] : [];
    } catch {
      return [];
    }
  });
  const same = (pattern: string, name: string) => pattern === name || (pattern.includes("%s") && new RegExp(`^${pattern.split(/\[?%s\]?/).map((x) => x.replace(/[^\w]/g, "\\$&")).join("\\[?\\w+\\]?")}$`).test(name));
  const samePath = (id: string, path: string) => {
    const a = id.split("."), b = path.split(".");
    return a.length === b.length && a.every((x, i) => same(x, b[i]!));
  };
  const has = (path: string, depth = 0): boolean => {
    if (depth > 8) return false;
    if (lines.some((l) => samePath(l.id as string, path))) return true;
    const dot = path.lastIndexOf("."), up = path.slice(0, dot), end = path.slice(dot + 1);
    if (dot < 0) return false;
    if (lines.some((l) => samePath(l.id as string, up) && Array.isArray(l.fields) && l.fields.some((f) => isObj(f) && typeof f.name === "string" && same(f.name, end)))) return true;
    // TIM2, derived from TIM3, has TIM3's registers.
    return lines.some((l) => {
      const n = (l.id as string).split(".").length, at = path.split("."), from = l.derivedFrom;
      if (typeof from !== "string" || at.length <= n || !samePath(l.id as string, at.slice(0, n).join("."))) return false;
      const near = (l.id as string).split(".").slice(0, -1).join("."), rest = at.slice(n).join(".");
      return has(`${from}.${rest}`, depth + 1) || (!!near && has(`${near}.${from}.${rest}`, depth + 1));
    });
  };
  return of.filter((x) => !(x.startsWith("reg:") ? has(x.slice(4)) : lines.some((l) => l.id === x)));
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (isObj(v)) return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]));
  return v;
}
/** One record as its line: keys sorted (clean diffs), `kind` and `id` first. */
export function recordLine(r: Obj): string {
  const { kind, id, ...rest } = r;
  return JSON.stringify({ kind, ...(id !== undefined ? { id } : {}), ...(sortKeys(JSON.parse(JSON.stringify(rest))) as Obj) });
}
const ORDER: Record<string, number> = { ordering: 0, variants: 1, claim: 2, figure: 3, table: 4, drawing: 5, misfit: 6, issue: 7, inventory: 8, edit: 9 };
/** Header, records, and any unreadable lines kept → datasheet.jsonl's text. Records keep their order within a kind. */
export function datasheetRecordsText(header: DsHeader, records: DsRecord[], kept: { text: string }[] = []): string {
  const rs = records.map((r, i) => ({ r, i })).sort((a, b) => (ORDER[a.r.kind] ?? 9) - (ORDER[b.r.kind] ?? 9) || a.i - b.i).map((x) => x.r);
  const { kind, schemaVersion, ...h } = header;
  return `${[JSON.stringify({ kind, schemaVersion, ...(sortKeys(JSON.parse(JSON.stringify(h))) as Obj) }), ...rs.map(recordLine), ...kept.map((k) => k.text)].join("\n")}\n`;
}

/** Provenance of a record written by an agent: its model id, or "model not reported" (accepted, D0016 / Ben 2026-12-14). */
export function agentBy(model: string | undefined, at: string, how?: string): DsRecordBy {
  const m = model?.trim() || MODEL_NOT_REPORTED;
  return { kind: "agent", id: m, model: m, at, ...(how ? { how } : {}) };
}

// ---------------------------------------------------------------------------------------------------------------------
// CSV sidecars: RFC 4180 (quotes double inside quotes), header `quantity [unit]`.

export interface CsvColumn {
  /** The quantity (or key) name: "r10", "illuminance". */
  name: string;
  /** The unit in brackets ("kOhm", "lx"); "" when none. */
  unit: string;
  /** The header cell as written. */
  header: string;
}
export interface CsvTable {
  columns: CsvColumn[];
  rows: string[][];
}

/** "r10 [kOhm]" → { name: "r10", unit: "kOhm" }. */
export function csvColumn(header: string): CsvColumn {
  const m = /^\s*(.*?)\s*\[([^\]]*)\]\s*$/.exec(header);
  return m ? { name: m[1]!, unit: m[2]!.trim(), header } : { name: header.trim(), unit: "", header };
}
export const csvHeader = (name: string, unit?: string) => (unit ? `${name} [${unit}]` : name);

export function parseCsv(text: string): CsvTable {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  const s = text.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (q) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i++;
        } else q = false;
      } else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.some((x) => x !== "") || row.length > 1) rows.push(row);
      row = [];
    } else cell += c;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  const [head, ...body] = rows;
  return { columns: (head ?? []).map(csvColumn), rows: body };
}
const csvCell = (v: string) => (/[",\n\r]/.test(v) || /^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
export function csvText(t: { columns: (CsvColumn | string)[]; rows: string[][] }): string {
  const head = t.columns.map((c) => (typeof c === "string" ? c : c.header || csvHeader(c.name, c.unit)));
  return `${[head, ...t.rows].map((r) => r.map((v) => csvCell(v ?? "")).join(",")).join("\n")}\n`;
}
/** A column's values by name. */
export const csvValues = (t: CsvTable, name: string): string[] => {
  const i = t.columns.findIndex((c) => c.name === name);
  return i < 0 ? [] : t.rows.map((r) => r[i] ?? "");
};
/** A data file name that stays in data/: plain name, .csv. */
export const isDataFile = (p: unknown): p is string => typeof p === "string" && /^data\/[A-Za-z0-9_][A-Za-z0-9._+-]{0,79}\.csv$/.test(p) && !p.includes("..");

// ---------------------------------------------------------------------------------------------------------------------
// A bought part's domain (was knowledge/family.json and a library cell's table.jsonl): the `ordering` record (inputs,
// the part number template, rules not yet claims), a `variants` record over data/family.csv (the per-point data) and one
// claim per data column; a `variants` record over data/ordering.csv for an ordering-code table. All marked `family`.

export interface FamilyJson {
  parameters?: Obj;
  constraints?: Obj[];
  mpn?: Obj;
  data?: { columns?: { name: string; label?: string; unit?: string }[]; rows?: { when?: Record<string, string | string[]>; values?: Record<string, string>; ref?: Obj }[] };
  table?: { columns?: string[]; rows?: { values?: Record<string, string>; identity?: Record<string, string> }[] };
}

const IDENTITY_COLS = ["mpn", "manufacturer", "companyPn", "lcsc", "jlc", "tags"];
const WHEN_PREFIX = "when.";
const ID_PREFIX = "identity.";

/** Is there anything in this family to keep? (a single fixed part has none: its value is on the symbol). */
export const familyHasContent = (f: FamilyJson) => !!(Object.keys(f.parameters ?? {}).length || f.constraints?.length || f.mpn || f.data?.rows?.length || f.data?.columns?.length || f.table);

/**
 * A family (the library format's in-memory shape) → records + CSV files (view-relative). `by`: who wrote them (the
 * migration, a library save). `source`: the header source id its numbers came from, when there is one.
 */
export function familyToRecords(f: FamilyJson, by: DsRecordBy, source?: string, quantityOf?: (name: string, label?: string) => string | undefined): { records: DsRecord[]; files: Record<string, string> } {
  const records: DsRecord[] = [];
  const files: Record<string, string> = {};
  const params = f.parameters ?? {};
  const rules = f.constraints ?? [];
  if (Object.keys(params).length || rules.length || f.mpn) {
    records.push({
      kind: "ordering", id: "ordering", family: true, by, inputs: params,
      ...(f.mpn ? { code: f.mpn } : {}),
      ...(rules.length ? { rules } : {}),
    });
    // Rules plain code can't turn into claims yet stay as they were (RC_L's 17: an agent converts them, p1).
    if (rules.length) records.push({ kind: "issue", id: "ordering-rules", family: true, by, type: "missing", about: ["ordering"], text: `${rules.length} ordering rule${rules.length === 1 ? " is" : "s are"} kept as expressions, not claims yet: each should become a claim citing the datasheet's table (page) it comes from` });
  }
  const data = f.data;
  if (data && (data.rows?.length || data.columns?.length)) {
    const rows = data.rows ?? [];
    const cols = data.columns ?? [];
    const whenKeys = [...new Set(rows.flatMap((r) => Object.keys(r.when ?? {})))];
    // A when-value with "|" in it can't be a list cell: such a table keeps its rows' `when` in the record.
    const listy = rows.some((r) => Object.values(r.when ?? {}).some((v) => (Array.isArray(v) ? v : [v]).some((x) => x.includes("|"))));
    const valueCols = [...new Set([...cols.map((c) => c.name), ...rows.flatMap((r) => Object.keys(r.values ?? {}))])];
    const unitOf = new Map(cols.map((c) => [c.name, c.unit ?? ""]));
    const header = [...(listy ? [] : whenKeys.map((k) => `${WHEN_PREFIX}${k}`)), ...valueCols.map((c) => csvHeader(c, unitOf.get(c)))];
    const body = rows.map((r) => [...(listy ? [] : whenKeys.map((k) => {
      const v = r.when?.[k];
      return v === undefined ? "" : Array.isArray(v) ? v.join("|") : v;
    })), ...valueCols.map((c) => r.values?.[c] ?? "")]);
    files[FAMILY_CSV] = csvText({ columns: header, rows: body });
    const refs = rows.map((r) => r.ref);
    const page = refs.every((x) => JSON.stringify(x) === JSON.stringify(refs[0])) && isObj(refs[0]) && typeof refs[0].page === "number" ? (refs[0].page as number) : undefined;
    records.push({
      kind: "variants", id: "family", family: true, by, table: FAMILY_CSV, keys: whenKeys,
      ...(listy ? { when: rows.map((r) => r.when ?? {}) } : {}),
      ...(refs.some((x) => x !== undefined) && page === undefined ? { refs } : {}),
      ...(page !== undefined ? { from: { ...(source ? { source } : {}), page } } : {}),
      groups: [],
    });
    for (const c of valueCols) {
      const col = cols.find((x) => x.name === c);
      records.push({
        kind: "claim", id: `family.${c}`, family: true, by, parameter: c, column: `${FAMILY_CSV}#${c}`,
        ...(quantityOf?.(c, col?.label) ? { quantity: quantityOf(c, col?.label) } : {}),
        ...(col?.label ? { label: col.label } : {}), ...(col?.unit !== undefined ? { unit: col.unit } : {}),
        variants: "family",
        ...(page !== undefined || source ? { from: { ...(source ? { source } : {}), ...(page !== undefined ? { page } : {}) } } : {}),
      });
    }
  }
  if (f.table) {
    const cols = f.table.columns ?? [];
    const rows = f.table.rows ?? [];
    const ids = IDENTITY_COLS.filter((k) => rows.some((r) => r.identity?.[k] !== undefined));
    files[ORDERING_CSV] = csvText({ columns: [...cols, ...ids.map((k) => `${ID_PREFIX}${k}`)], rows: rows.map((r) => [...cols.map((c) => r.values?.[c] ?? ""), ...ids.map((k) => r.identity?.[k] ?? "")]) });
    records.push({ kind: "variants", id: "ordering-codes", family: true, by, table: ORDERING_CSV, keys: cols, role: "ordering", groups: [] });
  }
  return { records, files };
}

/** Records + CSV files → the family (what the library format and its readers use); undefined when there is none. */
export function familyFromRecords(records: DsRecord[], files: Record<string, string | undefined>): FamilyJson | undefined {
  const out: FamilyJson = {};
  const ord = records.find((r) => r.kind === "ordering");
  if (ord) {
    if (isObj(ord.inputs)) out.parameters = ord.inputs;
    out.constraints = Array.isArray(ord.rules) ? (ord.rules as Obj[]) : [];
    if (isObj(ord.code)) out.mpn = ord.code;
  }
  const fam = records.find((r) => r.kind === "variants" && r.table === FAMILY_CSV);
  const famText = files[FAMILY_CSV];
  if (fam && famText !== undefined) {
    const t = parseCsv(famText);
    const keys = t.columns.filter((c) => c.name.startsWith(WHEN_PREFIX));
    const vals = t.columns.filter((c) => !c.name.startsWith(WHEN_PREFIX));
    const claims = new Map(records.filter((r) => r.kind === "claim" && typeof r.column === "string" && r.column.startsWith(`${FAMILY_CSV}#`)).map((r) => [String(r.column).slice(FAMILY_CSV.length + 1), r]));
    const recWhen = Array.isArray(fam.when) ? (fam.when as Record<string, string | string[]>[]) : undefined;
    const refs = Array.isArray(fam.refs) ? (fam.refs as (Obj | undefined)[]) : undefined;
    const page = isObj(fam.from) && typeof fam.from.page === "number" ? fam.from.page : undefined;
    out.data = {
      columns: vals.map((c) => {
        const cl = claims.get(c.name);
        // The claim keeps the column's unit as the family gave it ("" too); the CSV header's otherwise.
        const unit = typeof cl?.unit === "string" ? cl.unit : c.unit || undefined;
        return { name: c.name, ...(typeof cl?.label === "string" ? { label: cl.label } : {}), ...(unit !== undefined ? { unit } : {}) };
      }),
      rows: t.rows.map((r, i) => {
        const when: Record<string, string | string[]> = recWhen?.[i] ?? {};
        if (!recWhen) for (const k of keys) {
          const v = r[t.columns.indexOf(k)] ?? "";
          if (v === "") continue;
          when[k.name.slice(WHEN_PREFIX.length)] = v.includes("|") ? v.split("|") : v;
        }
        const values: Record<string, string> = {};
        for (const c of vals) {
          const v = r[t.columns.indexOf(c)] ?? "";
          if (v !== "") values[c.name] = v;
        }
        const ref = refs?.[i] ?? (page !== undefined ? { page } : undefined);
        return { when, values, ...(ref ? { ref } : {}) };
      }),
    };
  }
  const oc = records.find((r) => r.kind === "variants" && r.table === ORDERING_CSV);
  const ocText = files[ORDERING_CSV];
  if (oc && ocText !== undefined) {
    const t = parseCsv(ocText);
    const cols = t.columns.filter((c) => !c.name.startsWith(ID_PREFIX));
    const ids = t.columns.filter((c) => c.name.startsWith(ID_PREFIX));
    out.table = {
      columns: cols.map((c) => c.header),
      rows: t.rows.map((r) => {
        const identity: Record<string, string> = {};
        for (const c of ids) {
          const v = r[t.columns.indexOf(c)] ?? "";
          if (v !== "") identity[c.name.slice(ID_PREFIX.length)] = v;
        }
        return { values: Object.fromEntries(cols.map((c) => [c.header, r[t.columns.indexOf(c)] ?? ""])), ...(Object.keys(identity).length ? { identity } : {}) };
      }),
    };
  }
  return Object.keys(out).length ? out : undefined;
}

/** The variant names a family lists (the key column of family.csv / the part input's choices): for search keywords. */
export function familyVariantNames(f: FamilyJson | undefined): string[] {
  if (!f) return [];
  const out = new Set<string>();
  for (const r of f.data?.rows ?? []) for (const v of Object.values(r.when ?? {})) for (const x of Array.isArray(v) ? v : [v]) out.add(x);
  const part = isObj(f.parameters?.part) ? (f.parameters!.part as Obj) : undefined;
  if (Array.isArray(part?.choices)) for (const c of part.choices as unknown[]) if (typeof c === "string") out.add(c);
  return [...out];
}

/** A header for a datasheet view that has none yet (a library save of a family with no reading). */
export const emptyHeader = (mpn: string): DsHeader => ({ kind: "datasheet", schemaVersion: DATASHEET_RECORDS_SCHEMA_VERSION, part: { mpn }, sources: [] });

/**
 * A library save's family records into the view's datasheet.jsonl as it is on disk (`current`, undefined: none yet):
 * every record marked `family` is replaced by the new ones; the header, the reading's records and unreadable lines are
 * kept. Returns undefined when the result would be an empty view (no sources, no records): nothing to write.
 */
export function spliceFamilyRecords(current: string | undefined, familyText: string | undefined): string | undefined {
  const cur = current !== undefined ? parseDatasheetRecords(current) : undefined;
  const fam = familyText !== undefined ? parseDatasheetRecords(familyText) : undefined;
  const header = cur?.header ?? fam?.header;
  if (!header) return current;
  // A family record the save writes again keeps what tools added to it (a claim's quantity, conditions, page and box;
  // a variants record's groups; an issue's text): only the fields the library format owns are replaced.
  const old = new Map((cur?.records ?? []).filter((r) => r.family).map((r) => [`${r.kind}:${r.id}`, r]));
  const merged = (fam?.records ?? []).filter((r) => r.family).map((n) => {
    const o = old.get(`${n.kind}:${n.id}`);
    if (!o) return n;
    const own = Object.fromEntries((LIBRARY_OWNS[n.kind] ?? []).filter((k) => k in n).map((k) => [k, n[k]]));
    const gone = (LIBRARY_OWNS[n.kind] ?? []).filter((k) => !(k in n));
    const m = { ...n, ...o, ...own } as DsRecord;
    for (const k of gone) delete m[k];
    return m;
  });
  const records = [...(cur?.records ?? []).filter((r) => !r.family), ...merged];
  if (!records.length && !header.sources.length && !cur?.kept.length) return undefined;
  return datasheetRecordsText(header, records, cur?.kept ?? []);
}
/** The fields of a `family` record that a library save owns (the rest is the tools'). */
const LIBRARY_OWNS: Partial<Record<DsRecordKind, string[]>> = { claim: ["column", "label", "unit", "parameter", "variants"], variants: ["table", "keys", "when", "refs", "role"], ordering: ["inputs", "code", "rules"], issue: ["about"] };

/**
 * A README's front matter without what its datasheet header now holds (Q0036): the kept copy (`datasheet`,
 * `datasheetFile`) when the header's current source is that file, the `source` line of a datasheet, and the variant
 * names in `keywords` (the family's table lists them; read adds them back). Anything else is kept.
 */
export function trimReadmeFm(fm: Obj, header: DsHeader | undefined, variants: string[]): Obj {
  if (!header) return fm;
  const out: Obj = { ...fm };
  const kept = header.sources.filter((s) => !s.replaced).map((s) => s.kept).filter((k): k is string => !!k);
  const df = isObj(fm.datasheetFile) ? fm.datasheetFile : undefined;
  if (df && typeof df.path === "string" && kept.includes(df.path)) delete out.datasheetFile;
  if (typeof fm.datasheet === "string" && kept.includes(fm.datasheet)) delete out.datasheet;
  if (isObj(fm.source) && fm.source.kind === "datasheet" && kept.length) delete out.source;
  if (Array.isArray(fm.keywords) && variants.length) {
    const k = (fm.keywords as unknown[]).filter((x) => !(typeof x === "string" && variants.includes(x)));
    if (k.length) out.keywords = k;
    else delete out.keywords;
  }
  return out;
}

/** What a README gets back on read from the header (the reverse of readmeFieldsHeldByHeader), so its readers keep working. */
export function readmeFieldsFromHeader(header: DsHeader | undefined): { datasheet?: string; datasheetFile?: Obj } {
  const s = header?.sources.find((x) => !x.replaced && x.kept);
  if (!s?.kept) return {};
  return { datasheet: s.kept, datasheetFile: { path: s.kept, sha256: s.sha256 ?? s.hash ?? "", ...(s.url ? { url: s.url } : {}), name: s.name, ...(header!.part.mpn ? { reading: header!.part.mpn } : {}) } };
}
