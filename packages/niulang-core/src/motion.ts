/**
 * Motion of an assembly (Niulang 0258; asked for by Ben, batch 46 item 9): what is stored, what a run answers, in words.
 * The translation to the physics engine is motion-model.ts, the stepping motion-sim.ts; the engine (MuJoCo, Apache-2.0)
 * is run by @niulang/engine.
 *
 * **Stored** per assembly in `<cell>/views/assembly/motion.json`, a map of nodes of kind "motion": gravity, springs,
 * dampers, motors, limits, which parts may touch, masses a person gave. The last run is beside it in
 * `views/assembly/derived/motion-<cell>.json` (made again by running), with what it was made from.
 *
 * **Units** people see: mm, degrees, seconds, newtons, N·mm, grams. The engine works in metres, radians, kilograms.
 * A joint's position is 0 where the parts stand in the design.
 *
 * Bump MOTION_SCHEMA_VERSION with a migration for any change (Zhinü D0013).
 */
import { z } from "zod";
import { Provenance, type Transform } from "./format.ts";
import { compose } from "./geom.ts";

/**
 * Version 2 (Niulang 0270): `world`, `floor`, `surfaces`, `camera`. A setup without any is still written as version
 * 1, so an older Qixi goes on reading it; a version 1 is a version 2 without them.
 */
export const MOTION_SCHEMA_VERSION = 2;
export const motionVersion = (s: { world?: unknown; floor?: unknown; surfaces?: readonly unknown[]; camera?: unknown }): 1 | 2 => (s.world || s.floor || s.surfaces?.length || s.camera ? 2 : 1);
/** The answer's own format (0258): the same whatever the setup's is. */
export const MOTION_RESULT_VERSION = 1;
export const MOTION_FILE = "motion.json";
export const motionId = (cell: string) => `motion-${cell}`;

/** The longest run (s), and the most frames kept a second. Choices: 60 s of one moving part is a quarter of a MB, of forty about 10. */
export const MOTION_MAX_SECONDS = 60;
export const MOTION_FPS = 50; // whole steps of 0.5 and 1 ms, so a run is as long as asked and both runs have the same frames
/** The time step (s) when none is given: a choice; every run is checked against one of half the step. */
export const MOTION_STEP = 0.0005;
/** A choice: rubber on dry asphalt is about 1. */
export const MOST_FRICTION = 10;

const num = z.number().finite();
const V3 = z.tuple([num, num, num]);
const from = z.string().optional();
/** What a motor is told over time: one value, or [second, value] points with straight lines between. */
export const MotionCourse = z.union([num, z.array(z.tuple([num.nonnegative(), num])).min(1).max(500)]);
export type MotionCourse = z.infer<typeof MotionCourse>;

/** On a turning joint: ° , °/s, N·mm; on a sliding one: mm, mm/s, N. */
export const MotionMotor = z.object({
  id: z.string(), joint: z.string(), drive: z.enum(["angle", "speed", "torque"]), value: MotionCourse,
  /** The most it can give (N·mm, or N); absent: as strong as it needs to be, which the answer says. */
  limit: num.positive().optional(),
  /** Told an angle: the most it turns at (°/s, or mm/s); absent: as fast as its limit allows, which the answer says. */
  top: num.positive().optional(), from,
});
export type MotionMotor = z.infer<typeof MotionMotor>;
export const MotionSpring = z.object({
  id: z.string(), joint: z.string(),
  /** N·mm per °, or N/mm. */
  stiffness: num.positive(),
  /** Where it pushes to nothing (° or mm from the design's place). */
  rest: num.default(0), from,
});
export type MotionSpring = z.infer<typeof MotionSpring>;
export const MotionDamper = z.object({
  id: z.string(), joint: z.string(),
  /** N·mm per °/s, or N per mm/s. */
  damping: num.positive().optional(),
  /** Dry friction in the joint: N·mm, or N, whatever the speed. */
  friction: num.positive().optional(), from,
});
export type MotionDamper = z.infer<typeof MotionDamper>;
export const MotionTouch = z.object({
  id: z.string(), a: z.string(), b: z.string(),
  /** Coefficient of friction; absent: left out (they slide freely on each other), which the answer says. */
  friction: num.nonnegative().optional(), from,
});
export type MotionTouch = z.infer<typeof MotionTouch>;

