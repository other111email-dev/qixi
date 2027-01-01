/**
 * The whole BOM of a cell (Qixi Q0115, batch 54): everything a product is made of, through assemblies, boards and
 * parts, for every variant. Ben, 2026-12-27: "look at top level bom, which can explode and contain everything including
 * variants (so tree structure)".
 *
 * - `wholeBom` walks the cells once per config they are used in and returns a graph, not the unfolded tree: a motor
 *   unit placed forty times is there once. The host gives it each cell's facts (`BomCell`), read from the files;
 * - `childRows` unfolds one level of it, for one variant or several side by side;
 * - buy-list.ts adds it up.
 *
 * **Right, or said.** What can't be worked out is said and never guessed: `BomPart.problem`, `BomLine.unsure`, what is
 * `missing` from a node or not known of a part (buy-list.ts puts them into its answer, which is then not complete), and
 * `WholeBom.alike`. whole-bom-random.test.ts holds the numbers against a count of made-up products that knows none of
 * this code.
 *
 * A part drawn in the schematic and placed in the assembly is one part. Which is which is worked out once, on the cell
 * as drawn (its ties, then the cell both name), and holds in every config; a config that changes the one and not the
 * other is said. Portable (D0019): no DOM, no Node.
 */
import type { AddedLine } from "./bom-lines.ts";
import { givesNumber, numberOf, plainRating, ratingsOf, shopNumber, shopNumbers } from "./bought-as.ts";
import { applyRow, AS_DRAWN, type CellRowsTable, ownConfig, pickRow, rowChoices } from "./cell-table.ts";
import { parseValue } from "./debug-sim.ts";
import { configTree } from "./config-bom.ts";
import { computeNetlist, sheetInstances } from "./connectivity.ts";
import { strNumCmp } from "./erc.ts";
import { partDoubt } from "./order-doubt.ts";
import type { Project } from "./model.ts";
import { KIND_LABEL, kindOf } from "./part-kind.ts";
import { MANUFACTURER_FIELDS } from "./parts.ts";
import { ITEM_FIELD, placedCellOf } from "./system.ts";

/** One maker's part that may be used: the first of a part's list is the preferred one. */
export interface ApprovedPart {
  maker: string;
  mpn: string;
  note?: string;
}

/** What a library or a cell's README says about buying it. */
export interface BomSourcing {
  /** The part's name, when the library has a better one than the drawing. */
  name?: string;
  approved: ApprovedPart[];
}

/** Something placed in a cell's assembly. */
export interface BomInstance {
  id: string;
  name: string;
  cell: string;
  /** It comes inside the bought part (Niulang 0229): never bought, also when it is drawn. */
  supplied?: boolean;
}

/** A program of a cell: the designator it runs on, and when it was built (absent: it hasn't been). */
export interface BomProgram {
  name: string;
  title: string;
  runsOn?: string;
  target?: string;
  builtAt?: string;
}

/** What the walk needs to know of one cell; the host reads it (packages/server/src/whole-bom-host.ts). */
export interface BomCell {
  id: string;
  title: string;
  /** The cell's own part number. */
  partNumber?: string;
  /** A library's part: bought, whatever is modelled inside it. */
  library?: boolean;
  /** It has a layout: a board to have made. */
  board?: boolean;
  /** It has shapes of its own (a feature tree). */
  modelled?: boolean;
  /** Its own bodies placed in its assembly (Niulang 0229); absent: they aren't placed. */
  own?: { id: string; name: string }[];
  /** How it is made, in words, when that is set (Niulang 0250). */
  how?: string;
  sourcing?: BomSourcing;
  configs?: CellRowsTable;
  drawing?: Project;
  /** The placed library cell of a symbol (its uuid) as a config binds it. */
  bound?: (project: Project, uuid: string) => ({ id: string; params?: string } & BomSourcing) | undefined;
  /** Its assembly's parts, without the cell's own bodies. */
  instances?: BomInstance[];
  /** Which part of the drawing is which of the assembly (`views/breadboard/place.json`). */
  ties?: Record<string, string>;
  /** It is wired up on a breadboard. */
  breadboard?: boolean;
  programs?: BomProgram[];
  /** Anything of it that couldn't be read, or that isn't counted, in words. */
  problems?: string[];
  /** Its schematic, assembly or layout is there and can't be read: it has something in it, and what isn't known. */
  unread?: boolean;
}

/** A cell by what a symbol or an instance names it: its id, or an old folder path. */
export type BomCells = ((ref: string) => BomCell | undefined) & {
  /** The cell a Design field means by its name, as the layout takes it too: its id, or why that can't be told (two have it). */
  named?: (name: string) => string | { why: string } | undefined;
};

export type BomPartKind = "board" | "unit" | "part" | "make" | "program";

export interface BomPart {
  id: string;
  kind: BomPartKind;
  name: string;
  /** Qixi's own part number, which stays whichever maker is chosen. */
  partNumber?: string;
  value?: string;
  footprint?: string;
  /** The cell it is, and the config it is built as. */
  cell?: string;
  config?: string;
  /** What is in it: a key of `WholeBom.nodes`. */
  node?: string;
  approved: ApprovedPart[];
  /** Placed in a drawing somewhere: electronics, else hardware. */
  electric?: boolean;
  /** To make: the process, when it is set. */
  how?: string;
  /** A drawing with no layout yet. */
  drawnOnly?: boolean;
  /** A program: what it runs on, and when it was built. */
  runsOn?: string;
  builtAt?: string;
  target?: string;
  /** Why it, or what is inside it, can't be worked out. */
  problem?: string;
  /** What isn't known of it: a list with it in isn't complete. */
  missing?: string[];
  /** Lines added by hand that are this part (bom-lines.ts): the cell each is in, and its id there. */
  added?: { cell: string; id: string }[];
  version?: string;
  link?: string;
  note?: string;
  /** Somebody said that it is bought, or made; and whether that can be said of it (it is a cell of a project). */
  got?: "buy" | "make";
  correctable?: true;
}

/** Equal parts placed in one cell. */
export interface BomLine {
  refs: string[];
  part: string;
  /** Its place stays empty in this config. */
  dnp?: true;
  /** Why its number can't be worked out: it is never added up. */
  unsure?: string;
  /** Placed only in the cell's assembly: it isn't soldered on, so it isn't part of an assembled board. */
  loose?: true;
  /** What to check about it, in words: its number, or which part it is. Also in the node's `notes`. */
  check?: string[];
  /** How many, when that isn't one for each of `refs`: a line added by hand. */
  count?: number;
}

/** How many of a line are placed in one of what holds it. */
export const countOf = (l: BomLine): number => l.count ?? l.refs.length;

/** A cell as one config builds it. */
export interface BomNode {
  cell: string;
  config?: string;
  part: string;
  lines: BomLine[];
  /** What isn't on the list, or couldn't be read: a list with it in isn't complete. */
  missing?: string[];
  /** Said about it; the numbers hold. */
  notes?: string[];
  /** Sources that are there for the simulation alone and feed something real, and nobody has said what powers it: also in `missing`. */
  power?: { sources: string[]; feeds: string[] };
}

export interface BomVariant {
  name: string;
  title?: string;
  partNumber?: string;
  basedOn?: string;
  depth: number;
  /** The part the variant is: the top line. */
  part: string;
}

export interface WholeBom {
  schemaVersion: 1;
  cell: string;
  title: string;
  /** The top cell's Build configs; As drawn when it has none. */
  variants: BomVariant[];
  parts: Record<string, BomPart>;
  nodes: Record<string, BomNode>;
  /** Parts that look alike and may be one, kept apart; or one part that may be two. Said. */
  alike: { parts: string[]; why: string }[];
}

const field = (f: Record<string, string>, names: readonly string[]): string => {
  for (const n of names) {
    const k = n in f ? n : Object.keys(f).find((x) => x.toLowerCase() === n.toLowerCase());
    const v = k === undefined ? "" : f[k]!.trim();
    if (v && v !== "~") return v;
  }
  return "";
};
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** A drawn part's name: its kind and value ("Resistor 10k", "Arduino UNO R3"). */
function drawnName(libId: string, prefix: string, value: string): string {
  const symbol = libId.split(":").pop() ?? libId, kind = kindOf({ libId, reference: prefix });
  const words = (value && value !== "~" ? value : symbol).replace(/_/g, " ").trim();
  if (/Potentiometer/i.test(symbol)) return `Potentiometer ${words}`;
  if (!kind || kind === "ic" || kind === "power" || words.toLowerCase().includes(KIND_LABEL[kind].toLowerCase())) return words;
  return /^[A-Z][A-Za-z]*[A-Z]*\d{2,}/.test(words) && kind === "transistor" ? words : `${capital(KIND_LABEL[kind])} ${words}`;
}

