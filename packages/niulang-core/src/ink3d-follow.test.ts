/**
 * Niulang 0222 (batch 26 N6): the reader on big bodies (d2), ink that follows its face through a change (d3), a
 * circle round a through hole on the rim facing the camera (the far-rim fix), marks on holes, text lying on its face
 * or plane, and the views' names. Made-up parts, no STEP, no model.
 */
import { describe, expect, it } from "vitest";
import type { StepMesh } from "./faces.ts";
import type { Vec3 } from "./format.ts";
import { type DrawCamera, projectPoint } from "./draw.ts";
import { embedInk, embedStroke, embedText, type InkBody, viewFromName } from "./ink3d.ts";
import { anchorStored, followWorld } from "./ink3d-anchor.ts";

const SIZE: [number, number] = [800, 600];
const TOP: DrawCamera = { position: [6, -10, 120], target: [0, 0, 0], up: [0, 0, 1], fov: 40 };
const BELOW: DrawCamera = { position: [6, -10, -120], target: [0, 0, 0], up: [0, 0, 1], fov: 40 };
const SIDE: DrawCamera = { position: [40, -70, 90], target: [0, 0, 5], up: [0, 0, 1], fov: 40 };

/** A plate [-L, L]² × [0, h] with a round hole of radius r through it at (hx, hy), one STEP mesh with B-rep faces (top, bottom, hole wall, four sides). */
function plate(L: number, h: number, r: number, hx = 0, hy = 0, n = 48): StepMesh {
  const pos: number[] = [], idx: number[] = [], faces: { first: number; last: number }[] = [];
  const v = (p: Vec3) => (pos.push(...p), pos.length / 3 - 1);
  let tri = 0;
  const face = (quads: [Vec3, Vec3, Vec3, Vec3][]) => {
    const first = tri;
    for (const q of quads) {
      const [a, b, c, d] = q.map(v) as [number, number, number, number];
      idx.push(a, b, c, a, c, d);
      tri += 2;
    }
    faces.push({ first, last: tri - 1 });
  };
  const ang = (i: number) => (i / n) * 2 * Math.PI;
  const circ = (i: number, z: number): Vec3 => [hx + r * Math.cos(ang(i)), hy + r * Math.sin(ang(i)), z];
  // The square's edge along the ray from the hole's centre (the square is convex, so every ray meets it once).
  const sq = (i: number, z: number): Vec3 => {
    const c = Math.cos(ang(i)), s = Math.sin(ang(i));
    const t = Math.min(c > 1e-12 ? (L - hx) / c : c < -1e-12 ? (-L - hx) / c : Infinity, s > 1e-12 ? (L - hy) / s : s < -1e-12 ? (-L - hy) / s : Infinity);
    return [hx + c * t, hy + s * t, z];
  };
  const ring = (z: number, up: boolean) => Array.from({ length: n }, (_, i) => (up ? [circ(i, z), sq(i, z), sq(i + 1, z), circ(i + 1, z)] : [circ(i, z), circ(i + 1, z), sq(i + 1, z), sq(i, z)]) as [Vec3, Vec3, Vec3, Vec3]);
  face(ring(h, false)); // 0: top
  face(ring(0, true)); // 1: bottom
  face(Array.from({ length: n }, (_, i) => [circ(i, 0), circ(i, h), circ(i + 1, h), circ(i + 1, 0)] as [Vec3, Vec3, Vec3, Vec3])); // 2: the hole's wall (looking in at its axis: a hole)
  const corners: Vec3[] = [[L, -L, 0], [L, L, 0], [-L, L, 0], [-L, -L, 0]];
  for (let k = 0; k < 4; k++) {
    const a = corners[k]!, b = corners[(k + 1) % 4]!;
    face([[a, b, [b[0], b[1], h], [a[0], a[1], h]]]);
  }
  return { attributes: { position: { array: pos } }, index: { array: idx }, brep_faces: faces };
}
/** A 60 × 40 plate's top face (z = 10) as an n × n grid of small triangles (a big STEP's faces are finely and evenly meshed). */
function grid(n: number): StepMesh {
  const pos = new Float32Array(3 * (n + 1) * (n + 1)), idx = new Uint32Array(6 * n * n);
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) pos.set([-30 + (60 * i) / n, -20 + (40 * j) / n, 10], 3 * (j * (n + 1) + i));
  let k = 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1;
    idx.set([a, b, d, a, d, c], k);
    k += 6;
  }
  return { attributes: { position: { array: pos } }, index: { array: idx }, brep_faces: [{ first: 0, last: 2 * n * n - 1 }] };
}
/** The plate as the view gives it: with its faces' named refs (as a parametric part's build names them). */
const REFS = new Map([[0, { id: "ref-top", name: "Top of Plate" }], [1, { id: "ref-bottom", name: "Bottom of Plate" }], [2, { id: "ref-hole", name: "Hole 1" }]]);
const body = (m: StepMesh, refs = true): InkBody => ({ id: "plate", meshes: [m], ...(refs ? { refOfFace: REFS } : {}) });
const px = (p: Vec3, cam: DrawCamera) => projectPoint(cam, SIZE, p)!;
const circle3 = (c: Vec3, r: number, n = 40): Vec3[] => Array.from({ length: n + 1 }, (_, i) => [c[0] + r * Math.cos((i / n) * 2 * Math.PI), c[1] + r * Math.sin((i / n) * 2 * Math.PI), c[2]]);
const line3 = (a: Vec3, b: Vec3, n = 12): Vec3[] => Array.from({ length: n }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / (n - 1), a[1] + ((b[1] - a[1]) * i) / (n - 1), a[2] + ((b[2] - a[2]) * i) / (n - 1)]);
const dist = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

