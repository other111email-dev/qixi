/** DC motors and a DRV8833 in the quick circuit (Q0150), against values worked out by hand from the motor's own numbers. */
import { describe, expect, it } from "vitest";
import { isDcMotor, motorConstants, motorData, motorNotes, readFigure, toRpm } from "./dc-motor.ts";
import { DRV8833, driverLimits, driverNotes, driverPins, type DriverPart } from "./motor-driver.ts";
import { QuickCircuit, type QuickNetlist, type QuickPart } from "./quick-circuit.ts";

/**
 * Made up, so that it comes out round: 6 V, 1 A held, so 6 Ω. Free 0.1 A, so 5.4 V of back voltage at 60 rad/s: 0.09 V·s.
 * The most torque is 0.09 · 0.9 = 0.081 N·m; it gives 0.0405, half: the gears take the other half.
 */
const FIELDS = { "Rated voltage": "6 V", "No-load speed": "60 rad/s", "No-load current": "100 mA", "Stall current": "1 A", "Stall torque": "40.5 mN·m" };
const data = motorData(FIELDS).data;
const net = (parts: QuickPart[], fixed: Record<string, number> = { GND: 0, V6: 6 }, pins: string[] = []): QuickNetlist => ({ ref: "A1", symbol: "x", fixed, parts, pins: pins.map((n, i) => ({ name: `D${i}`, port: "d", bit: i, net: n })), nets: [], notes: [] });
const motor = (over: Partial<Extract<QuickPart, { kind: "motor" }>> = {}): QuickPart => ({ kind: "motor", ref: "M1", a: "V6", b: "GND", data, ...over });
const driver = (over: Partial<DriverPart> = {}): QuickPart => ({ kind: "driver", ref: "U1", model: "DRV8833", pins: { vm: "V6", gnd: "GND", sleep: "V6", Ain1: "I1", Ain2: "I2", Aout1: "O1", Aout2: "O2", Asense: "GND" }, has: { sleep: true, sense: true }, limits: {}, ...over });

