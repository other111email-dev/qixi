/**
 * Sketch editing tools (Niulang D0159): trim, extend, fillet and chamfer at a corner, offset of a chain, mirror and
 * patterns. Each one changes the geometry and keeps the constraints sensible: constraints on a point that goes away
 * are dropped or moved, a cut end gets a constraint to what cut it, and new geometry gets the constraints that make
 * it follow the old. Portable (Zhinü D0019); `editSketch` (sketch-edit.ts) applies them as ops, then solves.
 *
 * FreeCAD 1.1.4 is the reference for what each tool does (src/Mod/Sketcher/App/SketchObject.cpp: `trim`, `extend`,
 * `fillet`, `addSymmetric`, `addCopy`; src/Mod/Sketcher/Gui/DrawSketchHandlerOffset.h, DrawSketchHandlerFillet.h),
 * read for behaviour and reimplemented in our own words; never copied (LGPL). What each function cites and where we
 * differ is in its comment; anything worked out without the source is marked FITTED.
 */
import { arcGeometry, type Sketch, type SketchConstraint, type SketchElement, type Vec2 } from "./sketch.ts";

type Line = Extract<SketchElement, { type: "line" }>;
type Arc = Extract<SketchElement, { type: "arc" }>;
type Circle = Extract<SketchElement, { type: "circle" }>;
type Draft = Omit<SketchConstraint, "id">;

/** What a tool did: the sketch, ids it made (in order), and constraints to add (ids are given by the caller). */
export interface ModifyResult {
  sketch: Sketch;
  made: string[];
  add: Draft[];
  /** In words, for the agent's answer: "trimmed l1 between k and l3: split into l1 and l5". */
  text: string;
}

/** Makes fresh ids (the caller's, so elements and constraints share one id space). */
export type Fresh = (prefix: string) => string;

const sub = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
const add2 = (a: Vec2, b: Vec2): Vec2 => [a[0] + b[0], a[1] + b[1]];
const mul = (a: Vec2, k: number): Vec2 => [a[0] * k, a[1] * k];
const dot = (a: Vec2, b: Vec2) => a[0] * b[0] + a[1] * b[1];
const cross = (a: Vec2, b: Vec2) => a[0] * b[1] - a[1] * b[0];
const norm = (a: Vec2) => Math.hypot(a[0], a[1]);
const unit = (a: Vec2): Vec2 => mul(a, 1 / Math.max(norm(a), 1e-300));
const dist = (a: Vec2, b: Vec2) => norm(sub(a, b));
const TAU = 2 * Math.PI;
const r12 = (v: number) => +v.toFixed(12);
const R = (p: Vec2): Vec2 => [r12(p[0]), r12(p[1])];

// ── curves as parameters ─────────────────────────────────────────────────────

/** A line, arc or circle as a curve: its point at a parameter, and the parameter of a point on (or near) it. */
type Cut = Line | Arc | Circle;
const isCut = (e: { type: string }): e is Cut => e.type === "line" || e.type === "arc" || e.type === "circle";

/** Line: t in [0, 1]. Arc: t in [0, 1] along its sweep. Circle: angle in [0, 2π). */
function pointAt(e: Cut, t: number): Vec2 {
  if (e.type === "line") return add2(e.from, mul(sub(e.to, e.from), t));
  if (e.type === "circle") return [e.center[0] + e.radius * Math.cos(t), e.center[1] + e.radius * Math.sin(t)];
  const g = arcGeometry(e), a = g.start + t * g.sweep;
  return [e.center[0] + g.radius * Math.cos(a), e.center[1] + g.radius * Math.sin(a)];
}
/** The parameter of the nearest point (unclamped for lines; arcs: the fraction of the sweep, may be < 0 or > 1). */
function paramOf(e: Cut, p: Vec2): number {
  if (e.type === "line") { const d = sub(e.to, e.from); return dot(sub(p, e.from), d) / Math.max(dot(d, d), 1e-300); }
  const a = Math.atan2(p[1] - e.center[1], p[0] - e.center[0]);
  if (e.type === "circle") return ((a % TAU) + TAU) % TAU;
  const g = arcGeometry(e);
  // Angle from the start in the arc's own direction, in [0, 2π): past the end it wraps to just under 1 + the gap.
  let d = (a - g.start) * Math.sign(g.sweep);
  d = ((d % TAU) + TAU) % TAU;
  return d / Math.abs(g.sweep);
}
/** Where two curves meet (as infinite lines / full circles), the points only. */
function meet(a: Cut, b: Cut): Vec2[] {
  const circ = (e: Cut) => (e.type === "line" ? undefined : { c: e.center, r: e.type === "circle" ? e.radius : arcGeometry(e).radius });
  const ca = circ(a), cb = circ(b);
  if (a.type === "line" && b.type === "line") {
    const d1 = sub(a.to, a.from), d2 = sub(b.to, b.from), den = cross(d1, d2);
    if (Math.abs(den) < 1e-12 * norm(d1) * norm(d2)) return [];
    const t = cross(sub(b.from, a.from), d2) / den;
    return [add2(a.from, mul(d1, t))];
  }
  if (a.type === "line" || b.type === "line") {
    const l = (a.type === "line" ? a : b) as Line, c = (a.type === "line" ? cb : ca)!;
    const d = unit(sub(l.to, l.from)), f = sub(l.from, c.c);
    const bq = dot(f, d), cq = dot(f, f) - c.r * c.r, disc = bq * bq - cq;
    if (disc < -1e-12) return [];
    if (disc < 1e-12) return [add2(l.from, mul(d, -bq))];
    const s = Math.sqrt(disc);
    return [add2(l.from, mul(d, -bq - s)), add2(l.from, mul(d, -bq + s))];
  }
  const d = dist(ca!.c, cb!.c);
  if (d < 1e-12 || d > ca!.r + cb!.r + 1e-12 || d < Math.abs(ca!.r - cb!.r) - 1e-12) return [];
  const x = (d * d + ca!.r * ca!.r - cb!.r * cb!.r) / (2 * d), h = Math.sqrt(Math.max(0, ca!.r * ca!.r - x * x));
  const u = unit(sub(cb!.c, ca!.c)), base = add2(ca!.c, mul(u, x)), n: Vec2 = [-u[1], u[0]];
  return h < 1e-9 ? [base] : [add2(base, mul(n, h)), add2(base, mul(n, -h))];
}
/** Whether a point (on the curve) is within its extent. */
function within(e: Cut, p: Vec2, tol = 1e-9): boolean {
  if (e.type === "circle") return true;
  const t = paramOf(e, p);
  if (e.type === "line") return t >= -tol && t <= 1 + tol;
  return t <= 1 + tol || t >= (TAU / Math.abs(arcGeometry(e).sweep)) - tol;
}

