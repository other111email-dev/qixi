/**
 * The draw-to-model test set (batch 12 item 12, Niulang D0045): drawings made from known features, scored by
 * "the right reading in the top three" (and top one). Portable, so the core test, the server test (on the
 * ECC83 enclosure's STEP) and the e2e spec use the same cases and the same stroke maker.
 *
 * A case is a part (a box here; the server test uses the fixture STEPs), a face, what is drawn on it in the
 * face's plane frame (`facePlane`), an arrow, and the feature it means. Strokes are rendered through a camera
 * as a person would draw them: sizes off by a few %, wobble, jitter, a gap or overlap where a loop closes,
 * a two-stroke or one-stroke arrow head. The noise is seeded, so a score is repeatable.
 */
import type { FaceFit, StepMesh } from "./faces.ts";
import { fitFaces } from "./faces.ts";
import type { Vec3 } from "./format.ts";
import { add, norm, scale } from "./geom.ts";
import type { SketchPlane, Vec2 } from "./sketch.ts";
import { type DrawAnswer, type DrawBody, type DrawCamera, facePlane, planePoint, type Px, projectPoint } from "./draw.ts";

/** A box as one STEP mesh with six B-rep faces (two triangles each, wound outward). */
export function boxMesh(min: Vec3, max: Vec3): StepMesh {
  const [x0, y0, z0] = min, [x1, y1, z1] = max;
  const quads: Vec3[][] = [
    [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], // top +z
    [[x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]], // bottom −z
    [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], // front −y
    [[x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1]], // back +y
    [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], // right +x
    [[x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]], // left −x
  ];
  const pos: number[] = [], idx: number[] = [];
  const faces: { first: number; last: number }[] = [];
  quads.forEach((q, i) => {
    const b = pos.length / 3;
    for (const p of q) pos.push(...p);
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    faces.push({ first: 2 * i, last: 2 * i + 1 });
  });
  return { attributes: { position: { array: pos } }, index: { array: idx }, brep_faces: faces };
}

export const FACE_NAMES = ["Top face", "Bottom face", "Front face", "Back face", "Right face", "Left face"] as const;

export function boxBody(id: string, min: Vec3, max: Vec3): DrawBody {
  const meshes = [boxMesh(min, max)];
  return { id, meshes, faces: fitFaces(meshes), refOfFace: new Map(FACE_NAMES.map((n, i) => [i, { id: `ref-${id}-${n.toLowerCase().replace(/ /g, "-")}`, name: n }])) };
}

/** What a case draws, in the face plane's (x, y) mm. */
export type CaseShape = { kind: "rect"; center: Vec2; w: number; h: number; angle?: number } | { kind: "circle"; center: Vec2; d: number };

export interface DrawCase {
  name: string;
  /** Where it comes from: "box" (made here), "enclosure" (the ECC83 fixture STEP, server test), "agent-pen" (hand-drawn points). */
  source: "box" | "enclosure" | "agent-pen";
  /** For a box. */
  box?: { min: Vec3; max: Vec3 };
  /** Face index on the body (a box's: FACE_NAMES). */
  face: number;
  shapes: CaseShape[];
  arrow: { dir: "out" | "in"; length: number };
  /** The camera's direction from the face centre (unit-ish), and distance. */
  view: { from: Vec3; distance: number };
  /** What it means. */
  expect: { op: "pad" | "pocket" | "push-pull"; through?: boolean; length?: number; shapes: CaseShape[] };
  /** Hand-drawn strokes (agent-pen cases): px, with their camera and view size. */
  strokes?: Px[][];
  camera?: DrawCamera;
}

