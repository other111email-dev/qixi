/**
 * How far a profile's outline can move before a side of it disappears or runs into another (batch 43 n9, Niulang 0240):
 * a tapered pad's far outline is the sketch's, moved out (or in) by length × tan(taper), and OCCT can give a solid turned
 * inside out when a side has no room left. Every engine asks here, so both say the same thing. Portable (Zhinü D0019).
 *
 * The corners are carried on until the moved sides meet (mitred), as the tilted walls themselves do.
 * A hole in the profile goes the same way as the outline: it grows when the outline grows (FITTED: measured on
 * FreeCAD 26.3.0's Pad, TaperAngle ±5° with a square and a round hole; its source not read).
 * Lines, arcs and circles only; splines and ellipses are refused before (a tilted wall can't be made from them).
 */
import { arcGeometry, type ProfileElement, profileElements, profileOf, type Sketch } from "./sketch.ts";

type P = [number, number];
/** A side of an outline as it is travelled, the material on its left. */
type Side = { id: string } & ({ line: true; at: P; dir: P; from: P; to: P } | { line: false; c: P; r: number; sweep: number; from: P; to: P; full: boolean });

/** One way the outline can go: how far (mm, up to `offset`) and which sides stop it there; absent: no limit found. */
export interface TaperLimit { offset: number; elements: string[] }
/** Outwards (outline and holes grow) and inwards; `holes`: the elements round a hole, which lean the other way seen from the material. */
export interface TaperRoom { out?: TaperLimit; in?: TaperLimit; holes?: string[] }

const add = (a: P, b: P, k = 1): P => [a[0] + k * b[0], a[1] + k * b[1]];
const dist = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]);

interface Outline { hole: boolean; sides: Side[] }

function sidesOf(sk: Sketch): Outline[] {
  const byId = new Map(profileElements(sk).map((e) => [e.id, e] as const));
  return profileOf(sk).loops.map((l) => ({ hole: l.depth % 2 === 1, sides: l.steps.map((s): Side => {
    const e = byId.get(s.element) as ProfileElement;
    if (e.type === "line") {
      const [from, to] = s.reversed ? [e.to, e.from] : [e.from, e.to];
      const n = dist(from, to);
      return { id: e.id, line: true, at: from, dir: [(to[0] - from[0]) / n, (to[1] - from[1]) / n], from, to };
    }
    if (e.type === "circle") {
      const p: P = [e.center[0] + e.radius, e.center[1]];
      return { id: e.id, line: false, c: e.center, r: e.radius, sweep: (s.reversed ? -2 : 2) * Math.PI, from: p, to: p, full: true };
    }
    if (e.type !== "arc") throw new Error(`${e.id} is ${e.type === "ellipse" ? "an ellipse" : "a spline"}: only lines, arcs and circles can be offset here`);
    const g = arcGeometry(e);
    return { id: e.id, line: false, c: e.center, r: g.radius, sweep: s.reversed ? -g.sweep : g.sweep, from: s.reversed ? e.to : e.from, to: s.reversed ? e.from : e.to, full: false };
  }) }));
}

/** Where two moved sides meet, nearest `near`; undefined when they don't. */
function meet(a: Side, b: Side, near: P): P | undefined {
  const pick = (ps: P[]) => ps.sort((p, q) => dist(p, near) - dist(q, near))[0];
  if (a.line && b.line) {
    const x = a.dir[0] * b.dir[1] - a.dir[1] * b.dir[0];
    if (Math.abs(x) < 1e-9) return near;
    const t = ((b.at[0] - a.at[0]) * b.dir[1] - (b.at[1] - a.at[1]) * b.dir[0]) / x;
    return add(a.at, a.dir, t);
  }
  if (a.line !== b.line) {
    const [l, c] = (a.line ? [a, b] : [b, a]) as [Extract<Side, { line: true }>, Extract<Side, { line: false }>];
    const t = (c.c[0] - l.at[0]) * l.dir[0] + (c.c[1] - l.at[1]) * l.dir[1];
    const foot = add(l.at, l.dir, t);
    const h = c.r * c.r - dist(foot, c.c) ** 2;
    if (h < -1e-7 * Math.max(1, c.r)) return undefined;
    const w = Math.sqrt(Math.max(0, h));
    return pick([add(foot, l.dir, w), add(foot, l.dir, -w)]);
  }
  const [p, q] = [a, b] as [Extract<Side, { line: false }>, Extract<Side, { line: false }>];
  const d = dist(p.c, q.c);
  if (d < 1e-9) return near; // one circle in two arcs
  const t = (d * d + p.r * p.r - q.r * q.r) / (2 * d);
  const h = p.r * p.r - t * t;
  if (h < -1e-7 * Math.max(1, p.r)) return undefined;
  const u: P = [(q.c[0] - p.c[0]) / d, (q.c[1] - p.c[1]) / d];
  const foot = add(p.c, u, t), w = Math.sqrt(Math.max(0, h));
  return pick([add(foot, [-u[1], u[0]], w), add(foot, [u[1], -u[0]], w)]);
}

const sweepOf = (c: P, a: P, b: P, sign: number) => {
  let s = Math.atan2(b[1] - c[1], b[0] - c[0]) - Math.atan2(a[1] - c[1], a[0] - c[0]);
  while (s * sign < 0) s += sign * 2 * Math.PI;
  while (s * sign >= 2 * Math.PI) s -= sign * 2 * Math.PI;
  return s;
};

