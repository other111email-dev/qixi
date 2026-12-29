/**
 * An ESP32's emulator in a live run (Q0114), behind live-chip.ts: esp32sim (MIT) against the quick circuit, as one
 * WebAssembly file with a small board of ours (packages/server/esp32, whose `Wire` is read and written here).
 *
 * The chip asks for the circuit when it needs it (`sync`): at a pin's change, at every edge of a PWM pin, when the program
 * looks at its registers while the circuit moves, and at the latest after 256 µs. When, depends on the chip alone, so the
 * same inputs at the same `cycles` give the same run again. It begins as the real one does, with Espressif's boot ROM.
 *
 * A snapshot is a copy of the module's whole memory, in pages; a page that didn't change is the one of the snapshot before.
 * The module can reach nothing but the functions given to it here.
 *
 * An ESP32-CAM (`net.camera`, Q0160) is the same file with its camera and 4 MB of PSRAM switched on; what the camera sees is a
 * `CameraSource` (camera-picture.ts).
 *
 * Not here yet: the program's source lines (breakpoints, steps), I2C and SPI towards the circuit, the DAC, a radio.
 */
import { type SerialLine as Line, SerialLines } from "./serial-lines.ts";
import { ESP32_ALL_PINS_A, ESP32_ANALOG, ESP32_DRIVE, ESP32_FLASH_BYTES, ESP32_IO, ESP32_PIN_MAX_V, ESP32_VIH, ESP32_VIL, type LiveInput, QuickCircuit, type QuickNetlist, type QuickState } from "@zhinu/core";
import { type CameraSource, testPicture } from "./camera-picture.ts";
import type { ChipSnapshot, LiveChip } from "./live-chip.ts";
import { bytesOf } from "./live-snaps.ts";
import type { Esp32Files } from "./live-types.ts";

/** Where a flash has its boot stage, its partition table and its program (live-esp32-image.ts makes one). */
export const BOOT_AT = 0x1000, TABLE_AT = 0x8000, APP_AT = 0x10000;
/** Whether these bytes can be a whole flash; throws in plain words. A build may come with a cell from someone else. */
export function checkEsp32Flash(name: string, d: Uint8Array): Uint8Array {
  if (d.length > ESP32_FLASH_BYTES) throw new Error(`${name} is bigger than the ESP32's 4 MB of flash`);
  if (d.length <= APP_AT + 24 || d[BOOT_AT] !== 0xe9 || d[APP_AT] !== 0xe9 || d[TABLE_AT] !== 0xaa || d[TABLE_AT + 1] !== 0x50) throw new Error(`${name} isn't a whole flash of an ESP32: a boot stage, a partition table and a program`);
  return d;
}

/** Bus clock cycles a second: the chip's 240 MHz, whatever clock the program chooses for its processors. */
const HZ = 240e6;
const PAGE = 4096;
const LINES = 2000, LINE_BYTES = 1000;
/** After a pin changed the circuit goes on this long at once (s), so what the program reads next is the new state. */
const SETTLE = 62.5e-9;
/** The first address of `x_dram` (esp32sim: ROM_DRAM_LOW). */
const DRAM = 0x3ffadafc;
/** What a run takes of the file's first milliseconds: kinds of esp_soc::LoadKind. */
const ROM = 0, FLASH = 5;

/** As much of WebAssembly as is used here: Node's types leave it to the browser's. */
declare const WebAssembly: { Module: new (bytes: Uint8Array) => object; Instance: new (module: object, imports: object) => { exports: object } };

interface Exports {
  memory: { buffer: ArrayBuffer; grow(pages: number): number };
  x_alloc(n: number): number;
  x_free(p: number, n: number): void;
  x_new(flash: number, lo: number, hi: number, cam: number): number;
  x_wire(e: number): number;
  x_dram(e: number): number;
  x_dram_len(e: number): number;
  x_load(e: number, kind: number, p: number, n: number): number;
  x_boot(e: number): void;
  x_run(e: number, until: number): number;
  x_cycles(e: number): number;
  x_poke(e: number): void;
  x_serial_in(e: number, p: number, n: number): void;
  x_analog(e: number, pin: number): number;
}
/** Places in `Wire`, in words. */
const DRIVEN = 0, LEVEL = 2, UP = 4, DOWN = 6, INPUT = 8, MOVES = 10, VOLTS = 12, WORDS = 52;

export interface Esp32Snapshot extends ChipSnapshot { last: number; pages: Uint8Array[]; open: (Line | null)[]; lines: number; starts: number; up: Float64Array; down: Float64Array; quick: QuickState }

let compiled: object | undefined;

