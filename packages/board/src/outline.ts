/** A board's edge as closed loops of points (from Niulang D0012, shared with the board's STEP, Q0593). Portable. */
import type { Shape } from "./model.ts";

/** The outline as closed loops: segments and arcs chained end to end, circles and polygons as they are. `open` is told of a chain whose ends don't meet (it counts as a loop all the same). */
export function outlineLoops(shapes: readonly Shape[], tol = 0.01, open?: () => void): [number, number][][] {
  const loops: [number, number][][] = [];
  const pieces: [number, number][][] = [];
  for (const s of shapes) {
    if (s.type === "segment") pieces.push([[s.a.x, s.a.y], [s.b.x, s.b.y]]);
    else if (s.type === "arc") pieces.push(arcPoints(s.start, s.mid, s.end));
    else if (s.type === "circle") loops.push(Array.from({ length: 48 }, (_, i) => [s.center.x + s.radius * Math.cos((i / 48) * 2 * Math.PI), s.center.y + s.radius * Math.sin((i / 48) * 2 * Math.PI)] as [number, number]));
    else if (s.type === "polygon") loops.push(s.points.map((p) => [p.x, p.y] as [number, number]));
  }
  const near = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol;
  while (pieces.length) {
    const loop = pieces.shift()!;
    let grew = true;
    while (grew && !near(loop[0]!, loop[loop.length - 1]!)) {
      grew = false;
      const end = loop[loop.length - 1]!;
      const i = pieces.findIndex((p) => near(p[0]!, end) || near(p[p.length - 1]!, end));
      if (i >= 0) {
        const p = pieces.splice(i, 1)[0]!;
        const fwd = near(p[0]!, end) ? p : [...p].reverse();
        loop.push(...fwd.slice(1));
        grew = true;
      }
    }
    if (near(loop[0]!, loop[loop.length - 1]!)) loop.pop();
    else open?.();
    if (loop.length >= 3) loops.push(loop);
  }
  return loops;
}

function arcPoints(a: { x: number; y: number }, m: { x: number; y: number }, b: { x: number; y: number }): [number, number][] {
  // Circle through three points.
  const d = 2 * (a.x * (m.y - b.y) + m.x * (b.y - a.y) + b.x * (a.y - m.y));
  if (Math.abs(d) < 1e-12) return [[a.x, a.y], [b.x, b.y]];
  const ux = ((a.x ** 2 + a.y ** 2) * (m.y - b.y) + (m.x ** 2 + m.y ** 2) * (b.y - a.y) + (b.x ** 2 + b.y ** 2) * (a.y - m.y)) / d;
  const uy = ((a.x ** 2 + a.y ** 2) * (b.x - m.x) + (m.x ** 2 + m.y ** 2) * (a.x - b.x) + (b.x ** 2 + b.y ** 2) * (m.x - a.x)) / d;
  const r = Math.hypot(a.x - ux, a.y - uy);
  const ang = (p: { x: number; y: number }) => Math.atan2(p.y - uy, p.x - ux);
  let t0 = ang(a), t1 = ang(b);
  const tm = ang(m);
  // Go the way that passes through the mid point.
  const between = (t: number, s: number, e: number) => { const n = (x: number) => ((x - s) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI); return n(t) <= n(e); };
  if (!between(tm, t0, t1)) [t0, t1] = [t1, t0];
  const sweep = ((t1 - t0) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
  const steps = Math.max(4, Math.ceil(sweep / (Math.PI / 24)));
  const pts: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = t0 + (sweep * i) / steps;
    pts.push([ux + r * Math.cos(t), uy + r * Math.sin(t)]);
  }
  // Keep the arc's own direction (start → end).
  if (Math.hypot(pts[0]![0] - a.x, pts[0]![1] - a.y) > Math.hypot(pts[pts.length - 1]![0] - a.x, pts[pts.length - 1]![1] - a.y)) pts.reverse();
  return pts;
}
