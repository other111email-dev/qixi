/**
 * An Uno's or Nano's emulator in a live run (D0528), behind live-chip.ts: the firmware emulator of a SPICE run (sim/firmware-emulator.ts) against the quick
 * circuit (core quick-circuit.ts), able to stop at an address and to go back.
 *
 * Going back: `save()` keeps everything the chip and the circuit are at that moment; `load()` puts it back into the same
 * objects, so the events waiting in avr8js (functions of its own parts) stay good. From a saved moment the same inputs at
 * the same clock cycles give the same run again, to the bit.
 *
 * Faster than the SPICE run's: avr8js wakes each timer on every count (three timers at 64 cycles a count in a sketch);
 * here a timer wakes at the next count where something happens (a compare, the top, the wrap). It catches up in between
 * whenever its count is read or its registers are written.
 *
 * And `delay()`: the core's function only looks at the clock over and over until enough milliseconds have gone by. While
 * the code is inside it with interrupts on, the time up to the chip's next event (a timer, serial, a look at a watched
 * pin) is skipped instead of executed; interrupts run as they would, and the last 75 µs run instruction by instruction.
 */
import { avrInstruction, type AVRIOPort, PinState } from "avr8js";
import { FIRMWARE_CLOCK_HZ, type FirmwareLayout, FW_VIH, FW_VIL, FW_VINT, type LiveInput, PIN_LIMIT_A, QuickCircuit, type QuickNetlist, type QuickState } from "@zhinu/core";
import { type Circuit, FirmwareEmulator, LONGEST } from "../sim/firmware-emulator.ts";
import { BREAK, type LiveChip, STATEMENT } from "./live-chip.ts";
import { LiveTwi } from "./live-twi.ts";
import { bytesOf } from "./live-snaps.ts";

/** Clock cycles between looks at the circuit while the code watches a pin (10 µs). */
const WATCH = 160;
const R = { PCICR: 0x68, EIMSK: 0x3d, TCCR0B: 0x45, TCCR1B: 0x81, ADCSRA: 0x7a, ADMUX: 0x7c, MCUCR: 0x55 };
export { BREAK, STATEMENT };
const DELAY = 4;
/** Clock cycles before a delay's end from which it runs as written. */
const DELAY_TAIL = 1200;
/** … and those it runs as written after each skip: a few turns of its loop, so it counts the milliseconds gone by. */
const DELAY_TURN = 400;

class QuickSide implements Circuit {
  readonly start = 0;
  readonly quick: QuickCircuit;
  /** Seconds each pin has been driven high, and low. */
  readonly up: Float64Array;
  readonly down: Float64Array;
  private readonly wired: number[];
  readonly inputs: Uint8Array;
  onRise?: ((pin: number) => void) | undefined;
  constructor(quick: QuickCircuit, wired: number[]) {
    this.quick = quick;
    this.wired = wired;
    this.up = new Float64Array(wired.length);
    this.down = new Float64Array(wired.length);
    this.inputs = new Uint8Array(2 * wired.length);
    this.look();
  }
  look(): Uint8Array {
    const { quick, wired, inputs } = this;
    for (let i = 0; i < wired.length; i++) {
      const v = quick.v[quick.pinNode[wired[i]!]!]!;
      inputs[2 * i] = v <= FW_VIL * 5 ? 1 : 0;
      inputs[2 * i + 1] = v >= FW_VIH * 5 ? 1 : 0;
    }
    return inputs;
  }
  advance(signals: Uint8Array, cycles: number): Uint8Array {
    const { quick, wired, up, down } = this;
    const dt = cycles / FIRMWARE_CLOCK_HZ;
    for (let i = 0; i < wired.length; i++) {
      const p = wired[i]!, high = signals[3 * i] === 1;
      if (high && !quick.high[p]) this.onRise?.(p);
      quick.setPin(p, high, signals[3 * i + 1] === 1, signals[3 * i + 2] === 1);
      if (high) up[i]! += dt;
      else if (signals[3 * i + 1] === 1) down[i]! += dt;
    }
    quick.advance(dt);
    return this.look();
  }
}

export interface LiveSnapshot {
  cycles: number;
  bytes: number;
  chip: { at: object; own: [string, unknown][] }[];
  data: Uint8Array;
  pending: unknown[];
  events: { cycles: number; callback: () => void }[];
  cpu: { pc: number; nextInterrupt: number; maxInterrupt: number };
  emu: { inputs: Uint8Array; signals: Uint8Array; last: number; changed: boolean; tx: number; txFree: number; lines: number; open?: { t: number; bytes: number[] } | undefined; sent: number; baud?: number | undefined; statement: number; look: number; delayEnd: number; delayNext: number };
  up: Float64Array;
  down: Float64Array;
  quick: QuickState;
}

