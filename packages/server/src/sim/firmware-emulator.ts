/**
 * The emulator half of firmware in a simulation (D0526): an ATmega328P (avr8js) that runs its code up to the next thing
 * the circuit could see, asks the circuit to go on to that moment, and carries on with what the pins are there.
 *
 * `Circuit.advance` is the only way out: hand over the signals, go on by so many clock cycles, get the inputs back. The
 * code itself reaches nothing else: flash, RAM and EEPROM are arrays, and there is no file, network or clock behind them.
 *
 * What makes the circuit catch up (`sync`): a pin changing (its level, direction or pull-up), a read of a PINx register,
 * each step of an ADC conversion, and at the latest every `LONGEST` cycles, or `WATCHING` cycles while an interrupt or a
 * timer waits for a pin. Two reads of the pins less than `WATCHING` cycles apart see the same inputs unless a pin was changed.
 *
 * Timing of the ADC (datasheet Table 24-1): a conversion samples 1.5 ADC clocks after its start (13.5 for the first) and
 * is done after 13 (25). The ten bits are tried one by one in between, against the voltage the circuit's sampling
 * capacitor holds (core firmware.ts).
 *
 * Registers are the datasheet's (DS40002061B, "Register Summary"), as data addresses.
 */
import {
  adcConfig, AVRADC, AVRClock, AVREEPROM, avrInstruction, AVRIOPort, AVRTimer, AVRUSART, AVRWatchdog, clockConfig, CPU, EEPROMMemoryBackend,
  PinState, portBConfig, portCConfig, portDConfig, timer0Config, timer1Config, timer2Config, usart0Config, watchdogConfig,
} from "avr8js";
import type { FirmwareLayout, FirmwareSerial } from "@zhinu/core";

/** Clock cycles between looks at the circuit when nothing happens, and while something waits for a pin (1 µs). */
export const LONGEST = 4095;
export const WATCHING = 16;
/** Serial text kept from one analysis: bytes and lines. */
export const SERIAL_MAX = 1 << 20;
export const SERIAL_MAX_LINES = 50_000;
const HZ = 16_000_000;

/** The run is over (ngspice closed the exchange). */
export class Ended extends Error {}
/** The code ran for as long as is allowed. */
export class TimeUp extends Error {}
/** The code changed or read its pins more often than one run's results can hold. */
export class TooBusy extends Error {}

export interface Circuit {
  /** Time (s) of the exchange the emulator started at. */
  readonly start: number;
  /** Hand over the signals (by index, 0/1), go on `cycles` clock cycles, return the inputs there. Throws `Ended`. */
  advance(signals: Uint8Array, cycles: number): Uint8Array;
}

const R = { PCICR: 0x68, EIMSK: 0x3d, TCCR0B: 0x45, TCCR1B: 0x81, TIMSK1: 0x6f, MCUCR: 0x55, SPCR: 0x4c, SMCR: 0x53, WDTCSR: 0x60, UDR0: 0xc6, TWCR: 0xbc, ACSR: 0x50, ADCSRA: 0x7a, ADMUX: 0x7c, UCSR0A: 0xc0, UCSR0B: 0xc1, UCSR0C: 0xc2, UBRR0L: 0xc4, UBRR0H: 0xc5, CLKPR: 0x61 };

export class FirmwareEmulator {
  readonly cpu: CPU;
  readonly signals: Uint8Array;
  exchanges = 0;
  protected inputs: Uint8Array;
  protected readonly layout: FirmwareLayout;
  protected readonly circuit: Circuit;
  protected readonly ports: Record<"b" | "c" | "d", AVRIOPort>;
  protected readonly adc: AVRADC;
  protected readonly notes = new Set<string>();
  /** Cycle of the last exchange, and whether a signal changed since it. */
  protected last = 0;
  protected changed = false;
  protected tx = 1;
  /** Cycle at which the serial port has sent all it was given. */
  protected txFree = 0;
  protected readonly lines: { t: number; bytes: number[] }[] = [];
  protected open: { t: number; bytes: number[] } | undefined;
  protected sent = 0;
  /** Oldest serial lines let go, when `keepNewest` (a live run, D0528) wants the newest ones and not the first. */
  protected dropped = 0;
  protected keepNewest = false;
  /** The chip's own parts, for a live run's way back. */
  protected readonly timers: AVRTimer[];
  protected readonly peripherals: object[];
  protected cut = false;
  protected baud: number | undefined;

