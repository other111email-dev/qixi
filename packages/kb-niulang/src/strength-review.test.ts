/**
 * The review's own hand-worked cases of the strength simulation (batch 44 rnum, Niulang 0251), with other sizes and directions
 * than the builder's: a push across both ways, pressure on a round face, weight on a slant, and a sharp corner whose stress
 * is below the held edge's. Skipped without Gmsh and CalculiX.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findPrograms, missingWords } from "./strength-programs.ts";
import { box, compare, near, outline, type P, strengthKb, type StrengthKb, xy } from "./strength-harness.ts";

const here = !missingWords(await findPrograms());
describe.skipIf(!here)("strength: the review's cases", () => {
  let k: StrengthKb;
  beforeAll(async () => { k = await strengthKb(); }, 120_000);
  afterAll(() => k?.close());
  const part = async (item: string, sketch: object, length: number, material = "aluminium") => {
    await k.b.call("niulang.feature.add", { item, itemTitle: item, feature: { feature: "pad", sketch, length } as never });
    await k.b.call("niulang.params.set", { item, material });
  };

  it("a flat bar pushed across both ways at once: each way by its own stiffness, in the direction pushed", async () => {
    await part("flat", outline("Flat", box(60, 8)), 4);
    await k.b.call("niulang.strength.set", { item: "flat", hold: { faces: [await k.face("flat-body", [0, 4, 2])] }, load: { faces: [await k.face("flat-body", [60, 4, 2])], force: [0, 20, -15] } });
    const v = await k.run("flat"), r = v.result!;
    // PL³/3EI + PL/κAG, E = 68 900, ν = 0.33; across Y the bar is 8 high and 4 wide, across Z the other way round.
    const E = 68_900, G = E / 2.66, kappa = 13.3 / 15.63, L = 60;
    const bend = (f: number, h: number, b: number) => (f * L ** 3) / ((3 * E * b * h ** 3) / 12) + (f * L) / (kappa * b * h * G);
    const tip = await near(k, "flat", [60, 4, 2]);
    expect(compare("Bar 60 × 8 × 4 mm, 20 N along Y: end movement, mm", bend(20, 8, 4), tip.move[1])).toBeLessThan(0.015);
    expect(compare("The same, −15 N along Z, mm", -bend(15, 4, 8), tip.move[2])).toBeLessThan(0.015);
    // Half way, on the edge where both stretch (y = 0, z = 4): 6·20·30/(4·8²) + 6·15·30/(8·4²).
    const mid = await near(k, "flat", [30, 0, 4]), arm = 60 - mid.at[0];
    expect(compare("The same, stress on the edge half way, MPa", (6 * 20 * arm) / 256 + (6 * 15 * arm) / 128, mid.stress)).toBeLessThan(0.03);
    // Only the held edge is left out, and the answer says that the bending nearest to it isn't in the number.
    expect(r.verdict.endless?.kind).toBe("rim");
    expect(v.text).toMatch(/the stress nearer to it is higher, and the safety factor lower/);
    const root = (6 * 20 * 60) / 256 + (6 * 15 * 60) / 128;
    if (process.env.STRENGTH_REPORT) process.stdout.write(`TEXTBOOK | bending at the held end ${root.toFixed(2)} MPa, given ${r.verdict.stress!.toFixed(2)} from ${r.passes.at(-1)!.zone!.toFixed(2)} mm away\n`);
    // 8 % under the bending at the hold itself (the clamp also evens it out nearby): that is why the answer has to say so.
    expect(r.verdict.stress! / root).toBeGreaterThan(0.9);
    expect(r.verdict.stress!).toBeLessThan(root);
  }, 240_000);

  it("a pressure in a half-round groove pushes with the groove's width, and a weight on a slant has all its parts", async () => {
    // 40 × 20 mm with a groove of radius 6 along its top, 25 long.
    const l = (id: string, from: P, to: P) => ({ id, type: "line" as const, from, to });
    await part("groove", { title: "Groove", plane: xy, elements: [l("a", [0, 0], [40, 0]), l("b", [40, 0], [40, 20]), l("c", [40, 20], [26, 20]),
      { id: "d", type: "arc" as const, from: [26, 20] as P, to: [14, 20] as P, center: [20, 20] as P, ccw: false }, l("e", [14, 20], [0, 20]), l("f", [0, 20], [0, 0])] }, 25);
    const { faces } = await k.b.call("niulang.body.faces", { body: "groove-body" });
    await k.b.call("niulang.strength.set", { item: "groove", hold: { faces: [await k.face("groove-body", [20, 0, 12.5])] }, load: { faces: [faces.find((f) => f.surface === "cylinder")!.face], pressure: 2 }, size: 5 });
    const a = (await k.run("groove")).result!;
    expect(a.load[0]).toBeCloseTo(0, 1);
    expect(compare("2 MPa in a groove 12 mm wide, 25 long: its push, N", -2 * 12 * 25, a.load[1])).toBeLessThan(0.002);
    expect(compare("What the hold gives back, N", 600, a.reaction![1])).toBeLessThan(0.002);
    await k.b.call("niulang.strength.set", { item: "groove", remove: ["load-1"], gravity: [3, -4, 0] });
    const w = (await k.run("groove")).result!, weight = 2.7e-6 * (40 * 20 - (Math.PI * 36) / 2) * 25 * 9.80665;
    expect(compare("Weight along (3, −4, 0): X, N", 0.6 * weight, w.load[0])).toBeLessThan(0.002);
    expect(compare("Y, N", -0.8 * weight, w.load[1])).toBeLessThan(0.002);
  }, 240_000);

  it("a sharp corner is named, and no factor given, though the held edge's stress is larger", async () => {
    // A bar 10 wide, 10 high to x = 50 and 9 after it: a small sharp step half way.
    await part("step", outline("Step", [[0, 0], [100, 0], [100, 9], [50, 9], [50, 10], [0, 10]]), 10);
    await k.b.call("niulang.strength.set", { item: "step", hold: { faces: [await k.face("step-body", [0, 5, 5])] }, load: { faces: [await k.face("step-body", [100, 4.5, 5])], force: [0, -100, 0] } });
    const v = await k.run("step"), r = v.result!;
    if (process.env.STRENGTH_REPORT) process.stdout.write(`TEXTBOOK | step: ${JSON.stringify(r.passes.map((p) => [p.peak.near, p.peak.stress, p.corner?.stress, p.away?.stress]))}\n`);
    expect(r.passes[1]!.peak.near).toBe("rim");
    expect(r.verdict.endless).toMatchObject({ kind: "corner", growing: true });
    expect(r.verdict.endless!.at[0]).toBeCloseTo(50, 3);
    expect(r.verdict.endless!.at[1]).toBeCloseTo(9, 3);
    expect(r.verdict.safety).toBeUndefined();
  }, 240_000);
});
