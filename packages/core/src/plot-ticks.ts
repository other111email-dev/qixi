/**
 * Round, exact axis ticks for the Plot window (D0464; Ben, 2026-12-03: "a
 * tick is still precisely that tick. its just that when user zooms, it wont
 * zoom to some weird tick, it will latch to some nice numbers").
 *
 * - The step is 1, 2 or 5 × 10ⁿ. Each tick is an integer k times the step,
 *   kept as the integer K = k·m and the exponent n (value = K × 10ⁿ), so its
 *   number is the double nearest that decimal (K / 10⁻ⁿ, both exact) and its
 *   label is that decimal written out digit by digit: never 0.30000000004.
 * - Labels: SI prefixes, one prefix per axis so neighbours read alike
 *   ("0.5 ms", "1 ms", "1.5 ms"), or scientific notation ("1.5×10⁻³ s"), a
 *   per-plot switch.
 * - Fit rounds a data range outward to the ticks of its own step, so a fitted
 *   axis starts and ends on a labelled tick. Zoom stays free: the view can
 *   start anywhere, the ticks are re-chosen at the nice values inside it.
 *
 * Portable (D0019).
 */

export type TickNotation = "si" | "sci";

export interface Tick {
  /** Where it sits: exactly K × 10ⁿ (the nearest double). */
  value: number;
  label: string;
}

export interface TickStep {
  /** 1, 2 or 5. */
  m: 1 | 2 | 5;
  /** The power of ten. */
  n: number;
}

const PREFIXES: Record<number, string> = { [-15]: "f", [-12]: "p", [-9]: "n", [-6]: "µ", [-3]: "m", 0: "", 3: "k", 6: "M", 9: "G", 12: "T" };
const SUPERSCRIPT: Record<string, string> = { "-": "⁻", "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹" };

/** K × 10ⁿ as the nearest double: both K and 10^|n| (|n| ≤ 22) are exact, so one rounding. */
export function decimalValue(K: number, n: number): number {
  const v = n >= 0 ? K * 10 ** n : K / 10 ** -n;
  return v === 0 ? 0 : v; // never -0
}

/** K × 10ⁿ written out exactly ("-0.0025", "1500"), trailing zeros after the point dropped. */
export function decimalText(K: number, n: number): string {
  if (K === 0) return "0";
  const neg = K < 0;
  const digits = String(Math.abs(K));
  let s: string;
  if (n >= 0) s = digits + "0".repeat(n);
  else {
    const p = -n;
    const padded = digits.length <= p ? "0".repeat(p - digits.length + 1) + digits : digits;
    const int = padded.slice(0, padded.length - p);
    const frac = padded.slice(padded.length - p).replace(/0+$/, "");
    s = frac ? `${int}.${frac}` : int;
  }
  return neg ? `-${s}` : s;
}

/** The step for about `target` intervals over `span`: 1, 2 or 5 × 10ⁿ. */
export function niceStep(span: number, target = 5): TickStep {
  const raw = Math.abs(span) / Math.max(1, target);
  if (!(raw > 0) || !Number.isFinite(raw)) return { m: 1, n: 0 };
  let n = Math.floor(Math.log10(raw));
  const f = raw / 10 ** n;
  let m: 1 | 2 | 5;
  if (f < 1.5) m = 1;
  else if (f < 3.5) m = 2;
  else if (f < 7.5) m = 5;
  else {
    m = 1;
    n += 1;
  }
  return { m, n };
}

/** Integer tick indices k with k·step inside [min, max] (a hair of tolerance at the ends). */
function tickRange(min: number, max: number, step: TickStep): [number, number] {
  const s = decimalValue(step.m, step.n);
  const eps = 1e-9;
  return [Math.ceil(min / s - eps), Math.floor(max / s + eps)];
}