  constructor(flash: Uint8Array, layout: FirmwareLayout, circuit: Circuit, inputs: Uint8Array) {
    this.layout = layout;
    this.circuit = circuit;
    this.inputs = inputs;
    this.signals = new Uint8Array(layout.signals);
    const words = new Uint16Array(flash.length / 2);
    for (let i = 0; i < words.length; i++) words[i] = flash[2 * i]! | (flash[2 * i + 1]! << 8);
    const cpu = new CPU(words, 2048);
    this.cpu = cpu;
    this.ports = { b: new AVRIOPort(cpu, portBConfig), c: new AVRIOPort(cpu, portCConfig), d: new AVRIOPort(cpu, portDConfig) };
    this.timers = [timer0Config, timer1Config, timer2Config].map((t) => new AVRTimer(cpu, t));
    const clock = new AVRClock(cpu, HZ, clockConfig);
    const watchdog = new AVRWatchdog(cpu, watchdogConfig, clock);
    const memory = new EEPROMMemoryBackend(1024);
    const eeprom = new AVREEPROM(cpu, memory);
    const reset = cpu.reset.bind(cpu);
    cpu.reset = () => {
      this.note("The watchdog reset the chip.");
      this.clearRegisters();
      reset();
    };
    this.adc = new AVRADC(cpu, adcConfig);
    this.adc.onADCRead = (input) => this.convert(input as { type: number; channel?: number; voltage?: number });
    const usart = new AVRUSART(cpu, usart0Config, HZ);
    this.peripherals = [...Object.values(this.ports), ...this.timers, clock, watchdog, memory, eeprom, this.adc, usart];
    usart.onByteTransmit = (v) => this.sentByte(v, usart);
    const udr = cpu.writeHooks[R.UDR0]!;
    cpu.writeHooks[R.UDR0] = (value, old, addr, mask) => (this.portTakes(usart) ? udr(value, old, addr, mask) : true);
    usart.onConfigurationChange = () => this.pinsOf("d");
    for (const k of ["b", "c", "d"] as const) this.ports[k].addListener(() => this.pinsOf(k));
    for (const c of [portBConfig, portCConfig, portDConfig]) {
      cpu.readHooks[c.PIN] = () => {
        if (this.changed || cpu.cycles - this.last >= WATCHING) this.sync();
        return cpu.data[c.PIN]!;
      };
    }
    this.watchFor(R.SPCR, 0x40, "The code turns on SPI, which isn't simulated: a transfer never finishes.");
    this.watchFor(R.TWCR, 0x04, "The code turns on I2C (Wire), which isn't simulated: a transfer never finishes.");
    this.watchFor(R.TIMSK1, 0x20, "The code uses timer 1's input capture, which isn't simulated.", true);
    this.watchFor(R.ACSR, 0x08, "The code uses the analog comparator, which isn't simulated.");
    this.watchFor(R.SMCR, 0x01, "The code uses sleep, which isn't simulated: it goes straight on.");
    this.take();
  }

  /** What a reset does to the I/O registers (§11: all go to their initial values), which avr8js leaves as they are: the pins let go, timers and the serial port stop. */
  protected clearRegisters(): void {
    const { cpu } = this;
    // The data register would send, the watchdog's own is protected, and SREG and the stack pointer have no hooks.
    for (let a = 0x20; a <= 0xff; a++) if (a !== R.UDR0 && a !== R.WDTCSR) cpu.writeData(a, 0);
    cpu.data[R.UCSR0A] = 0x20;
    cpu.data[R.UCSR0C] = 0x06;
    this.tx = 1;
  }

  /** Say something once (a few dozen different notes at most). */
  note(text: string): void {
    if (this.notes.size < 40) this.notes.add(text);
  }

  /** A note the first time a register is written with a bit set. `chain`: the register has a hook of avr8js' own. */
  protected watchFor(reg: number, bit: number, text: string, chain = false): void {
    const before = this.cpu.writeHooks[reg];
    this.cpu.writeHooks[reg] = (value, old, addr, mask) => {
      if (value & bit) this.note(text);
      return chain && before ? before(value, old, addr, mask) : false;
    };
  }

  /** Run until the circuit ends (throws `Ended`) `maxCycles` (throws `TimeUp`) or `maxExchanges` (throws `TooBusy`). */
  run(maxCycles: number, maxExchanges = Infinity): never {
    const { cpu } = this;
    const d = cpu.data;
    for (;;) {
      avrInstruction(cpu);
      cpu.tick();
      const since = cpu.cycles - this.last;
      if (since >= WATCHING && (since >= LONGEST || d[R.PCICR]! & 7 || d[R.EIMSK]! & 3 || (d[R.TCCR0B]! & 7) >= 6 || (d[R.TCCR1B]! & 7) >= 6)) this.sync();
      if (cpu.cycles >= maxCycles) throw new TimeUp();
      if (this.exchanges >= maxExchanges) throw new TooBusy();
    }
  }

