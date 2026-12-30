/**
 * Motor drivers of two half bridges a motor (Qixi Q0150): what a data sheet says of one, cited; the logic of its inputs as
 * the live run follows it; and the same chip as SPICE text. One so far: another is another entry of `DRIVERS`. Portable.
 */

export interface DriverSheet {
  id: string;
  title: string;
  is: RegExp;
  source: string;
  /** Its bridges' letters. */
  bridges: readonly string[];
  /** Supply (V): the range its sheet recommends, and the most it stands. It switches off falling below `off`, and on again `again` above that. */
  supply: readonly [number, number]; stands: number; off: number; again: number;
  /** An input is low below the first and high from the second (V), and its resistance to ground (Ω). */
  input: readonly [number, number]; pull: number;
  sleep: readonly [number, number]; sleepPull: number;
  /** On-resistance to the supply and to ground (Ω). */
  up: number; down: number;
  /** The volts at its sense pin at which it limits the current. */
  trip: number;
  /** By how much of that a real one may be off. */
  tripOff: number;
  /** From here its own protection may switch it off (A): the least the sheet gives. */
  most: number;
  /** From asleep, or from too low a supply, until it drives (s): the most the sheet gives. */
  wake: number;
  notes: readonly string[];
}

/**
 * Texas Instruments, "DRV8833 Dual H-Bridge Motor Driver", SLVSAR1E, January 2011, revised July 2015, read as web pages on
 * 2026-12-28 (ti.com/document-viewer/DRV8833/datasheet), which have no page numbers: §6.1 VM at most 11.8 V; §6.3 VM 2.7 to 10.8 V; §6.5 "Electrical
 * characteristics" VUVLO falling 2.6 V (its only number, in the column of the most), 90 mV hysteresis, typical; VIL, VIH and RPD of nSLEEP and of the rest; RDS(ON) at VM = 5 V,
 * IO = 500 mA, TJ = 25 °C, typical; VTRIP 160, 200, 240 mV (least, typical, most); IOCP least. §7.3.4: up to 1 ms to wake (given for nSLEEP; taken for a supply that comes back too). §7.3.2 Table 1: 00 coast, 01 reverse, 10 forward, 11 brake.
 */
export const DRV8833: DriverSheet = {
  id: "DRV8833", title: "DRV8833, two motors", is: /(^|[^a-z0-9])DRV8833/i,
  source: "TI DRV8833 data sheet SLVSAR1E (July 2015), sections 6.1, 6.3, 6.5 and 7.3.2, read on ti.com 2026-12-28",
  bridges: ["A", "B"], supply: [2.7, 10.8], stands: 11.8, off: 2.6, again: 0.09,
  input: [0.7, 2], pull: 150e3, sleep: [0.5, 2.5], sleepPull: 500e3, up: 0.2, down: 0.16, trip: 0.2, tripOff: 0.2, most: 2, wake: 1e-3,
  notes: [
    "its transistors have their typical resistance at 5 V and 25 °C (0.2 and 0.16 ohm); warm ones have more, up to about 0.33 and 0.28 ohm at 85 °C",
    "while it limits the current that is held at its mean here: the real one switches, and takes less from its supply meanwhile",
    "warming up, its protection and the 2 mA it takes itself aren't followed; it takes 1 ms to wake, the most its sheet gives",
    "it is off here under 2.6 V at VM, the most its sheet gives for that: a real one may go on working a little lower",
    "the supplies it makes for itself (VINT, VCP) aren't calculated: a net on them shows 0 V, which a real one's doesn't",
  ],
};
export const DRIVERS: readonly DriverSheet[] = [DRV8833];
export const driverSheet = (id: string): DriverSheet => { const d = DRIVERS.find((x) => x.id === id); if (!d) throw new Error(`No motor driver "${id}"`); return d; };
export const driverOf = (libId: string, value = ""): DriverSheet | undefined => DRIVERS.find((d) => d.is.test(`${libId} ${value}`));

/** The field for a board that has its own sense resistors and no pins for them. */
export const DRIVER_LIMIT = "Current limit";

