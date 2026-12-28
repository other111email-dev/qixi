/**
 * Waveform features from a capture (D0121): what the diagnosis compares with
 * a fault library's waveform predictions (faults.ts `WaveFeature`): present,
 * frequency, amplitude, dc_level, rise_time, duty. Plain arithmetic on the
 * samples, no model; portable (D0019).
 *
 * Definitions (the usual scope measurements, not taken from a standard):
 *  - dc_level: the mean.
 *  - amplitude: peak to peak, from the 1st and 99th percentile (so a spike doesn't count).
 *  - present: amplitude above `minAmplitude` (default 50 mV) with at least two edges (rising or falling).
 *  - frequency: edges crossing the 50 % level with hysteresis (±10 % of amplitude), rising edges per second.
 *  - duty: share of time above the 50 % level.
 *  - rise_time: 10 % to 90 %, the median over rising edges.
 */
export interface WaveFeatures {
  present: "present" | "absent";
  frequency?: number;
  amplitude: number;
  dc_level: number;
  rise_time?: number;
  duty?: number;
}

const pctile = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))]!;

export function waveFeatures(t: readonly number[], v: readonly number[], opts: { minAmplitude?: number } = {}): WaveFeatures {
  const n = Math.min(t.length, v.length);
  if (n < 2) return { present: "absent", amplitude: 0, dc_level: n ? v[0]! : 0 };
  let sum = 0;
  for (let i = 0; i < n; i++) sum += v[i]!;
  const dc = sum / n;
  const sorted = v.slice(0, n).sort((a, b) => a - b);
  const lo = pctile(sorted, 0.01), hi = pctile(sorted, 0.99);
  const amp = hi - lo;
  const minAmp = opts.minAmplitude ?? 0.05;
  if (amp < minAmp) return { present: "absent", amplitude: amp, dc_level: dc };
  const mid = (lo + hi) / 2, hyst = amp * 0.1;
  const l10 = lo + amp * 0.1, l90 = lo + amp * 0.9;
  let state = v[0]! > mid ? 1 : 0;
  const rises: number[] = [];
  const riseTimes: number[] = [];
  let above = 0;
  let last10 = -1;
  let k = 0; // the first point at or above 90 % from here on: it only moves forward, so a long wave stays quick
  let edges = 0;
  for (let i = 0; i < n; i++) {
    const x = v[i]!;
    if (i > 0) {
      const dt = t[i]! - t[i - 1]!;
      if (x > mid) above += dt;
    }
    if (x <= l10) last10 = i;
    if (state === 0 && x > mid + hyst) {
      state = 1;
      edges++;
      // Interpolated 50 % crossing.
      const j = i > 0 ? i - 1 : i;
      const f = v[i]! === v[j]! ? 0 : (mid - v[j]!) / (v[i]! - v[j]!);
      rises.push(t[j]! + Math.min(1, Math.max(0, f)) * (t[i]! - t[j]!));
      // Rise time: from the last sample at or below 10 % to the first at or above 90 %.
      if (last10 >= 0) {
        if (k < i) k = i;
        while (k < n && v[k]! < l90) k++;
        if (k < n) riseTimes.push(t[k]! - t[last10]!);
      }
    } else if (state === 1 && x < mid - hyst) {
      state = 0;
      edges++;
    }
  }
  const span = t[n - 1]! - t[0]!;
  // One step (a rail coming up, a reset releasing) isn't a waveform: at least a rising and a falling edge.
  const out: WaveFeatures = { present: edges >= 2 ? "present" : "absent", amplitude: amp, dc_level: dc };
  if (rises.length >= 2) out.frequency = (rises.length - 1) / (rises[rises.length - 1]! - rises[0]!);
  if (rises.length >= 1 && span > 0) out.duty = above / span;
  if (riseTimes.length) {
    riseTimes.sort((a, b) => a - b);
    out.rise_time = riseTimes[Math.floor(riseTimes.length / 2)]!;
  }
  return out;
}
