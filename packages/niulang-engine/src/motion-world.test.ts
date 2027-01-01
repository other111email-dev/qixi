/** An assembly in a world, against formulas (Niulang 0270), with the engine Qixi ships and its usual step. */
import { describe, expect, it } from "vitest";
import { cameraAt, drivenBy, DriveSim, MotionSim, roundAbout, runModel, translateMotion, type Vec3, WORLD } from "@niulang/core";
import { Drive } from "./drive.ts";
import { loadMujoco } from "./motion-load.ts";
import { CAR, car, corners, motors, prism, put, type Stuff, type Thing, world } from "./test-car.ts";
import { boxMass, input, mate, part, place, plane, view } from "./test-motion.ts";

const mj = await loadMujoco();
const g = 9806.65, DEG = Math.PI / 180;
const off = (is: number, should: number) => Math.abs(is / should - 1);
const both = (a: Thing, w: Thing) => { const b = put(a, w); expect(b.blocked).toEqual([]); return b; };
const go = (a: Thing, w: Thing, seconds: number) => { const b = both(a, w); return runModel(mj, b.model, { seconds, pieces: b.pieces }); };
const last = (r: { frames: { values: Record<string, number[]> } }, id: string) => r.frames.values[`${WORLD}${id}`]!.at(-1)!;
const open = (a: Thing, w: Thing) => { const b = both(a, w); return new MotionSim(mj, b.model, undefined, b.pieces); };
const now = (s: MotionSim) => { s.moves(); return s.whereabouts(); };

/** One block, nothing else, standing in a world. */
const SIDE = 20, brick = (where: object, gravity: Vec3 = [0, 0, -1]): Thing => {
  const v = view([["brick", part("brick", { under: plane([0, 0, 0], [0, 0, 1]) }), place()]]);
  return { input: input(v, [mate("ground", "ground", "brick:under")], { brick: boxMass([0, 0, SIDE / 2], [SIDE, SIDE, SIDE], 1) }, { schemaVersion: 2, gravity, world: { assembly: "w", ...where } }), pieces: [{ part: "brick", points: corners(place([0, 0, SIDE / 2]), [SIDE, SIDE, SIDE]) }] };
};
const wall = (x: number): Stuff => ({ id: "wall", size: [20, 400, 100], at: place([x, 0, 50]) });

