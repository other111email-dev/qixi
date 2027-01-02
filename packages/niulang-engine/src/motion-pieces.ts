/**
 * The shapes parts touch with (Niulang 0258). The engine only knows contact between convex shapes, so a part is cut into
 * convex pieces: along the planes of its own flat faces (that is where a real part's inside corners are) or through its
 * middle, always the cut that leaves the least air under the pieces' skins. A part with a round hole keeps some air in
 * the hole: how much is said with the answer.
 */
import type ManifoldModule from "manifold-3d/manifold.js";
import { type MotionModel, type MotionSummary, type TouchPiece, wheelShape } from "@niulang/core";
import type { Triangles } from "./mesh-edit.ts";

type Wasm = Awaited<ReturnType<typeof ManifoldModule>>;
type Solid = InstanceType<Wasm["Manifold"]>;
type V = [number, number, number];

/** Choices: the most pieces for a body, and the air (share of the pieces) that is left be. */
export const PIECES = 32, AIR = 0.01;
/** How many planes are tried for a cut. */
const TRIED = 24;

export interface Pieces { points: number[][]; /** How much of the pieces' volume isn't part (0 to 1). */ air: number; /** The skin isn't closed: one piece around all of it, and the air isn't known. */ open?: boolean }

/** The planes of the largest flat faces, by area. */
function planesOf(t: Triangles): { n: V; at: number; area: number }[] {
  const out = new Map<string, { n: V; at: number; area: number }>();
  const p = (i: number): V => { const k = 3 * t.index[i]!; return [t.position[k]!, t.position[k + 1]!, t.position[k + 2]!]; };
  for (let i = 0; i < t.index.length; i += 3) {
    const a = p(i), b = p(i + 1), c = p(i + 2), u = b.map((x, k) => x - a[k]!), v = c.map((x, k) => x - a[k]!);
    const n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!], l = Math.hypot(...n);
    if (!(l > 1e-9)) continue;
    let m = n.map((x) => x / l) as V, at = m[0] * a[0] + m[1] * a[1] + m[2] * a[2];
    // A plane is the same from either side.
    const s = Math.sign(m.find((x) => Math.abs(x) > 1e-3) ?? 1);
    m = m.map((x) => x * s) as V; at *= s;
    const key = [...m.map((x) => Math.round(x * 500)), Math.round(at * 50)].join(","), was = out.get(key);
    if (was) was.area += l / 2; else out.set(key, { n: m, at, area: l / 2 });
  }
  return [...out.values()].sort((a, b) => b.area - a.area);
}

