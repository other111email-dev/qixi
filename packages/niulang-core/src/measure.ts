/**
 * Measuring in 3D (Niulang D0101, batch 16 item 5): B-rep edges found in a STEP's triangles, and the numbers
 * between two things a person or an agent picks: points, edges and faces. Portable (Zhinü D0019), the same code
 * in the viewer (a person's clicks) and the server (`niulang.measure`, the agent's tool), so both get the same
 * numbers and no model is needed to measure (D0009). Measuring changes nothing in the part.
 *
 * **Edges** (FITTED): occt-import-js gives each B-rep face's triangles but no edges. An edge is where triangles of
 * two different faces share a side (vertices welded by position to 1e-4 mm); the sides between the same two faces
 * are chained into polylines, one edge per face pair. A face pair meeting along two separate edges (a slot's
 * ends) is one edge here, which is also what a fillet "between ref A and ref B" takes (D0032).
 */
import { fitCircle2 as fitCircle, type FaceFit, type StepFace, type StepMesh, stepFaces } from "./faces.ts";
import type { Transform, Vec3 } from "./format.ts";
import { add, applyDir, applyPoint, cross, dist, dot, len, mm, norm, scale, sub } from "./geom.ts";

/** A B-rep edge: the two faces it lies between, its polylines and what it is. */
export interface MeshEdge {
  index: number;
  /** The two face numbers (lower first), numbered as `stepFaces`. */
  faces: [number, number];
  /** Chains of points along it (usually one). */
  chains: Vec3[][];
  length: number;
  /** A straight edge: from its first point to its last. */
  straight: boolean;
  /** A circle or an arc: centre, axis (unit), radius; `full` when it closes. */
  circle?: { center: Vec3; axis: Vec3; radius: number; full: boolean };
  /** Its ends (none for a closed edge) and its middle (along its length). */
  ends: Vec3[];
  mid: Vec3;
}

const key = (p: Vec3) => `${p[0].toFixed(4)},${p[1].toFixed(4)},${p[2].toFixed(4)}`;

/** Every B-rep edge of a STEP's meshes. */
export function meshEdges(meshes: readonly StepMesh[], faces: readonly StepFace[] = stepFaces(meshes)): MeshEdge[] {
  const at = new Map<string, Vec3>();
  // side "a|b" (sorted vertex keys) → the faces whose triangles have it
  const sides = new Map<string, Set<number>>();
  for (const f of faces) {
    const m = meshes[f.mesh]!;
    const pos = m.attributes.position.array, idx = m.index.array;
    // A mesh body's face (Niulang 0242): only the triangles on its outline can have a side of another face.
    for (let t = f.first; t <= (f.rim === undefined ? f.last : f.first + f.rim - 1); t++) {
      const k = [0, 1, 2].map((c) => {
        const i = idx[3 * t + c]! * 3;
        const p: Vec3 = [pos[i]!, pos[i + 1]!, pos[i + 2]!];
        const s = key(p);
        if (!at.has(s)) at.set(s, p);
        return s;
      });
      for (let c = 0; c < 3; c++) {
        const a = k[c]!, b = k[(c + 1) % 3]!;
        if (a === b) continue;
        const s = a < b ? `${a}|${b}` : `${b}|${a}`;
        let set = sides.get(s);
        if (!set) sides.set(s, (set = new Set()));
        set.add(f.index);
      }
    }
  }
  // Group the sides between exactly two faces by that pair.
  const pairs = new Map<string, [string, string][]>();
  for (const [s, set] of sides) {
    if (set.size !== 2) continue;
    const [fa, fb] = [...set].sort((x, y) => x - y) as [number, number];
    const pk = `${fa}:${fb}`;
    let l = pairs.get(pk);
    if (!l) pairs.set(pk, (l = []));
    const [a, b] = s.split("|") as [string, string];
    l.push([a, b]);
  }
  const out: MeshEdge[] = [];
  for (const [pk, segs] of [...pairs].sort((x, y) => x[0].localeCompare(y[0], "en", { numeric: true }))) {
    const [fa, fb] = pk.split(":").map(Number) as [number, number];
    const chains = chain(segs).map((c) => c.map((s) => at.get(s)!));
    out.push(describeEdge(out.length, [fa, fb], chains));
  }
  return out;
}

