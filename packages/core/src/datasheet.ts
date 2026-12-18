/**
 * Reading a datasheet (D0135): the pin table and the electrical
 * characteristics, from a PDF's text with positions (pdf.js text items), by
 * plain code. No model, no network (D0009). A vision model is optional, for
 * tables plain code can't read and for points on figures; whatever reads a
 * value, a person can fix it by hand, and every value keeps where it came
 * from: its page and box on the page (provenance, D0016).
 *
 * The steps, all plain geometry:
 *  1. text items → lines (same baseline) → cells (gaps wider than a space);
 *  2. a header line is one whose cells are header words ("Pin", "Name",
 *     "Parameter", "Min", "Typ", "Max", package names…); a line above it
 *     with package names or "PIN" groups its columns ("SOT-23-5" over "NO.");
 *  3. columns run between the midpoints of neighbouring header cells, so
 *     right-aligned numbers and centred headers still meet;
 *  4. rows below the header until the table ends (a big gap, another
 *     header, the page end); a row with no key cell continues the row above
 *     (wrapped descriptions, a parameter's second condition);
 *  5. tables with the same header on following pages are one table
 *     ("continued").
 *
 * Coordinates are PDF points with the origin at the top left of the page and
 * y growing downwards (the host converts pdf.js's bottom-left user space).
 *
 * Portable (D0019): no files; the host gives the text items.
 */
import { z } from "zod";
import { fnv1a64 } from "./debug-sim.ts";
import { readPackageDrawings } from "./package-drawing.ts";

/** 2 (D0242, D0245): package drawings, the datasheet's revision, older revisions and disputes. */
/** 3 (D0387): the workspace's copy of the PDF (`source.kept`, its `sha256`). */
export const DATASHEET_SCHEMA_VERSION = 3;
/** Folder of the datasheet readings inside a knowledge base (per part number, like the model library, D0122). */
export const DATASHEETS_DIR = "common/datasheets";
/** Kind of a reading's node ("datasheet" is the knowledge base's kind for a product's own released datasheet, D0109). */
export const DATASHEET_KIND = "datasheet-reading";

/** One run of text on a page (pdf.js getTextContent item, converted to top-left coordinates). */
export interface PdfTextItem {
  page: number;
  str: string;
  /** Left edge, points from the page's left. */
  x: number;
  /** Top of the text box, points from the page's top. */
  y: number;
  w: number;
  /** Font size (box height). */
  h: number;
}

/** A box on a page: where a value came from. */
export const DsRef = z.object({ page: z.number().int().min(1), x: z.number(), y: z.number(), w: z.number(), h: z.number() });
export type DsRef = z.infer<typeof DsRef>;

/** Who wrote a row last: the reader ("pdf-text"), a person, or an agent (a vision model's reading is an agent's). */
export const DsBy = z.object({ kind: z.enum(["extracted", "human", "agent"]), id: z.string(), at: z.string().optional() });
export type DsBy = z.infer<typeof DsBy>;

/** A person confirmed this row against the datasheet (only people, D0016). */
export const DsChecked = z.object({ by: z.string(), at: z.string() });

export const DsPinRow = z.object({
  id: z.string(),
  name: z.string(),
  /** Pin number(s) per package, as printed ("1", "3, 4", "—", "EP"). */
  numbers: z.record(z.string(), z.string()).default({}),
  /** The datasheet's type column as printed ("I", "O", "PWR", "I/O", "NC"…). */
  type: z.string().default(""),
  description: z.string().default(""),
  ref: DsRef.optional(),
  by: DsBy,
  checked: DsChecked.optional(),
});
export type DsPinRow = z.infer<typeof DsPinRow>;

export const DsCharRow = z.object({
  id: z.string(),
  parameter: z.string(),
  symbol: z.string().default(""),
  conditions: z.string().default(""),
  min: z.string().default(""),
  typ: z.string().default(""),
  max: z.string().default(""),
  unit: z.string().default(""),
  ref: DsRef.optional(),
  by: DsBy,
  checked: DsChecked.optional(),
});
export type DsCharRow = z.infer<typeof DsCharRow>;

const Axis = z.object({ name: z.string(), unit: z.string().default(""), log: z.boolean().default(false) });
/** Two points on an axis whose values are known: page position → value. */
const AxisCal = z.object({ a: z.object({ at: z.number(), value: z.number() }), b: z.object({ at: z.number(), value: z.number() }) });

/** Points read off a figure (a person clicks them in the PDF tab, or an agent reads them). */
export const DsFigure = z.object({
  id: z.string(),
  title: z.string(),
  /** What the curve is, for checks (e.g. "vf-if", "dropout-iout", "gain-frequency"); see figureQuantities. */
  quantity: z.string().optional(),
  page: z.number().int().min(1),
  x: Axis,
  y: Axis,
  /** Page x → axis value, page y → axis value (absent when values were typed in directly). */
  calibration: z.object({ x: AxisCal, y: AxisCal }).optional(),
  /** Conditions printed with the figure ("VIN = 5 V, TA = 25 °C"). */
  conditions: z.string().default(""),
  points: z.array(z.object({ x: z.number(), y: z.number(), ref: DsRef.optional() })).default([]),
  by: DsBy,
  checked: DsChecked.optional(),
});
export type DsFigure = z.infer<typeof DsFigure>;

export const DsEdit = z.object({
  at: z.string(),
  by: z.string(),
  origin: z.enum(["human", "ai"]),
  /** "pins/p3.name", "characteristics/c7.typ", "figures/f1", "partClass"… */
  target: z.string(),
  was: z.unknown().optional(),
  now: z.unknown().optional(),
});
export type DsEdit = z.infer<typeof DsEdit>;

/** One dimension of a package drawing as printed (mm): "b 0.30 – 0.50" (D0242). */
export const DsDimRow = z.object({
  id: z.string(),
  symbol: z.string(),
  min: z.string().default(""),
  nom: z.string().default(""),
  max: z.string().default(""),
  ref: DsRef.optional(),
  by: DsBy,
  checked: DsChecked.optional(),
});
export type DsDimRow = z.infer<typeof DsDimRow>;

/** One number of the datasheet's recommended land pattern (C, X, Y, G, Z; X2/Y2 the exposed pad). */
export const DsLandRow = z.object({ id: z.string(), symbol: z.string(), value: z.string(), ref: DsRef.optional(), by: DsBy, checked: DsChecked.optional() });
export type DsLandRow = z.infer<typeof DsLandRow>;

/** A package drawing: its dimensions, an optional land pattern, and how the leads sit (guessed from the package name unless set). */
export const DsDrawing = z.object({
  id: z.string(),
  package: z.string(),
  page: z.number().int().min(1).optional(),
  title: z.string().default(""),
  unit: z.enum(["mm", "inch"]).default("mm"),
  layout: z.object({ family: z.enum(["chip", "gullwing", "flat-lead", "no-lead"]), rows: z.number().int().min(1), cols: z.number().int().min(0), omit: z.array(z.number().int()), ep: z.boolean(), tab: z.boolean() }).partial().optional(),
  density: z.enum(["least", "nominal", "most"]).optional(),
  dims: z.array(DsDimRow).default([]),
  land: z.array(DsLandRow).default([]),
  ref: DsRef.optional(),
  by: DsBy,
});
export type DsDrawing = z.infer<typeof DsDrawing>;

/** An older revision of the datasheet this reading was made from (D0245): kept when a newer one is read. */
export const DsRevision = z.object({
  revision: z.string().optional(),
  date: z.string().optional(),
  name: z.string(),
  file: z.string().optional(),
  url: z.string().optional(),
  hash: z.string(),
  pages: z.number().int(),
  /** When the newer one replaced it, by whom, and the rows that changed ("characteristics/c5.typ", "drawings/d1/E1.max"). */
  replacedAt: z.string(),
  replacedBy: z.string(),
  changed: z.array(z.string()).default([]),
});
export type DsRevision = z.infer<typeof DsRevision>;

