/**
 * Mates: how the parts of an assembly sit against each other (Niulang D0039–D0042, batch 12 item 11,
 * PLAN §5.6 "draw to mate"). Portable (Zhinü D0019): it reads an `AssemblyView` and nothing else, so the
 * server, the CLI, the MCP server and the app solve the same way.
 *
 *  - **Format** (D0039): `<assembly cell>/views/assembly/mates.json`, a map id → mate node (`kind: "mate"`,
 *    `schemaVersion` 2, 0243; a v1 mate reads as v2 unchanged). A mate joins two **ends**, each an instance of the assembly and a reference on it
 *    by name (D0003, never a face number): `ref:<id>` (a named ref's axis or plane), `ref:<id>#end` (the
 *    plane at the end of an axis ref: a standoff's top), `hole:<designator>` (a board hole's axis) and
 *    `face:top` / `face:bottom` (a board's faces).
 *  - **Types** (D0039; FreeCAD's Assembly joints in brackets, `Mod/Assembly/JointObject.py`
 *    `JointTypes`): coincident plane ⟷ plane (Distance, 0), distance (Distance), concentric axis ⟷ axis
 *    (Cylindrical), insert axis ⟷ axis with the ends meeting (Revolute), angle (Angle), ground (the
 *    GroundedJoint: that instance doesn't move). Since v2 (Niulang 0243): tangent (a cylinder on a face or on another
 *    cylinder; FreeCAD's Distance between them), width (centred between two faces, `b` and `b2`; `a` and `a2` the
 *    tab's two faces, or `a` one axis), slot (a pin between the rounded ends of a slot, `b` and `b2`), and the
 *    couplings gear, belt, rack and screw (couplings.ts).
 *  - **Sub-assemblies** (Niulang 0243): the view may hold a sub-assembly's parts after it (`<instance>/<part>`, `in`),
 *    and the mates their own cells keep (`NestedMate`). A part its own assembly leaves free moves there; every other
 *    part goes with the sub-assembly as one body (`flexibleParts`).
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
import { meshOf } from "@zhinu/core";
import type { AssemblyView, ItemView } from "./api.ts";
import { Provenance, type Transform, type Vec3 } from "./format.ts";
import { type CouplingDraft, type CouplingEnd, type CouplingReading, couplingProblem, follow, couplingFrame, isCoupling, markOf, phaseOf, readCoupling } from "./couplings.ts";
import { add, applyDir, applyPoint, axisAngle, compose, cross, dot, inverse, len, mm, norm, rotate, scale, sub } from "./geom.ts";

export const MATE_SCHEMA_VERSION = 2;

export const MateType = z.enum(["coincident", "distance", "concentric", "insert", "angle", "ground", "tangent", "width", "slot", "gear", "belt", "rack", "screw"]);
export type MateType = z.infer<typeof MateType>;

/** One end of a mate: an instance of the assembly and a reference on it (see the top of this file). */
export const MateEnd = z.object({ instance: z.string(), ref: z.string() });
export type MateEnd = z.infer<typeof MateEnd>;

/** A mate of format v1 → v2 (0243, D0013): v2 only adds types and optional fields, so its number is all that changes. */
export function upgradeMate(raw: unknown): unknown {
  return raw && typeof raw === "object" && !Array.isArray(raw) && (raw as { kind?: unknown }).kind === "mate" && (raw as { schemaVersion?: unknown }).schemaVersion === 1 ? { ...raw, schemaVersion: MATE_SCHEMA_VERSION } : raw;
}

export const Mate = z.preprocess(upgradeMate, z.object({
  id: z.string(),
  kind: z.literal("mate"),
  schemaVersion: z.literal(MATE_SCHEMA_VERSION),
  mate: MateType,
  /** Readable: "P5 ⟷ Standoff 2". */
  title: z.string(),
  /** The end that moves to `b` when the mate is made (the arrow's tail); ground: the grounded instance. */
  a: MateEnd,
  b: MateEnd.optional(),
  /** width: the tab's other face (with `a`); on the same instance as `a`. */
  a2: MateEnd.optional(),
  /** width: the other of the two faces it sits between; slot: the axis of the slot's other rounded end. On `b`'s instance. */
  b2: MateEnd.optional(),
  /** gear, belt: the teeth (or pitch diameters) of a's wheel and of b's; only their ratio counts. */
  ratio: z.tuple([z.number().positive(), z.number().positive()]).optional(),
  /** rack: mm the rack moves per turn of the pinion (its pitch circumference); screw: mm per turn (the thread's lead). */
  lead: z.number().positive().optional(),
  /** Couplings: how the teeth meet, 0–1 of a tooth (gear, belt) or of a turn (rack, screw); kept as it was when mated. */
  phase: z.number().min(0).lt(1).optional(),
  /**
   * FreeCAD's Reverse: faces the same way / axes the other way round. tangent: inside (or behind the face); gear: a ring
   * gear (inside teeth), so both turn the same way; belt: crossed; screw: a left-hand thread.
   */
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
}));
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
  // By id or name; a part of a sub-assembly also by its own name alone ("Gear A" for "Gearbox › Gear A") when only one has it.
  const own = view.instances.filter((x) => x.in && x.alias.toLowerCase().endsWith(`› ${id.toLowerCase()}`));
  const i = view.instances.find((x) => x.id === id || x.alias.toLowerCase() === id.toLowerCase()) ?? (own.length === 1 ? own[0] : undefined);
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
  // A sub-assembly that places its cell's own bodies holds them as parts (0243): the ref is found on the part.
  const inside = ref ? undefined : view.instances.find((x) => x.in === inst.id && x.body && x.view.bodies.some((b) => b.refs.some((y) => y.id === key || y.name.toLowerCase() === key.toLowerCase())));
  if (inside) return resolveEnd(view, { instance: inside.id, ref: end.ref });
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

/** A direction across `d` (for a distance between axes that lie on each other, which has no direction of its own). */
const across = (d: Vec3): Vec3 => markOf(d);

