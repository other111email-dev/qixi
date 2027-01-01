/**
 * The order number follows the part (Zhinü D0557). A part placed from a library has the part number, maker, LCSC
 * number and JLC class of the table row its values pick (library.ts `placeCell`). When its value, another parameter or
 * its package changes afterwards, those numbers are the new row's; when no row fits they go, because the order would
 * otherwise carry the part it was before. A number a person or a search put in (one the library doesn't have) is never
 * touched, only pointed at.
 *
 * Works on fields, before the change is made: the host adds what this says to the same transaction, so one undo brings
 * all back. Portable (D0019).
 */
import { sameWritten } from "./bought-as.ts";
import { checkDomain } from "./cell-domain.ts";
import { cellPackages, cellSourcing, type LibraryCell, PACKAGE_PARAM, sameValue, SOURCING_FIELDS } from "./library.ts";
import { GENERIC_LIBRARY, type PartBinding } from "./library-stack.ts";
import { makerFootprint } from "./maker-footprint.ts";
import type { PartFootprint } from "./part-footprint.ts";

type Fields = Readonly<Record<string, string>>;

export interface OrderFollows {
  /** Order fields to write; "" takes one off. */
  set: Record<string, string>;
  /** The point the part is at now, when the cell has it, and what the library gives there. */
  binding?: Pick<PartBinding, "parameters" | "package" | "gave">;
  /** What happened, for the person. */
  text?: string;
  /** Numbers that aren't the library's and stayed though the part is another now: to be checked. */
  check?: string[];
}

const NAMES: Record<string, string> = { [SOURCING_FIELDS.lcsc]: "LCSC number", [SOURCING_FIELDS.mpn]: "part number", [SOURCING_FIELDS.manufacturer]: "maker", [SOURCING_FIELDS.jlc]: "JLC class" };
/** The two that say which part is ordered; the maker and the class only go along. */
const NUMBERS = [SOURCING_FIELDS.lcsc, SOURCING_FIELDS.mpn] as const;
const same = (a: string, b: string) => sameValue(a, b) || sameWritten(a, b);
const and = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : (xs[0] ?? ""));

/** The field a parameter is kept in: its own (`field: Value`), else one with its name ("Voltage"). */
function fieldOf(cell: LibraryCell, param: string, fields: Fields): string | undefined {
  const own = cell.parameters[param]?.field;
  return own ?? Object.keys(fields).find((k) => k.toLowerCase() === param.toLowerCase());
}

/** The package a footprint is of: the cell's KiCad one, its maker's pads, or a variant of KiCad's (`…_HandSolder`). */
function packageOf(library: string, cell: LibraryCell, footprint: string, bound: string | undefined, kept: Readonly<Record<string, PartFootprint>>): string | undefined {
  const all = cellPackages(cell), names = Object.keys(all).sort((a, b) => Number(b === bound) - Number(a === bound));
  const own = kept[footprint]?.from;
  if (own && own.cell === cell.name && own.package && all[own.package]) return own.package;
  const maker = (p: string) => {
    const m = makerFootprint(library, cell, p);
    return m.asked && m.why === undefined ? m.libId : undefined;
  };
  return names.find((p) => all[p]!.footprint === footprint) ?? names.find((p) => maker(p) === footprint) ?? names.find((p) => all[p]!.footprint && footprint.startsWith(`${all[p]!.footprint}_`));
}

interface PointNow {
  params: Record<string, string>;
  package?: string;
  /** Its Value, where the cell has no parameter for it: a name. */
  label?: string;
  /** Its footprint is of none of the cell's packages. */
  otherFootprint: boolean;
  fits: boolean;
  sourcing: Record<string, string>;
}

function pointOf(library: string, cell: LibraryCell, binding: Pick<PartBinding, "parameters" | "package">, fields: Fields, kept: Readonly<Record<string, PartFootprint>>): PointNow {
  const params: Record<string, string> = {};
  for (const [k, def] of Object.entries(cell.parameters)) {
    if (k === PACKAGE_PARAM) continue;
    const f = fieldOf(cell, k, fields), v = (f && fields[f]?.trim()) || binding.parameters[k] || def.default;
    if (v !== undefined) params[k] = v;
  }
  const fp = fields["Footprint"]?.trim(), packaged = Object.keys(cellPackages(cell)).length > 0;
  const pkg = packaged && fp ? packageOf(library, cell, fp, binding.package, kept) : binding.package;
  const otherFootprint = packaged && !!fp && !pkg;
  const check = checkDomain(cell, { ...params, ...(pkg ? { [PACKAGE_PARAM]: pkg } : {}) });
  const fits = check.ok && !otherFootprint, label = Object.values(cell.parameters).some((p) => p.field === "Value") ? undefined : fields["Value"]?.trim();
  return { params, ...(label ? { label } : {}), ...(pkg ? { package: pkg } : {}), otherFootprint, fits, sourcing: fits ? cellSourcing(cell, params, pkg, check.row, label) : {} };
}

