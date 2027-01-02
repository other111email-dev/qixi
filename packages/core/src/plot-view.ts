/**
 * How a plot is shown (D0123): which signals, in which stacked strips, with
 * what colour, width, dash and y scale, and the zoom. Stored with the plot
 * (PlotData.view, so a simulation run's plot keeps it in the design) and
 * changed only through plot ops, the same small vocabulary for the Plot tab,
 * the `sim.run.plotView` command and agents (`view.plot`, the plot tool).
 *
 *   {
 *     "schemaVersion": 1,
 *     "layout": "unit",                       // where new signals go: a strip per unit, one each, or all in one
 *     "strips": [{ "id": "s1", "signals": ["V(/OUT)", "V(/IN)"] }, { "id": "s2", "signals": ["I(R1)"], "y": { "A|linear": { "min": 0, "max": 1e-3 } } }],
 *     "styles": { "V(/OUT)": { "color": "#0072B2", "width": 2, "dash": "dash" } },
 *     "x": { "min": 0, "max": 1e-3 },           // optional: the zoom
 *     "by": { "I(R1)": "claude-opus-5-5 (agent)" } // who added a signal, when it wasn't the person
 *   }
 *
 * Version 2 (D0464) adds `notation` (tick labels in SI prefixes or scientific
 * notation, per plot) and `measurements` (two-dot differences kept on the
 * plot, with who and when). A version 1 view reads as version 2 with neither.
 *
 * Version 3 (D0501, batch 30 e7) adds:
 * - `strips[].x`: each strip has its own x range (Ben: "can you make zoom and
 *   pan independent of each subwindow graph tile?"); the view's one `x` of
 *   version 2 moves into every strip;
 * - `sources`: what else the window imported (a run, a CSV, a capture, a plot
 *   file: kind and where, never the data), each with an optional time offset.
 *   A source's signals are named `<source id>:<trace>` (sourceSignal); the
 *   plot the view is kept with is the first source and its signals keep their
 *   own names;
 * - styles by kind of trace: `marker`, `markerSize` and `join` for samples,
 *   beside `color`, `width` and `dash`.
 * Version 4 (D0503, batch 30 e9) adds `computed`: computed traces, each a
 * short Python script on the plot's signals (plot-compute.ts), kept as the
 * script, never the samples; shown in strips as `computed:<id>`. Ops
 * `compute` and `uncompute`.
 * Version 5 (D0502) adds `anchors` (a shown net's stable anchor).
 * Version 6 (D0505, batch 31 f2, f4) adds:
 * - `aliases`: a short name a person or an agent gives a shown signal in this plot ("feedback" for /amp/FB), shown
 *   alone on its chip and legend with the full path on hover and in Export…'s headers. Op `alias`. Off by default.
 * - sources are files named by their path (D0505 §4): a file's `ref` is a knowledge base file id
 *   ("disk:workspace:projects/divider/divider/views/…/out.raw") or a folder file ("folder:…"); "run" sources (an id
 *   in the open cell) are still read, never written by the window. A `disk:design:` ref (the open cell's, before
 *   version 6) is rewritten against the cell the view is kept in when the window opens it (`kbRefOf`).
 * Version 7 (batch 58) adds `measurements[].tag`: where a person dragged its label to, css px from its usual place.
 * migratePlotView reads 1 to 6 as 7; views are written as version 7.
 *
 * Portable (D0019).
 */
import type { PlotData } from "./plot.ts";
import { applyComputeOp, checkComputed, checkComputeOp, type ComputedTrace, type ComputeOp, computedIdOf, computedKey } from "./plot-compute.ts";
import { followRenamedNets, traceAnchors } from "./signal-names.ts";

export const PLOT_VIEW_SCHEMA_VERSION = 7;

/** One end of a kept measurement: a data point of a trace (its own values, not a tick's). */
export interface PlotPoint {
  signal: string;
  x: number;
  y: number;
}

/**
 * A measurement kept on a plot (D0464; Ben: "Keep as measurement"): one dot,
 * or two and their difference, with the units, where the data came from
 * (a run, a capture, a file), who kept it and when, and an optional name.
 * Pinned on the plot and listed beside it; agents read it with the plot.
 */
export interface PlotMeasurement {
  id: string;
  name?: string;
  a: PlotPoint;
  b?: PlotPoint;
  /** b − a, when there are two. */
  dx?: number;
  dy?: number;
  xUnit?: string;
  yUnit?: string;
  /** The run, capture or file it was read off. */
  source?: string;
  /** Where its label was dragged to: css px right and down from its usual place, above the line's middle. */
  tag?: { x: number; y: number };
  /** Who kept it (actor label) and when (ISO). */
  by: string;
  at: string;
}

export type TickNotationView = "si" | "sci";

/** A deep copy (views are plain JSON; no structuredClone in portable code, D0019). */
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export type Dash = "solid" | "dash" | "dot" | "dashdot";
export const DASHES: Dash[] = ["solid", "dash", "dot", "dashdot"];
export type YScale = "linear" | "log";
/** How a sample is drawn (D0501): Ben, "for discrete, can offer what each point looks like (like dot, cross, etc)". */
export type Marker = "dot" | "cross" | "plus" | "square" | "triangle";
export const MARKERS: Marker[] = ["dot", "cross", "plus", "square", "triangle"];
/** What joins a samples trace's points (D0501): nothing (dots only, the default), straight lines, or steps. */
export type Join = "none" | "line" | "steps";
export const JOINS: Join[] = ["none", "line", "steps"];

export interface TraceStyle {
  /** CSS colour ("#0072B2"); default: the next of the plot's palette. */
  color?: string;
  /** Line width in CSS pixels (0.5–8, default 1.5). */
  width?: number;
  dash?: Dash;
  /** Draw a mark at every sample. */
  points?: boolean;
  /** Hidden traces keep their place in the strip (legend click). */
  visible?: boolean;
  /** Its y axis: traces of one unit and scale in a strip share an axis. */
  yScale?: YScale;
  /** Samples (D0501): the shape of each point, its size in CSS pixels (2–16), and what joins them. */
  marker?: Marker;
  markerSize?: number;
  join?: Join;
}

export interface PlotStrip {
  id: string;
  /** Signal names (trace names of the plot), top of the legend first. */
  signals: string[];
  /** Height relative to the other strips (default 1). */
  height?: number;
  /** Zoomed y ranges, by axis key (`${unit}|${yScale}`, see axisKey); missing: fit the data. */
  y?: Record<string, { min: number; max: number }>;
  /** Its own x range (D0501, version 3); missing: all of x. */
  x?: { min: number; max: number };
}

/** What a source is (D0501): a simulation run in the cell, or a file (a CSV, a scope capture, an ngspice raw file, a plot JSON). */
export type PlotSourceKind = "run" | "csv" | "capture" | "raw" | "plot";
export const PLOT_SOURCE_KINDS: PlotSourceKind[] = ["run", "csv", "capture", "raw", "plot"];

