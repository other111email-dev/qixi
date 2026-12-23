/**
 * Direct edits (Niulang D0049, batch 12 item 15): named faces in, no sketch. The four step-1 operations, their
 * numbers, the checks a person or agent gets back in words before anything is written, and the words the tree
 * shows. The geometry is the engine's (occt-worker.ts `direct`); this file is portable (Zhinü D0019).
 *
 * The numbers live in a direct feature's `params` (features.ts `DirectFeature`, format v2's reserved kind):
 *  - push-pull  {distance}             mm along the face's outward normal: + adds material, − takes it away;
 *  - move       {by: [x, y, z]}        mm; the faces move with the solid they bound (a boss, a hole, a slot);
 *  - rotate     {axis: {origin, dir}, angle}  degrees, right-handed about `dir`;
 *  - delete-faces {}                   the faces go and the hole they leave is healed.
 * Whole-body ones (batch 43 n9, Niulang 0240): no faces, the body as it is so far, in place:
 *  - move-body   {by};
 *  - rotate-body {angle, axis: {origin?, dir} | axisRef (a round face's ref) | axisEdge (a picked edge)};
 *  - scale-body  {factor, about?: [x, y, z]}  the same in every direction, about a point (the origin by default);
 *  - mirror-body {plane: {origin?, normal} | planeRef (a flat face's ref)}  the body becomes its other hand.
 * On a mesh only (batch 43 m1b, Niulang 0249), the whole body too:
 *  - mend-body   {hole, join?}  holes up to `hole` mm across are closed; open sides within `join` mm of each other joined;
 *  - thin-body   {within}       fewer triangles, the surface nowhere further off than `within` mm.
 * `params.seed` (ref id → fingerprints just before the edit) is the server's, never the caller's: it lets the
 * engine find faces named on a shape that has no history for them (an imported STEP, D0049 §3).
 */
import type { EdgePick } from "./features.ts";
import type { FaceFingerprint, Vec3 } from "./format.ts";

export const DIRECT_OPS = ["push-pull", "move", "rotate", "delete-faces", "move-body", "rotate-body", "scale-body", "mirror-body", "mend-body", "thin-body"] as const;
export type DirectOp = (typeof DIRECT_OPS)[number];
/** The ones that take the whole body, no faces (Niulang 0240). */
export const BODY_OPS = ["move-body", "rotate-body", "scale-body", "mirror-body", "mend-body", "thin-body"] as const satisfies readonly DirectOp[];
export type BodyOp = (typeof BODY_OPS)[number];
/** The ones only a mesh takes (Niulang 0249). */
export const MESH_OPS: ReadonlySet<string> = new Set(["mend-body", "thin-body"] satisfies BodyOp[]);
export const isBodyOp = (op: string): op is BodyOp => (BODY_OPS as readonly string[]).includes(op);
/** The ones on picked faces, each with its key. */
export type FaceOp = Exclude<DirectOp, BodyOp>;

/** The tree's default title for each (the mockup's rows: "Push/pull: lid +2 mm", "Delete face: old standoff"). */
export const DIRECT_TITLES: Record<DirectOp, string> = { "push-pull": "Push/pull", move: "Move faces", rotate: "Rotate faces", "delete-faces": "Delete face", "move-body": "Move body", "rotate-body": "Turn body", "scale-body": "Scale body", "mirror-body": "Mirror body", "mend-body": "Mend mesh", "thin-body": "Fewer triangles" };

/** The key that starts each one with a face selected (D0050; Move faces is G since Niulang D0103, M is Measure). */
export const DIRECT_KEYS: Record<FaceOp, string> = { "push-pull": "E", move: "G", rotate: "R", "delete-faces": "Delete" };

export interface DirectParams {
  distance?: number;
  by?: Vec3;
  axis?: { origin: Vec3; dir: Vec3 };
  angle?: number;
  /** Whole-body ops (Niulang 0240). */
  axisRef?: string;
  axisEdge?: EdgePick;
  factor?: number;
  about?: Vec3;
  plane?: { origin: Vec3; normal: Vec3 };
  planeRef?: string;
  /** Mesh ops (Niulang 0249), mm. */
  hole?: number;
  join?: number;
  within?: number;
  seed?: Record<string, FaceFingerprint[]>;
}

const isVec = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === "number" && Number.isFinite(x));

const isPick = (e: unknown): e is EdgePick => !!e && typeof e === "object" && (("between" in e && Array.isArray((e as { between: unknown }).between)) || typeof (e as { of?: unknown }).of === "string");

