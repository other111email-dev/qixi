/**
 * An assembly as the physics engine takes it (Niulang 0258): which parts move as one, the joints between them, their
 * masses, and the engine's own input text (MJCF). Portable: no engine here.
 *
 *  - **Parts that move as one**: a sub-assembly's parts it carries (`bodyOf`), parts held still, and any two groups whose
 *    mates leave them no movement against each other, over and over until nothing more joins. A placed part with a joint
 *    inside it (a potentiometer: one cell, several solids and an assembly of them) is such a sub-assembly: what its own
 *    mates leave free is a body of its own. What stands still in it stands still *in it*, not on this assembly's ground.
 *  - **Joints** are what the mates between two groups leave free, read from the mates' own rows (`mateResiduals`), not
 *    from their type: any set of mates that leaves a turn is a turning joint. Then **checked**: the joint is moved far
 *    (`TRY`), and the mates must still hold; the solver's free movements are only true for a tiny one. What fails is
 *    named and stops the run.
 *  - **Loops** (a four-bar): the groups form a tree from the ground; the pairs left over are closed as constraints. A
 *    pair closes only as a turn or a ball; one that could also slide is closed as a turn when that takes no movement
 *    from the whole (counted, `rankOf`).
 *  - **Couplings**: how far a coupling misses for a small movement of each joint gives its line between them, whatever
 *    carries the wheels.
 *
 * Everything is in assembly directions as it stands in the design: each group's frame is the assembly's own, so what
 * the engine says of a group is how far it has moved from the design.
 */
import type { AssemblyView } from "./api.ts";
import type { Transform, Vec3 } from "./format.ts";
import { add, applyDir, compose, cross, dot, IDENTITY, inverse, len, norm, rotate, scale, sub } from "./geom.ts";
import { activeMates, bodyOf, couplingMiss, couplingReady, eigSym, endWorld, flexibleParts, mateResiduals, type MateDraftWithId, type NestedMate, resolveMate } from "./mates.ts";
import { isCoupling } from "./couplings.ts";
import { combineMass, type MassPart } from "./outputs.ts";
import { FAMILIES, FLOOR, isWorlds, rubXml, surfaceOf, touchBits, upOf } from "./motion-world.ts";
import { GRAVITY } from "./strength-fem.ts";
import { type DriveTarget, type InnerLimit, makeDriver } from "./drive.ts";
import { courseAt, type JointKind, type MotionGroup, type MotionJoint, type MotionSetup } from "./motion.ts";

/** How far a joint is moved to see that its mates still hold (rad, mm), and by how much they may miss (mm): choices. */
const TRY = { rad: 0.7, mm: 5, miss: 1e-4 };
const DEG = Math.PI / 180;

/** What a part weighs: its bodies with their densities, or why that isn't known. */
export type PartMass = { bodies: MassPart[] } | { why: string };

export interface MotionInput {
  view: AssemblyView;
  /** The assembly's mates and its sub-assemblies'. */
  mates: readonly MateDraftWithId[];
  setup: MotionSetup;
  /** Limits stored for driving a joint, by `driveKey`. */
  driveLimits?: Record<string, { min: number; max: number }>;
  /** Those its sub-assemblies' own cells keep on what moves inside them. */
  innerLimits?: readonly InnerLimit[];
  /** By instance; asked only for what moves. */
  masses: Record<string, PartMass>;
  /** With a world (motion-world.ts `inWorld`): from the assembly's places to the world's. */
  stand?: Transform;
}

/** One movement of a group against the one that carries it, in metres and radians. */
interface Dof { id: string; kind: JointKind; axis: Vec3; at: Vec3; range?: [number, number] }
interface Group { parts: string[]; still: boolean; loose: boolean; parent: number; dofs: Dof[]; mass?: { kg: number; centre: Vec3; inertia: number[] } }
interface Closing { id: string; kind: "turn" | "ball"; a: number; b: number; at: Vec3; axis: Vec3 }
export interface MotionModel {
  groups: Group[];
  closings: Closing[];
  /** Σ of factor × position stays as it was. */
  couplings: { title: string; terms: { joint: string; factor: number }[] }[];
  joints: MotionJoint[];
  setup: MotionSetup;
  /** Group of each part. */
  groupOf: Record<string, number>;
  names: Record<string, string>;
  /** The group its own ground part is in: what carries the others, still or, in a world, loose. −1: there is none. */
  body: number;
  stand?: Transform;
  /** Up in the world's own directions. */
  up?: Vec3;
}
export interface MotionTranslation {
  model: MotionModel;
  groups: MotionGroup[];
  holding: { mate: string; title: string; words: string }[];
  noMass: { part: string; name: string; why: string }[];
  blocked: string[];
  /** Limits the person gave for driving a joint that can't be used here, in words. */
  unused: string[];
}

type Places = Record<string, Transform>;
/** A mate a sub-assembly's own cell keeps. */
const inner = (m: object) => "in" in m && !!m.in;
interface Free { slides: Vec3[]; turns: { w: Vec3; d: Vec3 }[]; c: Vec3; count: number }

/** What some rows leave a set of parts free to do, about a point. */
function freedom(rows: (ts: Places) => number[], places: Places, parts: readonly string[], c: Vec3): Free {
  const h = 1e-6, cols: number[][] = [];
  for (let j = 0; j < 6; j++) {
    const v: Vec3 = [0, 0, 0];
    v[j % 3] = h;
    const at = (s: number) => rows(shifted(places, parts, move(j < 3 ? scale(v, s) : [0, 0, 0], j < 3 ? [0, 0, 0] : scale(v, s), c)));
    const p = at(1), m = at(-1);
    cols.push(p.map((x, i) => (x - m[i]!) / (2 * h)));
  }
  const S = cols.map((a) => cols.map((b) => a.reduce((s, x, i) => s + x * b[i]!, 0)));
  const e = eigSym(S), top = Math.max(...e.values, 1e-12);
  const nulls = e.vectors.filter((_, i) => !(e.values[i]! > Math.max(1e-7, top * 1e-10))).map((v) => ({ w: [v[0]!, v[1]!, v[2]!] as Vec3, d: [v[3]!, v[4]!, v[5]!] as Vec3 }));
  // As the mate solver splits them: pure slides first, then the turns with those slides taken out.
  const g = nulls.length ? eigSym(nulls.map((x) => nulls.map((y) => 100 * dot(x.w, y.w)))) : { values: [], vectors: [] };
  const combo = (k: readonly number[]) => ({ w: nulls.reduce((s, b, i) => add(s, scale(b.w, k[i]!)), [0, 0, 0] as Vec3), d: nulls.reduce((s, b, i) => add(s, scale(b.d, k[i]!)), [0, 0, 0] as Vec3) });
  const slides: Vec3[] = [], turns: Free["turns"] = [];
  const less = (d: Vec3) => slides.reduce((x, t) => sub(x, scale(t, dot(x, t))), d);
  g.vectors.forEach((k, i) => { if (!(g.values[i]! > 1e-6)) { const d = less(combo(k).d); if (len(d) > 1e-6) slides.push(norm(d)); } });
  g.vectors.forEach((k, i) => { if (g.values[i]! > 1e-6) { const x = combo(k), n = len(x.w); turns.push({ w: scale(x.w, 1 / n), d: scale(less(x.d), 1 / n) }); } });
  return { slides, turns, c, count: nulls.length };
}

