/**
 * An open (or closed) chain of sketch lines, arcs and splines, in the sketch's own 2D coordinates (batch 20 item D):
 * put in order end to end, sampled by length, for a pattern along a curve (Niulang D0171) and the ends of a rib's
 * line (D0170). Portable (Zhinü D0019): plain numbers, no engine.
 */
import { arcPoint, type ProfileElement, splinePoint, type Vec2 } from "./sketch.ts";

const TOL = 1e-6;
const dist = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** One element of a chain, going `reversed` (to → from) when the chain runs that way. */
export interface ChainPart { element: ProfileElement; reversed: boolean }

/** A point of one element at t ∈ [0, 1] from its own start (`from`). */
function pointOf(e: ProfileElement, t: number): Vec2 {
  if (e.type === "line") return [e.from[0] + (e.to[0] - e.from[0]) * t, e.from[1] + (e.to[1] - e.from[1]) * t];
  if (e.type === "arc") return arcPoint(e, t);
  if (e.type === "spline") return splinePoint(e, t);
  const a = 2 * Math.PI * t;
  if (e.type === "ellipse") {
    // A full ellipse (Niulang D0160): its major axis turned `angle`° from the sketch's x.
    const r = (e.angle * Math.PI) / 180, x = e.major * Math.cos(a), y = e.minor * Math.sin(a);
    return [e.center[0] + x * Math.cos(r) - y * Math.sin(r), e.center[1] + x * Math.sin(r) + y * Math.cos(r)];
  }
  return [e.center[0] + e.radius * Math.cos(a), e.center[1] + e.radius * Math.sin(a)];
}
/** A circle or ellipse: closed on itself, a chain of its own. */
const closedEl = (e: ProfileElement) => e.type === "circle" || e.type === "ellipse";
const ends = (e: ProfileElement): [Vec2, Vec2] => (e.type === "circle" || e.type === "ellipse" ? [pointOf(e, 0), pointOf(e, 0)] : [e.from, e.to]);

/**
 * The elements in order end to end, starting from the first one listed (it keeps its direction unless only its start
 * meets the next one). Throws in words when they don't join into one chain without branches.
 */
export function chainOf(elements: readonly ProfileElement[]): ChainPart[] {
  if (!elements.length) throw new Error("the path sketch has no lines, arcs or splines");
  const left = [...elements];
  const first = left.shift()!;
  const out: ChainPart[] = [{ element: first, reversed: false }];
  if (left.length) {
    // The first one runs towards whichever of its ends the others meet.
    const [a, b] = ends(first);
    const meets = (p: Vec2) => left.some((x) => ends(x).some((q) => dist(p, q) < TOL));
    if (!meets(b) && meets(a)) out[0]!.reversed = true;
  }
  const tail = () => {
    const last = out[out.length - 1]!;
    const [a, b] = ends(last.element);
    return last.reversed ? a : b;
  };
  while (left.length) {
    const p = tail();
    const i = left.findIndex((x) => ends(x).some((q) => dist(p, q) < TOL));
    if (i < 0) throw new Error("the path's lines and arcs must join end to end in one chain");
    const e = left.splice(i, 1)[0]!;
    out.push({ element: e, reversed: dist(ends(e)[0], p) >= TOL });
  }
  return out;
}

/** A point at t ∈ [0, 1] along one part, in the chain's direction. */
const partPoint = (p: ChainPart, t: number) => pointOf(p.element, p.reversed ? 1 - t : t);

/** The chain sampled: points, the length up to each, whether it closes on itself (and which part / t each point is at). */
export function sampleChain(chain: readonly ChainPart[], perPart = 256): { points: Vec2[]; at: number[]; length: number; closed: boolean; parts: ChainPart[]; where: [number, number][] } {
  const points: Vec2[] = [partPoint(chain[0]!, 0)];
  const at = [0];
  const where: [number, number][] = [[0, 0]];
  chain.forEach((p, i) => {
    const n = p.element.type === "line" ? 1 : perPart;
    for (let k = 1; k <= n; k++) {
      const q = partPoint(p, k / n);
      at.push(at[at.length - 1]! + dist(points[points.length - 1]!, q));
      points.push(q);
      where.push([i, k / n]);
    }
  });
  const length = at[at.length - 1]!;
  return { points, at, length, closed: dist(points[0]!, points[points.length - 1]!) < TOL, parts: [...chain], where };
}

