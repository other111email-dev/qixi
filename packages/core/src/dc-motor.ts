/**
 * A brushed DC motor, with or without a gearbox (Qixi Q0150): the numbers a data sheet or a seller gives, the constants of
 * the equations that follow from them, and the same motor as SPICE text. The live run solves it in quick-motor.ts; both
 * have their numbers from `motorConstants` and nowhere else.
 *
 * No number is assumed for a blank one, but for the inertia (`START_S`), and that is said. Portable.
 *
 * SI units throughout: V, A, Ω, H, rad/s, N·m, kg·m², at the shaft that comes out.
 */

export const MOTOR_SOURCE = "Figures from";
export type MotorKey = "volts" | "speed" | "idle" | "stall" | "torque" | "gear" | "rotor" | "inertia" | "load" | "inductance";
export interface MotorFigure { key: MotorKey; /** The part's field. */ field: string; unit: string; form: string; needed: boolean; about: string }
export const MOTOR_FIGURES: readonly MotorFigure[] = [
  { key: "volts", field: "Rated voltage", unit: "V", form: "6 V", needed: true, about: "The voltage the next four are given at" },
  { key: "speed", field: "No-load speed", unit: "rpm", form: "270 rpm", needed: true, about: "Of the shaft that comes out, turning nothing" },
  { key: "idle", field: "No-load current", unit: "A", form: "40 mA", needed: true, about: "Turning nothing" },
  { key: "stall", field: "Stall current", unit: "A", form: "0.36 A", needed: true, about: "Held still" },
  { key: "torque", field: "Stall torque", unit: "N·m", form: "0.44 kg·cm", needed: true, about: "Of the shaft that comes out, held still; with its unit" },
  { key: "gear", field: "Gear ratio", unit: "", form: "50:1", needed: false, about: "Turns of the motor for one of the shaft" },
  { key: "rotor", field: "Rotor inertia", unit: "kg·m²", form: "0.5 g·cm²", needed: false, about: "Of the motor's own rotor, before the gears; blank: a start of about 0.05 s is assumed" },
  { key: "inertia", field: "Load inertia", unit: "kg·m²", form: "200 g·cm²", needed: false, about: "Of what the shaft turns; for a car: its mass times the wheel's radius squared, shared by its motors" },
  { key: "load", field: "Load torque", unit: "N·m", form: "5 N·mm", needed: false, about: "What holds the shaft back all the time" },
  { key: "inductance", field: "Inductance", unit: "H", form: "1 mH", needed: false, about: "Of the winding; blank: its current stops at once when it is let go" },
];

/** The figures given, in SI units, but for `gear`: turns of the motor for one of the shaft. `speed` in rad/s. */
export interface MotorData extends Partial<Record<MotorKey, number>> {
  /** By key: what stands in brackets behind a number ("theoretical", "±20 %"). */
  remarks?: Partial<Record<MotorKey, string>>;
  /** By key: where the number is from. */
  sources?: Partial<Record<MotorKey, string>>;
}

const RPM = Math.PI / 30;
export const toRpm = (w: number): number => w / RPM;
const SCALE: Record<string, number> = { "": 1, k: 1e3, m: 1e-3, u: 1e-6, "\u00b5": 1e-6, "\u03bc": 1e-6, n: 1e-9 };
const DOT = "[ \u00b7\u22c5\u2219.*-]?";
/** 1 kgf = 9.80665 N, 1 ozf = 0.45359237/16 kgf, 1 in = 25.4 mm. */
const KGF = 9.80665;
/** Units by key. Torque and inertia have no usual unit, so theirs has to be there. */
const plain = (sym: string): [RegExp, (m: RegExpExecArray) => number][] => [[new RegExp(`^([kmunµμ])?(?:${sym})?$`), (m) => SCALE[m[1] ?? ""]!]];
const by = (re: string, x: number): [RegExp, () => number] => [new RegExp(`^${re}$`, "i"), () => x];
const INERTIA = [by(`kg${DOT}m(²|\\^?2)`, 1), by(`g${DOT}cm(²|\\^?2)`, 1e-7), by(`g${DOT}mm(²|\\^?2)`, 1e-9), by(`kg${DOT}cm(²|\\^?2)`, 1e-4)];
const TORQUE: [RegExp, (m: RegExpExecArray) => number][] = [
  [new RegExp(`^([mu\u00b5\u03bc])?N${DOT}m$`), (m) => SCALE[m[1] ?? ""]!], [new RegExp(`^N${DOT}cm$`), () => 1e-2], [new RegExp(`^N${DOT}mm$`), () => 1e-3],
  by(`kgf?${DOT}cm`, KGF * 1e-2), by(`gf?${DOT}cm`, KGF * 1e-5), by(`ozf?${DOT}in`, (0.45359237 / 16) * KGF * 0.0254),
];
const UNITS: Record<Exclude<MotorKey, "gear">, [RegExp, (m: RegExpExecArray) => number][]> = {
  volts: plain("V"), idle: plain("A"), stall: plain("A"), inductance: plain("H"),
  speed: [by("(rpm|r/min|rev/min|/min|min-1)?", RPM), by("rad/s", 1)], torque: TORQUE, load: TORQUE, rotor: INERTIA, inertia: INERTIA,
};

