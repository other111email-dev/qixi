/**
 * Layout rules from knowledge (D0093): facts about nets become KiCad net
 * classes and custom design rules, each one linked to the facts it came
 * from. Derived on demand by plain code (no model, D0009): nothing is stored,
 * so a rule changes when its fact does, and the export writes them into the
 * KiCad project (kicad-io/layout-rules-writer.ts).
 *
 * What is read (an `expected` fact's quantity and unit, D0028):
 * - **current** (unit A/mA) on a net, a pin on it, or a group with the net:
 *   minimum track width by IPC-2221A §6.2 (see `trackWidthFor`).
 * - **voltage** (unit V/kV/mV; "rms" is turned into peak) on a net: spacing
 *   to every other net by IPC-2221A Table 6-1 (`spacingFor`), and between
 *   two such nets by the voltage between them.
 * - a group of kind **differential pair** with two nets, and an **impedance**
 *   fact (Ω) on the group: a pair net class with width and gap for the board's
 *   stackup (IPC-2141 microstrip approximation, `pairGeometry`). An impedance
 *   fact on a single net gives a width (`microstripWidth`).
 * - **length** (unit mm/cm/mil/in) on a net: a maximum routed length.
 *
 * Retired facts and facts overridden on the same topic (knowledge-resolve.ts)
 * are skipped; out-of-date ones still count but the rule says so.
 *
 * Portable (D0019).
 */
import { computeNetlist, type NetlistResult } from "./connectivity.ts";
import { refOfSymbol } from "./enrich.ts";
import type { Fact } from "./knowledge.ts";
import { isProbeFact } from "./knowledge.ts";
import { resolveKnowledge, staleReason } from "./knowledge-resolve.ts";
import { DEFAULT_LAYOUT_SETTINGS, LayoutSettings } from "./layout.ts";
import type { Project } from "./model.ts";
import type { Origin, VerificationLevel } from "./provenance.ts";

export type LayoutRuleKind = "current" | "voltage" | "spacing" | "pair" | "impedance" | "length";

/** A fact a rule came from, with its provenance (D0016). */
export interface RuleFact {
  uuid: string;
  text: string;
  /** "net /VIN", "U1.3 (pin)", "group USB pair" */
  on: string;
  origin?: Origin;
  level?: VerificationLevel;
  by?: string;
  stale: boolean;
}

/** One rule Zhinü derived, as KiCad gets it and why. */
export interface LayoutRule {
  /** Stable: kind + what it's about ("current:/VIN"). */
  id: string;
  kind: LayoutRuleKind;
  nets: string[];
  /** The KiCad net class the export writes (name starts with "Zhinu-"); absent for rules that are only .kicad_dru. */
  netclass?: string;
  /** One line, e.g. "/VIN: tracks ≥ 0.80 mm (2 A)". */
  summary: string;
  /** How it was worked out: formula, inputs, source. */
  why: string;
  /** What KiCad enforces (mm). */
  values: { trackWidth?: number; innerTrackWidth?: number; clearance?: number; pairWidth?: number; pairGap?: number; maxLength?: number };
  facts: RuleFact[];
  /** Things to check by hand (formula outside its range, names KiCad won't pair, …). */
  warnings: string[];
  /** False when the knowledge was read but nothing beyond the board defaults is needed (shown, not exported). */
  active: boolean;
  /** Lowest verification among its facts: a rule is only as checked as what it rests on. */
  level: VerificationLevel;
}

export interface LayoutRuleSet {
  settings: LayoutSettings;
  rules: LayoutRule[];
  /** Facts that look like layout knowledge but couldn't be used, and why. */
  skipped: { fact: string; why: string }[];
}

// ---------- Formulas ----------

