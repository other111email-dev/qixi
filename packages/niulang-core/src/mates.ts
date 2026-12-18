/**
 * Mates: how the parts of an assembly sit against each other (Niulang D0039–D0042, batch 12 item 11,
 * PLAN §5.6 "draw to mate"). Portable (Zhinü D0019): it reads an `AssemblyView` and nothing else, so the
 * server, the CLI, the MCP server and the app solve the same way.
 *
 *  - **Format** (D0039): `<assembly cell>/views/assembly/mates.json`, a map id → mate node (`kind: "mate"`,
 *    `schemaVersion` 1). A mate joins two **ends**, each an instance of the assembly and a reference on it
 *    by name (D0003, never a face number): `ref:<id>` (a named ref's axis or plane), `ref:<id>#end` (the
 *    plane at the end of an axis ref: a standoff's top), `hole:<designator>` (a board hole's axis) and
 *    `face:top` / `face:bottom` (a board's faces).
 *  - **Types** (D0039; FreeCAD 1.1.4's Assembly joints in brackets, `Mod/Assembly/JointObject.py`
 *    `JointTypes`): coincident plane ⟷ plane (Distance, 0), distance (Distance), concentric axis ⟷ axis
 *    (Cylindrical), insert axis ⟷ axis with the ends meeting (Revolute), angle (Angle), ground (the
 *    GroundedJoint: that instance doesn't move).
 *  - **Flip** (FreeCAD's "Reverse", `Joint.flipOnePart` → `matchJCS(reverse=True)`): coincident faces
 *    against each other (normals opposite) unless flipped; concentric axes the same way round unless
 *    flipped. A new mate takes whichever is closer to where the parts are now, as FreeCAD's `preSolve`
 *    does ("match them in the current closest direction, ie either matched or flipped").
 *  - **Solver** (D0040, own, FITTED: FreeCAD's OndselSolver is compiled C++ and wasn't read): rigid parts,
 *    positions only (no motion). Damped least squares (Levenberg–Marquardt) on six movements per free
 *    instance, about its mate points' centre; what's free afterwards from the rank of the constraints'
 *    Jacobian, said in words ("slide along z", "turn about P5's axis"); mates that can't all hold are
 *    named with by how much.
 *  - **Draw to mate** (D0041): `hitTest` turns an arrow's end (a point in assembly mm on an instance) into
 *    named ends, in code; `proposeMate` picks the type from the two ends' geometry, the readings to Tab
 *    through, and a question only when it's ambiguous; `suggestMates` proposes mates for what's still free,
 *    each with its reason. No model anywhere here (hard rule 1).
 */
import { z } from "zod";
import type { AssemblyView, ItemView } from "./api.ts";
import { Provenance, type Transform, type Vec3 } from "./format.ts";
import { add, applyDir, applyPoint, axisAngle, cross, dot, len, mm, norm, rotate, scale, sub } from "./geom.ts";

export const MATE_SCHEMA_VERSION = 1;

export const MateType = z.enum(["coincident", "distance", "concentric", "insert", "angle", "ground"]);
export type MateType = z.infer<typeof MateType>;

/** One end of a mate: an instance of the assembly and a reference on it (see the top of this file). */
export const MateEnd = z.object({ instance: z.string(), ref: z.string() });
export type MateEnd = z.infer<typeof MateEnd>;

export const Mate = z.object({
  id: z.string(),
  kind: z.literal("mate"),
  schemaVersion: z.literal(MATE_SCHEMA_VERSION),
  mate: MateType,
  /** Readable: "P5 ⟷ Standoff 2". */
  title: z.string(),
  /** The end that moves to `b` when the mate is made (the arrow's tail); ground: the grounded instance. */
  a: MateEnd,
  b: MateEnd.optional(),
  /** FreeCAD's Reverse: faces the same way / axes the other way round. */
  flip: z.boolean().default(false),
  /** distance: the gap in mm (a in front of b); insert: along the axis; coincident and concentric: 0. */
  offset: z.number().default(0),
  /** angle: degrees between the two normals or axes. */
  angle: z.number().optional(),
  /** How far the solved parts may miss this mate (mm, or degrees ÷ 10 for directions) before it counts as conflicting. */
  tolerance: z.number().nonnegative().optional(),
  /** kept: solved into the assembly; proposed: an agent's, waiting for a person (Zhinü D0041). */
  state: z.enum(["kept", "proposed"]).default("kept"),
  suppressed: z.boolean().default(false),
  /** Why this type (from the geometry, or the agent's words). */
  reason: z.string().optional(),
  /** The mounting interface this mate places (Niulang D0011), if any. */
  interface: z.string().optional(),
  about: z.array(z.record(z.string(), z.unknown())).default([]),
  provenance: Provenance,
});
export type Mate = z.infer<typeof Mate>;
export const MatesFile = z.record(z.string(), Mate);
export type MatesFile = z.infer<typeof MatesFile>;

/** A mate before it has an id or provenance (what proposals and `mate.add` carry). */
export type MateDraft = Omit<Mate, "id" | "kind" | "schemaVersion" | "about" | "provenance" | "state" | "suppressed" | "flip" | "offset"> & Partial<Pick<Mate, "flip" | "offset" | "state" | "suppressed">>;

/** FITTED defaults (D0040, D0041). */
export const MATE_DEFAULTS = {
  /** Exact mates: allowed miss in mm. */
  exactMm: 0.001,
  /** A board hole on an axis has clearance: allowed miss as the fit check's mounting tolerance (D0011). */
  holeMm: 0.2,
  /** Hit test: a point this close (mm) to a plane is on it. */
  onPlaneMm: 0.35,
  /** Hit test: this close to a cylinder's surface, or inside a hole's circle plus this. */
  onAxisMm: 0.6,
  /** Two planes this close to parallel (|cos|) are parallel; a gap above `flushMm` asks "flush or keep the gap?". */
  parallelCos: 0.985,
  flushMm: 0.01,
  /** |cos| below this: which way round is unclear, so the proposal asks. */
  unclearCos: 0.35,
};

// ── Ends resolved to geometry ─────────────────────────────────────────────────────────────────────────

/** A corner (a point ref, batch 18 item 5, Niulang D0137) is a `point`: it meets another point, lies on a face or on an axis. */
export type LocalGeom = { kind: "plane"; p: Vec3; n: Vec3 } | { kind: "axis"; p: Vec3; d: Vec3; r?: number } | { kind: "point"; p: Vec3 };
export interface ResolvedEnd {
  end: MateEnd;
  /** "P5", "Standoff 2 · top", "board bottom". */
  name: string;
  /** In the instance's own frame. */
  local: LocalGeom;
  /** What it is, for the type: a board hole, a pin or standoff (an axis ref), a face, a corner (a point ref). */
  what: "hole" | "axis" | "plane" | "point";
  role?: string;
}

type Inst = AssemblyView["instances"][number];

const boardPoint = (p: [number, number], z = 0): Vec3 => [p[0], -p[1], z];

