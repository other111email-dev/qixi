/**
 * The schematic view's files (design format v25, D0482, batch 27 e16; the writing rules are Qixi Q0011):
 *
 *   schematic.jsonl        line 1: the header (kind, schemaVersion, unit, name, root, pages when more than one,
 *                          net properties keyed by a pin, the library stack); then one object per line, sorted by id:
 *                          parts and power symbols, wires, junctions, no-connects, labels, sheet boxes, buses, bus
 *                          entries, text and drawings, the library symbols the parts use, and the provenance of
 *                          things that aren't lines here (facts, ink) until their own files carry it
 *   kicad/<page>.kicad     KiCad-origin pages only: the KiCad text Zhinü doesn't model (head, embedded library
 *                          symbols, each object's original text, pass-through items) and the original object order,
 *                          so a KiCad export is byte-for-byte what it was (was the sheet's `kicad` block)
 *   history/YYYY-MM.jsonl  one line per saved batch; id = its time + a hash (no counter), so two branches' lines
 *                          union-merge
 *
 * Coordinates and lengths are integers in KiCad's schematic internal unit, 100 nm (KiCad 9.0.8
 * include/base_units.h: `SCH_IU_PER_MM = 1e4`, "Schematic internal units 1=100nm"; `schIUScale`), converted as KiCad
 * reads a file (eeschema/sch_io/kicad_sexpr/sch_io_kicad_sexpr_parser.cpp, `parseInternalUnits`:
 * `KiROUND( parseDouble() * schIUScale.IU_PER_MM )`), so every KiCad coordinate is an exact integer and connection
 * points compare by equality. In memory the model stays in millimetres (model.ts): this module is only the file.
 * Library symbol copies keep the library's own millimetres (y up), written as they are.
 *
 * Portable (D0019): text in, text out.
 */
import type { HistoryBatch } from "./history.ts";
import type { KicadSheetExtras, Label, LibSymbol, Point, Project, SheetDoc, SheetRef, SymbolInstance, TextStyle, Wire } from "./model.ts";
import type { DesignLibraries, PartBinding } from "./library-stack.ts";
import type { PartFootprint } from "./part-footprint.ts";
import type { Actor, Provenance } from "./provenance.ts";
import { computeNetlist } from "./connectivity.ts";
import { pinKeys } from "./knowledge-jsonl.ts";
import { knowledgeIds } from "./knowledge-jsonl.ts";
import { canonicalLine, HISTORY_SPEC, historyMonthFile, historySecond, type JsonlSpec, readHistory, SCHEMATIC_JSONL_SPEC, writeJsonl } from "@zhinu/kb";

/** The schematic view's file (Q0011's one file per view). */
export const SCHEMATIC_FILE = "schematic.jsonl";
/** Its kind in the header line. */
export const SCHEMATIC_KIND = "schematic";
/** KiCad's schematic internal unit (base_units.h `SCH_IU_PER_MM`): 1 = 100 nm. */
export const SCH_IU_PER_MM = 1e4;
export const SCHEMATIC_UNIT = "100nm";
/** The folder of the KiCad copies and their file ending. */
export const KICAD_COPY_DIR = "kicad";
export const KICAD_COPY_EXT = ".kicad";
/** History month files (Q0011). */
export const HISTORY_DIR = "history";

// ---------------------------------------------------------------------------------------------------------------------
// Units

/** Millimetres → KiCad schematic internal units, rounded as KiCad's `KiROUND` (half away from zero). */
export function toIU(mm: number): number {
  const v = mm * SCH_IU_PER_MM;
  const r = v < 0 ? -Math.round(-v) : Math.round(v);
  return r === 0 ? 0 : r;
}
/** Internal units → millimetres (the same double as parsing the decimal text). */
export const fromIU = (iu: number): number => (iu === 0 ? 0 : iu / SCH_IU_PER_MM);
const xy = (p: Point): [number, number] => [toIU(p.x), toIU(p.y)];
const pt = (a: unknown): Point => {
  const [x, y] = a as [number, number];
  return { x: fromIU(x), y: fromIU(y) };
};
/** Whether a millimetre value is exactly on KiCad's 100 nm grid (false: the file rounds it, as KiCad would). */
export const onIuGrid = (mm: number) => Math.abs(mm * SCH_IU_PER_MM - toIU(mm)) < 1e-6;

// ---------------------------------------------------------------------------------------------------------------------
// Small helpers

/** FNV-1a, 8 hex digits: content ids and history ids (stable across saves, so no diff). */
export function hash8(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, "0");
}
function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]));
  return v;
}
const isEmpty = (o: object | undefined) => !o || Object.keys(o).length === 0;
type Line = Record<string, unknown> & { id: string; kind: string };