/** A small or large movement: a turn vector about a point, then a slide. */
function move(w: Vec3, d: Vec3, c: Vec3): Transform {
  const a = len(w), q: Transform["rotate"] = a < 1e-15 ? [0, 0, 0, 1] : [...scale(w, Math.sin(a / 2) / a), Math.cos(a / 2)] as Transform["rotate"];
  // For tiny turns sin keeps its digits; the unit part doesn't matter.
  return { rotate: q, translate: add(sub(c, rotate(q, c)), d) };
}
const shifted = (ts: Places, parts: readonly string[], m: Transform): Places => ({ ...ts, ...Object.fromEntries(parts.map((p) => [p, compose(m, ts[p]!)])) });

/** The displacement joints in order give, as the engine applies them: each in the frame the ones before have moved. */
function chain(dofs: readonly Dof[], q: readonly number[]): Transform {
  let t: Transform = IDENTITY;
  dofs.forEach((j, i) => {
    const x = q[i]!;
    // Written in the design's frame, the later joint moves first and is then carried by the earlier ones.
    t = compose(t, j.kind === "slide" ? { translate: scale(j.axis, x), rotate: [0, 0, 0, 1] } : move(scale(j.axis, x), [0, 0, 0], j.at));
  });
  return t;
}

/** The axis of a turn along `u`, out of what is free: where it is, or nothing when it also moves along itself. */
function axisOf(f: Free, u: Vec3): Vec3 | undefined {
  const k = f.turns.map((t) => dot(t.w, u)); // the turns' directions are square to each other
  const w = f.turns.reduce((s, t, i) => add(s, scale(t.w, k[i]!)), [0, 0, 0] as Vec3);
  if (len(sub(w, u)) > 1e-5) return undefined;
  const d = f.turns.reduce((s, t, i) => add(s, scale(t.d, k[i]!)), [0, 0, 0] as Vec3);
  return Math.abs(dot(d, u)) > 1e-5 ? undefined : add(f.c, cross(u, d));
}

/** The point every turn goes through. */
function ballOf(f: Free): Vec3 {
  // d(u) = q × u, but for what the slides take: least squares over x, y, z.
  const A: number[][] = [[1e-12, 0, 0], [0, 1e-12, 0], [0, 0, 1e-12]], b: number[] = [0, 0, 0];
  const out = (v: Vec3) => f.slides.reduce((x, t) => sub(x, scale(t, dot(x, t))), v);
  for (const u of [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[]) {
    const d = f.turns.reduce((s, t) => add(s, scale(t.d, dot(t.w, u))), [0, 0, 0] as Vec3);
    const cols = ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[]).map((q) => out(cross(q, u)));
    for (let i = 0; i < 3; i++) { b[i]! += dot(cols[i]!, d); for (let j = 0; j < 3; j++) A[i]![j]! += dot(cols[i]!, cols[j]!); }
  }
  const e = eigSym(A);
  const q = e.vectors.reduce<Vec3>((s, v, i) => (e.values[i]! < 1e-9 ? s : add(s, scale(v as unknown as Vec3, dot(v as unknown as Vec3, b as unknown as Vec3) / e.values[i]!))), [0, 0, 0]);
  return add(f.c, q);
}

/** A direction said the same way each time: along the largest of its parts, positive. */
const settled = (v: Vec3): Vec3 => { const k = [0, 1, 2].reduce((m, i) => (Math.abs(v[i]!) > Math.abs(v[m]!) + 1e-9 ? i : m), 0); return v[k]! < 0 ? scale(v, -1) : v; };

