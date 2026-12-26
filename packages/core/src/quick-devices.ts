/**
 * Sensors (and displays, quick-lcd.ts) in the quick circuit of a live run (D0539): what each does on its pins, by its data
 * sheet, cited at its figures. What a sheet doesn't say and had to be chosen is marked "choice" here and said in its notes.
 *
 * A sensor doesn't know where what it senses comes from: it has a `Signal` (sources.ts) for each quantity, or a value that
 * a person or another simulation set while it runs.
 *
 * The circuit calls `point` for every solved step (volts against the part's own ground) and `happen` at the moment `next`
 * names, and holds the pins as `drives` says. All of a device's state is in `s`, so a run can go back. Portable.
 */
import { defaultSignal, SENSED, type QuantityKind, quantityText, type SenseSpec, type Signal, signalAt, signalMoves } from "./sources.ts";
import type { DeviceLook, LiveSense } from "./live-run.ts";
import { LCD_1602 } from "./quick-lcd.ts";
import { OLED_SSD1306 } from "./quick-oled.ts";
import { LCD_1602_I2C, LCD_1602_I2C_3F } from "./quick-lcd-i2c.ts";

/** A pin held at a voltage above another of its pins, by index in the model's `roles`. As good as without resistance: no sheet here gives one. */
export interface Drive { pin: number; to: number; volts: number }

export interface QuickDevice {
  readonly s: Float64Array;
  /** When it does something by itself (s); Infinity: not until its pins do. */
  next(): number;
  /** That moment has come. True when its drives changed. */
  happen(t: number): boolean;
  /** A solved step: volts of its pins at both ends, in the order of `roles`, against its ground. True when its drives changed. */
  point(t0: number, a: Float64Array, t1: number, b: Float64Array): boolean;
  drives(): readonly Drive[];
  /** Set by hand or by another simulation; NaN gives it back to its source. True when its drives may have changed. */
  set?(kind: QuantityKind, value: number, t: number): boolean;
  /** Its source has moved by itself, not along its curve (quick-heat.ts). True when its drives changed. */
  sourced?(t: number): boolean;
  /** What it senses now, by index in the model's `senses`. */
  feels?(i: number, t: number): number;
  look(t: number, v: Float64Array): DeviceLook;
}

export interface DevicePin { number: string; name: string }
export interface DeviceModel {
  id: string;
  title: string;
  kind: "sensor" | "display";
  /** Its symbol's or value's name. */
  is: RegExp;
  /** What each pin does, and the names a symbol may give it (letters and digits only, capitals). The ground is `gnd`. */
  roles: { role: string; names: RegExp; /** It works without this one wired. */ optional?: true }[];
  /** Pin numbers by role where the symbol has no names (a plain connector), by how many pins it has, in the order of `roles`. */
  byNumber?: Record<number, string[]>;
  senses: SenseSpec[];
  notes: string[];
  /** `wired`: the roles that are on a net. */
  make(signals: Signal[], wired: ReadonlySet<string>): QuickDevice;
}

/** When a straight line from `a` to `b` is at `level`. */
export const crossing = (t0: number, a: number, t1: number, b: number, level: number) => (a === b ? t1 : t0 + ((level - a) / (b - a)) * (t1 - t0));

const GND = { role: "gnd", names: /^(GND|VSS|VNEG|NEG|MINUS)$/ } as const;

