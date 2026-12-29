/**
 * Masks (Zhinü D0347 point 13, D0389): layers over a cell's domain that say what can be used **now**, while the
 * libraries say what exists. Three kinds:
 *
 * - **policy**: the workspace's or project's rules (D0243's parts policy, D0347 point 9's approved makers):
 *   "JLC assembly · basic only" masks extended parts with "extended: setup fee"; a maker not on the list is
 *   masked with its reason;
 * - **inventory**: what the person or company has: "In my drawer", a list of parts with counts; points not in it
 *   are masked "not in your drawer", the count is shown on the chip / matrix cell ("100 in drawer");
 * - **availability**: stock from data already on this computer (the person's JLC parts list, D0179; the dated
 *   distributor cache, D0101), never fetched for the mask itself (D0009): "not stocked at LCSC", "0 in stock
 *   (list from 2026-11-20)".
 *
 * Kept outside the libraries (they change on other timescales, per person or project): one file per mask in the
 * workspace's `_kb/masks/<id>.json`, which are on in `_kb/masks/on.json`, and a design's own choice in its folder's
 * `masks.json` (the project's choice wins). Every file carries `schemaVersion` (D0013); `migrateMaskFile` reads
 * the unversioned hand-written drawer list (v0: a bare array of parts with counts) as an inventory mask.
 *
 * A point is evaluated with its **candidates**: the buyable things that make it (a table row's identity, the MPN
 * template's part number, the cell's sourcing and alternates, or, for a generic spec, the rows of the JLC list
 * that fit its value and package). The point is clear when one candidate passes every mask that is on; the best
 * passing one (in the drawer, in stock, JLC basic before extended, cheapest) is what a generic part binds to, and
 * the verdict says which mask decided. Masked points stay pickable: masks grey, they don't forbid.
 *
 * Portable (D0019): the host builds the candidates from its files; everything here is pure.
 */
import { z } from "zod";
import { parseValue } from "./debug-sim.ts";
import { type JlcLibrary, mfrKey, normMpn } from "./parts.ts";

export const MASKS_SCHEMA_VERSION = 1;
/** Workspace folder of the masks (inside the knowledge base's `_kb/`). */
export const MASKS_DIR = "_kb/masks";
/** Which workspace masks are on. */
export const MASKS_ON_FILE = "on.json";
/** A design's own choice, in its folder. */
export const DESIGN_MASKS_FILE = "masks.json";

export const MaskKind = z.enum(["policy", "inventory", "availability"]);
export type MaskKind = z.infer<typeof MaskKind>;

/** Which points a rule or an inventory line is about; every given field must match (case-insensitive; inputs numerically when both read as values). */
export const MaskMatch = z.object({
  library: z.string().optional(),
  cell: z.string().optional(),
  kind: z.string().optional(),
  /** Input values: one, or any of a list ("size": "M3"; "package": ["0402", "0603"]). */
  inputs: z.record(z.string(), z.union([z.string(), z.array(z.string())])).optional(),
  /** Input ranges, as values ("value": { "min": "1k", "max": "100k" }). */
  ranges: z.record(z.string(), z.object({ min: z.string().optional(), max: z.string().optional() })).optional(),
  /** A part number; `*` matches anything ("RC0603*"). */
  mpn: z.string().optional(),
  lcsc: z.string().optional(),
  maker: z.string().optional(),
});
export type MaskMatch = z.infer<typeof MaskMatch>;

export const MaskRule = z.object({
  /** The points it is about (absent: every point). */
  match: MaskMatch.optional(),
  /** Mask the matching points outright (with `reason`). */
  mask: z.boolean().optional(),
  /** Policy: the JLC assembly classes allowed; others are masked ("extended: setup fee"). */
  jlc: z.array(z.enum(["basic", "preferred", "extended"])).optional(),
  /** Policy: approved makers (the AML) and makers not allowed, each with its reason. */
  makers: z.object({ allow: z.array(z.string()).optional(), deny: z.array(z.object({ maker: z.string(), reason: z.string().optional() })).optional() }).optional(),
  /** Availability: at least `min` in stock at LCSC (the JLC list and LCSC offers) or at any distributor. */
  stock: z.object({ min: z.number().int().min(0).default(1), at: z.enum(["lcsc", "any"]).default("lcsc") }).optional(),
  /** The reason shown, instead of the rule's own words. */
  reason: z.string().optional(),
});
export type MaskRule = z.infer<typeof MaskRule>;