export function translateMotion(input: MotionInput): MotionTranslation {
  const { view, setup } = input;
  const places: Places = Object.fromEntries(view.instances.map((i) => [i.id, i.transform]));
  const names = Object.fromEntries(view.instances.map((i) => [i.id, i.alias]));
  const blocked: string[] = [];
  const all = activeMates(input.mates);
  const released = new Set(setup.release);
  for (const r of released) if (!all.some((m) => m.id === r)) blocked.push(`the mate let go (${r}) isn't there any more: take it out of the list`);
  const mates = all.filter((m) => !released.has(m.id)).sort((a, b) => (a.id < b.id ? -1 : 1));
  const flex = view.instances.some((i) => i.in) ? flexibleParts(view, mates) : new Set<string>();

  // ── Parts that move as one ──
  const up = new Map<string, string>(view.instances.map((i) => [i.id, i.id]));
  const top = (x: string): string => { let r = x; while (up.get(r) !== r) r = up.get(r)!; return r; };
  const join = (a: string, b: string) => { const x = top(a), y = top(b); if (x !== y) up.set(y, x); };
  for (const i of view.instances) join(bodyOf(view, flex, i.id), i.id);
  /** What everything else stands on: of the assembly, or of its world. On a floor without end nothing has to stand still: only what is grounded or held does. */
  const standsOn = (world: boolean): { id: string | undefined; still: boolean } => {
    const topLevel = view.instances.filter((i) => !i.in && isWorlds(i.id) === world), first = (topLevel.find((i) => i.view.item.cellKind !== "board") ?? topLevel[0])?.id;
    const grounded = mates.find((m) => m.mate === "ground" && !inner(m) && isWorlds(m.a.instance) === world)?.a.instance ?? (setup.floor && (world || !setup.world) ? setup.held.find((h) => isWorlds(h) === world && up.has(h)) : undefined);
    return { id: grounded ?? first, still: !!grounded || !setup.floor };
  };
  const own = standsOn(false), around = setup.world ? standsOn(true) : own, ground = own.id, groundFor = (part: string) => (isWorlds(part) ? around.id! : ground!), still = around.still ? around.id : undefined;
  if (!ground) return { model: { groups: [], closings: [], couplings: [], joints: [], setup, groupOf: {}, names, body: -1 }, groups: [], holding: [], noMass: [], blocked: [...blocked, "the assembly has no parts"], unused: [] };
  for (const h of setup.held) if (up.has(h)) join(groundFor(h), h); else blocked.push(`the part held still (${h}) isn't there any more: take it out of the list`);
  // What a sub-assembly holds still goes with that sub-assembly.
  for (const m of mates) if (m.mate === "ground") join(inner(m) ? (m as NestedMate).in : groundFor(m.a.instance), m.a.instance);

  const plain = mates.filter((m) => m.mate !== "ground" && m.b && !isCoupling(m.mate));
  const screws = mates.filter((m) => m.mate === "screw");
  const residual = new Map<string, (ts: Places) => { v: number; limit?: true }[]>();
  const used: MateDraftWithId[] = [];
  for (const m of [...plain, ...screws]) {
    try { residual.set(m.id, mateResiduals(view, m)); used.push(m); } catch (e) { blocked.push(`${m.title}: ${(e as Error).message}`); }
  }
  const rowsOf = (ms: readonly MateDraftWithId[]) => (ts: Places) => ms.flatMap((m) => residual.get(m.id)!(ts).filter((r) => !r.limit).map((r) => r.v));
  const partsOf = (g: string) => view.instances.filter((i) => top(i.id) === g).map((i) => i.id);
  const pairs = () => {
    const out = new Map<string, { a: string; b: string; mates: MateDraftWithId[] }>();
    for (const m of used) {
      const [x, y] = [top(m.a.instance), top(m.b!.instance)];
      if (x === y) continue;
      const k = [x, y].sort().join("\n"), p = out.get(k) ?? { a: x, b: y, mates: [] };
      p.mates.push(m);
      out.set(k, p);
    }
    return [...out.values()];
  };
  const middle = (ms: readonly MateDraftWithId[]): Vec3 => scale(ms.reduce((s, m) => add(s, add(endWorld(view, m.a, places).p, endWorld(view, m.b!, places).p)), [0, 0, 0] as Vec3), 1 / (2 * ms.length));
  type Pair = ReturnType<typeof pairs>[number] & { free: Free };
  let edges: Pair[] = [];
  for (let again = true; again; ) {
    again = false;
    edges = pairs().map((p) => ({ ...p, free: freedom(rowsOf(p.mates), places, partsOf(p.a), middle(p.mates)) }));
    for (const p of edges) if (p.free.count === 0) { join(p.a, p.b); again = true; }
  }

  // ── The joint of a pair: `child` against `on` ──
  const wants = new Set([...setup.motors, ...setup.springs, ...setup.dampers, ...setup.limits].map((x) => x.joint));
  const idOf = (p: Pair, what: string) => (p.free.count === 1 || p.free.turns.length === 3 && !p.free.slides.length ? p.mates[0]!.id : `${p.mates[0]!.id}:${what}`);
  const holds = (p: Pair, child: string, dofs: Dof[]): boolean => {
    const rows = rowsOf(p.mates), kids = partsOf(child), was = rows(places);
    for (const s of [[1, 0.6, -0.8, 0.5, 0.9, -0.7], [-0.7, -1, 0.5, -0.9, 0.4, 0.8], [0.3, 0.8, 1, 0.7, -1, -0.4]]) {
      const now = rows(shifted(places, kids, chain(dofs.flatMap((d) => (d.kind === "ball" ? ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[]).map((axis) => ({ ...d, kind: "turn" as const, axis })) : [d])), dofs.flatMap((d) => (d.kind === "ball" ? [0, 0, 0] : [0])).map((_, i) => s[i]! * (dofs.length === 1 && dofs[0]!.kind === "slide" ? TRY.mm : TRY.rad)))));
      if (now.some((x, i) => Math.abs(x - was[i]!) > TRY.miss)) return false;
    }
    return true;
  };
  const signed = (p: Pair, child: string, dir: Vec3): Vec3 => {
    for (const m of p.mates) {
      const r = resolveMate(view, m), g = endWorld(view, m.b!, places), d = g.kind === "plane" ? g.n : g.kind === "axis" ? g.d : undefined;
      if (!d || Math.abs(dot(d, dir)) < 0.999) continue;
      // Positive: the mate's first part against its second, about the second's own direction.
      return scale(d, top(r.a.end.instance) === child ? 1 : -1);
    }
    return settled(dir);
  };
  const jointsOf = (p: Pair, child: string): Dof[] | undefined => {
    const f = p.free, out: Dof[][] = [];
    let dirs = f.slides;
    if (dirs.length === 2) {
      const n = cross(dirs[0]!, dirs[1]!), x: Vec3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], t = norm(sub(x, scale(n, dot(x, n))));
      dirs = [t, settled(norm(cross(n, t)))];
    } else if (dirs.length === 3) dirs = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    const slides = dirs.map((d, i): Dof => ({ id: idOf(p, dirs.length > 1 ? `slide-${i + 1}` : "slide"), kind: "slide", axis: signed(p, child, d), at: f.c }));
    const turn = (u: Vec3, what: string): Dof | undefined => { const at = axisOf(f, u); return at && { id: idOf(p, what), kind: "turn", axis: u, at }; };
    if (f.turns.length === 0) out.push(slides);
    else if (f.turns.length === 1) {
      const t = turn(signed(p, child, norm(f.turns[0]!.w)), "turn");
      if (t) out.push([...slides, t], [t, ...slides]);
    } else if (f.turns.length === 2) {
      // Two turns are only true about the mates' own directions, one after the other.
      const own = p.mates.flatMap((m) => [m.a, m.b!].flatMap((e) => { const g = endWorld(view, e, places); return g.kind === "point" ? [] : [g.kind === "plane" ? g.n : g.d]; }));
      own.push(...own.flatMap((x, i) => own.slice(i + 1).flatMap((y) => (len(cross(x, y)) > 0.1 ? [norm(cross(x, y))] : []))));
      const us = own.filter((u, i) => !own.slice(0, i).some((v) => Math.abs(dot(u, v)) > 0.999));
      for (const x of us) for (const y of us) {
        if (x === y) continue;
        const a = turn(signed(p, child, x), "turn-1"), b = turn(signed(p, child, y), "turn-2");
        if (a && b) out.push([...slides, a, b], [a, b, ...slides], [a, ...slides, b]);
      }
    } else {
      const ball: Dof = { id: idOf(p, "ball"), kind: "ball", axis: [0, 0, 1], at: ballOf(f) };
      out.push([...slides, ball], [ball, ...slides]);
    }
    return out.find((d) => holds(p, child, d));
  };

  // ── The tree from the ground ──
  // First the joints something is set on, then those that can't close a loop.
  const closable = (p: Pair) => (p.free.slides.length === 0 && (p.free.turns.length === 1 || p.free.turns.length === 3)) || (p.free.count === 2 && p.free.slides.length === 1 && p.free.turns.length === 1);
  const asked = (p: Pair) => [...wants].some((w) => w === p.mates[0]!.id || w.startsWith(`${p.mates[0]!.id}:`));
  edges.sort((a, b) => Number(asked(b)) - Number(asked(a)) || Number(closable(a)) - Number(closable(b)));
  const set = new Map<string, string>();
  const root = (x: string): string => { let r = x; while (set.get(r) !== undefined) r = set.get(r)!; return r; };
  const tree: Pair[] = [], rest: Pair[] = [];
  for (const p of edges) {
    const [x, y] = [root(p.a), root(p.b)];
    if (x === y) rest.push(p); else { set.set(x, y); tree.push(p); }
  }
  const order = [...new Set(view.instances.map((i) => top(i.id)))].sort((a, b) => Number(still !== undefined && b === top(still)) - Number(still !== undefined && a === top(still)));
  const groups: Group[] = [], at = new Map<string, number>();
  const put = (g: string, parent: number, dofs: Dof[], loose: boolean) => {
    at.set(g, groups.length);
    groups.push({ parts: partsOf(g), still: still !== undefined && g === top(still), loose, parent, dofs });
  };
  const joints: MotionJoint[] = [];
  const first = (g: string) => names[partsOf(g).find((x) => !view.instances.some((i) => i.in === x)) ?? g]!;
  /** A joint inside a placed part is named by the two solids it joins: "Knob › Shaft turns on Knob › Case". */
  const called = (g: string, p: Pair) => { const m = p.mates[0]!; return inner(m) ? names[[m.a, m.b!].find((e) => top(e.instance) === g)!.instance]! : first(g); };
  const say = (d: Dof, child: string, on: string, p: Pair) => `${called(child, p)} ${d.kind === "slide" ? "slides" : d.kind === "ball" ? "turns every way" : "turns"}${d.kind === "slide" && p.free.slides.length > 1 ? ` along ${axisWords(d.axis)}` : ""}${d.kind === "turn" && p.free.turns.length > 1 ? ` about ${axisWords(d.axis)}` : ""} on ${called(on, p)} (${p.mates[0]!.title})`;
  const stands = (p: Pair) => p.mates.map((m) => m.title).join(", ");
  for (const start of order) {
    if (at.has(start)) continue;
    put(start, -1, [], still === undefined || start !== top(still));
    for (const queue = [start]; queue.length; ) {
      const on = queue.shift()!;
      for (const p of tree) {
        const child = p.a === on ? p.b : p.b === on ? p.a : undefined;
        if (!child || at.has(child)) continue;
        // The freedom was read for p.a moving; the other way round it is the same movement backwards.
        const dofs = jointsOf(p, child);
        if (!dofs) blocked.push(`${stands(p)}: how ${first(child)} can move on ${first(on)} isn't something Motion can do yet. Mate it as a pivot, a slide, a cylinder, a face on a face or a ball, or hold it still`);
        else for (const d of dofs) {
          slotRange(d, p, child);
          joints.push({ id: d.id, kind: d.kind, label: say(d, child, on, p), part: partsOf(child)[0]!, on: partsOf(on)[0]!, ...(d.range ? { limits: { min: d.range[0], max: d.range[1], from: "the slot's ends" as const } } : {}) });
        }
        put(child, at.get(on)!, dofs ?? [], false);
        queue.push(child);
      }
    }
  }
  function slotRange(d: Dof, p: Pair, child: string) {
    if (d.kind !== "slide") return;
    for (const m of p.mates) if (m.mate === "slot" && m.b2) {
      const pin = endWorld(view, m.a, places).p, b = endWorld(view, m.b!, places), e = endWorld(view, m.b2, places).p;
      const ax = b.kind === "axis" ? b.d : ([0, 0, 1] as Vec3), span = sub(sub(e, b.p), scale(ax, dot(sub(e, b.p), ax))), l = len(span), u = norm(span);
      if (Math.abs(dot(u, d.axis)) < 0.999) continue;
      const s = dot(sub(pin, b.p), u), k = Math.sign(dot(u, d.axis)) * (top(m.a.instance) === child ? 1 : -1);
      d.range = (k > 0 ? [-s, l - s] : [s - l, s]) as [number, number];
    }
  }

  // ── Loops ──
  const closings: Closing[] = [];
  const movers = groups.map((_, i) => i).filter((i) => !groups[i]!.still);
  /** How many movements some rows take from all the groups together. */
  const taken = (rows: (ts: Places) => number[]) => {
    const h = 1e-6, c = middle(used), cols: number[][] = [];
    for (const g of movers) for (let j = 0; j < 6; j++) {
      const v: Vec3 = [0, 0, 0];
      v[j % 3] = h;
      const f = (s: number) => rows(shifted(places, groups[g]!.parts, move(j < 3 ? scale(v, s) : [0, 0, 0], j < 3 ? [0, 0, 0] : scale(v, s), c)));
      const a = f(1), b = f(-1);
      cols.push(a.map((x, i) => (x - b[i]!) / (2 * h)));
    }
    const e = eigSym(cols.map((a) => cols.map((b) => a.reduce((s, x, i) => s + x * b[i]!, 0)))).values, most = Math.max(...e, 1e-12);
    return e.filter((x) => x > Math.max(1e-7, most * 1e-10)).length;
  };
  const extra: ((ts: Places) => number[])[] = [];
  const crossing = edges.flatMap((p) => p.mates);
  for (const p of rest) {
    const f = p.free, id = p.mates[0]!.id, a = at.get(p.a)!, b = at.get(p.b)!;
    const label = `${called(p.a, p)} on ${called(p.b, p)} (${p.mates[0]!.title})`;
    if (f.turns.length === 3 && !f.slides.length) closings.push({ id, kind: "ball", a, b, at: ballOf(f), axis: [0, 0, 1] });
    else {
      const u = f.turns.length === 1 ? norm(f.turns[0]!.w) : undefined, where = u && axisOf(f, u);
      if (u && where && f.slides.length <= 1) {
        if (f.slides.length) {
          // It could also slide: closing it as a turn is right only when the rest already keeps it from sliding.
          const [pa, pb] = [partsOf(p.a)[0]!, partsOf(p.b)[0]!], la = localOf(places[pa]!, where), lb = localOf(places[pb]!, where), n = f.slides[0]!;
          const more = (ts: Places) => [dot(sub(worldOf(ts[pa]!, la), worldOf(ts[pb]!, lb)), n)];
          const before = (ts: Places) => [...rowsOf(crossing)(ts), ...extra.flatMap((x) => x(ts))];
          if (taken((ts) => [...before(ts), ...more(ts)]) !== taken(before)) { blocked.push(`${stands(p)}: it closes a loop and can also slide, which Motion can't do yet. Mate its faces too, so it only turns`); continue; }
          extra.push(more);
        }
        closings.push({ id, kind: "turn", a, b, at: where, axis: u });
      } else { blocked.push(`${stands(p)}: it closes a loop, and only a pivot or a ball can close one yet`); continue; }
    }
    joints.push({ id, kind: closings[closings.length - 1]!.kind, label, part: partsOf(p.a)[0]!, on: partsOf(p.b)[0]!, closes: true });
  }

  // ── Limits ──
  const dofOf = (id: string) => groups.flatMap((g) => g.dofs).find((d) => d.id === id);
  const jointOf = (id: string) => joints.find((j) => j.id === id);
  const unused: string[] = [];
  /** Both hold: the stops a joint has already (a slot's ends) and these. */
  const narrow = (d: Dof, r: [number, number]) => { d.range = d.range ? [Math.max(d.range[0], r[0]), Math.min(d.range[1], r[1])] : r; return show(d, d.range); };
  const set2 = new Set(setup.limits.map((l) => l.joint)), driven = new Set<string>();
  for (const [key, l] of Object.entries(input.driveLimits ?? {})) {
    const mateId = key.startsWith("mate:") ? key.slice(5) : undefined, free = /^free:(.*):(\d+)$/.exec(key);
    const m = mateId !== undefined ? all.find((x) => x.id === mateId) : undefined;
    // A mate that holds its joint still needs no limits; what isn't in the assembly any more has none to lose.
    if (mateId !== undefined ? !m || !released.has(mateId) : !free || !names[free[1]!]) continue;
    // A part held against what it moved on (a mate the bigger assembly put there) has no joint to limit.
    if (free && top(free[1]!) === top(view.instances.find((i) => i.id === free[1])?.in ?? ground)) continue;
    const unit = m ? (m.mate === "angle" ? "°" : " mm") : "", what = `the drive limits of ${m?.title ?? names[free![1]!]} (${+l.min.toFixed(2)} to ${+l.max.toFixed(2)}${unit})`;
    let found: { d: Dof; range: [number, number] } | undefined, why = "which movement here they belong to can't be told";
    try {
      found = driveLimit(m ? { mate: m.id } : { instance: free![1]!, motion: Number(free![2]) }, l);
      if (found && !(found.range[0] <= 1e-9 && found.range[1] >= -1e-9)) { found = undefined; why = "the design stands outside them"; }
    } catch (e) { why = (e as Error).message; }
    if (found && set2.has(found.d.id)) continue; // the limits set here count
    if (!found) { unused.push(`${what[0]!.toUpperCase()}${what.slice(1)} aren't used here (${why}): give the joint its limits again`); continue; }
    jointOf(found.d.id)!.limits = { ...narrow(found.d, found.range), from: "the joint's drive limits" };
    driven.add(found.d.id);
  }
  for (const l of input.innerLimits ?? []) {
    const up1 = view.instances.find((i) => i.id === l.part)?.in;
    if (!up1) continue;
    const mine = at.get(top(l.part))!, on = at.get(top(up1))!, axis = applyDir(places[up1]!, l.dir);
    if (mine === on) continue; // held against it: no joint there
    // The joint between the two, whichever of them carries the other.
    const [child, way] = groups[mine]!.parent === on ? ([mine, 1] as const) : groups[on]!.parent === mine ? ([on, -1] as const) : ([-1, 1] as const);
    const d = groups[child]?.dofs.find((x) => x.kind === l.kind && Math.abs(dot(x.axis, axis)) > 0.999);
    if (d && (set2.has(d.id) || driven.has(d.id))) continue; // what is set in this assembly counts
    const k = l.kind === "slide" ? 1 : DEG, sign = d ? way * Math.sign(dot(d.axis, axis)) : 1;
    const range = [sign * l.min * k, sign * l.max * k].sort((a, b) => a - b) as [number, number];
    if (!d || range[0] > 1e-9 || range[1] < -1e-9) {
      unused.push(`The limits ${names[l.part]}'s own cell keeps (${+l.min.toFixed(2)} to ${+l.max.toFixed(2)}${l.kind === "slide" ? " mm" : "°"} from where it stands) aren't used here (${d ? "the design stands outside them" : "other parts stand between it and what it moves on"}): if the joint needs some here, set them in Motion`);
      continue;
    }
    jointOf(d.id)!.limits = { ...narrow(d, range), from: "the joint's drive limits" };
    driven.add(d.id);
  }
  function show(d: Dof, r: [number, number]) { const k = d.kind === "slide" ? 1 : 1 / DEG; return { min: r[0] * k, max: r[1] * k }; }
  /**
   * A drive's limits are on its own value, whose sign is the drive's own: the joint is driven a little, as the person
   * does by hand, and the movement here that does the same is the one, the same way round or the other.
   */
  function driveLimit(target: DriveTarget, l: { min: number; max: number }): { d: Dof; range: [number, number] } | undefined {
    // A mate let go for the run holds nothing: what it held can be driven.
    const drive = makeDriver(view, "mate" in target ? all : all.filter((m) => !released.has(m.id)), target), angular = drive.info.unit === "°", k = angular ? DEG : 1, h = angular ? 1 : 0.1;
    const now = drive.at(drive.info.value + h);
    if (!now.holds) return undefined;
    const back = (t: Transform): Transform => { const r: Transform["rotate"] = [-t.rotate[0], -t.rotate[1], -t.rotate[2], t.rotate[3]]; return { rotate: r, translate: scale(rotate(r, t.translate), -1) }; };
    /** How far a group has gone from the design, as the drive moved it. */
    const gone = (g: Group) => compose(now.transforms[g.parts[0]!]!, back(places[g.parts[0]!]!));
    for (const g of groups) for (const d of g.dofs) {
      if (d.kind === "ball" || (d.kind === "turn") !== angular || g.parent < 0) continue;
      const is = compose(back(gone(groups[g.parent]!)), gone(g));
      for (const sign of [1, -1]) {
        const should = chain([d], [sign * h * k]);
        if (([[0, 0, 0], [50, 0, 0], [0, 50, 0], [0, 0, 50]] as Vec3[]).some((p) => len(sub(worldOf(is, add(d.at, p)), worldOf(should, add(d.at, p)))) > 0.01)) continue;
        const ends = [sign * (l.min - drive.info.value) * k, sign * (l.max - drive.info.value) * k].sort((a, b) => a - b) as [number, number];
        return { d, range: ends };
      }
    }
    return undefined;
  }
  for (const l of setup.limits) {
    const d = dofOf(l.joint), j = jointOf(l.joint);
    if (!d || !j) continue; // said below
    if (d.kind === "ball") { blocked.push(`${j.label}: a ball can't have limits yet`); continue; }
    if (l.min >= l.max || l.min > 0 || l.max < 0) { blocked.push(`${j.label}: its limits must hold 0, where it stands in the design (they are ${l.min} to ${l.max})`); continue; }
    const k = d.kind === "slide" ? 1 : DEG;
    j.limits = { ...narrow(d, [l.min * k, l.max * k]), from: "set here" };
  }

  // ── What is set on joints that aren't there, or can't take it ──
  for (const [what, list] of [["motor", setup.motors], ["spring", setup.springs], ["damper", setup.dampers], ["limit", setup.limits]] as const) for (const x of list) {
    const j = jointOf(x.joint);
    if (!j) blocked.push(`the ${what} on ${x.joint}: that joint isn't there any more. Take it away or put it on another`);
    else if (j.closes) blocked.push(`the ${what} on ${j.label}: this joint closes a loop, which Motion can't put a ${what} on; use another joint of the loop`);
    else if (j.kind === "ball" && what !== "limit") blocked.push(`the ${what} on ${j.label}: a ball can't take one yet`);
  }
  // A motor without a limit is where it is told to be, whatever it takes: at once, or through a stop, it can't.
  for (const m of setup.motors) {
    const j = jointOf(m.joint);
    if (!j || j.closes || j.kind === "ball" || m.drive !== "angle" || m.limit !== undefined) continue;
    const u = j.kind === "slide" ? " mm" : "°", pts: [number, number][] = typeof m.value === "number" ? [[0, m.value]] : m.value, v0 = courseAt(m.value, 0).value;
    const jump = Math.abs(v0) > 1e-6 ? v0 : pts.find((p, i) => i > 0 && p[0] === pts[i - 1]![0] && p[1] !== pts[i - 1]![1])?.[1];
    if (jump !== undefined && m.top === undefined) blocked.push(`the motor on ${j.label} is told to be at ${+jump.toFixed(2)}${u} at once, which would take endless torque: give it a course (0: 0, 1: ${+jump.toFixed(2)}), its limit, or how fast it turns at most`);
    const out = j.limits && pts.find((p) => p[1] < j.limits!.min - 1e-6 || p[1] > j.limits!.max + 1e-6);
    if (out) blocked.push(`the motor on ${j.label} is told to be at ${+out[1].toFixed(2)}${u}, past its stop (${+j.limits!.min.toFixed(2)} to ${+j.limits!.max.toFixed(2)}${u}), and it has no limit: give its limit, or a course within the stops`);
  }
  const doubled = setup.motors.find((m, i) => setup.motors.some((n, k) => k < i && n.joint === m.joint));
  if (doubled) blocked.push(`two motors on ${jointOf(doubled.joint)?.label ?? doubled.joint}: a joint takes one`);
  for (const t of setup.touch) for (const e of [t.a, t.b]) if (!names[e]) blocked.push(`a part that may touch (${e}) isn't there any more: take that pair away`);
  const groupOf = Object.fromEntries(groups.flatMap((g, i) => g.parts.map((p) => [p, i])));
  for (const x of setup.surfaces) if (!names[x.part]) blocked.push(`a part that touches everything (${x.part}) isn't there any more: take it away`);
  if (setup.camera && !names[setup.camera.part]) blocked.push(`the part the camera is on (${setup.camera.part}) isn't there any more: put it on another`);
  for (const t of setup.touch) if (names[t.a] && names[t.b] && groupOf[t.a] === groupOf[t.b]) blocked.push(`${names[t.a]} and ${names[t.b]} move as one, so they can't hit each other: take that pair away`);

  // ── Couplings ──
  const flat = groups.flatMap((g) => g.dofs);
  const couplings: MotionModel["couplings"] = [];
  const pose = (q: Record<string, number>): Places => {
    const done: Transform[] = [];
    groups.forEach((g, i) => { done[i] = compose(g.parent < 0 ? IDENTITY : done[g.parent]!, chain(g.dofs.filter((d) => d.kind !== "ball"), g.dofs.filter((d) => d.kind !== "ball").map((d) => q[d.id] ?? 0))); });
    return Object.fromEntries(view.instances.map((i) => [i.id, compose(done[groupOf[i.id]!]!, places[i.id]!)]));
  };
  for (const m of mates.filter((x) => isCoupling(x.mate))) {
    if (!couplingReady(m)) { blocked.push(`${m.title}: this coupling has no ${m.mate === "gear" || m.mate === "belt" ? "teeth" : "travel per turn"} yet: give it, or suppress the mate`); continue; }
    try {
      const miss = couplingMiss(view, m, places), h = 1e-3;
      const slope = (d: Dof, k = 1) => (miss(pose({ [d.id]: k * h })) - miss(pose({ [d.id]: (k - 1) * h }))) / h;
      const terms = flat.filter((d) => d.kind !== "ball").map((d) => ({ joint: d.id, factor: slope(d), then: slope(d, 40) })).filter((t) => Math.abs(t.factor) > 1e-6);
      if (terms.length < 2) { blocked.push(`${m.title}: only ${terms.length ? "one of the two parts" : "nothing"} it joins can move the way it couples: mate both on their shafts first`); continue; }
      if (terms.some((t) => Math.abs(t.then - t.factor) > 1e-3 * Math.abs(t.factor))) { blocked.push(`${m.title}: this coupling doesn't stay the same as the parts move, which Motion can't do yet`); continue; }
      couplings.push({ title: m.title, terms: terms.map(({ joint, factor }) => ({ joint, factor })) });
    } catch (e) { blocked.push(`${m.title}: ${(e as Error).message}`); }
  }

  // ── Masses ──
  const noMass: MotionTranslation["noMass"] = [];
  const volumeOf = (p: string) => { const m = input.masses[p]; return m && "bodies" in m ? m.bodies.reduce((s, b) => s + b.props.volume, 0) : undefined; };
  /** Whose given mass a part's is taken from: its own, else the nearest placed part round it that has one. */
  const giver = (p: string) => setup.masses.filter((x) => p === x.part || p.startsWith(`${x.part}/`)).sort((a, b) => b.part.length - a.part.length)[0];
  /**
   * A mass given for a placed part (a bought potentiometer's 8 g) goes evenly through its solids, but for those with one of
   * their own given: these keep it, and it is taken off once, with their volume. g per mm³, or why it can't.
   */
  const spread = (whole: { part: string; grams: number }): { density: number } | { why: string } => {
    const name = names[whole.part] ?? whole.part;
    const volumes = view.instances.filter((i) => giver(i.id) === whole).map((i) => volumeOf(i.id));
    const apart = setup.masses.filter((x) => x.part.startsWith(`${whole.part}/`) && names[x.part] && setup.masses.filter((y) => y !== x && x.part.startsWith(`${y.part}/`)).sort((a, b) => b.part.length - a.part.length)[0] === whole);
    const left = whole.grams - apart.reduce((s, x) => s + x.grams, 0), volume = volumes.reduce<number>((s, v) => s + (v ?? 0), 0);
    if (volumes.some((v) => v === undefined)) return { why: `the mass given for ${name} can't be spread: the shape of one of its parts isn't known` };
    if (!apart.length && !(volume > 0)) return { why: "it has no shape to spread its mass over" };
    if (left < -1e-9 || (volume > 0 && !(left > 0))) return { why: left < -1e-9 ? `its parts are given more than ${name} as a whole` : `its parts are given all of ${name}'s mass, so nothing is left for this one` };
    if (!(volume > 0) && left > 1e-9) return { why: `its parts are given ${+left.toFixed(3)} g less than ${name} as a whole` };
    return { density: volume > 0 ? left / volume / 1e-3 : 0 };
  };
  for (const g of groups) {
    if (g.still) continue;
    const bodies: MassPart[] = [];
    let known = true;
    for (const p of g.parts) {
      const m = input.masses[p] ?? { why: "its mass wasn't worked out" };
      const given = giver(p), share = given && spread(given);
      if ("why" in m) { known = false; noMass.push({ part: p, name: names[p]!, why: m.why }); continue; }
      if (share && "why" in share) { known = false; noMass.push({ part: p, name: names[p]!, why: share.why }); continue; }
      const density = share?.density;
      if (density === undefined && m.bodies.some((b) => b.density === undefined)) { known = false; noMass.push({ part: p, name: names[p]!, why: "no material is set" }); continue; }
      for (const b of m.bodies) bodies.push({ ...b, ...(density !== undefined ? { density } : {}), transform: b.transform ? compose(places[p]!, b.transform) : places[p]! });
    }
    if (!known) continue;
    const c = bodies.length ? combineMass(bodies) : undefined;
    if (!c?.mass) { noMass.push({ part: g.parts[0]!, name: names[g.parts[0]!]!, why: "it has no shape, so no mass" }); continue; }
    const I = c.inertia;
    g.mass = { kg: c.mass / 1000, centre: scale(c.centre, 1e-3), inertia: [I[0][0], I[1][1], I[2][2], I[0][1], I[0][2], I[1][2]].map((x) => x * 1e-9) };
  }
  if (noMass.length) blocked.push(`no mass for ${[...new Set(noMass.map((x) => `${x.name} (${x.why})`))].join(", ")}: set the part's material, or give its mass`);
  if (!movers.length) blocked.push("nothing can move: the mates fix every part. Let go of a mate that holds an angle or a gap");

  // Inside a placed part only an angle that is all that holds a joint there (a servo's arm at 0°), not every size of a bracket.
  const holdsInside = (m: MateDraftWithId): boolean => {
    const between = used.filter((x) => x.id !== m.id && [x.a.instance, x.b!.instance].sort().join("\n") === [m.a.instance, m.b!.instance].sort().join("\n"));
    return m.mate === "angle" && between.length > 0 && freedom(rowsOf(between), places, [m.a.instance], middle(between)).count > 0;
  };
  const holding = all.filter((m) => (m.mate === "angle" || m.mate === "distance" || m.mate === "coincident") && m.b && !released.has(m.id) && groupOf[m.a.instance] === groupOf[m.b.instance] && top(m.a.instance) !== m.b.instance && (!inner(m) || holdsInside(m)))
    .filter((m) => m.mate !== "coincident").map((m) => ({ mate: m.id, title: m.title, words: `${m.title} holds ${m.mate === "angle" ? `an angle of ${+(m.angle ?? 90).toFixed(2)}°` : `a gap of ${+(m.offset ?? 0).toFixed(2)} mm`}` }));
  const model: MotionModel = { groups, closings, couplings, joints, setup, groupOf, names, body: groupOf[ground] ?? -1, ...(input.stand ? { stand: input.stand, up: applyDir(input.stand, upOf(setup)) } : {}) };
  const { families } = touchBits(model);
  if (families > FAMILIES) blocked.push(`${families} surfaces have parts that move against each other, and at most ${FAMILIES} can: name fewer`);
  return {
    model,
    groups: groups.map((g): MotionGroup => ({ parts: g.parts, title: g.parts.filter((p) => !view.instances.some((i) => i.in === p)).map((p) => names[p]).join(" + "), still: g.still, ...(g.loose ? { loose: true } : {}), ...(g.mass ? { grams: g.mass.kg * 1000 } : {}) })),
    holding, noMass, blocked: [...new Set(blocked)], unused,
  };
}