/** What a sensor senses now: set by someone, else by its source. The set ones are the first numbers of `s`. */
abstract class Sensor {
  readonly s: Float64Array;
  protected readonly signals: Signal[];
  protected readonly specs: SenseSpec[];
  constructor(size: number, specs: SenseSpec[], signals: Signal[]) {
    this.s = new Float64Array(specs.length + size);
    this.s.fill(NaN, 0, specs.length);
    this.specs = specs;
    this.signals = signals;
  }
  protected sensed(i: number, t: number): number {
    return Number.isNaN(this.s[i]!) ? signalAt(this.signals[i]!, t) : this.s[i]!;
  }
  feels(i: number, t: number): number { return this.sensed(i, t); }
  set(kind: QuantityKind, value: number, _t: number): boolean {
    const i = this.specs.findIndex((x) => x.kind === kind);
    if (i >= 0) this.s[i] = value;
    return i >= 0;
  }
  protected senses(t: number): LiveSense[] {
    return this.specs.map((x, i) => {
      const g = this.signals[i]!, value = this.sensed(i, t);
      return { kind: x.kind, unit: SENSED[x.kind].unit, value, text: quantityText(x.kind, value), from: g.from, quantity: g.id, title: g.title, ...(g.slider ? { slider: g.slider } : {}), ...(Number.isNaN(this.s[i]!) ? {} : { set: true as const }) };
    });
  }
}

// ---------- TMP35, TMP36, TMP37 ----------

/**
 * Analog Devices, "Low Voltage Temperature Sensors TMP35/TMP36/TMP37", Rev. C, 2002, Table on p. 2 and "Functional
 * description": volts at 25 °C and per °C, the specified range.
 */
const TMP = {
  35: { at25: 0.25, per: 0.01, from: 10, to: 125 },
  36: { at25: 0.75, per: 0.01, from: -40, to: 125 },
  37: { at25: 0.5, per: 0.02, from: 5, to: 100 },
} as const;
/** Same page: supply 2.7 V to 5.5 V; output voltage range 100 mV to 2000 mV; shutdown input low at 400 mV. */
const TMP_SUPPLY = [2.7, 5.5] as const, TMP_OUT = [0.1, 2] as const, TMP_SHUT = 0.4;

class Tmp extends Sensor implements QuickDevice {
  // s: [set °C, running?, output (V), when it moves next]
  private readonly f: (typeof TMP)[keyof typeof TMP];
  /** An open shutdown pin floats at 0 V here, which isn't "pulled low"; the sheet says to tie it to the supply. */
  private readonly shut: boolean;
  constructor(f: (typeof TMP)[keyof typeof TMP], specs: SenseSpec[], signals: Signal[], shut: boolean) {
    super(3, specs, signals);
    this.f = f;
    this.shut = shut;
    this.s[3] = Infinity;
  }
  private out(t: number): boolean {
    const { s, f } = this, was = s[2]!, on = s[1] === 1;
    s[2] = Math.min(TMP_OUT[1], Math.max(TMP_OUT[0], f.at25 + f.per * (this.sensed(0, t) - 25)));
    s[3] = on && Number.isNaN(s[0]!) ? signalMoves(this.signals[0]!, t, 0.001 / f.per) : Infinity;
    return on && s[2] !== was;
  }
  next() { return this.s[3]!; }
  happen(t: number) { return this.out(t); }
  /** Its output again once that moves by a tenth of a millivolt, so a slow warming doesn't have the circuit solved anew all the time. */
  sourced(t: number) { return this.s[1] === 1 && Number.isNaN(this.s[0]!) && Math.abs(this.f.at25 + this.f.per * (this.sensed(0, t) - 25) - this.s[2]!) > 1e-4 && this.out(t); }
  override set(kind: QuantityKind, value: number, t: number) { return super.set(kind, value, t) && this.out(t); }
  point(_t0: number, _a: Float64Array, t1: number, b: Float64Array): boolean {
    const was = this.s[1]!, off = this.wrong(b) !== undefined;
    this.s[1] = off ? 0 : 1;
    if (this.s[1] === was) return false;
    this.out(t1);
    return true;
  }
  private wrong(v: Float64Array): string | undefined {
    const supply = v[1]!;
    if (supply < TMP_SUPPLY[0]) return supply < 0.1 ? "It has no supply." : `It has ${supply.toFixed(1)} V and works from ${TMP_SUPPLY[0]} V up (data sheet).`;
    if (this.shut && v[3]! < TMP_SHUT) return "Its SHUTDOWN pin is low, so it is off.";
    return undefined;
  }
  drives(): Drive[] { return this.s[1] === 1 ? [{ pin: 0, to: 2, volts: this.s[2]! }] : []; }
  look(t: number, v: Float64Array): DeviceLook {
    const c = this.sensed(0, t), { from, to } = this.f, off = this.wrong(v);
    const why = off ?? (v[1]! > TMP_SUPPLY[1] ? `It has ${v[1]!.toFixed(1)} V, more than the ${TMP_SUPPLY[1]} V it is made for.`
      : c < from || c > to ? `Its data sheet promises nothing at ${quantityText("temperature", c)}: it is specified from ${from} to ${to} °C.` : undefined);
    return { senses: this.senses(t), ...(why ? { why } : {}), ...(off ? {} : { does: `gives ${Math.round(this.s[2]! * 1000)} mV` }) };
  }
}