/** Join sides into chains (walk from an end where there is one). */
function chain(segs: [string, string][]): string[][] {
  const next = new Map<string, string[]>();
  for (const [a, b] of segs) {
    (next.get(a) ?? next.set(a, []).get(a)!).push(b);
    (next.get(b) ?? next.set(b, []).get(b)!).push(a);
  }
  const used = new Set<string>();
  const sideKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const out: string[][] = [];
  const walk = (start: string) => {
    const c = [start];
    let cur = start;
    for (;;) {
      const n = (next.get(cur) ?? []).find((x) => !used.has(sideKey(cur, x)));
      if (n === undefined) break;
      used.add(sideKey(cur, n));
      c.push(n);
      cur = n;
    }
    if (c.length > 1) out.push(c);
  };
  // Open chains first (from their ends), then closed loops.
  for (const [v, l] of next) if (l.length === 1 && l.some((x) => !used.has(sideKey(v, x)))) walk(v);
  for (const [v, l] of next) if (l.some((x) => !used.has(sideKey(v, x)))) walk(v);
  return out;
}

export function describeEdge(index: number, faces: [number, number], chains: Vec3[][]): MeshEdge {
  const pts = chains.flat();
  let length = 0;
  for (const c of chains) for (let i = 1; i < c.length; i++) length += dist(c[i - 1]!, c[i]!);
  const closed = chains.length === 1 && chains[0]!.length > 3 && dist(chains[0]![0]!, chains[0]!.at(-1)!) < 1e-6;
  const ends = closed ? [] : chains.flatMap((c) => [c[0]!, c.at(-1)!]);
  const mid = pointAlong(chains, length / 2);
  // Straight: one chain, every point on the line from its first to its last point.
  const c0 = chains[0]!;
  const d = sub(c0.at(-1)!, c0[0]!);
  const straight = chains.length === 1 && !closed && len(d) > 1e-9 && c0.every((p) => len(cross(sub(p, c0[0]!), norm(d))) < 1e-3);
  let circle: MeshEdge["circle"];
  if (!straight && pts.length >= 3) circle = fitEdgeCircle(pts, closed);
  return { index, faces, chains, length, straight, ...(circle ? { circle } : {}), ends, mid };
}

function pointAlong(chains: Vec3[][], s: number): Vec3 {
  let left = s;
  for (const c of chains) for (let i = 1; i < c.length; i++) {
    const l = dist(c[i - 1]!, c[i]!);
    if (left <= l && l > 0) return add(c[i - 1]!, scale(sub(c[i]!, c[i - 1]!), left / l));
    left -= l;
  }
  return chains[0]?.[0] ?? [0, 0, 0];
}