const MIL = 0.0254; // mm
const OZ_MILS = 1.378; // 1 oz/ft² copper ≈ 35 µm = 1.378 mil
const roundUp = (v: number, step = 0.05) => Math.round(Math.ceil(v / step - 1e-9) * step * 1e6) / 1e6;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * Track width for a current, IPC-2221A §6.2 (the equation form of its
 * conductor-sizing chart): I = k·ΔT^0.44·A^0.725, A in mil², k = 0.048 for
 * outer layers and 0.024 for inner ones. Width = A / copper thickness.
 * IPC-2152 (2009) has newer, mostly less conservative data; IPC-2221 stays the
 * usual hobby reference and errs on the safe side for outer layers.
 */
export function trackWidthFor(amps: number, s: Pick<LayoutSettings, "tempRise">, copperOz: number, inner = false): number {
  const k = inner ? 0.024 : 0.048;
  const area = (amps / (k * s.tempRise ** 0.44)) ** (1 / 0.725); // mil²
  return (area / (copperOz * OZ_MILS)) * MIL;
}

/**
 * IPC-2221A Table 6-1, electrical conductor spacing (mm) by peak voltage
 * between conductors: B1 internal, B2 external uncoated (sea level–3050 m),
 * B4 external with permanent polymer coating. Above 500 V: per volt.
 * Transcribed from the standard by the agent (not checked against a copy by
 * a person yet, D0093).
 */
const TABLE_6_1: { upTo: number; b1: number; b2: number; b4: number }[] = [
  { upTo: 15, b1: 0.05, b2: 0.1, b4: 0.05 },
  { upTo: 30, b1: 0.05, b2: 0.1, b4: 0.05 },
  { upTo: 50, b1: 0.1, b2: 0.6, b4: 0.13 },
  { upTo: 100, b1: 0.1, b2: 0.6, b4: 0.13 },
  { upTo: 150, b1: 0.2, b2: 0.6, b4: 0.4 },
  { upTo: 170, b1: 0.2, b2: 1.25, b4: 0.4 },
  { upTo: 250, b1: 0.2, b2: 1.25, b4: 0.4 },
  { upTo: 300, b1: 0.2, b2: 1.25, b4: 0.4 },
  { upTo: 500, b1: 0.25, b2: 2.5, b4: 0.8 },
];
const PER_VOLT_ABOVE_500 = { b1: 0.0025, b2: 0.005, b4: 0.00305 };

/** Minimum spacing (mm) for a peak voltage, on outer layers (B2, or B4 when coated) or inner ones (B1). */
export function spacingFor(volts: number, s: Pick<LayoutSettings, "coated">, inner = false): number {
  const col = inner ? "b1" : s.coated ? "b4" : "b2";
  const v = Math.abs(volts);
  const row = TABLE_6_1.find((r) => v <= r.upTo);
  if (row) return row[col];
  return TABLE_6_1.at(-1)![col] + (v - 500) * PER_VOLT_ABOVE_500[col];
}

/**
 * Surface microstrip impedance, IPC-2141 (the approximation also in National
 * Semiconductor AN-905): Z0 = 87/√(εr+1.41) · ln(5.98h / (0.8w + t)), stated
 * for 0.1 < w/h < 2 and 1 < εr < 15. Edge-coupled pair:
 * Zdiff = 2·Z0·(1 − 0.48·e^(−0.96·s/h)).
 */
export function microstripZ0(w: number, h: number, t: number, er: number): number {
  return (87 / Math.sqrt(er + 1.41)) * Math.log((5.98 * h) / (0.8 * w + t));
}
export function microstripZdiff(w: number, s: number, h: number, t: number, er: number): number {
  return 2 * microstripZ0(w, h, t, er) * (1 - 0.48 * Math.exp((-0.96 * s) / h));
}