/** Something placed, before the same parts are found. */
interface Placed {
  /** Its name in the tree: a designator, or the assembly's name for it. */
  ref: string;
  fitted: boolean;
  drawn: boolean;
  /** The cell it is, as named; `config`: its own. */
  cell?: string;
  config?: string;
  params?: string;
  name: string;
  value: string;
  /** What it is rated for: 22uF for 10V isn't 22uF for 50V. */
  ratings?: Record<string, string>;
  /** Its kind, else the letters of its designator: a 1 Ω resistor isn't a 1 µH inductor with the value "1". */
  what: string;
  /** Its symbol's name. */
  symbol: string;
  footprint: string;
  approved: ApprovedPart[];
  /** The number is written on the symbol itself: it says what is bought, whatever its cell says. */
  numbered?: boolean;
  electric: boolean;
  supplied?: boolean;
  /** The cell's own shapes, in words. */
  own?: string;
  unsure?: string;
  /** What to check about it, in words. */
  check?: string[];
  /** Its numbers at shops, when no maker's number is known: 22k by LCSC C22 isn't 22k by C33. */
  shops?: string[];
  /** Another part than the cell or library part it links, in words ("In v, Value 10k → 22k"): the numbers those have aren't its own. `linked`: a library part had some. */
  unlike?: { why: string; linked: boolean; said: boolean };
  /** Numbers left out, in words: said when it has none in the end. */
  left?: string;
}
/** What isn't fitted isn't bought: there is nothing to check about it. */
const note = (x: Placed, notes: string[] | undefined, text: string) => {
  if (!x.fitted) return;
  notes?.push(text);
  if (!x.check?.includes(text)) (x.check ??= []).push(text);
};

const upper = (s: string) => s.trim().toLowerCase();
const sameMaker = (a: ApprovedPart, b: ApprovedPart) => a.mpn === b.mpn && (!a.maker || !b.maker || a.maker.toLowerCase() === b.maker.toLowerCase());
/** Lists of approved parts as one, each part once; the first one's maker is filled in when only a later one names it. */
function oneList(...lists: (readonly ApprovedPart[])[]): ApprovedPart[] {
  const out: ApprovedPart[] = [];
  for (const a of lists.flat()) {
    const i = out.findIndex((x) => sameMaker(x, a));
    if (i < 0) out.push(a);
    else out[i] = { ...a, ...out[i], maker: out[i]!.maker || a.maker };
  }
  return out;
}
/** The number on the symbol, with what its library or cell approves beside it, when that has this number too: else it is another part. */
const withApproved = (own: readonly ApprovedPart[], cell: readonly ApprovedPart[]): ApprovedPart[] =>
  !own.length ? [...cell] : cell.some((a) => own.some((o) => plain(o.mpn) === plain(a.mpn))) ? oneList(own, cell) : [...own];

const plain = (mpn: string) => mpn.toUpperCase().replace(/[^A-Z0-9]/g, "");
const PREFIXES: [number, string][] = [[1e9, "G"], [1e6, "M"], [1e3, "k"], [1, ""], [1e-3, "m"], [1e-6, "u"], [1e-9, "n"], [1e-12, "p"]];
/** A value as it is compared: 10k, 10K, 10 kΩ and 10000 are one resistor; anything else is its text. */
export function plainValue(what: string, value: string): string {
  const text = value.trim().replace(/\s+/g, " ").replace(/μ/g, "µ");
  if (!["resistor", "capacitor", "inductor"].includes(what) || /\df$/.test(text)) return text;
  const n = parseValue(text);
  if (n === undefined) return text;
  const [by, letter] = PREFIXES.find(([x]) => Math.abs(n) >= x * 0.999999) ?? [1e-12, "p"];
  return `${Number((n / by).toPrecision(9))}${letter}`;
}

/** Symbols that only feed a simulation: nothing one could buy. */
const isSimOnly = (libId: string) => /^Simulation_SPICE:/i.test(libId);

/** Ground, by the names it goes by: a source feeds what hangs on its other end. */
const isGround = (net: string) => /(^|\/)(0|[adps]?gnd\w*|earth|chassis)$/i.test(net);
/** A source that is a signal, not a supply: a sine, pulses, noise. */
const isSignal = (symbol: string, value: string) => /(SIN|PULSE|PWL|EXP|SFFM|NOISE|RANDOM)|^[VI]AM$/i.test(symbol) || /^\s*(sin|pulse|pwl|exp|sffm|am|trnoise|ac)\b/i.test(value);

/** The nets of a drawing: no variant wires it another way, so they are worked out once. Undefined: they can't be. */
interface Wired { byRef: Map<string, string[]>; byNet: Map<string, string[]> }
const wired = new WeakMap<Project, Wired | "unknown">();
/** The designators a source feeds, also through others of the simulation (a current meter); undefined: not known. */
function fedBy(p: Project, ref: string, simulated: ReadonlySet<string>): Set<string> | undefined {
  let w = wired.get(p);
  if (!w) {
    try {
      const byRef = new Map<string, string[]>(), byNet = new Map<string, string[]>();
      for (const n of computeNetlist(p).nets) {
        if (isGround(n.name)) continue;
        byNet.set(n.name, n.nodes.map((x) => x.ref));
        for (const x of n.nodes) byRef.set(x.ref, [...(byRef.get(x.ref) ?? []), n.name]);
      }
      w = { byRef, byNet };
    } catch {
      w = "unknown";
    }
    wired.set(p, w);
  }
  if (w === "unknown" || !/[0-9]$/.test(ref)) return undefined;
  const { byRef, byNet } = w, out = new Set<string>(), seen = new Set<string>(), next = [ref];
  for (let at = next.pop(); at !== undefined; at = next.pop()) {
    for (const n of byRef.get(at) ?? []) {
      if (seen.has(n)) continue;
      seen.add(n);
      for (const r of byNet.get(n)!) if (simulated.has(r)) next.push(r); else out.add(r);
    }
  }
  return out;
}

/** One side of a cell in one config: its schematic, or its assembly. By a key that is the same in every config. */
interface Side {
  placed: Map<string, Placed>;
  /** Keys that are there and not bought: kept out of the bill of materials, or a source of the simulation. */
  out: Map<string, string>;
  sources: Map<string, { word: string; ref: string; signal: boolean; feeds: string[] }>;
}