  /** Bring the circuit to the emulator's moment and read the pins there. */
  protected sync(): void {
    const n = this.cpu.cycles - this.last;
    if (n <= 0) return;
    this.last = this.cpu.cycles;
    this.changed = false;
    this.inputs = this.circuit.advance(this.signals, n);
    this.exchanges++;
    this.take();
  }

  protected take(): void {
    for (const p of this.layout.pins) {
      const low = this.inputs[p.isLow]!, high = this.inputs[p.isHigh]!;
      const port = this.ports[p.port];
      if (low !== high) port.setPin(p.bit, high === 1);
    }
  }

  protected set(signal: number, value: number): void {
    if (signal < 0 || this.signals[signal] === value) return;
    this.sync();
    this.signals[signal] = value;
    this.changed = true;
  }

  /** What a port's pins do now, as signals: each is driven high or low, pulled up, or nothing. */
  protected pinsOf(k: "b" | "c" | "d"): void {
    const port = this.ports[k];
    const d = this.cpu.data;
    const noPull = (d[R.MCUCR]! & 0x10) !== 0;
    // First every state, then the signals: a sync in between must not mix two moments.
    const wired = this.layout.pins.filter((p) => p.port === k).map((p) => ({ p, s: this.stateOf(port, k, p.bit) }));
    for (const { p, s } of wired) {
      // Off before on, so a pin never drives both ways.
      if (s !== PinState.High) this.set(p.high, 0);
      if (s !== PinState.Low) this.set(p.low, 0);
      this.set(p.pull, s === PinState.InputPullUp && !noPull ? 1 : 0);
      if (s === PinState.High) this.set(p.high, 1);
      if (s === PinState.Low) this.set(p.low, 1);
    }
    // A pin that isn't wired: its pull-up is all there is.
    for (let bit = 0; bit < 8; bit++) if (!wired.some((w) => w.p.bit === bit)) port.setPin(bit, port.pinState(bit) === PinState.InputPullUp && !noPull);
  }

  protected stateOf(port: AVRIOPort, k: string, bit: number): PinState {
    const b = this.cpu.data[R.UCSR0B]!;
    // The serial port takes D1 while its transmitter is on and D0 while its receiver is (§20.6, §20.7).
    if (k === "d" && bit === 1 && b & 0x08) return this.tx ? PinState.High : PinState.Low;
    const s = port.pinState(bit);
    if (k === "d" && bit === 0 && b & 0x10 && (s === PinState.High || s === PinState.Low)) return s === PinState.High ? PinState.InputPullUp : PinState.Input;
    return s;
  }

  // ---- ADC ----

  protected convert(input: { type: number; channel?: number; voltage?: number }): void {
    const { cpu, adc, layout } = this;
    const a = layout.adc;
    const total = adc.sampleCycles;
    const clock = adc.prescaler;
    const start = cpu.cycles;
    const done = (value: number) => cpu.addClockEvent(() => adc.completeADCRead(value), Math.max(1, start + total - cpu.cycles));
    if (cpu.data[R.ADCSRA]! & 0x20) this.note("The code uses the ADC's automatic trigger, which isn't simulated: it converts once.");
    // Reference (REFS1:0, Table 24-3).
    const refs = cpu.data[R.ADMUX]! >> 6;
    if (refs === 2) this.note("The code selects a reserved ADC reference.");
    if (refs === 0 && a.refAref < 0) this.note("The code reads the ADC against the AREF pin, which isn't connected: those readings mean nothing.");
    let signal: number;
    if (input.type === 0) {
      const c = a.channels.find((x) => x.channel === input.channel);
      if (!c) {
        this.note(`The code reads analog input ${input.channel}, which isn't connected: it reads 0 here, and anything on a real board.`);
        return void done(0);
      }
      signal = c.signal;
    } else if (input.type === 2 && input.voltage) signal = a.bandgap;
    else {
      if (input.type === 3) this.note("The code reads the temperature sensor, which isn't simulated: it reads 0.");
      return void done(0);
    }
    this.set(a.refAref, refs === 0 ? 1 : 0);
    this.set(a.refAvcc, refs === 1 ? 1 : 0);
    this.set(a.refInt, refs === 3 ? 1 : 0);
    this.set(signal, 1);
    const sampleAt = Math.round((total / clock > 13 ? 13.5 : 1.5) * clock);
    const gap = Math.max(1, Math.floor((total - sampleAt) / 11));
    let code = 0;
    const trial = (bit: number) => {
      for (let i = 0; i < 10; i++) this.set(a.bits + i, ((code | (1 << bit)) >> i) & 1);
      cpu.addClockEvent(() => {
        this.sync();
        if (this.inputs[a.compare]) code |= 1 << bit;
        if (bit > 0) trial(bit - 1);
        else done(code);
      }, gap);
    };
    cpu.addClockEvent(() => {
      this.set(signal, 0);
      trial(9);
    }, sampleAt);
  }

