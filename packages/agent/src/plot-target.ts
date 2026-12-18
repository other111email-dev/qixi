/**
 * Which plot an agent's plot tool works on (D0505, batch 31 f1). Ben, 2026-12-09: "the agent put it in a new plot
 * window instead of the one i already have open. can you have it put it in the one already open?"
 *
 * With no run given: the run of the Plot window the person used last (focused), else the one Plot window open, else
 * the latest run (never the agent's scratch run). A window is addressed by its id and changed through `view.plot`
 * (it applies the ops and keeps the view beside its file); with no window open, the view is written beside the file
 * and one Plot window opens on it. A run kept only in the open cell's memory (no folder) keeps the old path
 * (`sim.run.plotView`). The answer says which run it used.
 */
import { fromTraceName, kbPathOf, type PlotOp, type PlotView, type PlotWindowInfo, resolveSignal, type SignalContext, type SignalName } from "@zhinu/core";
import type { ToolContext } from "./tools.ts";

/** Where the tool's plot is: a window (or a file to open one on), or a run in the open cell's memory. */
export type PlotTarget =
  | { kind: "file"; file: string; plot: number; label: string; window?: PlotWindowInfo; why: string }
  | { kind: "run"; uuid: string; plot: number; label: string; why: string }
  /** A window on something that isn't a knowledge base file (a CSV from this computer, a capture): by its id only. */
  | { kind: "window"; window: PlotWindowInfo; label: string; why: string };

/** The person's open Plot windows; none when the session can't say (an older server). */
export async function plotWindows(ctx: ToolContext): Promise<PlotWindowInfo[]> {
  return (await ctx.call("view.plots", {}).catch(() => ({ windows: [] as PlotWindowInfo[] }))).windows;
}

/** A Plot window showing this file (its own file, the same plot). */
const windowOn = (windows: PlotWindowInfo[], file: string, plot: number) => windows.find((w) => w.file === file && (w.plot ?? 0) === plot) ?? windows.find((w) => w.file === file);

/**
 * The plot a tool works on (f1's rule). `run`: an id, "latest", or undefined (the person's Plot window first).
 * Undefined when there is nothing to work on (the reason in `none`).
 */
export async function plotTarget(ctx: ToolContext, run: string | undefined, plot: number): Promise<PlotTarget | { none: string }> {
  const windows = await plotWindows(ctx);
  if (run === undefined) {
    // The window used last; with several and none used yet, the one opened last (a page lists its windows in the
    // order they opened, and the page reported last comes first: review fix 4).
    const w = windows.find((x) => x.focused) ?? windows.find((x) => x.latest) ?? windows[windows.length - 1];
    const why = w?.focused ? "the Plot window you used last" : windows.length === 1 ? "your open Plot window" : "the Plot window opened last";
    if (w?.file) return { kind: "file", file: w.file, plot: w.plot ?? 0, label: w.label ?? w.title, window: w, why };
    if (w?.run) run = w.run;
    // A window on a file from this computer or a capture: that window, by its id (never a second window).
    else if (w) return { kind: "window", window: w, label: w.label ?? w.title, why };
  }
  const r = await ctx.call("plot.runFile", { run: run ?? "latest" }).catch(() => ({}) as { file?: string; label?: string; uuid?: string });
  if (r.file) {
    const w = windowOn(windows, r.file, plot);
    return { kind: "file", file: r.file, plot, label: r.label ?? r.file, ...(w ? { window: w } : {}), why: run && run !== "latest" ? `run ${run}` : "the latest run (no Plot window was open)" };
  }
  if (r.uuid) return { kind: "run", uuid: r.uuid, plot, label: `run ${r.uuid.slice(0, 8)}`, why: run && run !== "latest" ? `run ${run}` : "the latest run" };
  return { none: run && run !== "latest" ? `No simulation run ${run} with a plot ${plot}.` : "No simulation with waveforms yet: run simulate (tran, ac or dc) first." };
}

/** The file's signals and naming context (its own cell's pins, f5). */
export async function fileSignals(ctx: ToolContext, file: string, plot: number): Promise<{ traces: { name: string; unit?: string }[]; ctx: SignalContext; saveAll: boolean }> {
  const n = await ctx.call("plot.names", { file, traces: true, plot });
  const sheetOf = new Map(n.sheets.flatMap((s) => s.parts.map((p) => [p.ref, s.path] as const)));
  const pinsOf = new Map(n.sheets.flatMap((s) => s.parts.map((p) => [p.ref, p.pins] as const)));
  return { traces: n.traces ?? [], ctx: { sheetOf: (r) => sheetOf.get(r), pinsOf: (r) => pinsOf.get(r) }, saveAll: !!n.run?.saveAll };
}

/**
 * A signal as written (D0502, D0505: /amp/FB, /amp/U1.OUT, V(IN), I(R1), U1.3) as the file's trace name. A trace
 * name, a source's signal ("a:V(/IN)") or anything not found is left as written.
 */
export function traceNameIn(name: string, traces: { name: string; unit?: string }[], ctx: SignalContext = {}): string {
  if (traces.some((t) => t.name === name) || /^[^:()/]+:/.test(name)) return name;
  const signals = traces.flatMap((t) => {
    const s = fromTraceName(t.name, ctx, t.unit);
    return s ? [s as SignalName & { trace: string }] : [];
  });
  return resolveSignal(name, signals).found?.trace ?? name;
}

/** Ops with their signals as the file's trace names. */
export function opsIn(ops: PlotOp[], traces: { name: string; unit?: string }[], ctx: SignalContext): PlotOp[] {
  return ops.map((o) => {
    const x = { ...o } as Record<string, unknown>;
    for (const k of ["signal", "a", "b"]) if (typeof x[k] === "string") x[k] = traceNameIn(x[k] as string, traces, ctx);
    return x as PlotOp;
  });
}

/**
 * Apply ops to a file's plot: in its open window (it applies and keeps them), else to the view beside the file, then
 * open one Plot window on it (`show`). Returns the view after, when the tool can know it (no window), and what happened.
 */
export async function applyToFile(ctx: ToolContext, t: Extract<PlotTarget, { kind: "file" }>, ops: PlotOp[], opts: { why?: string; show?: boolean; title?: string } = {}): Promise<{ view?: PlotView; shown: boolean; sent: boolean }> {
  if (t.window) {
    const r = ops.length ? await ctx.call("view.plot", { window: t.window.id, ops }) : { delivered: 1 };
    return { shown: r.delivered > 0, sent: r.delivered > 0 };
  }
  const path = kbPathOf(t.file) ?? t.file;
  let view: PlotView | undefined;
  // The session applies them to the view kept beside the file, labelled as this agent's (D0505).
  if (ops.length) view = (await ctx.call("files.writePlotView", { root: "kb", path, ops, ...(t.plot ? { plot: t.plot } : {}) })).view;
  let shown = false;
  if (opts.show !== false) shown = (await ctx.call("view.openTab", { tab: "plot", kbFile: kbPathOf(t.file) ?? t.file, ...(t.plot ? { plot: t.plot } : {}), title: opts.title ?? t.label }).catch(() => ({ delivered: 0 }))).delivered > 0;
  return { ...(view ? { view } : {}), shown, sent: false };
}

/** One line saying which run the tool used and why (f1: "the agent says which run it used"). */
export const usedLine = (t: PlotTarget) => `Used ${t.label} (${t.why})${t.kind === "file" ? `: ${kbPathOf(t.file) ?? t.file}` : t.kind === "window" ? ", a file not in the knowledge base" : ""}.`;
