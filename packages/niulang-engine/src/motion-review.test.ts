/**
 * What the review of batch 46 item 9 found (docs/batch-46-reports/review-9.md), each as a test: peaks between frames,
 * a motor with a limit, stops, no power, the limits a person stored, the load read by a program in lockstep.
 */
import { describe, expect, it } from "vitest";
import { type MateDraftWithId, type MotionInput, motionLines, MotionSim, runModel, trackWords, translateMotion, type Vec3 } from "@niulang/core";
import { loadMujoco } from "./motion-load.ts";
import { axis, boxMass, boxPiece, input, mate, part, place, plane, view } from "./test-motion.ts";

const mj = await loadMujoco();
const DEG = Math.PI / 180, Y: Vec3 = [0, 1, 0], Z: Vec3 = [0, 0, 1];
const model = (i: MotionInput) => { const t = translateMotion(i); expect(t.blocked).toEqual([]); return t.model; };
const run = (i: MotionInput, seconds: number, more = {}) => runModel(mj, model(i), { seconds, ...more });
type R = ReturnType<typeof run>;
const find = (r: R, id: string) => r.tracks.find((t) => t.id === id)!;

// The review's arm: 100 × 10 × 10 mm, 27 g, on a pin at its end; holding it level takes 13.24 N·mm.
const HOLD = 13.24;
const base = () => part("base", { pin: axis([0, 0, 0], Y), side: plane([0, 5, 0], Y), end: plane([0, 0, 0], Z) });
const armPart = () => part("arm", { hole: axis([0, 0, 0], Y), face: plane([0, 5, 0], [0, -1, 0]), top: plane([0, 0, 5], Z) });
const arm = (turn = 0) => view([["base", base(), place()], ["arm", armPart(), place([0, 0, 0], Y, turn)]]);
const pin: MateDraftWithId[] = [mate("ground", "ground", "base:end"), mate("pin", "concentric", "arm:hole", "base:pin"), mate("side", "coincident", "arm:face", "base:side")];
const masses = { arm: boxMass([50, 0, 0], [100, 10, 10], 2.7) };
const motor = (more: object) => ({ motors: [{ id: "m", joint: "pin", drive: "angle", value: 0, ...more }] });
const off = { gravity: null };
const setup = (more: object) => input(arm(), pin, masses, more);

const floor: [Vec3, Vec3] = [[0, 0, -5], [400, 400, 10]], cube: [Vec3, Vec3] = [[0, 0, 10], [20, 20, 20]];
const drop = (from: number) => {
  const v = view([["base", part("base", { end: plane([0, 0, 0], Z) }), place()], ["cube", part("cube"), place([0, 0, from])]]);
  const i = input(v, [pin[0]!], { cube: boxMass(...cube, 1) }, { touch: [{ id: "t", a: "cube", b: "base", friction: 0.3 }] });
  return runModel(mj, model(i), { seconds: 0.4, pieces: [boxPiece(v, "base", ...floor), boxPiece(v, "cube", ...cube)] });
};