/** Points that ref names in a sketch (own geometry and external), with their place. */
function pointRefs(sk: Sketch): { ref: string; at: Vec2 }[] {
  const out: { ref: string; at: Vec2 }[] = [{ ref: "origin", at: [0, 0] }];
  for (const e of [...sk.elements, ...sk.external]) {
    if (e.type === "line" || e.type === "arc" || e.type === "spline") out.push({ ref: `${e.id}.start`, at: e.from }, { ref: `${e.id}.end`, at: e.to });
    if (e.type === "arc" || e.type === "circle") out.push({ ref: `${e.id}.center`, at: e.center });
    if (e.type === "point") out.push({ ref: e.id, at: e.at });
  }
  return out;
}

/** The constraint that holds a cut end on what cut it: coincident with an end of the cutter there, else a point on it (FreeCAD's trim does the same). */
function holdOn(endRef: string, at: Vec2, cutter: Cut, sk: Sketch): Draft {
  const own = pointRefs(sk).filter((p) => p.ref.startsWith(`${cutter.id}.`) && !p.ref.endsWith(".center")).find((p) => dist(p.at, at) < 1e-6);
  return own ? { type: "coincident", refs: [endRef, own.ref], source: "snap", reason: `cut at ${own.ref}` } : { type: "pointOn", refs: [endRef, cutter.id], source: "snap", reason: `cut by ${cutter.id}` };
}

const elementOfRef = (r: string) => r.split(".")[0]!;
const refsTouch = (c: SketchConstraint, ref: string) => c.refs.includes(ref);
/** Constraints that measure a line's length (they can't hold once it is trimmed or extended). */
const measuresLength = (c: SketchConstraint, id: string) => c.refs.length === 1 && c.refs[0] === id && ["distance", "distanceX", "distanceY"].includes(c.type) || (c.type === "equal" && c.refs.includes(id));

/** All geometry that can cut an element: own elements and external, lines / arcs / circles (not itself). */
function cutters(sk: Sketch, id: string): Cut[] {
  return [...sk.elements, ...sk.external].filter((e): e is Cut => e.id !== id && isCut(e as { type: string })) as Cut[];
}

// ── trim ─────────────────────────────────────────────────────────────────────

/**
 * Trim the piece of an element around the point `at` back to the nearest crossings on either side (FreeCAD 1.1.4
 * `SketchObject::trim`: the picked piece between the nearest intersections goes; a piece in the middle splits the
 * element in two; a circle cut twice becomes an arc; an element nothing crosses is deleted). The kept first piece
 * keeps the element's id (its face names, D0030); a split's second piece gets a new id, the old end's constraints,
 * and constraints that keep it on the same line or circle. A cut end is held on what cut it. Constraints that
 * measured the element's length are dropped; those on a trimmed-away end go with it.
 */
