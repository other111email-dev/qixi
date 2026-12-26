/**
 * Sensors in a live run (D0539, Q0071): real programs in the emulator read a TMP36, an HC-SR04 and a DHT22 off their pins;
 * what they sense is fixed, moved while it runs, a curve, or set by another simulation, with nothing changed in the sensor.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { boardsOf, FIRMWARE_CLOCK_HZ as HZ, type QuantityKind, quickNetlist, type QuickNetlist, sameCircuit, type Signal } from "@zhinu/core";
import { importKicadSchematic } from "@zhinu/kicad-io";
import { describe, expect, it } from "vitest";
import { LiveRun } from "./live-run.ts";

const REPO = join(import.meta.dirname, "../../../..");
const circuit = async (name: string): Promise<QuickNetlist> => {
  const p = await importKicadSchematic(`${name}.kicad_sch`, async (f) => readFileSync(join(REPO, "fixtures/kicad", name, f), "utf8"));
  return quickNetlist(p, boardsOf(p)[0]!.symbol);
};
const signal = (o: Partial<Signal>): Signal => ({ id: "room", title: "Room", t: [0], y: [0], from: "a test", ...o });
const start = async (name: string, sketch: string, signals: Partial<Record<QuantityKind, Signal>> = {}) => {
  const net = { ...(await circuit(name)), signals: { U1: signals } };
  const run = new LiveRun({ id: "t", program: "t", hex: readFileSync(join(REPO, "fixtures/firmware", `${sketch}.hex`), "utf8"), net, lines: [], vars: [], notes: [] });
  const state = () => run.state("paused", 1);
  return {
    run, net, state,
    to: (t: number) => run.run(t * HZ, false, false),
    device: () => state().parts["U1"]!.device!,
    lines: () => state().serial.map((x) => x.text.trim()).filter(Boolean),
  };
};

describe("TMP36", () => {
  it("gives 10 mV a degree from 0.5 V, and the program reads it back; the slider moves it for the program at once", async () => {
    const r = await start("uno_tmp36", "tmp36", { temperature: signal({ y: [25], slider: { from: -40, to: 125 } }) });
    expect(r.net.notes.join("\n")).not.toMatch(/left out/);
    expect(r.net.notes.join("\n")).toMatch(/U1 \(TMP36\): its output is exact here/);
    r.to(0.3);
    expect(r.state().nets["TEMP"]).toBeCloseTo(0.75, 4);
    expect(r.device()).toMatchObject({ model: "TMP36", does: "gives 750 mV", senses: [{ kind: "temperature", value: 25, text: "25 °C", quantity: "room", slider: { from: -40, to: 125 } }] });
    expect(r.run.input("U1", { kind: "temperature", value: 60 })).toBe(true);
    r.to(0.8);
    expect(r.state().nets["TEMP"]).toBeCloseTo(1.1, 4);
    expect(r.device().senses![0]).toMatchObject({ value: 60, set: true });
    // One step of the ADC is 0.49 °C.
    const [a, b] = r.lines().map(Number.parseFloat);
    expect(Math.abs(a! - 25)).toBeLessThan(0.5);
    expect(Math.abs(b! - 60)).toBeLessThan(0.5);
    r.run.input("U1", { kind: "temperature", value: null });
    r.to(0.81);
    expect(r.device().senses![0]!.value).toBe(25);
    expect(r.device().senses![0]!.set).toBeUndefined();
    expect(r.run.input("U1", { kind: "distance", value: 1 })).toBe(false);
    expect(r.run.input("A1", { kind: "temperature", value: 1 })).toBe(false);
  });

  it("follows a curve, and going back gives the same run", async () => {
    const r = await start("uno_tmp36", "tmp36", { temperature: signal({ t: [0, 1], y: [0, 100] }) });
    r.to(0.5);
    const half = r.state().nets["TEMP"]!;
    expect(Math.abs(half - 1)).toBeLessThan(0.03); // the mean of the last frame, 1 V a second
    r.to(1.2);
    expect(r.state().nets["TEMP"]).toBeCloseTo(1.5, 3);
    const lines = r.lines();
    r.run.goTo(0.5 * HZ);
    expect(r.state().nets["TEMP"]).toBeCloseTo(half, 9);
    r.to(1.2);
    expect(r.lines()).toEqual(lines);
  });

  it("says why it gives nothing, and what its data sheet doesn't promise", async () => {
    const net = await circuit("uno_tmp36");
    const at = (n: QuickNetlist, y: number) => {
      const run = new LiveRun({ id: "t", program: "t", hex: readFileSync(join(REPO, "fixtures/firmware/tmp36.hex"), "utf8"), net: { ...n, signals: { U1: { temperature: signal({ y: [y] }) } } }, lines: [], vars: [], notes: [] });
      run.run(0.05 * HZ, false, false);
      return run.state("paused", 1).parts["U1"]!.device!;
    };
    expect(at(net, 140).why).toMatch(/specified from -40 to 125 °C/);
    expect(at({ ...net, parts: net.parts.map((p) => (p.kind === "device" ? { ...p, pins: { out: p.pins["out"]!, gnd: p.pins["gnd"]! } } : p)) }, 20)).toMatchObject({ why: "It has no supply." });
  });
});

describe("HC-SR04", () => {
  it("answers with an echo as long as its data sheet counts: 340 m/s there and back", async () => {
    const r = await start("uno_hcsr04", "hc-sr04", { distance: signal({ y: [300], slider: { from: 20, to: 4000 } }) });
    r.to(0.15);
    expect(r.device()).toMatchObject({ model: "HC-SR04", does: "last echo 1765 µs" });
    expect(r.device().why).toBeUndefined();
    r.run.input("U1", { kind: "distance", value: 1500 });
    r.to(0.35);
    r.run.input("U1", { kind: "distance", value: 5000 });
    r.to(0.7);
    expect(r.device().why).toMatch(/500 cm is outside its 2 cm to 4 m/);
    const got = r.lines();
    // The sheet's own two rules: 340 m/s, and µs / 58, which differ by 1.4 %; pulseIn's own steps on top.
    expect(Number.parseFloat(got[0]!) / (1765 / 58)).toBeCloseTo(1, 1.7);
    expect(got.some((x) => Math.abs(Number.parseFloat(x) - 152) < 2)).toBe(true);
    expect(got.at(-1)).toBe("nothing");
  });
});

describe("DHT22", () => {
  it("answers in its own 40 bits, no sooner than a second after power", async () => {
    const r = await start("uno_dht22", "dht22", { temperature: signal({ y: [35.1] }), humidity: signal({ id: "rh", y: [65.2] }) });
    r.to(2.2);
    expect(r.lines()).toEqual(["35.1 C 65.2 %"]);
    expect(r.device()).toMatchObject({ model: "DHT22", does: "last answered 35.1 °C, 65.2 %" });
    expect(r.device().why).toBeUndefined();
  });
  it("answers below zero by its sign bit", async () => {
    const r = await start("uno_dht22", "dht22", { temperature: signal({ y: [-10.1] }), humidity: signal({ id: "rh", y: [65.2] }) });
    r.to(2.2);
    expect(r.lines()).toEqual(["-10.1 C 65.2 %"]);
  });
});

it("another source is still the same circuit, for a stretch in full SPICE", async () => {
  const net = await circuit("uno_tmp36");
  expect(sameCircuit(net, { ...net, signals: { U1: { temperature: signal({ y: [1] }) } } })).toBe(true);
});

describe("a circuit that warms its own sensor (batch 49 item 5)", () => {
  // One lump of aluminium, 8 × 5 × 0.1 mm so that it warms in seconds, in air at 25 °C with 10 W/(m²·K): 1/hA and ρcV/hA.
  const hA = 10 * 82.6e-6, K = 1 / hA, TAU = (2700 * 896 * 4e-9) / hA;
  const plate = () => signal({ y: [25], heat: [{ ref: "R1", tau: [TAU], k: [K] }] });

  it("the program turns its heater off and on by what it feels, and the temperature is the heat balance's", async () => {
    const r = await start("uno_thermostat", "thermostat", { temperature: plate() });
    r.to(8);
    const said = r.lines(), off = said.findIndex((x) => x.endsWith("off")), again = said.findIndex((x, i) => i > off && x.endsWith("heating"));
    expect(off).toBeGreaterThan(0);
    expect(again).toBeGreaterThan(off);
    expect(Number.parseFloat(said[off]!)).toBeGreaterThan(40);
    expect(Number.parseFloat(said[again]!)).toBeLessThan(37);
    const [temp, power] = r.run.traces(0, 8, ["temperature(U1)", "power(R1)"], 20_000);
    expect(temp).toMatchObject({ unit: "°C" });
    expect(power).toMatchObject({ unit: "W" });
    // (5 V over 270 Ω and the pin's own resistance)² × 270 Ω.
    const watts = Math.max(...power!.y);
    expect(watts).toBeGreaterThan(0.07);
    expect(watts).toBeLessThan(0.0926);
    // By hand: from 25 °C with the heater on, until the program's first look past 40 °C; then only cooling, until under 37.
    const at = (t: number) => { const i = temp!.t.findIndex((x) => x >= t); return temp!.y[i]!; };
    const up = (t: number) => 25 + watts * K * (1 - Math.exp(-t / TAU));
    expect(Math.abs(at(1) - up(1))).toBeLessThan(0.1);
    const stop = power!.t[power!.y.findIndex((y, i) => i > 200 && y < 1e-3)]!;
    // The waveform of a power is a step or two (10 ms each) late, and it warms by 8 °C a second at most here.
    expect(Math.abs(at(stop) - up(stop))).toBeLessThan((0.02 * watts * K) / TAU);
    // Then it only cools, by the balance alone.
    expect(Math.abs(at(stop + 1.5) - (25 + (at(stop + 0.02) - 25) * Math.exp(-1.48 / TAU)))).toBeLessThan(0.05);
    // It looks twice a second, and the plate goes on warming until it does.
    expect(Math.max(...temp!.y)).toBeLessThan(40 + 0.6 * watts * K / TAU);
  }, 120_000);

  it("going back gives the same numbers, and what is changed there starts another future", async () => {
    const r = await start("uno_thermostat", "thermostat", { temperature: plate() });
    r.to(2);
    const then = r.device().senses![0]!.value, lines = r.lines();
    r.to(6);
    const late = r.device().senses![0]!.value, all = r.lines();
    r.run.goTo(2 * HZ);
    expect(r.device().senses![0]!.value).toBe(then);
    expect(r.lines()).toEqual(lines);
    r.to(6);
    expect(r.device().senses![0]!.value).toBe(late);
    expect(r.lines()).toEqual(all);
    // A hand on the sensor holds it at 20 °C: the program heats on, and the plate under it gets warmer than it lets it.
    r.run.goTo(2 * HZ);
    r.run.input("U1", { kind: "temperature", value: 20 });
    r.to(6);
    expect(r.lines().at(-1)).toMatch(/heating/);
    r.run.input("U1", { kind: "temperature", value: null });
    r.to(6.02);
    expect(r.device().senses![0]!.value).toBeGreaterThan(41);
  }, 120_000);
});
