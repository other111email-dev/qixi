/**
 * Niulang's 2D constraint solver (Niulang D0036): our own, in TypeScript,
 * portable (Zhinü D0019), so it runs in the app while a point is dragged and
 * on the server for every command. Small dense linear algebra: sketches have
 * tens to a few hundred unknowns.
 *
 * What it reimplements (read, never copied; FreeCAD 1.1.4 is LGPL):
 *  - **Unknowns** as FreeCAD's Sketcher (src/Mod/Sketcher/App/Sketch.cpp,
 *    `Sketch::addGeometry` and friends): a point is x, y; a line its two
 *    endpoints; a circle its centre and radius; an arc its centre and two
 *    endpoints with one built-in equation (both ends the same distance from
 *    the centre), so a free arc has 5 degrees of freedom as in FreeCAD (centre,
 *    radius, two angles: `addArc` + its ArcRules). The origin and the axes are
 *    fixed, not unknowns (FreeCAD's root point and H/V axes, GeoId −1/−2).
 *    External geometry (sketch v3, Niulang D0094) is fixed too: its points
 *    and radii are constants, as Sketch.cpp `Sketch::setUpSketch` adds the
 *    externals with `fixed = true` (their parameters go to FixParameters,
 *    no arc rules); constraints on it are added like any other.
 *  - **Constraint equations** (planegcs/Constraints.cpp, the `error()` of
 *    each Constraint class, and GCS.cpp `System::addConstraint…`): coincident
 *    = x and y equal; horizontal/vertical = y or x equal; parallel and
 *    perpendicular = the normalised cross and dot product of the directions;
 *    tangent line–circle = centre-to-line distance minus radius, circle–circle =
 *    centre distance minus (r1 + r2), or |r1 − r2| inside; equal = lengths or
 *    radii equal; symmetric about a line = the joining segment perpendicular to
 *    it and its midpoint on it, about a point = the midpoint on it; distance
 *    point–line = the area / length form; angle = signed, line 2's direction
 *    against line 1's (atan2), in degrees here (FreeCAD stores radians).
 *  - **Degrees of freedom** (GCS.cpp `System::diagnose`): unknowns minus the
 *    rank of the Jacobian of all equations at the solution.
 *  - **Redundant and conflicting** (`System::identifyConflictingRedundantConstraints`):
 *    a constraint whose equations add no rank is redundant if it holds once
 *    the others are solved, conflicting if it doesn't. FreeCAD finds the groups
 *    from the R of a pivoted QR and drops one constraint per round by a
 *    popularity heuristic; here it is greedy in the sketch's order (the newest
 *    constraint is the one named), and the constraints it fights are found by
 *    taking each earlier one out in turn. FITTED: which one of a conflicting
 *    pair is named can differ from FreeCAD's choice.
 *  - **Solver**: Levenberg–Marquardt (one of FreeCAD's three, `System::solve_LM`;
 *    FreeCAD's default is DogLeg). Small steps first, so under-constrained
 *    geometry moves as little as it can, as in FreeCAD. Convergence 1e-10 on
 *    the squared error, as GCS's `convergence` default.
 *
 * Words, not glyphs (batch-12 UI guidance): every report says the status,
 * the degrees of freedom left and what can still move, and names the
 * constraints that conflict.
 */
import { DIMENSIONAL, parseSketch, type Sketch, type SketchConstraint, type SketchElement, type Vec2 } from "./sketch.ts";

// ── unknowns ─────────────────────────────────────────────────────────────────

/** Where a point's x lives: an index into the unknowns (plus `d`, for a text's outline riding on its anchor), or a constant. */
type Slot = { i: number; d?: number } | { c: number };
interface PointSlots { x: Slot; y: Slot }

interface Layout {
  n: number;
  x0: number[];
  points: Map<string, PointSlots>;
  radii: Map<string, Slot>;
  elements: Map<string, SketchElement>;
  /** Ids of external elements (fixed, v3): no unknowns, no arc rule, not listed as free. */
  external: Set<string>;
  /** Which element each unknown belongs to, and what it is ("start.x", "radius"). */
  owner: { element: string; what: string }[];
  /** Text anchors (v5, D0162): their ids; their outlines' points are offsets from them. */
  texts: Set<string>;
}

