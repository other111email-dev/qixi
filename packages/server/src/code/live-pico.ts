/**
 * A Raspberry Pi Pico's emulator in a live run (D0538), behind live-chip.ts: rp2040js (MIT) against the quick circuit.
 *
 * Time is in nanoseconds here, since the chip's clock changes as a program sets it up. Programs start as the boot stage
 * leaves them, at the vector table 256 bytes into the flash; the boot ROM is live-pico-rom.ts, not Raspberry Pi's.
 * Figures from the RP2040 datasheet (RP-008371-DS) are cited where they stand, and in core rp2040.ts.
 *
 * The same run again from a saved moment: everything rp2040js holds is plain objects, so a snapshot is all their fields;
 * what differs from its own way of running is said at `Rig`.
 */
import { GPIOPinState, RP2040, type RPPIO, USBCDC } from "rp2040js";
import { type LiveInput, PICO_ALL_PINS_A, PICO_IO, PICO_PIN_MAX_V, PICO_VIH, PICO_VIL, QuickCircuit, type QuickNetlist, type QuickState } from "@zhinu/core";
import { type ChipSnapshot, type LiveChip, STATEMENT } from "./live-chip.ts";
import { bytesOf } from "./live-snaps.ts";
import { FLASH } from "./live-pico-image.ts";
import { ROM, romFunction, type RomChip } from "./live-pico-rom.ts";

/** Longest the circuit is left behind the chip (ns), and while the chip waits for a pin. The Uno's are the same: 256 and 10 µs. */
const LONGEST = 256_000, WATCH = 10_000;
/** Instructions in which a pass of an idle loop is looked for. */
const IDLE_PASS = 400;
/** A program reading a pin over and over sees the circuit at most this old (ns); right after a pin changed, as it is. */
const READ = 1000;
const RAM = 0x20000000, RAM_BYTES = 264 * 1024, PAGE = 4096;
/** Clock at power-up: the ring oscillator's typical 6.5 MHz (2.17), until the program starts the crystal. */
const START_HZ = 6.5e6;
/** A pad after reset (Table 346): input on, 4 mA, pulled down, Schmitt trigger on. rp2040js begins without the input on. */
const PAD_RESET = 0x56;
/** Temperature sensor (4.9.5): 0.706 V at 27 °C, which is what it is here. */
const TEMP_V = 0.706;
/** Things of the chip that may happen at one and the same moment: enough for DMA, which takes no time here, to go through all 2 MB of flash byte by byte. */
const AT_ONCE = 3_000_000;
/** Lines of serial text kept, and a line's length, as on the Uno (firmware-emulator.ts). */
const LINES = 2000, LINE_BYTES = 1000;

const SECOND = "The program starts the chip's second core, which isn't simulated: it stands still here";

interface Alarm { nanos: number; next: Alarm | null; callback: () => void }
type Clock = { nanosCounter: number; nextAlarm: Alarm | null };
type Machine = { enabled: boolean; waiting: boolean; cycles: number; clockDivInt: number; clockDivFrac: number; step(): void; /** Ours: when it takes its next step (ns). */ due: number };
type Pio = Omit<RPPIO, "machines"> & { machines: Machine[]; run(): void; stopped: boolean; checkChangedPins(): void };
/** What rp2040js' pins keep to themselves. */
type Pad = { rawInputValue: boolean; lastValue: GPIOPinState };
type Mover = { ctrl: number; dataSize: number } & Record<"transferFn" | "transfer8" | "transfer16" | "transfer32" | "transferSwap16" | "transferSwap32", () => void>;
type Saved = Map<object, unknown[]>;
interface Line { t: number; bytes: number[] }

/** Our own state, in one plain object, so a snapshot takes it with the chip's. */
interface Own {
  last: number;
  touched: number;
  /** When to see next whether the circuit must catch up. */
  look: number;
  statement: number;
  halted: string;
  /** Not only the program: its timers and DMA too, which would never let time go on. */
  stuck: boolean;
  open: (Line | null)[];
  lines: number;
}
export interface PicoSnapshot extends ChipSnapshot { chip: Saved; pages: Uint8Array[]; up: Float64Array; down: Float64Array; quick: QuickState }

