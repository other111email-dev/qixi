/**
 * The arrow test set (batch 16 item 6, D0353), scored like Niulang's draw-to-model set (Niulang D0045):
 * hand-drawn-looking arrows (single, double, curved, separate head, head drawn first, sloppy) and strokes
 * that are not arrows (lines, curves, loops, ticks, an "L", zigzags, a lone "V", a cross, a "U"), each
 * drawn at sheet scale (mm, thin pen) and screen scale (px, 3 px pen), turned and jittered with seeded
 * noise so a score is repeatable. Portable: the core test and Niulang's reader test score the same cases.
 */
import type { ArrowPoint, ArrowStrokeInput } from "./ink-arrows.ts";

export interface ArrowCase {
  name: string;
  strokes: ArrowStrokeInput[];
  /** What it is: an arrow (tip, double) or nothing. */
  expect: { arrow: false } | { arrow: true; tip: ArrowPoint; tail: ArrowPoint; double: boolean };
  /** The shaft's length, for the tip tolerance. */
  size: number;
}

/** Seeded random numbers (mulberry32, as Niulang's draw set). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type P = ArrowPoint;
const lerp = (a: P, b: P, t: number): P => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
/** A run of points from a to b (n steps). */
const seg = (a: P, b: P, n = 12): P[] => Array.from({ length: n + 1 }, (_, i) => lerp(a, b, i / n));
/** An arc through a → b bulging by `bulge` × the chord to the left. */
function arc(a: P, b: P, bulge: number, n = 30): P[] {
  const m = lerp(a, b, 0.5), dx = b.x - a.x, dy = b.y - a.y;
  const c = { x: m.x - dy * bulge, y: m.y + dx * bulge };
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    return { x: (1 - t) ** 2 * a.x + 2 * (1 - t) * t * c.x + t ** 2 * b.x, y: (1 - t) ** 2 * a.y + 2 * (1 - t) * t * c.y + t ** 2 * b.y };
  });
}
/** A barb's end: from the tip, back against `dir` (unit) turned by `ang` radians, `len` long. */
const barb = (tip: P, dir: P, ang: number, len: number): P => {
  const bx = -dir.x, by = -dir.y, c = Math.cos(ang), s = Math.sin(ang);
  return { x: tip.x + (bx * c - by * s) * len, y: tip.y + (bx * s + by * c) * len };
};
const unitV = (a: P, b: P): P => {
  const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
};
/** The tangent at the end of a run of points (over its last few). */
const endDir = (pts: P[]) => unitV(pts[Math.max(0, pts.length - 4)]!, pts.at(-1)!);

interface Style { L: number; width: number; jitter: number; head: number; spread: number }

