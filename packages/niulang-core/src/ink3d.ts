/**
 * Ink embedded in 3D (batch 25 L4, Niulang D0220): a stroke drawn on the 3D view, read by code (no model, hard rule
 * 1) into where it is in the model, so it's right from every camera and an agent gets exact points instead of
 * pixels and a camera. Portable (Zhinü D0019): the app runs it on release with the bodies the viewer shows (in its
 * frame); tests run it on STEP fixtures. The result is `InkWorld` (@zhinu/core, ink file v2), one per stroke.
 *
 * In order, each stroke is read as the first of these that fits (every threshold FITTED, chosen by ink3d.test.ts):
 *   1. `segment`: a straight line from one snap point to another (the reader's `lineBetweenPoints`, D0129):
 *      between exactly those two points.
 *   2. a closed round stroke (a circle):
 *      `ring` round a hole (a full circular edge whose centre is inside it and whose rim it encloses): a ring
 *      about the hole's axis, as wide as drawn; else `marker` round a snap point it encloses (a corner first): a
 *      ring round that point, on the plane of the face it is mostly about, else facing the drawing camera.
 *   3. an arrow (the shared finder, Zhinü D0353) with one end on a face and the other off it: `arrow` along that
 *      face's normal (into it when the tip is on it, out of it when the tail is), as long as drawn.
 *   4. otherwise each point is cast from the drawing camera onto the model: `surface` when at least 80 % of it
 *      lands on the part and it crosses no silhouette, the points that miss hung beside their neighbours; else
 *      `hung` (off the part, half on and half off, across a silhouette): on a plane facing the drawing camera at
 *      the depth of the nearest geometry.
 * A closed loop that isn't a ring or a marker (Qixi Q0088: Ben's circles that start beside the part) stays one flat loop
 * where casting its points would break it (`asLoop`): on the plane of the face it is mostly about, also past that face's
 * edge, else hung at the depth of what it goes round, so it still goes round it from the side.
 * Only what the camera sees is drawn on: a ray stops at the first face, so ink never lands on hidden faces.
 */
import type { InkWorld } from "@zhinu/core";
import type { Vec3 } from "./format.ts";
import { add, cross, dot, len, norm, scale, sub } from "./geom.ts";
import { cameraRay, closestOnLine, DEFAULT_FOV, type DrawBody, type DrawCamera, findArrows, fitCircle, lineBetweenPoints, projectPoint, type Px, type Ray, rayPlane, snapPointsOf } from "./draw.ts";
import { stepFaces } from "./faces.ts";
import { meshEdges } from "./measure.ts";
import { anchorOn, anchorPoints, cylinderOn, faceAt, fitsOf, holeWords } from "./ink3d-anchor.ts";

export type { InkWorld };

/** A body as embedding needs it: its meshes in the view's frame (faces may be empty). */
export type InkBody = Pick<DrawBody, "id" | "meshes"> & Partial<Pick<DrawBody, "faces" | "refOfFace">> & { /** What a person calls it (else its id is said). */ name?: string };

export interface EmbedInput {
  /** The strokes as drawn: px of the view (y down), with their ids. A drawn shape comes as its outline. */
  strokes: { id: string; points: Px[]; text?: InkTextBox }[];
  camera: DrawCamera;
  size: readonly [number, number];
}

/** At least this share of a stroke's points on the part for it to lie on the faces (FITTED). */
export const SURFACE_SHARE = 0.8;

const v3 = (a: readonly number[]): Vec3 => [a[0] ?? 0, a[1] ?? 0, a[2] ?? 0];
/** @internal (ink3d-anchor.ts) */
export const r3 = (v: number) => Math.round(v * 1000) / 1000 || 0;
/** @internal */
export const fmt = (v: number) => `${Number(r3(v).toFixed(2))}`;
/** @internal */
export const at3 = (p: readonly number[]) => `(${p.map(fmt).join(", ")})`;
const lerp = (a: Vec3, b: Vec3, t: number): Vec3 => add(a, scale(sub(b, a), t));
/** The reader's body for one of ours, the same object each time (so the reader's snap point cache holds). */
const drawCache = new WeakMap<InkBody, DrawBody>();
const asDraw = (b: InkBody): DrawBody => {
  let d = drawCache.get(b);
  if (!d) drawCache.set(b, (d = { faces: [], ...b }));
  return d;
};

/** The direction in words: "Z", "−X", or the vector. */
export function axisName(w: Vec3, signed = false): string {
  const names = ["X", "Y", "Z"];
  const i = [0, 1, 2].reduce((b, k) => (Math.abs(w[k]!) > Math.abs(w[b]!) ? k : b), 0);
  if (Math.abs(w[i]!) >= 0.985) return `${signed ? (w[i]! > 0 ? "+" : "−") : ""}${names[i]}`;
  return `(${w.map(fmt).join(", ")})`;
}

// ── Rays against the bodies, with the face's normal ──────────────────────────────────────────────────

/**
 * A body's triangles, with a small bounding-volume tree over them (built once per mesh set, cached): nodes hold a box
 * and either two children or a run of triangles in `order`. Without it every cast point tested every triangle (a
 * 200-point stroke on a 500k-triangle assembly took seconds on the main thread).
 */
export interface InkTreeNode { lo: Vec3; hi: Vec3; left: number; right: number; first: number; count: number }
export interface InkTris { pos: Float64Array; face: Int32Array; box: [Vec3, Vec3]; order: Int32Array; nodes: InkTreeNode[] }
const LEAF = 8;
function buildTree(pos: Float64Array, n: number): { order: Int32Array; nodes: InkTreeNode[] } {
  const order = new Int32Array(n);
  const cen = new Float64Array(3 * n);
  for (let k = 0; k < n; k++) {
    order[k] = k;
    for (let a = 0; a < 3; a++) cen[3 * k + a] = (pos[9 * k + a]! + pos[9 * k + 3 + a]! + pos[9 * k + 6 + a]!) / 3;
  }
  const nodes: InkTreeNode[] = [];
  const make = (first: number, count: number): number => {
    const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
    const clo: Vec3 = [Infinity, Infinity, Infinity], chi: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (let i = first; i < first + count; i++) {
      const k = order[i]!;
      for (let c = 0; c < 9; c++) { const a = c % 3, x = pos[9 * k + c]!; if (x < lo[a]!) lo[a] = x; if (x > hi[a]!) hi[a] = x; }
      for (let a = 0; a < 3; a++) { const x = cen[3 * k + a]!; if (x < clo[a]!) clo[a] = x; if (x > chi[a]!) chi[a] = x; }
    }
    const id = nodes.length;
    nodes.push({ lo, hi, left: -1, right: -1, first, count });
    if (count <= LEAF) return id;
    const ext = [chi[0] - clo[0], chi[1] - clo[1], chi[2] - clo[2]];
    const axis = ext[0]! >= ext[1]! && ext[0]! >= ext[2]! ? 0 : ext[1]! >= ext[2]! ? 1 : 2;
    if (ext[axis]! <= 0) return id;
    const sorted = Array.from(order.subarray(first, first + count)).sort((x, y) => cen[3 * x + axis]! - cen[3 * y + axis]!);
    order.set(sorted, first);
    const half = count >> 1;
    const left = make(first, half), right = make(first + half, count - half);
    nodes[id] = { lo, hi, left, right, first, count: 0 };
    return id;
  };
  if (n) make(0, n);
  return { order, nodes };
}
const trisCache = new WeakMap<object, InkTris>();
/** @internal A body's triangles and their tree (ink3d-anchor.ts finds the face a point lies on with it). */
export function trisOf(b: InkBody): InkTris {
  let t = trisCache.get(b.meshes);
  if (t) return t;
  const pos: number[] = [], face: number[] = [];
  const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const f of stepFaces(b.meshes)) {
    const m = b.meshes[f.mesh]!;
    const p = m.attributes.position.array, idx = m.index.array;
    for (let k = f.first; k <= f.last; k++) {
      for (let c = 0; c < 3; c++) {
        const i = idx[3 * k + c]! * 3;
        for (let a = 0; a < 3; a++) {
          const x = p[i + a]!;
          pos.push(x);
          if (x < lo[a]!) lo[a] = x;
          if (x > hi[a]!) hi[a] = x;
        }
      }
      face.push(f.index);
    }
  }
  const p64 = Float64Array.from(pos);
  t = { pos: p64, face: Int32Array.from(face), box: [lo, hi], ...buildTree(p64, face.length) };
  trisCache.set(b.meshes, t);
  return t;
}

