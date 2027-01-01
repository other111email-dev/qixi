/** A Plot window's files (D0505, batch 31 f4, f5) and the plot view's aliases (v6). */
import { describe, expect, it } from "vitest";
import { applyPlotOps, checkPlotOps, checkPlotView, migratePlotView, PLOT_VIEW_SCHEMA_VERSION } from "./plot-view.ts";
import { cellDirOfPath, kbFileId, kbPathOf, kbRefOf, plotFileWhat } from "./plot-files.ts";

describe("plot files by path (D0505)", () => {
  it("names a run folder's file by what it is", () => {
    const tran = plotFileWhat("projects/divider/divider/views/spice/tran/runs/2026-12-09_04-31-20/out.raw");
    expect(tran).toMatchObject({ label: "tran · 04:31 · divider", sim: "tran", cell: "divider", runDir: "projects/divider/divider/views/spice/tran/runs/2026-12-09_04-31-20", deckDir: "projects/divider/divider/views/spice/tran/runs/2026-12-09_04-31-20" });
    expect(tran.scratch).toBeUndefined();
    expect(plotFileWhat("projects/divider/divider/views/spice/scratch/runs/2026-12-09_05-27-45/out.raw")).toMatchObject({ label: "scratch · 05:27 · divider", scratch: true });
    // Q0016's shapes: a point of a run, and scratch beside the simulations.
    expect(plotFileWhat("p/preamp_tb/views/simulation/runs/2026-12-09_04-31-20/points/1/tran/out.raw")).toMatchObject({ label: "tran · 04:31 · preamp_tb", runDir: "p/preamp_tb/views/simulation/runs/2026-12-09_04-31-20", deckDir: "p/preamp_tb/views/simulation/runs/2026-12-09_04-31-20/points/1/tran" });
    expect(plotFileWhat("p/preamp_tb/views/simulation/runs/2026-12-09_01-40-55/points/07/ac/out.raw").label).toBe("ac · 01:40 · point 7 · preamp_tb");
    expect(plotFileWhat("p/divider/views/simulation/scratch/2026-12-09_05-27-45/out.raw")).toMatchObject({ label: "scratch · 05:27 · divider", scratch: true });
    expect(plotFileWhat("lab/captures/ch1.csv")).toEqual({ label: "ch1.csv" });
  });
  it("ids and paths; an old cell-relative ref read against the view's own cell", () => {
    expect(kbFileId("a/b.csv")).toBe("disk:workspace:a/b.csv");
    expect(kbPathOf("disk:workspace:a/b.csv")).toBe("a/b.csv");
    expect(kbPathOf("disk:design:a")).toBeUndefined();
    expect(cellDirOfPath("projects/divider/divider/views/spice/x")).toBe("projects/divider/divider");
    expect(kbRefOf("disk:design:sims/tran/runs/2026-12-09_04-31-20/out.raw", "projects/divider/divider")).toBe("disk:workspace:projects/divider/divider/views/simulation/runs/2026-12-09_04-31-20/points/1/tran/out.raw");
    expect(kbRefOf("disk:design:sims/scratch/runs/2026-12-09_05-27-45/out.raw", "c")).toBe("disk:workspace:c/views/simulation/scratch/2026-12-09_05-27-45/out.raw");
    expect(kbRefOf("disk:workspace:x.csv", "c")).toBe("disk:workspace:x.csv");
  });
});

describe("plot view v6: aliases (D0505)", () => {
  const plot = { traces: [{ name: "V(/amp/FB)", unit: "V", y: [] }, { name: "V(/IN)", unit: "V", y: [] }] };
  it("an alias is set, changed, cleared; an agent's is marked", () => {
    let v = applyPlotOps(checkPlotView({}), [{ op: "add", signal: "V(/amp/FB)" }], plot);
    v = applyPlotOps(v, checkPlotOps([{ op: "alias", signal: "V(/amp/FB)", alias: "  feedback " }]), plot);
    expect(v.aliases).toEqual({ "V(/amp/FB)": "feedback" });
    v = applyPlotOps(v, [{ op: "alias", signal: "V(/amp/FB)", alias: "bias" }], plot, "qwen (agent)");
    expect([v.aliases, v.by]).toEqual([{ "V(/amp/FB)": "bias" }, { "V(/amp/FB)": "qwen (agent)" }]);
    v = applyPlotOps(v, [{ op: "alias", signal: "V(/amp/FB)", alias: null }], plot);
    expect(v.aliases).toBeUndefined();
    expect(() => applyPlotOps(v, [{ op: "alias", signal: "V(/NOPE)", alias: "x" }], plot)).toThrow(/No signal/);
  });
  it("v5 reads as v6 unchanged; aliases survive a check", () => {
    expect(PLOT_VIEW_SCHEMA_VERSION).toBeGreaterThanOrEqual(6);
    const v5 = { schemaVersion: 5, layout: "unit", strips: [{ id: "s1", signals: ["V(/IN)"] }], styles: {}, sources: [{ id: "a", kind: "raw", ref: "disk:design:sims/x/out.raw" }] };
    expect((migratePlotView(v5) as { schemaVersion: number }).schemaVersion).toBe(7);
    const v = checkPlotView(v5);
    expect(v.sources![0]!.ref).toBe("disk:design:sims/x/out.raw");
    expect(checkPlotView({ ...v, aliases: { "V(/IN)": "input", bad: 3 } }).aliases).toEqual({ "V(/IN)": "input" });
  });
});

it("a measurement's label keeps the place it was dragged to (version 7); an older view has none", () => {
  const point = { signal: "V(/OUT)", x: 0, y: 0 }, m = { id: "m1", a: point, b: { ...point, x: 1 }, by: "Ben", at: "2026-12-31T00:00:00Z" };
  const view = { layout: "unit", strips: [{ id: "s1", signals: ["V(/OUT)"] }], styles: {} };
  expect(checkPlotView({ ...view, schemaVersion: 7, measurements: [{ ...m, tag: { x: 12.4, y: -30 } }] }).measurements![0]!.tag).toEqual({ x: 12, y: -30 });
  expect(checkPlotView({ ...view, schemaVersion: 6, measurements: [m] }).measurements![0]!.tag).toBeUndefined();
});
