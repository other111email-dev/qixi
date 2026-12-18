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
 * `params.seed` (ref id → fingerprints just before the edit) is the server's, never the caller's: it lets the
 * engine find faces named on a shape that has no history for them (an imported STEP, D0049 §3).
 */
import type { FaceFingerprint, Vec3 } from "./format.ts";

export const DIRECT_OPS = ["push-pull", "move", "rotate", "delete-faces"] as const;
export type DirectOp = (typeof DIRECT_OPS)[number];

/** The tree's default title for each (the mockup's rows: "Push/pull: lid +2 mm", "Delete face: old standoff"). */
export const DIRECT_TITLES: Record<DirectOp, string> = { "push-pull": "Push/pull", move: "Move faces", rotate: "Rotate faces", "delete-faces": "Delete face" };

/** The key that starts each one with a face selected (D0050; Move faces is G since Niulang D0103, M is Measure). */
export const DIRECT_KEYS: Record<DirectOp, string> = { "push-pull": "E", move: "G", rotate: "R", "delete-faces": "Delete" };

export interface DirectParams {
  distance?: number;
  by?: Vec3;
  axis?: { origin: Vec3; dir: Vec3 };
  angle?: number;
  seed?: Record<string, FaceFingerprint[]>;
}

const isVec = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === "number" && Number.isFinite(x));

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
  }
  return out;
}

const mm = (n: number) => `${+n.toFixed(3)} mm`;
const signed = (n: number) => `${n >= 0 ? "+" : "−"}${mm(Math.abs(n))}`;

/** A direct edit's numbers in words, for the tree ("+2 mm", "3 mm along x", "15° about z", "healed"). */
export function describeDirect(op: string, params: Record<string, unknown> | undefined, faces: number): string {
  const p = params ?? {};
  const n = `${faces} face${faces === 1 ? "" : "s"}`;
  switch (op) {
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
