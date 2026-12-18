/**
 * Agent tools for computed traces (Zhinü D0503, batch 30 e9). Ben,
 * 2026-12-08: "so are you not able to do calculations on simulation results?
 * i'm not asking to rerun sim, but rather try to do math with the results of
 * the sim, and plot result of that math".
 *
 * - sim_evaluate: run a Python script on a simulation run's signals and get
 *   numbers back (a scalar, or a short summary of a waveform), to check the
 *   maths before plotting. Nothing is kept.
 * - plot_compute: add, change or remove a computed trace in the Plot window
 *   (a run's plot keeps it in the cell; another window by its title). The
 *   trace is the script, run again when the plot opens; an agent's is a
 *   proposal until the person keeps it.
 * Both answer with the formula as LaTeX, generated from the script (py-latex.ts),
 * so the chat can show the person what will run. A helper, never needed (D0009).
 */
import { type ComputeAnswer, computedKey, formatSi, type PlotData, type PlotOp, type Project, runsOf, toLatexOrCode, viewFor } from "@zhinu/core";
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";
import { applyToFile, plotTarget, type PlotTarget, usedLine } from "./plot-target.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

/** What the script language is, said once for both tools. */
const LANGUAGE =
  'The script is Python with numpy (np) and scipy: its last line (or `result = …`) is the result. Signals by name: V("OUT"), V("amp/FB"), I("R1"), S("CH1") for any other column, all on the plot\'s x grid (`x`, time or frequency; SPICE\'s uneven steps included). Use the libraries\' own functions (np.gradient(v, x), scipy.signal.hilbert, scipy.signal.welch, np.sqrt(np.mean(v**2)), …) and the helpers rms, average, deriv, integ, cross, crossings, frequency, risetime, falltime, thd, psd, shift(v, degrees) (packages/server/src/python/qixi_calc.py). A result is an array as long as x, a number, or (x, y) for a result on its own grid (a spectrum). It runs in the person\'s Python (contained: no network, no files) or in Pyodide; numpy/scipy missing → tell the person and ask before installing (they use Settings → Python). ';

/** The plot of a run, by uuid (or its start) or "latest". */
function runPlot(p: Project, run: string, plot: number): { uuid: string; plot: PlotData } | undefined {
  const runs = runsOf(p);
  const r = run === "latest" ? runs.find((x) => x.plots.length) : runs.find((x) => x.uuid === run || x.uuid.startsWith(run));
  const pl = r?.plots[plot];
  return r && pl ? { uuid: r.uuid, plot: pl } : undefined;
}

const xSymbol = (plot?: PlotData) => (plot?.x.unit === "Hz" || /freq/i.test(plot?.x.name ?? "") ? "f" : plot?.x.unit === "s" || /time/i.test(plot?.x.name ?? "") ? "t" : "x");

/** The formula for the chat: LaTeX to show, or why the card shows the code instead. */
export function formulaText(code: string, x = "t"): string {
  const f = toLatexOrCode(code, { x });
  return f.latex ? `Formula (LaTeX, show it to the person as $$…$$): ${f.latex}${f.notes.length ? `\n${f.notes.join("\n")}` : ""}` : `No formula: the card shows the Python (${f.why}).`;
}

/** A waveform in a few lines: its range, mean and RMS, and up to `n` points. */
export function summarize(a: ComputeAnswer, xs: number[] | undefined, unit = "", xUnit = "", n = 16): string {
  const fmt = (v: number | null | undefined, u: string) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : formatSi(v, u));
  if (a.kind === "scalar") return `Result: ${fmt(a.value, unit)}`;
  const y = (a.y ?? []).map((v) => (v === null ? NaN : v));
  const x = a.kind === "xy" ? (a.x ?? []).map((v) => (v === null ? NaN : v)) : (xs ?? []);
  const ok = y.filter(Number.isFinite);
  if (!ok.length) return `Result: ${y.length} points, none finite.`;
  const min = Math.min(...ok), max = Math.max(...ok), mean = ok.reduce((s, v) => s + v, 0) / ok.length;
  const rms = Math.sqrt(ok.reduce((s, v) => s + v * v, 0) / ok.length);
  const iMax = y.indexOf(max);
  const L = [`Result: ${y.length} points${a.kind === "xy" ? " on its own x" : ""}; min ${fmt(min, unit)}, max ${fmt(max, unit)}${x[iMax] !== undefined ? ` at ${fmt(x[iMax], xUnit)}` : ""}, mean ${fmt(mean, unit)}, RMS ${fmt(rms, unit)} (per point).`];
  const step = Math.max(1, Math.ceil(y.length / n));
  const pts: string[] = [];
  for (let i = 0; i < y.length; i += step) pts.push(`${fmt(x[i], xUnit)}: ${fmt(y[i], unit)}`);
  L.push(`Every ${step === 1 ? "" : `${step}th `}point: ${pts.join(" · ")}`);
  return L.join("\n");
}