const worldOf = (t: Transform, p: Vec3): Vec3 => add(rotate(t.rotate, p), t.translate);
const localOf = (t: Transform, p: Vec3): Vec3 => rotate([-t.rotate[0], -t.rotate[1], -t.rotate[2], t.rotate[3]], sub(p, t.translate));
function axisWords(v: Vec3): string {
  for (const [a, n] of [[[1, 0, 0], "x"], [[0, 1, 0], "y"], [[0, 0, 1], "z"]] as [Vec3, string][]) if (Math.abs(dot(v, a)) > 0.999) return n;
  return `(${v.map((x) => x.toFixed(2)).join(", ")})`;
}

// ── The engine's input ─────────────────────────────────────────────────────────────────────────────

/** A convex piece of a part, for contact: its points in mm where it stands in the design, xyz after xyz. */
export interface TouchPiece { part: string; points: number[]; /** Not a hull: a cylinder of this radius (mm) between its two points. */ round?: number }

/**
 * The model as MJCF (MuJoCo's own format), in metres, radians and kilograms. Read in MuJoCo's documentation ("XML
 * Reference", "Computation: soft constraints"). A constraint there is a spring and damper in acceleration, with a time
 * constant of at least two steps; everything stiff here (stops, loops, couplings, contact, motors) takes four, critically
 * damped, so nothing bounces: a choice, the check at half the step shows whether it matters. The solver goes on to 1e-12:
 * at its usual 1e-8 a light block at rest on a slope crept 0.15 mm a second (measured, no slower).
 */