export const InventoryItem = z.object({
  match: MaskMatch,
  count: z.number().int().min(0),
  note: z.string().optional(),
  /** Who changed the count and when. */
  by: z.string().optional(),
  at: z.string().optional(),
});
export type InventoryItem = z.infer<typeof InventoryItem>;

export const Mask = z.object({
  schemaVersion: z.literal(MASKS_SCHEMA_VERSION),
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "a mask id is lower-case letters, digits and dashes"),
  name: z.string().min(1),
  kind: MaskKind,
  description: z.string().default(""),
  rules: z.array(MaskRule).default([]),
  /** Inventory: the parts with their counts. */
  items: z.array(InventoryItem).default([]),
  /** Inventory: what the place is called in reasons and counts ("drawer": "not in your drawer", "100 in drawer"). */
  place: z.string().optional(),
  /** When its data was last changed (inventory: the last count), shown with reasons. */
  asOf: z.string().optional(),
  /** Who last changed it. */
  by: z.string().optional(),
  /** Shipped with Zhinü and not changed yet (not a file in the workspace until changed). */
  builtin: z.boolean().optional(),
});
export type Mask = z.infer<typeof Mask>;
export type MaskInput = z.input<typeof Mask>;

/** Which masks are on: the workspace's `on.json`, a design's `masks.json` (on / off over the workspace's). */
export const MaskChoice = z.object({
  schemaVersion: z.literal(MASKS_SCHEMA_VERSION),
  on: z.array(z.string()).default([]),
  off: z.array(z.string()).default([]),
  by: z.string().optional(),
  at: z.string().optional(),
});
export type MaskChoice = z.infer<typeof MaskChoice>;

export class MaskFormatError extends Error {}

/**
 * Read a mask file of any known version (hard rule 4): v1 as it is; **v0**, the unversioned drawer list a person
 * may write by hand (a bare array of `{ mpn | lcsc | cell, inputs?, count }`, or an object with `items` and no
 * `schemaVersion`), becomes an inventory mask named after the file. Newer versions are refused, not guessed.
 */
export function migrateMaskFile(raw: unknown, id: string): { mask: Mask; from: number } {
  if (Array.isArray(raw) || (raw && typeof raw === "object" && !("schemaVersion" in raw))) {
    const o = (Array.isArray(raw) ? { items: raw } : raw) as Record<string, unknown>;
    const items = (Array.isArray(o["items"]) ? o["items"] : []).map((x) => {
      const r = x as Record<string, unknown>;
      if (r["match"]) return r;
      const { count, note, ...match } = r;
      return { match, count: Number(count ?? 0), ...(note ? { note } : {}) };
    });
    const name = typeof o["name"] === "string" ? o["name"] : id === "drawer" ? "In my drawer" : id;
    return { mask: parseMask({ schemaVersion: 1, id, name, kind: "inventory", ...(typeof o["description"] === "string" ? { description: o["description"] } : {}), items, ...(id === "drawer" ? { place: "drawer" } : {}) }), from: 0 };
  }
  const v = (raw as { schemaVersion?: unknown })?.schemaVersion;
  if (typeof v === "number" && v > MASKS_SCHEMA_VERSION) throw new MaskFormatError(`Mask ${id}: format version ${v} is newer than this Zhinü reads (${MASKS_SCHEMA_VERSION}); update Zhinü`);
  if (v !== MASKS_SCHEMA_VERSION) throw new MaskFormatError(`Mask ${id}: unknown format version ${String(v)}`);
  return { mask: parseMask({ ...(raw as object), id }), from: 1 };
}

export function parseMask(raw: unknown): Mask {
  const r = Mask.safeParse(raw);
  if (!r.success) throw new MaskFormatError(`Not a mask: ${r.error.issues.map((i) => `${i.path.join(".") || "mask"}: ${i.message}`).join("; ")}`);
  return r.data;
}

export function migrateMaskChoice(raw: unknown): MaskChoice {
  const v = (raw as { schemaVersion?: unknown })?.schemaVersion;
  if (Array.isArray(raw)) return MaskChoice.parse({ schemaVersion: 1, on: raw }); // v0: a bare list of ids
  if (typeof v === "number" && v > MASKS_SCHEMA_VERSION) throw new MaskFormatError(`Mask choice: format version ${v} is newer than this Zhinü reads`);
  const r = MaskChoice.safeParse({ ...(raw as object), schemaVersion: 1 });
  if (!r.success) throw new MaskFormatError(`Not a mask choice: ${r.error.issues.map((i) => i.message).join("; ")}`);
  return r.data;
}

