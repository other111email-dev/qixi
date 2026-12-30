/**
 * A hobby servo in the quick circuit (D0532): the width of each pulse on its signal pin, as the solved circuit has it, the
 * angle that pulse asks for, and an arm that goes there no faster than the data sheet says.
 *
 * Every figure of a servo is the person's or a named data sheet's (`servoData`): none is assumed. Without them the pulse
 * is measured and shown, and the arm stays where it is.
 *
 * No load, no torque, no overshoot: the arm turns at the sheet's no-load speed. Another simulation that knows the load
 * (Niulang's motion) can set the arm's real angle and the current it draws; see `arm` and `draw`, and servo-load.ts for
 * the one that moves with the run. Portable.
 */
export const SERVO_PARAMS = "Zhinu.Sim.Params";
/** Which data sheet the figures are from, in words. */
export const SERVO_SOURCE = "Zhinu.Sim.Source";

export interface ServoData {
  /** Pulse widths (s) and the angles (deg) they mean; between and beyond them it is a straight line. */
  pulse?: [number, number];
  angle?: [number, number];
  /** Widths it answers to (s): on others it lets go. */
  accept?: [number, number];
  /** Its end stops (deg). */
  limits?: [number, number];
  /** Seconds for 60°, by supply voltage, rising. */
  speed?: [volts: number, seconds: number][];
  /** The supply it works on (V). */
  supply?: [number, number];
  /** Current (A) at rest and turning, without load. */
  rest?: number;
  moving?: number;
  /** The torque (N·m) and the current (A) at which it stalls, by supply voltage, rising. */
  torque?: [volts: number, newtonMetres: number][];
  stall?: [volts: number, amps: number][];
  /** A pulse this much (s) wider or narrower than the one it stands at doesn't move it. Only an arm with a load has it (servo-load.ts). */
  dead?: number;
  /** Where the arm stands before the first pulse (deg). A real one stands where it was left. */
  start?: number;
  source?: string;
}

/** What each figure is, by its key: of one number, or of the two in `4.8:0.23`. */
const S = "s", DEG = "deg", V = "V", A = "A";
const KIND: Record<string, [string, string?]> = { pulse: [S], accept: [S], dead: [S], angle: [DEG], limits: [DEG], start: [DEG], supply: [V], rest: [A], moving: [A], speed: [V, "speed"], torque: [V, "torque"], stall: [V, A] };
const SCALE: Record<string, number> = { p: 1e-12, n: 1e-9, u: 1e-6, "\u00b5": 1e-6, "\u03bc": 1e-6, m: 1e-3 };
const DOT = "[\u00b7\u22c5\u2219.*-]?";
/** N·m of each unit of torque data sheets use. 1 kgf = 9.80665 N, 1 lb = 0.45359237 kg = 16 oz, 1 in = 25.4 mm. */
const TORQUE: [RegExp, number][] = [
  [new RegExp(`^(N${DOT}m)?$`), 1], [new RegExp(`^mN${DOT}m$`), 1e-3], [new RegExp(`^N${DOT}cm$`), 1e-2], [new RegExp(`^N${DOT}mm$`), 1e-3],
  [new RegExp(`^kgf?${DOT}cm$`, "i"), 0.0980665], [new RegExp(`^ozf?${DOT}in$`, "i"), (0.45359237 / 16) * 9.80665 * 0.0254],
];
/** One number with its unit or a prefix (900u, 6mA, 1.5kg·cm); NaN for any other letters, so that no unit is taken for another. Prefixes are lower case: 0.8N is no nano. */
function figure(text: string, kind: string): number {
  const m = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)(.*)$/i.exec(text.trim());
  if (!m) return NaN;
  const rest = m[2]!, by = kind === "torque" ? TORQUE.find(([r]) => r.test(rest))?.[1]
    : kind === DEG ? (/^(\u00b0|deg)?$/i.test(rest) ? 1 : undefined)
    : ((x) => x && (x[1] ? SCALE[x[1]] : 1))((kind === V ? /^(m)?[vV]?$/ : kind === A ? /^([pnu\u00b5\u03bcm])?[aA]?$/ : kind === "speed" ? /^(m)?(?:s|sec)?(?:\/60(?:\u00b0|deg))?$/ : /^([pnu\u00b5\u03bcm])?(?:s|sec)?$/).exec(rest));
  return by === undefined || by === null ? NaN : Number((Number(m[1]) * by).toPrecision(12));
}