export class LivePico implements LiveChip {
  readonly hz = 1e9;
  /** The SDK's own start: the crystal, the clocks and USB. */
  readonly startWithin = 2e9;
  readonly memoryFrom = RAM;
  readonly quick: QuickCircuit;
  readonly wired: number[];
  readonly side: { up: Float64Array; down: Float64Array; onRise?: ((pin: number) => void) | undefined };
  readonly marks = new Uint8Array(1 << 20);
  readonly seen = new Map<string, Set<string>>();
  readonly chip = new RP2040();
  private readonly net: QuickNetlist;
  private readonly cdc: USBCDC;
  private readonly clock: Clock;
  private readonly own: Own = { last: 0, touched: 0, look: 0, statement: -1, halted: "", stuck: false, open: [null, null, null], lines: 0 };
  private readonly notes = new Set<string>();
  private readonly lines: Line[] = [];
  private dropped = 0;
  /** The netlist's pin of each GPIO, or −1, and the circuit's node. */
  private readonly pinOf = new Int16Array(30).fill(-1);
  private readonly rom: RomChip;
  /** Whether passes of a loop that does nothing are skipped (`idle`); the tests turn it off to compare. */
  skipIdle = true;
  /** Instructions until `idle` looks again, and how many it waits after finding nothing: twice as many each time. */
  private idleWait = 0;
  private idleMiss = 0;
  private syncing = false;
  private again = false;
  private before: PicoSnapshot | undefined;

  constructor(flash: Uint8Array, net: QuickNetlist) {
    this.net = net;
    this.quick = new QuickCircuit(net);
    const { quick, chip } = this;
    // Nothing drives yet: a moment for the circuit to find its voltages before the code starts.
    quick.advance(1e-6);
    quick.t = 0;
    quick.int.fill(0);
    quick.intD.fill(0);
    this.wired = net.pins.flatMap((p, i) => (p.net === undefined ? [] : [i]));
    this.side = { up: new Float64Array(this.wired.length), down: new Float64Array(this.wired.length) };
    net.pins.forEach((p, i) => (this.pinOf[p.bit] = i));
    this.clock = chip.clock as unknown as Clock;
    chip.logger = { debug: () => {}, info: () => {}, warn: (part, text) => this.said(part, text), error: (part, text) => this.said(part, text) };
    chip.bootrom.set(ROM);
    chip.flash.set(flash);
    this.cdc = new USBCDC(chip.usbCtrl);
    this.rom = {
      r: chip.core.registers,
      read8: (a) => chip.readUint8(a), read16: (a) => chip.readUint16(a), read32: (a) => chip.readUint32(a),
      write8: (a, v) => chip.writeUint8(a, v), write32: (a, v) => chip.writeUint32(a, v),
      halt: (why) => this.halt(why),
    };
    this.rig();
    chip.core.VTOR = FLASH + 0x100;
    chip.core.reset();
    this.levels();
    for (const g of chip.gpio) g.irqStatus &= 3; // the first look at the pins is no edge
  }

