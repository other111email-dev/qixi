/**
 * Stepping a motion model (Niulang 0258): the engine (MuJoCo) is handed in, so this stays portable. A run steps it from
 * start to end (`runModel`); another program can own the time instead: `new MotionSim(…)`, then `setMotor`, `step`,
 * `read` over and over (what a circuit simulation in lockstep needs, batch 46 item 10).
 *
 * **Motors** told an angle or a speed are a constraint, not a spring: each step the engine finds the torque that brings
 * the joint's speed to what the motor wants by the end of the step, up to its limit. MuJoCo has this constraint for dry
 * friction in a joint (a torque up to a limit that brings the speed to 0): its target acceleration is written anew each
 * step ("Computation: Constraint model, friction loss" in MuJoCo's documentation). What it gives back is the torque of
 * the motor, exactly. What the motor wants:
 *  - **No limit**: the course itself, at once. So it can't be told to be somewhere else at once: that needs a top speed.
 *  - **With a limit**: towards the target, never faster than it could still stop from there. How hard it can stop is
 *    asked of the engine each step (its whole torque against the movement, with the load, gears and all), so no gain is
 *    made up. It lags behind a moving target and settles on a still one, as a motor that knows only where it is told to
 *    be now. It can still swing past: the braking is asked where the joint is now, so a load that grows on the way, or
 *    another joint moving at the same time, can leave too little. A run says so. How a real one brakes is its maker's.
 */
import type { MotionModel, TouchPiece } from "./motion-model.ts";
import { MOTOR_FREE, motionXml } from "./motion-model.ts";
import { FLOOR, ground, isWorlds, lowest, sides, wheelShape } from "./motion-world.ts";
import type { Transform, Vec3 } from "./format.ts";
import { applyDir, applyPoint, dot, len, sub } from "./geom.ts";
import { GRAVITY } from "./strength-fem.ts";
import { courseAt, effortUnit, MOTION_FPS, MOTION_STEP, type MotionCourse, type MotionResult, type MotionTrack, unitOf } from "./motion.ts";

const DEG = Math.PI / 180;

/** What is used of the engine, by its own names (`@mujoco/mujoco`). */
/* eslint-disable @typescript-eslint/no-explicit-any */
export interface MotionEngine {
  MjModel: { from_xml_string(xml: string): any };
  MjData: new (m: any) => any;
  mj_forward(m: any, d: any): void;
  mj_step1(m: any, d: any): void;
  mj_step2(m: any, d: any): void;
  mj_fwdActuation(m: any, d: any): void;
  mj_fwdAcceleration(m: any, d: any): void;
  mj_fwdConstraint(m: any, d: any): void;
  mj_kinematics(m: any, d: any): void;
  mj_energyPos(m: any, d: any): void;
  mj_energyVel(m: any, d: any): void;
  mj_rnePostConstraint(m: any, d: any): void;
  mj_name2id(m: any, type: number, name: string): number;
  mj_contactForce(m: any, d: any, id: number, result: any): void;
  mj_versionString(): string;
}
const JOINT = 3, FRICTION_ROW = 1;
/** As good as no torque (N·m, N). */
const NONE = 1e-12;
/** How far (° or mm) an angle may be from where the joint stands and still count as there: a choice. */
const AT_ONCE = 0.01;

/**
 * `speed` with an angle: the most it turns at on its way there. `fades`: what it can give falls in a straight line from
 * its limit standing still to nothing at `speed`, as a direct current motor's does (Q0066).
 */
export type MotorOrder = { angle: number; speed?: number; fades?: boolean } | { speed: number } | { torque: number };
/** People's units: °, °/s, N·mm on a turning joint; mm, mm/s, N on a sliding one. */
export interface JointReading {
  position: number; speed: number;
  /** What the motor gave: the mean over the last `step(…)`, however many of the engine's steps that was. */
  torque: number;
  /** It was at its limit at some time in the last `step(…)`: it couldn't follow. */
  atLimit: boolean;
}

interface Joint { id: string; q: number; v: number; back: number; effort: number; body: number; /** In the engine's units. */ range?: [number, number] }
type Goal = { q: number; v: number } | { v: number } | { torque: number };
interface Motor {
  joint: Joint; goal: (t: number) => Goal; limit?: number;
  /** The most it moves at. */
  top?: number;
  /** Its limit is for standing still, and falls to nothing at `top`. */
  fades?: boolean;
  /** Without a limit and with a top speed: where it has been told to be so far. */
  at?: number;
  /** In the last step of the engine, and summed over the last `step(…)`. */
  gave: number; sum: number; met: boolean;
}

/** A moment of a simulation (`MotionSim.save`). */
export interface MotionMoment { time: number; clock: number; q: Float64Array; v: Float64Array; warm: Float64Array; steps: number; motors: [string, Motor][] }

/** A choice: how much of its braking a motor with a limit counts on, as the load changes on the way. */
const BRAKE = 0.7;

export class MotionSim {
  readonly model: MotionModel;
  readonly dt: number;
  /** What touches, as the engine has it. */
  readonly pieces: readonly TouchPiece[];
  time = 0;
  private readonly mj: MotionEngine;
  readonly m: any;
  readonly d: any;
  private readonly joints = new Map<string, Joint>();
  private readonly motors = new Map<string, Motor>();
  private readonly bodies: number[];
  private closed = false;
  private steps = 1;
  /** How far (mm) each pair of touching parts stood inside each other at the deepest, at the last `touching()`; by the pair's place in the setup. */
  deepest = new Map<number, number>();

