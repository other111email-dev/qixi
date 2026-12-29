/**
 * One live run (D0528), as it goes in its worker: the emulator, breakpoints and steps, the way back, the inputs with their
 * moments, the kept waveforms. No timers, files or messages here (live-worker.ts has those), so tests drive it directly.
 *
 * Going back: a snapshot every 50 ms of simulated time. A moment is reached from the snapshot before it by running again
 * with the same inputs at the same clock cycles, which gives the same run. Changing an input in the past starts a new
 * future from there: what was run after it is let go. The snapshots have a budget of bytes (live-snaps.ts), and the waveforms are in it.
 *
 * The arms its servos turn (Q0066) go along: `arms` is stepped each millisecond of the run, at the same clock cycles
 * every time, and its state is in every snapshot.
 */
import { type ArmsDriver, deviceModel, inputNumber, isQuantity, driverSheet, ledLight, type LiveInput, type LivePart, type LiveState, type LiveTrace, parseIntelHex, type ServoMoved, type ServoNow, supplyTrouble, toRpm } from "@zhinu/core";
import { BREAK, type ChipSnapshot, type LiveChip, STATEMENT } from "./live-chip.ts";
import { bytesOf, LiveSnaps, SNAPS_ONE } from "./live-snaps.ts";
import { LiveEmulator } from "./live-emulator.ts";
import { checkEsp32Flash, LiveEsp32 } from "./live-esp32.ts";
import { LivePico } from "./live-pico.ts";
import { picoFlash } from "./live-pico-image.ts";
import type { LiveJob, LiveMoment, LiveStart, LiveVar } from "./live-types.ts";

/** Between two snapshots (s). */
const SNAP_S = 0.05;
/** Before the moment asked for, so what is averaged over the last frame is there too. */
const LEAD_S = 0.045;
/** Shortest stretch the shown averages are taken over (s): ten periods of the Uno's usual 490 Hz PWM. */
const FRAME = 0.02;
const CHUNK = 4096;
/** The waveforms' part of what a run may keep (`room`), at most; the kept states have the rest, and what the waveforms don't need. */
const WAVES = 1 / 2;
/** And what is worked out for wide views (`thin`), at most: past it all of that goes, and is worked out again when it is looked at. */
const LOOKS = 1 / 8;
/** What one thing turned or pressed takes, about (bytes): all stay, a replay of the run needs them. */
const INPUT = 200;
/** Longest look for the line before (real ms). */
const BACK_MS = 4000;
/** A change of this much (V) makes a new waveform point. */
const SEEN = 2e-3;
/** And of a servo's columns. */
const SEEN_SERVO = [0.5, 0, 0, 0], SEEN_ARMS = [0.5, 0, 1e-3, 0.5];
/** And of a temperature (°C) and of what a part gives off (W). */
const SEEN_WARM = 0.02, SEEN_WATTS = 1e-3;

interface Mark { t: number; int: Float64Array; intD: Float64Array; intHigh: Float64Array; intLow: Float64Array; up: Float64Array; down: Float64Array; /** Charge through each motor. */ motors: number[] }
/** Columns a servo has in a kept moment: its arm, command (deg), current (A) and load (N·mm). */
const COLS = 4;
/** And a DC motor: its speed (turns a minute) and current (A). */
const MOTOR_COLS = 2, SEEN_MOTOR = [0.5, 2e-3];
type Snap = ChipSnapshot & { arms?: { at: unknown; next: number } };
interface Input { cycles: number; ref: string; input: LiveInput }
/** A full chunk's signal in blocks: each one's lowest and highest value with their moments, its first and last value, its integral. */
interface Thin { lo: Float64Array; hi: Float64Array; tLo: Float64Array; tHi: Float64Array; first: Float64Array; last: Float64Array; area: Float64Array }
interface Chunk { n: number; t: Float64Array; v: Float32Array; thin?: Map<string, Thin> }
/** Points of a block. */
const BLOCK = 64;
/** What one signal of a full chunk takes in blocks, and what a chunk takes (bytes). */
const THIN = bytesOf(Array.from({ length: 7 }, () => new Float64Array(CHUNK / BLOCK)));
const bytesOfThin = (c: Chunk) => (c.thin?.size ?? 0) * THIN;
const bytesOfChunk = (c: Chunk) => bytesOf(c.t) + bytesOf(c.v);

export type Stop = "breakpoint" | "step";

/**
 * The time average of a waveform from `half` before each of `at` to `half` after it (less at its ends). `at` rises.
 * `parts`: the integral up to each point from the one before it, where more happened in between than a straight line (NaN: it didn't).
 */
export function meansOf(t: ArrayLike<number>, y: ArrayLike<number>, at: number[], half: number, parts?: ArrayLike<number>): number[] {
  const area = new Float64Array(t.length);
  const part = (i: number) => (parts && !Number.isNaN(parts[i]!) ? parts[i]! : undefined);
  for (let i = 1; i < t.length; i++) area[i] = area[i - 1]! + (part(i) ?? ((y[i]! + y[i - 1]!) / 2) * (t[i]! - t[i - 1]!));
  const upTo = () => {
    let i = 0;
    return (x: number) => {
      while (i < t.length - 2 && t[i + 1]! <= x) i++;
      const d = x - t[i]!, w = t[i + 1]! - t[i]!, p = part(i + 1);
      if (p !== undefined && w > 0) return area[i]! + (p * d) / w;
      return area[i]! + (w > 0 ? d * (y[i]! + ((y[i + 1]! - y[i]!) * d) / w / 2) : 0);
    };
  };
  const a = upTo(), b = upTo(), t0 = t[0]!, t1 = t[t.length - 1]!;
  return at.map((x) => {
    const lo = Math.max(t0, x - half), hi = Math.min(t1, x + half);
    return (b(hi) - a(lo)) / (hi - lo);
  });
}

/**
 * More moments to draw a thinned waveform at: where nothing was kept for longer than the averages' window (a pin that stood
 * still), its start and its end less half a window. Between those the average is a straight line; without them the line drawn
 * went from the last still moment right to the first average with the switching in it, and showed volts nobody drove.
 */
