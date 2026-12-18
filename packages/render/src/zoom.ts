/**
 * Zoom without a fixed limit (D0159, next-batch item 22). Ben, 2026-11-21: "can you add infinite
 * zoom in/out? right now hitting limit", then on the agent's proposal: "yes i like what you proposed".
 *
 * - Zoom in stops once the smallest thing in the scene fills the view, not at a fixed px/mm, so
 *   nested exploded sub-sheets (D0081), drawn scaled down inside their boxes, can always be walked
 *   into. Coordinates are doubles; the cap (`ZOOM.maxScale`) keeps screen coordinates far from
 *   where precision runs out.
 * - Zoom out stops once the whole design is a few dozen px across (nothing more to see).
 * - The canvas misdraws lines whose ends are very far off screen, so lines, arcs, curves and filled
 *   shapes are clipped to the viewport (plus a margin) before drawing (`clipPolyline`, `clipPolygon`,
 *   `visibleArc`), only when some point lies outside that margin: normal zooms draw as before.
 * - Line widths stay sensible at both ends (`linePx`): never thinner than 1 px, never wider than a
 *   few px, so a bus doesn't become a wall when zoomed into a tiny nested sheet.
 *
 * Numbers are Zhinü's own, FITTED by eye (D0149), not KiCad behaviour. Pure and portable (D0019).
 */
import type { Point as Pt } from "@zhinu/core";

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export const ZOOM = {
  /** Zoomed fully out, the design's largest side is this many px. FITTED. */
  designMinPx: 32,
  /** Zoomed fully in, the smallest thing (text height, mm) fills this fraction of the view's shorter side. FITTED. */
  smallestFill: 1,
  /** Never stop zooming in below this (the old fixed limit), whatever the design. */
  minMaxScale: 400,
  /** Hard cap, px per mm: screen coordinates stay ≤ ~1e12 for a 1 m sheet, well within a double's 15 digits. */
  maxScale: 1e9,
  /** Lines: at least this wide on screen. */
  lineMinPx: 1,
  /** Lines: at most this wide on screen (a few px). FITTED. */
  lineMaxPx: 6,
  /** Clipping margin around the viewport, px: drawing outside it is cut (line caps and joins there are off screen). */
  clipMarginPx: 256,
  /** Arcs and circles bigger than this radius on screen are drawn as their visible part only. */
  bigArcPx: 1e4,
} as const;

/** Zoom limits (px per mm) for a design `size` mm across (largest side), a view of w × h px, and its smallest thing `smallestMm`. */
export function zoomLimits(size: number, view: { w: number; h: number }, smallestMm: number): { min: number; max: number } {
  const big = Math.max(size, 1e-6);
  const min = ZOOM.designMinPx / big;
  const short = Math.max(Math.min(view.w, view.h), 1);
  const small = smallestMm > 0 && Number.isFinite(smallestMm) ? smallestMm : 1;
  const max = Math.min(ZOOM.maxScale, Math.max(ZOOM.minMaxScale, (short * ZOOM.smallestFill) / small));
  return { min: Math.min(min, max), max };
}

/** Clamp a zoom step: `scale × factor` within the limits. */
export function clampScale(scale: number, factor: number, lim: { min: number; max: number }): number {
  const s = scale * factor;
  return Number.isFinite(s) ? Math.min(Math.max(s, lim.min), lim.max) : scale;
}

/** A line `widthMm` wide at `scale` px/mm, as drawn: between 1 px and a few px. */
export function linePx(widthMm: number, scale: number): number {
  return Math.min(Math.max(widthMm * scale, ZOOM.lineMinPx), ZOOM.lineMaxPx);
}

/** The viewport w × h grown by the clip margin. */
export function clipRect(w: number, h: number, margin: number = ZOOM.clipMarginPx): Rect {
  return { x0: -margin, y0: -margin, x1: w + margin, y1: h + margin };
}

/** True when every point is inside `r` (nothing to clip). */
export function allInside(pts: readonly Pt[], r: Rect): boolean {
  for (const p of pts) if (!(p.x >= r.x0 && p.x <= r.x1 && p.y >= r.y0 && p.y <= r.y1)) return false;
  return true;
}

/** One segment clipped to `r` (Liang–Barsky), or undefined when it misses. */
export function clipSegment(a: Pt, b: Pt, r: Rect): [Pt, Pt] | undefined {
  let t0 = 0, t1 = 1;
  const dx = b.x - a.x, dy = b.y - a.y;
  const edge = (p: number, q: number) => {
    if (p === 0) return q >= 0;
    const t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
    return true;
  };
  if (!edge(-dx, a.x - r.x0) || !edge(dx, r.x1 - a.x) || !edge(-dy, a.y - r.y0) || !edge(dy, r.y1 - a.y)) return undefined;
  // Rounding with far-away ends can leave a cut point a hair outside: pin it to the rectangle.
  const pin = (p: Pt): Pt => ({ x: Math.min(Math.max(p.x, r.x0), r.x1), y: Math.min(Math.max(p.y, r.y0), r.y1) });
  return [t0 === 0 ? a : pin({ x: a.x + t0 * dx, y: a.y + t0 * dy }), t1 === 1 ? b : pin({ x: a.x + t1 * dx, y: a.y + t1 * dy })];
}

