/**
 * The simulation view's methods (Qixi Q0016, batch 31 f7): the current setup (sim.setup.*), runs of it
 * (sim.runs.*), testbench cells (sim.testbench.*). Registered with the other sim.* methods (handlers.ts).
 */
import { readFileSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { type Actor, actorLabel, applySetupOps, describePoints, describeSetupOps, readSetup, resultsTable, type SimSetup, SimSetup as SimSetupSchema, type SimSetupMethods, setupProblems } from "@zhinu/core";
import { listViewRuns, readCurrentSetup, readRun, readRunResults, readSimHistory, runDirOf, runRaws, simViewDir, viewTestFiles, writeRun, writeSetup } from "./view.ts";
import { relKey } from "@zhinu/kb-host";

type Handlers = { [M in keyof SimSetupMethods]: (params: SimSetupMethods[M]["params"], client: { actor: Actor }) => Promise<SimSetupMethods[M]["result"]> | SimSetupMethods[M]["result"] };

/** What the setup methods need from the session (more is added by the runner, run-handlers.ts). */
export interface SimSetupHost {
  /** The open design's folder (a cell's views/schematic), if it has one. */
  designFolder(): string | undefined;
  /** The same, only if it is there already: reading must never make a cell's folder (Q0062). Default: `designFolder`. */
  folderIfAny?(): string | undefined;
  /** The open design's test files (Project.sims names). */
  testNames(): string[];
  /** The knowledge base folder (for run paths relative to it). */
  kbRoot(): string | undefined;
  /** The cell's name for run labels. */
  cellName(): string | undefined;
  /** Files of the view changed (clients reload). */
  filesChanged(): void;
  /** Whether a run is out of date (a cell, the setup or a test file changed since). */
  outOfDate?(view: string, r: import("@zhinu/core").RunRecordV2): boolean;
}

/** The view folder, or an error saying why there's none. */
export function viewOrThrow(host: SimSetupHost): string {
  const d = host.designFolder();
  if (!d) throw new Error("This cell has no folder in the knowledge base yet, so it has no simulation view: save it first");
  return simViewDir(d);
}

const tests = (host: SimSetupHost, view: string) => [...new Set([...host.testNames(), ...viewTestFiles(view)])].sort();

/** The view folder relative to the knowledge base, when it is inside it (additive `path` of sim.setup.get). */
const kbPathOf = (kb: string | undefined, view: string) => {
  if (!kb) return {};
  const rel = relKey(kb, view);
  return rel && !rel.startsWith("..") && !isAbsolute(rel) ? { path: rel.split(sep).join("/") } : {};
};

export function setupHandlers(host: SimSetupHost): Pick<Handlers, "sim.setup.get" | "sim.setup.write" | "sim.setup.edit" | "sim.setup.undo" | "sim.runs.list" | "sim.runs.get" | "sim.runs.name"> {
  const result = (view: string, setup: SimSetup, hash: string) => ({ setup, hash, problems: setupProblems(setup, tests(host, view)) });
  return {
    "sim.setup.get": () => {
      const d = (host.folderIfAny ?? host.designFolder)();
      if (!d) return { setup: SimSetupSchema.parse({ setupSchemaVersion: 1, tests: host.testNames().map((name) => ({ name })) }), exists: false, hash: "", problems: [], points: "", tests: host.testNames(), history: [], dir: null };
      const view = simViewDir(d);
      const t = tests(host, view);
      const cur = readCurrentSetup(view, t);
      return { setup: cur.setup, exists: cur.exists, hash: cur.hash, problems: [...(cur.error ? [cur.error] : []), ...setupProblems(cur.setup, t)], points: describePoints(cur.setup), tests: t, history: readSimHistory(view, 30).map(({ before: _b, ...l }) => l), dir: view, ...kbPathOf(host.kbRoot(), view) };
    },
    "sim.setup.write": ({ setup, why }, client) => {
      const view = viewOrThrow(host);
      const r = SimSetupSchema.safeParse(setup);
      if (!r.success) throw new Error(`sim.setup.write: ${r.error.issues.map((i) => `${i.path.join(".") || "(top)"} ${i.message}`).join("; ")}`);
      const w = writeSetup(view, r.data, { at: new Date().toISOString(), by: actorLabel(client.actor), what: "setup", ...(why ? { why } : {}), change: "setup written whole" });
      host.filesChanged();
      return result(view, r.data, w.hash);
    },
    "sim.setup.edit": ({ ops, why }, client) => {
      if (!Array.isArray(ops) || !ops.length) throw new Error("sim.setup.edit needs ops (e.g. [{ op: \"variable.set\", variable: { name: \"VDD\", value: \"9\" } }])");
      const view = viewOrThrow(host);
      const cur = readCurrentSetup(view, tests(host, view));
      const next = applySetupOps(cur.setup, ops);
      const w = writeSetup(view, next, { at: new Date().toISOString(), by: actorLabel(client.actor), what: "setup", ...(why ? { why } : {}), change: describeSetupOps(ops) });
      host.filesChanged();
      return result(view, next, w.hash);
    },
    "sim.setup.undo": (_p, client) => {
      const view = viewOrThrow(host);
      // The newest setup or restore line whose `after` is the current text: its `before` comes back.
      const cur = readCurrentSetup(view, tests(host, view));
      const hist = readSimHistory(view, 500).filter((l) => l.what !== "test");
      const last = hist[hist.length - 1];
      if (!last || last.after !== cur.hash) throw new Error(last ? "setup.json was changed outside Zhinü since its last recorded edit, so there's nothing to undo safely" : "Nothing to undo in the setup");
      if (last.before === undefined) throw new Error("The last setup change made setup.json; there's no earlier setup to go back to");
      const setup = readSetup(last.before);
      const w = writeSetup(view, setup, { at: new Date().toISOString(), by: actorLabel(client.actor), what: "setup", why: "undo", change: `undo: ${last.change}` });
      host.filesChanged();
      return { setup, hash: w.hash, undid: last.change };
    },
    "sim.runs.list": ({ scratch }) => {
      const d = (host.folderIfAny ?? host.designFolder)();
      if (!d) return { runs: [], dir: null };
      const view = simViewDir(d);
      const kb = host.kbRoot(), name = host.cellName();
      return { runs: listViewRuns(view, { ...(scratch === false ? { scratch: false } : {}), ...(kb ? { kbRoot: kb } : {}), ...(name ? { cellName: name } : {}), ...(host.outOfDate ? { outOfDate: (r) => host.outOfDate!(view, r) } : {}) }), dir: view };
    },
    "sim.runs.get": ({ dir }) => {
      const view = viewOrThrow(host);
      const abs = runDirOf(view, dir);
      const kb = host.kbRoot(), name = host.cellName();
      const summary = listViewRuns(view, { ...(kb ? { kbRoot: kb } : {}), ...(name ? { cellName: name } : {}), ...(host.outOfDate ? { outOfDate: (r) => host.outOfDate!(view, r) } : {}) }).find((r) => r.dir === dir);
      if (!summary) throw new Error(`No run ${dir}`);
      const results = readRunResults(view, dir);
      let setup: SimSetup | null = null;
      try {
        setup = readSetup(readFileText(join(abs, "setup.json")) ?? "");
      } catch {
        setup = null;
      }
      const frozen: Record<string, string> = {};
      for (const t of summary.record.tests) {
        const text = readFileText(join(abs, `${t}.cir`));
        if (text !== undefined) frozen[t] = text;
      }
      // Re-evaluated with other outputs (review fix 5): the table uses those; the frozen setup is as it ran.
      const outputs = summary.record.reevaluated?.outputs;
      return { summary: { ...summary, raws: runRaws(view, dir) }, results, table: setup ? resultsTable(outputs ? { ...setup, outputs } : setup, results) : null, setup, tests: frozen };
    },
    "sim.runs.name": ({ dir, name }) => {
      const view = viewOrThrow(host);
      const rec = readRun(view, dir);
      if (!rec) throw new Error(`No run ${dir}`);
      const n = String(name ?? "").trim().slice(0, 80);
      const next = { ...rec };
      if (n) next.name = n;
      else delete next.name;
      writeRun(view, dir, next);
      host.filesChanged();
      return { dir, record: next };
    },
  };
}

function readFileText(p: string): string | undefined {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return undefined;
  }
}