  constructor(mj: MotionEngine, model: MotionModel, step: number = MOTION_STEP, pieces: readonly TouchPiece[] = []) {
    this.mj = mj;
    this.model = model;
    this.dt = step;
    pieces = this.pieces = this.wheels(pieces);
    try { this.m = mj.MjModel.from_xml_string(motionXml(model, step, pieces)); } catch (e) { throw new Error(`the motion engine can't take this assembly: ${(e as Error).message ?? String(e)}`); }
    this.d = new mj.MjData(this.m);
    // Bodies come out in the order the text nests them: depth first.
    const order: number[] = [];
    const walk = (i: number) => { if (!model.groups[i]!.still) order.push(i); model.groups.forEach((g, k) => { if (g.parent === i) walk(k); }); };
    model.groups.forEach((g, i) => { if (g.parent < 0) walk(i); });
    this.bodies = model.groups.map((g, i) => (g.still ? 0 : order.indexOf(i) + 1));
    model.groups.forEach((g, i) => g.dofs.forEach((d) => {
      if (d.kind === "ball") return;
      const j = mj.mj_name2id(this.m, JOINT, d.id), slide = d.kind === "slide";
      this.joints.set(d.id, { id: d.id, q: this.m.jnt_qposadr[j], v: this.m.jnt_dofadr[j], back: slide ? 1e-3 : DEG, effort: slide ? 1 : 1e-3, body: this.bodies[i]!, ...(d.range ? { range: (slide ? [d.range[0] * 1e-3, d.range[1] * 1e-3] : [...d.range]) as [number, number] } : {}) });
    }));
    this.pairOf = new Map(model.setup.touch.map((t, k) => [k, [t.a, t.b] as const]));
    this.partOfGeom = [];
    // Geoms come body by body, each in the pieces' own order.
    const geoms = (body: number) => pieces.filter((p) => this.bodies[model.groupOf[p.part]!] === body).map((p) => p.part);
    if (model.setup.floor) this.partOfGeom.push(FLOOR);
    for (let b = 0; b <= order.length; b++) this.partOfGeom.push(...geoms(b));
    this.stand(pieces);
    for (const x of model.setup.motors) this.follow(x.joint, x.drive, x.value, x.limit, x.top);
    mj.mj_forward(this.m, this.d);
  }
  /** Surfaces taken as cylinders: across and wide (mm). */
  readonly round: { part: string; across: number; wide: number }[] = [];
  /** Wheels, as cylinders (motion-world.ts). */
  private wheels(pieces: readonly TouchPiece[]): TouchPiece[] {
    if (!this.model.setup.surfaces.length && !this.model.setup.world) return [...pieces];
    return [...new Set(pieces.map((p) => p.part))].flatMap((part) => {
      const own = pieces.filter((p) => p.part === part), one = own.length === 1 && own[0]!.round !== undefined ? own[0]! : wheelShape(this.model, part, own.flatMap((p) => p.points));
      if (!one) return own;
      const [a, b] = [one.points.slice(0, 3) as Vec3, one.points.slice(3, 6) as Vec3];
      this.round.push({ part, across: 2 * one.round!, wide: len(sub(b, a)) });
      return [one];
    });
  }
  /** In a world: up or down to where its lowest point, as it touches, is at the height asked for. */
  private stand(pieces: readonly TouchPiece[]): void {
    const { model: m, mj } = this, own = pieces.filter((p) => !isWorlds(p.part));
    if (!m.stand || !own.length) return;
    const { up } = sides(m)!, by = dot(m.setup.world!.at, m.up!) - dot(m.stand.translate, m.up!) - Math.min(...own.map((p) => lowest(p, up)));
    m.groups.forEach((g, i) => { if (!g.loose || g.parts.some(isWorlds)) return; const at = this.m.jnt_qposadr[mj.mj_name2id(this.m, JOINT, `free${i}`)] as number; up.forEach((x, k) => { this.d.qpos[at + k] += x * by * 1e-3; }); });
  }
  /** In the world: its middle of mass (mm), which way its front looks (°), its speed over the ground (mm/s). Call `moves()` first. */
  whereabouts(): { at: Vec3; heading: number; speed: number } {
    const m = this.model, c = this.whereIs(m.body), { x, y } = ground(m.up!), f = applyDir(m.stand!, applyDir(c.move, sides(m)!.front)), v = applyDir(m.stand!, c.velocity);
    return { at: applyPoint(m.stand!, c.at), heading: Math.atan2(dot(f, y), dot(f, x)) / DEG, speed: Math.hypot(dot(v, x), dot(v, y)) };
  }
  private called(x: string): string { return x === FLOOR ? "the floor" : this.model.names[x]!; }
  /** A group nothing holds: how it has moved, its middle of mass (mm) and that one's speed (mm/s). Call `moves()` first. */
  whereIs(group: number): { move: Transform; at: Vec3; velocity: Vec3 } {
    const b = this.bodies[group]!, { xpos, xquat, qvel } = this.d, at = this.model.groups[group]!.mass!.centre, dof = this.m.jnt_dofadr[this.mj.mj_name2id(this.m, JOINT, `free${group}`)] as number;
    const move: Transform = { translate: [xpos[3 * b] * 1e3, xpos[3 * b + 1] * 1e3, xpos[3 * b + 2] * 1e3], rotate: [xquat[4 * b + 1], xquat[4 * b + 2], xquat[4 * b + 3], xquat[4 * b]] };
    // A free joint's speed is its zero's, and its turning is in its own directions.
    const c = applyDir(move, at), w = applyDir(move, [qvel[dof + 3], qvel[dof + 4], qvel[dof + 5]]);
    return { move, at: applyPoint(move, at.map((x) => x * 1e3) as Vec3), velocity: [qvel[dof] + w[1] * c[2] - w[2] * c[1], qvel[dof + 1] + w[2] * c[0] - w[0] * c[2], qvel[dof + 2] + w[0] * c[1] - w[1] * c[0]].map((x) => x * 1e3) as Vec3 };
  }
  /** The parts that touch this group, or what it carries, now; not the endless floor, nor a still part under it that a wheel stands on. */
  touchedBy(group: number): string[] {
    const mine = (p: string) => { for (let i = p === FLOOR ? -1 : this.model.groupOf[p]!; i >= 0; i = this.model.groups[i]!.parent) if (i === group) return true; return false; };
    const out = new Set<string>(), cs = this.d.contact, down = this.model.setup.gravity, up = down && Math.hypot(...down);
    for (let i = 0; i < (this.d.ncon as number); i++) {
      const c = cs.get(i), a = this.partOfGeom[c.geom1]!, b = this.partOfGeom[c.geom2]!, other = mine(a) ? b : a;
      const level = up ? Math.abs(dot([c.frame[0], c.frame[1], c.frame[2]], down) / up) : 0;
      if (mine(a) !== mine(b) && other !== FLOOR && !(level > STANDS && this.model.groups[this.model.groupOf[other]!]!.still)) out.add(other);
      c.delete?.();
    }
    cs.delete?.();
    return [...out];
  }
  private readonly pairOf: Map<number, readonly [string, string]>;
  private readonly partOfGeom: string[];