function corners(w: { t: number[]; y: number[] }, t: readonly number[], y: readonly number[], half: number): void {
  const more: { t: number; y: number }[] = [];
  for (let i = 1; i < t.length; i++) {
    const a = t[i - 1]!, b = t[i]!, dy = y[i]! - y[i - 1]!;
    if (b - a <= 2 * half) continue;
    for (const x of [a, a + half, b - half]) more.push({ t: x, y: round(y[i - 1]! + (dy * (x - a)) / (b - a)) });
  }
  if (!more.length) return;
  const T: number[] = [], Y: number[] = [];
  let m = 0;
  for (let i = 0; i <= w.t.length; i++) {
    // At the same moment what stood still comes last: it is what the signal went to.
    for (; m < more.length && (i === w.t.length || more[m]!.t < w.t[i]!); m++) (T.push(more[m]!.t), Y.push(more[m]!.y));
    if (i < w.t.length) (T.push(w.t[i]!), Y.push(w.y[i]!));
  }
  w.t = T;
  w.y = Y;
}

/** Longest look at a program after its build (real ms), well within what a question to the worker may take. */
const PROBE_MS = 6000;

/** The emulator of the chip a program is for. */
function chipFor(job: LiveJob): LiveChip {
  if (job.net.chip === "rp2040") {
    if (!job.image) throw new Error("There is no program for a Pico here");
    return new LivePico(picoFlash(job.image.name, job.image.bytes), job.net);
  }
  if (job.net.chip === "esp32") {
    if (!job.image) throw new Error("There is no program for an ESP32 here");
    if (!job.esp32) throw new Error("The ESP32's emulator wasn't given to this run");
    return new LiveEsp32(checkEsp32Flash(job.image.name, job.image.bytes), job.net, job.esp32);
  }
  return new LiveEmulator(parseIntelHex(job.hex).flash, job.net);
}

export class LiveRun {
  readonly emu: LiveChip;
  /** The chip's `cycles` a second. */
  readonly hz: number;
  readonly job: LiveJob;
  /** Furthest clock cycle run. */
  reached = 0;
  private readonly snaps: LiveSnaps<Snap>;
  private readonly arms: ArmsDriver | undefined;
  /** The clock cycle at which the arms are moved next, over the time up to it. */
  private armsNext = Infinity;
  private inputs: Input[] = [];
  /** The next of `inputs` to apply. */
  private next = 0;
  private edges: Mark[] = [];
  private ticks: Mark[] = [];
  private beat = -1;
  /** Temperature sensors and the parts that warm them, by ref: a column each, after the servos'. */
  private readonly warm: { ref: string; feels: (t: number) => number }[];
  private readonly watts: string[];
  /** Nodes, and what a kept moment has: their volts, then each servo's (COLS), then `warm` and `watts`, then each motor's (MOTOR_COLS). */
  private readonly N: number;
  private readonly W: number;
  private readonly motorsAt: number;
  private readonly row: Float64Array;
  private chunks: Chunk[] = [];
  private lastT = -1;
  private lastV: Float64Array;
  private beforeT = 0;
  private beforeV: Float64Array;
  private lost = 0;
  private readonly byAddress = new Map<number, LiveJob["lines"][number]>();
  /** Lines with a stop on them, by address (words). */
  private breaks: Record<string, number[]> = {};
  private stepFrom: { file: string; line: number; pc: number } | undefined;

  /** Most that the kept states, the waveforms and what was turned may take together (bytes), and what the waveforms take. */
  private most: number;
  private waves = 0;
  private looks = 0;

  constructor(job: LiveJob, most = SNAPS_ONE, arms?: ArmsDriver) {
    this.job = job;
    this.arms = arms;
    this.most = most;
    this.emu = chipFor(job);
    this.hz = this.emu.hz;
    this.snaps = new LiveSnaps(this.hz, most);
    const q = this.emu.quick;
    this.N = q.nodes.length;
    this.warm = q.devices.flatMap((x) => { const i = deviceModel(x.model).senses.findIndex((s) => s.kind === "temperature"); return i >= 0 && x.run.feels ? [{ ref: x.ref, feels: (t: number) => x.run.feels!(i, t) }] : []; });
    this.watts = q.heat?.refs ?? [];
    this.motorsAt = this.N + COLS * q.servos.length + this.warm.length + this.watts.length;
    this.W = this.motorsAt + MOTOR_COLS * q.motors.length;
    this.row = new Float64Array(this.W);
    this.lastV = new Float64Array(this.W);
    if (arms) {
      this.armsNext = arms.every * this.hz;
      this.moved(arms.start());
    }
    this.beforeV = this.rowOf(0, q.v).slice();
    // A line's statement starts: the lowest address in each function, as debuggers do (a `for` has several).
    const lowest = new Map<string, LiveJob["lines"][number]>();
    for (const l of job.lines) {
      const k = `${l.fnAt}:${l.file}:${l.line}`, old = lowest.get(k);
      if (!old || l.address < old.address) lowest.set(k, l);
    }
    for (const l of lowest.values()) {
      const w = this.emu.slot(l.address);
      if (w < 0) continue;
      this.byAddress.set(w, l);
      this.emu.marks[w]! |= STATEMENT;
    }
    if (job.delay) this.emu.setDelay(...job.delay);
    q.onPoint = (t, v) => this.point(t, this.rowOf(t, v));
    this.emu.side.onRise = (p) => this.rise(p);
    this.keep(0, this.beforeV);
    this.snaps.push(this.save());
    this.tick();
  }

  // ---- The arms ----

  private save(): Snap {
    const s = this.emu.save();
    if (!this.arms) return s;
    const at = this.arms.save();
    return { ...s, bytes: s.bytes + bytesOf(at), arms: { at, next: this.armsNext } };
  }
  private putBack(s: Snap["arms"]): void {
    if (!s) return;
    this.arms!.load(s.at);
    this.armsNext = s.next;
  }
  /**
   * The arms go on over the time the program and circuit have just run, with what the servos are told and the supply they
   * have now; then the circuit has their new angles and currents. Never one ahead of the other by more than this step.
   */
  private moveArms(): void {
    const a = this.arms!, q = this.emu.quick;
    this.emu.catchUp();
    while (this.emu.cycles >= this.armsNext) {
      const now = new Map<string, ServoNow>();
      for (const x of q.servos) if (a.refs.includes(x.ref)) {
        const volts = q.v[x.p]! - q.v[x.n]!, { target, fell } = x.run;
        now.set(x.ref, { volts, powered: x.run.powered(volts), ...(fell === undefined ? {} : { fell }), ...(target ? { target } : {}) });
      }
      for (const x of q.motors) if (a.refs.includes(x.ref)) now.set(x.ref, { volts: 0, powered: false, turn: ((x.run?.turn ?? 0) * 180) / Math.PI });
      this.moved(a.step(this.armsNext / this.hz - a.every, now));
      this.armsNext += a.every * this.hz;
    }
  }
  private moved(all: ServoMoved[]): void {
    for (const m of all) this.emu.quick.moved(m.ref, m.angle, m.load, m.amps);
  }