  /** Where rp2040js 1.4.3 is not enough for this, or not as the datasheet has it. */
  private rig(): void {
    const { chip } = this;
    chip.clkSys = chip.clkPeri = START_HZ;
    chip.ppb.systickTimer.frequency = START_HZ;
    for (const c of chip.pwm.channels) c.timer.frequency = START_HZ;
    for (const g of chip.gpio) {
      g.padValue = PAD_RESET;
      (g as unknown as Pad).lastValue = g.value;
      g.addListener(() => this.sync());
    }
    // Its setter masks with the wrong constant, so round-robin sampling never moves on.
    const { adc } = chip;
    Object.defineProperty(adc, "activeChannel", { enumerable: false, get: () => (adc.cs >> 12) & 7, set: (c: number) => (adc.cs = (adc.cs & ~(7 << 12)) | ((c & 7) << 12)) });
    adc.onADCRead = (channel) => {
      adc.channelValues[channel] = this.analog(channel);
      adc.currentChannel = channel;
      adc.sampleAlarm.schedule(2000); // 96 cycles of its 48 MHz clock (4.9.2)
    };
    // Its state machines run off a timer of the computer's, one instruction after the other. Here each keeps to its own
    // clock (3.5.5: the system's, divided) and to its delays, in `pios`.
    for (const p of chip.pio as unknown as Pio[]) {
      for (const m of p.machines) m.due = 0;
      p.run = () => {
        for (const m of p.machines) m.due = this.clock.nanosCounter;
        this.own.look = 0;
      };
    }
    // A program that looks at its pins gets them as they are now.
    const { sio } = chip, read = sio.readUint32.bind(sio), write = sio.writeUint32.bind(sio);
    sio.readUint32 = (offset) => {
      if (offset === 4) {
        const now = this.clock.nanosCounter, { own } = this;
        if (now - own.last >= READ || (now > own.last && now - own.touched < WATCH)) this.sync();
      }
      // The mailbox to the second core (2.3.1.4): always room, never an answer.
      if (offset === 0x50) return 2;
      if (offset === 0x58) return 0;
      return read(offset);
    };
    sio.writeUint32 = (offset, value) => {
      if (offset === 0x54) return this.halt(SECOND);
      if (offset === 0x50) return;
      write(offset, value);
    };
    // An interrupt on a pin may be wanted from now on: the circuit is looked at more often (`watching`).
    const io = (chip.peripherals as unknown as Record<number, { writeUint32(offset: number, value: number): void }>)[0x40014]!, set = io.writeUint32.bind(io);
    io.writeUint32 = (offset, value) => {
      set(offset, value);
      if (offset >= 0xf0) this.own.look = 0;
      // Given to the program itself (function 5, SIO): what it reads there can't be seen, that it may can.
      else if (offset & 4 && (value & 31) === 5) this.use(offset >> 3, "input");
    };
    // The second core is started by a reset and six words through the mailbox, each of which it must say back (2.8.2).
    const psm = (chip.peripherals as unknown as Record<number, { writeUint32(offset: number, value: number): void }>)[0x40010]!, power = psm.writeUint32.bind(psm);
    psm.writeUint32 = (offset, value) => {
      power(offset, value);
      if (offset === 4 && value & (1 << 16)) this.halt(SECOND);
    };
    const { ppb } = chip, inner = ppb.writeUint32.bind(ppb);
    ppb.writeUint32 = (offset, value) => {
      if (offset === 0xd0c) { // AIRCR: SYSRESETREQ with its key (ARMv6-M, B3.2.6)
        if (value >>> 16 === 0x05fa && value & 4) this.halt("The program restarted the chip: starting again isn't simulated, so it stands still here");
        return;
      }
      inner(offset, value);
    };
    // Its memories that can't be written take writes in rp2040js, and going back wouldn't undo them.
    const store = chip.writeUint32.bind(chip);
    chip.writeUint32 = (address, value) => {
      const a = address >>> 0;
      if (a < 0x4000 || (a >= FLASH && a < FLASH + 0x4000000)) return this.note("The program writes to an address of its flash or boot memory: that changes nothing here.");
      store(a, value);
    };
    chip.uart.forEach((u, i) => (u.onByte = (b) => this.text(i, [b])));
    this.cdc.onSerialData = (b) => this.text(2, b);
    chip.onBreak = () => this.halt("The program stopped itself (a breakpoint instruction, as after a panic or a failed check): it stands still from here, as on a real Pico");
    const dog = (chip.peripherals as Record<number, unknown>)[0x40058] as { onWatchdogTrigger: () => void; alarm: { enable: boolean } };
    dog.onWatchdogTrigger = () => {
      dog.alarm.enable = false; // else it runs out again in the same moment, for ever
      this.halt("The program's watchdog ran out, or it restarted itself through it: starting again isn't simulated, so it stands still here");
    };
  }

  // ---- What it says ----

  get noteList(): string[] {
    return [...this.notes, ...(this.own.halted ? [`${this.own.halted}.`] : [])];
  }
  private note(text: string): void {
    this.notes.add(text);
  }
  /** What rp2040js has to say: a wrong address stops a real chip; the rest is about registers it doesn't have. */
  private said(part: string, text: string): void {
    const at = `0x${(this.chip.core.PC & ~1).toString(16)}`;
    // 0x14000000: the flash cache's own registers (2.6.3), which a real Pico has.
    if (/memory address: 1[45][0-9a-f]{6}$/.test(text) || /undefined address: 1[45][0-9a-f]{6}$/.test(text)) return this.note("The program works the flash cache's settings, which aren't simulated.");
    if (/invalid memory address|undefined address|not 32 bit aligned/.test(text)) this.halt(`The program used a memory address that doesn't exist, near ${at}: a real Pico stops there too (a hard fault)`);
    else if (/is not implemented yet/.test(text)) this.halt(`The program came to something that isn't an instruction, near ${at}: a real Pico stops there too (a hard fault)`);
    else if (part === "TIMER_BASE") this.note("The program pauses the chip's timer, which isn't simulated: it goes on.");
  }
  private halt(why: string): void {
    this.own.halted ||= why;
    this.own.look = 0;
  }
  private use(gpio: number, what: string): void {
    const name = `GP${gpio}`, s = this.seen.get(name);
    if (s) s.add(what);
    else this.seen.set(name, new Set([what]));
  }

  // ---- Serial text: UART0, UART1 and USB, each its own line ----