describe("1: the most of a force", () => {
  it("of a dropped cube isn't given (it would only be a product of the step), its resting weight at the end is", () => {
    const t = find(drop(50), "t/touch");
    expect(t.max).toBeUndefined();
    expect(trackWords(t)).toContain("can't be told");
    expect(t.last).toBeCloseTo(0.07845, 4);
  });
  it("of a cube that only rests is given, and both steps agree on it", () => {
    const r = drop(0), t = find(r, "t/touch");
    expect(t.max!).toBeLessThan(0.0863);
    expect(r.check!.forces!).toBeLessThan(0.05);
  });
  it("of an arm that falls on its stop isn't given", () => {
    const r = run(setup({ limits: [{ joint: "pin", min: -60, max: 60 }] }), 0.5);
    expect(find(r, "pin/load").max).toBeUndefined();
    expect(Math.abs(find(r, "pin/position").last)).toBeCloseTo(60, 1);
  });
  it("at a corner of a course isn't given, on a frame or between two", () => {
    for (const at of [0.5, 0.51]) {
      const r = run(setup({ ...off, ...motor({ value: [[0, 0], [at, 60]] }) }), 0.8);
      expect(find(r, "pin/motor").max).toBeUndefined();
      expect(r.notes.join(" ")).toContain("changes speed at once");
    }
  });
  it("in a swing is the most of every step: m g (1 + …) at the bottom, between two frames", () => {
    // From level, at the bottom: weight + 2 × weight × (m d² / I).
    const m = 0.027, w = m * 9.80665, I = m * ((100 ** 2 + 10 ** 2) / 12 + 50 ** 2) * 1e-6, bottom = w * (1 + (2 * m * 0.05 ** 2) / I);
    expect(find(run(setup({}), 1), "pin/load").max! / bottom).toBeCloseTo(1, 2);
  });
  it("an angle at once, without a limit or a top speed, is refused in words", () => {
    expect(translateMotion(setup(motor({ value: 90 }))).blocked.join(" ")).toMatch(/at 90° at once.*endless torque/);
    expect(translateMotion(setup(motor({ value: [[0, 0], [1, 0], [1, 40]] }))).blocked.join(" ")).toMatch(/at 40° at once/);
    expect(translateMotion(setup(motor({ value: 90, top: 200 }))).blocked).toEqual([]);
  });
});

describe("2: a motor with a limit, told an angle", () => {
  for (const limit of [16, 19.9, 39.7, 132, 1000]) for (const gravity of [null, [0, 0, -1]]) it(`90° with ${limit} N·mm${gravity ? " against gravity" : ""}: gets there, goes less than 0.5° past, and stays`, () => {
    const r = run(setup({ gravity, ...motor({ value: -90, limit }) }), 2), p = find(r, "pin/position");
    expect(p.min!).toBeGreaterThan(-90.5);
    expect(p.last).toBeCloseTo(-90, 1);
    const v = r.frames.values["pin/position"]!;
    expect(Math.max(...v.slice(-25)) - Math.min(...v.slice(-25))).toBeLessThan(0.02);
    expect(Math.max(...r.frames.values["pin/motor"]!.map(Math.abs))).toBeLessThanOrEqual(limit * 1.0001);
  });
  it("down, where gravity pushes it on: not past either", () => {
    const r = run(setup(motor({ value: 80, limit: 16 })), 2), p = find(r, "pin/position");
    expect(p.max!).toBeLessThan(80.5);
    expect(p.last).toBeCloseTo(80, 1);
  });
  it("a course too fast for it: it lags, then settles", () => {
    const r = run(setup({ ...off, ...motor({ value: [[0, 0], [0.1, 60]], limit: 20 }) }), 1), v = r.frames.values["pin/position"]!;
    expect(v[5]!).toBeLessThan(59);
    expect(find(r, "pin/position").max!).toBeLessThan(60.3);
    expect(v.at(-1)!).toBeCloseTo(60, 1);
    expect(r.check!.off).toBeLessThan(1);
  });
  it("no faster than its top speed", () => {
    const r = run(setup({ ...off, ...motor({ value: 90, limit: 200, top: 300 }) }), 0.6);
    expect(find(r, "pin/speed").max!).toBeLessThan(300.1);
    expect(r.frames.values["pin/position"]![10]!).toBeGreaterThan(55); // 0.2 s
    expect(find(r, "pin/position").last).toBeCloseTo(90, 1);
  });
  it("too weak to hold it: it sinks, at its limit", () => {
    const r = run(setup(motor({ limit: HOLD / 2 })), 0.3);
    expect(find(r, "pin/position").last).toBeGreaterThan(20);
    expect(r.notes.join(" ")).toContain("not hold");
  });
});

