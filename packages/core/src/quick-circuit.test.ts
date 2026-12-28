import { describe, expect, it } from "vitest";
import { QuickCircuit, type QuickNetlist } from "./quick-circuit.ts";

const net = (parts: QuickNetlist["parts"]): QuickNetlist => ({ ref: "A1", symbol: "x", fixed: { GND: 0, "+5V": 5 }, parts, pins: [{ name: "D9", port: "b", bit: 1, net: "PWM" }], nets: [], notes: [] });

describe("the quick circuit (D0528)", () => {
  it("charges a capacitor as the formula says", () => {
    const c = new QuickCircuit(net([{ kind: "R", ref: "R1", a: "PWM", b: "FILT", ohms: 1000 }, { kind: "C", ref: "C1", a: "FILT", b: "GND", farads: 10e-6 }]));
    c.setPin(0, true, false, false);
    // The pin's 26 Ω is in the way too; its 100 MΩ input is too little to see.
    for (const t of [0.001, 0.01, 0.03]) {
      c.advance(t - c.t);
      expect(c.volts("FILT")).toBeCloseTo(5 * (1 - Math.exp(-t / (1026 * 10e-6))), 2);
    }
    expect(c.steps).toBeLessThan(200);
  });

  it("averages a PWM pin over whole periods", () => {
    const c = new QuickCircuit(net([{ kind: "R", ref: "R1", a: "PWM", b: "FILT", ohms: 1000 }, { kind: "C", ref: "C1", a: "FILT", b: "GND", farads: 10e-6 }]));
    const T = 510 * 64 / 16e6;
    for (let k = 0; k < 100; k++) {
      c.setPin(0, true, false, false);
      c.advance(0.3 * T);
      c.setPin(0, false, true, false);
      c.advance(0.7 * T);
    }
    const i = c.nodes.indexOf("FILT"), a = c.int[i]!, t = c.t;
    for (let k = 0; k < 10; k++) {
      c.setPin(0, true, false, false);
      c.advance(0.3 * T);
      c.setPin(0, false, true, false);
      c.advance(0.7 * T);
    }
    expect((c.int[i]! - a) / (c.t - t)).toBeCloseTo(1.5, 1);
    expect(Math.abs((c.int[i]! - a) / (c.t - t) - 1.5)).toBeLessThan(0.01);
  });

  it("an LED takes the current its resistor leaves it", () => {
    const c = new QuickCircuit(net([{ kind: "R", ref: "R2", a: "PWM", b: "LED_A", ohms: 220 }, { kind: "D", ref: "D1", a: "LED_A", b: "GND", is: 1e-18, n: 1.9, rs: 2, led: true }]));
    c.setPin(0, true, false, false);
    c.advance(0.01);
    const i = c.pinAmps(0), v = c.volts("LED_A")!;
    // Kirchhoff, and the diode's own equation (series resistance taken off).
    expect((5 - v) / (220 + 26)).toBeCloseTo(i, 6);
    expect(1e-18 * (Math.exp((v - 2 * i) / (1.9 * 0.025852)) - 1)).toBeCloseTo(i, 5);
    expect(c.intD[0]! / 0.01).toBeCloseTo(i, 4);
  });

  it("a pot divides, a button closes, and going back gives the same future", () => {
    const c = new QuickCircuit(net([
      { kind: "pot", ref: "RV1", a: "GND", w: "K", b: "+5V", ohms: 10e3, position: 0.2 },
      { kind: "button", ref: "SW1", a: "PWM", b: "GND", pressed: false },
      { kind: "R", ref: "R1", a: "K", b: "F", ohms: 10e3 }, { kind: "C", ref: "C1", a: "F", b: "GND", farads: 1e-6 },
    ]));
    c.setPin(0, false, false, true);
    c.advance(0.001);
    expect(c.volts("PWM")).toBeCloseTo(5 * (100e6 / (100e6 + 36e3)), 2);
    c.work("SW1", "pressed", 1);
    c.advance(0.001);
    expect(c.volts("PWM")).toBeLessThan(0.001);
    expect(c.work("SW1", "position", 1)).toBe(false);
    c.advance(0.2);
    expect(c.volts("K")).toBeCloseTo(1, 3);
    c.work("RV1", "position", 0.8);
    c.advance(0.002);
    const s = c.save();
    c.advance(0.005);
    const a = [...c.v];
    c.load(s);
    c.advance(0.005);
    expect([...c.v]).toEqual(a);
    c.advance(0.2);
    expect(c.volts("F")).toBeCloseTo(4, 2);
  });
});
