/**
 * Technology files (D0410, building D0248 §5, D0237 §2): a technology as a JSON file that a person or an agent
 * can read, edit and add to. Zhinü ships some (`technologies/*.tech.json`: JLC 2 / 4 / 6 layer, GF180MCU); a
 * workspace keeps its own copies and additions in its knowledge base (`technologies/<id>.tech.json`, D0449; the
 * server's technology host), a copy with a shipped id taking its place there.
 *
 * The file is the `Technology` schema plus:
 * - `format: "zhinu-technology"` and `schemaVersion` (D0013), read by `readTechnologyFile` with migrations;
 * - lengths written as text with a unit ("0.1 mm", "0.22 um", "4 mil"), or nm as a number; `area` rules stay nm²;
 * - each rule's `cite` (the quoted line or the deck rule id) and `reviews` (a fab's review of a real order), the
 *   `sources` with the date each was last checked (both also on `Technology`, layout v5);
 * - `proposals`: changes an agent or a refresh check proposed, open until a person keeps or rejects them (D0411,
 *   D0412; an agent's are kept at once when its person's Agent changes setting is "Auto", D0380);
 * - `provenance`: who made or last changed the file;
 * - `version` (v2, D0449): the file's own revision, which Zhinü's shipped files carry and bump when Zhinü changes them;
 * - `shipped` (v2, D0449): on a workspace's copy of a shipped file (a new knowledge base is seeded with them), the
 *   shipped file's id, version and sha256 it was copied from, so a later Zhinü can say a newer version is there to
 *   review and whether the copy was edited.
 *
 * v1 (2026-12-01, D0410): first version. v2 (2026-12-02, D0449): `version` and `shipped`, both optional; a v1 file
 * reads as v2 unchanged. v3 (2026-12-05, Qixi Q0010): a technology is a folder, `technologies/<id>/` with its README.md
 * (front matter: id, kind, version, provenance, shipped-from, a PDK's pin) and `technology.json` (this file); `kind` is
 * open: Zhinü's layout reads pcb / ic / package, other kinds (sheet-metal, cnc-milling, …) are read by the tool that
 * knows them (`readTechnologyHeader` lists any). Nothing in the file changed: v1 and v2 read as v3.
 *
 * Also here, as plain functions (portable, D0019): the refresh check (D0412: the source's text now against each
 * rule's cite) and the staleness line for fab exports.
 */
import { z } from "zod";
import { Technology, type TechRule, TechRule as TechRuleSchema } from "./model.ts";

export const TECH_FILE_SCHEMA_VERSION = 3;
/** A technology's file in its folder (Qixi Q0010): `technologies/<id>/technology.json`. */
export const TECHNOLOGY_FILE = "technology.json";
/** The kinds Zhinü's layout reads (the rest are other tools' technologies, Q0010). */
export const LAYOUT_TECH_KINDS = ["pcb", "ic", "package"] as const;
/** Kinds named so far for mechanical processes (Q0010); the list is open. */
export const MECHANICAL_TECH_KINDS = ["sheet-metal", "cnc-milling", "cnc-turning", "additive", "laser-cut", "injection-moulding"] as const;
export const TECH_FILE_FORMAT = "zhinu-technology";
/** Refresh suggested after this many days since a technology's rules were last checked (D0412). */
export const TECH_STALE_DAYS = 90;

const UNIT_NM: Record<string, number> = { mm: 1e6, um: 1e3, µm: 1e3, nm: 1, mil: 25_400 };

/** A length in a file: nm (a number) or text with a unit ("0.1 mm", "0.22um", "4 mil"). */
export function parseTechLength(v: unknown, where = "length"): number {
  if (typeof v === "number") return v;
  if (typeof v !== "string") throw new Error(`${where}: a length is a number (nm) or text like "0.1 mm"`);
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*(mm|um|µm|nm|mil)\s*$/.exec(v);
  if (!m) throw new Error(`${where}: "${v}" isn't a length (a number and mm, um, nm or mil)`);
  return Math.round(Number(m[1]) * UNIT_NM[m[2]!]!);
}

