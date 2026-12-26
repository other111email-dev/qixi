/**
 * Ink embedded in 3D (batch 25 L4, Niulang D0220): each kind of reading on made-up parts, no STEP, no model. A
 * 60 × 60 × 10 mm plate with a Ø8 hole through its middle, seen from above and in front; strokes are 3D shapes
 * projected through the camera (as a person would draw them on screen), then read back.
 */
import { describe, expect, it } from "vitest";
import type { StepMesh } from "./faces.ts";
import type { Vec3 } from "./format.ts";
import { cameraRay, type DrawCamera, type Px, projectPoint } from "./draw.ts";
import { boxBody } from "./draw-testset.ts";
import { followWorld } from "./ink3d-anchor.ts";
import { embedInk, embedStroke, hitWithNormal, type InkBody, inkWorldWords, MAX_CAST, screenCircle } from "./ink3d.ts";

const SIZE: [number, number] = [800, 600];
const CAM: DrawCamera = { position: [40, -70, 90], target: [0, 0, 5], up: [0, 0, 1], fov: 40 };

/** A plate [-L, L]² × [0, h] with a round hole of radius r through it at the origin, as one STEP mesh with B-rep faces. */
function plateWithHole(L: number, h: number, r: number, n = 32): StepMesh {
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
  const circ = (i: number, z: number): Vec3 => [r * Math.cos(ang(i)), r * Math.sin(ang(i)), z];
  const sq = (i: number, z: number): Vec3 => {
    const c = Math.cos(ang(i)), s = Math.sin(ang(i)), k = L / Math.max(Math.abs(c), Math.abs(s));
    return [c * k, s * k, z];
  };
  const ring = (z: number, up: boolean) => Array.from({ length: n }, (_, i) => (up ? [circ(i, z), sq(i, z), sq(i + 1, z), circ(i + 1, z)] : [circ(i, z), circ(i + 1, z), sq(i + 1, z), sq(i, z)]) as [Vec3, Vec3, Vec3, Vec3]);
  face(ring(h, false)); // top
  face(ring(0, true)); // bottom
  face(Array.from({ length: n }, (_, i) => [circ(i, 0), circ(i + 1, 0), circ(i + 1, h), circ(i, h)] as [Vec3, Vec3, Vec3, Vec3])); // the hole's wall
  const corners: Vec3[] = [[L, -L, 0], [L, L, 0], [-L, L, 0], [-L, -L, 0]];
  for (let k = 0; k < 4; k++) {
    const a = corners[k]!, b = corners[(k + 1) % 4]!;
    face([[a, b, [b[0], b[1], h], [a[0], a[1], h]]]);
  }
  return { attributes: { position: { array: pos } }, index: { array: idx }, brep_faces: faces };
}

const plate: InkBody = { id: "plate", meshes: [plateWithHole(30, 10, 4)] };
const px = (p: Vec3, cam = CAM) => projectPoint(cam, SIZE, p)!;
const dist = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
const circle3 = (c: Vec3, r: number, n = 40, z = c[2]): Vec3[] => Array.from({ length: n + 1 }, (_, i) => [c[0] + r * Math.cos((i / n) * 2 * Math.PI), c[1] + r * Math.sin((i / n) * 2 * Math.PI), z]);

describe("ink in 3D: projection onto the faces", () => {
  it("a wavy stroke on the top face lies on it, and stays there from another camera", () => {
    const path: Vec3[] = Array.from({ length: 30 }, (_, i) => [-20 + (40 * i) / 29, -18 + 3 * Math.sin(i / 3), 10]);
    const w = embedStroke("s1", path.map((p) => px(p)), CAM, SIZE, [plate]);
    expect(w.kind).toBe("surface");
    expect(w.points).toHaveLength(30);
    for (const [i, p] of w.points.entries()) expect(dist(p, path[i]!)).toBeLessThan(0.01);
    // Orbited: the ray to each point from another camera meets the plate at that point (it's on the face, not on a picture).
    const other: DrawCamera = { position: [-80, -20, 60], target: [0, 0, 5], up: [0, 0, 1], fov: 40 };
    for (const p of w.points) {
      const h = hitWithNormal([plate], cameraRay(other, SIZE, px(p as Vec3, other)))!;
      expect(dist(h.point, p)).toBeLessThan(0.05);
    }
    expect(w.words).toMatch(/^drawn on the part, across one face/);
  });
  it("over an edge onto the front face: on both faces", () => {
    const path: Vec3[] = [...Array.from({ length: 10 }, (_, i) => [0, -20 - i, 10] as Vec3), ...Array.from({ length: 8 }, (_, i) => [0, -30, 9 - i] as Vec3)];
    const w = embedStroke("s2", path.map((p) => px(p)), CAM, SIZE, [plate]);
    expect(w.kind).toBe("surface");
    expect(w.words).toContain("2 faces");
    for (const [i, p] of w.points.entries()) expect(dist(p, path[i]!)).toBeLessThan(0.05);
  });
});