  /** Lets go of the engine's memory. */
  close(): void { if (this.closed) return; this.closed = true; this.d.delete(); this.m.delete(); }

  private joint(id: string): Joint {
    const j = this.joints.get(id);
    if (!j) throw new Error(`there is no joint "${id}" here to drive (there is: ${[...this.joints.keys()].join(", ") || "none"})`);
    return j;
  }
  private follow(joint: string, drive: "angle" | "speed" | "torque", value: MotionCourse, limit?: number, top?: number): void {
    const j = this.joint(joint);
    this.motors.set(joint, {
      joint: j, gave: 0, sum: 0, met: false, ...(limit !== undefined ? { limit: limit * j.effort } : {}), ...(top !== undefined && drive === "angle" ? { top: top * j.back, at: this.d.qpos[j.q] } : {}),
      goal: (t) => { const c = courseAt(value, t); return drive === "torque" ? { torque: c.value * j.effort } : drive === "speed" ? { v: c.value * j.back } : { q: c.value * j.back, v: c.slope * j.back }; },
    });
  }
  /**
   * Tells a joint's motor what to do from now on, and how strong it may be (0: no power, it turns freely). The joint
   * must have been given a motor in the setup (an angle or speed motor can be told any of the three; a torque motor only
   * a torque). `limit` left out: as before. Without a limit an angle needs `speed`, unless the joint is there already.
   */
  setMotor(joint: string, order: MotorOrder, limit?: number): void {
    const j = this.joint(joint), was = this.motors.get(joint);
    if (!was) throw new Error(`the joint "${joint}" has no motor in the setup: add one first`);
    if (!("torque" in order) && this.model.setup.motors.find((m) => m.joint === joint)!.drive === "torque") throw new Error(`the motor on "${joint}" is set up as a torque: set it up as an angle or a speed to tell it one`);
    if (limit !== undefined && !(limit >= 0)) throw new Error(`a motor's limit is 0 or more (given: ${limit})`);
    for (const x of Object.values(order) as (number | boolean | undefined)[]) if (x !== undefined && typeof x !== "boolean" && !Number.isFinite(x)) throw new Error(`what a motor is told has to be a number (given for "${joint}": ${JSON.stringify(order, (_, v: unknown) => (typeof v === "number" ? String(v) : v))})`);
    const l = limit === undefined ? was.limit : limit * j.effort, here = this.d.qpos[j.q] as number;
    if ("angle" in order) {
      if (order.speed !== undefined && !(order.speed > 0)) throw new Error(`the most a motor turns at is more than 0 (given: ${order.speed})`);
      if (l === undefined && order.speed === undefined && Math.abs(order.angle * j.back - here) > AT_ONCE * j.back) throw new Error(`the motor on "${joint}" has no limit, so it would be at ${order.angle} at once with endless torque: give its limit, or the speed it turns at`);
    }
    const goal: Goal = "torque" in order ? { torque: order.torque * j.effort } : "angle" in order ? { q: order.angle * j.back, v: 0 } : { v: order.speed * j.back };
    this.motors.set(joint, { joint: j, gave: was.gave, sum: was.sum, met: was.met, ...(l !== undefined ? { limit: l } : {}), ...("angle" in order && order.speed !== undefined ? { top: order.speed * j.back, at: here, ...(order.fades ? { fades: true } : {}) } : {}), goal: () => goal });
  }

