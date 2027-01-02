/**
 * The runs of the Open… dialog, sorted for a glance (Zhinü D0587): runs of the same simulation folded under the
 * newest, and runs with nothing to plot (failed, still running, no waveforms kept) kept apart from those that open.
 */
import type { RecentRun } from "@zhinu/core";

/** Runs that look the same in the list: the newest, and the earlier ones folded under it. */
export interface RunGroup {
  run: RecentRun;
  earlier: RecentRun[];
}

/** Has it something to plot? */
export const hasPlot = (r: RecentRun) => r.files.length > 0;

/** The same cell, simulation and config, with as many points; a run somebody gave a name stands by itself, and one that failed part way never hides a good one. */
const looks = (r: RecentRun) => (r.name ? r.path : JSON.stringify([r.cellPath, r.what, r.config, r.scratch, r.points, r.varies, !!r.error]));

/** `runs` come newest first, and so do the groups and the runs in each. */
export function sortRuns(runs: readonly RecentRun[]): { groups: RunGroup[]; without: RecentRun[] } {
  const groups = new Map<string, RunGroup>();
  const without: RecentRun[] = [];
  for (const run of runs) {
    if (!hasPlot(run)) {
      without.push(run);
      continue;
    }
    const key = looks(run);
    const g = groups.get(key);
    if (g) g.earlier.push(run);
    else groups.set(key, { run, earlier: [] });
  }
  return { groups: [...groups.values()], without };
}

/** "2 failed runs", "1 run with nothing to plot", "2 failed runs, 1 more with nothing to plot". */
export function withoutWords(runs: readonly RecentRun[]): string {
  const failed = runs.filter((r) => r.error).length, other = runs.length - failed;
  if (!failed) return `${other} run${other === 1 ? "" : "s"} with nothing to plot`;
  return `${failed} failed run${failed === 1 ? "" : "s"}${other ? `, ${other} more with nothing to plot` : ""}`;
}

/** A run's state at the end of its line: failed and why, points that failed, cut short, or nothing to say. */
export function runWords(r: RecentRun): { text: string; cls: "good" | "warn" | "bad" } | undefined {
  if (r.error) return { text: `failed: ${r.why ?? "its record says why"}`, cls: "bad" };
  if (r.why) return { text: r.why, cls: "warn" };
  if (r.failed) return { text: `${r.failed} failed`, cls: "warn" };
  return undefined;
}