function* drawnParts(c: BomCell, config: string | undefined, cellOf: BomCells, notes?: string[], missing?: string[]): Generator<void, Side> {
  const side: Side = { placed: new Map(), out: new Map(), sources: new Map() };
  if (!c.drawing) return side;
  const r = config === undefined ? undefined : applyRow(c.drawing, c.configs, config, { cellOf: (ref) => {
    const c = cellOf(ref)?.id, named = c === undefined ? cellOf.named?.(ref) : undefined;
    return c ?? (typeof named === "string" ? named : undefined);
  } });
  yield;
  let done = 0;
  const p = r?.project ?? c.drawing;
  if (r) {
    missing?.push(...r.clashes);
    notes?.push(...r.warnings.filter((w) => !r.clashes.includes(w)), ...r.standing.map((x) => `In ${config}, ${x}.`));
  }
  const asDrawn = new Map(r ? Object.values(c.drawing.sheets).flatMap((d) => d.symbols.map((s) => [s.uuid, s] as const)) : []);
  type One = { s: Project["sheets"][string]["symbols"][number]; lib: Project["sheets"][string]["libSymbols"][string] | undefined; ref: string; key: string };
  // Symbols of one part: the units of one designator. A unit that is there twice is a second part with the same designator.
  const parts = new Map<string, One[][]>();
  let nameless = 0;
  const keys = new Set<string>();
  for (const inst of sheetInstances(p)) {
    const doc = p.sheets[inst.file];
    // By their ids, not as the file has them: which of two "R?" is the second one mustn't change with the file.
    for (const s of [...(doc?.symbols ?? [])].sort((a, b) => a.unit - b.unit || byText(a.uuid, b.uuid) || byText(JSON.stringify([a.libId, a.dnp, a.inBom, a.fields]), JSON.stringify([b.libId, b.dnp, b.inBom, b.fields])))) {
      if (++done % 500 === 0) yield;
      const own = s.annotations.find((a) => a.path === inst.path)?.reference || s.fields["Reference"] || "";
      const lib = doc!.libSymbols[s.libId];
      if (own.startsWith("#") || (lib?.power && lib.power !== "none")) continue;
      const numbered = /[0-9]$/.test(own), ref = numbered ? own : `${own.replace(/\?+$/, "") || kindOf({ libId: s.libId, reference: "" })?.[0]?.toUpperCase() || "Part"}?`;
      const at = numbered ? ref : `${ref} ${s.libId} ${s.fields["Value"] ?? ""} ${inst.path}`;
      const of = parts.get(at) ?? [];
      const free = of.find((units) => units[0]!.s.libId === s.libId && !units.some((u) => u.s.unit === s.unit));
      const one: One = { s, lib, ref, key: "" };
      if (free) free.push(one);
      else {
        if (!numbered && s.inBom) nameless++;
        one.key = numbered && !of.length ? ref : `${inst.path} ${s.uuid}`;
        // Two symbols with one id in a damaged file are still two.
        for (let n = 2; keys.has(one.key); n++) one.key = `${inst.path} ${s.uuid} ${n}`;
        keys.add(one.key);
        of.push([one]);
      }
      parts.set(at, of);
    }
  }
  const doubled = [...parts].filter(([at, of]) => of.length > 1 && /[0-9]$/.test(at) && of.filter((u) => u.some((x) => x.s.inBom)).length > 1).map(([at, of]) => `${at} (${of.length} parts)`);
  if (nameless) notes?.push(`${nameless} ${nameless === 1 ? "part" : "parts"} in ${c.title} ${nameless === 1 ? "has" : "have"} no designator yet: each is counted once.`);
  if (doubled.length) notes?.push(`One designator for several parts in ${c.title}, each counted: ${doubled.join(", ")}.`);
  const names = new Map<string, number>();
  for (const units of [...parts.values()].flat()) {
    if (++done % 500 === 0) yield;
    const { ref: name, key, s } = units[0]!, n = (names.get(name) ?? 0) + 1;
    names.set(name, n);
    const ref = n > 1 ? `${name} (${n})` : name;
    // What any unit says counts for the part.
    const get = (fields: readonly string[]) => units.map((u) => field(u.s.fields, fields)).find(Boolean) ?? "";
    const value = get(["Value"]), linked = units.map((u) => c.bound?.(p, u.s.uuid)).find(Boolean);
    if (units.every((u) => !u.s.inBom)) {
      side.out.set(key, ref);
      continue;
    }
    if (isSimOnly(s.libId) || linked?.id === "") {
      side.out.set(key, ref);
      if (!s.dnp) side.sources.set(key, { word: `${ref}${value ? ` (${value})` : ""}`, ref: name, signal: isSignal(s.libId.split(":").pop()!, `${s.fields["Sim.Type"] ?? ""} ${value}`), feeds: [] });
      continue;
    }
    // A part the config changes is ordered as the one rule says (bought-as.ts): only a number that is sure counts here.
    const is = r?.parts.get(name)?.is, sureOf = (kind: string) => is!.numbers.find((x) => x.kind === kind && x.state === "valid")?.value ?? "";
    const mpnOf = (of: readonly (Record<string, string> | undefined)[]) => {
      const all: Record<string, string> = {};
      for (const f of of) for (const [k, x] of Object.entries(f ?? {})) if (x.trim() && !(k in all)) all[k] = x;
      return numberOf(all, "mpn") ?? "";
    };
    const mpn = is ? sureOf("mpn") : mpnOf(units.map((u) => u.s.fields)), maker = is ? sureOf("maker") : get(MANUFACTURER_FIELDS), link = units.map((u) => placedCellOf(u.s.fields)).find(Boolean) ?? "", itemField = get([ITEM_FIELD]), design = itemField || !link || cellOf(link) ? link : cellOf.named?.(link), item = itemField || (typeof design === "string" ? design : ""), prefix = name.replace(/[0-9?]+$/, ""), mechanical = /^Mechanical:/i.test(s.libId);
    // Another value with the drawn part's number: which of the two is meant isn't known, so it has no number here.
    const kept = !mpn && is?.numbers.some((x) => x.state === "unsure") ? is.say : undefined;
    if (design && typeof design !== "string") missing?.push(`${ref}: ${design.why}`);
    const check: string[] = [], fitted = !units.some((u) => u.s.dnp), tell = (text: string) => void (fitted && (notes?.push(text), check.push(text)));
    // A field called Design is common in KiCad, for the designer or the product: only one that is clearly a link to a cell is said to lead nowhere.
    if (design === undefined && !mpn && units.some((u) => linksCell(u.s.libId, u.s.fields["Value"] ?? "", link))) tell(`${ref}${config === undefined ? "" : ` in ${config}`}: its Design field names ${link}, and no cell here is called that (renamed or deleted?). Counted as one part, whatever was in it.`);
    if (kept) tell(`${ref} in ${config}: ${kept}. Counted by its value, without that number.`);
    // A number the config itself has, for another part than the one there now.
    else if (is?.say && mpn && is.numbers.some((x) => x.state === "out" && x.by !== undefined)) tell(`${ref} in ${config}: ${is.say}.`);
    // The drawing's number was given for another value, and nobody has checked it since (D0557).
    const doubt = units.map((u) => partDoubt(p, u.s, ref)).find(Boolean);
    if (doubt) tell(`${config === undefined ? "" : `In ${config}: `}${doubt.text}`);
    // The node's notes have these once for all such parts (applyRow).
    if (fitted && is?.agents) check.push(`${ref} in ${config}: its number was ${is.agents.join(" and ")}, and no person has checked it yet.`);
    if (fitted && is?.unmarked) check.push(`${ref} in ${config}: the config doesn't say which part its number was given for.`);
    // What a drawing links, a cell or a library part, is the drawn part: its numbers don't count once the config has another value, rating or number there.
    const drawnMpn = mpnOf(units.map((u) => asDrawn.get(u.s.uuid)?.fields)), other = !!is && is.identity.place !== null;
    const stays = !!linked && !!r && units.every((u) => p.libraries?.bindings?.[u.s.uuid] === c.drawing!.libraries?.bindings?.[u.s.uuid]);
    const renumbered = !other && mpn !== drawnMpn && (!!mpn || !!kept || is?.sure === false || !!drawnMpn), unlike = !!is && (is.since.length > 0 || !!kept || renumbered);
    const bound = unlike || (stays && other) ? undefined : linked;
    const own: ApprovedPart[] = mpn ? [{ mpn, maker }] : [];
    const shops = mpn ? [] : is ? is.numbers.filter((x) => x.state === "valid" && x.kind !== "mpn" && givesNumber(x.field, x.value)).map((x) => shopNumber(x.kind, x.value)).sort() : shopNumbers(Object.assign({}, ...units.map((u) => u.s.fields).reverse()));
    const partConfig = r?.partConfigs[name];
    side.placed.set(key, {
      ref, fitted, drawn: true, value, ...ratingsOf(Object.assign({}, ...units.map((u) => u.s.fields).reverse())), footprint: get(["Footprint"]), what: kindOf({ libId: s.libId, reference: prefix }) ?? prefix, symbol: s.libId.split(":").pop() ?? s.libId,
      ...(item ? { cell: item } : bound && bound.id ? { cell: bound.id } : {}), ...(bound?.params ? { params: bound.params } : {}), ...(partConfig ? { config: partConfig } : {}),
      name: bound?.name ?? drawnName(s.libId, prefix, value), approved: withApproved(own, bound?.approved ?? []), ...(own.length ? { numbered: true } : {}), electric: !mechanical, ...(check.length ? { check } : {}), ...(shops.length ? { shops } : {}),
      ...(unlike ? { unlike: { why: `${ref} in ${config}: ${is!.since.join(", ") || "its number is another one"}`, linked: !!linked?.approved.length, said: !!kept } } : {}),
      ...(is?.say && is.numbers.some((x) => x.state === "out") && !kept ? { left: `${ref} in ${config}: ${is.say}.` } : {}),
    });
  }
  if (side.sources.size) {
    yield;
    const real = new Set([...side.placed.values()].filter((x) => x.fitted && x.electric).map((x) => x.ref));
    const simulated = new Set([...side.sources.values()].map((s) => s.ref));
    // What is only in the way of the current: "What powers the servo?", not "What powers the 1 Ω resistor?".
    const series = new Set([...side.placed.values()].filter((x) => ["resistor", "inductor", "diode", "fuse", "switch"].includes(x.what)).map((x) => x.ref));
    for (const [key, s] of side.sources) {
      const fed = fedBy(c.drawing, s.ref, simulated);
      s.feeds = [...(fed ?? [])].filter((x) => real.has(x));
      if (s.feeds.length && s.feeds.every((x) => series.has(x))) {
        const behind = [...(fedBy(c.drawing, s.ref, new Set([...simulated, ...series])) ?? [])].filter((x) => real.has(x));
        if (behind.length) s.feeds = behind;
      }
      // It feeds nothing real. When what it feeds isn't known, it is said without a name rather than not at all.
      if (fed && !s.feeds.length) side.sources.delete(key);
    }
  }
  return side;
}

