/**
 * A placed part with a joint inside it (batch 47 item 6): a knob (a case and its shaft: one cell, two solids and an assembly
 * of them, Q0067) in a bigger assembly, as Qixi serves it: mates, Drive, limits, clash and Motion. The physics are checked
 * against the same solids placed straight in the assembly in @niulang/engine's motion-inside.test.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { motionPose, type Transform } from "@niulang/core";
import { insideKb } from "./motion-inside-harness.ts";
import { MOTION_TOOLS } from "./motion-tools.ts";

let k: Awaited<ReturnType<typeof insideKb>>;
beforeAll(async () => { k = await insideKb(); }, 180_000);
afterAll(() => k?.close(), 60_000);
const get = (item: string) => k.b.call("niulang.motion.get", { item });
const set = (item: string, p: object) => k.b.call("niulang.motion.set", { item, ...p } as never);
/** Degrees turned about z since `was`. */
const spun = (t: Transform, was: Transform) => { const a = (q: Transform) => 2 * Math.atan2(q.rotate[2], q.rotate[3]); return ((((a(t) - a(was)) * 180) / Math.PI + 540) % 360) - 180; };
const round = (l: { min: number; max: number } | undefined) => l && [l.min, l.max].map((x) => Math.round(x * 100) / 100);

describe("a placed part with a joint inside it", () => {
  it("each knob's shaft is a joint of its own, named in full; the arm goes with the shaft it is mated to", async () => {
    const v = await get("panel"), { one, two, arm } = k.p, { shaft } = k.inKnob;
    expect(v.blocked).toEqual([]);
    expect(v.joints).toHaveLength(2);
    for (const j of v.joints) expect(j.label).toMatch(/^Knob( 2)? › .*Shaft.* turns on Knob( 2)? › .*Case.* \(.*Shaft in its case\)$/);
    expect(new Set(v.joints.map((j) => j.label)).size).toBe(2);
    expect(v.groups.filter((g) => !g.still).map((g) => [...g.parts].sort()).sort()).toEqual([[arm, `${one}/${shaft}`].sort(), [`${two}/${shaft}`]].sort());
  });

  it("limits kept in the knob's own cell hold here, counted from where its shaft stands here", async () => {
    const { one, two } = k.p, { shaft } = k.inKnob, on = (i: string) => ({ assembly: "panel", instance: `${i}/${shaft}` });
    await k.call("drive", { assembly: "knob", instance: shaft, value: 0, min: -135, max: 135 });
    expect((await k.b.call("niulang.drive", { ...on(two), value: 10 })).drive).toMatchObject({ min: -135, max: 135, limits: "given" });
    // The second is left at 30° in the panel: 105° one way, 165° the other. The first and the knob's own cell don't change.
    await k.b.call("niulang.drive", { ...on(two), value: 30, keep: true });
    const { limits } = await k.b.call("niulang.mates.get", { assembly: "panel" });
    expect(round(limits![`free:${one}/${shaft}:0`])).toEqual([-135, 135]);
    expect(round(limits![`free:${two}/${shaft}:0`])).toEqual([-165, 105]);
    const v = await get("panel"), of = (i: string) => { const l = round(v.joints.find((j) => j.part === `${i}/${shaft}` || j.on === `${i}/${shaft}` || j.id.startsWith(`${i}/`))!.limits)!; return l.map(Math.abs).sort((a, b) => a - b); };
    expect(of(one)).toEqual([135, 135]);
    expect(of(two)).toEqual([105, 165]);
    expect(v.leftOut.join(" ")).not.toContain("drive limits");
  });

  it("Drive carries the arm; the sweep sees one knob's shaft hit the other's", async () => {
    const { one, two, arm } = k.p, { shaft } = k.inKnob;
    const start = Object.fromEntries((await k.b.call("niulang.assembly.get", { item: "panel" })).instances.map((i) => [i.id, i.transform]));
    const f = (await k.b.call("niulang.drive", { assembly: "panel", instance: `${one}/${shaft}`, value: 40 })).frames[0]!;
    expect(f.holds).toBe(true);
    expect(Math.abs(spun(f.transforms[arm]!, start[arm]!))).toBeCloseTo(40, 3);
    expect(spun(f.transforms[two]!, start[two]!)).toBeCloseTo(0, 6);
    const r = await k.b.call("niulang.clash.sweep", { assembly: "panel", instance: `${two}/${shaft}`, from: -160, to: 100, count: 27 });
    const hit = r.pairs.filter((p) => p.firstContact !== undefined).map((p) => [p.a, p.b].sort());
    expect(hit).toContainEqual([`${one}/${shaft}`, `${two}/${shaft}`].sort());
  }, 60_000);

  it("Run: two of the same part each follow their own motor, and Play poses their solids", async () => {
    const { one, two, arm, plate } = k.p, { shaft } = k.inKnob;
    const joints = (await get("panel")).joints, of = (i: string) => joints.find((j) => j.id.startsWith(`${i}/`))!.id;
    await set("panel", { seconds: 0.7, motor: { joint: of(one), drive: "angle", value: [[0, 0], [0.5, 60]] } });
    await set("panel", { motor: { joint: of(two), drive: "angle", value: [[0, 0], [0.5, -30]] } });
    const v = await k.moving("panel");
    expect(v.stale).toBeUndefined();
    const { frames } = await k.b.call("niulang.motion.frames", { item: "panel" });
    // As the 3D window has them: with everything inside the knobs.
    const open = await k.b.call("niulang.open", { item: "panel" });
    const start = Object.fromEntries(open.assembly!.instances.map((i) => [i.id, i.transform]));
    const turned = (id: string, t = 0.7) => { const at = motionPose(frames!, start, t); return at[id] ? Math.abs(spun(at[id]!, start[id]!)) : 0; };
    // Where the course stops dead (at 0.5 s) a motor is one step of its speed short: 120°/s × 0.5 ms. After that it is there.
    expect(60 - turned(`${one}/${shaft}`, 0.5)).toBeCloseTo(120 * v.result!.step, 3);
    expect(Math.abs(turned(`${one}/${shaft}`) - 60)).toBeLessThan(0.01);
    expect(Math.abs(turned(arm) - 60)).toBeLessThan(0.01);
    expect(Math.abs(turned(`${two}/${shaft}`) - 30)).toBeLessThan(0.01);
    for (const still of [plate, one, two, `${one}/${k.inKnob.case}`, `${two}/${k.inKnob.case}`]) expect(turned(still)).toBeCloseTo(0, 6);
    const said = await MOTION_TOOLS.find((t) => t.name === "niulang_motion")!.run({ item: "panel" }, ((m: string, p: object) => k.b.call(`niulang.${m}` as never, p as never)) as never);
    expect(said).toMatch(/Knob 2 › /);
    // The knob's own file knows nothing of it.
    expect((await get("knob")).setup.motors).toEqual([]);
  }, 60_000);

  it("a knob on a boom that swings: the case goes with the boom, its shaft swings on it, within its own cell's stops", async () => {
    const { boom, knob } = k.r, { case: kase, shaft } = k.inKnob;
    let v = await set("rig", { gravity: [0, -1, 0], seconds: 1 });
    expect(v.blocked).toEqual([]);
    expect(v.groups.filter((g) => !g.still).map((g) => g.parts)).toEqual([[boom, knob, `${knob}/${kase}`], [`${knob}/${shaft}`]]);
    v = await k.moving("rig");
    const p = v.result!.tracks.filter((t) => t.what === "position");
    expect(p).toHaveLength(2);
    expect(Math.max(Math.abs(p[0]!.min!), Math.abs(p[0]!.max!))).toBeGreaterThan(90);
    // The stops the knob's own cell keeps came along (set above), and a stop takes energy: so no word about kept energy.
    // That it is kept without stops is checked in the engine's test.
    expect(round(v.joints.find((j) => j.id.startsWith(`${knob}/`))!.limits)).toEqual([-135, 135]);
    expect(v.result!.energy).toBeUndefined();
    expect(JSON.stringify(v)).not.toContain("don't trust this run");
  }, 60_000);
});
