/**
 * KiCad netlist (kicadsexpr format, from `kicad-cli sch export netlist`)
 * reading, and comparison of netlists by connectivity (D0014).
 */
import type { Net } from "@zhinu/core";
import { atom, child, children, parseSExpr } from "./sexpr.ts";

export interface SimpleNet {
  name: string;
  /** "REF.PIN", e.g. "R1.2" */
  nodes: string[];
}

export function parseKicadNetlist(text: string): SimpleNet[] {
  const root = parseSExpr(text);
  const nets = child(root, "nets");
  if (!nets) return [];
  return children(nets, "net").map((n) => ({
    name: atom(child(n, "name")) ?? "",
    nodes: children(n, "node").map((nd) => `${atom(child(nd, "ref"))}.${atom(child(nd, "pin"))}`),
  }));
}

/** Each component's footprint (`(components (comp (ref …) (footprint …)))`), by designator, from a KiCad netlist. */
export function parseKicadNetlistFootprints(text: string): Record<string, string> {
  const comps = child(parseSExpr(text), "components");
  const out: Record<string, string> = {};
  for (const c of comps ? children(comps, "comp") : []) out[atom(child(c, "ref")) ?? ""] = atom(child(c, "footprint")) ?? "";
  return out;
}

export const toSimpleNets = (nets: Net[]): SimpleNet[] =>
  nets.map((n) => ({ name: n.name, nodes: n.nodes.map((x) => `${x.ref}.${x.pin}`) }));

const collator = new Intl.Collator("en", { numeric: true });

/** Canonical form: each net as its sorted, de-duplicated node list; nets sorted. Names ignored. */
export function canonicalNets(nets: SimpleNet[]): string[][] {
  return nets
    .map((n) => [...new Set(n.nodes)].sort(collator.compare))
    .filter((n) => n.length > 0)
    .sort((a, b) => collator.compare(a.join(" "), b.join(" ")));
}

export interface NetDiff {
  equal: boolean;
  /** Nets only in `expected` / only in `actual` (as node lists). */
  missing: string[][];
  extra: string[][];
}

export function diffNets(expected: SimpleNet[], actual: SimpleNet[]): NetDiff {
  const e = canonicalNets(expected).map((n) => n.join(" "));
  const a = canonicalNets(actual).map((n) => n.join(" "));
  const aSet = new Set(a), eSet = new Set(e);
  const missing = e.filter((x) => !aSet.has(x)).map((x) => x.split(" "));
  const extra = a.filter((x) => !eSet.has(x)).map((x) => x.split(" "));
  return { equal: missing.length === 0 && extra.length === 0, missing, extra };
}

/** Nets whose names differ between `expected` and `actual` (nets matched by their nodes). */
export function diffNames(expected: SimpleNet[], actual: SimpleNet[]): { nodes: string; expected: string; actual: string | undefined }[] {
  const key = (n: SimpleNet) => [...new Set(n.nodes)].sort(collator.compare).join(" ");
  const ours = new Map(actual.map((n) => [key(n), n.name]));
  return expected
    .map((n) => ({ nodes: key(n), expected: n.name, actual: ours.get(key(n)) }))
    .filter((x) => x.expected !== x.actual);
}

/** How two netlists' connectivity compares, pin by pin (batch 32 g11, D0509): names ignored. */
export interface ConnectivityComparison {
  /** Same nets (as sets of pins), allowing the pin swaps listed. */
  equal: boolean;
  /** 0..1: the F1 of "these two pins are joined" over every joined pair in either netlist. */
  score: number;
  /** Pins on a net in one netlist and on none in the other. */
  onlyInA: string[];
  onlyInB: string[];
  /** A's nets that B splits or joins differently: A's pins, and B's nets they are on (each as its pins in A's net). */
  differ: { a: string[]; aName: string; b: { name: string; pins: string[] }[] }[];
  /** Two-pin parts whose two pins are the other way round in B (harmless for a resistor; not for a diode). */
  swapped: string[];
}

/**
 * Compare connectivity: A is the reference (the original's netlist, or the agent's own second reading),
 * B what was drawn. Nets of one pin are left out (an unconnected pin). A two-pin part whose pins sit on
 * the same two nets the other way round is counted as matching and listed in `swapped`.
 */