/** A field's figures, one by one. A word without "=" belongs to the figure before it: "torque=6:1.5 kg·cm" is one, and can't be read. */
export const figureWords = (field: string | undefined): string[] =>
  (field ?? "").trim().split(/\s+/).filter(Boolean).reduce<string[]>((out, x) => (x.includes("=") || !out.length ? [...out, x] : [...out.slice(0, -1), `${out.at(-1)!} ${x}`]), []);
/** Some torques of a list have a unit and some none: which one those are in would be a guess. */
const mixed = (word: string) => new Set(word.slice(word.indexOf("=") + 1).split(",").map((x) => /[^\d.eE+-]/.test(x.split(":")[1] ?? ""))).size > 1;

/** `pulse=620u:2420u angle=0:180 accept=500u:2530u limits=-10:190 speed=4.8:0.23,6:0.19 supply=4:6 rest=20m moving=100m torque=4.8:0.127,6:0.147 stall=4.8:0.7,6:0.8` */
export function servoData(fields: Readonly<Record<string, string | undefined>>): { data: ServoData; wrong: string[] } {
  const data: ServoData = {}, wrong: string[] = [];
  for (const word of figureWords(fields[SERVO_PARAMS])) {
    const at = word.indexOf("="), key = word.slice(0, at), kind = KIND[key], n = word.slice(at + 1).split(",").map((x) => x.split(":").map((y, i) => (kind ? figure(y, kind[i] ?? kind[0]) : NaN)));
    const pair = n.length === 1 && n[0]!.length === 2 && n[0]!.every(Number.isFinite) && n[0]![0]! < n[0]![1]! ? (n[0] as [number, number]) : undefined;
    const one = n.length === 1 && n[0]!.length === 1 && Number.isFinite(n[0]![0]) ? n[0]![0]! : undefined;
    if ((key === "pulse" || key === "accept" || key === "supply") && pair && pair[0] >= 0) data[key] = pair;
    else if ((key === "angle" || key === "limits") && pair) data[key] = pair;
    else if ((key === "speed" || key === "torque" || key === "stall") && !(key === "torque" && mixed(word)) && n.every((x) => x.length === 2 && x.every((y) => y > 0 && Number.isFinite(y)))) data[key] = (n as [number, number][]).sort((a, b) => a[0] - b[0]);
    else if ((key === "rest" || key === "moving" || key === "dead") && one !== undefined && one >= 0) data[key] = one;
    else if (key === "start" && one !== undefined) data.start = one;
    else wrong.push(word);
  }
  const source = fields[SERVO_SOURCE]?.trim();
  if (source) data.source = source.slice(0, 300);
  return { data, wrong };
}

/** Everything one servo is at a moment, as numbers, so it is copied and put back whole. NaN: none. */
const K = 14;
const RISE = 0, PULSE = 1, LAST = 2, CMD = 3, A0 = 4, T0 = 5, RATE = 6, TO = 7, DRAW = 8, ARM = 9, HELD = 10, KNOWN = 11, LOAD = 12, FELL = 13;
/** The usual time from pulse to pulse. A pin high for as long as this makes no pulses. */
const PERIOD_S = 0.02;
/** This long without a pulse and it lets go: two and a half of the usual periods (a choice; data sheets only say it needs them). */
export const SERVO_LOST_S = 2.5 * PERIOD_S;
/** A correction smaller than this isn't counted as turning, for the current (a choice: interrupts make a program's pulses vary by some µs, which is about as much). */
const SMALL_DEG = 1;
/** Below this the current falls to nothing with the voltage, so that a missing supply isn't pulled below ground. */
const LOW_V = 1;

/** Where the arm is drawn, and its first turn reckoned from, before any pulse: as said, else half way. See `known`. */
export const servoStart = (d: ServoData): number => d.start ?? (d.angle ? (d.angle[0] + d.angle[1]) / 2 : 0);

