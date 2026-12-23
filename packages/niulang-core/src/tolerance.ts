/**
 * Tolerances on a part's sizes (batch 43 n4, Niulang 0246): set once on the size, with its feature, and shown by every
 * drawing. A tolerance is either limits (upper and lower deviation in mm; ±x is upper x, lower −x) or an ISO 286 class
 * (H7, g6), whose limits come from the standard's table for the size as it is now (iso286.ts), so they follow it.
 *
 * Written one way everywhere (`parseTolerance`): "H7", "±0.1" (or "+-0.1"), "+0.2/-0.1", "+0.2 0". Portable (Zhinü D0019).
 */
import { z } from "zod";
import { iso286, type Limits, parseFit } from "./iso286.ts";

export const ToleranceValue = z.union([
  /** Deviations from the size, mm. */
  z.object({ type: z.literal("limits"), upper: z.number(), lower: z.number() }),
  /** An ISO 286 tolerance class. */
  z.object({ type: z.literal("fit"), class: z.string() }),
]);
export type ToleranceValue = z.infer<typeof ToleranceValue>;

const who = {
  by: z.string(),
  at: z.string(),
  /** Where the number comes from, in words (an agent has to say). */
  why: z.string().optional(),
  /** An agent's, waiting for a person's keep or drop: not on drawings yet. */
  proposed: z.boolean().optional(),
};
export const SizeTolerance = z.union([
  z.object({ type: z.literal("limits"), upper: z.number(), lower: z.number(), ...who }),
  z.object({ type: z.literal("fit"), class: z.string(), ...who }),
]);
export type SizeTolerance = z.infer<typeof SizeTolerance>;

/** What a size is: a hole or a slot (material outside it), a shaft or a width (material inside it), or a step (a depth, a height). */
export type SizeSide = "hole" | "shaft" | "step";

const NUM = String.raw`(\d+(?:\.\d+)?|\.\d+)`;
const r6 = (v: number) => Math.round(v * 1e6) / 1e6 + 0;

/** "H7", "±0.1", "+0.2/-0.1" → the tolerance; throws in words. */
export function parseTolerance(text: string): ToleranceValue {
  const s = text.trim().replace(/[−–]/g, "-").replace(/\s*mm$/i, "");
  const f = parseFit(s);
  if (f) return { type: "fit", class: `${f.letters}${f.grade}` };
  let m = s.match(new RegExp(`^(?:±|\\+/?-)\\s*${NUM}$`));
  if (m) {
    const v = Number(m[1]);
    if (!(v > 0)) throw new Error("a ± tolerance is more than zero");
    return { type: "limits", upper: v, lower: -v };
  }
  m = s.match(new RegExp(`^([+-]?)\\s*${NUM}\\s*(?:/|\\s)\\s*([+-]?)\\s*${NUM}$`));
  if (m && (m[1] || Number(m[2]) === 0) && (m[3] || Number(m[4]) === 0)) {
    const a = (m[1] === "-" ? -1 : 1) * Number(m[2]) + 0, b = (m[3] === "-" ? -1 : 1) * Number(m[4]) + 0;
    if (a === b) throw new Error("the upper and lower limits are the same");
    return { type: "limits", upper: Math.max(a, b), lower: Math.min(a, b) };
  }
  throw new Error(`"${text}" isn't a tolerance: write an ISO 286 class (H7), ±0.1, or +0.2/-0.1 (mm)`);
}

/** The limit deviations on a size, mm, or why there are none. */
export function deviationsOf(t: ToleranceValue, nominal: number): Limits {
  return t.type === "limits" ? { upper: t.upper, lower: t.lower } : iso286(nominal, t.class);
}

