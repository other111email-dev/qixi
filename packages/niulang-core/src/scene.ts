/**
 * What is simulated, in plain words between Qixi and the formats other programs read (Niulang 0270): bodies and how they
 * are held, a shape to touch and a shape to look at, each apart, surfaces, motors, cameras, lights, and where numbers are
 * from. mm, g, N, N·mm, °; places are the world's own, and `up` says which way that is. MJCF is the first writer and reader
 * (mjcf.ts); URDF, SDFormat, OpenUSD or glTF would each be another beside it. Portable, no engine.
 */
import type { Transform, Vec3 } from "./format.ts";
import { add, applyDir, applyPoint, compose, dot, IDENTITY, inverse, len, norm, scale, sub } from "./geom.ts";
import type { MotionSim } from "./motion-sim.ts";
import { courseAt } from "./motion.ts";
import { onto, touchesAll, upOf, surfaceOf, familyOf } from "./motion-world.ts";
import { GRAVITY } from "./strength-fem.ts";

export type SceneForm =
  | { type: "box"; size: Vec3 }
  /** Along its own z; `at` is its middle. */
  | { type: "cylinder" | "capsule"; radius: number; height: number }
  | { type: "sphere"; radius: number }
  | { type: "ellipsoid"; radii: Vec3 }
  | { type: "mesh"; position: number[]; index: number[] };
/** A shape and its surface, in its body's own places. */
export type SceneShape = SceneForm & {
  name?: string; at: Transform; colour?: string; opacity?: number; texture?: string;
  /** Absent: nobody gave one. */
  friction?: number; from?: string;
  /** Shapes of one family never touch each other; none: only what `pairs` names. */
  family?: string;
};
export interface SceneJoint {
  id: string; title: string; kind: "turn" | "slide" | "ball"; at: Vec3; axis: Vec3;
  range?: [number, number]; damping?: number; friction?: number; spring?: { stiffness: number; rest: number };
}
export interface SceneBody {
  id: string; title: string;
  /** Where it stands at the start, in the world. */
  at: Transform;
  /** `joints`: it moves by its joints on `parent`. */
  held: "still" | "loose" | "joints"; parent?: string; joints: SceneJoint[];
  /** g; middle in its own places; g·mm² about that middle: xx, yy, zz, xy, xz, yz. */
  mass?: { grams: number; centre: Vec3; inertia: number[] }; massFrom?: string;
  touch: SceneShape[]; look: SceneShape[];
}
export interface Scene {
  title: string; up: Vec3;
  /** mm/s²; 0: none. */
  gravity: number;
  /** Endless, at this height along up. */
  floor?: { height: number; friction?: number; from?: string };
  bodies: SceneBody[];
  /** Points of two bodies that stay together (what closes a loop); in the world. */
  pins: { a: string; b: string; at: Vec3 }[];
  /** Joints that move together: Σ of factor × position stays. */
  ties: { terms: { joint: string; factor: number }[] }[];
  /** Two shapes that touch though their families don't say so, by body and place in `touch`. */
  pairs: { a: [string, number]; b: [string, number]; friction?: number }[];
  /** `value` at the start: °, °/s, N·mm (mm, mm/s, N). */
  motors: { id: string; joint: string; drive: "angle" | "speed" | "torque"; value: number; limit?: number; from?: string }[];
  cameras: { id: string; body: string; at: Vec3; look: Vec3; up: Vec3; angle?: number; from?: string }[];
  /** Direction for a light far away. */
  lights: { id: string; body?: string; at?: Vec3; look: Vec3; colour?: string }[];
  sensors: { id: string; kind: string; body: string }[];
  /** What couldn't be said here, in words. */
  notes: string[];
}