export const MotionWorld = z.object({
  /** The world's cell: any other assembly. What stands still, is loose, weighs and rubs there is in its own Motion. */
  assembly: z.string().min(1),
  /** Where this one's zero stands there (mm); along up it is its lowest point's height. */
  at: V3.default([0, 0, 0]),
  /** Which way its front looks there: ° from x, to the left. */
  turn: num.default(0),
  /** Which way is its front, as it is drawn. */
  front: V3.default([1, 0, 0]),
});
export type MotionWorld = z.infer<typeof MotionWorld>;

export const MotionSetup = z.object({
  id: z.string(),
  kind: z.literal("motion"),
  schemaVersion: z.union([z.literal(1), z.literal(MOTION_SCHEMA_VERSION)]),
  assembly: z.string(),
  /** Which way is down (assembly directions); null: no gravity. */
  gravity: V3.nullable().default([0, 0, -1]),
  /** s. */
  seconds: num.positive().max(MOTION_MAX_SECONDS).default(3),
  /** s; absent: MOTION_STEP. */
  step: num.min(0.00002).max(0.01).optional(),
  motors: z.array(MotionMotor).default([]),
  springs: z.array(MotionSpring).default([]),
  dampers: z.array(MotionDamper).default([]),
  touch: z.array(MotionTouch).default([]),
  /** ° or mm from the design's place. A joint not here has the limits stored for driving it, if any. */
  limits: z.array(z.object({ joint: z.string(), min: num, max: num })).default([]),
  /** Angle and distance mates let go in the run (ids): they hold a place in the design that is meant to move. */
  release: z.array(z.string()).default([]),
  /** Parts held still (instance ids), besides the ground. */
  held: z.array(z.string()).default([]),
  /** Grams given for a part (instance id): it is taken as spread evenly through its shape. */
  masses: z.array(z.object({ part: z.string(), grams: num.positive(), from })).default([]),
  /** A flat floor without end, square to gravity, this high above the assembly's zero (mm). */
  floor: z.object({ height: num.default(0), friction: num.nonnegative().max(MOST_FRICTION).optional(), from }).optional(),
  /**
   * Parts, or placed assemblies with all their parts, that touch every other surface and the floor, and their friction.
   * With a world every part touches everything there anyway; one here has a friction.
   */
  surfaces: z.array(z.object({ part: z.string(), friction: num.nonnegative().max(MOST_FRICTION).optional(), from })).default([]),
  /** The assembly it moves in (Niulang 0270). Nothing holds it then: what stood still carries the others. */
  world: MotionWorld.optional(),
  /** A camera that goes along with a part: where it is and looks, as the assembly is drawn. `angle`: how much it sees from top to bottom (°); absent: not known. */
  camera: z.object({ part: z.string(), at: V3, look: V3, angle: num.min(1).max(170).optional(), from }).optional(),
  about: z.array(z.record(z.string(), z.unknown())).default([]),
  provenance: Provenance.optional(),
});
export type MotionSetup = z.infer<typeof MotionSetup>;
export function parseMotion(raw: unknown): MotionSetup {
  const v = (raw as { schemaVersion?: unknown } | null)?.schemaVersion;
  if (v !== 1 && v !== MOTION_SCHEMA_VERSION) throw new Error(`motion schemaVersion ${String(v)} isn't known here (this build reads ${MOTION_SCHEMA_VERSION})`);
  return MotionSetup.parse(raw);
}

/** A course's value and slope at a time. */
export function courseAt(c: MotionCourse, t: number): { value: number; slope: number } {
  if (typeof c === "number") return { value: c, slope: 0 };
  if (t <= c[0]![0]) return { value: c[0]![1], slope: 0 };
  for (let i = 1; i < c.length; i++) {
    const [t0, v0] = c[i - 1]!, [t1, v1] = c[i]!;
    if (t < t1) return { value: v0 + ((v1 - v0) * (t - t0)) / (t1 - t0), slope: (v1 - v0) / (t1 - t0) };
  }
  return { value: c[c.length - 1]![1], slope: 0 };
}

// ── What it is made of, as the screen and the agents read it ───────────────────────────────────────

