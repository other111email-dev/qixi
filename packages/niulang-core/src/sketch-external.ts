/**
 * External geometry (sketch v3, Niulang D0094): projecting another sketch's element, or a body edge, into a
 * sketch's plane, and which sketches follow which. Portable (Zhinü D0019): the knowledge base resolves sketch
 * sources with it, the engine resolves body edges with it (after taking the edge off the solid).
 *
 * Projection, as FreeCAD 1.1.4 (src/Mod/Sketcher/App/SketchObject.cpp `rebuildExternalGeometry`, its
 * `processEdge`): a line's two ends are projected onto the plane; ends that land on one point make a point
 * (a line square to the sketch). A circle or arc in a plane parallel to the sketch is kept, moved along the
 * normal. Reimplemented from that description, not FreeCAD's code. Not matched (FreeCAD projects them as
 * ellipses or B-splines through BRepOffsetAPI_NormalProjection): circles at an angle to the sketch, other
 * curves; they are refused in words.
 *
 * Which sources are allowed, as FreeCAD's `SketchObject::isExternalAllowed`: geometry of the same body (here:
 * the same item's sketches, the body's named faces), and no circular references (A uses B uses A).
 */
import type { Vec3 } from "./format.ts";
import { type ExternalElement, type ExternalGeometry, type ExternalSource, planeFrame, type Sketch, type SketchElement, type SketchPlane, sourceWords, toPlane, type Vec2 } from "./sketch.ts";

/** A body edge in 3D, as the engine takes it off the solid. */
export type Edge3D =
  | { type: "line"; from: Vec3; to: Vec3 }
  /** A circle, or an arc from `from` to `to` counter-clockwise about `normal`. */
  | { type: "circle"; center: Vec3; normal: Vec3; radius: number; from?: Vec3; to?: Vec3 };

const TOL = 1e-6;
const r12 = (v: number) => +v.toFixed(12);
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** A 3D point in a sketch's plane coordinates (dropped onto the plane along its normal). */
export function intoPlane(p: SketchPlane, q: Vec3): Vec2 {
  const f = planeFrame(p);
  const d: Vec3 = [q[0] - f.origin[0], q[1] - f.origin[1], q[2] - f.origin[2]];
  return [r12(dot(d, f.x)), r12(dot(d, f.y))];
}

/** Project a 3D edge into a sketch plane. Throws in words for what isn't projected yet. */
export function projectEdge(e: Edge3D, plane: SketchPlane): ExternalGeometry {
  if (e.type === "line") {
    const a = intoPlane(plane, e.from), b = intoPlane(plane, e.to);
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) <= TOL) return { type: "point", at: a };
    return { type: "line", from: a, to: b };
  }
  const n = planeFrame(plane).n;
  const len = Math.hypot(...e.normal) || 1;
  const c = dot(n, e.normal) / len;
  if (Math.abs(Math.abs(c) - 1) > 1e-6) {
    if (Math.abs(c) < 1e-6 && !e.from) {
      // A full circle square to the sketch projects to a line through its centre (FreeCAD: processEdge2's line case).
      const axis: Vec3 = [e.normal[1] * n[2] - e.normal[2] * n[1], e.normal[2] * n[0] - e.normal[0] * n[2], e.normal[0] * n[1] - e.normal[1] * n[0]];
      const al = Math.hypot(...axis);
      const along: Vec3 = [axis[0] / al, axis[1] / al, axis[2] / al];
      const a: Vec3 = [e.center[0] - e.radius * along[0], e.center[1] - e.radius * along[1], e.center[2] - e.radius * along[2]];
      const b: Vec3 = [e.center[0] + e.radius * along[0], e.center[1] + e.radius * along[1], e.center[2] + e.radius * along[2]];
      return { type: "line", from: intoPlane(plane, a), to: intoPlane(plane, b) };
    }
    if (!e.from) {
      // A full circle at an angle projects to an ellipse (Niulang D0160; FreeCAD's processEdge projects it through
      // BRepOffsetAPI_NormalProjection to an ellipse): its major axis, of the circle's radius, lies along the line
      // both planes share; the minor radius is the radius times the cosine of the angle between them.
      const axis: Vec3 = [e.normal[1] * n[2] - e.normal[2] * n[1], e.normal[2] * n[0] - e.normal[0] * n[2], e.normal[0] * n[1] - e.normal[1] * n[0]];
      const f = planeFrame(plane);
      const u = dot(axis, f.x), v = dot(axis, f.y);
      return { type: "ellipse", center: intoPlane(plane, e.center), major: r12(e.radius), minor: r12(e.radius * Math.abs(c)), angle: r12((Math.atan2(v, u) * 180) / Math.PI) };
    }
    throw new Error("that arc is at an angle to the sketch, so it would project as part of an ellipse; Niulang projects whole circles at an angle (as ellipses) but not arcs yet (use a sketch parallel to it, or a straight edge)");
  }
  const center = intoPlane(plane, e.center);
  if (!e.from || !e.to) return { type: "circle", center, radius: r12(e.radius) };
  // Seen from the sketch's normal, an arc counter-clockwise about an opposite normal runs clockwise.
  return { type: "arc", from: intoPlane(plane, e.from), to: intoPlane(plane, e.to), center, ccw: c > 0 };
}