export class LiveEsp32 implements LiveChip {
  readonly hz = HZ;
  readonly startWithin = 5 * HZ;
  readonly memoryFrom = DRAM;
  readonly quick: QuickCircuit;
  readonly wired: number[];
  readonly side: { up: Float64Array; down: Float64Array; onRise?: ((pin: number) => void) | undefined };
  /** Source lines aren't followed: no address has a slot. */
  readonly marks = new Uint8Array(1);
  readonly at = -1;
  statement = -1;
  private readonly used = new Map<string, Set<string>>();
  /** What the camera sees, of an ESP32-CAM. */
  picture: CameraSource = testPicture;
  private readonly net: QuickNetlist;
  private readonly w: Exports;
  private readonly e: number;
  private readonly wire: number;
  private readonly notes = new Set<string>();
  private readonly log: string[] = [];
  /** The cycle the circuit is at. */
  private last = 0;
  private open: (Line | null)[] = [null, null, null];
  private readonly lines = new SerialLines(LINES);
  /** How often the chip has started again. */
  private starts = 0;
  private before: Esp32Snapshot | undefined;
  /** Something is wrong that a run can't go on from. */
  private failed: string | undefined;

  constructor(flash: Uint8Array, net: QuickNetlist, files: Esp32Files) {
    this.net = net;
    const quick = (this.quick = new QuickCircuit(net));
    // Nothing drives yet: a moment for the circuit to find its voltages before the code starts.
    quick.advance(1e-6);
    quick.t = 0;
    quick.int.fill(0);
    quick.intD.fill(0);
    this.wired = net.pins.flatMap((p, i) => (p.net === undefined ? [] : [i]));
    this.side = { up: new Float64Array(this.wired.length), down: new Float64Array(this.wired.length) };
    compiled ??= new WebAssembly.Module(files.wasm);
    const env = {
      host_log: (p: number, n: number) => void this.log.push(new TextDecoder().decode(new Uint8Array(this.w.memory.buffer, p, n))),
      host_sync: (cycle: number) => this.sync(cycle),
      host_serial: (port: number, byte: number, cycle: number) => this.text(port, byte, cycle),
      host_note: (what: number, pin: number) => this.said(what, pin),
      host_picture: (cycle: number, w: number, h: number, jpeg: number, have: number) => this.frame(cycle, w >>> 0, h >>> 0, jpeg !== 0, have >>> 0),
      // Its compiler is off.
      host_jit_compile: () => { throw new Error("not here"); },
      host_jit_release: () => {},
    };
    this.w = new WebAssembly.Instance(compiled, { env }).exports as unknown as Exports;
    let lo = 0, hi = 0;
    for (const i of this.wired) { const n = net.pins[i]!.bit; if (n < 32) lo |= 1 << n; else hi |= 1 << (n - 32); }
    this.e = this.w.x_new(ESP32_FLASH_BYTES, lo >>> 0, hi >>> 0, +!!net.camera);
    this.wire = this.w.x_wire(this.e);
    this.give(ROM, files.rom);
    this.give(FLASH, flash);
    this.w.x_boot(this.e);
  }

  private give(kind: number, bytes: Uint8Array): void {
    const p = this.w.x_alloc(bytes.length);
    new Uint8Array(this.w.memory.buffer).set(bytes, p);
    const wrong = this.w.x_load(this.e, kind, p, bytes.length);
    this.w.x_free(p, bytes.length);
    if (wrong) throw new Error(`The ESP32 can't start this program: ${this.log.splice(0).join("; ").slice(0, 300)}`);
  }

  /** A picture for the camera's next frame, where it isn't there already: 0, or its length, its number and its bytes. */
  private frame(cycle: number, w: number, h: number, jpeg: boolean, have: number): number {
    const got = this.picture(cycle / HZ, w, h, jpeg);
    if (!got || got.id === have) return 0;
    const bytes = got.bytes(), p = this.w.x_alloc(bytes.length + 8), to = new Uint8Array(this.w.memory.buffer, p, bytes.length + 8);
    new DataView(to.buffer, p).setUint32(0, bytes.length, true);
    new DataView(to.buffer, p).setUint32(4, got.id, true);
    to.set(bytes, 8);
    return p;
  }

  // ---- What it says ----

  get noteList(): string[] {
    return [...this.notes, ...(this.starts ? [`The chip has started again ${this.starts === 1 ? "once" : `${this.starts} times`}: after a crash, or because the program asked for it. The serial text says which.`] : [])];
  }
  private said(what: number, pin: number): void {
    if (what === 1) this.notes.add(`The program sends a pulse train on GPIO ${pin} (RMT, for addressable LEDs or infrared): it doesn't reach the circuit.`);
    else if (what === 2) this.starts++;
    else if (what === 3) this.notes.add(`The program puts out a voltage on GPIO ${pin} (dacWrite): that isn't simulated, the pin is open here.`);
    else if (what === 4) this.notes.add(`The program's PWM on GPIO ${pin} is faster than 1 MHz. Every edge is worked out here, so the run is very slow while it is on.`);
  }
  private use(i: number, what: string): void {
    const { name, bit } = this.net.pins[i]!;
    if (bit === 1 || bit === 3) return; // the serial line to the USB plug, which the boot ROM uses before any program
    const s = this.used.get(name);
    if (s) s.add(what);
    else this.used.set(name, new Set([what]));
  }
  get seen(): ReadonlyMap<string, ReadonlySet<string>> {
    this.net.pins.forEach((p, i) => { if (ESP32_ANALOG.includes(p.bit) && this.w.x_analog(this.e, p.bit) > 0) this.use(i, "analog-in"); });
    return this.used;
  }