/** Why this tolerance can't go on this size, in words; undefined when it can. `side` undefined: not known, either is taken. */
export function toleranceProblem(t: ToleranceValue, nominal: number, side: SizeSide | undefined): string | undefined {
  if (t.type === "fit") {
    const c = parseFit(t.class);
    if (!c) return `"${t.class}" isn't an ISO 286 tolerance class (such as H7 for a hole, g6 for a shaft)`;
    if (side === "step") return `a fit such as ${t.class} is for a hole and a shaft (or a slot and a width); this is a depth or a height: give it ± or limits`;
    if (side === "hole" && !c.hole) return `${t.class} is a shaft's class (small letters); this is a hole: use capitals, such as H7`;
    if (side === "shaft" && c.hole) return `${t.class} is a hole's class (capitals); this is a shaft: use small letters, such as g6`;
  }
  const d = deviationsOf(t, nominal);
  if ("why" in d) return d.why;
  if (!(d.upper > d.lower)) return "the upper limit must be above the lower one";
  if (!(nominal + d.lower > 0)) return `the lower limit would be ${r6(nominal + d.lower)} mm: a size stays above zero`;
  return undefined;
}

const signed = (v: number) => (v === 0 ? "0" : `${v > 0 ? "+" : "−"}${r6(Math.abs(v))}`);

/** "H7", "±0.1", "+0.2/−0.1". */
export function toleranceWords(t: ToleranceValue): string {
  if (t.type === "fit") return t.class;
  return r6(t.upper) === r6(-t.lower) ? `±${r6(t.upper)}` : `${signed(t.upper)}/${signed(t.lower)}`;
}

/** "8.000 to 8.015 mm": both with as many decimals as they need, at least 3 for a fit and 2 otherwise. */
export function limitWords(t: ToleranceValue, nominal: number): string | undefined {
  const d = deviationsOf(t, nominal);
  if ("why" in d) return undefined;
  const lo = nominal + d.lower, hi = nominal + d.upper;
  let n = t.type === "fit" ? 3 : 2;
  while (n < 4 && [lo, hi].some((v) => Math.abs(v - Number(v.toFixed(n))) > 1e-6)) n++;
  return `${lo.toFixed(n)} to ${hi.toFixed(n)} mm`;
}

/** The size alone: "Ø8", "60". */
export const sizeWords = (nominal: number, round: boolean) => `${round ? "Ø" : ""}${Math.round(nominal * 1e4) / 1e4}`;
/** The size with its tolerance: "Ø8 H7", "60 ±0.1". */
export const tolerancedWords = (nominal: number, round: boolean, t: ToleranceValue | undefined) => `${sizeWords(nominal, round)}${t ? ` ${toleranceWords(t)}` : ""}`;

/** One size's tolerance as the drawing shows it, or that an agent's is waiting. */
export interface DimTolerance { value?: ToleranceValue; waiting?: string }

/** The general tolerance classes of ISO 2768-1 (for sizes without their own). */
export const GENERAL_CLASSES = { f: "fine", m: "medium", c: "coarse", v: "very coarse" } as const;

/** The general tolerance as it is kept and printed: "m" → "ISO 2768-m"; other words stay as they are. */
export function generalTolerance(text: string): string {
  const s = text.trim().replace(/\s+/g, " ");
  const m = s.match(/^(?:ISO\s*2768(?:-1)?\s*[-– ]\s*)?([fmcv])$/i);
  if (m) return `ISO 2768-${m[1]!.toLowerCase()}`;
  if (!s || s.length > 60) throw new Error("a general tolerance is a class of ISO 2768-1 (f, m, c or v) or a few words of your own (60 letters at most)");
  return s;
}

type WithTolerances = { tolerances?: Record<string, SizeTolerance> | undefined; proposal?: { before?: Record<string, unknown> | undefined } | undefined };

/** The tolerances that hold: a person's, or an agent's once kept. What an agent proposes instead waits, and the one before it holds. */
export function heldTolerances(f: WithTolerances): Record<string, SizeTolerance> {
  const before = (f.proposal?.before?.tolerances ?? {}) as Record<string, SizeTolerance>;
  const out: Record<string, SizeTolerance> = {};
  for (const [k, t] of Object.entries({ ...before, ...f.tolerances })) {
    const held = t.proposed ? before[k] : t;
    if (held && !held.proposed) out[k] = held;
  }
  return out;
}
/** Sizes whose tolerance an agent proposed to set, change or clear. */
export function waitingTolerances(f: WithTolerances): string[] {
  const before = (f.proposal?.before?.tolerances ?? {}) as Record<string, SizeTolerance>;
  return [...Object.entries(f.tolerances ?? {}).filter(([, t]) => t.proposed).map(([k]) => k), ...Object.keys(before).filter((k) => !f.tolerances?.[k])];
}