function rayBox(ray: Ray, [lo, hi]: [Vec3, Vec3], tMax = Infinity): boolean {
  let t0 = -Infinity, t1 = Infinity;
  for (let a = 0; a < 3; a++) {
    const o = ray.o[a]!, d = ray.d[a]!;
    if (Math.abs(d) < 1e-12) {
      if (o < lo[a]! - 1e-6 || o > hi[a]! + 1e-6) return false;
      continue;
    }
    let ta = (lo[a]! - 1e-6 - o) / d, tb = (hi[a]! + 1e-6 - o) / d;
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    if (t0 > t1) return false;
  }
  return t1 > 0 && t0 <= tMax;
}

export interface InkHit { body: string; face: number; point: Vec3; t: number; normal: Vec3 }

/** The first face a ray meets (Möller–Trumbore, as the reader's `hitBodies`), with that triangle's normal facing the ray. */
export function hitWithNormal(bodies: readonly InkBody[], ray: Ray): InkHit | undefined {
  let best: InkHit | undefined;
  for (const b of bodies) {
    const { pos, face, box, order, nodes } = trisOf(b);
    if (!rayBox(ray, box, best?.t)) continue;
    const stack = [0];
    while (stack.length) {
      const node = nodes[stack.pop()!]!;
      if (!rayBox(ray, [node.lo, node.hi], best?.t)) continue;
      if (node.left >= 0) { stack.push(node.left, node.right); continue; }
      for (let i = node.first; i < node.first + node.count; i++) {
      const k = order[i]!;
      const o = 9 * k;
      const p0: Vec3 = [pos[o]!, pos[o + 1]!, pos[o + 2]!];
      const e1: Vec3 = [pos[o + 3]! - p0[0], pos[o + 4]! - p0[1], pos[o + 5]! - p0[2]];
      const e2: Vec3 = [pos[o + 6]! - p0[0], pos[o + 7]! - p0[1], pos[o + 8]! - p0[2]];
      const h = cross(ray.d, e2);
      const a = dot(e1, h);
      if (Math.abs(a) < 1e-12) continue;
      const f = 1 / a, s = sub(ray.o, p0);
      const u = f * dot(s, h);
      if (u < -1e-9 || u > 1 + 1e-9) continue;
      const q = cross(s, e1);
      const v = f * dot(ray.d, q);
      if (v < -1e-9 || u + v > 1 + 1e-9) continue;
      const t = f * dot(e2, q);
      if (t > 1e-6 && (!best || t < best.t)) {
        let n = norm(cross(e1, e2));
        if (dot(n, ray.d) > 0) n = scale(n, -1);
        best = { body: b.id, face: face[k]!, point: add(ray.o, scale(ray.d, t)), t, normal: n };
      }
      }
    }
  }
  return best;
}

// ── Camera helpers ───────────────────────────────────────────────────────────────────────────────────

/** @internal */
export function forwardOf(cam: DrawCamera): { eye: Vec3; f: Vec3 } {
  const eye = v3(cam.position);
  return { eye, f: norm(sub(v3(cam.target), eye)) };
}
/** mm per px of the view at a depth (distance along the camera's forward). */
export function mmPerPx(cam: DrawCamera, size: readonly [number, number], depth: number): number {
  return (2 * Math.max(depth, 1e-6) * Math.tan(((cam.fov ?? DEFAULT_FOV) * Math.PI) / 360)) / (size[1] || 1);
}
/** Each point cast onto a plane (through `origin`, normal `n`); a point whose ray misses it goes where the plane facing the camera would put it. */
export function onPlane(cam: DrawCamera, size: readonly [number, number], pts: Px[], origin: Vec3, n: Vec3): Vec3[] {
  const { f } = forwardOf(cam);
  return pts.map((p) => {
    const ray = cameraRay(cam, size, p);
    const t = rayPlane(ray, origin, n) ?? rayPlane(ray, origin, f);
    return t === undefined ? origin : add(ray.o, scale(ray.d, t));
  });
}
const visible = (bodies: readonly InkBody[], eye: Vec3, at: Vec3) => {
  const d = sub(at, eye), far = len(d);
  const h = hitWithNormal(bodies, { o: eye, d: norm(d) });
  return !h || h.t >= far - Math.max(0.05, 0.002 * far);
};

// ── Stroke shape on screen ───────────────────────────────────────────────────────────────────────────

const d2 = (a: Px, b: Px) => Math.hypot(a.x - b.x, a.y - b.y);
const pathLen = (pts: Px[]) => pts.slice(1).reduce((s, p, i) => s + d2(p, pts[i]!), 0);
function diagOf(pts: Px[]) {
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  return Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
}
/** A closed round stroke on screen: its circle (px), or undefined. As the reader's `recogniseStroke`'s closed test, circle error < 25 % (FITTED). */
export function screenCircle(pts: Px[]): { center: Px; radius: number } | undefined {
  if (pts.length < 6) return undefined;
  const D = diagOf(pts), gap = d2(pts[0]!, pts.at(-1)!);
  if (D < 8 || gap > 0.25 * D || pathLen(pts) < 2.2 * gap + 0.5 * D) return undefined;
  const c = fitCircle(pts.map((p) => [p.x, p.y]));
  if (c.rms / Math.max(c.radius, 1e-9) > 0.25) return undefined;
  return { center: { x: c.center[0], y: c.center[1] }, radius: c.radius };
}

