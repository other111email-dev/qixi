import { describe, expect, it } from "vitest";
import { fitFaces, type StepMesh } from "./faces.ts";
import type { Vec3 } from "./format.ts";
import { angleAt, boxOf, flatSize, measureOne, measureThree, measureTwo, meshEdges, nearestSnap, placeTarget, sizeOf, type SnapPoint, snapPoints } from "./measure.ts";

type Tri = [Vec3, Vec3, Vec3];
/** A mesh from faces given as triangle lists (each face → one brep_faces range), vertices not shared (as OCCT gives them). */
function mesh(faces: Tri[][]): StepMesh {
  const pos: number[] = [], idx: number[] = [], ranges: { first: number; last: number }[] = [];
  for (const tris of faces) {
    const first = idx.length / 3;
    for (const t of tris) for (const p of t) { idx.push(pos.length / 3); pos.push(...p); }
    ranges.push({ first, last: idx.length / 3 - 1 });
  }
  return { attributes: { position: { array: pos } }, index: { array: idx }, brep_faces: ranges };
}
const quad = (a: Vec3, b: Vec3, c: Vec3, d: Vec3): Tri[] => [[a, b, c], [a, c, d]];

/** The demo cube's shape: s mm sides from the origin, faces wound outward. */
function cube(s: number): StepMesh {
  const p = (x: number, y: number, z: number): Vec3 => [x * s, y * s, z * s];
  return mesh([
    quad(p(0, 0, 0), p(0, 1, 0), p(1, 1, 0), p(1, 0, 0)), // bottom
    quad(p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1)), // top
    quad(p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1)), // front (y = 0)
    quad(p(0, 1, 0), p(0, 1, 1), p(1, 1, 1), p(1, 1, 0)), // back
    quad(p(0, 0, 0), p(0, 0, 1), p(0, 1, 1), p(0, 1, 0)), // left
    quad(p(1, 0, 0), p(1, 1, 0), p(1, 1, 1), p(1, 0, 1)), // right
  ]);
}

/** A pin (cylinder side, top and bottom caps) of radius r at (cx, cy), z 0…h, n segments. */
function pin(cx: number, cy: number, r: number, h: number, n = 48): StepMesh {
  const at = (i: number, z: number): Vec3 => [cx + r * Math.cos((2 * Math.PI * i) / n), cy + r * Math.sin((2 * Math.PI * i) / n), z];
  const side: Tri[] = [], top: Tri[] = [], bottom: Tri[] = [];
  for (let i = 0; i < n; i++) {
    side.push(...quad(at(i, 0), at(i + 1, 0), at(i + 1, h), at(i, h)));
    top.push([[cx, cy, h], at(i, h), at(i + 1, h)]);
    bottom.push([[cx, cy, 0], at(i + 1, 0), at(i, 0)]);
  }
  return mesh([side, top, bottom]);
}

describe("meshEdges (Niulang D0101)", () => {
  it("finds the cube's 12 edges, each 20 mm and straight, between two faces", () => {
    const edges = meshEdges([cube(20)]);
    expect(edges).toHaveLength(12);
    for (const e of edges) {
      expect(e.straight).toBe(true);
      expect(e.length).toBeCloseTo(20, 6);
      expect(e.ends).toHaveLength(2);
    }
    // top (1) meets front (2), back (3), left (4), right (5); never bottom (0)
    expect(edges.filter((e) => e.faces.includes(1)).map((e) => e.faces).sort()).toEqual([[1, 2], [1, 3], [1, 4], [1, 5]]);
  });

  it("finds a pin's two rims as full circles", () => {
    const edges = meshEdges([pin(5, 5, 3, 10)]);
    expect(edges).toHaveLength(2);
    for (const e of edges) {
      expect(e.circle?.full).toBe(true);
      expect(e.circle!.radius).toBeCloseTo(3, 6);
      expect(e.circle!.center[0]).toBeCloseTo(5, 6);
      expect(e.ends).toHaveLength(0);
    }
  });
});