/**
 * The masks a workspace starts with (D0389), all off: Ben's three kinds from the mockup ("JLC assembly · basic only",
 * "In my drawer") plus stock at LCSC. They become files the first time they are changed.
 */
export function builtinMasks(): Mask[] {
  return [
    parseMask({
      schemaVersion: 1, id: "jlc-basic", name: "JLC assembly · basic only", kind: "policy", builtin: true,
      description: "Parts JLCPCB assembles without a setup fee (basic), from your JLC parts list. Extended parts are masked: each extended part costs a feeder setup fee per order.",
      rules: [{ jlc: ["basic"] }],
    }),
    parseMask({
      schemaVersion: 1, id: "jlc-preferred", name: "JLC assembly · basic + preferred", kind: "policy", builtin: true,
      description: "Basic and preferred extended parts (no setup fee for preferred extended in JLC's economic assembly); plain extended parts are masked.",
      rules: [{ jlc: ["basic", "preferred"] }],
    }),
    parseMask({
      schemaVersion: 1, id: "drawer", name: "In my drawer", kind: "inventory", place: "drawer", builtin: true,
      description: "What you have on hand, with counts. Edit it on a part's card (I have …, Used up) or import a CSV.",
    }),
    parseMask({
      schemaVersion: 1, id: "lcsc-stock", name: "In stock at LCSC", kind: "availability", builtin: true,
      description: "Stock from your JLC parts list and the distributor results cached on this computer (never fetched for the mask; Refresh searches when you have keys and press it).",
      rules: [{ stock: { min: 1, at: "lcsc" } }],
    }),
  ];
}

/** The masks on: the workspace's, then the design's on / off over them (the project's choice wins). */
export function masksOn(workspace: MaskChoice | undefined, design: MaskChoice | undefined): string[] {
  const on = new Set(workspace?.on ?? []);
  for (const x of design?.on ?? []) on.add(x);
  for (const x of design?.off ?? []) on.delete(x);
  return [...on];
}

// ---------- Evaluation ----------

/** A buyable thing that makes a point, with what this computer knows about it. */
export interface MaskCandidate {
  /** Where it came from: the table row, the MPN template, the cell's sourcing or alternates, the JLC list (a spec's fit), a family point implementing a spec. */
  source: "row" | "template" | "sourcing" | "alternate" | "jlc-list" | "family";
  mpn?: string;
  maker?: string;
  lcsc?: string;
  /** From the JLC parts list (D0179). */
  jlc?: { library: JlcLibrary; stock?: number; asOf: string };
  /** Offers from the distributor cache (D0101): seller, stock, the first price, when fetched. */
  offers?: { distributor: string; stock?: number; price?: number; at: string }[];
  /** A family point (spec → family): its library, cell and inputs. */
  library?: string;
  cell?: string;
  inputs?: Record<string, string>;
  description?: string;
}

export interface MaskPoint {
  library: string;
  cell: string;
  kind: string;
  inputs: Record<string, string>;
  candidates: MaskCandidate[];
}

export interface MaskHit {
  mask: string;
  name: string;
  kind: MaskKind;
  reason: string;
}

export interface MaskVerdict {
  /** No candidate passes every mask that is on. */
  masked: boolean;
  /** Why (for a masked point: the nearest candidate's reasons, one per mask). */
  hits: MaskHit[];
  /** The best candidate passing every mask (what a generic part binds to). */
  best?: MaskCandidate;
  /** The masks that left the best one in front of others it beat (ranked) or that were the only ones to pass: "decided by". */
  decided?: string[];
  /** Inventory counts for the point (best candidate, or the point itself): "100 in drawer". */
  counts: { mask: string; count: number; text: string }[];
  /** How many candidates there were (0: only the point's own inputs were matched). */
  candidates: number;
}

const lc = (s: string) => s.trim().toLowerCase();
const sameVal = (a: string, b: string) => {
  const x = parseValue(a.replace(/\s*mm$/, "")), y = parseValue(b.replace(/\s*mm$/, ""));
  if (x !== undefined && y !== undefined) return Math.abs(x - y) <= 1e-9 * Math.max(Math.abs(x), Math.abs(y));
  return lc(a) === lc(b);
};
const glob = (pat: string, s: string) => {
  const p = normMpn(pat), v = normMpn(s);
  if (!p.includes("*")) return p === v;
  return new RegExp(`^${p.split("*").map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`).test(v);
};

