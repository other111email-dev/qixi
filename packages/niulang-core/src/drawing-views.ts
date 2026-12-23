/**
 * Section, detail and broken-out views of a drawing (Niulang 0245, batch 43 n3). Portable (Zhinü D0019), like
 * drawing.ts, which holds the format (`DrawingViewSpec`: `section`, `detail`, `breakouts`) and draws the sheet.
 *
 *  - **Section** (`kind: "section"`): the part cut by a plane that stands on its parent view as a line, the half on
 *    the eye's side taken away, looked at square to the plane. The line goes through what it is kept against (a hole's
 *    axis, a face's middle, a point) upright or level, along a shaft's axis seen from the side, or through two
 *    things. An upright cut is looked at from the parent's right, a level one from above (in
 *    the top view from the front, so the part stands upright); `flip` the other way.
 *  - **Detail** (`kind: "detail"`): a circle of its parent view drawn again, larger. Its lines are the parent's own,
 *    clipped to the circle here, so the engine isn't asked again and the two can't differ.
 *  - **Broken-out section** (`breakouts` on a view): inside a closed outline the part is cut away down to a depth.
 *
 * All three are kept against named refs where they can be (D0003), so they follow the part and say `lost` with why
 * when a ref goes, as dimensions do (D0176). The engine cuts (`hlr`'s `cuts`) and answers the cut material as edges;
 * the hatching is made here. Letters, line forms and hatching follow the usual drawing practice (thin 45° lines,
 * another direction for the next body, a chain line with thick ends); the spacing numbers are our own (FITTED).
 */
import type { HlrCut, HlrCutFace, HlrLine, HlrView } from "./engine.ts";
import type { Vec3 } from "./format.ts";
import { cross, dot, norm } from "./geom.ts";
import { type AnchorGeom, type DimAnchor, type DrawingNode, type DrawingViewSpec, isStandardView, SCALES, VIEW_DIRS } from "./drawing.ts";

type Pt = [number, number];

/** Where a view's eye is (`dir`, toward the viewer) and the view's right. */
export interface ViewFrame { dir: Vec3; xDir: Vec3 }
export const frameUp = (f: ViewFrame): Vec3 => cross(f.dir, f.xDir).map((x) => x || 0) as Vec3;
/** A model direction or point in a frame's 2D. */
const flat = (p: Vec3, f: ViewFrame): Pt => [dot(p, f.xDir), dot(p, frameUp(f))];
/** A 2D point of a view back in the model, on the plane through the origin. */
export const liftPoint = (p: Pt, f: ViewFrame): Vec3 => {
  const u = frameUp(f);
  return [0, 1, 2].map((i) => p[0] * f.xDir[i]! + p[1] * u[i]!) as Vec3;
};
const unit = (v: Pt): Pt => {
  const l = Math.hypot(v[0], v[1]);
  return l > 0 ? [v[0] / l, v[1] / l] : [0, 0];
};

/** A drawing's view worked out against the part as it is now. */
export interface ResolvedView {
  id: string;
  title: string;
  frame: ViewFrame;
  /** What the engine takes away before it draws the view. */
  cuts: HlrCut[];
  /** A section: its line in the parent (a point on it, its direction) and the side looked from, in the parent's 2D. */
  line?: { parent: string; p: Pt; u: Pt; eye: Pt };
  /** A detail: its circle in the parent's 2D. */
  circle?: { parent: string; c: Pt; r: number };
  /** The view's broken-out sections, `cuts`' order. */
  outlines?: { id: string; pts: Pt[] }[];
  /** What it is kept against, in words. */
  about?: string;
  lost?: string;
}

/** The letters given to sections and details, in order: without I, O and Q, which read as 1 and 0; then AA, AB, … */
const LETTERS = [..."ABCDEFGHJKLMNPRSTUVWXYZ"];
export function nextLetter(views: readonly DrawingViewSpec[]): string {
  const used = new Set(views.map((v) => v.letter));
  for (const l of [...LETTERS, ...LETTERS.flatMap((a) => LETTERS.map((b) => a + b))]) if (!used.has(l)) return l;
  throw new Error("no letter left for another view");
}

export const viewTitle = (v: DrawingViewSpec): string =>
  isStandardView(v.kind) ? VIEW_DIRS[v.kind].title : v.kind === "section" ? `Section ${v.letter}-${v.letter}` : `Detail ${v.letter}`;