/** Seeded random numbers (mulberry32): the same noise every run. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(Math.max(1e-12, r()))) * Math.cos(2 * Math.PI * r());

export interface Noise {
  /** Drawn size off by up to this fraction (each shape). */
  size: number;
  /** Per-point jitter, px σ. */
  jitter: number;
  /** Slow wobble, px amplitude. */
  wobble: number;
  /** Where a loop closes: gap (+) or overlap (−) as a fraction of the perimeter, up to. */
  closure: number;
  /** Arrow length off by up to this fraction. */
  arrow: number;
}
export const NOISE: Record<"clean" | "rough" | "sloppy", Noise> = {
  clean: { size: 0, jitter: 0, wobble: 0, closure: 0, arrow: 0 },
  rough: { size: 0.06, jitter: 0.8, wobble: 2, closure: 0.04, arrow: 0.15 },
  sloppy: { size: 0.12, jitter: 1.5, wobble: 4, closure: 0.08, arrow: 0.3 },
};

export const VIEW_SIZE: [number, number] = [800, 600];

/** The camera for a case: looking at the face centre from `view.from`, z up. */
export function caseCamera(c: DrawCase, faceCentre: Vec3): DrawCamera {
  const pos = add(faceCentre, scale(norm(c.view.from), c.view.distance));
  return { position: pos, target: faceCentre, up: [0, 0, 1], fov: 40 };
}

function outline(s: CaseShape, k: number, n: number): Vec2[] {
  if (s.kind === "circle") return Array.from({ length: n + 1 }, (_, i) => { const a = (i / n) * 2 * Math.PI; return [s.center[0] + (k * s.d / 2) * Math.cos(a), s.center[1] + (k * s.d / 2) * Math.sin(a)] as Vec2; });
  const ca = Math.cos(s.angle ?? 0), sa = Math.sin(s.angle ?? 0);
  const cs: Vec2[] = [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]].map(([x, y]) => [x! * k * s.w / 2, y! * k * s.h / 2] as Vec2);
  const out: Vec2[] = [];
  for (let i = 0; i < 4; i++) for (let j = 0; j < n / 4; j++) { const t = j / (n / 4); const a = cs[i]!, b = cs[i + 1]!; out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  out.push(cs[4]!);
  return out.map(([x, y]) => [s.center[0] + x * ca - y * sa, s.center[1] + x * sa + y * ca] as Vec2);
}

/** Strokes for a case as a person would draw them (seeded noise). */
export function renderCase(c: DrawCase, plane: SketchPlane, cam: DrawCamera, noise: Noise, seed: number, size: readonly [number, number] = VIEW_SIZE): Px[][] {
  if (c.strokes) return c.strokes;
  const r = rng(seed);
  const strokes: Px[][] = [];
  const proj = (p: Vec3) => projectPoint(cam, size, p) ?? { x: -1e6, y: -1e6 };
  for (const s of c.shapes) {
    const k = 1 + noise.size * (2 * r() - 1);
    const pts = outline(s, k, 64);
    // Close with a gap or an overlap.
    const cl = noise.closure * (2 * r() - 1);
    const m = Math.max(1, Math.round(Math.abs(cl) * pts.length));
    const loop = cl > 0 ? pts.slice(0, pts.length - m) : [...pts, ...pts.slice(1, m + 1)];
    const ph = r() * 6.28, ph2 = r() * 6.28;
    strokes.push(loop.map((p, i) => {
      const q = proj(planePoint(plane, p));
      const w = noise.wobble * Math.sin((i / loop.length) * 6.28 * 2 + ph), w2 = noise.wobble * Math.cos((i / loop.length) * 6.28 * 3 + ph2);
      return { x: q.x + w + noise.jitter * gauss(r), y: q.y + w2 + noise.jitter * gauss(r) };
    }));
  }
  // The arrow from the first shape's centre (or the face centre) along the normal.
  const at = c.shapes[0] ? planePoint(plane, c.shapes[0].center) : (plane.origin as Vec3);
  const L = c.arrow.length * (1 + noise.arrow * (2 * r() - 1));
  const nrm = plane.normal as Vec3;
  const a3 = c.arrow.dir === "out" ? at : add(at, scale(nrm, L));
  const b3 = c.arrow.dir === "out" ? add(at, scale(nrm, L)) : at;
  const A = proj(a3), B = proj(b3);
  const shaft: Px[] = Array.from({ length: 12 }, (_, i) => ({ x: A.x + ((B.x - A.x) * i) / 11 + noise.jitter * gauss(r), y: A.y + ((B.y - A.y) * i) / 11 + noise.jitter * gauss(r) }));
  const ang = Math.atan2(B.y - A.y, B.x - A.x), h = Math.min(14, 0.35 * Math.hypot(B.x - A.x, B.y - A.y));
  const barb = (s: number) => ({ x: B.x - h * Math.cos(ang + s * 0.5), y: B.y - h * Math.sin(ang + s * 0.5) });
  if (r() < 0.5) strokes.push([...shaft, barb(1), B, barb(-1)]); // one stroke with its head
  else strokes.push(shaft, [barb(1), B, barb(-1)]); // shaft, then a V
  return strokes;
}