describe("measuring (Niulang D0101)", () => {
  const m = [cube(20)];
  const faces = fitFaces(m);
  const edges = meshEdges(m);
  const face = (i: number) => ({ kind: "face" as const, face: faces[i]! });

  it("the gap between opposite faces is the side: 20 mm", () => {
    const r = measureTwo(face(0), face(1));
    expect(r.kind).toBe("gap");
    expect(r.value).toBeCloseTo(20, 6);
    expect(r.text).toMatch(/^20\.00 mm between the flat face and the flat face \(parallel faces\)$/);
  });

  it("neighbouring faces: 90°", () => {
    const r = measureTwo(face(1), face(5));
    expect(r.kind).toBe("angle");
    expect(r.value).toBeCloseTo(90, 4);
  });

  it("an edge alone is its length; a corner to a far face is 20 mm", () => {
    expect(measureOne({ kind: "edge", edge: edges[0]! }).text).toBe("edge 20.00 mm long");
    const corner = { kind: "point" as const, at: [0, 0, 0] as Vec3 };
    expect(measureTwo(corner, face(5)).value).toBeCloseTo(20, 6);
    expect(measureTwo(corner, { kind: "point", at: [20, 20, 20] }).value).toBeCloseTo(Math.sqrt(3) * 20, 6);
  });

  it("two parallel edges on the top: 20 mm apart", () => {
    const top = edges.filter((e) => e.faces.includes(1));
    const a = top.find((e) => e.faces[1] === 2)!, b = top.find((e) => e.faces[1] === 3)!; // front and back edges
    const r = measureTwo({ kind: "edge", edge: a }, { kind: "edge", edge: b });
    expect(r.value).toBeCloseTo(20, 6);
  });

  it("the body's size: 20 × 20 × 20 mm", () => {
    expect(sizeOf(boxOf(faces.flatMap((f) => f.bbox))).text).toBe("Size 20.00 × 20.00 × 20.00 mm (X × Y × Z)");
  });

  it("two holes 22.8 mm apart (the floss pick's): between the axes, with their diameters", () => {
    const a = fitFaces([pin(10, 5, 0.5, 3)])[0]!, b = fitFaces([pin(32.8, 5, 0.5, 3)])[0]!;
    expect(a.surface).toBe("cylinder");
    const r = measureTwo({ kind: "face", face: a }, { kind: "face", face: b });
    expect(r.kind).toBe("axes");
    expect(r.value).toBeCloseTo(22.8, 3);
    expect(r.text).toBe("22.80 mm between the axes of the Ø1.00 cylinder and the Ø1.00 cylinder (Ø1.00 and Ø1.00)");
    expect(measureOne({ kind: "face", face: a }).text).toMatch(/^Ø1\.00 mm cylinder · 3\.00 mm long$/);
    // A rim (circle edge) counts as its hole's axis.
    const rim = meshEdges([pin(32.8, 5, 0.5, 3)])[0]!;
    expect(measureTwo({ kind: "face", face: a }, { kind: "edge", edge: rim }).value).toBeCloseTo(22.8, 3);
    expect(measureOne({ kind: "edge", edge: rim }).text).toBe("Ø1.00 mm circle");
  });

  it("a hole's axis to a side face it runs along", () => {
    const hole = fitFaces([pin(5, 7, 3, 20)])[0]!;
    // left face x = 0: the axis at x = 5
    expect(measureTwo({ kind: "face", face: hole }, face(4)).value).toBeCloseTo(5, 4);
  });

  it("placed targets move with their part", () => {
    const moved = placeTarget(face(1), { translate: [0, 0, 5], rotate: [0, 0, 0, 1] });
    expect(measureTwo(face(0), moved).value).toBeCloseTo(25, 6);
  });
});

describe("Measure's snapping (batch 17 item 5)", () => {
  const edges = meshEdges([cube(20)]);
  const pts = snapPoints(edges);
  // A straight-down view: x, y in mm → px at 10 px per mm (z ignored).
  const top = (p: Vec3) => ({ x: p[0] * 10, y: p[1] * 10 });
  it("lists each corner once, then the middles", () => {
    expect(pts.filter((p) => p.what === "corner")).toHaveLength(8);
    expect(pts.filter((p) => p.what === "middle")).toHaveLength(12);
  });
  it("finds a corner from just outside the part (off its outline), within 14 px", () => {
    const s = nearestSnap(pts, { x: 200 + 9, y: 200 + 6 }, top);
    expect(s?.what).toBe("corner");
    expect(s!.at[0]).toBeCloseTo(20);
    expect(s!.at[1]).toBeCloseTo(20);
    expect(nearestSnap(pts, { x: 200 + 12, y: 200 + 12 }, top)).toBeUndefined(); // 17 px away
  });
  it("prefers a corner to a middle at nearly the same distance, and skips hidden ones", () => {
    const ps: SnapPoint[] = [{ at: [1, 0, 0], what: "middle" }, { at: [1.1, 0, 0], what: "corner" }];
    expect(nearestSnap(ps, { x: 10, y: 0 }, top)?.what).toBe("corner");
    // Of the two corners above each other (top and bottom of the cube), the one hidden is passed over.
    const s = nearestSnap(pts, { x: 201, y: 201 }, top, (p) => p.at[2] > 10);
    expect(s?.at[2]).toBeCloseTo(20);
  });
});