describe("ink in 3D: symbols anchored by meaning", () => {
  it("a circle round the hole is a ring about its axis", () => {
    const pts = circle3([0, 0, 10], 7).map((p) => px(p));
    expect(screenCircle(pts)).toBeDefined();
    const w = embedStroke("c1", pts, CAM, SIZE, [plate]);
    expect(w.kind).toBe("ring");
    expect(dist(w.ring!.center, [0, 0, 10])).toBeLessThan(0.01);
    expect(Math.abs(w.ring!.axis[2])).toBeCloseTo(1, 3);
    expect(w.ring!.hole).toBeCloseTo(4, 1);
    expect(w.ring!.radius).toBeGreaterThan(6);
    expect(w.ring!.radius).toBeLessThan(8);
    // Every point on the ring: in the face's plane, the ring's radius from the axis.
    for (const p of w.points) {
      expect(p[2]).toBeCloseTo(10, 2);
      expect(Math.hypot(p[0], p[1])).toBeCloseTo(w.ring!.radius, 2);
    }
    expect(w.words).toMatch(/^a ring round the Ø8 hole at \(0, 0, 10\), about its axis \(Z\)/);
  });
  it("a wobbly circle round the hole still reads as the ring; a circle beside it does not", () => {
    const wob = circle3([0.8, -0.5, 10], 7).map((p, i) => px([p[0] + 0.6 * Math.sin(i * 1.7), p[1] + 0.5 * Math.cos(i * 2.3), 10]));
    expect(embedStroke("c2", wob, CAM, SIZE, [plate]).kind).toBe("ring");
    const beside = circle3([18, 5, 10], 5).map((p) => px(p));
    expect(embedStroke("c3", beside, CAM, SIZE, [plate]).kind).not.toBe("ring");
  });
  it("an arrow into the top face is an arrow along its normal, anchored where its tip lands", () => {
    const tail = px([15, 10, 30]), tip = px([15, 10, 10]);
    const shaft: Px[] = Array.from({ length: 12 }, (_, i) => ({ x: tail.x + ((tip.x - tail.x) * i) / 11, y: tail.y + ((tip.y - tail.y) * i) / 11 }));
    const a = Math.atan2(tip.y - tail.y, tip.x - tail.x);
    const barb = (s: number) => ({ x: tip.x - 12 * Math.cos(a + s * 0.5), y: tip.y - 12 * Math.sin(a + s * 0.5) });
    const w = embedStroke("a1", [...shaft, barb(1), tip, barb(-1)], CAM, SIZE, [plate]);
    expect(w.kind).toBe("arrow");
    expect(dist(w.arrow!.at, [15, 10, 10])).toBeLessThan(0.3);
    expect(w.arrow!.normal[2]).toBeCloseTo(1, 3);
    expect(w.arrow!.out).toBe(false);
    expect(w.arrow!.length).toBeGreaterThan(15);
    expect(w.arrow!.length).toBeLessThan(25);
    // The shaft stands on the face along +Z (x, y stay at the anchor).
    for (const p of w.points.slice(0, 12)) expect(Math.hypot(p[0] - w.arrow!.at[0], p[1] - w.arrow!.at[1])).toBeLessThan(0.01);
    expect(w.words).toMatch(/^an arrow into the face at .*along its normal \(−Z\)/);
  });
  it("an arrow out of the top face reads as out of it", () => {
    const tail = px([-12, 8, 10]), tip = px([-12, 8, 28]);
    const shaft: Px[] = Array.from({ length: 12 }, (_, i) => ({ x: tail.x + ((tip.x - tail.x) * i) / 11, y: tail.y + ((tip.y - tail.y) * i) / 11 }));
    const a = Math.atan2(tip.y - tail.y, tip.x - tail.x);
    const barb = (s: number) => ({ x: tip.x - 12 * Math.cos(a + s * 0.5), y: tip.y - 12 * Math.sin(a + s * 0.5) });
    const w = embedStroke("a2", [...shaft, barb(1), tip, barb(-1)], CAM, SIZE, [plate]);
    expect(w).toMatchObject({ kind: "arrow", arrow: { out: true } });
    expect(w.words).toContain("out of the face");
  });
  it("a line from corner to corner is between exactly those corners (batch 17 item 12)", () => {
    const a = px([-30, -30, 10]), b = px([30, -30, 10]);
    const line: Px[] = Array.from({ length: 20 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / 19 + (i % 2 ? 1.5 : -1), y: a.y + ((b.y - a.y) * i) / 19 + 2 }));
    const w = embedStroke("l1", line, CAM, SIZE, [plate]);
    expect(w.kind).toBe("segment");
    expect(w.segment).toMatchObject({ from: [-30, -30, 10], to: [30, -30, 10], fromWhat: "corner", toWhat: "corner", length: 60 });
    expect(w.points[0]).toEqual([-30, -30, 10]);
    expect(w.points.at(-1)).toEqual([30, -30, 10]);
    expect(w.words).toBe("a line from corner (-30, -30, 10) to corner (30, -30, 10), 60 mm apart");
  });
  it("a small circle round a corner is a marker on it", () => {
    const c = px([30, 30, 10]);
    const pts: Px[] = Array.from({ length: 33 }, (_, i) => ({ x: c.x + 18 * Math.cos((i / 32) * 2 * Math.PI), y: c.y + 15 * Math.sin((i / 32) * 2 * Math.PI) }));
    const w = embedStroke("m1", pts, CAM, SIZE, [plate]);
    expect(w).toMatchObject({ kind: "marker", marker: { at: [30, 30, 10], what: "corner" } });
    expect(w.words).toBe("a mark on the corner (30, 30, 10)");
  });
});