/** At most this gap between a loop's ends, as a share of its size, for it to count as closed (FITTED). */
const LOOP_GAP = 0.3;
/** A loop holds at least this share of its size squared (a circle 0.39, an oval four times as long as wide 0.18): a line there and back doesn't (FITTED). */
const LOOP_AREA = 0.08;
/** A closed stroke of any shape (a circle, an oval, a box), by its ends, its length and what it holds. */
function closedLoop(pts: Px[]): boolean {
  if (pts.length < 6) return false;
  const D = diagOf(pts);
  return D >= 8 && d2(pts[0]!, pts.at(-1)!) <= LOOP_GAP * D && pathLen(pts) >= 2 * D && Math.abs(areaOf(pts)) >= LOOP_AREA * D * D;
}
const areaOf = (pts: Px[]) => pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]!; return s + p.x * q.y - q.x * p.y; }, 0) / 2;
function insideLoop(p: Px, loop: Px[]): boolean {
  let inside = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const a = loop[i]!, b = loop[j]!;
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
/** Smaller on screen than this share of the loop, what is inside is a speck, not what the loop is about (FITTED, as a ring's hole). */
const LOOP_SPECK = 1 / 6;
/** The bodies a loop goes all the way round on screen, of those the camera sees in it (`seen`; one inside or behind another isn't what a person drew round): every corner of their box is inside it. */
function wholeInside(loop: Px[], seen: ReadonlySet<string>, cam: DrawCamera, size: readonly [number, number], bodies: readonly InkBody[]): InkBody[] {
  const corners: Px[] = [];
  const whole = bodies.filter((b) => {
    if (!seen.has(b.id)) return false;
    const { box } = trisOf(b);
    if (!(box[0][0] <= box[1][0])) return false;
    const qs = Array.from({ length: 8 }, (_, i) => projectPoint(cam, size, [box[i & 1]![0], box[(i >> 1) & 1]![1], box[(i >> 2) & 1]![2]]));
    if (!qs.every((q) => !!q && insideLoop(q, loop))) return false;
    corners.push(...(qs as Px[]));
    return true;
  });
  return whole.length && diagOf(corners) >= LOOP_SPECK * diagOf(loop) ? whole : [];
}
/** What a loop goes over and holds, found once for the marker and the loop readings: at most MAX_CAST + LOOP_GRID² rays, however many bodies there are. */
interface LoopLook {
  /** Its points as cast, where each that lands on something does, and what is seen inside it. */
  pts: Px[]; on: InkHit[]; seen: InkHit[];
  whole: InkBody[];
  laid: ReturnType<typeof layLoop>;
}
function lookAt(loop: Px[], cam: DrawCamera, size: readonly [number, number], bodies: readonly InkBody[]): LoopLook {
  const pts = fewer(loop);
  const on = pts.map((p) => hitWithNormal(bodies, cameraRay(cam, size, p))).filter((h): h is InkHit => !!h);
  const seen = seenInside(pts, cam, size, bodies);
  return { pts, on, seen, whole: wholeInside(pts, new Set(seen.map((h) => h.body)), cam, size, bodies), laid: layLoop(loop, on, seen, cam, size, bodies) };
}
/** The box round all of these bodies. */
function boxOf(bodies: readonly InkBody[]): [Vec3, Vec3] {
  const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const { box } of bodies.map(trisOf)) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a]!, box[0][a]!); hi[a] = Math.max(hi[a]!, box[1][a]!); }
  return [lo, hi];
}
/** What is seen inside a loop: a grid of this many points each way over its box (FITTED: finer than a part that isn't a speck, and few enough rays for a big assembly). */
const LOOP_GRID = 16;
function seenInside(loop: Px[], cam: DrawCamera, size: readonly [number, number], bodies: readonly InkBody[]): InkHit[] {
  const xs = loop.map((p) => p.x), ys = loop.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const seen: InkHit[] = [];
  for (let i = 0; i < LOOP_GRID; i++) for (let j = 0; j < LOOP_GRID; j++) {
    const p = { x: x0 + ((x1 - x0) * (i + 0.5)) / LOOP_GRID, y: y0 + ((y1 - y0) * (j + 0.5)) / LOOP_GRID };
    const h = insideLoop(p, loop) ? hitWithNormal(bodies, cameraRay(cam, size, p)) : undefined;
    if (h) seen.push(h);
  }
  return seen;
}

/** At least this share of what a loop touches and holds is on one flat face for it to lie on that face's plane (FITTED). */
const LOOP_FACE = 0.6;
/** What a loop holds counts for its face as a grid of 10 × 10 would, whatever LOOP_GRID is, beside its own points (FITTED). */
const SEEN_WEIGHT = (10 / LOOP_GRID) ** 2;
/** No longer than this many times its size as drawn when laid on that plane: a face seen nearly edge-on stretches it (FITTED). */
const LOOP_STRETCH = 3;
/**
 * A loop laid whole on the plane of the flat face it is mostly about, also where it runs past that face's edge: seen
 * from the side it still goes round what it was drawn round. `on`: where its own points land; `seen`: what it holds. Undefined: no such face,
 * or one seen so nearly edge-on that the loop would be drawn out long.
 */
function layLoop(loop: Px[], on: readonly InkHit[], seen: readonly InkHit[], cam: DrawCamera, size: readonly [number, number], bodies: readonly InkBody[]): { body: InkBody; face: number; at: Vec3; normal: Vec3; points: Vec3[] } | undefined {
  const count = new Map<string, { hit: InkHit; n: number }>();
  let all = 0;
  const take = (h: InkHit, n: number) => {
    const k = `${h.body}#${h.face}`, c = count.get(k);
    all += n;
    if (c) c.n += n;
    else count.set(k, { hit: h, n });
  };
  for (const h of on) take(h, 1);
  for (const h of seen) take(h, SEEN_WEIGHT);
  if (!all) return undefined;
  const { hit, n } = [...count.values()].reduce((a, b) => (b.n > a.n ? b : a));
  const body = bodies.find((b) => b.id === hit.body)!;
  if (n < LOOP_FACE * all || fitsOf(body)[hit.face]?.surface !== "plane") return undefined;
  const points: Vec3[] = [];
  for (const p of loop) {
    const ray = cameraRay(cam, size, p), t = rayPlane(ray, hit.point, hit.normal);
    if (t === undefined || t <= 0) return undefined;
    points.push(add(ray.o, scale(ray.d, t)));
  }
  const { eye, f } = forwardOf(cam);
  const reach = Math.max(...points.map((p) => len(sub(p, points[0]!))));
  if (reach > LOOP_STRETCH * diagOf(loop) * mmPerPx(cam, size, dot(sub(hit.point, eye), f))) return undefined;
  return { body, face: hit.face, at: hit.point, normal: hit.normal, points };
}

