/**
 * How a library part's own 3D shape sits on its footprint (Q0593): the STEP in the part's cell (`views.model3d.stored`),
 * drawn in Niulang or brought from the maker, put on the pads without anyone typing numbers.
 *
 *  1. **As drawn.** The shape shares the footprint's origin, x to the right, y up (the footprint seen from above), and its
 *     z = 0 is the board's surface. What is drawn for the part is drawn that way; the check is that its feet land on the
 *     pads, its pins in the holes.
 *  2. **Fitted.** A maker's STEP may lie any way: the 24 ways a box can lie are tried, the feet put on the pads or the
 *     pins in the holes, and the one that meets the most pads is taken. It is worked out, not known, and says so. Where
 *     other ways fit as well (a two-pin part turned half round), `alike` says how many: nothing in the shape tells them apart.
 *  3. **Nowhere.** Fewer than half of the pads met: `undefined`, and the part shows what it showed before.
 *
 * A placement somebody set (the record's `placement`) is used as it is; this only counts its pads.
 * FITTED (ours): the distances below. Portable (D0019): numbers in, numbers out.
 */
import type { Footprint, FootprintModel, FootprintPad } from "./footprints.ts";
import { footprintModelMatrix, type Mat4 } from "./model3d.ts";
import type { Model3dMesh } from "./model-records.ts";

export type ShapePlacement = Pick<FootprintModel, "offset" | "rotate" | "scale">;
export const SHAPE_AS_DRAWN: ShapePlacement = { offset: { x: 0, y: 0, z: 0 }, rotate: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } };

export interface ShapeFit {
  placement: ShapePlacement;
  /** as-drawn: on the footprint's own origin; fitted: worked out from the pads; set: somebody's. */
  how: "as-drawn" | "fitted" | "set";
  /** Pads (and holes with a pad) the shape's feet or pins meet, of how many. */
  pads: { on: number; total: number };
  /** Other ways the shape fits the pads as well as this one (fitted only). */
  alike: number;
}

/** A foot counts as on the board this near its surface (mm). */
const TOUCH = 0.1;
/** A pin counts as in a hole when it goes at least this far below the surface (mm). */
const IN_HOLE = 0.2;
/** Leg ends this near the longest one's end are legs too (mm): shield tabs are shorter than pins. */
const LEG_ENDS = 0.6;
/** Points looked at, at most: a big shape is thinned to this many. */
const MAX_POINTS = 20_000;

interface Shape {
  /** Points, x y z in the model's frame. */
  pts: Float64Array;
  /** Flat faces' triangles that lie across an axis: 9 numbers each. */
  flats: Float64Array;
}

function thin(meshes: readonly Model3dMesh[]): Shape {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const { positions: a } of meshes) for (let k = 0; k + 2 < a.length; k += 3) for (let d = 0; d < 3; d++) {
    if (a[k + d]! < lo[d]!) lo[d] = a[k + d]!;
    if (a[k + d]! > hi[d]!) hi[d] = a[k + d]!;
  }
  const size = Math.max(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!, 0);
  let pts: number[] = [];
  // One point for each small box of space; the boxes grow until few enough are left.
  for (let step = Math.max(0.02, size / 1e5); ; step *= 2) {
    const seen = new Set<number>();
    pts = [];
    for (const { positions: a } of meshes) for (let k = 0; k + 2 < a.length; k += 3) {
      const key = (Math.round((a[k]! - lo[0]!) / step) * 131072 + Math.round((a[k + 1]! - lo[1]!) / step)) * 131072 + Math.round((a[k + 2]! - lo[2]!) / step);
      if (seen.has(key)) continue;
      seen.add(key);
      pts.push(a[k]!, a[k + 1]!, a[k + 2]!);
    }
    if (pts.length <= 3 * MAX_POINTS) break;
  }
  const flats: { area: number; t: number[] }[] = [];
  for (const { positions: a, index } of meshes) for (let t = 0; index && t + 2 < index.length; t += 3) {
    const p = [index[t]! * 3, index[t + 1]! * 3, index[t + 2]! * 3].flatMap((i) => [a[i]!, a[i + 1]!, a[i + 2]!]);
    for (let d = 0; d < 3; d++) {
      if (Math.max(p[d]!, p[3 + d]!, p[6 + d]!) - Math.min(p[d]!, p[3 + d]!, p[6 + d]!) > 0.01) continue;
      const u = (d + 1) % 3, v = (d + 2) % 3;
      const area = Math.abs((p[3 + u]! - p[u]!) * (p[6 + v]! - p[v]!) - (p[6 + u]! - p[u]!) * (p[3 + v]! - p[v]!)) / 2;
      if (area > 1e-4) flats.push({ area, t: p });
      break;
    }
  }
  flats.sort((x, y) => y.area - x.area);
  return { pts: Float64Array.from(pts), flats: Float64Array.from(flats.slice(0, 4000).flatMap((f) => f.t)) };
}

