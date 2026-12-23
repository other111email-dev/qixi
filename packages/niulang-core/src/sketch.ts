/**
 * Niulang's sketch format, version 1 (Niulang D0028): lines, arcs and circles
 * on a plane, with closed profiles, as plain JSON. Portable (Zhinü D0019): no
 * Node, no engine. The engine (D0023) turns a sketch into OCCT edges; this
 * file checks it and works out its profiles first, so a bad sketch gets a
 * readable error without the engine, and the hand calculations in the tests
 * (area, perimeter) come from the same code people can read.
 *
 * Version 2 (Niulang D0037) adds points, construction geometry, what the
 * sketch is on (a datum plane or a picked face) and constraints; the solver is
 * `sketch-solve.ts` (D0036). Version 1 sketches migrate by gaining an empty
 * constraint list. Coordinates are millimetres in the plane's own (x, y);
 * the stored geometry is always the solved geometry, so a reader without the
 * solver (the engine, another tool) sees the same shape.
 *
 * Version 3 (Niulang D0094) adds external geometry: read-only lines, arcs,
 * circles and points taken from another sketch's element or a body edge
 * (FreeCAD 1.1.4's external geometry: src/Mod/Sketcher/App/SketchObject.cpp
 * `rebuildExternalGeometry`, projected onto the sketch plane; Sketch.cpp
 * `Sketch::setUpSketch` adds it as fixed geometry the solver can't move).
 * Constraints use it by id like any element; it is never part of a profile.
 * Each one stores its geometry as last resolved (in this sketch's plane), so
 * a reader without the source sees where it was. v2 sketches migrate by
 * gaining an empty list.
 *
 * Profiles (FreeCAD 1.1.4, src/Mod/PartDesign/App/FeatureSketchBased.cpp,
 * `ProfileBased::getTopoShapeVerifiedFace`: closed wires become a face through
 * Part's FaceMakerBullseye when the feature allows several faces): every
 * element belongs to exactly one closed loop; loops don't cross; a loop inside
 * another is a hole, a loop inside a hole is material again (even/odd nesting,
 * "bullseye"). Reimplemented here from that description, not from FreeCAD's
 * code.
 */
import { z } from "zod";
import type { Vec3 } from "./format.ts";

/** Bumped with a migration whenever the sketch format changes (Zhinü D0013). */
export const SKETCH_SCHEMA_VERSION = 6; // 1: D0028; 2: points, construction, support, constraints (D0037); 3: external geometry (D0094); 4: datum offset and angle on the support (D0151), splines (D0153); 5: ellipses (D0160), text (D0162); 6: a dimension's value as an expression of the part's parameters (D0196)

const Vec2 = z.tuple([z.number(), z.number()]);
export type Vec2 = z.infer<typeof Vec2>;
const V3 = z.tuple([z.number(), z.number(), z.number()]);

/** Where the sketch lies: origin, the plane's normal and its x direction (y = normal × x). Default: XY at the origin. */
export const SketchPlane = z.object({
  origin: V3.default([0, 0, 0]),
  normal: V3.default([0, 0, 1]),
  xDir: V3.default([1, 0, 0]),
});
export type SketchPlane = z.infer<typeof SketchPlane>;

const id = z.string().regex(/^[A-Za-z0-9_-]+$/, "element ids are letters, digits, - and _");
/** Construction geometry (v2): solved and constrained like the rest, never part of a profile (FreeCAD's construction mode). */
const construction = z.boolean().optional();
/** Set on the lines and splines a text makes (v5, Niulang D0162): the text's id. They move with the text's anchor. */
const ofText = z.string().optional();

export const SketchElement = z.discriminatedUnion("type", [
  z.object({ id, type: z.literal("line"), from: Vec2, to: Vec2, construction, text: ofText }),
  /** An arc from `from` to `to` around `center`, counter-clockwise (seen from the normal) unless `ccw` is false. */
  z.object({ id, type: z.literal("arc"), from: Vec2, to: Vec2, center: Vec2, ccw: z.boolean().default(true), construction }),
  z.object({ id, type: z.literal("circle"), center: Vec2, radius: z.number().positive(), construction }),
  /** A lone point (v2): a hole centre, a reference for dimensions. Never part of a profile. */
  z.object({ id, type: z.literal("point"), at: Vec2, construction }),
  /**
   * A B-spline (v4, Niulang D0153) from `from` to `to` through its control polygon: the inner control points are
   * `poles`; clamped (it passes through its ends, tangent there to the first and last legs), uniform, cubic when it
   * has 4 or more control points (else of degree one less than their count). FreeCAD's Sketcher B-spline by control points.
   */
  z.object({ id, type: z.literal("spline"), from: Vec2, to: Vec2, poles: z.array(Vec2).min(1), construction, text: ofText }),
  /**
   * A full ellipse (v5, Niulang D0160): its centre, major and minor radius (major ≥ minor) and the major axis's angle
   * from x in degrees. FreeCAD's Sketcher ellipse (Part::GeomEllipse); its solver unknowns are FreeCAD's too (centre,
   * first focus, minor radius: Sketch.cpp `Sketch::addEllipse`). A circle seen at an angle projects to one (D0094).
   */
  z.object({ id, type: z.literal("ellipse"), center: Vec2, major: z.number().positive(), minor: z.number().positive(), angle: z.number().default(0), construction }),
]);
export type SketchElement = z.infer<typeof SketchElement>;
/**
 * Text in a sketch (v5, Niulang D0162): a string in a font at a size, as closed outlines (the lines and splines with
 * `text` = this id) a pad or pocket embosses or engraves. FreeCAD 1.1.4's ShapeString (src/Mod/Draft/draftobjects/
 * shapestring.py, src/Mod/Part/App/FT2FC.cpp) for what it means: `size` is the height of a capital M (ScaleToSize),
 * `at` is where the baseline starts at the left of the first letter's ink, glyphs advance by the font's advance and
 * `kern` pairs; `angle` turns it about `at`. The outlines are stored (readers need no font); the anchor `at` is a
 * point the solver moves (ref: the text's id), the outlines ride along.
 */
