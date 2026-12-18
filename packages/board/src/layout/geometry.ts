/**
 * Geometry helpers for the layout database (D0247): instance transforms, arcs and their approximation.
 * Integer nm in, integer nm out (rounded half away from zero, like KiCad's KiROUND).
 */
import type { Geom, Instance, NmPoint } from "./model.ts";

/** KiROUND (kicad: libs/kimath/include/math/util.h): round half away from zero. */
export const kiround = (v: number): number => (v < 0 ? -Math.round(-v) : Math.round(v)) + 0; // + 0: no −0

/** mm (the board model) → integer nm. */
export const mmToNm = (mm: number): number => kiround(mm * 1e6);
/** Integer nm → mm. Exact for any value that was ≤ 6 decimals of a millimetre. */
export const nmToMm = (nm: number): number => nm / 1e6;

/**
 * Rotate by `deg` counter-clockwise as drawn with y down, as KiCad's RotatePoint
 * (libs/kimath/src/trigo.cpp RotatePoint(double*, double*, EDA_ANGLE)): x' = x·cos + y·sin,
 * y' = y·cos − x·sin, with the multiples of 90° exact. Not rounded.
 */
export function rotateExact(p: { x: number; y: number }, deg: number): { x: number; y: number } {
  const a = ((deg % 360) + 360) % 360;
  if (a === 0) return { x: p.x, y: p.y };
  if (a === 90) return { x: p.y, y: -p.x };
  if (a === 180) return { x: -p.x, y: -p.y };
  if (a === 270) return { x: -p.y, y: p.x };
  const s = Math.sin((a * Math.PI) / 180), c = Math.cos((a * Math.PI) / 180);
  return { x: p.y * s + p.x * c, y: p.y * c - p.x * s };
}

export type Xform = (p: NmPoint) => NmPoint;

/**
 * An instance's cell → parent transform: mirror about x (y → −y), magnify, rotate, translate, in that
 * order (the GDS STRANS order, GDSII stream format §SREF). Arrays: element (c, r) adds c·col + r·row.
 */
export function instanceXform(inst: Pick<Instance, "at" | "rotation" | "mirror" | "mag">, offset: NmPoint = { x: 0, y: 0 }): Xform {
  const mag = inst.mag ?? 1;
  return (p) => {
    const q = rotateExact({ x: p.x * mag, y: (inst.mirror ? -p.y : p.y) * mag }, inst.rotation ?? 0);
    return { x: kiround(q.x + inst.at.x + offset.x), y: kiround(q.y + inst.at.y + offset.y) };
  };
}

/** The inverse of `instanceXform` (no arrays): parent → cell frame. */
export function inverseXform(inst: Pick<Instance, "at" | "rotation" | "mirror" | "mag">): Xform {
  const mag = inst.mag ?? 1;
  return (p) => {
    const q = rotateExact({ x: p.x - inst.at.x, y: p.y - inst.at.y }, -(inst.rotation ?? 0));
    return { x: kiround(q.x / mag), y: kiround(((inst.mirror ? -q.y : q.y) / mag)) };
  };
}

/** Circle through three points; undefined when they are on a line. */
export function arcCircle(a: NmPoint, m: NmPoint, b: NmPoint): { cx: number; cy: number; r: number } | undefined {
  const d = 2 * (a.x * (m.y - b.y) + m.x * (b.y - a.y) + b.x * (a.y - m.y));
  if (d === 0) return undefined;
  const a2 = a.x * a.x + a.y * a.y, m2 = m.x * m.x + m.y * m.y, b2 = b.x * b.x + b.y * b.y;
  const cx = (a2 * (m.y - b.y) + m2 * (b.y - a.y) + b2 * (a.y - m.y)) / d;
  const cy = (a2 * (b.x - m.x) + m2 * (a.x - b.x) + b2 * (m.x - a.x)) / d;
  return { cx, cy, r: Math.hypot(a.x - cx, a.y - cy) };
}

/**
 * Straight segments along an arc (start → mid → end), each chord within `tol` of the arc: the segment
 * count follows from the sagitta, n = ⌈sweep / (2·acos(1 − tol/r))⌉, as KiCad's GetArcToSegmentCount
 * (libs/kimath/src/geometry/geometry_utils.cpp) does it. Endpoints are kept exactly.
 */
export function flattenArc(start: NmPoint, mid: NmPoint, end: NmPoint, tol: number): NmPoint[] {
  const c = arcCircle(start, mid, end);
  if (!c) return [start, end];
  const ang = (p: NmPoint) => Math.atan2(p.y - c.cy, p.x - c.cx);
  const a0 = ang(start), am = ang(mid), a1 = ang(end);
  const norm = (x: number) => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  // Sweep in the direction that passes the mid point.
  let sweep = norm(a1 - a0);
  if (norm(am - a0) > sweep) sweep -= 2 * Math.PI;

  const step = tol >= c.r ? Math.PI / 2 : 2 * Math.acos(1 - tol / c.r);
  const n = Math.max(1, Math.ceil(Math.abs(sweep) / step));
  const out: NmPoint[] = [start];
  for (let i = 1; i < n; i++) {
    const t = a0 + (sweep * i) / n;
    out.push({ x: kiround(c.cx + c.r * Math.cos(t)), y: kiround(c.cy + c.r * Math.sin(t)) });
  }
  out.push(end);
  return out;
}

/** A circle as a closed polygon within `tol`. */
export function flattenCircle(center: NmPoint, radius: number, tol: number): NmPoint[] {
  const step = tol >= radius ? Math.PI / 2 : 2 * Math.acos(1 - tol / radius);
  const n = Math.max(8, Math.ceil((2 * Math.PI) / step));
  return Array.from({ length: n }, (_, i) => ({
    x: kiround(center.x + radius * Math.cos((2 * Math.PI * i) / n)),
    y: kiround(center.y + radius * Math.sin((2 * Math.PI * i) / n)),
  }));
}

/** A geometry moved through a transform (texts and circles keep their size; rotation adds `deg`). */
export function transformGeom(g: Geom, t: Xform, deg = 0, mirror = false): Geom {
  switch (g.type) {
    case "path":
      return { ...g, points: g.points.map(t) };
    case "arc":
      return { ...g, start: t(g.start), mid: t(g.mid), end: t(g.end) };
    case "circle":
      return { ...g, center: t(g.center) };
    case "polygon":
      return { ...g, points: g.points.map(t), ...(g.holes ? { holes: g.holes.map((h) => h.map(t)) } : {}) };
    case "text":
      return { ...g, at: t(g.at), rotation: g.rotation + deg, mirrored: mirror ? !g.mirrored : g.mirrored };
  }
}

/** Bounding box of a geometry's points (widths not included). */
export function geomPoints(g: Geom): NmPoint[] {
  switch (g.type) {
    case "path":
      return g.points;
    case "arc":
      return [g.start, g.mid, g.end];
    case "circle":
      return [{ x: g.center.x - g.radius, y: g.center.y - g.radius }, { x: g.center.x + g.radius, y: g.center.y + g.radius }];
    case "polygon":
      return g.points;
    case "text":
      return [g.at];
  }
}
