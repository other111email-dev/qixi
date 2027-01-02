/**
 * A part's Datasheet window, and the errata in its Knowledge window, as wiki pages (Qixi Q0597; Ben, 2027-01-01: "We know jsonl
 * can be formatted pretty, such as how we formatted knowledge jsonl into wikipedia style. I wonder if we can reuse code.
 * Then all datasheet and errata can share same look."). Read from `views/datasheet/datasheet.jsonl`, `registers.jsonl` and
 * `knowledge/errata.jsonl` each time and stored nowhere else: the view holds the facts, the window draws them.
 *
 * Two windows, since a datasheet is a document for a product's customers and knowledge can be internal. What is about the
 * reading (marks, contradictions, who read it, what nobody read) carries `inside`, apart from what the part promises.
 *
 * The same blocks serve the window, an agent's `wiki_page` and the Markdown export. Four kinds of block are new, because
 * nothing there could hold them: `values` (a row with its limits, unit, conditions and page), `curves` (points to draw), `register` (its bits) and
 * `fault` (a contradiction or an erratum: when, what to do, where it says so).
 *
 * Chapters, their names and order, and the values shown first are part-classes.ts's (Q0583), the one list of them. Within a
 * chapter, rows stand under the datasheet's own table when the claim names one or the inventory does.
 * Pure (portable, D0019).
 */
import type { PartCircuit } from "./part-circuits.ts";
import { csvColumn, type DsParsed, type DsRecord, type DsSource, type CsvTable, parseCsv, parseDatasheetRecords } from "./datasheet-records.ts";
import { type Erratum, type ErratumSource, errataFor, fromMaker, parseErrata } from "./errata.ts";
import { type ChapterId, chapterOf, CHAPTERS, type ChapterState, chapterStates, partClassOf, type Skipped } from "./part-classes.ts";
import { dimNames, fieldBits, parseRegisters, type RegDoc, registerFacts, type RegLine, svdInt } from "./registers.ts";
import type { WikiBlock, WikiInfoRow, WikiInline, WikiNavEntry, WikiPage, WikiPill } from "./wiki.ts";

/** The files as the host read them (`data`: the datasheet view's CSV files by their path in it). */
export interface WikiChapterFiles {
  datasheet?: string;
  data?: Readonly<Record<string, string>>;
  registers?: string;
  errata?: string;
  /** The circuits that show this part. */
  circuits?: readonly PartCircuit[];
}
export interface WikiChapters {
  datasheet?: DsParsed;
  data: Readonly<Record<string, CsvTable>>;
  registers?: RegDoc;
  errata?: Erratum[];
  /** A file that is there and can't be read: said on its page. */
  broken: Partial<Record<WikiChapter, string>>;
  built: Map<string, Built>;
  circuits?: readonly PartCircuit[];
}
/** An example circuit or a block diagram, a cell of its own (Q0596). */
export type WikiCircuit = Omit<PartCircuit, "from" | "dir"> & { from?: WikiInline[] };
export const WIKI_CHAPTERS = ["datasheet", "registers", "errata"] as const;
export type WikiChapter = (typeof WIKI_CHAPTERS)[number];
const WORD: Record<WikiChapter, string> = { datasheet: "Datasheet", registers: "Registers", errata: "Errata" };
/** The pins of this part that the cell open in the session has joined to something, so its own errata come first. */
export interface WikiOnBoard {
  cell: string;
  pins: readonly string[];
}

export interface WikiValueRow {
  /** Where a link to it lands on the page. */
  id?: string;
  name: string;
  symbol?: string;
  /** Numbered marks: where the datasheet disagrees, or an erratum. */
  marks?: WikiInline[];
  conditions?: string;
  min?: string;
  typ?: string;
  max?: string;
  value?: string;
  unit?: string;
  page?: WikiInline;
  note?: string;
  /** The command, register or field it belongs to. */
  of?: WikiInline[];
  /** The same quantity as the row above, at other conditions. */
  same?: true;
}
export interface WikiValues {
  cols: ("min" | "typ" | "max" | "value")[];
  rows: WikiValueRow[];
}
export interface WikiAxis {
  label: string;
  unit: string;
  log: boolean;
}
export interface WikiCurve {
  title: string;
  marks?: WikiInline[];
  /** What holds for every line of it. */
  at?: string;
  x: WikiAxis;
  y: WikiAxis;
  lines: { name: string; points: [number, number][] }[];
  /** "Figure 5-38, p. 24 · read from the picture". */
  from: WikiInline[];
}
export interface WikiFault {
  id: string;
  kind: "issue" | "erratum";
  title: string;
  from: WikiInline[];
  lines: { label: string; text: string }[];
  about: WikiInline[];
}
/** A register, bit by bit: a strip of its bits (rows of 8 or 16, the highest first) and what each field does. */
export interface WikiRegister {
  id: string;
  name: string;
  address?: string;
  what?: string;
  /** "read, write, after a reset 0x00": how it may be used, and its other rules. */
  facts: string;
  page?: WikiInline;
  marks?: WikiInline[];
  note?: string;
  strip: { bits: string; span: number; name?: string }[][];
  fields: { bits: string; name: string; what?: string; sets: { when?: string; values: { value: string; text: string }[] }[]; rules?: string; page?: WikiInline; marks?: WikiInline[] }[];
}

export type WikiAbsent = "not read" | "not given" | "left out";
interface Section {
  id: string;
  title: string;
  count?: number;
  blocks: WikiBlock[];
  /** A line before it in the list at the left. */
  sep?: true;
  /** About the reading, not about the part: never for a product's customers. */
  inside?: true;
  /** Usual for this kind of part and not here: nobody has read it, the maker doesn't give it, or it was left out on purpose. Three different things. */
  absent?: WikiAbsent;
  skipped?: Skipped[];
}
interface Built {
  page: WikiPage;
  sections: Section[];
}
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const objs = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);
const sentence = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);
const human = (s: string) => sentence(s.replace(/_/g, " "));

export function wikiChapters(files: WikiChapterFiles): WikiChapters {
  const out: WikiChapters = { data: Object.fromEntries(Object.entries(files.data ?? {}).map(([f, t]) => [f, parseCsv(t)])), broken: {}, built: new Map(), ...(files.circuits ? { circuits: files.circuits } : {}) };
  const read = (k: WikiChapter, f: () => void) => {
    try {
      f();
    } catch (e) {
      out.broken[k] = (e as Error).message;
    }
  };
  if (files.datasheet?.trim()) read("datasheet", () => void (out.datasheet = parseDatasheetRecords(files.datasheet!)));
  if (files.registers?.trim()) read("registers", () => void (out.registers = parseRegisters(files.registers!)));
  if (files.errata?.trim()) read("errata", () => {
    const e = parseErrata(files.errata!);
    out.errata = e.errata;
    if (e.problems.length && !e.errata.length) out.broken.errata = e.problems[0]!;
  });
  return out;
}

const has = (c: WikiChapters, k: WikiChapter): boolean => !!c.broken[k] || (k === "datasheet" ? !!c.datasheet?.records.some((r) => r.kind !== "inventory") || has(c, "registers") : k === "registers" ? !!c.registers?.lines.length : !!c.errata?.length);