export const SketchText = z.object({
  id,
  text: z.string().min(1),
  font: z.string().default("Liberation Sans"),
  size: z.number().positive(),
  at: Vec2,
  angle: z.number().default(0),
  /** Extra space between letters, mm (FreeCAD's Tracking, here after scaling). */
  spacing: z.number().optional(),
});
export type SketchText = z.infer<typeof SketchText>;

/** The elements a profile can be made of. */
export type ProfileElement = Exclude<SketchElement, { type: "point" }>;
/** Elements that make the profile: not points, not construction. */
export const profileElements = (sk: { elements: SketchElement[] }): ProfileElement[] => sk.elements.filter((e): e is ProfileElement => e.type !== "point" && !e.construction);

/**
 * The constraint types (Niulang D0037), named after FreeCAD 1.1.4's
 * `Sketcher::ConstraintType` (src/Mod/Sketcher/App/Constraint.h); FreeCAD's
 * Block is our `fix` (a point held where it is, FreeCAD's Lock: DistanceX +
 * DistanceY from the origin). What each one means: sketch-solve.ts.
 */
export const CONSTRAINT_TYPES = ["coincident", "horizontal", "vertical", "parallel", "perpendicular", "tangent", "equal", "symmetric", "fix", "distance", "distanceX", "distanceY", "radius", "diameter", "angle", "pointOn"] as const;
export type ConstraintType = (typeof CONSTRAINT_TYPES)[number];
/** Constraints that carry a number (FreeCAD's `isDimensional`): mm, angles in degrees. */
export const DIMENSIONAL: readonly ConstraintType[] = ["distance", "distanceX", "distanceY", "radius", "diameter", "angle"];

/**
 * A constraint: its type and what it ties, by reference. A point is
 * `<element>.start`, `<element>.end`, `<element>.center` or a point
 * element's id; `origin` is the sketch origin. An edge is an element id, or
 * `x-axis` / `y-axis`. Which refs each type takes: `constraintShapes` in
 * sketch-solve.ts.
 */
export const SketchConstraint = z.object({
  id,
  type: z.enum(CONSTRAINT_TYPES),
  refs: z.array(z.string()).min(1),
  /** Dimensional constraints: mm (distance, radius, diameter), degrees (angle). */
  value: z.number().optional(),
  /**
   * v6 (Niulang D0196): the value as an expression of the part's parameters ("plate_w", "wall * 3"), worked out into
   * `value` whenever the sketch is edited or a parameter changes. FreeCAD keeps a constraint's expression in the
   * sketch's ExpressionEngine under `.Constraints.<name>` (src/Mod/Sketcher/App/SketchObject.cpp, `onChanged` /
   * `setExpression` path checks; read, not copied); `value` stays the number, so readers without parameters see it.
   */
  expr: z.string().optional(),
  /** fix: where the point is held. */
  at: Vec2.optional(),
  /** tangent between two circles or arcs: one inside the other (default: outside each other). */
  inside: z.boolean().optional(),
  /** Who made it: drawn by a person, inferred while drawing (snap), or proposed by an agent. */
  source: z.enum(["user", "snap", "agent"]).optional(),
  /** An agent's value not yet kept by a person (drawn dashed, kept with Ctrl+Enter, dropped with Ctrl+⌫). */
  proposed: z.boolean().optional(),
  /** Why (for an agent's or an inferred constraint): "the board's height + 5 mm clearance". */
  reason: z.string().optional(),
  /** A readable name ("Width"), shown instead of the type. */
  name: z.string().optional(),
});
export type SketchConstraint = z.infer<typeof SketchConstraint>;

/**
 * Where an external element comes from (v3, Niulang D0094): an element of another sketch of the same item (its
 * line, arc, circle or point, by id), or an edge of the body (an edge pick as fillets take it, Niulang D0032:
 * `between` two named faces, or `of` one face when that gives one edge). FreeCAD's `isExternalAllowed`
 * allows links within the body and refuses circular ones; so does Niulang (`externalSources`).
 */
