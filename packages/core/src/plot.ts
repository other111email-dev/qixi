/**
 * The Plot tab's data (PLAN §5.9, §5.11, D0088): waveforms or XY curves.
 * Kept deliberately simple, because Phase 5's ngspice results, scripts and
 * agents all write it:
 *
 *   {
 *     "schemaVersion": 1,
 *     "title": "RC step response",                     // optional
 *     "x": { "name": "time", "unit": "s", "values": [0, 1e-6, …], "log": false },
 *     "traces": [
 *       { "name": "V(out)", "unit": "V", "y": [0, 0.1, …] },          // same x as above
 *       { "name": "I(R1)", "unit": "A", "x": [0, 2e-6, …], "y": […] } // its own x (merged)
 *     ]
 *   }
 *
 * A CSV works too: the first column is x, every other column a trace; a
 * header like "time (s)" or "V(out) [V]" gives the name and unit. Plain
 * whitespace-separated numbers (e.g. ngspice `wrdata`, which repeats the x
 * column before each trace) are read the same way, repeated x columns dropped.
 * Portable (D0019).
 */

import { checkPlotView, type PlotView } from "./plot-view.ts";
import { pathOfTrace } from "./signal-names.ts";

export const PLOT_SCHEMA_VERSION = 1;

/**
 * What a trace's points are (D0464; Ben: "keep it honest and display points
 * when the data is discrete"): "samples" are readings at those x only
 * (measured readings, scope captures, SPICE's adaptive time steps, CSV
 * columns), drawn as dots; "function" is defined between the points (a pole-
 * zero or transfer function, a fitted curve, a PWL source), drawn as a line;
 * "steps" holds its value until the next point (digital), drawn as steps.
 * Missing means samples. An optional field: readers that don't know it draw
 * a line as before (D0123's precedent: plot data stays version 1).
 */
export type TraceKind = "samples" | "function" | "steps";
export const TRACE_KINDS: TraceKind[] = ["samples", "function", "steps"];

export interface PlotTrace {
  name: string;
  unit?: string;
  y: number[];
  /** Its own x values (same length as y); else the plot's x. */
  x?: number[];
  /** Samples (dots, the default), a function (a line) or steps (D0464). */
  kind?: TraceKind;
  /** A sweep's or corner's parameter values for this trace (vdd, temperature, …): one legend column each (D0464). */
  params?: Record<string, string | number>;
  /**
   * A digital trace's levels (D0510), one character a point: "0", "1", "x" (unknown), "z" (high impedance). Its `y` is
   * 1, 0 or 0.5 (X and Z), drawn as steps. Optional: readers that don't know it draw the steps.
   */
  logic?: string;
  /** A bus's value per point (D0510: "buses as value strips"), e.g. "A", "3", "X"; drawn as value boxes. Its `y` is 0.5. */
  labels?: string[];
  /**
   * Why its values can't be trusted as they are (a capture cut off at the scope's range), a sentence shown wherever it is
   * drawn. Optional, as `kind`: readers that don't know it draw the trace without it (plot data stays version 1).
   */
  warning?: string;
  /** Where its missing points were cut off, to draw them as a scope does. Optional, as `warning`; nothing is measured from it. */
  cut?: TraceCut;
}

/** A trace cut off at the ends of an instrument's range (Qixi Q0116). */
export interface TraceCut {
  /** The range's two ends, in the trace's unit. */
  low: number;
  high: number;
  /** One character a point: "^" cut off at the top, "_" at the bottom, "." not cut off. */
  sides: string;
}

/** `raw` as a cut for a trace of `n` points; undefined when it isn't one. */
function checkCut(raw: unknown, n: number): TraceCut | undefined {
  const c = raw as Partial<TraceCut> | null | undefined;
  return c && typeof c.low === "number" && typeof c.high === "number" && c.low < c.high && Number.isFinite(c.high - c.low) && typeof c.sides === "string" && c.sides.length === n && /^[.^_]*$/.test(c.sides) && /[\^_]/.test(c.sides) ? { low: c.low, high: c.high, sides: c.sides } : undefined;
}

/** A trace's cut as a "#" line of a CSV, equal points counted together: "# cut: CH1 = -2.22 to 2.88: 950^ 3. 947_". */
export const cutLine = (name: string, c: TraceCut): string => `# cut: ${name} = ${c.low} to ${c.high}: ${(c.sides.match(/(.)\1*/g) ?? []).map((run) => `${run.length}${run[0]}`).join(" ")}`;

export const traceKind = (t: Pick<PlotTrace, "kind">): TraceKind => t.kind ?? "samples";

const twoLevelOf = new WeakMap<readonly number[], { x: readonly number[]; yes: boolean }>();
/**
 * Whether samples are obviously a digital signal (batch 45, Ben: "for things that are obviously digital, i think it'd be
 * better to draw as solid lines"): nearly all the time at one of two levels, and quick between them. A clock, a PWM, a
 * reset or a serial line, simulated or captured. Drawn joined by lines unless the person chose otherwise; the data and
 * its kind stay samples. The limits (levels 5 % of the span wide, at most 10 % of the time between them, 1 % for a
 * single edge, so an RC's step isn't one) are chosen, not taken from a standard.
 */