/** Datasheet and Knowledge are two windows over the same blocks (Ben: "i do want leave knowledge and dataasheet separate"): which one a page is in. */
export const inDatasheet = (key: string | undefined): boolean => /^(?:datasheet|registers)(?:#|$)/.test(key ?? "");
export const hasDatasheet = (c: WikiChapters | undefined): boolean => !!c && has(c, "datasheet");

/** The Datasheet window's list: its own sections, and what nobody has read yet. */
export function datasheetNav(c: WikiChapters, name: string, key: string): WikiNavEntry[] {
  const k: WikiChapter = key.startsWith("registers") ? "registers" : "datasheet";
  return has(c, k) ? sectionNav(k, built(c, name, k)) : [];
}
const sectionNav = (k: WikiChapter, b: Built): WikiNavEntry[] => b.sections.map((s) => ({ key: `${k}#${s.absent ? ABSENT[s.absent].id : s.id}`, label: s.title, in: k, ...(s.count !== undefined ? { count: s.count } : {}), ...(s.sep ? { sep: true } : {}), ...(s.absent ? { absent: s.absent } : {}) }));
/** Errata in Knowledge's list, with the blocks of the chip under it while it is read. */
export function errataNav(c: WikiChapters, name: string, label: string, reading?: string, board?: WikiOnBoard): WikiNavEntry[] {
  if (!has(c, "errata")) return [];
  return [{ key: "errata", label, count: c.errata?.length ?? 0 }, ...(reading === "errata" ? sectionNav("errata", built(c, name, "errata", board)) : [])];
}
export function chapterPage(c: WikiChapters, name: string, key: string, board?: WikiOnBoard): WikiPage | undefined {
  const k = key.split("#")[0] as WikiChapter;
  return WIKI_CHAPTERS.includes(k) && has(c, k) ? built(c, name, k, board).page : undefined;
}
/** Built once for a state of the files (and of the open cell's pins). */
function built(c: WikiChapters, name: string, k: WikiChapter, board?: WikiOnBoard): Built {
  const at = k === "errata" && board ? `${k}\n${board.cell}\n${board.pins.join()}` : k;
  let b = c.built.get(at);
  if (!b) {
    b = c.broken[k] ? { page: page(k, `${name}: ${WORD[k].toLowerCase()}`, [], { blocks: [{ p: [`This file can't be read: ${c.broken[k]}.`] }] }), sections: [] }
      : k === "datasheet" ? datasheetPage(c, name) : k === "registers" ? registersPage(c, name) : errataPage(c, name, board);
    if (c.built.size > 8) c.built.clear();
    c.built.set(at, b);
  }
  return b;
}
const ABSENT: Readonly<Record<WikiAbsent, { id: string; title: string; say: string }>> = {
  "not read": { id: "not-read", title: "Not read yet", say: "They may be in the maker's PDF; nobody has read them into Qixi." },
  "not given": { id: "not-given", title: "Not given by the maker", say: "Every page was looked at, and the datasheet has none." },
  "left out": { id: "left-out", title: "Left out on purpose", say: "They are in the maker's PDF." },
};
const page = (k: WikiChapter, title: string, sections: Section[], more: Partial<WikiPage> = {}): WikiPage => ({
  key: k, title, crumbs: k === "errata" ? [WORD[k]] : [], under: k, index: { mode: "table" }, records: [], ...more,
  blocks: [...(more.blocks ?? []), ...sections.filter((s) => !s.absent).flatMap((s) => [{ h: s.title, id: s.id, ...(s.inside ? { inside: true as const } : {}) }, ...s.blocks]),
    ...(Object.keys(ABSENT) as WikiAbsent[]).flatMap((a): WikiBlock[] => {
      const mine = sections.filter((s) => s.absent === a), w = ABSENT[a];
      return mine.length ? [{ h: w.title, id: w.id, inside: true }, { p: [`${mine.map((s) => s.title).join(", ")}. ${w.say}`], muted: true }, ...mine.flatMap((s) => leftOut(s.skipped ?? []))] : [];
    })],
});
/** "Not read on purpose: reels (another package), p. 40, 41". */
const leftOut = (xs: readonly Skipped[]): WikiBlock[] => (xs.length ? [{ p: [`Not read on purpose: ${xs.map((x) => `${x.name} (${x.why.replace(/\.$/, "")}${x.pages.length ? `; p. ${pagesOf(x.pages)}` : ""})`).join("; ")}.`], muted: true }] : []);
/** 3, 4, 5, 9 → "3 to 5, 9". */
function pagesOf(pages: readonly number[]): string {
  const out: [number, number][] = [];
  for (const n of [...new Set(pages)].sort((a, b) => a - b)) if (out.length && out.at(-1)![1] === n - 1) out.at(-1)![1] = n; else out.push([n, n]);
  return out.map(([a, b]) => (a === b ? `${a}` : b === a + 1 ? `${a}, ${b}` : `${a} to ${b}`)).join(", ");
}
const section = (id: string, title: string, blocks: WikiBlock[], count?: number, sep?: true): Section[] => (blocks.length ? [{ id, title, blocks, ...(count ? { count } : {}), ...(sep ? { sep } : {}) }] : []);
const info = (label: string, value: string | WikiInline[] | undefined): WikiInfoRow[] => (value === undefined || !value.length ? [] : [{ label, value: typeof value === "string" ? [value] : value }]);

// ---------------------------------------------------------------------------------------------------------------------
// Words, units, pages
// ---------------------------------------------------------------------------------------------------------------------

/** A unit as people write it; Qixi's own spelling (UCUM) where the page's isn't kept. "1" is no unit. */
export const shownUnit = (u: string | undefined): string => (u === "1" ? "" : shownValue(u ?? ""));
/** The same in a value or a sentence: "10 kOhm" → "10 kΩ". */
function shownValue(u: string): string {
  return u.replace(/\bdeg ?C\b|\bCel\b/g, "°C").replace(/([kMGTmuµ]?)Ohm\b/g, "$1Ω").replace(/\bsqrt\(Hz\)/g, "√Hz").replace(/\bu(?=[AVFHWsmJgCΩ]\b)/g, "µ");
}
const withUnit = (v: string, u: string) => (u ? `${v}${u === "%" || u === "°C" ? " " : " "}${u}` : v);
/** What a claim or a figure holds at, in words: the page's own, else from `at`. */
const AT_LEFT_OUT = new Set(["rating", "order_code", "package"]);
function conditionWords(r: Obj): string {
  const own = str(r.conditions), at = isObj(r.at) ? r.at : {};
  const which = str(at.which);
  if (own) return which && !own.toLowerCase().includes(which.toLowerCase()) ? `${own}; ${which}` : own;
  return Object.entries(at).filter(([k, v]) => !AT_LEFT_OUT.has(k) && typeof v === "string").map(([k, v]) => (k === "which" || k === "conditions" ? String(v) : `${k.replace(/_/g, " ")} ${shownValue(String(v))}`)).join(", ");
}
const nameOf = (r: Obj): string => str((r.printed as Obj | undefined)?.name) ?? str(r.label) ?? (str(r.quantity) ? human(String(r.quantity)) : str(r.parameter) ? sentence(String(r.parameter)) : "");
const symbolOf = (r: Obj): string | undefined => str((r.printed as Obj | undefined)?.symbol) ?? str(r.symbol);
const unitOf = (r: Obj): string => str((r.printed as Obj | undefined)?.unit) ?? shownUnit(str(r.unit));

/** A link to a page of the maker's PDF: the maker's own address in a new tab, else the file kept here. */
function pageLinker(sources: readonly DsSource[]): (from: unknown) => WikiInline | undefined {
  const many = sources.length > 1;
  return (from) => {
    const f = isObj(from) ? from : {};
    const n = typeof f.page === "number" ? f.page : undefined;
    if (!n) return undefined;
    const s = sources.find((x) => x.id === f.source) ?? (sources.length === 1 ? sources[0] : undefined);
    const text = `${many && s ? `${(s.literature ?? s.name).split(/[ ,]/)[0]} ` : ""}p. ${n}`;
    const to = sourceLink(s, n);
    return to ? { to, text } : text;
  };
}
function sourceLink(s: DsSource | undefined, pageNo?: number): string | undefined {
  const at = pageNo ? `#page=${pageNo}` : "";
  return s?.url && /^https?:\/\//i.test(s.url) ? `${s.url.split("#")[0]}${at}` : s?.file ? `datasheet:views/datasheet/${s.file}${at}` : undefined;
}
function makersPdf(sources: readonly DsSource[], label = "Maker's PDF"): WikiPill[] {
  const url = sources.map((s) => sourceLink(s)).find((u) => u?.startsWith("http"));
  return url ? [{ label, hint: "Opens the maker's PDF in a new browser tab", do: { act: "link", url } }] : [];
}
const checked = (records: readonly { by?: unknown }[], header?: Obj): string | undefined => {
  const ver = isObj(header?.provenance) && isObj((header.provenance as Obj).verification) ? ((header.provenance as Obj).verification as Obj) : undefined;
  if (ver && ver.level === "verified" && str(ver.by)) return `by ${String(ver.by)}`;
  return records.some((r) => isObj(r.by) && r.by.kind === "human") ? undefined : "by no person yet";
};
const checkedRow = (said: string | undefined): WikiInfoRow[] => (said ? [{ label: "Checked", value: [said], ...(/^by no/.test(said) ? { missing: true } : {}) }] : []);

// ---------------------------------------------------------------------------------------------------------------------
// The datasheet
// ---------------------------------------------------------------------------------------------------------------------

/** What is said in words of ours; anything else with a value is a row like the numbers. */
const SAID = new Set("feature application description function application_advice handling use_restriction soldering storage_conditions test_method equation application_circuit derating reliability calibration ordering_code product_status packing packing_quantity marking rohs lead_free halogen_free moisture_sensitivity material qualification".split(" "));
/** Said as prose, under its own small heading. */
const PROSE = new Set(["feature", "application", "description", "function"]);
const TITLE = Object.fromEntries(CHAPTERS) as Record<ChapterId, string>;
/** A record's chapter. A sheet read before format 2 often says "absolute maximum" only in the name of its table. */
function chapterHere(r: DsRecord, table: string | undefined): ChapterId | undefined {
  const c = chapterOf(r), t = table ?? "";
  if (r.kind !== "claim" || c !== "electrical" || (isObj(r.at) && str(r.at.rating))) return c;
  if (/\bESD\b|absolute|maximum rating|limiting/i.test(t)) return "maximum";
  if (/characteristic/i.test(t)) return /\bAC\b|dynamic|switching|timing/i.test(t) ? "switching" : c;
  return /recommended|operating (range|condition)/i.test(t) ? "recommended" : /thermal/i.test(t) ? "thermal" : /\bAC\b|dynamic|switching|timing/i.test(t) ? "switching" : c;
}
const notStated = (r: Obj) => r.value === "not stated";
/** A whole table about another type or die than the usual one stands after the others. */
const otherType = (rs: DsRecord[]) => rs.every((r) => isObj(r.at) && !!str(r.at.which));
/** A table's heading, without what only points into it ("Table 7 (Continued)", "5.1, note 1", "…, column SS14"). */
const tableName = (t: string) => t.replace(/\s*\(continued\)/i, "").replace(/,\s*(?:note|column|row|line)s?\b.*$/i, "").trim();

const isPin = (c: DsRecord) => isObj(c.pin);
const isRow = (c: DsRecord) => ["min", "typ", "max"].some((k) => c[k] !== undefined) || (c.value !== undefined && !SAID.has(String(c.quantity ?? "")));
/** A value one can measure, not a sentence. */
const looksNumeric = (c: DsRecord) => ["min", "typ", "max"].some((k) => c[k] !== undefined) || !!str(c.unit) || /^[<>≤≥±+\-−]?\s*\d/.test(String(c.value ?? "")) && String(c.value).length < 40;

function datasheetPage(c: WikiChapters, name: string): Built {
  const ds: DsParsed = c.datasheet ?? { records: [], problems: [] } as unknown as DsParsed, header = ds.header, regs = c.registers?.lines.length ? registersPage(c, name) : undefined, sources = header?.sources ?? c.registers?.header.sources ?? [];
  const of = (kind: string) => ds.records.filter((r) => r.kind === kind);
  const claims = of("claim"), figures = of("figure"), tables = of("table"), inventory = of("inventory");
  const issues = of("issue").filter((i) => i.status !== "closed" && i.status !== "resolved" && str(i.text));
  const link = pageLinker(sources);
  const pageOf = (r: Obj) => link(r.from);
  // Marks: the datasheet's own contradictions, and the errata about a value.
  const marks = new Map<string, WikiInline[]>();
  const mark = (id: string, m: WikiInline) => marks.set(id, [...(marks.get(id) ?? []), m]);
  issues.forEach((i, n) => {
    for (const id of new Set(Array.isArray(i.about) ? i.about.map(String) : [])) mark(id, { to: `#issue-${n + 1}`, text: `⚠${n + 1}`, title: String(i.text).slice(0, 260), inside: true });
  });
  for (const e of c.errata ?? []) for (const a of e.about) if (a.startsWith("claim:")) mark(a.slice(6), { to: `errata#${e.id}`, text: "⚠ erratum", title: e.text, inside: true });
  const marked = (id: string) => (marks.has(id) ? { marks: marks.get(id)! } : {});

  // What a value belongs to: an erase time is its command's.
  const belongs = (r: DsRecord): WikiInline[] => (Array.isArray(r.of) ? r.of.map(String) : []).map((o) => {
    if (!o.startsWith("reg:")) return { to: o.startsWith("cmd:") ? "#commands" : o.startsWith("seq:") ? "#sequences" : "#interface", text: commandName(o) };
    const t = o.slice(4), reg = c.registers?.lines.find((l) => l.kind === "register" && l.fields?.length && (t === l.id || t.startsWith(`${l.id}.`)));
    return reg ? { to: `#${reg.id}`, text: t } : t;
  });
  // The table a claim stands in: it says so, or the list of the datasheet's tables does.
  const listed = new Map<string, string>();
  for (const i of inventory) if (i.what === "table" && str(i.name)) for (const id of Array.isArray(i.records) ? i.records.map(String) : []) if (!listed.has(id)) listed.set(id, String(i.name));
  const tableOf = (r: DsRecord) => {
    const t = str(isObj(r.from) ? r.from.table : undefined) ?? listed.get(r.id);
    return t ? tableName(t) : undefined;
  };
  const valueRow = (r: DsRecord): WikiValueRow => {
    const conditions = conditionWords(r), of = belongs(r), symbol = symbolOf(r), unit = unitOf(r), p = pageOf(r), said = str(r.note), note = said && !conditions.toLowerCase().includes(said.toLowerCase().replace(/\.$/, "")) ? said : undefined;
    return {
      id: `c-${r.id}`, name: nameOf(r), ...(symbol && symbol !== nameOf(r) ? { symbol } : {}), ...marked(r.id), ...(conditions ? { conditions } : {}),
      ...Object.fromEntries((["min", "typ", "max", "value"] as const).flatMap((k) => (str(r[k]) ? [[k, notStated(r) ? "not given" : String(r[k])]] : []))),
      ...(unit ? { unit } : {}), ...(p ? { page: p } : {}), ...(note ? { note } : {}), ...(of.length ? { of } : {}),
    };
  };
  const valuesOf = (rs: DsRecord[]): WikiBlock[] => {
    if (!rs.length) return [];
    // Rows of one quantity together, where the first of them stood.
    const first = new Map<string, number>();
    const rows = rs.map(valueRow);
    rows.forEach((r, i) => first.has(r.name) || first.set(r.name, i));
    rows.sort((a, b) => first.get(a.name)! - first.get(b.name)!);
    rows.forEach((r, i) => i && r.name && rows[i - 1]!.name === r.name && rows[i - 1]!.symbol === r.symbol && (r.same = true));
    const used = (["min", "typ", "max"] as const).some((k) => rows.some((r) => r[k] !== undefined));
    return [{ values: { cols: used ? ["min", "typ", "max"] : ["value"], rows } }];
  };
  const said = (rs: DsRecord[]): WikiBlock[] => rs.length ? [{ table: { head: ["What", "The datasheet says", "Page"], rows: rs.map((r) => {
    const cond = conditionWords(r), u = unitOf(r);
    return [[nameOf(r), ...(marks.get(r.id) ?? []).flatMap((m) => [" ", m])], [[notStated(r) ? "Not given." : withUnit(String(r.value), u), cond ? ` (${cond})` : "", str(r.note) ? `. ${String(r.note)}` : ""].join("")], [pageOf(r) ?? ""]];
  }) } }] : [];

  // Everything by its chapter; a table that doesn't say what it is stands by itself.
  const body = new Map<ChapterId | "tables", { blocks: WikiBlock[]; count: number }>();
  const put = (k: ChapterId | "tables", blocks: WikiBlock[], n = 0) => { if (!blocks.length) return; const b = body.get(k) ?? { blocks: [], count: 0 }; b.blocks.push(...blocks); b.count += n; body.set(k, b); };
  const inChapter = (rs: DsRecord[]) => { const m = new Map<ChapterId, DsRecord[]>(); for (const r of rs) { const k = chapterHere(r, tableOf(r)) ?? "electrical"; m.set(k, [...(m.get(k) ?? []), r]); } return m; };
  const quantity = (r: DsRecord) => String(r.quantity ?? "");
  const words = claims.filter((r) => !isPin(r) && r.column === undefined && r.value !== undefined && (SAID.has(quantity(r)) ? !looksNumericRow(r) : !looksNumeric(r)));
  const prose = words.filter((r) => PROSE.has(quantity(r)));
  put("features", prose.flatMap((r, i): WikiBlock[] => [...(i && nameOf(prose[i - 1]!) === nameOf(r) && !marks.get(r.id)?.length ? [] : [{ sub: [nameOf(r), ...(marks.get(r.id) ?? []).flatMap((m) => [" ", m])] }]), { p: [notStated(r) ? "Not given." : String(r.value), ...(pageOf(r) ? [" ", pageOf(r)!] : [])] }, ...(str(r.note) ? [{ p: [String(r.note)], muted: true as const }] : [])]));
  // The circuits drawn from it, each a cell of its own (Q0596): a block diagram is what the part is, an example how it is used.
  for (const [k, drawing] of [["features", "block-diagram"], ["application", "application"]] as const) {
    const mine = (c.circuits ?? []).filter((x) => x.drawing === drawing);
    put(k, mine.length ? [{ circuits: mine.map(({ from, dir: _, ...x }): WikiCircuit => { const p = from && pageOf({ from }); return { ...x, ...(p ? { from: [...(str(from?.figure) ? [`${String(from!.figure)}, `] : []), p] } : {}) }; }) }] : []);
  }
  // What one reads and writes to make it work.
  for (const s of regs?.sections ?? []) put(s.id as ChapterId, s.blocks, s.count);

  // Pins, a column for each package they are numbered in.
  const pins = claims.filter(isPin);
  const packages = [...new Set(pins.flatMap((r) => Object.keys((isObj((r.pin as Obj).numbers) ? (r.pin as Obj).numbers : {}) as Obj)))];
  if (pins.length) {
    const named = pins.some((r) => str((r.pin as Obj).name));
    const num = (r: DsRecord, k: string) => String((((r.pin as Obj).numbers as Obj | undefined) ?? {})[k] ?? "");
    const sorted = packages.length === 1 ? [...pins].sort((a, b) => Number(num(a, packages[0]!)) - Number(num(b, packages[0]!)) || 0) : pins;
    put("pins", [{ table: {
      head: [...(packages.length === 1 ? ["Pin"] : packages.map((x) => `Pin, ${x}`)), ...(named ? ["Name"] : []), "What it does", "Page"],
      rows: sorted.map((r) => [...packages.map((k) => [num(r, k)]), ...(named ? [[String((r.pin as Obj).name ?? "").replace(/~\{([^}]*)\}/g, (_, over: string) => [...over].map((ch) => `${ch}\u0305`).join(""))]] : []), [sentence(str((r.pin as Obj).description) ?? String((r.pin as Obj).type ?? "").replace(/_/g, " ")), ...(marks.get(r.id) ?? []).flatMap((m) => [" ", m])], [pageOf(r) ?? ""]]),
    } }], pins.length);
  }

  // The numbers, in each chapter by the datasheet's own tables; then a family's own table, one row a type; then what is said in words.
  for (const [k, mine] of inChapter(claims.filter((r) => !isPin(r) && r.column === undefined && isRow(r) && !words.includes(r)))) {
    const by = new Map<string, DsRecord[]>();
    for (const r of mine) { const t = tableOf(r) ?? ""; by.set(t, [...(by.get(t) ?? []), r]); }
    for (const [t, rs] of [...by].sort((a, b) => Number(!!a[0]) - Number(!!b[0]) || Number(otherType(a[1])) - Number(otherType(b[1])))) put(k, [...(t && (by.size > 1 || body.has(k)) && t.replace(/^[\d.]+\s+/, "").toLowerCase() !== TITLE[k].toLowerCase() ? [{ sub: [t] }] : []), ...valuesOf(rs)], rs.length);
  }
  for (const [k, t] of typesBy(c, ds, claims, (r) => chapterHere(r, tableOf(r)) ?? "electrical", marks, pageOf)) put(k, [...(body.has(k) ? [{ sub: ["Each type"] }] : []), ...t.blocks], t.count);
  for (const [k, mine] of inChapter(words.filter((r) => !PROSE.has(quantity(r))))) put(k, said(mine));

  const curves = curvesOf(c, figures, marks, link);
  put("typical", curves.length ? [{ curves }] : [], curves.length);

  // Tables that aren't rows of one quantity; sizes and packing apart.
  const isSize = (t: DsRecord) => /outline|dimension|tape|reel|\bpads?\b|package|packing/i.test(String(t.title ?? ""));
  const shownTable = (t: DsRecord): WikiBlock[] => {
    const csv = c.data[String(t.data)];
    if (!csv?.rows.length) return [];
    const keep = csv.columns.map((_, i) => i).filter((i) => csv.rows.some((r) => r[i]?.trim()));
    return [{ sub: [String(t.title), ...(pageOf(t) ? [" ", pageOf(t)!] : []), ...(marks.get(t.id) ?? []).flatMap((m) => [" ", m])] },
      { table: { head: keep.map((i) => head(csv.columns[i]!.header)), rows: csv.rows.slice(0, MOST_ROWS).map((r) => keep.map((i) => [r[i] ?? ""])) } }, ...more(csv, String(t.data)),
      ...(str(t.note) ? [{ p: [String(t.note)], muted: true as const }] : [])];
  };
  for (const t of tables) put(chapterOf(t) ?? (isSize(t) ? "package" : "tables"), shownTable(t));
  put("package", of("drawing").flatMap((d): WikiBlock[] => {
    const dims = objs(d.dims);
    if (!dims.length) return [];
    return [{ sub: [[str(d.title) ?? "Outline", str(d.unit)].filter(Boolean).join(", in "), ...(pageOf(d) ? [" ", pageOf(d)!] : [])] }, { table: { head: ["Letter", "Min", "Nominal", "Max"], rows: dims.map((x) => [[String(x.symbol ?? x.id ?? "")], [String(x.min ?? "")], [String(x.nom ?? "")], [String(x.max ?? "")]]) } }];
  }));
  const code = of("ordering").map((o) => (isObj(o.code) ? str(o.code.template) : undefined)).find((t) => t && /\{.*[^}]|[^{].*\}/.test(t) && !/^\{\w+\}$/.test(t));
  if (code) put("ordering", [{ p: [`A part number is put together as ${code}.`] }]);
  // A figure or an outline that has no numbers here is still named, with its page.
  const undrawn = [...figures.filter((f) => !c.data[String(f.data)]?.rows.length), ...of("drawing").filter((d) => !objs(d.dims).length)];
  for (const [k, xs] of [["typical", undrawn.filter((r) => r.kind === "figure")], ["package", undrawn.filter((r) => r.kind === "drawing")]] as const) if (xs.length) put(k, [{ p: ["Only in the maker's PDF: ", ...xs.flatMap((r, n): WikiInline[] => [n ? "; " : "", str(r.title) ?? "an outline", ...(pageOf(r) ? [" ", pageOf(r)!] : [])]), "."], muted: true }]);

  if (issues.length) put("disagreements", [{ p: ["Found while reading it. The same numbers stand beside the values above."], muted: true }, ...issues.map((i, n): WikiBlock => ({ fault: {
    id: `issue-${n + 1}`, kind: "issue", title: `⚠${n + 1} ${ISSUE[String(i.type)] ?? human(String(i.type))}. ${String(i.text)}`, from: [], lines: [...(str(i.by_how_much) ? [{ label: "By how much", text: String(i.by_how_much) }] : [])],
    about: [...new Set(Array.isArray(i.about) ? i.about.map(String) : [])].flatMap((a) => { const r = claims.find((x) => x.id === a); return r && !isPin(r) && nameOf(r) ? [{ to: `#c-${a}`, text: nameOf(r) }] : []; }),
  } }))], issues.length);

  // About this reading: who, from what, and what was left out (Q0583).
  const left = inventory.filter((i) => i.taken !== "yes" && i.what !== "page");
  const prov = isObj(header?.provenance) ? header.provenance : {};
  const readers = [...new Set(ds.records.map((r) => str(isObj(r.by) ? (r.by.model ?? r.by.id) : undefined)).filter((x): x is string => !!x))];
  const said1 = checked([], header);
  const misfits = of("misfit"), seconds = header?.secondReadings ?? [];
  if (c.datasheet && (sources.length || ds.problems.length)) put("reading", [
    { p: [`Read by ${readers.slice(0, 4).join(", ") || str(prov.by) || "somebody who isn't named"}${sources.length ? " from:" : "."}${said1 === "by no person yet" ? "" : ""}`] },
    ...(sources.length ? [{ list: sources.map((s): WikiInline[] => { const to = sourceLink(s), t = [s.name, s.rev, s.date, s.pages ? `${s.pages} pages` : undefined].filter(Boolean).join(", "); return [to ? { to, text: t } : t, ...(str((s as unknown as Obj).note) ? [`. ${String((s as unknown as Obj).note)}`] : [])]; }) }] : []),
    { p: [said1 === "by no person yet" ? "No person has checked it." : said1 ? `Checked ${said1}.` : "A person wrote some of it."] },
    ...seconds.map((r): WikiBlock => ({ p: [`Read a second time by ${str(r.by.model) ?? r.by.id}, without seeing the first reading, ${r.at.slice(0, 10)}${r.notRead ? `; not read then: ${r.notRead.replace(/\.$/, "")}` : ""}.`] })),
    ...(misfits.length ? [{ sub: ["Doesn't fit Qixi's format yet"] }, { table: { head: ["What", "The datasheet says", "Page"], rows: misfits.map((x) => [[String(x.title)], [String(x.text)], [pageOf(x) ?? ""]]) } }] : []),
    ...(ds.problems.length ? [{ p: [`${ds.problems.length} line${ds.problems.length === 1 ? "" : "s"} of the file ${ds.problems.length === 1 ? "isn't" : "aren't"} shown: this Qixi doesn't know ${ds.problems.length === 1 ? "its" : "their"} kind.`], muted: true as const }] : []),
    ...(left.length ? [{ sub: ["In the datasheet, and not or only partly here"] }, { table: { head: ["What", "Taken", "Why", "Page"], rows: left.map((i) => [[String(i.name)], [String(i.taken)], [str(i.why) ?? ""], [pageOf(i) ?? ""]]) } }] : []),
  ]);

  // In the list's order: what is there, and what is usual for this kind of part and isn't.
  const states = new Map(chapterStates(header, ds.records, c.registers?.lines ?? []).map((x) => [x.chapter, x]));
  // With only its registers read one knows that it is a chip, which has these.
  if (!c.datasheet) for (const k of ["pins", "maximum", "electrical", "package"] as const) if (!states.has(k)) states.set(k, { chapter: k, title: TITLE[k], state: "not read", skipped: [] });
  const sections: Section[] = [];
  let group = "";
  for (const k of [...CHAPTERS.map(([id]) => id).slice(0, -2), "tables", "disagreements", "reading"] as const) {
    const b = body.get(k), st = k === "tables" ? undefined : states.get(k);
    if (!b && (!st || k === "disagreements" || k === "reading")) continue;
    const g = GROUP[k] ?? "values", sep = sections.length && g !== group ? { sep: true as const } : {};
    group = g;
    const title = k === "tables" ? "Other tables" : TITLE[k];
    if (b) sections.push({ id: k, title, blocks: [...b.blocks, ...leftOut(st?.skipped ?? [])], ...(b.count ? { count: b.count } : {}), ...sep, ...(g === "reading" ? { inside: true as const } : {}) });
    else sections.push({ id: k, title, blocks: [], absent: HOW[st!.state], skipped: st!.skipped, ...sep });
  }

  const part = header?.part ?? c.registers?.header.part;
  const packs = Array.isArray(header?.packages) ? (header.packages as unknown[]).map(String) : packages;
  const word = (q: string) => { const r = claims.find((x) => x.quantity === q && str(x.value)); return r ? sentence(String(r.value)) : undefined; };
  const title = name;
  return {
    sections,
    page: page("datasheet", `${name} datasheet`, sections, {
      lede: [...(str((part as Obj | undefined)?.description) ? [`${String((part as Obj).description).replace(/\.$/, "")}. `] : []), ...(sources.length ? ["Qixi's reading of the maker's datasheet."] : [])],
      infobox: { title, pills: makersPdf(sources), rows: [
        { section: "Part" }, ...info("Maker", part?.manufacturer), ...info("Package", packs.join(", ")), ...info("RoHS", word("rohs")), ...info("Status", word("product_status")),
        ...keyRows(c), ...(regs?.page.infobox?.rows.filter((r) => !("section" in r) && /^(Buses|Address|Registers|Commands)$/.test(r.label)) ?? []),
        ...(sources.length ? [{ section: "Reading", inside: true as const }, ...checkedRow(c.datasheet ? said1 : "by no person yet"), ...info("Datasheet", [sources[0]?.rev ?? sources[0]?.literature, sources[0]?.date].filter(Boolean).join(", "))] : []),
      ] },
    }),
  };
}
const ISSUE: Readonly<Record<string, string>> = { contradicts: "Contradicts itself", missing: "Missing", unreadable: "Can't be read", "conflicting-sources": "Two sources disagree", disputes: "In doubt" };
/** How a chapter without anything is called. "Given" with nothing to show: what is there couldn't be drawn, so it wasn't read. */
const HOW: Readonly<Record<ChapterState, WikiAbsent>> = { given: "not read", "not read": "not read", "not given": "not given", skipped: "left out" };
/** A line in the list at the left between these. */
const GROUP: Readonly<Partial<Record<ChapterId | "tables", string>>> = { typical: "use", interface: "registers", "register-map": "registers", registers: "registers", sequences: "registers", application: "use", package: "use", ordering: "use", tables: "use", disagreements: "reading", reading: "reading" };
const MOST_ROWS = 200;
const more = (t: CsvTable, file: string): WikiBlock[] => (t.rows.length > MOST_ROWS ? [{ p: [`${t.rows.length - MOST_ROWS} more rows are in ${file}.`], muted: true }] : []);
/** A CSV column's heading: "supply_voltage [V]" → "Supply voltage (V)". */
function head(h: string): string {
  const c = csvColumn(h);
  const u = shownUnit(c.unit);
  return `${/^[a-z]/.test(c.name) ? human(c.name) : c.name}${u ? ` (${u})` : ""}`;
}
/** A word like `packing_quantity` that came with limits is a row of numbers. */
const looksNumericRow = (c: DsRecord) => ["min", "typ", "max"].some((k) => c[k] !== undefined);

