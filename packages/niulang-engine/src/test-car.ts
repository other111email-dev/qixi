/** A made-up car for the tests: a chassis box and wheels as many-sided prisms, as a drawn wheel is; its front looks along x. */
import type { MassResult, MateDraftWithId, MotionInput, MotionModel, PartMass, TouchPiece, Transform, Vec3 } from "@niulang/core";
import { applyPoint, inverse, inWorld, standIn, translateMotion, WORLD } from "@niulang/core";
import { axis, boxMass, input, mate, part, place, plane, view } from "./test-motion.ts";

const Y: Vec3 = [0, 1, 0], Z: Vec3 = [0, 0, 1];
/** Wheel radius and width, half the wheelbase, half the track, the chassis' size and how high its middle is over the axles (mm); grams. */
export const CAR = { r: 20, wide: 10, base: 50, track: 40, body: [140, 60, 20] as Vec3, over: 10, chassis: 400, wheel: 25 };
export const WHEELS = { fl: [1, 1], fr: [1, -1], rl: [-1, 1], rr: [-1, -1] } as const;
export type Wheel = keyof typeof WHEELS;

const cylinder = (r: number, w: number): MassResult => { const v = Math.PI * r * r * w, k = (v * (3 * r * r + w * w)) / 12; return { volume: v, area: 2 * Math.PI * r * (r + w), centre: [0, 0, 0], inertia: [[k, 0, 0], [0, (v * r * r) / 2, 0], [0, 0, k]] }; };
const disc = (r: number, w: number, grams: number): PartMass => ({ bodies: [{ name: "disc", props: cylinder(r, w), density: (grams * 1000) / cylinder(r, w).volume }] });
export const prism = (part: string, at: Vec3, r: number, w: number, n = 48): TouchPiece => ({ part, points: Array.from({ length: n }, (_, i) => (2 * Math.PI * i) / n).flatMap((a) => [-w / 2, w / 2].flatMap((y) => [at[0] + r * Math.cos(a), at[1] + y, at[2] + r * Math.sin(a)])) });

export function car(more: Parameters<typeof input>[3] = {}): Thing {
  const names = Object.keys(WHEELS) as Wheel[], at = (w: Wheel): Vec3 => [WHEELS[w][0] * CAR.base, WHEELS[w][1] * CAR.track, 0];
  const pins = Object.fromEntries(names.flatMap((w) => [[`pin-${w}`, axis(at(w), Y)], [`side-${w}`, plane(at(w), Y)]]));
  const v = view([["body", part("body", { ...pins, top: plane([0, 0, 0], Z) }), place()], ...names.map((w) => [w, part(w, { hole: axis([0, 0, 0], Y), face: plane([0, 0, 0], [0, -1, 0]) }), place(at(w))] as [string, ReturnType<typeof part>, ReturnType<typeof place>])]);
  const mates: MateDraftWithId[] = [mate("ground", "ground", "body:top"), ...names.flatMap((w) => [mate(`spin-${w}`, "concentric", `${w}:hole`, `body:pin-${w}`), mate(`tight-${w}`, "coincident", `${w}:face`, `body:side-${w}`)])];
  const size = CAR.body, density = (CAR.chassis * 1000) / (size[0] * size[1] * size[2]);
  const masses = { body: boxMass([0, 0, CAR.over], size, density), ...Object.fromEntries(names.map((w) => [w, disc(CAR.r, CAR.wide, CAR.wheel)])) };
  return { input: input(v, mates, masses, { schemaVersion: 2, world: { assembly: "w" }, ...more }), pieces: [{ part: "body", points: corners(place([0, 0, CAR.over]), size) }, ...names.map((w) => prism(w, at(w), CAR.r, CAR.wide))] };
}
/** All four wheels told the same (°/s or N·mm), or the left and right ones apart. */
export const motors = (left: number, right = left, more: object = {}) => (Object.keys(WHEELS) as Wheel[]).map((w) => ({ id: `m-${w}`, joint: `spin-${w}`, drive: "speed", value: WHEELS[w][1] > 0 ? left : right, ...more }));


export interface Thing { input: MotionInput; pieces: TouchPiece[] }
export const corners = (t: Transform, [x, y, z]: Vec3): number[] => [-1, 1].flatMap((a) => [-1, 1].flatMap((b) => [-1, 1].flatMap((c) => applyPoint(t, [(a * x) / 2, (b * y) / 2, (c * z) / 2]))));
/** One thing of a test's world, a box by its middle, or other corners; `grams`: loose. */
export interface Stuff { id: string; size?: Vec3; points?: Vec3[]; at?: Transform; grams?: number; friction?: number }
/** A world as an assembly's own Motion says it: held things stand still, the others are loose. */
export function world(things: Stuff[] = [], floor: object | null = { friction: 0.8 }): Thing {
  const v = view(things.map((t) => [t.id, part(t.id), t.at ?? place()])), size = (t: Stuff): Vec3 => t.size ?? [10, 10, 10];
  return {
    input: input(v, [], Object.fromEntries(things.map((t) => [t.id, boxMass([0, 0, 0], size(t), t.grams === undefined ? undefined : (t.grams * 1000) / (size(t)[0] * size(t)[1] * size(t)[2]))])), {
      schemaVersion: 2, ...(floor ? { floor } : {}), held: things.filter((t) => t.grams === undefined).map((t) => t.id), surfaces: things.filter((t) => t.friction !== undefined).map((t) => ({ part: t.id, friction: t.friction })),
    }),
    pieces: things.map((t) => ({ part: t.id, points: t.points ? t.points.flatMap((p) => applyPoint(t.at ?? place(), p)) : corners(t.at ?? place(), size(t)) })),
  };
}
/** Both together, as the server puts them. */
export function put(a: Thing, w: Thing): { model: MotionModel; pieces: TouchPiece[]; blocked: string[]; stand: Transform } {
  const stand = standIn(a.input.setup, w.input.setup, a.pieces.flatMap((p) => p.points)), at = inverse(stand);
  const t = translateMotion({ ...inWorld(a.input, w.input, stand), masses: { ...a.input.masses, ...Object.fromEntries(Object.entries(w.input.masses).map(([k, m]) => [WORLD + k, m])) } });
  const far = (p: number[]) => Array.from({ length: p.length / 3 }, (_, i) => applyPoint(at, [p[3 * i]!, p[3 * i + 1]!, p[3 * i + 2]!])).flat();
  return { model: t.model, blocked: t.blocked, stand, pieces: [...a.pieces, ...w.pieces.map((p) => ({ part: WORLD + p.part, points: far(p.points) }))] };
}
