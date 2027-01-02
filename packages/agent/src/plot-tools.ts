/**
 * Agent tools for the Plot tab (D0123): list a simulation's signals, add or
 * remove them, arrange strips, set colours, widths, dashes and y scales,
 * zoom. The same plot ops as the tab (plot-view.ts), through the command API:
 * `sim.run.plotView` for a run's plot (kept in the cell) or `view.plot` for
 * any other plot open in the person's view. What an agent adds is labelled
 * with its name, so the tab shows it as AI-made. A helper, never needed (D0009).
 */
import { chipOfTrace, computeNetlist, contextFromNets, fromTraceName, resolveSignal, type SignalContext, type SignalName } from "@zhinu/core";
import { DASHES, JOINS, MARKERS, PLOT_SOURCE_KINDS, type PlotData, type PlotOp, type Project, runsOf, signalTree, type SignalNode, STRIP_LAYOUTS, viewFor } from "@zhinu/core";
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";
import { applyToFile, fileSignals, opsIn, plotTarget, usedLine } from "./plot-target.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

const Range = z.object({ min: z.number(), max: z.number() });
const Op = z.discriminatedUnion("op", [
  z.object({ op: z.literal("add"), signal: z.string().describe('The signal, e.g. "V(OUT)", "V(amp/FB)", "I(R1)", "I(U1/OUT)" (D0502; the run\'s trace names "V(/OUT)", "I(Q1.2)" work too)'), strip: z.string().optional().describe('Strip id ("s1"…) or "new"; default: the strip of its unit') }),
  z.object({ op: z.literal("remove"), signal: z.string() }),
  z.object({ op: z.literal("move"), signal: z.string(), strip: z.string().describe('Strip id or "new"'), index: z.number().int().optional() }),
  z.object({
    op: z.literal("style"),
    signal: z.string(),
    style: z.object({
      color: z.string().optional().describe("#rrggbb or a CSS colour name"),
      width: z.number().optional().describe("0.5–8 px"),
      dash: z.enum(DASHES as [string, ...string[]]).optional(),
      points: z.boolean().optional(),
      visible: z.boolean().optional(),
      yScale: z.enum(["linear", "log"]).optional(),
      marker: z.enum(MARKERS as [string, ...string[]]).optional().describe("Samples (discrete points): the shape of each point"),
      markerSize: z.number().optional().describe("Samples: point size, 2–16 px"),
      join: z.enum(JOINS as [string, ...string[]]).optional().describe('Samples: "none" (dots only), "line" or "steps" between points'),
    }).describe("Colour for any trace; continuous traces: dash and width; samples: marker, markerSize, join; digital (steps): width"),
  }),
  z.object({ op: z.literal("strip"), strip: z.string(), height: z.number().optional().describe("Relative height (1 = normal)") }),
  z.object({ op: z.literal("removeStrip"), strip: z.string() }),
  z.object({ op: z.literal("layout"), layout: z.enum(STRIP_LAYOUTS as [string, ...string[]]).describe('"unit": a strip per unit (V, A, …); "each": a strip per signal (like a digital bus); "single": all in one') }),
  z.object({ op: z.literal("zoom"), x: Range.nullable().optional().describe("null: all of x"), strip: z.string().optional().describe("Each strip has its own x and y zoom; without a strip, x applies to every strip and to strips added after"), y: z.record(z.string(), Range).nullable().optional().describe('By axis key "<unit>|linear" or "<unit>|log"; null: fit') }),
  z.object({ op: z.literal("clear") }),
  z.object({ op: z.literal("difference"), a: z.string(), b: z.string(), strip: z.string().optional() }).describe("Add a trace a − b, computed by the open Plot window (give the window's title)"),
  z.object({
    op: z.literal("source.add"),
    source: z.object({
      kind: z.enum(PLOT_SOURCE_KINDS as [string, ...string[]]).describe('"run" (ref: a run id), or a file: "csv", "capture", "raw" (ngspice), "plot" (JSON)'),
      ref: z.string().describe('A run id, or a file id like "disk:design:sims/rc/runs/<time>/out.raw" or "disk:workspace:<cell>/captures/ch1.csv"'),
      label: z.string().optional(),
      plot: z.number().int().optional().describe("Which of a run's plots"),
      offset: z.number().optional().describe("Added to its x (a time offset)"),
    }),
  }).describe("Import a run or file into the window, beside what it shows; its signals are \"<source id>:<trace>\" (only names are read until a signal is shown)"),
  z.object({ op: z.literal("source.remove"), id: z.string() }),
  z.object({ op: z.literal("alias"), signal: z.string(), alias: z.string().nullable().describe("A short name shown on the chip in this plot only (the full path stays on hover and in Export…); null clears it") }).describe('An alias (D0505): only when the person asks ("alias /amp/FB as feedback")'),
  z.object({ op: z.literal("source.offset"), id: z.string(), offset: z.number() }).describe("Shift a source's x (line up a capture with a simulation)"),
]);

