/**
 * A mesh body's features built (Niulang 0247): pads, pockets, holes and other bodies joined to or cut from the mesh that
 * was brought in. The exact engine makes each feature's own shape, that shape is cut into fine triangles, and Manifold
 * joins or cuts it with the mesh (@niulang/engine mesh-edit.ts). The result is an OBJ in millimetres in the view's
 * derived/, read again by the same reader as an import (Niulang 0242), so its flat and round faces are found again and
 * everything that works on an imported mesh works on it. The file that came in is only read.
 *
 * All of it runs in a thread of its own (mesh-build-worker.ts, Niulang 0253), as finding the faces again on a large mesh takes
 * seconds: what it needs from elsewhere (the engine, the file reader, the cutting) it asks for through `MeshHost`.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type BuildStep, checkDirect, type Engine, type FaceFingerprint, type FaceFit, type Feature, fingerprintOf, fitFaces, geometryOf, matchFaces, type Mesh, MeshBvh, type NamedFaces,
  type NamedRef, oneMesh, padExtent, parseSketch, planeFrame, profileOf, type Sketch, type StepMesh, stepFaces, type StepResult, type Vec3,
} from "@niulang/core";
import type { MeshAct, MeshEditAnswer, MeshEditOp, Triangles } from "@niulang/engine";
import { type MeshSource, meshSourceOf } from "@zhinu/server/mesh-source";
import { apply, composed, faceAt, IDENTITY, inverse, isIdentity, type Placing, placedFace, placedOf, placedPrint, placedShape, placedWords } from "./mesh-place.ts";
import { hashBytes, type ReadStep, trianglesOf } from "./step.ts";

/** What can be done to a mesh; everything else on one is refused in words. */
export const MESH_FEATURES: ReadonlySet<string> = new Set(["pad", "pocket", "hole", "boolean", "split"]); // and the direct edits of the whole body (Niulang 0249)
/**
 * FITTED: how finely a feature's own shape is cut into triangles: 0.005 mm off its true round at most, or 4e-5 of the
 * body's size when that is more (0.04 mm on a metre). Not finer: the reader takes a file's points as rounded to 1e-5 of its size (Niulang 0242),
 * and where neighbouring strips of a round face differ by little more than that it can't tell them from one flat, so the
 * hole is no longer found as round (seen: a 3 mm hole in 126 strips on a 40 mm plate). The angle is loose for the same reason.
 */
const fine = (size: number) => ({ linearDeflection: Math.max(0.005, 4e-5 * size), angularDeflection: 0.5 });
/** Named planes are kept to 0.0001 mm (`geometryOf`), so a sketch on a face is that near it. */
const KEPT = 1e-4;

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const along = (p: Vec3, d: Vec3, s: number): Vec3 => [p[0] + d[0] * s, p[1] + d[1] * s, p[2] + d[2] * s];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Why a feature can't be made on a mesh, in words; undefined when it can (before anything is written). */
export function meshRefusal(f: Record<string, unknown>, sketch?: Pick<Sketch, "external">): string | undefined {
  const what = String(f.feature);
  if (what === "pad" || what === "pocket") {
    if (f.type === "to-next" || f.type === "up-to-face") return `a ${what} on a mesh takes a length${what === "pocket" ? " or goes through all" : ""}: ending at a face needs an exact shape`;
    if (f.onto) return `a ${what} onto a curved face needs an exact shape`;
  }
  if (sketch?.external.some((x) => x.source.kind === "edge")) return "its sketch takes edges from a body: on a mesh it can't follow them. Draw them, or dimension to them, in the sketch itself";
  return undefined;
}

interface Tool { mesh: Mesh; fits: FaceFit[]; names: { ref: string; faces: number[] }[] }
interface Plane { origin: Vec3; normal: Vec3; fit: number; box: [Vec3, Vec3] }
type Box = [Vec3, Vec3];

/** What the build asks of the server: each has its own thread or process, queue and limits there. */
export interface MeshHost {
  engine: Engine;
  /** A mesh file's bytes read, its faces found. */
  readMesh(bytes: Uint8Array, source: MeshSource): Promise<ReadStep>;
  edit(base: Triangles, ops: MeshEditOp[]): Promise<Extract<MeshEditAnswer, { ok: true }>>;
}
/** Numbers in memory the threads share: handed on without a copy. */
const f64 = (a: ArrayLike<number>) => { const x = new Float64Array(new SharedArrayBuffer(8 * a.length)); x.set(a); return x; };
const u32 = (a: ArrayLike<number>) => { const x = new Uint32Array(new SharedArrayBuffer(4 * a.length)); x.set(a); return x; };
const head = (b: Uint8Array) => Buffer.from(b.buffer, b.byteOffset, Math.min(1000, b.byteLength)).toString("utf8");

const asStep = (m: Mesh): StepMesh[] => [{ attributes: { position: { array: m.position } }, index: { array: m.index }, brep_faces: m.faces }];
const boxOf = (p: ArrayLike<number>): Box => {
  const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i++) { const k = i % 3; if (p[i]! < lo[k]!) lo[k] = p[i]!; if (p[i]! > hi[k]!) hi[k] = p[i]!; }
  return [lo, hi];
};
const joinBox = (a: Box, b: Box): Box => [a[0].map((x, k) => Math.min(x, b[0][k]!)) as Vec3, a[1].map((x, k) => Math.max(x, b[1][k]!)) as Vec3];
const diagonal = (b: Box) => Math.hypot(...sub(b[1], b[0]));

/**
 * How much further a tool's cap goes when it lies on a face of the body: the two are never the same to the last digit (the
 * plane is fitted, the file's points are rounded), and without this a skin of nothing's thickness, or a gap, is left. `out`: the way
 * the cap faces. 0 when it lies on no such face. The amount is the face's own fit error, its tilt, and the rounding.
 */
