/**
 * A scope's trace made small for screens far away (Qixi Q0116), and its numbers in the shape the shared scope sends.
 */
import type { LabMeasured } from "@zhinu/core";
import { measureWave } from "./bench.ts";
import type { Waveform } from "./drivers.ts";

/** The trace's numbers; none for one that was cut off, only where. */
export function measuredOf(w: Waveform): LabMeasured {
  const over = !!w.clipped?.high, under = !!w.clipped?.low;
  if (over || under) return { channel: w.channel, cutOff: over && under ? "top and bottom" : over ? "top" : "bottom" };
  const m = measureWave(w);
  if (!m) return { channel: w.channel };
  if (m.flat) return { channel: w.channel, flat: m.mean };
  return { channel: w.channel, low: m.low, high: m.high, height: m.high - m.low, ...(m.frequency !== undefined ? { frequency: m.frequency } : {}) };
}

/** At most about `most` points: of each step its lowest and highest point, in the order they came, so no peak is lost. */
export function thinWave(w: Waveform, most = 800): { x: number[]; y: number[] } {
  const n = w.y.length;
  const at = (i: number) => Number((w.t0 + i * w.dt).toPrecision(7));
  // A point that was cut off is no number: it stays a gap (null in JSON), never a made-up voltage.
  const val = (v: number) => (Number.isFinite(v) ? Number(v.toPrecision(5)) : NaN);
  const x: number[] = [], y: number[] = [];
  if (n <= most) {
    for (let i = 0; i < n; i++) (x.push(at(i)), y.push(val(w.y[i]!)));
    return { x, y };
  }
  const steps = Math.max(1, Math.floor(most / 2));
  for (let s = 0; s < steps; s++) {
    const from = Math.floor((s * n) / steps), to = Math.floor(((s + 1) * n) / steps);
    let lo = -1, hi = -1, gap = -1;
    for (let i = from; i < to; i++) {
      const v = w.y[i]!;
      if (!Number.isFinite(v)) gap = i;
      else ((lo < 0 || v < w.y[lo]!) && (lo = i), (hi < 0 || v > w.y[hi]!) && (hi = i));
    }
    const keep = lo < 0 ? [gap] : gap >= 0 ? [lo, gap] : lo === hi ? [lo] : [lo, hi];
    for (const i of keep.filter((k) => k >= 0).sort((a, b) => a - b)) (x.push(at(i)), y.push(val(w.y[i]!)));
  }
  return { x, y };
}