/** No figure is longer than this, whoever typed it: what reads it takes more than twice as long for twice the text. */
const LONGEST = 200;
/** These may be nothing at all; the others have to be more. */
const MAY_BE_0: readonly MotorKey[] = ["load", "inertia", "rotor", "inductance"];
/** One figure as typed ("0.36 A (theoretical)") in SI; undefined when it can't be read or isn't allowed. */
export function readFigure(key: MotorKey, typed: string): { value: number; remark?: string } | undefined {
  const x = anyFigure(key, typed);
  return x && (x.value > 0 || (x.value === 0 && MAY_BE_0.includes(key))) ? x : undefined;
}
/** What is wrong with one that `readFigure` gives nothing for. */
export function figureTrouble(key: MotorKey, name: string, typed: string, form: string): string {
  const said = `${name} "${typed.trim().slice(0, 40)}"`;
  return anyFigure(key, typed) ? `${said} isn't allowed: it has to be ${MAY_BE_0.includes(key) ? "0 or more" : "more than 0"}` : `${said} can't be read: write it like ${form}`;
}
/** The same with nothing and less than nothing let through. */
function anyFigure(key: MotorKey, typed: string): { value: number; remark?: string } | undefined {
  if (typed.length > LONGEST) return undefined;
  const r = /^([^(]*?)\s*(?:\(([^()]*)\))?$/.exec(typed.trim());
  if (!r) return undefined;
  const remark = r[2]?.trim();
  const end = (value: number) => (Number.isFinite(value) ? { value, ...(remark ? { remark } : {}) } : undefined);
  if (key === "gear") {
    const g = /^(\d+(?:\.\d+)?)(?:\s*:\s*(\d+(?:\.\d+)?))?$/.exec(r[1]!);
    if (!g) return undefined;
    // "50:1" and "1:50" are the same gearbox to those who sell them.
    const [a, b] = [Number(g[1]), Number(g[2] ?? 1)];
    return a === 1 || b === 1 ? end(a * b) : undefined;
  }
  const m = /^([-+]?(?:\d+(?:\.\d*)?|\.\d+))(e[-+]?\d+)?\s*(.*)$/i.exec(r[1]!);
  if (!m) return undefined;
  for (const [re, by] of UNITS[key]) { const u = re.exec(m[3]!); if (u) return end(Number((Number(m[1]! + (m[2] ?? "")) * by(u)).toPrecision(12))); }
  return undefined;
}

/** "Stall current: measured by Ben; all else: the seller's page" by figure. A text that names none is for all of them. */
function sourcesOf(text: string | undefined, given: MotorKey[]): MotorData["sources"] {
  const t = text?.trim().slice(0, 600);
  if (!t) return {};
  const out: NonNullable<MotorData["sources"]> = {};
  let rest: string | undefined;
  for (const bit of t.split(/;\s*/)) {
    const m = /^([^:]+):\s+(.+)$/.exec(bit), names = m?.[1]!.split(/,\s*|\s+and\s+/).map((n) => MOTOR_FIGURES.find((f) => f.field.toLowerCase() === n.trim().toLowerCase())?.key);
    if (m && names!.every((k) => k !== undefined)) for (const k of names!) out[k!] = m[2]!;
    else rest = rest === undefined ? bit.replace(/^all else:\s+/i, "") : `${rest}; ${bit}`;
  }
  if (rest) for (const k of given) out[k] ??= rest;
  return out;
}

/** A motor's figures from its part's fields, and what is wrong with those that can't be used, in words. */
export function motorData(fields: Readonly<Record<string, string | undefined>>): { data: MotorData; wrong: string[] } {
  const data: MotorData = {}, wrong: string[] = [], remarks: NonNullable<MotorData["remarks"]> = {};
  for (const f of MOTOR_FIGURES) {
    const typed = fields[f.field]?.trim();
    if (!typed) continue;
    const x = readFigure(f.key, typed);
    if (!x) { wrong.push(figureTrouble(f.key, f.field, typed, f.form)); continue; }
    data[f.key] = x.value;
    if (x.remark) remarks[f.key] = x.remark;
  }
  const given = MOTOR_FIGURES.map((f) => f.key).filter((k) => data[k] !== undefined), sources = sourcesOf(fields[MOTOR_SOURCE], given)!;
  return { data: { ...data, ...(Object.keys(remarks).length ? { remarks } : {}), ...(Object.keys(sources).length ? { sources } : {}) }, wrong };
}

// ---------- What follows from them ----------

/** A choice, the same for every motor: how long (s) one without a given inertia takes for 63 % of its speed. */
export const START_S = 0.05;
/** A stall torque this much more than the other numbers allow is taken as their rounding. */
export const ROUNDING = 0.05;

export interface MotorConstants {
  /** Ω and H of the winding. */
  r: number; l: number;
  /** V for each rad/s of the shaft, and N·m for each A before the gears take their share. */
  k: number;
  /** The part of its torque the gears let through to a load. */
  share: number;
  /** What holds it back however it turns (N·m, on the motor's side of the gears' loss): its own friction, and the load over `share`. */
  hold: number;
  /** kg·m² at the shaft, all of it. */
  j: number;
  /** rad/s without load at the rated voltage. */
  free: number;
}
export const missingMotor = (d: MotorData): MotorFigure[] => MOTOR_FIGURES.filter((f) => f.needed && d[f.key] === undefined);

const n3 = (x: number) => `${Number(x.toPrecision(3))}`;
/** The motor of these figures, or in words why there is none. `over`: how much more torque than possible was taken as rounding. */
export function motorConstants(d: MotorData): { is: MotorConstants; over?: number } | { why: string } {
  const lacks = missingMotor(d);
  if (lacks.length) return { why: `${lacks.map((f) => f.field.toLowerCase()).join(", ")} ${lacks.length > 1 ? "aren't" : "isn't"} given` };
  const { volts, speed, idle, stall, torque } = d as Required<MotorData>;
  if (idle >= stall) return { why: `its numbers contradict each other: ${n3(idle)} A turning free is not less than the ${n3(stall)} A held still` };
  const r = volts / stall, k = (volts - r * idle) / speed, most = k * (stall - idle), share = torque / most;
  if (share > 1 + ROUNDING) return { why: `its numbers contradict each other: a stall torque of ${n3(torque)} N·m is ${share >= 2 ? `${n3(share)} times` : `${Math.round(100 * (share - 1))} % more than`} the most its voltage, speed and currents allow (${n3(most)} N·m), so it would give out more than it takes in. One of them is wrong, or holds at another voltage` };
  const n = Math.min(1, share), rotor = d.rotor !== undefined ? d.rotor * (d.gear ?? 1) ** 2 : (START_S * k * k) / r;
  return { is: { r, l: d.inductance ?? 0, k, share: n, hold: k * idle + (d.load ?? 0) / n, j: Math.max(rotor + (d.inertia ?? 0), 1e-15), free: speed }, ...(share > 1 ? { over: share - 1 } : {}) };
}

/** What is said of a motor before it runs. */
export function motorNotes(ref: string, d: MotorData, wrong: string[], ownModel = false): string[] {
  const out: string[] = [], c = motorConstants(d), fields = (ks: MotorKey[]) => ks.map((k) => MOTOR_FIGURES.find((f) => f.key === k)!.field.toLowerCase()).join(", ");
  if (wrong.length) out.push(`${ref}: ${wrong.join("; ")}.`);
  if ("why" in c) {
    out.push(`${ref} doesn't turn here: ${c.why}.${missingMotor(d).length ? " Give what its data sheet or seller says in the part's fields, and where it is from in \"Figures from\"." : ""}${ownModel ? " It has a SPICE model of its own, which the live run can't use." : ""}`);
    return out;
  }
  const given = MOTOR_FIGURES.map((f) => f.key).filter((k) => d[k] !== undefined);
  /** Those that say the same, together. */
  const alike = (of: Partial<Record<MotorKey, string>> | undefined, ks: MotorKey[]) => { const m = new Map<string, MotorKey[]>(); for (const k of ks) m.set(of?.[k] ?? "", [...(m.get(of?.[k] ?? "") ?? []), k]); return m; };
  for (const [s, ks] of alike(d.sources, given)) out.push(!s ? `${ref}: nobody said where its ${fields(ks)} ${ks.length > 1 ? "are" : "is"} from (field ${MOTOR_SOURCE}).` : ks.length === given.length ? `${ref}'s numbers are from: ${s}.` : `${ref}'s ${fields(ks)} from: ${s}.`);
  for (const [r, ks] of alike(d.remarks, Object.keys(d.remarks ?? {}) as MotorKey[])) out.push(`${ref}'s ${fields(ks)} ${ks.length > 1 ? "are" : "is"} given as: ${r}.`);
  if (c.over) out.push(`${ref}'s stall torque is ${n3(100 * c.over)} % more than its other numbers allow. That is taken as their rounding: it is calculated with the most they allow.`);
  if (d.rotor === undefined) out.push(`${ref}'s own inertia isn't given: it is taken to start in about ${START_S} s, a choice and no figure of this motor. So how fast it starts and stops isn't known; its steady speed and current don't depend on it.`);
  else if (d.gear === undefined) out.push(`${ref}'s gear ratio isn't given: its rotor inertia is taken as that of the shaft.`);
  if (d.load === undefined) out.push(`${ref} turns without a load: its field Load torque is blank.`);
  if (d.inductance === undefined) out.push(`${ref}'s inductance isn't given: its current stops at once when it is let go. With PWM that lets go in between, a real one's goes on a little, so its speed differs. PWM that brakes in between doesn't depend on it.`);
  if (ownModel) out.push(`${ref} has a SPICE model of its own, which the live run can't use: here it is calculated from its numbers.`);
  return out;
}

// ---------- In a schematic ----------

/** A motor symbol's own name: Motor, Motor_DC, DC_Motor, Gearmotor, and their styles. Not "Motor_Servo", "Motor_AC" or "Motor_Battery". One digit a round: with \d+ in a repeat a long number takes for ever. */
const MOTOR_SYMBOL = /^(?:(?:dc|gear)[_-]?)*motor(?:[_-]?(?:dc|alt|iec|ansi|us|\d))*$/i;
/** Fields nothing but a motor has; a capacitor has a rated voltage too. */
const MOTOR_ONLY = MOTOR_FIGURES.filter((f) => f.key === "speed" || f.key === "idle" || f.key === "stall" || f.key === "torque").map((f) => f.field);
type Fielded = { libId: string; fields: Readonly<Record<string, string | undefined>> };
/**
 * A brushed DC motor: its symbol is one (the generic cell's too), or its fields have all the numbers one is calculated from.
 * Its Value is free text and says nothing: an LED may be called "Motor on". Nor does a single figure: a resistor may have a
 * "Stall current" noted.
 */
export const isDcMotor = (sym: Fielded, pins = 2): boolean => {
  if (pins !== 2) return false;
  const name = sym.libId.split(":").pop()!;
  return (name.length <= 64 && MOTOR_SYMBOL.test(name)) || MOTOR_FIGURES.every((f) => !f.needed || !!sym.fields[f.field]?.trim());
};
/** Two pins and some figure only a motor has: taken for a motor that lacks numbers, only where nothing else models the part. */
export const maybeMotor = (sym: Fielded, pins: number): boolean => pins === 2 && MOTOR_ONLY.some((f) => !!sym.fields[f]?.trim());
/** A motor symbol's pin numbers, + and −: by name, else in order. */
export function motorPins(pins: readonly { number: string; name: string }[]): [string, string] | undefined {
  if (pins.length !== 2) return undefined;
  const plus = pins.find((p) => /^(\+|m?1|a|p|pos|red)$/i.test(p.name.trim())) ?? [...pins].sort((a, b) => (a.number < b.number ? -1 : 1))[0]!;
  return [plus.number, pins.find((p) => p !== plus)!.number];
}

// ---------- As SPICE ----------

/** The port of a motor's speed on its SPICE element. */
export const MOTOR_SPEED = "speed";
/** Friction changes its sign over this part of the no-load speed: ngspice needs a slope there, the live run doesn't. */
export const SOFT = 1e-3;
const e = (x: number) => x.toExponential(9);
/** A subcircuit `name p n rpm`; the last is a voltage of 1 V for each turn a minute, to be plotted. The speed is the voltage of a capacitor of the inertia's size, `v(<element>.x)`; `.ic` on it starts it. */
export function motorSubckt(name: string, c: MotorConstants): string {
  return [
    `.subckt ${name} p n rpm`,
    `* Qixi: brushed DC motor (Q0150), from its data sheet's numbers. v(x): speed of the shaft in rad/s`,
    `Vamps p a 0`,
    `Rw a ${c.l ? "b" : "c"} ${e(c.r)}`,
    ...(c.l ? [`Lw b c ${e(c.l)}`] : []),
    `Bemf c n V=${e(c.k)}*v(x)`,
    `Cj x 0 ${e(c.j)}`,
    `Bt 0 x I=${e(c.k)}*i(Vamps)-${e(c.hold)}*tanh(v(x)/${e(c.free * SOFT)})`,
    `Rx x 0 1e12`,
    `Brpm rpm 0 V=v(x)*${e(1 / RPM)}`,
    `.ends`,
  ].join("\n");
}
