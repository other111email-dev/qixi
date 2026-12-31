/** MJCF out and in (Niulang 0270): what is written gives MuJoCo the same run; what a stranger's file may not do. */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { formMesh, MotionSim, readMjcf, readTags, type Scene, sceneOf, type Vec3, writeMjcf } from "@niulang/core";
import { readWorld } from "./scene.ts";
import { loadMujoco } from "./motion-load.ts";
import { CAR, car, motors, put, type Thing, world } from "./test-car.ts";
import { place } from "./test-motion.ts";

const mj = await loadMujoco(), bytes = (x: string) => new TextEncoder().encode(x);
const read = (xml: string, more: Record<string, string | Uint8Array> = {}, main = "world.xml"): Scene => readMjcf(mj as never, main, new Map([[main, bytes(xml)], ...Object.entries(more).map(([k, x]) => [k, typeof x === "string" ? bytes(x) : x] as const)]), (b) => new TextDecoder().decode(b));
const mini = (inside: string, before = "") => `<mujoco>${before}<worldbody>${inside}</worldbody></mujoco>`;
const box = '<geom name="crate" type="box" size=".1 .1 .1" pos="1 0 .1"/>';

/** Steps the written file in MuJoCo alone: where each named body then is, mm. */
function alone(xml: string, seconds: number): Record<string, Vec3> {
  const m = mj.MjModel.from_xml_string(xml), d = new mj.MjData(m);
  try {
    if (m.nkey) d.ctrl.set(m.key_ctrl);
    for (let i = 0; i < Math.round(seconds / m.opt.timestep); i++) { mj.mj_step1(m, d); mj.mj_step2(m, d); }
    mj.mj_kinematics(m, d);
    return Object.fromEntries(Array.from({ length: m.nbody - 1 }, (_, b) => [(mj as never as { mj_id2name(m: unknown, t: number, i: number): string }).mj_id2name(m, 1, b + 1), [0, 1, 2].map((k) => d.xpos[3 * (b + 1) + k] * 1e3) as Vec3]));
  } finally { d.delete(); m.delete(); }
}
/** Both runs, from the same start. */
function compare(a: Thing, w: Thing, seconds: number) {
  const b = put(a, w);
  expect(b.blocked).toEqual([]);
  const sim = new MotionSim(mj, b.model, undefined, b.pieces);
  try {
    // Each body's zero somewhere else than the design's: a part has its own.
    const places = Object.fromEntries(Object.keys(b.model.groupOf).map((p) => [p, place([7, -3, 11])]));
    const xml = writeMjcf(sceneOf(sim, "Test", { places })), there = alone(xml, seconds);
    sim.step(seconds);
    const here = Object.fromEntries(sceneOf(sim, "Test", { places }).bodies.map((x) => [x.id, x.at.translate]));
    return { xml, off: Math.max(...Object.keys(here).map((k) => Math.hypot(...here[k]!.map((x, i) => x - there[k]![i]!)))), here, there };
  } finally { sim.close(); }
}
const stuff = () => world([{ id: "box", size: [40, 40, 40], at: place([100, 0, 20]), grams: 50, friction: 0.3 }, { id: "wall", size: [20, 400, 100], at: place([700, 0, 50]) }]);

