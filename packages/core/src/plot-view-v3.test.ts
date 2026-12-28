/**
 * Plot view version 3 (D0501, batch 30 e7): each strip its own x and y, sources
 * imported into the window (kept as where and what kind, never the data), styles
 * by kind of trace (marker, size, join), the difference op, and the migration
 * from versions 1 and 2. Also plotHeader / plotColumns: importing reads the
 * names only, a column is parsed when it's ticked.
 */
import { describe, expect, it } from "vitest";
import { chipOfTrace } from "./signal-names.ts";
import { checkPlot, plotColumns, plotHeader, parsePlot, plotToCsv, type PlotData } from "./plot.ts";
import { applyPlotOps, checkPlotOps, checkPlotView, defaultView, differenceName, migratePlotView, PLOT_MOUSE_DEFAULTS, PLOT_VIEW_SCHEMA_VERSION, type PlotView, signalSource, sourceIdFor, sourceSignal, viewFor } from "./plot-view.ts";

const plot: PlotData = {
  schemaVersion: 1,
  x: { name: "time", unit: "s", values: [0, 1, 2] },
  traces: [
    { name: "V(/OUT)", unit: "V", y: [0, 1, 2] },
    { name: "V(/IN)", unit: "V", y: [0, 0.5, 0] },
    { name: "I(R1)", unit: "A", y: [1e-6, 2e-6, 3e-6] },
  ],
};

