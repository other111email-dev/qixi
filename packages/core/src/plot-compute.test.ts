/**
 * Computed traces in a plot view (D0503): the compute / uncompute ops, an
 * agent's trace as a proposal until kept, names, and which signals a script
 * reads.
 */
import { describe, expect, it } from "vitest";
import { applyComputeOp, checkComputed, checkComputeOp, type ComputedTrace, computedIdOf, computedKey, pickSignals, signalRefs, traceAnswers, unkept } from "./plot-compute.ts";

const AGENT = "claude-opus-5-5 (agent)";
const AT = "2026-12-08T04:31:00.000Z";
const code = 'V("IN") + np.imag(hilbert(V("OUT")))';

describe("compute ops", () => {
  it("an agent's trace is a proposal with its name until the person keeps it", () => {
    let r = applyComputeOp([], { op: "compute", name: "IN + (OUT shifted 90°)", unit: "V", code, why: "phase shift one by 90deg and add" }, AGENT, "ben", AT);
    expect(r.trace).toMatchObject({ id: "c1", name: "IN + (OUT shifted 90°)", unit: "V", by: AGENT, ai: true, why: "phase shift one by 90deg and add", at: AT });
    expect(unkept(r.trace!)).toBe(true);
    r = applyComputeOp(r.computed, { op: "compute", id: "c1", keep: true }, undefined, "ben", AT);
    expect(r.trace!.kept).toEqual({ by: "ben", at: AT });
    expect(unkept(r.trace!)).toBe(false);
    // An agent's later change makes it a proposal again.
    r = applyComputeOp(r.computed, { op: "compute", id: "c1", code: `${code} * 2` }, AGENT, "ben", AT);
    expect(r.trace!.kept).toBeUndefined();
    expect(r.trace!.ai).toBe(true);
  });

  it("an agent must name it, descriptively; only a person keeps", () => {
    expect(() => applyComputeOp([], { op: "compute", code }, AGENT)).toThrow(/name/);
    expect(() => applyComputeOp([], { op: "compute", code, name: "expr1" }, AGENT)).toThrow(/says nothing/);
    expect(() => applyComputeOp([], { op: "compute", code, name: code }, AGENT)).toThrow(/is code/);
    const r = applyComputeOp([], { op: "compute", code, name: "IN + (OUT shifted 90°)" }, AGENT);
    expect(() => applyComputeOp(r.computed, { op: "compute", id: "c1", keep: true }, AGENT)).toThrow(/Only a person/);
  });

  it("a person's unnamed trace is named from its formula and kept", () => {
    const r = applyComputeOp([], { op: "compute", code: 'rms(V("OUT"))' }, undefined, "ben", AT);
    expect(r.trace).toMatchObject({ name: "RMS(OUT)", by: "ben", kept: { by: "ben", at: AT } });
    expect(r.trace!.ai).toBeUndefined();
    // Editing the code renames a trace that still had its formula's name.
    const e = applyComputeOp(r.computed, { op: "compute", id: "c1", code: 'rms(V("IN"))' }, undefined, "ben", AT);
    expect(e.trace!.name).toBe("RMS(IN)");
    // A name the person gave stays.
    const n = applyComputeOp(e.computed, { op: "compute", id: "c1", name: "input RMS" }, undefined, "ben", AT);
    const m = applyComputeOp(n.computed, { op: "compute", id: "c1", code: 'rms(V("OUT"))' }, undefined, "ben", AT);
    expect(m.trace!.name).toBe("input RMS");
  });

  it("uncompute by id or name; names are unique; ids don't repeat", () => {
    let list: ComputedTrace[] = [];
    list = applyComputeOp(list, { op: "compute", code: 'rms(V("OUT"))' }, undefined).computed;
    list = applyComputeOp(list, { op: "compute", code: 'deriv(V("OUT"))' }, undefined).computed;
    expect(() => applyComputeOp(list, { op: "compute", code: 'rms(V("OUT"))' }, undefined)).toThrow(/already/);
    list = applyComputeOp(list, { op: "uncompute", id: "RMS(OUT)" }, undefined).computed;
    expect(list.map((c) => c.id)).toEqual(["c2"]);
    list = applyComputeOp(list, { op: "compute", code: 'psd(V("OUT"))' }, undefined).computed;
    expect(list.map((c) => c.id)).toEqual(["c2", "c3"]);
    expect(() => applyComputeOp(list, { op: "uncompute", id: "nope" }, undefined)).toThrow(/No computed trace/);
  });

  it("checks shapes from untrusted clients and stored files", () => {
    expect(checkComputeOp({ op: "compute", code, name: " RMS(OUT) ", junk: 1 })).toEqual({ op: "compute", code, name: "RMS(OUT)" });
    expect(() => checkComputeOp({ op: "compute" })).toThrow(/needs code/);
    expect(() => checkComputeOp({ op: "uncompute" })).toThrow(/needs id/);
    expect(() => checkComputeOp({ op: "compute", code: "x".repeat(20_001) })).toThrow(/20000/);
    expect(checkComputed({ id: "c1", code, by: AGENT, ai: true, at: AT, extra: 1 })).toEqual({ id: "c1", name: "IN + (OUT shifted 90°)", code, by: AGENT, ai: true, at: AT });
    expect(() => checkComputed({ id: "c 1", code })).toThrow(/id/);
  });

  it("keys a computed trace in strips by its id", () => {
    expect(computedKey("c1")).toBe("computed:c1");
    expect(computedIdOf("computed:c1")).toBe("c1");
    expect(computedIdOf("V(/OUT)")).toBeUndefined();
  });
});

