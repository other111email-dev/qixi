/**
 * Part search results (PLAN §5.12, D0092, D0101): one model for parts found at
 * distributors (Digi-Key, Mouser, Nexar/Octopart), in the small local cache of
 * parts someone looked at or used, in the open design, or in the libraries.
 * Distributor adapters live on a host (packages/server/src/parts); this file
 * is portable (D0019): merging, prices at a quantity, lifecycle, the cache's
 * data and search, the results as a Zhinü table, and the fields "Use this
 * part" sets.
 */
import type { CommandCall } from "./engine.ts";
import type { Project } from "./model.ts";
import { sheetInstances } from "./connectivity.ts";
import type { DataTable, TableColumn } from "./table.ts";
import { kindOf, resultKind, type SearchKind, pinCount } from "./part-kind.ts";
import { hasPartQuery, partQueryScore, partQueryWords } from "./part-query.ts";

/** Version of the result shape and of the cache file (D0013). */
export const PART_SEARCH_SCHEMA_VERSION = 1;

/** Where a result came from: a distributor API, the cache, the open design, or a symbol library. */
export type PartProviderId = "digikey" | "mouser" | "nexar" | "lcsc" | "jlc" | "cache" | "design" | "library";
/** "lcsc": LCSC's own API with the person's key (D0179). "jlc" (not online): the JLC parts list the person imported. */
export const ONLINE_PROVIDERS = ["digikey", "mouser", "nexar", "lcsc"] as const;
export type OnlineProviderId = (typeof ONLINE_PROVIDERS)[number];

/** Normalised lifecycle; `lifecycleText` keeps the distributor's own words. */
export type Lifecycle = "active" | "new" | "nrnd" | "last-buy" | "obsolete" | "unknown";

export interface PriceBreak {
  /** From this quantity up. */
  qty: number;
  /** Unit price at that quantity. */
  price: number;
}

/** One distributor's offer for a part. */
export interface PartOffer {
  /** The seller, as shown: "Digi-Key", "Mouser", "LCSC", "Arrow"… */
  distributor: string;
  /** Their part number (Digi-Key 296-1395-1-ND, Mouser 595-LM358DR, LCSC C7950). */
  sku?: string;
  stock?: number;
  moq?: number;
  /** Packaging (cut tape, reel, tube), when the distributor says. */
  packaging?: string;
  currency?: string;
  prices: PriceBreak[];
  /** Product page at the distributor. */
  url?: string;
  /** Which API told us. */
  via: PartProviderId;
  fetchedAt: string;
  /** JLCPCB assembly: basic / preferred / extended and JLC's own stock, from the JLC parts list (D0179). */
  jlc?: JlcInfo;
}

/** JLC's library type decides the assembly fee: basic parts are on the machines, extended ones are loaded per order. */
export type JlcLibrary = "basic" | "preferred" | "extended";

export interface JlcInfo {
  library: JlcLibrary;
  /** JLC's stock for assembly, as of `asOf`. */
  stock?: number;
  /** When the list it came from was made or imported. */
  asOf: string;
}

export const JLC_LIBRARY_LABEL: Record<JlcLibrary, string> = { basic: "basic", preferred: "preferred extended", extended: "extended" };

/** "Basic", "Extended", "Preferred Extended", "base"… → JlcLibrary. */
export function normJlcLibrary(s: string | undefined): JlcLibrary | undefined {
  const t = (s ?? "").trim().toLowerCase();
  if (!t) return undefined;
  if (/prefer/.test(t)) return "preferred";
  if (/^bas(e|ic)/.test(t)) return "basic";
  if (/^ext/.test(t)) return "extended";
  return undefined;
}

/** What the imported JLC parts list holds (D0179). */
export type JlcListStatus = { imported: false } | { imported: true; source: string; importedAt: string; parts: number; basic: number; preferred: number; extended: number };

/** The JLC info on a part's LCSC offer, if any. */
export const jlcOf = (r: PartResult): JlcInfo | undefined => r.offers.find((o) => o.jlc)?.jlc;

export interface PartParameter {
  name: string;
  value: string;
}

