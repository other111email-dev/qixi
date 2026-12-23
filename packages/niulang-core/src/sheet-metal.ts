/**
 * Sheet metal, step 1 (batch 21 item G, Niulang D0184–D0187): a sheet body as flat panels joined by bends, worked out
 * here from its features alone (no B-rep reading), so the solid and the flat pattern come from one description and
 * the unfolding is exact. Portable (Zhinü D0019).
 *
 * - A **panel** is a flat piece of the sheet: an outline (lines, arcs, circles) in its own 2D frame on its front face
 *   ("A", h = 0); its back face ("B") is `thickness` along its normal.
 * - A **bend** joins a child panel to one straight edge of its parent: inner radius R, angle θ (0 < θ < 180°), up
 *   (towards the parent's back face) or down. "Material outside" (FreeCAD SheetMetal's BendType): the bend starts at the
 *   parent's edge, which keeps its size; the bend's axis is R from the inside face, along the edge.
 * - **Unfolding** (D0186): the base panel lies as it is; each child is laid beyond its parent's edge, the bend taking
 *   its bend allowance BA = θ·(R + K·T) (θ in radians; K the ANSI K-factor: the neutral line K·T from the bend's inside),
 *   the formula FreeCAD SheetMetal's unfolder uses (SheetMetalUnfolder.py: the neutral radius is the inner radius plus
 *   K × thickness; a DIN K-factor is halved first, SheetMetalKfactor.py `Simple_node.k_Factor`). Read, not copied (LGPL-2.1).
 *
 * The engine builds what `sheetSteps` gives it (engine.ts `SheetPiece`); the flat pattern's union is the engine's
 * (`flatPattern`), its DXF drawing-out.ts's `writeDxf` (D0187).
 */
import type { Sketch } from "./sketch.ts";
import { planeFrame, profileElements, profileOf, arcPoint } from "./sketch.ts";
import { chainOf } from "./path-chain.ts";
import { featureRefId, type BaseFlangeFeature, type EdgeFlangeFeature } from "./features.ts";
import type { Prim, RenderedDrawing, SheetLine } from "./drawing.ts";
import { writeDxf } from "./drawing-out.ts";

type V2 = [number, number];
type V3 = [number, number, number];

/** An edge of a 2D outline; `name` names the face the sheet's thickness makes along it (a ref's element). */
export type Edge2 =
  | { t: "line"; a: V2; b: V2; name?: string }
  /** From `a` through `m` to `b`. */
  | { t: "arc"; a: V2; m: V2; b: V2; name?: string }
  | { t: "circle"; c: V2; r: number; name?: string };

/** What the engine builds for a sheet feature (engine.ts BuildStep "sheet"). Names are ref elements: `ref-<feature>-side-<name>`. */
export type SheetPiece =
  /** A flat panel: `loop` in the frame (origin, x, y) on its front face, `thickness` along `n`; its faces `a` (front), `b` (back), each edge's `name`. */
  | { kind: "plate"; origin: V3; x: V3; y: V3; n: V3; thickness: number; loop: Edge2[]; a: string; b: string; trims?: SheetTrim[] }
  /**
   * A bend: the ring sector between radii `rIn` and `rOut` about the axis through `origin` along `axis`, `width` long,
   * from the radial direction `r0` turned `angle`° about `axis` (right hand). Faces: `in`, `out` (the round faces), `end0`
   * (at `origin`) and `end1`.
   */
  | { kind: "bend"; origin: V3; axis: V3; r0: V3; rIn: number; rOut: number; angle: number; width: number; names: { in: string; out: string; end0: string; end1: string } }
  /**
   * A relief: `loop` (as a plate's) from `from` to `to` along `n`, cut from the body; every face it leaves named `name`.
   * `before` (D0208): cut from the sheet as it was before this step's pieces join it (a bend set into the sheet).
   */
  | { kind: "cut"; origin: V3; x: V3; y: V3; n: V3; from: number; to: number; loop: Edge2[]; name: string; before?: boolean };

/** A prism cut from one plate alone (a mitre, D0209): `loop` in its frame, `from`..`to` along `n`; faces it leaves named `name`. */
export interface SheetTrim { origin: V3; x: V3; y: V3; n: V3; from: number; to: number; loop: Edge2[]; name: string }

/** One flat piece of the sheet (see the file's head). */
export interface SheetPanel {
  key: string;
  feature: string;
  origin: V3;
  x: V3;
  y: V3;
  n: V3;
  outer: Edge2[];
  holes: Edge2[][];
}

export interface SheetBend {
  feature: string;
  parent: string;
  child: string;
  /** The span along the parent's edge the bend takes, parent 2D, and the edge's outward direction there. */
  a: V2;
  b: V2;
  out: V2;
  angle: number;
  radius: number;
  up: boolean;
  kFactor: number;
  /** Where the bend is in 3D (its SheetPiece's axis): for unfolding cut-outs (D0207); `along`: the axis runs a→b. */
  geo: { origin: V3; axis: V3; r0: V3; width: number; along: boolean };
}

/** A sheet body as panels and bends (built feature by feature in body order). Plain data. */
export interface SheetModel {
  base: string;
  thickness: number;
  radius: number;
  kFactor: number;
  panels: SheetPanel[];
  bends: SheetBend[];
  /** Ref id of a thin face along a straight edge → the panel edge(s) it is (parent 2D, outward). */
  edges: Record<string, { panel: string; a: V2; b: V2 }[]>;
  /** Relief cuts, parent 2D. */
  reliefs: { panel: string; loop: Edge2[] }[];
  /** Features after the base that change the body but aren't in the sheet (holes, pockets…): read from the finished body (D0207). */
  outside: string[];
  /** The feature that moved, turned, scaled or mirrored the whole part (Niulang 0240): sheet features and cut-outs can't follow it. */
  moved?: string;
  /** The base flange's K-factor table (D0211): a bend without its own K takes the table's for its R / T. */
  kTable?: KFactorTable;
  /** Edge flanges' walls, for mitring a later one against them (D0209). */
  walls?: SheetWall[];
  /** The base flange's sheet metal technology and material (Niulang D0225), for the DFM check. */
  technology?: string;
  material?: string;
}

/**
 * A K-factor table (Niulang D0211), FreeCAD SheetMetal's lookup (SheetMetalKfactor.py `KFactorLookupTable`: a "Radius /
 * Thickness" column and a "K-factor (ANSI)" or "(DIN)" one; SheetMetalLookup.py `get_val_from_range`, read, not copied):
 * rows of [R / T, K]; a bend takes the first row (by R / T) whose R / T is at least its own, past the last row the last
 * row's. DIN K-factors are halved (FreeCAD's `Simple_node.k_Factor`).
 */
export interface KFactorTable {
  standard: "ansi" | "din";
  rows: [number, number][];
  name?: string;
  source?: string;
}

/** The K-factor a table gives a bend of inner radius R in sheet T (ANSI, DIN halved). */
export function kFactorFrom(t: KFactorTable, radius: number, thickness: number): number {
  if (!t.rows.length) throw new Error("the K-factor table has no rows");
  const rows = [...t.rows].sort((a, b) => a[0] - b[0]);
  const rt = radius / thickness;
  const k = (rows.find((r) => rt <= r[0]) ?? rows[rows.length - 1]!)[1];
  return t.standard === "din" ? k / 2 : k;
}

/** A bend's K-factor: its own, else the sheet's table's for its R / T, else the sheet's. */
const kFor = (m: Pick<SheetModel, "kFactor" | "kTable" | "thickness">, R: number, own?: number) => own ?? (m.kTable ? kFactorFrom(m.kTable, R, m.thickness) : m.kFactor);

// ── small vector helpers ──
const add3 = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sc3 = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit3 = (a: V3): V3 => sc3(a, 1 / Math.hypot(...a));
const neg3 = (a: V3): V3 => [-a[0], -a[1], -a[2]];
const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add2 = (a: V2, b: V2): V2 => [a[0] + b[0], a[1] + b[1]];
const sub2 = (a: V2, b: V2): V2 => [a[0] - b[0], a[1] - b[1]];
const sc2 = (a: V2, k: number): V2 => [a[0] * k, a[1] * k];
const len2 = (a: V2) => Math.hypot(a[0], a[1]);
const RAD = Math.PI / 180;