describe("written as MJCF", () => {
  it("gives MuJoCo alone the same run: torque on the wheels, a box pushed along (within 0.5 mm after 0.6 s)", () => {
    const r = compare(car({ motors: motors(2, 2, { drive: "torque" }) }), stuff(), 0.6);
    console.log(`torque, pushing: ${r.off} mm apart`);
    expect(r.here.body![0]).toBeGreaterThan(90);
    expect(r.off).toBeLessThan(0.5);
  });
  it("wherever it starts and whichever way it looks (within 0.2 mm)", () => {
    const r = compare(car({ motors: motors(2, 2, { drive: "torque" }), world: { assembly: "w", at: [10, 20, 0], turn: 115 } }), world(), 0.4);
    console.log(`torque, turned: ${r.off} mm apart`);
    expect(r.here.body![1]).toBeGreaterThan(50);
    expect(r.off).toBeLessThan(0.2);
  });
  it("comes close where a motor is told a speed, and says that it is only close (within 2 %)", () => {
    const r = compare(car({ motors: motors(360, 360, { limit: 5 }) }), stuff(), 0.6), far = r.here.body![0];
    console.log(`speed: ${r.off} mm apart after ${far} mm`);
    expect(r.off).toBeLessThan(0.02 * far + 0.5);
    expect(r.xml).toMatch(/Here it is a stiff one/);
  });
  it("carries what is given, and blank friction as blank", () => {
    const b = put(car({ motors: motors(360, 360, { limit: 5 }), camera: { part: "body", at: [70, 0, 30], look: [1, 0, 0], angle: 50 } }), world([], {}));
    const sim = new MotionSim(mj, b.model, undefined, b.pieces);
    try {
      const s = sceneOf(sim, 'A "car" & <more>', { looks: [{ part: "body", position: [0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 10], index: [0, 2, 1, 0, 1, 3, 1, 2, 3, 2, 0, 3], colour: "#ff0000" }] }), xml = writeMjcf(s), m = mj.MjModel.from_xml_string(xml);
      expect(m.ncam).toBe(1); expect(m.cam_fovy[0]).toBeCloseTo(50, 3); expect(m.nu).toBe(4);
      expect(m.body_subtreemass[0]).toBeCloseTo((CAR.chassis + 4 * CAR.wheel) / 1000, 9);
      m.delete();
      expect(xml).toMatch(/Nobody gave a friction for the floor/);
      expect(xml).toMatch(/class="look"[^>]*rgba="1 0 0 1"/);
      expect(readTags(xml).kids[0]!.attrs.model).toBe('A "car" & <more>');
    } finally { sim.close(); }
  });
});

