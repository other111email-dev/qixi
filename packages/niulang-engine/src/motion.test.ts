/**
 * Motion against formulas (Niulang 0258), with the engine Qixi ships. Each check says how far off it may be; the step is
 * 0.5 ms as in a run, so these are the errors a person's own study starts from.
 */
import { describe, expect, it } from "vitest";
import { applyPoint, courseAt, makeDriver, type MateDraftWithId, type MotionInput, MotionSim, runModel, translateMotion, type Vec3 } from "@niulang/core";
import { MotionStopped, runMotion } from "./motion.ts";
import { loadMujoco } from "./motion-load.ts";
import { axis, boxMass, boxPiece, input, mate, part, place, plane, view } from "./test-motion.ts";

const mj = await loadMujoco();
const g = 9806.65, DEG = Math.PI / 180;
const Y: Vec3 = [0, 1, 0], Z: Vec3 = [0, 0, 1];
const off = (is: number, should: number) => Math.abs(is / should - 1);
const model = (i: MotionInput) => { const t = translateMotion(i); expect(t.blocked).toEqual([]); return t.model; };
const run = (i: MotionInput, seconds: number, more = {}) => runModel(mj, model(i), { seconds, ...more });

// An arm of 100 × 10 × 10 mm on a pin along y through its end, on a still base.
const L = 100, rho = 2.7, size: Vec3 = [L, 10, 10], mid: Vec3 = [L / 2, 0, 0];
const grams = (L * 100 * rho) / 1000;
const base = () => part("base", { pin: axis([0, 0, 0], Y), side: plane([0, 5, 0], Y), end: plane([0, 0, 0], Z) });
const armPart = () => part("arm", { hole: axis([0, 0, 0], Y), face: plane([0, 5, 0], [0, -1, 0]), top: plane([0, 0, 5], Z) });
/** `down`: ° below level. */
const arm = (down: number) => view([["base", base(), place()], ["arm", armPart(), place([0, 0, 0], Y, down)]]);
const pin = [mate("ground", "ground", "base:end"), mate("pin", "concentric", "arm:hole", "base:pin"), mate("side", "coincident", "arm:face", "base:side")];
const masses = { arm: boxMass(mid, size, rho) };
// About the pin (kg·m²), and to the centre (m).
const I = (grams / 1000) * ((L * L + 100) / 12 + (L / 2) ** 2) * 1e-6, weight = (grams / 1000) * (g / 1000), reach = L / 2000;

// A block of 20 mm on a rail along z.
const blockMates = [mate("ground", "ground", "base:end"), mate("rail", "concentric", "block:bore", "base:rail"), mate("side-key", "angle", "block:side", "base:side", { angle: 0 })];
const slider = () => view([["base", part("base", { rail: axis([0, 0, 0], Z), side: plane([0, 0, 0], Y), end: plane([0, 0, 0], Z) }), place()], ["block", part("block", { bore: axis([0, 0, 0], Z), side: plane([0, 10, 0], Y) }), place()]]);
const block = { block: boxMass([0, 0, 0], [20, 20, 20], 1) }; // 8 g

