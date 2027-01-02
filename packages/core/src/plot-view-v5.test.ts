/**
 * Plot view version 5 (batch 30 e8, D0502): old views migrate with their names as they were; a view keeps its nets'
 * anchors, and a renamed net's traces follow the anchor to the run's new name.
 */
import { describe, expect, it } from "vitest";
import { checkPlotView, migratePlotView, PLOT_VIEW_SCHEMA_VERSION, renameSignals, viewFor, withAnchors } from "./plot-view.ts";

describe("plot view v5 (D0502)", () => {
  it("is version 5; a v1 and a v3 view migrate with their stored names unchanged", () => {
    expect(PLOT_VIEW_SCHEMA_VERSION).toBeGreaterThanOrEqual(6); // v6 (D0505) since batch 31;
    const v1 = { layout: "unit", strips: [{ id: "s1", signals: ["V(/IN)", "I(R1)"] }], styles: { "V(/IN)": { color: "#0072b2" } } };
    expect(migratePlotView(v1)).toMatchObject({ schemaVersion: 7, strips: [{ signals: ["V(/IN)", "I(R1)"] }] });
    const v3 = checkPlotView({ schemaVersion: 3, layout: "unit", strips: [{ id: "s1", signals: ["V(/OUT) dB"] }], styles: {} });
    expect(v3).toMatchObject({ schemaVersion: 7, strips: [{ signals: ["V(/OUT) dB"] }] });
    expect(v3.anchors).toBeUndefined();
  });

  it("keeps anchors (bad ones dropped)", () => {
    const v = checkPlotView({ schemaVersion: 5, layout: "unit", strips: [], styles: {}, anchors: { "V(/IN)": "net:abc.1", "V(/X)": 3, nonsense: "net:x.1" } });
    expect(v.anchors).toEqual({ "V(/IN)": "net:abc.1" });
  });

  it("a renamed net keeps its trace, style and strip: V(/IN) follows its anchor to V(/VIN)", () => {
    const base = checkPlotView({ schemaVersion: 5, layout: "unit", strips: [{ id: "s1", signals: ["V(/IN)", "V(/OUT)"] }], styles: { "V(/IN)": { color: "#d55e00" } }, by: { "V(/IN)": "claude-opus-5-5 (agent)" } });
    const anchored = withAnchors(base, (net) => ({ "/IN": "net:r1.1", "/OUT": "net:r1.2" })[net]);
    expect(anchored.anchors).toEqual({ "V(/IN)": "net:r1.1", "V(/OUT)": "net:r1.2" });
    // The label IN was renamed VIN; the data now has V(/VIN).
    const plot = { traces: [{ name: "V(/VIN)", unit: "V", y: [] }, { name: "V(/OUT)", unit: "V", y: [] }], view: anchored };
    const now = (a: string) => ({ "net:r1.1": "/VIN", "net:r1.2": "/OUT" })[a];
    const v = viewFor(plot, { netNow: now });
    expect(v.strips[0]!.signals).toEqual(["V(/VIN)", "V(/OUT)"]);
    expect(v.styles).toEqual({ "V(/VIN)": { color: "#d55e00" } });
    expect(v.by).toEqual({ "V(/VIN)": "claude-opus-5-5 (agent)" });
    expect(v.anchors).toEqual({ "V(/VIN)": "net:r1.1", "V(/OUT)": "net:r1.2" });
    // Without the design (no netNow), the old name isn't in the data and drops out, as before.
    expect(viewFor(plot).strips[0]!.signals).toEqual(["V(/OUT)"]);
  });

  it("renameSignals moves a variant's anchor by its net's trace", () => {
    const v = renameSignals(checkPlotView({ schemaVersion: 5, layout: "unit", strips: [{ id: "s1", signals: ["V(/IN) dB"] }], styles: {}, anchors: { "V(/IN)": "net:r1.1" } }), { "V(/IN) dB": "V(/VIN) dB" });
    expect(v.strips[0]!.signals).toEqual(["V(/VIN) dB"]);
    expect(v.anchors).toEqual({ "V(/VIN)": "net:r1.1" });
  });

  it("a rename onto a signal the view already shows doesn't show it twice (review fix 4)", () => {
    const v0 = checkPlotView({ schemaVersion: 5, layout: "unit", strips: [{ id: "s1", signals: ["V(/IN)", "V(/X)"] }], styles: {}, anchors: { "V(/IN)": "net:r1.1", "V(/X)": "net:r2.1" } });
    // IN was relabelled X: the data has V(/X) only, and IN's anchor pin is on /X now.
    const plot = { traces: [{ name: "V(/X)", unit: "V", y: [] }], view: v0 };
    const v = viewFor(plot, { netNow: () => "/X" });
    expect(v.strips.map((s) => s.signals)).toEqual([["V(/X)"]]);
    // renameSignals itself never leaves a signal twice in the view.
    expect(renameSignals(v0, { "V(/IN)": "V(/X)" }).strips.map((s) => s.signals)).toEqual([["V(/X)"]]);
  });
});
