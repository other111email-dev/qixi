/**
 * Runs of the simulation view's setup (Qixi Q0016, batch 31 f7, f12): every point × test a separate ngspice job, at
 * most "Jobs at once" (default min(cores − 1, 3)) running, each point's outputs evaluated in Python as soon as it ends
 * (D0503's runner), a results.jsonl line per point; resumable after a crash or a stop (points without a line run);
 * Re-evaluate without simulating; what changed since, the testbench as it ran, restore its setup; testbench cells.
 */
import { cpus } from "node:os";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, renameSync, appendFileSync as appendFile } from "node:fs";
import { basename, dirname, join } from "node:path";
import {
  type Actor, actorLabel, addReport, isStop, type LimitMode, limitPoint, limitText, isUnsourcedText, defaultJobs, emptySetup, fnv1a64, parseRun, plotsFrom, type PlotData, pointFolder, pointPass, type PointSettings, pointSettings, readSetup, RESULTS_FILE, resultLineText, resultsText, resultsTable, type ResultLine,
  type RunRecordV2, type SetupBinding, type SetupOutput, type SimPoint, type SimRun, type SimRunChange, type SimSetup, type SimSetupMethods, SIM_SETUP_FILE, SIM_POINTS_DIR, RAW_FILE, setupPoints, setupProblems, setupText, simTextHash, specPass, type SpiceNetlist, type ComputeAnswer,
} from "@zhinu/core";
import { asked } from "../access/limits.ts";
import { jobs } from "../jobs.ts";
import { withJobSlot } from "./slots.ts";
import { type SimSetupHost, viewOrThrow } from "./setup-handlers.ts";
import { appendSimHistory, cellHistory, NOT_CIRCUIT, newRunDir, readCurrentSetup, readRun, readRunResults, readSimHistory, runDirOf, viewTestFiles, writeSetup } from "./view.ts";
import { type SlotFill, testbenchHandlers } from "./testbench.ts";

type Handlers = { [M in keyof SimSetupMethods]: (params: SimSetupMethods[M]["params"], client: { actor: Actor }) => Promise<SimSetupMethods[M]["result"]> | SimSetupMethods[M]["result"] };
type RunMethods = "sim.setup.run" | "sim.runs.resume" | "sim.runs.stop" | "sim.runs.reevaluate" | "sim.runs.changes" | "sim.runs.asRan" | "sim.runs.restore" | "sim.testbench.create" | "sim.testbench.list";

export interface TestToRun {
  name: string;
  text: string;
  author: "human" | "agent";
  approved: boolean;
  /** A person wrote it as it is, or last changed it (Q0095). */
  own?: boolean;
}
export interface TestResult {
  out: { plots: unknown[]; log: string; stopped?: string };
  error?: string | undefined;
  made: Omit<SimRun, "uuid" | "at" | "by">;
  analyses: string[];
  seconds: number;
}
export interface PreparedLike {
  netlist: SpiceNetlist;
  elementName(ref: string): string | undefined;
  circuit: { hash: string };
}

/** What the runner needs from simHandlers (its closure: the netlist, safety checks, ngspice). */
export interface RunDeps<P extends PreparedLike> {
  prepareRun(actor: Actor, tests: TestToRun[], opts: { standIns: boolean; beforeChange?: () => void; bindings?: SetupBinding[]; config?: string; fill?: SlotFill; boardCopper?: boolean }): Promise<P>;
  runTest(prep: P, actor: Actor, test: { name: string; text: string }, abs: string, opts: { saveAll?: boolean; point?: PointSettings; label: string; onStart?: (jobId: string) => void; /** At the first datasheet limit passed (D0599). */ limits?: LimitMode }): Promise<TestResult>;
  baseRecord(prep: P, actor: Actor, at: string, o: { why?: string | undefined; name?: string; tests: string[]; points: number; mode: RunRecordV2["mode"]; kind: RunRecordV2["kind"]; jobs?: number; netlist?: RunRecordV2["netlist"] }): RunRecordV2;
  /** Whether a person wrote this text of a simulation file, or last changed it (Q0095). */
  personsOwn(name: string, text: string): boolean;
  /** The run's line for supplies nothing feeds, once its tests ran (unsourced.ts). */
  deadRails(prep: P): string[];
  writeRunFile(view: string, runRel: string, rec: RunRecordV2): void;
  freezeInputs(view: string, runRel: string, tests: Record<string, string>, setupText?: string): void;
  netlistOf(): SpiceNetlist;
  /** The capacitors a run with the board's copper would add now (D0535); undefined when it would be refused. */
  boardLinesNow(): string[] | undefined;
  keepRaw(actor: Actor): number;
  /** A bench's slot filled for one run (Qixi Q0045). */
  resolveFill?(p: { fill: string; entry?: string; pins?: Record<string, string> }): SlotFill;
}