describe("which signals a script reads", () => {
  const traces = [{ name: "V(/IN)", unit: "V", y: [] }, { name: "V(/OUT)", unit: "V", y: [] }, { name: "I(R1)", unit: "A", y: [] }, { name: "CH1", unit: "V", y: [] }, { name: "V(/amp/FB)", unit: "V", y: [] }];
  it("finds V/I/S calls with written-out names", () => {
    expect(signalRefs(code)).toEqual({ refs: [{ kind: "V", name: "IN" }, { kind: "V", name: "OUT" }], dynamic: false });
    expect(signalRefs('n = "OUT"\nV(n)').dynamic).toBe(true);
    expect(pickSignals(code, traces).map((t) => t.name)).toEqual(["V(/IN)", "V(/OUT)"]);
    expect(pickSignals('I("R1") * S("CH1") + V("amp/FB")', traces).map((t) => t.name)).toEqual(["I(R1)", "CH1", "V(/amp/FB)"]);
    expect(pickSignals('V(name)', traces)).toHaveLength(traces.length);
  });
  it("matches the Python side's rule: short names, full names, the V(…) form, aliases", () => {
    expect(traceAnswers({ name: "V(/IN)" }, "V", "IN")).toBe(true);
    expect(traceAnswers({ name: "V(/IN)" }, "V", "/IN")).toBe(true);
    expect(traceAnswers({ name: "V(/IN)" }, "V", "V(/IN)")).toBe(true);
    expect(traceAnswers({ name: "V(/IN)" }, "I", "IN")).toBe(false);
    expect(traceAnswers({ name: "V(/IN)" }, "S", "IN")).toBe(true);
    expect(traceAnswers({ name: "V(Net-(J1-Pin_1))", aliases: ["J1 pin 1"] }, "V", "J1 pin 1")).toBe(true);
    expect(traceAnswers({ name: "CH1", unit: "V" }, "V", "CH1")).toBe(true);
  });
});

describe("plot view v4: computed traces in the view (D0503)", async () => {
  const { applyPlotOps, checkPlotOps, checkPlotView, migratePlotView, PLOT_VIEW_SCHEMA_VERSION, viewFor, stripOf } = await import("./plot-view.ts");
  const plot = { traces: [{ name: "V(/IN)", unit: "V", y: [0, 1] }, { name: "V(/OUT)", unit: "V", y: [0, 0.5] }, { name: "I(R1)", unit: "A", y: [0, 1e-3] }] };
  const empty = { schemaVersion: PLOT_VIEW_SCHEMA_VERSION, layout: "unit" as const, strips: [], styles: {} } as Parameters<typeof applyPlotOps>[0];

  it("compute shows the trace in the strip of its unit; uncompute drops it and its style", () => {
    let v = applyPlotOps(empty, [{ op: "add", signal: "V(/IN)" }, { op: "add", signal: "I(R1)" }], plot);
    v = applyPlotOps(v, checkPlotOps([{ op: "compute", name: "IN + (OUT shifted 90°)", unit: "V", code, why: "phase shift" }]), plot, AGENT, "ben");
    expect(v.computed).toHaveLength(1);
    expect(stripOf(v, computedKey("c1"))?.signals).toEqual(["V(/IN)", computedKey("c1")]);
    expect(v.by?.[computedKey("c1")]).toBe(AGENT);
    v = applyPlotOps(v, [{ op: "style", signal: computedKey("c1"), style: { color: "#D4537E" } }], plot);
    // The person keeps it: no longer an agent's proposal.
    v = applyPlotOps(v, [{ op: "compute", id: "c1", keep: true }], plot, undefined, "ben");
    expect(v.computed![0]!.kept?.by).toBe("ben");
    expect(v.by?.[computedKey("c1")]).toBeUndefined();
    v = applyPlotOps(v, [{ op: "uncompute", id: "c1" }], plot);
    expect(v.computed).toBeUndefined();
    expect(v.styles[computedKey("c1")]).toBeUndefined();
    expect(v.strips.flatMap((s) => s.signals)).toEqual(["V(/IN)", "I(R1)"]);
  });

  it("round-trips through the stored view; viewFor keeps computed traces; bad ones are dropped", () => {
    const v = applyPlotOps(empty, [{ op: "compute", code: 'rms(V("OUT"))', unit: "V" }], plot, undefined, "ben");
    const back = checkPlotView(JSON.parse(JSON.stringify({ ...v, computed: [...v.computed!, { id: "bad id", code: "1" }] })));
    expect(back).toEqual(v);
    expect(viewFor({ ...plot, view: back }).strips[0]!.signals).toEqual([computedKey("c1")]);
    expect(() => applyPlotOps(v, [{ op: "add", signal: computedKey("c9") }], plot)).toThrow(/No computed trace "c9"/);
  });

  it("migrates a version 3 view to 4 with no computed traces", () => {
    // N's version 5 (D0502) chains on after this one.
    expect(PLOT_VIEW_SCHEMA_VERSION).toBeGreaterThanOrEqual(4);
    const v3 = { schemaVersion: 3, layout: "unit", strips: [{ id: "s1", signals: ["V(/OUT)"], x: { min: 0, max: 1 } }], styles: {} };
    expect((migratePlotView(v3) as { schemaVersion: number }).schemaVersion).toBe(PLOT_VIEW_SCHEMA_VERSION);
    const back = checkPlotView(v3);
    expect(back.schemaVersion).toBe(PLOT_VIEW_SCHEMA_VERSION);
    expect(back.computed).toBeUndefined();
    expect(back.strips[0]!.x).toEqual({ min: 0, max: 1 });
  });
});
