/**
 * Completing a sketch's constraints the plain way (Niulang D0056, batch 14 item 9). Ben, 2026-11-27:
 * "can you also have agents make everything fully constrained by default? users can later tell it to
 * constrain it in different way." Agents call this after they draw or edit a sketch, so it ends at
 * 0 degrees of freedom unless the person asked otherwise. Portable (Zhinü D0019).
 *
 * It only ever **adds** constraints, measured from the geometry as it is (solved first), so nothing
 * moves and nothing the person (or an earlier agent) set is changed or removed. Each candidate is
 * tried with the solver (D0036) and kept only when it takes a degree of freedom away without making
 * the sketch over-constrained; so redundant ones (a rectangle's second width) never get in.
 *
 * The order is the plain scheme a designer would pick, as FreeCAD users are taught to constrain
 * (geometric constraints first, then dimensions, then position; FreeCAD's own auto-constraints while
 * drawing are the geometric part, src/Mod/Sketcher/Gui/DrawSketchHandler.cpp `seekAutoConstraint`,
 * read for what it infers; the order and the choice of anchor here are FITTED, our own):
 *   1. ends that touch are joined (coincident); a point on the sketch's external geometry (Niulang D0094,
 *      D0125: a shared midline, a body edge) is put on it: on its point (coincident), else on its line,
 *      circle or arc (point on);
 *   2. (no tangents at joined ends: see step 2 below);
 *   3. level lines horizontal, upright ones vertical; other lines parallel / perpendicular to a line
 *      they meet or match;
 *   4. sizes: each circle's diameter, each arc's radius, line lengths (horizontal "Width", vertical
 *      "Height" for the first of each);
 *   5. a turn that is still free: the angle of a slanted line;
 *   6. where it is: with external lines (D0125), each shape's anchor first from the nearest external line
 *      and the nearest one across it (a hole from a body edge, "position from an edge"); then the main
 *      profile centred on the origin when it is, else its lower-left corner from the origin (on it when
 *      it's there); every other shape (a hole) from that corner, in x and y;
 *   7. whatever is still free (rare): its points from the origin in x and y, a circle's diameter.
 *
 * What comes back: the ops to send (`constrain` ops, so the server writes them as the agent's, with
 * their values proposed for the person to keep, D0037), the sketch they make, the report, the scheme
 * in one line, and "fully constrained (0 free)" or what is still free and why.
 */
import type { SketchOp } from "./sketch-edit.ts";
import { sketchPoints } from "./sketch-edit.ts";
import { type SolveReport, solveSketch } from "./sketch-solve.ts";
import { type ExternalElement, parseSketch, type Sketch, type SketchConstraint, type SketchElement, type Vec2 } from "./sketch.ts";

export interface CompleteResult {
  /** The constraints to add, in order, as ops (`niulang.sketch.edit`, or editSketch for a sketch not stored yet). */
  ops: SketchOp[];
  /** The sketch with them added (ids k-c1, k-c2, … here; the server gives its own). */
  sketch: Sketch;
  report: SolveReport;
  /** The scheme in one line: "rectangle: H/V edges, width 20 mm, height 20 mm, lower-left corner on the origin". */
  scheme: string;
  /** "Fully constrained (0 free): …" or what is still free and why. */
  text: string;
}

type Draft = Omit<SketchConstraint, "id">;
const REASON = "fully constrained by default (the plain scheme); ask to constrain it another way";

const dist = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const r6 = (v: number) => +v.toFixed(6);
const mm = (v: number) => `${r6(Math.abs(v))} mm`;

/** Union–find over point refs joined by coincident constraints. */
function joins(constraints: SketchConstraint[]) {
  const up = new Map<string, string>();
  const find = (a: string): string => { let r = a; while (up.has(r)) r = up.get(r)!; return r; };
  const join = (a: string, b: string) => { const x = find(a), y = find(b); if (x !== y) up.set(x, y); };
  for (const c of constraints) if (c.type === "coincident" && c.refs.length === 2) join(c.refs[0]!, c.refs[1]!);
  return { find, join };
}