export function trimElement(sk: Sketch, id: string, at: Vec2, fresh: Fresh): ModifyResult {
  const e = sk.elements.find((x) => x.id === id);
  if (!e) throw new Error(`there is no element ${id} to trim`);
  if (!isCut(e)) throw new Error(`${id} is a ${e.type}: trim works on lines, arcs and circles`);
  // Crossings with every other curve, within both extents.
  const hits: { t: number; p: Vec2; by: Cut }[] = [];
  for (const o of cutters(sk, id)) {
    for (const p of meet(e, o)) {
      if (!within(o, p) || !within(e, p)) continue;
      const t = paramOf(e, p);
      hits.push({ t: e.type === "arc" && t > 1 ? 0 : t, p, by: o });
    }
  }
  const tc = paramOf(e, at);
  const eps = 1e-9;
  const remove = (why: string): ModifyResult => ({
    sketch: { ...sk, elements: sk.elements.filter((x) => x.id !== id), constraints: sk.constraints.filter((c) => !c.refs.some((r) => elementOfRef(r) === id)) },
    made: [], add: [], text: `deleted ${id}: ${why}`,
  });
  if (e.type === "circle") {
    const angles = [...new Map(hits.map((h) => [h.t.toFixed(9), h])).values()].sort((a, b) => a.t - b.t);
    if (angles.length < 2) return remove("a circle needs two crossings to trim (FreeCAD deletes it too)");
    // The piece around tc lies between the crossing just before it (going counter-clockwise) and just after.
    const after = angles.find((h) => h.t > tc) ?? angles[0]!;
    const before = [...angles].reverse().find((h) => h.t < tc) ?? angles.at(-1)!;
    // What stays runs counter-clockwise from `after` to `before`: an arc with the circle's id.
    const arc: Arc = { id, type: "arc", from: R(after.p), to: R(before.p), center: e.center, ccw: true, ...(e.construction ? { construction: true } : {}) };
    return {
      sketch: { ...sk, elements: sk.elements.map((x) => (x.id === id ? arc : x)) },
      made: [], add: [holdOn(`${id}.start`, after.p, after.by, sk), holdOn(`${id}.end`, before.p, before.by, sk)],
      text: `trimmed circle ${id} between ${after.by.id} and ${before.by.id}: it is now an arc`,
    };
  }
  const inner = hits.filter((h) => h.t > eps && h.t < 1 - eps);
  const lo = inner.filter((h) => h.t < tc).sort((a, b) => b.t - a.t)[0];
  const hi = inner.filter((h) => h.t > tc).sort((a, b) => a.t - b.t)[0];
  if (!lo && !hi) return remove("nothing crosses it there");
  const lengthGone = (c: SketchConstraint) => e.type === "line" && measuresLength(c, id);
  if (lo && hi) {
    // Split: [0, lo] keeps the id, [hi, 1] is new and takes the old end's constraints.
    const nid = fresh(e.type === "line" ? "l" : "a");
    const first = { ...e, to: R(lo.p) } as Cut, second = { ...e, id: nid, from: R(hi.p) } as Cut;
    // FreeCAD (deriveConstraintsForPieces): a line's length becomes the distance from the first piece's start to the
    // second's end; a point-to-edge constraint goes to the piece its point projects onto; the old end's constraints
    // go to the second piece's end.
    const where = (ref: string) => pointRefs(sk).find((p) => p.ref === ref)?.at;
    const constraints = sk.constraints.flatMap((c): SketchConstraint[] => {
      if (e.type === "line" && c.type === "distance" && c.refs.length === 1 && c.refs[0] === id) return [{ ...c, refs: [`${id}.start`, `${nid}.end`] }];
      if (lengthGone(c)) return [];
      let refs = c.refs.map((r) => (r === `${id}.end` ? `${nid}.end` : r));
      if ((c.type === "pointOn" || c.type === "distance") && c.refs.length === 2 && c.refs[1] === id) {
        const p = where(c.refs[0]!);
        if (p && paramOf(e, p) > (lo.t + hi.t) / 2) refs = [refs[0]!, nid];
      }
      return [{ ...c, refs }];
    });
    const hv = e.type === "line" ? sk.constraints.filter((c) => (c.type === "horizontal" || c.type === "vertical") && c.refs.length === 1 && c.refs[0] === id) : [];
    const keepOn: Draft[] = e.type === "line"
      ? [...(hv.length ? hv.map((c): Draft => ({ type: c.type, refs: [nid], source: "snap", reason: `split from ${id}` })) : [{ type: "parallel", refs: [id, nid], source: "snap", reason: `split from ${id}` } as Draft]), { type: "pointOn", refs: [`${nid}.end`, id], source: "snap", reason: `split from ${id}` }]
      : [{ type: "coincident", refs: [`${nid}.center`, `${id}.center`], source: "snap", reason: `split from ${id}` }, { type: "equal", refs: [id, nid], source: "snap", reason: `split from ${id}` }];
    // Horizontal / vertical lines stay so (FreeCAD copies them to every piece); otherwise the second piece stays in
    // line by parallel + its far end on the first (ours: FreeCAD leaves the pieces' directions to their own constraints).
    // Two arc pieces: concentric (FreeCAD) and of equal radius (ours: FreeCAD's equal is commented out).
    return {
      sketch: { ...sk, elements: sk.elements.flatMap((x) => (x.id === id ? [first, second] : [x])), constraints },
      made: [nid],
      add: [holdOn(`${id}.end`, lo.p, lo.by, sk), holdOn(`${nid}.start`, hi.p, hi.by, sk), ...keepOn],
      text: `trimmed ${id} between ${lo.by.id} and ${hi.by.id}: split into ${id} and ${nid}`,
    };
  }
  // One side: the piece from the crossing to that end goes.
  const end = lo ? "end" : "start", h = (lo ?? hi)!;
  const kept = { ...e, ...(end === "end" ? { to: R(h.p) } : { from: R(h.p) }) } as Cut;
  const constraints = sk.constraints.filter((c) => !lengthGone(c) && !refsTouch(c, `${id}.${end}`));
  return {
    sketch: { ...sk, elements: sk.elements.map((x) => (x.id === id ? kept : x)), constraints },
    made: [], add: [holdOn(`${id}.${end}`, h.p, h.by, sk)],
    text: `trimmed ${id}'s ${end} back to ${h.by.id}`,
  };
}

// ── extend ───────────────────────────────────────────────────────────────────

/**
 * Extend a line or an arc at one end, to the nearest curve it then meets (or to `to`, one curve, or by `length` mm),
 * FreeCAD 1.1.4 `SketchObject::extend` (an end moved along the element's own line or circle). The moved end is held
 * on what it reaches; a length dimension on the element is dropped. An end joined to something is refused in words.
 */