/** What each pin does, and the names it may have (capitals and digits only). `sense` is where a bridge's low side ends. */
const role = (names: string, sheet: DriverSheet): string | undefined => {
  if (/^(VM|VMM|VIN|VMOT|VCC)$/.test(names)) return "vm";
  if (/^(P?GND\d*|EP|PAD|VSS|THERMALPAD)$/.test(names)) return "gnd";
  if (/^(N?SLEEP|N?SLP|STBY|EEP)$/.test(names)) return "sleep";
  for (const [i, b] of sheet.bridges.entries()) {
    const m = new RegExp(`^(?:${b}(IN|OUT)([12])|(IN|OUT)([1-4]))$`).exec(names);
    if (m?.[1]) return `${b}${m[1].toLowerCase()}${m[2]}`;
    if (m?.[3] && Math.ceil(Number(m[4]) / 2) === i + 1) return `${b}${m[3].toLowerCase()}${2 - (Number(m[4]) % 2)}`;
    if (new RegExp(`^${b}I?SEN(SE)?$`).test(names)) return `${b}sense`;
  }
  return undefined;
};
/** Pin numbers by role; undefined when what it needs can't be told from the names. */
export function driverPins(sheet: DriverSheet, pins: readonly { number: string; name: string }[]): Record<string, string[]> | undefined {
  const out: Record<string, string[]> = {};
  for (const p of pins) {
    const r = role(p.name.toUpperCase().replace(/[^A-Z0-9]/g, ""), sheet);
    if (r) out[r] = [...(out[r] ?? []), p.number];
  }
  const whole = sheet.bridges.some((b) => ["in1", "in2", "out1", "out2"].every((x) => out[b + x]));
  return out["vm"] && out["gnd"] && whole ? out : undefined;
}

/** A driver of a schematic: the net of each role that is wired. */
export interface DriverPart {
  model: string;
  pins: Record<string, string>;
  /** Its symbol has a sleep pin, or sense pins: only then does one that isn't wired mean something. */
  has: { sleep: boolean; sense: boolean };
  /** The most a bridge lets through (A), by its letter. */
  limits: Record<string, number>;
}
/** The current limit of each bridge: the trip voltage over the resistance from its sense pin to ground, else the board's own. */
export function driverLimits(sheet: DriverSheet, pins: Record<string, string>, ohmsToGround: (net: string) => number | undefined, own?: number): Record<string, number> {
  return Object.fromEntries(sheet.bridges.flatMap((b) => {
    const net = pins[`${b}sense`], ohms = net === undefined || net === pins["gnd"] ? undefined : ohmsToGround(net), most = ohms ? sheet.trip / ohms : net === undefined ? own : undefined;
    return most === undefined ? [] : [[b, most] as const];
  }));
}

const amps = (x: number) => (x < 1 ? `${Math.round(1000 * x)} mA` : `${Number(x.toPrecision(3))} A`);
/** What is wrong with a supply of `v` volts, in words, or undefined. */
export function supplyTrouble(s: DriverSheet, v: number): string | undefined {
  const [low, high] = s.supply, range = `its sheet recommends ${low} to ${high} V`;
  // Three digits, or as many as it takes to be on the same side of the limits: never "11.8 V is over 11.8 V".
  let n = v;
  for (let digits = 3; digits < 15; digits++) { n = Number(v.toPrecision(digits)); if ([low, high, s.stands].every((x) => Math.sign(n - x) === Math.sign(v - x))) break; }
  if (v > s.stands) return `${n} V at its supply pin may damage a real one for good: ${range}, and ${s.stands} V is the absolute maximum. Here it goes on working`;
  if (v > high) return `${n} V at its supply pin is too much: ${range}, and ${s.stands} V is the absolute maximum. Here it goes on working`;
  return v < low ? `${n} V at its supply pin is too little: ${range}` : undefined;
}
/** `volts`: what its supply is, where that is known before the run. */
export function driverNotes(ref: string, p: DriverPart, volts?: number): string[] {
  const s = driverSheet(p.model), trouble = volts === undefined ? undefined : supplyTrouble(s, volts), used = s.bridges.filter((b) => p.pins[`${b}out1`] !== undefined || p.pins[`${b}out2`] !== undefined);
  return [
    ...(trouble ? [`${ref}: ${trouble}.`] : []),
    `${ref} (${s.id}): figures from ${s.source}.`,
    ...s.notes.map((n) => `${ref}: ${n}.`),
    ...(p.has.sleep && p.pins["sleep"] === undefined ? [`${ref}'s sleep pin isn't wired: its own resistor holds it low, so ${ref} sleeps and drives nothing. Wire it to a high level.`] : []),
    ...used.flatMap((b) => (p.has.sense && p.pins[`${b}sense`] === undefined ? [`${ref}'s ${b}ISEN pin isn't wired: its bridge ${b} has no way to ground. Wire it to ground, or through a resistor that sets the current limit.`] : p.limits[b] ? [`${ref} limits bridge ${b} to ${amps(p.limits[b])}${p.has.sense ? ` (typical; by its sheet a real one may be ${100 * s.tripOff} % lower or higher)` : ""}.`] : [])),
    ...(!p.has.sense && !Object.keys(p.limits).length ? [`${ref}'s current limit isn't given (field ${DRIVER_LIMIT}): none is calculated.`] : []),
  ];
}

