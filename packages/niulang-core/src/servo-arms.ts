/**
 * The arms of an Arduino's servos, moved in step with its live run (Q0066; the run's side is core's servo-load.ts). Each
 * assembly is one MotionSim; each servo is the motor on one of its joints. The engine is handed in, so this is portable.
 *
 * Every millisecond, for each servo:
 *  1. **The order.** A pulse says an angle every 20 ms. The motor is told a straight way from the last pulse's angle to
 *     the new one over the next 20 ms, so it isn't jerked at each pulse. The arm is therefore up to 20 ms late.
 *     A pulse within its dead band of the last one it followed changes nothing: a program's pulses vary by some µs.
 *  2. **Its strength**, for the supply it has at that moment: its stall torque standing still, falling to nothing at its
 *     speed without load. No supply, or no pulses: none, and the arm hangs free. (A real servo's gears hold some.)
 *  3. **Its load** is the mean, with its sign, of the torque over the last 20 ms. The current follows the size of that
 *     mean: the moment to moment torque goes both ways as the arm is sped up and slowed down between pulses, and the size
 *     of each would come out several times too high.
 */
import {
  type ArmDoing, type ArmEvent, type ArmsDriver, type ArmsState, CURRENT_WORDS, fellWords, freeSpeed, jointAt, loadedAmps, type LiveArm, type ServoArm, servoAt, type ServoData, type ServoMoved, type ServoNow, stallTorque, TORQUE_WORDS,
} from "@zhinu/core";
import type { MotionModel, TouchPiece } from "./motion-model.ts";
import { type MotionEngine, type MotionMoment, MotionSim } from "./motion-sim.ts";
import { MOTION_STEP, type MotionSetup } from "./motion.ts";

/** A pulse's usual period (s): the order's way and the load's mean are over it. */
const PERIOD = 0.02;
/** Choices. From here the servo has nothing left to give (part of its stall torque); slower than this it stands (deg/s). */
const ALL = 0.97, STANDS = 5;
/** Choices (deg): this far behind a servo without load is slowed, until it is this close again; a move worth telling; arrived. */
const BEHIND = 3, CAUGHT = 1.5, MOVE = 5, THERE = 1;
/** Events kept. */
const EVENTS = 12;
/** A choice (s): a supply that falls too low again within this is the same trouble, told once. */
const AGAIN = 1;

export interface ArmPlan extends Pick<ServoArm, "zero" | "way" | "joint"> { ref: string; data: ServoData; /** Which of `assemblies`. */ in: number }
/** A joint a DC motor turns (Q0150): it stands as designed at the run's start and follows the motor, whatever it carries. */
export interface WheelPlan extends Pick<ServoArm, "way" | "joint"> { ref: string; in: number }
export interface ArmsPlan {
  arms: ArmPlan[];
  wheels?: WheelPlan[];
  assemblies: { id: string; title: string; model: MotionModel; pieces: TouchPiece[] }[];
  notes: string[];
  /** s: how often the program and the arm wait for each other, and the engine's own step. */
  every?: number;
  step?: number;
}

/** The assembly's own setup with the servos' motors in place of any on those joints. */
export function withServos(setup: MotionSetup, arms: { ref: string; joint: string; motor?: boolean }[]): MotionSetup {
  return { ...setup, motors: [...setup.motors.filter((m) => !arms.some((a) => a.joint === m.joint)), ...arms.map((a) => (a.motor ? { id: `motor-${a.ref}`, joint: a.joint, drive: "speed" as const, value: 0 } : { id: `servo-${a.ref}`, joint: a.joint, drive: "angle" as const, value: 0, limit: 1 }))] };
}

interface S {
  /** The order: from, to (deg), the pulse it is from (s). */
  from: number; to: number; pulse: number;
  order: number;
  /** A servo without load told the same (deg). */
  free: number;
  /** The last 20 ms: torque, and the angle at the start of each step. */
  torque: Float64Array; angle: Float64Array; n: number;
  limp: boolean;
  doing: ArmDoing;
  /** A move being made: since when, from where, and when and at which order the servo without load arrived. */
  move?: { t: number; from: number; free?: { t: number; to: number } };
  most: number;
  amps?: number;
  volts: number;
  /** Its supply fell too low: how far (V), and when it last did (s). */
  fell?: { volts: number; t: number };
}
interface Saved { sims: MotionMoment[]; s: S[]; events: ArmEvent[] }

const w = (x: number, digits = 3) => `${Number(x.toPrecision(digits))}`;
const deg = (x: number) => `${Math.round(x) || 0}°`;