export function extendElement(sk: Sketch, id: string, end: "start" | "end", o: { to?: string; length?: number }): ModifyResult {
  const e = sk.elements.find((x) => x.id === id);
  if (!e || (e.type !== "line" && e.type !== "arc")) throw new Error(`${id} isn't a line or an arc to extend`);
  const ref = `${id}.${end}`;
  const joined = sk.constraints.find((c) => c.type === "coincident" && c.refs.includes(ref));
  if (joined) throw new Error(`${ref} is joined to ${joined.refs.find((r) => r !== ref)} (${joined.id}): remove that first, or extend the other end`);
  let target: Vec2, by: Cut | undefined;
  if (o.length !== undefined) {
    if (!(o.length > 0)) throw new Error("extend by a length more than 0 mm");
    if (e.type === "line") { const d = unit(sub(e.to, e.from)); target = end === "end" ? add2(e.to, mul(d, o.length)) : sub(e.from, mul(d, o.length)); }
    else {
      const g = arcGeometry(e), da = (o.length / g.radius) * Math.sign(g.sweep);
      const a = end === "end" ? g.start + g.sweep + da : g.start - da;
      target = [e.center[0] + g.radius * Math.cos(a), e.center[1] + g.radius * Math.sin(a)];
    }
  } else {
    // Walk outward from the end: the nearest crossing past it, within the other curve.
    const cands = cutters(sk, id).filter((c) => !o.to || c.id === o.to).flatMap((c) => meet(e, c).filter((p) => within(c, p)).map((p) => ({ p, c })));
    const beyond = cands.map(({ p, c }) => {
      let s: number;
      if (e.type === "line") { const t = paramOf(e, p); s = end === "end" ? t - 1 : -t; }
      else { const g = arcGeometry(e), t = paramOf(e, p), gap = TAU / Math.abs(g.sweep); s = end === "end" ? t - 1 : gap - t; if (t <= 1 + 1e-9) s = -1; }
      return { p, c, s };
    }).filter((x) => x.s > 1e-9).sort((a, b) => a.s - b.s)[0];
    if (!beyond) throw new Error(`${id} meets ${o.to ?? "nothing"} past its ${end}${o.to ? "" : ": give a length"}`);
    target = beyond.p; by = beyond.c;
  }
  const moved = { ...e, ...(end === "end" ? { to: R(target) } : { from: R(target) }) } as Cut;
  if (e.type === "arc" && Math.abs(arcGeometry(moved as Arc).sweep) >= TAU - 1e-9) throw new Error(`${id} would close on itself`);
  return {
    sketch: { ...sk, elements: sk.elements.map((x) => (x.id === id ? moved : x)), constraints: sk.constraints.filter((c) => !(e.type === "line" && measuresLength(c, id))) },
    made: [], add: by ? [holdOn(ref, target, by, sk)] : [],
    text: by ? `extended ${id}'s ${end} to ${by.id}` : `extended ${id}'s ${end} by ${o.length} mm`,
  };
}

// ── fillet and chamfer ───────────────────────────────────────────────────────

/** The two lines that meet at a corner point ref (`l1.end`), each with which of its ends is there. */
function cornerOf(sk: Sketch, corner: string): { a: Line; ea: "start" | "end"; b: Line; eb: "start" | "end"; at: Vec2 } {
  const [eid, which] = corner.split(".") as [string, string];
  const a = sk.elements.find((x) => x.id === eid);
  if (!a || a.type !== "line" || (which !== "start" && which !== "end")) throw new Error(`${corner} isn't a line's end (fillet and chamfer take a corner as <line>.start or <line>.end)`);
  const at = which === "start" ? a.from : a.to;
  const others = sk.elements.filter((x): x is Line => x.type === "line" && x.id !== a.id && !x.construction && (dist(x.from, at) < 1e-6 || dist(x.to, at) < 1e-6));
  if (others.length !== 1) throw new Error(others.length ? `${corner} is where ${others.length + 1} lines meet: pick a corner of two` : `no other line ends at ${corner}`);
  const b = others[0]!;
  return { a, ea: which, b, eb: dist(b.from, at) < 1e-6 ? "start" : "end", at };
}

/**
 * Round or cut the corner where two lines meet. FreeCAD 1.1.4 `SketchObject::fillet` (two lines trimmed back to the
 * tangent points of an arc of the given radius) with its "preserve corner" choice (DrawSketchHandlerFillet): the
 * corner is kept as a construction point on both lines, and the constraints that were on the corner move to it, so
 * dimensions to the corner still hold. The arc is joined and tangent to both lines and carries its radius (a
 * chamfer: a line with its two setbacks from the corner).
 */
