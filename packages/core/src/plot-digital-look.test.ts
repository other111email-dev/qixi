import { describe, expect, it } from "vitest";
import type { PlotData } from "./plot.ts";
import { looksDigital } from "./plot.ts";
import { firstView } from "./plot-view.ts";

/** Points at even steps, plus both ends of every edge, as a simulator puts them. */
const xs = Array.from({ length: 4001 }, (_, i) => i / 10);
const pwm = xs.map((t) => (t % 16 < 4 ? 5 : 0));
const rc = (tau: number) => xs.map((t) => 5 * (1 - Math.exp(-t / tau)));

describe("signals drawn as a digital line (batch 45)", () => {
  it("a PWM, a noisy captured one, an uneven serial line and a reset with one edge are", () => {
    expect(looksDigital(xs, pwm)).toBe(true);
    expect(looksDigital(xs, pwm.map((v, i) => v + 0.05 * Math.sin(i * 7)))).toBe(true);
    expect(looksDigital(xs, xs.map((t) => ("0100100011".at(Math.floor(t / 8) % 10) === "1" ? 3.3 : 0)))).toBe(true);
    expect(looksDigital(xs, xs.map((t) => (t < 2.2 ? 5 : 0)))).toBe(true);
  });
  it("a filter's output, an RC step, a sine, a triangle, a flat supply and a few readings aren't", () => {
    expect(looksDigital(xs, rc(100))).toBe(false);
    expect(looksDigital(xs, rc(5))).toBe(false);
    expect(looksDigital(xs, xs.map((t) => Math.sin(t)))).toBe(false);
    expect(looksDigital(xs, xs.map((t) => Math.abs((t % 16) - 8)))).toBe(false);
    expect(looksDigital(xs, xs.map(() => 5))).toBe(false);
    expect(looksDigital([0, 1, 2, 3], [0, 5, 0, 5])).toBe(false);
  });
});

describe("a run's ticked outputs as the first view (batch 45)", () => {
  const plot = { traces: ["V(/CLK)", "V(/FILT)", "V(GND)", "I(V1)"].map((name) => ({ name, y: [0, 1] })) } as unknown as PlotData;
  it("shows those, a strip each, by net name or signal", () => {
    expect(firstView(plot, ["/FILT", "gnd", "I(V1)", "/GONE"]).strips.map((s) => s.signals)).toEqual([["V(/FILT)"], ["V(GND)"], ["I(V1)"]]);
  });
  it("leaves a kept view, and a plot with none of them, as they were", () => {
    const kept = firstView(plot, ["/CLK"]);
    expect(firstView({ ...plot, view: kept }, ["/FILT"]).strips.map((s) => s.signals)).toEqual([["V(/CLK)"]]);
    expect(firstView(plot, ["/GONE"]).strips.flatMap((s) => s.signals)).toHaveLength(4);
  });
});
