/**
 * The knowledge base's `.jsonl` files (Qixi Q0011, batch 27 night B): one reader / writer every view and knowledge
 * file uses (`schematic.jsonl` e16, `layout.jsonl` e17, `3d.jsonl` / `assembly.jsonl` e18, `knowledge.jsonl` e19).
 *
 * The writing rules:
 *   - **One object per line, sorted by id** (JSON Lines). Line 1 may be a **header**: an object without `id` (the
 *     file's `kind`, `schemaVersion`, its unit and other file-wide settings). Every other line has a string `id`,
 *     unique in the file. Two people editing different objects change different lines.
 *   - **Canonical writing**, so saving without a change gives no diff: keys in a fixed order (`id`, `kind`, the
 *     kind's own order from the format's spec, the rest by code unit, `prov` last), numbers written one way
 *     (shortest round trip, `-0` → `0`, no NaN / Infinity), no spaces, `\n` line ends, a final newline.
 *   - **Defaults omitted**: a field equal to its kind's default (from the format's spec) isn't written;
 *     `readJsonl(…, { fill: true })` puts it back.
 *   - **Provenance on the line** (`prov`: by, for, at, why), never a side file.
 *
 * History (`history/YYYY-MM.jsonl`): one line per change batch, id = time + random (`2026-12-05T21:11:00Z-k3f9`), no
 * counter, so two branches' lines never clash and git's `merge=union` keeps both.
 *
 * Merging (`mergeJsonl`, used by the `qixi` git merge driver, `zhinu kb merge-driver`): object by object, field by
 * field (nested plain objects too; arrays and scalars as one value). A real conflict (both changed the same field
 * differently) keeps **ours** in the object and adds a **conflict record** line (`kind: "conflict"`) holding base,
 * ours and theirs, which the app shows as a Before / After choice (the proposal card); `resolveJsonlConflict` takes
 * one side. Never `<<<<<<<` in the file.
 *
 * Portable (D0019): text in, text out; the host reads and writes the files.
 */

import { ASSEMBLY_SPEC, THREE_D_SPEC } from "./view-3d-spec.ts";

export type JsonValue = null | boolean | number | string | JsonValue[] | { [k: string]: JsonValue };
export type JsonlObject = { id: string } & Record<string, unknown>;
export interface JsonlDoc {
  /** Line 1 when it has no `id`: kind, schemaVersion, unit, file-wide settings. */
  header?: Record<string, unknown>;
  /** Every other line, sorted by id once written. */
  objects: JsonlObject[];
}

/** What a format supplies to the writer (one per file name, `JSONL_FORMATS`). */
export interface JsonlSpec {
  /** Key order after `id`, `kind`, per object kind; `"*"` for any kind without its own. Keys not listed follow, sorted. */
  order?: Record<string, readonly string[]>;
  /** Field values not written (they're the default), per kind; `"*"` for every kind. */
  defaults?: Record<string, Record<string, unknown>>;
  /** The header's key order after `kind`, `schemaVersion`. */
  headerOrder?: readonly string[];
  /** Key order inside nested objects, by the key they sit under (`prov` has one already). */
  nested?: Record<string, readonly string[]>;
}

export class JsonlError extends Error {
  readonly line: number;
  constructor(line: number, message: string) {
    super(`line ${line}: ${message}`);
    this.name = "JsonlError";
    this.line = line;
  }
}

/** Provenance's key order on every line (D0016, e16's shape). */
export const PROV_ORDER = ["by", "for", "at", "why"] as const;
/** A conflict record's key order, and its field entries'. */
export const CONFLICT_ORDER = ["about", "file", "fields", "at", "by"] as const;
/**
 * Nested key orders, by the key an object sits under, **at any depth** of a line (a format's `spec.nested` too: name
 * keys that mean one thing wherever they appear). Every other nested object's keys are sorted.
 */
const BUILTIN_NESTED: Record<string, readonly string[]> = { prov: PROV_ORDER };
/** A conflict record's field entries (only on `kind: "conflict"` lines). */
const CONFLICT_FIELD_ORDER = ["path", "base", "ours", "theirs"] as const;

// ---------------------------------------------------------------------------------------------------------------------
// Canonical values.

/** Set an own property, even `__proto__` (a plain `o[k] = v` would set the prototype instead). */
export const setOwn = (o: Record<string, unknown>, k: string, v: unknown) => void Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
/** A table's entry by an own key only (a kind or key named `constructor` or `__proto__` finds nothing). */
const ownKey = <T>(rec: Record<string, T> | undefined, k: string | undefined): T | undefined => (rec && k !== undefined && Object.prototype.hasOwnProperty.call(rec, k) ? rec[k] : undefined);
const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Deep equality of JSON values (key order ignored; an `undefined` field counts as absent). */
export function jsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === "number" && typeof b === "number") return a === b; // 0 === -0
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => jsonEqual(x, b[i]));
  if (isPlain(a) && isPlain(b)) {
    const ka = Object.keys(a).filter((k) => a[k] !== undefined), kb = Object.keys(b).filter((k) => b[k] !== undefined);
    return ka.length === kb.length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && jsonEqual(a[k], b[k]));
  }
  return false;
}