// ── The kinds ────────────────────────────────────────────────────────────────────────────────────────

type Read = Omit<InkWorld, "stroke">;

const edgeCache = new WeakMap<object, ReturnType<typeof meshEdges>>();
function edgesOf(b: InkBody) {
  let e = edgeCache.get(b.meshes);
  if (!e) edgeCache.set(b.meshes, (e = meshEdges(b.meshes)));
  return e;
}

function asSegment(pts: Px[], cam: DrawCamera, size: readonly [number, number], bodies: readonly InkBody[]): Read | undefined {
  const b = lineBetweenPoints(pts, 0, cam, size, bodies.map(asDraw));
  if (!b) return undefined;
  const a = pts[0]!, z = pts.at(-1)!;
  const dx = z.x - a.x, dy = z.y - a.y, l2 = dx * dx + dy * dy || 1;
  const points = pts.map((p) => lerp(b.from.at, b.to.at, Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2))));
  return {
    kind: "segment", points, words: b.words,
    segment: { from: b.from.at, to: b.to.at, fromWhat: b.from.what, toWhat: b.to.what, length: b.length },
    ...(() => {
      const fa = faceAt(bodies, b.from.at), fb = faceAt(bodies, b.to.at);
      return fa && fb ? { anchors: [anchorOn(fa.body, fa.face), anchorOn(fb.body, fb.face)] } : {};
    })(),
  };
}

function asRing(pts: Px[], c: { center: Px; radius: number }, cam: DrawCamera, size: readonly [number, number], bodies: readonly InkBody[]): Read | undefined {
  const { eye, f } = forwardOf(cam);
  const found: { center: Vec3; axis: Vec3; radius: number; gap: number; depth: number }[] = [];
  for (const b of bodies) {
    for (const e of edgesOf(b)) {
      if (!e.circle?.full) continue;
      const q = projectPoint(cam, size, e.circle.center);
      if (!q) continue;
      const gap = d2(q, c.center);
      // Its rim on screen: the farthest a rim point projects from the centre.
      const u = norm(Math.abs(e.circle.axis[0]) < 0.9 ? cross(e.circle.axis, [1, 0, 0]) : cross(e.circle.axis, [0, 1, 0]));
      const w = cross(e.circle.axis, u);
      let rim = 0;
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * 2 * Math.PI;
        const r = projectPoint(cam, size, add(e.circle.center, add(scale(u, e.circle.radius * Math.cos(a)), scale(w, e.circle.radius * Math.sin(a)))));
        if (r) rim = Math.max(rim, d2(r, q));
      }
      // Its centre well inside the drawn circle, its rim inside it too (with a little slack), not a speck in a big circle (FITTED).
      if (gap > Math.max(12, 0.45 * c.radius) || rim > 1.3 * c.radius || rim < c.radius / 6) continue;
      const depth = dot(sub(e.circle.center, eye), f);
      found.push({ center: e.circle.center, axis: norm(e.circle.axis), radius: e.circle.radius, gap, depth });
    }
  }
  let best = found.reduce<(typeof found)[number] | undefined>((a, b) => (!a || b.gap + 0.01 * b.depth < a.gap + 0.01 * a.depth ? b : a), undefined);
  if (!best) return undefined;
  // A through hole's two rims (top and bottom) project almost onto one another: a fraction of a pixel of perspective
  // must not pick the far one (Ben, 2026-12-04, the hat bracket: a circle drawn from the top landed on the bottom rim).
  // Among the rims on the same axis with the same radius whose gap is about as good, the one facing the drawing
  // camera: the nearest (Niulang 0222; FITTED slack: 4 px or a quarter of the drawn radius).
  const b0 = best;
  const coaxial = found.filter((x) => {
    const w = sub(x.center, b0.center);
    return Math.abs(Math.abs(dot(x.axis, b0.axis)) - 1) < 1e-3 && len(sub(w, scale(b0.axis, dot(w, b0.axis)))) < 0.05 * b0.radius + 0.01
      && Math.abs(x.radius - b0.radius) < 0.05 * b0.radius + 0.01 && x.gap <= b0.gap + Math.max(4, 0.25 * c.radius);
  });
  best = coaxial.reduce((a, b) => (b.depth < a.depth ? b : a), b0);
  const { center, axis } = best;
  const R = Math.max(1.15 * best.radius, c.radius * mmPerPx(cam, size, best.depth));
  // Each drawn point onto the ring, at the angle it was drawn round the centre; edge-on, by its angle on screen.
  const u = cross(axis, f);
  const fallbackU = len(u) > 1e-6 ? norm(u) :norm(Math.abs(axis[0]) < 0.9 ? cross(axis, [1, 0, 0]) : cross(axis, [0, 1, 0]));
  const fallbackV = cross(axis, fallbackU);
  const points = pts.map((p) => {
    const ray = cameraRay(cam, size, p);
    const t = Math.abs(dot(ray.d, axis)) > 0.2 ? rayPlane(ray, center, axis) : undefined;
    let w: Vec3 | undefined;
    if (t !== undefined) {
      const off = sub(add(ray.o, scale(ray.d, t)), center);
      const radial = sub(off, scale(axis, dot(off, axis)));
      if (len(radial) > 1e-9) w = norm(radial);
    }
    if (!w) {
      const a = Math.atan2(-(p.y - c.center.y), p.x - c.center.x);
      w = add(scale(fallbackU, Math.cos(a)), scale(fallbackV, Math.sin(a)));
    }
    return add(center, scale(w, R));
  });
  // It follows the hole (Niulang 0222): anchored on the hole's cylinder, at the end it was drawn round.
  const cyl = cylinderOn(bodies, center, axis, best.radius);
  return {
    kind: "ring", points,
    words: `a ring round the Ø${fmt(2 * best.radius)} hole at ${at3(center)}, about its axis (${axisName(axis)})`,
    ring: { center, axis, radius: r3(R), hole: r3(best.radius) },
    ...(cyl ? { anchors: [anchorOn(cyl.body, cyl.fit.index, center)] } : {}),
  };
}

