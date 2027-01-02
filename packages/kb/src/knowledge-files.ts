/**
 * The knowledge folder by kind (Qixi Q0042, batch 38 b7; amends Q0037). A level's `knowledge/` (a cell's, project or
 * library alike; a project's, a unit's or the knowledge base's own) holds its records in one file per **kind group**:
 *
 *   roles.jsonl      roles of parts, pins and nets; Niulang's `intent` and `interface` (the mechanical side of a role)
 *   groups.jsonl     groups
 *   chains.jsonl     chains
 *   behaviour.jsonl  the cell's `overview` (b6), behaviour, equations, decisions
 *   probes.jsonl     probe points → the run / measurement / person giving the value (`expected` before v20)
 *   fmea.jsonl       failure modes (and the older `failure`, `fault-note`)
 *   answers.jsonl    technician templates, overrides, walkthroughs
 *   talk.jsonl       discussion threads per wiki page: `talk` (a topic) and `talk-reply`
 *   notes.jsonl      notes, measurements, facts, `experience`, review comments, every other kind
 *   history/         YYYY-MM.jsonl: one line per change to a record (`KnowledgeChange` below)
 *   derived/         the wiki export, rendered answers, the FMEA report (a cache)
 *
 * A record's kind never changes, so a record never moves between files (Ben, 2026-12-15, after the talk on search
 * speed: split by kind only, not by subject, which would move a record when what it's about changes). Unknown or new
 * kinds go to `notes.jsonl` until this table names them. Ids are unique across the folder.
 *
 * The engine API (b6's wiki and b10 build on it): `knowledgeFileOf(kind)`, `readKnowledgeTexts` (every file of a
 * folder → one record list), `splitKnowledge` (records → each file's text), `diffKnowledge` (two record lists → the
 * history lines), `readKnowledgeHistory` / `recordVersions` (a record's versions, newest last), and
 * `knowledgeLayoutFindings` (`kb check`). The host side (files on disk) is @zhinu/kb-host's knowledge-dir.ts.
 *
 * Portable (D0019): text in, text out.
 */
import { KNOWLEDGE_KIND_FILE_NAMES, type HistoryEntry } from "./jsonl.ts";
import { KNOWLEDGE_FILE, KNOWLEDGE_HEADER_KIND, KNOWLEDGE_SCHEMA_VERSION, readKnowledgeFile, writeKnowledgeFile, type KnowledgeFile, type KnowledgeNode } from "./knowledge.ts";

/** The files of a knowledge folder, in the order a person reads them. */
export const KNOWLEDGE_FILES = KNOWLEDGE_KIND_FILE_NAMES;
export type KnowledgeFileName = (typeof KNOWLEDGE_FILES)[number];
/** Where a kind no table names goes. */
export const KNOWLEDGE_OTHER_FILE: KnowledgeFileName = "notes.jsonl";
/** The one file of kbSchemaVersion 7–19 (Q0012, Q0037): read until v20 splits it; `kb check` warns about one left over. */
export const LEGACY_KNOWLEDGE_FILE = KNOWLEDGE_FILE;
/** kbSchemaVersion 20 (Qixi Q0042, batch 38 b7): the knowledge folder by kind, `expected` → `probe`, knowledge history. */
export const KNOWLEDGE_BY_KIND_KB_VERSION = 20;
/** The knowledge folder's own history (one line per change to a record), under `knowledge/`. */
export const KNOWLEDGE_HISTORY_DIR = "history";
/**
 * One knowledge file past this many records is where a save is felt (measured 2026-12-15 on ecc83-ladder's records,
 * ~1.5 KB each: 1,000 records 1.5 MB, one parse 54 ms, one stringify 48 ms, a save three to four of those steps);
 * `kb check` warns. A later item decides what to do then (an append-only layer with compaction, or more files).
 */
export const KNOWLEDGE_FILE_WARN_RECORDS = 1000;

/**
 * Kind → file. The proposal in batch 38 b7 (Ben's "yes, add b6 and b7 that way"), extended with every kind found in
 * `~/Desktop/Qixi` on 2026-12-15 and in the code's writers (listed in the b7 report).
 */