function orderKeys(keys: string[], first: readonly string[], last: readonly string[] = []): string[] {
  const have = new Set(keys);
  const head = first.filter((k) => have.has(k));
  const tail = last.filter((k) => have.has(k) && !head.includes(k));
  const fixed = new Set([...head, ...tail]);
  return [...head, ...keys.filter((k) => !fixed.has(k)).sort(byCodeUnit), ...tail];
}

/** Per list of keys, their order: a file has thousands of objects with the same few. */
type Orders = Map<string, string[]>;
const NUL = "\u0000";

function writeValue(v: unknown, under: string | undefined, nested: Record<string, readonly string[]>, orders: Orders): string {
  if (v === null) return "null";
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new Error(`${v} can't be written (only finite numbers)`);
    return String(v); // as JSON writes it; -0 is 0
  }
  if (typeof v === "string" || typeof v === "boolean") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map((x, i) => (x === undefined ? "null" : writeValue(x, under, nested, orders))).join(",")}]`;
  if (isPlain(v)) {
    const have = Object.keys(v).filter((k) => v[k] !== undefined), first = ownKey(nested, under) ?? [];
    const name = `${first.join(NUL)}${NUL}${NUL}${have.join(NUL)}`;
    let keys = orders.get(name);
    if (!keys) orders.set(name, (keys = orderKeys(have, first)));
    return `{${keys.map((k) => `${JSON.stringify(k)}:${writeValue(v[k], k, nested, orders)}`).join(",")}}`;
  }
  throw new Error(`a ${typeof v} can't be written as JSON`);
}

const kindOf = (o: Record<string, unknown>) => (typeof o.kind === "string" ? o.kind : undefined);

/** The fields a kind leaves out when they hold these values. */
function defaultsFor(spec: JsonlSpec, kind: string | undefined): Record<string, unknown> {
  return { ...(ownKey(spec.defaults, "*") ?? {}), ...(ownKey(spec.defaults, kind) ?? {}) };
}

/** The object without the fields that equal its kind's defaults (never `id` or `kind`). */
export function omitDefaults<T extends Record<string, unknown>>(o: T, spec: JsonlSpec): T {
  const d = defaultsFor(spec, kindOf(o));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    if (v === undefined) continue;
    if (k !== "id" && k !== "kind" && Object.prototype.hasOwnProperty.call(d, k) && jsonEqual(v, d[k])) continue;
    setOwn(out, k, v);
  }
  return out as T;
}

/** The object with its kind's defaults filled in where a field is missing (a copy; defaults are cloned). */
export function fillDefaults<T extends Record<string, unknown>>(o: T, spec: JsonlSpec): T {
  const d = defaultsFor(spec, kindOf(o));
  const out: Record<string, unknown> = { ...o };
  for (const [k, v] of Object.entries(d)) if (out[k] === undefined) setOwn(out, k, structuredCloneJson(v));
  return out as T;
}
const structuredCloneJson = (v: unknown): unknown => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

/** What the lines of one file have in common, worked out once. */
interface Common {
  nested: Record<string, readonly string[]>;
  defaults: Map<string | undefined, Record<string, unknown>>;
  orders: Orders;
}
const common = (spec: JsonlSpec): Common => ({ nested: { ...BUILTIN_NESTED, ...(spec.nested ?? {}) }, defaults: new Map(), orders: new Map() });

/** One object's line (no newline): canonical keys and numbers, defaults left out. */
export function canonicalLine(o: Record<string, unknown>, spec: JsonlSpec = {}, c: Common = common(spec)): string {
  const isHeader = typeof o.id !== "string", kind = kindOf(o);
  const nested = !isHeader && kind === "conflict" ? { ...c.nested, fields: CONFLICT_FIELD_ORDER } : c.nested;
  let d = isHeader ? undefined : c.defaults.get(kind);
  if (!isHeader && !d) c.defaults.set(kind, (d = defaultsFor(spec, kind)));
  const keys = Object.keys(o).filter((k) => o[k] !== undefined && !(d && k !== "id" && k !== "kind" && Object.prototype.hasOwnProperty.call(d, k) && jsonEqual(o[k], d[k])));
  const name = `${isHeader ? "header" : `kind ${kind}`}${NUL}${keys.join(NUL)}`;
  let ordered = c.orders.get(name);
  if (!ordered) {
    const first = isHeader
      ? ["kind", "schemaVersion", ...(spec.headerOrder ?? [])]
      : ["id", "kind", ...(ownKey(spec.order, kind) ?? (kind === "conflict" ? CONFLICT_ORDER : ownKey(spec.order, "*")) ?? [])];
    c.orders.set(name, (ordered = orderKeys(keys, first, isHeader ? [] : ["prov"])));
  }
  return `{${ordered.map((k) => {
    try {
      return `${JSON.stringify(k)}:${writeValue(o[k], k, nested, c.orders)}`;
    } catch (e) {
      throw new Error(`${isHeader ? "header" : `object ${String(o.id)}`}.${k}: ${(e as Error).message}`);
    }
  }).join(",")}}`;
}

