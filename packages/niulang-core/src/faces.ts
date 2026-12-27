/**
 * B-rep faces of an imported STEP → face fingerprints, the geometry a named
 * reference stands for, and finding a reference's faces again after the STEP
 * changed (Niulang D0003, D0008, D0009). Portable (Zhinü D0019): it works on
 * the meshes occt-import-js returns, which the host (Node or browser) reads.
 *
 * **Face numbering** (the transient indices `ref.name` takes): meshes in the
 * order occt-import-js returns them, and within a mesh its `brep_faces` in
 * order; a mesh without `brep_faces` counts as one face. Same rule in the
 * viewer and the server, so a pick means the same face on both sides. Indices
 * are never stored (D0003): they become fingerprints at once.
 *
 * **Fitting** (FITTED, Niulang D0009): a face whose triangle normals all agree
 * is a plane; one whose normals are all perpendicular to one direction and
 * whose vertices lie on a circle around it is a cylinder; anything else is
 * "other" (kept with its area and centroid only). OpenCascade's triangulation
 * puts vertices exactly on the surface, so the fits are tight; the tolerances
 * below allow for STEP files from other tessellators.
 */
import type { FaceFingerprint, RefGeometry, Vec3 } from "./format.ts";
import { add, axisAngle, cross, dist, dot, len, norm, scale, sub } from "./geom.ts";

/** The parts of an occt-import-js mesh this module reads. */
export interface StepMesh {
  name?: string;
  attributes: { position: { array: ArrayLike<number> }; normal?: { array: ArrayLike<number> } };
  index: { array: ArrayLike<number> };
  /** `rim`, `fit`: a mesh body's face (Niulang 0242, @qixi/step mesh-regions.ts): its triangles on the outline come first, and it was fitted when it was found. */
  brep_faces?: { first: number; last: number; rim?: number; fit?: Omit<FaceFit, "index"> }[];
}

/** One B-rep face: which mesh and which triangles (inclusive range). */
export interface StepFace {
  index: number;
  mesh: number;
  first: number;
  last: number;
  rim?: number;
  fit?: Omit<FaceFit, "index">;
}

/** A fitted face: its fingerprint plus what geometry needs and fingerprints don't store. */
export interface FaceFit extends FaceFingerprint {
  index: number;
  /** Cylinder: a point on the axis (at the centroid's height along it); plane: the centroid. */
  axisPoint?: Vec3;
  /** Extent along the cylinder's axis (min, max of vertices projected on `axis` from `axisPoint`). */
  span?: [number, number];
  /** Cylinder: true when the material is outside it (a hole), false when inside (a shaft); from the outward normals. */
  hollow?: boolean;
  /** Bounding box of the face's vertices. */
  bbox: [Vec3, Vec3];
}

/** The faces of a STEP, numbered as described at the top. */
export function stepFaces(meshes: readonly StepMesh[]): StepFace[] {
  const out: StepFace[] = [];
  meshes.forEach((m, mi) => {
    const tris = m.index.array.length / 3;
    const faces: NonNullable<StepMesh["brep_faces"]> = m.brep_faces?.length ? m.brep_faces : [{ first: 0, last: tris - 1 }];
    for (const f of faces) out.push({ index: out.length, mesh: mi, first: f.first, last: f.last, ...(f.fit ? { rim: f.rim, fit: f.fit } : {}) });
  });
  return out;
}

const PLANE_DOT = 0.999; // all triangle normals within ~2.5° of the mean
const PERP_DOT = 0.05; // cylinder: normals within ~3° of perpendicular to the axis
const CIRCLE_TOL = (r: number) => 0.01 + 0.02 * r;

function vertex(pos: ArrayLike<number>, i: number): Vec3 {
  return [pos[3 * i]!, pos[3 * i + 1]!, pos[3 * i + 2]!];
}