/** A circle through the points if they lie on one (in a plane, within 1 % of the radius). */
function fitEdgeCircle(pts: Vec3[], closed: boolean): MeshEdge["circle"] {
  const c = scale(pts.reduce((a, p) => add(a, p), [0, 0, 0] as Vec3), 1 / pts.length);
  let n: Vec3 = [0, 0, 0];
  for (let i = 1; i < pts.length; i++) {
    const x = cross(sub(pts[i - 1]!, c), sub(pts[i]!, c));
    n = dot(x, n) < 0 ? sub(n, x) : add(n, x);
  }
  if (len(n) < 1e-9) return undefined;
  const axis = norm(n);
  if (!pts.every((p) => Math.abs(dot(sub(p, c), axis)) < 1e-3)) return undefined;
  const u = norm(cross(axis, Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
  const v = cross(axis, u);
  const fit = fitCircle(pts.map((p) => [dot(sub(p, c), u), dot(sub(p, c), v)] as [number, number]));
  if (!fit) return undefined;
  const [cx, cy, r] = fit;
  if (!pts.every((p) => Math.abs(Math.hypot(dot(sub(p, c), u) - cx, dot(sub(p, c), v) - cy) - r) <= 0.01 * r + 1e-3)) return undefined;
  return { center: add(c, add(scale(u, cx), scale(v, cy))), axis, radius: r, full: closed };
}

// ── Measuring ────────────────────────────────────────────────────────────────

/** What can be measured: a point, an edge or a face (in one frame: a body's own, or the item's / assembly's). */
export type MeasureTarget =
  | { kind: "point"; at: Vec3; label?: string }
  | { kind: "edge"; edge: MeshEdge; label?: string }
  | { kind: "face"; face: FaceFit; size?: [number, number]; label?: string }
  /** A kept measurement's line (batch 17 item 9.3, Niulang D0123): from → to, measured from like an edge. */
  | { kind: "line"; from: Vec3; to: Vec3; label?: string };

export interface Measurement {
  /** A flat face with a straight edge: how long it is along its longest one, and across. */
  size?: [number, number];
  /** distance (point to point, edge to edge…), gap (parallel faces), axes (between two axes), angle, diameter, length, area, size. */
  kind: "distance" | "gap" | "axes" | "angle" | "diameter" | "length" | "area" | "size";
  value: number;
  unit: "mm" | "°" | "mm²";
  /** In words with the number: "22.80 mm between the axes (Ø1.00 and Ø1.00)". */
  text: string;
  /** Where the dimension is drawn: from → to (equal for an area). */
  from: Vec3;
  to: Vec3;
  /** A size's box (min, max). */
  box?: [Vec3, Vec3];
  /** A three-point angle's vertex: drawn from → via → to (batch 17 item 9.2). */
  via?: Vec3;
  /** to − from, for a distance between two places (point to point, edges, a gap): ΔX / ΔY / ΔZ (batch 17 item 9.1). */
  delta?: Vec3;
  /** Two round things (holes, pins, circles) side by side: centre to centre, and the nearest and farthest their rims come. */
  round?: { centres: number; min: number; max: number };
}

/** A flat face along its longest straight edge, and across it: a side's width and height. None for one without a straight edge. */
export function flatSize(face: number, normal: Vec3 | undefined, edges: readonly MeshEdge[]): [number, number] | undefined {
  const own = edges.filter((e) => e.faces.includes(face)), long = own.filter((e) => e.straight && e.ends.length > 1).sort((a, b) => b.length - a.length)[0];
  if (!long || !normal) return undefined;
  const d = scale(sub(long.ends.at(-1)!, long.ends[0]!), 1 / dist(long.ends[0]!, long.ends.at(-1)!));
  const w: Vec3 = [normal[1] * d[2] - normal[2] * d[1], normal[2] * d[0] - normal[0] * d[2], normal[0] * d[1] - normal[1] * d[0]];
  // An arc's outermost place is seldom one of its points: its circle's own, where the arc comes by there.
  const outermost = (e: MeshEdge, u: Vec3): number[] => {
    const c = e.circle;
    // Between two neighbouring points of the arc, not beyond its end.
    const passes = (q: Vec3) => e.chains.some((ch) => ch.slice(1).some((p, i) => { const l = dist(p, ch[i]!) * (1 + 1e-6); return dist(p, q) <= l && dist(ch[i]!, q) <= l; }));
    return !c ? [] : [1, -1].flatMap((s) => { const q = add(c.center, scale(u, s * c.radius)); return c.full || passes(q) ? [dot(q, u)] : []; });
  };
  const across = (u: Vec3) => { const at = own.flatMap((e) => [...e.chains.flat().map((p) => dot(p, u)), ...outermost(e, u)]); return Math.max(...at) - Math.min(...at); };
  return [across(d), across(w)];
}

/** A target moved by a transform (a part's place in an assembly, a body's group in the viewer). */
export function placeTarget(t: MeasureTarget, tr: Transform): MeasureTarget {
  const P = (p: Vec3) => applyPoint(tr, p), D = (d: Vec3) => applyDir(tr, d);
  if (t.kind === "point") return { ...t, at: P(t.at) };
  if (t.kind === "line") return { ...t, from: P(t.from), to: P(t.to) };
  if (t.kind === "edge") {
    const e = t.edge;
    return { ...t, edge: { ...e, chains: e.chains.map((c) => c.map(P)), ends: e.ends.map(P), mid: P(e.mid), ...(e.circle ? { circle: { ...e.circle, center: P(e.circle.center), axis: D(e.circle.axis) } } : {}) } };
  }
  const f = t.face;
  const corners = boxCorners(f.bbox).map(P);
  return { ...t, face: { ...f, centroid: P(f.centroid), ...(f.normal ? { normal: D(f.normal) } : {}), ...(f.axis ? { axis: D(f.axis) } : {}), ...(f.axisPoint ? { axisPoint: P(f.axisPoint) } : {}), bbox: boxOf(corners) } };
}

const boxCorners = ([lo, hi]: [Vec3, Vec3]): Vec3[] => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]] as Vec3);

/** The box around points. */
export function boxOf(pts: Iterable<Vec3>): [Vec3, Vec3] {
  const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of pts) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k]!, p[k]!); hi[k] = Math.max(hi[k]!, p[k]!); }
  return [lo, hi];
}

/** The overall size of a box: "73.70 × 33.80 × 3.00 mm" (X × Y × Z), drawn along its three edges from the low corner. */
export function sizeOf(box: [Vec3, Vec3], what = "Size"): Measurement {
  const [lo, hi] = box;
  const d = sub(hi, lo);
  return { kind: "size", value: Math.max(...d), unit: "mm", text: `${what} ${mm(d[0])} × ${mm(d[1])} × ${mm(d[2])} mm (X × Y × Z)`, from: lo, to: hi, box };
}