function boardCentre(v: ItemView): [number, number] {
  const pts = v.board?.outline.flat() ?? [];
  if (!pts.length) return [0, 0];
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

function instanceOf(view: AssemblyView, id: string): Inst {
  const i = view.instances.find((x) => x.id === id || x.alias.toLowerCase() === id.toLowerCase());
  if (!i) throw new Error(`no instance "${id}" in ${view.item.title} (instances: ${view.instances.map((x) => `${x.id} (${x.alias})`).join(", ")})`);
  return i;
}

/** An end's geometry in its instance's frame, with its readable name; throws in words when it isn't there. */
export function resolveEnd(view: AssemblyView, end: MateEnd): ResolvedEnd {
  const inst = instanceOf(view, end.instance);
  const e = { instance: inst.id, ref: end.ref };
  const r = end.ref.trim();
  const board = inst.view.board;
  if (r.startsWith("hole:")) {
    if (!board) throw new Error(`${inst.alias} isn't a board, so it has no hole ${r.slice(5)}`);
    const h = board.holes.find((x) => x.ref.toLowerCase() === r.slice(5).toLowerCase());
    if (!h) throw new Error(`${inst.alias} has no mounting hole ${r.slice(5)} (holes: ${board.holes.map((x) => x.ref).join(", ") || "none"})`);
    return { end: { ...e, ref: `hole:${h.ref}` }, name: h.ref, local: { kind: "axis", p: boardPoint(h.at, 0), d: [0, 0, 1], r: h.diameter / 2 }, what: "hole" };
  }
  if (r === "face:top" || r === "face:bottom") {
    if (!board) throw new Error(`${inst.alias} isn't a board: name its faces as refs and mate those`);
    const c = boardCentre(inst.view);
    return r === "face:top"
      ? { end: e, name: `${inst.alias} top`, local: { kind: "plane", p: boardPoint(c, board.thickness), n: [0, 0, 1] }, what: "plane" }
      : { end: e, name: `${inst.alias} bottom`, local: { kind: "plane", p: boardPoint(c, 0), n: [0, 0, -1] }, what: "plane" };
  }
  const m = /^ref:([^#]+)(#end)?$/.exec(r) ?? /^([^#:]+)(#end)?$/.exec(r);
  if (!m) throw new Error(`"${r}" isn't an end: use ref:<id>, ref:<id>#end, hole:<designator>, face:top or face:bottom`);
  const key = m[1]!.trim();
  const refs = inst.view.bodies.flatMap((b) => b.refs);
  const ref = refs.find((x) => x.id === key) ?? refs.find((x) => x.name.toLowerCase() === key.toLowerCase() || x.aliases.some((a) => a.toLowerCase() === key.toLowerCase()));
  if (!ref) throw new Error(`${inst.alias} has no ref "${key}" (refs: ${refs.map((x) => x.name).join(", ") || "none"})`);
  if (ref.lost) throw new Error(`${ref.name} of ${inst.alias} is lost (its faces weren't found again): name it again before mating it`);
  const g = ref.geometry;
  const re = { instance: inst.id, ref: `ref:${ref.id}${m[2] ?? ""}` };
  if (m[2]) {
    if (g.type !== "axis") throw new Error(`${ref.name} isn't an axis, so it has no end: mate the face itself (ref:${ref.id})`);
    return { end: re, name: `${ref.name} · top`, local: { kind: "plane", p: g.origin, n: norm(g.dir) }, what: "plane", role: ref.role };
  }
  if (g.type === "axis") return { end: re, name: ref.name, local: { kind: "axis", p: g.origin, d: norm(g.dir), ...(g.radius ? { r: g.radius } : {}) }, what: "axis", role: ref.role };
  if (g.type === "plane") return { end: re, name: ref.name, local: { kind: "plane", p: g.origin, n: norm(g.normal) }, what: "plane", role: ref.role };
  // A corner (Niulang D0137): a point ref, mated point to point, onto a face or onto an axis.
  if (g.type === "point") return { end: re, name: ref.name, local: { kind: "point", p: g.at }, what: "point", role: ref.role };
  throw new Error(`${ref.name} is a ${g.type}, not a plane, an axis or a corner: only those can be mated so far`);
}

function world(t: Transform, g: LocalGeom): LocalGeom {
  if (g.kind === "point") return { kind: "point", p: applyPoint(t, g.p) };
  return g.kind === "plane" ? { kind: "plane", p: applyPoint(t, g.p), n: norm(applyDir(t, g.n)) } : { kind: "axis", p: applyPoint(t, g.p), d: norm(applyDir(t, g.d)), ...(g.r ? { r: g.r } : {}) };
}

/** An end's direction (a face's normal, an axis's direction); a corner has none, so an angle or a flip can't use it. */
export function dirOfGeom(g: LocalGeom & { name?: string }): Vec3 {
  if (g.kind === "point") throw new Error(`${g.name ?? "a corner"} is a corner (a point): it has no direction, so it can't take an angle mate`);
  return g.kind === "plane" ? g.n : g.d;
}

/**
 * The gap a distance-like mate measures between two ends where they are (mm): plane ⟷ plane along b's normal, a
 * corner to a face along the face's normal, axis ends along b's axis; a corner to a corner or an axis: how far apart.
 */
export function gapOf(a: LocalGeom, b: LocalGeom): number {
  if (b.kind === "plane") return dot(sub(a.p, b.p), b.n);
  if (a.kind === "plane") return dot(sub(b.p, a.p), a.n);
  if (b.kind === "axis" && a.kind === "axis") return dot(sub(a.p, b.p), b.d);
  if (b.kind === "axis") return len(perp(sub(a.p, b.p), b.d));
  if (a.kind === "axis") return len(perp(sub(b.p, a.p), a.d));
  return len(sub(a.p, b.p));
}

/** Where an end is in assembly coordinates now. */
export function endWorld(view: AssemblyView, end: MateEnd, transforms?: Record<string, Transform>): LocalGeom & { name: string } {
  const r = resolveEnd(view, end);
  const t = transforms?.[r.end.instance] ?? instanceOf(view, r.end.instance).transform;
  return { ...world(t, r.local), name: r.name };
}

// ── Residuals ─────────────────────────────────────────────────────────────────────────────────────────

/** Directions count this many mm per radian, so turning and sliding weigh alike (FITTED). */
const L = 10;

/** An angle mate this close to 0° or 180° (|sin θ|) is solved as parallel directions (D0118). */
const ANGLE_PARALLEL_SIN = 1e-4;

/** The angle (°, 0–180) between two ends' directions where the parts are: a face's normal, an axis's direction. */
export function angleBetween(view: AssemblyView, a: MateEnd, b: MateEnd, transforms?: Record<string, Transform>): number {
  const ga = endWorld(view, a, transforms), gb = endWorld(view, b, transforms);
  const u = dirOfGeom(ga), w = dirOfGeom(gb);
  return (Math.acos(Math.max(-1, Math.min(1, dot(u, w)))) * 180) / Math.PI;
}

/** One residual: a mate's (or a drive's, drive.ts) miss in mm, or a direction's times L. */
export interface Row { mate: string; kind: "pos" | "dir"; v: number }

/** Directions' weight against mm (L above), for extra rows made outside this file (drive.ts). */
export const DIR_WEIGHT = L;

function perp(w: Vec3, d: Vec3): Vec3 {
  return sub(w, scale(d, dot(w, d)));
}

function mateRows(m0: { id: string; mate: MateType; flip?: boolean; offset?: number; angle?: number }, a: LocalGeom, b: LocalGeom): Row[] {
  const m = { ...m0, flip: m0.flip ?? false, offset: m0.offset ?? 0 };
  const rows: Row[] = [];
  const dirs = (v: Vec3) => v.forEach((x) => rows.push({ mate: m.id, kind: "dir", v: L * x }));
  const poss = (v: Vec3) => v.forEach((x) => rows.push({ mate: m.id, kind: "pos", v: x }));
  if ((m.mate === "coincident" || m.mate === "distance") && (a.kind === "point" || b.kind === "point")) {
    // A corner (Niulang D0137): on another corner (3 rows), on a face (its distance along the normal: 1 row), on an
    // axis (off the axis: 3 rows, one of them always 0). Flip means nothing here: a point has no direction.
    const pt = a.kind === "point" ? a : b, other = a.kind === "point" ? b : a;
    const sign = a.kind === "point" ? 1 : -1;
    if (other.kind === "point") {
      if (m.mate === "distance") throw new Error("two corners meet (coincident); a distance between corners isn't a mate yet: put one corner on a face instead");
      poss(sub(a.p, b.p));
    } else if (other.kind === "plane") rows.push({ mate: m.id, kind: "pos", v: sign * dot(sub(pt.p, other.p), other.n) - (m.mate === "distance" ? m.offset : 0) });
    else {
      if (m.mate === "distance") throw new Error("a corner goes onto an axis (coincident); a distance from an axis isn't a mate yet");
      poss(perp(sub(pt.p, other.p), other.d));
    }
  } else if (m.mate === "coincident" || m.mate === "distance") {
    if (a.kind !== "plane" || b.kind !== "plane") throw new Error(`a ${m.mate} mate joins two faces (planes), or a corner and a face, corner or axis`);
    dirs(m.flip ? sub(a.n, b.n) : add(a.n, b.n));
    rows.push({ mate: m.id, kind: "pos", v: dot(sub(a.p, b.p), b.n) - (m.mate === "distance" ? m.offset : 0) });
  } else if (m.mate === "concentric" || m.mate === "insert") {
    if (a.kind !== "axis" || b.kind !== "axis") throw new Error(`a ${m.mate} mate joins two axes (holes, pins, standoffs)`);
    dirs(m.flip ? add(a.d, b.d) : sub(a.d, b.d));
    poss(perp(sub(a.p, b.p), b.d));
    if (m.mate === "insert") rows.push({ mate: m.id, kind: "pos", v: dot(sub(a.p, b.p), b.d) - m.offset });
  } else if (m.mate === "angle") {
    const u = dirOfGeom(a), w = dirOfGeom(b);
    const th = ((m.angle ?? 90) * Math.PI) / 180;
    // At 0° and 180° the cos rule has no slope (Niulang D0118): a hinge kept at 0° read as still free. There the
    // directions themselves are the rows (parallel, or opposite), which turn as the parts turn.
    if (Math.abs(Math.sin(th)) < ANGLE_PARALLEL_SIN) dirs(Math.cos(th) > 0 ? sub(u, w) : add(u, w));
    else rows.push({ mate: m.id, kind: "dir", v: L * (dot(u, w) - Math.cos(th)) });
  }
  return rows;
}

// ── Small linear algebra (n ≤ 6 × instances) ─────────────────────────────────────────────────────────

function solveLinear(A: number[][], b: number[]): number[] | undefined {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]!]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[p]![c]!)) p = r;
    if (Math.abs(M[p]![c]!) < 1e-300) return undefined;
    [M[c], M[p]] = [M[p]!, M[c]!];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r]![c]! / M[c]![c]!;
      if (f) for (let k = c; k <= n; k++) M[r]![k]! -= f * M[c]![k]!;
    }
  }
  return M.map((r, i) => r[n]! / r[i]!);
}

