/**
 * An Arduino's servo that turns the arm of an assembly in the same live run (Q0066): what is stored, a servo's figures
 * under load, and what the run and whatever moves the arm say to each other. The arm itself is Niulang's
 * (niulang-core servo-arms.ts), so this file knows no assembly. Portable.
 *
 * **One run**: the arm is moved inside the live run, a millisecond of the arm after each millisecond of the program and
 * circuit. So there is one clock; pausing, stepping, going back and stopping are the run's own.
 *
 * **Under load** a servo's motor is taken as a plain direct current motor: what it can give falls in a straight line from
 * its stall torque standing still to nothing at its speed without load, and its current rises in a straight line with the
 * torque, up to its stall current at its stall torque. Both ends of both lines are the data sheet's, at the supply it has
 * at that moment; the straight line between them is this model's.
 */
import type { Actor } from "./provenance.ts";
import { between, figureWords, type ServoData, servoData } from "./quick-servo.ts";

/** `<cell>/views/code/servo-arms.json`, beside the cell's programs: which servo of the schematic turns which joint of which assembly. */
export const ARMS_FILE = "servo-arms.json";
/** 2 (Q0150): a DC motor may turn a joint too (`motor`). Written only while one does. */
export const ARMS_SCHEMA_VERSION = 2;
/** The file for these. Without a DC motor it stays version 1, which an older Qixi reads. */
export const armsFile = (arms: ServoArm[]): ServoArms => ({ schemaVersion: arms.some((a) => a.motor) ? ARMS_SCHEMA_VERSION : 1, arms });
export interface ServoArm {
  /** The servo, by its symbol's uuid; `ref` is what it was called then, for a list that has no schematic open. */
  servo: string;
  ref: string;
  /** The assembly: its cell's id in Niulang. */
  assembly: string;
  /** Its joint, by Motion's id for it. */
  joint: string;
  /** `servo` is a DC motor, which turns its joint without end and only shows it (Q0150): nothing of the assembly slows it. */
  motor?: true;
  /** The servo's angle (deg) at which the joint stands where it does in the design. */
  zero: number;
  /** 1: the joint turns its plus way when the servo's angle rises; -1: the other way. */
  way: 1 | -1;
  by: Actor;
  at: string;
}
export interface ServoArms { schemaVersion: 1 | 2; arms: ServoArm[] }

/** A joint's place (deg from the design) for a servo's angle, and back. */
export const jointAt = (a: Pick<ServoArm, "zero" | "way">, angle: number): number => a.way * (angle - a.zero);
export const servoAt = (a: Pick<ServoArm, "zero" | "way">, joint: number): number => a.zero + a.way * joint;

// ---------- Its figures under load ----------

/** N·mm it has standing still, at this supply. */
export const stallTorque = (d: ServoData, volts: number): number | undefined => d.torque && 1000 * between(d.torque, volts);
/** deg/s without load, at this supply. */
export const freeSpeed = (d: ServoData, volts: number): number | undefined => d.speed && 60 / between(d.speed, volts);
export const stallAmps = (d: ServoData, volts: number): number | undefined => d.stall && between(d.stall, volts);

/** Its current (A) while its arm asks `torque` (N·mm, either way) of it. Without a stall torque or current there is no figure. */
export function loadedAmps(d: ServoData, volts: number, torque: number, turning: boolean): number | undefined {
  const most = stallTorque(d, volts), amps = stallAmps(d, volts), from = turning ? (d.moving ?? d.rest) : d.rest;
  return most === undefined || amps === undefined || from === undefined ? undefined : from + (amps - from) * Math.min(1, Math.abs(torque) / most);
}
/** How the current follows, for a person. */
export const CURRENT_WORDS = "Its current goes up in a straight line with the torque its arm asks for: from the data sheet's current without load (at rest, or turning) to its stall current at its stall torque.";
export const TORQUE_WORDS = "What it can give falls in a straight line from its stall torque, standing still, to nothing at its speed without load, as a plain DC motor's does.";

/** One figure a servo needs: `field` is its key in the part's field (SERVO_PARAMS), `form` how it is written there. */
export interface ServoFigure { key: "pulse" | "angle" | "speed" | "torque" | "stall" | "rest"; words: string; form: string; /** Without it the arm can't move; else only the current isn't known. */ needed: boolean }
export const SERVO_FIGURES: ServoFigure[] = [
  { key: "pulse", words: "the shortest and longest pulse", form: "900u:2100u", needed: true },
  { key: "angle", words: "the angles those two pulses mean (deg)", form: "0:120", needed: true },
  { key: "speed", words: "its speed without load (V : seconds for 60 deg)", form: "4.8:0.12,6:0.10", needed: true },
  { key: "torque", words: "its stall torque (V : N·m, or with its unit, like 6:1.5kg·cm)", form: "4.8:0.127,6:0.147", needed: true },
  { key: "stall", words: "its stall current (V : A)", form: "4.8:0.7,6:0.8", needed: false },
  { key: "rest", words: "its current at rest (A)", form: "6m", needed: false },
];
export const missingFigures = (d: ServoData): ServoFigure[] => SERVO_FIGURES.filter((f) => d[f.key] === undefined);

const short = (x: number, digits = 6) => `${Number(x.toPrecision(digits))}`;
const plain = (x: number | number[] | number[][]): string => (typeof x === "number" ? short(x) : typeof x[0] === "number" ? (x as number[]).map((y) => short(y)).join(":") : (x as number[][]).map((y) => plain(y)).join(","));