describe("plot view v3", () => {
  it("is version 3 or later (C's v4 chains on, D0503)", () => {
    expect(PLOT_VIEW_SCHEMA_VERSION).toBeGreaterThanOrEqual(3);
    expect(defaultView(plot).schemaVersion).toBe(PLOT_VIEW_SCHEMA_VERSION);
  });

  it("migrates v2: the one x range goes to every strip", () => {
    const v2 = { schemaVersion: 2, layout: "unit", strips: [{ id: "s1", signals: ["V(/OUT)"] }, { id: "s2", signals: ["I(R1)"], y: { "A|linear": { min: 0, max: 1 } } }], styles: {}, x: { min: 0, max: 1 }, notation: "sci" };
    const m = migratePlotView(v2) as Record<string, unknown>;
    expect(m["schemaVersion"]).toBe(PLOT_VIEW_SCHEMA_VERSION);
    expect(m["x"]).toEqual({ min: 0, max: 1 });
    const v = checkPlotView(v2);
    expect(v.strips.map((s) => s.x)).toEqual([{ min: 0, max: 1 }, { min: 0, max: 1 }]);
    expect(v.strips[1]!.y).toEqual({ "A|linear": { min: 0, max: 1 } });
    expect(v.notation).toBe("sci");
    // Kept as the x new strips start with (review: a v2 view with x and no strips kept its zoom).
    expect(v.x).toEqual({ min: 0, max: 1 });
    const empty2 = checkPlotView({ schemaVersion: 2, layout: "unit", strips: [], styles: {}, x: { min: 0.5, max: 1 } });
    expect(applyPlotOps(empty2, [{ op: "add", signal: "V(/OUT)" }], plot).strips[0]!.x).toEqual({ min: 0.5, max: 1 });
  });

  it("migrates v1 (and no version) through v2 to v3", () => {
    expect(checkPlotView({ schemaVersion: 1, layout: "each", strips: [{ id: "a", signals: ["V(/OUT)"] }], styles: {}, x: { min: 1, max: 2 } })).toMatchObject({ schemaVersion: 6, layout: "each", strips: [{ id: "a", x: { min: 1, max: 2 } }] });
    expect(checkPlotView({ strips: [], styles: {} }).schemaVersion).toBe(6);
    expect(() => checkPlotView({ schemaVersion: 9, strips: [] })).toThrow(/schemaVersion 9/);
  });

  it("zooms one strip without touching the other; without a strip, every strip's x", () => {
    let v = defaultView(plot);
    expect(v.strips.map((s) => s.id)).toEqual(["s1", "s2"]);
    v = applyPlotOps(v, [{ op: "zoom", strip: "s1", x: { min: 0.5, max: 1 }, y: { "V|linear": { min: 0, max: 1 } } }], plot);
    expect(v.strips[0]).toMatchObject({ x: { min: 0.5, max: 1 }, y: { "V|linear": { min: 0, max: 1 } } });
    expect(v.strips[1]!.x).toBeUndefined();
    expect(v.strips[1]!.y).toBeUndefined();
    v = applyPlotOps(v, [{ op: "zoom", x: { min: 0, max: 2 } }], plot);
    expect(v.strips.map((s) => s.x)).toEqual([{ min: 0, max: 2 }, { min: 0, max: 2 }]);
    v = applyPlotOps(v, [{ op: "zoom", x: null, y: null }], plot);
    expect(v.strips.every((s) => !s.x && !s.y)).toBe(true);
    expect(v.x).toBeUndefined();
  });

  it("a zoom without a strip holds for strips added after it (review: [zoom x, add] kept no zoom)", () => {
    const empty: PlotView = { schemaVersion: PLOT_VIEW_SCHEMA_VERSION, layout: "unit", strips: [], styles: {} };
    const v = applyPlotOps(empty, [{ op: "zoom", x: { min: 0.5, max: 1.5 } }, { op: "add", signal: "V(/OUT)" }, { op: "add", signal: "I(R1)" }], plot);
    expect(v.x).toEqual({ min: 0.5, max: 1.5 });
    expect(v.strips.map((s) => s.x)).toEqual([{ min: 0.5, max: 1.5 }, { min: 0.5, max: 1.5 }]);
    // A strip zoomed on its own doesn't move the view's.
    const w = applyPlotOps(v, [{ op: "zoom", strip: "s1", x: { min: 0, max: 0.2 } }], plot);
    expect(w.x).toEqual({ min: 0.5, max: 1.5 });
    expect(checkPlotView(JSON.parse(JSON.stringify(w))).x).toEqual({ min: 0.5, max: 1.5 });
  });

  it("source ids: at most 40 with the suffix, never the start of one of the plot's trace names", () => {
    const long = `${"a".repeat(45)}.csv`;
    let v = applyPlotOps(defaultView(plot), [{ op: "source.add", source: { kind: "csv", ref: "disk:workspace:x/1.csv", label: long } }, { op: "source.add", source: { kind: "csv", ref: "disk:workspace:y/2.csv", label: long } }], plot);
    expect(v.sources!.map((s) => s.id.length)).toEqual([40, 40]);
    expect(v.sources![1]!.id.endsWith("-2")).toBe(true);
    expect(sourceIdFor(v, long)).toMatch(/-3$/);
    // A trace of the window named "scope:CH1" would read as source "scope"'s signal: the source gets another id.
    const odd = { ...plot, traces: [...plot.traces, { name: "scope:CH1", unit: "V", y: [0, 0, 0] }] };
    v = applyPlotOps(defaultView(odd), [{ op: "source.add", source: { kind: "csv", ref: "disk:workspace:s.csv", label: "scope" } }], odd);
    expect(v.sources![0]!.id).toBe("scope-2");
    expect(signalSource(v, "scope:CH1")).toEqual({ trace: "scope:CH1" });
  });

  it("styles by kind: marker, size and join, checked", () => {
    const v = applyPlotOps(defaultView(plot), [{ op: "style", signal: "V(/OUT)", style: { marker: "cross", markerSize: 40, join: "steps" } }], plot);
    expect(v.styles["V(/OUT)"]).toEqual({ marker: "cross", markerSize: 16, join: "steps" });
    expect(() => checkPlotOps([{ op: "style", signal: "V(/OUT)", style: { marker: "star" } }])).toThrow(/marker is dot, cross/);
    expect(() => checkPlotOps([{ op: "style", signal: "V(/OUT)", style: { join: "curvy" } }])).toThrow(/join is none, line, steps/);
    expect(checkPlotView({ ...v, styles: { ...v.styles, bad: { marker: "star" } } }).styles).toEqual({ "V(/OUT)": v.styles["V(/OUT)"] });
  });

  it("sources: added, their signals known before their data, offset, removed with everything shown of them", () => {
    let v = applyPlotOps(defaultView(plot), checkPlotOps([{ op: "source.add", source: { kind: "csv", ref: "disk:workspace:cells/amp/captures/scope-ch1.csv", label: "scope-ch1.csv" } }]), plot, "test-model (agent)");
    expect(v.sources).toEqual([{ id: "scope-ch1.csv", kind: "csv", ref: "disk:workspace:cells/amp/captures/scope-ch1.csv", label: "scope-ch1.csv", by: "test-model (agent)" }]);
    // The same file again is the same source.
    v = applyPlotOps(v, [{ op: "source.add", source: { kind: "csv", ref: "disk:workspace:cells/amp/captures/scope-ch1.csv" } }], plot);
    expect(v.sources).toHaveLength(1);
    // A second run gets its own id.
    v = applyPlotOps(v, [{ op: "source.add", source: { kind: "run", ref: "0f3a9c", label: "tran 04:31" } }, { op: "source.add", source: { kind: "run", ref: "77aa01", label: "tran 04:31" } }], plot);
    expect(v.sources!.map((s) => s.id)).toEqual(["scope-ch1.csv", "tran-04-31", "tran-04-31-2"]);
    const ch1 = sourceSignal("scope-ch1.csv", "CH1");
    expect(signalSource(v, ch1)).toMatchObject({ source: { id: "scope-ch1.csv" }, trace: "CH1" });
    expect(signalSource(v, "V(/OUT)")).toEqual({ trace: "V(/OUT)" });
    v = applyPlotOps(v, [{ op: "add", signal: ch1, strip: "new" }, { op: "style", signal: ch1, style: { color: "#d4537e" } }, { op: "source.offset", id: "scope-ch1.csv", offset: 2e-4 }, { op: "measure", measurement: { id: "m1", a: { signal: ch1, x: 0, y: 1 } } }], plot);
    expect(v.strips.at(-1)!.signals).toEqual([ch1]);
    expect(v.sources![0]!.offset).toBe(2e-4);
    // Kept across a reload (viewFor drops signals the plot lacks, but not a source's).
    expect(viewFor({ ...plot, view: checkPlotView(JSON.parse(JSON.stringify(v))) }).strips.at(-1)!.signals).toEqual([ch1]);
    v = applyPlotOps(v, [{ op: "source.remove", id: "scope-ch1.csv" }], plot);
    expect(v.sources!.map((s) => s.id)).toEqual(["tran-04-31", "tran-04-31-2"]);
    expect(v.strips.flatMap((s) => s.signals)).not.toContain(ch1);
    expect(v.styles[ch1]).toBeUndefined();
    expect(v.measurements).toBeUndefined();
    expect(() => applyPlotOps(v, [{ op: "source.remove", id: "nope" }], plot)).toThrow(/No source "nope"/);
    expect(() => checkPlotOps([{ op: "source.add", source: { kind: "pdf", ref: "x" } }])).toThrow(/kind is run, csv/);
    // A signal of an unknown source is an unknown signal.
    expect(() => applyPlotOps(v, [{ op: "add", signal: "gone.csv:CH1" }], plot)).toThrow(/No signal/);
  });

  it("difference: an op agents send; the window computes the trace", () => {
    expect(checkPlotOps([{ op: "difference", a: "V(/OUT)", b: "V(/IN)" }])).toEqual([{ op: "difference", a: "V(/OUT)", b: "V(/IN)" }]);
    expect(() => applyPlotOps(defaultView(plot), [{ op: "difference", a: "V(/OUT)", b: "V(/IN)" }], plot)).toThrow(/computed by the open Plot window/);
    const name = differenceName("V(/OUT)", "V(/IN)");
    const withDiff = { ...plot, traces: [...plot.traces, { name, unit: "V", y: [0, 0.5, 2] }] };
    const v = applyPlotOps(defaultView(plot), [{ op: "difference", a: "V(/OUT)", b: "V(/IN)" }], withDiff, "m (agent)");
    expect(v.strips[0]!.signals).toContain(name);
    expect(v.by?.[name]).toBe("m (agent)");
  });

  it("mouse defaults: a drag pans, Shift+drag X, Ctrl+drag Y; right-drag box-zooms; Ctrl+wheel zooms Y", () => {
    expect(PLOT_MOUSE_DEFAULTS).toMatchObject({ wheel: "zoom", shiftWheel: "zoomX", ctrlWheel: "zoomY", leftDrag: "box", shiftLeftDrag: "panX", ctrlLeftDrag: "panY", rightDrag: "pan" });
  });
});

