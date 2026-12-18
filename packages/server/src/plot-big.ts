/**
 * Big plots on the server (D0464; Ben: "don't want it crashing").
 *
 * A binary ngspice raw file stays on disk: the header is read once, the
 * summary pyramid (packages/core/src/plot-big.ts) is built in 4 MB chunks with
 * the event loop free between them (other requests, and closing, never wait
 * for it), and a view reads only the rows it shows (zoomed in) or answers from
 * the pyramid (one min / max per pixel column per trace). Nothing reads the
 * whole file into memory. Each plot's summaries have a memory budget (and all
 * of them together a second one); over it, opening says so in words instead
 * of trying.
 *
 * Binary raw format FITTED to the ngspice manual (§17.5 "write"), as in
 * packages/core/src/plot-raw.ts: header lines, "Variables:", then "Binary:"
 * and per point every variable as a little-endian float64. Real data only
 * (an AC run's complex data is read whole, the small way); only the file's
 * first plot.
 */
import { open, stat } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { basename } from "node:path";
import { type BigPlotInfo, type BigPlotSlice, columnsFromSamples, PyramidBuilder, type Pyramid, pyramidBytes, SAMPLES_PER_COLUMN, summarize, traceExtent, type TraceKind } from "@zhinu/core";

/** Files below this are read whole, the small way (D0123's Plot tab). */
export const BIG_PLOT_BYTES = Number(process.env.ZHINU_PLOT_BIG_BYTES ?? 32 * 1024 * 1024);
const MB = 1024 * 1024;
/** Summaries of one plot window (D0464). */
const BUDGET = Number(process.env.ZHINU_PLOT_BUDGET_MB ?? 512) * MB;
/** All big plots on this server together. */
const TOTAL = Number(process.env.ZHINU_PLOT_TOTAL_MB ?? 2048) * MB;
const CHUNK = 4 * MB;
const MAX_COLUMNS = 4000;
/** Rows a zoomed view copies out (x and the asked traces only) at most; bigger, it answers from the pyramid instead. */
const ROWS_BYTES = Number(process.env.ZHINU_PLOT_ROWS_MB ?? 32) * MB;
/** Traces one view may ask for. */
const MAX_VIEW_TRACES = 200;

interface RawHeader {
  nvars: number;
  points: number;
  offset: number;
  complex: boolean;
  plotname: string;
  title: string;
  vars: { name: string; type: string }[];
}

/** The header of a binary raw file, or undefined when it isn't one (ASCII raw, CSV, …). */
export async function readRawHeader(path: string): Promise<RawHeader | undefined> {
  const fh = await open(path, "r");
  try {
    const buf = Buffer.alloc(256 * 1024);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    const text = buf.subarray(0, bytesRead).toString("latin1");
    const at = text.indexOf("Binary:\n");
    if (at < 0) return undefined;
    const head: Record<string, string> = {};
    const lines = text.slice(0, at).split("\n");
    let i = 0;
    for (; i < lines.length && !/^Variables:/i.test(lines[i]!); i++) {
      const m = lines[i]!.match(/^([A-Za-z. ]+):\s*(.*)$/);
      if (m) head[m[1]!.trim().toLowerCase()] = m[2]!.trim();
    }
    const vars: RawHeader["vars"] = [];
    for (i++; i < lines.length; i++) {
      const m = lines[i]!.trim().match(/^(\d+)\s+(\S+)\s+(\S+)/);
      if (m) vars.push({ name: m[2]!, type: m[3]! });
    }
    const nvars = Number(head["no. variables"]);
    const points = Number(head["no. points"]);
    if (!(nvars > 0) || !(points >= 0) || vars.length !== nvars) return undefined;
    return { nvars, points, offset: at + "Binary:\n".length, complex: /complex/i.test(head["flags"] ?? ""), plotname: head["plotname"] ?? "", title: head["title"] ?? "", vars };
  } finally {
    await fh.close();
  }
}