  // ---- Serial text: UART0 (the USB plug), 1 and 2, each its own line ----

  private text(from: number, b: number, cycle: number): void {
    if (b === 13) return;
    const { open } = this;
    if (b === 10) {
      this.line(open[from] ?? { t: cycle / HZ, bytes: [] });
      open[from] = null;
      return;
    }
    const l = (open[from] ??= { t: cycle / HZ, bytes: [] });
    l.bytes.push(b);
    if (l.bytes.length < LINE_BYTES) return;
    this.line(l);
    open[from] = null;
  }
  private line(l: Line): void {
    this.lines.push(l);
  }
  serialSince(count: number): { t: number; text: string }[] {
    const text = new TextDecoder(), open = this.open.filter((l) => l !== null);
    return [...this.lines.newest(count), ...open].slice(-count).map((l) => ({ t: l.t, text: text.decode(new Uint8Array(l.bytes)) }));
  }

  // ---- The pins and the circuit ----

  private words(): Uint32Array {
    return new Uint32Array(this.w.memory.buffer, this.wire, WORDS);
  }

  /** Bring the circuit to `cycle` with the pins as they were, then the pins as they are, and leave the chip its inputs. Called by the chip, so it must not call it. */
  private sync(cycle: number): void {
    const { quick, side, net, wired } = this, dt = (cycle - this.last) / HZ;
    if (dt > 0) this.pass(dt, cycle);
    const mem = this.words(), volts = new Float32Array(mem.buffer, mem.byteOffset + 4 * VOLTS, 40);
    const on = (at: number, n: number) => ((mem[at + (n >> 5)]! >>> (n & 31)) & 1) !== 0;
    let changed = false, looks = false;
    for (const i of wired) {
      const n = net.pins[i]!.bit, driven = on(DRIVEN, n), high = driven && on(LEVEL, n), low = driven && !high, up = !driven && on(UP, n), down = !driven && on(DOWN, n);
      if (driven) this.use(i, "output");
      else {
        looks = true;
        if (up) this.use(i, "pullup");
      }
      if (quick.high[i] === +high && quick.low[i] === +low && quick.pull[i] === +up && quick.pullDown[i] === +down) continue;
      changed = true;
      if (high && !quick.high[i]) side.onRise?.(i);
      quick.setPin(i, high, low, up, down, ESP32_DRIVE);
    }
    if (changed) this.pass(SETTLE, Math.max(this.last, cycle) + SETTLE * HZ);
    for (const i of wired) {
      const n = net.pins[i]!.bit, v = quick.v[quick.pinNode[i]!]!, word = INPUT + (n >> 5), bit = 1 << (n & 31);
      if (v >= ESP32_VIH) mem[word]! |= bit;
      else if (v <= ESP32_VIL) mem[word]! &= ~bit;
      volts[n] = v;
    }
    mem[MOVES] = looks && quick.movesBefore(quick.t + 256e-6) ? 1 : 0;
  }
  /** The circuit goes on by `dt`, which ends at `cycle`. */
  private pass(dt: number, cycle: number): void {
    const { quick, side, wired } = this;
    for (let k = 0; k < wired.length; k++) {
      const i = wired[k]!;
      if (quick.high[i]) side.up[k]! += dt;
      else if (quick.low[i]) side.down[k]! += dt;
    }
    quick.advance(dt);
    this.last = cycle;
  }
  catchUp(): void {
    const now = this.cycles;
    if (now > this.last) this.pass((now - this.last) / HZ, now);
  }

