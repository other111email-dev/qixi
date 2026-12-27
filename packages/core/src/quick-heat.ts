/**
 * Heat that the circuit itself makes, reaching its sensors (batch 49 item 5): what a part turns into heat in the quick
 * circuit warms a body, and a sensor on that body feels it. How the body carries it is a small network that Niulang's heat
 * simulation gives (packages/niulang-core heat-network.ts): the K a watt makes at the sensor is Σ kᵢ (1 − e^(−t/τᵢ)).
 *
 * **Each hundredth of a second** the energy a part took since the last one, over that time, is the power the network is
 * stepped with. For a power that stays the same meanwhile the step is exact, x → x + (P − x)(1 − e^(−dt/τ)), so nothing adds
 * up over an hour; PWM is taken by its energy, not by a look at one moment. All of it is numbers in `s`, saved with the
 * circuit, so a run that goes back has the same temperatures again.
 *
 * What a part takes is all counted as heat: of an LED's, the part that leaves as light too. Portable.
 */
import type { QuickNetlist, QuickPart } from "./quick-circuit.ts";
import type { Signal } from "./sources.ts";

/** Between two steps of the heat (s): a choice, far below what a body's surface follows. */
export const HEAT_EVERY = 0.01;

/** A result's source of heat at one place: `watts` as given in the simulation, and its network there (s, K per W). */
export interface ResultHeat { id: string; words: string; watts: number; tau: number[]; k: number[] }

/** Parts whose heat the quick circuit knows: what flows through them there is what they take. */
const TAKES: Partial<Record<QuickPart["kind"], true>> = { R: true, D: true, pot: true };
export const heatersOf = (net: Pick<QuickNetlist, "parts">): string[] => net.parts.filter((p) => TAKES[p.kind]).map((p) => p.ref);

const at = (h: Pick<ResultHeat, "tau" | "k">, t: number) => h.k.reduce((s, k, i) => s - k * Math.expm1(-t / h.tau[i]!), 0);
/** Between two points of the curve the straight line is no further off than this (K). */
const CLOSE = 0.005;
/**
 * The signal of a place that starts at `start` °C. `by`: the part that makes a source's heat; the others give their watts
 * from the run's start on, and are a curve, as any other source's.
 */
export function heatSignal(start: number, heats: readonly ResultHeat[], by: ReadonlyMap<string, string>): Pick<Signal, "t" | "y" | "heat"> {
  const fixed = heats.filter((h) => !by.has(h.id) && h.watts !== 0), f = (t: number) => fixed.reduce((s, h) => s + h.watts * at(h, t), start);
  const end = 12 * Math.max(0, ...fixed.flatMap((h) => h.tau)), t = [0], y = [start];
  const line = (a: number, ya: number, b: number, yb: number, deep: number) => {
    const m = (a + b) / 2, ym = f(m);
    if (deep < 24 && (deep < 3 || Math.abs(ym - (ya + yb) / 2) > CLOSE)) { line(a, ya, m, ym, deep + 1); line(m, ym, b, yb, deep + 1); } else { t.push(b); y.push(yb); }
  };
  if (end > 0) line(0, start, end, f(end), 0);
  const heat = heats.flatMap((h) => { const ref = by.get(h.id); return ref === undefined ? [] : [{ ref, tau: h.tau, k: h.k }]; });
  return { t, y, ...(heat.length ? { heat } : {}) };
}

export class QuickHeat {
  /** The heaters' joules since the last step and watts over it, then the watts each term has got to, then how many steps. */
  readonly s: Float64Array;
  readonly refs: string[];
  private readonly terms: { x: number; heater: number; signal: Signal; k: number; go: number }[] = [];
  private readonly signals: Signal[];

  /** `signals`: the circuit's own copies, whose `warmer` this sets. */
  constructor(signals: Signal[]) {
    this.signals = signals.filter((g) => g.heat?.length);
    this.refs = [...new Set(this.signals.flatMap((g) => g.heat!.map((h) => h.ref)))];
    let x = 2 * this.refs.length;
    for (const signal of this.signals) for (const h of signal.heat!) h.tau.forEach((tau, i) => this.terms.push({ x: x++, heater: this.refs.indexOf(h.ref), signal, k: h.k[i]!, go: -Math.expm1(-HEAT_EVERY / tau) }));
    this.s = new Float64Array(x + 1);
    this.set();
  }
  next(): number { return (this.s[this.s.length - 1]! + 1) * HEAT_EVERY; }
  took(heater: number, joules: number): void { this.s[heater]! += joules; }
  /** Watts over the last step. */
  watts(ref: string): number | undefined {
    const i = this.refs.indexOf(ref);
    return i < 0 ? undefined : this.s[this.refs.length + i]!;
  }
  happen(): void {
    const { s } = this, n = this.refs.length;
    for (let i = 0; i < n; i++) {
      s[n + i] = s[i]! / HEAT_EVERY;
      s[i] = 0;
    }
    for (const m of this.terms) s[m.x]! += (s[n + m.heater]! - s[m.x]!) * m.go;
    s[s.length - 1]!++;
    this.set();
  }
  load(from: Float64Array): void {
    this.s.set(from);
    this.set();
  }
  private set(): void {
    for (const g of this.signals) g.warmer = 0;
    for (const m of this.terms) m.signal.warmer! += m.k * this.s[m.x]!;
  }
}