describe("The dimension card's numbers and more angles (batch 17 items 9.1, 9.2)", () => {
  const edges = meshEdges([cube(20)]);
  const straight = edges.filter((e) => e.straight);
  const along = (k: number) => straight.filter((e) => Math.abs(e.ends[1]![k]! - e.ends[0]![k]!) > 1);
  it("ΔX / ΔY / ΔZ of a point-to-point distance", () => {
    const m = measureTwo({ kind: "point", at: [0, 0, 0] }, { kind: "point", at: [20, 0, 20] });
    expect(m.value).toBeCloseTo(Math.hypot(20, 20));
    expect(m.delta).toEqual([20, 0, 20]);
  });
  it("two holes side by side: centre to centre, nearest and farthest rims", () => {
    const a = fitFaces([pin(10, 5, 0.5, 3)])[0]!, b = fitFaces([pin(32.8, 5, 1, 3)])[0]!;
    const m = measureTwo({ kind: "face", face: a }, { kind: "face", face: b });
    expect(m.round!.centres).toBeCloseTo(22.8, 2);
    expect(m.round!.min).toBeCloseTo(21.3, 1);
    expect(m.round!.max).toBeCloseTo(24.3, 1);
  });
  it("two edges meeting at a corner: 90°, not the shortest distance (0)", () => {
    const x = along(0).find((e) => e.ends.some((p) => p[0] === 0 && p[1] === 0 && p[2] === 0))!;
    const z = along(2).find((e) => e.ends.some((p) => p[0] === 0 && p[1] === 0 && p[2] === 0))!;
    const m = measureTwo({ kind: "edge", edge: x }, { kind: "edge", edge: z });
    expect(m.kind).toBe("angle");
    expect(m.value).toBeCloseTo(90);
    expect(m.text).toContain("meet at a corner");
  });
  it("two skew edges: the angle between the lines, and how far apart they are", () => {
    // The bottom's front edge (along X at y 0, z 0) and the top's left edge (along Y at x 0, z 20).
    const x = along(0).find((e) => e.ends.every((p) => p[1] === 0 && p[2] === 0))!;
    const y = along(1).find((e) => e.ends.every((p) => p[0] === 0 && p[2] === 20))!;
    const m = measureTwo({ kind: "edge", edge: x }, { kind: "edge", edge: y });
    expect(m.kind).toBe("angle");
    expect(m.value).toBeCloseTo(90);
    expect(m.text).toContain("20.00 mm apart at the closest");
  });
  it("a three-point angle: the middle point is the vertex", () => {
    expect(angleAt([10, 0, 0], [0, 0, 0], [10, 10, 0]).value).toBeCloseTo(45);
    const m = measureThree({ kind: "point", at: [20, 0, 0], label: "A" }, { kind: "point", at: [0, 0, 0], label: "the corner" }, { kind: "point", at: [-10, 10 * Math.sqrt(3), 0], label: "C" });
    expect(m.value).toBeCloseTo(120);
    expect(m.via).toEqual([0, 0, 0]);
    expect(m.text).toBe("120.0° at the corner between A and C");
  });
});

it("a straight edge and a point: the nearest place along the edge, else its nearer end", () => {
  const line = { kind: "line", from: [-10, 0, 0], to: [10, 0, 0] } as const;
  expect(measureTwo({ ...line, from: [...line.from], to: [...line.to] }, { kind: "point", at: [0, 20, 0] })).toMatchObject({ value: 20, from: [0, 0, 0], to: [0, 20, 0] });
  expect(measureTwo({ kind: "point", at: [13, 4, 0] }, { ...line, from: [...line.from], to: [...line.to] })).toMatchObject({ value: 5, from: [13, 4, 0], to: [10, 0, 0] });
});

describe("a side's width and height (Niulang 0271)", () => {
  it("along its longest straight edge and across it; none for a round cap", () => {
    const c = cube(20), size = flatSize(1, fitFaces([c])[1]!.normal, meshEdges([c]));
    expect(size!.map((x) => +x.toFixed(3))).toEqual([20, 20]);
    const m = measureOne({ kind: "face", face: fitFaces([c])[1]!, size: size! });
    expect(m.text).toContain("20.00 × 20.00 mm");
    expect(m.size).toEqual(size);
    // A round end counts to its outermost place, and only if the arc comes by there.
    const arc = (from: number, to: number, n: number, r: number, cx = 0): Vec3[] => Array.from({ length: n + 1 }, (_, i) => { const w = ((from + ((to - from) * i) / n) * Math.PI) / 180; return [cx + r * Math.cos(w), r * Math.sin(w), 0]; });
    const line = (a: Vec3, b: Vec3) => ({ faces: [1], straight: true, ends: [a, b], length: Math.hypot(a[0] - b[0], a[1] - b[1]), chains: [[a, b]] });
    const round = (pts: Vec3[], r: number, cx = 0) => ({ faces: [1], straight: false, ends: [pts[0]!, pts.at(-1)!], length: 0, chains: [pts], circle: { center: [cx, 0, 0], radius: r, full: false } });
    const wide = (edges: unknown[]) => flatSize(1, [0, 0, 1], edges as never)!.map((x) => +x.toFixed(2));
    for (const n of [6, 7, 8]) expect(wide([line([-10, 5, 0], [10, 5, 0]), line([-10, -5, 0], [10, -5, 0]), round(arc(-90, 90, n, 5, 10), 5, 10), round(arc(90, 270, n, 5, -10), 5, -10)])).toEqual([30, 10]);
    const cutArc = arc(15, 165, 6, 10);
    expect(wide([line(cutArc[0]!, cutArc.at(-1)!), round(cutArc, 10)])[0]).toBe(19.32);
    const p = pin(0, 0, 3, 10);
    fitFaces([p]).forEach((f) => { if (f.surface === "plane") expect(flatSize(f.index, f.normal, meshEdges([p]))).toBeUndefined(); });
  });
});
