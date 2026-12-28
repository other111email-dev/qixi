/**
 * The program ngspice starts for a part that runs firmware (D0526), through its own `d_process` code model (ngspice 47
 * src/xspice/icm/digital/d_process/cfunc.mod; read there, nothing copied): it talks on stdin and stdout, in bytes.
 *
 *   first:  ngspice sends 1, the number of inputs, the number of outputs; the program answers the same three bytes.
 *   then, at each call: ngspice sends the time (a double, little-endian) and the inputs, a bit each, lowest first; the
 *   program answers the outputs the same way. ngspice waits for the answer, so the two never run at once.
 *
 * Started by `qixi-firmware.mjs` in the run's folder with the part's key; reads `firmware-<key>.json` (FirmwareJob) there
 * and adds two lines to `firmware-<key>.out` for each analysis: `{"begin": id}` as it starts, `{"id": id, …}` with its results.
 * ngspice starts a new program for each analysis and closes them all at its end, so only the first lines are in order. It
 * ends when ngspice closes the pipe, whether the run finished, was stopped or crashed.
 *
 * ngspice may ask again for a moment it already asked for, having taken back a time step; the same answer is given again.
 * It may also start over (a `.step`, a second analysis): the time goes back, and the chip starts again from reset.
 */
import { appendFileSync, readFileSync, readSync, writeSync } from "node:fs";
import type { FirmwareLayout } from "@zhinu/core";
import type { DetailChip, LiveWay } from "../code/detail-chip.ts";
import { type Circuit, Ended, FirmwareEmulator, TimeUp, TooBusy } from "./firmware-emulator.ts";

/** `firmware-<key>.json`. */
export interface FirmwareJob {
  layout: FirmwareLayout;
  /** Waits by signal, in clock cycles (core WAKE_CYCLES). */
  wake: number[];
  /** Flash contents, base64. */
  flash: string;
  maxCycles: number;
  /** Most exchanges with the circuit in one analysis (sim/firmware.ts exchangesFor). */
  maxExchanges: number;
  /** Start in mid-program (D0530): go there as the live run did, then join the circuit. */
  start?: LiveWay;
}

/** A call this far (s) from the moment asked for means the exchange broke: a clock cycle is 62.5 ns. */
const LOST = 20e-9;

/** The time went back to the start: a new analysis. Its first call is waiting for an answer. */
class Restart extends Error {}

/** Exactly `n` bytes from stdin, or `Ended`. */
function read(n: number): Buffer {
  const b = Buffer.alloc(n);
  for (let at = 0; at < n; ) {
    let k: number;
    try {
      k = readSync(0, b, at, n - at, null);
    } catch {
      throw new Ended(); // Windows says EOF as an error
    }
    if (!k) throw new Ended();
    at += k;
  }
  return b;
}
function write(b: Uint8Array): void {
  try {
    for (let at = 0; at < b.length; ) at += writeSync(1, b, at);
  } catch {
    throw new Ended();
  }
}

/** The exchange with ngspice: waits, paired lines, calls asked twice. */
export class Pipe implements Circuit {
  start = 0;
  inputs: Uint8Array;
  replays = 0;
  /** Clock cycles since `start`, and the furthest (s) a call came from the moment asked for. */
  cycles = 0;
  late = 0;
  private readonly wake: number[];
  private readonly offset: number;
  private last = -1;
  /** Signals as last asked for, and per line: what d_process was last told (−1: nothing yet), what ngspice has, what it had before the last call. */
  private readonly want: Uint8Array;
  private readonly old: Int8Array;
  private readonly net: Uint8Array;
  private readonly prev: Uint8Array;
  private readonly nIn: number;
  private readonly io: { read(n: number): Buffer; write(b: Uint8Array): void };

  constructor(layout: Pick<FirmwareLayout, "signals" | "inputs" | "wake">, wake: number[], io: { read(n: number): Buffer; write(b: Uint8Array): void } = { read, write }) {
    this.io = io;
    this.wake = wake;
    this.offset = layout.wake;
    this.nIn = layout.inputs;
    this.want = new Uint8Array(layout.signals);
    this.old = new Int8Array(2 * layout.signals);
    this.net = new Uint8Array(2 * layout.signals);
    this.prev = new Uint8Array(2 * layout.signals);
    this.inputs = new Uint8Array(layout.inputs);
  }

  hello(): void {
    const h = this.io.read(3);
    if (h[0] !== 1 || h[1] !== this.nIn || h[2] !== this.want.length * 2) throw new Error(`ngspice's exchange has ${h[1]} inputs and ${h[2]} outputs (version ${h[0]}), not ${this.nIn} and ${this.want.length * 2}`);
    this.io.write(h);
  }

  /** The first call of an analysis (already read when the time went back). */
  begin(waiting = false): void {
    if (!waiting) this.call();
    this.want.fill(0);
    this.old.fill(-1);
    this.net.fill(0);
    this.prev.fill(0);
    this.start = this.last;
    this.cycles = 0;
  }

  private call(): number {
    const b = this.io.read(8 + Math.ceil(this.nIn / 8));
    const t = Math.abs(b.readDoubleLE(0)); // negative while its reset input is on (never used here)
    for (let i = 0; i < this.nIn; i++) this.inputs[i] = (b[8 + (i >> 3)]! >> (i & 7)) & 1;
    const before = this.last;
    this.last = t;
    return before;
  }