/** The element of a sketch (its own or its external geometry) as a 3D edge or point. */
function element3D(src: Sketch, id: string): Edge3D | { type: "point"; at: Vec3 } {
  const e: SketchElement | ExternalElement | undefined = src.elements.find((x) => x.id === id) ?? src.external.find((x) => x.id === id);
  if (!e) throw new Error(`${src.title} (${src.id}) has no element ${id} (its elements: ${[...src.elements, ...src.external].map((x) => x.id).join(", ") || "none"})`);
  const P = (q: Vec2) => toPlane(src.plane, q);
  const n = planeFrame(src.plane).n;
  if (e.type === "line") return { type: "line", from: P(e.from), to: P(e.to) };
  if (e.type === "spline") throw new Error(`${src.title}: spline ${id} can't be used as external geometry yet (D0153)`);
  if (e.type === "ellipse") throw new Error(`${src.title}: ellipse ${id} can't be used as external geometry yet (D0160)`);
  if (e.type === "point") return { type: "point", at: P(e.at) };
  if (e.type === "circle") return { type: "circle", center: P(e.center), normal: n, radius: e.radius };
  const radius = Math.hypot(e.from[0] - e.center[0], e.from[1] - e.center[1]);
  return e.ccw ? { type: "circle", center: P(e.center), normal: n, radius, from: P(e.from), to: P(e.to) } : { type: "circle", center: P(e.center), normal: [-n[0], -n[1], -n[2]], radius, from: P(e.from), to: P(e.to) };
}

/** Project an element of another sketch into this sketch's plane. */
export function projectSketchElement(src: Sketch, element: string, plane: SketchPlane): ExternalGeometry {
  const g = element3D(src, element);
  if (g.type === "point") return { type: "point", at: intoPlane(plane, g.at) };
  return projectEdge(g, plane);
}

/** The sketches a sketch's external geometry comes from (by id). */
export const externalSketches = (sk: Sketch): string[] => [...new Set(sk.external.flatMap((x) => (x.source.kind === "sketch" ? [x.source.sketch] : [])))];

/** Does `sketch` use `other`'s geometry, directly or through other sketches? */
export function usesSketch(all: ReadonlyMap<string, Sketch>, sketch: string, other: string, seen = new Set<string>()): boolean {
  if (seen.has(sketch)) return false;
  seen.add(sketch);
  const sk = all.get(sketch);
  if (!sk) return false;
  return externalSketches(sk).some((s) => s === other || usesSketch(all, s, other, seen));
}

/**
 * The sketches that use `sketch`'s geometry, nearest first (each after every sketch it uses), so a change can
 * be followed through all of them in order.
 */
export function followers(all: ReadonlyMap<string, Sketch>, sketch: string): string[] {
  const out: string[] = [];
  const visit = (id: string) => {
    for (const [other, sk] of all) {
      if (other === sketch || out.includes(other)) continue;
      if (externalSketches(sk).includes(id)) { out.push(other); visit(other); }
    }
  };
  visit(sketch);
  // Order: a sketch comes after every follower it uses.
  const ordered: string[] = [];
  const place = (id: string, stack: Set<string>) => {
    if (ordered.includes(id) || stack.has(id)) return;
    stack.add(id);
    for (const dep of externalSketches(all.get(id)!)) if (out.includes(dep)) place(dep, stack);
    ordered.push(id);
  };
  for (const id of out) place(id, new Set());
  return ordered;
}

/**
 * Check a sketch source before it is used (FreeCAD's `isExternalAllowed`): the sketch exists, isn't this one,
 * belongs to the same item, and doesn't (through others) use this sketch already.
 */
export function checkSketchSource(all: ReadonlyMap<string, { sketch: Sketch; item?: string }>, sketch: { id: string; item?: string }, source: Extract<ExternalSource, { kind: "sketch" }>): Sketch {
  const src = all.get(source.sketch);
  if (!src) throw new Error(`no sketch "${source.sketch}" (sketches: ${[...all.keys()].join(", ") || "none"})`);
  if (source.sketch === sketch.id) throw new Error("a sketch can't use its own geometry as external geometry (it already has it)");
  if (sketch.item && src.item && src.item !== sketch.item) throw new Error(`${src.sketch.title} (${source.sketch}) belongs to another item (${src.item}); external geometry comes from the same part (FreeCAD: "different body")`);
  const sketches = new Map([...all].map(([k, v]) => [k, v.sketch] as const));
  if (usesSketch(sketches, source.sketch, sketch.id)) throw new Error(`${src.sketch.title} (${source.sketch}) already uses this sketch's geometry, so using it back would be circular (FreeCAD: "circular reference")`);
  return src.sketch;
}

/**
 * Bring a sketch's sketch-sourced external geometry up to date from its sources (body edges are left to the
 * engine). A source that went away keeps its last geometry and says why in `missing` (FreeCAD flags it
 * Missing and keeps the sketch). Returns the sketch, and whether anything moved.
 */
export function refreshExternal(sk: Sketch, sourceOf: (id: string) => Sketch | undefined): { sketch: Sketch; changed: boolean } {
  let changed = false;
  const external = sk.external.map((x): ExternalElement => {
    if (x.source.kind !== "sketch") return x;
    const src = sourceOf(x.source.sketch);
    let next: ExternalElement;
    try {
      if (!src) throw new Error(`the sketch ${x.source.sketch} isn't there any more`);
      const g = projectSketchElement(src, x.source.element, sk.plane);
      next = { ...g, id: x.id, source: x.source } as ExternalElement;
    } catch (e) {
      next = { ...x, missing: `${sourceWords(x.source)}: ${(e as Error).message}` };
    }
    if (JSON.stringify(next) !== JSON.stringify(x)) changed = true;
    return next;
  });
  return { sketch: changed ? { ...sk, external } : sk, changed };
}