/** The SI exponent (a multiple of 3) for labels of values up to `maxAbs`. */
export function siExponent(maxAbs: number): number {
  if (!(maxAbs > 0) || !Number.isFinite(maxAbs)) return 0;
  const e = Math.floor(Math.log10(maxAbs) / 3) * 3;
  return Math.max(-15, Math.min(12, e));
}

/** One tick's label: `K × 10ⁿ` in SI (with the axis's shared exponent `si`) or scientific notation, then the unit. */
export function tickLabel(K: number, n: number, notation: TickNotation, unit = "", si = 0): string {
  if (K === 0) return unit ? `0 ${unit}` : "0";
  if (notation === "sci") {
    // Mantissa d.ddd: move the point to after the first digit.
    const digits = String(Math.abs(K)).replace(/0+$/, "");
    const zeros = String(Math.abs(K)).length - digits.length;
    const exp = n + zeros + digits.length - 1;
    const mant = digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
    const sup = String(exp).split("").map((c) => SUPERSCRIPT[c] ?? c).join("");
    const body = exp === 0 ? mant : `${mant}×10${sup}`;
    return `${K < 0 ? "-" : ""}${body}${unit ? ` ${unit}` : ""}`;
  }
  const text = decimalText(K, n - si);
  const prefix = PREFIXES[si] ?? "";
  return unit || prefix ? `${text} ${prefix}${unit}` : text;
}

/**
 * Ticks for an axis showing [min, max]: about `target` of them, at exact
 * integer multiples of a 1-2-5 step, with labels.
 */
export function niceTicks(min: number, max: number, opts: { target?: number; notation?: TickNotation; unit?: string } = {}): { ticks: Tick[]; step: TickStep } {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { ticks: [], step: { m: 1, n: 0 } };
  if (min > max) [min, max] = [max, min];
  if (min === max) {
    const d = min === 0 ? 1 : Math.abs(min) * 0.1;
    min -= d;
    max += d;
  }
  const step = niceStep(max - min, opts.target ?? 5);
  const [k0, k1] = tickRange(min, max, step);
  const ks: number[] = [];
  for (let k = k0; k <= k1 && ks.length < 1000; k++) ks.push(k);
  const maxAbs = Math.max(...ks.map((k) => Math.abs(decimalValue(k * step.m, step.n))), 0);
  const si = siExponent(maxAbs || decimalValue(step.m, step.n));
  const notation = opts.notation ?? "si";
  return {
    step,
    ticks: ks.map((k) => ({ value: decimalValue(k * step.m, step.n), label: tickLabel(k * step.m, step.n, notation, opts.unit ?? "", si) })),
  };
}

/**
 * The range a trace's values are fitted to. Values that differ by less than a ten-millionth of themselves are one level
 * (5 V to 0.5 µV; ngspice itself stops at 1 µV, its vntol): that is a solver's rounding, and is drawn as the flat line it is,
 * not as noise with ten-digit labels. Zooming in still shows it.
 */
export function fitValues(min: number, max: number, target = 5): { min: number; max: number } {
  const top = Math.max(Math.abs(min), Math.abs(max));
  if (max > min && max - min <= top * 1e-7) min = max = Number(((min + max) / 2).toPrecision(6));
  return fitRange(min, max, target);
}

/** A data range rounded outward to ticks (Fit): it starts and ends on a labelled tick. */
export function fitRange(min: number, max: number, target = 5): { min: number; max: number } {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: 0, max: 1 };
  if (min > max) [min, max] = [max, min];
  if (min === max) {
    const d = min === 0 ? 1 : Math.abs(min) * 0.1;
    min -= d;
    max += d;
  }
  const step = niceStep(max - min, target);
  const s = decimalValue(step.m, step.n);
  const eps = 1e-9;
  const k0 = Math.floor(min / s + eps), k1 = Math.ceil(max / s - eps);
  return { min: decimalValue(k0 * step.m, step.n), max: decimalValue(k1 * step.m, step.n) };
}