export function cornerElement(sk: Sketch, corner: string, kind: "fillet" | "chamfer", size: number, size2: number | undefined, fresh: Fresh): ModifyResult {
  if (!(size > 0)) throw new Error(`a ${kind} needs a size more than 0 mm`);
  const { a, ea, b, eb, at } = cornerOf(sk, corner);
  const far = (l: Line, e: "start" | "end") => (e === "start" ? l.to : l.from);
  const u1 = unit(sub(far(a, ea), at)), u2 = unit(sub(far(b, eb), at));
  const cosT = dot(u1, u2);
  if (Math.abs(cross(u1, u2)) < 1e-9) throw new Error(`${a.id} and ${b.id} are in line at ${corner}: there is no corner to ${kind}`);
  const half = Math.acos(Math.max(-1, Math.min(1, cosT))) / 2;
  const d1 = kind === "fillet" ? size / Math.tan(half) : size, d2 = kind === "fillet" ? d1 : size2 ?? size;
  const la = dist(far(a, ea), at), lb = dist(far(b, eb), at);
  if (d1 >= la - 1e-9 || d2 >= lb - 1e-9) throw new Error(`a ${size} mm ${kind} needs ${+Math.max(d1, d2).toFixed(4)} mm of each line from the corner; ${a.id} is ${+la.toFixed(4)} mm, ${b.id} ${+lb.toFixed(4)} mm`);
  const t1 = add2(at, mul(u1, d1)), t2 = add2(at, mul(u2, d2));
  const ra = `${a.id}.${ea}`, rb = `${b.id}.${eb}`;
  const pid = fresh("p"), nid = fresh(kind === "fillet" ? "a" : "l");
  const setEnd = (l: Line, e: "start" | "end", p: Vec2): Line => ({ ...l, ...(e === "start" ? { from: R(p) } : { to: R(p) }) });
  let piece: SketchElement;
  if (kind === "fillet") {
    const c = add2(at, mul(unit(add2(u1, u2)), size / Math.sin(half)));
    const a1 = Math.atan2(t1[1] - c[1], t1[0] - c[0]), a2 = Math.atan2(t2[1] - c[1], t2[0] - c[0]);
    const ccw = ((a2 - a1) % TAU + TAU) % TAU < Math.PI;
    piece = { id: nid, type: "arc", from: R(t1), to: R(t2), center: R(c), ccw };
  } else piece = { id: nid, type: "line", from: R(t1), to: R(t2) };
  const point: SketchElement = { id: pid, type: "point", at: R(at), construction: true };
  // The corner's constraints move to the kept corner point; the corner's own join goes.
  const joinsCorner = (c: SketchConstraint) => c.type === "coincident" && c.refs.includes(ra) && c.refs.includes(rb);
  // FreeCAD `transferFilletConstraints`: a line's length becomes the distance from its far end to the kept corner;
  // equal on either line goes.
  const farRef = (l: Line, e: "start" | "end") => `${l.id}.${e === "start" ? "end" : "start"}`;
  const constraints = sk.constraints.filter((c) => !joinsCorner(c) && !(c.type === "equal" && (c.refs.includes(a.id) || c.refs.includes(b.id)))).map((c): SketchConstraint => {
    if (c.refs.length === 1 && (c.refs[0] === a.id || c.refs[0] === b.id) && ["distance", "distanceX", "distanceY"].includes(c.type)) {
      const [l, e] = c.refs[0] === a.id ? [a, ea] as const : [b, eb] as const;
      return { ...c, refs: e === "end" ? [farRef(l, e), pid] : [pid, farRef(l, e)] };
    }
    return c.refs.some((r) => r === ra || r === rb) ? { ...c, refs: c.refs.map((r) => (r === ra || r === rb ? pid : r)) } : c;
  });
  const why = `${kind} at ${corner}`;
  const add: Draft[] = [
    { type: "pointOn", refs: [pid, a.id], source: "snap", reason: `the corner, kept (${why})` },
    { type: "pointOn", refs: [pid, b.id], source: "snap", reason: `the corner, kept (${why})` },
    { type: "coincident", refs: [ra, `${nid}.start`], source: "snap", reason: why },
    { type: "coincident", refs: [rb, `${nid}.end`], source: "snap", reason: why },
    ...(kind === "fillet"
      ? [
        { type: "tangent", refs: [a.id, nid, ra], source: "snap", reason: why } as Draft,
        { type: "tangent", refs: [b.id, nid, rb], source: "snap", reason: why } as Draft,
        { type: "radius", refs: [nid], value: size, source: "user", reason: why } as Draft,
      ]
      : [
        { type: "distance", refs: [pid, ra], value: d1, source: "user", reason: why } as Draft,
        { type: "distance", refs: [pid, rb], value: d2, source: "user", reason: why } as Draft,
      ]),
  ];
  return {
    sketch: { ...sk, elements: [...sk.elements.map((x) => (x.id === a.id ? setEnd(a, ea, t1) : x.id === b.id ? setEnd(b, eb, t2) : x)), piece, point], constraints },
    made: [nid, pid], add,
    text: kind === "fillet" ? `rounded ${corner} with arc ${nid} (radius ${size} mm); the corner is kept as ${pid}` : `cut ${corner} with line ${nid} (${d1}${d2 !== d1 ? ` × ${d2}` : ""} mm); the corner is kept as ${pid}`,
  };
}

// ── offset ───────────────────────────────────────────────────────────────────

/**
 * Offset a chain (lines and arcs joined end to end, open or closed) or circles by `distance` mm: positive is outward
 * for a closed loop (the side away from what it encloses) and to the left of the chain's walking direction for an open
 * one. FreeCAD 1.1.4's offset tool (DrawSketchHandlerOffset.h, "intersection" join): each piece moved square to
 * itself, neighbours extended or cut back to meet. The copy is tied to the original: lines parallel and at the
 * distance, arcs and circles concentric, the joins coincident, so moving the original moves the offset. FITTED: one
 * distance constraint per line (a value, not shared), arcs' radii follow from their concentric centres and the joins.
 */