const RING = 64;
const ring = (c: Pt, r: number): Pt[] => Array.from({ length: RING }, (_, i) => [c[0] + r * Math.cos((i / RING) * 2 * Math.PI), c[1] + r * Math.sin((i / RING) * 2 * Math.PI)]);

const pointOf = (g: AnchorGeom): Vec3 => (g.kind === "point" ? g.at : g.origin);

/** A section's line in its parent and its own frame. */
function sectionOf(s: NonNullable<DrawingViewSpec["section"]>, parent: ViewFrame, resolve: (a: DimAnchor) => AnchorGeom): { frame: ViewFrame; origin: Vec3; p: Pt; u: Pt; eye: Pt; about: string } {
  const A = resolve(s.through);
  const origin = pointOf(A), p = flat(origin, parent);
  let u: Pt | undefined, about = A.name;
  if (s.to) {
    const B = resolve(s.to);
    const q = flat(pointOf(B), parent);
    if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 1e-6) throw new Error(`${A.name} and ${B.name} are at the same place in the parent view, so no line goes through both`);
    u = unit([q[0] - p[0], q[1] - p[1]]);
    about = `${A.name} and ${B.name}`;
  } else if (A.kind === "axis" && !s.line) {
    // A shaft or a hole seen from the side: cut along its axis.
    const d = flat(norm(A.dir), parent);
    if (Math.hypot(d[0], d[1]) > 1 - 1e-6) u = unit(d);
  }
  u ??= s.line === "horizontal" ? [1, 0] : [0, 1];
  const upright = Math.abs(u[1]) >= Math.abs(u[0]) - 1e-9;
  if (upright ? u[1] < 0 : u[0] < 0) u = [-u[0], -u[1]];
  let side: Pt = upright ? [u[1], -u[0]] : [-u[1], u[0]];
  // From above would show a top view's cut upside down (its up is the model's −Z): from the front there, as the front view is.
  if (!upright && cross(liftPoint(side, parent), liftPoint(u, parent))[2] < -0.5) side = [-side[0], -side[1]];
  const eye = (s.flip ? [-side[0], -side[1]] : side).map((x) => x || 0) as Pt; // no −0
  const clean = (v: Vec3) => norm(v).map((x) => (Math.abs(x) < 1e-15 ? 0 : x)) as Vec3;
  const dir = clean(liftPoint(eye, parent)), along = clean(liftPoint(u, parent));
  const frame: ViewFrame = upright ? { dir, xDir: clean(cross(along, dir)) } : { dir, xDir: along };
  return { frame, origin, p, u, eye, about };
}

/**
 * Every view's frame, cuts and marks, from the part as it is now (`resolve` turns an anchor into geometry and throws in
 * words when a ref is gone; `middle` is the part's centre, the depth a broken-out section goes to when none is said).
 */
export function resolveViews(d: Pick<DrawingNode, "views">, resolve: (a: DimAnchor) => AnchorGeom, middle: () => Vec3 = () => [0, 0, 0]): Record<string, ResolvedView> {
  const out: Record<string, ResolvedView> = {};
  const one = (v: DrawingViewSpec): ResolvedView => {
    const title = viewTitle(v);
    if (isStandardView(v.kind)) {
      const { dir, xDir } = VIEW_DIRS[v.kind];
      const r: ResolvedView = { id: v.id, title, frame: { dir, xDir }, cuts: [] };
      for (const b of v.breakouts ?? []) {
        try {
          const pts = b.outline ?? (b.around && b.radius ? ring(flat(pointOf(resolve(b.around)), r.frame), b.radius) : undefined);
          if (!pts || pts.length < 3) throw new Error("it has no outline");
          const deep = b.to ? pointOf(resolve(b.to)) : middle();
          r.cuts.push({ origin: deep, normal: dir, inside: pts });
          (r.outlines ??= []).push({ id: b.id, pts });
        } catch (e) {
          r.lost = `${r.lost ? `${r.lost}; ` : ""}broken-out section ${b.id}: ${(e as Error).message}`;
        }
      }
      return r;
    }
    const blank: ResolvedView = { id: v.id, title, frame: { dir: [0, 0, 1], xDir: [1, 0, 0] }, cuts: [] };
    const parent = out[v.of ?? ""];
    if (!parent) return { ...blank, lost: `the drawing has no view ${v.of}` };
    if (parent.lost && !isStandardView(kindOf(d, parent.id))) return { ...blank, lost: `${parent.title} is lost` };
    try {
      if (v.kind === "section") {
        const s = sectionOf(v.section!, parent.frame, resolve);
        return { id: v.id, title, frame: s.frame, cuts: [{ origin: s.origin, normal: s.frame.dir }], line: { parent: parent.id, p: s.p, u: s.u, eye: s.eye }, about: s.about };
      }
      const g = resolve(v.detail!.around);
      return { id: v.id, title, frame: parent.frame, cuts: [], circle: { parent: parent.id, c: flat(pointOf(g), parent.frame), r: v.detail!.radius }, about: g.name };
    } catch (e) {
      return { ...blank, lost: (e as Error).message };
    }
  };
  // Parents first: standard views, then sections, then details (which may be of a section).
  for (const pass of [(k: DrawingViewSpec) => isStandardView(k.kind), (k: DrawingViewSpec) => k.kind === "section", (k: DrawingViewSpec) => k.kind === "detail"]) for (const v of d.views) if (pass(v)) out[v.id] = one(v);
  return out;
}
const kindOf = (d: Pick<DrawingNode, "views">, id: string) => d.views.find((v) => v.id === id)!.kind;

