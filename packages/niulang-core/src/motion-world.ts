/**
 * An assembly that moves in a world (Niulang 0270). Any assembly can be a world: floor, ramps and boxes are its parts, and
 * its own Motion says what stands still, what is loose, weighs and rubs. Another one's Motion names it. Portable, no engine.
 *
 *  - **One model of both** (`inWorld`): the world's parts, mates and setup join the moving assembly's, named `@world/…`, where
 *    they stand as seen from it. So joints, motors and frames keep their names and places, whatever world it is in.
 *  - **Surfaces**: what touches everything, instead of pair by pair. In a world that is every part of both; the moving
 *    assembly doesn't touch itself, so a wheel may stand inside its fender.
 *  - **Friction** is one number for two things. Of two that both have one the smaller counts, else the one given; none
 *    given: they slide freely. MuJoCo does it by itself: `priority` and `fricmix="min"` ("Contact parameters" in its
 *    documentation). Friction against rolling and against turning on the spot isn't here: nobody has given it.
 *  - **Wheels are round.** A drawn wheel has flat facets, on which it would bump along. A surface that is round about the
 *    joint it turns on becomes the engine's own cylinder.
 *  - **Driving by hand** (`DriveSim`): which motor turns which wheel is read from where they are.
 */
import type { Transform, Vec3 } from "./format.ts";
import type { AssemblyView } from "./api.ts";
import { add, applyDir, applyPoint, compose, cross, dot, inverse, len, norm, rotate, scale, sub } from "./geom.ts";
import type { MateDraftWithId } from "./mates.ts";
import type { MotionModel, TouchPiece } from "./motion-model.ts";
import type { MotionCourse, MotionSetup } from "./motion.ts";
import { type MotionEngine, MotionSim } from "./motion-sim.ts";

export const upOf = (s: Pick<MotionSetup, "gravity">): Vec3 => norm(scale(s.gravity ?? [0, 0, -1], -1));

// ── Surfaces ───────────────────────────────────────────────────────────────────────────────────────

/** Before the endless floor in a list of parts. */
export const FLOOR = "\u0000floor";
/** The surface a part belongs to: its own, else that of the nearest placed assembly round it. */
export const surfaceOf = (s: Pick<MotionSetup, "surfaces">, part: string) => s.surfaces.filter((x) => part === x.part || part.startsWith(`${x.part}/`)).sort((a, b) => b.part.length - a.part.length)[0];
/** Whether a part touches everything: it is a surface, or there is a world. */
export const touchesAll = (s: Pick<MotionSetup, "surfaces" | "world">, part: string): boolean => !!s.world || !!surfaceOf(s, part);
/** Parts of one family never touch each other: the outermost surface they are in; with a world the assembly itself, and each part placed there. */
export function familyOf(s: Pick<MotionSetup, "surfaces" | "world">, part: string): string | undefined {
  if (s.world) return isWorlds(part) ? `${WORLD}${part.slice(WORLD.length).split("/")[0]}` : "";
  return s.surfaces.filter((x) => part === x.part || part.startsWith(`${x.part}/`)).sort((a, b) => a.part.length - b.part.length)[0]?.part;
}

const STILL = 30, OWN = 29, ALL = 0x7fffffff;
/** How many surfaces may have parts that move against each other: the engine tells them apart by bits. */
export const FAMILIES = OWN - 1;
/** Which bits each part's shapes have (contype, conaffinity); a part that is no surface has none. */
export function touchBits(m: MotionModel): { bits: Map<string, [number, number]>; families: number } {
  const bits = new Map<string, [number, number]>(), own = new Map<string, number>();
  for (const p of Object.keys(m.groupOf)) {
    const f = familyOf(m.setup, p);
    if (f === undefined) continue;
    if (m.groups[m.groupOf[p]!]!.still) { bits.set(p, [1 << STILL, ALL & ~(1 << STILL)]); continue; }
    const groups = new Set(Object.keys(m.groupOf).filter((q) => familyOf(m.setup, q) === f).map((q) => m.groupOf[q]));
    // One that moves as one can't touch itself anyway.
    if (groups.size === 1) { bits.set(p, [1, ALL]); continue; }
    if (!own.has(f)) own.set(f, own.size + 1);
    const b = 1 << own.get(f)!;
    bits.set(p, [b, ALL & ~b]);
  }
  return { bits, families: own.size };
}
const n = (x: number) => (Object.is(x, -0) ? "0" : String(x));
export const rubXml = (friction: number | undefined): string => (friction ? `condim="3" friction="${n(friction)} 0.005 0.0001" priority="2"` : `condim="1" friction="0 0 0" priority="${friction === undefined ? 1 : 2}"`);
/** Every part whose shape is needed: named in a pair, or a surface. */
export const touchingParts = (s: MotionSetup, parts: readonly string[]): string[] => parts.filter((p) => s.touch.some((t) => t.a === p || t.b === p) || touchesAll(s, p));