/** A length as a file writes it: mm for boards, um for chips (exact to the nm). */
export function formatTechLength(nm: number, unit: "mm" | "um"): string {
  if (nm !== 0 && Math.abs(nm) < (unit === "mm" ? 1000 : 1)) return `${nm} nm`;
  return `${+(nm / UNIT_NM[unit]!).toFixed(unit === "mm" ? 6 : 3)} ${unit}`;
}

export const TechProposal = z.object({
  id: z.string(),
  /** set: a new min / max for a rule; add: a new rule; remove: drop a rule. */
  op: z.enum(["set", "add", "remove"]),
  rule: z.string(),
  min: z.number().int().optional(),
  max: z.number().int().optional(),
  /** The whole rule, for `add` (and a `set` that also brings a new cite). */
  newRule: TechRuleSchema.optional(),
  /** The line in the source that says so, quoted. */
  quote: z.string().optional(),
  /** Source id (in the technology's `sources`) or a URL. */
  source: z.string().optional(),
  why: z.string(),
  by: z.string(),
  origin: z.enum(["human", "ai"]),
  at: z.string(),
  status: z.enum(["open", "kept", "rejected"]),
  /** Who kept or rejected it, when, and (an agent's change kept at once) on what basis. */
  decidedBy: z.string().optional(),
  decidedAt: z.string().optional(),
  note: z.string().optional(),
});
export type TechProposal = z.infer<typeof TechProposal>;

export const TechFileProvenance = z.object({ by: z.string(), origin: z.enum(["human", "ai", "joint"]), at: z.string(), why: z.string().optional() });
export type TechFileProvenance = z.infer<typeof TechFileProvenance>;

/** Where a workspace's copy of a shipped technology came from (D0449): that file's id, version and sha256 (of its text as Zhinü writes it), and when it was copied. */
export const TechShipped = z.object({ id: z.string(), version: z.number().int().min(1), sha256: z.string().regex(/^[0-9a-f]{64}$/), copied: z.string() });
export type TechShipped = z.infer<typeof TechShipped>;

/** A technology file as read: the technology, and the file's own fields. */
export interface TechnologyFile {
  technology: Technology;
  proposals: TechProposal[];
  provenance?: TechFileProvenance;
  /** The file's own revision (shipped files carry one, D0449). */
  version?: number;
  /** On a copy of a shipped file: what it was copied from (D0449). */
  shipped?: TechShipped;
}

const TechFileExtras = z.object({
  format: z.literal(TECH_FILE_FORMAT),
  schemaVersion: z.literal(TECH_FILE_SCHEMA_VERSION),
  proposals: z.array(TechProposal).default([]),
  provenance: TechFileProvenance.optional(),
  version: z.number().int().min(1).optional(),
  shipped: TechShipped.optional(),
});

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Turn every length in a raw file into nm (lengths written with units become numbers). */
function lengthsToNm(raw: Obj): Obj {
  const out: Obj = { ...raw };
  for (const k of ["arcTolerance", "grid", "thickness"]) if (out[k] !== undefined) out[k] = parseTechLength(out[k], k);
  if (Array.isArray(out.layers)) out.layers = out.layers.map((l: unknown, i) => (isObj(l) && l.thickness !== undefined ? { ...l, thickness: parseTechLength(l.thickness, `layers[${i}].thickness`) } : l));
  const rule = (r: unknown, where: string) => {
    if (!isObj(r)) return r;
    const x: Obj = { ...r };
    for (const k of ["min", "max"]) if (x[k] !== undefined && x.check !== "area") x[k] = parseTechLength(x[k], `${where}.${k}`);
    if (Array.isArray(x.reviews)) x.reviews = x.reviews.map((v: unknown, j) => (isObj(v) && v.at !== undefined ? { ...v, at: parseTechLength(v.at, `${where}.reviews[${j}].at`) } : v));
    return x;
  };
  if (Array.isArray(out.rules)) out.rules = out.rules.map((r: unknown, i) => rule(r, `rules[${i}] (${isObj(r) ? String(r.id) : "?"})`));
  if (isObj(out.stackup) && Array.isArray(out.stackup.dielectrics)) out.stackup = { ...out.stackup, dielectrics: out.stackup.dielectrics.map((d: unknown, i) => (isObj(d) && d.thickness !== undefined ? { ...d, thickness: parseTechLength(d.thickness, `stackup.dielectrics[${i}].thickness`) } : d)) };
  if (Array.isArray(out.proposals)) out.proposals = out.proposals.map((p: unknown, i) => {
    if (!isObj(p)) return p;
    const x: Obj = { ...p };
    for (const k of ["min", "max"]) if (x[k] !== undefined) x[k] = parseTechLength(x[k], `proposals[${i}].${k}`);
    if (x.newRule) x.newRule = rule(x.newRule, `proposals[${i}].newRule`);
    return x;
  });
  return out;
}

