/**
 * The Knowledge wiki (Qixi Q0043, batch 38 b6): a cell's knowledge as pages a person browses, like a Wikipedia article.
 * Derived from the knowledge folder (Q0042: records by kind, `history/`, `talk.jsonl`) and the cell's own files (its
 * netlist, its 3D model, its README), never stored: every page is built when it is asked for, so it can't drift.
 *
 * Ben, 2026-12-15: "maybe we can make a wiki that you can click links to browse. have indexes for components, groups,
 * etc?"; "once click into a page, i wouldn't have card anymore. i'd just render it as markdown like wikipedia"; "wiki
 * also has that info box. maybe we can automatically fill those in, hopefully not too much load (but if slow then not
 * worth it)". Approved mockup: apps/zhinu/docs/mockups/knowledge-wiki-batch-38.html (revision 5).
 *
 * Pure (portable, D0019): the host reads the files and hands them in (`WikiSource`); `wikiIndex` builds the lookups
 * once per folder stamp; `wikiPage` / `wikiTalk` / `wikiHistory` / `wikiInfo` are lookups on it (the infobox included:
 * plain code, no model call). Agents read the same pages through the command API (`knowledge.wiki`).
 *
 * Pages are keyed by what they are about: `home`, an index (`parts`, `nets`, … `features`, …), or a subject
 * (`part:<symbol uuid>`, `net:<name>`, `group:<record id>`, `chain:<id>`, `equation:<id>`, `record:<id>` for any other
 * record, `feature:<id>`, `body:<id>`, `face:<id>`, `mate:<id>`, `interface:<id>`, `measurement:<id>`, `intent:<id>`).
 * Prose holds only wiki links (`{ to }`); Qixi's own buttons are pills in the infobox's "In Qixi" row (`WikiAct`).
 */
import { USED_IN_KIND, type UsedIn, usedInProblem } from "./used-in.ts";
import { type WikiAbsent, chapterHits, chapterPage, type WikiCircuit, datasheetNav, errataNav, hasDatasheet, inDatasheet, makersErrata, plainBlocks, troubles, type WikiRegister, type WikiChapterFiles, type WikiChapters, wikiChapters, WIKI_CHAPTERS, type WikiCurve, type WikiFault, type WikiOnBoard, type WikiValues } from "./wiki-chapters.ts";
import type { KnowledgeChange, ProbeField, ProbeSource } from "./knowledge-files.ts";
import type { AboutSubject, KnowledgeNode } from "./knowledge.ts";

// ---------------------------------------------------------------------------------------------------------------------
// What the host hands in
// ---------------------------------------------------------------------------------------------------------------------

/** The cell's plain netlist (`views/schematic/derived/netlist.json`, core's PlainNetlist; only what the wiki reads). */
export interface WikiNetlist {
  /** `library`: the library part it was placed from (`<library>:<cell>`, its binding, D0206), when that isn't its `libId` (a family placed on a generic symbol). */
  parts: { ref: string; value: string; libId: string; library?: string; footprint?: string; ids: string[]; pins: { pin: string; name: string; net: string }[]; datasheet?: string; fields?: Record<string, string>; made?: WikiMade }[];
  nets: { name: string; power: boolean; pins: string[] }[];
}

/**
 * Who made a part, feature or face and who changed it last, with its verification (the object's own provenance, D0016),
 * as the host reads it. The card's History showed this until the card went to the basics (Qixi Q0047, fixK9); the
 * page's infobox shows it now.
 */
export interface WikiMade {
  by: string;
  at?: string;
  why?: string;
  changedBy?: string;
  changedAt?: string;
  /** Its verification in words ("verified by Ben", "unverified"). */
  verification?: string;
}

/** Niulang's model of the cell, read from `views/3d/3d.jsonl` and `views/assembly/assembly.jsonl` (lines as written). */
export interface WikiModel {
  bodies?: { id: string; title?: string; features?: string[]; material?: string; mass?: string }[];
  features?: { id: string; title?: string; feature?: string; body?: string; sketch?: string; suppressed?: boolean; params?: Record<string, unknown>; made?: WikiMade; reasons?: { text: string; by: string; at?: string; action?: string; proposed?: boolean }[] }[];
  faces?: { id: string; name?: string; body?: string; feature?: string; made?: WikiMade }[];
  sketches?: { id: string; title?: string }[];
  instances?: { id: string; name?: string; cell?: string }[];
  mates?: { id: string; title?: string; kind?: string; a?: string; b?: string; text?: string }[];
  /** The cell has a drawing view. */
  drawing?: boolean;
}

/** A probe's value from its source, read live by the host (Q0042: never a copied number). */
export interface WikiLive {
  value?: string;
  /** The run folder (`views/simulation/runs/<dir>`) the value came from. */
  run?: string;
  outOfDate?: boolean;
}

/** A library part's experience records, for a placed part's "Known from experience" (read live, never copied). */
export interface WikiExperience {
  /** The library cell's knowledge base path (`libraries/<lib>/<cell>`), for the link to its wiki. */
  dir: string;
  name: string;
  nodes: KnowledgeNode[];
}

export interface WikiSource {
  /** The cell's folder from the knowledge base's top (`projects/ecc83/ecc83-ladder`, `libraries/parts/GL55-GL56`). */
  dir: string;
  name: string;
  /** A library cell (placeable part), a testbench, or a project cell. */
  kind: "project" | "library" | "testbench";
  /** README front matter (description, maker, mpn, package, datasheet, tests / fits / testbench_for …). */
  readme?: Record<string, unknown>;
  /** The folder's records (every kind file, one list; `talk` and `talk-reply` included). */
  nodes: readonly KnowledgeNode[];
  /** The folder's knowledge history, oldest first (`knowledge/history/`). */
  history?: readonly (KnowledgeChange & { id?: string })[];
  netlist?: WikiNetlist;
  model?: WikiModel;
  /** The cell's views (`views/<name>/` folder names). */
  views?: readonly string[];
  /** Simulation run ids → their folder (`views/simulation/runs/<dir>`), for "Open run" and probe links. */
  runs?: Readonly<Record<string, string>>;
  /** Live probe values by probe record id. */
  live?: Readonly<Record<string, WikiLive>>;
  /** Library experience by placed part's library part (its binding, else its library id: `ecc83-pp:R`, `parts:GL55-GL56`). */
  experience?: Readonly<Record<string, WikiExperience>>;
  /** Testbenches that test this library part: name and folder. */
  benches?: readonly { name: string; dir: string }[];
  /** The part's datasheet, registers and errata files, as read (Qixi Q0597). */
  chapters?: WikiChapterFiles;
}

// ---------------------------------------------------------------------------------------------------------------------
// What a page is
// ---------------------------------------------------------------------------------------------------------------------

/** A run of text, or a wiki link to another page (`to`: a page key, or `run:<id>` / `datasheet:` acting links). */
export type WikiInline = string | { to: string; text: string; /** What it says when pointed at. */ title?: string; /** A mark about the reading or the chip's faults, apart from the text it stands in (Qixi Q0597). */ inside?: true };

export type WikiBlock =
  | { h: string; id?: string; inside?: true }
  /** A heading under a heading. */
  | { sub: WikiInline[]; id?: string }
  | { p: WikiInline[]; muted?: boolean }
  | { list: WikiInline[][]; ordered?: boolean }
  | { table: { head: string[]; rows: WikiInline[][][] } }
  | { math: string }
  | { items: WikiItem[] }
  /** A part's datasheet, registers and errata (Qixi Q0597, wiki-chapters.ts). */
  | { values: WikiValues }
  | { curves: WikiCurve[] }
  | { circuits: WikiCircuit[] }
  | { register: WikiRegister }
  | { fault: WikiFault };

/** One entry of a descriptive index (List or Tiles). */
export interface WikiItem {
  to: string;
  title: string;
  line?: string;
  /** `line` is TeX: a window draws it, a text reader shows it as it is. */
  math?: true;
  facts?: string;
}

/** What a pill does (the app carries it out; showing never moves the view, Q0044). */
export type WikiAct =
  | { act: "show"; refs: string[]; ids: string[] }
  | { act: "walk"; chain: string }
  | { act: "run"; run: string; dir: string }
  | { act: "datasheet"; target: string; page?: string }
  | { act: "schematic" }
  | { act: "library"; dir: string }
  | { act: "show3d"; subject: string }
  | { act: "sketch"; id: string }
  | { act: "drawing" }
  /** An address outside Qixi: a new browser tab. */
  | { act: "link"; url: string }
  | { act: "assembly"; cell?: string }
  | { act: "wiki"; dir: string; page?: string };

export interface WikiPill {
  label: string;
  hint: string;
  do: WikiAct;
}

export type WikiInfoRow = { section: string; inside?: true } | { label: string; value: WikiInline[]; missing?: boolean };

export interface WikiInfobox {
  title: string;
  rows: WikiInfoRow[];
  pills: WikiPill[];
}

export interface WikiNavEntry {
  key: string;
  label: string;
  count?: number;
  /** A line before it in the list. */
  sep?: boolean;
  /** A section of this page (Qixi Q0597): drawn under it, or the whole list in the Datasheet window. */
  in?: string;
  /** Usual for this kind of part and not on the page: "not read", "not given" (by the maker) or "left out". */
  absent?: WikiAbsent;
  /** The cell's other window: Datasheet from Knowledge, Knowledge from Datasheet. */
  other?: true;
}

export interface WikiPage {
  key: string;
  title: string;
  /** The line under the title ("100K resistor in Output coupling …"). */
  lede?: WikiInline[];
  /** Breadcrumbs after the cell's name ("Parts", "R3"). */
  crumbs: string[];
  /** The index the page sits under (nav highlight). */
  under: string;
  /** Indexes have no tabs (no Talk or History of their own). */
  index?: { mode: "items" | "table" };
  infobox?: WikiInfobox;
  blocks: WikiBlock[];
  /** There is nothing of this to show: only a line that says so. */
  missing?: true;
  /** Record ids on the page (History, Talk, Page information). */
  records: string[];
}

// ---------------------------------------------------------------------------------------------------------------------
// The index: built once per folder stamp, then every page is a lookup
// ---------------------------------------------------------------------------------------------------------------------

type Part = WikiNetlist["parts"][number];

export interface WikiIndex {
  src: WikiSource;
  byId: Map<string, KnowledgeNode>;
  byKind: Map<string, KnowledgeNode[]>;
  /** Symbol uuid → part. */
  partOfUuid: Map<string, Part>;
  partOfRef: Map<string, Part>;
  /** `<uuid>.<pin>` → net name. */
  netOfPin: Map<string, string>;
  netByName: Map<string, WikiNetlist["nets"][number]>;
  /** Page key → record ids about it (part / net / group / chain / … pages). */
  aboutPage: Map<string, string[]>;
  /** Record id → the page keys it is about. */
  pagesOf: Map<string, string[]>;
  /** Talk topics and replies by page key. */
  talk: Map<string, KnowledgeNode[]>;
  /** The part's datasheet, registers and errata, when it has such files. */
  chapters?: WikiChapters;
}

const DESCRIPTIVE_INDEXES = ["parts", "nets", "groups", "chains", "equations", "answers", "notes", "features", "bodies", "faces", "interfaces", "mates", "measurements", "intent", "decisions", "experience"] as const;
export const WIKI_TABLE_INDEXES = ["probes", "fmea"] as const;
export const WIKI_INDEXES = [...DESCRIPTIVE_INDEXES, ...WIKI_TABLE_INDEXES] as const;
export type WikiIndexKey = (typeof WIKI_INDEXES)[number];

const INDEX_WORD: Record<WikiIndexKey, string> = {
  parts: "Parts", nets: "Nets", groups: "Groups", chains: "Chains", equations: "Equations", probes: "Probes", fmea: "FMEA", answers: "Technician answers", notes: "Notes",
  features: "Features", bodies: "Bodies", faces: "Faces", interfaces: "Interfaces", mates: "Mates", measurements: "Measurements", intent: "Design intent", decisions: "Decisions",
  experience: "From experience",
};
/** The kinds an index lists (records), when it lists records. */
const INDEX_KINDS: Partial<Record<WikiIndexKey, string[]>> = {
  groups: ["group"], chains: ["chain"], equations: ["equation"], probes: ["probe", "expected"], fmea: ["failure-mode", "failure"], answers: ["answer-template", "answer-override", "walkthrough", "assembly-walkthrough"],
  interfaces: ["interface"], measurements: ["measurement"], intent: ["intent"], decisions: ["decision"], experience: ["experience"],
  notes: ["note", "fact", "export-notes", "observation", "doubt", "attempt", "question", "reply", "behaviour", "fault-note", "release-rules"],
};
/** A record of this kind gets a page of its own under this index. */
const RECORD_PAGE: Record<string, { prefix: string; under: WikiIndexKey }> = {
  group: { prefix: "group", under: "groups" },
  chain: { prefix: "chain", under: "chains" },
  equation: { prefix: "equation", under: "equations" },
  interface: { prefix: "interface", under: "interfaces" },
  measurement: { prefix: "measurement", under: "measurements" },
  intent: { prefix: "intent", under: "intent" },
};

const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

/** A part's page key: its first unit's uuid (any unit's uuid opens it). */
const partKeyOf = (p: Part | undefined): string | undefined => (p ? `part:${p.ids[0] ?? p.ref}` : undefined);