export const ExternalSource = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("sketch"), sketch: z.string(), element: z.string() }),
  z.object({ kind: z.literal("edge"), edge: z.union([z.object({ between: z.tuple([z.string(), z.string()]) }), z.object({ of: z.string() })]) }),
]);
export type ExternalSource = z.infer<typeof ExternalSource>;
/** Set while the source can't be found or projected: the geometry stays where it was last (FreeCAD flags it Missing). */
const missing = z.string().optional();
/** An external element (v3): its geometry as last projected into this sketch, and where it comes from. Always construction. */
export const ExternalElement = z.discriminatedUnion("type", [
  z.object({ id, type: z.literal("line"), from: Vec2, to: Vec2, source: ExternalSource, missing }),
  z.object({ id, type: z.literal("arc"), from: Vec2, to: Vec2, center: Vec2, ccw: z.boolean().default(true), source: ExternalSource, missing }),
  z.object({ id, type: z.literal("circle"), center: Vec2, radius: z.number().positive(), source: ExternalSource, missing }),
  z.object({ id, type: z.literal("point"), at: Vec2, source: ExternalSource, missing }),
  /** A circle at an angle to the sketch, seen square on (v5, D0160). */
  z.object({ id, type: z.literal("ellipse"), center: Vec2, major: z.number().positive(), minor: z.number().positive(), angle: z.number().default(0), source: ExternalSource, missing }),
]);
export type ExternalElement = z.infer<typeof ExternalElement>;
/** An external element's geometry alone (what a resolver gives back). */
export type ExternalGeometry = ExternalElement extends infer E ? (E extends unknown ? Omit<E, "id" | "source" | "missing"> : never) : never;
/** In words: "line l3 of Midline", "the edge between Plate top and Plate side". */
export function sourceWords(s: ExternalSource, sketchTitle?: (id: string) => string | undefined): string {
  if (s.kind === "sketch") return `${s.element} of ${sketchTitle?.(s.sketch) ?? s.sketch}`;
  return "between" in s.edge ? `the edge between ${s.edge.between[0]} and ${s.edge.between[1]}` : `the edge of ${s.edge.of}`;
}

/** What the sketch was put on (v2): a datum plane, or a picked face (a named ref, D0003); `plane` is that place, worked out when attached. */
/**
 * A datum plane made from the support (v4, Niulang D0151; FreeCAD 1.1.4 PartDesign::Plane's AttachmentOffset): turned
 * `angle` degrees about the support's own x or y axis (`about`) through its origin, then moved `offset` mm along the
 * turned normal. FITTED order (turn, then move along the new normal), said in words in the sketch card.
 */
const datumOffset = {
  offset: z.number().optional(),
  angle: z.number().optional(),
  about: z.enum(["x", "y"]).optional(),
};
export const SketchSupport = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("datum"), plane: z.enum(["XY", "XZ", "YZ"]), ...datumOffset }),
  z.object({ kind: z.literal("face"), ref: z.string(), ...datumOffset }),
]);
export type SketchSupport = z.infer<typeof SketchSupport>;

/**
 * The plane a support's offset and angle make from its base plane (Niulang D0151): turn `xDir` and the normal by
 * `angle`° about the base's x (`about: "x"`) or y axis (default), through its origin (Rodrigues' formula), then move
 * the origin `offset` mm along the turned normal. No offset or angle: the base plane as it is.
 */
export function datumPlane(base: { origin: Vec3; normal: Vec3; xDir: Vec3 }, sup: { offset?: number; angle?: number; about?: "x" | "y" }): { origin: Vec3; normal: Vec3; xDir: Vec3 } {
  const { origin, normal: n, xDir: x } = base;
  const y: Vec3 = [n[1] * x[2] - n[2] * x[1], n[2] * x[0] - n[0] * x[2], n[0] * x[1] - n[1] * x[0]];
  const k = sup.about === "x" ? x : y;
  const a = ((sup.angle ?? 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const turn = (v: Vec3): Vec3 => {
    const kv = k[0] * v[0] + k[1] * v[1] + k[2] * v[2];
    const kx: Vec3 = [k[1] * v[2] - k[2] * v[1], k[2] * v[0] - k[0] * v[2], k[0] * v[1] - k[1] * v[0]];
    return [0, 1, 2].map((i) => v[i]! * c + kx[i]! * s + k[i]! * kv * (1 - c)) as Vec3;
  };
  const normal = a ? turn(n) : n, xDir = a ? turn(x) : x;
  const d = sup.offset ?? 0;
  return { origin: [0, 1, 2].map((i) => origin[i]! + d * normal[i]!) as Vec3, normal, xDir };
}

/** The datum planes, as FreeCAD's body origin (XY: normal +z; XZ: normal −y, x along x; YZ: normal +x, x along y). */
export const DATUM_PLANES: Record<"XY" | "XZ" | "YZ", { origin: Vec3; normal: Vec3; xDir: Vec3 }> = {
  XY: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] },
  XZ: { origin: [0, 0, 0], normal: [0, -1, 0], xDir: [1, 0, 0] },
  YZ: { origin: [0, 0, 0], normal: [1, 0, 0], xDir: [0, 1, 0] },
};