function layoutOf(sk: Sketch): Layout {
  const x0: number[] = [];
  const owner: Layout["owner"] = [];
  const points = new Map<string, PointSlots>();
  const radii = new Map<string, Slot>();
  const elements = new Map<string, SketchElement>();
  const add = (v: number, element: string, what: string): Slot => { x0.push(v); owner.push({ element, what }); return { i: x0.length - 1 }; };
  const pt = (key: string, p: Vec2, element: string, what: string) => points.set(key, { x: add(p[0], element, `${what}.x`), y: add(p[1], element, `${what}.y`) });
  points.set("origin", { x: { c: 0 }, y: { c: 0 } });
  // Text (D0162): the anchor is a point; every point of its outline is the anchor plus a fixed offset, so the outline
  // moves with it and adds no unknowns (a line of text has hundreds of points).
  const texts = new Set<string>();
  for (const t of sk.texts ?? []) { texts.add(t.id); pt(t.id, t.at, t.id, "anchor"); }
  const riding = (key: string, p: Vec2, text: string) => {
    const a = points.get(text);
    if (!a || !("i" in a.x) || !("i" in a.y)) throw new Error(`${key} belongs to text ${text}, which the sketch doesn't have`);
    const t = sk.texts.find((x) => x.id === text)!;
    points.set(key, { x: { i: a.x.i, d: p[0] - t.at[0] }, y: { i: a.y.i, d: p[1] - t.at[1] } });
  };
  for (const e of sk.elements) {
    if (elements.has(e.id) || ["origin", "x-axis", "y-axis"].includes(e.id) || texts.has(e.id)) throw new Error(`element id ${e.id} is used twice (or is a reserved name)`);
    elements.set(e.id, e);
    if ((e.type === "line" || e.type === "spline") && e.text) {
      riding(`${e.id}.start`, e.from, e.text); riding(`${e.id}.end`, e.to, e.text);
      if (e.type === "spline") e.poles.forEach((q, k) => riding(`${e.id}.p${k + 1}`, q, e.text!));
      continue;
    }
    if (e.type === "line") { pt(`${e.id}.start`, e.from, e.id, "start"); pt(`${e.id}.end`, e.to, e.id, "end"); }
    else if (e.type === "arc") { pt(`${e.id}.start`, e.from, e.id, "start"); pt(`${e.id}.end`, e.to, e.id, "end"); pt(`${e.id}.center`, e.center, e.id, "center"); }
    else if (e.type === "circle") { pt(`${e.id}.center`, e.center, e.id, "center"); radii.set(e.id, add(e.radius, e.id, "radius")); }
    else if (e.type === "spline") {
      // A spline's ends and inner control points are points like any other (D0153): `<id>.start`, `.end`, `.p1`…
      pt(`${e.id}.start`, e.from, e.id, "start"); pt(`${e.id}.end`, e.to, e.id, "end");
      e.poles.forEach((q, k) => pt(`${e.id}.p${k + 1}`, q, e.id, `p${k + 1}`));
    }
    else if (e.type === "ellipse") {
      // FreeCAD's unknowns (Sketch.cpp `Sketch::addEllipse`): centre, first focus (centre + c along the major axis,
      // c = √(a² − b²)) and the minor radius; the major radius is √(b² + |focus − centre|²).
      pt(`${e.id}.center`, e.center, e.id, "center");
      const a = (e.angle * Math.PI) / 180, c = Math.sqrt(Math.max(0, e.major * e.major - e.minor * e.minor));
      pt(`${e.id}.focus1`, [e.center[0] + c * Math.cos(a), e.center[1] + c * Math.sin(a)], e.id, "focus1");
      radii.set(e.id, add(e.minor, e.id, "minor"));
    }
    else pt(e.id, e.at, e.id, "point");
  }
  // External geometry (D0094): the same refs, held where it was projected.
  const external = new Set<string>();
  const fixedPt = (key: string, p: Vec2) => points.set(key, { x: { c: p[0] }, y: { c: p[1] } });
  for (const e of sk.external ?? []) {
    if (elements.has(e.id) || ["origin", "x-axis", "y-axis"].includes(e.id)) throw new Error(`element id ${e.id} is used twice (or is a reserved name)`);
    const { source: _s, missing: _m, ...geo } = e;
    elements.set(e.id, geo as SketchElement);
    external.add(e.id);
    if (e.type === "line" || e.type === "arc") { fixedPt(`${e.id}.start`, e.from); fixedPt(`${e.id}.end`, e.to); }
    if (e.type === "arc" || e.type === "circle") fixedPt(`${e.id}.center`, e.center);
    if (e.type === "circle") radii.set(e.id, { c: e.radius });
    if (e.type === "ellipse") {
      const a = (e.angle * Math.PI) / 180, c = Math.sqrt(Math.max(0, e.major * e.major - e.minor * e.minor));
      fixedPt(`${e.id}.center`, e.center);
      fixedPt(`${e.id}.focus1`, [e.center[0] + c * Math.cos(a), e.center[1] + c * Math.sin(a)]);
      radii.set(e.id, { c: e.minor });
    }
    if (e.type === "point") fixedPt(e.id, e.at);
  }
  return { n: x0.length, x0, points, radii, elements, external, owner, texts };
}

const val = (x: number[], s: Slot) => ("i" in s ? x[s.i]! + (s.d ?? 0) : s.c);

// ── references ───────────────────────────────────────────────────────────────

type P = (x: number[]) => Vec2;
interface Edge { kind: "line"; a: P; b: P }
interface Curve { kind: "curve"; c: P; r: (x: number[]) => number; element: string }

function resolvePoint(L: Layout, ref: string, where: string): P {
  const direct = L.points.get(ref);
  const s = direct ?? (() => {
    const e = L.elements.get(ref);
    if (e?.type === "circle" || e?.type === "arc") return L.points.get(`${ref}.center`);
    return undefined;
  })();
  if (!s) throw new Error(`${where}: ${ref} isn't a point (use <element>.start, .end, .center, a point's id or origin)`);
  return (x) => [val(x, s.x), val(x, s.y)];
}

function resolveEdge(L: Layout, ref: string, where: string): Edge | Curve {
  // A spline's first or last leg of its control polygon (D0153): the curve is tangent to it at that end, so making
  // it parallel (or perpendicular) to a line sets the end tangent, as FreeCAD's Sketcher does.
  const leg = /^(.+)\.(start|end)-leg$/.exec(ref);
  if (leg && L.elements.get(leg[1]!)?.type === "spline") {
    const sp = L.elements.get(leg[1]!) as Extract<SketchElement, { type: "spline" }>;
    const last = `p${sp.poles.length}`;
    return leg[2] === "start" ? { kind: "line", a: resolvePoint(L, `${leg[1]}.start`, where), b: resolvePoint(L, `${leg[1]}.p1`, where) } : { kind: "line", a: resolvePoint(L, `${leg[1]}.${last}`, where), b: resolvePoint(L, `${leg[1]}.end`, where) };
  }
  if (ref === "x-axis") return { kind: "line", a: () => [0, 0], b: () => [1, 0] };
  if (ref === "y-axis") return { kind: "line", a: () => [0, 0], b: () => [0, 1] };
  const e = L.elements.get(ref);
  if (!e) throw new Error(`${where}: there is no element ${ref}`);
  if (e.type === "line") return { kind: "line", a: resolvePoint(L, `${ref}.start`, where), b: resolvePoint(L, `${ref}.end`, where) };
  if (e.type === "circle") {
    const c = resolvePoint(L, `${ref}.center`, where), rs = L.radii.get(ref)!;
    return { kind: "curve", c, r: (x) => val(x, rs), element: ref };
  }
  if (e.type === "arc") {
    const c = resolvePoint(L, `${ref}.center`, where), s = resolvePoint(L, `${ref}.start`, where);
    return { kind: "curve", c, r: (x) => { const [cx, cy] = c(x), [sx, sy] = s(x); return Math.hypot(sx - cx, sy - cy); }, element: ref };
  }
  if (e.type === "ellipse") throw new Error(`${where}: ${ref} is an ellipse: use ${ref}.center, ${ref}.focus1, ${ref}.major or ${ref}.minor (radius / diameter), horizontal or vertical [${ref}] for its major axis, or pointOn [point, ${ref}]`);
  if (e.type === "spline") throw new Error(`${where}: ${ref} is a spline: use its ends, control points, or its end legs (${ref}.start-leg, ${ref}.end-leg) to set the tangent at an end`);
  throw new Error(`${where}: ${ref} is a point, not an edge`);
}