/** A family's own table, one row a type: in each chapter the columns that belong there. */
function typesBy(c: WikiChapters, ds: DsParsed, claims: DsRecord[], chapter: (r: DsRecord) => ChapterId, marks: ReadonlyMap<string, WikiInline[]>, pageOf: (r: Obj) => WikiInline | undefined): Map<ChapterId, { blocks: WikiBlock[]; count: number }> {
  const out = new Map<ChapterId, { blocks: WikiBlock[]; count: number }>();
  for (const v of ds.records.filter((r) => r.kind === "variants" && str(r.table) && r.role !== "ordering")) {
    const t = c.data[String(v.table)];
    if (!t?.rows.length) continue;
    const cols = claims.filter((r) => String(r.column ?? "").startsWith(`${String(v.table)}#`));
    const claimOf = (name: string) => cols.find((r) => String(r.column).slice(String(v.table).length + 1) === name);
    const keys = new Set(Array.isArray(v.keys) ? v.keys.map(String) : []);
    for (const k of cols.length ? new Set(cols.map(chapter)) : ["electrical" as const]) {
    const keep = t.columns.map((x, i) => ({ x, i, r: claimOf(x.name) })).filter(({ x, i, r }) => (r ? chapter(r) === k : keys.has(x.name) || !cols.length) && t.rows.some((row) => row[i]?.trim()));
    if (!keep.some(({ r }) => r) && cols.length) continue;
    const { blocks } = out.get(k) ?? out.set(k, { blocks: [], count: 0 }).get(k)!;
    out.get(k)!.count += t.rows.length;
    if (blocks.length) blocks.push({ sub: [str(v.title) ?? String(v.id)] });
    blocks.push({ table: { head: keep.map(({ x, r }) => { const u = r ? unitOf(r) : shownUnit(x.unit); return `${r ? (str(r.label) ?? nameOf(r)) : human(x.name)}${u ? ` (${u})` : ""}`; }), rows: t.rows.slice(0, MOST_ROWS).map((row) => keep.map(({ i }) => [row[i] ?? ""])) } }, ...more(t, String(v.table)));
    const notes = keep.flatMap(({ r }) => { if (!r) return []; const cond = [conditionWords(r), str(r.note)].filter(Boolean).join(". "), m = marks.get(r.id) ?? [], p = pageOf(r); return cond || m.length ? [[`${str(r.label) ?? nameOf(r)}: ${cond}`, ...m.flatMap((x) => [" ", x]), ...(p ? [" ", p] : [])] as WikiInline[]] : []; });
    if (notes.length) blocks.push({ list: notes });
    }
  }
  return out;
}

