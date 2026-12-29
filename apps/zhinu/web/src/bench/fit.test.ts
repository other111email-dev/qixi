/** "Fit it to the signal" (Qixi Q0116) against a scope that cuts off and keeps its trigger's level in divisions as the DSO2C10 does. */
import type { LabChanged, LabScopeSettings, LabSharedFrame } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { FIT_STEPS, fitScope, nextFit, steps } from "./fit.ts";

type Set = { scale: number; offset: number; level: number };
/** One square wave on CH1. `most`: its largest V/div. `normal`: no trace while the level is outside the wave. `overdriven`: a far too big wave is cut off at the bottom too, as measured. */
function scope(low: number, high: number, start: Partial<Set>, o: { most?: number; normal?: boolean; overdriven?: boolean; probe?: number; source?: number } = {}) {
  let n = 0;
  const set: Set = { scale: 0.5, offset: 0, level: 2, ...start }, said: string[] = [], levels: number[] = [], ended: boolean[] = [];
  const ctl = { on: true, changedBy: undefined as LabChanged | undefined, refuse: undefined as string | undefined, before: undefined as ((step: number) => void) | undefined, halfway: undefined as ((step: number) => void) | undefined, end: undefined as (() => { changed?: LabChanged }) | undefined };
  const step = (v: number) => Math.round((v / set.scale) * 25) * (set.scale / 25);
  const settings = (): LabScopeSettings => ({ channels: { 1: { enabled: true, probe: o.probe ?? 1, scale: set.scale, offset: set.offset } }, trigger: { source: o.source ?? 1, level: set.level } });
  const frame = async (after: number): Promise<LabSharedFrame> => {
    levels.push(set.level);
    if (o.normal && !(set.level > low && set.level < high)) throw new Error("The scope had no finished trace to give in 15 s. It may be waiting for a trigger.");
    n = Math.max(n, after) + 1;
    const code = Array.from({ length: 4000 }, (_, i) => {
      const up = i % 200 < 100, c = Math.round((((up ? high : low) + set.offset) / set.scale) * 25);
      return o.overdriven && !up && ((high + set.offset) / set.scale) * 25 > 4 * 127 ? -128 : Math.max(-128, Math.min(127, c));
    });
    const volts = (c: number) => (c / 25) * set.scale - set.offset;
    const y = code.map((c) => (c === -128 || c === 127 ? null : volts(c))), missing = y.filter((v) => v === null).length;
    const cut = { low: volts(-128), high: volts(127), sides: code.map((c) => (c === 127 ? "^" : c === -128 ? "_" : ".")).join("") };
    // As it comes over the wire: null where a point is missing.
    const plot = { schemaVersion: 1, title: "", x: { name: "time", unit: "s", values: code.map((_, i) => i * 1e-6) }, traces: [{ name: "CH1", unit: "V", y, ...(missing ? { cut } : {}) }] } as unknown as LabSharedFrame["plot"];
    return { n, at: "", settings: settings(), measured: [missing ? { channel: 1, cutOff: "top" } : { channel: 1, low, high, height: high - low }], ...(missing ? { cut: [{ channel: 1, share: missing / y.length }] } : {}), plot };
  };
  let sets = 0;
  const run = () => fitScope(0, {
    begin: async () => settings(), settings: async () => settings(), frame, on: () => ctl.on, say: (t) => said.push(t),
    end: async () => (ended.push(true), ctl.end?.() ?? {}),
    set: async (s) => {
      sets++;
      ctl.before?.(sets);
      if (ctl.refuse) throw new Error(ctl.refuse);
      if (ctl.changedBy) return { settings: settings(), n, changed: ctl.changedBy };
      const c = s.channels?.[1];
      if (c?.scale) {
        const to = Math.min(o.most ?? 100, c.scale);
        if ((o.source ?? 1) === 1) set.level *= to / set.scale;
        set.scale = to;
      }
      ctl.halfway?.(sets);
      if (c?.offset !== undefined) set.offset = step(c.offset);
      if (s.trigger?.level !== undefined) set.level = step(s.trigger.level);
      return { settings: settings(), n };
    },
  });
  return { set, said, frame, run, ctl, levels, ended };
}
const POWER_UP = { scale: 0.5, offset: -0.34, level: 2.28 };

