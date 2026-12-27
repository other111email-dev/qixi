/**
 * Natural frequencies against the textbook, through the session's commands (Niulang 0261). Needs Gmsh and CalculiX
 * (FreeCAD brings both); skipped without them. `STRENGTH_REPORT=1` prints the numbers.
 *
 * Beams: Euler and Bernoulli's, f = (βL)² / (2πL²) · √(EI/ρA), βL from Blevins, Formulas for Natural Frequency and Mode
 * Shape (1979), Table 8-1 (also Rao, Mechanical Vibrations, "Transverse Vibration of Beams"). They leave out shear and
 * the turning of the cross-section, so a real beam is a little lower, more so the shorter its waves are.
 * Plates: Leissa, "The free vibration of rectangular plates", J. Sound and Vibration 31 (1973) 257–293, square, ν = 0.3:
 * ω a² √(ρh/D), D = Eh³ / 12(1 − ν²). His are upper bounds for a thin plate.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findPrograms, missingWords } from "./strength-programs.ts";
import { box, compare, outline, strengthKb, type StrengthKb } from "./strength-harness.ts";
import { runVibration } from "./vibration-harness.ts";

const here = !missingWords(await findPrograms());
const E = 200_000, NU = 0.3, RHO = 7.9e-9; // "steel": MPa, tonne/mm³

describe.skipIf(!here)("natural frequencies against the textbook", () => {
  let k: StrengthKb;
  const part = async (item: string, x: number, y: number, z: number) => {
    await k.b.call("niulang.feature.add", { item, itemTitle: item, feature: { feature: "pad", sketch: outline(item, box(x, y)), length: z } });
    await k.b.call("niulang.params.set", { item, material: "steel" });
  };
  beforeAll(async () => { k = await strengthKb(); await part("beam", 200, 10, 5); await part("plate", 100, 100, 2); }, 120_000);
  afterAll(() => k?.close());

  /** Bending of the 200 mm beam, `h` its thickness that way. */
  const beam = (bL: number, h: number) => (bL ** 2 / (2 * Math.PI * 200 ** 2)) * Math.sqrt((E * h * h) / (12 * RHO));
  const plate = (l: number) => (l / (2 * Math.PI * 100 ** 2)) * Math.sqrt((E * 2 ** 2) / (12 * (1 - NU * NU) * RHO));

  it("a beam floating free: the six motions of the whole body left out and named, then its bending", async () => {
    const r = (await runVibration(k, "beam")).result!;
    expect(r.wholeBody).toEqual(["sliding along X", "sliding along Y", "sliding along Z", "turning about X", "turning about Y", "turning about Z"]);
    const hz = r.shapes.map((s) => s.hz);
    expect(hz).toHaveLength(6);
    expect(compare("Free beam 200 × 10 × 5 mm: 1st bending, Hz", beam(4.73004, 5), hz[0]!)).toBeLessThan(0.01);
    expect(compare("The same, 1st bending the other way, Hz", beam(4.73004, 10), hz.reduce((a, b) => (Math.abs(b - beam(4.73004, 10)) < Math.abs(a - beam(4.73004, 10)) ? b : a)))).toBeLessThan(0.03);
    expect(compare("The same, 2nd bending, Hz", beam(7.8532, 5), hz.reduce((a, b) => (Math.abs(b - beam(7.8532, 5)) < Math.abs(a - beam(7.8532, 5)) ? b : a)))).toBeLessThan(0.02);
    expect(r.shapes[0]!.along).toBe("Z"); // bending the thin way
    expect(Math.max(...r.shapes.map((s) => s.changed!))).toBeLessThan(0.02);
  }, 300_000);

  it("a cantilever, held at one end", async () => {
    await k.b.call("niulang.strength.set", { item: "beam", hold: { faces: [await k.face("beam-body", [0, 5, 2.5])] } });
    const v = await runVibration(k, "beam"), r = v.result!, hz = r.shapes.map((s) => s.hz);
    expect(r.wholeBody).toEqual([]);
    expect(compare("Cantilever 200 × 10 × 5 mm: 1st bending, Hz", beam(1.87510, 5), hz[0]!)).toBeLessThan(0.01);
    expect(compare("The same, 1st bending the other way, Hz", beam(1.87510, 10), hz[1]!)).toBeLessThan(0.01);
    expect(compare("The same, 2nd bending, Hz", beam(4.69409, 5), hz[2]!)).toBeLessThan(0.015);
    expect(r.shapes.slice(0, 3).map((s) => s.along)).toEqual(["Z", "Y", "Z"]);
    expect(r.shapes[0]!.at[0]).toBeCloseTo(200, 3); // moves most at the free end, not at the hold
    // The shape: still at the hold, 1 at the tip, half way 0.3395 (Blevins' Table 8-1 mode shape at x/L = 0.5).
    const f = (await k.b.call("niulang.vibration.field", { item: "beam" })).field!;
    const zAt = (x: number) => { let i = 0; for (let j = 0; j < f.position.length / 3; j++) if (Math.abs(f.position[3 * j]! - x) < Math.abs(f.position[3 * i]! - x)) i = j; return [f.position[3 * i]!, f.shapes[0]![3 * i + 2]!] as const; };
    expect(Math.abs(zAt(0)[1])).toBe(0);
    const [x, z] = zAt(100), b = 1.8751 / 200, s = 0.734096;
    const w = (q: number) => Math.cosh(b * q) - Math.cos(b * q) - s * (Math.sinh(b * q) - Math.sin(b * q));
    expect(compare("The same, its 1st shape half way, the tip being 1", w(x) / w(200), z)).toBeLessThan(0.01);
  }, 300_000);

  it("finer meshes come closer", async () => {
    const at: [number, number][] = [];
    for (const size of [20, 8]) {
      await k.b.call("niulang.strength.set", { item: "beam", size });
      for (const p of (await runVibration(k, "beam")).result!.passes) at.push([p.size, p.hz[2]!]);
    }
    await k.b.call("niulang.strength.set", { item: "beam", size: null });
    const best = at.at(-1)![1], off = at.map(([, hz]) => hz / best - 1);
    if (process.env.STRENGTH_REPORT) for (const [i, [size, hz]] of at.entries()) process.stdout.write(`FINER | cantilever, 2nd bending | ${size} mm | ${hz.toFixed(2)} Hz | ${(100 * off[i]!).toFixed(3)} %\n`);
    // From above, each nearer than the one before: what this kind of element promises.
    for (let i = 1; i < off.length; i++) expect(off[i]!).toBeLessThan(off[i - 1]!);
    expect(off[2]!).toBeLessThan(0.005);
  }, 400_000);

  it("a square plate, floating free and held along one side", async () => {
    const free = (await runVibration(k, "plate")).result!.shapes.map((s) => s.hz);
    for (const [i, l] of [13.489, 19.789, 24.432, 35.024, 35.024].entries()) expect(compare(`Free square plate 100 × 100 × 2 mm: ${i + 1}, Hz`, plate(l), free[i]!)).toBeLessThan(0.02);
    await k.b.call("niulang.strength.set", { item: "plate", hold: { faces: [await k.face("plate-body", [0, 50, 1])] } });
    const held = (await runVibration(k, "plate")).result!.shapes.map((s) => s.hz);
    for (const [i, l] of [3.4917, 8.5246, 21.429, 27.331, 31.111].entries()) expect(compare(`Square plate held along one side: ${i + 1}, Hz`, plate(l), held[i]!)).toBeLessThan(0.02);
  }, 400_000);
});
