/**
 * The live run itself (D0528), driven without its worker, on sketches built here and circuits written by hand: what is kept
 * of a slow pin, a pin's current, going back, and long runs. Skips where the Arduino AVR core isn't installed.
 */
import { FW_R_HIGH, FW_R_LOW, type QuickNetlist } from "@zhinu/core";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { buildProgram } from "./build.ts";
import { readElf } from "./elf.ts";
import { LiveRun } from "./live-run.ts";
import type { LiveJob } from "./live-types.ts";
import { debugInfo } from "./pins.ts";
import { unoToolsForTests } from "./uno-tools-for-tests.ts";

vi.setConfig({ testTimeout: 60_000 }); // long runs, on a busy computer

const tools = await unoToolsForTests();
const LED = { is: 1e-18, n: 1.9, rs: 2 };
const net = (parts: QuickNetlist["parts"]): QuickNetlist => ({ ref: "A1", symbol: "x", fixed: { GND: 0, "+5V": 5 }, parts, pins: [{ name: "D9", port: "b", bit: 1, net: "D9" }], nets: [], notes: [] });
/** An LED that lights while the pin is high, and one from 5 V that lights while it is low. */
const toGround = (ohms: number) => net([{ kind: "R", ref: "R1", a: "D9", b: "A", ohms }, { kind: "D", ref: "D1", a: "A", b: "GND", ...LED, led: true }]);
const fromSupply = (ohms: number) => net([{ kind: "R", ref: "R1", a: "+5V", b: "A", ohms }, { kind: "D", ref: "D1", a: "A", b: "D9", ...LED, led: true }]);
const knob = net([{ kind: "pot", ref: "RV1", a: "GND", w: "K", b: "+5V", ohms: 10e3, position: 0.5 }, { kind: "button", ref: "SW1", a: "D9", b: "GND", pressed: false }]);

async function sketch(text: string): Promise<(n: QuickNetlist, most?: number) => LiveRun> {
  const b = await buildProgram(tools as Exclude<typeof tools, string>, "t", "t.ino", { "t.ino": text }, "x");
  expect(b.build.problems).toEqual([]);
  const info = debugInfo(readElf(b.elf!), { "t.ino": text });
  return (n, most) => new LiveRun({ id: "x", program: "t", hex: b.hex!, net: n, ...info, notes: [] } satisfies LiveJob, most);
}
const to = (run: LiveRun, s: number) => run.run(Math.round(s * 16e6), false, false);
/** The live run's own answer from every point it keeps, the slow way: lowest, highest, average. */
const exact = (run: LiveRun, from: number, till: number, name: string) => {
  const w = run.traces(from, till, [name], 1e9)[0]!;
  expect(w.mean).toBeUndefined();
  let area = 0;
  for (let i = 1; i < w.t.length; i++) area += ((w.y[i]! + w.y[i - 1]!) / 2) * (w.t[i]! - w.t[i - 1]!);
  return { points: w.t.length, lo: w.y.reduce((a, b) => Math.min(a, b)), hi: w.y.reduce((a, b) => Math.max(a, b)), mean: area / (till - from) };
};

