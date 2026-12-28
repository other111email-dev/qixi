/**
 * Flat copper cut into four-cornered panels for FasterCap (D0535): a polygon set as trapezoids between horizontal
 * lines, each as tall as its two sides allow (a sweep over the corners). FasterCap cuts them finer itself where it needs
 * to, so the fewer the better. Portable (D0019).
 */
import type { Polys, Pt } from "../poly.ts";

export interface Trapezoid { y0: number; y1: number; /** x at y0 left and right, then at y1. */ a0: number; b0: number; a1: number; b1: number }

/** Input: a normalised set (outer rings one way round, holes the other). */
export function trapezoids(polys: Polys): Trapezoid[] {
  const edges: { x0: number; y0: number; x1: number; y1: number; up: number }[] = [];
  const ys = new Set<number>();
  for (const r of polys) for (let i = 0, n = r.length; i < n; i++) {
    const a = r[i]!, b = r[(i + 1) % n]!;
    ys.add(a.y);
    if (a.y === b.y) continue;
    edges.push(a.y < b.y ? { x0: a.x, y0: a.y, x1: b.x, y1: b.y, up: 1 } : { x0: b.x, y0: b.y, x1: a.x, y1: a.y, up: -1 });
  }
  const rows = [...ys].sort((p, q) => p - q);
  const x = (k: number, y: number) => {
    const e = edges[k]!;
    return e.x0 + ((e.x1 - e.x0) * (y - e.y0)) / (e.y1 - e.y0);
  };
  const byStart = edges.map((_, i) => i).sort((p, q) => edges[p]!.y0 - edges[q]!.y0);
  let live: number[] = [], next = 0;
  const open = new Map<string, { l: number; r: number; from: number }>();
  const out: Trapezoid[] = [];
  const close = (t: { l: number; r: number; from: number }, y: number) => out.push({ y0: t.from, y1: y, a0: x(t.l, t.from), b0: x(t.r, t.from), a1: x(t.l, y), b1: x(t.r, y) });
  for (let i = 0; i + 1 < rows.length; i++) {
    const y = rows[i]!, mid = (y + rows[i + 1]!) / 2;
    live = live.filter((k) => edges[k]!.y1 > y);
    while (next < byStart.length && edges[byStart[next]!]!.y0 <= y) live.push(byStart[next++]!);
    const sorted = live.map((k) => ({ k, x: x(k, mid) })).sort((p, q) => p.x - q.x);
    const now = new Map<string, { l: number; r: number }>();
    let wind = 0, l = -1;
    for (const { k } of sorted) {
      const before = wind;
      wind += edges[k]!.up;
      if (before === 0) l = k;
      else if (wind === 0) now.set(`${l},${k}`, { l, r: k });
    }
    for (const [key, t] of open) if (!now.has(key)) close(t, y), open.delete(key);
    for (const [key, t] of now) if (!open.has(key)) open.set(key, { ...t, from: y });
  }
  for (const t of open.values()) close(t, rows.at(-1)!);
  return out;
}

/** A trapezoid's corners in order; three when one side is shorter than `least`, none when it is a sliver. */
export function corners(t: Trapezoid, least = 1): Pt[] {
  const low = t.b0 - t.a0, high = t.b1 - t.a1;
  if (t.y1 - t.y0 < least || (low < least && high < least)) return [];
  const p: Pt[] = [];
  if (low >= least) p.push({ x: t.a0, y: t.y0 }, { x: t.b0, y: t.y0 });
  else p.push({ x: (t.a0 + t.b0) / 2, y: t.y0 });
  if (high >= least) p.push({ x: t.b1, y: t.y1 }, { x: t.a1, y: t.y1 });
  else p.push({ x: (t.a1 + t.b1) / 2, y: t.y1 });
  return p;
}

/** A set with fewer corners (Douglas and Peucker 1973): nothing moves by more than `tol`; rings smaller than `tol`² go. */
export function simpler(polys: Polys, tol: number): Polys {
  const out: Polys = [];
  for (const r of polys) {
    if (r.length < 3) continue;
    // Two far points split the ring into two lines.
    let far = 0, d = -1;
    r.forEach((p, i) => {
      const e = Math.hypot(p.x - r[0]!.x, p.y - r[0]!.y);
      if (e > d) (d = e), (far = i);
    });
    const line = [...r, r[0]!], keep = new Set([0, far, r.length]);
    const todo: [number, number][] = [[0, far], [far, r.length]];
    for (let s = todo.pop(); s; s = todo.pop()) {
      const [i, j] = s, a = line[i]!, b = line[j]!, l = Math.hypot(b.x - a.x, b.y - a.y);
      let worst = tol, at = -1;
      for (let k = i + 1; k < j; k++) {
        const p = line[k]!, e = l ? Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / l : Math.hypot(p.x - a.x, p.y - a.y);
        if (e > worst) (worst = e), (at = k);
      }
      if (at > 0) keep.add(at), todo.push([i, at], [at, j]);
    }
    const q = [...keep].sort((x, y) => x - y).slice(0, -1).map((k) => r[k]!);
    let area = 0;
    for (let i = 0; i < q.length; i++) area += (q[i]!.x * q[(i + 1) % q.length]!.y - q[(i + 1) % q.length]!.x * q[i]!.y) / 2;
    if (q.length >= 3 && Math.abs(area) > tol * tol) out.push(q);
  }
  return out;
}