// ---------- Its logic ----------

export type BridgeDoes = "coast" | "forward" | "reverse" | "brake";
/** Which of an output's transistors conducts: 1 up, −1 down, 0 none. */
export const SIDES: Record<BridgeDoes, readonly [number, number]> = { coast: [0, 0], forward: [1, -1], reverse: [-1, 1], brake: [-1, -1] };

/** Its state: awake, supplied, when it drives after both (s), and each input as last read, so it is kept between the two levels. */
const AWAKE = 0, FED = 1, READY = 2, INS = 3;
export class DriverLogic {
  readonly s: Float64Array;
  readonly sheet: DriverSheet;
  constructor(sheet: DriverSheet) { this.sheet = sheet; this.s = new Float64Array(INS + 2 * sheet.bridges.length); this.s[READY] = Infinity; }
  /** The volts of its pins against its ground at `t`. True when an output changes. */
  sees(t: number, vm: number, sleep: number | undefined, ins: (bridge: number, i: 0 | 1) => number): boolean {
    const { s, sheet } = this, was = this.sheet.bridges.map((_, i) => this.does(i));
    const read = (at: number, v: number, [lo, hi]: readonly [number, number]) => { s[at] = v >= hi ? 1 : v <= lo ? 0 : s[at]!; };
    if (sleep === undefined) s[AWAKE] = 1; else read(AWAKE, sleep, sheet.sleep);
    s[FED] = vm >= sheet.off + (s[FED] ? 0 : sheet.again) ? 1 : 0;
    if (!s[AWAKE] || !s[FED]) s[READY] = Infinity;
    // At the very beginning it has been on for long.
    else if (s[READY] === Infinity) s[READY] = t < sheet.wake / 100 ? -1 : t + sheet.wake;
    this.now = t;
    sheet.bridges.forEach((_, b) => { for (const i of [0, 1] as const) read(INS + 2 * b + i, ins(b, i), sheet.input); });
    return was.some((d, i) => d !== this.does(i));
  }
  /** The time of the last look: which side of READY it is on. */
  private now = 0;
  /** When it wakes by itself. */
  next(): number { const r = this.s[READY]!; return r > this.now ? r : Infinity; }
  happen(t: number): void { this.now = t; }
  save(): Float64Array { return Float64Array.of(...this.s, this.now); }
  load(s: Float64Array): void { this.s.set(s.subarray(0, this.s.length)); this.now = s[this.s.length]!; }
  get awake(): boolean { return this.s[AWAKE] === 1; }
  get powered(): boolean { return this.s[FED] === 1; }
  does(b: number): BridgeDoes {
    if (this.s[READY]! > this.now) return "coast";
    const a = this.s[INS + 2 * b]!, c = this.s[INS + 1 + 2 * b]!;
    return a ? (c ? "brake" : "forward") : c ? "reverse" : "coast";
  }
  words(b: number): string { return { coast: "lets go", forward: "forward", reverse: "reverse", brake: "brakes" }[this.does(b)]; }
}