describe("ink in 3D: off the part, and ambiguous", () => {
  const forward = (cam: DrawCamera): Vec3 => {
    const d = [cam.target[0]! - cam.position[0]!, cam.target[1]! - cam.position[1]!, cam.target[2]! - cam.position[2]!];
    const l = Math.hypot(d[0]!, d[1]!, d[2]!);
    return [d[0]! / l, d[1]! / l, d[2]! / l];
  };
  const onPlaneFacing = (pts: readonly (readonly number[])[], origin: readonly number[], cam: DrawCamera) => {
    const f = forward(cam);
    return pts.every((p) => Math.abs((p[0]! - origin[0]!) * f[0] + (p[1]! - origin[1]!) * f[1] + (p[2]! - origin[2]!) * f[2]) < 1e-3);
  };
  it("a note in empty space hangs on a plane facing the drawing camera at the nearest geometry's depth", () => {
    const pts: Px[] = Array.from({ length: 20 }, (_, i) => ({ x: 80 + 6 * i, y: 40 + 4 * Math.sin(i) }));
    const w = embedStroke("h1", pts, CAM, SIZE, [plate]);
    expect(w.kind).toBe("hung");
    expect(onPlaneFacing(w.points, w.plane!.origin, CAM)).toBe(true);
    // Drawn back through the camera it was drawn from, it is where it was drawn.
    for (const [i, p] of w.points.entries()) {
      const q = px(p as Vec3);
      expect(Math.hypot(q.x - pts[i]!.x, q.y - pts[i]!.y)).toBeLessThan(0.05);
    }
    expect(w.words).toMatch(/^a note off the part, hung at the part's depth/);
  });
  it("half on, half off the part hangs (never torn), as does a stroke with no parts at all", () => {
    const on = px([0, -20, 10]);
    const pts: Px[] = Array.from({ length: 20 }, (_, i) => ({ x: on.x - 400 + 22 * i, y: on.y }));
    const w = embedStroke("h2", pts, CAM, SIZE, [plate]);
    expect(w.kind).toBe("hung");
    expect(w.words).toContain("partly off the part");
    const none = embedStroke("h3", pts, CAM, SIZE, []);
    expect(none.kind).toBe("hung");
    expect(onPlaneFacing(none.points, CAM.target, CAM)).toBe(true);
  });
  it("across a silhouette (from a tall block onto the plate far behind it) hangs at the nearer depth", () => {
    const block = boxBody("block", [-5, -40, 0], [5, -35, 60]);
    const top = px([0, -37.5, 60]), plateFar = px([0, 25, 10]);
    const pts: Px[] = Array.from({ length: 24 }, (_, i) => ({ x: top.x + ((plateFar.x - top.x) * i) / 23, y: top.y + ((plateFar.y - top.y) * i) / 23 }));
    const w = embedStroke("h4", pts, CAM, SIZE, [plate, block]);
    expect(w.kind).toBe("hung");
    expect(w.words).toContain("across the part's edge");
  });
  it("embedInk reads each stroke by id; the words list what isn't flat", () => {
    const pts = circle3([0, 0, 10], 7).map((p) => px(p));
    const out = embedInk({ strokes: [{ id: "a", points: pts }, { id: "b", points: [] }], camera: CAM, size: SIZE }, [plate]);
    expect(out.map((w) => [w.stroke, w.kind])).toEqual([["a", "ring"], ["b", "flat"]]);
    expect(inkWorldWords(out)).toBe(`- ${out[0]!.words}`);
  });

  it("a long stroke on a finely meshed part reads fast: at most MAX_CAST points cast, through the tree (review item 7)", () => {
    const fine: InkBody = { id: "fine", meshes: [plateWithHole(30, 10, 4, 4096)] }; // ~16k triangles
    const path: Vec3[] = Array.from({ length: 600 }, (_, i) => [-25 + (50 * i) / 599, -20 + 2 * Math.sin(i / 20), 10]);
    // CPU time of this thread, not the clock (batch 41 fx4): the clock gave 3962 ms at load ~11 on 4 threads (the
    // standalone check) for the same code that passes at load ~5; the CPU this thread used is what the code costs.
    // Not process.cpuUsage: that counts V8's own GC and compiler threads too, and went over 1500 at 1.1 s of clock.
    // (Through globalThis: this package has no Node types, D0019; vitest always runs it in Node.)
    type Cpu = { user: number; system: number };
    const proc = (globalThis as unknown as { process: { threadCpuUsage(since?: Cpu): Cpu } }).process;
    const t0 = proc.threadCpuUsage();
    const w = embedStroke("long", path.map((p) => px(p)), CAM, SIZE, [fine]);
    const used = proc.threadCpuUsage(t0);
    const ms = (used.user + used.system) / 1000;
    expect(w.kind).toBe("surface");
    expect(w.points.length).toBe(MAX_CAST);
    expect(dist(w.points[0]!, path[0]!)).toBeLessThan(0.01);
    expect(dist(w.points.at(-1)!, path.at(-1)!)).toBeLessThan(0.01);
    expect(ms, `${ms} ms of CPU`).toBeLessThan(1500);
  });
});

// Qixi Q0088 (batch 50 item 6). Ben, 2026-12-26: "Sometimes i might draw circle that doesn't start touching part. So
// instead, have any stroke that starts on 3d window be 3d." Each circle is looked at in the model: it must still be one
// flat loop round what it was drawn round, and be where it was drawn through its own camera.
describe("ink in 3D: a circle that starts beside the part (Q0088)", () => {
  const box = boxBody("box", [-30, -20, 0], [30, 20, 10]);
  /** Drawn from the left of its middle, as a person draws, a little unsteady. */
  const drawn = (c: Px, r: number): Px[] => Array.from({ length: 41 }, (_, i) => {
    const a = Math.PI + (i / 40) * 2 * Math.PI;
    return { x: c.x + r * Math.cos(a) + 1.2 * Math.sin(i * 1.7), y: c.y + r * Math.sin(a) + Math.cos(i * 2.3) };
  });
  const whereDrawn = (points: readonly (readonly number[])[], pts: Px[], cam = CAM) => {
    for (const [i, p] of points.entries()) {
      const q = px(p as Vec3, cam);
      expect(Math.hypot(q.x - pts[i]!.x, q.y - pts[i]!.y)).toBeLessThan(0.1);
    }
  };
  /** Every point on the plane z = 10 (the top face's), and the loop holds the point it was drawn round. */
  const onTopRound = (points: readonly (readonly number[])[], round: Vec3) => {
    for (const p of points) expect(p[2]).toBeCloseTo(10, 2);
    const angles = points.map((p) => Math.atan2(p[1]! - round[1], p[0]! - round[0]));
    let turn = 0;
    for (let i = 1; i < angles.length; i++) turn += Math.atan2(Math.sin(angles[i]! - angles[i - 1]!), Math.cos(angles[i]! - angles[i - 1]!));
    expect(Math.abs(turn)).toBeGreaterThan(5.5);
  };

  it("round part of an edge, half off the part: lies whole on the face's plane, past its edge", () => {
    const pts = drawn(px([15, 20, 10]), 40);
    const w = embedStroke("e1", pts, CAM, SIZE, [box]);
    expect(w.kind).toBe("surface");
    expect(w.words).toMatch(/^a loop on the plane of Top face, running past its edge/);
    onTopRound(w.points, [15, 20, 10]);
    whereDrawn(w.points, pts);
    // It follows that face when the part changes.
    expect(w.anchors).toHaveLength(1);
  });
  it("just over an edge: no bit of it bends up where it misses the part", () => {
    const w = embedStroke("e2", drawn(px([13, 13, 10]), 40), CAM, SIZE, [box]);
    expect(w.kind).toBe("surface");
    onTopRound(w.points, [13, 13, 10]);
  });
  it("over the front edge, as much on one face as on the other: not folded, hung at the edge", () => {
    const pts = drawn(px([15, -20, 10]), 40);
    const w = embedStroke("e3", pts, CAM, SIZE, [box]);
    expect(w.kind).toBe("hung");
    expect(w.words).toMatch(/^a loop round part of what is seen, hung at the depth/);
    whereDrawn(w.points, pts);
    // The plane goes through the part there, not in front of or behind it.
    expect(dist(w.plane!.origin, CAM.position)).toBeLessThan(dist([15, 0, 10], CAM.position) + 2);
    const mid = w.points.reduce<Vec3>((s, p) => [s[0] + p[0]! / w.points.length, s[1] + p[1]! / w.points.length, s[2] + p[2]! / w.points.length], [0, 0, 0]);
    expect(dist(mid, [15, -20, 10])).toBeLessThan(6);
  });
  it("round a corner: a marker on it, or, wide, a loop round it", () => {
    const small = embedStroke("k1", drawn(px([-30, 20, 10]), 45), CAM, SIZE, [box]);
    expect(small).toMatchObject({ kind: "marker", marker: { at: [-30, 20, 10], what: "corner" } });
    onTopRound(small.points, [-30, 20, 10]);
    const wide = embedStroke("k2", drawn(px([30, -20, 10]), 95), CAM, SIZE, [box]);
    expect(wide.kind).toBe("surface");
    onTopRound(wide.points, [30, -20, 10]);
  });
  it("round a whole body, big or small on screen: goes round the body, and is no mark on one of its corners", () => {
    const pts = drawn(px([0, 0, 5]), 275);
    const w = embedStroke("b1", pts, CAM, SIZE, [box]);
    expect(w.words).toMatch(/^a loop round the whole body box, on the plane of Top face, its middle at \(/);
    onTopRound(w.points, [0, 0, 10]);
    const far: DrawCamera = { ...CAM, position: [240, -420, 540] };
    const small = embedStroke("b2", drawn(px([0, 0, 5], far), 60), far, SIZE, [box]);
    expect(small.kind).toBe("surface");
    expect(small.words).toContain("round the whole body box");
    // Seen from low down a flat box's faces take no more of it: hung at its middle.
    const under: DrawCamera = { position: [120, -120, 20], target: [0, 0, 5], up: [0, 0, 1], fov: 40 };
    const uw = embedStroke("b4", drawn(px([0, 0, 5], under), 215), under, SIZE, [box]);
    expect(uw).toMatchObject({ kind: "hung" });
    expect(uw.words).toMatch(/^a loop round the whole body box, hung at the middle of it/);
    // Seen from a cube's edge no face has most of it: hung at the body's middle.
    const low: DrawCamera = { position: [120, -120, 25], target: [0, 0, 15], up: [0, 0, 1], fov: 40 };
    const cube = boxBody("cube", [-15, -15, 0], [15, 15, 30]);
    const lw = embedStroke("b3", drawn(px([0, 0, 15], low), 150), low, SIZE, [cube]);
    expect(lw).toMatchObject({ kind: "hung" });
    expect(lw.words).toMatch(/^a loop round the whole body cube, hung at the middle of it, facing .*, its middle at \(/);
    for (const [a, v] of [0, 0, 15].entries()) expect(lw.points.reduce((t, p) => t + p[a]!, 0) / lw.points.length).toBeCloseTo(v, -1);
  });
  it("on a round side it hardly bends over, it stays on the part; in empty space it hangs; round a hole it is a ring", () => {
    // A Ø60 rod along Z.
    const n = 64, pos: number[] = [], idx: number[] = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 2 * Math.PI, b = ((i + 1) / n) * 2 * Math.PI, k = pos.length / 3;
      for (const [t, z] of [[a, -40], [b, -40], [b, 40], [a, 40]] as const) pos.push(30 * Math.cos(t), 30 * Math.sin(t), z);
      idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
    }
    const rod: InkBody = { id: "rod", meshes: [{ attributes: { position: { array: pos } }, index: { array: idx }, brep_faces: [{ first: 0, last: 2 * n - 1 }] }] };
    const side: DrawCamera = { position: [0, -150, 0], target: [0, 0, 0], up: [0, 0, 1], fov: 40 };
    const r = embedStroke("r1", drawn({ x: 400, y: 300 }, 40), side, SIZE, [rod]);
    expect(r.kind).toBe("surface");
    for (const p of r.points) expect(Math.hypot(p[0]!, p[1]!)).toBeCloseTo(30, 0);
    expect(embedStroke("s1", drawn({ x: 90, y: 80 }, 40), CAM, SIZE, [box]).kind).toBe("hung");
    expect(embedStroke("h1", drawn(px([0, 0, 10]), 45), CAM, SIZE, [plate]).kind).toBe("ring");
  });
  // The review of the first cut (docs/batch-50-reports/review-6.md), findings 1, 2, 5 and 6.
  it("round a small part in front of a plate: goes round that part, not on the plate behind it, and says which", () => {
    const base = boxBody("plate", [-100, -100, -5], [100, 100, 0]);
    const cam: DrawCamera = { position: [0, -120, 260], target: [0, 0, 0], up: [0, 0, 1], fov: 40 };
    for (const [z, r] of [[0, 45], [30, 45], [60, 45], [30, 90]] as const) {
      const part = boxBody("sensor", [-4, -4, z], [4, 4, z + 8]);
      const pts = drawn(px([0, 0, z + 4], cam), r);
      const w = embedStroke("p1", pts, cam, SIZE, [base, part]);
      expect(w.words, `${z} mm above`).toContain("round the whole body sensor");
      whereDrawn(w.points, pts, cam);
      const mid = [0, 1, 2].map((a) => (Math.min(...w.points.map((p) => p[a]!)) + Math.max(...w.points.map((p) => p[a]!))) / 2);
      expect(dist(mid, [0, 0, z + 4]), `${z} mm above`).toBeLessThan(8);
      // It follows the part it goes round.
      expect(w.anchors!.map((a) => a.body)).toEqual(["sensor"]);
      const up = followWorld(w, [base, boxBody("sensor", [-4, -4, z + 20], [4, 4, z + 28])]);
      expect(up.changed).toBe(true);
      expect(up.world.points[0]![2]! - w.points[0]![2]!).toBeCloseTo(20, 2);
      if (w.plane) expect(up.world.plane!.origin[2]! - w.plane.origin[2]!).toBeCloseTo(20, 2);
    }
  });
  it("round a part standing on a plate: stays on the plate when the part gets taller, and goes with the part when it moves", () => {
    const base = boxBody("plate", [-100, -100, -5], [100, 100, 0]), cam: DrawCamera = { position: [0, -120, 260], target: [0, 0, 0], up: [0, 0, 1], fov: 40 };
    const w = embedStroke("p2", drawn(px([0, 0, 4], cam), 45), cam, SIZE, [base, boxBody("part", [-4, -4, 0], [4, 4, 8])]);
    expect(w.words).toMatch(/round the whole body part, on the plane of Top face/);
    const taller = followWorld(w, [base, boxBody("part", [-4, -4, 0], [4, 4, 12])]).world;
    for (const p of taller.points) expect(p[2]).toBeCloseTo(0, 2);
    const moved = followWorld(w, [base, boxBody("part", [16, -4, 0], [24, 4, 8])]).world;
    for (const [i, p] of moved.points.entries()) expect(p[0]! - w.points[i]![0]!).toBeCloseTo(20, 2);
  });
  it("round many parts, most of them hidden: the rays cast don't grow with the parts", () => {
    // 600 blocks, 200 across the top of two layers under them. Each ray asks each body for its meshes: counted on one.
    const all = Array.from({ length: 600 }, (_, i) => { const x = (i % 20) * 3 - 30, y = (Math.floor(i / 20) % 10) * 3 - 15, z = -3 * Math.floor(i / 200); return boxBody(`b${i}`, [x, y, z], [x + 2.9, y + 2.9, z + 2.9]); });
    let asked = 0;
    const { meshes, ...rest } = all[0]!;
    all[0] = Object.defineProperty({ ...rest } as (typeof all)[0], "meshes", { enumerable: true, get: () => (asked++, meshes) });
    const w = embedStroke("m1", drawn(px([0, 0, 0]), 225), CAM, SIZE, all);
    expect(w.words).toMatch(/^a loop round \d+ whole bodies/);
    expect(asked).toBeGreaterThan(200);
    expect(asked).toBeLessThan(600);
  });
  it("a body the camera can't see decides nothing: a corner with a screw behind it is a mark on the corner", () => {
    const housing = boxBody("housing", [-30, -20, -30], [30, 20, 10]), screw = boxBody("screw", [16.5, -8.5, -3.5], [19.5, -5.5, -0.5]);
    for (const r of [45, 70]) {
      const pts = drawn(px([30, -20, 10]), r);
      const w = embedStroke("c1", pts, CAM, SIZE, [housing, screw]);
      expect(w).toMatchObject({ kind: "marker", marker: { at: [30, -20, 10], what: "corner" } });
      expect(w).toEqual(embedStroke("c1", pts, CAM, SIZE, [housing]));
    }
  });
  it("over the edge of a plate, near a lower corner seen past it: on the plate's top, not at that corner behind it", () => {
    const plate2 = boxBody("plate", [-30, -25, 0], [30, 25, 8]), cam: DrawCamera = { position: [55, -115, 130], target: [0, 0, 10], up: [0, 0, 1], fov: 40 }, size: [number, number] = [860, 700];
    const w = embedStroke("m1", drawn(projectPoint(cam, size, [30, 8, 8])!, 60), cam, size, [plate2]);
    for (const p of w.points) expect(p[2]).toBeCloseTo(8, 2);
    expect(w.words).toMatch(/^a mark on the edge middle \(30, 0, 8\)|^a loop on the plane of Top face/);
  });
  it("its words say where it is after the part changed", () => {
    const w = embedStroke("e1", drawn(px([15, 20, 10]), 40), CAM, SIZE, [box]);
    expect(w.words).toMatch(/, 10\)$/);
    const now = followWorld(w, [boxBody("box", [-30, -20, 0], [30, 20, 14])]).world;
    for (const p of now.points) expect(p[2]).toBeCloseTo(14, 2);
    expect(now.words).toMatch(/^a loop on the plane of Top face.*, 14\)$/);
    expect(now.words.match(/\(/g)).toHaveLength(1);
  });
  it("a line over an edge and back is no loop: it lies on both faces, as before", () => {
    const path: Vec3[] = [...Array.from({ length: 12 }, (_, i): Vec3 => [5, -12 - (8 * i) / 11, 10]), ...Array.from({ length: 12 }, (_, i): Vec3 => [5, -20, 10 - (8 * i) / 11])];
    const there = path.map((p) => px(p));
    const w = embedStroke("t1", [...there, ...there.map((p) => ({ x: p.x + 1.5, y: p.y })).reverse()], CAM, SIZE, [box]);
    expect(w.kind).toBe("surface");
    expect(w.words).toContain("across 2 faces");
  });
  it("a line across an edge is read as before (only closed loops changed)", () => {
    const on = px([0, -20, 10]);
    const w = embedStroke("l1", Array.from({ length: 20 }, (_, i) => ({ x: on.x - 400 + 22 * i, y: on.y })), CAM, SIZE, [box]);
    expect(w.kind).toBe("hung");
    expect(w.words).toContain("partly off the part");
  });
});