function asMarker(pts: Px[], c: { center: Px; radius: number }, look: () => LoopLook, cam: DrawCamera, size: readonly [number, number], bodies: readonly InkBody[]): Read | undefined {
  if (c.radius > 80) return undefined; // a circle round a whole body is not a mark on one point (FITTED)
  const { whole, laid } = look();
  if (whole.length) return undefined; // nor is a small one (Qixi Q0088)
  const { eye, f } = forwardOf(cam);
  // A circle mostly about one face marks a point of that face: a corner below it, seen past its edge, would take the
  // circle behind the part (seen in a look at a plate, Qixi Q0088).
  let best: { at: Vec3; what: "corner" | "middle" | "centre"; score: number } | undefined;
  for (const b of bodies) for (const s of snapPointsOf(asDraw(b))) {
    if (laid && Math.abs(dot(sub(s.at, laid.at), laid.normal)) > 0.01) continue;
    const q = projectPoint(cam, size, s.at);
    if (!q) continue;
    const gap = d2(q, c.center);
    if (gap > 0.6 * c.radius) continue;
    const score = gap + (s.what === "corner" ? 0 : 0.25 * c.radius);
    if (best && score >= best.score) continue;
    if (!visible(bodies, eye, s.at)) continue;
    best = { at: s.at, what: s.what, score };
  }
  if (!best) return undefined;
  // On the plane of the face the point is on, when the circle is mostly about that face; else facing the drawing camera.
  const points = laid ? laid.points : onPlane(cam, size, pts, best.at, f);
  const name = best.what === "centre" ? "hole centre" : best.what === "middle" ? "edge middle" : "corner";
  const at = faceAt(bodies, best.at);
  return { kind: "marker", points, words: `a mark on the ${name} ${at3(best.at)}`, marker: { at: best.at, what: best.what }, ...(at ? { anchors: [anchorOn(at.body, at.face)] } : {}) };
}

function asArrow(pts: Px[], cam: DrawCamera, size: readonly [number, number], bodies: readonly InkBody[]): Read | undefined {
  const arrows = findArrows([pts]);
  if (arrows.length !== 1 || arrows[0]!.double) return undefined;
  const { tail, tip } = arrows[0]!;
  const { f } = forwardOf(cam);
  const shaftDir = { x: tip.x - tail.x, y: tip.y - tail.y };
  const sl = Math.hypot(shaftDir.x, shaftDir.y) || 1;
  /** The face's normal at a hit as it looks on screen: px per mm and how it lines up with the shaft (cosine). */
  const onScreen = (h: InkHit) => {
    const p0 = projectPoint(cam, size, h.point), p1 = projectPoint(cam, size, add(h.point, h.normal));
    if (!p0 || !p1) return { k: 0, cos: 0 };
    const k = d2(p0, p1);
    return { k, cos: k ? ((p1.x - p0.x) * shaftDir.x + (p1.y - p0.y) * shaftDir.y) / (k * sl) : 0 };
  };
  const perMmAt = (h: InkHit) => 1 / mmPerPx(cam, size, dot(sub(h.point, v3(cam.position)), f));
  // Into a face: the tip on it and the shaft against its normal on screen; out of a face: the tail on it and the shaft
  // with the normal. Both within ~45° and the normal not seen end-on (FITTED); else it's ink along the faces.
  const ht = hitWithNormal(bodies, cameraRay(cam, size, tip));
  const hb = hitWithNormal(bodies, cameraRay(cam, size, tail));
  const st = ht && onScreen(ht), sb = hb && onScreen(hb);
  const into = !!ht && !!st && st.cos < -0.7 && st.k > 0.2 * perMmAt(ht);
  const out = !into && !!hb && !!sb && sb.cos > 0.7 && sb.k > 0.2 * perMmAt(hb);
  if (!into && !out) return undefined;
  const h = (into ? ht : hb)!;
  const n = h.normal;
  // How long: the shaft on screen over how many px a mm along the normal makes there (foreshortened).
  const k = (into ? st : sb)!.k;
  const perMm = perMmAt(h);
  const shaft = d2(tail, tip);
  const length = r3(shaft / Math.max(k, 0.2 * perMm));
  // Drawn on the plane that holds the normal and faces the camera most; the shaft's points straight along the normal.
  let m = sub(f, scale(n, dot(f, n)));
  m = len(m) > 1e-6 ? norm(m) : f;
  const raw = onPlane(cam, size, pts, h.point, m);
  const chord = shaft || 1;
  const points = raw.map((q, i) => {
    const p = pts[i]!;
    const tx = tip.x - tail.x, ty = tip.y - tail.y;
    const along = ((p.x - tail.x) * tx + (p.y - tail.y) * ty) / (chord * chord);
    const off = Math.abs((p.x - tail.x) * ty - (p.y - tail.y) * tx) / chord;
    if (off > 0.12 * chord || along < -0.05 || along > 1.05) return q;
    const s = closestOnLine(cameraRay(cam, size, p), h.point, n).s;
    return add(h.point, scale(n, Math.max(0, s)));
  });
  const dir = into ? scale(n, -1) : n;
  return {
    kind: "arrow", points,
    words: `an arrow ${into ? "into" : "out of"} the face at ${at3(h.point)}, along its normal (${axisName(dir, true)}), ${fmt(length)} mm`,
    arrow: { at: h.point, normal: n, length, out },
    ...anchorHit(bodies, h),
  };
}

/** What a hit lies on, as a reading's anchors (Niulang 0222). */
function anchorHit(bodies: readonly InkBody[], h: InkHit): Pick<Read, "anchors"> {
  const b = bodies.find((x) => x.id === h.body);
  return b ? { anchors: [anchorOn(b, h.face)] } : {};
}

// ── Holes (Niulang 0222) ────────────────────────────────────────────────────────────────────────────

/** A hole of the bodies: a cylinder face that is concave (its faces look in at its axis), with its two ends. */
interface Hole { body: InkBody; face: number; axis: Vec3; radius: number; lo: Vec3; hi: Vec3 }
const holeCache = new WeakMap<object, Hole[]>();
function holesOf(b: InkBody): Hole[] {
  let h = holeCache.get(b.meshes);
  if (h) return h;
  h = [];
  const faces = stepFaces(b.meshes);
  for (const f of fitsOf(b)) {
    if (f.surface !== "cylinder" || !f.axis || !f.axisPoint || !f.span || !f.radius) continue;
    const sf = faces[f.index];
    if (!sf) continue;
    // Which way the face looks: its first triangle's vertex normal when the mesh has them (they say which side is
    // outside, as fitFace reads them), else its winding.
    const m = b.meshes[sf.mesh]!;
    const P = m.attributes.position.array, N = m.attributes.normal?.array, I = m.index.array;
    const vi = [I[3 * sf.first]!, I[3 * sf.first + 1]!, I[3 * sf.first + 2]!];
    const [p0, p1, p2] = vi.map((i) => [P[3 * i]!, P[3 * i + 1]!, P[3 * i + 2]!] as Vec3) as [Vec3, Vec3, Vec3];
    const n = N ? vi.reduce<Vec3>((acc, i) => add(acc, [N[3 * i]!, N[3 * i + 1]!, N[3 * i + 2]!]), [0, 0, 0]) : cross(sub(p1, p0), sub(p2, p0));
    const c = scale(add(add(p0, p1), p2), 1 / 3);
    const w = sub(c, f.axisPoint), radial = sub(w, scale(f.axis, dot(w, f.axis)));
    if (dot(n, radial) >= 0) continue; // a boss or a standoff (its faces look out): not a hole
    h.push({ body: b, face: f.index, axis: f.axis, radius: f.radius, lo: add(f.axisPoint, scale(f.axis, f.span[0])), hi: add(f.axisPoint, scale(f.axis, f.span[1])) });
  }
  holeCache.set(b.meshes, h);
  return h;
}