/** The point and unit tangent at length `s` along a sampled chain (the tangent from the element itself, not the chord). */
export function alongChain(c: ReturnType<typeof sampleChain>, s: number): { at: Vec2; tangent: Vec2 } {
  const x = Math.max(0, Math.min(c.length, s));
  let i = 1;
  while (i < c.at.length - 1 && c.at[i]! < x) i++;
  const l = c.at[i]! - c.at[i - 1]!;
  const f = l > 0 ? (x - c.at[i - 1]!) / l : 0;
  const [pa, ta] = c.where[i - 1]!, [pb, tb] = c.where[i]!;
  // The part and its t: a sample that ends a part starts the next one at t = 0.
  const part = pb, t0 = pa === pb ? ta : 0, t = t0 + (tb - t0) * f;
  const p = c.parts[part]!;
  const at = partPoint(p, t);
  const e = p.element, sign = p.reversed ? -1 : 1;
  let v: Vec2;
  if (e.type === "line") v = [(e.to[0] - e.from[0]) * sign, (e.to[1] - e.from[1]) * sign];
  else if (e.type === "arc" || e.type === "circle") {
    // Square to the radius, the way the arc runs (a circle runs counter-clockwise from angle 0).
    const r: Vec2 = [at[0] - e.center[0], at[1] - e.center[1]];
    const ccw = (e.type === "circle" || e.ccw) ? 1 : -1;
    v = [-r[1] * ccw * sign, r[0] * ccw * sign];
  } else {
    const h = 1e-5;
    const q0 = partPoint(p, Math.max(0, t - h)), q1 = partPoint(p, Math.min(1, t + h));
    v = [q1[0] - q0[0], q1[1] - q0[1]];
  }
  const d = Math.hypot(v[0], v[1]) || 1;
  return { at, tangent: [v[0] / d, v[1] / d] };
}

/**
 * Where a pattern along a curve puts each occurrence (Niulang D0171): `occurrences` places spread evenly over `length`
 * along the chain (the whole chain when absent), the first at its start. A closed chain spreads them over the whole
 * loop with the last one short of the start (as a polar pattern over a full turn does); an open one puts the last at
 * the end. Each place with its tangent.
 */
export function chainPlaces(elements: readonly ProfileElement[], occurrences: number, length?: number): { at: Vec2; tangent: Vec2 }[] {
  if (!(occurrences >= 1)) throw new Error("A pattern needs at least one occurrence");
  const c = sampleChain(chainOf(elements));
  if (!(c.length > TOL)) throw new Error("the path has no length");
  const span = length === undefined ? c.length : Math.min(length, c.length);
  if (!(span > 0)) throw new Error("the length along the path must be greater than zero");
  const step = occurrences < 2 ? 0 : c.closed && length === undefined ? span / occurrences : span / (occurrences - 1);
  return Array.from({ length: occurrences }, (_, k) => alongChain(c, step * k));
}

/** The chain's two ends, each with the unit tangent pointing out of the chain there (for a rib: extended that way). */
export function chainEnds(elements: readonly ProfileElement[]): { start: Vec2; startOut: Vec2; end: Vec2; endOut: Vec2; closed: boolean } {
  const chain = chainOf(elements);
  const c = sampleChain(chain);
  const first = alongChain(c, 0), last = alongChain(c, c.length);
  return { start: first.at, startOut: [-first.tangent[0], -first.tangent[1]], end: last.at, endOut: last.tangent, closed: c.closed };
}

/**
 * The elements split into chains that each join end to end (batch 21 item F, Niulang D0179: a surface extrudes every
 * chain of its sketch, open or closed), each in order as `chainOf` gives it. A circle is a chain of its own. Throws in
 * words when one group branches (three elements meeting at a point).
 */
export function chainsOf(elements: readonly ProfileElement[]): ChainPart[][] {
  const left = [...elements];
  const out: ChainPart[][] = [];
  while (left.length) {
    const group = [left.shift()!];
    for (let grew = true; grew; ) {
      grew = false;
      for (let i = 0; i < left.length; i++) {
        const e = left[i]!;
        if (closedEl(e) || closedEl(group[0]!)) continue;
        if (group.some((g) => !closedEl(g) && ends(g).some((p) => ends(e).some((q) => dist(p, q) < TOL)))) {
          group.push(...left.splice(i, 1));
          grew = true;
          i--;
        }
      }
    }
    // An open chain starts at an end: an element with an end that no other one meets.
    const free = group.findIndex((e) => !closedEl(e) && ends(e).some((p) => !group.some((g) => g !== e && ends(g).some((q) => dist(p, q) < TOL))));
    if (free > 0) group.unshift(...group.splice(free, 1));
    out.push(chainOf(group));
  }
  return out;
}