/** What a simulation is made of, as it stands now. `places`: where each part stands in the design; `looks`: what each looks like there. */
export function sceneOf(sim: MotionSim, title: string, o: { places?: Record<string, Transform>; looks?: { part: string; position: ArrayLike<number>; index: ArrayLike<number>; colour?: string }[] } = {}): Scene {
  const m = sim.model, s = m.setup, W = m.stand ?? IDENTITY, moves = sim.moves(), notes: string[] = [], used = new Set<string>();
  const name = (x: string) => { let k = x; for (let i = 2; used.has(k); i++) k = `${x}-${i}`; used.add(k); return k; };
  const plain = (p: string) => p.replace(/^@world\//, "");
  const zero = (p: string) => o.places?.[p] ?? IDENTITY;
  const move = (g: number): Transform => { const [x, y, z, a, b, c, d] = moves[g]!; return { translate: [x!, y!, z!], rotate: [a!, b!, c!, d!] }; };
  const bodies: SceneBody[] = [], bodyOf = new Map<string, { id: string; back: Transform }>(), geom = new Map<number, [string, number]>();
  const points = (back: Transform, p: ArrayLike<number>) => { const out: number[] = []; for (let i = 0; i < p.length; i += 3) out.push(...applyPoint(back, [p[i]!, p[i + 1]!, p[i + 2]!])); return out; };
  m.groups.forEach((g, gi) => {
    const sets = g.still ? g.parts.map((p) => [p]) : [g.parts];
    for (const parts of sets) {
      const P = zero(parts[0]!), back = inverse(P), id = name(plain(parts[0]!)), touch: SceneShape[] = [], look: SceneShape[] = [];
      for (const p of parts) {
        bodyOf.set(p, { id, back });
        const rub = surfaceOf(s, p), family = touchesAll(s, p) ? familyOf(s, p) : undefined, surface = { name: plain(p), ...(rub?.friction !== undefined ? { friction: rub.friction, ...(rub.from ? { from: rub.from } : {}) } : {}), ...(family !== undefined ? { family } : {}) };
        sim.pieces.forEach((x, k) => {
          if (x.part !== p) return;
          geom.set(k, [id, touch.length]);
          if (x.round === undefined) { touch.push({ type: "mesh", at: IDENTITY, position: points(back, x.points), index: [], ...surface }); return; }
          const [a, b] = [applyPoint(back, x.points.slice(0, 3) as Vec3), applyPoint(back, x.points.slice(3, 6) as Vec3)];
          touch.push({ type: "cylinder", radius: x.round, height: len(sub(b, a)), at: { translate: scale(add(a, b), 0.5), rotate: onto([0, 0, 1], norm(sub(b, a))) }, ...surface });
        });
        for (const x of o.looks ?? []) if (x.part === p) look.push({ type: "mesh", at: IDENTITY, position: points(back, x.position), index: Array.from(x.index), name: plain(p), ...(x.colour ? { colour: x.colour } : {}) });
      }
      const mass = g.still || !g.mass ? undefined : { grams: g.mass.kg * 1e3, centre: applyPoint(back, scale(g.mass.centre, 1e3)), inertia: turned(g.mass.inertia.map((x) => x * 1e9), back) };
      const given = s.masses.find((x) => parts.includes(x.part))?.from;
      bodies.push({
        id, title: g.still ? m.names[parts[0]!]! : parts.map((p) => m.names[p]).join(" + "), at: compose(compose(W, move(gi)), P), held: g.still ? "still" : g.loose ? "loose" : "joints", touch, look, ...(mass ? { mass } : {}), ...(given ? { massFrom: given } : {}),
        joints: g.dofs.map((d) => {
          const damps = s.dampers.filter((x) => x.joint === d.id), sum = (f: (x: (typeof damps)[number]) => number | undefined) => damps.reduce((a, x) => a + (f(x) ?? 0), 0), springs = s.springs.filter((x) => x.joint === d.id), k = springs.reduce((a, x) => a + x.stiffness, 0);
          return { id: d.id, title: m.joints.find((j) => j.id === d.id)?.label ?? d.id, kind: d.kind, at: applyPoint(back, d.at), axis: applyDir(back, d.axis), ...(d.range ? { range: d.kind === "slide" ? [...d.range] : d.range.map((x) => (x * 180) / Math.PI) as [number, number] } : {}), ...(sum((x) => x.damping) ? { damping: sum((x) => x.damping) } : {}), ...(sum((x) => x.friction) ? { friction: sum((x) => x.friction) } : {}), ...(k ? { spring: { stiffness: k, rest: springs.reduce((a, x) => a + x.stiffness * x.rest, 0) / k } } : {}) };
        }),
      });
    }
  });
  const idOf = (g: number) => bodyOf.get(m.groups[g]!.parts[0]!)!.id;
  m.groups.forEach((g, i) => { if (!g.still && g.parent >= 0 && !m.groups[g.parent]!.still) bodies.find((b) => b.id === idOf(i))!.parent = idOf(g.parent); });
  const pairs: Scene["pairs"] = s.touch.flatMap((t) => sim.pieces.flatMap((p, i) => (p.part !== t.a ? [] : sim.pieces.flatMap((q, k) => (q.part !== t.b ? [] : [{ a: geom.get(i)!, b: geom.get(k)!, ...(t.friction !== undefined ? { friction: t.friction } : {}) }])))));
  if (s.motors.some((x) => typeof x.value !== "number")) notes.push("A motor's course over time isn't in it: only what it is told at the start");
  const cam = s.camera && bodyOf.get(s.camera.part), up = m.up ?? upOf(s);
  return {
    title, up, gravity: s.gravity ? GRAVITY : 0, ...(s.floor ? { floor: { height: s.floor.height, ...(s.floor.friction !== undefined ? { friction: s.floor.friction } : {}), ...(s.floor.from ? { from: s.floor.from } : {}) } } : {}),
    bodies, pairs,
    pins: m.closings.flatMap((c) => (c.kind === "ball" ? [c.at] : [add(c.at, scale(c.axis, 10)), sub(c.at, scale(c.axis, 10))]).map((at) => ({ a: idOf(c.a), b: idOf(c.b), at: applyPoint(W, at) }))),
    ties: m.couplings.map((c) => ({ terms: c.terms })),
    motors: s.motors.map((x) => ({ id: x.id, joint: x.joint, drive: x.drive, value: courseAt(x.value, 0).value, ...(x.limit !== undefined ? { limit: x.limit } : {}), ...(x.from ? { from: x.from } : {}) })),
    cameras: cam ? [{ id: "camera", body: cam.id, at: applyPoint(cam.back, s.camera!.at), look: applyDir(cam.back, s.camera!.look), up: applyDir(cam.back, applyDir(inverse(W), up)), ...(s.camera!.angle !== undefined ? { angle: s.camera!.angle } : {}), ...(s.camera!.from ? { from: s.camera!.from } : {}) }] : [],
    lights: [], sensors: [], notes,
  };
}
/** An inertia (xx, yy, zz, xy, xz, yz) in turned axes. */
function turned(i: readonly number[], t: Transform): number[] {
  const [a, b, c, d, e, f] = i as [number, number, number, number, number, number], I: Vec3[] = [[a, d, e], [d, b, f], [e, f, c]];
  // Row k of the turn: how much of each old axis the new axis k has.
  const R = ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[]).map((x) => applyDir(inverse(t), x)), at = (p: number, q: number) => dot(R[p]!, I.map((r) => dot(r, R[q]!)) as Vec3);
  return [at(0, 0), at(1, 1), at(2, 2), at(0, 1), at(0, 2), at(1, 2)];
}