/** The assembly's parts as a config builds them: the same rules as the 3D view (Niulang's assembly.get with a config). */
function assemblyParts(c: BomCell, config: string | undefined, cellOf: (ref: string) => BomCell | undefined): Side {
  const t = c.configs, r = t && config !== undefined ? pickRow(t, config) : undefined;
  const choices = t && r ? rowChoices(t, r) : undefined;
  const side: Side = { placed: new Map(), out: new Map(), sources: new Map() }, shapes: string[] = [];
  // Instances of one name are still several things: "Screw", "Screw (2)"; the same in every config.
  const names = new Map<string, number>();
  for (const i of [...(c.instances ?? []), ...(c.own ?? []).map((o) => ({ ...o, cell: undefined, supplied: false }))].sort((a, b) => strNumCmp(a.id, b.id, true))) {
    const n = (names.get(i.name) ?? 0) + 1, ref = n > 1 ? `${i.name} (${n})` : i.name;
    names.set(i.name, n);
    const is = (key: string) => key === i.id || key.toLowerCase() === i.name.toLowerCase();
    let cell = i.cell;
    const ch = Object.entries(r?.changes ?? {}).find(([k]) => is(k))?.[1];
    if (ch?.replace === null) continue;
    if (ch?.replace) cell = ch.replace;
    const opt = t?.options.find((o) => o.part && is(o.part));
    if (opt && choices) {
      const chosen = choices.get(opt.id) ?? null;
      if (chosen === null) continue;
      cell = chosen;
    }
    const fitted = !(r?.notFitted ?? []).some(is);
    if (cell === undefined) {
      if (fitted) shapes.push(i.name);
      continue;
    }
    const own = r && ch?.config ? ownConfig(t!, r.row, is, i.cell, (x) => cellOf(x)?.id) : undefined;
    side.placed.set(i.id, { ref, fitted, drawn: false, cell, ...(own ? { config: own } : {}), name: i.name, value: "", what: "", symbol: "", footprint: "", approved: [], electric: false, ...(i.supplied ? { supplied: true } : {}) });
  }
  if (c.modelled && !c.library && (!c.own || shapes.length)) side.placed.set("own", { ref: c.title, fitted: true, drawn: false, own: shapes.join(", "), name: c.title, value: "", what: "", symbol: "", footprint: "", approved: [], electric: false });
  return side;
}

/** Which part of the schematic is which of the assembly, worked out on the cell as drawn. */
interface Same {
  pairs: [drawn: string, mounted: string][];
  /** Pairs that only the same cell on both sides makes. */
  byCell: Set<string>;
  /** Parts of both sides that are the same ones, and which is which or how many isn't known. */
  open: { drawn: string[]; mounted: string[]; why: string }[];
}

function sameParts(c: BomCell, d: Side, m: Side, cellOf: (ref: string) => BomCell | undefined): Same {
  const same: Same = { pairs: [], byCell: new Set(), open: [] }, usedD = new Set<string>(), usedM = new Map<string, string>();
  const tied = new Map<string, string[]>();
  for (const [ref, id] of Object.entries(c.ties ?? {}).sort(([a], [b]) => strNumCmp(a, b, true) || (a < b ? -1 : 1))) if ((d.placed.has(ref) || d.out.has(ref)) && m.placed.has(id)) tied.set(id, [...(tied.get(id) ?? []), ref]);
  for (const [id, refs] of tied) {
    refs.forEach((r) => usedD.add(r));
    usedM.set(id, refs[0]!);
    if (refs.length === 1) same.pairs.push([refs[0]!, id]);
    else same.open.push({ drawn: refs, mounted: [id], why: `${refs.slice(0, -1).join(", ")} and ${refs.at(-1)} are ${refs.length === 2 ? "both" : "all"} ${m.placed.get(id)!.ref} of the assembly` });
  }
  const idOf = (x: Placed) => (x.cell === undefined ? undefined : (cellOf(x.cell)?.id ?? x.cell));
  const numbers = (x: Placed) => [...x.approved, ...(x.cell === undefined || x.unlike ? [] : (cellOf(x.cell)?.sourcing?.approved ?? []))].map((a) => plain(a.mpn)).filter(Boolean);
  const free = (s: Side, used: { has(k: string): boolean }) => [...s.placed].filter(([k, x]) => !used.has(k) && !x.own);
  const group = (key: (x: Placed) => string | undefined, s: [string, Placed][]) => {
    const g = new Map<string, string[]>();
    for (const [k, x] of s) { const id = key(x); if (id !== undefined) g.set(id, [...(g.get(id) ?? []), k]); }
    return g;
  };
  // The same cell on both sides: they are the same parts when there are as many.
  const mounted = group(idOf, free(m, usedM));
  for (const [cell, ds] of group(idOf, free(d, usedD))) {
    const ms = mounted.get(cell);
    if (!ms) continue;
    ds.forEach((k) => usedD.add(k));
    ms.forEach((k) => usedM.set(k, k));
    if (ds.length === ms.length) ds.forEach((k, i) => { same.pairs.push([k, ms[i]!]); same.byCell.add(k); });
    else same.open.push({ drawn: ds, mounted: ms, why: `The drawing has ${ds.length} and the assembly ${ms.length}` });
  }
  // The same number and nothing that ties them: one part or two, only a person knows.
  const byNumber = new Map<string, string[]>();
  for (const [k, x] of free(m, usedM)) for (const n of numbers(x)) byNumber.set(n, [...(byNumber.get(n) ?? []), k]);
  for (const [k, x] of free(d, usedD)) {
    const ms = [...new Set(numbers(x).flatMap((n) => byNumber.get(n) ?? []))];
    if (!ms.length) continue;
    const had = same.open.find((o) => o.mounted.some((i) => ms.includes(i)));
    if (had) {
      had.drawn.push(k);
      had.mounted = [...new Set([...had.mounted, ...ms])];
    } else same.open.push({ drawn: [k], mounted: ms, why: `${ms.map((i) => m.placed.get(i)!.ref).join(", ")} in the assembly ${ms.length === 1 ? "has" : "have"} the same part number, and nothing says whether it is the same part` });
  }
  return same;
}

