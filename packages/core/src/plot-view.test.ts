/**
 * Plot views (D0123): strips by unit, styles stored and restored, the ops the
 * Plot tab and agents share, mouse bindings, the signal browser's tree, and
 * "save all" names from ngspice vectors.
 */
import { describe, expect, it } from "vitest";
import { checkPlot, type PlotData } from "./plot.ts";
import { applyPlotOps, axisKey, checkPlotMouse, checkPlotOps, checkPlotView, defaultView, gestureAxes, panRange, type PlotView, resolvePlotMouse, shownSignals, viewFor, zoomRange } from "./plot-view.ts";
import { filterSignalTree, signalsUnder, signalTree, unsavedCount } from "./plot-signals.ts";
import { plotsFrom } from "./sim.ts";
import type { RawPlot } from "./sim-raw.ts";

const x = [0, 1, 2];
const plot: PlotData = {
  schemaVersion: 1,
  x: { name: "time", unit: "s", values: x },
  traces: [
    { name: "V(/OUT)", unit: "V", y: [0, 1, 2] },
    { name: "V(+250V)", unit: "V", y: [250, 250, 250] },
    { name: "I(R1)", unit: "A", y: [1e-6, 2e-6, 3e-6] },
    { name: "V(/IN)", unit: "V", y: [0, 0.5, 0] },
    { name: "I(R2)", unit: "A", y: [0, 1e-6, 0] },
  ],
};
const empty: PlotView = { schemaVersion: 6, layout: "unit", strips: [], styles: {} };

describe("strips", () => {
  it("puts new signals in the strip of their unit, a new strip for a new unit", () => {
    const v = defaultView(plot);
    expect(v.strips.map((s) => s.signals)).toEqual([["V(/OUT)", "V(+250V)", "V(/IN)"], ["I(R1)", "I(R2)"]]);
  });

  it("one strip per signal, or all in one; re-arranging keeps what is shown", () => {
    const each = applyPlotOps(defaultView(plot), [{ op: "layout", layout: "each" }], plot);
    expect(each.strips.map((s) => s.signals.length)).toEqual([1, 1, 1, 1, 1]);
    const one = applyPlotOps(each, [{ op: "layout", layout: "single" }], plot);
    expect(one.strips).toHaveLength(1);
    expect(shownSignals(one).sort()).toEqual(plot.traces.map((t) => t.name).sort());
  });

  it("moves a signal to another strip or a new one; empty strips go", () => {
    let v = applyPlotOps(empty, [{ op: "add", signal: "V(/OUT)" }, { op: "add", signal: "V(+250V)" }, { op: "add", signal: "I(R1)" }], plot);
    expect(v.strips.map((s) => s.id)).toEqual(["s1", "s2"]);
    // The 250 V supply into its own strip, so ±1 V signals aren't flattened.
    v = applyPlotOps(v, [{ op: "move", signal: "V(+250V)", strip: "new" }], plot);
    expect(v.strips.map((s) => s.signals)).toEqual([["V(/OUT)"], ["I(R1)"], ["V(+250V)"]]);
    v = applyPlotOps(v, [{ op: "move", signal: "I(R1)", strip: "s1", index: 0 }], plot);
    expect(v.strips.map((s) => s.signals)).toEqual([["I(R1)", "V(/OUT)"], ["V(+250V)"]]);
    v = applyPlotOps(v, [{ op: "remove", signal: "V(+250V)" }], plot);
    expect(v.strips).toHaveLength(1);
  });

  it("refuses unknown signals and strips with a plain message", () => {
    expect(() => applyPlotOps(empty, [{ op: "add", signal: "V(nope)" }], plot)).toThrow(/No signal "V\(nope\)"/);
    expect(() => applyPlotOps(empty, [{ op: "move", signal: "V(/OUT)", strip: "s9" }], plot)).toThrow(/No strip "s9"/);
    expect(() => checkPlotOps([{ op: "explode" }])).toThrow(/unknown op/);
    expect(() => checkPlotOps([{ op: "style", signal: "V(/OUT)", style: { color: "url(javascript:1)" } }])).toThrow(/colour/);
  });

  it("a big run shows at most 8 signals by default, named-net voltages first", () => {
    const big: PlotData = { ...plot, traces: [...Array.from({ length: 20 }, (_, i) => ({ name: `I(R${i})`, unit: "A", y: [0, 0, 0] })), ...Array.from({ length: 20 }, (_, i) => ({ name: `V(/N${i})`, unit: "V", y: [0, 0, 0] }))] };
    const v = defaultView(big);
    expect(shownSignals(v)).toHaveLength(8);
    expect(shownSignals(v).every((s) => s.startsWith("V(/"))).toBe(true);
  });
});

