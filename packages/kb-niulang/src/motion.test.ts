/** Motion over a knowledge base, as Qixi serves it (Niulang 0258): set up, run, stored, out of date, undone; agents the same way. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { motionPose } from "@niulang/core";
import { ARM, motionKb } from "./motion-harness.ts";
import { MOTION_TOOLS } from "./motion-tools.ts";

let k: Awaited<ReturnType<typeof motionKb>>;
beforeAll(async () => { k = await motionKb(); }, 120_000);
afterAll(() => k?.close(), 60_000);
const get = () => k.b.call("niulang.motion.get", { item: "swing" });
const set = (p: object) => k.b.call("niulang.motion.set", { item: "swing", ...p } as never);

describe("motion of an assembly", () => {
  it("reads the joint from the mates, and asks for a mass instead of guessing one", async () => {
    const v = await get();
    expect(v.joints.map((j) => j.kind)).toEqual(["turn"]);
    expect(v.joints[0]!.label).toContain("Arm turns on Base");
    expect(v.noMass.map((m) => m.name)).toEqual(["Arm"]); // the base stands still: it needs none
    expect(v.blocked.join(" ")).toContain("no material is set");
    await expect(k.b.call("niulang.motion.run", { item: "swing" })).rejects.toThrow(/no mass for Arm/);
    // Nothing is set up yet: the assembly doesn't say that it is (batch 49).
    expect((await k.b.call("niulang.assembly.get", { item: "swing" })).motion).toBeUndefined();
  });

  it("runs, stores the answer with who ran it, and the arm swings as its own mass says", async () => {
    await k.b.call("niulang.params.set", { item: "arm", material: "aluminium" } as never);
    let v = await set({ gravity: [0, -1, 0], seconds: 1 });
    expect(v.blocked).toEqual([]);
    expect((await k.b.call("niulang.assembly.get", { item: "swing" })).motion).toBe(true);
    expect(v.leftOut.join(" ")).toContain("Friction and damping in the joints aren't given");
    v = await k.moving();
    expect(v.stale).toBeUndefined();
    expect(v.result!.by).toBe("Ben");
    expect(v.result!.energy!.off).toBeLessThan(0.01);
    const file = JSON.parse(readFileSync(join(k.dir, (await where()).replace("motion.json", "derived/motion-swing.json")), "utf8")) as { frames: { count: number } };
    expect(file.frames.count).toBe(51);
    // From level it falls through straight down and up the other side; the design hasn't moved.
    const p = v.result!.tracks.find((t) => t.what === "position")!;
    expect(Math.max(Math.abs(p.min!), Math.abs(p.max!))).toBeGreaterThan(170);
    const { frames } = await k.b.call("niulang.motion.frames", { item: "swing" });
    const asm = await k.b.call("niulang.assembly.get", { item: "swing" }), start = Object.fromEntries(asm.instances.map((i) => [i.id, i.transform]));
    const at = motionPose(frames!, start, 0.1)[k.arm]!;
    expect(Math.abs(at.rotate[2])).toBeGreaterThan(0.01);
    expect(motionPose(frames!, start, 0)[k.arm]!.translate.map((x) => Math.round(x * 1e6) / 1e6)).toEqual(start[k.arm]!.translate.map((x) => Math.round(x * 1e6) / 1e6));
  }, 90_000);
  const where = async () => { const p = readdirSync(join(k.dir, "projects"), { recursive: true, encoding: "utf8" }).find((x) => x.endsWith(join("views", "assembly", "motion.json"))); if (!p) throw new Error("motion.json isn't in a views/assembly folder"); return join("projects", p); };

  it("a motor holds it level: the torque is the arm's weight times its reach", async () => {
    let v = await set({ motor: { joint: "Pin", drive: "angle", value: 0 } }).catch(() => undefined);
    v ??= await set({ motor: { joint: (await get()).joints[0]!.id, drive: "angle", value: 0 } });
    expect(v.setup.motors).toHaveLength(1);
    expect(v.stale).toContain("setup has changed");
    v = await k.moving();
    const m = v.result!.tracks.find((t) => t.what === "motor")!;
    const hole = Math.PI * 4, area = ARM.long * ARM.wide - hole, volume = area * ARM.thick, centre = (ARM.long * ARM.wide * 50 - hole * 10) / area;
    const mass = await k.b.call("niulang.mass.get", { item: "arm" });
    expect(mass.volume).toBeCloseTo(volume, 0);
    expect(Math.abs(m.last) / ((mass.mass! / 1e6) * 9806.65 * (centre - 10) )).toBeCloseTo(1, 3);
  }, 90_000);

  it("a motor's limit and top speed: kept, said, and an angle at once without either is refused", async () => {
    const id = (await get()).setup.motors[0]!.id, text = async () => { const v = await get(); return v.leftOut.join(" "); };
    expect((await set({ change: { id, value: 90 } })).blocked.join(" ")).toMatch(/at 90° at once/);
    let v = await set({ change: { id, limit: 5000 } });
    expect(v.blocked).toEqual([]);
    expect(await text()).toMatch(/How fast the motor on .* turns at most isn't given/);
    v = await set({ change: { id, top: 300 } });
    expect(v.setup.motors[0]).toMatchObject({ value: 90, limit: 5000, top: 300 });
    expect(v.text).toContain("no faster than 300 °/s");
    expect(await text()).not.toContain("How fast the motor");
    await expect(set({ change: { id, drive: "speed", top: 300 } })).rejects.toThrow(/angle only/);
    expect((await set({ change: { id, drive: "speed" } })).setup.motors[0]!.top).toBeUndefined();
    v = await set({ change: { id, drive: "angle", value: 0, limit: null } });
    expect(v.blocked).toEqual([]);
  }, 60_000);

  it("is out of date when the assembly changes, and undo takes the setup back", async () => {
    await k.b.call("niulang.params.set", { item: "arm", material: "steel" } as never);
    expect((await get()).stale).toContain("assembly has changed");
    await k.b.call("niulang.params.set", { item: "arm", material: "aluminium" } as never); // a material isn't on the undo list
    expect((await get()).stale).toBeUndefined();
    await set({ seconds: 2 });
    expect((await get()).setup.seconds).toBe(2);
    await k.b.call("niulang.undo", {} as never);
    expect((await get()).setup.seconds).toBe(1);
  }, 60_000);

  it("limits kept for driving the arm by hand are used, or named when they can't be", async () => {
    const drive = (min: number, max: number) => k.b.call("niulang.drive", { assembly: "swing", instance: k.arm, motion: 0, min, max } as never);
    await drive(0, 90);
    let v = await get();
    const l = v.joints[0]!.limits;
    expect([l?.min, l?.max].map((x) => Math.round(Math.abs(x!))).sort((a, b) => a - b)).toEqual([0, 90]);
    await drive(10, 90);
    v = await get();
    expect(v.joints[0]!.limits).toBeUndefined();
    expect(v.leftOut.join(" ")).toMatch(/drive limits of .* aren't used here/);
  }, 60_000);

  it("an angle mate holds the joint until it is let go; the design keeps it", async () => {
    await k.add({ mate: "angle", title: "Level", a: { instance: k.arm, ref: "Arm side a" }, b: { instance: k.base, ref: "Base side a" }, angle: 0 });
    let v = await get();
    expect(v.holding.map((h) => h.title)).toEqual(["Level"]);
    expect(v.blocked.join(" ")).toContain("nothing can move");
    v = await set({ release: ["Level"] });
    expect(v.joints).toHaveLength(1);
    expect(v.blocked).toEqual([]);
    expect((await k.b.call("niulang.mates.get", { assembly: "swing" })).mates.map((m) => m.title)).toContain("Level");
  }, 60_000);

  it("agents read, set up and run it by their tools", async () => {
    const agent = await k.as({ kind: "agent", id: "chat-1", model: "test-model", provider: "test", onBehalfOf: "Ben" });
    const tool = (n: string, a: object) => MOTION_TOOLS.find((t) => t.name === n)!.run(a as never, ((m: string, p: object) => agent.call(`niulang.${m}` as never, p as never)) as never);
    expect(await tool("niulang_motion", { item: "swing" })).toContain("Motion of Swing");
    const id = (await get()).setup.motors[0]!.id;
    expect(await tool("niulang_motion_setup", { item: "swing", change: { id, drive: "speed", value: 90, limit: 5000 }, seconds: 0.5 })).toContain("speed 90 °/s, at most 5000 N·mm");
    expect(await tool("niulang_motion_run", { item: "swing" })).toMatch(/ends at 90|ends at 89.99|ends at 90.0/);
    expect((await get()).result!.by).not.toBe("Ben");
    agent.close();
  }, 90_000);
});
