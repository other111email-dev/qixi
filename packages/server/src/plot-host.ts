/**
 * The session's Plot methods of D0505 (batch 31 f1, f5), registered in session.ts:
 * - `plot.names`: the names a Plot file's signals are read by: the cell the file is in, from its path (its run
 *   folder's cell), never the cell open on any connection; its run folder's record (run.json).
 * - `plot.windows` / `view.plots`: a person's page reports its Plot windows; agents read them, so a tool with no run
 *   given works on the run the person is looking at.
 * Read-only for every cell.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type PlotData, cellDirOfPath, cellSignalSheets, checkPlotWindows, computeNetlist, kbPathOf, type Actor, type Methods, plotFileWhat, type PlotNames, type PlotWindowInfo, type Project } from "@zhinu/core";

export interface PlotHost {
  workspace(): string | undefined;
  /** The cell whose folder is `cellDir` (knowledge base path): its id, name and design (open, else its saved copy). */
  cellAt(cellDir: string): Promise<{ id: string; name: string; project: Project } | undefined>;
  /** A plot file's plot as data (its signals' names and units are what `plot.names` adds with `traces`). */
  plotOfFile(file: string, plot: number): Promise<PlotData>;
  /** A run of the asker's open cell as a knowledge base file (`plot.runFile`). */
  runFile(client: Client & { actor: Actor }, run: string): { file?: string; label?: string; uuid?: string };
}

type PlotMethod = "plot.names" | "plot.windows" | "view.plots" | "plot.runFile";
type Client = { id: string; actor?: Actor };

/** A file id or path as a knowledge base path; refuses anything outside it ("..", absolute). */
function kbPath(file: string): string {
  const p = (kbPathOf(file) ?? file).replace(/\\/g, "/").replace(/^\/+/, "");
  if (!p || p.split("/").includes("..") || /^[A-Za-z]:/.test(p)) throw new Error(`Not a file in the knowledge base: ${file}`);
  return p;
}

/** Names cached per cell and the stamp of its saved files: one netlist per cell, not per window. */
const cache = new Map<string, { key: string; names: Pick<PlotNames, "sheets" | "nets"> }>();

export function plotHandlers(host: PlotHost, windows: { set(client: Client, list: PlotWindowInfo[]): void; of(asker: Client & { actor: Actor }): PlotWindowInfo[] }) {
  const h: { [M in PlotMethod]: (params: Methods[M]["params"], client: Client & { actor: Actor }) => Promise<Methods[M]["result"]> | Methods[M]["result"] } = {
    "plot.names": async ({ file, traces, plot }) => {
      if (typeof file !== "string" || !file) throw new Error("plot.names needs file");
      const path = kbPath(file);
      const signals = traces ? (await host.plotOfFile(path, plot ?? 0)).traces.filter((t, i, all) => all.findIndex((x) => x.name === t.name) === i).map((t) => ({ name: t.name, ...(t.unit ? { unit: t.unit } : {}) })) : undefined;
      const withTraces = <T extends object>(r: T) => (signals ? { ...r, traces: signals } : r);
      const ws = host.workspace();
      const what = plotFileWhat(path);
      let run: PlotNames["run"];
      if (ws && what.runDir) {
        try {
          // run.json v1 (D0124) or v2 (Q0016: tests, kind, options.saveAll).
          const rec = JSON.parse(readFileSync(join(ws, what.runDir, "run.json"), "utf8")) as { sim?: string; tests?: string[]; kind?: string; models?: { ref: string; name: string }[]; nodes?: Record<string, string>; saveAll?: boolean; options?: { saveAll?: boolean } };
          if (rec.kind === "scratch") rec.sim = "scratch";
          if (rec.options?.saveAll) rec.saveAll = true;
          rec.sim ??= what.sim ?? rec.tests?.[0];
          run = { ...(rec.sim ? { sim: rec.sim } : {}), models: (rec.models ?? []).map((m) => ({ ref: m.ref, name: m.name })), ...(rec.nodes ? { nodes: rec.nodes } : {}), ...(rec.saveAll ? { saveAll: true } : {}), ...(what.scratch || rec.sim === "scratch" ? { scratch: true } : {}) };
        } catch {
          run = { models: [], ...(what.scratch ? { scratch: true } : {}) };
        }
      }
      const cellDir = cellDirOfPath(path);
      const cell = cellDir ? await host.cellAt(cellDir).catch(() => undefined) : undefined;
      if (!cell || !cellDir) return withTraces({ sheets: [], nets: [], ...(run ? { run } : {}) });
      const key = `${cell.id}|${JSON.stringify(Object.keys(cell.project.sheets))}|${cell.project.name}|${run?.models.map((m) => m.name).join(",") ?? ""}|${projectStamp(cell.project)}`;
      let names = cache.get(cellDir)?.key === key ? cache.get(cellDir)!.names : undefined;
      if (!names) {
        names = cellSignalSheets(cell.project, computeNetlist(cell.project), run?.models ?? []);
        cache.delete(cellDir);
        cache.set(cellDir, { key, names });
        while (cache.size > 8) cache.delete(cache.keys().next().value!);
      }
      return withTraces({ cell: { dir: cellDir, name: cell.name, id: cell.id }, ...names, ...(run ? { run } : {}) });
    },
    "plot.windows": ({ windows: list }, client) => {
      if (client.actor.kind !== "human") throw new Error("Only a person's page reports its Plot windows");
      windows.set(client, checkPlotWindows(list));
      return null;
    },
    "view.plots": (_p, client) => ({ windows: windows.of(client) }),
    "plot.runFile": ({ run }, client) => {
      if (typeof run !== "string" || !run) throw new Error("plot.runFile needs run (an id or \"latest\")");
      return host.runFile(client, run);
    },
  };
  return h;
}

/** A cheap stamp of a design's contents (its sheets' item counts), so a changed cell is named again. */
function projectStamp(p: Project): string {
  return Object.values(p.sheets).map((s) => `${s.symbols.length}.${s.wires.length}.${(s as { labels?: unknown[] }).labels?.length ?? 0}`).join(",");
}

/** Whether a knowledge base path exists (for tests and the agent's run choice). */
export const kbFileExists = (ws: string, path: string) => existsSync(join(ws, path));