export class ServoArmsSim implements ArmsDriver {
  readonly every: number;
  readonly refs: readonly string[];
  readonly notes: readonly string[];
  private readonly plan: ArmsPlan;
  private readonly sims: MotionSim[] = [];
  private s: S[];
  private events: ArmEvent[] = [];
  private readonly n: number;

  constructor(mj: MotionEngine, plan: ArmsPlan) {
    this.plan = plan;
    this.every = plan.every ?? 0.001;
    this.n = Math.round(PERIOD / this.every);
    this.refs = [...plan.arms, ...(plan.wheels ?? [])].map((a) => a.ref);
    try {
      for (const a of plan.assemblies) {
        // Whole steps of the engine in each of ours, no longer than asked for: else its clock would run apart from the run's.
        const step = plan.step ?? a.model.setup.step ?? MOTION_STEP;
        const sim = new MotionSim(mj, a.model, this.every / Math.max(1, Math.ceil(this.every / step - 1e-9)), a.pieces);
        this.sims.push(sim);
        const deep = sim.overlap();
        if (deep) throw new Error(`${a.title}: ${deep.a} and ${deep.b} already stand ${w(deep.mm, 2)} mm inside each other (as the shapes used for touching): move them, or take that pair away in Motion`);
      }
    } catch (e) { this.close(); throw e; }
    this.s = plan.arms.map((a) => ({ from: a.zero, to: a.zero, pulse: -1, order: a.zero, free: a.zero, torque: new Float64Array(this.n), angle: new Float64Array(this.n), n: 0, limp: true, doing: "limp", most: 0, volts: 0 }));
    this.notes = [
      ...plan.arms.map((a) => {
        const joint = this.label(a), d = a.data, deadBand = d.dead === undefined ? " Its dead band isn't given, so it follows each µs the pulse varies by." : "";
        return `${a.ref} turns ${plan.assemblies[a.in]!.title} (${joint}), calculated by Motion in steps of ${w(this.every * 1000)} ms with the program. ${TORQUE_WORDS} ${d.stall && d.rest !== undefined ? CURRENT_WORDS : `${d.stall ? "Its current at rest" : "Its stall current"} isn't given, so what it draws under load isn't known: the circuit has its current without load.`}${deadBand}${d.torque!.length === 1 ? ` Its stall torque is given at ${w(d.torque![0]![0])} V only, so a sagging supply doesn't weaken it here.` : ""}`;
      }),
      ...(plan.wheels ?? []).map((a) => `${a.ref} turns ${plan.assemblies[a.in]!.title} (${this.label(a)}), at the speed the circuit gives it. The assembly only follows: what it weighs and touches doesn't slow ${a.ref}. For that, give the motor's part a load torque and a load inertia.`),
      ...(!plan.arms.length ? [] : ["A servo's arm is up to 20 ms late: it goes from one pulse's angle to the next in the time between them. Without power or pulses it hangs free; a real one's gears hold it back some, and how much nobody has given.",
      "Below the lowest voltage a servo's data sheet names it is taken as switched off, until its next pulse with enough of a supply: a real one may weaken first.",
      "A servo here brakes in time to stop at its angle, as long as it has the strength. A real one may swing past it, and data sheets don't say by how much."]),
      ...plan.notes,
    ];
  }

  /** Its dead band (deg). */
  private dead(d: ServoData): number { return ((d.dead ?? 0) * (d.angle![1] - d.angle![0])) / (d.pulse![1] - d.pulse![0]); }
  private label(a: Pick<ArmPlan, "in" | "joint">): string { return this.plan.assemblies[a.in]!.model.joints.find((j) => j.id === a.joint)?.label ?? a.joint; }
  private angleOf(a: ArmPlan): number { return servoAt(a, this.sims[a.in]!.read(a.joint).position); }

  start(): ServoMoved[] { return this.plan.arms.map((a) => ({ ref: a.ref, angle: this.angleOf(a), load: 0, ...((amps) => (amps === undefined ? {} : { amps }))(loadedAmps(a.data, 0, 0, false)) })); }