// ── Round wheels ───────────────────────────────────────────────────────────────────────────────────

/** Choices: how round (least over most reach, all around) counts as round, and how near the most a wheel's tread is. A cylinder drawn with 20 flats has 0.988. */
const ROUND = 0.985, TREAD = 0.98;
/** What is round about an axis: its radius, and where along the axis it has it. */
export function roundAbout(points: ArrayLike<number>, axis: Vec3, at: Vec3): { radius: number; from: Vec3; to: Vec3 } | undefined {
  const a = norm(axis), x = norm(Math.abs(a[0]) < 0.9 ? cross(a, [1, 0, 0]) : cross(a, [0, 1, 0])), y = cross(a, x), N = 72;
  const reach = new Float64Array(N).fill(-Infinity), list: { r: number; h: number }[] = [];
  let radius = 0;
  for (let i = 0; i < points.length; i += 3) {
    const p = sub([points[i]!, points[i + 1]!, points[i + 2]!], at), u = dot(p, x), v = dot(p, y), r = Math.hypot(u, v);
    list.push({ r, h: dot(p, a) });
    radius = Math.max(radius, r);
  }
  // Only what is out there decides.
  for (let i = 0; i < points.length; i += 3) {
    if (list[i / 3]!.r < TREAD * radius) continue;
    const p = sub([points[i]!, points[i + 1]!, points[i + 2]!], at), u = dot(p, x), v = dot(p, y);
    for (let k = 0; k < N; k++) { const f = (2 * Math.PI * k) / N; reach[k] = Math.max(reach[k]!, u * Math.cos(f) + v * Math.sin(f)); }
  }
  if (!(radius > 0) || Math.min(...reach) < ROUND * radius) return undefined;
  let lo = Infinity, hi = -Infinity;
  for (const p of list) if (p.r > TREAD * radius) { lo = Math.min(lo, p.h); hi = Math.max(hi, p.h); }
  return hi - lo > 1e-3 * radius ? { radius, from: add(at, scale(a, lo)), to: add(at, scale(a, hi)) } : undefined;
}
/** The cylinder a surface that turns on one joint is, if it is one. A part named in a touching pair keeps its own shape. */
export function wheelShape(m: MotionModel, part: string, points: ArrayLike<number>): TouchPiece | undefined {
  const g = m.groups[m.groupOf[part]!]!, d = g.dofs.length === 1 && g.dofs[0]!.kind === "turn" ? g.dofs[0]! : undefined;
  if (!d || !touchesAll(m.setup, part) || m.setup.touch.some((t) => t.a === part || t.b === part)) return undefined;
  const r = roundAbout(points, d.axis, d.at);
  return r && { part, points: [...r.from, ...r.to], round: r.radius };
}

// ── Into a world ───────────────────────────────────────────────────────────────────────────────────

/** Before the ids of a world's parts, mates and joints. */
export const WORLD = "@world/";
export const isWorlds = (part: string): boolean => part.startsWith(WORLD);