/** Check a direct edit's op and numbers; returns them typed, or throws what's wrong in words. */
export function checkDirect(op: string, params: Record<string, unknown> | undefined): DirectParams & { op: DirectOp } {
  const p = params ?? {};
  if (!(DIRECT_OPS as readonly string[]).includes(op)) throw new Error(`"${op}" isn't a direct edit; the direct edits are ${DIRECT_OPS.join(", ")}`);
  const o = op as DirectOp;
  const seed = p.seed as DirectParams["seed"] | undefined;
  const out: DirectParams & { op: DirectOp } = { op: o, ...(seed ? { seed } : {}) };
  if (o === "push-pull") {
    const d = p.distance;
    if (typeof d !== "number" || !Number.isFinite(d)) throw new Error("push/pull needs a distance in mm (+ out of the face, − into it)");
    if (Math.abs(d) < 1e-6) throw new Error("a push/pull of 0 mm changes nothing");
    out.distance = d;
  } else if (o === "move") {
    if (!isVec(p.by)) throw new Error("move needs `by`: how far, as [x, y, z] in mm");
    if (Math.hypot(...p.by) < 1e-6) throw new Error("a move of 0 mm changes nothing");
    out.by = p.by;
  } else if (o === "rotate") {
    const a = p.axis as { origin?: unknown; dir?: unknown } | undefined;
    if (!a || !isVec(a.origin) || !isVec(a.dir)) throw new Error("rotate needs an axis: {origin: [x, y, z], dir: [x, y, z]}");
    if (Math.hypot(...a.dir) < 1e-9) throw new Error("the rotation axis needs a direction that isn't zero");
    if (typeof p.angle !== "number" || !Number.isFinite(p.angle)) throw new Error("rotate needs an angle in degrees");
    if (Math.abs(p.angle % 360) < 1e-6) throw new Error(`a rotation of ${p.angle}° changes nothing`);
    out.axis = { origin: a.origin, dir: a.dir };
    out.angle = p.angle;
  } else if (o === "move-body") {
    if (!isVec(p.by)) throw new Error("moving a body needs `by`: how far, as [x, y, z] in mm");
    if (Math.hypot(...p.by) < 1e-6) throw new Error("a move of 0 mm changes nothing");
    out.by = p.by;
  } else if (o === "rotate-body") {
    if (typeof p.angle !== "number" || !Number.isFinite(p.angle)) throw new Error("turning a body needs an angle in degrees");
    if (Math.abs(p.angle % 360) < 1e-6) throw new Error(`a turn of ${p.angle}° changes nothing`);
    out.angle = p.angle;
    if (typeof p.axisRef === "string" && p.axisRef) out.axisRef = p.axisRef;
    else if (isPick(p.axisEdge)) out.axisEdge = p.axisEdge;
    else {
      const a = p.axis as { origin?: unknown; dir?: unknown } | undefined;
      if (!a || !isVec(a.dir) || (a.origin !== undefined && !isVec(a.origin))) throw new Error("turning a body needs an axis: {origin: [x, y, z], dir: [x, y, z]}, a round face (axisRef) or an edge (axisEdge)");
      if (Math.hypot(...a.dir) < 1e-9) throw new Error("the rotation axis needs a direction that isn't zero");
      out.axis = { origin: a.origin ?? [0, 0, 0], dir: a.dir };
    }
  } else if (o === "scale-body") {
    if (typeof p.factor !== "number" || !Number.isFinite(p.factor) || !(p.factor > 0)) throw new Error("scaling a body needs a factor greater than zero (2 doubles it, 0.5 halves it; to mirror, use mirror-body)");
    if (p.factor < 1e-3 || p.factor > 1e3) throw new Error(`scaling a body takes a factor from 0.001 to 1000 (it's ${p.factor}): much smaller or larger, and its faces fall below what the engine can tell apart`);
    if (Math.abs(p.factor - 1) < 1e-9) throw new Error("a scale of 1 changes nothing");
    if (p.about !== undefined && !isVec(p.about)) throw new Error("the point to scale about is [x, y, z] in mm");
    out.factor = p.factor;
    if (p.about !== undefined) out.about = p.about as Vec3;
  } else if (o === "mirror-body") {
    if (typeof p.planeRef === "string" && p.planeRef) out.planeRef = p.planeRef;
    else {
      const a = p.plane as { origin?: unknown; normal?: unknown } | undefined;
      if (!a || !isVec(a.normal) || (a.origin !== undefined && !isVec(a.origin))) throw new Error("mirroring a body needs a plane: {origin: [x, y, z], normal: [x, y, z]}, or a flat face (planeRef)");
      if (Math.hypot(...a.normal) < 1e-9) throw new Error("the mirror plane's normal needs a direction that isn't zero");
      out.plane = { origin: a.origin ?? [0, 0, 0], normal: a.normal };
    }
  } else if (o === "mend-body") {
    const mmOf = (x: unknown) => typeof x === "number" && Number.isFinite(x) && x >= 0;
    if (!mmOf(p.hole)) throw new Error("mending needs `hole`: the widest hole to close, in mm (0: none)");
    if (p.join !== undefined && !mmOf(p.join)) throw new Error("`join` is how near two open edges must be to be joined, in mm");
    out.hole = p.hole as number;
    if (p.join) out.join = p.join as number;
  } else if (o === "thin-body") {
    if (typeof p.within !== "number" || !Number.isFinite(p.within) || !(p.within > 0)) throw new Error("fewer triangles needs `within`: how far the surface may move, in mm, more than 0");
    out.within = p.within;
  }
  return out;
}

