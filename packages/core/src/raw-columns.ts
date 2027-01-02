/**
 * A simulation run read by signal (D0587): its names and x first, then only the signals a window shows, a piece of the
 * file at a time, so neither the page nor the server stands still however big the run is. Text (what ngspice writes
 * with `set filetype=ascii`) and binary both. The whole-file reader (plot-raw.ts) gives the same plots and names: this
 * one goes through it with the unread signals left empty.
 *
 * Format as in sim-raw.ts and plot-raw.ts (FITTED there). Portable (D0019): who calls brings the reading, `RawSource`.
 */
import type { PlotData, PlotTrace } from "./plot.ts";
import { plotFromRaws, type RawNaming } from "./plot-raw.ts";
import { rises, type XRange } from "./run-view.ts";
import { RAW_MAX, readRaw, type RawPlot } from "./sim-raw.ts";

/** A file to read parts of. A read may give less than asked, at the end. Waiting in it is what lets others work. */
export interface RawSource {
  size: number;
  read(at: number, length: number): Promise<Uint8Array>;
}

/** The most points a signal has where a run is read whole: a file of this computer, and for an agent's tools (chosen). */
export const PLOT_WINDOW_POINTS = 100_000;
/**
 * A run with more points than this is sent as a window shows it (run-view.ts), not whole: it is some times what a screen
 * has of pixels across (chosen).
 */
export const PLOT_WHOLE_POINTS = 20_000;
/** The longest run the server holds like that; a longer one alone goes to the big view (plot-big.ts, D0464), beside others every n-th point is used, and said. */
export const PLOT_LONG_POINTS = 1_000_000;
const CHUNK = 2 * 1024 * 1024;
/** The longest header read: RAW_MAX's signals, with room for their names. */
const HEADER_MAX = 16 * 1024 * 1024;

/** One plot of the file: its header, and where its values are. */
interface Part {
  head: RawPlot;
  text: boolean;
  at: number;
  /** Where its values end, once read through. */
  end?: number;
  points: number;
  x: number[];
}

/** Bytes as Latin-1. */
function latin1(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return s;
}

/** The header at `at`, or nothing when no plot begins there. */
async function headerAt(src: RawSource, at: number): Promise<{ head: RawPlot; text: boolean; at: number } | undefined> {
  // Small first: a .step has thousands of short ones.
  for (let n = 2 * 1024; ; n *= 8) {
    const s = latin1(await src.read(at, Math.min(n, src.size - at)));
    const m = /^(Binary|Values):[ \t]*\r?\n/m.exec(s);
    if (m) {
      const head = readRaw(`${s.slice(0, m.index)}Values:\n`, true)[0];
      return head && { head, text: m[1] === "Values", at: at + m.index + m[0].length };
    }
    if (at + n >= src.size || n >= HEADER_MAX) return undefined;
  }
}