/** A row the datasheet gets wrong, with the evidence and the correction (D0245). */
export const DsDispute = z.object({
  id: z.string(),
  /** "pins/p3.name", "characteristics/c5.typ", "drawings/d1/E1.max", "drawings/d1/land/X". */
  target: z.string(),
  claim: z.string(),
  evidence: z.object({ kind: z.enum(["revision", "errata", "measurement", "other"]), text: z.string(), source: z.string().optional(), ref: DsRef.optional() }),
  /** The value it should have. */
  correction: z.string().optional(),
  /** The value the datasheet printed (filled in when the dispute is made). */
  printed: z.string().optional(),
  by: DsBy,
  at: z.string(),
  status: z.enum(["open", "accepted", "rejected"]).default("open"),
  decided: z.object({ by: z.string(), at: z.string(), note: z.string().optional() }).optional(),
  /** A later revision prints the correction (read with newRevision). */
  fixedIn: z.string().optional(),
});
export type DsDispute = z.infer<typeof DsDispute>;

export const DsPartClass = z.enum(["ldo", "opamp", "diode", "other"]);
export type DsPartClass = z.infer<typeof DsPartClass>;

/** What was read from one datasheet: kept per part number (`common/datasheets/<slug>/<slug>.datasheet.json`). */
export const DatasheetDoc = z.looseObject({
  id: z.string(),
  kind: z.literal(DATASHEET_KIND),
  title: z.string(),
  datasheetSchemaVersion: z.literal(DATASHEET_SCHEMA_VERSION),
  part: z.object({ mpn: z.string().min(1), manufacturer: z.string().optional(), description: z.string().optional() }),
  /** The PDF: a design file, a URL or a file name; its hash says whether a reading belongs to this PDF. */
  source: z.object({
    name: z.string(), file: z.string().optional(), url: z.string().optional(), pages: z.number().int(), hash: z.string(), revision: z.string().optional(), date: z.string().optional(), literature: z.string().optional(),
    /** The workspace's copy of the PDF (v3, D0387: Ben, 2026-11-28, "Yes, keep a copy"), workspace-relative, and the bytes' SHA-256. */
    kept: z.string().optional(),
    sha256: z.string().optional(),
  }),
  partClass: DsPartClass.default("other"),
  packages: z.array(z.string()).default([]),
  pins: z.array(DsPinRow).default([]),
  characteristics: z.array(DsCharRow).default([]),
  figures: z.array(DsFigure).default([]),
  drawings: z.array(DsDrawing).default([]),
  revisions: z.array(DsRevision).default([]),
  disputes: z.array(DsDispute).default([]),
  /** How the tables were found, and what plain code couldn't read. */
  extraction: z.object({
    method: z.string(),
    at: z.string(),
    tables: z.array(z.object({ kind: z.enum(["pins", "characteristics"]), pages: z.array(z.number()), header: z.array(z.string()), rows: z.number(), ref: DsRef })).default([]),
    notes: z.array(z.string()).default([]),
  }),
  edits: z.array(DsEdit).default([]),
  provenance: z.record(z.string(), z.unknown()).optional(),
});
export type DatasheetDoc = z.infer<typeof DatasheetDoc>;

/**
 * A stored reading at any schema version → the current one (D0013). 1 → 2 adds
 * package drawings, revisions and disputes (empty: version 1 didn't read
 * drawings; reading the PDF again with replace fills them). 2 → 3 adds the
 * optional kept copy (D0387).
 */
export function migrateDatasheet(raw: unknown): DatasheetDoc {
  const r = { ...(raw as Record<string, unknown>) };
  const v = Number(r["datasheetSchemaVersion"] ?? 1);
  if (v > DATASHEET_SCHEMA_VERSION) throw new Error(`Datasheet reading schema ${v} is newer than this Zhinü (${DATASHEET_SCHEMA_VERSION})`);
  if (v < 2) {
    r["drawings"] ??= [];
    r["revisions"] ??= [];
    r["disputes"] ??= [];
    const ex = { ...(r["extraction"] as Record<string, unknown>) };
    ex["notes"] = [...((ex["notes"] as string[] | undefined) ?? []), "Read before package drawings were read (schema 1): read the PDF again to get its drawings."];
    r["extraction"] = ex;
    r["datasheetSchemaVersion"] = 2;
  }
  // 2 → 3 (D0387): no copy kept yet (the next read of the PDF keeps one).
  if (Number(r["datasheetSchemaVersion"]) < 3) r["datasheetSchemaVersion"] = 3;
  return DatasheetDoc.parse(r);
}

/** "Revision B, 2026-06-02", "Rev. C", "SLVS123B – JUNE 2026", "REVISED MARCH 2025" on page 1 (FITTED to makers' footers and title blocks). */
export function readRevision(items: PdfTextItem[]): { revision?: string; date?: string; literature?: string } {
  const text = linesOf(items.filter((i) => i.page === 1)).map((l) => cellsOf(l).map((c) => c.text).join(" ")).join("\n");
  // TI and others: a literature number whose letter is the revision ("SBVS235C – OCTOBER 2014 – REVISED JULY 2019").
  const lit = text.match(/\b(S[A-Z]{3}\d{3,4})([A-Z])?\s*[–-]\s*[A-Z]+\s+\d{4}(?:\s*[–-]\s*REVISED\s+([A-Z]+\s+\d{4}))?/);
  if (lit) return { revision: lit[2] ?? "original", ...(lit[3] ? { date: lit[3] } : {}), literature: lit[1]! };
  const rev = text.match(/\b(?:Revision|Rev\.?)\s*([A-Z]{1,2}|\d+(?:\.\d+)?)\b/i)?.[1];
  const date = text.match(/\b(\d{4}-\d{2}-\d{2})\b/)?.[1] ?? text.match(/\b(?:revised\s+)?((?:JANUARY|FEBRUARY|MARCH|APRIL|MAY|JUNE|JULY|AUGUST|SEPTEMBER|OCTOBER|NOVEMBER|DECEMBER)\s+\d{4})\b/i)?.[1];
  return { ...(rev ? { revision: rev.toUpperCase() } : {}), ...(date ? { date } : {}) };
}

// ---------- 1. Lines and cells ----------

export interface DsLine {
  page: number;
  y: number;
  h: number;
  items: PdfTextItem[];
}
export interface DsTextCell {
  text: string;
  x: number;
  w: number;
  y: number;
  h: number;
  page: number;
}

/** Text items → lines: items whose vertical centres are within half a line of each other, left to right. */
export function linesOf(items: PdfTextItem[]): DsLine[] {
  const live = items.filter((i) => i.str.trim() && i.h > 0).sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x);
  const out: DsLine[] = [];
  for (const it of live) {
    const c = it.y + it.h / 2;
    // The latest lines on this page first (items come sorted by y, so the match is near the end).
    let hit: DsLine | undefined;
    for (let i = out.length - 1; i >= 0 && out[i]!.page === it.page; i--) {
      const l = out[i]!;
      if (Math.abs(l.y + l.h / 2 - c) < 0.45 * Math.max(l.h, it.h)) {
        hit = l;
        break;
      }
      if (l.y + l.h < it.y - 2 * it.h) break;
    }
    if (hit) {
      hit.items.push(it);
      const top = Math.min(hit.y, it.y), bottom = Math.max(hit.y + hit.h, it.y + it.h);
      hit.y = top;
      hit.h = bottom - top;
    } else out.push({ page: it.page, y: it.y, h: it.h, items: [it] });
  }
  for (const l of out) l.items.sort((a, b) => a.x - b.x);
  return out.sort((a, b) => a.page - b.page || a.y - b.y);
}