/** A view's scale on a sheet at `sheet`: its own, a detail's (absent) twice its parent's or the next standard one up, else the sheet's. */
export function viewScale(d: Pick<DrawingNode, "views">, v: DrawingViewSpec, sheet: number): number {
  if (v.scale) return v.scale;
  if (v.kind !== "detail") return sheet;
  const p = d.views.find((x) => x.id === v.of);
  const want = 2 * (p ? viewScale(d, p, sheet) : sheet);
  return [...SCALES].reverse().find((s) => s >= want - 1e-9) ?? want;
}

// ── a detail's lines: the parent's, clipped to its circle ────────────────────

/** Where the segment a → b is inside the circle, as a range of its parameter. */
function inCircle(a: Pt, b: Pt, c: Pt, r: number): Pt | undefined {
  const dx = b[0] - a[0], dy = b[1] - a[1], fx = a[0] - c[0], fy = a[1] - c[1];
  const A = dx * dx + dy * dy, B = 2 * (fx * dx + fy * dy), C = fx * fx + fy * fy - r * r;
  if (A < 1e-18) return C <= 0 ? [0, 1] : undefined;
  const D = B * B - 4 * A * C;
  if (D <= 0) return undefined;
  const q = Math.sqrt(D), t0 = Math.max(0, (-B - q) / (2 * A)), t1 = Math.min(1, (-B + q) / (2 * A));
  return t1 - t0 > 1e-9 ? [t0, t1] : undefined;
}

function clipLine(l: HlrLine, c: Pt, r: number): HlrLine[] {
  if (l.pts.every((p) => Math.hypot(p[0] - c[0], p[1] - c[1]) <= r)) return [l];
  const runs: Pt[][] = [];
  let run: Pt[] | undefined;
  for (let i = 0; i + 1 < l.pts.length; i++) {
    const a = l.pts[i]!, b = l.pts[i + 1]!;
    const t = inCircle(a, b, c, r);
    const at = (k: number): Pt => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
    if (!t) { run = undefined; continue; }
    if (!run || t[0] > 0) runs.push((run = [at(t[0])]));
    run.push(at(t[1]));
    if (t[1] < 1) run = undefined;
  }
  // A full circle that starts inside: its last run joins its first.
  if (runs.length > 1 && l.circle?.full) {
    const first = runs[0]!, last = runs[runs.length - 1]!, end = last[last.length - 1]!;
    if (Math.hypot(end[0] - first[0]![0], end[1] - first[0]![1]) < 1e-6) { runs.pop(); runs[0] = [...last, ...first.slice(1)]; }
  }
  return runs.map((pts) => {
    if (!l.circle) return { ...l, pts };
    const k = { c: l.circle.c, r: l.circle.r };
    const on = (p: Pt): Pt => {
      const u = unit([p[0] - k.c[0], p[1] - k.c[1]]);
      return [k.c[0] + u[0] * k.r, k.c[1] + u[1] * k.r];
    };
    // The writers read an arc from its ends and a point between: a short one gets its middle.
    const arc = pts.map(on);
    return { ...l, pts: arc.length > 2 ? arc : [arc[0]!, on([(arc[0]![0] + arc[1]![0]) / 2, (arc[0]![1] + arc[1]![1]) / 2]), arc[1]!], circle: k };
  });
}