describe("a motor's numbers", () => {
  it("reads units, remarks and sources, and says what it can't read", () => {
    expect(readFigure("speed", "270 rpm")!.value).toBeCloseTo(28.2743, 4);
    expect(readFigure("torque", "0.44 kg·cm (theoretical)")).toEqual({ value: 0.04314926, remark: "theoretical" });
    expect(readFigure("torque", "1 oz-in")!.value).toBeCloseTo(0.00706155, 7);
    expect(readFigure("rotor", "0.526 gcm²")!.value).toBeCloseTo(0.526e-7, 12);
    expect(readFigure("gear", "1:48")).toEqual({ value: 48 });
    expect(readFigure("torque", "6")).toBeUndefined(); // of what?
    expect(readFigure("stall", "about 1 A")).toBeUndefined();
    const r = motorData({ ...FIELDS, "Gear ratio": "lots", "Figures from": "Stall current: measured by Ben, 2026-12-28; the seller's page" });
    expect(r.wrong).toEqual(['Gear ratio "lots" can\'t be read: write it like 50:1']);
    expect(r.data.sources).toMatchObject({ stall: "measured by Ben, 2026-12-28", volts: "the seller's page", torque: "the seller's page" });
  });

  it("gives the constants worked out by hand", () => {
    const c = motorConstants(data);
    if ("why" in c) throw new Error(c.why);
    expect(c.is.r).toBeCloseTo(6, 9);
    expect(c.is.k).toBeCloseTo(0.09, 9);
    expect(c.is.share).toBeCloseTo(0.5, 9);
    // 0.1 A of its 0.09 N·m each; a load of 10 mN·m counts twice, behind gears that let half through.
    expect(c.is.hold).toBeCloseTo(0.009, 9);
    const loaded = motorConstants({ ...data, load: 0.01 });
    expect("is" in loaded && loaded.is.hold).toBeCloseTo(0.029, 9);
    // 50 ms: J = 0.05 · 0.09² / 6.
    expect(c.is.j).toBeCloseTo((0.05 * 0.0081) / 6, 12);
    // A rotor of 1 g·cm² behind 1:10 counts a hundredfold.
    const own = motorConstants(motorData({ ...FIELDS, "Rotor inertia": "1 g·cm²", "Gear ratio": "10:1", "Load inertia": "5 g·cm²" }).data);
    expect("is" in own && own.is.j).toBeCloseTo(105e-7, 12);
  });

  it("a missing number is named and none is made up; numbers that contradict each other are not simulated", () => {
    const { "Stall torque": _t, "No-load current": _i, ...some } = FIELDS;
    expect(motorConstants(motorData(some).data)).toEqual({ why: "no-load current, stall torque aren't given" });
    expect(motorNotes("M1", {}, []).join()).toMatch(/M1 doesn't turn here: rated voltage, no-load speed, no-load current, stall current, stall torque aren't given/);
    const strong = motorConstants(motorData({ ...FIELDS, "Stall torque": "0.17 N·m" }).data);
    expect("why" in strong && strong.why).toMatch(/2\.1 times the most .* \(0\.081 N·m\)/);
    const bit = motorConstants(motorData({ ...FIELDS, "Stall torque": "0.0834 N·m" }).data);
    expect("over" in bit && bit.over).toBeCloseTo(0.0296, 4);
    expect(motorConstants(motorData({ ...FIELDS, "No-load current": "1 A" }).data)).toMatchObject({ why: expect.stringMatching(/contradict/) });
    expect(motorNotes("M1", data, []).join("\n")).toMatch(/nobody said where its .* inertia isn't given: .* a choice/s);
  });
});

describe("a motor in the quick circuit", () => {
  it("starts, runs free at its no-load speed and current, and gives its stall torque held", () => {
    const c = new QuickCircuit(net([motor()])), m = c.motors[0]!.run!;
    c.advance(1e-6);
    expect(m.current).toBeCloseTo(1, 3);
    c.advance(0.05 - 1e-6);
    // 63.2 % after its 50 ms: 1 − 1/e.
    expect(m.speed / 60).toBeCloseTo(1 - Math.exp(-1), 3);
    c.advance(2);
    expect(m.speed).toBeCloseTo(60, 4);
    expect(m.current).toBeCloseTo(0.1, 6);
    // Its angle goes on past whole turns, also once nothing changes any more: 60 rad/s less the 50 ms · 60 it lost starting.
    expect(m.turn).toBeCloseTo(60 * (2.05 - 0.05), 1);
    const held = new QuickCircuit(net([motor({ data: { ...data, load: 0.0406 } })]));
    held.advance(1);
    expect([held.motors[0]!.run!.speed, held.motors[0]!.run!.current]).toEqual([0, expect.closeTo(1, 9)]);
    const just = new QuickCircuit(net([motor({ data: { ...data, load: 0.0404 } })]));
    just.advance(3);
    expect(just.motors[0]!.run!.speed).toBeGreaterThan(0);
    // Half way: half the net stall torque is left at half the speed.
    const half = new QuickCircuit(net([motor({ data: { ...data, load: 0.02025 } })]));
    half.advance(3);
    expect(half.motors[0]!.run!.speed).toBeCloseTo(30, 3);
    expect(half.motors[0]!.run!.current).toBeCloseTo(0.55, 5);
  });

  it("turns the other way when it is wired the other way, and stands with too few volts", () => {
    const c = new QuickCircuit(net([motor({ a: "GND", b: "V6" })]));
    c.advance(2);
    expect(c.motors[0]!.run!.speed).toBeCloseTo(-60, 4);
    // Under 0.6 V its 0.1 A isn't reached, which is what friction takes.
    for (const [v, w] of [[0.59, 0], [1.2, 6 * (60 / 54)]] as const) {
      const d = new QuickCircuit(net([motor()], { GND: 0, V6: v }));
      d.advance(3);
      expect(d.motors[0]!.run!.speed).toBeCloseTo(w, 3);
    }
  });

  it("pulls a battery down while it starts", () => {
    const c = new QuickCircuit(net([{ kind: "V", ref: "BT1", a: "BAT", b: "GND", volts: 6, ohms: 2 }, motor({ a: "BAT" })], { GND: 0 }));
    c.advance(1e-6);
    // 6 V over 2 + 6 Ω: 0.75 A, 4.5 V left.
    expect(c.volts("BAT")).toBeCloseTo(4.5, 3);
    c.advance(3);
    expect(c.volts("BAT")).toBeCloseTo(5.8, 4);
  });

  it("goes back to a moment and does the same again", () => {
    const c = new QuickCircuit(net([motor({ data: { ...data, inductance: 2e-3 } })]));
    c.advance(0.02);
    const s = c.save();
    c.advance(0.03);
    const a = [...c.motors[0]!.run!.s];
    c.load(s);
    c.advance(0.03);
    expect([...c.motors[0]!.run!.s]).toEqual(a);
  });

  it("with an inductance its current rises with L/R", () => {
    const c = new QuickCircuit(net([motor({ data: { ...data, inductance: 6e-3 } })]));
    c.advance(1e-3); // L/R = 1 ms
    expect(c.motors[0]!.run!.current).toBeCloseTo(1 - Math.exp(-1), 1);
  });

  it("without its numbers it is open, and says why", () => {
    const c = new QuickCircuit(net([motor({ data: { volts: 6 } }), { kind: "R", ref: "R1", a: "V6", b: "X", ohms: 1000 }]));
    c.advance(0.01);
    expect(c.motors[0]).toMatchObject({ why: expect.stringMatching(/stall current/) });
    expect(c.motors[0]!.run).toBeUndefined();
  });
});

describe("a DRV8833", () => {
  const rig = (over: Partial<DriverPart> = {}, more: QuickPart[] = []) => {
    const c = new QuickCircuit(net([driver(over), motor({ a: "O1", b: "O2" }), ...more], { GND: 0, V6: 6 }, ["I1", "I2"]));
    const set = (a: 0 | 1, b: 0 | 1) => [a, b].forEach((x, i) => c.setPin(i, x === 1, x === 0, false));
    set(0, 0);
    return { c, set, m: c.motors[0]!.run! };
  };

  it("follows its table: forward, coast, reverse, brake", () => {
    const { c, set, m } = rig();
    set(1, 0);
    c.advance(2);
    // Its transistors' 0.36 Ω take 36 mV of the 6 V: (6 − 0.036 − 0.6) / 0.09.
    expect(m.speed).toBeCloseTo(59.6, 2);
    set(0, 0);
    c.advance(0.01);
    expect(Math.abs(m.current)).toBeLessThan(1e-6);
    // Friction alone, 0.009 N·m on 6.75e-5 kg·m²: 133.3 rad/s each second.
    expect(m.speed).toBeCloseTo(59.6 - (0.009 / 6.75e-5) * 0.01, 1);
    set(1, 0);
    c.advance(1);
    set(1, 1);
    c.advance(1e-5);
    // Braked by its own 5.364 V over 6 + 2 · 0.16 Ω.
    expect(m.current).toBeCloseTo(-5.364 / 6.32, 2);
    c.advance(0.5);
    expect(m.speed).toBe(0);
    set(0, 1);
    c.advance(2);
    expect(m.speed).toBeCloseTo(-59.6, 2);
  });

  it("sleeps with its sleep pin low or not wired; a board without the pin is awake", () => {
    const pins = { vm: "V6", gnd: "GND", Ain1: "I1", Ain2: "I2", Aout1: "O1", Aout2: "O2", Asense: "GND" };
    for (const [over, w] of [[{ pins }, 0], [{ pins: { ...pins, sleep: "GND" } }, 0], [{ pins, has: { sleep: false, sense: true } }, 59.6]] as const) {
      const { c, set, m } = rig(over);
      set(1, 0);
      c.advance(2);
      expect(m.speed).toBeCloseTo(w, 2);
    }
    expect(driverNotes("U1", { model: "DRV8833", pins, has: { sleep: true, sense: true }, limits: {} }).join("\n")).toMatch(/U1's sleep pin isn't wired/);
  });

  it("holds the current at its limit while it starts", () => {
    const limits = driverLimits(DRV8833, { gnd: "GND", Asense: "S" }, () => 0.5);
    expect(limits).toEqual({ A: 0.4 });
    const { c, set, m } = rig({ limits, pins: { vm: "V6", gnd: "GND", sleep: "V6", Ain1: "I1", Ain2: "I2", Aout1: "O1", Aout2: "O2", Asense: "S" } }, [{ kind: "R", ref: "R1", a: "S", b: "GND", ohms: 0.5 }]);
    set(1, 0);
    c.advance(1e-3);
    expect(m.current).toBeCloseTo(0.4, 4);
    expect(c.volts("S")).toBeCloseTo(0.2, 4);
    c.advance(3);
    expect(m.current).toBeCloseTo(0.1, 4);
  });

  it("goes off when its battery sinks too low, and tries again after its waking time", () => {
    const c = new QuickCircuit(net([{ kind: "V", ref: "BT1", a: "V6", b: "GND", volts: 6, ohms: 12 }, driver(), motor({ a: "O1", b: "O2" })], { GND: 0 }, ["I1", "I2"]));
    c.setPin(0, false, true, false);
    c.setPin(1, false, true, false);
    c.advance(1e-3);
    c.setPin(0, true, false, false);
    const n = c.steps;
    c.advance(0.02);
    // 6 V · 6.36 / 18.36 = 2.08 V, under its 2.6: on for a moment each millisecond, and never stuck there.
    expect(c.steps - n).toBeLessThan(2000);
    expect(c.volts("V6")).toBeGreaterThan(5);
  });

  it("with PWM that brakes in between, runs at the mean of the volts", () => {
    const { c, set, m } = rig();
    for (let i = 0; i < 1000; i++) { set(1, 0); c.advance(0.5e-3); set(1, 1); c.advance(0.5e-3); }
    // Its mean current is friction's 0.1 A: half the time (6 − E) / 6.36, half −E / 6.32. So E = 2.357 V, 26.19 rad/s.
    // Read after a brake: half the ripple below, which is 0.09 N·m/A · (6 / 6.36 / 2) A / 6.75e-5 kg·m² · 0.5 ms = 0.31.
    expect(m.speed).toBeCloseTo(26.19 - 0.31 / 2, 1);
    expect(toRpm(m.speed)).toBeCloseTo((m.speed * 30) / Math.PI, 9);
  });

  it("knows its pins by the chip's names and the boards'", () => {
    const pins = (names: string[]) => names.map((name, i) => ({ number: String(i + 1), name }));
    expect(driverPins(DRV8833, pins(["~{SLEEP}", "AOUT1", "AISEN", "AOUT2", "BOUT2", "BISEN", "BOUT1", "~{FAULT}", "BIN1", "BIN2", "VCP", "VM", "GND", "VINT", "AIN2", "AIN1", "PAD"]))).toMatchObject({ sleep: ["1"], Aout1: ["2"], Asense: ["3"], Bin2: ["10"], vm: ["12"], gnd: ["13", "17"] });
    expect(driverPins(DRV8833, pins(["IN1", "IN2", "IN3", "IN4", "OUT1", "OUT2", "OUT3", "OUT4", "VCC", "GND", "EEP"]))).toMatchObject({ Ain1: ["1"], Bin1: ["3"], Bin2: ["4"], Bout2: ["8"], sleep: ["11"] });
    expect(driverPins(DRV8833, pins(["A", "B"]))).toBeUndefined();
  });
});

describe("names and figures as people type them", () => {
  it("a motor's symbol is known by its name, in no time however long that is", () => {
    const is = (name: string) => isDcMotor({ libId: `Lib:${name}`, fields: {} });
    for (const x of ["Motor", "Motor_DC", "Motor_DC_ALT", "DC_Motor", "DCMotor", "Gearmotor", "DC-Gear-Motor", "MOTOR_IEC", "Motor_2"]) expect(is(x), x).toBe(true);
    for (const x of ["Motor_Servo", "Motor_AC", "Motor_Battery", "Motor_Stepper", "Motor_Driver", "Conn_Motor", "Motorola", "LED", ""]) expect(is(x), x).toBe(false);
    const t = Date.now();
    for (const x of [`Motor_${"1".repeat(26)}x`, `Motor_${"1".repeat(5000)}x`, `Motor${"_dc".repeat(5000)}x`, `${"dc_".repeat(5000)}x`]) expect(is(x)).toBe(false);
    expect(Date.now() - t).toBeLessThan(100);
  });

  it("a figure is read in no time however long its field is", () => {
    const t = Date.now();
    for (const x of [" ".repeat(50_000), `1${" ".repeat(50_000)}x`, `1${" ".repeat(50_000)}(`, "1".repeat(50_000)]) for (const k of ["stall", "gear", "torque"] as const) expect(readFigure(k, `6${x}!`)).toBeUndefined();
    expect(Date.now() - t).toBeLessThan(100);
    expect(readFigure("stall", "0.36 A  (theoretical)")).toEqual({ value: 0.36, remark: "theoretical" });
  });

  it("a figure of nothing or less is told apart from one that can't be read", () => {
    const { wrong } = motorData({ "No-load current": "0 A", "No-load speed": "-270 rpm", "Stall current": "a lot" });
    expect(wrong).toEqual([expect.stringMatching(/^No-load speed "-270 rpm" isn't allowed: it has to be more than 0$/), expect.stringMatching(/^No-load current "0 A" isn't allowed: it has to be more than 0$/), expect.stringMatching(/^Stall current "a lot" can't be read/)]);
    expect(motorData({ "Load torque": "0 N·m" }).wrong).toEqual([]);
  });

  it("a current limit set by a resistor is said with what the sheet allows it to be off", () => {
    const p: DriverPart = { model: "DRV8833", pins: { vm: "V", gnd: "GND", Aout1: "A", Aout2: "B", Asense: "S", Bsense: "GND" }, has: { sleep: false, sense: true }, limits: { A: 0.4 } };
    expect(driverNotes("U1", p).join("\n")).toMatch(/U1 limits bridge A to 400 mA \(typical; by its sheet a real one may be 20 % lower or higher\)\./);
    expect(driverNotes("U1", { ...p, has: { sleep: false, sense: false } }).join("\n")).toMatch(/bridge A to 400 mA\./);
  });
});