/** The file's text: header first, then the objects sorted by id. Throws on a missing or repeated id. */
export function writeJsonl(doc: JsonlDoc, spec: JsonlSpec = {}): string {
  const seen = new Set<string>();
  for (const o of doc.objects) {
    if (typeof o.id !== "string" || !o.id) throw new Error(`an object without an id can't be written (${JSON.stringify(o).slice(0, 80)})`);
    if (seen.has(o.id)) throw new Error(`id ${o.id} is on two objects`);
    seen.add(o.id);
  }
  const c = common(spec);
  const lines = [...doc.objects].sort((a, b) => byCodeUnit(a.id, b.id)).map((o) => canonicalLine(o, spec, c));
  if (doc.header) lines.unshift(canonicalLine(stripId(doc.header), spec, c));
  return lines.length ? `${lines.join("\n")}\n` : "";
}
const stripId = (h: Record<string, unknown>) => {
  const { id: _id, ...rest } = h;
  return rest;
};

/** Read a file's text. `fill`: put each kind's defaults back. Throws a `JsonlError` (with the line) on bad lines. */
export function readJsonl(text: string, spec: JsonlSpec = {}, opts: { fill?: boolean } = {}): JsonlDoc {
  const doc: JsonlDoc = { objects: [] };
  const seen = new Set<string>();
  const lines = text.split("\n");
  let first = true;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!.replace(/\r$/, "");
    if (!raw.trim()) continue;
    let v: unknown;
    try {
      v = JSON.parse(raw);
    } catch (e) {
      throw new JsonlError(i + 1, `not JSON (${(e as Error).message})`);
    }
    if (!isPlain(v)) throw new JsonlError(i + 1, "not a JSON object");
    if (v.id === undefined && first) {
      doc.header = v;
      first = false;
      continue;
    }
    first = false;
    if (typeof v.id !== "string" || !v.id) throw new JsonlError(i + 1, "has no id (only line 1 may be a header)");
    if (seen.has(v.id)) throw new JsonlError(i + 1, `id ${v.id} is on an earlier line too`);
    seen.add(v.id);
    doc.objects.push((opts.fill ? fillDefaults(v, spec) : v) as JsonlObject);
  }
  return doc;
}

