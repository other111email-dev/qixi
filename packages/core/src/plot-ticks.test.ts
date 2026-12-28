/**
 * Round, exact ticks (D0464): 1-2-5 steps, each tick exactly its value (no
 * 0.30000000000000004), SI or scientific labels per plot, Fit rounded
 * outward to ticks; and the Plot window's other pure pieces: trace kinds,
 * CSV export and open round trip, plot view version 2.
 */
import { describe, expect, it } from "vitest";
import { checkPlot, parsePlot, plotColumns, plotHeader, plotToCsv, traceKind, type PlotData } from "./plot.ts";
import { decimalText, fitRange, fitValues, niceStep, niceTicks, tickLabel } from "./plot-ticks.ts";
import { applyPlotOps, checkPlotView, defaultView, migratePlotView, PLOT_VIEW_SCHEMA_VERSION } from "./plot-view.ts";

describe("ticks", () => {
  it("steps are 1, 2 or 5 × 10ⁿ", () => {
    expect(niceStep(1, 5)).toEqual({ m: 2, n: -1 });
    expect(niceStep(10, 5)).toEqual({ m: 2, n: 0 });
    expect(niceStep(0.003, 5)).toEqual({ m: 5, n: -4 });
    expect(niceStep(7, 5)).toEqual({ m: 1, n: 0 });
  });

  it("each tick is exactly its decimal value, labels never drift", () => {
    const { ticks } = niceTicks(0, 1, { target: 10 });
    expect(ticks.map((t) => t.value)).toEqual([0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1]);
    expect(ticks[3]!.value).toBe(0.3); // not 0.30000000000000004
    for (const t of niceTicks(-3.7e-7, 1.234e-6, { unit: "s" }).ticks) expect(t.label).not.toMatch(/\d{5,}/);
  });

  it("a view starting anywhere gets ticks at nice values inside it", () => {
    const { ticks } = niceTicks(1.2234, 3.871, { unit: "V" });
    expect(ticks[0]!.value).toBeGreaterThanOrEqual(1.2234);
    expect(ticks.map((t) => t.label)).toEqual(["1.5 V", "2 V", "2.5 V", "3 V", "3.5 V"]);
  });

  it("SI prefixes, one per axis; scientific per plot", () => {
    expect(niceTicks(0, 0.002, { unit: "s" }).ticks.map((t) => t.label)).toEqual(["0 s", "0.5 ms", "1 ms", "1.5 ms", "2 ms"]);
    expect(niceTicks(0, 2e-6, { unit: "V" }).ticks.at(-1)!.label).toBe("2 µV");
    expect(niceTicks(0, 3000, { unit: "Hz" }).ticks.at(-1)!.label).toBe("3 kHz");
    expect(niceTicks(0, 0.002, { unit: "s", notation: "sci" }).ticks.map((t) => t.label)).toEqual(["0 s", "5×10⁻⁴ s", "1×10⁻³ s", "1.5×10⁻³ s", "2×10⁻³ s"]);
    expect(tickLabel(-25, -1, "si", "V")).toBe("-2.5 V");
    expect(decimalText(1, -7)).toBe("0.0000001");
  });

  it("Fit rounds outward to ticks", () => {
    expect(fitValues(4.99999998, 5.00000002)).toEqual(fitRange(5, 5));
    expect(fitValues(4.99999, 5.00001)).toEqual(fitRange(4.99999, 5.00001));
    expect(fitValues(-8e-15, 8e-15)).toEqual(fitRange(-8e-15, 8e-15));
    expect(fitRange(0.13, 0.87)).toEqual({ min: 0.1, max: 0.9 });
    expect(fitRange(0.13, 1.87)).toEqual({ min: 0, max: 2 });
    expect(fitRange(-3.3, 12.1)).toEqual({ min: -4, max: 14 });
    const f = fitRange(1e-9, 9.7e-7);
    const t = niceTicks(f.min, f.max).ticks;
    expect(t[0]!.value).toBe(f.min);
    expect(t.at(-1)!.value).toBe(f.max);
  });
});

