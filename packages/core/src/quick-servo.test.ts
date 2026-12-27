/** A servo and a buzzer in the quick circuit (D0532, D0533), on pulses made here. */
import { describe, expect, it } from "vitest";
import { QuickCircuit, type QuickNetlist, type QuickPart } from "./quick-circuit.ts";
import { servoData, servoNotes } from "./quick-servo.ts";

const net = (parts: QuickNetlist["parts"], fixed: Record<string, number> = { GND: 0, "+5V": 5 }): QuickNetlist => ({ ref: "A1", symbol: "x", fixed, parts, pins: [{ name: "D9", port: "b", bit: 1, net: "SIG" }], nets: [], notes: [] });
// Made up for the tests: 1 to 2 ms is 0 to 100°, 60° in 0.1 s at 5 V.
const { data } = servoData({ "Zhinu.Sim.Params": "pulse=1m:2m angle=0:100 accept=0.5m:2.25m limits=-5:105 speed=4:0.12,6:0.08 supply=4:6 rest=10m moving=200m" });
const servo = (over: Partial<Extract<QuickPart, { kind: "servo" }>> = {}): QuickPart => ({ kind: "servo", ref: "M1", s: "SIG", p: "+5V", n: "GND", data, ...over });
/** `n` periods of 20 ms with a pulse of `w` s. */
const pulses = (c: QuickCircuit, w: number, n: number) => {
  for (let i = 0; i < n; i++) {
    c.setPin(0, true, false, false);
    c.advance(w);
    c.setPin(0, false, true, false);
    c.advance(0.02 - w);
  }
};

describe("a servo", () => {
  it("reads its figures, and says which words it can't", () => {
    expect(data).toEqual({ pulse: [0.001, 0.002], angle: [0, 100], accept: [0.0005, 0.00225], limits: [-5, 105], speed: [[4, 0.12], [6, 0.08]], supply: [4, 6], rest: 0.01, moving: 0.2 });
    expect(servoData({ "Zhinu.Sim.Params": "pulse=2m:1m speed=x torque=3 rest=-1" })).toEqual({ data: {}, wrong: ["pulse=2m:1m", "speed=x", "torque=3", "rest=-1"] });
    expect(servoData({})).toEqual({ data: {}, wrong: [] });
  });

  it("measures the pulse, asks for its angle and turns there at the given speed, drawing its current", () => {
    const c = new QuickCircuit(net([servo()])), m = c.servos[0]!.run;
    expect(m.angle(0)).toBe(50);
    expect(m.why(5)).toMatch(/no pulse/);
    c.setPin(0, false, true, false);
    c.advance(0.01);
    const t = c.t + 0.002;
    pulses(c, 0.002, 1);
    expect(m.pulse).toBeCloseTo(0.002, 7);
    expect(m.command).toBeCloseTo(100, 2);
    // 600°/s at 5 V, from the end of the first pulse.
    expect(m.angle(c.t)).toBeCloseTo(50 + 600 * (c.t - t), 1);
    expect(c.servoAmps(0)).toBeCloseTo(0.2, 9);
    pulses(c, 0.002, 4);
    expect(m.angle(c.t)).toBeCloseTo(100, 2);
    expect(c.servoAmps(0)).toBeCloseTo(0.01, 9);
    expect(m.why(5)).toBeUndefined();
    // Past the end stop, then a pulse it doesn't answer to.
    pulses(c, 0.0021, 3);
    expect([m.command, m.angle(c.t)].map((x) => Math.round(x!))).toEqual([110, 105]);
    expect(m.why(5)).toMatch(/end stop/);
    pulses(c, 0.0025, 1);
    expect([m.held, m.command]).toEqual([false, undefined]);
    expect(m.why(5)).toMatch(/outside/);
  });

  it("lets go when the pulses stop, and stands still without its supply", () => {
    const c = new QuickCircuit(net([servo()])), m = c.servos[0]!.run;
    pulses(c, 0.001, 2);
    const slow = new QuickCircuit(net([servo({ data: { ...data, speed: [[5, 60]] } })]));
    pulses(slow, 0.001, 2); // 1°/s: far from there yet
    const end = slow.t - 0.019;
    slow.advance(0.5);
    expect(slow.servos[0]!.run.held).toBe(false);
    expect(slow.servos[0]!.run.angle(slow.t)).toBeCloseTo(50 - (end + 0.05 - 0.001), 2);
    expect(m.held).toBe(true);
    const off = new QuickCircuit(net([servo({ p: "NOWHERE" })]));
    pulses(off, 0.001, 3);
    expect(off.servos[0]!.run.angle(off.t)).toBe(50);
    expect(off.servos[0]!.run.why(0)).toMatch(/0\.0 V.*4 to 6 V/);
  });

  it("without figures only the pulse is known", () => {
    const c = new QuickCircuit(net([servo({ data: {} })])), m = c.servos[0]!.run;
    pulses(c, 0.0015, 3);
    expect(m.pulse).toBeCloseTo(0.0015, 7);
    expect([m.command, m.held, c.servoAmps(0)]).toEqual([undefined, false, undefined]);
  });

  it("its current pulls down a supply with a resistance, and another simulation can set it and the arm", () => {
    const c = new QuickCircuit(net([servo({ p: "VS" }), { kind: "R", ref: "R1", a: "+5V", b: "VS", ohms: 1 }, { kind: "C", ref: "C1", a: "VS", b: "GND", farads: 1e-6 }]));
    c.advance(0.01);
    expect(c.volts("VS")).toBeCloseTo(4.99, 3);
    pulses(c, 0.002, 1);
    expect(c.volts("VS")).toBeCloseTo(4.8, 3);
    c.servo("M1", "draw", 0.5);
    c.advance(0.001);
    expect(c.volts("VS")).toBeCloseTo(4.5, 3);
    c.servo("M1", "arm", 12);
    expect([c.servos[0]!.run.angle(c.t), c.servos[0]!.run.given]).toEqual([12, ["arm", "draw"]]);
    const s = c.save();
    c.servo("M1", "arm", NaN);
    c.servo("M1", "draw", NaN);
    pulses(c, 0.002, 1);
    expect(c.servos[0]!.run.angle(c.t)).toBeGreaterThan(20);
    c.load(s);
    expect(c.servos[0]!.run.angle(c.t)).toBe(12);
    // More than the supply can give: no voltage below ground, no endless search.
    c.servo("M1", "draw", 50);
    c.advance(0.01);
    expect(c.volts("VS")).toBeGreaterThanOrEqual(0);
    expect(c.volts("VS")).toBeLessThan(0.2);
  });
});