/** More of the session the runner needs (beyond the setup methods'). */
export interface RunHost extends SimSetupHost {
  /** The open design's test files with who wrote them and what the person approved (Project.sims). */
  testFiles(): Record<string, { text: string; author: "human" | "agent"; approved?: { hash: string } }>;
  /** Run a Python expression on a plot (D0503's runner, contained); undefined when Python isn't there. */
  evaluate?(code: string, plot: PlotData, actor: Actor): Promise<ComputeAnswer>;
  /** Put a run's frozen test file back through the design's commands (undoable, the design's history): not the actor's own words, so risky lines in it wait for approval. */
  writeTestFile(actor: Actor, name: string, text: string, why: string): void;
  /** Make a cell in the knowledge base (testbench cells), not opened: its design id, folder and README id. */
  /** `library` (+ `folder`, as given): made in that library instead of a project (a library part's bench beside it, D0514). */
  makeCell?(actor: Actor, opts: { project?: string; library?: string; folder?: string; name: string; /** Nobody chose the name: a number when it is taken (Qixi Q0101). */ ownName?: boolean; why: string }): Promise<{ cell: string; path: string; id: string }>;
  /** A cell's schematic as a subcircuit (a testbench's device, Q0016). */
  deviceSubckt?(cellPath: string): { text: string; ports: { net: string; node: string }[]; name: string };
}

// ---------------------------------------------------------------------------------------------------------------------
// Runs going on in this process (by view + run folder): stop flags and job ids. A run.json that says "running" with no
// entry here was left by a process that ended (a crash): it reads as "interrupted".

interface Live {
  stop: boolean;
  jobs: Set<string>;
  done: Promise<void>;
}
const live = new Map<string, Live>();
const liveKey = (view: string, dir: string) => `${view}\u0000${dir}`;

/**
 * Batch 31 review fix 2: a run's key is taken synchronously, before anything awaits, so two Resumes (or a Resume while
 * it runs) can't start two executors. `release` on an error before the executor starts.
 */
function reserve(view: string, dir: string): Live {
  const key = liveKey(view, dir);
  if (live.has(key)) throw new Error(`${dir} is running`);
  const me: Live = { stop: false, jobs: new Set(), done: Promise.resolve() };
  live.set(key, me);
  return me;
}
const release = (view: string, dir: string, me: Live) => {
  if (live.get(liveKey(view, dir)) === me) live.delete(liveKey(view, dir));
};

/** An agent may start at most this many points in one run (review fix 6); a person can start more. */
export const AGENT_MAX_POINTS = 200;
const agentPointsOk = (actor: Actor, n: number) => {
  if (actor.kind !== "human" && n > AGENT_MAX_POINTS) throw new Error(`That's ${n} points: an agent starts at most ${AGENT_MAX_POINTS} in one run. Ask the person to start it (Run in the Simulation window), or narrow the sweep.`);
};
export const isLive = (view: string, dir: string) => live.has(liveKey(view, dir));

/** A run's state as it is now: "running" left by an ended process reads "interrupted". */
export const stateNow = (view: string, dir: string, r: RunRecordV2): RunRecordV2["state"] => (r.state === "running" && !isLive(view, dir) ? "interrupted" : r.state);

/** Signals of a point's out.raw as a plot (the first analysis), for its outputs. `cut`: only a part of it was read. */
function plotOf(abs: string, nodes: Record<string, string>): { plot: PlotData; cut?: string } | undefined {
  let bytes: Uint8Array;
  try {
    bytes = readFileSync(join(abs, RAW_FILE));
  } catch {
    return undefined;
  }
  const said: string[] = [], raws = parseRun(bytes, said);
  for (const p of raws) {
    const pl = plotsFrom(p, { nodes, elements: [] }, p.plotname);
    // What was left out comes after the last one that was read, or is the end of it.
    if (pl[0]) return { plot: pl[0], ...(said.length && p === raws.at(-1) ? { cut: said.join("; ") } : {}) };
  }
  return undefined;
}