/** A cell without a config, and which of its parts are the same: worked out once for all its configs, and never changed. */
interface AsDrawn { d0: Side; m0: Side; same: Same }
/** What is placed in a cell, a part that is in both its drawing and its assembly once. */
function* placedIn(c: BomCell, config: string | undefined, notes: string[], missing: string[], cellOf: BomCells, drawnAs: Map<BomCell, AsDrawn>): Generator<void, { placed: Placed[]; power?: { sources: string[]; feeds: string[] } }> {
  const d = yield* drawnParts(c, config, cellOf, notes, missing), m = assemblyParts(c, config, cellOf);
  yield;
  let base = drawnAs.get(c);
  if (!base) {
    const d0 = yield* drawnParts(c, undefined, cellOf), m0 = assemblyParts(c, undefined, cellOf);
    drawnAs.set(c, (base = { d0, m0, same: d0.placed.size + d0.out.size && m0.placed.size ? sameParts(c, d0, m0, cellOf) : { pairs: [], byCell: new Set(), open: [] } }));
  }
  const { d0, m0, same } = base;
  const idOf = (x: Placed) => (x.cell === undefined ? "" : (cellOf(x.cell)?.id ?? x.cell));
  const numbersOf = (x: Placed) => (x.approved.length ? x.approved : x.cell === undefined || x.unlike ? [] : (cellOf(x.cell)?.sourcing?.approved ?? [])).map((a) => plain(a.mpn));
  // What a config did to a part: only that is compared, since a tie may join two cells (the symbol's and the shape's).
  const state = (x: Placed | undefined, x0: Placed | undefined) => (!x ? "left out" : [x.fitted ? "" : "not fitted", x0 && idOf(x) !== idOf(x0) ? idOf(x) : "", x.config ?? ""].join("|"));
  const say = (x: Placed | undefined, x0: Placed | undefined) => (!x ? "leaves it out" : !x.fitted ? "doesn't fit it" : x0 && idOf(x) !== idOf(x0) ? `has ${cellOf(x.cell!)?.title ?? x.cell} there` : x.config ? `has it as ${x.config}` : "has it as drawn");
  const inside = (list: Side, k: string) => list.placed.get(k);
  const guessed: { x: Placed; word: string }[] = [];
  for (const [dk, mk] of same.pairs) {
    const x = inside(d, dk), y = inside(m, mk);
    const taken = (p: Placed | undefined) => { if (p) m.placed.delete(mk); };
    if (d.out.has(dk) || d0.out.has(dk)) {
      // A source of the simulation that is a real thing in the assembly: that is what powers it.
      if (y && !d0.sources.has(dk)) y.unsure = `The drawing keeps ${d.out.get(dk) ?? d0.out.get(dk)} out of the bill of materials and the assembly has it`;
      d.sources.delete(dk);
      continue;
    }
    if (y?.supplied || inside(m0, mk)?.supplied) {
      d.placed.delete(dk);
      taken(y);
      if (x) notes.push(`${x.ref} comes with a bought part (${inside(m0, mk)!.ref} in the assembly), so it isn't bought.`);
      continue;
    }
    // A config may put the drawn part back over its base's: then both are the same again, however each came to it.
    const equal = x && y && idOf(x) !== "" && idOf(x) === idOf(y) && x.fitted === y.fitted && x.config === y.config;
    if (!equal && state(x, inside(d0, dk)) !== state(y, inside(m0, mk))) {
      const why = `${config === undefined ? "" : `In ${config} `}${config === undefined ? "The" : "the"} drawing ${say(x, inside(d0, dk))} and the assembly ${say(y, inside(m0, mk))}`;
      if (x) x.unsure = why;
      else if (y) y.unsure = why;
      if (x) taken(y);
      continue;
    }
    if (!x || !y) continue;
    taken(y);
    if (same.byCell.has(dk)) guessed.push({ x, word: x.ref === y.ref ? x.ref : `${x.ref} (${y.ref} in the assembly)` });
    const a = numbersOf(x), b = numbersOf(y);
    if (a.length && b.length && !a.some((n) => b.includes(n))) x.unsure = `The drawing has it as ${x.approved[0]?.mpn ?? cellOf(x.cell!)?.title} and the assembly as ${cellOf(y.cell!)?.title ?? y.cell}, another part number`;
    x.cell ??= y.cell!;
  }
  if (guessed.length) notes.push(`Counted once in ${c.title}, though nothing ties the drawing to the assembly there: ${guessed.map((x) => x.word).join(", ")}.`);
  for (const { x, word } of guessed) note(x, undefined, `Counted once in ${c.title}, though nothing ties the drawing to the assembly there: ${word}.`);
  for (const o of same.open) {
    const ds = o.drawn.flatMap((k) => inside(d, k) ?? []), ms = o.mounted.flatMap((k) => inside(m, k) ?? []);
    for (const x of ds.length ? ds : ms) x.unsure = o.why;
    if (ds.length) for (const k of o.mounted) m.placed.delete(k);
  }
  for (const [k, y] of m.placed) if (y.supplied) m.placed.delete(k);
  const out = [...d.placed.values(), ...m.placed.values()];
  const signals = [...d.sources.values()].filter((s) => s.signal), supplies = [...d.sources.values()].filter((s) => !s.signal);
  if (signals.length) notes.push(`${signals.map((s) => s.word).join(", ")} ${signals.length === 1 ? "is a signal" : "are signals"} of the simulation. What gives ${signals.length === 1 ? "it" : "them"} isn't on the list.`);
  const answered = c.configs?.power === "none" || linesOf(c, config).some((l) => l.powers);
  // A designator may be a name in the assembly too.
  const refs = new Set<string>();
  for (const x of out) {
    const name = x.ref;
    for (let n = 2; refs.has(x.ref); n++) x.ref = `${name} (${n})`;
    refs.add(x.ref);
  }
  return { placed: out, ...(supplies.length && !answered ? { power: { sources: supplies.map((s) => s.word), feeds: [...new Set(supplies.flatMap((s) => s.feeds))] } } : {}) };
}

/** The lines added by hand that a config has. */
const linesOf = (c: BomCell, config: string | undefined): AddedLine[] => (c.configs?.lines ?? []).filter((l) => !l.variants || l.variants.includes(config ?? AS_DRAWN));