  pinMode(i: number): "input" | "output" | "pullup" {
    const { quick } = this;
    return quick.high[i] || quick.low[i] ? "output" : quick.pull[i] ? "pullup" : "input";
  }
  /** Of a pin without a net the chip says nothing here. */
  pinLevel(): number {
    return 0;
  }
  strain(amps: number[]): string[] {
    const { quick, net, wired } = this, out: string[] = [];
    let all = 0;
    amps.forEach((a, k) => {
      all += Math.abs(a);
      const p = net.pins[wired[k]!]!, v = quick.v[quick.pinNode[wired[k]!]!]!;
      // An HC-SR04's echo is as high as its supply, and mostly too short to be there at the moment looked at: said all the time.
      const by = net.parts.find((x) => x.kind === "device" && x.pins["echo"] === p.net && (net.fixed[x.pins["supply"] ?? ""] ?? 0) > ESP32_PIN_MAX_V);
      if (by) out.push(`${p.name}: ${by.ref}'s ECHO puts ${net.fixed[(by as { pins: Record<string, string> }).pins["supply"]!]!.toFixed(1)} V on it, more than the ${ESP32_PIN_MAX_V} V an ESP32's pin takes. Bring it down with two resistors`);
      else if (v > ESP32_PIN_MAX_V) out.push(`${p.name}: ${v.toFixed(1)} V, more than the ${ESP32_PIN_MAX_V} V an ESP32's pin takes`);
    });
    if (all > ESP32_ALL_PINS_A) out.push(`the pins carry ${Math.round(all * 1000)} mA together, more than the ${ESP32_ALL_PINS_A * 1000} mA the chip is rated for`);
    return out;
  }
  work(ref: string, kind: Exclude<LiveInput["kind"], "serial">, value: number): boolean {
    this.catchUp();
    const { quick } = this;
    // Handed back: NaN, which JSON writes as null.
    const done = kind === "arm" || kind === "draw" ? quick.servo(ref, kind, value ?? NaN) : kind !== "position" && kind !== "pressed" ? quick.sense(ref, kind, value ?? NaN) : quick.work(ref, kind, value);
    this.w.x_poke(this.e);
    return done;
  }

  /** Text sent to the program's Serial (port 0, the board's RX), as from a computer. */
  serialIn(text: string): void {
    this.catchUp();
    const bytes = new TextEncoder().encode(text), p = this.w.x_alloc(bytes.length);
    new Uint8Array(this.w.memory.buffer, p, bytes.length).set(bytes);
    this.w.x_serial_in(this.e, p, bytes.length);
    this.w.x_free(p, bytes.length);
  }

  // ---- Running ----

  get cycles(): number {
    return this.w.x_cycles(this.e);
  }
  get memory(): Uint8Array {
    return new Uint8Array(this.w.memory.buffer, this.w.x_dram(this.e), this.w.x_dram_len(this.e));
  }
  slot(): number {
    return -1;
  }
  /** Not needed: the core's delay() sleeps, and the chip skips through that by itself. */
  setDelay(): void {}

  runTo(until: number): boolean {
    if (this.failed) throw new Error(this.failed);
    let code: number;
    try {
      code = this.w.x_run(this.e, until);
    } catch (e) {
      throw new Error((this.failed = `the ESP32's emulator failed (${[...this.log.slice(-1), (e as Error).message].join(": ").slice(0, 300)})`));
    }
    if (code) throw new Error((this.failed = code === 2 ? `the program came to an instruction the emulator doesn't know (${this.log.at(-1)})` : "the ESP32's emulator stopped by itself"));
    return false;
  }

  // ---- Going back ----

  aside<T>(what: () => T): T {
    const here = this.save(), lines = this.lines.keep(), notes = [...this.notes];
    try {
      return what();
    } finally {
      lines();
      this.notes.clear();
      for (const n of notes) this.notes.add(n);
      this.load(here);
    }
  }
  save(): Esp32Snapshot {
    const now = Buffer.from(this.w.memory.buffer), { before } = this, pages: Uint8Array[] = [];
    for (let o = 0, k = 0; o < now.length; o += PAGE, k++) {
      const old = before?.pages[k];
      pages.push(old && now.compare(old, 0, PAGE, o, o + PAGE) === 0 ? old : new Uint8Array(now.subarray(o, o + PAGE)));
    }
    const quick = this.quick.save(), snap: Esp32Snapshot = {
      cycles: this.cycles, bytes: bytesOf(quick) + 2000, last: this.last, pages, open: this.open.map((l) => l && { t: l.t, bytes: [...l.bytes] }), lines: this.lines.count, starts: this.starts,
      up: this.side.up.slice(), down: this.side.down.slice(), quick,
    };
    this.before = snap;
    return snap;
  }
  load(s: Esp32Snapshot): void {
    const all = new Uint8Array(this.w.memory.buffer);
    // The memory never gets smaller; what it has grown by since is as it was when it was new.
    s.pages.forEach((p, k) => all.set(p, k * PAGE));
    all.fill(0, s.pages.length * PAGE);
    this.last = s.last;
    this.open = s.open.map((l) => l && { t: l.t, bytes: [...l.bytes] });
    this.lines.goTo(s.lines);
    this.starts = s.starts;
    this.failed = undefined;
    this.side.up.set(s.up);
    this.side.down.set(s.down);
    this.quick.load(s.quick);
    this.before = s;
  }
}
