/** An assembly in a world through the commands an agent has too (Niulang 0270): made, run, driven, drawn. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type ArmsOrder, openArms } from "@niulang/engine";
import { makeHandlers, servoArmsOf } from "./handlers.ts";
import { driveOver, motionHandlers } from "./motion.ts";
import { MOTION_TOOLS } from "./motion-tools.ts";
import { worldKb } from "./motion-world-harness.ts";

let k: Awaited<ReturnType<typeof worldKb>>;
beforeAll(async () => { k = await worldKb(); }, 120_000);
afterAll(async () => { await k.close(); });
const setup = (item: string) => Object.values(JSON.parse(readFileSync(join(k.dir, "projects", item, `${item}.cell`, "views/assembly/motion.json"), "utf8")) as Record<string, Record<string, unknown>>)[0]!;

describe("a world made of parts", () => {
  it("is an ordinary assembly: one call for each thing, and its own Motion says what stands still, weighs and rubs", async () => {
    const v = await k.b.call("niulang.assembly.get", { item: "yard" });
    expect(v.instances.map((i) => i.alias)).toEqual(["Ramp", "Loose box", "Wall"]);
    expect(setup("yard")).toMatchObject({ schemaVersion: 2, floor: { height: 0, friction: 0.8, from: "chosen for this test" }, masses: [{ grams: 50 }], held: [expect.any(String), expect.any(String)] });
    expect(setup("yard").world).toBeUndefined();
    await expect(k.b.call("niulang.assembly.shape", { assembly: "yard", shape: { type: "box", size: [0, 1, 1] } } as never)).rejects.toThrow(/above 0/);
    await expect(k.b.call("niulang.assembly.shape", { assembly: "nowhere", shape: { type: "box", size: [1, 1, 1] } } as never)).rejects.toThrow(/nowhere/);
  });
  it("is moved in by naming it, and says what is missing in words", async () => {
    let v = await k.b.call("niulang.motion.get", { item: "cart" });
    expect(v.world).toMatchObject({ assembly: "yard", title: "yard", blocked: [] });
    expect(v.world!.does).toHaveLength(2);
    expect(v.text).toMatch(/moves in yard/);
    // Its joints keep their names whatever world it is in, and the world's parts have the world's names.
    expect(v.joints.map((j) => j.id).every((j) => !j.startsWith("@world/"))).toBe(true);
    await expect(k.b.call("niulang.motion.set", { item: "cart", world: { assembly: "cart" } } as never)).rejects.toThrow(/in itself/);
    await expect(k.b.call("niulang.motion.set", { item: "cart", world: { front: [0, 0, 1] } } as never)).rejects.toThrow(/front/);
    v = await k.b.call("niulang.motion.set", { item: "cart", world: null } as never);
    expect(v.world).toBeUndefined();
    v = await k.b.call("niulang.motion.set", { item: "cart", world: { assembly: "yard", at: [0, -300, 0] } } as never);
    expect(v.world?.blocked).toEqual([]);
  });
  it("runs in it, and answers in the world's own places", async () => {
    const v = await k.moving("cart");
    const x = v.result!.tracks.find((t) => t.id === "@world/x/position")!;
    expect(x.max).toBeGreaterThan(100);
    expect(v.result!.notes.join()).toMatch(/true cylinders/);
    expect(v.stale).toBeUndefined();
    // Something in the world moved: the answer is out of date.
    await k.b.call("niulang.assembly.place", { assembly: "yard", instance: "Wall", at: [900, 0, 0] } as never);
    expect((await k.b.call("niulang.motion.get", { item: "cart" })).stale).toMatch(/changed/);
  }, 90_000);
  it("is drawn from what stands around it", async () => {
    const { scene } = await k.b.call("niulang.motion.scene", { item: "cart" });
    expect(scene!.parts.map((p) => p.title)).toEqual(["Ramp", "Loose box", "Wall"]);
    expect(scene!.missing).toEqual([]);
    expect(scene!.stand.translate[1]).toBeCloseTo(-300, 6);
    expect(scene!.floor!.up).toEqual([0, 0, 1]);
  });
  it("is driven: an agent steers and learns what it ran into; another can't take the wheel", async () => {
    const tool = MOTION_TOOLS.find((t) => t.name === "niulang_motion_drive")!, call = ((m: string, p: unknown) => k.b.call(`niulang.${m}` as never, p as never)) as never;
    await k.b.call("niulang.motion.set", { item: "cart", world: { at: [0, 0, 0] } } as never);
    const text = await tool.run({ item: "cart", forward: 1, seconds: 1 }, call);
    expect(text).toMatch(/driven by Ben/);
    const now = await k.b.call("niulang.motion.driving", {});
    expect(now.state!.at[0]).toBeGreaterThan(100);
    const ada = await k.as({ kind: "human", id: "Ada" });
    await expect(ada.call("niulang.motion.steer", { item: "cart", forward: 1, turn: 0 } as never)).rejects.toThrow(/Ben drives it/);
    ada.close();
    expect(await tool.run({ item: "cart", forward: 1, seconds: 3 }, call)).toMatch(/Loose box/);
    expect(await tool.run({ item: "cart", stop: true }, call)).toMatch(/Stopped driving/);
    expect((await k.b.call("niulang.motion.driving", {})).on).toBe(false);
  }, 60_000);
  it("asks about a drive without drawing up the assembly, and tells apart two people's agents of one model", async () => {
    const agent = (person: string) => k.as({ kind: "agent", id: `helper-${person === "Ben" ? "0a0a0a0a" : "0b0b0b0b"}`, model: "some-model", provider: "test", onBehalfOf: person }), ben = await agent("Ben"), ada = await agent("Ada");
    try {
      expect((await ben.call("niulang.motion.drive", { item: "cart" } as never)).by).toBe("some-model for Ben");
      await expect(ada.call("niulang.motion.steer", { item: "cart", forward: 1, turn: 0, who: { id: "person ben, agent helper", name: "x" } } as never)).rejects.toThrow(/some-model for Ben drives it/);
      // The same drive, asked and steered through a host that can't read an assembly.
      const blind = motionHandlers({ root: k.dir, assemblyView: () => { throw new Error("the assembly was read"); } } as never);
      expect((await blind["motion.driving"]({ item: "cart" })).on).toBe(true);
      await expect(blind["motion.steer"]({ item: "cart", forward: 1, turn: 0, by: "Eve" })).rejects.toThrow(/some-model for Ben drives it/);
      // By its title it is found too.
      expect((await k.b.call("niulang.motion.driving", { item: "Cart" })).on).toBe(true);
      expect((await ben.call("niulang.motion.steer", { item: "cart", forward: 1, turn: 0 } as never)).text).toMatch(/coarser than a run/);
      await k.b.call("niulang.motion.park", {} as never);
      // Stopped while it is being made ready.
      const early = ben.call("niulang.motion.drive", { item: "cart" } as never);
      while (!/Stopped before/.test((await k.b.call("niulang.motion.park", {} as never)).text)) await new Promise((ok) => setTimeout(ok, 5));
      expect(await early).toMatchObject({ on: false });
      expect((await k.b.call("niulang.motion.driving", {})).on).toBe(false);
    } finally { ben.close(); ada.close(); }
  }, 60_000);
  it("ends when nobody looks, and when nobody steers though a window still shows it", () => {
    expect(driveOver(100_000, { asked: 90_000, steered: 0 })).toBeUndefined();
    expect(driveOver(100_000, { asked: 60_000, steered: 60_000 })).toMatch(/nobody looked/);
    expect(driveOver(400_000, { asked: 399_950, steered: 0 })).toMatch(/nobody steered/);
  });
  it("stands and rolls in it in a live run too, where motors of a circuit turn its wheels", async () => {
    const h = servoArmsOf(makeHandlers(k.dir, { features: new Set(["niulang", "niulang-motion"]) as never })), { joints } = (await h.joints("cart"))!;
    expect(joints).toHaveLength(2);
    const { plan } = await h.plan(joints.map((j, i) => ({ ref: `M${i + 1}`, arm: { servo: `s${i}`, ref: `M${i + 1}`, assembly: "cart", joint: j.id, motor: true as const, zero: 0, way: 1 as const, by: { kind: "human" as const, id: "Ben" }, at: "2026-12-31" } })));
    const a = plan as ArmsOrder;
    expect(a.notes.join()).toMatch(/cart moves in yard/);
    const sim = await openArms(a), move = () => sim.state().assemblies[0]!.groups.find((g) => g.parts.includes("plate"))!.move;
    try {
      for (let i = 0; i < 100; i++) sim.step(i / 1000, new Map());
      expect(Math.abs(move()[2]!)).toBeLessThan(1); // falling freely it would be 49 mm down
      for (let i = 100; i < 600; i++) sim.step(i / 1000, new Map(joints.map((_, k) => [`M${k + 1}`, { powered: true, volts: 5, turn: 0.36 * (i - 99) }] as const)));
      // Half a turn of a wheel of 40 mm: 63 mm, less what it slips getting going.
      expect(move()[0]!).toBeGreaterThan(50);
      expect(move()[0]!).toBeLessThan(66);
      // And it says where it is, which an agent has no other way to see.
      const { where } = sim.state().assemblies[0]!;
      expect(where!.heading).toBeCloseTo(0, 0);
      expect(where!.speed).toBeGreaterThan(100);
    } finally { sim.close(); }
  }, 60_000);
  it("goes out as MJCF and comes in again as an assembly with the same things in the same places", async () => {
    const r = await k.b.call("niulang.motion.export", { item: "cart" } as never);
    expect(r.text).toMatch(/isn't given|Nobody gave/);
    const xml = readFileSync(join(k.dir, r.file), "utf8");
    expect(xml).toMatch(/<mujoco model="cart in yard">/);
    const files = [{ name: "yard.xml", data: Buffer.from('<mujoco model="Small yard"><worldbody><geom type="plane" size="1 1 1"/><geom name="step" type="box" size=".05 .1 .01" pos=".3 0 .01" rgba="1 0 0 1"/><geom name="step" type="box" size=".05 .1 .01" pos=".5 0 .01" euler="0 0 45" rgba="1 0 0 1"/><body name="ball" pos="0 .2 .03"><freejoint/><geom type="sphere" size=".03" mass=".1" friction=".4"/></body></worldbody></mujoco>'.replace('name="step" type="box" size=".05 .1 .01" pos=".5', 'name="step two" type="box" size=".05 .1 .01" pos=".5')).toString("base64") }];
    const w = await k.b.call("niulang.motion.import", { files } as never), v = await k.b.call("niulang.assembly.get", { item: w.item });
    expect(w).toMatchObject({ title: "Small yard", parts: 3 });
    expect(v.instances.map((i) => i.alias)).toEqual(["step", "step two", "ball"]);
    // Two of one shape and colour are one part, placed twice.
    expect(new Set(v.instances.map((i) => i.view.item.id)).size).toBe(2);
    v.instances[0]!.transform.translate.forEach((x, i) => expect(x).toBeCloseTo([300, 0, 0][i]!, 4));
    expect(setup(w.item)).toMatchObject({ floor: { height: 0, friction: 1, from: expect.stringMatching(/MJCF/) }, held: ["step", "step-two"], masses: [{ part: "ball", grams: 100 }] });
    expect((await k.b.call("niulang.motion.set", { item: "cart", world: { assembly: w.item, at: [0, 0, 0] } } as never)).blocked).toEqual([]);
    expect((await k.moving("cart")).result!.tracks.find((t) => t.id === "@world/z/position")!.max).toBeGreaterThan(20);
    await expect(k.b.call("niulang.motion.import", { files: [{ name: "x.xml", data: Buffer.from('<mujoco><include file="/etc/passwd"/></mujoco>').toString("base64") }] } as never)).rejects.toThrow(/not opened/);
    await k.b.call("niulang.motion.set", { item: "cart", world: { assembly: "yard" } } as never);
  }, 90_000);
  it("undoes as one change, and a setup without a world stays as an older Qixi reads it", async () => {
    const before = readFileSync(join(k.dir, "projects/yard/yard.cell/views/assembly/assembly.jsonl"), "utf8");
    await k.b.call("niulang.assembly.shape", { assembly: "yard", shape: { type: "cylinder", radius: 10, height: 30 }, grams: 20, from: "chosen for this test" } as never);
    await k.b.call("niulang.undo", {} as never);
    expect(readFileSync(join(k.dir, "projects/yard/yard.cell/views/assembly/assembly.jsonl"), "utf8")).toBe(before);
    await k.b.call("niulang.motion.set", { item: "cart", world: null, surface: { part: "wheel", off: true } } as never);
    await k.b.call("niulang.motion.set", { item: "cart", surface: { part: "wheel-2", off: true } } as never);
    expect(setup("cart").schemaVersion).toBe(1);
    expect(setup("cart")).not.toHaveProperty("surfaces");
    expect(existsSync(join(k.dir, "projects/yard/yard-ramp.cell"))).toBe(true);
  });
});