/** An end of a hole is open when nothing closes it just beyond (a blind hole's floor is right there). */
export function openEnd(bodies: readonly InkBody[], end: Vec3, out: Vec3): boolean {
  const hit = hitWithNormal(bodies, { o: sub(end, scale(out, 0.05)), d: out });
  return !hit || hit.t > 0.15;
}

/**
 * A cross, tick or dot drawn on a hole (not a circle round it, that's a ring): "this hole" (Niulang 0222; Ben,
 * 2026-12-04: "lets do mark the hole"). Kept on the hole's axis at the end facing the drawing camera, drawn at both
 * ends of a through hole (a blind hole: its open end only); the words give the hole's exact centre, axis and size.
 * On a hole: the stroke's middle within 0.8 of the hole's rim on screen (or 6 px), and not more than 4 rims (or 24 px)
 * across (FITTED).
 */
function asHoleMark(pts: Px[], cam: DrawCamera, size: readonly [number, number], bodies: readonly InkBody[]): Read | undefined {
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const mid = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
  const D = diagOf(pts);
  const { eye } = forwardOf(cam);
  let best: { hole: Hole; near: Vec3; far: Vec3; out: Vec3; gap: number } | undefined;
  for (const b of bodies) for (const h of holesOf(b)) {
    // The end facing the camera (outwards towards it), else the nearer.
    const outHi = h.axis, outLo = scale(h.axis, -1);
    const faceHi = dot(sub(eye, h.hi), outHi), faceLo = dot(sub(eye, h.lo), outLo);
    const hiNear = faceHi > 0 && faceLo > 0 ? len(sub(eye, h.hi)) < len(sub(eye, h.lo)) : faceHi >= faceLo;
    const near = hiNear ? h.hi : h.lo, far = hiNear ? h.lo : h.hi, out = hiNear ? outHi : outLo;
    const q = projectPoint(cam, size, near);
    if (!q) continue;
    const u = norm(Math.abs(h.axis[0]) < 0.9 ? cross(h.axis, [1, 0, 0]) : cross(h.axis, [0, 1, 0]));
    const v = cross(h.axis, u);
    let rim = 0;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * 2 * Math.PI;
      const r = projectPoint(cam, size, add(near, add(scale(u, h.radius * Math.cos(a)), scale(v, h.radius * Math.sin(a)))));
      if (r) rim = Math.max(rim, d2(r, q));
    }
    const gap = d2(mid, q);
    if (gap > Math.max(6, 0.8 * rim) || D > Math.max(24, 4 * rim)) continue;
    if (!best || gap < best.gap) best = { hole: h, near, far, out, gap };
  }
  if (!best) return undefined;
  const { hole, near, far, out } = best;
  const nearOpen = openEnd(bodies, near, out), farOpen = openEnd(bodies, far, scale(out, -1));
  const through = nearOpen && farOpen;
  const ends = through ? [near, far] : [nearOpen || !farOpen ? near : far];
  const hm = { center: near, axis: hole.axis, diameter: r3(2 * hole.radius), depth: r3(len(sub(far, near))), through, ends };
  return {
    kind: "hole", points: onPlane(cam, size, pts, near, hole.axis), words: holeWords(hm), hole: hm,
    anchors: [anchorOn(hole.body, hole.face, near)],
  };
}

// ── Text and step numbers (Niulang 0222) ────────────────────────────────────────────────────────────

/** A text or step number as the reader takes it: its anchor point (text: top left; step: centre) and its size on screen (px). */
export interface InkTextBox { w: number; h: number; centre: boolean; label?: string }

/**
 * A text or step number in the model (Niulang 0222; Ben, 2026-12-04: "lets have 3d text lie on the face or the plane in
 * which it was drawn, so just like any other ink"): on the face under its middle, lying on it (its right the camera's
 * right laid on the face), following that face; off the part, on the plane facing the drawing camera at the nearest
 * geometry's depth (as a hung note). Never turned to face the camera.
 */