/** v turned `deg` about the unit axis `k` (right hand; Rodrigues). */
export function rotate3(v: V3, k: V3, deg: number): V3 {
  const c = Math.cos(deg * RAD), s = Math.sin(deg * RAD);
  const kv = cross3(k, v), kd = dot3(k, v);
  return [0, 1, 2].map((i) => v[i]! * c + kv[i]! * s + k[i]! * kd * (1 - c)) as V3;
}

/** The bend allowance (mm): the length of the neutral line through a bend, θ·(R + K·T). */
export function bendAllowance(angleDeg: number, radius: number, kFactor: number, thickness: number): number {
  return angleDeg * RAD * (radius + kFactor * thickness);
}

/** Outside setback: from the bend's start to the outside's virtual sharp, tan(θ/2)·(R + T). */
export const outsideSetback = (angleDeg: number, radius: number, thickness: number) => Math.tan((angleDeg * RAD) / 2) * (radius + thickness);

const panelAt = (p: Pick<SheetPanel, "origin" | "x" | "y" | "n">, q: V2, h = 0): V3 => add3(add3(add3(p.origin, sc3(p.x, q[0])), sc3(p.y, q[1])), sc3(p.n, h));
const dirAt = (p: Pick<SheetPanel, "x" | "y">, d: V2): V3 => add3(sc3(p.x, d[0]), sc3(p.y, d[1]));

/** An outline sampled as points (arcs and circles by 24 steps), for inside tests. */
function sampled(loop: readonly Edge2[]): V2[] {
  const out: V2[] = [];
  for (const e of loop) {
    if (e.t === "line") out.push(e.a);
    else if (e.t === "arc") {
      const c = circleThrough(e.a, e.m, e.b);
      const a0 = Math.atan2(e.a[1] - c.c[1], e.a[0] - c.c[0]);
      const sweep = arcSweep(e.a, e.m, e.b, c.c);
      for (let i = 0; i < 24; i++) out.push([c.c[0] + c.r * Math.cos(a0 + (sweep * i) / 24), c.c[1] + c.r * Math.sin(a0 + (sweep * i) / 24)]);
    } else for (let i = 0; i < 24; i++) out.push([e.c[0] + e.r * Math.cos((2 * Math.PI * i) / 24), e.c[1] + e.r * Math.sin((2 * Math.PI * i) / 24)]);
  }
  return out;
}

function circleThrough(a: V2, m: V2, b: V2): { c: V2; r: number } {
  const d = 2 * (a[0] * (m[1] - b[1]) + m[0] * (b[1] - a[1]) + b[0] * (a[1] - m[1]));
  const s = (p: V2) => p[0] * p[0] + p[1] * p[1];
  const c: V2 = [(s(a) * (m[1] - b[1]) + s(m) * (b[1] - a[1]) + s(b) * (a[1] - m[1])) / d, (s(a) * (b[0] - m[0]) + s(m) * (a[0] - b[0]) + s(b) * (m[0] - a[0])) / d];
  return { c, r: len2(sub2(a, c)) };
}

/** The signed sweep (radians) from a through m to b about c. */
function arcSweep(a: V2, m: V2, b: V2, c: V2): number {
  const ang = (p: V2) => Math.atan2(p[1] - c[1], p[0] - c[0]);
  const a0 = ang(a), am = ang(m), a1 = ang(b);
  const ccw = (x: number) => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const toM = ccw(am - a0), toB = ccw(a1 - a0);
  return toM < toB ? toB : toB - 2 * Math.PI;
}

function inside(pts: readonly V2[], p: V2): boolean {
  let r = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i]!, b = pts[j]!;
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) r = !r;
  }
  return r;
}

/** The outward direction (in the panel's plane) of a straight edge of its outline. */
function outwardOf(panel: SheetPanel, a: V2, b: V2): V2 {
  const u = sc2(sub2(b, a), 1 / len2(sub2(b, a)));
  const left: V2 = [-u[1], u[0]];
  const mid = sc2(add2(a, b), 0.5);
  const eps = Math.min(1e-3, len2(sub2(b, a)) / 100);
  return inside(sampled(panel.outer), add2(mid, sc2(left, eps))) ? [-left[0], -left[1]] : left;
}

interface AttachNames { a: string; b: string; root: string; tip: string; left: string; right: string; bendIn: string; bendOut: string }

/**
 * A child panel bent up from the span [g1, ℓ − g2] of a parent's straight edge a→b (Niulang D0185, "material outside"):
 * the bend's axis is along the edge, R from the inside face; the child is a rectangle `leg` long beyond the bend. Its
 * frame: x along the edge (a→b), y away from the bend, origin at the g1 end of its front face's first line.
 */
function attach(T: number, parent: SheetPanel, edge: { a: V2; b: V2 }, p: { angle: number; radius: number; up: boolean; leg: number; g1: number; g2: number; feature: string; key: string; names: AttachNames; out?: V2 }) {
  const { angle: th, radius: R, up } = p;
  const ell = len2(sub2(edge.b, edge.a));
  const u = sc2(sub2(edge.b, edge.a), 1 / ell);
  const out = p.out ?? outwardOf(parent, edge.a, edge.b);
  const w = ell - p.g1 - p.g2;
  if (!(w > 1e-6)) throw new Error(`the gaps (${p.g1} + ${p.g2} mm) leave nothing of the ${+ell.toFixed(3)} mm edge`);
  const u3 = unit3(dirAt(parent, u)), o3 = unit3(dirAt(parent, out)), N = parent.n;
  const sgn = up ? 1 : -1;
  const hAxis = up ? T + R : -R;
  const r0 = sc3(N, -sgn);
  const k = sc3(unit3(cross3(o3, N)), sgn);
  const rA = up ? R + T : R; // the front face's radius in the bend
  const s0 = add2(edge.a, sc2(u, p.g1));
  const axisAt = (s: number) => panelAt(parent, add2(edge.a, sc2(u, s)), hAxis);
  // The bend's width runs along +k: start at whichever end of the span that makes it cover [g1, ℓ − g2].
  const along = dot3(k, u3) > 0;
  const bend: SheetPiece = {
    kind: "bend", origin: axisAt(along ? p.g1 : ell - p.g2), axis: k, r0, rIn: R, rOut: R + T, angle: th, width: w,
    names: { in: p.names.bendIn, out: p.names.bendOut, end0: along ? p.names.left : p.names.right, end1: along ? p.names.right : p.names.left },
  };
  const d3 = rotate3(o3, k, th), n3 = rotate3(N, k, th);
  const origin = add3(axisAt(p.g1), sc3(rotate3(r0, k, th), rA));
  const child: SheetPanel = {
    key: p.key, feature: p.feature, origin, x: u3, y: d3, n: n3,
    outer: [
      { t: "line", a: [0, 0], b: [w, 0], name: p.names.root },
      { t: "line", a: [w, 0], b: [w, p.leg], name: p.names.right },
      { t: "line", a: [w, p.leg], b: [0, p.leg], name: p.names.tip },
      { t: "line", a: [0, p.leg], b: [0, 0], name: p.names.left },
    ],
    holes: [],
  };
  const plate: SheetPiece = { kind: "plate", origin, x: u3, y: d3, n: n3, thickness: T, loop: child.outer, a: p.names.a, b: p.names.b };
  const info: SheetBend = { feature: p.feature, parent: parent.key, child: p.key, a: s0, b: add2(s0, sc2(u, w)), out, angle: th, radius: R, up, kFactor: Number.NaN, geo: { origin: bend.origin, axis: k, r0, width: w, along } };
  return { child, pieces: [bend, plate], bend: info, u, out, ell };
}

/** A copy of a model (the walk keeps one per feature). */
const clone = (m: SheetModel): SheetModel => JSON.parse(JSON.stringify(m)) as SheetModel;

/** What a sheet feature gives the engine: a plate made as a pad (closed base), the pieces, or why it can't be built. */
export type SheetStep =
  | { pad: { sketch: Sketch; length: number; reversed: boolean } }
  | { pieces: SheetPiece[] };

/**
 * A base flange (Niulang D0185) from its sketch, solved: a closed profile is one panel (the engine pads it `thickness`,
 * its faces named start / end / side-<element> as a pad's); an open chain of lines is walls with bends at the corners.
 */