describe("d2: the reader on a big body", () => {
  it("a 200-point stroke on a 500k-triangle body reads in well under 100 ms (the tree is built once per body)", () => {
    const big = body(grid(501), false); // 2 × 501² ≈ 502k triangles
    expect(big.meshes[0]!.index.array.length / 3).toBeGreaterThan(500_000);
    const path: Vec3[] = Array.from({ length: 200 }, (_, i) => [-25 + (50 * i) / 199, -10 + 2 * Math.sin(i / 15), 10]);
    const pts = path.map((p) => px(p, SIDE));
    embedStroke("warm", pts, SIDE, SIZE, [big]); // builds the tree, the faces, the snap points: once per body
    const t0 = Date.now();
    const w = embedStroke("s", pts, SIDE, SIZE, [big]);
    const ms = Date.now() - t0;
    expect(w.kind).toBe("surface");
    expect(ms).toBeLessThan(100);
  }, 120_000);
});

describe("the far-rim fix: a circle round a through hole lands on the rim facing the camera", () => {
  const sheet = body(plate(20, 1.5, 3));
  it("drawn from above: the top rim; from below: the bottom rim", () => {
    const fromTop = embedStroke("t", circle3([0, 0, 1.5], 5).map((p) => px(p, TOP)), TOP, SIZE, [sheet]);
    expect(fromTop.kind).toBe("ring");
    expect(fromTop.ring!.center[2]).toBeCloseTo(1.5, 3);
    const fromBelow = embedStroke("b", circle3([0, 0, 0], 5).map((p) => px(p, BELOW)), BELOW, SIZE, [sheet]);
    expect(fromBelow.kind).toBe("ring");
    expect(fromBelow.ring!.center[2]).toBeCloseTo(0, 3);
  });
});

describe("marks on a hole", () => {
  const sheet = body(plate(20, 1.5, 3));
  it("a cross through a sheet-metal hole reads as a mark on the hole, drawn at both ends", () => {
    const a = embedStroke("x1", line3([-3.5, -3.5, 1.5], [3.5, 3.5, 1.5]).map((p) => px(p, TOP)), TOP, SIZE, [sheet]);
    const b = embedStroke("x2", line3([-3.5, 3.5, 1.5], [3.5, -3.5, 1.5]).map((p) => px(p, TOP)), TOP, SIZE, [sheet]);
    for (const w of [a, b]) {
      expect(w.kind).toBe("hole");
      expect(w.hole).toMatchObject({ diameter: 6, depth: 1.5, through: true });
      expect(w.hole!.center).toEqual([0, 0, 1.5]);
      expect(w.hole!.ends.map((e) => e[2])).toEqual([1.5, 0]);
      for (const p of w.points) expect(p[2]).toBeCloseTo(1.5, 3);
      expect(w.words).toBe("a mark on the Ø6 hole at (0, 0, 1.5), axis Z, through (1.5 mm): drawn at both ends");
    }
  });
  it("a through hole made blind (closed at the bottom): drawn at its open end only, and says blind", () => {
    const w = embedStroke("x1", line3([-3.5, -3.5, 1.5], [3.5, 3.5, 1.5]).map((p) => px(p, TOP)), TOP, SIZE, [sheet]);
    expect(w.hole!.ends).toHaveLength(2);
    // A floor under the hole, as a pocket's bottom would be.
    const floor: InkBody = { id: "floor", meshes: [{ attributes: { position: { array: [-5, -5, -0.01, 5, -5, -0.01, 5, 5, -0.01, -5, 5, -0.01] } }, index: { array: [0, 2, 1, 0, 3, 2] }, brep_faces: [{ first: 0, last: 1 }] }] };
    const { world, changed } = followWorld(w, [sheet, floor]);
    expect(changed).toBe(true);
    expect(world.hole).toMatchObject({ through: false, ends: [[0, 0, 1.5]] });
    expect(world.words).toBe("a mark on the Ø6 hole at (0, 0, 1.5), axis Z, blind (1.5 mm deep): drawn at its open end");
    // Opened again: both ends, through.
    const again = followWorld(world, [sheet]);
    expect(again.world.hole).toMatchObject({ through: true });
    expect(again.world.hole!.ends).toHaveLength(2);
  });
  it("a dot on the hole, from below, is the hole seen from its bottom end", () => {
    const w = embedStroke("d", [px([0.1, 0, 0], BELOW), px([0.2, 0.1, 0], BELOW)], BELOW, SIZE, [sheet]);
    expect(w.kind).toBe("hole");
    expect(w.hole!.center).toEqual([0, 0, 0]);
  });
  it("a cross on the face beside the hole is not a mark on it", () => {
    const w = embedStroke("n", line3([10, 8, 1.5], [14, 12, 1.5]).map((p) => px(p, TOP)), TOP, SIZE, [sheet]);
    expect(w.kind).toBe("surface");
  });
});

