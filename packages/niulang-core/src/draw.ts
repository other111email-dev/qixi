/**
 * Draw to model, step 1 (batch 12 item 12, Niulang D0043–D0046; PLAN §5.6, Ben's idea, "arrow out of a face
 * to extrude"): strokes drawn on the 3D view become sketch geometry and a feature, by code, with no model
 * (hard rule 1). Portable (Zhinü D0019): no Node, no engine; the server hands it the bodies' meshes.
 *
 *   1. Strokes come as px of the view with the camera they were drawn from (Niulang D0019's view ink).
 *   2. Arrows are found in screen space by the ink describer's finder (Zhinü D0353, `@zhinu/core/ink-arrows`):
 *      a straight or curved shaft with a head at one or both ends, drawn in the stroke or apart. Every other
 *      stroke is a shape.
 *   3. The face: the first part the ray through the shapes' middle (else an arrow end) meets, by the
 *      bodies' triangles. It must be flat; the sketch goes on its plane (origin at its centroid, x along the
 *      world axis least along the normal: the same frame as a sketch put on a face ref).
 *   4. Shapes are projected onto that plane and recognised: circle, rectangle, polygon (closed), line, arc
 *      (open). Sizes snap to round values, positions to the face's centre and edges, rectangles to the
 *      face's edge directions; constraints are inferred (horizontal, vertical, perpendicular, equal,
 *      concentric) and written as sketch v2 constraints with `source: "snap"` and the reason (D0037).
 *   5. The arrow against the face's normal as seen on screen: out of the face pads, into it pockets (through
 *      if it goes about as deep as the part is thick there), its length is the suggested distance. With no
 *      closed shape under it, the arrow pushes or pulls the face itself (a direct edit, item 15, D0051).
 *      An arrow lying along the face, and any double arrow, is a **direction** (Niulang D0097): "this way
 *      through", a slide, a hole's axis. It is answered as such (`directions`, in world axes) and left to
 *      the chat; it makes no reading and no note.
 *   6. Up to three readings, best first; every number the code chose is listed as inferred, with why.
 *
 * Every threshold here is FITTED (chosen by the scored test set in draw.test.ts, docs/design/draw-to-model.md),
 * not taken from another tool: FreeCAD has no draw-to-model to read.
 */
import type { FaceFit, StepMesh } from "./faces.ts";
import { stepFaces } from "./faces.ts";
import type { FeatureDraft } from "./api.ts";
import type { Vec3 } from "./format.ts";
import { add, cross, dot, len, norm, scale, sub } from "./geom.ts";
import type { SketchConstraint, SketchDraft, SketchElement, SketchPlane, Vec2 } from "./sketch.ts";
import { ellipsePoint, parseSketch, profileOf } from "./sketch.ts";
import { solveSketch } from "./sketch-solve.ts";
import { findInkArrows } from "@zhinu/core/ink-arrows";
import { meshEdges } from "./measure.ts";

// ── Camera and rays ──────────────────────────────────────────────────────────────────────────────────

export interface Px { x: number; y: number }
/** The camera a drawing was made from (the view ink's CameraView: three.js conventions, perspective, fov vertical in degrees). */
export interface DrawCamera { position: readonly number[]; target: readonly number[]; up?: readonly number[]; fov?: number }
export interface Ray { o: Vec3; d: Vec3 }

const v3 = (a: readonly number[]): Vec3 => [a[0] ?? 0, a[1] ?? 0, a[2] ?? 0];
/** The viewer's default field of view (packages/view3d/src/viewer.ts: PerspectiveCamera(40, …)). */
export const DEFAULT_FOV = 40;

function basis(cam: DrawCamera) {
  const eye = v3(cam.position);
  const f = norm(sub(v3(cam.target), eye));
  let up = v3(cam.up ?? [0, 0, 1]);
  if (len(cross(f, up)) < 1e-9) up = Math.abs(f[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0];
  const r = norm(cross(f, up));
  const u = cross(r, f);
  const t = Math.tan(((cam.fov ?? DEFAULT_FOV) * Math.PI) / 360);
  return { eye, f, r, u, t };
}

/** The ray from the camera through a point of the view (px, y down), as three.js `Raycaster.setFromCamera` makes it. */
export function cameraRay(cam: DrawCamera, size: readonly [number, number], p: Px): Ray {
  const { eye, f, r, u, t } = basis(cam);
  const aspect = size[0] / (size[1] || 1);
  const nx = (2 * p.x) / (size[0] || 1) - 1, ny = 1 - (2 * p.y) / (size[1] || 1);
  return { o: eye, d: norm(add(f, add(scale(r, nx * t * aspect), scale(u, ny * t)))) };
}

/** Where a model point is on the view (px), or undefined behind the camera. */
export function projectPoint(cam: DrawCamera, size: readonly [number, number], p: Vec3): Px | undefined {
  const { eye, f, r, u, t } = basis(cam);
  const q = sub(p, eye);
  const z = dot(q, f);
  if (z <= 1e-9) return undefined;
  const aspect = size[0] / (size[1] || 1);
  const nx = dot(q, r) / (z * t * aspect), ny = dot(q, u) / (z * t);
  return { x: ((nx + 1) / 2) * size[0], y: ((1 - ny) / 2) * size[1] };
}

/** Where a ray meets a plane (its distance along the ray), or undefined if parallel or behind. */
export function rayPlane(ray: Ray, origin: Vec3, normal: Vec3): number | undefined {
  const den = dot(ray.d, normal);
  if (Math.abs(den) < 1e-12) return undefined;
  const t = dot(sub(origin, ray.o), normal) / den;
  return t > 0 ? t : undefined;
}

/** The parameter along the line `p + s·d` (d unit) closest to the ray. */
export function closestOnLine(ray: Ray, p: Vec3, d: Vec3): { s: number; gap: number } {
  const w = sub(ray.o, p);
  const b = dot(ray.d, d), dd = dot(ray.d, w), e = dot(d, w);
  const den = 1 - b * b;
  const s = den < 1e-12 ? e : (e - b * dd) / den;
  const tr = den < 1e-12 ? 0 : (b * e - dd) / den;
  const gap = len(sub(add(ray.o, scale(ray.d, tr)), add(p, scale(d, s))));
  return { s, gap };
}

// ── Bodies, faces, hits ──────────────────────────────────────────────────────────────────────────────

/** A body as the reader needs it: its meshes as the STEP reader gives them, and its faces fitted (faces.ts). */
export interface DrawBody {
  id: string;
  meshes: readonly StepMesh[];
  faces: readonly FaceFit[];
  /** Named refs of this body, by face index (to say "Top face" and to push/pull a named face). */
  refOfFace?: ReadonlyMap<number, { id: string; name: string }>;
}

export interface FaceHit { body: string; face: number; point: Vec3; t: number }

function triangles(b: DrawBody, fn: (a: Vec3, bb: Vec3, c: Vec3, face: number) => void) {
  const sf = stepFaces(b.meshes);
  for (const f of sf) {
    const m = b.meshes[f.mesh]!;
    const pos = m.attributes.position.array, idx = m.index.array;
    const at = (i: number): Vec3 => [pos[3 * i]!, pos[3 * i + 1]!, pos[3 * i + 2]!];
    for (let t = f.first; t <= f.last; t++) fn(at(idx[3 * t]!), at(idx[3 * t + 1]!), at(idx[3 * t + 2]!), f.index);
  }
}

/** Möller–Trumbore against every triangle: the first face along the ray (past `minT`). */
export function hitBodies(bodies: readonly DrawBody[], ray: Ray, opts: { minT?: number; only?: string } = {}): FaceHit | undefined {
  let best: FaceHit | undefined;
  const minT = opts.minT ?? 1e-6;
  for (const b of bodies) {
    if (opts.only && b.id !== opts.only) continue;
    triangles(b, (p0, p1, p2, face) => {
      const e1 = sub(p1, p0), e2 = sub(p2, p0);
      const h = cross(ray.d, e2);
      const a = dot(e1, h);
      if (Math.abs(a) < 1e-12) return;
      const f = 1 / a, s = sub(ray.o, p0);
      const u = f * dot(s, h);
      if (u < -1e-9 || u > 1 + 1e-9) return;
      const q = cross(s, e1);
      const v = f * dot(ray.d, q);
      if (v < -1e-9 || u + v > 1 + 1e-9) return;
      const t = f * dot(e2, q);
      if (t > minT && (!best || t < best.t)) best = { body: b.id, face, point: add(ray.o, scale(ray.d, t)), t };
    });
  }
  return best;
}

/** The plane a sketch on a flat face goes on: origin at the centroid, x along the world axis least along the normal (kb-niulang's planeOfSupport, the same frame). */
export function facePlane(origin: Vec3, normal: Vec3): SketchPlane {
  const n = norm(normal);
  const axes: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const a = [...axes].sort((p, q) => Math.abs(dot(p, n)) - Math.abs(dot(q, n)))[0]!;
  const x = norm(sub(a, scale(n, dot(a, n))));
  const r = (v: Vec3): Vec3 => v.map((c) => Number(c.toFixed(6)) + 0) as unknown as Vec3;
  return { origin: r(origin), normal: r(n), xDir: r(x) };
}

const yDirOf = (pl: SketchPlane): Vec3 => cross(v3(pl.normal), v3(pl.xDir));
export const planeCoords = (pl: SketchPlane, p: Vec3): Vec2 => { const q = sub(p, v3(pl.origin)); return [dot(q, v3(pl.xDir)), dot(q, yDirOf(pl))]; };
export const planePoint = (pl: SketchPlane, p: Vec2): Vec3 => add(v3(pl.origin), add(scale(v3(pl.xDir), p[0]), scale(yDirOf(pl), p[1])));

/** A face's outline in its plane: the triangle edges used once (2D segments), and its box. */
export function faceOutline(b: DrawBody, face: number, pl: SketchPlane): { segments: [Vec2, Vec2][]; box: [Vec2, Vec2] } {
  const count = new Map<string, { a: Vec2; b: Vec2; n: number }>();
  const key = (p: Vec2) => `${p[0].toFixed(3)},${p[1].toFixed(3)}`;
  triangles(b, (p0, p1, p2, f) => {
    if (f !== face) return;
    const q = [p0, p1, p2].map((p) => planeCoords(pl, p));
    for (let i = 0; i < 3; i++) {
      const a = q[i]!, c = q[(i + 1) % 3]!;
      const ka = key(a), kc = key(c);
      if (ka === kc) continue;
      const k = ka < kc ? `${ka}|${kc}` : `${kc}|${ka}`;
      const e = count.get(k);
      if (e) e.n++;
      else count.set(k, { a, b: c, n: 1 });
    }
  });
  const segments = [...count.values()].filter((e) => e.n === 1).map((e) => [e.a, e.b] as [Vec2, Vec2]);
  const xs = segments.flatMap((s) => [s[0][0], s[1][0]]), ys = segments.flatMap((s) => [s[0][1], s[1][1]]);
  return { segments, box: xs.length ? [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]] : [[0, 0], [0, 0]] };
}