describe("the engine against formulas", () => {
  it("a falling body: ½ g t² (within 0.15 %)", () => {
    const v = view([["base", base(), place()], ["stone", part("stone"), place([0, 0, 500])]]);
    const t = translateMotion(input(v, [pin[0]!], { stone: boxMass([0, 0, 0], [10, 10, 10], 2) }));
    expect(t.groups.find((x) => x.loose)?.title).toBe("stone");
    const r = runModel(mj, t.model, { seconds: 0.5 });
    const z = r.frames.groups[0]!.moves[7 * (r.frames.count - 1) + 2]!;
    expect(off(-z, 0.5 * g * r.seconds ** 2)).toBeLessThan(1.5e-3);
  });

  it("a pendulum's period: 2π √(I / m g d) (within 0.02 %), and its energy ripples by ω × step (0.6 %) without growing", () => {
    const start = 2;
    /** The total energy's ripple over the last second of a run, against the largest movement energy. */
    const ripple = (seconds: number) => {
      const sim = new MotionSim(mj, model(input(arm(90 - start), pin, masses)));
      try {
        sim.step(seconds - 1);
        let lo = Infinity, hi = -Infinity, top = 0;
        for (let i = 0; i < 1 / sim.dt; i++) { sim.step(); const e = sim.energy(), t = e.still + e.moving; lo = Math.min(lo, t); hi = Math.max(hi, t); top = Math.max(top, e.moving); }
        return (hi - lo) / top;
      } finally { sim.close(); }
    };
    const r = run(input(arm(90 - start), pin, masses), 5);
    const p = r.frames.values["pin/position"]!, ups: number[] = [];
    // Where it passes straight down, the same way round.
    for (let i = 1; i < p.length; i++) { const a = p[i - 1]! - start * Math.sign(p[20]!), b = p[i]! - start * Math.sign(p[20]!); if (a * Math.sign(p[20]!) < 0 && b * Math.sign(p[20]!) >= 0) ups.push((i - 1 + a / (a - b)) / r.fps); }
    const period = (ups[ups.length - 1]! - ups[0]!) / (ups.length - 1);
    const formula = 2 * Math.PI * Math.sqrt(I / (weight * reach)) * (1 + (start * DEG) ** 2 / 16);
    console.log(`pendulum ${period} s, formula ${formula} s, off ${off(period, formula)}, energy ${r.energy!.off}`);
    expect(ups.length).toBeGreaterThan(6);
    expect(off(period, formula)).toBeLessThan(2e-4);
    // This integrator's total ripples by ω × step within a swing; it must not grow from swing to swing.
    expect(r.energy!.off).toBeLessThan(1.1 * (2 * Math.PI / formula) * r.step);
    expect(ripple(20) / ripple(2)).toBeCloseTo(1, 1);
  });

  it("a mass on a spring: 2π √(m / k), about where the weight sinks it (within 0.05 %)", () => {
    const k = 0.02; // N/mm
    const r = run(input(slider(), blockMates, block, { springs: [{ id: "s", joint: "rail", stiffness: k }] }), 3);
    const p = r.frames.values["rail/position"]!, sag = (8e-3 * g) / 1000 / k;
    const mean = (r.tracks[0]!.min! + r.tracks[0]!.max!) / 2;
    expect(off(-mean, sag)).toBeLessThan(2e-3);
    const ups: number[] = [];
    for (let i = 1; i < p.length; i++) if (p[i - 1]! < mean && p[i]! >= mean) ups.push((i - 1 + (mean - p[i - 1]!) / (p[i]! - p[i - 1]!)) / r.fps);
    const period = (ups[ups.length - 1]! - ups[0]!) / (ups.length - 1), formula = 2 * Math.PI * Math.sqrt(8e-3 / (k * 1000));
    console.log(`spring ${period} s, formula ${formula} s, off ${off(period, formula)}, energy ${r.energy!.off}`);
    expect(off(period, formula)).toBeLessThan(5e-4);
  });

  it("a big swing keeps its energy: from level it comes back level (within 0.1°)", () => {
    const r = run(input(arm(0), pin, masses), 3), t = r.tracks[0]!;
    expect(Math.max(Math.abs(t.min!), Math.abs(t.max!))).toBeGreaterThan(179.9);
    expect(Math.max(Math.abs(t.min!), Math.abs(t.max!))).toBeLessThan(180.1);
    expect(r.energy!.off).toBeLessThan(7e-3); // the same ripple
  });

  it("damping: a falling block settles at m g / c, and dry friction holds up to its own size", () => {
    const c = 0.0005; // N per mm/s
    const r = run(input(slider(), blockMates, block, { dampers: [{ id: "d", joint: "rail", damping: c }] }), 1);
    expect(off(-r.frames.values["rail/speed"]!.at(-1)!, (8e-3 * g) / 1000 / c)).toBeLessThan(1e-3);
    const held = run(input(slider(), blockMates, block, { dampers: [{ id: "d", joint: "rail", friction: 0.1 }] }), 1);
    expect(Math.abs(held.tracks[0]!.last)).toBeLessThan(0.01);
    const slips = run(input(slider(), blockMates, block, { dampers: [{ id: "d", joint: "rail", friction: 0.05 }] }), 1);
    expect(off(-slips.frames.values["rail/speed"]!.at(-1)!, g - 0.05 / 8e-6)).toBeLessThan(2e-3);
  });
});