describe.skipIf(typeof tools === "string")("a live run", () => {
  let blink: Awaited<ReturnType<typeof sketch>>, still: typeof blink, fast: typeof blink;
  beforeAll(async () => {
    blink = await sketch("void setup() { pinMode(9, OUTPUT); }\nvoid loop() { digitalWrite(9, HIGH); delay(500); digitalWrite(9, LOW); delay(500); }\n");
    still = await sketch("void setup() {}\nvoid loop() { delay(1); }\n");
    fast = await sketch("void setup() { analogWrite(9, 100); }\nvoid loop() {}\n");
  }, 60_000);

  it("keeps a slow pin's edges as edges, with the right voltage between them", () => {
    const run = blink(toGround(220));
    to(run, 1.7);
    const w = run.traces(0, 1.7, ["D9"], 5000)[0]!;
    const edges = w.t.slice(1).map((t, i) => ({ t, dt: t - w.t[i]!, dy: w.y[i + 1]! - w.y[i]! })).filter((e) => Math.abs(e.dy) > 2);
    expect(edges.map((e) => Math.sign(e.dy))).toEqual([1, -1, 1, -1]);
    for (const e of edges) expect(e.dt).toBeLessThan(5e-6);
    expect(edges[1]!.t).toBeCloseTo(0.5, 3);
    expect(edges[2]!.t).toBeCloseTo(1, 3);
    // Nothing in between is on the way from one to the other.
    for (const [t, high] of [[0.25, true], [0.45, true], [0.55, false], [0.75, false], [0.95, false], [1.25, true]] as const) {
      const v = run.at(t).nets["D9"]!;
      if (high) expect(v, `${t} s`).toBeGreaterThan(4.6);
      else expect(Math.abs(v), `${t} s`).toBeLessThan(0.01);
    }
  });

  it("a pin's current is the one while it conducts, for both ways to wire an LED and any duty", async () => {
    // By hand: 5 V = i·(R + the pin's own resistance + the LED's) + n·Vt·ln(i/Is + 1).
    const byHand = (ohms: number, pin: number) => {
      let a = 0, b = 1;
      for (let k = 0; k < 60; k++) {
        const i = (a + b) / 2;
        if (i * (ohms + pin + LED.rs) + LED.n * 0.025852 * Math.log(i / LED.is + 1) > 5) b = i;
        else a = i;
      }
      return a * 1000;
    };
    // A sensible resistor: well under the 40 mA. Far too small a one: over it.
    expect(Math.max(byHand(220, FW_R_HIGH), byHand(220, FW_R_LOW))).toBeLessThan(15);
    expect(Math.min(byHand(22, FW_R_HIGH), byHand(22, FW_R_LOW))).toBeGreaterThan(41);
    for (const percent of [5, 50, 95]) {
      const pwm = await sketch(`void setup() { analogWrite(9, ${Math.round(percent * 2.55)}); }\nvoid loop() {}\n`);
      for (const [wiring, pin] of [[toGround, FW_R_HIGH], [fromSupply, FW_R_LOW]] as const) {
        const said = (ohms: number) => {
          const run = pwm(wiring(ohms));
          to(run, 0.1);
          return run.state("paused", 0).parts["A1"]?.warning;
        };
        expect(said(220), `220 ohm, ${percent} %`).toBeUndefined();
        const mA = Number(/^D9: (\d+) mA/.exec(said(22) ?? "")?.[1]);
        expect(Math.abs(mA - byHand(22, pin)), `22 ohm, ${percent} %: ${mA} mA`).toBeLessThan(1);
      }
    }
  }, 60_000);

  it("a knob turned at this very moment stays turned when another part is worked", () => {
    const run = still(knob);
    to(run, 0.1);
    const now = run.emu.cycles;
    run.input("RV1", { kind: "position", value: 0.9 });
    run.goTo(now);
    expect(run.state("paused", 0).parts["RV1"]!.position).toBe(0.9);
    run.input("SW1", { kind: "pressed", value: true });
    to(run, 0.2);
    expect(run.state("paused", 0).parts).toMatchObject({ RV1: { position: 0.9 }, SW1: { pressed: true } });
    expect(run.emu.quick.volts("K")).toBeCloseTo(4.5, 2);
    // The same from any moment before it.
    run.goTo(0.05 * 16e6);
    expect(run.state("paused", 0).parts["RV1"]!.position).toBe(0.5);
    run.goTo(0.15 * 16e6);
    expect(run.state("paused", 0).parts).toMatchObject({ RV1: { position: 0.9 }, SW1: { pressed: true } });
  });

  it("going back past waveforms let go for memory: they begin again there", () => {
    // Room for a few seconds of this pin's waveforms; the kept states reach back to the start.
    const run = fast(net([...toGround(220).parts, ...knob.parts.filter((p) => p.kind === "pot")]), 800_000);
    to(run, 10);
    const lost = Number(/before ([\d.]+) s were let go/.exec(run.state("paused", 0).notes.join(" "))![1]);
    expect(lost).toBeGreaterThan(1);
    run.goTo(0.5 * 16e6);
    run.input("RV1", { kind: "position", value: 0.8 });
    const t0 = run.t;
    to(run, 0.7);
    const w = run.traces(0, 0.7, ["D9", "K"], 1e6);
    // From the change on, everything; and nothing of the old future.
    // (The circuit follows the chip in steps of a tenth of a millisecond or so.)
    expect(w[0]!.t[0]!).toBeCloseTo(t0, 3);
    expect(w[0]!.y.filter((v, i) => i > 0 && v > 2.5 && w[0]!.y[i - 1]! <= 2.5).length).toBeGreaterThan(90);
    expect(run.at(0.6).nets["K"]).toBeCloseTo(4, 2);
  });

  it("what a run keeps stops growing at its budget: states, waveforms and what was turned", () => {
    const most = 1_000_000, run = fast(knob, most), kept = () => { const k = run.kept; return k.states + k.waves + k.looks + k.inputs; };
    const seen: number[] = [];
    for (let s = 1; s <= 30; s++) {
      run.input("RV1", { kind: "position", value: s / 30 });
      to(run, s);
      run.traces(0, s, ["D9", "K"], 100); // looked at, a chunk takes more
      seen.push(kept());
    }
    expect(run.kept.inputs).toBe(30 * 200);
    // One more chunk and one more state than the budget at most, however long it runs.
    for (const b of seen) expect(b).toBeLessThan(most * 1.25);
    expect(Math.max(...seen.slice(20))).toBeLessThan(Math.max(...seen.slice(10, 20)) * 1.1);
    const notes = run.state("paused", 0).notes.join(" ");
    expect(notes).toMatch(/Waveforms before \d+\.\d s were let go to save memory/);
    expect(notes).toMatch(/keeps fewer moments|no further/);
    run.room(most / 4);
    expect(kept()).toBeLessThan(most / 2);
  });

  it("a pin that stands still, then switches, is drawn still until it switches, and again after", async () => {
    const run = (await sketch("void setup() { pinMode(9, OUTPUT); delay(2000); analogWrite(9, 100); delay(1000); analogWrite(9, 0); }\nvoid loop() { delay(1); }\n"))(toGround(220));
    to(run, 5);
    const [w] = run.traces(0, 5, ["D9"], 800);
    /** What the line through the drawn points shows at `t`. */
    const drawn = (y: number[], t: number) => { const i = w!.t.findIndex((x) => x > t); return y[i - 1]! + ((y[i]! - y[i - 1]!) * (t - w!.t[i - 1]!)) / (w!.t[i]! - w!.t[i - 1]!); };
    expect(w!.t).toEqual([...w!.t].sort((a, b) => a - b));
    expect(w!.mean).toHaveLength(w!.t.length);
    expect(w!.t.length).toBeLessThan(900);
    for (const t of [0.1, 0.5, 1, 1.5, 1.9, 1.98, 3.05, 3.5, 4, 4.9]) for (const y of [w!.mean!, w!.y]) expect(Math.abs(drawn(y, t)), `${t} s`).toBeLessThan(0.01);
    const { mean } = exact(run, 2.1, 2.9, "D9");
    for (const t of [2.05, 2.3, 2.5, 2.95]) expect(Math.abs(drawn(w!.mean!, t) / mean - 1), `${t} s`).toBeLessThan(0.03);
  });

  it("looking at a run that stands still doesn't make it keep more without end: one spelling a signal, and a limit", () => {
    const run = fast(toGround(220)), look = (...names: string[]) => { run.traces(1, 19, names, 100); const k = run.kept; return k.states + k.waves + k.looks + k.inputs; };
    to(run, 20);
    look("I(D1)", "D9");
    const { looks } = run.kept;
    expect(looks).toBeGreaterThan(0);
    // The same two: a current written small, and the net by its own name or its pin's.
    look("i(D1)", "I(D1)", "D9");
    expect(run.kept.looks).toBe(looks);
    look("A", "GND", "+5V");
    expect(run.kept.looks).toBeGreaterThan(looks);
    // Little room: what was worked out goes, never the waveforms, and the whole stays within it.
    const before = run.traces(1, 19, ["D9", "A"], 100), room = 2 * run.kept.waves + 10_000;
    run.room(room);
    for (let i = 0; i < 5; i++) expect(look("I(D1)", "D9", "A", "GND", "+5V")).toBeLessThanOrEqual(room);
    expect(run.kept.looks).toBeLessThanOrEqual(room / 8);
    expect(run.traces(1, 19, ["D9", "A"], 100)).toEqual(before);
  });

  it("a wide view of a long run doesn't go through every point again, and shows the same", () => {
    const run = fast(toGround(220));
    to(run, 20);
    const q = run.emu.quick, amps = q.diodeAmps.bind(q);
    let asked = 0;
    q.diodeAmps = (i, v) => (asked++, amps(i, v));
    const names = ["D9", "I(D1)"];
    const all = exact(run, 1, 19, "I(D1)");
    expect(all.points).toBeGreaterThan(20_000);
    // 100 points for 18 s: as many seconds a point as a few minutes on a whole screen.
    run.traces(1, 19, names, 100);
    asked = 0;
    const wide = run.traces(1, 19, names, 100);
    expect(asked).toBeLessThan(all.points / 4);
    wide.forEach((w, k) => {
      const e = exact(run, 1, 19, names[k]!);
      expect(w.t.length).toBeLessThanOrEqual(110);
      expect(w.t).toEqual([...w.t].sort((a, b) => a - b));
      expect(w.y.reduce((a, b) => Math.min(a, b))).toBe(e.lo);
      expect(w.y.reduce((a, b) => Math.max(a, b))).toBe(e.hi);
      expect(w.mean).toHaveLength(w.t.length);
      // The same PWM all along: each average is the whole's.
      for (const m of w.mean!) expect(Math.abs(m / e.mean - 1)).toBeLessThan(0.03);
    });
    // Let go again with the future it is of.
    run.goTo(10 * 16e6);
    expect(run.traces(1, 9, names, 400)[0]!.mean).toHaveLength(run.traces(1, 9, names, 400)[0]!.t.length);
  }, 60_000);
});
