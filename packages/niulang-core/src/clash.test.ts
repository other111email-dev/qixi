import { describe, expect, it } from "vitest";
import { CLASH_DEFAULTS, classifyOverlap, FastChecker, fastOverlap, relativeKey, formatSweep, lerpTransform, MeshBvh, trianglesCross } from "./clash.ts";
import type { Transform, Vec3 } from "./format.ts";
import { IDENTITY } from "./geom.ts";

/** A box's 12 triangles, outward. */
function boxMesh(x0: number, y0: number, z0: number, dx: number, dy: number, dz: number) {
  const v: Vec3[] = [];
  for (const z of [z0, z0 + dz]) for (const y of [y0, y0 + dy]) for (const x of [x0, x0 + dx]) v.push([x, y, z]);
  // corners: i = x + 2y + 4z
  const quads = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
  const index = quads.flatMap(([a, b, c, d]) => [a!, b!, c!, a!, c!, d!]);
  return { position: v.flat(), index };
}
const at = (x: number, y = 0, z = 0): Transform => ({ translate: [x, y, z], rotate: [0, 0, 0, 1] });
const turnZ = (deg: number, about: Vec3 = [0, 0, 0]): Transform => {
  const h = (deg * Math.PI) / 360;
  const q: Transform["rotate"] = [0, 0, Math.sin(h), Math.cos(h)];
  // rotate about a point: t = about − R·about
  const c = Math.cos(2 * h), s = Math.sin(2 * h);
  return { rotate: q, translate: [about[0] - (c * about[0] - s * about[1]), about[1] - (s * about[0] + c * about[1]), 0] };
};

describe("clash classification (D0090)", () => {
  it("a thin overlap within the tolerance is touching, a deeper one a clash", () => {
    expect(classifyOverlap({ volume: 100 * 0.005, area: 200, bbox: [[0, 0, 0], [10, 10, 0.005]] }).status).toBe("touching");
    expect(classifyOverlap({ volume: 100 * 0.5, area: 200 + 20, bbox: [[0, 0, 0], [10, 10, 0.5]] })).toMatchObject({ status: "clash", depth: 0.5 });
    expect(classifyOverlap({ volume: 100, area: 160, bbox: [[35, 0, 2], [40, 10, 4]] }).depth).toBe(2); // the hinge's stop: a 5 × 10 × 2 box
    expect(classifyOverlap({ volume: 0, area: 0, distance: 0 }).status).toBe("touching");
    expect(classifyOverlap({ volume: 0, area: 0, distance: 0.3 }).status).toBe("clear");
    expect(classifyOverlap({ volume: 0, area: 0, apart: 5 }).status).toBe("clear");
    expect(CLASH_DEFAULTS.tolerance).toBe(0.01);
  });
});

describe("the fast mesh check (D0091)", () => {
  const plate = new MeshBvh(boxMesh(0, 0, 0, 40, 10, 2));
  it("plates face to face are not crossing; a plate pushed into the other is", () => {
    expect(fastOverlap(plate, IDENTITY, plate, at(0, 0, 2))).toBe("none");
    expect(fastOverlap(plate, IDENTITY, plate, at(0, 0, 2.005))).toBe("none");
    expect(fastOverlap(plate, IDENTITY, plate, at(0, 0, 1.5))).not.toBe("none"); // sides on the same planes: found from inside
    expect(fastOverlap(plate, IDENTITY, plate, at(3, 2, 1.5))).toBe("crossing");
    expect(fastOverlap(plate, IDENTITY, plate, at(50, 0, 0))).toBe("none");
    // side by side, edge faces on each other
    expect(fastOverlap(plate, IDENTITY, plate, at(40, 0, 0))).toBe("none");
  });
  it("a small box wholly inside a big one is found", () => {
    const big = new MeshBvh(boxMesh(0, 0, 0, 20, 20, 20));
    const small = new MeshBvh(boxMesh(0, 0, 0, 2, 2, 2));
    expect(fastOverlap(big, IDENTITY, small, at(5, 5, 5))).toBe("inside");
    expect(fastOverlap(small, at(5, 5, 5), big, IDENTITY)).toBe("inside");
  });
  it("rotated: two plates in one plane crossing as scissors close", () => {
    // blade 2 in the same layer as blade 1, turning about (5, 5): clear when turned well away, crossing when closed
    expect(fastOverlap(plate, IDENTITY, plate, turnZ(0, [5, 5, 0]))).toBe("inside"); // the same place: nothing crosses, each inside the other
    expect(fastOverlap(plate, IDENTITY, plate, turnZ(30, [5, 5, 0]))).toBe("crossing");
    expect(fastOverlap(plate, IDENTITY, plate, { ...turnZ(180, [0, 0, 0]), translate: [-1, 0, 0] })).toBe("none");
  });
  it("triangles: crossing, coplanar and resting on an edge", () => {
    const t: [Vec3, Vec3, Vec3] = [[0, 0, 0], [10, 0, 0], [0, 10, 0]];
    expect(trianglesCross(t, [[1, 1, -1], [1, 1, 1], [3, 1, 1]], 0.01)).toBe(true);
    expect(trianglesCross(t, [[1, 1, 0], [5, 1, 0], [1, 5, 0]], 0.01)).toBe(false);
    expect(trianglesCross(t, [[1, 1, 0], [5, 1, 0], [1, 1, 3]], 0.01)).toBe(false);
  });
});

describe("the fast check's memory", () => {
  it("the same relative placement gives the same key wherever the pair is", () => {
    const k1 = relativeKey(at(0), turnZ(30, [5, 5, 0]));
    const both = (t: Transform): Transform => ({ rotate: t.rotate, translate: [t.translate[0] + 7, t.translate[1] - 3, t.translate[2] + 1] });
    expect(relativeKey(both(at(0)), both(turnZ(30, [5, 5, 0])))).toBe(k1);
    expect(relativeKey(at(0), turnZ(31, [5, 5, 0]))).not.toBe(k1);
    const plate = new MeshBvh(boxMesh(0, 0, 0, 40, 10, 2));
    const f = new FastChecker();
    expect(f.check("p", plate, IDENTITY, plate, at(3, 2, 1.5))).toBe("crossing");
    expect(f.check("p", plate, at(1), plate, at(4, 2, 1.5))).toBe("crossing");
  });
});

describe("sweeps (D0092)", () => {
  it("lerpTransform goes half way in turn and in place", () => {
    const m = lerpTransform(turnZ(0), turnZ(90), 0.5);
    expect(m.rotate[2]).toBeCloseTo(Math.sin(Math.PI / 8), 9);
  });
  it("says first contact and the runs", () => {
    const text = formatSweep({
      assembly: "hinge", label: "Hinge angle", unit: "°", tolerance: 0.01,
      steps: [0, 10, 20].map((value) => ({ value, clashes: [], touching: [], exact: false })),
      pairs: [{ a: "a", b: "b", aAlias: "Blade A", bAlias: "Blade B", ranges: [[10, 20]], most: { value: 20, volume: 12.3 }, firstContact: 7.5 }],
      timing: { fastMs: 0.4, exactMs: 20, exactSteps: 2, totalMs: 50 },
    });
    expect(text).toContain("Blade A and Blade B overlap from 10° to 20° (most 12.3 mm³ at 20°); first contact at 7.5°");
  });
});