/** Through a matrix, into the footprint's frame (y down) with z up. */
function moved(m: Mat4, a: Float64Array): Float64Array {
  const out = new Float64Array(a.length);
  for (let k = 0; k < a.length; k += 3) {
    const x = a[k]!, y = a[k + 1]!, z = a[k + 2]!;
    out[k] = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!;
    out[k + 1] = -(m[1]! * x + m[5]! * y + m[9]! * z + m[13]!);
    out[k + 2] = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!;
  }
  return out;
}

/** A point in a pad's own frame (KiCad's pad angles turn counter-clockwise on screen, y down). */
function inPad(p: FootprintPad, x: number, y: number): boolean {
  const a = (p.angle * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), dx = x - p.x, dy = y - p.y;
  return Math.abs(dx * c - dy * s) <= p.w / 2 && Math.abs(dx * s + dy * c) <= p.h / 2;
}
const inHole = (p: FootprintPad, x: number, y: number, more = 0) => Math.hypot(x - p.x, y - p.y) <= Math.max(p.drill, p.type === "np_thru_hole" ? Math.min(p.w, p.h) : 0) / 2 + more;

/** The pads that count: copper, numbered, and not one lying within a bigger one of the same number (the vias under a heat pad). */
export function padsToMeet(fp: Pick<Footprint, "pads">): FootprintPad[] {
  const copper = fp.pads.filter((p) => p.copper && p.number !== "" && p.type !== "np_thru_hole");
  return copper.filter((p) => !copper.some((q) => q !== p && q.number === p.number && q.w * q.h > p.w * p.h && inPad(q, p.x, p.y)));
}

const inTriangle = (t: Float64Array, k: number, x: number, y: number): boolean => {
  const side = (i: number, j: number) => (t[k + j]! - t[k + i]!) * (y - t[k + i + 1]!) - (t[k + j + 1]! - t[k + i + 1]!) * (x - t[k + i]!);
  const a = side(0, 3), b = side(3, 6), c = side(6, 0);
  return (a >= 0 && b >= 0 && c >= 0) || (a <= 0 && b <= 0 && c <= 0);
};

/** Which pads may be at a point: the pads over each square of a grid, so a part of hundreds of balls is as quick as a chip. */
type PadsAt = (x: number, y: number) => readonly number[];
function padsAt(pads: readonly FootprintPad[]): PadsAt {
  const far = (p: FootprintPad) => Math.max(Math.hypot(p.w, p.h), p.drill) / 2;
  const x0 = Math.min(...pads.map((p) => p.x - far(p))), x1 = Math.max(...pads.map((p) => p.x + far(p))), y0 = Math.min(...pads.map((p) => p.y - far(p))), y1 = Math.max(...pads.map((p) => p.y + far(p)));
  const size = Math.max(0.25, (x1 - x0) / 128, (y1 - y0) / 128), wide = Math.floor((x1 - x0) / size) + 1, squares = new Map<number, number[]>(), none: number[] = [];
  const i = (x: number) => Math.floor((x - x0) / size), j = (y: number) => Math.floor((y - y0) / size);
  pads.forEach((p, n) => {
    for (let a = i(p.x - far(p)); a <= i(p.x + far(p)); a++) for (let b = j(p.y - far(p)); b <= j(p.y + far(p)); b++) {
      const at = squares.get(b * wide + a);
      if (at) at.push(n);
      else squares.set(b * wide + a, [n]);
    }
  });
  return (x, y) => (x < x0 || x > x1 ? none : squares.get(j(y) * wide + i(x)) ?? none);
}