describe("read from MJCF", () => {
  it("what Qixi wrote comes back: the same shapes in the same places", () => {
    const b = put(car(), stuff()), sim = new MotionSim(mj, b.model, undefined, b.pieces);
    const s = sceneOf(sim, "Yard"), back = read(writeMjcf({ ...s, bodies: s.bodies.filter((x) => ["box", "wall"].includes(x.id)) }));
    sim.close();
    back.bodies.sort((x, y) => (x.title < y.title ? -1 : 1));
    expect(back.bodies.map((x) => [x.title, x.held])).toEqual([["box", "loose"], ["wall", "still"]]);
    expect(back.bodies[0]!.mass!.grams).toBeCloseTo(50, 4);
    expect(back.bodies[0]!.touch[0]!.friction).toBe(0.3);
    const ends = (i: number) => { const p = formMesh(back.bodies[i]!.touch[0]!).position; return [0, 1, 2].map((k) => { const x = p.filter((_, j) => j % 3 === k); return Math.max(...x) - Math.min(...x); }); };
    ends(1).forEach((x, k) => expect(x).toBeCloseTo([20, 400, 100][k]!, 3));
    expect(back.floor).toMatchObject({ height: 0, friction: 0.8 });
  });
  it("takes places through frames, bodies and defaults, and says where masses and frictions are from", () => {
    const s = read(mini(`<geom type="plane" size="1 1 1" pos="0 0 -.5"/><body name="shelf" pos="1 2 0" euler="0 0 90"><geom type="cylinder" size=".05 .2" pos=".1 0 0"/></body><body name="ball" pos="0 0 1"><freejoint/><geom type="sphere" size=".05"/><body pos=".2 0 0"><joint type="hinge"/><geom type="box" size=".01 .01 .01"/></body></body>`, '<default><geom friction=".6"/></default>'));
    expect(s.floor).toMatchObject({ height: -500, friction: 0.6 });
    const [shelf, ball] = s.bodies;
    expect(shelf).toMatchObject({ title: "shelf", held: "still", touch: [{ type: "cylinder", height: 400 }] });
    expect(shelf!.touch[0]!.at.translate[0]).toBeCloseTo(100, 6);
    expect(shelf!.at.translate).toEqual([1000, 2000, 0]);
    expect(ball!.held).toBe("loose"); expect(ball!.touch).toHaveLength(2);
    expect(ball!.mass!.grams).toBeCloseTo(1000 * ((4 / 3) * Math.PI * 0.05 ** 3 + 0.02 ** 3) * 1000, 1);
    expect(ball!.massFrom).toMatch(/as dense as water where it gives none/);
    expect(s.notes.join()).toMatch(/1 joint isn't taken/);
  });
  it("names what it doesn't take", () => {
    const s = read(`<mujoco><asset><texture name="t" type="2d" file="wood.png"/><material name="m" texture="t" rgba="1 0 0 1"/><hfield name="h" nrow="2" ncol="2" size="1 1 1 1"/></asset><worldbody>${box.replace("/>", ' material="m"/>')}<geom type="hfield" hfield="h"/><geom type="box" size="1 1 1" contype="0" conaffinity="0"/><light pos="0 0 1"/><replicate count="100000000" offset="1 0 0"><geom size="1"/></replicate></worldbody><sensor><clock/></sensor></mujoco>`);
    expect(s.bodies.map((x) => x.title)).toEqual(["crate"]);
    expect(s.bodies[0]!.touch[0]!.colour).toBe("#ff0000");
    for (const x of [/textures\) \(1/, /height fields/, /only for looking at/, /copies made by a rule/, /sensors/]) expect(s.notes.join("\n")).toMatch(x);
  });
  it("reads meshes and includes among the files given", () => {
    const s = read('<mujoco><compiler meshdir="m"/><include file="more.xml"/><asset><mesh name="wedge" file="wedge.obj" scale=".001 .001 .001"/></asset><worldbody><geom name="ramp" type="mesh" mesh="wedge"/></worldbody></mujoco>', { "yard/more.xml": mini(box), "yard/m/wedge.obj": "v 0 0 0\nv 100 0 0\nv 0 50 0\nv 0 0 30\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 3 1 4\n" }, "yard/world.xml");
    expect(s.bodies.map((x) => x.title).sort()).toEqual(["crate", "ramp"]);
    const r = s.bodies.find((x) => x.title === "ramp")!, xs = (r.touch[0] as { position: number[] }).position;
    expect(xs.length / 3).toBe(4);
  });
  it("never leaves its folder, and stops at what is too much", () => {
    for (const f of ["/etc/passwd", "../other.xml", "a/../../x.xml", "C:\\x.xml", "file:///etc/passwd", "\\\\host\\x.xml"]) expect(() => read(mini(box, `<include file="${f.replace(/&/g, "&amp;")}"/>`))).toThrow(/not opened/);
    expect(() => read(`<mujoco><asset><mesh file="../../home/x.stl"/></asset><worldbody>${box}</worldbody></mujoco>`)).toThrow(/not opened/);
    expect(() => read(mini(box, '<include file="gone.xml"/>'))).toThrow(/isn't among the files/);
    expect(() => read(mini(box, '<include file="world.xml"/>'))).toThrow(/deep/);
    expect(() => read('<!DOCTYPE x [<!ENTITY a "aaaa">]><mujoco/>')).toThrow(/entities/);
    expect(() => read(mini('<geom size="1"/>'.repeat(401)))).toThrow(/at most 400/);
    expect(() => read(mini("<geom/>".repeat(20_001)))).toThrow(/too much/);
    expect(() => read("<sdf/>")).toThrow(/isn't MJCF/);
    expect(() => read("<mujoco><worldbody>")).toThrow(/has no end/);
    expect(() => read(mini(""))).toThrow(/nothing in it/);
    expect(() => read(mini('<geom type="box"/>'))).toThrow(/MuJoCo can't read it/);
  });
});

describe("in a thread of its own", () => {
  it("counts a mesh for every shape that uses it, and makes the parts in the thread: one mesh used 40 times is one part", async () => {
    const wavy = (n: number) => { let o = ""; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) o += `v ${i / n} ${j / n} ${Math.sin(i * j) / 20}\n`; for (let i = 1; i < n; i++) for (let j = 1; j < n; j++) { const a = (i - 1) * n + j; o += `f ${a} ${a + 1} ${a + n}\nf ${a + 1} ${a + n + 1} ${a + n}\n`; } return o; };
    const files = (n: number, times: number) => ({ main: "w.xml", files: [{ name: "w.xml", bytes: bytes(`<mujoco><asset><mesh name="m" file="m.obj"/></asset><worldbody>${Array.from({ length: times }, (_, i) => `<geom type="mesh" mesh="m" pos="${i} 0 0"/>`).join("")}</worldbody></mujoco>`) }, { name: "m.obj", bytes: bytes(wavy(n)) }] });
    await expect(readWorld(files(120, 40))).rejects.toThrow(/576000 points .*as often as it is used: at most 400000/);
    const w = await readWorld(files(20, 40));
    expect(w.things).toHaveLength(40);
    expect(w.kinds).toHaveLength(1);
    expect(Buffer.from(w.kinds[0]!.data!, "base64").toString()).toMatch(/^v -?[\d.]+ /);
  }, 60_000);
  it("reads one file at a time, and refuses when too many wait", async () => {
    const one = { main: "w.xml", files: [{ name: "w.xml", bytes: bytes(mini('<geom size="1"/>')) }] }, all = await Promise.allSettled(Array.from({ length: 8 }, () => readWorld(one)));
    expect(all.filter((x) => x.status === "fulfilled")).toHaveLength(5);
    expect(all.flatMap((x) => (x.status === "rejected" ? [(x.reason as Error).message] : []))[0]).toMatch(/try again/);
  }, 60_000);
  it("takes friction from 0 to 10 and says so, calls what has no name by its shape, and refuses a place without end", () => {
    const s = read(mini('<geom type="box" size=".1 .1 .1" friction="50"/><geom name="ice" type="box" size=".1 .1 .1" pos="1 0 0" friction="-3"/>'));
    expect(s.bodies.map((b) => [b.title, b.touch[0]!.friction])).toEqual([["Box", 10], ["ice", 0]]);
    expect(s.notes.join()).toMatch(/50 as 10, -3 as 0/);
    expect(() => read(mini('<geom type="box" size=".1 .1 .1" pos="inf 0 0"/>'))).toThrow();
  });
  it("isn't held up by a long name", () => {
    const t = performance.now();
    expect(readTags(`<mujoco ${"a".repeat(300_000)}><worldbody x = '1' y="a = b"/></mujoco>`).kids[0]!.kids[0]!.attrs).toEqual({ x: "1", y: "a = b" });
    expect(performance.now() - t).toBeLessThan(3000);
    expect(() => readTags("<a b=1/>")).toThrow(/no quotes/);
  });
  it("reads a folder on the disk, and no link leads out of it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mjcf-test-"));
    try {
      writeFileSync(join(dir, "secret.stl"), "x"); mkdirSync(join(dir, "in"));
      writeFileSync(join(dir, "in/world.xml"), mini(box)); symlinkSync(join(dir, "secret.stl"), join(dir, "in/link.stl"));
      writeFileSync(join(dir, "in/bad.xml"), `<mujoco><asset><mesh file="link.stl"/></asset><worldbody>${box}</worldbody></mujoco>`);
      expect((await readWorld({ dir: join(dir, "in"), main: "world.xml" })).things).toHaveLength(1);
      await expect(readWorld({ dir: join(dir, "in"), main: "bad.xml" })).rejects.toThrow(/leads out/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 60_000);
});