const layoutOf = (net: QuickNetlist, wired: number[]): FirmwareLayout => ({
  wake: 0,
  pins: wired.map((p, i) => ({ port: net.pins[p]!.port as "b" | "c" | "d", bit: net.pins[p]!.bit, name: net.pins[p]!.name, high: 3 * i, low: 3 * i + 1, pull: 3 * i + 2, isLow: 2 * i, isHigh: 2 * i + 1 })),
  adc: { channels: [], bandgap: -1, refAref: -1, refAvcc: -1, refInt: -1, bits: -1, compare: -1 },
  signals: 3 * wired.length, inputs: 2 * wired.length,
});

export class LiveEmulator extends FirmwareEmulator implements LiveChip {
  readonly hz = FIRMWARE_CLOCK_HZ;
  /** The core's own start takes microseconds. */
  readonly startWithin = FIRMWARE_CLOCK_HZ / 10;
  readonly memoryFrom = 0;
  readonly pinLimit = PIN_LIMIT_A;
  readonly quick: QuickCircuit;
  readonly side: QuickSide;
  readonly net: QuickNetlist;
  /** Pins with a net, as indexes into `net.pins`. */
  readonly wired: number[];
  /** What an address is (words): BREAK, STATEMENT. */
  readonly marks = new Uint8Array(16384);
  /** Address (words) of the source line that began last, −1 before the first. */
  statement = -1;
  /** Clock cycle at which to see next whether the circuit must catch up. */
  private look = 0;
  /** delay()'s addresses (words), and the clock cycle the one running now ends at (0: none). */
  private delayFrom = -1;
  private delayTo = -1;
  private delayEnd = 0;
  private delayNext = 0;
  /** What the code has done with each pin so far: "output", "pullup", "input" (read), "analog-in". */
  readonly seen = new Map<string, Set<string>>();

  private readonly twi: LiveTwi | undefined;

  constructor(flash: Uint8Array, net: QuickNetlist) {
    const quick = new QuickCircuit(net);
    const wired = net.pins.flatMap((p, i) => (p.net === undefined ? [] : [i]));
    // Nothing drives yet: a moment for the circuit to find its voltages before the code starts.
    quick.advance(1e-6);
    quick.t = 0;
    quick.int.fill(0);
    quick.intD.fill(0);
    const side = new QuickSide(quick, wired);
    super(flash, layoutOf(net, wired), side, side.inputs);
    this.quick = quick;
    this.side = side;
    this.net = net;
    this.wired = wired;
    this.keepNewest = true;
    this.lazyTimers();
    this.twi = new LiveTwi(this.cpu, { moved: () => this.pinsOf("c"), level: (bit) => this.busLevel(bit), note: (t) => this.note(t) });
    this.peripherals.push(this.twi);
  }

  get cycles(): number {
    return this.cpu.cycles;
  }
  get at(): number {
    return this.cpu.pc;
  }
  slot(address: number): number {
    return address >> 1;
  }
  get memory(): Uint8Array {
    return this.cpu.data;
  }
  get noteList(): string[] {
    return [...this.notes];
  }
  get sinceStart(): number {
    return this.last / FIRMWARE_CLOCK_HZ;
  }