const SketchV2 = z.object({
  id: z.string(),
  kind: z.literal("sketch"),
  schemaVersion: z.literal(SKETCH_SCHEMA_VERSION),
  title: z.string().default("Sketch"),
  plane: SketchPlane.default({ origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }),
  support: SketchSupport.optional(),
  /** May be empty while it is being drawn (v2); a pad needs a closed profile (profileOf says so). */
  elements: z.array(SketchElement),
  constraints: z.array(SketchConstraint).default([]),
  /** External geometry (v3, D0094): read-only, from another sketch or the body. */
  external: z.array(ExternalElement).default([]),
  /** Text (v5, D0162): each one's outlines are elements with `text` set to its id. */
  texts: z.array(SketchText).default([]),
  provenance: z.looseObject({ by: z.string() }).optional(),
}).superRefine((sk, ctx) => {
  const own = new Set(sk.elements.map((e) => e.id));
  for (const x of sk.external) if (own.has(x.id)) ctx.addIssue({ code: "custom", message: `external element id ${x.id} is also an element's id`, path: ["external"] });
  for (const t of sk.texts) if (own.has(t.id) || sk.external.some((x) => x.id === t.id)) ctx.addIssue({ code: "custom", message: `text id ${t.id} is also an element's id`, path: ["texts"] });
  for (const e of sk.elements) if (e.type === "ellipse" && e.minor > e.major + 1e-9) ctx.addIssue({ code: "custom", message: `ellipse ${e.id}: its minor radius (${e.minor}) is more than its major (${e.major}); swap them and turn it 90°`, path: ["elements"] });
});

/**
 * Older sketches, migrated one version at a time (Zhinü D0013): v1 → v2 gains an empty constraint list (v1 had
 * no points, construction, support or constraints); v2 → v3 gains an empty external list (D0094).
 */
export function migrateSketch(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return raw;
  let r = raw as { schemaVersion?: unknown; [k: string]: unknown };
  if (r.schemaVersion === 1) r = { ...r, schemaVersion: 2, constraints: [] };
  if (r.schemaVersion === 2) r = { ...r, schemaVersion: 3, external: [] };
  if (r.schemaVersion === 3) r = { ...r, schemaVersion: 4 }; // v4 only added optional offset / angle on the support
  if (r.schemaVersion === 4) r = { ...r, schemaVersion: 5, texts: [] }; // v5: ellipses (new elements only) and texts
  if (r.schemaVersion === 5) r = { ...r, schemaVersion: 6 }; // v6 only added the optional `expr` on constraints (D0196)
  return r;
}

/** A sketch node, read through the migration (Zhinü D0013): stored v1 and v2 sketches parse as v3. */
export const Sketch = z.preprocess(migrateSketch, SketchV2);
export type Sketch = z.infer<typeof SketchV2>;
export type SketchInput = z.input<typeof SketchV2>;
/** A sketch as a command takes it: the id, kind and version may be left out (the command fills them in). */
export type SketchDraft = Omit<SketchInput, "id" | "kind" | "schemaVersion"> & Partial<Pick<SketchInput, "id" | "kind" | "schemaVersion">>;

/** Read a sketch, migrating older versions (v1 … v5 → v6). */
export function parseSketch(raw: unknown): Sketch {
  const v = (raw as { schemaVersion?: unknown } | null)?.schemaVersion;
  if (v !== undefined && v !== 1 && v !== 2 && v !== 3 && v !== 4 && v !== 5 && v !== SKETCH_SCHEMA_VERSION) throw new Error(`sketch schemaVersion ${String(v)} isn't known here (this build reads 1 to ${SKETCH_SCHEMA_VERSION})`);
  return Sketch.parse({ kind: "sketch", ...(raw as object), schemaVersion: v ?? SKETCH_SCHEMA_VERSION }) as Sketch;
}

/** Endpoints closer than this (mm) are the same point. */
export const SKETCH_TOL = 1e-6;

/** One element walked in a direction: `reversed` means from its `to` to its `from`. */
export interface LoopStep {
  element: string;
  reversed: boolean;
}

export interface Loop {
  steps: LoopStep[];
  /** Signed area in the plane's (x, y), walking the steps in order: positive = counter-clockwise. */
  signedArea: number;
  perimeter: number;
  /** Nesting depth: 0 outer material, 1 a hole in it, 2 material in that hole, … */
  depth: number;
  /** The loop it sits directly inside (index), if any. */
  parent?: number;
  /** Points along the loop (arcs as short chords), for nesting and drawing. */
  polyline: Vec2[];
}

/** A face to extrude: one material loop and the holes directly in it. Steps oriented: outer CCW, holes CW. */
export interface Region {
  outer: Loop;
  holes: Loop[];
  /** Net area: outer minus holes (mm²). */
  area: number;
}

export interface Profile {
  loops: Loop[];
  regions: Region[];
  /** Net area of all regions. */
  area: number;
}

