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

/**
 * At most about `most` points: of each step its lowest and highest point, in the order they came, so no peak is lost.
 * A point that was cut off is no number: it stays a gap (null in JSON), never a made-up voltage. `sides` says at which
 * end each gap was cut off ("^" the top, "_" the bottom, "." not), and counts as the highest or lowest of its step.
 */
export function thinWave(w: Waveform, most = 800): { x: number[]; y: number[]; sides?: string } {
  const n = w.y.length;
  const at = (i: number) => Number((w.t0 + i * w.dt).toPrecision(7));
  const side = (i: number) => w.cut?.sides[i] ?? 0;
  const val = (v: number) => (Number.isFinite(v) ? Number(v.toPrecision(5)) : NaN);
  const x: number[] = [], y: number[] = [];
  let sides = "";
  const keep = (i: number) => {
    const s = side(i);
    x.push(at(i)), y.push(val(w.y[i]!)), (sides += s > 0 ? "^" : s < 0 ? "_" : ".");
  };
  if (n <= most) for (let i = 0; i < n; i++) keep(i);
  else {
    const steps = Math.max(1, Math.floor(most / 2));
    for (let s = 0; s < steps; s++) {
      const from = Math.floor((s * n) / steps), to = Math.floor(((s + 1) * n) / steps);
      let lo = -1, hi = -1, gap = -1, low = Infinity, high = -Infinity;
      for (let i = from; i < to; i++) {
        const v = w.y[i]!, r = Number.isFinite(v) ? v : side(i) * Infinity;
        if (Number.isNaN(r)) gap = i; // no telling at which end
        else {
          if (lo < 0 || r < low) (lo = i), (low = r);
          if (hi < 0 || r > high) (hi = i), (high = r);
        }
      }
      for (const i of [...new Set([lo, hi, gap])].filter((k) => k >= 0).sort((a, b) => a - b)) keep(i);
    }
  }
  return { x, y, ...(w.cut ? { sides } : {}) };
}