/** Width for a target impedance (bisection: Z falls as w grows). */
function solveWidth(target: number, z: (w: number) => number): number | undefined {
  let lo = 0.01, hi = 20;
  if (z(lo) < target || z(hi) > target) return undefined;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (z(mid) > target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

const thicknessMm = (oz: number) => oz * OZ_MILS * MIL;

export function microstripWidth(ohms: number, s: LayoutSettings): { width?: number; warnings: string[] } {
  const t = thicknessMm(s.copperOz);
  const w = solveWidth(ohms, (x) => microstripZ0(x, s.dielectric, t, s.er));
  const warnings: string[] = [];
  if (w === undefined) return { warnings: [`No track width gives ${ohms} Ω on a ${s.dielectric} mm dielectric; use KiCad's calculator with your fab's stackup`] };
  if (w / s.dielectric < 0.1 || w / s.dielectric > 2) warnings.push(`w/h = ${r3(w / s.dielectric)} is outside the formula's range (0.1–2): check with your fab's impedance calculator`);
  return { width: w, warnings };
}

/**
 * A pair's width and gap for a differential impedance: the gap is the board's
 * smallest clearance, at least 0.15 mm (FITTED: a common hobby-fab minimum),
 * and the width is solved for it.
 */
export function pairGeometry(ohms: number, s: LayoutSettings): { width?: number; gap: number; warnings: string[] } {
  const gap = Math.max(0.15, s.minClearance);
  const t = thicknessMm(s.copperOz);
  const w = solveWidth(ohms, (x) => microstripZdiff(x, gap, s.dielectric, t, s.er));
  const warnings: string[] = [];
  if (w === undefined) return { gap, warnings: [`No width gives ${ohms} Ω differential with a ${gap} mm gap on a ${s.dielectric} mm dielectric; use KiCad's calculator with your fab's stackup`] };
  if (w / s.dielectric < 0.1 || w / s.dielectric > 2) warnings.push(`w/h = ${r3(w / s.dielectric)} is outside the formula's range (0.1–2): check with your fab's impedance calculator`);
  if (w > 0.6) warnings.push(`${r3(w)} mm is wide for a pair: on a ${s.dielectric} mm dielectric the reference plane is far away. A 4-layer board (thin prepreg to the plane) gives narrow pairs`);
  return { width: w, gap, warnings };
}

// ---------- Reading facts ----------

/** A value in base units (A, V, Ω, mm) from a fact's unit; undefined when the unit isn't one we read. */
function inBase(value: number, unit: string, kind: "current" | "voltage" | "impedance" | "length"): number | undefined {
  const u = unit.trim().replace(/\s+/g, "").replace("µ", "u").replace("μ", "u");
  const prefixes: Record<string, number> = { "": 1, k: 1e3, m: 1e-3, u: 1e-6 };
  const base = kind === "current" ? /^(k|m|u)?A$/i : kind === "voltage" ? /^(k|m|u)?V(dc|ac|pk|peak|rms)?$/i : kind === "impedance" ? /^(k|m)?(Ω|ohms?|R)$/i : undefined;
  if (kind === "length") {
    const mm: Record<string, number> = { mm: 1, cm: 10, m: 1000, mil: MIL, mils: MIL, in: 25.4, inch: 25.4, '"': 25.4, um: 0.001 };
    const k = mm[u.toLowerCase()];
    return k === undefined ? undefined : value * k;
  }
  const m = base?.exec(u);
  if (!m) return undefined;
  // "mA" vs "MA": KiCad people write mA; treat a capital M as milli too for current/voltage (megaamps aren't a thing on a PCB).
  const p = (m[1] ?? "").toLowerCase();
  return value * (prefixes[p] ?? 1);
}

function kindOf(f: Fact): "current" | "voltage" | "impedance" | "length" | undefined {
  if (!isProbeFact(f) || !f.expected) return undefined;
  const q = f.expected.quantity.toLowerCase();
  const u = f.expected.unit;
  if (/length/.test(q) && inBase(1, u, "length") !== undefined) return "length";
  if (/impedance/.test(q) && inBase(1, u, "impedance") !== undefined) return "impedance";
  if (inBase(1, u, "current") !== undefined && !/voltage/.test(q)) return "current";
  if (inBase(1, u, "voltage") !== undefined && !/(ripple|noise|drop)/.test(q)) return "voltage";
  return undefined;
}

/** The value a rule must hold for: the largest magnitude stated (max, nominal, min), in base units; rms voltage → peak. */
function magnitude(f: Fact, kind: "current" | "voltage" | "impedance" | "length"): number | undefined {
  const e = f.expected!;
  const vals = kind === "impedance" ? [e.nominal ?? (e.min !== undefined && e.max !== undefined ? (e.min + e.max) / 2 : e.max ?? e.min)] : kind === "length" ? [e.max ?? e.nominal] : [e.max, e.nominal, e.min];
  const got = vals.filter((v): v is number => v !== undefined && Number.isFinite(v)).map((v) => inBase(Math.abs(v), e.unit, kind)!).filter((v) => v !== undefined);
  if (!got.length) return undefined;
  let v = Math.max(...got);
  if (kind === "voltage" && (/rms/i.test(e.unit) || /\brms\b/i.test(e.quantity) || /\brms\b/i.test(e.condition ?? ""))) v *= Math.SQRT2;
  return v;
}

const fmtA = (a: number) => (a < 1 ? `${r3(a * 1000)} mA` : `${r3(a)} A`);
const fmtV = (v: number) => (v >= 1000 ? `${r3(v / 1000)} kV` : `${r3(v)} V`);
const mm = (v: number) => `${v.toFixed(2)} mm`;
const LEVEL_ORDER: VerificationLevel[] = ["disputed", "unverified", "acknowledged", "verified"];
const lowest = (fs: RuleFact[]): VerificationLevel => fs.reduce<VerificationLevel>((lo, f) => (LEVEL_ORDER.indexOf(f.level ?? "unverified") < LEVEL_ORDER.indexOf(lo) ? f.level ?? "unverified" : lo), "verified");
/** Net class names: KiCad allows most characters, but these go into rule conditions in quotes. */
const className = (s: string) => `Zhinu-${s.replace(/[^A-Za-z0-9_.+-]+/g, "_")}`;

function ruleFact(project: Project, f: Fact, on: string, netlist: NetlistResult): RuleFact {
  const p = project.provenance[f.uuid];
  return {
    uuid: f.uuid,
    text: f.text,
    on,
    ...(p ? { origin: p.origin, level: p.verification.level } : {}),
    ...(p ? { by: p.createdBy.kind === "human" ? p.createdBy.id : `${p.createdBy.model} (${p.createdBy.id})` } : {}),
    stale: staleReason(project, f.target, f.basis, netlist) !== undefined,
  };
}

/** Layout facts per net: own, inherited from groups (knowledge-resolve precedence), and pin facts on the net. */
function netFacts(project: Project, netlist: NetlistResult): Map<string, { fact: Fact; on: string }[]> {
  const out = new Map<string, { fact: Fact; on: string }[]>();
  const add = (net: string, fact: Fact, on: string) => {
    const l = out.get(net) ?? [];
    if (!l.some((x) => x.fact.uuid === fact.uuid)) l.push({ fact, on });
    out.set(net, l);
  };
  const facts = Object.values(project.knowledge ?? {}).filter((f) => !f.retired && kindOf(f));
  if (!facts.length) return out;
  const pinNet = new Map<string, string>();
  for (const n of netlist.nets) for (const node of n.nodes) pinNet.set(`${node.ref}.${node.pin}`, n.name);
  const nets = new Set(netlist.nets.map((n) => n.name));
  // Nets that have (or inherit) layout facts: their own, and every net member of a group with one.
  const candidates = new Set<string>();
  for (const f of facts) {
    if (f.target.type === "net") candidates.add(f.target.name);
    if (f.target.type === "group") for (const m of project.groups[f.target.id]?.members ?? []) if (m.type === "net") candidates.add(m.name);
  }
  for (const name of candidates) {
    if (!nets.has(name)) continue;
    const r = resolveKnowledge(project, { type: "net", name }, netlist);
    for (const rf of r.facts) {
      if (rf.retired || rf.overriddenBy || !kindOf(rf.fact)) continue;
      add(name, rf.fact, rf.source.via === "group" ? `group "${rf.source.name}"` : `net ${name}`);
    }
  }
  for (const f of facts) {
    if (f.target.type !== "pin") continue;
    const ref = refOfSymbol(project, f.target.id);
    const net = pinNet.get(`${ref}.${f.target.pin}`);
    if (net) add(net, f, `${ref}.${f.target.pin}`);
  }
  return out;
}

const isDiffPairGroup = (kind: string) => /diff(erential)?[\s_-]*pair|\bdiff\b|\bLVDS\b|\bUSB\b.*pair/i.test(kind);

/**
 * KiCad's differential-pair naming, read from KiCad 9.0.8 (D0023), not
 * copied: pcbnew/drc/drc_engine.cpp, DRC_ENGINE::MatchDpSuffix. Walking back
 * from the end of the name over digits and "_", the first "+"/"P" or "−"/"N"
 * is the polarity; the complement swaps it. Returns the complement and the
 * base name, or undefined when the name isn't a pair member.
 */
export function diffPairComplement(name: string): { complement: string; base: string; polarity: 1 | -1 } | undefined {
  let count = 0;
  for (let i = name.length - 1; i >= 0; i--, count++) {
    const ch = name[i]!;
    if ((ch >= "0" && ch <= "9") || ch === "_") continue;
    const swap: Record<string, [string, 1 | -1]> = { "+": ["-", 1], "-": ["+", -1], N: ["P", -1], P: ["N", 1] };
    const hit = swap[ch];
    if (!hit) return undefined;
    count++;
    const base = name.slice(0, name.length - count);
    return { complement: `${base}${hit[0]}${name.slice(name.length - count + 1)}`, base, polarity: hit[1] };
  }
  return undefined;
}

// ---------- Deriving ----------

export function layoutSettings(project: Project): LayoutSettings {
  return LayoutSettings.parse(project.layout?.settings ?? DEFAULT_LAYOUT_SETTINGS);
}

/** The layout rules the design's knowledge implies (D0093). */
export function deriveLayoutRules(project: Project, netlist: NetlistResult = computeNetlist(project)): LayoutRuleSet {
  const s = layoutSettings(project);
  const rules: LayoutRule[] = [];
  const skipped: LayoutRuleSet["skipped"] = [];
  const perNet = netFacts(project, netlist);
  const rf = (f: Fact, on: string) => ruleFact(project, f, on, netlist);

  // Current → width, one class per current value (nets with the same current share it).
  const byCurrent = new Map<string, { amps: number; nets: string[]; facts: RuleFact[] }>();
  // Voltage → spacing.
  const volts = new Map<string, { v: number; facts: RuleFact[] }>();
  for (const [net, list] of [...perNet].sort((a, b) => a[0].localeCompare(b[0]))) {
    const cur = list.filter((x) => kindOf(x.fact) === "current");
    const amps = Math.max(0, ...cur.map((x) => magnitude(x.fact, "current") ?? 0));
    if (cur.length && amps > 0) {
      const key = fmtA(amps);
      const e = byCurrent.get(key) ?? { amps, nets: [], facts: [] };
      e.nets.push(net);
      for (const x of cur) if (!e.facts.some((y) => y.uuid === x.fact.uuid)) e.facts.push(rf(x.fact, x.on));
      byCurrent.set(key, e);
    } else for (const x of cur) skipped.push({ fact: x.fact.uuid, why: "current fact without a number (min, nominal or max)" });
    const vol = list.filter((x) => kindOf(x.fact) === "voltage");
    const v = Math.max(0, ...vol.map((x) => magnitude(x.fact, "voltage") ?? 0));
    if (vol.length && v > 0) volts.set(net, { v, facts: vol.map((x) => rf(x.fact, x.on)) });
    for (const x of list.filter((y) => kindOf(y.fact) === "length")) {
      const max = magnitude(x.fact, "length");
      if (max === undefined || max <= 0) {
        skipped.push({ fact: x.fact.uuid, why: "length fact without a maximum" });
        continue;
      }
      const facts = [rf(x.fact, x.on)];
      rules.push({
        id: `length:${net}`, kind: "length", nets: [net], summary: `${net}: routed length ≤ ${mm(max)}`,
        why: `"${x.fact.text}" (${x.on}): KiCad's DRC checks the net's routed length (a length constraint).`,
        values: { maxLength: r3(max) }, facts, warnings: [], active: true, level: lowest(facts),
      });
    }
  }
  for (const [key, e] of [...byCurrent].sort((a, b) => a[1].amps - b[1].amps)) {
    const outer = Math.max(s.minTrack, roundUp(trackWidthFor(e.amps, s, s.copperOz)));
    const inner = Math.max(s.minTrack, roundUp(trackWidthFor(e.amps, s, s.innerCopperOz, true)));
    const active = outer > s.minTrack || (s.layers > 2 && inner > s.minTrack);
    rules.push({
      id: `current:${key}`, kind: "current", nets: e.nets, ...(active ? { netclass: className(key.replace(" ", "")) } : {}),
      summary: active ? `${e.nets.join(", ")}: tracks ≥ ${mm(outer)}${s.layers > 2 ? ` outer, ≥ ${mm(inner)} inner` : ""} (${key})` : `${e.nets.join(", ")}: ${key} fits the board's ${mm(s.minTrack)} minimum`,
      why: `IPC-2221A §6.2: I = k·ΔT^0.44·A^0.725 (k = 0.048 outer${s.layers > 2 ? ", 0.024 inner" : ""}), for ${key} at ${s.tempRise} °C rise in ${s.copperOz} oz copper${s.layers > 2 ? ` (${s.innerCopperOz} oz inner)` : ""}: ${r3(trackWidthFor(e.amps, s, s.copperOz))} mm, rounded up to 0.05 mm.`,
      values: active ? { trackWidth: outer, ...(s.layers > 2 ? { innerTrackWidth: inner } : {}) } : {},
      facts: e.facts, warnings: e.amps > 10 ? ["Above 10 A IPC-2221's charts are extrapolated: consider IPC-2152, a pour, or busbars"] : [], active, level: lowest(e.facts),
    });
  }
  // Voltage classes: one per spacing value.
  const bySpacing = new Map<number, { v: number; nets: string[]; facts: RuleFact[] }>();
  for (const [net, { v, facts }] of volts) {
    const sp = Math.max(s.minClearance, roundUp(spacingFor(v, s), 0.05));
    const e = bySpacing.get(sp) ?? { v: 0, nets: [], facts: [] };
    e.v = Math.max(e.v, v);
    e.nets.push(net);
    for (const f of facts) if (!e.facts.some((y) => y.uuid === f.uuid)) e.facts.push(f);
    bySpacing.set(sp, e);
  }
  for (const [sp, e] of [...bySpacing].sort((a, b) => a[0] - b[0])) {
    e.nets.sort();
    const active = sp > s.minClearance;
    const col = s.coated ? "B4 (outer, coated)" : "B2 (outer, uncoated, up to 3050 m)";
    rules.push({
      id: `voltage:${sp}`, kind: "voltage", nets: e.nets, ...(active ? { netclass: className(`${Math.round(e.v * 10) / 10}V`) } : {}),
      summary: active ? `${e.nets.join(", ")}: clearance ≥ ${mm(sp)} to other nets (up to ${fmtV(e.v)})` : `${e.nets.join(", ")}: ${fmtV(e.v)} needs no more than the board's ${mm(s.minClearance)} clearance`,
      why: `IPC-2221A Table 6-1, column ${col}: ${fmtV(e.v)} peak → ${r3(spacingFor(e.v, s))} mm. The voltage is taken to ground; between two high-voltage nets a spacing rule uses the voltage between them.`,
      values: active ? { clearance: sp } : {}, facts: e.facts,
      warnings: [], active, level: lowest(e.facts),
    });
  }
  // Pairwise spacing between high-voltage nets (e.g. +48 V next to −48 V: 96 V between them).
  const hv = [...volts].map(([net, x]) => {
    const f = perNet.get(net)!.find((y) => kindOf(y.fact) === "voltage")!.fact.expected!;
    // AC swings both ways: ±peak. DC: the stated range.
    const ac = /rms|\bac\b|peak|pk/i.test(`${f.unit} ${f.quantity} ${f.condition ?? ""}`);
    const signed = [f.max, f.nominal, f.min].filter((v): v is number => v !== undefined).map((v) => inBase(v, f.unit, "voltage")!).filter((v) => v !== undefined);
    return { net, v: x.v, lo: ac ? -x.v : Math.min(...signed), hi: ac ? x.v : Math.max(...signed), facts: x.facts };
  });
  for (let i = 0; i < hv.length; i++) {
    for (let j = i + 1; j < hv.length; j++) {
      const a = hv[i]!, b = hv[j]!;
      const between = Math.max(Math.abs(a.hi - b.lo), Math.abs(b.hi - a.lo));
      const need = roundUp(spacingFor(between, s), 0.05);
      const each = Math.max(s.minClearance, roundUp(spacingFor(a.v, s), 0.05), roundUp(spacingFor(b.v, s), 0.05));
      if (need <= each) continue;
      const facts = [...a.facts, ...b.facts];
      rules.push({
        id: `spacing:${a.net}|${b.net}`, kind: "spacing", nets: [a.net, b.net], summary: `${a.net} ↔ ${b.net}: clearance ≥ ${mm(need)} (${fmtV(between)} between them)`,
        why: `IPC-2221A Table 6-1: ${fmtV(between)} between the nets (from their stated voltages) → ${r3(spacingFor(between, s))} mm, more than either net's own class.`,
        values: { clearance: need }, facts, warnings: [], active: true, level: lowest(facts),
      });
    }
  }

  // Differential pairs (groups) and single-ended impedance (nets).
  const pairNets = new Set<string>();
  for (const g of Object.values(project.groups ?? {})) {
    if (!isDiffPairGroup(g.kind)) continue;
    const pinNet = new Map<string, string>();
    for (const n of netlist.nets) for (const node of n.nodes) pinNet.set(`${node.ref}.${node.pin}`, n.name);
    const nets = [...new Set(g.members.flatMap((m) => (m.type === "net" ? [m.name] : m.type === "pin" ? [pinNet.get(`${refOfSymbol(project, m.id)}.${m.pin}`)].filter((x): x is string => !!x) : [])))];
    const own = Object.values(project.knowledge ?? {}).filter((f) => !f.retired && f.target.type === "group" && f.target.id === g.uuid);
    const imp = own.find((f) => kindOf(f) === "impedance");
    const ohms = imp ? magnitude(imp, "impedance") : undefined;
    const facts = imp ? [rf(imp, `group "${g.name}"`)] : [];
    const warnings: string[] = [];
    if (nets.length !== 2) {
      skipped.push({ fact: g.uuid, why: `differential pair group "${g.name}" has ${nets.length} nets; a pair needs exactly two` });
      continue;
    }
    for (const n of nets) pairNets.add(n);
    const [a, b] = nets as [string, string];
    const dp = diffPairComplement(a);
    if (!dp || dp.complement !== b) warnings.push(`KiCad only pairs nets named like X_P/X_N or X+/X−: rename ${a} and ${b} so the router and DRC see a pair`);
    const geo = ohms ? pairGeometry(ohms, s) : undefined;
    warnings.push(...(geo?.warnings ?? []));
    if (!ohms) warnings.push("No impedance fact on the group: the pair uses the board's default width and gap. Add one (e.g. expected impedance 90 Ω) to get them from the stackup");
    const width = geo?.width ? Math.max(s.minTrack, Math.round(geo.width * 100) / 100) : undefined;
    const base = dp?.base ?? g.name;
    rules.push({
      id: `pair:${g.uuid}`, kind: "pair", nets: [a, b], netclass: className(`pair-${base.replace(/^\//, "") || g.name}`),
      summary: ohms ? `${a} / ${b}: ${r3(ohms)} Ω pair, ${width !== undefined ? `${mm(width)} wide, ` : ""}${mm(geo!.gap)} gap` : `${a} / ${b}: differential pair`,
      why: ohms ? `IPC-2141 surface microstrip: Zdiff = 2·Z0·(1 − 0.48·e^(−0.96·s/h)), Z0 = 87/√(εr+1.41)·ln(5.98h/(0.8w+t)), with h = ${s.dielectric} mm, εr = ${s.er}, t = ${r3(thicknessMm(s.copperOz))} mm, gap s = ${geo!.gap} mm (the smallest the board allows, at least 0.15 mm); solved for w. Width and gap are held to ±10 % (FITTED tolerance).` : `Group "${g.name}" (${g.kind}) says these nets are a pair.`,
      values: { ...(width !== undefined ? { pairWidth: width } : {}), ...(geo ? { pairGap: geo.gap } : {}) }, facts, warnings, active: true, level: facts.length ? lowest(facts) : "unverified",
    });
  }
  for (const [net, list] of perNet) {
    if (pairNets.has(net)) continue;
    const imp = list.find((x) => kindOf(x.fact) === "impedance");
    if (!imp) continue;
    const ohms = magnitude(imp.fact, "impedance");
    if (!ohms) continue;
    const g = microstripWidth(ohms, s);
    const facts = [rf(imp.fact, imp.on)];
    const width = g.width !== undefined ? Math.max(s.minTrack, Math.round(g.width * 100) / 100) : undefined;
    rules.push({
      id: `impedance:${net}`, kind: "impedance", nets: [net], ...(width !== undefined ? { netclass: className(`${Math.round(ohms)}ohm`) } : {}),
      summary: width !== undefined ? `${net}: ${r3(ohms)} Ω, tracks ${mm(width)}` : `${net}: ${r3(ohms)} Ω`,
      why: `IPC-2141 surface microstrip Z0 = 87/√(εr+1.41)·ln(5.98h/(0.8w+t)), h = ${s.dielectric} mm, εr = ${s.er}, t = ${r3(thicknessMm(s.copperOz))} mm; solved for w. Width held to ±10 % (FITTED tolerance).`,
      values: width !== undefined ? { trackWidth: width } : {}, facts, warnings: g.warnings, active: width !== undefined, level: lowest(facts),
    });
  }
  return { settings: s, rules, skipped };
}

/** The rules as text, for the agent and the CLI. */
export function describeLayoutRules(set: LayoutRuleSet, project: Project): string {
  const s = set.settings;
  const lines = [`Board: ${s.layers} copper layers, ${s.copperOz} oz outer copper, ${s.tempRise} °C allowed rise, dielectric ${s.dielectric} mm (εr ${s.er})${s.coated ? ", coated" : ""}; minimum track ${s.minTrack} mm, clearance ${s.minClearance} mm.`];
  if (!set.rules.length) lines.push("No layout rules: no facts give a net's current, voltage, impedance or length, and no group is a differential pair. Add expected facts (e.g. current 2 A on a net) or a 'differential pair' group.");
  for (const r of set.rules) {
    lines.push(`- [${r.active ? r.kind : `${r.kind}, nothing to add`}] ${r.summary}${r.netclass ? ` → net class ${r.netclass}` : r.active ? " → .kicad_dru rule" : ""}`);
    lines.push(`  why: ${r.why}`);
    for (const f of r.facts) lines.push(`  from fact #${f.uuid.slice(0, 8)} on ${f.on}: "${f.text}" (${f.origin ?? "?"}, ${f.level ?? "unverified"}${f.stale ? ", OUT OF DATE" : ""})`);
    for (const w of r.warnings) lines.push(`  check: ${w}`);
  }
  for (const k of set.skipped) {
    const f = project.knowledge[k.fact];
    lines.push(`- skipped ${f ? `fact "${f.text}"` : `group ${project.groups[k.fact]?.name ?? k.fact}`}: ${k.why}`);
  }
  return lines.join("\n");
}