  get t(): number {
    return this.emu.cycles / this.hz;
  }

  setBreaks(breaks: Record<string, number[]>): void {
    this.breaks = breaks;
    for (const [w, l] of this.byAddress) {
      const on = breaks[l.file]?.includes(l.line);
      this.emu.marks[w] = on ? this.emu.marks[w]! | BREAK : this.emu.marks[w]! & ~BREAK;
    }
  }
  /** Whether it knows any line of the program's source: not of one built elsewhere. */
  hasLines(): boolean {
    return this.byAddress.size > 0;
  }
  hasBreaks(): boolean {
    return [...this.byAddress.values()].some((l) => this.breaks[l.file]?.includes(l.line));
  }

  // ---- Forward ----

  /**
   * Run up to clock cycle `until`. Stops early at a breakpoint (`breaks`) or, while stepping, where the next source line
   * begins. `resume`: the stop the run stands on is not hit again.
   */
  run(until: number, breaks: boolean, resume: boolean): Stop | undefined {
    const { emu } = this, SNAP = SNAP_S * this.hz;
    let skip = resume;
    while (emu.cycles < until) {
      const snap = this.snaps.last.cycles + SNAP;
      const input = this.inputs[this.next];
      if (input && emu.cycles >= input.cycles) {
        this.apply(input);
        this.next++;
        continue;
      }
      if (emu.cycles >= snap) this.snap();
      const to = Math.min(until, input?.cycles ?? Infinity, this.armsNext, emu.cycles >= snap ? emu.cycles + SNAP : snap, emu.cycles + 0.02 * this.hz);
      const stops = (breaks ? BREAK : 0) | (this.stepFrom ? STATEMENT : 0);
      const hit = emu.runTo(to, stops, skip);
      skip = false;
      // Before anything else at this very cycle, a knob turned here too: so a replay does it in the same order.
      if (emu.cycles >= this.armsNext) this.moveArms();
      if (emu.cycles > this.reached) this.reached = emu.cycles;
      if (emu.quick.t - this.ticks[this.ticks.length - 1]!.t >= 0.01) this.tick();
      if (hit) {
        const l = this.byAddress.get(emu.at)!, f = this.stepFrom;
        const brk = breaks && (emu.marks[emu.at]! & BREAK) !== 0;
        if (brk || !f || l.line !== f.line || l.file !== f.file || emu.at === f.pc) {
          emu.statement = emu.at;
          this.stepFrom = undefined;
          return brk ? "breakpoint" : "step";
        }
        skip = true;
      }
    }
    return undefined;
  }

  /** The next `run` stops where another line of the program's source begins. */
  beginStep(): void {
    const l = this.byAddress.get(this.emu.statement);
    this.stepFrom = { file: l?.file ?? "", line: l?.line ?? 0, pc: this.emu.statement };
  }
  endStep(): void {
    this.stepFrom = undefined;
  }

  /** Run to the start of setup(). */
  toSetup(): void {
    const w = this.job.setup === undefined ? -1 : this.emu.slot(this.job.setup);
    if (w < 0) return;
    const old = this.emu.marks[w]!;
    this.emu.marks[w] = old | BREAK;
    this.emu.runTo(this.emu.startWithin, BREAK, false);
    this.emu.marks[w] = old;
    this.emu.statement = this.byAddress.has(w) ? w : -1;
    this.reached = Math.max(this.reached, this.emu.cycles);
  }

  /** Whether it can change a voltage: not a servo's arm, nor its current where both ends of its supply are held. */
  private moves({ ref, input }: Input): boolean {
    if (input.kind === "serial") return false;
    if (input.kind !== "arm" && input.kind !== "draw") return true;
    const { parts, fixed } = this.job.net, p = parts.find((x) => x.ref === ref);
    return input.kind === "draw" && p?.kind === "servo" && !(p.p in fixed && p.n in fixed);
  }
  private apply(i: Input): void {
    if (i.input.kind === "serial") return this.emu.serialIn?.(i.input.value);
    this.emu.work(i.ref, i.input.kind, inputNumber(i.input));
  }

  /** What was turned or pressed at the very moment the run stands at: `run` stops before it, and it is part of the present. */
  private applyDue(): void {
    for (let i = this.inputs[this.next]; i && i.cycles <= this.emu.cycles; i = this.inputs[this.next]) {
      this.apply(i);
      this.next++;
    }
  }

  /** Turn or press something now. In the past, what was run after this moment is let go. */
  input(ref: string, input: LiveInput): boolean {
    if (input.kind === "serial") {
      if (!this.emu.serialIn || ref !== this.job.net.ref) return false;
    } else if (input.kind === "arm" || input.kind === "draw") {
      if (this.arms?.refs.includes(ref)) throw new Error(`${ref} turns an assembly in this run, which says where its arm is and what it draws: start the run without it to set them`);
      if (!this.emu.quick.servos.some((s) => s.ref === ref)) return false;
    } else if (isQuantity(input.kind)) {
      if (!this.emu.quick.senses(ref, input.kind)) return false;
    } else if (this.emu.quick.workables().find((w) => w.ref === ref)?.kind !== (input.kind === "position" ? "pot" : "button")) return false;
    this.applyDue();
    if (this.emu.cycles < this.reached) this.forget();
    const last = this.inputs[this.inputs.length - 1];
    // A knob dragged while paused: only where it ends counts.
    if (last && last.cycles === this.emu.cycles && last.ref === ref && last.input.kind === input.kind && input.kind !== "serial") last.input = input;
    else this.inputs.push({ cycles: this.emu.cycles, ref, input });
    this.apply(this.inputs[this.inputs.length - 1]!);
    this.next = this.inputs.length;
    return true;
  }