/**
 * A source imported into the window (D0501; Ben: "you don't technically open any csv, you're technically
 * importing from csv"). Kept in the view as where it is and what kind, never its data: a signal's data is read
 * when it is ticked.
 */
export interface PlotSource {
  /** Short, unique in the view; its signals are `<id>:<trace>`. */
  id: string;
  kind: PlotSourceKind;
  /** A run's uuid, or a file id ("disk:design:sims/rc/runs/…/out.raw", "disk:workspace:…/ch1.csv"). */
  ref: string;
  /** What the tree calls it ("scope-ch1.csv", "tran 04:31"). */
  label?: string;
  /** Which of a run's plots (AC: 0 magnitude, 1 phase). */
  plot?: number;
  /** Added to its x values (time offset, D0501: "line up edges" became this). */
  offset?: number;
  /** Who imported it, when not the person (actor label). */
  by?: string;
}

/** Where a newly added signal goes: the strip of its unit (default), a strip of its own, or the one strip. */
export type StripLayout = "unit" | "each" | "single";
export const STRIP_LAYOUTS: StripLayout[] = ["unit", "each", "single"];

export interface PlotView {
  schemaVersion: typeof PLOT_VIEW_SCHEMA_VERSION;
  /** Where new signals go. Kept for agents (the `layout` op); the window always forms strips by unit (D0501). */
  layout: StripLayout;
  strips: PlotStrip[];
  styles: Record<string, TraceStyle>;
  /** Sources imported besides the plot the view is kept with (D0501). */
  sources?: PlotSource[];
  /** The x range a new strip starts with (a `zoom` without a strip sets it and every strip's; D0501 review). Missing: all of x. */
  x?: { min: number; max: number };
  /** Who added a signal or last styled it, when not the person (actor label): shown as AI-made. */
  by?: Record<string, string>;
  /** Tick labels: SI prefixes (default) or scientific notation, for this plot (D0464). */
  notation?: TickNotationView;
  /** Measurements kept on the plot (D0464). */
  measurements?: PlotMeasurement[];
  /** Computed traces (D0503, version 4): Python on the plot's signals, kept as the script. */
  computed?: ComputedTrace[];
  /**
   * A shown net's stable anchor (D0502, version 5): its trace ("V(/IN)") → the net's first pin in id order
   * ("net:<part id>.<pin>", Q0012), so a view still finds the net after it is renamed (`viewFor` with `netNow`).
   */
  anchors?: Record<string, string>;
  /**
   * Aliases (D0505, version 6): a signal → a short name shown on its chip and legend in this plot only; the full path
   * is on hover and in Export…. Set by the person (double-click a chip) or an agent (`alias` op); none by default.
   */
  aliases?: Record<string, string>;
}

/** The longest alias kept (D0505). */
export const ALIAS_MAX = 40;

export type PlotOp =
  /** Add a computed trace, or change one by id (D0503); `keep`: a person keeps an agent's. Remove with `uncompute`. */
  | ComputeOp
  /** Show a signal: in `strip` (an id, or "new"), else where the layout puts it. */
  | { op: "add"; signal: string; strip?: string }
  | { op: "remove"; signal: string }
  /** Move a shown signal to another strip (or "new"), at `index` in its legend. */
  | { op: "move"; signal: string; strip: string; index?: number }
  | { op: "style"; signal: string; style: TraceStyle }
  /** A strip's height (relative) or its y zoom. */
  | { op: "strip"; strip: string; height?: number; y?: Record<string, { min: number; max: number }> | null }
  | { op: "removeStrip"; strip: string }
  /** Change where signals go and re-arrange the shown ones that way. */
  | { op: "layout"; layout: StripLayout }
  /** Zoom (D0501: per strip): with `strip`, that strip's x and y; without, `x` for every strip (null: all of it) and `y` null fits every strip. */
  | { op: "zoom"; x?: { min: number; max: number } | null; strip?: string; y?: Record<string, { min: number; max: number }> | null }
  /** A trace a − b (D0501: no longer a bar control). Drawn by the open Plot window, which computes it (view.plot). */
  | { op: "difference"; a: string; b: string; strip?: string }
  /** Import a source (D0501): a run (`ref` its id) or a file (`ref` its file id); its signals are `<id>:<trace>`. */
  | { op: "source.add"; source: Omit<PlotSource, "id" | "by"> & { id?: string } }
  /** Drop a source and everything shown of it. */
  | { op: "source.remove"; id: string }
  /** A source's x offset (time offset, D0501). */
  | { op: "source.offset"; id: string; offset: number }
  /** Nothing shown. */
  | { op: "clear" }
  /** A signal's alias in this plot (D0505); null or "" clears it. */
  | { op: "alias"; signal: string; alias: string | null }
  /** Tick labels in SI prefixes or scientific notation (D0464). */
  | { op: "notation"; notation: TickNotationView }
  /** Keep a measurement (D0464); `by` and `at` are filled in if missing. */
  | { op: "measure"; measurement: Omit<PlotMeasurement, "by" | "at"> & { by?: string; at?: string } }
  /** Drop a kept measurement. */
  | { op: "unmeasure"; id: string };

/** A trace's y axis within a strip: one per unit and scale. */
export const axisKey = (unit: string | undefined, yScale: YScale | undefined) => `${unit ?? ""}|${yScale ?? "linear"}`;

const unitOf = (plot: Pick<PlotData, "traces">, signal: string) => plot.traces.find((t) => t.name === signal)?.unit;

/** At most this many signals in a default view (a "save all" run can have hundreds). */
export const DEFAULT_SHOWN = 8;