function past(at: Vec3, out: Vec3, cut: boolean, planes: readonly Plane[], size: number): number {
  let most = 0;
  for (const p of planes) {
    const c = dot(p.normal, out) * (cut ? 1 : -1);
    if (c < 0.999999) continue;
    const off = Math.abs(dot(sub(at, p.origin), p.normal)), slack = 2 * p.fit + 1e-5 * size + KEPT + Math.sqrt(2 * Math.max(0, 1 - c)) * size;
    if (off <= slack) most = Math.max(most, off + slack);
  }
  return most;
}

/**
 * Every flat side of a tool that lies on a face of the body, looking the same way (a cut) or against it (a join), taken past it as `past` does
 * for caps: a pocket's side on the body's outer side, another body standing flush. Points move so that each other flat side they are on stays
 * where it is. Without it a skin under 0.0001 mm was left on a part lying askew.
 */
function flush(t: Tool, cut: boolean, planes: readonly Plane[], size: number): Tool {
  const by = new Map<number, number>();
  for (const f of t.fits) {
    if (f.surface !== "plane") continue;
    for (const p of planes) {
      const c = dot(p.normal, f.normal!) * (cut ? 1 : -1);
      if (c < 0.999999) continue;
      const slack = 2 * p.fit + 1e-5 * size + KEPT + Math.sqrt(2 * Math.max(0, 1 - c)) * size, beyond = dot(sub(f.centroid, p.origin), p.normal) * (cut ? 1 : -1);
      if (Math.abs(beyond) > slack || beyond >= 0.99 * slack) continue;
      if ([0, 1, 2].some((k) => f.bbox[0][k]! > p.box[1][k]! + slack || p.box[0][k]! > f.bbox[1][k]! + slack)) continue;
      by.set(f.index, Math.max(by.get(f.index) ?? 0, slack - beyond));
    }
  }
  if (!by.size) return t;
  const P = Array.from(t.mesh.position), I = t.mesh.index, key = (i: number) => [0, 1, 2].map((k) => Math.round(P[3 * i + k]! * 1e6)).join();
  const at = (i: number): Vec3 => [P[3 * i]!, P[3 * i + 1]!, P[3 * i + 2]!];
  const sides = new Map<string, Map<string, { n: Vec3; by: number }>>(); // per point, the flat sides that meet there
  for (const f of stepFaces(asStep(t.mesh))) for (let k = f.first; k <= f.last; k++) {
    const three = [I[3 * k]!, I[3 * k + 1]!, I[3 * k + 2]!] as const, fit = t.fits[f.index]!;
    let n = fit.normal as Vec3;
    if (fit.surface !== "plane") { const [a, b, c] = three.map(at) as [Vec3, Vec3, Vec3], x = cross(sub(b, a), sub(c, a)), l = Math.hypot(...x); if (!(l > 0)) continue; n = x.map((v) => v / l) as Vec3; }
    for (const i of three) { const id = key(i); let m = sides.get(id); if (!m) sides.set(id, (m = new Map())); m.set(fit.surface === "plane" ? `${f.index}` : `t${k}`, { n, by: by.get(f.index) ?? 0 }); }
  }
  const move = new Map<string, Vec3>();
  for (const [id, m] of sides) {
    const all = [...m.values()], most = all.reduce((a, b) => (b.by > a.by ? b : a));
    if (!most.by) continue;
    let d: Vec3 = [0, 0, 0];
    for (let r = 0; r < 200; r++) for (const s of all) d = along(d, s.n, s.by - dot(s.n, d));
    if (all.some((s) => s.by && dot(s.n, d) < 0.9 * s.by) || Math.hypot(...d) > 4 * most.by) d = along([0, 0, 0], most.n, most.by);
    move.set(id, d);
  }
  const ids = Array.from({ length: P.length / 3 }, (_, i) => key(i));
  const mesh = { ...t.mesh, position: P.map((x, i) => x + (move.get(ids[Math.floor(i / 3)]!)?.[i % 3] ?? 0)) };
  return { ...t, mesh, fits: fitFaces(asStep(mesh)) };
}

/** How far the box reaches from a plane, along `dir`. */
const reach = (b: Box, from: Vec3, dir: Vec3): number => Math.max(...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => dot(sub([b[i & 1]![0], b[(i >> 1) & 1]![1], b[(i >> 2) & 1]![2]], from), dir)));

/** The engine's shape of one step, in triangles, with the faces it names. */
async function shapeOf(e: Engine, step: BuildStep, by: string, size: number, rename: (ref: string) => string | undefined): Promise<Tool> {
  const r = await e.call("build", { steps: [step] }, { by, label: `the shape of ${step.id}` });
  try {
    const bad = r.steps.find((s) => s.status !== "ok");
    if (!r.shape || bad) throw new Error(bad?.error ?? "it has no shape");
    return await triangles(e, r.shape, by, size, r.names, rename);
  } finally {
    if (r.shape) await e.call("release", { shapes: [r.shape] }).catch(() => undefined);
  }
}

async function triangles(e: Engine, shape: string, by: string, size: number, names: readonly NamedFaces[] = [], rename: (ref: string) => string | undefined = (r) => r): Promise<Tool> {
  const mesh = await e.call("tessellate", { shape, ...fine(size) }, { by, label: "its triangles" });
  const fits = fitFaces(asStep(mesh));
  return { mesh, fits, names: names.flatMap((n) => { const ref = rename(n.ref), f = ref ? matchFaces(n.faces, fits) : undefined; return ref && f ? [{ ref, faces: f.map((x) => x.index) }] : []; }) };
}