describe("fit a shared scope to its signal", () => {
  it.each([
    ["as it stood after power-up", 0, 5, POWER_UP],
    ["cut off at both ends", -25, 25, POWER_UP],
    ["all of it above", 11, 12, {}],
    ["all of it below", -40, -39, {}],
    ["from the smallest", 0, 5, { scale: 0.002, level: 0.002 }],
    ["only the bottom", -3, 1, {}],
  ])("%s: nothing is cut off within six steps, and the wave is still tall enough to read", async (_n, low, high, start) => {
    const s = scope(low, high, start);
    expect(await s.run()).toEqual({ fits: true, text: "It fits now." });
    expect(s.said.filter((x) => x.startsWith("Step")).length).toBeLessThanOrEqual(FIT_STEPS);
    expect((await s.frame(0)).cut).toBeUndefined();
    if (high - low > 1) expect((high - low) / s.set.scale).toBeGreaterThan(1);
    expect(s.set.level).toBeGreaterThan(low);
    expect(s.set.level).toBeLessThan(high);
    expect(s.ended).toEqual([true]);
  });

  it.each([false, true])("the trigger: from the power-up settings on a 0.8 to 50 V signal (overdriven: %s) the old level is back, not carried to 91 V", async (overdriven) => {
    const s = scope(0.8, 50, POWER_UP, { overdriven, normal: true });
    expect(await s.run()).toMatchObject({ fits: true });
    expect(Math.abs(s.set.level - 2.28)).toBeLessThanOrEqual(s.set.scale / 50 + 1e-9);
    // In reach at every step, so in normal sweep each trace came.
    for (const l of s.levels) expect(l > 0.8 && l < 50).toBe(true);
  });

  it("the trigger: a level outside the signal goes to its middle; on another channel it is left alone", async () => {
    const s = scope(10, 20, { level: 1 });
    await s.run();
    expect(Math.abs(s.set.level - 15)).toBeLessThanOrEqual(s.set.scale / 25);
    const other = scope(0, 50, { level: 1 }, { source: 2 });
    await other.run();
    expect(other.set.level).toBe(1);
  });

  it("the trigger: when no trace comes, it says why it stops and puts things back", async () => {
    const s = scope(0, 5, { ...POWER_UP, level: 9 }, { normal: true });
    expect(await s.run()).toEqual({ fits: false, text: "Stopped: The scope had no finished trace to give in 15 s. It may be waiting for a trigger." });
    expect(s.ended).toEqual([true]);
  });

  it("a probe that isn't 1x: says to check its switch", async () => {
    expect(await scope(0, 50, POWER_UP, { probe: 10 }).run()).toEqual({ fits: true, text: "It fits now. CH1 is set to a 10x probe on the scope: check the switch on the probe." });
  });

  it("when it doesn't fit, everything is back as it was, and it says so", async () => {
    const s = scope(-2000, 2000, { scale: 50, offset: 0, level: 10 });
    expect(await s.run()).toEqual({ fits: false, text: "It still doesn't fit: CH1 is cut off at 100V/div, and there is no larger V/div to set. The settings are back as they were: CH1 50V/div, position 0V; trigger at 10V." });
    expect(s.set).toEqual({ scale: 50, offset: 0, level: 10 });
    const small = scope(-200, 200, { scale: 5, offset: 0, level: 1 }, { most: 10 });
    expect((await small.run()).text).toMatch(/cut off at 10V\/div, and the scope took no other setting\. The settings are back/);
    expect(small.set).toEqual({ scale: 5, offset: 0, level: 1 });
  });

  it("stopped by whoever pressed it: back as it was", async () => {
    const s = scope(0, 50, POWER_UP);
    s.ctl.before = (n) => void (n === 1 && (s.ctl.on = false));
    expect((await s.run()).text).toMatch(/^Stopped\. The settings are back as they were: CH1 500mV\/div, position -340mV; trigger at 2\.28V\.$/);
    expect(s.set).toEqual({ scale: 0.5, offset: expect.closeTo(-0.34, 6), level: expect.closeTo(2.28, 6) });
  });

  it.each([
    ["nobody touched it: put back", undefined, /^Stopped: No answer\. The settings are back as they were: CH1 500mV\/div, position -340mV; trigger at 2\.28V\.$/, { scale: 0.5 }],
    ["V/div turned on the scope: left", { scale: 5 }, /^Stopped: No answer\. The settings were changed, on the scope itself it seems, and they stay as they are now\. Before Fit it was CH1 500mV\/div, position -340mV; trigger at 2\.28V\.$/, { scale: 5 }],
    ["the position carried along with V/div: put back", { offset: -0.68 }, /The settings are back as they were/, { scale: 0.5, offset: -0.34 }],
    ["position turned on the scope: left", { offset: 1.5 }, /and they stay as they are now/, { scale: 1, offset: 1.5 }],
    ["level turned on the scope: left", { level: 0.4 }, /and they stay as they are now/, { level: 0.4 }],
  ])("a step that broke off halfway, %s", async (_n, knob, words, left) => {
    const s = scope(0, 5, POWER_UP);
    s.ctl.halfway = (n) => {
      if (n !== 1) return;
      if (knob) Object.assign(s.set, knob);
      throw new Error("No answer");
    };
    expect((await s.run()).text).toMatch(words);
    expect(s.set).toMatchObject(left);
    expect(s.ended).toEqual([true]);
  });

  it.each([
    ["named", () => ({ changed: { by: "Gus" } }), "Gus changed the settings"],
    ["not known", () => { throw new Error("This Fit is over."); }, "The settings were changed, by whom isn't known"],
  ])("the hold ran out and somebody else set the scope: %s, never taken for a knob on the scope", async (_n, end, words) => {
    const s = scope(0, 5, POWER_UP);
    s.ctl.end = end;
    s.ctl.before = () => {
      s.set.scale = 5;
      throw new Error("This Fit is over: press Fit it to the signal again.");
    };
    const { text } = await s.run();
    expect(text).toContain(`${words}, and they stay as they are now.`);
    expect(text).not.toMatch(/on the scope itself/);
    expect(s.set.scale).toBe(5);
  });

  it("the trigger's level stays one step of the new V/div inside the end in sight", async () => {
    // 0.03 V above the low end: well inside at 0.5 V/div's steps of 0.02, less than one step of what comes next.
    const s = scope(0, 50, { scale: 0.5, offset: -0.34, level: 0.03 }, { normal: true });
    expect(await s.run()).toMatchObject({ fits: true });
    for (const l of s.levels) expect(l).toBeGreaterThan(0);
  });

  it("not allowed any more: says what it was", async () => {
    const s = scope(0, 500, POWER_UP);
    s.ctl.before = (n) => void (n === 2 && (s.ctl.refuse = "You may not change this scope any more."));
    expect(await s.run()).toEqual({ fits: false, text: "Stopped: You may not change this scope any more. The settings couldn't be put back. Before Fit it was CH1 500mV/div, position -340mV; trigger at 2.28V." });
  });

  it("somebody changed the settings: stops, says who, and leaves theirs", async () => {
    for (const [by, words] of [[{ by: "Lin" }, "Lin changed the settings"], [{ by: "Ben", you: true as const }, "You changed the settings in another window"], [{}, "The settings were changed, on the scope itself it seems"]] as const) {
      const s = scope(0, 500, POWER_UP);
      s.ctl.before = (n) => void (n === 2 && ((s.ctl.changedBy = by), Object.assign(s.set, { scale: 0.1, offset: 0.2 })));
      expect(await s.run()).toEqual({ fits: false, text: `Stopped. ${words}, and they stay as they are now. Before Fit it was CH1 500mV/div, position -340mV; trigger at 2.28V.` });
      expect(s.set).toMatchObject({ scale: 0.1, offset: 0.2 });
    }
  });

  it("nothing to do for a trace that isn't cut off", async () => {
    const s = scope(0, 5, { scale: 1, offset: -2.5 });
    expect(nextFit(await s.frame(0))).toBeUndefined();
    expect(await s.run()).toEqual({ fits: true, text: "Nothing is cut off any more." });
    expect(steps(0.5, 2, 0.7)).toEqual([0.5, 0.7, 1, 2]);
  });
});