// ── 2D helpers ───────────────────────────────────────────────────────────────────────────────────────

type P2 = Vec2;
const d2 = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const pathLength = (pts: P2[]) => pts.slice(1).reduce((s, p, i) => s + d2(p, pts[i]!), 0);
function bbox(pts: P2[]): [P2, P2] {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]];
}
const diag = (pts: P2[]) => { const [a, b] = bbox(pts); return d2(a, b); };
function segDist(p: P2, a: P2, b: P2): number {
  const ab: P2 = [b[0] - a[0], b[1] - a[1]];
  const l2 = ab[0] ** 2 + ab[1] ** 2;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1]) / l2)) : 0;
  return d2(p, [a[0] + t * ab[0], a[1] + t * ab[1]]);
}
/** Ramer–Douglas–Peucker. */
export function simplify(pts: P2[], eps: number): P2[] {
  if (pts.length < 3) return pts.slice();
  let worst = 0, at = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = segDist(pts[i]!, pts[0]!, pts.at(-1)!);
    if (d > worst) { worst = d; at = i; }
  }
  if (worst <= eps) return [pts[0]!, pts.at(-1)!];
  return [...simplify(pts.slice(0, at + 1), eps).slice(0, -1), ...simplify(pts.slice(at), eps)];
}
/** Closed version: start at the point farthest from the centroid so the seam isn't a corner we invent. */
function simplifyClosed(pts: P2[], eps: number): P2[] {
  const c = centroid(pts);
  let far = 0;
  pts.forEach((p, i) => { if (d2(p, c) > d2(pts[far]!, c)) far = i; });
  const ring = [...pts.slice(far), ...pts.slice(0, far), pts[far]!];
  let s = simplify(ring, eps);
  s = s.slice(0, -1);
  // Drop near-straight corners (within ~20°) left by the seam.
  let changed = true;
  while (changed && s.length > 3) {
    changed = false;
    for (let i = 0; i < s.length; i++) {
      const a = s[(i + s.length - 1) % s.length]!, b = s[i]!, cc = s[(i + 1) % s.length]!;
      if (turn(a, b, cc) < 0.35) { s.splice(i, 1); changed = true; break; }
    }
  }
  return s;
}
const centroid = (pts: P2[]): P2 => [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
/** The turn at b (radians, 0 straight, π back). */
function turn(a: P2, b: P2, c: P2): number {
  const u: P2 = [b[0] - a[0], b[1] - a[1]], v: P2 = [c[0] - b[0], c[1] - b[1]];
  const lu = Math.hypot(...u), lv = Math.hypot(...v);
  if (!lu || !lv) return 0;
  return Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / (lu * lv))));
}
/** Least-squares circle (Kåsa): centre, radius, RMS of the distances' error. */
export function fitCircle(pts: P2[]): { center: P2; radius: number; rms: number } {
  const c0 = centroid(pts);
  let suu = 0, svv = 0, suv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
  for (const p of pts) {
    const u = p[0] - c0[0], v = p[1] - c0[1];
    suu += u * u; svv += v * v; suv += u * v; suuu += u * u * u; svvv += v * v * v; suvv += u * v * v; svuu += v * u * u;
  }
  const det = suu * svv - suv * suv;
  let uc = 0, vc = 0;
  if (Math.abs(det) > 1e-12) {
    const b1 = 0.5 * (suuu + suvv), b2 = 0.5 * (svvv + svuu);
    uc = (b1 * svv - b2 * suv) / det;
    vc = (suu * b2 - suv * b1) / det;
  }
  const center: P2 = [uc + c0[0], vc + c0[1]];
  const ds = pts.map((p) => d2(p, center));
  const radius = ds.reduce((s, x) => s + x, 0) / ds.length;
  const rms = Math.sqrt(ds.reduce((s, x) => s + (x - radius) ** 2, 0) / ds.length);
  return { center, radius, rms };
}
/**
 * How cornered a closed stroke is: resampled to 64 points by length, the turn over ±4 points (1/8 of the way
 * round) at each point, and the 4th-highest peak (degrees). A circle turns 45° over every such window; a
 * rectangle 90° at each of its four corners. FITTED.
 */
export function cornerness(pts: P2[]): number {
  const N = 64;
  const ring = [...pts, pts[0]!];
  const total = pathLength(ring);
  if (!total) return 0;
  const res: P2[] = [];
  let seg = 0, acc = 0;
  for (let k = 0; k < N; k++) {
    const want = (k / N) * total;
    while (seg < ring.length - 2 && acc + d2(ring[seg]!, ring[seg + 1]!) < want) { acc += d2(ring[seg]!, ring[seg + 1]!); seg++; }
    const l = d2(ring[seg]!, ring[seg + 1]!) || 1;
    const t = Math.min(1, (want - acc) / l);
    res.push([ring[seg]![0] + (ring[seg + 1]![0] - ring[seg]![0]) * t, ring[seg]![1] + (ring[seg + 1]![1] - ring[seg]![1]) * t]);
  }
  // Smoothed over five points, so wobble and jitter don't make corners (a real corner keeps most of its turn).
  const sm = res.map((_, i) => { let x = 0, y = 0; for (let j = -2; j <= 2; j++) { const q = res[(i + j + N) % N]!; x += q[0]; y += q[1]; } return [x / 5, y / 5] as P2; });
  res.splice(0, N, ...sm);
  const W = 4;
  const turns = res.map((p, i) => deg(turn(res[(i - W + N) % N]!, p, res[(i + W) % N]!)));
  const peaks: number[] = [];
  const t = turns.slice();
  for (let k = 0; k < 4; k++) {
    let at = 0;
    t.forEach((x, i) => { if (x > t[at]!) at = i; });
    peaks.push(t[at]!);
    for (let j = -W; j <= W; j++) t[(at + j + N) % N] = -1;
  }
  return peaks[3]!;
}
/**
 * The rectangle that fits a closed stroke best: the turn that gives the smallest box (1° steps over 90°), then
 * each side as the mean of the points near it (so wobble and an overlap at the seam don't push it out).
 * `rms`: the points' distance to that rectangle's outline.
 */