/** A pad's or pocket's own shape: from cap to cap as one pad, each cap taken past a face it lies on. */
async function extruded(e: Engine, st: Extract<BuildStep, { op: "pad" | "pocket" }>, by: string, box: Box, planes: readonly Plane[]): Promise<Tool> {
  const why = meshRefusal({ ...st, feature: st.op }, st.sketch);
  if (why) throw new Error(why);
  const cut = st.op === "pocket", fr = planeFrame(st.sketch.plane), size = diagonal(box);
  const reversed = !!st.reversed !== cut; // a pocket goes against the sketch's normal
  const dir = (reversed ? fr.n.map((x) => -x) : fr.n) as Vec3, back = dir.map((x) => -x) as Vec3;
  const side = st.sideType ?? "one-side";
  let length = st.length, length2 = st.length2;
  if (st.type === "through-all") {
    const f = reach(box, fr.origin, dir), b = side === "one-side" ? 0 : reach(box, fr.origin, back);
    if (Math.max(f, b) <= 0) throw new Error("there is nothing of the body on that side of the sketch to cut");
    length = Math.max(f, 0) + size * 0.01 + 1;
    length2 = Math.max(b, 0) + size * 0.01 + 1;
    if (side === "symmetric") length = 2 * Math.max(length, length2);
  }
  let [a, b] = padExtent({ length, ...(length2 !== undefined ? { length2 } : {}), sideType: side });
  const leans = !!st.taper || !!st.taper2;
  // A lean both ways starts at the sketch, so it can't be made as one pad from a cap; its caps stay where they are.
  if (leans && side !== "one-side") return shapeOf(e, { id: st.id, op: "pad", sketch: st.sketch, length, ...(length2 !== undefined ? { length2 } : {}), sideType: side, reversed, ...(st.taper ? { taper: st.taper } : {}), ...(st.taper2 !== undefined ? { taper2: st.taper2 } : {}) }, by, size, (r) => r);
  a -= past(along(fr.origin, dir, a), back, cut, planes, size);
  b += past(along(fr.origin, dir, b), dir, cut, planes, size);
  const sketch = { ...st.sketch, plane: { ...st.sketch.plane, origin: along(fr.origin, dir, a) } };
  return shapeOf(e, { id: st.id, op: "pad", sketch, length: b - a, sideType: "one-side", reversed, ...(st.taper ? { taper: st.taper } : {}) }, by, size, (r) => r);
}

/** One shape per closed outline of the sketch: the engine makes one solid at a time, and each may stand anywhere on the body. */
async function outlines(e: Engine, st: Extract<BuildStep, { op: "pad" | "pocket" }>, by: string, box: Box, planes: readonly Plane[]): Promise<Tool[]> {
  const { regions } = profileOf(st.sketch);
  if (regions.length < 2) return [await extruded(e, st, by, box, planes)];
  const out: Tool[] = [];
  for (const r of regions) {
    const own = new Set([r.outer, ...r.holes].flatMap((l) => l.steps.map((s) => s.element)));
    out.push(await extruded(e, { ...st, sketch: { ...st.sketch, elements: st.sketch.elements.filter((x) => own.has(x.id)), constraints: [] } }, by, box, planes));
  }
  return out;
}