const mm = (n: number) => `${+n.toFixed(3)} mm`;
const signed = (n: number) => `${n >= 0 ? "+" : "−"}${mm(Math.abs(n))}`;

/** A direct edit's numbers in words, for the tree ("+2 mm", "3 mm along x", "15° about z", "healed"). */
export function describeDirect(op: string, params: Record<string, unknown> | undefined, faces: number): string {
  const p = params ?? {};
  const n = `${faces} face${faces === 1 ? "" : "s"}`;
  const named = (d: unknown) => (isVec(d) ? (["x", "y", "z"] as const).find((_x, i) => Math.abs(Math.abs(d[i]!) - Math.hypot(...d)) < 1e-9) : undefined);
  switch (op) {
    case "move-body":
      return isVec(p.by) ? `the whole body by (${p.by.map((x) => +x.toFixed(3)).join(", ")}) mm` : "the whole body";
    case "rotate-body":
      return `the whole body ${typeof p.angle === "number" ? `${+p.angle.toFixed(3)}°` : ""} about ${typeof p.axisRef === "string" ? `the axis of ${p.axisRef}` : p.axisEdge ? "a picked edge" : named((p.axis as { dir?: unknown } | undefined)?.dir) ?? "an axis"}`;
    case "scale-body":
      return `the whole body × ${typeof p.factor === "number" ? +p.factor.toFixed(4) : "?"}`;
    case "mirror-body": {
      const n = named((p.plane as { normal?: unknown } | undefined)?.normal);
      return `the whole body across ${typeof p.planeRef === "string" ? p.planeRef : n ? { x: "the YZ plane", y: "the XZ plane", z: "the XY plane" }[n] : "a plane"}`;
    }
    case "mend-body":
      return `holes up to ${typeof p.hole === "number" ? p.hole : "?"} mm across closed${typeof p.join === "number" ? `, open edges within ${p.join} mm joined` : ""}`;
    case "thin-body":
      return `within ${typeof p.within === "number" ? p.within : "?"} mm`;
    case "push-pull":
      return typeof p.distance === "number" ? `${signed(p.distance)} on ${n}` : `push/pull on ${n}`;
    case "move": {
      if (!isVec(p.by)) return `move ${n}`;
      const b = p.by;
      const axes = (["x", "y", "z"] as const).filter((_a, i) => Math.abs(b[i]!) > 1e-9);
      const how = axes.length === 1 ? `${signed(b[["x", "y", "z"].indexOf(axes[0]!)]!)} along ${axes[0]}` : `by (${b.map((x) => +x.toFixed(3)).join(", ")}) mm`;
      return `${n} ${how}`;
    }
    case "rotate": {
      const a = p.axis as { dir?: unknown } | undefined;
      const dir = a && isVec(a.dir) ? a.dir : undefined;
      const named = dir ? (["x", "y", "z"] as const).find((_x, i) => Math.abs(Math.abs(dir[i]!) - Math.hypot(...dir)) < 1e-9) : undefined;
      return `${n} ${typeof p.angle === "number" ? `${+p.angle.toFixed(3)}°` : ""} about ${named ?? "an axis"}`.replace(/ {2}/g, " ");
    }
    case "delete-faces":
      return `${n} removed, healed`;
  }
  return `${op} on ${n}`;
}