describe("styles and storage", () => {
  it("stores colour, width, dash, points, visibility and y scale with the plot, and restores them", () => {
    let v = applyPlotOps(defaultView(plot), [
      { op: "style", signal: "V(/OUT)", style: { color: "#ff0000", width: 3, dash: "dash", points: true } },
      { op: "style", signal: "I(R1)", style: { yScale: "log", visible: false } },
      { op: "zoom", x: { min: 0.5, max: 1.5 } },
      { op: "zoom", strip: "s1", y: { [axisKey("V", "linear")]: { min: -1, max: 3 } } },
    ], plot);
    // Through JSON (a file, or a run in the design) and back.
    const back = checkPlot(JSON.parse(JSON.stringify({ ...plot, view: v })));
    expect(back.view).toEqual(v);
    expect(back.view!.styles["V(/OUT)"]).toEqual({ color: "#ff0000", width: 3, dash: "dash", points: true });
    expect(back.view!.styles["I(R1)"]).toEqual({ yScale: "log", visible: false });
    expect(back.view!.strips[0]!.y).toEqual({ "V|linear": { min: -1, max: 3 } });
    // A legend click hides; another shows again.
    v = applyPlotOps(v, [{ op: "style", signal: "I(R1)", style: { visible: true } }], plot);
    expect(v.styles["I(R1)"]!.visible).toBe(true);
    expect(v.styles["I(R1)"]!.yScale).toBe("log");
  });

  it("is versioned: an unknown view version is refused, bad styles are dropped, the plot itself stays version 1", () => {
    expect(() => checkPlotView({ schemaVersion: 9, strips: [] })).toThrow(/schemaVersion 9/);
    const v = checkPlotView({ strips: [{ id: "a", signals: ["V(/OUT)", 3] }], styles: { "V(/OUT)": { dash: "wiggly" }, "I(R1)": { width: 2 } } });
    expect(v).toMatchObject({ schemaVersion: 6, layout: "unit", strips: [{ id: "a", signals: ["V(/OUT)"] }], styles: { "I(R1)": { width: 2 } } });
    expect(checkPlot({ ...plot, view: v }).schemaVersion).toBe(1);
  });

  it("labels what an agent added or styled; the person's own changes clear the label", () => {
    let v = applyPlotOps(empty, [{ op: "add", signal: "I(R2)" }], plot, "qwen3-coder (agent)");
    expect(v.by).toEqual({ "I(R2)": "qwen3-coder (agent)" });
    v = applyPlotOps(v, [{ op: "add", signal: "I(R2)", strip: "new" }], plot);
    expect(v.by).toBeUndefined();
  });

  it("a stored view drops signals the plot no longer has (a re-run without save all)", () => {
    const v = applyPlotOps(empty, [{ op: "add", signal: "I(R2)" }, { op: "add", signal: "V(/IN)" }], plot);
    const v2 = viewFor({ traces: plot.traces.filter((t) => t.name !== "I(R2)"), view: v });
    expect(v2.strips.map((s) => s.signals)).toEqual([["V(/IN)"]]);
  });
});