/** The turn that brings one direction onto another. */
export function onto(a: Vec3, b: Vec3): Transform["rotate"] {
  const w = 1 + dot(a, b);
  if (w < 1e-9) { const p = norm(cross(a, Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])); return [p[0], p[1], p[2], 0]; }
  const c = cross(a, b), l = Math.hypot(...c, w);
  return [c[0] / l, c[1] / l, c[2] / l, w / l];
}
/** The world's own directions: up, and the two along the ground that ° are counted from and towards. */
export function ground(up: Vec3): { x: Vec3; y: Vec3 } {
  const e: Vec3 = Math.abs(up[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], x = norm(sub(e, scale(up, dot(e, up))));
  return { x, y: cross(up, x) };
}
/** Where an assembly stands in its world: from its drawing's places to the world's. `low`: how far its lowest point is under its zero there. */
export function standIn(setup: MotionSetup, worlds: Pick<MotionSetup, "gravity">, points: ArrayLike<number> = []): Transform {
  const w = setup.world!, up = upOf(worlds), own = upOf(setup), { x, y } = ground(up), f0 = sub(w.front, scale(own, dot(w.front, own)));
  if (len(f0) < 1e-3 * len(w.front) || !(len(w.front) > 0)) throw new Error("its front can't be straight up or down: give another direction");
  const stand = onto(own, up), f = rotate(stand, norm(f0)), a = (w.turn * Math.PI) / 180 - Math.atan2(dot(f, y), dot(f, x)), h = Math.sin(a / 2);
  const q = compose({ translate: [0, 0, 0], rotate: [up[0] * h, up[1] * h, up[2] * h, Math.cos(a / 2)] }, { translate: [0, 0, 0], rotate: stand }).rotate;
  let low = Infinity;
  for (let i = 0; i < points.length; i += 3) low = Math.min(low, dot(rotate(q, [points[i]!, points[i + 1]!, points[i + 2]!]), up));
  return { translate: Number.isFinite(low) ? sub(w.at, scale(up, low)) : [...w.at], rotate: q };
}
/** The lowest a piece reaches along `up`. */
export function lowest(p: TouchPiece, up: Vec3): number {
  let low = Infinity;
  for (let i = 0; i < p.points.length; i += 3) low = Math.min(low, dot([p.points[i]!, p.points[i + 1]!, p.points[i + 2]!], up));
  if (p.round === undefined) return low;
  const a = dot(norm(sub(p.points.slice(3, 6) as Vec3, p.points.slice(0, 3) as Vec3)), up);
  return low - p.round * Math.sqrt(Math.max(0, 1 - a * a));
}

export interface Mover { view: AssemblyView; mates: readonly MateDraftWithId[]; setup: MotionSetup }
/** The assembly with its world around it, as one input for `translateMotion`: the world's things under `@world/`, seen from the assembly. */
export function inWorld(a: Mover, w: Mover, stand: Transform): Mover & { stand: Transform } {
  const at = inverse(stand), id = (x: string) => `${WORLD}${x}`, end = <T extends { instance: string }>(e: T): T => ({ ...e, instance: id(e.instance) });
  const joints = <T extends { id: string; joint: string }>(l: readonly T[]) => l.map((x) => ({ ...x, id: id(x.id), joint: id(x.joint) })), s = a.setup, c = w.setup;
  return {
    stand,
    view: { ...a.view, instances: [...a.view.instances, ...w.view.instances.map((i) => ({ ...i, id: id(i.id), ...(i.in ? { in: id(i.in) } : {}), transform: compose(at, i.transform) }))] },
    mates: [...a.mates, ...w.mates.map((m) => ({ ...m, id: id(m.id), a: end(m.a), ...(m.b ? { b: end(m.b) } : {}), ...(m.a2 ? { a2: end(m.a2) } : {}), ...(m.b2 ? { b2: end(m.b2) } : {}), ...("in" in m && m.in ? { in: id(m.in as string) } : {}) }))],
    setup: {
      ...s,
      gravity: c.gravity && applyDir(at, c.gravity), ...(c.floor ? { floor: c.floor } : { floor: undefined }),
      motors: [...s.motors, ...joints(c.motors)], springs: [...s.springs, ...joints(c.springs)], dampers: [...s.dampers, ...joints(c.dampers)],
      touch: [...s.touch, ...c.touch.map((t) => ({ ...t, id: id(t.id), a: id(t.a), b: id(t.b) }))],
      limits: [...s.limits, ...c.limits.map((l) => ({ ...l, joint: id(l.joint) }))],
      release: [...s.release, ...c.release.map(id)], held: [...s.held, ...c.held.map(id)],
      masses: [...s.masses, ...c.masses.map((m) => ({ ...m, part: id(m.part) }))], surfaces: [...s.surfaces, ...c.surfaces.map((m) => ({ ...m, part: id(m.part) }))],
    },
  };
}

// ── Driving ────────────────────────────────────────────────────────────────────────────────────────

/** Up, to the front and to the left, in the moving assembly's own directions. */
export function sides(m: MotionModel): { up: Vec3; front: Vec3; left: Vec3 } | undefined {
  if (!m.setup.world || !m.stand) return undefined;
  const up = applyDir(inverse(m.stand), m.up!), f = m.setup.world.front, front = norm(sub(f, scale(up, dot(f, up))));
  return { up, front, left: cross(up, front) };
}
/** `full`: the most its motor is told in Motion's rows, which is what full speed (or a full turn of the front wheels) means. */
export interface Driven { joint: string; label: string; does: "wheel" | "steer"; side: "left" | "right" | "middle"; way: 1 | -1; full: number; drive: "angle" | "speed" | "torque"; top?: number }
const most = (c: MotionCourse) => (typeof c === "number" ? Math.abs(c) : Math.max(...c.map((p) => Math.abs(p[1]))));

/**
 * What each motor does when driven: one that turns about the line from right to left is a wheel, one told an angle about
 * the upright steers. Others keep to their course. `blocked`: why it can't be driven, in words.
 */
export function drivenBy(m: MotionModel): { driven: Driven[]; blocked: string[] } {
  const s = sides(m), driven: Driven[] = [], g = m.groups[m.body], body = m.body, no = (...blocked: string[]) => ({ driven, blocked });
  if (!s) return no("it isn't in a world yet: choose one");
  if (!g?.mass) return no("its mass isn't known");
  const under = (i: number): boolean => i === body || (m.groups[i]!.parent >= 0 && under(m.groups[i]!.parent)), blocked: string[] = [];
  for (const x of m.setup.motors) {
    const i = m.groups.findIndex((k) => k.dofs.some((d) => d.id === x.joint)), d = m.groups[i]?.dofs.find((k) => k.id === x.joint), label = m.joints.find((j) => j.id === x.joint)?.label ?? x.joint;
    if (!d || d.kind !== "turn" || !under(i)) continue;
    const across = dot(d.axis, s.left), upright = dot(d.axis, s.up), full = most(x.value);
    const steers = x.drive === "angle" && Math.abs(upright) > 0.9, wheel = x.drive !== "angle" && Math.abs(across) > 0.9;
    if (!steers && !wheel) continue;
    const off = dot(sub(d.at, scale(g.mass.centre, 1e3)), s.left);
    if (!(full > 0)) { blocked.push(`the motor on ${label} is told 0, so full speed isn't known: give what it does at full`); continue; }
    if (steers && x.limit === undefined && x.top === undefined) { blocked.push(`the motor on ${label} steers and has no limit and no top speed: give one of them`); continue; }
    // Rolling to the front turns a wheel about the line to its left. Within half a mm of the middle is neither side (a choice).
    driven.push({ joint: x.joint, label, does: steers ? "steer" : "wheel", side: Math.abs(off) < 0.5 ? "middle" : off > 0 ? "left" : "right", way: (steers ? upright : across) > 0 ? 1 : -1, full, drive: x.drive, ...(x.top !== undefined ? { top: x.top } : {}) });
  }
  if (!blocked.length && !driven.some((x) => x.does === "wheel")) blocked.push("no motor turns a wheel: give a motor (speed or torque) to a joint that turns about the line from left to right");
  return { driven, blocked };
}

/** Both from −1 to 1; `turn` above 0 is to the right. */
export interface Steering { forward: number; turn: number }
export interface DriveState {
  /** s of the simulation. */
  t: number;
  /** Each moving group's displacement from the design, as a frame of a run has it. */
  groups: { parts: string[]; move: number[] }[];
  /** Which of them is its body. */
  body: number;
  /** In the world: its middle of mass (mm), which way its front looks (° from x, to the left), and how fast it goes over the ground (mm/s). */
  at: Vec3; heading: number; speed: number;
  /** The world's parts it runs into now (not what it stands on). */
  touches: string[];
  steering: Steering;
}

/**
 * Choices for a drive by hand, so that it keeps up with the clock: a step (s) four times a run's, and touching that gives a
 * little more (MuJoCo's solimp; a run has 0.9999). Measured 2026-12-30, a car among ten loose boxes, a second of driving:
 * 1.4 s of computing with a run's touching at 1 ms, 0.37 s with these.
 */
export const DRIVE_STEP = 0.002;
const EASY = [0.95, 0.99] as const;

export class DriveSim {
  readonly sim: MotionSim;
  readonly driven: Driven[];
  private steering: Steering = { forward: 0, turn: 0 };
  constructor(mj: MotionEngine, model: MotionModel, pieces: readonly TouchPiece[], step = DRIVE_STEP) {
    const d = drivenBy(model);
    if (d.blocked.length) throw new Error(`It can't be driven yet: ${d.blocked.join("; ")}`);
    this.driven = d.driven;
    this.sim = new MotionSim(mj, model, step, pieces);
    for (let g = 0; g < this.sim.m.ngeom; g++) EASY.forEach((x, k) => { this.sim.m.geom_solimp[5 * g + k] = x; });
    const deep = this.sim.overlap();
    if (deep) { this.close(); throw new Error(`${deep.a} and ${deep.b} already stand ${Number(deep.mm.toPrecision(2))} mm inside each other: move one of them`); }
    this.steer(this.steering);
  }
  steer(s: Steering): void {
    const lim = (x: number) => (Number.isFinite(x) ? Math.max(-1, Math.min(1, x)) : 0), forward = lim(s.forward), turn = lim(s.turn), steers = this.driven.some((d) => d.does === "steer");
    this.steering = { forward, turn };
    for (const d of this.driven) {
      if (d.does === "steer") { this.sim.setMotor(d.joint, { angle: -d.way * turn * d.full, ...(d.top !== undefined ? { speed: d.top } : {}) }); continue; }
      // Without wheels that steer, one side turns faster than the other, as on a car with two motors.
      const x = d.way * d.full * lim(forward + (steers ? 0 : d.side === "left" ? turn : d.side === "right" ? -turn : 0));
      this.sim.setMotor(d.joint, d.drive === "torque" ? { torque: x } : { speed: x });
    }
  }
  step(seconds: number): number { return this.sim.step(seconds); }
  /** What it runs into now, by part. */
  touches(): string[] { return this.sim.touchedBy(this.sim.model.body); }
  state(): DriveState {
    const m = this.sim.model, moves = this.sim.moves();
    return { t: this.sim.time, groups: m.groups.flatMap((g, i) => (g.still ? [] : [{ parts: g.parts, move: moves[i]!.map((v) => Number(v.toPrecision(7))) }])), body: m.groups.slice(0, m.body).filter((g) => !g.still).length, ...this.sim.whereabouts(), touches: this.touches(), steering: { ...this.steering } };
  }
  close(): void { this.sim.close(); }
}
const r3 = (x: number) => `${Number(x.toPrecision(3))}`;
export const driveWords = (s: DriveState, nameOf: (part: string) => string): string =>
  `At ${s.t.toFixed(2)} s it is at (${s.at.map((x) => Math.round(x)).join(", ")}) mm, its front to ${Math.round(s.heading)}°, ${s.speed < 0.5 ? "standing" : `${r3(s.speed)} mm/s`}${s.touches.length ? `, touching ${s.touches.map(nameOf).join(", ")}` : ""}.`;

/** Where the camera is and looks once the part it is on has moved; its picture's top is towards what was up in the design. */
export function cameraAt(c: NonNullable<MotionSetup["camera"]>, move: Transform, up: Vec3): { position: Vec3; target: Vec3; up: Vec3 } {
  const position = applyPoint(move, c.at), look = norm(applyDir(move, c.look));
  return { position, target: add(position, scale(look, 100)), up: applyDir(move, up) };
}