interface Met { on: number; /** Of those, holes with a pin in them: a body lying over a hole meets its pad too, but less surely. */ pins: number }
const beats = (a: Met, b: Met) => a.on > b.on || (a.on === b.on && a.pins > b.pins);
/** How many pads the shape meets, its points and flat faces already in the footprint's frame, `dz` added to their heights. */
function met(pads: readonly FootprintPad[], at: PadsAt, pts: Float64Array, flats: Float64Array, dx = 0, dy = 0, dz = 0): Met {
  const low: number[] = [], down: number[] = [], faces: number[] = [];
  for (let k = 0; k < pts.length; k += 3) {
    const z = pts[k + 2]! + dz;
    if (Math.abs(z) <= TOUCH) low.push(k);
    else if (z <= -IN_HOLE) down.push(k);
  }
  for (let k = 0; k < flats.length; k += 9) {
    const z = [flats[k + 2]! + dz, flats[k + 5]! + dz, flats[k + 8]! + dz];
    if (z.every((v) => Math.abs(v) <= TOUCH)) faces.push(k);
  }
  const pin = new Set<number>(), on = new Set<number>();
  for (const k of down) for (const i of at(pts[k]! + dx, pts[k + 1]! + dy)) if (pads[i]!.drill > 0 && !pin.has(i) && inHole(pads[i]!, pts[k]! + dx, pts[k + 1]! + dy)) pin.add(i);
  for (const k of low) for (const i of at(pts[k]! + dx, pts[k + 1]! + dy)) if (!pin.has(i) && !on.has(i) && inPad(pads[i]!, pts[k]! + dx, pts[k + 1]! + dy)) on.add(i);
  // A foot bigger than the pad has no corner on it: its face covers the pad's middle.
  pads.forEach((p, i) => {
    if (!pin.has(i) && !on.has(i) && faces.some((k) => inTriangle(flats, k, p.x - dx, p.y - dy))) on.add(i);
  });
  return { pins: pin.size, on: pin.size + on.size };
}

/** The 24 ways a box can lie, upright first. */
const WAYS: { rotate: ShapePlacement["rotate"]; m: Mat4; upright: boolean }[] = (() => {
  const out: { rotate: ShapePlacement["rotate"]; m: Mat4; upright: boolean }[] = [], seen = new Set<string>();
  for (const [x, y] of [[0, 0], [270, 0], [90, 0], [0, 90], [0, 270], [180, 0]] as const) for (const z of [0, 90, 180, 270]) {
    const rotate = { x, y, z }, m = footprintModelMatrix({ ...SHAPE_AS_DRAWN, rotate }).map((v) => Math.round(v) + 0), key = m.join();
    if (!seen.has(key)) seen.add(key), out.push({ rotate, m, upright: !x && !y });
  }
  return out;
})();

/** Points spread over a triangle. */
const SAMPLES = Array.from({ length: 6 }, (_, i) => Array.from({ length: 6 - i }, (_, j) => [(i + 1 / 3) / 6, (j + 1 / 3) / 6] as const)).flat();

const middle = (lo: number, hi: number) => (lo + hi) / 2;

/** Where the ends of the legs are: points near the lowest one, gathered where they are close together. */
function legEnds(pts: Float64Array, near: number): { x: number; y: number }[] {
  let lowest = Infinity;
  for (let k = 2; k < pts.length; k += 3) if (pts[k]! < lowest) lowest = pts[k]!;
  const ends: { x0: number; y0: number; x1: number; y1: number }[] = [];
  for (let k = 0; k < pts.length; k += 3) {
    if (pts[k + 2]! > lowest + LEG_ENDS) continue;
    const x = pts[k]!, y = pts[k + 1]!;
    const e = ends.find((b) => x >= b.x0 - near && x <= b.x1 + near && y >= b.y0 - near && y <= b.y1 + near);
    if (!e) {
      if (ends.length >= 400) return []; // not legs: a whole face lies there
      ends.push({ x0: x, y0: y, x1: x, y1: y });
      continue;
    }
    e.x0 = Math.min(e.x0, x), e.x1 = Math.max(e.x1, x), e.y0 = Math.min(e.y0, y), e.y1 = Math.max(e.y1, y);
  }
  return ends.map((e) => ({ x: middle(e.x0, e.x1), y: middle(e.y0, e.y1) }));
}

