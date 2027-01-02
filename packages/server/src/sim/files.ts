/**
 * Simulation files on disk (D0124, Qixi Q0016): circuit.cir in the schematic's
 * derived/, and one folder per Run press in the simulation view, `runs/<time>/`
 * (run.json, results.jsonl, points/<n>/<test>/ with deck.cir, out.raw, log.txt)
 * or `scratch/<time>/` (core sim-setup.ts names every path; the Plot reads out.raw,
 * D0123). Runs aren't part of the saved design (they'd bloat its history);
 * the session keeps the newest in memory for hover, facts and the lab.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, normalize, relative } from "node:path";
import { placeOf } from "../workspace.ts";
import { CIRCUIT_FILE, fnv1a64, isRunOutOfDate, MAX_RUNS, plotsFrom, parseRun, pointFolder, type Project, RAW_FILE, readResults, readRunRecord, type ResultLine, RESULTS_FILE, RUN_FILE, RUN_SCHEMA_VERSION, type RunRecord, type RunRecordV2, SCRATCH_SIM, SIM_POINTS_DIR, SIM_RUNS_DIR, SIM_SCRATCH_DIR, SIMS_DIR, type SimKnowledge, type SimRun } from "@zhinu/core";
import { simViewDir } from "./view.ts";
import { relKey, runV2FromV1 } from "@zhinu/kb-host";

/** Write circuit.cir when it changed; its hash. */
export function writeCircuit(dir: string, circuit: string): { path: string; hash: string; changed: boolean } {
  // Qixi Q0008: in a cell, circuit.cir is the schematic view's derived/ and runs are the spice view's (placeOf).
  const path = placeOf(dir, CIRCUIT_FILE);
  const hash = fnv1a64(circuit);
  const old = existsSync(path) ? readFileSync(path, "utf8") : undefined;
  if (old !== circuit) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, circuit);
  }
  return { path: CIRCUIT_FILE, hash, changed: old !== circuit };
}

export interface RunInfo {
  /** The test (sim file) of this run's point 1 ("scratch" for a scratch run). */
  sim: string;
  /** The folder with out.raw (point 1's test folder, or a scratch run's), relative to the design folder (`sims/…` keys, Q0016). */
  dir: string;
  /** The run folder (`sims/runs/<time>` or `sims/scratch/<time>`), relative to the design folder. */
  runDir: string;
  /** run.json format 1's fields, made from format 2 (the Simulate panel and the session's memory read these). */
  record: RunRecord;
  files: string[];
  hasRaw: boolean;
}

/** A format-2 run (Q0016) as format 1's record (point 1's first test), for the readers that know only that. */
function v1Of(rec: RunRecordV2, test: string, line: ResultLine | undefined): RunRecord {
  const t = line?.tests[test];
  const r = rec as RunRecordV2 & Record<string, unknown>;
  return {
    ...r,
    runSchemaVersion: RUN_SCHEMA_VERSION,
    sim: rec.kind === "scratch" ? SCRATCH_SIM : test,
    at: rec.at,
    by: rec.by,
    simulator: rec.simulator ?? "",
    designHash: (r.designHash as string | undefined) ?? rec.cells.find((c) => c.role === "testbench")?.hash ?? "",
    circuitHash: rec.circuitHash ?? "",
    simHash: rec.testHashes[test] ?? "",
    analyses: t?.analyses ?? (Array.isArray(r.analyses) ? (r.analyses as string[]) : []),
    standIns: rec.standIns,
    ties: rec.ties as RunRecord["ties"],
    leftOut: rec.leftOut,
    warnings: [...rec.warnings, ...(t?.warnings ?? [])],
    ...(t?.error ?? rec.error ? { error: t?.error ?? rec.error } : {}),
    ...(t?.op ?? r.op ? { op: (t?.op ?? r.op) as RunRecord["op"] } : {}),
    nodes: rec.nodes,
    files: t?.files ?? [],
    ...(rec.migrated ? { migrated: true } : {}),
  } as RunRecord;
}