/** The face's centre and plane, as the reader will find them. */
export function caseFace(body: DrawBody, face: number): { plane: SketchPlane; centre: Vec3; fit: FaceFit } {
  const f = body.faces[face]!;
  return { plane: facePlane(f.centroid, f.normal ?? [0, 0, 1]), centre: f.centroid, fit: f };
}

const close = (a: number, b: number, rel = 0.15, abs = 0.5) => Math.abs(a - b) <= Math.max(abs, rel * Math.abs(b));
/** An arrow is a rough gesture: its distance is right within 35 % (or 1 mm); the dashed number is there to be fixed. */
const closeLength = (a: number, b: number) => close(a, b, 0.35, 1);

/** The rank (1–3) of the right reading, 0 if none of the three is right. */
export function scoreAnswer(a: DrawAnswer, e: DrawCase["expect"]): number {
  for (const r of a.readings) {
    if (r.op !== e.op) continue;
    const f = r.feature as { feature: string; type?: string; length?: number; params?: { distance?: number }; sketch?: { elements: { type: string; id: string; radius?: number; from?: Vec2; to?: Vec2 }[] } };
    if (e.op === "pocket" && e.through && f.type !== "through-all") continue;
    if (e.op === "pocket" && !e.through && (f.type === "through-all" || !closeLength(f.length ?? 0, e.length ?? 0))) continue;
    if (e.op === "pad" && !closeLength(f.length ?? 0, e.length ?? 0)) continue;
    if (e.op === "push-pull" && !closeLength(Math.abs(f.params?.distance ?? 0), e.length ?? 0)) continue;
    if (e.op !== "push-pull") {
      const els = f.sketch?.elements ?? [];
      const circles = els.filter((x) => x.type === "circle").map((x) => 2 * x.radius!).sort((p, q) => p - q);
      const wantC = e.shapes.filter((s): s is Extract<CaseShape, { kind: "circle" }> => s.kind === "circle").map((s) => s.d).sort((p, q) => p - q);
      if (circles.length !== wantC.length || circles.some((d, i) => !close(d, wantC[i]!))) continue;
      const rects = new Map<string, number[]>();
      for (const x of els.filter((x) => x.type === "line")) { const k = x.id.split("-")[0]!; rects.set(k, [...(rects.get(k) ?? []), Math.hypot(x.to![0] - x.from![0], x.to![1] - x.from![1])]); }
      const sizes = [...rects.values()].filter((l) => l.length === 4).map((l) => [l[0]!, l[1]!].sort((p, q) => p - q));
      const wantR = e.shapes.filter((s): s is Extract<CaseShape, { kind: "rect" }> => s.kind === "rect").map((s) => [s.w, s.h].sort((p, q) => p - q));
      if (sizes.length !== wantR.length) continue;
      const okR = wantR.every((w) => sizes.some((s) => close(s[0]!, w[0]!) && close(s[1]!, w[1]!)));
      if (!okR) continue;
    }
    return r.rank;
  }
  return 0;
}