/** Put legs in holes: the move that puts the most of them in one, then centred over those. */
function legsInHoles(ends: readonly { x: number; y: number }[], holes: readonly FootprintPad[]): { /** Holes with a leg in them, less the legs in none. */ n: number; dx: number; dy: number; lowestOutside: (pts: Float64Array) => number } | undefined {
  let best: { n: number; holes: number; dx: number; dy: number } | undefined;
  for (const e of ends.slice(0, 3)) for (const h of holes) {
    const dx = h.x - e.x, dy = h.y - e.y, pairs = ends.flatMap((q) => {
      const at = holes.find((o) => inHole(o, q.x + dx, q.y + dy));
      return at ? [{ at, x: at.x - q.x, y: at.y - q.y }] : [];
    });
    if (best && pairs.length <= best.n) continue;
    best = { n: pairs.length, holes: new Set(pairs.map((p) => p.at)).size, dx: pairs.reduce((s, p) => s + p.x, 0) / pairs.length, dy: pairs.reduce((s, p) => s + p.y, 0) / pairs.length };
  }
  if (!best || best.n < Math.ceil(ends.length / 2)) return undefined;
  const { n, dx, dy } = best;
  return {
    n: best.holes - (ends.length - n), dx, dy,
    lowestOutside: (pts) => {
      let z = Infinity;
      for (let k = 0; k < pts.length; k += 3) if (pts[k + 2]! < z && !holes.some((h) => inHole(h, pts[k]! + dx, pts[k + 1]! + dy, 0.1))) z = pts[k + 2]!;
      return z;
    },
  };
}

const round = (n: number) => Math.round(n * 1000) / 1000 + 0;

/**
 * Where a shape sits on a footprint; `undefined` when its feet don't meet the pads however it lies.
 * `placement`: one that was set, used as it is.
 */