/** The tests of a point whose results stop at a limit, each with the finding in words. */
const stoppedTests = (l: Pick<ResultLine, "tests">): Record<string, string> =>
  Object.fromEntries(Object.entries(l.tests).flatMap(([t, r]) => (r.limits?.stopped.length ? [[t, limitText(r.limits.findings.find(isStop) ?? r.limits.findings[0]!)]] : [])));

const pyName = (n: string) => /^[A-Za-z_]\w*$/.test(n);

/** A point's outputs (expressions) evaluated, each against its spec. Earlier outputs of the same test are variables. */
async function evaluateOutputs(host: RunHost, actor: Actor, outputs: SetupOutput[], tests: string[], pointAbs: (test: string) => string, nodes: Record<string, string>, /** Tests whose results stop at a datasheet limit (D0599), with what it was. */ stopped: Record<string, string> = {}): Promise<ResultLine["outputs"]> {
  const out: ResultLine["outputs"] = {};
  for (const test of tests) {
    const mine = outputs.filter((o) => o.test === test && o.kind === "expression");
    if (!mine.length) continue;
    const read = plotOf(pointAbs(test), nodes), plot = read?.plot;
    const known: string[] = [];
    for (const o of mine) {
      const key = `${o.test}/${o.name}`;
      if (!plot) {
        out[key] = { value: null, error: "no waveforms for this point (its test failed, or Keep waveforms dropped them)", ...(o.spec ? { pass: false } : {}) };
        continue;
      }
      if (stopped[test]) {
        out[key] = { value: null, error: `not evaluated: the results stop where a datasheet limit was passed (${stopped[test]})`, ...(o.spec ? { pass: false } : {}) };
        continue;
      }
      // A number from a part of a waveform would look like any other.
      if (read?.cut) {
        out[key] = { value: null, error: `not evaluated: there is too much in this point's waveforms for one run (${read.cut}). Shorten the .tran, or save fewer signals`, ...(o.spec ? { pass: false } : {}) };
        continue;
      }
      if (!host.evaluate) {
        out[key] = { error: "Python isn't available here, so outputs weren't evaluated (Settings → Python); Re-evaluate later" };
        continue;
      }
      const code = `${known.join("\n")}${known.length ? "\n" : ""}${o.expr}`;
      try {
        const a = await host.evaluate(code, plot, actor);
        if (!a.ok) out[key] = { value: null, error: a.error ?? "the expression failed", ...(o.spec ? { pass: false } : {}) };
        else if (a.kind !== "scalar") out[key] = { value: null, error: `gives a ${a.kind === "wave" ? "waveform" : "curve"}, not a number: a spec needs a number (max(…), at(…, x)…)`, ...(o.spec ? { pass: false } : {}) };
        else {
          const v = a.value ?? null;
          const pass = specPass(o.spec, v);
          out[key] = { value: v, ...(pass !== undefined ? { pass } : {}) };
          if (pyName(o.name) && typeof v === "number" && Number.isFinite(v)) known.push(`${o.name} = ${v}`);
        }
      } catch (e) {
        out[key] = { error: (e as Error).message };
      }
    }
  }
  return out;
}