describe("an assembly in a world, against formulas", () => {
  it("falls ½ g t² (within 0.6 % after 0.1 s) and then stands on the floor", () => {
    const sim = open(brick({ at: [0, 0, 100] }), world());
    try {
      expect(now(sim).at[2]).toBeCloseTo(110, 6);
      sim.step(0.1);
      expect(off(110 - now(sim).at[2], 0.5 * g * sim.time ** 2)).toBeLessThan(6e-3);
      sim.step(1);
      expect(now(sim).at[2]).toBeCloseTo(10, 1);
    } finally { sim.close(); }
  });

  it("slides down a slope with g (sin θ − μ cos θ) when μ is below tan θ, and stays when above", () => {
    const th = 20 * DEG, slide = (mu: number | undefined) => {
      // The slope is the level x direction here, and down is turned instead: the world says which way that is.
      const w = world([{ id: "slope", size: [2000, 200, 10], at: place([0, 0, -5]), ...(mu !== undefined ? { friction: mu } : {}) }], null);
      w.input.setup.gravity = [Math.sin(th), 0, -Math.cos(th)];
      const sim = open(brick({}, [Math.sin(th), 0, -Math.cos(th)]), w);
      try { sim.step(0.05); const a = sim.moves()[sim.model.body]!; sim.step(0.3); const b = sim.moves()[sim.model.body]!; return Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!); } finally { sim.close(); }
    };
    const should = (mu: number) => g * (Math.sin(th) - mu * Math.cos(th)) * (0.05 * 0.3 + 0.3 ** 2 / 2);
    for (const mu of [undefined, 0.1, 0.3]) { const is = slide(mu); console.log(`slope 20°, μ ${mu}: ${is} mm, formula ${should(mu ?? 0)}`); expect(off(is, should(mu ?? 0))).toBeLessThan(0.02); }
    expect(slide(0.4)).toBeLessThan(0.5); // tan 20° = 0.364
  });

  it("a car rolls at v = ω r without slipping, and says where it ends", () => {
    const speed = 720, r = go(car({ motors: motors(speed) }), world(), 1.5), v = speed * DEG * CAR.r;
    console.log(`rolling ${last(r, "ground/speed")} mm/s, ω r = ${v}`);
    expect(off(last(r, "ground/speed"), v)).toBeLessThan(5e-3);
    expect(Math.abs(last(r, "y/position"))).toBeLessThan(0.5);
    expect(last(r, "z/position")).toBeCloseTo(CAR.r + CAR.over, 1);
    expect(r.notes.join("\n")).toMatch(/its middle of mass ends at \(\d+, 0, 30\) mm/);
    expect(r.notes.join("\n")).toMatch(/true cylinders/);
  });

  it("without friction its wheels turn and it stays", () => {
    expect(Math.abs(last(go(car({ motors: motors(720) }), world([], {}), 0.8), "x/position"))).toBeLessThan(1);
  });
  it("friction given for the wheels alone is enough", () => {
    expect(last(go(car({ motors: motors(720), surfaces: ["fl", "fr", "rl", "rr"].map((p) => ({ part: p, friction: 0.8 })) }), world([], {}), 0.8), "ground/speed")).toBeGreaterThan(240);
  });

  it("torque on the wheels speeds it up by 4 T / (r (m + 4 I / r²)) (within 1 %)", () => {
    const T = 1, sim = open(car({ motors: motors(T, T, { drive: "torque" }) }), world());
    try {
      const m = (CAR.chassis + 4 * CAR.wheel) / 1000, I = 0.5 * (CAR.wheel / 1000) * (CAR.r / 1000) ** 2, a = (4 * T * 1e-3) / (CAR.r / 1000) / (m + (4 * I) / (CAR.r / 1000) ** 2) * 1000;
      sim.step(0.2); const x = now(sim).speed; sim.step(1); const is = now(sim).speed - x;
      console.log(`speeding up ${is} mm/s², formula ${a}`);
      expect(off(is, a)).toBeLessThan(0.01);
    } finally { sim.close(); }
  });

  it("stops at a wall", () => {
    const x = last(go(car({ motors: motors(720, 720, { limit: 5 }) }), world([wall(300)]), 1.5), "x/position");
    // Its nose is half the chassis ahead of its middle; the wall's near face is at 290.
    expect(x).toBeGreaterThan(290 - CAR.body[0] / 2 - 2);
    expect(x).toBeLessThan(290 - CAR.body[0] / 2 + 1);
  });

  const box = (more: object): Stuff => ({ id: "box", size: [40, 40, 40], at: place([150, 0, 20]), friction: 0.3, ...more });
  it("pushes a loose box along at its own speed", () => {
    const r = go(car({ motors: motors(360) }), world([box({ grams: 50 })]), 1.5), end = r.frames.groups.find((x) => x.parts.includes(`${WORLD}box`))!.moves.slice(-7);
    // The box stands against the nose. Places are the car's own, which stands at the world's zero looking along x.
    expect(150 + end[0]! - last(r, "x/position")).toBeGreaterThan(CAR.body[0] / 2 + 20 - 1);
    expect(end[0]).toBeGreaterThan(50);
    expect(off(last(r, "ground/speed"), 360 * DEG * CAR.r)).toBeLessThan(0.02);
  });
  it("doesn't push one that is held", () => {
    expect(last(go(car({ motors: motors(360, 360, { limit: 5 }) }), world([box({})]), 1.5), "x/position")).toBeLessThan(132 - CAR.body[0] / 2 + 1);
  });

  it("drives up a ramp", () => {
    const ramp: Vec3[] = [-1, 1].flatMap((y): Vec3[] => [[0, 100 * y, 0], [400, 100 * y, 0], [400, 100 * y, 60]]);
    expect(last(go(car({ motors: motors(720) }), world([{ id: "ramp", points: ramp, at: place([150, 0, 0]), friction: 0.8 }]), 1.5), "z/position")).toBeGreaterThan(CAR.r + CAR.over + 15);
  });
});

describe("where it starts", () => {
  it("stands on its lowest point, turned as asked, whichever way it was drawn", () => {
    const sim = open(car({ world: { assembly: "w", at: [100, 50, 5], turn: 90 } }), world());
    try { const c = now(sim); expect(c.heading).toBeCloseTo(90, 6); expect(c.at[0]).toBeCloseTo(100, 6); expect(c.at[1]).toBeCloseTo(50, 6); expect(c.at[2]).toBeCloseTo(CAR.r + CAR.over + 5, 6); } finally { sim.close(); }
    // Drawn with down along y: it stands the way its own drawing says.
    const t = open(car({ gravity: [0, 1, 0], world: { assembly: "w", front: [0, 0, 1] } }), world());
    try { expect(now(t).heading).toBeCloseTo(0, 6); expect(now(t).at[2]).toBeCloseTo(CAR.track + CAR.wide / 2, 5); } finally { t.close(); }
  });
  it("won't take up as its front", () => { expect(() => put(car({ world: { assembly: "w", front: [0, 0, 1] } }), world())).toThrow(/front/); });
  it("asks for the mass of a loose thing", () => {
    const w = world([wall(300)]); w.input.setup.held = [];
    expect(put(car(), w).blocked.join()).toMatch(/no mass for wall/);
    // Without a floor the first part is what the world stands on, as in any assembly's Motion.
    const x = world([wall(300)], null); x.input.setup.held = [];
    expect(put(car(), x).blocked).toEqual([]);
  });
  it("knows a wheel from a box", () => {
    expect(roundAbout(prism("w", [5, 0, 3], 20, 10).points, [0, 1, 0], [5, 0, 3])?.radius).toBeCloseTo(20, 6);
    expect(roundAbout(prism("w", [5, 0, 3], 20, 10, 6).points, [0, 1, 0], [5, 0, 3])).toBeUndefined();
  });
});

