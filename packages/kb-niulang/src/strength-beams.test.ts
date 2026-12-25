/**
 * The strength simulation against the textbook, through the session's commands (Niulang 0251): beams. Needs Gmsh and
 * CalculiX (FreeCAD brings both); skipped without them. The numbers are in docs/batch-44-reports/n2.md.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findPrograms, missingWords } from "./strength-programs.ts";
import { box, compare, near, outline, strengthKb, type StrengthKb } from "./strength-harness.ts";

const here = !missingWords(await findPrograms());
describe.skipIf(!here)("strength against the textbook: beams", () => {
  let k: StrengthKb;
  beforeAll(async () => {
    k = await strengthKb();
    await k.b.call("niulang.feature.add", { item: "beam", itemTitle: "Beam", feature: { feature: "pad", sketch: outline("Beam", box(100, 10)), length: 10 } });
    await k.b.call("niulang.params.set", { item: "beam", material: "steel" });
  }, 120_000);
  afterAll(() => k?.close());

  it("a cantilever: how far it bends and its stress; the held edge isn't counted", async () => {
    const [root, tip] = [await k.face("beam-body", [0, 5, 5]), await k.face("beam-body", [100, 5, 5])];
    await k.b.call("niulang.strength.set", { item: "beam", hold: { faces: [root] }, load: { faces: [tip], force: [0, 0, -100] }, material: { yield: 250, from: "made up for this test" } });
    const r = (await k.run("beam")).result!;
    // Bending PL³/3EI, and shear PL/κAG with Cowper's κ = 10(1+ν)/(12+11ν) (1966).
    const I = 10 ** 4 / 12, G = 200_000 / 2.6, kappa = 13 / 15.3;
    expect(compare("Cantilever 100 × 10 × 10 mm, 100 N: end movement, mm", (100 * 100 ** 3) / (3 * 200_000 * I) + (100 * 100) / (kappa * 100 * G), r.passes.at(-1)!.move.most)).toBeLessThan(0.01);
    const mid = await near(k, "beam", [50, 5, 10]);
    expect(compare("The same, bending stress half way (6PL/bh²), MPa", (6 * 100 * (100 - mid.at[0])) / 1000, mid.stress)).toBeLessThan(0.02);
    // The direction it was pushed, not another.
    expect((await near(k, "beam", [100, 5, 5])).move[2]).toBeLessThan(-0.19);
    expect(r.verdict.endless).toMatchObject({ kind: "rim", growing: true });
    expect(r.verdict.settled).toBe(true);
    expect(r.verdict.safety!).toBeCloseTo(250 / r.verdict.stress!, 6);
    // At the held edge the largest single element is far above the averaged value; away from it they agree.
    const p = r.passes.at(-1)!;
    expect(p.peak.raw / p.peak.stress).toBeGreaterThan(1.05);
    expect(p.away!.raw / p.away!.stress).toBeLessThan(1.05);
    expect(r.reaction![2]).toBeCloseTo(100, 3);
  }, 180_000);

  it("a pressure, on a face that shares an edge with the held one: MPa, into the part", async () => {
    const top = await k.face("beam-body", [50, 5, 10]);
    await k.b.call("niulang.strength.set", { item: "beam", remove: ["load-1"], load: { faces: [top], pressure: 0.1 } });
    const r = (await k.run("beam")).result!;
    expect(r.load[2]).toBeCloseTo(-100, 6); // 0.1 N/mm² on 1000 mm²
    const w = 0.1 * 10, I = 10 ** 4 / 12;
    // wL⁴/8EI + wL²/2κAG.
    expect(compare("Cantilever, 0.1 MPa on its top: end movement, mm", (w * 100 ** 4) / (8 * 200_000 * I) + (w * 100 ** 2) / ((2 * 13 / 15.3) * 100 * (200_000 / 2.6)), r.passes.at(-1)!.move.most)).toBeLessThan(0.01);
    expect((await near(k, "beam", [100, 5, 5])).move[2]).toBeLessThan(0);
  }, 180_000);

  it("its own weight: hanging from one end, tonnes, newtons and millimetres agree", async () => {
    // Down is +X, away from the held end.
    await k.b.call("niulang.strength.set", { item: "beam", remove: ["load-1"], gravity: [1, 0, 0] });
    const r = (await k.run("beam")).result!;
    const rho = 7.9e-9, g = 9806.65;
    expect(compare("Bar 100 mm long hanging by its end: weight, N", 7.9e-3 * 10 * 9.80665, r.load[0])).toBeLessThan(1e-4);
    expect(compare("The same, stress half way (ρgL/2), MPa", rho * g * 50, (await near(k, "beam", [50, 5, 10])).stress)).toBeLessThan(0.02);
    expect(compare("The same, stretch (ρgL²/2E), mm", (rho * g * 100 ** 2) / 400_000, r.passes.at(-1)!.move.most)).toBeLessThan(0.02);
  }, 180_000);
});