const tmp = (n: keyof typeof TMP): DeviceModel => {
  const f = TMP[n], senses: SenseSpec[] = [{ kind: "temperature", from: f.from, to: f.to, start: 25 }];
  return {
    id: `TMP${n}`, title: `TMP${n} temperature sensor`, kind: "sensor", is: new RegExp(`(^|[^A-Z0-9])TMP${n}(?!\\d)`, "i"),
    roles: [{ role: "out", names: /^V?OUT$/ }, { role: "supply", names: /^(VS|VCC|VDD|VPOS|POS|S)$/ }, { ...GND }, { role: "shutdown", names: /^(SHUTDOWN|SHDN|SD)$/, optional: true }],
    // The TO-92 package from below, p. 1: 1 is +Vs, 2 the output, 3 ground.
    byNumber: { 3: ["2", "1", "3"] },
    senses,
    notes: ["Its output is exact here: a real one may be 1 to 3 °C off (data sheet, p. 2). It follows the temperature at once, and warms itself by nothing."],
    make: (signals, wired) => new Tmp(f, senses, signals, wired.has("shutdown")),
  };
};

// ---------- HC-SR04 ----------

/**
 * Elecfreaks, "Ultrasonic Ranging Module HC-SR04": 5 V; 2 cm to 4 m; a trigger of at least 10 µs at TTL level; then eight
 * cycles of 40 kHz "and raise its echo"; range = high time × 340 m/s / 2; a cycle over 60 ms suggested.
 */
const SR = { width: 10e-6, burst: 8 / 40e3, speed: 340e3 /* mm/s */, from: 20, to: 4000, cycle: 60e-3 };
/** The usual TTL levels; the sheet says only "TTL". Choice. */
const TTL = [0.8, 2] as const;
/** The least supply it answers at: choice, the usual 10 % under the 5 V the sheet asks for. */
const SR_SUPPLY = 4.5;