function writeAtomic(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${basename(path)}.tmp-${process.pid}`);
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

export function runHandlers<P extends PreparedLike>(host: RunHost, deps: RunDeps<P>): Pick<Handlers, RunMethods> {
  /**
   * Run the points of a run that have no results line yet (all of them for a new run), `jobs` at once. Each point's
   * folder is emptied first (a point cut short by a crash runs again from nothing). Updates run.json as points end.
   */
  const execute = (view: string, runRel: string, prep: P, actor: Actor, setup: SimSetup, tests: Record<string, string>, points: SimPoint[], jobsAtOnce: number, reserved?: Live): Promise<void> => {
    const key = liveKey(view, runRel);
    const runAbs = runDirOf(view, runRel);
    const done = new Set(readRunResults(view, runRel).map((r) => r.point));
    const todo = points.filter((p) => !done.has(p.n));
    const me: Live = reserved ?? reserve(view, runRel);
    const total = points.length, mode = readRun(view, runRel)?.limitMode;
    const isPart = (n: string) => !!prep.elementName(n);
    const work = async () => {
      let next = 0;
      const one = async () => {
        for (;;) {
          if (me.stop) return;
          const p = todo[next++];
          if (!p) return;
          const pf = pointFolder(p.n, total);
          const pAbs = join(runAbs, SIM_POINTS_DIR, pf);
          rmSync(pAbs, { recursive: true, force: true });
          const settings = pointSettings(p, setup, isPart);
          const line: ResultLine = { point: p.n, dir: pf, values: p.values, ...(p.corner ? { corner: p.corner } : {}), ...(p.temp !== undefined ? { temp: p.temp } : {}), tests: {}, outputs: {}, at: new Date().toISOString() };
          let stopped = false;
          for (const [name, text] of Object.entries(tests)) {
            // Review fix 7: a Stop between two tests of a point ends the point there (no line: it runs again on resume).
            if (me.stop) {
              stopped = true;
              break;
            }
            const tAbs = join(pAbs, name);
            mkdirSync(tAbs, { recursive: true });
            try {
              const r = await withJobSlot(() => (me.stop ? Promise.resolve({ out: { plots: [], log: "", stopped: "stopped" }, made: { warnings: [] } as never, analyses: [], seconds: 0 } as TestResult) : deps.runTest(prep, actor, { name, text }, tAbs, {
                ...(setup.options.saveAll ? { saveAll: true } : {}),
                point: { params: settings.params, alters: settings.alters, ...(p.temp !== undefined ? { temp: p.temp } : {}) },
                ...(mode ? { limits: mode } : {}),
                label: `simulate ${name} · point ${p.n} of ${total}`,
                onStart: (id) => me.jobs.add(id),
              })));
              if (r.out.stopped) {
                stopped = true;
                break;
              }
              line.tests[name] = { state: r.error ? "failed" : "done", ...(r.error ? { error: r.error } : {}), analyses: r.analyses, warnings: r.made.warnings.slice(0, 20), files: readdirSafe(tAbs), ...(r.made.op ? { op: r.made.op } : {}), ...(r.made.limits ? { limits: limitPoint(r.made.limits) } : {}), seconds: r.seconds };
              if (r.made.limits) {
                const c = readRun(view, runRel);
                if (c) deps.writeRunFile(view, runRel, { ...c, limits: addReport(c.limits, r.made.limits, { point: p.n, test: name }) });
              }
            } catch (e) {
              // The deck couldn't be built for this point (a part that can't be altered…): the point fails, the run goes on.
              line.tests[name] = { state: "failed", error: (e as Error).message, analyses: [], warnings: [], files: readdirSafe(tAbs) };
            }
          }
          if (stopped || me.stop) return; // no line: the point runs again on resume
          const rec = readRun(view, runRel)!;
          line.outputs = await evaluateOutputs(host, actor, setup.outputs, Object.keys(tests), (t) => join(pAbs, t), rec.nodes, stoppedTests(line));
          const pass = pointPass(line);
          if (pass !== undefined) line.pass = pass;
          // Keep waveforms: all / failed / none (outputs are always kept).
          const keep = setup.options.keepWaveforms;
          if (keep === "none" || (keep === "failed" && line.pass !== false)) for (const t of Object.keys(tests)) rmSync(join(pAbs, t, RAW_FILE), { force: true });
          appendFile(join(runAbs, RESULTS_FILE), resultLineText(line));
          const cur = readRun(view, runRel)!;
          const lines = readRunResults(view, runRel);
          deps.writeRunFile(view, runRel, { ...cur, pointsDone: lines.length, failed: lines.filter((l) => l.pass === false).length });
          host.filesChanged();
        }
      };
      try {
        await Promise.all(Array.from({ length: Math.max(1, Math.min(jobsAtOnce, todo.length || 1)) }, one));
      } finally {
        const cur = readRun(view, runRel);
        if (cur) {
          const lines = readRunResults(view, runRel);
          const state: RunRecordV2["state"] = me.stop || lines.length < total ? "stopped" : lines.every((l) => Object.values(l.tests).every((t) => t.state === "failed")) ? "failed" : "done";
          deps.writeRunFile(view, runRel, { ...cur, state, warnings: [...cur.warnings.filter((w) => !isUnsourcedText(w)), ...deps.deadRails(prep)], pointsDone: lines.length, failed: lines.filter((l) => l.pass === false).length, finishedAt: new Date().toISOString() });
        }
        if (live.get(key) === me) live.delete(key);
        host.filesChanged();
      }
    };
    me.done = work();
    return me.done;
  };

  /** The frozen setup and tests of a run. */
  /**
   * The frozen setup and tests of a run. Review fix 4: a frozen setup.json that can't be read is never replaced by an
   * empty one (restore would have wiped the current setup with it): `setup` is undefined and `setupError` says why.
   * `setup` is also undefined when the run froze none (a one-test run without a setup, a migrated run).
   */
  const frozenOf = (view: string, runRel: string, rec: RunRecordV2): { setup?: SimSetup; setupError?: string; tests: Record<string, string> } => {
    const abs = runDirOf(view, runRel);
    let setup: SimSetup | undefined;
    let setupError: string | undefined;
    if (existsSync(join(abs, SIM_SETUP_FILE))) {
      try {
        setup = readSetup(readFileSync(join(abs, SIM_SETUP_FILE), "utf8"));
      } catch (e) {
        setupError = `${runRel}/setup.json can't be read (${(e as Error).message})`;
      }
    }
    const tests: Record<string, string> = {};
    for (const t of rec.tests) {
      try {
        tests[t] = readFileSync(join(abs, `${t}.cir`), "utf8");
      } catch {
        /* a migrated run: no frozen test file */
      }
    }
    return { ...(setup ? { setup } : {}), ...(setupError ? { setupError } : {}), tests };
  };
  /** The setup a run ran with: its frozen one, or (none frozen) its tests alone; refuses an unreadable frozen one. */
  const ranWith = (fz: ReturnType<typeof frozenOf>, rec: RunRecordV2): SimSetup => {
    if (fz.setupError) throw new Error(fz.setupError);
    return fz.setup ?? emptySetup(rec.tests);
  };
  const frozenOfOrThrow = (view: string, runRel: string, rec: RunRecordV2) => {
    const fz = frozenOf(view, runRel, rec);
    return { setup: ranWith(fz, rec), tests: fz.tests };
  };

  /** One of the person's simulations (Q0059) from the call until its points have run: `until` says when that is. */
  const counted = async <R>(fn: (until: (done: Promise<void>) => void) => Promise<R>): Promise<R> => {
    const end = asked()?.startSimulation() ?? (() => {});
    let going: Promise<void> | undefined;
    try {
      return await fn((done) => (going = done));
    } finally {
      if (going) going.then(end, end);
      else end();
    }
  };

  return {
    "sim.setup.run": ({ why, name, limits, mode, jobs: jobsIn, wait, config, group, fill: fillIn, entry, pins }, client) => counted(async (until) => {
      const benchView = viewOrThrow(host);
      // A bench's slot (Qixi Q0045): which part fills it for this run. A library bench with a project's cell in the
      // slot saves the run in that cell (views/simulation/benches/<bench>/), never in the library.
      if (!fillIn && (entry || pins)) throw new Error("entry and pins are for a run with a part in the bench's slot (fill)");
      if (fillIn && !deps.resolveFill) throw new Error("This server can't fill a bench's slot");
      const fill = fillIn ? deps.resolveFill!({ fill: fillIn, ...(entry ? { entry } : {}), ...(pins ? { pins } : {}) }) : undefined;
      const kbRoot = host.kbRoot();
      // Never fall back to the bench's own view for a run meant for the project (fixT review: that is the library).
      if (fill?.saveIn && !kbRoot) throw new Error("A run with a project's cell in a library bench's slot is saved in that cell: no knowledge base is open");
      const view = fill?.saveIn && kbRoot ? join(kbRoot, fill.saveIn) : benchView;
      const files = host.testFiles();
      const cur = readCurrentSetup(benchView, [...new Set([...Object.keys(files), ...viewTestFiles(benchView)])]);
      if (cur.error) throw new Error(`setup.json can't be read: ${cur.error}`);
      let setup = cur.setup;
      if (mode) setup = { ...setup, options: { ...setup.options, mode } };
      const enabled = setup.tests.filter((t) => t.enabled);
      if (!enabled.length) throw new Error("No test is on in the setup: add one (sim.setup.edit test.set) or tick one");
      const problems = setupProblems(setup, Object.keys(files)).filter((p) => !/^Output .* isn't in the setup$/.test(p));
      if (problems.length) throw new Error(`The setup can't run: ${problems.join("; ")}`);
      const other = enabled.filter((t) => t.engine !== "ngspice");
      if (other.length) throw new Error(`${other.map((t) => `${t.name} (${t.engine})`).join(", ")}: only ngspice runs for now`);
      const points = setupPoints(setup);
      agentPointsOk(client.actor, points.length);
      const toRun: TestToRun[] = enabled.map((t) => {
        const f = files[t.name];
        if (!f) throw new Error(`Test ${t.name} has no file ${t.name}.cir`);
        return { name: t.name, text: f.text, author: f.author, approved: !!f.approved && f.approved.hash === simTextHash(f.text), own: deps.personsOwn(t.name, f.text) };
      });
      // Also run (Qixi Q0022): another config of the cell, side by side with the setup's in Results (`group`).
      // A run saved away from the bench (fill.saveIn) adds no stand-ins to the bench (the library is never written).
      const prep = await deps.prepareRun(client.actor, toRun, { standIns: !fill?.saveIn, bindings: setup.netlist, boardCopper: setup.options.copper === "board", ...(config?.trim() ? { config: config.trim() } : {}), ...(fill ? { fill } : {}) });
      const at = new Date().toISOString();
      if (fill?.saveIn) mkdirSync(view, { recursive: true });
      const runRel = newRunDir(view, at, "runs");
      const tests = Object.fromEntries(toRun.map((t) => [t.name, t.text]));
      deps.freezeInputs(view, runRel, tests, setupText(setup));
      const jobsAtOnce = Math.max(1, Math.min(jobsIn ?? setup.options.jobs ?? defaultJobs(cpus().length), 64));
      const rec: RunRecordV2 = {
        ...deps.baseRecord(prep, client.actor, at, { why, ...(name?.trim() ? { name: name.trim().slice(0, 80) } : {}), tests: Object.keys(tests), points: points.length, mode: setup.options.mode, kind: "run", jobs: jobsAtOnce, netlist: setup.netlist }),
        ...(group?.trim() ? { group: group.trim().slice(0, 80) } : {}),
        setupHash: fnv1a64(setupText(setup)),
        limitMode: limits ?? "stop",
        testHashes: Object.fromEntries(toRun.map((t) => [t.name, simTextHash(t.text)])),
      };
      deps.writeRunFile(view, runRel, rec);
      writeFileSync(join(runDirOf(view, runRel), RESULTS_FILE), "");
      host.filesChanged();
      const done = execute(view, runRel, prep, client.actor, setup, tests, points, jobsAtOnce);
      until(done);
      if (wait) await done;
      else done.catch(() => {});
      return { dir: runRel, points: points.length, record: readRun(view, runRel) ?? rec, ...(fill?.saveIn ? { path: `${fill.saveIn}/${runRel}` } : {}) };
    }),

    "sim.runs.resume": ({ dir, jobs: jobsIn, wait }, client) => counted(async (until) => {
      const view = viewOrThrow(host);
      const rec = readRun(view, dir);
      if (!rec) throw new Error(`No run ${dir}`);
      if (rec.kind === "scratch") throw new Error("A scratch run has one point; run the deck again instead");
      const me = reserve(view, dir); // review fix 2: before the first await
      try {
      const { setup, tests } = frozenOfOrThrow(view, dir, rec);
      if (Object.keys(tests).length !== rec.tests.length) throw new Error(`${dir} has no frozen copy of every test file (a run from before kbSchemaVersion 8), so it can't be resumed: run the setup again`);
      const points = setupPoints({ ...setup, options: { ...setup.options, mode: rec.mode === "scratch" || rec.mode === "montecarlo" ? "single" : rec.mode } });
      const files = host.testFiles();
      const toRun: TestToRun[] = Object.entries(tests).map(([name, text]) => {
        const f = files[name];
        // The frozen text runs; it counts as approved only when the person approved exactly it.
        return { name, text, author: f?.text === text ? f.author : "agent", approved: !!f?.approved && f.approved.hash === simTextHash(text), own: deps.personsOwn(name, text) };
      });
      // A run with a part in the bench's slot (Q0045) resumes with that part again.
      const fill = rec.slot && deps.resolveFill ? deps.resolveFill({ fill: rec.slot.cell, ...(rec.slot.model.startsWith("bench-fill:") ? {} : { entry: rec.slot.model }) }) : undefined;
      // A run of this bench with a project's cell in the slot lives in that cell, never here (fixT review: a run.json
      // saying otherwise would resume into the library bench, adding stand-ins to it).
      if (fill?.saveIn) throw new Error(`${dir} has ${rec.slot!.cell} (a project's cell) in the slot: such a run is saved in that cell (${fill.saveIn}), not on this bench, and can't be resumed here`);
      const prep = await deps.prepareRun(client.actor, toRun, { standIns: true, bindings: setup.netlist, boardCopper: setup.options.copper === "board", ...(rec.config ? { config: rec.config } : {}), ...(fill ? { fill } : {}) });
      const warnings = [...rec.warnings];
      if (rec.circuitHash && prep.circuit.hash !== rec.circuitHash) warnings.push(`Resumed ${new Date().toISOString().slice(0, 16)} after the circuit changed: the points run since then use the newer circuit`);
      const left = points.length - readRunResults(view, dir).length;
      agentPointsOk(client.actor, left);
      const jobsAtOnce = Math.max(1, Math.min(jobsIn ?? rec.jobs ?? defaultJobs(cpus().length), 64));
      deps.writeRunFile(view, dir, { ...rec, state: "running", warnings, pid: process.pid, jobs: jobsAtOnce });
      const done = execute(view, dir, prep, client.actor, setup, tests, points, jobsAtOnce, me);
      until(done);
      if (wait) await done;
      else done.catch(() => {});
      return { dir, left, record: readRun(view, dir)! };
      } catch (e) {
        release(view, dir, me);
        throw e;
      }
    }),

    "sim.runs.stop": ({ dir }, client) => {
      const view = viewOrThrow(host);
      const l = live.get(liveKey(view, dir));
      if (!l) {
        const rec = readRun(view, dir);
        if (rec?.state === "running") deps.writeRunFile(view, dir, { ...rec, state: "interrupted" });
        return { dir, stopped: 0 };
      }
      l.stop = true;
      let n = 0;
      for (const id of l.jobs) if (jobs.get(id)?.state === "running" && jobs.cancel(id, client.actor.kind === "human" ? client.actor.id : client.actor.model)) n++;
      return { dir, stopped: n };
    },

    "sim.runs.reevaluate": async ({ dir, frozen }, client) => {
      const view = viewOrThrow(host);
      const rec = readRun(view, dir);
      if (!rec) throw new Error(`No run ${dir}`);
      if (isLive(view, dir)) throw new Error(`${dir} is still running: Re-evaluate when it's done`);
      const fz = frozenOf(view, dir, rec);
      const base = ranWith(fz, rec);
      const setup = frozen ? base : readCurrentSetup(view, rec.tests).setup;
      const runAbs = runDirOf(view, dir);
      const lines = readRunResults(view, dir);
      const next: ResultLine[] = [];
      for (const l of lines) {
        const outputs = await evaluateOutputs(host, client.actor, setup.outputs, rec.tests, (t) => join(runAbs, SIM_POINTS_DIR, l.dir, t), rec.nodes, stoppedTests(l));
        const n: ResultLine = { ...l, outputs, evaluatedAt: new Date().toISOString() };
        delete n.pass;
        const pass = pointPass(n);
        if (pass !== undefined) n.pass = pass;
        next.push(n);
      }
      writeAtomic(join(runAbs, RESULTS_FILE), resultsText(next));
      // Review fix 5: the frozen setup.json stays as it ran; the outputs it was re-evaluated with go in run.json.
      const outputs = frozen ? base.outputs : setup.outputs;
      const { reevaluated: _old, ...restRec } = rec as RunRecordV2 & { reevaluated?: unknown };
      deps.writeRunFile(view, dir, { ...restRec, failed: next.filter((l) => l.pass === false).length, ...(frozen ? {} : { reevaluated: { at: new Date().toISOString(), outputs } }) } as RunRecordV2);
      host.filesChanged();
      return { dir, points: next.length, table: resultsTable({ ...base, outputs }, next) };
    },

    "sim.runs.changes": ({ dir }) => {
      const view = viewOrThrow(host);
      const rec = readRun(view, dir);
      if (!rec) throw new Error(`No run ${dir}`);
      const changes: SimRunChange[] = [];
      const kb = host.kbRoot();
      for (const c of rec.cells) {
        const abs = kb ? join(kb, c.path) : undefined;
        if (!abs || !existsSync(abs)) {
          changes.push({ cell: c.path, role: c.role, change: "the cell isn't in the knowledge base any more" });
          continue;
        }
        for (const h of cellHistory(abs, c.historyAt ?? rec.at)) {
          const texts = h.changes.filter((x) => !NOT_CIRCUIT.test(x.text));
          if (texts.length) changes.push({ cell: c.path, role: c.role, at: h.at, by: h.by, change: texts.map((x) => x.text).join("; ") });
        }
      }
      for (const h of readSimHistory(view, 500).filter((l) => l.at > rec.at)) changes.push({ cell: "", role: h.what === "test" ? "test" : "setup", at: h.at, by: h.by, change: `${h.what === "test" ? "test file" : "setup"}: ${h.change}` });
      // Test files changed since (their text, whether or not the history says so).
      const files = host.testFiles();
      for (const [t, hash] of Object.entries(rec.testHashes)) {
        const f = files[t];
        if (!f) changes.push({ cell: "", role: "test", change: `test ${t} was removed` });
        else if (simTextHash(f.text) !== hash && !changes.some((c) => c.role === "test" && c.change.includes(t))) changes.push({ cell: "", role: "test", change: `${t}.cir changed` });
      }
      // With the board's capacitance (D0535): the layout's copper, or what was worked out from it, has changed since.
      if (frozenOf(view, dir, rec).setup?.options.copper === "board") {
        const first = readRunResults(view, dir)[0], t = rec.tests[0];
        let ran: string[] = [];
        try {
          if (first && t) ran = readFileSync(join(runDirOf(view, dir), SIM_POINTS_DIR, first.dir, t, "deck.cir"), "utf8").match(/^C_board_\d+ .*$/gm) ?? [];
        } catch {
          /* its files are gone: nothing to compare */
        }
        const now = deps.boardLinesNow();
        if (ran.length && ran.join("\n") !== now?.join("\n")) changes.push({ cell: "", role: "setup", change: now ? "the capacitance of the layout's copper changed" : "the capacitance of the layout's copper is out of date: work it out again" });
      }
      changes.sort((a, b) => ((a.at ?? "") < (b.at ?? "") ? -1 : 1));
      return { dir, changes, outOfDate: changes.length > 0 };
    },

    "sim.runs.asRan": ({ dir, point }) => {
      const view = viewOrThrow(host);
      const rec = readRun(view, dir);
      if (!rec) throw new Error(`No run ${dir}`);
      const fz = frozenOf(view, dir, rec);
      const abs = runDirOf(view, dir);
      const decks: Record<string, string> = {};
      const lines = readRunResults(view, dir);
      const line = lines.find((l) => l.point === (point ?? 1)) ?? lines[0];
      const base = rec.kind === "scratch" ? abs : line ? join(abs, SIM_POINTS_DIR, line.dir) : undefined;
      if (base) for (const t of rec.kind === "scratch" ? [""] : rec.tests) {
        try {
          decks[t || "scratch"] = readFileSync(join(base, t, "deck.cir"), "utf8");
        } catch {
          /* none */
        }
      }
      if (fz.setupError) throw new Error(fz.setupError);
      return { dir, setup: fz.setup ?? null, tests: fz.tests, decks, cells: rec.cells };
    },

    "sim.runs.restore": ({ dir, why }, client) => {
      const view = viewOrThrow(host);
      const rec = readRun(view, dir);
      if (!rec) throw new Error(`No run ${dir}`);
      const fz = frozenOf(view, dir, rec);
      const abs = runDirOf(view, dir);
      if (fz.setupError) throw new Error(`${fz.setupError}: nothing restored`);
      if (!fz.setup && !Object.keys(fz.tests).length) throw new Error(`${dir} has no frozen setup or test files to restore (a run from before kbSchemaVersion 8)`);
      const said = why ?? `restored the setup of run ${dir}${rec.name ? ` (${rec.name})` : ""}`;
      const restored: string[] = [];
      const files = host.testFiles();
      for (const [t, text] of Object.entries(fz.tests)) {
        if (files[t]?.text === text) continue;
        host.writeTestFile(client.actor, t, text, said);
        restored.push(t);
      }
      if (restored.length) appendSimHistory(view, { at: new Date().toISOString(), by: actorLabel(client.actor), what: "test", why: said, change: `${restored.map((t) => `${t}.cir`).join(", ")} as in ${dir}`, run: dir });
      if (fz.setup) writeSetup(view, fz.setup, { at: new Date().toISOString(), by: actorLabel(client.actor), what: "restore", why: said, change: `setup as in ${dir}`, run: dir });
      host.filesChanged();
      return { dir, setup: fz.setup ?? readCurrentSetup(view, rec.tests).setup, tests: restored };
    },

    ...testbenchHandlers(host),
  };
}

function readdirSafe(p: string): string[] {
  try {
    return readdirSync(p).sort();
  } catch {
    return [];
  }
}