export function baseFlange(f: Pick<BaseFlangeFeature, "id" | "thickness" | "kFactor" | "length" | "midplane" | "reversed" | "flip"> & { radius: number; kFactorTable?: KFactorTable | undefined; technology?: string | undefined; material?: string | undefined }, sk: Sketch): { model: SheetModel; step: SheetStep } {
  const T = f.thickness, R = f.radius;
  if (!(T > 0)) throw new Error("the sheet's thickness must be greater than zero");
  if (!(R >= 0)) throw new Error("the bend radius can't be negative");
  if (!(f.kFactor >= 0 && f.kFactor <= 1)) throw new Error("the K-factor is between 0 and 1 (ANSI: 0.3–0.5 for most sheet)");
  const els = profileElements(sk);
  if (!els.length) throw new Error("the sketch has no lines");
  const fr = planeFrame(sk.plane);
  if (f.kFactorTable) {
    if (!f.kFactorTable.rows.length) throw new Error("the K-factor table has no rows");
    for (const [rt, k] of f.kFactorTable.rows) if (!(rt >= 0) || !(k >= 0 && k <= (f.kFactorTable.standard === "din" ? 2 : 1))) throw new Error(`a K-factor table row [${rt}, ${k}] is out of range (R / T ≥ 0; K 0–1 ANSI, 0–2 DIN)`);
  }
  const model: SheetModel = { base: f.id, thickness: T, radius: R, kFactor: f.kFactor, panels: [], bends: [], edges: {}, reliefs: [], outside: [], ...(f.kFactorTable ? { kTable: f.kFactorTable } : {}), ...(f.technology ? { technology: f.technology } : {}), ...(f.material ? { material: f.material } : {}) };
  let closed = true;
  try { closed = profileOf(sk).regions.length > 0; } catch { closed = false; }
  if (closed) {
    // A plate: the sketch's frame, its front face on the sketch plane, thickness along the normal (or against it).
    const prof = profileOf(sk);
    if (prof.regions.length > 1) throw new Error("a base flange is one plate: the sketch has separate regions");
    const region = prof.regions[0]!;
    const byId = new Map(els.map((e) => [e.id, e] as const));
    const loopOf = (steps: { element: string; reversed: boolean }[]): Edge2[] => steps.map(({ element, reversed }) => {
      const e = byId.get(element)!;
      const ab = (a: V2, b: V2): [V2, V2] => (reversed ? [b, a] : [a, b]);
      if (e.type === "line") { const [a, b] = ab(e.from as V2, e.to as V2); return { t: "line", a, b, name: e.id }; }
      if (e.type === "arc") { const [a, b] = ab(e.from as V2, e.to as V2); return { t: "arc", a, m: arcPoint(e, 0.5) as V2, b, name: e.id }; }
      if (e.type === "circle") return { t: "circle", c: e.center as V2, r: e.radius, name: e.id };
      throw new Error(`a base flange's outline takes lines, arcs and circles for now (${e.id} is a ${e.type})`);
    });
    const n = f.flip ? neg3(fr.n as V3) : (fr.n as V3);
    // A flipped plate: its front face is still on the sketch plane, so the frame's y turns over to keep it right-handed.
    const panel: SheetPanel = { key: f.id, feature: f.id, origin: fr.origin as V3, x: fr.x as V3, y: fr.y as V3, n, outer: loopOf(region.outer.steps), holes: region.holes.map((h) => loopOf(h.steps)) };
    model.panels.push(panel);
    for (const e of panel.outer) if (e.t === "line") model.edges[featureRefId(f.id, "side", e.name)] = [{ panel: panel.key, a: e.a, b: e.b }];
    return { model, step: { pad: { sketch: sk, length: T, reversed: f.flip } } };
  }
  // An open chain of lines: one wall per line, a bend at each corner.
  if (els.some((e) => e.type !== "line")) throw new Error("an open base flange is lines only, the bends are made at their corners (draw arcs as corners: the bend radius rounds them)");
  const chain = chainOf(els);
  const lines = chain.map(({ element: e, reversed }) => {
    if (e.type !== "line") throw new Error("lines only");
    const [a, b] = reversed ? [e.to as V2, e.from as V2] : [e.from as V2, e.to as V2];
    return { id: e.id, a, b, t: sc2(sub2(b, a), 1 / len2(sub2(b, a))), len: len2(sub2(b, a)) };
  });
  const L = f.length;
  if (!(L > 0)) throw new Error("the walls' length out of the sketch must be greater than zero");
  const to3 = (q: V2): V3 => add3(add3(fr.origin as V3, sc3(fr.x as V3, q[0])), sc3(fr.y as V3, q[1]));
  const d2 = (v: V2): V3 => add3(sc3(fr.x as V3, v[0]), sc3(fr.y as V3, v[1]));
  const Y = f.reversed ? neg3(fr.n as V3) : (fr.n as V3);
  const first = lines[0]!;
  const X = unit3(d2(first.t));
  const n1 = f.flip ? neg3(cross3(X, Y)) : cross3(X, Y);
  // Each corner: its angle, which way it turns (towards the wall's back face: up), its setback on the front face.
  const corners: { angle: number; up: boolean; sb: number }[] = [];
  let nPrev = n1, tPrev = X;
  for (let i = 1; i < lines.length; i++) {
    const t = unit3(d2(lines[i]!.t));
    const c = Math.max(-1, Math.min(1, dot3(tPrev, t)));
    const angle = Math.acos(c) / RAD;
    if (angle < 0.01) throw new Error(`lines ${lines[i - 1]!.id} and ${lines[i]!.id} are in line: join them into one line`);
    if (angle > 179) throw new Error(`lines ${lines[i - 1]!.id} and ${lines[i]!.id} fold back on themselves (a bend under 179° is made)`);
    const up = dot3(t, nPrev) > 0;
    const rA = up ? R + T : R;
    corners.push({ angle, up, sb: Math.tan((angle * RAD) / 2) * rA });
    nPrev = rotate3(nPrev, sc3(unit3(cross3(tPrev, nPrev)), up ? 1 : -1), angle);
    tPrev = t;
  }
  const y0 = f.midplane ? -L / 2 : 0;
  const capName = (alongY: boolean, low: boolean) => (alongY === low ? "cap0" : "cap1");
  // The first wall: x along its line, y out of the sketch.
  const len0 = first.len - (corners[0]?.sb ?? 0);
  if (!(len0 > 1e-6)) throw new Error(`line ${first.id} is too short for its bend (it needs more than ${+(corners[0]!.sb).toFixed(3)} mm)`);
  const origin = add3(to3(first.a), sc3(Y, y0));
  const p0: SheetPanel = {
    key: `${f.id}:${first.id}`, feature: f.id, origin, x: X, y: Y, n: n1,
    outer: [
      { t: "line", a: [0, 0], b: [len0, 0], name: "cap0" },
      { t: "line", a: [len0, 0], b: [len0, L], name: lines.length > 1 ? `${first.id}-end` : "free1" },
      { t: "line", a: [len0, L], b: [0, L], name: "cap1" },
      { t: "line", a: [0, L], b: [0, 0], name: "free0" },
    ],
    holes: [],
  };
  model.panels.push(p0);
  const pieces: SheetPiece[] = [{ kind: "plate", origin, x: X, y: Y, n: n1, thickness: T, loop: p0.outer, a: `${first.id}-a`, b: `${first.id}-b` }];
  let parent = p0;
  let edge = { a: [len0, 0] as V2, b: [len0, L] as V2 };
  for (let i = 1; i < lines.length; i++) {
    const ln = lines[i]!, c = corners[i - 1]!;
    const leg = ln.len - c.sb - (corners[i]?.sb ?? 0);
    if (!(leg > 1e-6)) throw new Error(`line ${ln.id} is too short for its bends (it needs more than ${+(c.sb + (corners[i]?.sb ?? 0)).toFixed(3)} mm)`);
    // The edge runs along ±Y; which of the child's ends is cap0 (at the sketch's side) follows from that.
    const eu = unit3(dirAt(parent, sub2(edge.b, edge.a)));
    const alongY = dot3(eu, Y) > 0;
    const last = i === lines.length - 1;
    const a = attach(T, parent, edge, {
      angle: c.angle, radius: R, up: c.up, leg, g1: 0, g2: 0, feature: f.id, key: `${f.id}:${ln.id}`,
      names: { a: `${ln.id}-a`, b: `${ln.id}-b`, root: `${ln.id}-root`, tip: last ? "free1" : `${ln.id}-end`, left: capName(alongY, true), right: capName(alongY, false), bendIn: `bend${i}-in`, bendOut: `bend${i}-out` },
    });
    pieces.push(...a.pieces);
    model.panels.push(a.child);
    model.bends.push({ ...a.bend, kFactor: kFor(model, R) });
    parent = a.child;
    edge = { a: [0, leg], b: [L, leg] }; // its far edge, along +x as the one it hangs from
  }
  // Flanges go on the two free ends (one panel each); the caps run across bends, which needs mitred corners (later).
  for (const p of model.panels) for (const e of p.outer) if (e.t === "line" && (e.name === "free0" || e.name === "free1")) model.edges[featureRefId(f.id, "side", e.name)] = [{ panel: p.key, a: e.a, b: e.b }];
  for (const p of model.panels) for (const e of p.outer) {
    if (e.t !== "line" || !e.name?.startsWith("cap")) continue;
    (model.edges[featureRefId(f.id, "side", e.name)] ??= []).push({ panel: p.key, a: e.a, b: e.b });
  }
  return { model, step: { pieces } };
}