  /** On by `seconds`, in whole steps (at least one); answers how far it went. */
  step(seconds: number = this.dt): number {
    const n = Math.max(1, Math.round(seconds / this.dt));
    for (const x of this.motors.values()) { x.sum = 0; x.met = false; }
    this.steps = n;
    for (let i = 0; i < n; i++) this.one();
    return n * this.dt;
  }
  private one(): void {
    const { mj, m, d, dt } = this;
    for (const x of this.motors.values()) {
      const o = x.goal(this.time), v = x.joint.v, told = "torque" in o;
      const most = x.limit ?? Infinity;
      x.gave = told ? Math.max(-most, Math.min(most, o.torque)) : 0;
      d.qfrc_applied[v] = x.gave;
      // Above 0 keeps the motor's row; a motor set up as a torque never had one.
      if (m.dof_frictionloss[v] > 0) m.dof_frictionloss[v] = told ? NONE : Math.max(NONE, x.limit ?? MOTOR_FREE);
    }
    mj.mj_step1(m, d);
    const rows = this.motorRows();
    for (const [x, r] of rows) {
      // Read the braking first: it changes what the engine works out, not the rows.
      const want = this.wanted(x, r);
      d.efc_aref[r] = want;
      if (x.fades && x.limit) d.efc_frictionloss[r] = this.left(x, r, want);
    }
    mj.mj_step2(m, d);
    for (const [x, r] of rows) x.gave = x.limit === 0 ? 0 : d.efc_force[r];
    for (const x of this.motors.values()) { x.sum += x.gave; if (x.limit && Math.abs(x.gave) > 0.999 * x.limit) x.met = true; }
    this.time += dt;
    if (!Number.isFinite(d.qpos[0] ?? 0) || (d.time as number) < this.time - 1.5 * dt) throw new Error(`the motion ran away at ${this.time.toFixed(3)} s: try a smaller step, or look for something very light on a strong motor or spring`);
  }
  /** The engine's row of each motor that is told an angle or a speed. */
  private motorRows(): [Motor, number][] {
    if (!this.motors.size) return [];
    const { d } = this, type = d.efc_type, ids = d.efc_id, out: [Motor, number][] = [];
    for (let r = d.ne as number, end = r + (d.nf as number); r < end; r++) if (type[r] === FRICTION_ROW) for (const x of this.motors.values()) if (x.joint.v === ids[r] && !("torque" in x.goal(this.time))) out.push([x, r]);
    return out;
  }
  /** The acceleration a motor wants in this step. */
  private wanted(x: Motor, r: number): number {
    const { d, dt } = this, now = x.goal(this.time) as { q?: number; v: number }, next = x.goal(this.time + dt) as { q?: number; v: number };
    const q = d.qpos[x.joint.q] as number, v = d.qvel[x.joint.v] as number;
    if (now.q === undefined) {
      if (x.limit === undefined && x.joint.range) {
        // A motor without a limit is stronger than any stop: it stands still there instead.
        const [lo, hi] = x.joint.range, end = next.v > 0 && q + next.v * dt > hi ? hi : next.v < 0 && q + next.v * dt < lo ? lo : undefined;
        if (end !== undefined) return this.towards(q, v, { q: end, v: 0 }, 0);
      }
      return x.limit === undefined ? this.towards(q, v, { v: now.v }, next.v) : (next.v - v) / dt;
    }
    if (x.limit === undefined) {
      if (x.top === undefined) return this.towards(q, v, { q: now.q, v: now.v }, next.v);
      const was = x.at!, go = Math.max(-x.top * dt, Math.min(x.top * dt, next.q! - was));
      x.at = was + go;
      return this.towards(q, v, { q: was, v: go / dt }, go / dt);
    }
    // T: how softly it closes in at the very end, as everything stiff here does (motion-model.ts).
    const T = 4 * dt, miss = now.q + now.v * T - q, way = Math.sign(miss);
    if (!way) return -v / dt;
    const brake = Math.max(1e-9, BRAKE * this.braking(x, r, way));
    let want = way * brake * (Math.sqrt(T * T + (2 * Math.abs(miss)) / brake) - T);
    if (x.top !== undefined) want = Math.max(-x.top, Math.min(x.top, want));
    return (want - v) / dt;
  }
  /** MuJoCo's own spring and damper of a constraint, twice the step long, critically damped, but towards the motor. */
  private towards(q: number, v: number, o: { q?: number; v: number }, next: number): number {
    const { dt } = this, tc = 2 * dt, w = 0.9999, B = 2 / (w * tc), K = 1 / (w * w * tc * tc);
    return (next - o.v) / dt - B * (v - o.v) - (o.q === undefined ? 0 : K * (q - o.q));
  }
  /** How hard a motor can slow its joint down now when it moves the way of `way`: all it has, against the movement. */
  private braking(x: Motor, r: number, way: number): number {
    return -way * this.with(x, r, -way * x.limit!);
  }
  /**
   * What a fading motor has left at the speed it will have at the end of this step: worked out for that speed, not for
   * the one before, so a very light arm doesn't chatter. Braking it has all of its limit (a choice).
   */
  private left(x: Motor, r: number, want: number): number {
    const { d, dt } = this, all = x.limit!, free = this.with(x, r, 0), way = Math.sign(want - free);
    if (!way) return all;
    const per = (this.with(x, r, way * all) - free) * way, v = (d.qvel[x.joint.v] as number) + dt * free;
    return Math.max(NONE, Math.min(all, (all * (1 - (way * v) / x.top!)) / (1 + (dt * per) / x.top!)));
  }
  /** The joint's acceleration when its motor gave exactly this. */
  private with(x: Motor, r: number, torque: number): number {
    const { mj, m, d } = this, v = x.joint.v, loss = d.efc_frictionloss[r] as number;
    d.efc_frictionloss[r] = NONE;
    d.qfrc_applied[v] = torque;
    mj.mj_fwdActuation(m, d);
    mj.mj_fwdAcceleration(m, d);
    mj.mj_fwdConstraint(m, d);
    const a = d.qacc[v] as number;
    d.qfrc_applied[v] = 0;
    d.efc_frictionloss[r] = loss;
    return a;
  }

  read(joint: string): JointReading {
    const j = this.joint(joint), x = this.motors.get(joint);
    return { position: this.d.qpos[j.q] / j.back, speed: this.d.qvel[j.v] / j.back, torque: (x?.sum ?? 0) / this.steps / j.effort || 0, atLimit: x?.met ?? false };
  }
  /** How far a joint stands past its stop (° or mm); 0 within them. */
  past(joint: string): number {
    const j = this.joint(joint), q = this.d.qpos[j.q] as number;
    return j.range ? Math.max(0, j.range[0] - q, q - j.range[1]) / j.back : 0;
  }
  /** Everything it goes on from, to be put back with `restore`: the same steps from there give the same to the last digit. */
  save(): MotionMoment {
    const { d } = this;
    return { time: this.time, clock: d.time, q: Float64Array.from(d.qpos), v: Float64Array.from(d.qvel), warm: Float64Array.from(d.qacc_warmstart), steps: this.steps, motors: [...this.motors].map(([k, x]) => [k, { ...x }]) };
  }
  restore(s: MotionMoment): void {
    const { d } = this;
    d.qpos.set(s.q); d.qvel.set(s.v); d.qacc_warmstart.set(s.warm);
    d.time = s.clock; this.time = s.time; this.steps = s.steps;
    this.motors.clear();
    for (const [k, x] of s.motors) this.motors.set(k, { ...x });
  }
  jointIds(): string[] { return [...this.joints.keys()]; }