const PARALLEL = 0.9998; // within ~1.1°

/** A target on its own: a hole's or a circle's diameter, an edge's length, a face's area. */
export function measureOne(t: MeasureTarget): Measurement {
  const name = t.label ? `${t.label}: ` : "";
  if (t.kind === "point") return { kind: "distance", value: 0, unit: "mm", text: `${name}point at (${t.at.map((x) => mm(x)).join(", ")}) mm`, from: t.at, to: t.at };
  if (t.kind === "line") return { kind: "length", value: dist(t.from, t.to), unit: "mm", text: `${name}line ${mm(dist(t.from, t.to))} mm long`, from: t.from, to: t.to, delta: sub(t.to, t.from) };
  if (t.kind === "edge") {
    const e = t.edge;
    if (e.circle?.full) {
      const r = perpTo(e.circle.axis);
      return { kind: "diameter", value: 2 * e.circle.radius, unit: "mm", text: `${name}Ø${mm(2 * e.circle.radius)} mm circle`, from: add(e.circle.center, scale(r, -e.circle.radius)), to: add(e.circle.center, scale(r, e.circle.radius)) };
    }
    const [a, b] = e.ends.length >= 2 ? [e.ends[0]!, e.ends.at(-1)!] : [e.chains[0]![0]!, e.mid];
    const arc = e.circle ? ` (arc, R${mm(e.circle.radius)} mm)` : e.straight ? "" : " (along the edge)";
    return { kind: "length", value: e.length, unit: "mm", text: `${name}edge ${mm(e.length)} mm long${arc}`, from: a, to: b };
  }
  const f = t.face;
  if (f.surface === "cylinder" && f.radius !== undefined && f.axis && f.axisPoint) {
    const r = perpTo(f.axis);
    const c = add(f.axisPoint, scale(f.axis, f.span ? f.span[1] : 0));
    const long = f.span ? ` · ${mm(f.span[1] - f.span[0])} mm long` : "";
    return { kind: "diameter", value: 2 * f.radius, unit: "mm", text: `${name}Ø${mm(2 * f.radius)} mm cylinder${long}`, from: add(c, scale(r, -f.radius)), to: add(c, scale(r, f.radius)) };
  }
  return { kind: "area", value: f.area, unit: "mm²", text: `${name}${f.surface === "plane" ? "flat face" : "face"}, ${f.area.toFixed(1)} mm²${t.size ? `, ${mm(t.size[0])} × ${mm(t.size[1])} mm` : ""}`, from: f.centroid, to: f.centroid, ...(t.size ? { size: t.size } : {}) };
}