const isPointRef = (L: Layout, ref: string) => L.points.has(ref);
const isLineRef = (L: Layout, ref: string) => ref === "x-axis" || ref === "y-axis" || L.elements.get(ref)?.type === "line" || (/^(.+)\.(start|end)-leg$/.test(ref) && L.elements.get(ref.replace(/\.(start|end)-leg$/, ""))?.type === "spline");
const isCurveRef = (L: Layout, ref: string) => ["circle", "arc"].includes(L.elements.get(ref)?.type ?? "");
const isEllipse = (L: Layout, ref: string) => L.elements.get(ref)?.type === "ellipse";
/** An ellipse's radii from its unknowns (D0160): a = √(b² + |F₁ − C|²), b the minor radius. */
function ellipseOf(L: Layout, id: string, where: string) {
  const c = resolvePoint(L, `${id}.center`, where), f = resolvePoint(L, `${id}.focus1`, where), b = L.radii.get(id)!;
  const minor = (x: number[]) => val(x, b);
  const major = (x: number[]) => Math.hypot(minor(x), norm(sub(f(x), c(x))));
  return { c, f, minor, major };
}

/** Which refs each constraint type takes, in words (for errors and the agent tool's description). */
export const constraintShapes: Record<SketchConstraint["type"], string> = {
  coincident: "[point, point]",
  horizontal: "[line] or [point, point]",
  vertical: "[line] or [point, point]",
  parallel: "[line, line]",
  perpendicular: "[line, line]",
  tangent: "[line, circle|arc] or [circle|arc, circle|arc] (inside: true for one inside the other); a third ref, the point where they meet, makes it tangent there (as after a fillet)",
  equal: "[line, line] (lengths) or [circle|arc, circle|arc] (radii)",
  symmetric: "[point, point, line] or [point, point, point]",
  fix: "[point] with at: [x, y] (default: where it is now)",
  distance: "[line] (length), [point, point] or [point, line], value mm",
  distanceX: "[line] or [point, point], value mm (signed: second minus first)",
  distanceY: "[line] or [point, point], value mm (signed)",
  radius: "[circle|arc], value mm",
  diameter: "[circle|arc], value mm",
  angle: "[line] (from the x axis) or [line, line] (from the first to the second, counter-clockwise), value degrees",
  pointOn: "[point, line|circle|arc]",
};

type Eq = (x: number[]) => number;

const sub = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
const cross = (a: Vec2, b: Vec2) => a[0] * b[1] - a[1] * b[0];
const dot = (a: Vec2, b: Vec2) => a[0] * b[0] + a[1] * b[1];
const norm = (a: Vec2) => Math.hypot(a[0], a[1]);
const wrap = (a: number) => { let r = a % (2 * Math.PI); if (r > Math.PI) r -= 2 * Math.PI; if (r <= -Math.PI) r += 2 * Math.PI; return r; };
const DEG = Math.PI / 180;

/** Distance from p to the infinite line through a, b (FreeCAD's P2LDistance: area over length). */
function lineDist(x: number[], p: P, l: Edge) {
  const a = l.a(x), d = sub(l.b(x), a);
  return Math.abs(cross(d, sub(p(x), a))) / Math.max(norm(d), 1e-12);
}