  /** Each group's displacement from the design: x y z (mm), then the turn x y z w. */
  moves(): number[][] {
    this.mj.mj_kinematics(this.m, this.d); // the engine's places are of before its last step's movement
    const { xpos, xquat } = this.d;
    return this.bodies.map((b) => (b === 0 ? [0, 0, 0, 0, 0, 0, 1] : [xpos[3 * b] * 1e3, xpos[3 * b + 1] * 1e3, xpos[3 * b + 2] * 1e3, xquat[4 * b + 1], xquat[4 * b + 2], xquat[4 * b + 3], xquat[4 * b]]));
  }
  /** Height and springs, and movement (J). */
  energy(): { still: number; moving: number } {
    this.mj.mj_energyPos(this.m, this.d);
    this.mj.mj_energyVel(this.m, this.d);
    return { still: this.d.energy[0], moving: this.d.energy[1] };
  }
  /** What a joint carries (N): the whole force between the two parts there, from the last step. Call `loads()` first. */
  load(joint: string): number {
    const b = 6 * this.joint(joint).body, f = this.d.cfrc_int;
    return Math.hypot(f[b + 3], f[b + 4], f[b + 5]);
  }
  /** The weight (N) of everything a joint carries, were it to hang there. */
  weight(joint: string): number { return (GRAVITY / 1000) * this.m.body_subtreemass[this.joint(joint).body]; }
  /** That weight on the joint's own lever (N·mm; N on a sliding one): what its motor's torque is small or large against. */
  heft(joint: string): number { const j = this.joint(joint); return ((GRAVITY / 1000) * Math.sqrt(this.m.dof_M0[j.v] * this.m.body_subtreemass[j.body])) / j.effort; }
  /** The lighter of two touching parts, with all it carries (N). */
  lighter(a: string, b: string): number { return (GRAVITY / 1000) * Math.min(...[a, b].map((p) => this.bodies[this.model.groupOf[p]!]!).filter((x) => x > 0).map((x) => this.m.body_subtreemass[x] as number)); }
  loads(): void { this.mj.mj_rnePostConstraint(this.m, this.d); }
  /** The pair that stands furthest inside each other now, when that is more than drawing gives. */
  overlap(): { a: string; b: string; mm: number } | undefined {
    let worst: { a: string; b: string; mm: number } | undefined;
    const cs = this.d.contact;
    for (let i = 0; i < (this.d.ncon as number); i++) {
      const c = cs.get(i), mm = -c.dist * 1e3;
      if (mm > (worst?.mm ?? OVERLAP)) worst = { a: this.called(this.partOfGeom[c.geom1]!), b: this.called(this.partOfGeom[c.geom2]!), mm };
      c.delete?.();
    }
    cs.delete?.();
    return worst;
  }
  /** What each touching pair presses with (N), as in the setup's `touch`. */
  touching(): number[] {
    const out = this.model.setup.touch.map(() => 0);
    this.deepest.clear();
    const n = this.d.ncon as number;
    if (!n) return out;
    const sums = out.map(() => [0, 0, 0]);
    const cs = this.d.contact, f = this.d.efc_force;
    for (let i = 0; i < n; i++) {
      const c = cs.get(i), r = c.efc_address as number, a = this.partOfGeom[c.geom1], b = this.partOfGeom[c.geom2];
      const k = [...this.pairOf].find(([, [x, y]]) => (x === a && y === b) || (x === b && y === a))?.[0];
      const mm = -c.dist * 1e3;
      if (k !== undefined && mm > (this.deepest.get(k) ?? 0)) this.deepest.set(k, mm);
      if (r >= 0 && k !== undefined) {
        const s = this.pairOf.get(k)![0] === a ? 1 : -1, w = [f[r], c.dim > 1 ? f[r + 1] : 0, c.dim > 1 ? f[r + 2] : 0], fr = c.frame;
        for (let x = 0; x < 3; x++) sums[k]![x]! += s * (w[0]! * fr[x] + w[1]! * fr[3 + x] + w[2]! * fr[6 + x]);
      }
      c.delete?.();
    }
    cs.delete?.();
    return sums.map((s) => Math.hypot(...s));
  }
}

/** A choice: how level (cosine) a still surface is that something stands on, not runs into: up to 45°. */
const STANDS = 0.707;
/** FITTED: how far (mm) two touching parts may stand inside each other at the start: more than drawing and rounding give. */
const OVERLAP = 0.1;

export interface RunOptions { seconds: number; step?: number; pieces?: readonly TouchPiece[]; onProgress?: (part: number) => void; /** ms of wall time before it gives up. */ patience?: number; now?: () => number }

/** How far past a stop, or into another part: the most, when, and the longest (s) it stayed more than GIVES past. */
interface Over { by: number; at: number; long: number; since: number | undefined }
type Peak = { min: number; max: number; minAt: number; maxAt: number };
/** Choices (s): how long a force must last to count as one, not as stiff things settling; and how long two parts that touch at the start take to settle on each other. */
const LASTS = 0.004, SETTLE = 0.01;
const isForce = (id: string) => /\/(motor|load|touch)$/.test(id);

/**
 * One run at one step. A frame has the places and speeds of its moment and the mean of each force since the frame before
 * it; the least and the most of everything are over every step of the engine, so nothing is lost between two frames.
 */