const SR_DOES = { idle: 0, burst: 1, echo: 2 } as const;
class Sr04 extends Sensor implements QuickDevice {
  // s: [set mm, trigger high since (NaN: low), doing, until, the last trigger's start, said: 0 nothing 1 too short 2 out of range 3 too soon, short trigger's width, distance measured]
  constructor(specs: SenseSpec[], signals: Signal[]) {
    super(7, specs, signals);
    this.s[1] = NaN;
    this.s[3] = Infinity;
    this.s[4] = NaN;
  }
  next() { return this.s[3]!; }
  happen(t: number): boolean {
    const { s } = this;
    if (s[2] === SR_DOES.burst) {
      s[2] = SR_DOES.echo;
      s[3] = t + (2 * s[7]!) / SR.speed;
    } else {
      s[2] = SR_DOES.idle;
      s[3] = Infinity;
    }
    return true;
  }
  point(t0: number, a: Float64Array, t1: number, b: Float64Array): boolean {
    const { s } = this, busy = s[2] !== SR_DOES.idle;
    if (b[0]! < SR_SUPPLY) {
      s[1] = NaN;
      s[2] = SR_DOES.idle;
      s[3] = Infinity;
      return busy;
    }
    if (Number.isNaN(s[1]!)) {
      if (b[1]! >= TTL[1]) s[1] = a[1]! >= TTL[1] ? t0 : crossing(t0, a[1]!, t1, b[1]!, TTL[1]);
    } else if (b[1]! <= TTL[0]) {
      // The sheet doesn't say which edge starts it: the falling one, once the pulse was long enough. Choice.
      const at = crossing(t0, a[1]!, t1, b[1]!, TTL[0]), width = at - s[1]!;
      s[1] = NaN;
      if (busy) return false;
      s[6] = width;
      if (width < SR.width - 1e-7) {
        s[5] = 1;
        return false;
      }
      const d = this.sensed(0, at);
      s[5] = d < SR.from || d > SR.to ? 2 : at - s[4]! < SR.cycle ? 3 : 0;
      s[4] = at;
      s[7] = d;
      if (s[5] === 2) return false;
      s[2] = SR_DOES.burst;
      s[3] = at + SR.burst;
    }
    return false;
  }
  drives(): Drive[] { return this.s[2] === SR_DOES.echo ? [{ pin: 2, to: 0, volts: 0 }] : [{ pin: 2, to: 3, volts: 0 }]; }
  look(t: number, v: Float64Array): DeviceLook {
    const { s } = this;
    const why = v[0]! < SR_SUPPLY ? (v[0]! < 0.1 ? "It has no supply." : `It has ${v[0]!.toFixed(1)} V and works on 5 V (data sheet).`)
      : s[5] === 1 ? `Its trigger pulse was ${(s[6]! * 1e6).toFixed(1)} µs, and it needs at least 10 µs (data sheet).`
      : s[5] === 2 ? `${quantityText("distance", s[7]!)} is outside its 2 cm to 4 m, so its echo stays low here. The data sheet doesn't say what it does then.`
      : s[5] === 3 ? "It is asked more often than every 60 ms, which its data sheet advises against: a real one can hear the echo before." : undefined;
    return { senses: this.senses(t), ...(why ? { why } : {}), ...(Number.isNaN(s[4]!) || s[5] === 2 ? {} : { does: `last echo ${((2 * s[7]!) / SR.speed * 1e6).toFixed(0)} µs` }) };
  }
}
const srSenses: SenseSpec[] = [{ kind: "distance", from: SR.from, to: SR.to, start: 200 }];
const HC_SR04: DeviceModel = {
  id: "HC-SR04", title: "HC-SR04 distance sensor", kind: "sensor", is: /(^|[^A-Z0-9])HC-?SR04(?!\d)/i,
  roles: [{ role: "supply", names: /^(VCC|VDD|5V|VPOS|POS)$/ }, { role: "trig", names: /^TRIG(GER)?$/ }, { role: "echo", names: /^ECHO$/ }, { ...GND }],
  byNumber: { 4: ["1", "2", "3", "4"] },
  senses: srSenses,
  notes: ["It hears one flat obstacle straight ahead, at 340 m/s as its data sheet counts. Its 15° beam, soft or slanted things and the air's temperature aren't simulated."],
  make: (signals) => new Sr04(srSenses, signals),
};

// ---------- DHT22 ----------

/**
 * Aosong, "Digital-output relative humidity & temperature sensor/module DHT22" (also AM2302), sections 4, 6 and 7. The host
 * pulls the line low for at least 1 ms and lets go; after 20 to 40 µs the sensor pulls it low for 80 µs, lets it go for
 * 80 µs, then 40 bits: 50 µs low, then high for 26 to 28 µs (0) or 70 µs (1). Humidity × 10, temperature × 10 with its sign
 * in the top bit, and the sum's last 8 bits. Nothing in the first second after power; at least 2 s from one reading to the next.
 */