export function convexPieces(wasm: Wasm, t: Triangles): Pieces {
  const { Manifold, Mesh } = wasm;
  const points = (s: Solid) => { const m = s.getMesh(), out: number[] = []; for (let i = 0; i < m.vertProperties.length; i += m.numProp) out.push(m.vertProperties[i]!, m.vertProperties[i + 1]!, m.vertProperties[i + 2]!); return out; };
  const around = (): Pieces => {
    const all: V[] = [];
    for (let i = 0; i < t.position.length; i += 3) all.push([t.position[i]!, t.position[i + 1]!, t.position[i + 2]!]);
    const h = Manifold.hull(all), out = points(h);
    h.delete();
    return { points: [out], air: NaN, open: true };
  };
  let whole: Solid;
  try {
    const mesh = new Mesh({ numProp: 3, vertProperties: Float32Array.from(t.position), triVerts: Uint32Array.from(t.index) });
    mesh.merge();
    whole = Manifold.ofMesh(mesh);
  } catch { return around(); }
  if (whole.isEmpty() || !(whole.volume() > 0)) { whole.delete(); return around(); }
  const volume = whole.volume();
  type Piece = { s: Solid; hull: number; air: number; done?: boolean };
  const piece = (s: Solid): Piece => { const h = s.hull(), hull = h.volume(); h.delete(); return { s, hull, air: hull - s.volume() }; };
  const apart = (s: Solid): Piece[] => {
    const all = s.decompose();
    s.delete();
    // Crumbs a cut leaves by rounding: under a millionth of the part.
    return all.filter((x) => { if (x.volume() > 1e-6 * volume) return true; x.delete(); return false; }).map(piece);
  };
  type Plane = { n: V; at: number };
  const middles = (s: Solid): Plane[] => { const b = s.boundingBox(); return ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as V[]).map((n, k) => ({ n, at: (b.min[k]! + b.max[k]!) / 2 })); };
  /** The volume of both halves' skins when cut there. */
  const skins = (s: Solid, c: Plane) => { const [x, y] = s.splitByPlane(c.n, c.at), hx = x.hull(), hy = y.hull(), v = hx.volume() + hy.volume(); for (const z of [x, y, hx, hy]) z.delete(); return v; };
  const planes = planesOf(t);
  let list = apart(whole);
  const total = () => list.reduce((x, p) => x + p.hull, 0);
  while (list.length < PIECES && 1 - volume / total() > AIR) {
    const worst = list.filter((p) => !p.done).sort((a, b) => b.air - a.air)[0];
    if (!worst || worst.air < 1e-3 * AIR * volume) break;
    const b = worst.s.boundingBox(), mids = middles(worst.s);
    // Planes that go through this piece at all.
    const through = planes.filter(({ n, at }) => { let lo = 0, hi = 0; for (let k = 0; k < 3; k++) { lo += Math.min(n[k]! * b.min[k]!, n[k]! * b.max[k]!); hi += Math.max(n[k]! * b.min[k]!, n[k]! * b.max[k]!); } const e = 1e-3 * (hi - lo); return at > lo + e && at < hi - e; }).slice(0, TRIED);
    let best: { n: V; at: number; hull: number } | undefined;
    for (const c of [...through, ...mids]) {
      const hull = skins(worst.s, c);
      if (hull < worst.hull * 0.999 && (!best || hull < best.hull * 0.999)) best = { n: c.n, at: c.at, hull };
    }
    // A cut through a round hole's middle takes no air by itself (each half still spans half the hole), but the next one does.
    if (!best) for (const c of mids) {
      const halves = worst.s.splitByPlane(c.n, c.at), hull = halves.reduce((sum, h) => sum + Math.min(...middles(h).map((k) => skins(h, k))), 0);
      for (const h of halves) h.delete();
      if (hull < worst.hull * 0.999 && (!best || hull < best.hull * 0.999)) best = { ...c, hull };
    }
    if (!best) { worst.done = true; continue; }
    const [x, y] = worst.s.splitByPlane(best.n, best.at);
    worst.s.delete();
    list = [...list.filter((p) => p !== worst), ...apart(x), ...apart(y)];
  }
  const out: Pieces = { points: list.map((p) => { const h = p.s.hull(), r = points(h); h.delete(); return r; }), air: Math.max(0, 1 - volume / total()) };
  for (const p of list) p.s.delete();
  return out;
}

/**
 * A choice: a part with more bodies than this that no pair names (a circuit board, a motor from a STEP) touches with one skin
 * around it, not with one for each of its bodies.
 */
export const BODIES = 4;
/**
 * The pieces of every part that may touch, and what was made of each part's shape. With a model a wheel is a cylinder at
 * once (Niulang 0270): cutting its spokes would be work for nothing.
 */
export async function touchPieces(touching: readonly { part: string; name: string; bodies: Triangles[] }[], onPart?: (name: string, i: number) => void, model?: MotionModel): Promise<{ pieces: TouchPiece[]; shapes: MotionSummary["shapes"] }> {
  const pieces: TouchPiece[] = [], shapes: MotionSummary["shapes"] = [];
  if (!touching.length) return { pieces, shapes };
  const wasm = await (await import("manifold-3d/manifold.js")).default();
  wasm.setup();
  for (const [i, t] of touching.entries()) {
    onPart?.(t.name, i);
    let n = 0, air = 0, open = false, bodies = t.bodies;
    const wheel = model && wheelShape(model, t.part, bodies.length === 1 ? bodies[0]!.position : bodies.flatMap((b) => Array.from(b.position)));
    if (wheel) { pieces.push(wheel); continue; }
    if (model && bodies.length > BODIES && !model.setup.touch.some((x) => x.a === t.part || x.b === t.part)) {
      // Not a closed skin, so it is taken as one piece around all of it.
      const all = Float64Array.from(bodies.flatMap((b) => Array.from(b.position)));
      bodies = [{ position: all, index: new Uint32Array() }];
    }
    for (const b of bodies) {
      const p = convexPieces(wasm, b);
      for (const points of p.points) pieces.push({ part: t.part, points });
      n += p.points.length;
      if (p.open) open = true; else air = Math.max(air, p.air);
    }
    shapes.push({ part: t.part, name: t.name, pieces: n, air: open ? null : air });
  }
  return { pieces, shapes };
}