export function compareConnectivity(a: SimpleNet[], b: SimpleNet[]): ConnectivityComparison {
  const keep = (ns: SimpleNet[]) => ns.map((n) => ({ name: n.name, nodes: [...new Set(n.nodes)] })).filter((n) => n.nodes.length > 1);
  const A = keep(a);
  let B = keep(b);
  const netOf = (ns: { nodes: string[] }[]) => {
    const m = new Map<string, number>();
    ns.forEach((n, i) => n.nodes.forEach((p) => m.set(p, i)));
    return m;
  };
  const inA = netOf(A);
  // Two-pin parts the other way round: a part's two pins are swapped in B when that makes more pin pairs agree
  // with A, part by part in a fixed order, pass after pass until nothing improves (swapped parts on the same
  // nets, as a row of capacitors drawn upside down, would otherwise vouch for each other).
  const swapped: string[] = [];
  const pinsOf = new Map<string, string[]>();
  // Every pin either netlist knows, unconnected ones too: a part is two-pin only if it has two pins in all.
  for (const p of new Set([...a, ...b].flatMap((n) => n.nodes))) {
    const dot = p.lastIndexOf(".");
    if (dot <= 0) continue;
    const ref = p.slice(0, dot);
    pinsOf.set(ref, [...(pinsOf.get(ref) ?? []), p]);
  }
  const agreeing = (bn: { nodes: string[] }[]) => {
    const ib = netOf(bn), cont = new Map<string, number>();
    for (const [p, i] of inA) {
      const j = ib.get(p);
      if (j !== undefined) cont.set(`${i}:${j}`, (cont.get(`${i}:${j}`) ?? 0) + 1);
    }
    let n = 0;
    for (const v of cont.values()) n += (v * (v - 1)) / 2;
    return n;
  };
  const flip = (bn: typeof B, p: string, q: string) => bn.map((n) => ({ name: n.name, nodes: n.nodes.map((x) => (x === p ? q : x === q ? p : x)) }));
  const candidates = [...pinsOf].filter(([, pins]) => pins.length === 2).sort(([x], [y]) => collator.compare(x, y));
  let best = agreeing(B);
  const flipped = new Set<string>();
  for (let pass = 0; pass < 6; pass++) {
    let changed = false;
    for (const [ref, [p, q]] of candidates as [string, [string, string]][]) {
      const next = flip(B, p, q), score = agreeing(next);
      if (score > best) ((B = next), (best = score), (changed = true), flipped.has(ref) ? flipped.delete(ref) : flipped.add(ref));
    }
    if (!changed) break;
  }
  swapped.push(...flipped);
  const inB = netOf(B);
  const onlyInA = [...inA.keys()].filter((p) => !inB.has(p)).sort(collator.compare);
  const onlyInB = [...inB.keys()].filter((p) => !inA.has(p)).sort(collator.compare);
  // Pairs: for each A net, how its pins fall into B's nets (a contingency table).
  const pairs = (n: number) => (n * (n - 1)) / 2;
  let both = 0, pa = 0, pb = 0;
  const cont = new Map<string, number>();
  for (const [p, i] of inA) {
    const j = inB.get(p);
    if (j === undefined) continue;
    const k = `${i}:${j}`;
    cont.set(k, (cont.get(k) ?? 0) + 1);
  }
  for (const v of cont.values()) both += pairs(v);
  for (const n of A) pa += pairs(n.nodes.length);
  for (const n of B) pb += pairs(n.nodes.length);
  const precision = pb ? both / pb : 1, recall = pa ? both / pa : 1;
  const score = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  const key = (ns: string[]) => [...ns].sort(collator.compare).join(" ");
  const bKeys = new Set(B.map((n) => key(n.nodes)));
  const differ: ConnectivityComparison["differ"] = [];
  for (const n of A) {
    if (bKeys.has(key(n.nodes))) continue;
    const parts = new Map<number, string[]>();
    for (const p of n.nodes) {
      const j = inB.get(p);
      if (j !== undefined) parts.set(j, [...(parts.get(j) ?? []), p]);
    }
    differ.push({ a: [...n.nodes].sort(collator.compare), aName: n.name, b: [...parts].map(([j, ps]) => ({ name: B[j]!.name, pins: ps.sort(collator.compare) })) });
  }
  const equal = differ.length === 0 && onlyInA.length === 0 && onlyInB.length === 0 && B.every((n) => A.some((m) => key(m.nodes) === key(n.nodes)));
  return { equal, score: Math.round(score * 1000) / 1000, onlyInA, onlyInB, differ, swapped: swapped.sort(collator.compare) };
}