describe("3: stops", () => {
  const limits = [{ joint: "pin", min: -30, max: 30 }];
  it("a course past a stop, without a limit, is refused; with one the stop holds", () => {
    const course: [number, number][] = [[0, 0], [1, 60]];
    expect(translateMotion(setup({ limits, ...motor({ value: course }) })).blocked.join(" ")).toMatch(/at 60°, past its stop \(-30 to 30°\)/);
    const r = run(setup({ limits, ...motor({ value: course, limit: 200 }) }), 1.5);
    expect(find(r, "pin/position").last).toBeCloseTo(30, 1);
    expect(find(r, "pin/motor").last).toBeCloseTo(200, 0);
  });
  it("a speed without a limit stands still at the stop", () => {
    const r = run(setup({ limits, ...motor({ drive: "speed", value: 90 }) }), 1);
    expect(find(r, "pin/position").last).toBeCloseTo(30, 1);
  });
  it("a motor without a limit that pushes one part into another fails the run in words", () => {
    const v = view([["base", base(), place()], ["arm", armPart(), place()]]);
    const i = input(v, pin, masses, { ...motor({ value: [[0, 0], [1, 60]] }), touch: [{ id: "t", a: "arm", b: "base" }] });
    const pieces = [boxPiece(v, "arm", [50, 0, 0], [100, 10, 10]), boxPiece(v, "base", [80, 0, -40], [20, 20, 20])];
    expect(() => runModel(mj, model(i), { seconds: 1, pieces })).toThrow(/inside each other.*has no limit/);
  });
});

describe("4: no power", () => {
  it("limit 0: it falls, gives 0, isn't at a limit, and the next order works", () => {
    const sim = new MotionSim(mj, model(setup(motor({}))));
    try {
      sim.step(0.1);
      expect(Math.abs(sim.read("pin").torque)).toBeCloseTo(HOLD, 1);
      sim.setMotor("pin", { angle: 0 }, 0);
      sim.step(0.1);
      expect(sim.read("pin")).toMatchObject({ torque: 0, atLimit: false });
      expect(sim.read("pin").position).toBeGreaterThan(20);
      sim.setMotor("pin", { angle: 0 }, 1000);
      sim.step(1);
      sim.step(0.1);
      expect(sim.read("pin").position).toBeCloseTo(0, 1);
      expect(Math.abs(sim.read("pin").torque)).toBeCloseTo(HOLD, 1);
      expect(() => sim.setMotor("pin", { angle: 0 }, -1)).toThrow(/0 or more/);
    } finally { sim.close(); }
  });
});

describe("5: limits stored for driving a joint", () => {
  const side = (angle: number) => mate("level", "angle", "arm:top", "base:end", { angle });
  const limitsOf = (design: number, l: { min: number; max: number }) => {
    const t = translateMotion({ ...input(arm(design), [...pin, side(design)], masses, { release: ["level"] }), driveLimits: { "mate:level": l } });
    return { limits: t.model.joints[0]!.limits, unused: t.unused };
  };
  it("of an angle mate at 0°, 45° and 180°: 20° one way and 70° the other", () => {
    for (const at of [0, 45, 180]) {
      const { limits, unused } = limitsOf(at, { min: at - 20, max: at + 70 });
      expect(unused).toEqual([]);
      expect([limits!.min, limits!.max].map(Math.abs).sort((a, b) => a - b).map((x) => Math.round(x * 100) / 100), `at ${at}°`).toEqual([20, 70]);
    }
  });
  it("of a free joint, 0 to 90°: the way it is driven by hand", () => {
    const t = translateMotion({ ...input(arm(), pin, masses), driveLimits: { "free:arm:0": { min: 0, max: 90 } } });
    expect(t.unused).toEqual([]);
    const l = t.model.joints[0]!.limits!;
    expect([l.min, l.max].map((x) => Math.round(Math.abs(x) * 100) / 100).sort((a, b) => a - b)).toEqual([0, 90]);
  });
  it("what can't be used is named", () => {
    const t = translateMotion({ ...input(arm(), pin, masses), driveLimits: { "free:arm:0": { min: 10, max: 90 } } });
    expect(t.model.joints[0]!.limits).toBeUndefined();
    expect(t.unused.join(" ")).toMatch(/drive limits of arm \(10 to 90\).*outside them/);
  });
});

