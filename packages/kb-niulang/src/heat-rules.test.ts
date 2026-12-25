/** What steady heat refuses, notices and says (Niulang 0261): nothing filled in, nowhere for the heat to go, out of date, an agent with its own tools, Stop. */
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
    expect((["get", "field", "set", "run"] as const).map((x) => niulangAccess(`niulang.heat.${x}`, {}))).toEqual(["viewer", "viewer", "editor", "editor"]);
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