/** Between two targets: the gap of parallel faces, the distance between axes, the angle of faces that aren't parallel, else the shortest distance. */
export function measureTwo(a: MeasureTarget, b: MeasureTarget): Measurement {
  const la = a.label ?? what(a), lb = b.label ?? what(b);
  const between = ` between ${la} and ${lb}`;
  const A = shape(a), B = shape(b);
  const distance = (from: Vec3, to: Vec3, kind: Measurement["kind"] = "distance", extra = ""): Measurement => ({ kind, value: dist(from, to), unit: "mm", text: `${mm(dist(from, to))} mm${between}${extra}`, from, to, delta: sub(to, from) });
  // Two planes.
  if (A.plane && B.plane) {
    const c = dot(A.plane.n, B.plane.n);
    if (Math.abs(c) >= PARALLEL) {
      const g = dot(sub(B.plane.p, A.plane.p), A.plane.n);
      return distance(A.plane.p, add(A.plane.p, scale(A.plane.n, g)), "gap", " (parallel faces)");
    }
    const deg = (Math.acos(Math.min(1, Math.abs(c))) * 180) / Math.PI;
    return { kind: "angle", value: deg, unit: "°", text: `${deg.toFixed(1)}°${between}`, from: A.plane.p, to: B.plane.p };
  }
  // Two axes (holes, pins, circular edges).
  if (A.axis && B.axis) {
    const c = dot(A.axis.d, B.axis.d);
    const dia = A.axis.r !== undefined && B.axis.r !== undefined ? ` (Ø${mm(2 * A.axis.r)} and Ø${mm(2 * B.axis.r)})` : "";
    if (Math.abs(c) >= PARALLEL) {
      const w = sub(B.axis.p, A.axis.p);
      const perp = sub(w, scale(A.axis.d, dot(w, A.axis.d)));
      const c2c = len(perp);
      const round = A.axis.r !== undefined && B.axis.r !== undefined ? { round: { centres: c2c, min: c2c - A.axis.r - B.axis.r, max: c2c + A.axis.r + B.axis.r } } : {};
      return { ...distance(A.axis.p, add(A.axis.p, perp), "axes"), text: `${mm(c2c)} mm between the axes of ${la} and ${lb}${dia}`, ...round };
    }
    const deg = (Math.acos(Math.min(1, Math.abs(c))) * 180) / Math.PI;
    return { kind: "angle", value: deg, unit: "°", text: `${deg.toFixed(1)}° between the axes of ${la} and ${lb}`, from: A.axis.p, to: B.axis.p };
  }
  // An axis and a plane: parallel → the axis's distance from the plane; else the angle between them.
  const ap = A.axis && B.plane ? { ax: A.axis, pl: B.plane, flip: false } : B.axis && A.plane ? { ax: B.axis, pl: A.plane, flip: true } : undefined;
  if (ap) {
    const s = dot(ap.ax.d, ap.pl.n);
    if (Math.abs(s) <= 0.02) {
      const g = dot(sub(ap.ax.p, ap.pl.p), ap.pl.n);
      const foot = sub(ap.ax.p, scale(ap.pl.n, g));
      return ap.flip ? distance(foot, ap.ax.p) : distance(ap.ax.p, foot);
    }
    if (Math.abs(s) >= PARALLEL) {
      // Square to the plane: where the axis meets it is the point; the distance is along the plane… nothing between them.
      const g = dot(sub(ap.ax.p, ap.pl.p), ap.pl.n);
      const foot = sub(ap.ax.p, scale(ap.pl.n, g));
      return ap.flip ? distance(foot, ap.ax.p, "distance", " (the axis is square to the face)") : distance(ap.ax.p, foot, "distance", " (the axis is square to the face)");
    }
    const deg = 90 - (Math.acos(Math.min(1, Math.abs(s))) * 180) / Math.PI;
    return { kind: "angle", value: deg, unit: "°", text: `${deg.toFixed(1)}°${between}`, from: ap.flip ? ap.pl.p : ap.ax.p, to: ap.flip ? ap.ax.p : ap.pl.p };
  }
  // A plane and a line (a straight edge, a measurement's line) at an angle to it: the angle (D0123).
  const lp = A.line && B.plane ? { ln: A.line, pl: B.plane } : B.line && A.plane ? { ln: B.line, pl: A.plane } : undefined;
  if (lp && Math.abs(dot(lp.ln.d, lp.pl.n)) > 1 - PARALLEL) {
    const deg = 90 - (Math.acos(Math.min(1, Math.abs(dot(lp.ln.d, lp.pl.n)))) * 180) / Math.PI;
    return { kind: "angle", value: deg, unit: "°", text: `${deg.toFixed(1)}°${between}`, from: A.line ? A.line.mid : A.plane!.p, to: B.line ? B.line.mid : B.plane!.p };
  }
  // A plane and anything else (a point, a straight edge): along the normal from the nearest of its points.
  if (A.plane || B.plane) {
    const pl = (A.plane ?? B.plane)!;
    const other = A.plane ? B : A;
    const pts = other.points;
    let best = pts[0]!;
    for (const p of pts) if (Math.abs(dot(sub(p, pl.p), pl.n)) < Math.abs(dot(sub(best, pl.p), pl.n))) best = p;
    const foot = sub(best, scale(pl.n, dot(sub(best, pl.p), pl.n)));
    const straightPar = other.line && Math.abs(dot(other.line.d, pl.n)) < 1 - PARALLEL ? " (parallel)" : "";
    return A.plane ? distance(foot, best, "distance", straightPar) : distance(best, foot, "distance", straightPar);
  }
  // An axis and a line at an angle to it: the angle (D0123).
  const al = A.axis && B.line ? { ax: A.axis, ln: B.line } : B.axis && A.line ? { ax: B.axis, ln: A.line } : undefined;
  if (al && Math.abs(dot(al.ax.d, al.ln.d)) < PARALLEL) {
    const deg = (Math.acos(Math.min(1, Math.abs(dot(al.ax.d, al.ln.d)))) * 180) / Math.PI;
    return { kind: "angle", value: deg, unit: "°", text: `${deg.toFixed(1)}° between the axis of ${A.axis ? la : lb} and ${A.axis ? lb : la}`, from: al.ax.p, to: al.ln.mid };
  }
  // An axis and points (a hole and a corner): distance from the axis.
  if (A.axis || B.axis) {
    const ax = (A.axis ?? B.axis)!;
    const other = A.axis ? B : A;
    let best: [Vec3, Vec3] | undefined;
    for (const p of other.points) {
      const foot = add(ax.p, scale(ax.d, dot(sub(p, ax.p), ax.d)));
      if (!best || dist(p, foot) < dist(best[0], best[1])) best = [p, foot];
    }
    return A.axis ? distance(best![1], best![0], "distance", " (from the axis)") : distance(best![0], best![1], "distance", " (to the axis)");
  }
  // Two straight parallel edges: their distance apart.
  if (A.line && B.line && Math.abs(dot(A.line.d, B.line.d)) >= PARALLEL) {
    const w = sub(B.line.p, A.line.p);
    const perp = sub(w, scale(A.line.d, dot(w, A.line.d)));
    const from = A.line.mid;
    return distance(from, add(from, perp), "distance", " (parallel edges)");
  }
  // Two straight edges that aren't parallel: their angle (batch 17 item 9.2). Meeting at a corner: the angle there,
  // between the edges going away from it (so a hexagon's corner is 120°); else between the lines (0–90°).
  if (A.line && B.line) {
    const [a0, a1] = [A.points[0]!, A.points.at(-1)!], [b0, b1] = [B.points[0]!, B.points.at(-1)!];
    const tol = 1e-3;
    const meet = [[a0, a1, b0, b1], [a0, a1, b1, b0], [a1, a0, b0, b1], [a1, a0, b1, b0]].find(([p, , q]) => dist(p!, q!) < tol);
    if (meet) {
      const [v, pa, , pb] = meet as [Vec3, Vec3, Vec3, Vec3];
      const m = angleAt(pa, v, pb, la, lb);
      return { ...m, text: `${m.value.toFixed(1)}°${between} (they meet at a corner)` };
    }
    const deg = (Math.acos(Math.min(1, Math.abs(dot(A.line.d, B.line.d)))) * 180) / Math.PI;
    const [p, q] = closest(A.points, B.points);
    return { kind: "angle", value: deg, unit: "°", text: `${deg.toFixed(1)}°${between} (${mm(dist(p, q))} mm apart at the closest)`, from: A.line.mid, to: B.line.mid };
  }
  // A straight edge and a point: the nearest place along the edge, not its nearer end.
  const ends = A.line && B.points.length === 1 ? A.points : B.line && A.points.length === 1 ? B.points : undefined;
  if (ends) {
    const p = (A.line ? B : A).points[0]!, a = ends[0]!, d = sub(ends.at(-1)!, a);
    const foot = add(a, scale(d, Math.max(0, Math.min(1, dot(sub(p, a), d) / dot(d, d)))));
    return A.line ? distance(foot, p) : distance(p, foot);
  }
  // Otherwise the shortest distance between their points.
  const [p, q] = closest(A.points, B.points);
  return distance(p, q);
}

