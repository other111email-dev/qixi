import type { LiveState } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { firstShown, FOLLOW, keepInView, rangeOf, shapeOf, signalLabel, signalsOf, spiceTrace, stretchAt, swingWords, within, yRange, zoomed } from "./live-view.ts";

// Made up for this test only.
const s = { t: 1, reached: 2, pins: { A0: { mode: "input", volts: 2 }, D7: { mode: "output", volts: 0 }, D9: { mode: "output", volts: 2, duty: 0.4 }, D1: { mode: "output", volts: 5 }, A3: { mode: "input", volts: 0 } }, nets: { "/KNOB": 2, "/PWM": 2, "/FILT": 1.9, "/LED_A": 1.7, "+5V": 5, GND: 0, "Net-(R3-Pad1)": 1 }, parts: { D1: { light: 0.4 } } } as unknown as LiveState;
const program = { pins: [
  { pin: "D9", use: "pwm", net: "/PWM", parts: ["R1.1"], verdict: "match" }, { pin: "A0", use: "analog-in", net: "/KNOB", parts: ["RV1.2"], verdict: "match" },
  { pin: "D7", use: "output", parts: [], verdict: "check" }, { pin: "D1", use: "serial", parts: [], verdict: "match" },
] } as never;

describe("the live run in the Plot", () => {
  it("starts with the program's own pins and the filter, each net once", () => {
    const all = signalsOf(s, program);
    expect(firstShown(all)).toEqual(["A0", "D9", "/FILT"]);
    expect(all.map(signalLabel)).toEqual(["A0 · KNOB", "D9 · PWM", "D1", "D7", "FILT", "LED_A", "+5V", "GND", "Net-(R3-Pad1)"]);
  });
  it("offers a servo's arm, in degrees", () => {
    const all = signalsOf({ ...s, parts: { M1: { servo: { held: true, angle: 40 } }, M2: { servo: { held: false } } } } as unknown as LiveState, program);
    expect(all.at(-1)).toMatchObject({ name: "angle(M1)", unit: "deg", first: true });
    expect(signalLabel(all.at(-1)!)).toBe("M1 arm");
  });
  it("says how far a value moves for a person", () => {
    expect([3.5e-9, 9e-5, 0.00088, 0.147, 4].map(swingWords)).toEqual(["steady", "steady", "moves 0.88 mV", "moves 150 mV", ""]);
  });
  it("takes a stretch that ends within the run", () => {
    expect(stretchAt({ t: 1, reached: 2 })).toEqual({ from: 1, to: 1.01 });
    expect(stretchAt({ t: 2, reached: 2 })).toEqual({ from: 1.99, to: 2 });
    expect(stretchAt({ t: 0.004, reached: 0.004 })).toEqual({ from: 0, to: 0.004 });
    expect(stretchAt({ t: 0, reached: 0 })).toBeUndefined();
  });
  it("draws a switching pin as its average, a slow one and real pulses as they are", () => {
    const pulses = Array.from({ length: 40 }, (_, i) => (i % 2 ? 5 : 0));
    expect(shapeOf({ t: [], y: pulses, mean: pulses.map(() => 2) })).toBe("average");
    expect(shapeOf({ t: [], y: pulses })).toBe("course");
    expect(shapeOf({ t: [], y: pulses.map(() => 2), mean: pulses.map(() => 2) })).toBe("course");
  });
  it("finds a net's curve in the SPICE run, and never another's", () => {
    const d = { x: { name: "time", values: [0, 1] }, traces: [{ name: "V(/FILT2)", y: [1, 1] }, { name: "I(/FILT)", y: [3, 3] }, { name: "V(/FILT)", y: [2, 2] }] } as never;
    expect(spiceTrace(d, "/FILT")!.y).toEqual([2, 2]);
    expect(spiceTrace(d, "FILT")!.y).toEqual([2, 2]);
    expect(spiceTrace(d, "/KNOB")).toBeUndefined();
    expect(spiceTrace(d, undefined)).toBeUndefined();
  });
  it("zooms about a point and stays inside the run", () => {
    const x = zoomed({ min: 0, max: 2 }, 1, 0.5, 2);
    expect(x).toEqual({ min: 0.5, max: 1.5 });
    expect(zoomed(x, 1, 100, 2)).toEqual({ min: 0, max: 2 });
    expect(within({ min: 1.9, max: 2.4 }, 2)).toEqual({ min: 1.5, max: 2 });
    expect(rangeOf(FOLLOW, { t: 5, reached: 9 })).toEqual({ min: 2, max: 5 });
  });
  it("follows a playing run that leaves the view, and leaves a paused one alone", () => {
    const own = { kind: "own" as const, x: { min: 1, max: 2 } };
    expect(keepInView(own, { t: 1.5, reached: 3, status: "playing" })).toBe(own);
    expect(keepInView(own, { t: 2.1, reached: 3, status: "playing" })).toEqual({ kind: "follow", span: 1 });
    expect(keepInView(own, { t: 2.5, reached: 3, status: "paused" })).toEqual({ kind: "own", x: { min: 2, max: 3 } });
  });
  it("shows a ripple close up, and a flat line as flat", () => {
    const r = yRange([2.0, 2.02]);
    expect(r.max - r.min).toBeCloseTo(0.1);
    expect(yRange([0, 5]).min).toBe(0);
    expect(yRange([])).toEqual({ min: 0, max: 5 });
  });
});