/** Eigenvalues and eigenvectors of a symmetric matrix (cyclic Jacobi). */
function eigSym(S: number[][]): { values: number[]; vectors: number[][] } {
  const n = S.length;
  const A = S.map((r) => [...r]);
  const V: number[][] = A.map((_, i) => A.map((__, j) => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 60; sweep++) {
    let off = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += A[i]![j]! ** 2;
    if (off < 1e-24) break;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
      const apq = A[p]![q]!;
      if (Math.abs(apq) < 1e-30) continue;
      const theta = (A[q]![q]! - A[p]![p]!) / (2 * apq);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < n; k++) {
        const akp = A[k]![p]!, akq = A[k]![q]!;
        A[k]![p] = c * akp - s * akq;
        A[k]![q] = s * akp + c * akq;
      }
      for (let k = 0; k < n; k++) {
        const apk = A[p]![k]!, aqk = A[q]![k]!;
        A[p]![k] = c * apk - s * aqk;
        A[q]![k] = s * apk + c * aqk;
      }
      for (let k = 0; k < n; k++) {
        const vkp = V[k]![p]!, vkq = V[k]![q]!;
        V[k]![p] = c * vkp - s * vkq;
        V[k]![q] = s * vkp + c * vkq;
      }
    }
  }
  return { values: A.map((r, i) => r[i]!), vectors: A.map((_, j) => V.map((r) => r[j]!)) };
}

function rank(J: number[][], cols: number): number {
  if (!J.length || !cols) return 0;
  const JtJ = Array.from({ length: cols }, (_, i) => Array.from({ length: cols }, (__, j) => J.reduce((s, r) => s + r[i]! * r[j]!, 0)));
  const { values } = eigSym(JtJ);
  const top = Math.max(...values, 1e-12);
  return values.filter((v) => v > Math.max(1e-7, top * 1e-10)).length;
}

// ── Poses ─────────────────────────────────────────────────────────────────────────────────────────────

type Quat = [number, number, number, number];
const qmul = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
function qexp(w: Vec3): Quat {
  const th = len(w);
  if (th < 1e-12) return [w[0] / 2, w[1] / 2, w[2] / 2, 1];
  const s = Math.sin(th / 2) / th;
  return [w[0] * s, w[1] * s, w[2] * s, Math.cos(th / 2)];
}
const qnorm = (q: Quat): Quat => {
  const l = Math.hypot(...q) || 1;
  const r = q.map((x) => x / l) as Quat;
  return r[3] < 0 ? (r.map((x) => -x) as Quat) : r;
};

/** Turn by ω about c, then slide by δ. */
function moved(t: Transform, c: Vec3, w: Vec3, d: Vec3): Transform {
  const q = qexp(w);
  return { rotate: qnorm(qmul(q, t.rotate as Quat)), translate: add(add(rotate(q, sub(t.translate, c)), c), d) };
}

// ── Solving ───────────────────────────────────────────────────────────────────────────────────────────

export interface MateCheck {
  mate: string;
  title: string;
  /** How far it is from holding after the solve: mm, and degrees for directions. */
  missMm: number;
  missDeg: number;
  tolerance: number;
  holds: boolean;
}

export interface MateSolveReport {
  /** The instance that stays put (a ground mate, else the first that isn't a board, else the first). */
  ground: string;
  /** Every instance's transform after solving (unmoved ones as they were). */
  transforms: Record<string, Transform>;
  /** Instances whose place changed, with how far (mm) and by how many degrees. */
  moved: { instance: string; alias: string; mm: number; deg: number }[];
  /** Movements left, per instance, in words; `motions` the same as axes and directions in assembly mm (for driving one, drive.ts). */
  free: { instance: string; alias: string; count: number; movements: string[]; motions?: FreeMotion[] }[];
  /** Instances no mate ties to the ground (they stay where they are). */
  loose: string[];
  checks: MateCheck[];
  /** Constraints that repeat others (consistent ones aren't a problem: two concentric holes share "parallel"). */
  redundant: number;
  status: "placed" | "under" | "over" | "empty";
  /** In words, with the numbers. */
  text: string;
}

/** The mates that take part in solving: kept, not suppressed (proposed ones only when asked). */
export const activeMates = (mates: readonly Mate[] | readonly MateDraftWithId[], withProposed = false) => (mates as MateDraftWithId[]).filter((m) => !m.suppressed && (withProposed || (m.state ?? "kept") === "kept"));

export type MateDraftWithId = MateDraft & { id: string };