/** The equations of one constraint (each should be 0). */
function equationsOf(L: Layout, c: SketchConstraint): Eq[] {
  const where = `constraint ${c.id} (${c.type})`;
  const r = c.refs;
  const want = (ok: boolean) => { if (!ok) throw new Error(`${where}: refs ${JSON.stringify(r)} don't fit; it takes ${constraintShapes[c.type]}`); };
  const needValue = () => { if (c.value === undefined || !Number.isFinite(c.value)) throw new Error(`${where} needs a value`); return c.value; };
  const pts = () => r.map((x) => resolvePoint(L, x, where));
  const line = (ref: string) => resolveEdge(L, ref, where) as Edge;
  const curve = (ref: string) => resolveEdge(L, ref, where) as Curve;
  switch (c.type) {
    case "coincident": {
      want(r.length === 2 && r.every((x) => isPointRef(L, x)));
      const [a, b] = pts();
      return [(x) => a!(x)[0] - b!(x)[0], (x) => a!(x)[1] - b!(x)[1]];
    }
    case "horizontal":
    case "vertical": {
      const k = c.type === "horizontal" ? 1 : 0;
      if (r.length === 1 && isEllipse(L, r[0]!)) { const el = ellipseOf(L, r[0]!, where); return [(x) => el.f(x)[k] - el.c(x)[k]]; } // its major axis
      if (r.length === 1) { want(isLineRef(L, r[0]!) && !r[0]!.endsWith("axis")); const l = line(r[0]!); return [(x) => l.b(x)[k] - l.a(x)[k]]; }
      want(r.length === 2 && r.every((x) => isPointRef(L, x)));
      const [a, b] = pts();
      return [(x) => b!(x)[k] - a!(x)[k]];
    }
    case "parallel":
    case "perpendicular": {
      want(r.length === 2 && r.every((x) => isLineRef(L, x)));
      const a = line(r[0]!), b = line(r[1]!);
      const f = c.type === "parallel" ? cross : dot;
      return [(x) => { const da = sub(a.b(x), a.a(x)), db = sub(b.b(x), b.a(x)); return f(da, db) / Math.max(norm(da) * norm(db), 1e-12); }];
    }
    case "tangent": {
      if (r.length === 3) {
        // Tangent where the two meet (FreeCAD's endpoint-to-endpoint tangency, Sketch.cpp `addTangentConstraint` with
        // points: the angle between the curves at that point is zero). The distance form below has a double root
        // there, so a fillet's joined ends use this one (Niulang D0159): the line square to the radius at the point,
        // or two circles' radii there in line.
        want(isCurveRef(L, r[1]!) && (isLineRef(L, r[0]!) || isCurveRef(L, r[0]!)) && isPointRef(L, r[2]!));
        const b = curve(r[1]!), p = resolvePoint(L, r[2]!, where);
        if (isLineRef(L, r[0]!)) { const l = line(r[0]!); return [(x) => { const d = sub(l.b(x), l.a(x)), q = sub(p(x), b.c(x)); return dot(d, q) / Math.max(norm(d) * norm(q), 1e-12); }]; }
        const a = curve(r[0]!);
        return [(x) => { const qa = sub(p(x), a.c(x)), qb = sub(p(x), b.c(x)); return cross(qa, qb) / Math.max(norm(qa) * norm(qb), 1e-12); }];
      }
      want(r.length === 2 && isCurveRef(L, r[1]!) && (isLineRef(L, r[0]!) || isCurveRef(L, r[0]!)));
      const b = curve(r[1]!);
      if (isLineRef(L, r[0]!)) { const l = line(r[0]!); return [(x) => lineDist(x, b.c, l) - b.r(x)]; }
      const a = curve(r[0]!);
      return [(x) => norm(sub(a.c(x), b.c(x))) - (c.inside ? Math.abs(a.r(x) - b.r(x)) : a.r(x) + b.r(x))];
    }
    case "equal": {
      want(r.length === 2 && (r.every((x) => isLineRef(L, x) && !x.endsWith("axis")) || r.every((x) => isCurveRef(L, x))));
      if (isLineRef(L, r[0]!)) { const a = line(r[0]!), b = line(r[1]!); return [(x) => norm(sub(a.b(x), a.a(x))) - norm(sub(b.b(x), b.a(x)))]; }
      const a = curve(r[0]!), b = curve(r[1]!);
      return [(x) => a.r(x) - b.r(x)];
    }
    case "symmetric": {
      want(r.length === 3 && isPointRef(L, r[0]!) && isPointRef(L, r[1]!) && (isLineRef(L, r[2]!) || isPointRef(L, r[2]!)));
      const a = resolvePoint(L, r[0]!, where), b = resolvePoint(L, r[1]!, where);
      const mid = (x: number[]): Vec2 => { const p = a(x), q = b(x); return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; };
      if (isPointRef(L, r[2]!)) { const m = resolvePoint(L, r[2]!, where); return [(x) => mid(x)[0] - m(x)[0], (x) => mid(x)[1] - m(x)[1]]; }
      const l = line(r[2]!);
      return [
        (x) => { const d = sub(l.b(x), l.a(x)); return dot(sub(b(x), a(x)), d) / Math.max(norm(d), 1e-12); },
        (x) => { const d = sub(l.b(x), l.a(x)); return cross(d, sub(mid(x), l.a(x))) / Math.max(norm(d), 1e-12); },
      ];
    }
    case "fix": {
      want(r.length === 1 && isPointRef(L, r[0]!));
      const p = resolvePoint(L, r[0]!, where);
      const at = c.at ?? p(L.x0);
      return [(x) => p(x)[0] - at[0], (x) => p(x)[1] - at[1]];
    }
    case "distance": {
      const v = needValue();
      if (v < 0) throw new Error(`${where}: a distance can't be negative (${v} mm)`);
      if (r.length === 1) { want(isLineRef(L, r[0]!) && !r[0]!.endsWith("axis")); const l = line(r[0]!); return [(x) => norm(sub(l.b(x), l.a(x))) - v]; }
      want(r.length === 2 && isPointRef(L, r[0]!) && (isPointRef(L, r[1]!) || isLineRef(L, r[1]!)));
      const a = resolvePoint(L, r[0]!, where);
      if (isLineRef(L, r[1]!)) { const l = line(r[1]!); return [(x) => lineDist(x, a, l) - v]; }
      const b = resolvePoint(L, r[1]!, where);
      return [(x) => norm(sub(b(x), a(x))) - v];
    }
    case "distanceX":
    case "distanceY": {
      const v = needValue(), k = c.type === "distanceX" ? 0 : 1;
      if (r.length === 1) { want(isLineRef(L, r[0]!) && !r[0]!.endsWith("axis")); const l = line(r[0]!); return [(x) => l.b(x)[k] - l.a(x)[k] - v]; }
      want(r.length === 2 && r.every((x) => isPointRef(L, x)));
      const [a, b] = pts();
      return [(x) => b!(x)[k] - a!(x)[k] - v];
    }
    case "radius":
    case "diameter": {
      const v = needValue();
      if (v <= 0) throw new Error(`${where}: a ${c.type} must be more than 0 mm (${v})`);
      const axis = r.length === 1 ? /^(.+)\.(major|minor)$/.exec(r[0]!) : null;
      if (axis && isEllipse(L, axis[1]!)) {
        // An ellipse's major or minor radius (FreeCAD dimensions its internal axis lines; here by words, D0160).
        const el = ellipseOf(L, axis[1]!, where), k = c.type === "diameter" ? 2 : 1, m = axis[2] === "major" ? el.major : el.minor;
        return [(x) => k * m(x) - v];
      }
      want(r.length === 1 && isCurveRef(L, r[0]!));
      const a = curve(r[0]!), k = c.type === "diameter" ? 2 : 1;
      return [(x) => k * a.r(x) - v];
    }
    case "angle": {
      const v = needValue() * DEG;
      want((r.length === 1 || r.length === 2) && r.every((x) => isLineRef(L, x)));
      const a = r.length === 1 ? line("x-axis") : line(r[0]!), b = line(r.at(-1)!);
      return [(x) => { const da = sub(a.b(x), a.a(x)), db = sub(b.b(x), b.a(x)); return wrap(Math.atan2(cross(da, db), dot(da, db)) - v); }];
    }
    case "pointOn": {
      if (r.length === 2 && isEllipse(L, r[1]!) && isPointRef(L, r[0]!)) {
        // On an ellipse: the distances to the two foci add up to the major diameter (F₂ = 2C − F₁).
        const p = resolvePoint(L, r[0]!, where), el = ellipseOf(L, r[1]!, where);
        return [(x) => { const C = el.c(x), F = el.f(x), F2: Vec2 = [2 * C[0] - F[0], 2 * C[1] - F[1]]; return norm(sub(p(x), F)) + norm(sub(p(x), F2)) - 2 * el.major(x); }];
      }
      want(r.length === 2 && isPointRef(L, r[0]!) && (isLineRef(L, r[1]!) || isCurveRef(L, r[1]!)));
      const p = resolvePoint(L, r[0]!, where);
      if (isLineRef(L, r[1]!)) {
        const l = line(r[1]!);
        return [(x) => { const a = l.a(x), d = sub(l.b(x), a); return cross(d, sub(p(x), a)) / Math.max(norm(d), 1e-12); }];
      }
      const k = curve(r[1]!);
      return [(x) => norm(sub(p(x), k.c(x))) - k.r(x)];
    }
  }
}

