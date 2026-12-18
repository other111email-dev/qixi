/**
 * Plot views of simulation runs (D0123), spread into engine.ts `commands`.
 * How a run's plot is shown (strips, styles, zoom) is kept with the plot in
 * the run, so it comes back when the plot is opened again. Annotation-only,
 * like the runs themselves: off the design's undo stack.
 *
 * The Plot tab and agents use the same ops (plot-view.ts); an agent's added
 * or styled signals are labelled with its name, so the tab shows them as
 * AI-made.
 *
 * Note on imports: engine.ts imports this file, so CommandError is only used
 * inside functions here (ES module cycle).
 */
import { z } from "zod";
import { CommandError, type CommandDef } from "./engine.ts";
import { applyPlotOps, checkPlotOps, checkPlotView, viewFor } from "./plot-view.ts";
import { actorLabel } from "./provenance.ts";
import { runsOf } from "./sim.ts";

const Args = z.object({
  /** A run's uuid (or its first 8 characters), or "latest". */
  run: z.string().min(1),
  /** Which of the run's plots (AC: 0 magnitude, 1 phase). */
  plot: z.number().int().min(0).default(0),
  /** Plot ops to apply to the plot's view. */
  ops: z.array(z.record(z.string(), z.unknown())).optional(),
  /** Or a whole view to store (the Plot tab's zoom, say). */
  view: z.record(z.string(), z.unknown()).optional(),
});

export const plotCommands = {
  "sim.run.plotView": {
    args: Args,
    annotation: true,
    capability: "annotate",
    apply(d, a, ctx) {
      const runs = runsOf(d);
      const run = a.run === "latest" ? runs.find((r) => r.plots.length) : runs.find((r) => r.uuid === a.run || r.uuid.startsWith(a.run));
      if (!run) throw new CommandError(a.run === "latest" ? "No simulation run with waveforms yet" : `No simulation run ${a.run}`);
      const plot = run.plots[a.plot];
      if (!plot) throw new CommandError(`Run ${run.uuid.slice(0, 8)} has ${run.plots.length} plot(s); there's no plot ${a.plot}`);
      if (!a.ops && !a.view) throw new CommandError("Give ops or a view");
      try {
        const by = ctx.actor.kind === "human" ? undefined : actorLabel(ctx.actor);
        const person = ctx.actor.kind === "human" ? ctx.actor.id : ctx.actor.onBehalfOf;
        const next = a.view ? checkPlotView(a.view) : applyPlotOps(viewFor(plot), checkPlotOps(a.ops), plot, by, person);
        // Computed traces change only through their ops (D0503): a whole view from an agent keeps the ones there were (so it can't keep its own).
        if (a.view && by) {
          const old = (plot as { view?: { computed?: typeof next.computed } }).view?.computed;
          if (old?.length) next.computed = old;
          else delete next.computed;
        }
        (plot as { view?: unknown }).view = next;
      } catch (e) {
        throw new CommandError((e as Error).message);
      }
      ctx.touched(run.uuid);
    },
  } satisfies CommandDef<{ run: string; plot: number; ops?: Record<string, unknown>[] | undefined; view?: Record<string, unknown> | undefined }>,
};