/** Where a target is as one point (for a three-point angle): the point, a circle's or hole's centre, an edge's middle, a face's centre. */
export function pointOf(t: MeasureTarget): Vec3 {
  if (t.kind === "point") return t.at;
  if (t.kind === "line") return scale(add(t.from, t.to), 0.5);
  if (t.kind === "edge") return t.edge.circle?.full ? t.edge.circle.center : t.edge.mid;
  return t.face.surface === "cylinder" && t.face.axisPoint ? t.face.axisPoint : t.face.centroid;
}

/** The angle at `vertex` between the lines to `a` and to `c` (0–180°), drawn a → vertex → c. */
export function angleAt(a: Vec3, vertex: Vec3, c: Vec3, la = "the first point", lc = "the third point", lv?: string): Measurement {
  const u = sub(a, vertex), w = sub(c, vertex);
  const deg = len(u) < 1e-9 || len(w) < 1e-9 ? 0 : (Math.acos(Math.max(-1, Math.min(1, dot(norm(u), norm(w))))) * 180) / Math.PI;
  const at = lv ? ` at ${lv}` : "";
  return { kind: "angle", value: deg, unit: "°", text: `${deg.toFixed(1)}°${at} between ${la} and ${lc}`, from: a, to: c, via: vertex };
}

/** Three things clicked, the middle one the vertex (batch 17 item 9.2): the angle there. */
export function measureThree(a: MeasureTarget, v: MeasureTarget, c: MeasureTarget): Measurement {
  return angleAt(pointOf(a), pointOf(v), pointOf(c), a.label ?? what(a), c.label ?? what(c), v.label ?? what(v));
}

