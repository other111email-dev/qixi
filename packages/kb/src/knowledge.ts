/**
 * The knowledge files (Qixi Q0012, batch 27 e19): `<level>/knowledge/knowledge.jsonl` at any level (a view, a cell, a
 * project, the knowledge base), one node per line sorted by id, written with Q0011's shared writer; big decisions as
 * `<level>/knowledge/decisions/NNNN-slug.md`; the known kinds and relations in `_kb/vocabulary.jsonl`.
 *
 * One node shape (the grammar every kind shares):
 *   id      kept from before (links keep working); new ids are short
 *   kind    an open word: `role`, `behaviour`, `expected`, …, `observation`, `doubt`, `attempt`, `fault-note`
 *   about   subjects, each `{ subject, alias? }`: `part:<id>`, `pin:<id>.<n>`, `net:<part id>.<pin>` (the net that pin is
 *           on), `group:`, `chain:`, `feature:`, `face:`, `cell:`, `unit:`, `instrument:`
 *   title, text (Markdown)
 *   status  `current` (left out) / `superseded` / `retired`; each change an event in `statusHistory` (who, when, why).
 *           Out of date is computed from `basis`, never stored.
 *   basis   a snapshot of what the node describes (`snapshot`), with the commit it last held at when known
 *   links   `[{ rel, to }]`: `because`, `evidence`, `supersedes`, `parent`, …
 *   parts   per-subject values when one statement says different things about its subjects (Qixi Q0013):
 *           `[{ subject, value }]`, e.g. the cube pyramid's four colours in one node
 *   prov    on the line (Q0011, e16's shape), last; `at` lives only here, `model` only when it differs from `by`
 * then the kind's own fields.
 *
 * One statement, one node (Q0013): what a person says at one time about one thing is one node, `about` every subject,
 * `text` the whole statement, `parts` what differs per subject, `words` and `prov` once. Split only for a reason:
 * different sources, different times, or things checked separately (a measurement on each unit). A later change to
 * one part is a new node that `amends` the old one (`links: [{ rel: "amends", to }]`) naming the changed part.
 * `title` is left out when it would only repeat the aliases and the text: the reader builds it (`titleFromAbout`).
 *
 * Portable (D0019): text in, text out.
 */
import { provFromLine, provToLine } from "./view-3d.ts";
import { type JsonlObject, KNOWLEDGE_JSONL_SPEC, readJsonl, VOCABULARY_JSONL_SPEC, writeJsonl } from "./jsonl.ts";

export { KNOWLEDGE_JSONL_SPEC, VOCABULARY_JSONL_SPEC };

/**
 * `knowledge.jsonl`'s header schemaVersion (D0013): 1 is the first (e19); 2 (Qixi Q0026, batch 33 m3): a node may carry
 * a `place` on a page (a note shown on the sheet) and an `audience`. A file is written as v2 only when one of its nodes
 * has a place, so a file without one stays v1 and older readers keep reading it.
 */
export const KNOWLEDGE_SCHEMA_VERSION = 2;
/** The version a file without placed nodes is written as. */
export const KNOWLEDGE_SCHEMA_VERSION_UNPLACED = 1;
export const KNOWLEDGE_FILE = "knowledge.jsonl";
export const KNOWLEDGE_HEADER_KIND = "knowledge";
/** Big design decisions, one Markdown file each (front matter: id, kind: decision, about, status, supersedes, prov). */
export const KNOWLEDGE_DECISIONS_DIR = "decisions";
export const VOCABULARY_PATH = "_kb/vocabulary.jsonl";
export const VOCABULARY_SCHEMA_VERSION = 1;

/** The status a node has when the line doesn't say (left out on writing). */
export const NODE_STATUSES = ["current", "superseded", "retired"] as const;
export type NodeStatus = (typeof NODE_STATUSES)[number];

export interface AboutSubject {
  subject?: string;
  /** Another node, by id. */
  ref?: string;
  alias?: string;
  context?: boolean;
}

export interface NodeLink {
  rel: string;
  to: string;
}

export interface StatusEvent {
  status: NodeStatus;
  by: string;
  at: string;
  why?: string;
}