/** One plot's wanted signals (by their place in the header), read through its values once. `part.end` and `.points` are set. */
async function readPart(src: RawSource, part: Part, want: number[]): Promise<Map<number, { real: Float64Array; imag?: Float64Array }>> {
  const nvars = part.head.vectors.length, complex = part.head.complex;
  // The count in the header is whatever wrote the file says; there are never more than fit in it.
  const least = part.text ? 2 * (nvars + 1) : nvars * (complex ? 16 : 8);
  const most = Math.min(part.head.points, Math.ceil((src.size - part.at) / least));
  const out = new Map(want.map((v) => [v, { real: new Float64Array(most).fill(NaN), ...(complex ? { imag: new Float64Array(most) } : {}) }]));
  const cols = want.map((v) => ({ v, ...out.get(v)! }));
  const done = (points: number, end: number) => {
    part.points = points;
    part.end = end;
    for (const [v, c] of out) out.set(v, { real: c.real.subarray(0, points), ...(c.imag ? { imag: c.imag.subarray(0, points) } : {}) });
    return out;
  };
  if (!part.text) {
    const rows = Math.max(1, Math.floor(CHUNK / least)), width = complex ? 16 : 8;
    const fit = Math.min(most, Math.floor((src.size - part.at) / least)); // a run that was stopped ends in the middle of a point
    for (let r = 0; r < fit; r += rows) {
      const n = Math.min(rows, fit - r), b = await src.read(part.at + r * least, n * least);
      if (b.length < n * least) throw new Error("The file got shorter while it was read");
      const d = new DataView(b.buffer, b.byteOffset, b.length);
      for (const c of cols) for (let i = 0, o = c.v * width; i < n; i++, o += least) {
        c.real[r + i] = d.getFloat64(o, true);
        if (c.imag) c.imag[r + i] = d.getFloat64(o + 8, true);
      }
    }
    return done(fit, part.at + fit * least);
  }
  const slot = new Int32Array(nvars).fill(-1);
  want.forEach((v, i) => (slot[v] = i));
  /** Where a word cut by a chunk's end begins: the next chunk starts there. */
  let at = part.at, row = 0, col = -1;
  for (;;) {
    const room = (part.end ?? src.size) - at;
    if (room <= 0 || row >= most) return done(row + (col > 0 ? 1 : 0), at);
    // No more than what is left of this plot, by ngspice's longest numbers: a .step has thousands of small ones.
    const b = await src.read(at, Math.min(CHUNK, room, 4096 + (most - row) * (nvars + 1) * (complex ? 52 : 27))), last = b.length >= room || !b.length;
    let i = 0, used = 0;
    while (row < most) {
      while (i < b.length && b[i]! <= 32) i++;
      const from = (used = i);
      while (i < b.length && b[i]! > 32) i++;
      if (i >= b.length && (!last || from === i)) break; // it may go on in the next chunk
      const letter = b[from]! | 32;
      // The next plot's header: this one was shorter than it says.
      if (letter >= 97 && letter <= 122 && (col < 0 || b[i - 1] === 58)) return done(row + (col > 0 ? 1 : 0), at + from);
      const s = col < 0 ? -2 : slot[col]!;
      if (s !== -1) {
        const word = String.fromCharCode(...b.subarray(from, Math.min(i, from + 100)));
        if (s === -2) {
          // Out of step would put every value under another signal's name.
          if (Number(word) !== row) throw new Error(`The file is damaged after point ${row}`);
        } else if (complex) {
          const [re, im] = word.split(",", 2);
          cols[s]!.real[row] = Number(re);
          cols[s]!.imag![row] = Number(im ?? 0);
        } else cols[s]!.real[row] = Number(word);
      }
      used = i;
      if (++col === nvars) {
        col = -1;
        row++;
      }
    }
    if (row < most && !used && !last) throw new Error("This isn't a simulation's waveform file: a number is too long");
    at += used;
    if (last && row < most) return done(row + (col > 0 ? 1 : 0), src.size);
  }
}

/** What a Plot window needs to begin: the plot with every signal's name and unit, and no values but x. */
export interface RunHead {
  /** Traces with an empty `y` are still to be read (`RunColumns.columns`). */
  plot: PlotData;
  /** Every how many points are shown, when not every one is. */
  every?: number;
}

/** Of a raw file's plots the one a window shows: the one asked for, or several results of one kind (a .step) side by side. */
export function windowPlot(plots: PlotData[], index?: number): PlotData {
  let plot: PlotData;
  if (index !== undefined) plot = plots[Math.max(0, Math.min(index, plots.length - 1))]!;
  else {
    const first = plots[0]!;
    const same = plots.filter((x) => x.x.name === first.x.name && x.title?.endsWith("(phase)") === first.title?.endsWith("(phase)"));
    plot = same.length > 1 ? { ...first, traces: same.flatMap((x, i) => x.traces.map((t) => ({ ...t, name: `${t.name} (${i + 1})`, x: t.x ?? x.x.values }))) } : first;
  }
  // A column the file has twice (ngspice writes a B source's current that way) is kept once.
  const seen = new Set<string>();
  return { ...plot, traces: plot.traces.filter((t) => !seen.has(t.name) && !!seen.add(t.name)) };
}