describe("motors", () => {
  it("holding a level arm takes m g d (within 0.01 %), and the pin carries its weight", () => {
    const r = run(input(arm(0), pin, masses, { motors: [{ id: "m", joint: "pin", drive: "angle", value: 0 }] }), 0.5);
    expect(off(Math.abs(r.frames.values["pin/motor"]!.at(-1)!), weight * reach * 1000)).toBeLessThan(1e-4);
    expect(off(r.frames.values["pin/load"]!.at(-1)!, weight)).toBeLessThan(1e-4);
    expect(Math.abs(r.tracks[0]!.last)).toBeLessThan(1e-3);
  });

  it("follows angles over time (within 0.01°; one step's worth where the speed jumps), and says when it is too weak", () => {
    const course: [number, number][] = [[0, 0], [0.5, 60], [1, 60]];
    const r = run(input(arm(0), pin, masses, { motors: [{ id: "m", joint: "pin", drive: "angle", value: course }] }), 1);
    const p = r.frames.values["pin/position"]!;
    const miss = p.map((x, i) => Math.abs(x - courseAt(course, i / r.fps).value)), corner = (i: number) => Math.abs(i / r.fps - 0.5) < 0.01 || i === 0;
    expect(Math.max(...miss.filter((_, i) => !corner(i)))).toBeLessThan(0.01);
    // Where the course's speed jumps (120°/s to 0), no more than one step of that speed.
    expect(Math.max(...miss)).toBeLessThan(120 * r.step * 1.01);
    const weak = run(input(arm(0), pin, masses, { motors: [{ id: "m", joint: "pin", drive: "angle", value: 0, limit: 0.5 * weight * reach * 1000 }] }), 0.3);
    expect(Math.abs(weak.tracks[0]!.last)).toBeGreaterThan(20);
    expect(weak.notes.join(" ")).toContain("lag behind");
    expect(weak.tracks.find((t) => t.what === "motor")!.max!).toBeLessThanOrEqual(0.5001 * weight * reach * 1000);
  });

  it("a speed, and a torque against nothing: α = τ / I (within 0.1 %)", () => {
    const s = run(input(arm(0), pin, masses, { motors: [{ id: "m", joint: "pin", drive: "speed", value: 90 }] }), 1);
    expect(s.tracks[0]!.last).toBeCloseTo(90, 1);
    const t = run(input(arm(0), pin, masses, { gravity: null, motors: [{ id: "m", joint: "pin", drive: "torque", value: 2 }] }), 0.5);
    expect(off(t.frames.values["pin/speed"]!.at(-1)! * DEG, (2e-3 / I) * 0.5)).toBeLessThan(1e-3);
  });

  it("another program can own the time: set, step, read", () => {
    const sim = new MotionSim(mj, model(input(arm(0), pin, masses, { motors: [{ id: "m", joint: "pin", drive: "angle", value: 0 }] })));
    try {
      sim.step(0.1);
      expect(sim.read("pin").position).toBeCloseTo(0, 3);
      sim.setMotor("pin", { speed: 100 }, 50);
      expect(sim.step(0.2)).toBeCloseTo(0.2, 9);
      expect(sim.read("pin").position).toBeCloseTo(20, 0);
      expect(sim.read("pin").speed).toBeCloseTo(100, 2);
      sim.setMotor("pin", { torque: 0 });
      sim.step(0.05);
      expect(sim.read("pin").torque).toBe(0);
      sim.setMotor("pin", { angle: sim.read("pin").position }, 0.5 * weight * reach * 1000);
      sim.step(0.01);
      expect(sim.read("pin").atLimit).toBe(true);
      expect(() => sim.setMotor("nothing", { torque: 1 })).toThrow(/no joint/);
    } finally { sim.close(); }
  });
});