describe("zoom and pan bindings", () => {
  it("defaults: wheel zooms along the lock (X unless changed), Ctrl+wheel zooms Y; every gesture can be rebound", () => {
    const m = resolvePlotMouse();
    expect(gestureAxes(m.wheel, { zoom: "x", pan: "x" })).toEqual({ kind: "zoom", axes: "x" });
    expect(gestureAxes(m.wheel, { zoom: "xy", pan: "x" })).toEqual({ kind: "zoom", axes: "xy" });
    expect(gestureAxes(m.ctrlWheel, { zoom: "x", pan: "x" })).toEqual({ kind: "zoom", axes: "y" });
    // D0501: a drag pans along the pan lock, right-drag box-zooms along the zoom lock.
    expect(gestureAxes(m.leftDrag, { zoom: "y", pan: "x" })).toEqual({ kind: "pan", axes: "x" });
    expect(gestureAxes(m.rightDrag, { zoom: "x", pan: "xy" })).toEqual({ kind: "box", axes: "x" });
    const mine = resolvePlotMouse(checkPlotMouse({ wheel: "zoomY", leftDrag: "panXY" }));
    expect(mine.wheel).toBe("zoomY");
    expect(mine.ctrlWheel).toBe("zoomY");
    expect(() => checkPlotMouse({ wheel: "spin" })).toThrow(/No plot action/);
    expect(() => checkPlotMouse({ footPedal: "zoom" })).toThrow(/No gesture/);
  });

  it("zooms about the mouse and pans by a fraction, linear and log", () => {
    expect(zoomRange({ min: 0, max: 10 }, 5, 0.5)).toEqual({ min: 2.5, max: 7.5 });
    const l = zoomRange({ min: 1, max: 1e4 }, 100, 0.5, true);
    expect(Math.log10(l.min)).toBeCloseTo(1, 9);
    expect(Math.log10(l.max)).toBeCloseTo(3, 9);
    expect(panRange({ min: 0, max: 10 }, 0.1)).toEqual({ min: 1, max: 11 });
    const lp = panRange({ min: 1, max: 100 }, 0.5, true);
    expect(lp.min).toBeCloseTo(10, 9);
  });
});