/**
 * Read a technology file (D0410): its JSON parsed, migrated to this version and checked. A plain `Technology`
 * (no `format`, as a layout stores its copy, D0248) reads as version 0: the file of that technology.
 */
export function readTechnologyFile(input: string | unknown, name = "technology file"): TechnologyFile {
  let raw: unknown = input;
  if (typeof input === "string") {
    try {
      raw = JSON.parse(input);
    } catch (e) {
      throw new Error(`${name}: not JSON (${(e as Error).message})`);
    }
  }
  if (!isObj(raw)) throw new Error(`${name}: not a technology (a JSON object)`);
  let obj: Obj = raw;
  let v = obj.schemaVersion;
  // v0: a bare Technology (a layout's copy, or a file written before D0410).
  if (v === undefined && obj.format === undefined) (obj = { ...obj, format: TECH_FILE_FORMAT, schemaVersion: 1 }), (v = 1);
  if (obj.format !== TECH_FILE_FORMAT) throw new Error(`${name}: format "${String(obj.format)}" isn't a Zhinü technology ("${TECH_FILE_FORMAT}")`);
  // v1 → v2 (D0449): only optional fields were added; a v1 file has neither. v2 → v3 (Q0010): the folder; nothing inside.
  if (v === 1) (obj = { ...obj, schemaVersion: 2 }), (v = 2);
  if (v === 2) (obj = { ...obj, schemaVersion: 3 }), (v = 3);
  if (v !== TECH_FILE_SCHEMA_VERSION) throw new Error(`${name}: technology file version ${String(v)} is not one this Zhinü reads (it reads 0 to ${TECH_FILE_SCHEMA_VERSION})`);
  if (typeof obj.kind === "string" && !(LAYOUT_TECH_KINDS as readonly string[]).includes(obj.kind)) throw new Error(`${name}: a ${obj.kind} technology isn't one Zhinü's layout reads (${LAYOUT_TECH_KINDS.join(", ")})`);
  const nm = lengthsToNm(obj);
  const t = Technology.safeParse(nm);
  if (!t.success) throw new Error(`${name}: ${t.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  const x = TechFileExtras.safeParse(nm);
  if (!x.success) throw new Error(`${name}: ${x.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  const ids = new Set<string>();
  for (const r of t.data.rules) {
    if (ids.has(r.id)) throw new Error(`${name}: two rules with id "${r.id}"`);
    ids.add(r.id);
    if (r.cite && t.data.sources && !t.data.sources.some((s) => s.id === r.cite!.source)) throw new Error(`${name}: rule ${r.id} cites source "${r.cite.source}", which the file's sources don't list`);
  }
  return { technology: t.data, proposals: x.data.proposals, ...(x.data.provenance ? { provenance: x.data.provenance } : {}), ...(x.data.version !== undefined ? { version: x.data.version } : {}), ...(x.data.shipped ? { shipped: x.data.shipped } : {}) };
}

/** What any technology file says about itself (Qixi Q0010), whatever its kind: for listing kinds a tool doesn't read. */
export interface TechnologyHeader {
  id: string;
  name: string;
  kind: string;
  version?: number;
  schemaVersion: number;
  source?: string;
  provenance?: TechFileProvenance;
  shipped?: TechShipped;
  /** A layout reads it (pcb, ic, package). */
  layout: boolean;
}

/** A technology file's header (any kind, Q0010). */
export function readTechnologyHeader(input: string | unknown, name = "technology file"): TechnologyHeader {
  let raw: unknown = input;
  if (typeof input === "string") {
    try {
      raw = JSON.parse(input);
    } catch (e) {
      throw new Error(`${name}: not JSON (${(e as Error).message})`);
    }
  }
  if (!isObj(raw)) throw new Error(`${name}: not a technology (a JSON object)`);
  if (raw.format !== undefined && raw.format !== TECH_FILE_FORMAT) throw new Error(`${name}: format "${String(raw.format)}" isn't a Zhinü technology ("${TECH_FILE_FORMAT}")`);
  if (typeof raw.id !== "string" || typeof raw.kind !== "string") throw new Error(`${name}: a technology has an id and a kind`);
  const v = typeof raw.schemaVersion === "number" ? raw.schemaVersion : 0;
  if (v > TECH_FILE_SCHEMA_VERSION) throw new Error(`${name}: technology file version ${v} is newer than this Zhinü reads (up to ${TECH_FILE_SCHEMA_VERSION})`);
  const prov = TechFileProvenance.safeParse(raw.provenance);
  const shipped = TechShipped.safeParse(raw.shipped);
  return {
    id: raw.id, name: typeof raw.name === "string" ? raw.name : raw.id, kind: raw.kind, schemaVersion: v,
    ...(typeof raw.version === "number" ? { version: raw.version } : {}), ...(typeof raw.source === "string" ? { source: raw.source } : {}),
    ...(prov.success ? { provenance: prov.data } : {}), ...(shipped.success ? { shipped: shipped.data } : {}),
    layout: (LAYOUT_TECH_KINDS as readonly string[]).includes(raw.kind),
  };
}

/** A technology file's text (D0410): lengths with units, keys in a steady order, 2-space JSON. */
export function writeTechnologyFile(f: TechnologyFile): string {
  const lines: string[] = [];
  const oneLine = (o: object) => {
    lines.push(`{ ${Object.entries(o).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(", ")} }`);
    return `@@line:${lines.length - 1}@@`;
  };
  const t = f.technology;
  const unit = t.kind === "ic" ? "um" : "mm";
  const L = (nm: number | undefined) => (nm === undefined ? undefined : formatTechLength(nm, unit));
  const rule = (r: TechRule) => ({
    id: r.id, check: r.check, ...(r.layer !== undefined ? { layer: r.layer } : {}), ...(r.hole !== undefined ? { hole: r.hole } : {}), ...(r.other !== undefined ? { other: r.other } : {}),
    ...(r.min !== undefined ? { min: r.check === "area" ? r.min : L(r.min) } : {}), ...(r.max !== undefined ? { max: r.check === "area" ? r.max : L(r.max) } : {}),
    why: r.why, source: r.source, ...(r.cite ? { cite: oneLine(r.cite) } : {}),
    ...(r.reviews?.length ? { reviews: r.reviews.map((v) => ({ ...v, ...(v.at !== undefined ? { at: L(v.at) } : {}) })) } : {}),
  });
  const out = {
    format: TECH_FILE_FORMAT,
    schemaVersion: TECH_FILE_SCHEMA_VERSION,
    id: t.id, name: t.name, kind: t.kind, ...(f.version !== undefined ? { version: f.version } : {}), source: t.source,
    ...(f.provenance ? { provenance: f.provenance } : {}),
    ...(f.shipped ? { shipped: f.shipped } : {}),
    ...(t.sources?.length ? { sources: t.sources } : {}),
    arcTolerance: L(t.arcTolerance), grid: L(t.grid), ...(t.thickness !== undefined ? { thickness: L(t.thickness) } : {}),
    ...(t.pcb ? { pcb: t.pcb } : {}),
    ...(t.stackup ? { stackup: { ...t.stackup, dielectrics: t.stackup.dielectrics.map((d) => oneLine({ ...d, thickness: L(d.thickness) })) } } : {}),
    layers: t.layers.map((l) => ({ ...l, ...(l.thickness !== undefined ? { thickness: L(l.thickness) } : {}) })).map(oneLine),
    rules: t.rules.map(rule),
    ...(f.proposals.length ? { proposals: f.proposals.map((p) => ({ ...p, ...(p.min !== undefined ? { min: L(p.min) } : {}), ...(p.max !== undefined ? { max: L(p.max) } : {}), ...(p.newRule ? { newRule: rule(p.newRule) } : {}) })) } : {}),
  };
  // Layers and dielectrics one per line (short, many): placeholders swapped for their compact JSON.
  return `${JSON.stringify(out, null, 2).replace(/"@@line:(\d+)@@"/g, (_, i: string) => lines[+i]!)}\n`;
}

// ---------- Proposals (D0411) ----------

/** The technology with one proposal applied (the file's proposal list is the caller's). */
export function applyTechProposal(t: Technology, p: TechProposal, date: string): Technology {
  const rules = [...t.rules];
  const i = rules.findIndex((r) => r.id === p.rule);
  if (p.op === "add") {
    if (!p.newRule) throw new Error(`Proposal ${p.id} adds rule ${p.rule} but carries no rule`);
    if (i >= 0) throw new Error(`Proposal ${p.id} adds rule ${p.rule}, which ${t.id} has already`);
    rules.push(p.newRule);
  } else if (p.op === "remove") {
    if (i < 0) throw new Error(`Proposal ${p.id}: ${t.id} has no rule ${p.rule}`);
    rules.splice(i, 1);
  } else {
    if (i < 0) throw new Error(`Proposal ${p.id}: ${t.id} has no rule ${p.rule}`);
    const r = rules[i]!;
    const cite = p.newRule?.cite ?? (r.cite && p.quote ? { ...r.cite, quote: p.quote, read: date } : r.cite);
    rules[i] = { ...r, ...(p.min !== undefined ? { min: p.min } : {}), ...(p.max !== undefined ? { max: p.max } : {}), ...(cite ? { cite } : {}), ...(p.newRule?.why ? { why: p.newRule.why } : {}) };
  }
  return Technology.parse({ ...t, rules });
}

// ---------- Refresh check (D0412) ----------

export interface RefreshFinding {
  rule: string;
  /** same: the line still says the rule's value; changed: it says another; missing: the line isn't there (any more). */
  status: "same" | "changed" | "missing";
  /** The rule's value and the source's now, nm. */
  have?: number;
  now?: number;
  /** The line as the source has it now (label plus what follows, as long as the quote was). */
  line?: string;
  /** The wording around the value changed though the value didn't. */
  reworded?: boolean;
}

const norm = (s: string) => s.replace(/[ \s]+/g, " ").trim();

/**
 * Check a technology's rules against its source's text now (D0412): for each rule citing `source`, find its line
 * again (after its headings, by its label) and read the value at `pick`. Pure: whoever fetched the text (the agent
 * through the browser, the server online, a saved copy) passes it in, so the check itself works offline.
 * Returns a finding per cited rule and a `set` proposal per value that differs.
 */
export function refreshCheck(t: Technology, sourceId: string, text: string, by: { by: string; origin: "human" | "ai"; at: string; newId: () => string }): { findings: RefreshFinding[]; proposals: TechProposal[] } {
  const page = norm(text);
  const findings: RefreshFinding[] = [];
  const proposals: TechProposal[] = [];
  const defUnit = t.kind === "ic" ? "um" : "mm";
  for (const r of t.rules) {
    const c = r.cite;
    if (!c || c.source !== sourceId || !c.label) continue;
    const have = r.min ?? r.max;
    let at = 0;
    let ok = true;
    for (const h of c.after ?? []) {
      const k = page.indexOf(norm(h), at);
      if (k < 0) {
        ok = false;
        break;
      }
      at = k + norm(h).length;
    }
    const label = norm(c.label);
    const k = ok ? page.indexOf(label, at) : -1;
    if (k < 0) {
      findings.push({ rule: r.id, status: "missing", ...(have !== undefined ? { have } : {}) });
      continue;
    }
    const quoteLen = c.quote ? norm(c.quote).length : label.length + 24;
    const rest = page.slice(k + label.length, k + label.length + Math.max(quoteLen - label.length + 24, 40));
    const nums = [...rest.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
    const n = nums[c.pick ?? 0];
    const line = page.slice(k, k + quoteLen);
    if (n === undefined || have === undefined) {
      findings.push({ rule: r.id, status: "missing", ...(have !== undefined ? { have } : {}), line });
      continue;
    }
    const now = r.check === "area" ? n : Math.round(n * UNIT_NM[c.unit ?? defUnit]!);
    const reworded = !!c.quote && norm(c.quote) !== line;
    if (now === have) {
      findings.push({ rule: r.id, status: "same", have, now, line, ...(reworded ? { reworded } : {}) });
      continue;
    }
    findings.push({ rule: r.id, status: "changed", have, now, line, ...(reworded ? { reworded } : {}) });
    const field = r.min !== undefined ? "min" : "max";
    proposals.push({
      id: by.newId(), op: "set", rule: r.id, [field]: now, quote: line, source: sourceId,
      why: `${sourceId} now says ${line.trim()}: ${r.id} ${fmt(have, defUnit)} → ${fmt(now, defUnit)}`,
      by: by.by, origin: by.origin, at: by.at, status: "open",
    });
  }
  return { findings, proposals };
}
const fmt = (nm: number, unit: "mm" | "um") => formatTechLength(nm, unit).replace(" ", "");

// ---------- Staleness (D0412) ----------

const day = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));

/**
 * When a technology's rules were last checked against their sources: the oldest `checked` among the sources its
 * rules cite (a technology is as current as its least current source), how many days before `today`, and whether a
 * refresh is suggested (over 90 days, or never checked). A warning, never a block.
 */
export function techChecked(t: Technology, today: string): { date?: string; days?: number; stale: boolean; line: string } {
  const cited = new Set(t.rules.map((r) => r.cite?.source).filter((s): s is string => !!s));
  const dates = (t.sources ?? []).filter((s) => cited.has(s.id) || !cited.size).map((s) => s.checked).filter((d): d is string => !!d && /^\d{4}-\d{2}-\d{2}/.test(d));
  const who = shortName(t);
  if (!dates.length) return { stale: true, line: `${who} rules: no record of when they were last checked against the fab's source; a refresh check is suggested (technology refresh).` };
  const date = dates.sort()[0]!.slice(0, 10);
  const days = Math.max(0, Math.round((day(today) - day(date)) / 86_400_000));
  const stale = days > TECH_STALE_DAYS;
  return { date, days, stale, line: `${who} rules last checked ${date} (${days} day${days === 1 ? "" : "s"} ago)${stale ? `: over ${TECH_STALE_DAYS} days, a refresh check is suggested before ordering (technology refresh).` : "."}` };
}
/** "JLC" for "JLCPCB 2-layer …", else the technology's name. */
const shortName = (t: Technology) => (/^JLCPCB\b/.test(t.name) ? "JLC" : t.name);