export function motionXml(m: MotionModel, step: number, pieces: readonly TouchPiece[] = []): string {
  const n = (x: number) => (Object.is(x, -0) ? "0" : String(x)), v = (x: readonly number[]) => x.map(n).join(" ");
  const mm = (p: Vec3) => v(scale(p, 1e-3));
  const stiff = `${n(4 * step)} 1`, hard = "0.9999 0.9999 0.001";
  const s = m.setup, down = s.gravity ? scale(norm(s.gravity), GRAVITY / 1000) : ([0, 0, 0] as Vec3);
  const per = (d: Dof) => (d.kind === "slide" ? 1e3 : 1e-3 / DEG);
  const back = (d: Dof) => (d.kind === "slide" ? 1e-3 : DEG);
  const joint = (d: Dof): string => {
    if (d.kind === "ball") return `<joint name="${d.id}" type="ball" pos="${mm(d.at)}"/>`;
    const motor = s.motors.find((x) => x.joint === d.id && x.drive !== "torque");
    const springs = s.springs.filter((x) => x.joint === d.id), k = springs.reduce((a, x) => a + x.stiffness, 0);
    const rest = k ? springs.reduce((a, x) => a + x.stiffness * x.rest, 0) / k : 0;
    const damping = s.dampers.filter((x) => x.joint === d.id).reduce((a, x) => a + (x.damping ?? 0), 0);
    const r = d.range && (d.kind === "slide" ? scale3(d.range, 1e-3) : d.range);
    return `<joint name="${esc(d.id)}" type="${d.kind === "slide" ? "slide" : "hinge"}" pos="${mm(d.at)}" axis="${v(d.axis)}"${k ? ` stiffness="${n(k * per(d))}" springref="${n(rest * back(d))}"` : ""}${damping ? ` damping="${n(damping * per(d))}"` : ""}${r ? ` limited="true" range="${v(r)}" solreflimit="${stiff}" solimplimit="${hard}"` : ""}${motor ? ` frictionloss="${MOTOR_FREE}" solreffriction="${stiff}" solimpfriction="${hard}"` : ""}/>`;
  };
  const soft = `solref="${stiff}" solimp="${hard}"`, { bits } = touchBits(m), up = upOf(s);
  const meshes = pieces.flatMap((p, i) => (p.round !== undefined ? [] : [`<mesh name="p${i}" vertex="${v(p.points.map((x) => x * 1e-3))}"/>`]));
  const how = (p: TouchPiece) => { const b = bits.get(p.part); return b ? `contype="${b[0]}" conaffinity="${b[1]}" ${rubXml(surfaceOf(s, p.part)?.friction)} ${soft}` : `contype="0" conaffinity="0"`; };
  const floor = s.floor ? `<geom name="${FLOOR.slice(1)}" type="plane" size="0 0 1" pos="${mm(add(m.stand ? inverse(m.stand).translate : [0, 0, 0], scale(up, s.floor.height)))}" zaxis="${v(up)}" contype="${1 << 30}" conaffinity="${0x7fffffff & ~(1 << 30)}" ${rubXml(s.floor.friction)} ${soft}/>` : "";
  const body = (i: number): string => {
    const g = m.groups[i]!;
    const geoms = pieces.map((p, k) => (m.groupOf[p.part] === i ? `<geom name="g${k}" ${p.round !== undefined ? `type="cylinder" fromto="${v(p.points.map((x) => x * 1e-3))}" size="${n(p.round * 1e-3)}"` : `type="mesh" mesh="p${k}"`} ${how(p)} mass="0"/>` : "")).join("");
    const inside = m.groups.map((x, k) => (x.parent === i ? body(k) : "")).join("");
    if (g.still) return geoms + inside;
    return `<body name="b${i}">${g.loose ? `<freejoint name="free${i}"/>` : g.dofs.map(joint).join("")}<inertial pos="${v(g.mass!.centre)}" mass="${n(g.mass!.kg)}" fullinertia="${v(g.mass!.inertia)}"/>${geoms}${inside}</body>`;
  };
  const dofs = m.groups.flatMap((g) => g.dofs);
  const rub = s.dampers.filter((x) => x.friction && dofs.some((d) => d.id === x.joint)).map((x, i) => {
    const d = dofs.find((y) => y.id === x.joint)!;
    return `<fixed name="rub${i}" frictionloss="${n(x.friction! * (d.kind === "slide" ? 1 : 1e-3))}" solreffriction="${stiff}" solimpfriction="${hard}"><joint joint="${esc(x.joint)}" coef="1"/></fixed>`;
  });
  const tie = m.couplings.map((c, i) => `<fixed name="tie${i}">${c.terms.map((t) => { const d = dofs.find((y) => y.id === t.joint)!; const big = Math.max(...c.terms.map((y) => Math.abs(y.factor * (dofs.find((z) => z.id === y.joint)!.kind === "slide" ? 1e3 : 1)))); return `<joint joint="${esc(t.joint)}" coef="${n((t.factor * (d.kind === "slide" ? 1e3 : 1)) / big)}"/>`; }).join("")}</fixed>`);
  const eq = [
    ...m.closings.flatMap((c) => {
      const on = (at: Vec3) => `<connect body1="${m.groups[c.a]!.still ? "world" : `b${c.a}`}" body2="${m.groups[c.b]!.still ? "world" : `b${c.b}`}" anchor="${mm(at)}" solref="${stiff}" solimp="${hard}"/>`;
      // A turn: two points on its axis, 10 mm either side.
      return c.kind === "ball" ? [on(c.at)] : [on(add(c.at, scale(c.axis, 10))), on(sub(c.at, scale(c.axis, 10)))];
    }),
    ...m.couplings.map((_, i) => `<tendon tendon1="tie${i}" polycoef="0 0 0 0 0" solref="${stiff}" solimp="${hard}"/>`),
  ];
  const pairs = s.touch.flatMap((t) => pieces.flatMap((p, i) => (p.part !== t.a ? [] : pieces.flatMap((q, k) => (q.part !== t.b ? [] : [`<pair geom1="g${i}" geom2="g${k}" condim="${t.friction ? 3 : 1}"${t.friction ? ` friction="${n(t.friction)} ${n(t.friction)} 0.005 0.0001 0.0001"` : ""} solref="${stiff}" solimp="${hard}"/>`])))));
  return `<mujoco><compiler angle="radian" autolimits="false"/><option timestep="${n(step)}" gravity="${v(down)}" integrator="implicitfast" cone="elliptic" tolerance="1e-12" fricmix="min"><flag energy="enable" multiccd="enable"/></option><size memory="64M"/>${meshes.length ? `<asset>${meshes.join("")}</asset>` : ""}<worldbody>${floor}${m.groups.map((g, i) => (g.parent < 0 ? body(i) : "")).join("")}</worldbody>${rub.length + tie.length ? `<tendon>${rub.join("")}${tie.join("")}</tendon>` : ""}${eq.length ? `<equality>${eq.join("")}</equality>` : ""}${pairs.length ? `<contact>${pairs.join("")}</contact>` : ""}</mujoco>`;
}
/** A motor with no limit given: more than any joint here will need (N·m, N). */
export const MOTOR_FREE = 1e6;
const scale3 = (r: [number, number], k: number): [number, number] => [r[0] * k, r[1] * k];
const esc = (x: string) => x.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