export class QuickServo {
  readonly s = new Float64Array(K);
  readonly data: ServoData;
  constructor(data: ServoData) {
    this.data = data;
    this.s.fill(NaN);
    this.s[A0] = this.s[TO] = servoStart(data);
    this.s[T0] = this.s[RATE] = this.s[HELD] = 0;
    this.s[KNOWN] = data.start === undefined ? 0 : 1;
  }

  /** Width of the last pulse (s). */
  get pulse(): number | undefined {
    return some(this.s[PULSE]!);
  }
  /** The angle the last pulse asks for (deg). */
  get command(): number | undefined {
    return some(this.s[CMD]!);
  }
  /** Pulses come, and it follows them. */
  get held(): boolean {
    return this.s[HELD] === 1;
  }
  /** Its own drive's angle: what the arm would do without load. */
  private own(t: number): number {
    const { s } = this, r = s[RATE]!, to = s[TO]!;
    if (r === 0) return s[A0]!;
    const a = s[A0]! + r * (t - s[T0]!);
    return r > 0 ? Math.min(a, to) : Math.max(a, to);
  }
  /** The arm (deg): where another simulation says it is, else by its own drive. */
  angle(t: number): number {
    return some(this.s[ARM]!) ?? this.own(t);
  }
  /** Someone knows where the arm is: it was given, or it has followed a pulse. Until then `angle` is only where it is drawn. */
  get known(): boolean {
    return this.s[KNOWN] === 1;
  }
  /** What another simulation has set. */
  get given(): ("arm" | "draw")[] {
    return [...(Number.isNaN(this.s[ARM]!) ? [] : ["arm" as const]), ...(Number.isNaN(this.s[DRAW]!) ? [] : ["draw" as const])];
  }
  /** Where its own electronics want the arm: the last pulse's angle within its end stops, and that pulse's end. Nothing when limp. */
  get target(): { angle: number; at: number } | undefined {
    return this.held ? { angle: this.s[TO]!, at: this.s[LAST]! } : undefined;
  }
  /** What its arm asks of it (N·mm, + the way its angle rises), when something moves the arm with the run (servo-load.ts). */
  get load(): number | undefined {
    return some(this.s[LOAD]!);
  }
  set load(torque: number | undefined) {
    this.s[LOAD] = torque ?? NaN;
  }
  /** The supply (V) at which it let go, being too low; until it follows a pulse again. */
  get fell(): number | undefined {
    return some(this.s[FELL]!);
  }
  /** What it draws is known: not while its arm has a load and nobody can say what that takes. */
  get drawKnown(): boolean {
    return Number.isNaN(this.s[LOAD]!) || !Number.isNaN(this.s[DRAW]!);
  }
  get turning(): boolean {
    return this.s[RATE] !== 0;
  }
  /** Current from + to − at `v` volts; undefined when nobody gave one. */
  amps(v: number): number | undefined {
    const a = some(this.s[DRAW]!) ?? (this.turning && Math.abs(this.s[TO]! - this.s[A0]!) > SMALL_DEG ? this.data.moving : this.data.rest);
    return a === undefined ? undefined : a * Math.min(1, Math.max(0, v / LOW_V));
  }
  /** di/dv of `amps`. */
  slope(v: number): number {
    return v > 0 && v < LOW_V ? this.amps(LOW_V)! / LOW_V : 0;
  }

  /** Another simulation sets the current it draws (A) or the arm's real angle (deg); NaN gives it back. `volts`: its supply now. */
  set(what: "draw" | "arm", value: number, t: number, volts: number): void {
    if (what === "arm" && Number.isNaN(value) && !Number.isNaN(this.s[ARM]!)) {
      // Its own drive goes on from where the arm was left: to where it is asked at the sheet's speed, or limp, not at all.
      const to = this.s[TO]!;
      this.rest(this.s[ARM]!, t);
      if (this.held) this.aim(t, to, this.rate(volts));
      else this.s[TO] = this.s[ARM]!;
    } else if (what === "arm" && !Number.isNaN(value)) this.s[KNOWN] = 1;
    this.s[what === "draw" ? DRAW : ARM] = value;
  }