/** Fit one face. */
export function fitFace(meshes: readonly StepMesh[], face: StepFace): FaceFit {
  const m = meshes[face.mesh]!;
  if (face.fit) return { index: face.index, ...face.fit };
  const pos = m.attributes.position.array, idx = m.index.array, nrm = m.attributes.normal?.array;
  let area = 0;
  let centroid: Vec3 = [0, 0, 0];
  let nsum: Vec3 = [0, 0, 0];
  let vnDot = 0;
  const triNormals: Vec3[] = [];
  const verts = new Map<number, Vec3>();
  for (let t = face.first; t <= face.last; t++) {
    const ia = idx[3 * t]!, ib = idx[3 * t + 1]!, ic = idx[3 * t + 2]!;
    const a = vertex(pos, ia), b = vertex(pos, ib), c = vertex(pos, ic);
    verts.set(ia, a).set(ib, b).set(ic, c);
    const n = cross(sub(b, a), sub(c, a));
    const ta = len(n) / 2;
    if (ta <= 0) continue;
    area += ta;
    centroid = add(centroid, scale(add(add(a, b), c), ta / 3));
    nsum = add(nsum, n);
    triNormals.push(norm(n));
    if (nrm) vnDot += dot(n, add(add(vertex(nrm, ia), vertex(nrm, ib)), vertex(nrm, ic)));
  }
  // Triangle winding gives the normal; vertex normals (when given) say which side is outside.
  const flip = nrm && vnDot < 0 ? -1 : 1;
  centroid = area > 0 ? scale(centroid, 1 / area) : centroid;
  const pts = [...verts.values()];
  const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of pts) for (let k = 0; k < 3; k++) {
    lo[k] = Math.min(lo[k]!, p[k]!);
    hi[k] = Math.max(hi[k]!, p[k]!);
  }
  const base = { index: face.index, area, centroid, bbox: [lo, hi] as [Vec3, Vec3] };
  if (!triNormals.length) return { ...base, surface: "other" };

  const mean = scale(norm(nsum), flip);
  if (len(nsum) > 0 && triNormals.every((n) => Math.abs(dot(n, mean)) >= PLANE_DOT)) {
    return { ...base, surface: "plane", normal: mean, axisPoint: centroid };
  }

  // Cylinder: the axis is perpendicular to every normal. Take the two most different normals.
  const n0 = triNormals[0]!;
  let best: Vec3 = [0, 0, 0];
  for (const n of triNormals) {
    const c = cross(n0, n);
    if (len(c) > len(best)) best = c;
  }
  if (len(best) < 1e-3) return { ...base, surface: "other" };
  const axis = canonical(norm(best));
  if (!triNormals.every((n) => Math.abs(dot(n, axis)) <= PERP_DOT)) return { ...base, surface: "other" };
  const u = norm(cross(axis, Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
  const v = cross(axis, u);
  const circle = fitCircle2(pts.map((p) => [dot(p, u), dot(p, v)] as [number, number]));
  if (!circle) return { ...base, surface: "other" };
  const [cx, cy, r] = circle;
  const tol = CIRCLE_TOL(r);
  if (!pts.every((p) => Math.abs(Math.hypot(dot(p, u) - cx, dot(p, v) - cy) - r) <= tol)) return { ...base, surface: "other" };
  const h = dot(centroid, axis);
  const axisPoint = add(add(scale(u, cx), scale(v, cy)), scale(axis, h));
  // A loop, not Math.min(...along): a face of a big STEP can have more vertices than a call takes arguments.
  let s0 = Infinity, s1 = -Infinity;
  for (const p of pts) { const t = dot(sub(p, axisPoint), axis); if (t < s0) s0 = t; if (t > s1) s1 = t; }
  // Outward normals point to the axis on a hole's wall, away from it on a shaft's. Without vertex normals the winding says it.
  let out = 0;
  for (let t = face.first; t <= face.last; t++) {
    const a = vertex(pos, idx[3 * t]!), b = vertex(pos, idx[3 * t + 1]!), c = vertex(pos, idx[3 * t + 2]!);
    out += flip * dot(cross(sub(b, a), sub(c, a)), sub(scale(add(add(a, b), c), 1 / 3), axisPoint));
  }
  return { ...base, surface: "cylinder", axis, radius: r, axisPoint, span: [s0, s1], hollow: out < 0 };
}

/** An axis has no sense; store it pointing the same way every time (largest component positive). */
function canonical(a: Vec3): Vec3 {
  let k = 0;
  for (let i = 1; i < 3; i++) if (Math.abs(a[i]!) > Math.abs(a[k]!) + 1e-9) k = i;
  const out = a[k]! < 0 ? scale(a, -1) : a;
  return out.map((x) => x + 0) as unknown as Vec3; // no -0
}

/** Least-squares circle through 2D points (Kåsa's algebraic fit): [cx, cy, r], or undefined if degenerate. */
/** Least-squares circle through 2D points (Kåsa), [cx, cy, r]; exported for measure.ts (draw.ts has its own fitCircle). */
export function fitCircle2(p: [number, number][]): [number, number, number] | undefined {
  if (p.length < 3) return undefined;
  // Centre the points first for conditioning.
  const mx = p.reduce((s, q) => s + q[0], 0) / p.length, my = p.reduce((s, q) => s + q[1], 0) / p.length;
  let suu = 0, svv = 0, suv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
  for (const [x, y] of p) {
    const a = x - mx, b = y - my;
    suu += a * a; svv += b * b; suv += a * b;
    suuu += a * a * a; svvv += b * b * b; suvv += a * b * b; svuu += b * a * a;
  }
  const det = suu * svv - suv * suv;
  if (Math.abs(det) < 1e-12) return undefined;
  const r1 = (suuu + suvv) / 2, r2 = (svvv + svuu) / 2;
  const uc = (r1 * svv - r2 * suv) / det, vc = (r2 * suu - r1 * suv) / det;
  const r = Math.sqrt(uc * uc + vc * vc + (suu + svv) / p.length);
  return [uc + mx, vc + my, r];
}

/** Every face of a STEP, fitted. */
export function fitFaces(meshes: readonly StepMesh[]): FaceFit[] {
  return stepFaces(meshes).map((f) => fitFace(meshes, f));
}

/** What is stored: the fingerprint without the transient index and helpers. */
export function fingerprintOf(f: FaceFit): FaceFingerprint {
  const round = (v: Vec3): Vec3 => v.map((x) => Number(x.toFixed(4))) as unknown as Vec3;
  return {
    surface: f.surface,
    area: Number(f.area.toFixed(4)),
    centroid: round(f.centroid),
    ...(f.normal ? { normal: round(f.normal) } : {}),
    ...(f.axis ? { axis: round(f.axis) } : {}),
    ...(f.radius !== undefined ? { radius: Number(f.radius.toFixed(4)) } : {}),
    ...(f.fit ? { fit: { max: Number(f.fit.max.toPrecision(3)), rms: Number(f.fit.rms.toPrecision(3)), triangles: f.fit.triangles, ...(f.fit.rough ? { rough: true as const } : {}) } } : {}),
  };
}

/**
 * The geometry picked faces stand for: cylinders on one axis → that axis
 * (origin at its end furthest along the axis, the top of a standoff whose
 * axis points up); parallel planes → a plane (the centroid of the largest);
 * anything else → the faces themselves. FITTED (Niulang D0009).
 */
export function geometryOf(faces: readonly FaceFit[]): RefGeometry {
  const cyl = faces.filter((f) => f.surface === "cylinder");
  if (cyl.length) {
    const c0 = cyl.reduce((a, b) => (b.area > a.area ? b : a));
    const sameAxis = cyl.every((c) => axisAngle(c.axis!, c0.axis!) < 1 && distToAxis(c.axisPoint!, c0.axisPoint!, c0.axis!) < 0.05);
    if (sameAxis) {
      const top = Math.max(...cyl.map((c) => dot(sub(c.axisPoint!, c0.axisPoint!), c0.axis!) + c.span![1]));
      return { type: "axis", origin: round3(add(c0.axisPoint!, scale(c0.axis!, top))), dir: round3(c0.axis!), radius: Number(c0.radius!.toFixed(4)) };
    }
  }
  const planes = faces.filter((f) => f.surface === "plane");
  if (planes.length && planes.length === faces.length) {
    const p0 = planes.reduce((a, b) => (b.area > a.area ? b : a));
    if (planes.every((p) => dot(p.normal!, p0.normal!) > 0.999)) return { type: "plane", origin: round3(p0.centroid), normal: round3(p0.normal!) };
  }
  if (faces.length === 1) return { type: "point", at: round3(faces[0]!.centroid) };
  return { type: "faces" };
}

const round3 = (v: Vec3): Vec3 => v.map((x) => { const r = Number(x.toFixed(4)); return Object.is(r, -0) ? 0 : r; }) as unknown as Vec3;

function distToAxis(p: Vec3, o: Vec3, d: Vec3): number {
  const w = sub(p, o);
  return len(sub(w, scale(d, dot(w, d))));
}

/** How alike a stored fingerprint and a current face are: 0 is identical; Infinity means not the same face. */
export function faceDistance(a: FaceFingerprint, b: FaceFingerprint): number {
  if (a.surface !== b.surface) return Infinity;
  const size = Math.sqrt(Math.max(a.area, b.area, 1e-6));
  const moved = dist(a.centroid, b.centroid);
  const areaChange = Math.abs(a.area - b.area) / Math.max(a.area, b.area, 1e-9);
  if (moved > Math.max(MATCH_MOVE_MM, size)) return Infinity;
  if (areaChange > MATCH_AREA) return Infinity;
  let turn = 0;
  if (a.surface === "plane") {
    if (dot(a.normal!, b.normal!) < Math.cos((MATCH_TURN_DEG * Math.PI) / 180)) return Infinity;
    turn = axisAngle(a.normal!, b.normal!);
  } else if (a.surface === "cylinder") {
    turn = axisAngle(a.axis!, b.axis!);
    if (turn > MATCH_TURN_DEG) return Infinity;
    const dr = Math.abs(a.radius! - b.radius!) / Math.max(a.radius!, b.radius!);
    if (dr > MATCH_RADIUS) return Infinity;
    turn += dr * 100;
  }
  return moved / size + areaChange + turn / 10;
}

/**
 * Picked faces of a body after its shape changed (Qixi Q0105): face numbers are of one shape only, so each picked face
 * is looked for in the new one by its place and form. Undefined when one of them isn't surely there: gone, or as near
 * to a face that was beside it (a hole taken out next to a hole of the same size), or two are as near.
 */
export function followFaces(before: readonly FaceFit[], after: readonly FaceFit[], picked: readonly number[]): number[] | undefined {
  const out: number[] = [];
  for (const i of picked) {
    const was = before[i];
    if (!was) return undefined;
    let best: { f: FaceFit; d: number } | undefined, second = Infinity;
    for (const f of after) {
      const d = faceDistance(was, f);
      if (d === Infinity) continue;
      if (!best || d < best.d) { second = best?.d ?? Infinity; best = { f, d }; } else if (d < second) second = d;
    }
    if (!best || second - best.d < 1e-6 || out.includes(best.f.index)) return undefined;
    const { f, d } = best;
    if (before.some((b) => b.index !== i && faceDistance(b, f) <= d)) return undefined;
    out.push(f.index);
  }
  return out;
}

/** FITTED (Niulang D0009): how far a face may change and still be "the same face". */
export const MATCH_MOVE_MM = 5;
export const MATCH_AREA = 0.25;
export const MATCH_TURN_DEG = 5;
export const MATCH_RADIUS = 0.1;

/**
 * Find a reference's faces again in a (possibly changed) STEP: for each stored
 * fingerprint the closest face that's still alike, each face used once.
 * Returns the current faces, or undefined when any fingerprint has no match
 * (the ref is then `lost`: it keeps its id and name and says so).
 */
export function matchFaces(stored: readonly FaceFingerprint[], current: readonly FaceFit[]): FaceFit[] | undefined {
  if (!stored.length) return undefined;
  const used = new Set<number>();
  const out: FaceFit[] = [];
  // Best pairs first, so one ambiguous fingerprint doesn't steal another's face.
  const pairs: { s: number; f: FaceFit; d: number }[] = [];
  stored.forEach((s, si) => {
    for (const f of current) {
      const d = faceDistance(s, f);
      if (d < Infinity) pairs.push({ s: si, f, d });
    }
  });
  pairs.sort((a, b) => a.d - b.d);
  const got = new Map<number, FaceFit>();
  for (const p of pairs) {
    if (got.has(p.s) || used.has(p.f.index)) continue;
    got.set(p.s, p.f);
    used.add(p.f.index);
  }
  for (let i = 0; i < stored.length; i++) {
    const f = got.get(i);
    if (!f) return undefined;
    out.push(f);
  }
  return out;
}