export function fitRectangle(pts: P2[]): { center: P2; width: number; height: number; angle: number; rms: number } {
  const c0 = centroid(pts);
  let best = { a: 0, area: Infinity };
  for (let k = 0; k < 90; k++) {
    const a = (k * Math.PI) / 180, ca = Math.cos(-a), sa = Math.sin(-a);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of pts) { const x = (p[0] - c0[0]) * ca - (p[1] - c0[1]) * sa, y = (p[0] - c0[0]) * sa + (p[1] - c0[1]) * ca; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const area = (x1 - x0) * (y1 - y0);
    if (area < best.area) best = { a, area };
  }
  const a = best.a > Math.PI / 4 ? best.a - Math.PI / 2 : best.a;
  const ca = Math.cos(-a), sa = Math.sin(-a);
  const q = pts.map((p) => [(p[0] - c0[0]) * ca - (p[1] - c0[1]) * sa, (p[0] - c0[0]) * sa + (p[1] - c0[1]) * ca] as P2);
  const [lo, hi] = bbox(q);
  const w0 = hi[0] - lo[0], h0 = hi[1] - lo[1];
  const side = (vals: number[], fallback: number) => (vals.length ? vals.reduce((s, x) => s + x, 0) / vals.length : fallback);
  const xl = side(q.filter((p) => p[0] - lo[0] < 0.15 * w0 && Math.abs(p[1] - (lo[1] + hi[1]) / 2) < 0.4 * h0).map((p) => p[0]), lo[0]);
  const xr = side(q.filter((p) => hi[0] - p[0] < 0.15 * w0 && Math.abs(p[1] - (lo[1] + hi[1]) / 2) < 0.4 * h0).map((p) => p[0]), hi[0]);
  const yb = side(q.filter((p) => p[1] - lo[1] < 0.15 * h0 && Math.abs(p[0] - (lo[0] + hi[0]) / 2) < 0.4 * w0).map((p) => p[1]), lo[1]);
  const yt = side(q.filter((p) => hi[1] - p[1] < 0.15 * h0 && Math.abs(p[0] - (lo[0] + hi[0]) / 2) < 0.4 * w0).map((p) => p[1]), hi[1]);
  const corners: P2[] = [[xl, yb], [xr, yb], [xr, yt], [xl, yt]];
  const ds = q.map((p) => Math.min(...corners.map((cc, i) => segDist(p, cc, corners[(i + 1) % 4]!))));
  const rms = Math.sqrt(ds.reduce((s, x) => s + x * x, 0) / ds.length);
  const m: P2 = [(xl + xr) / 2, (yb + yt) / 2];
  const center: P2 = [c0[0] + m[0] * Math.cos(a) - m[1] * Math.sin(a), c0[1] + m[0] * Math.sin(a) + m[1] * Math.cos(a)];
  return { center, width: xr - xl, height: yt - yb, angle: a, rms };
}
function signedArea(poly: P2[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) { const p = poly[i]!, q = poly[(i + 1) % poly.length]!; a += p[0] * q[1] - q[0] * p[1]; }
  return a / 2;
}
export function inside(p: P2, poly: P2[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1] || 1e-12) + a[0]) c = !c;
  }
  return c;
}

/** Round sizes (FITTED): 0.5 mm under 5 mm, 1 mm under 50, 5 mm under 200, else 10. */
export const niceStep = (v: number) => (v < 5 ? 0.5 : v < 50 ? 1 : v < 200 ? 5 : 10);
export const snapNice = (v: number) => { const s = niceStep(Math.abs(v)); return Math.max(s, Math.round(Math.abs(v) / s) * s) * Math.sign(v || 1); };
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const fmt = (v: number) => `${Number(v.toFixed(2))}`;

// ── Arrows ───────────────────────────────────────────────────────────────────────────────────────────

export interface ScreenArrow {
  tail: Px;
  tip: Px;
  /** Which strokes made it. */
  strokes: number[];
  /** Heads at both ends (Zhinü D0353): a direction both ways, never a pad or pocket (Niulang D0097). */
  double?: boolean;
  /** The shaft bends. */
  curved?: boolean;
}

/**
 * Find arrows among strokes (screen px): the shared finder (Zhinü D0353), the same one the chat's words
 * come from. A straight or curved shaft with a head at one or both ends, the head in the stroke (turning
 * back at the tip) or a separate "V", hook or pair of barbs near an end. Closed strokes are never arrows.
 */
export function findArrows(strokes: Px[][]): ScreenArrow[] {
  return findInkArrows(strokes.map((points) => ({ points, width: 2 }))).map((a) => ({
    tail: a.tail,
    tip: a.tip,
    strokes: a.strokes,
    ...(a.double ? { double: true } : {}),
    ...(a.curved ? { curved: true } : {}),
  }));
}

// ── Shapes on the plane ──────────────────────────────────────────────────────────────────────────────

type DrawnShapeKind =
  | { kind: "circle"; center: P2; radius: number; stroke: number; points: P2[] }
  | { kind: "rectangle"; center: P2; width: number; height: number; angle: number; stroke: number; points: P2[] }
  | { kind: "polygon"; corners: P2[]; stroke: number; points: P2[] }
  | { kind: "line"; from: P2; to: P2; stroke: number; points: P2[] }
  | { kind: "arc"; center: P2; radius: number; from: P2; to: P2; ccw: boolean; stroke: number; points: P2[] };
/** A recognised stroke; `alt` is the other thing it could be (a wobbly circle or a rounded square), for the second reading. */
export type DrawnShape = DrawnShapeKind & { alt?: DrawnShapeKind };

/** Recognise one stroke (plane mm): closed → circle / rectangle / polygon, open → line / arc. FITTED thresholds. */
export function recogniseStroke(points: P2[], stroke: number): DrawnShape | undefined {
  if (points.length < 2) return undefined;
  const D = diag(points);
  if (D < 0.2) return undefined;
  const gap = d2(points[0]!, points.at(-1)!);
  const isClosed = points.length > 4 && gap < 0.25 * D && pathLength(points) > 2.2 * gap + 0.5 * D;
  if (isClosed) {
    const c = fitCircle(points);
    const circleErr = c.rms / Math.max(c.radius, 1e-9);
    const rect = fitRectangle(points);
    const rectErr = rect.rms / Math.max(Math.min(rect.width, rect.height) / 2, 1e-9);
    const corner = cornerness(points);
    const isRect = rectErr < 0.2 && (corner > 72 || (corner > 58 && rectErr < circleErr));
    const asCircle: DrawnShape = { kind: "circle", center: c.center, radius: c.radius, stroke, points };
    const asRect: DrawnShape = { kind: "rectangle", center: rect.center, width: rect.width, height: rect.height, angle: rect.angle, stroke, points };
    const squarish = Math.max(rect.width, rect.height) < 1.25 * Math.min(rect.width, rect.height);
    // Either could be meant (FITTED band): keep the other as `alt` for the second reading.
    if (!isRect && circleErr < 0.25) return { ...asCircle, ...(squarish && corner > 50 && rectErr < 0.3 ? { alt: asRect } : {}) } as DrawnShape;
    if (isRect) return { ...asRect, ...(squarish && corner < 88 && circleErr < 0.3 ? { alt: asCircle } : {}) } as DrawnShape;
    // Round-ish and not cornered: a wobbly circle. Cornered and neither: an outline.
    const corners = simplifyClosed(points, 0.06 * D);
    if (corner < 60 || corners.length < 3 || corners.length > 12) return { kind: "circle", center: c.center, radius: c.radius, stroke, points };
    return { kind: "polygon", corners, stroke, points };
  }
  const s = simplify(points, Math.max(0.04 * D, 0.05));
  if (s.length === 2) return { kind: "line", from: points[0]!, to: points.at(-1)!, stroke, points };
  const c = fitCircle(points);
  if (c.rms / c.radius < 0.08 && c.radius < 4 * D) {
    const a0 = Math.atan2(points[0]![1] - c.center[1], points[0]![0] - c.center[0]);
    const am = Math.atan2(points[Math.floor(points.length / 2)]![1] - c.center[1], points[Math.floor(points.length / 2)]![0] - c.center[0]);
    const ccw = Math.sin(am - a0) > 0;
    return { kind: "arc", center: c.center, radius: c.radius, from: points[0]!, to: points.at(-1)!, ccw, stroke, points };
  }
  return { kind: "polygon", corners: s, stroke, points }; // open polyline: kept as a note, not a profile
}

// ── Reading a drawing ────────────────────────────────────────────────────────────────────────────────

export interface DrawInput {
  strokes: Px[][];
  camera: DrawCamera;
  /** The view's size when drawn (CSS px). */
  size: readonly [number, number];
  /** What the person said with it (used only by an agent; the code reading ignores words, hard rule 1). */
  words?: string;
}

/** A number in a reading: what it is, its value, whether code chose it (dashed in the app) and why. */
export interface DrawValue { name: string; label: string; value: number; unit: "mm" | "°"; inferred: boolean; why?: string; drawn?: number }

export interface DrawReading {
  /** 1 = best. */
  rank: number;
  op: "pad" | "pocket" | "push-pull";
  /** One line: "Pad 20 × 10 mm rectangle 6 mm out of Top face". */
  title: string;
  /** What to add (feature.add's `feature`); a push/pull names its face by index until it has a ref. */
  feature: FeatureDraft;
  /** For push/pull of a face with no ref yet: the face index to name first. */
  face?: { body: string; index: number; ref?: string };
  values: DrawValue[];
  /** Parameter names the code chose (feature.add's `inferred`). */
  inferred: string[];
  reason: string;
  checks: { name: string; ok: boolean; text: string }[];
  /** How well it matches the strokes, 0–1. */
  score: number;
}