describe("signal browser", () => {
  const sheets = [
    { path: "/", name: "ecc83-pp", parts: [{ ref: "R1", pins: [{ number: "1" }, { number: "2" }] }, { ref: "U1", spice: "XU1", pins: [{ number: "1", name: "A" }] }] },
    { path: "/Power/", name: "Power", parts: [{ ref: "R9", pins: [{ number: "1" }, { number: "2" }] }] },
  ];
  const traces = [
    { name: "V(/OUT)", unit: "V" },
    { name: "V(/Power/B+)", unit: "V" },
    { name: "V(+250V)", unit: "V" },
    { name: "V(Net-(R1-Pad2))", unit: "V" },
    { name: "I(R1)", unit: "A" },
    { name: "V(XU1.7)", unit: "V" },
    { name: "CH1 probe", unit: "V" },
  ];

  it("one tree (D0505): top sheet's nets and globals, then parts (a two-pin part one row), sub-sheets as folders; leftovers last", () => {
    const t = signalTree({ traces, sheets, nets: ["/OUT", "/Power/B+", "+250V", "Net-(R1-Pad2)", "/Power/SAG"] });
    expect(t.map((n) => n.label)).toEqual(["+250V", "OUT", "unnamed net (R1 pin 2)", "R1", "U1", "Power", "Other signals"]);
    // Local names with a badge; the hover gives the path.
    const out = t[1]!;
    expect([out.badge, out.hover]).toEqual(["V", "/OUT\nnet OUT, top sheet · voltage\nngspice: v(/out)"]);
    // Two terminals: one row, its current into pin 1, the direction on hover.
    const r1 = t[3]!;
    expect([r1.signal, r1.badge, r1.children]).toEqual(["I(R1)", "I", undefined]);
    expect(r1.hover).toBe("/R1\nCurrent into R1's pin 1, through R1, out of pin 2.\nSPICE's sign: a supply delivering power reads negative.\nngspice: @r1[i]");
    expect(t[4]!.children!.map((n) => n.signal ?? n.label)).toEqual(["U1.A", "V(XU1.7)"]);
    const power = t[5]!;
    // /Power/SAG isn't in the run: listed, not saved; R9 kept no current: one row, not saved.
    expect(power.children!.map((n) => [n.label, n.saved])).toEqual([["B+", true], ["SAG", false], ["R9", false]]);
    expect(power.children![0]!.hover).toMatch(/^\/Power\/B\+\nnet B\+, sheet Power · voltage/);
    expect(t[6]!.children!.map((n) => n.signal)).toEqual(["CH1 probe"]);
    expect(unsavedCount(t)).toBe(3); // U1.A, R9 and /Power/SAG
  });

  it("search keeps the folders on the way; a folder plots everything under it", () => {
    const t = signalTree({ traces, sheets });
    const f = filterSignalTree(t, "b+");
    expect(f.map((n) => n.label)).toEqual(["Power"]);
    expect(signalsUnder(f[0]!)).toEqual(["V(/Power/B+)"]);
    expect(t.flatMap(signalsUnder)).toContain("I(R1)");
  });

  it("a column a file has twice is listed once; a deck's own elements go under the heading it is given (f5)", () => {
    const t = signalTree({ traces: [{ name: "V(/IN)", unit: "V" }, { name: "V(obuf)", unit: "V" }, { name: "I(Bsum)", unit: "A" }, { name: "I(Bsum)", unit: "A" }], sheets: [{ path: "/", name: "divider", parts: [] }], nets: ["/IN"], otherLabel: "In this deck only" });
    expect(t.map((n) => n.label)).toEqual(["IN", "In this deck only"]);
    expect(t[1]!.children!.map((n) => [n.label, n.badge])).toEqual([["/obuf", "V"], ["/Bsum", "I"]]);
  });

  it("without a design (a CSV, a scope capture) it is a flat list", () => {
    const t = signalTree({ traces: [{ name: "CH1", unit: "V" }, { name: "CH2", unit: "V" }], otherLabel: "Channels" });
    expect(t).toHaveLength(1);
    expect(signalTree({ traces: [{ name: "CH1", unit: "V" }] }).map((n) => [n.label, n.badge])).toEqual([["CH1", "V"]]);
    expect(t[0]!.label).toBe("Channels");
    expect(t[0]!.children!.map((n) => n.signal)).toEqual(["CH1", "CH2"]);
  });
});

describe("save all from ngspice vectors", () => {
  const raw: RawPlot = {
    title: "t",
    name: "Transient Analysis",
    complex: false,
    vectors: [
      { name: "time", type: "time", real: [0, 1] },
      { name: "out", type: "voltage", real: [0, 1] },
      { name: "xu1.7", type: "voltage", real: [2, 2] },
      { name: "i(r1)", type: "current", real: [1e-3, 1e-3] },
      { name: "i(q1:c)", type: "current", real: [2e-3, 2e-3] },
      { name: "@c1[i]", type: "current", real: [0, 0] },
    ],
  } as unknown as RawPlot;
  const netlist = {
    nodes: { "/OUT": "out" },
    elements: [
      { name: "R1", ref: "R1", pins: [] },
      { name: "C1", ref: "C1", pins: [] },
      { name: "Q1", ref: "Q1", pins: [{ port: "c", pin: "3" }] },
      { name: "XU1", ref: "U1", pins: [] },
    ],
  } as never;

  it("keeps only node voltages and element currents by default", () => {
    const [p] = plotsFrom(raw, netlist, "t");
    expect(p!.traces.map((t) => t.name)).toEqual(["V(/OUT)", "I(R1)", "I(C1)"]);
    expect(p!.saved).toBeUndefined();
  });

  it("with save all: pin currents as I(Q1.3) and a sub-circuit's inside as V(XU1.7)", () => {
    const [p] = plotsFrom(raw, netlist, "t", { saveAll: true });
    expect(p!.traces.map((t) => t.name).sort()).toEqual(["I(C1)", "I(Q1.3)", "I(R1)", "V(/OUT)", "V(XU1.7)"]);
    expect(p!.saved).toBe("all");
  });
});