  private lazyTimers(): void {
    const { cpu } = this;
    const add = cpu.addClockEvent.bind(cpu);
    type T = { count: (again?: boolean) => void; divider: number; tcnt: number; tcntUpdated: boolean; updateDivider: boolean; ocrA: number; ocrB: number; TOP: number; MAX: number; timerMode: number; countingUp: boolean; lastCycle: number; config: { OCRA: number; OCRB: number; ICR: number; TCCRA: number; TCCRB: number } };
    const byCount = new Map((this.timers as unknown as T[]).map((t) => [t.count as unknown, t]));
    cpu.addClockEvent = (callback, cycles) => {
      const t = byCount.get(callback);
      if (t && t.divider && !t.tcntUpdated && !t.updateDivider) {
        const v = t.tcnt, a = t.ocrA, b = t.ocrB, top = t.TOP;
        let n: number;
        // avr8js' TimerMode: 1 and 4 count up and down again.
        if (t.timerMode === 1 || t.timerMode === 4) {
          if (t.countingUp) n = Math.min(top - v, a > v ? a - v : Infinity, b > v ? b - v : Infinity);
          else n = Math.min(v, a < v ? v - a : Infinity, b < v ? v - b : Infinity);
        } else {
          n = Math.min((v > top ? t.MAX : top) + 1 - v, a > v ? a - v : Infinity, b > v ? b - v : Infinity);
          // Never a whole round at once: avr8js sees the wrap, and a compare at 0, only by the count being smaller than
          // before (timer.js timerUpdated). Arduino's Servo library waits for exactly that when it starts (D0532).
          if (v === 0) n = Math.min(n, top);
        }
        if (n > 1) cycles += (n - 1) * t.divider;
      }
      return add(callback, cycles);
    };
    for (const t of byCount.values()) {
      for (const reg of [t.config.OCRA, t.config.OCRB, t.config.TCCRA, t.config.TCCRB, ...(t.config.ICR ? [t.config.ICR] : [])]) {
        const hook = cpu.writeHooks[reg];
        if (!hook) continue;
        cpu.writeHooks[reg] = (value, old, addr, mask) => {
          t.count(false); // up to now by the old setting
          const r = hook(value, old, addr, mask);
          if (t.divider && !t.updateDivider && cpu.clearClockEvent(t.count)) add(t.count, Math.max(1, t.lastCycle + t.divider - cpu.cycles));
          return r;
        };
      }
    }
  }

  // ---- The ADC against the quick circuit: sampled where the datasheet samples (firmware-emulator.ts), exact otherwise ----

  private sampling: { input: { type: number; channel?: number }; done: number } | undefined;
  protected override convert(input: { type: number; channel?: number; voltage?: number }): void {
    const { cpu, adc } = this;
    const total = adc.sampleCycles, clock = adc.prescaler;
    if (cpu.data[R.ADCSRA]! & 0x20) this.note("The code uses the ADC's automatic trigger, which isn't simulated: it converts once.");
    if (input.type === 0) this.mark(`A${input.channel}`, "analog-in");
    this.sampling = { input, done: cpu.cycles + total };
    cpu.addClockEvent(this.sample, Math.round((total / clock > 13 ? 13.5 : 1.5) * clock));
  }
  private readonly sample = (): void => {
    const { cpu, adc } = this;
    const { input, done } = this.sampling!;
    this.sync();
    const refs = cpu.data[R.ADMUX]! >> 6;
    if (refs === 0) this.note("The code reads the ADC against the AREF pin, which the quick circuit doesn't follow: 5 V is used.");
    let v = 0;
    if (input.type === 0) {
      const pin = this.net.pins.findIndex((p) => p.port === "c" && p.bit === input.channel);
      const only = this.net.analog?.find((p) => p.channel === input.channel);
      const node = only ? (only.net ? this.quick.nodes.indexOf(only.net) : -1) : pin < 0 ? -1 : this.quick.pinNode[pin]!;
      if (node < 0) this.note(`The code reads analog input A${input.channel}, which isn't connected: it reads 0 here, and anything on a real board.`);
      else v = this.quick.v[node]!;
    } else if (input.type === 2) v = FW_VINT;
    else this.note("The code reads the temperature sensor, which isn't simulated: it reads 0.");
    const code = Math.min(1023, Math.max(0, Math.floor((1024 * v) / (refs === 3 ? FW_VINT : 5))));
    cpu.addClockEvent(() => adc.completeADCRead(code), Math.max(1, done - cpu.cycles));
  };

  private mark(pin: string, use: string): void {
    let s = this.seen.get(pin);
    if (!s) this.seen.set(pin, (s = new Set()));
    s.add(use);
  }
  protected override pinsOf(k: "b" | "c" | "d"): void {
    super.pinsOf(k);
    // Called from the parent's constructor too, before this class's own fields are there.
    if (!this.net || !this.seen) return;
    for (const p of this.net.pins) {
      if (p.port !== k) continue;
      const s = this.ports[k].pinState(p.bit);
      if (s === PinState.High || s === PinState.Low) this.mark(p.name, "output");
      else if (s === PinState.InputPullUp) this.mark(p.name, "pullup");
    }
  }