/** Whether a file is written the canonical way (what `zhinu kb check` reports); unreadable files aren't. */
export function isCanonicalJsonl(text: string, spec: JsonlSpec = {}): boolean {
  try {
    return writeJsonl(readJsonl(text, spec), spec) === text;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Which spec a file uses. Each format adds its own entry (F1 schematic, F2 layout, F3 3d / assembly, F4 knowledge);
// the merge driver and `kb check` look files up here by name. Pure data, so this stays portable.

/** A history line: id (time + random), who, why, what changed. */
export const HISTORY_SPEC: JsonlSpec = { order: { "*": ["at", "by", "why", "changes"] } };
/** Files with no entry of their own: id, kind, then sorted keys, prov last; nothing omitted. */
export const GENERIC_JSONL_SPEC: JsonlSpec = {};

/**
 * `schematic.jsonl`'s spec for the shared writer (Q0011): key order per kind (`page` first: which page; then what a
 * person reads first) and the defaults a line leaves out. Pure data (the codec is @zhinu/core's schematic-jsonl.ts, D0482).
 */
export const SCHEMATIC_JSONL_SPEC: JsonlSpec = {
  headerOrder: ["unit", "name", "root", "file", "uuid", "paper", "pages", "nets", "netsByName", "libraries", "bindings", "warnings"],
  order: {
    part: ["page", "ref", "value", "lib", "cell", "row", "at", "rot", "mirror", "unit", "body"],
    power: ["page", "ref", "net", "lib", "at", "rot", "mirror"],
    wire: ["page", "a", "b"], bus: ["page", "a", "b"], "bus-entry": ["page", "at", "size"],
    junction: ["page", "at"], "no-connect": ["page", "at"],
    label: ["page", "text", "at"], "global-label": ["page", "text", "at"], "hier-label": ["page", "text", "at"],
    sheet: ["page", "ref", "name", "file", "at", "size"],
    text: ["page", "text", "at"], drawing: ["page", "pts"],
    symbol: ["page", "lib"],
    "*": ["page"],
  },
  defaults: {
    part: { rot: 0, unit: 1, body: 1, bom: true, board: true, dnp: false, autoplaced: false },
    power: { rot: 0, unit: 1, body: 1, bom: true, board: true, dnp: false, autoplaced: false },
    label: { angle: 0 }, "global-label": { angle: 0 }, "hier-label": { angle: 0 },
  },
};

// F4 (e19, Qixi Q0012): the knowledge files (codec in knowledge.ts).
/** A knowledge folder's files by kind (Qixi Q0042; the table is knowledge-files.ts's KNOWLEDGE_FILES, kept equal by a test). */
export const KNOWLEDGE_KIND_FILE_NAMES = ["roles.jsonl", "groups.jsonl", "chains.jsonl", "behaviour.jsonl", "probes.jsonl", "fmea.jsonl", "answers.jsonl", "talk.jsonl", "notes.jsonl"] as const;
/** `knowledge.jsonl`'s spec: what a person reads first, the defaults a line leaves out (Q0011). */
export const KNOWLEDGE_JSONL_SPEC: JsonlSpec = {
  headerOrder: [],
  order: {
    "*": ["about", "title", "text", "status", "statusHistory", "basis", "links"],
    expected: ["about", "title", "text", "expected", "status", "statusHistory", "basis", "links"],
    probe: ["about", "title", "text", "probe", "status", "statusHistory", "basis", "links"],
    experience: ["about", "title", "text", "seen", "status", "statusHistory", "links"],
    overview: ["about", "title", "purpose", "function", "text", "limits", "status", "statusHistory", "links"],
    talk: ["about", "page", "title", "text", "record", "state", "auto", "resolved", "links"],
    "talk-reply": ["about", "page", "text", "record", "auto", "links"],
    decision: ["about", "title", "text", "context", "alternatives", "consequences", "status", "statusHistory", "basis", "links"],
    group: ["about", "title", "function", "text", "parent", "status", "basis", "links"],
    walkthrough: ["about", "title", "flavour", "steps"],
    "assembly-walkthrough": ["about", "title", "schemaVersion", "order", "assembly", "proposed", "steps"],
    observation: ["about", "title", "text", "unit", "method", "value", "instrument", "calibration", "conditions", "at", "links"],
    doubt: ["about", "title", "text", "window", "instrument", "links"],
    attempt: ["about", "title", "text", "where", "outcome", "why", "links"],
    "fault-note": ["about", "row", "text", "severity", "level", "dispute", "links"],
    "answer-template": ["about", "title", "text", "chain", "lang", "template", "translations", "status", "statusHistory", "links"],
    "answer-override": ["about", "title", "template", "chain", "stage", "lang", "reason", "text", "inputs", "status", "statusHistory", "links"],
    "failure-mode": ["about", "row", "title", "text", "mode", "cause", "stages", "effect", "severity", "effectText", "detect", "note", "outOfDate", "reasoned", "check", "status", "statusHistory", "links"],
  },
  defaults: { "*": { status: "current" } },
  nested: {
    about: ["subject", "ref", "alias", "context"],
    links: ["rel", "to"],
    basis: ["snapshot", "commit"],
    statusHistory: ["status", "by", "at", "why"],
    expected: ["quantity", "unit", "nominal", "min", "max", "condition", "method"],
    probe: ["at", "quantity", "unit", "condition", "source"],
  },
};

/** `_kb/vocabulary.jsonl`: one known word per line (a kind or a relation). */
export const VOCABULARY_JSONL_SPEC: JsonlSpec = {
  order: { "*": ["word", "definition", "fields", "deprecated"] },
};


export const JSONL_FORMATS: Record<string, JsonlSpec> = {
  // F1 (e16, D0482):
  "schematic.jsonl": SCHEMATIC_JSONL_SPEC,
  // F2 (e17, D0483): the layout view; the same data as @zhinu/board's LAYOUT_JSONL_SPEC (a server test checks they match).
  "layout.jsonl": {
    headerOrder: ["unit", "technology", "top", "cell", "technologies"],
    order: {
      path: ["ord", "layer", "net", "purpose", "points", "width", "ends"],
      arc: ["ord", "layer", "net", "purpose", "start", "mid", "end", "width"],
      circle: ["ord", "layer", "net", "purpose", "center", "radius", "width", "filled"],
      polygon: ["ord", "layer", "net", "purpose", "points", "holes", "width", "filled"],
      text: ["ord", "layer", "net", "purpose", "text", "at", "size", "rotation", "mirrored"],
      instance: ["ord", "name", "cell", "at", "rotation", "mirror", "mag", "array", "join", "sourceId", "locked", "pcb"],
      pin: ["ord", "name", "at", "layer", "net", "geom"],
      pad: ["ord", "number", "padKind", "shape", "at", "rotation", "size", "drill", "layers"],
      via: ["ord", "at", "net", "diameter", "drill", "from", "to"],
      zone: ["ord", "name", "net", "layers", "plane", "outline", "holes", "priority"],
      cell: ["name", "libId", "technology"],
    },
    defaults: {
      path: { purpose: "drawing", ends: "round" },
      arc: { purpose: "drawing" },
      circle: { purpose: "drawing" },
      polygon: { purpose: "drawing", width: 0, filled: true },
      text: { purpose: "drawing", rotation: 0, mirrored: false },
      instance: { rotation: 0, mirror: false, mag: 1 },
      pad: { rotation: 0 },
      via: { tented: [] },
    },
    nested: { at: ["x", "y"], size: ["w", "h"], drill: ["w", "h"], technology: ["id", "name", "version"] },
  },
  // F3 (e18, Niulang 0226): view-3d-spec.ts
  "3d.jsonl": THREE_D_SPEC,
  "assembly.jsonl": ASSEMBLY_SPEC,
  // F4 (e19, Q0012):
  "knowledge.jsonl": KNOWLEDGE_JSONL_SPEC,
  "vocabulary.jsonl": VOCABULARY_JSONL_SPEC,
  // Q0042 (batch 38 b7, kbSchemaVersion 20): a knowledge folder's files by kind (knowledge-files.ts), the same codec.
  ...Object.fromEntries(KNOWLEDGE_KIND_FILE_NAMES.map((f) => [f, KNOWLEDGE_JSONL_SPEC])),
};

/** Add or replace a format's spec (a host that defines its own files). */
export function registerJsonlFormat(fileName: string, spec: JsonlSpec): void {
  JSONL_FORMATS[fileName] = spec;
}

/** The spec for a path: history months by folder, the rest by file name. */
export function jsonlSpecFor(path: string): JsonlSpec {
  const parts = path.split(/[\\/]/);
  const name = parts[parts.length - 1] ?? "";
  if (parts[parts.length - 2] === "history" && /^\d{4}-\d{2}\.jsonl$/.test(name)) return HISTORY_SPEC;
  return JSONL_FORMATS[name] ?? GENERIC_JSONL_SPEC;
}

// ---------------------------------------------------------------------------------------------------------------------
// History months.

export interface HistoryEntry {
  /** Time + random: `2026-12-05T21:11:00Z-k3f9`. Made by `appendHistory` when missing. */
  id?: string;
  by: unknown;
  why?: string;
  changes?: unknown[];
  [k: string]: unknown;
}

/** An ISO time to the second, UTC (`2026-12-05T21:11:00Z`). */
export function historySecond(at: string): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) throw new Error(`not a time: ${at}`);
  return `${d.toISOString().slice(0, 19)}Z`;
}
/** The month file a time goes in (`2026-12.jsonl`, under the view's or cell's `history/`). */
export const historyMonthFile = (at: string) => `${historySecond(at).slice(0, 7)}.jsonl`;
const B36 = "0123456789abcdefghijklmnopqrstuvwxyz";
/** A history id: the time to the second, `-`, four random base-36 letters. */
export function historyId(at: string, random: () => number = Math.random): string {
  let r = "";
  for (let i = 0; i < 4; i++) r += B36[Math.floor(random() * 36) % 36];
  return `${historySecond(at)}-${r}`;
}

