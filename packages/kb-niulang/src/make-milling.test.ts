/** "Can it be made?" (batch 44 n1, Niulang 0250) through the session's commands: milling. Every answer is worked out by hand: a clean part has nothing, then one fault each at its own faces. */
import { describe, expect, it } from "vitest";
import { circle, CNC, cut, makeBench, type P, pad, poly, rect, side, through, type V } from "./make-testing.ts";

describe("can it be made: milling", () => {
  const { part, check, only, state, b } = makeBench();
  const block = pad("Block", 0, rect(0, 0, 40, 40), 20);
  /** A pocket with round corners. */
  const round = (x: number, y: number, w: number, h: number, r: number) => {
    const l = (id: string, from: P, to_: P) => ({ id, type: "line", from, to: to_ }), c = (id: string, center: P, from: P, to_: P) => ({ id, type: "arc", center, radius: r, from, to: to_ });
    return [l("a", [x + r, y], [x + w - r, y]), c("b", [x + w - r, y + r], [x + w - r, y], [x + w, y + r]), l("c", [x + w, y + r], [x + w, y + h - r]), c("d", [x + w - r, y + h - r], [x + w, y + h - r], [x + w - r, y + h]),
      l("e", [x + w - r, y + h], [x + r, y + h]), c("f", [x + r, y + h - r], [x + r, y + h], [x, y + h - r]), l("g", [x, y + h - r], [x, y + r]), c("h", [x + r, y + r], [x, y + r], [x + r, y])];
  };

  it("a clean part: a pocket whose corners are just round enough for its depth", async () => {
    // 5 deep: R = 5/10 + 0.5 = 1.
    const { item } = await part([block, cut("Pocket", 20, round(10, 10, 20, 20, 1), 5), through("Hole", 15, circle(20, 20, 3))], "aluminium");
    const r = await check(item, CNC);
    expect(only(r), r.text).toEqual([]);
    expect(state(r)).toEqual({ corner: "ok", "pocket-depth": "ok", reach: "ok", wall: "ok", "hole-diameter": "no-limit", "hole-depth": "no-limit" });
  }, 120_000);

  it("a pocket's sharp corners are one finding, and an open step has none", async () => {
    const { item } = await part([block, cut("Pocket", 20, rect(10, 10, 20, 20), 5)], "aluminium");
    expect(only(await check(item, CNC))).toMatchObject([{ check: "corner", value: 0, limit: 1, depth: 5, count: 4 }]);
    const step = await part([block, cut("Step", 20, rect(-1, -1, 21, 42), 8)], "aluminium");
    expect(only(await check(step.item, CNC))).toEqual([]);
  }, 120_000);

  it("corners too tight for the depth, fixed by the fillet's radius", async () => {
    const { item, id } = await part([block, cut("Pocket", 20, rect(10, 10, 20, 20), 5)], "aluminium");
    const v = await b().call("niulang.body.get", { body: (await b().call("niulang.item.get", { item })).bodies[0]!.body.id });
    const walls = v.features.at(-1)!.refs.filter((x) => /-s\d$/.test(x)).sort();
    expect(walls, v.features.at(-1)!.refs.join(" ")).toHaveLength(4);
    const r = await b().call("niulang.feature.add", { item, feature: { feature: "fillet", title: "Corners", radius: 0.8, edges: walls.map((w, i) => ({ between: [w, walls[(i + 1) % 4]!] })) } as never });
    id.Corners = r.changed[0]!;
    const f = only(await check(item, CNC));
    expect(f.map((x) => [x.check, x.value, x.limit]), JSON.stringify(f)).toEqual(Array(f.length).fill(["corner", 0.8, 1]));
    expect(f.length).toBeGreaterThan(0);
    expect(f[0]!.fix).toMatchObject({ feature: id.Corners, field: "radius", to: 1 });
    await b().call("niulang.feature.edit", { feature: id.Corners, set: { radius: 1 } });
    expect(only(await check(item, CNC))).toEqual([]);
  }, 120_000);

  it("a slot too deep for its width, and one just not", async () => {
    // Open at both ends, 3 wide: 15 deep is 5 times. Only from above: from the ends it is 40 long.
    const ok = await part([block, cut("Slot", 20, rect(18, -1, 3, 42), 15)], "aluminium");
    expect(only(await check(ok.item, CNC))).toEqual([]);
    const { item, id } = await part([block, cut("Slot", 20, rect(18, -1, 3, 42), 18)], "aluminium");
    expect(only(await check(item, CNC))).toMatchObject([{ check: "pocket-depth", value: 6, limit: 5, depth: 18, width: 3, fix: { feature: id.Slot, field: "length", to: 15 } }]);
  }, 120_000);

  it("a pocket's round corners don't make it narrower than its walls are apart", async () => {
    // 10 wide and exactly 5 times as deep, corners R3 (too tight for 50 deep: that is its own finding).
    const { item } = await part([pad("Block", 0, rect(0, 0, 60, 60), 60), cut("Pocket", 60, round(20, 10, 10, 40, 3), 50)], "aluminium");
    const f = only(await check(item, CNC));
    expect([...new Set(f.map((x) => x.check))], JSON.stringify(f)).toEqual(["corner"]);
    expect(f[0]).toMatchObject({ value: 3, limit: 5.5, depth: 50 });
  }, 120_000);

  it("a hole in the side and an undercut, from the sides allowed", async () => {
    const cross = { title: "Side hole", feature: "pocket", type: "through-all", sketch: { title: "Side hole point", plane: { origin: [40, 0, 0] as V, normal: [1, 0, 0] as V, xDir: [0, 1, 0] as V }, elements: circle(20, 10, 4) } };
    const { item } = await part([block, cross], "aluminium");
    expect(only(await check(item, CNC))).toEqual([]);
    const f = only(await check(item, { ...CNC, sides: [[0, 0, 1], [0, 0, -1]] }));
    expect(f).toMatchObject([{ check: "reach", level: "must" }]);
    expect(f[0]!.names.join()).toMatch(/Side hole/);
    // A T-slot along Y, open at both ends: from above and below nobody reaches its two roofs (z = 12) and the walls under them.
    const t = await part([side("Tee", poly([0, 0], [40, 0], [40, 20], [23, 20], [23, 12], [30, 12], [30, 6], [10, 6], [10, 12], [17, 12], [17, 20], [0, 20]))], "aluminium");
    expect(only(await check(t.item, CNC)).filter((x) => x.check === "reach")).toEqual([]);
    const u = only(await check(t.item, { ...CNC, sides: [[0, 0, 1], [0, 0, -1]] })).filter((x) => x.check === "reach");
    expect(u.length, JSON.stringify(u)).toBeGreaterThan(0);
    expect([...new Set(u.flatMap((x) => x.names.map((q) => / s(\d+)$/.exec(q)?.[1] ?? q)))].sort()).toEqual(["4", "5", "6", "7", "8"]); // and the floor beside the slot
  }, 120_000);

  it("a thin wall by what it is made of; without a material that check waits for one", async () => {
    const fin = pad("Fin", 20, rect(10, 5, 1, 30), 4);
    const { item } = await part([block, fin]);
    const r = await check(item, CNC);
    expect(only(r)).toEqual([]);
    expect(state(r).wall).toBe("no-material");
    await b().call("niulang.params.set", { item, material: "aluminium" });
    expect(only(await check(item, CNC))).toEqual([]); // 0.8 for metal
    await b().call("niulang.params.set", { item, material: "pom" });
    expect(only(await check(item, CNC))).toMatchObject([{ check: "wall", value: 1, limit: 1.5 }]);
    await b().call("niulang.params.set", { item, material: "wood" }); // neither
    expect(state(await check(item, CNC)).wall).toBe("no-material");
  }, 120_000);
});