/** A free movement as geometry (assembly mm, at the solved positions): a slide along `dir`, or a turn about the axis through `at` along `dir`. */
export type FreeMotion = { kind: "slide"; dir: Vec3; words: string } | { kind: "turn"; dir: Vec3; at: Vec3; words: string };

/**
 * Extra ways to solve (drive.ts, Niulang D0088): start from these transforms instead of the view's (the last
 * frame's, so a sweep stays on one branch), and add these rows (a driven value) to the mates' own.
 */
export interface SolveExtras {
  start?: Record<string, Transform>;
  extra?: (ts: Record<string, Transform>) => Row[];
}

function groundOf(view: AssemblyView, mates: readonly MateDraftWithId[]): string {
  const g = mates.find((m) => m.mate === "ground" && !m.suppressed);
  if (g) return instanceOf(view, g.a.instance).id;
  return (view.instances.find((i) => i.view.item.cellKind !== "board") ?? view.instances[0])?.id ?? "";
}

const defaultTol = (m: MateDraftWithId, a: ResolvedEnd, b: ResolvedEnd) => m.tolerance ?? (a.what === "hole" || b.what === "hole" ? MATE_DEFAULTS.holeMm : MATE_DEFAULTS.exactMm);

function axisWord(v: Vec3): string {
  const names: [Vec3, string][] = [[[1, 0, 0], "x"], [[0, 1, 0], "y"], [[0, 0, 1], "z"]];
  for (const [a, n] of names) if (Math.abs(dot(norm(v), a)) > 0.995) return n;
  const u = norm(v);
  return `(${u.map((x) => x.toFixed(2)).join(", ")})`;
}

/**
 * Solve the mates for rigid parts: the transforms that make them hold (least squares), what's still free,
 * which can't hold. Mates are drafts with ids; give `withProposed` to include proposed ones (a preview).
 */