/** What `looksDigital` says of a trace that is an outline of a longer one, as the whole of it was judged (D0587). */
export const sayDigital = (x: readonly number[], y: readonly number[], yes: boolean) => void twoLevelOf.set(y, { x, yes });

export function looksDigital(x: readonly number[], y: readonly number[]): boolean {
  const kept = twoLevelOf.get(y);
  if (kept?.x === x) return kept.yes;
  const judge = () => {
    if (y.length < 20) return false;
    let lo = Infinity, hi = -Infinity;
    for (const v of y) if (Number.isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; }
    const tol = (hi - lo) * 0.05;
    if (!(tol > 0)) return false;
    const level = (v: number) => (v <= lo + tol ? 0 : v >= hi - tol ? 1 : -1);
    let total = 0, between = 0, edges = 0, last = level(y[0]!);
    for (let i = 1; i < y.length; i++) {
      const dx = Math.abs(x[i]! - x[i - 1]!);
      if (!Number.isFinite(dx) || !Number.isFinite(y[i]!)) continue;
      const l = level(y[i]!);
      total += dx;
      if (l < 0 || l !== level(y[i - 1]!)) between += dx;
      if (l >= 0) { if (last >= 0 && l !== last) edges++; last = l; }
    }
    return edges > 0 && total > 0 && between <= total * (edges > 1 ? 0.1 : 0.01);
  };
  const yes = judge();
  twoLevelOf.set(y, { x, yes });
  return yes;
}

export interface PlotData {
  schemaVersion: 1;
  title?: string;
  x: { name: string; unit?: string; values: number[]; log?: boolean };
  traces: PlotTrace[];
  /**
   * How it is shown (strips, styles, zoom; D0123). Optional and versioned on
   * its own (plot-view.ts), so readers that don't know it just ignore it.
   */
  view?: PlotView;
  /** "all": a simulation run made with "save all" (every node and device current, D0123); otherwise only the default vectors. */
  saved?: "all";
}

/** "time (s)", "V(out) [V]", "freq" → name and unit. A name with its own parentheses (V(out)) keeps them. */
export function splitUnit(header: string): { name: string; unit?: string } {
  const h = header.trim();
  const m = h.match(/^(.*?)\s*(?:\[([^\]]+)\]|\(([^()]+)\))$/);
  // "V(out)" has no space before "(": that's part of the name, not a unit.
  if (m && m[1] && (m[2] || /\s\(/.test(h))) return { name: m[1], unit: (m[2] ?? m[3])! };
  return { name: h };
}

const num = (s: string | undefined) => {
  if (s === undefined || s.trim() === "") return NaN;
  return Number(s.trim());
};

