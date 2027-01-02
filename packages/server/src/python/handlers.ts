/**
 * The session's python.* methods (Zhinü D0503), registered in session.ts:
 * run a computed trace's script on a simulation run's plot (or on signals the
 * Plot window sends), and Settings → Python's status, download and install.
 * Read-only for the design: keeping a computed trace is a plot op (`compute`).
 */
import { type Actor, type Methods, type PlotData, type Project, pickSignals, type PythonPrefs, runsOf } from "@zhinu/core";
import type { ComputeRequest, PythonRunner } from "./runner.ts";

type PyMethod = Extract<keyof Methods, `python.${string}`>;
type Handlers = { [M in PyMethod]: (params: Methods[M]["params"], client: { actor: Actor }) => Promise<Methods[M]["result"]> | Methods[M]["result"] };

/** At most this many numbers go to Python in one request (a "save all" run can be large). */
export const MAX_POINTS = 5_000_000;

export interface PythonHost {
  runner(): PythonRunner;
  /** The open design, if any (its simulation runs). */
  project(): Project | undefined;
  /** A plot file of the knowledge base (D0505): its plot `plot`, named by its run folder (run.json, deck.cir); only the signals `pick` names come with values (D0587). */
  plotOfFile?(file: string, plot: number, pick: (p: PlotData) => string[]): Promise<PlotData>;
  /** Settings → Python of the person a request is for (the person, or the one an agent acts for), read per request. */
  prefsOf(actor: Actor): PythonPrefs;
}

/** A run's plot by id (or its start) or "latest". */
export function runPlotOf(p: Project, run: string, plot: number): { uuid: string; plot: PlotData } | undefined {
  const runs = runsOf(p);
  const r = run === "latest" ? runs.find((x) => x.plots.length) : runs.find((x) => x.uuid === run || x.uuid.startsWith(run));
  const pl = r?.plots[plot];
  return r && pl ? { uuid: r.uuid, plot: pl } : undefined;
}

function fits(n: number) {
  if (n > MAX_POINTS) throw new Error(`That's ${n.toLocaleString("en")} numbers to send to Python (at most ${MAX_POINTS.toLocaleString("en")}): name the signals the script reads, V("OUT"), instead of reading them all`);
}

/** The request for a script on a plot: only the signals it names (all when it names them dynamically). */
export function requestFor(code: string, plot: Pick<PlotData, "x"> & { traces: (PlotData["traces"][number] & { aliases?: string[] })[] }): ComputeRequest {
  const traces = pickSignals(code, plot.traces);
  fits(plot.x.values.length + traces.reduce((k, t) => k + t.y.length + (t.x?.length ?? 0), 0));
  return {
    code, x: plot.x.values, xName: plot.x.name, ...(plot.x.unit ? { xUnit: plot.x.unit } : {}),
    signals: traces.map((t) => ({ name: t.name, ...(t.unit ? { unit: t.unit } : {}), y: t.y, ...(t.x ? { x: t.x } : {}), ...(t.aliases ? { aliases: t.aliases } : {}) })),
  };
}

const human = (a: Actor, what: string) => {
  if (a.kind !== "human") throw new Error(`Only a person can ${what} (it downloads from the internet): ask them, and they use Settings → Python`);
};

export function pythonHandlers(host: PythonHost): Handlers {
  return {
    "python.status": (p, client) => {
      return host.runner().status(!!p?.fresh, host.prefsOf(client.actor));
    },
    "python.evaluate": async (p, client) => {
      if (typeof p?.code !== "string" || !p.code.trim()) throw new Error("python.evaluate needs code");
      if (p.code.length > 20_000) throw new Error("The script is over 20,000 characters");
      const prefs = host.prefsOf(client.actor);
      let req: ComputeRequest;
      if (p.data) {
        if (!Array.isArray(p.data.x) || !Array.isArray(p.data.signals)) throw new Error("data is { x: [...], signals: [{ name, y }] }");
        req = requestFor(p.code, { x: { name: p.data.xName ?? "x", ...(p.data.xUnit ? { unit: p.data.xUnit } : {}), values: p.data.x }, traces: p.data.signals.map((s) => ({ name: String(s.name), ...(s.unit ? { unit: s.unit } : {}), y: s.y, ...(s.x ? { x: s.x } : {}), ...(s.aliases ? { aliases: s.aliases } : {}) })) });
      } else if (p.file) {
        if (!host.plotOfFile) throw new Error("This server can't read plot files for Python");
        req = requestFor(p.code, await host.plotOfFile(p.file, p.plot ?? 0, (all) => {
          const names = pickSignals(p.code, all.traces).map((t) => t.name);
          fits((names.length + 1) * all.x.values.length);
          return names;
        }));
      } else {
        const proj = host.project();
        if (!proj) throw new Error("No cell is open, so there's no simulation run to read: open one, or send data");
        const found = runPlotOf(proj, p.run ?? "latest", p.plot ?? 0);
        if (!found) throw new Error(p.run && p.run !== "latest" ? `No simulation run ${p.run} with a plot ${p.plot ?? 0}` : "No simulation with waveforms yet: simulate (tran, ac or dc) first");
        req = requestFor(p.code, found.plot);
      }
      // Every script runs as an agent's (D0503 review fix 2): the code comes from a plot view, which an agent may have
      // written or a shared cell may carry (its `kept` read from a file), even when the person's window sends it.
      // So it runs contained (bubblewrap / sandbox-exec), else in Pyodide, unless Settings → Python allows uncontained.
      return host.runner().run(req, "agent", p.engine, prefs);
    },
    "python.warm": (_p, client) => {
      return { warming: host.runner().warm(host.prefsOf(client.actor)) };
    },
    "python.fetchPyodide": async (_p, client) => {
      human(client.actor, "download Pyodide's packages");
      return host.runner().fetchPyodide();
    },
    "python.install": async (p, client) => {
      human(client.actor, "install Python packages");
      return host.runner().install(p?.packages?.length ? p.packages : undefined, host.prefsOf(client.actor));
    },
  };
}