describe("text and step numbers lie on their face or plane", () => {
  const thick = body(plate(30, 10, 4));
  it("text drawn over the top face lies on it, its right the camera's right laid on the face, and follows it", () => {
    const at = px([8, -15, 10], TOP);
    const w = embedText("t", at, { w: 60, h: 16, centre: false, label: 'text "test"' }, TOP, SIZE, [thick]);
    expect(w.kind).toBe("text");
    expect(w.text!.on).toBe("face");
    expect(w.text!.normal).toEqual([0, 0, 1]);
    expect(Math.abs(w.text!.right[2]!)).toBeLessThan(1e-6);
    expect(w.text!.at[2]).toBeCloseTo(10, 3);
    expect(w.anchors?.[0]).toMatchObject({ body: "plate", ref: "ref-top", name: "Top of Plate" });
    expect(w.words).toMatch(/^text "test" lying on Top of Plate at \(/);
  });
  it("off the part, on the plane facing the camera it was drawn from", () => {
    const w = embedText("s", { x: 30, y: 30 }, { w: 20, h: 20, centre: true, label: "step 2" }, TOP, SIZE, [thick]);
    expect(w).toMatchObject({ kind: "text", text: { on: "plane" } });
    expect(w.anchors).toBeUndefined();
    const f = [TOP.target[0]! - TOP.position[0]!, TOP.target[1]! - TOP.position[1]!, TOP.target[2]! - TOP.position[2]!];
    const l = Math.hypot(...f);
    expect(w.text!.normal.map((v, i) => v + f[i]! / l).every((v) => Math.abs(v) < 1e-3)).toBe(true);
  });
  it("embedInk reads text by its box", () => {
    const [w] = embedInk({ strokes: [{ id: "t", points: [px([0, -20, 10], SIDE)], text: { w: 40, h: 14, centre: false, label: 'text "a"' } }], camera: SIDE, size: SIZE }, [thick]);
    expect(w!.kind).toBe("text");
  });
});

describe("d3: ink follows its face", () => {
  it("a circle round a hole follows the hole when it moves (found by its ref)", () => {
    const before = body(plate(30, 10, 4));
    const ring = embedStroke("r", circle3([0, 0, 10], 7).map((p) => px(p, SIDE)), SIDE, SIZE, [before]);
    expect(ring.kind).toBe("ring");
    expect(ring.anchors?.[0]).toMatchObject({ ref: "ref-hole", end: "hi" });
    const after = body(plate(30, 10, 4, 12, 5));
    const { world, changed } = followWorld(ring, [after]);
    expect(changed).toBe(true);
    expect(world.ring!.center).toEqual([12, 5, 10]);
    for (const [i, p] of world.points.entries()) expect(dist(p, [ring.points[i]![0]! + 12, ring.points[i]![1]! + 5, ring.points[i]![2]!])).toBeLessThan(1e-3);
    expect(world.words).toBe("a ring round the Ø8 hole at (12, 5, 10), about its axis (Z)");
    expect(world.lost).toBeUndefined();
    // Followed again with nothing changed: where it is (nothing to write).
    expect(followWorld(world, [after]).changed).toBe(false);
  });
  it("a thicker plate keeps the ring on the top rim (its frame is at the hole's top end)", () => {
    const ring = embedStroke("r", circle3([0, 0, 10], 7).map((p) => px(p, SIDE)), SIDE, SIZE, [body(plate(30, 10, 4))]);
    const { world } = followWorld(ring, [body(plate(30, 14, 4))]);
    expect(world.ring!.center).toEqual([0, 0, 14]);
  });
  it("a stroke on the top face follows a small move with no refs (its fingerprint, as matchFaces finds a face)", () => {
    const path: Vec3[] = Array.from({ length: 20 }, (_, i) => [-20 + 2 * i, -18, 10]);
    const w = embedStroke("s", path.map((p) => px(p, SIDE)), SIDE, SIZE, [body(plate(30, 10, 4), false)]);
    expect(w.kind).toBe("surface");
    expect(w.anchors?.length).toBe(1);
    const raised = plate(30, 12, 4);
    const { world } = followWorld(w, [body(raised, false)]);
    for (const p of world.points) expect(p[2]).toBeCloseTo(12, 3);
  });
  it("a stroke whose face is gone keeps its last place, marked lost, and says so; it comes back when the face does", () => {
    const ring = embedStroke("r", circle3([0, 0, 10], 7).map((p) => px(p, SIDE)), SIDE, SIZE, [body(plate(30, 10, 4))]);
    // A plate whose hole was deleted: no hole wall, no ref-hole.
    const solid = plate(30, 10, 4);
    const noHole: InkBody = { id: "plate", meshes: [{ ...solid, brep_faces: solid.brep_faces!.filter((_, i) => i !== 2) }], refOfFace: new Map([[0, REFS.get(0)!]]) };
    const { world, changed } = followWorld(ring, [noHole]);
    expect(changed).toBe(true);
    expect(world.lost).toBe(true);
    expect(world.points).toEqual(ring.points);
    expect(world.words).toMatch(/; lost its face \(kept where it last was\)$/);
    const back = followWorld(world, [body(plate(30, 10, 4))]);
    expect(back.world.lost).toBeUndefined();
    expect(back.world.words).not.toMatch(/lost/);
  });
  it("a body that's gone from the cell (an assembly's part removed) marks its ink lost (the view gives hidden bodies too)", () => {
    const ring = embedStroke("r", circle3([0, 0, 10], 7).map((p) => px(p, SIDE)), SIDE, SIZE, [body(plate(30, 10, 4))]);
    const { world, changed } = followWorld(ring, [{ ...body(plate(30, 10, 4)), id: "other" }]);
    expect(changed).toBe(true);
    expect(world.lost).toBe(true);
    expect(world.points).toEqual(ring.points);
    expect(world.words).toMatch(/lost its face/);
  });
  it("text on a face follows it", () => {
    const t = embedText("t", px([8, -15, 10], TOP), { w: 60, h: 16, centre: false }, TOP, SIZE, [body(plate(30, 10, 4))]);
    const { world } = followWorld(t, [body(plate(30, 13, 4))]);
    expect(world.text!.at[2]).toBeCloseTo(13, 3);
    expect(world.points[0]![2]).toBeCloseTo(13, 3);
  });
  it("older ink (file v2, no anchors) is anchored from its stored points; else it stays in mm", () => {
    const ring = embedStroke("r", circle3([0, 0, 10], 7).map((p) => px(p, SIDE)), SIDE, SIZE, [body(plate(30, 10, 4))]);
    const { anchors: _, ...old } = ring;
    const anchored = anchorStored(old, [body(plate(30, 10, 4))]);
    expect(anchored?.anchors?.[0]).toMatchObject({ ref: "ref-hole" });
    expect(anchorStored({ ...old, ring: { ...old.ring!, center: [50, 50, 50] } }, [body(plate(30, 10, 4))])).toBeUndefined();
  });
});

describe("the views' names", () => {
  it("say where the camera looks from, as the view cube names directions", () => {
    expect(viewFromName({ position: [0, 0, 100], target: [0, 0, 0] })).toBe("From top");
    expect(viewFromName({ position: [0, 0, -100], target: [0, 0, 0] })).toBe("From bottom");
    expect(viewFromName({ position: [-50, -50, 60], target: [0, 0, 0] })).toBe("From front-left, above");
    expect(viewFromName({ position: [100, 0, 0], target: [0, 0, 0] })).toBe("From right");
    expect(viewFromName({ position: [0, 80, -30], target: [0, 0, 0] })).toBe("From back");
  });
});