/** A line's cells: items closer than about a space are one cell. */
export function cellsOf(line: DsLine): DsTextCell[] {
  const out: DsTextCell[] = [];
  for (const it of line.items) {
    const last = out[out.length - 1];
    const gap = last ? it.x - (last.x + last.w) : Infinity;
    if (last && gap < 0.55 * it.h) {
      last.text += gap > 0.12 * it.h && !last.text.endsWith(" ") && !it.str.startsWith(" ") ? ` ${it.str}` : it.str;
      last.w = it.x + it.w - last.x;
    } else out.push({ text: it.str, x: it.x, w: it.w, y: line.y, h: line.h, page: line.page });
  }
  for (const c of out) c.text = c.text.replace(/\s+/g, " ").trim();
  return out.filter((c) => c.text);
}

// ---------- 2. Headers ----------

/** Package names as datasheets print them (with a pin count when they have one). */
export const PACKAGE_RE = /\b(SOT-?23(?:-\d+)?|SOT-?223(?:-\d+)?|SOT-?89(?:-\d+)?|SOT-?363|SOT-?563|SC-?70(?:-\d+)?|SC-?88A?|SOIC-?\d*|SO-?\d+|MSOP-?\d*|VSSOP-?\d*|TSSOP-?\d*|SSOP-?\d*|TSOT-?23(?:-\d+)?|[UVWXT]?DFN-?\d*|[WUVX]?SON-?\d*|[UVW]?QFN-?\d*|LGA-?\d*|BGA-?\d*|P?DIP-?\d*|TO-?\d+(?:-\d+)?|D2?PAK|SOD-?\d+|SMA|SMB|SMC|(?:Mini)?MELF|DO-?\d+(?:-\w+)?|WCSP-?\d*|DSBGA-?\d*|LLP-?\d*|SC-?59|SC-?74A?)\b/i;

type PinRole = "name" | "number" | "type" | "description" | "pin-group";
type CharRole = "parameter" | "symbol" | "conditions" | "min" | "typ" | "max" | "unit";