/** A subject string's key on the wiki (`part:<uuid>` → its part's page (any unit), `pin:<uuid>.3` → its part, `net:<uuid>.1` → `net:<name>`). */
function pageOfSubject(ix: Pick<WikiIndex, "partOfUuid" | "netOfPin" | "byId">, s: AboutSubject): string | undefined {
  const subject = str(s.subject);
  if (subject) {
    const at = subject.indexOf(":");
    const kind = subject.slice(0, at);
    const rest = subject.slice(at + 1);
    // Any unit's uuid is its part's one page (`part:<first unit's uuid>`, as partPage keys it): U1B's facts are on U1's
    // page (fixK9; the card showed every unit's facts, and the page must too).
    if (kind === "part") return partKeyOf(ix.partOfUuid.get(rest));
    if (kind === "pin") return partKeyOf(ix.partOfUuid.get(rest.slice(0, rest.lastIndexOf("."))));
    if (kind === "net") {
      const name = ix.netOfPin.get(rest) ?? (rest.includes("/") ? rest.slice(rest.lastIndexOf("/") + 1) : undefined);
      return name ? `net:${name}` : str(s.alias) ? `net:${s.alias}` : undefined;
    }
    if (kind === "group" || kind === "chain") return ix.byId.has(rest) ? `${kind}:${rest}` : undefined;
    if (kind === "feature" || kind === "body") return `${kind}:${rest}`;
  }
  return undefined;
}

/** Build the lookups (once per folder stamp; the host caches it). */
export function wikiIndex(src: WikiSource): WikiIndex {
  const byId = new Map<string, KnowledgeNode>();
  const byKind = new Map<string, KnowledgeNode[]>();
  const talk = new Map<string, KnowledgeNode[]>();
  for (const n of src.nodes) {
    if (!n || typeof n.id !== "string") continue;
    byId.set(n.id, n);
    const list = byKind.get(n.kind) ?? [];
    list.push(n);
    byKind.set(n.kind, list);
  }
  const partOfUuid = new Map<string, Part>();
  const partOfRef = new Map<string, Part>();
  const netOfPin = new Map<string, string>();
  const netByName = new Map<string, WikiNetlist["nets"][number]>();
  for (const p of src.netlist?.parts ?? []) {
    partOfRef.set(p.ref, p);
    for (const id of p.ids) {
      partOfUuid.set(id, p);
      for (const pin of p.pins) if (pin.net) netOfPin.set(`${id}.${pin.pin}`, pin.net);
    }
  }
  for (const n of src.netlist?.nets ?? []) netByName.set(n.name, n);
  const ix: WikiIndex = { src, byId, byKind, partOfUuid, partOfRef, netOfPin, netByName, aboutPage: new Map(), pagesOf: new Map(), talk };
  const add = (page: string, id: string) => {
    const list = ix.aboutPage.get(page) ?? [];
    if (!list.includes(id)) list.push(id);
    ix.aboutPage.set(page, list);
    const back = ix.pagesOf.get(id) ?? [];
    if (!back.includes(page)) back.push(page);
    ix.pagesOf.set(id, back);
  };
  for (const n of byId.values()) {
    if (n.kind === "talk" || n.kind === "talk-reply") {
      const page = str((n as { page?: unknown }).page) ?? (n.kind === "talk-reply" ? str(byId.get(String((n as { topic?: unknown }).topic ?? ""))?.page as unknown) : undefined) ?? "home";
      const list = talk.get(page) ?? [];
      list.push(n);
      talk.set(page, list);
      continue;
    }
    const own = recordPageKey(n);
    if (own) add(own, n.id);
    if (n.kind === "overview") add("home", n.id);
    for (const s of arr<AboutSubject>(n.about)) {
      const page = pageOfSubject(ix, s);
      if (page && page !== own) add(page, n.id);
    }
    // Failure modes are about their part (`part:`); chain stages name the chain.
    for (const st of arr<{ chain?: string }>((n as { stages?: unknown }).stages)) if (st.chain && byId.has(st.chain)) add(`chain:${st.chain}`, n.id);
  }
  if (src.chapters) ix.chapters = wikiChapters(src.chapters);
  return ix;
}

/** The page a record has of its own (a group's, a chain's …), if any. */
export function recordPageKey(n: KnowledgeNode): string | undefined {
  const own = RECORD_PAGE[n.kind];
  return own ? `${own.prefix}:${n.id}` : undefined;
}

// ---------------------------------------------------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------------------------------------------------

/** A record's name in a list or a link: its title, else the first words of its text. */
export function recordTitle(n: KnowledgeNode): string {
  const t = str(n.title) ?? str((n as { name?: unknown }).name) ?? str((n as { label?: unknown }).label);
  if (t) return t;
  const text = str(n.text) ?? "";
  const first = text.split(/(?<=[.:;])\s/)[0] ?? text;
  return first.length > 70 ? `${first.slice(0, 67).trimEnd()}…` : first || n.id;
}

/** The first sentence of a text. */
function firstSentence(text: string | undefined): string | undefined {
  if (!text) return undefined;
  const s = text.split(/(?<=\.)\s/)[0] ?? text;
  return s.length > 160 ? `${s.slice(0, 157).trimEnd()}…` : s;
}

const aliasOf = (n: KnowledgeNode, kind: string): string[] => arr<AboutSubject>(n.about).filter((a) => str(a.subject)?.startsWith(`${kind}:`) || (!a.subject && kind === "part")).map((a) => str(a.alias) ?? "").filter(Boolean);

/** Who: a person's handle or a model id, from the record's provenance. */
export function authorOf(n: KnowledgeNode | undefined): string {
  const p = (n?.prov ?? {}) as Record<string, unknown>;
  return str(p.model) ?? str((p.agent as Record<string, unknown> | undefined)?.model) ?? str(p.by) ?? str((n as { saidBy?: unknown } | undefined)?.saidBy) ?? "unknown";
}
/** A model id rather than a person's handle (a change's `by`; Q0016: agents write their model id). */
const isModelId = (by: string) => /^(claude|gpt|o\d|qwen|llama|gemini|mistral|deepseek|phi|gemma)/i.test(by);
/** Whether the record was written by a model. */
export function byModel(n: KnowledgeNode | undefined): boolean {
  const p = (n?.prov ?? {}) as Record<string, unknown>;
  return p.agent !== undefined || p.model !== undefined || p.origin === "ai" || isModelId(String(p.by ?? ""));
}

export interface WikiVerdict {
  at?: string;
  by: string;
  /** A person or a model. */
  who: "person" | "model";
  level: string;
  note?: string;
  how?: string;
  /** It came in a project file (Q0063): whose. `by` says so too. */
  said?: string;
}

/** A record's verdicts (v1, Q0040: `prov.ver.history`), oldest first. */
export function verdictsOf(n: KnowledgeNode): WikiVerdict[] {
  const ver = ((n.prov ?? {}) as { ver?: { history?: unknown } }).ver;
  return arr<Record<string, unknown>>(ver?.history).map((h) => ({
    ...(str(h.at) ? { at: str(h.at)! } : {}),
    by: `${str(h.by) ?? "unknown"}${str(h.said) ? `, says ${str(h.said)}'s file` : ""}`,
    ...(str(h.said) ? { said: str(h.said)! } : {}),
    // Only a model's verdict says `kind: "model"`; a person's has no kind (packages/core/src/provenance.ts), so absent is a person (b9 fix).
    who: h.kind === "model" ? ("model" as const) : ("person" as const),
    level: str(h.level) ?? "unverified",
    ...(str(h.note) ? { note: str(h.note)! } : {}),
    ...(str(h.how) ? { how: str(h.how)! } : {}),
  }));
}
/** The record's verification now: a person's last verdict settles it, else the last verdict, else unverified. */
export function levelOf(n: KnowledgeNode): { level: string; by?: string; who?: "person" | "model" } {
  const every = verdictsOf(n), v = every.filter((x) => !x.said);
  // Only told by a project file: nothing here is verified by it; a doubt stands.
  const told = every.at(-1);
  if (!v.length && told?.said) return { level: told.level === "disputed" ? "disputed" : "unverified", by: told.by };
  const person = [...v].reverse().find((x) => x.who === "person");
  const last = person ?? v[v.length - 1];
  const flat = ((n.prov ?? {}) as { verification?: { level?: string; by?: string } }).verification;
  if (!last && flat?.level) return { level: flat.level, ...(flat.by ? { by: flat.by, who: isModelId(flat.by) ? ("model" as const) : ("person" as const) } : {}) };
  return last ? { level: last.level, by: last.by, who: last.who } : { level: "unverified" };
}

// ---------------------------------------------------------------------------------------------------------------------
// Probes: readings from their source, live (Q0042)
// ---------------------------------------------------------------------------------------------------------------------

const fmtNum = (v: number | undefined) => (v === undefined ? undefined : Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(4))));
function figure(x: { nominal?: number; min?: number; max?: number } | undefined, unit: string): string | undefined {
  if (!x) return undefined;
  const nom = fmtNum(x.nominal);
  const range = x.min !== undefined || x.max !== undefined ? `${fmtNum(x.min) ?? "…"}–${fmtNum(x.max) ?? "…"}` : undefined;
  const u = unit ? ` ${unit}` : "";
  return nom ? `${nom}${u}${range ? ` (${range}${u})` : ""}` : range ? `${range}${u}` : undefined;
}

export interface ProbeReading {
  /** The value with its unit, or a "Missing: …" line. */
  reading: string;
  missing: boolean;
  outOfDate?: boolean;
  /** Where it comes from, as a link (a run) or words. */
  from: WikiInline;
}

/** A probe's reading: live from its run, a person's or the datasheet's figure, a calculation; else Missing. */
export function probeReading(ix: WikiIndex, n: KnowledgeNode): ProbeReading {
  const p = ((n as { probe?: ProbeField }).probe ?? {}) as Partial<ProbeField>;
  const src: ProbeSource = p.source ?? {};
  const unit = p.unit ?? "";
  const live = ix.src.live?.[n.id];
  if (src.run) {
    const dir = ix.src.runs?.[src.run] ?? Object.entries(ix.src.runs ?? {}).find(([id]) => id.startsWith(src.run!))?.[1];
    const from: WikiInline = { to: `run:${src.run}`, text: `run ${src.run.slice(0, 8)}` };
    if (live?.value !== undefined) return { reading: `${live.value}${unit && !/[a-zA-ZµΩ°]$/.test(live.value) ? ` ${unit}` : ""}`, missing: false, ...(live.outOfDate ? { outOfDate: true } : {}), from };
    // No measurement named: which of the run's values is the reading isn't said, so nothing is read (no guessing, Q0042).
    return { reading: !dir ? `Missing: run ${src.run.slice(0, 8)} isn't in this cell` : src.measure ? `Missing: run ${src.run.slice(0, 8)} has no .meas ${src.measure}` : `Missing: the probe doesn't say which of run ${src.run.slice(0, 8)}'s values to read`, missing: true, from };
  }
  if (src.person) return { reading: figure(src.person, unit) ?? "Missing: no figure", missing: !figure(src.person, unit), from: `${src.person.by ?? "a person"}${src.person.method ? ` (${src.person.method})` : ""}` };
  if (src.datasheet) return { reading: figure(src.datasheet, unit) ?? "Missing: no figure", missing: !figure(src.datasheet, unit), from: src.datasheet.page ? { to: `datasheet:${src.datasheet.page}`, text: `datasheet p. ${src.datasheet.page}` } : "datasheet" };
  if (src.calculated) return { reading: figure(src.calculated, unit) ?? "Missing: no figure", missing: !figure(src.calculated, unit), from: src.calculated.from ? `calculated (${src.calculated.from})` : "calculated" };
  if (src.capture) return { reading: live?.value ?? "Missing: no value from its capture yet", missing: live?.value === undefined, from: `capture ${src.capture}${src.unit ? ` on ${src.unit}` : ""}` };
  return { reading: "Missing: no value from its source yet", missing: true, from: "—" };
}

/** Where a probe is, in words (its subjects). */
function probeWhere(n: KnowledgeNode): string {
  const a = arr<AboutSubject>(n.about).map((x) => str(x.alias)).filter(Boolean);
  return a.length ? a.join(", ") : recordTitle(n);
}

// ---------------------------------------------------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------------------------------------------------

/** A link to a record's page, or its words when it has none (a note). */
function linkTo(n: KnowledgeNode, text = recordTitle(n)): WikiInline {
  const key = recordPageKey(n);
  return key ? { to: key, text } : { to: `record:${n.id}`, text };
}
const partLink = (p: Part, text = p.ref): WikiInline => ({ to: `part:${p.ids[0] ?? p.ref}`, text });
const netLink = (name: string, text = name): WikiInline => ({ to: `net:${name}`, text });

/** A subject as a link (a part, a net, a group …), else its alias. */
function subjectLink(ix: WikiIndex, s: AboutSubject): WikiInline | undefined {
  const page = pageOfSubject(ix, s);
  const alias = str(s.alias);
  if (page?.startsWith("part:")) {
    const p = ix.partOfUuid.get(page.slice(5));
    return p ? partLink(p, alias ?? p.ref) : undefined;
  }
  if (page?.startsWith("net:")) return netLink(page.slice(4), alias ?? page.slice(4));
  if (page && (page.startsWith("group:") || page.startsWith("chain:"))) {
    const n = ix.byId.get(page.slice(page.indexOf(":") + 1));
    return n ? linkTo(n, alias ?? recordTitle(n)) : undefined;
  }
  return alias ? alias : undefined;
}