/** Rows of tangent, width, slot and a screw's lined-up axes (0243). `limit` rows only push back past a slot's ends. */
function mateRowsV2(m: { id: string; mate: MateType; flip: boolean }, a: LocalGeom, b: LocalGeom, a2?: LocalGeom, b2?: LocalGeom): (Row & { limit?: true })[] {
  const rows: (Row & { limit?: true })[] = [];
  const dirs = (v: Vec3) => v.forEach((x) => rows.push({ mate: m.id, kind: "dir", v: L * x }));
  const pos = (v: number, limit?: true) => rows.push({ mate: m.id, kind: "pos", v, ...(limit ? { limit } : {}) });
  if (m.mate === "tangent") {
    const ax = a.kind === "axis" ? a : b.kind === "axis" ? b : undefined, o = ax === a ? b : a;
    if (!ax || o.kind === "point") throw new Error("a tangent mate joins a cylinder and a face, or two cylinders");
    if (!ax.r || (o.kind === "axis" && !o.r)) throw new Error("a tangent mate needs a cylinder's radius: pick the round face itself, not a plain axis");
    if (o.kind === "plane") {
      rows.push({ mate: m.id, kind: "dir", v: L * dot(ax.d, o.n) });
      pos(dot(sub(ax.p, o.p), o.n) - (m.flip ? -ax.r : ax.r));
    } else {
      const want = m.flip ? Math.abs(ax.r - o.r!) : ax.r + o.r!;
      if (want < 1e-9) throw new Error("two cylinders of the same size can't touch from inside: use concentric");
      dirs(cross(ax.d, o.d));
      const w = perp(sub(ax.p, o.p), o.d), far = len(w);
      pos((far > 1e-4 ? far : dot(w, across(o.d))) - want);
    }
  } else if (m.mate === "width") {
    if (b.kind !== "plane" || b2?.kind !== "plane") throw new Error("a width mate centres a part between two faces: give both (b and b2)");
    if (Math.abs(dot(b.n, b2.n)) < MATE_DEFAULTS.parallelCos) throw new Error("the two faces to centre between aren't parallel");
    if (a2 && (a.kind !== "plane" || a2.kind !== "plane")) throw new Error("the part to centre is given by its two faces (a and a2), or by one axis, face or corner (a)");
    if (a2?.kind === "plane" && a.kind === "plane" && Math.abs(dot(a.n, a2.n)) < MATE_DEFAULTS.parallelCos) throw new Error("the centred part's two faces aren't parallel");
    const mean = (x: Extract<LocalGeom, { kind: "plane" }>, y: Extract<LocalGeom, { kind: "plane" }>) => norm(dot(x.n, y.n) < 0 ? sub(x.n, y.n) : add(x.n, y.n));
    const n = mean(b, b2), mid = (x: Vec3, y: Vec3) => scale(add(x, y), 0.5);
    if (a.kind === "plane") dirs(cross(a2?.kind === "plane" ? mean(a, a2) : a.n, n));
    else if (a.kind === "axis") rows.push({ mate: m.id, kind: "dir", v: L * dot(a.d, n) });
    pos(dot(sub(a2 ? mid(a.p, a2.p) : a.p, mid(b.p, b2.p)), n));
  } else if (m.mate === "slot") {
    if (a.kind !== "axis") throw new Error("a slot mate holds a pin: give its axis (a)");
    if (b.kind !== "axis" || b2?.kind !== "axis") throw new Error("a slot is given by the axes of its two rounded ends (b and b2)");
    const span = perp(sub(b2.p, b.p), b.d), l = len(span);
    if (l < 1e-6) throw new Error("the slot's two ends are the same axis: use concentric for a round hole");
    const u = norm(span), w = sub(a.p, b.p), s = dot(w, u);
    dirs(cross(a.d, b.d));
    pos(dot(w, norm(cross(b.d, u))));
    pos(s < 0 ? s : s > l ? s - l : 0, true);
  } else if (m.mate === "screw") {
    if (a.kind !== "axis" || b.kind !== "axis") throw new Error("a screw mate joins two axes: the screw's and the nut's");
    dirs(cross(a.d, b.d));
    perp(sub(a.p, b.p), b.d).forEach((x) => pos(x));
  }
  return rows;
}

function mateRows(m0: { id: string; mate: MateType; flip?: boolean; offset?: number; angle?: number }, a: LocalGeom, b: LocalGeom, a2?: LocalGeom, b2?: LocalGeom): (Row & { limit?: true })[] {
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
  } else return mateRowsV2(m, a, b, a2, b2);
  return rows;
}

// ── Couplings on ends (couplings.ts) ─────────────────────────────────────────────────────────────────

/** A mate's ends on their instances. */
export interface ResolvedMate { a: ResolvedEnd; b: ResolvedEnd; a2?: ResolvedEnd; b2?: ResolvedEnd }

/** Every end of a mate resolved; throws in words when one isn't there, or a second end is on another part than its first. */
export function resolveMate(view: AssemblyView, m: Pick<MateDraft, "a" | "b" | "a2" | "b2">): ResolvedMate {
  const a = resolveEnd(view, m.a), b = resolveEnd(view, m.b!);
  const a2 = m.a2 ? resolveEnd(view, m.a2) : undefined, b2 = m.b2 ? resolveEnd(view, m.b2) : undefined;
  if (a2 && a2.end.instance !== a.end.instance) throw new Error(`${a.name} and ${a2.name} must be on the same part`);
  if (b2 && b2.end.instance !== b.end.instance) throw new Error(`${b.name} and ${b2.name} must be on the same part`);
  return { a, b, ...(a2 ? { a2 } : {}), ...(b2 ? { b2 } : {}) };
}

/** Whether a coupling has the number it needs (a gear without teeth passes nothing on). */
export const couplingReady = (m: Pick<MateDraft, "mate" | "ratio" | "lead">): boolean => isCoupling(m.mate) && (m.mate === "gear" || m.mate === "belt" ? !!m.ratio : !!m.lead);

/** What a coupling still needs, in words. */
export const couplingNeeds = (m: Pick<MateDraft, "mate" | "ratio" | "lead">): string | undefined =>
  !isCoupling(m.mate) || couplingReady(m) ? undefined
    : m.mate === "gear" ? "how many teeth has each gear (ratio, e.g. 20 : 40)?"
    : m.mate === "belt" ? "how many teeth has each pulley, or what pitch diameters (ratio, e.g. 20 : 40)?"
    : m.mate === "rack" ? "how far does the rack move per turn of the pinion (lead, mm: π × its pitch diameter)?"
    : "how far does the screw move per turn (lead, mm: the pitch of a single-start thread)?";

const markIn = (g: LocalGeom): Vec3 => (g.kind === "axis" ? markOf(g.d) : [1, 0, 0]);
function couplingEnd(t: Transform, g: LocalGeom, mark: Vec3): CouplingEnd {
  const w = world(t, g);
  if (w.kind === "axis") return { kind: "axis", p: w.p, d: w.d, mark: applyDir(t, mark) };
  if (w.kind === "plane") return { kind: "plane", p: w.p, n: w.n };
  throw new Error("a corner can't be coupled: pick an axis (or a rack's face)");
}

/** A coupling as it stands where the parts are now: its phase, or why it can't be one. */
export function couplingNow(view: AssemblyView, m: MateDraft): { phase?: number; problem?: string } {
  if (!isCoupling(m.mate) || !m.b) return {};
  const c = m as CouplingDraft, r = resolveMate(view, m);
  const at = (e: ResolvedEnd) => couplingEnd(instanceOf(view, e.end.instance).transform, e.local, markIn(e.local));
  let a: CouplingEnd, b: CouplingEnd;
  try {
    a = at(r.a);
    b = at(r.b);
  } catch (e) {
    return { problem: (e as Error).message };
  }
  const problem = couplingProblem(c, a, b);
  if (problem) return { problem };
  if (!couplingReady(m)) return {};
  const phase = phaseOf(readCoupling(c, a, b, couplingFrame(c, a, b)));
  return phase === undefined ? {} : { phase };
}

// ── Parts with teeth (0244) ───────────────────────────────────────────────────────────────────────────

/** What two generated parts with teeth say about the coupling between them. */
export interface Meshing {
  ratio?: [number, number];
  lead?: number;
  /** The phase at which a tooth of one stands in a space of the other (of those, the one nearest to where they are). */
  phase?: number;
  /** For a proposal: what the numbers are from, how far apart they run, and what's wrong between them if something is. */
  words: string;
}

/** A wheel's own axis: its z axis, whichever way the ref points. */
const isOwnAxis = (g: LocalGeom) => g.kind === "axis" && Math.hypot(g.p[0], g.p[1]) < 1e-6 && Math.abs(g.d[2]) > 1 - 1e-9;

/**
 * The ratio, travel and phase of a coupling from the teeth of the parts it joins (`ItemView.wheel`, machine-parts.ts of
 * the core): nobody counts them. Undefined when a part has none, or the two never mesh this way.
 */