describe("6: a program in lockstep", () => {
  it("lifting at 300°/s with an order every millisecond reads the load, whatever the engine's steps", () => {
    for (const speed of [undefined, 300]) {
      const sim = new MotionSim(mj, model(setup(motor({ limit: 60 }))));
      try {
        const got: number[] = [];
        let worst = 0; // each reading against the arm's weight where it stands
        for (let k = 1; sim.time < 0.24; k++) {
          sim.setMotor("pin", { angle: -0.3 * k, ...(speed ? { speed } : {}) }, 60);
          sim.step(0.001);
          const r = sim.read("pin");
          if (r.position < -55 && r.position > -65) { got.push(r.torque); worst = Math.max(worst, Math.abs(r.torque + HOLD * Math.cos(r.position * DEG))); }
          expect(Math.abs(r.torque)).toBeLessThan(60.01);
        }
        const mean = got.reduce((a, b) => a + b, 0) / got.length;
        expect(got.length).toBeGreaterThan(20);
        expect(mean, `speed ${speed}`).toBeCloseTo(-HOLD * Math.cos(60 * DEG), 0);
        expect(worst, `speed ${speed}`).toBeLessThan(0.2);
      } finally { sim.close(); }
    }
  });
  it("reads the mean over the step it was given, and refuses a jump without a limit or a speed", () => {
    const sim = new MotionSim(mj, model(setup({ ...off, ...motor({}) })));
    try {
      expect(() => sim.setMotor("pin", { angle: 10 })).toThrow(/no limit.*speed/);
      sim.setMotor("pin", { angle: 10, speed: 100 });
      sim.step(0.05);
      const I = 0.027 * ((100 ** 2 + 10 ** 2) / 12 + 50 ** 2) * 1e-6;
      // From rest to 100°/s within it: the mean is the turning it has gained, over the time.
      expect(sim.read("pin").torque / ((I * 100 * DEG) / 0.05) / 1000).toBeCloseTo(1, 2);
      sim.step(0.1);
      expect(sim.read("pin").position).toBeCloseTo(10, 2);
    } finally { sim.close(); }
  });
});