  private forget(): void {
    const c = this.emu.cycles, t = this.emu.quick.t;
    this.reached = c;
    this.snaps.forget(c);
    this.inputs = this.inputs.slice(0, this.next);
    while (this.chunks.length && this.chunks[this.chunks.length - 1]!.t[0]! > t) this.gone(this.chunks.pop()!);
    const k = this.chunks[this.chunks.length - 1];
    if (k) {
      while (k.n > 1 && k.t[k.n - 1]! > t) k.n--;
      this.looks -= bytesOfThin(k);
      delete k.thin;
      this.lastT = k.t[k.n - 1]!;
      for (let i = 0; i < this.W; i++) this.lastV[i] = k.v[(k.n - 1) * this.W + i]!;
    } else {
      // Every waveform up to here was let go for memory: they begin again now.
      this.keep(t, this.rowOf(t, this.emu.quick.v));
      this.lost = t;
    }
  }

  // ---- Back ----

  private snap(): void {
    this.snaps.push(this.save());
    // The last 30 s densely, older ones a second apart.
    if (this.snaps.list.length % 200 === 0) this.snaps.thin(this.emu.cycles - 30 * this.hz, 1);
  }
  /** Most that the kept states and the waveforms may take together from now on (bytes). */
  room(bytes: number): void {
    this.most = bytes;
    this.share();
  }
  /** What is kept, about (bytes). */
  get kept(): { states: number; waves: number; looks: number; inputs: number } {
    return { states: this.snaps.bytes, waves: this.waves, looks: this.looks, inputs: this.inputs.length * INPUT };
  }
  private gone(c: Chunk): void {
    this.waves -= bytesOfChunk(c);
    this.looks -= bytesOfThin(c);
  }
  /** The oldest waveforms go when they are over their part; the states have what is left. */
  private share(): void {
    while (this.waves > this.most * WAVES && this.chunks.length > 2) {
      this.gone(this.chunks.shift()!);
      this.lost = this.chunks[0]!.t[0]!;
    }
    this.snaps.room(Math.max(0, this.most - this.waves - this.looks - this.inputs.length * INPUT));
  }

  private restore(i: number): void {
    const s = this.snaps.list[i]!;
    this.emu.load(s);
    this.putBack(s.arms);
    this.next = this.inputs.findIndex((x) => x.cycles >= s.cycles);
    if (this.next < 0) this.next = this.inputs.length;
    this.edges = [];
    this.ticks = [];
    this.beat = -1;
    this.beforeT = this.emu.quick.t;
    this.beforeV.set(this.rowOf(this.beforeT, this.emu.quick.v));
    this.tick();
  }

  /** Go to a clock cycle already run; the earliest there still is, where that one was let go. */
  goTo(cycles: number): void {
    const { list, from } = this.snaps, c = Math.max(from, Math.min(cycles, this.reached));
    let i = list.length - 1;
    while (i > 0 && list[i]!.cycles > c - LEAD_S * this.hz) i--;
    this.endStep();
    this.restore(i);
    this.run(c, false, false);
    this.applyDue();
  }

  /** Back to where the line before this one began. False when there is none. */
  back(): boolean {
    const now = this.emu.cycles, begin = performance.now();
    const { emu } = this;
    for (let i = this.snaps.list.length - 1; i >= 0; i--) {
      if (this.snaps.list[i]!.cycles >= now) continue;
      if (performance.now() - begin > BACK_MS) {
        this.goTo(now);
        throw new Error("The line before this one ran too long ago to step back to: go back in time instead");
      }
      this.restore(i);
      let found = -1;
      while (emu.cycles < now) {
        this.stepFrom = { file: "", line: 0, pc: -1 };
        // The statement it stands on is a stop itself after a restore, never after a hit.
        if (this.run(now, false, found === emu.cycles) === "step" && emu.cycles < now) found = emu.cycles;
        else break;
      }
      this.endStep();
      if (found < 0) continue;
      this.goTo(found);
      emu.statement = emu.at;
      return true;
    }
    this.goTo(now);
    if (this.snaps.from) throw new Error(`The line before this one can't be gone back to. ${this.snaps.notes[0]}`);
    return false;
  }

  // ---- What is shown ----

  private mark(t: number): Mark {
    const q = this.emu.quick;
    return { t, int: q.int.slice(), intD: q.intD.slice(), intHigh: q.intHigh.slice(), intLow: q.intLow.slice(), up: this.emu.side.up.slice(), down: this.emu.side.down.slice(), motors: q.motors.map((x) => x.run?.charge ?? 0) };
  }
  private rise(pin: number): void {
    const t = this.emu.quick.t, last = this.edges[this.edges.length - 1];
    if (pin !== this.beat && last && t - last.t < 0.04) return;
    if (pin !== this.beat) this.edges = [];
    this.beat = pin;
    // Pins toggled very fast: a mark each millisecond is plenty.
    if (last && pin === this.beat && t - last.t < 1e-3) return;
    this.edges.push(this.mark(t));
    if (this.edges.length > 64) this.edges.shift();
  }
  private tick(): void {
    this.ticks.push(this.mark(this.emu.quick.t));
    if (this.ticks.length > 8) this.ticks.shift();
  }
  /** Two moments a frame apart to average between: whole periods of a switching pin where there is one. */
  private window(): [Mark, Mark] | undefined {
    const t = this.emu.quick.t, e = this.edges[this.edges.length - 1];
    if (e && t - e.t < 0.01) {
      const a = [...this.edges].reverse().find((m) => e.t - m.t >= FRAME) ?? this.edges[0]!;
      if (e.t - a.t > 1e-3) return [a, e];
    }
    const now = this.mark(t);
    const a = [...this.ticks].reverse().find((m) => t - m.t >= FRAME) ?? this.ticks[0];
    return a && t - a.t > 1e-6 ? [a, now] : undefined;
  }