export function meshing(view: AssemblyView, m: MateDraft): Meshing | undefined {
  if (!m.b || !isCoupling(m.mate) || m.mate === "screw") return undefined;
  const A = instanceOf(view, m.a.instance), B = instanceOf(view, m.b.instance);
  const wa = A.view.wheel, wb = B.view.wheel;
  if (!wa || !wb) return undefined;
  const mesh = meshOf(wa, wb);
  if (!mesh || mesh.kind !== m.mate) return undefined;
  const r = resolveMate(view, m);
  if (!isOwnAxis(r.a.local)) return undefined;
  const a = couplingEnd(A.transform, r.a.local, markIn(r.a.local)), b = couplingEnd(B.transform, r.b.local, markIn(r.b.local));
  if (a.kind !== "axis") return undefined;
  const wrong = mesh.problem ? `, but ${mesh.problem}` : "";
  const far = (now: number) => (mesh.distance === undefined || mesh.problem ? "" : Math.abs(now - mesh.distance) < 0.005 ? `, ${short(mesh.distance)} mm apart as they should be` : `; they mesh at ${short(mesh.distance)} mm, now ${short(now)} mm`);
  if (m.mate === "rack") {
    if (wa.kind !== "gear" || wb.kind !== "rack") return undefined;
    const lead = wb.pitch * wa.teeth;
    // The pinion's axis in the rack's own frame: its height over the pitch line is y.
    const at = applyPoint(inverse(B.transform), a.p);
    const words = `${wa.teeth} teeth of ${short(wb.pitch)} mm: ${short(lead)} mm per turn${wrong}${far(at[1])}`;
    const t = b.kind === "plane" ? cross(a.d, b.n) : perp(b.d, a.d);
    if (len(t) < 0.5) return { lead, words };
    const along = applyDir(inverse(B.transform), norm(t))[0];
    if (mesh.problem || m.flip || Math.abs(along) < 0.999) return { lead, words };
    // At mesh a tooth points at the rack where it has a space, at whole pitches of its own x (0244).
    const c: CouplingDraft = { mate: "rack", lead }, now = readCoupling(c, a, b, couplingFrame(c, a, b));
    const zero = Math.sign(along) * (r.b.local as { p: Vec3 }).p[0];
    const v = now.along + now.k[0]! * now.angles[0]!;
    return { lead, phase: fraction((zero + wb.pitch * Math.round((v - zero) / wb.pitch)) / lead), words };
  }
  if (wa.kind === "rack" || wb.kind === "rack" || b.kind !== "axis" || !isOwnAxis(r.b.local)) return undefined;
  const ratio: [number, number] = [wa.teeth, wb.teeth];
  const parallel = Math.abs(dot(a.d, b.d)) > 1 - 1e-6;
  const words = `${wa.teeth} and ${wb.teeth} teeth${wrong}${parallel ? far(len(perp(sub(a.p, b.p), b.d))) : m.mate === "gear" ? ", but spur gears run on parallel axes" : ""}`;
  // A tooth of a on the line between the axes and a space of b there: half a tooth and half a turn on b, in teeth. Spur
  // gears run on parallel axes only, so it is the same before their shafts are mated (one may still lie on its side).
  return { ratio, ...(m.mate === "gear" && !m.flip && !mesh.problem ? { phase: wb.teeth % 2 ? 0 : 0.5 } : {}), words };
}
/** To a thousandth of a mm, without trailing zeros. */
const short = (v: number) => String(Number(mm(v, 3)));
const fraction = (x: number) => Number((((x % 1) + 1) % 1).toFixed(9)) % 1;