function once(mj: MotionEngine, model: MotionModel, step: number, o: RunOptions, share: [number, number]) {
  const sim = new MotionSim(mj, model, step, o.pieces);
  try {
    const every = Math.max(1, Math.round(1 / MOTION_FPS / step)), fps = 1 / (every * step), count = Math.max(2, Math.round(o.seconds * fps) + 1);
    const ids = sim.jointIds(), moving = model.groups.map((g, i) => ({ g, i })).filter((x) => !x.g.still);
    const groups = moving.map((x) => ({ parts: x.g.parts, moves: [] as number[] }));
    let end: ReturnType<MotionSim["whereabouts"]> | undefined;
    const deepest = { a: "", b: "", mm: 0, at: 0 };
    const values: Record<string, number[]> = {}, peaks: Record<string, Peak> = {}, energy: { still: number; moving: number }[] = [];
    const sums: Record<string, number> = {}, limited: Record<string, number> = {}, past: Record<string, Over> = {}, inside: Record<string, Over> = {};
    const over = (all: Record<string, Over>, id: string, by: number) => {
      if (!by) { if (all[id]) all[id].since = undefined; return; }
      const x = (all[id] ??= { by: 0, at: 0, long: 0, since: undefined });
      if (by > x.by) { x.by = by; x.at = sim.time; }
      if (by <= GIVES) x.since = undefined;
      else x.long = Math.max(x.long, sim.time - (x.since ??= sim.time));
    };
    // Motors with a limit that are told an angle: how far past it they swung.
    const swings = model.setup.motors.filter((x) => x.drive === "angle" && x.limit).map((x) => ({ id: x.joint, value: x.value, told: NaN, side: 0, by: 0, at: 0 }));
    const swing = () => {
      for (const x of swings) {
        const c = courseAt(x.value, sim.time), miss = c.value - sim.read(x.id).position, way = Math.abs(miss) > AT_ONCE ? Math.sign(miss) : 0;
        // While it is told to move, being ahead or behind is no swing.
        if (c.slope !== 0 || c.value !== x.told) { x.told = c.slope === 0 ? c.value : NaN; x.side = way; continue; }
        if (!x.side) x.side = way;
        else if (way === -x.side && Math.abs(miss) > x.by) { x.by = Math.abs(miss); x.at = sim.time; }
      }
    };
    // The same least and most, of the mean over LASTS: a peak that only a few steps show isn't there in it.
    const broad: Record<string, { min: number; max: number }> = {}, last: Record<string, number[]> = {}, window = Math.max(1, Math.round(LASTS / step));
    const saw = (id: string, v: number) => {
      if (isForce(id)) {
        sums[id] = (sums[id] ?? 0) + v;
        const w = (last[id] ??= []);
        w.push(v);
        if (w.length > window) w.shift();
        if (w.length === window) { const mean = w.reduce((a, b) => a + b, 0) / window, b = (broad[id] ??= { min: mean, max: mean }); b.min = Math.min(b.min, mean); b.max = Math.max(b.max, mean); }
      }
      const p = (peaks[id] ??= { min: v, max: v, minAt: sim.time, maxAt: sim.time });
      if (v < p.min) { p.min = v; p.minAt = sim.time; }
      if (v > p.max) { p.max = v; p.maxAt = sim.time; }
    };
    const motors = new Set(model.setup.motors.map((x) => x.joint));
    const t0 = o.now?.() ?? 0;
    const deep = sim.overlap();
    if (deep) throw new Error(`${deep.a} and ${deep.b} already stand ${Number(deep.mm.toPrecision(2))} mm inside each other (as the shapes used for touching), so they would be thrown apart: move them, or take that pair away`);
    // Pairs that touch from the start: the engine finds that out in its first steps, and the parts then settle on each other.
    const rests = new Set<string>();
    let taken = 0;
    const look = (forces: boolean) => {
      if (forces) { sim.loads(); taken++; }
      swing();
      for (const id of ids) {
        const r = sim.read(id), by = sim.past(id);
        saw(`${id}/position`, r.position);
        saw(`${id}/speed`, r.speed);
        over(past, id, by);
        if (!forces) continue;
        saw(`${id}/load`, sim.load(id));
        if (motors.has(id)) { saw(`${id}/motor`, r.torque); if (r.atLimit) limited[id] = (limited[id] ?? 0) + 1; }
      }
      if (forces && model.setup.touch.length) {
        sim.touching().forEach((v, k) => {
          const id = `${model.setup.touch[k]!.id}/touch`;
          if (taken <= 3) { if (v > 0) rests.add(id); sums[id] = (sums[id] ?? 0) + v; }
          else if (rests.has(id) && sim.time < SETTLE) sums[id] = (sums[id] ?? 0) + v;
          else saw(id, v);
        });
        model.setup.touch.forEach((t, k) => over(inside, t.id, sim.deepest.get(k) ?? 0));
      }
    };
    const seen = () => { if (!model.stand) return; sim.moves(); const w = sim.whereabouts(); saw("@world/x/position", w.at[0]); saw("@world/y/position", w.at[1]); saw("@world/z/position", w.at[2]); saw("@world/ground/speed", w.speed); };
    look(false);
    seen();
    for (let f = 0; f < count; f++) {
      for (const id of ids) {
        const r = sim.read(id);
        (values[`${id}/position`] ??= []).push(r.position);
        (values[`${id}/speed`] ??= []).push(r.speed);
      }
      for (const id of Object.keys(sums)) { (values[id] ??= [NaN]).push(sums[id]! / every); sums[id] = 0; }
      const m = sim.moves();
      moving.forEach((x, k) => groups[k]!.moves.push(...m[x.i]!.map((v) => Number(v.toPrecision(9)))));
      energy.push(sim.energy());
      if (model.stand) { const w = sim.whereabouts(); end = w; for (const [id, v] of [["x/position", w.at[0]], ["y/position", w.at[1]], ["z/position", w.at[2]], ["ground/speed", w.speed]] as const) (values[`@world/${id}`] ??= []).push(v); }
      if (model.setup.surfaces.length || model.setup.world) { const d = sim.overlap(); if (d && d.mm > deepest.mm) Object.assign(deepest, d, { at: sim.time }); }
      if (f < count - 1) for (let i = 0; i < every; i++) { sim.step(); look(true); if (i === every - 1) seen(); }
      if (o.patience && o.now && o.now() - t0 > o.patience) throw new Error(`the run took longer than ${Math.round(o.patience / 1000)} s and was stopped at ${sim.time.toFixed(2)} s: make it shorter, or the step longer`);
      o.onProgress?.(share[0] + ((share[1] - share[0]) * f) / count);
    }
    // As good as nothing: a set little, or far less than the parts weigh when they are very light.
    const nothing: Record<string, number> = {}, least = (id: string, what: "motor" | "load" | "touch", weight: number) => { nothing[`${id}/${what}`] = Math.min(NOTHING[what], SLIGHT * weight); };
    for (const id of ids) { least(id, "motor", sim.heft(id)); least(id, "load", sim.weight(id)); }
    for (const t of model.setup.touch) least(t.id, "touch", sim.lighter(t.a, t.b));
    // The first frame has no force of its own, so it takes the next one's.
    for (const [k, v] of Object.entries(values)) if (isForce(k)) v[0] = v[1]!;
    return { groups, moving, values, peaks, broad, nothing, energy, fps, count, limited, past, inside, swings, steps: (count - 1) * every, deepest, round: sim.round, end };
  } finally { sim.close(); }
}