export function offsetChain(sk: Sketch, ids: string[], distance: number, fresh: Fresh): ModifyResult {
  if (!distance) throw new Error("offset by a distance other than 0 mm");
  const els = ids.map((i) => {
    const e = sk.elements.find((x) => x.id === i);
    if (!e) throw new Error(`there is no element ${i}`);
    if (e.type !== "line" && e.type !== "arc" && e.type !== "circle") throw new Error(`${i} is a ${e.type}: offset takes lines, arcs and circles`);
    return e as Cut;
  });
  const out: SketchElement[] = [], add: Draft[] = [], made: string[] = [];
  // Circles on their own: concentric, radius ± d.
  for (const c of els.filter((e): e is Circle => e.type === "circle")) {
    const r = c.radius + distance;
    if (r <= 1e-9) throw new Error(`offsetting circle ${c.id} by ${distance} mm leaves no circle`);
    const nid = fresh("c");
    out.push({ id: nid, type: "circle", center: c.center, radius: r12(r) });
    made.push(nid);
    add.push({ type: "coincident", refs: [`${nid}.center`, `${c.id}.center`], source: "snap", reason: `offset of ${c.id}` }, { type: "radius", refs: [nid], value: r12(r), source: "user", reason: `offset of ${c.id} by ${distance} mm` });
  }
  const chain = els.filter((e): e is Line | Arc => e.type !== "circle");
  if (chain.length) {
    // Order the chain end to end (each piece walked forward or reversed).
    const steps: { e: Line | Arc; rev: boolean }[] = [{ e: chain[0]!, rev: false }];
    const left = new Set(chain.slice(1));
    const head = (s: { e: Line | Arc; rev: boolean }) => (s.rev ? s.e.from : s.e.to), tail = (s: { e: Line | Arc; rev: boolean }) => (s.rev ? s.e.to : s.e.from);
    const grow = (atEnd: boolean) => {
      for (;;) {
        const p = atEnd ? head(steps.at(-1)!) : tail(steps[0]!);
        const next = [...left].find((x) => dist(x.from, p) < 1e-6 || dist(x.to, p) < 1e-6);
        if (!next) return;
        left.delete(next);
        const rev = atEnd ? dist(next.to, p) < 1e-6 : dist(next.from, p) < 1e-6;
        if (atEnd) steps.push({ e: next, rev }); else steps.unshift({ e: next, rev });
      }
    };
    grow(true); grow(false);
    if (left.size) throw new Error(`${[...left].map((x) => x.id).join(", ")} isn't joined to the rest: offset takes one chain at a time`);
    const closed = steps.length > 1 && dist(head(steps.at(-1)!), tail(steps[0]!)) < 1e-6;
    // Which side: for a closed loop, outward (its signed area tells the walking direction); open: the left.
    let side = 1;
    if (closed) {
      let area = 0;
      for (const s of steps) for (let k = 0; k < 16; k++) { const p = pointAt(s.e, s.rev ? 1 - k / 16 : k / 16), q = pointAt(s.e, s.rev ? 1 - (k + 1) / 16 : (k + 1) / 16); area += cross(p, q) / 2; }
      side = area > 0 ? -1 : 1; // counter-clockwise: the left is inside, so outward is the right
    }
    const d = distance * side;
    // Each piece moved: lines by d along their left normal (walking direction), arcs' radius changed.
    const moved = steps.map((s): Line | Arc => {
      const nid = fresh(s.e.type === "line" ? "l" : "a");
      made.push(nid);
      if (s.e.type === "line") {
        const [p, q] = s.rev ? [s.e.to, s.e.from] : [s.e.from, s.e.to];
        const n: Vec2 = (([x, y]: Vec2): Vec2 => [-y, x])(unit(sub(q, p)));
        return { id: nid, type: "line", from: add2(p, mul(n, d)), to: add2(q, mul(n, d)) };
      }
      const g = arcGeometry(s.e);
      // Walking an arc counter-clockwise (forward ccw or a reversed cw), its left is toward the centre.
      const walkCcw = (g.sweep > 0) !== s.rev;
      const r = g.radius + (walkCcw ? -d : d);
      if (r <= 1e-9) throw new Error(`offsetting arc ${s.e.id} by ${distance} mm leaves no arc`);
      const [p, q] = s.rev ? [s.e.to, s.e.from] : [s.e.from, s.e.to];
      const at = (x: Vec2): Vec2 => add2(s.e.type === "arc" ? (s.e as Arc).center : x, mul(unit(sub(x, (s.e as Arc).center)), r));
      return { id: nid, type: "arc", from: at(p), to: at(q), center: (s.e as Arc).center, ccw: walkCcw };
    });
    // Joins: neighbours meet where their curves cross nearest the original joint.
    const n = moved.length;
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const A = moved[i]!, B = moved[(i + 1) % n]!;
      const joint = head(steps[i]!);
      if (dist(A.to, B.from) > 1e-9) {
        const pts = meet(A, B);
        if (!pts.length) throw new Error(`the offsets of ${steps[i]!.e.id} and ${steps[(i + 1) % n]!.e.id} don't meet: try a smaller distance`);
        const p = pts.sort((x, y) => dist(x, joint) - dist(y, joint))[0]!;
        A.to = p; B.from = p;
      }
    }
    for (const m of moved) {
      m.from = R(m.from); m.to = R(m.to);
      if (m.type === "arc") {
        // Keep the arc's ends on its circle exactly (the join moved them along it).
        const r = dist(m.from, m.center);
        m.to = R(add2(m.center, mul(unit(sub(m.to, m.center)), r)));
      }
    }
    moved.forEach((m, i) => {
      const s = steps[i]!;
      out.push(m);
      if (m.type === "line") {
        add.push({ type: "parallel", refs: [m.id, s.e.id], source: "snap", reason: `offset of ${s.e.id}` });
      } else {
        add.push({ type: "coincident", refs: [`${m.id}.center`, `${s.e.id}.center`], source: "snap", reason: `offset of ${s.e.id}` });
      }
    });
    // Joins: coincident; where the original pieces were tangent there and one is an arc, tangent at the join too
    // (FreeCAD's offset tool adds Tangent there). An arc with a tangent join to a line takes its radius from it;
    // any other arc carries its radius as a dimension.
    const dir = (st: { e: Line | Arc; rev: boolean }, atEnd: boolean): Vec2 => {
      const e = st.e, p = atEnd !== st.rev ? e.to : e.from;
      const d = e.type === "line" ? sub(e.to, e.from) : (([x, y]: Vec2): Vec2 => [-y, x])(sub(p, e.center));
      return unit(d);
    };
    // Pieces joined tangentially form a group (FreeCAD: one offset link per non-tangent group): each group carries the
    // offset once, as the distance of its first line from its original, or else its first arc's radius; the rest of
    // the group follows through the tangent joins (more would be redundant).
    const group = moved.map((_, i) => i);
    const find = (i: number): number => (group[i] === i ? i : (group[i] = find(group[i]!)));
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const j = (i + 1) % n, A = moved[i]!, B = moved[j]!;
      add.push({ type: "coincident", refs: [`${A.id}.end`, `${B.id}.start`], source: "snap", reason: "offset join" });
      if (A.type === "line" && B.type === "line") continue;
      if (Math.abs(cross(dir(steps[i]!, true), dir(steps[j]!, false))) > 1e-6) continue;
      const [l, c] = A.type === "line" ? [A, B] : [B, A];
      add.push({ type: "tangent", refs: [l.id, c.id, `${A.id}.end`], source: "snap", reason: "offset join, tangent as the original" });
      group[find(i)] = find(j);
    }
    const carried = new Set<number>();
    for (const pass of ["line", "arc"] as const) {
      moved.forEach((m, i) => {
        const g = find(i);
        if (m.type !== pass || carried.has(g)) return;
        carried.add(g);
        const why = `offset of ${steps[i]!.e.id} by ${distance} mm`;
        add.push(m.type === "line"
          ? { type: "distance", refs: [`${m.id}.start`, steps[i]!.e.id], value: Math.abs(distance), source: "user", reason: why }
          : { type: "radius", refs: [m.id], value: r12(dist(m.from, m.center)), source: "user", reason: why });
      });
    }
  }
  return { sketch: { ...sk, elements: [...sk.elements, ...out] }, made, add, text: `offset ${ids.join(", ")} by ${distance} mm: ${made.join(", ")}` };
}

