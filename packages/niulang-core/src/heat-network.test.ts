/** The small network of a curve (batch 49 item 5), without the programs: made-up curves whose terms are known. */
import { describe, expect, it } from "vitest";
import { heatTimes, parseTimes, settlesIn } from "./heat-fem.ts";
import { euler, leastSquares, networkAt, networkOf } from "./heat-network.ts";

const times = heatTimes(1000);
/** What CalculiX's steps would make of these terms. */
const stepped = (terms: [k: number, tau: number][]) => [...times.map((_, i) => terms.reduce((s, [k, tau]) => s + k * euler(times, tau)[i]!, 0)), terms.reduce((s, [k]) => s + k, 0)];
const exact = (terms: [number, number][], t: number) => terms.reduce((s, [k, tau]) => s + k * (1 - Math.exp(-t / tau)), 0);

describe("a curve as a small network", () => {
  it("times grow, from a hundred thousandth of the end", () => {
    expect(times[0]).toBeCloseTo(0.01, 9);
    expect(times.at(-1)).toBeGreaterThanOrEqual(999);
    expect(times.length).toBeLessThan(60);
  });
  it("terms between its own times, and negative ones where the heat comes late, to a thousandth of the exact curve", () => {
    for (const terms of [[[10, 97]], [[5, 100], [3, 11], [1, 1.3]], [[8, 97], [-4, 11], [1.2, 3.7]]] as [number, number][][]) {
      const y = stepped(terms), n = networkOf(times, y), most = Math.max(...y.map(Math.abs));
      expect(n.off).toBeLessThan(5e-3);
      expect(n.k.reduce((s, x) => s + x, 0)).toBeCloseTo(y.at(-1)!, 9);
      for (const t of [0.5, 3, 20, 100, 400, 5000]) expect(Math.abs(networkAt(n, t) - exact(terms, t)) / most, `${JSON.stringify(terms)} at ${t} s`).toBeLessThan(3e-3);
    }
  });
  it("a curve that isn't one says so; one of nothing has no terms", () => {
    expect(networkOf(times, [...times.map((t) => Math.sin(t)), 0]).off).toBeGreaterThan(0.02);
    expect(networkOf(times, new Array<number>(times.length + 1).fill(0))).toEqual({ tau: [], k: [], off: 0 });
  });
  it("steps too long for it: says how far off it is, though it meets every step", () => {
    // A 20 mm aluminium cube heated on one face and held on the opposite one; first steps of 1.9, 6.1 and 9.7 s, where half the way takes 1.14 s.
    const a = 167 / (2700 * 896), cube = Array.from({ length: 400 }, (_, n): [number, number] => { const l = a * (((2 * n + 1) * Math.PI) / 0.04) ** 2; return [1 / l, 1 / l]; });
    const real = (first: number, share: number) => {
      const t = heatTimes(first / share, share), y = [...t.map((_, i) => cube.reduce((s, [k, tau]) => s + k * euler(t, tau)[i]!, 0)), cube.reduce((s, [k]) => s + k, 0)], n = networkOf(t, y);
      let worst = 0, ends = 0;
      for (let x = first / 100; x < 100; x *= 1.1) worst = Math.max(worst, Math.abs(networkAt(n, x) - exact(cube, x)) / y.at(-1)!);
      t.forEach((_, i) => { ends = Math.max(ends, Math.abs(n.k.reduce((s, k, j) => s + k * euler(t, n.tau[j]!)[i]!, 0) - y[i]!) / y.at(-1)!); });
      return { worst, ends, off: n.off };
    };
    for (const first of [1.9, 6.1, 9.7]) {
      const r = real(first, 1e-4);
      expect(r.ends, `${first}`).toBeLessThan(0.03);
      expect(r.worst, `${first}`).toBeGreaterThan(0.08);
      expect(r.off, `${first}`).toBeGreaterThan(0.9 * r.worst);
    }
    const good = real(2.35e-4, 1e-5);
    expect(good.worst).toBeLessThan(0.002);
    expect(good.off).toBeLessThan(0.003);
  }, 30_000);
  it("a held face and air are side by side: the slow one doesn't make it slower", () => {
    const cube = { conductivity: 167, capacity: 896, density: 2.7, volume: 8000, length: 20 };
    const held = settlesIn({ ...cube, cooling: 0, held: true });
    expect(held).toBeCloseTo(23.5, 0);
    expect(settlesIn({ ...cube, cooling: 5e-6 * 400, held: true })).toBeLessThan(held);
    expect(settlesIn({ ...cube, cooling: 5e-6 * 400, held: false })).toBeGreaterThan(9e4);
  });
  it("least squares", () => {
    const x = leastSquares([[1, 0], [1, 1], [1, 2]], [1, 3, 5]);
    expect(x[0]).toBeCloseTo(1, 12);
    expect(x[1]).toBeCloseTo(2, 12);
  });
  it("reads CalculiX's table, and refuses one that is short", () => {
    const dat = "\n temperatures for set SHOWN and time  0.1000000E+01\n\n         2  3.500000E+00\n         7 -1.000000E-01\n\n temperatures for set SHOWN and time  0.2000000E+01\n\n         2  4.000000E+00\n         7  0.000000E+00\n";
    expect([...parseTimes(dat, [6, 1], 2)].map((v) => Number(v.toFixed(4)))).toEqual([-0.1, 3.5, 0, 4]);
    expect(() => parseTimes(dat, [6, 1], 3)).toThrow(/didn't give/);
    expect(() => parseTimes(dat, [6, 1, 9], 2)).toThrow(/didn't give/);
  });
});