/** Elements joined into one shape (by touching ends), largest first by the size of their box. */
function shapesOf(sk: Sketch, tol: number): { ids: string[]; box: [number, number, number, number] }[] {
  const pts = sketchPoints(sk).filter((p) => p.element !== "origin");
  const up = new Map<string, string>();
  const find = (a: string): string => { let r = a; while (up.has(r)) r = up.get(r)!; return r; };
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
    if (pts[i]!.element !== pts[j]!.element && dist(pts[i]!.at, pts[j]!.at) <= tol && !pts[i]!.ref.endsWith(".center") && !pts[j]!.ref.endsWith(".center")) {
      const a = find(pts[i]!.element), b = find(pts[j]!.element);
      if (a !== b) up.set(a, b);
    }
  }
  const groups = new Map<string, string[]>();
  for (const e of sk.elements) { const r = find(e.id); groups.set(r, [...(groups.get(r) ?? []), e.id]); }
  return [...groups.values()].map((ids) => {
    const xs: number[] = [], ys: number[] = [];
    for (const id of ids) {
      const e = sk.elements.find((x) => x.id === id)!;
      if (e.type === "circle") xs.push(e.center[0] - e.radius, e.center[0] + e.radius), ys.push(e.center[1] - e.radius, e.center[1] + e.radius);
      else for (const p of sketchPoints({ ...sk, elements: [e] }).filter((q) => q.element === id)) xs.push(p.at[0]), ys.push(p.at[1]);
    }
    return { ids, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as [number, number, number, number] };
  }).sort((a, b) => (b.box[2] - b.box[0]) * (b.box[3] - b.box[1]) - (a.box[2] - a.box[0]) * (a.box[3] - a.box[1]) || b.ids.length - a.ids.length);
}

/** "centre", "start", "end" or the point's own id, for the scheme's words. */
const pointWords = (ref: string) => (ref.endsWith(".center") ? "centre" : ref.endsWith(".start") ? "start" : ref.endsWith(".end") ? "end" : ref);

/** Distance from p to the (endless) line through l (FreeCAD's point-to-line distance and point-on-line are about the line, not the segment). */
function lineDist(p: Vec2, l: { from: Vec2; to: Vec2 }): number {
  const dx = l.to[0] - l.from[0], dy = l.to[1] - l.from[1];
  const n = Math.hypot(dx, dy) || 1;
  return Math.abs((p[0] - l.from[0]) * dy - (p[1] - l.from[1]) * dx) / n;
}

/** Is p on an external line (endless), circle or arc (its circle)? */
function onCurve(p: Vec2, x: ExternalElement, tol: number): boolean {
  if (x.type === "line") return dist(x.from, x.to) > tol && lineDist(p, x) <= tol;
  if (x.type === "circle") return Math.abs(dist(p, x.center) - x.radius) <= tol;
  if (x.type === "arc") return Math.abs(dist(p, x.center) - dist(x.from, x.center)) <= tol;
  return false;
}

/** What kind of shape a group is, for the scheme's words. */
function shapeName(els: SketchElement[]): string {
  const lines = els.filter((e) => e.type === "line"), arcs = els.filter((e) => e.type === "arc");
  if (els.length === 1 && els[0]!.type === "circle") return els[0]!.id;
  if (lines.length === 4 && els.length === 4) return "rectangle";
  if (lines.length === 2 && arcs.length === 2 && els.length === 4) return "slot";
  if (els.length === 1) return els[0]!.id;
  return "profile";
}

/**
 * Complete a sketch's constraints the plain way (see the file's comment). A sketch that is already
 * fully constrained, over-constrained or doesn't solve comes back unchanged, with the reason.
 */