describe("7 and 8: energy, and the check at twice the step", () => {
  it("a loose part's run is checked too", () => {
    const r = drop(50);
    expect(r.check).toMatchObject({ joint: "cube" });
    expect(motionLines({ ...r, schemaVersion: 1, at: "", by: "", madeFrom: { design: "", setup: "" }, shapes: [] }).join(" ")).toContain("At twice the step cube");
  });
  const slider = (mates: MateDraftWithId[], more = {}) => input(view([["base", part("base", { rail: axis([0, 0, 0], Z), side: plane([0, 0, 0], Y), end: plane([0, 0, 0], Z) }), place()], ["block", part("block", { bore: axis([0, 0, 0], Z), side: plane([0, 10, 0], Y) }), place()]]), mates, { block: boxMass([0, 0, 0], [20, 20, 20], 1) }, more);
  const rail = [pin[0]!, mate("rail", "concentric", "block:bore", "base:rail"), mate("way", "angle", "block:side", "base:side", { angle: 0 })];
  it("a spring too stiff for the step: the run isn't to be trusted, and says so", () => {
    const r = run(slider(rail, { springs: [{ id: "s", joint: "rail", stiffness: 20 }] }), 0.5);
    expect(r.energy!.off).toBeGreaterThan(0.05);
    expect(motionLines({ ...r, schemaVersion: 1, at: "", by: "", madeFrom: { design: "", setup: "" }, shapes: [] }).join(" ")).toContain("don't trust this run");
  });
  it("a slot's ends are limits like any other: on the joint, and no word about kept energy", () => {
    const v = view([["base", part("base", { a: axis([0, 0, 0], Z), b: axis([40, 0, 0], Z), top: plane([0, 0, 0], Z), side: plane([0, 0, 0], Y) }), place()], ["peg", part("peg", { pin: axis([0, 0, 0], Z), foot: plane([0, 0, 0], [0, 0, -1]), side: plane([0, 0, 0], Y) }), place([10, 0, 0])]]);
    const i = input(v, [mate("ground", "ground", "base:top"), mate("slot", "slot", "peg:pin", "base:a", { b2: { instance: "base", ref: "ref:b" } }), mate("foot", "coincident", "peg:foot", "base:top"), mate("way", "angle", "peg:side", "base:side", { angle: 0 })], { peg: boxMass([0, 0, 2], [4, 4, 4], 1) }, { gravity: [1, 0, 0] });
    const m = model(i), l = m.joints[0]!.limits!;
    expect(l.from).toBe("the slot's ends");
    expect([l.min, l.max].map(Math.abs).sort((a, b) => a - b).map(Math.round)).toEqual([10, 30]);
    expect(runModel(mj, m, { seconds: 0.5 }).energy).toBeUndefined();
  });
  it("a block spinning about more than one axis: said", () => {
    const v = view([["base", base(), place()], ["ball", part("ball", { hole: axis([0, 0, 0], Y) }), place([0, 0, 50])]]);
    const r = runModel(mj, model(input(v, [pin[0]!], { ball: boxMass([0, 0, 0], [100, 40, 10], 1) })), { seconds: 0.2 });
    expect(r.notes.join(" ")).not.toContain("more than one axis"); // it only falls
    // A flap on the arm, its hinge along the arm, both swinging.
    const X: Vec3 = [1, 0, 0];
    const two = view([["base", base(), place()], ["arm", part("arm", { hole: axis([0, 0, 0], Y), face: plane([0, 5, 0], [0, -1, 0]), rod: axis([100, 0, 0], X), tip: plane([100, 0, 0], X) }), place()], ["flap", part("flap", { bore: axis([100, 0, 0], X), back: plane([100, 0, 0], [-1, 0, 0]) }), place()]]);
    const both = run(input(two, [...pin, mate("rod", "concentric", "flap:bore", "arm:rod"), mate("tip", "coincident", "flap:back", "arm:tip")], { ...masses, flap: boxMass([105, 30, 0], [10, 60, 5], 1) }), 1);
    expect(both.notes.join(" ")).toContain("more than one axis");
  });
  it("turning too fast to show is said", () => {
    expect(run(setup({ ...off, ...motor({ drive: "speed", value: 18000 }) }), 0.1).notes.join(" ")).toContain("playing it can't show");
  });
});

// The second review (docs/batch-46-reports/review-9b.md).
describe("second review, low: read, orders and very light parts", () => {
  it("between an order and the next step `read` still gives the last step's mean", () => {
    const sim = new MotionSim(mj, model(setup(motor({ limit: 60 }))));
    try {
      sim.step(0.1);
      const was = sim.read("pin");
      expect(Math.abs(was.torque)).toBeCloseTo(HOLD, 1);
      sim.setMotor("pin", { angle: 20, speed: 100 }, 5);
      expect(sim.read("pin")).toEqual(was);
      sim.step(0.001);
      expect(Math.abs(sim.read("pin").torque)).toBeLessThan(5.001);
    } finally { sim.close(); }
  });
  it("an order that isn't a number is refused, and the motor keeps the last one", () => {
    const sim = new MotionSim(mj, model(setup(motor({ limit: 60 }))));
    try {
      for (const x of [NaN, Infinity]) for (const o of [{ angle: x }, { angle: x, speed: 100 }, { speed: x }, { torque: x }]) expect(() => sim.setMotor("pin", o), JSON.stringify(o)).toThrow(/has to be a number/);
      sim.step(0.1);
      expect(sim.read("pin").position).toBeCloseTo(0, 2);
    } finally { sim.close(); }
  });
  it("the most a motor gives at a corner isn't given for a part of 12 mg either", () => {
    const light = (more: object, s = 1) => runModel(mj, model(input(arm(), pin, { arm: boxMass([50, 0, 0], [100, 10, 10], 0.0012) }, motor(more))), { seconds: s });
    expect(find(light({ value: [[0, 0], [1, -60]], limit: 14 * 0.00588 }, 1.2), "pin/motor").max).toBeUndefined();
    // Held still it is: its weight times its arm.
    expect(Math.abs(find(light({}, 0.2), "pin/motor").min!)).toBeCloseTo(0.00588, 4);
  });
});
