/**
 * One reader for what people type to name a part, a pin, a net, a value or a footprint (D0339).
 * Used by Find (Ctrl+F), `resolveTarget` (so the agent's highlight / show_probe and the server's
 * query.resolve) and the chat's `/why` names.
 *
 * Pins, all meaning pin 1 of Y1, case-insensitive: "Y1.1", "Y1 pin 1", "Y1pin1", "Y1-1", "Y1:1",
 * "Y1 1", "Y1/1", "Y1#1", and by the pin's name: "Y1 OUT", "Y1.OUT". An exact part name wins
 * ("R1-1" is the part R1-1 if there is one). Nets with or without their sheet path ("/stage/OUT"
 * from "OUT" or "stage/OUT"); values with unit variants ("100n" = "100nF" = "0.1u").
 *
 * Built for typing: `buildFindIndex` walks the design once (O(parts + pins)); each query then only
 * looks things up or walks the flat lists (a 1000-part design: well under a millisecond per query,
 * find-query.test.ts). Portable (D0019), plain code, no AI.
 */
import { type NetlistResult, sheetInstances } from "./connectivity.ts";
import { parseValue } from "./debug-sim.ts";
import type { Project } from "./model.ts";

export interface FindPin {
  number: string;
  name: string;
}

export interface FindPart {
  /** Designator as written ("Y1"). */
  ref: string;
  value: string;
  footprint: string;
  libId: string;
  /** Sheet copies it is on (instance paths). */
  paths: string[];
  /** Its pins over all its units (one per number). */
  pins: FindPin[];
  /** Value as a number, when it is one ("100n" → 1e-7). */
  num?: number;
  /** Per placed unit, for the pin's net: "<path>|<symbol uuid>". */
  units: { key: string; unit: number }[];
  /** What a word may be found in (lower case): designator, value, footprint, library id, sheet names. */
  hay: string;
}

export interface FindIndex {
  parts: FindPart[];
  /** Lower-case designator → part. */
  byRef: Map<string, FindPart>;
  /** Net names as the netlist has them. */
  nets: string[];
  netlist?: NetlistResult;
}

/** The design as Find reads it. Build once per design change (the web memoises it), then query as often as you like. */
export function buildFindIndex(project: Project, netlist?: NetlistResult, sheetName: (path: string) => string = () => ""): FindIndex {
  const live = new Set(sheetInstances(project).map((i) => i.path));
  const byRef = new Map<string, FindPart>();
  const parts: FindPart[] = [];
  for (const doc of Object.values(project.sheets)) {
    for (const s of doc.symbols) {
      const lib = doc.libSymbols[s.libId];
      for (const a of s.annotations) {
        if (!live.has(a.path) || a.reference.startsWith("#")) continue; // power symbols are nets, not parts
        const k = a.reference.toLowerCase();
        let p = byRef.get(k);
        if (!p) {
          const value = s.fields.Value ?? "";
          const num = parseValue(value);
          p = { ref: a.reference, value, footprint: s.fields.Footprint ?? "", libId: s.libId, paths: [], pins: [], units: [], hay: "", ...(num !== undefined ? { num } : {}) };
          byRef.set(k, p);
          parts.push(p);
        }
        if (!p.paths.includes(a.path)) p.paths.push(a.path);
        p.units.push({ key: `${a.path}|${s.uuid}`, unit: a.unit });
        for (const pin of lib?.pins ?? []) {
          if (pin.unit !== 0 && pin.unit !== a.unit) continue;
          if (!p.pins.some((x) => x.number === pin.number)) p.pins.push({ number: pin.number, name: pin.name === "~" ? "" : pin.name });
        }
      }
    }
  }
  for (const p of parts) p.hay = `${p.ref} ${p.value} ${p.footprint} ${p.libId} ${p.paths.map(sheetName).join(" ")}`.toLowerCase();
  return { parts, byRef, nets: (netlist?.nets ?? []).map((n) => n.name), ...(netlist ? { netlist } : {}) };
}