export function completeConstraints(input: Sketch): CompleteResult {
  const sk = parseSketch(input);
  if (!sk.texts.length) return completePlain(sk);
  // Text (Niulang D0162): its outlines ride on its anchor, so the plain scheme works on the rest and each text's
  // anchor is then placed from the origin in x and y (where it is).
  const rest = completePlain({ ...sk, elements: sk.elements.filter((e) => !((e.type === "line" || e.type === "spline") && e.text)), texts: [] });
  const ops = [...rest.ops];
  const withRest = (extra: SketchOp[]) => solveSketch({ ...sk, constraints: [...sk.constraints, ...extra.map((o, i) => ({ ...(o as Extract<SketchOp, { op: "constrain" }>).constraint, id: `k-c${i + 1}` }) as SketchConstraint)] }); // the completion's values are numbers
  let cur = withRest(ops);
  const placed: string[] = [];
  for (const t of sk.texts) {
    const free = cur.report.free.find((f) => f.element === t.id)?.free ?? [];
    const at = cur.sketch.texts.find((x) => x.id === t.id)!.at;
    if (free.includes("x")) ops.push({ op: "constrain", constraint: { type: "distanceX", refs: ["origin", t.id], value: r6(at[0]), source: "agent", reason: REASON } });
    if (free.includes("y")) ops.push({ op: "constrain", constraint: { type: "distanceY", refs: ["origin", t.id], value: r6(at[1]), source: "agent", reason: REASON } });
    if (free.length) placed.push(t.id);
  }
  cur = withRest(ops);
  const scheme = [rest.scheme, ...placed.map((t) => `text ${t}: its baseline start placed from the origin`)].filter(Boolean).join("; ");
  const text = cur.report.dof === 0 ? `Fully constrained (0 free): added ${ops.length} constraint${ops.length === 1 ? "" : "s"}${scheme ? ` (${scheme})` : ""}.` : `Still ${cur.report.dof} free after adding ${ops.length}: ${cur.report.text}`;
  return { ops, sketch: cur.sketch, report: cur.report, scheme, text };
}