export interface PartResult {
  /** Stable id for this part across providers: normalised MPN | manufacturer. */
  key: string;
  mpn: string;
  manufacturer: string;
  description?: string;
  package?: string;
  datasheet?: string;
  lifecycle: Lifecycle;
  lifecycleText?: string;
  parameters: PartParameter[];
  offers: PartOffer[];
  /** Every provider that contributed to this result. */
  sources: PartProviderId[];
  /** The oldest fetch time of what's shown (so "stale" is honest). */
  fetchedAt: string;
  /** A library symbol (source "library"): its lib id, for placing it. */
  libId?: string;
  /** Designators in the open design that use this part (source "design"). */
  usedBy?: string[];
  /** What kind of part it is, when the source knows (a library symbol's library and reference; D0209). */
  kind?: SearchKind;
  /** Its number of pins, when the source knows (a library symbol). */
  pins?: number;
}

/** How one provider did on a search. */
export interface ProviderOutcome {
  id: PartProviderId;
  ok: boolean;
  count: number;
  /** A plain message (never a key): "not set up", "rate limited until 14:03", "offline"… */
  message?: string;
}

export interface PartSearchResponse {
  schemaVersion: number;
  query: string;
  qty: number;
  results: PartResult[];
  providers: ProviderOutcome[];
  /** True when no distributor answered: results are only from the cache, the design and the libraries. */
  offline: boolean;
  /** For the person: why there are no online results, and what to do. */
  message?: string;
  at: string;
  /** The search was for this part (`parts.search` with `part`): results are only of its kind and pin count (D0209). */
  for?: { ref: string; kind?: SearchKind; pins?: number; label: string };
  /** Results left out because they don't fit that part, with why ("MUN5330DW1 is a transistor, R1 is a resistor"). */
  hidden?: { result: PartResult; why: string }[];
}

/** A distributor API, as the settings list shows it (never with its key). */
export interface PartProviderInfo {
  id: OnlineProviderId;
  label: string;
  configured: boolean;
  /** What a key consists of (Digi-Key: client id + secret). */
  fields: { key: string; label: string; secret: boolean; optional?: boolean }[];
  /** Where to register for a key. */
  signup: string;
  note: string;
  /** Where the key is kept: the OS keychain (desktop) or a file only you can read in Zhinü's config folder. */
  storage: "keychain" | "config-file";
  addedAt?: string;
  lastError?: string;
}

// ---------- normalising ----------

export const normMpn = (mpn: string) => mpn.toUpperCase().replace(/[\s]+/g, "");

const MFR_NOISE = /\b(inc|incorporated|corp|corporation|co|company|ltd|limited|llc|gmbh|ag|sa|plc|bv|kk|semiconductors?|technology|technologies|electronics?|international|group|holdings?|usa|america)\b/g;
const MFR_ALIASES: Record<string, string> = {
  ti: "texasinstruments", adi: "analogdevices", st: "stmicroelectronics", stmicro: "stmicroelectronics",
  onsemi: "on", nxpusa: "nxp", microchiptechnology: "microchip", maxim: "maximintegrated", vishaydale: "vishay",
  yageo: "yageo", murataelectronics: "murata", samsungelectromechanics: "samsungem", rohm: "rohm",
};

/** A manufacturer name for matching: "Texas Instruments Inc." and "TI" both become "texasinstruments". */
export function mfrKey(name: string): string {
  const k = name.toLowerCase().replace(/&/g, " ").replace(MFR_NOISE, " ").replace(/[^a-z0-9]/g, "");
  return MFR_ALIASES[k] ?? k;
}

export const partKey = (mpn: string, manufacturer: string) => `${normMpn(mpn)}|${mfrKey(manufacturer)}`;

/** A distributor's lifecycle words → our five. */
export function normLifecycle(text: string | undefined): Lifecycle {
  const t = (text ?? "").toLowerCase();
  if (!t) return "unknown";
  if (/obsolete|discontinued|no longer|end of life|eol\b|\beol/.test(t)) return /last|ltb/.test(t) ? "last-buy" : "obsolete";
  if (/last (time )?buy|ltb/.test(t)) return "last-buy";
  if (/not (recommended )?for new|nrnd/.test(t)) return "nrnd";
  if (/new|preliminary|introduc/.test(t)) return "new";
  if (/active|production|in production|stock/.test(t)) return "active";
  return "unknown";
}