const where = (a: ComputeAnswer) => `Ran in ${a.engine === "native" ? `the person's Python ${a.python ?? ""}${a.contained && a.contained !== "none" ? ` (contained: ${a.contained})` : " (not contained)"}` : `Pyodide ${a.python ?? ""}`} in ${a.ms ?? "?"} ms.`;

function answerText(a: ComputeAnswer): string {
  const L: string[] = [];
  if (!a.ok) L.push(`The script failed: ${a.error}`);
  if (a.missing?.length) L.push(`The person's Python has no ${a.missing.join(", ")}: tell them, and ask before installing (they install it in Settings → Python, into Qixi's own environment; the system Python isn't changed).`);
  if (a.notes?.length) L.push(`Notes: ${a.notes.join("; ")}`);
  if (a.stdout) L.push(`It printed: ${a.stdout.slice(0, 800)}`);
  if (a.engine) L.push(where(a));
  return L.join("\n");
}

const COMPUTED_NAMES = 'Name it from its signals\' names, short, like the maths reads (Ben): a function of one signal "RMS(OUT)", "d/dt(OUT)", "PSD(OUT)"; an operation in words where clearer "OUT shifted 90°"; combinations keep their parts\' names with parentheses around any part that is itself a combination "IN + (OUT shifted 90°)". Never the raw Python, never "expr1".';

/** The run's (or file's) x, for the summary: a run in memory has it; a file's is read by Python, so only its unit is guessed. */
const xOf = (found: { plot: PlotData } | undefined) => found?.plot;