describe("import reads names only (plotHeader, plotColumns)", () => {
  const csv = ["# from the bench", "# kind: CH2 = steps", "time (s),CH1 (V),CH2 (V),CH3 [A]", "0,1,0,0.1", "1e-3,2,1,0.2", "2e-3,3,0,0.3"].join("\n");
  it("the header, units, kinds and row count without parsing numbers", () => {
    const h = plotHeader(csv);
    expect(h.full).toBeUndefined();
    expect(h.x).toEqual({ name: "time", unit: "s" });
    expect(h.traces).toEqual([{ name: "CH1", unit: "V" }, { name: "CH2", unit: "V", kind: "steps" }, { name: "CH3", unit: "A" }]);
    expect(h.rows).toBe(3);
  });

  it("a scope's preamble is skipped as parsePlot does", () => {
    const scope = ["Model,DPO2024", "Record Length,3", "TIME,CH1", "0,1", "1,2", "2,3"].join("\n");
    expect(plotHeader(scope).traces.map((t) => t.name)).toEqual(parsePlot(scope).traces.map((t) => t.name));
  });

  it("only the asked columns, the same values parsePlot gives", () => {
    const p = plotColumns(csv, ["CH3", "CH2", "nope"]);
    expect(p.traces.map((t) => t.name)).toEqual(["CH2", "CH3"]);
    const whole = parsePlot(csv);
    expect(p.x).toEqual(whole.x);
    expect(p.traces[1]).toEqual(whole.traces[2]);
    expect(p.traces[0]!.kind).toBe("steps");
  });

  it("a column headed like x again isn't a trace (as plotFromColumns drops it)", () => {
    const rep = ["time,CH1,time,CH2", "0,1,0,2", "1,2,1,3", "2,3,2,4"].join("\n");
    expect(plotHeader(rep).traces.map((t) => t.name)).toEqual(["CH1", "CH2"]);
    expect(plotHeader(rep).traces.map((t) => t.name)).toEqual(parsePlot(rep).traces.map((t) => t.name));
  });

  it("JSON and columns without a header are read whole", () => {
    const json = JSON.stringify(checkPlot(plot));
    expect(plotHeader(json).full?.traces).toHaveLength(3);
    expect(plotColumns(json, ["I(R1)"]).traces.map((t) => t.name)).toEqual(["I(R1)"]);
    const bare = "0 1 0 5\n1 2 1 6\n2 3 2 7";
    expect(plotHeader(bare).full).toBeDefined();
  });

  it("an export reads back through the header path", () => {
    const out = plotToCsv(plot, { traces: ["V(/OUT)", "I(R1)"] });
    expect(plotHeader(out).traces.map((t) => t.name)).toEqual(["/OUT", "/R1"]);
    // Read back, the columns are the same signals (D0502 review fix 2).
    expect(plotHeader(out).traces.map((t) => chipOfTrace(t.name, {}, t.unit))).toEqual(["V(OUT)", "I(R1)"]);
    expect(plotColumns(out, ["/R1"]).traces[0]!.y).toEqual(plot.traces[2]!.y);
  });
});

it("a v3 view round-trips through plot data", () => {
  const v: PlotView = checkPlotView({ schemaVersion: 3, layout: "unit", strips: [{ id: "s1", signals: ["V(/OUT)"], x: { min: 0, max: 1 } }], styles: {}, sources: [{ id: "a", kind: "raw", ref: "disk:design:sims/rc/runs/x/out.raw" }] });
  expect(checkPlot({ ...plot, view: v }).view).toEqual(v);
});