  step(t: number, servos: ReadonlyMap<string, ServoNow>): ServoMoved[] {
    const { every } = this, end = t + every;
    const now = this.plan.arms.map((a, i) => {
      const s = this.s[i]!, sv = servos.get(a.ref)!, angle = this.angleOf(a), sim = this.sims[a.in]!;
      // A pulse that gives no angle, or a supply that gives no figure, is no order: the arm hangs, and the motor isn't told a NaN.
      const target = sv.powered && Number.isFinite(sv.volts) && sv.target && Number.isFinite(sv.target.angle) ? sv.target : undefined, most = stallTorque(a.data, sv.volts)!, speed = freeSpeed(a.data, sv.volts)!;
      s.angle[s.n % this.n] = angle;
      s.most = most;
      s.volts = sv.volts;
      if (!target) {
        if (sv.fell !== undefined && !s.limp) {
          if (!s.fell || t - s.fell.t > AGAIN) this.tell({ t, ref: a.ref, text: `${fellWords(sv.fell, a.data)}: it lets go` });
          s.fell = { volts: sv.fell, t };
        }
        s.limp = true;
        s.order = s.free = angle;
        s.pulse = -1;
        delete s.move;
        sim.setMotor(a.joint, { angle: jointAt(a, angle) }, 0);
        return { a, s, sv, sim };
      }
      if (target.at !== s.pulse) {
        // The first pulse finds the arm wherever it hangs.
        s.from = s.limp ? angle : s.order;
        const was = s.to;
        if (s.limp || !(Math.abs(target.angle - was) <= this.dead(a.data))) s.to = target.angle;
        // Another angle: the servo without load has to get there too, unless pulses only tremble about the one it has reached.
        // Back the other way, or out of a stall by more than a tremble, is a new move from here.
        if (!s.limp && s.to !== was) {
          const back = Math.abs(s.to - angle) > THERE && Math.sign(s.to - angle) !== Math.sign(was - angle);
          if (s.doing === "stalled" ? back || Math.abs(s.to - was) > MOVE : s.move && back) { delete s.move; s.free = angle; }
          else if (s.move?.free && Math.abs(s.to - s.move.free.to) > Math.max(CAUGHT, this.dead(a.data) + THERE / 2)) delete s.move.free;
        }
        s.pulse = target.at;
        s.limp = false;
      }
      // Where the order is at the end of this step, which is what the motor works towards.
      s.order = s.from + (s.to - s.from) * Math.min(1, Math.max(0, (end - s.pulse) / PERIOD));
      s.free += Math.max(-speed * every, Math.min(speed * every, s.order - s.free));
      sim.setMotor(a.joint, { angle: jointAt(a, s.order), speed, fades: true }, most);
      return { a, s, sv, sim };
    });
    // A wheel is where its motor is at the end of this step: the speed for what is left of the way, so nothing adds up.
    for (const a of this.plan.wheels ?? []) {
      const sim = this.sims[a.in]!, turn = servos.get(a.ref)?.turn;
      sim.setMotor(a.joint, { speed: turn === undefined ? 0 : (a.way * turn - sim.read(a.joint).position) / every });
    }
    for (const sim of this.sims) sim.step(every);
    return now.map(({ a, s, sv, sim }) => {
      const r = sim.read(a.joint), angle = servoAt(a, r.position);
      s.torque[s.n % this.n] = a.way * r.torque;
      s.n++;
      const k = Math.min(s.n, this.n);
      let sum = 0;
      for (let i = 0; i < k; i++) sum += s.torque[i]!;
      const load = sum / k, speed = (angle - s.angle[s.n > this.n ? s.n % this.n : 0]!) / (k * every);
      this.look(end, a, s, angle, load, speed, r.speed);
      const amps = !sv.powered ? 0 : s.limp ? a.data.rest : loadedAmps(a.data, sv.volts, load, Math.abs(speed) > STANDS);
      if (amps === undefined) delete s.amps; else s.amps = amps;
      // Finer than a tenth of a mA changes nothing in the circuit but the work it takes.
      return { ref: a.ref, angle, load, ...(amps === undefined ? {} : { amps: Math.round(amps * 1e4) / 1e4 }) };
    });
  }