const DHT = { ask: 1e-3, wait: 30e-6, ready: 80e-6, gap: 50e-6, zero: 27e-6, one: 70e-6, warm: 1, every: 2, supply: 3.3, most: 6 };
const SEGMENTS = 2 + 80 + 1;
class Dht22 extends Sensor implements QuickDevice {
  // s: [set °C, set %RH, on since (NaN: off), line low since (NaN: high), segment (−2: idle, −1: about to answer), until, last reading at, its RH word, its T word, said: 0, 1 too soon after power, 2 asked within 2 s, 3 asked too shortly, how short]
  constructor(specs: SenseSpec[], signals: Signal[]) {
    super(9, specs, signals);
    this.s[2] = this.s[3] = this.s[6] = NaN;
    this.s[4] = -2;
    this.s[5] = Infinity;
  }
  private bit(i: number): number {
    const { s } = this, h = s[7]!, c = s[8]!;
    const sum = ((h >> 8) + (h & 255) + (c >> 8) + (c & 255)) & 255;
    return i < 16 ? (h >> (15 - i)) & 1 : i < 32 ? (c >> (31 - i)) & 1 : (sum >> (39 - i)) & 1;
  }
  private length(k: number): number {
    return k < 2 ? DHT.ready : k % 2 === 0 ? DHT.gap : this.bit((k - 3) / 2) ? DHT.one : DHT.zero;
  }
  next() { return this.s[5]!; }
  happen(t: number): boolean {
    const { s } = this, k = ++s[4]!;
    if (k >= SEGMENTS) {
      s[4] = -2;
      s[5] = Infinity;
    } else s[5] = t + this.length(k);
    return true;
  }
  point(t0: number, a: Float64Array, t1: number, b: Float64Array): boolean {
    const { s } = this, busy = s[4]! >= 0;
    if (b[0]! < DHT.supply - 0.01) {
      s[2] = s[3] = NaN;
      s[4] = -2;
      s[5] = Infinity;
      return busy;
    }
    if (Number.isNaN(s[2]!)) s[2] = t0;
    if (s[4]! > -2) return false;
    const half = b[0]! / 2; // the sheet gives no levels: half the supply. Choice.
    if (Number.isNaN(s[3]!)) {
      if (b[1]! < half) s[3] = a[1]! < half ? t0 : crossing(t0, a[1]!, t1, b[1]!, half);
    } else if (b[1]! >= half) {
      const at = crossing(t0, a[1]!, t1, b[1]!, half), low = at - s[3]!;
      s[3] = NaN;
      s[10] = low;
      if (low < DHT.ask - 1e-7) {
        s[9] = 3;
        return false;
      }
      if (at - s[2]! < DHT.warm) {
        s[9] = 1;
        return false;
      }
      const soon = at - s[6]! < DHT.every;
      s[9] = soon ? 2 : 0;
      if (!soon) {
        const c = Math.round(Math.min(80, Math.max(-40, this.sensed(0, at))) * 10), h = Math.round(Math.min(100, Math.max(0, this.sensed(1, at))) * 10);
        s[6] = at;
        s[7] = h;
        s[8] = c < 0 ? 0x8000 | -c : c;
      }
      s[4] = -1;
      s[5] = at + DHT.wait;
    }
    return false;
  }
  drives(): Drive[] { return this.s[4]! >= 0 && this.s[4]! % 2 === 0 ? [{ pin: 1, to: 2, volts: 0 }] : []; }
  look(t: number, v: Float64Array): DeviceLook {
    const { s } = this, read = !Number.isNaN(s[6]!), c = ((s[8]! & 0x7fff) / 10) * (s[8]! & 0x8000 ? -1 : 1);
    const why = v[0]! < DHT.supply - 0.01 ? (v[0]! < 0.1 ? "It has no supply." : `It has ${v[0]!.toFixed(1)} V and works from ${DHT.supply} V up (data sheet).`)
      : v[0]! > DHT.most ? `It has ${v[0]!.toFixed(1)} V, more than the ${DHT.most} V it is made for.`
      : t - s[3]! > 0.05 ? "Its data line stays low, so it can't answer: something has to pull it up, a resistor to its supply or the pin's own pull-up."
      : s[9] === 1 ? "It was asked in its first second after power, when it doesn't answer yet (data sheet)."
      : s[9] === 2 ? "It was asked again within 2 s, so it gave its last reading once more."
      : s[9] === 3 ? `The line was pulled low for ${(s[10]! * 1e6).toFixed(0)} µs, and it answers from 1 ms up (data sheet).` : undefined;
    return { senses: this.senses(t), ...(why ? { why } : {}), ...(read ? { does: `last answered ${c.toFixed(1)} °C, ${(s[7]! / 10).toFixed(1)} %` } : {}) };
  }
}
const dhtSenses: SenseSpec[] = [{ kind: "temperature", from: -40, to: 80, start: 25 }, { kind: "humidity", from: 0, to: 100, start: 50 }];
const DHT22: DeviceModel = {
  id: "DHT22", title: "DHT22 temperature and humidity sensor", kind: "sensor", is: /(^|[^A-Z0-9])(DHT22|AM2302)(?!\d)/i,
  roles: [{ role: "supply", names: /^(VDD|VCC|V|VPOS|POS)$/ }, { role: "data", names: /^(SDA|DATA|OUT|DQ|IO)$/ }, { ...GND }],
  byNumber: { 4: ["1", "2", "4"] },
  senses: dhtSenses,
  notes: ["It answers exactly here, in steps of 0.1: a real one may be 0.5 °C and 2 to 5 % off (data sheet). It follows at once, where a real one takes seconds."],
  make: (signals) => new Dht22(dhtSenses, signals),
};

