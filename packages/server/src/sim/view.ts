/**
 * The simulation view on disk (Qixi Q0016, batch 31 f7): `<cell>/views/simulation/` with the current setup
 * (setup.json), its history (history/YYYY-MM.jsonl) and run folders of the one shape (core sim-setup.ts names every
 * path). The design's file map keys the view `sims/…`; `placeOf(dir, "sims")` is the folder.
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
import {
  describeRun, emptySetup, fnv1a64, readResults, readRunRecord, readSetup, RESULTS_FILE, RUN_FILE, RUN_FOLDER_RE, type ResultLine, type RunRecordV2, SIM_POINTS_DIR, SIM_RUNS_DIR, SIM_SCRATCH_DIR,
  SIM_SETUP_FILE, type SimHistoryLine, simHistoryFile, type SimRunSummary, type SimSetup, SIMS_DIR, setupText, RAW_FILE,
} from "@zhinu/core";
import { placeOf } from "../workspace.ts";
import { relKey } from "@zhinu/kb-host";

/** The simulation view folder of a design folder (`<cell>/views/simulation`; `<dir>/sims` outside a cell). */
export const simViewDir = (designDir: string) => placeOf(designDir, SIMS_DIR);

function writeAtomic(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${basename(path)}.tmp-${process.pid}`);
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}
const readText = (p: string) => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return undefined;
  }
};

/** The current setup (or an empty one listing the test files), whether setup.json exists, and its text's hash. */
export function readCurrentSetup(view: string, testFiles: string[]): { setup: SimSetup; exists: boolean; hash: string; text?: string; error?: string } {
  const text = readText(join(view, SIM_SETUP_FILE));
  if (text === undefined) return { setup: emptySetup(testFiles), exists: false, hash: "" };
  try {
    return { setup: readSetup(text), exists: true, hash: fnv1a64(text), text };
  } catch (e) {
    // A setup.json a person broke by hand: the window shows why; writing replaces it (the old text is in history's `before`).
    return { setup: emptySetup(testFiles), exists: true, hash: fnv1a64(text), text, error: (e as Error).message };
  }
}

/** Write setup.json and a history line (the text before, for undo). */
export function writeSetup(view: string, setup: SimSetup, line: Omit<SimHistoryLine, "before" | "after">): { hash: string; text: string } {
  const before = readText(join(view, SIM_SETUP_FILE));
  const text = setupText(setup);
  writeAtomic(join(view, SIM_SETUP_FILE), text);
  const hash = fnv1a64(text);
  appendSimHistory(view, { ...line, ...(before !== undefined ? { before } : {}), after: hash });
  return { hash, text };
}

/** Append a line to the simulation view's history (history/YYYY-MM.jsonl, one JSON object per line). */
export function appendSimHistory(view: string, line: SimHistoryLine): void {
  const f = join(view, simHistoryFile(line.at));
  mkdirSync(dirname(f), { recursive: true });
  appendFileSync(f, `${JSON.stringify(line)}\n`);
}

/** The view's history lines, newest last (at most `max`, from the newest months). */
export function readSimHistory(view: string, max = 50): SimHistoryLine[] {
  const dir = join(view, "history");
  let months: string[];
  try {
    months = readdirSync(dir).filter((f) => /^\d{4}-\d\d\.jsonl$/.test(f)).sort();
  } catch {
    return [];
  }
  const out: SimHistoryLine[] = [];
  for (const m of months.reverse()) {
    const lines = (readText(join(dir, m)) ?? "").split("\n").filter((l) => l.trim());
    for (const l of lines.reverse()) {
      try {
        out.push(JSON.parse(l) as SimHistoryLine);
      } catch {
        /* a cut line */
      }
      if (out.length >= max) return out.reverse();
    }
  }
  return out.reverse();
}

/** A new run folder `runs/<time>` (unique within a second), made; relative to the view. */
export function newRunDir(view: string, at: string, kind: "runs" | "scratch" = "runs"): string {
  const base = `${kind === "runs" ? SIM_RUNS_DIR : SIM_SCRATCH_DIR}/${at.slice(0, 19).replace("T", "_").replace(/:/g, "-")}`;
  let rel = base;
  for (let i = 2; existsSync(join(view, rel)); i++) rel = `${base}-${i}`;
  mkdirSync(join(view, rel), { recursive: true });
  return rel;
}

/** A run folder of this view, checked (`runs/<time>` or `scratch/<time>`): its absolute path. */
export function runDirOf(view: string, rel: string): string {
  const r = rel.replace(/\\/g, "/").replace(/\/+$/, "");
  const m = r.match(/^(runs|scratch)\/([^/]+)$/);
  if (!m || !RUN_FOLDER_RE.test(m[2]!)) throw new Error(`${rel} isn't a run folder (runs/<YYYY-MM-DD_HH-MM-SS> or scratch/<…>)`);
  const abs = join(view, r);
  if (relKey(view, abs).startsWith("..")) throw new Error(`${rel} is outside the simulation view`);
  return abs;
}

export const readRun = (view: string, rel: string): RunRecordV2 | undefined => {
  const t = readText(join(runDirOf(view, rel), RUN_FILE));
  return t === undefined ? undefined : readRunRecord(t);
};
export const writeRun = (view: string, rel: string, rec: RunRecordV2) => writeAtomic(join(runDirOf(view, rel), RUN_FILE), `${JSON.stringify(rec, null, 2)}\n`);
export const readRunResults = (view: string, rel: string): ResultLine[] => readResults(readText(join(runDirOf(view, rel), RESULTS_FILE)) ?? "");