const sub2 = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
const len2 = (a: Vec2) => Math.hypot(a[0], a[1]);
const near = (a: Vec2, b: Vec2, tol: number) => len2(sub2(a, b)) <= tol;

/** An arc's radius, start angle and signed sweep (radians; positive CCW, in (0, 2π]). */
export function arcGeometry(e: Extract<SketchElement, { type: "arc" }>): { radius: number; start: number; sweep: number } {
  const r0 = len2(sub2(e.from, e.center)), r1 = len2(sub2(e.to, e.center));
  if (r0 < SKETCH_TOL) throw new Error(`arc ${e.id}: its start is on its center`);
  if (Math.abs(r0 - r1) > Math.max(1e-4, 1e-6 * r0)) throw new Error(`arc ${e.id}: start and end aren't the same distance from the center (${r0.toFixed(4)} and ${r1.toFixed(4)} mm)`);
  const a0 = Math.atan2(e.from[1] - e.center[1], e.from[0] - e.center[0]);
  const a1 = Math.atan2(e.to[1] - e.center[1], e.to[0] - e.center[0]);
  let sweep = a1 - a0;
  if (e.ccw) { while (sweep <= 1e-12) sweep += 2 * Math.PI; } else { while (sweep >= -1e-12) sweep -= 2 * Math.PI; }
  return { radius: r0, start: a0, sweep };
}

/** A point on an arc at fraction t of its sweep. */
export function arcPoint(e: Extract<SketchElement, { type: "arc" }>, t: number): Vec2 {
  const { radius, start, sweep } = arcGeometry(e);
  const a = start + t * sweep;
  return [e.center[0] + radius * Math.cos(a), e.center[1] + radius * Math.sin(a)];
}

/** A spline's control points, ends included (Niulang D0153). */
export const splineControl = (e: { from: Vec2; to: Vec2; poles: Vec2[] }): Vec2[] => [e.from, ...e.poles, e.to];
/** A spline's degree: cubic from 4 control points, else one less than their count. */
export const splineDegree = (e: { poles: Vec2[] }) => Math.min(3, e.poles.length + 1);
/** Its clamped uniform knot vector (distinct knots and their multiplicities), as OCCT and FreeCAD take them. */
export function splineKnots(e: { poles: Vec2[] }): { knots: number[]; mults: number[] } {
  const n = e.poles.length + 2, p = splineDegree(e), spans = n - p;
  const knots = Array.from({ length: spans + 1 }, (_, i) => i / spans);
  return { knots, mults: knots.map((_, i) => (i === 0 || i === spans ? p + 1 : 1)) };
}
/**
 * A spline's points by parameter t in [0, 1] (de Boor's algorithm): its knots are laid out once, so many points of one
 * spline cost little (a gear's outline has hundreds of splines, each measured at thousands of points; batch 43 n2).
 */
export function splineSampler(e: { from: Vec2; to: Vec2; poles: Vec2[] }): (t: number) => Vec2 {
  const P = splineControl(e), p = splineDegree(e), n = P.length;
  const { knots, mults } = splineKnots(e);
  const U = knots.flatMap((k, i) => Array<number>(mults[i]!).fill(k));
  const X = new Float64Array(p + 1), Y = new Float64Array(p + 1);
  return (t) => {
    const u = Math.min(Math.max(t, 0), 1);
    let k = p;
    while (k < n - 1 && U[k + 1]! <= u) k++;
    for (let j = 0; j <= p; j++) { const q = P[j + k - p]!; X[j] = q[0]; Y[j] = q[1]; }
    for (let r = 1; r <= p; r++) {
      for (let j = p; j >= r; j--) {
        const i = j + k - p, den = U[i + p - r + 1]! - U[i]!;
        const a = den ? (u - U[i]!) / den : 0;
        X[j] = (1 - a) * X[j - 1]! + a * X[j]!;
        Y[j] = (1 - a) * Y[j - 1]! + a * Y[j]!;
      }
    }
    return [X[p]!, Y[p]!];
  };
}
/** A point on a spline at parameter t in [0, 1]. */
export const splinePoint = (e: { from: Vec2; to: Vec2; poles: Vec2[] }, t: number): Vec2 => splineSampler(e)(t);