describe("parts that touch", () => {
  const floor: [Vec3, Vec3] = [[0, 0, -5], [400, 400, 10]], cube: [Vec3, Vec3] = [[0, 0, 10], [20, 20, 20]];
  const v = view([["base", part("base", { end: plane([0, 0, 0], Z) }), place()], ["cube", part("cube"), place()]]);
  const pieces = [boxPiece(v, "base", ...floor), boxPiece(v, "cube", ...cube)];
  const at = (more: object) => runModel(mj, model(input(v, [pin[0]!], { cube: boxMass(...cube, 1) }, more)), { seconds: 0.5, pieces });
  const moved = (r: ReturnType<typeof at>, k: number) => r.frames.groups[0]!.moves[7 * (r.frames.count - 1) + k]!;

  it("a block resting on a floor stays, sinks under 0.001 mm, and presses with its weight (within 0.01 %)", () => {
    const r = at({ touch: [{ id: "t", a: "cube", b: "base", friction: 0.3 }] });
    expect(Math.abs(moved(r, 2))).toBeLessThan(1e-3);
    expect(Math.hypot(moved(r, 0), moved(r, 1))).toBeLessThan(1e-3);
    expect(off(r.frames.values["t/touch"]!.at(-1)!, (8e-3 * g) / 1000)).toBeLessThan(1e-4);
  });

  it("on a slope it holds below tan⁻¹ μ and slides above it: g (sin − μ cos) (within 1 %)", () => {
    const tilt = (deg: number) => [Math.sin(deg * DEG), 0, -Math.cos(deg * DEG)];
    const touch = [{ id: "t", a: "cube", b: "base", friction: 0.3 }];
    expect(Math.abs(moved(at({ gravity: tilt(15), touch }), 0))).toBeLessThan(0.005);
    const s = at({ gravity: tilt(25), touch });
    expect(off(moved(s, 0), 0.5 * g * (Math.sin(25 * DEG) - 0.3 * Math.cos(25 * DEG)) * 0.25)).toBeLessThan(0.01);
    const slick = at({ gravity: tilt(25), touch: [{ id: "t", a: "cube", b: "base" }] });
    expect(off(moved(slick, 0), 0.5 * g * Math.sin(25 * DEG) * 0.25)).toBeLessThan(0.01);
  });

  it("without a pair they pass through each other", () => { expect(moved(at({}), 2)).toBeLessThan(-1000); });
});