/**
 * Where a bend sits against its edge (Niulang D0208), FreeCAD SheetMetal's BendType (SheetMetalCmd.py `smBend`: Material
 * Outside offset 0, Material Inside −(T + R), Thickness Outside −R, Offset as given; read, not copied): how far the
 * bend's start moves out from the edge (negative: into the sheet, which is cut back to it).
 */
export type BendType = "outside" | "inside" | "thickness-outside" | "offset";
export function bendOffset(type: BendType, T: number, R: number, offset = 0): number {
  return type === "inside" ? -(T + R) : type === "thickness-outside" ? -R : type === "offset" ? offset : 0;
}

/** A wall that may be mitred with a later one (D0209): where it hangs and which panel it is. */
export interface SheetWall {
  feature: string;
  parent: string;
  /** The parent's edge (before any offset), parent 2D, and the gaps at its ends. */
  a: V2;
  b: V2;
  g1: number;
  g2: number;
  child: string;
  up: boolean;
  mitre: boolean;
  /** Where its bend sits (D0208): negative when set into the sheet. */
  offset: number;
}

type EdgeFlangeIn = Pick<EdgeFlangeFeature, "id" | "edge" | "length" | "lengthSpec" | "angle" | "radius" | "up" | "gap1" | "gap2" | "relief" | "reliefWidth" | "reliefDepth" | "kFactor"> & { bendType?: BendType; offset?: number | undefined; mitre?: boolean; mitreGap?: number | undefined };

const near2 = (a: V2, b: V2) => len2(sub2(a, b)) < 1e-6;

/** Replace a panel's straight edge a→b by itself with the span [s0, s1] moved `o` along `out` (D0208). */
function spliceEdge(panel: SheetPanel, edge: { a: V2; b: V2 }, s0: number, s1: number, o: number, out: V2) {
  const i = panel.outer.findIndex((x) => x.t === "line" && near2(x.a, edge.a) && near2(x.b, edge.b));
  if (i < 0) throw new Error("the edge isn't on its panel's outline any more");
  const e = panel.outer[i]!;
  const u = sc2(sub2(edge.b, edge.a), 1 / len2(sub2(edge.b, edge.a)));
  const P = (s: number, h: number): V2 => add2(add2(edge.a, sc2(u, s)), sc2(out, h));
  const pts: V2[] = [edge.a, P(s0, 0), P(s0, o), P(s1, o), P(s1, 0), edge.b];
  const segs: Edge2[] = [];
  for (let k = 1; k < pts.length; k++) if (!near2(pts[k - 1]!, pts[k]!)) segs.push({ t: "line", a: pts[k - 1]!, b: pts[k]!, ...(e.name ? { name: e.name } : {}) });
  panel.outer.splice(i, 1, ...segs);
  panel.outer = cleanLoop(panel.outer);
}

/** A loop with lines in line with the one before merged (a cut at a corner otherwise leaves a line doubling back). */
function cleanLoop(loop: Edge2[]): Edge2[] {
  const out = loop.slice();
  const inLine = (p: Edge2, q: Edge2) => {
    if (p.t !== "line" || q.t !== "line") return false;
    const d1 = sub2(p.b, p.a), d2 = sub2(q.b, q.a);
    return Math.abs(d1[0] * d2[1] - d1[1] * d2[0]) < 1e-9 * Math.max(1, len2(d1) * len2(d2));
  };
  for (let changed = true; changed && out.length > 2;) {
    changed = false;
    for (let i = 0; i < out.length && out.length > 2; i++) {
      const p = out[i]!, q = out[(i + 1) % out.length]!;
      if (!inLine(p, q)) continue;
      const pl = p as Extract<Edge2, { t: "line" }>, ql = q as Extract<Edge2, { t: "line" }>;
      const j = (i + 1) % out.length;
      // Keep the name of the longer piece (the edge that is mostly still there).
      const name = len2(sub2(pl.b, pl.a)) >= len2(sub2(ql.b, ql.a)) ? pl.name : ql.name;
      const merged: Edge2 = { t: "line", a: pl.a, b: ql.b, ...(name ? { name } : {}) };
      if (j > i) out.splice(i, 2, ...(near2(pl.a, ql.b) ? [] : [merged]));
      else { out.splice(i, 1, ...(near2(pl.a, ql.b) ? [] : [merged])); out.splice(0, 1); }
      changed = true;
      break;
    }
  }
  return out;
}

/** After a panel's outline changed: each edge ref on it follows its line (shortened by a cut), or goes if it's gone. */
function resyncEdges(m: SheetModel, panel: SheetPanel) {
  for (const [ref, list] of Object.entries(m.edges)) {
    if (list.length !== 1 || list[0]!.panel !== panel.key) continue;
    const old = list[0]!;
    const d = sub2(old.b, old.a), L = len2(d);
    const u = sc2(d, 1 / L);
    const on = (p: V2) => Math.abs(u[0] * (p[1] - old.a[1]) - u[1] * (p[0] - old.a[0])) < 1e-6;
    const line = panel.outer.find((x): x is Extract<Edge2, { t: "line" }> => x.t === "line" && on(x.a) && on(x.b) && (x.b[0] - x.a[0]) * u[0] + (x.b[1] - x.a[1]) * u[1] > 0);
    if (line) m.edges[ref] = [{ panel: panel.key, a: line.a, b: line.b }];
    else delete m.edges[ref];
  }
}

