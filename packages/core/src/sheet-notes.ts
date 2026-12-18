/**
 * Notes are knowledge, shown on the sheet and picked per export (Qixi Q0026, batch 33 m3; amends Q0012).
 *
 * A knowledge node (a fact, or a node of any kind in the schematic view's `knowledge.jsonl`) may carry a **place** on a
 * page: `place: { page, at, style?, box? }`. Zhinü draws it as text there on the **Notes** layer; moving the text moves
 * the node's place, editing it edits the node. There is no sheet text of its own any more (design format v30): the
 * text a KiCad, Altium, PADS or OrCAD page had becomes `note` nodes with a place (`liftSheetText`, run when a design is
 * read or imported), and a KiCad page's text items leave its pass-through copy.
 *
 * Each export (KiCad, PDF, the fab package) picks which shown notes go out (`export-notes` nodes, one per target, the
 * last pick remembered): nothing goes out unless picked, and a note marked `internal` is never proposed. Exported text
 * is derived from the nodes and never read back as source.
 *
 * Portable (D0019).
 */
import { z } from "zod";
import { Point, type Project, type SheetDoc, TextStyle } from "./model.ts";
import type { Fact } from "./knowledge.ts";
import type { Provenance } from "./provenance.ts";

/** Who a shown note is for. `internal` never goes out unless ticked by hand; `everyone` is the default. */
export const NOTE_AUDIENCES = ["everyone", "fab", "assembly", "review", "internal"] as const;
export const NoteAudience = z.enum(NOTE_AUDIENCES);
export type NoteAudience = z.infer<typeof NoteAudience>;

/** A note's place on a page: the page (a sheet file key), where, how it is drawn, and a text box's size when it is one. */
export const NotePlace = z.object({
  page: z.string().min(1),
  at: Point,
  style: TextStyle.partial().optional(),
  /** A text box (KiCad `text_box`): its size from `at` (the top-left corner). */
  box: Point.optional(),
});
export type NotePlace = z.infer<typeof NotePlace>;

/** The kind of node a note made on the sheet (or lifted from sheet text) is. */
export const NOTE_KIND = "note";
/** A remembered pick of notes for one export target. */
export const EXPORT_NOTES_KIND = "export-notes";
export const EXPORT_TARGETS = ["kicad", "pdf", "fab"] as const;
export const ExportTarget = z.enum(EXPORT_TARGETS);
export type ExportTarget = z.infer<typeof ExportTarget>;
/**
 * The pick's id: the same in every cell (one per target in each cell's `knowledge.jsonl`). The knowledge base index
 * scopes it to its file (`export-notes-kicad@<path>`, packages/kb extract.ts FILE_SCOPED_KINDS, like release-rules), so
 * two cells' picks are no duplicate id and a copied or moved cell keeps a valid one (batch 33 trial fix).
 */
export const exportNotesId = (target: ExportTarget) => `export-notes-${target}`;

/** The KiCad text item a note was read from (kept so an unchanged note exports as it was read). */
export interface KicadNoteSource {
  raw: string;
  text: string;
  at: { x: number; y: number };
  /**
   * Where the item stood among its page's pass-through items when it was lifted (oracle fix, batch 33): an unchanged
   * note is written back there, so an untouched KiCad round trip is byte for byte (D0482). Absent on nodes lifted
   * before it was kept: those are written just before the labels.
   */
  index?: number;
}

/** A note shown on a page, whichever node holds it. */
export interface ShownNote {
  id: string;
  /** The node's kind (`note`, `role`, `decision`, `question`, …). */
  kind: string;
  text: string;
  place: NotePlace;
  audience: NoteAudience;
  /** A fact (in `Project.knowledge`) or another node (`Project.knowledgeNodes`). */
  holder: "fact" | "node";
  /** What it is about, as the node's aliases (R4, VIN), for lists. */
  about: string[];
  /** Read from a KiCad page's text item. */
  kicad?: KicadNoteSource;
  retired: boolean;
}

/** The style a note is drawn with when its place doesn't say (KiCad's default text: 1.27 mm, left, bottom). */
export const NOTE_STYLE: TextStyle = { size: 1.27, angle: 0, h: "left", v: "bottom", hidden: false, bold: false, italic: false };
export const noteStyle = (p: NotePlace): TextStyle => ({ ...NOTE_STYLE, ...(p.style ?? {}) }) as TextStyle;