/** Every case, for one seed; each case is made at sheet scale and screen scale. */
export function arrowCases(seeds = 6): ArrowCase[] {
  const out: ArrowCase[] = [];
  for (let seed = 1; seed <= seeds; seed++) {
    for (const scale of ["sheet", "screen"] as const) {
      const r = rng(seed * 7919 + (scale === "sheet" ? 0 : 104729));
      const L = scale === "sheet" ? 15 + 25 * r() : 80 + 220 * r();
      const st: Style = { L, width: scale === "sheet" ? 0.25 : 3, jitter: (scale === "sheet" ? 0.004 : 0.006) * L, head: (0.15 + 0.12 * r()) * L, spread: ((25 + 20 * r()) * Math.PI) / 180 };
      const ang = 2 * Math.PI * r();
      const origin = scale === "sheet" ? { x: 50 + 100 * r(), y: 50 + 80 * r() } : { x: 200 + 400 * r(), y: 150 + 300 * r() };
      const a = origin, b = { x: origin.x + Math.cos(ang) * L, y: origin.y + Math.sin(ang) * L };
      const noise = (pts: P[]): P[] => pts.map((p) => ({ x: p.x + (r() - 0.5) * 2 * st.jitter, y: p.y + (r() - 0.5) * 2 * st.jitter }));
      const stroke = (...runs: P[][]): ArrowStrokeInput => ({ points: noise(runs.flat()), width: st.width });
      const tag = `${scale} #${seed}`;
      const add = (name: string, strokes: ArrowStrokeInput[], expect: ArrowCase["expect"]) => out.push({ name: `${name} (${tag})`, strokes, expect, size: L });
      const arrow = (tip: P, tail: P, double = false) => ({ arrow: true as const, tip, tail, double });
      const h = st.head, sp = st.spread * (0.8 + 0.4 * r());
      const d = unitV(a, b);
      // --- arrows ---
      add("single, head in the stroke (both barbs)", [stroke(seg(a, b), seg(b, barb(b, d, sp, h), 5), seg(barb(b, d, sp, h), b, 5), seg(b, barb(b, d, -sp, h), 5))], arrow(b, a));
      add("single, one barb in the stroke", [stroke(seg(a, b), seg(b, barb(b, d, sp, h), 5))], arrow(b, a));
      const cv = arc(a, b, 0.18 + 0.12 * r());
      const cd = endDir(cv), ce = cv.at(-1)!;
      add("curved, head in the stroke", [stroke(cv, seg(ce, barb(ce, cd, sp, h), 5), seg(barb(ce, cd, sp, h), ce, 5), seg(ce, barb(ce, cd, -sp, h), 5))], arrow(ce, a));
      add("separate V head", [stroke(seg(a, b)), stroke(seg(barb(b, d, sp, h), b, 5), seg(b, barb(b, d, -sp, h), 5))], arrow(b, a));
      add("two separate barbs", [stroke(seg(a, b)), stroke(seg(b, barb(b, d, sp, h), 5)), stroke(seg(barb(b, d, -sp, h), b, 5))], arrow(b, a));
      add("head drawn first", [stroke(seg(barb(b, d, sp, h), b, 5), seg(b, barb(b, d, -sp, h), 5), seg(barb(b, d, -sp, h), b, 5), seg(b, a))], arrow(b, a));
      const back = { x: -d.x, y: -d.y };
      add("double, both heads in the stroke", [stroke(seg(barb(a, back, sp, h), a, 5), seg(a, barb(a, back, -sp, h), 5), seg(barb(a, back, -sp, h), a, 5), seg(a, b), seg(b, barb(b, d, sp, h), 5), seg(barb(b, d, sp, h), b, 5), seg(b, barb(b, d, -sp, h), 5))], arrow(b, a, true));
      add("double, separate V heads", [stroke(seg(a, b)), stroke(seg(barb(b, d, sp, h), b, 5), seg(b, barb(b, d, -sp, h), 5)), stroke(seg(barb(a, back, sp, h), a, 5), seg(a, barb(a, back, -sp, h), 5))], arrow(b, a, true));
      add("double, one head in the stroke and one apart", [stroke(seg(a, b), seg(b, barb(b, d, sp, h), 5), seg(barb(b, d, sp, h), b, 5), seg(b, barb(b, d, -sp, h), 5)), stroke(seg(barb(a, back, sp, h), a, 5), seg(a, barb(a, back, -sp, h), 5))], arrow(b, a, true));
      const cs = cv[0]!, csd = unitV(cv[3]!, cs);
      add("curved double, heads in the stroke", [stroke(seg(barb(cs, csd, sp, h), cs, 5), seg(cs, barb(cs, csd, -sp, h), 5), seg(barb(cs, csd, -sp, h), cs, 5), cv, seg(ce, barb(ce, cd, sp, h), 5), seg(barb(ce, cd, sp, h), ce, 5), seg(ce, barb(ce, cd, -sp, h), 5))], arrow(ce, cs, true));
      // Sloppy: goes back over the shaft before the head, overshoots, short uneven barbs.
      const pre = lerp(a, b, 0.85), over = lerp(a, b, 1.04);
      add("sloppy: back over the shaft, then the head", [stroke(seg(a, b), seg(b, pre, 4), seg(pre, over, 4), seg(over, barb(over, d, sp, 0.6 * h), 5), seg(barb(over, d, sp, 0.6 * h), over, 4), seg(over, barb(over, d, -sp * 1.3, h), 5))], arrow(over, a));
      add("sloppy: separate head off the tip", [stroke(seg(a, b)), stroke(seg(barb(lerp(a, b, 1.05), d, sp, h), lerp(a, b, 1.05), 5), seg(lerp(a, b, 1.05), barb(lerp(a, b, 1.05), d, -sp * 0.7, 0.7 * h), 5))], arrow(b, a));
      // --- not arrows ---
      const none = { arrow: false as const };
      add("a straight line", [stroke(seg(a, b))], none);
      add("a gentle curve", [stroke(arc(a, b, 0.15))], none);
      const c = lerp(a, b, 0.5), rad = L / 3;
      add("a circle", [stroke(Array.from({ length: 41 }, (_, i) => ({ x: c.x + rad * Math.cos((i / 40) * 2 * Math.PI + ang), y: c.y + rad * Math.sin((i / 40) * 2 * Math.PI + ang) })))], none);
      const n = { x: -d.y, y: d.x }, w = 0.5 * L;
      const q = (s: number, t: number) => ({ x: a.x + d.x * s + n.x * t, y: a.y + d.y * s + n.y * t });
      add("a box", [stroke(seg(q(0, 0), q(L, 0)), seg(q(L, 0), q(L, w)), seg(q(L, w), q(0, w)), seg(q(0, w), q(0, 0.02 * w)))], none);
      add("a tick", [stroke(seg(q(0, 0), q(0.3 * L, 0.3 * L), 5), seg(q(0.3 * L, 0.3 * L), q(L, -0.5 * L)))], none);
      add("an L", [stroke(seg(q(0, -L), q(0, 0)), seg(q(0, 0), q(0.7 * L, 0)))], none);
      add("a zigzag", [stroke(Array.from({ length: 9 }, (_, i) => q((i / 8) * L, i % 2 ? 0.15 * L : -0.15 * L)).flatMap((p, i, all) => (i ? seg(all[i - 1]!, p, 4) : [])))], none);
      add("a lone V", [stroke(seg(q(0, -0.3 * L), q(0.5 * L, 0)), seg(q(0.5 * L, 0), q(0, 0.3 * L)))], none);
      add("a cross", [stroke(seg(q(0, 0), q(L, 0.6 * L))), stroke(seg(q(0, 0.6 * L), q(L, 0)))], none);
      add("a U", [stroke(seg(q(0, 0), q(L, 0)), arc(q(L, 0), q(L, 0.4 * L), 0.5, 10), seg(q(L, 0.4 * L), q(0, 0.4 * L)))], none);
      add("an S curve", [stroke(arc(a, c, 0.25, 15), arc(c, b, -0.25, 15))], none);
    }
  }
  return out;
}

