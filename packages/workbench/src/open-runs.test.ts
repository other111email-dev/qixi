import type { RecentRun } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { runWords, sortRuns, withoutWords } from "./open-runs.ts";

const run = (path: string, more: Partial<RecentRun> = {}): RecentRun => ({ path, cell: "plc", cellPath: "projects/p/plc", what: "tran", label: path, points: 1, scratch: false, files: [`${path}/out.raw`], ...more });

describe("the runs of Open… (D0587)", () => {
  it("folds earlier runs of the same simulation under the newest; another cell, simulation or a name stands alone", () => {
    const { groups, without } = sortRuns([run("5"), run("4", { what: "ac" }), run("3"), run("2", { name: "open loop" }), run("1", { cellPath: "projects/p/other" }), run("0")]);
    expect(groups.map((g) => [g.run.path, g.earlier.map((r) => r.path)])).toEqual([["5", ["3", "0"]], ["4", []], ["2", []], ["1", []]]);
    expect(without).toEqual([]);
  });

  it("keeps runs with nothing to plot apart, so the newest that opens is in front", () => {
    const { groups, without } = sortRuns([run("3", { files: [], error: "x", why: "stopped after 60 s" }), run("2"), run("1", { files: [], why: "still running" })]);
    expect(groups.map((g) => g.run.path)).toEqual(["2"]);
    expect(without.map((r) => r.path)).toEqual(["3", "1"]);
    expect(withoutWords(without)).toBe("1 failed run, 1 more with nothing to plot");
    expect(withoutWords([without[0]!, without[0]!])).toBe("2 failed runs");
    expect(withoutWords([without[1]!])).toBe("1 run with nothing to plot");
  });

  it("says a run's state in a few words", () => {
    expect(runWords(run("1"))).toBeUndefined();
    expect(runWords(run("1", { error: "ngspice took longer than 60 s and was stopped", why: "stopped after 60 s" }))).toEqual({ text: "failed: stopped after 60 s", cls: "bad" });
    expect(runWords(run("1", { failed: 2 }))).toEqual({ text: "2 failed", cls: "warn" });
    expect(runWords(run("1", { why: "stopped before its end" }))).toEqual({ text: "stopped before its end", cls: "warn" });
  });
});