  state(status: LiveState["status"], speed: number, stopped?: string): LiveState {
    const { emu, job } = this;
    const q = emu.quick, w = this.window();
    const over = w ? w[1].t - w[0].t : 0;
    const avg = (a: Float64Array, b: Float64Array, i: number, now: number) => (over ? (b[i]! - a[i]!) / over : now);
    const nets: LiveState["nets"] = {};
    q.nodes.forEach((n, i) => (nets[n] = round(avg(w?.[0].int ?? q.int, w?.[1].int ?? q.int, i, q.v[i]!))));
    const pins: LiveState["pins"] = {};
    const parts: Record<string, LivePart> = {};
    const hot: string[] = [], arms = this.arms?.state();
    job.net.pins.forEach((p, i) => {
      const mode = emu.pinMode(i), k = emu.wired.indexOf(i);
      const duty = k >= 0 && w ? (w[1].up[k]! - w[0].up[k]!) / over : undefined;
      pins[p.name] = { mode, volts: p.net ? nets[p.net]! : emu.pinLevel(i), ...(mode === "output" && duty !== undefined && duty > 1e-4 && duty < 1 - 1e-4 ? { duty: round(duty) } : {}) };
      if (k < 0 || !w) return;
      // While it is high, and while it is low, each over its own time: a short pulse can be too much for the pin even
      // where the average isn't, and what flows the other way the rest of the time is no part of it.
      const [from, to] = w;
      const during = (amps: "intHigh" | "intLow", time: "up" | "down") => {
        const on = to[time][k]! - from[time][k]!;
        return (to[amps][i]! - from[amps][i]!) / (on > 1e-4 * over ? on : over);
      };
      const amps = Math.max(during("intHigh", "up"), during("intLow", "down"));
      if (emu.pinLimit !== undefined && amps > emu.pinLimit) hot.push(`${p.name}: ${Math.round(amps * 1000)} mA, more than the ${emu.pinLimit * 1000} mA this pin is rated for`);
    });
    if (w && emu.strain) hot.push(...emu.strain(emu.wired.map((i) => (w[1].intHigh[i]! - w[0].intHigh[i]! - w[1].intLow[i]! + w[0].intLow[i]!) / over)));
    for (const p of job.net.analog ?? []) if (p.net) pins[p.name] = { mode: "input", volts: nets[p.net]! };
    q.diodes.forEach((d, i) => {
      const amps = avg(w?.[0].intD ?? q.intD, w?.[1].intD ?? q.intD, i, 0);
      parts[d.ref] = { amps: round(Math.max(0, amps)), ...(d.led ? { light: round(ledLight(amps)) } : {}) };
    });
    for (const x of q.workables()) parts[x.ref] = x.kind === "pot" ? { position: round(x.value) } : { pressed: x.value >= 0.5 };
    q.servos.forEach((x, i) => {
      const r = x.run, volts = q.v[x.p]! - q.v[x.n]!, amps = r.drawKnown ? q.servoAmps(i) : undefined, why = r.why(volts), known = r.known;
      parts[x.ref] = { servo: {
        ...(r.pulse === undefined ? {} : { pulse: round(r.pulse) }), ...(r.command === undefined ? {} : { command: round(r.command) }),
        ...(known ? { angle: round(r.angle(q.t)) } : {}), ...(amps === undefined ? {} : { amps: round(amps) }),
        held: r.held, ...(r.load === undefined ? {} : { load: round(r.load) }), ...(arms?.arms[x.ref] ? { arm: arms.arms[x.ref]! } : r.given.length ? { set: r.given } : {}), ...(why ? { why } : {}),
      } };
    });
    const drawn = new Map<number, number>();
    q.motors.forEach((x, i) => {
      if (!x.run) return void (parts[x.ref] = { motor: { why: x.why! } });
      const amps = w && over ? (w[1].motors[i]! - w[0].motors[i]!) / over : x.run.current;
      for (const n of [x.a, x.b]) drawn.set(n, (drawn.get(n) ?? 0) + Math.abs(amps));
      parts[x.ref] = { motor: { rpm: round(toRpm(x.run.speed)), turn: round((x.run.turn * 180) / Math.PI), amps: round(amps), ...(x.run.speed === 0 && Math.abs(amps) > 1e-3 ? { stands: true } : {}) } };
    });
    for (const x of q.drivers) {
      const s = driverSheet(x.part.model), why = !x.run.powered ? `its supply is under ${s.off} V, the most its sheet gives for switching off (a real one may go on a little lower)` : !x.run.awake ? "it sleeps: its sleep pin is low" : undefined;
      const over2 = s.bridges.filter((_, k) => x.bridges[k]!.out.some((n) => n >= 0 && (drawn.get(n) ?? 0) > s.most));
      const { vm, gnd } = x.part.pins as { vm: string; gnd: string }, volts = (q.volts(vm) ?? 0) - (q.volts(gnd) ?? 0), much = volts > s.supply[1] ? supplyTrouble(s, volts) : undefined;
      const warning = [much, over2.length ? `bridge ${over2.join(", ")}: more than ${s.most} A, where a real ${s.id} may switch itself off` : undefined].filter(Boolean).join("; ");
      parts[x.ref] = { driver: { does: Object.fromEntries(s.bridges.map((b, k) => [b, x.run.does(k)])), ...(why ? { why } : {}) }, ...(warning ? { warning } : {}) };
    }
    for (const x of q.sounds) parts[x.ref] = { sound: { hz: round(x.run.s.hz), tones: x.run.s.tones.map(({ t, hz }) => ({ t, hz: round(hz) })) } };
    for (const x of q.deviceLooks()) parts[x.ref] = { device: x.look };
    if (hot.length) parts[job.net.ref] = { warning: hot.join("; ") };
    const at = this.byAddress.get(emu.statement);
    const paused = status !== "playing";
    return {
      id: job.id, program: job.program, ref: job.net.ref, status, t: this.t, reached: this.reached / this.hz, speed: round(speed),
      ...(paused && at ? { at: { file: at.file, line: at.line, ...(at.fn ? { fn: at.fn } : {}) } } : {}),
      ...(paused && stopped ? { stopped } : {}),
      vars: paused ? job.vars.map((v) => ({ name: v.name, value: readVar(emu.memory, { ...v, address: v.address - emu.memoryFrom }) })) : [],
      pins, nets, parts, ...(arms ? { assemblies: arms.assemblies, events: arms.events } : {}), serial: emu.serialSince(200), ...(emu.serialIn ? { takesSerial: true as const } : {}), detail: [],
      notes: [...job.notes, ...(this.arms?.notes ?? []), ...job.net.notes, ...emu.noteList, ...this.snaps.notes, ...(this.lost ? [`Waveforms before ${(this.lost).toFixed(1)} s were let go to save memory.`] : [])],
    };
  }