/** An edge flange (Niulang D0185, D0208, D0209) on a model: its pieces (bend, wall, reliefs, trims) and the model after it. */
export function edgeFlange(m0: SheetModel, f: EdgeFlangeIn, opts: { maxAngle?: number; names?: AttachNames } = {}): { model: SheetModel; pieces: SheetPiece[] } {
  const m = clone(m0);
  const T = m.thickness;
  const R = f.radius ?? m.radius;
  const th = f.angle;
  const maxA = opts.maxAngle ?? 180;
  if (!(th > 0 && (maxA > 180 ? th <= 180 : th < 180))) throw new Error("a flange's angle is between 0° and 180° (90° stands straight up; a hem folds back 180°)");
  if (!(R >= 0)) throw new Error("the bend radius can't be negative");
  const K = kFor(m, R, f.kFactor);
  if (!(K >= 0 && K <= 1)) throw new Error("the K-factor is between 0 and 1");
  if (!(f.gap1 >= 0 && f.gap2 >= 0)) throw new Error("gaps can't be negative");
  const at = m.edges[f.edge];
  if (!at?.length) throw new Error(`${f.edge} isn't a straight edge of the sheet (pick the thin face along a straight edge: a plate's side, a free end, a flange's tip or side)`);
  if (at.length > 1) throw new Error(`${f.edge} runs across a bend: flange the straight edge of one panel (a free end, a plate's side, a flange's tip or side)`);
  const e = at[0]!;
  const parent = m.panels.find((p) => p.key === e.panel)!;
  const sb = f.lengthSpec === "outer" ? outsideSetback(th, R, T) : f.lengthSpec === "inner" ? Math.tan((th * RAD) / 2) * R : 0;
  const leg = f.length - sb;
  if (!(leg > 1e-6)) throw new Error(`a ${f.length} mm flange (${f.lengthSpec === "leg" ? "its straight part" : `to the ${f.lengthSpec === "outer" ? "outside" : "inside"} corner`}) is too short for a ${R} mm bend: it needs more than ${+sb.toFixed(3)} mm`);
  // Bend type (D0208): the bend's start moved out (or into the sheet) by o; the edge's span moves with it.
  const o = bendOffset(f.bendType ?? "outside", T, R, f.offset ?? 0);
  const out = outwardOf(parent, e.a, e.b);
  const ell = len2(sub2(e.b, e.a));
  const g1 = f.gap1, g2 = f.gap2;
  const pieces: SheetPiece[] = [];
  if (Math.abs(o) > 1e-9) {
    if (!(ell - g1 - g2 > 1e-6)) throw new Error(`the gaps (${g1} + ${g2} mm) leave nothing of the ${+ell.toFixed(3)} mm edge`);
    const u = sc2(sub2(e.b, e.a), 1 / ell);
    const P = (s: number, h: number): V2 => add2(add2(e.a, sc2(u, s)), sc2(out, h));
    if (o > 0) {
      // The sheet carried on out to where the bend starts.
      const loop: Edge2[] = [{ t: "line", a: P(g1, 0), b: P(ell - g2, 0) }, { t: "line", a: P(ell - g2, 0), b: P(ell - g2, o), name: "ext-side" }, { t: "line", a: P(ell - g2, o), b: P(g1, o), name: "ext-side" }, { t: "line", a: P(g1, o), b: P(g1, 0), name: "ext-side" }];
      pieces.push({ kind: "plate", origin: parent.origin, x: parent.x, y: parent.y, n: parent.n, thickness: T, loop, a: "ext-a", b: "ext-b" });
    } else {
      // The sheet cut back to where the bend starts, before the bend joins it.
      const over = 1;
      const loop: Edge2[] = [{ t: "line", a: P(g1, over), b: P(g1, o) }, { t: "line", a: P(g1, o), b: P(ell - g2, o) }, { t: "line", a: P(ell - g2, o), b: P(ell - g2, over) }, { t: "line", a: P(ell - g2, over), b: P(g1, over) }];
      pieces.push({ kind: "cut", origin: parent.origin, x: parent.x, y: parent.y, n: parent.n, from: -0.5, to: T + 0.5, loop, name: "trim", before: true });
    }
    // The edge's neighbours follow the cut (resyncEdges): a flange later put on one hangs from what is left of it, so
    // two set-in flanges at a corner don't overlap (the corner is left open, T wide).
    spliceEdge(parent, e, g1, ell - g2, o, out);
    resyncEdges(m, parent);
  }
  const moved = { a: add2(e.a, sc2(out, o)), b: add2(e.b, sc2(out, o)) };
  const a = attach(T, parent, moved, {
    angle: th, radius: R, up: f.up, leg, g1, g2, feature: f.id, key: f.id, out,
    names: opts.names ?? { a: "a", b: "b", root: "root", tip: "tip", left: "left", right: "right", bendIn: "bend-in", bendOut: "bend-out" },
  });
  const plate = a.pieces[1] as Extract<SheetPiece, { kind: "plate" }>;
  pieces.push(...a.pieces);
  m.panels.push(a.child);
  m.bends.push({ ...a.bend, kFactor: K });
  // The edge is used: the flange's own edges can take flanges.
  delete m.edges[f.edge];
  const nm = opts.names ?? { root: "root" };
  for (const x of a.child.outer) if (x.t === "line" && x.name && x.name !== nm.root) m.edges[featureRefId(f.id, "side", x.name)] = [{ panel: a.child.key, a: x.a, b: x.b }];
  // Reliefs where the flange stops short of the edge's ends (FreeCAD SheetMetal smMakeReliefFace: along the edge reliefw
  // wide, reliefd deep from the bend edge). Here beside the bend, outside the flange's span (FITTED, D0185); with the
  // bend set into the sheet (D0208) measured from where the bend starts.
  if (f.relief !== "none") {
    const rw = f.reliefWidth ?? T, rd = (f.reliefDepth ?? R + T) + Math.max(0, -o);
    if (!(rw > 0 && rd > 0)) throw new Error("a relief's width and depth must be greater than zero");
    if (f.relief === "round" && rd < rw / 2) throw new Error("a round relief is at least half its width deep");
    const u = a.u, inn = sc2(out, -1);
    const P = (sAt: number, h: number): V2 => add2(add2(e.a, sc2(u, sAt)), sc2(inn, h));
    const slot = (s0: number, s1: number): Edge2[] => {
      const over = 1; // past the edge, where there is no sheet, so the cut is clean
      if (f.relief === "rect") return [{ t: "line", a: P(s0, -over), b: P(s0, rd) }, { t: "line", a: P(s0, rd), b: P(s1, rd) }, { t: "line", a: P(s1, rd), b: P(s1, -over) }, { t: "line", a: P(s1, -over), b: P(s0, -over) }];
      const r = (s1 - s0) / 2, hs = rd - r;
      return [{ t: "line", a: P(s0, -over), b: P(s0, hs) }, { t: "arc", a: P(s0, hs), m: P(s0 + r, rd), b: P(s1, hs) }, { t: "line", a: P(s1, hs), b: P(s1, -over) }, { t: "line", a: P(s1, -over), b: P(s0, -over) }];
    };
    const spans: [number, number][] = [];
    if (g1 > 1e-6) spans.push([Math.max(0, g1 - rw), g1]);
    if (g2 > 1e-6) spans.push([ell - g2, Math.min(ell, ell - g2 + rw)]);
    for (const [s0, s1] of spans) {
      if (f.relief === "round" && s1 - s0 < rw - 1e-9) continue; // a round relief cut short by the edge's end: none
      const loop = slot(s0, s1);
      m.reliefs.push({ panel: parent.key, loop });
      pieces.push({ kind: "cut", origin: parent.origin, x: parent.x, y: parent.y, n: parent.n, from: -0.5, to: T + 0.5, loop, name: "relief" });
    }
  }
  // Mitred corners (D0209): where this wall and an earlier one on the same panel meet at a corner of it (no gap at that
  // end, both bent the same way), both are carried on and cut along the plane halfway between them, `mitreGap` apart.
  const wall: SheetWall = { feature: f.id, parent: parent.key, a: e.a, b: e.b, g1, g2, child: a.child.key, up: f.up, mitre: f.mitre ?? false, offset: o };
  if (wall.mitre) {
    for (const end of [0, 1] as const) {
      if ((end === 0 ? g1 : g2) > 1e-9) continue;
      const corner = end === 0 ? e.a : e.b;
      // Only walls whose bends start at or beyond the edge: set-in ones stand over the corner's sheet (FITTED, D0209).
      if (o < -1e-9) continue;
      const other = (m.walls ?? []).find((w) => w.parent === parent.key && w.mitre && w.offset >= -1e-9 && w.up === f.up && ((near2(w.a, corner) && w.g1 <= 1e-9) || (near2(w.b, corner) && w.g2 <= 1e-9)));
      if (!other) continue;
      const otherEnd = near2(other.a, corner) && other.g1 <= 1e-9 ? 0 : 1;
      mitre(m, pieces, { panel: a.child, end, plate }, { panel: m.panels.find((p) => p.key === other.child)!, end: otherEnd, feature: other.feature }, f.mitreGap ?? 0.2, f.id);
    }
  }
  (m.walls ??= []).push(wall);
  return { model: m, pieces };
}

/**
 * Mitre two walls at a corner (D0209): the plane halfway between them passes through the line where their front faces'
 * planes meet and the line where their back faces' meet. Each wall is carried on past the corner and cut back to `gap / 2`
 * short of that plane (FreeCAD SheetMetal's auto-mitre, SheetMetalCmd.py `smBend` automiter with minGap 0.2: read, not
 * copied; there the walls are extended up to maxExtendDist and cut on the bisector). The bends stay as they are: the
 * corner under the walls is left open (a corner relief). The new wall's plate gets its trim; the earlier wall gets a piece
 * carried on from its end, trimmed, named under the new feature ("corner"). The model's outlines become the walls' outlines
 * on their mid-planes, so the flat pattern has the mitre.
 */