/** A snap point a stroke's end lands on (as Measure's hover snaps, Niulang D0101): a corner, an edge's middle, a hole's centre. */
export interface DrawnPoint { what: "corner" | "middle" | "centre"; at: Vec3; body: string; px: Px; gap: number }

export interface DrawAnswer {
  /**
   * A straight stroke from one snap point to another (Niulang D0129): "a line from corner (20, −20, 40) to
   * corner (−20, 20, 40)", so an agent asked to measure it uses those two points.
   */
  between?: { from: DrawnPoint; to: DrawnPoint; length: number; stroke: number; words: string };
  face?: { body: string; index: number; ref?: { id: string; name: string }; plane: SketchPlane; name: string; thickness?: number };
  shapes: (DrawnShape & { words: string })[];
  arrow?: { tail: Px; tip: Px; along: "out" | "in" | "across"; depth: number; double?: boolean };
  /**
   * Arrows read as directions (Niulang D0097): along the face, or double. `world` is a unit vector in model
   * axes (a double arrow's either way); `through` when it points out of / into the face (along its normal).
   */
  directions?: { tail: Px; tip: Px; double: boolean; through: boolean; world: Vec3; words: string; strokes: number[] }[];
  readings: DrawReading[];
  /** Strokes not used, and why. */
  notes: string[];
  /** The answer in words (for agents, the CLI and the HUD). */
  text: string;
}

const deg = (r: number) => (r * 180) / Math.PI;

// ── A line between two points (Niulang D0129) ───────────────────────────────────────────────────────

/** How near (px) a stroke's end must land on a snap point. FITTED: a little more than Measure's 9 px hover. */
export const POINT_SNAP_PX = 14;
const snapCache = new WeakMap<DrawBody, { what: DrawnPoint["what"]; at: Vec3 }[]>();
/** A body's snap points: every edge's ends (corners), middles, and circles' centres (Measure's, viewer.ts `nearEdge`). */
export function snapPointsOf(b: DrawBody): { what: DrawnPoint["what"]; at: Vec3 }[] {
  let pts = snapCache.get(b);
  if (pts) return pts;
  pts = [];
  const seen = new Set<string>();
  const put = (what: DrawnPoint["what"], at: Vec3) => {
    const k = `${what}:${at.map((x) => x.toFixed(3)).join(",")}`;
    if (!seen.has(k)) (seen.add(k), pts!.push({ what, at }));
  };
  for (const e of meshEdges(b.meshes)) {
    for (const p of e.ends) put("corner", p);
    if (e.ends.length) put("middle", e.mid);
    if (e.circle) put("centre", e.circle.center);
  }
  snapCache.set(b, pts);
  return pts;
}
const pointWords = (p: DrawnPoint) => `${p.what === "centre" ? "hole centre" : p.what === "middle" ? "edge middle" : "corner"} (${p.at.map((x) => fmt(r3(x) || 0)).join(", ")})`;

/**
 * A straight stroke whose two ends land on snap points the camera sees (within POINT_SNAP_PX): read as a line
 * between those two points. Straight: no point further from the chord than 10% of its length (at least 4 px; Ben's 18:39 line bows 6.4%),
 * ends at least 20 px apart (FITTED). A corner wins over a middle or centre as near. Undefined otherwise.
 */
export function lineBetweenPoints(stroke: Px[], index: number, camera: DrawCamera, size: readonly [number, number], bodies: readonly DrawBody[]): DrawAnswer["between"] {
  if (stroke.length < 2) return undefined;
  const a = stroke[0]!, b = stroke.at(-1)!;
  const chord = Math.hypot(b.x - a.x, b.y - a.y);
  if (chord < 20) return undefined;
  const off = Math.max(...stroke.map((p) => segDist([p.x, p.y], [a.x, a.y], [b.x, b.y])));
  if (off > Math.max(4, 0.1 * chord)) return undefined;
  const eye = v3(camera.position);
  const seen = (at: Vec3) => {
    const t = len(sub(at, eye));
    const h = hitBodies(bodies, { o: eye, d: norm(sub(at, eye)) });
    return !h || h.t >= t - Math.max(0.05, 0.002 * t);
  };
  const pick = (end: Px): DrawnPoint | undefined => {
    let best: (DrawnPoint & { score: number }) | undefined;
    for (const body of bodies) for (const s of snapPointsOf(body)) {
      const q = projectPoint(camera, size, s.at);
      if (!q) continue;
      const gap = Math.hypot(q.x - end.x, q.y - end.y);
      if (gap > POINT_SNAP_PX) continue;
      const score = gap + (s.what === "corner" ? 0 : 3);
      if (best && score >= best.score) continue;
      if (!seen(s.at)) continue;
      best = { what: s.what, at: s.at, body: body.id, px: q, gap: r3(gap), score };
    }
    if (!best) return undefined;
    const { score: _, ...p } = best;
    return p;
  };
  const from = pick(a), to = pick(b);
  if (!from || !to || len(sub(from.at, to.at)) < 1e-6) return undefined;
  const length = r3(len(sub(from.at, to.at)));
  return { from, to, length, stroke: index, words: `a line from ${pointWords(from)} to ${pointWords(to)}, ${fmt(length)} mm apart` };
}

interface Snapped { elements: SketchElement[]; constraints: SketchConstraint[]; values: DrawValue[]; words: string[] }

/**
 * Snap the recognised closed shapes on a face: sizes to round values, positions to the face's centre and
 * edges, rectangles square to the face's edges, circles with nearly the same centre concentric. Returns the
 * sketch elements (v2) with the inferred constraints.
 */