/** A face, an edge or a point in words. */
function what(t: MeasureTarget): string {
  if (t.kind === "point") return "the point";
  if (t.kind === "line") return "the measurement's line";
  if (t.kind === "edge") return t.edge.circle?.full ? `the Ø${mm(2 * t.edge.circle.radius)} circle` : "the edge";
  if (t.face.surface === "cylinder") return `the Ø${mm(2 * (t.face.radius ?? 0))} cylinder`;
  return t.face.surface === "plane" ? "the flat face" : "the face";
}

interface Shape {
  plane?: { p: Vec3; n: Vec3 };
  axis?: { p: Vec3; d: Vec3; r?: number };
  line?: { p: Vec3; d: Vec3; mid: Vec3 };
  points: Vec3[];
}

/** What a target is for measuring: a plane, an axis, a line and its points. */
function shape(t: MeasureTarget): Shape {
  if (t.kind === "point") return { points: [t.at] };
  if (t.kind === "line") {
    const d = sub(t.to, t.from);
    return len(d) < 1e-9 ? { points: [t.from] } : { line: { p: t.from, d: norm(d), mid: scale(add(t.from, t.to), 0.5) }, points: [t.from, t.to] };
  }
  if (t.kind === "edge") {
    const e = t.edge;
    const points = e.chains.flat();
    if (e.circle) return { axis: { p: e.circle.center, d: e.circle.axis, r: e.circle.radius }, points: [e.circle.center] };
    if (e.straight) {
      const c = e.chains[0]!;
      return { line: { p: c[0]!, d: norm(sub(c.at(-1)!, c[0]!)), mid: e.mid }, points };
    }
    return { points };
  }
  const f = t.face;
  if (f.surface === "plane" && f.normal) return { plane: { p: f.centroid, n: f.normal }, points: [f.centroid] };
  if (f.surface === "cylinder" && f.axis && f.axisPoint) return { axis: { p: f.axisPoint, d: f.axis, ...(f.radius !== undefined ? { r: f.radius } : {}) }, points: [f.axisPoint] };
  return { points: [f.centroid] };
}

function closest(a: Vec3[], b: Vec3[]): [Vec3, Vec3] {
  let best: [Vec3, Vec3] = [a[0]!, b[0]!];
  let d = Infinity;
  // Points against points, then against the segments between b's points for the exact foot.
  for (const p of a) for (let i = 0; i < b.length; i++) {
    const q = i + 1 < b.length ? footOnSegment(p, b[i]!, b[i + 1]!) : b[i]!;
    const x = dist(p, q);
    if (x < d) { d = x; best = [p, q]; }
  }
  return best;
}

function footOnSegment(p: Vec3, a: Vec3, b: Vec3): Vec3 {
  const ab = sub(b, a);
  const l = dot(ab, ab);
  if (l === 0) return a;
  return add(a, scale(ab, Math.max(0, Math.min(1, dot(sub(p, a), ab) / l))));
}

