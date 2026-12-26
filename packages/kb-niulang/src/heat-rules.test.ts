/** What steady heat refuses, notices and says (Niulang 0261): nothing filled in, nowhere for the heat to go, out of date, an agent with its own tools, Stop. */
import { nextSteps } from "./heat-solve.ts";
import { lookAt } from "./heat-steps.ts";
import { networkAt } from "@niulang/core";
import type { Actor } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HEAT_TOOLS } from "./heat-tools.ts";
import { findPrograms, missingWords } from "./strength-programs.ts";
import { niulangAccess } from "./session-addon.ts";
import { box, outline, strengthKb, type StrengthKb } from "./strength-harness.ts";
import { runHeat } from "./vibration-harness.ts";

const agent: Actor = { kind: "agent", id: "chat-1", model: "claude-opus-5-6", provider: "anthropic", onBehalfOf: "Ben" };
const here = !missingWords(await findPrograms());
let k: StrengthKb;
const block = async (item: string, material: string | undefined, x = 40, y = 20, z = 10) => {
  await k.b.call("niulang.feature.add", { item, itemTitle: item, feature: { feature: "pad", sketch: outline(item, box(x, y)), length: z } });
  if (material) await k.b.call("niulang.params.set", { item, material });
};
const get = (item: string) => k.b.call("niulang.heat.get", { item });
beforeAll(async () => { k = await strengthKb(); }, 120_000);
afterAll(() => k?.close());