function curvesOf(c: WikiChapters, figures: DsRecord[], marks: ReadonlyMap<string, WikiInline[]>, link: (from: unknown) => WikiInline | undefined): WikiCurve[] {
  const groups = new Map<string, DsRecord[]>();
  for (const f of figures) {
    const from = isObj(f.from) ? f.from : {}, x = f.x as Obj, y = f.y as Obj;
    const drawn = (o: Obj) => [str((o.printed as Obj | undefined)?.name) ?? o.quantity, o.unit];
    const k = JSON.stringify([from.source, from.figure ?? f.id, ...drawn(x), ...drawn(y)]);
    groups.set(k, [...(groups.get(k) ?? []), f]);
  }
  const number = (fs: DsRecord[]) => (/\d+(?:[-.]\d+)*/.exec(String((fs[0]!.from as Obj | undefined)?.figure ?? ""))?.[0] ?? "").split(/[-.]/).map(Number);
  const out: WikiCurve[] = [];
  for (const fs of [...groups.values()].sort((a, b) => { const x = number(a), y = number(b); return (x[0] ?? 0) - (y[0] ?? 0) || (x[1] ?? 0) - (y[1] ?? 0); })) {
    const f0 = fs[0]!, xl = (f0.x as Obj).log === true, yl = (f0.y as Obj).log === true;
    const lines = fs.map((f) => ({ f, points: (c.data[String(f.data)]?.rows ?? []).flatMap((r): [number, number][] => { const a = Number(r[0]), b = Number(r[1]); return r[0]?.trim() && r[1]?.trim() && Number.isFinite(a) && Number.isFinite(b) && (!xl || a > 0) && (!yl || b > 0) ? [[a, b]] : []; }) })).filter((l) => l.points.length > 1);
    if (!lines.length) continue;
    const ats = lines.map(({ f }) => (isObj(f.at) ? f.at : {}) as Obj);
    const keys = [...new Set(ats.flatMap((a) => Object.keys(a)))];
    const same = keys.filter((k) => ats.every((a) => a[k] === ats[0]![k])), differ = keys.filter((k) => !same.includes(k));
    const say = (a: Obj, ks: string[], full: boolean) => ks.filter((k) => a[k] !== undefined).map((k) => (full && k !== "which" ? `${k.replace(/_/g, " ")} ` : "") + shownValue(String(a[k]))).join(", ");
    const axis = (o: Obj): WikiAxis => { const p = isObj(o.printed) ? o.printed : {}; return { label: str(p.name) && !/^[^a-z]*$/.test(String(p.name)) ? String(p.name) : human(String(o.quantity ?? o.name ?? p.name ?? "")), unit: str(p.unit) ?? shownUnit(str(o.unit)), log: o.log === true }; };
    // Several lines share what their titles have in common.
    const titles = lines.map(({ f }) => shownValue(str(f.title) ?? "")), rest = (t: string) => t.replace(/^(?:fig(?:ure)?\.?\s*[\d.-]+[a-z]?[:.,]?\s*)/i, "");
    let common = rest(titles[0]!);
    for (const t of titles.slice(1)) { const r = rest(t); let n = 0; while (n < common.length && common[n] === r[n]) n++; common = common.slice(0, n); }
    // Never half a word, a number or a loose "at" at its end.
    if (titles.some((t) => /^\w/.test(rest(t).slice(common.length)))) common = common.replace(/\w+$/, "");
    const title = lines.length === 1 ? rest(titles[0]!) : common.replace(/[\s,:;(±+\-\d.]+$/, "").replace(/\s+(?:at|for|with|of)$/, "");
    const read = new Set(lines.map(({ f }) => READ[String(f.read)]).filter(Boolean)), from = (f0.from ?? {}) as Obj, p = link(f0.from), at = say(ats[0]!, same, true);
    const m = new Map(lines.flatMap(({ f }) => marks.get(f.id) ?? []).map((x) => [typeof x === "string" ? x : x.text, x]));
    out.push({
      title: sentence(title) || `${axis(f0.y as Obj).label} against ${axis(f0.x as Obj).label.toLowerCase()}`, ...(m.size ? { marks: [...m.values()] } : {}), ...(at ? { at } : {}), x: axis(f0.x as Obj), y: axis(f0.y as Obj),
      lines: lines.map(({ f, points }, i) => ({ name: lines.length === 1 ? "" : say(ats[i]!, differ, differ.length > 1) || rest(titles[i]!).slice(common.length).replace(/^[\s,:;]+/, "") || f.id, points })),
      from: [str(from.figure) ?? "", ...(p ? [str(from.figure) ? ", " : "", p] : []), ...(read.size ? [` · ${[...read].join(", ")}`] : []), ...(f0.bound === "max" ? [" · a limit: stay below it"] : f0.bound === "min" ? [" · a limit: stay above it"] : [])].filter((x) => x !== ""),
    });
  }
  return out;
}
const READ: Readonly<Record<string, string>> = { vectors: "read from the PDF's own lines", pixels: "read from the picture", eye: "read by eye" };

/** The rows of key values, from the datasheet view's own claims; [] when the kind of part has no list or nothing was found. */
export function keyRows(c: WikiChapters | undefined): WikiInfoRow[] {
  const ds = c?.datasheet;
  if (!ds) return [];
  const claims = ds.records.filter((r) => r.kind === "claim" && !isPin(r) && !notStated(r) && (looksNumeric(r) || (str(r.value) && String(r.value).length <= 40)));
  const listed = new Map<string, string>();
  for (const i of ds.records) if (i.kind === "inventory" && i.what === "table") for (const id of Array.isArray(i.records) ? i.records.map(String) : []) listed.set(id, String(i.name));
  const link = pageLinker(ds.header?.sources ?? []);
  const rank = (r: DsRecord, limit: boolean | undefined) => {
    const s = chapterHere(r, str(isObj(r.from) ? r.from.table : undefined) ?? listed.get(r.id));
    // A value of another chip, grade or type than the usual one comes last.
    return (limit ? (s === "maximum" ? 0 : 1) : s === "recommended" ? 0 : s === "maximum" ? 2 : 1) + (isObj(r.at) && str(r.at.which) ? 10 : 0);
  };
  const out: WikiInfoRow[] = [];
  for (const key of partClassOf(ds.header?.partClass)?.main ?? []) {
    for (const q of key.quantities) {
      const all = claims.filter((r) => r.quantity === q && r.column === undefined).map((r) => ({ r, n: rank(r, key.limit) })).sort((a, b) => a.n - b.n);
      // A working value is never an absolute maximum: then the label says so.
      const best = all[0];
      if (!best) continue;
      const u = unitOf(best.r), cond = all.filter((x) => x.n === best.n).length > 1 ? conditionWords(best.r) : "", p = link(best.r.from), only = !key.limit && best.n === 2;
      out.push({ label: key.label, value: [figure(best.r, u), ...(only ? [" (absolute maximum)"] : []), ...(cond && cond.length <= 60 ? [` at ${cond}`] : []), ...(p ? [" ", p] : [])] });
      break;
    }
  }
  return out.length ? [{ section: "Key values" }, ...out] : [];
}
/** "4.5 to 40 V", "3 mV typ., 10 max.", "42 V max." */
function figure(r: Obj, u: string): string {
  const [min, typ, max, value] = [str(r.min), str(r.typ), str(r.max), str(r.value)];
  if (typ) return `${withUnit(typ, u)} typ.${min ? `, ${min} min.` : ""}${max ? `, ${max} max.` : ""}`;
  if (min && max) return withUnit(`${min} to ${max}`, u);
  return max ? `${withUnit(max, u)} max.` : min ? `${withUnit(min, u)} min.` : withUnit(value ?? "", u);
}

// ---------------------------------------------------------------------------------------------------------------------
// Registers
// ---------------------------------------------------------------------------------------------------------------------

const PLAIN_ID = /^(?:cmd|value|seq|bus):/;
/** A command's id in words: "read-jedec-id" → "Read JEDEC ID", "fast-read-dual-i-o" → "Fast read dual I/O". */
const LETTERS = /\b(?:sr\d?|id|jedec|sfdp|spi|qspi|qpi|otp|ddr|dtr|crc|ecc|wel)\b/g;
const commandName = (id: string) => sentence(id.replace(PLAIN_ID, "").replace(/[-_]/g, " ").replace(/\bi o\b/g, "I/O").replace(LETTERS, (w) => w.toUpperCase()));
/** A register's own name, of a repeated one the first and the last: "calib26 to 29". The "~2" that keeps ids apart isn't part of it. */
function ownName(l: RegLine, block: string): string {
  const own = (str(l.name) ?? l.id.slice(block ? block.length + 1 : 0)).replace(/~\d+$/, "");
  return spanName(l, own);
}
function spanName(o: Obj, name: string): string {
  const n = name.includes("%s") ? dimNames(o, name) : [];
  if (n.length < 2) return n[0] ?? name.replace(/%s/g, "");
  const tail = name.endsWith("%s") ? n.at(-1)!.slice(name.length - 2) : n.at(-1)!;
  return `${n[0]} to ${tail}`;
}
const ACCESS: Readonly<Record<string, string>> = { "read-only": "read", "write-only": "write", "read-write": "read, write", writeOnce: "written once", "read-writeOnce": "read, written once" };
const access = (v: unknown) => (str(v) ? (ACCESS[String(v)] ?? String(v)) : "");

function registersPage(c: WikiChapters, name: string): Built {
  const doc = c.registers!, link = pageLinker(doc.header.sources), errata = c.errata ?? [];
  const of = (k: string) => doc.lines.filter((l) => l.kind === k);
  const pageOf = (l: Obj): WikiInline[] => { const p = link(l.from); return p ? [p] : [""]; };
  const faults = (subject: string): WikiInline[] => errataFor(errata, subject).here.slice(0, 4).map((e) => ({ to: `errata#${e.id}`, text: "⚠ erratum", title: e.text, inside: true }));
  const spaced = (xs: WikiInline[]) => xs.flatMap((x) => [" ", x]);
  const note = (l: Obj) => (str(l.note) ? [{ p: [String(l.note)], muted: true as const }] : []);
  const sections: Section[] = [], buses = of("bus"), commands = of("command"), regs = of("register"), peripherals = of("peripheral");
  const block = (l: RegLine) => peripherals.find((p) => l.id.startsWith(`${p.id}.`))?.id ?? "";
  const talk: WikiBlock[] = buses.length ? [{ table: { head: ["Bus", "What holds", "Page"], rows: buses.map((b) => [[String(b.bus).toUpperCase()], [[
    b.address ? `address ${[b.address].flat().join(" or ")}` : "", Array.isArray(b.modes) ? `modes ${b.modes.join(" and ")}` : "", str(b.registerNumber) ? `register number: ${String(b.registerNumber)}` : "", str(b.order), str(b.note)].filter(Boolean).map((x) => String(x).replace(/\.$/, "").replace(/^[a-z]/, (ch) => ch.toUpperCase())).join(". ")], pageOf(b)]) } }] : [];
  if (commands.length) talk.push({ sub: ["Commands"], id: "commands" }, { table: { head: ["Code", "What it does", "Lines", "Address bytes", "Waiting clocks", "Needs first", "Page"], rows: commands.map((l) => [[String(l.code)], [`${commandName(l.id)}${str(l.does) ? `: ${String(l.does)}` : ""}${str(l.note) ? `. ${String(l.note)}` : ""}`, ...spaced(faults(`reg:${l.id}`))], [String(l.lines ?? "")], [String(l.address ?? "")], [String(l.dummyClocks ?? "")], [[l.needs].flat().filter(Boolean).map((x) => commandName(String(x))).join(", ")], pageOf(l)]) } });
  sections.push(...section("interface", TITLE.interface, talk, commands.length || buses.length));
  // The map: every register with its address; a click goes to its bits.
  const blocks = peripherals.length ? peripherals.map((p) => ({ p, mine: regs.filter((l) => block(l) === p.id) })) : [{ p: undefined, mine: regs }], several = blocks.length > 1;
  const at = (l: RegLine) => svdInt(l.addressOffset) ?? 0;
  const count = regs.reduce((n, l) => n + dimNames(l, l.id).length, 0);
  const addressed = regs.some((l) => l.addressOffset !== undefined);
  sections.push(...section("register-map", TITLE["register-map"], blocks.flatMap(({ p, mine }): WikiBlock[] => {
    const about = p ? errataFor(errata, `reg:${p.id}`).here.length : 0;
    return [...(p && several ? [{ sub: [p.id], id: `p-${p.id}` }] : []),
      ...(p && (several || str(p.note)) ? [{ p: [`${p.derivedFrom ? `The same as ${String(p.derivedFrom)}` : String(p.description ?? p.id)}${p.baseAddress ? `, at ${String(p.baseAddress)}` : ""}. `, ...pageOf(p), ...(about ? [" ", { to: "errata", text: `⚠ ${about} in the errata`, inside: true as const }] : [])] }, ...note(p)] : []),
      ...(mine.length ? [{ table: { head: [...(addressed ? ["Address"] : []), "Register", "What it does", "Use", "Page"], rows: [...mine].sort((a, b) => at(a) - at(b)).map((l) => [...(addressed ? [[addresses(l)]] : []), [l.fields?.length ? { to: `#${l.id}`, text: ownName(l, block(l)) } : ownName(l, block(l))], [[str(l.description), l.fields?.length ? undefined : str(l.note)].filter(Boolean).join(". "), ...(l.fields?.length ? [] : spaced(faults(`reg:${l.id}`)))], [access(l.access)], pageOf(l)]) } }] : [])];
  }), count));
  const detailed = blocks.flatMap(({ p, mine }) => { const d = mine.filter((l) => l.fields?.length).sort((a, b) => at(a) - at(b)); return d.length ? [...(p && several ? [{ sub: [p.id] }] : []), ...d.map((l) => ({ register: registerCard(doc, l, block(l), link, faults) }))] : []; });
  const values = of("value");
  const made = (p: string) => p.split(".").slice(several ? 0 : 1).join(".") || p;
  sections.push(...section("registers", TITLE.registers, [...detailed, ...(values.length ? [{ sub: ["Values over several registers"], id: "numbers" }, { table: { head: ["Value", "Made of, high part first", "What it is", "Page"], rows: values.map((v) => [[v.id.replace(PLAIN_ID, "")], [(v.parts as string[]).map(made).join(", ")], [[str(v.meaning), ...registerSets(doc, v), str(v.note)].filter(Boolean).map((x) => String(x).replace(/\.$/, "")).join(". ")], pageOf(v)]) } }] : [])]));
  const sequences = of("sequence");
  sections.push(...section("sequences", TITLE.sequences, sequences.flatMap((s): WikiBlock[] => [{ sub: [String(s.does ?? human(s.id.replace(PLAIN_ID, ""))), " ", ...pageOf(s)] }, { ordered: true, list: objs(s.steps).map((x) => {
    const k = ["write", "read", "until", "wait", "run"].find((q) => x[q] !== undefined) ?? "", what = k === "run" ? commandName(String(x[k])) : String(x[k] ?? "");
    return [`${{ write: "Write", read: "Read", until: "Wait until", wait: "Wait", run: "Send" }[k] ?? ""} ${k === "wait" || k === "run" ? what : made(what)}${x.value !== undefined ? (k === "until" ? ` is ${String(x.value)}` : k === "read" ? `: it is ${String(x.value)}` : ` = ${String(x.value)}`) : ""}${str(x.note) ? ` (${String(x.note)})` : ""} `.trimStart(), ...pageOf(x)];
  }) }, ...note(s)]), sequences.length));
  const readers = Object.values((isObj(doc.header.readers) ? doc.header.readers : {}) as Obj) as Obj[];
  return { sections, page: page("registers", `${name} registers`, sections, {
    lede: ["What one reads and writes to make it work: registers, commands, and the order of steps."],
    infobox: { title: name, pills: makersPdf(doc.header.sources), rows: [{ section: "Registers" }, ...info("Maker", doc.header.part.manufacturer), ...info("Buses", [...new Set(buses.map((b) => String(b.bus).toUpperCase()))].join(", ")), ...info("Address", [...new Set(buses.flatMap((b) => [b.address ?? []].flat().map(String)))].join(" or ")),
      ...(count ? info("Registers", String(count)) : []), ...(commands.length ? info("Commands", String(commands.length)) : []), { section: "Reading", inside: true }, ...checkedRow(checked(readers.map((by) => ({ by })))), ...info("From", doc.header.sources.map((s) => [s.name.split(",")[0], s.rev ? `Rev ${s.rev.replace(/^rev(ision)? /i, "")}` : ""].filter(Boolean).join(" ")).join("; "))] },
  }) };
}
function addresses(l: RegLine): string {
  const a = str(l.addressOffset);
  if (!a) return "";
  const n = svdInt(l.dim), step = svdInt(l.dimIncrement), at = svdInt(a);
  return n && n > 1 && step !== undefined && at !== undefined ? `${a} to 0x${(at + (n - 1) * step).toString(16).toUpperCase().padStart(a.length - 2, "0")}` : a;
}
/** A rule in words: a command by its name, and of a repeated field "MODE of the same number". */
const saidRule = (t: string) => t.replace(/\bcmd:[\w-]+/g, (id) => commandName(id)).replace(/%s/g, " of the same number");
const registerSets = (doc: RegDoc, v: RegLine): string[] => registerFacts(doc, v.id)?.values ?? [];
const range = (hi: number, lo: number) => (hi === lo ? String(lo) : `${hi}:${lo}`);
function registerCard(doc: RegDoc, l: RegLine, block: string, link: (from: unknown) => WikiInline | undefined, faults: (s: string) => WikiInline[]): WikiRegister {
  const facts = registerFacts(doc, l.id), p = link(l.from), marks = faults(`reg:${l.id}`), a = addresses(l);
  const fields = (l.fields ?? []).flatMap((f) => { const b = fieldBits(f); return b ? [{ f, ...b, names: dimNames(f, f.name), step: svdInt(f.dimIncrement) ?? 0 }] : []; }).sort((x, y) => y.lsb - x.lsb);
  // Each bit's owner; a repeated field stands once for each of its numbers.
  const cells = fields.flatMap(({ lsb, width, names, step, f }) => names.map((name, i) => ({ name: f.absent ? undefined : name, lo: lsb + i * step, hi: lsb + i * step + width - 1 })));
  const top = Math.max(0, ...cells.map((x) => x.hi)) + 1, size = svdInt(l.size) ?? (top <= 8 ? 8 : top <= 16 ? 16 : 32), wide = Math.max(size, top), per = wide <= 8 ? 8 : 16;
  const strip: WikiRegister["strip"] = [];
  for (let hi = Math.ceil(wide / per) * per - 1; hi > 0; hi -= per) {
    const row: WikiRegister["strip"][number] = [], lo = hi - per + 1;
    for (let b = hi; b >= lo;) {
      const x = cells.find((q) => q.lo <= b && q.hi >= b), end = x ? Math.max(lo, x.lo) : Math.max(lo, ...cells.filter((q) => q.hi < b).map((q) => q.hi + 1));
      row.push({ bits: range(b, end), span: b - end + 1, ...(x?.name ? { name: x.name } : {}) });
      b = end - 1;
    }
    strip.push(row);
  }
  const rules = (facts?.rules ?? []).filter((t) => t !== l.access).map(saidRule);
  return {
    id: l.id, name: ownName(l, block), ...(a ? { address: a } : {}), ...(str(l.description) ? { what: String(l.description) } : {}),
    facts: [access(l.access), l.resetValue !== undefined ? `after a reset ${String(l.resetValue)}` : "", ...rules].filter(Boolean).join("; "), ...(p ? { page: p } : {}), ...(marks.length ? { marks } : {}), ...(str(l.note) ? { note: String(l.note) } : {}), strip,
    fields: fields.map(({ f, lsb, width, names, step }) => {
      const x = registerFacts(doc, `${l.id}.${f.name}`), q = f.from ? link({ ...(l.from ?? {}), ...(f.from as Obj) }) : undefined, m = faults(`reg:${l.id}.${f.name}`), many = names.length > 1;
      const own = [...(x?.rules ?? []).filter((t) => (t === f.access && f.access !== l.access ? true : t !== (f.access ?? l.access) && !rules.includes(saidRule(t)))).map((t) => ACCESS[t] ?? saidRule(t)), x?.note].filter(Boolean).map((t) => sentence(String(t).replace(/\.$/, ""))).join(". ");
      return { bits: many ? `${range(lsb + (names.length - 1) * step + width - 1, lsb)}` : range(lsb + width - 1, lsb), name: spanName(f, f.name), ...(x?.what ? { what: x.what } : {}), sets: (x?.sets ?? []).map((s) => ({ ...s, ...(s.when ? { when: saidRule(s.when) } : {}) })), ...(own ? { rules: own } : {}), ...(q ? { page: q } : {}), ...(m.length ? { marks: m } : {}) };
    }),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Errata
// ---------------------------------------------------------------------------------------------------------------------

/** What a block of a microcontroller is called in plain words; any other goes by the maker's letters. */
const BLOCKS: Readonly<Record<string, string>> = { TIM: "Timers", USART: "Serial ports (USART)", UART: "Serial ports (UART)", I2C: "I2C", SPI: "SPI and I2S", I2S: "SPI and I2S", ADC: "Analog inputs (ADC)", DAC: "Analog outputs (DAC)", RCC: "Clocks", FLASH: "Flash", RTC: "Clock and calendar (RTC)", BXCAN: "CAN", DBGMCU: "Debugging", PWR: "Power", GPIO: "Pins", AFIO: "Pins", IWDG: "Watchdog (IWDG)", WWDG: "Watchdog (WWDG)" };
function blockOf(e: Erratum): string {
  const reg = e.about.find((a) => a.startsWith("reg:"));
  if (reg) { const own = reg.slice(4).split(".")[0]!, b = own.replace(/[\dx]+$/, ""); return BLOCKS[b.toUpperCase()] ?? BLOCKS[own.toUpperCase()] ?? (b || own); }
  return e.about.some((a) => a.startsWith("pin:")) ? "Pins" : e.about.some((a) => a.startsWith("claim:")) ? "Values" : "Whole chip";
}
const SURE: Readonly<Record<NonNullable<ErratumSource["sure"]>, string>> = { measured: "measured there", several: "several people say so", guess: "a guess, nothing measured", opinion: "one person's opinion" };
const sourceText = (e: Erratum, link: (s: Erratum["source"][number]) => WikiInline | undefined): WikiInline[] => e.source.flatMap((s, i): WikiInline[] => {
  const p = s.page ? link(s) : undefined;
  if (s.report) return [...(i ? ["; "] : []), { to: s.url!, text: s.report }, i === 0 && e.source.length > 1 ? "" : ` (${SURE[s.sure!]})`];
  return [...(i ? ["; "] : []), ...(s.document ? [`${s.document}${s.section ? ` ${s.section}` : ""}${p ? ", " : ""}`, ...(p ? [p] : [])] : [`measured: ${s.measured}${s.setup ? ` (${s.setup})` : ""}${s.unit ? ` on ${s.unit}` : ""}`])];
});
/** The address of the sheet an erratum names, when one of the part's sources is that document. */
function errataLinker(c: WikiChapters): (s: ErratumSource) => WikiInline | undefined {
  const sources = [...(c.datasheet?.header?.sources ?? []), ...(c.registers?.header.sources ?? [])];
  return (s) => {
    const url = str(s.url) ?? sources.find((x) => s.document && (x.literature === s.document || x.name.split(/[ ,]/)[0] === s.document))?.url;
    return url && /^https?:/i.test(url) ? { to: `${url.split("#")[0]}#page=${s.page}`, text: `p. ${s.page}` } : `p. ${s.page}`;
  };
}
/** Which chips have it, in words; undefined: all of them. */
const chips = (e: Erratum) => (e.holdsFor === "all" ? undefined : e.holdsFor === "unknown" ? "It isn't known which chips have it." : [e.holdsFor.revisions?.length ? `revision ${e.holdsFor.revisions.join(", ")}` : "", e.holdsFor.dateCodes?.length ? `date code ${e.holdsFor.dateCodes.join(", ")}` : ""].filter(Boolean).join("; "));
function erratumBlock(c: WikiChapters, e: Erratum, link: (s: ErratumSource) => WikiInline | undefined, o: { again?: boolean; common?: string | undefined } = {}): WikiBlock {
  return { fault: {
    id: o.again ? `own-${e.id}` : e.id, kind: "erratum", title: e.text, from: sourceText(e, link).filter((x) => x !== ""),
    lines: [...(e.when ? [{ label: "When", text: `${e.when.replace(/\.$/, "")}.` }] : []), { label: "What to do", text: e.workaround.helps === "none" ? "No way around it is given." : `${e.workaround.text}${e.workaround.helps === "in part" ? " (Helps in part.)" : ""}` }, ...(chips(e) === o.common || (e.holdsFor === "unknown" && !fromMaker(e)) ? [] : [{ label: "Which chips", text: sentence(chips(e) ?? "all") }])],
    about: e.about.filter((a) => a !== "part").map((a): WikiInline => {
      const t = a.slice(a.indexOf(":") + 1);
      if (a.startsWith("claim:")) return { to: `datasheet#c-${t}`, text: nameOf(c.datasheet?.records.find((r) => r.id === t) ?? {}) || t };
      const reg = a.startsWith("reg:") ? c.registers?.lines.find((l) => l.kind === "register" && l.fields?.length && (t === l.id || t.startsWith(`${l.id}.`))) : undefined;
      return reg ? { to: `datasheet#${reg.id}`, text: t } : t;
    }),
  } };
}
/** What people ran into, for the part's Knowledge home (the maker's own errata are a page). */
export function troubles(c: WikiChapters | undefined): WikiBlock[] {
  if (!c?.errata) return [];
  const link = errataLinker(c);
  return c.errata.filter((e) => !fromMaker(e)).map((e) => erratumBlock(c, e, link));
}
/** The maker's errata by the chip's blocks, each a link to its place: "Timers (7)". */
export function makersErrata(c: WikiChapters | undefined): { count: number; blocks: { to: string; text: string; count: number }[] } {
  const own = c?.errata?.filter(fromMaker) ?? [], by = new Map<string, number>();
  for (const e of own) by.set(blockOf(e), (by.get(blockOf(e)) ?? 0) + 1);
  return { count: own.length, blocks: [...by].map(([k, count]) => ({ to: `errata#${blockId(k)}`, text: k, count })) };
}
const blockId = (k: string) => `b-${k.replace(/\W+/g, "-").toLowerCase()}`;
function errataPage(c: WikiChapters, name: string, board: WikiOnBoard | undefined): Built {
  const errata = c.errata ?? [];
  const link = errataLinker(c);
  const docs = new Map(errata.flatMap((e) => e.source).filter((s) => s.document).map((s) => [[s.document, s.rev ? `Rev ${s.rev.replace(/^rev(ision)? /i, "")}` : ""].filter(Boolean).join(" "), s]));
  const people = errata.filter((e) => !fromMaker(e)).length;
  // What holds for every one is said once.
  const times = new Map<string, number>();
  for (const e of errata) { const t = chips(e); if (t) times.set(t, (times.get(t) ?? 0) + 1); }
  const most = [...times].sort((a, b) => b[1] - a[1])[0], common = most && errata.length > 2 && most[1] > errata.length / 2 ? most[0] : undefined;
  const fault = (e: Erratum, again = false): WikiBlock => erratumBlock(c, e, link, { ...(again ? { again } : {}), common });
  const mine = board ? errata.filter((e) => e.about.some((a) => a.startsWith("pin:") && board.pins.includes(a.slice(4)))) : [];
  const groups = new Map<string, Erratum[]>([["Whole chip", []]]);
  for (const e of errata) groups.set(blockOf(e), [...(groups.get(blockOf(e)) ?? []), e]);
  const sections = [
    ...section("board", "On your board", mine.length ? [{ p: [`${board!.cell} uses these pins.`], muted: true }, ...mine.map((e) => fault(e, true))] : [], mine.length),
    ...[...groups].filter(([, es]) => es.length).flatMap(([k, es], i) => section(blockId(k), k, es.map((e) => fault(e)), es.length, i === 0 && mine.length ? true : undefined)),
  ];
  return { sections, page: page("errata", `${name} errata`, sections, {
    lede: ["Known faults of the chip: when they happen and what to do. From the maker, and from people who measured them."],
    infobox: { title: name, pills: [...docs.values()].map((s) => link(s)).flatMap((l) => (l && typeof l !== "string" ? [{ label: "Maker's PDF", hint: "Opens the maker's sheet in a new browser tab", do: { act: "link" as const, url: l.to.split("#")[0]! } }] : [])).slice(0, 1), rows: [
      { section: "Errata" }, ...info("Maker's sheet", [...docs.keys()].join("; ")), ...info("Known faults", String(errata.length)), ...info("Found by people", String(people)), ...info("Which chips", common ? `${sentence(common)}${most![1] < errata.length ? ", where nothing else is said" : ""}` : undefined), ...checkedRow(checked(errata)),
    ] },
  }) };
}

const TEXT_POINTS = 12;
/** A block for who reads text (an agent, the Markdown export): the same words, in the kinds of block there were before. */
export function plainBlocks(b: WikiBlock): WikiBlock[] {
  if ("values" in b) {
    const { cols, rows } = b.values, conditions = rows.some((r) => r.conditions || r.note || r.of);
    const word = { min: "Min", typ: "Typ", max: "Max", value: "Value" } as const;
    // A value in words stands in the first column of numbers, as in the window.
    return [{ table: { head: ["Parameter", ...(conditions ? ["Conditions"] : []), ...cols.map((c) => word[c]), "Unit", "Page"], rows: rows.map((r) => [
      [`${r.name}${r.symbol ? ` (${r.symbol})` : ""}`, ...(r.marks ?? []).flatMap((m) => [" ", m])], ...(conditions ? [[[r.conditions, r.note].filter(Boolean).join(". "), ...(r.of ?? []).flatMap((o) => [" ", o])]] : []),
      ...cols.map((c, i) => [r[c] ?? (i === 0 && r.value ? r.value : "")]), [r.unit ?? ""], [r.page ?? ""]]) } }];
  }
  if ("curves" in b) return b.curves.flatMap((c): WikiBlock[] => [
    { sub: [c.title, ...(c.marks ?? []).flatMap((m) => [" ", m])] },
    { p: [`${c.y.label}${c.y.unit ? ` (${c.y.unit})` : ""} against ${c.x.label.toLowerCase()}${c.x.unit ? ` (${c.x.unit})` : ""}${c.at ? `, at ${c.at}` : ""}. `, ...c.from] },
    { list: c.lines.map((l): WikiInline[] => {
      const n = l.points.length, step = (n - 1) / (TEXT_POINTS - 1), some = n <= TEXT_POINTS ? l.points : Array.from({ length: TEXT_POINTS }, (_, i) => l.points[Math.round(i * step)]!);
      return [`${l.name ? `${l.name}: ` : ""}${some.map(([x, y]) => `${x}: ${y}`).join(", ")}${n > TEXT_POINTS ? ` (${TEXT_POINTS} of its ${n} points)` : ""}`];
    }) }]);
  if ("circuits" in b) return [{ list: b.circuits.map((x): WikiInline[] => [`${x.title} (cell ${x.cell})${x.about ? `: ${x.about.replace(/\.$/, "")}` : ""}. ${x.drawing === "application" ? `${x.simulated ? `Simulated: ${x.simulated.replace(/\.$/, "")}` : "Not simulated"}. ` : ""}`, ...(x.from ?? [])]) }];
  if ("register" in b) {
    const r = b.register;
    return [
      { sub: [`${r.name}${r.what ? `: ${r.what}` : ""} `, ...(r.page ? [r.page] : []), ...(r.marks ?? []).flatMap((m) => [" ", m])], id: r.id },
      ...(r.address || r.facts ? [{ p: [`${sentence([r.address ? `at ${r.address}` : "", r.facts].filter(Boolean).join("; "))}.`], muted: true as const }] : []), ...(r.note ? [{ p: [r.note], muted: true as const }] : []),
      { table: { head: ["Bits", "Name", "What it does"], rows: r.fields.map((f) => [[f.bits], [f.name], [[f.what, ...f.sets.map((s) => `${s.when ? `${s.when}: ` : ""}${s.values.map((v) => `${v.value} ${v.text}`).join("; ")}`), f.rules].filter(Boolean).map((t) => String(t).replace(/\.$/, "")).join(". "), ...(f.page ? [" ", f.page] : []), ...(f.marks ?? []).flatMap((m) => [" ", m])]]) } },
    ];
  }
  if ("fault" in b) {
    const f = b.fault;
    return [{ sub: [f.title, ...(f.from.length ? [" (", ...f.from, ")"] : [])], id: f.id }, ...f.lines.map((l): WikiBlock => ({ p: [`${l.label}: ${l.text}`] })), ...(f.about.length ? [{ p: ["About: ", ...f.about.flatMap((a, i) => (i ? [", ", a] : [a]))] }] : [])];
  }
  return [b];
}

/** What the chapters have that a search looks through: title, words, and where it stands. */
export function chapterHits(c: WikiChapters, consider: (key: string, title: string, text: string, line?: string) => void): void {
  for (const r of c.datasheet?.records ?? []) {
    if (r.kind === "claim" && !isPin(r)) {
      const row = r.column === undefined && isRow(r) && (!SAID.has(String(r.quantity ?? "")) || looksNumericRow(r)) && looksNumeric(r);
      consider(row ? `datasheet#c-${r.id}` : `datasheet#${chapterHere(r, str(isObj(r.from) ? r.from.table : undefined)) ?? "electrical"}`, nameOf(r), `${symbolOf(r) ?? ""} ${String(r.quantity ?? "")} ${conditionWords(r)} ${String(r.value ?? "")}`, row ? figure(r, unitOf(r)) : str(r.value)?.slice(0, 120));
    } else if (r.kind === "claim") consider("datasheet#pins", `Pin ${String((r.pin as Obj).name ?? "")}`, String((r.pin as Obj).description ?? ""), str((r.pin as Obj).description));
    else if (r.kind === "figure") consider("datasheet#typical", str(r.title) ?? r.id, "curve");
  }
  for (const l of c.registers?.lines ?? []) {
    consider(l.kind === "command" ? "datasheet#commands" : l.kind === "register" ? `datasheet#${l.fields?.length ? l.id : "register-map"}` : l.kind === "value" ? "datasheet#numbers" : l.kind === "sequence" ? "datasheet#sequences" : l.kind === "bus" ? "datasheet#interface" : "datasheet#register-map", l.id.replace(PLAIN_ID, ""), `${String(l.description ?? l.does ?? l.meaning ?? "")} ${String(l.code ?? "")} ${(l.fields ?? []).map((f) => `${f.name} ${String(f.description ?? "")}`).join(" ")}`, str(l.description ?? l.does ?? l.meaning));
  }
  for (const e of c.errata ?? []) consider(`errata#${e.id}`, e.text, `erratum ${e.about.join(" ")} ${e.when ?? ""} ${e.source.map((s) => s.section ?? "").join(" ")}`, e.when);
}
