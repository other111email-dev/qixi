/** A stretch in mid-program (D0530): the emulator goes there on recorded inputs, then joins ngspice. Skips without ngspice. */
import { mkdtempSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, buildRunDeck, buildSpice, connectSession, firmwareHash, parseIntelHex, plotsFrom, quickNetlist, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
import { meansOf } from "./code/live-run.ts";
import { runDetail } from "./code/detail.ts";
import { DetailChip, type LiveWay } from "./code/detail-chip.ts";
import { findXspice, runDeckIn } from "./sim/ngspice.ts";
import { finishFirmware, firmwareDeckOptions, firmwareReads, startFirmware } from "./sim/firmware.ts";
import { STRETCH, stretchCircuit } from "./sim/stretch.ts";

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
const REPO = join(import.meta.dirname, "../../..");
const xspice = await findXspice(true);
const hex = readFileSync(join(REPO, "fixtures/firmware/pwm-adc.hex"), "utf8");
let close: () => void;
let c: SessionClient;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  close = () => http.close();
  c = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, { kind: "human", id: "Ben" } as Actor, WebSocket as never);
  await c.call("cell.open", { id: "fixture/sim_uno" });
});
afterAll(() => (c?.close(), close()));

describe.skipIf(!xspice.available)("a stretch in mid-program", () => {
  it("goes on where the quick run was", async () => {
    const a1 = Object.values((await c.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols).find((s) => s.annotations[0]!.reference === "A1")!.uuid;
    await c.call("sim.firmware.set", { symbol: a1, file: "pwm-adc.hex", text: hex });
    const project = (await c.call("state.get", {}))!.project;
    const n = buildSpice(project, { readFirmware: () => hex });
    const from = 0.0099;
    const way: LiveWay = { cycles: from * 16e6, hash: firmwareHash(hex), quickNet: quickNetlist(project, a1), works: [] };
    const q = new DetailChip(parseIntelHex(hex).flash, way.quickNet);
    q.goTo(way);
    const run = async (text: string, starts: Record<string, LiveWay>) => {
      const dir = mkdtempSync(join(tmpdir(), "zhinu-stretch-"));
      const rd = buildRunDeck(`t\n.include ../circuit.cir\n${text}`, n.circuit, { firmware: firmwareDeckOptions(n), program: true });
      const fw = startFirmware(n, rd, dir, () => hex, starts);
      const out = await runDeckIn(fw.deck, dir, { env: fw.env, own: firmwareReads(), helpers: true });
      const f = await finishFirmware(n, dir, out.plots, 1);
      expect(f.error, out.log).toBeUndefined();
      const vec = (name: string) => out.plots[0]!.vectors.find((v) => v.name === name)!.real;
      return { f, t: vec("time"), filt: vec(`v(${n.nodes["/FILT"]!.toLowerCase()})`) };
    };
    const part = await run([".tran 10u 2m", ...stretchCircuit(n, { nets: q.volts(), inputs: {} }).lines].join("\n"), { A1: way });
    const whole = await run(".tran 10u 12m", {});
    const t0 = q.sinceStart;
    const at = (r: typeof part, t: number) => r.filt[r.t.findIndex((x) => x >= t)]!;
    // The same waveform as the run from reset, ripple and all, and the same serial text at the same moments.
    for (const dt of [2e-4, 5e-4, 1e-3, 1.5e-3, 1.9e-3]) expect(Math.abs(at(part, dt) - at(whole, t0 + dt)), `${dt}`).toBeLessThan(0.02);
    expect(part.f.parts[0]!.lines.length).toBeGreaterThan(0);
    part.f.parts[0]!.lines.forEach((l, i) => expect(l.t).toBeCloseTo(whole.f.parts[0]!.lines[i]!.t, 5));
  }, 60_000);
});

describe.skipIf(!xspice.available)("a stretch of the knob dimmer", () => {
  it("after the knob was turned: the knob, the pulses and the filter are where the live run had them", async () => {
    const knob = readFileSync(join(REPO, "fixtures/firmware/knob-dimmer.hex"), "utf8");
    await c.call("cell.open", { id: "fixture/knob_dimmer" });
    const a1 = Object.values((await c.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols).find((s) => s.annotations[0]!.reference === "A1")!.uuid;
    await c.call("sim.firmware.set", { symbol: a1, file: "knob-dimmer.hex", text: knob });
    const project = (await c.call("state.get", {}))!.project;
    const n = buildSpice(project, { readFirmware: () => knob });
    const way: LiveWay = { cycles: 0.13 * 16e6, hash: firmwareHash(knob), quickNet: quickNetlist(project, a1), works: [[0.06 * 16e6, "RV1", "position", 0.8]] };
    const q = new DetailChip(parseIntelHex(knob).flash, way.quickNet);
    q.goTo(way);
    const put = stretchCircuit(n, { nets: q.volts(), inputs: { RV1: { kind: "position", value: 0.8 } } });
    const dir = mkdtempSync(join(tmpdir(), "zhinu-stretch-"));
    const rd = buildRunDeck(["t", ".include ../circuit.cir", ".tran 10u 8.16m", ...put.lines].join("\n"), n.circuit, { firmware: firmwareDeckOptions(n), program: true, point: { params: [], alters: put.alters } });
    const fw = startFirmware(n, rd, dir, () => knob, { A1: way });
    const out = await runDeckIn(fw.deck, dir, { env: fw.env, own: firmwareReads(), helpers: true });
    expect((await finishFirmware(n, dir, out.plots, 1)).error, out.log).toBeUndefined();
    const vec = (name: string) => out.plots[0]!.vectors.find((v) => v.name === name)!.real;
    const t = vec("time");
    const mean = (y: number[]) => y.slice(1).reduce((a, v, i) => a + ((v + y[i]!) / 2) * (t[i + 1]! - t[i]!), 0) / (t.at(-1)! - t[0]!);
    const at = q.volts();
    // The knob: 0.8 of 5 V, in both. SPICE's knob is loaded only by the pin's 100 MΩ, as the quick one is.
    expect(at["KNOB"]).toBeCloseTo(4, 1);
    expect(mean(vec("v(/knob)"))).toBeCloseTo(at["KNOB"]!, 2);
    // From the first instant: the chip's sampling capacitor is charged already.
    expect(Math.min(...vec("v(/knob)"))).toBeGreaterThan(3.95);
    expect(vec("v(/filt)")[0]!).toBeCloseTo(at["FILT"]!, 3);
    // The quick run goes on beside it: both filters rise alike, within 2 % at the end of four PWM periods.
    let sum = 0;
    for (let k = 1; k <= 400; k++) {
      q.goTo({ ...way, works: [], cycles: Math.round(way.cycles + (k * 0.00816 * 16e6) / 400) });
      sum += q.volts()["FILT"]! / 400;
    }
    expect(Math.abs(mean(vec("v(/filt)")) / sum - 1)).toBeLessThan(0.02);
    // Real pulses: 490 Hz, four of them.
    const pwm = vec("v(/pwm)");
    expect(pwm.filter((v, i) => i > 0 && v > 2.5 && pwm[i - 1]! <= 2.5).length).toBeGreaterThanOrEqual(3);
    // Code built again since is another program: never run as this one's.
    expect(() => startFirmware(n, rd, dir, () => knob, { A1: { ...way, hash: "x" } })).toThrow(/built again/);
  }, 90_000);
});

describe.skipIf(!xspice.available)("a stretch of the knob motor", () => {
  it("the motor turns on at the speed it had, driven by the program's own pulses (Q0150)", async () => {
    const hexText = readFileSync(join(REPO, "fixtures/firmware/knob-motor.hex"), "utf8");
    await c.call("cell.open", { id: "fixture/knob_motor" });
    const a1 = Object.values((await c.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols).find((s) => s.annotations[0]!.reference === "A1")!.uuid;
    await c.call("sim.firmware.set", { symbol: a1, file: "knob-motor.hex", text: hexText });
    const project = (await c.call("state.get", {}))!.project;
    const n = buildSpice(project, { readFirmware: () => hexText });
    // Still speeding up: 0.05 s after reset, the knob half way.
    const way: LiveWay = { cycles: 0.05 * 16e6, hash: firmwareHash(hexText), quickNet: quickNetlist(project, a1), works: [] };
    const q = new DetailChip(parseIntelHex(hexText).flash, way.quickNet);
    q.goTo(way);
    const m = () => q.quick.motors[0]!.run!, from = m().speed, free = m().c.free;
    expect(from / free).toBeGreaterThan(0.1);
    const put = stretchCircuit(n, { nets: q.volts(), motors: { M1: from }, inputs: {}, quick: way.quickNet });
    const dir = mkdtempSync(join(tmpdir(), "zhinu-stretch-")), SPAN = 0.02;
    const rd = buildRunDeck(["t", ".include ../circuit.cir", `.tran 20u ${SPAN}`, ...put.lines].join("\n"), n.circuit, { firmware: firmwareDeckOptions(n), program: true });
    const fw = startFirmware(n, rd, dir, () => hexText, { A1: way });
    const out = await runDeckIn(fw.deck, dir, { env: fw.env, own: firmwareReads(), helpers: true });
    expect((await finishFirmware(n, dir, out.plots, 1)).error, out.log).toBeUndefined();
    const vec = (name: string) => out.plots[0]!.vectors.find((v) => v.name.toLowerCase() === name)?.real ?? expect.fail(`no ${name}: ${out.plots[0]!.vectors.map((v) => v.name).join(" ")}`);
    const t = vec("time"), w = vec(`v(${n.elements.find((e) => e.ref === "M1")!.pins[2]!.node.toLowerCase()})`).map((x) => (x * Math.PI) / 30);
    // In a plot it has the name and unit of the live run's.
    expect(plotsFrom(out.plots[0]!, n, "t")[0]!.traces.find((x) => x.name === "speed(M1)")).toMatchObject({ unit: "rpm" });
    expect(w[0]!).toBeCloseTo(from, 3);
    let off = 0;
    for (let k = 1; k <= 40; k++) {
      const at = (k * SPAN) / 41, i = t.findIndex((x) => x >= at);
      q.goTo({ ...way, works: [], cycles: Math.round(way.cycles + at * 16e6) });
      off = Math.max(off, Math.abs(m().speed - w[i]!) / free);
    }
    if (process.env["MOTOR_SHOW"]) console.log(`stretch: from ${from.toFixed(2)} to ${m().speed.toFixed(2)} rad/s, off by ${(100 * off).toFixed(3)} % at most`);
    expect(m().speed).toBeGreaterThan(from + 1);
    // The record's band for starting and PWM.
    expect(off).toBeLessThan(0.03);
  }, 120_000);
});

describe("the circuit where the live run was", () => {
  const el = (ref: string, name: string, line: string, standIn: string | undefined, net = "/X") => ({ ref, name, lines: [line], pins: [{ pin: "1", port: "1", node: "x", net }, { pin: "2", port: "2", node: "0", net: "GND" }], ...(standIn ? { standIn: { id: standIn, assignment: "" } } : {}) });
  it("turns the knob, presses the button and charges only the capacitors", () => {
    const elements = [el("RV1", "RRV1_a", "RRV1_a 5v x {max(10k*0.5, 1m)}", "pot", "/K"), el("RV1", "RRV1_b", "RRV1_b x 0 {max(10k*0.5, 1m)}", "pot", "/K"), el("SW1", "RSW1_sw", "RSW1_sw x 0 10m", "switch", "/K"), el("C1", "C1", "C1 x 0 10u", undefined, "/FILT")] as never;
    const r = stretchCircuit({ elements }, { nets: { "/FILT": 1.9, "/K": 3 }, inputs: { RV1: { kind: "position", value: 0 }, SW1: { kind: "pressed", value: false } } });
    expect(r.lines).toEqual([".ic v(x)=1.9"]);
    // Position 0 is a real position, all the way to pin 1.
    expect(r.alters).toEqual([["RRV1_a", "0.001"], ["RRV1_b", "10000"], ["RSW1_sw", "1G"]]);
  });
});

it("puts a stretch at the moment the chip really stood at, not the one asked for", async () => {
  let deck = "", from = 0;
  const done = await new Promise<{ from: number; to: number; state: string }>((ok) => runDetail(1, 1.01, {
    ref: "A1", reached: 2, update: ok,
    // In the middle of delay(): the next event is 0.5 ms on.
    startAt: async () => ({ cycles: 1.0005 * 16e6, hash: "", quickNet: {} as never, works: [], nets: {}, motors: {}, turned: {}, changed: [1.0002], what: ["RV1 was turned"] }),
    simRun: async (p) => {
      deck = p.text;
      from = (p as unknown as Record<symbol, { from: number }>)[STRETCH]!.from;
      return { run: { dir: "x" } };
    },
  }));
  expect(from).toBeCloseTo(1.0005, 9);
  expect(done).toMatchObject({ from, to: 1.01, state: "done" });
  expect(Number(deck.split(" ")[2])).toBeCloseTo(0.0095, 8);
});

it("a change inside the stretch is refused, saying what it was and when", async () => {
  const done = await new Promise<{ state: string; error?: string }>((ok) => runDetail(1, 1.01, {
    ref: "A1", reached: 2, update: ok,
    startAt: async () => ({ cycles: 16e6, hash: "", quickNet: {} as never, works: [], nets: {}, motors: {}, turned: {}, changed: [0.5, 1.004], what: ["RV1 was turned", "M1's current was set"] }),
    simRun: async () => ({ run: { dir: "x" } }),
  }));
  expect(done).toMatchObject({ state: "failed", error: expect.stringMatching(/^M1's current was set at 1\.0040 s, inside this stretch/) });
});

it("a thinned waveform's average: a square wave's duty, and its ends", () => {
  const t: number[] = [], y: number[] = [];
  for (let i = 0; i < 50; i++) (t.push(i, i, i + 0.3, i + 0.3), y.push(0, 5, 5, 0));
  t.push(50), y.push(0);
  const m = meansOf(Float64Array.from(t), Float64Array.from(y), [0, 10, 20.7, 40, 50], 5);
  for (const v of m) expect(v).toBeCloseTo(1.5, 6);
});
