/** Heat that the circuit itself makes (batch 49 item 5): what a part takes, stepped through a network, into a sensor. */
import { describe, expect, it } from "vitest";
import { QuickCircuit, type QuickNetlist, type QuickPart } from "./quick-circuit.ts";
import { HEAT_EVERY, heatersOf, heatSignal, type ResultHeat } from "./quick-heat.ts";
import { type Signal, signalAt } from "./sources.ts";

const NET: ResultHeat = { id: "heat-1", words: "at the top", watts: 2, tau: [0.3, 2, 20], k: [-3, 13, 30] };
const step = (h: ResultHeat, t: number) => h.k.reduce((s, k, i) => s + k * (1 - Math.exp(-t / h.tau[i]!)), 0);
const signal = (by: [string, string][], heats = [NET]): Signal => ({ id: "plate", title: "Plate", from: "a test", ...heatSignal(25, heats, new Map(by)) });
/** A TMP36 at 5 V and `part` between D9 and ground. */
const circuit = (part: QuickPart, g: Signal, more: QuickPart[] = []): QuickNetlist => ({
  ref: "A1", symbol: "a", fixed: { GND: 0, "5V": 5 }, nets: ["GND", "5V", "HEAT", "TEMP"], notes: [], pins: [{ name: "D9", port: "b", bit: 1, net: "HEAT" }],
  parts: [part, { kind: "device", ref: "U1", model: "TMP36", pins: { out: "TEMP", supply: "5V", gnd: "GND" } }, ...more], signals: { U1: { temperature: g } },
});
const R: QuickPart = { kind: "R", ref: "R1", a: "HEAT", b: "GND", ohms: 270 };
const felt = (q: QuickCircuit) => q.deviceLooks()[0]!.look.senses![0]!;

describe("a source's heat given in the simulation", () => {
  it("is a curve like any other, straight between its points and never off by more than a hundredth of a degree", () => {
    const g = signal([]);
    expect(g.heat).toBeUndefined();
    expect(g.t.length).toBeLessThan(2000);
    for (const t of [0, 0.01, 0.2, 1, 3, 17, 60, 1e4]) expect(Math.abs(signalAt(g, t) - 25 - 2 * step(NET, t)), `${t}`).toBeLessThan(0.01);
  });
});

describe("a part of the circuit makes the heat", () => {
  it("the power it takes, exactly through the network; the sensor's output follows", () => {
    const q = new QuickCircuit(circuit(R, signal([["heat-1", "R1"]])));
    q.advance(1);
    expect(felt(q).value).toBe(25); // the pin does nothing yet
    q.setPin(0, true, false, false);
    q.advance(9);
    const i = q.volts("HEAT")! / 270, watts = i * i * 270;
    expect(watts).toBeGreaterThan(0.05);
    expect(felt(q).warmed).toEqual([{ ref: "R1", watts: expect.closeTo(watts, 9) }]);
    // What it feels is at most one step old.
    expect(felt(q).value).toBeLessThanOrEqual(25 + watts * step(NET, 9) + 1e-9);
    expect(felt(q).value).toBeGreaterThan(25 + watts * step(NET, 9 - 1.01 * HEAT_EVERY));
    expect(q.volts("TEMP")).toBeCloseTo(0.5 + felt(q).value / 100, 3);
    // Off again: it cools as the same network says, a thousand seconds on included.
    q.setPin(0, false, true, false);
    q.advance(15);
    expect(Math.abs(felt(q).value - 25 - watts * (step(NET, 24) - step(NET, 15)))).toBeLessThan(5e-4);
    q.advance(1000);
    expect(felt(q).value).toBeCloseTo(25, 6);
  });
  it("PWM warms by its energy, wherever its edges fall", () => {
    const run = (duty: number) => {
      const q = new QuickCircuit(circuit(R, signal([["heat-1", "R1"]])));
      for (let n = 0; n < 1470; n++) { q.setPin(0, true, false, false); q.advance((duty / 490)); q.setPin(0, false, true, false); q.advance((1 - duty) / 490); }
      return felt(q).value - 25;
    };
    expect(run(0.3) / run(1)).toBeCloseTo(0.3, 2);
  });
  it("an LED's volts times amps, and a pot's track on both sides of its wiper", () => {
    const led = new QuickCircuit(circuit({ kind: "D", ref: "D1", a: "HEAT", b: "K", is: 1e-18, n: 2, rs: 2, led: true }, signal([["heat-1", "D1"]]), [{ ...R, a: "K", ohms: 220 }]));
    led.setPin(0, true, false, false);
    led.advance(0.5);
    const amps = led.volts("K")! / 220;
    expect(felt(led).warmed![0]!.watts).toBeCloseTo((led.volts("HEAT")! - led.volts("K")!) * amps, 6);
    const pot = new QuickCircuit(circuit({ kind: "pot", ref: "RV1", a: "5V", w: "W", b: "GND", ohms: 1000, position: 0.25 }, signal([["heat-1", "RV1"]]), [{ ...R, a: "W", ohms: 1000 }]));
    pot.advance(0.5);
    const w = pot.volts("W")!;
    expect(felt(pot).warmed![0]!.watts).toBeCloseTo((5 - w) ** 2 / 250 + w ** 2 / 750, 9);
  });
  it("back in time it has the same numbers, to the last bit", () => {
    const q = new QuickCircuit(circuit(R, signal([["heat-1", "R1"]])));
    q.setPin(0, true, false, false);
    q.advance(3.1234);
    const s = q.save(), go = () => { q.advance(2.3); q.setPin(0, false, true, false); q.advance(1.7); return [felt(q).value, q.volts("TEMP")]; };
    const first = go();
    q.load(s);
    q.setPin(0, true, false, false);
    expect(go()).toEqual(first);
  });
  it("two sensors of one quantity feel the same; a hand on it leads; a copy, so the next run starts cold", () => {
    const g = signal([["heat-1", "R1"]]), net = circuit(R, g, [{ kind: "device", ref: "U2", model: "TMP36", pins: { out: "T2", supply: "5V", gnd: "GND" } }]);
    net.signals!["U2"] = { temperature: g };
    const q = new QuickCircuit(net);
    q.setPin(0, true, false, false);
    q.advance(5);
    const [a, b] = q.deviceLooks().map((x) => x.look.senses![0]!.value);
    expect(a).toBeGreaterThan(25.1);
    expect(b).toBe(a);
    q.sense("U1", "temperature", 60);
    expect(felt(q)).toMatchObject({ value: 60, set: true });
    expect(felt(q).warmed).toBeUndefined();
    q.sense("U1", "temperature", NaN);
    expect(felt(q).value).toBe(a);
    expect(g.warmer).toBeUndefined();
    expect(felt(new QuickCircuit(net)).value).toBe(25);
  });
  it("only parts whose power is known", () => {
    const net = circuit(R, signal([["heat-1", "U1"]]));
    expect(heatersOf(net)).toEqual(["R1"]);
    expect(() => new QuickCircuit(net)).toThrow(/What U1 gives off as heat isn't known/);
    expect(HEAT_EVERY).toBe(0.01);
  });
});