/** Any form as triangles, in its body's places. Round ones have 48 sides (a choice). */
export function formMesh(s: SceneShape): { position: number[]; index: number[] } {
  const N = 48, position: number[] = [], index: number[] = [], put = (p: Vec3) => { position.push(...applyPoint(s.at, p)); return position.length / 3 - 1; };
  if (s.type === "mesh") { for (let i = 0; i < s.position.length; i += 3) put(s.position.slice(i, i + 3) as Vec3); return { position, index: [...s.index] }; }
  if (s.type === "box") {
    const [x, y, z] = scale(s.size, 0.5);
    for (const c of [-z, z]) for (const [a, b] of [[-x, -y], [x, -y], [x, y], [-x, y]] as const) put([a, b, c]);
    index.push(0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7);
    for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; index.push(i, j, j + 4, i, j + 4, i + 4); }
    return { position, index };
  }
  // Rings from the bottom up, closed by a point at each end.
  const rings: [number, number, number][] = [], M = 12;
  if (s.type === "cylinder") rings.push([s.radius, s.radius, -s.height / 2], [s.radius, s.radius, s.height / 2]);
  else {
    const r: Vec3 = s.type === "ellipsoid" ? s.radii : [s.radius, s.radius, s.radius], h = s.type === "capsule" ? s.height / 2 : 0;
    for (let k = 1; k < 2 * M; k++) { const a = (Math.PI * k) / (2 * M) - Math.PI / 2; rings.push([r[0] * Math.cos(a), r[1] * Math.cos(a), r[2] * Math.sin(a) + (k < M ? -h : h)]); if (k === M && h) rings.splice(-1, 0, [r[0], r[1], -h]); }
  }
  const bottom = put([0, 0, s.type === "cylinder" ? -s.height / 2 : -(s.type === "ellipsoid" ? s.radii[2] : s.radius) - (s.type === "capsule" ? s.height / 2 : 0)]);
  for (const [a, b, z] of rings) for (let i = 0; i < N; i++) { const t = (2 * Math.PI * i) / N; put([a * Math.cos(t), b * Math.sin(t), z]); }
  const top = put([0, 0, s.type === "cylinder" ? s.height / 2 : (s.type === "ellipsoid" ? s.radii[2] : s.radius) + (s.type === "capsule" ? s.height / 2 : 0)]), at = (k: number, i: number) => 1 + k * N + (i % N);
  for (let i = 0; i < N; i++) {
    index.push(bottom, at(0, i + 1), at(0, i), top, at(rings.length - 1, i), at(rings.length - 1, i + 1));
    for (let k = 0; k + 1 < rings.length; k++) index.push(at(k, i), at(k, i + 1), at(k + 1, i + 1), at(k, i), at(k + 1, i + 1), at(k + 1, i));
  }
  return { position, index };
}