export function snapShapes(shapes: DrawnShape[], outline: { segments: [Vec2, Vec2][]; box: [Vec2, Vec2] } | undefined): Snapped {
  const els: SketchElement[] = [], cons: SketchConstraint[] = [], values: DrawValue[] = [], words: string[] = [];
  const faceSize = outline ? Math.max(outline.box[1][0] - outline.box[0][0], outline.box[1][1] - outline.box[0][1]) : 0;
  const faceMid: P2 = outline ? [(outline.box[0][0] + outline.box[1][0]) / 2, (outline.box[0][1] + outline.box[1][1]) / 2] : [0, 0];
  // Directions of the face's straight edges (folded to [0°, 90°)), long ones first.
  const edgeDirs = (outline?.segments ?? []).map((s) => ({ a: ((Math.atan2(s[1][1] - s[0][1], s[1][0] - s[0][0]) % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2), l: d2(s[0], s[1]) })).sort((p, q) => q.l - p.l);
  const grid = faceSize > 20 ? 1 : 0.5;
  let nc = 0, nr = 0, np = 0;
  const circles: { id: string; center: P2; radius: number }[] = [];
  const snapPos = (v: number, mid: number, what: string, why: string[]): number => {
    if (faceSize && Math.abs(v - mid) < Math.max(0.5, 0.03 * faceSize)) { why.push(`centred on the face (${what})`); return r3(mid); }
    return r3(Math.round(v / grid) * grid);
  };
  for (const s of shapes) {
    if (s.kind === "circle") {
      const id = `c${++nc}`;
      // Concentric with a circle already placed (within 20 % of the larger radius).
      const near = circles.find((c) => d2(c.center, s.center) < 0.2 * Math.max(c.radius, s.radius));
      const why: string[] = [];
      const center: P2 = near ? near.center : [snapPos(s.center[0], faceMid[0], "x", why), snapPos(s.center[1], faceMid[1], "y", why)];
      let dia = snapNice(2 * s.radius);
      const equal = circles.find((c) => !near && Math.abs(2 * c.radius - 2 * s.radius) < 0.12 * 2 * c.radius);
      if (equal) dia = 2 * equal.radius;
      els.push({ id, type: "circle", center, radius: dia / 2 });
      cons.push({ id: `${id}-d`, type: "diameter", refs: [id], value: dia, source: "snap", name: `⌀ ${id}`, reason: `drawn ⌀${fmt(2 * s.radius)} mm, rounded to ${fmt(dia)}` });
      values.push({ name: `${id}.diameter`, label: `Diameter (${id})`, value: dia, unit: "mm", inferred: true, drawn: r3(2 * s.radius), why: `drawn ⌀${fmt(2 * s.radius)}, rounded` });
      if (near) {
        cons.push({ id: `${id}-conc`, type: "coincident", refs: [`${id}.center`, `${near.id}.center`], source: "snap", reason: `centres ${fmt(d2(near.center, s.center))} mm apart: concentric` });
        words.push(`${id} concentric with ${near.id}`);
      }
      if (equal) { cons.push({ id: `${id}-eq`, type: "equal", refs: [id, equal.id], source: "snap", reason: "drawn within 12 % of the same size" }); words.push(`${id} the same size as ${equal.id}`); }
      if (why.length) words.push(`${id} ${why.join(", ")}`);
      circles.push({ id, center, radius: dia / 2 });
    } else if (s.kind === "rectangle") {
      const id = `r${++nr}`;
      const why: string[] = [];
      // Square to the plane's axes or to a face edge (within 10°).
      let angle = s.angle;
      const cand = [0, ...edgeDirs.slice(0, 4).map((e) => e.a)];
      const fold = (a: number) => ((a % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2);
      const off = (a: number, b: number) => { const d = Math.abs(fold(a) - fold(b)); return Math.min(d, Math.PI / 2 - d); };
      const best = cand.sort((a, b) => off(angle, a) - off(angle, b))[0]!;
      const square = off(angle, best) < (10 * Math.PI) / 180;
      if (square) { angle = best; if (best !== 0) why.push("parallel to the face's edge"); }
      // Width along the rectangle's own x after snapping the angle; swap so width is the x-ish side when square to the axes.
      let w = s.width, h = s.height;
      const k = Math.round((s.angle - angle) / (Math.PI / 2));
      if (Math.abs(k) % 2 === 1) [w, h] = [h, w];
      let W = snapNice(w), H = snapNice(h);
      const isSquare = Math.abs(w - h) < 0.1 * Math.max(w, h);
      if (isSquare) { W = H = snapNice((w + h) / 2); }
      let c: P2 = s.center;
      if (angle === 0 && outline) {
        c = [snapPos(c[0], faceMid[0], "x", why), snapPos(c[1], faceMid[1], "y", why)];
        // Flush with the face's edges (within max(1 mm, 4 % of the face)).
        const tol = Math.max(1, 0.04 * faceSize);
        const [lo, hi] = outline.box;
        if (Math.abs(c[0] - W / 2 - lo[0]) < tol) { c = [lo[0] + W / 2, c[1]]; why.push("flush with the face's left edge"); }
        if (Math.abs(c[0] + W / 2 - hi[0]) < tol) { c = [hi[0] - W / 2, c[1]]; why.push("flush with the face's right edge"); }
        if (Math.abs(c[1] - H / 2 - lo[1]) < tol) { c = [c[0], lo[1] + H / 2]; why.push("flush with the face's bottom edge"); }
        if (Math.abs(c[1] + H / 2 - hi[1]) < tol) { c = [c[0], hi[1] - H / 2]; why.push("flush with the face's top edge"); }
      } else c = [r3(c[0]), r3(c[1])];
      const ca = Math.cos(angle), sa = Math.sin(angle);
      const at = (x: number, y: number): P2 => [r3(c[0] + x * ca - y * sa), r3(c[1] + x * sa + y * ca)];
      const p = [at(-W / 2, -H / 2), at(W / 2, -H / 2), at(W / 2, H / 2), at(-W / 2, H / 2)];
      const side = ["b", "r", "t", "l"];
      for (let i = 0; i < 4; i++) els.push({ id: `${id}-${side[i]}`, type: "line", from: p[i]!, to: p[(i + 1) % 4]! });
      for (let i = 0; i < 4; i++) cons.push({ id: `${id}-k${i}`, type: "coincident", refs: [`${id}-${side[i]}.end`, `${id}-${side[(i + 1) % 4]}.start`], source: "snap", reason: "corner of the drawn rectangle" });
      if (angle === 0) {
        cons.push({ id: `${id}-hb`, type: "horizontal", refs: [`${id}-b`], source: "snap", reason: `drawn within ${fmt(Math.abs(deg(s.angle - angle - k * Math.PI / 2)))}° of horizontal` });
        cons.push({ id: `${id}-ht`, type: "horizontal", refs: [`${id}-t`], source: "snap" });
        cons.push({ id: `${id}-vr`, type: "vertical", refs: [`${id}-r`], source: "snap" });
        cons.push({ id: `${id}-vl`, type: "vertical", refs: [`${id}-l`], source: "snap" });
      } else {
        cons.push({ id: `${id}-pa`, type: "parallel", refs: [`${id}-b`, `${id}-t`], source: "snap" });
        cons.push({ id: `${id}-pb`, type: "parallel", refs: [`${id}-r`, `${id}-l`], source: "snap" });
        cons.push({ id: `${id}-pp`, type: "perpendicular", refs: [`${id}-b`, `${id}-r`], source: "snap", reason: "drawn with right-angled corners" });
      }
      cons.push({ id: `${id}-w`, type: "distance", refs: [`${id}-b`], value: W, source: "snap", name: "Width", reason: `drawn ${fmt(w)} mm, rounded to ${fmt(W)}` });
      if (isSquare) { cons.push({ id: `${id}-eq`, type: "equal", refs: [`${id}-b`, `${id}-r`], source: "snap", reason: `sides drawn ${fmt(w)} and ${fmt(h)} mm: a square` }); words.push(`${id} a square`); }
      else cons.push({ id: `${id}-h`, type: "distance", refs: [`${id}-r`], value: H, source: "snap", name: "Height", reason: `drawn ${fmt(h)} mm, rounded to ${fmt(H)}` });
      values.push({ name: `${id}.width`, label: `Width (${id})`, value: W, unit: "mm", inferred: true, drawn: r3(w), why: `drawn ${fmt(w)}, rounded` });
      values.push({ name: `${id}.height`, label: `Height (${id})`, value: H, unit: "mm", inferred: true, drawn: r3(h), why: isSquare ? "a square (sides drawn within 10 %)" : `drawn ${fmt(h)}, rounded` });
      if (why.length) words.push(`${id} ${why.join(", ")}`);
    } else if (s.kind === "polygon") {
      const id = `p${++np}`;
      const q = s.corners.map((x) => [r3(Math.round(x[0] / grid) * grid), r3(Math.round(x[1] / grid) * grid)] as P2);
      for (let i = q.length - 1; i >= 0 && q.length > 3; i--) if (d2(q[i]!, q[(i + 1) % q.length]!) < 1e-6) q.splice(i, 1);
      if (signedArea(q) < 0) q.reverse();
      for (let i = 0; i < q.length; i++) els.push({ id: `${id}-${i + 1}`, type: "line", from: q[i]!, to: q[(i + 1) % q.length]! });
      for (let i = 0; i < q.length; i++) {
        const a = q[i]!, b = q[(i + 1) % q.length]!;
        const th = Math.abs(deg(Math.atan2(b[1] - a[1], b[0] - a[0]))) % 180;
        if (th < 0.01 || Math.abs(th - 180) < 0.01) cons.push({ id: `${id}-h${i + 1}`, type: "horizontal", refs: [`${id}-${i + 1}`], source: "snap" });
        else if (Math.abs(th - 90) < 0.01) cons.push({ id: `${id}-v${i + 1}`, type: "vertical", refs: [`${id}-${i + 1}`], source: "snap" });
        cons.push({ id: `${id}-k${i + 1}`, type: "coincident", refs: [`${id}-${i + 1}.end`, `${id}-${((i + 1) % q.length) + 1}.start`], source: "snap" });
      }
      words.push(`${id} a ${q.length}-sided outline, corners on a ${grid} mm grid`);
    }
  }
  return { elements: els, constraints: cons, values, words };
}

/** A shape in words, for the answer and agents. */
export function shapeWords(s: DrawnShape): string {
  switch (s.kind) {
    case "circle": return `circle ⌀${fmt(2 * s.radius)} at (${fmt(s.center[0])}, ${fmt(s.center[1])})`;
    case "rectangle": return `rectangle ${fmt(s.width)} × ${fmt(s.height)} at (${fmt(s.center[0])}, ${fmt(s.center[1])}), turned ${fmt(deg(s.angle))}°`;
    case "polygon": return `${s.corners.length}-corner ${d2(s.points[0]!, s.points.at(-1)!) < 0.25 * diag(s.points) ? "outline" : "open polyline"}`;
    case "line": return `line ${fmt(d2(s.from, s.to))} mm`;
    case "arc": return `arc r ${fmt(s.radius)}`;
  }
}

const isClosedShape = (s: DrawnShape) => s.kind === "circle" || s.kind === "rectangle" || (s.kind === "polygon" && s.points.length > 4 && d2(s.points[0]!, s.points.at(-1)!) < 0.25 * diag(s.points));
function outlineOf(s: DrawnShape): P2[] {
  if (s.kind === "circle") return Array.from({ length: 32 }, (_, i) => [s.center[0] + s.radius * Math.cos((i / 32) * 2 * Math.PI), s.center[1] + s.radius * Math.sin((i / 32) * 2 * Math.PI)] as P2);
  if (s.kind === "rectangle") { const c = Math.cos(s.angle), n = Math.sin(s.angle); return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => [s.center[0] + (x! * s.width / 2) * c - (y! * s.height / 2) * n, s.center[1] + (x! * s.width / 2) * n + (y! * s.height / 2) * c] as P2); }
  if (s.kind === "polygon") return s.corners;
  return s.points;
}

/** How far the strokes are from a set of sketch elements: RMS and worst, mm. */
export function strokeFit(points: P2[], elements: readonly SketchElement[]): { rms: number; worst: number } {
  if (!points.length || !elements.length) return { rms: Infinity, worst: Infinity };
  const dist = (p: P2) => Math.min(...elements.map((e) => {
    if (e.type === "line") return segDist(p, e.from, e.to);
    if (e.type === "circle") return Math.abs(d2(p, e.center) - e.radius);
    if (e.type === "arc") return Math.abs(d2(p, e.center) - d2(e.from, e.center));
    if (e.type === "spline") return Math.min(d2(p, e.from), d2(p, e.to));
    if (e.type === "ellipse") return Math.min(...Array.from({ length: 64 }, (_, k) => d2(p, ellipsePoint(e, (k * Math.PI) / 32))));
    return d2(p, e.at);
  }));
  const ds = points.map(dist);
  return { rms: Math.sqrt(ds.reduce((s, x) => s + x * x, 0) / ds.length), worst: Math.max(...ds) };
}

/** "+X", "−Z", or the vector when it's off the axes (more than about 10°). */
function axisWords(w: Vec3, both: boolean): string {
  const names = ["X", "Y", "Z"];
  const i = [0, 1, 2].reduce((b, k) => (Math.abs(w[k]!) > Math.abs(w[b]!) ? k : b), 0);
  if (Math.abs(w[i]!) >= 0.985) return both ? `along ${names[i]}` : `toward ${w[i]! > 0 ? "+" : "−"}${names[i]}`;
  return `${both ? "along" : "toward"} (${w.map((x) => fmt(x)).join(", ")})`;
}

/** A direction in words: "an arrow along Top face, toward +X", "a double arrow through Top face, along Z". */
function directionWords(w: Vec3, double: boolean, through: boolean, face: string): string {
  return `${double ? "a double arrow" : "an arrow"} ${through ? "through" : "along"} ${face}, ${axisWords(w, double)}${double ? " (both ways)" : ""}`;
}

/**
 * Read a drawing on the 3D view (no model): face, shapes, arrow, up to three readings. `bodies` are the
 * item's bodies as drawn (model coordinates = the view's for a part item).
 */
export function readDrawing(input: DrawInput, bodies: readonly DrawBody[], opts: { title?: (body: string, face: number) => string } = {}): DrawAnswer {
  const notes: string[] = [];
  const strokes = input.strokes.filter((s) => s.length >= 2);
  const arrows0 = findArrows(strokes);
  // A straight stroke between two snap points (Niulang D0129): those two points, not a shape.
  let between: DrawAnswer["between"];
  for (let i = 0; i < strokes.length && !between; i++) if (!arrows0.some((a) => a.strokes.includes(i))) between = lineBetweenPoints(strokes[i]!, i, input.camera, input.size, bodies);
  const betweenText = between ? `Line between points: ${between.words} (to measure it: niulang_measure with a {point: [${between.from.at.map((x) => fmt(r3(x) || 0)).join(", ")}]} and b {point: [${between.to.at.map((x) => fmt(r3(x) || 0)).join(", ")}]}).` : "";
  if (between && strokes.length === 1) return { between, shapes: [], readings: [], notes: [], text: betweenText };
  const arrows = arrows0;
  // Which arrow makes the feature is decided once the face is known (an arrow along it is a direction); until then, the first.
  let arrow = arrows[0];
  const shapeIdx = strokes.map((_, i) => i).filter((i) => !arrows.some((a) => a.strokes.includes(i)) && i !== between?.stroke);
  const ray = (p: Px) => cameraRay(input.camera, input.size, p);

  // The face: under the shapes' middle, else under an arrow end.
  const tries: Px[] = [];
  if (shapeIdx.length) {
    const all = shapeIdx.flatMap((i) => strokes[i]!);
    tries.push({ x: all.reduce((s, p) => s + p.x, 0) / all.length, y: all.reduce((s, p) => s + p.y, 0) / all.length });
    for (const i of shapeIdx) tries.push(...strokes[i]!.filter((_, k) => k % Math.max(1, Math.floor(strokes[i]!.length / 6)) === 0));
  }
  for (const a of arrows) tries.push(a.tail, a.tip);
  let hit: FaceHit | undefined;
  for (const p of tries) {
    const h = hitBodies(bodies, ray(p));
    if (h && bodies.find((b) => b.id === h.body)!.faces[h.face]?.surface === "plane") { hit = h; break; }
    if (h && !hit) hit = h;
  }
  const done = (text: string, extra: Partial<DrawAnswer> = {}): DrawAnswer => ({ shapes: [], readings: [], notes, text: [betweenText, text].filter(Boolean).join("\n"), ...(between ? { between } : {}), ...extra });
  if (!hit) return done("Nothing to read: the drawing isn't on a part (draw on a face of the part).");
  const body = bodies.find((b) => b.id === hit!.body)!;
  const ff = body.faces[hit.face]!;
  const ref = body.refOfFace?.get(hit.face);
  const faceName = ref?.name ?? opts.title?.(body.id, hit.face) ?? `face ${hit.face} of ${body.id}`;
  if (ff.surface !== "plane" || !ff.normal) return done(`The drawing is on ${faceName}, which isn't flat: draw on a flat face (curved faces come later).`);
  // The face's outward normal (faces.ts fits it from the triangles' winding).
  const n = norm(v3(ff.normal));
  const plane = facePlane(ff.centroid, n);
  const outline = faceOutline(body, hit.face, plane);
  const thicknessAt = (p3: Vec3) => {
    const h = hitBodies([body], { o: add(p3, scale(n, -1e-4)), d: scale(n, -1) }, { minT: 1e-4 });
    return h ? h.t : undefined;
  };

  // Shapes, projected onto the face's plane.
  const shapes: (DrawnShape & { words: string })[] = [];
  for (const i of shapeIdx) {
    const pts: P2[] = [];
    for (const p of strokes[i]!) {
      const r = ray(p);
      const t = rayPlane(r, v3(plane.origin), n);
      if (t !== undefined) pts.push(planeCoords(plane, add(r.o, scale(r.d, t))));
    }
    const s = recogniseStroke(pts, i);
    if (!s) { notes.push(`stroke ${i + 1} is too small to read`); continue; }
    shapes.push({ ...s, words: shapeWords(s) });
  }
  // Shapes drawn alike are alike (FITTED): a near-square among circles of about its size is another circle,
  // and a circle among near-squares another square (small wobbly strokes are the ones that get mixed up).
  for (let i = 0; i < shapes.length; i++) {
    const s = shapes[i]!;
    const size = (x: DrawnShape) => (x.kind === "circle" ? 2 * x.radius : x.kind === "rectangle" ? (x.width + x.height) / 2 : 0);
    const nearSquare = (x: DrawnShape) => x.kind === "rectangle" && Math.max(x.width, x.height) / Math.min(x.width, x.height) < 1.15;
    const peers = shapes.filter((x, j) => j !== i && (x.kind === "circle" || nearSquare(x)) && Math.abs(size(x) - size(s)) < 0.2 * size(s));
    if (peers.length < 2) continue;
    const circles = peers.filter((x) => x.kind === "circle").length;
    if (nearSquare(s) && circles > peers.length / 2) {
      const c = fitCircle(s.points);
      shapes[i] = { kind: "circle", center: c.center, radius: c.radius, stroke: s.stroke, points: s.points, words: "" };
      shapes[i]!.words = `${shapeWords(shapes[i]!)} (like the others)`;
    } else if (s.kind === "circle" && circles < peers.length / 2) {
      const r = fitRectangle(s.points);
      shapes[i] = { kind: "rectangle", center: r.center, width: r.width, height: r.height, angle: r.angle, stroke: s.stroke, points: s.points, words: "" };
      shapes[i]!.words = `${shapeWords(shapes[i]!)} (like the others)`;
    }
  }
  const closedShapes = shapes.filter(isClosedShape);
  // What couldn't be used, in one short note.
  const open = shapes.filter((x) => !isClosedShape(x));
  if (open.length) notes.push(`not used: ${open.map((x) => `stroke ${x.stroke + 1} (${x.words})`).join(", ")}, not a closed outline`);

  // Each arrow against the face's normal on screen: out of it, into it, or along it.
  const at3 = hit.point;
  const s0 = projectPoint(input.camera, input.size, at3), s1 = projectPoint(input.camera, input.size, add(at3, scale(n, 10)));
  const u = s0 && s1 ? { x: s1.x - s0.x, y: s1.y - s0.y } : { x: 0, y: 0 };
  const lu = Math.hypot(u.x, u.y);
  const alongOf = (a: ScreenArrow): "out" | "in" | "across" => {
    const v = { x: a.tip.x - a.tail.x, y: a.tip.y - a.tail.y };
    const lv = Math.hypot(v.x, v.y);
    const cos = lu > 1e-6 && lv > 1e-6 ? (u.x * v.x + u.y * v.y) / (lu * lv) : 0;
    return lu < 4 ? "across" : cos > 0.75 ? "out" : cos < -0.75 ? "in" : "across";
  };
  // Directions (Niulang D0097): an arrow along the face, and any double arrow. The feature's arrow is the first other one.
  const onPlane = (p: Px): Vec3 | undefined => {
    const r = ray(p), t = rayPlane(r, v3(plane.origin), n);
    return t !== undefined ? add(r.o, scale(r.d, t)) : undefined;
  };
  const directions: NonNullable<DrawAnswer["directions"]> = [];
  for (const a of arrows) {
    const al = alongOf(a);
    if (al !== "across" && !a.double) continue;
    const through = al !== "across";
    const p0 = onPlane(a.tail), p1 = onPlane(a.tip);
    const w = through ? (al === "out" ? n : scale(n, -1)) : p0 && p1 && len(sub(p1, p0)) > 1e-9 ? norm(sub(p1, p0)) : undefined;
    if (!w) continue;
    const world: Vec3 = [r3(w[0]), r3(w[1]), r3(w[2])];
    directions.push({ tail: a.tail, tip: a.tip, double: !!a.double, through, world, words: directionWords(world, !!a.double, through, faceName), strokes: a.strokes });
  }
  const featureArrows = arrows.filter((a) => !directions.some((d) => d.strokes === a.strokes));
  if (featureArrows.length > 1) notes.push(`${featureArrows.length} arrows out of or into the face: only the first is read (one feature per drawing for now)`);
  // The arrow answered: the feature's, else (as before) the first, read along the face.
  arrow = featureArrows[0] ?? arrows[0];
  if (lu < 4 && closedShapes.length && !featureArrows.length) notes.push(`you're looking straight at ${faceName}: turn the view so an arrow can point out of or into it`);

  let arrowOut: DrawAnswer["arrow"];
  let anchor2: P2 | undefined, anchor3: Vec3 | undefined;
  if (arrow) {
    const along = featureArrows.includes(arrow) ? alongOf(arrow) : "across";
    let depth = 0;
    if (along !== "across") {
      const a = along === "out" ? arrow.tail : arrow.tip, other = along === "out" ? arrow.tip : arrow.tail;
      const t = rayPlane(ray(a), v3(plane.origin), n);
      anchor3 = t !== undefined ? add(ray(a).o, scale(ray(a).d, t)) : at3;
      anchor2 = planeCoords(plane, anchor3);
      const c = closestOnLine(ray(other), anchor3, n);
      depth = Math.abs(c.s);
    } else if (closedShapes.length) notes.push("no arrow out of or into the face for the shapes (an arrow along it is a direction)");
    arrowOut = { tail: arrow.tail, tip: arrow.tip, along, depth: r3(depth), ...(arrow.double ? { double: true } : {}) };
  }
  const thickness = (() => {
    const c = closedShapes[0];
    const p3 = c ? planePoint(plane, c.kind === "circle" || c.kind === "rectangle" ? c.center : centroid(outlineOf(c))) : anchor3 ?? hit.point;
    return thicknessAt(p3);
  })();
  const faceInfo: DrawAnswer["face"] = { body: body.id, index: hit.face, ...(ref ? { ref } : {}), plane, name: faceName, ...(thickness !== undefined ? { thickness: r3(thickness) } : {}) };

  const readings: DrawReading[] = [];
  const ok = (r: Omit<DrawReading, "rank">) => readings.push({ ...r, rank: readings.length + 1 });
  const inProfile = anchor2 && closedShapes.some((s) => inside(anchor2!, outlineOf(s)) || (s.kind === "circle" && d2(anchor2!, s.center) < s.radius * 1.2));

  /** The readings for one interpretation of the shapes: pad by the arrow (rounded, as drawn), or pocket (through or blind). */
  const forShapes = (set: DrawnShape[], other?: string): { list: Omit<DrawReading, "rank">[]; sketch?: SketchDraft } => {
    const snapped = set.length ? snapShapes(set, outline) : undefined;
    const sketch: SketchDraft | undefined = snapped && snapped.elements.length ? { title: "Drawn sketch", plane, ...(ref ? { support: { kind: "face" as const, ref: ref.id } } : {}), elements: snapped.elements, constraints: snapped.constraints } : undefined;
    if (!sketch || !arrowOut || arrowOut.along === "across") return { list: [], ...(sketch ? { sketch } : {}) };
    const checks: DrawReading["checks"] = [];
    const pts = set.flatMap((s) => s.points);
    const fit = strokeFit(pts, sketch.elements as SketchElement[]);
    const size = Math.max(...set.map((s) => diag(outlineOf(s))), 1e-6);
    const fitScore = Math.max(0, 1 - fit.rms / (0.25 * size));
    checks.push({ name: "matches strokes", ok: fit.rms < 0.2 * size, text: `strokes within ${fmt(fit.rms)} mm RMS (worst ${fmt(fit.worst)}) of the sketch` });
    try {
      const sk = parseSketch({ id: "drawn", ...sketch });
      const prof = profileOf(sk);
      checks.push({ name: "closed profile", ok: true, text: `${prof.regions.length} region${prof.regions.length === 1 ? "" : "s"}, ${fmt(prof.area)} mm²` });
      try {
        const sol = solveSketch(sk).report;
        checks.push({ name: "constraints", ok: sol.status !== "over" && sol.status !== "failed", text: sol.text });
      } catch (e) { checks.push({ name: "constraints", ok: false, text: (e as Error).message }); }
    } catch (e) { checks.push({ name: "closed profile", ok: false, text: (e as Error).message }); }
    const values0 = snapped!.values;
    const shapeTitle = set.length === 1 ? set[0]!.kind === "circle" ? `⌀${fmt(values0[0]!.value)} circle` : set[0]!.kind === "rectangle" ? `${fmt(values0[0]!.value)} × ${fmt(values0[1]!.value)} mm rectangle` : "outline" : `${set.length} shapes`;
    const why = `${snapped!.words.length ? `; ${snapped!.words.join("; ")}` : ""}${other ? `; ${other}` : ""}`;
    const d = arrowOut.depth, D = snapNice(d);
    const dirCheck = { name: "arrow", ok: !!inProfile, text: inProfile ? `starts in the drawn shape, ${arrowOut.along === "in" ? "into" : "out of"} ${faceName}` : `doesn't start in a drawn shape: read as acting on all of them` };
    const lengthValue = (value: number, w: string): DrawValue => ({ name: "length", label: "Length", value, unit: "mm", inferred: true, drawn: r3(d), why: w });
    const round = set.every((s) => s.kind === "circle");
    const list: Omit<DrawReading, "rank">[] = [];
    if (arrowOut.along === "out") {
      for (const [L, w] of [[D, `arrow ${fmt(d)} mm, rounded`], [Math.max(0.1, Math.round(d * 10) / 10), `arrow ${fmt(d)} mm as drawn`]] as const) {
        if (list.some((r) => (r.feature as { length?: number }).length === L)) continue;
        list.push({ op: "pad", title: `Pad ${shapeTitle} ${fmt(L)} mm out of ${faceName}`, feature: { feature: "pad", title: round ? (set.length > 1 ? "Bosses" : "Round boss") : "Boss", sketch, length: L }, values: [...values0, lengthValue(L, w)], inferred: ["length", ...values0.map((x) => x.name)], reason: `Drawn on ${faceName}; the arrow points out of it, so a pad (FreeCAD's Pad) by the arrow's length${why}.`, checks: [...checks, dirCheck], score: fitScore * (L === D ? 1 : 0.9) });
      }
    } else {
      const T = thickness;
      const through = T !== undefined && d >= 0.6 * T;
      const blind = T !== undefined ? Math.min(D, Number(T.toFixed(3))) : D;
      const thr: Omit<DrawReading, "rank"> = { op: "pocket", title: `Pocket ${shapeTitle} through ${faceName}${T !== undefined ? ` (${fmt(T)} mm thick there)` : ""}`, feature: { feature: "pocket", title: round ? "Hole" : "Cut-out", sketch, type: "through-all" }, values: [...values0], inferred: ["type", ...values0.map((x) => x.name)], reason: `Drawn on ${faceName}; the arrow points into it${T !== undefined ? ` ${fmt(d)} mm, about the part's ${fmt(T)} mm there` : ""}, so a pocket through all (FreeCAD's Pocket, Through all)${why}.`, checks: [...checks, dirCheck], score: fitScore * (through ? 1 : 0.6) };
      const bl: Omit<DrawReading, "rank"> = { op: "pocket", title: `Pocket ${shapeTitle} ${fmt(blind)} mm into ${faceName}`, feature: { feature: "pocket", title: "Pocket", sketch, type: "length", length: blind }, values: [...values0, lengthValue(blind, `arrow ${fmt(d)} mm, rounded`)], inferred: ["length", ...values0.map((x) => x.name)], reason: `Drawn on ${faceName}; the arrow points into it, so a pocket by the arrow's length${why}.`, checks: [...checks, dirCheck], score: fitScore * (through ? 0.7 : 1) };
      list.push(...(through ? [thr, bl] : [bl, thr]));
    }
    return { list, sketch };
  };
  const main = forShapes(closedShapes);
  const sketch = main.sketch;
  // The other reading of a shape that could be either (a wobbly circle or a rounded square): second, as Tab's first stop.
  const altSet = closedShapes.map((s) => s.alt ?? s);
  const alt = altSet.some((s, i) => s !== closedShapes[i]) ? forShapes(altSet, `read as ${altSet.filter((s, i) => s !== closedShapes[i]).map((s) => (s.kind === "circle" ? "a circle" : "a square")).join(", ")} instead (the strokes could be either)`).list : [];
  for (const r of [main.list[0], alt[0], main.list[1], alt[1]]) if (r && readings.length < 3) ok(r);
  if (arrowOut && arrowOut.along !== "across" && sketch) {
    // (readings made above)
  } else if (arrowOut && arrowOut.along !== "across" && !sketch) {
    // A bare face: push or pull it (a direct edit, item 15; Niulang D0051 by niulang-direct).
    const d = arrowOut.depth, D = snapNice(d) * (arrowOut.along === "out" ? 1 : -1);
    ok({ op: "push-pull", title: `${D > 0 ? "Pull" : "Push"} ${faceName} ${fmt(Math.abs(D))} mm ${D > 0 ? "out" : "in"}`, feature: { feature: "direct", title: `${D > 0 ? "Pull" : "Push"} ${faceName}`, op: "push-pull", faces: ref ? [ref.id] : [], params: { distance: D } }, face: { body: body.id, index: hit.face, ...(ref ? { ref: ref.id } : {}) }, values: [{ name: "distance", label: "Distance", value: D, unit: "mm", inferred: true, drawn: r3(d), why: `arrow ${fmt(d)} mm, rounded; + out, − in` }], inferred: ["distance"], reason: `The arrow is on ${faceName} with nothing drawn around it, so the face itself moves along its normal (a direct push/pull, D0051)${ref ? "" : "; the face gets a named ref first"}.`, checks: [{ name: "arrow", ok: true, text: `${arrowOut.along} of ${faceName}, ${fmt(d)} mm` }], score: 1 });
  }
  if (!arrow && closedShapes.length) notes.push("no arrow yet: draw an arrow out of the shape (pad) or into it (pocket)");

  const text = [
    betweenText,
    `Drawn on ${faceName} (${body.id}${thickness !== undefined ? `, ${fmt(thickness)} mm thick there` : ""}).`,
    shapes.length ? `Shapes: ${shapes.map((s) => s.words).join("; ")}.` : "No shapes.",
    featureArrows.length && arrowOut ? `Arrow: ${arrowOut.along === "in" ? "into" : "out of"} the face, ${fmt(arrowOut.depth)} mm.` : directions.length ? "" : "No arrow.",
    ...directions.map((d) => `Direction: ${d.words}.`),
    ...readings.map((r) => `Reading ${r.rank}: ${r.title} (inferred: ${r.values.filter((v) => v.inferred).map((v) => `${v.label} ${fmt(v.value)} ${v.unit}`).join(", ") || "nothing"}). ${r.checks.map((c) => `${c.ok ? "✓" : "✗"} ${c.name}: ${c.text}`).join("; ")}`),
    ...notes.map((x) => `Note: ${x}.`),
  ].filter(Boolean).join("\n");
  return { ...(between ? { between } : {}), face: faceInfo, shapes, ...(arrowOut ? { arrow: arrowOut } : {}), ...(directions.length ? { directions } : {}), readings: readings.slice(0, 3), notes, text };
}

/**
 * Check an agent's candidate against the strokes (Zhinü D0134: code checks what a model proposes): its
 * sketch on the drawn face's plane, its profile near the strokes, its direction the arrow's, its distance
 * near the arrow's length (or through for a pocket as deep as the part). Nothing is built here; the
 * engine checks the solid when it is added (a proposal, D0033).
 */
export function checkCandidate(answer: DrawAnswer, candidate: FeatureDraft): { ok: boolean; score: number; checks: { name: string; ok: boolean; text: string }[] } {
  const checks: { name: string; ok: boolean; text: string }[] = [];
  const face = answer.face;
  if (!face) return { ok: false, score: 0, checks: [{ name: "face", ok: false, text: "the drawing isn't on a face" }] };
  if (candidate.feature === "direct") {
    const okDir = answer.arrow?.along !== "across" && !!answer.arrow;
    const dist = Number((candidate.params as { distance?: number } | undefined)?.distance ?? NaN);
    const want = answer.arrow ? answer.arrow.depth * (answer.arrow.along === "in" ? -1 : 1) : NaN;
    checks.push({ name: "arrow", ok: okDir && Math.sign(dist) === Math.sign(want), text: okDir ? `the arrow goes ${answer.arrow!.along} ${fmt(answer.arrow!.depth)} mm; the candidate moves the face ${fmt(dist)} mm` : "no arrow out of or into the face" });
    checks.push({ name: "distance", ok: Number.isFinite(dist) && Math.abs(dist) <= 2 * Math.abs(want) + 0.5 && Math.abs(dist) >= 0.5 * Math.abs(want) - 0.5, text: `${fmt(dist)} mm against the arrow's ${fmt(want)}` });
    const ok = checks.every((c) => c.ok);
    return { ok, score: ok ? 1 : 0.3, checks };
  }
  if (candidate.feature !== "pad" && candidate.feature !== "pocket") return { ok: false, score: 0, checks: [{ name: "feature", ok: false, text: `a drawing makes a pad, a pocket or a push/pull, not a ${candidate.feature}` }] };
  const sk = typeof candidate.sketch === "string" ? undefined : candidate.sketch;
  if (!sk) return { ok: false, score: 0, checks: [{ name: "sketch", ok: false, text: "give the sketch inline to check it against the strokes" }] };
  const pl = { origin: v3(sk.plane?.origin ?? [0, 0, 0]), normal: v3(sk.plane?.normal ?? [0, 0, 1]), xDir: v3(sk.plane?.xDir ?? [1, 0, 0]) };
  const fp = face.plane;
  const onPlane = Math.abs(dot(norm(pl.normal), v3(fp.normal))) > 0.999 && Math.abs(dot(sub(pl.origin, v3(fp.origin)), v3(fp.normal))) < 0.01;
  checks.push({ name: "on the face", ok: onPlane, text: onPlane ? `on ${face.name}'s plane` : `not on ${face.name}'s plane (normal ${pl.normal.map(fmt).join(", ")})` });
  // Strokes into the candidate's own plane frame.
  const closed = answer.shapes.filter(isClosedShape);
  const pts = closed.flatMap((s) => s.points.map((p) => planeCoords(pl as SketchPlane, planePoint(fp, p))));
  let fitScore = 0;
  try {
    const sketch = parseSketch({ id: "candidate", ...sk });
    profileOf(sketch);
    checks.push({ name: "closed profile", ok: true, text: "the candidate's profile is closed" });
    const fit = strokeFit(pts, sketch.elements);
    const size = Math.max(...closed.map((s) => diag(outlineOf(s))), 1e-6);
    fitScore = Math.max(0, 1 - fit.rms / (0.25 * size));
    checks.push({ name: "matches strokes", ok: fit.rms < 0.2 * size, text: `strokes within ${fmt(fit.rms)} mm RMS (worst ${fmt(fit.worst)}) of its profile` });
  } catch (e) {
    checks.push({ name: "closed profile", ok: false, text: (e as Error).message });
  }
  const a = answer.arrow;
  const wantOp = a?.along === "out" ? "pad" : a?.along === "in" ? "pocket" : undefined;
  checks.push({ name: "arrow", ok: !wantOp || wantOp === candidate.feature, text: wantOp ? `the arrow points ${a!.along}: a ${wantOp}` : "no arrow out of or into the face" });
  if (a && wantOp === candidate.feature) {
    const through = candidate.feature === "pocket" && candidate.type === "through-all";
    const L = candidate.length ?? 0;
    const okLen = through ? face.thickness === undefined || a.depth >= 0.4 * face.thickness : L >= 0.5 * a.depth - 0.5 && L <= 2 * a.depth + 0.5;
    checks.push({ name: "distance", ok: okLen, text: through ? `through (the arrow goes ${fmt(a.depth)} mm, the part is ${face.thickness !== undefined ? fmt(face.thickness) : "?"} mm there)` : `${fmt(L)} mm against the arrow's ${fmt(a.depth)}` });
  }
  const ok = checks.every((c) => c.ok);
  return { ok, score: ok ? fitScore : fitScore * 0.3, checks };
}