/** The plot of a run, by uuid (or its start) or "latest". */
function runPlot(p: Project, run: string, plot: number): { uuid: string; plot: PlotData } | undefined {
  const runs = runsOf(p);
  const r = run === "latest" ? runs.find((x) => x.plots.length) : runs.find((x) => x.uuid === run || x.uuid.startsWith(run));
  const pl = r?.plots[plot];
  return r && pl ? { uuid: r.uuid, plot: pl } : undefined;
}

/**
 * A signal as the agent wrote it (D0502: V(IN), /IN, IN, amp/FB, I(R1), U1/OUT) as the run's trace name (V(/IN),
 * I(R1), I(U1.3)). A trace name, a source's signal ("a:V(/IN)") or anything not found is left as written.
 */
export function traceNameFor(name: string, plot: Pick<PlotData, "traces">, ctx: SignalContext = {}): string {
  if (plot.traces.some((t) => t.name === name) || /^[^:()/]+:/.test(name)) return name;
  const signals = plot.traces.flatMap((t) => {
    const s = fromTraceName(t.name, ctx, t.unit);
    return s ? [s as SignalName & { trace: string }] : [];
  });
  return resolveSignal(name, signals).found?.trace ?? name;
}

/** Ops with their signals as the run's trace names. */
function opsWithTraceNames(ops: PlotOp[], plot: Pick<PlotData, "traces">, ctx: SignalContext): PlotOp[] {
  return ops.map((o) => {
    const x = { ...o } as Record<string, unknown>;
    for (const k of ["signal", "a", "b"]) if (typeof x[k] === "string") x[k] = traceNameFor(x[k] as string, plot, ctx);
    return x as PlotOp;
  });
}

/** The view and signals of a plot, in words. */
export function plotText(plot: PlotData, opts: { signals?: boolean; ctx?: SignalContext } = {}): string {
  const ctx = opts.ctx ?? {};
  const v = viewFor(plot);
  const L = [`Strips (layout "${v.layout}"):`];
  for (const s of v.strips) L.push(`  ${s.id}: ${s.signals.map((x) => `${chipOfTrace(x, ctx, plot.traces.find((t) => t.name === x)?.unit)}${v.by?.[x] ? ` [added by ${v.by[x]}]` : ""}${v.styles[x]?.visible === false ? " (hidden)" : ""}`).join(", ")}`);
  if (!v.strips.length) L.push("  (nothing shown)");
  if (v.x) L.push(`x zoom (new strips start there): ${v.x.min} … ${v.x.max}`);
  for (const s of v.strips) if (s.x) L.push(`${s.id} x zoom: ${s.x.min} … ${s.x.max}`);
  for (const s of v.sources ?? []) L.push(`Source ${s.id}: ${s.kind} ${s.ref}${s.offset ? `, offset ${s.offset}` : ""}${s.by ? ` [imported by ${s.by}]` : ""}`);
  for (const m of v.measurements ?? []) L.push(`Measurement ${m.name ?? m.id}: ${m.b ? `Δx ${m.dx}${m.xUnit ?? ""}, Δy ${m.dy}${m.yUnit ?? ""}` : `${m.a.signal} at ${m.a.x}, ${m.a.y}`}`);
  if (opts.signals) {
    // People's names (D0502): V(IN), V(amp/FB), I(R1); ops take these or the trace names.
    const names = plot.traces.map((t) => `${chipOfTrace(t.name, ctx, t.unit)}${t.unit ? ` [${t.unit}]` : ""}`);
    L.push(`Signals in this plot (${names.length}${plot.saved === "all" ? ", saved with save all" : "; pin currents and sub-circuit nodes need a re-run with save_all"}): ${names.slice(0, 200).join(", ")}${names.length > 200 ? ", …" : ""}`);
  }
  return L.join("\n");
}

/** The signal tree of a plot, folders and counts only (for finding where signals are). */
export function treeText(nodes: SignalNode[], depth = 0, out: string[] = []): string[] {
  for (const n of nodes) {
    if (out.length > 300) break;
    const leaves = (x: SignalNode): number => (x.children ? x.children.reduce((k, c) => k + leaves(c), 0) : x.saved ? 1 : 0);
    out.push(`${"  ".repeat(depth)}${n.label}${n.children ? ` (${leaves(n)} saved)` : n.saved ? "" : " (not saved)"}`);
    if (n.children && depth < 2) treeText(n.children, depth + 1, out);
  }
  return out;
}

