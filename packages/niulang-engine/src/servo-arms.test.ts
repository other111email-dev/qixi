/**
 * An Arduino program, its circuit and an arm in one run (Q0066), without a page: servo-tone.hex in the emulated chip, the
 * schematic knob_arm (a servo behind 1 ohm of its 6 V supply), and MuJoCo turning a plain box on a pin. Every number is
 * against the one worked out by hand in the test.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type ArmPlan, type ArmsPlan, type MotionSim, ServoArmsSim, translateMotion } from "@niulang/core";
import { boardsOf, FIRMWARE_CLOCK_HZ as HZ, type LiveServo, type QuickNetlist, quickNetlist, type ServoData, servoData } from "@zhinu/core";
import { importKicadSchematic } from "../../kicad-io/src/index.ts";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { LiveRun } from "../../server/src/code/live-run.ts";
import { loadMujoco } from "./motion-load.ts";
import { axis, boxMass, input, mate, part, place, plane, view } from "./test-motion.ts";

const REPO = join(import.meta.dirname, "../../..");
const G = 9.80665, Y: [number, number, number] = [0, 1, 0];
/** The box: 100 x 10 x 10 mm, its middle 50 mm from the pin. */
const cm3 = 10, reach = 50;
let net: QuickNetlist, data: ServoData, mj: Awaited<ReturnType<typeof loadMujoco>>;
const hex = readFileSync(join(REPO, "fixtures/firmware/servo-tone.hex"), "utf8");
const open: { close(): void }[] = [];
afterEach(() => { for (const x of open.splice(0)) x.close(); });
beforeAll(async () => {
  const dir = join(REPO, "fixtures/kicad/knob_arm");
  const project = await importKicadSchematic("knob_arm.kicad_sch", async (f) => readFileSync(join(dir, f), "utf8"));
  net = quickNetlist(project, boardsOf(project)[0]!.symbol);
  data = net.parts.find((p) => p.kind === "servo")!.data;
  mj = await loadMujoco();
});

/** The box at rest level at the servo's 0 deg and straight up at 90. */
function plan(density: number, more: Partial<ArmsPlan> = {}, arm: Partial<ArmPlan> = {}): ArmsPlan {
  const v = view([
    ["base", part("base", { pin: axis([0, 0, 0], Y), side: plane([0, 5, 0], Y), end: plane([0, 0, 0], [0, 0, 1]) }), place()],
    ["arm", part("arm", { hole: axis([0, 0, 0], Y), face: plane([0, 5, 0], [0, -1, 0]) }), place()],
  ]);
  const t = translateMotion(input(v, [mate("ground", "ground", "base:end"), mate("pin", "concentric", "arm:hole", "base:pin"), mate("side", "coincident", "arm:face", "base:side")],
    { arm: boxMass([reach, 0, 0], [100, 10, 10], density) }, { motors: [{ id: "servo-M1", joint: "pin", drive: "angle", value: 0, limit: 1 }] }));
  if (!t.model) throw new Error(t.blocked.join("; "));
  return { arms: [{ ref: "M1", data, joint: "pin", zero: 0, way: -1, in: 0, ...arm }], assemblies: [{ id: "mech", title: "Box on a pin", model: t.model, pieces: [] }], notes: [], ...more };
}
/** The torque (N·mm) the box asks for at the servo's angle. */
const asks = (density: number, deg: number) => ((density * cm3) / 1000) * G * reach * Math.cos((deg * Math.PI) / 180);
function start(density: number, more: Partial<ArmsPlan> = {}) {
  const arms = new ServoArmsSim(mj, plan(density, more));
  open.push(arms);
  const run = new LiveRun({ id: "t", program: "t", hex, net, lines: [], vars: [], notes: [] }, undefined, arms);
  return run;
}
const servo = (r: LiveRun) => r.state("paused", 1).parts["M1"]!.servo as LiveServo;
const to = (r: LiveRun, t: number) => { r.run(t * HZ, false, false); return servo(r); };
const mean = (x: { t: number[]; y: number[] }) => { let a = 0; for (let i = 1; i < x.t.length; i++) a += ((x.y[i]! + x.y[i - 1]!) / 2) * (x.t[i]! - x.t[i - 1]!); return a / (x.t.at(-1)! - x.t[0]!); };
/** The knob for an angle: this program's pulse is 500 us and 2000 us over the knob's travel; 900 to 2100 us are 0 to 120 deg. */
const knob = (r: LiveRun, deg: number) => r.input("RV1", { kind: "position", value: (400 + 10 * deg) / 2000 });