function pinRole(text: string): PinRole | undefined {
  const t = text.toLowerCase().replace(/[.:]/g, "").trim();
  if (PACKAGE_RE.test(text)) return "number";
  if (/^(pin )?(no|number|num|#)$|^pin ?(no|number|#)$|^(pin )?(no|number)\b.*$|^ball$|^pad$/.test(t)) return "number";
  if (/^(pin |signal |terminal )?name$|^signal$|^mnemonic$/.test(t)) return "name";
  if (/^(pin )?(type|i\/o|io|dir(ection)?)( \(\d\))?$|^type\(\d\)$/.test(t)) return "type";
  if (/^(description|function|pin function|pin description)$/.test(t)) return "description";
  if (/^(pin|pins|terminal|pin number|package)$/.test(t)) return "pin-group";
  return undefined;
}

function charRole(text: string): CharRole | undefined {
  const t = text.toLowerCase().replace(/[.:]/g, "").trim();
  if (/^(parameter|characteristic|characteristics|description)s?$/.test(t)) return "parameter";
  if (/^(symbol|sym)$/.test(t)) return "symbol";
  if (/^((test )?conditions?|test condition)$/.test(t)) return "conditions";
  if (/^min(imum)?$/.test(t)) return "min";
  if (/^typ(ical)?$/.test(t)) return "typ";
  if (/^max(imum)?$/.test(t)) return "max";
  if (/^units?$/.test(t)) return "unit";
  return undefined;
}

interface Column<R> {
  role: R;
  text: string;
  x: number;
  w: number;
  lo: number;
  hi: number;
}

interface Header<R> {
  kind: "pins" | "characteristics";
  line: DsLine;
  top: number;
  cols: Column<R>[];
}

/** Columns from header cells: each runs from the midpoint with its left neighbour to the midpoint with its right one. */
function columns<R>(cells: { role: R; text: string; x: number; w: number }[]): Column<R>[] {
  const s = [...cells].sort((a, b) => a.x - b.x);
  return s.map((c, i) => ({
    ...c,
    lo: i === 0 ? -Infinity : (s[i - 1]!.x + s[i - 1]!.w + c.x) / 2,
    hi: i === s.length - 1 ? Infinity : (c.x + c.w + s[i + 1]!.x) / 2,
  }));
}

function findHeader(lines: DsLine[], i: number): Header<PinRole | CharRole> | undefined {
  const line = lines[i]!;
  const cells = cellsOf(line);
  if (cells.length < 2) return undefined;
  // Characteristics: a parameter column and at least one of min / typ / max.
  const cr = cells.map((c) => charRole(c.text));
  if (cr.filter(Boolean).length >= 3 && cr.includes("parameter") && (cr.includes("min") || cr.includes("typ") || cr.includes("max"))) {
    const cols = columns(cells.flatMap((c, k) => (cr[k] ? [{ role: cr[k]!, text: c.text, x: c.x, w: c.w }] : [])));
    return { kind: "characteristics", line, top: line.y, cols };
  }
  // Pins: a name column and a number column (a package name, "No.", "Pin #"), maybe under a line that groups them.
  // Makers' package codes (TI's DBV, DQN) are number columns when "NO." sits over them, a line or two up (FITTED to TI).
  const near = (k: number) => (i - k >= 0 && lines[i - k]!.page === line.page && line.y - (lines[i - k]!.y + lines[i - k]!.h) < (1.6 + 1.4 * (k - 1)) * line.h ? lines[i - k] : undefined);
  const noAbove = [near(1), near(2)].some((l) => l && cellsOf(l).some((c) => /^no\.?$|^number$/i.test(c.text)));
  const codeCol = (t: string) => noAbove && /^[A-Z][A-Z0-9]{1,3}$/.test(t) && !pinRole(t) && !/^(I\/O|IO|NC)$/.test(t);
  let pr = cells.map((c) => (codeCol(c.text) ? "number" as const : pinRole(c.text)));
  if (pr.filter(Boolean).length < 2 || pr.filter((r) => r === undefined).length > 1) return undefined;
  const prev = near(1);
  const sup = prev ? cellsOf(prev) : [];
  // A header split over two lines (TYPE | DESCRIPTION above NAME | NO., the shorter cells set lower, TI): one header.
  const splitAbove = sup.length > 0 && sup.every((c) => pinRole(c.text) === "type" || pinRole(c.text) === "description") && sup.every((c) => !cells.some((d) => d.x < c.x + c.w && c.x < d.x + d.w));
  if (splitAbove) {
    cells.push(...sup);
    cells.sort((a, b) => a.x - b.x);
    pr = cells.map((c) => (codeCol(c.text) ? "number" as const : pinRole(c.text)));
  }
  const supUseful = !splitAbove && sup.length > 0 && sup.every((c) => pinRole(c.text) === "pin-group" || PACKAGE_RE.test(c.text) || pinRole(c.text) === "number");
  const named = cells.map((c, k) => {
    // A super-header's package name over a "NO." column names that column.
    const over = supUseful ? sup.find((s) => s.x < c.x + c.w && c.x < s.x + s.w && PACKAGE_RE.test(s.text)) : undefined;
    const text = over && pr[k] === "number" && !PACKAGE_RE.test(c.text) ? `${over.text.match(PACKAGE_RE)![0]} ${c.text}` : c.text;
    return { ...c, text };
  });
  // "PIN" alone over "NAME | NO." is a group; "PIN" as its own column next to "NAME" is the number column.
  pr = named.map((c) => {
    const r = codeCol(c.text) ? "number" : pinRole(c.text);
    return r === "pin-group" ? "number" : r;
  });
  if (!pr.includes("name") || !pr.includes("number")) return undefined;
  const cols = columns(named.flatMap((c, k) => (pr[k] ? [{ role: pr[k]!, text: c.text, x: c.x, w: c.w }] : [])));
  return { kind: "pins", line, top: (supUseful || splitAbove) && prev ? prev.y : line.y, cols };
}

// ---------- 3./4. Rows ----------

interface RawRow {
  cells: Map<number, DsTextCell[]>;
  line: DsLine;
}

function colOf(cols: Column<unknown>[], c: DsTextCell): number {
  const centre = c.x + c.w / 2;
  // A long cell (a description) by where it starts, a short one by its centre.
  const at = c.w > 3 * c.h && cols.length ? c.x + c.h : centre;
  const k = cols.findIndex((col) => at >= col.lo && at < col.hi);
  return k < 0 ? cols.length - 1 : k;
}

/** Rows of a table: lines under the header until a gap, another header or the end of the page. */
function rowsUnder(lines: DsLine[], start: number, h: Header<unknown>): { rows: RawRow[]; end: number } {
  const rows: RawRow[] = [];
  let prevBottom = h.line.y + h.line.h;
  const lh = h.line.h;
  let j = start + 1;
  for (; j < lines.length; j++) {
    const l = lines[j]!;
    if (l.page !== h.line.page) break;
    const gap = l.y - prevBottom;
    if (gap > Math.max(2.6 * lh, 14)) break;
    if (findHeader(lines, j)) break;
    const cells = cellsOf(l);
    // A heading spanning the table (bold section title, "NOTES:", a figure caption) ends it.
    if (cells.length === 1 && /^(notes?|figure|table|\d+(\.\d+)*\s+[A-Z])/i.test(cells[0]!.text) && rows.length) break;
    const m = new Map<number, DsTextCell[]>();
    for (const c of cells) {
      const k = colOf(h.cols as Column<unknown>[], c);
      m.set(k, [...(m.get(k) ?? []), c]);
    }
    rows.push({ cells: m, line: l });
    prevBottom = l.y + l.h;
  }
  return { rows, end: j };
}

const textAt = (r: RawRow, k: number) => (r.cells.get(k) ?? []).map((c) => c.text).join(" ").trim();
const boxOf = (rows: RawRow[]): DsRef => {
  const cs = rows.flatMap((r) => [...r.cells.values()].flat());
  const x0 = Math.min(...cs.map((c) => c.x)), y0 = Math.min(...cs.map((c) => c.y));
  const x1 = Math.max(...cs.map((c) => c.x + c.w)), y1 = Math.max(...cs.map((c) => c.y + c.h));
  return { page: rows[0]!.line.page, x: round(x0), y: round(y0), w: round(x1 - x0), h: round(y1 - y0) };
};
const round = (n: number) => Math.round(n * 100) / 100;
const join = (a: string, b: string) => (a && b ? `${a} ${b}` : a || b);

export interface ReadTable {
  kind: "pins" | "characteristics";
  pages: number[];
  header: string[];
  rows: number;
  ref: DsRef;
}

export interface DatasheetReading {
  packages: string[];
  pins: Omit<DsPinRow, "by">[];
  characteristics: Omit<DsCharRow, "by">[];
  tables: ReadTable[];
  notes: string[];
}

/** Read the pin table(s) and electrical characteristics from a PDF's text items. */
export function readTables(items: PdfTextItem[]): DatasheetReading {
  const lines = linesOf(items);
  const found: { h: Header<PinRole | CharRole>; rows: RawRow[] }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const h = findHeader(lines, i);
    if (!h) continue;
    const { rows, end } = rowsUnder(lines, i, h);
    // Continued on the next page: the same header again.
    const prev = found[found.length - 1];
    if (prev && prev.h.kind === h.kind && sameHeader(prev.h, h) && h.line.page === prev.rows.at(-1)?.line.page! + 1) prev.rows.push(...rows);
    else found.push({ h, rows });
    i = end - 1;
  }
  const out: DatasheetReading = { packages: [], pins: [], characteristics: [], tables: [], notes: [] };
  let pinN = 0, charN = 0;
  for (const { h, rows } of found) {
    if (!rows.length) continue;
    const pages = [...new Set(rows.map((r) => r.line.page))];
    const before = h.kind === "pins" ? out.pins.length : out.characteristics.length;
    const table: ReadTable = { kind: h.kind, pages, header: h.cols.map((c) => c.text), rows: 0, ref: boxOf(rows) };
    out.tables.push(table);
    if (h.kind === "pins") {
      const cols = h.cols as Column<PinRole>[];
      const numCols = cols.map((c, k) => [c, k] as const).filter(([c]) => c.role === "number");
      // One number column with no package in its header: a package named on the table's page ("Package: SOIC-8 (D)").
      const onPage = numCols.length === 1 && !PACKAGE_RE.test(numCols[0]![0].text) ? lines.filter((l) => pages.includes(l.page)).map((l) => cellsOf(l).map((c) => c.text).join(" ").match(PACKAGE_RE)?.[0]).find(Boolean) : undefined;
      if (onPage) out.notes.push(`The pin table's number column names no package; using ${onPage.toUpperCase()}, named on page ${pages[0]}.`);
      const pkgName = (c: Column<PinRole>) => c.text.match(PACKAGE_RE)?.[0]?.toUpperCase() ?? designatorPackage(lines, pages, c.text) ?? (numCols.length === 1 ? onPagePackage(lines, pages, onPage) ?? "default" : c.text);
      for (const [c] of numCols) if (!out.packages.includes(pkgName(c))) out.packages.push(pkgName(c));
      const k = (role: PinRole) => cols.findIndex((c) => c.role === role);
      let cur: (Omit<DsPinRow, "by"> & { raw: RawRow[] }) | undefined;
      const flush = () => {
        if (cur) out.pins.push({ id: cur.id, name: cur.name, numbers: cur.numbers, type: cur.type, description: cur.description, ref: boxOf(cur.raw) });
      };
      for (const r of rows) {
        const name = k("name") >= 0 ? textAt(r, k("name")) : "";
        const nums = Object.fromEntries(numCols.map(([c, kk]) => [pkgName(c), textAt(r, kk)]).filter(([, v]) => v));
        const type = k("type") >= 0 ? textAt(r, k("type")) : "";
        const desc = k("description") >= 0 ? textAt(r, k("description")) : "";
        if (!name && !Object.keys(nums).length) {
          // A wrapped description (or type) belongs to the row above.
          if (cur) {
            cur.description = join(cur.description, desc);
            cur.type = join(cur.type, type);
            cur.raw.push(r);
          }
          continue;
        }
        flush();
        cur = { id: `p${++pinN}`, name, numbers: nums, type, description: desc, raw: [r] };
      }
      flush();
      table.rows = out.pins.length - before;
    } else {
      const cols = h.cols as Column<CharRole>[];
      const k = (role: CharRole) => cols.findIndex((c) => c.role === role);
      const get = (r: RawRow, role: CharRole) => (k(role) >= 0 ? textAt(r, k(role)) : "");
      let cur: (Omit<DsCharRow, "by"> & { raw: RawRow[] }) | undefined;
      const flush = () => {
        if (cur && (cur.min || cur.typ || cur.max)) out.characteristics.push({ id: cur.id, parameter: cur.parameter, symbol: cur.symbol, conditions: cur.conditions, min: cur.min, typ: cur.typ, max: cur.max, unit: cur.unit, ref: boxOf(cur.raw) });
      };
      for (const r of rows) {
        const v = { parameter: get(r, "parameter"), symbol: get(r, "symbol"), conditions: get(r, "conditions"), min: get(r, "min"), typ: get(r, "typ"), max: get(r, "max"), unit: get(r, "unit") };
        const hasValues = !!(v.min || v.typ || v.max);
        // Wrapped text: a line with no values whose parameter starts in lower case ("ratio", "amplifier") or follows a dangling word.
        if (!hasValues && cur && !v.symbol && (/^[a-z(]/.test(v.parameter) || (!v.parameter && !!v.conditions && !!(cur.min || cur.typ || cur.max)) || /\b(per|of|and|to|vs\.?|-)$/i.test(cur.parameter))) {
          cur.parameter = join(cur.parameter, v.parameter);
          cur.conditions = join(cur.conditions, v.conditions);
          cur.raw.push(r);
          continue;
        }
        if (!hasValues) {
          // A parameter with its values on the next line, or text wrapped from the row above.
          if (cur && !(cur.min || cur.typ || cur.max)) {
            cur.parameter = join(cur.parameter, v.parameter);
            cur.symbol = join(cur.symbol, v.symbol);
            cur.conditions = join(cur.conditions, v.conditions);
            cur.raw.push(r);
          } else if (cur && !v.parameter && v.conditions) {
            cur.conditions = join(cur.conditions, v.conditions);
            cur.raw.push(r);
          } else if (v.parameter) {
            flush();
            cur = { id: `c${++charN}`, ...v, raw: [r] };
          } else if (cur) {
            cur.parameter = join(cur.parameter, v.parameter);
            cur.raw.push(r);
          }
          continue;
        }
        if (cur && !(cur.min || cur.typ || cur.max)) {
          // The parameter's first values.
          cur.parameter = join(cur.parameter, v.parameter);
          cur.symbol = join(cur.symbol, v.symbol);
          cur.conditions = join(cur.conditions, v.conditions);
          Object.assign(cur, { min: v.min, typ: v.typ, max: v.max, unit: v.unit || cur.unit });
          cur.raw.push(r);
          continue;
        }
        const inherit = !v.parameter && cur;
        flush();
        cur = {
          id: `c${++charN}`,
          parameter: v.parameter || (inherit ? cur!.parameter : ""),
          symbol: v.symbol || (inherit && !v.parameter ? cur!.symbol : ""),
          conditions: v.conditions,
          min: v.min,
          typ: v.typ,
          max: v.max,
          unit: v.unit || (inherit ? cur!.unit : ""),
          raw: [r],
        };
      }
      flush();
      table.rows = out.characteristics.length - before;
    }
  }
  if (!out.tables.some((t) => t.kind === "pins")) out.notes.push("No pin table found by plain code: enter the pins by hand, or ask an agent to read the page.");
  if (!out.tables.some((t) => t.kind === "characteristics")) out.notes.push("No electrical characteristics table found by plain code.");
  return out;
}

/** "5-Pin SOT-23" → SOT-23-5, "24-PIN VQFN" → VQFN-24 (the pin count joins a family name that has none). */
export function packageWithPins(text: string): string | undefined {
  const m = text.match(/\b(\d{1,3})-?\s*pins?\s+([A-Z0-9][\w-]*[A-Z0-9])/i) ?? text.match(/\b([A-Z][\w-]*[A-Z0-9])\s*\((\d{1,3})\)/i);
  if (!m) return undefined;
  const [n, fam] = /^\d/.test(m[1]!) ? [m[1]!, m[2]!] : [m[2]!, m[1]!];
  const f = fam.toUpperCase();
  if (!PACKAGE_RE.test(f) && !/SON|QFN|DFN|SOT|SOP|QFP/.test(f)) return undefined;
  return /-\d+$/.test(f) && !/^SOT-?23$/.test(f) && !/^SOT-?223$/.test(f) ? f : `${f}-${n}`;
}

/** The package on the table's page in its fullest form ("24-PIN VQFN" → VQFN-24), else the bare name. */
function onPagePackage(lines: DsLine[], pages: number[], bare: string | undefined): string | undefined {
  if (!bare) return undefined;
  for (const l of lines.filter((x) => pages.includes(x.page))) {
    const t = cellsOf(l).map((c) => c.text).join(" ");
    if (t.toUpperCase().includes(bare.toUpperCase())) {
      const full = packageWithPins(t);
      if (full) return full;
    }
  }
  return bare.toUpperCase();
}

/** A maker's package code (TI: "DBV") → the package it names on the page ("DBV Package" over "5-Pin SOT-23" → SOT-23-5). */
function designatorPackage(lines: DsLine[], pages: number[], code: string): string | undefined {
  if (!/^[A-Z][A-Z0-9]{1,3}$/.test(code)) return undefined;
  const ls = lines.filter((x) => pages.includes(x.page));
  for (let k = 0; k < ls.length; k++) {
    const cell = cellsOf(ls[k]!).find((c) => new RegExp(`^${code}\\s+package$`, "i").test(c.text));
    if (!cell) continue;
    for (const l of ls.slice(k + 1, k + 3)) {
      const under = cellsOf(l).find((c) => c.x < cell.x + cell.w + 20 && cell.x < c.x + c.w + 20);
      const full = under && (packageWithPins(under.text) ?? under.text.match(PACKAGE_RE)?.[0]?.toUpperCase());
      if (full) return full;
    }
  }
  return undefined;
}

function sameHeader(a: Header<unknown>, b: Header<unknown>) {
  const t = (h: Header<unknown>) => h.cols.map((c) => c.text.toLowerCase()).join("|");
  return t(a) === t(b);
}

/** First lines of page 1, for the part number and what kind of part it is. */
export function titleLines(items: PdfTextItem[], n = 12): string[] {
  return linesOf(items.filter((i) => i.page === 1)).slice(0, n).map((l) => cellsOf(l).map((c) => c.text).join(" "));
}

/** What kind of part, from the title and the pins: decides which checks a model gets (D0136). */
export function guessPartClass(title: string, pins: Pick<DsPinRow, "name">[]): DsPartClass {
  const t = title.toLowerCase();
  const names = pins.map((p) => p.name.toUpperCase());
  if (/low[- ]?dropout|\bldo\b|linear regulator|voltage regulator/.test(t)) return "ldo";
  if (/operational amplifier|op[- ]?amps?\b|\bamplifiers?\b/.test(t)) return "opamp";
  if (/\bdiodes?\b|rectifier|schottky|zener/.test(t)) return "diode";
  if (names.some((n) => /^(VIN|IN|VI)$/.test(n)) && names.some((n) => /^(VOUT|OUT|VO)$/.test(n)) && names.some((n) => /GND/.test(n))) return "ldo";
  if (names.some((n) => /IN[+-]|[+-]IN/.test(n))) return "opamp";
  return "other";
}

/** A new reading of a PDF, as a document to store. */
export function datasheetDoc(opts: {
  mpn: string;
  manufacturer?: string;
  source: { name: string; file?: string; url?: string; pages: number };
  items: PdfTextItem[];
  by: DsBy;
  at?: string;
}): DatasheetDoc {
  const r = readTables(opts.items);
  const drawings = readPackageDrawings(opts.items);
  const rev = readRevision(opts.items);
  const tl = titleLines(opts.items);
  const title = tl.join(" ");
  // The part's description: the first title line that is words, not the part number.
  const description = tl.find((l) => !l.includes(opts.mpn) && l.split(/\s+/).length >= 3) ?? tl[0] ?? "";
  const slug = datasheetSlug(opts.mpn);
  const at = opts.at ?? new Date().toISOString();
  return DatasheetDoc.parse({
    id: `datasheet:${slug}`,
    kind: DATASHEET_KIND,
    title: `Datasheet reading: ${opts.mpn}`,
    datasheetSchemaVersion: DATASHEET_SCHEMA_VERSION,
    part: { mpn: opts.mpn, ...(opts.manufacturer ? { manufacturer: opts.manufacturer } : {}), description: description.slice(0, 160) },
    source: { ...opts.source, hash: itemsHash(opts.items), ...rev },
    partClass: guessPartClass(title, r.pins),
    packages: r.packages,
    pins: r.pins.map((p) => ({ ...p, by: { ...opts.by, at } })),
    characteristics: r.characteristics.map((c) => ({ ...c, by: { ...opts.by, at } })),
    figures: [],
    drawings: drawings.map((d, k) => ({
      id: `d${k + 1}`, package: d.package || r.packages[0] || "", page: d.page, title: d.title, unit: d.unit, ref: d.ref, by: { ...opts.by, at },
      dims: d.dims.map((x) => ({ id: `d${k + 1}.${x.symbol}`, symbol: x.symbol, min: x.min ?? "", nom: x.nom ?? "", max: x.max ?? "", ref: x.ref, by: { ...opts.by, at } })),
      land: d.land.map((x) => ({ id: `d${k + 1}.land.${x.symbol}`, symbol: x.symbol, value: x.value, ref: x.ref, by: { ...opts.by, at } })),
    })),
    revisions: [],
    disputes: [],
    extraction: { method: "pdf-text: pdf.js text positions, plain code (D0135, D0242)", at, tables: r.tables, notes: [...r.notes, ...(drawings.length ? [] : ["No package drawing table found by plain code: enter its dimensions by hand (or an agent that can see the page), to generate a footprint."])] },
    edits: [],
    aliases: [opts.mpn],
  });
}

export const datasheetSlug = (mpn: string) => mpn.trim().replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._]+/, "").slice(0, 80) || "part";
export const itemsHash = (items: PdfTextItem[]) => fnv1a64(items.map((i) => `${i.page}|${i.str}|${Math.round(i.x)}|${Math.round(i.y)}`).join("\n"));