/** Holes: the profile turned about the first one's axis, then the same shape at each point. */
async function holes(e: Engine, st: Extract<BuildStep, { op: "hole" }>, by: string, box: Box, planes: readonly Plane[]): Promise<Tool[]> {
  if (!(st.diameter > 0)) throw new Error("Hole diameter too small");
  const l = Math.hypot(...st.dir), d = st.dir.map((x) => x / l) as Vec3, back = d.map((x) => -x) as Vec3, size = diagonal(box), p0 = st.at[0]!;
  const far = Math.max(...st.at.map((p) => reach(box, p, d)));
  if (far <= 0) throw new Error("there is nothing of the body on that side of the sketch to drill");
  const z0 = -Math.max(...st.at.map((p) => past(p, back, true, planes, size)));
  const end = st.depth === undefined ? far + size * 0.01 + 1 : st.depth + Math.max(...st.at.map((p) => past(along(p, d, st.depth!), d, true, planes, size)));
  const r = st.diameter / 2, pts: { at: [number, number]; id: string }[] = []; // each with the side that starts there
  pts.push({ at: [0, z0], id: "top" });
  const cb = st.counterbore, cs = st.countersink, h = cs ? (cs.diameter / 2 - r) / Math.tan(((cs.angle ?? 90) * Math.PI) / 360) : 0;
  if (cb && cb.diameter / 2 > r) {
    pts.push({ at: [cb.diameter / 2, z0], id: "cbore" });
    if (cb.depth < end) pts.push({ at: [cb.diameter / 2, cb.depth], id: "step" }, { at: [r, cb.depth], id: "wall" }, { at: [r, end], id: "floor" });
    else pts.push({ at: [cb.diameter / 2, cb.depth], id: "floor" });
  } else if (cs && h > 0 && h < end) {
    pts.push({ at: [cs.diameter / 2, z0], id: "rim" });
    if (z0 < 0) pts.push({ at: [cs.diameter / 2, 0], id: "cone" });
    pts.push({ at: [r, h], id: "wall" }, { at: [r, end], id: "floor" });
  } else pts.push({ at: [r, z0], id: "wall" }, { at: [r, end], id: "floor" });
  pts.push({ at: [0, pts.at(-1)!.at[1]], id: "axis" });
  const a0: Vec3 = Math.abs(d[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], u0 = along(a0, d, -dot(a0, d)), ul = Math.hypot(...u0), u = u0.map((x) => x / ul) as Vec3;
  const sketch = parseSketch({ id: `${st.id}-profile`, title: "Hole", plane: { origin: p0, normal: cross(u, d), xDir: u }, elements: pts.map((p, i) => ({ id: p.id, type: "line", from: p.at, to: pts[(i + 1) % pts.length]!.at })) });
  const one = await shapeOf(e, { id: st.id, op: "revolve", sketch, axis: { origin: p0, dir: d }, angle: 360, sideType: "one-side", reversed: false }, by, size, (ref) => (ref.endsWith("-side-wall") ? "wall" : ref.endsWith("-side-cbore") ? "cbore" : undefined));
  return st.at.map((p, k) => {
    const v = sub(p, p0), mesh = { ...one.mesh, position: Array.from(one.mesh.position, (x, i) => x + v[i % 3]!) };
    return { mesh, fits: k ? fitFaces(asStep(mesh)) : one.fits, names: one.names.map((n) => ({ ...n, ref: `ref-${st.id}-${k + 1}-${n.ref}` })) };
  });
}

// ── Faces found again ────────────────────────────────────────────────────

export interface Shape { meshes: readonly StepMesh[]; fits: readonly FaceFit[] }

/** A face's triangles, with their middles and areas. */
function facetsOf(s: Shape, face: number) {
  const f = stepFaces(s.meshes)[face]!, m = s.meshes[f.mesh]!, P = m.attributes.position.array, I = m.index.array;
  const index: number[] = [], mid: Vec3[] = [], area: number[] = [];
  const at = (i: number): Vec3 => [P[3 * i]!, P[3 * i + 1]!, P[3 * i + 2]!];
  for (let t = f.first; t <= f.last; t++) {
    const [a, b, c] = [at(I[3 * t]!), at(I[3 * t + 1]!), at(I[3 * t + 2]!)];
    index.push(I[3 * t]!, I[3 * t + 1]!, I[3 * t + 2]!);
    mid.push([0, 1, 2].map((k) => (a[k]! + b[k]! + c[k]!) / 3) as Vec3);
    area.push(Math.hypot(...cross(sub(b, a), sub(c, a))) / 2);
  }
  return { bvh: new MeshBvh({ position: index.flatMap((i) => at(i)), index: index.map((_, i) => i) }, true), mid, area, total: area.reduce((s, x) => s + x, 0) };
}
type Facets = ReturnType<typeof facetsOf>;

/** FITTED: how many triangles of each kind are asked. */
const ASKED = 1000;
/** The share of `a`'s area whose triangles' middles lie on `b`'s triangles, within `tol`. */
function lyingOn(a: Facets, b: Facets, tol: number): number {
  // A face of very many triangles: its largest, and every so-many-th of the rest standing for them all (asking each held the server's thread for seconds).
  const n = a.mid.length, all = n > 2 * ASKED ? Array.from(a.area.keys()).sort((x, y) => a.area[y]! - a.area[x]!) : undefined;
  if (all) {
    const rest = Array.from({ length: ASKED }, (_, k) => all[ASKED + Math.floor(((k + 0.5) * (n - ASKED)) / ASKED)]!), sum = (l: number[]) => l.reduce((s, i) => s + a.area[i]!, 0), top = all.slice(0, ASKED), of = sum(rest);
    const on = (l: number[]) => sum(l.filter((i) => liesOn(a.mid[i]!, b, tol)));
    return a.total > 0 ? (on(top) + (of > 0 ? (on(rest) / of) * (a.total - sum(top)) : 0)) / a.total : 0;
  }
  let hit = 0;
  a.mid.forEach((p, i) => { if (liesOn(p, b, tol)) hit += a.area[i]!; });
  return a.total > 0 ? hit / a.total : 0;
}
/** Whether a point lies on `b`'s triangles, within `tol`. */
function liesOn(p: Vec3, b: Facets, tol: number): boolean {
  for (const t of b.bvh.query({ min: p, max: p }, tol)) {
    const [x, y, z] = b.bvh.tri(t), n = cross(sub(y, x), sub(z, x)), l = Math.hypot(...n);
    if (!(l > 0) || Math.abs(dot(sub(p, x), n)) / l > tol) continue;
    // Inside its three sides, or no further out than `tol`.
    if ([[x, y], [y, z], [z, x]].every(([s, e]) => { const side = sub(e!, s!); return dot(cross(n, side), sub(p, s!)) / (l * Math.hypot(...side)) >= -tol; })) return true;
  }
  return false;
}

/** Whether two faces are on one plane, or one axis with one radius. `turn` -1: a cut's face looks the other way from its tool's. */
function sameSurface(a: FaceFit, b: FaceFit, turn: 1 | -1, tol: number): boolean {
  if (a.surface !== b.surface) return false;
  if (a.surface === "plane") {
    const c = dot(a.normal!, b.normal!) * turn, d = sub(b.centroid, a.centroid);
    return c > 0.99995 && Math.abs(dot(d, a.normal!)) <= tol + Math.sqrt(2 * Math.max(0, 1 - c)) * Math.hypot(...d);
  }
  if (a.surface === "cylinder") {
    if (Math.abs(dot(a.axis!, b.axis!)) < 0.9999 || !a.axisPoint || !b.axisPoint) return false;
    const d = sub(b.axisPoint, a.axisPoint), off = Math.hypot(...along(d, a.axis!, -dot(d, a.axis!)));
    return off <= tol + 0.01 * a.radius! && Math.abs(a.radius! - b.radius!) <= tol + 0.01 * a.radius!;
  }
  return true; // neither flat nor round: where it lies decides
}

/** FITTED: a face counts as the same one when at least this share of either lies on the other; less is a sliver along an edge. */
const SHARE = 0.02;
/** FITTED: of several such faces, one is a piece of the old face when at least this share of it lies there. */
const PIECE = 0.5;

/** The faces of `now` that lie on faces of `was`: same plane or axis, and the same place on it. */
function facesOn(was: Shape, faces: readonly number[], now: Shape, turn: 1 | -1, size: number, cache: Map<number, Facets>): FaceFit[] {
  const out = new Map<number, FaceFit>();
  for (const i of faces) {
    const a = was.fits[i]!, on: { b: FaceFit; piece: number; shared: number }[] = [];
    let mine: Facets | undefined;
    for (const b of now.fits) {
      const tol = 2 * ((a.fit?.max ?? 0) + (b.fit?.max ?? 0)) + 2e-5 * size + 2 * KEPT;
      if (out.has(b.index) || !sameSurface(a, b, turn, tol)) continue;
      if ([0, 1, 2].some((k) => a.bbox[0][k]! > b.bbox[1][k]! + tol || b.bbox[0][k]! > a.bbox[1][k]! + tol)) continue;
      // The very same face where it was looked for: no need to lay one over the other, which for a large one holds the server's thread.
      if (Math.abs(a.area - b.area) <= 1e-4 * a.area && [0, 1, 2].every((k) => Math.abs(a.centroid[k]! - b.centroid[k]!) <= tol && Math.abs(a.bbox[0][k]! - b.bbox[0][k]!) <= tol && Math.abs(a.bbox[1][k]! - b.bbox[1][k]!) <= tol) && a.surface !== "other") { on.push({ b, piece: 1, shared: a.area }); continue; }
      mine ??= facetsOf(was, i);
      let theirs = cache.get(b.index);
      if (!theirs) cache.set(b.index, (theirs = facetsOf(now, b.index)));
      const piece = lyingOn(theirs, mine, tol + fine(size).linearDeflection), kept = lyingOn(mine, theirs, tol + fine(size).linearDeflection);
      if (piece >= SHARE || kept >= SHARE) on.push({ b, piece, shared: Math.max(piece * theirs.total, kept * mine.total) });
    }
    // A face cut in pieces is all of them. One that is mostly somewhere else is its neighbour on the same plane, grown over
    // a bit of it (a slot between the two was moved): not this one's, unless it is all there is.
    const most = on.reduce((x, y) => (y.shared > x.shared ? y : x), on[0]!), own = on.filter((x) => x.piece >= PIECE);
    for (const x of on.length > 1 ? (own.length ? own : [most]) : on) out.set(x.b.index, x.b);
  }
  return [...out.values()].sort((x, y) => x.index - y.index);
}

/** The very face a fingerprint was taken from: not one like it (matchFaces alone allows 5 mm and a quarter of the area). */
function exactly(stored: readonly FaceFingerprint[], fits: readonly FaceFit[]): number[] | undefined {
  const f = matchFaces(stored, fits);
  return f?.every((x, i) => { const s = stored[i]!; return Math.hypot(...sub(x.centroid, s.centroid)) < 0.01 && Math.abs(x.area - s.area) <= 0.001 * s.area + 0.001; }) ? f.map((x) => x.index) : undefined;
}

// ── The build ────────────────────────────────────────────────────────────

/** A mesh as an OBJ in mm: every point once, so nothing has to be joined again. */
export function writeObj(position: ArrayLike<number>, index: ArrayLike<number>): string {
  const L = ["# Made by Niulang from an imported mesh and the features on it. Millimetres."];
  for (let i = 0; i < position.length; i += 3) L.push(`v ${+position[i]!.toPrecision(9)} ${+position[i + 1]!.toPrecision(9)} ${+position[i + 2]!.toPrecision(9)}`);
  for (let i = 0; i < index.length; i += 3) L.push(`f ${index[i]! + 1} ${index[i + 1]! + 1} ${index[i + 2]! + 1}`);
  return `${L.join("\n")}\n`;
}

export interface MeshBuildInput {
  by: string;
  plan: readonly { feature: Feature; skip?: StepResult["status"] | undefined }[];
  steps: readonly BuildStep[];
  /** The original's file (absolute); none when the body starts as a copy of another one, or as the other side of its split. */
  original?: string | undefined;
  /** A copy (Niulang 0249): the other body's named faces, as this body's refs. */
  copied?: readonly { ref: string; faces: FaceFingerprint[] }[] | undefined;
  /** The other side of another body's split: that body just before it (an OBJ in mm), and the split's plane there. */
  before?: { obj: Uint8Array; plane: { origin: Vec3; normal: Vec3 } } | undefined;
  /** A flat face whose plane at the end of these features is asked for (`asked`): another body's split goes by it. */
  ask?: string | undefined;
  /** Other bodies a join or cut takes: their file (absolute) and whether it is a mesh. */
  other(body: string): { file: string; mesh: boolean; title: string };
  /** The refs the body has now, with the feature that made each. */
  refs: readonly { ref: NamedRef; owner?: string | undefined }[];
  /** The last result's file (absolute), when there is one: refs named on it are found from there. */
  previous?: string | undefined;
  onProgress?(p: { fraction?: number; text?: string }): void;
}
export interface MeshBuildOutput {
  obj: Uint8Array;
  /** Of the OBJ's bytes. */
  hash: string;
  steps: StepResult[];
  names: NamedFaces[];
  unnamed: number;
  props: { volume: number; area: number; faces: number; bbox: Box };
  /** Where faces a person named lie on the file as it came: kept with it, as the whole body moves; `on:<ref>` the one a plane or axis was picked on (Niulang 0249). */
  pins: Record<string, FaceFingerprint[]>;
  asked?: { origin: Vec3; normal: Vec3 };
}

export async function buildMeshBody(o: MeshBuildInput, host: MeshHost): Promise<MeshBuildOutput> {
  const { engine, readMesh } = host, readFile = (file: string) => readMesh(new Uint8Array(readFileSync(file)), meshSourceOf(file)!);
  const first = o.plan[0]?.feature;
  // How the mesh this starts from lies already: another body's result, for a copy of it or the other side of its split.
  let base: ReadStep, from: Placing = IDENTITY;
  if (first?.feature === "imported" && first.mesh && o.original) base = await readMesh(new Uint8Array(readFileSync(o.original)), first.mesh as MeshSource);
  else if (first?.feature === "boolean" && first.operation === "join") {
    if (first.bodies.length !== 1) throw new Error("a mesh body starts as a copy of one body; join the others to it after");
    const b = o.other(first.bodies[0]!);
    if (!b.mesh) throw new Error(`${b.title} isn't a mesh`);
    if (!existsSync(b.file)) throw new Error(`${b.title} isn't built yet`);
    const bytes = new Uint8Array(readFileSync(b.file)); // once: it may be built again while it is read
    from = placedOf(head(bytes)) ?? IDENTITY;
    base = await readMesh(bytes, meshSourceOf(b.file)!);
  } else if (first?.feature === "split" && o.before) { from = placedOf(head(o.before.obj)) ?? IDENTITY; base = await readMesh(o.before.obj, { format: "obj", unit: "mm" }); }
  else throw new Error("a mesh body starts with the mesh it came as");
  const source = oneMesh(base.meshes);
  let box: Box = base.about!.bbox as Box;
  const planes: Plane[] = base.faces.flatMap((f) => (f.surface === "plane" ? [{ origin: f.centroid, normal: f.normal!, fit: f.fit?.max ?? 0, box: f.bbox }] : []));
  const results = new Map<string, StepResult>(o.before ? [] : [[first.id, { feature: first.id, status: "ok", volume: base.about!.volume ?? 0, faces: base.faces.length }]]);
  const ops: MeshEditOp[] = [], tools = new Map<string, Tool[]>();
  let failed = false;

  // Where faces lie as the body moves whole (Niulang 0249). `placings`: the moves done so far, each with the number of the edit it is.
  // The last result says how it was placed; without it the refs lie as this history places them.
  const size0 = diagonal(box), was: Shape = { meshes: base.meshes, fits: base.faces }, cache = new Map<number, Facets>(), pins: Record<string, FaceFingerprint[]> = {};
  const placings: { at: number; by: Placing }[] = [], since = (at: number): Placing => placings.filter((p) => p.at > at).reduce((m, p) => composed(m, p.by), IDENTITY);
  const willMove = o.plan.some((p) => !p.skip && p.feature.feature === "direct" && !["mend-body", "thin-body"].includes(p.feature.op));
  const lastText = o.previous && existsSync(o.previous) ? readFileSync(o.previous) : undefined;
  const lastPlaced = lastText ? composed(inverse(from), placedOf(head(lastText)) ?? IDENTITY) : undefined, moved0 = !!lastPlaced && !isIdentity(lastPlaced);
  let prev: Shape | undefined, prevRead = false;
  const previous = async () => {
    if (!prevRead && lastText) { const r = await readMesh(new Uint8Array(lastText), { format: "obj", unit: "mm" }).catch(() => undefined); if (r) prev = { meshes: r.meshes, fits: r.faces }; }
    prevRead = true;
    return prev;
  };
  const kept = first.feature === "imported" ? first.names : undefined, copied = new Map((o.copied ?? []).map((c) => [c.ref, c.faces] as const));
  /** The faces of the file as it came that a ref is, whole; not looked for by a place that may be another move's. */
  const onBase = (ref: NamedRef, placed: Placing): number[] | undefined => {
    const own = kept?.[ref.id] ?? copied.get(ref.id);
    if (own) return exactly(own, base.faces) ?? (isIdentity(placed) && !willMove ? exactly(ref.faces, base.faces) : undefined);
    if (ref.lost && (willMove || !isIdentity(placed))) return undefined;
    const back = inverse(placed);
    return exactly(isIdentity(placed) ? ref.faces : ref.faces.map((f) => placedPrint(f, back)), base.faces);
  };
  /** A face by its ref as it is after the first `at` edits: a plane or axis picked on it follows it there. */
  const faceNow = async (named: string): Promise<FaceFit | undefined> => {
    const ref = o.refs.find((x) => x.ref.id === named || x.ref.name === named)?.ref.id ?? named; // a split keeps the face as it was said
    for (const [i, op] of [...ops.entries()].reverse()) for (const t of tools.get(op.id) ?? []) {
      const n = t.names.find((x) => x.ref === ref);
      if (!n) continue;
      const f = placedFace(t.fits[n.faces[0]!]!, since(i));
      return op.cut && !op.act && f.normal ? { ...f, normal: f.normal.map((x) => -x) as Vec3 } : f;
    }
    const r = o.refs.find((x) => x.ref.id === ref)?.ref, placed = lastPlaced ?? IDENTITY;
    let at = r ? onBase(r, placed) : copied.has(ref) ? exactly(copied.get(ref)!, base.faces) : undefined;
    if (!at && r && !r.lost) {
      // Cut into since: the face of the file it is a part of.
      const p = await previous(), then = p && exactly(r.faces, p.fits);
      if (then) at = facesOn(placedShape(p, inverse(placed)), then, was, 1, size0, new Map()).map((x) => x.index);
    }
    // Kept with the file it came as: a cut by a face's plane may take that very face away.
    if (at?.length) pins[`on:${ref}`] = [fingerprintOf(base.faces[at[0]!]!)];
    else if (r?.lost && kept?.[`on:${ref}`]) at = exactly(kept[`on:${ref}`]!, base.faces);
    return at?.length ? placedFace(base.faces[at[0]!]!, since(-1)) : undefined;
  };
  const flatOf = async (ref: string, else_?: { origin: Vec3; normal: Vec3 }): Promise<{ origin: Vec3; normal: Vec3 }> => {
    const f = await faceNow(ref);
    if (f?.surface === "plane") return { origin: f.centroid, normal: f.normal! };
    if (else_ && !willMove && !moved0) return else_; // nothing moves, so where the face was last is where it is
    throw new Error(`${ref} isn't a flat face of the body before this: pick another, or give the plane in numbers`);
  };
  const placingOf = async (kind: string, params: Record<string, unknown>): Promise<Placing> => {
    const p = checkDirect(kind, params);
    if (p.op === "move-body") return faceAt.move(p.by!);
    if (p.op === "scale-body") return faceAt.scale(p.factor!, p.about ?? [0, 0, 0]);
    if (p.op === "mirror-body") { const pl = p.planeRef ? await flatOf(p.planeRef) : p.plane!; return faceAt.mirror(pl.origin, pl.normal); }
    let axis = p.axis;
    const round = async (ref: string) => { const f = await faceNow(ref); return f?.surface === "cylinder" ? { origin: f.axisPoint!, dir: f.axis! } : undefined; };
    if (p.axisRef) axis = await round(p.axisRef);
    else if (p.axisEdge && "between" in p.axisEdge) {
      const [a, b] = p.axisEdge.between as [string, string];
      axis = (await round(a)) ?? (await round(b));
      if (!axis) { const [x, y] = [await flatOf(a), await flatOf(b)]; axis = faceAt.line(x, y); }
    }
    if (!axis) throw new Error("the face or edge to turn about isn't on the body before this: pick a round face, an edge between two faces, or give the axis in numbers");
    return faceAt.turn(axis.origin, axis.dir, p.angle!);
  };
  for (const [i, { feature: f, skip }] of o.plan.entries()) {
    if (!i && !o.before) continue;
    if (skip) { results.set(f.id, { feature: f.id, status: skip }); continue; }
    if (failed) { results.set(f.id, { feature: f.id, status: "waiting" }); continue; }
    o.onProgress?.({ fraction: (0.6 * i) / o.plan.length, text: f.id });
    const st = o.steps[i]!;
    try {
      let made: Tool[], cut: boolean;
      if (st.op === "direct") {
        const acts: Record<string, () => MeshAct> = { "mend-body": () => { const p = checkDirect(st.kind, st.params); return { do: "mend", hole: p.hole!, ...(p.join ? { join: p.join } : {}) }; }, "thin-body": () => ({ do: "thin", within: checkDirect(st.kind, st.params).within! }) };
        const m = acts[st.kind] ? undefined : await placingOf(st.kind, st.params);
        if (m) {
          placings.push({ at: ops.length, by: m });
          for (const p of planes.splice(0)) planes.push({ origin: apply(m, p.origin), normal: faceAt.dir(m, p.normal), fit: p.fit * faceAt.size(m), box: faceAt.box(m, p.box) });
          box = faceAt.box(m, box);
        } else if (st.kind === "thin-body") for (const p of planes) p.fit += checkDirect(st.kind, st.params).within!;
        ops.push({ id: f.id, cut: false, what: `${f.title}`, tools: [], act: m ? { do: "place", matrix: m } : acts[st.kind]!() });
        tools.set(f.id, []);
        continue;
      }
      if (st.op === "split") {
        const at = o.before && !i ? o.before.plane : f.feature === "split" && f.face ? await flatOf(f.face, st.plane).then((p) => (f.offset && p !== st.plane ? { ...p, origin: along(p.origin, p.normal, f.offset) } : p)) : st.plane;
        const l = Math.hypot(...at.normal), n = at.normal.map((x) => (st.keep === "front" ? x : -x) / l) as Vec3;
        ops.push({ id: f.id, cut: true, what: f.title, tools: [], act: { do: "half", normal: n, offset: dot(n, at.origin) } });
        // The face it leaves: anywhere on the plane, looking away from what stays.
        const sheet = faceAt.sheet(at.origin, n.map((x) => -x) as Vec3, 2 * diagonal(box) + Math.hypot(...sub(at.origin, box[0]))), fits = fitFaces(asStep(sheet));
        tools.set(f.id, [{ mesh: sheet, fits, names: [{ ref: `ref-${f.id}-cut`, faces: [0] }] }]);
        planes.push({ origin: at.origin, normal: n.map((x) => -x) as Vec3, fit: 0, box });
        continue;
      }
      if (st.op === "pad" || st.op === "pocket") (made = await outlines(engine, st, o.by, box, planes)), (cut = st.op === "pocket");
      else if (st.op === "hole") (made = await holes(engine, st, o.by, box, planes)), (cut = true);
      else if (f.feature === "boolean") {
        const why = meshRefusal(f);
        if (why) throw new Error(why);
        made = [];
        cut = f.operation !== "join"; // an overlap's sides lie as a cut's do: past a side of the body that faces the same way
        for (const id of f.bodies) {
          const b = o.other(id);
          if (!existsSync(b.file)) throw new Error(`${b.title} isn't built yet`);
          if (b.mesh) {
            const r = await readFile(b.file);
            made.push({ mesh: oneMesh(r.meshes), fits: r.faces, names: [] });
          } else {
            const { shape } = await engine.call("load", { step: readFileSync(b.file, "utf8") }, { by: o.by, label: `reading ${id}` });
            try { made.push(await triangles(engine, shape, o.by, diagonal(box))); } finally { await engine.call("release", { shapes: [shape] }).catch(() => undefined); }
          }
        }
      } else throw new Error("this can't be done to a mesh");
      const flat = [...planes];
      made = made.map((t) => flush(t, cut, flat, diagonal(box)));
      const overlap = f.feature === "boolean" && f.operation === "intersect";
      ops.push({ id: f.id, cut, ...(overlap ? { act: { do: "overlap" as const } } : {}), what: `the shape of ${f.title}`, tools: made.map((t) => ({ position: f64(t.mesh.position), index: u32(t.mesh.index) })) });
      tools.set(f.id, made);
      for (const t of made) {
        if (!cut) box = joinBox(box, boxOf(t.mesh.position));
        for (const x of t.fits) if (x.surface === "plane") planes.push({ origin: x.centroid, normal: (cut && !overlap ? x.normal!.map((v) => -v) : x.normal!) as Vec3, fit: 0, box: x.bbox });
      }
    } catch (e) {
      failed = true;
      results.set(f.id, { feature: f.id, status: "failed", error: (e as Error).message });
    }
  }

  // Cut and joined, written, and read back as any mesh is: a result the reader doesn't find closed isn't kept.
  let now: ReadStep, obj: Uint8Array;
  for (;;) {
    o.onProgress?.({ fraction: 0.7, text: "cutting and joining" });
    // Stopped or fallen over, the edits are said to have failed and the shape is the file's own: never the last one kept with a good word on it.
    const r = ops.length ? await host.edit(trianglesOf(base.meshes), ops).catch((e: Error) => {
      results.set(ops[0]!.id, { feature: ops[0]!.id, status: "failed", error: e.message });
      for (const x of o.plan.slice(o.before ? 0 : 1)) { const s = results.get(x.feature.id); if (x.feature.id !== ops[0]!.id && (!s || s.status === "failed")) results.set(x.feature.id, { feature: x.feature.id, status: "waiting" }); }
      ops.length = 0;
      return undefined;
    }) : undefined;
    const bad = r?.steps.findIndex((s) => s.error) ?? -1;
    r?.steps.forEach((s) => results.set(s.id, s.error ? { feature: s.id, status: "failed", error: s.error } : { feature: s.id, status: "ok", volume: s.volume!, ...(s.delta !== undefined ? { delta: s.delta } : {}), ...(s.note ? { note: s.note } : {}) }));
    if (bad >= 0) for (const x of ops.splice(bad).slice(1)) results.set(x.id, { feature: x.id, status: "waiting" });
    for (const [id, s] of results) if (bad >= 0 && s.status === "failed" && id !== r!.steps[bad]!.id) results.set(id, { feature: id, status: "waiting" });
    while (placings.length && placings.at(-1)!.at >= ops.length) placings.pop();
    obj = new TextEncoder().encode((r ? writeObj(r.position, r.index) : writeObj(source.position, source.index)).replace("\n", `\n${placedWords(composed(from, since(-1)))}`));
    o.onProgress?.({ fraction: 0.85, text: "finding its faces" });
    now = await readMesh(obj, { format: "obj", unit: "mm" });
    if (now.about!.closed || !ops.length) break;
    const last = ops.pop()!;
    for (const x of o.plan) { const s = results.get(x.feature.id); if (s?.status === "failed") results.set(x.feature.id, { feature: x.feature.id, status: "waiting" }); }
    results.set(last.id, { feature: last.id, status: "failed", error: "its result doesn't close: it leaves pieces thinner than the file's own rounding. Move or size it a little differently" });
  }

  // The faces found again. Each ref from where it was made: the original, a feature's own shape, or the last result.
  const after: Shape = { meshes: now.meshes, fits: now.faces }, size = diagonal(now.about!.bbox as Box), placed = since(-1);
  const names: NamedFaces[] = [];
  const found = (ref: string, feature: string, faces: FaceFit[]) => { if (faces.length) names.push({ ref, feature, faces: faces.map(fingerprintOf), geometry: geometryOf(faces) }); };
  for (const [i, op] of ops.entries()) {
    const then = since(i);
    // A pad of two outlines has one end face, in two pieces, each from its own shape.
    const of = new Map<string, Map<number, FaceFit>>();
    for (const t of tools.get(op.id)!) for (const n of t.names) {
      const m = of.get(n.ref) ?? new Map<number, FaceFit>();
      of.set(n.ref, m);
      for (const f of facesOn(placedShape({ meshes: asStep(t.mesh), fits: t.fits }, then), n.faces, after, op.cut && !op.act ? -1 : 1, size, cache)) m.set(f.index, f);
    }
    for (const [ref, m] of of) found(ref, op.id, [...m.values()].sort((x, y) => x.index - y.index));
  }
  const baseNow = placedShape(was, placed);
  // A copy's faces go by the names the other body gave them.
  for (const [ref, faces] of copied) { const at = exactly(faces, base.faces); if (at) found(ref, first.id, facesOn(baseNow, at, after, 1, size, cache)); }
  const own = new Set(o.plan.slice(1).map((p) => p.feature.id));
  // The last result as this one is placed, for what is a part of the file as it came; the rest lies where its own feature left it.
  const lay = lastPlaced ?? placed, again = composed(inverse(lay), placed), still = isIdentity(again);
  for (const { ref, owner } of o.refs) {
    if ((owner && own.has(owner)) || copied.has(ref.id)) continue;
    const at = onBase(ref, lay);
    if (at) {
      if (kept !== undefined || first.feature === "imported") if (!kept?.[ref.id] && (willMove || !isIdentity(lay))) pins[ref.id] = at.map((i) => fingerprintOf(base.faces[i]!));
      found(ref.id, first.id, facesOn(baseNow, at, after, 1, size, cache));
      continue;
    }
    const p = await previous(), then = p && exactly(ref.faces, p.fits), same = then ? undefined : exactly(ref.faces, after.fits);
    const moved = then && !still && facesOn(placedShape(p!, inverse(lay)), then, was, 1, size0, new Map()).length > 0;
    found(ref.id, first.id, then ? facesOn(moved ? placedShape(p!, again) : p!, then, after, 1, size, cache) : (same ?? []).map((i) => after.fits[i]!));
  }
  const key = (f: FaceFingerprint) => JSON.stringify([f.centroid, f.area]);
  const users = new Map<string, string[]>();
  for (const n of names) for (const f of n.faces) users.set(key(f), [...(users.get(key(f)) ?? []), n.ref]);
  for (const n of names) { const w = [...new Set(n.faces.flatMap((f) => users.get(key(f))!))].filter((r) => r !== n.ref); if (w.length) n.sharedWith = w; }
  const a = now.about!;
  const asked = o.ask !== undefined ? await flatOf(o.ask) : undefined;
  return { pins, ...(asked ? { asked } : {}), obj, hash: now.hash, steps: o.plan.map((p) => results.get(p.feature.id)!), names, unnamed: now.faces.filter((f) => !users.has(key(fingerprintOf(f)))).length, props: { volume: a.volume ?? 0, area: a.area, faces: now.faces.length, bbox: a.bbox as Box } };
}