export const KNOWLEDGE_KIND_FILE: Readonly<Record<string, KnowledgeFileName>> = {
  role: "roles.jsonl",
  intent: "roles.jsonl",
  interface: "roles.jsonl",
  group: "groups.jsonl",
  chain: "chains.jsonl",
  overview: "behaviour.jsonl",
  behaviour: "behaviour.jsonl",
  equation: "behaviour.jsonl",
  decision: "behaviour.jsonl",
  probe: "probes.jsonl",
  expected: "probes.jsonl", // before kbSchemaVersion 20; the migration makes each a `probe`
  "failure-mode": "fmea.jsonl",
  failure: "fmea.jsonl",
  "fault-note": "fmea.jsonl",
  "answer-template": "answers.jsonl",
  "answer-override": "answers.jsonl",
  walkthrough: "answers.jsonl",
  "assembly-walkthrough": "answers.jsonl", // Niulang 0260
  talk: "talk.jsonl",
  "talk-reply": "talk.jsonl",
  // notes.jsonl, named so the table is the whole list (anything else lands there too):
  note: "notes.jsonl",
  measurement: "notes.jsonl",
  fact: "notes.jsonl",
  "export-notes": "notes.jsonl",
  experience: "notes.jsonl",
  "used-in": "notes.jsonl",
  question: "notes.jsonl",
  reply: "notes.jsonl",
  observation: "notes.jsonl",
  doubt: "notes.jsonl",
  attempt: "notes.jsonl",
  "release-rules": "notes.jsonl",
};

/** The file a record of this kind lives in. */
export function knowledgeFileOf(kind: string | undefined): KnowledgeFileName {
  return (kind !== undefined && Object.prototype.hasOwnProperty.call(KNOWLEDGE_KIND_FILE, kind) ? KNOWLEDGE_KIND_FILE[kind] : undefined) ?? KNOWLEDGE_OTHER_FILE;
}

const FILE_SET = new Set<string>(KNOWLEDGE_FILES);
/** One of the by-kind files (a name, not a path). */
export const isKnowledgeKindFile = (name: string) => FILE_SET.has(name);
/** A knowledge file by name: a by-kind file or the old `knowledge.jsonl`. */
export const isKnowledgeFileName = (name: string) => FILE_SET.has(name) || name === LEGACY_KNOWLEDGE_FILE;
/** A knowledge file's path (a by-kind file or the old knowledge.jsonl, in a `knowledge/` folder), as a pattern. */
export const KNOWLEDGE_PATH_RE = /(^|\/)knowledge\/(knowledge|roles|groups|chains|behaviour|probes|fmea|answers|talk|notes)\.jsonl$/;
/** A path is a knowledge file: its name is one, in a folder called `knowledge`. */
export function isKnowledgePath(path: string): boolean {
  const parts = path.split(/[\\/]/);
  return parts.length >= 2 && parts[parts.length - 2] === "knowledge" && isKnowledgeFileName(parts[parts.length - 1]!);
}

/**
 * Where a write of a record of `kind` addressed to `path` goes: a path naming any knowledge file of a `knowledge/`
 * folder (the old `knowledge.jsonl` too, as writers before kbSchemaVersion 20 address it) → that folder's file for the
 * kind. Any other path is returned as it is.
 */
export function knowledgeWritePath(path: string, kind: unknown): string {
  if (!isKnowledgePath(path)) return path;
  const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return `${path.slice(0, i + 1)}${knowledgeFileOf(typeof kind === "string" ? kind : undefined)}`;
}

/**
 * Every file of one knowledge folder as one record list (file name → text; `knowledge.jsonl` too, until v20 splits it).
 * An id in two files (a crafted or hand-edited folder) is read once: the copy in the file its kind belongs to wins,
 * else the by-kind file over the old one. Headers merged (the first file's fields win). Throws `KnowledgeFormatError`
 * when a file is newer than this version reads.
 */