/** A guess at the part number: the first word on page 1 that looks like one (letters and digits, 4+ characters). */
export function guessMpn(items: PdfTextItem[]): string | undefined {
  for (const l of titleLines(items, 6)) {
    const m = l.match(/\b([A-Z]{1,6}[-]?\d{2,}[A-Z0-9.-]*)\b/);
    if (m) return m[1];
  }
  return undefined;
}

// ---------- Editing (people and agents fix cells, add rows and figures) ----------

export const DatasheetOp = z.discriminatedUnion("op", [
  z.object({ op: z.literal("setPin"), id: z.string(), set: z.object({ name: z.string(), numbers: z.record(z.string(), z.string()), type: z.string(), description: z.string() }).partial() }),
  z.object({ op: z.literal("addPin"), row: z.object({ name: z.string(), numbers: z.record(z.string(), z.string()).default({}), type: z.string().default(""), description: z.string().default(""), ref: DsRef.optional() }) }),
  z.object({ op: z.literal("removePin"), id: z.string() }),
  z.object({ op: z.literal("setChar"), id: z.string(), set: z.object({ parameter: z.string(), symbol: z.string(), conditions: z.string(), min: z.string(), typ: z.string(), max: z.string(), unit: z.string() }).partial() }),
  z.object({ op: z.literal("addChar"), row: z.object({ parameter: z.string(), symbol: z.string().default(""), conditions: z.string().default(""), min: z.string().default(""), typ: z.string().default(""), max: z.string().default(""), unit: z.string().default(""), ref: DsRef.optional() }) }),
  z.object({ op: z.literal("removeChar"), id: z.string() }),
  z.object({ op: z.literal("setClass"), partClass: DsPartClass }),
  z.object({ op: z.literal("addPackage"), name: z.string().min(1) }),
  z.object({ op: z.literal("setPart"), mpn: z.string().min(1).optional(), manufacturer: z.string().optional() }),
  z.object({ op: z.literal("figure"), figure: DsFigure.omit({ id: true, by: true, points: true }).extend({ id: z.string().optional(), points: z.array(z.object({ x: z.number(), y: z.number(), ref: DsRef.optional() })).optional(), pagePoints: z.array(z.object({ x: z.number(), y: z.number() })).optional() }) }),
  z.object({ op: z.literal("removeFigure"), id: z.string() }),
  /** People only (D0016): this row was compared with the datasheet. */
  z.object({ op: z.literal("check"), id: z.string(), on: z.boolean().default(true) }),
  // Package drawings (D0242): a person or an agent enters what plain code couldn't read.
  z.object({ op: z.literal("addDrawing"), package: z.string().min(1), page: z.number().int().min(1).optional(), title: z.string().optional() }),
  z.object({ op: z.literal("setDrawing"), drawing: z.string(), set: z.object({ package: z.string(), layout: DsDrawing.shape.layout, density: DsDrawing.shape.density, unit: z.enum(["mm", "inch"]) }).partial() }),
  z.object({ op: z.literal("removeDrawing"), drawing: z.string() }),
  /** Set (or add) a dimension by its symbol. */
  z.object({ op: z.literal("setDim"), drawing: z.string(), symbol: z.string().min(1), set: z.object({ min: z.string(), nom: z.string(), max: z.string() }).partial(), ref: DsRef.optional() }),
  z.object({ op: z.literal("removeDim"), drawing: z.string(), symbol: z.string() }),
  /** Set (or add) a number of the recommended land pattern. */
  z.object({ op: z.literal("setLand"), drawing: z.string(), symbol: z.string().min(1), value: z.string(), ref: DsRef.optional() }),
  z.object({ op: z.literal("removeLand"), drawing: z.string(), symbol: z.string() }),
  /** The datasheet is wrong here (D0245): evidence and the correction. Anyone may raise one. */
  z.object({ op: z.literal("dispute"), target: z.string(), claim: z.string().min(1), evidence: DsDispute.shape.evidence, correction: z.string().optional() }),
  /** People only: accept (the correction replaces the printed value) or reject a dispute. */
  z.object({ op: z.literal("decideDispute"), id: z.string(), accept: z.boolean(), note: z.string().optional() }),
]);
export type DatasheetOp = z.input<typeof DatasheetOp>;

