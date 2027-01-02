/**
 * Runs read by signal for the Plot window (D0587): the file stays here, and a window gets its names and x, then the
 * signals it shows. Read a piece at a time (packages/core/src/raw-columns.ts), so a big run never holds up the others
 * on this server. What is kept between two asks is where each plot is in the file and its x, for the files used last.
 */
import { open, readFile, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { type ColumnWire, DIGITAL_FILE, looksDigital, type Methods, PLOT_LONG_POINTS, PLOT_WHOLE_POINTS, PLOT_WINDOW_POINTS, type PlotTrace, RAW_FILE, type RawNaming, type RawSource, RunColumns, viewSamples } from "@zhinu/core";
import { readRawHeader } from "./plot-big.ts";

/** Values kept for all files together (8 bytes each), and sent in one answer. */
const HELD = 16_000_000;
const ANSWER = 4_000_000;
const ANSWER_NAMES = 200;
/** Pieces of a view at most, and the points of a long run's outline (its x before any signal is there). */
const PIECES = 8000;
const OUTLINE = 2000;

interface Kept {
  run: Promise<RunColumns>;
  held: number;
  /** Signals of a long run, kept for the next zoom; the last used is the last. */
  long: Map<string, PlotTrace>;
}
const kept = new Map<string, Kept>();

/** What names a run's signals; asked for only when the file is read. `id` tells one way of naming a file from another. */
export interface Naming {
  id: string;
  nodes(): Promise<Record<string, string> | undefined> | Record<string, string> | undefined;
}

/** The deck and the digital signals ngspice left beside a run's file. */
async function besideRun(path: string): Promise<RawNaming> {
  const text = (name: string) => readFile(join(dirname(path), name), "utf8").catch(() => undefined);
  const deck = await text("deck.cir"), vcd = basename(path) === RAW_FILE ? await text(DIGITAL_FILE) : undefined;
  return { ...(deck ? { deck } : {}), ...(vcd ? { vcd } : {}) };
}

async function reading<T>(path: string, f: (src: RawSource) => Promise<T>): Promise<T> {
  const fh = await open(path, "r");
  try {
    const { size } = await fh.stat();
    return await f({
      size,
      read: async (at, length) => {
        const b = Buffer.allocUnsafe(Math.max(0, length)), { bytesRead } = await fh.read(b, 0, b.length, at);
        return b.subarray(0, bytesRead);
      },
    });
  } finally {
    await fh.close();
  }
}

/** What a file is now: another when it is written again. */
const revOf = async (path: string) => {
  const s = await stat(path);
  return `${Math.round(s.mtimeMs)}-${s.size}`;
};

/** The files used longest ago go when more is held than may be. */
function makeRoom(but: Kept) {
  let all = but.held;
  for (const [key, o] of [...kept].reverse()) if (o !== but && (all += o.held) > HELD) kept.delete(key);
}

/** The run in `path`; read through once, then kept while it is among the last used. */
export async function runColumns(path: string, naming: Naming, max?: number): Promise<{ run: RunColumns; rev: string; columns(names: string[], plot?: number): Promise<PlotTrace[]> }> {
  const rev = await revOf(path), key = JSON.stringify([path, rev, naming.id, max ?? 0]);
  let k = kept.get(key);
  if (!k) {
    const made: Kept = { held: 0, long: new Map(), run: reading(path, async (src) => RunColumns.open(src, { ...(await besideRun(path)), nodes: await naming.nodes() }, max)) };
    k = made;
    made.run.then((r) => {
      made.held = r.held;
      makeRoom(made);
    }, () => kept.get(key) === made && kept.delete(key));
  }
  kept.delete(key); // the last used is the last in the map
  kept.set(key, k);
  const run = await k.run;
  const mine = k;
  return {
    run,
    rev,
    columns: async (names, plot) => {
      const of = (n: string) => `${plot ?? ""}|${n}`;
      const need = names.filter((n) => !mine.long.has(of(n)));
      const got = need.length ? await reading(path, (src) => run.columns(src, need, plot)) : [];
      if (run.longest <= PLOT_WHOLE_POINTS) return got;
      for (const t of got) if (!mine.long.has(of(t.name))) (mine.long.set(of(t.name), t), (mine.held += t.y.length));
      const have = new Map(got.map((t) => [t.name, t]));
      const out = names.flatMap((n) => {
        const t = mine.long.get(of(n)) ?? have.get(n);
        if (t && mine.long.delete(of(n))) mine.long.set(of(n), t);
        return t ?? [];
      });
      for (const [key, t] of mine.long) {
        if (mine.held <= HELD) break;
        mine.long.delete(key);
        mine.held -= t.y.length;
      }
      makeRoom(mine);
      return out;
    },
  };
}

/**
 * The run as the Plot window has it. A sweep inside another, or one going down, has no part "between two x": it goes
 * whole and in its own order, so it isn't read as long as the others.
 */
async function windowRun(path: string, naming: Naming) {
  const r = await runColumns(path, naming, PLOT_LONG_POINTS);
  return r.run.rising || r.run.longest <= PLOT_WINDOW_POINTS ? r : runColumns(path, naming, PLOT_WINDOW_POINTS);
}

const wire = (a: ArrayLike<number>) => Buffer.from(Float64Array.from(a).buffer).toString("base64");

export async function openRun(path: string, naming: Naming, { plot, title, beside }: { plot?: number | undefined; title?: string | undefined; beside?: boolean | undefined }): Promise<Methods["plot.run.open"]["result"]> {
  // A real run on its own and too long: known from its first lines, before all of it is read.
  const h = beside ? undefined : await readRawHeader(path).catch(() => undefined);
  if (h && !h.complex && !plot && h.points > PLOT_LONG_POINTS) {
    // Not several shorter than they say, or a .step's: those the window shows side by side. 20: a short number as text.
    const row = h.nvars * (h.text ? 20 : 8), { size } = await stat(path);
    if (size - h.offset >= PLOT_LONG_POINTS * row && size - h.offset < 1.5 * h.points * row) return { big: true };
  }
  const { run, rev } = await windowRun(path, naming), { plot: p, every } = run.head(plot);
  const xs = p.x.values, points = p.traces.reduce((n, t) => Math.max(n, t.x?.length ?? 0), xs.length), long = points > PLOT_WHOLE_POINTS && run.rising, step = Math.ceil(xs.length / OUTLINE);
  return {
    rev,
    ...(title ? { title: p.title?.endsWith("(phase)") ? `${title} (phase)` : title } : p.title ? { title: p.title } : {}),
    x: { name: p.x.name, ...(p.x.unit ? { unit: p.x.unit } : {}), ...(p.x.log ? { log: true } : {}), values: wire(long ? xs.filter((_, i) => i % step === 0 || i === xs.length - 1) : xs) },
    traces: p.traces.map((t) => ({ name: t.name, ...(t.unit ? { unit: t.unit } : {}), ...(t.kind ? { kind: t.kind } : {}) })),
    ...(p.saved ? { saved: p.saved } : {}),
    ...(every ? { every } : {}),
    ...(long ? { points } : {}),
  };
}

export async function runSignals(path: string, naming: Naming, { plot, rev, names, view, x: withX }: Pick<Methods["plot.run.columns"]["params"], "rev" | "names" | "view" | "x"> & { plot?: number | undefined }): Promise<Methods["plot.run.columns"]["result"]> {
  if (!Array.isArray(names) || names.length > ANSWER_NAMES) throw new Error(`At most ${ANSWER_NAMES} signals at a time`);
  if (view && !(Number.isInteger(view.pieces) && view.pieces > 0 && view.pieces <= PIECES && (!view.range || view.range.length === 2 && view.range.every(Number.isFinite)))) throw new Error(`A view has 1 to ${PIECES} pieces and a range of two numbers`);
  const r = await windowRun(path, naming);
  if (r.rev !== rev) throw new Error(`${basename(path)} was written again: open it again`);
  const shared = r.run.head(plot).plot.x;
  if (names.length * (view ? Math.min(4 * view.pieces, shared.values.length) : shared.values.length) > ANSWER) throw new Error("Too many values at once: ask for fewer signals at a time");
  const xs: number[][] = [], out: ColumnWire[] = [];
  const add = ({ x: has, y, ...t }: PlotTrace): ColumnWire => {
    // In a view the run's own x went out as an outline: each signal has its x with it.
    const x = has ?? (view ? shared.values : undefined);
    // Levels and where a signal was cut off go by place: those come whole.
    if (view && !t.logic && !t.cut && y.length > PLOT_WHOLE_POINTS) {
      const own = x!, { at, all } = viewSamples(own, y, view.pieces, view.range, shared.log);
      return { ...t, ...(all ? { all } : {}), ...(looksDigital(own, y) ? { digital: true } : {}), y: wire(at.map((i) => y[i]!)), x: xs.push(at.map((i) => own[i]!)) - 1 };
    }
    let at = x ? xs.indexOf(x) : -1;
    if (x && at < 0) at = xs.push(x) - 1;
    return { ...t, ...(view ? { all: true, ...(!t.logic && looksDigital(x!, y) ? { digital: true } : {}) } : {}), y: wire(y), ...(x ? { x: at } : {}) };
  };
  // Of a long run a few at a time, so the whole of many signals is never in memory at once.
  const some = Math.max(1, Math.floor(ANSWER / Math.max(1, shared.values.length)));
  for (let i = 0; i < names.length; i += some) for (const t of await r.columns(names.slice(i, i + some), plot)) {
    out.push(add(t));
    if (t.y.length > PLOT_WHOLE_POINTS) await new Promise((done) => setImmediate(done)); // some 30 ms each: others in between
  }
  return { traces: out, xs: xs.map(wire), ...(withX ? { ax: wire(shared.values) } : {}) };
}