describe("a program, its circuit and an arm in one run", () => {
  it("holds the box where it is asked, with the torque, current and voltage worked out by hand", () => {
    const r = start(7.85), s = to(r, 1.5);
    expect(Math.abs(s.angle! - s.command!)).toBeLessThan(1.5);
    expect(s.angle!).toBeLessThan(5);
    const load = asks(7.85, s.angle!); // 78.5 g at 50 mm: 38.5 N·mm level
    expect(s.load! / load).toBeCloseTo(1, 2);
    // By hand: I = rest + (stall - rest) x torque / stall torque, each at the voltage behind the 1 ohm: V = 6 - I.
    let i = 0;
    for (let k = 0; k < 50; k++) { const v = 6 - i, f = (v - 4.8) / 1.2; i = 0.006 + (0.7 + 0.1 * f - 0.006) * (load / (127.5 + 19.6 * f)); }
    expect(s.amps!).toBeCloseTo(i, 2);
    const v = r.traces(1.4, 1.5, ["SERVO_V"], 100)[0]!;
    expect(v.y.at(-1)! + s.amps!).toBeCloseTo(6, 2);
    expect(s.arm).toMatchObject({ doing: "following", assembly: "mech" });
  }, 60_000);

  it("a slow lift: the current is the one the torque worked out by hand asks for, and the work is the height gained", () => {
    const r = start(7.85);
    to(r, 1);
    const T = 4;
    for (let k = 1; k <= 200; k++) { knob(r, (80 * k) / 200); to(r, 1 + (T * k) / 200); }
    const at = (names: string[], t: number, w: number) => r.traces(t - w / 2, t + w / 2, names, 5000).map((x) => mean(x));
    // It moves a dead band at a time, so each number is the mean over half a second.
    const rows: number[][] = [];
    for (let t = 1.5; t <= 4.6; t += 0.5) {
      const [a, load, amps, v] = at(["angle(M1)", "torque(M1)", "I(M1)", "supply(M1)"], t, 0.5) as [number, number, number, number], f = (v - 4.8) / 1.2;
      const hand = asks(7.85, a), byHand = (base: number) => base + (0.7 + 0.1 * f - base) * (hand / (127.5 + 19.6 * f));
      rows.push([a, load, hand, amps, byHand(0.006), byHand(0.12)]);
      expect(Math.abs(load - hand)).toBeLessThan(2.5);
      // Between that of a servo at rest and that of one that turns all the time.
      expect(amps).toBeGreaterThan(byHand(0.006) - 0.01);
      expect(amps).toBeLessThan(byHand(0.12) + 0.01);
    }
    if (process.env["SHOW"]) console.log("deg, N·mm, by hand, A, by hand at rest, turning\n" + rows.map((x) => x.map((y) => y.toFixed(3)).join("  ")).join("\n"));
  }, 60_000);

  it("the motor's work is the height gained and the movement (energy)", () => {
    const arms = new ServoArmsSim(mj, plan(7.85));
    open.push(arms);
    const sim = (arms as unknown as { sims: MotionSim[] }).sims[0]!, e0 = sim.energy(), E = (e: typeof e0) => e.still + e.moving;
    let work = 0, last = arms.start()[0]!.angle, off = 0;
    for (let i = 0; i < 1500; i++) {
      const p = Math.floor(i / 20), a = arms.step(i / 1000, new Map([["M1", { volts: 6, powered: true, target: { angle: Math.min(80, 2 * p), at: p * 0.02 } }]]))[0]!.angle;
      work += (-sim.read("pin").torque * (a - last) * Math.PI) / 180e3; // J
      last = a;
      off = Math.max(off, Math.abs(E(sim.energy()) - E(e0) - work));
    }
    const height = (asks(7.85, 0) / 1000) * Math.sin((last * Math.PI) / 180);
    if (process.env["SHOW"]) console.log("work", work, "J; m g h", height, "J; off at most on the way", off);
    expect(work / height).toBeCloseTo(1, 2);
    expect(off / height).toBeLessThan(0.02);
  });

  it("a heavy box stalls it where its load is more than its stall torque, and the supply sags", () => {
    // 300 g at 50 mm is 147 N·mm level: more than it has behind 1 ohm. Hanging from +75 deg it can be lowered, not held level.
    const r = start(30), s = to(r, 2.5);
    if (process.env["SHOW"]) console.log("heavy", s, r.state("paused", 1).events);
    const volts = 6 - s.amps!, f = (volts - 4.8) / 1.2, most = 127.5 + 19.6 * f;
    expect(s.arm!.most!).toBeCloseTo(most, 0);
    // By hand, it stands where 147 N·mm x cos(angle) is what it has.
    expect(Math.abs(s.angle!)).toBeCloseTo((Math.acos(most / asks(30, 0)) * 180) / Math.PI, 0);
    expect(Math.abs(s.load!) / most).toBeGreaterThan(0.97);
    knob(r, 60);
    const b = to(r, 4);
    expect(b.arm!.doing).toBe("stalled");
    expect(b.amps!).toBeCloseTo(0.7 + (0.1 * (6 - b.amps! - 4.8)) / 1.2, 1);
  }, 60_000);

  it("half the engine's step, and half the time between the two, give the same move", () => {
    const go = (more: Partial<ArmsPlan>) => { const r = start(15, more); to(r, 0.5); knob(r, 80); to(r, 1.5); return r.traces(0.5, 1.5, ["angle(M1)", "I(M1)"], 100_000); };
    const val = (x: { t: number[]; y: number[] }, t: number) => { let i = x.t.findIndex((q) => q >= t); if (i < 0) i = x.t.length - 1; return x.y[i]!; };
    const a = go({}), b = go({ step: 0.00025 }), c = go({ every: 0.0005 });
    const off = (p: typeof a, k: number) => { let w = 0; for (let t = 0.5; t < 1.5; t += 0.01) w = Math.max(w, Math.abs(val(a[k]!, t) - val(p[k]!, t))); return w; };
    if (process.env["SHOW"]) console.log("half engine step: deg, A", off(b, 0), off(b, 1), "; half exchange", off(c, 0), off(c, 1));
    expect(off(b, 0)).toBeLessThan(1);
    expect(off(c, 0)).toBeLessThan(1.5);
  }, 120_000);

  it("going back and running again is the same run to the last digit; a knob turned then makes another future", () => {
    const r = start(15);
    to(r, 0.5);
    knob(r, 100);
    const one = to(r, 1.2);
    r.goTo(0.62 * HZ);
    expect(servo(r)).not.toEqual(one);
    expect(to(r, 1.2)).toEqual(one);
    r.goTo(0.62 * HZ);
    knob(r, 20);
    expect(to(r, 1.2).angle).not.toBeCloseTo(one.angle!, 0);
    expect(() => r.input("M1", { kind: "arm", value: 3 })).toThrow(/turns an assembly in this run/);
  }, 60_000);

  it("runs faster than the clock", () => {
    const r = start(7.85), t0 = performance.now();
    to(r, 5);
    const took = (performance.now() - t0) / 1000;
    if (process.env["SHOW"]) console.log(`5 s of the run took ${took.toFixed(2)} s`);
    expect(took).toBeLessThan(30);
  }, 60_000);

  it("tells when the arm arrived, not later, and how much later than without a load", () => {
    const r = start(7.85);
    to(r, 1);
    knob(r, 40);
    to(r, 1.5);
    const [e, ...more] = r.state("paused", 1).events!;
    expect(more).toEqual([]);
    expect(e!.text).toMatch(/^reached 42° from 1° in .* later than without a load$/); // 42: the program's pulse is 16 us long
    // It arrived in that very moment: there now, still on its way 20 ms before.
    r.goTo(Math.round((e!.t + 0.002) * HZ));
    expect(Math.abs(servo(r).angle! - 41.59)).toBeLessThan(1.1);
    r.goTo(Math.round((e!.t - 0.02) * HZ));
    expect(servo(r).angle!).toBeLessThan(40);
  }, 60_000);

  it("a pulse that gives no angle and a supply that gives no figure are no orders: the arm hangs, and a good pulse takes it up again", () => {
    const arms = new ServoArmsSim(mj, plan(7.85));
    open.push(arms);
    const go = (t0: number, volts: number, angle: number) => { let a = 0; for (let i = 0; i < 300; i++) a = arms.step(t0 + i / 1000, new Map([["M1", { volts, powered: true, target: { angle, at: t0 + Math.floor(i / 20) * 0.02 } }]]))[0]!.angle; return a; };
    expect(go(0, 6, 20)).toBeCloseTo(20, 1);
    for (const [t, volts, angle] of [[0.3, 6, NaN], [0.6, NaN, 20]] as const) {
      expect(Number.isFinite(go(t, volts, angle))).toBe(true);
      expect(arms.state().arms["M1"]!.doing).toBe("limp");
    }
    expect(go(0.9, 6, 20)).toBeCloseTo(20, 0);
    expect(arms.state().arms["M1"]!.doing).toBe("following");
  });

  it("how the run is cut into slices, which is how fast the computer is, changes nothing", () => {
    const end = 0.6 * HZ;
    const sliced = (next: () => number) => {
      const r = start(30);
      knob(r, 30);
      while (r.emu.cycles < end) r.run(Math.min(end, r.emu.cycles + next()), true, false);
      // Not the means a paused state shows of a pulsing pin: those are over a window that begins at a slice.
      const { sims, s } = (r as unknown as { arms: ServoArmsSim }).arms.save();
      return { cycles: r.emu.cycles, volts: [...r.emu.quick.v], memory: [...r.emu.cpu.data], servo: servo(r), events: r.state("paused", 1).events, s, arm: sims.map(({ q, v, warm, time }) => ({ q, v, warm, time })) };
    };
    const whole = sliced(() => end);
    let seed = 1;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    // Up to a millisecond each, as the worker does, of any length.
    expect(sliced(() => 1 + Math.floor(random() * 0.001 * HZ))).toEqual(whole);
  }, 60_000);

  /** The arms alone, told an angle each 20 ms by `angle(t)`, at 6 V. */
  function alone(density: number, more: Partial<ArmsPlan> = {}, arm: Partial<ArmPlan> = {}) {
    const arms = new ServoArmsSim(mj, plan(density, more, arm));
    open.push(arms);
    let i = 0, last: ReturnType<ServoArmsSim["step"]>[number] | undefined;
    const go = (until: number, angle: (t: number) => number, now: { volts?: number; powered?: boolean; fell?: number } = {}) => {
      for (; i < Math.round(until / arms.every); i++) {
        const t = i * arms.every, at = Math.floor(t / 0.02 + 1e-9) * 0.02;
        last = arms.step(t, new Map([["M1", { volts: 6, powered: true, ...now, ...(now.powered === false || now.fell !== undefined ? {} : { target: { angle: angle(at), at } }) }]]))[0]!;
      }
      return { ...last!, ...arms.state().arms["M1"]!, events: arms.state().events.map((e) => e.text) };
    };
    return { arms, go };
  }

  it("the arm's clock is the run's, whatever step Motion is set to", () => {
    const angles = [0.0005, 0.0003, 0.0007, 0.002, 0.005].map((step) => {
      const { arms, go } = alone(7.85, { step }), r = go(0.3, () => 60);
      expect(arms.save().sims[0]!.time).toBeCloseTo(0.3, 9);
      const said = /^reached 60° from 0° in ([\d.]+) s/.exec(r.events.at(-1)!);
      return Number(said![1]);
    });
    for (const t of angles) expect(Math.abs(t - angles[0]!)).toBeLessThan(0.006);
  }, 60_000);

  it("\"later than without a load\" is against the last angle asked for, also in a sweep and after a stall", () => {
    // 6 deg every 20 ms to 90: the last order ends at 0.32 s, and the arm is there just after.
    const sweep = alone(7.85).go(1, (t) => Math.min(90, 6 * (1 + Math.round(t / 0.02))));
    expect(sweep.events.at(-1)).toMatch(/^reached 90° from \d° in 0\.3\d* s, as fast as without a load$/);
    // The other way round while on the way up: the move told is the one down.
    const { go } = alone(7.85);
    go(0.08, () => 80);
    expect(go(1, () => 0).events.at(-1)).not.toMatch(/80°/);
    // Stalled for 2 s, then told to go down: that move began then.
    const h = alone(40);
    expect(h.go(2, () => 60).doing).toBe("stalled");
    const down = h.go(3, () => -60), said = /^reached -60° from (-?\d+)° in ([\d.]+) s/.exec(down.events.at(-1)!);
    expect(said, down.events.join("; ")).not.toBeNull();
    expect(Number(said![1])).toBeLessThan(-10);
    expect(Number(said![2])).toBeLessThan(0.9);
    expect(down.behind).toBeLessThan(2);
    expect(down.doing).toBe("following");
  }, 60_000);

  it("pulses that tremble take nothing from how much later a slow arm is, nor does a tremble in a stall begin a move", () => {
    const loose = { ...data };
    delete loose.dead;
    const n = (t: number) => Math.round(t / 0.02);
    const late = (angle: (t: number) => number, arm: Partial<ArmPlan> = {}) => {
      const { events } = alone(24.5, {}, arm).go(1.5, angle), said = /^reached 6[01]° from 0° in ([\d.]+) s, ([\d.]+) s later than without a load$/.exec(events.at(-1) ?? "");
      expect(said, events.join("; ")).not.toBeNull();
      return Number(said?.[2]);
    };
    // 245 g from 0 to 60 deg: steady; 1.5 us either way at a servo whose dead band isn't given; 1.2 deg now and then with one of 1 deg.
    const steady = late(() => 60);
    expect(steady).toBeGreaterThan(0.2);
    expect(Math.abs(late((t) => 60 + (n(t) % 2 ? 0.15 : -0.15), { data: loose }) - steady)).toBeLessThan(0.03);
    expect(Math.abs(late((t) => 60 + (n(t) % 5 === 4 ? 1.2 : 0)) - steady)).toBeLessThan(0.03);
    // A sweep with a tremble on it is still told against its end.
    expect(alone(7.85, {}, { data: loose }).go(1, (t) => Math.min(90, 6 * (1 + n(t))) + (n(t) % 2 ? 0.15 : -0.15)).events.at(-1)).toMatch(/^reached 90° from \d° in 0\.3\d* s, as fast as without a load$/);
    // Stalled with trembling pulses: one move since it was asked, so it stays that far behind.
    const h = alone(40, {}, { data: loose }).go(2, (t) => 60 + (n(t) % 2 ? 0.15 : -0.15));
    expect(h.doing).toBe("stalled");
    expect(h.behind).toBeGreaterThan(30);
  }, 60_000);

  it("goes to its angle and not past it, unless its load leaves it too little to brake with: then \"reached\" is told when it is back", () => {
    /** Each ms: how far past `to` it is, the way it goes; and when "reached" was told (ms). */
    const move = (density: number, from: number, to: number) => {
      const { go } = alone(density), past: number[] = [];
      go(1, () => from);
      let told = -1;
      for (let i = 1; i <= 1500; i++) {
        const r = go(1 + i / 1000, () => to);
        past.push(Math.sign(to - from) * (r.angle - to));
        if (told < 0 && r.events.at(-1)?.startsWith(`reached ${to}°`)) told = i - 1;
      }
      return { most: Math.max(...past), told, after: past.slice(told) };
    };
    for (const [density, from, to] of [[7.85, 0, 40], [7.85, 100, 0], [15, 0, 100]] as const) {
      const m = move(density, from, to);
      expect(m.most).toBeLessThan(0.01);
      expect(m.told).toBeGreaterThan(0);
    }
    // 250 g asks 123 of its 147 N·mm: what is left can't stop it on the way down.
    const m = move(25, 100, 0);
    expect(m.most).toBeGreaterThan(5);
    expect(m.told).toBeGreaterThan(0);
    for (const p of m.after) expect(Math.abs(p)).toBeLessThan(1.001);
  }, 60_000);

  it("without a stall current what it draws stays blank, in the state and the plot, and the supply has its current without load", () => {
    const lacks = { ...data };
    delete lacks.stall;
    const arms = new ServoArmsSim(mj, plan(30, {}, { data: lacks }));
    open.push(arms);
    const r = new LiveRun({ id: "t", program: "t", hex, net: { ...net, parts: net.parts.map((p) => (p.kind === "servo" ? { ...p, data: lacks } : p)) }, lines: [], vars: [], notes: [] }, undefined, arms);
    const s = to(r, 2);
    expect(s.arm!.doing).toBe("stalled");
    expect(s.amps).toBeUndefined();
    expect(r.traces(1.5, 2, ["I(M1)"], 100)[0]?.y ?? []).toEqual([]);
    expect(r.traces(1.5, 2, ["supply(M1)"], 100)[0]!.y.at(-1)).toBeCloseTo(6 - 0.006, 2);
    expect(r.state("paused", 1).notes.join(" ")).toMatch(/stall current isn't given, so what it draws under load isn't known: the circuit has its current without load/);
  }, 60_000);

  it("says when its supply is outside its data sheet's voltages, and when the supply fell too low", () => {
    const loose = { ...data };
    delete loose.supply;
    expect(alone(7.85, {}, { data: loose }).go(0.3, () => 30, { volts: 2 }).words).toMatch(/2 V is below the 4.8 V its stall torque is given from, so what it has there isn't known: it is calculated as at 4.8 V/);
    const { go } = alone(7.85);
    go(0.3, () => 30);
    const fell = go(0.32, () => 30, { volts: 5.9, powered: true, fell: 4.7 });
    expect(fell.events.at(-1)).toBe("its supply fell to 4.7 V, below the 4.8 V its data sheet asks for: it lets go");
    expect(fell.words).toMatch(/supply fell to 4.7 V/);
  }, 60_000);

  it("without figures there is no such servo", () => {
    expect(servoData({ "Zhinu.Sim.Params": "torque=x" }).wrong).toHaveLength(1);
  });
});