/** Whether a match holds for a point (and one of its candidates). */
export function matchHolds(m: MaskMatch | undefined, point: Pick<MaskPoint, "library" | "cell" | "kind" | "inputs">, c?: MaskCandidate): boolean {
  if (!m) return true;
  const inputs = c?.inputs ?? point.inputs;
  if (m.library && lc(m.library) !== lc(c?.library ?? point.library)) return false;
  if (m.cell && lc(m.cell) !== lc(c?.cell ?? point.cell)) return false;
  if (m.kind && lc(m.kind) !== lc(point.kind)) return false;
  for (const [k, want] of Object.entries(m.inputs ?? {})) {
    const v = inputs[k] ?? point.inputs[k];
    if (v === undefined || !(Array.isArray(want) ? want : [want]).some((w) => sameVal(w, v))) return false;
  }
  for (const [k, r] of Object.entries(m.ranges ?? {})) {
    const v = parseValue(inputs[k] ?? point.inputs[k] ?? "");
    if (v === undefined) return false;
    if (r.min !== undefined && v < (parseValue(r.min) ?? -Infinity)) return false;
    if (r.max !== undefined && v > (parseValue(r.max) ?? Infinity)) return false;
  }
  if (m.mpn && !(c?.mpn && glob(m.mpn, c.mpn))) return false;
  if (m.lcsc && !(c?.lcsc && lc(c.lcsc) === lc(m.lcsc))) return false;
  if (m.maker && !(c?.maker && mfrKey(c.maker) === mfrKey(m.maker))) return false;
  return true;
}

const day = (iso: string) => iso.slice(0, 10);
const JLC_WORDS: Record<JlcLibrary, string> = { basic: "basic", preferred: "preferred extended", extended: "extended: setup fee" };

/** Stock known for a candidate: the most any source says, with where and when (LCSC only, or any seller). */
export function stockOf(c: MaskCandidate | undefined, at: "lcsc" | "any"): { stock: number; where: string; asOf: string } | undefined {
  if (!c) return undefined;
  const seen: { stock: number; where: string; asOf: string }[] = [];
  if (c.jlc?.stock !== undefined) seen.push({ stock: c.jlc.stock, where: "JLC list", asOf: c.jlc.asOf });
  for (const o of c.offers ?? []) {
    if (o.stock === undefined) continue;
    if (at === "lcsc" && !/lcsc|jlc/i.test(o.distributor)) continue;
    seen.push({ stock: o.stock, where: o.distributor, asOf: o.at });
  }
  if (!seen.length) return undefined;
  return seen.sort((a, b) => b.stock - a.stock || b.asOf.localeCompare(a.asOf))[0];
}

/** Why one rule masks a point / candidate, or undefined when it doesn't. */
function ruleFails(r: MaskRule, point: MaskPoint, c: MaskCandidate | undefined): string | undefined {
  if (!matchHolds(r.match, point, c)) return undefined;
  if (r.mask) return r.reason ?? "masked";
  if (r.jlc) {
    const cls = c?.jlc?.library;
    if (!cls) return r.reason ?? (c ? "not in your JLC parts list" : "no JLC part known for this point");
    if (!r.jlc.includes(cls)) return r.reason ?? JLC_WORDS[cls];
  }
  if (r.makers) {
    const m = c?.maker;
    const deny = m ? r.makers.deny?.find((d) => mfrKey(d.maker) === mfrKey(m)) : undefined;
    if (deny) return deny.reason ?? `${m}: not an allowed maker`;
    if (r.makers.allow?.length) {
      if (!m) return r.reason ?? "maker not known (approved makers only)";
      if (!r.makers.allow.some((a) => mfrKey(a) === mfrKey(m))) return r.reason ?? `${m}: not an approved maker`;
    }
  }
  if (r.stock) {
    const s = stockOf(c, r.stock.at);
    const where = r.stock.at === "lcsc" ? "LCSC" : "any distributor";
    if (!s) return r.reason ?? (c?.mpn || c?.lcsc ? `not stocked at ${where} (nothing on this computer says so)` : `no part number to look up at ${where}`);
    if (s.stock < r.stock.min) return r.reason ?? `${s.stock} in stock (${s.where === "JLC list" ? "list" : s.where} from ${day(s.asOf)})`;
  }
  return undefined;
}

