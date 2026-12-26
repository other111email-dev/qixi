/**
 * The snap fit's beam formula against the strength simulation (batch 44 n3, Niulang 0252): a slender clip on a block,
 * its hook pushed back. Compared half way along, where a beam's strain is half its largest: the corner at the foot is
 * sharp, so there the simulation has no settled value. `STRENGTH_REPORT=1` prints the numbers.
 */
import { snapStrain, type Vec3 } from "@niulang/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { box, compare, near, outline, strengthKb, type StrengthKb } from "./strength-harness.ts";
import { findPrograms, missingWords } from "./strength-programs.ts";

const here = !missingWords(await findPrograms());
describe.skipIf(!here)("a slender clip against the simulation", () => {
  let k: StrengthKb;
  beforeAll(async () => { k = await strengthKb(); }, 120_000);
  afterAll(() => k?.close());

  it("the strain agrees within a few per cent", async () => {
    const L = 30, t = 1.5, item = "clip";
    // The part the clip stands on (top at z = 0, the clip going up) and a wall beside it at x = 0, facing +x.
    const at = (z: number, pts: [number, number][]) => ({ ...outline("Outline", pts), plane: { origin: [0, 0, z] as Vec3, normal: [0, 0, 1] as Vec3, xDir: [1, 0, 0] as Vec3 } });
    const add = (feature: object, more: object = {}) => k.b.call("niulang.feature.add", { item, itemTitle: "Clip", feature: feature as never, ...more });
    const base = await add({ feature: "pad", sketch: at(-10, [[-8, 0], [12, 0], [12, 20], [-8, 20]]), length: 10 });
    const wall = await add({ feature: "pad", sketch: at(0, [[-8, 0], [0, 0], [0, 20], [-8, 20]]), length: 40 }, { newBody: true });
    const refs = (await k.b.call("niulang.item.get", { item })).bodies;
    const flat = (body: string, n: Vec3, o: Vec3) => refs.find((x) => x.body.id === body)!.refs.find((r) => r.geometry.type === "plane" && r.geometry.normal.every((x, i) => Math.abs(x - n[i]!) < 1e-6) && Math.abs(r.geometry.origin.reduce((s, x, i) => s + (x - o[i]!) * n[i]!, 0)) < 1e-6)!.id;
    const n = { length: L, thickness: t, width: 6, hook: 1.2, gap: 0.2, leadIn: 45, along: 10 };
    await add({ feature: "snap-clip", face: flat(base.body.id, [0, 0, 1], [0, 0, 0]), wall: flat(wall.body.id, [1, 0, 0], [0, 0, 0]), ...n });
    // Its own part, as the simulation takes one body: the same clip on the same block (the clip's STEP is what is meshed).
    const clip = await k.b.call("niulang.step.import", { file: "clip.step", title: "Clip alone", item: "clip-alone", data: Buffer.from(await stepOf(k, base.body.id)).toString("base64") } as never);
    await k.b.call("niulang.params.set", { item: "clip-alone", material: "pc" });
    const hold = await k.face(clip.body, [2, 10, -10]);
    // Pushed back at the ledge: a force on the ledge's face, away from the wall.
    const ledge = await k.face(clip.body, [-0.4, 10, L]);
    await k.b.call("niulang.strength.set", { item: "clip-alone", hold: { faces: [hold] } });
    await k.b.call("niulang.strength.set", { item: "clip-alone", load: { faces: [ledge], force: [1, 0, 0] } });
    const r = (await k.run("clip-alone")).result!;
    expect(r).toBeTruthy();
    const end = Math.abs((await near(k, "clip-alone", [0.2 + t, 10, L])).move[0]);
    const back = await near(k, "clip-alone", [0.2 + t, 10, L / 2]), front = await near(k, "clip-alone", [0.2, 10, L / 2]);
    // Largest strain from the simulation: at mid-length, scaled to the foot (a beam's falls in a straight line to the load).
    const foot = [back, front].map((p) => (p.stress / 2200) * (L / (L - p.at[2])));
    const simulated = (foot[0]! + foot[1]!) / 2;
    // The formula for the same bend.
    const formula = snapStrain({ length: L, thickness: t, hook: end + 0.2, gap: 0.2 });
    expect(compare(`Snap clip ${L} × 6 × ${t} mm, bent ${end.toPrecision(3)} mm by 1 N: strain at the foot, by the formula and simulated`, formula, simulated)).toBeLessThan(0.05);
  }, 300_000);
});

async function stepOf(k: StrengthKb, body: string): Promise<Uint8Array> {
  const { readFileSync } = await import("node:fs"), { join } = await import("node:path");
  return new Uint8Array(readFileSync(join(k.dir, (await k.b.call("niulang.body.get", { body })).step)));
}
