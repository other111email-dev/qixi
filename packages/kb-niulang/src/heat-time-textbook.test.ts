/**
 * Heat over time against cases with a known answer, and the small network against CalculiX's own curve (batch 49 item 5),
 * through the session's commands. Needs Gmsh and CalculiX; skipped without them. `STRENGTH_REPORT=1` prints the numbers.
 *
 * Incropera and DeWitt, Fundamentals of Heat and Mass Transfer: a small part in air as one lump, θ = (W/hA)(1 − e^(−t/τ)),
 * τ = ρcV/hA (5.1 to 5.3). A bar kept cold at one end and heated at the other from t = 0, by separation of variables
 * (Carslaw and Jaeger, Conduction of Heat in Solids, 3.8): at the heated end
 * θ = (qL/k) [1 − Σ 8/(π²(2n+1)²) e^(−(2n+1)²π²αt/4L²)].
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { euler, heatTimes, type HeatPlaceTime, networkAt } from "@niulang/core";
import { findPrograms, missingWords } from "./strength-programs.ts";
import { box, compare, outline, strengthKb, type StrengthKb } from "./strength-harness.ts";
import { runHeat } from "./vibration-harness.ts";

const here = !missingWords(await findPrograms());
const K = 167, C = 896, RHO = 2700; // "aluminium", 6061-T6: W/(m·K), J/(kg·K), kg/m³
const say = (l: string) => { if (process.env.STRENGTH_REPORT) process.stdout.write(`${l}\n`); };
type Drive = HeatPlaceTime["drives"][number];
/** How far a network, stepped as CalculiX steps, is from CalculiX's own curve, as a share of its end. */
const atSteps = (d: Drive, times: number[]) => { const g = d.tau.map((tau) => euler(times, tau)); return Math.max(...times.map((_, i) => Math.abs(d.k.reduce((s, k, j) => s + k * g[j]![i]!, 0) - d.curve[i]!))) / Math.abs(d.curve.at(-1)!); };
describe.skipIf(!here)("heat over time against known answers", () => {
  let k: StrengthKb, ends: [number, number];
  beforeAll(async () => {
    k = await strengthKb();
    await k.b.call("niulang.feature.add", { item: "bar", itemTitle: "Bar", feature: { feature: "pad", sketch: outline("Bar", box(100, 10)), length: 4 } });
    await k.b.call("niulang.params.set", { item: "bar", material: "aluminium" });
    ends = [await k.face("bar-body", [0, 5, 2]), await k.face("bar-body", [100, 5, 2])];
  }, 120_000);
  afterAll(() => k?.close());
  const clear = async () => { const { setup: s } = await k.b.call("niulang.heat.get", { item: "bar" }); await k.b.call("niulang.heat.set", { item: "bar", remove: [...s.sources, ...s.fixed, ...s.air].map((x) => x.id) }); };

  it("a small part in air, as one lump", async () => {
    await k.b.call("niulang.heat.set", { item: "bar", source: { watts: 1 }, air: { h: 10, celsius: 20 }, time: {} });
    const v = await runHeat(k, "bar"), A = 2 * (100 * 10 + 100 * 4 + 10 * 4) * 1e-6, tau = (RHO * C * 4e-6) / (10 * A);
    expect(v.result!.notes).toEqual([]);
    expect(compare("Bar with 1 W all through it in still air: s until half way", tau * Math.log(2), v.result!.time!.half!)).toBeLessThan(0.01);
    const p = await k.b.call("niulang.heat.time", { item: "bar", at: [50, 5, 4] }), d = p.drives[0]!;
    const be = euler(p.times, tau);
    // CalculiX's own steps are what its backward Euler makes of one lump: this is what the network's fit rests on.
    const off = Math.max(...be.map((g, i) => Math.abs(d.curve[i]! / d.curve.at(-1)! - g)));
    say(`LUMP | CalculiX's curve against backward Euler of the same steps | at most ${(100 * off).toFixed(4)} % of the rise`);
    say(`LUMP | CalculiX's curve against the exact one | at most ${(100 * Math.max(...p.times.map((t, i) => Math.abs(d.curve[i]! / d.curve.at(-1)! + Math.expm1(-t / tau))))).toFixed(3)} % of the rise`);
    expect(off).toBeLessThan(0.003);
    for (const f of [0.1, 0.5, 1, 2, 4]) expect(compare(`The network, ${f} τ (${(f * tau).toFixed(0)} s): above the air, K`, (1 / (10 * A)) * -Math.expm1(-f), networkAt(d, f * tau)), `${f}`).toBeLessThan(0.01);
    say(`LUMP | network against CalculiX's curve | ${(100 * atSteps(d, p.times)).toFixed(4)} % | ${d.tau.length} terms, ${p.times.length} steps | says of itself: about ${(100 * d.off).toFixed(3)} %`);
  }, 300_000);

  it("a bar cold at one end, heated at the other", async () => {
    await clear();
    await k.b.call("niulang.heat.set", { item: "bar", source: { faces: [ends[1]], watts: 10 }, temperature: { faces: [ends[0]], celsius: 25 } });
    const v = await runHeat(k, "bar");
    expect(v.result!.notes).toEqual([]);
    const L = 0.1, a = K / (RHO * C), full = L / (K * 40e-6);
    const exact = (t: number, x = L) => { let s = 0; for (let n = 0; n < 400; n++) { const m = 2 * n + 1; s += (8 / (Math.PI ** 2 * m * m)) * (-1) ** n * Math.sin((m * Math.PI * x) / (2 * L)) * Math.exp((-m * m * Math.PI ** 2 * a * t) / (4 * L * L)); } return full * (x / L - s); };
    const hot = await k.b.call("niulang.heat.time", { item: "bar", at: [100, 5, 2] }), mid = await k.b.call("niulang.heat.time", { item: "bar", at: [50, 5, 4] });
    for (const [where, p, x] of [["heated end", hot, 0.1], ["half way", mid, 0.05]] as const) {
      const d = p.drives[0]!;
      say(`BAR | ${where}: network against CalculiX's curve | ${(100 * atSteps(d, p.times)).toFixed(4)} % | ${d.tau.length} terms | says of itself: about ${(100 * d.off).toFixed(3)} % | CalculiX's curve against the exact one | at most ${(100 * Math.max(...p.times.map((t, i) => Math.abs(d.curve[i]! - exact(t, x)) / (full * (x / L))))).toFixed(3)} % of the rise`);
      let worst = 0;
      for (const t of p.times) worst = Math.max(worst, Math.abs(networkAt(d, t) - exact(t, x)) / (full * (x / L)));
      say(`BAR | ${where}: network against the exact curve | at most ${(100 * worst).toFixed(3)} % of the rise`);
      expect(worst, where).toBeLessThan(0.01);
      for (const t of [1, 5, 20, 60, 200]) compare(`Bar, ${where}, ${t} s: K per watt`, exact(t, x), networkAt(d, t));
    }
    // On, off and on again, added up in time: what a live run does with it.
    const d = hot.drives[0]!, on = [[0, 30, 1], [60, 90, 1], [90, 200, 0.4]] as const;
    let worst = 0;
    for (let t = 1; t <= 300; t++) {
      let net = 0, ex = 0;
      for (const [p, q, w] of on) { if (t > p) { net += w * networkAt(d, t - p); ex += w * exact(t - p); } if (t > q) { net -= w * networkAt(d, t - q); ex -= w * exact(t - q); } }
      worst = Math.max(worst, Math.abs(net - ex) / full);
    }
    say(`BAR | heat on, off, on and less, 300 s: network against the exact answer | at most ${(100 * worst).toFixed(3)} % of the full rise`);
    expect(worst).toBeLessThan(0.01);
  }, 300_000);

  /** Heated at x = L, held at 0, its sides cooled: K per watt over time. `loses`: hP/ρcA, 1/s. */
  const rod = (L: number, area: number, loses: number) => (t: number, x = L) => { let s = 0; for (let n = 0; n < 2000; n++) { const b = ((2 * n + 1) * Math.PI) / (2 * L), l = (K / (RHO * C)) * b * b + loses; s += ((-1) ** n * Math.sin(b * x) * -Math.expm1(-l * t)) / l; } return (2 * s) / (RHO * C * area * L); };
  const against = (name: string, p: HeatPlaceTime, exact: (t: number) => number) => {
    const d = p.drives.find((x) => x.id !== "rest")!, full = exact(1e9);
    let worst = 0, when = 0, half = 0;
    for (let t = p.times[0]!; t < p.times.at(-1)!; t *= 1.05) { const x = Math.abs(networkAt(d, t) - exact(t)) / full; if (x > worst) { worst = x; when = t; } if (!half && networkAt(d, t) > networkAt(d, 1e9) / 2) half = t; }
    say(`${name} | network against the exact curve | at most ${(100 * worst).toFixed(3)} % of the rise, at ${when.toPrecision(3)} s | says of itself: about ${(100 * d.off).toFixed(3)} % | first step ${p.times[0]!.toPrecision(3)} s, last ${p.times.at(-1)!.toPrecision(3)} s, ${p.times.length} steps`);
    return worst;
  };
  it("a held face with weak air beside it warms as fast as without the air (the review's case)", async () => {
    await k.b.call("niulang.feature.add", { item: "cube", itemTitle: "Cube", feature: { feature: "pad", sketch: outline("Cube", box(20, 20)), length: 20 } });
    await k.b.call("niulang.params.set", { item: "cube", material: "aluminium" });
    const cold = await k.face("cube-body", [0, 10, 10]), hot = await k.face("cube-body", [20, 10, 10]), side = await k.face("cube-body", [10, 0, 10]);
    await k.b.call("niulang.heat.set", { item: "cube", source: { faces: [hot], watts: 10 }, temperature: { faces: [cold], celsius: 25 }, time: {} });
    for (const air of [{ h: 5 }, { h: 8, faces: [side] }]) {
      const { setup } = await k.b.call("niulang.heat.get", { item: "cube" });
      await k.b.call("niulang.heat.set", { item: "cube", remove: setup.air.map((x) => x.id), air: { ...air, celsius: 25 } });
      const v = await runHeat(k, "cube");
      expect(v.result!.notes).toEqual([]);
      const exact = rod(0.02, 4e-4, 0), name = `Cube, held face, air ${air.h} W/(m²·K) on ${air.faces ? "one side" : "every other face"}`;
      expect(compare(`${name}: s until half way`, 1.14, v.result!.time!.half!)).toBeLessThan(0.02);
      expect(against(name, await k.b.call("niulang.heat.time", { item: "cube", at: [20, 10, 10] }), exact)).toBeLessThan(0.01);
    }
  }, 400_000);
  it("a face held at another temperature than the start takes one round of steps, not one after the other", async () => {
    await clear();
    await k.b.call("niulang.heat.set", { item: "bar", source: { faces: [ends[1]], watts: 1 }, temperature: { faces: [ends[0]], celsius: 60 }, time: { start: 25 } });
    const v = await runHeat(k, "bar"), full = heatTimes(1).length;
    expect(v.result!.notes).toEqual([]);
    say(`BAR | held at 60 °C, from 25 °C | ${v.result!.time!.steps} steps`);
    expect(v.result!.time!.steps).toBe(full); // each round more has some 13 steps more
    // Without the watt: 35 K times what a bar held at x = 0 and closed at x = L has gone at x.
    const L = 0.1, a = K / (RHO * C), gone = (t: number, x: number) => { let s = 0; for (let n = 0; n < 3000; n++) { const b = ((2 * n + 1) * Math.PI) / (2 * L); s += (2 / (b * L)) * Math.sin(b * x) * Math.exp(-a * b * b * t); } return 35 * (1 - s); };
    const rest = async (at: number[]) => { const p = await k.b.call("niulang.heat.time", { item: "bar", at: at as [number, number, number] }); return { on: p.on, d: p.drives.find((d) => d.id === "rest")!, times: p.times }; };
    const far = await rest([100, 5, 2]);
    for (const t of [20, 60, 200]) expect(Math.abs(compare(`Bar warming from its held end, closed end, ${t} s: K`, gone(t, L), networkAt(far.d, t))), `${t}`).toBeLessThan(0.01);
    // Near the held face, where the one round of steps is hardest on it.
    const near = await rest([3, 5, 4]);
    let worst = 0;
    for (let t = near.times[0]!; t < near.times.at(-1)!; t *= 1.1) worst = Math.max(worst, Math.abs(networkAt(near.d, t) - gone(t, near.on[0] / 1000)) / 35);
    say(`BAR | ${near.on[0].toFixed(2)} mm from its held end: network against the exact curve | at most ${(100 * worst).toFixed(3)} % | says of itself: about ${(100 * near.d.off).toFixed(3)} %`);
    expect(worst).toBeLessThan(0.02);
  }, 300_000);
  it("a held face and air that matters as much", async () => {
    await clear();
    await k.b.call("niulang.heat.set", { item: "bar", source: { faces: [ends[1]], watts: 10 }, temperature: { faces: [ends[0]], celsius: 25 }, air: { h: 100, celsius: 25 } });
    const v = await runHeat(k, "bar"), exact = rod(0.1, 40e-6, (100 * 0.028) / (RHO * C * 40e-6));
    expect(v.result!.notes).toEqual([]);
    const m = Math.sqrt((100 * 0.028) / (K * 40e-6));
    expect(compare("Bar, held end and 100 W/(m²·K) on its sides: settled, K per watt", Math.tanh(m * 0.1) / (K * 40e-6 * m), exact(1e9))).toBeLessThan(0.002);
    expect(against("Bar, held end and 100 W/(m²·K) on its sides", await k.b.call("niulang.heat.time", { item: "bar", at: [100, 5, 2] }), exact)).toBeLessThan(0.01);
  }, 300_000);
});