/** Whether a Design field that names no cell here was meant as one: the symbol is a cell's own (its library and name are the same, cell-symbol.ts), its value is that name too, or it is a cell's path. */
const linksCell = (libId: string, value: string, design: string) => /^([^:]+):\1$/.test(libId) || value.trim() === design || /^(my|projects|products|libraries)\/[^/]/.test(design);

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Two names, and how many more. */
export const fewOf = (names: readonly string[]) => (names.length > 2 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} more` : names.join(" and "));

const nodeKey = (cell: string, config: string | undefined) => `${cell}@${config ?? ""}`;
/** The part a bare board is: one thing in all configs of its cell (`have` and `ordered` of bare ones are kept apart from assembled ones). */
export const bareBoard = (cell: string) => `bare:${cell}`;

/** The whole BOM of the cell `top`, in every variant. */
export function wholeBom(top: string, cells: BomCells): WholeBom {
  const steps = wholeBomSteps(top, cells);
  for (;;) {
    const s = steps.next();
    if (s.done) return s.value;
  }
}

/** The same, a cell at a time: `cells` reads one cell's files, and a server does other work in between (Q0054). */
export function* wholeBomSteps(top: string, cells: BomCells): Generator<void, WholeBom> {
  const got = new Map<string, BomCell | undefined>();
  const cellOf: BomCells = Object.assign((ref: string) => (got.has(ref) ? got.get(ref) : (got.set(ref, cells(ref)), got.get(ref))), { named: cells.named });
  const root = cellOf(top);
  if (!root) throw new Error(`There is no cell ${top} in this knowledge base`);
  const parts: Record<string, BomPart> = {};
  const nodes: Record<string, BomNode> = {};
  const alike: WholeBom["alike"] = [];

  /** Parts with a maker's number, until every maker named for it is known: raw id → what it was. */
  const numbered = new Map<string, { mpn: string; maker: string }>();
  /** The values one number is drawn with. */
  const values = new Map<string, Map<string, { of: string; shown: string }>>();
  const drawnAsValue = (id: string, key: string, of: string, shown: string) => {
    const all = values.get(id) ?? (values.set(id, new Map()), values.get(id)!), had = all.get(key);
    if (!had || shown < had.shown) all.set(key, { of, shown });
  };
  /** Every way a part was met, by its id: which was first must change nothing, so they are joined in the end. */
  const met = new Map<string, Map<string, BomPart>>(), late: (() => void)[] = [];
  const put = (p: BomPart): string => {
    parts[p.id] ??= p;
    const ways = met.get(p.id) ?? (met.set(p.id, new Map()), met.get(p.id)!);
    ways.set(JSON.stringify(p), p);
    return p.id;
  };

  /** The config a placed cell is built in: its parent's, else the default its config view says, else As drawn when it has no other. */
  const configOf = (c: BomCell, given: string | undefined): { config?: string; problem?: string } => {
    const rows = c.configs?.rows ?? [];
    if (given === AS_DRAWN) return {};
    const all = configTree(c.configs), simulated = (name: string) => all.find((r) => r.name === name)?.kind === "simulation";
    if (given !== undefined) return !rows.some((r) => r.row === given) ? { problem: `${c.title} has no variant called ${given}` } : simulated(given) ? { problem: `${given} of ${c.title} is for simulation only: nothing is built as it` } : { config: given };
    const build = all.filter((r) => r.kind === "build").map((r) => r.name);
    const written = c.configs?.default;
    if (written && rows.some((r) => r.row === written) && !simulated(written)) return { config: written };
    return build.length ? { problem: `No variant is chosen for ${c.title}: ${build.join(", ")}` } : {};
  };

  /** The board without its parts: the same thing whichever config it is soldered as. */
  const bare = (c: BomCell) => void put({ id: bareBoard(c.id), kind: "board", name: c.title, cell: c.id, ...(c.partNumber ? { partNumber: c.partNumber } : {}), approved: [] });

  const stack: string[] = [];
  function* partFor(x: Placed, holder: BomCell, holderConfig: string | undefined, notes: string[]): Generator<void, { part: string; unsure?: string }> {
    if (x.own !== undefined) return { part: put({ id: `own:${nodeKey(holder.id, holderConfig)}`, kind: "make", name: x.own ? `${holder.title}: ${x.own}` : `${holder.title}: its own shapes`, cell: holder.id, ...(holderConfig !== undefined ? { config: holderConfig } : {}), approved: [], ...(holder.how ? { how: holder.how } : {}) }) };
    const c = x.cell === undefined ? undefined : cellOf(x.cell);
    if (x.cell !== undefined && !c && !x.approved.length) return { part: put({ id: `missing:${x.cell}`, kind: x.electric ? "part" : "unit", name: x.drawn ? x.value || x.cell : x.name, cell: x.cell, approved: [], problem: `The cell ${x.cell} isn't in this knowledge base` }) };
    const got = c?.library ? undefined : c?.configs?.got;
    const cells = c?.sourcing?.approved ?? [];
    const approved = got === "make" ? [] : x.drawn ? withApproved(x.approved, x.unlike ? [] : cells) : cells;
    if (x.unlike && !approved.length && !x.unlike.said && (x.unlike.linked || cells.length)) note(x, notes, `${x.unlike.why}, but the ${cells.length ? `cell it is, ${c!.title},` : "library part it links"} is still the drawn one. Counted by its value, without that part's numbers.`);
    const holds = c && !c.library && (got === "make" || !cells.length || x.unlike) && !!(c.drawing || c.instances?.length || c.board || c.unread || (c.configs?.lines?.length && c.modelled));
    const whole = got === "buy" || (got !== "make" && approved.length + cells.length > 0);
    if (got === "make" && x.approved[0]?.mpn) note(x, notes, `${x.ref} was said to be made, so its number (${x.approved[0].mpn}) isn't used.`);
    if (c && holds && whole) note(x, notes, got !== "buy" && !approved.length ? `${x.ref} is one thing to buy, as ${c.title} is: what is in it isn't counted.` : `${x.ref} ${got === "buy" ? "was said to be bought" : `has a number of its own (${approved[0]!.mpn})`}, so it is bought whole: what is in ${c.title} isn't counted.`);
    if (c && holds && !whole) {
      if (x.unlike) note(x, notes, `${x.unlike.why}, but ${c.title} is still the drawn cell: what is in it is counted as drawn there.`);
      const { config, problem } = configOf(c, x.config);
      const row = config === undefined ? undefined : c.configs!.rows.find((r) => r.row === config);
      const base: BomPart = {
        id: `cell:${problem ? `${c.id}?${x.config ?? ""}` : nodeKey(c.id, config)}`, kind: c.board ? "board" : "unit", name: row?.title ?? c.title, cell: c.id, ...(config !== undefined ? { config } : {}),
        ...(row?.partNumber ?? c.partNumber ? { partNumber: row?.partNumber ?? c.partNumber! } : {}), approved: [], ...(x.electric ? { electric: true } : {}), ...(!c.board && c.drawing && !c.instances?.length ? { drawnOnly: true } : {}), ...(got ? { got } : {}), correctable: true,
      };
      if (problem) return { part: put({ ...base, problem }) };
      if (c.board) bare(c);
      const key = nodeKey(c.id, config);
      const at = stack.indexOf(key);
      const id = put({ ...base, node: key });
      if (at >= 0) return { part: id, unsure: `It goes round in a loop: ${[...stack.slice(at), key].map((k) => cellOf(nodeCell.get(k)!)!.title).join(" → ")}` };
      yield* build(key, c, config, id);
      return { part: id };
    }
    // Nothing inside: bought, or made as one. Its variant may be another thing (brass or nylon) under a number of its own.
    let config = x.config === AS_DRAWN ? undefined : x.config, problem: string | undefined;
    if (c && (x.config !== undefined || (c.configs?.rows.length && !x.numbered))) ({ config, problem } = configOf(c, x.config));
    const kind = got ? (got === "make" ? "make" as const : "part" as const) : c && !x.drawn && c.modelled && !c.library && !approved.length ? "make" as const : "part" as const;
    if (problem) return { part: put({ id: `cell:${c!.id}?${x.config ?? ""}`, kind, name: c!.title, cell: c!.id, approved: [], problem, ...(x.electric ? { electric: true } : {}) }) };
    const row = config === undefined ? undefined : c?.configs?.rows.find((r) => r.row === config);
    const name = c && !x.drawn ? row?.title ?? c.title : c && !c.library && x.value && !c.title.toLowerCase().includes(x.value.toLowerCase()) ? `${c.title} ${x.value}` : c && !c.library ? c.title : x.name;
    const missing = [...(c?.problems ?? [])];
    if (c?.configs?.lines?.length && !holds) missing.push(`Lines were added by hand to the BOM of ${c.title}, which is one thing here: they aren't counted. Add them to ${holder.title}`);
    // The number is the cell's: whether it is this variant's too isn't written anywhere.
    if (row && !x.numbered && approved.length && row.row !== c!.configs!.default) missing.push(`${row.title ?? row.row} of ${c!.title} is a variant without a maker's number of its own: ${approved[0]!.mpn} is ${c!.title}'s`);
    const more = {
      ...(c ? { cell: c.id } : {}), ...(config !== undefined ? { config } : {}), ...(row?.partNumber ?? c?.partNumber ? { partNumber: row?.partNumber ?? c!.partNumber! } : {}), ...(x.value ? { value: x.value } : {}), ...(x.footprint ? { footprint: x.footprint } : {}), ...(x.electric ? { electric: true } : {}), ...(missing.length ? { missing } : {}), ...(got ? { got } : {}), ...(c && !c.library ? { correctable: true as const } : {}),
    };
    const of = config === undefined ? "" : `#${config}`, value = plainValue(x.what, x.value);
    if (approved[0]?.mpn) {
      const id = `mpn:${approved[0].mpn}${of}|${approved[0].maker.toLowerCase()}`;
      numbered.set(id, { mpn: `${approved[0].mpn}${of}`, maker: approved[0].maker.toLowerCase() });
      if (x.drawn && value && value !== "~") drawnAsValue(id, `value ${upper(value)}`, "value", x.value);
      if (x.drawn) for (const [k, r] of Object.entries(x.ratings ?? {})) drawnAsValue(id, `${k} ${plainRating(r)}`, k, r);
      return { part: put({ id, kind: "part", name, approved, ...more }) };
    }
    if (x.left) note(x, notes, x.left);
    // Without a maker's number the ratings and a shop's number tell parts apart, and are shown with the value.
    const rated = x.drawn ? Object.entries(x.ratings ?? {}) : [], also = rated.length ? `|${rated.map(([k, r]) => `${k}=${plainRating(r)}`).join(",")}` : "", by = x.drawn && x.shops?.length ? x.shops : [], shown = rated.map(([, r]) => ` ${r.replace(/(\d)\s+(?=\S)/g, "$1")}`).join("");
    if (shown) Object.assign(more, { value: `${x.value}${shown}`.trim() });
    const at = by.length ? `|${by.join("|")}` : "", called = `${name}${shown}${by.length ? `, ${by.join(", ")}` : ""}`;
    // Without a value, the symbol says what it is: an STM32 and an LM358 aren't one part because both say nothing.
    if (x.drawn && (!c || c.library)) return { part: put({ id: `value:${x.what}|${value && value !== "~" ? value : `(${x.symbol})`}|${x.footprint}${x.params ? `|${x.params}` : ""}${also}${at}${of}`, kind: "part", name: called, approved, ...more }) };
    if (x.drawn) return { part: put({ id: `cell:${c!.id}${of}#${value}${also}${at}`, kind: "part", name: called, approved, ...more }) };
    return { part: put({ id: `cell:${c!.id}${of}`, kind, name, approved, ...(c!.how ? { how: c!.how } : {}), ...more }) };
  }

  /** A line added by hand: a part like any other when it has a maker's number, else a thing of its own. */
  const partOfLine = (c: BomCell, l: AddedLine): string => {
    const more = { ...(l.version ? { version: l.version } : {}), ...(l.link ? { link: l.link } : {}), ...(l.note ? { note: l.note } : {}), added: [{ cell: c.id, id: l.id }] };
    const approved = l.mpn || l.maker ? [{ maker: l.maker ?? "", mpn: l.mpn ?? "" }] : [];
    if (l.kind === "program") return put({ id: `program:${c.id}/+${l.id}`, kind: "program", name: l.name, cell: c.id, approved: [], ...more });
    if (l.kind === "buy" && l.mpn) {
      const id = `mpn:${l.mpn}|${(l.maker ?? "").toLowerCase()}`;
      numbered.set(id, { mpn: l.mpn, maker: (l.maker ?? "").toLowerCase() });
      return put({ id, kind: "part", name: l.name, approved, ...more });
    }
    return put({ id: `added:${c.id}/${l.id}`, kind: l.kind === "make" ? "make" : "part", name: l.name, approved, ...more });
  };

  const nodeCell = new Map<string, string>(), drawnAs = new Map<BomCell, AsDrawn>();
  function* build(key: string, c: BomCell, config: string | undefined, part: string): Generator<void, void> {
    if (nodes[key]) return;
    yield;
    nodeCell.set(key, c.id);
    stack.push(key);
    const notes: string[] = [], missing = [...(c.problems ?? [])];
    const groups = new Map<string, BomLine>();
    const node: BomNode = { cell: c.id, ...(config !== undefined ? { config } : {}), part, lines: [] };
    let placed: Placed[] = [], power: BomNode["power"];
    try {
      ({ placed, power } = yield* placedIn(c, config, notes, missing, cellOf, drawnAs));
    } catch (e) {
      missing.push(`What is in ${c.title} can't be worked out: ${(e as Error).message}`);
    }
    yield;
    let done = 0;
    for (const x of placed.sort((a, b) => strNumCmp(a.ref, b.ref, true))) {
      if (++done % 500 === 0) yield;
      const f = yield* partFor(x, c, config, notes), unsure = x.unsure ?? f.unsure;
      const k = JSON.stringify([f.part, x.fitted, unsure ?? "", x.drawn]);
      const l = groups.get(k) ?? { refs: [], part: f.part, ...(x.fitted ? {} : { dnp: true as const }), ...(unsure ? { unsure } : {}), ...(x.drawn ? {} : { loose: true as const }) };
      l.refs.push(x.ref);
      if (x.check) l.check = [...new Set([...(l.check ?? []), ...x.check])];
      groups.set(k, l);
    }
    if (power) {
      // In words when every part has its name.
      const feeds = power.feeds.map((r) => [r, [...groups.values()].find((x) => x.refs.includes(r))?.part] as const), at = missing.push("") - 1;
      late.push(() => {
        node.power = { sources: power!.sources, feeds: [...new Set(feeds.map(([r, id]) => (id === undefined ? r : parts[id]!.name)))] };
        missing[at] = `${power!.sources.join(", ")} ${power!.sources.length === 1 ? "is" : "are"} only in the simulation. What powers ${fewOf(node.power.feeds) || c.title} isn't drawn, so it isn't on the list.`;
        node.missing = [...new Set(missing)];
      });
    }
    const names = new Set(placed.map((x) => x.ref));
    for (const l of linesOf(c, config)) {
      let ref = l.name;
      for (let n = 2; names.has(ref); n++) ref = `${l.name} (${n})`;
      names.add(ref);
      const part = partOfLine(c, l), drawn = [...groups.values()].find((g) => g.part === part || (l.mpn && parts[g.part]!.approved.some((a) => plain(a.mpn) === plain(l.mpn!))));
      const why = drawn && `${l.name} was added by hand and ${fewOf(drawn.refs)} ${drawn.refs.length === 1 ? "has" : "have"} the same number: both are counted.`;
      if (why) notes.push(why);
      groups.set(`added ${l.id}`, { refs: [ref], part, loose: true, count: l.qty, ...(why ? { check: [why] } : {}) });
    }
    for (const l of c.configs?.lines ?? []) {
      const gone = l.variants?.filter((v) => v !== AS_DRAWN && !c.configs!.rows.some((r) => r.row === v)) ?? [];
      if (gone.length) missing.push(`${l.name} is on the BOM of ${c.title} for ${gone.join(", ")}, and there is no such variant now.`);
    }
    if (c.breadboard && !c.board) groups.set("breadboard", { refs: ["Breadboard"], part: put({ id: "breadboard", kind: "part", name: "Breadboard", approved: [], electric: true }), loose: true });
    for (const g of c.programs ?? []) {
      groups.set(`program ${g.name}`, { refs: [g.title], part: put({ id: `program:${c.id}/${g.name}`, kind: "program", name: g.title, cell: c.id, approved: [], ...(g.runsOn ? { runsOn: `${g.runsOn} of ${c.title}` } : {}), ...(g.builtAt ? { builtAt: g.builtAt } : {}), ...(g.target ? { target: g.target } : {}) }), loose: true });
    }
    node.lines = [...groups.values()];
    if (missing.length) node.missing = [...new Set(missing)];
    if (notes.length) node.notes = [...new Set(notes)];
    nodes[key] = node;
    stack.pop();
  }

  const variants: BomVariant[] = [];
  const rows = configTree(root.configs).filter((r) => r.kind === "build");
  for (const v of rows.length ? rows : [{ name: AS_DRAWN, depth: 1, title: undefined, partNumber: undefined, basedOn: undefined }]) {
    const config = rows.length ? v.name : undefined, key = nodeKey(root.id, config), id = `cell:${key}`;
    put({ id, kind: root.board ? "board" : "unit", name: v.title ?? root.title, cell: root.id, ...(config !== undefined ? { config } : {}), ...(v.partNumber ?? root.partNumber ? { partNumber: v.partNumber ?? root.partNumber! } : {}), approved: [], node: key });
    if (root.board) bare(root);
    yield* build(key, root, config, id);
    variants.push({ name: v.name, ...(v.title ? { title: v.title } : {}), ...(v.partNumber ? { partNumber: v.partNumber } : {}), ...(v.basedOn ? { basedOn: v.basedOn } : {}), depth: Math.max(0, v.depth - 1), part: id });
  }

  for (const id of Object.keys(parts).sort()) {
    const p = joinedPart([...met.get(id)!.values()]);
    delete parts[id];
    parts[id] = p;
  }
  const w: WholeBom = { schemaVersion: 1, cell: root.id, title: root.title, variants, parts, nodes, alike };
  const to = joinNumbers(w, numbered);
  const valuesOf = new Map<string, Map<string, { of: string; shown: string }>>();
  for (const [id, vs] of values) for (const [k, v] of vs) { const now = to.get(id) ?? id, all = valuesOf.get(now) ?? (valuesOf.set(now, new Map()), valuesOf.get(now)!), had = all.get(k); if (!had || v.shown < had.shown) all.set(k, v); }
  for (const f of late) f();
  // Two values, or two of one rating; a rating only one of them gives says nothing.
  for (const [id, vs] of [...valuesOf].sort(([a], [b]) => (a < b ? -1 : 1))) for (const of of [...new Set([...vs.values()].map((v) => v.of))].sort()) {
    const shown = [...vs.values()].filter((v) => v.of === of).map((v) => v.shown).sort((a, b) => strNumCmp(a, b, true) || (a < b ? -1 : 1));
    if (shown.length > 1) alike.push({ parts: [id], why: `${w.parts[id]!.approved[0]!.mpn} is the number of ${shown.join(" and of ")}: counted as one part` });
  }
  alike.push(...alikeParts(w));
  return w;
}