/** A spline's length and centre of mass along its length (sketch mm), by a fine polyline (D0153; to 1e-7 for naming). */
export function splineMeasure(e: { from: Vec2; to: Vec2; poles: Vec2[] }): { length: number; centroid: Vec2 } {
  const n = 8000, at = splineSampler(e), spans = splineKnots(e).knots.length - 1;
  let [px, py] = at(0), length = 0, cx = 0, cy = 0, span = -1, c: number[][] = [];
  for (let i = 1; i <= n; i++) {
    // Each span is one cubic (or lower): its coefficients from four places on it, then every other place by Horner's rule.
    const u = (i / n) * spans, j = Math.min(spans - 1, Math.floor(u));
    if (j !== span) {
      span = j;
      const f = [0, 1, 2, 3].map((k) => at((j + (k + 0.5) / 4) / spans));
      c = [0, 1].map((d) => {
        const [y0, y1, y2, y3] = f.map((q) => q[d]!) as [number, number, number, number];
        const d1 = y1 - y0, d2 = (y2 - 2 * y1 + y0) / 2, d3 = (y3 - 3 * y2 + 3 * y1 - y0) / 6; // in s = 4 t − ½
        return [y0, d1 - d2 + 2 * d3, d2 - 3 * d3, d3];
      });
    }
    const s = 4 * (u - j) - 0.5, X = c[0]!, Y = c[1]!;
    const x = X[0]! + s * (X[1]! + s * (X[2]! + s * X[3]!)), y = Y[0]! + s * (Y[1]! + s * (Y[2]! + s * Y[3]!));
    const dx = x - px, dy = y - py, l = Math.sqrt(dx * dx + dy * dy);
    length += l;
    cx += ((px + x) / 2) * l;
    cy += ((py + y) / 2) * l;
    px = x;
    py = y;
  }
  return { length, centroid: [cx / length, cy / length] };
}

/** A point on an ellipse at parameter θ (radians): centre + major·cos θ along its axis + minor·sin θ across it. */
export function ellipsePoint(e: { center: Vec2; major: number; minor: number; angle: number }, t: number): Vec2 {
  const a = (e.angle * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const u = e.major * Math.cos(t), v = e.minor * Math.sin(t);
  return [e.center[0] + u * c - v * s, e.center[1] + u * s + v * c];
}
/** An ellipse's circumference (Gauss–Kummer series to 1e-12 relative, plenty for naming). */
export function ellipsePerimeter(e: { major: number; minor: number }): number {
  const h = ((e.major - e.minor) / (e.major + e.minor)) ** 2;
  let sum = 1, term = 1;
  for (let n = 1; n < 60; n++) {
    term *= ((0.5 - (n - 1)) / n);
    const add = term * term * h ** n;
    sum += add;
    if (Math.abs(add) < 1e-16) break;
  }
  return Math.PI * (e.major + e.minor) * sum;
}

/** An element's length (sketch mm): lines, circles, arcs exactly; splines by `splineMeasure`. */
export function elementLength(e: ProfileElement): number {
  if (e.type === "line") return Math.hypot(e.to[0] - e.from[0], e.to[1] - e.from[1]);
  if (e.type === "circle") return 2 * Math.PI * e.radius;
  if (e.type === "ellipse") return ellipsePerimeter(e);
  if (e.type === "spline") return splineMeasure(e).length;
  const g = arcGeometry(e);
  return Math.abs(g.sweep) * g.radius;
}

const ends = (e: ProfileElement): [Vec2, Vec2] | undefined => (e.type === "circle" || e.type === "ellipse" ? undefined : [e.from, e.to]);

/** Signed area swept from the origin by walking an element (Green's theorem), and its length. */
function contribution(e: ProfileElement, reversed: boolean): { area: number; length: number } {
  if (e.type === "line") {
    const [a, b] = reversed ? [e.to, e.from] : [e.from, e.to];
    return { area: (a[0] * b[1] - b[0] * a[1]) / 2, length: len2(sub2(b, a)) };
  }
  if (e.type === "circle") {
    const a = Math.PI * e.radius * e.radius;
    return { area: reversed ? -a : a, length: 2 * Math.PI * e.radius };
  }
  if (e.type === "ellipse") {
    const a = Math.PI * e.major * e.minor;
    return { area: reversed ? -a : a, length: ellipsePerimeter(e) };
  }
  if (e.type === "spline") {
    // Sampled finely (D0153): area and length of its polyline.
    const pts = polylineOf(e, reversed);
    let area = 0, length = 0;
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1]!, pts[i]!];
      area += (a[0] * b[1] - b[0] * a[1]) / 2;
      length += len2(sub2(b, a));
    }
    return { area, length };
  }
  const { radius: r, start, sweep: s0 } = arcGeometry(e);
  const sweep = reversed ? -s0 : s0;
  const a0 = reversed ? start + s0 : start;
  const [cx, cy] = e.center;
  // ½∮(x dy − y dx) along x = cx + r cos θ, y = cy + r sin θ, θ from a0 over sweep
  const a1 = a0 + sweep;
  const area = 0.5 * (r * r * sweep + cx * r * (Math.sin(a1) - Math.sin(a0)) - cy * r * (Math.cos(a1) - Math.cos(a0)));
  return { area, length: Math.abs(sweep) * r };
}

