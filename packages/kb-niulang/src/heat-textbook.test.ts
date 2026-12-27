/**
 * Steady heat against the textbook, through the session's commands (Niulang 0261). Needs Gmsh and CalculiX (FreeCAD
 * brings both); skipped without them. `STRENGTH_REPORT=1` prints the numbers.
 *
 * Incropera and DeWitt, Fundamentals of Heat and Mass Transfer: a wall without heat in it, ΔT = qL/kA (3.1); one heated
 * all through and cooled at one side, hottest − surface = q‴L²/2k (3.5); a straight fin with its tip closed,
 * θ/θb = cosh m(L−x) / cosh mL and qf = √(hPkA) θb tanh mL, m = √(hP/kA) (Table 3.4, case B).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { HeatView, Vec3 } from "@niulang/core";
import { findPrograms, missingWords } from "./strength-programs.ts";
import { box, compare, outline, strengthKb, type StrengthKb } from "./strength-harness.ts";
import { runHeat } from "./vibration-harness.ts";

const here = !missingWords(await findPrograms());
const K = 167; // "aluminium", 6061-T6, W/(m·K)
describe.skipIf(!here)("steady heat against the textbook", () => {
  let k: StrengthKb, ends: [number, number], sides: number[];
  beforeAll(async () => {
    k = await strengthKb();
    await k.b.call("niulang.feature.add", { item: "bar", itemTitle: "Bar", feature: { feature: "pad", sketch: outline("Bar", box(100, 10)), length: 4 } });
    await k.b.call("niulang.params.set", { item: "bar", material: "aluminium" });
    ends = [await k.face("bar-body", [0, 5, 2]), await k.face("bar-body", [100, 5, 2])];
    sides = [0, 1, 2, 3, 4, 5].filter((f) => !ends.includes(f));
  }, 120_000);
  afterAll(() => k?.close());
  const clear = async () => { const { setup: s } = await k.b.call("niulang.heat.get", { item: "bar" }); await k.b.call("niulang.heat.set", { item: "bar", remove: [...s.sources, ...s.fixed, ...s.air].map((x) => x.id) }); };
  const at = async (p: Vec3) => {
    const f = (await k.b.call("niulang.heat.field", { item: "bar" })).field!;
    let b = 0, d = Infinity;
    for (let i = 0; i < f.celsius.length; i++) { const x = Math.hypot(...p.map((v, c) => v - f.position[3 * i + c]!)); if (x < d) { d = x; b = i; } }
    return { x: f.position[3 * b]!, t: f.celsius[b]! };
  };
  const flow = (v: HeatView, id: string) => v.result!.flows.find((f) => f.id === id)!.watts;

  it("a bar with heat going through it", async () => {
    await k.b.call("niulang.heat.set", { item: "bar", source: { faces: [ends[1]], watts: 10 } });
    await k.b.call("niulang.heat.set", { item: "bar", temperature: { faces: [ends[0]], celsius: 25 } });
    const v = await runHeat(k, "bar"), r = v.result!, p = r.passes.at(-1)!;
    expect(compare("Bar 100 × 10 × 4 mm, 10 W through it: hot end above cold end, K", (10 * 0.1) / (K * 40e-6), p.hottest.celsius - 25)).toBeLessThan(1e-3);
    expect(p.hottest.at[0]).toBeCloseTo(100, 3);
    expect(p.coldest).toMatchObject({ celsius: 25 });
    expect(compare("The same: heat out at the cold end, W", 10, -flow(v, "temperature-1"))).toBeLessThan(1e-3);
    expect(v.text).toMatch(/thermal resistance/);
    expect(v.text).toMatch(/Heat in: 10 W \(10 W at .*\)\. Heat out: 10 W \(10 W through .*\)\. As they must, they agree/);
  }, 200_000);

  it("a fin cooled by air along its length, its tip closed", async () => {
    await clear();
    await k.b.call("niulang.heat.set", { item: "bar", temperature: { faces: [ends[0]], celsius: 100 } });
    await k.b.call("niulang.heat.set", { item: "bar", air: { faces: sides, h: 100, celsius: 20, from: "made up for this test" } });
    const v = await runHeat(k, "bar");
    const P = 0.028, A = 40e-6, m = Math.sqrt((100 * P) / (K * A)), L = 0.1;
    // The fin's own thickness counts for h·t/k = 0.2 %: the formula leaves it out.
    expect(compare("Fin 100 × 10 × 4 mm, 100 W/(m²·K), base 80 K above the air: tip above the air, K", 80 / Math.cosh(m * L), (await at([100, 5, 2])).t - 20)).toBeLessThan(0.01);
    const mid = await at([50, 5, 4]);
    expect(compare("The same, half way, K", (80 * Math.cosh(m * (L - mid.x / 1000))) / Math.cosh(m * L), mid.t - 20)).toBeLessThan(0.01);
    expect(compare("The same: heat it gives off, W", Math.sqrt(100 * P * K * A) * 80 * Math.tanh(m * L), -flow(v, "air-1"))).toBeLessThan(0.01);
    expect(Math.abs(flow(v, "air-1") + flow(v, "temperature-1"))).toBeLessThan(0.001 * flow(v, "temperature-1"));
  }, 200_000);

  it("heated all through, cooled at one end by air; every other face", async () => {
    await clear();
    await k.b.call("niulang.heat.set", { item: "bar", source: { watts: 5 } });
    await k.b.call("niulang.heat.set", { item: "bar", air: { faces: [ends[0]], h: 5000, celsius: 20 } });
    const v = await runHeat(k, "bar"), p = v.result!.passes.at(-1)!;
    const surface = 20 + 5 / (5000 * 40e-6), q = 5 / 4e-6;
    expect(compare("Bar with 5 W all through it, one end cooled: that end above the air, K", surface - 20, p.coldest.celsius - 20)).toBeLessThan(2e-3);
    expect(compare("The same, hottest above that end (q‴L²/2k), K", (q * 0.01) / (2 * K), p.hottest.celsius - p.coldest.celsius)).toBeLessThan(2e-3);
    // Cooling "every other face": a small part in still air is as warm as its whole surface needs, W / hA.
    await clear();
    await k.b.call("niulang.heat.set", { item: "bar", source: { watts: 1 }, air: { h: 10, celsius: 20 } });
    const w = await runHeat(k, "bar"), area = 2 * (100 * 10 + 100 * 4 + 10 * 4) * 1e-6;
    expect(compare("Bar with 1 W all through it in still air: above the air, K", 1 / (10 * area), w.result!.passes.at(-1)!.hottest.celsius - 20)).toBeLessThan(0.005);
  }, 300_000);

  it("finer meshes come closer, and a mesh too coarse is said: a plastic fin", async () => {
    await clear();
    // A plastic fin: the temperature falls within a few mm, which a coarse mesh can't follow.
    await k.b.call("niulang.heat.set", { item: "bar", temperature: { faces: [ends[0]], celsius: 100 }, air: { faces: sides, h: 100, celsius: 20 }, conductivity: { value: 0.2, from: "made up for this test" } });
    // Every mesh solved, with its own size. Not finer than this: whether a larger mesh fits depends on the memory free.
    const seen = new Map<string, { points: number; into: number }>();
    for (const size of [10, 4, 2.5]) {
      await k.b.call("niulang.strength.set", { item: "bar", size });
      const v = await runHeat(k, "bar"), r = v.result!;
      expect(r.notes).toEqual([]);
      expect(r.passes).toHaveLength(2);
      for (const x of r.passes) seen.set(x.size.toFixed(2), { points: x.points, into: x.into });
      // At the coarsest the finer mesh moves the heat by several percent: the answer says so.
      if (size === 10) expect(v.text).toMatch(/It moved the heat going through by [\d.]+ %: not settled/);
    }
    await k.b.call("niulang.strength.set", { item: "bar", size: null });
    await k.b.call("niulang.heat.set", { item: "bar", conductivity: null });
    const all = [...seen], best = all.at(-1)![1].into, off = all.map(([, x]) => Math.abs(x.into / best - 1));
    if (process.env.STRENGTH_REPORT) for (const [i, [size, x]] of all.entries()) process.stdout.write(`FINER | plastic fin, heat it takes from its base | ${size} mm | ${x.points} points | ${x.into.toPrecision(6)} W | ${(100 * off[i]!).toFixed(3)} %\n`);
    // No formula to hold it against: this fin is too thick for how badly it conducts. Where the held face meets a cooled
    // one the heat is steepest right at the edge, so it comes closer slowly; but every finer mesh does come closer.
    for (let i = 1; i < off.length; i++) expect(off[i]!, all[i]![0]).toBeLessThan(off[i - 1]!);
  }, 400_000);
});