export class RunColumns {
  private parts: Part[];
  private plots: PlotData[];
  private naming: RawNaming;
  private max: number;
  private constructor(parts: Part[], naming: RawNaming, max: number) {
    this.parts = parts;
    this.naming = naming;
    this.max = max;
    this.plots = plotFromRaws(this.raws(), { ...naming, max });
  }

  /** Read through the file once: its plots, their names and x. */
  static async open(src: RawSource, naming: RawNaming = {}, max = PLOT_WINDOW_POINTS): Promise<RunColumns> {
    const parts: Part[] = [];
    let signals = 0;
    for (let at = 0; at < src.size && parts.length < RAW_MAX.plots; ) {
      const h = await headerAt(src, at);
      if (!h) break;
      // As the whole-file reader (sim-raw.ts) has it.
      if ((signals += h.head.vectors.length) > RAW_MAX.allVectors) {
        if (!h.text) throw new Error(`The file is more than Qixi reads: its plots have more than ${RAW_MAX.allVectors} signals together`);
        break;
      }
      const part: Part = { ...h, points: 0, x: [] };
      if (h.head.vectors.length) part.x = Array.from((await readPart(src, part, [0])).get(0)!.real);
      else part.end = h.at;
      // Text with a header and nothing after it isn't a plot, so the others keep their numbers.
      if (part.points || !h.text) parts.push(part);
      at = Math.max(part.end!, at + 1);
    }
    if (!parts.length) throw new Error("There are no waveforms in this file");
    return new RunColumns(parts, naming, max);
  }

  /** The file's plots as the whole-file reader would have them, every signal empty, each with its own empty list. */
  private raws(): RawPlot[] {
    return this.parts.map((p) => ({
      ...p.head,
      points: p.points,
      vectors: p.head.vectors.map((v, i) => (i === 0 ? { ...v, real: p.x } : { ...v, real: [], ...(p.head.complex ? { imag: [] } : {}) })),
    }));
  }

  head(index?: number): RunHead {
    const plot = windowPlot(this.plots, index);
    const every = Math.max(1, ...this.parts.map((p) => Math.ceil(p.points / this.max)));
    return { plot, ...(every > 1 ? { every } : {}) };
  }

  /** The most points a signal has. */
  get longest(): number {
    return Math.max(0, ...this.parts.map((p) => Math.ceil(p.points / Math.max(1, Math.ceil(p.points / this.max)))));
  }

  /** Does x only go up in every plot? Not in a sweep inside another, nor in one going down. */
  get rising(): boolean {
    return this.parts.every((p) => rises(p.x));
  }

  /** About how much memory this holds, in values; a signal's names and lists are about 40. */
  get held(): number {
    return this.parts.reduce((n, p) => n + p.x.length + 40 * p.head.vectors.length, 0) + this.plots.reduce((n, p) => n + p.x.values.length + p.traces.reduce((m, t) => m + t.y.length * (t.x ? 2 : 1), 0), 0);
  }