const wordsOf = (p: PointNow) => [p.label, ...Object.values(p.params), p.package].filter(Boolean).join(", ");

/** Every number the library has in this field, for any of the cell's values (a number made from a template too): the rest was put in by someone. */
const isLibrarys = (cell: LibraryCell, was: PointNow, field: string, v: string, gave?: Fields) =>
  was.sourcing[field] === v || gave?.[field] === v ||
  (Object.entries(SOURCING_FIELDS) as [keyof typeof SOURCING_FIELDS, string][]).some(([key, f]) => f === field && cell.sourcing?.[key] === v) ||
  !!cell.table?.rows.some((r, i) => cellSourcing(cell, r.values, r.values[PACKAGE_PARAM], i)[field] === v);

const gives = (sourcing: Fields, footprint: string | undefined): Pick<PartBinding, "gave"> =>
  Object.keys(sourcing).length ? { gave: { ...sourcing, ...(footprint ? { Footprint: footprint } : {}) } } : {};

/** What the cell has with the new values kept and the others free: "0402 25V, 0603 50V". */
function others(cell: LibraryCell, was: PointNow, now: PointNow): string {
  const cols = (cell.table?.columns ?? []).filter((c) => cell.parameters[c]), at = (p: PointNow, c: string) => (c === PACKAGE_PARAM ? p.package : p.params[c]);
  const changed = cols.filter((c) => at(now, c) !== undefined && !(at(was, c) !== undefined && same(at(was, c)!, at(now, c)!))), rest = cols.filter((c) => !changed.includes(c));
  if (!changed.length || !rest.length || now.otherFootprint) return "";
  const rows = (cell.table?.rows ?? []).filter((r) => changed.every((c) => r.values[c] !== undefined && same(r.values[c]!, at(now, c)!)));
  const list = [...new Set(rows.map((r) => rest.map((c) => r.values[c]).filter(Boolean).join(" ")))].filter(Boolean);
  return list.length ? ` With ${changed.map((c) => at(now, c)).join(" ")} it has ${list.slice(0, 4).join(", ")}${list.length > 4 ? ` and ${list.length - 4} more` : ""}.` : "";
}

/**
 * What a placed library part's order fields become when its fields go from `before` to `after`. `given`: the fields
 * this very change writes (a number given with the new value stays as given). `outside`: the change was made in another
 * program, whose file carries the numbers of whatever value the part had when it was written: one that is the
 * library's for another value was nobody's choice. `unset`: the part had no value yet (`noValueYet`). Undefined: nothing to do or say.
 */