function completePlain(input: Sketch): CompleteResult {
  const first = solveSketch(parseSketch(input));
  let cur = first;
  const added: Draft[] = [];
  const phrases = new Map<string, string[]>(); // shape name → words
  if (first.report.status === "over" || first.report.status === "failed") {
    return { ops: [], sketch: first.sketch, report: first.report, scheme: "", text: `Not completed: ${first.report.text}` };
  }
  if (first.report.dof === 0) return { ops: [], sketch: first.sketch, report: first.report, scheme: "", text: "Fully constrained (0 free); nothing added." };

  const sk0 = first.sketch;
  const size = Math.max(1, ...sk0.elements.flatMap((e) => (e.type === "circle" ? [Math.abs(e.center[0]) + e.radius, Math.abs(e.center[1]) + e.radius] : sketchPoints({ ...sk0, elements: [e] }).flatMap((p) => [Math.abs(p.at[0]), Math.abs(p.at[1])]))));
  const tol = 1e-6 * size;
  const shapes = shapesOf(sk0, tol);
  const shapeOf = new Map<string, string>();
  for (const s of shapes) { const name = shapeName(s.ids.map((id) => sk0.elements.find((e) => e.id === id)!)); for (const id of s.ids) shapeOf.set(id, name); }
  const say = (element: string, words: string) => { const k = shapeOf.get(element) ?? element; const l = phrases.get(k) ?? []; if (!l.includes(words)) l.push(words); phrases.set(k, l); };

  let n = 0;
  /** Try one constraint: kept when it takes a degree of freedom away and the sketch still solves. */
  const tryAdd = (c: Draft, words?: [string, string]): boolean => {
    if (cur.report.dof === 0) return false;
    const next: Sketch = { ...cur.sketch, constraints: [...cur.sketch.constraints, { ...c, id: `k-c${++n}` } as SketchConstraint] };
    let r;
    try { r = solveSketch(next); } catch { return false; }
    if (r.report.dof >= cur.report.dof || r.report.status === "over" || r.report.status === "failed") return false;
    cur = r;
    added.push(c);
    if (words) say(words[0], words[1]);
    return true;
  };
  const freeEls = () => new Set(cur.report.free.map((f) => f.element));
  const el = (id: string) => cur.sketch.elements.find((e) => e.id === id)!;
  const at = (ref: string): Vec2 => sketchPoints(cur.sketch).find((p) => p.ref === ref)!.at;
  const lines = () => cur.sketch.elements.filter((e): e is Extract<SketchElement, { type: "line" }> => e.type === "line");

  // 1. Touching ends joined (the origin is left to step 6, which says where the shape is).
  {
    const j = joins(cur.sketch.constraints);
    const pts = sketchPoints(cur.sketch).filter((p) => p.ref !== "origin");
    for (let i = 0; i < pts.length; i++) for (let k = i + 1; k < pts.length; k++) {
      const a = pts[i]!, b = pts[k]!;
      if (a.element === b.element || dist(a.at, b.at) > tol || j.find(a.ref) === j.find(b.ref)) continue;
      if (tryAdd({ type: "coincident", refs: [a.ref, b.ref], source: "agent", reason: REASON }, [a.element, "joined ends"])) j.join(a.ref, b.ref);
    }
  }

  // 1b. On the external geometry (D0125): a point of the sketch's own that lies on an external point is joined to
  // it, else one on an external line, circle or arc is put on it (FreeCAD's auto-constraint does the same when a
  // point is drawn on external geometry: DrawSketchHandler.cpp `seekAutoConstraint`, as D0056 read it, gives
  // coincident on a vertex and point-on-object on a curve; that it treats externals alike is FITTED, not re-read in
  // this session, D0125). The holes on a shared midline stay on it.
  const ext = cur.sketch.external ?? [];
  if (ext.length) {
    const own = sketchPoints(cur.sketch).filter((p) => p.element !== "origin" && !ext.some((x) => x.id === p.element));
    const extPts = sketchPoints({ ...cur.sketch, elements: [] }).filter((p) => p.element !== "origin");
    const j = joins(cur.sketch.constraints);
    for (const p of own) {
      const q = extPts.find((x) => dist(x.at, p.at) <= tol);
      if (q) { if (j.find(p.ref) !== j.find(q.ref) && tryAdd({ type: "coincident", refs: [p.ref, q.ref], source: "agent", reason: REASON }, [p.element, `${pointWords(p.ref)} on ${q.ref}`])) j.join(p.ref, q.ref); continue; }
      for (const x of ext) {
        if (x.type === "point" || !onCurve(p.at, x, tol)) continue;
        if (tryAdd({ type: "pointOn", refs: [p.ref, x.id], source: "agent", reason: REASON }, [p.element, `${pointWords(p.ref)} on ${x.id}`])) break;
      }
    }
  }

  // 2. No tangent for a line joined to an arc's end: our line–circle tangency (centre-to-line distance − r,
  // D0036) has a zero gradient once the ends are joined (turning the line about the shared point changes the
  // distance only to second order), so it adds no rank there. FreeCAD uses an endpoint-to-endpoint tangency
  // for that case (planegcs `ConstraintAngleViaPoint`); until we have one, a slot is held by its joined ends,
  // H/V or parallel sides and its radius, which is 0 free too (D0057).

  // 3. Level lines horizontal, upright vertical; others parallel / perpendicular to a line they match.
  for (const l of lines()) {
    if (!freeEls().has(l.id)) continue;
    if (Math.abs(l.to[1] - l.from[1]) <= tol) tryAdd({ type: "horizontal", refs: [l.id], source: "agent", reason: REASON }, [l.id, "H/V edges"]);
    else if (Math.abs(l.to[0] - l.from[0]) <= tol) tryAdd({ type: "vertical", refs: [l.id], source: "agent", reason: REASON }, [l.id, "H/V edges"]);
  }
  for (const l of lines()) for (const m of lines()) {
    if (l.id >= m.id || !freeEls().has(l.id) && !freeEls().has(m.id)) continue;
    const u: Vec2 = [l.to[0] - l.from[0], l.to[1] - l.from[1]], v: Vec2 = [m.to[0] - m.from[0], m.to[1] - m.from[1]];
    const nu = Math.hypot(...u) || 1, nv = Math.hypot(...v) || 1;
    const cross = (u[0] * v[1] - u[1] * v[0]) / (nu * nv), dot = (u[0] * v[0] + u[1] * v[1]) / (nu * nv);
    if (Math.abs(cross) < 1e-9) tryAdd({ type: "parallel", refs: [l.id, m.id], source: "agent", reason: REASON }, [l.id, "parallel sides"]);
    else if (Math.abs(dot) < 1e-9) tryAdd({ type: "perpendicular", refs: [l.id, m.id], source: "agent", reason: REASON }, [l.id, "square corners"]);
  }

  // 4. Sizes: diameters, radii, then lengths (horizontal first: Width, then vertical: Height, then the rest, longest first).
  for (const e of cur.sketch.elements) {
    if (e.type === "circle") tryAdd({ type: "diameter", refs: [e.id], value: r6(2 * e.radius), source: "agent", reason: REASON }, [e.id, `diameter ${mm(2 * e.radius)}`]);
    if (e.type === "arc") { const r = dist(e.from, e.center); tryAdd({ type: "radius", refs: [e.id], value: r6(r), source: "agent", reason: REASON }, [e.id, `radius ${mm(r)}`]); }
    if (e.type === "ellipse") {
      // An ellipse (D0160): its two radii, and its long axis level or upright when it is, else its angle (below).
      tryAdd({ type: "radius", refs: [`${e.id}.major`], value: r6(e.major), source: "agent", reason: REASON }, [e.id, `major radius ${mm(e.major)}`]);
      tryAdd({ type: "radius", refs: [`${e.id}.minor`], value: r6(e.minor), source: "agent", reason: REASON }, [e.id, `minor radius ${mm(e.minor)}`]);
      const a = ((e.angle % 180) + 180) % 180;
      if (a < 1e-6 || a > 180 - 1e-6) tryAdd({ type: "horizontal", refs: [e.id], source: "agent", reason: REASON }, [e.id, "long axis horizontal"]);
      else if (Math.abs(a - 90) < 1e-6) tryAdd({ type: "vertical", refs: [e.id], source: "agent", reason: REASON }, [e.id, "long axis vertical"]);
    }
  }
  {
    const len = (l: Extract<SketchElement, { type: "line" }>) => dist(l.from, l.to);
    const kind = (l: Extract<SketchElement, { type: "line" }>) => (Math.abs(l.to[1] - l.from[1]) <= tol ? 0 : Math.abs(l.to[0] - l.from[0]) <= tol ? 1 : 2);
    let width = cur.sketch.constraints.some((c) => c.name === "Width"), height = cur.sketch.constraints.some((c) => c.name === "Height");
    for (const l of [...lines()].sort((a, b) => kind(a) - kind(b) || len(b) - len(a))) {
      if (!freeEls().has(l.id)) continue;
      const k = kind(l);
      const name = k === 0 && !width ? "Width" : k === 1 && !height ? "Height" : undefined;
      const words = name ? `${name.toLowerCase()} ${mm(len(l))}` : `${l.id} ${mm(len(l))} long`;
      if (tryAdd({ type: "distance", refs: [l.id], value: r6(len(l)), ...(name ? { name } : {}), source: "agent", reason: REASON }, [l.id, words])) {
        if (name === "Width") width = true;
        if (name === "Height") height = true;
      }
    }
  }

  // 5. A turn still free: the angle of a slanted line from the x axis.
  if (cur.report.rigid.includes("turn about the origin") || cur.report.free.some((f) => f.free.includes("angle"))) {
    for (const l of lines()) {
      if (!cur.report.free.some((f) => f.element === l.id && f.free.includes("angle"))) continue;
      const a = Math.atan2(l.to[1] - l.from[1], l.to[0] - l.from[0]) * (180 / Math.PI);
      tryAdd({ type: "angle", refs: [l.id], value: r6(a), source: "agent", reason: REASON }, [l.id, `at ${r6(a)}°`]);
    }
  }

  // 6. Where it is. The main shape: centred on the origin when it is, else its lower-left point from the origin.
  const anchorOf = (ids: string[]): { ref: string; at: Vec2; words: string } | undefined => {
    const pts = sketchPoints(cur.sketch).filter((p) => ids.includes(p.element));
    if (!pts.length) return undefined;
    const centres = pts.filter((p) => p.ref.endsWith(".center"));
    const ends = pts.filter((p) => !p.ref.endsWith(".center"));
    // Circles and slots by their (first) centre; outlines by the lower-left corner.
    const pick = (ends.length && centres.length === 0 ? ends : centres.length ? centres : pts).slice().sort((a, b) => a.at[0] + a.at[1] - (b.at[0] + b.at[1]))[0]!;
    const words = pick.ref.endsWith(".center") ? (ids.length === 1 ? "centre" : `${pick.ref.replace(".center", "")}'s centre`) : "lower-left corner";
    return { ref: pick.ref, at: pick.at, words };
  };
  // 6a. From the external lines first (D0125): each shape's anchor from the nearest external line, then from the
  // nearest one that crosses it (a body edge on each side: a hole placed from two edges of the plate). Kept only when
  // it takes a degree of freedom away, so an anchor already on a line (1b) gets its other direction only.
  const extLines = ext.filter((x): x is Extract<typeof x, { type: "line" }> => x.type === "line" && dist(x.from, x.to) > tol);
  if (extLines.length) {
    for (const s of shapes) {
      if (cur.report.dof === 0) break;
      if (!s.ids.some((id) => freeEls().has(id))) continue;
      const a = anchorOf(s.ids);
      if (!a) continue;
      const near = extLines.map((l) => ({ l, d: lineDist(a.at, l) })).sort((p, q) => p.d - q.d);
      const firstL = near.find((n) => n.d > tol);
      if (!firstL) continue;
      const dir = (l: { from: Vec2; to: Vec2 }) => { const u: Vec2 = [l.to[0] - l.from[0], l.to[1] - l.from[1]]; const n = Math.hypot(...u); return [u[0] / n, u[1] / n] as Vec2; };
      const u = dir(firstL.l);
      const across = near.find((n) => n.d > tol && n !== firstL && Math.abs(u[0] * dir(n.l)[1] - u[1] * dir(n.l)[0]) > 1e-6);
      for (const n of [firstL, ...(across ? [across] : [])]) {
        tryAdd({ type: "distance", refs: [a.ref, n.l.id], value: r6(n.d), source: "agent", reason: REASON }, [s.ids[0]!, `${a.words} ${mm(n.d)} from ${n.l.id}`]);
      }
    }
  }

  const main = shapes[0];
  let base: { ref: string; at: Vec2; words: string } | undefined;
  if (main) {
    const [x0, y0, x1, y1] = main.box;
    const centred = Math.abs(x0 + x1) <= tol && Math.abs(y0 + y1) <= tol;
    const outline = main.ids.length > 1 || sk0.elements.find((e) => e.id === main.ids[0])?.type === "line";
    const corners = sketchPoints(cur.sketch).filter((p) => main.ids.includes(p.element) && !p.ref.endsWith(".center"));
    if (centred && outline && cur.report.dof > 0) {
      // Two opposite corners symmetric about the origin (FreeCAD's "symmetric" on a rectangle's diagonal).
      const ll = corners.slice().sort((a, b) => a.at[0] + a.at[1] - (b.at[0] + b.at[1]))[0];
      const ur = ll && corners.find((p) => dist(p.at, [-ll.at[0], -ll.at[1]]) <= tol);
      if (ll && ur) tryAdd({ type: "symmetric", refs: [ll.ref, ur.ref, "origin"], source: "agent", reason: REASON }, [main.ids[0]!, "centred on the origin"]);
    }
    base = anchorOf(main.ids);
    if (base && cur.report.dof > 0) {
      if (dist(base.at, [0, 0]) <= tol) tryAdd({ type: "coincident", refs: [base.ref, "origin"], source: "agent", reason: REASON }, [main.ids[0]!, `${base.words} on the origin`]);
      else {
        if (Math.abs(base.at[0]) > tol) tryAdd({ type: "distanceX", refs: ["origin", base.ref], value: r6(base.at[0]), source: "agent", reason: REASON }, [main.ids[0]!, `${base.words} ${mm(base.at[0])} ${base.at[0] < 0 ? "left of" : "right of"} the origin`]);
        else tryAdd({ type: "pointOn", refs: [base.ref, "y-axis"], source: "agent", reason: REASON }, [main.ids[0]!, `${base.words} on the y axis`]);
        if (Math.abs(base.at[1]) > tol) tryAdd({ type: "distanceY", refs: ["origin", base.ref], value: r6(base.at[1]), source: "agent", reason: REASON }, [main.ids[0]!, `${base.words} ${mm(base.at[1])} ${base.at[1] < 0 ? "below" : "above"} the origin`]);
        else tryAdd({ type: "pointOn", refs: [base.ref, "x-axis"], source: "agent", reason: REASON }, [main.ids[0]!, `${base.words} on the x axis`]);
      }
    }
  }
  // Every other shape from the main one's corner ("position from an edge"), or on the origin when it's there.
  for (const s of shapes.slice(1)) {
    if (cur.report.dof === 0) break;
    if (!s.ids.some((id) => freeEls().has(id))) continue;
    const a = anchorOf(s.ids);
    if (!a) continue;
    const from = base && base.ref !== a.ref ? base : undefined;
    if (dist(a.at, [0, 0]) <= tol) { tryAdd({ type: "coincident", refs: [a.ref, "origin"], source: "agent", reason: REASON }, [s.ids[0]!, `${a.words} on the origin`]); continue; }
    const ref = from?.ref ?? "origin", o = from?.at ?? [0, 0];
    const what = from ? `the ${from.words}` : "the origin";
    const dx = a.at[0] - o[0], dy = a.at[1] - o[1];
    tryAdd({ type: "distanceX", refs: [ref, a.ref], value: r6(dx), source: "agent", reason: REASON }, [s.ids[0]!, `${a.words} ${mm(dx)} ${dx < 0 ? "left of" : "right of"} ${what}`]);
    tryAdd({ type: "distanceY", refs: [ref, a.ref], value: r6(dy), source: "agent", reason: REASON }, [s.ids[0]!, `${mm(dy)} ${dy < 0 ? "below" : "above"} it`]);
  }

  // 7. Whatever is still free: points from the origin, a circle's diameter (rare: odd shapes).
  for (let round = 0; round < 2 && cur.report.dof > 0; round++) {
    for (const f of [...cur.report.free]) {
      const e = el(f.element);
      if (!e) continue;
      if (e.type === "circle") tryAdd({ type: "diameter", refs: [e.id], value: r6(2 * e.radius), source: "agent", reason: REASON }, [e.id, `diameter ${mm(2 * e.radius)}`]);
      for (const p of sketchPoints({ ...cur.sketch, elements: [e] }).filter((q) => q.element === e.id)) {
        const q = at(p.ref);
        if (tryAdd({ type: "distanceX", refs: ["origin", p.ref], value: r6(q[0]), source: "agent", reason: REASON })) say(e.id, `${p.ref} placed from the origin`);
        if (tryAdd({ type: "distanceY", refs: ["origin", p.ref], value: r6(q[1]), source: "agent", reason: REASON })) say(e.id, `${p.ref} placed from the origin`);
      }
    }
  }

  const scheme = [...phrases.entries()].map(([k, w]) => `${k}: ${w.join(", ")}`).join("; ");
  const r = cur.report;
  const text = r.dof === 0
    ? `Fully constrained (0 free): added ${added.length} constraint${added.length === 1 ? "" : "s"}${scheme ? ` (${scheme})` : ""}.`
    : `Still ${r.dof} free after adding ${added.length}: ${r.text} (the plain scheme found nothing more that holds without moving the geometry).`;
  return { ops: added.map((c) => ({ op: "constrain" as const, constraint: c })), sketch: cur.sketch, report: r, scheme, text };
}