  private text(from: number, bytes: ArrayLike<number>): void {
    const { own } = this;
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i]!;
      if (b === 13) continue;
      if (b === 10) {
        this.line(own.open[from] ?? { t: this.clock.nanosCounter / 1e9, bytes: [] });
        own.open[from] = null;
        continue;
      }
      const l = (own.open[from] ??= { t: this.clock.nanosCounter / 1e9, bytes: [] });
      l.bytes.push(b);
      if (l.bytes.length >= LINE_BYTES) {
        this.line(l);
        own.open[from] = null;
      }
    }
  }
  private line(l: Line): void {
    this.lines.push(l);
    if (this.lines.length > LINES) this.dropped += this.lines.splice(0, LINES / 4).length;
    this.own.lines = this.dropped + this.lines.length;
  }
  serialSince(count: number): { t: number; text: string }[] {
    const text = new TextDecoder(), open = this.own.open.filter((l) => l !== null);
    return [...this.lines.slice(-count), ...open].slice(-count).map((l) => ({ t: l.t, text: text.decode(new Uint8Array(l.bytes)) }));
  }

  // ---- The pins and the circuit ----

  /** Bring the circuit to now with the pins as they were, then the pins as they are, and the chip sees its inputs. */
  private sync(): void {
    if (this.syncing) {
      this.again = true;
      return;
    }
    this.syncing = true;
    const { quick, wired, side, own } = this, now = this.clock.nanosCounter, dt = (now - own.last) / 1e9;
    if (dt > 0) {
      for (let i = 0; i < wired.length; i++) {
        const p = wired[i]!;
        if (quick.high[p]) side.up[i]! += dt;
        else if (quick.low[p]) side.down[i]! += dt;
      }
      quick.advance(dt);
      own.last = now;
    }
    // An input that changes may change an output at once (a gated PWM, a PIO program): then once more.
    for (let k = 0; k < 4; k++) {
      this.again = false;
      this.levels();
      if (!this.again) break;
    }
    this.syncing = false;
  }
  catchUp(): void {
    this.sync();
  }

  private levels(): void {
    const { chip, quick, pinOf, own } = this;
    for (let n = 0; n < 30; n++) {
      const g = chip.gpio[n]!, was = (g as unknown as Pad).rawInputValue, p = pinOf[n]!, wired = p >= 0 && quick.pinNode[p]! >= 0;
      const s = g.outputDisable ? GPIOPinState.Input : g.value;
      const high = s === GPIOPinState.High, low = s === GPIOPinState.Low, keep = s === GPIOPinState.InputBusKeeper;
      const up = s === GPIOPinState.InputPullUp || (keep && was), down = s === GPIOPinState.InputPullDown || (keep && !was);
      let level = high || up ? true : low || down ? false : was;
      if (p >= 0) {
        if (high || low) this.use(n, "output");
        else if (s === GPIOPinState.InputPullUp) this.use(n, "pullup");
        if (high && !quick.high[p]) {
          if (wired) this.side.onRise?.(p);
        }
        if (quick.high[p] !== +high || quick.low[p] !== +low || quick.pull[p] !== +up || quick.pullDown[p] !== +down) own.touched = this.clock.nanosCounter;
        quick.setPin(p, high, low, up, down, g.driveStrength);
        if (wired) {
          const v = quick.v[quick.pinNode[p]!]!;
          level = v <= PICO_VIL ? false : v >= PICO_VIH ? true : was;
        }
      }
      if (level !== was) g.setInputValue(level);
    }
  }

  private analog(channel: number): number {
    this.sync();
    let v = 0;
    if (channel === 4) {
      v = TEMP_V;
      this.note("The chip's temperature sensor reads 27 °C here, always.");
    } else if (channel === 3) {
      v = 5 / 3;
      this.note("The program reads GP29, which measures the board's own supply: 5 V over USB here, always.");
    } else if (channel > 4) return 0;
    else {
      const gpio = 26 + channel, p = this.pinOf[gpio]!, node = p < 0 ? -1 : this.quick.pinNode[p]!;
      this.use(gpio, "analog-in");
      if (node < 0) this.note(`The program reads analog input GP${gpio}, which isn't connected: it reads 0 here, and anything on a real board.`);
      else v = this.quick.v[node]!;
    }
    return Math.min(4095, Math.max(0, Math.floor((4096 * v) / PICO_IO.volts)));
  }

  pinMode(i: number): "input" | "output" | "pullup" {
    const s = this.chip.gpio[this.net.pins[i]!.bit]!.value;
    return s === GPIOPinState.High || s === GPIOPinState.Low ? "output" : s === GPIOPinState.InputPullUp ? "pullup" : "input";
  }
  pinLevel(i: number): number {
    const s = this.chip.gpio[this.net.pins[i]!.bit]!.value;
    return s === GPIOPinState.High || s === GPIOPinState.InputPullUp ? PICO_IO.volts : 0;
  }
  strain(amps: number[]): string[] {
    const { quick, net, wired } = this, out: string[] = [];
    let given = 0, taken = 0;
    amps.forEach((a, i) => {
      if (a > 0) given += a;
      else taken -= a;
      const p = net.pins[wired[i]!]!, v = quick.v[quick.pinNode[wired[i]!]!]!;
      // An HC-SR04's echo is as high as its supply, and mostly too short to be there at the moment looked at: said all the time.
      const by = net.parts.find((x) => x.kind === "device" && x.pins["echo"] === p.net && (net.fixed[x.pins["supply"] ?? ""] ?? 0) > PICO_PIN_MAX_V);
      if (by) out.push(`${p.name}: ${by.ref}'s ECHO puts ${net.fixed[(by as { pins: Record<string, string> }).pins["supply"]!]!.toFixed(1)} V on it, more than the ${PICO_PIN_MAX_V} V a Pico's pin takes. Bring it down with two resistors`);
      else if (v > PICO_PIN_MAX_V) out.push(`${net.pins[wired[i]!]!.name}: ${v.toFixed(1)} V, more than the ${PICO_PIN_MAX_V} V a Pico's pin takes`);
    });
    for (const [a, what] of [[given, "give"], [taken, "take"]] as const) if (a > PICO_ALL_PINS_A) out.push(`the pins ${what} ${Math.round(a * 1000)} mA together, more than the ${PICO_ALL_PINS_A * 1000} mA the chip is rated for`);
    return out;
  }
  work(ref: string, kind: Exclude<LiveInput["kind"], "serial">, value: number): boolean {
    this.sync();
    if (kind === "arm" || kind === "draw") return this.quick.servo(ref, kind, value ?? NaN); // handed back: NaN, which JSON writes as null
    if (kind !== "position" && kind !== "pressed") return this.quick.sense(ref, kind, value ?? NaN);
    return this.quick.work(ref, kind, value);
  }

  // ---- Running ----

  get cycles(): number {
    return this.clock.nanosCounter;
  }
  get statement(): number {
    return this.own.statement;
  }
  set statement(slot: number) {
    this.own.statement = slot;
  }
  get memory(): Uint8Array {
    return this.chip.sram;
  }
  slot(address: number): number {
    const o = (address & ~1) - FLASH;
    return o >= 0 && o < this.marks.length * 2 ? o >> 1 : -1;
  }
  get at(): number {
    return this.slot(this.chip.core.PC);
  }
  /** Not needed: a Pico's delay sleeps or goes round a loop, and both are skipped by themselves (`idle`). */
  setDelay(): void {}

  runTo(until: number, stops: number, skipFirst: boolean): boolean {
    const { chip, clock, marks, own } = this, { core } = chip, pio = chip.pio as unknown as Pio[], reg = core.registers, slots = marks.length;
    let skip = skipFirst, hz = chip.clkSys, cycle = 1e9 / hz;
    while (clock.nanosCounter < until) {
      const pios = !pio[0]!.stopped || !pio[1]!.stopped;
      if (own.halted || core.waiting) {
        // Asleep: on to whatever comes next. By the chip's own state only, never where this call ends, so the same stretch run again is the same.
        const next = Math.min(own.stuck ? Infinity : (clock.nextAlarm?.nanos ?? Infinity), this.watching() ? own.look : Math.max(own.look, own.last + LONGEST), pios ? this.pioNext(pio) : Infinity);
        this.time(Math.max(next, clock.nanosCounter));
        skip = false;
      } else if (!skip && !pios && this.skipIdle && this.idleWait <= 0 && clock.nanosCounter < own.look && this.idle(until, stops)) {
        // Done by it; what is due is seen to below.
      } else {
        // Instruction after instruction, as long as nothing else is due: `own.look` is put back to 0 by what can't wait.
        let left = this.idleWait > 0 ? this.idleWait : IDLE_PASS;
        this.idleWait = 0;
        do {
          const pc = reg[15]! & ~1;
          if (pc < 0x4000) {
            this.callRom(pc);
            break;
          }
          const slot = (pc - FLASH) >>> 1;
          if (slot < slots) {
            const m = marks[slot]!;
            if (m !== 0) {
              if (!skip && m & stops) return true;
              if (m & STATEMENT) own.statement = slot;
            }
          }
          skip = false;
          const cycles = core.executeInstruction();
          if (chip.clkSys !== hz) (hz = chip.clkSys), (cycle = 1e9 / hz);
          const now = clock.nanosCounter + cycles * cycle, alarm = clock.nextAlarm;
          if (alarm !== null && alarm.nanos <= now) {
            this.time(now);
            this.idleWait = this.idleMiss = 0;
            break;
          }
          clock.nanosCounter = now;
        } while (--left > 0 && !pios && !core.waiting && clock.nanosCounter < own.look && clock.nanosCounter < until);
      }
      if (pios) this.pios(pio);
      if (clock.nanosCounter < own.look) continue;
      own.look = this.watching() ? clock.nanosCounter + WATCH : Math.max(own.last + LONGEST, clock.nanosCounter + WATCH);
      // The same sum as a sleep goes by, so it is never a rounding short of it.
      if (clock.nanosCounter >= own.last + LONGEST || this.watching()) this.sync();
    }
    return false;
  }

  /**
   * A program with nothing to do often goes round a loop (Arduino's core for the Pico does, in delay()). A pass that
   * ends with the registers and the memory it began with, and has touched nothing else of the chip, will be the same
   * again until something comes from outside: whole passes are then skipped, up to just before that. This never changes
   * the run, so when it looks for one needn't be kept. Only at clocks of whole nanoseconds a cycle (125 MHz is), where
   * many passes at once and one by one add up to the very same time.
   */
  private idle(until: number, stops: number): boolean {
    const { chip, clock, own, marks } = this, { core } = chip, reg = core.registers, hz = chip.clkSys, cycle = 1e9 / hz;
    if (!Number.isInteger(cycle)) return false;
    const anchor = reg[15]! & ~1, was = reg.slice(), state = (): unknown[] => Object.entries(core).flatMap(([k, v]) => (typeof v === "object" || k === "cycles" ? [] : [v]));
    const before = state(), from = clock.nanosCounter, count = core.cycles;
    let end = 0;
    /** What each byte written held before. */
    const old = new Map<number, number>();
    for (let n = 0; n < IDLE_PASS && !end; n++) {
      const pc = reg[15]! & ~1, m = marks[(pc - FLASH) >>> 1] ?? 0;
      if (pc < 0x4000 || m & stops || core.waiting || clock.nanosCounter >= own.look || clock.nanosCounter >= until) break;
      const to = touches(chip.readUint16(pc), reg);
      if (to) {
        const { at, bytes, store } = to, ram = at >= RAM && at + bytes <= RAM + RAM_BYTES;
        if (!ram && (store || !(at < 0x4000 || (at >= FLASH && at < FLASH + 0x1000000)))) break;
        if (store) for (let i = at - RAM; i < at - RAM + bytes; i++) if (!old.has(i)) old.set(i, chip.sram[i]!);
      }
      if (m & STATEMENT) own.statement = (pc - FLASH) >>> 1;
      const within = core.IPSR, now = clock.nanosCounter + core.executeInstruction() * cycle, alarm = clock.nextAlarm;
      if (alarm !== null && alarm.nanos <= now) {
        this.time(now);
        break;
      }
      clock.nanosCounter = now;
      if (core.IPSR !== within) break; // an interrupt's beginning or end works the stack
      if ((reg[15]! & ~1) === anchor && reg.every((x, i) => x === was[i]) && [...old].every(([a, x]) => chip.sram[a] === x) && state().every((x, i) => x === before[i])) end = now;
    }
    if (!end) {
      this.idleMiss = Math.min(40 * IDLE_PASS, this.idleMiss * 2 || IDLE_PASS / 4);
      this.idleWait = this.idleMiss;
      return true;
    }
    this.idleMiss = 0;
    const pass = end - from, next = Math.min(own.look, until, clock.nextAlarm?.nanos ?? Infinity);
    const k = Math.max(0, Math.ceil((next - end) / pass) - 1);
    clock.nanosCounter = end + k * pass;
    core.cycles += k * (core.cycles - count);
    // What is left of the last pass is done one by one.
    this.idleWait = IDLE_PASS;
    return true;
  }

  /** SimulationClock.tick, to a moment instead of over a stretch, so an alarm slept towards is met exactly. */
  private time(to: number): void {
    const { clock, own } = this;
    let once = 0;
    for (let a = clock.nextAlarm; a && a.nanos <= to && !own.stuck; a = clock.nextAlarm) {
      if (a.nanos > clock.nanosCounter) once = 0;
      else if (++once > AT_ONCE) {
        own.stuck = true;
        this.halt("The program has the chip do more than 3 million things in one moment: DMA channels that start each other for ever, a timer of no length, or a very long DMA transfer, which takes no time here. It stands still here");
        break;
      }
      clock.nextAlarm = a.next;
      if (a.nanos > clock.nanosCounter) clock.nanosCounter = a.nanos;
      a.callback();
    }
    clock.nanosCounter = to;
  }

  private callRom(pc: number): void {
    const { core } = this.chip, fn = romFunction(pc);
    if (!fn) return this.halt("The program jumped to an address where there is nothing to run: a real Pico stops there too");
    const back = core.LR >>> 0, cycles = fn(this.rom);
    if (this.own.halted) return;
    core.PC = back & ~1;
    this.time(this.clock.nanosCounter + ((cycles + 3) * 1e9) / this.chip.clkSys); // + 3: BX LR (Cortex-M0+: 2) and its refill
  }

  /** An interrupt or a state machine waits for a pin. */
  private watching(): boolean {
    const { chip, pinOf, quick } = this;
    if (!chip.pio[0]!.stopped || !chip.pio[1]!.stopped) return true;
    for (let n = 0; n < 29; n++) if (chip.gpio[n]!.irqEnableMask && pinOf[n]! >= 0 && quick.pinNode[pinOf[n]!]! >= 0) return true;
    for (const c of chip.pwm.channels) {
      if (c.divMode !== 0) this.note("The program counts or measures with a PWM channel's B pin, which isn't simulated.");
      if (((c as unknown as { csr: number }).csr & 3) === 3) this.note("A PWM output that counts up and down (phase-correct) stays low here: that isn't simulated. Use the ordinary PWM.");
    }
    return false;
  }

  private pioNext(pio: Pio[]): number {
    let t = Infinity;
    for (const p of pio) if (!p.stopped) for (const m of p.machines) if (m.enabled && !m.waiting && m.due < t) t = m.due;
    return t;
  }
  /** Each running state machine up to now, by its own clock. */
  private pios(pio: Pio[]): void {
    const now = this.clock.nanosCounter, per = 1e9 / this.chip.clkSys;
    for (const p of pio) {
      if (p.stopped) continue;
      for (const m of p.machines) {
        if (!m.enabled) {
          m.due = now;
          continue;
        }
        const cycle = per * ((m.clockDivInt || 65536) + m.clockDivFrac / 256);
        while (m.enabled && m.due <= now) {
          const before = m.cycles;
          m.step();
          if (m.waiting) {
            m.due = Math.max(m.due + cycle, now);
            break;
          }
          m.due += Math.max(1, m.cycles - before) * cycle;
        }
      }
      p.checkChangedPins();
    }
  }

  // ---- Going back ----

  aside<T>(what: () => T): T {
    const here = this.save(), lines = [...this.lines], { dropped } = this, notes = [...this.notes];
    try {
      return what();
    } finally {
      this.lines.splice(0, this.lines.length, ...lines);
      this.dropped = dropped;
      this.notes.clear();
      for (const n of notes) this.notes.add(n);
      this.load(here);
    }
  }

  save(): PicoSnapshot {
    const { chip, before } = this, pages: Uint8Array[] = [];
    // A page, or an object's fields, the same as in the snapshot before is that one's: most of the chip stands still.
    for (let o = 0, k = 0; o < RAM_BYTES; o += PAGE, k++) {
      const now = chip.sram.subarray(o, o + PAGE), old = before?.pages[k];
      pages.push(old && Buffer.compare(old, now) === 0 ? old : now.slice());
    }
    const fields = this.fields(before?.chip), quick = this.quick.save();
    // An object's fields are counted in each snapshot, though most are shared: a few tens of KB too many.
    let bytes = bytesOf(quick) + 2000;
    for (const [, was] of fields) bytes += 100 + 8 * was.length + (ArrayBuffer.isView(was[0]) ? bytesOf(was[0]) : 0);
    const snap: PicoSnapshot = { cycles: this.cycles, bytes, chip: fields, pages, up: this.side.up.slice(), down: this.side.down.slice(), quick };
    this.before = snap;
    return snap;
  }
  /** Every object the chip is made of, with what is in it. Its functions, memories and listeners never change. */
  private fields(before?: Saved): Saved {
    const { chip } = this, out: Saved = new Map(), todo: object[] = [chip, this.cdc, this.own];
    const skip = new Set<unknown>([chip.flash, chip.flash16, chip.sram, chip.bootrom, chip.logger]);
    while (todo.length) {
      const at = todo.pop()!;
      if (out.has(at)) continue;
      let now: unknown[];
      if (ArrayBuffer.isView(at)) now = [(at as Uint8Array).slice()];
      else {
        const v = Array.isArray(at) ? at : Object.values(at);
        now = Array.isArray(at) ? [...v] : [Object.keys(at), ...v];
        for (const x of v) if (typeof x === "object" && x !== null && !out.has(x) && !skip.has(x) && !(x instanceof Set) && !(x instanceof DataView)) todo.push(x);
      }
      const old = before?.get(at);
      out.set(at, old && same(old, now) ? old : now);
    }
    return out;
  }

  load(s: PicoSnapshot): void {
    for (const [at, was] of s.chip) {
      if (ArrayBuffer.isView(at)) (at as Uint8Array).set(was[0] as Uint8Array);
      else if (Array.isArray(at)) at.splice(0, at.length, ...was);
      else {
        const keys = was[0] as string[], o = at as Record<string, unknown>;
        for (let i = 0; i < keys.length; i++) if (typeof was[i + 1] !== "function") o[keys[i]!] = was[i + 1];
      }
    }
    // Functions aren't in a snapshot, and a DMA channel's way of moving is one: by its width and byte order (2.5.7).
    for (const c of this.chip.dma.channels as unknown as Mover[]) c.transferFn = c.dataSize === 1 ? c.transfer8 : c.dataSize === 2 ? (c.ctrl & (1 << 22) ? c.transferSwap16 : c.transfer16) : c.ctrl & (1 << 22) ? c.transferSwap32 : c.transfer32;
    s.pages.forEach((p, k) => this.chip.sram.set(p, k * PAGE));
    this.lines.length = Math.max(0, Math.min(this.lines.length, this.own.lines - this.dropped));
    this.side.up.set(s.up);
    this.side.down.set(s.down);
    this.quick.load(s.quick);
    this.before = s;
  }
}