export type JointKind = "turn" | "slide" | "ball";
/** One way a part can move against the one that carries it. */
export interface MotionJoint {
  /** The first mate's id between the two, and which movement when there are several ("m1", "m1:slide"). */
  id: string;
  kind: JointKind;
  /** "Lever turns on Base (Pin)". */
  label: string;
  /** The groups' first parts: what moves, and against what. */
  part: string;
  on: string;
  /** Closes a loop: it can't take a motor, a spring or a limit. */
  closes?: boolean;
  /** ° or mm from the design's place, and where they are from. */
  limits?: { min: number; max: number; from: "set here" | "the joint's drive limits" | "the slot's ends" };
}
export const unitOf = (j: Pick<MotionJoint, "kind">): "°" | "mm" => (j.kind === "slide" ? "mm" : "°");
export const effortUnit = (j: Pick<MotionJoint, "kind">): "N·mm" | "N" => (j.kind === "slide" ? "N" : "N·mm");

/** Parts that move as one. */
export interface MotionGroup { parts: string[]; title: string; still: boolean; /** No mate ties it to anything: it falls. */ loose?: boolean; grams?: number }

export interface MotionJob { by: string; text: string; seconds: number; state: "running" | "stopping" | "stopped" | "failed"; error?: string }

/** What moves, what is set and what stands in the way. */
export interface MotionView {
  assembly: string;
  title: string;
  setup: MotionSetup;
  joints: MotionJoint[];
  groups: MotionGroup[];
  /** Mates that hold a place and could be let go. */
  holding: { mate: string; title: string; words: string }[];
  /** Parts that move and have no mass. */
  noMass: { part: string; name: string; why: string }[];
  /** What stands in the way of a run, in words. */
  blocked: string[];
  /** What the run leaves out or takes on trust, in words. */
  leftOut: string[];
  /** The world it moves in: what each motor does when driven by hand, and why it can't be. */
  world?: { assembly: string; title: string; does: string[]; blocked: string[] };
  result?: MotionSummary;
  /** Why the last answer is out of date. */
  stale?: string;
  job?: MotionJob;
  text: string;
}

export interface MotionTrack {
  id: string;
  label: string;
  what: "position" | "speed" | "motor" | "load" | "touch";
  unit: string;
  /**
   * The least and the most over every step of the engine, and when (s). Each absent when the run at twice the step gave
   * another: where a speed jumps (a hit, a stop, a corner in a course) stiff parts make a force that only depends on the step.
   */
  min?: number; max?: number; minAt?: number; maxAt?: number;
  /** At the end; a force: its mean over the last frame. */
  last: number;
}
export interface MotionSummary {
  schemaVersion: number;
  at: string;
  by: string;
  madeFrom: { design: string; setup: string };
  seconds: number;
  /** The step of the kept run (s), and frames a second. */
  step: number;
  fps: number;
  engine: string;
  tracks: MotionTrack[];
  /** The same run at twice the step: the furthest any joint was from this one. */
  check?: { step: number; joint: string; off: number; unit: string; at: number; /** How far (part of it) the forces' least and most were, those that are given. */ forces?: number };
  /** With nothing giving or taking energy: how far the total wandered, against the most it moved between height and speed. */
  energy?: { off: number };
  /** The shapes used where parts touch, per part. */
  shapes: { part: string; name: string; pieces: number; /** How much of the pieces' volume is air in the part itself (0 to 1); null: its skin isn't closed, one piece around it is used. */ air: number | null }[];
  notes: string[];
}
/** The frames: each moving group's displacement from the design's places, and every track's values (a force: its mean since the frame before). */
export interface MotionFrames {
  at: string;
  fps: number;
  count: number;
  groups: { parts: string[]; /** x y z (mm) then the turn x y z w, frame after frame. */ moves: number[] }[];
  values: Record<string, number[]>;
}
export type MotionResult = MotionSummary & { frames: Omit<MotionFrames, "at" | "fps"> };