export function shapeOnFootprint(meshes: readonly Model3dMesh[], fp: Pick<Footprint, "pads">, placement?: ShapePlacement): ShapeFit | undefined {
  const s = thin(meshes), pads = padsToMeet(fp), total = pads.length, at = padsAt(pads);
  if (!s.pts.length) return undefined;
  const count = (p: ShapePlacement) => {
    const m = footprintModelMatrix(p);
    return met(pads, at, moved(m, s.pts), moved(m, s.flats));
  };
  if (placement) return { placement, how: "set", pads: { on: count(placement).on, total }, alike: 0 };
  // Nothing to meet (a mark, a mounting hole without copper): as drawn is all there is to say.
  const asDrawn = count(SHAPE_AS_DRAWN);
  const drawnWell: ShapeFit = { placement: SHAPE_AS_DRAWN, how: "as-drawn", pads: { on: asDrawn.on, total }, alike: 0 };
  if (asDrawn.on === total && asDrawn.pins === pads.filter((p) => p.drill > 0).length) return drawnWell;

  const x = pads.flatMap((p) => [p.x]), y = pads.flatMap((p) => [p.y]);
  const padsMid = { x: middle(Math.min(...x), Math.max(...x)), y: middle(Math.min(...y), Math.max(...y)) };
  const holes = fp.pads.filter((p) => p.drill > 0 || p.type === "np_thru_hole");
  const apart = Math.min(...holes.flatMap((p, i) => holes.slice(i + 1).map((q) => Math.hypot(p.x - q.x, p.y - q.y))), 4);
  const padArea = pads.reduce((a, p) => a + p.w * p.h, 0);
  const tried = WAYS.flatMap((way) => {
    const pts = moved(way.m, s.pts), flats = moved(way.m, s.flats);
    const moves: { dx: number; dy: number; dz: number; legs: number }[] = [];
    const legs = holes.length ? legsInHoles(legEnds(pts, apart / 4), holes) : undefined;
    if (legs) {
      const z = legs.lowestOutside(pts);
      if (Number.isFinite(z)) moves.push({ dx: legs.dx, dy: legs.dy, dz: -z, legs: legs.n });
    }
    let lowest = Infinity;
    for (let k = 2; k < pts.length; k += 3) if (pts[k]! < lowest) lowest = pts[k]!;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let k = 0; k < pts.length; k += 3) if (pts[k + 2]! <= lowest + TOUCH) {
      x0 = Math.min(x0, pts[k]!), x1 = Math.max(x1, pts[k]!), y0 = Math.min(y0, pts[k + 1]!), y1 = Math.max(y1, pts[k + 1]!);
    }
    moves.push({ dx: padsMid.x - middle(x0, x1), dy: padsMid.y - middle(y0, y1), dz: -lowest, legs: 0 });
    return moves.map((mv) => {
      const how = met(pads, at, pts, flats, mv.dx, mv.dy, mv.dz);
      // What lies flat on the board should lie on pads: a part on its back meets them with its lid too, most of it beside
      // them; a chip on its side meets them with less than when flat.
      let over = 0, flatArea = 0;
      for (let k = 0; k < flats.length; k += 9) if ([2, 5, 8].every((i) => Math.abs(flats[k + i]! + mv.dz) <= TOUCH)) {
        const t = Math.abs((flats[k + 3]! - flats[k]!) * (flats[k + 7]! - flats[k + 1]!) - (flats[k + 6]! - flats[k]!) * (flats[k + 4]! - flats[k + 1]!)) / 2;
        for (const [u, v] of SAMPLES) {
          const x = flats[k]! + u * (flats[k + 3]! - flats[k]!) + v * (flats[k + 6]! - flats[k]!) + mv.dx, y = flats[k + 1]! + u * (flats[k + 4]! - flats[k + 1]!) + v * (flats[k + 7]! - flats[k + 1]!) + mv.dy;
          if (at(x, y).some((i) => inPad(pads[i]!, x, y))) over += t / SAMPLES.length;
        }
        flatArea += t;
      }
      // No more lies on pads than there is of them (the samples of a wide lid can all fall on a grid of balls).
      over = Math.min(over, padArea);
      return { way, how, legs: mv.legs, area: 2 * over - flatArea, placement: { offset: { x: round(mv.dx), y: round(-mv.dy), z: round(mv.dz) }, rotate: way.rotate, scale: { x: 1, y: 1, z: 1 } } };
    });
  });
  const most = tried.reduce((m, t) => (beats(t.how, m) ? t.how : m), { on: 0, pins: 0 });
  if (!beats(most, asDrawn)) return asDrawn.on * 2 >= total ? drawnWell : undefined;
  if (most.on * 2 < total) return undefined;
  // Of equals, the one with most legs in holes: a peg that has none would hold the part off the board.
  const equal = tried.filter((t) => !beats(most, t.how)), legs = Math.max(...equal.map((t) => t.legs));
  const good = equal.filter((t) => t.legs === legs), widest = Math.max(...good.map((t) => t.area));
  const flat = good.filter((t) => t.area >= widest - Math.abs(widest) * 0.2);
  const best = flat[0]!; // upright and unturned come first
  return { placement: best.placement, how: "fitted", pads: { on: most.on, total }, alike: new Set(flat.map((t) => JSON.stringify(t.way.rotate))).size - 1 };
}

/** How a shape sits, in words, for the 3D view and agents. */
export function shapeFitText(f: ShapeFit): string {
  const pads = f.pads.total ? `${f.pads.on} of ${f.pads.total} pads` : "no pads to meet";
  if (f.how === "set") return `placed as set; ${f.pads.total ? `meets ${pads}` : pads}`;
  if (f.how === "as-drawn") return `lies as drawn, on the footprint's origin; ${f.pads.total ? `meets ${pads}` : pads}`;
  return `fitted to the pads (worked out, not from a drawing); meets ${pads}${f.alike ? `; ${f.alike} other way${f.alike === 1 ? "" : "s"} round fit${f.alike === 1 ? "s" : ""} as well, so check where pin 1 is` : ""}`;
}