/** "a, b and c" with links. */
function joinWords(items: WikiInline[], last = "and"): WikiInline[] {
  const out: WikiInline[] = [];
  items.forEach((x, i) => {
    if (i > 0) out.push(i === items.length - 1 ? ` ${last} ` : ", ");
    out.push(x);
  });
  return out;
}

/** "a, b, c" with links (no "and"). */
function commaList(items: WikiInline[], sep = ", "): WikiInline[] {
  const out: WikiInline[] = [];
  items.forEach((x, i) => {
    if (i > 0) out.push(sep);
    out.push(x);
  });
  return out;
}

/** Turn plain text into inlines, linking the part references and net names it mentions (R3, Net-(P2-P1)). */
export function linkText(ix: WikiIndex, text: string, self?: string): WikiInline[] {
  if (!ix.partOfRef.size && !ix.netByName.size) return [text];
  const names = [...ix.partOfRef.keys(), ...ix.netByName.keys()].filter((x) => x && x !== self && x.length > 1).sort((a, b) => b.length - a.length);
  if (!names.length) return [text];
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?<![\\w.-])(${names.map(esc).join("|")})(?![\\w-]|\\.\\d)`, "g");
  const out: WikiInline[] = [];
  let at = 0;
  const seen = new Set<string>();
  for (const m of text.matchAll(re)) {
    const word = m[1]!;
    if (seen.has(word)) continue; // link a name once per paragraph, as Wikipedia does
    seen.add(word);
    if (m.index! > at) out.push(text.slice(at, m.index));
    const p = ix.partOfRef.get(word);
    out.push(p ? partLink(p, word) : netLink(word));
    at = m.index! + word.length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------------------------------------------------

const kindsCount = (ix: WikiIndex, kinds: string[] | undefined) => (kinds ?? []).reduce((s, k) => s + (ix.byKind.get(k)?.length ?? 0), 0);

/** How many an index lists (undefined: the index has nothing, so it isn't shown). */
export function indexCount(ix: WikiIndex, key: WikiIndexKey): number {
  switch (key) {
    case "parts": return ix.src.netlist?.parts.length ?? 0;
    case "nets": return ix.src.netlist?.nets.filter((n) => !n.power || ix.aboutPage.has(`net:${n.name}`)).length ?? 0;
    case "features": return ix.src.model?.features?.length ?? 0;
    case "bodies": return ix.src.model?.bodies?.length ?? 0;
    case "faces": return ix.src.model?.faces?.length ?? 0;
    case "mates": return ix.src.model?.mates?.length ?? 0;
    default: return kindsCount(ix, INDEX_KINDS[key]);
  }
}

/** The left list: Home, then the electrical layers, the mechanical ones, then answers and notes (only what the cell has). */
export function wikiNav(ix: WikiIndex, reading?: string, board?: WikiOnBoard): WikiNavEntry[] {
  // The Datasheet window (Qixi Q0597): only what the datasheet view holds, and the way to what is known beyond it.
  if (inDatasheet(reading)) return [...(ix.chapters ? datasheetNav(ix.chapters, ix.src.name, reading!) : []), { key: "home", label: "Knowledge", other: true, sep: true }];
  const out: WikiNavEntry[] = [{ key: "home", label: "Home" }];
  const groups: WikiIndexKey[][] = [
    ["experience"],
    ["parts", "nets", "groups", "chains", "equations", "probes", "fmea"],
    ["features", "bodies", "faces", "interfaces", "mates", "measurements", "intent", "decisions"],
    ["answers", "notes"],
  ];
  // An electrical cell always shows its layers (an empty one says so), a mechanical one its own.
  const electrical = !!ix.src.netlist;
  const mechanical = !!ix.src.model;
  for (const g of groups) {
    let first = true;
    for (const k of g) {
      // The features, bodies and faces of a part's 3D model say nothing about using it (Qixi Q0597); a link from 3D still opens their pages.
      if (ix.src.kind === "library" && (SHAPE.includes(k) || k === "experience")) continue;
      const n = indexCount(ix, k);
      const always = (electrical && ["parts", "nets", "groups", "chains", "equations", "probes", "fmea"].includes(k)) || (mechanical && ["features", "bodies"].includes(k)) || (ix.src.kind !== "project" && k === "experience");
      if (!n && !always) continue;
      out.push({ key: k, label: INDEX_WORD[k], count: n, ...(first ? { sep: true } : {}) });
      first = false;
    }
    if (g[0] === "experience" && ix.src.kind === "library") out.push(...libraryNav(ix, reading, board));
    else if (g[0] === "experience" && ix.chapters) out.push(...errataNav(ix.chapters, ix.src.name, "Errata", reading, board));
  }
  if (hasDatasheet(ix.chapters)) out.push({ key: "datasheet", label: "Datasheet", other: true, sep: true });
  return out;
}
/** What a library part's Home is made of (Qixi Q0597), each a place on it; errata have their page when there are any. */
function libraryNav(ix: WikiIndex, reading: string | undefined, board: WikiOnBoard | undefined): WikiNavEntry[] {
  const errata = ix.chapters ? errataNav(ix.chapters, ix.src.name, MAKERS, reading, board) : [], makers = makersErrata(ix.chapters).count;
  return [
    { key: "home#applications", label: "Applications", sep: true },
    { key: "home#designs", label: DESIGNS, count: usedIn(ix).length }, { key: "home#issues", label: "Known issues", count: troubles(ix.chapters).length },
    ...(makers ? errata.map((e, i) => (i ? e : { ...e, count: makers })) : [{ key: "home#errata", label: MAKERS, count: 0 }]),
    { key: "experience", label: "Experience", count: indexCount(ix, "experience") },
  ];
}
const MAKERS = "Manufacturer errata", DESIGNS = "Open-source designs";
const usedIn = (ix: WikiIndex): UsedIn[] => (ix.byKind.get(USED_IN_KIND) ?? []).filter((n) => !usedInProblem(n)) as unknown as UsedIn[];
/** The published projects that use the part, or this cell, as a table. */
function designsTable(ix: WikiIndex, records: string[]): WikiBlock[] {
  const all = usedIn(ix), name = ix.src.name, wrong = (ix.byKind.get(USED_IN_KIND) ?? []).flatMap((n) => usedInProblem(n) ?? []);
  records.push(...all.map((u) => u.id));
  return [...(all.length ? [{ table: { head: ["Project", "What it is", `What ${name} does there`], rows: all.map((u) => [[{ to: u.url, text: u.project }], [u.what],
    [...(u.role ? [u.role, " "] : []), ...(u.schematic ? [{ to: u.schematic, text: "schematic" }] : [u.role ? "(not seen in a schematic)" : "Not seen in a schematic."])]]) } }] : []), ...(wrong.length ? [{ p: [`Not shown, something is missing: ${wrong.join("; ")}.`], muted: true as const }] : [])];
}
const SHAPE: readonly WikiIndexKey[] = ["features", "bodies", "faces"];

// ---------------------------------------------------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------------------------------------------------

const missingRow = (label: string): WikiInfoRow => ({ label, value: ["not given"], missing: true });
const row = (label: string, value: WikiInline[] | string | undefined): WikiInfoRow | undefined => (value === undefined || (Array.isArray(value) && !value.length) || value === "" ? undefined : { label, value: typeof value === "string" ? [value] : value });
const rows = (...r: (WikiInfoRow | undefined | false)[]): WikiInfoRow[] => r.filter((x): x is WikiInfoRow => !!x);
const minute = (at: string | undefined) => (at ? `, ${at.slice(0, 16).replace("T", " ")}` : "");
/** The object's own history in the infobox (fixK9: the card's History, Qixi Q0047): made, why, changed, verified. */
const madeRows = (m: WikiMade | undefined): WikiInfoRow[] =>
  m ? [{ section: "History" }, ...rows(row("Made by", `${m.by}${minute(m.at)}`), row("Why", m.why), m.changedBy ? row("Changed by", `${m.changedBy}${minute(m.changedAt)}`) : undefined, row("Verification", m.verification))] : [];

function runPill(ix: WikiIndex, run: string): WikiPill | undefined {
  const dir = ix.src.runs?.[run] ?? Object.entries(ix.src.runs ?? {}).find(([id]) => id.startsWith(run))?.[1];
  return dir ? { label: `Open run ${run.slice(0, 8)}`, hint: "Opens the run's plot in the Plot window", do: { act: "run", run, dir } } : undefined;
}
const showPill = (refs: string[], ids: string[]): WikiPill | undefined => (refs.length || ids.length ? { label: "Show on schematic", hint: "Highlights it on the schematic; your view stays where it is (Q0044)", do: { act: "show", refs, ids } } : undefined);
const pills = (...p: (WikiPill | undefined | false)[]) => p.filter((x): x is WikiPill => !!x);

/** The runs a set of records names (probe sources, and run ids written in their text). */
function runsOf(ix: WikiIndex, nodes: KnowledgeNode[]): string[] {
  const out = new Set<string>();
  for (const n of nodes) {
    const run = ((n as { probe?: ProbeField }).probe?.source?.run);
    if (run) out.add(run);
  }
  return [...out].filter((r) => runPill(ix, r));
}

/** The page for a key; an unknown key gives the home page with a note. */
export function wikiPage(ix: WikiIndex, key: string, board?: WikiOnBoard): WikiPage {
  if (/^home(?:#|$)/.test(key) || !key) return homePage(ix);
  const chapter = ix.chapters && chapterPage(ix.chapters, ix.src.name, key, board);
  if (chapter) return chapter;
  if (inDatasheet(key)) {
    const k = key.split("#")[0]!, pdf = str(ix.src.readme?.datasheet);
    return { key: k, title: `${ix.src.name} ${k}`, crumbs: [], under: k, index: { mode: "table" }, records: [], missing: true, blocks: [{ p: ["Nobody has read its datasheet into Qixi yet."], muted: true }, ...(pdf ? [{ p: [{ to: `datasheet:${pdf}`, text: "The maker's PDF" }] }] : [])] };
  }
  if ((WIKI_INDEXES as readonly string[]).includes(key)) return indexPage(ix, key as WikiIndexKey);
  const at = key.indexOf(":");
  const kind = key.slice(0, at);
  const id = key.slice(at + 1);
  if (kind === "part") {
    const p = ix.partOfUuid.get(id) ?? ix.partOfRef.get(id);
    if (p) return partPage(ix, p);
  }
  if (kind === "net") return netPage(ix, id);
  if (kind === "feature" || kind === "body" || kind === "face" || kind === "mate") {
    const page = modelPage(ix, kind, id);
    if (page) return page;
  }
  const n = ix.byId.get(id);
  if (n) {
    if (n.kind === "chain") return chainPage(ix, n);
    if (n.kind === "equation") return equationPage(ix, n);
    return recordPage(ix, n);
  }
  const home = homePage(ix);
  return { ...home, blocks: [{ p: [`There's no page "${key}" in ${ix.src.name}'s knowledge (it may have been renamed or deleted).`], muted: true }, ...home.blocks] };
}

/** A record's prose: paragraphs, and lines that start with "- " as a list. */
function prose(ix: WikiIndex, text: string): WikiBlock[] {
  return text.split(/\n\s*\n/).flatMap((para): WikiBlock[] => {
    const lines = para.split("\n"), items = lines.filter((l) => /^\s*[-•] /.test(l)), rest = lines.filter((l) => !items.includes(l)).join("\n").trim();
    return [...(rest ? [{ p: linkText(ix, rest) }] : []), ...(items.length ? [{ list: items.map((l) => linkText(ix, l.replace(/^\s*[-•] /, ""))) }] : [])];
  });
}
type Looked = { uses?: string; troubles?: string; errata?: string };
/**
 * A library part's Home after its overview (Qixi Q0597; Ben: "what this part is, could be used for, examples of people in
 * open source community using it, troubles they've had … follow the wiki pattern"): what it is without a heading, then
 * headings as an encyclopedia has them. An empty chapter stays and says which it is: nobody has looked, or somebody looked
 * that day and found none (`looked` in the overview).
 */
function libraryHome(ix: WikiIndex, overview: { how?: string; purpose?: string; limits?: string; looked?: Looked } | undefined, records: string[]): WikiBlock[] {
  const looked: Looked = overview?.looked ?? {}, blocks: WikiBlock[] = [];
  const none = (day: unknown, found: string): WikiBlock => ({ p: [typeof day === "string" && /^\d{4}-\d\d-\d\d/.test(day) ? `${found} (looked on ${day.slice(0, 10)}).` : "Nobody has looked yet."], muted: true });
  const how = str(overview?.how), good = str(overview?.purpose), limits = str(overview?.limits);
  blocks.push(...(how ? prose(ix, how) : [{ p: ["What it is isn't written yet."], muted: true as const }]));
  blocks.push({ h: "Applications", id: "applications" }, ...(good ? prose(ix, good) : limits ? [] : [{ p: ["Not written yet."], muted: true as const }]), ...(limits ? prose(ix, limits) : []));
  const designs = designsTable(ix, records);
  blocks.push({ h: DESIGNS, id: "designs" }, ...(designs.length ? designs : [none(looked.uses, "No published project was found")]));
  const t = troubles(ix.chapters);
  blocks.push({ h: "Known issues", id: "issues" }, ...(t.length ? t : [none(looked.troubles, "None were found")]));
  const e = makersErrata(ix.chapters);
  blocks.push({ h: MAKERS, id: "errata" }, e.count ? { p: [{ to: "errata", text: `${e.count} known fault${e.count === 1 ? "" : "s"}` }, ": ", ...e.blocks.flatMap((b, i): WikiInline[] => [...(i ? [" · "] : []), { to: b.to, text: b.text }, ` (${b.count})`])] } : none(looked.errata, "The maker has published none"));
  const own = ix.byKind.get("experience") ?? [];
  if (own.length) experienceBlocks(ix, own, blocks, records, "Experience", undefined, "experience");
  else blocks.push({ h: "Experience", id: "experience" }, { p: ["Nothing yet. What you measure or find out on a board with this part is kept here."], muted: true });
  return blocks;
}

function homePage(ix: WikiIndex): WikiPage {
  const src = ix.src;
  const overview = [...(ix.byKind.get("overview") ?? [])].sort((a, b) => String((a.prov as { at?: string } | undefined)?.at ?? "").localeCompare(String((b.prov as { at?: string } | undefined)?.at ?? ""))).at(-1) as (KnowledgeNode & { purpose?: string; how?: string; limits?: string; function?: string; inputs?: string; outputs?: string; looked?: Looked }) | undefined;
  const rm = src.readme ?? {};
  const description = str(rm.description) ?? str(rm.title);
  const blocks: WikiBlock[] = [];
  const records: string[] = overview ? [overview.id] : [];
  const lede: WikiInline[] = [];
  const fn = str(overview?.function) ?? (description === src.name ? undefined : description);
  if (fn) lede.push(fn);
  const info: WikiInfoRow[] = [];
  const pillList: WikiPill[] = [];

  if (src.kind === "library") {
    const ds = str(rm.datasheet), sheet = ix.chapters?.datasheet?.header ?? ix.chapters?.registers?.header, kind = str(rm.kind);
    const read = hasDatasheet(ix.chapters);
    info.push(...rows(row("Kind", !kind || kind === "cell" ? "library part" : kind), row("Maker", str(rm.manufacturer) ?? str(rm.maker) ?? str(sheet?.part?.manufacturer)), row("Part number", str(rm.mpn) ?? str(rm.part_number)), row("Package", str(rm.package) ?? str(rm.footprint) ?? str(arr<string>((sheet as { packages?: unknown } | undefined)?.packages).join(", ")))));
    info.push(read ? { label: "Datasheet", value: [{ to: "datasheet", text: "datasheet" }] } : ds ? { label: "Datasheet", value: [{ to: `datasheet:${ds}`, text: "datasheet" }] } : missingRow("Datasheet"));
    if ((src.views ?? []).includes("models")) info.push({ label: "Models", value: ["in the Models view"] });
    if (src.benches?.length) info.push({ label: "Benches", value: joinWords(src.benches.map((b) => ({ to: `bench:${b.dir}`, text: b.name }))) });
    if (read) pillList.push({ label: "Datasheet", hint: "Opens the part's Datasheet window", do: { act: "wiki", dir: src.dir, page: "datasheet" } });
    else if (ds) pillList.push({ label: "Datasheet", hint: "Opens the datasheet", do: { act: "datasheet", target: ds } });
    pillList.push({ label: "Library view", hint: "Opens the part in the Library view", do: { act: "library", dir: src.dir } });
  } else if (src.kind === "testbench") {
    const tests = arr<string>(rm.tests).concat(str(rm.testbench_for) ? [str(rm.testbench_for)!] : []);
    info.push(...rows(row("Kind", "testbench"), row("Tests", tests.join(", ") || undefined), row("Fits", str(rm.fits)), row("Slot", str(rm.slot)), row("Runs", Object.keys(src.runs ?? {}).length ? String(Object.keys(src.runs ?? {}).length) : undefined)));
  } else {
    if (src.netlist) {
      const tubes = src.netlist.parts.filter((p) => /^U|^V|^Q|^IC/.test(p.ref)).slice(0, 3);
      info.push(...rows(row("Kind", str(rm.kind) ?? "circuit"), row("Parts", String(src.netlist.parts.length)), ...tubes.map((p) => row(p.ref, [partLink(p), ` ${p.value}`]))));
    }
    if (src.model) info.push(...rows(row("Bodies", src.model.bodies?.length ? String(src.model.bodies.length) : undefined), row("Features", src.model.features?.length ? String(src.model.features.length) : undefined), row("Parts in it", src.model.instances?.length ? String(src.model.instances.length) : undefined)));
  }
  if (src.kind === "library" ? overview?.inputs || overview?.outputs : overview || src.netlist) {
    info.push({ section: "Connections" });
    info.push(overview?.inputs ? { label: "Inputs", value: linkText(ix, overview.inputs) } : missingRow("Inputs"));
    info.push(overview?.outputs ? { label: "Outputs", value: linkText(ix, overview.outputs) } : missingRow("Outputs"));
  }
  // Figures: probes with a reading (live from runs, a person's, the datasheet's).
  const probes = (ix.byKind.get("probe") ?? []).map((n) => ({ n, r: probeReading(ix, n) })).filter((x) => !x.r.missing).slice(0, 4);
  if (probes.length) {
    info.push({ section: "Figures" });
    for (const { n, r } of probes) info.push({ label: ((n as { probe?: ProbeField }).probe?.quantity || recordTitle(n)), value: [r.reading + (r.outOfDate ? " (out of date)" : "")] });
  }
  const all = [...ix.byId.values()].filter((n) => n.kind !== "talk" && n.kind !== "talk-reply");
  const byPerson = all.filter((n) => levelOf(n).who === "person" && levelOf(n).level === "verified").length, boards = (ix.byKind.get("experience") ?? []).length;
  if (src.kind === "library") info.push({ section: "Experience" }, { label: "Projects", value: [String(usedIn(ix).length)] }, { label: "Known issues", value: [String(troubles(ix.chapters).length)] }, { label: "Your boards", value: [boards ? String(boards) : "none yet"] }, { label: "Checked", value: [byPerson ? `${byPerson} of ${all.length} records by a person` : "by no person yet"], ...(byPerson ? {} : { missing: true as const }) });
  else info.push({ section: "Knowledge" }, { label: "Records", value: [String(all.length)] }, { label: "Verified by a person", value: [String(all.filter((n) => levelOf(n).who === "person" && levelOf(n).level === "verified").length)] });
  if (src.netlist) pillList.push({ label: "Schematic", hint: "Opens the schematic window", do: { act: "schematic" } });
  if (src.model?.features?.length || src.model?.bodies?.length) pillList.push({ label: "Show in 3D", hint: "Opens the cell in Niulang's 3D window; your view stays where it is", do: { act: "show3d", subject: `cell:${src.name}` } });
  if (src.model?.drawing) pillList.push({ label: "Open drawing", hint: "Opens the cell's drawing", do: { act: "drawing" } });
  for (const r of runsOf(ix, ix.byKind.get("probe") ?? []).slice(0, 2)) pillList.push(runPill(ix, r)!);

  if (src.kind === "library") {
    blocks.push(...libraryHome(ix, overview, records));
    return { key: "home", title: src.name, ...(lede.length ? { lede } : {}), crumbs: [], under: "home", infobox: { title: src.name, rows: info, pills: pillList }, blocks, records };
  }
  // Purpose / How it works / Limits (the overview record, Q0043: no invented values; what's missing stays missing).
  blocks.push({ h: "Purpose" });
  const purpose = str(overview?.purpose) ?? (src.kind !== "project" ? description : undefined);
  blocks.push(purpose ? { p: linkText(ix, purpose) } : { p: ["Not written yet. An agent writes the cell's overview as the first step of building its knowledge; a person can write it too (record kind overview: purpose, how it works, limits)."], muted: true });
  const how = str(overview?.how);
  const behaviour = ix.byKind.get("behaviour") ?? [];
  if (how || behaviour.length || (ix.byKind.get("chain") ?? []).length) {
    blocks.push({ h: "How it works" });
    if (how) for (const para of how.split(/\n\s*\n/)) blocks.push({ p: linkText(ix, para) });
    else for (const b of behaviour.slice(0, 3)) {
      const subj = arr<AboutSubject>(b.about).map((s) => subjectLink(ix, s)).filter((x): x is WikiInline => !!x);
      blocks.push({ p: [...(subj.length ? [...subj, ": "] : []), ...linkText(ix, b.text ?? "")] });
      records.push(b.id);
    }
    const chains = ix.byKind.get("chain") ?? [];
    if (chains.length) blocks.push({ p: ["Signal and power paths: ", ...joinWords(chains.map((c) => linkTo(c))), "."] });
  }
  const limits = str(overview?.limits);
  const missingNotes = (ix.byKind.get("note") ?? []).filter((n) => /^Missing:/i.test(n.text ?? ""));
  if (limits || missingNotes.length) {
    blocks.push({ h: "Limits and assumptions" });
    if (limits) blocks.push({ p: linkText(ix, limits) });
    // One line per kind of gap, with where it applies (the same note is often written once per net).
    const byWords = new Map<string, KnowledgeNode[]>();
    for (const n of missingNotes) {
      const w = firstSentence(n.text) ?? recordTitle(n);
      byWords.set(w, [...(byWords.get(w) ?? []), n]);
    }
    if (byWords.size) blocks.push({ list: [...byWords].slice(0, 6).map(([w, ns]) => {
      const where = ns.flatMap((n) => arr<AboutSubject>(n.about).map((a) => subjectLink(ix, a))).filter((x): x is WikiInline => !!x);
      return [linkTo(ns[0]!, w.replace(/\.$/, "")), ...(where.length ? [": ", ...commaList(where.slice(0, 8))] : []), "."];
    }) });
  }
  const designs = designsTable(ix, records);
  if (designs.length) blocks.push({ h: DESIGNS, id: "designs" }, ...designs);
  if (src.kind !== "project") experienceBlocks(ix, ix.byKind.get("experience") ?? [], blocks, records, "From experience");
  // Contents: every index with a count.
  const nav = wikiNav(ix).filter((e) => e.key !== "home" && !e.other);
  if (nav.length) {
    blocks.push({ h: "Contents" });
    const c: WikiInline[] = [];
    nav.forEach((e, i) => {
      if (i) c.push(" · ");
      c.push({ to: e.key, text: e.label }, ...(e.count === undefined ? [] : [` (${e.count}${e.key === "fmea" ? " rows" : ""})`]));
    });
    blocks.push({ p: c });
  }
  return { key: "home", title: src.name, ...(lede.length ? { lede } : {}), crumbs: [], under: "home", infobox: { title: src.name, rows: info, pills: pillList }, blocks, records };
}

/** "From experience" (b7's `experience` records): newest first, where it was seen and by whom. */
function experienceBlocks(ix: WikiIndex, nodes: KnowledgeNode[], blocks: WikiBlock[], records: string[], heading: string, link?: WikiInline, id?: string) {
  if (!nodes.length && !link) return;
  blocks.push({ h: heading, ...(id ? { id } : {}) });
  if (!nodes.length) {
    blocks.push({ p: ["Nothing recorded yet."], muted: true });
    return;
  }
  const sorted = [...nodes].sort((a, b) => String((b.prov as { at?: string } | undefined)?.at ?? "").localeCompare(String((a.prov as { at?: string } | undefined)?.at ?? "")));
  blocks.push({
    list: sorted.map((n) => {
      records.push(n.id);
      const seen = str((n as { seen?: unknown }).seen) ?? str(((n as { fields?: { seen?: unknown } }).fields ?? {}).seen);
      const at = str((n.prov as { at?: string } | undefined)?.at)?.slice(0, 10);
      return [...linkText(ix, n.text ?? recordTitle(n)), ` (${[seen ? `seen ${seen}` : undefined, authorOf(n), at].filter(Boolean).join(", ")})`];
    }),
  });
  if (link) blocks.push({ p: [link] });
}

function indexPage(ix: WikiIndex, key: WikiIndexKey): WikiPage {
  const base = { key, title: INDEX_WORD[key], crumbs: [INDEX_WORD[key]], under: key, records: [] as string[] };
  if (key === "probes") {
    const list = ix.byKind.get("probe") ?? ix.byKind.get("expected") ?? [];
    const rowsOut = list.map((n) => {
      const r = probeReading(ix, n);
      const p = (n as { probe?: ProbeField }).probe;
      return [[linkTo(n, probeWhere(n))], [p?.condition ?? "—"], [r.reading + (r.outOfDate ? " (out of date)" : "")], [r.from]] as WikiInline[][];
    });
    return { ...base, index: { mode: "table" }, blocks: [{ p: ["Readings are live from their source: a run's measurement, a lab capture, a person's or the datasheet's figure. A run older than the design is marked out of date."], muted: true }, list.length ? { table: { head: ["Where", "Condition", "Reading", "From"], rows: rowsOut } } : { p: ["No probes yet."], muted: true }] };
  }
  if (key === "fmea") {
    const list = [...(ix.byKind.get("failure-mode") ?? []), ...(ix.byKind.get("failure") ?? [])];
    const judged = list.filter((n) => typeof (n as { severity?: unknown }).severity === "number").length;
    const sorted = [...list].sort((a, b) => Number((b as { severity?: number }).severity ?? -1) - Number((a as { severity?: number }).severity ?? -1));
    const rowsOut = sorted.map((n) => {
      const part = arr<AboutSubject>(n.about).map((s) => subjectLink(ix, s)).find((x) => typeof x !== "string" && x?.to.startsWith("part:")) ?? (aliasOf(n, "part")[0] ?? "—");
      const stage = arr<{ name?: string }>((n as { stages?: unknown }).stages)[0]?.name ?? "—";
      const sev = (n as { severity?: number }).severity;
      return [[part], [str((n as { mode?: unknown }).mode)?.split(".").pop()?.replace(/_/g, " ") ?? recordTitle(n)], [stage], [str((n as { effectText?: unknown }).effectText) ?? "not judged yet"], [sev === undefined ? "—" : String(sev)]] as WikiInline[][];
    });
    return { ...base, index: { mode: "table" }, blocks: [{ p: [`${list.length} rows · ${judged} judged.`], muted: true }, list.length ? { table: { head: ["Part", "Mode", "Stage", "Effect", "Severity"], rows: rowsOut } } : { p: ["No failure modes yet."], muted: true }] };
  }
  const items = indexItems(ix, key);
  return { ...base, index: { mode: "items" }, blocks: [items.length ? { items } : { p: [`No ${INDEX_WORD[key].toLowerCase()} yet.`], muted: true }] };
}

/** The entries of a descriptive index (name, one line, a few facts). */
export function indexItems(ix: WikiIndex, key: WikiIndexKey): WikiItem[] {
  const groupsOf = (page: string) => (ix.aboutPage.get(page) ?? []).map((id) => ix.byId.get(id)).filter((n): n is KnowledgeNode => n?.kind === "group");
  if (key === "parts") {
    return (ix.src.netlist?.parts ?? []).map((p) => {
      const page = `part:${p.ids[0] ?? p.ref}`;
      const recs = (ix.aboutPage.get(page) ?? []).map((id) => ix.byId.get(id)!).filter(Boolean);
      const role = recs.find((n) => n.kind === "role");
      const fm = recs.filter((n) => n.kind === "failure-mode").length;
      const g = groupsOf(page)[0] ?? recs.find((n) => n.kind === "group");
      return { to: page, title: p.value ? `${p.ref} · ${p.value}` : p.ref, ...(role?.text ? { line: firstSentence(role.text)! } : {}), facts: [g ? recordTitle(g) : undefined, fm ? `${fm} failure mode${fm === 1 ? "" : "s"}` : undefined].filter(Boolean).join(" · ") };
    }).sort((a, b) => refOrder(a.title, b.title));
  }
  if (key === "nets") {
    return (ix.src.netlist?.nets ?? []).filter((n) => !n.power || ix.aboutPage.has(`net:${n.name}`)).map((n) => {
      const recs = (ix.aboutPage.get(`net:${n.name}`) ?? []).map((id) => ix.byId.get(id)!).filter(Boolean);
      const role = recs.find((r) => r.kind === "role" || r.kind === "behaviour");
      const chain = recs.find((r) => r.kind === "chain");
      return { to: `net:${n.name}`, title: n.name, ...(role?.text ? { line: firstSentence(role.text)! } : {}), facts: [n.pins.slice(0, 4).join(", ") + (n.pins.length > 4 ? ` +${n.pins.length - 4}` : ""), chain ? recordTitle(chain) : undefined].filter(Boolean).join(" · ") };
    }).sort((a, b) => Number(!!b.line) - Number(!!a.line) || a.title.localeCompare(b.title));
  }
  const m = ix.src.model;
  if (key === "features") return (m?.features ?? []).map((f) => ({ to: `feature:${f.id}`, title: f.title ?? f.id, line: [f.feature, f.suppressed ? "suppressed" : undefined].filter(Boolean).join(" · "), facts: [m?.bodies?.find((b) => b.id === f.body)?.title ?? f.body, intentOf(ix, `feature:${f.id}`)[0] ? "has design intent" : undefined].filter(Boolean).join(" · ") }));
  if (key === "bodies") return (m?.bodies ?? []).map((b) => ({ to: `body:${b.id}`, title: b.title ?? b.id, facts: [`${b.features?.length ?? 0} features`, b.material].filter(Boolean).join(" · ") }));
  if (key === "faces") return (m?.faces ?? []).map((f) => ({ to: `face:${f.id}`, title: f.name ?? f.id, facts: [m?.features?.find((x) => x.id === f.feature)?.title].filter(Boolean).join(" · ") }));
  if (key === "mates") return (m?.mates ?? []).map((x) => ({ to: `mate:${x.id}`, title: x.title ?? x.id, line: x.text ?? "", facts: x.kind ?? "" }));
  const kinds = INDEX_KINDS[key] ?? [];
  return kinds.flatMap((k) => ix.byKind.get(k) ?? []).map((n) => {
    const subj = arr<AboutSubject>(n.about).map((s) => str(s.alias)).filter(Boolean);
    const facts = n.kind === "chain" ? `${str((n as { chain?: unknown }).chain) ?? "chain"} · ${arr((n as { stages?: unknown }).stages).length} stages`
      : n.kind === "group" ? subj.slice(0, 5).join(", ")
      : n.kind === "equation" ? subj.join(", ")
      : n.kind === "answer-template" ? "template"
      : subj.slice(0, 3).join(", ");
    const tex = n.kind === "equation" ? str(((n as { equation?: { latex?: string } }).equation ?? {}).latex) : undefined;
    const line = n.kind === "equation" ? (tex ?? firstSentence(n.text)) : firstSentence(str((n as { function?: unknown }).function) ? `${(n as unknown as { function: string }).function[0]!.toUpperCase()}${(n as unknown as { function: string }).function.slice(1)}.` : n.text);
    return { to: recordPageKey(n) ?? `record:${n.id}`, title: recordTitle(n), ...(line ? { line } : {}), ...(tex ? { math: true as const } : {}), ...(facts ? { facts } : {}) };
  });
}

/** R2 before R10. */
function refOrder(a: string, b: string): number {
  const ma = /^([A-Za-z]+)(\d+)/.exec(a);
  const mb = /^([A-Za-z]+)(\d+)/.exec(b);
  if (ma && mb && ma[1] === mb[1]) return Number(ma[2]) - Number(mb[2]);
  return a.localeCompare(b);
}

const intentOf = (ix: WikiIndex, page: string) => (ix.aboutPage.get(page) ?? []).map((id) => ix.byId.get(id)!).filter((n) => n?.kind === "intent");

function partPage(ix: WikiIndex, p: Part): WikiPage {
  const key = `part:${p.ids[0] ?? p.ref}`;
  const recs = (ix.aboutPage.get(key) ?? []).map((id) => ix.byId.get(id)!).filter(Boolean);
  const role = recs.find((n) => n.kind === "role");
  const groups = recs.filter((n) => n.kind === "group");
  const roleGroup = str((role as { block?: unknown } | undefined)?.block);
  const group = groups[0] ?? (roleGroup ? (ix.byKind.get("group") ?? []).find((g) => recordTitle(g) === roleGroup) : undefined);
  const chains = recs.filter((n) => n.kind === "chain");
  const probes = recs.filter((n) => n.kind === "probe" || n.kind === "expected");
  const fmea = recs.filter((n) => n.kind === "failure-mode" || n.kind === "failure");
  const equations = (ix.byKind.get("equation") ?? []).filter((e) => arr<AboutSubject>(e.about).some((s) => group && s.subject === `group:${group.id}`) || JSON.stringify((e as { equation?: unknown }).equation ?? {}).includes(`${p.ref} (`));
  const notes = recs.filter((n) => !["role", "group", "chain", "probe", "expected", "failure-mode", "failure", "walkthrough", "assembly-walkthrough", "answer-template"].includes(n.kind));
  const blocks: WikiBlock[] = [];
  const stageOf = (c: KnowledgeNode) => {
    const st = arr<{ name?: string; from?: number; to?: number }>((c as { stages?: unknown }).stages);
    const path = arr<{ part?: string }>((c as { path?: unknown }).path);
    const side = arr<{ part?: string; at?: number }>((c as { side?: unknown }).side);
    const at = path.findIndex((x) => x.part && p.ids.includes(x.part));
    const where = at >= 0 ? at : side.find((x) => x.part && p.ids.includes(x.part))?.at;
    const i = where === undefined ? -1 : st.findIndex((s) => (s.from ?? 0) <= where && where <= (s.to ?? s.from ?? 0));
    return i >= 0 ? i + 1 : undefined;
  };
  const lede: WikiInline[] = [`${p.value ? `${p.value} ` : ""}${kindWord(p)}`];
  if (group) lede.push(" in ", linkTo(group));
  if (chains[0]) {
    const s = stageOf(chains[0]);
    lede.push(group ? ", on " : " on ", linkTo(chains[0]), s ? ` (stage ${s})` : "");
  }
  lede.push(".");
  if (role?.text) blocks.push({ p: linkText(ix, role.text, p.ref) });
  else blocks.push({ p: [`No role is written for ${p.ref} yet.`], muted: true });
  for (const n of notes.filter((x) => x.kind === "behaviour")) blocks.push({ p: linkText(ix, n.text ?? "", p.ref) });
  if (probes.length) {
    blocks.push({ h: "Probes" });
    blocks.push({ table: { head: ["Where", "Condition", "Reading", "From"], rows: probes.map((n) => {
      const r = probeReading(ix, n);
      return [[linkTo(n, probeWhere(n))], [(n as { probe?: ProbeField }).probe?.condition ?? "—"], [r.reading + (r.outOfDate ? " (out of date)" : "")], [r.from]];
    }) } });
  }
  if (fmea.length) {
    blocks.push({ h: "Failure modes" });
    const judged = fmea.filter((n) => typeof (n as { severity?: unknown }).severity === "number");
    for (const n of judged) {
      const mode = str((n as { mode?: unknown }).mode)?.split(".").pop()?.replace(/_/g, " ") ?? recordTitle(n);
      blocks.push({ p: [`If ${p.ref} is ${mode === "short" ? "shorted" : mode}: `, ...linkText(ix, str((n as { effectText?: unknown }).effectText) ?? "", p.ref), ...(str((n as { detect?: unknown }).detect) ? [" ", ...linkText(ix, str((n as { detect?: unknown }).detect)!, p.ref)] : []), ` (severity ${(n as unknown as { severity: number }).severity}).`] });
    }
    const rest = fmea.length - judged.length;
    if (rest) blocks.push({ p: [`${judged.length ? `The other ${rest}` : `${rest}`} mode${rest === 1 ? "" : "s"} (${fmea.filter((n) => typeof (n as { severity?: unknown }).severity !== "number").map((n) => str((n as { mode?: unknown }).mode)?.split(".").pop()?.replace(/_/g, " ") ?? recordTitle(n)).join(", ")}) ${rest === 1 ? "is" : "are"} simulated but not judged yet. `, { to: "fmea", text: "All FMEA rows" }, "."] });
  }
  const other = notes.filter((x) => x.kind !== "behaviour");
  if (other.length) {
    blocks.push({ h: "Notes" });
    blocks.push({ list: other.map((n) => linkText(ix, n.text ?? recordTitle(n), p.ref)) });
  }
  // Known from experience: the library part's experience, read live (never copied into the project).
  const exp = ix.src.experience?.[p.library ?? p.libId];
  if (exp && exp.nodes.length) experienceBlocks(ix, exp.nodes, blocks, [], "Known from experience", { to: `wiki:${exp.dir}`, text: `${exp.name} in the library` });
  const see: WikiInline[][] = [];
  if (group) see.push([linkTo(group), " (group)"]);
  for (const c of chains) see.push([linkTo(c), " (chain)"]);
  for (const e of equations) see.push([linkTo(e), " (equation)"]);
  const nets = [...new Set(p.pins.map((x) => x.net).filter((n) => n && ix.netByName.has(n)))];
  if (nets.length) see.push(commaList(nets.map((n) => netLink(n)), " · "));
  for (const a of (ix.byKind.get("answer-template") ?? []).filter((t) => chains.some((c) => String((t as { chain?: unknown }).chain) === c.id))) see.push([linkTo(a, `Technician answer: ${recordTitle(a)}`)]);
  if (see.length) blocks.push({ h: "See also" }, { list: see });
  // Infobox: the schematic's fields, the pins and nets, the group, chain and stage, counts (plain code).
  const ds = p.datasheet ?? p.fields?.Datasheet;
  const info: WikiInfoRow[] = rows(row("Value", p.value), row("Symbol", p.libId), row("Footprint", p.footprint), ds && ds !== "~" ? { label: "Datasheet", value: [{ to: `datasheet:${ds}`, text: "datasheet" }] } : { label: "Datasheet", value: ["none"], missing: true });
  if (p.pins.length) {
    info.push({ section: "Connections" });
    for (const pin of p.pins.slice(0, 12)) info.push({ label: `Pin ${pin.pin}${pin.name && pin.name !== pin.pin ? ` ${pin.name}` : ""}`, value: pin.net ? [netLink(pin.net)] : ["no net"] });
    if (p.pins.length > 12) info.push({ label: "…", value: [`${p.pins.length - 12} more pins`] });
  }
  if (group || chains.length || fmea.length || probes.length) {
    info.push({ section: "In the circuit" });
    if (group) info.push({ label: "Group", value: [linkTo(group)] });
    for (const c of chains.slice(0, 2)) {
      const s = stageOf(c);
      info.push({ label: "Chain", value: [linkTo(c), s ? `, stage ${s}` : ""] });
    }
    if (fmea.length) info.push({ label: "Failure modes", value: [`${fmea.length}${fmea.some((n) => typeof (n as { severity?: unknown }).severity === "number") ? ` (${fmea.filter((n) => typeof (n as { severity?: unknown }).severity === "number").length} judged)` : ""}`] });
    if (probes.length) info.push({ label: "Probes", value: [String(probes.length)] });
  }
  info.push(...madeRows(p.made));
  const runs = runsOf(ix, probes);
  const pl = pills(showPill([p.ref], p.ids), ...runs.slice(0, 2).map((r) => runPill(ix, r)), ds && ds !== "~" ? { label: "Datasheet", hint: "Opens the datasheet", do: { act: "datasheet", target: ds } } : undefined, exp ? { label: "Library page", hint: `${exp.name}'s wiki in the library`, do: { act: "wiki", dir: exp.dir } } : undefined);
  return { key, title: p.ref, lede, crumbs: ["Parts", p.ref], under: "parts", infobox: { title: p.ref, rows: info, pills: pl }, blocks, records: recs.map((n) => n.id) };
}