export const COMPUTE_TOOLS: ToolDef[] = [
  tool(
    "sim_evaluate",
    `Do maths on a simulation run's saved results without re-simulating, and get numbers back: a scalar (RMS, frequency, THD, a crossing time) or a short summary of a waveform. Use it to check a calculation before plotting it with plot_compute. With no run given it uses the run in the person's Plot window (the one they used last, else the one open), else the latest run (never your scratch runs); the answer says which. ${LANGUAGE}Show the person the formula (the LaTeX this returns) in your answer.`,
    {
      code: z.string().min(1).describe('Python; e.g. \'rms(V("OUT"))\' or \'V("IN") + np.imag(scipy.signal.hilbert(V("OUT")))\''),
      run: z.string().optional().describe('A simulation run id or "latest"; default: the run in the person\'s Plot window'),
      plot: z.number().int().min(0).default(0).describe("Which of the run's plots: AC 0 = magnitude, 1 = phase"),
      unit: z.string().optional().describe("The result's unit, for the summary (V, A, V²/Hz, s, Hz, %)"),
      why: z.string().optional(),
    },
    async ({ code, run, plot, unit, why }, ctx) => {
      const t = await plotTarget(ctx, run, plot);
      if ("none" in t) return t.none;
      // A window on a file from this computer: the session can't read it, so Python can't run on it from here.
      if (t.kind === "window") return `${usedLine(t)} I can't read that file from here: ask the person to open the run (or put the file in the knowledge base), or give run.`;
      const p = t.kind === "run" ? await ctx.project() : undefined;
      const found = t.kind === "run" && p ? runPlot(p, t.uuid, t.plot) : undefined;
      const a = await ctx.call("python.evaluate", { code, ...(t.kind === "file" ? { file: t.file } : { run: t.uuid }), plot: t.plot, ...(why ? { why } : {}) });
      const x = xOf(found);
      const L = [usedLine(t), formulaText(code, xSymbol(x))];
      if (a.ok) L.push(summarize(a, a.x ? a.x.map((v) => (v === null ? NaN : v)) : x?.x.values, unit, x?.x.unit));
      L.push(answerText(a));
      return L.filter(Boolean).join("\n");
    },
  ),
  tool(
    "plot_compute",
    `Add, change or remove a computed trace in the person's Plot window: the result of a Python script on the plot's signals, drawn like any trace, listed under Computed, with a card showing its formula (LaTeX generated from your script) and the script. Replaces a waveform calculator. ${LANGUAGE}${COMPUTED_NAMES} It is your proposal until the person keeps it. The script is checked by running it first; a failing one isn't added. Show the person the formula (the LaTeX this returns) in your answer, and say what you named it. With no run given it goes into the Plot window the person has open (the one they used last), on the run that window shows; with none open, onto the latest run (never your scratch runs) and one Plot window opens. The answer says which run it used: if that isn't the one the person meant, say so. Give run (an id or "latest") only when the person asks for another run; for a plot that isn't a run's (a CSV, a capture) give its tab \`title\`. When the person writes a formula by hand on the Plot window or a card (ink), read it with read_sketch, write it as Python, and add it here as your proposal: the card shows them the formula printed back from your Python to check before they keep it.`,
    {
      action: z.enum(["add", "edit", "remove"]).default("add"),
      name: z.string().optional().describe('Required to add: e.g. "IN + (OUT shifted 90°)"'),
      code: z.string().optional().describe("Python (required to add)"),
      unit: z.string().optional().describe("The result's unit (V, A, V²/Hz, …)"),
      id: z.string().optional().describe('To edit or remove: the computed trace\'s id ("c1") or name'),
      strip: z.string().optional().describe('Strip id ("s1"…) or "new"; default: the strip of its unit'),
      run: z.string().optional().describe('A simulation run id or "latest"; default: the run in the person\'s Plot window'),
      plot: z.number().int().min(0).default(0),
      title: z.string().optional().describe("The title of a Plot tab that isn't a simulation run's"),
      why: z.string().describe("Why, in the person's words where you can (shown on the card)"),
    },
    async (a, ctx) => {
      if (a.action === "add" && (!a.name || !a.code)) return `To add a computed trace give name and code. ${COMPUTED_NAMES}`;
      if (a.action !== "add" && !a.id) return "Give id (or the trace's name) to edit or remove it.";
      const ops: Record<string, unknown>[] =
        a.action === "remove"
          ? [{ op: "uncompute", id: a.id }]
          : [{ op: "compute", ...(a.id ? { id: a.id } : {}), ...(a.name ? { name: a.name } : {}), ...(a.code ? { code: a.code } : {}), ...(a.unit ? { unit: a.unit } : {}), ...(a.strip ? { strip: a.strip } : {}), why: a.why }];
      if (a.title && !a.run) {
        const r = await ctx.call("view.plot", { title: a.title, ops: ops as never });
        return r.delivered ? `Sent to the plot "${a.title}" in the person's view; it runs the script there.${a.code ? `\n${formulaText(a.code)}` : ""}` : "The person's view isn't open, so nothing was shown.";
      }
      const t = await plotTarget(ctx, a.run, a.plot);
      if ("none" in t) return t.none;
      if (t.kind === "window") {
        // A window on a file from this computer (D0505 review fix 4): that window runs the script itself; not checked here.
        const r = await ctx.call("view.plot", { window: t.window.id, ops: ops as never });
        return [usedLine(t), r.delivered ? `Sent to that Plot window; it runs the script there (not checked first: the session can't read the file).` : "The person's Plot window didn't answer, so nothing changed.", ...(a.code ? [formulaText(a.code)] : [])].join("\n");
      }
      return t.kind === "file" ? computeInFile(a, ops, t, ctx) : computeInRun(a, ops, t, ctx);
    },
  ),
];

type ComputeArgs = { action: "add" | "edit" | "remove"; name?: string | undefined; code?: string | undefined; unit?: string | undefined; id?: string | undefined; strip?: string | undefined; why: string };

/** A computed trace on a run's file (D0505): checked in Python on the file, then into its window or beside it. */
async function computeInFile(a: ComputeArgs, ops: Record<string, unknown>[], t: Extract<PlotTarget, { kind: "file" }>, ctx: ToolContext): Promise<string> {
  const L: string[] = [usedLine(t)];
  const code = a.code;
  let answer: ComputeAnswer | undefined;
  if (a.action !== "remove" && code) {
    answer = await ctx.call("python.evaluate", { code, file: t.file, plot: t.plot, why: a.why });
    if (!answer.ok) return [...L, `Not ${a.action === "add" ? "added" : "changed"}: ${answerText(answer)}`, formulaText(code)].join("\n");
  }
  // A number (RMS, a frequency) is listed under Computed with its value, not drawn until ticked (the mockup's RMS(OUT)):
  // in a window, removed from the strips in the same change, by its name.
  const hide = a.action === "add" && answer?.kind === "scalar" && !a.strip && !!t.window && !!a.name;
  const done = await applyToFile(ctx, t, [...(ops as unknown as PlotOp[]), ...(hide ? [{ op: "remove" as const, signal: `computed:${a.name}` }] : [])], { why: a.why });
  if (t.window && !done.sent) return [...L, "The person's Plot window didn't answer, so nothing changed."].join("\n");
  const list = done.view?.computed ?? [];
  const made = done.view ? (a.action === "add" ? list[list.length - 1] : list.find((c) => c.id === a.id || c.name === a.id)) : undefined;
  if (a.action === "remove") L.push(`Removed ${a.id}${t.window ? " in the person's Plot window" : ""}.`);
  else {
    // A number (RMS, a frequency) is listed under Computed with its value, not drawn until ticked (the mockup's RMS(OUT)).
    if (a.action === "add" && answer?.kind === "scalar" && !a.strip) {
      const key = made ? computedKey(made.id) : undefined;
      if (key && !t.window) await applyToFile(ctx, t, [{ op: "remove", signal: key }], { show: false });
    }
    L.push(`${a.action === "add" ? "Added" : "Changed"} "${made?.name ?? a.name ?? a.id}"${made ? ` (${made.id})` : ""} ${t.window ? "in the person's Plot window" : "to the plot"}, under Computed, as your proposal (the person keeps or drops it on its card).`);
    if (code) L.push(formulaText(code));
    if (answer) L.push(summarize(answer, answer.x ? answer.x.map((v) => (v === null ? NaN : v)) : undefined, made?.unit ?? a.unit, "", 8), answerText(answer));
  }
  if (!t.window && done.shown) L.push("Opened in a Plot window (none was open).");
  return L.filter(Boolean).join("\n");
}