function mitre(m: SheetModel, pieces: SheetPiece[], mine: { panel: SheetPanel; end: 0 | 1; plate: Extract<SheetPiece, { kind: "plate" }> }, theirs: { panel: SheetPanel; end: 0 | 1; feature: string }, gap: number, feature: string) {
  const T = m.thickness;
  const W1 = mine.panel, W2 = theirs.panel;
  const dir = cross3(W1.n, W2.n);
  if (Math.hypot(...dir) < 1e-6) return; // parallel walls never meet
  const D = unit3(dir);
  // A point on the line where two planes (point p, normal n) meet, nearest the origin of D's coordinate.
  const meet = (p1: V3, n1: V3, p2: V3, n2: V3): V3 => {
    const d1 = dot3(n1, p1), d2 = dot3(n2, p2);
    const c = dot3(n1, n2);
    const det = 1 - c * c;
    const k1 = (d1 - d2 * c) / det, k2 = (d2 - d1 * c) / det;
    return add3(sc3(n1, k1), sc3(n2, k2));
  };
  const pf = meet(W1.origin, W1.n, W2.origin, W2.n);
  const pb = meet(add3(W1.origin, sc3(W1.n, T)), W1.n, add3(W2.origin, sc3(W2.n, T)), W2.n);
  let M = unit3(cross3(D, sub3(pb, pf)));
  // Pointing from my wall to theirs.
  const mid2 = panelAt(W2, sampled(W2.outer).reduce((s, q) => add2(s, sc2(q, 1 / W2.outer.length)), [0, 0] as V2), T / 2);
  if (dot3(M, sub3(mid2, pf)) < 0) M = neg3(M);
  const size = 4 * Math.max(...[W1, W2].flatMap((w) => sampled(w.outer).map((q) => len2(q)))) + 100;
  /** The half-space beyond `c` along `n` (from the plane dot(n, p − pf) = c), as a trim prism. */
  const half = (n: V3, c: number, name: string): SheetTrim => {
    const x = D, y = cross3(n, x);
    const origin = add3(pf, sc3(n, c));
    return { origin, x, y, n, from: 0, to: size, loop: [{ t: "line", a: [-size, -size], b: [size, -size] }, { t: "line", a: [size, -size], b: [size, size] }, { t: "line", a: [size, size], b: [-size, size] }, { t: "line", a: [-size, size], b: [-size, -size] }], name };
  };
  /**
   * A wall carried on at its `end` and cut on its side of the plane dot(M·s, p − pf) = −gap/2 (s = 1 for mine, −1 for
   * theirs): the carried-on rectangle (to give the engine) and the outline on its mid-plane (for the model).
   */
  const carry = (w: SheetPanel, end: 0 | 1, s: 1 | -1) => {
    const xs = w.outer.flatMap((q) => (q.t === "line" ? [q.a[0], q.b[0]] : [])), ys = w.outer.flatMap((q) => (q.t === "line" ? [q.a[1], q.b[1]] : []));
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const n = sc3(M, s);
    const c = -gap / 2;
    // x on the mid-plane where the cut plane crosses, at height y.
    const xAt = (y: number) => {
      const X = dot3(n, w.x);
      if (Math.abs(X) < 1e-9) return Number.NaN;
      return (c - dot3(n, sub3(panelAt(w, [0, y], T / 2), pf))) / X;
    };
    const xa = xAt(y0), xb = xAt(y1);
    if (!Number.isFinite(xa) || !Number.isFinite(xb)) return undefined;
    // Only when the cut is past the wall's end (the walls would meet, not run into each other).
    const past = (x: number) => (end === 1 ? x > x1 - 1e-9 : x < x0 + 1e-9);
    if (!past(xa) || !past(xb)) return undefined;
    const reach = end === 1 ? Math.max(xa, xb) + T * 4 + 1 : Math.min(xa, xb) - T * 4 - 1;
    const ext: Edge2[] = end === 1
      ? [{ t: "line", a: [x1, y0], b: [reach, y0] }, { t: "line", a: [reach, y0], b: [reach, y1] }, { t: "line", a: [reach, y1], b: [x1, y1] }, { t: "line", a: [x1, y1], b: [x1, y0] }]
      : [{ t: "line", a: [reach, y0], b: [x0, y0] }, { t: "line", a: [x0, y0], b: [x0, y1] }, { t: "line", a: [x0, y1], b: [reach, y1] }, { t: "line", a: [reach, y1], b: [reach, y0] }];
    const sideName = end === 1 ? "right" : "left";
    // The outline with only this end's side moved onto the cut (b22-review-sheet: rebuilding it as a rectangle lost a
    // mitre made earlier at the other end, so a wall mitred at both ends had one square end in the flat pattern).
    const outline: Edge2[] = w.outer.map((q) => ({ ...q }));
    const sideAt = (q: Edge2) => (q.t === "line" && Math.abs(q.a[1] - q.b[1]) > 1e-9 ? ((q.a[0] + q.b[0]) / 2) * (end === 1 ? 1 : -1) : -Infinity);
    const i = outline.reduce((best, q, k) => (sideAt(q) > sideAt(outline[best]!) ? k : best), 0);
    const side = outline[i]!;
    if (side.t !== "line") return undefined;
    const lo: V2 = [xa, y0], hi: V2 = [xb, y1];
    const [A, B] = side.a[1] < side.b[1] ? [lo, hi] : [hi, lo];
    outline[i] = { t: "line", a: A, b: B, name: "mitre" };
    const prev = outline[(i + outline.length - 1) % outline.length]!, next = outline[(i + 1) % outline.length]!;
    if (prev.t === "line") prev.b = A;
    if (next.t === "line") next.a = B;
    return { ext, outline, trim: half(n, c, "mitre"), sideName, x0, x1 };
  };
  const c1 = carry(W1, mine.end === 0 ? 0 : 1, 1);
  const c2 = carry(W2, theirs.end === 0 ? 0 : 1, -1);
  if (!c1 || !c2) return; // the walls lean into each other: no mitre (said nowhere yet: FITTED)
  // Mine: the plate itself carried on and cut.
  // From the plate as it is (b22-review-sheet: a wall mitred at its other end before is already carried on there; from
  // its outline it was cut back to the first mitre's mid-plane line, losing the sliver past it).
  const merged = (w: SheetPanel, c: NonNullable<typeof c1>): Edge2[] => {
    const lines = mine.plate.loop.flatMap((q) => (q.t === "line" ? [q.a, q.b] : []));
    const xs = [c.x0, c.x1, ...lines.map((q) => q[0]), ...c.ext.flatMap((q) => (q.t === "line" ? [q.a[0], q.b[0]] : []))];
    const ys = [...w.outer.flatMap((q) => (q.t === "line" ? [q.a[1], q.b[1]] : [])), ...lines.map((q) => q[1])];
    const X0 = Math.min(...xs), X1 = Math.max(...xs), Y0 = Math.min(...ys), Y1 = Math.max(...ys);
    const nameAt = (k: string) => w.outer.find((q) => q.name === k)?.name ?? k;
    return [{ t: "line", a: [X0, Y0], b: [X1, Y0], name: nameAt("root") }, { t: "line", a: [X1, Y0], b: [X1, Y1], name: nameAt("right") }, { t: "line", a: [X1, Y1], b: [X0, Y1], name: nameAt("tip") }, { t: "line", a: [X0, Y1], b: [X0, Y0], name: nameAt("left") }];
  };
  mine.plate.loop = merged(W1, c1);
  (mine.plate.trims ??= []).push(c1.trim);
  // Theirs: a piece carried on from its end, cut, named under this feature.
  pieces.push({ kind: "plate", origin: W2.origin, x: W2.x, y: W2.y, n: W2.n, thickness: T, loop: c2.ext.map((q) => ({ ...q, name: "corner" })), a: "corner", b: "corner", trims: [{ ...c2.trim, name: "corner" }] });
  // The model: both outlines on their mid-planes; the mitred ends take no flanges.
  W1.outer = c1.outline;
  W2.outer = c2.outline;
  delete m.edges[featureRefId(W1.feature, "side", c1.sideName)];
  delete m.edges[featureRefId(theirs.feature, "side", c2.sideName)];
  for (const [w, f] of [[W1, feature], [W2, theirs.feature]] as const) for (const q of w.outer) if (q.t === "line" && q.name && m.edges[featureRefId(f, "side", q.name)]) m.edges[featureRefId(f, "side", q.name)] = [{ panel: w.key, a: q.a, b: q.b }];
}

