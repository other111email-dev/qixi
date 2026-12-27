/** Small assemblies for the motion tests: plain boxes with the named faces and axes a test mates. */
import type { AssemblyView, ItemView, MassResult, MateDraftWithId, MateType, MotionInput, NamedRef, PartMass, TouchPiece, Transform, Vec3 } from "@niulang/core";
import { applyPoint, MotionSetup } from "@niulang/core";

type G = NamedRef["geometry"];
export const axis = (origin: Vec3, dir: Vec3): G => ({ type: "axis", origin, dir, radius: 2 });
export const plane = (origin: Vec3, normal: Vec3): G => ({ type: "plane", origin, normal });
const provenance = { by: "test", at: "2026-12-24T00:00:00Z", origin: "ai" as const, verified: false };

export function part(id: string, refs: Record<string, G> = {}): ItemView {
  return {
    item: { id, kind: "cell", schemaVersion: 2, is: { cell: id }, title: id, cellKind: "mechanical", children: [] }, dir: id,
    bodies: [{
      body: { id: `${id}-body`, kind: "mechanical-body", schemaVersion: 1, is: { body: `${id}-body` }, title: id, units: "mm", about: [] }, step: "x.step",
      refs: Object.entries(refs).map(([r, geometry]) => ({ id: r, kind: "named-ref", is: { ref: r }, name: r, aliases: [], body: `${id}-body`, role: "other", geometry, faces: [], provenance }) as NamedRef),
    }],
  };
}
export const place = (t: Vec3 = [0, 0, 0], ax: Vec3 = [0, 0, 1], deg = 0): Transform => { const h = (deg * Math.PI) / 360; return { translate: t, rotate: [ax[0] * Math.sin(h), ax[1] * Math.sin(h), ax[2] * Math.sin(h), Math.cos(h)] }; };
const end = (s: string) => { const [instance, ref] = s.split(":"); return { instance: instance!, ref: `ref:${ref}` }; };
export const mate = (id: string, type: MateType, a: string, b?: string, more: Partial<MateDraftWithId> = {}): MateDraftWithId => ({ id, mate: type, title: id, a: end(a), ...(b ? { b: end(b) } : {}), ...more });
export const view = (instances: [string, ItemView, Transform][]): AssemblyView => ({
  assembly: { id: "asm", kind: "assembly", schemaVersion: 1, instances: [] },
  item: { id: "mech", kind: "cell", schemaVersion: 2, is: { cell: "mech" }, title: "Mech", cellKind: "assembly", children: [] },
  instances: instances.map(([id, v, transform]) => ({ id, alias: id, transform, view: v })), interfaces: [],
});

/** A solid box's properties per unit density, from its formulas. */
export function boxProps(centre: Vec3, size: Vec3): MassResult {
  const [a, b, c] = size, volume = a * b * c, k = volume / 12;
  return { volume, area: 2 * (a * b + b * c + a * c), centre, inertia: [[k * (b * b + c * c), 0, 0], [0, k * (a * a + c * c), 0], [0, 0, k * (a * a + b * b)]] };
}
export const boxMass = (centre: Vec3, size: Vec3, density?: number): PartMass => ({ bodies: [{ name: "box", props: boxProps(centre, size), ...(density !== undefined ? { density } : {}) }] });
export const boxPiece = (v: AssemblyView, id: string, centre: Vec3, size: Vec3): TouchPiece => {
  const t = v.instances.find((i) => i.id === id)!.transform;
  return { part: id, points: [-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].flatMap((z) => applyPoint(t, [centre[0] + (x * size[0]) / 2, centre[1] + (y * size[1]) / 2, centre[2] + (z * size[2]) / 2])))) };
};
export const setup = (more: Partial<Record<keyof MotionSetup, unknown>> = {}): MotionSetup => MotionSetup.parse({ id: "motion-mech", kind: "motion", schemaVersion: 1, assembly: "mech", ...more });
export const input = (v: AssemblyView, mates: MateDraftWithId[], masses: MotionInput["masses"], more: Parameters<typeof setup>[0] = {}): MotionInput => ({ view: v, mates, masses, setup: setup(more) });
