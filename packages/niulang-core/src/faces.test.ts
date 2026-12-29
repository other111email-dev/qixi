import { describe, expect, it } from "vitest";
import { faceDistance, fingerprintOf, fitFaces, followFaces, geometryOf, matchFaces, type StepMesh, stepFaces } from "./faces.ts";
import { writeStep } from "./step-writer.ts";

/** A mesh from faces given as triangle lists (each face → one brep_faces range). */
function mesh(faces: [number, number, number][][][]): StepMesh {
  const pos: number[] = [], idx: number[] = [], ranges: { first: number; last: number }[] = [];
  for (const tris of faces) {
    const first = idx.length / 3;
    for (const t of tris) for (const p of t) {
      idx.push(pos.length / 3);
      pos.push(...p);
    }
    ranges.push({ first, last: idx.length / 3 - 1 });
  }
  return { attributes: { position: { array: pos } }, index: { array: idx }, brep_faces: ranges };
}

/** Square in z = h, normal +z. */
const square = (h: number, x0 = 0): [number, number, number][][] => [[[x0, 0, h], [x0 + 10, 0, h], [x0 + 10, 10, h]], [[x0, 0, h], [x0 + 10, 10, h], [x0, 10, h]]];

/** Side of a cylinder around (cx, cy), radius r, z 0…h, outward triangles. */
function tube(cx: number, cy: number, r: number, h: number, n = 32): [number, number, number][][] {
  const out: [number, number, number][][] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 2 * Math.PI, b = ((i + 1) / n) * 2 * Math.PI;
    const p = (t: number, z: number): [number, number, number] => [cx + r * Math.cos(t), cy + r * Math.sin(t), z];
    out.push([p(a, 0), p(b, 0), p(b, h)], [p(a, 0), p(b, h), p(a, h)]);
  }
  return out;
}

describe("face fingerprints (Niulang D0009)", () => {
  it("numbers faces across meshes in order, and fits planes and cylinders", () => {
    const meshes = [mesh([square(0), square(5)]), mesh([tube(3, 4, 2, 6)])];
    expect(stepFaces(meshes).map((f) => [f.index, f.mesh])).toEqual([[0, 0], [1, 0], [2, 1]]);
    const [a, , c] = fitFaces(meshes);
    expect(a!.surface).toBe("plane");
    expect(a!.normal).toEqual([0, 0, 1]);
    expect(a!.area).toBeCloseTo(100, 9);
    expect(c!.surface).toBe("cylinder");
    expect(c!.radius).toBeCloseTo(2, 6);
    expect(c!.axis).toEqual([0, 0, 1]);
    expect(c!.axisPoint![0]).toBeCloseTo(3, 6);
    expect(c!.axisPoint![1]).toBeCloseTo(4, 6);
    const g = geometryOf([c!]);
    expect(g.type).toBe("axis");
    if (g.type === "axis") expect(g.origin).toEqual([3, 4, 6]);
  });

  it("follows picked faces into the part's next shape, whatever their numbers are there (Qixi Q0105)", () => {
    const before = fitFaces([mesh([square(0), tube(3, 4, 2, 6), tube(20, 20, 2, 6)])]);
    // A face put before them: every number is one more.
    expect(followFaces(before, fitFaces([mesh([square(9), square(0), tube(3, 4, 2, 6), tube(20, 20, 2, 6)])]), [1, 0])).toEqual([2, 1]);
    // The picked one gone: never the one beside it, however alike.
    const pair = fitFaces([mesh([tube(3, 4, 2, 6), tube(8, 4, 2, 6)])]);
    expect(followFaces(pair, fitFaces([mesh([tube(8, 4, 2, 6)])]), [0])).toBeUndefined();
    expect(followFaces(pair, fitFaces([mesh([tube(8, 4, 2, 6)])]), [1])).toEqual([0]);
    // Two as near as each other: not sure, so not said.
    expect(followFaces(fitFaces([mesh([square(0)])]), fitFaces([mesh([square(1), square(-1)])]), [0])).toBeUndefined();
  });

  it("finds a ref's faces again when they moved a little, and not when they're gone", () => {
    const before = fitFaces([mesh([square(0), tube(3, 4, 2, 6)])]);
    const stored = [fingerprintOf(before[1]!)];
    const moved = fitFaces([mesh([square(0), tube(3.6, 4, 2, 6), tube(20, 20, 2, 6)])]);
    const m = matchFaces(stored, moved);
    expect(m?.map((f) => f.index)).toEqual([1]);
    expect(faceDistance(stored[0]!, fingerprintOf(moved[1]!))).toBeLessThan(faceDistance(stored[0]!, fingerprintOf(moved[2]!)));
    // A different radius isn't the same face; nothing else is close: lost.
    expect(matchFaces(stored, fitFaces([mesh([square(0), tube(3, 4, 3, 6)])]))).toBeUndefined();
    expect(matchFaces(stored, fitFaces([mesh([square(0), tube(30, 4, 2, 6)])]))).toBeUndefined();
  });
});

describe("STEP writer (Niulang D0010)", () => {
  it("writes an AP214 file with exact planes and cylinders, reproducibly", () => {
    const s = writeStep("t", [{ type: "box", min: [0, 0, -2], max: [10, 20, 0] }, { type: "cylinder", base: [5, 5, 0], radius: 3, height: 6 }]);
    expect(s.startsWith("ISO-10303-21;")).toBe(true);
    expect(s).toContain("AUTOMOTIVE_DESIGN");
    expect(s.match(/ADVANCED_FACE/g)).toHaveLength(9);
    expect(s.match(/CYLINDRICAL_SURFACE/g)).toHaveLength(1);
    expect(s.match(/MANIFOLD_SOLID_BREP/g)).toHaveLength(2);
    expect(s).toContain("CARTESIAN_POINT('',(0.,0.,-2.))");
    expect(writeStep("t", [{ type: "box", min: [0, 0, 0], max: [1, 1, 1] }])).toBe(writeStep("t", [{ type: "box", min: [0, 0, 0], max: [1, 1, 1] }]));
    expect(() => writeStep("t", [{ type: "box", min: [0, 0, 0], max: [0, 1, 1] }])).toThrow(/min must be below max/);
  });
});
