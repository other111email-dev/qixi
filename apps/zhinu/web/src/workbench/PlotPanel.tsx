/**
 * Plot window (PLAN §5.9, §5.11, D0088, D0123, D0464, D0501): waveforms or XY
 * data from sources: a simulation run (live from the cell, its view kept
 * there), a CSV, a scope capture, an ngspice raw file, plot JSON. Drawn with
 * uPlot (MIT).
 *
 * The calmer window (D0501, batch 30 e7, amending D0123 and D0464):
 * - **One legend**: the signal tree on the left. Each source (the window's own
 *   run or file, then what was imported) is a top node with its signals under
 *   it; a tick plots, a colour square opens a small style card by kind of
 *   trace (continuous: line and width; samples: point, size, join; digital:
 *   width; every kind: colour), the same `style` op agents send. Kept
 *   measurements are a Measurements group at the bottom.
 * - **Import…** adds a source (a run, a file of the cell or another, or one
 *   from this computer). Importing reads names only; a signal's data is read
 *   when it's ticked (plotHeader / plotColumns, cached per file stamp; a
 *   simulation run's from the server, D0587: run-file.ts). The
 *   first import of an empty window becomes the window's own, ticked as Open
 *   did. A source's right-click: time offset, line up its first edge, remove.
 * - **Each strip its own zoom and pan** (x and y). Fit (F) fits the strip under
 *   the mouse, or every strip. The wheel zooms along the Zoom lock, Shift X,
 *   Ctrl Y (always cancelled, so the browser never zooms the page); right-drag pans
 *   along the Pan lock, Shift+drag X, Ctrl+drag Y; a drag draws the zoom box (D0531). The person's
 *   own bindings are in Settings → Plot.
 * - **Measure (M)**: click a point and drag to another, or click then
 *   Ctrl+click a second; kept at once (Δx, Δy on the plot), listed under
 *   Measurements, Delete removes the selected one. A hover bubble shows the
 *   nearest point's own values.
 * Every change is a plot op (plot-view.ts), the same ops agents send
 * (view.plot, sim.run.plotView). Files too big to send whole go to BigPlotView.
 */
import { touchPlot } from "./plot-touch.ts";
import { said } from "@zhinu/core/words";
import { useGone } from "@qixi/workbench/reconnect";
import { isSharedInstrument, type LabSharedFrame,
  alignPlot, applyPlotOps, looksDigital, sayDigital, nextPart, viewSamples, PLOT_WHOLE_POINTS, type ViewPart, type XRange, axisKey, computedIdOf, computedKey, isComputedKey, pickSignals, unkept, type ComputeAnswer, type ComputedTrace, checkPlotView, differenceName, differenceTrace, filterSignalTree, firstCrossing, fitRange, fitValues, gestureAxes, niceTicks, panRange, parsePlot, plotColumns, plotHeader, plotJudge, plotOpenWhy, plotToCsv, plotViewPathFor, PLOT_LOCK_DEFAULTS, resolvePlotMouse, runsOf, shownSignals, siFormat, signalSource, signalsUnder, signalTree, sourceSignal, tickLabels, traceKind, unsavedCount, traceAt, firstView, zoomRange,
  flatOfTrace, fromTraceName, netAnchor, netNameOf, pathOfTrace, signalHoverText, withAnchors, type SignalContext,
  badgeOf, cellDirOfPath, kbPathOf, kbRefOf, plotFileWhat, type PlotNames, type PlotWindowInfo, signalPath,
  type BigPlotInfo, type Join, type Marker, type PlotData, type PlotGesture, type PlotGestureAction, type PlotLock, type PlotMeasurement, type PlotOp, type PlotPoint, type PlotSource, type PlotSourceKind, type PlotTrace, type PlotView, type SignalNode, type SimRun, type TickNotation, type TraceKind, type TraceStyle, kbAddress } from "@zhinu/core";
import "./workbench.css";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import { createPortal } from "react-dom";
import { lazyChunk, OpenDialog, PhoneRows, registerCommands, Splitter, fingerFirst, typingIn, usePhoneLayout, type OpenChoice } from "@qixi/workbench";
import { useZhinu } from "../context.tsx";
import { fileIdOfChoice } from "../open-choice.ts";
import { designSheets } from "./plot-tree.ts";
import { BigPlotView } from "./BigPlotView.tsx";
import { SerialOutput } from "../sim/SerialOutput.tsx";
import { LivePlot } from "../live/LivePlot.tsx";
import { ComputedCard } from "./ComputedCard.tsx";
import { openedByPerson, trackOpenGestures } from "./plot-gestures.ts";
import { drawCut } from "./plot-cut.ts";
import { type StripZoom, zoomFromView } from "./plot-zoom-merge.ts";
import { askInChat } from "../ask-about.tsx";
import { openRunFile, RUN_PIECES, type RunFile, runOfBytes } from "./run-file.ts";
import { fileIdOf, openTab, type OpenTab, readBytes, readText } from "./tabs.ts";

/** Lab's code, for a scope somebody shares (Qixi Q0116): it comes when such a trace is opened. */
const SharedScopeStrip = lazyChunk(() => import("../bench/SharedScope.tsx"), "SharedScopeStrip");

/** A plot file the session can write a view beside (D0123): in the design or workspace folders, not opened folders or this device. */
const writable = (fileId: string | undefined) => {
  const m = fileId?.match(/^disk:(design|workspace):(.+)$/);
  return m ? { root: m[1] as "design" | "workspace", path: m[2]! } : undefined;
};

/** Trace colours that read on both themes (Okabe–Ito, colour-blind safe). */
const COLOURS = ["#0072B2", "#E69F00", "#009E73", "#CC79A7", "#56B4E9", "#D55E00", "#F0E442", "#999999"];
const DASH_PX: Record<string, number[]> = { solid: [], dash: [8, 5], dot: [2, 4], dashdot: [8, 4, 2, 4] };
const label = (name: string, unit?: string) => (unit ? `${name} (${unit})` : name);
type Range = { min: number; max: number };
const DRAG_TYPE = "application/x-zhinu-signal";
/** A sample's point sizes in the style card (S, M, L), CSS px. */
const SIZES: [string, number][] = [["S", 3], ["M", 5], ["L", 8]];
const MARKER_GLYPH: Record<Marker, string> = { dot: "●", cross: "×", plus: "+", square: "■", triangle: "▲" };
const DASH_GLYPH: Record<string, string> = { solid: "—", dash: "┄", dot: "┈", dashdot: "-·-" };
/** How near (CSS px) a click, a measure or the hover bubble finds a point. */
const NEAR = 24;
/**
 * How many numbers a computed trace may send, x counted: they go as text, up to 25 letters each, and the server closes
 * the connection over 32 MB.
 */
const COMPUTE_MAX = 1_200_000;

/** The plot tab used last: agents' view.plot without a title goes there. */
let lastActive = "";
let seq = 0;

const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));

/** The person's handle for "kept by" and "exported by" (the server's /api/whoami), "person" until it answers. */
let whoami = "person";
if (typeof fetch !== "undefined") void fetch(kbAddress("/api/whoami")).then((r) => (r.ok ? (r.json() as Promise<{ name?: string }>) : undefined)).then((w) => w?.name && (whoami = w.name), () => undefined);
const personName = () => whoami;

// ---------- Sources (D0501): names read on import, a column read when it's ticked ----------

/** What a source has: its x and signal names, its data when read whole, or its text to read columns from. */
interface SourceData {
  key: string;
  x: { name: string; unit?: string; log?: boolean };
  traces: { name: string; unit?: string; kind?: TraceKind; params?: Record<string, string | number> }[];
  rows: number;
  /** The whole plot (a run, a raw file, JSON): every column is there. */
  full?: PlotData;
  /** A columns file's text: columns are parsed from it on demand. */
  text?: string;
  /** Parsed columns, by trace name (with their x). */
  columns: Map<string, PlotTrace & { x: number[] }>;
  /** A simulation run (D0587): its signals come from the server as they are shown. `columnsOf` asks for them. */
  run?: RunFile;
  /** Signals asked for and not here yet, and those that couldn't be read, with why. */
  coming?: Map<string, Promise<void>>;
  failed?: Map<string, string>;
  /** Of a long run: which part of it each signal was asked for in full, every signal read whole (to compute with), and how often anything came. */
  parts?: Map<string, ViewPart>;
  whole?: { x: number[]; traces: Map<string, PlotTrace> };
  wholeComing?: Promise<void>;
  times?: number;
}

/** The open Plot windows, told when a run's signals have come (two windows may show one run). */
const waiting = new Set<() => void>();
const came = () => waiting.forEach((f) => f());

function runSource(key: string, run: RunFile): SourceData {
  const { full: _full, ...sd } = fullSource(key, run.plot);
  return { ...sd, rows: run.long ?? sd.rows, run, coming: new Map(), failed: new Map(), parts: new Map(), times: 0 };
}

// A chart is made anew when more of a signal comes, and a drag in it would be lost: that waits until the button is up.
let pressed = false;
const whenUp: (() => void)[] = [];
/** From the lowest to the highest x. */
function endsOf(x: number[]): XRange {
  let lo = Infinity, hi = -Infinity;
  for (const v of x) (v < lo && (lo = v), v > hi && (hi = v));
  return [lo, hi];
}
const up = () => ((pressed = false), whenUp.splice(0).forEach((f) => f()));
const watched = new WeakSet<Window>();
/** A Plot popped out has a window of its own. */
function watchPress(w: Window) {
  if (watched.has(w)) return;
  watched.add(w);
  w.addEventListener("pointerdown", () => (pressed = true), true);
  // After the chart's own handlers.
  for (const e of ["pointerup", "pointercancel", "blur"]) w.addEventListener(e, () => setTimeout(up), true);
}

/** More of signals already shown, for the part of a long run that a strip shows now (`want`, in the run's own x). */
function closer(sd: SourceData, name: string, want: XRange) {
  const { run, parts } = sd;
  if (!run?.long || !parts || !sd.columns.has(name)) return;
  const x = run.plot.x.values, range = nextPart(want, endsOf(sd.columns.get(name)!.x), parts.get(name) ?? {}, !!sd.x.log);
  if (!range) return;
  parts.set(name, { range });
  run.load([name], (traces) => {
    const take = () => {
      for (const { all, ...t } of traces) {
        if (parts.get(t.name)?.range !== range) continue; // zoomed on since
        parts.set(t.name, { range, ...(all ? { all } : {}) });
        sd.columns.set(t.name, { ...t, x: t.x ?? x });
      }
      sd.times!++;
      came();
    };
    if (pressed) whenUp.push(take);
    else take();
  }, range).catch((e: Error) => toast(e.message));
}

/** A run's signals with every sample, for what computes with them; of a run that isn't long those are the ones shown. */
async function wholeOf(sd: SourceData, names: string[]): Promise<void> {
  if (!sd.run?.whole) return columnsOf(sd, names);
  await sd.wholeComing?.catch(() => undefined); // one ask at a time: it may bring these
  const need = names.filter((n) => !sd.whole?.traces.has(n));
  if (sd.whole && !need.length) return;
  await (sd.wholeComing = readWhole(sd, need).finally(() => delete sd.wholeComing));
}
async function readWhole(sd: SourceData, need: string[]) {
  const got = await sd.run!.whole!(need), whole = (sd.whole ??= { x: got.x, traces: new Map() });
  for (const t of got.traces) whole.traces.set(t.name, t.x === got.x ? { ...t, x: whole.x } : t);
  const gone = need.find((n) => !whole.traces.has(n));
  if (gone) throw new Error(`${gone} isn't in the file`);
  came();
}
const wholeNow = (sd: SourceData | undefined, name: string) => (sd?.run?.whole ? sd.whole?.traces.get(name) : sd?.columns.get(name));

/** Have a source read these signals, unless it did, is doing so, or couldn't; done when they are all there or not to be had. */
async function columnsOf(sd: SourceData, names: string[]): Promise<void> {
  const { run, coming, failed } = sd;
  if (!run || !coming || !failed) return;
  const has = new Set(sd.traces.map((t) => t.name));
  const ask = [...new Set(names)].filter((n) => has.has(n) && !sd.columns.has(n) && !coming.has(n) && !failed.has(n));
  if (ask.length) {
    const all = run.load(ask, (traces) => {
      for (const { all, ...t } of traces) {
        sd.columns.set(t.name, { ...t, x: t.x ?? run.plot.x.values });
        sd.parts?.set(t.name, all ? { all } : {});
        coming.delete(t.name);
      }
      if (run.long) sd.times!++;
      came();
    }).then(() => "it isn't in the file", (e: Error) => e.message).then((why) => {
      for (const n of ask) if (coming.delete(n)) failed.set(n, why);
      came();
    });
    for (const n of ask) coming.set(n, all);
  }
  await Promise.all(names.map((n) => coming.get(n)));
}

/** Parsed sources by `${ref}#${plot}|${stamp}`: a file that changes on disk (a new stamp) is read again (D0501). */
const sourceCache = new Map<string, SourceData>();
/** Files imported from this computer (no path to keep): this page only. */
const localFiles = new Map<string, { name: string; bytes: Uint8Array }>();
let localSeq = 0;

/** A file's kind as a source. */
export function sourceKindOf(path: string): PlotSourceKind {
  if (/\.raw$/i.test(path)) return "raw";
  if (/\.json$/i.test(path)) return "plot";
  return /(^|\/)captures?\//i.test(path) ? "capture" : "csv";
}

/** A source's column (its x shifted by the source's offset), parsed now if it wasn't. */
function columnOf(sd: SourceData, trace: string): (PlotTrace & { x: number[] }) | undefined {
  const have = sd.columns.get(trace);
  if (have) return have;
  let t: (PlotTrace & { x: number[] }) | undefined;
  if (sd.full) {
    const f = sd.full.traces.find((x) => x.name === trace);
    if (f) t = { ...f, x: f.x ?? sd.full.x.values };
  } else if (sd.text !== undefined) {
    const p = plotColumns(sd.text, [trace]);
    const f = p.traces[0];
    if (f) t = { ...f, x: f.x ?? p.x.values };
  }
  if (t) sd.columns.set(trace, t);
  return t;
}

/** What the session says of a file's names (plot.names), cached per file id for this page. */
const namesCache = new Map<string, Promise<PlotNames | undefined>>();
function namesOf(client: Parameters<typeof readText>[0], fileId: string | undefined, stamp = ""): Promise<PlotNames | undefined> {
  if (!client || !fileId || !kbPathOf(fileId)) return Promise.resolve(undefined);
  const key = `${fileId}|${stamp}`;
  let p = namesCache.get(key);
  if (!p) {
    p = client.call("plot.names", { file: fileId }).catch(() => undefined);
    namesCache.set(key, p);
  }
  return p;
}

/** A cell's sheets and pins as a naming context (D0502, D0505). */
function contextOf(sheets: PlotNames["sheets"]): SignalContext {
  const sheetOf = new Map(sheets.flatMap((s) => s.parts.map((x) => [x.ref, s.path] as const)));
  const pinsOf = new Map(sheets.flatMap((s) => s.parts.map((x) => [x.ref, x.pins] as const)));
  return { sheetOf: (r) => sheetOf.get(r), pinsOf: (r) => pinsOf.get(r) };
}

// ---------- The person's Plot windows (D0505, f1): reported to the session, so agents work on the one in use ----------

const plotWindows = new Map<string, PlotWindowInfo>();
let reportTimer: ReturnType<typeof setTimeout> | undefined;
let reportClient: Parameters<typeof readText>[0];
function reportPlotWindows(client?: Parameters<typeof readText>[0]) {
  if (client) reportClient = client;
  clearTimeout(reportTimer);
  reportTimer = setTimeout(() => {
    const windows = [...plotWindows.values()].map((w) => (w.id === lastActive ? { ...w, focused: true } : w));
    void reportClient?.call("plot.windows", { windows }).catch(() => undefined);
  }, 150);
}

const fullSource = (key: string, p: PlotData): SourceData => ({ key, x: { name: p.x.name, ...(p.x.unit ? { unit: p.x.unit } : {}), ...(p.x.log ? { log: true } : {}) }, traces: p.traces.map((t) => ({ name: t.name, ...(t.unit ? { unit: t.unit } : {}), ...(t.kind ? { kind: t.kind } : {}), ...(t.params ? { params: t.params } : {}) })), rows: p.x.values.length, full: p, columns: new Map() });

function textSource(key: string, text: string): SourceData {
  // The cheap judge (the first 64 kB); only when it says no, the whole file (a file imported on purpose plots whenever it can, D0497).
  if (!plotJudge(text).ok) {
    const why = plotOpenWhy(text);
    if (why) throw new Error(`nothing to plot: ${why}`);
  }
  const h = plotHeader(text);
  if (h.full) return fullSource(key, h.full);
  return { key, x: h.x, traces: h.traces, rows: h.rows, text, columns: new Map() };
}

/** The Plot that opened something last, with no click elsewhere since: it takes the Plot's keys (b15, D0513). */
let armedPlot: string | undefined;