/** The built-in equations: an arc's two ends the same distance from its centre (FreeCAD's ArcRules). */
function internalEquations(L: Layout): { id: string; eqs: Eq[] }[] {
  const out: { id: string; eqs: Eq[] }[] = [];
  for (const e of L.elements.values()) {
    if (e.type !== "arc" || L.external.has(e.id)) continue;
    const c = resolvePoint(L, `${e.id}.center`, e.id), s = resolvePoint(L, `${e.id}.start`, e.id), t = resolvePoint(L, `${e.id}.end`, e.id);
    out.push({ id: `${e.id}:arc`, eqs: [(x) => norm(sub(t(x), c(x))) - norm(sub(s(x), c(x)))] });
  }
  return out;
}

// ── linear algebra (dense, small) ────────────────────────────────────────────

function jacobian(eqs: Eq[], x: number[]): number[][] {
  const J = eqs.map(() => new Array<number>(x.length).fill(0));
  const xp = [...x];
  for (let j = 0; j < x.length; j++) {
    const h = 1e-7 * Math.max(1, Math.abs(x[j]!));
    xp[j] = x[j]! + h;
    const fp = eqs.map((f) => f(xp));
    xp[j] = x[j]! - h;
    const fm = eqs.map((f) => f(xp));
    xp[j] = x[j]!;
    for (let i = 0; i < eqs.length; i++) J[i]![j] = (fp[i]! - fm[i]!) / (2 * h);
  }
  return J;
}

/** Solve A y = b (A square, symmetric positive definite after damping) by Gaussian elimination with partial pivoting. */
function solveLinear(A: number[][], b: number[]): number[] | undefined {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let k = 0; k < n; k++) {
    let p = k;
    for (let i = k + 1; i < n; i++) if (Math.abs(M[i]![k]!) > Math.abs(M[p]![k]!)) p = i;
    if (Math.abs(M[p]![k]!) < 1e-300) return undefined;
    [M[k], M[p]] = [M[p]!, M[k]!];
    for (let i = k + 1; i < n; i++) {
      const f = M[i]![k]! / M[k]![k]!;
      if (f) for (let j = k; j <= n; j++) M[i]![j]! -= f * M[k]![j]!;
    }
  }
  const y = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = M[i]![n]!;
    for (let j = i + 1; j < n; j++) s -= M[i]![j]! * y[j]!;
    y[i] = s / M[i]![i]!;
  }
  return y;
}

const sq = (v: number[]) => v.reduce((s, a) => s + a * a, 0);

/** Levenberg–Marquardt on F(x) = 0. Returns the end point and its squared error. */
function levenbergMarquardt(eqs: Eq[], x0: number[], maxIter = 200): { x: number[]; err: number; iterations: number } {
  let x = [...x0];
  if (!eqs.length || !x.length) return { x, err: sq(eqs.map((f) => f(x))), iterations: 0 };
  let F = eqs.map((f) => f(x));
  let err = sq(F);
  let mu = 1e-3;
  let it = 0;
  for (; it < maxIter && err > 1e-20; it++) {
    const J = jacobian(eqs, x);
    const n = x.length;
    // Solve in the smaller space: dx = Jᵀ (J Jᵀ + μI)⁻¹ (−F): the least-norm step, so free geometry moves as little as it can.
    const m = eqs.length;
    const JJt = Array.from({ length: m }, (_, i) => Array.from({ length: m }, (_, k) => { let s = 0; for (let j = 0; j < n; j++) s += J[i]![j]! * J[k]![j]!; return s; }));
    let improved = false;
    for (let tries = 0; tries < 30; tries++) {
      const A = JJt.map((row, i) => row.map((v, k) => (i === k ? v + mu * Math.max(1, v) : v)));
      const y = solveLinear(A, F.map((v) => -v));
      if (!y) { mu *= 10; continue; }
      const dx = Array.from({ length: n }, (_, j) => { let s = 0; for (let i = 0; i < m; i++) s += J[i]![j]! * y[i]!; return s; });
      const xn = x.map((v, j) => v + dx[j]!);
      const Fn = eqs.map((f) => f(xn));
      const en = sq(Fn);
      if (Number.isFinite(en) && en < err) {
        x = xn; F = Fn;
        const small = err - en < 1e-24 && sq(dx) < 1e-24;
        err = en;
        mu = Math.max(mu / 10, 1e-15);
        improved = true;
        if (small) it = maxIter;
        break;
      }
      mu *= 10;
    }
    if (!improved) break;
  }
  return { x, err, iterations: it };
}

/**
 * Orthonormal row basis, built row by row (modified Gram–Schmidt, twice): `add` says whether a row added rank.
 * Plain loops on Float64Arrays, in place (batch 35 s1): the same operations in the same order as the first
 * `reduce` / `map` version, so the same numbers, many times faster; it was 94 % of a first build's solve (the
 * floss pick's outline: 633 → 94 ms under load; Niulang D0113, "Later").
 */
class RowBasis {
  rows: Float64Array[] = [];
  readonly tol: number;
  constructor(tol = 1e-7) { this.tol = tol; }
  /** `r` minus its projection on every row (twice), in place. */
  private reduce(r: Float64Array): Float64Array {
    const n = r.length;
    for (let pass = 0; pass < 2; pass++) {
      for (const q of this.rows) {
        let d = 0;
        for (let j = 0; j < n; j++) d += r[j]! * q[j]!;
        for (let j = 0; j < n; j++) r[j] = r[j]! - d * q[j]!;
      }
    }
    return r;
  }
  residual(v: ArrayLike<number>): Float64Array { return this.reduce(Float64Array.from(v)); }
  /** ‖residual(v / ‖v‖)‖, without keeping the residual. */
  residualNorm(v: ArrayLike<number>): number {
    const nv = Math.sqrt(sqOf(v));
    const r = new Float64Array(v.length);
    for (let j = 0; j < r.length; j++) r[j] = v[j]! / nv;
    return Math.sqrt(sqOf(this.reduce(r)));
  }
  add(v: ArrayLike<number>): boolean {
    const nv = Math.sqrt(sqOf(v));
    if (nv < 1e-12) return false;
    const r = new Float64Array(v.length);
    for (let j = 0; j < r.length; j++) r[j] = v[j]! / nv;
    this.reduce(r);
    const nr = Math.sqrt(sqOf(r));
    if (nr < this.tol) return false;
    for (let j = 0; j < r.length; j++) r[j] = r[j]! / nr;
    this.rows.push(r);
    return true;
  }
}
function sqOf(v: ArrayLike<number>): number { let s = 0; for (let j = 0; j < v.length; j++) s += v[j]! * v[j]!; return s; }