  /** A pin of port C as the circuit has it now, whatever its direction; one with no wire has its pull-up or nothing. */
  private busLevel(bit: number): boolean | undefined {
    this.sync();
    const p = this.layout.pins.find((x) => x.port === "c" && x.bit === bit);
    if (!p) return this.stateOf(this.ports.c, "c", bit) === PinState.InputPullUp;
    return this.inputs[p.isHigh] ? true : this.inputs[p.isLow] ? false : undefined;
  }
  protected override clearRegisters(): void {
    super.clearRegisters();
    this.twi?.reset();
  }
  /** While the I2C hardware is on, A4 and A5 are its. */
  protected override stateOf(port: AVRIOPort, k: string, bit: number): PinState {
    return (k === "c" ? this.twi?.pin(bit) : undefined) ?? super.stateOf(port, k, bit);
  }

  pinMode(i: number): "input" | "output" | "pullup" {
    const p = this.net.pins[i]!, port = p.port as "b" | "c" | "d", s = this.stateOf(this.ports[port], port, p.bit);
    return s === PinState.High || s === PinState.Low ? "output" : s === PinState.InputPullUp && !(this.cpu.data[R.MCUCR]! & 0x10) ? "pullup" : "input";
  }
  /** An unwired pin's own level. */
  pinLevel(i: number): number {
    const p = this.net.pins[i]!, port = p.port as "b" | "c" | "d", s = this.stateOf(this.ports[port], port, p.bit);
    return s === PinState.High || s === PinState.InputPullUp ? 5 : 0;
  }

  // ---- Running ----

  /** Run until clock cycle `until`, or an address whose marks have one of `stops`. True when it stopped at one. */
  runTo(until: number, stops: number, skipFirst: boolean): boolean {
    const { cpu, marks } = this;
    const d = cpu.data;
    let skip = skipFirst;
    while (cpu.cycles < until) {
      const m = marks[cpu.pc]!;
      if (m !== 0) {
        if (!skip && m & stops) return true;
        if (m & STATEMENT) this.statement = cpu.pc;
        // delay(unsigned long ms): the argument is in r22 to r25 (avr-gcc's calling convention).
        // The first turn runs as written too: it reads the clock the delay counts from.
        if (m & DELAY) {
          this.delayNext = cpu.cycles + DELAY_TURN;
          this.delayEnd = cpu.cycles + 16_000 * (d[22]! + d[23]! * 256 + d[24]! * 65536 + d[25]! * 16777216);
        }
      }
      skip = false;
      if (this.delayEnd !== 0) this.skipDelay();
      avrInstruction(cpu);
      cpu.tick();
      if (cpu.cycles < this.look) continue;
      this.look = cpu.cycles + WATCH;
      if (cpu.cycles - this.last >= LONGEST || this.watching()) this.sync();
    }
    return false;
  }

  /** An interrupt or a timer waits for a pin. */
  private watching(): boolean {
    const d = this.cpu.data;
    return ((d[R.PCICR]! & 7) | (d[R.EIMSK]! & 3)) !== 0 || (d[R.TCCR0B]! & 7) >= 6 || (d[R.TCCR1B]! & 7) >= 6;
  }
  /** Tell it where delay() is (byte addresses). */
  setDelay(from: number, to: number): void {
    this.delayFrom = from >> 1;
    this.delayTo = to >> 1;
    this.marks[this.delayFrom]! |= DELAY;
  }
  /**
   * Inside delay(): on to the next event. What it goes by is the chip's own state only, never where a slice of the run
   * ends, so running the same stretch again skips the same.
   */
  private skipDelay(): void {
    const { cpu } = this;
    const end = this.delayEnd - DELAY_TAIL;
    if (cpu.cycles >= end) {
      this.delayEnd = 0;
      return;
    }
    if (cpu.cycles < this.delayNext || cpu.pc < this.delayFrom || cpu.pc >= this.delayTo || !(cpu.data[95]! & 0x80)) return;
    const event = (cpu as unknown as { nextClockEvent: { cycles: number } | null }).nextClockEvent;
    const to = Math.min(end, event ? event.cycles : Infinity, this.watching() ? this.look : this.last + LONGEST);
    if (to <= cpu.cycles) return;
    cpu.cycles = to;
    this.delayNext = to + DELAY_TURN;
  }

  /** Bring the circuit to the chip's own clock cycle. */
  catchUp(): void {
    this.sync();
  }

  /** Something outside changed (a knob, a button, a servo's load): at this very moment of the circuit. */
  work(ref: string, kind: Exclude<LiveInput["kind"], "serial">, value: number): boolean {
    this.sync();
    if (kind === "arm" || kind === "draw") return this.quick.servo(ref, kind, value ?? NaN); // handed back: NaN, which JSON writes as null
    if (kind !== "position" && kind !== "pressed") return this.quick.sense(ref, kind, value ?? NaN);
    return this.quick.work(ref, kind, value);
  }