export function PlotPanel(p: OpenTab & { /** Switch this window to another run or capture (batch 26 d12): the empty window's Open…. */ onSwitch?(req: OpenTab): void; /** The dock's id of this window (D0505: agents address it). */ panelId?: string }) {
  const z = useZhinu();
  const client = z.src.client;
  const fileId = fileIdOf(p);
  const me = useRef(p.panelId ?? `plot-${++seq}`).current;

  // ---------- A Plot stands on its own (D0505, f4): its own source is a file by its knowledge base path ----------
  // A window from before (a run of the open cell's memory, or a file of "the open cell") is turned once into the file
  // it showed, read against the cell that was open then (what it showed); from then on no other window changes it.
  const pinned = useRef(false);
  useEffect(() => {
    if (pinned.current || !p.onSwitch || !client) return;
    if (fileId?.startsWith("disk:design:") && z.cellInKb) {
      pinned.current = true;
      const kb = kbPathOf(kbRefOf(fileId, z.cellInKb));
      if (kb) p.onSwitch({ tab: "plot", kbFile: kb, ...(p.plot ? { plot: p.plot } : {}), ...(p.title ? { title: p.title } : {}), ...(p.show ? { show: p.show } : {}), ...(p.follows ? { follows: p.follows } : {}) });
      return;
    }
    const r = p.run ? z.project?.simulation?.runs[p.run] ?? runsOf(z.project ?? {}).find((x) => x.uuid.startsWith(p.run!)) : undefined;
    if (p.run && r?.dir) {
      pinned.current = true;
      void client.call("plot.runFile", { run: r.uuid }).then((f) => {
        const kb = kbPathOf(f.file);
        if (kb) p.onSwitch?.({ tab: "plot", kbFile: kb, ...(p.plot ? { plot: p.plot } : {}), title: f.label ?? p.title ?? "Plot" });
      }, () => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileId, p.run, client, z.cellInKb, z.project === undefined]);
  // What the session says of this file's names: its own cell, its run (f5). Not the open cell.
  const [names, setNames] = useState<PlotNames>();

  // ---------- Data: a run's plot (live from the design), inline data, or a file ----------
  const netlistRef = useRef(z.netlist);
  netlistRef.current = z.netlist;
  const run = p.run ? z.project?.simulation?.runs[p.run] ?? runsOf(z.project ?? {}).find((r) => r.uuid.startsWith(p.run!)) : undefined;
  const runPlot = run?.plots[p.plot ?? 0];
  const [loaded, setLoaded] = useState<PlotData | undefined>(p.data);
  // The window's own run (D0587): `loaded` has its names, this its signals' values as they come.
  const [own, setOwn] = useState<{ of: PlotData; source: SourceData }>();
  const [, setCame] = useState(0);
  useEffect(() => {
    const f = () => setCame((n) => n + 1);
    waiting.add(f);
    return () => void waiting.delete(f);
  }, []);
  const [error, setError] = useState<string>();
  // Its file's stamp in the file list: a file written again (the same run re-read, a CSV saved) is read again (f4: live).
  const ownEntry = fileId ? z.files.find((x) => x.id === fileId) : undefined;
  const ownStamp = ownEntry ? `${ownEntry.mtime ?? ""}:${ownEntry.size ?? ""}` : "";
  // A file too big to send whole (D0464): summarised on the server, drawn by BigPlotView.
  const [big, setBig] = useState<BigPlotInfo>();
  // A live scope view (D0465): frames from lab.frame, each replacing the last; paused keeps the last frame.
  const [paused, setPaused] = useState(false);
  const [frames, setFrames] = useState(0);
  const [fps, setFps] = useState(0);
  const gone = useGone(client);
  // Somebody's own scope, through their browser (Q0116): one trace for all who watch, with its settings and numbers.
  const shared = !!p.live && isSharedInstrument(p.live.id);
  const [scope, setScope] = useState<{ frame: LabSharedFrame; got: number }>();
  const [over, setOver] = useState<string>();
  const [middle, setMiddle] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!shared || !client) return;
    const id = p.live!.id;
    setOver(undefined);
    return client.on("labShared", (e) => {
      if (e.ended?.id === id) setOver(e.ended.text);
      else if (e.shares.some((s) => s.id === id)) setOver(undefined); // let see it again
    });
  }, [shared, client, p.live?.id]);
  const liveKey = p.live ? JSON.stringify(p.live) : "";
  useEffect(() => {
    if (!p.live || !client || paused || gone || over) return;
    const live = p.live;
    let on = true, seen = 0;
    const times: number[] = [];
    (async () => {
      while (on) {
        const t0 = performance.now();
        try {
          // A window nobody looks at asks for no traces: the instrument is read only while somebody watches.
          if (shared && (document.hidden || (root.current && !root.current.isConnected))) {
            await new Promise((r) => setTimeout(r, 1000));
            continue;
          }
          const theirs = shared ? await client.call("lab.shared.frame", { id: live.id, after: seen }) : undefined;
          const f = theirs ?? (await client.call("lab.frame", { id: live.id, channels: live.channels }));
          if (!on) break;
          if (theirs) (seen = theirs.n), setScope({ frame: theirs, got: Date.now() });
          setLoaded(f.plot);
          setFrames((n) => n + 1);
          setError(undefined);
          times.push(performance.now());
          while (times.length > 10) times.shift();
          if (times.length > 1) setFps(Math.round(((times.length - 1) * 1000) / (times.at(-1)! - times[0]!)));
        } catch (e) {
          if (!on) break;
          setError((e as Error).message);
          // Not shared any more, or never on this server (a window kept from before): it is over, and says why.
          if (shared && !(await client.call("lab.shared.list", {}).catch(() => undefined))?.some((s) => s.id === live.id)) {
            if (on) setOver((e as Error).message);
            break;
          }
          await new Promise((r) => setTimeout(r, 1000));
        }
        // At most 20 frames a second.
        const wait = 50 - (performance.now() - t0);
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      }
    })();
    return () => {
      on = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveKey, client, paused, gone, over]);
  const keepFrame = () => {
    if (!p.live || !client) return;
    if (shared) {
      client.call("lab.shared.capture", { id: p.live.id }).then((x) => (toast(x.text), openTab({ tab: "plot", title: x.path.split("/").pop()!, kbFile: x.path })), (e: Error) => toast(e.message));
      return;
    }
    client.call("lab.capture", { id: p.live.id, channels: p.live.channels }).then((x) => toast(x.text), (e: Error) => toast(e.message));
  };
  useEffect(() => {
    if (p.run || p.live) return;
    if (p.data) return setLoaded(p.data);
    if (!fileId) return;
    setError(undefined);
    let live = true;
    (async () => {
      const raw = /\.raw$/i.test(fileId), run = raw ? await openRunFile(client, fileId, { title: p.title, plot: p.plot }) : undefined;
      if (client && (raw ? "big" in run! : /^(disk|folder):/.test(fileId))) {
        const r = await client.call("plot.big.open", { fileId, ...(p.title ? { title: p.title } : {}), ...(raw ? { always: true } : {}) });
        if ("info" in r) {
          if (live) setBig(r.info);
          else void client.call("plot.big.close", { id: r.info.id }).catch(() => undefined);
          return;
        }
      }
      let plot: PlotData;
      const n = await namesOf(client, fileId, ownStamp);
      if (live) setNames(n);
      const source = run && "plot" in run ? runSource(fileId, run) : undefined;
      if (source) {
        plot = { ...source.run!.plot };
        // Only a save-all run has every signal; others grey what they didn't keep (run.json says which it was).
        if (n?.run && !n.run.saveAll) delete plot.saved;
      }
      else plot = parseOrSayWhy(await readText(client, fileId), fileId.split(/[/:]/).pop()!);
      // Its view, kept as its own file beside it.
      const w = writable(fileId);
      if (w) {
        const v = await readText(client, `disk:${w.root}:${plotViewPathFor(w.path)}`).catch(() => undefined);
        try {
          if (v) plot = { ...plot, view: checkPlotView(JSON.parse(v)) };
        } catch {
          // A broken view file: start from the default view.
        }
      }
      if (!live) return;
      setOwn(source && { of: plot, source });
      setBig(undefined); // written again, shorter
      setLoaded(plot);
    })().catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [fileId, p.data, p.run, p.plot, client, ownStamp]);
  const base = p.run ? runPlot : big ? undefined : loaded;
  // Difference traces (the `difference` op) live in the window only.
  const [extra, setExtra] = useState<PlotData["traces"]>([]);
  // Only new samples make new data: a view change in the run (every zoom is saved) mustn't rebuild the strips mid-drag.
  const sig = base ? `${p.run ?? ""}|${base.x.values.length}|${base.x.values[base.x.values.length - 1]}|${base.traces.map((t) => `${t.name}:${t.y.length}`).join(",")}` : "";
  const keep = useRef<{ sig: string; base?: PlotData }>({ sig: "" });
  if (keep.current.sig !== sig || (!p.run && keep.current.base !== base)) keep.current = { sig, ...(base ? { base } : {}) };
  const stable = keep.current.base;

  // ---------- The view: strips, styles, zoom, sources (plot-view.ts) ----------
  const stored = base?.view ? checkPlotView(base.view) : undefined;
  // A kept view whose net was renamed since follows the net's anchor to the data's new name (D0502).
  // Only when the open cell is the file's own cell (D0505: a Plot never reads another cell's design for its own).
  const ownCellOpen = !!p.run || (!!names?.cell && names.cell.dir === z.cellInKb);
  const netNow = (anchor: string) => (ownCellOpen && z.project ? netNameOf(z.project, { name: "", anchor }, z.netlist) || undefined : undefined);
  const [view, setView] = useState<PlotView | undefined>(() => (base ? firstView(base, p.show, { netNow }) : undefined));
  // Views we saved whose echo hasn't come back yet, oldest first. Several can be on the way (a zoom,
  // then a box zoom, on a busy server): an older one's echo is ours too, not a change from elsewhere,
  // and taking it reset the zoom just made.
  const sent = useRef<string[]>([]);
  // A stored view that changed elsewhere (an agent, another window) wins; our own echoes don't.
  const storedJson = JSON.stringify(stored ?? null);
  useEffect(() => {
    if (!base) return;
    const mine = sent.current.indexOf(storedJson);
    if (view && mine >= 0) {
      sent.current = sent.current.slice(mine + 1);
      return;
    }
    sent.current = [];
    setView(firstView(base, p.show, { netNow }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base === undefined, storedJson]);

  // ---------- Imported sources (D0501): loaded by their kind, names first ----------
  const sources = useMemo(() => view?.sources ?? [], [view?.sources]);
  const [srcData, setSrcData] = useState<Record<string, SourceData | { error: string; key: string }>>({});
  // A file's stamp from the file list, by its id or, listed under another root, by its design path (D0156).
  // A file the list doesn't have (an agent's ref outside it) has none, so it is read once and not again on change.
  const stampOf = (ref: string) => {
    const path = z.designPathOf(ref);
    const f = z.files.find((x) => x.id === ref) ?? (path !== undefined ? z.files.find((x) => z.designPathOf(x.id) === path) : undefined);
    return f ? `${f.mtime ?? ""}:${f.size ?? ""}` : "";
  };
  // Files from this computer: bumped when one is imported again into a source that lost it on a reload.
  const [localTick, setLocalTick] = useState(0);
  const runOf = (ref: string) => runsOf(z.project ?? {}).find((r) => r.uuid === ref || r.uuid.startsWith(ref));
  // A source kept before plot view v6 as a file of "the open cell" (`disk:design:`) is that of the view's own cell
  // (D0505 review fix 1): read against it, never the cell open now; unknown (a view in no cell): not read.
  const ownCellDir = names?.cell?.dir ?? cellDirOfPath(kbPathOf(fileId) ?? "");
  const refOf = (ref: string): string | undefined => (ref.startsWith("disk:design:") ? (ownCellDir ? kbRefOf(ref, ownCellDir) : undefined) : ref);
  const keyOfSource = (s: PlotSource) =>
    s.kind === "run" ? `run:${s.ref}#${s.plot ?? 0}|${runOf(s.ref)?.plots[s.plot ?? 0]?.x.values.length ?? "gone"}` : s.ref.startsWith("local:") ? `${s.ref}#${s.plot ?? 0}|${localFiles.has(s.ref) ? `here${localTick}` : "gone"}` : `${refOf(s.ref) ?? s.ref}#${s.plot ?? 0}|${refOf(s.ref) ? stampOf(refOf(s.ref)!) : "no cell"}`;
  const sourceKeys = sources.map((s) => `${s.id}=${keyOfSource(s)}`).join("\n");
  useEffect(() => {
    let live = true;
    for (const s of sources) {
      const key = keyOfSource(s);
      if (srcData[s.id]?.key === key) continue;
      const cached = sourceCache.get(key);
      if (cached) {
        setSrcData((d) => ({ ...d, [s.id]: cached }));
        continue;
      }
      (async (): Promise<SourceData> => {
        if (s.kind === "run") {
          const pl = runOf(s.ref)?.plots[s.plot ?? 0];
          if (!pl) throw new Error("that run was in the memory of a cell open before: open its run folder's out.raw instead");
          return fullSource(key, pl);
        }
        const local = localFiles.get(s.ref);
        if (s.ref.startsWith("local:") && !local) throw new Error("imported from this computer: import it again");
        const ref = local ? s.ref : refOf(s.ref);
        if (!ref) throw new Error("kept as a file of the cell that was open (before D0505): open it again with Open…");
        if (s.kind === "raw") {
          const run = local ? await runOfBytes(local.bytes, { title: local.name, plot: s.plot }) : await openRunFile(client, ref, { title: s.label, plot: s.plot, beside: true });
          if ("plot" in run) return runSource(key, run);
        }
        return textSource(key, local ? new TextDecoder().decode(local.bytes) : await readText(client, ref));
      })().then(
        (sd) => {
          // A long run has in it what one window is zoomed to: each window has its own (the server keeps the values).
          // And one the file list doesn't have has no stamp to tell that it was written again.
          if (!sd.run?.long && !(sd.run && key.endsWith("|"))) sourceCache.set(key, sd);
          if (live) setSrcData((d) => ({ ...d, [s.id]: sd }));
        },
        (e: Error) => live && setSrcData((d) => ({ ...d, [s.id]: { key, error: e.message } })),
      );
    }
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceKeys, client]);
  // ...and written back once with the knowledge base path, so the view is migrated (its ids and signals unchanged).
  const migratedRefs = useRef(false);
  useEffect(() => {
    if (migratedRefs.current || !view || !ownCellDir || !sources.some((s) => s.ref.startsWith("disk:design:"))) return;
    migratedRefs.current = true;
    const next: PlotView = { ...view, sources: sources.map((s) => (s.ref.startsWith("disk:design:") ? { ...s, ref: refOf(s.ref)! } : s)) };
    setView(next);
    save(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view === undefined, ownCellDir, sources]);
  const loadedSource = (id: string): SourceData | undefined => {
    const d = srcData[id];
    return d && !("error" in d) ? d : undefined;
  };

  // The shown signals of sources, with their data (read now if not yet): only these are parsed (D0501).
  const shownList = view ? shownSignals(view) : [];
  const srcShown = shownList.filter((n) => signalSource(view ?? {}, n).source);
  const ownRun = own && own.of === stable ? own.source : undefined;
  /** What a run has to read for the window: its shown signals. Called at every render; it asks for each once. */
  const shownOf = (sd: SourceData) => (sd === ownRun ? shownList.filter((n) => !signalSource(view ?? {}, n).source) : srcShown.flatMap((n) => {
    const { source, trace } = signalSource(view ?? {}, n);
    return source && loadedSource(source.id) === sd ? [trace] : [];
  }));
  const runs = [...new Set([ownRun, ...sources.map((s) => loadedSource(s.id))])].filter((sd) => !!sd?.run) as SourceData[];
  const reading = runs.map((sd) => shownOf(sd).join("\n")).join("\n\n");
  useEffect(() => {
    for (const sd of runs) {
      const names = shownOf(sd);
      // One that couldn't be read is tried again when it is ticked again.
      for (const n of sd.failed!.keys()) if (!names.includes(n)) sd.failed!.delete(n);
      void columnsOf(sd, names);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reading, ownRun, srcData]);
  /** A shown signal that isn't drawn yet: being read, or why it can't be. */
  const stateOf = (name: string): { reading: true } | { error: string } | undefined => {
    const { source, trace } = signalSource(view ?? {}, name), sd = source ? loadedSource(source.id) : ownRun;
    const error = sd?.failed?.get(trace);
    return error ? { error } : sd?.run && !sd.columns.has(trace) && sd.traces.some((t) => t.name === trace) ? { reading: true } : undefined;
  };
  const ownShown = ownRun ? shownOf(ownRun) : [];
  const srcKey = `${srcShown.join("\n")}|${sources.map((s) => `${s.id}:${s.offset ?? 0}:${srcData[s.id]?.key ?? ""}`).join(",")}|${srcShown.filter((n) => stateOf(n)).join("\n")}|${sources.map((s) => loadedSource(s.id)?.times ?? 0).join()}`;
  const srcTraces = useMemo<PlotTrace[]>(() => {
    if (!view) return [];
    const out: PlotTrace[] = [], moved = new Map<number[], Map<number, number[]>>();
    /** The signals of a run keep sharing one x. */
    const shift = (x: number[], off: number) => {
      const m = moved.get(x) ?? moved.set(x, new Map()).get(x)!;
      return m.get(off) ?? m.set(off, x.map((v) => v + off)).get(off)!;
    };
    for (const n of srcShown) {
      const { source, trace } = signalSource(view, n);
      const sd = source && loadedSource(source.id);
      const t = sd && columnOf(sd, trace);
      if (!t) continue;
      const off = source!.offset ?? 0;
      const x = off ? shift(t.x, off) : t.x;
      if (off && sd.run?.long) sayDigital(x, t.y, looksDigital(t.x, t.y));
      out.push({ ...t, name: n, x });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [srcKey]);
  // ---------- Computed traces (D0503): Python on the window's signals, run again when the script or a source changes ----------
  const computedList = useMemo<ComputedTrace[]>(() => view?.computed ?? [], [view?.computed]);
  const [results, setResults] = useState<Record<string, { key: string; answer?: ComputeAnswer; /** The x it was worked out on, when not the window's. */ x?: number[] }>>({});
  const asked = useRef(new Map<string, string>());
  const comingKey = runs.map((sd) => [...(sd.run!.long ? sd.whole?.traces ?? new Map<string, PlotTrace>() : sd.columns).keys(), sd.whole ? "x" : "", "", ...sd.failed!.keys()].join("\n")).join("\n\n");
  const dataKey = `${sig}|${sources.map((s) => `${s.id}:${s.offset ?? 0}:${srcData[s.id]?.key ?? ""}`).join(",")}`;
  useEffect(() => {
    if (!client || !stable) return;
    for (const c of computedList) {
      const key = `${c.code}\n${dataKey}`;
      if (asked.current.get(c.id) === key) continue;
      // Only the signals the script names go to Python: the window's own, and each loaded source's (`<source>:<trace>`, its own name too).
      const own = stable.traces.map((t) => ({ name: t.name, ...(t.unit ? { unit: t.unit } : {}), t }));
      const imported = sources.flatMap((src) => (loadedSource(src.id)?.traces ?? []).map((t) => ({ name: sourceSignal(src.id, t.name), ...(t.unit ? { unit: t.unit } : {}), aliases: [t.name], src, trace: t.name })));
      const picked = pickSignals(c.code, [...own, ...imported]);
      // A run's signals are read first; this runs again when they have come.
      const need = new Map<SourceData, string[]>();
      for (const n of picked) {
        const sd = "t" in n ? ownRun : loadedSource(n.src.id), name = "t" in n ? n.name : n.trace;
        if (sd?.run) need.set(sd, [...(need.get(sd) ?? []), name]);
      }
      // A long run's own x is needed whole too: it is what the script works on.
      if (ownRun?.run?.long && !need.has(ownRun)) need.set(ownRun, []);
      const tooMuch = (n: number) => `It reads ${n.toLocaleString("en")} numbers (at most ${COMPUTE_MAX.toLocaleString("en")}): name the signals it needs, V("OUT"), instead of reading them all${picked.length < 4 ? ", or simulate a shorter time" : ""}`;
      // A signal of another run takes its x along.
      const values = [...need].reduce((n, [sd, names]) => n + sd.rows * (sd === ownRun ? names.length + 1 : 2 * names.length), 0);
      const why = values > COMPUTE_MAX ? tooMuch(values) : [...need].flatMap(([sd, names]) => names.flatMap((n) => sd.failed!.get(n) ?? []))[0];
      if (!why && [...need].some(([sd, names]) => (sd.run!.long && !sd.whole) || names.some((n) => !wholeNow(sd, n)))) {
        for (const [sd, names] of need) wholeOf(sd, names).catch((e: Error) => {
          asked.current.set(c.id, key);
          setResults((r) => ({ ...r, [c.id]: { key, answer: { ok: false, error: e.message } as ComputeAnswer } }));
        });
        setResults((r) => (r[c.id] ? { ...r, [c.id]: { key } } : r));
        continue;
      }
      asked.current.set(c.id, key);
      setResults((r) => ({ ...r, [c.id]: { key, ...(why ? { answer: { ok: false, error: why } as ComputeAnswer } : {}) } }));
      if (why) continue;
      const ax = ownRun?.run?.long ? ownRun.whole!.x : stable.x.values;
      const signals = picked.flatMap((n) => {
        if ("t" in n) {
          const t = wholeNow(ownRun, n.name) ?? n.t;
          return [{ name: n.name, ...(n.unit ? { unit: n.unit } : {}), y: t.y, ...(t.x && t.x !== ax ? { x: t.x } : {}) }];
        }
        const sd = loadedSource(n.src.id)!, col = sd.run?.long ? sd.whole!.traces.get(n.trace) : columnOf(sd, n.trace);
        if (!col) return [];
        const off = n.src.offset ?? 0;
        return [{ name: n.name, ...(n.unit ? { unit: n.unit } : {}), aliases: n.aliases, y: col.y, x: off ? col.x!.map((v) => v + off) : col.x! }];
      });
      const sent = ax.length + signals.reduce((n, t) => n + t.y.length + (t.x?.length ?? 0), 0);
      if (sent > COMPUTE_MAX) {
        setResults((r) => ({ ...r, [c.id]: { key, answer: { ok: false, error: tooMuch(sent) } as ComputeAnswer } }));
        continue;
      }
      client
        .call("python.evaluate", { code: c.code, data: { x: ax, xName: stable.x.name, ...(stable.x.unit ? { xUnit: stable.x.unit } : {}), signals }, why: `computed trace ${c.name}` })
        .then((a) => a, (e: Error) => ({ ok: false, error: e.message }) as ComputeAnswer)
        .then((answer) => setResults((r) => (asked.current.get(c.id) === key ? { ...r, [c.id]: { key, answer, ...(ax === stable.x.values ? {} : { x: ax }) } } : r)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, computedList, dataKey, comingKey]);
  // Python starts ahead of time while a Plot window is open (a warm worker; Pyodide preloads when it's the one that runs).
  useEffect(() => {
    if (client && stable) void client.call("python.warm", {}).catch(() => undefined);
  }, [client, stable === undefined]);
  // A result as a trace: a waveform on the window's x, an (x, y) result on its own, a number as a level across the plot.
  const computedTraces = useMemo<PlotTrace[]>(() => {
    if (!stable) return [];
    const out: PlotTrace[] = [];
    for (const c of computedList) {
      const a = results[c.id]?.answer;
      if (!a?.ok) continue;
      const base = { name: computedKey(c.id), ...(c.unit ? { unit: c.unit } : {}), kind: "function" as const };
      if (a.kind === "wave" && a.y) out.push({ ...base, ...(results[c.id]!.x ? { x: results[c.id]!.x! } : {}), y: a.y.map((v) => v ?? NaN) });
      else if (a.kind === "xy" && a.x && a.y) out.push({ ...base, x: a.x.map((v) => v ?? NaN), y: a.y.map((v) => v ?? NaN) });
      else if (a.kind === "scalar" && typeof a.value === "number" && stable.x.values.length) out.push({ ...base, x: [stable.x.values[0]!, stable.x.values[stable.x.values.length - 1]!], y: [a.value, a.value] });
    }
    return out;
  }, [computedList, results, stable]);
  const [card, setCard] = useState<string>();
  // A run's own signals: those shown, as they come (D0587); anything else has all it has.
  const ownKey = ownShown.filter((n) => ownRun!.columns.has(n)).join("\n"), ownTimes = ownRun?.times ?? 0;
  const ownTraces = useMemo<PlotTrace[]>(() => {
    if (!stable || !ownRun) return stable?.traces ?? [];
    const on = new Set(ownKey.split("\n"));
    return stable.traces.flatMap(({ name }) => {
      if (!on.has(name)) return [];
      const { x, ...t } = ownRun.columns.get(name)!;
      return [x === stable.x.values ? t : { ...t, x }];
    });
  }, [stable, ownRun, ownKey, ownTimes]);
  const data = useMemo<PlotData | undefined>(() => (stable ? { ...stable, view: undefined, traces: [...ownTraces, ...extra, ...srcTraces, ...computedTraces] } : undefined), [stable, ownTraces, extra, srcTraces, computedTraces]);
  const indexOf = useMemo(() => new Map(data?.traces.map((t, i) => [t.name, i]) ?? []), [data]);
  // What this window worked out itself from a long run (differences, computed traces) is long too: drawn the same way (D0587).
  const longMade = useMemo(() => new Set([...extra, ...computedTraces].filter((t) => t.y.length > PLOT_WHOLE_POINTS && !t.cut).map((t) => t.name)), [extra, computedTraces]);
  const [near, setNear] = useState<Record<string, ViewPart>>({});
  const outlines = useRef(new WeakMap<number[], { range?: XRange | undefined; x: number[]; y: number[] }>());
  const drawnData = useMemo<PlotData | undefined>(() => data && longMade.size ? { ...data, traces: data.traces.map((t) => {
    if (!longMade.has(t.name)) return t;
    const range = near[t.name]?.range, kept = outlines.current.get(t.y);
    if (kept && kept.range === range) return { ...t, x: kept.x, y: kept.y };
    const own = t.x ?? data.x.values, { at } = viewSamples(own, t.y, RUN_PIECES, range, data.x.log), x = at.map((i) => own[i]!), y = at.map((i) => t.y[i]!);
    sayDigital(x, y, looksDigital(own, t.y));
    outlines.current.set(t.y, { range, x, y });
    return { ...t, x, y };
  }) } : data, [data, longMade, near]);
  const aligned = useMemo(() => (drawnData ? alignPlot(drawnData) : undefined), [drawnData]);
  // What ops are checked against: the data, and every source's signal by name and unit (data or not).
  const opsPlot = useMemo(() => {
    if (!data) return undefined;
    const stubs: PlotTrace[] = ownRun ? stable!.traces.filter((t) => !indexOf.has(t.name)) : [];
    for (const s of sources) for (const t of loadedSource(s.id)?.traces ?? []) if (!indexOf.has(sourceSignal(s.id, t.name))) stubs.push({ name: sourceSignal(s.id, t.name), ...(t.unit ? { unit: t.unit } : {}), y: [] });
    return { traces: [...data.traces, ...stubs] };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, sources, srcData, indexOf]);
  /** A signal's unit and kind, drawn or not. */
  const about = useMemo(() => new Map(opsPlot?.traces.map((t) => [t.name, t]) ?? []), [opsPlot]);

  const persist = useRef<ReturnType<typeof setTimeout>>(undefined);
  const save = useCallback(
    (v: PlotView) => {
      const file = p.run ? undefined : writable(fileId);
      const own = p.run ? runPlot : file ? loaded : undefined;
      if (!client || !own) return;
      // The plot's own signals and its sources' are kept; difference traces aren't (the window computes them).
      const has = new Set(own.traces.map((t) => t.name));
      const kept: PlotView = { ...v, strips: v.strips.map((s) => ({ ...s, signals: s.signals.filter((x) => has.has(x) || !!signalSource(v, x).source || isComputedKey(x)) })).filter((s) => s.signals.length) };
      // Each shown net's anchor (D0502), so a rename later doesn't lose it.
      const project = ownCellOpen ? z.project : undefined;
      const keep = project ? withAnchors(kept, (net) => netAnchor(project, net, netlistRef.current)) : kept;
      clearTimeout(persist.current);
      persist.current = setTimeout(() => {
        sent.current = [...sent.current, JSON.stringify(checkPlotView(keep))].slice(-20);
        // A run in the design keeps it there; a plot file (a run's out.raw, a CSV, a capture) beside the file (D0123, D0124).
        const done = run && p.run ? client.call("dispatch", { commands: { type: "sim.run.plotView", args: { run: run.uuid, plot: p.plot ?? 0, view: keep as never } } }) : client.call("files.writePlotView", { root: file!.root, path: file!.path, view: keep });
        done.catch((e: Error) => toast(e.message));
      }, 400);
    },
    [p.run, p.plot, client, run?.uuid, runPlot, fileId, loaded, z.project, ownCellOpen],
  );
  /** A signal with every value, if they are here; `bring` has those of a run read. */
  const traceNow = (n: string): PlotTrace | undefined => {
    const { source, trace } = signalSource(view ?? {}, n), off = source?.offset ?? 0;
    const sd = source ? loadedSource(source.id) : ownRun, t = wholeNow(sd, trace);
    if (!t && sd?.run?.long && sd.traces.some((x) => x.name === trace)) return undefined;
    return t ? { ...t, name: n, x: off ? t.x!.map((v) => v + off) : t.x! } : data?.traces[indexOf.get(n) ?? -1];
  };
  const isLong = (n: string) => {
    const { source } = signalSource(view ?? {}, n);
    return !!(source ? loadedSource(source.id) : ownRun)?.run?.long;
  };
  /** A signal's value between its samples, where those drawn are only an outline of it: read from the real ones. None: all are drawn. */
  const exactAt = (n: string, at: number): Promise<number | undefined> | undefined => {
    const { source, trace } = signalSource(view ?? {}, n), sd = source ? loadedSource(source.id) : ownRun, x = at - (source?.offset ?? 0);
    if (longMade.has(n)) return Promise.resolve(traceAt(data!.traces[indexOf.get(n)!]!, data!.x.values, at));
    if (!sd?.run?.long || sd.parts?.get(trace)?.all && !sd.parts.get(trace)!.range) return undefined;
    let y: number | undefined;
    return sd.run.load([trace], ([t]) => void (y = t && traceAt(t, sd.run!.plot.x.values, x)), [x, x]).then(() => y);
  };
  const bring = (names: string[]) => Promise.all(names.map((n) => {
    const { source, trace } = signalSource(view ?? {}, n), sd = source ? loadedSource(source.id) : ownRun;
    return sd && wholeOf(sd, [trace]).then(() => {
      const why = sd.failed?.get(trace);
      if (why) throw new Error(why);
    });
  }));
  const applyLater = useRef<(ops: PlotOp[], by?: string) => void>(() => undefined);
  const apply = useCallback(
    (ops: PlotOp[], by?: string) => {
      if (!data || !opsPlot) return;
      const lost = ops.flatMap((o) => (o.op === "difference" ? [o.a, o.b] : [])).map(stateOf).find((x) => x && "error" in x);
      if (lost && "error" in lost) return toast(lost.error);
      const far = ops.flatMap((o) => (o.op === "difference" ? [o.a, o.b] : [])).filter((n) => !traceNow(n) && (isLong(n) || "reading" in (stateOf(n) ?? {})));
      if (far.length) return void bring(far).then(() => applyLater.current(ops, by), (e: Error) => toast(e.message));
      // A difference (D0501: an op, no longer a bar control): the window computes the trace, then shows it.
      let against = opsPlot;
      const added: PlotTrace[] = [];
      for (const o of ops) {
        if (o.op !== "difference") continue;
        const name = differenceName(o.a, o.b);
        if (against.traces.some((t) => t.name === name)) continue;
        const a = traceNow(o.a), b = traceNow(o.b);
        if (a && b) added.push(differenceTrace({ ...data, traces: [a, b] }, 0, 1));
      }
      if (added.length) {
        setExtra((e) => [...e, ...added]);
        against = { traces: [...against.traces, ...added] };
      }
      setView((v) => {
        try {
          const next = applyPlotOps(v ?? firstView(data, p.show), ops, against, by, by ? undefined : personName());
          save(next);
          return next;
        } catch (e) {
          toast((e as Error).message);
          return v;
        }
      });
    },
    [data, opsPlot, indexOf, save],
  );
  applyLater.current = apply;
  // Agents' plot ops (view.plot): for the window with that title, else the one used last.
  useEffect(() => {
    if (!client) return;
    return client.on("plot", ({ ops, title, by, window }) => {
      // By its id (D0505, f1: view.plots), else by title, else the window used last.
      const mine = window ? window === me : title ? title === p.title || title === data?.title : lastActive === me || !lastActive;
      if (!mine) return;
      apply(ops, by.kind === "agent" ? `${by.model} (agent)` : undefined);
      if (by.kind === "agent") toast(`${by.model} changed the plot.`);
    });
  }, [client, apply, p.title, data?.title, me]);

  // ---------- A family (D0504's Plot all, batch 31 f12): the other points' files as sources, the same signals ticked ----------
  const familyKey = (p.family ?? []).join("\n");
  const familyTicked = useRef(new Set<string>());
  useEffect(() => {
    if (!p.family?.length || !view || !data) return;
    const missing = p.family.filter((f) => f !== fileId && !sources.some((s) => s.ref === f));
    if (missing.length) {
      apply(missing.map((ref) => ({ op: "source.add" as const, source: { kind: sourceKindOf(ref), ref, label: kbPathOf(ref) ? plotFileWhat(kbPathOf(ref)!).label : ref.split(/[/:]/).pop()! } })));
      return;
    }
    // Once a point's names are read: the window's own shown signals, ticked for it too.
    const own = shownList.filter((n) => !signalSource(view, n).source && !isComputedKey(n));
    const ops: PlotOp[] = [];
    for (const s of sources) {
      if (!p.family.includes(s.ref) || familyTicked.current.has(s.id)) continue;
      const sd = loadedSource(s.id);
      if (!sd) continue;
      familyTicked.current.add(s.id);
      for (const n of own) if (sd.traces.some((t) => t.name === n) && !shownList.includes(sourceSignal(s.id, n))) ops.push({ op: "add", signal: sourceSignal(s.id, n) });
    }
    if (ops.length) apply(ops);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [familyKey, data === undefined, view === undefined, sources, srcData]);

  // ---------- Reported to the session (D0505, f1): what this window shows, for agents' tools ----------
  const reportFile = kbPathOf(fileId) ? fileId : undefined;
  useEffect(() => {
    if (p.live) return;
    const label = reportFile ? plotFileWhat(kbPathOf(reportFile)!).label : undefined;
    plotWindows.set(me, { id: me, title: p.title ?? data?.title ?? "Plot", ...(reportFile ? { file: reportFile } : {}), ...(p.run ? { run: p.run } : {}), ...(p.plot ? { plot: p.plot } : {}), ...(label ? { label } : {}) });
    reportPlotWindows(client);
    return () => {
      plotWindows.delete(me);
      reportPlotWindows();
    };
  }, [me, reportFile, p.run, p.plot, p.title, data?.title, client, p.live]);

  // ---------- Zoom: each strip its own x and y (D0501) ----------
  const strips = view?.strips ?? [];
  // Dragging the line between two strips: the one above gets what the one below gives, every other keeps its height.
  const [sizes, setSizes] = useState<Record<string, number>>(), sizeFrom = useRef<Record<string, number>>({});
  const heightOf = (s: { id: string; height?: number }) => sizes?.[s.id] ?? s.height, sized = strips.some((s) => heightOf(s) !== undefined);
  const measureStrips = () => void (sizeFrom.current = Object.fromEntries([...(root.current?.querySelectorAll<HTMLElement>(".plot-strip") ?? [])].map((e) => [e.dataset["strip"]!, e.offsetHeight])));
  const sizeStrips = (k: number, px: number) => {
    if (!px && !sizesRef.current) return; // only touched
    const from = sizeFrom.current, a = strips[k - 1]!.id, b = strips[k]!.id, all = Object.values(from), mean = all.reduce((n, x) => n + x, 0) / all.length;
    const by = Math.max(LEAST_STRIP - from[a]!, Math.min(from[b]! - LEAST_STRIP, px));
    if (from[a]! + from[b]! < 2 * LEAST_STRIP || !mean) return;
    const next = Object.fromEntries(Object.entries({ ...from, [a]: from[a]! + by, [b]: from[b]! - by }).map(([id, h]) => [id, Math.max(0.2, Math.min(10, Math.round((h / mean) * 1000) / 1000))]));
    sizesRef.current = next;
    setSizes(next);
  };
  const sizesRef = useRef<Record<string, number>>(undefined);
  const keepSizes = (to = sizesRef.current) => {
    if (to) apply(strips.filter((s) => to[s.id]).map((s) => ({ op: "strip", strip: s.id, height: to[s.id]! })));
    sizesRef.current = undefined;
    setSizes(undefined);
  };
  const zoom = useRef<{ x: Record<string, Range>; y: Record<string, Record<string, Range>> }>({ x: {}, y: {} });
  const plots = useRef(new Map<string, uPlot>());
  const stripSignals = useRef(new Map<string, string[]>());
  stripSignals.current = new Map(strips.map((s) => [s.id, s.signals]));
  // Fit rounds out to ticks (D0464): a fitted axis starts and ends on a labelled tick (not on a log axis). A strip fits its own signals' x.
  const fullXOf = (signals: string[]): Range | undefined => {
    if (!aligned || !aligned.x.length) return undefined;
    let lo = Infinity, hi = -Infinity;
    for (const n of signals) {
      const ys = aligned.ys[indexOf.get(n) ?? -1];
      if (!ys) continue;
      let i = 0, j = ys.length - 1;
      while (i <= j && ys[i] === null) i++;
      while (j >= i && ys[j] === null) j--;
      if (i <= j) {
        lo = Math.min(lo, aligned.x[i]!);
        hi = Math.max(hi, aligned.x[j]!);
      }
    }
    if (!(lo < hi)) {
      lo = aligned.x[0]!;
      hi = aligned.x[aligned.x.length - 1]!;
    }
    return data?.x.log ? { min: lo, max: hi } : fitRange(lo, hi, 8);
  };
  const fullXRef = useRef(fullXOf);
  fullXRef.current = fullXOf;
  function redraw() {
    for (const [id, u] of plots.current) {
      const x = zoom.current.x[id] ?? fullXRef.current(stripSignals.current.get(id) ?? []);
      if (x) u.setScale("x", x);
    }
  }
  /** Long runs: the part each strip shows now, in more detail where there is more (D0587). */
  const lookCloser = () => {
    for (const s of stripsRef.current) {
      const x = zoom.current.x[s.id];
      if (!x) continue;
      for (const n of s.signals) {
        const { source, trace } = signalSource(view ?? {}, n), sd = source ? loadedSource(source.id) : ownRun, off = source?.offset ?? 0;
        if (longMade.has(n)) {
          const t = data!.traces[indexOf.get(n)!]!, range = nextPart([x.min, x.max], endsOf(t.x ?? data!.x.values), near[n] ?? {}, !!data!.x.log);
          if (range) setNear((v) => ({ ...v, [n]: { range } }));
        } else if (sd?.run?.long) closer(sd, trace, [x.min - off, x.max - off]);
      }
    }
  };
  const lookRef = useRef(lookCloser);
  lookRef.current = lookCloser;
  // The zoom the view gave last: a strip zoomed here since keeps its zoom when the view changes (plot-zoom-merge.ts, batch 41 fx2).
  const fromView = useRef<StripZoom>({ x: {}, y: {} });
  useEffect(() => {
    const { view: given, zoom: next } = zoomFromView(strips, zoom.current, fromView.current);
    fromView.current = given;
    zoom.current = next;
    redraw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(strips.map((s) => [s.id, s.x ?? null, s.y ?? null]))]);
  const longKey = `${[...longMade].join("\n")}|${runs.map((sd) => sd.times ?? 0).join()}|${JSON.stringify(strips.map((s) => [s.signals, s.x ?? null]))}`;
  useEffect(() => lookRef.current(), [longKey]);
  const commitTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const stripsRef = useRef(strips);
  stripsRef.current = strips;
  const applyRef = useRef(apply);
  applyRef.current = apply;
  const commitZoom = () => {
    redraw();
    clearTimeout(commitTimer.current);
    commitTimer.current = setTimeout(() => {
      lookRef.current();
      const z0 = zoom.current;
      applyRef.current(stripsRef.current.map((s): PlotOp => ({ op: "zoom", strip: s.id, x: z0.x[s.id] ?? null, y: Object.keys(z0.y[s.id] ?? {}).length ? z0.y[s.id]! : null })));
    }, 300);
  };
  // The strip under the mouse: Fit (F) fits it alone; elsewhere, every strip (D0501).
  // A shared scope begins as its screen: ten divisions round the trigger (a choice; the trace is longer), and again when
  // its time per division changes. Fit shows all of the trace, and what the person zooms stays.
  const perDiv = shared ? scope?.frame.settings.timebase : undefined;
  const drawn = !!data && strips.length > 0;
  useEffect(() => {
    if (!perDiv || !drawn) return;
    const all = fullXRef.current(stripsRef.current[0]?.signals ?? []);
    const x = { min: Math.max(-5 * perDiv, all?.min ?? -Infinity), max: Math.min(5 * perDiv, all?.max ?? Infinity) };
    if (x.min < x.max) applyRef.current([{ op: "zoom", x }]);
  }, [perDiv, drawn]);
  const hoverStrip = useRef<string | undefined>(undefined);
  const fit = (only?: string) => {
    const ids = only ? [only] : stripsRef.current.map((s) => s.id);
    for (const id of ids) {
      delete zoom.current.x[id];
      delete zoom.current.y[id];
    }
    // setScale (in redraw) re-ranges y too; uPlot's redraw(…, true) would put back the x it had (it re-sets x to its current range).
    redraw();
    applyRef.current(only ? [{ op: "zoom", strip: only, x: null, y: null }] : [{ op: "zoom", x: null, y: null }]);
  };
  const fitRef = useRef(fit);
  fitRef.current = fit;

  const [locks, setLocks] = useState<{ zoom: PlotLock; pan: PlotLock }>(PLOT_LOCK_DEFAULTS);
  const mouse = useMemo(() => resolvePlotMouse(z.prefs.plotMouse), [z.prefs.plotMouse]);
  const notation: TickNotation = view?.notation === "sci" ? "sci" : "si";
  const notationRef = useRef(notation);
  notationRef.current = notation;

  // ---------- Measure (M, D0501): drag, or click then Ctrl+click; kept at once ----------
  const [measuring, setMeasuring] = useState(false);
  const measuringRef = useRef(measuring), phone = usePhoneLayout();
  measuringRef.current = measuring;
  const [pending, setPending] = useState<PlotPoint>();
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const [selected, setSelected] = useState<string>();
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const measurementsRef = useRef(view?.measurements ?? []);
  measurementsRef.current = view?.measurements ?? [];
  useEffect(() => {
    for (const u of plots.current.values()) u.redraw(false, true);
  }, [pending, selected, view?.measurements, notation, measuring]);
  const unitOfSignal = (n: string) => about.get(n)?.unit;
  const keepMeasurement = (a: PlotPoint, b?: PlotPoint) => {
    if (!data) return;
    if (b && b.signal === a.signal && b.x === a.x && b.y === a.y) return;
    const ua = unitOfSignal(a.signal), ub = b ? unitOfSignal(b.signal) : undefined;
    const n = Math.max(0, ...measurementsRef.current.map((m) => Number(m.name?.match(/^Δ (\d+)$/)?.[1] ?? 0))) + 1;
    const id = `m${Date.now().toString(36)}${n}`;
    const src = signalSource(view ?? {}, a.signal).source;
    apply([{ op: "measure", measurement: { id, name: `Δ ${n}`, a, ...(b ? { b } : {}), ...(data.x.unit ? { xUnit: data.x.unit } : {}), ...(ua && (!b || ub === ua) ? { yUnit: ua } : {}), source: src ? `${src.kind} ${src.ref}` : p.run ? `run ${p.run}` : fileId ?? data.title ?? p.title ?? "plot", by: personName(), at: new Date().toISOString() } }]);
    setSelected(id);
  };
  const onMeasure = (a: PlotPoint, b: PlotPoint | undefined, ctrl: boolean) => {
    if (b) {
      setPending(undefined);
      keepMeasurement(a, b);
    } else if (ctrl && pendingRef.current) {
      const first = pendingRef.current;
      setPending(undefined);
      keepMeasurement(first, a);
    } else setPending(a);
  };
  /** Its label: tapped (selected, and then its ×), or dragged out of the way. */
  const onTag = (id: string | undefined, did: "select" | "remove" | { x: number; y: number }) => {
    const m = measurementsRef.current.find((x) => x.id === id);
    if (did === "remove") return m && removeMeasurement(m.id);
    if (did === "select") return setSelected(m?.id);
    if (m) apply([{ op: "measure", measurement: { ...m, tag: did } }]);
  };
  const removeMeasurement = (id: string) => {
    apply([{ op: "unmeasure", id }]);
    if (selectedRef.current === id) setSelected(undefined);
  };

  // Keys (b15, D0513): F fits, M measures, Esc stops, Delete removes the selected measurement, in the window under the
  // mouse or the one just opened, with no click first. Ben, 2026-12-11: "plot window has bug where fit hotkey 'F'
  // doesn't work when i open something up. I'd need to manually click fit button once." Before, they listened on this
  // element, so they fired only while the focus was inside it: opening a run left the focus where it was (Files, the
  // Simulation window, Open…). Now on the window (capture, as the layout's Fit key, BoardPanel): this Plot takes a key
  // when the pointer is over it, the focus is in it, or it opened something last and no click went elsewhere (outside its
  // dock frame) since,
  // unless the pointer is over another drawing (a schematic or layout canvas, whose own F it is). Never while typing or
  // with a dialog (Open…, the hotkey index) up.
  const root = useRef<HTMLDivElement>(null);
  const keys = useRef({ over: false, elsewhere: false });
  const armKeys = () => {
    armedPlot = me;
    const el = root.current;
    const active = el?.ownerDocument.activeElement as HTMLElement | null | undefined;
    // Opening something focuses the Plot, unless the person is typing somewhere (the chat).
    if (el && !(active && typingIn(active))) el.focus({ preventScroll: true });
  };
  useEffect(() => {
    const el = root.current;
    const win = el?.ownerDocument.defaultView;
    if (!el || !win) return;
    const k = keys.current;
    const over = (e: PointerEvent) => {
      const t = e.target as Element | null;
      k.over = !!t && el.contains(t);
      k.elsewhere = !k.over && !!t?.closest?.("canvas");
    };
    const down = (e: Event) => {
      // A click on the Plot's own frame (its tab, Maximise) isn't elsewhere; nor is the focus moving into it.
      const frame = el.closest(".dv-groupview") ?? el;
      if (!frame.contains(e.target as Node) && armedPlot === me) armedPlot = undefined;
    };
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || !el.isConnected) return;
      if (typingIn(e.target) || el.ownerDocument.querySelector(".help")) return;
      const focused = el.contains(el.ownerDocument.activeElement);
      if (!(k.over || focused || (armedPlot === me && !k.elsewhere))) return;
      const key = e.key.toLowerCase();
      if (key === "f") fitRef.current(hoverStrip.current);
      else if (key === "m") setMeasuring((m) => !m);
      // Esc belongs to an open context menu or a pinned line card first (they listen lower down, batch 33 X review).
      else if (e.key === "Escape" && (pendingRef.current || measuringRef.current) && !el.ownerDocument.querySelector(".ctx-menu, .bundle-card.pinned")) {
        if (pendingRef.current) setPending(undefined);
        else setMeasuring(false);
      } else if ((e.key === "Delete" || e.key === "Backspace") && selectedRef.current) removeRef.current(selectedRef.current);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    win.addEventListener("pointerover", over, true);
    win.addEventListener("pointerdown", down, true);
    win.addEventListener("keydown", key, true);
    // Tab or a click moving the focus somewhere else is "elsewhere" too (batch 33 X review, finding 1).
    win.addEventListener("focusin", down, true);
    trackOpenGestures(win);
    return () => (win.removeEventListener("pointerover", over, true), win.removeEventListener("pointerdown", down, true), win.removeEventListener("keydown", key, true), win.removeEventListener("focusin", down, true));
  }, [data !== undefined]);
  // A new file or run in this window is "the one just opened", when a person opened it (not an agent, a restored layout).
  const askedByPerson = useRef(false);
  useEffect(() => {
    askedByPerson.current = openedByPerson();
  }, [fileId, p.run]);
  useEffect(() => {
    if (data !== undefined && askedByPerson.current) {
      askedByPerson.current = false;
      armKeys();
    }
  }, [fileId, p.run, data !== undefined]);
  const removeRef = useRef(removeMeasurement);
  removeRef.current = removeMeasurement;
  useEffect(() => {
    if (!measuring) setPending(undefined);
  }, [measuring]);

  // ---------- The signal tree (the legend) ----------
  const [query, setQuery] = useState("");
  // ---------- Names (D0502): V(IN) on chips and in the strip, /IN with what it is on hover, /IN in an export ----------
  const traceOfName = (name: string) => {
    const src = view ? signalSource(view, name) : undefined;
    return { trace: src?.source ? src.trace : name, unit: about.get(name)?.unit };
  };
  /** A signal's flat name (D0505): /IN, /amp/FB, /amp/U1.OUT; a computed trace by its name (D0503); a column as it is. */
  const flatOf = (name: string) => {
    const id = computedIdOf(name);
    if (id !== undefined) return computedList.find((c) => c.id === id)?.name ?? name;
    const t = traceOfName(name);
    return flatOfTrace(t.trace, sigCtx, t.unit);
  };
  /** What a signal is called where it's shown: its alias in this plot (D0505), else its flat name. */
  const nameOf = (name: string) => view?.aliases?.[name] ?? flatOf(name);
  /** Its V or I badge (D0505), when it is a voltage or a current. */
  const badgeOfName = (name: string): "V" | "I" | undefined => {
    if (computedIdOf(name) !== undefined) return undefined;
    const t = traceOfName(name);
    const sig = fromTraceName(t.trace, sigCtx, t.unit);
    return sig ? badgeOf(sig) : t.unit === "V" ? "V" : t.unit === "A" ? "I" : undefined;
  };
  /** An exported column (D0502): the path from the simulated cell, "/IN"; a source's keeps its source id ("a:/IN"). */
  const csvName = (t: PlotTrace) => {
    if (computedIdOf(t.name) !== undefined) return nameOf(t.name);
    const src = view ? signalSource(view, t.name) : undefined;
    const path = pathOfTrace(traceOfName(t.name).trace, sigCtx, t.unit);
    return src?.source ? `${src.source.id}:${path}` : path;
  };
  const hoverOfName = (name: string) => {
    const t = traceOfName(name);
    const sig = fromTraceName(t.trace, sigCtx, t.unit);
    return sig ? signalHoverText(sig, { ctx: sigCtx }) : t.trace;
  };

  // The file's own cell (D0505, f5): its sheets and parts are the tree's hierarchy and the pins for the names. A run kept
  // in the open cell's memory (no folder, an old window) is that cell's, the one case read from the open cell.
  const design = useMemo(() => (p.run ? designSheets(z.project, z.instances, z.sheetName, z.netlist, run) : { sheets: names?.sheets ?? [], nets: names?.nets ?? [] }), [p.run, p.run ? z.project : undefined, p.run ? z.netlist : undefined, run, names]);
  const sigCtx = useMemo((): SignalContext => contextOf(design.sheets), [design]);
  const tree = useMemo(() => {
    if (!stable) return [];
    const traces = [...stable.traces, ...extra];
    // A simulation's signals (a run in the design, or a run's out.raw, D0124) go along the open design's hierarchy.
    const simLike = !!p.run || traces.some((t) => /^[VI]\(/.test(t.name));
    const d = simLike ? design : { sheets: [], nets: [] };
    const channels = !p.run && traces.every((t) => /^CH\d/i.test(t.name));
    // A run's own elements that aren't parts of its cell (a deck's Bsum, Tdly) say so (f5), not "Other signals".
    const otherLabel = channels ? "Channels" : names?.run || p.run ? "In this deck only" : undefined;
    return signalTree({ traces, sheets: d.sheets, nets: d.nets, ...(otherLabel ? { otherLabel } : {}) });
  }, [stable, extra, p.run, design, names]);
  const shown = useMemo(() => new Set(shownList), [view]);
  const unsaved = useMemo(() => unsavedCount(tree), [tree]);
  const [rerunning, setRerunning] = useState(false);
  const rerunSaveAll = async () => {
    // The same simulation again: its sim file (D0124) when known, else the run's analysis.
    const sim = names?.run?.sim ?? run?.sim;
    if (!client || (!run && !sim)) return;
    setRerunning(true);
    try {
      const r = await client.call("sim.run", { ...(sim ? { sim } : { analysis: run!.analysis as never, ...(run!.step ? { step: run!.step } : {}) }), saveAll: true, why: "save all, to browse every node" });
      if (r.run.error) throw new Error(r.run.error);
      const title = `${sim ?? r.run.plots[0]?.title ?? "Simulation"} (save all)`;
      // By its knowledge base path (D0505 review fix 2), not as a file of whatever cell is open.
      const kb = r.run.dir ? kbPathOf((await client.call("plot.runFile", { run: r.run.uuid }).catch(() => ({}) as { file?: string })).file) : undefined;
      window.dispatchEvent(new CustomEvent("zhinu-tab", { detail: kb ? { tab: "plot", kbFile: kb, title } : r.run.dir ? { tab: "plot", fileId: `disk:design:${r.run.dir}/out.raw`, title } : { tab: "plot", run: r.run.uuid, plot: p.plot ?? 0, title } }));
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setRerunning(false);
    }
  };

  // ---------- Import (D0501): a source added to this window ----------
  const importSource = (req: OpenTab | { local: File }) => {
    if ("local" in req) {
      const f = req.local;
      if (f.size > 64 * 1024 * 1024) return toast(`${f.name} is ${Math.round(f.size / 1048576)} MB: put it in the knowledge base and import it from there, so the server reads it by range`);
      void f.arrayBuffer().then((buf) => {
        const bytes = new Uint8Array(buf);
        // The same file again into a source that lost it on a reload: that source reads it again, its ticks and styles kept.
        const stale = sources.find((s) => s.ref.startsWith("local:") && !localFiles.has(s.ref) && (s.label ?? "") === f.name);
        if (stale) {
          localFiles.set(stale.ref, { name: f.name, bytes });
          setLocalTick((n) => n + 1);
          return;
        }
        // Unique across page loads (a reload starts localSeq again), so a new import is never taken for an old one.
        const ref = `local:${Date.now().toString(36)}-${++localSeq}:${f.name}`;
        localFiles.set(ref, { name: f.name, bytes });
        apply([{ op: "source.add", source: { kind: sourceKindOf(f.name), ref, label: f.name } }]);
      });
      return;
    }
    // A file by its path (D0505): a run's as what it is ("tran · 04:31 · divider").
    const id = fileIdOf(req);
    if (id) apply([{ op: "source.add", source: { kind: sourceKindOf(id), ref: id, label: kbPathOf(id) ? plotFileWhat(kbPathOf(id)!).label : id.split(/[/:]/).pop()! } }]);
  };
  // Open… (F's shared dialog, Q0017): a file picked becomes a source; the window's own file isn't added twice.
  const [opening, setOpening] = useState(false);
  const openRef = useRef(() => setOpening(true));
  const openChoice = (c: OpenChoice) => {
    setOpening(false);
    const id = fileIdOfChoice(c);
    if (id === fileId) return toast("That file is this window's own.");
    importSource({ tab: "plot", fileId: id });
    // A run's Plot all (b16): every point's file, each a source.
    if (c.place === "kb") for (const f of c.also ?? []) importSource({ tab: "plot", kbFile: f });
    armKeys();
  };
  // Line up a source's first edge with the window's first trace (what "line up edges" did, D0501: now a source's menu).
  const lineUp = async (s: PlotSource) => {
    const sd = loadedSource(s.id);
    const other = sd?.traces.find((t) => !t.kind || t.kind === "samples" || t.kind === "function");
    try {
      if (sd && other) await Promise.all([wholeOf(sd, [other.name]), ownRun && stable?.traces[0] && wholeOf(ownRun, [stable.traces[0].name])]);
    } catch (e) {
      return toast((e as Error).message);
    }
    const first = (stable?.traces[0] && wholeNow(ownRun, stable.traces[0].name)) ?? (ownRun ? undefined : stable?.traces[0]);
    const ot = sd && other && (sd.run?.long ? wholeNow(sd, other.name) : columnOf(sd, other.name));
    if (!first || !ot || !stable) return toast("Nothing to line up: tick a signal of each first");
    const fin = first.y.filter(Number.isFinite);
    const level = fin.reduce(([lo, hi], v) => [Math.min(lo, v), Math.max(hi, v)] as const, [Infinity, -Infinity] as const).reduce((a, v) => a + v / 2, 0);
    const a = firstCrossing(first.x ?? stable.x.values, first.y, level);
    const b = firstCrossing(ot.x!, ot.y, level);
    if (a === undefined || b === undefined) return toast("No edge through the middle of the first trace's range to line up");
    apply([{ op: "source.offset", id: s.id, offset: a - b }]);
  };

  // ---------- Export (D0464): the shown traces as CSV, units in the header, provenance in # lines ----------
  const exportCsv = async () => {
    if (!data) return;
    const missing = [...shown].filter((n) => stateOf(n));
    if (missing.some((n) => "reading" in stateOf(n)!)) return toast("Some signals are still being read: export again in a moment");
    try {
      const who = personName(), far = [...shown].filter((n) => isLong(n) && indexOf.has(n));
      // A long run's signals are written with every sample, not those drawn.
      if (far.length) await bring(far);
      const whole = new Map(far.map((n) => [n, traceNow(n)]));
      const csv = plotToCsv(far.length ? { ...data, traces: data.traces.map((t) => whole.get(t.name) ?? t) } : data, { name: csvName, traces: [...shown].filter((n) => indexOf.has(n)), provenance: [`${data.title ?? p.title ?? "plot"}`, `from ${p.run ? `simulation run ${p.run}` : fileId ?? "data sent to this window"}${sources.length ? `, with ${sources.map((s) => s.label ?? s.ref).join(", ")}` : ""}`, `exported by ${who}, ${new Date().toISOString()} (Zhinü)`] });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
      a.download = `${(data.title ?? p.title ?? "plot").replace(/[^\w.-]+/g, "_")}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      if (missing.length) toast(`Without ${missing.map(nameOf).join(", ")}: couldn't be read`);
    } catch (e) {
      toast((e as Error).message);
    }
  };
  // The window's own source, for the tree's first node: "tran 04:31 · simulation", "ch1.csv · capture".
  const whatTitle = data?.title ?? p.title?.replace(/^Plot: /, "") ?? "Plot";
  const whatWhen = p.live ? (gone ? "last frame" : "live") : run?.at ? run.at.slice(11, 16) : undefined;
  const ownPathKb = kbPathOf(fileId);
  const ownLabel = run ? `${run.sim ?? run.analysis.kind} ${run.at.slice(11, 16)}` : p.live ? p.live.name : ownPathKb ? plotFileWhat(ownPathKb).label : fileId ? fileId.split(/[/:]/).pop()! : whatTitle;
  const ownKind = run || /\.raw$/i.test(fileId ?? "") ? "simulation" : p.live ? "live" : fileId ? (sourceKindOf(fileId) === "capture" ? "capture" : "file") : "data";

  // ---------- Alias card (D0505): a double-click on a chip; this plot only ----------
  const [aliasing, setAliasing] = useState<{ signal: string; x: number; y: number }>();

  // ---------- Style card (one at a time, from a colour square) ----------
  const [styling, setStyling] = useState<{ signal: string; x: number; y: number }>();
  // A signal keeps the colour it was given (D0505, Ben: "retain their color blocks, even if show is unchecked"): its place
  // among the window's own signals, then each source's, then the computed ones, never the order things were ticked in.
  const colourIndex = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of stable?.traces ?? []) if (!m.has(t.name)) m.set(t.name, m.size);
    for (const t of extra) if (!m.has(t.name)) m.set(t.name, m.size);
    for (const src of sources) for (const t of loadedSource(src.id)?.traces ?? []) m.set(sourceSignal(src.id, t.name), m.size);
    for (const c of computedList) m.set(computedKey(c.id), m.size);
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stable, extra, sources, srcData, computedList]);
  const colourOf = (signal: string) => view?.styles[signal]?.color ?? COLOURS[(colourIndex.get(signal) ?? indexOf.get(signal) ?? 0) % COLOURS.length]!;
  const openStyle = (signal: string, at: { left: number; bottom: number }) => {
    const r = root.current!.getBoundingClientRect();
    setStyling((s) => (s?.signal === signal ? undefined : { signal, x: Math.max(4, Math.min(at.left - r.left, r.width - 240)), y: at.bottom - r.top + 4 }));
  };
  const kindOf = (signal: string): TraceKind => {
    const t = about.get(signal);
    if (t) return traceKind(t);
    const { source, trace } = signalSource(view ?? {}, signal);
    return (source && loadedSource(source.id)?.traces.find((x) => x.name === trace)?.kind) ?? "samples";
  };

  // A narrow window starts with its signal list folded, so the curves get the room (D0531 for a Run's; batch 49 for any,
  // below 440 px, where less than half would be left for them); Signals shows it.
  const [narrowed, setNarrowed] = useState(false);
  const [listed, setListed] = useState<boolean>();
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const see = new ResizeObserver(() => setNarrowed(el.clientWidth > 0 && el.clientWidth < (p.follows ? 560 : 440)));
    see.observe(el);
    return () => see.disconnect();
  }, [p.follows, big, data !== undefined]);
  const list = listed ?? !(narrowed && strips.length);

  const lineOf = (signal: string) => {
    const t = data?.traces[indexOf.get(signal) ?? -1];
    return !!data && !!t && looksDigital(t.x ?? data.x.values, t.y);
  };

  // Ctrl+wheel anywhere over the Plot window (a chip row, the gap between strips, the signals, the bars) is never the
  // page's zoom (D0501 review; batch 32 g1): over a strip's plot it zooms (Strip), elsewhere here it does nothing. The
  // root's `data-own-zoom` keeps the shell's page zoom (window-zoom.ts) out of it; this stops the browser's own.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const stop = (e: WheelEvent) => (e.ctrlKey || e.metaKey) && e.preventDefault();
    el.addEventListener("wheel", stop, { passive: false });
    return () => el.removeEventListener("wheel", stop);
  }, [data !== undefined, big]);

  // ---------- Commands (D0262): the hotkey index finds them by their words ----------
  useEffect(
    () =>
      registerCommands([
        { id: "plot.fit", title: "Fit the plot (the strip under the mouse, or every strip)", words: ["zoom all", "reset zoom", "fit"], key: "f", where: "Plot", kind: "view", run: () => fitRef.current(hoverStrip.current) },
        { id: "plot.measure", title: "Measure on the plot: click a point and drag, or click then Ctrl+click", words: ["delta", "cursor", "difference between points", "ruler"], key: "m", where: "Plot", kind: "view", run: () => setMeasuring((m) => !m) },
        { id: "plot.difference", title: "Difference of two traces (ask the chat: “plot OUT minus IN”)", words: ["subtract", "a minus b", "difference trace"], where: "Plot", run: () => toast("Ask in the chat, e.g. “plot V(/OUT) minus V(/IN)”: the agent sends a difference op to this window.") },
        { id: "plot.overlay", title: "Open… another run or file to compare (a source's right-click lines up its first edge)", words: ["overlay", "compare", "line up edges", "open csv", "import", "open"], where: "Plot", run: () => openRef.current() },
      ]),
    [],
  );

  const onDropStrip = (e: React.DragEvent, strip: string, index?: number) => {
    const s = e.dataTransfer.getData(DRAG_TYPE);
    if (!s) return;
    e.preventDefault();
    e.stopPropagation();
    const signals = s.split("\n").filter(Boolean);
    apply(signals.map((signal) => (shown.has(signal) ? { op: "move" as const, signal, strip, ...(index !== undefined ? { index } : {}) } : { op: "add" as const, signal, strip })));
  };

  // The Plot button's empty window (batch 26 d13): Import…, the recent runs and captures.
  if (p.follow) return <LivePlot />;
  if (over) return <div className="wb-message" data-testid="share-over">{over}</div>;
  if (!p.data && !p.run && !fileId && !p.live && !loaded) return <PlotEmpty onSwitch={p.onSwitch} />;
  if (big && client) return <BigPlotView info={big} client={client} title={p.title} dark={z.dark} />;
  // What to do next: beside its button, and on a phone under the drawing, since the menu with the button is closed then.
  const measureHint = measuring && (
    <span className={`muted plot-hint${phone ? " alone" : ""}`}>
      <span role="status">{pending
        ? `From ${nameOf(pending.signal)}: ${fingerFirst() ? "touch" : "Ctrl+click"} a second point${fingerFirst() ? "" : " (Esc: drop it)"}`
        : fingerFirst() ? "Touch a point, then a second one" : "Click a point and drag, or click then Ctrl+click a second (Esc: stop)"}</span>
      {fingerFirst() && <button type="button" className="mini" onClick={() => (setPending(undefined), setMeasuring(false))}>Stop measuring</button>}
    </span>
  );
  return (
    <div
      ref={root}
      className="wb plot-panel"
      data-own-zoom
      tabIndex={-1}
      data-traces={data ? data.traces.length + (ownRun ? ownRun.traces.length - ownTraces.length : 0) : 0}
      data-shown={shown.size}
      data-strips={strips.length}
      data-measuring={measuring ? 1 : 0}
      {...(p.live ? { "data-frames": frames } : {})}
      onPointerDown={() => lastActive !== me && ((lastActive = me), reportPlotWindows())}
      onFocus={() => lastActive !== me && ((lastActive = me), reportPlotWindows())}
    >
      {/* The top bar (D0501, mockup plot-window-batch-30): what is shown, Import…, Export…. */}
      <div className="wb-bar plot-bar">
        <strong className="plot-title" title={whatWhen ? `${whatTitle}, ${whatWhen}` : whatTitle}>{whatTitle}{whatWhen && <span className="muted plot-when"> · {whatWhen}</span>}</strong>
        {p.live && (
          <span className="plot-seg" role="group" aria-label="Live">
            <span className="muted" aria-live="off">{gone ? "last frame, connection lost" : paused ? "paused" : shared ? "live" : `live, ${fps} frames/s`}</span>
            <button className={`chip${paused ? "" : " on"}`} aria-pressed={!paused} onClick={() => setPaused((x) => !x)}>{paused ? "Resume" : "Pause"}</button>
            {(!shared || (client?.hello.access?.level ?? "owner") !== "viewer") && <button className="mini primary" disabled={gone} onClick={keepFrame} title="Keep a frame as a capture (with the scope, its settings and who)">Keep frame</button>}
          </span>
        )}
        {ownRun?.run?.every && <span className="muted" title={`The run has more points than this window draws for each signal. A short pulse between two of them isn't seen.`}>{everyWord(ownRun.run.every)}</span>}
        <span className="plot-grow" />
        {(p.follows || narrowed || listed !== undefined) && data && <button className={`chip${list ? " on" : ""}`} aria-pressed={list} onClick={() => setListed(!list)} title="The list of signals, to tick more or fewer">Signals</button>}
        <button className={`chip${opening ? " on" : ""}`} onClick={() => setOpening(true)} title="Open a run or a file into this window, beside what it shows: names first, a signal's data when you tick it">Open…</button>
        {opening && client && createPortal(<OpenDialog client={client} title="Open a run or file" accept={plotAccept} placeholder="Filter: tran, divider, .csv…" {...(z.cellInKb ? { near: z.cellInKb } : {})} onClose={() => setOpening(false)} onOpen={openChoice} />, document.body)}
        <button className="chip" onClick={exportCsv} disabled={!data || !shown.size} title="Save the shown traces as CSV (units in the header, where they came from in # lines)">Export…</button>
      </div>
      {shared && client && <Suspense fallback={null}><SharedScopeStrip client={client} id={p.live!.id} frame={scope?.frame} got={scope?.got} middle={middle} onFit={() => setPaused(false)} /></Suspense>}
      <div className="wb-body plot-main">
        {data && view && list && (
          <aside className="plot-signals" aria-label="Signals and legend">
            <input type="search" placeholder="Search signals" aria-label="Search signals" value={query} onChange={(e) => setQuery(e.target.value)} />
            {/* Re-run with save all (f5): not for a scratch run, and only on the cell open now (sim.run runs that one). */}
            {((p.run && run) || (names?.run?.sim && !names.run.scratch && names.cell?.dir === z.cellInKb)) && data.saved !== "all" && unsaved > 0 && (
              <div className="plot-saveall">
                <span>{unsaved} signal{unsaved === 1 ? "" : "s"} not saved in this run.</span>
                <button className="mini primary" onClick={() => void rerunSaveAll()} disabled={rerunning || !client} title="Simulate again keeping every node voltage and device current (bigger results)">{rerunning ? "Simulating…" : "Re-run with save all"}</button>
              </div>
            )}
            <SourceTree
              query={query}
              own={{ label: ownLabel, kind: ownKind, nodes: tree }}
              sources={sources.map((s) => {
                const d = srcData[s.id];
                return { source: s, ...(d && "error" in d ? { error: d.error } : {}), ...(d && !("error" in d) ? { data: d } : {}) };
              })}
              shown={shown}
              view={view}
              colourOf={colourOf}
              nameOf={nameOf}
              kindOf={kindOf}
              params={(n) => data.traces[indexOf.get(n) ?? -1]?.params}
              loaded={(n) => indexOf.has(n) || (!ownRun && !signalSource(view, n).source)}
              failed={(n) => { const st = stateOf(n); return st && "error" in st ? st.error : undefined; }}
              styling={styling?.signal}
              onToggle={(signal, on) => apply([on ? { op: "add", signal } : { op: "remove", signal }])}
              onAddAll={(signals) => apply(signals.filter((s) => !shown.has(s)).slice(0, 40).map((signal) => ({ op: "add", signal })))}
              onStyle={openStyle}
              onSource={{
                remove: (s) => apply([{ op: "source.remove", id: s.id }]),
                offset: (s, offset) => apply([{ op: "source.offset", id: s.id, offset }]),
                lineUp,
              }}
              xUnit={data.x.unit ?? ""}
              measurements={view.measurements ?? []}
              selected={selected}
              onSelect={(id) => (setSelected(id), root.current?.focus())}
              onRemoveMeasurement={removeMeasurement}
              fmt={(v, unit) => `${siFormat(v, 4)}${unit ?? ""}`}
              computed={computedList.map((c) => ({ trace: c, ...(results[c.id]?.answer ? { answer: results[c.id]!.answer! } : {}) }))}
              card={card}
              onCard={(id) => setCard((c) => (c === id ? undefined : id))}
            />
          </aside>
        )}
        <div className="plot-box plot-strips" onDragOver={(e) => e.dataTransfer.types.includes(DRAG_TYPE) && e.preventDefault()} onDrop={(e) => onDropStrip(e, "new")}>
          {error && <div className="wb-message error" role="alert">{/^Nothing to plot/.test(error) ? said(error) : `This can't be plotted: ${error}`}</div>}
          {!data && !error && <div className="wb-message">{p.run ? "That simulation run isn't in the cell any more." : "Reading the signals' names…"}</div>}
          {data && !strips.length && <div className="wb-message">Nothing plotted. Tick signals on the left, or drag them here.</div>}
          {data && aligned && view &&
            strips.map((s, k) => (
              <div key={s.id} className="plot-strip" data-strip={s.id} {...(sized ? { "data-sized": "" } : {})} style={sized ? { flex: `${heightOf(s) ?? 1} 0 0px`, "--high": heightOf(s) ?? 1 } as React.CSSProperties : undefined} onMouseEnter={() => (hoverStrip.current = s.id)} onMouseLeave={() => hoverStrip.current === s.id && (hoverStrip.current = undefined)} onDragOver={(e) => e.dataTransfer.types.includes(DRAG_TYPE) && e.preventDefault()} onDrop={(e) => onDropStrip(e, s.id)}>
                {k > 0 && <Splitter orientation="horizontal" label={`Resize strips ${k} and ${k + 1}`} onStart={measureStrips} onDrag={(px) => sizeStrips(k, px)} onDone={() => keepSizes()} onReset={() => keepSizes(Object.fromEntries(strips.map((x) => [x.id, 1])))} />}
                <div className="plot-legend">
                  {s.signals.map((name, i) => {
                    const st = view.styles[name] ?? {};
                    const t = data.traces[indexOf.get(name) ?? -1];
                    const kind = kindOf(name);
                    const src = signalSource(view, name).source ? signalSource(view, name) : undefined;
                    return (
                      <span
                        key={name}
                        className={`chip plot-chip${st.visible === false ? " hidden" : " on"}${t ? "" : " loading"}`}
                        draggable
                        data-signal={name}
                        title={isComputedKey(name) ? `${nameOf(name)}, computed: click for its card (formula and Python), right-click for colour and style${view.by?.[name] ? `. Added by ${view.by[name]}` : ""}${t ? "" : results[computedIdOf(name)!]?.answer ? `. ${results[computedIdOf(name)!]!.answer!.error ?? ""}` : ". Computing…"}` : `${view.aliases?.[name] ? `${view.aliases[name]}\n` : ""}${hoverOfName(name)}\nClick to hide or show, double-click for its alias, right-click for colour and style, drag to another strip${view.by?.[name] ? `. Added by ${view.by[name]}` : ""}${t ? "" : ". Reading its data…"}`}
                        onDragStart={(e) => e.dataTransfer.setData(DRAG_TYPE, name)}
                        onDragOver={(e) => e.dataTransfer.types.includes(DRAG_TYPE) && e.preventDefault()}
                        onDrop={(e) => onDropStrip(e, s.id, i)}
                        onClick={() => (isComputedKey(name) ? setCard(computedIdOf(name)) : apply([{ op: "style", signal: name, style: { visible: st.visible === false } }]))}
                        onDoubleClick={(e) => {
                          if (isComputedKey(name)) return;
                          e.preventDefault();
                          const r = (e.currentTarget as HTMLElement).getBoundingClientRect(), box = root.current!.getBoundingClientRect();
                          setAliasing({ signal: name, x: Math.max(4, Math.min(r.left - box.left, box.width - 300)), y: r.bottom - box.top + 4 });
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                          openStyle(name, { left: r.left, bottom: r.bottom });
                        }}
                      >
                        <TraceKey kind={kind} style={st} colour={colourOf(name)} line={lineOf(name)} />
                        {(() => {
                          const b = badgeOfName(name);
                          return b && <span className={`sig-badge ${b.toLowerCase()}`} aria-label={b === "V" ? "voltage" : "current"}>{b}</span>;
                        })()}
                        <span className={view.aliases?.[name] ? "plot-alias" : "plot-path"}>{nameOf(name)}</span>
                        {src && <small> {src.source!.label ?? src.source!.id}</small>}
                        {st.yScale === "log" && <small> log</small>}
                        {view.by?.[name] && <span className="badge badge-unverified" aria-label="added by an AI">AI</span>}
                        <button className="mini plot-x" aria-label={`Remove ${nameOf(name)}`} onClick={(e) => (e.stopPropagation(), apply([{ op: "remove", signal: name }]))}>×</button>
                      </span>
                    );
                  })}
                  {!narrowed && <span className="muted plot-strip-hint" title="Each strip zooms and pans on its own; F fits the strip under the mouse">own zoom and pan · Fit F</span>}
                  {strips.length > 1 && <button className="mini plot-x plot-strip-x" title="Remove this strip and its signals" aria-label={`Remove strip ${k + 1}`} onClick={() => apply([{ op: "removeStrip", strip: s.id }])}>×</button>}
                </div>
                {(() => {
                  const states = s.signals.flatMap((n) => stateOf(n) ?? []), why = states.flatMap((x) => ("error" in x ? [x.error] : []));
                  const left = states.length - why.length;
                  return states.length > 0 && <div className="plot-warning" role="status">{why.length ? `Couldn't read ${why.length === 1 ? "one signal" : `${why.length} signals`}: ${why[0]}. ` : ""}{left ? `Reading ${left === 1 ? "one signal" : `${left} signals`}…` : ""}</div>;
                })()}
                {shared && k === 0 && <div className="plot-middle" ref={setMiddle} />}
                {!shared && s.signals.map((name) => {
                  const warning = data.traces[indexOf.get(name) ?? -1]?.warning;
                  return warning && view.styles[name]?.visible !== false && <div key={name} className="plot-warning" role="note">{nameOf(name)}: {warning}.</div>;
                })}
                <Strip
                  data={drawnData!}
                  aligned={aligned}
                  exactAt={exactAt}
                  stripId={s.id}
                  signals={s.signals.filter((n) => indexOf.has(n))}
                  styles={view.styles}
                  colourOf={colourOf}
                  nameOf={nameOf}
                  indexOf={indexOf}
                  dark={z.dark}
                  last={k === strips.length - 1}
                  zoom={zoom}
                  plots={plots}
                  mouse={mouse}
                  locks={locks}
                  notation={notationRef}
                  {...(perDiv ? { perDiv } : {})}
                  measuring={measuringRef}
                  pending={pendingRef}
                  selected={selectedRef}
                  measurements={measurementsRef}
                  onMeasure={onMeasure}
                  onTag={onTag}
                  onZoom={commitZoom}
                  fullX={() => fullXRef.current(s.signals)}
                />
              </div>
            ))}
          {data && strips.length > 0 && <div className="plot-newstrip" aria-hidden>Drop here for a new strip</div>}
        </div>
        {fileId && <SerialOutput client={client} files={[{ id: fileId, label: ownLabel }, ...sources.map((s) => ({ id: s.ref, label: s.label ?? s.id }))]} stamp={ownStamp} />}
      </div>
      {/* The bottom bar (D0501): Fit F · Units · Zoom X Y XY · Pan X Y XY · Measure M; each lock button names its gesture on hover. */}
      {phone && measureHint}
      <PhoneRows order={2} held={measuring}><div className="key-strip plot-foot" role="toolbar" aria-label="Plot">
        <button className="chip key-strip-k" onClick={() => fit()} title="Fit: show all the data again, rounded out to ticks. F fits the strip under the mouse, or every strip" aria-keyshortcuts="F">Fit <kbd>F</kbd></button>
        <label className="plot-units" title="Tick labels for this plot: SI prefixes (ms, µV) or scientific notation (1×10⁻³)">
          <span className="muted">Units</span>
          <select value={notation} onChange={(e) => apply([{ op: "notation", notation: e.target.value as TickNotation }])} aria-label="Units">
            <option value="si">SI</option>
            <option value="sci">×10ⁿ</option>
          </select>
        </label>
        <span className="plot-seg" role="group" aria-label="Zoom lock" data-again="">
          <span className="muted">Zoom</span>
          {(["x", "y", "xy"] as PlotLock[]).map((l) => <button key={l} className={`chip${locks.zoom === l ? " on" : ""}`} aria-pressed={locks.zoom === l} title={`${GESTURE_HINT.zoom[l]}${locks.zoom === l ? "" : `. Click: the wheel zooms ${l === "xy" ? "both axes" : `${l.toUpperCase()} only`}`}`} onClick={() => setLocks((k) => ({ ...k, zoom: l }))}>{l.toUpperCase()}</button>)}
        </span>
        <span className="plot-seg" role="group" aria-label="Pan lock" data-again="">
          <span className="muted">Pan</span>
          {(["x", "y", "xy"] as PlotLock[]).map((l) => <button key={l} className={`chip${locks.pan === l ? " on" : ""}`} aria-pressed={locks.pan === l} title={`${GESTURE_HINT.pan[l]}${locks.pan === l ? "" : `. Click: right-drag pans ${l === "xy" ? "freely" : `${l.toUpperCase()} only`}`}`} onClick={() => setLocks((k) => ({ ...k, pan: l }))}>{l.toUpperCase()}</button>)}
        </span>
        <button className={`chip key-strip-k${measuring ? " on" : ""}`} aria-pressed={measuring} aria-keyshortcuts="M" onClick={() => (setMeasuring((m) => !m), root.current?.focus())} title="Measure: click a point and drag to another, or click then Ctrl+click a second. Kept under Measurements; Delete removes the selected one. Key: M">Measure <kbd>M</kbd></button>
        {!phone && measureHint}
      </div></PhoneRows>
      {styling && view && (
        <StyleCard
          signal={styling.signal}
          title={nameOf(styling.signal)}
          line={lineOf(styling.signal)}
          kind={kindOf(styling.signal)}
          at={styling}
          style={view.styles[styling.signal] ?? {}}
          colour={colourOf(styling.signal)}
          onStyle={(st) => apply([{ op: "style", signal: styling.signal, style: st }])}
          onClose={() => setStyling(undefined)}
        />
      )}
      {aliasing && view && (
        <AliasCard
          path={flatOf(aliasing.signal)}
          alias={view.aliases?.[aliasing.signal] ?? ""}
          at={aliasing}
          onSet={(a) => (apply([{ op: "alias", signal: aliasing.signal, alias: a || null }]), setAliasing(undefined))}
          onClose={() => setAliasing(undefined)}
        />
      )}
      {card && view && (() => {
        const c = computedList.find((x) => x.id === card);
        if (!c) return null;
        const a = results[c.id]?.answer;
        const xs = data?.x.unit === "Hz" ? "f" : data?.x.unit === "s" || /time/i.test(data?.x.name ?? "") ? "t" : "x";
        return (
          <div className="plot-computed-card">
            <ComputedCard
              trace={c}
              {...(a ? { answer: a } : {})}
              source={ownLabel}
              x={xs}
              {...(a?.kind === "scalar" && typeof a.value === "number" ? { value: `${siFormat(a.value, 4)}${c.unit ?? ""}` } : {})}
              onKeep={() => apply([{ op: "compute", id: c.id, keep: true }])}
              onDrop={() => (apply([{ op: "uncompute", id: c.id }]), setCard(undefined))}
              onEdit={(code) => apply([{ op: "compute", id: c.id, code }])}
              onAsk={() => askInChat([{ id: `computed:${c.id}`, kind: "item", label: `computed trace ${c.name}`, text: `The computed trace "${c.name}" (${c.id}) in the Plot window "${whatTitle}", made by ${c.by}${unkept(c) ? " (not kept yet)" : ""}. Its Python:\n${c.code}\n${a?.ok ? "" : a?.error ? `Its last run failed: ${a.error}` : ""}` }])}
              onClose={() => setCard(undefined)}
            />
          </div>
        );
      })()}
    </div>
  );
}

/** What each Zoom / Pan button's gesture is (D0501; Ben: hovering names its gesture). */
export const GESTURE_HINT: { zoom: Record<PlotLock, string>; pan: Record<PlotLock, string> } = {
  zoom: { x: "Shift+scroll", y: "Ctrl+scroll", xy: "Scroll" },
  pan: { x: "Shift+drag", y: "Ctrl+drag", xy: "Right-drag" },
};

/** A trace's key in a chip: a line (with its dash) for continuous and digital, its point shape for samples. */
function TraceKey(p: { kind: TraceKind; style: TraceStyle; colour: string; /** Samples drawn as a line (looksDigital). */ line?: boolean }) {
  if (p.kind === "samples" && !(p.line && !p.style.marker && !p.style.join)) return <span className="plot-key-glyph" style={{ color: p.colour }} aria-hidden>{MARKER_GLYPH[p.style.marker ?? "dot"]}</span>;
  return <i style={{ background: p.style.dash && p.style.dash !== "solid" ? `repeating-linear-gradient(90deg, ${p.colour} 0 4px, transparent 4px 7px)` : p.colour }} />;
}

// ---------- One strip: a uPlot with its own x and y (D0501) ----------

interface StripProps {
  data: PlotData;
  aligned: { x: number[]; ys: (number | null)[][] };
  exactAt(signal: string, x: number): Promise<number | undefined> | undefined;
  stripId: string;
  signals: string[];
  styles: Record<string, TraceStyle>;
  colourOf(signal: string): string;
  /** A signal as people read it (D0502): V(IN), I(R1). */
  nameOf(signal: string): string;
  indexOf: Map<string, number>;
  dark: boolean;
  last: boolean;
  zoom: React.RefObject<{ x: Record<string, Range>; y: Record<string, Record<string, Range>> }>;
  plots: React.RefObject<Map<string, uPlot>>;
  mouse: Record<PlotGesture, PlotGestureAction>;
  locks: { zoom: PlotLock; pan: PlotLock };
  notation: React.RefObject<TickNotation>;
  /** A live scope's time per division: the grid along the bottom, with the trigger's moment and 0 V marked. */
  perDiv?: number;
  measuring: React.RefObject<boolean>;
  pending: React.RefObject<PlotPoint | undefined>;
  selected: React.RefObject<string | undefined>;
  measurements: React.RefObject<PlotMeasurement[]>;
  /** A measure (D0501): a drag from a to b, or a click on a (Ctrl: the second of a pair). */
  onMeasure(a: PlotPoint, b: PlotPoint | undefined, ctrl: boolean): void;
  onTag(id: string | undefined, did: "select" | "remove" | { x: number; y: number }): void;
  onZoom(): void;
  fullX(): Range | undefined;
}

/** The least a strip can be dragged to, css px. */
const LEAST_STRIP = 110;
/** The room for the × on a selected measurement's label, css px. */
const TAG_X = 20;

/** Δ words for a unit: time Δt, volts ΔV, amps ΔI, hertz Δf; else Δx / Δy. */
const deltaWord = (unit: string | undefined, axis: "x" | "y") => ({ s: "Δt", V: "ΔV", A: "ΔI", Hz: "Δf" })[unit ?? ""] ?? `Δ${axis}`;

/** A sample point's shape on a canvas, centred at (x, y), size in device pixels. */
function drawMarker(ctx: CanvasRenderingContext2D, m: Marker, x: number, y: number, size: number) {
  const r = size / 2;
  ctx.beginPath();
  if (m === "square") ctx.rect(x - r, y - r, size, size);
  else if (m === "triangle") {
    ctx.moveTo(x, y - r);
    ctx.lineTo(x + r, y + r);
    ctx.lineTo(x - r, y + r);
    ctx.closePath();
  } else if (m === "cross") {
    ctx.moveTo(x - r, y - r);
    ctx.lineTo(x + r, y + r);
    ctx.moveTo(x + r, y - r);
    ctx.lineTo(x - r, y + r);
  } else if (m === "plus") {
    ctx.moveTo(x - r, y);
    ctx.lineTo(x + r, y);
    ctx.moveTo(x, y - r);
    ctx.lineTo(x, y + r);
  } else ctx.arc(x, y, r, 0, 2 * Math.PI);
}

/**
 * The points worth drawing when there are far more than pixels: of those that would fall on one pixel, the first. So a
 * long run zooms as quickly as a short one, and looks the same (D0587). Null: all of them.
 */
function seenDots(u: uPlot, i: number, scale: string): number[] | null {
  const [from, to] = u.series[0]!.idxs ?? [0, u.data[0]!.length - 1];
  if (to - from < 2 * u.bbox.width) return null;
  const xs = u.data[0]!, ys = u.data[i]!, out: number[] = [], here = new Set<number>();
  const place = (k: string, size: number) => {
    const { min, max, distr } = u.scales[k]!;
    return distr === 3 ? (v: number) => Math.round(u.valToPos(v, k)) : (v: number) => Math.round(((v - min!) / (max! - min!)) * size);
  };
  const px = place("x", u.bbox.width / devicePixelRatio), py = place(scale, u.bbox.height / devicePixelRatio);
  let col = NaN;
  for (let j = from; j <= to; j++) {
    const y = ys[j];
    if (y === null || y === undefined) continue;
    const c = px(xs[j]!), r = py(y);
    if (c !== col) (here.clear(), (col = c));
    if (!here.has(r)) (here.add(r), out.push(j));
  }
  return out;
}

function Strip(s: StripProps) {
  const box = useRef<HTMLDivElement>(null);
  const live = useRef(s);
  live.current = s;
  const styleKey = JSON.stringify(s.signals.map((n) => s.styles[n] ?? null));
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const { data, aligned, signals, stripId } = s;
    const axisStroke = s.dark ? "#c8c4d8" : "#3a3550";
    const grid = { stroke: s.dark ? "#ffffff1a" : "#0000001a", width: 1 };
    const traceOf = (n: string) => data.traces[s.indexOf.get(n) ?? 0]!;
    const cutOff = (n: string) => traceOf(n).cut;
    const keyOf = (n: string) => axisKey(traceOf(n).unit, s.styles[n]?.yScale);
    const keys = [...new Set(signals.map(keyOf))];
    // On a log axis uPlot leaves the small ticks' values away (null): a line without a label, not a dash.
    const fmt = (_u: uPlot, vals: (number | null)[]) => { const said = tickLabels(vals.filter((v) => v !== null)); let i = 0; return vals.map((v) => (v === null ? "" : said[i++]!)); };
    // Round, exact ticks (D0464): 1-2-5 steps chosen inside the view, labels in SI or scientific per plot.
    const unitOfScale = (k: string) => (k === "x" ? data.x.unit ?? "" : k.split("|")[0] ?? "");
    const isLogScale = (k: string) => (k === "x" ? !!data.x.log : k.endsWith("|log"));
    const tickCache = new Map<string, { key: string; ticks: { value: number; label: string }[] }>();
    const ticksFor = (u: uPlot, k: string, min: number, max: number) => {
      const horiz = k === "x";
      const px = horiz ? u.bbox.width / devicePixelRatio : u.bbox.height / devicePixelRatio;
      const target = Math.max(2, Math.min(10, Math.round(px / (horiz ? 90 : 40))));
      const div = horiz ? live.current.perDiv : undefined;
      const key = `${min}|${max}|${target}|${live.current.notation.current}|${div}`;
      const c = tickCache.get(k);
      if (c?.key === key) return c.ticks;
      // The scope's own divisions, as long as they can be told apart; a label where there is room for one.
      if (div && (max - min) / div <= Math.min(40, px / 8)) {
        const first = Math.ceil(min / div - 1e-6), last = Math.floor(max / div + 1e-6), every = [1, 2, 5, 10, 20, 50].find((n) => (n * div * px) / (max - min) >= 60) ?? 50;
        const ticks = Array.from({ length: last - first + 1 }, (_, i) => ({ value: (first + i) * div, label: (first + i) % every ? "" : `${siFormat(Number(((first + i) * div).toPrecision(6)))}${unitOfScale(k)}` }));
        tickCache.set(k, { key, ticks });
        return ticks;
      }
      const ticks = niceTicks(min, max, { target, notation: live.current.notation.current ?? "si", unit: unitOfScale(k) }).ticks;
      tickCache.set(k, { key, ticks });
      return ticks;
    };
    const splitsOf = (k: string) => (isLogScale(k) ? undefined : (u: uPlot, _i: number, min: number, max: number) => ticksFor(u, k, min, max).map((t) => t.value));
    const valuesOf = (k: string) => (isLogScale(k) ? fmt : (u: uPlot, vals: number[]) => {
      const sc = u.scales[k]!;
      const ticks = ticksFor(u, k, sc.min!, sc.max!);
      return vals.map((v) => ticks.find((t) => t.value === v)?.label ?? siFormat(v));
    });
    const yZoom = (k: string) => live.current.zoom.current.y[stripId]?.[k];
    const scales: uPlot.Scales = { x: { time: false, ...(data.x.log ? { distr: 3 } : {}) } };
    for (const k of keys) {
      const log = k.endsWith("|log");
      scales[k] = {
        ...(log ? { distr: 3 } : {}),
        auto: true,
        range: (_u, min, max) => {
          const z = yZoom(k);
          if (z) return [z.min, z.max];
          // A strip of only digital traces and buses (D0510): high, low and the X / Z middle, with room round them.
          if (signals.length && signals.every((n) => keyOf(n) !== k || isDigital(traceOf(n)))) return [-0.25, 1.25];
          if (log) return uPlot.rangeLog(Math.max(min, 1e-30), Math.max(max, 1e-29), 10, true) as [number, number];
          // A trace that was cut off: the scope's whole range, a little more for its edge and the words there.
          const cuts = signals.flatMap((n) => (keyOf(n) === k && cutOff(n)) || []);
          if (cuts.length) {
            const low = Math.min(...cuts.map((c) => c.low), Number.isFinite(min) ? min : Infinity), high = Math.max(...cuts.map((c) => c.high), Number.isFinite(max) ? max : -Infinity);
            return [low - 0.08 * (high - low), high + 0.08 * (high - low)];
          }
          // Fit rounds out to ticks (D0464), like x.
          if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
          const f = fitValues(min, max, 5);
          return [f.min, f.max];
        },
      };
    }
    const axes: uPlot.Axis[] = [
      { stroke: axisStroke, grid, ...(splitsOf("x") ? { splits: splitsOf("x") } : {}), values: valuesOf("x"), label: data.x.name, ...(s.last ? {} : { labelSize: 0, label: "" }) },
      ...keys.map((k, i): uPlot.Axis => ({ scale: k, stroke: axisStroke, grid: i === 0 ? grid : { show: false }, side: i === 1 ? 1 : 3, ...(splitsOf(k) ? { splits: splitsOf(k) } : {}), values: valuesOf(k), size: 64, label: k.split("|")[0] + (k.endsWith("|log") ? " (log)" : ""), labelSize: 18, ...(i > 1 ? { show: false } : {}) })),
    ];
    // Sample shapes other than the dot are drawn in the draw hook (uPlot's own points are round).
    const custom: { n: string; i: number; marker: Marker; size: number }[] = [];
    const series: uPlot.Series[] = [
      { label: label(data.x.name, data.x.unit) },
      ...signals.map((n, k): uPlot.Series => {
        const st = s.styles[n] ?? {};
        const t = traceOf(n);
        // Samples are dots, functions lines, digital steps (D0464); a samples trace's point and join are its style (D0501).
        const kind = traceKind(t);
        const common = { label: label(s.nameOf(n), t.unit), scale: keyOf(n), stroke: s.colourOf(n), width: st.width ?? 1.5, dash: DASH_PX[st.dash ?? "solid"]!, show: st.visible !== false, spanGaps: true, value: (_u: uPlot, v: number | null) => (v === null ? "—" : isDigital(t) ? (v === 1 ? "1" : v === 0 ? "0" : "X / Z") : `${siFormat(v)}${t.unit ?? ""}`) };
        if (cutOff(n)) return { ...common, paths: () => null, points: { show: false } }; // drawn whole by drawCut
        if (kind === "samples") {
          // Obviously digital: a solid line, no dots, until the person picks a point or a join.
          if (!st.join && !st.marker && looksDigital(t.x ?? data.x.values, t.y)) return { ...common, points: { show: false } };
          const join: Join = st.join ?? "none";
          const marker: Marker = st.marker ?? "dot";
          const size = st.markerSize ?? 5;
          if (marker !== "dot") custom.push({ n, i: k + 1, marker, size });
          return {
            ...common,
            width: join === "none" ? 0 : st.width ?? 1,
            ...(join === "none" ? { paths: () => null } : join === "steps" ? { paths: uPlot.paths.stepped!({ align: 1 }) } : {}),
            points: marker === "dot" ? { show: true, filter: (u, i) => seenDots(u, i, keyOf(n)) as number[], size, width: 0, fill: s.colourOf(n), stroke: s.colourOf(n) } : { show: false },
          };
        }
        // A bus (D0510) draws only its value boxes (drawDigital), not a line.
        if (t.labels) return { ...common, paths: () => null, points: { show: false } };
        if (kind === "steps") return { ...common, paths: uPlot.paths.stepped!({ align: 1 }), points: { show: !!st.points, size: 4 } };
        // Points left out for a reason (`warning`), without where: no line across them.
        const holes = !!t.warning && t.y.some((v) => !Number.isFinite(v));
        return { ...common, spanGaps: !holes, points: { show: !!st.points || holes, size: 4 } };
      }),
    ];
    // The theme's colours for what the strip draws itself (measurements, their labels).
    const css = getComputedStyle(el);
    const theme = { fg: css.getPropertyValue("--fg").trim() || (s.dark ? "#ece8f6" : "#2b2340"), bg: css.getPropertyValue("--bar").trim() || (s.dark ? "#26222f" : "#ffffff"), accent: css.getPropertyValue("--accent").trim() || (s.dark ? "#a98cff" : "#7c5cd6"), bad: css.getPropertyValue("--bad").trim() || "#d6455d" };
    // The hover bubble and the measure in progress (D0501).
    /** The measurements' labels as drawn (css px in the plot area), and the one being dragged. */
    let tags: { id: string; x: number; y: number; w: number; h: number; ownX: number; ownY: number; picked: boolean }[] = [];
    let tagDrag: { id: string; x: number; y: number } | undefined;
    let hover: { pt: PlotPoint; px: number; py: number } | undefined;
    let dragTo: { x: number; y: number } | undefined;
    const fmtXY = (pt: PlotPoint) => `${s.nameOf(pt.signal)}: ${siFormat(pt.x, 5)}${data.x.unit ?? ""}, ${siFormat(pt.y, 5)}${traceOf(pt.signal)?.unit ?? ""}`;
    const opts: uPlot.Options = {
      width: el.clientWidth || 600,
      height: Math.max(80, el.clientHeight || 160),
      scales,
      axes,
      series,
      legend: { show: false },
      // Each strip has its own x (D0501): no shared crosshair.
      cursor: { drag: { x: false, y: false, setScale: false } },
      hooks: {
        draw: [
          (u) => {
            const ctx = u.ctx;
            const dpr = devicePixelRatio;
            // Digital traces (D0510): X spans shaded, Z spans as a dashed middle line; buses as value boxes.
            for (const [i, n] of signals.entries()) if (u.series[i + 1]?.show) drawDigital(u, traceOf(n), keyOf(n), s.colourOf(n), theme.fg);
            for (const [i, n] of signals.entries()) {
              const c = u.series[i + 1]?.show ? cutOff(n) : undefined;
              if (c) drawCut(u, traceOf(n).x ?? data.x.values, traceOf(n).y, c, { name: s.nameOf(n), place: i, scale: keyOf(n), colour: s.colourOf(n), width: s.styles[n]?.width ?? 1.5, mark: theme.bad });
            }
            // Sample shapes (cross, plus, square, triangle) at the points in view.
            for (const c of custom) {
              if (!u.series[c.i]?.show) continue;
              const ys = u.data[c.i] as (number | null)[];
              const xs = u.data[0] as number[];
              const k = keyOf(c.n);
              const x0 = u.scales.x!.min!, x1 = u.scales.x!.max!;
              ctx.save();
              ctx.strokeStyle = ctx.fillStyle = s.colourOf(c.n);
              ctx.lineWidth = 1.5 * dpr;
              const some = seenDots(u, c.i, k);
              for (let j = 0; j < (some ?? xs).length; j++) {
                const i = some ? some[j]! : j, y = ys[i];
                if (y === null || y === undefined || xs[i]! < x0 || xs[i]! > x1) continue;
                drawMarker(ctx, c.marker, u.valToPos(xs[i]!, "x", true), u.valToPos(y, k, true), c.size * dpr);
                if (c.marker === "square" || c.marker === "triangle") ctx.fill();
                else ctx.stroke();
              }
              ctx.restore();
            }
            if (live.current.perDiv) {
              ctx.save();
              ctx.strokeStyle = axisStroke;
              ctx.globalAlpha = 0.45;
              ctx.lineWidth = dpr;
              ctx.beginPath();
              const px = u.valToPos(0, "x", true), py = keys[0] === undefined ? NaN : u.valToPos(0, keys[0], true);
              if (px >= u.bbox.left && px <= u.bbox.left + u.bbox.width) (ctx.moveTo(px, u.bbox.top), ctx.lineTo(px, u.bbox.top + u.bbox.height));
              if (py >= u.bbox.top && py <= u.bbox.top + u.bbox.height) (ctx.moveTo(u.bbox.left, py), ctx.lineTo(u.bbox.left + u.bbox.width, py));
              ctx.stroke();
              ctx.restore();
            }
            const at = (pt: PlotPoint) => {
              if (!signals.includes(pt.signal)) return undefined;
              const px = u.valToPos(pt.x, "x", true), py = u.valToPos(pt.y, keyOf(pt.signal), true);
              return Number.isFinite(px) && Number.isFinite(py) ? ([px, py] as const) : undefined;
            };
            const ring = (p: readonly [number, number], colour: string) => {
              ctx.save();
              ctx.strokeStyle = colour;
              ctx.lineWidth = 1.5 * dpr;
              ctx.beginPath();
              ctx.arc(p[0], p[1], 4.5 * dpr, 0, 2 * Math.PI);
              ctx.stroke();
              ctx.restore();
            };
            const line = (a: readonly [number, number], b: readonly [number, number], colour: string) => {
              ctx.save();
              ctx.strokeStyle = colour;
              ctx.setLineDash([4 * dpr, 3 * dpr]);
              ctx.lineWidth = dpr;
              ctx.beginPath();
              ctx.moveTo(a[0], a[1]);
              ctx.lineTo(b[0], b[1]);
              ctx.stroke();
              ctx.restore();
            };
            // A pill at the middle of the line, above it: "Δt 500µs · ΔV 0V" (D0495's readable label, in 2D plot form).
            const pill = (a: readonly [number, number], b: readonly [number, number], text: string, colour: string, m: PlotMeasurement, picked: boolean) => {
              ctx.save();
              ctx.font = `${12 * dpr}px sans-serif`;
              ctx.textAlign = "left";
              // The one selected has a × to remove it.
              const words = ctx.measureText(text).width + 12 * dpr, w = words + (picked ? TAG_X * dpr : 0), h = 18 * dpr;
              const by = tagDrag?.id === m.id ? tagDrag : m.tag;
              const ownX = (a[0] + b[0]) / 2 - words / 2, ownY = Math.min(a[1], b[1]) - h - 6 * dpr;
              const mx = Math.max(u.bbox.left, Math.min(ownX + (by?.x ?? 0) * dpr, u.bbox.left + u.bbox.width - w));
              const my = Math.max(u.bbox.top, Math.min(ownY + (by?.y ?? 0) * dpr, u.bbox.top + u.bbox.height - h));
              tags.push({ id: m.id, x: (mx - u.bbox.left) / dpr, y: (my - u.bbox.top) / dpr, w: w / dpr, h: h / dpr, ownX: (ownX - u.bbox.left) / dpr, ownY: (ownY - u.bbox.top) / dpr, picked });
              ctx.fillStyle = theme.bg;
              ctx.strokeStyle = colour;
              ctx.lineWidth = dpr;
              ctx.beginPath();
              ctx.roundRect(mx, my, w, h, 5 * dpr);
              ctx.fill();
              ctx.stroke();
              ctx.fillStyle = theme.fg;
              ctx.textAlign = "left";
              ctx.textBaseline = "middle";
              ctx.fillText(text, mx + 6 * dpr, my + h / 2);
              if (picked) ctx.fillText("×", mx + words + 4 * dpr, my + h / 2);
              ctx.restore();
            };
            const deltaText = (a: PlotPoint, b: PlotPoint) => {
              const ua = traceOf(a.signal)?.unit, ub = traceOf(b.signal)?.unit;
              return `${deltaWord(data.x.unit, "x")} ${siFormat(b.x - a.x, 4)}${data.x.unit ?? ""} · ${deltaWord(ua === ub ? ua : undefined, "y")} ${siFormat(b.y - a.y, 4)}${ua === ub ? ua ?? "" : ""}`;
            };
            const fg = theme.fg;
            const accent = theme.accent;
            tags = [];
            // The selected one last, over the others.
            for (const m of [...(live.current.measurements.current ?? [])].sort((x, y) => Number(x.id === live.current.selected.current) - Number(y.id === live.current.selected.current))) {
              const pa = at(m.a), pb = m.b ? at(m.b) : undefined;
              const colour = m.id === live.current.selected.current ? accent : fg;
              if (pa) ring(pa, colour);
              if (pb) ring(pb, colour);
              if (pa && pb && m.b) {
                line(pa, pb, colour);
                pill(pa, pb, deltaText(m.a, m.b), colour, m, m.id === live.current.selected.current);
              }
            }
            const pend = live.current.pending.current;
            const pp = pend && at(pend);
            if (pp) {
              ring(pp, accent);
              if (dragTo) {
                const q = [dragTo.x * dpr + u.bbox.left, dragTo.y * dpr + u.bbox.top] as const;
                line(pp, q, accent);
              }
            }
            if (hover) ring([hover.px * dpr + u.bbox.left, hover.py * dpr + u.bbox.top], s.colourOf(hover.pt.signal));
          },
        ],
      },
    };
    const cols = [aligned.x, ...signals.map((n) => aligned.ys[s.indexOf.get(n) ?? 0]!)] as uPlot.AlignedData;
    watchPress(el.ownerDocument.defaultView ?? window);
    const u = new uPlot(opts, cols, el);
    const x0 = s.zoom.current.x[stripId] ?? s.fullX();
    if (x0) u.setScale("x", x0);
    const fit = () => u.setSize({ width: Math.max(100, el.clientWidth), height: Math.max(50, el.clientHeight) });
    fit();
    s.plots.current.set(stripId, u);
    // For tests: the first strip, as before strips (D0123), and each strip by id.
    const host = el.closest(".plot-box") as (HTMLElement & { zhinuPlot?: uPlot; zhinuPlots?: Record<string, uPlot> }) | null;
    if (host) {
      host.zhinuPlots = { ...host.zhinuPlots, [stripId]: u };
      if (el === host.querySelector(".plot-chart")) host.zhinuPlot = u;
    }

    // ---------- Mouse: wheel and drags, as the person's bindings say; Measure takes the left button ----------
    const over = u.over;
    const rect = document.createElement("div");
    rect.className = "plot-boxzoom";
    over.appendChild(rect);
    const bubble = document.createElement("div");
    bubble.className = "plot-hover";
    bubble.setAttribute("role", "status");
    over.appendChild(bubble);
    const xLog = !!data.x.log;
    const isLog = (k: string) => k.endsWith("|log");
    const xr = (): Range => ({ min: u.scales.x!.min!, max: u.scales.x!.max! });
    const yr = (k: string): Range => ({ min: u.scales[k]!.min!, max: u.scales[k]!.max! });
    const z = () => live.current.zoom.current;
    const setX = (r: Range) => {
      z().x[stripId] = r;
      u.setScale("x", r);
    };
    const setY = (k: string, r: Range) => {
      z().y[stripId] = { ...z().y[stripId], [k]: r };
    };
    // Draw the strip's zoom now: setting x re-ranges y from the zoom (never u.redraw(…, true): it puts back the x it had).
    const refresh = () => u.setScale("x", z().x[stripId] ?? xr());
    const gesture = (e: MouseEvent | WheelEvent, wheel: boolean): PlotGestureAction => {
      const m = live.current.mouse;
      if (wheel) return e.ctrlKey || e.metaKey ? m.ctrlWheel : e.shiftKey ? m.shiftWheel : e.altKey ? m.altWheel : m.wheel;
      if (e.button === 2) return m.rightDrag;
      if (e.button === 1) return m.middleDrag;
      return e.shiftKey ? m.shiftLeftDrag : e.ctrlKey || e.metaKey ? m.ctrlLeftDrag : m.leftDrag;
    };
    /** The data point nearest a spot (css px in the plot area), within `within` px; its own values, not the cursor's. */
    const nearestDot = (cx: number, cy: number, within = NEAR): PlotPoint | undefined => {
      const xs = aligned.x;
      const xv = u.posToVal(cx, "x");
      let lo = 0, hi = xs.length;
      while (lo < hi) {
        const m = (lo + hi) >> 1;
        if (xs[m]! < xv) lo = m + 1;
        else hi = m;
      }
      let best: { d: number; p: PlotPoint } | undefined;
      for (const n of signals) {
        if (live.current.styles[n]?.visible === false) continue;
        const ys = aligned.ys[s.indexOf.get(n) ?? 0]!;
        for (let i = Math.max(0, lo - 30); i < Math.min(xs.length, lo + 30); i++) {
          const y = ys[i];
          if (y === null || y === undefined) continue;
          const dx = u.valToPos(xs[i]!, "x") - cx, dy = u.valToPos(y, keyOf(n)) - cy;
          const dd = Math.hypot(dx, dy);
          if (dd < within && (!best || dd < best.d)) best = { d: dd, p: { signal: n, x: xs[i]!, y } };
        }
      }
      return best?.p;
    };
    // The wheel over the whole strip (its axes too): Ctrl+wheel is always ours, so the browser never zooms the page (D0501).
    const onWheel = (e: WheelEvent) => {
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl) e.preventDefault();
      let g = gestureAxes(gesture(e, true), live.current.locks);
      if ((!g || g.kind === "box") && ctrl) g = { kind: "zoom", axes: "y" };
      if (!g || g.kind === "box") return;
      e.preventDefault();
      const b = over.getBoundingClientRect();
      const cx = Math.max(0, Math.min(b.width, e.clientX - b.left)), cy = Math.max(0, Math.min(b.height, e.clientY - b.top));
      const out = e.deltaY > 0 || (e.deltaY === 0 && e.deltaX > 0);
      if (g.kind === "zoom") {
        const f = out ? 1.25 : 0.8;
        if (g.axes !== "y") setX(zoomRange(xr(), u.posToVal(cx, "x"), f, xLog));
        if (g.axes !== "x") for (const k of keys) setY(k, zoomRange(yr(k), u.posToVal(cy, k), f, isLog(k)));
      } else {
        const frac = out ? 0.1 : -0.1;
        if (g.axes !== "y") setX(panRange(xr(), frac, xLog));
        if (g.axes !== "x") for (const k of keys) setY(k, panRange(yr(k), -frac, isLog(k)));
      }
      refresh();
      live.current.onZoom();
    };
    let down: { x: number; y: number; kind?: "pan" | "box" | "measure"; axes: PlotLock; x0: Range; y0: Record<string, Range>; button: number; from?: PlotPoint } | undefined;
    // The mouse events after a touch don't say that it was one.
    let byHand = false;
    const onPress = (e: PointerEvent) => void (byHand = e.pointerType !== "mouse");
    const onDown = (e: MouseEvent) => {
      const b = over.getBoundingClientRect();
      if (e.button === 0 && live.current.measuring.current) {
        const from = nearestDot(e.clientX - b.left, e.clientY - b.top, NEAR * 1.5);
        down = { x: e.clientX, y: e.clientY, kind: "measure", axes: "xy", x0: xr(), y0: {}, button: 0, ...(from ? { from } : {}) };
        e.preventDefault();
        return;
      }
      const g = gestureAxes(gesture(e, false), live.current.locks);
      down = { x: e.clientX, y: e.clientY, ...(g ? { kind: g.kind === "zoom" ? "box" : g.kind } : {}), axes: g?.axes ?? "x", x0: xr(), y0: Object.fromEntries(keys.map((k) => [k, yr(k)])), button: e.button };
      if (e.button !== 0 || g) e.preventDefault();
    };
    let frame = 0;
    const onHover = (e: MouseEvent) => {
      if (down) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const b = over.getBoundingClientRect();
        const cx = e.clientX - b.left, cy = e.clientY - b.top;
        const pt = cx >= 0 && cy >= 0 && cx <= b.width && cy <= b.height ? nearestDot(cx, cy) : undefined;
        const was = hover;
        hover = pt ? { pt, px: u.valToPos(pt.x, "x"), py: u.valToPos(pt.y, keyOf(pt.signal)) } : undefined;
        if (pt) {
          bubble.textContent = fmtXY(pt);
          Object.assign(bubble.style, { display: "block", left: `${Math.min(hover!.px + 10, b.width - 220)}px`, top: `${Math.max(0, hover!.py - 30)}px` });
        } else bubble.style.display = "none";
        if (was?.pt !== hover?.pt) u.redraw(false, false);
      });
    };
    const onLeave = () => {
      cancelAnimationFrame(frame);
      if (hover) {
        hover = undefined;
        u.redraw(false, false);
      }
      bubble.style.display = "none";
    };
    const onMove = (e: MouseEvent) => {
      if (!down?.kind) return;
      const b = over.getBoundingClientRect();
      const dx = e.clientX - down.x, dy = e.clientY - down.y;
      if (down.kind === "measure") {
        if (!down.from || Math.hypot(dx, dy) < 4) return;
        // The line from the first point follows the mouse until release.
        live.current.pending.current = down.from;
        dragTo = { x: e.clientX - b.left, y: e.clientY - b.top };
        u.redraw(false, false);
        return;
      }
      if (down.kind === "pan") {
        if (down.axes !== "y") setX(panRange(down.x0, -dx / b.width, xLog));
        if (down.axes !== "x") for (const k of keys) setY(k, panRange(down.y0[k]!, dy / b.height, isLog(k)));
        refresh();
        live.current.onZoom();
        return;
      }
      if (Math.hypot(dx, dy) < 4) return;
      const l = down.axes === "y" ? 0 : Math.min(down.x, e.clientX) - b.left;
      const w = down.axes === "y" ? b.width : Math.abs(dx);
      const t = down.axes === "x" ? 0 : Math.min(down.y, e.clientY) - b.top;
      const h = down.axes === "x" ? b.height : Math.abs(dy);
      Object.assign(rect.style, { display: "block", left: `${l}px`, top: `${t}px`, width: `${w}px`, height: `${h}px` });
    };
    const onUp = (e: MouseEvent) => {
      if (!down) return;
      const d = down;
      down = undefined;
      rect.style.display = "none";
      const b = over.getBoundingClientRect();
      const moved = Math.hypot(e.clientX - d.x, e.clientY - d.y);
      if (d.kind === "measure") {
        dragTo = undefined;
        if (!d.from) return moved < 4 && byHand ? toast("No point there: touch nearer to a trace") : undefined;
        // A finger or a pen has no Ctrl, and doesn't drag here: its second touch is the second point.
        if (moved < 4) return live.current.onMeasure(d.from, undefined, e.ctrlKey || e.metaKey || byHand);
        // Dragged: to the nearest point at the release, else the first point's trace at that x.
        const cx = e.clientX - b.left, cy = e.clientY - b.top;
        let to = nearestDot(cx, cy, NEAR * 1.5);
        if (!to) {
          const xv = u.posToVal(cx, "x"), t = traceOf(d.from.signal), from = d.from, far = live.current.exactAt(from.signal, xv);
          if (far) {
            live.current.pending.current = undefined;
            return void far.then((y) => live.current.onMeasure(from, y === undefined ? undefined : { signal: from.signal, x: xv, y }, false), (e: Error) => toast(e.message));
          }
          const yv = traceAt(t, data.x.values, xv);
          if (yv !== undefined) to = { signal: d.from.signal, x: xv, y: yv };
          else if (t.cut || t.warning) {
            // Where it was cut off nobody knows what it is: no measurement, rather than one with a made-up end.
            live.current.pending.current = undefined;
            u.redraw(false, false);
            return toast("Not measured: the trace was cut off there");
          }
        }
        live.current.pending.current = undefined;
        return live.current.onMeasure(d.from, to, false);
      }
      // Beside every label: none is selected any more.
      if (moved < 4 && d.button === 0 && live.current.selected.current) live.current.onTag(undefined, "select");
      if (moved < 4 || d.kind !== "box") return;
      // A box flat in one direction zooms the other only (a flat XY box would squash y to nothing).
      if (d.axes === "xy" && Math.abs(e.clientY - d.y) < 8) d.axes = "x";
      else if (d.axes === "xy" && Math.abs(e.clientX - d.x) < 8) d.axes = "y";
      if (d.axes !== "y") {
        const [a, c] = [u.posToVal(d.x - b.left, "x"), u.posToVal(e.clientX - b.left, "x")];
        setX({ min: Math.min(a, c), max: Math.max(a, c) });
      }
      if (d.axes !== "x")
        for (const k of keys) {
          const [a, c] = [u.posToVal(d.y - b.top, k), u.posToVal(e.clientY - b.top, k)];
          setY(k, { min: Math.min(a, c), max: Math.max(a, c) });
        }
      refresh();
      live.current.onZoom();
    };
    const noMenu = (e: Event) => e.preventDefault();
    // A measurement's label: tapped or dragged, before anything else has the press (also while measuring).
    let press: { id: string; pointer: number; x: number; y: number; tag: (typeof tags)[number]; cross: boolean } | undefined;
    const tagDown = (e: PointerEvent) => {
      if (press) return e.stopImmediatePropagation(); // another finger while one holds a label
      if (e.button !== 0) return;
      const b = over.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top, more = e.pointerType === "touch" && !live.current.measuring.current ? 10 : 2;
      const t = [...tags].reverse().find((q) => x >= q.x - more && x <= q.x + q.w + more && y >= q.y - more && y <= q.y + q.h + more);
      if (!t) return;
      // No mouse events after it, and no other hand on it.
      e.preventDefault();
      e.stopImmediatePropagation();
      over.setPointerCapture?.(e.pointerId);
      press = { id: t.id, pointer: e.pointerId, x: e.clientX, y: e.clientY, tag: t, cross: t.picked && x >= t.x + t.w - TAG_X };
    };
    const tagMove = (e: PointerEvent) => {
      if (press?.pointer !== e.pointerId) return;
      const dx = e.clientX - press.x, dy = e.clientY - press.y;
      if (!tagDrag && Math.hypot(dx, dy) < 6) return;
      // Never past the plot's edge: the place kept is where it is seen.
      const t = press.tag, to = (at: number, room: number) => Math.max(0, Math.min(at, room));
      tagDrag = { id: press.id, x: to(t.x + dx, u.bbox.width / devicePixelRatio - t.w) - t.ownX, y: to(t.y + dy, u.bbox.height / devicePixelRatio - t.h) - t.ownY };
      u.redraw(false, false);
    };
    const tagUp = (e: PointerEvent) => {
      if (press?.pointer !== e.pointerId) return;
      const p = press, to = tagDrag;
      press = tagDrag = undefined;
      if (e.type === "pointercancel") return u.redraw(false, false);
      if (!to) return live.current.onTag(p.id, p.cross ? "remove" : "select");
      live.current.onTag(p.id, { x: to.x, y: to.y });
    };
    over.addEventListener("pointerdown", tagDown);
    over.addEventListener("pointermove", tagMove);
    over.addEventListener("pointerup", tagUp);
    over.addEventListener("pointercancel", tagUp);
    let was: { x: Range; y: Record<string, Range> } | undefined;
    const noTouch = touchPlot(over, {
      begin: () => void (was = { x: xr(), y: Object.fromEntries(keys.map((k) => [k, yr(k)])) }),
      move: ({ f, at, by }) => {
        const locks = live.current.locks, b = over.getBoundingClientRect();
        if (!was) return;
        // Where the fingers began, in the ranges of then; zoomed about it, then moved with them.
        const inX = zoomRange({ min: 0, max: 1 }, at.x / b.width, locks.zoom === "y" ? 1 : f.x), inY = zoomRange({ min: 0, max: 1 }, 1 - at.y / b.height, locks.zoom === "x" ? 1 : f.y);
        const part = (r: Range, p: Range, log: boolean): Range => {
          const l = log && r.min > 0 && r.max > 0, lo = l ? Math.log10(r.min) : r.min, d = (l ? Math.log10(r.max) : r.max) - lo, back = (n: number) => (l ? 10 ** n : n);
          return { min: back(lo + p.min * d), max: back(lo + p.max * d) };
        };
        const x = part(was.x, inX, xLog);
        setX(locks.pan === "y" ? x : panRange(x, -by.x / b.width, xLog));
        for (const k of keys) {
          const y = part(was.y[k]!, inY, isLog(k));
          setY(k, locks.pan === "x" ? y : panRange(y, by.y / b.height, isLog(k)));
        }
        if (hover) onLeave();
        refresh();
        live.current.onZoom();
      },
    });
    over.addEventListener("pointerdown", onPress);
    over.addEventListener("mousedown", onDown);
    over.addEventListener("mousemove", onHover);
    over.addEventListener("mouseleave", onLeave);
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("contextmenu", noMenu);
    const win = el.ownerDocument.defaultView ?? window;
    win.addEventListener("mousemove", onMove);
    win.addEventListener("mouseup", onUp);
    const ro = new win.ResizeObserver(fit);
    ro.observe(el);
    return () => {
      ro.disconnect();
      noTouch();
      cancelAnimationFrame(frame);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("contextmenu", noMenu);
      win.removeEventListener("mousemove", onMove);
      win.removeEventListener("mouseup", onUp);
      s.plots.current.delete(stripId);
      if (host?.zhinuPlots) delete host.zhinuPlots[stripId];
      if (host?.zhinuPlot === u) host.zhinuPlot = undefined;
      u.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.data, s.aligned, s.stripId, s.signals.join("\n"), styleKey, s.dark, s.last]);
  return <div className="plot-chart" ref={box} />;
}