  /**
   * The answer that gives every signal its wanted value. d_process passes on a line only when it differs from its own
   * last answer, so after a time step was taken back a line may be out of step with what ngspice has. A line that is, is
   * told what ngspice has (which brings it in step) and the pair's other line makes the value; at most one of a pair is
   * ever out of step.
   */
  private encode(): Uint8Array {
    const { old, net, want } = this;
    const out = new Uint8Array(Math.ceil(old.length / 8));
    for (let s = 0; s < want.length; s++) {
      const a = 2 * s, z = a + 1, w = want[s]!;
      let ya: number, yz: number;
      if (old[a]! < 0) {
        ya = w;
        yz = 0;
      } else {
        const flip = (net[a]! ^ net[z]!) !== w ? 1 : 0;
        if (old[a] !== net[a]) {
          ya = net[a]!;
          yz = net[z]! ^ flip;
        } else {
          ya = net[a]! ^ flip;
          yz = net[z]!;
        }
      }
      old[a] = net[a] = ya;
      old[z] = net[z] = yz;
      if (ya) out[a >> 3]! |= 1 << (a & 7);
      if (yz) out[z >> 3]! |= 1 << (z & 7);
    }
    return out;
  }

  advance(signals: Uint8Array, cycles: number): Uint8Array {
    const { want, wake, offset } = this;
    for (let i = 0; i < signals.length; i++) if (i < offset || i >= offset + wake.length) want[i] = signals[i]!;
    for (let left = cycles; left > 0; ) {
      let k = -1;
      wake.forEach((c, i) => {
        if (c <= left && (k < 0 || c > wake[k]!)) k = i;
      });
      left -= wake[k]!;
      want[offset + k]! ^= 1;
      this.prev.set(this.net);
      this.io.write(this.encode());
      for (;;) {
        const before = this.call();
        if (this.last > before) break;
        if (this.last < before) {
          // Back to where the analysis began: a new one. Anywhere else, a silent reset of the chip would be a wrong result.
          if (this.last - this.start > LOST) throw new Error(`the code and the circuit lost step: the time went back from ${(before * 1000).toFixed(4)} to ${(this.last * 1000).toFixed(4)} ms`);
          throw new Restart();
        }
        this.replays++;
        this.net.set(this.prev);
        this.io.write(this.encode());
      }
      this.cycles += wake[k]!;
      const off = Math.abs(this.last - this.start - this.cycles / 16e6);
      if (off > this.late) this.late = off;
      // Never let the two drift apart unseen: ngspice merges moments that are close when its longest step is long.
      if (off > LOST) throw new Error(`the code and the circuit lost step by ${Math.round(off * 1e9)} ns at ${(this.last * 1000).toFixed(3)} ms. Give the .tran a longest step of 50u or less (its fourth number).`);
    }
    return this.inputs;
  }
}

/** Run one part's code for as long as ngspice asks. */
export async function runFirmware(key: string): Promise<void> {
  const job = JSON.parse(readFileSync(`firmware-${key}.json`, "utf8")) as FirmwareJob;
  const flash = new Uint8Array(Buffer.from(job.flash, "base64"));
  const pipe = new Pipe(job.layout, job.wake);
  const Detail: typeof DetailChip | undefined = job.start ? (await import("../code/detail-chip.ts")).DetailChip : undefined;
  let waiting = false;
  let count = 0;
  try {
    pipe.hello();
    for (;;) {
      pipe.begin(waiting);
      const id = `${process.pid}-${count++}`;
      appendFileSync(`firmware-${key}.out`, `${JSON.stringify({ begin: id })}\n`);
      let chip: FirmwareEmulator;
      let from = 0;
      if (Detail && job.start) {
        const c = new Detail(flash, job.start.quickNet);
        c.goTo(job.start);
        // The chip's clock goes on, so the serial text's times stay the program's own; ngspice's time 0 is this moment.
        c.join(job.layout, pipe, pipe.inputs);
        from = c.from;
        chip = c;
      } else chip = new FirmwareEmulator(flash, job.layout, pipe, pipe.inputs);
      if (process.env["ZHINU_FIRMWARE_DEBUG"]) process.on("exit", () => process.stderr.write(`firmware ${key}: ${pipe.replays} calls asked again, at most ${pipe.late * 1e12} ps off\n`));
      const say = (error?: string) => appendFileSync(`firmware-${key}.out`, `${JSON.stringify({ id, ...chip.result(), ...(error ? { error } : {}) })}\n`);
      let error: string | undefined;
      try {
        try {
          chip.run(from + job.maxCycles, job.maxExchanges);
        } catch (e) {
          if (e instanceof Ended || e instanceof Restart) throw e;
          // The code went wrong or on too long: its pins stay as they are, and the run ends as ngspice planned.
          error = e instanceof TimeUp ? `the code was stopped after ${job.maxCycles / 16_000} ms, the longest a simulation with firmware runs` : e instanceof TooBusy ? `the code changes or reads its pins too often for so long a simulation: it was stopped after ${((chip.cpu.cycles - from) / 16_000).toPrecision(3)} ms, at ${job.maxExchanges} exchanges with the circuit. Shorten the .tran` : `the emulator stopped: ${(e as Error).message}`;
          if (e instanceof TooBusy || /lost step/.test(error)) throw new Ended(error); // the rest of the run would be for nothing
          for (;;) pipe.advance(chip.signals, 4095);
        }
      } catch (e) {
        say(error);
        if (!(e instanceof Restart)) throw e;
        waiting = true;
      }
    }
  } catch (e) {
    if (!(e instanceof Ended)) appendFileSync(`firmware-${key}.out`, `${JSON.stringify({ lines: [], simulated: 0, cycles: 0, exchanges: 0, notes: [], error: (e as Error).message })}\n`);
  }
}