export const LIFECYCLE_LABEL: Record<Lifecycle, string> = {
  active: "Active", new: "New", nrnd: "Not for new designs", "last-buy": "Last time buy", obsolete: "Obsolete", unknown: "",
};

/** A price as distributors write it ("$0.45", "0,45 €", "1.234,50") → a number. */
export function parsePrice(s: string | number | undefined): number | undefined {
  if (typeof s === "number") return Number.isFinite(s) ? s : undefined;
  if (!s) return undefined;
  let t = s.replace(/[^\d.,]/g, "");
  if (!t) return undefined;
  // 1.234,50 or 0,45 (comma decimals) vs 1,234.50
  if (/,\d{1,5}$/.test(t) && (!t.includes(".") || t.lastIndexOf(",") > t.lastIndexOf("."))) t = t.replace(/\./g, "").replace(",", ".");
  else t = t.replace(/,/g, "");
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

/** A stock count from "1,234 In Stock" or 1234. */
export function parseStock(s: string | number | undefined | null): number | undefined {
  if (typeof s === "number") return Number.isFinite(s) && s >= 0 ? s : undefined;
  const m = (s ?? "").replace(/[,.\s](?=\d{3}\b)/g, "").match(/\d+/);
  return m ? Number(m[0]) : undefined;
}

// ---------- prices ----------

/** The unit price when buying `qty` (at least the MOQ): the highest break at or under that quantity. */
export function unitPriceAt(offer: PartOffer, qty: number): number | undefined {
  const q = Math.max(qty, offer.moq ?? 1, 1);
  let best: PriceBreak | undefined;
  for (const b of offer.prices) if (b.qty <= q && (!best || b.qty > best.qty)) best = b;
  return best?.price;
}

/** The cheapest offer for buying `qty`: among offers whose MOQ fits and that have the stock, if any. */
export function bestOffer(result: PartResult, qty: number): { offer: PartOffer; price: number } | undefined {
  const priced = result.offers.flatMap((o) => {
    const price = unitPriceAt(o, qty);
    return price === undefined ? [] : [{ offer: o, price }];
  });
  // Prefer what you can buy at that quantity (MOQ fits, in stock), then MOQ fits, then anything priced.
  const fits = priced.filter((x) => (x.offer.moq ?? 1) <= qty);
  const stocked = fits.filter((x) => (x.offer.stock ?? 0) >= qty);
  const pool = stocked.length ? stocked : fits.length ? fits : priced;
  return pool.sort((a, b) => a.price - b.price)[0];
}

export const totalStock = (r: PartResult) => r.offers.reduce((n, o) => n + (o.stock ?? 0), 0);

// ---------- merging ----------

/** Which source's words win when two disagree: the distributor's own API first. */
const RANK: Record<PartProviderId, number> = { digikey: 0, mouser: 1, lcsc: 2, nexar: 3, jlc: 4, cache: 5, design: 6, library: 7 };
/** Provider id of a distributor's own API, to prefer its offer over the same offer seen through Nexar. */
const OWN_API: Record<string, PartProviderId> = { "digi-key": "digikey", digikey: "digikey", mouser: "mouser", lcsc: "lcsc" };
const distKey = (d: string) => d.toLowerCase().replace(/[^a-z]/g, "").replace(/electronics$/, "");

function mergeTwo(a: PartResult, b: PartResult): PartResult {
  const [first, second] = RANK[a.sources[0]!] <= RANK[b.sources[0]!] ? [a, b] : [b, a];
  const offers = new Map<string, PartOffer>();
  for (const o of [...first.offers, ...second.offers]) {
    const k = `${distKey(o.distributor)}|${o.sku ? o.sku.toUpperCase() : `~${o.packaging ?? ""}`}`;
    const had = offers.get(k);
    const own = OWN_API[distKey(o.distributor)];
    if (!had || (o.via === own && had.via !== own)) offers.set(k, had?.jlc && !o.jlc ? { ...o, jlc: had.jlc } : o);
    else if (o.jlc && !had.jlc) offers.set(k, { ...had, jlc: o.jlc });
  }
  const params = new Map<string, PartParameter>();
  for (const p of [...first.parameters, ...second.parameters]) if (!params.has(p.name.toLowerCase())) params.set(p.name.toLowerCase(), p);
  const pick = <K extends keyof PartResult>(k: K) => (first[k] || second[k]) as PartResult[K];
  const lifecycle = first.lifecycle !== "unknown" ? first.lifecycle : second.lifecycle;
  return {
    key: first.key,
    mpn: first.mpn,
    manufacturer: first.manufacturer || second.manufacturer,
    ...(pick("description") ? { description: pick("description") } : {}),
    ...(pick("package") ? { package: pick("package") } : {}),
    ...(pick("datasheet") ? { datasheet: pick("datasheet") } : {}),
    lifecycle,
    ...((lifecycle === first.lifecycle ? first.lifecycleText : second.lifecycleText) ? { lifecycleText: (lifecycle === first.lifecycle ? first.lifecycleText : second.lifecycleText)! } : {}),
    parameters: [...params.values()],
    offers: [...offers.values()],
    sources: [...new Set([...first.sources, ...second.sources])],
    fetchedAt: first.fetchedAt < second.fetchedAt ? first.fetchedAt : second.fetchedAt,
    ...(pick("libId") ? { libId: pick("libId") } : {}),
    ...(pick("kind") ? { kind: pick("kind") } : {}),
    ...(pick("pins") ? { pins: pick("pins") } : {}),
    ...(first.usedBy || second.usedBy ? { usedBy: [...new Set([...(first.usedBy ?? []), ...(second.usedBy ?? [])])] } : {}),
  };
}

/** Same part? Same MPN and the manufacturers match (or one isn't known, or one name is short for the other). */
function samePart(a: PartResult, b: PartResult): boolean {
  if (normMpn(a.mpn) !== normMpn(b.mpn)) return false;
  const x = mfrKey(a.manufacturer), y = mfrKey(b.manufacturer);
  return !x || !y || x === y || x.startsWith(y) || y.startsWith(x);
}

/** Results from several providers, merged per part (MPN + manufacturer), in the order first seen. */
export function mergeResults(lists: PartResult[][]): PartResult[] {
  const out: PartResult[] = [];
  const byMpn = new Map<string, number[]>();
  for (const list of lists) {
    for (const r of list) {
      const idx = byMpn.get(normMpn(r.mpn)) ?? [];
      const hit = idx.find((i) => samePart(out[i]!, r));
      if (hit !== undefined) out[hit] = mergeTwo(out[hit]!, r);
      else {
        idx.push(out.length);
        byMpn.set(normMpn(r.mpn), idx);
        out.push(r);
      }
    }
  }
  // A merged result keeps the key of its first, best-ranked source.
  return out;
}

// ---------- staleness and the cache ----------

/** Prices and stock move daily; after this many days a cached result is flagged stale. */
export const STALE_AFTER_DAYS = 7;
/** The cache keeps at most this many parts (the oldest looked-at go first). */
export const CACHE_MAX_PARTS = 2000;

export function ageDays(at: string, now: string): number {
  return Math.max(0, (Date.parse(now) - Date.parse(at)) / 86_400_000);
}

export function isPartStale(r: Pick<PartResult, "fetchedAt" | "sources">, now: string, days = STALE_AFTER_DAYS): boolean {
  if (r.sources.every((s) => s === "design" || s === "library")) return false; // nothing to go out of date
  return ageDays(r.fetchedAt, now) > days;
}

export interface PartCacheEntry {
  result: PartResult;
  /** Last time someone looked at it (opened its page, datasheet, or details). */
  lookedAt: string;
  /** Last time it was put on a symbol with Use this part. */
  usedAt?: string;
}

/** The cache file (`part-cache.json` in Zhinü's config folder): only parts looked at or used, with their dates. */
export interface PartCache {
  schemaVersion: number;
  entries: Record<string, PartCacheEntry>;
}

export const emptyCache = (): PartCache => ({ schemaVersion: PART_SEARCH_SCHEMA_VERSION, entries: {} });

/** Read a cache file's JSON; an unknown or broken file starts empty (it's only a cache). */
export function loadCache(raw: unknown): PartCache {
  const c = raw as Partial<PartCache> | null;
  if (!c || typeof c !== "object" || c.schemaVersion !== PART_SEARCH_SCHEMA_VERSION || !c.entries || typeof c.entries !== "object") return emptyCache();
  return { schemaVersion: PART_SEARCH_SCHEMA_VERSION, entries: c.entries };
}

/** Remember a part someone looked at or used; the cached copy is marked as from the cache, keeping its fetch date. */
export function cacheRemember(cache: PartCache, result: PartResult, now: string, used = false, max = CACHE_MAX_PARTS): PartCache {
  const prev = cache.entries[result.key];
  const keep: PartResult = { ...result, sources: [...new Set(result.sources.filter((s) => s !== "design" && s !== "library"))] };
  if (!keep.sources.length) return cache; // design and library parts are already on this computer
  const entries = { ...cache.entries, [result.key]: { result: keep, lookedAt: now, ...(used ? { usedAt: now } : prev?.usedAt ? { usedAt: prev.usedAt } : {}) } };
  const keys = Object.keys(entries);
  if (keys.length > max) {
    keys.sort((a, b) => (entries[a]!.usedAt ?? entries[a]!.lookedAt).localeCompare(entries[b]!.usedAt ?? entries[b]!.lookedAt));
    for (const k of keys.slice(0, keys.length - max)) delete entries[k];
  }
  return { schemaVersion: PART_SEARCH_SCHEMA_VERSION, entries };
}

/** VALUE-like parameters of a result, for value words ("10k" = "10 kOhms"). */
const VALUE_PARAMS = /^(value|resistance|capacitance|inductance)$/i;

/**
 * Whether a result matches a query (any case): kind words select the kind, value words its value,
 * the rest rank; not every word has to appear (batch 7 item E, D0219; part-query.ts).
 */
export function matchesQuery(r: PartResult, query: string): boolean {
  return queryScore(r, query) > 0;
}

/** How well a result matches a query (0: not at all), for ordering. */
export function queryScore(r: PartResult, query: string): number {
  const q = partQueryWords(query);
  if (!hasPartQuery(q)) return 0;
  const text = [r.manufacturer, r.description ?? "", r.package ?? "", r.libId ?? "", ...(r.usedBy ?? []), ...r.parameters.map((p) => `${p.name} ${p.value}`), ...r.offers.map((o) => o.sku ?? "")].join(" ");
  return partQueryScore(q, { kind: resultKind(r), name: r.mpn, text, values: r.parameters.filter((p) => VALUE_PARAMS.test(p.name)).map((p) => p.value), package: r.package });
}

/** Cached parts matching a query, each as a "cache" result with its original fetch date. */
export function cacheSearch(cache: PartCache, query: string, limit = 50): PartResult[] {
  return Object.values(cache.entries)
    .filter((e) => matchesQuery(e.result, query))
    .sort((a, b) => (b.usedAt ?? b.lookedAt).localeCompare(a.usedAt ?? a.lookedAt))
    .slice(0, limit)
    .map((e) => ({ ...e.result, sources: ["cache" as const], offers: e.result.offers.map((o) => ({ ...o })) }));
}

// ---------- parts already in the design ----------

export const MPN_FIELDS = ["MPN", "Manufacturer Part Number", "Manufacturer_Part_Number", "Mfr. Part Number", "MFR_PN", "MPN#", "manf#", "Part Number", "PartNumber"];
export const MANUFACTURER_FIELDS = ["Manufacturer", "Manufacturer_Name", "MFR", "Mfr", "manf"];
/**
 * Distributor part-number fields, by distributor: the first name is what Use
 * this part writes when the symbol has none. Same names as the browser
 * tile's part bar (D0104): Digi-Key_PN (Digi-Key's own KiCad library), Mouser_PN,
 * LCSC (read by kicad-jlcpcb-tools and Fabrication-Toolkit).
 */
export const DISTRIBUTOR_FIELD_NAMES: Record<string, string[]> = {
  "Digi-Key": ["Digi-Key_PN", "Digi-Key PN", "Digi-Key Part Number", "DigiKey", "Digikey", "digikey#", "DK"],
  Mouser: ["Mouser_PN", "Mouser PN", "Mouser Part Number", "Mouser", "mouser#"],
  LCSC: ["LCSC", "LCSC Part", "LCSC_PN", "LCSC Part Number", "JLCPCB", "lcsc#"],
};

const fieldOf = (fields: Record<string, string>, names: string[]) => {
  const lower = new Map(Object.keys(fields).map((k) => [k.toLowerCase(), k]));
  for (const n of names) {
    const k = lower.get(n.toLowerCase());
    if (k !== undefined) return k;
  }
  return undefined;
};

/** Parts of the open design that have a manufacturer part number, as results (offline search covers them). */
export function designParts(project: Project, at: string): PartResult[] {
  const out = new Map<string, PartResult>();
  for (const inst of sheetInstances(project)) {
    for (const s of project.sheets[inst.file]!.symbols) {
      const ref = s.annotations.find((a) => a.path === inst.path)?.reference ?? s.fields["Reference"] ?? "";
      if (ref.startsWith("#")) continue;
      const mf = fieldOf(s.fields, MPN_FIELDS);
      const mpn = mf ? s.fields[mf]!.trim() : "";
      if (!mpn || mpn === "~") continue;
      const mfr = s.fields[fieldOf(s.fields, MANUFACTURER_FIELDS) ?? ""]?.trim() ?? "";
      const key = partKey(mpn, mfr);
      const had = out.get(key);
      if (had) {
        if (!had.usedBy!.includes(ref)) had.usedBy!.push(ref);
        continue;
      }
      const ds = s.fields["Datasheet"]?.trim();
      const lib = project.sheets[inst.file]!.libSymbols[s.libId];
      const kind = kindOf({ libId: s.libId, reference: lib?.fields["Reference"] ?? ref });
      const pins = lib ? pinCount(lib.pins) : 0;
      const offers: PartOffer[] = [];
      for (const [dist, names] of Object.entries(DISTRIBUTOR_FIELD_NAMES)) {
        const f = fieldOf(s.fields, names);
        const sku = f ? s.fields[f]!.trim() : "";
        if (sku && sku !== "~") offers.push({ distributor: dist, sku, prices: [], via: "design", fetchedAt: at });
      }
      out.set(key, {
        key, mpn, manufacturer: mfr,
        ...(s.fields["Description"] ? { description: s.fields["Description"] } : {}),
        ...(ds && ds !== "~" ? { datasheet: ds } : {}),
        lifecycle: "unknown", parameters: s.fields["Value"] ? [{ name: "Value", value: s.fields["Value"] }] : [],
        offers, sources: ["design"], fetchedAt: at, libId: s.libId, usedBy: [ref], ...(kind ? { kind } : {}), ...(pins ? { pins } : {}),
      });
    }
  }
  return [...out.values()];
}

// ---------- the results as a Zhinü table (D0088) ----------

export const LIFECYCLE_ORDER: Record<Lifecycle, number> = { active: 0, new: 1, unknown: 2, nrnd: 3, "last-buy": 4, obsolete: 5 };

function ageLabel(r: PartResult, now: string): string {
  if (r.sources.every((s) => s === "design" || s === "library")) return r.sources[0] === "design" ? "in design" : "library";
  const d = ageDays(r.fetchedAt, now);
  const text = d < 1 / 24 ? "just now" : d < 1 ? `${Math.round(d * 24)} h ago` : `${Math.round(d)} d ago`;
  return isPartStale(r, now) ? `stale · ${text}` : text;
}

const fmtPrice = (n: number) => (n >= 100 ? n.toFixed(2) : String(Number(n.toPrecision(3))));
const SOURCE_LABEL: Record<PartProviderId, string> = { digikey: "Digi-Key", mouser: "Mouser", nexar: "Octopart", lcsc: "LCSC", jlc: "JLC parts list", cache: "cache", design: "design", library: "library" };
export const sourceLabel = (s: PartProviderId) => SOURCE_LABEL[s];

/** The JLC cell: "basic", "preferred extended" or "extended" (the column sorts basic first); JLC's stock is on the LCSC offer. */
const jlcCell = (r: PartResult): string => {
  const j = jlcOf(r);
  return j ? JLC_LIBRARY_LABEL[j.library] : "";
};

/**
 * Search results as a table: one row per part, merged across distributors.
 * Sortable by stock, unit price at `qty`, package and lifecycle (its cell
 * sorts by how usable the part is: active first). Read-only: Use this part
 * is a button on the row, not a cell edit.
 */
export function partSearchTable(results: PartResult[], qty: number, now: string): DataTable {
  const currencies = new Set(results.flatMap((r) => r.offers.map((o) => o.currency).filter(Boolean)));
  const one = currencies.size === 1 ? [...currencies][0] : undefined;
  const columns: TableColumn[] = [
    { key: "MPN", label: "Part number", editable: false },
    { key: "Manufacturer", label: "Manufacturer", editable: false },
    { key: "Description", label: "Description", editable: false },
    { key: "Package", label: "Package", editable: false },
    { key: "Lifecycle", label: "Lifecycle", editable: false, order: (Object.keys(LIFECYCLE_ORDER) as Lifecycle[]).sort((a, b) => LIFECYCLE_ORDER[a] - LIFECYCLE_ORDER[b]).map((l) => LIFECYCLE_LABEL[l]) },
    { key: "Stock", label: "Stock", editable: false, numeric: true },
    { key: "JLC", label: "JLC", editable: false, order: ["basic", "preferred extended", "extended"] },
    { key: "Price", label: `Unit price @ ${qty}${one ? ` (${one})` : ""}`, editable: false, numeric: true },
    { key: "Best", label: "Cheapest at", editable: false },
    { key: "Distributors", label: "Distributors", editable: false },
    { key: "Updated", label: "Updated", editable: false },
  ];
  return {
    kind: "search",
    columns,
    rows: results.map((r) => {
      const best = bestOffer(r, qty);
      const stock = r.offers.some((o) => o.stock !== undefined) ? String(totalStock(r)) : "";
      return {
        id: r.key,
        cells: {
          MPN: r.mpn,
          Manufacturer: r.manufacturer,
          Description: r.description ?? "",
          Package: r.package ?? "",
          Lifecycle: r.lifecycle === "unknown" ? (r.lifecycleText ?? "") : LIFECYCLE_LABEL[r.lifecycle],
          Stock: stock,
          JLC: jlcCell(r),
          Price: best ? (one ? fmtPrice(best.price) : `${fmtPrice(best.price)} ${best.offer.currency ?? ""}`.trim()) : "",
          Best: best?.offer.distributor ?? "",
          Distributors: [...new Set(r.offers.map((o) => o.distributor))].join(", ") || r.sources.map(sourceLabel).join(", "),
          Updated: ageLabel(r, now),
        },
      };
    }),
  };
}

// ---------- Use this part ----------

/** Which distributors' part numbers Use this part writes (others stay in the search results only). */
export const USE_DISTRIBUTORS = Object.keys(DISTRIBUTOR_FIELD_NAMES);

export interface UsePartSource {
  /** The APIs the data came from ("digikey", "nexar"…; "cache" when it came from the cache). */
  providers: PartProviderId[];
  /** When the data was fetched from them. */
  fetchedAt: string;
  /** The product page used, if any. */
  url?: string;
}

/**
 * The fields Use this part sets on a symbol: MPN, Manufacturer, Datasheet and
 * the distributor part numbers (Digi-Key, Mouser, LCSC), each written to the
 * symbol's existing field of that meaning if it has one ("Manufacturer Part
 * Number", "LCSC Part"…), else to MPN / Manufacturer / Digi-Key_PN /
 * Mouser_PN / LCSC. Only fields whose value changes. Value and Footprint aren't
 * touched: they're the designer's choice.
 */
export function usePartFields(result: PartResult, existing: Record<string, string>): Record<string, string> {
  const want: Record<string, string> = {};
  want[fieldOf(existing, MPN_FIELDS) ?? "MPN"] = result.mpn;
  if (result.manufacturer) want[fieldOf(existing, MANUFACTURER_FIELDS) ?? "Manufacturer"] = result.manufacturer;
  if (result.datasheet && /^https?:\/\//i.test(result.datasheet)) want["Datasheet"] = result.datasheet;
  for (const dist of USE_DISTRIBUTORS) {
    const offers = result.offers.filter((o) => distKey(o.distributor) === distKey(dist) && o.sku);
    if (!offers.length) continue;
    // Several packagings (cut tape, reel, Digi-Reel): the one with the smallest MOQ, which a hobbyist can buy.
    const o = offers.sort((a, b) => (a.moq ?? 1) - (b.moq ?? 1))[0]!;
    want[fieldOf(existing, DISTRIBUTOR_FIELD_NAMES[dist]!) ?? DISTRIBUTOR_FIELD_NAMES[dist]![0]!] = o.sku!;
  }
  return Object.fromEntries(Object.entries(want).filter(([k, v]) => (existing[k] ?? "") !== v));
}

/** The command that puts a search result on a symbol (one undo step, with where the data came from). */
export function usePartCommand(project: Project, uuid: string, result: PartResult): CommandCall | undefined {
  const sym = Object.values(project.sheets).flatMap((s) => s.symbols).find((s) => s.uuid === uuid);
  if (!sym) throw new Error("That part isn't in the design any more");
  const fields = usePartFields(result, sym.fields);
  if (!Object.keys(fields).length) return undefined;
  const providers = result.sources.filter((s) => s !== "design" && s !== "library");
  const url = result.offers.find((o) => o.url && (o.via === "digikey" || o.via === "mouser"))?.url ?? result.offers.find((o) => o.url)?.url;
  const source: UsePartSource = { providers: providers.length ? providers : result.sources, fetchedAt: result.fetchedAt, ...(url ? { url } : {}) };
  return { type: "symbol.usePart", args: { uuid, fields, source } } as CommandCall;
}

/** A plain sentence for the history: "LM358DR (Texas Instruments) from Digi-Key, Mouser, fetched 2026-11-18 14:02 UTC". */
export function describeSource(mpn: string, manufacturer: string, source: UsePartSource): string {
  const when = source.fetchedAt.replace("T", " ").replace(/:\d\d(\.\d+)?Z$/, " UTC");
  return `${mpn}${manufacturer ? ` (${manufacturer})` : ""} from ${source.providers.map(sourceLabel).join(", ")}, fetched ${when}`;
}

const KIND_WORDS: Record<string, string> = { R: "resistor", C: "capacitor", L: "inductor", D: "diode", LED: "LED", Crystal: "crystal", Fuse: "fuse", Ferrite_Bead: "ferrite bead" };
const PACKAGE = /(?<![A-Za-z0-9])(0201|0402|0603|0805|1206|1210|1812|2010|2512|SOIC-\d+|SOT-23(?:-\d+)?|SOT-223|SOD-\d+|TSSOP-\d+|MSOP-\d+|QFN-\d+|DFN-\d+|TO-220|TO-252|DIP-\d+|LQFP-\d+)(?![0-9])/i;

/**
 * What to search distributors for, for a symbol: its MPN if it has one, else
 * its value with the package from the footprint and the kind of part
 * ("10k 0603 resistor", "LM358 SOIC-8").
 */
export function partQuery(fields: Record<string, string>, libId = ""): string {
  const mf = fieldOf(fields, MPN_FIELDS);
  const mpn = mf ? fields[mf]!.trim() : "";
  if (mpn && mpn !== "~") return mpn;
  const value = (fields["Value"] ?? "").trim();
  const pkg = (fields["Footprint"] ?? "").split(":").pop()!.match(PACKAGE)?.[1] ?? "";
  const kind = libId.startsWith("Device:") ? KIND_WORDS[libId.slice(7).replace(/_Small$|_US$|_Polarized.*$|_Pot.*$/, "")] ?? "" : "";
  return [value, pkg, kind && !value.toLowerCase().includes(kind.toLowerCase()) ? kind : ""].filter(Boolean).join(" ");
}