/** "resistor", "capacitor", … from the library id or the reference's letter (words only; unknown → "part"). */
function kindWord(p: Part): string {
  const lib = p.libId.split(":").pop()?.toLowerCase() ?? "";
  if (/^r($|_)/.test(lib) || /^R\d/.test(p.ref)) return "resistor";
  if (/^c|^cp/.test(lib) || /^C\d/.test(p.ref)) return "capacitor";
  if (/^l($|_)/.test(lib) || /^L\d/.test(p.ref)) return "inductor";
  if (/^d|led/.test(lib) || /^D\d/.test(p.ref)) return "diode";
  if (/conn/.test(lib) || /^[PJ]\d/.test(p.ref)) return "connector";
  if (/^Q\d/.test(p.ref)) return "transistor";
  if (/^U\d|^IC/.test(p.ref)) return "device";
  return "part";
}

function netPage(ix: WikiIndex, name: string): WikiPage {
  const key = `net:${name}`;
  const net = ix.netByName.get(name);
  const recs = (ix.aboutPage.get(key) ?? []).map((id) => ix.byId.get(id)!).filter(Boolean);
  const role = recs.find((n) => n.kind === "role") ?? recs.find((n) => n.kind === "behaviour");
  const chains = recs.filter((n) => n.kind === "chain");
  const probes = recs.filter((n) => n.kind === "probe" || n.kind === "expected");
  const notes = recs.filter((n) => !["role", "chain", "probe", "expected", "failure-mode", "walkthrough", "assembly-walkthrough", "group"].includes(n.kind) && n !== role);
  const blocks: WikiBlock[] = [];
  blocks.push(role?.text ? { p: linkText(ix, role.text, name) } : { p: [`No role is written for ${name} yet.`], muted: true });
  if (probes.length) {
    blocks.push({ h: "Probes" }, { table: { head: ["Where", "Condition", "Reading", "From"], rows: probes.map((n) => {
      const r = probeReading(ix, n);
      return [[linkTo(n, probeWhere(n))], [(n as { probe?: ProbeField }).probe?.condition ?? "—"], [r.reading + (r.outOfDate ? " (out of date)" : "")], [r.from]];
    }) } });
  }
  if (notes.length) blocks.push({ h: "Notes" }, { list: notes.map((n) => linkText(ix, n.text ?? recordTitle(n), name)) });
  const pinRefs = net?.pins ?? [];
  const info: WikiInfoRow[] = [];
  if (pinRefs.length) info.push({ label: "Pins", value: [...commaList(pinRefs.slice(0, 10).map((x) => {
    const part = ix.partOfRef.get(x.split(".")[0]!);
    return part ? partLink(part, x) : x;
  })), ...(pinRefs.length > 10 ? [` +${pinRefs.length - 10}`] : [])] });
  if (net?.power) info.push({ label: "Kind", value: ["power"] });
  for (const c of chains.slice(0, 2)) info.push({ label: "Chain", value: [linkTo(c)] });
  if (probes.length) info.push({ label: "Probes", value: [String(probes.length)] });
  return { key, title: name, lede: [`Net${net ? `, ${pinRefs.length} pin${pinRefs.length === 1 ? "" : "s"}` : " (not on the schematic now)"}.`], crumbs: ["Nets", name], under: "nets", infobox: { title: name, rows: info, pills: pills(net ? { label: "Show on schematic", hint: "Highlights the net; your view stays where it is (Q0044)", do: { act: "show", refs: [name], ids: [] } } : undefined, ...runsOf(ix, probes).slice(0, 1).map((r) => runPill(ix, r))) }, blocks, records: recs.map((n) => n.id) };
}