/** Every point's out.raw files of a run, in point order (scratch: the run folder's own). */
export function runRaws(view: string, rel: string): { point: number; test: string; path: string }[] {
  const abs = runDirOf(view, rel);
  if (rel.startsWith(`${SIM_SCRATCH_DIR}/`)) return existsSync(join(abs, RAW_FILE)) ? [{ point: 1, test: "scratch", path: `${rel}/${RAW_FILE}` }] : [];
  const out: { point: number; test: string; path: string }[] = [];
  let points: string[];
  try {
    points = readdirSync(join(abs, SIM_POINTS_DIR)).filter((p) => /^\d+$/.test(p)).sort((a, b) => Number(a) - Number(b));
  } catch {
    return [];
  }
  for (const p of points) {
    let tests: string[];
    try {
      tests = readdirSync(join(abs, SIM_POINTS_DIR, p)).sort();
    } catch {
      continue;
    }
    for (const t of tests) if (existsSync(join(abs, SIM_POINTS_DIR, p, t, RAW_FILE))) out.push({ point: Number(p), test: t, path: `${rel}/${SIM_POINTS_DIR}/${p}/${t}/${RAW_FILE}` });
  }
  return out;
}

/** Every run folder of the view (runs/ and, with `scratch`, scratch/), newest first, with a readable run.json. */
export function listViewRuns(view: string, opts: { scratch?: boolean; kbRoot?: string; cellName?: string; outOfDate?: (r: RunRecordV2) => boolean } = {}): SimRunSummary[] {
  const out: SimRunSummary[] = [];
  for (const kind of opts.scratch === false ? [SIM_RUNS_DIR] : [SIM_RUNS_DIR, SIM_SCRATCH_DIR]) {
    let names: string[];
    try {
      names = readdirSync(join(view, kind));
    } catch {
      continue;
    }
    for (const n of names) {
      if (!RUN_FOLDER_RE.test(n)) continue;
      const rel = `${kind}/${n}`;
      try {
        if (!statSync(join(view, rel)).isDirectory()) continue;
      } catch {
        continue;
      }
      const record = readRun(view, rel);
      if (!record) continue;
      const results = kind === SIM_RUNS_DIR ? readRunResults(view, rel) : [];
      const fail = results.filter((r) => r.pass === false).length;
      out.push({
        dir: rel,
        ...(opts.kbRoot ? { path: relative(opts.kbRoot, join(view, rel)).split(sep).join("/") } : {}),
        label: describeRun(record, opts.cellName),
        record,
        raws: runRaws(view, rel),
        outOfDate: opts.outOfDate?.(record) ?? false,
        pass: results.length - fail,
        fail,
      });
    }
  }
  return out.sort((a, b) => (a.record.at < b.record.at ? 1 : a.record.at > b.record.at ? -1 : b.dir.localeCompare(a.dir)));
}

/** The test files (names) of the view: `<name>.cir` at its top. */
export function viewTestFiles(view: string): string[] {
  try {
    return readdirSync(view).filter((f) => /\.cir$/i.test(f)).map((f) => f.slice(0, -4)).sort();
  } catch {
    return [];
  }
}

/** A cell's revision: its schematic history's newest entry (`historyAt`), for "what changed since" (Q0016). */
export function cellRevision(cellAbs: string): { historyAt?: string } {
  const lines = cellHistory(cellAbs, undefined, 1);
  return lines.length ? { historyAt: lines[lines.length - 1]!.at } : {};
}

/** A schematic history line (views/schematic/history/YYYY-MM.jsonl, D0482): who, when, what in words. */
export interface CellHistoryLine {
  at: string;
  by: string;
  changes: { text: string; why?: string }[];
}

/** A cell's schematic history after `since` (all when absent), oldest first; at most `max` (the newest). */
export function cellHistory(cellAbs: string, since?: string, max = 500): CellHistoryLine[] {
  const dir = join(cellAbs, "views", "schematic", "history");
  let months: string[];
  try {
    months = readdirSync(dir).filter((f) => /^\d{4}-\d\d\.jsonl$/.test(f)).sort();
  } catch {
    return [];
  }
  const out: CellHistoryLine[] = [];
  for (const m of months.reverse()) {
    if (since && `${m.slice(0, 7)}-31T99` < since) break;
    const lines = (readText(join(dir, m)) ?? "").split("\n").filter((l) => l.trim());
    for (const l of lines.reverse()) {
      try {
        const o = JSON.parse(l) as { at?: string; by?: { id?: string; model?: string; kind?: string }; changes?: { text?: string; why?: string }[] };
        if (!o.at) continue;
        if (since && o.at <= since) continue;
        out.push({ at: o.at, by: o.by?.kind === "agent" ? o.by.model ?? o.by.id ?? "agent" : o.by?.id ?? "?", changes: (o.changes ?? []).filter((c) => c.text).map((c) => ({ text: c.text!, ...(c.why ? { why: c.why } : {}) })) });
      } catch {
        /* a cut line */
      }
      if (out.length >= max) break;
    }
    if (out.length >= max) break;
  }
  return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

/** History texts that don't change what a simulation runs (views, marks, knowledge): left out of "what changed since". */
export const NOT_CIRCUIT = /^(sim\.run\.|showed step|cleared step|created walkthrough|walkthrough|highlight|selected|added (a )?(fact|note|comment|group)|knowledge|comment|overlay|ink|sketch|whiteboard|probe)/i;
