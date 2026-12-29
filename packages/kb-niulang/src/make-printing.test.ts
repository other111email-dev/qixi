/** "Can it be made?" (batch 44 n1, Niulang 0250) through the session's commands: printing. Every answer is worked out by hand: a clean part has nothing, then one fault each at its own faces. */
import { describe, expect, it } from "vitest";
import { circle, cut, JLC, makeBench, on, pad, plate, poly, PRUSA, rect, side, through } from "./make-testing.ts";

describe("can it be made: printing", () => {
  const { part, check, only, state, b } = makeBench();
  it("a clean part has nothing, and says which checks had no limit", async () => {
    // 5 mm plate, a Ø5 hole through it, a Ø6 boss, a foot whose underside leans exactly 45°.
    const { item } = await part([plate, through("Hole", 5, circle(10, 15, 2.5)), pad("Boss", 5, circle(28, 15, 3), 6)]);
    const r = await check(item, JLC);
    expect(only(r), r.text).toEqual([]);
    expect(state(r)).toEqual({ feature: "no-limit", wall: "ok", pin: "ok", "hole-diameter": "ok", gap: "ok", overhang: "ok" });
    expect(r.text).toMatch(/nothing found in what could be checked/);
    const p = await check(item, PRUSA);
    expect(only(p), p.text).toEqual([]);
    expect(state(p)).toEqual({ feature: "ok", wall: "ok", pin: "no-limit", "hole-diameter": "no-limit", gap: "no-limit", overhang: "ok" });
    expect(p.text).toMatch(/Small holes: not checked, no limit set: the maker's page doesn't say/);
    // Nobody's limits: nothing is judged, and nothing is made up.
    expect(Object.values(state(await check(item, { process: "fdm" })))).toEqual(Array(6).fill("no-limit"));
  }, 120_000);

  it("a thin wall, at its limit and just under it", async () => {
    const at = await part([plate, pad("Rib", 5, rect(10, 5, 1.2, 20), 8)]);
    expect(only(await check(at.item, JLC))).toEqual([]);
    const { item, id } = await part([plate, pad("Rib", 5, rect(10, 5, 1.19, 20), 8)]);
    const f = only(await check(item, JLC));
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ check: "wall", value: 1.19, limit: 1.2, unit: "mm", level: "should" });
    expect(f[0]!.at[0]).toBeGreaterThan(9.99); expect(f[0]!.at[0]).toBeLessThan(11.2);
    expect(f[0]!.names.every((x) => /Rib/.test(x)) && f[0]!.names.length === 2, f[0]!.names.join()).toBe(true);
    expect(f[0]!.fix).toBeUndefined(); // a sketch's width: no feature's number
    void id;
  }, 120_000);

  it("a thin plate's fix is its own length, and it works", async () => {
    const { item, id } = await part([pad("Sheet", 0, rect(0, 0, 20, 20), 0.8)]);
    const f = only(await check(item, JLC));
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ value: 0.8, fix: { feature: id.Sheet, field: "length", from: 0.8, to: 1.2 } });
    await b().call("niulang.feature.edit", { feature: f[0]!.fix!.feature, set: { [f[0]!.fix!.field]: f[0]!.fix!.to } });
    expect(only(await check(item, JLC))).toEqual([]);
  }, 120_000);

  it("a hole close to an edge, and a round tube: exact though they are read as triangles", async () => {
    // Ø10 hole 5.9 from the edge: 0.9 mm left.
    const near = await part([plate, through("Hole", 5, circle(5.9, 15, 5))]);
    const f = only(await check(near.item, JLC));
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ check: "wall", value: 0.9 });
    const tube = await part([pad("Tube", 0, circle(0, 0, 10), 15), through("Bore", 15, circle(0, 0, 9))]);
    expect(only(await check(tube.item, JLC))).toMatchObject([{ check: "wall", value: 1 }]);
    const thick = await part([pad("Tube", 0, circle(0, 0, 10), 15), through("Bore", 15, circle(0, 0, 8.8))]);
    expect(only(await check(thick.item, JLC))).toEqual([]);
  }, 120_000);

  it("thinner than a printed line, a thin pin, a small hole, a narrow gap", async () => {
    const line = await part([plate, pad("Fin", 5, rect(10, 5, 0.4, 20), 4)]);
    expect(only(await check(line.item, PRUSA))).toMatchObject([{ check: "feature", value: 0.4, limit: 0.45, level: "must" }]);
    const pin = await part([plate, pad("Pin", 5, circle(20, 15, 1), 6)]);
    expect(only(await check(pin.item, JLC))).toMatchObject([{ check: "pin", value: 2, limit: 2.5 }]);
    const hole = await part([plate, { title: "Drill", feature: "hole", sketch: on(5, "Drill point", circle(20, 15, 1)), size: "M2", diameter: 2 }]);
    const h = only(await check(hole.item, JLC));
    expect(h).toMatchObject([{ check: "hole-diameter", value: 2, limit: 3, fix: { feature: hole.id.Drill, field: "diameter", to: 3 } }]);
    const gap = await part([plate, cut("Groove", 5, rect(20, -1, 0.8, 32), 2)]);
    expect(only(await check(gap.item, JLC))).toMatchObject([{ check: "gap", value: 0.8, limit: 1 }]);
  }, 120_000);

  it("a tapered pin is measured across its middle, not along a chord beside it", async () => {
    // Turned about Z: Ø3 at the foot, `tip` across at 8 mm. A chord 25° off the middle would read Ø1.25 as 1.13.
    const taper = (tip: number) => ({ title: "Taper", feature: "revolve", axis: { sketchAxis: "v" }, sketch: side("Taper", poly([0, 0], [1.5, 0], [tip / 2, 8], [0, 8])).sketch });
    expect(only(await check((await part([taper(1.25)])).item, JLC))).toEqual([]);
    const f = only(await check((await part([taper(1.1)])).item, JLC));
    expect(f).toMatchObject([{ check: "wall" }]);
    expect(f[0]!.value).toBeGreaterThan(1.09); expect(f[0]!.value).toBeLessThan(1.17);
  }, 120_000);

  it("overhangs by the angle, from the side that is up", async () => {
    // A wedge standing in XZ: its left side leans out by atan(8/8) = 45°, or atan(12/8) = 56.3°.
    const ok = await part([side("Lean", poly([0, 0], [10, 0], [10, 8], [-8, 8]))]);
    expect(only(await check(ok.item, JLC))).toEqual([]);
    const lean = await part([side("Lean", poly([0, 0], [10, 0], [10, 8], [-12, 8]))]);
    const f = only(await check(lean.item, JLC));
    expect(f).toMatchObject([{ check: "overhang", value: 56.3, limit: 45, unit: "deg" }]);
    expect(only(await check(lean.item, { process: "fdm", technology: "prusa-nextruder-0.4" }))).toEqual([]); // 75° there
    expect(only(await check(lean.item, { ...JLC, up: [0, 0, -1] }))).toEqual([]); // on its wide side
    // A plate on a post hangs level all round; upside down it doesn't.
    const table = await part([pad("Post", 0, circle(0, 0, 5), 10), pad("Top", 10, rect(-20, -20, 40, 40), 4)]);
    expect(only(await check(table.item, JLC))).toMatchObject([{ check: "overhang", value: 90 }]);
    expect(only(await check(table.item, { ...JLC, up: [0, 0, -1] }))).toEqual([]);
  }, 120_000);

  it("a round that starts on the bed rests there: judged from where it leaves it, not as hanging level", async () => {
    type Q = [number, number];
    // A 2 mm strip bent up by 90° about (10, 4), R2 inside and R4 outside, as a hat bracket's foot: level at z = 0.
    const l = (id: string, from: Q, to: Q) => ({ id, type: "line", from, to }), c = (id: string, center: Q, from: Q, to: Q, ccw: boolean) => ({ id, type: "arc", center, from, to, ccw });
    const bend = (z: number) => [l("a", [0, z], [10, z]), c("b", [10, z + 4], [10, z], [14, z + 4], true), l("c", [14, z + 4], [14, z + 14]), l("d", [14, z + 14], [12, z + 14]), l("e", [12, z + 14], [12, z + 4]), c("f", [10, z + 4], [12, z + 4], [10, z + 2], false), l("g", [10, z + 2], [0, z + 2]), l("h", [0, z + 2], [0, z])];
    const f = only(await check((await part([side("Foot", bend(0), 20)])).item, JLC));
    // 0.02 mm up (as finely as the shape is read) an R4 leans asin(1 − 0.02 / 4) = 84.3°. Steeper than 45° all the same.
    expect(f, JSON.stringify(f)).toMatchObject([{ check: "overhang", value: 84.3, words: expect.stringMatching(/leans out 84\.3° from vertical where it leaves the bed;/) }]);
    // The same bend held 10 mm up by a block at its end does hang level.
    const up = only(await check((await part([side("Block", poly([-10, 0], [0, 0], [0, 12], [-10, 12]), 20), side("Foot", bend(10), 20)])).item, JLC));
    expect(up.length).toBeGreaterThan(0);
    expect(up.every((x) => x.check === "overhang" && /hangs level over nothing/.test(x.words)), JSON.stringify(up)).toBe(true);
  }, 120_000);

  it("a wall whose rim is rounded is as thick as beside the rounding; a groove with a round bottom likewise", async () => {
    type Q = [number, number];
    const l = (id: string, from: Q, to: Q) => ({ id, type: "line", from, to }), c = (id: string, center: Q, from: Q, to: Q, ccw = true) => ({ id, type: "arc", center, from, to, ccw });
    // 10 mm high, `w` thick, its two upper edges rounded by r (r = w/2: all round).
    const rib = (w: number, r: number) => side("Rib", [l("a", [0, 0], [w, 0]), l("b", [w, 0], [w, 10 - r]), c("c", [w - r, 10 - r], [w, 10 - r], [w - r, 10]), ...(2 * r < w ? [l("d", [w - r, 10], [r, 10])] : []), c("e", [r, 10 - r], [r, 10], [0, 10 - r]), l("f", [0, 10 - r], [0, 0])], 20);
    for (const [w, r] of [[1.2, 0.6], [1.2, 0.5], [1.2, 0.3], [1.25, 0.625]] as const) expect(only(await check((await part([rib(w, r)])).item, JLC)), `${w} mm, R${r}`).toEqual([]);
    // Only one edge, by nearly the whole thickness: 25° round, 1.1 mm of radius is 0.1 mm thinner.
    const one = side("Rib", [l("a", [0, 0], [1.2, 0]), l("b", [1.2, 0], [1.2, 8.9]), c("c", [0.1, 8.9], [1.2, 8.9], [0.1, 10]), l("d", [0.1, 10], [0, 10]), l("f", [0, 10], [0, 0])], 20);
    expect(only(await check((await part([one])).item, JLC))).toEqual([]);
    const thin = only(await check((await part([rib(1.1, 0.5)])).item, JLC));
    expect(thin, JSON.stringify(thin)).toMatchObject([{ check: "wall", value: 1.1 }]);
    // A cup's rim is a ring, neither flat nor round: turned about Z, 1.2 mm of wall.
    const cup = { title: "Cup", feature: "revolve", axis: { sketchAxis: "v" }, sketch: side("Cup", [l("a", [10, 0], [11.2, 0]), l("b", [11.2, 0], [11.2, 9.4]), c("c", [10.6, 9.4], [11.2, 9.4], [10, 9.4]), l("d", [10, 9.4], [10, 0])]).sketch };
    expect(only(await check((await part([cup])).item, JLC))).toEqual([]);
    // Grooves 3 deep in a 6 mm block with a round bottom.
    const groove = (w: number) => side("Block", [l("a", [0, 0], [20, 0]), l("b", [20, 0], [20, 6]), l("c", [20, 6], [10 + w, 6]), l("d", [10 + w, 6], [10 + w, 3 + w / 2]), c("e", [10 + w / 2, 3 + w / 2], [10 + w, 3 + w / 2], [10, 3 + w / 2], false), l("f", [10, 3 + w / 2], [10, 6]), l("g", [10, 6], [0, 6]), l("h", [0, 6], [0, 0])], 20);
    expect(only(await check((await part([groove(1)])).item, JLC))).toEqual([]);
    expect(only(await check((await part([groove(0.9)])).item, JLC))).toMatchObject([{ check: "gap", value: 0.9 }]);
  }, 180_000);

  it("a slot's round end close to an edge is still a thin wall", async () => {
    type Q = [number, number];
    // 4 wide, along X to 0.8 from the plate's end at x = 40, and 1.5 from its side.
    const l = (id: string, from: Q, to: Q) => ({ id, type: "line", from, to }), c = (id: string, center: Q, from: Q, to: Q) => ({ id, type: "arc", center, from, to, ccw: true });
    const slot = [l("a", [20, 1.5], [37.2, 1.5]), c("b", [37.2, 3.5], [37.2, 1.5], [37.2, 5.5]), l("c", [37.2, 5.5], [20, 5.5]), c("d", [20, 3.5], [20, 5.5], [20, 1.5])];
    expect(only(await check((await part([plate, through("Slot", 5, slot)])).item, JLC))).toMatchObject([{ check: "wall", value: 0.8 }]);
  }, 120_000);

  it("Prusa: one line's width or at least two, not between", async () => {
    const wall = async (w: number) => only(await check((await part([plate, pad("Fin", 5, rect(10, 5, w, 20), 4)])).item, PRUSA));
    for (const w of [0.45, 0.9, 1.5]) expect(await wall(w), `${w}`).toEqual([]);
    expect(await wall(0.6)).toMatchObject([{ check: "wall", value: 0.6, limit: 0.9, words: expect.stringMatching(/at least 0\.9 mm or exactly 0\.45 mm/) }]);
  }, 120_000);

  it("a box rounded outside and square inside is thinnest at its corners", async () => {
    type Q = [number, number];
    const l = (id: string, from: Q, to: Q) => ({ id, type: "line", from, to }), c = (id: string, center: Q, from: Q, to: Q) => ({ id, type: "arc", center, from, to, ccw: true });
    const round = (o: number, w: number, r: number) => [l("a", [o + r, o], [o + w - r, o]), c("b", [o + w - r, o + r], [o + w - r, o], [o + w, o + r]), l("c", [o + w, o + r], [o + w, o + w - r]), c("d", [o + w - r, o + w - r], [o + w, o + w - r], [o + w - r, o + w]),
      l("e", [o + w - r, o + w], [o + r, o + w]), c("f", [o + r, o + w - r], [o + r, o + w], [o, o + w - r]), l("g", [o, o + w - r], [o, o + r]), c("h", [o + r, o + r], [o, o + r], [o + r, o])];
    // Walls 1.5, R3 outside. From the inside corner to the round: 3 − 1.5·√2 = 0.879.
    const box = pad("Box", 0, round(0, 30, 3), 12);
    const f = only(await check((await part([box, cut("Inside", 12, rect(1.5, 1.5, 27, 27), 10)])).item, JLC));
    expect(f, JSON.stringify(f)).toMatchObject([{ check: "wall", value: 0.879, count: 4 }]);
    expect(only(await check((await part([box, cut("Inside", 12, round(1.5, 27, 1.5), 10)])).item, JLC))).toEqual([]);
  }, 120_000);

  it("a post's corner close to a wall is a gap", async () => {
    // A square post stood on its corner, 0.6 from a wall at x = 10.
    const near = (g: number) => part([plate, pad("Wall", 5, rect(5, 5, 5, 20), 8), pad("Post", 5, poly([10 + g, 15], [14 + g, 11], [18 + g, 15], [14 + g, 19]), 8)]);
    expect(only(await check((await near(0.6)).item, JLC))).toMatchObject([{ check: "gap", value: 0.6 }]);
    expect(only(await check((await near(1)).item, JLC))).toEqual([]);
  }, 120_000);
});