function chainPage(ix: WikiIndex, n: KnowledgeNode): WikiPage {
  const key = `chain:${n.id}`;
  const stages = arr<{ id?: string; name?: string; text?: string; from?: number; to?: number }>((n as { stages?: unknown }).stages);
  const path = arr<{ alias?: string; part?: string; net?: string; pin?: string }>((n as { path?: unknown }).path);
  const recs = (ix.aboutPage.get(key) ?? []).map((id) => ix.byId.get(id)!).filter(Boolean);
  const probes = [...(ix.byKind.get("probe") ?? [])].filter((p) => arr<AboutSubject>(p.about).some((s) => path.some((x) => x.net && s.subject === `net:${x.net}`)));
  const blocks: WikiBlock[] = [];
  if (n.text) blocks.push({ p: linkText(ix, n.text) });
  stages.forEach((s, i) => {
    blocks.push({ h: `${i + 1}. ${s.name ? s.name[0]!.toUpperCase() + s.name.slice(1) : `Stage ${i + 1}`}` });
    if (s.text) blocks.push({ p: linkText(ix, s.text) });
    const nets = path.slice(s.from ?? 0, (s.to ?? s.from ?? 0) + 1).filter((x) => x.net).map((x) => x.net!);
    const here = probes.filter((p) => arr<AboutSubject>(p.about).some((a) => nets.some((nn) => a.subject === `net:${nn}`)));
    for (const p of here) {
      const r = probeReading(ix, p);
      blocks.push({ p: [linkTo(p, probeWhere(p)), `: ${(p as { probe?: ProbeField }).probe?.condition ? `${(p as { probe?: ProbeField }).probe!.condition}, ` : ""}reads `, r.reading + (r.outOfDate ? " (out of date)" : ""), " (", r.from, ")."], muted: r.missing });
    }
  });
  const answers = (ix.byKind.get("answer-template") ?? []).filter((t) => String((t as { chain?: unknown }).chain) === n.id);
  if (answers.length) blocks.push({ h: "Technician answer" }, { list: answers.map((a) => [linkTo(a), `: ${a.text ?? ""}`]) });
  const fm = recs.filter((r) => r.kind === "failure-mode");
  if (fm.length) blocks.push({ h: "Failure modes" }, { p: [`${fm.length} failure modes act on this chain. `, { to: "fmea", text: "All FMEA rows" }, "."] });
  const first = path[0]?.alias;
  const last = path[path.length - 1]?.alias;
  const info: WikiInfoRow[] = rows(row("Kind", `${str((n as { chain?: unknown }).chain) ?? ""} chain`.trim()), row("From", first), row("To", last), row("Stages", String(stages.length)), probes.length ? row("Probes", `${probes.filter((p) => !probeReading(ix, p).missing).length} with a reading, ${probes.filter((p) => probeReading(ix, p).missing).length} missing`) : undefined);
  const refs = path.map((x) => x.alias).filter((x): x is string => !!x);
  return { key, title: recordTitle(n), lede: [`${str((n as { chain?: unknown }).chain) === "power" ? "Power" : "Signal"} chain, ${stages.length} stage${stages.length === 1 ? "" : "s"}.`], crumbs: ["Chains", recordTitle(n)], under: "chains", infobox: { title: recordTitle(n), rows: info, pills: pills(showPill(refs, []), { label: "Walk through", hint: "Steps through the stages on the schematic; your view stays where it is", do: { act: "walk", chain: n.id } }) }, blocks, records: [n.id, ...recs.map((r) => r.id)] };
}