/** A unit vector square to d (for drawing a diameter across a circle). */
function perpTo(d: Vec3): Vec3 {
  return norm(cross(d, Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
}

// ── Snapping (Measure, batch 17 item 5) ──────────────────────────────────────

/** A point Measure snaps to: a corner (an edge's end), an edge's middle, a circle's centre. */
export interface SnapPoint { at: Vec3; what: "corner" | "middle" | "centre" }

/**
 * How near the pointer a snap point must be on screen, in px. FITTED: 9 px (batch 16) was too small to hit a corner
 * reliably (Ben, 2026-11-28: "can't click on vertices?"); 14 px is about a fingertip's width on a laptop trackpad.
 */
export const SNAP_RADIUS_PX = 14;

/** Every snap point of a body's edges, each place once (a corner is the end of three edges): corners first. */
export function snapPoints(edges: readonly MeshEdge[]): SnapPoint[] {
  const out: SnapPoint[] = [];
  const seen = new Set<string>();
  const put = (at: Vec3, what: SnapPoint["what"]) => {
    const k = `${what[0]}${key(at)}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ at, what });
  };
  for (const e of edges) for (const p of e.ends) put(p, "corner");
  for (const e of edges) if (e.ends.length) put(e.mid, "middle");
  for (const e of edges) if (e.circle) put(e.circle.center, "centre");
  return out;
}

const RANK: Record<SnapPoint["what"], number> = { corner: 0, centre: 1, middle: 2 };

/**
 * The snap point to take for a pointer at `px`: the nearest on screen within `radius` that can be seen, searched over
 * every point given (every face's edges, not just the face under the pointer, so pointing just outside a corner,
 * off the part's outline, still finds it). Within 2 px of each other a corner wins over a centre over a middle.
 * `project` gives a point's screen place (undefined: behind the camera); `seen` says whether nothing hides it.
 */
export function nearestSnap<P extends SnapPoint>(points: readonly P[], px: { x: number; y: number }, project: (p: Vec3) => { x: number; y: number } | undefined, seen: (p: P) => boolean = () => true, radius = SNAP_RADIUS_PX): (P & { d: number }) | undefined {
  const near: (P & { d: number })[] = [];
  for (const p of points) {
    const s = project(p.at);
    if (!s) continue;
    const d = Math.hypot(s.x - px.x, s.y - px.y);
    if (d <= radius) near.push({ ...p, d });
  }
  near.sort((a, b) => (Math.abs(a.d - b.d) <= 2 ? RANK[a.what] - RANK[b.what] || a.d - b.d : a.d - b.d));
  return near.find((p) => seen(p));
}

// ── Corners as things to pick (batch 18 item 5, Niulang D0137) ───────────────────────────────────────

/** A corner ref (Niulang D0137): a point ref on two or more faces, named where those faces meet. Not a face's name. */
export const isCornerRef = (r: { geometry: { type: string }; faces: readonly unknown[] }): boolean => r.geometry.type === "point" && r.faces.length > 1;

/** A corner of a body: where edges end, with the faces and edges that meet there (body frame). */
export interface Corner { at: Vec3; faces: number[]; edges: number[] }

/** Every corner of a body's edges, each place once, with the faces and edges meeting there (sorted, for stable names). */
export function cornersOf(edges: readonly MeshEdge[]): Corner[] {
  const by = new Map<string, Corner>();
  for (const e of edges) for (const p of e.ends) {
    const k = key(p);
    let c = by.get(k);
    if (!c) by.set(k, (c = { at: p, faces: [], edges: [] }));
    for (const f of e.faces) if (!c.faces.includes(f)) c.faces.push(f);
    if (!c.edges.includes(e.index)) c.edges.push(e.index);
  }
  return [...by.values()].map((c) => ({ ...c, faces: c.faces.sort((a, b) => a - b), edges: c.edges.sort((a, b) => a - b) }));
}

/**
 * A corner's place from its faces (a corner ref after a rebuild, Niulang D0137): where three of its flat faces
 * meet, when three of them have independent normals (a box's corner); else undefined (the caller keeps the last place).
 */
export function cornerPoint(faces: readonly { surface: string; normal?: Vec3; centroid: Vec3 }[]): Vec3 | undefined {
  const planes = faces.filter((f) => f.surface === "plane" && f.normal);
  for (let i = 0; i < planes.length; i++) for (let j = i + 1; j < planes.length; j++) for (let k = j + 1; k < planes.length; k++) {
    const [a, b, c] = [planes[i]!, planes[j]!, planes[k]!];
    const n1 = a.normal!, n2 = b.normal!, n3 = c.normal!;
    const det = dot(n1, cross(n2, n3));
    if (Math.abs(det) < 1e-6) continue;
    const d1 = dot(n1, a.centroid), d2 = dot(n2, b.centroid), d3 = dot(n3, c.centroid);
    const p = add(add(scale(cross(n2, n3), d1), scale(cross(n3, n1), d2)), scale(cross(n1, n2), d3));
    return scale(p, 1 / det).map((x) => { const r = Number(x.toFixed(4)); return Object.is(r, -0) ? 0 : r; }) as unknown as Vec3;
  }
  return undefined;
}

/**
 * A corner's name until it has one of its own (D0111-style, as an edge is named by its two faces): the first named
 * face among its faces and the corner's number on that face, "Top › corner 2", numbered over that face's corners
 * from the highest (z, then y, then x). No named face: "Corner (faces 1, 4, 5)".
 */
export function cornerName(c: Corner, all: readonly Corner[], faceName: (face: number) => string | undefined): string {
  for (const f of c.faces) {
    const name = faceName(f);
    if (!name) continue;
    const on = all.filter((x) => x.faces.includes(f)).sort((p, q) => q.at[2] - p.at[2] || q.at[1] - p.at[1] || q.at[0] - p.at[0]);
    return `${name} › corner ${on.findIndex((x) => key(x.at) === key(c.at)) + 1}`;
  }
  return `Corner (faces ${c.faces.join(", ")})`;
}