  /** Which pins the program works in its first `seconds`, or in what it gets done of them in `ms` of real time: a loop() without a pause can be far slower than the chip itself. */
  probe(seconds: number, ms = PROBE_MS): { pin: string; uses: string[] }[] {
    const until = seconds * this.hz, stop = performance.now() + ms;
    while (this.emu.cycles < until && performance.now() < stop) this.run(Math.min(until, this.emu.cycles + 0.005 * this.hz), false, false);
    return [...this.emu.seen].map(([pin, uses]) => {
      const i = this.job.net.pins.findIndex((p) => p.name === pin);
      const w = this.emu.wired.indexOf(i);
      const up = w >= 0 ? this.emu.side.up[w]! : 0;
      return { pin, uses: [...uses, ...(w >= 0 && up > 0 && this.edges.length > 3 && this.beat === i ? ["switching"] : [])] };
    });
  }

  // ---- Waveforms ----

  private rowOf(t: number, v: Float64Array): Float64Array {
    const { row, N, emu } = this, { servos } = emu.quick;
    if (this.W === N) return v;
    row.set(v);
    const w = N + COLS * servos.length;
    this.warm.forEach((x, i) => { row[w + i] = x.feels(t); });
    this.watts.forEach((ref, i) => { row[w + this.warm.length + i] = emu.quick.heat!.watts(ref)!; });
    servos.forEach((x, i) => {
      row[N + COLS * i] = x.run.known ? x.run.angle(t) : NaN;
      row[N + COLS * i + 1] = x.run.command ?? NaN;
      row[N + COLS * i + 2] = (x.run.drawKnown ? x.run.amps(v[x.p]! - v[x.n]!) : undefined) ?? NaN;
      row[N + COLS * i + 3] = x.run.load ?? NaN;
    });
    emu.quick.motors.forEach((x, i) => {
      row[this.motorsAt + MOTOR_COLS * i] = x.run ? toRpm(x.run.speed) : NaN;
      row[this.motorsAt + MOTOR_COLS * i + 1] = x.run ? x.run.current : NaN;
    });
    return row;
  }
  private keep(t: number, v: Float64Array): void {
    let c = this.chunks[this.chunks.length - 1];
    if (!c || c.n === CHUNK) {
      c = { n: 0, t: new Float64Array(CHUNK), v: new Float32Array(CHUNK * this.W) };
      this.chunks.push(c);
      this.waves += bytesOfChunk(c);
      this.share();
    }
    c.t[c.n] = t;
    c.v.set(v, c.n * this.W);
    c.n++;
    this.lastT = t;
    this.lastV.set(v);
  }
  /** A solved moment: kept where something moved, with the moment before it, so an edge stays an edge. */
  private point(t: number, v: Float64Array): void {
    if (t > this.lastT) {
      let moved = t - this.lastT > 0.02;
      for (let i = 0; i < this.N && !moved; i++) moved = Math.abs(v[i]! - this.lastV[i]!) > SEEN;
      // A servo's: any change of its command or current, or an arm turned half a degree. Under load its current changes all
      // the time: then 1 mA, and 0.5 N·mm. NaN and a number differ too.
      const least = this.arms ? SEEN_ARMS : SEEN_SERVO;
      const servos = this.N + COLS * this.emu.quick.servos.length;
      for (let i = this.motorsAt; i < this.W && !moved; i++) moved = Math.abs(v[i]! - this.lastV[i]!) > SEEN_MOTOR[(i - this.motorsAt) % MOTOR_COLS]!;
      for (let i = servos; i < this.motorsAt && !moved; i++) moved = Math.abs(v[i]! - this.lastV[i]!) > (i < servos + this.warm.length ? SEEN_WARM : SEEN_WATTS);
      for (let i = this.N; i < servos && !moved; i++) moved = !Object.is(v[i], this.lastV[i]) && !(Math.abs(v[i]! - this.lastV[i]!) < least[(i - this.N) % COLS]!);
      if (moved) {
        if (this.beforeT > this.lastT) this.keep(this.beforeT, this.beforeV);
        this.keep(t, v);
      }
    }
    this.beforeT = t;
    this.beforeV.set(v);
  }