/** ngspice's vector type → a unit. */
const unitOf = (type: string) => ({ time: "s", frequency: "Hz", voltage: "V", current: "A" } as Record<string, string>)[type];
/** ngspice names (v(/out), i(r1)) the way the Plot window shows them. */
const nameOf = (n: string) => n.replace(/^([vi])\(/, (_, c: string) => `${c.toUpperCase()}(`).replace(/#branch$/, "");

interface Open {
  info: BigPlotInfo;
  path: string;
  header: RawHeader;
  pyramid?: Pyramid;
  cancelled: boolean;
  owner: string;
  /** The newest view asked for: an older one still reading stops (panning asks every few ms). */
  viewSeq: number;
}

export class BigPlots {
  private plots = new Map<string, Open>();
  /** Bytes zoomed views are holding right now (counted against the total budget). */
  private reading = 0;
  private emit: (owner: string, info: BigPlotInfo) => void;
  constructor(emit: (owner: string, info: BigPlotInfo) => void) {
    this.emit = emit;
  }

  private used(except?: string) {
    let n = this.reading;
    for (const [id, p] of this.plots) if (id !== except) n += p.info.bytes;
    return n;
  }

  /** Open a file: small ones are read the old way; big binary raw files start building their summaries and answer at once. */
  async open(path: string, owner: string, title?: string): Promise<{ small: true } | { info: BigPlotInfo }> {
    const size = (await stat(path)).size;
    if (size < BIG_PLOT_BYTES) return { small: true };
    const header = await readRawHeader(path);
    if (!header) throw new Error(`${basename(path)} is ${Math.round(size / MB)} MB and not a binary ngspice raw file: only binary raw files that big can be plotted (write them with "set filetype=binary")`);
    if (header.complex) return { small: true };
    const stride = header.nvars * 8;
    const points = Math.min(header.points, Math.floor((size - header.offset) / stride));
    const traces = header.nvars - 1;
    const bytes = pyramidBytes(points, traces);
    if (bytes > BUDGET) throw new Error(`Too big for one plot window: its summaries need ${Math.ceil(bytes / MB)} MB and the budget per plot window is ${Math.round(BUDGET / MB)} MB. Split the run, or raise ZHINU_PLOT_BUDGET_MB.`);
    if (this.used() + bytes > TOTAL) throw new Error(`The plot memory budget is full: open big plots use ${Math.ceil(this.used() / MB)} MB of ${Math.round(TOTAL / MB)} MB and this one needs ${Math.ceil(bytes / MB)} MB. Close a big plot first.`);
    const x = header.vars[0]!;
    const id = randomUUID().slice(0, 12);
    const info: BigPlotInfo = {
      id,
      title: title ?? (header.title || basename(path)),
      source: basename(path),
      x: { name: nameOf(x.name), ...(unitOf(x.type) ? { unit: unitOf(x.type)! } : {}), min: Number.NaN, max: Number.NaN },
      // SPICE's time steps are samples (D0464): the solver's points, not a function between them.
      traces: header.vars.slice(1).map((v) => ({ name: nameOf(v.name), ...(unitOf(v.type) ? { unit: unitOf(v.type)! } : {}), kind: "samples" as TraceKind, min: Number.NaN, max: Number.NaN })),
      points,
      progress: 0,
      ready: false,
      bytes,
      budget: BUDGET,
    };
    const o: Open = { info, path, header: { ...header, points }, cancelled: false, owner, viewSeq: 0 };
    this.plots.set(id, o);
    void this.build(o);
    return { info };
  }

  /** Build the pyramid in chunks; between chunks the event loop is free (a close just sets `cancelled`). */
  private async build(o: Open) {
    const { nvars, offset, points } = o.header;
    const stride = nvars;
    const rowsPerChunk = Math.max(1, Math.floor(CHUNK / (stride * 8)));
    const ab = new ArrayBuffer(rowsPerChunk * stride * 8);
    const buf = Buffer.from(ab);
    const data = new Float64Array(ab);
    const cols = Array.from({ length: nvars - 1 }, (_, i) => i + 1);
    const b = new PyramidBuilder(points, nvars - 1);
    let fh;
    try {
      fh = await open(o.path, "r");
      let first = Number.NaN, last = Number.NaN;
      let lastSent = 0;
      for (let row = 0; row < points; row += rowsPerChunk) {
        if (o.cancelled) return;
        const rows = Math.min(rowsPerChunk, points - row);
        const { bytesRead } = await fh.read(buf, 0, rows * stride * 8, offset + row * stride * 8);
        const got = Math.floor(bytesRead / (stride * 8));
        if (!got) break;
        if (row === 0) first = data[0]!;
        last = data[(got - 1) * stride]!;
        b.add(data, got, stride, 0, cols);
        o.info.progress = Math.min(0.999, (row + got) / points);
        const now = Date.now();
        if (now - lastSent > 250) {
          lastSent = now;
          this.emit(o.owner, { ...o.info });
        }
        await new Promise((r) => setImmediate(r));
      }
      if (o.cancelled) return;
      o.pyramid = b.finish();
      o.info.x.min = first;
      o.info.x.max = last;
      o.info.traces.forEach((t, i) => Object.assign(t, traceExtent(o.pyramid!, i)));
      o.info.progress = 1;
      o.info.ready = true;
    } catch (e) {
      o.info.error = (e as Error).message;
    } finally {
      await fh?.close().catch(() => undefined);
    }
    if (!o.cancelled) this.emit(o.owner, { ...o.info });
  }

  info(id: string): BigPlotInfo {
    return { ...this.get(id).info };
  }

  private get(id: string): Open {
    const o = this.plots.get(id);
    if (!o) throw new Error(`No big plot ${id} (closed, or the server restarted): open the file again`);
    return o;
  }

  /** What a view of x0…x1 at `columns` pixel columns shows: the real samples when few enough, else a min / max per column. */
  async view(id: string, x0: number, x1: number, columns: number, names: string[]): Promise<BigPlotSlice> {
    const o = this.get(id);
    if (!o.pyramid) throw new Error(o.info.error ?? `Still loading ${o.info.source} (${Math.round(o.info.progress * 100)} %)`);
    if (!(x1 > x0)) throw new Error("x1 must be after x0");
    if (names.length > MAX_VIEW_TRACES) throw new Error(`Too many traces in one view: ${names.length} (at most ${MAX_VIEW_TRACES}); hide some`);
    const seq = ++o.viewSeq;
    const cols = Math.max(1, Math.min(MAX_COLUMNS, Math.round(columns)));
    const traces = names.map((n) => {
      const i = o.info.traces.findIndex((t) => t.name === n);
      if (i < 0) throw new Error(`No trace ${n} in ${o.info.source}`);
      return i;
    });
    const p = o.pyramid;
    let i0 = 0, i1 = p.n;
    {
      // Rows in view, to level-0 bin accuracy.
      const lo = Math.max(0, bisect(p.binX1, x0) * p.base - 1);
      const hi = Math.min(p.n, (bisect(p.binX1, x1) + 1) * p.base + 1);
      i0 = lo;
      i1 = hi;
    }
    // Fewer samples per column than a level-0 bin holds: the pyramid's bins would be wider than a column (gaps),
    // so read those rows from the file (one read, at most columns × 64 rows) and summarise them, or send them as dots.
    // What reading them costs: x and the asked traces only, within this window's budget and the total.
    const need = (i1 - i0) * (1 + traces.length) * 8;
    const fits = need <= ROWS_BYTES && o.info.bytes + need <= o.info.budget && this.used() + need <= TOTAL;
    if (i1 - i0 <= cols * p.base + 2 * p.base && fits) {
      // Zoomed in: the real samples come back as dots when few enough.
      const { xs, ys } = await this.rows(o, i0, i1, traces, seq);
      const keep: number[] = [];
      for (let i = 0; i < xs.length; i++) if (xs[i]! >= x0 && xs[i]! <= x1) keep.push(i);
      // Keep one sample either side so a line (or the dots' edge) reaches the frame.
      const a = Math.max(0, (keep[0] ?? 0) - 1), z = Math.min(xs.length, (keep.at(-1) ?? -1) + 2);
      if (z - a <= cols * SAMPLES_PER_COLUMN + 2) {
        return { id, mode: "samples", x: Array.from(xs.subarray(a, z)), ys: Object.fromEntries(names.map((n, k) => [n, Array.from(ys[k]!.subarray(a, z))])), points: z - a };
      }
      const c = columnsFromSamples(xs, ys, x0, x1, cols);
      return { id, mode: "summary", x: c.x, mins: Object.fromEntries(names.map((n, k) => [n, c.mins[k]!])), maxs: Object.fromEntries(names.map((n, k) => [n, c.maxs[k]!])), points: i1 - i0 };
    }
    const s = summarize(p, traces, x0, x1, cols);
    return { id, mode: "summary", x: s.x, mins: Object.fromEntries(names.map((n, k) => [n, s.mins[k]!])), maxs: Object.fromEntries(names.map((n, k) => [n, s.maxs[k]!])), points: i1 - i0 };
  }

  /**
   * Rows i0…i1 of x and the asked traces: read in chunks of at most 4 MB (a file with a thousand variables
   * never comes in whole rows at once), only the asked traces copied out, the bytes counted against the
   * total budget while held; a newer view of the same plot (or closing it) stops the read.
   */
  private async rows(o: Open, i0: number, i1: number, traces: number[], seq: number) {
    const stride = o.header.nvars;
    const n = i1 - i0;
    const held = n * (1 + traces.length) * 8;
    this.reading += held;
    try {
      const xs = new Float64Array(n);
      const ys = traces.map(() => new Float64Array(n));
      const rowsPerChunk = Math.max(1, Math.floor(CHUNK / (stride * 8)));
      const ab = new ArrayBuffer(Math.min(n, rowsPerChunk) * stride * 8);
      const buf = Buffer.from(ab);
      const d = new Float64Array(ab);
      const fh = await open(o.path, "r");
      try {
        for (let r0 = 0; r0 < n; r0 += rowsPerChunk) {
          if (o.cancelled || seq !== o.viewSeq) throw new Error("Superseded by a newer view");
          const m = Math.min(rowsPerChunk, n - r0);
          await fh.read(buf, 0, m * stride * 8, o.header.offset + (i0 + r0) * stride * 8);
          for (let r = 0; r < m; r++) {
            xs[r0 + r] = d[r * stride]!;
            for (let k = 0; k < traces.length; k++) ys[k]![r0 + r] = d[r * stride + 1 + traces[k]!]!;
          }
        }
      } finally {
        await fh.close();
      }
      return { xs, ys };
    } finally {
      this.reading -= held;
    }
  }

  /** Close (or cancel loading): drops the summaries now; a build still running stops at its next chunk. */
  close(id: string) {
    const o = this.plots.get(id);
    if (!o) return;
    o.cancelled = true;
    this.plots.delete(id);
  }

  /** A connection went: its plots go too. */
  closeOwner(owner: string) {
    for (const [id, o] of this.plots) if (o.owner === owner) this.close(id);
  }
}

function bisect(a: Float64Array, x: number): number {
  let lo = 0, hi = a.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (a[mid]! < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Write a binary raw file (tests, and big exports): x then traces, `points` rows from `row(i, out)`. */
export async function writeBinaryRaw(path: string, opts: { title?: string; x: { name: string; type: string }; traces: { name: string; type: string }[]; points: number; row: (i: number, out: Float64Array) => void }) {
  const nvars = 1 + opts.traces.length;
  const head = [
    `Title: ${opts.title ?? "zhinu"}`, "Date: -", "Plotname: Transient Analysis", "Flags: real", `No. Variables: ${nvars}`, `No. Points: ${opts.points}`, "Variables:",
    ...[opts.x, ...opts.traces].map((v, i) => `\t${i}\t${v.name}\t${v.type}`), "Binary:", "",
  ].join("\n");
  const fh = await open(path, "w");
  try {
    await fh.write(Buffer.from(head, "latin1"));
    const rowsPerChunk = Math.floor(CHUNK / (nvars * 8));
    const ab = new ArrayBuffer(rowsPerChunk * nvars * 8);
    const d = new Float64Array(ab);
    const one = new Float64Array(nvars);
    for (let r = 0; r < opts.points; r += rowsPerChunk) {
      const n = Math.min(rowsPerChunk, opts.points - r);
      for (let k = 0; k < n; k++) {
        opts.row(r + k, one);
        d.set(one, k * nvars);
      }
      await fh.write(Buffer.from(ab, 0, n * nvars * 8));
    }
  } finally {
    await fh.close();
  }
}