// ── mirror and patterns ──────────────────────────────────────────────────────

/** Mirror a point about a line (two points) or a point. */
function reflect(p: Vec2, axis: { a: Vec2; b: Vec2 } | { c: Vec2 }): Vec2 {
  if ("c" in axis) return sub(mul(axis.c, 2), p);
  const d = unit(sub(axis.b, axis.a)), v = sub(p, axis.a), along = mul(d, dot(v, d));
  return add2(axis.a, sub(mul(along, 2), v));
}

/** The point refs an element has, in a fixed order (so a copy's refs pair with the original's). */
function ownPoints(e: SketchElement): { key: string; at: Vec2 }[] {
  if (e.type === "line") return [{ key: "start", at: e.from }, { key: "end", at: e.to }];
  if (e.type === "arc") return [{ key: "start", at: e.from }, { key: "end", at: e.to }, { key: "center", at: e.center }];
  if (e.type === "circle") return [{ key: "center", at: e.center }];
  if (e.type === "spline") return [{ key: "start", at: e.from }, ...e.poles.map((q, k) => ({ key: `p${k + 1}`, at: q })), { key: "end", at: e.to }];
  if (e.type === "point") return [{ key: "", at: e.at }];
  return [];
}
const refOf = (id: string, key: string) => (key ? `${id}.${key}` : id);

/** Copy an element with every point moved by `f` and a new id (a mirror flips arcs). */
function moveElement(e: SketchElement, id: string, f: (p: Vec2) => Vec2, flips: boolean): SketchElement {
  if (e.type === "line") return { ...e, id, from: R(f(e.from)), to: R(f(e.to)) };
  if (e.type === "arc") return { ...e, id, from: R(f(e.from)), to: R(f(e.to)), center: R(f(e.center)), ccw: flips ? !e.ccw : e.ccw };
  if (e.type === "circle") return { ...e, id, center: R(f(e.center)) };
  if (e.type === "spline") return { ...e, id, from: R(f(e.from)), to: R(f(e.to)), poles: e.poles.map((q) => R(f(q))) };
  if (e.type === "point") return { ...e, id, at: R(f(e.at)) };
  return { ...(e as SketchElement), id };
}

const PREFIX: Record<string, string> = { line: "l", arc: "a", circle: "c", point: "p", spline: "s", ellipse: "e" };

/**
 * Mirror elements about a line (`x-axis`, `y-axis`, a line's id) or a point (FreeCAD 1.1.4 `SketchObject::addSymmetric`,
 * the Symmetry tool: copies tied to the originals by symmetric constraints, so they follow). Each copied point is
 * symmetric to its original about the axis; a circle gets an equal radius and its centre symmetric; an arc gets an
 * equal radius and its two ends symmetric (start to end: a mirrored arc is inverted), as FreeCAD does with its
 * "symmetric constraints" choice on. Constraints on the originals aren't copied (they follow through the symmetry).
 */
export function mirrorElements(sk: Sketch, ids: string[], about: string, fresh: Fresh): ModifyResult {
  let axis: { a: Vec2; b: Vec2 } | { c: Vec2 };
  if (about === "x-axis") axis = { a: [0, 0], b: [1, 0] };
  else if (about === "y-axis") axis = { a: [0, 0], b: [0, 1] };
  else {
    const line = [...sk.elements, ...sk.external].find((x) => x.id === about && x.type === "line") as Line | undefined;
    const pt = pointRefs(sk).find((p) => p.ref === about);
    if (line) axis = { a: line.from, b: line.to };
    else if (pt) axis = { c: pt.at };
    else throw new Error(`mirror about ${about}: give a line's id, x-axis, y-axis, or a point`);
  }
  const out: SketchElement[] = [], add: Draft[] = [], made: string[] = [];
  for (const id of ids) {
    const e = sk.elements.find((x) => x.id === id);
    if (!e) throw new Error(`there is no element ${id}`);
    if (id === about) throw new Error(`${id} is the mirror line itself`);
    const nid = fresh(PREFIX[e.type] ?? "g");
    const f = (p: Vec2) => reflect(p, axis);
    // About a line an arc is inverted (its copy starts at the mirror of its end, still counter-clockwise); about a
    // point (a half turn) nothing is (FreeCAD `getSymmetric`).
    const inverted = e.type === "arc" && !("c" in axis);
    const m: SketchElement = inverted ? { ...e, id: nid, from: R(f(e.to)), to: R(f(e.from)), center: R(f(e.center)) } : moveElement(e, nid, f, false);
    out.push(m);
    made.push(nid);
    const pts = ownPoints(e).filter((p) => !(e.type === "arc" && p.key === "center"));
    const pair = (k: string) => (inverted ? (k === "start" ? "end" : "start") : k);
    for (const p of pts) add.push({ type: "symmetric", refs: [refOf(id, p.key), refOf(nid, pair(p.key)), about], source: "snap", reason: `mirror of ${id}` });
    if (e.type === "circle" || e.type === "arc") add.push({ type: "equal", refs: [id, nid], source: "snap", reason: `mirror of ${id}` });
  }
  return { sketch: { ...sk, elements: [...sk.elements, ...out] }, made, add, text: `mirrored ${ids.join(", ")} about ${about}: ${made.join(", ")}` };
}

/**
 * Copy elements in a row (`linear`: `count` in all, each `step` [dx, dy] mm on) or around a point (`polar`: `count`
 * in all, spread over `angle`°, 360 by default, about `center`). FreeCAD 1.1.4 `SketchObject::addCopy` (the
 * rectangular array) and the Rotate tool with copies (DrawSketchHandlerRotate.h) for what they make. Constraints
 * among the selection are copied to each copy, with its dimensions turned into "equal to the original" (so one
 * change drives all); each copy is placed by its first point: linear by distanceX / distanceY from the original's,
 * polar by a construction line from the centre (equal length, at k × the step angle) and, when it has a line, the
 * same angle between its first line and the original's. Polar copies don't copy horizontal / vertical / x-y
 * dimensions (they turn). FITTED: FreeCAD links copies with construction lines and equal constraints in its own way.
 */