// ---------- The signal tree: sources, their signals, Measurements (the one legend, D0501) ----------

interface TreeSource {
  source: PlotSource;
  data?: SourceData;
  error?: string;
}

/** A source's signals as tree nodes, named `<id>:<trace>`: a simulation's along its hierarchy, a file's flat. */
function sourceNodes(s: PlotSource, d: SourceData): SignalNode[] {
  const prefix = (nodes: SignalNode[]): SignalNode[] => nodes.map((n) => ({ ...n, id: `${s.id}/${n.id}`, ...(n.signal ? { signal: sourceSignal(s.id, n.signal) } : {}), ...(n.children ? { children: prefix(n.children) } : {}) }));
  if (d.traces.some((t) => /^[VI]\(/.test(t.name))) return prefix(signalTree({ traces: d.traces }));
  return d.traces.map((t) => ({ id: `${s.id}/sig:${t.name}`, label: t.name, kind: "signal" as const, signal: sourceSignal(s.id, t.name), ...(t.unit ? { unit: t.unit } : {}), saved: true }));
}

function SourceTree(t: {
  query: string;
  own: { label: string; kind: string; nodes: SignalNode[] };
  sources: TreeSource[];
  shown: Set<string>;
  view: PlotView;
  colourOf(s: string): string;
  /** A signal as people read it (D0502). */
  nameOf(s: string): string;
  kindOf(s: string): TraceKind;
  params(s: string): Record<string, string | number> | undefined;
  loaded(s: string): boolean;
  /** Why a run's signal couldn't be read. */
  failed(s: string): string | undefined;
  styling?: string | undefined;
  onToggle(signal: string, on: boolean): void;
  onAddAll(signals: string[]): void;
  onStyle(signal: string, at: { left: number; bottom: number }): void;
  onSource: { remove(s: PlotSource): void; offset(s: PlotSource, offset: number): void; lineUp(s: PlotSource): void };
  xUnit: string;
  measurements: PlotMeasurement[];
  selected?: string | undefined;
  onSelect(id: string): void;
  onRemoveMeasurement(id: string): void;
  fmt(v: number, unit?: string): string;
  /** Computed traces (D0503): the Computed folder; a row opens its card. */
  computed: { trace: ComputedTrace; answer?: ComputeAnswer }[];
  card?: string | undefined;
  onCard(id: string): void;
}) {
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [menu, setMenu] = useState<{ source: PlotSource; x: number; y: number }>();
  const [offsetOf, setOffsetOf] = useState<PlotSource>();
  const toggle = (id: string) => setClosed((c) => { const x = new Set(c); if (x.has(id)) x.delete(id); else x.add(id); return x; });
  const open = (id: string) => !!t.query || !closed.has(id);
  const row = (n: SignalNode, depth: number, imported: boolean): React.ReactNode => {
    const pad = { paddingLeft: `${4 + depth * 12}px` };
    if (n.children) {
      const isOpen = open(n.id);
      const all = signalsUnder(n);
      return (
        <li key={n.id} className={`sig-folder${n.saved ? "" : " unsaved"}`} role="treeitem" aria-expanded={isOpen}>
          <div className="sig-row">
            <button className="tree-dir" style={pad} aria-label={isOpen ? `Collapse ${n.label}` : `Expand ${n.label}`} draggable={all.length > 0} onDragStart={(e) => e.dataTransfer.setData(DRAG_TYPE, all.slice(0, 40).join("\n"))} onClick={() => toggle(n.id)}>
              <span aria-hidden>{isOpen ? "▾" : "▸"}</span>
              <span className="tree-name">{n.label}</span>
            </button>
            {all.length > 0 && <button className="mini sig-all" title={`Plot everything here (${all.length > 40 ? "first 40 of " : ""}${all.length})`} aria-label={`Plot all in ${n.label}`} onClick={() => t.onAddAll(all)}>+</button>}
          </div>
          {isOpen && <ul role="group">{n.children.map((c) => row(c, depth + 1, imported))}</ul>}
        </li>
      );
    }
    const sig = n.signal;
    const on = !!sig && t.shown.has(sig);
    const params = sig ? t.params(sig) : undefined;
    const failed = sig && on ? t.failed(sig) : undefined;
    const status = !sig ? undefined : failed ? "can't read" : !t.loaded(sig) ? (on ? "reading…" : imported ? "not loaded" : undefined) : imported ? kindWord(t.kindOf(sig)) : undefined;
    return (
      <li key={n.id} className={`sig-leaf${n.saved ? "" : " unsaved"}`} role="treeitem" aria-selected={on} title={n.saved ? `${n.hover ?? `${sig}${n.unit ? ` (${n.unit})` : ""}`}${sig && t.view.by?.[sig] ? `\nadded by ${t.view.by[sig]}` : ""}` : `${n.hover ? `${n.hover}\n` : ""}Not saved in this run: re-run with save all`}>
        <label className="tree-file" style={pad} draggable={n.saved} onDragStart={(e) => sig && e.dataTransfer.setData(DRAG_TYPE, sig)}>
          <input type="checkbox" checked={on} disabled={!n.saved} aria-label={sig ?? n.hover?.split("\n")[0] ?? n.label} onChange={(e) => sig && t.onToggle(sig, e.target.checked)} />
          {sig ? (
            <button
              className={`sig-swatch${t.styling === sig ? " on" : ""}${on ? "" : " unticked"}`}
              style={{ background: t.colourOf(sig) }}
              aria-label={`Colour and style of ${sig}`}
              aria-expanded={t.styling === sig}
              title="Colour and style"
              onClick={(e) => {
                e.preventDefault();
                const r = e.currentTarget.getBoundingClientRect();
                // Just right of the square, so the squares below it stay clickable (batch 32 review fix).
                t.onStyle(sig, { left: r.right + 4, bottom: r.bottom });
              }}
            />
          ) : (
            <i className="sig-swatch off" aria-hidden />
          )}
          {n.badge && <span className={`sig-badge ${n.badge.toLowerCase()}`} aria-label={n.badge === "V" ? "voltage" : "current"}>{n.badge}</span>}
          <span className="tree-name">{(sig && t.view.aliases?.[sig]) ?? n.label}</span>
          {params && <span className="muted sig-params">{Object.entries(params).map(([k, v]) => `${k}=${v}`).join(" ")}</span>}
          {status && <span className="tree-size muted" title={failed}>{status}</span>}
        </label>
      </li>
    );
  };
  const folder = (id: string, title: React.ReactNode, word: string, children: React.ReactNode, ctx?: (e: React.MouseEvent) => void, hint?: string, name = typeof title === "string" ? title : id) => {
    const isOpen = open(id);
    return (
      <li key={id} className="sig-folder sig-source" role="treeitem" aria-expanded={isOpen}>
        <div className="sig-row" onContextMenu={ctx} title={hint}>
          <button className="tree-dir" aria-label={isOpen ? `Collapse ${name}` : `Expand ${name}`} onClick={() => toggle(id)}>
            <span aria-hidden>{isOpen ? "▾" : "▸"}</span>
            <strong className="tree-name">{title}</strong>
            <span className="muted sig-kind">{word}</span>
          </button>
        </div>
        {isOpen && <ul role="group">{children}</ul>}
      </li>
    );
  };
  const ownNodes = filterSignalTree(t.own.nodes, t.query);
  return (
    <>
      <ul className="sig-tree" role="tree" aria-label="Signals">
        {folder("src:own", t.own.label, t.own.kind, ownNodes.length ? ownNodes.map((n) => row(n, 1, false)) : <li className="muted sig-none">No signals match.</li>)}
        {t.sources.map(({ source: s, data: d, error }) => {
          const nodes = d ? filterSignalTree(sourceNodes(s, d), t.query) : [];
          const word = error ? "can't read" : !d ? "reading…" : s.kind === "run" ? "simulation" : `imported${d.traces.length > 4 ? ` · ${d.traces.length} ${d.run ? "signals" : "columns"}` : ""}${d.run?.every ? ` · ${everyWord(d.run.every)}` : ""}`;
          return folder(
            `src:${s.id}`,
            <>{s.label ?? s.id}{s.offset ? <span className="muted"> {s.offset > 0 ? "+" : ""}{siFormat(s.offset, 4)}{t.xUnit}</span> : null}{s.by && <span className="badge badge-unverified" aria-label="imported by an AI">AI</span>}</>,
            word,
            error ? <li className="muted sig-none" role="alert">{error}</li> : nodes.length ? nodes.map((n) => row(n, 1, true)) : d ? <li className="muted sig-none">No signals match.</li> : null,
            (e) => {
              e.preventDefault();
              setMenu({ source: s, x: e.clientX, y: e.clientY });
            },
            `${s.kind} ${s.ref}${s.by ? `, imported by ${s.by}` : ""}. Right-click: time offset, line up, remove`,
            s.label ?? s.id,
          );
        })}
        {t.computed.length > 0 &&
          folder(
            "computed",
            "Computed",
            String(t.computed.length),
            <>
              {t.computed.map(({ trace: c, answer: a }) => {
                const key = computedKey(c.id);
                const on = t.shown.has(key);
                const status = !a ? "computing…" : !a.ok ? "error" : a.kind === "scalar" ? (typeof a.value === "number" ? t.fmt(a.value, c.unit) : "—") : c.unit;
                return (
                  <li key={c.id} className={`sig-leaf plot-computed-row${t.card === c.id ? " on" : ""}`} role="treeitem" aria-selected={on} data-computed={c.id} title={`${c.name}: ${c.code.trim().split("\n").pop()}${a && !a.ok ? `\n${a.error}` : ""}\nby ${c.by}${unkept(c) ? ", not kept yet" : ""}`}>
                    <label className="tree-file" style={{ paddingLeft: "16px" }}>
                      <input type="checkbox" checked={on} aria-label={c.name} onChange={(e) => t.onToggle(key, e.target.checked)} />
                      <button className={`sig-swatch${t.styling === key ? " on" : ""}${on ? "" : " unticked"}`} style={{ background: t.colourOf(key) }} aria-label={`Colour and style of ${c.name}`} title="Colour and style" onClick={(e) => {
                        e.preventDefault();
                        const r = e.currentTarget.getBoundingClientRect();
                        t.onStyle(key, { left: r.right + 4, bottom: r.bottom });
                      }} />
                      <button type="button" className="tree-name plot-computed-name" onClick={(e) => (e.preventDefault(), t.onCard(c.id))} aria-label={`Open the card of ${c.name}`}>{c.name}</button>
                      {unkept(c) && <span className="badge badge-unverified" aria-label="made by an AI, not kept yet">AI</span>}
                      {status && <span className={`tree-size${a && !a.ok ? " bad-text" : ""}`}>{status}</span>}
                    </label>
                  </li>
                );
              })}
              {t.computed.some(({ trace }) => unkept(trace)) && <li className="muted computed-unkept">AI-made, not kept yet: <span className="badge">{t.computed.filter(({ trace }) => unkept(trace)).length}</span></li>}
            </>,
          )}
        {t.measurements.length > 0 &&
          folder(
            "measurements",
            "Measurements",
            String(t.measurements.length),
            t.measurements.map((m) => (
              <li key={m.id} className={`sig-leaf plot-measure-row${t.selected === m.id ? " on" : ""}`} role="treeitem" aria-selected={t.selected === m.id} title={`${t.nameOf(m.a.signal)}${m.b ? ` → ${t.nameOf(m.b.signal)}` : ""}; ${m.source ? `from ${m.source}, ` : ""}kept by ${m.by}, ${m.at.slice(0, 16).replace("T", " ")}. Delete removes the selected one`}>
                <button className="tree-file" style={{ paddingLeft: "16px" }} onClick={() => t.onSelect(m.id)}>
                  <span className="tree-name">{m.name || m.id}{" · "}{m.b ? `${deltaWord(m.xUnit, "x")} ${t.fmt(m.dx!, m.xUnit)}, ${deltaWord(m.yUnit, "y")} ${t.fmt(m.dy!, m.yUnit)}` : `${t.fmt(m.a.x, m.xUnit)}, ${t.fmt(m.a.y, m.yUnit)}`}</span>
                </button>
                <button className="mini plot-x" aria-label={`Remove measurement ${m.name || m.id}`} onClick={() => t.onRemoveMeasurement(m.id)}>×</button>
              </li>
            )),
          )}
      </ul>
      {menu && (
        <SourceMenu
          at={menu}
          onClose={() => setMenu(undefined)}
          items={[
            ["Time offset…", () => setOffsetOf(menu.source)],
            ["Line up its first edge", () => t.onSource.lineUp(menu.source)],
            ["Remove from this window", () => t.onSource.remove(menu.source)],
          ]}
        />
      )}
      {offsetOf && <OffsetCard source={offsetOf} unit={t.xUnit} onSet={(v) => (t.onSource.offset(offsetOf, v), setOffsetOf(undefined))} onClose={() => setOffsetOf(undefined)} />}
    </>
  );
}

/** A digital trace or a bus (D0510): drawn on a fixed 0–1 range. */
const isDigital = (t: PlotTrace | undefined) => !!t && (t.logic !== undefined || t.labels !== undefined);

/**
 * Draw what a digital trace's steps can't say (D0510): X (unknown) spans shaded between low and high, Z (high
 * impedance) spans as a dashed line in the middle, and a bus's value boxes (two lines and the value, crossed at each
 * change), in the canvas's pixels.
 */
function drawDigital(u: uPlot, t: PlotTrace | undefined, key: string, colour: string, fg: string) {
  if (!t || !isDigital(t) || !t.x) return;
  const ctx = u.ctx;
  const dpr = devicePixelRatio;
  const x0 = u.scales.x!.min!, x1 = u.scales.x!.max!;
  const yHi = u.valToPos(1, key, true), yLo = u.valToPos(0, key, true), yMid = u.valToPos(0.5, key, true);
  const left = u.bbox.left, right = u.bbox.left + u.bbox.width;
  ctx.save();
  ctx.beginPath();
  ctx.rect(left, u.bbox.top, u.bbox.width, u.bbox.height);
  ctx.clip();
  for (let i = 0; i < t.x.length; i++) {
    const a = t.x[i]!, b = t.x[i + 1] ?? x1;
    if (b < x0 || a > x1) continue;
    const pa = Math.max(left, u.valToPos(a, "x", true)), pb = Math.min(right, u.valToPos(b, "x", true));
    if (t.labels) {
      // A value box: the two lines, the value in the middle when it fits.
      const notch = Math.min(4 * dpr, (pb - pa) / 2);
      ctx.strokeStyle = colour;
      ctx.lineWidth = 1.5 * dpr;
      ctx.beginPath();
      ctx.moveTo(pa, yMid);
      ctx.lineTo(pa + notch, yHi);
      ctx.lineTo(pb - notch, yHi);
      ctx.lineTo(pb, yMid);
      ctx.lineTo(pb - notch, yLo);
      ctx.lineTo(pa + notch, yLo);
      ctx.closePath();
      ctx.stroke();
      const v = t.labels[i] ?? "";
      ctx.font = `${11 * dpr}px sans-serif`;
      if (ctx.measureText(v).width + 6 * dpr < pb - pa) {
        ctx.fillStyle = fg;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(v, (pa + pb) / 2, yMid);
      }
      continue;
    }
    const c = t.logic?.[i];
    if (c === "x") {
      ctx.fillStyle = colour;
      ctx.globalAlpha = 0.25;
      ctx.fillRect(pa, yHi, Math.max(dpr, pb - pa), yLo - yHi);
      ctx.globalAlpha = 1;
    } else if (c === "z") {
      ctx.strokeStyle = colour;
      ctx.lineWidth = 1.5 * dpr;
      ctx.setLineDash([3 * dpr, 3 * dpr]);
      ctx.beginPath();
      ctx.moveTo(pa, yMid);
      ctx.lineTo(pb, yMid);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
  ctx.restore();
}

/** "every 3rd point": a run too long to draw whole. */
const everyWord = (n: number) => `every ${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")} point`;

const kindWord = (k: TraceKind) => (k === "samples" ? "samples" : k === "steps" ? "digital" : "continuous");

/** Close on a click outside or Esc (the style card, a source's menu, the offset card, Import's list). */
function useDismiss(ref: React.RefObject<HTMLElement | null>, onClose: () => void, active = true) {
  useEffect(() => {
    if (!active) return;
    const away = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    const t = setTimeout(() => window.addEventListener("mousedown", away), 0);
    window.addEventListener("keydown", esc, true);
    return () => {
      clearTimeout(t);
      window.removeEventListener("mousedown", away);
      window.removeEventListener("keydown", esc, true);
    };
  }, [ref, onClose, active]);
}

/** The alias card (D0505, the mockup): "Alias [ … ] Clear"; this plot only, the path still on hover and in Export…. */
function AliasCard(p: { path: string; alias: string; at: { x: number; y: number }; onSet(alias: string): void; onClose(): void }) {
  const ref = useRef<HTMLFormElement>(null);
  useDismiss(ref, p.onClose);
  const [text, setText] = useState(p.alias);
  return (
    <form ref={ref} className="plot-pop plot-alias-card" role="dialog" aria-label={`Alias of ${p.path}`} style={{ left: p.at.x, top: p.at.y }} onSubmit={(e) => (e.preventDefault(), p.onSet(text.trim()))}>
      <span className="muted plot-path">{p.path}</span>
      <label>Alias <input autoFocus value={text} maxLength={40} onChange={(e) => setText(e.target.value)} aria-label="Alias" placeholder="e.g. feedback" /></label>
      <div className="row">
        <button className="mini primary" type="submit">Set</button>
        <button className="mini" type="button" onClick={() => p.onSet("")} disabled={!p.alias}>Clear</button>
      </div>
      <span className="muted">This plot only. The path still shows on hover and in Export….</span>
    </form>
  );
}

function SourceMenu(p: { at: { x: number; y: number }; items: [string, () => void][]; onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, p.onClose);
  return (
    <div ref={ref} className="ctx-menu plot-source-menu" role="menu" style={{ position: "fixed", left: p.at.x, top: p.at.y }}>
      {p.items.map(([text, run]) => <button key={text} role="menuitem" onClick={() => (p.onClose(), run())}>{text}</button>)}
    </div>
  );
}

function OffsetCard(p: { source: PlotSource; unit: string; onSet(v: number): void; onClose(): void }) {
  const ref = useRef<HTMLFormElement>(null);
  useDismiss(ref, p.onClose);
  const [text, setText] = useState(String(p.source.offset ?? 0));
  const v = Number(text);
  return (
    <form ref={ref} className="plot-pop plot-offset" role="dialog" aria-label={`Time offset of ${p.source.label ?? p.source.id}`} onSubmit={(e) => (e.preventDefault(), Number.isFinite(v) && p.onSet(v))}>
      <span className="muted">{p.source.label ?? p.source.id}: added to its x</span>
      <label>Offset ({p.unit || "x"}) <input autoFocus value={text} onChange={(e) => setText(e.target.value)} aria-label="Offset" inputMode="decimal" /></label>
      <div className="row">
        <button className="mini primary" type="submit" disabled={!Number.isFinite(v)}>Set</button>
        <button className="mini" type="button" onClick={p.onClose}>Cancel</button>
      </div>
    </form>
  );
}

// ---------- The style card (D0501): one at a time, from a colour square; what it offers follows the kind of trace ----------

function StyleCard(p: { /** Samples drawn as a line by default (looksDigital). */ line?: boolean; signal: string; title: string; kind: TraceKind; at: { x: number; y: number }; style: TraceStyle; colour: string; onStyle(s: TraceStyle): void; onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, p.onClose);
  const s = p.style;
  const opt = (on: boolean, text: string, aria: string, set: () => void) => <button key={aria} className={`chip plot-opt${on ? " on" : ""}`} aria-pressed={on} aria-label={aria} title={aria} onClick={set}>{text}</button>;
  const width = s.width ?? 1.5;
  return (
    <div ref={ref} className="plot-pop plot-style-card" role="dialog" aria-label={`Style of ${p.signal}`} style={{ left: p.at.x, top: p.at.y }}>
      <div className="muted">{p.title} · {kindWord(p.kind)}</div>
      <div className="plot-swatches" role="group" aria-label="Colour">
        {COLOURS.map((c) => <button key={c} className={`plot-swatch${p.colour.toLowerCase() === c.toLowerCase() ? " on" : ""}`} style={{ background: c }} aria-label={`Colour ${c}`} aria-pressed={p.colour.toLowerCase() === c.toLowerCase()} onClick={() => p.onStyle({ color: c })} />)}
        <input type="color" value={/^#[0-9a-f]{6}$/i.test(p.colour) ? p.colour : "#0072b2"} onChange={(e) => p.onStyle({ color: e.target.value })} aria-label="Another colour" title="Another colour" />
      </div>
      {p.kind === "function" && (
        <>
          <div className="plot-opts" role="group" aria-label="Line"><span className="muted">Line</span>{(["solid", "dash", "dot", "dashdot"] as const).map((d) => opt((s.dash ?? "solid") === d, DASH_GLYPH[d]!, `Line ${d}`, () => p.onStyle({ dash: d })))}</div>
          <div className="plot-opts" role="group" aria-label="Width"><span className="muted">Width</span>{[1, 2, 3].map((w) => opt(Math.round(width) === w, String(w), `Width ${w}`, () => p.onStyle({ width: w })))}</div>
        </>
      )}
      {p.kind === "samples" && (
        <>
          <div className="plot-opts" role="group" aria-label="Point"><span className="muted">Point</span>{(Object.keys(MARKER_GLYPH) as Marker[]).map((m) => opt((s.marker ?? "dot") === m, MARKER_GLYPH[m], `Point ${m}`, () => p.onStyle({ marker: m })))}</div>
          <div className="plot-opts" role="group" aria-label="Size"><span className="muted">Size</span>{SIZES.map(([w, px]) => opt((s.markerSize ?? 5) === px, w, `Size ${w}`, () => p.onStyle({ markerSize: px })))}</div>
          <div className="plot-opts" role="group" aria-label="Join"><span className="muted">Join</span>{(["none", "line", "steps"] as Join[]).map((j) => opt((s.join ?? (p.line && !s.marker ? "line" : "none")) === j, j, `Join ${j}`, () => p.onStyle({ join: j })))}</div>
        </>
      )}
      {p.kind === "steps" && <div className="plot-opts" role="group" aria-label="Width"><span className="muted">Width</span>{[1, 2, 3].map((w) => opt(Math.round(width) === w, String(w), `Width ${w}`, () => p.onStyle({ width: w })))}</div>}
      <div className="plot-opts" role="group" aria-label="Y axis"><span className="muted">Y</span>{opt(s.yScale !== "log", "linear", "Y linear", () => p.onStyle({ yScale: "linear" }))}{opt(s.yScale === "log", "log", "Y log", () => p.onStyle({ yScale: "log" }))}</div>
    </div>
  );
}

// ---------- Open… and the empty window (batch 26 d13; D0505: F's shared Open… dialog, Q0017) ----------

/** What a Plot opens: ngspice raw files, CSVs and text tables, plot JSON; others are listed greyed. */
const plotAccept = (name: string) => /\.(raw|csv|tsv|txt|dat|json)$/i.test(name);

/** The Plot button's window with nothing in it yet: Open… makes the first file the window's own, ticked as before. */
function PlotEmpty(p: { onSwitch?: ((req: OpenTab) => void) | undefined }) {
  const z = useZhinu();
  const [open, setOpen] = useState(false);
  const pick = (r: OpenTab) => (p.onSwitch ? p.onSwitch(r) : window.dispatchEvent(new CustomEvent("zhinu-tab", { detail: r })));
  const choose = (c: OpenChoice) => {
    setOpen(false);
    const id = fileIdOfChoice(c);
    const kb = kbPathOf(id);
    // A run's Plot all (b16): the other points come as the window's family (D0504), as the Simulation window's Plot all.
    const family = c.place === "kb" && c.also?.length ? { family: c.also.map((f) => `disk:workspace:${f}`) } : {};
    pick(kb ? { tab: "plot", kbFile: kb, title: plotFileWhat(kb).label, ...family } : { tab: "plot", fileId: id, title: id.split(/[/:]/).pop()! });
  };
  return (
    <div className="wb plot-panel plot-empty" data-traces={0}>
      <div className="wb-bar plot-bar">
        <strong className="plot-title muted">Nothing plotted yet</strong>
        <span className="plot-grow" />
        <button className="chip" onClick={() => pick({ tab: "plot", title: "Plot: live run", follow: true })} title="The program running with this cell's circuit, as it runs">Live run</button>
        <button className="chip" onClick={() => setOpen(true)} title="Open a simulation run or a CSV file">Open…</button>
      </div>
      <div className="wb-body plot-empty-body">
        <p className="muted">Open a simulation run or a CSV file: from Recent runs, a cell, the knowledge base or this computer. A Lab capture or Live, and an agent asked to plot, open here too.</p>
      </div>
      {open && z.src.client && createPortal(<OpenDialog client={z.src.client} title="Open a run or file" accept={plotAccept} placeholder="Filter: tran, divider, .csv…" {...(z.cellInKb ? { near: z.cellInKb } : {})} onClose={() => setOpen(false)} onOpen={choose} />, document.body)}
    </div>
  );
}

/** A plot file's data, or an error that says why there's nothing to plot (D0497: "no numeric columns: this looks like a BOM").
 *  Opened on purpose, so anything `parsePlot` can plot is plotted (the list's stricter judge doesn't apply). */
function parseOrSayWhy(text: string, name: string): PlotData {
  const why = plotOpenWhy(text);
  if (why) throw new Error(`Nothing to plot in ${name}: ${why}.`);
  return parsePlot(text);
}