  // ---- Serial ----

  /** Clock cycles of one bit on the line (§20.3.1), and of a whole character. */
  protected bitCycles(): number {
    const { data } = this.cpu;
    return (((data[R.UBRR0H]! & 0xf) << 8) + data[R.UBRR0L]! + 1) * (data[R.UCSR0A]! & 2 ? 8 : 16);
  }
  protected characterCycles(usart: AVRUSART): number {
    return this.bitCycles() * (1 + usart.bitsPerChar + usart.stopBits + (usart.parityEnabled ? 1 : 0));
  }

  /**
   * Does the serial port take a byte written now? Only with its transmitter on, and while its one-byte buffer is empty: one
   * byte is being sent and one may wait (§20.6; a write with UDRE0 clear is ignored). Without this, code that never looks
   * would send bytes no real chip sends, and pile up events by the hundred thousand.
   */
  protected portTakes(usart: AVRUSART): boolean {
    const { cpu } = this;
    if (!usart.txEnable) return false;
    if (this.txFree - cpu.cycles > this.characterCycles(usart)) {
      this.note("The code wrote to the serial port while its buffer was full: the chip drops those characters.");
      return false;
    }
    return true;
  }

  protected sentByte(value: number, usart: AVRUSART): void {
    const { cpu } = this;
    const begin = Math.max(cpu.cycles, this.txFree);
    this.txFree = begin + this.characterCycles(usart);
    const t = this.circuit.start + begin / HZ;
    this.baud = usart.baudRate;
    if (this.keepNewest && (this.sent >= SERIAL_MAX || this.lines.length >= SERIAL_MAX_LINES)) {
      const gone = this.lines.splice(0, Math.max(1, this.lines.length >> 1));
      this.dropped += gone.length;
      this.sent = this.lines.reduce((a, l) => a + l.bytes.length + 1, 0);
      if (this.open && this.open.bytes.length > SERIAL_MAX / 2) this.open = undefined;
    }
    if (this.sent < SERIAL_MAX && this.lines.length < SERIAL_MAX_LINES) {
      this.sent++;
      this.open ??= { t, bytes: [] };
      if (value === 10) {
        this.lines.push(this.open);
        this.open = undefined;
      } else if (value !== 13) this.open.bytes.push(value);
    } else this.cut = true;
    if (!this.layout.pins.some((p) => p.port === "d" && p.bit === 1)) return;
    // D1 is wired: the character's bits, start bit first (§20.4), each one bit time long.
    const bit = this.bitCycles();
    const bits = [0, ...Array.from({ length: Math.min(8, usart.bitsPerChar) }, (_, i) => (value >> i) & 1)];
    if (usart.parityEnabled) bits.push((bits.reduce((x, y) => x + y, 0) & 1) ^ (usart.parityOdd ? 1 : 0));
    bits.push(1);
    const send = (i: number) => {
      this.tx = bits[i]!;
      this.pinsOf("d");
      if (i + 1 < bits.length) cpu.addClockEvent(() => send(i + 1), Math.max(1, begin + (i + 1) * bit - cpu.cycles));
    };
    if (begin > cpu.cycles) cpu.addClockEvent(() => send(0), begin - cpu.cycles);
    else send(0);
  }

  /** What this analysis gave (after `run` threw). */
  result(): Pick<FirmwareSerial, "lines" | "baud" | "cut" | "simulated" | "cycles" | "exchanges" | "notes"> {
    const text = new TextDecoder();
    if ((this.cpu.data[R.CLKPR]! & 0xf) !== 0) this.note("The code changed the clock divider (CLKPR), which isn't followed: it ran at 16 MHz.");
    return {
      lines: [...this.lines, ...(this.open ? [this.open] : [])].map((l) => ({ t: l.t, text: text.decode(new Uint8Array(l.bytes)) })),
      ...(this.baud ? { baud: this.baud } : {}), ...(this.cut ? { cut: true } : {}),
      simulated: this.last / HZ, cycles: this.last, exchanges: this.exchanges, notes: [...this.notes],
    };
  }
}