describe("what isn't known of a servo, or is known elsewhere", () => {
  const five = (s: string) => servoData({ "Zhinu.Sim.Params": s }).data;
  it("where the arm stands isn't known before its first pulse, unless it is given", () => {
    const c = new QuickCircuit(net([servo()])), m = c.servos[0]!.run;
    c.advance(0.1);
    expect(m.known).toBe(false);
    expect(m.why(5)).toMatch(/where its arm stands isn't known/);
    pulses(c, 0.0015, 1);
    expect(m.known).toBe(true);
    expect(new QuickCircuit(net([servo({ data: { ...data, start: 20 } })])).servos[0]!.run.known).toBe(true);
    const set = new QuickCircuit(net([servo()]));
    const before = set.save();
    set.servo("M1", "arm", 30);
    set.servo("M1", "arm", NaN);
    expect([set.servos[0]!.run.known, set.servos[0]!.run.angle(set.t)]).toEqual([true, 30]);
    set.load(before);
    expect(set.servos[0]!.run.known).toBe(false);
    expect(servoNotes("M1", data, []).join()).toMatch(/M1's arm stands before its first pulse isn't known: its first turn is reckoned from half way/);
    expect(servoNotes("M1", { ...data, start: 20 }, []).join()).not.toMatch(/first pulse/);
  });

  it("handed back, the arm goes on from where it was left at the sheet's speed; limp, it stays", () => {
    const c = new QuickCircuit(net([servo()])), m = c.servos[0]!.run;
    pulses(c, 0.002, 10); // its own drive has long arrived at 100°
    c.servo("M1", "arm", 10);
    pulses(c, 0.002, 2);
    const t = c.t;
    c.servo("M1", "arm", NaN);
    expect(m.angle(t)).toBeCloseTo(10, 6);
    c.advance(0.01);
    expect(m.angle(c.t)).toBeCloseTo(10 + 600 * 0.01, 3);
    pulses(c, 0.002, 10);
    expect(m.angle(c.t)).toBeCloseTo(100, 2);
    c.servo("M1", "arm", 10);
    c.advance(0.2);
    expect(m.held).toBe(false);
    c.servo("M1", "arm", NaN);
    c.advance(0.5);
    expect(m.angle(c.t)).toBeCloseTo(10, 6);
  });

  it("without a range it answers to, its figures aren't stretched past what they cover, and a pin held high is no pulse", () => {
    const c = new QuickCircuit(net([servo({ data: five("pulse=1m:2m angle=0:180") })])), m = c.servos[0]!.run;
    pulses(c, 0.0015, 2);
    expect(m.angle(c.t)).toBeCloseTo(90, 2);
    c.setPin(0, true, false, false);
    c.advance(0.2);
    c.setPin(0, false, true, false);
    c.advance(0.001);
    expect([m.held, m.command, Math.round(m.angle(c.t))]).toEqual([false, undefined, 90]);
    expect(m.why(5)).toMatch(/high for 200 ms: that is no servo pulse/);
    pulses(c, 0.003, 2);
    expect([m.held, Math.round(m.command!), Math.round(m.angle(c.t))]).toEqual([true, 180, 180]);
    expect(m.why(5)).toMatch(/3000 µs is outside the 1000 µs to 2000 µs its figures cover/);
    pulses(c, 0.0005, 2);
    expect(Math.round(m.angle(c.t))).toBe(0);
  });
});

describe("a buzzer", () => {
  const square = (c: QuickCircuit, hz: number, s: number) => {
    for (const end = c.t + s; c.t < end - 1e-9; ) {
      c.setPin(0, true, false, false);
      c.advance(0.5 / hz);
      c.setPin(0, false, true, false);
      c.advance(0.5 / hz);
    }
  };
  it("has the pitch of what is on it, each change with its moment, and is silent when it stops", () => {
    const c = new QuickCircuit(net([{ kind: "buzzer", ref: "BZ1", a: "SIG", b: "GND" }])), b = c.sounds[0]!.run;
    c.advance(0.01);
    square(c, 440, 0.1);
    expect(b.s.hz).toBeCloseTo(440, 3);
    const t = c.t;
    square(c, 1000, 0.05);
    expect(b.s.hz).toBeCloseTo(1000, 3);
    c.advance(0.1);
    expect(b.s.hz).toBe(0);
    expect(b.s.tones.map((x) => Math.round(x.hz))).toEqual([440, 1000, 0]);
    expect(b.s.tones[0]!.t).toBeCloseTo(0.01, 6);
    expect(b.s.tones[1]!.t).toBeCloseTo(t, 6);
    // A steady voltage and single clicks have no pitch.
    square(c, 5, 1);
    expect(b.s.hz).toBe(0);
  });
});