/** A knowledge node as a line holds it (kind's own fields beside). */
export interface KnowledgeNode extends JsonlObject {
  id: string;
  kind: string;
  about?: AboutSubject[];
  title?: string;
  text?: string;
  status?: NodeStatus;
  statusHistory?: StatusEvent[];
  basis?: { snapshot?: string; commit?: string; [k: string]: unknown };
  links?: NodeLink[];
  /** Per-subject values of one statement (Qixi Q0013). */
  parts?: NodePart[];
  /** Shown on a page (Qixi Q0026, file v2): `{ page, at, style?, box? }`. */
  place?: { page: string; at: { x: number; y: number }; [k: string]: unknown };
  /** Who a shown note is for: everyone, fab, assembly, review, internal (Q0026). */
  audience?: string;
  prov?: Record<string, unknown>;
}

/** What one statement says about one of its subjects (Qixi Q0013): `{ subject: "feature:cube-pyramid-pad-4", value: "red" }`. */
export interface NodePart {
  subject: string;
  value: string;
}


export interface KnowledgeFile {
  header: { kind: string; schemaVersion: number } & Record<string, unknown>;
  nodes: KnowledgeNode[];
}

export class KnowledgeFormatError extends Error {}

/** Read a `knowledge.jsonl`. Conflict records (Q0011) are skipped: the line holds ours until decided. */
export function readKnowledgeFile(text: string, opts: { fill?: boolean; conflicts?: boolean } = {}): KnowledgeFile {
  const doc = readJsonl(text, KNOWLEDGE_JSONL_SPEC, { fill: opts.fill ?? true });
  const header = (doc.header ?? { kind: KNOWLEDGE_HEADER_KIND, schemaVersion: KNOWLEDGE_SCHEMA_VERSION }) as KnowledgeFile["header"];
  if (typeof header.schemaVersion === "number" && header.schemaVersion > KNOWLEDGE_SCHEMA_VERSION) {
    throw new KnowledgeFormatError(`knowledge.jsonl is format v${header.schemaVersion}; this version reads up to v${KNOWLEDGE_SCHEMA_VERSION}. Please update.`);
  }
  return { header, nodes: (opts.conflicts ? doc.objects : doc.objects.filter((o) => o.kind !== "conflict")) as KnowledgeNode[] };
}

/** Write a `knowledge.jsonl`: the header, then one node per line sorted by id, canonical (no diff when nothing changed). */
export function writeKnowledgeFile(nodes: readonly KnowledgeNode[], header: Record<string, unknown> = {}): string {
  const placed = nodes.some((n) => !!n.place);
  return writeJsonl({ header: { ...header, kind: KNOWLEDGE_HEADER_KIND, schemaVersion: placed ? KNOWLEDGE_SCHEMA_VERSION : KNOWLEDGE_SCHEMA_VERSION_UNPLACED }, objects: [...nodes] }, KNOWLEDGE_JSONL_SPEC);
}

/** Add or replace nodes by id in a file's text (a new file when there is none). */
export function upsertKnowledge(text: string | undefined, nodes: readonly KnowledgeNode[]): string {
  const file = text ? readKnowledgeFile(text) : { header: { kind: KNOWLEDGE_HEADER_KIND, schemaVersion: KNOWLEDGE_SCHEMA_VERSION }, nodes: [] };
  const byId = new Map(file.nodes.map((n) => [n.id, n]));
  for (const n of nodes) byId.set(n.id, n);
  const { kind: _k, schemaVersion: _v, ...rest } = file.header;
  return writeKnowledgeFile([...byId.values()], rest);
}

// ---------------------------------------------------------------------------------------------------------------------
// Subjects by id (e19): nets by a pin.

export const partSubject = (id: string) => `part:${id}`;
export const pinSubject = (id: string, pin: string) => `pin:${id}.${pin}`;
/** The net part `id`'s pin `pin` is on (e19: a net has no id of its own; a pin on it names it). */
export const netSubject = (id: string, pin: string) => `net:${id}.${pin}`;

