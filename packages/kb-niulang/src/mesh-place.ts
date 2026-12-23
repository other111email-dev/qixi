/**
 * A mesh body placed whole (moved, turned, scaled, mirrored; Niulang 0249): the placing as 12 numbers, and the faces known on it
 * taken along, so that they are found again where they went. The built OBJ says in a comment how it lies against the file it came from.
 */
import type { FaceFingerprint, FaceFit, Mesh, StepMesh, Vec3 } from "@niulang/core";

/** The x, y and z axes' images, then the move (mm): column by column. */
export type Placing = readonly number[];
export const IDENTITY: Placing = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => { const l = Math.hypot(...a); return a.map((x) => x / l) as Vec3; };

const turnOnly = (m: Placing, p: Vec3): Vec3 => [0, 1, 2].map((k) => p[0] * m[k]! + p[1] * m[3 + k]! + p[2] * m[6 + k]!) as Vec3;
export const apply = (m: Placing, p: Vec3): Vec3 => turnOnly(m, p).map((x, k) => x + m[9 + k]!) as Vec3;
/** How many times larger. */
const sizeOf = (m: Placing) => Math.hypot(m[0]!, m[1]!, m[2]!);
const dirOf = (m: Placing, d: Vec3): Vec3 => unit(turnOnly(m, d));

/** First `a`, then `b`. */
export const composed = (a: Placing, b: Placing): Placing => [...[0, 3, 6].flatMap((c) => turnOnly(b, [a[c]!, a[c + 1]!, a[c + 2]!])), ...apply(b, [a[9]!, a[10]!, a[11]!])];
/** Every placing here is a turn, a mirroring and one factor, so the way back is the turned-round one over the factor's square. */
export function inverse(m: Placing): Placing {
  if (isIdentity(m)) return IDENTITY;
  const s2 = sizeOf(m) ** 2, r = [0, 1, 2].flatMap((c) => [0, 1, 2].map((k) => m[3 * k + c]! / s2)), t = turnOnly([...r, 0, 0, 0], [m[9]!, m[10]!, m[11]!]);
  return [...r, -t[0], -t[1], -t[2]];
}
export const isIdentity = (m: Placing): boolean => m.every((x, i) => Math.abs(x - IDENTITY[i]!) < (i < 9 ? 1e-12 : 1e-9));

/** Placings from numbers, and what they do to a direction, a box and a size. */
export const faceAt = {
  move: (by: Vec3): Placing => [1, 0, 0, 0, 1, 0, 0, 0, 1, ...by],
  scale: (f: number, o: Vec3): Placing => [f, 0, 0, 0, f, 0, 0, 0, f, ...o.map((x) => x * (1 - f))],
  mirror(o: Vec3, normal: Vec3): Placing {
    const n = unit(normal), d = 2 * dot(o, n);
    return [...[0, 1, 2].flatMap((c) => [0, 1, 2].map((k) => (c === k ? 1 : 0) - 2 * n[c]! * n[k]!)), d * n[0], d * n[1], d * n[2]];
  },
  turn(o: Vec3, axis: Vec3, degrees: number): Placing {
    const u = unit(axis), a = (degrees * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
    const r = ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[]).flatMap((e) => { const x = cross(u, e), k = dot(u, e) * (1 - c); return [0, 1, 2].map((i) => e[i]! * c + x[i]! * s + u[i]! * k); });
    const t = turnOnly([...r, 0, 0, 0], o);
    return [...r, o[0] - t[0], o[1] - t[1], o[2] - t[2]];
  },
  /** The line two planes meet in. */
  line(a: { origin: Vec3; normal: Vec3 }, b: { origin: Vec3; normal: Vec3 }): { origin: Vec3; dir: Vec3 } | undefined {
    const d = cross(a.normal, b.normal), l2 = dot(d, d);
    if (l2 < 1e-9) return undefined;
    const p = cross(b.normal, d), q = cross(d, a.normal), x = dot(a.origin, a.normal) / l2, y = dot(b.origin, b.normal) / l2;
    return { origin: [0, 1, 2].map((k) => p[k]! * x + q[k]! * y) as Vec3, dir: unit(d) };
  },
  dir: dirOf,
  size: sizeOf,
  box(m: Placing, b: readonly [Vec3, Vec3]): [Vec3, Vec3] {
    const c = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => apply(m, [b[i & 1]![0], b[(i >> 1) & 1]![1], b[(i >> 2) & 1]![2]]));
    return [[0, 1, 2].map((k) => Math.min(...c.map((p) => p[k]!))) as Vec3, [0, 1, 2].map((k) => Math.max(...c.map((p) => p[k]!))) as Vec3];
  },
  /** A flat square of two triangles, `half` each way about a point, looking along `n`. */
  sheet(o: Vec3, n: Vec3, half: number): Mesh {
    const u = unit(cross(n, Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])), v = cross(n, u);
    const at = (a: number, b: number) => [0, 1, 2].map((k) => o[k]! + half * (a * u[k]! + b * v[k]!));
    return { position: [...at(-1, -1), ...at(1, -1), ...at(1, 1), ...at(-1, 1)], index: [0, 1, 2, 0, 2, 3], faces: [{ first: 0, last: 1 }] };
  },
};

export function placedPrint(f: FaceFingerprint, m: Placing): FaceFingerprint {
  const s = sizeOf(m);
  return {
    ...f, area: f.area * s * s, centroid: apply(m, f.centroid), ...(f.normal ? { normal: dirOf(m, f.normal) } : {}), ...(f.axis ? { axis: dirOf(m, f.axis) } : {}),
    ...(f.radius !== undefined ? { radius: f.radius * s } : {}), ...(f.fit ? { fit: { ...f.fit, max: f.fit.max * s, rms: f.fit.rms * s } } : {}),
  };
}
export function placedFace(f: FaceFit, m: Placing): FaceFit {
  if (isIdentity(m)) return f;
  const s = sizeOf(m);
  return { ...f, ...placedPrint(f, m), ...(f.axisPoint ? { axisPoint: apply(m, f.axisPoint) } : {}), ...(f.span ? { span: [f.span[0] * s, f.span[1] * s] as [number, number] } : {}), bbox: faceAt.box(m, f.bbox) };
}
/** A shape's triangles and faces placed (the triangles' way round is left: only where they lie is asked of them). */
export function placedShape<S extends { meshes: readonly StepMesh[]; fits: readonly FaceFit[] }>(s: S, m: Placing): { meshes: readonly StepMesh[]; fits: readonly FaceFit[] } {
  if (isIdentity(m)) return s;
  const meshes = s.meshes.map((x) => {
    const p = x.attributes.position.array, array = new Float64Array(p.length);
    for (let i = 0; i < p.length; i += 3) { const q = apply(m, [p[i]!, p[i + 1]!, p[i + 2]!]); array[i] = q[0]; array[i + 1] = q[1]; array[i + 2] = q[2]; }
    return { ...x, attributes: { ...x.attributes, position: { array } } } as StepMesh;
  });
  return { meshes, fits: s.fits.map((f) => placedFace(f, m)) };
}

/** The comment a built OBJ carries when it lies elsewhere than the file it came from; nothing when it doesn't. */
export const placedWords = (m: Placing): string => (isIdentity(m) ? "" : `# placed ${m.join(" ")}\n`);
export function placedOf(text: string): Placing | undefined {
  const m = /^# placed ([^\n]+)$/m.exec(text)?.[1]?.trim().split(/\s+/).map(Number);
  return m?.length === 12 && m.every(Number.isFinite) ? m : undefined;
}