function equationPage(ix: WikiIndex, n: KnowledgeNode): WikiPage {
  const key = `equation:${n.id}`;
  const eq = ((n as { equation?: { latex?: string; where?: Record<string, string>; assumptions?: string[]; model?: string } }).equation ?? {});
  const blocks: WikiBlock[] = [];
  if (n.text) blocks.push({ p: linkText(ix, n.text) });
  if (eq.latex) blocks.push({ math: eq.latex });
  const where = Object.entries(eq.where ?? {});
  const info: WikiInfoRow[] = [];
  if (where.length) {
    const words: WikiInline[] = ["With "];
    where.forEach(([sym, what], i) => {
      if (i) words.push(i === where.length - 1 ? " and " : ", ");
      // "R3 (100K)": the live value from the schematic beats the one written then.
      const ref = /^([A-Za-z]+\d+)/.exec(what)?.[1];
      const part = ref ? ix.partOfRef.get(ref) : undefined;
      words.push(part ? partLink(part) : what.split(" ")[0]!, ` = ${part?.value ?? /\(([^)]+)\)/.exec(what)?.[1] ?? "?"}`);
      info.push({ label: sym.replace(/_\{?([^}]*)\}?/, "$1"), value: [part ? part.value : /\(([^)]+)\)/.exec(what)?.[1] ?? "not given"] });
    });
    words.push(" (read from the schematic).");
    blocks.push({ p: words });
  }
  if (eq.assumptions?.length || eq.model) {
    blocks.push({ h: "Assumptions" });
    blocks.push({ list: [...(eq.assumptions ?? []).map((a) => linkText(ix, `It assumes ${a}.`)), ...(eq.model ? [[`It is an ${eq.model} model.`]] : [])] });
  }
  const groupLink = arr<AboutSubject>(n.about).map((s) => subjectLink(ix, s)).filter((x): x is WikiInline => !!x);
  if (groupLink.length) info.unshift({ label: "Of", value: groupLink });
  return { key, title: recordTitle(n).replace(/\.$/, ""), lede: ["Equation", ...(groupLink.length ? [" of ", ...groupLink] : []), "."], crumbs: ["Equations", recordTitle(n)], under: "equations", infobox: { title: recordTitle(n).replace(/\.$/, ""), rows: info, pills: [] }, blocks, records: [n.id] };
}

/** What each member of a group is for, by its own role; a part with one pin (a test point) also says the net it is on, read from the schematic. */
function memberTable(ix: WikiIndex, g: KnowledgeNode): WikiBlock[] {
  const rows = arr<AboutSubject>(g.about).flatMap((s) => {
    const link = subjectLink(ix, s);
    if (!link || typeof link === "string") return [];
    const recs = (ix.aboutPage.get(link.to) ?? []).map((id) => ix.byId.get(id)!).filter(Boolean);
    const role = recs.find((r) => r.kind === "role") ?? recs.find((r) => r.kind === "behaviour");
    const part = link.to.startsWith("part:") ? ix.partOfUuid.get(link.to.slice(5)) : undefined, ref = part?.ref ?? str(s.alias) ?? "", pins = part?.pins ?? [];
    return [{ link, text: role?.text, net: pins.length === 1 ? pins[0]!.net : undefined, ref }];
  }).sort((x, y) => refOrder(x.ref, y.ref));
  if (!rows.some((r) => r.text || r.net)) return [];
  const nets = rows.some((r) => r.net);
  return [{ h: "Members" }, { table: { head: ["Member", ...(nets ? ["Net"] : []), "What it does"], rows: rows.map((r) => [[r.link], ...(nets ? [[r.net ? { to: `net:${r.net}`, text: r.net } : "—"]] : []), r.text ? linkText(ix, r.text, r.ref) : ["No role is written yet."]]) } }];
}