export function orderFollows(o: {
  reference: string; library: string; cell: LibraryCell; binding: Pick<PartBinding, "parameters" | "package" | "gave">;
  before: Fields; after: Fields; given: ReadonlySet<string>; outside?: boolean; unset?: boolean; footprints?: Readonly<Record<string, PartFootprint>>;
}): OrderFollows | undefined {
  const { cell, before, after } = o, kept = o.footprints ?? {};
  const was = pointOf(o.library, cell, o.binding, before, kept), now = pointOf(o.library, cell, o.binding, after, kept);
  const keys = new Set([...Object.keys(was.params), ...Object.keys(now.params)]);
  const moved = (was.label !== now.label && NUMBERS.some((f) => was.sourcing[f] !== now.sourcing[f])) || was.package !== now.package || was.otherFootprint !== now.otherFootprint || [...keys].some((k) => was.params[k] === undefined || now.params[k] === undefined || !same(was.params[k]!, now.params[k]!));
  const mpn = SOURCING_FIELDS.mpn, otherMpn = o.given.has(mpn) && !!after[mpn] && after[mpn] !== before[mpn];
  const carried = (f: string) => !!o.outside && o.given.has(f) && !!after[f] && isLibrarys(cell, was, f, after[f]!, o.binding.gave);
  if (!moved && !otherMpn && !NUMBERS.some((f) => carried(f) && after[f] !== now.sourcing[f])) return undefined;

  const theirs = (f: string) => (o.given.has(f) && !carried(f)) || (!!after[f] && !isLibrarys(cell, was, f, after[f]!, o.binding.gave));
  const byHand = moved && !o.unset ? NUMBERS.filter((f) => after[f] && !o.given.has(f) && theirs(f)) : [];
  // Another number than this row's stays beside it: the row's others would be a second part's.
  const clash = NUMBERS.some((f) => theirs(f) && !!after[f] && after[f] !== now.sourcing[f]);
  const want = clash ? {} : now.sourcing, set: Record<string, string> = {};
  for (const f of Object.values(SOURCING_FIELDS)) if (!theirs(f) && (after[f] ?? "") !== (want[f] ?? "")) set[f] = want[f] ?? "";

  const point = wordsOf(now);
  const say = (f: string) => `${NAMES[f]} ${after[f]}`;
  const gone = NUMBERS.filter((f) => set[f] === "" && after[f]), put = NUMBERS.filter((f) => set[f]);
  const text: string[] = [];
  if (put.length) text.push(`${o.reference} is now ${point}: ${and(put.map((f) => `${NAMES[f]} ${set[f]}${after[f] ? ` (was ${after[f]})` : ""}`))}.`);
  if (gone.length) {
    const why = clash ? `${o.reference} has another part's number now` : now.otherFootprint ? `${o.reference}'s footprint is of no package ${cell.name} has` : !now.fits ? `${cell.name} has no ${point}` : `${cell.name} gives no number for ${point}`;
    text.push(`${why}, so ${o.reference}'s ${and(gone.map(say))} ${gone.length > 1 ? "were" : "was"} taken off.${now.fits || clash ? "" : others(cell, was, now)} Undo brings ${gone.length > 1 ? "them" : "it"} back.`);
  }
  if (byHand.length) text.push(`${o.reference}'s ${and(byHand.map((f) => `${NAMES[f]} ${after[f]}`))} ${byHand.length > 1 ? "aren't" : "isn't"} from the library and stayed: check that ${byHand.length > 1 ? "they fit" : "it fits"} ${point}.`);
  const binding = moved && now.fits ? { parameters: { ...o.binding.parameters, ...now.params }, ...(now.package ? { package: now.package } : {}), ...gives(now.sourcing, after["Footprint"]) } : undefined;
  if (!Object.keys(set).length && !text.length && !binding) return undefined;
  return { set, ...(binding ? { binding } : {}), ...(text.length ? { text: text.join(" ") } : {}), ...(byHand.length ? { check: byHand } : {}) };
}

export interface UpdatedPart {
  /** Where the new version has the part: to place it with. Undefined: it has no such point, and `keep` says what the part is. */
  point?: { parameters: Record<string, string> };
  package?: string;
  /** Fields that stay as they are on the part, whatever the new version writes there. */
  keep: Record<string, string>;
  /** Order fields that go: the library's own, which it doesn't give for this part any more. */
  drop: string[];
  notes: string[];
}

/**
 * A placed part taken to another version of its cell (`libraries.updateParts`): what a person typed on it stays (a
 * value, a rating, a footprint, an order number), whether the new version has it or not; what the library gave is the
 * new version's. `old`: the version it was made with, where it is still known.
 */