/** The projections with each detail's own added, from its parent's, and the broken-out borders marked on the lines. */
export function withDetails(resolved: Record<string, ResolvedView>, projections: Record<string, HlrView>): Record<string, HlrView> {
  const out = { ...projections };
  for (const r of Object.values(resolved)) {
    const v = out[r.id];
    if (r.outlines && v) out[r.id] = { ...v, lines: markBroken(v.lines, r.outlines) };
  }
  for (const r of Object.values(resolved)) {
    if (!r.circle || r.lost) continue;
    const p = out[r.circle.parent];
    if (!p) continue;
    const { c, r: rad } = r.circle;
    out[r.id] = { id: r.id, lines: p.lines.flatMap((l) => clipLine(l, c, rad)), box: [[c[0] - rad, c[1] - rad], [c[0] + rad, c[1] + rad]], ...(p.faces ? { faces: p.faces } : {}) };
  }
  return out;
}

/** The lines the cut itself made along a broken-out section's outline are its border (thin); hidden ones there are dropped. */
function markBroken(lines: HlrLine[], outlines: NonNullable<ResolvedView["outlines"]>): HlrLine[] {
  const near = (p: Pt, a: Pt, b: Pt) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
    const t = L2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2)) : 0;
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy) < 1e-3;
  };
  const out: HlrLine[] = [];
  for (const l of lines) {
    const o = l.circle ? undefined : outlines.find((x) => x.pts.some((a, i) => l.pts.every((p) => near(p, a, x.pts[(i + 1) % x.pts.length]!))));
    if (!o) out.push(l);
    else if (l.visible) out.push({ ...l, broken: o.id });
  }
  return out;
}

// ── hatching ─────────────────────────────────────────────────────────────────

/** Each body's direction (degrees) by its place in the part, so two that touch differ and one is hatched alike in every section. */
const HATCH_ANGLES = [45, 135, 30, 120, 60, 150] as const;

/**
 * The hatching of a view's cut faces, in the view's 2D (model mm): per body one direction and one spacing over all its
 * faces. Spacing on the sheet: a fifth of the cut's smaller side, between 1.2 and 3 mm (FITTED). When a quarter of a
 * body's outline runs along its hatching, that is turned 15° so it doesn't read as edges.
 */
export function hatchLines(faces: readonly HlrCutFace[], scale: number, clip?: { c: Pt; r: number }): [Pt, Pt][] {
  const out: [Pt, Pt][] = [];
  const bodies = [...new Set(faces.map((f) => f.shape))].sort((a, b) => a - b);
  bodies.forEach((body) => {
    const mine = faces.filter((f) => f.shape === body);
    const segs = mine.flatMap((f) => f.edges.flatMap((e) => e.slice(1).map((p, i) => [e[i]!, p] as [Pt, Pt])));
    if (!segs.length) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [a, b] of segs) for (const p of [a, b]) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
    const gap = Math.min(3, Math.max(1.2, (Math.min(x1 - x0, y1 - y0) * scale) / 5)) / scale;
    let deg: number = HATCH_ANGLES[body % HATCH_ANGLES.length]!;
    let along = 0, all = 0;
    for (const [a, b] of segs) {
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const off = Math.abs((((Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI - deg) % 180 + 270) % 180 - 90);
      all += L;
      if (off < 5) along += L;
    }
    if (along > all / 4) deg += 15;
    const ca = Math.cos((deg * Math.PI) / 180), sa = Math.sin((deg * Math.PI) / 180);
    // Each cut separately (a broken-out section beside another): even-odd over one flat face at a time.
    for (const f of mine) {
      // Turned so the hatching is level: q = (along, across).
      const T = f.edges.flatMap((e) => e.slice(1).map((p, i) => [e[i]!, p].map(([x, y]) => [x * ca + y * sa, -x * sa + y * ca]) as [Pt, Pt]));
      if (!T.length) continue;
      const lo = Math.min(...T.map(([a, b]) => Math.min(a[1], b[1]))), hi = Math.max(...T.map(([a, b]) => Math.max(a[1], b[1])));
      for (let k = Math.ceil(lo / gap); k * gap < hi; k++) {
        let xs: number[] = [], y = k * gap;
        // Through a corner where two rounded edges miss each other by 1e-4 mm the count can come out odd: a hair aside.
        for (let tries = 0; tries < 6; tries++) {
          y = k * gap + tries * gap * 1e-3;
          xs = T.filter(([a, b]) => a[1] > y !== b[1] > y).map(([a, b]) => a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0])).sort((a, b) => a - b);
          if (xs.length % 2 === 0) break;
        }
        for (let i = 0; i + 1 < xs.length; i += 2) {
          if (xs[i + 1]! - xs[i]! < 1e-6) continue;
          let a: Pt = [xs[i]! * ca - y * sa, xs[i]! * sa + y * ca], b: Pt = [xs[i + 1]! * ca - y * sa, xs[i + 1]! * sa + y * ca];
          if (clip) {
            const t = inCircle(a, b, clip.c, clip.r);
            if (!t) continue;
            const at = (s: number): Pt => [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s];
            [a, b] = [at(t[0]), at(t[1])];
          }
          out.push([a, b]);
        }
      }
    }
  });
  return out;
}