/** The view of a plot that has none: up to DEFAULT_SHOWN traces (named-net voltages first), a strip per unit. */
export function defaultView(plot: Pick<PlotData, "traces">, layout: StripLayout = "unit"): PlotView {
  const rank = (n: string) => (/^V\((\/|[^N])/.test(n) && !/^V\(Net-/.test(n) ? 0 : n.startsWith("V(") ? 1 : 2);
  const names = plot.traces.length <= DEFAULT_SHOWN ? plot.traces.map((t) => t.name) : [...plot.traces].map((t, i) => ({ n: t.name, i })).sort((a, b) => rank(a.n) - rank(b.n) || a.i - b.i).slice(0, DEFAULT_SHOWN).sort((a, b) => a.i - b.i).map((x) => x.n);
  return applyPlotOps({ schemaVersion: PLOT_VIEW_SCHEMA_VERSION, layout, strips: [], styles: {} }, names.map((signal) => ({ op: "add", signal })), plot);
}

const nextId = (v: PlotView) => {
  let i = v.strips.length + 1;
  while (v.strips.some((s) => s.id === `s${i}`)) i++;
  return `s${i}`;
};

/** Where `add` puts a signal under the view's layout: an existing strip id, or undefined for a new one. */
export function stripFor(view: PlotView, plot: Pick<PlotData, "traces">, signal: string): string | undefined {
  if (view.layout === "single") return view.strips[0]?.id;
  if (view.layout === "each") return undefined;
  // A computed trace's unit is its own (D0503).
  const u = (s: string) => (computedIdOf(s) !== undefined ? view.computed?.find((c) => c.id === computedIdOf(s))?.unit : unitOf(plot, s)) ?? "";
  const unit = u(signal);
  return view.strips.find((s) => s.signals.length && u(s.signals[0]!) === unit)?.id;
}

/** The strip a signal is shown in. */
export const stripOf = (view: PlotView, signal: string) => view.strips.find((s) => s.signals.includes(signal));

/** A source's signal as the view names it (D0501): `<source id>:<trace>`. */
export const sourceSignal = (id: string, trace: string) => `${id}:${trace}`;

/** The source a signal comes from (undefined: the plot's own) and its trace name there. */
export function signalSource(view: Pick<PlotView, "sources">, signal: string): { source?: PlotSource; trace: string } {
  const i = signal.indexOf(":");
  if (i > 0) {
    const source = view.sources?.find((s) => s.id === signal.slice(0, i));
    if (source) return { source, trace: signal.slice(i + 1) };
  }
  return { trace: signal };
}

/** The name of the difference trace a − b (D0501's `difference` op; the Plot window computes it). */
export const differenceName = (a: string, b: string) => `${a} − ${b}`;

/**
 * A source id from its label: letters, digits, . _ - only, at most 40 (cleanSource's limit, the "-2" suffix
 * included), unique in the view, and never the start of one of the plot's own trace names (`<id>:…` would read
 * as the source's signal).
 */
export function sourceIdFor(view: Pick<PlotView, "sources">, label: string, traces: { name: string }[] = []): string {
  const base = label.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "source";
  const taken = (id: string) => !!view.sources?.some((s) => s.id === id) || traces.some((t) => t.name.startsWith(`${id}:`));
  let id = base;
  for (let i = 2; taken(id); i++) {
    const suffix = `-${i}`;
    id = `${base.slice(0, 40 - suffix.length)}${suffix}`;
  }
  return id;
}

/** Every shown signal, in order. */
export const shownSignals = (view: PlotView) => view.strips.flatMap((s) => s.signals);

const finite = (r: unknown): r is { min: number; max: number } => !!r && typeof r === "object" && Number.isFinite((r as { min: number }).min) && Number.isFinite((r as { max: number }).max) && (r as { min: number }).min < (r as { max: number }).max;

/**
 * Apply ops to a view, returning a new one (the input isn't changed). Unknown
 * signals and strips throw with a plain message (agents see it); `by` labels
 * signals that an agent added or styled. `person`: who keeps a computed trace
 * the person makes or keeps (D0503; their handle).
 */
export function applyPlotOps(view: PlotView, ops: PlotOp[], plot: Pick<PlotData, "traces">, by?: string, person?: string): PlotView {
  let v: PlotView = clone(view);
  const known = (s: string) => {
    // A computed trace is known while the view has it (D0503).
    const cid = computedIdOf(s);
    if (cid !== undefined) {
      if (!v.computed?.some((c) => c.id === cid)) throw new Error(`No computed trace "${cid}" in this plot${v.computed?.length ? ` (it has ${v.computed.map((c) => `${c.id} "${c.name}"`).join(", ")})` : ""}`);
      return;
    }
    // A source's signal is known once its source is (its data is read when it's shown, D0501).
    if (signalSource(v, s).source) return;
    if (!plot.traces.some((t) => t.name === s)) throw new Error(`No signal "${s}" in this plot${plot.traces.length ? ` (it has ${plot.traces.slice(0, 6).map((t) => t.name).join(", ")}${plot.traces.length > 6 ? ", …" : ""})` : ""}`);
  };
  const strip = (id: string) => {
    const s = v.strips.find((x) => x.id === id);
    if (!s) throw new Error(`No strip "${id}" (strips: ${v.strips.map((x) => x.id).join(", ") || "none"})`);
    return s;
  };
  const mark = (signal: string) => {
    if (by) v.by = { ...v.by, [signal]: by };
    else if (v.by?.[signal]) {
      const { [signal]: _, ...rest } = v.by;
      if (Object.keys(rest).length) v.by = rest;
      else delete v.by;
    }
  };
  const take = (signal: string) => {
    for (const s of v.strips) s.signals = s.signals.filter((x) => x !== signal);
  };
  const dropEmpty = () => {
    v.strips = v.strips.filter((s) => s.signals.length);
  };
  const place = (signal: string, target: string | undefined, index?: number) => {
    let s = target && target !== "new" ? strip(target) : undefined;
    if (!s) {
      // A new strip starts at the view's x, when one was set (D0501 review: `[zoom x, add]` keeps the zoom).
      s = { id: nextId(v), signals: [], ...(v.x ? { x: { ...v.x } } : {}) };
      v.strips.push(s);
    }
    const at = index === undefined ? s.signals.length : Math.max(0, Math.min(s.signals.length, Math.floor(index)));
    s.signals.splice(at, 0, signal);
  };
  for (const o of ops) {
    switch (o.op) {
      case "add": {
        known(o.signal);
        if (stripOf(v, o.signal)) {
          if (o.strip === undefined) break;
          take(o.signal);
        }
        place(o.signal, o.strip ?? stripFor(v, plot, o.signal));
        dropEmpty();
        mark(o.signal);
        break;
      }
      case "remove": {
        // A computed trace by its name as well as its id (D0505: an agent removing one it just added in a window).
        const cid = computedIdOf(o.signal);
        const c = cid !== undefined ? v.computed?.find((x) => x.id === cid) ?? v.computed?.find((x) => x.name === cid) : undefined;
        const sig = c ? computedKey(c.id) : o.signal;
        take(sig);
        dropEmpty();
        if (v.by?.[sig]) {
          const { [sig]: _, ...rest } = v.by;
          if (Object.keys(rest).length) v.by = rest;
          else delete v.by;
        }
        break;
      }
      case "move": {
        known(o.signal);
        if (o.strip !== "new") strip(o.strip);
        take(o.signal);
        place(o.signal, o.strip, o.index);
        dropEmpty();
        break;
      }
      case "style": {
        known(o.signal);
        v.styles[o.signal] = cleanStyle({ ...v.styles[o.signal], ...o.style });
        if (by) mark(o.signal);
        break;
      }
      case "strip": {
        const s = strip(o.strip);
        if (o.height !== undefined) s.height = Math.max(0.2, Math.min(10, Number(o.height) || 1));
        if (o.y === null) delete s.y;
        else if (o.y) s.y = Object.fromEntries(Object.entries(o.y).filter(([, r]) => finite(r)));
        break;
      }
      case "removeStrip":
        strip(o.strip);
        v.strips = v.strips.filter((s) => s.id !== o.strip);
        break;
      case "layout": {
        if (!STRIP_LAYOUTS.includes(o.layout)) throw new Error(`layout is ${STRIP_LAYOUTS.join(", ")}`);
        const shown = shownSignals(v);
        v = { ...v, layout: o.layout, strips: [] };
        for (const s of shown) place(s, stripFor(v, plot, s));
        break;
      }
      case "zoom": {
        if (o.x !== undefined && o.x !== null && !finite(o.x)) throw new Error("zoom x needs min < max");
        // Each strip has its own x (D0501): with a strip, only its; without, every strip's and the view's (new strips start there).
        const targets = o.strip !== undefined ? [strip(o.strip)] : v.strips;
        if (o.strip === undefined) {
          if (o.x === null) delete v.x;
          else if (o.x !== undefined) v.x = { min: o.x.min, max: o.x.max };
        }
        for (const s of targets) {
          if (o.x === null) delete s.x;
          else if (o.x !== undefined) s.x = { min: o.x.min, max: o.x.max };
        }
        if (o.strip !== undefined) {
          const s = targets[0]!;
          if (o.y === null) delete s.y;
          else if (o.y) s.y = Object.fromEntries(Object.entries(o.y).filter(([, r]) => finite(r)));
        } else if (o.y === null) for (const s of v.strips) delete s.y;
        break;
      }
      case "difference": {
        known(o.a);
        known(o.b);
        const name = differenceName(o.a, o.b);
        if (!plot.traces.some((t) => t.name === name)) throw new Error(`The difference ${name} is computed by the open Plot window: send it to the window (view.plot, arrange_plot with its title)`);
        if (!stripOf(v, name)) place(name, o.strip ?? stripFor(v, plot, name));
        dropEmpty();
        mark(name);
        break;
      }
      case "source.add": {
        const src = cleanSource({ ...o.source, id: o.source.id && !v.sources?.some((s) => s.id === o.source.id) ? o.source.id : sourceIdFor(v, o.source.label ?? o.source.ref.split(/[/:]/).pop() ?? "", plot.traces) });
        // The same run or file twice is one source.
        if (v.sources?.some((s) => s.kind === src.kind && s.ref === src.ref && (s.plot ?? 0) === (src.plot ?? 0))) break;
        v.sources = [...(v.sources ?? []), { ...src, ...(by ? { by } : {}) }];
        break;
      }
      case "source.remove": {
        if (!v.sources?.some((s) => s.id === o.id)) throw new Error(`No source "${o.id}" (sources: ${v.sources?.map((s) => s.id).join(", ") || "none"})`);
        const gone = (sig: string) => sig.startsWith(`${o.id}:`);
        for (const s of v.strips) s.signals = s.signals.filter((x) => !gone(x));
        dropEmpty();
        v.styles = Object.fromEntries(Object.entries(v.styles).filter(([k]) => !gone(k)));
        if (v.by) {
          v.by = Object.fromEntries(Object.entries(v.by).filter(([k]) => !gone(k)));
          if (!Object.keys(v.by).length) delete v.by;
        }
        if (v.aliases) {
          v.aliases = Object.fromEntries(Object.entries(v.aliases).filter(([k]) => !gone(k)));
          if (!Object.keys(v.aliases).length) delete v.aliases;
        }
        if (v.measurements) {
          v.measurements = v.measurements.filter((m) => !gone(m.a.signal) && !(m.b && gone(m.b.signal)));
          if (!v.measurements.length) delete v.measurements;
        }
        v.sources = v.sources.filter((s) => s.id !== o.id);
        if (!v.sources.length) delete v.sources;
        break;
      }
      case "source.offset": {
        const src = v.sources?.find((s) => s.id === o.id);
        if (!src) throw new Error(`No source "${o.id}" (sources: ${v.sources?.map((s) => s.id).join(", ") || "none"})`);
        if (!Number.isFinite(o.offset)) throw new Error("offset must be a number");
        if (o.offset) src.offset = o.offset;
        else delete src.offset;
        break;
      }
      case "clear":
        v.strips = [];
        delete v.by;
        break;
      case "alias": {
        known(o.signal);
        const text = typeof o.alias === "string" ? o.alias.replace(/\s+/g, " ").trim().slice(0, ALIAS_MAX) : "";
        const { [o.signal]: _, ...rest } = v.aliases ?? {};
        if (text) v.aliases = { ...rest, [o.signal]: text };
        else if (Object.keys(rest).length) v.aliases = rest;
        else delete v.aliases;
        if (by) mark(o.signal);
        break;
      }
      case "notation":
        if (o.notation === "sci") v.notation = "sci";
        else delete v.notation;
        break;
      case "measure": {
        const m = o.measurement;
        const kept = cleanMeasurement({ ...(m.tag === undefined ? { tag: v.measurements?.find((x) => x.id === m.id)?.tag } : {}), ...m, by: m.by ?? by ?? "unknown", at: m.at ?? new Date().toISOString() });
        known(kept.a.signal);
        if (kept.b) known(kept.b.signal);
        v.measurements = [...(v.measurements ?? []).filter((x) => x.id !== kept.id), kept].slice(-200);
        break;
      }
      case "compute": {
        const had = new Set((v.computed ?? []).map((c) => c.id));
        const r = applyComputeOp(v.computed ?? [], o, by, person ?? "you");
        v.computed = r.computed;
        const key = computedKey(r.trace!.id);
        // A new computed trace is shown; `strip` moves it.
        if (!had.has(r.trace!.id) || o.strip !== undefined) {
          take(key);
          place(key, o.strip ?? stripFor(v, plot, key));
          dropEmpty();
        }
        if (by && (o.code !== undefined || !had.has(r.trace!.id))) mark(key);
        else if (o.keep && v.by?.[key]) {
          const { [key]: _, ...rest } = v.by;
          if (Object.keys(rest).length) v.by = rest;
          else delete v.by;
        }
        break;
      }
      case "uncompute": {
        const r = applyComputeOp(v.computed ?? [], o, by, person ?? "you");
        v.computed = r.computed;
        if (!v.computed.length) delete v.computed;
        const key = computedKey(r.removed!);
        take(key);
        dropEmpty();
        delete v.styles[key];
        if (v.by?.[key]) {
          const { [key]: _, ...rest } = v.by;
          if (Object.keys(rest).length) v.by = rest;
          else delete v.by;
        }
        if (v.measurements) {
          v.measurements = v.measurements.filter((m) => m.a.signal !== key && m.b?.signal !== key);
          if (!v.measurements.length) delete v.measurements;
        }
        break;
      }
      case "unmeasure":
        v.measurements = (v.measurements ?? []).filter((x) => x.id !== o.id);
        if (!v.measurements.length) delete v.measurements;
        break;
      default:
        throw new Error(`Unknown plot op ${JSON.stringify((o as { op?: unknown }).op)}`);
    }
  }
  return v;
}

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const NAMED = /^[a-z]{3,20}$/i;

function cleanStyle(s: TraceStyle): TraceStyle {
  const out: TraceStyle = {};
  if (s.color !== undefined) {
    const c = String(s.color).trim();
    if (!HEX.test(c) && !NAMED.test(c)) throw new Error(`colour must be #rrggbb or a CSS colour name (got ${c})`);
    out.color = c;
  }
  if (s.width !== undefined) out.width = Math.max(0.5, Math.min(8, Number(s.width) || 1.5));
  if (s.dash !== undefined) {
    if (!DASHES.includes(s.dash)) throw new Error(`dash is ${DASHES.join(", ")}`);
    out.dash = s.dash;
  }
  if (s.points !== undefined) out.points = !!s.points;
  if (s.visible !== undefined) out.visible = !!s.visible;
  if (s.yScale !== undefined) {
    if (s.yScale !== "linear" && s.yScale !== "log") throw new Error("yScale is linear or log");
    out.yScale = s.yScale;
  }
  if (s.marker !== undefined) {
    if (!MARKERS.includes(s.marker)) throw new Error(`marker is ${MARKERS.join(", ")}`);
    out.marker = s.marker;
  }
  if (s.markerSize !== undefined) out.markerSize = Math.max(2, Math.min(16, Number(s.markerSize) || 5));
  if (s.join !== undefined) {
    if (!JOINS.includes(s.join)) throw new Error(`join is ${JOINS.join(", ")}`);
    out.join = s.join;
  }
  return out;
}

/** Check a source (from the window, a file or an agent); throws a plain message. */
export function cleanSource(raw: unknown): PlotSource {
  const r = raw as Partial<PlotSource> | null;
  if (!r || typeof r !== "object") throw new Error("A source must be an object");
  if (!PLOT_SOURCE_KINDS.includes(r.kind as PlotSourceKind)) throw new Error(`A source's kind is ${PLOT_SOURCE_KINDS.join(", ")}`);
  if (typeof r.ref !== "string" || !r.ref.trim()) throw new Error("A source needs ref: a run id or a file id");
  const id = typeof r.id === "string" && /^[\w.-]{1,40}$/.test(r.id) ? r.id : undefined;
  if (!id) throw new Error("A source needs an id (letters, digits, . _ -)");
  const label = typeof r.label === "string" && r.label.trim() ? r.label.trim().slice(0, 120) : undefined;
  const by = typeof r.by === "string" && r.by.trim() ? r.by.trim().slice(0, 120) : undefined;
  return {
    id, kind: r.kind as PlotSourceKind, ref: r.ref.trim().slice(0, 600),
    ...(label ? { label } : {}),
    ...(Number.isInteger(r.plot) && r.plot! > 0 ? { plot: r.plot! } : {}),
    ...(Number.isFinite(r.offset) && r.offset ? { offset: r.offset! } : {}),
    ...(by ? { by } : {}),
  };
}

/** Check plot ops from an untrusted client (agent, script): shapes only; signals are checked when applied. */
export function checkPlotOps(raw: unknown): PlotOp[] {
  if (!Array.isArray(raw) || !raw.length) throw new Error("ops must be a non-empty list of plot ops");
  if (raw.length > 500) throw new Error("At most 500 plot ops at once");
  return raw.map((o, i) => {
    const r = o as Record<string, unknown> | null;
    if (!r || typeof r !== "object" || typeof r["op"] !== "string") throw new Error(`ops[${i}] needs an op`);
    const str = (k: string, need = true) => {
      const v = r[k];
      if (v === undefined && !need) return undefined;
      if (typeof v !== "string" || !v) throw new Error(`ops[${i}] (${String(r["op"])}) needs ${k}`);
      return v.slice(0, 300);
    };
    switch (r["op"]) {
      case "add":
        return { op: "add", signal: str("signal")!, ...(r["strip"] !== undefined ? { strip: str("strip")! } : {}) };
      case "remove":
        return { op: "remove", signal: str("signal")! };
      case "move":
        return { op: "move", signal: str("signal")!, strip: str("strip")!, ...(typeof r["index"] === "number" ? { index: r["index"] } : {}) };
      case "style":
        if (!r["style"] || typeof r["style"] !== "object") throw new Error(`ops[${i}] (style) needs style`);
        return { op: "style", signal: str("signal")!, style: cleanStyle(r["style"] as TraceStyle) };
      case "strip":
        return { op: "strip", strip: str("strip")!, ...(typeof r["height"] === "number" ? { height: r["height"] } : {}), ...(r["y"] !== undefined ? { y: r["y"] as never } : {}) };
      case "removeStrip":
        return { op: "removeStrip", strip: str("strip")! };
      case "layout":
        if (!STRIP_LAYOUTS.includes(r["layout"] as StripLayout)) throw new Error(`ops[${i}] (layout): layout is ${STRIP_LAYOUTS.join(", ")}`);
        return { op: "layout", layout: r["layout"] as StripLayout };
      case "zoom":
        return { op: "zoom", ...(r["x"] !== undefined ? { x: r["x"] as never } : {}), ...(r["strip"] !== undefined ? { strip: str("strip")! } : {}), ...(r["y"] !== undefined ? { y: r["y"] as never } : {}) };
      case "clear":
        return { op: "clear" };
      case "alias":
        if (r["alias"] !== null && r["alias"] !== undefined && typeof r["alias"] !== "string") throw new Error(`ops[${i}] (alias): alias is text, or null to clear it`);
        return { op: "alias", signal: str("signal")!, alias: typeof r["alias"] === "string" ? r["alias"].slice(0, 200) : null };
      case "notation":
        if (r["notation"] !== "si" && r["notation"] !== "sci") throw new Error(`ops[${i}] (notation): notation is si or sci`);
        return { op: "notation", notation: r["notation"] };
      case "measure":
        if (!r["measurement"] || typeof r["measurement"] !== "object") throw new Error(`ops[${i}] (measure) needs measurement`);
        return { op: "measure", measurement: r["measurement"] as never };
      case "unmeasure":
        return { op: "unmeasure", id: str("id")! };
      case "compute":
      case "uncompute":
        return checkComputeOp(r, i);
      case "difference":
        return { op: "difference", a: str("a")!, b: str("b")!, ...(r["strip"] !== undefined ? { strip: str("strip")! } : {}) };
      case "source.add": {
        const s = r["source"] as Record<string, unknown> | undefined;
        if (!s || typeof s !== "object") throw new Error(`ops[${i}] (source.add) needs source: { kind, ref, label? }`);
        // Checked as a whole source, with a stand-in id when it has none (applyPlotOps picks one).
        const c = cleanSource({ ...s, id: typeof s["id"] === "string" ? s["id"] : "x" });
        const { id: _, by: __, ...rest } = c;
        return { op: "source.add", source: { ...rest, ...(typeof s["id"] === "string" ? { id: c.id } : {}) } };
      }
      case "source.remove":
        return { op: "source.remove", id: str("id")! };
      case "source.offset":
        if (typeof r["offset"] !== "number" || !Number.isFinite(r["offset"])) throw new Error(`ops[${i}] (source.offset) needs offset: a number`);
        return { op: "source.offset", id: str("id")!, offset: r["offset"] };
      default:
        throw new Error(`ops[${i}]: unknown op "${String(r["op"])}" (add, remove, move, style, strip, removeStrip, layout, zoom, clear, alias, notation, measure, unmeasure, difference, source.add, source.remove, source.offset, compute, uncompute)`);
    }
  });
}

/** Validate a stored view (from a file, a run, an agent); older versions are migrated, unknown fields dropped. Throws a plain message. */
export function checkPlotView(raw: unknown): PlotView {
  const o = migratePlotView(raw) as (Omit<Partial<PlotView>, "schemaVersion"> & { schemaVersion?: number }) | null;
  if (!o || typeof o !== "object") throw new Error("A plot view must be an object");
  if (o.schemaVersion !== PLOT_VIEW_SCHEMA_VERSION) throw new Error(`Plot view schemaVersion ${String(o.schemaVersion)} isn't supported (this Zhinü reads 1 to ${PLOT_VIEW_SCHEMA_VERSION})`);
  const layout = STRIP_LAYOUTS.includes(o.layout as StripLayout) ? (o.layout as StripLayout) : "unit";
  const strips = (Array.isArray(o.strips) ? o.strips : []).map((s, i) => {
    const signals = Array.isArray(s?.signals) ? s.signals.filter((x): x is string => typeof x === "string") : [];
    const y = s?.y && typeof s.y === "object" ? Object.fromEntries(Object.entries(s.y).filter(([, r]) => finite(r))) : undefined;
    return { id: typeof s?.id === "string" && s.id ? s.id : `s${i + 1}`, signals, ...(typeof s?.height === "number" ? { height: s.height } : {}), ...(y && Object.keys(y).length ? { y } : {}), ...(finite(s?.x) ? { x: { min: s.x.min, max: s.x.max } } : {}) };
  });
  const styles: Record<string, TraceStyle> = {};
  for (const [k, s] of Object.entries(o.styles && typeof o.styles === "object" ? o.styles : {})) {
    try {
      styles[k] = cleanStyle(s);
    } catch {
      // A bad style is dropped, not the whole view.
    }
  }
  const by = o.by && typeof o.by === "object" ? Object.fromEntries(Object.entries(o.by).filter(([, v]) => typeof v === "string")) : undefined;
  const measurements = (Array.isArray(o.measurements) ? o.measurements : []).flatMap((m) => {
    try {
      return [cleanMeasurement(m)];
    } catch {
      return [];
    }
  });
  const aliases = o.aliases && typeof o.aliases === "object" ? Object.fromEntries(Object.entries(o.aliases).filter(([, a]) => typeof a === "string" && a.trim()).map(([k, a]) => [k, (a as string).trim().slice(0, ALIAS_MAX)]).slice(0, 2000)) : undefined;
  const anchors = o.anchors && typeof o.anchors === "object" ? Object.fromEntries(Object.entries(o.anchors).filter(([k, v]) => typeof v === "string" && /^[VI]\(/.test(k)).slice(0, 2000)) : undefined;
  const sources: PlotSource[] = [];
  for (const s of Array.isArray(o.sources) ? o.sources : []) {
    try {
      const c = cleanSource(s);
      if (!sources.some((x) => x.id === c.id)) sources.push(c);
    } catch {
      // A bad source is dropped, not the whole view.
    }
  }
  const computed: ComputedTrace[] = [];
  for (const c of Array.isArray(o.computed) ? o.computed : []) {
    try {
      const x = checkComputed(c);
      if (!computed.some((y) => y.id === x.id)) computed.push(x);
    } catch {
      // A bad computed trace is dropped, not the whole view.
    }
  }
  return {
    schemaVersion: PLOT_VIEW_SCHEMA_VERSION, layout, strips, styles,
    ...(sources.length ? { sources } : {}),
    ...(computed.length ? { computed } : {}),
    ...(finite(o.x) ? { x: { min: o.x.min, max: o.x.max } } : {}),
    ...(by && Object.keys(by).length ? { by } : {}),
    ...(o.notation === "sci" ? { notation: "sci" as const } : {}),
    ...(measurements.length ? { measurements } : {}),
    ...(anchors && Object.keys(anchors).length ? { anchors } : {}),
    ...(aliases && Object.keys(aliases).length ? { aliases } : {}),
  };
}

/**
 * One version step each, in order; a later version adds its step here (batch 30: C's v4, N's v5 chain on).
 * Each takes the view of version n − 1 (or 0: none given) and returns version n.
 */
const PLOT_VIEW_MIGRATIONS: Record<number, (o: Record<string, unknown>) => Record<string, unknown>> = {
  // Version 1 (D0123) → 2 (D0464): nothing to add, the new fields are optional.
  2: (o) => ({ ...o, schemaVersion: 2 }),
  // Version 2 → 3 (D0501): the view's one x range goes to every strip (each has its own now) and stays as the x new strips start with; no sources.
  3: (o) => {
    const { x } = o as { x?: unknown };
    const strips = Array.isArray(o["strips"]) ? (o["strips"] as unknown[]).map((s) => (s && typeof s === "object" && finite(x) && !finite((s as { x?: unknown }).x) ? { ...s, x } : s)) : o["strips"];
    return { ...o, ...(strips !== undefined ? { strips } : {}), schemaVersion: 3 };
  },
  // Version 3 → 4 (D0503): computed traces are new and optional; nothing to add.
  4: (o) => ({ ...o, schemaVersion: 4 }),
  // Version 4 → 5 (D0502): stored names stay as the run wrote them (V(/IN)); people see them as V(IN) / IN / /IN,
  // made when shown. The new `anchors` are optional: filled the next time the window saves the view.
  5: (o) => ({ ...o, schemaVersion: 5 }),
  // Version 5 → 6 (D0505): aliases are new and optional; sources keep their refs (a `disk:design:` one is rewritten
  // against the cell the view is kept in by the window that opens it, `kbRefOf`, since only it knows where that is).
  6: (o) => ({ ...o, schemaVersion: 6 }),
  // 7: a measurement's label can have a place of its own.
  7: (o) => ({ ...o, schemaVersion: 7 }),
};

/** An older view as the current version (D0013): 1 (D0123) → 2 (D0464) → 3 (D0501) → 4 (D0503) → 5 (D0502) → 6 (D0505). A newer or unknown one is returned as it is. */
export function migratePlotView(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return raw;
  let o = raw as Record<string, unknown>;
  let v = o["schemaVersion"] === undefined ? 1 : (o["schemaVersion"] as number);
  if (!Number.isInteger(v) || v < 1) return raw;
  while (v < PLOT_VIEW_SCHEMA_VERSION && PLOT_VIEW_MIGRATIONS[v + 1]) o = PLOT_VIEW_MIGRATIONS[++v]!(o);
  return o;
}

const pointOf = (p: unknown, what: string): PlotPoint => {
  const r = p as Partial<PlotPoint> | null;
  if (!r || typeof r.signal !== "string" || !Number.isFinite(r.x) || !Number.isFinite(r.y)) throw new Error(`${what} needs signal, x and y`);
  return { signal: r.signal.slice(0, 300), x: r.x!, y: r.y! };
};

/** Check a measurement (from the tab, a file or an agent). */
export function cleanMeasurement(raw: unknown): PlotMeasurement {
  const m = raw as Partial<PlotMeasurement> | null;
  if (!m || typeof m !== "object") throw new Error("A measurement must be an object");
  const a = pointOf(m.a, "measurement a");
  const b = m.b !== undefined ? pointOf(m.b, "measurement b") : undefined;
  const id = typeof m.id === "string" && /^[\w.-]{1,40}$/.test(m.id) ? m.id : undefined;
  if (!id) throw new Error("A measurement needs an id (letters, digits, . _ -)");
  const str = (v: unknown, n: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : undefined);
  const px = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.round(Math.max(-4000, Math.min(4000, v))) : 0), tag = m.tag && typeof m.tag === "object" ? { x: px(m.tag.x), y: px(m.tag.y) } : undefined;
  const name = str(m.name, 120), xUnit = str(m.xUnit, 20), yUnit = str(m.yUnit, 20), source = str(m.source, 400);
  return {
    id, ...(name ? { name } : {}), a, ...(b ? { b, dx: b.x - a.x, dy: b.y - a.y } : {}),
    ...(xUnit ? { xUnit } : {}), ...(yUnit ? { yUnit } : {}), ...(source ? { source } : {}), ...(tag && (tag.x || tag.y) ? { tag } : {}),
    by: str(m.by, 120) ?? "unknown", at: str(m.at, 40) ?? new Date(0).toISOString(),
  };
}

/** A view fitted to a plot: signals the plot doesn't have are dropped (e.g. a re-run without save all). */
/** A view with signals renamed (old → new): in its strips, styles, who added them, its anchors and measurements. */
export function renameSignals(view: PlotView, moved: Record<string, string>): PlotView {
  const to = (n: string) => moved[n] ?? n;
  const base = (n: string) => n.replace(/ .*$/, "");
  const keys = <T>(r: Record<string, T> | undefined) => (r ? Object.fromEntries(Object.entries(r).map(([k, x]) => [to(k), x])) : undefined);
  // Anchors are kept by the net's trace ("V(/IN)"), its variants (" dB") share it.
  const baseTo = new Map(Object.entries(moved).map(([o, n]) => [base(o), base(n)]));
  const anchors = Object.fromEntries(Object.entries(view.anchors ?? {}).map(([k, a]) => [baseTo.get(k) ?? k, a]));
  const by = keys(view.by);
  const aliases = keys(view.aliases);
  return {
    ...view,
    ...(aliases ? { aliases } : {}),
    // A signal shown once: a target already in the view isn't added twice.
    strips: view.strips.map((s) => ({ ...s, signals: s.signals.map(to) })).map((s, i, all) => ({ ...s, signals: s.signals.filter((x, k) => s.signals.indexOf(x) === k && !all.slice(0, i).some((o) => o.signals.includes(x))) })).filter((s) => s.signals.length),
    styles: keys(view.styles)!,
    ...(by ? { by } : {}),
    ...(view.measurements ? { measurements: view.measurements.map((m) => ({ ...m, a: { ...m.a, signal: to(m.a.signal) }, ...(m.b ? { b: { ...m.b, signal: to(m.b.signal) } } : {}) })) } : {}),
    ...(Object.keys(anchors).length ? { anchors } : {}),
  };
}

/** The anchors (D0502) for the nets a view shows, from the design (`netAnchor`), kept beside the ones it had. */
export function withAnchors(view: PlotView, anchorOf: (net: string) => string | undefined): PlotView {
  const anchors = { ...(view.anchors ?? {}), ...traceAnchors(view.strips.flatMap((s) => s.signals), anchorOf) };
  return Object.keys(anchors).length ? { ...view, anchors } : view;
}

export function viewFor(plot: Pick<PlotData, "traces"> & { view?: PlotView }, opts: { netNow?: (anchor: string) => string | undefined } = {}): PlotView {
  if (!plot.view) return defaultView(plot);
  const has = new Set(plot.traces.map((t) => t.name));
  let v = clone(plot.view);
  // A renamed net (D0502): a kept V(/IN) the data lacks follows its anchor to the data's V(/VIN).
  if (opts.netNow && v.anchors) {
    const shown = new Set(v.strips.flatMap((s) => s.signals));
    // A rename onto a signal the view already shows (IN renamed to X while V(/X) is shown) leaves the old one to drop.
    const moved = Object.fromEntries(Object.entries(followRenamedNets([...shown], has, v.anchors, opts.netNow)).filter(([, to], i, all) => !shown.has(to) && all.findIndex(([, t]) => t === to) === i));
    if (Object.keys(moved).length) v = renameSignals(v, moved);
  }
  // A source's signals stay (their data is read by the window, D0501); so do computed traces the view has (D0503).
  const computedIds = new Set((v.computed ?? []).map((c) => c.id));
  for (const s of v.strips) s.signals = s.signals.filter((x) => has.has(x) || !!signalSource(v, x).source || computedIds.has(computedIdOf(x) ?? "\0"));
  v.strips = v.strips.filter((s) => s.signals.length);
  return v;
}

/** `viewFor`, but a plot with no view of its own starts with `show` (net names or signals, as a setup's outputs name them), a strip each. */
export function firstView(plot: Pick<PlotData, "traces"> & { view?: PlotView }, show: readonly string[] | undefined, opts: Parameters<typeof viewFor>[1] = {}): PlotView {
  if (plot.view || !show?.length) return viewFor(plot, opts);
  const bare = (n: string) => n.replace(/^V\((.*)\)$/i, "$1").replace(/^\//, "").toLowerCase();
  const names = [...new Set(show.flatMap((s) => plot.traces.find((t) => t.name === s)?.name ?? plot.traces.find((t) => bare(t.name) === bare(s))?.name ?? []))];
  if (!names.length) return viewFor(plot, opts);
  return applyPlotOps({ schemaVersion: PLOT_VIEW_SCHEMA_VERSION, layout: "unit", strips: [], styles: {} }, names.map((signal) => ({ op: "add", signal, strip: "new" })), plot);
}

// ---------- Mouse bindings (preferences, D0035) ----------

/**
 * What a wheel or drag does in the Plot tab. "zoom", "pan" and "box" follow the
 * tab's lock buttons (X, Y or both); the others are fixed to their axis.
 */
export type PlotGestureAction = "zoom" | "zoomX" | "zoomY" | "zoomXY" | "pan" | "panX" | "panY" | "panXY" | "box" | "boxX" | "boxY" | "boxXY" | "none";
export const PLOT_GESTURE_ACTIONS: PlotGestureAction[] = ["zoom", "zoomX", "zoomY", "zoomXY", "pan", "panX", "panY", "panXY", "box", "boxX", "boxY", "boxXY", "none"];
export type PlotGesture = "wheel" | "ctrlWheel" | "shiftWheel" | "altWheel" | "leftDrag" | "shiftLeftDrag" | "ctrlLeftDrag" | "rightDrag" | "middleDrag";
export const PLOT_GESTURES: Record<PlotGesture, string> = {
  wheel: "Wheel",
  ctrlWheel: "Ctrl+wheel",
  shiftWheel: "Shift+wheel",
  altWheel: "Alt+wheel",
  leftDrag: "Drag",
  shiftLeftDrag: "Shift+drag",
  ctrlLeftDrag: "Ctrl+drag",
  rightDrag: "Right-drag",
  middleDrag: "Middle-drag",
};
export type PlotMouse = Partial<Record<PlotGesture, PlotGestureAction>>;
export type PlotLock = "x" | "y" | "xy";

/**
 * Defaults (D0531, amending D0501, D0464 and D0123). Right-drag pans and a drag draws the zoom box, as right-drag pans in
 * the schematic and the layout (Ben, 2026-12-24: "can we have right click be pan around and left click be drag the zoom box"). The wheel zooms along the lock
 * (both axes by default), Shift+wheel X only, Ctrl+wheel Y only (Ben: "shift
 * scroll works for limit to horizontal zoom but ctrl scroll doesn't work");
 * right-drag pans along the lock, Shift+drag X only, Ctrl+drag Y only (Ben: "Pan
 * gets Shift+drag and Ctrl+drag, shown the same way"); a plain drag box-zooms,
 * middle-drag pans freely; Alt+wheel pans X. With Measure on (M), a left
 * click or drag measures instead. A person's own bindings (Prefs.plotMouse, now under Settings → Plot)
 * still win.
 */
export const PLOT_MOUSE_DEFAULTS: Record<PlotGesture, PlotGestureAction> = {
  wheel: "zoom",
  ctrlWheel: "zoomY",
  shiftWheel: "zoomX",
  altWheel: "panX",
  leftDrag: "box",
  shiftLeftDrag: "panX",
  ctrlLeftDrag: "panY",
  rightDrag: "pan",
  middleDrag: "panXY",
};
/** The tab's locks when it opens (D0464): free in both axes. */
export const PLOT_LOCK_DEFAULTS: { zoom: PlotLock; pan: PlotLock } = { zoom: "xy", pan: "xy" };

export const resolvePlotMouse = (o: PlotMouse = {}): Record<PlotGesture, PlotGestureAction> => ({ ...PLOT_MOUSE_DEFAULTS, ...o });

/** Check a person's bindings (prefs.set); throws a plain message. */
export function checkPlotMouse(raw: unknown): PlotMouse {
  if (!raw || typeof raw !== "object") throw new Error("plotMouse must be an object of gesture → action");
  const out: PlotMouse = {};
  for (const [g, a] of Object.entries(raw)) {
    if (!(g in PLOT_GESTURES)) throw new Error(`No gesture "${g}" (${Object.keys(PLOT_GESTURES).join(", ")})`);
    if (!PLOT_GESTURE_ACTIONS.includes(a as PlotGestureAction)) throw new Error(`No plot action "${String(a)}" (${PLOT_GESTURE_ACTIONS.join(", ")})`);
    out[g as PlotGesture] = a as PlotGestureAction;
  }
  return out;
}

/** The axes a gesture's action works on, given the tab's lock for zoom/box and for pan. */
export function gestureAxes(action: PlotGestureAction, locks: { zoom: PlotLock; pan: PlotLock }): { kind: "zoom" | "pan" | "box"; axes: PlotLock } | undefined {
  if (action === "none") return undefined;
  const m = action.match(/^(zoom|pan|box)(X|Y|XY)?$/)!;
  const kind = m[1] as "zoom" | "pan" | "box";
  const axes = m[2] ? (m[2].toLowerCase() as PlotLock) : kind === "pan" ? locks.pan : locks.zoom;
  return { kind, axes };
}

/** A range zoomed by factor f about `at` (f > 1 zooms out), in linear or log space. */
export function zoomRange(r: { min: number; max: number }, at: number, f: number, log = false): { min: number; max: number } {
  if (log && r.min > 0 && r.max > 0 && at > 0) {
    const [a, b, c] = [Math.log10(r.min), Math.log10(r.max), Math.log10(at)];
    return { min: 10 ** (c - (c - a) * f), max: 10 ** (c + (b - c) * f) };
  }
  return { min: at - (at - r.min) * f, max: at + (r.max - at) * f };
}

/** A range shifted by a fraction of its span (pan), in linear or log space. */
export function panRange(r: { min: number; max: number }, fraction: number, log = false): { min: number; max: number } {
  if (log && r.min > 0 && r.max > 0) {
    const d = (Math.log10(r.max) - Math.log10(r.min)) * fraction;
    return { min: r.min * 10 ** d, max: r.max * 10 ** d };
  }
  const d = (r.max - r.min) * fraction;
  return { min: r.min + d, max: r.max + d };
}

/** view.plot (D0123): ops for a Plot tab in the person's view, picked by its title (else the one used last). */
export interface PlotRequest {
  ops: PlotOp[];
  title?: string;
  /** The Plot window by its id (D0505, f1: `view.plots` lists them); it wins over `title`. */
  window?: string;
}

/**
 * A Plot window the person has open (D0505, batch 31 f1), as their page reports it (`plot.windows`) and agents read it
 * (`view.plots`): which file it shows, so a tool with no run given works on the run the person is looking at.
 */
export interface PlotWindowInfo {
  /** The window's id, for `view.plot`'s `window`. */
  id: string;
  title: string;
  /** Its own file, a knowledge base file id ("disk:workspace:…/out.raw"), when it shows one. */
  file?: string;
  /** A run kept in the open cell's memory (a run with no folder), by id. */
  run?: string;
  /** Which of the file's plots (AC: 0 magnitude, 1 phase). */
  plot?: number;
  /** "tran · 04:31 · divider". */
  label?: string;
  /** The window the person used last (focused, or clicked). */
  focused?: boolean;
  /** Set by the session (D0505 review fix 4): the window opened last on the page that reported last. */
  latest?: boolean;
}

/** Check a page's report of its Plot windows (at most 50); throws a plain message. */
export function checkPlotWindows(raw: unknown): PlotWindowInfo[] {
  if (!Array.isArray(raw)) throw new Error("windows must be a list");
  const str = (v: unknown, n: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : undefined);
  return raw.slice(0, 50).flatMap((w) => {
    const r = w as Record<string, unknown> | null;
    const id = str(r?.["id"], 800);
    if (!r || !id) return [];
    const title = str(r["title"], 120) ?? "Plot", file = str(r["file"], 600), run = str(r["run"], 80), label = str(r["label"], 160);
    return [{ id, title, ...(file ? { file } : {}), ...(run ? { run } : {}), ...(Number.isInteger(r["plot"]) && (r["plot"] as number) > 0 ? { plot: r["plot"] as number } : {}), ...(label ? { label } : {}), ...(r["focused"] === true ? { focused: true } : {}) }];
  });
}

export function checkPlotRequest(raw: unknown): PlotRequest {
  const r = raw as Partial<PlotRequest> | null;
  if (!r || typeof r !== "object") throw new Error("view.plot needs ops");
  return { ops: checkPlotOps(r.ops), ...(r.title !== undefined && String(r.title).trim() ? { title: String(r.title).trim().slice(0, 80) } : {}), ...(typeof r.window === "string" && r.window.trim() ? { window: r.window.trim().slice(0, 800) } : {}) };
}