/** `net:<id>.<pin>` → `{ id, pin }` (the pin is after the last dot: part ids have none, pin numbers may). */
export function parsePinKey(key: string): { id: string; pin: string } | undefined {
  const m = /^([^.]+)\.(.+)$/.exec(key);
  return m ? { id: m[1]!, pin: m[2]! } : undefined;
}

export function subjectKind(subject: string): string {
  const i = subject.indexOf(":");
  return i < 0 ? "" : subject.slice(0, i);
}

/**
 * Re-anchor a net (e19, Niulang D0003's way): the net that holds `anchor` now; when that pin went, the net with the most
 * pins in common with the snapshot `was`. `netOfPin`: pin key → net name now; `pinsOfNet`: net name → its pins now.
 * `split` is true when the pins of the snapshot are now on more than one net, or `merged` when the net now holds pins
 * of other nets too (both mark what is about it out of date; the caller compares snapshots for that).
 */
export function reanchorNet(anchor: string, was: readonly string[], netOfPin: (pin: string) => string | undefined, pinsOfNet: (net: string) => readonly string[]): { net?: string; anchor?: string; how: "pin" | "overlap" | "lost" } {
  const now = netOfPin(anchor);
  if (now !== undefined) return { net: now, anchor, how: "pin" };
  const counts = new Map<string, number>();
  for (const p of was) {
    const n = netOfPin(p);
    if (n !== undefined) counts.set(n, (counts.get(n) ?? 0) + 1);
  }
  let best: string | undefined, bestN = 0;
  for (const [n, c] of [...counts].sort((a, b) => (a[0] < b[0] ? -1 : 1))) if (c > bestN) { best = n; bestN = c; }
  // At least half of the pins it was about must be on that net: one pin of three landing on GND is a guess.
  if (best === undefined || bestN * 2 < was.length) return { how: "lost" };
  const pins = [...pinsOfNet(best)].sort();
  const keep = was.filter((p) => pins.includes(p)).sort()[0] ?? pins[0];
  return { net: best, ...(keep ? { anchor: keep } : {}), how: "overlap" };
}

// ---------------------------------------------------------------------------------------------------------------------
// Doubts (e19): added, never edited into what they doubt.

/** Whether a doubt applies to a node: it is about the node's id, or about its instrument with the node's time in its window. */
export function doubtApplies(doubt: KnowledgeNode, node: KnowledgeNode): boolean {
  if (doubt.kind !== "doubt" || doubt.id === node.id) return false;
  for (const a of doubt.about ?? []) {
    if (a.ref === node.id) return true;
    if (a.subject === `node:${node.id}`) return true;
    if (a.subject?.startsWith("instrument:")) {
      const inst = a.subject.slice("instrument:".length);
      const used = typeof node.instrument === "string" ? node.instrument : (node.instrument as { id?: string } | undefined)?.id;
      if (used !== inst) continue;
      const w = doubt.window as [string, string] | undefined;
      if (!w) return true;
      const at = String(node.at ?? (node.prov as { at?: string } | undefined)?.at ?? "").slice(0, 10);
      if (at && at >= w[0] && at <= w[1]) return true;
    }
  }
  return false;
}