// ── a broken-out section's outline, as drawn by hand ─────────────────────────

/** Where two segments cross strictly inside both (their parameters), or undefined. */
function crossing(a: Pt, b: Pt, c: Pt, d: Pt): { t: number; s: number } | undefined {
  const rx = b[0] - a[0], ry = b[1] - a[1], sx = d[0] - c[0], sy = d[1] - c[1];
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-12) return undefined;
  const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / den, s = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / den;
  return t > 1e-9 && t < 1 - 1e-9 && s > 1e-9 && s < 1 - 1e-9 ? { t, s } : undefined;
}

/** Does a closed outline cross itself? (Then "inside" has no meaning and the cut can't be made.) */
export function crossesItself(pts: readonly Pt[]): boolean {
  const n = pts.length;
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) if (!(i === 0 && j === n - 1) && crossing(pts[i]!, pts[i + 1]!, pts[j]!, pts[(j + 1) % n]!)) return true;
  return false;
}

/** The points that matter of a drawn line: none further than `tol` from what is left (Douglas–Peucker). */
function thin(pts: Pt[], tol: number): Pt[] {
  if (pts.length < 3) return pts;
  const a = pts[0]!, b = pts[pts.length - 1]!, L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  let far = 0, at = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i]!;
    const d = L > 1e-9 ? Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) / L : Math.hypot(p[0] - a[0], p[1] - a[1]);
    if (d > far) { far = d; at = i; }
  }
  return far <= tol ? [a, b] : [...thin(pts.slice(0, at + 1), tol).slice(0, -1), ...thin(pts.slice(at), tol)];
}

/**
 * A line drawn by hand as a closed outline: where it crosses itself (an end run past the start) the loop alone is kept,
 * else its ends are joined; points closer to the line than `tol` go. Undefined when it closes in nothing.
 */
export function outlineOf(drawn: readonly Pt[], tol: number): Pt[] | undefined {
  let pts = thin([...drawn], tol);
  let best: Pt[] | undefined;
  const size = (l: Pt[]) => Math.abs(l.reduce((s, p, i) => { const q = l[(i + 1) % l.length]!; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
  for (let i = 0; i + 1 < pts.length; i++) for (let j = i + 2; j + 1 < pts.length; j++) {
    const x = crossing(pts[i]!, pts[i + 1]!, pts[j]!, pts[j + 1]!);
    if (!x) continue;
    const p: Pt = [pts[i]![0] + (pts[i + 1]![0] - pts[i]![0]) * x.t, pts[i]![1] + (pts[i + 1]![1] - pts[i]![1]) * x.t];
    const loop = [p, ...pts.slice(i + 1, j + 1)];
    if (!crossesItself(loop) && (!best || size(loop) > size(best))) best = loop;
  }
  if (best) pts = best;
  const f = pts[0], l = pts[pts.length - 1];
  if (f && l && pts.length > 3 && Math.hypot(f[0] - l[0], f[1] - l[1]) < tol) pts = pts.slice(0, -1);
  return pts.length < 3 || crossesItself(pts) || size(pts) < tol * tol ? undefined : pts;
}