describe("steady heat: what is refused, and why", () => {
  it("nothing set, nowhere to go, no conductivity: each said, none filled in", async () => {
    await block("plate", "steel");
    let v = await get("plate");
    expect(v.blocked[0]).toMatch(/^nothing is set: give heat in watts/);
    expect(v.blocked.at(-1)).toMatch(/conducts heat isn't known here: give its thermal conductivity/);
    expect(v.text).toContain("2 to 25 W/(m²·K)");
    const top = await k.face("plate-body", [20, 10, 10]), foot = await k.face("plate-body", [20, 10, 0]);
    v = await k.b.call("niulang.heat.set", { item: "plate", source: { faces: [top], watts: 3 } });
    expect(v.words["heat-1"]!.text).toMatch(/: 3 W of heat$/);
    expect(v.blocked[0]).toMatch(/^nothing takes the heat away, so it would get hotter for ever/);
    await expect(k.b.call("niulang.heat.run", { item: "plate" })).rejects.toThrow(/Can't run yet: nothing takes the heat away/);
    v = await k.b.call("niulang.heat.set", { item: "plate", temperature: { faces: [foot], celsius: 25 }, conductivity: { value: 45, from: "made up for this test" } });
    expect(v.blocked).toEqual([]);
    expect(v.material).toMatchObject({ conductivity: 45, source: "given for this part (made up for this test)" });
    // Heat on a face that is kept at a temperature does nothing; a face cooled twice isn't one thing.
    v = await k.b.call("niulang.heat.set", { item: "plate", source: { faces: [foot], watts: 1 }, air: { faces: [foot], h: 10, celsius: 20 } });
    expect(v.blocked.join()).toMatch(/goes straight out again/);
    expect(v.blocked.join()).toMatch(/given a temperature or air twice/);
    v = await k.b.call("niulang.heat.set", { item: "plate", remove: ["heat-2", "air-1", "heat-1"] });
    expect(v.blocked.join()).toMatch(/^nothing heats it/);
    await expect(k.b.call("niulang.heat.set", { item: "plate", remove: ["heat-9"] })).rejects.toThrow(/no entry "heat-9"/);
    await expect(k.b.call("niulang.heat.set", { item: "plate", source: { watts: -1 } })).rejects.toThrow();
    // How fast it warms up needs more: each missing thing is said, none filled in.
    await expect(k.b.call("niulang.heat.time", { item: "plate" })).rejects.toThrow(/hasn't been run yet/);
    await block("print", "petg");
    v = await k.b.call("niulang.heat.set", { item: "print", source: { watts: 1 }, air: { h: 10, celsius: 20 }, conductivity: { value: 0.2, from: "made up for this test" }, time: {} });
    expect(v.blocked.join()).toMatch(/what it takes to warm PETG isn't known here/);
    v = await k.b.call("niulang.heat.set", { item: "print", capacity: { value: 1200, from: "made up for this test" }, temperature: { faces: [await k.face("print-body", [20, 10, 0])], celsius: 30 } });
    expect(v.blocked).toEqual(["it is cooled by things of different temperatures, so say the temperature the part starts at"]);
    v = await k.b.call("niulang.heat.set", { item: "print", time: { start: 20 } });
    expect(v.blocked).toEqual([]);
    expect(v.text).toMatch(/how it warms up: from 20 °C, .*specific heat 1200 J\/\(kg·K\) \(given for this part \(made up for this test\)\), density 1.27 g\/cm³/);
    // Where an old coefficient was from says nothing about a new one.
    await k.b.call("niulang.heat.set", { item: "plate", air: { h: 10, celsius: 20, from: "a table" } });
    await expect(k.b.call("niulang.heat.set", { item: "plate", change: { id: "air-1", watts: 3 } })).rejects.toThrow(/air-1 has no watts: nothing was changed/);
    v = await k.b.call("niulang.heat.set", { item: "plate", change: { id: "air-1", h: 30 } });
    expect(v.setup.air).toEqual([{ id: "air-1", h: 30, celsius: 20 }]);
  }, 60_000);
});

describe.skipIf(!here)("steady heat: runs", () => {
  it("an agent does it all; then out of date; someone who only looks may read it, not run it", async () => {
    await block("sink", "aluminium");
    const a = await k.as(agent), tool = (n: string) => HEAT_TOOLS.find((t) => t.name === n)!;
    const call = ((m: string, p: object) => a.call(`niulang.${m}` as never, p as never)) as never;
    const top = await k.face("sink-body", [20, 10, 10]);
    await tool("niulang_heat_setup").run({ item: "sink", source: { faces: [top], watts: 2 }, air: { h: 20, celsius: 25, from: "made up for this test" } }, call);
    const text = String(await tool("niulang_heat_run").run({ item: "sink" }, call));
    expect(text).toMatch(/Hottest: [\d.]+ °C at/);
    expect(text).toMatch(/Heat in: 2 W \(2 W at .*\)\. Heat out: 2 W \(2 W to the air at every other face\)/);
    expect((await get("sink")).result!.by).toContain("claude-opus-5-6");
    expect((await get("sink")).stale).toBeUndefined();
    await k.b.call("niulang.heat.set", { item: "sink", change: { id: "heat-1", watts: 4 } });
    expect((await get("sink")).text).toContain("OUT OF DATE");
    // Someone who only looks may read it, not set or run it.
    expect((["get", "field", "time", "set", "run"] as const).map((x) => niulangAccess(`niulang.heat.${x}`, {}))).toEqual(["viewer", "viewer", "viewer", "editor", "editor"]);
    a.close();
  }, 300_000);

  it("every other face: not the heated one, nor one kept at a temperature", async () => {
    await block("other", "aluminium"); // 40 × 20 × 10 mm: 2800 mm² round, its top and its foot 800 each
    const top = await k.face("other-body", [20, 10, 10]), foot = await k.face("other-body", [20, 10, 0]);
    await k.b.call("niulang.heat.set", { item: "other", source: { faces: [top], watts: 2 }, air: { h: 20, celsius: 25, from: "made up for this test" } });
    const v = await runHeat(k, "other");
    const hot = (mm2: number) => 25 + 2 / (20 * mm2 * 1e-6); // aluminium this small is nearly one temperature
    expect(Math.abs(v.result!.passes.at(-1)!.coldest.celsius - hot(2000))).toBeLessThan(1);
    // Named, the heated face is cooled as well.
    await k.b.call("niulang.heat.set", { item: "other", air: { faces: [top], h: 20, celsius: 25 } });
    expect(Math.abs((await runHeat(k, "other")).result!.passes.at(-1)!.coldest.celsius - hot(2800))).toBeLessThan(1);
    await k.b.call("niulang.heat.set", { item: "other", remove: ["heat-1", "air-2"], temperature: { faces: [foot], celsius: 75 } });
    const w = await runHeat(k, "other"), gone = -w.result!.flows.find((f) => f.id === "air-1")!.watts;
    expect(gone / (20 * 2000e-6 * 50)).toBeGreaterThan(0.98);
    expect(gone / (20 * 2000e-6 * 50)).toBeLessThan(1.001);
  }, 300_000);

  it("over time: a part going from its own start to what cools it, with no heat of its own; without it nothing gets old", async () => {
    await block("warm", "aluminium");
    await k.b.call("niulang.heat.set", { item: "warm", source: { watts: 2 }, air: { h: 50, celsius: 20, from: "made up for this test" } });
    await runHeat(k, "warm");
    await expect(k.b.call("niulang.heat.time", { item: "warm" })).rejects.toThrow(/only of the settled end: ask for how it warms up too/);
    await k.b.call("niulang.heat.set", { item: "warm", time: { start: 80 } });
    expect((await get("warm")).stale).toMatch(/what heats or cools it/);
    const v = await runHeat(k, "warm"), p = await k.b.call("niulang.heat.time", { item: "warm" });
    expect(p.start).toBe(80);
    expect(p.drives.map((d) => d.id)).toEqual(["heat-1", "rest"]);
    // One lump: from 80 to 20 on its own, and 2 W / hA more. 2800 mm², 8000 mm³.
    const hA = 50 * 2800e-6, tau = (2700 * 896 * 8e-6) / hA, at = (t: number) => p.start + p.drives.reduce((s, d) => s + d.watts * networkAt(d, t), 0);
    for (const f of [0.3, 1, 3]) expect(Math.abs(at(f * tau) - (20 + 60 * Math.exp(-f) + (2 / hA) * (1 - Math.exp(-f))))).toBeLessThan(0.3);
    expect(Math.abs(p.settled - v.result!.passes.at(-1)!.hottest.celsius)).toBeLessThan(0.1);
    const a = await k.as(agent), text = String(await HEAT_TOOLS[0]!.run({ item: "warm", at: [20, 10, 10] }, ((m: string, q: object) => a.call(`niulang.${m}` as never, q as never)) as never));
    expect(text).toMatch(/heat-1 \(all through the body\): K for each watt: [\d.e-]+ after/);
    expect(text).toMatch(/an estimated [\d.e-]+ % off at their worst moment; it may be somewhat more, and the mesh's own error comes on top\.$/);
    a.close();
  }, 300_000);

  it("over time with every face kept at a temperature: the surface can't warm up, said at once, and the settled answer stands", async () => {
    await block("shell", "aluminium");
    const at = [[20, 10, 0], [20, 10, 10], [0, 10, 5], [40, 10, 5], [20, 0, 5], [20, 20, 5]] as [number, number, number][], faces = await Promise.all(at.map((p) => k.face("shell-body", p)));
    await k.b.call("niulang.heat.set", { item: "shell", source: { watts: 50 }, temperature: { faces, celsius: 25 }, time: {} });
    const v = await runHeat(k, "shell");
    expect(v.result!.time).toBeUndefined();
    expect(v.result!.notes.join("\n")).toMatch(/How it warms up wasn't worked out: every face is kept at a temperature, so the surface can't warm up; only the inside does, and that isn't shown\. The settled temperatures don't need it\./);
    expect(v.result!.passes.at(-1)!.hottest.celsius).toBeGreaterThan(25);
    await expect(k.b.call("niulang.heat.time", { item: "shell" })).rejects.toThrow(/couldn't be worked out; its result says why/);
  }, 300_000);

  it("a mesh size larger than the part allows: the finer mesh is the same one, and that is said first", async () => {
    await block("coarse", "aluminium", 60, 20, 4);
    await k.b.call("niulang.strength.set", { item: "coarse", size: 60 });
    await k.b.call("niulang.heat.set", { item: "coarse", source: { watts: 2 }, temperature: { faces: [await k.face("coarse-body", [0, 10, 2])], celsius: 25 } });
    const v = await runHeat(k, "coarse");
    expect(v.result!.passes).toHaveLength(1);
    expect(v.text).toMatch(/Only one mesh was solved\. The finer one wasn't: .*came out with [\d,]+ points after [\d,]+.*take a smaller mesh size.*\nHottest/);
    expect(v.text).not.toMatch(/A finer mesh moved/);
  }, 300_000);

  it("two faces that meet, kept at different temperatures: refused in words; Stop", async () => {
    await block("edge", "aluminium", 60, 60, 60);
    await k.b.call("niulang.heat.set", { item: "edge", temperature: { faces: [await k.face("edge-body", [30, 30, 0])], celsius: 20 } });
    await k.b.call("niulang.heat.set", { item: "edge", temperature: { faces: [await k.face("edge-body", [0, 30, 30])], celsius: 80 } });
    await expect(runHeat(k, "edge")).rejects.toThrow(/two faces that meet at an edge are kept at different temperatures/);
    await k.b.call("niulang.heat.set", { item: "edge", remove: ["temperature-2"], source: { watts: 5 } });
    const v = await k.b.call("niulang.heat.run", { item: "edge" });
    expect(v.job).toMatchObject({ study: "heat", state: "running" });
    expect((await k.b.call("niulang.strength.stop", {})).text).toMatch(/^Stopped the heat simulation of edge/);
    expect((await get("edge")).job).toMatchObject({ state: "stopped" });
  }, 300_000);
});

it("how it warms up is worked out again with steps that suit it (batch 49 item 5)", () => {
  const at = { last: 1000, first: 1e-5 }, good = { short: 0.001, settled: 500, early: 0.01 };
  expect(nextSteps(at, good)).toBeUndefined();
  expect(nextSteps(at, { ...good, short: 0.2 })).toEqual({ last: 5000, first: 1e-5 });
  expect(nextSteps(at, { ...good, settled: 2 })).toEqual({ last: 4, first: 1e-5 });
  expect(nextSteps(at, { ...good, early: 0.3 })).toEqual({ last: 1000, first: expect.closeTo(1e-6, 12) });
  expect(nextSteps({ last: 1000, first: 1e-8 }, { ...good, early: 0.3 })).toBeUndefined();
});

it("a held face that jumps is no reason for shorter steps, nor are the points right beside it; the part having moved is", () => {
  // Twenty-one points: the first held at 35 K more than the start, the next right beside it.
  const row = (beside: number, rest: number) => [35, beside, ...Array<number>(19).fill(rest)], end = row(35, 35), held = (i: number) => i === 0;
  expect(lookAt([...row(17, 0.1), ...row(30, 20), ...row(35, 34.9), ...end], 3, 21, held)).toEqual({ short: expect.closeTo(0.1 / 35, 9), early: expect.closeTo(0.1 / 35, 9), settled: 2 });
  expect(lookAt([...row(33, 14), ...end], 1, 21, held).early).toBeCloseTo(0.4, 9);
  // Nothing jumps: one quick point is enough, as a small spot heated on a large part.
  expect(lookAt([0, 17, ...Array<number>(19).fill(0), 0, 35, ...Array<number>(19).fill(1)], 1, 21, held).early).toBeCloseTo(17 / 35, 9);
  expect(lookAt([0, 0, 0, 0], 1, 2, () => false)).toEqual({ short: 0, early: 0, settled: 0 });
});