export function solveMates(view: AssemblyView, matesIn: readonly MateDraftWithId[], opts: { withProposed?: boolean; maxIterations?: number } & SolveExtras = {}): MateSolveReport {
  const mates = activeMates(matesIn, opts.withProposed);
  const ground = groundOf(view, mates);
  const transforms: Record<string, Transform> = Object.fromEntries(view.instances.map((i) => {
    const t = opts.start?.[i.id] ?? i.transform;
    return [i.id, { translate: [...t.translate] as Vec3, rotate: [...t.rotate] as Quat }];
  }));
  const joins = mates.filter((m) => m.mate !== "ground" && m.b);
  const resolved = new Map(joins.map((m) => [m.id, { a: resolveEnd(view, m.a), b: resolveEnd(view, m.b!) }]));

  // Which instances the mates tie to the ground (through other instances too).
  const tied = new Set([ground]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const m of joins) {
      const r = resolved.get(m.id)!;
      const [x, y] = [r.a.end.instance, r.b.end.instance];
      if (tied.has(x) !== tied.has(y)) {
        tied.add(x);
        tied.add(y);
        grew = true;
      }
    }
  }
  const free = view.instances.map((i) => i.id).filter((id) => id !== ground && tied.has(id));
  const loose = view.instances.map((i) => i.id).filter((id) => !tied.has(id) && mates.some((m) => m.a.instance === id || m.b?.instance === id));
  const used = joins.filter((m) => {
    const r = resolved.get(m.id)!;
    return tied.has(r.a.end.instance) && tied.has(r.b.end.instance);
  });

  const rowsAt = (ts: Record<string, Transform>): Row[] => [
    ...used.flatMap((m) => {
      const r = resolved.get(m.id)!;
      return mateRows(m, world(ts[r.a.end.instance]!, r.a.local), world(ts[r.b.end.instance]!, r.b.local));
    }),
    ...(opts.extra ? opts.extra(ts) : []),
  ];

  const centres = (ts: Record<string, Transform>) => {
    const c: Record<string, Vec3> = {};
    for (const id of free) {
      const pts = used.flatMap((m) => {
        const r = resolved.get(m.id)!;
        return [r.a, r.b].filter((e) => e.end.instance === id).map((e) => applyPoint(ts[id]!, e.local.p));
      });
      c[id] = pts.length ? scale(pts.reduce(add, [0, 0, 0] as Vec3), 1 / pts.length) : ts[id]!.translate;
    }
    return c;
  };

  const n = free.length * 6;
  const step = (ts: Record<string, Transform>, c: Record<string, Vec3>, x: number[]): Record<string, Transform> => {
    const out = { ...ts };
    free.forEach((id, k) => {
      const o = 6 * k;
      out[id] = moved(ts[id]!, c[id]!, [x[o]!, x[o + 1]!, x[o + 2]!], [x[o + 3]!, x[o + 4]!, x[o + 5]!]);
    });
    return out;
  };
  const jacobian = (ts: Record<string, Transform>, c: Record<string, Vec3>, r0: Row[]): number[][] => {
    const h = 1e-6;
    const J = r0.map(() => new Array<number>(n).fill(0));
    for (let j = 0; j < n; j++) {
      const xp = new Array<number>(n).fill(0), xm = new Array<number>(n).fill(0);
      xp[j] = h;
      xm[j] = -h;
      const rp = rowsAt(step(ts, c, xp)), rm = rowsAt(step(ts, c, xm));
      for (let i = 0; i < r0.length; i++) J[i]![j] = (rp[i]!.v - rm[i]!.v) / (2 * h);
    }
    return J;
  };
  const cost = (r: Row[]) => r.reduce((s, x) => s + x.v * x.v, 0);

  let ts = transforms;
  if (n && (used.length || opts.extra)) {
    let lambda = 1e-3;
    let r = rowsAt(ts);
    let f = cost(r);
    for (let it = 0; it < (opts.maxIterations ?? 200) && f > 1e-20; it++) {
      const c = centres(ts);
      const J = jacobian(ts, c, r);
      const JtJ = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (__, j) => J.reduce((s, row) => s + row[i]! * row[j]!, 0)));
      const g = Array.from({ length: n }, (_, i) => -J.reduce((s, row, k) => s + row[i]! * r[k]!.v, 0));
      let accepted = false;
      for (let tries = 0; tries < 12; tries++) {
        const A = JtJ.map((row, i) => row.map((v, j) => (i === j ? v + lambda * (1 + v) : v)));
        const dx = solveLinear(A, g);
        if (!dx) break;
        const next = step(ts, c, dx);
        const rn = rowsAt(next);
        const fn = cost(rn);
        if (fn < f) {
          ts = next;
          r = rn;
          const gain = f - fn;
          f = fn;
          lambda = Math.max(lambda / 3, 1e-12);
          accepted = true;
          if (gain < 1e-22) it = Infinity;
          break;
        }
        lambda *= 4;
      }
      if (!accepted) break;
    }
  }

  // What holds, what's free.
  const checks: MateCheck[] = used.map((m) => {
    const rr = resolved.get(m.id)!;
    const rows = mateRows(m, world(ts[rr.a.end.instance]!, rr.a.local), world(ts[rr.b.end.instance]!, rr.b.local));
    const pos = rows.filter((x) => x.kind === "pos").map((x) => x.v);
    const dir = rows.filter((x) => x.kind === "dir").map((x) => x.v / L);
    const missMm = pos.length ? Math.hypot(...pos) : 0;
    // An angle mate misses by its angle (the cos row's size understates it near 0° and 180°, D0118).
    const missDeg = m.mate === "angle"
      ? Math.abs(angleBetween(view, rr.a.end, rr.b.end, ts) - Math.min(180, Math.max(0, Math.abs(m.angle ?? 90))))
      : dir.length ? (Math.asin(Math.min(1, Math.hypot(...dir) / 2)) * 2 * 180) / Math.PI : 0;
    const tolerance = defaultTol(m, rr.a, rr.b);
    return { mate: m.id, title: m.title, missMm, missDeg, tolerance, holds: missMm <= tolerance + 1e-9 && missDeg <= Math.max(0.01, tolerance * 10) };
  });

  const freeOut: MateSolveReport["free"] = [];
  let redundant = 0;
  if (n) {
    const c0 = centres(ts);
    const r = rowsAt(ts);
    const J = jacobian(ts, c0, r);
    const rk = rank(J, n);
    redundant = used.reduce((s, m) => s + rank(J.filter((_, i) => r[i]!.mate === m.id), n), 0) - rk;
    const JtJ = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (__, j) => J.reduce((s, row) => s + row[i]! * row[j]!, 0)));
    const { values, vectors } = J.length ? eigSym(JtJ) : { values: new Array<number>(n).fill(0), vectors: Array.from({ length: n }, (_, i) => Array.from({ length: n }, (__, j) => (i === j ? 1 : 0))) };
    const top = Math.max(...values, 1e-12);
    const nulls = vectors.filter((_, i) => !(values[i]! > Math.max(1e-7, top * 1e-10)));
    free.forEach((id, k) => {
      const inst = instanceOf(view, id);
      const words: string[] = [];
      const motions: FreeMotion[] = [];
      // This instance's part of each null vector: turning ω and sliding δ. Pure slides first (combinations
      // with no turning), then the turns with those slides taken out, each about the axis it turns about.
      const blocks = nulls.map((v) => ({ w: [v[6 * k]!, v[6 * k + 1]!, v[6 * k + 2]!] as Vec3, d: [v[6 * k + 3]!, v[6 * k + 4]!, v[6 * k + 5]!] as Vec3 })).filter((b) => len(b.w) > 1e-6 || len(b.d) > 1e-6);
      const WtW = blocks.map((x) => blocks.map((y) => dot(x.w, y.w) * L * L));
      const e = blocks.length ? eigSym(WtW) : { values: [], vectors: [] };
      const combo = (c: number[]) => ({ w: blocks.reduce((s, b, i) => add(s, scale(b.w, c[i]!)), [0, 0, 0] as Vec3), d: blocks.reduce((s, b, i) => add(s, scale(b.d, c[i]!)), [0, 0, 0] as Vec3) });
      const slides: Vec3[] = [];
      e.vectors.forEach((c, i) => {
        if (e.values[i]! > 1e-6) return;
        let d = combo(c).d;
        for (const t of slides) d = sub(d, scale(t, dot(d, t)));
        if (len(d) > 1e-6) slides.push(norm(d));
      });
      for (const t of slides) {
        words.push(`slide along ${axisWord(t)}`);
        motions.push({ kind: "slide", dir: t, words: words[words.length - 1]! });
      }
      e.vectors.forEach((c, i) => {
        if (!(e.values[i]! > 1e-6)) return;
        const x = combo(c);
        let d = x.d;
        for (const t of slides) d = sub(d, scale(t, dot(d, t)));
        const w = x.w;
        // The axis it turns about: through c + (ω × δ)/|ω|², along ω.
        const at = add(c0[id]!, scale(cross(w, d), 1 / dot(w, w)));
        const near = used.flatMap((m) => [resolved.get(m.id)!.a, resolved.get(m.id)!.b]).find((en) => en.local.kind === "axis" && en.end.instance === id && (() => {
          const g = world(ts[id]!, en.local) as Extract<LocalGeom, { kind: "axis" }>;
          return axisAngle(g.d, w) < 1 && len(perp(sub(at, g.p), g.d)) < 0.5;
        })());
        words.push(near ? `turn about ${near.name}'s axis` : `turn about an axis along ${axisWord(w)}`);
        motions.push({ kind: "turn", dir: norm(w), at, words: words[words.length - 1]! });
      });
      if (words.length) freeOut.push({ instance: id, alias: inst.alias, count: words.length, movements: words, motions });
    });
  }

  const movedOut = view.instances.flatMap((i) => {
    const t = ts[i.id]!;
    const dmm = len(sub(t.translate, i.transform.translate));
    const dq = qmul(t.rotate as Quat, [-i.transform.rotate[0], -i.transform.rotate[1], -i.transform.rotate[2], i.transform.rotate[3]]);
    const deg = (2 * Math.acos(Math.min(1, Math.abs(dq[3]))) * 180) / Math.PI;
    return dmm > 1e-6 || deg > 1e-6 ? [{ instance: i.id, alias: i.alias, mm: dmm, deg }] : [];
  });

  const bad = checks.filter((c) => !c.holds);
  const status: MateSolveReport["status"] = !used.length ? "empty" : bad.length ? "over" : freeOut.length ? "under" : "placed";
  const gName = view.instances.find((i) => i.id === ground)?.alias ?? ground;
  const parts: string[] = [];
  if (status === "empty") parts.push(`No mates yet in ${view.item.title}; ${gName} stays put.`);
  else if (status === "over") parts.push(`Over-constrained: ${bad.map((b) => `${b.title} misses by ${mm(b.missMm)} mm${b.missDeg > 0.01 ? ` / ${mm(b.missDeg, 1)}°` : ""} (allowed ${mm(b.tolerance)} mm)`).join("; ")}. Drop or change one of them.`);
  else if (status === "under") parts.push(`Under-constrained: ${freeOut.map((f) => `${f.alias} can still ${f.movements.join(", ")} (${f.count} free movement${f.count > 1 ? "s" : ""})`).join("; ")}.`);
  else parts.push(`Fully placed: ${free.map((id) => instanceOf(view, id).alias).join(", ") || "nothing"} on ${gName}, 0 free movements.`);
  const misfit = checks.filter((c) => c.holds && c.missMm > 0.001);
  if (misfit.length) parts.push(`Misfits within tolerance: ${misfit.map((c) => `${c.title} ${mm(c.missMm)} mm (allowed ${mm(c.tolerance)})`).join("; ")}.`);
  if (movedOut.length) parts.push(`Moved: ${movedOut.map((m) => `${m.alias} ${mm(m.mm)} mm${m.deg > 0.01 ? `, ${mm(m.deg, 1)}°` : ""}`).join("; ")}.`);
  if (loose.length) parts.push(`Not tied to ${gName}: ${loose.map((id) => instanceOf(view, id).alias).join(", ")}.`);
  return { ground, transforms: ts, moved: movedOut, free: freeOut, loose, checks, redundant: Math.max(0, redundant), status, text: parts.join(" ") };
}

/** The assembly with solved transforms (for the fit check after a proposal). */
export function withTransforms(view: AssemblyView, ts: Record<string, Transform>): AssemblyView {
  return { ...view, instances: view.instances.map((i) => ({ ...i, transform: ts[i.id] ?? i.transform })) };
}

// ── Draw to mate: hit test ────────────────────────────────────────────────────────────────────────────

export interface HitCandidate {
  end: MateEnd;
  name: string;
  what: ResolvedEnd["what"];
  /** How far the point is from it (mm): smaller first. */
  distance: number;
}

export interface HitAnswer {
  at: Vec3;
  instance?: string;
  candidates: HitCandidate[];
  text: string;
}

function inverse(t: Transform): Transform {
  const q: Quat = [-t.rotate[0], -t.rotate[1], -t.rotate[2], t.rotate[3]];
  return { rotate: q, translate: scale(rotate(q, t.translate), -1) };
}

/**
 * Which named ends are at a point (an arrow's tail or tip, in assembly mm), on one instance (the one the
 * view's ray hit) or on any. Code only (D0041): holes within their circle, a cylinder's surface, an axis
 * ref's end face, a plane the point lies on; never a guess.
 */