type Added = NonNullable<BomPart["added"]>;
const sameAdded = (a: Added = [], b: Added = []): Added => [...a, ...b.filter((x) => !a.some((y) => y.cell === x.cell && y.id === x.id))];

/** A part met in several ways as one: what each says is missing stays, and which was met first changes nothing. */
function joinedPart(ways: readonly BomPart[]): BomPart {
  // The one that says most of what it is comes first; then by what is written.
  const key = (p: BomPart) => JSON.stringify([!p.cell, p.name, p.cell ?? "", p.config ?? "", p.value ?? "", p.footprint ?? "", p]), all = ways.map((p) => [key(p), p] as const).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, p]) => p);
  const out: BomPart = { ...all[0]!, approved: all.reduce<ApprovedPart[]>((a, p) => oneList(a, p.approved), []) };
  if (all.some((p) => p.electric)) out.electric = true;
  const missing = [...new Set(all.flatMap((p) => p.missing ?? []))].sort(), added = all.reduce<Added>((a, p) => sameAdded(a, p.added), []);
  if (missing.length) out.missing = missing;
  if (added.length) out.added = added.sort((a, b) => (`${a.cell} ${a.id}` < `${b.cell} ${b.id}` ? -1 : 1));
  return out;
}

/** One maker's number is one part while no two makers are named for it. */
function joinNumbers(w: WholeBom, numbered: Map<string, { mpn: string; maker: string }>): Map<string, string> {
  const makers = new Map<string, Set<string>>();
  for (const { mpn, maker } of numbered.values()) if (maker) makers.set(mpn, (makers.get(mpn) ?? new Set()).add(maker));
  const to = new Map<string, string>();
  for (const [id, { mpn }] of numbered) if ((makers.get(mpn)?.size ?? 0) < 2) to.set(id, `mpn:${mpn}`);
  const ways = new Map<string, BomPart[]>();
  for (const [id, now] of to) {
    ways.set(now, [...(ways.get(now) ?? []), w.parts[id]!]);
    delete w.parts[id];
  }
  for (const [now, ps] of [...ways].sort(([a], [b]) => (a < b ? -1 : 1))) w.parts[now] = { ...joinedPart(ps), id: now };
  for (const n of Object.values(w.nodes)) {
    const lines = new Map<string, BomLine>();
    for (const l of n.lines) {
      const part = to.get(l.part) ?? l.part, k = JSON.stringify([part, !!l.dnp, l.unsure ?? "", !!l.loose, w.parts[part]!.kind === "program" || l.count !== undefined ? l.refs : ""]);
      const had = lines.get(k);
      if (had) {
        had.refs = [...had.refs, ...l.refs].sort((a, b) => strNumCmp(a, b, true));
        if (l.check) had.check = [...new Set([...(had.check ?? []), ...l.check])];
      }
      else lines.set(k, { ...l, part });
    }
    n.lines = [...lines.values()];
  }
  return to;
}