/** A page's id: its file key as a slug (`ecc83-pp.kicad_sch` → `ecc83-pp`), unique in the cell. */
export function pageIds(files: readonly string[]): Record<string, string> {
  const used = new Set<string>();
  const out: Record<string, string> = {};
  for (const f of files) {
    const base = f.replace(/\.kicad_sch$/, "").replace(/[^A-Za-z0-9._-]+/g, "_") || "page";
    let id = base;
    for (let i = 2; used.has(id); i++) id = `${base}_${i}`;
    used.add(id);
    out[f] = id;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Provenance on the line (e16's shape, Q0011): who, when, why; defaults left out. Lossless against `Provenance`.

const actorLine = (a: Actor): Record<string, unknown> =>
  a.kind === "human"
    ? { by: a.id, ...(a.role ? { role: a.role } : {}) }
    : { by: a.model, agent: { id: a.id, provider: a.provider }, ...(a.onBehalfOf ? { for: a.onBehalfOf } : {}), ...(a.askedBy ? { asked: a.askedBy } : {}), ...(a.role ? { role: a.role } : {}) };
function actorOf(l: Record<string, unknown>): Actor {
  const role = l.role as Actor["role"];
  const ag = l.agent as { id: string; provider: string } | undefined;
  if (ag) return { kind: "agent", id: ag.id, model: String(l.by), provider: ag.provider, ...(l.for ? { onBehalfOf: String(l.for) } : {}), ...(l.asked ? { askedBy: l.asked as { name: string; message?: string } } : {}), ...(role ? { role } : {}) };
  return { kind: "human", id: String(l.by), ...(role ? { role } : {}) };
}
const sameActor = (a: Actor, b: Actor) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));

export function provLine(p: Provenance): Record<string, unknown> {
  const origin = p.createdBy.kind === "human" ? "human" : "ai";
  const v = p.verification;
  const plain = v.level === "unverified" && !v.stale && v.history.length === 0;
  return {
    ...actorLine(p.createdBy),
    at: p.createdAt,
    ...(p.origin !== origin ? { origin: p.origin } : {}),
    ...(p.modifiedBy || p.modifiedAt
      ? { mod: { ...(p.modifiedAt !== undefined ? { at: p.modifiedAt } : {}), ...(p.modifiedBy ? (sameActor(p.modifiedBy, p.createdBy) ? {} : actorLine(p.modifiedBy)) : { none: true }) } }
      : {}),
    ...(p.why !== undefined ? { why: p.why } : {}),
    ...(p.source ? { source: p.source } : {}),
    ...(p.txn !== undefined ? { txn: p.txn } : {}),
    ...(plain ? {} : { ver: v }),
  };
}
export function provOf(l: Record<string, unknown>): Provenance {
  const createdBy = actorOf(l);
  const mod = l.mod as Record<string, unknown> | undefined;
  const modifiedBy = mod ? (mod.none ? undefined : mod.by !== undefined ? actorOf(mod) : createdBy) : undefined;
  return {
    origin: (l.origin as Provenance["origin"]) ?? (createdBy.kind === "human" ? "human" : "ai"),
    createdBy,
    createdAt: String(l.at),
    ...(modifiedBy ? { modifiedBy } : {}),
    ...(mod && mod.at !== undefined ? { modifiedAt: String(mod.at) } : {}),
    ...(l.why !== undefined ? { why: String(l.why) } : {}),
    ...(l.source ? { source: l.source as Provenance["source"] } : {}),
    ...(l.txn !== undefined ? { txn: Number(l.txn) } : {}),
    verification: (l.ver as Provenance["verification"]) ?? { level: "unverified", stale: false, history: [] },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Text styles and parts

const TEXT_SIZE = 1.27;
function styleLine(s: TextStyle): Record<string, unknown> {
  return {
    ...(s.size !== undefined && s.size !== TEXT_SIZE ? { size: toIU(s.size) } : {}),
    ...(s.angle ? { angle: s.angle } : {}),
    ...(s.h !== "center" ? { h: s.h } : {}),
    ...(s.v !== "center" ? { v: s.v } : {}),
    ...(s.hidden ? { hidden: true } : {}),
    ...(s.bold ? { bold: true } : {}),
    ...(s.italic ? { italic: true } : {}),
  };
}
const styleOf = (l: Record<string, unknown>): TextStyle => ({
  size: l.size !== undefined ? fromIU(Number(l.size)) : TEXT_SIZE,
  angle: Number(l.angle ?? 0),
  h: (l.h as TextStyle["h"]) ?? "center",
  v: (l.v as TextStyle["v"]) ?? "center",
  hidden: !!l.hidden,
  bold: !!l.bold,
  italic: !!l.italic,
});

function bindingLine(b: PartBinding): Record<string, unknown> {
  const { library, cell, package: row, parameters, ...rest } = b;
  return {
    ...(library.includes("/") ? { library, cell } : { cell: `${library}/${cell}` }),
    ...(row !== undefined ? { row } : {}),
    ...(isEmpty(parameters) && isEmpty(rest) ? {} : { bind: { ...(isEmpty(parameters) ? {} : { parameters }), ...rest } }),
  };
}
function bindingOf(l: Record<string, unknown>): PartBinding | undefined {
  if (l.cell === undefined) return undefined;
  const lib = l.library !== undefined ? { library: String(l.library), cell: String(l.cell) } : (() => {
    const s = String(l.cell);
    const i = s.indexOf("/");
    return { library: s.slice(0, i), cell: s.slice(i + 1) };
  })();
  const bind = (l.bind ?? {}) as Record<string, unknown>;
  const { parameters, ...rest } = bind;
  return { ...lib, ...(l.row !== undefined ? { package: String(l.row) } : {}), parameters: (parameters as Record<string, string>) ?? {}, ...rest } as PartBinding;
}

interface Ctx {
  /** The page field for a line (undefined in a one-page cell). */
  page?: string;
  rootPath: string;
  power: boolean;
}

function partLine(s: SymbolInstance, cx: Ctx): Record<string, unknown> {
  const { Reference, Value, ...fields } = s.fields;
  const at = xy(s.at);
  const styles = Object.fromEntries(Object.entries(s.fieldStyles).map(([name, fs]) => {
    const p = xy(fs.at);
    const d = [p[0] - at[0], p[1] - at[1]];
    // On the part's anchor (most hidden fields): no `at`. Positions elsewhere are KiCad's own placement, kept exactly.
    return [name, { ...(d[0] || d[1] ? { at: d } : {}), ...styleLine(fs.style) }];
  }));
  const a = s.annotations;
  const one = a.length === 1 && a[0]!.reference === Reference && a[0]!.unit === s.unit ? a[0]! : undefined;
  return {
    lib: s.libId,
    ...(Reference !== undefined ? { ref: Reference } : {}),
    ...(Value !== undefined ? (cx.power ? { net: Value } : { value: Value }) : {}),
    at,
    ...(s.rotation ? { rot: s.rotation } : {}),
    ...(s.mirror ? { mirror: s.mirror } : {}),
    ...(s.unit !== 1 ? { unit: s.unit } : {}),
    ...(s.bodyStyle !== 1 ? { body: s.bodyStyle } : {}),
    ...(isEmpty(fields) ? {} : { fields }),
    ...(isEmpty(styles) ? {} : { styles }),
    ...(s.inBom ? {} : { bom: false }),
    ...(s.onBoard ? {} : { board: false }),
    ...(s.dnp ? { dnp: true } : {}),
    ...(s.fieldsAutoplaced ? { autoplaced: true } : {}),
    ...(s.expanded ? { expanded: true } : {}),
    ...(one ? (one.path === cx.rootPath ? {} : { path: one.path }) : { inst: a.map((x) => ({ path: x.path, ref: x.reference, unit: x.unit })) }),
  };
}
function partOf(id: string, l: Record<string, unknown>, rootPath: string): SymbolInstance {
  const at = (l.at as [number, number]) ?? [0, 0];
  const fields: Record<string, string> = { ...((l.fields as Record<string, string>) ?? {}) };
  if (l.ref !== undefined) fields.Reference = String(l.ref);
  const value = l.net ?? l.value;
  if (value !== undefined) fields.Value = String(value);
  const sorted = sortKeys(fields) as Record<string, string>; // as v24's files had them (sorted keys)
  const fieldStyles = Object.fromEntries(Object.entries((l.styles ?? {}) as Record<string, Record<string, unknown>>).map(([name, st]) => {
    const [dx, dy] = (st.at as [number, number] | undefined) ?? [0, 0];
    return [name, { at: { x: fromIU(at[0] + dx), y: fromIU(at[1] + dy) }, style: styleOf(st) }];
  }));
  const unit = Number(l.unit ?? 1);
  return {
    uuid: id,
    libId: String(l.lib),
    at: pt(at),
    rotation: Number(l.rot ?? 0) as SymbolInstance["rotation"],
    mirror: (l.mirror as SymbolInstance["mirror"]) ?? null,
    unit,
    bodyStyle: Number(l.body ?? 1),
    fields: sorted,
    fieldStyles: sortKeys(fieldStyles) as SymbolInstance["fieldStyles"],
    inBom: l.bom !== false,
    onBoard: l.board !== false,
    dnp: l.dnp === true,
    fieldsAutoplaced: l.autoplaced === true,
    ...(l.expanded === true ? { expanded: true } : {}),
    annotations: l.inst
      ? (l.inst as { path: string; ref: string; unit: number }[]).map((x) => ({ path: x.path, reference: x.ref, unit: x.unit }))
      : [{ path: l.path !== undefined ? String(l.path) : rootPath, reference: fields.Reference ?? "", unit }],
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The other objects. Kinds: part, power, wire, bus, bus-entry, junction, no-connect, label, global-label, hier-label,
// sheet, text, drawing, symbol (a library symbol copy), footprint (one the design carries, v31, D0556), prov (provenance of something that isn't a line here).

const LABEL_KIND: Record<Label["kind"], string> = { local: "label", global: "global-label", hierarchical: "hier-label" };
const LABEL_OF: Record<string, Label["kind"]> = { label: "local", "global-label": "global", "hier-label": "hierarchical" };
const labelLine = (l: Label) => ({
  text: l.text, at: xy(l.at),
  ...(l.angle ? { angle: l.angle } : {}),
  ...(l.size !== undefined && l.size !== TEXT_SIZE ? { size: toIU(l.size) } : {}),
  ...(l.shape !== undefined ? { shape: l.shape } : {}),
});
const sheetLine = (s: SheetRef) => ({
  name: s.name, file: s.file, ...(s.ref !== undefined ? { ref: s.ref } : {}), at: xy(s.at), size: xy(s.size),
  ...(s.pins.length ? { pins: s.pins.map((p) => ({ name: p.name, at: xy(p.at), ...(p.angle ? { angle: p.angle } : {}), ...(p.shape !== undefined ? { shape: p.shape } : {}) })) } : {}),
});
const sheetOf = (id: string, l: Record<string, unknown>): SheetRef => ({
  uuid: id, name: String(l.name), file: String(l.file), ...(l.ref !== undefined ? { ref: String(l.ref) } : {}),
  pins: ((l.pins ?? []) as Record<string, unknown>[]).map((p) => ({ name: String(p.name), at: pt(p.at), angle: Number(p.angle ?? 0), ...(p.shape !== undefined ? { shape: String(p.shape) } : {}) })),
  at: pt(l.at), size: pt(l.size),
});

type Note = SheetDoc["notes"][number];
const noteLine = (n: Note): Record<string, unknown> =>
  n.kind === "text" ? { text: n.text, at: xy(n.at), ...styleLine(n.style) } : { pts: n.pts.map(xy), width: toIU(n.width) };
const noteOf = (kind: string, l: Record<string, unknown>): Note =>
  kind === "text" ? { kind: "text", at: pt(l.at), text: String(l.text), style: styleOf(l) } : { kind: "polyline", pts: (l.pts as unknown[]).map(pt), width: fromIU(Number(l.width ?? 0)) };

/** The arrays of a page, in the order a KiCad copy remembers them (`order`). */
const ORDERED = ["symbols", "wires", "junctions", "noConnects", "labels", "sheets", "buses", "busEntries", "notes"] as const;
type Ordered = (typeof ORDERED)[number];

// ---------------------------------------------------------------------------------------------------------------------
// The KiCad copy: `kicad/<page>.kicad`. Top-level forms, each object's KiCad text verbatim after its tag:
//   (zhinu_kicad_copy (version 1) (page "<id>") (file "<file>"))
//   (head <text>)                    the file's top items before lib_symbols, in order
//   (lib_symbol "<lib id>" <text>)   an embedded library symbol
//   (item "<uuid>" <text>)           an object's original text
//   (passthrough <text>)             items Zhinü doesn't model, in order
//   (order <array> "<id>" …)         the page's objects in the KiCad file's order (an export keeps it)
// A text that wouldn't read back exactly is written as (json "<the whole block as JSON>") instead.

const q = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** The end (exclusive) of the S-expression starting at `i` (a "(" ), strings and escapes respected; -1 when unbalanced. */
function formEnd(t: string, i: number): number {
  let depth = 0;
  for (let k = i; k < t.length; k++) {
    const c = t[k]!;
    if (c === '"') {
      for (k++; k < t.length && t[k] !== '"'; k++) if (t[k] === "\\") k++;
      continue;
    }
    if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return k + 1;
  }
  return -1;
}
/** A quoted string at `i` → its value and the index after it. */
function readQuoted(t: string, i: number): [string, number] {
  if (t[i] !== '"') throw new Error(`expected a string at ${i}`);
  let s = "";
  let k = i + 1;
  for (; k < t.length && t[k] !== '"'; k++) s += t[k] === "\\" ? t[++k] : t[k];
  return [s, k + 1];
}

export function kicadCopyText(pageId: string, file: string, k: KicadSheetExtras): string {
  const out: string[] = [`(zhinu_kicad_copy (version 1) (page ${q(pageId)}) (file ${q(file)}))`];
  for (const h of k.head) out.push(`(head ${h})`);
  for (const id of Object.keys(k.libSymbols).sort()) out.push(`(lib_symbol ${q(id)} ${k.libSymbols[id]})`);
  for (const id of Object.keys(k.items).sort()) out.push(`(item ${q(id)} ${k.items[id]})`);
  for (const p of k.passthrough) out.push(`(passthrough ${p})`);
  for (const a of ORDERED) if (k.order?.[a]?.length) out.push(`(order ${a} ${k.order[a]!.map(q).join(" ")})`);
  const text = `${out.join("\n")}\n`;
  // Written only when it reads back exactly; otherwise as JSON (still exact).
  try {
    if (JSON.stringify(sortKeys(parseKicadCopy(text).extras)) === JSON.stringify(sortKeys(k))) return text;
  } catch {
    /* falls through */
  }
  return `${out[0]}\n(json ${q(JSON.stringify(k))})\n`;
}

export function parseKicadCopy(text: string): { page?: string; file?: string; extras: KicadSheetExtras } {
  const extras: KicadSheetExtras = { head: [], libSymbols: {}, items: {}, passthrough: [] };
  let page: string | undefined, file: string | undefined;
  let i = 0;
  for (;;) {
    while (i < text.length && /\s/.test(text[i]!)) i++;
    if (i >= text.length) break;
    if (text[i] !== "(") throw new Error(`kicad copy: expected "(" at ${i}`);
    const end = formEnd(text, i);
    if (end < 0) throw new Error("kicad copy: unbalanced");
    const form = text.slice(i, end);
    const tag = /^\(([a-z_]+)/.exec(form)![1]!;
    const body = form.slice(tag.length + 2, -1); // after "(tag "
    if (tag === "zhinu_kicad_copy") {
      page = /\(page ("(?:[^"\\]|\\.)*")\)/.exec(form)?.[1];
      file = /\(file ("(?:[^"\\]|\\.)*")\)/.exec(form)?.[1];
      if (page) page = readQuoted(page, 0)[0];
      if (file) file = readQuoted(file, 0)[0];
    } else if (tag === "head") extras.head.push(body);
    else if (tag === "passthrough") extras.passthrough.push(body);
    else if (tag === "lib_symbol" || tag === "item") {
      const [id, k] = readQuoted(body, 0);
      (tag === "item" ? extras.items : extras.libSymbols)[id] = body.slice(k + 1);
    } else if (tag === "order") {
      const sp = body.indexOf(" ");
      const name = body.slice(0, sp);
      const ids: string[] = [];
      let k = sp + 1;
      while (k < body.length) {
        const [s, n] = readQuoted(body, k);
        ids.push(s);
        k = n + 1;
      }
      (extras.order ??= {})[name] = ids;
    } else if (tag === "json") {
      return { ...(page ? { page } : {}), ...(file ? { file } : {}), extras: JSON.parse(readQuoted(body, 0)[0]) as KicadSheetExtras };
    }
    i = end;
  }
  return { ...(page ? { page } : {}), ...(file ? { file } : {}), extras };
}

// ---------------------------------------------------------------------------------------------------------------------
// Net properties keyed by a pin (e16, e19's rule): `<part id>.<pin>` names the net that pin is on; `alias` is its name.

/**
 * Net name → the pins on it, sorted: Q0012's pin keys (`pinKeys`, F4): `<symbol uuid>.<pin>`, or
 * `<symbol uuid>.<pin>@<sheet path>` when the part is placed more than once (a repeated sheet's channels share uuids,
 * each on its own nets), so a key names one instance's net.
 */
function pinsByNet(project: Project): Map<string, string[]> {
  return pinKeys(computeNetlist(project)).pinsOfNet;
}
/** Every net a pin key may mean: its own net, or for a plain `<uuid>.<pin>` (written before keys named the instance) the net of each instance. */
function netsOfPinKey(project: Project): (key: string) => string[] {
  const netlist = computeNetlist(project);
  const keys = pinKeys(netlist);
  const plain = new Map<string, string[]>();
  for (const [k, net] of netlist.itemNets) {
    const parts = k.split("|");
    if (parts.length !== 3) continue;
    const pin = `${parts[1]}.${parts[2]}`;
    const l = plain.get(pin) ?? plain.set(pin, []).get(pin)!;
    if (!l.includes(net)) l.push(net);
  }
  return (key) => {
    const own = keys.netOfPin.get(key);
    return own !== undefined ? [own] : key.includes("@") ? [] : plain.get(key) ?? [];
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Writing

export interface SchematicFiles {
  /** `schematic.jsonl`, `kicad/<page>.kicad`, `history/YYYY-MM.jsonl`; `schematic.jsonl` last (a crash-safe writer writes it last). */
  files: Record<string, string>;
  /** Off-grid values rounded to 100 nm on the way out (KiCad would round them the same way). */
  rounded: number;
}

/**
 * A history batch's id (Q0011's shape, `<time to the second>Z-xxxx`): from its start time and a hash of its content
 * instead of random letters, so saving the same history again writes the same id (no diff); kept once read.
 */
export const batchId = (b: HistoryBatch, position = 0): string => {
  if (b.id) return b.id;
  const { batch: _n, id: _i, ...rest } = b;
  // Its place in the history too: two identical batches in one second are still two lines (Q0011: time + random).
  const h = parseInt(hash8(`${JSON.stringify(sortKeys(rest))}#${position}`), 16);
  let r = "";
  for (let i = 0, x = h; i < 4; i++, x = Math.floor(x / 36)) r += "0123456789abcdefghijklmnopqrstuvwxyz"[x % 36];
  return `${timeOrRaw(b.from)}-${r}`;
};
/** A batch's time to the second, or its text as it is when it isn't a time (old tests, hand-written history). */
const timeOrRaw = (at: string) => {
  try {
    return historySecond(at);
  } catch {
    return at;
  }
};
/** The month file a batch goes in; `0000-00.jsonl` when its time isn't one. */
const monthOf = (at: string) => {
  try {
    return historyMonthFile(at);
  } catch {
    return "0000-00.jsonl";
  }
};
/** A batch as a history line: Q0011's `at`, `by`, `changes`, then `to` (when not `at`) and `area`. */
export const historyLine = (b: HistoryBatch, position = 0): Record<string, unknown> => ({
  id: batchId(b, position), at: b.from, by: b.actor, changes: b.changes, ...(b.to !== b.from ? { to: b.to } : {}), ...(b.area ? { area: b.area } : {}),
});
const batchOf = (l: Record<string, unknown>): HistoryBatch => ({
  id: String(l.id), batch: 0, from: String(l.at), to: String(l.to ?? l.at), actor: l.by as Actor, changes: (l.changes as HistoryBatch["changes"]) ?? [], ...(l.area ? { area: l.area as "layout" | "files" } : {}),
});

/** `schematic.jsonl`'s spec for the shared writer (Q0011), kept with the other formats' in `@zhinu/kb` (the merge driver reads it there). */
export const SCHEMATIC_SPEC: JsonlSpec = SCHEMATIC_JSONL_SPEC;

/** Every line id of a project, page by page and array by array, as `writeSchematic` assigns them. */
interface IdPlan {
  arrays: Record<string, Partial<Record<Ordered, string[]>>>;
  symbols: Record<string, Record<string, string>>;
  prov: Record<string, string>;
}
function idPlan(project: Project): IdPlan {
  const files = Object.keys(project.sheets).sort();
  const pid = pageIds(files);
  const used = new Set<string>();
  const uniq = (id: string, page: string) => {
    let x = used.has(id) ? `${id}@${page}` : id;
    for (let i = 2; used.has(x); i++) x = `${id}@${page}~${i}`;
    used.add(x);
    return x;
  };
  const plan: IdPlan = { arrays: {}, symbols: {}, prov: {} };
  const uuids = new Set<string>();
  for (const file of files) {
    const doc = project.sheets[file]!;
    const page = pid[file]!;
    const ids: Partial<Record<Ordered, string[]>> = (plan.arrays[file] = {});
    const add = (arr: Ordered, uuid: string | undefined, content: string) => {
      if (uuid !== undefined) uuids.add(uuid);
      (ids[arr] ??= []).push(uniq(uuid ?? `~${content}`, page));
    };
    for (const s of doc.symbols) add("symbols", s.uuid, "");
    for (const w of doc.wires) add("wires", w.uuid, `w:${hash8(JSON.stringify(["wire", xy(w.a), xy(w.b)]))}`);
    for (const w of doc.buses) add("buses", w.uuid, `w:${hash8(JSON.stringify(["bus", xy(w.a), xy(w.b)]))}`);
    for (const e of doc.busEntries) add("busEntries", e.uuid, `e:${xy(e.at).join(":")}`);
    for (const j of doc.junctions) add("junctions", undefined, `j:${xy(j).join(":")}`);
    for (const n of doc.noConnects) add("noConnects", undefined, `nc:${xy(n).join(":")}`);
    for (const lb of doc.labels) add("labels", lb.uuid, `l:${hash8(JSON.stringify(labelLine(lb)))}`);
    for (const sh of doc.sheets) add("sheets", sh.uuid, "");
    for (const n of doc.notes) add("notes", undefined, `n:${hash8(JSON.stringify(noteLine(n)))}`);
    plan.symbols[file] = Object.fromEntries(Object.keys(doc.libSymbols).sort().map((id) => [id, uniq(`~sym:${id}`, page)]));
  }
  for (const id of Object.keys(project.provenance).sort()) if (!uuids.has(id)) plan.prov[id] = uniq(id, "prov");
  for (const c of project.schematicConflicts ?? []) used.add(String(c.id));
  return plan;
}

/**
 * Remember each KiCad page's object order in memory (`KicadSheetExtras.order`), once: a KiCad import (kicad-io calls
 * this) and a design read from v24 files, so every save writes the same order (no churn in `kicad/`) and an export
 * after reopening is byte for byte the export before. A page that has its order keeps it. Changes `project` in place.
 */
export function fillKicadOrder(project: Project): Project {
  let plan: IdPlan | undefined;
  for (const [file, doc] of Object.entries(project.sheets)) {
    if (!doc.kicad || doc.kicad.order) continue;
    plan ??= idPlan(project);
    doc.kicad.order = plan.arrays[file] as Record<string, string[]>;
  }
  return project;
}

export function writeSchematic(project: Project, history: readonly HistoryBatch[] = []): SchematicFiles {
  const files = Object.keys(project.sheets).sort();
  const pid = pageIds(files);
  const multi = files.length > 1;
  const rootPath = `/${project.sheets[project.rootFile]?.uuid ?? ""}`;
  const plan = idPlan(project);
  const lines: Line[] = [];
  const withProv = new Set<string>();
  const bindings = { ...(project.libraries?.bindings ?? {}) }, orderFor = project.libraries?.orderFor ?? {};
  let rounded = 0;
  const count = (...mm: number[]) => { for (const v of mm) if (!onIuGrid(v)) rounded++; };
  const out: Record<string, string> = {};

  for (const file of files) {
    const doc = project.sheets[file]!;
    const page = pid[file]!;
    const base = { ...(multi ? { page } : {}) };
    const next: Partial<Record<Ordered, number>> = {};
    const add = (arr: Ordered, uuid: string | undefined, _content: string, kind: string, body: Record<string, unknown>) => {
      const i = (next[arr] = (next[arr] ?? -1) + 1);
      const id = plan.arrays[file]![arr]![i]!;
      const l: Line = { id, kind, ...base, ...body };
      if (uuid !== undefined && !withProv.has(uuid) && project.provenance[uuid]) {
        l.prov = provLine(project.provenance[uuid]!);
        withProv.add(uuid);
      }
      lines.push(l);
    };
    for (const s of doc.symbols) {
      count(s.at.x, s.at.y, ...Object.values(s.fieldStyles).flatMap((f) => [f.at.x, f.at.y]));
      const power = (doc.libSymbols[s.libId]?.power ?? "none") !== "none";
      const b = bindings[s.uuid];
      delete bindings[s.uuid];
      add("symbols", s.uuid, "", power ? "power" : "part", { ...partLine(s, { rootPath, power }), ...(b ? bindingLine(b) : {}), ...(isEmpty(orderFor[s.uuid] ?? {}) ? {} : { orderFor: orderFor[s.uuid] }) });
    }
    const wireLike = (arr: "wires" | "buses", kind: string, w: Wire) => { count(w.a.x, w.a.y, w.b.x, w.b.y); add(arr, w.uuid, `w:${hash8(JSON.stringify([kind, xy(w.a), xy(w.b)]))}`, kind, { a: xy(w.a), b: xy(w.b) }); };
    for (const w of doc.wires) wireLike("wires", "wire", w);
    for (const w of doc.buses) wireLike("buses", "bus", w);
    for (const e of doc.busEntries) { count(e.at.x, e.at.y); add("busEntries", e.uuid, `e:${xy(e.at).join(":")}`, "bus-entry", { at: xy(e.at), size: xy(e.size) }); }
    for (const j of doc.junctions) { count(j.x, j.y); add("junctions", undefined, `j:${xy(j).join(":")}`, "junction", { at: xy(j) }); }
    for (const n of doc.noConnects) { count(n.x, n.y); add("noConnects", undefined, `nc:${xy(n).join(":")}`, "no-connect", { at: xy(n) }); }
    for (const lb of doc.labels) { count(lb.at.x, lb.at.y); add("labels", lb.uuid, `l:${hash8(JSON.stringify(labelLine(lb)))}`, LABEL_KIND[lb.kind], labelLine(lb)); }
    for (const s of doc.sheets) { count(s.at.x, s.at.y, s.size.x, s.size.y); add("sheets", s.uuid, "", "sheet", sheetLine(s)); }
    for (const n of doc.notes) add("notes", undefined, `n:${hash8(JSON.stringify(noteLine(n)))}`, n.kind === "text" ? "text" : "drawing", noteLine(n));
    for (const id of Object.keys(doc.libSymbols).sort()) {
      const { libId, ...rest } = doc.libSymbols[id]!;
      lines.push({ id: plan.symbols[file]![id]!, kind: "symbol", ...base, lib: libId, ...(sortKeys(rest) as object) });
    }
    if (doc.kicad) {
      const k = doc.kicad;
      // The page's object order as remembered in memory (`fillKicadOrder`: a KiCad import's, or the page's when it was
      // read from v24), so a KiCad export after reopening is byte for byte what it was; objects added later follow in id
      // order. Never recomputed here, so saves don't churn it and two people's edits don't both change it.
      out[`${KICAD_COPY_DIR}/${page}${KICAD_COPY_EXT}`] = kicadCopyText(page, file, k.order && isEmpty(k.order) ? { ...k, order: undefined } : k);
    }
  }
  // Provenance of things that aren't lines here (facts, groups, ink, …): kept until their own files carry it.
  // Knowledge nodes carry their own `prov` in knowledge.jsonl (e19, Qixi Q0012).
  const onKnowledgeLines = knowledgeIds(project);
  for (const id of Object.keys(project.provenance).sort()) {
    if (withProv.has(id) || onKnowledgeLines.has(id)) continue;
    lines.push({ id: plan.prov[id] ?? id, kind: "prov", prov: provLine(project.provenance[id]!) });
  }
  // Footprints the design carries (v31, D0556): millimetres as they are, as a library symbol's copy.
  for (const id of Object.keys(project.libraries?.footprints ?? {}).sort()) lines.push({ id: `~fp:${id}`, kind: "footprint", ...(sortKeys(project.libraries!.footprints![id]) as object) });
  // Open merge conflict records (Q0011): carried unchanged until someone decides them.
  for (const c of project.schematicConflicts ?? []) lines.push(c as Line);

  // Header.
  const header: Record<string, unknown> = { kind: SCHEMATIC_KIND, schemaVersion: project.schemaVersion, unit: SCHEMATIC_UNIT, name: project.name, root: project.rootFile };
  if (project.warnings.length) header.warnings = project.warnings;
  const pageProps = (doc: SheetDoc) => ({
    uuid: doc.uuid,
    ...(doc.paper.x !== 297 || doc.paper.y !== 210 ? { paper: xy(doc.paper) } : {}),
    ...(isEmpty(doc.busAliases) ? {} : { busAliases: sortKeys(doc.busAliases) }),
    ...(doc.pageOf !== undefined ? { pageOf: doc.pageOf } : {}),
    ...(doc.page !== undefined ? { page: doc.page } : {}),
    ...(doc.pageName !== undefined ? { pageName: doc.pageName } : {}),
  });
  if (multi) header.pages = files.map((f) => ({ id: pid[f], file: f, ...pageProps(project.sheets[f]!) }));
  else if (files.length) {
    const f = files[0]!;
    Object.assign(header, f === project.rootFile ? {} : { file: f }, pageProps(project.sheets[f]!));
  }
  if (!isEmpty(project.nets)) {
    const byNet = pinsByNet(project);
    const nets: Record<string, unknown> = {};
    const byName: Record<string, unknown> = {};
    for (const name of Object.keys(project.nets!).sort()) {
      const on = byNet.get(name) ?? [];
      // The pin it was keyed by while that pin is still on the net (a part joining doesn't move it); else the first.
      const kept = project.netAnchors?.[name];
      const pin = kept && on.includes(kept) && !(kept in nets) ? kept : on.find((p) => !(p in nets));
      const props = sortKeys(project.nets![name]) as Record<string, unknown>;
      if (pin) nets[pin] = { alias: name, ...props };
      else byName[name] = props;
    }
    if (!isEmpty(nets)) header.nets = nets;
    if (!isEmpty(byName)) header.netsByName = byName;
  }
  if (project.libraries) {
    const { stack, style } = project.libraries;
    header.libraries = sortKeys({ stack, ...(style ? { style } : {}) });
  }
  if (!isEmpty(bindings)) header.bindings = sortKeys(bindings);

  // History by month (union-merged, Q0011).
  const months = new Map<string, Record<string, unknown>[]>();
  for (const [i, b] of history.entries()) {
    const l = historyLine(b, i);
    const m = monthOf(b.from);
    (months.get(m) ?? months.set(m, []).get(m)!).push(l);
  }
  for (const [m, ls] of [...months].sort()) {
    const seen = new Set<string>();
    const uniq = ls.filter((l) => !seen.has(String(l.id)) && seen.add(String(l.id))).sort((a, b) => (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0));
    out[`${HISTORY_DIR}/${m}`] = `${uniq.map((l) => canonicalLine(l, HISTORY_SPEC)).join("\n")}\n`;
  }

  // `schematic.jsonl` last: a writer that writes in this order has every other file down before it (crash-safe).
  out[SCHEMATIC_FILE] = writeJsonl({ header, objects: lines }, SCHEMATIC_SPEC);
  return { files: out, rounded };
}

// ---------------------------------------------------------------------------------------------------------------------
// Reading

export class SchematicFormatError extends Error {}

/** The header of a schematic.jsonl text (line 1), or undefined when it isn't one. */
export function schematicHeader(text: string): Record<string, unknown> | undefined {
  const first = text.slice(0, text.indexOf("\n") < 0 ? undefined : text.indexOf("\n"));
  try {
    const h = JSON.parse(first) as Record<string, unknown>;
    return h && h.kind === SCHEMATIC_KIND ? h : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The project fields a schematic view's files hold (sheets, name, root, warnings, provenance, libraries, nets) and its
 * history, from `schematic.jsonl`, `kicad/*.kicad` and `history/*.jsonl` in `files`. The caller adds the rest
 * (knowledge, overlays, …) and validates.
 */
export function readSchematic(files: Record<string, string>, maxVersion: number): {
  fields: Pick<Project, "schemaVersion" | "name" | "rootFile" | "sheets" | "warnings" | "provenance"> & Partial<Pick<Project, "libraries" | "nets" | "netAnchors" | "schematicConflicts">>;
  history: HistoryBatch[];
} {
  const text = files[SCHEMATIC_FILE];
  if (text === undefined) throw new SchematicFormatError(`Missing file ${SCHEMATIC_FILE}`);
  const rows = text.split("\n").filter((l) => l.trim());
  const parse = (l: string, i: number) => {
    try {
      return JSON.parse(l) as Record<string, unknown>;
    } catch (e) {
      throw new SchematicFormatError(`${SCHEMATIC_FILE} line ${i + 1}: invalid JSON (${(e as Error).message})`);
    }
  };
  const header = parse(rows[0] ?? "", 0);
  if (header.kind !== SCHEMATIC_KIND) throw new SchematicFormatError(`${SCHEMATIC_FILE}: line 1 isn't a schematic header`);
  const version = Number(header.schemaVersion);
  if (version > maxVersion) throw new SchematicFormatError(`This schematic uses format v${version}; this Zhinü only reads up to v${maxVersion}. Please update Zhinü.`);
  if (header.unit !== SCHEMATIC_UNIT) throw new SchematicFormatError(`${SCHEMATIC_FILE}: unit "${String(header.unit)}" isn't one this Zhinü reads (${SCHEMATIC_UNIT})`);
  const root = String(header.root);
  const pages = (header.pages as Record<string, unknown>[] | undefined) ?? [{ id: undefined, file: header.file ?? root, ...header }];
  const pageOfId = new Map<string | undefined, string>();
  const copies = new Map<string, KicadSheetExtras>();
  const warnings: string[] = [...((header.warnings as string[]) ?? [])];
  const warn = (w: string) => {
    if (!warnings.includes(w)) warnings.push(w);
  };
  for (const [path, t] of Object.entries(files)) {
    if (!path.startsWith(`${KICAD_COPY_DIR}/`) || !path.endsWith(KICAD_COPY_EXT)) continue;
    try {
      copies.set(path.slice(KICAD_COPY_DIR.length + 1, -KICAD_COPY_EXT.length), parseKicadCopy(t).extras);
    } catch (e) {
      // An unreadable copy (a line merge left conflict markers in it) doesn't stop the cell opening: the page exports
      // from its model instead, and the next save writes a clean copy without the KiCad text.
      warn(`${path} couldn't be read (${(e as Error).message}); the page exports from Zhinü's model until it is re-imported from KiCad.`);
    }
  }
  const sheets: Record<string, SheetDoc> = {};
  const one = !header.pages;
  const ids = pageIds(pages.map((p) => String(p.file)));
  for (const p of pages) {
    const file = String(p.file);
    // As a key it would be what every object inherits from, not a page.
    if (file === "__proto__") throw new Error("The schematic has a page that can't be read");
    const id = one ? undefined : String(p.id);
    pageOfId.set(id, file);
    const copy = copies.get(one ? ids[file]! : String(p.id));
    sheets[file] = {
      file, uuid: String(p.uuid),
      libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], notes: [],
      paper: p.paper ? pt(p.paper) : { x: 297, y: 210 },
      busAliases: (p.busAliases as Record<string, string[]>) ?? {},
      ...(p.pageOf !== undefined ? { pageOf: String(p.pageOf) } : {}),
      ...(p.page !== undefined ? { page: Number(p.page) } : {}),
      ...(p.pageName !== undefined ? { pageName: String(p.pageName) } : {}),
      ...(copy ? { kicad: copy } : {}),
    };
  }
  const rootPath = `/${sheets[root]?.uuid ?? ""}`;
  // The page a line goes on when its `page` is missing or unknown (two branches merged, one with a page more): the root
  // page, said in the warnings; the cell still opens.
  const rootFile = sheets[root] ? root : Object.keys(sheets)[0]!;
  const onePage = one ? ids[String(pages[0]!.file)] : undefined;
  const strayed = new Map<string, number>();
  const conflicts: Record<string, unknown>[] = [];
  const provenance: Record<string, Provenance> = {};
  const bindings: Record<string, PartBinding> = { ...((header.bindings as Record<string, PartBinding>) ?? {}) };
  const footprints: Record<string, PartFootprint> = {}, orderFor: NonNullable<DesignLibraries["orderFor"]> = {};
  const lineIds: Record<string, Partial<Record<Ordered, string[]>>> = {};
  const strip = (id: string, page: string | undefined) => {
    const at = id.indexOf("@");
    const p = page ?? onePage;
    return at >= 0 && p !== undefined && id.slice(at + 1).replace(/~\d+$/, "") === p ? id.slice(0, at) : id;
  };
  for (let i = 1; i < rows.length; i++) {
    const l = parse(rows[i]!, i);
    const id = String(l.id), kind = String(l.kind);
    if (kind === "conflict") {
      // A merge's open conflict record (Q0011): the object holds ours until decided; the record is carried unchanged.
      conflicts.push(l);
      continue;
    }
    if (kind === "prov") {
      provenance[strip(id, "prov")] = provOf(l.prov as Record<string, unknown>);
      continue;
    }
    if (kind === "footprint") {
      const { id: _i, kind: _k, ...fp } = l;
      footprints[id.slice("~fp:".length)] = fp as unknown as PartFootprint;
      continue;
    }
    let file = pageOfId.get(l.page === undefined ? undefined : String(l.page));
    if (file === undefined || !sheets[file]) {
      if (!(one && l.page !== undefined && String(l.page) === onePage)) strayed.set(String(l.page ?? "(none)"), (strayed.get(String(l.page ?? "(none)")) ?? 0) + 1);
      file = rootFile;
    }
    const doc = sheets[file]!;
    const uuid = id.startsWith("~") ? undefined : strip(id, l.page as string | undefined);
    if (uuid !== undefined && l.prov && !provenance[uuid]) provenance[uuid] = provOf(l.prov as Record<string, unknown>);
    const seen = (arr: Ordered) => ((lineIds[file!] ??= {})[arr] ??= []).push(id);
    switch (kind) {
      case "part": case "power": {
        doc.symbols.push(partOf(uuid!, l, rootPath));
        const b = bindingOf(l);
        if (b) bindings[uuid!] = b;
        if (l.orderFor) orderFor[uuid!] = l.orderFor as (typeof orderFor)[string];
        seen("symbols");
        break;
      }
      case "wire": case "bus": doc[kind === "wire" ? "wires" : "buses"].push({ ...(uuid ? { uuid } : {}), a: pt(l.a), b: pt(l.b) }); seen(kind === "wire" ? "wires" : "buses"); break;
      case "bus-entry": doc.busEntries.push({ ...(uuid ? { uuid } : {}), at: pt(l.at), size: pt(l.size) }); seen("busEntries"); break;
      case "junction": doc.junctions.push(pt(l.at)); seen("junctions"); break;
      case "no-connect": doc.noConnects.push(pt(l.at)); seen("noConnects"); break;
      case "label": case "global-label": case "hier-label":
        doc.labels.push({ ...(uuid ? { uuid } : {}), kind: LABEL_OF[kind]!, text: String(l.text), at: pt(l.at), angle: Number(l.angle ?? 0), size: l.size !== undefined ? fromIU(Number(l.size)) : TEXT_SIZE, ...(l.shape !== undefined ? { shape: String(l.shape) } : {}) });
        seen("labels");
        break;
      case "sheet": doc.sheets.push(sheetOf(uuid!, l)); seen("sheets"); break;
      case "text": case "drawing": doc.notes.push(noteOf(kind, l)); seen("notes"); break;
      case "symbol": {
        const { id: _i, kind: _k, page: _p, lib, ...rest } = l;
        doc.libSymbols[String(lib)] = { libId: String(lib), ...rest } as LibSymbol;
        break;
      }
      default:
        throw new SchematicFormatError(`${SCHEMATIC_FILE} line ${i + 1}: unknown kind "${kind}"`);
    }
  }
  // Arrays in the KiCad file's order where the copy remembers it, then by id (the file's order).
  for (const [file, doc] of Object.entries(sheets)) {
    const order = doc.kicad?.order ?? {};
    for (const arr of ORDERED) {
      const got = lineIds[file]?.[arr];
      if (!got || got.length < 2) continue;
      const rank = new Map((order[arr] ?? []).map((id, i) => [id, i]));
      const idx = got.map((id, i) => ({ id, i, r: rank.get(id) ?? Infinity }));
      idx.sort((a, b) => a.r - b.r || (a.r === Infinity ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : 0));
      const src = doc[arr] as unknown[];
      (doc as Record<string, unknown>)[arr] = idx.map((x) => src[x.i]);
    }
  }
  for (const doc of Object.values(sheets)) doc.libSymbols = sortKeys(doc.libSymbols) as SheetDoc["libSymbols"];
  for (const [p, n] of strayed) warn(`${SCHEMATIC_FILE}: ${n} line(s) on page "${p}", which the header doesn't list (a merge?); shown on page ${rootFile}.`);

  const libs = header.libraries as { stack: never; style?: never } | undefined;
  const fields = {
    schemaVersion: version as Project["schemaVersion"],
    name: String(header.name),
    rootFile: root,
    sheets,
    warnings,
    provenance: sortKeys(provenance) as Record<string, Provenance>,
    ...(conflicts.length ? { schematicConflicts: conflicts } : {}),
    ...(libs || !isEmpty(bindings) || !isEmpty(footprints) || !isEmpty(orderFor) ? { libraries: { stack: libs?.stack ?? [{ library: "generic", policy: "prefer" }], bindings: sortKeys(bindings), ...(libs?.style ? { style: libs.style } : {}), ...(isEmpty(footprints) ? {} : { footprints: sortKeys(footprints) }), ...(isEmpty(orderFor) ? {} : { orderFor: sortKeys(orderFor) }) } } : {}),
  } as ReturnType<typeof readSchematic>["fields"];

  // Net properties: each pin key → the net that pin is on now (its alias when the pin is gone or ambiguous).
  const nets = header.nets as Record<string, Record<string, unknown>> | undefined;
  const byName = header.netsByName as Record<string, Record<string, unknown>> | undefined;
  if (!isEmpty(nets) || !isEmpty(byName)) {
    const out: Record<string, unknown> = {};
    const anchors: Record<string, string> = {};
    // Two keys landing on one net (two branches' nets joined by a wire, or a name kept by name too): the first (by key)
    // is kept and the other's properties are written into the warnings, never dropped silently (e16 / e19: a merge of
    // nets is for a person to look at).
    const put = (name: string, props: Record<string, unknown>, from: string) => {
      if (out[name] === undefined) out[name] = props;
      else if (JSON.stringify(sortKeys(out[name])) !== JSON.stringify(sortKeys(props))) warn(`Net ${name}: two sets of net properties now on one net (a merge or a new connection); kept the first, the other (${from}) was ${JSON.stringify(sortKeys(props))}.`);
    };
    if (!isEmpty(nets)) {
      const netsOf = netsOfPinKey({ ...fields, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {} } as Project);
      for (const pin of Object.keys(nets!).sort()) {
        const { alias, ...props } = nets![pin]!;
        // The net the pin is on now; its alias when the pin is gone (deleted part) or on several nets (a sheet used
        // twice) and one of them has that name.
        const cands = netsOf(pin);
        const name = cands.includes(String(alias)) || !cands.length ? String(alias) : cands[0]!;
        put(name, props, `keyed by pin ${pin}`);
        if (cands.length) anchors[name] ??= pin;
      }
    }
    for (const [name, props] of Object.entries(byName ?? {}).sort()) put(name, props, "kept by name");
    fields.nets = sortKeys(out) as Project["nets"];
    if (!isEmpty(anchors)) fields.netAnchors = sortKeys(anchors) as Record<string, string>;
  }

  // History: every month file, union by id, in time order; numbered for display.
  const months = Object.keys(files).filter((p) => /^history\/\d{4}-\d{2}\.jsonl$/.test(p)).sort();
  const batches = readHistory(months.map((p) => files[p]!)).entries.map((e) => batchOf(e));
  batches.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : a.id! < b.id! ? -1 : a.id! > b.id! ? 1 : 0));
  return { fields, history: batches.map((b, i) => ({ ...b, batch: i + 1 })) };
}