// ---------- Which part is which ----------

export const DEVICES: readonly DeviceModel[] = [tmp(35), tmp(36), tmp(37), HC_SR04, DHT22, LCD_1602_I2C_3F, LCD_1602_I2C, LCD_1602, OLED_SSD1306];
export const deviceModel = (id: string): DeviceModel => DEVICES.find((x) => x.id === id)!;

/** KiCad's own names of the plain parts: a resistor valued "DHT22 pull-up" stays a resistor. */
const PLAIN = /^(R|C|CP|L|D|LED)(_|$)/i;
/** The model for a part, by its symbol's or value's name; the wired-up view goes by the same. Its pins have to fit too (`devicePins`). */
export const deviceOf = (libId: string, value = ""): DeviceModel | undefined => PLAIN.test(libId.split(":").pop() ?? "") ? undefined : DEVICES.find((x) => x.is.test(value)) ?? DEVICES.find((x) => x.is.test(libId));

/** Its symbol's pin numbers by role; undefined when they can't be told. A role can be on several pins. */
export function devicePins(m: DeviceModel, pins: readonly DevicePin[]): Record<string, string[]> | undefined {
  // "V+" and "V-" are two pins: their signs are letters here.
  const plain = (s: string) => s.toUpperCase().replace(/\+$/, "POS").replace(/[-−]$/, "NEG").replace(/[^A-Z0-9]/g, "");
  const named = Object.fromEntries(m.roles.map((r) => [r.role, pins.filter((p) => r.names.test(plain(p.name)) || r.names.test(p.name)).map((p) => p.number)]));
  if (m.roles.every((r) => r.optional || named[r.role]!.length)) return named;
  const byNumber = m.byNumber?.[pins.length];
  // Only where the symbol says nothing about its pins; names that don't fit mean it is something else.
  if (!byNumber || !pins.every((p) => /^(PIN)?\d*$/.test(plain(p.name)))) return undefined;
  return Object.fromEntries(m.roles.map((r, i) => [r.role, byNumber[i] ? [byNumber[i]] : []]));
}

/** The signals a device runs on: those given, and a slider of its own for the rest. */
export const signalsFor = (ref: string, m: DeviceModel, given: Partial<Record<QuantityKind, Signal>> | undefined): Signal[] => m.senses.map((x) => given?.[x.kind] ?? defaultSignal(ref, x));