export function readKnowledgeTexts(texts: Readonly<Record<string, string | undefined>>, opts: { fill?: boolean; conflicts?: boolean } = {}): KnowledgeFile & { fileOf: Map<string, string> } {
  const names = [...(texts[LEGACY_KNOWLEDGE_FILE] !== undefined ? [LEGACY_KNOWLEDGE_FILE] : []), ...KNOWLEDGE_FILES.filter((f) => texts[f] !== undefined)];
  const byId = new Map<string, KnowledgeNode>();
  const fileOf = new Map<string, string>();
  let header: KnowledgeFile["header"] | undefined;
  let version = 1;
  for (const name of names) {
    const f = readKnowledgeFile(texts[name]!, opts);
    const { kind: _k, schemaVersion: v, ...rest } = f.header;
    version = Math.max(version, typeof v === "number" ? v : 1);
    header = { ...rest, ...(header ?? {}), kind: KNOWLEDGE_HEADER_KIND, schemaVersion: version } as KnowledgeFile["header"];
    for (const n of f.nodes) {
      const had = fileOf.get(n.id);
      if (had !== undefined && had !== LEGACY_KNOWLEDGE_FILE && had === knowledgeFileOf(byId.get(n.id)?.kind) && name !== knowledgeFileOf(n.kind)) continue;
      byId.set(n.id, n);
      fileOf.set(n.id, name);
    }
  }
  return { header: header ?? { kind: KNOWLEDGE_HEADER_KIND, schemaVersion: KNOWLEDGE_SCHEMA_VERSION }, nodes: [...byId.values()], fileOf };
}

/**
 * Records → each file's text (only files with records; the header's own fields on each). Conflict records (Q0011)
 * stay in the file of the record they are about (`conflict:<id>`), or `notes.jsonl` when that record is gone.
 */
export function splitKnowledge(nodes: readonly KnowledgeNode[], header: Record<string, unknown> = {}): Partial<Record<KnowledgeFileName, string>> {
  const { kind: _k, schemaVersion: _v, ...rest } = header;
  const kindOf = new Map(nodes.filter((n) => n.kind !== "conflict").map((n) => [n.id, n.kind]));
  const by = new Map<KnowledgeFileName, KnowledgeNode[]>();
  for (const n of nodes) {
    const about = n.kind === "conflict" && typeof (n as { about?: unknown }).about === "string" ? String((n as { about?: unknown }).about) : undefined;
    const file = about !== undefined ? knowledgeFileOf(kindOf.get(about)) : knowledgeFileOf(n.kind);
    (by.get(file) ?? by.set(file, []).get(file)!).push(n);
  }
  const out: Partial<Record<KnowledgeFileName, string>> = {};
  for (const f of KNOWLEDGE_FILES) {
    const ns = by.get(f);
    if (ns?.length) out[f] = writeKnowledgeFile(ns, rest);
  }
  return out;
}

/** The records of a folder as one `knowledge.jsonl`-shaped text (what a design's file map carries, storage.ts). */
export function combinedKnowledgeText(texts: Readonly<Record<string, string | undefined>>): string | undefined {
  if (!Object.values(texts).some((t) => t !== undefined)) return undefined;
  const k = readKnowledgeTexts(texts, { fill: false, conflicts: true });
  const { kind: _k, schemaVersion: _v, ...rest } = k.header;
  return writeKnowledgeFile(k.nodes, rest);
}

/** One combined text → each by-kind file's text (`undefined` for a file that now has no records). */
export function splitKnowledgeText(text: string): Record<KnowledgeFileName, string | undefined> {
  const f = readKnowledgeFile(text, { fill: false, conflicts: true });
  const parts = splitKnowledge(f.nodes, f.header);
  return Object.fromEntries(KNOWLEDGE_FILES.map((n) => [n, parts[n]])) as Record<KnowledgeFileName, string | undefined>;
}

// ---------------------------------------------------------------------------------------------------------------------
// Knowledge history (Ben, 2026-12-15: "model it after wikipedia, where they have view history tab"): one line per change
// to a record in `knowledge/history/YYYY-MM.jsonl` (append-only, merged by union like views' history). Enough to show any
// version (`after`), compare two and restore one.

export const KNOWLEDGE_CHANGES = ["written", "edited", "deleted", "verified", "disputed", "restored"] as const;
export type KnowledgeChangeKind = (typeof KNOWLEDGE_CHANGES)[number];