/** A run kept only in the open cell's memory (no folder): as before D0505, through sim.run.plotView. */
async function computeInRun(a: ComputeArgs, ops: Record<string, unknown>[], t: Extract<PlotTarget, { kind: "run" }>, ctx: ToolContext): Promise<string> {
  const p = await ctx.project();
  if (!p) throw new Error("No cell is open. Use list_cells and open_cell first.");
  const found = runPlot(p, t.uuid, t.plot);
  if (!found) return `No simulation run ${t.uuid.slice(0, 8)} with a plot ${t.plot}.`;
  const before = viewFor(found.plot).computed ?? [];
  const old = a.id ? before.find((c) => c.id === a.id || c.name === a.id) : undefined;
  const code = a.code ?? old?.code;
  const L: string[] = [usedLine(t)];
  let answer: ComputeAnswer | undefined;
  if (a.action !== "remove" && code) {
    answer = await ctx.call("python.evaluate", { code, run: found.uuid, plot: t.plot, why: a.why });
    if (!answer.ok) return [`Not ${a.action === "add" ? "added" : "changed"}: ${answerText(answer)}`, formulaText(code, xSymbol(found.plot))].join("\n");
  }
  await ctx.call("dispatch", { commands: { type: "sim.run.plotView", args: { run: found.uuid, plot: t.plot, ops } }, why: a.why });
  const after = viewFor(runPlot((await ctx.project()) ?? p, found.uuid, t.plot)!.plot);
  const list = after.computed ?? [];
  if (a.action === "remove") L.push(`Removed ${old ? `"${old.name}"` : a.id}. Computed traces now: ${list.map((c) => `${c.id} "${c.name}"`).join(", ") || "none"}.`);
  else {
    const made = a.action === "add" ? list.find((c) => !before.some((b) => b.id === c.id)) : list.find((c) => c.id === old?.id);
    const shown = made && after.strips.some((s) => s.signals.includes(computedKey(made.id)));
    if (made && a.action === "add" && answer?.kind === "scalar" && shown && !a.strip) await ctx.call("dispatch", { commands: { type: "sim.run.plotView", args: { run: found.uuid, plot: t.plot, ops: [{ op: "remove", signal: computedKey(made.id) }] } }, why: a.why });
    else if (made && a.action === "add" && !shown) await ctx.call("dispatch", { commands: { type: "sim.run.plotView", args: { run: found.uuid, plot: t.plot, ops: [{ op: "add", signal: computedKey(made.id), ...(a.strip ? { strip: a.strip } : {}) }] } }, why: a.why });
    L.push(`${a.action === "add" ? "Added" : "Changed"} "${made?.name ?? a.name}" (${made?.id ?? a.id}) to run ${found.uuid.slice(0, 8)}'s plot, under Computed, as your proposal (the person keeps or drops it on its card).`);
    L.push(formulaText(code!, xSymbol(found.plot)));
    if (answer) L.push(summarize(answer, found.plot.x.values, made?.unit ?? a.unit, found.plot.x.unit, 8), answerText(answer));
  }
  const r = await ctx.call("view.openTab", { tab: "plot", run: found.uuid, plot: t.plot, title: found.plot.title ?? "Simulation" }).catch(() => ({ delivered: 0 }));
  if (r.delivered) L.push("Shown in the person's Plot window.");
  return L.filter(Boolean).join("\n");
}