export function hitTest(view: AssemblyView, at: Vec3, instance?: string, o: Partial<typeof MATE_DEFAULTS> = {}): HitAnswer {
  const t = { ...MATE_DEFAULTS, ...o };
  const insts = instance ? [instanceOf(view, instance)] : view.instances;
  const out: HitCandidate[] = [];
  for (const inst of insts) {
    const p = applyPoint(inverse(inst.transform), at);
    const b = inst.view.board;
    if (b) {
      for (const h of b.holes) {
        const c = boardPoint(h.at, 0);
        const rad = Math.hypot(p[0] - c[0], p[1] - c[1]);
        if (rad <= h.diameter / 2 + t.onAxisMm && p[2] > -t.onPlaneMm && p[2] < b.thickness + t.onPlaneMm) out.push({ end: { instance: inst.id, ref: `hole:${h.ref}` }, name: h.ref, what: "hole", distance: Math.max(0, rad - h.diameter / 2) });
      }
      // A board's faces: the one the point is on, then the other (an arrow drawn from above lands on the top, but
      // "this board onto that standoff" means the face towards it: the pairing in mate.propose picks that one).
      const onBottom = Math.abs(p[2]) <= t.onPlaneMm, onTop = Math.abs(p[2] - b.thickness) <= t.onPlaneMm;
      if (onBottom || onTop) {
        const bottom: HitCandidate = { end: { instance: inst.id, ref: "face:bottom" }, name: `${inst.alias} bottom`, what: "plane", distance: Math.abs(p[2]) + 0.5 };
        const top: HitCandidate = { end: { instance: inst.id, ref: "face:top" }, name: `${inst.alias} top`, what: "plane", distance: Math.abs(p[2] - b.thickness) + 0.5 };
        out.push(...(onTop ? [top, bottom] : [bottom, top]));
      }
    }
    for (const ref of inst.view.bodies.flatMap((x) => x.refs)) {
      if (ref.lost) continue;
      const g = ref.geometry;
      if (g.type === "axis") {
        const d = norm(g.dir);
        const w = sub(p, g.origin);
        const along = dot(w, d), radial = len(perp(w, d));
        const r = g.radius ?? 0;
        // Its end face: on the plane at the origin, inside the circle.
        if (Math.abs(along) <= t.onPlaneMm && radial <= r + t.onAxisMm) out.push({ end: { instance: inst.id, ref: `ref:${ref.id}#end` }, name: `${ref.name} · top`, what: "plane", distance: Math.abs(along) });
        // Its side: on the cylinder (below the end, along the axis).
        if (r && Math.abs(radial - r) <= t.onAxisMm && along <= t.onPlaneMm) out.push({ end: { instance: inst.id, ref: `ref:${ref.id}` }, name: ref.name, what: "axis", distance: Math.abs(radial - r) });
        else if (Math.abs(along) <= t.onPlaneMm && radial <= r + t.onAxisMm) out.push({ end: { instance: inst.id, ref: `ref:${ref.id}` }, name: ref.name, what: "axis", distance: Math.abs(along) + 0.25 });
      } else if (g.type === "plane") {
        const off = Math.abs(dot(sub(p, g.origin), norm(g.normal)));
        if (off > t.onPlaneMm) continue;
        // Bounded by its faces: the point must be near one of them (within its size around its centroid; FITTED).
        const nearFace = !ref.faces.length || ref.faces.some((f) => len(sub(p, f.centroid)) <= Math.sqrt(f.area) * 0.75 + 1);
        if (nearFace) out.push({ end: { instance: inst.id, ref: `ref:${ref.id}` }, name: ref.name, what: "plane", distance: off + 0.5 });
      }
    }
  }
  out.sort((a, b) => a.distance - b.distance);
  const seen = new Set<string>();
  const candidates = out.filter((c) => {
    const k = `${c.end.instance}|${c.end.ref}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const where = `(${at.map((x) => mm(x, 1)).join(", ")})`;
  const text = candidates.length
    ? `At ${where}: ${candidates.map((c) => `${c.name}${c.distance > 0.01 ? ` (${mm(c.distance)} mm)` : ""}`).join(", ")}.`
    : `Nothing named at ${where}${instance ? ` on ${instanceOf(view, instance).alias}` : ""}: name the face first (pick it, N), or draw onto a hole, a standoff or a named face.`;
  return { at, ...(instance ? { instance: instanceOf(view, instance).id } : {}), candidates, text };
}

// ── Draw to mate: the type from the geometry ──────────────────────────────────────────────────────────

export interface MateReading {
  mate: MateDraft;
  /** Why this type, in words, from the geometry. */
  why: string;
}

export interface MateProposal {
  /** The first reading; Tab goes through `readings`. */
  mate: MateDraft;
  readings: MateReading[];
  /** Only when it's ambiguous: "Flush, or keep the 4.20 mm gap?". */
  question?: string;
  /** The assembly solved with the kept mates and this one. */
  solve: MateSolveReport;
  text: string;
}

function titleOf(type: MateType, a: string, b: string) {
  void type;
  return `${a} ⟷ ${b}`;
}

/**
 * Readings for a mate from `from` (moves) to `to`, from their geometry where the parts are now: a hole or
 * axis onto an axis is concentric (insert when it's a pin into a hole); plane onto plane is coincident, or
 * a distance when there's a gap (then it asks: flush or keep the gap?), or an angle when they aren't
 * parallel. Flip is whichever is closer now (FreeCAD's preSolve); it asks when that's unclear.
 */
export function mateReadings(view: AssemblyView, from: MateEnd, to: MateEnd, o: Partial<typeof MATE_DEFAULTS> = {}): { readings: MateReading[]; question?: string } {
  const t = { ...MATE_DEFAULTS, ...o };
  const A = resolveEnd(view, from), B = resolveEnd(view, to);
  if (A.end.instance === B.end.instance) throw new Error(`${A.name} and ${B.name} are on the same part (${instanceOf(view, A.end.instance).alias}): a mate joins two parts`);
  const a = world(instanceOf(view, A.end.instance).transform, A.local), b = world(instanceOf(view, B.end.instance).transform, B.local);
  const base = { a: A.end, b: B.end, title: titleOf("coincident", A.name, B.name) };
  const readings: MateReading[] = [];
  let question: string | undefined;
  if (a.kind === "point" || b.kind === "point") {
    // A corner (Niulang D0137): onto another corner, a face or an axis; only a corner on a face can keep a gap.
    const P = a.kind === "point" ? A : B, O = a.kind === "point" ? B : A, o = a.kind === "point" ? b : a;
    const onto = o.kind === "point" ? `meets ${O.name} (point to point)` : o.kind === "plane" ? `lies on ${O.name} (point on face)` : `lies on ${O.name}'s axis (point on axis)`;
    readings.push({ mate: { ...base, mate: "coincident" }, why: `${P.name} is a corner: it ${onto} (coincident); the parts can still turn about it${o.kind === "plane" ? " and slide on the face" : ""} until other mates hold them.` });
    const gap = gapOf(a, b);
    if (o.kind === "plane" && Math.abs(gap) > t.flushMm) {
      readings.push({ mate: { ...base, mate: "distance", offset: Number(gap.toFixed(3)) }, why: `${P.name} is ${mm(Math.abs(gap))} mm off ${O.name} now: keep that gap (distance).` });
      question = `On the face, or keep the ${mm(Math.abs(gap))} mm gap?`;
    }
  } else if (a.kind === "axis" && b.kind === "axis") {
    const c = dot(a.d, b.d);
    const flip = c < 0;
    if (Math.abs(c) < t.unclearCos) question = `Which way round: ${A.name}'s axis the same way as ${B.name}'s, or flipped (F)?`;
    const ra = a.r ?? 0, rb = b.r ?? 0;
    const pinInHole = (A.what === "hole" && B.what === "axis" && rb && ra && rb < ra && B.role !== "mount") || (B.what === "hole" && A.what === "axis" && ra && rb && ra < rb && A.role !== "mount");
    const conc: MateReading = { mate: { ...base, mate: "concentric", flip }, why: `${A.name} is ${A.what === "hole" ? "a hole" : "a cylinder"} and ${B.name} ${B.what === "hole" ? "a hole" : "a cylinder"}: their axes line up (concentric); height and turning stay free for other mates.` };
    const ins: MateReading = { mate: { ...base, mate: "insert", flip }, why: `${A.name} goes into ${B.name} (${mm(Math.min(ra, rb) * 2, 1)} mm into ${mm(Math.max(ra, rb) * 2, 1)} mm): axes line up and the ends meet (insert); only turning stays free.` };
    readings.push(...(pinInHole ? [ins, conc] : [conc, ins]));
  } else if (a.kind === "plane" && b.kind === "plane") {
    const c = dot(a.n, b.n);
    const flip = c > 0;
    const gap = dot(sub(a.p, b.p), b.n);
    if (Math.abs(c) >= t.parallelCos) {
      const flush: MateReading = { mate: { ...base, mate: "coincident", flip }, why: `${A.name} and ${B.name} are parallel faces${flip ? " facing the same way" : ""}: flush against each other (coincident).` };
      if (Math.abs(gap) > t.flushMm) {
        const keep: MateReading = { mate: { ...base, mate: "distance", flip, offset: Number(gap.toFixed(3)) }, why: `${A.name} and ${B.name} are parallel, ${mm(Math.abs(gap))} mm apart now: keep that gap (distance).` };
        readings.push(flush, keep);
        question = `Flush, or keep the ${mm(Math.abs(gap))} mm gap?`;
      } else readings.push(flush);
      // A hinge's leaves lying flat are parallel: an angle mate kept at the angle they make now (0° or 180°) is
      // one to drive (D0118); offered last, so flush stays the first reading.
      const now = (Math.acos(Math.max(-1, Math.min(1, c))) * 180) / Math.PI;
      const at = Math.abs(now) < 0.01 ? 0 : Math.abs(180 - now) < 0.01 ? 180 : Number(now.toFixed(2));
      readings.push({ mate: { ...base, mate: "angle", angle: at }, why: `Keep the ${mm(at, 1)}° between ${A.name} and ${B.name} (angle), and drive it like a hinge.` });
    } else {
      const deg = (Math.acos(Math.max(-1, Math.min(1, c))) * 180) / Math.PI;
      readings.push(
        { mate: { ...base, mate: "coincident", flip: c > 0 }, why: `${A.name} and ${B.name} aren't parallel (${mm(deg, 1)}° apart): turn ${instanceOf(view, A.end.instance).alias} so they're flush (coincident).` },
        { mate: { ...base, mate: "angle", angle: Number(deg.toFixed(2)) }, why: `Keep the ${mm(deg, 1)}° between ${A.name} and ${B.name} (angle).` },
      );
      if (Math.abs(c) < t.unclearCos) question = `${A.name} is nearly square to ${B.name}: turn it flush (coincident), or keep ${mm(deg, 1)}° (angle)?`;
    }
  } else {
    const axis = a.kind === "axis" ? A : B, plane = a.kind === "axis" ? B : A;
    // (a point end was read above: only axis ⟷ plane gets here)
    throw new Error(`${axis.name} is an axis and ${plane.name} a face: a mate joins two faces or two axes. Draw from a face to a face (e.g. the board's bottom onto ${axis.name.replace(/ · top$/, "")}'s top), or from a hole to a standoff.`);
  }
  return { readings, ...(question ? { question } : {}) };
}

/** A proposal: the readings, the question, and the assembly solved with the first reading (or `pick`). */
export function proposeMate(view: AssemblyView, kept: readonly MateDraftWithId[], from: MateEnd, to: MateEnd, pick?: Partial<Pick<Mate, "mate" | "flip" | "offset" | "angle">>): MateProposal {
  const { readings, question } = mateReadings(view, from, to);
  let mate = readings[0]!.mate;
  if (pick?.mate) {
    const r = readings.find((x) => x.mate.mate === pick.mate);
    if (r) mate = r.mate;
    else mate = { ...mate, mate: pick.mate, ...(pick.mate === "angle" ? { angle: Number(angleBetween(view, from, to).toFixed(2)) } : {}) };
  }
  mate = { ...mate, ...(pick?.flip !== undefined ? { flip: pick.flip } : {}), ...(pick?.offset !== undefined ? { offset: pick.offset } : {}), ...(pick?.angle !== undefined ? { angle: pick.angle } : {}) };
  // A mate onto something already tied to the ground moves the other end's part: the arrow's tail moves.
  const solve = solveMates(view, [...activeMates(kept), { ...mate, id: "__proposal" }]);
  const why = readings.find((r) => r.mate.mate === mate.mate)?.why ?? "";
  const text = `${mate.title}: ${mate.mate}${mate.flip ? " (flipped)" : ""}${mate.mate === "distance" ? `, ${mm(mate.offset ?? 0)} mm` : ""}${mate.mate === "angle" ? `, ${mm(mate.angle ?? 0, 1)}°` : ""}. ${why} ${solve.text}${question ? ` Question: ${question}` : ""}`;
  return { mate, readings, ...(question ? { question } : {}), solve, text };
}

// ── What's still free → proposals with reasons ────────────────────────────────────────────────────────

export interface MateSuggestion {
  mate: MateDraft;
  reason: string;
}

/**
 * Mates for what the kept ones leave free, in code (no model; an agent may propose others with its own
 * reasons): a board that still slides along its hole axes sits its bottom on the top of the standoff its
 * hole is on; one that can still turn about a hole gets a second hole on the nearest mount axis that
 * lines up; a board with no mates gets its holes onto the mounts its interfaces name. Holes that already
 * line up within tolerance after that need no mate (said, as the mockup does).
 */
export function suggestMates(view: AssemblyView, kept: readonly MateDraftWithId[]): { suggestions: MateSuggestion[]; text: string } {
  const out: MateSuggestion[] = [];
  const act = activeMates(kept);
  const s0 = solveMates(view, act);
  const v = withTransforms(view, s0.transforms);
  const has = (pred: (m: MateDraftWithId) => boolean) => act.some(pred);
  const notes: string[] = [];
  for (const inst of v.instances.filter((i) => i.view.board && i.id !== s0.ground)) {
    const mine = act.filter((m) => m.a.instance === inst.id || m.b?.instance === inst.id);
    const holeMates = mine.filter((m) => m.mate === "concentric" || m.mate === "insert").map((m) => (m.a.instance === inst.id ? { hole: m.a.ref, other: m.b! } : { hole: m.b!.ref, other: m.a }));
    const ifaces = v.interfaces.filter((x) => x.interface === "mounting" && x.sides.some((s) => s.side === "board" && s.item === inst.view.item.id));
    const mountFor = (hole: string) => {
      for (const x of ifaces) {
        const bs = x.sides.find((s) => s.side === "board" && s.ref === hole);
        const ms = x.sides.find((s) => s.side === "mechanical");
        if (!bs || !ms || ms.side !== "mechanical") continue;
        const other = v.instances.find((i) => i.view.item.id === ms.item);
        if (other) return { other, ref: ms.namedRef, iface: x };
      }
      return undefined;
    };
    const free = s0.free.find((f) => f.instance === inst.id);
    if (!mine.length) {
      // Nothing yet: the interfaces say which hole sits on which standoff.
      for (const h of inst.view.board!.holes.slice(0, 2)) {
        const m = mountFor(h.ref);
        if (!m) continue;
        out.push({ mate: { a: { instance: inst.id, ref: `hole:${h.ref}` }, b: { instance: m.other.id, ref: `ref:${m.ref}` }, title: `${h.ref} ⟷ ${refName(v, m.other.id, m.ref)}`, mate: "concentric", interface: m.iface.id, flip: dirSense(v, { instance: inst.id, ref: `hole:${h.ref}` }, { instance: m.other.id, ref: `ref:${m.ref}` }) }, reason: `Interface ${m.iface.title} says ${h.ref} sits on ${refName(v, m.other.id, m.ref)}: their axes line up.` });
      }
      continue;
    }
    // Holes with interfaces but no mate: say whether they already line up.
    for (const h of inst.view.board!.holes) {
      if (holeMates.some((x) => x.hole === `hole:${h.ref}`)) continue;
      const m = mountFor(h.ref);
      if (!m) continue;
      const ha = endWorld(v, { instance: inst.id, ref: `hole:${h.ref}` }) as Extract<LocalGeom, { kind: "axis" }>;
      const ra = endWorld(v, { instance: m.other.id, ref: `ref:${m.ref}` }) as Extract<LocalGeom, { kind: "axis" }>;
      const off = len(perp(sub(ha.p, ra.p), ra.d));
      notes.push(`${h.ref} is ${mm(off)} mm off ${refName(v, m.other.id, m.ref)}${off <= m.iface.tolerance ? ": lines up, no mate needed" : `: more than its ${mm(m.iface.tolerance)} mm tolerance`}.`);
    }
    if (!free) continue;
    const slides = free.movements.some((x) => x.startsWith("slide"));
    const turns = free.movements.some((x) => x.startsWith("turn"));
    if (slides && !has((m) => (m.mate === "coincident" || m.mate === "distance") && (m.a.instance === inst.id || m.b?.instance === inst.id))) {
      const hm = holeMates.find((x) => x.other.ref.startsWith("ref:") && !x.other.ref.endsWith("#end"));
      if (hm) {
        const top = { instance: hm.other.instance, ref: `${hm.other.ref}#end` };
        const nm = resolveEnd(v, top).name;
        out.push({ mate: { a: { instance: inst.id, ref: "face:bottom" }, b: top, title: `${inst.alias} bottom ⟷ ${nm}`, mate: "coincident", flip: false }, reason: `${inst.alias} can still ${free.movements.filter((x) => x.startsWith("slide")).join(", ")}: its bottom on ${nm} fixes the height (the standoffs carry the board).` });
      }
    }
    if (turns && holeMates.length === 1) {
      // A second hole onto a mount axis that lines up (by its interface, else the nearest parallel mount within 3 mm).
      const used = new Set(holeMates.map((x) => x.hole));
      for (const h of inst.view.board!.holes) {
        if (used.has(`hole:${h.ref}`)) continue;
        const m = mountFor(h.ref);
        if (!m) continue;
        out.push({ mate: { a: { instance: inst.id, ref: `hole:${h.ref}` }, b: { instance: m.other.id, ref: `ref:${m.ref}` }, title: `${h.ref} ⟷ ${refName(v, m.other.id, m.ref)}`, mate: "concentric", interface: m.iface.id, flip: dirSense(v, { instance: inst.id, ref: `hole:${h.ref}` }, { instance: m.other.id, ref: `ref:${m.ref}` }) }, reason: `${inst.alias} can still turn about ${holeMates[0]!.hole.slice(5)}: ${h.ref} on ${refName(v, m.other.id, m.ref)} (interface ${m.iface.title}) stops it.` });
        break;
      }
    }
  }
  const text = out.length ? `${out.length} suggestion${out.length > 1 ? "s" : ""}: ${out.map((x) => `${x.mate.title} (${x.mate.mate}): ${x.reason}`).join(" ")}${notes.length ? ` ${notes.join(" ")}` : ""}` : `Nothing to suggest: ${s0.text}${notes.length ? ` ${notes.join(" ")}` : ""}`;
  return { suggestions: out, text };
}

function refName(v: AssemblyView, inst: string, refId: string) {
  return instanceOf(v, inst).view.bodies.flatMap((b) => b.refs).find((r) => r.id === refId)?.name ?? refId;
}

function dirSense(v: AssemblyView, a: MateEnd, b: MateEnd): boolean {
  const x = endWorld(v, a), y = endWorld(v, b);
  if (x.kind === "point" || y.kind === "point") return false;
  const u = x.kind === "axis" ? x.d : x.n, w = y.kind === "axis" ? y.d : y.n;
  return dot(u, w) < 0;
}

/** The subjects a mate is about (for the knowledge base: both instances' items and refs). */
export function mateAbout(view: AssemblyView, m: MateDraft): Record<string, string>[] {
  const out: Record<string, string>[] = [];
  for (const e of [m.a, m.b].filter((x): x is MateEnd => !!x)) {
    const inst = instanceOf(view, e.instance);
    out.push({ item: inst.view.item.id, alias: inst.view.item.title });
    const r = /^ref:([^#]+)/.exec(e.ref);
    if (r) out.push({ ref: r[1]!, alias: refName(view, inst.id, r[1]!) });
    const h = /^hole:(.+)$/.exec(e.ref);
    if (h) out.push({ footprint: `${inst.view.item.id}/${h[1]}`, alias: h[1]! });
  }
  return out;
}

/** The mounting interface a hole ⟷ axis mate places, if one names the same hole and ref. */
export function interfaceFor(view: AssemblyView, m: MateDraft): string | undefined {
  if (!m.b || (m.mate !== "concentric" && m.mate !== "insert")) return undefined;
  const ends = [m.a, m.b];
  const hole = ends.find((e) => e.ref.startsWith("hole:"));
  const ref = ends.find((e) => /^ref:[^#]+$/.test(e.ref));
  if (!hole || !ref) return undefined;
  const bi = instanceOf(view, hole.instance).view.item.id, mi = instanceOf(view, ref.instance).view.item.id;
  const rid = ref.ref.slice(4), hid = hole.ref.slice(5);
  return view.interfaces.find((x) => x.interface === "mounting" && x.sides.some((s) => s.side === "board" && s.item === bi && s.ref === hid) && x.sides.some((s) => s.side === "mechanical" && s.item === mi && s.namedRef === rid))?.id;
}

/** A solve report in words, a line per mate (the CLI and the agent tool say the same). */
export function formatSolve(r: MateSolveReport, mates: readonly Pick<Mate, "id" | "title" | "mate" | "state" | "suppressed" | "flip" | "offset">[] = []): string {
  const lines = [r.text];
  for (const m of mates) {
    const c = r.checks.find((x) => x.mate === m.id);
    const tag = m.suppressed ? "suppressed" : m.state === "proposed" ? "proposed" : c ? (c.holds ? "holds" : "MISSES") : m.mate === "ground" ? "ground" : "not used";
    lines.push(`  ${tag.padEnd(10)} ${m.id}: ${m.title} (${m.mate}${m.flip ? ", flipped" : ""}${m.mate === "distance" ? `, ${mm(m.offset)} mm` : ""})${c && c.missMm > 0.001 ? `: ${mm(c.missMm)} mm off` : ""}`);
  }
  return lines.join("\n");
}