  /** These signals of plot `index` with their values (names it doesn't have are left out). */
  async columns(src: RawSource, names: string[], index?: number): Promise<PlotTrace[]> {
    const plot = windowPlot(this.plots, index), want = new Set(names);
    const traces = plot.traces.filter((t) => want.has(t.name));
    if (traces.every((t) => t.y.length)) return traces;
    const where = this.places(index), cols = new Map<number, Set<number>>();
    for (const t of traces) {
      const w = where.get(t.name);
      if (w && !t.y.length) cols.set(w.part, (cols.get(w.part) ?? new Set()).add(w.col));
    }
    /** What came, by part and the signal's name in it. */
    const got = new Map<number, Map<string, number[]>>();
    for (const [k, some] of cols) {
      const p = this.parts[k]!, points = p.points, read = await readPart(src, p, [...some]);
      if (p.points !== points) throw new Error("The run changed while it was open: open it again");
      // Typed arrays read like plain ones; what plotsFrom makes of them are plain.
      const as = (a: Float64Array) => a as unknown as number[];
      const raw: RawPlot = { ...p.head, points, vectors: [{ ...p.head.vectors[0]!, real: p.x }, ...[...read].map(([i, c]) => ({ ...p.head.vectors[i]!, real: as(c.real), ...(c.imag ? { imag: as(c.imag) } : {}) }))] };
      got.set(k, new Map(plotFromRaws([raw], { ...this.naming, vcd: undefined, max: this.max }).flatMap((q) => q.traces.map((t) => [t.name, t.y] as const))));
    }
    return traces.map((t) => {
      const w = t.y.length ? undefined : where.get(t.name), y = w && got.get(w.part)?.get(w.name);
      return y ? { ...t, y } : t;
    });
  }

  private placesOf = new Map<number | undefined, Map<string, Place>>();
  /** Where the signals of plot `index` are in the file: worked out once, a .step has very many. */
  private places(index?: number): Map<string, Place> {
    const have = this.placesOf.get(index);
    if (have) return have;
    // plotsFrom hands an empty signal's own list on as the trace's values: that says which column a name is. The unit
    // carries the name the signal has in its own plot, before a .step's "(2)".
    const raws = this.raws(), cols = new Map<number[], { part: number; col: number }>();
    raws.forEach((r, part) => r.vectors.forEach((v, col) => col && cols.set(v.real, { part, col })));
    const plots = plotFromRaws(raws, { ...this.naming, vcd: undefined, max: this.max }).map((p) => ({ ...p, traces: p.traces.map((t) => ({ ...t, unit: t.name })) }));
    const out = new Map(windowPlot(plots, index).traces.flatMap((t) => {
      const c = cols.get(t.y);
      return c ? [[t.name, { ...c, name: t.unit! }] as const] : [];
    }));
    this.placesOf.set(index, out);
    return out;
  }
}

/** A signal's place in the file: its plot, its column there, and its name in that plot. */
interface Place {
  part: number;
  col: number;
  name: string;
}

// ---------- Between the server and a Plot window ----------

/** A signal as it is sent: its values as base64 of little-endian float64, its x (when its own) by its place in `xs`. */
export type ColumnWire = Omit<PlotTrace, "x" | "y"> & { y: string; x?: number; /** In a view: every sample of its range is there. */ all?: boolean; /** In a view: the whole signal has two levels (`looksDigital`). */ digital?: boolean };

/** Reads only; optional methods (additive, D0013). `fileId` as in `plot.big.open`. */
export interface PlotRunMethods {
  /**
   * A simulation run for the Plot window (D0587): its signals' names and units and the x they share, no values.
   * `big`: too long for the window, open it with `plot.big.open`; never for one shown beside others (`beside`), which
   * comes with every n-th point (`every`). `points`: a long run has this many, its x here is an outline of it, and its
   * signals are asked for with `view`. `rev` names what was read: `plot.run.columns` refuses another.
   */
  "plot.run.open": {
    params: { fileId: string; plot?: number; title?: string; beside?: boolean };
    result: { big: true } | { rev: string; title?: string; x: { name: string; unit?: string; log?: boolean; values: string }; traces: { name: string; unit?: string; kind?: PlotTrace["kind"] }[]; saved?: "all"; every?: number; points?: number };
  };
  /**
   * Some of its signals, with their values: all of them, or with `view` the samples that show it (run-view.ts), the whole
   * run and the part `range` in `pieces` pieces each. `x`: also the x all of them share (`ax`), which `plot.run.open` gave of a long run as an outline only.
   */
  "plot.run.columns": { params: { fileId: string; plot?: number; rev: string; names: string[]; view?: { pieces: number; range?: XRange }; x?: boolean }; result: { traces: ColumnWire[]; xs: string[]; ax?: string } };
}