/** Apply edits to a reading. Every edit is logged with who, when, was and now; agents' edits are labelled ai. */
export function editDatasheet(doc: DatasheetDoc, ops: DatasheetOp[], who: { kind: "human" | "agent"; id: string }, at = new Date().toISOString()): DatasheetDoc {
  const d: DatasheetDoc = JSON.parse(JSON.stringify(doc));
  const by: DsBy = { kind: who.kind, id: who.id, at };
  const log = (target: string, was: unknown, now: unknown) => d.edits.push({ at, by: who.id, origin: who.kind === "human" ? "human" : "ai", target, ...(was !== undefined ? { was } : {}), ...(now !== undefined ? { now } : {}) });
  const nextId = (prefix: string, ids: string[]) => {
    let n = ids.length + 1;
    while (ids.includes(`${prefix}${n}`)) n++;
    return `${prefix}${n}`;
  };
  for (const raw of ops) {
    const op = DatasheetOp.parse(raw);
    switch (op.op) {
      case "setPin": {
        const p = d.pins.find((x) => x.id === op.id);
        if (!p) throw new Error(`No pin row ${op.id}`);
        for (const [k, v] of Object.entries(op.set)) {
          log(`pins/${p.id}.${k}`, (p as Record<string, unknown>)[k], v);
          (p as Record<string, unknown>)[k] = v;
        }
        p.by = by;
        delete p.checked;
        break;
      }
      case "addPin": {
        const id = nextId("p", d.pins.map((x) => x.id));
        d.pins.push(DsPinRow.parse({ ...op.row, id, by }));
        log(`pins/${id}`, undefined, op.row);
        break;
      }
      case "removePin": {
        const i = d.pins.findIndex((x) => x.id === op.id);
        if (i < 0) throw new Error(`No pin row ${op.id}`);
        log(`pins/${op.id}`, d.pins[i], undefined);
        d.pins.splice(i, 1);
        break;
      }
      case "setChar": {
        const c = d.characteristics.find((x) => x.id === op.id);
        if (!c) throw new Error(`No characteristics row ${op.id}`);
        for (const [k, v] of Object.entries(op.set)) {
          log(`characteristics/${c.id}.${k}`, (c as Record<string, unknown>)[k], v);
          (c as Record<string, unknown>)[k] = v;
        }
        c.by = by;
        delete c.checked;
        break;
      }
      case "addChar": {
        const id = nextId("c", d.characteristics.map((x) => x.id));
        d.characteristics.push(DsCharRow.parse({ ...op.row, id, by }));
        log(`characteristics/${id}`, undefined, op.row);
        break;
      }
      case "removeChar": {
        const i = d.characteristics.findIndex((x) => x.id === op.id);
        if (i < 0) throw new Error(`No characteristics row ${op.id}`);
        log(`characteristics/${op.id}`, d.characteristics[i], undefined);
        d.characteristics.splice(i, 1);
        break;
      }
      case "setClass":
        log("partClass", d.partClass, op.partClass);
        d.partClass = op.partClass;
        break;
      case "addPackage":
        if (!d.packages.includes(op.name)) {
          d.packages.push(op.name);
          log("packages", undefined, op.name);
        }
        break;
      case "setPart":
        log("part", { ...d.part }, { mpn: op.mpn, manufacturer: op.manufacturer });
        if (op.mpn) d.part.mpn = op.mpn;
        if (op.manufacturer !== undefined) d.part.manufacturer = op.manufacturer;
        break;
      case "figure": {
        const f = op.figure;
        const points = f.points ?? (f.pagePoints && f.calibration ? f.pagePoints.map((p) => ({ ...figureValue(f.calibration!, f.x.log, f.y.log, p), ref: { page: f.page, x: round(p.x - 2), y: round(p.y - 2), w: 4, h: 4 } })) : []);
        const id = f.id ?? nextId("f", d.figures.map((x) => x.id));
        const fig = DsFigure.parse({ ...f, id, points, by });
        const i = d.figures.findIndex((x) => x.id === id);
        log(`figures/${id}`, i >= 0 ? d.figures[i] : undefined, fig);
        if (i >= 0) d.figures[i] = fig;
        else d.figures.push(fig);
        break;
      }
      case "removeFigure": {
        const i = d.figures.findIndex((x) => x.id === op.id);
        if (i < 0) throw new Error(`No figure ${op.id}`);
        log(`figures/${op.id}`, d.figures[i], undefined);
        d.figures.splice(i, 1);
        break;
      }
      case "addDrawing": {
        const id = nextId("d", d.drawings.map((x) => x.id));
        d.drawings.push(DsDrawing.parse({ id, package: op.package, ...(op.page ? { page: op.page } : {}), title: op.title ?? "", by }));
        log(`drawings/${id}`, undefined, { package: op.package });
        break;
      }
      case "setDrawing": {
        const dr = drawingOf(d, op.drawing);
        for (const [k, v] of Object.entries(op.set)) {
          log(`drawings/${dr.id}.${k}`, (dr as Record<string, unknown>)[k], v);
          (dr as Record<string, unknown>)[k] = v;
        }
        dr.by = by;
        break;
      }
      case "removeDrawing": {
        const i = d.drawings.findIndex((x) => x.id === op.drawing);
        if (i < 0) throw new Error(`No drawing ${op.drawing}`);
        log(`drawings/${op.drawing}`, d.drawings[i], undefined);
        d.drawings.splice(i, 1);
        break;
      }
      case "setDim": {
        const dr = drawingOf(d, op.drawing);
        let row = dr.dims.find((x) => x.symbol === op.symbol);
        if (!row) {
          row = DsDimRow.parse({ id: `${dr.id}.${op.symbol}`, symbol: op.symbol, ...(op.ref ? { ref: op.ref } : {}), by });
          dr.dims.push(row);
          log(`dims/${row.id}`, undefined, op.set);
        }
        for (const [k, v] of Object.entries(op.set)) {
          log(`dims/${row.id}.${k}`, (row as Record<string, unknown>)[k], v);
          (row as Record<string, unknown>)[k] = v;
        }
        if (op.ref) row.ref = op.ref;
        row.by = by;
        delete row.checked;
        break;
      }
      case "removeDim": {
        const dr = drawingOf(d, op.drawing);
        const i = dr.dims.findIndex((x) => x.symbol === op.symbol);
        if (i < 0) throw new Error(`No dimension ${op.symbol} in ${dr.id}`);
        log(`dims/${dr.dims[i]!.id}`, dr.dims[i], undefined);
        dr.dims.splice(i, 1);
        break;
      }
      case "setLand": {
        const dr = drawingOf(d, op.drawing);
        let row = dr.land.find((x) => x.symbol === op.symbol);
        if (!row) {
          row = DsLandRow.parse({ id: `${dr.id}.land.${op.symbol}`, symbol: op.symbol, value: op.value, ...(op.ref ? { ref: op.ref } : {}), by });
          dr.land.push(row);
          log(`land/${row.id}`, undefined, op.value);
        } else {
          log(`land/${row.id}.value`, row.value, op.value);
          row.value = op.value;
          if (op.ref) row.ref = op.ref;
          row.by = by;
          delete row.checked;
        }
        break;
      }
      case "removeLand": {
        const dr = drawingOf(d, op.drawing);
        const i = dr.land.findIndex((x) => x.symbol === op.symbol);
        if (i < 0) throw new Error(`No land pattern number ${op.symbol} in ${dr.id}`);
        log(`land/${dr.land[i]!.id}`, dr.land[i], undefined);
        dr.land.splice(i, 1);
        break;
      }
      case "dispute": {
        const cell = cellOf(d, op.target);
        const id = nextId("x", d.disputes.map((x) => x.id));
        d.disputes.push(DsDispute.parse({ id, target: op.target, claim: op.claim, evidence: op.evidence, ...(op.correction !== undefined ? { correction: op.correction } : {}), printed: String(cell.get() ?? ""), by, at, status: "open" }));
        log(`disputes/${id}`, undefined, { target: op.target, claim: op.claim, correction: op.correction });
        break;
      }
      case "decideDispute": {
        if (who.kind !== "human") throw new Error("Only a person can accept or reject a dispute (D0016); an agent can raise one");
        const x = d.disputes.find((q) => q.id === op.id);
        if (!x) throw new Error(`No dispute ${op.id}`);
        x.status = op.accept ? "accepted" : "rejected";
        x.decided = { by: who.id, at, ...(op.note ? { note: op.note } : {}) };
        log(`disputes/${x.id}.status`, "open", x.status);
        if (op.accept && x.correction !== undefined) {
          const cell = cellOf(d, x.target);
          log(x.target, cell.get(), x.correction);
          cell.set(x.correction, by);
        }
        break;
      }
      case "check": {
        if (who.kind !== "human") throw new Error("Only a person can mark a row as checked against the datasheet (D0016)");
        const row: { checked?: { by: string; at: string } } | undefined = d.pins.find((x) => x.id === op.id) ?? d.characteristics.find((x) => x.id === op.id) ?? d.figures.find((x) => x.id === op.id)
          ?? d.drawings.flatMap((x) => [...x.dims, ...x.land]).find((x) => x.id === op.id);
        if (!row) throw new Error(`No row ${op.id}`);
        if (op.on) row.checked = { by: who.id, at };
        else delete row.checked;
        log(`${op.id}.checked`, undefined, op.on);
        break;
      }
    }
  }
  return d;
}