export interface KnowledgeChange {
  /** The record's id. */
  record: string;
  /** The record's kind (a record's kind never changes). */
  recordKind: string;
  change: KnowledgeChangeKind;
  /** Who: a person's handle or a model id (the record's provenance; for a delete, the writer's). */
  by: string;
  /** The model when the change was an agent's on someone's behalf and `by` is the session. */
  model?: string;
  /** On whose behalf. */
  for?: string;
  at: string;
  why?: string;
  /** The record as it became (left out when deleted). */
  after?: KnowledgeNode;
  /** Which file of the folder it is in. */
  file?: string;
  /** A restore: the history line whose version it brought back. */
  from?: string;
}

const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
/**
 * A time a history line can be filed under, or undefined (batch 38 fixK7): a record's `prov.at` is whatever its file
 * says. A broken or crafted one must neither throw after a save has written its files (`historySecond` throws on a
 * non-time) nor name a month file no reader lists (year 275760 → `+275760.jsonl`).
 */
export function historyTime(v: unknown): string | undefined {
  if (typeof v !== "string" || !v) return undefined;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return undefined;
  const y = d.getUTCFullYear();
  return y >= 1970 && y <= 9999 ? v : undefined;
}
type Prov = { by?: unknown; model?: unknown; for?: unknown; at?: unknown; why?: unknown; mod?: unknown; ver?: { level?: unknown; history?: { by?: unknown; at?: unknown; note?: unknown; level?: unknown }[] } };
const provOf = (n: KnowledgeNode): Prov => (n.prov && typeof n.prov === "object" ? (n.prov as Prov) : {});
/** A record without its provenance: what changed in substance. */
const substance = (n: KnowledgeNode) => {
  const { prov: _p, ...rest } = n;
  // canon, not JSON.stringify with a key list: a replacer array filters nested objects' keys too, so a change inside
  // `about`, `probe` or `fields` was invisible here and an edit with a verdict was logged as only "verified" (fixK7).
  return canon(rest);
};
const canon =(v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x));

/**
 * The changes between two record lists of one folder (what a save wrote): new ids written, gone ids deleted, a record
 * whose substance changed edited, one whose only change is a new verdict verified or disputed (its last verdict's
 * level). `opts.by` / `opts.why`: the writer, for deletes and for records that carry no provenance; `opts.change`
 * overrides the word (a restore).
 */
export function diffKnowledge(before: readonly KnowledgeNode[], after: readonly KnowledgeNode[], opts: { by?: string; why?: string; at?: string; change?: KnowledgeChangeKind; from?: string } = {}): KnowledgeChange[] {
  const was = new Map(before.filter((n) => n.kind !== "conflict").map((n) => [n.id, n]));
  const now = new Map(after.filter((n) => n.kind !== "conflict").map((n) => [n.id, n]));
  const at = historyTime(opts.at) ?? new Date().toISOString();
  const out: KnowledgeChange[] = [];
  for (const [id, n] of now) {
    const old = was.get(id);
    if (old === n || (old && JSON.stringify(old) === JSON.stringify(n)) || (old && canon(old) === canon(n))) continue;
    // Substance (all but `prov`) can only be the same when `prov` differs; the record differs, so with the same `prov`
    // it's an edit without serialising both again (fixK7, the b7 measurement: a regenerated FMEA's 1,800 rows).
    const p = provOf(n);
    let change: KnowledgeChangeKind = old ? "edited" : "written";
    // An edit's who and when are the record's last change (`prov.mod`, the schematic session's line: its `by` left out
    // when the creator edited), not its creation (`prov.at` is when it was first written): filed by its creation time,
    // a 2026-11 record edited today went into 2026-11.jsonl, dated then (fixK7). Without `mod`: the writer, now.
    const mod = old && p.mod && typeof p.mod === "object" ? (p.mod as { by?: unknown; at?: unknown; for?: unknown }) : undefined;
    const editor = old ? (str(mod?.by) ?? (mod ? str(p.by) : undefined) ?? opts.by) : undefined;
    let by = editor ?? str(p.by) ?? opts.by ?? "unknown", why = str(p.why) ?? opts.why, when = (old ? historyTime(mod?.at) : historyTime(p.at)) ?? at;
    if (old && canon(old.prov) !== canon(n.prov) && substance(old) === substance(n)) {
      const hist = Array.isArray(p.ver?.history) ? p.ver!.history! : [];
      const oldLen = Array.isArray(provOf(old).ver?.history) ? provOf(old).ver!.history!.length : 0;
      const last = hist.length > oldLen ? hist[hist.length - 1] : undefined;
      const level = str(last?.level) ?? str(p.ver?.level);
      if (level === "disputed" || level === "verified" || level === "acknowledged") {
        change = level === "disputed" ? "disputed" : "verified";
        by = str(last?.by) ?? by;
        why = str(last?.note) ?? why;
        when = historyTime(last?.at) ?? at;
      }
    }
    if (opts.change) change = opts.change;
    const creatorIsBy = !editor || editor === str(p.by);
    const forWhom = creatorIsBy ? str(p.for) : str(mod?.for);
    out.push({ record: id, recordKind: n.kind, change, by, ...(creatorIsBy && str(p.model) && str(p.model) !== by ? { model: str(p.model)! } : {}), ...(forWhom ? { for: forWhom } : {}), at: when, ...(why ? { why } : {}), after: n, file: knowledgeFileOf(n.kind), ...(opts.from ? { from: opts.from } : {}) });
  }
  for (const [id, n] of was) {
    if (now.has(id)) continue;
    out.push({ record: id, recordKind: n.kind, change: "deleted", by: opts.by ?? "unknown", at, ...(opts.why ? { why: opts.why } : {}), file: knowledgeFileOf(n.kind) });
  }
  return out;
}