/**
 * A hem (Niulang D0210): the edge folded back 180° onto the sheet, FreeCAD SheetMetal's Hem (SheetMetalHem.py
 * `generateOpenHem`: Flat is a 0 mm bend radius, Open a radius of half the opening; with Include Bend the width is
 * measured to the bend's outside, R + T more than the straight part; width 10, opening 1 by default; read, not copied).
 */
export function hem(m0: SheetModel, f: { id: string; edge: string; hemType: "flat" | "open"; width: number; opening: number; includeBend: boolean; up: boolean; gap1: number; gap2: number; relief: "rect" | "round" | "none"; reliefWidth?: number | undefined; reliefDepth?: number | undefined; kFactor?: number | undefined; bendType?: BendType; offset?: number | undefined }) {
  const T = m0.thickness;
  if (f.hemType === "open" && !(f.opening > 0)) throw new Error("an open hem's opening must be greater than zero (a flat hem has none)");
  const R = f.hemType === "flat" ? 0 : f.opening / 2;
  const leg = f.includeBend ? f.width - (R + T) : f.width;
  if (!(leg > 1e-6)) throw new Error(`a ${f.width} mm hem is too narrow: ${f.includeBend ? `with its bend it must be wider than R + T = ${+(R + T).toFixed(3)} mm` : "its width must be greater than zero"}`);
  return edgeFlange(m0, { id: f.id, edge: f.edge, length: leg, lengthSpec: "leg", angle: 180, radius: R, up: f.up, gap1: f.gap1, gap2: f.gap2, relief: f.relief, reliefWidth: f.reliefWidth, reliefDepth: f.reliefDepth, kFactor: f.kFactor, ...(f.bendType ? { bendType: f.bendType } : {}), offset: f.offset }, { maxAngle: 181 });
}

/**
 * A jog (Niulang D0210): the sheet stepped `offset` (face to face, along the sheet's normal) by two opposite bends of
 * `angle`, the far part `length` long (its straight part). Not in FreeCAD SheetMetal (its Make Wall twice is the same
 * shape); the step between the bends is worked out from the bends: rise(m) = rise(0) + m·sin θ.
 */
export function jog(m0: SheetModel, f: { id: string; edge: string; offset: number; length: number; angle: number; radius?: number | undefined; up: boolean; gap1: number; gap2: number; relief: "rect" | "round" | "none"; reliefWidth?: number | undefined; reliefDepth?: number | undefined; kFactor?: number | undefined }) {
  const T = m0.thickness;
  const R = f.radius ?? m0.radius;
  const th = f.angle;
  if (!(th > 0 && th < 180)) throw new Error("a jog's angle is between 0° and 180° (90° steps straight up)");
  if (!(f.offset > 0)) throw new Error("a jog's offset must be greater than zero");
  if (!(f.length > 1e-6)) throw new Error("the jogged part's length must be greater than zero");
  const at = m0.edges[f.edge]?.[0];
  const N = at ? m0.panels.find((p) => p.key === at.panel)?.n : undefined;
  const origin = at ? m0.panels.find((p) => p.key === at.panel)?.origin : undefined;
  const first = (mid: number) => edgeFlange(m0, { id: f.id, edge: f.edge, length: mid, lengthSpec: "leg", angle: th, radius: R, up: f.up, gap1: f.gap1, gap2: f.gap2, relief: f.relief, reliefWidth: f.reliefWidth, reliefDepth: f.reliefDepth, kFactor: f.kFactor },
    { names: { a: "step-a", b: "step-b", root: "root", tip: "step-tip", left: "step-left", right: "step-right", bendIn: "bend1-in", bendOut: "bend1-out" } });
  const second = (m1: SheetModel) => edgeFlange(m1, { id: `${f.id}~2`, edge: featureRefId(f.id, "side", "step-tip"), length: f.length, lengthSpec: "leg", angle: th, radius: R, up: !f.up, gap1: 0, gap2: 0, relief: "none", kFactor: f.kFactor },
    { names: { a: "a", b: "b", root: "step-tip", tip: "tip", left: "left", right: "right", bendIn: "bend2-in", bendOut: "bend2-out" } });
  // The rise with no straight step between the bends, then the step that makes the offset.
  const probe = second(first(1e-3).model);
  const far = probe.model.panels[probe.model.panels.length - 1]!;
  if (!N || !origin) throw new Error(`${f.edge} isn't a straight edge of the sheet`);
  const rise0 = Math.abs(dot3(sub3(far.origin, origin), N)) - 1e-3 * Math.sin(th * RAD);
  const mid = (f.offset - rise0) / Math.sin(th * RAD);
  if (!(mid > 1e-6)) throw new Error(`a ${f.offset} mm jog is too small for two ${R} mm bends of ${th}° in ${T} mm sheet: it needs more than ${+rise0.toFixed(3)} mm`);
  const a = first(mid);
  const b = second(a.model);
  // The second bend belongs to this feature: its edges under the jog's id (its panel keeps its own key).
  const model = b.model;
  const pre = (id: string) => featureRefId(id, "side", "x").slice(0, -1);
  for (const bd of model.bends) if (bd.feature === `${f.id}~2`) bd.feature = f.id;
  for (const pn of model.panels) if (pn.feature === `${f.id}~2`) pn.feature = f.id;
  for (const k of Object.keys(model.edges)) if (k.startsWith(pre(`${f.id}~2`))) { model.edges[pre(f.id) + k.slice(pre(`${f.id}~2`).length)] = model.edges[k]!; delete model.edges[k]; }
  for (const k of Object.keys(model.edges)) if (k.startsWith(`${pre(f.id)}step-`)) delete model.edges[k];
  model.walls = (model.walls ?? []).filter((w) => w.feature !== `${f.id}~2`);
  return { model, pieces: [...a.pieces, ...b.pieces], mid };
}

// ── The flat pattern (Niulang D0186) ──

/** A 2D placement: local p → o + X·p.x + Y·p.y (a rigid motion, maybe a mirror). */
interface Place { o: V2; X: V2; Y: V2 }
const placeAt = (pl: Place, p: V2): V2 => [pl.o[0] + pl.X[0] * p[0] + pl.Y[0] * p[1], pl.o[1] + pl.X[1] * p[0] + pl.Y[1] * p[1]];
const placeDir = (pl: Place, d: V2): V2 => [pl.X[0] * d[0] + pl.Y[0] * d[1], pl.X[1] * d[0] + pl.Y[1] * d[1]];
const placeEdge = (pl: Place, e: Edge2): Edge2 => (e.t === "line" ? { t: "line", a: placeAt(pl, e.a), b: placeAt(pl, e.b) } : e.t === "arc" ? { t: "arc", a: placeAt(pl, e.a), m: placeAt(pl, e.m), b: placeAt(pl, e.b) } : { t: "circle", c: placeAt(pl, e.c), r: e.r });

export interface FlatBend {
  feature: string;
  /** The bend's centre line on the flat pattern. */
  a: V2;
  b: V2;
  angle: number;
  radius: number;
  up: boolean;
  kFactor: number;
  /** Bend allowance: the strip's width. */
  allowance: number;
}

/**
 * Where to read the finished body for the flat pattern (Niulang D0207): each panel cut through the middle of its
 * thickness, each bend along its neutral surface (radius R + K·T, where the allowance is measured), and how each point
 * found there lands on the flat pattern. A plane point P → q = ((P − origin)·x, (P − origin)·y) → to.o + to.X·q.x + to.Y·q.y;
 * a cylinder point at s along the axis and φ (radians, from r0, right hand about the axis) → to.o + to.S·s + to.A·φ·radius.
 */
export type FlatSection =
  | { kind: "plane"; origin: V3; x: V3; y: V3; n: V3; h: number; loop: Edge2[]; to: { o: V2; X: V2; Y: V2 } }
  | { kind: "cyl"; origin: V3; axis: V3; r0: V3; radius: number; angle: number; width: number; to: { o: V2; S: V2; A: V2 } };