/** The month file's text with one entry appended (an id made, unique in the file). Never rewrites earlier lines. */
export function appendHistory(existing: string | undefined, entry: HistoryEntry, at: string, random: () => number = Math.random): { text: string; id: string } {
  const have = new Set<string>();
  for (const l of (existing ?? "").split("\n")) {
    const m = /^\{"id":"([^"]+)"/.exec(l);
    if (m) have.add(m[1]!);
  }
  let id = entry.id ?? historyId(at, random);
  for (let n = 0; have.has(id); n++) {
    if (n > 50) throw new Error(`no free history id at ${at}`);
    id = historyId(at, random);
  }
  const line = canonicalLine({ ...entry, id }, HISTORY_SPEC);
  const base = existing ?? "";
  return { text: `${base}${base && !base.endsWith("\n") ? "\n" : ""}${line}\n`, id };
}

/**
 * The month file's text with many entries appended at once (one scan of the ids already there; `appendHistory`
 * per entry scans the whole file each time, quadratic for a regenerated FMEA's thousands of lines). Same lines.
 */
export function appendHistoryMany(existing: string | undefined, entries: readonly { entry: HistoryEntry; at: string }[], random: () => number = Math.random, known?: ReadonlySet<string>): { text: string; ids: string[] } {
  // `known`: ids already in the file when the caller appends to it without reading it whole (kb-host, fixK7).
  const have = new Set<string>();
  for (const l of (existing ?? "").split("\n")) {
    const m = /^\{"id":"([^"]+)"/.exec(l);
    if (m) have.add(m[1]!);
  }
  const taken = (id: string) => have.has(id) || !!known?.has(id);
  const lines: string[] = [], ids: string[] = [];
  for (const { entry, at } of entries) {
    let id = entry.id ?? historyId(at, random);
    for (let n = 0; taken(id); n++) {
      if (n > 50) throw new Error(`no free history id at ${at}`);
      id = historyId(at, random);
    }
    have.add(id);
    ids.push(id);
    lines.push(canonicalLine({ ...entry, id }, HISTORY_SPEC));
  }
  const base = existing ?? "";
  return { text: lines.length ? `${base}${base && !base.endsWith("\n") ? "\n" : ""}${lines.join("\n")}\n` : base, ids };
}

/**
 * Every entry of some month files, union by id, in id (= time) order. Nothing is dropped silently: an id carried by
 * two different lines keeps both (listed in `clashes`); unreadable lines are kept as text in `bad`.
 */
