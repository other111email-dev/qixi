/**
 * The exchange between ngspice and a part's firmware (D0526), against a stand-in for ngspice's `d_process` that keeps its
 * rules (cfunc.mod: a line is passed on only when it differs from the program's own last answer; a time step taken back
 * is asked for again, and its answer dropped). However often a step is taken back, the circuit ends with the signals wanted.
 */
import { describe, expect, it } from "vitest";
import { WAKE_CYCLES } from "@zhinu/core";
import { Ended, LONGEST } from "./sim/firmware-emulator.ts";
import { Pipe } from "./sim/firmware-child.ts";

const wake = [...WAKE_CYCLES];
const layout = { signals: 3 + wake.length, inputs: 2, wake: 3 };

/** ngspice's side: `back(n)` says how often call n is taken back. */
function ngspice(back: (n: number) => number) {
  const lines = layout.signals * 2;
  let time = 0;
  let calls = 0;
  let queue: Buffer[] = [Buffer.from([1, layout.inputs, lines])];
  /** What d_process last heard (UNKNOWN at first), and what the circuit's nodes have: as committed, and before the last call. */
  let heard = new Array<number>(lines).fill(-1);
  let net = new Array<number>(lines).fill(-1);
  let kept = [...net];
  let again = 0;
  let hello = true;
  const call = (t: number) => {
    const b = Buffer.alloc(9);
    b.writeDoubleLE(t, 0);
    queue.push(b);
  };
  const level = (s: number) => (Math.max(0, net[2 * s]!) ^ Math.max(0, net[2 * s + 1]!)) as 0 | 1;
  let woken = wake.map(() => 0);
  const io = {
    read(n: number) {
      const b = queue.shift();
      if (!b) throw new Ended();
      if (b.length !== n) throw new Error(`asked for ${n} bytes, ${b.length} there`);
      return b;
    },
    write(b: Uint8Array) {
      if (hello) {
        hello = false;
        call(time);
        return;
      }
      for (let i = 0; i < lines; i++) {
        const v = (b[i >> 3]! >> (i & 7)) & 1;
        if (v !== heard[i]) net[i] = v;
        heard[i] = v;
      }
      if (again > 0) {
        // Taken back: the nodes go to what they were, d_process's own memory doesn't.
        again--;
        net = [...kept];
        call(time);
        return;
      }
      const now = wake.map((_, i) => level(layout.wake + i));
      const rang = now.map((v, i) => (v !== woken[i] ? i : -1)).filter((i) => i >= 0);
      if (rang.length !== 1) throw new Error(`${rang.length} wake lines rang at call ${calls}`);
      woken = now;
      time += wake[rang[0]!]! / 16e6;
      kept = [...net];
      again = back(++calls);
      call(time);
    },
  };
  return { io, level, get time() { return time; }, get calls() { return calls; } };
}

describe("the exchange", () => {
  it.each([["no step", () => 0], ["every step", () => 1], ["steps at random", (n: number) => (n * 7919) % 5 % 3]] as const)("gives the circuit every signal at its cycle with %s taken back", (_n, back) => {
    const sim = ngspice(back);
    const pipe = new Pipe(layout, wake, sim.io);
    pipe.hello();
    pipe.begin();
    const signals = new Uint8Array(layout.signals);
    let cycles = 0;
    let seed = 1;
    for (let i = 0; i < 400; i++) {
      seed = (seed * 16807) % 2147483647;
      for (let s = 0; s < 3; s++) signals[s] = (seed >> s) & 1;
      const step = 1 + (seed % LONGEST);
      cycles += step;
      pipe.advance(signals, step);
      expect(sim.time).toBeCloseTo(cycles / 16e6, 12);
      for (let s = 0; s < 3; s++) expect(sim.level(s)).toBe(signals[s]);
    }
    expect(pipe.cycles).toBe(cycles);
  });
  it("says so when a call comes at another moment than the one asked for", () => {
    const sim = ngspice(() => 0);
    let n = 0;
    const late = { ...sim.io, read: (k: number) => { const b = sim.io.read(k); if (k === 9 && ++n > 3) b.writeDoubleLE(b.readDoubleLE(0) + 31.25e-9, 0); return b; } };
    const pipe = new Pipe(layout, wake, late);
    pipe.hello();
    pipe.begin();
    expect(() => { for (let i = 0; i < 9; i++) pipe.advance(new Uint8Array(layout.signals), 100); }).toThrow(/lost step by 31 ns/);
  });
  it("ends the run when the time goes back in the middle, and starts the chip again only from the start", () => {
    const back = (to: (t: number) => number) => {
      const sim = ngspice(() => 0);
      let n = 0;
      const io = { ...sim.io, read: (k: number) => { const b = sim.io.read(k); if (k === 9 && ++n === 6) b.writeDoubleLE(to(b.readDoubleLE(0)), 0); return b; } };
      const pipe = new Pipe(layout, wake, io);
      pipe.hello();
      pipe.begin();
      try {
        for (let i = 0; i < 9; i++) pipe.advance(new Uint8Array(layout.signals), 1600);
      } catch (e) {
        return e as Error;
      }
      return undefined;
    };
    expect(back((t) => t / 2)?.message).toMatch(/lost step: the time went back/);
    expect(back(() => 0)?.message).toBe("");
  });
});
