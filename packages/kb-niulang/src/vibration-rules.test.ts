/**
 * What the natural frequencies refuse, notice and say (Niulang 0261): no density, out of date, a face that may slide,
 * floating free on request, a speed only when given, Stop, one at a time with strength, an agent with its own tools.
 */
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import type { Actor } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findPrograms, missingWords } from "./strength-programs.ts";
import { niulangAccess } from "./session-addon.ts";
import { box, outline, strengthKb, type StrengthKb } from "./strength-harness.ts";
import { VIBRATION_TOOLS } from "./vibration-tools.ts";
import { runVibration } from "./vibration-harness.ts";

const agent: Actor = { kind: "agent", id: "chat-1", model: "claude-opus-5-6", provider: "anthropic", onBehalfOf: "Ben" };
const here = !missingWords(await findPrograms());
let k: StrengthKb;
const block = async (item: string, material: string | undefined, x = 40, y = 20, z = 10) => {
  await k.b.call("niulang.feature.add", { item, itemTitle: item, feature: { feature: "pad", sketch: outline(item, box(x, y)), length: z } });
  if (material) await k.b.call("niulang.params.set", { item, material });
};
beforeAll(async () => { k = await strengthKb(); }, 120_000);
afterAll(() => k?.close());

describe("natural frequencies: what is refused, and why", () => {
  it("no number without a stiffness and a density", async () => {
    await block("bare", undefined);
    const v = await k.b.call("niulang.vibration.get", { item: "bare" });
    expect(v.blocked).toEqual(["no material is set: set the part's material, or give its stiffness (Young's modulus) and Poisson's ratio"]);
    await expect(k.b.call("niulang.vibration.run", { item: "bare" })).rejects.toThrow(/no material is set/);
    // Stiffness given by hand, still no density.
    await k.b.call("niulang.strength.set", { item: "bare", material: { youngs: 1000, poisson: 0.3, from: "made up for this test" } });
    expect((await k.b.call("niulang.vibration.get", { item: "bare" })).blocked).toEqual(["the density of the material isn't known here: set the part's material or its density"]);
    // A material whose stiffness isn't known.
    await block("petg", "petg");
    expect((await k.b.call("niulang.vibration.get", { item: "petg" })).blocked.join()).toMatch(/stiffness \(Young's modulus\) of PETG isn't known/);
  }, 60_000);

  it("the held faces are the strength simulation's; floating free on request; a speed only when given", async () => {
    await block("held", "steel");
    expect((await k.b.call("niulang.vibration.get", { item: "held" })).free).toBe(true);
    await k.b.call("niulang.strength.set", { item: "held", hold: { faces: [await k.face("held-body", [0, 10, 5])] } });
    let v = await k.b.call("niulang.vibration.get", { item: "held" });
    expect(v).toMatchObject({ free: false, holds: [{ id: "hold-1" }] });
    expect(v.text).not.toMatch(/turns a minute/);
    v = await k.b.call("niulang.vibration.set", { item: "held", free: true, speed: { rpm: 3000, what: " fan " } });
    expect(v.free).toBe(true);
    expect(v.setup.speed).toEqual({ rpm: 3000, what: "fan" });
    expect(v.text).toContain("to compare with: fan, 3000 turns a minute");
    // The strength simulation doesn't notice.
    expect((await k.b.call("niulang.strength.get", { item: "held" })).setup.holds).toHaveLength(1);
    await expect(k.b.call("niulang.vibration.set", { item: "held", speed: { rpm: 0 } })).rejects.toThrow();
    v = await k.b.call("niulang.vibration.set", { item: "held", free: false, speed: null });
    expect(v.free).toBe(false);
    expect(v.setup.speed).toBeUndefined();
  }, 60_000);
});

describe.skipIf(!here)("natural frequencies: runs", () => {
  it("a face that may slide: its three motions are left out and named; an agent does it all; then out of date", async () => {
    await block("slider", "aluminium");
    const a = await k.as(agent), tool = (n: string) => VIBRATION_TOOLS.find((t) => t.name === n)!;
    const call = ((m: string, p: object) => a.call(`niulang.${m}` as never, p as never)) as never;
    await k.b.call("niulang.strength.set", { item: "slider", hold: { faces: [await k.face("slider-body", [20, 10, 0])], how: "slide" } });
    await tool("niulang_vibration_setup").run({ item: "slider", speed: { rpm: 6000 } }, call);
    const text = String(await tool("niulang_vibration_run").run({ item: "slider" }, call));
    expect(text).toMatch(/1: [\d.]+ kHz, moves/);
    expect(text).toContain("the 3 motions of the whole body, sliding along X, sliding along Y, turning about Z");
    expect(text).toMatch(/6000 turns a minute: something out of balance on it pushes 100 Hz, once a turn. Of those worked out it builds up most at frequency 1/);
    expect(text).toMatch(/A finer mesh moved them by at most/);
    const v = await k.b.call("niulang.vibration.get", { item: "slider" });
    expect(v.result!.by).toContain("claude-opus-5-6");
    expect(v.stale).toBeUndefined();
    // A load changes nothing here; another material does.
    await k.b.call("niulang.strength.set", { item: "slider", load: { faces: [await k.face("slider-body", [20, 10, 10])], force: [0, 0, -5] } });
    expect((await k.b.call("niulang.vibration.get", { item: "slider" })).stale).toBeUndefined();
    await k.b.call("niulang.params.set", { item: "slider", material: "steel" });
    const after = await k.b.call("niulang.vibration.get", { item: "slider" });
    expect(after.stale).toMatch(/material/);
    expect(after.text).toContain("OUT OF DATE");
    // Someone who only looks may read it, not set or run it.
    expect((["get", "field", "set", "run"] as const).map((x) => niulangAccess(`niulang.vibration.${x}`, {}))).toEqual(["viewer", "viewer", "editor", "editor"]);
    a.close();
  }, 300_000);

  it("a mesh size larger than the part allows: the finer mesh is the same one, so nothing is called checked", async () => {
    await block("thin", "steel", 60, 20, 4);
    const left = await k.face("thin-body", [0, 10, 2]), right = await k.face("thin-body", [60, 10, 2]);
    await k.b.call("niulang.strength.set", { item: "thin", hold: { faces: [left] }, load: { faces: [right], force: [0, 0, -5] }, size: 60 });
    const same = /The finer one wasn't: .*came out with [\d,]+ points after [\d,]+.*take a smaller mesh size/;
    const v = await runVibration(k, "thin");
    expect(v.result!.passes).toHaveLength(1);
    expect(v.result!.shapes.every((x) => x.changed === undefined)).toBe(true);
    expect(v.text).toMatch(same);
    expect(v.text).not.toMatch(/A finer mesh moved/);
    const s = await k.run("thin");
    expect(s.result!.verdict.changed).toBeUndefined();
    expect(s.result!.verdict.safety).toBeUndefined();
    expect(s.text).toMatch(same);
    expect(s.text).not.toMatch(/A finer mesh moved/);
    // A size that does make a finer one is checked as before.
    await k.b.call("niulang.strength.set", { item: "thin", size: 4 });
    expect((await runVibration(k, "thin")).text).toMatch(/A finer mesh moved them by at most/);
  }, 300_000);

  it("Stop ends it and every program it started; strength waits its turn meanwhile", async () => {
    await block("slow", "steel", 60, 60, 60);
    await k.b.call("niulang.strength.set", { item: "slow", hold: { faces: [await k.face("slow-body", [30, 30, 0])] }, gravity: [0, 0, -1], size: 4 });
    let v = await k.b.call("niulang.vibration.run", { item: "slow" });
    expect(v.job).toMatchObject({ study: "vibration", state: "running" });
    await expect(k.b.call("niulang.strength.run", { item: "slow" })).rejects.toThrow(/A search for natural frequencies is already running \(slow, by Ben/);
    expect((await k.b.call("niulang.strength.get", { item: "slow" })).job).toBeUndefined();
    for (const t0 = Date.now(); !/Solving/.test(v.job?.text ?? "") && Date.now() - t0 < 120_000; ) { await new Promise((ok) => setTimeout(ok, 200)); v = await k.b.call("niulang.vibration.get", { item: "slow" }); }
    expect(v.job!.text).toMatch(/Solving the first mesh/);
    const stop = await k.b.call("niulang.strength.stop", {});
    expect(stop.text).toMatch(/^Stopped the search for natural frequencies of slow/);
    expect((await k.b.call("niulang.vibration.get", { item: "slow" })).job).toMatchObject({ state: "stopped" });
    expect(readdirSync(k.cache).filter((f) => f.startsWith("run-"))).toEqual([]);
    if (process.platform === "linux") {
      await new Promise((ok) => setTimeout(ok, 500));
      const left = execFileSync("ps", ["-eo", "args"], { encoding: "utf8" }).split("\n").filter((l) => l.includes(k.cache));
      expect(left).toEqual([]);
    }
    expect((await runVibration(k, "slider").catch((e: Error) => e.message))).toBeTruthy(); // and another can start
  }, 300_000);
});