// ── the report ───────────────────────────────────────────────────────────────

export type SolveStatus = "fully" | "under" | "over" | "failed";

export interface ConstraintIssue {
  constraint: string;
  /** Conflicting: it can't hold together with `with`. Redundant: it holds already because of `with`. */
  kind: "conflicting" | "redundant";
  with: string[];
  text: string;
}

export interface Freedom {
  element: string;
  /** What can still change, in words: "length", "angle", "position", "radius". */
  free: string[];
}

export interface SolveReport {
  status: SolveStatus;
  /** Unknowns minus the rank of the equations (FreeCAD's DoF). */
  dof: number;
  unknowns: number;
  equations: number;
  /** Squared error left (0 when solved; above 1e-10 means it didn't solve). */
  error: number;
  conflicting: ConstraintIssue[];
  redundant: ConstraintIssue[];
  /** Whole-sketch motions still free (slide in x, slide in y, rotate about the origin). */
  rigid: string[];
  /** Per element, what can still change. */
  free: Freedom[];
  /** One line in words, for the HUD, chat and agents. */
  text: string;
}

export interface SolveResult {
  /** The sketch with its geometry moved to the solution (constraints unchanged). Unsolved: as close as it got. */
  sketch: Sketch;
  report: SolveReport;
}

/** A label for a constraint in words: its name, else its type, refs and value. */
export function constraintLabel(c: SketchConstraint): string {
  const unit = c.type === "angle" ? "°" : " mm";
  const n = c.value !== undefined ? `${+c.value.toFixed(6)}${unit}` : "";
  // Bound to the part's parameters (D0196): "Width = plate_w (40 mm)".
  const v = c.value !== undefined && DIMENSIONAL.includes(c.type) ? (c.expr ? ` = ${c.expr} (${n.trim()})` : ` ${n}`) : "";
  return c.name ? `${c.name}${v}` : `${c.type}${v} (${c.refs.join(", ")})`;
}

function apply(sk: Sketch, L: Layout, x: number[]): Sketch {
  const P = (k: string): Vec2 => { const s = L.points.get(k)!; return [val(x, s.x), val(x, s.y)]; };
  const r9 = (v: number) => +v.toFixed(12);
  const R = (p: Vec2): Vec2 => [r9(p[0]), r9(p[1])];
  const elements = sk.elements.map((e): SketchElement => {
    if (e.type === "line") return { ...e, from: R(P(`${e.id}.start`)), to: R(P(`${e.id}.end`)) };
    if (e.type === "arc") return { ...e, from: R(P(`${e.id}.start`)), to: R(P(`${e.id}.end`)), center: R(P(`${e.id}.center`)) };
    if (e.type === "circle") return { ...e, center: R(P(`${e.id}.center`)), radius: r9(Math.abs(val(x, L.radii.get(e.id)!))) };
    if (e.type === "spline") return { ...e, from: R(P(`${e.id}.start`)), to: R(P(`${e.id}.end`)), poles: e.poles.map((_, k) => R(P(`${e.id}.p${k + 1}`))) };
    if (e.type === "ellipse") {
      const c = P(`${e.id}.center`), f = P(`${e.id}.focus1`), b = Math.abs(val(x, L.radii.get(e.id)!)), d = sub(f, c), fc = norm(d);
      // A circle-like ellipse (focus on the centre) keeps its stored direction (FreeCAD's has none then either).
      return { ...e, center: R(c), minor: r9(b), major: r9(Math.hypot(b, fc)), angle: fc > 1e-9 ? r9((Math.atan2(d[1], d[0]) * 180) / Math.PI) : e.angle };
    }
    return { ...e, at: R(P(e.id)) };
  });
  return { ...sk, elements, texts: (sk.texts ?? []).map((t) => ({ ...t, at: R(P(t.id)) })) };
}

