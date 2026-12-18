/**
 * The sketcher's view, as plain functions (Niulang D0055, batch 14 item 8): fitting the sketch in the
 * window, and the sketch's lines on its plane for the 3D view. Kept out of sketcher.tsx so it's tested
 * without a browser.
 *
 * Why (item 8): the demo cube's rectangle sketch opened blank, grid too. The window measured 0 × 0 when
 * it first opened, so the fitted zoom came out 0 (`min(0 / w, 0 / h)`); at zoom 0 every point maps to
 * one pixel and the grid's range is infinite, so it drew 400 NaN lines. And it never recovered: the
 * view was fitted once on load and marked done, and the refit on resize only ran for an empty sketch.
 * Now: a fit needs a real window (else no fit, try again when it has one), a zoom is never 0 or not a
 * number, and the view refits on resize until the person zooms or pans.
 */
import { type ExternalElement, planeFrame, type Sketch, type SketchElement, type SketchPlane, sketchPoints, splinePoint, ellipsePoint, type Vec2 } from "@niulang/core";

export interface SketchView { cx: number; cy: number; scale: number }
type Vec3 = [number, number, number];

/** A window smaller than this (px) isn't laid out yet: don't fit to it. */
export const MIN_WINDOW = 50;
export const MIN_SCALE = 0.05, MAX_SCALE = 2000;

/** A usable zoom: finite and above 0 (clamped), else undefined. */
export function okScale(s: number): number | undefined {
  return Number.isFinite(s) && s > 0 ? Math.min(Math.max(s, MIN_SCALE), MAX_SCALE) : undefined;
}

/** A view that can be drawn: finite centre, usable zoom. */
export function okView(v: SketchView): SketchView | undefined {
  const scale = okScale(v.scale);
  return scale && Number.isFinite(v.cx) && Number.isFinite(v.cy) ? { ...v, scale } : undefined;
}

/** What a fit has to show: every point, and circles to their edge. */
export function extentPoints(sk: Pick<Sketch, "elements"> & Partial<Sketch>): Vec2[] {
  const pts = sketchPoints(sk as Sketch).filter((p) => p.ref !== "origin").map((p) => p.at);
  for (const e of sk.elements) if (e.type === "circle") pts.push([e.center[0] - e.radius, e.center[1] - e.radius], [e.center[0] + e.radius, e.center[1] + e.radius]);
  for (const e of sk.elements) if (e.type === "ellipse") pts.push([e.center[0] - e.major, e.center[1] - e.major], [e.center[0] + e.major, e.center[1] + e.major]);
  for (const e of sk.elements) if ((e.type === "line" || e.type === "spline") && e.text) pts.push(e.from, e.to);
  return pts;
}

/**
 * The view that fits a sketch in a W × H window (with a margin), or, for an empty sketch, 80 × 60 mm
 * around the origin. Undefined when the window has no real size yet: the caller waits for one.
 */
export function fitView(sk: (Pick<Sketch, "elements"> & Partial<Sketch>) | undefined, W: number, H: number): SketchView | undefined {
  if (!(W >= MIN_WINDOW && H >= MIN_WINDOW)) return undefined;
  const pts = sk ? extentPoints(sk) : [];
  if (!pts.length) return okView({ cx: 30, cy: 20, scale: Math.max(0.5, Math.min(W / 90, H / 70)) });
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  // A single point or a line along an axis still gets a sensible window (at least 1 mm across).
  const w = Math.max(x1 - x0, 1), h = Math.max(y1 - y0, 1);
  return okView({ cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, scale: Math.min(W / (w * 1.4), H / (h * 1.5)) });
}

/** How each element is drawn for its freedom (FreeCAD 1.1.4's colours, see sketcher.tsx `Geometry`). */
export type Freedom = "full" | "fixed" | "free";

/** Per element: the whole sketch fully constrained, this element fixed in an under-constrained sketch, or still free. */
export function freedomOf(report: { status: string; free: { element: string }[] } | undefined, id: string): Freedom {
  if (!report) return "free";
  if (report.status === "fully") return "full";
  return report.free.some((f) => f.element === id) ? "free" : "fixed";
}

/** Points along an element, in the sketch's (x, y). */
function along(e: SketchElement): Vec2[] {
  if (e.type === "line") return [e.from, e.to];
  if (e.type === "circle") return Array.from({ length: 49 }, (_, i) => [e.center[0] + e.radius * Math.cos((i / 48) * 2 * Math.PI), e.center[1] + e.radius * Math.sin((i / 48) * 2 * Math.PI)]);
  if (e.type === "arc") {
    const r = Math.hypot(e.from[0] - e.center[0], e.from[1] - e.center[1]);
    const a0 = Math.atan2(e.from[1] - e.center[1], e.from[0] - e.center[0]);
    let a1 = Math.atan2(e.to[1] - e.center[1], e.to[0] - e.center[0]);
    if (e.ccw !== false) { while (a1 <= a0) a1 += 2 * Math.PI; } else { while (a1 >= a0) a1 -= 2 * Math.PI; }
    return Array.from({ length: 25 }, (_, i) => [e.center[0] + r * Math.cos(a0 + ((a1 - a0) * i) / 24), e.center[1] + r * Math.sin(a0 + ((a1 - a0) * i) / 24)]);
  }
  if (e.type === "spline") { const n = e.text ? 8 : 48; return Array.from({ length: n + 1 }, (_, i) => splinePoint(e, i / n)); } // Niulang D0153; a text's pieces are short (D0162)
  if (e.type === "ellipse") return Array.from({ length: 65 }, (_, i) => ellipsePoint(e, (i / 64) * 2 * Math.PI)); // Niulang D0160
  return [];
}

/** The sketch's elements as 3D polylines on its plane (construction lines and points left out), each with its freedom. */
export function sketchLines3d(plane: SketchPlane, elements: SketchElement[], report?: { status: string; free: { element: string }[] }, external: ExternalElement[] = []): SketchLine3d[] {
  let f: ReturnType<typeof planeFrame>;
  try { f = planeFrame(plane); } catch { return []; }
  const at = ([u, v]: Vec2): Vec3 => [f.origin[0] + u * f.x[0] + v * f.y[0], f.origin[1] + u * f.x[1] + v * f.y[1], f.origin[2] + u * f.x[2] + v * f.y[2]];
  const own: SketchLine3d[] = elements.filter((e) => e.type !== "point" && !e.construction).map((e) => ({ points: along(e).map(at), freedom: freedomOf(report, e.id) }));
  // External geometry (Niulang D0125): dashed in its own colour as in the sketcher, red when its source is gone; a point
  // as a small cross (0.6 mm arms) so it shows at all.
  const ext: SketchLine3d[] = external.flatMap((x): SketchLine3d[] => {
    const freedom = x.missing ? "missing" : "external";
    if (x.type === "point") { const d = 0.6; return [{ points: [at([x.at[0] - d, x.at[1]]), at([x.at[0] + d, x.at[1]])], freedom, id: x.id }, { points: [at([x.at[0], x.at[1] - d]), at([x.at[0], x.at[1] + d])], freedom, id: x.id }]; }
    const { source: _s, missing: _m, ...geo } = x;
    return [{ points: along({ ...geo, construction: false } as SketchElement).map(at), freedom, id: x.id }];
  });
  return [...own, ...ext].filter((l) => l.points.length >= 2);
}

/** One polyline of a sketch in 3D: its freedom (own elements), or external geometry (`id`: the external element's). */
export interface SketchLine3d { points: Vec3[]; freedom: Freedom | "external" | "missing"; id?: string }