  /** Voltages at a moment already run. */
  private voltsAt(t: number): Float64Array {
    const out = new Float64Array(this.W);
    const c = [...this.chunks].reverse().find((x) => x.t[0]! <= t) ?? this.chunks[0]!;
    let lo = 0, hi = c.n - 1;
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1;
      if (c.t[m]! <= t) lo = m;
      else hi = m - 1;
    }
    const nextChunk = this.chunks[this.chunks.indexOf(c) + 1];
    const b = lo + 1 < c.n ? { t: c.t[lo + 1]!, at: (i: number) => c.v[(lo + 1) * this.W + i]! } : nextChunk ? { t: nextChunk.t[0]!, at: (i: number) => nextChunk.v[i]! } : undefined;
    const f = b && b.t > c.t[lo]! ? Math.min(1, Math.max(0, (t - c.t[lo]!) / (b.t - c.t[lo]!))) : 0;
    for (let i = 0; i < this.W; i++) {
      const y = c.v[lo * this.W + i]!;
      out[i] = b ? y + f * (b.at(i) - y) : y;
    }
    return out;
  }

  /** What a trace's name means: a net, a pin of the board ("D9"), or "I(D1)" for a diode's current. */
  private signal(name: string): { unit: LiveTrace["unit"]; /** The same for every spelling of one signal. */ key: string; /** Not a number at times: a servo's, before its first pulse. */ gaps?: true; of: (v: ArrayLike<number>, at: number) => number } | undefined {
    const q = this.emu.quick;
    const node = q.nodes.indexOf(name) >= 0 ? q.nodes.indexOf(name) : q.nodes.indexOf([...this.job.net.pins, ...(this.job.net.analog ?? [])].find((p) => p.name === name)?.net ?? "\0");
    if (node >= 0) return { unit: "V", key: `${node}`, of: (v, at) => v[at + node]! };
    const x = /^(angle|command|I|torque)\((.+)\)$/i.exec(name), k = x ? q.servos.findIndex((s) => s.ref === x[2]) : -1;
    if (k >= 0) {
      const what = x![1]!.toLowerCase() as "angle" | "command" | "i" | "torque", col = this.N + COLS * k + { angle: 0, command: 1, i: 2, torque: 3 }[what];
      return { unit: what === "i" ? "A" : what === "torque" ? "N·mm" : "deg", key: `${col}`, gaps: true, of: (v, at) => v[at + col]! };
    }
    const mo = /^(speed|I)\((.+)\)$/i.exec(name), mk = mo ? q.motors.findIndex((s) => s.ref === mo[2] && s.run) : -1;
    if (mk >= 0) {
      const speed = mo![1]!.toLowerCase() === "speed", col = this.motorsAt + MOTOR_COLS * mk + (speed ? 0 : 1);
      return { unit: speed ? "rpm" : "A", key: `${col}`, of: (v, at) => v[at + col]! };
    }
    const own = this.N + COLS * q.servos.length, h = /^(temperature|power)\((.+)\)$/i.exec(name), warm = h?.[1]!.toLowerCase() === "temperature";
    const w = h ? (warm ? this.warm.findIndex((x) => x.ref === h[2]) : this.watts.indexOf(h[2]!)) : -1;
    const wc = own + (warm ? 0 : this.warm.length) + w;
    if (w >= 0) return { unit: warm ? "°C" : "W", key: `${wc}`, gaps: true, of: (v, at) => v[at + wc]! };
    const sup = /^supply\((.+)\)$/i.exec(name), sv = sup && q.servos.find((s) => s.ref === sup[1]);
    if (sv) return { unit: "V", key: `supply ${sv.ref}`, of: (v, at) => v[at + sv.p]! - v[at + sv.n]! };
    const m = /^I\((.+)\)$/i.exec(name);
    const d = m ? q.diodes.findIndex((x) => x.ref === m[1]) : -1;
    if (d < 0) return undefined;
    const a = q.nodes.indexOf(q.diodes[d]!.a), b = q.nodes.indexOf(q.diodes[d]!.b);
    return { unit: "A", key: `diode ${d}`, of: (v, at) => q.diodeAmps(d, v[at + a]! - v[at + b]!) };
  }

  /** A full chunk's signal in blocks, so a wide view needn't go through every point each time. */
  private thin(c: Chunk, key: string, of: (v: ArrayLike<number>, at: number) => number): Thin {
    const old = c.thin?.get(key);
    if (old) return old;
    const m = Math.ceil(c.n / BLOCK), a = () => new Float64Array(m);
    const q: Thin = { lo: a(), hi: a(), tLo: a(), tHi: a(), first: a(), last: a(), area: a() };
    for (let b = 0; b < m; b++) {
      let before = 0;
      for (let i = b * BLOCK; i < Math.min(c.n, (b + 1) * BLOCK); i++) {
        const t = c.t[i]!, y = of(c.v, i * this.W);
        if (i === b * BLOCK) {
          q.first[b] = q.lo[b] = q.hi[b] = y;
          q.tLo[b] = q.tHi[b] = t;
        } else q.area[b]! += ((y + before) / 2) * (t - c.t[i - 1]!);
        if (y < q.lo[b]!) (q.lo[b] = y), (q.tLo[b] = t);
        if (y > q.hi[b]!) (q.hi[b] = y), (q.tHi[b] = t);
        q.last[b] = before = y;
      }
    }
    if (this.looks + THIN > this.most * LOOKS) {
      for (const x of this.chunks) delete x.thin;
      this.looks = 0;
    }
    (c.thin ??= new Map()).set(key, q);
    this.looks += THIN;
    return q;
  }

  traces(from: number, to: number, names: string[], points: number): LiveTrace[] {
    const end = Math.min(to, this.reached / this.hz), start = Math.max(0, from, this.lost);
    const signals = names.map((n) => {
      const s = this.signal(n);
      if (!s) throw new Error(`No signal ${n} in this run. There are: ${[...this.emu.quick.nodes, ...this.emu.quick.diodes.map((d) => `I(${d.ref})`), ...this.emu.quick.motors.flatMap((s) => (s.run ? [`speed(${s.ref})`, `I(${s.ref})`] : [])), ...this.emu.quick.servos.flatMap((s) => [`angle(${s.ref})`, `command(${s.ref})`, `I(${s.ref})`, ...(this.arms?.refs.includes(s.ref) ? [`torque(${s.ref})`, `supply(${s.ref})`] : [])]), ...this.warm.map((x) => `temperature(${x.ref})`), ...this.watts.map((ref) => `power(${ref})`)].join(", ")}`);
      return s;
    });
    const out: LiveTrace[] = names.map((name, i) => ({ name, unit: signals[i]!.unit, t: [], y: [] }));
    if (!(end > start)) return out;
    const put = (k: number, t: number, y: number) => {
      if (!Number.isFinite(y)) return; // a servo's, before its first pulse or with no figure given
      out[k]!.t.push(t);
      out[k]!.y.push(round(y));
    };
    const first = this.voltsAt(start), last = this.voltsAt(end);
    const used = this.chunks.filter((c) => c.t[c.n - 1]! >= start && c.t[0]! <= end);
    let n = 0;
    for (const c of used) {
      if (c.t[0]! > start && c.t[c.n - 1]! < end) n += c.n;
      else for (let j = 0; j < c.n; j++) if (c.t[j]! > start && c.t[j]! < end) n++;
    }
    const buckets = Math.max(1, Math.floor(points / 2)), wide = (end - start) / buckets;
    // What a switching pin is drawn as when thinned: its average over a few of its periods.
    const half = Math.max(wide, Math.min(FRAME, (end - start) / 20)) / 2;
    signals.forEach((s, k) => {
      const thinned = n > points, averaged = thinned && !s.gaps;
      // For the averages: moments, values, and the integral from the moment before (NaN: a straight line).
      const ts: number[] = [], ys: number[] = [], parts: number[] = [];
      const see = (t: number, y: number, part = NaN) => void (averaged && (ts.push(t), ys.push(y), parts.push(part)));
      const y0 = s.of(first, 0), y1 = s.of(last, 0);
      see(start, y0);
      put(k, start, y0);
      let bucket = -1, lo = 0, hi = 0, tLo = 0, tHi = 0;
      const flush = () => {
        if (bucket < 0) return;
        if (tLo === tHi) put(k, tLo, lo);
        else if (tLo < tHi) (put(k, tLo, lo), put(k, tHi, hi));
        else (put(k, tHi, hi), put(k, tLo, lo));
      };
      const point = (t: number, y: number) => {
        const b = Math.floor(((t - start) / (end - start)) * buckets);
        if (b !== bucket) {
          flush();
          bucket = b;
          lo = hi = y;
          tLo = tHi = t;
        } else {
          if (y < lo) (lo = y), (tLo = t);
          if (y > hi) (hi = y), (tHi = t);
        }
      };
      for (const c of used) for (let j = 0; j < c.n; j += BLOCK) {
        const e = Math.min(c.n, j + BLOCK) - 1;
        // A block much shorter than what one drawn point stands for: its lowest, highest and integral, worked out once and kept.
        if (averaged && c.n === CHUNK && c.t[j]! > start && c.t[e]! < end && c.t[e]! - c.t[j]! <= wide / 4) {
          const q = this.thin(c, s.key, s.of), b = j / BLOCK;
          see(c.t[j]!, q.first[b]!);
          see(c.t[e]!, q.last[b]!, q.area[b]!);
          if (q.tLo[b]! <= q.tHi[b]!) (point(q.tLo[b]!, q.lo[b]!), point(q.tHi[b]!, q.hi[b]!));
          else (point(q.tHi[b]!, q.hi[b]!), point(q.tLo[b]!, q.lo[b]!));
          continue;
        }
        for (let i = j; i <= e; i++) {
          const t = c.t[i]!;
          if (t <= start || t >= end) continue;
          const y = s.of(c.v, i * this.W);
          if (!Number.isFinite(y)) continue;
          see(t, y);
          if (thinned) point(t, y);
          else put(k, t, y);
        }
      }
      flush();
      see(end, y1);
      put(k, end, y1);
      if (averaged) {
        corners(out[k]!, ts, ys, half);
        out[k]!.mean = meansOf(ts, ys, out[k]!.t, half, parts).map(round);
      }
    });
    this.share(); // what was worked out is kept: the states have that much less
    return out;
  }

  /** What a replay of this run up to `t` needs, and the circuit it must find there. The run itself stays where it is. */
  startAt(t: number): LiveStart {
    if (!(t >= 0) || t > this.reached / this.hz) throw new Error(`${t} s hasn't been run yet (the run reached ${(this.reached / this.hz).toFixed(3)} s)`);
    if (t * this.hz < this.snaps.from) throw new Error(`${t} s can't be gone back to. ${this.snaps.notes[0]}`);
    const loaded = this.arms?.refs.find((ref) => this.moves({ cycles: 0, ref, input: { kind: "draw", value: 1 } }));
    if (loaded) throw new Error(`${loaded}'s current follows its arm's load all the time here, and full SPICE knows nothing of the arm: this stretch can't be simulated in detail`);
    const { emu } = this, q = emu.quick, arms = this.save().arms;
    const { next, stepFrom, edges, ticks, beat, beforeT } = this, beforeV = this.beforeV.slice();
    try {
      return emu.aside(() => {
        this.goTo(Math.round(t * this.hz));
        emu.catchUp();
        const moved = this.inputs.filter((i) => this.moves(i));
        return {
          cycles: emu.cycles, quickNet: this.job.net,
          works: this.inputs.slice(0, this.next).flatMap((i) => i.input.kind === "serial" ? [] : [[i.cycles, i.ref, i.input.kind, inputNumber(i.input)]]),
          nets: Object.fromEntries(q.nodes.map((n, i) => [n, q.v[i]!])),
          motors: Object.fromEntries(q.motors.flatMap((x) => (x.run ? [[x.ref, x.run.speed]] : []))),
          turned: Object.fromEntries(q.workables().map((w) => [w.ref, w.kind === "pot" ? { kind: "position", value: w.value } : { kind: "pressed", value: w.value >= 0.5 }])),
          changed: moved.map((i) => i.cycles / this.hz), what: moved.map(({ ref, input }) => (input.kind === "draw" ? `${ref}'s current was ${input.value === null ? "handed back" : "set"}` : `${ref} was ${input.kind === "position" ? "turned" : "worked"}`)), ...(this.job.delay ? { delay: this.job.delay } : {}),
        };
      });
    } finally {
      Object.assign(this, { next, stepFrom, edges, ticks, beat, beforeT });
      this.beforeV.set(beforeV);
      this.putBack(arms);
    }
  }

  /** The circuit at a moment already run, and what was turned or pressed after it. */
  at(t: number): LiveMoment {
    if (t < 0 || t > this.reached / this.hz) throw new Error(`${t} s hasn't been run yet (the run reached ${(this.reached / this.hz).toFixed(3)} s)`);
    const v = this.voltsAt(t), parts: LiveMoment["parts"] = {};
    for (const p of this.job.net.parts) if (p.kind === "pot") parts[p.ref] = { position: p.position };
    else if (p.kind === "button") parts[p.ref] = { pressed: p.pressed };
    for (const i of this.inputs) if (i.cycles / this.hz <= t) if (i.input.kind === "position") parts[i.ref] = { position: i.input.value };
    else if (i.input.kind === "pressed") parts[i.ref] = { pressed: i.input.value };
    return { t, nets: Object.fromEntries(this.emu.quick.nodes.map((n, i) => [n, v[i]!])), parts, inputs: this.inputs.filter((i) => i.cycles / this.hz > t).map((i) => ({ t: i.cycles / this.hz, ref: i.ref, input: i.input })) };
  }
}