/** What a figure being typed is taken as, before it is kept: a torque is said in both usual units, so that one in the wrong unit is seen. */
export function understood(key: string, typed: string): { text?: string; wrong?: string } {
  if (!typed.trim()) return {};
  try {
    const { torque } = servoData({ "Zhinu.Sim.Params": withFigures("", { [key]: typed }) }).data;
    return torque ? { text: torque.map(([v, x]) => `${short(v)} V: ${short(x, 3)} N·m = ${short(x / 0.0980665, 3)} kg·cm`).join("; ") } : {};
  } catch (e) { return { wrong: (e as Error).message }; }
}

/** A part's field with these figures put in or changed; an empty one is taken away. Throws in words for one that can't be read. */
export function withFigures(field: string | undefined, figures: Readonly<Record<string, string>>): string {
  const words = figureWords(field);
  for (const [key, raw] of Object.entries(figures)) {
    const f = SERVO_FIGURES.find((x) => x.key === key), typed = raw.replace(/\s+/g, "");
    let value = typed;
    if (!f && key !== "moving" && key !== "dead") throw new Error(`"${key.slice(0, 40)}" isn't one of a servo's figures: ${[...SERVO_FIGURES.map((x) => x.key), "moving", "dead"].join(", ")}`);
    const read = servoData({ "Zhinu.Sim.Params": `${key}=${typed}` });
    if (value && read.wrong.length) throw new Error(`"${raw.slice(0, 60)}" can't be read as ${f?.words ?? (key === "dead" ? "its dead band (s)" : "its current while it turns (A)")}: write it like ${f?.form ?? (key === "dead" ? "10u" : "120m")}${key === "torque" ? ", or each with one of the units N·m, mN·m, N·cm, N·mm, kg·cm, kgf·cm and oz·in" : ""}`);
    // Kept as plain numbers once a unit was typed, so that every reader of the part takes it the same way.
    if (/[^\d:.,+\-eunpm\u00b5]/i.test(value)) value = plain(read.data[key as "torque"]!);
    const at = words.findIndex((w) => w.startsWith(`${key}=`));
    if (at >= 0) words.splice(at, 1, ...(value ? [`${key}=${value}`] : []));
    else if (value) words.push(`${key}=${value}`);
  }
  return words.join(" ");
}

// ---------- In a run ----------

/** A servo as the circuit has it at one moment. */
export interface ServoNow { volts: number; /** It has the supply it needs. */ powered: boolean; /** The supply (V) at which it last let go, being too low, until it follows a pulse again. */ fell?: number; /** What its last pulse asks for, and when that pulse ended (s); none: limp. */ target?: { angle: number; at: number }; /** A DC motor's shaft (deg since the run began, over whole turns): the rest says nothing then. */ turn?: number }
/** What its arm did meanwhile, for the circuit. */
export interface ServoMoved { ref: string; angle: number; /** N·mm, + the way the angle rises: the mean over a pulse's period. */ load: number; amps?: number }

export type ArmDoing = "limp" | "following" | "slowed" | "stalled";
/** A servo's arm in a run, for people. */
export interface LiveArm {
  assembly: string;
  /** The joint's name. */
  joint: string;
  doing: ArmDoing;
  /** N·mm it could give standing still, at its supply now. */
  most?: number;
  /** How far behind a servo without load it is (deg). */
  behind: number;
  words: string;
}
/** An assembly in a run: where its moving parts are, as displacements from the design (x y z in mm, then the turn x y z w). */
export interface LiveAssembly {
  assembly: string;
  title: string;
  groups: { parts: string[]; move: number[] }[];
  /** In a world (Niulang 0270): its middle of mass there (mm), which way its front looks (°, from the world's x, + to the left), its speed over the ground (mm/s). */
  where?: { at: [number, number, number]; heading: number; speed: number };
}
/** What happened to a servo's arm, in words, by the run's time. */
export interface ArmEvent { t: number; ref: string; text: string }
export interface ArmsState { arms: Record<string, LiveArm>; assemblies: LiveAssembly[]; events: ArmEvent[] }

/** What moves the servos' arms, stepped by the run in its own thread. */
export interface ArmsDriver {
  /** The servos it moves, and the DC motors it follows. */
  readonly refs: readonly string[];
  /** One step of it (s). */
  readonly every: number;
  /** From `t` on by `every`. */
  step(t: number, servos: ReadonlyMap<string, ServoNow>): ServoMoved[];
  /** Where the arms stand before anything has moved. */
  start(): ServoMoved[];
  save(): unknown;
  load(s: unknown): void;
  state(): ArmsState;
  /** What it takes on trust or leaves out, in words. */
  readonly notes: readonly string[];
  close(): void;
}
/** The module that makes one, and its (copied) plan: the live run's thread loads it, so Zhinü's server never names Niulang. */
export interface ArmsJob { module: string; plan: unknown }
export type OpenArms = (plan: never) => Promise<ArmsDriver>;

/** Ends every refusal of a run that would start without the assemblies its servos turn. The Code window then has a button for it. */
export const WITHOUT_ARM = "The Code window can play it without the arm";

// ---------- For the methods ----------

/** A servo or a DC motor of the open cell and what it turns. */
export interface ServoArmView {
  /** A DC motor: `data` and `missing` are empty, its numbers are fields of its own (dc-motor.ts). */
  motor?: true;
  ref: string;
  servo: string;
  /** Its figures as its part's field has them, and which are missing. */
  data: ServoData;
  missing: ServoFigure[];
  arm?: ServoArm;
  /** The assembly's title. */
  title?: string;
  /** In words: what it turns, or why it can't. */
  text: string;
  /** It can't: Play would refuse, or go on without the assembly. */
  broken?: true;
}