function polylineOf(e: ProfileElement, reversed: boolean): Vec2[] {
  if (e.type === "line") return reversed ? [e.to, e.from] : [e.from, e.to];
  if (e.type === "circle") {
    const n = 64;
    const pts = Array.from({ length: n + 1 }, (_, i): Vec2 => [e.center[0] + e.radius * Math.cos((2 * Math.PI * i) / n), e.center[1] + e.radius * Math.sin((2 * Math.PI * i) / n)]);
    return reversed ? pts.reverse() : pts;
  }
  if (e.type === "ellipse") {
    const n = 96;
    const pts = Array.from({ length: n + 1 }, (_, i) => ellipsePoint(e, (2 * Math.PI * i) / n));
    return reversed ? pts.reverse() : pts;
  }
  if (e.type === "spline") {
    // A text's quadratic pieces (D0162) are short and gentle: fewer samples keep a line of text quick to check.
    const n = e.text ? 24 : 400, at = splineSampler(e);
    const pts = Array.from({ length: n + 1 }, (_, i) => at(i / n));
    return reversed ? pts.reverse() : pts;
  }
  const n = Math.max(4, Math.ceil(Math.abs(arcGeometry(e).sweep) / (Math.PI / 32)));
  const pts = Array.from({ length: n + 1 }, (_, i) => arcPoint(e, i / n));
  return reversed ? pts.reverse() : pts;
}

function pointInPolygon(p: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const yi = poly[i]![1], yj = poly[j]![1];
    if (yi > p[1] === yj > p[1]) continue;
    const xi = poly[i]![0], xj = poly[j]![0];
    if (p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function segmentsCross(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const o = (p: Vec2, q: Vec2, r: Vec2) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
  const eps = 1e-9;
  return ((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) && ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps));
}

/**
 * Chain a sketch's elements into closed loops, nest them and orient them.
 * Throws a readable error for an open profile, a dangling or branching
 * element, crossing loops, or loops that touch.
 */
export function profileOf(sketchIn: Sketch): Profile {
  const sketch = { ...sketchIn, elements: profileElements(sketchIn) };
  if (!sketch.elements.length) throw new Error("the sketch has no profile: only points or construction geometry");
  const byId = new Map<string, ProfileElement>();
  for (const e of sketch.elements) {
    if (byId.has(e.id)) throw new Error(`element id ${e.id} is used twice`);
    if (e.type === "line" && near(e.from, e.to, SKETCH_TOL)) throw new Error(`line ${e.id} has zero length`);
    if (e.type === "arc") arcGeometry(e);
    byId.set(e.id, e);
  }
  const loops: Omit<Loop, "depth" | "parent">[] = [];
  const used = new Set<string>();
  for (const e of sketch.elements) {
    if (used.has(e.id)) continue;
    used.add(e.id);
    if (e.type === "circle" || e.type === "ellipse") {
      loops.push({ steps: [{ element: e.id, reversed: false }], signedArea: 0, perimeter: 0, polyline: polylineOf(e, false) });
      continue;
    }
    const steps: LoopStep[] = [{ element: e.id, reversed: false }];
    const start = e.from;
    let at = e.to;
    while (!near(at, start, SKETCH_TOL)) {
      const next = sketch.elements.filter((x) => !used.has(x.id) && ends(x) && (near(ends(x)![0], at, SKETCH_TOL) || near(ends(x)![1], at, SKETCH_TOL)));
      if (!next.length) throw new Error(`the profile isn't closed: nothing continues from (${at[0]}, ${at[1]}) after ${steps.at(-1)!.element}`);
      if (next.length > 1) throw new Error(`the profile branches at (${at[0]}, ${at[1]}): ${next.map((x) => x.id).join(", ")} all start there`);
      const n = next[0]!;
      used.add(n.id);
      const [f, t] = ends(n)!;
      const reversed = !near(f, at, SKETCH_TOL);
      steps.push({ element: n.id, reversed });
      at = reversed ? f : t;
    }
    loops.push({ steps, signedArea: 0, perimeter: 0, polyline: [] });
  }
  for (const l of loops) {
    let area = 0, length = 0;
    const poly: Vec2[] = [];
    for (const s of l.steps) {
      const c = contribution(byId.get(s.element)!, s.reversed);
      area += c.area;
      length += c.length;
      const pts = polylineOf(byId.get(s.element)!, s.reversed);
      poly.push(...(poly.length ? pts.slice(1) : pts));
    }
    l.signedArea = area;
    l.perimeter = length;
    l.polyline = poly;
    if (Math.abs(area) < 1e-9) throw new Error(`a loop (${l.steps.map((s) => s.element).join(", ")}) encloses no area`);
  }
  // Loops must not cross or touch each other (FreeCAD: "Intersecting sketch entities … are not allowed").
  const boxOf = (pl: Vec2[]) => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const [x, y] of pl) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); } return [x0, y0, x1, y1] as const; };
  const boxes = loops.map((l) => boxOf(l.polyline));
  for (let i = 0; i < loops.length; i++) {
    for (let j = i + 1; j < loops.length; j++) {
      // Loops whose boxes don't overlap can't cross (a line of text has many small loops, D0162).
      const [p, q] = [boxes[i]!, boxes[j]!];
      if (p[2] < q[0] - 1e-9 || q[2] < p[0] - 1e-9 || p[3] < q[1] - 1e-9 || q[3] < p[1] - 1e-9) continue;
      const a = loops[i]!.polyline, b = loops[j]!.polyline;
      const msg = `loops ${loops[i]!.steps[0]!.element}… and ${loops[j]!.steps[0]!.element}… cross`;
      const [bx0, by0, bx1, by1] = q;
      for (let s = 0; s + 1 < a.length; s++) {
        // A piece outside the other loop's box can't cross it (a gear's bore against its thousands of outline pieces).
        const [c, d] = [a[s]!, a[s + 1]!];
        if ((c[0] < bx0 && d[0] < bx0) || (c[0] > bx1 && d[0] > bx1) || (c[1] < by0 && d[1] < by0) || (c[1] > by1 && d[1] > by1)) continue;
        for (let k = 0; k + 1 < b.length; k++) if (segmentsCross(c, d, b[k]!, b[k + 1]!)) throw new Error(msg);
      }
      // Crossings exactly through a vertex aren't strict crossings: a loop with points both inside and outside the other crosses it too.
      for (const [x, y, box] of [[a, b, boxes[j]!], [b, a, boxes[i]!]] as const) {
        const inside = x.map((pt) => pt[0] >= box[0]! && pt[0] <= box[2]! && pt[1] >= box[1]! && pt[1] <= box[3]! && pointInPolygon(pt, y));
        if (inside.some(Boolean) && inside.some((v) => !v)) throw new Error(msg);
      }
    }
  }
  // Nesting: who contains whom (a loop's first point is inside the other's polygon); parent = the smallest container.
  const abs = loops.map((l) => Math.abs(l.signedArea));
  const nested: Loop[] = loops.map((l, i) => {
    const containers = loops.map((o, j) => ({ j, o })).filter(({ j, o }) => j !== i && abs[j]! > abs[i]! && pointInPolygon(l.polyline[0]!, o.polyline));
    const parent = containers.sort((x, y) => abs[x.j]! - abs[y.j]!)[0]?.j;
    return { ...l, depth: containers.length, ...(parent !== undefined ? { parent } : {}) };
  });
  // Orient: material loops counter-clockwise, holes clockwise (seen from the plane's normal).
  const oriented = nested.map((l) => {
    const wantCcw = l.depth % 2 === 0;
    if (l.signedArea > 0 === wantCcw) return l;
    return { ...l, steps: [...l.steps].reverse().map((s) => ({ element: s.element, reversed: !s.reversed })), signedArea: -l.signedArea, polyline: [...l.polyline].reverse() };
  });
  const regions: Region[] = oriented.flatMap((l, i) => {
    if (l.depth % 2) return [];
    const holes = oriented.filter((h) => h.parent === i);
    return [{ outer: l, holes, area: l.signedArea + holes.reduce((s, h) => s + h.signedArea, 0) }];
  });
  return { loops: oriented, regions, area: regions.reduce((s, r) => s + r.area, 0) };
}