  serialSince(count: number): { t: number; text: string }[] {
    const text = new TextDecoder();
    return [...this.lines.slice(-count), ...(this.open ? [this.open] : [])].slice(-count).map((l) => ({ t: l.t, text: text.decode(new Uint8Array(l.bytes)) }));
  }

  // ---- Going back ----

  /** Do something elsewhere in the run, then be here again, with the serial text there was. */
  aside<T>(what: () => T): T {
    const here = this.save(), lines = [...this.lines], dropped = this.dropped;
    try {
      return what();
    } finally {
      this.lines.splice(0, this.lines.length, ...lines);
      this.dropped = dropped;
      this.load(here);
    }
  }

  save(): LiveSnapshot {
    const { cpu } = this;
    const events: LiveSnapshot["events"] = [];
    type E = { cycles: number; callback: () => void; next: E | null } | null;
    for (let e = (cpu as unknown as { nextClockEvent: E }).nextClockEvent; e; e = e.next) events.push({ cycles: e.cycles, callback: e.callback });
    const c = cpu as unknown as { pendingInterrupts: unknown[]; nextInterrupt: number; maxInterrupt: number };
    const quick = this.quick.save();
    return {
      cycles: cpu.cycles,
      // The data memory and the circuit, and about 6 KB for the timers' and pins' fields.
      bytes: bytesOf(cpu.data) + bytesOf(quick) + 6000,
      chip: this.peripherals.map((at) => ({ at, own: Object.entries(at).filter(([, v]) => typeof v !== "function" && (typeof v !== "object" || v === null || v instanceof Uint8Array)).map(([k, v]) => [k, v instanceof Uint8Array ? v.slice() : v] as [string, unknown]) })),
      data: cpu.data.slice(), pending: [...c.pendingInterrupts], events,
      cpu: { pc: cpu.pc, nextInterrupt: c.nextInterrupt, maxInterrupt: c.maxInterrupt },
      emu: {
        inputs: this.inputs.slice(), signals: this.signals.slice(), last: this.last, changed: this.changed, tx: this.tx, txFree: this.txFree, lines: this.dropped + this.lines.length,
        open: this.open && { t: this.open.t, bytes: [...this.open.bytes] }, sent: this.sent, baud: this.baud, statement: this.statement, look: this.look, delayEnd: this.delayEnd, delayNext: this.delayNext,
        ...(this.sampling ? { sampling: this.sampling } : {}),
      } as LiveSnapshot["emu"],
      up: this.side.up.slice(), down: this.side.down.slice(), quick,
    };
  }

  load(s: LiveSnapshot): void {
    const { cpu } = this;
    for (const { at, own } of s.chip) for (const [k, v] of own) {
      if (v instanceof Uint8Array) (at as Record<string, Uint8Array>)[k]!.set(v);
      else (at as Record<string, unknown>)[k] = v;
    }
    cpu.data.set(s.data);
    type E = { cycles: number; callback: () => void; next: E | null };
    const c = cpu as unknown as { pendingInterrupts: unknown[]; nextInterrupt: number; maxInterrupt: number; nextClockEvent: E | null; clockEventPool: unknown[] };
    c.pendingInterrupts = [...s.pending];
    c.nextInterrupt = s.cpu.nextInterrupt;
    c.maxInterrupt = s.cpu.maxInterrupt;
    c.clockEventPool.length = 0;
    c.nextClockEvent = s.events.reduceRight<E | null>((next, e) => ({ ...e, next }), null);
    cpu.pc = s.cpu.pc;
    cpu.cycles = s.cycles;
    const e = s.emu as LiveSnapshot["emu"] & { sampling?: { input: { type: number; channel?: number }; done: number } };
    this.inputs.set(e.inputs);
    this.signals.set(e.signals);
    this.last = e.last;
    this.changed = e.changed;
    this.tx = e.tx;
    this.txFree = e.txFree;
    this.lines.length = Math.max(0, Math.min(this.lines.length, e.lines - this.dropped));
    this.open = e.open && { t: e.open.t, bytes: [...e.open.bytes] };
    this.sent = e.sent;
    this.baud = e.baud;
    this.statement = e.statement;
    this.look = e.look;
    this.delayEnd = e.delayEnd;
    this.delayNext = e.delayNext;
    this.sampling = e.sampling;
    this.side.up.set(s.up);
    this.side.down.set(s.down);
    this.quick.load(s.quick);
  }
}