/** A change as a history month's line (`appendHistory` adds the id). */
export function knowledgeHistoryEntry(c: KnowledgeChange): HistoryEntry {
  const { by, why, at, ...rest } = c;
  return { at, by, ...(why ? { why } : {}), ...rest };
}

/** A history line read back as a change (undefined for a line that isn't one: a merge decision, a summary). */
export function knowledgeChangeOf(e: Record<string, unknown>): (KnowledgeChange & { id?: string }) | undefined {
  if (typeof e.record !== "string" || typeof e.change !== "string" || !(KNOWLEDGE_CHANGES as readonly string[]).includes(e.change)) return undefined;
  return e as unknown as KnowledgeChange & { id?: string };
}

/** Every change in some history months (union by line, in time order), the lines that aren't changes left out. */
export function readKnowledgeHistory(entries: readonly Record<string, unknown>[]): (KnowledgeChange & { id?: string })[] {
  return entries.map(knowledgeChangeOf).filter((c): c is KnowledgeChange & { id?: string } => !!c).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : String(a.id ?? "") < String(b.id ?? "") ? -1 : 1));
}

/** One record's versions, oldest first (each with the record as it became; a delete has none). */
export function recordVersions(changes: readonly KnowledgeChange[], id: string): KnowledgeChange[] {
  return changes.filter((c) => c.record === id);
}

// ---------------------------------------------------------------------------------------------------------------------
// `kb check` (Q0042): a leftover knowledge.jsonl, a record in the wrong file, one file past ~1,000 records.

export interface KnowledgeLayoutFinding {
  severity: "warning";
  code: "knowledge-jsonl-left" | "knowledge-wrong-file" | "knowledge-file-large";
  path: string;
  message: string;
}