/** Every doubt that applies to each node, by node id (nodes without one are left out). */
export function doubtsOf(nodes: readonly KnowledgeNode[]): Map<string, string[]> {
  const doubts = nodes.filter((n) => n.kind === "doubt" && n.status !== "retired");
  const out = new Map<string, string[]>();
  if (!doubts.length) return out;
  for (const n of nodes) for (const d of doubts) if (doubtApplies(d, n)) (out.get(n.id) ?? out.set(n.id, []).get(n.id)!).push(d.id);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Short ids for new nodes (existing ids are kept).

/** A short id not in `taken`: 4 hex digits, longer when needed. */
export function shortNodeId(taken: (id: string) => boolean, random: () => number = Math.random): string {
  for (let len = 4; ; len++) {
    for (let i = 0; i < 16; i++) {
      const id = Math.floor(random() * 16 ** len).toString(16).padStart(len, "0");
      if (!taken(id)) return id;
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The vocabulary (e19): an open list of plain words. An unknown word is indexed and shown like any node; `kb check`
// lists it as information, not an error. Old words stay with `deprecated: use <other>` so old nodes still read.

export interface VocabularyWord extends JsonlObject {
  id: string;
  /** `kind` or `relation`. */
  kind: "kind" | "relation";
  word: string;
  definition: string;
  /** The word's own fields, when code computes with them (name → what it holds). */
  fields?: Record<string, string>;
  deprecated?: string;
}

const kindWord = (word: string, definition: string, fields?: Record<string, string>, deprecated?: string): VocabularyWord =>
  ({ id: `kind:${word}`, kind: "kind", word, definition, ...(fields ? { fields } : {}), ...(deprecated ? { deprecated } : {}) });
const relWord = (word: string, definition: string): VocabularyWord => ({ id: `relation:${word}`, kind: "relation", word, definition });

/** Shipped with Zhinü, seeded into each knowledge base (a knowledge base adds its own words). */
export const DEFAULT_VOCABULARY: readonly VocabularyWord[] = [
  kindWord("role", "What a part, pin, net or group is for (\"grid leak for V1A\"): an interpretation, not a decision."),
  kindWord("behaviour", "How it works, what it does to the signal."),
  kindWord("expected", "A value to measure, with how it was obtained (before kbSchemaVersion 20; each became a `probe`, its copied number dropped: Qixi Q0042).", { expected: "quantity, unit, nominal / min / max, condition, method" }, "use probe"),
  kindWord("probe", "A probe point (Qixi Q0042, probes.jsonl): where to measure (pin, net, test point), under what condition, and which evidence gives the value; the value is read live from that source, never copied in. No source: the value stays blank, said as Missing.", { probe: "at (where), quantity, unit, condition, source: { run, measure } (a simulation run and its .meas), { lab, unit, capture } (a measurement on a known good unit) or { person, nominal / min / max } (a value a person entered)" }),
  kindWord("overview", "A cell's overview (Qixi Q0042, b6's wiki home): its purpose, what it does, how it works, its limits. Written by a person or an agent; no value without a firm basis.", { purpose: "what the cell is for", function: "what it does", how: "how it works", limits: "limits and assumptions", looked: "a library part (Qixi Q0597): the day somebody looked for published uses, troubles and errata, { uses, troubles, errata }, so that \"found none\" differs from \"nobody looked\"", source: "where it stands: the maker's sheet (document, rev, page), a public page (report, url, opened, sure), a board (measured, setup) or a claim of the datasheet view ({ claim: its id })" }),
  kindWord("used-in", "A published project that uses this part or cell (Qixi Q0597). Nothing is guessed: what isn't known is left out.", { project: "its name", url: "its public page", what: "what the project is", role: "what the part does there, from the schematic or the project's own text", schematic: "where it was seen, a link fixed to one commit", opened: "the day it was read" }),
  kindWord("experience", "What people learned from using a part or cell, not from its datasheet (Qixi Q0042): quirks, finicky handling, field failures, workarounds, \"works but …\". A person writes it freely; an agent only with evidence it can cite (a diagnosis, a capture, a run, a person's words quoted), never generalised beyond it.", { seen: "where it was seen: project, unit serial, diagnosis, capture or run (any that apply)", evidence: "what an agent cites (required for an agent)" }),
  kindWord("talk", "A topic on a wiki page's Talk (Qixi Q0042, talk.jsonl): by a person or an agent, optionally pointing at one record on the page; verdicts and disputes post here on their own.", { page: "the page (a subject, `cell:` for the home, or a record id)", record: "the record it is about", state: "open / resolved", auto: "verdict / dispute when posted by code" }),
  kindWord("talk-reply", "A reply in a Talk topic (Qixi Q0042), linked to its topic (`reply-to`)."),
  kindWord("failure", "What goes wrong if it fails or drifts, and the symptoms."),
  kindWord("note", "Anything else worth knowing; with a `place` it shows on its page (Qixi Q0026: sheet text is a note).", { place: "page, at (mm), style, box: where it shows on the sheet", audience: "everyone, fab, assembly, review or internal", from: "kicad / sheet-text / ink: where it came from", kicad: "the KiCad text item it was read from" }),
  kindWord("equation", "A governing equation in LaTeX, what its symbols mean, what it assumes.", { equation: "latex, where, model, assumptions" }),
  kindWord("decision", "Why something is the way it is: a small one as a line, a big one as knowledge/decisions/NNNN-slug.md.", { title: "the choice", context: "why it came up", alternatives: "what else was considered", consequences: "what follows" }),
  kindWord("group", "Parts, pins and nets that work as one function; members inherit its facts.", { function: "what kind of function", parent: "the group it is inside" }),
  kindWord("walkthrough", "An ordered tour through the schematic, played like slides.", { flavour: "debug, probe or explain (step cards, D0493; none: a walkthrough)", steps: "anchor, title, text, highlight, bullets, marks (probe pairs, arrows, circles, highlights)" }),
  kindWord("assembly-walkthrough", "A walkthrough of an assembly in 3D (Niulang 0260), played step by step in its 3D view: which parts a step is about, which are already in place, apart or together. What nobody gave stays blank.", { assembly: "the assembly cell", order: "build (put together step by step) or explain (the finished assembly)", steps: "title, text, parts, placed, state, direction (the side its parts come from), way (what the clash check said of it), look (the angle), was (the parts as they were when the step was written)", proposed: "who proposed it and from what, until a person keeps it" }),
  kindWord("interface", "Something that must line up between two cells or views (a board's hole on a standoff).", { sides: "each side's cell and what on it", tolerance: "mm" }),
  kindWord("measurement", "A dimension or reading kept with the design."),
  kindWord("observation", "What was seen on a unit, by whom, how (qualitative or measured), with the instrument and its calibration then.", { method: "qualitative / measured", instrument: "its id", calibration: "its state then", conditions: "under what", value: "the reading, if any", unit: "the unit's serial" }),
  kindWord("doubt", "A doubt about other nodes or a selector (an instrument over a time window); those then show as doubtful.", { window: "[from, to] dates", instrument: "the instrument doubted" }),
  kindWord("attempt", "What was tried, where (tag tried/<slug>), the evidence, the outcome and why. Always on main.", { where: "tried/<slug>", outcome: "what happened", why: "why it was dropped or kept" }),
  kindWord("fault-note", "A person's or agent's change to a generated FMEA row (severity, a note, a dispute), keyed by the row's id.", { row: "the FMEA row's id", severity: "1–10", level: "a check of the row", dispute: "why not" }, "use failure-mode"),
  kindWord("answer-template", "A technician answer template (layer 7, Qixi Q0039, H4): a question pattern with slots (\"no output at {stage}\") and the words of the answer, rendered by code from the chain, expected readings and FMEA rows; reviewed translations kept with it.", { chain: "the chain it is for (any when absent)", lang: "the language of its words", template: "question, intro, step, causes, outro (with {slots})", translations: "other languages' words, a person's reviewed" }),
  kindWord("answer-override", "A hand-corrected technician answer for one template, chain stage and language, with its reason (Qixi Q0039, H4).", { template: "the template's id", chain: "the chain's id", stage: "the stage's id", lang: "the language", reason: "why the rendered answer was corrected", inputs: "the rendered answer's key it corrects" }),
  kindWord("failure-mode", "An FMEA row (layer 5, Qixi Q0039): a part or feature failing one way, on which chain stages, pointing to the run that shows its effect; severity, effect words, detection and notes when someone judges them.", { row: "the fault library's row id", mode: "the failure mode", cause: "where it comes from", stages: "chain stages it is on", effect: "pointer: library row, circuit, basis (never a number)", severity: "1–10, judged", effectText: "effect in someone's words", detect: "how to detect it", note: "a note", outOfDate: "why the judgement may no longer hold" }),
  kindWord("intent", "Niulang: what a feature or body is for.", undefined, "use role"),
  kindWord("fact", "Niulang: a value about a part (a height above the board).", { claims: "values the engine compares" }),
  kindWord("question", "A review comment (Qixi Q0024, was D0056's comments.json): a question or remark about a part, pin, net or place, for people to answer and resolve.", { anchor: "the place it is on (a point, a wire, a pad, …) when that isn't a subject", state: "open / resolved", resolved: "who resolved it, when" }),
  kindWord("reply", "A reply in a review comment's thread (Qixi Q0024), linked to its question (`reply-to`)."),
  kindWord("export-notes", "Which notes on the sheet an export carries (Qixi Q0026), one per target (kicad, pdf, fab); nothing goes out unless picked.", { target: "kicad, pdf or fab", notes: "the picked node ids", kinds: "kind filter shown", audiences: "audience filter shown", purpose: "what an agent proposed it for" }),
  kindWord("release-rules", "Which parts and groups are critical for a release, and whether blockers stop an export."),
  relWord("because", "The decision behind this node."),
  relWord("evidence", "A sim, reading or measurement that supports it."),
  relWord("supersedes", "The node this one replaces (it stays, superseded)."),
  relWord("amends", "The node this one changes for some of its subjects (named in this node's `parts`); the old node stays and shows as amended for those subjects. A person's change (Qixi Q0013)."),
  relWord("parent", "The group this group is inside."),
  relWord("doubts", "What a doubt is about."),
  relWord("reply-to", "The question a reply answers (Qixi Q0024)."),
];

export function vocabularyText(words: readonly VocabularyWord[] = DEFAULT_VOCABULARY): string {
  return writeJsonl({ header: { kind: "vocabulary", schemaVersion: VOCABULARY_SCHEMA_VERSION }, objects: [...words] }, VOCABULARY_JSONL_SPEC);
}

export function readVocabulary(text: string): VocabularyWord[] {
  return readJsonl(text, VOCABULARY_JSONL_SPEC).objects.filter((o) => o.kind === "kind" || o.kind === "relation") as VocabularyWord[];
}

/** The defaults with a knowledge base's own words added (theirs win). */
export function mergedVocabulary(own: readonly VocabularyWord[]): VocabularyWord[] {
  const by = new Map(DEFAULT_VOCABULARY.map((w) => [w.id, w]));
  for (const w of own) by.set(w.id, w);
  return [...by.values()];
}

/** Kinds no vocabulary knows (for `kb check`: information, not errors). */
export function unknownKinds(nodes: readonly { kind: string }[], words: readonly VocabularyWord[]): string[] {
  const known = new Set(words.filter((w) => w.kind === "kind").map((w) => w.word));
  return [...new Set(nodes.map((n) => n.kind).filter((k) => !known.has(k)))].sort();
}

// ---------------------------------------------------------------------------------------------------------------------
// Provenance on the line (Q0011): D0016's `provenance` object, as Niulang and the engine's writer stamp it
// (by, date / at, origin, model, on_behalf_of, verification), is `prov` on a knowledge line: `date` → `at`,
// `on_behalf_of` → `for`, the rest as it is (lossless both ways).

/** The same mapping as the view files' (F3, view-3d.ts), so every `.jsonl` writes provenance one way. */
export function provToKnowledgeLine(p: Record<string, unknown>): Record<string, unknown> {
  return provToLine(p) ?? {};
}

export function provFromKnowledgeLine(p: Record<string, unknown>): Record<string, unknown> {
  return provFromLine(p) ?? {};
}

/**
 * A node with D0016's `provenance` as a knowledge line (`prov`). No stored copies (Q0013): `prov.model` only when it
 * differs from `prov.by` (readers take `model ?? by`).
 */
export function nodeToKnowledgeLine<T extends Record<string, unknown>>(n: T): Record<string, unknown> {
  const { provenance, ...rest } = n;
  if (!provenance || typeof provenance !== "object" || Array.isArray(provenance)) return rest;
  const prov = provToKnowledgeLine(provenance as Record<string, unknown>);
  if (prov.model !== undefined && prov.model === prov.by) delete prov.model;
  return { ...rest, prov };
}

/** A knowledge line as a node with D0016's `provenance` (what Niulang's schemas read). */
export function nodeFromKnowledgeLine<T extends Record<string, unknown>>(l: T): Record<string, unknown> {
  const { prov, ...rest } = l;
  return prov && typeof prov === "object" && !Array.isArray(prov) ? { ...rest, provenance: provFromKnowledgeLine(prov as Record<string, unknown>) } : rest;
}