export function readHistory(texts: string[]): { entries: (HistoryEntry & { id: string })[]; clashes: string[]; bad: string[] } {
  const byText = new Map<string, HistoryEntry & { id: string }>();
  const bad = new Set<string>();
  for (const t of texts)
    for (const l of t.split("\n")) {
      const raw = l.replace(/\r$/, "");
      if (!raw.trim()) continue;
      try {
        const v = JSON.parse(raw) as unknown;
        if (isPlain(v) && typeof v.id === "string") byText.set(canonicalLine(v, HISTORY_SPEC), v as HistoryEntry & { id: string });
        else bad.add(raw);
      } catch {
        bad.add(raw);
      }
    }
  const sorted = [...byText].sort(([ta, a], [tb, b]) => byCodeUnit(a.id, b.id) || byCodeUnit(ta, tb));
  const count = new Map<string, number>();
  for (const [, e] of sorted) count.set(e.id, (count.get(e.id) ?? 0) + 1);
  return { entries: sorted.map(([, e]) => e), clashes: [...count].filter(([, n]) => n > 1).map(([id]) => id), bad: [...bad] };
}

/**
 * A history file after a merge: every side's lines once each, in id order; two different lines with one id are both
 * kept, and unreadable lines are kept as they were, at the end (git's union keeps everything too; this only tidies).
 */
export function mergeHistory(base: string, ours: string, theirs: string): string {
  const { entries, bad } = readHistory([base, ours, theirs]);
  const lines = [...entries.map((e) => canonicalLine(e, HISTORY_SPEC)), ...bad];
  return lines.length ? `${lines.join("\n")}\n` : "";
}

// ---------------------------------------------------------------------------------------------------------------------
// Merging and conflict records.

/** The id a conflict about `about` gets (`#header` for the header). */
export const conflictId = (about: string) => `conflict:${about}`;
export const HEADER_SUBJECT = "#header";

export interface ConflictField {
  /** Keys from the object down to the value (`[]`: the whole object, e.g. deleted on one side, changed on the other). */
  path: string[];
  /** Missing = it didn't exist on that side. */
  base?: unknown;
  ours?: unknown;
  theirs?: unknown;
}
/** A conflict record: one line of the merged file, `kind: "conflict"`, about one object or the header. */
export interface JsonlConflict {
  id: string;
  kind: "conflict";
  /** The object's id, or `#header`. */
  about: string;
  /** The file it's in, relative to the knowledge base, when known. */
  file?: string;
  fields: ConflictField[];
  at: string;
  by?: string;
}

function mergeValue(b: unknown, o: unknown, t: unknown, path: string[], out: ConflictField[]): unknown {
  if (jsonEqual(o, t)) return o;
  if (jsonEqual(o, b)) return t;
  if (jsonEqual(t, b)) return o;
  if (isPlain(o) && isPlain(t) && (b === undefined || isPlain(b))) {
    const bb = (b ?? {}) as Record<string, unknown>;
    const keys = new Set([...Object.keys(o), ...Object.keys(t), ...Object.keys(bb)]);
    const r: Record<string, unknown> = {};
    for (const k of [...keys].sort(byCodeUnit)) {
      // Provenance nested in an object (a 3D header's body trees and parameters, e18) merges like a line's: never a conflict.
      const v = k === "prov" ? mergeProv(bb[k], o[k], t[k]) : mergeValue(bb[k], o[k], t[k], [...path, k], out);
      if (v !== undefined) setOwn(r, k, v);
    }
    return r;
  }
  out.push({ path, ...(b !== undefined ? { base: b } : {}), ...(o !== undefined ? { ours: o } : {}), ...(t !== undefined ? { theirs: t } : {}) });
  return o; // ours stays in the file (Before); theirs is in the record (After)
}

const isConflictRecord = (x: unknown) => isPlain(x) && x.kind === "conflict" && typeof x.id === "string" && x.id.startsWith("conflict:");
const recordBody = (r: JsonlConflict | undefined) => (r ? { ...r, at: undefined, by: undefined } : undefined);

/**
 * Conflict records merge by union: a side that decided one (it's gone) while the other left it as it was → decided;
 * otherwise every field entry from both sides, once each; `at` the later. Two branches that each merged the same
 * third one have the same record with different times: one record.
 */
function mergeRecords(b: JsonlConflict | undefined, o: JsonlConflict | undefined, t: JsonlConflict | undefined): JsonlConflict | undefined {
  if (!o && (!t || jsonEqual(recordBody(t), recordBody(b)))) return undefined;
  if (!t && (!o || jsonEqual(recordBody(o), recordBody(b)))) return undefined;
  const sides = [o, t].filter((x): x is JsonlConflict => !!x);
  const fields: ConflictField[] = [];
  for (const s of sides) for (const f of s.fields ?? []) if (!fields.some((x) => jsonEqual(x, f))) fields.push(f);
  const at = sides.map((s) => s.at).filter((x) => typeof x === "string").sort(byCodeUnit).pop();
  return { ...sides[0]!, fields, ...(at ? { at } : {}) };
}

const withoutProv = (x: JsonlObject | undefined) => {
  if (!x) return undefined;
  const { prov: _p, ...rest } = x;
  return rest;
};
const provAt = (p: unknown) => (isPlain(p) && typeof p.at === "string" ? p.at : "");
/** Provenance three ways: the side that changed it, or when both did, the later `prov.at` (ours on a tie). */
function mergeProv(bp: unknown, op: unknown, tp: unknown): unknown {
  return jsonEqual(op, tp) ? op : jsonEqual(op, bp) ? (tp ?? op) : jsonEqual(tp, bp) ? (op ?? tp) : provAt(tp) > provAt(op) ? tp : (op ?? tp);
}