export function embedText(id: string, at: Px, box: InkTextBox, cam: DrawCamera, size: readonly [number, number], bodies: readonly InkBody[]): InkWorld {
  const { eye, f } = forwardOf(cam);
  const centre = box.centre ? at : { x: at.x + box.w / 2, y: at.y + box.h / 2 };
  const hit = bodies.length ? hitWithNormal(bodies, cameraRay(cam, size, centre)) : undefined;
  const up = v3(cam.up ?? [0, 0, 1]);
  const camRight = norm(cross(f, up));
  const what = box.label ?? "text";
  let n: Vec3, origin: Vec3, on: "face" | "plane";
  if (hit) {
    n = hit.normal;
    origin = hit.point;
    on = "face";
  } else {
    const nearest = bodies.length ? nearestGeometry([centre], cam, size, bodies) ?? v3(cam.target) : v3(cam.target);
    origin = add(eye, scale(f, dot(sub(nearest, eye), f)));
    n = scale(f, -1);
    on = "plane";
  }
  let right = sub(camRight, scale(n, dot(camRight, n)));
  right = len(right) > 1e-6 ? norm(right) : norm(cross(n, Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
  const p = onPlane(cam, size, [at], origin, n)[0]!;
  const k = mmPerPx(cam, size, dot(sub(origin, eye), f));
  const ref = hit ? bodies.find((b) => b.id === hit.body)?.refOfFace?.get(hit.face) : undefined;
  return roundWorld({
    stroke: id, kind: "text", points: [p],
    words: `${what} lying ${on === "face" ? `on ${ref ? ref.name : "the part"}` : "on the plane it was drawn in, off the part"} at ${at3(p)}`,
    text: { at: p, normal: n, right, mmPerPx: r3(k), on },
    ...(hit ? anchorHit(bodies, hit) : {}),
  });
}

/** Where a camera looks from, in words, as the view cube names directions (Front −Y, Right +X, Top +Z): "From top", "From front-left, above". */
export function viewFromName(cam: Pick<DrawCamera, "position" | "target">): string {
  const d = norm(sub(v3(cam.position), v3(cam.target)));
  if (d[2] > 0.92) return "From top";
  if (d[2] < -0.92) return "From bottom";
  const hz = Math.hypot(d[0], d[1]) || 1;
  const fb = d[1] / hz < -0.38 ? "front" : d[1] / hz > 0.38 ? "back" : "";
  const lr = d[0] / hz > 0.38 ? "right" : d[0] / hz < -0.38 ? "left" : "";
  const side = [fb, lr].filter(Boolean).join("-") || "front";
  const level = d[2] > 0.38 ? ", above" : d[2] < -0.38 ? ", below" : "";
  return `From ${side}${level}`;
}

/** The depth of the geometry nearest a stroke on screen: a vertex of the bodies (at most 4000 looked at). */
function nearestGeometry(pts: Px[], cam: DrawCamera, size: readonly [number, number], bodies: readonly InkBody[]): Vec3 | undefined {
  const mid = { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
  let best: { at: Vec3; d: number } | undefined;
  for (const b of bodies) {
    const { pos } = trisOf(b);
    const n = pos.length / 3, step = Math.max(1, Math.floor(n / 4000));
    for (let i = 0; i < n; i += step) {
      const at: Vec3 = [pos[3 * i]!, pos[3 * i + 1]!, pos[3 * i + 2]!];
      const q = projectPoint(cam, size, at);
      if (!q) continue;
      const d = d2(q, mid);
      if (!best || d < best.d) best = { at, d };
    }
  }
  return best?.at;
}

/** At most this many points of a stroke are cast into the model (evenly picked, ends kept): FITTED, a long stroke still reads the same. */
export const MAX_CAST = 128;
function fewer(pts: Px[]): Px[] {
  if (pts.length <= MAX_CAST) return pts;
  return Array.from({ length: MAX_CAST }, (_, i) => pts[Math.round((i * (pts.length - 1)) / (MAX_CAST - 1))]!);
}

function asCast(all: Px[], cam: DrawCamera, size: readonly [number, number], bodies: readonly InkBody[]): Read {
  const pts = fewer(all);
  const { eye, f } = forwardOf(cam);
  const hits = pts.map((p) => hitWithNormal(bodies, cameraRay(cam, size, p)));
  const on = hits.filter((h): h is InkHit => !!h);
  const share = on.length / (pts.length || 1);
  // Across a silhouette: two neighbouring points that land far apart in depth (more than 4× what their gap on screen
  // is worth there, plus a millimetre: FITTED), e.g. from the front of the part onto a face behind it.
  // Neighbouring hits are compared across the misses between them (a gap of empty space between the front body and
  // the one behind it is still a silhouette).
  let silhouette = false;
  let last = -1;
  for (let i = 0; i < hits.length; i++) {
    const b = hits[i];
    if (!b) continue;
    if (last >= 0) {
      const a = hits[last]!;
      const step = d2(pts[last]!, pts[i]!) * mmPerPx(cam, size, dot(sub(a.point, eye), f));
      if (len(sub(a.point, b.point)) > 4 * step + 1) silhouette = true;
    }
    last = i;
  }
  if (share >= SURFACE_SHARE && !silhouette) {
    const points = hits.map((h, i) => {
      if (h) return h.point;
      // A point that misses: beside its nearest neighbour that hit, facing the camera.
      let j = 1;
      while (!hits[i - j] && !hits[i + j]) j++;
      const near = (hits[i - j] ?? hits[i + j])!;
      return onPlane(cam, size, [pts[i]!], near.point, f)[0]!;
    });
    const faces = new Set(on.map((h) => `${h.body}#${h.face}`));
    const read: Read = { kind: "surface", points, words: `drawn on the part, across ${faces.size === 1 ? "one face" : `${faces.size} faces`}, from ${at3(points[0]!)} to ${at3(points.at(-1)!)}` };
    // Each point keeps the face it landed on (Niulang 0222), so the stroke follows the part when it changes.
    const byId = new Map(bodies.map((b) => [b.id, b] as const));
    const anchored = anchorPoints({ stroke: "", ...read } as InkWorld, points, bodies, hits.map((h) => (h ? { body: byId.get(h.body)!, face: h.face } : undefined)));
    return anchored ? { ...read, anchors: anchored.anchors!, ...(anchored.on ? { on: anchored.on } : {}) } : read;
  }
  // Hung: at the nearest hit's depth (the part the stroke is on), else the nearest geometry's, else the camera's target.
  const nearest = on.length ? on.reduce((a, b) => (a.t <= b.t ? a : b)).point : nearestGeometry(pts, cam, size, bodies) ?? v3(cam.target);
  const depth = dot(sub(nearest, eye), f);
  const origin = add(eye, scale(f, depth));
  const why = silhouette ? "across the part's edge" : on.length ? "partly off the part" : "off the part";
  return {
    kind: "hung", points: onPlane(cam, size, all, origin, f),
    words: `a note ${why}, hung at the part's depth (${fmt(depth)} mm from the camera), facing the view it was drawn from`,
    plane: { origin, normal: scale(f, -1) },
  };
}

/** Points further from their middle plane than this share of the loop's size: folded over an edge, no longer a loop (FITTED). */
const LOOP_FOLD = 0.08;

/** A plane further from a body than this share of the loop's size doesn't go round it: a part in front of a plate (FITTED). */
const LOOP_GAP_TO_BODY = 0.1;
/** Does a loop laid on a plane still go round these bodies there: the plane through or against them, their middle's foot on it inside the loop? */
function roundThere(laid: { at: Vec3; normal: Vec3; points: Vec3[] }, loop: Px[], [lo, hi]: [Vec3, Vec3], cam: DrawCamera, size: readonly [number, number]): boolean {
  const d = Array.from({ length: 8 }, (_, i) => dot(sub([i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]], laid.at), laid.normal));
  const gap = Math.max(0, Math.min(...d), -Math.max(...d));
  if (gap > LOOP_GAP_TO_BODY * Math.max(...laid.points.map((p) => len(sub(p, laid.points[0]!))))) return false;
  const mid = lerp(lo, hi, 0.5);
  const foot = projectPoint(cam, size, sub(mid, scale(laid.normal, dot(sub(mid, laid.at), laid.normal))));
  return !!foot && insideLoop(foot, loop);
}

/** The middle of a loop's points: said in its words, and again when it has moved (ink3d-anchor.ts). @internal */
export const middleOf = (pts: readonly (readonly number[])[]): Vec3 => scale(pts.reduce<Vec3>((s, p) => add(s, p as Vec3), [0, 0, 0]), 1 / (pts.length || 1));

/** How far a closed line is from flat: its points' largest distance from its middle plane, over its size. */
function foldOf(pts: Vec3[]): number {
  const mid = scale(pts.reduce<Vec3>((s, p) => add(s, p), [0, 0, 0]), 1 / pts.length);
  // Newell's normal: the area it encloses, seen from each axis.
  const n = pts.reduce<Vec3>((s, p, i) => add(s, cross(sub(p, mid), sub(pts[(i + 1) % pts.length]!, mid))), [0, 0, 0]);
  const size = 2 * Math.max(...pts.map((p) => len(sub(p, mid))));
  if (!(len(n) > 1e-9) || !(size > 0)) return 0;
  const u = norm(n);
  return Math.max(...pts.map((p) => Math.abs(dot(sub(p, mid), u)))) / size;
}

/**
 * A closed loop round something (Ben, 2026-12-26: "Sometimes i might draw circle that doesn't start touching part"),
 * where its points cast one by one would fold it over an edge or bend up the bit that misses. Undefined: it lies well
 * on the faces (`asCast`), or there is nothing in it (hung beside the part, `asCast`).
 */
function asLoop(all: Px[], look: () => LoopLook, cam: DrawCamera, size: readonly [number, number], bodies: readonly InkBody[]): Read | undefined {
  if (!closedLoop(fewer(all))) return undefined;
  const { pts, on, seen: inside, whole, laid } = look();
  const { eye, f } = forwardOf(cam);
  const depthOf = (p: Vec3) => dot(sub(p, eye), f);
  const said = (words: string, points: Vec3[]) => `${words}, its middle at ${at3(middleOf(points))}`;
  const hang = (at: Vec3, words: string): Read => {
    const origin = add(eye, scale(f, depthOf(at)));
    const points = onPlane(cam, size, all, origin, f);
    return { kind: "hung", points, words: said(`${words}, facing the view it was drawn from`, points), plane: { origin, normal: scale(f, -1) } };
  };
  // All of it on one face, or on faces it hardly bends over (a round side): as drawn there.
  if (!whole.length && on.length === pts.length && (new Set(on.map((h) => `${h.body}#${h.face}`)).size === 1 || foldOf(on.map((h) => h.point)) <= LOOP_FOLD)) return undefined;
  if (whole.length) {
    // Round whole bodies: on the plane it is mostly about when it goes round them there too (a part standing on a plate),
    // else hung at their middle (a part in front of a plate). It follows what it goes round.
    const names = whole.length > 3 ? `${whole.length} whole bodies` : `the whole ${whole.length > 1 ? "bodies" : "body"} ${whole.map((b) => b.name ?? b.id).join(", ")}`;
    const box = boxOf(whole);
    const big = whole.reduce((a, b) => (len(sub(trisOf(b).box[1], trisOf(b).box[0])) > len(sub(trisOf(a).box[1], trisOf(a).box[0])) ? b : a));
    if (laid && roundThere(laid, pts, box, cam, size)) {
      const follow = whole.includes(laid.body) ? anchorOn(laid.body, laid.face) : standingOn(big, laid) ?? anchorOn(laid.body, laid.face);
      return { kind: "surface", points: laid.points, words: said(`a loop round ${names}, on ${planeName(laid)}`, laid.points), anchors: [follow] };
    }
    return { ...hang(lerp(box[0], box[1], 0.5), `a loop round ${names}, hung at the middle of ${whole.length > 1 ? "them" : "it"}`), anchors: [anchorOn(big, fitsOf(big)[0]!.index)] };
  }
  if (laid) return { kind: "surface", points: laid.points, words: said(`a loop on ${planeName(laid)}, running past its edge`, laid.points), anchors: [anchorOn(laid.body, laid.face)] };
  const seen = [...on, ...inside];
  if (!seen.length) return undefined;
  const mid = seen.sort((a, b) => depthOf(a.point) - depthOf(b.point))[seen.length >> 1]!;
  return hang(mid.point, "a loop round part of what is seen, hung at the depth of what it goes round");
}
/** The face a part stands on a plane with (within 0.05 mm of it), as an anchor: a loop round the part there moves with the part and stays on the plane when the part only gets taller. */
function standingOn(b: InkBody, { at, normal }: { at: Vec3; normal: Vec3 }): ReturnType<typeof anchorOn> | undefined {
  const foot = fitsOf(b).find((f) => f.surface === "plane" && f.normal && Math.abs(dot(f.normal, normal)) > 0.999 && Math.abs(dot(sub(f.centroid, at), normal)) < 0.05);
  return foot && anchorOn(b, foot.index);
}
const planeName = (l: { body: InkBody; face: number }) => `the plane of ${l.body.refOfFace?.get(l.face)?.name ?? "a face"}`;

/** One stroke in the model (see the top of this file). */
export function embedStroke(id: string, pts: Px[], cam: DrawCamera, size: readonly [number, number], bodies: readonly InkBody[]): InkWorld {
  const read = (): Read => {
    if (!pts.length) return { kind: "flat", points: [], words: "" };
    if (!bodies.length) return asCast(pts, cam, size, bodies);
    const seg = pts.length >= 2 ? asSegment(pts, cam, size, bodies) : undefined;
    if (seg) return seg;
    let looked: LoopLook | undefined;
    const look = () => (looked ??= lookAt(pts, cam, size, bodies));
    const c = screenCircle(pts);
    if (c) {
      const r = asRing(pts, c, cam, size, bodies) ?? asMarker(pts, c, look, cam, size, bodies);
      if (r) return r;
    } else {
      const h = asHoleMark(pts, cam, size, bodies);
      if (h) return h;
      if (pts.length >= 3) {
        const a = asArrow(pts, cam, size, bodies);
        if (a) return a;
      }
    }
    return asLoop(pts, look, cam, size, bodies) ?? asCast(pts, cam, size, bodies);
  };
  const r = read();
  return roundWorld({ stroke: id, ...r });
}

/** Every number of a reading to a µm, so exact anchors read exactly (30, not 29.999999999999996). */
function roundWorld(w: InkWorld): InkWorld {
  const p = (v: readonly number[]) => v.map(r3) as unknown as Vec3;
  return {
    ...w,
    points: w.points.map(p),
    ...(w.ring ? { ring: { ...w.ring, center: p(w.ring.center), axis: p(w.ring.axis) } } : {}),
    ...(w.arrow ? { arrow: { ...w.arrow, at: p(w.arrow.at), normal: p(w.arrow.normal) } } : {}),
    ...(w.segment ? { segment: { ...w.segment, from: p(w.segment.from), to: p(w.segment.to), length: r3(w.segment.length) } } : {}),
    ...(w.marker ? { marker: { ...w.marker, at: p(w.marker.at) } } : {}),
    ...(w.plane ? { plane: { origin: p(w.plane.origin), normal: p(w.plane.normal) } } : {}),
    ...(w.text ? { text: { ...w.text, at: p(w.text.at), normal: p(w.text.normal), right: p(w.text.right) } } : {}),
    ...(w.hole ? { hole: { ...w.hole, center: p(w.hole.center), axis: p(w.hole.axis), ends: w.hole.ends.map(p) } } : {}),
  };
}

/** Every stroke of a drawing in the model, one `InkWorld` each, in order. */
export function embedInk(input: EmbedInput, bodies: readonly InkBody[]): InkWorld[] {
  return input.strokes.map((s) => (s.text && s.points[0] ? embedText(s.id, s.points[0], s.text, input.camera, input.size, bodies) : embedStroke(s.id, s.points, input.camera, input.size, bodies)));
}

/** The words for a drawing's 3D reading (for the chat and agents): one line per stroke that isn't flat (a lost one says so; one shown through too). */
export function inkWorldWords(world: readonly InkWorld[]): string {
  return world.filter((w) => w.kind !== "flat" && w.words).map((w) => `- ${w.words}${w.through ? " (shown through the part)" : ""}`).join("\n");
}