  // ---- Time ----

  /** The next moment something happens by itself: it arrives, or it has waited too long for a pulse. */
  next(): number {
    const { s } = this;
    return Math.min(s[RATE] === 0 ? Infinity : s[T0]! + (s[TO]! - s[A0]!) / s[RATE]!, s[HELD] === 1 ? s[LAST]! + SERVO_LOST_S : Infinity);
  }
  happen(t: number): void {
    const { s } = this;
    if (s[HELD] === 1 && s[LAST]! + SERVO_LOST_S <= t) this.letGo(t);
    else this.rest(s[TO]!, t);
  }
  private rest(angle: number, t: number): void {
    this.s[A0] = angle;
    this.s[T0] = t;
    this.s[RATE] = 0;
  }
  private letGo(t: number): void {
    const a = this.own(t);
    this.rest(a, t);
    this.s[TO] = a;
    this.s[HELD] = 0;
  }
  /** The sheet's speed at this supply (deg/s); 0: not given, it is there at once. */
  private rate(volts: number): number {
    return this.data.speed ? 60 / between(this.data.speed, volts) : 0;
  }
  private aim(t: number, to: number, degPerS: number): void {
    const a = this.own(t);
    this.s[TO] = to;
    if (degPerS === 0 || Math.abs(to - a) < 1e-9) return this.rest(to, t);
    this.s[A0] = a;
    this.s[T0] = t;
    this.s[RATE] = Math.sign(to - a) * degPerS;
  }

  /** Whether it has the supply its data sheet asks for (without one: any at all). */
  powered(v: number): boolean {
    return v >= (this.data.supply?.[0] ?? LOW_V);
  }

  /** One solved step: the signal and the supply, both against its − pin, before and after. A pulse is high above half the supply. */
  point(t0: number, sig0: number, sup0: number, t1: number, sig1: number, sup1: number): void {
    const { s } = this;
    if (!this.powered(sup1)) {
      s[RISE] = NaN;
      if (s[HELD] === 1) {
        s[FELL] = sup1;
        this.letGo(t1);
      }
      return;
    }
    const a = sig0 - sup0 / 2, b = sig1 - sup1 / 2;
    if (a < 0 === b < 0) return;
    const t = t0 + (t1 - t0) * (a / (a - b));
    if (b >= 0) s[RISE] = t;
    else if (!Number.isNaN(s[RISE]!)) {
      this.took(t - s[RISE]!, t, sup1);
      s[RISE] = NaN;
    }
  }
  private get bounded(): boolean {
    return !!this.data.accept || !!this.data.limits;
  }
  private refuses(width: number): boolean {
    const { accept } = this.data;
    return width >= PERIOD_S || (!!accept && (width < accept[0] || width > accept[1]));
  }
  private took(width: number, t: number, volts: number): void {
    const { s, data: d } = this;
    s[PULSE] = width;
    s[LAST] = t;
    if (this.refuses(width)) {
      s[CMD] = NaN;
      if (s[HELD] === 1) this.letGo(t);
      return;
    }
    if (!d.pulse || !d.angle) return;
    // The line goes on past the two given points only as far as a data sheet says: up to `accept` or `limits`.
    const w = this.bounded ? width : Math.min(d.pulse[1], Math.max(d.pulse[0], width));
    const asked = d.angle[0] + ((w - d.pulse[0]) / (d.pulse[1] - d.pulse[0])) * (d.angle[1] - d.angle[0]);
    s[CMD] = asked;
    s[FELL] = NaN;
    s[HELD] = s[KNOWN] = 1;
    this.aim(t, d.limits ? Math.min(d.limits[1], Math.max(d.limits[0], asked)) : asked, this.rate(volts));
  }

