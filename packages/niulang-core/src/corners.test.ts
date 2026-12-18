// Corners as mate ends and things to pick (batch 18 item 5, Niulang D0137): point refs mated point to point, onto a
// face, onto an axis; a body's corners with the faces meeting there; a corner's place again from its faces; its name.
import { describe, expect, it } from "vitest";
import type { AssemblyView, ItemView } from "./api.ts";
import type { NamedRef, Transform } from "./format.ts";
import { applyPoint } from "./geom.ts";
import { mateReadings, proposeMate, solveMates } from "./mates.ts";
import { cornerName, cornerPoint, cornersOf, type MeshEdge } from "./measure.ts";

const prov = { by: "Ben", at: "2026-11-28T00:00:00Z", origin: "human" as const, verified: false };
const ref = (id: string, name: string, geometry: NamedRef["geometry"]): NamedRef => ({ id, kind: "named-ref", is: { ref: id }, name, aliases: [], body: "body", role: "other", geometry, faces: [], provenance: prov });

/** Two 10 mm cubes, each with its top-front-right corner, its top face and a pin axis named. */
function cube(id: string): ItemView {
  return {
    item: { id, kind: "cell", schemaVersion: 2, is: { cell: id }, title: id, cellKind: "mechanical", children: [] },
    dir: `products/${id}`,
    bodies: [{ body: { id: `${id}-body`, kind: "mechanical-body", schemaVersion: 1, is: { body: `${id}-body` }, title: id, units: "mm", about: [] }, step: "x.step", refs: [
      ref(`${id}-c`, `${id} top › corner 1`, { type: "point", at: [10, 10, 10] }),
      ref(`${id}-o`, `${id} origin corner`, { type: "point", at: [0, 0, 0] }),
      ref(`${id}-top`, `${id} top`, { type: "plane", origin: [5, 5, 10], normal: [0, 0, 1] }),
      ref(`${id}-pin`, `${id} pin`, { type: "axis", origin: [5, 5, 10], dir: [0, 0, 1], radius: 1 }),
    ] }],
  };
}
const I: Transform = { translate: [0, 0, 0], rotate: [0, 0, 0, 1] };
function world(b: Transform): AssemblyView {
  return {
    assembly: { id: "asm", kind: "assembly", schemaVersion: 1, instances: [] },
    item: { id: "asm-item", kind: "cell", schemaVersion: 2, is: { cell: "asm-item" }, title: "Two cubes", cellKind: "assembly", children: [] },
    instances: [{ id: "a", alias: "A", transform: I, view: cube("ca") }, { id: "b", alias: "B", transform: b, view: cube("cb") }],
    interfaces: [],
  };
}
const near = (p: number[], q: number[]) => p.forEach((x, i) => expect(x).toBeCloseTo(q[i]!, 3));

describe("corners as mate ends (Niulang D0137)", () => {
  it("corner onto corner: coincident, and B's origin corner lands on A's top corner", () => {
    const v = world({ translate: [30, 5, -4], rotate: I.rotate });
    const r = mateReadings(v, { instance: "b", ref: "ref:cb-o" }, { instance: "a", ref: "ref:ca-c" });
    expect(r.readings.map((x) => x.mate.mate)).toEqual(["coincident"]);
    expect(r.readings[0]!.why).toMatch(/point to point/);
    const p = proposeMate(v, [{ id: "g", mate: "ground", title: "A grounded", a: { instance: "a", ref: "ref:ca-top" }, flip: false, offset: 0, state: "kept", suppressed: false }], { instance: "b", ref: "ref:cb-o" }, { instance: "a", ref: "ref:ca-c" });
    near(applyPoint(p.solve.transforms.b!, [0, 0, 0]), [10, 10, 10]);
    expect(p.solve.status).toBe("under"); // it can still turn about the corner
  });

  it("corner on a face: one row (slides on the face); a gap offers distance", () => {
    const v = world({ translate: [30, 5, 25], rotate: I.rotate });
    const r = mateReadings(v, { instance: "b", ref: "ref:cb-o" }, { instance: "a", ref: "ref:ca-top" });
    expect(r.readings.map((x) => x.mate.mate)).toEqual(["coincident", "distance"]);
    expect(r.readings[0]!.why).toMatch(/point on face/);
    const s = solveMates(v, [{ id: "g", mate: "ground", title: "g", a: { instance: "a", ref: "ref:ca-top" }, flip: false, offset: 0, state: "kept", suppressed: false }, { ...r.readings[0]!.mate, id: "m" }]);
    expect(applyPoint(s.transforms.b!, [0, 0, 0])[2]).toBeCloseTo(10, 3);
    expect(s.checks.find((c) => c.mate === "m")!.holds).toBe(true);
  });

  it("corner on an axis: point on axis", () => {
    const v = world({ translate: [30, 5, 25], rotate: I.rotate });
    const r = mateReadings(v, { instance: "b", ref: "ref:cb-o" }, { instance: "a", ref: "ref:ca-pin" });
    expect(r.readings[0]!.why).toMatch(/point on axis/);
    const s = solveMates(v, [{ id: "g", mate: "ground", title: "g", a: { instance: "a", ref: "ref:ca-top" }, flip: false, offset: 0, state: "kept", suppressed: false }, { ...r.readings[0]!.mate, id: "m" }]);
    const at = applyPoint(s.transforms.b!, [0, 0, 0]);
    near([at[0], at[1]], [5, 5]);
  });

  it("an angle mate on a corner says why not", () => {
    const v = world(I);
    expect(() => proposeMate(v, [], { instance: "b", ref: "ref:cb-o" }, { instance: "a", ref: "ref:ca-top" }, { mate: "angle" })).toThrow(/no direction/);
  });
});

describe("a body's corners", () => {
  // Three edges of a box corner at the origin, between faces 0 (z = 0), 1 (x = 0) and 2 (y = 0).
  const edge = (index: number, faces: [number, number], to: [number, number, number]): MeshEdge => ({ index, faces, chains: [[[0, 0, 0], to]], length: 10, straight: true, ends: [[0, 0, 0], to], mid: to.map((x) => x / 2) as never });
  const edges = [edge(0, [0, 1], [0, 10, 0]), edge(1, [0, 2], [10, 0, 0]), edge(2, [1, 2], [0, 0, 10])];

  it("cornersOf: each corner once, with the faces and edges meeting there", () => {
    const cs = cornersOf(edges);
    const o = cs.find((c) => c.at.every((x) => x === 0))!;
    expect(o.faces).toEqual([0, 1, 2]);
    expect(o.edges).toEqual([0, 1, 2]);
    expect(cs).toHaveLength(4);
  });

  it("cornerPoint: three flat faces meet at one point; fewer: undefined", () => {
    const f = (normal: [number, number, number], centroid: [number, number, number]) => ({ surface: "plane", normal, centroid });
    expect(cornerPoint([f([0, 0, 1], [3, 4, 10]), f([1, 0, 0], [10, 2, 5]), f([0, 1, 0], [1, 10, 7])])).toEqual([10, 10, 10]);
    expect(cornerPoint([f([0, 0, 1], [3, 4, 10]), f([1, 0, 0], [10, 2, 5])])).toBeUndefined();
  });

  it("cornerName: the first named face and its corner's number from the top; no name: its faces", () => {
    const cs = cornersOf(edges);
    const o = cs.find((c) => c.at.every((x) => x === 0))!;
    expect(cornerName(o, cs, (f) => (f === 1 ? "Left" : undefined))).toBe("Left › corner 3");
    expect(cornerName(o, cs, () => undefined)).toBe("Corner (faces 0, 1, 2)");
  });
});