/** A coupling with what the parts' teeth say filled in where nothing was given: their numbers, and the phase that meshes them. */
export function withTeeth<T extends MateDraft>(view: AssemblyView, m: T): T {
  const t = meshing(view, m);
  if (!t) return m;
  const ratio = m.ratio ?? t.ratio, lead = m.lead ?? t.lead;
  const theirs = ratio ? ratio[0] === t.ratio?.[0] && ratio[1] === t.ratio?.[1] : lead !== undefined && t.lead !== undefined && Math.abs(lead - t.lead) < 1e-6;
  const phase = m.phase ?? (theirs ? t.phase : undefined);
  return { ...m, ...(ratio ? { ratio } : {}), ...(lead !== undefined ? { lead } : {}), ...(phase !== undefined ? { phase } : {}) };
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
export function eigSym(S: number[][]): { values: number[]; vectors: number[][] } {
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

/** JᵀJ. A row touches the two or so parts its mate joins, so only its non-zero columns are gone through. */
function gram(J: readonly number[][], n: number): number[][] {
  const S = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (const row of J) {
    const at: number[] = [];
    for (let i = 0; i < n; i++) if (row[i] !== 0) at.push(i);
    for (const i of at) for (const j of at) S[i]![j]! += row[i]! * row[j]!;
  }
  return S;
}

const rankOf = (values: readonly number[]): number => {
  const top = Math.max(...values, 1e-12);
  return values.filter((v) => v > Math.max(1e-7, top * 1e-10)).length;
};

/** The rank of some rows; columns that are all zero add nothing to it and are left out. */
function rank(J: readonly number[][], cols: number): number {
  const at = Array.from({ length: cols }, (_, i) => i).filter((i) => J.some((r) => r[i] !== 0));
  return at.length ? rankOf(eigSym(gram(J.map((r) => at.map((i) => r[i]!)), at.length)).values) : 0;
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

/** Mates whose direction rows are the sine of how far off they are (a cross or dot product): none has a slope at 90°. */
const SINE_ROWS: ReadonlySet<string> = new Set(["tangent", "width", "slot", "screw"]);
/** How far such a part is tipped off 90° before solving (rad; FITTED: small, and well over the solver's own steps). */
const TIP = 0.01;

/** The most a part turns in one step of the solver while a coupling is followed (rad; FITTED, well under half a turn). */
const MAX_TURN = 0.5;

/** A mate's numbers in words: "20 : 40", "2 mm a turn, left-hand", "3.00 mm". */
export function mateNumbers(m: Pick<MateDraft, "mate" | "ratio" | "lead" | "offset" | "angle" | "flip">): string {
  const n = (v: number) => `${+v.toFixed(4)}`;
  if (m.mate === "gear" || m.mate === "belt") return m.ratio ? `${n(m.ratio[0])} : ${n(m.ratio[1])}${m.flip ? (m.mate === "gear" ? ", ring gear" : ", crossed") : ""}` : "no teeth given yet";
  if (m.mate === "rack" || m.mate === "screw") return m.lead ? `${n(m.lead)} mm a turn${m.flip && m.mate === "screw" ? ", left-hand" : ""}` : "no travel per turn given yet";
  if (m.mate === "distance") return `${mm(m.offset ?? 0)} mm`;
  if (m.mate === "angle") return `${mm(m.angle ?? 0, 1)}°`;
  return "";
}

const coupledWords = (m: MateDraft, [a, b]: [string, string]): string =>
  m.mate === "gear" || m.mate === "belt" ? `${a} and ${b} turn together, ${mateNumbers(m)} (${m.mate})`
    : m.mate === "rack" ? `${b} moves as ${a} turns, ${mateNumbers(m)} (rack)`
    : `${a} moves along ${b} as it turns, ${mateNumbers(m)} (screw)`;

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
  /** The same for parts inside sub-assemblies, against their own sub-assembly (0243); they don't change `status`. */
  inside?: MateSolveReport["free"];
  /** What turns or moves together, in words: "Gear A and Gear B turn together, 20 : 40 (gear)". */
  coupled?: string[];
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

/** A mate of a sub-assembly's own cell, with its ends named from the top (`gearbox/gear-a`); `in`: that sub-assembly's instance. */
export type NestedMate = MateDraftWithId & { in: string };
const levelOf = (m: MateDraftWithId): string | undefined => (m as Partial<NestedMate>).in;

/** A free movement as geometry (assembly mm, at the solved positions): a slide along `dir`, or a turn about the axis through `at` along `dir`. */
export type FreeMotion = { kind: "slide"; dir: Vec3; words: string } | { kind: "turn"; dir: Vec3; at: Vec3; words: string };

/**
 * Extra ways to solve (drive.ts, Niulang D0088): start from these transforms instead of the view's (the last
 * frame's, so a sweep stays on one branch), and add these rows (a driven value) to the mates' own.
 */
export interface SolveExtras {
  start?: Record<string, Transform>;
  extra?: (ts: Record<string, Transform>) => Row[];
  /** The parts of sub-assemblies that move on their own (`flexibleParts`), worked out before (a drive asks once, not per frame). */
  flex?: ReadonlySet<string>;
  /** These stay put too (a drive of a joint inside a sub-assembly holds the sub-assembly). */
  hold?: ReadonlySet<string>;
  /** Only the places and what holds: `free`, `inside` and `redundant` are left empty (a drive's frames; most of the work). */
  placesOnly?: boolean;
}

/** The instance an instance moves with: itself at the top or when it moves on its own, else its sub-assembly's. */
export function bodyOf(view: AssemblyView, flex: ReadonlySet<string>, id: string): string {
  for (let i = view.instances.find((x) => x.id === id); i?.in && !flex.has(i.id); ) {
    const up = view.instances.find((x) => x.id === i!.in);
    if (!up) return i.id;
    i = up;
    id = i.id;
  }
  return id;
}

/**
 * The parts of sub-assemblies their own mates leave free (0243): each moves on its own in the top assembly's solve; every
 * other part is carried by its sub-assembly. Each level is solved as its own assembly, deepest first.
 */
export function flexibleParts(view: AssemblyView, mates: readonly MateDraftWithId[]): Set<string> {
  const flex = new Set<string>();
  const levels = [...new Set(view.instances.flatMap((i) => (i.in ? [i.in] : [])))].sort((x, y) => y.split("/").length - x.split("/").length || (x < y ? -1 : 1));
  for (const level of levels) {
    const under = (id: string | undefined) => id === level || !!id?.startsWith(`${level}/`);
    const own = activeMates(mates).filter((m) => levelOf(m) === level);
    if (!own.some((m) => m.mate !== "ground")) continue;
    const top = (x: Inst): Inst => { const { in: _in, ...rest } = x; return rest; };
    const inside: AssemblyView = { ...view, instances: view.instances.filter((i) => under(i.in)).map((i) => (i.in === level ? top(i) : i)) };
    const deeper = activeMates(mates).filter((m) => levelOf(m) !== level && under(levelOf(m)));
    const s = solveMates(inside, [...own.map((m) => { const { in: _in, ...rest } = m as NestedMate; return rest; }), ...deeper], { flex });
    for (const f of s.free) flex.add(f.instance);
  }
  return flex;
}

function groundOf(view: AssemblyView, mates: readonly MateDraftWithId[]): string {
  const g = mates.find((m) => m.mate === "ground" && !m.suppressed && !levelOf(m));
  if (g) return instanceOf(view, g.a.instance).id;
  const top = view.instances.filter((i) => !i.in);
  return (top.find((i) => i.view.item.cellKind !== "board") ?? top[0])?.id ?? "";
}

const defaultTol = (m: MateDraftWithId, { a, b }: ResolvedMate) => m.tolerance ?? (a.what === "hole" || b.what === "hole" ? MATE_DEFAULTS.holeMm : MATE_DEFAULTS.exactMm);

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
  const nested = view.instances.some((i) => i.in);
  const flex = nested ? (opts.flex ?? flexibleParts(view, mates)) : new Set<string>();
  const placed: Record<string, Transform> = Object.fromEntries(view.instances.map((i) => {
    const t = opts.start?.[i.id] ?? i.transform;
    return [i.id, { translate: [...t.translate] as Vec3, rotate: [...t.rotate] as Quat }];
  }));
  // The body each instance moves with (itself, unless a sub-assembly carries it), and where it sits in that body.
  const carrier = new Map(view.instances.map((i) => [i.id, nested ? bodyOf(view, flex, i.id) : i.id]));
  const carried = view.instances.filter((i) => carrier.get(i.id) !== i.id).map((i) => ({ id: i.id, by: carrier.get(i.id)!, at: compose(inverse(placed[carrier.get(i.id)!]!), placed[i.id]!) }));
  const seat = new Map(carried.map((c) => [c.id, c]));
  /** Every instance's place from the bodies' (the carried ones follow). */
  const everyone = (ts: Record<string, Transform>): Record<string, Transform> => (carried.length ? { ...ts, ...Object.fromEntries(carried.map((c) => [c.id, compose(ts[c.by]!, c.at)])) } : ts);
  let transforms = placed;

  const joins = mates.filter((m) => m.mate !== "ground" && m.b);
  /** Each mate's ends, in the frames of the bodies that carry them (`on`), with a coupling's marks. */
  const resolved = new Map(joins.map((m) => {
    const r = resolveMate(view, m);
    const put = (e: ResolvedEnd) => {
      const s = seat.get(e.end.instance);
      return { on: s?.by ?? e.end.instance, g: s ? world(s.at, e.local) : e.local, mark: s ? applyDir(s.at, markIn(e.local)) : markIn(e.local) };
    };
    return [m.id, { ends: r, a: put(r.a), b: put(r.b), ...(r.a2 ? { a2: put(r.a2) } : {}), ...(r.b2 ? { b2: put(r.b2) } : {}) }] as const;
  }));
  type Put = { on: string; g: LocalGeom; mark: Vec3 };
  // A sub-assembly's own mate between parts that go as one says nothing here (its own cell answers for it).
  const inOne = (m: MateDraftWithId) => !!levelOf(m) && resolved.get(m.id)!.a.on === resolved.get(m.id)!.b.on;

  // Which bodies the mates tie to the ground (through other bodies too).
  const tied = new Set([ground]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const m of joins) {
      const r = resolved.get(m.id)!;
      const [x, y] = [r.a.on, r.b.on];
      if (tied.has(x) !== tied.has(y)) {
        tied.add(x);
        tied.add(y);
        grew = true;
      }
    }
  }
  const bodies = view.instances.map((i) => i.id).filter((id) => carrier.get(id) === id);
  // A part free inside a sub-assembly moves there even when nothing ties the sub-assembly itself.
  const free = bodies.filter((id) => id !== ground && (tied.has(id) || flex.has(id)) && !opts.hold?.has(id));
  const loose = bodies.filter((id) => !tied.has(id) && !flex.has(id) && mates.some((m) => !levelOf(m) && [m.a.instance, m.b?.instance].some((x) => x !== undefined && (carrier.get(x) ?? x) === id)));
  const used = joins.filter((m) => {
    const r = resolved.get(m.id)!;
    return !inOne(m) && (levelOf(m) ? true : tied.has(r.a.on) && tied.has(r.b.on));
  });

  const geom = (ts: Record<string, Transform>, e: Put) => world(ts[e.on]!, e.g);
  const rowsOf = (m: MateDraftWithId, ts: Record<string, Transform>) => {
    const r = resolved.get(m.id)! as { a: Put; b: Put; a2?: Put; b2?: Put };
    return mateRows(m, geom(ts, r.a), geom(ts, r.b), r.a2 && geom(ts, r.a2), r.b2 && geom(ts, r.b2));
  };
  // The couplings (0243), each followed from where the parts start: a turn is only read to a whole one, so changes add up.
  const ready = used.filter(couplingReady);
  const at = (ts: Record<string, Transform>, e: Put) => couplingEnd(ts[e.on]!, e.g, e.mark);
  /** How a coupling is measured from these places; undefined when it can't be (the two shafts on one line). */
  const frameAt = (m: MateDraftWithId, ts: Record<string, Transform>) => {
    const c = m as MateDraftWithId & CouplingDraft, r = resolved.get(m.id)!, a = at(ts, r.a), b = at(ts, r.b);
    if (couplingProblem(c, a, b)) return undefined;
    const f = couplingFrame(c, a, b);
    return `${f.crossing} ${f.sense}`;
  };
  // A sub-assembly put in its place goes there whole, as it stands: a potentiometer's shaft isn't left turned by some angle
  // (batch 47). Only where the mates can't hold that way do its parts move against each other to reach them.
  if (flex.size && !opts.extra && !opts.hold && !ready.some((m) => !levelOf(m)) && used.some((m) => !levelOf(m) && rowsOf(m, transforms).some((x) => Math.abs(x.v) > 1e-6))) {
    const whole = solveMates(view, mates, { ...opts, flex: new Set(), placesOnly: true });
    if (whole.checks.every((c) => c.holds)) transforms = { ...whole.transforms };
  }
  // Parts not on their shafts yet (one lies on its side, or on the other) are measured the wrong way, or not at all: then
  // the other mates place them first. Where that changes nothing in how they are measured, a turn is passed on as ever.
  const frames = ready.map((m) => frameAt(m, transforms));
  if (frames.some((f) => f !== "false 1") && used.some((m) => rowsOf(m, transforms).some((x) => Math.abs(x.v) > 1e-6))) {
    const { extra: _e, ...rest } = opts;
    const first = solveMates(view, mates.filter((m) => !ready.includes(m)), { ...rest, flex, placesOnly: true }).transforms;
    if (ready.some((m, i) => frameAt(m, first) !== frames[i])) transforms = { ...first };
  }
  const couplings = ready.map((m) => {
    const c = m as MateDraftWithId & CouplingDraft, r = resolved.get(m.id)!;
    const f = couplingFrame(c, at(transforms, r.a), at(transforms, r.b));
    const read = (ts: Record<string, Transform>): CouplingReading => readCoupling(c, at(ts, r.a), at(ts, r.b), f);
    const first = read(transforms);
    return { mate: m, read, unit: first.unit, follow: follow(first, m.phase) };
  });
  const couplingRow = (c: (typeof couplings)[number], ts: Record<string, Transform>): Row => (c.unit === "mm" ? { mate: c.mate.id, kind: "pos", v: c.follow.miss(c.read(ts)) } : { mate: c.mate.id, kind: "dir", v: L * c.follow.miss(c.read(ts)) });

  /** Rows that go together, and the bodies they depend on (none said: any of them), so a step of one body asks only its own. */
  const onOf = (m: MateDraftWithId) => {
    const r = resolved.get(m.id)! as { a: Put; b: Put; a2?: Put; b2?: Put };
    return new Set([r.a, r.b, r.a2, r.b2].flatMap((e) => (e ? [e.on] : [])));
  };
  const groups: { on?: ReadonlySet<string>; rows: (ts: Record<string, Transform>) => (Row & { limit?: true })[] }[] = [
    ...used.map((m) => ({ on: onOf(m), rows: (ts: Record<string, Transform>) => rowsOf(m, ts) })),
    ...couplings.map((c) => ({ on: onOf(c.mate), rows: (ts: Record<string, Transform>) => [couplingRow(c, ts)] })),
    ...(opts.extra ? [{ rows: (ts: Record<string, Transform>) => opts.extra!(everyone(ts)) }] : []),
  ];
  const rowsAt = (ts: Record<string, Transform>): (Row & { limit?: true })[] => groups.flatMap((g) => g.rows(ts));

  const centres = (ts: Record<string, Transform>) => {
    const c: Record<string, Vec3> = {};
    for (const id of free) {
      const pts = used.flatMap((m) => {
        const r = resolved.get(m.id)!;
        return [r.a, r.b].filter((e) => e.on === id).map((e) => applyPoint(ts[id]!, e.g.p));
      });
      c[id] = pts.length ? scale(pts.reduce(add, [0, 0, 0] as Vec3), 1 / pts.length) : ts[id]!.translate;
    }
    return c;
  };

  /**
   * A pin exactly square to its slot (or a screw to its nut, …) says nothing about which way to turn: its rows have no
   * slope there, and the solver would leave it lying. Such a part starts tipped a little towards where it should be.
   */
  const offSaddles = (ms: readonly MateDraftWithId[], ts0: Record<string, Transform>): Record<string, Transform> => {
    let ts = ts0;
    for (const m of ms) {
      if (!SINE_ROWS.has(m.mate)) continue;
      if (Math.hypot(...rowsOf(m, ts).filter((x) => x.kind === "dir").map((x) => x.v / L)) < 1 - 1e-4) continue;
      const r = resolved.get(m.id)!;
      const on = [r.a, r.b].find((e) => free.includes(e.on));
      if (!on) continue;
      const a = geom(ts, r.a), u = dirOfGeom(a), w = dirOfGeom(geom(ts, r.b));
      const k = len(cross(u, w)) > 0.5 ? norm(cross(u, w)) : markOf(u);
      ts = { ...ts, [on.on]: moved(ts[on.on]!, applyPoint(ts[on.on]!, on.g.p), scale(k, on === r.a ? TIP : -TIP), [0, 0, 0]) };
    }
    return ts;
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
    let at = 0;
    const from = groups.map((g) => { const x = at; at += g.rows(ts).length; return x; });
    free.forEach((id, k) => {
      const mine = groups.flatMap((g, i) => (!g.on || g.on.has(id) ? [{ g, from: from[i]! }] : []));
      for (let j = 0; j < 6; j++) {
        const w: Vec3 = [0, 0, 0], d: Vec3 = [0, 0, 0];
        (j < 3 ? w : d)[j % 3] = h;
        const tp = { ...ts, [id]: moved(ts[id]!, c[id]!, w, d) }, tm = { ...ts, [id]: moved(ts[id]!, c[id]!, scale(w, -1), scale(d, -1)) };
        for (const { g, from } of mine) {
          const rp = g.rows(tp), rm = g.rows(tm);
          for (let i = 0; i < rp.length; i++) J[from + i]![6 * k + j] = (rp[i]!.v - rm[i]!.v) / (2 * h);
        }
      }
    });
    return J;
  };
  const cost = (r: Row[]) => r.reduce((s, x) => s + x.v * x.v, 0);

  let ts = offSaddles(used, transforms);
  if (n && (used.length || opts.extra)) {
    let lambda = 1e-3;
    let r = rowsAt(ts);
    let f = cost(r);
    for (let it = 0; it < (opts.maxIterations ?? 200) && f > 1e-20; it++) {
      const c = centres(ts);
      const J = jacobian(ts, c, r);
      const JtJ = gram(J, n);
      const g = Array.from({ length: n }, (_, i) => -J.reduce((s, row, k) => s + row[i]! * r[k]!.v, 0));
      let accepted = false;
      for (let tries = 0; tries < 12; tries++) {
        const A = JtJ.map((row, i) => row.map((v, j) => (i === j ? v + lambda * (1 + v) : v)));
        let dx = solveLinear(A, g);
        if (!dx) break;
        // With a coupling, no part turns further at once than its turning can be followed (half a turn).
        const most = couplings.length ? Math.max(...free.map((_, k) => len([dx![6 * k]!, dx![6 * k + 1]!, dx![6 * k + 2]!]))) : 0;
        if (most > MAX_TURN) dx = dx.map((x) => (x * MAX_TURN) / most);
        const next = step(ts, c, dx);
        const rn = rowsAt(next);
        const fn = cost(rn);
        if (fn < f) {
          ts = next;
          r = rn;
          for (const c of couplings) c.follow.keep(c.read(ts));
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

  const all = everyone(ts);

  // What holds, what's free.
  const checks: MateCheck[] = used.map((m) => {
    const rr = resolved.get(m.id)!.ends;
    const rows = rowsOf(m, ts);
    const turning = couplings.find((c) => c.mate === m);
    const off = turning ? turning.follow.miss(turning.read(ts)) : 0;
    if (turning?.unit === "mm") rows.push({ mate: m.id, kind: "pos", v: off });
    const pos = rows.filter((x) => x.kind === "pos").map((x) => x.v);
    const dir = rows.filter((x) => x.kind === "dir").map((x) => x.v / L);
    const missMm = pos.length ? Math.hypot(...pos) : 0;
    // An angle mate misses by its angle (the cos row's size understates it near 0° and 180°, D0118).
    const missDeg = m.mate === "angle"
      ? Math.abs(angleBetween(view, rr.a.end, rr.b.end, all) - Math.min(180, Math.max(0, Math.abs(m.angle ?? 90))))
      : turning?.unit === "rad" ? (Math.abs(off) * 180) / Math.PI
      : SINE_ROWS.has(m.mate) ? (Math.asin(Math.min(1, Math.hypot(...dir))) * 180) / Math.PI
      : dir.length ? (Math.asin(Math.min(1, Math.hypot(...dir) / 2)) * 2 * 180) / Math.PI : 0;
    const tolerance = defaultTol(m, rr);
    return { mate: m.id, title: m.title, missMm, missDeg, tolerance, holds: missMm <= tolerance + 1e-9 && missDeg <= Math.max(0.01, tolerance * 10) };
  });

  const freeOut: MateSolveReport["free"] = [], inside: MateSolveReport["free"] = [];
  let redundant = 0;
  if (n && !opts.placesOnly) {
    const c0 = centres(ts);
    // A slot's ends only push back: a pin at one of them can still slide the other way, so they don't count here.
    const r0 = rowsAt(ts), J0 = jacobian(ts, c0, r0);
    const r = r0.filter((x) => !x.limit), J = J0.filter((_, i) => !r0[i]!.limit);
    const { values, vectors } = J.length ? eigSym(gram(J, n)) : { values: new Array<number>(n).fill(0), vectors: Array.from({ length: n }, (_, i) => Array.from({ length: n }, (__, j) => (i === j ? 1 : 0))) };
    redundant = used.reduce((s, m) => s + rank(J.filter((_, i) => r[i]!.mate === m.id), n), 0) - (J.length ? rankOf(values) : 0);
    const top = Math.max(...values, 1e-12);
    const nulls = vectors.filter((_, i) => !(values[i]! > Math.max(1e-7, top * 1e-10)));
    free.forEach((id, k) => {
      const inst = instanceOf(view, id);
      const words: string[] = [];
      const motions: FreeMotion[] = [];
      // This instance's part of each null vector: turning ω and sliding δ. Pure slides first (combinations
      // with no turning), then the turns with those slides taken out, each about the axis it turns about.
      // A part inside a sub-assembly: its movement against the body that carries the sub-assembly.
      const up = inst.in ? free.indexOf(carrier.get(inst.in)!) : -1;
      const own = (v: number[]) => {
        const at = (j: number) => ({ w: [v[6 * j]!, v[6 * j + 1]!, v[6 * j + 2]!] as Vec3, d: [v[6 * j + 3]!, v[6 * j + 4]!, v[6 * j + 5]!] as Vec3 });
        const me = at(k);
        if (up < 0) return me;
        const it = at(up);
        return { w: sub(me.w, it.w), d: sub(me.d, add(it.d, cross(it.w, sub(c0[id]!, c0[free[up]!]!)))) };
      };
      const blocks = nulls.map(own).filter((b) => len(b.w) > 1e-6 || len(b.d) > 1e-6);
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
        const near = used.flatMap((m) => (["a", "b"] as const).map((x) => ({ name: resolved.get(m.id)!.ends[x].name, ...resolved.get(m.id)![x] }))).find((en) => en.g.kind === "axis" && en.on === id && (() => {
          const g = world(ts[id]!, en.g) as Extract<LocalGeom, { kind: "axis" }>;
          return axisAngle(g.d, w) < 1 && len(perp(sub(at, g.p), g.d)) < 0.5;
        })());
        // Along its own axis as it turns: a screw in its nut (0243).
        const along = Math.abs(dot(d, w)) / dot(w, w) > 1e-6 ? ", moving along it" : "";
        words.push(near ? `turn about ${near.name}'s axis${along}` : `turn about an axis along ${axisWord(w)}${along}`);
        motions.push({ kind: "turn", dir: norm(w), at, words: words[words.length - 1]! });
      });
      if (words.length) (inst.in ? inside : freeOut).push({ instance: id, alias: inst.alias, count: words.length, movements: words, motions });
    });
  }

  const movedOut = movedBetween(view, Object.fromEntries(view.instances.map((i) => [i.id, i.transform])), all, 1e-6);

  const bad = checks.filter((c) => !c.holds);
  const status: MateSolveReport["status"] = !used.some((m) => !levelOf(m)) && !bad.length ? "empty" : bad.length ? "over" : freeOut.length ? "under" : "placed";
  const gName = view.instances.find((i) => i.id === ground)?.alias ?? ground;
  const parts: string[] = [];
  if (status === "empty") parts.push(`No mates yet in ${view.item.title}; ${gName} stays put.`);
  else if (status === "over") parts.push(`Over-constrained: ${bad.map((b) => `${b.title} misses by ${mm(b.missMm)} mm${b.missDeg > 0.01 ? ` / ${mm(b.missDeg, 1)}°` : ""} (allowed ${mm(b.tolerance)} mm)`).join("; ")}. Drop or change one of them.`);
  else if (status === "under") parts.push(`Under-constrained: ${freeOut.map((f) => `${f.alias} can still ${f.movements.join(", ")} (${f.count} free movement${f.count > 1 ? "s" : ""})`).join("; ")}.`);
  else parts.push(`Fully placed: ${free.filter((id) => !flex.has(id)).map((id) => instanceOf(view, id).alias).join(", ") || "nothing"} on ${gName}, 0 free movements.`);
  if (inside.length) parts.push(`Inside: ${inside.map((f) => `${f.alias} can still ${f.movements.join(", ")}`).join("; ")}.`);
  const coupled = couplings.map((c) => coupledWords(c.mate, (["a", "b"] as const).map((x) => instanceOf(view, resolved.get(c.mate.id)!.ends[x].end.instance).alias) as [string, string]));
  if (coupled.length) parts.push(`Together: ${coupled.join("; ")}.`);
  const misfit = checks.filter((c) => c.holds && c.missMm > 0.001);
  if (misfit.length) parts.push(`Misfits within tolerance: ${misfit.map((c) => `${c.title} ${mm(c.missMm)} mm (allowed ${mm(c.tolerance)})`).join("; ")}.`);
  if (movedOut.length) parts.push(`Moved: ${movedOut.map((m) => `${m.alias} ${mm(m.mm)} mm${m.deg > 0.01 ? `, ${mm(m.deg, 1)}°` : ""}`).join("; ")}.`);
  if (loose.length) parts.push(`Not tied to ${gName}: ${loose.map((id) => instanceOf(view, id).alias).join(", ")}.`);
  return { ground, transforms: all, moved: movedOut, free: freeOut, ...(inside.length ? { inside } : {}), ...(coupled.length ? { coupled } : {}), loose, checks, redundant: Math.max(0, redundant), status, text: parts.join(" ") };
}

/**
 * What moved from one set of places to another: how far (mm, its origin) and how much it turned (°). A part inside a
 * sub-assembly counts only when it moved in it, not when it was carried along (0243).
 */
export function movedBetween(view: AssemblyView, from: Record<string, Transform>, to: Record<string, Transform>, least = 1e-4): MateSolveReport["moved"] {
  return view.instances.flatMap((i) => {
    const at = (ts: Record<string, Transform>): Transform => (i.in && ts[i.in] ? compose(inverse(ts[i.in]!), ts[i.id]!) : ts[i.id]!);
    const was = at(from), t = at(to);
    const dmm = len(sub(t.translate, was.translate));
    const dq = qmul(t.rotate as Quat, [-was.rotate[0], -was.rotate[1], -was.rotate[2], was.rotate[3]]);
    const deg = (2 * Math.acos(Math.min(1, Math.abs(dq[3]))) * 180) / Math.PI;
    return dmm > least || deg > least ? [{ instance: i.id, alias: i.alias, mm: dmm, deg }] : [];
  });
}

/** The parts that moved and everything inside them (a moved sub-assembly takes its parts along, 0243). */
export function movedWith(instances: readonly { id: string; in?: string | undefined }[], moved: readonly string[]): string[] {
  const out = new Set(moved);
  for (const i of instances) if (i.in && out.has(i.in)) out.add(i.id); // parts come after the sub-assembly they sit in
  return [...out];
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
    toothed(view, readings, moreAxisReadings(view, base, A, B, a, b));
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
  } else if ((a.kind === "axis" ? A : B).what === "axis") {
    toothed(view, readings, axisOnFaceReadings(view, base, A, B, a, b));
  } else {
    const axis = a.kind === "axis" ? A : B, plane = a.kind === "axis" ? B : A;
    // (a point end was read above: only axis ⟷ plane gets here)
    throw new Error(`${axis.name} is an axis and ${plane.name} a face: a mate joins two faces or two axes. Draw from a face to a face (e.g. the board's bottom onto ${axis.name.replace(/ · top$/, "")}'s top), or from a hole to a standoff.`);
  }
  // Two faces of one part with this part's two faces between them (or this part's axis): centred (0243), offered last.
  // Not for a board or a post's end, whose other side is only its thickness.
  const wall = (e: ResolvedEnd) => e.end.ref.startsWith("ref:") && !e.end.ref.endsWith("#end");
  if (b.kind === "plane" && a.kind !== "point" && wall(A) && wall(B)) {
    const pair = (bf: boolean) => ({ b2: oppositeFace(view, B, bf), a2: a.kind === "plane" ? oppositeFace(view, A, !bf) : undefined });
    // A tab between two walls, or a fork over a tab: one pair of faces looks at each other, the other away.
    const groove = pair(true), fork = a.kind === "plane" && !(groove.b2 && groove.a2) ? pair(false) : groove;
    const { b2, a2 } = fork;
    if (b2 && (a2 || a.kind === "axis")) readings.push({ mate: { ...base, mate: "width", b2: b2.end, ...(a2 ? { a2: a2.end } : {}), title: `${A.name}${a2 ? ` / ${a2.name}` : ""} ⟷ ${B.name} / ${b2.name}` }, why: `${B.name} and ${b2.name} are parallel faces of one part: ${a2 ? `centre ${A.name} and ${a2.name}` : `centre ${A.name}`} between them (width).` });
  }
  return { readings, ...(question ? { question } : {}) };
}

/** Add readings, one between two parts with teeth that go together first and with their numbers (0244). */
function toothed(view: AssemblyView, readings: MateReading[], more: readonly MateReading[]): void {
  for (const r of more) {
    const t = meshing(view, r.mate);
    if (t) readings.unshift({ mate: withTeeth(view, r.mate), why: `${r.why.replace(/, once you say[^.]*(?=\.$)/, "")} From their teeth: ${t.words}.` });
    else readings.push(r);
  }
}

type Base = { a: MateEnd; b: MateEnd; title: string };
type PlaneG = Extract<LocalGeom, { kind: "plane" }>;
type AxisG = Extract<LocalGeom, { kind: "axis" }>;

/** The nearest named face of the same part, parallel and the other way round: the one it looks at across a gap (a groove's other wall), or the one behind it (a tab's other side). */
function oppositeFace(view: AssemblyView, e: ResolvedEnd, across: boolean): ResolvedEnd | undefined {
  const g = e.local as PlaneG;
  const inst = instanceOf(view, e.end.instance);
  const refs = inst.view.board ? ["face:top", "face:bottom"] : inst.view.bodies.flatMap((x) => x.refs).filter((x) => !x.lost && x.geometry.type === "plane").map((x) => `ref:${x.id}`);
  let best: { e: ResolvedEnd; d: number } | undefined;
  for (const r of refs) {
    if (r === e.end.ref) continue;
    const o = resolveEnd(view, { instance: inst.id, ref: r });
    if (o.local.kind !== "plane" || dot(o.local.n, g.n) > -MATE_DEFAULTS.parallelCos) continue;
    const d = dot(sub(o.local.p, g.p), g.n) * (across ? 1 : -1);
    if (d > MATE_DEFAULTS.flushMm && (!best || d < best.d)) best = { e: o, d };
  }
  return best?.e;
}

/**
 * The other rounded end of a slot, when this cylinder is one: a named cylinder of the same part, parallel, the same
 * radius, both only half round (their faces' middles sit off their axes, away from each other). A round hole's face has
 * its middle on its axis, so two holes are never read as a slot.
 */
function otherSlotEnd(view: AssemblyView, e: ResolvedEnd): ResolvedEnd | undefined {
  const g = e.local as AxisG;
  const refs = instanceOf(view, e.end.instance).view.bodies.flatMap((x) => x.refs);
  const lean = (id: string, ax: AxisG): Vec3 | undefined => {
    const f = refs.find((x) => `ref:${x.id}` === id)?.faces.filter((x) => x.surface === "cylinder") ?? [];
    if (!f.length || !ax.r) return undefined;
    const area = f.reduce((s, x) => s + x.area, 0);
    const mid = scale(f.reduce((s, x) => add(s, scale(x.centroid, x.area)), [0, 0, 0] as Vec3), 1 / area);
    const w = perp(sub(mid, ax.p), ax.d);
    return len(w) > 0.3 * ax.r ? w : undefined; // a half cylinder's middle is 2r/π ≈ 0.64 r off its axis
  };
  const mine = lean(e.end.ref, g);
  if (!mine) return undefined;
  for (const x of refs) {
    if (x.lost || x.geometry.type !== "axis" || `ref:${x.id}` === e.end.ref) continue;
    const o = resolveEnd(view, { instance: e.end.instance, ref: `ref:${x.id}` });
    const h = o.local as AxisG;
    if (Math.abs(dot(h.d, g.d)) < 0.9999 || Math.abs((h.r ?? 0) - g.r!) > 1e-3) continue;
    const span = perp(sub(h.p, g.p), g.d), theirs = lean(o.end.ref, h);
    if (len(span) > 1e-3 && theirs && dot(mine, span) < 0 && dot(theirs, span) > 0) return o;
  }
  return undefined;
}

/** What else two axes can be (0243): a pin in a slot, two cylinders touching, gears, a belt, a screw in its nut. */
function moreAxisReadings(view: AssemblyView, base: Base, A: ResolvedEnd, B: ResolvedEnd, a: AxisG, b: AxisG): MateReading[] {
  if (A.what === "hole" || B.what === "hole") return []; // a board's mounting hole isn't part of a mechanism
  const out: MateReading[] = [];
  const parallel = Math.abs(dot(a.d, b.d)) >= MATE_DEFAULTS.parallelCos;
  const apart = len(perp(sub(a.p, b.p), b.d));
  const slot = otherSlotEnd(view, B);
  if (slot && (a.r ?? 0) <= (b.r ?? 0) + 1e-3) out.push({ mate: { ...base, mate: "slot", b2: slot.end, title: `${A.name} ⟷ ${B.name} / ${slot.name}` }, why: `${B.name} and ${slot.name} are the rounded ends of a slot: ${A.name} slides between them (slot).` });
  if (parallel && apart <= MATE_DEFAULTS.onAxisMm) {
    out.push({ mate: { ...base, mate: "screw" }, why: `${A.name} and ${B.name} are on one axis: turning one moves it along the other (screw), once you say how far per turn.` });
    return out;
  }
  if (parallel && a.r && b.r) {
    const inner = Math.abs(apart - Math.abs(a.r - b.r)) < Math.abs(apart - a.r - b.r);
    out.push({ mate: { ...base, mate: "tangent", flip: inner }, why: `${A.name} and ${B.name} are parallel cylinders: they touch along a line${inner ? ", one inside the other" : ""} (tangent).` });
  }
  // The teeth are never guessed; only cylinders that touch (friction wheels, pitch cylinders) say their ratio themselves.
  const touch = parallel && a.r && b.r && Math.abs(apart - a.r - b.r) <= MATE_DEFAULTS.flushMm;
  const ratio: { ratio?: [number, number] } = touch ? { ratio: [Number((2 * a.r!).toFixed(6)), Number((2 * b.r!).toFixed(6))] } : {};
  out.push({ mate: { ...base, mate: "gear", ...ratio }, why: `${A.name} and ${B.name} turn about ${parallel ? "parallel axes" : "crossing axes"}: turning one turns the other the opposite way (gear)${touch ? `, at the ratio of the two cylinders, which touch (Ø${mm(2 * a.r!)} and Ø${mm(2 * b.r!)})` : ", once you say how many teeth each has"}.` });
  if (parallel) out.push({ mate: { ...base, mate: "belt" }, why: `${A.name} and ${B.name} turn about parallel axes: a belt turns both the same way (belt), once you say their teeth or pitch diameters.` });
  return out;
}

/** What a cylinder and a face can be (0243): touching along a line, or a pinion on its rack. */
function axisOnFaceReadings(view: AssemblyView, base: Base, A: ResolvedEnd, B: ResolvedEnd, a: LocalGeom, b: LocalGeom): MateReading[] {
  const [X, F, x, f] = a.kind === "axis" ? [A, B, a, b as PlaneG] : [B, A, b as AxisG, a as PlaneG];
  const out: MateReading[] = [];
  const off = dot(sub(x.p, f.p), f.n);
  if (x.r) out.push({ mate: { ...base, mate: "tangent", flip: off < 0 }, why: `${X.name} is a cylinder and ${F.name} a flat face: it lies on the face and can roll or slide on it (tangent).` });
  if (Math.abs(dot(x.d, f.n)) < 1 - MATE_DEFAULTS.parallelCos) {
    const touch = x.r && Math.abs(Math.abs(off) - x.r) <= MATE_DEFAULTS.flushMm;
    // The pinion is always `a`, the rack `b`.
    out.push({ mate: { ...base, a: X.end, b: F.end, title: titleOf("rack", X.name, F.name), mate: "rack", ...(touch ? { lead: Number((2 * Math.PI * x.r!).toFixed(6)) } : {}) }, why: `${X.name} turns beside ${F.name}: turning it moves that part along (rack and pinion)${touch ? `, one circumference of Ø${mm(2 * x.r!)} per turn, as they touch` : ", once you say how far per turn"}.` });
  }
  if (!out.length) throw new Error(`${X.name} is an axis and ${F.name} a face it doesn't run along: mate two faces or two axes (e.g. a face onto ${X.name.replace(/ · top$/, "")}'s end)`);
  return out;
}

/** A proposal: the readings, the question, and the assembly solved with the first reading (or `pick`). */
export function proposeMate(view: AssemblyView, kept: readonly MateDraftWithId[], from: MateEnd, to: MateEnd, pick?: Partial<Pick<Mate, "mate" | "flip" | "offset" | "angle" | "a2" | "b2" | "ratio" | "lead">>): MateProposal {
  const { readings, question } = mateReadings(view, from, to);
  let mate = readings[0]!.mate;
  if (pick?.mate) {
    const r = readings.find((x) => x.mate.mate === pick.mate);
    if (r) mate = r.mate;
    else mate = { ...mate, mate: pick.mate, ...(pick.mate === "angle" ? { angle: Number(angleBetween(view, from, to).toFixed(2)) } : {}) };
  }
  mate = { ...mate, ...(pick?.flip !== undefined ? { flip: pick.flip } : {}), ...(pick?.offset !== undefined ? { offset: pick.offset } : {}), ...(pick?.angle !== undefined ? { angle: pick.angle } : {}) };
  mate = { ...mate, ...(pick?.a2 ? { a2: pick.a2 } : {}), ...(pick?.b2 ? { b2: pick.b2 } : {}), ...(pick?.ratio ? { ratio: pick.ratio } : {}), ...(pick?.lead !== undefined ? { lead: pick.lead } : {}) };
  // Numbers or a way round of the person's own: how the teeth met in the reading no longer says anything.
  if (pick?.ratio || pick?.lead !== undefined || pick?.flip !== undefined) delete mate.phase;
  mate = withTeeth(view, onlyItsOwn(mate));
  if ((mate.mate === "width" || mate.mate === "slot") && !mate.b2) throw new Error(mate.mate === "width" ? `centring needs the second face on ${instanceOf(view, mate.b!.instance).alias} too (to2)` : `a slot needs its other rounded end on ${instanceOf(view, mate.b!.instance).alias} too (to2)`);
  const cant = couplingNow(view, mate).problem;
  if (cant) throw new Error(`${mate.title}: ${cant}`);
  // A mate onto something already tied to the ground moves the other end's part: the arrow's tail moves.
  const solve = solveMates(view, [...activeMates(kept), { ...mate, id: "__proposal" }]);
  const why = readings.find((r) => r.mate.mate === mate.mate)?.why ?? "";
  const needs = couplingNeeds(mate);
  const ask = needs ? `${needs[0]!.toUpperCase()}${needs.slice(1)}` : question;
  const numbers = mateNumbers(mate);
  const text = `${mate.title}: ${mate.mate}${mate.flip ? " (flipped)" : ""}${numbers ? `, ${numbers}` : ""}. ${why} ${solve.text}${ask ? ` Question: ${ask}` : ""}`;
  return { mate, readings, ...(ask ? { question: ask } : {}), solve, text };
}

/** A draft with only the fields its type uses (a reading changed to another type keeps nothing of the old one). */
export function onlyItsOwn<T extends MateDraft>(m: T): T {
  const out = { ...m };
  if (out.mate !== "width") delete out.a2;
  if (out.mate !== "width" && out.mate !== "slot") delete out.b2;
  if (out.mate !== "gear" && out.mate !== "belt") delete out.ratio;
  if (out.mate !== "rack" && out.mate !== "screw") delete out.lead;
  if (!isCoupling(out.mate)) delete out.phase;
  return out;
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
  for (const inst of v.instances.filter((i) => i.view.board && !i.in && i.id !== s0.ground)) {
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
  for (const e of [m.a, m.a2, m.b, m.b2].filter((x): x is MateEnd => !!x)) {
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
export function formatSolve(r: MateSolveReport, mates: readonly Pick<Mate, "id" | "title" | "mate" | "state" | "suppressed" | "flip" | "offset" | "angle" | "ratio" | "lead">[] = []): string {
  const lines = [r.text];
  for (const m of mates) {
    const c = r.checks.find((x) => x.mate === m.id);
    const tag = m.suppressed ? "suppressed" : m.state === "proposed" ? "proposed" : c ? (c.holds ? "holds" : "MISSES") : m.mate === "ground" ? "ground" : "not used";
    lines.push(`  ${tag.padEnd(10)} ${m.id}: ${m.title} (${m.mate}${m.flip ? ", flipped" : ""}${m.mate !== "angle" && mateNumbers(m) ? `, ${mateNumbers(m)}` : ""})${c && c.missMm > 0.001 ? `: ${mm(c.missMm)} mm off` : ""}`);
  }
  return lines.join("\n");
}

// ── For Motion (0258): one mate's rows and a coupling's reading, at any places ───────────────────────

/** How far one mate misses at any places, as the solver's own rows; `limit` rows (a slot's ends) only push back. Not for couplings. */
export function mateResiduals(view: AssemblyView, m: MateDraftWithId): (ts: Record<string, Transform>) => (Row & { limit?: true })[] {
  const r = resolveMate(view, m);
  const at = (ts: Record<string, Transform>, e: ResolvedEnd) => world(ts[e.end.instance]!, e.local);
  return (ts) => mateRows(m, at(ts, r.a), at(ts, r.b), r.a2 && at(ts, r.a2), r.b2 && at(ts, r.b2));
}

/** How far a coupling is from passing the movement on (rad, or mm), from the places it starts at; for small changes. */
export function couplingMiss(view: AssemblyView, m: MateDraftWithId, start: Record<string, Transform>): (ts: Record<string, Transform>) => number {
  const c = m as MateDraftWithId & CouplingDraft, r = resolveMate(view, m);
  const at = (ts: Record<string, Transform>, e: ResolvedEnd) => couplingEnd(ts[e.end.instance]!, e.local, markIn(e.local));
  const a = at(start, r.a), b = at(start, r.b);
  const problem = couplingProblem(c, a, b);
  if (problem) throw new Error(problem);
  const f = couplingFrame(c, a, b), first = readCoupling(c, a, b, f), g = follow(first);
  return (ts) => g.miss(readCoupling(c, at(ts, r.a), at(ts, r.b), f));
}