/**
 * One object, three ways. Provenance merges last and is never a conflict by itself: the side that changed it, or
 * when both did (both edited the object, different fields), the later `prov.at` (ours on a tie).
 */
function mergeObject(b: JsonlObject | undefined, o: JsonlObject | undefined, t: JsonlObject | undefined, out: ConflictField[]): JsonlObject | undefined {
  const start = out.length;
  const v = mergeValue(withoutProv(b), withoutProv(o), withoutProv(t), [], out) as JsonlObject | undefined;
  // A whole-object disagreement (deleted on one side, changed on the other) keeps each side whole, provenance too.
  for (let i = start; i < out.length; i++)
    if (!out[i]!.path.length) out[i] = { path: [], ...(b ? { base: b } : {}), ...(o ? { ours: o } : {}), ...(t ? { theirs: t } : {}) };
  if (!v) return undefined;
  const prov = mergeProv(b?.prov, o?.prov, t?.prov);
  if (prov !== undefined) setOwn(v, "prov", prov);
  return v;
}

export interface JsonlMergeResult {
  text: string;
  conflicts: JsonlConflict[];
}

/**
 * Three-way merge of one `.jsonl` file, object by object and field by field. Undefined (the caller falls back to
 * git's line merge) when a side isn't readable or the sides are at different `schemaVersion`s.
 */
export function mergeJsonl(base: string, ours: string, theirs: string, spec: JsonlSpec = {}, opts: { now?: string; file?: string; by?: string } = {}): JsonlMergeResult | undefined {
  let B: JsonlDoc, O: JsonlDoc, T: JsonlDoc;
  try {
    B = readJsonl(base, spec);
    O = readJsonl(ours, spec);
    T = readJsonl(theirs, spec);
  } catch {
    return undefined;
  }
  const sv = (d: JsonlDoc) => d.header?.schemaVersion;
  if (O.header && T.header && !jsonEqual(sv(O), sv(T))) return undefined;
  const now = opts.now ?? new Date().toISOString();
  const conflicts: JsonlConflict[] = [];
  const record = (about: string, fields: ConflictField[]) => {
    if (!fields.length) return;
    conflicts.push({ id: conflictId(about), kind: "conflict", about, ...(opts.file ? { file: opts.file } : {}), fields, at: now, ...(opts.by ? { by: opts.by } : {}) });
  };
  // The header, field by field.
  let header: Record<string, unknown> | undefined;
  if (B.header || O.header || T.header) {
    const f: ConflictField[] = [];
    header = mergeValue(B.header, O.header, T.header, [], f) as Record<string, unknown> | undefined;
    record(HEADER_SUBJECT, f);
  }
  const norm = (d: JsonlDoc) => new Map(d.objects.map((x) => [x.id, omitDefaults(x, spec)] as const));
  const b = norm(B), o = norm(O), t = norm(T);
  const ids = [...new Set([...b.keys(), ...o.keys(), ...t.keys()])].sort(byCodeUnit);
  const objects: JsonlObject[] = [];
  const records = new Map<string, JsonlConflict>();
  for (const id of ids) {
    const bo = b.get(id), oo = o.get(id), to = t.get(id);
    // Conflict records from earlier merges: their own rule (union), never a conflict about a conflict.
    if ([bo, oo, to].some(isConflictRecord)) {
      const r = mergeRecords(bo as JsonlConflict | undefined, oo as JsonlConflict | undefined, to as JsonlConflict | undefined);
      if (r) records.set(r.id, r);
      continue;
    }
    const f: ConflictField[] = [];
    const v = mergeObject(bo, oo, to, f);
    if (v) objects.push(v);
    record(id, f);
  }
  // This merge's records join any open one about the same thing (a field's newer disagreement replaces its older one).
  for (const c of conflicts) {
    const old = records.get(c.id);
    records.set(c.id, old ? { ...old, fields: [...old.fields.filter((x) => !c.fields.some((y) => jsonEqual(x.path, y.path))), ...c.fields], at: c.at > old.at ? c.at : old.at } : c);
  }
  const kept = [...objects, ...([...records.values()] as unknown as JsonlObject[])];
  return { text: writeJsonl({ ...(header ? { header } : {}), objects: kept }, spec), conflicts };
}

/** The conflict records in a file's text (none when it can't be read). */
export function jsonlConflicts(text: string, spec: JsonlSpec = {}): JsonlConflict[] {
  try {
    return readJsonl(text, spec).objects.filter((x) => x.kind === "conflict") as unknown as JsonlConflict[];
  } catch {
    return [];
  }
}

function setPath(target: Record<string, unknown>, path: string[], value: unknown): void {
  let cur = target;
  for (let i = 0; i < path.length - 1; i++) {
    const k = path[i]!;
    // Its own fields only: a record's path may say `__proto__`, and that would write into every object there is.
    if (!Object.hasOwn(cur, k) || !isPlain(cur[k])) setOwn(cur, k, {});
    cur = cur[k] as Record<string, unknown>;
  }
  const last = path[path.length - 1]!;
  if (value === undefined) delete cur[last];
  else setOwn(cur, last, structuredCloneJson(value));
}