/** The box cases (made here; the server test adds the enclosure's). */
export const BOX_CASES: DrawCase[] = (() => {
  const plate = { min: [-40, -25, 0] as Vec3, max: [40, 25, 8] as Vec3 };
  const block = { min: [0, 0, 0] as Vec3, max: [30, 30, 30] as Vec3 };
  const above: Vec3 = [0.5, -1, 1.1], side: Vec3 = [1, -0.6, 0.5];
  const C: DrawCase[] = [
    { name: "rectangle + arrow out → boss", source: "box", box: plate, face: 0, shapes: [{ kind: "rect", center: [5, 3], w: 20, h: 10 }], arrow: { dir: "out", length: 6 }, view: { from: above, distance: 160 }, expect: { op: "pad", length: 6, shapes: [{ kind: "rect", center: [5, 3], w: 20, h: 10 }] } },
    { name: "circle + arrow in → hole through", source: "box", box: plate, face: 0, shapes: [{ kind: "circle", center: [-15, 0], d: 8 }], arrow: { dir: "in", length: 9 }, view: { from: above, distance: 160 }, expect: { op: "pocket", through: true, shapes: [{ kind: "circle", center: [-15, 0], d: 8 }] } },
    { name: "circle + arrow out → round boss", source: "box", box: plate, face: 0, shapes: [{ kind: "circle", center: [10, -5], d: 12 }], arrow: { dir: "out", length: 10 }, view: { from: above, distance: 160 }, expect: { op: "pad", length: 10, shapes: [{ kind: "circle", center: [10, -5], d: 12 }] } },
    { name: "square + short arrow in → blind pocket", source: "box", box: plate, face: 0, shapes: [{ kind: "rect", center: [0, 0], w: 16, h: 16 }], arrow: { dir: "in", length: 3 }, view: { from: above, distance: 160 }, expect: { op: "pocket", length: 3, shapes: [{ kind: "rect", center: [0, 0], w: 16, h: 16 }] } },
    { name: "ring (two circles) + arrow out → tube", source: "box", box: plate, face: 0, shapes: [{ kind: "circle", center: [0, 0], d: 20 }, { kind: "circle", center: [0, 0], d: 10 }], arrow: { dir: "out", length: 15 }, view: { from: above, distance: 160 }, expect: { op: "pad", length: 15, shapes: [{ kind: "circle", center: [0, 0], d: 20 }, { kind: "circle", center: [0, 0], d: 10 }] } },
    { name: "rectangle on a side face + arrow out", source: "box", box: block, face: 4, shapes: [{ kind: "rect", center: [0, 0], w: 12, h: 8 }], arrow: { dir: "out", length: 5 }, view: { from: side, distance: 120 }, expect: { op: "pad", length: 5, shapes: [{ kind: "rect", center: [0, 0], w: 12, h: 8 }] } },
    { name: "circle on a side face + arrow in → hole through", source: "box", box: block, face: 2, shapes: [{ kind: "circle", center: [0, 4], d: 6 }], arrow: { dir: "in", length: 25 }, view: { from: [0.4, -1, 0.6], distance: 120 }, expect: { op: "pocket", through: true, shapes: [{ kind: "circle", center: [0, 4], d: 6 }] } },
    { name: "four circles + arrow out → four standoffs", source: "box", box: plate, face: 0, shapes: [[-25, -12], [25, -12], [25, 12], [-25, 12]].map((c) => ({ kind: "circle" as const, center: c as Vec2, d: 6 })), arrow: { dir: "out", length: 7 }, view: { from: above, distance: 170 }, expect: { op: "pad", length: 7, shapes: [[-25, -12], [25, -12], [25, 12], [-25, 12]].map((c) => ({ kind: "circle" as const, center: c as Vec2, d: 6 })) } },
    { name: "turned rectangle + arrow out", source: "box", box: plate, face: 0, shapes: [{ kind: "rect", center: [0, 0], w: 24, h: 8, angle: 0.5 }], arrow: { dir: "out", length: 4 }, view: { from: above, distance: 160 }, expect: { op: "pad", length: 4, shapes: [{ kind: "rect", center: [0, 0], w: 24, h: 8 }] } },
    { name: "bare face + arrow out → pull the face", source: "box", box: block, face: 0, shapes: [], arrow: { dir: "out", length: 5 }, view: { from: [0.6, -1, 0.9], distance: 120 }, expect: { op: "push-pull", length: 5, shapes: [] } },
  ];
  return C;
})();

