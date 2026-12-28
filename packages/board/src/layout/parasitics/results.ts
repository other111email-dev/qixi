/**
 * What is kept of a net's resistance, inductance and capacitance (D0535), how it is told to be out of date, where two
 * nets run side by side, and the words for what the numbers don't cover. Portable (D0019).
 */
import { type DrcItem } from "../drc.ts";
import { featureBox, featureDistance, type Pt } from "../poly.ts";
import type { BoardStack } from "./stack.ts";

/** 2 (2026-12-25): a capacitance whose error isn't known has no `error`. A file of version 1 reads as it is. */
export const PARASITICS_SCHEMA_VERSION = 2;
/**
 * How the numbers are worked out; raised whenever that changes them, so what was kept before shows as out of date.
 * 2 (2026-12-25): resistance from the copper's shapes, tracks on two layers kept apart in the inductance.
 * 3 (2026-12-25): resistance and inductance held back; a small capacitance says its own error.
 * 4 (2026-12-25): resistance back, from the holes' walls and with every pad of a pin.
 * 5 (2026-12-25): joined outlines are checked, and copper cut at the edge of the area lies on whole nanometres; before,
 * copper could go missing from a capacitance.
 * 6 (2026-12-25): resistance back: the copper on a hole's wall is worked out with the rest, a footprint's plated holes like vias.
 * 7 (2026-12-25): capacitance in pieces, with far copper by its share; teardrops are no pours.
 */
export const PARASITICS_CALCULATION = 7;
/** Capacitances from before this one could miss copper, resistances from before that one are too low at vias and planes: not shown. */
const CAPACITANCE_FROM = 5, RESISTANCE_FROM = 6;
const earlier = (fault: string) => `this one is from an earlier way of working it out, which ${fault}. Work it out again`;

/**
 * What isn't shown to anyone for now, and why (docs/batch-46-reports/review-17b.md): the inductance takes tracks on two
 * layers over one plane as not acting on each other.
 */
export const HELD_BACK: { readonly inductance?: string } = { inductance: "not yet: planes and vias are being checked" };

