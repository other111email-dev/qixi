/**
 * The pitch on a buzzer in the quick circuit (D0533): from the rises of the voltage across it, whatever makes them (tone(),
 * PWM, a square wave by hand). How loud a buzzer is at that pitch and what it sounds like depend on its own resonance,
 * which isn't simulated; neither is the current it takes. Portable.
 */

/** From `t` on the pitch is `hz`; 0: silence. */
export interface SoundTone { t: number; hz: number }

/** The voltage must turn back by this much (V) to count as a swing. */
const SWING = 0.5;
/** Slower than this is single clicks, not a pitch. */
export const SOUND_MIN_HZ = 15;
/** Periods this close are one steady tone; its pitch is the average over them. */
const SAME = 0.02;
/** What is kept: enough for a browser that plays a little behind. */
const KEEP_S = 1;
const KEEP_N = 200;

export interface SoundState { lo: number; hi: number; up: boolean; rise: number; since: number; n: number; hz: number; tones: SoundTone[] }

export class QuickSound {
  s: SoundState = { lo: Infinity, hi: -Infinity, up: false, rise: NaN, since: 0, n: 0, hz: 0, tones: [] };

  point(t0: number, v0: number, t1: number, v1: number): void {
    const { s } = this;
    if (s.up) {
      s.hi = Math.max(s.hi, v1);
      if (v1 < s.hi - SWING) {
        s.up = false;
        s.lo = v1;
      }
      return;
    }
    s.lo = Math.min(s.lo, v1, v0);
    const at = s.lo + SWING;
    if (v1 <= at) return;
    s.up = true;
    s.hi = v1;
    this.rise(v0 >= at || v1 === v0 ? t1 : t0 + ((t1 - t0) * (at - v0)) / (v1 - v0));
  }
  private rise(t: number): void {
    const { s } = this, before = s.rise, period = t - before;
    s.rise = t;
    if (!(period > 0) || 1 / period < SOUND_MIN_HZ) return;
    if (s.hz > 0 && Math.abs(period * s.hz - 1) < SAME) {
      s.n++;
      s.hz = s.n / (t - s.since);
      s.tones[s.tones.length - 1]!.hz = s.hz;
      return;
    }
    s.since = before;
    s.n = 1;
    s.hz = 1 / period;
    this.say(before, s.hz);
  }
  private say(t: number, hz: number): void {
    const { tones } = this.s;
    while (tones.length && tones[tones.length - 1]!.t >= t) tones.pop();
    tones.push({ t, hz });
    // The tone before the kept second stays: it still sounds at its start.
    while (tones.length > 1 && (tones[1]!.t < t - KEEP_S || tones.length > KEEP_N)) tones.shift();
  }

  /** The moment it falls silent if nothing more comes. */
  next(): number {
    return this.s.hz > 0 ? this.s.rise + 2 / this.s.hz : Infinity;
  }
  happen(): void {
    const { s } = this;
    this.say(s.rise + 1 / s.hz, 0);
    s.hz = 0;
  }

  save(): SoundState {
    return { ...this.s, tones: this.s.tones.map((x) => ({ ...x })) };
  }
  load(s: SoundState): void {
    this.s = { ...s, tones: s.tones.map((x) => ({ ...x })) };
  }
}