const round = (x: number) => (x === 0 ? 0 : Number(x.toPrecision(6)));

/** A global's value from the chip's memory, by its declared type (avr-gcc: int and unsigned are 2 bytes, float and double 4). */
export function readVar(data: Uint8Array, v: LiveVar): string {
  const d = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const one = (a: number): string => {
    if (v.type === "bool") return data[a] ? "true" : "false";
    if (v.type === "char") return data[a]! >= 32 && data[a]! < 127 ? `'${String.fromCharCode(data[a]!)}'` : String(d.getInt8(a));
    if (v.type === "float") return String(Number(d.getFloat32(a, true).toPrecision(7)));
    if (v.type === "signed") return String(v.bytes === 1 ? d.getInt8(a) : v.bytes === 2 ? d.getInt16(a, true) : v.bytes === 4 ? d.getInt32(a, true) : "?");
    if (v.type === "unsigned") return String(v.bytes === 1 ? data[a] : v.bytes === 2 ? d.getUint16(a, true) : v.bytes === 4 ? d.getUint32(a, true) : "?");
    return `0x${[...data.subarray(a, a + v.bytes)].reverse().map((x) => x.toString(16).padStart(2, "0")).join("")}`;
  };
  if (v.count <= 1) return one(v.address);
  const shown = Math.min(v.count, 16);
  return `{${Array.from({ length: shown }, (_, i) => one(v.address + i * v.bytes)).join(", ")}${v.count > shown ? ", …" : ""}}`;
}