/** Every run of a design (Q0016's one shape: runs/<time>/ and scratch/<time>/), newest first, as point 1's first test. */
export function listRuns(dir: string): RunInfo[] {
  const view = simViewDir(dir);
  const out: RunInfo[] = [];
  for (const kind of [SIM_RUNS_DIR, SIM_SCRATCH_DIR]) {
    let names: string[];
    try {
      names = readdirSync(join(view, kind));
    } catch {
      continue;
    }
    for (const folder of names) {
      const runRel = `${kind}/${folder}`;
      const text = (() => {
        try {
          return readFileSync(join(view, runRel, RUN_FILE), "utf8");
        } catch {
          return undefined;
        }
      })();
      const rec = text === undefined ? undefined : readRunRecord(text);
      if (!rec) continue; // not a run (or a broken run.json): the explorer still shows its files
      const scratch = kind === SIM_SCRATCH_DIR;
      const test = scratch ? SCRATCH_SIM : rec.tests[0] ?? "";
      const lines = scratch ? [] : readResults((() => {
        try {
          return readFileSync(join(view, runRel, RESULTS_FILE), "utf8");
        } catch {
          return "";
        }
      })());
      const first = lines.find((l) => l.point === 1);
      const pointRel = scratch ? runRel : `${runRel}/${SIM_POINTS_DIR}/${first?.dir ?? pointFolder(1, rec.points)}/${test}`;
      let files: string[] = [];
      try {
        files = readdirSync(join(view, pointRel)).sort();
      } catch {
        files = [];
      }
      out.push({ sim: test, dir: `${SIMS_DIR}/${pointRel}`, runDir: `${SIMS_DIR}/${runRel}`, record: v1Of(rec, test, first), files, hasRaw: files.includes(RAW_FILE) });
    }
  }
  return out.sort((a, b) => (a.record.at < b.record.at ? 1 : a.record.at > b.record.at ? -1 : b.dir.localeCompare(a.dir)));
}

/** The run folder (`sims/runs/<time>` or `sims/scratch/<time>`) of a path inside it (a point's folder, a file); checked. */
function runPath(dir: string, rel: string): { abs: string; runRel: string } {
  const r = rel.replace(/\\/g, "/").replace(/\/+$/, "");
  const m = r.match(/^sims\/(runs|scratch)\/(\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d(?:-\d+)?)(\/.*)?$/);
  if (!m) throw new Error(`${rel} isn't a run folder (sims/runs/<YYYY-MM-DD_HH-MM-SS> or sims/scratch/<…>)`);
  const runRel = `${SIMS_DIR}/${m[1]}/${m[2]}`;
  const abs = normalize(placeOf(dir, runRel));
  const view = normalize(simViewDir(dir));
  if (relKey(view, abs).startsWith("..") || !relKey(view, abs)) throw new Error(`${rel} is outside the simulation view`);
  return { abs, runRel };
}

/** Remove a run: its whole folder (every point). Only when someone asks (Q0016: every run is kept until deleted). */
export function removeRun(dir: string, rel: string): string {
  const { abs, runRel } = runPath(dir, rel);
  if (!existsSync(abs)) throw new Error(`No run ${rel}`);
  rmSync(abs, { recursive: true, force: true });
  return runRel;
}

/**
 * Old raw results (D0158): the out.raw files of only the newest `keep` runs; deck.cir, log.txt, run.json, results and
 * everything else stay. Only when the person asks (sim.runs.clean) or set `simKeepRaw` (Q0016: the default keeps all).
 */
export function cleanRuns(dir: string, keep: number): { removed: string[]; freed: number } {
  const removed: string[] = [];
  let freed = 0;
  const view = simViewDir(dir);
  for (const r of listRuns(dir).filter((x) => x.sim !== SCRATCH_SIM).slice(Math.max(0, keep))) {
    const walk = (abs: string, rel: string) => {
      let names: string[];
      try {
        names = readdirSync(abs);
      } catch {
        return;
      }
      for (const n of names) {
        const p = join(abs, n);
        if (statSync(p).isDirectory()) walk(p, `${rel}/${n}`);
        else if (/\.raw$/i.test(n)) {
          freed += statSync(p).size;
          rmSync(p, { force: true });
          removed.push(`${rel}/${n}`);
        }
      }
    };
    walk(join(view, r.runDir.slice(SIMS_DIR.length + 1)), r.runDir);
  }
  return { removed, freed };
}