/** The plane's y direction (normal × x) and unit vectors, checked. */
export function planeFrame(p: SketchPlane): { origin: Vec3; x: Vec3; y: Vec3; n: Vec3 } {
  const unit = (v: Vec3, what: string): Vec3 => {
    const l = Math.hypot(...v);
    if (l < 1e-12) throw new Error(`the sketch plane's ${what} is zero`);
    return [v[0] / l, v[1] / l, v[2] / l];
  };
  const n = unit(p.normal, "normal");
  const x0 = unit(p.xDir, "x direction");
  const d = x0[0] * n[0] + x0[1] * n[1] + x0[2] * n[2];
  if (Math.abs(d) > 1e-9) throw new Error("the sketch plane's x direction isn't perpendicular to its normal");
  const y: Vec3 = [n[1] * x0[2] - n[2] * x0[1], n[2] * x0[0] - n[0] * x0[2], n[0] * x0[1] - n[1] * x0[0]];
  return { origin: p.origin, x: x0, y, n };
}

/** A sketch point in 3D. */
export function toPlane(p: SketchPlane, [u, v]: Vec2): Vec3 {
  const f = planeFrame(p);
  return [f.origin[0] + u * f.x[0] + v * f.y[0], f.origin[1] + u * f.x[1] + v * f.y[1], f.origin[2] + u * f.x[2] + v * f.y[2]];
}

/** A rectangle with optional round holes: the sketch most tests and the app's quick form start from. */
export function rectangleSketch(o: { id: string; title?: string; width: number; height: number; at?: Vec2; holes?: { center: Vec2; diameter: number }[]; plane?: SketchPlane }): Sketch {
  const [x, y] = o.at ?? [0, 0];
  const { width: w, height: h } = o;
  return parseSketch({
    id: o.id, kind: "sketch", schemaVersion: SKETCH_SCHEMA_VERSION, title: o.title ?? `Rectangle ${w} × ${h}`,
    ...(o.plane ? { plane: o.plane } : {}),
    elements: [
      { id: "bottom", type: "line", from: [x, y], to: [x + w, y] },
      { id: "right", type: "line", from: [x + w, y], to: [x + w, y + h] },
      { id: "top", type: "line", from: [x + w, y + h], to: [x, y + h] },
      { id: "left", type: "line", from: [x, y + h], to: [x, y] },
      ...(o.holes ?? []).map((hole, i) => ({ id: `hole${i + 1}`, type: "circle" as const, center: hole.center, radius: hole.diameter / 2 })),
    ],
  });
}