const audienceOf = (v: unknown): NoteAudience => (NOTE_AUDIENCES.includes(v as NoteAudience) ? (v as NoteAudience) : "everyone");
const placeOf = (v: unknown): NotePlace | undefined => {
  const r = NotePlace.safeParse(v);
  return r.success ? r.data : undefined;
};

/** Every node with a place, on every page (or one page), in id order. Retired nodes are left out unless asked for. */
export function shownNotes(project: Pick<Project, "knowledge" | "knowledgeNodes">, opts: { page?: string; retired?: boolean } = {}): ShownNote[] {
  const out: ShownNote[] = [];
  for (const f of Object.values(project.knowledge ?? {}) as (Fact & { place?: unknown; audience?: unknown })[]) {
    const place = placeOf(f.place);
    if (!place) continue;
    const t = f.target as { type: string; name?: string; id?: string; pin?: string };
    out.push({ id: f.uuid, kind: f.kind, text: f.text, place, audience: audienceOf(f.audience), holder: "fact", about: [t.type === "net" ? t.name! : t.type === "pin" ? `${t.id}.${t.pin}` : t.id!], retired: !!f.retired });
  }
  for (const n of Object.values(project.knowledgeNodes ?? {}) as Record<string, unknown>[]) {
    const place = placeOf(n.place);
    if (!place || typeof n.text !== "string") continue;
    const about = Array.isArray(n.about) ? (n.about as { alias?: string; subject?: string }[]).map((a) => a.alias ?? a.subject ?? "").filter(Boolean) : [];
    out.push({ id: String(n.id), kind: String(n.kind), text: n.text, place, audience: audienceOf(n.audience), holder: "node", about, ...(isKicadSource(n.kicad) ? { kicad: n.kicad } : {}), retired: n.status === "retired" || n.status === "superseded" });
  }
  return out.filter((n) => (opts.retired || !n.retired) && (!opts.page || n.place.page === opts.page)).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

const isKicadSource = (v: unknown): v is KicadNoteSource => !!v && typeof v === "object" && typeof (v as KicadNoteSource).raw === "string";

/** The remembered pick for a target (undefined: never picked). */
export interface NotePick {
  target: ExportTarget;
  notes: string[];
  /** Filters the list was shown with (kinds, audiences), remembered with it. */
  kinds?: string[];
  audiences?: NoteAudience[];
  /** Why this set, when an agent proposed it (its purpose and what it left out). */
  purpose?: string;
}

export function notePickOf(project: Pick<Project, "knowledgeNodes">, target: ExportTarget): NotePick | undefined {
  const n = project.knowledgeNodes?.[exportNotesId(target)] as Record<string, unknown> | undefined;
  if (!n || n.kind !== EXPORT_NOTES_KIND) return undefined;
  return {
    target,
    notes: Array.isArray(n.notes) ? (n.notes as unknown[]).filter((x): x is string => typeof x === "string") : [],
    ...(Array.isArray(n.kinds) ? { kinds: n.kinds as string[] } : {}),
    ...(Array.isArray(n.audiences) ? { audiences: n.audiences as NoteAudience[] } : {}),
    ...(typeof n.purpose === "string" ? { purpose: n.purpose } : {}),
  };
}

/**
 * The notes an export writes: the ids given, else the remembered pick for the target, else none. Only notes still
 * shown (placed, not retired) are written; an id that isn't one is reported in `missing`. Ids given with the export
 * (an agent's `export_kicad` / `write_jlc_fab_package`) never write an `internal` note: those are left out and reported
 * in `withheld` (M review fix 2); only a person's tick in the remembered pick (`note.pick`) sends one out.
 */
export function notesForExport(project: Pick<Project, "knowledge" | "knowledgeNodes">, target: ExportTarget, ids?: readonly string[]): { notes: ShownNote[]; missing: string[]; withheld: string[]; from: "given" | "remembered" | "none" } {
  const pick = ids ?? notePickOf(project, target)?.notes;
  if (!pick) return { notes: [], missing: [], withheld: [], from: "none" };
  const shown = new Map(shownNotes(project).map((n) => [n.id, n]));
  const found = pick.map((id) => shown.get(id)).filter((n): n is ShownNote => !!n);
  const withheld = ids ? found.filter((n) => n.audience === "internal").map((n) => n.id) : [];
  const notes = found.filter((n) => !withheld.includes(n.id));
  return { notes, missing: pick.filter((id) => !shown.has(id)), withheld, from: ids ? "given" : "remembered" };
}

/** One line saying what an export carried: "2 notes: “DNP on 5 V”, “keep loop short”" or "no notes". */
export function notesSummary(notes: readonly ShownNote[]): string {
  if (!notes.length) return "no notes";
  const q = notes.slice(0, 4).map((n) => `“${n.text.split("\n")[0]!.slice(0, 40)}”`).join(", ");
  return `${notes.length} note${notes.length === 1 ? "" : "s"}: ${q}${notes.length > 4 ? ", …" : ""}`;
}

/**
 * A proposed set for an export from its purpose (plain code, no model: the agent tool and the dialog's "Propose" use
 * it, and an agent may change it). Rules, in order:
 * - `internal` notes are never proposed;
 * - a purpose naming an audience (fab, fabrication, assembly, review, reviewer) keeps that audience and `everyone`;
 *   "assembly notes only" / "fab notes only" keeps only that audience;
 * - a purpose naming kinds ("decisions", "notes", "roles", "questions") keeps only those kinds;
 * - else every note for everyone is proposed (the fab package: only `fab` and `assembly` notes unless the purpose says).
 * Each note left out says why.
 */
export function proposeNotePick(project: Pick<Project, "knowledge" | "knowledgeNodes">, target: ExportTarget, purpose = ""): { notes: ShownNote[]; leftOut: { note: ShownNote; why: string }[] } {
  const p = purpose.toLowerCase();
  const audiences = new Set<NoteAudience>();
  if (/\bfab(rication)?\b/.test(p)) audiences.add("fab");
  if (/\bassembl/.test(p)) audiences.add("assembly");
  if (/\breview/.test(p)) audiences.add("review");
  const only = /\bonly\b/.test(p);
  if (!audiences.size && target === "fab") audiences.add("fab").add("assembly");
  const kindWords: Record<string, string> = { decision: "decision", note: "note", role: "role", question: "question", failure: "failure", behaviour: "behaviour", behavior: "behaviour", expected: "expected", probe: "probe" };
  const kinds = new Set(Object.entries(kindWords).filter(([w]) => new RegExp(`\\b${w}s?\\b`).test(p) && !(w === "note" && audiences.size)).map(([, k]) => k));
  const notes: ShownNote[] = [], leftOut: { note: ShownNote; why: string }[] = [];
  for (const n of shownNotes(project)) {
    let why: string | undefined;
    if (n.audience === "internal") why = "marked internal";
    else if (audiences.size && !audiences.has(n.audience) && (only || n.audience !== "everyone")) why = `for ${n.audience}, not ${[...audiences].join(" / ")}`;
    else if (kinds.size && !kinds.has(n.kind)) why = `a ${n.kind}, not ${[...kinds].join(" / ")}`;
    if (why) leftOut.push({ note: n, why });
    else notes.push(n);
  }
  return { notes, leftOut };
}

// ---------------------------------------------------------------------------------------------------------------------
// Sheet text → notes (design format v30)

/** KiCad's string quoting (OUTPUTFORMATTER::Quotew): `"` and `\` escaped, a newline as `\n`. */
export function kicadQuote(s: string): string {
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r")}"`;
}
function kicadUnquote(body: string): string {
  return body.replace(/\\(.)/g, (_m, c: string) => (c === "n" ? "\n" : c === "r" ? "\r" : c === "t" ? "\t" : c));
}

/**
 * A KiCad `text` or `text_box` item read from its file text: what sch_io_kicad_sexpr_parser.cpp
 * SCH_IO_KICAD_SEXPR_PARSER::parseSchText (T_text: the string, `at x y angle`, `effects`) and
 * parseSchTextBoxContent (`at x y angle`, `size w h`, `effects`) take from it, enough to show it as a note.
 * The font size and justification come from `effects` (parseEDA_TEXT: `font (size h w)`, `justify`).
 * Undefined for anything else.
 */
export function readKicadText(raw: string): { kind: "text" | "text_box"; text: string; at: { x: number; y: number }; style: TextStyle; box?: { x: number; y: number }; uuid?: string } | undefined {
  const m = /^\(\s*(text_box|text)\s+"((?:[^"\\]|\\.)*)"/.exec(raw);
  if (!m) return undefined;
  const kind = m[1] as "text" | "text_box";
  const rest = raw.slice(m[0].length);
  const num = "(-?[\\d.]+(?:e-?\\d+)?)";
  const at = new RegExp(`\\(at ${num} ${num}(?: ${num})?\\)`).exec(rest);
  // The box's own (size w h) comes before effects (SCH_IO_KICAD_SEXPR::saveTextBox); the font's is inside (font …).
  const effectsAt = rest.indexOf("(effects");
  const head = effectsAt >= 0 ? rest.slice(0, effectsAt) : rest;
  const size = kind === "text_box" ? new RegExp(`\\(size ${num} ${num}\\)`).exec(head) : null;
  const effects = effectsAt >= 0 ? rest.slice(effectsAt) : "";
  const font = new RegExp(`\\(font[^)]*?\\(size ${num} ${num}\\)`).exec(effects);
  const justify = /\(justify([^)]*)\)/.exec(effects)?.[1]?.trim().split(/\s+/) ?? [];
  const uuid = /\(uuid "?([0-9a-fA-F-]+)"?\)/.exec(rest)?.[1];
  // KiCad 9 text defaults to centre / centre unless justified (EDA_TEXT); a text box to left / top (SCH_TEXTBOX ctor).
  const h = justify.includes("left") ? "left" : justify.includes("right") ? "right" : kind === "text_box" ? "left" : "center";
  const v = justify.includes("top") ? "top" : justify.includes("bottom") ? "bottom" : kind === "text_box" ? "top" : "center";
  const style: TextStyle = { size: font ? Number(font[1]) : 1.27, angle: at?.[3] ? Number(at[3]) : 0, h, v, hidden: /\(hide( yes)?\)/.test(effects), bold: /\(bold( yes)?\)/.test(effects), italic: /\(italic( yes)?\)/.test(effects) };
  return {
    kind,
    text: kicadUnquote(m[2]!),
    at: { x: at ? Number(at[1]) : 0, y: at ? Number(at[2]) : 0 },
    style,
    ...(size ? { box: { x: Number(size[1]), y: Number(size[2]) } } : {}),
    ...(uuid ? { uuid } : {}),
  };
}

/** A KiCad uuid for a note (M review nit): its id when that is one, else a stable UUID made from it (never raw: a `"` would break the file). */
export function noteKicadUuid(id: string): string {
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return id;
  return sheetTextId("note", { x: 0, y: 0 }, id);
}

/** A stable id for sheet text that carries none: FNV-1a of the page's uuid, its position and text (the same id the KiCad export gave it, kicad-io export.ts noteUuid). */
export function sheetTextId(sheetUuid: string, at: { x: number; y: number }, text: string): string {
  const seed = `${sheetUuid}:${at.x},${at.y}:${text}`;
  let h = "";
  for (let k = 0; k < 4; k++) {
    let x = 0x811c9dc5 ^ k;
    for (let i = 0; i < seed.length; i++) x = Math.imul(x ^ seed.charCodeAt(i), 0x01000193) >>> 0;
    h += x.toString(16).padStart(8, "0");
  }
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const sameStyle = (a: Partial<TextStyle>, b: TextStyle) => JSON.stringify({ ...NOTE_STYLE, ...a }) === JSON.stringify(b);

/**
 * Move every page's sheet text into `note` knowledge nodes with a place (design format v30), in place; returns the
 * ids made. A KiCad page's `text` and `text_box` items leave its pass-through copy (each node keeps its item's text,
 * so an unchanged note exports as it was read). Every note lifted is ticked in the KiCad export's pick, so a round
 * trip keeps the page's text; the PDF and fab package picks are left alone (nothing goes out unless picked).
 * Drawings (polylines) stay on the page. Idempotent: a page with no text changes nothing.
 */
export function liftSheetText(project: Project, prov?: (id: string, pageUuid: string) => Provenance | undefined): string[] {
  const made: string[] = [];
  if (!hasSheetText(project)) return made;
  const nodes = (project.knowledgeNodes ??= {});
  for (const [page, doc] of Object.entries(project.sheets) as [string, SheetDoc][]) {
    const texts = doc.notes.filter((n) => n.kind === "text");
    const kicadItems = (doc.kicad?.passthrough ?? []).map((raw, index) => ({ raw, index, t: readKicadText(raw) })).filter((x) => x.t);
    if (!texts.length && !kicadItems.length) continue;
    const taken = new Set<number>();
    const add = (id: string, n: Record<string, unknown>) => {
      if (!nodes[id]) {
        nodes[id] = { id, kind: NOTE_KIND, ...n } as never;
        const p = prov?.(id, doc.uuid);
        if (p && !project.provenance[id]) project.provenance[id] = p;
      }
      made.push(id);
    };
    for (const { raw, index, t } of kicadItems) {
      const r = t!;
      // The same text read into notes by the importer (kicad-io schematic.ts) is this item: don't make it twice.
      const i = texts.findIndex((n, k) => !taken.has(k) && n.text === r.text && Math.abs(n.at.x - r.at.x) < 1e-6 && Math.abs(n.at.y - r.at.y) < 1e-6);
      if (i >= 0) taken.add(i);
      const id = r.uuid ?? sheetTextId(doc.uuid, r.at, r.text);
      const style = sameStyle({}, r.style) ? undefined : r.style;
      add(id, { text: r.text, place: { page, at: r.at, ...(style ? { style } : {}), ...(r.box ? { box: r.box } : {}) }, from: "kicad", kicad: { raw, text: r.text, at: r.at, index } });
    }
    texts.forEach((n, k) => {
      if (taken.has(k) || n.kind !== "text") return;
      if (!n.text.trim()) return;
      const id = sheetTextId(doc.uuid, n.at, n.text);
      add(id, { text: n.text, place: { page, at: n.at, ...(sameStyle({}, n.style) ? {} : { style: n.style }) }, from: "sheet-text" });
    });
    doc.notes = doc.notes.filter((n) => n.kind !== "text");
    if (doc.kicad) {
      const lifted = new Set(kicadItems.map((x) => x.raw));
      doc.kicad.passthrough = doc.kicad.passthrough.filter((p) => !lifted.has(p));
    }
  }
  if (made.length) {
    const id = exportNotesId("kicad");
    const was = nodes[id] as Record<string, unknown> | undefined;
    const notes = [...new Set([...((was?.notes as string[] | undefined) ?? []), ...made])].sort();
    nodes[id] = { ...(was ?? {}), id, kind: EXPORT_NOTES_KIND, target: "kicad", notes, ...(was ? {} : { purpose: "the page's own text, kept for a KiCad round trip" }) } as never;
  }
  return made;
}

/** Whether a design still has sheet text to lift (a page's text notes or KiCad text items). */
export function hasSheetText(project: Pick<Project, "sheets">): boolean {
  return Object.values(project.sheets).some((d) => d.notes.some((n) => n.kind === "text") || (d.kicad?.passthrough ?? []).some((p) => !!readKicadText(p)));
}

// ---------------------------------------------------------------------------------------------------------------------
// Export: a note as KiCad text (derived)

/** A note read from a KiCad text item and not edited or moved since: it is written as the item it was read from. */
export function noteUnchanged(n: ShownNote): boolean {
  return !!n.kicad && n.kicad.text === n.text && n.kicad.at.x === n.place.at.x && n.kicad.at.y === n.place.at.y;
}

/**
 * A note as a KiCad item, the way SCH_IO_KICAD_SEXPR::saveText / saveTextBox write one: `(text "…" (exclude_from_sim
 * no) (at x y angle) (effects (font (size s s)) (justify …)) (uuid "…"))`, a text box with `(size w h)`, margins and a
 * default stroke and fill. A note read from KiCad and not changed since is its item as it was read.
 */
export function noteAsKicad(n: ShownNote): string {
  if (noteUnchanged(n)) return n.kicad!.raw;
  const s = noteStyle(n.place);
  const justify = [s.h === "center" ? "" : s.h, s.v === "center" ? "" : s.v].filter(Boolean);
  const font = `(font (size ${s.size} ${s.size})${s.bold ? " (bold yes)" : ""}${s.italic ? " (italic yes)" : ""})`;
  const effects = `(effects ${font}${justify.length ? ` (justify ${justify.join(" ")})` : ""}${s.hidden ? " (hide yes)" : ""})`;
  const at = `(at ${n.place.at.x} ${n.place.at.y} ${s.angle})`;
  if (n.place.box) {
    // SCH_TEXTBOX::GetLegacyTextMargin (sch_textbox.cpp): half the stroke width (0 here) + 0.75 × the text height.
    const m = Math.round(s.size * 0.75 * 1e4) / 1e4;
    return `(text_box ${kicadQuote(n.text)} (exclude_from_sim no) ${at} (size ${n.place.box.x} ${n.place.box.y}) (margins ${m} ${m} ${m} ${m}) (stroke (width 0) (type solid)) (fill (type none)) ${effects} (uuid "${noteKicadUuid(n.id)}"))`;
  }
  return `(text ${kicadQuote(n.text)} (exclude_from_sim no) ${at} ${effects} (uuid "${noteKicadUuid(n.id)}"))`;
}