/** A result as people, agents and simulations get it: what is held back has its reason and no number, also in results kept from before. */
export function asGiven(r: NetParasitics): NetParasitics {
  const out = { ...r, assumptions: r.assumptions }, from = Number(/^(\d+)-/.exec(r.copper)?.[1] ?? 0);
  if (r.capacitance.why === undefined && !(from >= CAPACITANCE_FROM)) out.capacitance = { why: earlier("could miss copper") };
  if (r.resistance.why === undefined && !(from >= RESISTANCE_FROM)) {
    out.resistance = { why: earlier("was too low at vias and planes") };
    out.assumptions = out.assumptions.filter((x) => !/^(Resistance:|Copper at 20 °C|Each pad and each via is one point|One voltage each)/.test(x));
  }
  if (HELD_BACK.inductance) {
    out.inductance = { why: HELD_BACK.inductance };
    out.assumptions = out.assumptions.filter((x) => !/^(Inductance:|The plane isn't whole)/.test(x));
  }
  return out;
}

/** The assumptions a person must see beside the numbers, not only when they ask what isn't covered. */
export const mustSee = (assumption: string) => /^(The plane isn't whole|Pins through the board|The pours are taken|Drawn but not filled)/.test(assumption);

/** One of the three, or why there is none, in words. */
export type Answer<T> = (T & { why?: undefined }) | { why: string };

export interface NetParasitics {
  net: string;
  /** A fingerprint of the copper that went in; a different one now means out of date. */
  copper: string;
  prov: { by: string; origin: "human" | "ai"; at: string; for?: string; provider?: string };
  /** What worked it out: "fasterhenry 0.2.0", "FasterCap 6.0.7", "Zhinü". */
  programs: string[];
  /** Ohms at direct current between each two pins; null: no copper joins them. `within`: how far each can be from the exact value for the shapes as drawn, per cent. */
  resistance: Answer<{ pins: string[]; ohms: (number | null)[][]; within: number }>;
  /** Henries of the loop from pin to pin and back in the plane. */
  inductance: Answer<{ pins: string[]; henries: number[][]; hz: number; planes: { layer: string; plane: string; covered: number }[] }>;
  /**
   * Farads to each other net, largest first; `pour`: that net has a pour near it (a plane or a filled area); `off`: per
   * cent this one can be off, where that is more than `error` says (a small one). `apart`: without an `error`, by how many
   * per cent the solver's own two answers for it differ, where that is more than 5; not how far off it can be.
   */
  capacitance: Answer<{ to: { net: string; farads: number; pour?: true; off?: number; apart?: number }[]; small: { net: string; under: number }[]; rest: number; total: number; reach: number; /** Per cent it can be off, as measured for panels as fine as these; none when that wasn't measured for a net like this (in pieces, with far copper by its share, or without a plane). */ error?: { plane: number; between: number } }>;
  /** What was assumed, a sentence each. */
  assumptions: string[];
  /** The dielectric constant a person gave where the technology says none. */
  er?: number;
  ms: number;
}

/** What the numbers are good for, shown with them. */
export const PARASITICS_LIMITS = [
  "The board's own dielectric and copper thickness vary from board to board, which these numbers don't know.",
  "Not for fast signals: once a track is longer than about a tenth of a wavelength (15 mm at 1 GHz on FR-4) it is a transmission line, and one R, L and C don't describe it.",
  "Not counted: the parts themselves, the solder mask, the wall of a via in the capacitance, and what a via adds to the inductance.",
];

/** Runs steps to their end, giving the thread back every few milliseconds (`pause` waits for the next turn): for a session other people are using too. */
export async function inTurns<T>(steps: Generator<void, T>, pause: () => Promise<void>, ms = 10): Promise<T> {
  let since = performanceNow();
  for (;;) {
    const s = steps.next();
    if (s.done) return s.value;
    if (performanceNow() - since > ms) (await pause(), since = performanceNow());
  }
}
const performanceNow = () => Date.now();
const finish = <T>(steps: Generator<void, T>): T => {
  for (;;) {
    const s = steps.next();
    if (s.done) return s.value;
  }
};

const COPPER = new Set(["pad", "track", "via", "zone", "shape"]);
const near = (a: ReturnType<typeof featureBox>, b: ReturnType<typeof featureBox>, by: number) => a.x0 - by <= b.x1 && b.x0 - by <= a.x1 && a.y0 - by <= b.y1 && b.y0 - by <= a.y1;

/** How far around a net its copper matters for the fingerprint, nm. */
const AROUND = 8_000_000;

/** Two 32-bit numbers fed a number at a time (FNV-1a and a second mix): enough to notice a change. */
class Print {
  a = 0x811c9dc5;
  b = 0x01000193;
  put(v: number) {
    this.a = Math.imul(this.a ^ (v | 0), 0x01000193);
    this.b = Math.imul(this.b ^ (v | 0), 0x5bd1e995) ^ (this.b >>> 13);
    this.a ^= this.a >>> 15;
  }
  text(s: string) {
    for (let k = 0; k < s.length; k++) this.put(s.charCodeAt(k));
    this.put(-1);
  }
}
type Box = ReturnType<typeof featureBox>;
/** The copper of a layout with its boxes and fingerprints, worked out once: every net asks for all of it. */
const known = new WeakMap<readonly DrcItem[], { box: Box; a: number; b: number }[] & { nets: Map<string, Box> }>();
const printsOf = (items: readonly DrcItem[]) => known.get(items) ?? finish(printSteps(items));
/** The fingerprints of a layout's copper, ready for `copperKey`: the slow part of it, a piece at a time. */
export function* printSteps(items: readonly DrcItem[]) {
  const there = known.get(items);
  if (there) return there;
  const nets = new Map<string, Box>(), prints: { box: Box; a: number; b: number }[] = [];
  for (const i of items) {
    if (!COPPER.has(i.kind)) continue;
    const h = new Print(), box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }, { r, rings = [], segs = [] } = i.feature;
    const point = (x: number, y: number) => {
      h.put(x);
      h.put(y);
      if (x - r < box.x0) box.x0 = x - r;
      if (x + r > box.x1) box.x1 = x + r;
      if (y - r < box.y0) box.y0 = y - r;
      if (y + r > box.y1) box.y1 = y + r;
    };
    h.text(`${i.kind}|${i.layer}|${i.net ?? ""}|${i.drill?.w ?? ""}|${i.pad ? `${i.owner}.${i.pad.number}` : ""}`);
    h.put(Math.round(r * 16));
    for (const ring of rings) {
      h.put(ring.length);
      for (const q of ring) point(q.x, q.y);
    }
    for (const [q, t] of segs) point(q.x, q.y), point(t.x, t.y);
    if (i.net) {
      const n = nets.get(i.net);
      nets.set(i.net, n ? { x0: Math.min(n.x0, box.x0), y0: Math.min(n.y0, box.y0), x1: Math.max(n.x1, box.x1), y1: Math.max(n.y1, box.y1) } : { ...box });
    }
    prints.push({ box, a: h.a, b: h.b });
    yield;
  }
  const all = Object.assign(prints, { nets });
  known.set(items, all);
  return all;
}

/**
 * A fingerprint of the net's copper, everything within 8 mm of it, the board's layers and the way it is worked out
 * (PARASITICS_CALCULATION), so a result from an older way is out of date too. Whatever order the copper is stored in.
 */
export function copperKey(items: readonly DrcItem[], stack: BoardStack, net: string): string {
  const copper = printsOf(items), all = copper.nets.get(net);
  if (!all) return "none";
  let a = 0, b = 0;
  for (const i of copper) if (near(i.box, all, AROUND)) {
    a = (a + i.a) | 0;
    b = (b + i.b) | 0;
  }
  const h = new Print();
  h.text(JSON.stringify(stack));
  h.put(a);
  h.put(b);
  return `${PARASITICS_CALCULATION}-${(h.a >>> 0).toString(16).padStart(8, "0")}${(h.b >>> 0).toString(16).padStart(8, "0")}`;
}

export interface SideBySide {
  /** Pieces of the first net's copper with the other near: from, to, on which layer, and the other's nearest point's layer. */
  runs: { layer: string; other: string; from: Pt; to: Pt; gap: number }[];
  /** The smallest distance between the two in the plane of the board (0: one over the other), nm. */
  gap: number;
  /** How long the first runs beside the other, nm. */
  length: number;
}

/** Where two nets run nearest each other: the pieces of the first's tracks (its pads when it has no tracks) within twice the smallest gap (at least 0.3 mm more). */
export const sideBySide = (items: readonly DrcItem[], stack: BoardStack, net: string, other: string): SideBySide | undefined => finish(sideBySideSteps(items, stack, net, other));
/** The same, a piece of track at a time: beside a large pour it takes most of a second. */
export function* sideBySideSteps(items: readonly DrcItem[], stack: BoardStack, net: string, other: string): Generator<void, SideBySide | undefined> {
  const z = new Map(stack.copper.map((l, i) => [l.id, i]));
  const copper = items.filter((i) => COPPER.has(i.kind) && z.has(i.layer));
  const mine = copper.filter((i) => i.net === net), theirs = copper.filter((i) => i.net === other).map((i) => ({ i, box: featureBox(i.feature) }));
  if (!mine.length || !theirs.length) return undefined;
  const STEP = 250_000;
  const pieces: { layer: string; from: Pt; to: Pt; r: number }[] = [];
  // Its tracks; its pads only when it has none (a pad is on both sides of the board, and would count twice).
  const tracks = mine.some((i) => i.kind === "track");
  for (const i of mine) {
    if (i.kind === "track") for (const [a, b] of i.feature.segs ?? []) {
      const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / STEP));
      const at = (k: number) => ({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
      for (let k = 0; k < n; k++) pieces.push({ layer: i.layer, from: at(k), to: at(k + 1), r: i.feature.r });
    } else if (!tracks && i.kind === "pad") {
      const b = featureBox(i.feature), y = (b.y0 + b.y1) / 2;
      pieces.push({ layer: i.layer, from: { x: b.x0, y }, to: { x: b.x1, y }, r: (b.y1 - b.y0) / 2 });
    }
  }
  const found: ((typeof pieces)[number] & { gap: number; other: string })[] = [];
  for (const p of pieces) {
    yield;
    const f = { segs: [[p.from, p.to]] as [Pt, Pt][], r: p.r }, box = featureBox(f);
    let gap = Infinity, layer = "";
    // The same layer first: that is where two tracks see each other.
    for (const t of theirs) {
      if (!near(box, t.box, Math.min(gap, 20_000_000))) continue;
      yield;
      const d = featureDistance(f, t.i.feature, gap).d;
      if (d < gap || (d === gap && t.i.layer === p.layer)) (gap = Math.max(0, d)), (layer = t.i.layer);
    }
    found.push({ ...p, gap, other: layer });
  }
  const far = found.filter((p) => p.gap < Infinity);
  if (!far.length) return undefined;
  const gap = Math.min(...far.map((p) => p.gap)), most = Math.max(2 * gap, gap + 300_000);
  const runs: SideBySide["runs"] = [];
  let length = 0;
  for (const p of far) {
    if (p.gap > most) continue;
    length += Math.hypot(p.to.x - p.from.x, p.to.y - p.from.y);
    const last = runs.at(-1);
    // Neighbouring steps of one straight track are one run.
    const straight = last && last.layer === p.layer && last.other === p.other && Math.hypot(last.to.x - p.from.x, last.to.y - p.from.y) < 1
      && Math.abs((last.to.x - last.from.x) * (p.to.y - p.from.y) - (last.to.y - last.from.y) * (p.to.x - p.from.x)) < 1e-6 * Math.hypot(last.to.x - last.from.x, last.to.y - last.from.y) * Math.hypot(p.to.x - p.from.x, p.to.y - p.from.y) + 1;
    if (straight) (last.to = p.to), (last.gap = Math.min(last.gap, p.gap));
    else runs.push({ layer: p.layer, other: p.other, from: p.from, to: p.to, gap: p.gap });
  }
  return { runs, gap, length };
}

/** 1.35e-12, "F" → "1.35 pF": three figures, as an engineer writes it. */
export function engineering(v: number, unit: string): string {
  if (!v) return `0 ${unit}`;
  const e = Math.min(9, Math.max(-15, Math.floor(Math.log10(Math.abs(v)) / 3 + 1e-9) * 3));
  let n = v / 10 ** e, p = e;
  if (Math.abs(Number(n.toPrecision(3))) >= 1000 && p < 9) (n /= 1000), (p += 3);
  const name: Record<number, string> = { [-15]: "f", [-12]: "p", [-9]: "n", [-6]: "µ", [-3]: "m", 0: "", 3: "k", 6: "M", 9: "G" };
  return `${Number(n.toPrecision(3))} ${name[p]}${unit}`;
}