/** The inventory line for a point / candidate (most specific: the one with the most fields). */
export function inventoryLine(mask: Mask, point: MaskPoint, c: MaskCandidate | undefined): InventoryItem | undefined {
  const fields = (m: MaskMatch) => Object.values(m).filter((x) => x !== undefined).length + Object.keys(m.inputs ?? {}).length;
  return mask.items.filter((i) => matchHolds(i.match, point, c)).sort((a, b) => fields(b.match) - fields(a.match))[0];
}

const placeOf = (m: Mask) => m.place ?? m.name.replace(/^in (my |your )?/i, "").toLowerCase();

/** One mask on one candidate: the reason it masks, and its inventory count. */
function maskOne(m: Mask, point: MaskPoint, c: MaskCandidate | undefined): { reason?: string; count?: number } {
  if (m.kind === "inventory") {
    const line = inventoryLine(m, point, c);
    if (!line) return { reason: `not in your ${placeOf(m)}` };
    if (line.count <= 0) return { reason: `used up (0 in your ${placeOf(m)})`, count: 0 };
    return { count: line.count };
  }
  for (const r of m.rules) {
    const why = ruleFails(r, point, c);
    if (why) return { reason: why };
  }
  return {};
}

const JLC_RANK: Record<JlcLibrary, number> = { basic: 0, preferred: 1, extended: 2 };
const priceOf = (c: MaskCandidate) => Math.min(...(c.offers ?? []).map((o) => o.price ?? Infinity));

/** Order of candidates for binding (D0347 point 13: in stock, preferred, cheapest): in the drawer first, then in stock, JLC basic → extended, then price. */
function rank(a: { c?: MaskCandidate; drawer: number }, b: { c?: MaskCandidate; drawer: number }): number {
  const stock = (x?: MaskCandidate) => ((stockOf(x, "any")?.stock ?? 0) > 0 ? 0 : 1);
  const jlc = (x?: MaskCandidate) => (x?.jlc ? JLC_RANK[x.jlc.library] : 3);
  const p = (x?: MaskCandidate) => (x ? priceOf(x) : Infinity);
  // A family point before a bare list row of the same part (it brings a checked symbol and footprint).
  const fam = (x?: MaskCandidate) => (x?.source === "family" ? 0 : 1);
  return (b.drawer > 0 ? 1 : 0) - (a.drawer > 0 ? 1 : 0) || stock(a.c) - stock(b.c) || jlc(a.c) - jlc(b.c) || (p(a.c) === p(b.c) ? 0 : p(a.c) < p(b.c) ? -1 : 1) || fam(a.c) - fam(b.c);
}

/** A point under the masks that are on (masks given in order; any not `on` are left out by the caller). */
export function evaluateMasks(point: MaskPoint, masks: readonly Mask[]): MaskVerdict {
  const list = point.candidates.length ? point.candidates : [undefined];
  const rows = list.map((c) => {
    const each = masks.map((m) => ({ m, ...maskOne(m, point, c) }));
    return { c, fails: each.filter((x) => x.reason), counts: each.filter((x) => x.count !== undefined), drawer: each.reduce((n, x) => n + (x.count ?? 0), 0) };
  });
  const countsOf = (r: (typeof rows)[number]) => r.counts.map((x) => ({ mask: x.m.id, count: x.count!, text: `${x.count} in ${placeOf(x.m)}` }));
  const pass = rows.filter((r) => !r.fails.length).sort(rank);
  if (pass.length) {
    const best = pass[0]!;
    // Which masks decided: those that some other candidate failed (they narrowed the choice to this one).
    const decided = [...new Set(rows.filter((r) => r.fails.length).flatMap((r) => r.fails.map((f) => f.m.name)))];
    return { masked: false, hits: [], ...(best.c ? { best: best.c } : {}), ...(decided.length ? { decided } : {}), counts: countsOf(best), candidates: point.candidates.length };
  }
  const near = [...rows].sort((a, b) => a.fails.length - b.fails.length || rank(a, b))[0]!;
  return { masked: true, hits: near.fails.map((f) => ({ mask: f.m.id, name: f.m.name, kind: f.m.kind, reason: f.reason! })), counts: countsOf(near), candidates: point.candidates.length };
}