/** Is this text JSON (an object), rather than CSV / columns? */
const looksJson = (text: string) => /^\s*\{/.test(text);

/** Read plot data from JSON (the shape above) or CSV / whitespace columns. Throws with a plain message when it can't. */
export function parsePlot(text: string): PlotData {
  return looksJson(text) ? checkPlot(JSON.parse(text)) : plotFromColumns(text);
}

/**
 * Does this text hold plot data (JSON with x and traces, or numeric columns)? `plotJudge(text).ok`.
 * Settings files (kb.json, project.json, sidecars), BOMs, pick-and-place files and pin tables are not
 * plot data, so the explorer doesn't offer to plot them and the Plot window doesn't list them (D0497).
 */
export function plottable(text: string): boolean {
  return plotJudge(text).ok;
}

/**
 * What a table's header says it is, when it's one of the tables a design makes but nobody plots (D0497).
 * `sure`: a header only such a table has (Zhinü's and JLC's BOM, a CPL, KiCad's position file, a pin table with
 * types): never plotted. Otherwise the words could also head a calibration table ("Reference, Value") or an RF
 * sweep ("Pin, Name"): plotted when its x column and another column are numbers.
 */
const TABLE_KINDS: { what: string; test(h: string[]): boolean; sure(h: string[]): boolean }[] = [
  // JLC's and KiCad's position files: "Designator, Mid X, Mid Y, Layer, Rotation", "Ref, Val, Package, PosX, PosY, Rot, Side".
  { what: "a pick-and-place (CPL) file", test: (h) => h.some((c) => /^(designator|ref|reference)$/.test(c)) && h.some((c) => /^(mid ?x|posx|pos x|rotation|rot|layer|side)$/.test(c)), sure: (h) => h.some((c) => /^(mid ?x|mid ?y|posx|posy|pos x|pos y|rotation|rot)$/.test(c)) },
  // A BOM: designators with values, footprints, quantities or part numbers ("Comment, Designator, Footprint, LCSC Part #").
  { what: "a BOM", test: (h) => h.some((c) => /^(designators?|refs?|references?|reference designators?)$/.test(c)) && h.some((c) => /^(value|val|comment|footprint|package|qty|quantity|lcsc( part ?#?)?|jlcpcb part ?#?|mpn|manufacturer|manufacturer part( number)?|description|dnp)$/.test(c)), sure: BOM_SURE },
  { what: "a BOM", test: (h) => h.some((c) => /^(qty|quantity)$/.test(c)) && h.some((c) => /^(value|footprint|mpn|lcsc( part ?#?)?|manufacturer|description|part( number)?)$/.test(c)), sure: BOM_SURE },
  // A pin table (datasheet pins, a symbol's pins): "Pin, Name, Type".
  { what: "a pin table", test: (h) => h.some((c) => /^(pin|pin ?(no|number|#))$/.test(c)) && h.some((c) => /^(name|pin name|type|electrical type|function|description)$/.test(c)), sure: (h) => h.some((c) => /^(type|electrical type|function)$/.test(c)) },
];
function BOM_SURE(h: string[]): boolean {
  return h.some((c) => /^(footprint|package|qty|quantity|lcsc( part ?#?)?|jlcpcb part ?#?|mpn|manufacturer|manufacturer part( number)?|dnp|comment)$/.test(c));
}

/** A line's separator: comma, semicolon, tab, else spaces. */
const sepOf = (l: string): string | RegExp => (l.includes(",") ? "," : l.includes(";") ? ";" : l.includes("\t") ? "\t" : /\s+/);

/**
 * A table's header and data rows (D0497). Data rows start with a number (or nothing: a gap); the header is the
 * line just before the last run of them, so a scope's preamble ("Model,DPO2024", "Record Length,10000",
 * Keysight's "x-axis,1", LeCroy's "Segments,1,SegmentSize,1002") is skipped. A file whose last rows aren't data
 * (a BOM, a pin list) keeps its first line as the header, as before.
 */
function tableOf(lines: string[]): { first: string[]; header: boolean; rows: string[][] } {
  let sep = sepOf(lines[0]!);
  const last = lines[lines.length - 1]!;
  if (last.trim().split(sep).length < 2) sep = sepOf(last);
  const split = (l: string) => l.trim().split(sep).map((c) => c.trim().replace(/^"(.*)"$/, "$1"));
  const cells = lines.map(split);
  const data = (r: string[]) => r[0] === "" || Number.isFinite(num(r[0]));
  let s = cells.length;
  while (s > 0 && data(cells[s - 1]!)) s--;
  if (s > 0 && cells.length - s >= 2) return { first: cells[s - 1]!, header: true, rows: cells.slice(s) };
  const first = cells[0]!;
  const header = first.some((c) => c !== "" && !Number.isFinite(num(c)));
  return { first, header, rows: header ? cells.slice(1) : cells };
}

/**
 * Can this text be plotted, and if not, why (D0497)? JSON must be plot data (x and traces); columns need an x
 * column of numbers and at least one more column of numbers, judged from the header and the first 200 rows
 * (past a scope's preamble). Cheap on big captures: only the first 64 kB is read. The `why` is for a person
 * ("no numeric columns: this looks like a BOM"). This is the Plot window's list; a file opened on purpose is
 * plotted whenever `parsePlot` can (`plotOpenWhy`).
 */
export function plotJudge(text: string): { ok: true } | { ok: false; why: string } {
  const head = text.slice(0, 65536);
  if (looksJson(head)) {
    if (text.length <= 65536) {
      try {
        checkPlot(JSON.parse(text));
        return { ok: true };
      } catch (e) {
        return { ok: false, why: `not plot data: ${(e as Error).message}` };
      }
    }
    return /"traces"\s*:\s*\[/.test(head) && /"x"\s*:\s*\{/.test(head) ? { ok: true } : { ok: false, why: "not plot data: JSON without x and traces" };
  }
  if (/^\s*[[<]/.test(head)) return { ok: false, why: "not plot data: this isn't a table of columns" };
  // Whole lines only (the cut may fall mid-line), at most 200 of them.
  const all = head.replace(/^\uFEFF/, "").split(/\r?\n/).slice(0, text.length > head.length ? -1 : undefined);
  const lines = all.filter((l) => l.trim() && !/^\s*[#*;]/.test(l)).slice(0, 201);
  if (!lines.length) return { ok: false, why: "nothing to plot: the file is empty" };
  const { first, header, rows } = tableOf(lines);
  const names = header ? first.map((c) => c.toLowerCase().replace(/\s+/g, " ")) : [];
  const kind = header ? TABLE_KINDS.find((k) => k.test(names)) : undefined;
  // A column is numbers when nearly every filled cell in it is one (a capture may have a gap or two).
  const width = Math.max(first.length, ...rows.map((r) => r.length));
  const numeric = Array.from({ length: width }, (_, i) => {
    const cells = rows.map((r) => r[i]).filter((c) => c !== undefined && c !== "");
    return cells.length >= 2 && cells.filter((c) => Number.isFinite(num(c))).length >= cells.length * 0.9;
  });
  const count = numeric.filter(Boolean).length;
  const words = (n: number) => (n === 0 ? "no numeric columns" : `only ${n} numeric column${n > 1 ? "s" : ""}`);
  // A header that could be a BOM or a pin list but has an x and a y of numbers (a calibration table, an RF pin sweep) is plotted.
  if (kind && (kind.sure(names) || !(numeric[0] && count >= 2))) return { ok: false, why: `${count < 2 ? words(count) : "a table, not samples"}: this looks like ${kind.what}` };
  if (rows.length < 2) return { ok: false, why: "nothing to plot: fewer than two rows of data" };
  if (count < 2 && (numeric[0] || count === 0)) return { ok: false, why: `${words(count)}: plotting needs an x column and a y column of numbers` };
  if (!numeric[0]) return { ok: false, why: `the first column${header ? ` (${first[0]})` : ""} isn't numbers, so there's no x to plot against` };
  return { ok: true };
}

/**
 * A file someone opened on purpose (Open…, Files, an agent's request; D0497): plotted whenever `parsePlot` gives a
 * trace with numbers, even when the list would leave it out (one row, an odd header). Undefined: it plots; else
 * why it can't, in the list's words when it has them ("only 1 numeric column: this looks like a BOM").
 */
export function plotOpenWhy(text: string): string | undefined {
  try {
    const p = parsePlot(text);
    if (p.x.values.some(Number.isFinite) && p.traces.some((t) => t.y.some(Number.isFinite))) return undefined;
  } catch (e) {
    const j = plotJudge(text);
    return j.ok ? (e as Error).message : j.why;
  }
  const j = plotJudge(text);
  return j.ok ? "no numbers to plot" : j.why;
}

/** Validate untrusted JSON (from a file or an agent) as PlotData. */
export function checkPlot(raw: unknown): PlotData {
  const o = raw as Partial<PlotData> | null;
  if (!o || typeof o !== "object") throw new Error("Plot data must be an object");
  if (o.schemaVersion !== undefined && o.schemaVersion !== PLOT_SCHEMA_VERSION) throw new Error(`Plot schemaVersion ${String(o.schemaVersion)} isn't supported (this Zhinü reads ${PLOT_SCHEMA_VERSION})`);
  const nums = (a: unknown, what: string): number[] => {
    if (!Array.isArray(a) || a.some((v) => typeof v !== "number" && v !== null)) throw new Error(`${what} must be an array of numbers`);
    return a.map((v) => (v === null ? NaN : (v as number)));
  };
  if (!o.x || typeof o.x !== "object") throw new Error("Plot data needs x: { name, values }");
  const x = { name: String(o.x.name ?? "x"), values: nums(o.x.values, "x.values"), ...(o.x.unit ? { unit: String(o.x.unit) } : {}), ...(o.x.log ? { log: true } : {}) };
  if (!Array.isArray(o.traces) || !o.traces.length) throw new Error("Plot data needs at least one trace");
  const traces = o.traces.map((t, i) => {
    const y = nums(t?.y, `traces[${i}].y`);
    const own = t?.x !== undefined ? nums(t.x, `traces[${i}].x`) : undefined;
    if ((own ?? x.values).length !== y.length) throw new Error(`traces[${i}] has ${y.length} y values for ${(own ?? x.values).length} x values`);
    const cut = checkCut(t.cut, y.length);
    const kind = TRACE_KINDS.includes(t.kind as TraceKind) ? (t.kind as TraceKind) : undefined;
    const params = t.params && typeof t.params === "object" ? Object.fromEntries(Object.entries(t.params).filter(([, v]) => typeof v === "string" || (typeof v === "number" && Number.isFinite(v))).slice(0, 20)) : undefined;
    return { name: String(t.name ?? `trace ${i + 1}`), y, ...(own ? { x: own } : {}), ...(t.unit ? { unit: String(t.unit) } : {}), ...(kind ? { kind } : {}), ...(params && Object.keys(params).length ? { params } : {}), ...(t.warning ? { warning: String(t.warning).slice(0, 500) } : {}), ...(cut ? { cut } : {}) };
  });
  const view = o.view !== undefined ? checkPlotView(o.view) : undefined;
  return { schemaVersion: 1, ...(o.title ? { title: String(o.title) } : {}), x, traces, ...(view ? { view } : {}), ...(o.saved === "all" ? { saved: "all" as const } : {}) };
}

function plotFromColumns(text: string): PlotData {
  const all = text.replace(/^﻿/, "").split(/\r?\n/);
  // What an export or a capture wrote about its traces, in "#" lines.
  const { kinds, params, warnings, cutOf } = commentsOf(all);
  const lines = all.filter((l) => l.trim() && !/^\s*[#*;]/.test(l));
  if (!lines.length) throw new Error("No data");
  // Past a scope's preamble to the header and the samples (D0497).
  const { first, header, rows } = tableOf(lines);
  const names = header ? first : first.map((_, i) => (i === 0 ? "x" : `y${i}`));
  if (!rows.length) throw new Error("No data rows");
  const cols = names.map((_, i) => rows.map((r) => num(r[i])));
  // ngspice wrdata: x y1 x y2 …; drop later columns identical to the first.
  const same = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => v === b[i]);
  const keep = cols.map((c, i) => i === 0 || !same(c, cols[0]!));
  const x = splitUnit(names[0]!);
  const traces = cols.flatMap((y, i) => (i === 0 || !keep[i] ? [] : [{ ...splitUnit(names[i]!), y }])).map((t) => ({ name: t.name, y: t.y, ...(t.unit ? { unit: t.unit } : {}), ...(kinds.has(t.name) ? { kind: kinds.get(t.name)! } : {}), ...(params.has(t.name) ? { params: params.get(t.name)! } : {}), ...(warnings.has(t.name) ? { warning: warnings.get(t.name)! } : {}), ...cutOf(t.name, t.y.length) }));
  if (!traces.length) throw new Error("Need at least two columns: x and one trace");
  return { schemaVersion: 1, x: { name: x.name, values: cols[0]!, ...(x.unit ? { unit: x.unit } : {}) }, traces };
}

/** What a plot file has, without its data (D0501: importing reads the header and the signal names only). */
export interface PlotHeader {
  title?: string;
  x: { name: string; unit?: string; log?: boolean };
  traces: { name: string; unit?: string; kind?: TraceKind; params?: Record<string, string | number>; warning?: string }[];
  /** Data rows (columns files) or samples (JSON). */
  rows: number;
  /** The whole plot, when reading the names meant reading everything anyway (JSON, columns without a header). */
  full?: PlotData;
}

/**
 * What a file says about its traces in "#" lines (plotToCsv, and a Lab capture): "# kind: <name> = function",
 * "# params: <name> = vdd=1.8, temp=27", "# warning: <name> = <sentence>", "# cut: …" (cutLine).
 */
function commentsOf(all: string[]): { kinds: Map<string, TraceKind>; params: Map<string, Record<string, string | number>>; warnings: Map<string, string>; cutOf(name: string, points: number): { cut?: TraceCut } } {
  const warnings = new Map<string, string>();
  const cuts = new Map<string, { low: number; high: number; runs: string[] }>();
  const kinds = new Map<string, TraceKind>();
  const params = new Map<string, Record<string, string | number>>();
  for (const l of all) {
    if (!/^\s*#/.test(l)) continue;
    const m = l.match(/^\s*#\s*kind:\s*(.+?)\s*=\s*(samples|function|steps)\s*$/);
    if (m) kinds.set(m[1]!, m[2] as TraceKind);
    const w = l.match(/^\s*#\s*warning:\s*(.+?)\s+=\s+(.+?)\s*$/);
    if (w) warnings.set(w[1]!, w[2]!);
    const c = l.match(/^\s*#\s*cut:\s*(.+?)\s+=\s+(\S+) to (\S+):((?: \d+[.^_])+)\s*$/);
    if (c) cuts.set(c[1]!, { low: Number(c[2]), high: Number(c[3]), runs: c[4]!.trim().split(" ") });
    const q = l.match(/^\s*#\s*params:\s*(.+?)\s*=\s*(\w+=.*)$/);
    if (q) params.set(q[1]!, Object.fromEntries(q[2]!.split(/,\s*/).map((kv) => kv.split("=")).filter((kv) => kv.length === 2).map(([k, v]) => [k!.trim(), Number.isFinite(Number(v)) && v!.trim() !== "" ? Number(v) : v!.trim()])));
  }
  const cutOf = (name: string, points: number) => {
    const c = cuts.get(name);
    // Counted before it is written out: a file can say any number.
    if (!c || c.runs.reduce((n, r) => n + parseInt(r, 10), 0) !== points) return {};
    const cut = checkCut({ low: c.low, high: c.high, sides: c.runs.map((r) => r.at(-1)!.repeat(parseInt(r, 10))).join("") }, points);
    return cut ? { cut } : {};
  };
  return { kinds, params, warnings, cutOf };
}

/** A columns file's header line and where its data starts, judged by each line's first cell only (cheap on wide files). */
function headerLine(text: string): { all: string[]; lines: string[]; sep: string | RegExp; header?: string[]; start: number } {
  const all = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const lines = all.filter((l) => l.trim() && !/^\s*[#*;]/.test(l));
  if (!lines.length) throw new Error("No data");
  let sep = sepOf(lines[0]!);
  const last = lines[lines.length - 1]!;
  if (last.trim().split(sep).length < 2) sep = sepOf(last);
  const firstCell = (l: string) => l.trim().split(sep, 1)[0]!.trim().replace(/^"(.*)"$/, "$1");
  const data = (l: string) => {
    const c = firstCell(l);
    return c === "" || Number.isFinite(num(c));
  };
  let s = lines.length;
  while (s > 0 && data(lines[s - 1]!)) s--;
  const split = (l: string) => l.trim().split(sep).map((c) => c.trim().replace(/^"(.*)"$/, "$1"));
  if (s > 0 && lines.length - s >= 2) return { all, lines, sep, header: split(lines[s - 1]!), start: s };
  const first = split(lines[0]!);
  return first.some((c) => c !== "" && !Number.isFinite(num(c))) ? { all, lines, sep, header: first, start: 1 } : { all, lines, sep, start: 0 };
}

/**
 * The signals a plot file has, without parsing its numbers (D0501, Import): for a CSV with a header, the header
 * and its comment lines only; JSON and columns without a header are read whole (`full`), as parsePlot would.
 */
export function plotHeader(text: string): PlotHeader {
  if (looksJson(text)) {
    const p = parsePlot(text);
    return { ...(p.title ? { title: p.title } : {}), x: { name: p.x.name, ...(p.x.unit ? { unit: p.x.unit } : {}), ...(p.x.log ? { log: true } : {}) }, traces: p.traces.map((t) => ({ name: t.name, ...(t.unit ? { unit: t.unit } : {}), ...(t.kind ? { kind: t.kind } : {}), ...(t.params ? { params: t.params } : {}), ...(t.warning ? { warning: t.warning } : {}) })), rows: p.x.values.length, full: p };
  }
  const h = headerLine(text);
  if (!h.header) {
    const p = plotFromColumns(text);
    return { x: { name: p.x.name, ...(p.x.unit ? { unit: p.x.unit } : {}) }, traces: p.traces.map((t) => ({ name: t.name, ...(t.unit ? { unit: t.unit } : {}) })), rows: p.x.values.length, full: p };
  }
  const { kinds, params, warnings } = commentsOf(h.all);
  if (h.header.length < 2) throw new Error("Need at least two columns: x and one trace");
  const x = splitUnit(h.header[0]!);
  // A column headed like x again (ngspice wrdata repeats x before each trace) isn't a trace, as plotFromColumns drops it
  // (there by its values: here only the header is read, so by its name).
  const traces = h.header.slice(1).filter((c) => c !== h.header![0]).map((c) => {
    const t = splitUnit(c);
    return { name: t.name, ...(t.unit ? { unit: t.unit } : {}), ...(kinds.has(t.name) ? { kind: kinds.get(t.name)! } : {}), ...(params.has(t.name) ? { params: params.get(t.name)! } : {}), ...(warnings.has(t.name) ? { warning: warnings.get(t.name)! } : {}) };
  });
  return { x: { name: x.name, ...(x.unit ? { unit: x.unit } : {}) }, traces, rows: h.lines.length - h.start };
}

/**
 * Only some traces of a plot file, parsed (D0501: a signal's data is read when it's ticked, so a 12-column bench
 * log costs nothing until a column is plotted). Names are the file's trace names (plotHeader); unknown ones are
 * left out. JSON and columns without a header are parsed whole and filtered.
 */
export function plotColumns(text: string, names: string[]): PlotData {
  const want = new Set(names);
  const h = looksJson(text) ? undefined : headerLine(text);
  if (!h?.header) {
    const p = parsePlot(text);
    return { ...p, traces: p.traces.filter((t) => want.has(t.name)) };
  }
  const { kinds, params, warnings, cutOf } = commentsOf(h.all);
  const cols = h.header.map((c, i) => ({ i, ...splitUnit(c) })).slice(1).filter((c) => want.has(c.name));
  const xs: number[] = [];
  const ys = cols.map(() => [] as number[]);
  for (let r = h.start; r < h.lines.length; r++) {
    const cells = h.lines[r]!.trim().split(h.sep);
    xs.push(num(cells[0]?.replace(/^"(.*)"$/, "$1")));
    for (let k = 0; k < cols.length; k++) ys[k]!.push(num(cells[cols[k]!.i]?.replace(/^"(.*)"$/, "$1")));
  }
  const x = splitUnit(h.header[0]!);
  return {
    schemaVersion: 1,
    x: { name: x.name, values: xs, ...(x.unit ? { unit: x.unit } : {}) },
    traces: cols.map((c, k) => ({ name: c.name, y: ys[k]!, ...(c.unit ? { unit: c.unit } : {}), ...(kinds.has(c.name) ? { kind: kinds.get(c.name)! } : {}), ...(params.has(c.name) ? { params: params.get(c.name)! } : {}), ...(warnings.has(c.name) ? { warning: warnings.get(c.name)! } : {}), ...cutOf(c.name, xs.length) })),
  };
}

/**
 * One shared, sorted x for drawing: traces with their own x are merged in,
 * with gaps (null) where a trace has no sample. What uPlot calls aligned data.
 */
export function alignPlot(p: PlotData): { x: number[]; ys: (number | null)[][] } {
  if (!p.traces.some((t) => t.x)) return { x: p.x.values, ys: p.traces.map((t) => t.y.map((v) => (Number.isFinite(v) ? v : null))) };
  // Each x once, however many traces share it: two runs of some ten thousand points are merged at every tick (D0587).
  const own = [...new Set([p.x.values, ...p.traces.flatMap((t) => (t.x ? [t.x] : []))])];
  const all = new Float64Array(own.reduce((n, v) => n + v.length, 0));
  let n = 0;
  for (const v of own) for (const at of v) if (Number.isFinite(at)) all[n++] = at;
  const sorted = all.subarray(0, n).sort(), x: number[] = [];
  for (const v of sorted) if (v !== x[x.length - 1]) x.push(v);
  /** Where each of an x's values is in the merged one; -1 for none. */
  const places = new Map(own.map((v) => {
    let i = 0;
    return [v, v.map((at) => {
      if (!Number.isFinite(at)) return -1;
      // Nearly always one on from the last; else looked up (an XY curve goes back and forth).
      for (let k = 0; k < 8 && i < x.length; k++, i++) if (x[i] === at) return i;
      let lo = 0, hi = x.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (x[mid]! < at) lo = mid + 1;
        else hi = mid;
      }
      return (i = lo);
    })] as const;
  }));
  const ys = p.traces.map((t) => {
    const out: (number | null)[] = new Array<number | null>(x.length).fill(null);
    const at = places.get(t.x ?? p.x.values)!;
    for (let i = 0; i < at.length; i++) if (at[i]! >= 0 && Number.isFinite(t.y[i])) out[at[i]!] = t.y[i]!;
    return out;
  });
  return { x, ys };
}

/** The value of a trace at x, linearly interpolated (for cursors); undefined outside its data. */
export function valueAt(x: number[], y: (number | null)[], at: number): number | undefined {
  let lo = -1;
  for (let i = 0; i < x.length; i++) {
    if (y[i] === null) continue;
    if (x[i]! === at) return y[i]!;
    if (x[i]! < at) lo = i;
    else {
      if (lo < 0) return undefined;
      const t = (at - x[lo]!) / (x[i]! - x[lo]!);
      return y[lo]! + t * (y[i]! - y[lo]!);
    }
  }
  return undefined;
}

/**
 * What trace `t` is at `at`, interpolated between its own points; undefined where it was cut off, and between a cut-off
 * point and its neighbour, since nobody knows what it did there.
 */
export const traceAt = (t: PlotTrace, xs: number[], at: number): number | undefined => pointAt(t, t.x ?? xs, t.y.map((v) => (Number.isFinite(v) ? v : null)), at);

function pointAt(t: PlotTrace, x: number[], y: (number | null)[], at: number): number | undefined {
  if (!t.cut && !t.warning) return valueAt(x, y, at);
  let last = -1;
  for (let i = 0; i < x.length; i++) {
    // Blank without being cut off: another trace's row in an export.
    if (y[i] === null && t.cut?.sides[i] === ".") continue;
    if (x[i]! >= at) {
      if (x[i] === at) return y[i] ?? undefined;
      return last < 0 || y[last] === null || y[i] === null ? undefined : y[last]! + ((at - x[last]!) / (x[i]! - x[last]!)) * (y[i]! - y[last]!);
    }
    last = i;
  }
  return undefined;
}

/** Engineering notation with SI prefixes: 0.0047 → "4.7m", 22000 → "22k". */
export function siFormat(v: number, digits = 4): string {
  if (!Number.isFinite(v)) return "—";
  if (v === 0) return "0";
  const prefixes = ["f", "p", "n", "µ", "m", "", "k", "M", "G", "T"];
  let e = Math.floor(Math.log10(Math.abs(v)) / 3);
  e = Math.max(-5, Math.min(4, e));
  const scaled = v / 10 ** (e * 3);
  return `${Number(scaled.toPrecision(digits))}${prefixes[e + 5]}`;
}

/**
 * Axis tick labels with as many digits as it takes for neighbours to differ
 * (a crystal's 16 MHz ± 5 kHz: "15.996M", "15.998M", not "16M" five times). D0132.
 */
export function tickLabels(vals: number[], digits = 3): string[] {
  let out = vals.map((v) => siFormat(v, digits));
  for (let d = digits + 1; d <= 10 && out.some((l, i) => i > 0 && l === out[i - 1] && vals[i] !== vals[i - 1]); d++) out = vals.map((v) => siFormat(v, d));
  return out;
}

/** Time of the first crossing of `level` in a direction (for lining up a simulated trace with a scope's trigger, D0116). */
export function firstCrossing(x: number[], y: number[], level: number, slope: "rise" | "fall" = "rise"): number | undefined {
  for (let i = 1; i < y.length; i++) {
    const a = y[i - 1]!, b = y[i]!;
    if (slope === "rise" ? a < level && b >= level : a > level && b <= level) {
      const k = (level - a) / (b - a || 1);
      return x[i - 1]! + k * (x[i]! - x[i - 1]!);
    }
  }
  return undefined;
}

/**
 * Overlay another plot's traces on this one (measured and simulated together,
 * D0116): each added trace keeps its own x, shifted by `shift` (the added
 * trace's x + shift), and is named with `prefix` so its source shows.
 */
export function overlayPlot(base: PlotData, extra: PlotData, opts: { prefix?: string; shift?: number } = {}): PlotData {
  const shift = opts.shift ?? 0;
  const added = extra.traces.map((t) => ({
    name: `${opts.prefix ?? ""}${t.name}`,
    ...(t.unit ? { unit: t.unit } : {}),
    ...(t.warning ? { warning: t.warning } : {}),
    ...(t.cut ? { cut: t.cut } : {}),
    y: t.y,
    x: (t.x ?? extra.x.values).map((v) => v + shift),
  }));
  return { ...base, traces: [...base.traces, ...added] };
}

/** A CSV cell: quoted when it has a comma, quote or newline. */
const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/**
 * Traces as CSV (D0464, Ben: "export this current measurement to csv"): x
 * first, then one column per trace, the unit in each header ("time (s)",
 * "V(/OUT) (V)"); `#` comment lines on top say where it came from, who
 * exported it and when, and each trace's kind and parameters, so opening it
 * again (parsePlot) gives the same traces, drawn the same way. Traces with
 * their own x are merged onto one x, blank where a trace has no sample.
 * Numbers are written in their shortest round-trip form: nothing is lost.
 */
export function plotToCsv(p: PlotData, opts: { traces?: string[]; provenance?: string[]; /** A trace's column name; default its path from the simulated cell ("/IN", "/R1/1", D0502), or its name when it isn't a design signal. */ name?: (t: PlotTrace) => string } = {}): string {
  const pick = opts.traces ? p.traces.filter((t) => opts.traces!.includes(t.name)) : p.traces;
  const nameOf = opts.name ?? ((t: PlotTrace) => pathOfTrace(t.name));
  if (!pick.length) throw new Error("Nothing to export: no traces chosen");
  const { x, ys } = alignPlot({ schemaVersion: 1, x: p.x, traces: pick });
  const out: string[] = [];
  for (const l of opts.provenance ?? []) out.push(`# ${l.replace(/[\r\n]+/g, " ")}`);
  for (const t of pick) out.push(`# kind: ${nameOf(t)} = ${traceKind(t)}`);
  for (const t of pick) if (t.params) out.push(`# params: ${nameOf(t)} = ${Object.entries(t.params).map(([k, v]) => `${k}=${v}`).join(", ")}`);
  for (const t of pick) if (t.warning) out.push(`# warning: ${nameOf(t)} = ${t.warning.replace(/[\r\n]+/g, " ")}`);
  if (pick.some((t) => t.cut)) {
    const row = new Map(x.map((v, i) => [v, i]));
    for (const t of pick) {
      if (!t.cut) continue;
      const sides = new Array<string>(x.length).fill(".");
      (t.x ?? p.x.values).forEach((v, i) => row.has(v) && (sides[row.get(v)!] = t.cut!.sides[i]!));
      out.push(cutLine(nameOf(t), { ...t.cut, sides: sides.join("") }));
    }
  }
  out.push([`${p.x.name}${p.x.unit ? ` (${p.x.unit})` : ""}`, ...pick.map((t) => `${nameOf(t)}${t.unit ? ` (${t.unit})` : ""}`)].map(csvCell).join(","));
  for (let i = 0; i < x.length; i++) out.push([String(x[i]), ...ys.map((y) => (y[i] === null || y[i] === undefined ? "" : String(y[i])))].join(","));
  return `${out.join("\n")}\n`;
}

/** A difference trace a − b, sampled on a's points (b interpolated); undefined where b has no data. */
export function differenceTrace(p: PlotData, a: number, b: number): PlotTrace {
  const ta = p.traces[a]!, tb = p.traces[b]!;
  const xa = ta.x ?? p.x.values, xb = tb.x ?? p.x.values;
  const made = (y: number[]): PlotTrace => ({ name: `${ta.name} − ${tb.name}`, ...(ta.unit ? { unit: ta.unit } : {}), x: xa, y });
  const rises = (x: number[]) => x.every((v, i) => !i || v >= x[i - 1]!);
  if (tb.cut || tb.warning || !rises(xa) || !rises(xb)) {
    const yb = tb.y.map((v) => (Number.isFinite(v) ? v : null));
    return made(ta.y.map((v, i) => v - (pointAt(tb, xb, yb, xa[i]!) ?? NaN)));
  }
  // Both run forward: once along b beside a, its points with no value passed over.
  let lo = -1, hi = 0;
  return made(ta.y.map((v, i) => {
    const at = xa[i]!;
    while (hi < xb.length && (xb[hi]! < at || !Number.isFinite(tb.y[hi]))) (Number.isFinite(tb.y[hi]) && (lo = hi), hi++);
    if (hi >= xb.length) return NaN;
    if (xb[hi] === at) return v - tb.y[hi]!;
    return lo < 0 ? NaN : v - (tb.y[lo]! + ((at - xb[lo]!) / (xb[hi]! - xb[lo]!)) * (tb.y[hi]! - tb.y[lo]!));
  }));
}
