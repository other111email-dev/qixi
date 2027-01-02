/**
 * Millions of points in the Plot window without locking up (D0464; Ben:
 * "don't want it crashing").
 *
 * The big data stays in its file on the server (an ngspice binary raw file),
 * read by range, never whole. Once per file the server builds a summary
 * pyramid, like map tiles: level 0 keeps the min and max of every `base`
 * samples of every trace, each level above merges four bins of the one below.
 * A view asks for x0…x1 at `columns` pixel columns and gets back, per trace,
 * at most one min / max pair per column (so pan and zoom cost pixels ×
 * traces, not samples), or, zoomed in far enough, the real samples.
 *
 * Here: the session methods' shapes and the pyramid itself (pure, portable,
 * D0019); the file reading, the worker thread and the memory budget are in
 * the server (packages/server/src/plot-big.ts).
 */
import type { TraceKind } from "./plot.ts";

/** A big plot as the server holds it. */
export interface BigPlotInfo {
  id: string;
  title: string;
  /** The file it reads, as the person named it. */
  source: string;
  x: { name: string; unit?: string; min: number; max: number; log?: boolean };
  traces: { name: string; unit?: string; kind: TraceKind; min: number; max: number }[];
  /** Samples per trace. */
  points: number;
  /** Building the summaries: 0…1; 1 when ready. */
  progress: number;
  ready: boolean;
  /** Memory the summaries take on the server, bytes, and the budget they must fit (D0464). */
  bytes: number;
  budget: number;
  error?: string;
}

/** What a view gets: real samples, or a min / max pair per pixel column. */
export type BigPlotSlice =
  | { id: string; mode: "samples"; x: number[]; ys: Record<string, number[]>; points: number }
  | { id: string; mode: "summary"; x: number[]; mins: Record<string, number[]>; maxs: Record<string, number[]>; points: number };

export interface PlotBigMethods {
  /**
   * Open a plot file for big-data viewing. Small files answer `{ small: true }`
   * (read them whole, as before); big ones start building their summaries in a
   * worker thread and answer at once (progress comes as `plotBig` events).
   */
  "plot.big.open": { params: { fileId: string; title?: string; /** Also under the size where a file is big: a run `plot.run.open` called big. */ always?: boolean }; result: { small: true } | { info: BigPlotInfo } };
  /** Where the summaries are. */
  "plot.big.info": { params: { id: string }; result: BigPlotInfo };
  /** The traces between x0 and x1 at `columns` pixel columns (≤ 4000). */
  "plot.big.view": { params: { id: string; x0: number; x1: number; columns: number; traces: string[] }; result: BigPlotSlice };
  /** Close (or cancel loading): frees the summaries at once; never waits. */
  "plot.big.close": { params: { id: string }; result: null };
  /**
   * Why a plot file has nothing to plot (D0497; additive), judged from its first 64 kB on the server, as when
   * it's opened on purpose: `why` is absent when it plots ("only 1 numeric column: this looks like a BOM").
   */
  "plot.why": { params: { fileId: string }; result: { why?: string } };
}

/** Real samples when a view holds at most this many per pixel column. */
export const SAMPLES_PER_COLUMN = 3;

export interface Pyramid {
  /** Samples per trace. */
  n: number;
  /** Samples per level-0 bin. */
  base: number;
  /** x of each level-0 bin's first and last sample. */
  binX0: Float64Array;
  binX1: Float64Array;
  /** levels[0]: per `base` samples; levels[k]: per base · 4^k. Per trace: min and max of each bin. */
  levels: { size: number; min: Float64Array[]; max: Float64Array[] }[];
}

/** Bytes the pyramid of `traces` traces of `n` samples takes, before it is built (for the budget). */
export function pyramidBytes(n: number, traces: number, base = 64): number {
  const bins = Math.ceil(n / base);
  // Each level above is a quarter of the one below: 4/3 of level 0 in all; two x arrays.
  return Math.ceil(bins * traces * 2 * 8 * (4 / 3)) + bins * 16;
}

/**
 * Builds level 0 from rows as they stream in (the worker feeds it chunks of
 * the file), then the levels above. Rows: `stride` numbers each, x at
 * `xCol`, the traces at `cols`.
 */
export class PyramidBuilder {
  readonly n: number;
  readonly base: number;
  private bins: number;
  private binX0: Float64Array;
  private binX1: Float64Array;
  private min: Float64Array[];
  private max: Float64Array[];
  private row = 0;
  constructor(n: number, traces: number, base = 64) {
    this.n = n;
    this.base = base;
    this.bins = Math.max(1, Math.ceil(n / base));
    this.binX0 = new Float64Array(this.bins);
    this.binX1 = new Float64Array(this.bins);
    this.min = Array.from({ length: traces }, () => new Float64Array(this.bins).fill(Infinity));
    this.max = Array.from({ length: traces }, () => new Float64Array(this.bins).fill(-Infinity));
  }
  /** Rows so far. */
  get rows() {
    return this.row;
  }
  add(data: Float64Array, rows: number, stride: number, xCol: number, cols: number[]) {
    const base = this.base;
    for (let r = 0; r < rows && this.row < this.n; r++, this.row++) {
      const o = r * stride;
      const b = (this.row / base) | 0;
      const x = data[o + xCol]!;
      if (this.row % base === 0) this.binX0[b] = x;
      this.binX1[b] = x;
      for (let t = 0; t < cols.length; t++) {
        const v = data[o + cols[t]!]!;
        if (v !== v) continue; // NaN
        const mn = this.min[t]!, mx = this.max[t]!;
        if (v < mn[b]!) mn[b] = v;
        if (v > mx[b]!) mx[b] = v;
      }
    }
  }
  finish(): Pyramid {
    const levels: Pyramid["levels"] = [{ size: this.base, min: this.min, max: this.max }];
    let prev = levels[0]!;
    let bins = this.bins;
    while (bins > 256) {
      const nb = Math.ceil(bins / 4);
      const min = prev.min.map((a) => {
        const out = new Float64Array(nb).fill(Infinity);
        for (let i = 0; i < bins; i++) if (a[i]! < out[i >> 2]!) out[i >> 2] = a[i]!;
        return out;
      });
      const max = prev.max.map((a) => {
        const out = new Float64Array(nb).fill(-Infinity);
        for (let i = 0; i < bins; i++) if (a[i]! > out[i >> 2]!) out[i >> 2] = a[i]!;
        return out;
      });
      prev = { size: prev.size * 4, min, max };
      levels.push(prev);
      bins = nb;
    }
    return { n: this.n, base: this.base, binX0: this.binX0, binX1: this.binX1, levels };
  }
}