export function patternElements(sk: Sketch, ids: string[], o: { kind: "linear"; step: Vec2; count: number } | { kind: "polar"; center: Vec2 | string; count: number; angle?: number }, fresh: Fresh): ModifyResult {
  if (!Number.isInteger(o.count) || o.count < 2) throw new Error("a pattern needs a count of 2 or more (the original counts)");
  const els = ids.map((i) => { const e = sk.elements.find((x) => x.id === i); if (!e) throw new Error(`there is no element ${i}`); return e; });
  const sel = new Set(ids);
  const inner = sk.constraints.filter((c) => c.refs.every((r) => sel.has(elementOfRef(r))));
  const first = els[0]!, firstPt = ownPoints(first)[0]!;
  const firstLine = els.find((e) => e.type === "line");
  let centerAt: Vec2 = [0, 0], centerRef: string | undefined, stepDeg = 0;
  if (o.kind === "polar") {
    if (typeof o.center === "string") {
      const p = pointRefs(sk).find((q) => q.ref === o.center);
      if (!p) throw new Error(`there is no point ${o.center} to turn about`);
      centerAt = p.at; centerRef = o.center;
    } else centerAt = o.center;
    const total = o.angle ?? 360;
    stepDeg = Math.abs(Math.abs(total) - 360) < 1e-9 ? total / o.count : total / (o.count - 1);
  }
  const out: SketchElement[] = [], add: Draft[] = [], made: string[] = [];
  let centerPoint = centerRef;
  if (o.kind === "polar" && !centerPoint) {
    centerPoint = fresh("p");
    out.push({ id: centerPoint, type: "point", at: R(centerAt), construction: true });
    made.push(centerPoint);
    add.push({ type: "fix", refs: [centerPoint], at: R(centerAt), source: "user", reason: "pattern centre" });
  }
  let spoke0: string | undefined;
  if (o.kind === "polar") {
    spoke0 = fresh("l");
    out.push({ id: spoke0, type: "line", from: R(centerAt), to: R(firstPt.at), construction: true });
    made.push(spoke0);
    add.push({ type: "coincident", refs: [`${spoke0}.start`, centerPoint!], source: "snap", reason: "pattern spoke" }, { type: "coincident", refs: [`${spoke0}.end`, refOf(first.id, firstPt.key)], source: "snap", reason: "pattern spoke" });
  }
  for (let k = 1; k < o.count; k++) {
    const map = new Map<string, string>();
    let f: (p: Vec2) => Vec2;
    if (o.kind === "linear") f = (p) => [p[0] + k * o.step[0], p[1] + k * o.step[1]];
    else {
      const a = (k * stepDeg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
      f = (p) => { const v = sub(p, centerAt); return [centerAt[0] + c * v[0] - s * v[1], centerAt[1] + s * v[0] + c * v[1]]; };
    }
    for (const e of els) {
      const nid = fresh(PREFIX[e.type] ?? "g");
      map.set(e.id, nid);
      const m = moveElement(e, nid, f, false);
      out.push(m);
      made.push(nid);
    }
    const remap = (r: string) => { const [eid, ...rest] = r.split("."); const n = map.get(eid!); return n ? [n, ...rest].join(".") : r; };
    const turning = o.kind === "polar";
    for (const c of inner) {
      if (turning && (["horizontal", "vertical", "distanceX", "distanceY", "fix"].includes(c.type) || (c.type === "angle" && c.refs.length === 1))) continue;
      if (c.type === "fix") continue;
      const refs = c.refs.map(remap);
      if ((c.type === "radius" || c.type === "diameter" || (c.type === "distance" && c.refs.length === 1))) {
        add.push({ type: "equal", refs: [c.refs[0]!, refs[0]!], source: "snap", reason: `pattern copy of ${c.refs[0]}` });
        continue;
      }
      const { id: _id, ...rest } = c;
      add.push({ ...rest, refs, source: "snap", reason: `pattern copy of ${c.id}` });
    }
    const copyFirst = refOf(map.get(first.id)!, firstPt.key);
    if (o.kind === "linear") {
      add.push(
        { type: "distanceX", refs: [refOf(first.id, firstPt.key), copyFirst], value: r12(k * o.step[0]), source: "user", reason: `pattern copy ${k + 1} of ${o.count}` },
        { type: "distanceY", refs: [refOf(first.id, firstPt.key), copyFirst], value: r12(k * o.step[1]), source: "user", reason: `pattern copy ${k + 1} of ${o.count}` },
      );
    } else {
      const spoke = fresh("l");
      out.push({ id: spoke, type: "line", from: R(centerAt), to: R(f(firstPt.at)), construction: true });
      made.push(spoke);
      add.push(
        { type: "coincident", refs: [`${spoke}.start`, centerPoint!], source: "snap", reason: "pattern spoke" },
        { type: "coincident", refs: [`${spoke}.end`, copyFirst], source: "snap", reason: "pattern spoke" },
        { type: "equal", refs: [spoke0!, spoke], source: "snap", reason: `pattern copy ${k + 1} of ${o.count}` },
        { type: "angle", refs: [spoke0!, spoke], value: r12(k * stepDeg), source: "user", reason: `pattern copy ${k + 1} of ${o.count}` },
      );
      if (firstLine) add.push({ type: "angle", refs: [firstLine.id, map.get(firstLine.id)!], value: r12(k * stepDeg), source: "user", reason: `pattern copy ${k + 1} of ${o.count}` });
    }
  }
  return { sketch: { ...sk, elements: [...sk.elements, ...out] }, made, add, text: `${o.kind} pattern of ${ids.join(", ")}: ${o.count} in all (${made.length} new elements)` };
}