/** The flat pattern's pieces before the union (the engine fuses `add`, cuts `cut`): flat mm, the base panel as it lies. */
export interface FlatPieces {
  add: Edge2[][];
  cut: Edge2[][];
  bends: FlatBend[];
  /** The same pieces as places to read a finished body (D0207: cut-outs made after the sheet features). */
  sections: FlatSection[];
}

/** Lay the sheet flat (Niulang D0186): the base panel where it is in its own frame, each child beyond its bend's allowance. */
export function flatPieces(m: SheetModel): FlatPieces {
  const T = m.thickness;
  const places = new Map<string, Place>();
  const base = m.panels[0];
  if (!base) throw new Error("the sheet has no panels");
  places.set(base.key, { o: [0, 0], X: [1, 0], Y: [0, 1] });
  const bends: FlatBend[] = [];
  const add: Edge2[][] = [];
  const cut: Edge2[][] = [];
  const sections: FlatSection[] = [];
  // Bends are in the order they were made, so a parent is always placed before its child.
  for (const b of m.bends) {
    const pp = places.get(b.parent);
    if (!pp) throw new Error(`bend of ${b.feature}: its panel isn't laid out`);
    const ba = bendAllowance(b.angle, b.radius, b.kFactor, T);
    const A0 = placeAt(pp, b.a), A1 = placeAt(pp, b.b);
    const Ov = placeDir(pp, b.out);
    const U = sc2(sub2(A1, A0), 1 / len2(sub2(A1, A0)));
    places.set(b.child, { o: add2(A0, sc2(Ov, ba)), X: U, Y: Ov });
    if (ba > 1e-9) add.push([{ t: "line", a: A0, b: A1 }, { t: "line", a: A1, b: add2(A1, sc2(Ov, ba)) }, { t: "line", a: add2(A1, sc2(Ov, ba)), b: add2(A0, sc2(Ov, ba)) }, { t: "line", a: add2(A0, sc2(Ov, ba)), b: A0 }]);
    bends.push({ feature: b.feature, a: add2(A0, sc2(Ov, ba / 2)), b: add2(A1, sc2(Ov, ba / 2)), angle: b.angle, radius: b.radius, up: b.up, kFactor: b.kFactor, allowance: ba });
    const g = b.geo;
    if (ba > 1e-9) sections.push({ kind: "cyl", origin: g.origin, axis: g.axis, r0: g.r0, radius: b.radius + b.kFactor * T, angle: b.angle, width: g.width, to: g.along ? { o: A0, S: U, A: Ov } : { o: A1, S: sc2(U, -1), A: Ov } });
  }
  for (const p of m.panels) {
    const pl = places.get(p.key)!;
    add.push(p.outer.map((e) => placeEdge(pl, e)));
    sections.push({ kind: "plane", origin: p.origin, x: p.x, y: p.y, n: p.n, h: T / 2, loop: p.outer, to: pl });
    for (const h of p.holes) cut.push(h.map((e) => placeEdge(pl, e)));
  }
  for (const r of m.reliefs) cut.push(r.loop.map((e) => placeEdge(places.get(r.panel)!, e)));
  return { add, cut, bends, sections };
}

/** An edge of the flat pattern's outline as the engine gives it back (2D, flat mm). */
export type FlatEdge = { type: "line"; from: V2; to: V2 } | { type: "circle"; center: V2; radius: number; from?: V2; to?: V2; ccw?: boolean } | { type: "polyline"; points: V2[] };

/** The flat pattern as a drawing (for `writeDxf`): its outline on VISIBLE, bend lines on THIN with "UP 90° R2" notes on TEXT; moved so its corner is at 0, 0. */
export function flatDrawing(wires: readonly (readonly FlatEdge[])[], bends: readonly FlatBend[], note?: string): RenderedDrawing {
  const pts: V2[] = [];
  for (const w of wires) for (const e of w) {
    if (e.type === "line") pts.push(e.from, e.to);
    else if (e.type === "circle") { if (e.from) pts.push(e.from, e.to!); else pts.push([e.center[0] - e.radius, e.center[1] - e.radius], [e.center[0] + e.radius, e.center[1] + e.radius]); }
    else pts.push(...e.points);
  }
  const lo: V2 = [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1]))];
  const hi: V2 = [Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
  const mv = (p: V2): V2 => [p[0] - lo[0], p[1] - lo[1]];
  const lines: SheetLine[] = [];
  let i = 0;
  for (const w of wires) for (const e of w) {
    if (e.type === "line") lines.push({ view: "flat", index: i++, pts: [mv(e.from), mv(e.to)], visible: true });
    else if (e.type === "polyline") lines.push({ view: "flat", index: i++, pts: e.points.map(mv), visible: true });
    else {
      const c = mv(e.center);
      if (!e.from) { lines.push({ view: "flat", index: i++, pts: Array.from({ length: 33 }, (_, k) => [c[0] + e.radius * Math.cos((k / 32) * 2 * Math.PI), c[1] + e.radius * Math.sin((k / 32) * 2 * Math.PI)] as V2), visible: true, circle: { c, r: e.radius } }); continue; }
      const a0 = Math.atan2(e.from[1] - e.center[1], e.from[0] - e.center[0]);
      let a1 = Math.atan2(e.to![1] - e.center[1], e.to![0] - e.center[0]);
      const ccw = e.ccw !== false;
      if (ccw) { while (a1 <= a0) a1 += 2 * Math.PI; } else { while (a1 >= a0) a1 -= 2 * Math.PI; }
      lines.push({ view: "flat", index: i++, pts: Array.from({ length: 17 }, (_, k) => [c[0] + e.radius * Math.cos(a0 + ((a1 - a0) * k) / 16), c[1] + e.radius * Math.sin(a0 + ((a1 - a0) * k) / 16)] as V2), visible: true, circle: { c, r: e.radius } });
    }
  }
  const prims: Prim[] = [];
  for (const b of bends) {
    const a = mv(b.a), c = mv(b.b);
    prims.push({ t: "line", a, b: c, pen: "thin" });
    const ang = (Math.atan2(c[1] - a[1], c[0] - a[0]) * 180) / Math.PI;
    const up = ((ang % 360) + 360) % 360;
    const readable = up > 90 && up <= 270 ? ang - 180 : ang;
    prims.push({ t: "text", at: [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2 + 1], text: `${b.up ? "UP" : "DOWN"} ${fmt(b.angle)}° R${fmt(b.radius)}`, size: 2.5, anchor: "middle", angle: readable });
  }
  if (note) prims.push({ t: "text", at: [0, -4], text: note, size: 2.5 });
  return { sheet: [hi[0] - lo[0], hi[1] - lo[1]], scale: 1, prims, lines, views: [], dims: [], fits: true };
}
const fmt = (v: number) => String(Math.round(v * 100) / 100);

/** The flat pattern's DXF (drawing-out.ts `writeDxf`, R12). */
export function flatDxf(wires: readonly (readonly FlatEdge[])[], bends: readonly FlatBend[], note?: string): string {
  return writeDxf(flatDrawing(wires, bends, note));
}

/** A flat pattern's numbers in words, for agents and the strip. */
export function flatWords(size: V2, area: number, bends: readonly FlatBend[], m: Pick<SheetModel, "thickness" | "outside">, cutouts = false): string {
  const b = bends.map((x) => `${x.up ? "up" : "down"} ${fmt(x.angle)}° R${fmt(x.radius)} K${fmt(x.kFactor)} (allowance ${+x.allowance.toFixed(3)} mm)`);
  return `Flat pattern ${+size[0].toFixed(3)} × ${+size[1].toFixed(3)} mm, ${m.thickness} mm sheet, ${+area.toFixed(2)} mm², ${bends.length} bend${bends.length === 1 ? "" : "s"}${b.length ? `: ${b.join("; ")}` : ""}.${!m.outside.length ? "" : cutouts ? ` Cut-outs from ${m.outside.join(", ")} are in it (read from the finished part; anything they add outside the sheet isn't).` : ` Not in it: ${m.outside.join(", ")} (the finished part couldn't be built to read them).`}`;
}