/** First level-0 bin whose last x is ≥ x (x sorted ascending). */
function binAtOrAfter(p: Pyramid, x: number): number {
  let lo = 0, hi = p.binX1.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (p.binX1[mid]! < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The sample index range [i0, i1) to read for x0…x1, to level-0 bin accuracy (one sample either side kept). */
export function sampleRange(p: Pyramid, x0: number, x1: number): { i0: number; i1: number } {
  const b0 = binAtOrAfter(p, x0);
  const b1 = binAtOrAfter(p, x1);
  const i0 = Math.max(0, b0 * p.base - 1);
  const i1 = Math.min(p.n, (b1 + 1) * p.base + 1);
  return { i0, i1 };
}

/** Trace extremes (the top level), for fitting y. */
export function traceExtent(p: Pyramid, t: number): { min: number; max: number } {
  const top = p.levels[p.levels.length - 1]!;
  let min = Infinity, max = -Infinity;
  for (const v of top.min[t]!) if (v < min) min = v;
  for (const v of top.max[t]!) if (v > max) max = v;
  return { min, max };
}

/**
 * A min / max pair per pixel column from the pyramid, for views with many
 * samples per column. Each column takes the bins of the coarsest level whose
 * bins are at most a quarter of a column; the column's edges are found to
 * level-0 bin accuracy, so an edge bin may stretch a column by under a
 * quarter of its width (drawn, not measured: readouts use real samples).
 */
export function summarize(p: Pyramid, traces: number[], x0: number, x1: number, columns: number): { x: number[]; mins: number[][]; maxs: number[][] } {
  const w = (x1 - x0) / columns;
  const { i0, i1 } = sampleRange(p, x0, x1);
  const perColumn = (i1 - i0) / columns;
  let L = 0;
  while (L + 1 < p.levels.length && p.levels[L + 1]!.size * 4 <= perColumn) L++;
  const lev = p.levels[L]!;
  const ratio = lev.size / p.base;
  const x: number[] = [];
  const mins = traces.map(() => [] as number[]);
  const maxs = traces.map(() => [] as number[]);
  for (let c = 0; c < columns; c++) {
    const a = x0 + c * w, b = x0 + (c + 1) * w;
    const b0 = binAtOrAfter(p, a);
    let b1 = binAtOrAfter(p, b);
    if (b1 >= p.binX0.length) b1 = p.binX0.length - 1;
    if (b0 >= p.binX0.length || p.binX0[b0]! > b) continue;
    const l0 = Math.floor(b0 / ratio), l1 = Math.floor(b1 / ratio);
    let any = false;
    traces.forEach((t, k) => {
      let mn = Infinity, mx = -Infinity;
      const amin = lev.min[t]!, amax = lev.max[t]!;
      for (let i = l0; i <= l1; i++) {
        if (amin[i]! < mn) mn = amin[i]!;
        if (amax[i]! > mx) mx = amax[i]!;
      }
      if (mn <= mx) any = true;
      mins[k]!.push(mn <= mx ? mn : NaN);
      maxs[k]!.push(mn <= mx ? mx : NaN);
    });
    if (any) x.push((a + b) / 2);
    else traces.forEach((_, k) => (mins[k]!.pop(), maxs[k]!.pop()));
  }
  return { x, mins, maxs };
}

/** Min / max per pixel column straight from samples (a view with a few samples per column). */
export function columnsFromSamples(xs: ArrayLike<number>, ys: ArrayLike<number>[], x0: number, x1: number, columns: number): { x: number[]; mins: number[][]; maxs: number[][] } {
  const w = (x1 - x0) / columns;
  const x: number[] = [];
  const mins = ys.map(() => [] as number[]);
  const maxs = ys.map(() => [] as number[]);
  let i = 0;
  const n = xs.length;
  while (i < n && xs[i]! < x0) i++;
  for (let c = 0; c < columns && i < n; c++) {
    const b = x0 + (c + 1) * w;
    if (xs[i]! >= b) continue;
    const start = i;
    while (i < n && xs[i]! < b) i++;
    x.push(x0 + (c + 0.5) * w);
    ys.forEach((y, k) => {
      let mn = Infinity, mx = -Infinity;
      for (let j = start; j < i; j++) {
        const v = y[j]!;
        if (v < mn) mn = v;
        if (v > mx) mx = v;
      }
      mins[k]!.push(mn <= mx ? mn : NaN);
      maxs[k]!.push(mn <= mx ? mx : NaN);
    });
  }
  return { x, mins, maxs };
}