/** The memory a Thumb instruction works on (ARMv6-M Architecture Reference Manual, A5.2 and A6.7), if any. Loads of a literal are from flash or RAM beside the code. */
function touches(op: number, r: Uint32Array): { at: number; bytes: number; store: boolean } | undefined {
  const n = r[(op >> 3) & 7]!, imm = (op >> 6) & 31, load = (op & 0x800) !== 0;
  switch (op >> 12) {
    case 5: { // register offset: STR STRH STRB LDRSB LDR LDRH LDRB LDRSH
      const k = (op >> 9) & 7;
      return { at: (n + r[(op >> 6) & 7]!) >>> 0, bytes: [4, 2, 1, 1, 4, 2, 1, 2][k]!, store: k < 3 };
    }
    case 6: return { at: (n + imm * 4) >>> 0, bytes: 4, store: !load };
    case 7: return { at: (n + imm) >>> 0, bytes: 1, store: !load };
    case 8: return { at: (n + imm * 2) >>> 0, bytes: 2, store: !load };
    case 9: return { at: (r[13]! + (op & 255) * 4) >>> 0, bytes: 4, store: !load };
    case 11: {
      let list = op & 0x1ff, bytes = 0;
      for (; list; list &= list - 1) bytes += 4;
      if ((op & 0xfe00) === 0xb400) return { at: (r[13]! - bytes) >>> 0, bytes, store: true };
      if ((op & 0xfe00) === 0xbc00) return { at: r[13]!, bytes, store: false };
      return undefined;
    }
    case 12: {
      let list = op & 255, bytes = 0;
      for (; list; list &= list - 1) bytes += 4;
      return { at: r[(op >> 8) & 7]!, bytes, store: !load };
    }
    default: return undefined;
  }
}

function same(a: unknown[], b: unknown[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i], y = b[i];
    if (Object.is(x, y)) continue;
    // An array's bytes, or the names of an object's fields.
    if (i === 0 && ArrayBuffer.isView(x) && ArrayBuffer.isView(y)) {
      const p = x as Uint8Array, q = y as Uint8Array;
      if (p.length !== q.length) return false;
      for (let k = 0; k < p.length; k++) if (p[k] !== q[k]) return false;
      continue;
    }
    if (i === 0 && Array.isArray(x) && Array.isArray(y) && x.length === y.length && x.every((k, j) => k === y[j])) continue;
    return false;
  }
  return true;
}