function alikeParts(w: WholeBom): WholeBom["alike"] {
  const out: WholeBom["alike"] = [];
  const by = (key: (p: BomPart) => string | undefined) => {
    const m = new Map<string, BomPart[]>();
    for (const [, p] of Object.entries(w.parts).sort(([a], [b]) => (a < b ? -1 : 1))) {
      if (p.kind === "program") continue;
      const k = key(p);
      if (k) m.set(k, [...(m.get(k) ?? []), p]);
    }
    return [...m.values()].filter((x) => x.length > 1);
  };
  const say = (ps: BomPart[], why: string) => out.push({ parts: ps.map((p) => p.id), why });
  for (const ps of by((p) => (p.approved[0]?.mpn && !p.config ? plain(p.approved[0].mpn) : undefined))) {
    const numbers = [...new Set(ps.map((p) => p.approved[0]!.mpn))];
    if (numbers.length > 1) say(ps, `${numbers.join(" and ")} look like one number`);
    else say(ps, `${numbers[0]} is given with ${[...new Set(ps.map((p) => p.approved[0]!.maker || "no maker"))].join(" and ")}`);
  }
  for (const ps of by((p) => (p.kind === "part" && p.value && p.value !== "~" ? `${upper(p.value)}|${p.footprint ?? ""}` : undefined))) {
    const none = ps.filter((p) => !p.approved.length), where = ps[0]!.footprint ? ` in ${ps[0]!.footprint.split(":").pop()}` : "";
    if (none.length && none.length < ps.length) say(ps, `${ps[0]!.value}${where} is there with and without a maker's number`);
    else if (none.length > 1) say(none, `${ps[0]!.value}${where} is there as ${[...new Set(none.map((p) => p.name))].join(" and ")}${new Set(none.map((p) => p.name)).size > 1 ? "" : ", drawn in two ways"}`);
  }
  for (const ps of by((p) => (p.id.startsWith("bare:") || p.id.startsWith("own:") ? undefined : p.partNumber))) if (new Set(ps.map((p) => p.cell)).size > 1) say(ps, `${[...new Set(ps.map((p) => p.name))].join(" and ")} have one part number, ${ps[0]!.partNumber}`);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// One level of the tree.

/** What a row says for one variant: null, it isn't in this variant. */
export interface TreeCell {
  part: string;
  refs: string[];
  /** 0: its place stays empty. */
  qty: number;
  unsure?: string;
}
export interface TreeRow {
  /** The same in every drawing of the tree, for what is open. */
  id: string;
  /** Per variant, in the order asked. */
  cells: (TreeCell | null)[];
  /** The variants differ here (not counting what is inside). */
  differs: boolean;
}

/**
 * The rows inside a row, for the parts it is in each variant (one, or several side by side; null: not there). A row is
 * the same places in every variant: C1–C4 stay one row whichever capacitor a variant puts there.
 */
export function childRows(w: WholeBom, parents: readonly (TreeCell | null)[]): TreeRow[] {
  const slots = new Map<string, { ref: string; at: (BomLine | null)[] }>();
  parents.forEach((p, v) => {
    const node = p && !p.unsure ? w.nodes[w.parts[p.part]?.node ?? ""] : undefined;
    for (const l of node?.lines ?? []) {
      for (const ref of l.refs) {
        const k = `${node!.cell}/${l.part.startsWith("program:") ? l.part : ref}`;
        const s = slots.get(k) ?? { ref, at: parents.map(() => null) };
        s.at[v] = l;
        slots.set(k, s);
      }
    }
  });
  const rows = new Map<string, { row: TreeRow; order: string; program: boolean }>();
  for (const [slot, s] of slots) {
    const k = JSON.stringify([slot.slice(0, slot.indexOf("/")), ...s.at.map((l) => l && [l.part, !!l.dnp, l.unsure ?? ""])]);
    let r = rows.get(k);
    if (!r) {
      r = { row: { id: slot, cells: s.at.map((l) => l && { part: l.part, refs: [], qty: 0, ...(l.unsure ? { unsure: l.unsure } : {}) }), differs: new Set(s.at.map((l) => (l ? `${l.part}|${!!l.dnp}|${l.unsure ?? ""}` : ""))).size > 1 }, order: s.ref, program: slot.includes("/program:") };
      rows.set(k, r);
    }
    s.at.forEach((l, v) => {
      if (!l) return;
      const c = r!.row.cells[v]!;
      c.refs.push(s.ref);
      if (!l.dnp) c.qty += l.count ?? 1;
    });
  }
  return [...rows.values()].sort((a, b) => Number(a.program) - Number(b.program) || strNumCmp(a.order, b.order, true)).map((r) => r.row);
}

/** The top row: the variants themselves. */
export const topRow = (w: WholeBom, variants: readonly string[]): TreeRow => ({
  id: "top",
  cells: variants.map((n) => { const v = w.variants.find((x) => x.name === n); return v ? { part: v.part, refs: [], qty: 1 } : null; }),
  differs: false,
});

/** What a place of the tree is in one variant: empty, it isn't there. `trail`: from the top line down, the cell it is in and its designators. */
export function placeIn(w: WholeBom, variant: string, trail: readonly { cell: string; refs: readonly string[] }[]): TreeCell[] {
  let at = [w.variants.find((v) => v.name === variant)?.part].filter((p) => p !== undefined);
  let found: BomLine[] = [];
  for (const t of trail) {
    found = at.flatMap((p) => {
      const n = w.nodes[w.parts[p]!.node ?? ""];
      return n?.cell === t.cell ? n.lines.filter((l) => l.refs.some((r) => t.refs.includes(r))) : [];
    });
    at = [...new Set(found.filter((l) => !l.unsure && !l.dnp).map((l) => l.part))];
  }
  if (!trail.length) return at.map((part) => ({ part, refs: [], qty: 1 }));
  const last = trail.at(-1)!.refs;
  return found.map((l) => {
    const refs = l.refs.filter((r) => last.includes(r));
    return { part: l.part, refs, qty: l.dnp ? 0 : (l.count ?? refs.length), ...(l.unsure ? { unsure: l.unsure } : {}) };
  });
}

/** Whether anything inside a row differs between the variants, at any depth. */
export function differsInside(w: WholeBom, cells: readonly (TreeCell | null)[], memo = new Map<string, boolean>()): boolean {
  const k = cells.map((c) => (c && !c.unsure ? w.parts[c.part]?.node ?? "" : "")).join("\u0000");
  const had = memo.get(k);
  if (had !== undefined) return had;
  memo.set(k, false);
  const keys = new Set(k.split("\u0000"));
  const r = keys.size > 1 && childRows(w, cells).some((x) => x.differs || differsInside(w, x.cells, memo));
  memo.set(k, r);
  return r;
}

/** Parts and what holds them that match `text` (a name, a number, a maker, a designator); undefined: no search. */
export function findInBom(w: WholeBom, text: string): { hit(part: string, refs?: readonly string[]): boolean; inside(part: string): boolean } | undefined {
  const q = text.trim().toLowerCase();
  if (!q) return undefined;
  const words = new Map<string, boolean>(), held = new Map<string, boolean>();
  const hit = (id: string, refs?: readonly string[]) => {
    if (!words.has(id)) {
      const p = w.parts[id];
      words.set(id, !!p && [p.name, p.partNumber, p.value, p.cell, ...p.approved.flatMap((a) => [a.maker, a.mpn])].some((x) => x?.toLowerCase().includes(q)));
    }
    return words.get(id)! || (refs ?? []).some((r) => r.toLowerCase() === q);
  };
  const inside = (id: string): boolean => {
    const had = held.get(id);
    if (had !== undefined) return had;
    held.set(id, false);
    const r = (w.nodes[w.parts[id]?.node ?? ""]?.lines ?? []).some((l) => hit(l.part, l.refs) || (!l.unsure && inside(l.part)));
    held.set(id, r);
    return r;
  };
  return { hit, inside };
}