describe("joints together", () => {
  const Zs: Vec3 = [0, 0, 1];
  it("gears: the other wheel turns by the ratio, and the motor feels it", () => {
    const wheel = (id: string) => part(id, { bore: axis([0, 0, 0], Zs), bottom: plane([0, 0, 0], [0, 0, -1]) });
    const v = view([["frame", part("frame", { top: plane([0, 0, 0], Zs), p0: axis([0, 0, 0], Zs), p1: axis([30, 0, 0], Zs) }), place()], ["a", wheel("a"), place()], ["b", wheel("b"), place([30, 0, 0])]]);
    const on = (w: string, i: number): MateDraftWithId[] => [mate(`${w}-c`, "concentric", `${w}:bore`, `frame:p${i}`), mate(`${w}-f`, "coincident", `${w}:bottom`, "frame:top")];
    const ms = [mate("ground", "ground", "frame:top"), ...on("a", 0), ...on("b", 1), mate("gear", "gear", "a:bore", "b:bore", { ratio: [20, 40] })];
    const disc = boxMass([0, 0, 0], [20, 20, 5], 1), J = 2e-3 * (800 / 12) * 1e-6;
    const r = run(input(v, ms, { a: disc, b: disc }, { motors: [{ id: "m", joint: "a-c", drive: "torque", value: 1 }] }), 0.2);
    const [a, b] = ["a-c", "b-c"].map((x) => r.frames.values[`${x}/speed`]!.at(-1)!);
    expect(b! / a!).toBeCloseTo(-0.5, 4);
    // The second wheel, at half the speed, adds a quarter of its inertia.
    expect(off(a! * DEG, (1e-3 / (1.25 * J)) * 0.2)).toBeLessThan(2e-3);
  });

  it("a four-bar: the loop stays closed, and the other lever stands where the mates say", () => {
    // Pins at (0,0), (40,30), (120,30), (100,0): crank 50, coupler 80.
    const pins: Vec3[] = [[0, 0, 0], [40, 30, 0], [120, 30, 0], [100, 0, 0]];
    const link = (id: string, i: number, k: number) => part(id, { h0: axis(pins[i]!, Zs), h1: axis(pins[k]!, Zs), bottom: plane([0, 0, 0], [0, 0, -1]), top: plane([0, 0, 0], Zs) });
    const v = view([["frame", part("frame", { h0: axis(pins[0]!, Zs), h1: axis(pins[3]!, Zs), top: plane([0, 0, 0], Zs) }), place()], ["crank", link("crank", 0, 1), place()], ["bar", link("bar", 1, 2), place()], ["lever", link("lever", 3, 2), place()]]);
    const hinge = (id: string, a: string, b: string) => mate(id, "concentric", a, b), flat = (id: string, a: string, b: string) => mate(id, "coincident", `${a}:bottom`, `${b}:top`);
    const ms = [mate("ground", "ground", "frame:top"), hinge("p0", "crank:h0", "frame:h0"), flat("f0", "crank", "frame"), hinge("p1", "bar:h0", "crank:h1"), flat("f1", "bar", "crank"), hinge("p2", "bar:h1", "lever:h1"), hinge("p3", "lever:h0", "frame:h1"), flat("f3", "lever", "frame")];
    const box = (i: number, k: number) => boxMass([(pins[i]![0] + pins[k]![0]) / 2, (pins[i]![1] + pins[k]![1]) / 2, 0], [50, 10, 5], 1);
    const m = model(input(v, ms, { crank: box(0, 1), bar: box(1, 2), lever: box(3, 2) }, { gravity: null, motors: [{ id: "m", joint: "f0", drive: "angle", value: [[0, 0], [1, 40]] }] }));
    expect(m.joints.filter((j) => j.closes)).toHaveLength(1);
    const r = runModel(mj, m, { seconds: 1 });
    const f = (id: string) => { const x = r.frames.groups.find((y) => y.parts.includes(id))!, a = x.moves.slice(-7); return { translate: a.slice(0, 3) as Vec3, rotate: a.slice(3) as [number, number, number, number] }; };
    const [p, q] = [applyPoint(f("bar"), pins[2]!), applyPoint(f("lever"), pins[2]!)];
    expect(Math.hypot(...p.map((x, i) => x - q[i]!))).toBeLessThan(0.02);
    const turn = r.frames.values["f0/position"]!.at(-1)!;
    const d = makeDriver(v, ms, { instance: "crank" }), s = [turn, -turn].map((x) => applyPoint(d.at(x).transforms.lever!, pins[2]!));
    expect(Math.min(...s.map((x) => Math.hypot(...x.map((y, i) => y - q[i]!))))).toBeLessThan(0.05);
  });
});

describe("a run in its own thread", () => {
  const plan = () => ({ model: model(input(arm(0), pin, masses)), touching: [] });
  it("answers, and Stop ends it", async () => {
    expect(await runMotion({ ...plan(), seconds: 0.5 })).toMatchObject({ seconds: 0.5, shapes: [] });
    const stop = new AbortController();
    await expect(runMotion({ ...plan(), seconds: 60 }, { stop: stop.signal, onProgress: () => stop.abort() })).rejects.toBeInstanceOf(MotionStopped);
    await expect(runMotion({ ...plan(), seconds: 60 }, { patience: 1 })).rejects.toThrow(/took longer/);
  }, 30_000);
});