/** Something that finds arrows: their tips, tails and whether they're double. */
export type ArrowFinder = (strokes: ArrowStrokeInput[]) => { tip: P; tail?: P; double?: boolean }[];

/**
 * Score a finder: an arrow case passes when exactly one arrow is found, its tip within 15 % of the
 * shaft's length of the drawn tip (either end for a double), double when it should be; a non-arrow case
 * when none is found.
 */
export function scoreArrows(find: ArrowFinder, cases = arrowCases()) {
  const failed: string[] = [];
  let arrowsOk = 0, arrows = 0, othersOk = 0, others = 0;
  for (const c of cases) {
    const got = find(c.strokes);
    const near = (p: P, q: P) => Math.hypot(p.x - q.x, p.y - q.y) <= 0.15 * c.size;
    if (c.expect.arrow) {
      arrows++;
      const e = c.expect, g = got[0];
      const ok = got.length === 1 && !!g && (near(g.tip, e.tip) || (e.double && near(g.tip, e.tail))) && !!g.double === e.double;
      if (ok) arrowsOk++;
      else failed.push(`${c.name}: found ${got.length ? got.map((x) => (x.double ? "double" : "single")).join(", ") : "none"}`);
    } else {
      others++;
      if (!got.length) othersOk++;
      else failed.push(`${c.name}: read as an arrow`);
    }
  }
  return { arrows: { ok: arrowsOk, of: arrows }, others: { ok: othersOk, of: others }, failed };
}