/** Where every part is at a time (s), between frames too. */
export function motionPose(f: MotionFrames, start: Record<string, Transform>, t: number): Record<string, Transform> {
  const out: Record<string, Transform> = {};
  const x = Math.max(0, Math.min(f.count - 1, t * f.fps)), i = Math.floor(x), j = Math.min(f.count - 1, i + 1), k = x - i;
  for (const g of f.groups) {
    const a = g.moves.slice(7 * i, 7 * i + 7), b = g.moves.slice(7 * j, 7 * j + 7);
    // The shorter way round between two frames.
    const s = a[3]! * b[3]! + a[4]! * b[4]! + a[5]! * b[5]! + a[6]! * b[6]! < 0 ? -1 : 1;
    const v = a.map((p, n) => p * (1 - k) + (n > 2 ? s : 1) * b[n]! * k), l = Math.hypot(v[3]!, v[4]!, v[5]!, v[6]!) || 1;
    const move: Transform = { translate: [v[0]!, v[1]!, v[2]!], rotate: [v[3]! / l, v[4]! / l, v[5]! / l, v[6]! / l] };
    for (const p of g.parts) if (start[p]) out[p] = compose(move, start[p]!);
  }
  return out;
}
const g3 = (v: number) => `${Number(v.toPrecision(4))}`;
const BRIEF = "can't be told: it is too short, or depends on the step";
/** Why a track has no least or no most. */
export const UNSURE: Record<MotionTrack["what"], string> = { position: "can't be told: at twice the step it came out different", speed: "can't be told: at twice the step it came out different", motor: BRIEF, load: BRIEF, touch: BRIEF };
export function trackWords(t: MotionTrack): string {
  const ends = `ends at ${g3(t.last)} ${t.unit}`, why = UNSURE[t.what];
  if (t.min === undefined && t.max === undefined) return `${t.label}: the least and the most ${why}; ${ends}`;
  if (t.max === undefined) return `${t.label}: least ${g3(t.min!)} ${t.unit} at ${g3(t.minAt!)} s, the most ${why}; ${ends}`;
  if (t.min === undefined) return `${t.label}: most ${g3(t.max)} ${t.unit} at ${g3(t.maxAt!)} s, the least ${why}; ${ends}`;
  return `${t.label}: ${g3(t.min)} to ${g3(t.max)} ${t.unit} (most at ${g3(t.maxAt!)} s), ${ends}`;
}
export const MOTION_ESTIMATE = "Parts are stiff and joints have no play. A simulation, not a test of the real thing.";
/** Above this part of the movement, energy gone astray means the run is wrong, not rough: a choice. */
const ASTRAY = 0.05;
/** A run's answer in lines, the same on screen and for agents. */
export function motionLines(r: MotionSummary, stale?: string): string[] {
  return [
    ...(stale ? [`OUT OF DATE: ${stale}. Run it again.`] : []),
    `${g3(r.seconds)} s in steps of ${g3(r.step * 1000)} ms (${r.engine}).${r.check ? ` At twice the step ${r.check.joint} was at most ${g3(r.check.off)}${r.check.unit === "°" ? "°" : " mm"} away from this${r.check.off > (r.check.unit === "°" ? 1 : 0.5) ? `, at ${g3(r.check.at)} s: the later part of the run depends on tiny differences, or needs a smaller step` : ""}${r.check.forces !== undefined ? `; the forces given here differed by at most ${g3(100 * r.check.forces)} %` : ""}.` : ""}`,
    ...(r.energy ? [r.energy.off > ASTRAY ? `Nothing here gives or takes energy, but the total wandered by ${g3(100 * r.energy.off)} %: don't trust this run. Something is too stiff or too fast for the step: make the step smaller.` : `Nothing here gives or takes energy; the total stayed within ${g3(100 * r.energy.off)} %.`] : []),
    ...r.notes,
    MOTION_ESTIMATE,
  ];
}

/** What is around an assembly in its world, for the screen (Niulang 0270): every place is the assembly's own, as it is drawn. */
export interface MotionScene {
  assembly: string;
  title: string;
  /** From the assembly's places to the world's. */
  stand: Transform;
  /** By part, as frames name it: its skin where it stands at the start (mm, xyz after xyz). */
  parts: { part: string; title: string; colour?: string; position: number[]; index: number[] }[];
  /** An endless floor: a point of it, and up. */
  floor?: { at: [number, number, number]; up: [number, number, number] };
  up: [number, number, number];
  /** Which way is its front, as it is drawn. */
  front: [number, number, number];
  /** Parts whose shape couldn't be read, in words. */
  missing: string[];
}
/** A drive by hand, as whoever looks sees it. */
export interface MotionDrive {
  on: boolean;
  assembly?: string; title?: string; world?: string; by?: string;
  state?: import("./motion-world.ts").DriveState;
  /** Simulated seconds in a second. */
  pace?: number;
  /** Why the last one ended by itself. */
  ended?: string;
  text: string;
}