export const PLOT_TOOLS: ToolDef[] = [
  tool(
    "arrange_plot",
    'Show and arrange waveforms in the person\'s Plot window, as they would in its signal tree: add/remove signals, put them in stacked strips (each with its own x and y zoom and y axis; by default a strip per unit, so a 250 V supply doesn\'t flatten µA currents), one strip per signal ("each", like a digital bus), colours, widths, dashes (continuous traces), point shape, size and join (samples), log y, hide/show, zoom, a difference trace, and sources: import another run or a CSV / capture into the window to compare (source.add; Import… in the window). With no run given it works on the Plot window the person has open (the one they used last), on the run that window shows; with none open, on the latest run (never your scratch runs), and one Plot window opens; the answer says which run it used. Give run (an id or "latest") only for another run; for another plot open in the person\'s view (a CSV, a lab capture), give its tab `title` instead. Signals by their flat names (/IN, /amp/FB, /R1, /amp/U1.OUT) or any older form (V(IN), I(R1), U1.3). Without ops it lists the run\'s signals and strips. Signals the run didn\'t keep (pin currents, sub-circuit insides) need simulate with save_all.',
    {
      run: z.string().optional().describe('A simulation run id or "latest"; default: the run in the person\'s Plot window'),
      plot: z.number().int().min(0).default(0).describe("Which of the run's plots: AC 0 = magnitude, 1 = phase"),
      title: z.string().optional().describe("The title of a Plot tab that isn't a simulation run's"),
      ops: z.array(Op).optional(),
      show: z.boolean().default(false).describe("Also open (or bring forward) the run's plot on the person's screen: once, for the finished result of what they asked, or when they ask to see it. Without it a window that is already open still changes, and the arrangement is kept for when they open the run"),
      why: z.string().optional(),
    },
    async ({ run, plot, title, ops, show, why }, ctx) => {
      if (title && !run) {
        if (!ops?.length) return "Give ops to change a plot tab by its title (its signals are the trace names shown in its legend).";
        const r = await ctx.call("view.plot", { title, ops: ops as PlotOp[] });
        return r.delivered ? `Sent ${ops.length} change(s) to the plot "${title}" in the person's view.` : "The person's view isn't open, so nothing was shown.";
      }
      // Which plot (D0505, f1): the person's Plot window first, else the latest run (never scratch).
      const t = await plotTarget(ctx, run, plot);
      if ("none" in t) return t.none;
      if (t.kind === "window") {
        // A window on a file from this computer (D0505 review fix 4): that window, by its id; its signals as written.
        if (!ops?.length) return `${usedLine(t)} Its signals are listed in the person's window; give ops to change it.`;
        const r = await ctx.call("view.plot", { window: t.window.id, ops: ops as PlotOp[] });
        return `${usedLine(t)} ${r.delivered ? `Sent ${ops.length} change(s) to that Plot window.` : "The person's Plot window didn't answer, so nothing changed."}`;
      }
      if (t.kind === "file") {
        const f = await fileSignals(ctx, t.file, t.plot);
        const done = await applyToFile(ctx, t, ops?.length ? opsIn(ops as PlotOp[], f.traces, f.ctx) : [], { ...(why ? { why } : {}), show, title: t.label });
        const L = [usedLine(t)];
        if (ops?.length) L.push(t.window ? (done.sent ? `Sent ${ops.length} change(s) to the person's Plot window.` : "The person's Plot window didn't answer, so nothing changed.") : `Changed the plot kept beside the file.`);
        const data = { title: t.label, x: { name: "x", values: [] }, traces: f.traces.map((x) => ({ ...x, y: [] as number[] })), ...(f.saveAll ? { saved: "all" } : {}), ...(done.view ? { view: done.view } : {}) } as unknown as PlotData;
        if (!t.window || !ops?.length) L.push(plotText(data, { signals: !ops?.length, ctx: f.ctx }));
        if (!ops?.length) L.push("Signal browser (the tab's sidebar):", ...treeText(signalTree({ traces: f.traces })));
        if (done.shown && !t.window) L.push("Shown in a Plot window (none was open on it).");
        return L.join("\n");
      }
      const p = await ctx.project();
      if (!p) throw new Error("No cell is open. Use list_cells and open_cell first.");
      const found = runPlot(p, t.uuid, plot);
      // The cell's pins, so I(U1/OUT) names U1's pin 3 (D0502), as the window does.
      const sigCtx = contextFromNets(computeNetlist(p).nets);
      if (!found) return `No simulation run ${t.uuid.slice(0, 8)} with a plot ${plot}.`;
      if (ops?.length) await ctx.call("dispatch", { commands: { type: "sim.run.plotView", args: { run: found.uuid, plot, ops: opsWithTraceNames(ops as PlotOp[], found.plot, sigCtx) as never } }, why: why ?? "arrange the plot" });
      const after = runPlot((await ctx.project()) ?? p, found.uuid, plot)!;
      const sheets = Object.keys(p.sheets).length;
      const L = [usedLine(t), `Run ${found.uuid.slice(0, 8)}, plot ${plot} "${after.plot.title ?? ""}".`, plotText(after.plot, { signals: !ops?.length, ctx: sigCtx })];
      if (!ops?.length && sheets) L.push("Signal browser (the tab's sidebar):", ...treeText(signalTree({ traces: after.plot.traces })));
      if (show) {
        const r = await ctx.call("view.openTab", { tab: "plot", run: found.uuid, plot, title: after.plot.title ?? "Simulation" }).catch(() => ({ delivered: 0 }));
        if (r.delivered) L.push("Shown in the person's Plot tab (it follows these changes).");
      }
      return L.join("\n");
    },
  ),
];