/** What a set of elements can still do: tested by moving each measure along the free directions. */
function freedoms(L: Layout, basis: RowBasis, x: number[]): { rigid: string[]; free: Freedom[] } {
  const n = L.n;
  const freeAlong = (g: number[]) => {
    // A measure m can change when its gradient isn't in the row space of the equations.
    const ng = Math.sqrt(sq(g));
    if (ng < 1e-12) return false;
    return basis.residualNorm(g) > 1e-6;
  };
  const grad = (m: (x: number[]) => number) => {
    const g = new Array<number>(n).fill(0), xp = [...x];
    for (let j = 0; j < n; j++) { const h = 1e-7 * Math.max(1, Math.abs(x[j]!)); xp[j] = x[j]! + h; const a = m(xp); xp[j] = x[j]! - h; const b = m(xp); xp[j] = x[j]!; g[j] = (a - b) / (2 * h); }
    return g;
  };
  // A motion (a direction in the unknowns) is free when it is orthogonal to every equation row.
  const motionFree = (d: number[]) => { const nd = Math.sqrt(sq(d)); if (nd < 1e-12) return false; return basis.rows.every((q) => { let s = 0; for (let j = 0; j < q.length; j++) s += q[j]! * d[j]!; return Math.abs(s) / nd < 1e-6; }); };
  const tx = new Array<number>(n).fill(0), ty = new Array<number>(n).fill(0), rot = new Array<number>(n).fill(0);
  for (const s of L.points.values()) {
    if ("i" in s.x) { tx[s.x.i] = 1; rot[s.x.i] = -val(x, s.y); }
    if ("i" in s.y) { ty[s.y.i] = 1; rot[s.y.i] = val(x, s.x); }
  }
  const rigid = [motionFree(tx) && "slide in x", motionFree(ty) && "slide in y", motionFree(rot) && "turn about the origin"].filter((v): v is string => !!v);
  const free: Freedom[] = [];
  const P = (k: string) => { const s = L.points.get(k)!; return (x: number[]): Vec2 => [val(x, s.x), val(x, s.y)]; };
  for (const t of L.texts) {
    const p = P(t), what: string[] = [];
    if (freeAlong(grad((x) => p(x)[0]))) what.push("x");
    if (freeAlong(grad((x) => p(x)[1]))) what.push("y");
    if (what.length) free.push({ element: t, free: what });
  }
  for (const e of L.elements.values()) {
    if (L.external.has(e.id) || ((e.type === "line" || e.type === "spline") && e.text)) continue;
    const what: string[] = [];
    const test = (label: string, m: (x: number[]) => number) => { if (freeAlong(grad(m))) what.push(label); };
    if (e.type === "line") {
      const a = P(`${e.id}.start`), b = P(`${e.id}.end`);
      test("length", (x) => norm(sub(b(x), a(x))));
      test("angle", (x) => { const d = sub(b(x), a(x)); return Math.atan2(d[1], d[0]); });
      test("x position", (x) => (a(x)[0] + b(x)[0]) / 2);
      test("y position", (x) => (a(x)[1] + b(x)[1]) / 2);
    } else if (e.type === "circle" || e.type === "arc") {
      const c = P(`${e.id}.center`);
      if (e.type === "circle") { const rs = L.radii.get(e.id)!; test("radius", (x) => val(x, rs)); }
      else {
        const s = P(`${e.id}.start`), t = P(`${e.id}.end`);
        test("radius", (x) => norm(sub(s(x), c(x))));
        test("start angle", (x) => { const d = sub(s(x), c(x)); return Math.atan2(d[1], d[0]); });
        test("end angle", (x) => { const d = sub(t(x), c(x)); return Math.atan2(d[1], d[0]); });
      }
      test("centre x", (x) => c(x)[0]);
      test("centre y", (x) => c(x)[1]);
    } else if (e.type === "ellipse") {
      const el = ellipseOf(L, e.id, e.id);
      test("major radius", el.major);
      test("minor radius", el.minor);
      test("angle", (x) => { const d = sub(el.f(x), el.c(x)); return Math.atan2(d[1], d[0]); });
      test("centre x", (x) => el.c(x)[0]);
      test("centre y", (x) => el.c(x)[1]);
    } else if (e.type === "spline") {
      // Each of its points, in words (D0153): "start x", "p1 y", "end x"…
      const keys = ["start", ...e.poles.map((_, k) => `p${k + 1}`), "end"];
      for (const k of keys) {
        const p = P(`${e.id}.${k}`);
        test(`${k} x`, (x) => p(x)[0]);
        test(`${k} y`, (x) => p(x)[1]);
      }
    } else {
      const p = P(e.id);
      test("x", (x) => p(x)[0]);
      test("y", (x) => p(x)[1]);
    }
    if (what.length) free.push({ element: e.id, free: what });
  }
  return { rigid, free };
}

/**
 * Which kept groups a dependent constraint's rows could lean on (batch 35 s1): only those that test can say yes to.
 * When the kept rows are independent (each added rank), a row g in their span is g = Σ cᵢ Kᵢ (the normal
 * equations, solved once). The groups with a share in that sum are the candidates; if the candidates' rows alone
 * rebuild g to 1e-9 · ‖g‖, then g lies in the span of the rows without any other group k (100× inside RowBasis's
 * 1e-7), so the test would say no for k and k isn't asked. Otherwise (kept rows dependent, g not in their span,
 * the solve off) `undefined`: every group is asked, as before. Same answers, one solve instead of a basis per kept
 * constraint.
 */
function leaningOn(keptJ: number[][][], rank: number): (Jg: number[][]) => Set<number> | undefined {
  const K: number[][] = [];
  const groupOf: number[] = [];
  keptJ.forEach((rows, gi) => { for (const r of rows) { K.push(r); groupOf.push(gi); } });
  if (!K.length || rank !== K.length) return () => undefined;
  let G: number[][] | undefined;
  const norms = K.map((r) => Math.sqrt(sqOf(r)));
  return (Jg) => {
    G ??= K.map((a) => K.map((b) => { let s = 0; for (let j = 0; j < a.length; j++) s += a[j]! * b[j]!; return s; }));
    const out = new Set<number>();
    for (const g of Jg) {
      const ng = Math.sqrt(sqOf(g));
      if (ng < 1e-12) continue; // RowBasis.add refuses it for every k
      const c = solveLinear(G, K.map((r) => { let s = 0; for (let j = 0; j < r.length; j++) s += r[j]! * g[j]!; return s; }));
      if (!c || c.some((v) => !Number.isFinite(v))) return undefined;
      const w = new Map<number, number>();
      c.forEach((ci, i) => w.set(groupOf[i]!, (w.get(groupOf[i]!) ?? 0) + (Math.abs(ci) * norms[i]!) / ng));
      const mine = new Set([...w].filter(([, v]) => v > 1e-12).map(([gi]) => gi));
      // The certificate: g rebuilt from the candidates' rows alone. Then for any other group k, g is in the span of
      // the rows without k to 1e-9, whatever the conditioning of G, and RowBasis (1e-7) can't add it.
      const back = g.map((v, j) => { let s = v; for (let i = 0; i < K.length; i++) if (mine.has(groupOf[i]!)) s -= c[i]! * K[i]![j]!; return s; });
      if (!(Math.sqrt(sqOf(back)) <= 1e-9 * ng)) return undefined; // NaN fails the certificate too (batch 35 review)
      for (const gi of mine) out.add(gi);
    }
    return out;
  };
}

export interface SolveOptions {
  /** Points to pull toward a place (dragging): `{ point: "line1.end", to: [x, y] }`. They give way to the constraints. */
  drag?: { point: string; to: Vec2 }[];
}

/**
 * Solve a sketch: move its geometry so every constraint holds, count the
 * degrees of freedom left, and name redundant and conflicting constraints.
 * Throws only for a malformed constraint (wrong refs, missing value), with
 * the reason in words.
 */
