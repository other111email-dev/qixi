/**
 * A probe's value read live from its source (Qixi Q0042, batch 38 b7): a simulation run kept in the cell's
 * `views/simulation/runs/<folder>/` (its `run.json` names the run's uuid) and the `.meas` its log printed
 * (`f3db = 2.34175e+00`). Never copied into the knowledge: read each time, so a newer run or a changed design shows.
 * The value is out of date when the cell's circuit changed after the run (a line of its schematic history newer than
 * the run's `historyAt` that isn't about knowledge or display). A capture on a unit, a datasheet or a person's value is read by core's `factReading`.
 *
 * Links are never followed (a run folder or a log that is a symbolic link is skipped).
 */
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Probe } from "@zhinu/core";
import { KNOWLEDGE_CHANGE_WORDS } from "@zhinu/kb-host";
import { cellHistory, NOT_CIRCUIT } from "./sim/view.ts";

export interface LiveValue {
  value: number;
  /** The run's folder (relative to the cell). */
  run: string;
  /** The run is older than the cell's schematic now. */
  outOfDate: boolean;
}

const isDir = (p: string) => {
  try {
    const s = lstatSync(p);
    return s.isDirectory() && !s.isSymbolicLink();
  } catch {
    return false;
  }
};
const isFile = (p: string) => {
  try {
    const s = lstatSync(p);
    return s.isFile() && !s.isSymbolicLink();
  } catch {
    return false;
  }
};
const list = (p: string) => {
  try {
    return readdirSync(p).sort();
  } catch {
    return [];
  }
};
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The run folder of a run id (full uuid or its first 8 hex digits) in a cell, or undefined. */
export function runFolderOf(cellDir: string, runId: string): { dir: string; run: { uuid?: string; cells?: { historyAt?: string }[] } } | undefined {
  const root = join(cellDir, "views", "simulation", "runs");
  if (!isDir(root) || runId.length < 8) return undefined;
  for (const f of list(root)) {
    const dir = join(root, f);
    if (!isDir(dir) || !isFile(join(dir, "run.json"))) continue;
    try {
      const run = JSON.parse(readFileSync(join(dir, "run.json"), "utf8")) as { uuid?: string; cells?: { historyAt?: string }[] };
      if (typeof run.uuid === "string" && (run.uuid === runId || run.uuid.startsWith(runId))) return { dir: f, run };
    } catch {
      // a run.json that doesn't read isn't this run
    }
  }
  return undefined;
}

/** A `.meas` value printed in a run folder's logs (`points/<n>/<test>/log.txt`, a single run's `log.txt`). */
export function measureIn(runDir: string, measure: string): number | undefined {
  const re = new RegExp(`^[ \\t]*${escape(measure)}[ \\t]*=[ \\t]*([-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][-+]?\\d+)?)`, "mi");
  const logs: string[] = [];
  const walk = (d: string, depth: number) => {
    for (const n of list(d)) {
      const p = join(d, n);
      if (n === "log.txt" && isFile(p)) logs.push(p);
      else if (depth < 3 && isDir(p)) walk(p, depth + 1);
    }
  };
  walk(runDir, 0);
  for (const l of logs) {
    const m = re.exec(readFileSync(l, "utf8"));
    if (m) {
      const v = Number(m[1]);
      if (Number.isFinite(v)) return v;
    }
  }
  return undefined;
}

/** Whether the cell's circuit changed after a run (its schematic history since then, knowledge and display lines left out). */
function changedSince(cellDir: string, since: string): boolean {
  return cellHistory(cellDir, since).some((h) => h.changes.some((c) => !NOT_CIRCUIT.test(c.text) && !KNOWLEDGE_CHANGE_WORDS.test(c.text)));
}

/** A probe's live value from its run's `.meas` (undefined: no run source, no such run here, or no value printed). */
export function probeLiveValue(cellDir: string, probe: Probe | undefined): LiveValue | undefined {
  const src = probe?.source;
  // A record's fields are whatever its file says (fixK7): a run or measure that isn't a word is no source here.
  if (typeof src?.run !== "string" || typeof src.measure !== "string" || !src.run || !src.measure || /^V\(.+\)$/.test(src.measure)) return undefined; // V(<net>): the design's own run (core)
  const found = runFolderOf(cellDir, src.run);
  if (!found) return undefined;
  const value = measureIn(join(cellDir, "views", "simulation", "runs", found.dir), src.measure);
  if (value === undefined) return undefined;
  const ran = found.run.cells?.[0]?.historyAt;
  return { value, run: found.dir, outOfDate: !!ran && changedSince(cellDir, ran) };
}