/**
 * Decide one conflict record: `"ours"` keeps what the file holds (Before), `"theirs"` takes the other side (After).
 * The record's line goes either way. Returns the file's new text.
 */
export function resolveJsonlConflict(text: string, id: string, choice: "ours" | "theirs", spec: JsonlSpec = {}): string {
  const doc = readJsonl(text, spec);
  const c = doc.objects.find((x) => x.id === id && x.kind === "conflict") as unknown as JsonlConflict | undefined;
  if (!c) throw new Error(`no conflict ${id} in this file`);
  let objects = doc.objects.filter((x) => x.id !== id);
  let header = doc.header ? { ...doc.header } : undefined;
  for (const f of c.fields) {
    const v = choice === "ours" ? f.ours : f.theirs;
    if (c.about === HEADER_SUBJECT) {
      if (!f.path.length) header = v === undefined ? undefined : (structuredCloneJson(v) as Record<string, unknown>);
      else setPath((header ??= {}), f.path, v);
      continue;
    }
    if (!f.path.length) {
      objects = objects.filter((x) => x.id !== c.about);
      if (v !== undefined) objects.push({ ...(structuredCloneJson(v) as JsonlObject), id: c.about });
      continue;
    }
    let obj = objects.find((x) => x.id === c.about);
    if (!obj) {
      obj = { id: c.about };
      objects.push(obj);
    }
    setPath(obj, f.path, v);
  }
  return writeJsonl({ ...(header ? { header } : {}), objects }, spec);
}

// ---------------------------------------------------------------------------------------------------------------------
// .gitattributes (Q0011): how git merges the knowledge base's files.

/** Files merged by the `qixi` driver (object by object). `table.jsonl` keeps its row order: git's line merge. */
export const QIXI_MERGE_FILES = ["schematic.jsonl", "layout.jsonl", "3d.jsonl", "assembly.jsonl", "knowledge.jsonl", "vocabulary.jsonl"] as const;
/** History months: append-only lines with unique ids, the only `.jsonl` git's union is safe for. */
export const HISTORY_MONTH_PATTERN = "**/history/[0-9][0-9][0-9][0-9]-[0-9][0-9].jsonl";
/**
 * Union only for history months. Not `*.jsonl merge=union` (M5's shorthand, F0's first version): older logs number
 * their lines (a unit's `log.jsonl` "TEST-001.5", `history/log.jsonl` `n`), and two branches each adding number 5
 * would both pass silently; git's line merge stops on them instead.
 */
export const KB_GITATTRIBUTES_LINES = [
  `${HISTORY_MONTH_PATTERN} merge=union`,
  ...QIXI_MERGE_FILES.map((f) => `${f} merge=qixi`),
  // Q0042 (kbSchemaVersion 20): a knowledge folder's files by kind; by folder, as names like notes.jsonl aren't only ours.
  ...KNOWLEDGE_KIND_FILE_NAMES.map((f) => `**/knowledge/${f} merge=qixi`),
  "table.jsonl merge=text",
  "*.jsonl text eol=lf",
  // A schematic's KiCad copies (D0482): multi-line KiCad text that a line merge would leave with conflict markers;
  // git keeps ours and reports the conflict instead (re-import from KiCad, or Zhinü rewrites it on the next save).
  "**/views/schematic/kicad/*.kicad merge=binary",
];
export const KB_GITATTRIBUTES = `# Written by Zhinü (Qixi Q0011): history months' lines are unique, so git keeps both sides' (union); view and\n# knowledge files merge object by object with the qixi driver (\`zhinu kb git-setup\` registers it in each clone; without\n# it git merges them line by line, which still works for different objects); other .jsonl (tables, numbered logs) by line.\n${KB_GITATTRIBUTES_LINES.join("\n")}\n`;
const OLD_UNION_LINE = "*.jsonl merge=union";
/**
 * Add the lines a `.gitattributes` is missing (never removes the person's). F0's first version wrote
 * `*.jsonl merge=union`; in a file Zhinü wrote to (its Q0011 comment), that one line is taken out.
 */
export function mergeGitattributes(text: string | undefined): string {
  if (text === undefined || !text.trim()) return KB_GITATTRIBUTES;
  let cur = text;
  if (/^# (Written|Added) by Zhinü \(Qixi Q0011\)/m.test(cur)) cur = cur.split("\n").filter((l) => l.trim().replace(/\s+/g, " ") !== OLD_UNION_LINE).join("\n");
  const have = new Set(cur.split(/\r?\n/).map((l) => l.trim().replace(/\s+/g, " ")));
  const missing = KB_GITATTRIBUTES_LINES.filter((l) => !have.has(l));
  if (!missing.length) return cur;
  return `${cur}${cur.endsWith("\n") ? "" : "\n"}# Added by Zhinü (Qixi Q0011)\n${missing.join("\n")}\n`;
}