export function solveSketch(input: Sketch, opts: SolveOptions = {}): SolveResult {
  const sk = parseSketch(input);
  const L = layoutOf(sk);
  const groups: { id: string; eqs: Eq[]; user: boolean }[] = [
    ...internalEquations(L).map((g) => ({ ...g, user: false })),
    ...sk.constraints.map((c) => ({ id: c.id, eqs: equationsOf(L, c), user: true })),
  ];
  const ids = new Set<string>();
  for (const c of sk.constraints) { if (ids.has(c.id)) throw new Error(`constraint id ${c.id} is used twice`); ids.add(c.id); }
  const byId = new Map(sk.constraints.map((c) => [c.id, c] as const));
  const label = (id: string) => (byId.get(id) ? constraintLabel(byId.get(id)!) : id);

  const all = groups.flatMap((g) => g.eqs);
  let { x, err } = levenbergMarquardt(all, L.x0);

  // Rank, greedily in order: which constraints add nothing.
  const rankOf = (gs: typeof groups, at: number[]) => {
    const J = jacobian(gs.flatMap((g) => g.eqs), at);
    const basis = new RowBasis();
    const dependent: string[] = [];
    let row = 0;
    for (const g of gs) {
      let added = 0;
      for (let k = 0; k < g.eqs.length; k++) if (basis.add(J[row + k]!)) added++;
      if (added < g.eqs.length && g.user) dependent.push(g.id);
      row += g.eqs.length;
    }
    return { basis, dependent };
  };
  let { basis, dependent } = rankOf(groups, x);

  const conflicting: ConstraintIssue[] = [];
  const redundant: ConstraintIssue[] = [];
  const solvedTol = 1e-10;
  if (dependent.length) {
    // Solve without the dependent ones; those that then fail are conflicting, the rest redundant.
    const kept = groups.filter((g) => !dependent.includes(g.id));
    const r2 = levenbergMarquardt(kept.flatMap((g) => g.eqs), err > solvedTol ? L.x0 : x);
    if (err > solvedTol || r2.err <= err) { x = r2.x; err = r2.err; }
    const at = x;
    const keptBasis = rankOf(kept, at).basis;
    // Each kept group's Jacobian rows, worked out once at `at` (before: once per kept constraint per dependent one).
    const keptJ: number[][][] = [];
    { const J = jacobian(kept.flatMap((g) => g.eqs), at); let row = 0; for (const g of kept) { keptJ.push(J.slice(row, row + g.eqs.length)); row += g.eqs.length; } }
    const leans = leaningOn(keptJ, keptBasis.rows.length);
    for (const id of dependent) {
      const g = groups.find((q) => q.id === id)!;
      const res = sq(g.eqs.map((f) => f(at)));
      // Which kept constraints it depends on: take each out; if this one then adds rank, it was leaning on it.
      const Jg = jacobian(g.eqs, at);
      const could = leans(Jg);
      const withIds = kept.filter((k, ki) => k.user && (!could || could.has(ki))).filter((k) => {
        // The others' rows, from the kept equations' one Jacobian (a row depends only on its own equation).
        const b = new RowBasis();
        for (const [ki, o] of kept.entries()) if (o !== k) for (const row of keptJ[ki]!) b.add(row);
        return Jg.some((row) => b.add(row));
      }).map((k) => k.id);
      void keptBasis;
      // No single one to blame (several together imply it): name those on the same geometry.
      const elementsOf = (c: SketchConstraint) => c.refs.map((r) => r.split(".")[0]!);
      const mine = byId.get(id) ? new Set(elementsOf(byId.get(id)!).filter((e) => e !== "origin" && !e.endsWith("axis"))) : new Set<string>();
      const touching = withIds.length ? [] : kept.filter((k) => k.user && byId.get(k.id) && elementsOf(byId.get(k.id)!).some((e) => mine.has(e))).map((k) => k.id);
      const names = withIds.length ? withIds.map(label).join(", ") : touching.length ? `the constraints on ${[...mine].join(", ")} (${touching.map(label).join(", ")})` : "the other constraints";
      if (res > solvedTol) conflicting.push({ constraint: id, kind: "conflicting", with: withIds, text: `${label(id)} conflicts with ${names}: remove one` });
      else redundant.push({ constraint: id, kind: "redundant", with: withIds, text: `${label(id)} is redundant: ${names} already hold it` });
    }
    err = sq(kept.flatMap((g) => g.eqs).map((f) => f(x)));
    basis = keptBasis;
  }

  // Dragging: pull points toward targets as far as the constraints let them (extra equations that give way).
  if (opts.drag?.length && err <= solvedTol) {
    const pulls: Eq[] = [];
    for (const d of opts.drag) {
      const p = resolvePoint(L, d.point, "drag");
      pulls.push((x) => p(x)[0] - d.to[0], (x) => p(x)[1] - d.to[1]);
    }
    const hard = groups.filter((g) => !conflicting.some((c) => c.constraint === g.id) && !redundant.some((c) => c.constraint === g.id)).flatMap((g) => g.eqs);
    // Pull rows that would fight the constraints are dropped (they add no rank on top of them).
    const J = jacobian([...hard, ...pulls], x);
    const b = new RowBasis();
    for (let i = 0; i < hard.length; i++) b.add(J[i]!);
    const freePulls = pulls.filter((_, k) => b.add(J[hard.length + k]!));
    const r = levenbergMarquardt([...hard, ...freePulls], x);
    if (sq(hard.map((f) => f(r.x))) <= solvedTol) x = r.x;
  }

  const dof = L.n - basis.rows.length;
  const { rigid, free } = freedoms(L, basis, x);
  const status: SolveStatus = conflicting.length ? "over" : err > solvedTol ? "failed" : dof > 0 ? "under" : "fully";
  const freeWords = [...rigid.map((r) => `the whole sketch can ${r}`), ...free.slice(0, 6).map((f) => `${f.element}: ${f.free.join(", ")}`)];
  const text =
    status === "over" ? `Over-constrained: ${conflicting.map((c) => c.text).join("; ")}.`
    : status === "failed" ? `Didn't solve (error ${err.toExponential(2)}): the constraints can't all hold with this geometry; try moving it closer first.`
    : status === "fully" ? `Fully constrained (0 degrees of freedom).${redundant.length ? ` Redundant: ${redundant.map((r) => r.text).join("; ")}.` : ""}`
    : `Under-constrained: ${dof} degree${dof === 1 ? "" : "s"} of freedom left (${freeWords.join("; ")}${free.length > 6 ? `; ${free.length - 6} more elements` : ""}).${redundant.length ? ` Redundant: ${redundant.map((r) => r.text).join("; ")}.` : ""}`;
  return {
    sketch: apply(sk, L, x),
    report: { status, dof, unknowns: L.n, equations: all.length, error: err, conflicting, redundant, rigid, free, text },
  };
}
