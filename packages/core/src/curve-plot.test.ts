/** A datasheet's figure in the Plot window (Qixi Q0597), on a made-up one. */
import { expect, it } from "vitest";
import { curvePlot } from "./curve-plot.ts";
import { checkPlotView, type WikiCurve } from "./index.ts";

const curve: WikiCurve = {
  title: "Current against frequency", at: "supply 5 V", x: { label: "Frequency", unit: "kHz", log: true }, y: { label: "Current", unit: "mA", log: true },
  lines: [{ name: "25 °C", points: [[1, 10], [10, 0.3]] }, { name: "25 °C", points: [[2, 20], [20, 2]] }], from: ["Figure 3, ", { to: "https://example.invalid/x.pdf#page=7", text: "p. 7" }],
};
it("has every line with its own read points, in units without prefixes, and says its figure and page", () => {
  const p = curvePlot(curve, "QX-AMP");
  expect(p.title).toBe("QX-AMP · Figure 3, p. 7 · Current against frequency · supply 5 V");
  expect(p.x).toMatchObject({ unit: "Hz", log: true });
  expect(p.traces.map((t) => [t.name, t.unit, t.x, t.y])).toEqual([["25 °C", "A", [1000, 10000], [0.01, 0.0003]], ["25 °C (2)", "A", [2000, 20000], [0.02, 0.002]]]);
  expect(checkPlotView(p.view).strips).toEqual([{ id: "s1", signals: ["25 °C", "25 °C (2)"] }]);
  expect(p.view!.styles["25 °C"]).toEqual({ yScale: "log" });
});