/** Any other record's page (a group, a note, an interface, a measurement, a decision, an answer …). */
function recordPage(ix: WikiIndex, n: KnowledgeNode): WikiPage {
  const own = recordPageKey(n) ?? `record:${n.id}`;
  const under = (Object.entries(INDEX_KINDS).find(([, ks]) => ks!.includes(n.kind))?.[0] ?? "notes") as WikiIndexKey;
  const recs = (ix.aboutPage.get(own) ?? []).map((id) => ix.byId.get(id)!).filter((r) => r && r.id !== n.id);
  const subjects = arr<AboutSubject>(n.about).map((s) => subjectLink(ix, s)).filter((x): x is WikiInline => !!x);
  const blocks: WikiBlock[] = [];
  const info: WikiInfoRow[] = [{ label: "Kind", value: [n.kind.replace(/-/g, " ")] }];
  const fn = str((n as { function?: unknown }).function);
  if (n.text) blocks.push({ p: linkText(ix, n.text) });
  if (n.kind === "group") {
    if (subjects.length) info.push({ label: "Members", value: commaList(subjects) });
    if (fn) info.push({ label: "Function", value: [fn] });
    const eqs = recs.filter((r) => r.kind === "equation");
    if (eqs.length) blocks.push({ h: "Equations" }, { list: eqs.map((e) => [linkTo(e)]) });
    const beh = recs.filter((r) => r.kind === "behaviour");
    for (const b of beh) blocks.push({ p: linkText(ix, b.text ?? "") });
    blocks.push(...memberTable(ix, n));
    const more = recs.filter((r) => !["equation", "behaviour", "probe", "expected", "failure-mode", "failure", "chain", "group"].includes(r.kind));
    if (more.length) blocks.push({ h: "Notes and decisions" }, { list: more.map((r) => { const t = recordTitle(r), x = (r.text ?? "").trim(); return [linkTo(r), ...(x && x !== t && !/^\|/m.test(x) ? [": ", ...linkText(ix, x)] : [])]; }) });
    const chains = (ix.byKind.get("chain") ?? []).filter((c) => arr<AboutSubject>(n.about).some((s) => s.subject?.startsWith("part:") && arr<AboutSubject>(c.about).some((x) => x.subject === s.subject)));
    if (chains.length) blocks.push({ h: "See also" }, { list: chains.map((c) => [linkTo(c), " (chain)"]) });
  } else if (n.kind === "interface") {
    // A named reference reads by its alias in the record's about (Standoff 2), else its id without the ref- prefix.
    const aliasOfRef = new Map(arr<{ ref?: string; alias?: string }>(n.about).filter((a) => a.ref && a.alias).map((a) => [a.ref!, a.alias!]));
    const sides = arr<{ item?: string; ref?: string; side?: string; namedRef?: string }>((n as { sides?: unknown }).sides).map((x) => (x.namedRef && !x.ref ? { ...x, ref: aliasOfRef.get(x.namedRef) ?? x.namedRef.replace(/^ref-/, "") } : x));
    info.push(...rows(row("Interface", str((n as { interface?: unknown }).interface)), ...sides.map((s) => row(s.side ? `${s.side[0]!.toUpperCase()}${s.side.slice(1)}` : "Side", [`${s.ref ?? s.namedRef ?? ""}${s.item ? ` in ${s.item}` : ""}`.trim()]))));
    if (sides.length) blocks.push({ h: "Mates with" }, { list: sides.map((s) => [`${s.ref ?? s.namedRef ?? "?"}${s.item ? `, in cell ${s.item}` : ""}${s.side ? ` (${s.side})` : ""}`]) });
  } else if (n.kind === "measurement") {
    const live = ix.src.live?.[n.id];
    info.push(...rows(row("Between", arr<string>((n as { between?: unknown }).between).join(" and ") || undefined), row("Value", live?.value ?? str((n as { value?: unknown }).value) ?? firstSentence(n.text)?.split(" between")[0]), live?.outOfDate ? row("State", "out of date: the model changed since") : undefined));
  } else if (n.kind === "intent") {
    const said = str((n as { words?: unknown }).words);
    if (said) blocks.push({ h: "In their words" }, { p: [`“${said}”${str((n as { saidBy?: unknown }).saidBy) ? ` (${(n as unknown as { saidBy: string }).saidBy})` : ""}`] });
    info.push(...rows(row("About", subjects)));
  } else if (n.kind === "answer-template") {
    const t = ((n as { template?: Record<string, string> }).template ?? {});
    if (t.question) info.push({ label: "Question", value: [t.question] });
    const chain = str((n as { chain?: unknown }).chain);
    const c = chain ? ix.byId.get(chain) : undefined;
    if (c) info.push({ label: "Chain", value: [linkTo(c)] });
    if (t.intro) blocks.push({ p: [t.intro] });
  } else if (n.kind === "failure-mode") {
    info.push(...rows(row("Part", subjects.filter((x) => typeof x !== "string" && x.to.startsWith("part:"))), row("Mode", str((n as { mode?: unknown }).mode)), row("Severity", typeof (n as { severity?: unknown }).severity === "number" ? String((n as unknown as { severity: number }).severity) : "not judged")));
    const eff = str((n as { effectText?: unknown }).effectText);
    if (eff) blocks.push({ h: "Effect" }, { p: linkText(ix, eff) });
    const det = str((n as { detect?: unknown }).detect);
    if (det) blocks.push({ h: "Detection" }, { p: linkText(ix, det) });
  } else if (n.kind === "probe" || n.kind === "expected") {
    const r = probeReading(ix, n);
    const p = (n as { probe?: ProbeField }).probe;
    info.push(...rows(row("Where", probeWhere(n)), row("Quantity", p?.quantity), row("Condition", p?.condition), { label: "Reading", value: [r.reading + (r.outOfDate ? " (out of date)" : "")], ...(r.missing ? { missing: true } : {}) }, { label: "From", value: [r.from] }));
  } else if (subjects.length) {
    info.push({ label: "About", value: commaList(subjects) });
  }
  const refs = arr<AboutSubject>(n.about).map((s) => str(s.alias)).filter((x): x is string => !!x && ix.partOfRef.has(x.split(".")[0]!));
  const run = (n as { probe?: ProbeField }).probe?.source?.run;
  const pl = pills(refs.length && ix.src.netlist ? showPill(refs, []) : undefined, run ? runPill(ix, run) : undefined, n.kind === "intent" || n.kind === "interface" ? { label: "Show in 3D", hint: "Highlights it in Niulang's 3D window; your view stays where it is", do: { act: "show3d", subject: String(arr<AboutSubject>(n.about)[0]?.subject ?? `record:${n.id}`) } } : undefined, n.kind === "interface" ? { label: "Open in assembly", hint: "Opens the assembly it belongs to in Niulang", do: { act: "assembly" } } : undefined);
  const title = recordTitle(n);
  return { key: own, title, lede: [`${n.kind[0]!.toUpperCase()}${n.kind.slice(1).replace(/-/g, " ")}`, ...(subjects.length && n.kind !== "group" ? [" about ", ...joinWords(subjects.slice(0, 4))] : n.kind === "group" && subjects.length ? [": ", ...joinWords(subjects.slice(0, 6), "and")] : []), "."], crumbs: [INDEX_WORD[under], title], under, infobox: { title, rows: info, pills: pl }, blocks, records: [n.id, ...recs.map((r) => r.id)] };
}