/** Findings for one knowledge folder (`dir`, relative; `texts`: its files' text by name). */
export function knowledgeLayoutFindings(dir: string, texts: Readonly<Record<string, string | undefined>>): KnowledgeLayoutFinding[] {
  const out: KnowledgeLayoutFinding[] = [];
  const at = (f: string) => (dir ? `${dir}/${f}` : f);
  if (texts[LEGACY_KNOWLEDGE_FILE] !== undefined) out.push({ severity: "warning", code: "knowledge-jsonl-left", path: at(LEGACY_KNOWLEDGE_FILE), message: "knowledge.jsonl left over: since kbSchemaVersion 20 a knowledge folder keeps its records in one file per kind (Qixi Q0042); run the migration (zhinu kb migrate)" });
  for (const f of KNOWLEDGE_FILES) {
    const t = texts[f];
    if (t === undefined) continue;
    let nodes: KnowledgeNode[];
    try {
      nodes = readKnowledgeFile(t, { fill: false, conflicts: true }).nodes;
    } catch {
      continue; // jsonlFindings says it can't be read
    }
    const wrong = nodes.filter((n) => n.kind !== "conflict" && knowledgeFileOf(n.kind) !== f);
    if (wrong.length) out.push({ severity: "warning", code: "knowledge-wrong-file", path: at(f), message: `${wrong.length} record(s) in the wrong file: ${wrong.slice(0, 5).map((n) => `${n.id} (${n.kind} → ${knowledgeFileOf(n.kind)})`).join(", ")}${wrong.length > 5 ? ", …" : ""}; a save puts them right (Qixi Q0042)` });
    const n = nodes.filter((x) => x.kind !== "conflict").length;
    if (n > KNOWLEDGE_FILE_WARN_RECORDS) out.push({ severity: "warning", code: "knowledge-file-large", path: at(f), message: `${n} records in one knowledge file (past ~${KNOWLEDGE_FILE_WARN_RECORDS}, where a save is felt: Qixi Q0042); worth raising, a later change splits it further or adds an append-only layer` });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Probes (Qixi Q0042): an expected reading becomes a probe point with no copied number. Ben, 2026-12-15: "do we even need
// expected.jsonl if can just lookup real sim results?" A probe says where, under what condition, and which evidence
// gives the value; the value is read live from that source.

/** Where a probe's value comes from. One of: a simulation run (and its `.meas`), a lab capture on a unit, a person. */
export interface ProbeSource {
  /** A simulation run's id (its uuid, or the first 8 hex digits as written in prose). */
  run?: string;
  /** The run's `.meas` name giving the value (`f3db`). */
  measure?: string;
  /** A lab capture or reading's id, on a known good unit. */
  capture?: string;
  unit?: string;
  /** A value a person entered (kept: a person's number is the source, not a copy). */
  person?: { nominal?: number; min?: number; max?: number; method?: string; by?: string };
  /**
   * A value the part's datasheet gives (kept: the maker's figure doesn't go stale as the design changes; the page when
   * the record named one). Batch 38 b7's choice, for Ben to confirm (report, For Ben).
   */
  datasheet?: { nominal?: number; min?: number; max?: number; page?: string };
  /** A value worked out from the design (an equation, the parts' values): a computation, out of date with its basis. */
  calculated?: { nominal?: number; min?: number; max?: number; from?: string };
}

export interface ProbeField {
  quantity: string;
  unit: string;
  condition?: string;
  source?: ProbeSource;
}

const isModelProv = (p: Record<string, unknown> | undefined) => !!p && (p.agent !== undefined || p.model !== undefined || p.origin === "ai");

/**
 * An `expected` record → a `probe` record (kbSchemaVersion 20): its quantity, unit and condition kept; its source read
 * from its `sources` ("simulation run ce282257-… (…; .meas f3db = 2.34175)" → `{ run, measure }`); its number dropped
 * (`dropped`, for the migration's log and backup) unless a person entered it (then the person is the source). No
 * source: the value stays blank (Missing). Any other record is returned as it is.
 */
export function expectedToProbe(node: KnowledgeNode): { node: KnowledgeNode; dropped?: { nominal?: unknown; min?: unknown; max?: unknown; method?: unknown }; source?: ProbeSource } {
  if (node.kind !== "expected") return { node };
  const { expected, ...rest } = node as KnowledgeNode & { expected?: Record<string, unknown>; sources?: unknown };
  const e = (expected && typeof expected === "object" ? expected : {}) as Record<string, unknown>;
  const sources = Array.isArray(rest.sources) ? rest.sources.filter((x): x is string => typeof x === "string") : [];
  let source: ProbeSource | undefined;
  for (const s of sources) {
    const run = /simulation run ([0-9a-f]{8}(?:-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?)/i.exec(s);
    if (!run) continue;
    const meas = /\.meas\s+([A-Za-z_][\w]*)/.exec(s);
    source = { run: run[1]!, ...(meas ? { measure: meas[1]! } : {}) };
    break;
  }
  const num = (v: unknown) => (typeof v === "number" ? v : undefined);
  const values = { ...(num(e.nominal) !== undefined ? { nominal: num(e.nominal) } : {}), ...(num(e.min) !== undefined ? { min: num(e.min) } : {}), ...(num(e.max) !== undefined ? { max: num(e.max) } : {}) };
  const prov = node.prov as Record<string, unknown> | undefined;
  // A person's: provenance naming who (`by`) and no model. A record with no provenance isn't taken as a person's
  // (fixK7: nothing says who entered the number, so it's dropped and logged, never kept as a person's).
  const byPerson = !!prov && typeof prov.by === "string" && !!prov.by && !isModelProv(prov) && Object.keys(values).length > 0;
  const page = /\(p\.?\s*(\d+)\)|\bpage\s+(\d+)/i.exec(typeof node.text === "string" ? node.text : "");
  if (!source && e.method === "datasheet" && Object.keys(values).length) source = { datasheet: { ...values, ...(page ? { page: page[1] ?? page[2]! } : {}) } };
  if (!source && byPerson) source = { person: { ...values, ...(typeof e.method === "string" ? { method: e.method } : {}), ...(typeof prov?.by === "string" ? { by: prov.by } : {}) } };
  if (!source && e.method === "calculated" && Object.keys(values).length) source = { calculated: { ...values, ...(sources[0] ? { from: sources[0] } : {}) } };
  const probe: ProbeField = {
    quantity: typeof e.quantity === "string" ? e.quantity : "",
    unit: typeof e.unit === "string" ? e.unit : "",
    ...(typeof e.condition === "string" && e.condition ? { condition: e.condition } : {}),
    ...(source ? { source } : {}),
  };
  // Dropped: the number unless the source keeps it (a person's, the datasheet's, a calculation). A person's number with a
  // run named is the run's now and is logged as dropped too (fixK7: it was left out without a word).
  const kept = !!(source?.person || source?.datasheet || source?.calculated);
  const dropped = !kept && (Object.keys(values).length || e.method !== undefined) ? { ...values, ...(e.method !== undefined ? { method: e.method } : {}) } : undefined;
  return { node: { ...rest, kind: "probe", probe } as unknown as KnowledgeNode, ...(dropped ? { dropped } : {}), ...(source ? { source } : {}) };
}

const hasNumber = (v: unknown) => !!v && typeof v === "object" && ["nominal", "min", "max", "typ", "value"].some((k) => typeof (v as Record<string, unknown>)[k] === "number");

/**
 * Why an agent's knowledge record isn't written through the engine's node write (`kb write`, the kb MCP server,
 * Niulang), or undefined (batch 38 fixK7). The session's `knowledge.add` / `knowledge.record` already refuse these; the
 * engine's write didn't, so the same rules hold on every path (Qixi Q0042; no invented numbers, Ben 2026-12-14):
 *   - an `expected` record with a number (a copy: write a `probe` naming its source);
 *   - a probe whose source is `person` (only a person enters a value as their own);
 *   - a probe with a number of its own (`expected`) and no source that keeps one (a datasheet page or a calculation);
 *   - an `experience` record without `evidence` (an agent records experience only with evidence it can cite).
 */
export function agentKnowledgeRefusal(node: Record<string, unknown>): string | undefined {
  const kind = node.kind;
  if (kind === "expected" && hasNumber(node.expected)) return "an agent's expected number isn't stored (no copied numbers, Qixi Q0042): write a probe naming its source (a run and its .meas, a capture, the datasheet), or leave the number out and the value stays Missing";
  if (kind === "probe") {
    const probe = (node.probe && typeof node.probe === "object" ? node.probe : {}) as { source?: unknown };
    const src = probe.source && typeof probe.source === "object" ? (probe.source as Record<string, unknown>) : undefined;
    if (src?.person !== undefined) return "only a person enters a value as their own (probe.source.person); an agent names a run, a capture or the datasheet";
    if (hasNumber(node.expected) && !(src?.datasheet || src?.calculated)) return "an agent's probe holds no number of its own (Qixi Q0042): its value is read from its source";
  }
  if (kind === "experience") {
    const fields = (node.fields && typeof node.fields === "object" ? node.fields : {}) as Record<string, unknown>;
    const ev = node.evidence ?? fields.evidence;
    if (!((typeof ev === "string" && ev.trim()) || (Array.isArray(ev) && ev.length))) return "an agent records experience only with the evidence it can cite (evidence: a diagnosis, a capture, a run, a person's words quoted)";
  }
  return undefined;
}