/** A run in memory (SimRun) from its folder: run.json plus the traces in out.raw. */
export function runFromFolder(dir: string, r: RunInfo): SimRun | undefined {
  const rec = r.record as RunRecord & Partial<SimRun>;
  let plots: SimRun["plots"] = [];
  const unread: string[] = [];
  if (r.hasRaw) {
    try {
      const raw = parseRun(readFileSync(join(placeOf(dir, r.dir), "out.raw")), unread);
      const netlist = { nodes: rec.nodes, elements: (rec.models ?? []).map((m) => ({ ...m, pins: [] })) as never };
      plots = raw.filter((p) => p.points > 1).flatMap((p) => plotsFrom(p, netlist, `${rec.analyses[0] ?? p.plotname}`));
    } catch {
      plots = [];
    }
  }
  const analysis = (rec as { analysis?: SimRun["analysis"] }).analysis;
  if (!analysis) return undefined;
  return {
    uuid: (rec as { uuid?: string }).uuid ?? fnv1a64(r.dir),
    at: rec.at,
    by: rec.by,
    analysis,
    ...((rec as { step?: SimRun["step"] }).step ? { step: (rec as { step: SimRun["step"] }).step } : {}),
    simulator: rec.simulator,
    designHash: rec.designHash,
    netlistHash: (rec as { netlistHash?: string }).netlistHash ?? rec.circuitHash,
    models: rec.models ?? [],
    leftOut: rec.leftOut,
    ...(rec.op ? { op: rec.op } : {}),
    plots,
    // The run itself said it already, unless it was read with other limits then.
    warnings: [...new Set([...unread.map((u) => `Too much for one run: ${u}.`), ...(rec.warnings ?? [])])],
    ...(rec.error ? { error: rec.error } : {}),
    ...(rec.limits ? { limits: rec.limits } : {}),
    sim: r.sim,
    dir: r.dir,
    circuitHash: rec.circuitHash,
    simHash: rec.simHash,
  };
}

/**
 * When a design opens: run folders a migration made (format ≤ 13 kept runs
 * inside the design) are written if missing, and the newest runs are read
 * back into memory.
 */
export function prepareRuns(dir: string, runFiles: Record<string, string>, project: Project): SimKnowledge {
  // Q0016: they go in the one run shape, runs/<time>/points/1/<sim>/ with a format-2 run.json and results.jsonl.
  const view = simViewDir(dir);
  // Review fix 9: two sims' runs from the same second get their own folders, <t> and <t>-2, in sim name order (the
  // same names on every open, so a second open finds what the first wrote).
  const folderOf = new Map<string, string>();
  const used = new Set<string>();
  for (const rel of Object.keys(runFiles).sort()) {
    const m = rel.match(/^sims\/([^/]+)\/runs\/([^/]+)\//);
    if (!m || folderOf.has(`${m[1]}\u0000${m[2]}`)) continue;
    let f = m[2]!;
    for (let i = 2; used.has(f); i++) f = `${m[2]}-${i}`;
    used.add(f);
    folderOf.set(`${m[1]}\u0000${m[2]}`, f);
  }
  for (const [rel, text] of Object.entries(runFiles)) {
    const m = rel.match(/^sims\/([^/]+)\/runs\/([^/]+)\/(.+)$/);
    if (!m) continue;
    const [, sim, t, file] = m as unknown as [string, string, string, string];
    const runAbs = join(view, SIM_RUNS_DIR, folderOf.get(`${sim}\u0000${t}`) ?? t);
    const target = join(runAbs, SIM_POINTS_DIR, "1", sim, file === RUN_FILE ? "run-v1.json" : file);
    if (existsSync(target)) continue;
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
    if (file === RUN_FILE && !existsSync(join(runAbs, RUN_FILE))) {
      try {
        const v1 = JSON.parse(text) as Record<string, unknown>;
        writeFileSync(join(runAbs, RUN_FILE), `${JSON.stringify(runV2FromV1(v1, { test: sim, cell: "" }), null, 2)}\n`);
        writeFileSync(join(runAbs, RESULTS_FILE), `${JSON.stringify({ point: 1, dir: "1", values: {}, tests: { [sim]: { state: v1.error ? "failed" : "done", analyses: [], warnings: [], files: [] } }, outputs: {}, at: v1.at ?? "" })}\n`);
      } catch {
        /* an unreadable old record: its files are there */
      }
    }
  }
  const runs: Record<string, SimRun> = {};
  for (const r of listRuns(dir).slice(0, MAX_RUNS)) {
    const run = runFromFolder(dir, r);
    if (run) runs[run.uuid] = run;
  }
  return { models: project.simulation?.models ?? {}, runs };
}

/** Out of date, given the current circuit.cir hash and the sim files' text hashes. */
export const outOfDate = (r: RunRecord, circuitHash: string, simHash: string | undefined) => isRunOutOfDate(r, { circuitHash, simHash });