/** A feature's, body's, face's or mate's page (Niulang's model, with its design intent and measurements). */
function modelPage(ix: WikiIndex, kind: "feature" | "body" | "face" | "mate", id: string): WikiPage | undefined {
  const m = ix.src.model;
  if (!m) return undefined;
  const key = `${kind}:${id}`;
  const recs = (ix.aboutPage.get(key) ?? []).map((x) => ix.byId.get(x)!).filter(Boolean);
  const intents = recs.filter((n) => n.kind === "intent");
  const blocks: WikiBlock[] = [];
  const info: WikiInfoRow[] = [];
  let title = id;
  let under: WikiIndexKey = "features";
  const pl: WikiPill[] = [{ label: "Show in 3D", hint: "Highlights it in Niulang's 3D window; your view stays where it is (Q0044)", do: { act: "show3d", subject: key } }];
  if (kind === "feature") {
    const f = m.features?.find((x) => x.id === id);
    if (!f) return undefined;
    title = f.title ?? f.id;
    const body = m.bodies?.find((b) => b.id === f.body);
    info.push(...rows(row("Type", f.feature), body ? { label: "Body", value: [{ to: `body:${body.id}`, text: body.title ?? body.id }] } : undefined, f.suppressed ? row("State", "suppressed") : undefined));
    const params = Object.entries(f.params ?? {}).filter(([, v]) => typeof v === "number" || typeof v === "string" || typeof v === "boolean");
    if (params.length) {
      info.push({ section: "Parameters" });
      for (const [k, v] of params.slice(0, 10)) info.push({ label: k, value: [String(v)] });
    }
    const deps = (m.features ?? []).filter((x) => x.body === f.body && (m.features ?? []).indexOf(x) > (m.features ?? []).indexOf(f));
    if (f.sketch) {
      const sk = m.sketches?.find((s) => s.id === f.sketch);
      blocks.push({ h: "Sketch" }, { p: [`Drawn on ${sk?.title ?? f.sketch}.`] });
      pl.push({ label: "Open sketch", hint: "Opens the sketch", do: { act: "sketch", id: f.sketch } });
    }
    if (deps.length) blocks.push({ h: "What depends on it" }, { p: ["Later features on the same body: ", ...joinWords(deps.slice(0, 8).map((d) => ({ to: `feature:${d.id}`, text: d.title ?? d.id }))), "."] });
    // Why it is there and why it changed (Niulang D0098), oldest first: the card's Knowledge fold had them (fixK9).
    if (f.reasons?.length) blocks.push({ h: "Reasons with its changes" }, { list: f.reasons.map((r) => [`${r.action === "delete" ? "Removed" : r.action === "edit" ? "Changed" : "Made"}: ${r.text} (${r.by}${r.at ? `, ${r.at.slice(0, 10)}` : ""}${r.proposed ? ", proposed" : ""})`]) });
    info.push(...madeRows(f.made));
  } else if (kind === "body") {
    under = "bodies";
    const b = m.bodies?.find((x) => x.id === id);
    if (!b) return undefined;
    title = b.title ?? b.id;
    info.push(...rows(row("Features", String(b.features?.length ?? 0)), row("Material", b.material), row("Mass", b.mass)));
    const fs = (b.features ?? []).map((fid) => m.features?.find((f) => f.id === fid)).filter((f): f is NonNullable<typeof f> => !!f);
    if (fs.length) blocks.push({ h: "Features" }, { list: fs.map((f) => [{ to: `feature:${f.id}`, text: f.title ?? f.id }, f.feature ? ` (${f.feature})` : ""]) });
  } else if (kind === "face") {
    under = "faces";
    const f = m.faces?.find((x) => x.id === id);
    if (!f) return undefined;
    title = f.name ?? f.id;
    const feat = m.features?.find((x) => x.id === f.feature);
    info.push(...rows(feat ? { label: "Feature", value: [{ to: `feature:${feat.id}`, text: feat.title ?? feat.id }] } : undefined, row("Body", m.bodies?.find((b) => b.id === f.body)?.title ?? f.body)));
    info.push(...madeRows(f.made));
  } else {
    under = "mates";
    const x = m.mates?.find((y) => y.id === id);
    if (!x) return undefined;
    title = x.title ?? x.id;
    info.push(...rows(row("Kind", x.kind), row("Between", [x.a, x.b].filter(Boolean).join(" and ") || undefined)));
    if (x.text) blocks.push({ p: [x.text] });
    pl.push({ label: "Open in assembly", hint: "Opens the assembly in 3D", do: { act: "assembly" } });
  }
  if (intents.length) {
    blocks.unshift({ h: "Design intent" }, { list: intents.map((n) => [linkTo(n, n.text ?? recordTitle(n))]) });
  }
  const meas = recs.filter((n) => n.kind === "measurement");
  if (meas.length) blocks.push({ h: "Measurements" }, { list: meas.map((n) => [linkTo(n)]) });
  // Decisions and other notes about it (the card's Knowledge fold listed them with its intent, fixK9).
  const other = recs.filter((n) => n.kind !== "intent" && n.kind !== "measurement");
  if (other.length) blocks.push({ h: "Decisions and notes" }, { list: other.map((n) => [linkTo(n, n.text ?? recordTitle(n))]) });
  if (!blocks.length) blocks.push({ p: [`Nothing is written about this ${kind} yet.`], muted: true });
  if (m.drawing) pl.push({ label: "Open drawing", hint: "Opens the cell's drawing", do: { act: "drawing" } });
  const word = { feature: "Feature", body: "Body", face: "Face", mate: "Mate" }[kind];
  return { key, title, lede: [`${word} of ${ix.src.name}.`], crumbs: [INDEX_WORD[under], title], under, infobox: { title, rows: info, pills: pl }, blocks, records: recs.map((n) => n.id) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Talk, History, Page information
// ---------------------------------------------------------------------------------------------------------------------

export interface WikiTalkPost {
  id: string;
  by: string;
  model: boolean;
  at?: string;
  text: string;
  /** The record the post is about. */
  about?: { id: string; title: string };
  /** Posted by Qixi from a verdict or dispute (v1). */
  auto?: string;
  replies: { id: string; by: string; model: boolean; at?: string; text: string; resolves?: boolean }[];
  resolved: boolean;
  title?: string;
}

/** The page's Talk: topics written there, and the verdicts and disputes on its records (posted automatically). */
export function wikiTalk(ix: WikiIndex, page: WikiPage): WikiTalkPost[] {
  const posts: WikiTalkPost[] = [];
  const replies = new Map<string, KnowledgeNode[]>();
  for (const n of ix.talk.get(page.key) ?? []) {
    if (n.kind !== "talk-reply") continue;
    const t = String((n as { topic?: unknown }).topic ?? "");
    replies.set(t, [...(replies.get(t) ?? []), n]);
  }
  // Replies to automatic posts sit in the talk file with the page they were written on.
  for (const list of ix.talk.values()) for (const n of list) {
    const t = String((n as { topic?: unknown }).topic ?? "");
    if (n.kind === "talk-reply" && t.startsWith("auto:") && !(replies.get(t) ?? []).includes(n)) replies.set(t, [...(replies.get(t) ?? []), n]);
  }
  const replyOf = (n: KnowledgeNode) => ({ id: n.id, by: authorOf(n), model: byModel(n), ...(str((n.prov as { at?: string } | undefined)?.at) ? { at: str((n.prov as { at?: string }).at)! } : {}), text: n.text ?? "", ...((n as { resolves?: unknown }).resolves ? { resolves: true } : {}) });
  for (const n of ix.talk.get(page.key) ?? []) {
    if (n.kind !== "talk") continue;
    const about = str((n as { record?: unknown }).record);
    const rs = (replies.get(n.id) ?? []).map(replyOf);
    posts.push({ id: n.id, by: authorOf(n), model: byModel(n), ...(str((n.prov as { at?: string } | undefined)?.at) ? { at: str((n.prov as { at?: string }).at)! } : {}), text: n.text ?? "", ...(n.title ? { title: n.title } : {}), ...(about && ix.byId.get(about) ? { about: { id: about, title: recordTitle(ix.byId.get(about)!) } } : {}), replies: rs, resolved: rs.some((r) => r.resolves) || !!(n as { resolved?: unknown }).resolved });
  }
  for (const id of page.records) {
    const n = ix.byId.get(id);
    if (!n) continue;
    verdictsOf(n).forEach((v, i) => {
      if (v.level !== "disputed" && v.level !== "verified") return;
      const pid = `auto:${n.id}:${i}`;
      const rs = (replies.get(pid) ?? []).map(replyOf);
      posts.push({ id: pid, by: v.by, model: v.who === "model", ...(v.at ? { at: v.at } : {}), text: `${v.level === "disputed" ? "Disputed" : "Verified"} ${recordTitle(n)}${v.note ? `: “${v.note}”` : "."}`, about: { id: n.id, title: recordTitle(n) }, auto: v.how === "re-derived" ? "posted by Verify with another model" : "posted from a verdict", replies: rs, resolved: rs.some((r) => r.resolves) || v.level === "verified" });
    });
  }
  return posts.sort((a, b) => String(b.at ?? "").localeCompare(String(a.at ?? "")));
}

export interface WikiHistoryRow {
  /** The history line's id (Restore this version takes it). */
  id?: string;
  at: string;
  by: string;
  model: boolean;
  record: string;
  recordTitle: string;
  change: string;
  why?: string;
  /** The record as it became, for View and Compare. */
  after?: KnowledgeNode;
  verification?: string;
}

/** Every change to the page's records, newest first (from `knowledge/history/`), and the verdicts on them. */
export function wikiHistory(ix: WikiIndex, page: WikiPage): WikiHistoryRow[] {
  const mine = new Set(page.records);
  const out: WikiHistoryRow[] = [];
  for (const c of ix.src.history ?? []) {
    if (!mine.has(c.record)) continue;
    const n = c.after ?? ix.byId.get(c.record);
    out.push({ ...(c.id ? { id: c.id } : {}), at: c.at, by: c.model ?? c.by, model: !!c.model || isModelId(c.by), record: c.record, recordTitle: n ? `${n.kind.replace(/-/g, " ")}: ${recordTitle(n)}` : c.record, change: c.change, ...(c.why ? { why: c.why } : {}), ...(c.after ? { after: c.after } : {}) });
  }
  // Verdicts written before b7's history (or kept only in the record's provenance) show too.
  const logged = new Set(out.filter((r) => r.change === "verified" || r.change === "disputed").map((r) => `${r.record}@${r.at}`));
  for (const id of mine) {
    const n = ix.byId.get(id);
    if (!n) continue;
    for (const v of verdictsOf(n)) {
      if (!v.at || logged.has(`${id}@${v.at}`) || (v.level !== "verified" && v.level !== "disputed")) continue;
      out.push({ at: v.at, by: v.by, model: v.who === "model", record: id, recordTitle: `${n.kind.replace(/-/g, " ")}: ${recordTitle(n)}`, change: v.level, ...(v.note ? { why: v.note } : {}), verification: v.level });
    }
    if (!(ix.src.history ?? []).some((c) => c.record === id)) {
      const at = str((n.prov as { at?: string } | undefined)?.at);
      if (at) out.push({ at, by: authorOf(n), model: byModel(n), record: id, recordTitle: `${n.kind.replace(/-/g, " ")}: ${recordTitle(n)}`, change: "written", ...(str((n.prov as { why?: string } | undefined)?.why) ? { why: str((n.prov as { why: string }).why)! } : {}), after: n });
    }
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

export interface WikiInfoRecord {
  id: string;
  title: string;
  kind: string;
  writtenBy: string;
  writtenAt?: string;
  lastBy?: string;
  lastAt?: string;
  changes: number;
  verification: string;
  verdicts: string;
  stale?: boolean;
  sources: string[];
}

/** Page information: per record, who wrote, edited and verified it, and its sources; a one-line summary. */
export function wikiInfo(ix: WikiIndex, page: WikiPage): { records: WikiInfoRecord[]; summary: string } {
  const list: WikiInfoRecord[] = [];
  for (const id of page.records) {
    const n = ix.byId.get(id);
    if (!n) continue;
    const changes = (ix.src.history ?? []).filter((c) => c.record === id && c.change !== "verified" && c.change !== "disputed");
    const first = changes[0];
    const last = changes[changes.length - 1];
    const lv = levelOf(n);
    const verdicts = verdictsOf(n);
    const sources = [
      ...arr<string>((n as { sources?: unknown }).sources),
      ...((n as { probe?: ProbeField }).probe?.source?.run ? [`run ${(n as unknown as { probe: ProbeField }).probe.source!.run!.slice(0, 8)}`] : []),
      ...(str((n.basis ?? {}).snapshot) ? ["the schematic"] : []),
      ...(str(((n as { effect?: { circuit?: string } }).effect ?? {}).circuit) ? ["fault runs"] : []),
    ];
    list.push({
      id, title: recordTitle(n), kind: n.kind,
      writtenBy: first ? first.model ?? first.by : authorOf(n),
      ...(first?.at ?? str((n.prov as { at?: string } | undefined)?.at) ? { writtenAt: (first?.at ?? str((n.prov as { at?: string }).at))! } : {}),
      ...(last && last !== first ? { lastBy: last.model ?? last.by, lastAt: last.at } : {}),
      changes: Math.max(1, changes.length),
      verification: lv.level === "unverified" ? "unverified" : `${lv.level} by ${lv.by}${lv.who === "model" ? " (a model)" : ""}`,
      verdicts: verdicts.length ? verdicts.map((v) => `${v.level} by ${v.by}`).join("; ") + (verdicts.some((v) => v.who === "person") ? "" : " · no person yet") : "",
      ...(((n.prov ?? {}) as { ver?: { stale?: boolean } }).ver?.stale ? { stale: true } : {}),
      sources: [...new Set(sources)].slice(0, 4),
    });
  }
  const ai = list.filter((r) => byModel(ix.byId.get(r.id))).length;
  const people = list.filter((r) => /verified by/.test(r.verification) && !/\(a model\)/.test(r.verification)).length;
  const disputed = list.filter((r) => r.verification.startsWith("disputed")).length;
  const models = [...new Set(list.filter((r) => byModel(ix.byId.get(r.id))).map((r) => r.writtenBy))];
  const summary = list.length
    ? `${list.length} record${list.length === 1 ? "" : "s"}, ${ai === list.length ? "all" : ai === 0 ? "none" : `${ai}`} AI-written${models.length && models.length <= 2 ? ` (${models.join(", ")})` : ""}, ${people} verified by a person${disputed ? `, ${disputed} disputed` : ""}.`
    : "No records on this page yet.";
  return { records: list, summary };
}

// ---------------------------------------------------------------------------------------------------------------------
// Search, and the Markdown export (knowledge/derived/wiki/)
// ---------------------------------------------------------------------------------------------------------------------

/** Pages whose title or text matches the words (each word somewhere), best first. */
export function wikiSearch(ix: WikiIndex, query: string, limit = 30, reading?: string): { key: string; title: string; line?: string }[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const out: { key: string; title: string; line?: string; score: number }[] = [];
  const consider = (key: string, title: string, text: string, line?: string) => {
    const t = title.toLowerCase();
    const all = `${t} ${text.toLowerCase()}`;
    if (!words.every((w) => all.includes(w))) return;
    out.push({ key, title, ...(line ? { line } : {}), score: words.filter((w) => t.includes(w)).length * 10 + (t.startsWith(words[0]!) ? 5 : 0) });
  };
  for (const p of ix.src.netlist?.parts ?? []) {
    const recs = (ix.aboutPage.get(`part:${p.ids[0]}`) ?? []).map((id) => ix.byId.get(id)?.text ?? "").join(" ");
    consider(`part:${p.ids[0] ?? p.ref}`, p.ref, `${p.value} ${p.libId} ${recs}`, p.value);
  }
  for (const n of ix.src.netlist?.nets ?? []) consider(`net:${n.name}`, n.name, (ix.aboutPage.get(`net:${n.name}`) ?? []).map((id) => ix.byId.get(id)?.text ?? "").join(" "));
  for (const n of ix.byId.values()) {
    if (n.kind === "talk-reply") continue;
    if (n.kind === "role" || n.kind === "failure-mode") continue; // they show on their part's page
    consider(recordPageKey(n) ?? `record:${n.id}`, recordTitle(n), `${n.kind} ${n.text ?? ""}`, firstSentence(n.text));
  }
  if (ix.chapters) chapterHits(ix.chapters, consider);
  // Each window finds what it shows: the datasheet's own rows there, everything else in Knowledge.
  if (reading !== undefined) out.splice(0, out.length, ...out.filter((h) => inDatasheet(h.key) === inDatasheet(reading)));
  for (const f of ix.src.model?.features ?? []) consider(`feature:${f.id}`, f.title ?? f.id, f.feature ?? "");
  return out.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title)).slice(0, limit).map(({ score: _s, ...r }) => r);
}

const mdEscape = (s: string) => s.replace(/([*_`[\]|])/g, "\\$1");
/** A page key's file in the export (`parts/R3.md`). */
export function wikiExportPath(ix: WikiIndex, key: string): string {
  key = key.split("#")[0]!;
  if (key === "home") return "index.md";
  if ((WIKI_CHAPTERS as readonly string[]).includes(key)) return `${key}.md`;
  if ((WIKI_INDEXES as readonly string[]).includes(key)) return `${key}.md`;
  const at = key.indexOf(":");
  const kind = key.slice(0, at);
  const id = key.slice(at + 1);
  const name = kind === "part" ? ix.partOfUuid.get(id)?.ref ?? id : kind === "net" ? id : ix.byId.get(id) ? recordTitle(ix.byId.get(id)!) : id;
  return `${kind}/${name.replace(/[^A-Za-z0-9._()+-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "page"}.md`;
}

function mdInline(ix: WikiIndex, from: string, xs: WikiInline[]): string {
  const up = from.includes("/") ? "../" : "";
  return xs.map((x) => (typeof x === "string" ? mdEscape(x) : /^https?:/i.test(x.to) ? `[${mdEscape(x.text)}](<${x.to.replace(/[<>\s]/g, encodeURIComponent)}>)` : x.to.startsWith("#") || /^(run|datasheet|wiki|bench):/.test(x.to) ? mdEscape(x.text) : `[${mdEscape(x.text)}](${up}${wikiExportPath(ix, x.to)})`)).join("");
}

/** One page as Markdown (relative links; a rebuildable cache, H1's rule for `derived/`). */
export function wikiMarkdown(ix: WikiIndex, page: WikiPage): string {
  const from = wikiExportPath(ix, page.key);
  const L = (xs: WikiInline[]) => mdInline(ix, from, xs);
  const out: string[] = [`# ${mdEscape(page.title)}`, ""];
  if (page.lede) out.push(`*${L(page.lede)}*`, "");
  if (page.infobox?.rows.length) {
    out.push("| | |", "|---|---|");
    for (const r of page.infobox.rows) out.push("section" in r ? `| **${mdEscape(r.section)}** | |` : `| ${mdEscape(r.label)} | ${L(r.value)} |`);
    out.push("");
  }
  for (const b of page.blocks.flatMap(plainBlocks)) {
    if ("h" in b) out.push(`## ${mdEscape(b.h)}`, "");
    else if ("sub" in b) out.push(`### ${L(b.sub)}`, "");
    else if ("p" in b) out.push(L(b.p), "");
    else if ("list" in b) out.push(...b.list.map((x, i) => `${b.ordered ? `${i + 1}.` : "-"} ${L(x)}`), "");
    else if ("math" in b) out.push("$$", b.math, "$$", "");
    else if ("table" in b) out.push(`| ${b.table.head.join(" | ")} |`, `|${b.table.head.map(() => "---").join("|")}|`, ...b.table.rows.map((r) => `| ${r.map((c) => L(c)).join(" | ")} |`), "");
    else if ("items" in b) out.push(...b.items.map((x) => `- [${mdEscape(x.title)}](${from.includes("/") ? "../" : ""}${wikiExportPath(ix, x.to)})${x.line ? `: ${mdEscape(x.line)}` : ""}${x.facts ? ` (${mdEscape(x.facts)})` : ""}`), "");
  }
  out.push(`---`, `Rendered from ${mdEscape(ix.src.dir)}/knowledge by Qixi (a rebuildable cache: edit the knowledge, not this file).`, "");
  return out.join("\n");
}

/** Every page as Markdown: `{ "index.md": …, "parts/R3.md": … }`. */
export function wikiExport(ix: WikiIndex): Record<string, string> {
  const keys = new Set<string>(["home"]);
  for (const e of wikiNav(ix)) keys.add(e.key.split("#")[0]!);
  for (const p of ix.src.netlist?.parts ?? []) keys.add(`part:${p.ids[0] ?? p.ref}`);
  for (const n of ix.src.netlist?.nets ?? []) if (!n.power || ix.aboutPage.has(`net:${n.name}`)) keys.add(`net:${n.name}`);
  for (const n of ix.byId.values()) if (n.kind !== "talk" && n.kind !== "talk-reply" && n.kind !== "role" && n.kind !== "failure-mode") keys.add(recordPageKey(n) ?? `record:${n.id}`);
  for (const f of ix.src.model?.features ?? []) keys.add(`feature:${f.id}`);
  for (const b of ix.src.model?.bodies ?? []) keys.add(`body:${b.id}`);
  const out: Record<string, string> = {};
  for (const k of keys) out[wikiExportPath(ix, k)] = wikiMarkdown(ix, wikiPage(ix, k));
  return out;
}