/** An open (or `closed`) polyline clipped to `r`: the visible runs, each a polyline. */
export function clipPolyline(pts: readonly Pt[], r: Rect, closed = false): Pt[][] {
  const runs: Pt[][] = [];
  let cur: Pt[] | undefined;
  const n = pts.length;
  const segs = closed && n > 2 ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const a = pts[i]!, b = pts[(i + 1) % n]!;
    const c = clipSegment(a, b, r);
    if (!c) {
      cur = undefined;
      continue;
    }
    const last = cur?.at(-1);
    if (cur && last && last.x === c[0].x && last.y === c[0].y) cur.push(c[1]);
    else runs.push((cur = [c[0], c[1]]));
    // The segment left the rectangle: the next one starts a new run.
    if (c[1].x !== b.x || c[1].y !== b.y) cur = undefined;
  }
  return runs;
}

/** A closed polygon clipped to `r` (Sutherland–Hodgman), for filled shapes. */
export function clipPolygon(pts: readonly Pt[], r: Rect): Pt[] {
  let out: Pt[] = [...pts];
  const sides: [(p: Pt) => boolean, (a: Pt, b: Pt) => Pt][] = [
    // The cut point lies exactly on the edge (no rounding when the far ends are ~1e12 px away).
    [(p) => p.x >= r.x0, (a, b) => ({ x: r.x0, y: at(a, b, (r.x0 - a.x) / (b.x - a.x)).y })],
    [(p) => p.x <= r.x1, (a, b) => ({ x: r.x1, y: at(a, b, (r.x1 - a.x) / (b.x - a.x)).y })],
    [(p) => p.y >= r.y0, (a, b) => ({ x: at(a, b, (r.y0 - a.y) / (b.y - a.y)).x, y: r.y0 })],
    [(p) => p.y <= r.y1, (a, b) => ({ x: at(a, b, (r.y1 - a.y) / (b.y - a.y)).x, y: r.y1 })],
  ];
  for (const [inside, cut] of sides) {
    const src = out;
    out = [];
    for (let i = 0; i < src.length; i++) {
      const a = src[(i + src.length - 1) % src.length]!, b = src[i]!;
      if (inside(b)) {
        if (!inside(a)) out.push(cut(a, b));
        out.push(b);
      } else if (inside(a)) out.push(cut(a, b));
    }
    if (!out.length) break;
  }
  return out;
}
const at = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

const TAU = Math.PI * 2;
const norm = (a: number) => ((a % TAU) + TAU) % TAU;

/**
 * The part of a canvas arc (centre `c`, radius `r`, screen px; angles as `ctx.arc` takes them) near
 * the rectangle `rect`, as a polyline of `n` points, or [] when none of it is near. For arcs far
 * bigger than the screen: `ctx.arc` with a huge radius misdraws, and the visible part is nearly straight.
 */
export function visibleArc(c: Pt, r: number, a0: number, a1: number, ccw: boolean, rect: Rect, n = 64): Pt[] {
  const s = ccw ? -1 : 1;
  const full = Math.abs(a1 - a0) >= TAU - 1e-12;
  const sweep = full ? TAU : norm(s * (a1 - a0));
  const mid = { x: (rect.x0 + rect.x1) / 2, y: (rect.y0 + rect.y1) / 2 };
  const half = Math.hypot(rect.x1 - rect.x0, rect.y1 - rect.y0) / 2;
  const d = Math.hypot(mid.x - c.x, mid.y - c.y);
  // The circle doesn't come near the rectangle at all.
  if (d - half > r || r - d > half) return [];
  const span = r > half ? Math.asin(Math.min(1, half / r)) * 1.05 : Math.PI;
  const tc = norm(s * (Math.atan2(mid.y - c.y, mid.x - c.x) - a0));
  let best: [number, number] | undefined;
  for (const shift of [-TAU, 0, TAU]) {
    const lo = Math.max(0, tc + shift - span), hi = Math.min(sweep, tc + shift + span);
    if (hi > lo && (!best || hi - lo > best[1] - best[0])) best = [lo, hi];
  }
  if (!best) return [];
  const out: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + s * (best[0] + ((best[1] - best[0]) * i) / n);
    out.push({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) });
  }
  return out;
}

/** A cubic Bézier as a polyline of `n` segments (for curves with points far off screen). */
export function flattenBezier(a: Pt, b: Pt, c: Pt, d: Pt, n = 48): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    out.push({ x: u * u * u * a.x + 3 * u * u * t * b.x + 3 * u * t * t * c.x + t * t * t * d.x, y: u * u * u * a.y + 3 * u * u * t * b.y + 3 * u * t * t * c.y + t * t * t * d.y });
  }
  return out;
}