  /** What it is doing, and what of it is worth telling. */
  private look(t: number, a: ArmPlan, s: S, angle: number, load: number, speed: number, now: number): void {
    const was = s.doing, miss = s.to - angle, behind = Math.abs(s.free - angle);
    if (s.limp) { s.doing = "limp"; return; }
    const on = Math.sign(miss) * speed;
    if (Math.abs(load) >= ALL * s.most && on < STANDS && Math.abs(miss) > THERE) s.doing = "stalled";
    else if (behind > (was === "following" || was === "limp" ? BEHIND : CAUGHT)) s.doing = "slowed";
    else s.doing = "following";
    if (!s.move && Math.abs(miss) > MOVE) s.move = { t, from: angle };
    if (s.move && s.move.free === undefined && Math.abs(s.to - s.free) < THERE) s.move.free = { t, to: s.to };
    if (s.doing === "stalled" && was !== "stalled") this.tell({ t, ref: a.ref, text: `stalled at ${deg(angle)}, asked for ${deg(s.to)}: its load takes all of the ${w(s.most)} N·mm it has` });
    else if (was === "stalled" && s.doing !== "stalled") this.tell({ t, ref: a.ref, text: `moves again, at ${deg(angle)}` });
    // There, and too slow to be gone again within a pulse's period: a heavy arm on its way down can fly through.
    if (s.move && Math.abs(miss) < THERE && Math.abs(now) < THERE / PERIOD && Math.abs(s.to - s.order) < THERE / 10) {
      const { t: t0, from, free } = s.move, late = free === undefined ? 0 : t - free.t;
      if (Math.abs(s.to - from) >= MOVE) this.tell({ t, ref: a.ref, text: `reached ${deg(s.to)} from ${deg(from)} in ${w(t - t0)} s, ${late > 0.02 ? `${w(late, 2)} s later than without a load` : "as fast as without a load"}` });
      delete s.move;
    }
  }
  private tell(e: ArmEvent): void { this.events = [...this.events, e].slice(-EVENTS); }

  save(): Saved {
    return { sims: this.sims.map((x) => x.save()), events: this.events, s: this.s.map((x) => ({ ...x, torque: x.torque.slice(), angle: x.angle.slice(), ...(x.move ? { move: { ...x.move } } : {}) })) };
  }
  load(from: unknown): void {
    const o = from as Saved;
    this.sims.forEach((x, i) => x.restore(o.sims[i]!));
    this.events = o.events;
    this.s = o.s.map((x) => ({ ...x, torque: x.torque.slice(), angle: x.angle.slice(), ...(x.move ? { move: { ...x.move } } : {}) }));
  }

  state(): ArmsState {
    const arms: Record<string, LiveArm> = {};
    this.plan.arms.forEach((a, i) => {
      const s = this.s[i]!, angle = this.angleOf(a), behind = s.limp ? 0 : Math.abs(s.free - angle), k = Math.min(s.n, this.n);
      const load = k ? s.torque.subarray(0, k).reduce((x, y) => x + y, 0) / k : 0, part = s.most ? Math.min(1, Math.abs(load) / s.most) : 0;
      const takes = `its load takes ${Math.round(100 * part)} % of the ${w(s.most)} N·mm it has`;
      const low = a.data.torque![0]![0], high = a.data.torque!.at(-1)![0], out = low === high ? undefined : s.volts < low - 0.005 ? ["below", low] as const : s.volts > high + 0.005 ? ["above", high] as const : undefined;
      const words = { limp: s.fell && s.fell.t + PERIOD * 3 > this.sims[a.in]!.time ? `${fellWords(s.fell.volts, a.data)}: its arm hangs free` : "no power or no pulses: its arm hangs free", stalled: `stalled at ${deg(angle)}, asked for ${deg(s.to)}: ${takes}`, slowed: `slowed by its load, ${deg(behind)} behind: ${takes}`, following: `goes where it is asked: ${takes}` }[s.doing];
      arms[a.ref] = { assembly: this.plan.assemblies[a.in]!.id, joint: this.label(a), doing: s.doing, ...(s.most ? { most: s.most } : {}), behind, words: out && !s.limp ? `${words}. ${w(s.volts)} V is ${out[0]} the ${w(out[1])} V its stall torque is given from, so what it has there isn't known: it is calculated as at ${w(out[1])} V` : words };
    });
    const assemblies = this.plan.assemblies.map((x, i) => {
      const sim = this.sims[i]!, moves = sim.moves(), body = x.model.groups[x.model.body];
      // Only what stands in its world by itself is somewhere: an arm bolted down there isn't.
      const where = x.model.setup.world && x.model.stand && body?.loose ? sim.whereabouts() : undefined;
      return { ...(where ? { where: { at: where.at.map((v) => Math.round(v * 10) / 10) as [number, number, number], heading: Math.round(where.heading * 10) / 10, speed: Math.round(where.speed) } } : {}), assembly: x.id, title: x.title, groups: x.model.groups.flatMap((g, k) => (g.still ? [] : [{ parts: g.parts, move: moves[k]!.map((v) => Number(v.toPrecision(7))) }])) };
    });
    return { arms, assemblies, events: [...this.events] };
  }
  close(): void { for (const x of this.sims) x.close(); }
}