/** The sides with no room when every outline moves `d` mm away from its material (negative: into it). */
function blocked(loops: Outline[], far: number): string[] {
  const bad = new Set<string>();
  const drawn: { id: string; loop: number; i: number; n: number; pts: P[] }[] = [];
  loops.forEach(({ hole, sides: loop }, li) => {
    const d = hole ? -far : far; // a hole grows by losing material
    const moved = loop.map((s): Side => {
      if (s.line) { // right of the way travelled is away from the material
        const k: P = [s.dir[1] * d, -s.dir[0] * d];
        return { ...s, at: add(s.at, k), from: add(s.from, k), to: add(s.to, k) };
      }
      const r = s.r + (s.sweep > 0 ? d : -d);
      if (r <= 1e-9) { bad.add(s.id); return s; }
      const out = (p: P): P => add(s.c, [(p[0] - s.c[0]) / s.r, (p[1] - s.c[1]) / s.r], r);
      return { ...s, r, from: out(s.from), to: out(s.to) };
    });
    if (bad.size) return;
    const n = loop.length;
    const corners = moved.map((s, i) => {
      const nx = moved[(i + 1) % n]!;
      if (n === 1 || dist(s.to, nx.from) < 1e-9) return s.to; // tangent there: they still touch
      const p = meet(s, nx, [(s.to[0] + nx.from[0]) / 2, (s.to[1] + nx.from[1]) / 2]);
      if (!p) { bad.add(s.id); bad.add(nx.id); }
      return p ?? s.to;
    });
    moved.forEach((s, i) => {
      const a = n === 1 ? s.from : corners[(i + n - 1) % n]!, b = corners[i]!;
      if (s.line) {
        if ((b[0] - a[0]) * s.dir[0] + (b[1] - a[1]) * s.dir[1] < 1e-9) bad.add(s.id);
        drawn.push({ id: s.id, loop: li, i, n, pts: [a, b] });
        return;
      }
      const sw = s.full ? s.sweep : sweepOf(s.c, a, b, Math.sign(s.sweep));
      if (Math.abs(sw - s.sweep) > Math.PI) bad.add(s.id); // turned inside out
      const a0 = Math.atan2(a[1] - s.c[1], a[0] - s.c[0]);
      const m = Math.max(4, Math.ceil(Math.abs(sw) / (Math.PI / 32)));
      drawn.push({ id: s.id, loop: li, i, n, pts: Array.from({ length: m + 1 }, (_, k): P => add(s.c, [Math.cos(a0 + (sw * k) / m), Math.sin(a0 + (sw * k) / m)], s.r)) });
    });
  });
  if (bad.size) return [...bad];
  // Sides that aren't neighbours running into each other: a hole reaching a wall, two sides of a narrow part.
  const box = drawn.map((x) => [Math.min(...x.pts.map((p) => p[0])), Math.min(...x.pts.map((p) => p[1])), Math.max(...x.pts.map((p) => p[0])), Math.max(...x.pts.map((p) => p[1]))] as const);
  for (let i = 0; i < drawn.length; i++) for (let j = i + 1; j < drawn.length; j++) {
    const a = drawn[i]!, b = drawn[j]!;
    if (a.loop === b.loop && (Math.abs(a.i - b.i) === 1 || Math.abs(a.i - b.i) === a.n - 1)) continue;
    const p = box[i]!, q = box[j]!;
    if (p[2] < q[0] || q[2] < p[0] || p[3] < q[1] || q[3] < p[1]) continue;
    if (cross(a.pts, b.pts)) { bad.add(a.id); bad.add(b.id); }
  }
  return [...bad];
}

function cross(a: P[], b: P[]): boolean {
  const o = (p: P, q: P, r: P) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  for (let i = 0; i + 1 < a.length; i++) for (let j = 0; j + 1 < b.length; j++) {
    const [p, q, r, s] = [a[i]!, a[i + 1]!, b[j]!, b[j + 1]!];
    if (o(r, s, p) * o(r, s, q) <= 0 && o(p, q, r) * o(p, q, s) <= 0 && !(o(p, q, r) === 0 && o(p, q, s) === 0)) return true;
  }
  return false;
}

/** How far a sketch's outline can move each way (to 1 µm); throws for a spline or ellipse. */
export function taperRoom(sk: Sketch): TaperRoom {
  const loops = sidesOf(sk);
  const pts = loops.flatMap((l) => l.sides).flatMap((s) => (s.line ? [s.from, s.to] : [add(s.c, [s.r, s.r]), add(s.c, [-s.r, -s.r])]));
  const size = Math.hypot(Math.max(...pts.map((p) => p[0])) - Math.min(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1])) - Math.min(...pts.map((p) => p[1])));
  const limit = (sign: 1 | -1): TaperLimit | undefined => {
    const k = Array.from({ length: 64 }, (_, i) => i + 1).find((i) => blocked(loops, (sign * size * i) / 64).length);
    if (k === undefined) return undefined;
    let lo = (size * (k - 1)) / 64, hi = (size * k) / 64;
    while (hi - lo > 1e-6) { const m: number = (lo + hi) / 2; if (blocked(loops, sign * m).length) hi = m; else lo = m; }
    return { offset: lo, elements: blocked(loops, sign * hi) };
  };
  const out = limit(1), inw = limit(-1);
  const holes = loops.filter((l) => l.hole).flatMap((l) => l.sides.map((s) => s.id));
  return { ...(out ? { out } : {}), ...(inw ? { in: inw } : {}), ...(holes.length ? { holes } : {}) };
}