describe("trace kinds, CSV, view version 2", () => {
  const p: PlotData = {
    schemaVersion: 1,
    title: "sweep",
    x: { name: "time", unit: "s", values: [0, 1e-3, 2e-3] },
    traces: [
      { name: "V(/OUT)", unit: "V", y: [0, 0.1, 0.30000000000000004], params: { vdd: 1.8, temp: 27 } },
      { name: "fit", unit: "V", y: [0, 0.2, 0.4], kind: "function" },
    ],
  };

  it("samples by default, function and steps when said", () => {
    expect(traceKind(p.traces[0]!)).toBe("samples");
    expect(checkPlot(p).traces[1]!.kind).toBe("function");
    expect(checkPlot({ ...p, traces: [{ ...p.traces[0]!, kind: "nonsense" }] }).traces[0]!.kind).toBeUndefined();
  });

  it("a trace's warning (cut off at the scope's range) stays with it: JSON, export, header, one column", () => {
    const warned = { ...p, traces: [{ ...p.traces[1]!, warning: "cut off at the top (2 of 3 points)" }, p.traces[0]!] };
    expect(checkPlot(JSON.parse(JSON.stringify(warned))).traces.map((t) => t.warning)).toEqual(["cut off at the top (2 of 3 points)", undefined]);
    const csv = plotToCsv(warned);
    for (const got of [parsePlot(csv), plotHeader(csv), plotColumns(csv, ["fit"])]) expect(got.traces[0]!.warning).toBe("cut off at the top (2 of 3 points)");
  });

  it("Export CSV then Open gives the same traces, kinds and parameters", () => {
    const csv = plotToCsv(p, { provenance: ["exported by Ben, 2026-12-04", "from run abc"] });
    expect(csv.split("\n")[0]).toBe("# exported by Ben, 2026-12-04");
    expect(csv).toContain('time (s),/OUT (V),fit (V)'); // paths from the simulated cell (D0502)
    const back = parsePlot(csv);
    expect(back.traces.map((t) => [t.name, t.unit, t.kind, t.params])).toEqual([["/OUT", "V", "samples", { vdd: 1.8, temp: 27 }], ["fit", "V", "function", undefined]]);
    expect(back.traces[0]!.y).toEqual(p.traces[0]!.y); // shortest round-trip numbers: nothing lost
    expect(back.x.values).toEqual(p.x.values);
    expect(plotToCsv(p, { traces: ["fit"] })).not.toContain("/OUT");
  });

  it("a version 1 view reads as version 2; notation and kept measurements", () => {
    const v1 = { schemaVersion: 1, layout: "unit", strips: [], styles: {} };
    expect(checkPlotView(v1).schemaVersion).toBe(PLOT_VIEW_SCHEMA_VERSION);
    expect((migratePlotView(v1) as { schemaVersion: number }).schemaVersion).toBe(PLOT_VIEW_SCHEMA_VERSION);
    let v = defaultView(p);
    v = applyPlotOps(v, [{ op: "notation", notation: "sci" }, { op: "measure", measurement: { id: "m1", name: "rise", a: { signal: "V(/OUT)", x: 0, y: 0 }, b: { signal: "V(/OUT)", x: 2e-3, y: 0.3 }, xUnit: "s", yUnit: "V" } }], p, "Ben");
    expect(v.notation).toBe("sci");
    expect(v.measurements![0]).toMatchObject({ id: "m1", by: "Ben", dx: 2e-3, dy: 0.3 });
    const again = checkPlotView(JSON.parse(JSON.stringify(v)));
    expect(again.measurements![0]!.name).toBe("rise");
    v = applyPlotOps(v, [{ op: "unmeasure", id: "m1" }, { op: "notation", notation: "si" }], p);
    expect(v.measurements).toBeUndefined();
    expect(v.notation).toBeUndefined();
  });
});

describe("lab: what counts as a query (D0463)", () => {
  it("every ;-separated command must end in ?", async () => {
    const { isQueryLine } = await import("./lab-protocol.ts");
    expect(isQueryLine("*IDN?")).toBe(true);
    expect(isQueryLine(":VOLT?;:CURR?")).toBe(true);
    expect(isQueryLine("OUTP ON;*OPC?")).toBe(false);
    expect(isQueryLine("VOLT 30;:VOLT?")).toBe(false);
    expect(isQueryLine("MEAS:VOLT? (@1)")).toBe(false); // arguments after ?: treated as a write, the safe side
    expect(isQueryLine(" ; ")).toBe(false);
  });
});
