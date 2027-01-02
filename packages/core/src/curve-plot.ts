/**
 * A datasheet's figure as a plot (Qixi Q0597; Ben, 2027-01-01: a click on a curve opens it in Qixi's own plot window). Every line
 * of the figure with its own read points; nothing between them is worked out. The title says the part, the figure and its page.
 * Portable (D0019). An entry of its own (`@zhinu/core/curve-plot`): only a page needs it, not what reads files.
 */
import type { WikiCurve, WikiInline } from "@zhinu/kb";
import type { PlotData } from "./plot.ts";
import { defaultView } from "./plot-view.ts";

const PREFIX: Readonly<Record<string, number>> = { p: 1e-12, n: 1e-9, µ: 1e-6, u: 1e-6, m: 1e-3, k: 1e3, M: 1e6, G: 1e9 };
/** The plot writes its own prefixes ("10 k"): a figure in mA is plotted in A. Any other unit stays as it is printed. */
function plain(unit: string): { unit: string; factor: number } {
  const m = /^([pnµumkMG])(V|A|W|Hz|s|F|H|Ω|S)$/.exec(unit);
  return m ? { unit: m[2]!, factor: PREFIX[m[1]!]! } : { unit, factor: 1 };
}
const times = (v: number, f: number) => (f === 1 ? v : Number((v * f).toPrecision(12)));
const words = (xs: readonly WikiInline[]) => xs.map((x) => (typeof x === "string" ? x : x.text)).join("");

export function curvePlot(c: WikiCurve, part: string): PlotData {
  const x = plain(c.x.unit), y = plain(c.y.unit), names = new Set<string>();
  const traces = c.lines.map((l) => {
    const name = l.name || c.title;
    let own = name;
    for (let n = 2; names.has(own); n++) own = `${name} (${n})`;
    names.add(own);
    return { name: own, ...(y.unit ? { unit: y.unit } : {}), kind: "function" as const, x: l.points.map((p) => times(p[0], x.factor)), y: l.points.map((p) => times(p[1], y.factor)) };
  });
  const plot: PlotData = {
    schemaVersion: 1, title: [part, words(c.from).split(" · ")[0], c.title, c.at].filter(Boolean).join(" · "),
    x: { name: c.x.label, ...(x.unit ? { unit: x.unit } : {}), values: traces[0]?.x ?? [], ...(c.x.log ? { log: true } : {}) }, traces,
  };
  const view = defaultView({ traces }, "single");
  return { ...plot, view: { ...view, strips: [{ id: "s1", signals: traces.map((t) => t.name) }], ...(c.y.log ? { styles: Object.fromEntries(traces.map((t) => [t.name, { yScale: "log" as const }])) } : {}) } };
}