function drawingOf(d: DatasheetDoc, id: string): DsDrawing {
  const dr = d.drawings.find((x) => x.id === id || x.package.toLowerCase() === id.toLowerCase());
  if (!dr) throw new Error(`No package drawing ${id}${d.drawings.length ? ` (there are ${d.drawings.map((x) => `${x.id} ${x.package}`).join(", ")})` : ": add one first (addDrawing)"}`);
  return dr;
}

/**
 * A cell by its path (D0245): "pins/p3.name", "characteristics/c5.typ",
 * "dims/d1.E1.max", "land/d1.land.X.value". The row id runs to the last dot.
 */
export function cellOf(d: DatasheetDoc, target: string): { get(): unknown; set(v: string, by: DsBy): void; rowId: string; field: string } {
  const m = target.match(/^(pins|characteristics|dims|land)\/(.+)\.([A-Za-z]+)$/);
  if (!m) throw new Error(`Can't find "${target}": use pins/<row>.<field>, characteristics/<row>.<field>, dims/<row>.<min|nom|max> or land/<row>.value`);
  const [, kind, rowId, field] = m as unknown as [string, string, string, string];
  const rows: { id: string; by: DsBy; checked?: unknown }[] = kind === "pins" ? d.pins : kind === "characteristics" ? d.characteristics : kind === "dims" ? d.drawings.flatMap((x) => x.dims) : d.drawings.flatMap((x) => x.land);
  const row = rows.find((r) => r.id === rowId) as (Record<string, unknown> & { by: DsBy; checked?: unknown }) | undefined;
  if (!row) throw new Error(`No row ${rowId} in ${kind}`);
  if (!(field in row) && !["min", "nom", "max", "typ", "value"].includes(field)) throw new Error(`Row ${rowId} has no field ${field}`);
  return {
    rowId, field, get: () => row[field],
    set: (v, by) => {
      row[field] = v;
      row.by = by;
      delete row.checked;
    },
  };
}