/**
 * The separators between a part and its pin: " pin ", "pin", ".", ":", "-", "/", "#", or spaces.
 * "pin" is tried first so "Y1 pin 1" isn't read as pin "pin 1".
 */
const SEP = /^(?:\s*pin\s*|\s*[.:\-/#]\s*|\s+)/i;

/**
 * Every way `q` splits into a known part and the rest as its pin, shortest part first (block pins
 * have dots in their names, "A1.J2.1", D0114). `isRef` says whether a string names a part.
 */
export function pinSplits(q: string, isRef: (ref: string) => boolean): { ref: string; pin: string }[] {
  const t = q.trim();
  const out: { ref: string; pin: string }[] = [];
  for (let i = 1; i < t.length; i++) {
    const head = t.slice(0, i);
    if (!isRef(head)) continue;
    const rest = t.slice(i);
    const sep = SEP.exec(rest);
    if (!sep) continue;
    const pin = rest.slice(sep[0].length).trim();
    if (pin) out.push({ ref: head, pin });
    // "Y1 pin" with nothing after: no pin yet (Find lists all of Y1's pins).
  }
  return out;
}

/** A part's pins that `pin` names: by number first, then by name (case-insensitive). Empty when none. */
export function pinsNamed(pins: FindPin[], pin: string): FindPin[] {
  const p = pin.trim();
  const exact = pins.filter((x) => x.number === p);
  if (exact.length) return exact;
  const lo = p.toLowerCase();
  const num = pins.filter((x) => x.number.toLowerCase() === lo);
  if (num.length) return num;
  return pins.filter((x) => x.name && x.name.toLowerCase() === lo);
}

/** What `q` names as a pin of a part, if it does: the part and the matching pins. An exact part name wins (returns undefined). */
export function findPin(idx: FindIndex, q: string): { part: FindPart; pins: FindPin[]; typed: string } | undefined {
  const t = q.trim();
  if (!t || idx.byRef.has(t.toLowerCase())) return undefined;
  for (const s of pinSplits(t, (r) => idx.byRef.has(r.toLowerCase()))) {
    const part = idx.byRef.get(s.ref.toLowerCase())!;
    const pins = pinsNamed(part.pins, s.pin);
    if (pins.length) return { part, pins, typed: s.pin };
  }
  return undefined;
}

/** Nets `q` names: exact, then case-insensitive, then without / with sheet paths ("OUT" → "/stage/OUT" when that is the only one). */
export function netsNamed(names: Iterable<string>, q: string): string[] {
  const t = q.trim().replace(/^net[:\s]+/i, "");
  const list = [...names];
  if (!t) return [];
  const exact = list.filter((n) => n === t);
  if (exact.length) return exact;
  const lo = t.toLowerCase(), bare = lo.replace(/^\/+/, "");
  const ci = list.filter((n) => n.toLowerCase() === lo || n.toLowerCase().replace(/^\/+/, "") === bare);
  if (ci.length) return ci;
  return list.filter((n) => n.toLowerCase().endsWith(`/${bare}`));
}

/** One match, for a list (Find) or for resolving (resolveTarget). */
export interface FindMatch {
  /** What resolveTarget understands: "Q25", "Q25.1", "net:GND". */
  target: string;
  kind: "part" | "pin" | "net";
  ref?: string;
  pin?: FindPin;
  part?: FindPart;
  net?: string;
  /** How well it matches: lower is better (0 = exactly what was typed). */
  rank: number;
}

const collator = new Intl.Collator(undefined, { numeric: true });
const natural = (a: string, b: string) => collator.compare(a, b);

/** The net of a part's pin (first placed unit that has it). */
export function pinNet(idx: FindIndex, part: FindPart, pin: string): string | undefined {
  for (const u of part.units) {
    const n = idx.netlist?.itemNets.get(`${u.key}|${pin}`);
    if (n) return n;
  }
  return undefined;
}

/**
 * Everything `query` finds, best first, at most `max`:
 * - a pin form ("Y1pin1", "Y1 OUT") → those pins; a part followed by a separator and a pin prefix → its pins starting so;
 * - parts whose designator, value (numerically too: "100n" finds "100nF" and "0.1u"), footprint, library id or
 *   sheet name (given to buildFindIndex) hold every word; exact designators first;
 * - nets whose name holds every word; exact names first.
 */
export function findMatches(idx: FindIndex, query: string, max = 40): FindMatch[] {
  const q = query.trim();
  if (!q) return [];
  const out: FindMatch[] = [];
  const exactPart = idx.byRef.get(q.toLowerCase());
  // Pins: an exact form first.
  const fp = findPin(idx, q);
  if (fp) for (const pin of fp.pins) out.push({ target: `${fp.part.ref}.${pin.number}`, kind: "pin", ref: fp.part.ref, pin, part: fp.part, rank: 0 });
  // A part and a separator (and maybe the start of a pin): list its pins, so typing "Y1 " shows them.
  if (!exactPart || /[\s.:\-/#]$/.test(query)) {
    const splits = pinSplits(q.replace(/(\s*pin)$/i, "$1 _"), (r) => idx.byRef.has(r.toLowerCase())).map((s) => ({ ...s, pin: s.pin === "_" ? "" : s.pin }));
    if (exactPart && /[\s.:\-/#]$/.test(query)) splits.push({ ref: exactPart.ref, pin: "" });
    for (const s of splits) {
      const part = idx.byRef.get(s.ref.toLowerCase())!;
      const lo = s.pin.toLowerCase();
      for (const pin of [...part.pins].sort((a, b) => natural(a.number, b.number))) {
        if (lo && !pin.number.toLowerCase().startsWith(lo) && !pin.name.toLowerCase().startsWith(lo)) continue;
        out.push({ target: `${part.ref}.${pin.number}`, kind: "pin", ref: part.ref, pin, part, rank: 1 });
      }
    }
    if (out.length) return dedupe(out).slice(0, max);
  }
  // Parts.
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const nums = words.map((w) => (/^[\d.]/.test(w) ? parseValue(w) : undefined));
  const parts: FindMatch[] = [];
  for (const p of idx.parts) {
    const hay = p.hay;
    let ok = true;
    for (let i = 0; i < words.length && ok; i++) {
      const n = nums[i];
      ok = hay.includes(words[i]!) || (n !== undefined && p.num !== undefined && Math.abs(p.num - n) <= Math.abs(n) * 1e-9);
    }
    if (ok) parts.push({ target: p.ref, kind: "part", ref: p.ref, part: p, rank: p === exactPart ? 0 : p.ref.toLowerCase().startsWith(q.toLowerCase()) ? 1 : 2 });
  }
  parts.sort((a, b) => a.rank - b.rank || natural(a.ref!, b.ref!));
  out.push(...parts.slice(0, max));
  // Nets.
  const named = new Set(netsNamed(idx.nets, q));
  const nets: FindMatch[] = [];
  for (const n of idx.nets) {
    const lo = n.toLowerCase();
    if (named.has(n) || words.every((w) => lo.includes(w))) nets.push({ target: `net:${n}`, kind: "net", net: n, rank: named.has(n) ? 0 : 2 });
  }
  nets.sort((a, b) => a.rank - b.rank || natural(a.net!, b.net!));
  out.push(...nets.slice(0, max));
  // Exact things first, whatever they are; otherwise parts before nets (stable).
  return dedupe(out.map((m, i) => ({ m, i })).sort((a, b) => Number(a.m.rank !== 0) - Number(b.m.rank !== 0) || a.i - b.i).map((x) => x.m)).slice(0, max);
}

const dedupe = (hits: FindMatch[]) => [...new Map(hits.map((h) => [h.target, h])).values()];
