/** A sensor's source worked out to a value over time (Q0071). */
import { describe, expect, it } from "vitest";
import { curveName, quantityText, readCurve, type Signal, signalAt, signalMoves } from "./sources.ts";

const s = (o: Partial<Signal>): Signal => ({ id: "q", title: "q", t: [0], y: [1], from: "", ...o });

describe("a signal", () => {
  it("is constant, a straight line between its points, and holds or repeats after the last", () => {
    expect(signalAt(s({ y: [21.5] }), 99)).toBe(21.5);
    const ramp = s({ t: [1, 3], y: [10, 20] });
    expect([0, 1, 2, 3, 9].map((t) => signalAt(ramp, t))).toEqual([10, 10, 15, 20, 20]);
    const again = s({ ...ramp, repeat: true });
    expect([0, 2, 4, 6].map((t) => signalAt(again, t))).toEqual([10, 15, 15, 15]);
  });

  it("says when it next moves by as much as asked, never sooner than 1 ms, and never when it doesn't", () => {
    expect(signalMoves(s({}), 5, 0.1)).toBe(Infinity);
    const ramp = s({ t: [1, 3], y: [10, 20] });
    expect(signalMoves(ramp, 0, 0.1)).toBe(1);
    expect(signalMoves(ramp, 1, 0.1)).toBeCloseTo(1.02, 9);
    expect(signalMoves(ramp, 1, 1e-9)).toBeCloseTo(1.001, 9);
    expect(signalMoves(ramp, 3, 0.1)).toBe(Infinity);
    expect(signalMoves(s({ ...ramp, repeat: true }), 7, 0.1)).toBeCloseTo(7.02, 9);
  });
});

describe("a curve's file", () => {
  it("reads seconds and values, with or without titles, in the unit they name", () => {
    expect(readCurve("0,20\n60,85.5\n", "temperature")).toEqual({ t: [0, 60], y: [20, 85.5] });
    expect(readCurve("\uFEFF# from the oven\r\ntime (s);distance (cm)\r\n0;2\r\n1;40\r\n", "distance")).toEqual({ t: [0, 1], y: [20, 400] });
  });
  it("refuses in words what it can't be sure of", () => {
    const no = (text: string, kind: "temperature" | "distance" = "temperature") => expect(() => readCurve(text, kind));
    no("time (min),T (°C)\n0,1").toThrow(/seconds, and this one says min/);
    no("time (s),T (°F)\n0,70").toThrow(/says °F, and a temperature is read in °C/);
    no("0,1\n0,2").toThrow(/line 2: its time isn't after/);
    no("0,1\n1,").toThrow(/line 2 isn't two numbers/);
    no("a,b\n").toThrow(/no points/);
    no("-1,1").toThrow(/before the start/);
  });
  it("distances are said in cm", () => expect([quantityText("distance", 423), quantityText("temperature", -3.25), quantityText("humidity", 40)]).toEqual(["42.3 cm", "-3.3 °C", "40 %"]));
});

describe("a file that isn't what it should be", () => {
  it("has its titles read at once, however long they are", () => {
    const t0 = Date.now();
    for (const title of ["(".repeat(20_000), `(${" ".repeat(20_000)}`, "[ (".repeat(20_000)]) expect(readCurve(`time,${title}\n0,1`, "temperature").y).toEqual([1]);
    expect(Date.now() - t0).toBeLessThan(500);
    expect(() => readCurve(`time (s),T (${"x".repeat(150)})\n0,1`, "temperature")).toThrow(/says x{20}, and/);
    expect(() => readCurve("time (s),T (constructor)\n0,1", "temperature")).toThrow(/says constructor/);
  });
  it("is kept by a name that a folder can hold", () => {
    expect(["été.csv", "LOG.CSV", "my oven run.txt", "日本.csv", ".csv", "../../x.csv"].map(curveName)).toEqual(["ete.csv", "LOG.csv", "my-oven-run.txt", "curve.csv", "curve.csv", "x.csv"]);
  });
  it("is found in quickly at its end, with as many points as there can be", () => {
    const n = 100_000, long: Signal = { id: "q", title: "q", from: "", t: Array.from({ length: n }, (_, i) => i), y: Array.from({ length: n }, (_, i) => i) };
    const t0 = Date.now();
    for (let i = 0; i < 20_000; i++) signalAt(long, n - 1.5);
    expect(signalAt(long, n - 1.5)).toBe(n - 1.5);
    expect(Date.now() - t0).toBeLessThan(500);
  });
});