/**
 * Every cell's value by its path ("dims/d1.E1.max" → "1.75"), keyed for
 * matching across readings: pins by name, characteristics by parameter and
 * conditions, dimensions by drawing and symbol (row ids are only positions).
 */
export function readingCells(d: DatasheetDoc): Map<string, { target: string; value: string }> {
  const out = new Map<string, { target: string; value: string }>();
  const put = (key: string, target: string, value: string) => out.set(key, { target, value });
  const seen = new Map<string, number>();
  const once = (k: string) => {
    const n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    return n > 1 ? `${k}#${n}` : k;
  };
  for (const p of d.pins) {
    const k = once(`pin:${p.name}`);
    put(`${k}:type`, `pins/${p.id}.type`, p.type);
    for (const [pkg, n] of Object.entries(p.numbers)) put(`${k}:numbers.${pkg}`, `pins/${p.id}.numbers`, n);
  }
  let param = "";
  for (const c of d.characteristics) {
    param = c.parameter || param;
    const k = once(`char:${param}|${c.conditions}`);
    for (const f of ["min", "typ", "max", "unit"] as const) put(`${k}:${f}`, `characteristics/${c.id}.${f}`, c[f]);
  }
  for (const dr of d.drawings) {
    for (const x of dr.dims) for (const f of ["min", "nom", "max"] as const) put(`dim:${dr.package}|${x.symbol}:${f}`, `dims/${x.id}.${f}`, x[f]);
    for (const x of dr.land) put(`land:${dr.package}|${x.symbol}`, `land/${x.id}.value`, x.value);
  }
  return out;
}

/** The cells that differ between two readings of a part (an older and a newer revision): added, removed or changed; targets are the newer reading's where it has them. */
export function diffReadings(older: DatasheetDoc, newer: DatasheetDoc): { target: string; was?: string; now?: string }[] {
  const a = readingCells(older), b = readingCells(newer);
  const out: { target: string; was?: string; now?: string }[] = [];
  for (const [k, v] of a) {
    const n = b.get(k);
    if (!n) out.push({ target: v.target, was: v.value });
    else if (n.value !== v.value) out.push({ target: n.target, was: v.value, now: n.value });
  }
  for (const [k, v] of b) if (!a.has(k)) out.push({ target: v.target, now: v.value });
  return out;
}

/** A point clicked on a figure → its values, from the axis calibration (linear or log axes). */
export function figureValue(cal: { x: z.infer<typeof AxisCal>; y: z.infer<typeof AxisCal> }, logX: boolean, logY: boolean, at: { x: number; y: number }): { x: number; y: number } {
  const map = (c: z.infer<typeof AxisCal>, log: boolean, p: number) => {
    const t = (p - c.a.at) / (c.b.at - c.a.at);
    if (!log) return c.a.value + t * (c.b.value - c.a.value);
    const la = Math.log10(c.a.value), lb = Math.log10(c.b.value);
    return 10 ** (la + t * (lb - la));
  };
  const sig = (v: number) => Number(v.toPrecision(4));
  return { x: sig(map(cal.x, logX, at.x)), y: sig(map(cal.y, logY, at.y)) };
}

// ---------- Numbers and units ----------

const PREFIX: Record<string, number> = { f: 1e-15, p: 1e-12, n: 1e-9, u: 1e-6, "µ": 1e-6, "μ": 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9 };
const BASE = /^(V|A|Hz|Ω|ohm|ohms|F|s|W|S|°C|C|dB|%|ppm|V\/s|V\/V|A\/V)$/;

/** A unit's scale to the base unit: "mV" → 1e-3 V, "V/µs" → 1e6 V/s, "V/mV" → 1e3 V/V, "kΩ" → 1e3 Ω. */
export function unitScale(unit: string): { scale: number; base: string } {
  const u = unit.trim().replace(/\s+/g, "").replace(/^Ohms?$/i, "Ω").replace(/ohms?$/i, "Ω");
  if (!u) return { scale: 1, base: "" };
  const per = u.match(/^(.+)\/(.+)$/);
  if (per) {
    const a = unitScale(per[1]!), b = unitScale(per[2]!);
    return { scale: a.scale / b.scale, base: `${a.base}/${b.base}` };
  }
  if (BASE.test(u)) return { scale: 1, base: u };
  const p = PREFIX[u[0]!];
  if (p !== undefined && BASE.test(u.slice(1))) return { scale: p, base: u.slice(1) };
  return { scale: 1, base: u };
}

/** A datasheet number as printed: "1.1", "−0.5", "±2", "<1", "0.9 (1)" (a footnote). Undefined for "—", "", "N/A". */
export function dsNumber(text: string): number | undefined {
  const t = text.replace(/[−–‒]/g, "-").replace(/\(\d+\)|\[\d+\]/g, "").replace(/[<>≤≥~±]/g, "").replace(/\s+/g, "").replace(/,(\d{3})/g, "$1");
  const m = t.match(/^([-+]?\d*\.?\d+(?:e[-+]?\d+)?)/i);
  if (!m) return undefined;
  const v = Number(m[1]);
  return Number.isFinite(v) ? v : undefined;
}

/** A characteristics row's numbers in base units (V, A, Hz, V/s…). */
export function charValues(r: Pick<DsCharRow, "min" | "typ" | "max" | "unit">): { min?: number; typ?: number; max?: number; base: string } {
  const { scale, base } = unitScale(r.unit);
  const one = (s: string) => {
    const v = dsNumber(s);
    // 50 µA is 5e-5, not 4.9999999999999996e-5.
    return v === undefined ? undefined : Number((v * scale).toPrecision(12));
  };
  const sym = /±/.test(r.typ) || /±/.test(r.max);
  const out: { min?: number; typ?: number; max?: number; base: string } = { base };
  const mn = one(r.min), ty = one(r.typ), mx = one(r.max);
  if (mn !== undefined) out.min = mn;
  if (ty !== undefined) out.typ = ty;
  if (mx !== undefined) out.max = mx;
  if (sym && out.max !== undefined && out.min === undefined) out.min = -out.max;
  return out;
}

/** "VIN = 5 V, IOUT = 100 mA, TA = 25°C" → { VIN: 5, IOUT: 0.1, TA: 25 } (names upper-cased, values in base units). */
export function conditionValues(text: string): Record<string, number> {
  const out: Record<string, number> = {};
  const t = text.replace(/[−–]/g, "-").replace(/\s+/g, " ");
  for (const m of t.matchAll(/([A-Za-z][\w()+-]*)\s*(?:=|≥|≤|>|<)\s*([-+]?\d*\.?\d+)\s*([fpnuµμmkKMG]?(?:V|A|Hz|Ω|ohm|F|s|W|°C|%|dB)?)/g)) {
    const { scale } = unitScale(m[3]!);
    out[m[1]!.toUpperCase().replace(/[()]/g, "")] = Number((Number(m[2]) * scale).toPrecision(12));
  }
  return out;
}