/** A choice: this part of a part's weight is as good as nothing to it. */
const SLIGHT = 0.005;
/** Choices: how far (part of it) the two runs' least and most may differ and still be given, and what is as good as nothing. */
const AGREE = 0.05;
const NOTHING: Record<MotionTrack["what"], number> = { position: 0.01, speed: 0.1, motor: 0.01, load: 0.001, touch: 0.001 };
/** Choices: how far (° or mm) past a stop, or (mm) into another part, still counts as stiff things giving a little. */
const GIVES = 0.1;
/**
 * Choices: past `GIVES` for longer than `PUSHES` (s) is no hit; nor is it past `HIT` when it goes over `SHALLOWER` (part of it) as deep as at
 * twice the step. The depth alone can't tell: the hits in 46 set-ups of one arm, on stops and on parts, were over in 7 ms, and went 0.3 to 0.81 as deep, by where in a step they fell.
 */
const HIT = 0.01, PUSHES = 0.02, SHALLOWER = 0.75;
/** A choice: how far (° or mm) past where it was told to be a motor may swing before it is said. */
const SWINGS = 1;

/** The whole study: the run, and one at twice its step to compare with. The finer one is kept. */
export function runModel(mj: MotionEngine, model: MotionModel, o: RunOptions): Omit<MotionResult, "at" | "by" | "madeFrom" | "schemaVersion" | "shapes"> {
  const step = o.step ?? MOTION_STEP;
  const coarse = once(mj, model, 2 * step, o, [0, 0.33]), fine = once(mj, model, step, o, [0.33, 1]);
  const s = model.setup, dofs = model.groups.flatMap((g) => g.dofs), nameOf = (id: string) => model.joints.find((j) => j.id === id)?.label ?? id;
  const r3 = (x: number) => `${Number(x.toPrecision(3))}`;
  // A motor without a limit is stronger than anything here: what stands in its way must not just give.
  const endless = s.motors.filter((m) => m.limit === undefined && m.drive !== "torque");
  const notes: string[] = [];
  // A hit gives way for a moment, less at a finer step. What a motor without a limit pushes on stays there, or goes as deep at any step.
  const pushed = (now: Over, twice: Over | undefined) => endless.length > 0 && (now.long > PUSHES || (now.long > HIT && now.by > SHALLOWER * (twice?.by ?? 0)));
  const by = endless.map((m) => nameOf(m.joint)).join(", ");
  for (const [id, p] of Object.entries(fine.past)) {
    if (p.by <= GIVES) continue;
    const j = model.joints.find((x) => x.id === id)!, words = `${j.label} went ${r3(p.by)}${unitOf(j) === "°" ? "°" : " mm"} past its stop at ${r3(p.at)} s`;
    if (pushed(p, coarse.past[id])) throw new Error(`${words}, and not just for a moment: the motor on ${by} has no limit, so no stop can hold it. Give its limit, or a course that stays within the stops`);
    notes.push(`${words}: a stop gives a little here, more the harder it is hit or pushed.`);
  }
  for (const [id, p] of Object.entries(fine.inside)) {
    if (p.by <= GIVES) continue;
    const t = s.touch.find((x) => x.id === id)!, words = `${model.names[t.a]} and ${model.names[t.b]} stood ${r3(p.by)} mm inside each other at ${r3(p.at)} s`;
    if (pushed(p, coarse.inside[id])) throw new Error(`${words}, and not just for a moment: the motor on ${by} has no limit, so nothing in its way can hold it. Give its limit, or a course that stays clear`);
    notes.push(`${words}: touching gives a little here, more the harder they hit or push.`);
  }
  const tracks: MotionTrack[] = [];
  let agree: number | undefined;
  const track = (id: string, label: string, what: MotionTrack["what"], unit: string) => {
    const a = fine.peaks[id]!, b = coarse.peaks[id]!, w = fine.broad[id], v = fine.values[id]!, nothing = fine.nothing[id] ?? NOTHING[what];
    // Each side on its own: one can be a jolt or the braking, and the other sure. What is little beside a side that is sure is as good as nothing.
    const off = (k: "min" | "max") => Math.abs(a[k] - b[k]);
    const holds = (k: "min" | "max", size: number) => { const near = Math.max(nothing, AGREE * size); return off(k) <= near && (!isForce(id) || (!!w && Math.abs(a[k] - w[k]) <= near)); };
    const sure = { min: holds("min", Math.abs(a.min)), max: holds("max", Math.abs(a.max)) };
    if (sure.max && !sure.min) sure.min = holds("min", Math.abs(a.max));
    else if (sure.min && !sure.max) sure.max = holds("max", Math.abs(a.min));
    const size = Math.max(sure.min ? Math.abs(a.min) : 0, sure.max ? Math.abs(a.max) : 0);
    if (isForce(id) && size > nothing) agree = Math.max(agree ?? 0, Math.max(sure.min ? off("min") : 0, sure.max ? off("max") : 0) / size);
    tracks.push({ id, label, what, unit, ...(sure.min ? { min: a.min, minAt: a.minAt } : {}), ...(sure.max ? { max: a.max, maxAt: a.maxAt } : {}), last: v[v.length - 1]! });
  };
  for (const j of model.joints) {
    if (j.closes || j.kind === "ball") continue;
    const u = unitOf(j);
    track(`${j.id}/position`, j.label, "position", u);
    track(`${j.id}/speed`, j.label, "speed", `${u}/s`);
    if (fine.values[`${j.id}/motor`]) track(`${j.id}/motor`, `motor on ${j.label}`, "motor", effortUnit(j));
    track(`${j.id}/load`, `what ${j.label} carries`, "load", "N");
    const motor = s.motors.find((m) => m.joint === j.id), at = (fine.limited[j.id] ?? 0) / fine.steps;
    if (motor?.limit !== undefined && motor.drive !== "torque" && at > 0) notes.push(`The motor on ${j.label} was at its limit (${motor.limit} ${effortUnit(j)}) for ${Math.round(100 * at) || "under 1"} % of the run: it can lag behind what it is told then, or not hold.`);
    const w = fine.swings.find((x) => x.id === j.id);
    if (w && w.by > SWINGS) notes.push(`${j.label} swung ${r3(w.by)}${u === "°" ? "°" : " mm"} past where it was told to be, at ${r3(w.at)} s: how a real motor brakes is its maker's, and isn't here.${motor!.top === undefined ? ` Give how fast it ${j.kind === "slide" ? "moves" : "turns"} at most ("no faster than").` : ""}`);
    const p = fine.peaks[`${j.id}/speed`]!, turn = Math.max(-p.min, p.max) / fine.fps;
    if (j.kind === "turn" && turn > 90) notes.push(`${j.label} turns up to ${r3(turn)}° from one picture to the next, so playing it can't show how it turns.`);
  }
  for (const m of endless) if (m.drive === "speed" || typeof m.value !== "number") notes.push(`The motor on ${nameOf(m.joint)} changes speed at once, which would take an endless torque for a moment. How much a real one gives there isn't told by this run: give its limit.`);
  if (fine.end) {
    const name = model.names[model.groups[model.body]!.parts[0]!]!, e = fine.end;
    for (const [k, w] of [["x", "along x in the world"], ["y", "along y in the world"], ["z", "along z in the world"]] as const) track(`@world/${k}/position`, `${name} ${w}`, "position", "mm");
    track("@world/ground/speed", `${name} over the ground`, "speed", "mm/s");
    notes.push(`In the world its middle of mass ends at (${e.at.map((x) => Math.round(x)).join(", ")}) mm, its front looking to ${Math.round(e.heading)}°.`);
  }
  if (fine.round.length) notes.push(`Taken as true cylinders where they touch, since they are round about the joint they turn on: ${fine.round.map((x) => `${model.names[x.part]} (${r3(x.across)} mm across, ${r3(x.wide)} mm wide)`).join(", ")}.`);
  if (fine.deepest.mm > GIVES) notes.push(`${fine.deepest.a} and ${fine.deepest.b} stood ${r3(fine.deepest.mm)} mm inside each other at ${r3(fine.deepest.at)} s: touching gives a little here, more the harder they hit or push.`);
  s.touch.forEach((t) => track(`${t.id}/touch`, `${model.names[t.a]} on ${model.names[t.b]}`, "touch", "N"));

  // How far the coarser run was from the kept one, at the same times.
  let check: MotionResult["check"], worst = -1;
  const compare = (label: string, unit: "°" | "mm", at: (r: typeof fine, k: number) => number[], how: (a: number[], b: number[]) => number) => {
    for (let i = 0; i < fine.count; i++) {
      const p = (i / fine.fps) * coarse.fps, k = Math.min(coarse.count - 1, Math.floor(p + 1e-9)), x = at(coarse, k), y = at(coarse, Math.min(coarse.count - 1, k + 1)), w = Math.max(0, p - k);
      const off = how(at(fine, i), x.map((v, n) => v + (y[n]! - v) * w)), bad = off / (unit === "°" ? 1 : 0.5);
      if (bad > worst) { worst = bad; check = { step: 2 * step, joint: label, off, unit, at: i / fine.fps }; }
    }
  };
  for (const j of model.joints) if (fine.values[`${j.id}/position`]) compare(j.label, unitOf(j), (r, k) => [r.values[`${j.id}/position`]![k]!], (a, b) => Math.abs(a[0]! - b[0]!));
  fine.moving.forEach(({ g }, n) => {
    if (!g.loose && !g.dofs.some((d) => d.kind === "ball")) return;
    const c = g.mass!.centre.map((x) => x * 1e3) as Vec3, label = model.names[g.parts[0]!]!, move = (r: typeof fine, k: number) => r.groups[n]!.moves.slice(7 * k, 7 * k + 7);
    const place = (r: typeof fine, k: number) => { const m = move(r, k); return applyPoint({ translate: m.slice(0, 3) as Vec3, rotate: m.slice(3) as [number, number, number, number] }, c); };
    if (g.loose) compare(label, "mm", place, (a, b) => Math.hypot(...a.map((x, i) => x - b[i]!)));
    // Between two frames' turns, either sign means the same turn.
    compare(label, "°", (r, k) => move(r, k).slice(3), (a, b) => (2 * Math.acos(Math.min(1, Math.abs(a.reduce((q, x, i) => q + x * b[i]!, 0)) / (Math.hypot(...b) || 1)))) / DEG);
  });
  if (check && agree !== undefined) check.forces = agree;

  let energy: MotionResult["energy"];
  if (!s.motors.length && !s.dampers.length && !s.touch.length && !s.surfaces.length && !s.world && !dofs.some((d) => d.range)) {
    const total = fine.energy.map((e) => e.still + e.moving), swing = Math.max(...fine.energy.map((e) => e.moving));
    if (swing > 0) energy = { off: (Math.max(...total) - Math.min(...total)) / swing };
  }
  if (tumbles(model, fine)) notes.push("A part here turns about more than one axis. The calculation itself slows such turning down: a block spinning freely at 3 turns a second lost a fifth of its energy in 20 s in a check.");
  return { seconds: (fine.count - 1) / fine.fps, step, fps: fine.fps, engine: `MuJoCo ${mj.mj_versionString()}`, tracks, ...(check ? { check } : {}), ...(energy ? { energy } : {}), notes, frames: { count: fine.count, groups: fine.groups, values: Object.fromEntries(Object.entries(fine.values).map(([k, v]) => [k, v.map((x) => Number(x.toPrecision(6)))])) } };
}

/** Whether something turned about more than one axis: a loose part or one on a ball that turned, or two joints across each other. */
function tumbles(model: MotionModel, r: ReturnType<typeof once>): boolean {
  const swept = (id: string) => { const p = r.peaks[`${id}/position`]; return !!p && p.max - p.min > 5; };
  return r.moving.some(({ g }, n) => {
    if (g.loose || g.dofs.some((d) => d.kind === "ball")) { const m = r.groups[n]!.moves; for (let k = 6; k < m.length; k += 7) if (Math.abs(m[k]!) < Math.cos((5 * DEG) / 2)) return true; }
    const axes: Vec3[] = [];
    for (let x: typeof g | undefined = g; x; x = x.parent >= 0 ? model.groups[x.parent] : undefined) for (const d of x.dofs) if (d.kind === "turn" && swept(d.id)) axes.push(d.axis);
    return axes.some((a, i) => axes.slice(i + 1).some((b) => Math.abs(dot(a, b)) < 0.999));
  });
}