  /** Why the arm stands still or isn't where it is asked to be, in words; nothing when all is well. */
  why(v: number): string | undefined {
    const { data: d } = this;
    if (!this.powered(v)) return d.supply ? `${v.toFixed(1)} V between its + and − pins: its data sheet asks for ${d.supply[0]} to ${d.supply[1]} V, so it doesn't move` : "nothing between its + and − pins: it doesn't move";
    if (d.supply && v > d.supply[1] + 0.05) return `${v.toFixed(1)} V between its + and − pins: more than the ${d.supply[1]} V its data sheet allows`;
    if (this.fell !== undefined) return `${fellWords(this.fell, d)}: it let go, until its next pulse`;
    if (this.pulse === undefined) return this.known ? "no pulse on its signal pin yet" : "no pulse on its signal pin yet, so where its arm stands isn't known";
    if (this.pulse >= PERIOD_S) return `its signal pin was high for ${Math.round(this.pulse * 1e3)} ms: that is no servo pulse, so it isn't followed`;
    if (d.accept && (this.pulse < d.accept[0] || this.pulse > d.accept[1])) return `a pulse of ${us(this.pulse)} is outside the ${us(d.accept[0])} to ${us(d.accept[1])} it answers to: it lets go`;
    if (!d.pulse || !d.angle) return "which angle a pulse means isn't given: the arm isn't turned";
    if (!this.held) return "no more pulses: it lets go and stays where it is";
    if (!this.bounded && (this.pulse < d.pulse[0] - 1e-6 || this.pulse > d.pulse[1] + 1e-6)) return `a pulse of ${us(this.pulse)} is outside the ${us(d.pulse[0])} to ${us(d.pulse[1])} its figures cover: its arm is drawn at the end of its range`;
    const c = this.command!;
    if (d.limits && (c < d.limits[0] || c > d.limits[1])) return `asked for ${Math.round(c)}°: it stands at its end stop`;
    return undefined;
  }
}

/** A supply that fell too low, in words. */
export const fellWords = (volts: number, d: ServoData): string => `its supply fell to ${Math.floor(100 * volts + 1e-6) / 100} V, below the ${d.supply?.[0] ?? LOW_V} V ${d.supply ? "its data sheet asks for" : "taken as none"}`;

const some = (x: number): number | undefined => (Number.isNaN(x) ? undefined : x);
const us = (s: number) => `${Math.round(s * 1e6)} µs`;
/** On the line between the two nearest points of a table; the nearest one's value outside it. */
export function between(table: [number, number][], x: number): number {
  const i = table.findIndex((p) => p[0] >= x);
  if (i === 0) return table[0]![1];
  if (i < 0) return table[table.length - 1]![1];
  const [a, b] = [table[i - 1]!, table[i]!];
  return a[1] + ((x - a[0]) / (b[0] - a[0])) * (b[1] - a[1]);
}

/** What isn't known about it, for the run's notes. */
export function servoNotes(ref: string, d: ServoData, wrong: string[], loaded = false): string[] {
  const out: string[] = [];
  if (wrong.length) out.push(`${ref}: "${wrong.join(" ")}" in ${SERVO_PARAMS} can't be read.`);
  if (!d.pulse || !d.angle) out.push(`${ref}: which angle a pulse means isn't given, so its arm stays still and only the pulse is shown. Put its data sheet's figures in the part's field ${SERVO_PARAMS}, for example pulse=<from>u:<to>u angle=<from>:<to>, and the sheet's name in ${SERVO_SOURCE}.`);
  else {
    out.push(d.source ? `${ref}'s figures are from: ${d.source}.` : `${ref}'s figures have no source: nobody said which data sheet they are from (field ${SERVO_SOURCE}).`);
    if (!d.speed) out.push(`${ref}'s speed isn't given: its arm is drawn at the angle asked for at once.`);
    else if (!loaded) out.push(`${ref}'s arm turns at its speed without load.`);
    if (d.start === undefined && !loaded) out.push(`Where ${ref}'s arm stands before its first pulse isn't known${d.speed ? ": its first turn is reckoned from half way" : ""}.`);
  }
  if (loaded) return out;
  if (d.rest === undefined || d.moving === undefined) out.push(`${ref}'s supply current isn't given${d.rest === undefined && d.moving === undefined ? ": it draws none here" : " in full"}.`);
  else out.push(`${ref} draws its current without load; a loaded or stalled servo draws more.`);
  return out;
}
