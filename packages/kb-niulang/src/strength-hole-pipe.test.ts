/** The strength simulation against the textbook (Niulang 0251): a plate with a hole, and a thick pipe under pressure. Skipped without Gmsh and CalculiX. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findPrograms, missingWords } from "./strength-programs.ts";
import { box, compare, near, outline, type P, strengthKb, type StrengthKb, xy } from "./strength-harness.ts";

const here = !missingWords(await findPrograms());
describe.skipIf(!here)("strength against the textbook: a hole and a pipe", () => {
  let k: StrengthKb;
  beforeAll(async () => { k = await strengthKb(); }, 120_000);
  afterAll(() => k?.close());

  it("a plate with a hole, pulled: the stress beside the hole", async () => {
    await k.b.call("niulang.feature.add", { item: "plate", itemTitle: "Plate", feature: { feature: "pad", sketch: outline("Plate", box(150, 50), [{ c: [75, 25], r: 5 }]), length: 2 } });
    await k.b.call("niulang.params.set", { item: "plate", material: "aluminium" });
    const [a, z] = [await k.face("plate-body", [0, 25, 1]), await k.face("plate-body", [150, 25, 1])];
    await k.b.call("niulang.strength.set", { item: "plate", hold: { faces: [a] }, load: { faces: [z], force: [1000, 0, 0] } });
    const r = (await k.run("plate")).result!;
    // Howland's plate of finite width, by Heywood's fit (Peterson's Stress Concentration Factors, chart 4.1), d/W = 0.2.
    const q = 0.2, kt = 2 + (1 - q) ** 3, net = 1000 / (40 * 2);
    expect(compare("Plate 50 × 2 mm with a 10 mm hole, 1000 N: largest stress, MPa", kt * net, r.verdict.stress!)).toBeLessThan(0.04);
    expect(Math.hypot(r.verdict.at![0] - 75, r.verdict.at![1] - 25)).toBeCloseTo(5, 1);
    expect(Math.abs(r.verdict.at![1] - 25)).toBeGreaterThan(4.5);
    expect(r.verdict).toMatchObject({ settled: true });
    expect(r.verdict.safety).toBeCloseTo(276 / r.verdict.stress!, 6);
    // Far means far: on the pull's axis, 8 radii from a hole, Kirsch still has the stress 4 % under F/A. This is 12.
    expect(compare("The same, far from the hole (F/A), MPa", 10, (await near(k, "plate", [135, 25, 2])).stress)).toBeLessThan(0.02);
  }, 240_000);

  it("a thick pipe under pressure, a quarter of it turned by 20° on sliding faces", async () => {
    const at = (r: number, deg: number): P => [r * Math.cos((deg * Math.PI) / 180), r * Math.sin((deg * Math.PI) / 180)];
    const [a, b, c, d] = [at(10, 20), at(20, 20), at(20, 110), at(10, 110)];
    const sketch = { title: "Quarter", plane: xy, elements: [
      { id: "a", type: "line" as const, from: a, to: b }, { id: "b", type: "arc" as const, from: b, to: c, center: [0, 0] as P, ccw: true },
      { id: "c", type: "line" as const, from: c, to: d }, { id: "d", type: "arc" as const, from: d, to: a, center: [0, 0] as P, ccw: false },
    ] };
    await k.b.call("niulang.feature.add", { item: "pipe", itemTitle: "Pipe", feature: { feature: "pad", sketch, length: 10 } });
    await k.b.call("niulang.params.set", { item: "pipe", material: "steel" });
    const { faces } = await k.b.call("niulang.body.faces", { body: "pipe-body" });
    const flat = faces.filter((f) => f.surface === "plane").map((f) => f.face), bore = faces.find((f) => f.surface === "cylinder" && Math.abs(f.radius! - 10) < 1e-6)!.face;
    expect(flat).toHaveLength(4);
    // Held square to its four flat faces only: the cut faces are planes of symmetry, the ends don't let it lengthen.
    await k.b.call("niulang.strength.set", { item: "pipe", hold: { faces: flat, how: "slide" }, load: { faces: [bore], pressure: 10 } });
    const r = (await k.run("pipe")).result!;
    // Lamé: at the bore σθ = p(b²+a²)/(b²−a²), σr = −p, σz = ν(σθ+σr) with the ends held.
    const [h, rad] = [(10 * 500) / 300, -10], ax = 0.3 * (h + rad);
    const mises = Math.sqrt(((h - rad) ** 2 + (rad - ax) ** 2 + (ax - h) ** 2) / 2);
    expect(compare("Thick pipe, 10 to 20 mm radius, 10 MPa inside: stress at the bore, MPa", mises, r.verdict.stress!)).toBeLessThan(0.03);
    const p = await near(k, "pipe", [...at(10, 65), 5]);
    const out = p.move[0] * Math.cos((65 * Math.PI) / 180) + p.move[1] * Math.sin((65 * Math.PI) / 180);
    expect(compare("The same, how far the bore opens, mm", ((1.3 * 10 * 100) / (200_000 * 300)) * (0.4 * 10 + 400 / 10), out)).toBeLessThan(0.01);
    expect(r.verdict.endless).toBeUndefined();
    expect(r.verdict.noSafety).toMatch(/no yield strength/);
  }, 240_000);
});