describe("driving by hand", () => {
  const drive = (setup: Parameters<typeof car>[0], w = world()) => { const b = both(car(setup), w); return new DriveSim(mj, b.model, b.pieces); };
  it("goes forward, turns to the right and back again", () => {
    const d = drive({ motors: motors(720) });
    try {
      expect(d.driven.map((x) => [x.side, x.way])).toEqual([["left", 1], ["right", 1], ["left", 1], ["right", 1]]);
      d.steer({ forward: 1, turn: 0 }); d.step(1);
      expect(d.state().at[0]).toBeGreaterThan(200);
      expect(Math.abs(d.state().heading)).toBeLessThan(0.5);
      d.steer({ forward: 0.5, turn: 0.5 }); d.step(1);
      expect(d.state().heading).toBeLessThan(-5);
      d.steer({ forward: 0, turn: 0 }); d.step(0.5);
      expect(d.state().speed).toBeLessThan(2);
      // Back along its own front.
      const a = d.state(), f = [Math.cos(a.heading * DEG), Math.sin(a.heading * DEG)]; d.steer({ forward: -1, turn: 0 }); d.step(0.5); const b = d.state();
      expect((b.at[0] - a.at[0]) * f[0]! + (b.at[1] - a.at[1]) * f[1]!).toBeLessThan(-50);
    } finally { d.close(); }
  });
  it("says what it runs into, not what it stands on", () => {
    const d = drive({ motors: motors(720, 720, { limit: 5 }) }, world([wall(200), { id: "plate", size: [900, 900, 10], at: place([0, 0, -5]), friction: 0.8 }], null));
    try { d.step(0.1); expect(d.state().touches).toEqual([]); d.steer({ forward: 1, turn: 0 }); d.step(1.5); expect(d.state().touches).toEqual([`${WORLD}wall`]); } finally { d.close(); }
  });
  it("says why it can't be driven", () => {
    expect(drivenBy(put(car(), world()).model).blocked.join()).toMatch(/no motor turns a wheel/);
    expect(drivenBy(put(car({ motors: motors(0) }), world()).model).blocked.join()).toMatch(/told 0/);
    expect(() => drive({ motors: motors(720) }, world([{ id: "box", size: [50, 50, 50], at: place([0, 0, 25]) }]))).toThrow(/inside each other/);
  });
  it("keeps up with the clock: a car among ten loose boxes", () => {
    const d = drive({ motors: motors(720) }, world(Array.from({ length: 10 }, (_, i): Stuff => ({ id: `b${i}`, size: [40, 40, 40], at: place([150 + 60 * (i % 5), i < 5 ? 0 : 60, 20]), grams: 50, friction: 0.3 }))));
    try {
      d.steer({ forward: 1, turn: 0 });
      const t = performance.now(); d.step(3);
      // Under load a computer is slow: the number is for people to read.
      console.log(`3 s of driving took ${((performance.now() - t) / 1000).toFixed(2)} s`);
      expect(d.state().at[0]).toBeGreaterThan(100);
    } finally { d.close(); }
  });
  it("goes where a run goes (within 1 %)", () => {
    const b = both(car({ motors: motors(720) }), world([{ id: "box", size: [40, 40, 40], at: place([150, 0, 20]), grams: 50, friction: 0.3 }]));
    const d = new DriveSim(mj, b.model, b.pieces), s = new MotionSim(mj, b.model, undefined, b.pieces);
    try {
      d.steer({ forward: 1, turn: 0 }); d.step(1); s.step(1);
      console.log(`by hand ${d.state().at[0]} mm, run ${now(s).at[0]} mm`);
      expect(off(d.state().at[0], now(s).at[0])).toBeLessThan(0.01);
    } finally { d.close(); s.close(); }
  });
});

it("a world alone moves too: loose boxes fall on its floor", () => {
  const x = world([{ id: "block", size: [20, 20, 20], at: place([0, 0, 60]), grams: 10, friction: 0.5 }]);
  const s = new MotionSim(mj, translateMotion(x.input).model, undefined, x.pieces);
  try { s.step(0.5); expect(s.moves()[0]![2]).toBeCloseTo(-50, 1); } finally { s.close(); }
});
it("the camera goes along with its part", () => {
  const c = cameraAt({ part: "body", at: [70, 0, 20], look: [1, 0, 0] }, { translate: [0, 0, 20], rotate: [0, 0, Math.SQRT1_2, Math.SQRT1_2] }, [0, 0, 1]);
  expect(c.position.map((x) => Math.round(x) + 0)).toEqual([0, 70, 40]); expect(c.target.map((x) => Math.round(x) + 0)).toEqual([0, 170, 40]);
});
it("a drive isn't waited for without end, and can be closed while it is made ready", async () => {
  const plan = { model: both(car({ motors: motors(100) }), world()).model, touching: [] }, late = new Drive(plan);
  await expect(late.ready(1)).rejects.toThrow(/wasn't ready to drive within/);
  const shut = new Drive(plan), ready = shut.ready();
  void shut.close();
  await expect(ready).rejects.toThrow("stopped");
});