// ---------- As SPICE ----------

const e = (x: number) => x.toExponential(6);
/** The diodes of the output transistors: the sheet doesn't give them. A plain silicon one, in both simulators. A choice. */
export const BODY = { is: 1e-14, n: 1, rs: 0.1 };
export const driverPorts = (s: DriverSheet): string[] => ["vm", "gnd", "sleep", ...s.bridges.flatMap((b) => ["in1", "in2", "out1", "out2", "sense"].map((x) => b + x))];
/** `.subckt name <driverPorts>`. A port called gnd is node 0 to ngspice (batch 43 l3), so it is `com` inside. */
export function driverSubckt(name: string, p: DriverPart): string {
  const s = driverSheet(p.model), port = (x: string) => (x === "gnd" ? "com" : x), out: string[] = [];
  // Read with its two levels, as the live run does: a switch with hysteresis onto 1 V.
  const reads = (pin: string, to: string, model: string, pull: number) => out.push(`Rp${pin} ${pin} com ${e(pull)}`, `S${pin} one ${to} ${pin} com ${model}`, `Rd${pin} ${to} 0 10k`, `Cd${pin} ${to} 0 1p`);
  reads("sleep", "awake", "slp", s.sleepPull);
  for (const b of s.bridges) for (const i of ["1", "2"]) reads(`${b}in${i}`, `${b}h${i}`, "log", s.pull);
  for (const b of s.bridges) for (const [i, other] of [["1", "2"], ["2", "1"]]) {
    const on = `v(${b}on${i})`, low = `v(${b}lo${i})`, limit = p.limits[b], drop = `v(${b}out${i},${b}sense)`, x = `${b}${i}`;
    // Table 1: up when only its own input is high, down when the other one is.
    out.push(
      `Bon${x} ${b}on${i} 0 V=v(go)*v(${b}h${i})*(1-v(${b}h${other}))`,
      `Blo${x} ${b}lo${i} 0 V=v(go)*v(${b}h${other})`,
      `Bup${x} vm ${b}out${i} I=${on}*v(vm,${b}out${i})*${e(1 / s.up)}`,
      `Bdn${x} ${b}out${i} ${b}sense I=${low}*${limit ? `((1-v(${b}h${i}))*min(${drop}*${e(1 / s.down)},${e(limit)})+v(${b}h${i})*${drop}*${e(1 / s.down)})` : `${drop}*${e(1 / s.down)}`}`,
      `Dup${x} ${b}out${i} vm body`, `Ddn${x} ${b}sense ${b}out${i} body`,
    );
  }
  return [
    `.subckt ${name} ${driverPorts(s).map(port).join(" ")}`, `* Qixi: ${s.title} (Q0150). ${s.source}`,
    "Vone one 0 1", ...out, `Sfed one fed vm com uvlo`, "Rfed fed 0 10k", "Cfed fed 0 1p",
    // Off at once, on after the waking time: a capacitor that is emptied by a switch and fills to a half in that time.
    "Bboth both 0 V=v(awake)*v(fed)", `Rwake both ready 1k`, `Cwake ready 0 ${e(s.wake / 1e3 / Math.LN2)}`, "Soff ready 0 one both half",
    "Sgo one go ready 0 half", "Rgo go 0 10k", "Cgo go 0 1p", ".model half sw(vt=0.5 vh=0 ron=1 roff=1e9)",
    `.model log sw(vt=${e((s.input[0] + s.input[1]) / 2)} vh=${e((s.input[1] - s.input[0]) / 2)} ron=1 roff=1e9)`,
    `.model slp sw(vt=${e((s.sleep[0] + s.sleep[1]) / 2)} vh=${e((s.sleep[1] - s.sleep[0]) / 2)} ron=1 roff=1e9)`,
    `.model uvlo sw(vt=${e(s.off + s.again / 2)} vh=${e(s.again / 2)} ron=1 roff=1e9)`,
    `.model body d(is=${e(BODY.is)} n=${BODY.n} rs=${BODY.rs})`, ".ends",
  ].join("\n");
}
