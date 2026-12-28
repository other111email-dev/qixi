/**
 * What a part is bought as: the fields that name one part of one maker (part number, maker, distributor and JLC
 * numbers, datasheet), and what a config does to them (batch 52). A config that puts another part in a place must not
 * keep the drawn part's numbers: the BOM and the JLC files would order the old part. And numbers that may be another
 * part's, or that were left out, are said: Qixi can't know whether a number is still the right one.
 */
import { DISTRIBUTOR_FIELD_NAMES, MANUFACTURER_FIELDS, MPN_FIELDS } from "./parts.ts";

const bare = (s: string) => s.toLowerCase().replace(/[\s_.#/()-]+/g, "");
/** Names with one meaning in the lists other code writes and reads (parts.ts; @zhinu/board jlc.ts `LCSC_FIELDS`), as written there: "manf#" is a number, "manf" a maker. */
const LISTED = new Map<string, string>([
  ...MANUFACTURER_FIELDS.map((n) => [n.toLowerCase(), "maker"] as const),
  ...Object.entries(DISTRIBUTOR_FIELD_NAMES).flatMap(([shop, names]) => names.map((n) => [n.toLowerCase(), bare(shop)] as const)),
  ...MPN_FIELDS.map((n) => [n.toLowerCase(), "mpn"] as const),
]);
const NUMBER = "(?:pn|partnumber|partnum|partno|part|number|num|no|sku|ordercode|ordernumber|orderno|code|stockcode|stockno)";
const SHOP_WORDS: [string, RegExp][] = [
  ["lcsc", new RegExp(`^(?:lcsc|jlc|jlcpcb)${NUMBER}?$`)],
  ["digikey", new RegExp(`^(?:digikey|dk)${NUMBER}?$`)],
  ...["mouser", "allied", "farnell", "newark", "element14", "tme", "arrow", "avnet", "reichelt", "conrad", "rscomponents"].map((s): [string, RegExp] => [s, new RegExp(`^${s}${NUMBER}?$`)]),
  // "RS" alone is a resistance as often as a shop.
  ["rscomponents", new RegExp(`^rs${NUMBER}$`)],
];

/**
 * What a field says about buying the part: "mpn" (the maker's number), a shop's name or "supplier" (its number there),
 * "maker", "datasheet", "supplier name", "jlc class"; undefined for any other field. A second one of its kind
 * ("Manufacturer Part Number 2", as Altium writes them) is a kind of its own ("mpn 2").
 */
export const buyKind = (field: string): string | undefined => byName(kindNames, field, kindOfName);
/** Field names are few and asked for again and again: each is worked out once. */
function byName<T>(had: Map<string, T>, field: string, f: (field: string) => T): T {
  if (had.has(field)) return had.get(field)!;
  if (had.size > 5000) had.clear();
  const v = f(field);
  had.set(field, v);
  return v;
}
const kindNames = new Map<string, string | undefined>(), ratingNames = new Map<string, string | undefined>();
function kindOfName(field: string): string | undefined {
  const listed = LISTED.get(field.trim().toLowerCase());
  if (listed) return listed;
  const all = bare(field), nth = /^(.*[a-z])([1-9])$/.exec(all.replace(/^(supplier|vendor|distributor|manufacturer|mfr|mfg)([1-9])(.+)$/, "$1$3$2"));
  const name = nth ? nth[1]! : all, more = nth && nth[2] !== "1" ? ` ${nth[2]}` : "";
  if (/^(?:mpn|(?:manufacturer|manufacturers|mfr|mfrs|mfg|mfgr|mf|manf|maker)(?:pn|part|partnumber|partnum|partno)|partnumber|partnum|partno|pn)$/.test(name)) return `mpn${more}`;
  // As Digi-Key's KiCad library, SnapEDA and Mouser's loader write them: "Part #" is a number, "Part" may be anything; MP and MF.
  if (/^part\s*#$/i.test(field.trim()) || field.trim() === "MP" || name === "componentmanufacturerpartnumber") return "mpn";
  if (field.trim() === "MF") return "maker";
  if (/(?:detailpage|datasheetlink|producturl|productpage|purchaseurl|pricestock|priceandstock)$/.test(name)) return `link ${name}`;
  if (/^(?:company|internal|house|inhouse)(?:pn|part|partnumber|partno)$/.test(name)) return "company number";
  for (const [shop, re] of SHOP_WORDS) if (re.test(name) || re.test(all)) return shop;
  if (/^(?:supplier|vendor|distributor)(?:pn|part|partnumber|partnum|partno|sku|ordercode)$/.test(name) || /^(?:spn|sku|ordercode|ordernumber|orderno|stockcode)$/.test(name)) return `supplier${more}`;
  if (/^(?:manufacturer|mfr|mfg|mfgr|maker|manufacturername|mfrname|mfgname)$/.test(name)) return `maker${more}`;
  if (/^(?:supplier|vendor|distributor)(?:name)?$/.test(name)) return `supplier name${more}`;
  if (/^datasheet(?:url|link)?$/.test(name)) return `datasheet${more}`;
  return name === "jlcclass" ? "jlc class" : undefined;
}
const NOT_A_NUMBER = /^(?:maker|supplier name|datasheet|jlc class|link )/;

const filled = (v: string | undefined): v is string => !!v?.trim() && v.trim() !== "~";
/** Does this field carry a number a part is ordered by? */
export const isOrderNumber = (field: string) => {
  const k = buyKind(field);
  return k !== undefined && !NOT_A_NUMBER.test(k);
};
/** Does this field belong to one part of one maker (so it goes when the part does)? */
export const isBoughtAs = (field: string) => buyKind(field) !== undefined;
/** Is this the maker's part number? */
export const isMpnField = (field: string) => buyKind(field) === "mpn";

/** Is it a number a part is ordered by, not only a class or a maker? */
/** The numbers a part has at shops, for one without a maker's number, in words: "LCSC C22". */
export const shopNumbers = (fields: Record<string, string>): string[] =>
  [...new Set(Object.entries(fields).flatMap(([k, v]) => { const kind = kindOfField(k, v); return kind && kind !== "mpn" && givesNumber(k, v) ? [shopNumber(kind, v)] : []; }))].sort();
export const shopNumber = (kind: string, value: string) => `${{ lcsc: "LCSC", digikey: "Digi-Key", rscomponents: "RS" }[kind] ?? kind[0]!.toUpperCase() + kind.slice(1)} ${value.trim()}`;
export const givesNumber = (field: string, value: string) => filled(value) && !NOT_A_NUMBER.test(kindOfField(field, value) ?? "maker");
/** The kind of a filled field: "JLC: Basic" is a class, only C and digits is a number of LCSC's. */
export const kindOfField = (field: string, value: string) => {
  const kind = buyKind(field);
  return kind === "lcsc" && filled(value) && !/^C\d{1,9}$/i.test(value.trim()) ? "jlc class" : kind;
};
/** Which name counts when a part has several of a kind: MPN, then what says it is the maker's, then a plain "Part Number", which may be a company's own. */
const rank = (field: string) => (/^mpn1?$/.test(bare(field)) ? 0 : /^(?:man|mfr|mfg|mf|maker)/.test(bare(field)) ? 1 : 2);

/** A part's number of one kind ("mpn", "lcsc"), under whichever name it has. What lists a part reads it with this, never by a field's name. */
export const numberOf = (fields: Record<string, string>, kind: string): string | undefined =>
  Object.entries(fields).filter(([k, v]) => filled(v) && kindOfField(k, v) === kind).sort(([a], [b]) => rank(a) - rank(b))[0]?.[1].trim();

/** The same value written another way ("10 k", "10K" and "10k"; "10µF" and "10uF"). m and M are not the same. */
export function sameWritten(a: string, b: string): boolean {
  const plain = (s: string) => s.replace(/\s+/g, "").replace(/(\d)K/g, "$1k").replace(/[µμ]/g, "u");
  return plain(a) === plain(b);
}

const RATING_WORDS = /voltage|tolerance|power|wattage|dielectric|current|temperature|tempco|frequency|impedance|resistance|inductance|capacitance|ripple|saturation/;
/** The parameters Zhinü's own library has beside the value, and short names other tools write. */
const RATING_NAMES = new Set(["vds", "vdss", "vce", "vceo", "id", "ic", "gbw", "load", "esr", "dcr", "tcr", "tol", "volt", "volts", "watt", "watts", "amps", "hfe", "vf", "vr", "vz", "grade"]);
/** What a field rates the part for ("Voltage Rating", "Voltage - Rated" → "voltage"); undefined: another kind of field. A part of another rating is another part. */
export const ratingOf = (field: string): string | undefined => byName(ratingNames, field, ratingOfName);
function ratingOfName(field: string): string | undefined {
  if (/^(?:sim\.|zhinu_|jlc)/i.test(field.trim()) || isBoughtAs(field)) return undefined;
  const name = bare(field).replace(/[^a-z0-9]/g, "");
  if (RATING_NAMES.has(name)) return name.startsWith("volt") ? "voltage" : name.startsWith("watt") ? "power" : name === "amps" ? "current" : name === "tol" ? "tolerance" : name;
  if (!RATING_WORDS.test(name)) return undefined;
  return name.replace(/rated|ratings?|maximum|max|nominal|watts?$|volts?$|amps?$/g, "").replace("wattage", "power") || name;
}
/** By what it is rated for; two fields that say one thing differently ("Voltage" 10V, "Voltage Rating" 50V) are both in it. */
export function ratingsOf(fields: Record<string, string>): { ratings?: Record<string, string> } {
  const out = new Map<string, string[]>();
  for (const [k, v] of Object.entries(fields)) {
    const r = filled(v) ? ratingOf(k) : undefined, had = r === undefined ? undefined : (out.get(r) ?? []);
    if (r !== undefined && !had!.some((x) => sameRating(x, v))) out.set(r, [...had!, v.trim()]);
  }
  return out.size ? { ratings: Object.fromEntries([...out].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, v.sort().join(" / ")])) } : {};
}
/** "±1 %" and "1%", "10 V" and "10v"; m and M are not the same. */
export const plainRating = (s: string) => s.replace(/\s+|±|\+\/-/g, "").replace(/[A-LN-Z]/g, (x) => x.toLowerCase()).replace(/[µμ]/g, "u");
export const sameRating = (a = "", b = "") => plainRating(a) === plainRating(b);

/** What a part is, as far as buying it goes: a number is right for the identity it was given for, and for no other. */
export interface PartIdentity {
  /** Another cell or library part in the drawn one's place, by name; `null`: the drawn part. */
  place: string | null;
  /** The config of its own cell it is built as ("brass"); none: as its cell is by default. */
  own?: string;
  value: string;
  footprint: string;
  /** What it is rated for (voltage, tolerance, power…), by `ratingOf`; what isn't said is left out. */
  ratings?: Record<string, string>;
}
const ratingsApart = (a: PartIdentity, b: PartIdentity) => [...new Set([...Object.keys(a.ratings ?? {}), ...Object.keys(b.ratings ?? {})])].filter((k) => !sameRating(a.ratings?.[k], b.ratings?.[k]));
export const sameIdentity = (a: PartIdentity, b: PartIdentity) => ratingsApart(a, b).length === 0 && a.place === b.place && (a.own ?? "") === (b.own ?? "") && sameWritten(a.value, b.value) && a.footprint.trim() === b.footprint.trim();

/** What one config does to a part (its bases come before it as steps of their own). */
export interface BoughtStep {
  /** The config's name, for what is said. */
  config?: string;
  /** The fields it sets. */
  fields?: Record<string, string>;
  /**
   * What is in the part's place from here on: another cell (its Value is the cell's name), or another library part (the
   * drawn value and footprint aren't its own: `value`, and no footprint, until the config gives them); `null` for the
   * drawn part. Left out: as before.
   */
  place?: { cell: string } | { part: string; value: string } | null;
  /** The config of its own cell the part gets. */
  own?: string;
  /** By field: what the part was when the config was given that number (`CellRowChange.givenFor`). A field without one is taken as given for the part as it is. */
  givenFor?: Record<string, PartIdentity>;
  /** By field: "checked by an agent (its model)" or "given by an agent (…)", where no person has given or checked the number. */
  checkedBy?: Record<string, string>;
}

/** One number (or maker, shop, datasheet) of a part, and whether it is this part's. */
export interface PartNumber {
  kind: string;
  field: string;
  value: string;
  /** Who gave it: a config by name, the board, or (none) the drawing. */
  by?: string;
  onBoard?: true;
  /**
   * `valid`: given for the part as it is in this config. `unsure`: still listed, but given for another value, footprint or
   * own config, or not together with the others. `out`: another part's, so left out.
   */
  state: "valid" | "unsure" | "out";
}

export interface BoughtAs {
  /** The part's fields: everything it is ordered, placed and simulated by. */
  fields: Record<string, string>;
  identity: PartIdentity;
  numbers: PartNumber[];
  /** Every number listed was given for this very part, together; or nothing about the part changed. */
  sure: boolean;
  /** Numbers a config has without a word of what they were given for (an older file, or written by hand): taken as this part's. */
  unmarked?: true;
  /** What agents did with the numbers listed here ("checked by an agent (its model)"), where no person has checked them. */
  agents?: string[];
  /** How the part has changed since the cell or library part that is there now was put there (or since it was drawn): "Value 10k → 22k". Its own config apart. The numbers that cell or library part has of its own aren't this part's then. */
  since: string[];
  /** What to check before ordering, in words (without the designator): why it isn't sure, and what was left out. */
  say?: string;
}

interface Claim {
  kind: string;
  field: string;
  value: string;
  id: PartIdentity;
  /** Claims made together: the drawing's, or one config's. */
  group: number;
  by?: string;
  onBoard?: true;
  /** It stands in a config whose part has become another since: what the part was when it was given. */
  was?: PartIdentity;
  unmarked?: true;
  checkedBy?: string;
}

/** The numbers that were given for one identity: the last of each kind; those from before its maker's number changed are another part's. */
function claimsFor(claims: readonly Claim[], id: PartIdentity): Claim[] {
  const here = claims.filter((c) => sameIdentity(c.id, id)), last = new Map<string, number>();
  for (const c of here) last.set(c.kind, Math.max(c.group, last.get(c.kind) ?? 0));
  const now = here.filter((c) => c.group === last.get(c.kind) && filled(c.value)), mpn = now.find((c) => c.kind === "mpn");
  const other = mpn && here.some((c) => c.kind === "mpn" && filled(c.value) && c.group < mpn.group && !now.some((x) => x.kind === "mpn" && x.value === c.value));
  return other ? now.filter((c) => c.group >= mpn.group) : now;
}
const isNumber = (c: { kind: string }) => !NOT_A_NUMBER.test(c.kind);
/** A maker counts when it comes to whether numbers belong together; a shop's name or a datasheet doesn't. */
const tells = (c: { kind: string }) => isNumber(c) || c.kind.startsWith("maker");

/**
 * **The one rule for what a part is ordered as** (batch 52, 54). A number belongs to the identity it was given for: the cell
 * or library part, its own config, its value, its footprint and what it is rated for (voltage, tolerance…). A config that changes any of them without giving a number
 * makes the part not sure; so does one that changes one number and leaves the others. Everything that lists parts (the
 * BOM window, its files, JLC's, KiCad's, an agent's answer) lists `fields` and says `say`; nothing decides by itself.
 *
 * - The numbers given for the part as it is now are listed. Giving a number again that it already has means it is the same
 *   part: what was given with that number goes with it.
 * - When there are none, the last ones of the same cell or library part are listed, and it is said that they may not fit.
 * - Everything else is left out, and named.
 * - A number that stays in a config while its part changes (its value, the option's choice, its base, the drawing) is
 *   known by what it was given for (`givenFor`): not sure, or left out when another cell or library part is there now.
 *
 * `board`: numbers only the board's footprint has (the schematic has none of the kind): given for the drawn part.
 */
export function boughtAs(drawn: Record<string, string>, steps: readonly BoughtStep[], board: Record<string, string> = {}): BoughtAs {
  const first: PartIdentity = { place: null, value: drawn["Value"] ?? "", footprint: drawn["Footprint"] ?? "", ...ratingsOf(drawn) };
  const claims: Claim[] = [], ids: PartIdentity[] = [first];
  let placed = first; // the part as it was when what is in the place now was put there
  const claim = (fields: Record<string, string>, id: PartIdentity, group: number, more: Pick<Claim, "by" | "onBoard"> = {}, givenFor?: Record<string, PartIdentity>, checked?: Record<string, string>) => {
    for (const [field, value] of Object.entries(fields)) {
      const kind = kindOfField(field, value), was = filled(value) ? givenFor?.[field] : undefined, one = { kind: kind!, field, value: value.trim(), group, ...more, ...(checked?.[field] ? { checkedBy: checked[field] } : {}) };
      if (!kind) continue;
      // "Basic" written over an LCSC number: the field can hold one of them, so the number is taken away.
      if (kind === "jlc class" && buyKind(field) === "lcsc" && claims.some((c) => c.kind === "lcsc" && c.field === field && filled(c.value)) && numberOf(fields, "lcsc") === undefined) claims.push({ ...one, kind: "lcsc", field, value: "", id });
      if (was && !sameIdentity(was, id)) claims.push({ ...one, id: was });
      if (was && was.place !== id.place) strays.push({ ...one, id: was });
      if (!was || was.place === id.place) claims.push({ ...one, id, ...(was && !sameIdentity(was, id) ? { was } : {}), ...(!was && group && filled(value) && isNumber({ kind }) ? { unmarked: true as const } : {}) });
    }
  };
  claim(Object.fromEntries(Object.entries(drawn).filter(([, v]) => filled(v))), first, 0);
  const has = new Set(claims.map((c) => c.kind));
  claim(Object.fromEntries(Object.entries(board).filter(([k, v]) => filled(v) && !has.has(kindOfField(k, v) ?? ""))), first, 0, { onBoard: true });

  /** Numbers standing in a config for another cell or library part than the one that is there now (`givenFor`). */
  let strays: Claim[] = [];
  const wrote = new Map<string, number>(); // the last config that gave a number of a kind for the part it has there
  let id = first, isCell = false, rest = Object.fromEntries(Object.entries(drawn).filter(([k, v]) => !isBoughtAs(k) || !filled(v)));
  /** What is listed for `at`, and whether it was given for it. */
  const listed = (at: PartIdentity): { claims: Claim[]; doubt: boolean } => {
    const now = claimsFor(claims, at);
    if (now.some(isNumber)) return { claims: now, doubt: now.some((c) => c.was && isNumber(c)) };
    const gone = new Set(claims.filter((c) => sameIdentity(c.id, at) && !filled(c.value)).map((c) => c.kind)), own = new Set(now.map((c) => c.kind));
    for (const was of [...ids].reverse()) {
      if (was.place !== at.place || sameIdentity(was, at)) continue;
      const old = claimsFor(claims, was);
      if (old.some(isNumber)) {
        const left = old.filter((c) => !gone.has(c.kind) && !own.has(c.kind));
        return { claims: [...now, ...left], doubt: left.some(isNumber) };
      }
    }
    return { claims: now, doubt: false };
  };

  steps.forEach((s, i) => {
    const place = s.place === undefined ? id.place : s.place === null ? null : "cell" in s.place ? s.place.cell : s.place.part, moved = place !== id.place;
    const before = listed(id).claims;
    let { value, footprint } = id;
    if (moved && s.place) [value, footprint] = "cell" in s.place ? [s.place.cell, footprint] : [s.place.value, ""];
    else if (moved) [value, footprint] = [first.value, first.footprint];
    // A cell's Value is its name, whatever a config says.
    if (s.place !== undefined) isCell = !!s.place && "cell" in s.place;
    if (!isCell) value = s.fields?.["Value"] ?? value;
    footprint = s.fields?.["Footprint"] ?? footprint;
    const own = s.own ?? (moved ? undefined : id.own);
    // Another cell or library part isn't rated as the drawn one is, and the drawn one again is.
    if (moved) rest = { ...Object.fromEntries(Object.entries(rest).filter(([k]) => ratingOf(k) === undefined)), ...(place === null ? Object.fromEntries(Object.entries(drawn).filter(([k]) => ratingOf(k) !== undefined)) : {}) };
    const set = s.fields ?? {};
    id = { place, ...(own ? { own } : {}), value, footprint, ...ratingsOf({ ...rest, ...set }) };
    ids.push(id);
    if (moved) placed = place === null ? first : id;
    if (moved) strays = [];
    const group = i + 1, by = s.config === undefined ? {} : { by: s.config };
    // The same number again: the same part, so what came with it goes along, unless another maker's number is given.
    const given = new Map<string, string[]>();
    for (const [k, v] of Object.entries(set)) {
      const kind = kindOfField(k, v), was = s.givenFor?.[k];
      if (kind && isNumber({ kind }) && filled(v) && (!was || sameIdentity(was, id))) given.set(kind, [...(given.get(kind) ?? []), v.trim()]);
    }
    for (const kind of given.keys()) wrote.set(kind, group);
    const again = before.filter((c) => given.get(c.kind)?.includes(c.value)), mpns = before.filter((c) => c.kind === "mpn");
    if (again.length && !(given.has("mpn") && mpns.length && !again.some((c) => c.kind === "mpn"))) {
      const groups = new Set(again.map((c) => c.group)), kinds = new Set(Object.entries(set).map(([k, v]) => kindOfField(k, v))), written = new Set(Object.keys(set));
      for (const c of before) if (groups.has(c.group) && !kinds.has(c.kind) && !written.has(c.field)) {
        const { was, unmarked: _u, ...one } = c;
        // Not together with it, when that one was given for another part than this one was.
        const from = was ?? c.id, together = again.some((a) => a.group === c.group && sameIdentity(a.was ?? a.id, from));
        claims.push({ ...one, id, group, ...(together || sameIdentity(from, id) ? {} : { was: from }) });
      }
    }
    claim(set, id, group, by, s.givenFor, s.checkedBy);
    rest = { ...rest, ...Object.fromEntries(Object.entries(set).filter(([k]) => !isBoughtAs(k))) };
  });

  const now = listed(id), telling = now.claims.filter(tells), newest = Math.max(...telling.map((c) => c.group));
  const mixed = !now.doubt && now.claims.some(isNumber) && telling.some((c) => c.group !== newest);
  const older = mixed ? telling.filter((c) => c.group !== newest) : [];
  // Left out: the numbers the part had before, of a kind it has no number of now.
  const kinds = new Set(now.claims.map((c) => c.kind)), cleared = new Map(claims.filter((c) => sameIdentity(c.id, id) && !filled(c.value)).map((c) => [c.kind, c.group]));
  const out = new Map<string, Claim>();
  const back = sameIdentity(id, first); // the drawn part again: another part's numbers in between aren't missed
  for (const c of claims) if (filled(c.value) && !kinds.has(c.kind) && (!back || c.group === 0)) out.set(`${c.kind} ${c.field}`, c);
  for (const c of strays) if (!((wrote.get(c.kind) ?? -1) >= c.group) && !now.claims.some((x) => x.kind === c.kind && x.value === c.value)) out.set(`${c.kind} ${c.field}`, c);
  const left = [...out.values()].filter((c) => isNumber(c) && !((cleared.get(c.kind) ?? -1) >= c.group));

  const says: string[] = [], words = (cs: readonly Claim[]) => cs.map((c) => `${c.field} ${c.value}`).join(", ");
  const whose = (cs: readonly Claim[]) => {
    const from = [...new Set(cs.map((c) => c.by))], many = cs.length > 1 ? "s" : "";
    return `${from.length > 1 ? "numbers given before" : from[0] === undefined ? `the drawn part's number${many}` : `the number${many} of config ${from[0]}`}${cs.length && cs.every((c) => c.onBoard) ? ", which only the board has" : ""}`;
  };
  const changes = (a: PartIdentity) => [
    ...((a.own ?? "") !== (id.own ?? "") ? [`its own config ${a.own ?? "(none)"} → ${id.own ?? "(none)"}`] : []),
    ...(sameWritten(a.value, id.value) ? [] : [`Value ${a.value.trim() || "(none)"} → ${id.value.trim() || "(none)"}`]),
    ...ratingsApart(a, id).map((k) => `${k[0]!.toUpperCase()}${k.slice(1)} ${a.ratings?.[k] || "(not given)"} → ${id.ratings?.[k] || "(not given)"}`),
    ...(a.footprint.trim() === id.footprint.trim() ? [] : [`Footprint ${a.footprint.trim() || "(none)"} → ${id.footprint.trim() || "(none)"}`]),
  ];
  const doubted = now.doubt ? now.claims.filter((c) => isNumber(c) && (c.was || !sameIdentity(c.id, id))) : [];
  const number = now.claims.some(isNumber), was = claims.some((c) => c.group === 0 && isNumber(c));
  if (doubted.length) says.push(`${changes(doubted[0]!.was ?? doubted[0]!.id).join(", ")}, but still ordered as ${words(doubted)}, ${whose(doubted)}: check it, or give the config its own`);
  else if (mixed) says.push(`${words(telling.filter((c) => c.group === newest))} ${"by" in telling.find((c) => c.group === newest)! ? "is the config's own" : "is given"}, but ${words(older)} ${older.length > 1 ? "are" : "is"} still ${whose(older)}: check that it is the same part, or give the config all of them`);
  else if (!number && id.place !== null && left.length) says.push(`${id.place}${id.own ? ` (${id.own})` : ""} is in its place and the config gives no part number for it (left out: ${words(left)})`);
  else if (!number && left.length) says.push(`another part than its numbers were given for, and no part number for it (left out: ${words(left)})`);
  else if (!number && !back) says.push("another part than drawn, and no part number: give the config one if you order by it");
  else if (!number && was) says.push("the config takes its part number away and gives no other");
  const sure = !says.length;
  if (left.length && number) says.push(`another part than before, so ${words(left)} ${left.length > 1 ? "were" : "was"} left out: give the config its own if you order by it`);

  const unsure = new Set([...doubted, ...older]);
  const show = (c: Claim, state: PartNumber["state"]): PartNumber => ({ kind: c.kind, field: c.field, value: c.value, ...(c.by !== undefined ? { by: c.by } : {}), ...(c.onBoard ? { onBoard: true } : {}), state });
  const names = new Set(now.claims.map((c) => c.field));
  const fields: Record<string, string> = Object.fromEntries(Object.entries(rest).filter(([k]) => !names.has(k) && k !== "Value" && k !== "Footprint"));
  if ("Value" in rest || id.value) fields["Value"] = id.value;
  if (id.footprint || ("Footprint" in rest && id.place === null)) fields["Footprint"] = id.footprint;
  for (const c of now.claims) fields[c.field] = c.value;
  now.claims.sort((a, b) => (a.kind === b.kind ? rank(a.field) - rank(b.field) : 0));
  const unmarked = now.claims.some((c) => c.unmarked && !unsure.has(c));
  const agents = [...new Set(now.claims.flatMap((c) => (c.checkedBy && isNumber(c) && !unsure.has(c) ? [c.checkedBy] : [])))];
  return { fields, identity: id, since: changes({ ...placed, own: id.own }), ...(unmarked ? { unmarked } : {}), ...(agents.length ? { agents } : {}), numbers: [...now.claims.map((c) => show(c, unsure.has(c) ? "unsure" : "valid")), ...left.map((c) => show(c, "out"))], sure, ...(says.length ? { say: says.join("; ") } : {}) };
}

/** Fields without what they were bought as: for a place that gets another cell or config by hand, whose numbers those weren't. */
export const withoutNumbers = <C extends { fields?: Record<string, string> }>(change: C): C => {
  const { fields, ...rest } = change as C & { givenFor?: unknown }, kept = Object.entries(fields ?? {}).filter(([k]) => !isBoughtAs(k));
  delete rest.givenFor;
  return { ...rest, ...(kept.length ? { fields: Object.fromEntries(kept) } : {}) } as C;
};

/** What is said of parts, one line for the parts of which the same is said. */
export interface PartSaying {
  refs: string[];
  text: string;
}
export function gathered(list: readonly PartSaying[]): PartSaying[] {
  const by = new Map<string, Set<string>>();
  for (const { refs, text } of list) by.set(text, new Set([...(by.get(text) ?? []), ...refs]));
  return [...by].map(([text, refs]) => ({ refs: [...refs].sort((a, b) => a.localeCompare(b, "en", { numeric: true })), text }));
}

/** How the refusal of a JLC package begins when the board has another cell's layout in a block's place (`fab.jlc`): a person may go on. */
export const JLC_DRAWN_IN_PLACE = "Not written:";
