import { describe, expect, it } from "vitest";
import { nextPart, viewSamples as view } from "./run-view.ts";

declare const performance: { now(): number };
const viewSamples = (...a: Parameters<typeof view>) => view(...a).at;

const N = 200_000, x = Array.from({ length: N }, (_, i) => i * 1e-6), y = x.map((t) => Math.sin(t * 300));
y[123_457] = 9; // a pulse one sample long

describe("the samples a window needs (D0587)", () => {
  it("a pulse of one sample is there at any zoom, and there are never many more than pixels", () => {
    const all = viewSamples(x, y, 1000);
    expect(all.length).toBeLessThanOrEqual(2 * 1001 + 2);
    expect(all).toContain(123_457);
    expect([all[0], all.at(-1)]).toEqual([0, N - 1]);
    expect(all.every((v, i) => !i || v > all[i - 1]!)).toBe(true);
    const ys = all.map((i) => y[i]!);
    expect(Math.min(...ys)).toBe(y.reduce((a, v) => Math.min(a, v)));
  });
  it("zoomed in far enough, every sample of the part is there, and one on each side", () => {
    const some = viewSamples(x, y, 1000, [0.1000005, 0.1010005]), near = some.filter((i) => i > 99_990 && i < 101_010);
    expect(near.filter((i) => i >= 100_000 && i <= 101_001)).toHaveLength(1002);
    expect([view(x, y, 1000, [0.1, 0.101]).all, view(x, y, 1000, [0.1, 0.15]).all, view(x, y, 1000).all, view([1, 2], [1, 2], 10).all]).toEqual([true, false, false, true]);
  });
  it("a part too long for that has its own lowest and highest", () => {
    const some = viewSamples(x, y, 1000, [0.1, 0.15]);
    expect(some).toContain(123_457);
    expect(some.filter((i) => i >= 100_000 && i <= 150_000).length).toBeGreaterThan(1500);
    expect(some.length).toBeLessThan(4100);
  });
  it("log axes, sweeps down, blanks, a flat x and short runs", () => {
    const f = Array.from({ length: 50_000 }, (_, i) => 10 ** (i / 10_000));
    const dec = viewSamples(f, f, 100, undefined, true);
    expect(dec.filter((i) => i < 10_000).length).toBeGreaterThan(30); // a decade is as wide as any other
    const down = [...x].reverse();
    expect(viewSamples(down, y, 1000, [0, 1])).toContain(123_457);
    expect(viewSamples([0, 1, 2], [NaN, 1, 2], 1000)).toEqual([0, 1, 2]);
    expect(viewSamples([], [], 1000)).toEqual([]);
    expect(viewSamples(new Array<number>(50_000).fill(1), y, 100).length).toBeGreaterThan(0);
    const blank = y.map((v, i) => (i > 50_000 && i < 60_000 ? NaN : v));
    expect(viewSamples(x, blank, 1000)).toContain(123_457);
  });
  it("a sweep down has every sample of a part too", () => {
    const down = [...x].reverse(), r = view(down, y, 1000, [0.1, 0.101]);
    expect(r.all).toBe(true);
    expect(r.at.filter((i) => down[i]! >= 0.1 && down[i]! <= 0.101)).toHaveLength(down.filter((v) => v >= 0.1 && v <= 0.101).length);
  });
  it("more is asked for only when the part shown needs it", () => {
    expect(nextPart([0, 1], [0, 1], {})).toBeUndefined();
    expect(nextPart([0.4, 0.5], [0, 1], {})).toEqual([expect.closeTo(0.35), expect.closeTo(0.55)]);
    expect(nextPart([0.4, 0.5], [0, 1], { all: true })).toBeUndefined();
    const range: [number, number] = [0.35, 0.55];
    expect(nextPart([0.45, 0.55], [0, 1], { range })).toBeUndefined(); // panned within it
    expect(nextPart([0.5, 0.6], [0, 1], { range })).toBeDefined(); // out of it
    expect(nextPart([0.44, 0.45], [0, 1], { range })).toBeDefined(); // far closer
    expect(nextPart([0.44, 0.45], [0, 1], { range, all: true })).toBeUndefined();
    const log = nextPart([10, 100], [1, 1e6], {}, true)!;
    expect(log[0]).toBeCloseTo(10 ** 0.5);
    expect(log[1]).toBeCloseTo(10 ** 2.5);
  });
  it("is quick: a million samples", () => {
    const X = Float64Array.from({ length: 1_000_000 }, (_, i) => i), t = performance.now();
    viewSamples(X, X, 2000, [10, 500_000]);
    expect(performance.now() - t).toBeLessThan(500);
  });
});