export function updatedPart(o: {
  reference: string; library: string; cell: LibraryCell; old?: LibraryCell | undefined; binding: Pick<PartBinding, "parameters" | "package" | "gave">;
  fields: Fields; footprints?: Readonly<Record<string, PartFootprint>> | undefined;
}): UpdatedPart {
  const { cell, fields, binding, reference: ref } = o, kept = o.footprints ?? {}, keep: Record<string, string> = {}, notes: string[] = [];
  const old = o.old ? pointOf(o.library, o.old, binding, fields, kept) : undefined;
  // What the library itself had put there is not a person's: the new version may say it better.
  const mine = (k: string, v: string | undefined) => !!v && (binding.parameters[k] === undefined || !same(v, binding.parameters[k]!));
  const params: Record<string, string> = {};
  for (const [k, def] of Object.entries(cell.parameters)) {
    if (k === PACKAGE_PARAM) continue;
    const f = fieldOf(cell, k, fields), typed = f ? fields[f]?.trim() : undefined, v = mine(k, typed) ? typed : def.fixed ? undefined : binding.parameters[k] ?? typed;
    if (v !== undefined) params[k] = v;
    if (f && mine(k, typed)) keep[f] = fields[f]!;
  }
  // A footprint is a person's when it is neither the one the library gave nor one it has.
  const fp = fields["Footprint"]?.trim() ?? "", exact = (c: LibraryCell | undefined) => !!c && Object.values(cellPackages(c)).some((p) => p.footprint === fp);
  const librarys = !fp || binding.gave?.["Footprint"] === fp || exact(cell) || exact(o.old) || Object.hasOwn(kept, fp);
  const pkg = (fp && packageOf(o.library, cell, fp, binding.package, kept)) || old?.package || (binding.package && cellPackages(cell)[binding.package] ? binding.package : undefined);
  const variant = !librarys && Object.values(cellPackages(cell)).some((p) => !!p.footprint && fp.startsWith(`${p.footprint}_`));
  const packaged = Object.keys(cellPackages(cell)).length > 0;
  if (!librarys) keep["Footprint"] = fields["Footprint"]!;
  const now = pointOf(o.library, cell, { parameters: params, ...(pkg ? { package: pkg } : {}) }, Object.values(cell.parameters).some((p) => p.field === "Value") ? {} : { Value: fields["Value"] ?? "" }, kept);
  // Of another footprint than its packages the library can't say what is ordered; a hand-solder variant is the same part.
  const fits = now.fits && (librarys || variant || !packaged);

  // Not in the new version any more: the part stays what it is.
  if (!fits) for (const k of Object.keys(params)) { const f = fieldOf(cell, k, fields); if (f && fields[f]?.trim()) keep[f] = fields[f]!; }

  const sourcing = fits ? now.sourcing : {}, drop: string[] = [], put: string[] = [], gone: string[] = [], own: string[] = [];
  const has = (f: string) => fields[f]?.trim() ?? "";
  const theirs = (f: string) => !!has(f) && binding.gave?.[f] !== has(f) && old?.sourcing[f] !== has(f) && !isLibrarys(cell, now, f, has(f)) && !(o.old && isLibrarys(o.old, old!, f, has(f)));
  // Another number than the library has here: the library's others would be a second part's.
  const clash = NUMBERS.some((f) => theirs(f) && sourcing[f] !== undefined);
  for (const f of [...NUMBERS, SOURCING_FIELDS.manufacturer, SOURCING_FIELDS.jlc]) {
    const number = (NUMBERS as readonly string[]).includes(f);
    if (theirs(f)) {
      keep[f] = fields[f]!;
      // Nothing to look at where the library never had one (a generic part); a part from before `gave` can't say.
      if (number && (sourcing[f] !== undefined || (binding.gave ? binding.gave[f] !== undefined : o.library !== GENERIC_LIBRARY))) own.push(f);
    } else if (clash ? !has(f) || sourcing[f] !== has(f) : sourcing[f] === undefined) {
      drop.push(f);
      if (number && has(f)) gone.push(f);
    } else if (number && has(f) && sourcing[f] !== has(f)) put.push(f);
  }
  const point = wordsOf(now), names = (fs: string[]) => and(fs.map((f) => `${NAMES[f]} ${has(f)}`));
  if (!fits) notes.push(now.fits ? `${ref} keeps its footprint ${fp}, which is of no package ${cell.name} has.` : `${ref} stays ${point}, which ${cell.name} doesn't have.`);
  if (put.length) notes.push(`${ref}: ${and(put.map((f) => `${NAMES[f]} ${sourcing[f]} (was ${has(f)})`))}.`);
  if (gone.length) notes.push(`${ref}'s ${names(gone)} ${gone.length > 1 ? "were" : "was"} taken off: ${clash ? "it has another part's number" : `${cell.name} doesn't give ${gone.length > 1 ? "them" : "it"} for ${point}`}.`);
  if (own.length) notes.push(`${ref}'s ${names(own)} ${own.length > 1 ? "aren't ones" : "isn't one"} ${cell.name} gives and stayed: check that ${own.length > 1 ? "they fit" : "it fits"} ${point}.`);
  return { ...(fits ? { point: { parameters: now.params } } : {}), ...(pkg ? { package: pkg } : {}), keep, drop, notes };
}