/** A verdict in one line: "masked: extended: setup fee (JLC assembly · basic only)". */
export function verdictText(v: MaskVerdict): string {
  if (!v.masked) return v.counts.length ? v.counts.map((c) => c.text).join(", ") : "clear";
  return `masked: ${v.hits.map((h) => `${h.reason} (${h.name})`).join("; ")}`;
}

// ---------- A generic spec's fit to JLC list rows (FITTED) ----------

/** What a JLC list row says, enough to fit a spec. */
export interface JlcFitRow {
  c: string;
  lib?: JlcLibrary;
  mpn?: string;
  mfr?: string;
  pkg?: string;
  desc?: string;
  stock?: number;
  price?: number;
}

const UNIT_RE: Record<string, RegExp> = {
  resistor: /(\d+(?:\.\d+)?)\s*([kKmMGRr]?)\s*(?:Ω|ohms?\b)/,
  capacitor: /(\d+(?:\.\d+)?)\s*([pnuµm]?)F\b/,
  inductor: /(\d+(?:\.\d+)?)\s*([pnuµm]?)H\b/,
};
const KIND_RE: Record<string, RegExp> = { resistor: /resist/i, capacitor: /capacit/i, inductor: /inductor/i };

/** The value a description gives for a kind ("10kΩ" → 10000), or undefined. */
export function descValue(kind: string, desc: string): number | undefined {
  const re = UNIT_RE[kind];
  const m = re ? re.exec(desc) : null;
  if (!m) return undefined;
  return parseValue(`${m[1]}${m[2] === "R" || m[2] === "r" ? "" : m[2] ?? ""}`);
}

/**
 * Whether a JLC list row fits a generic spec's inputs (resistors, capacitors, inductors): the kind from the
 * description, the value, the package (row package or description), and a tolerance as good or better when both
 * say one. FITTED: from the descriptions in JLC's parts-library spreadsheet ("100mW Thick Film Resistors 75V ±1%
 * ±100ppm/℃ 10kΩ 0603 Chip Resistor"), not from a documented format.
 */
export function jlcRowFits(kind: string, inputs: Record<string, string>, row: JlcFitRow): boolean {
  const desc = `${row.desc ?? ""} ${row.mpn ?? ""}`;
  if (!KIND_RE[kind] || !KIND_RE[kind]!.test(desc)) return false;
  const want = inputs["value"] !== undefined ? parseValue(inputs["value"]) : undefined;
  if (want === undefined) return false;
  const got = descValue(kind, desc);
  if (got === undefined || Math.abs(got - want) > 1e-9 * Math.max(got, want)) return false;
  const pkg = inputs["package"];
  if (pkg && !(row.pkg ?? "").includes(pkg) && !new RegExp(`\\b${pkg.replace(/[^\w-]/g, "")}\\b`).test(row.desc ?? "")) return false;
  const tol = inputs["tolerance"] ? Number(inputs["tolerance"].replace(/[%±\s]/g, "")) : NaN;
  const rt = /±\s*(\d+(?:\.\d+)?)\s*%/.exec(row.desc ?? "");
  if (Number.isFinite(tol) && rt && Number(rt[1]) > tol) return false;
  return true;
}

/** A JLC list row as a candidate. */
export const jlcCandidate = (r: JlcFitRow, asOf: string): MaskCandidate => ({
  source: "jlc-list", lcsc: r.c, ...(r.mpn ? { mpn: r.mpn } : {}), ...(r.mfr ? { maker: r.mfr } : {}), ...(r.desc ? { description: r.desc } : {}),
  ...(r.lib ? { jlc: { library: r.lib, ...(r.stock !== undefined ? { stock: r.stock } : {}), asOf } } : {}),
  ...(r.price !== undefined ? { offers: [{ distributor: "LCSC", ...(r.stock !== undefined ? { stock: r.stock } : {}), price: r.price, at: asOf }] } : {}),
});

/** A candidate in words: "RC0603FR-0710KL (YAGEO) · C25804 · basic". */
export function candidateText(c: MaskCandidate): string {
  const s = stockOf(c, "any");
  return [c.mpn ? `${c.mpn}${c.maker ? ` (${c.maker})` : ""}` : c.cell ? `${c.library}:${c.cell}` : "", c.lcsc, c.jlc ? (c.jlc.library === "preferred" ? "preferred extended" : c.jlc.library) : "", s ? `${s.stock} in stock` : ""].filter(Boolean).join(" · ");
}
