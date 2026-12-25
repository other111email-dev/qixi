/**
 * Snap fits (batch 44 n3, Niulang 0252): a clip that bends on one body and its catch in the other, worked out together
 * from one place and one set of numbers. Portable, no engine: both become a pad and a pocket of an outline made here.
 *
 * The clip stands on a flat face of its body (`face`) and runs straight out of it, beside a flat face of the other body
 * (`wall`), `gap` away from it. In the plane across the wall, u runs from the clip's foot along it and v from the wall's
 * face into its material:
 *
 *   v = hook − gap      ____        the hook: a square ledge at u = length, sloping back `leadIn` degrees off the
 *   v = 0  ─ wall ──   |    \_      clip's own direction, so it bends itself out of the way going in
 *   v = −gap   ________|      \
 *   v = −gap − thickness _______|   the back
 *              u = 0   length
 *
 * Going in, the wall pushes the hook back by `hook − gap`. The catch is a recess `gap` larger than the hook on every
 * side, so closed nothing touches and the lid can lift by one gap before the ledge holds.
 */
import type { RefGeometry, Vec3 } from "./format.ts";
import type { MATERIALS } from "./params.ts";
import type { SnapClipFeature } from "./features.ts";
import { parseSketch, type Sketch, type SketchPlane } from "./sketch.ts";

export type SnapNumbers = Pick<SnapClipFeature, "length" | "thickness" | "width" | "hook" | "gap" | "leadIn" | "along">;

/** Where a clip's outlines lie: `out` along the clip, `into` the wall, `across` along the wall (towards + of its largest axis). */
export interface SnapFrame { origin: Vec3; out: Vec3; into: Vec3; across: Vec3 }

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const unit = (a: Vec3): Vec3 => { const l = Math.hypot(...a); if (!(l > 1e-12)) throw new Error("a face of the snap fit has no direction"); return [a[0] / l, a[1] / l, a[2] / l]; };

/** The frame from the two faces: the corner line where their planes meet, at `along` on it. In words when they don't suit. */
export function snapFrame(face: RefGeometry, wall: RefGeometry, along: number): SnapFrame {
  if (face.type !== "plane") throw new Error("the face the clip stands on isn't flat");
  if (wall.type !== "plane") throw new Error("the wall it hooks into isn't flat");
  const out = unit(face.normal), n = unit(wall.normal), into: Vec3 = [-n[0], -n[1], -n[2]];
  if (Math.abs(dot(out, into)) > 1e-6) throw new Error("the clip runs straight out of its face, so the wall must be square to that face");
  const across = acrossOf(out, into);
  // On both planes: from the wall's point, back to the foot's plane (the two directions are square to each other).
  const w = wall.origin as Vec3, o0 = add(w, out, dot(face.origin as Vec3, out) - dot(w, out));
  return { origin: add(o0, across, along - dot(o0, across)), out, into, across };
}

/** Along the wall, square to the clip, towards the + side of its largest axis, so `along` reads as that coordinate. */
export function acrossOf(out: Vec3, into: Vec3): Vec3 {
  const a = cross(out, into), k = a.reduce((m, x, i) => (Math.abs(x) > Math.abs(a[m]!) + 1e-9 ? i : m), 0);
  return a[k]! < 0 ? [-a[0], -a[1], -a[2]] : a;
}
/** How far along the wall a place is. */
export const alongOf = (f: Pick<SnapFrame, "across">, at: Vec3): number => dot(at, f.across);

/** How far the hook is pushed back going in, mm. */
export const snapBend = (n: Pick<SnapNumbers, "hook" | "gap">): number => n.hook - n.gap;
/** From the ledge to the clip's tip, mm. */
export const hookLength = (n: Pick<SnapNumbers, "hook" | "leadIn">): number => n.hook / Math.tan((n.leadIn * Math.PI) / 180);

/** Why these numbers make no clip, or undefined. */
export function badSnap(n: SnapNumbers): string | undefined {
  for (const [k, w] of [["length", "length"], ["thickness", "thickness"], ["width", "width"], ["hook", "hook depth"], ["gap", "gap"]] as const) if (!(Number.isFinite(n[k]) && n[k] > 0)) return `the ${w} must be above 0 mm`;
  if (!Number.isFinite(n.along)) return "say where along the wall it goes, in mm";
  if (!(n.leadIn >= 5 && n.leadIn <= 80)) return `the lead-in angle must be from 5° to 80° (it's ${n.leadIn}°): a slope steeper than that doesn't push the clip aside`;
  if (!(n.hook > n.gap)) return `the hook (${n.hook} mm) must be deeper than the gap (${n.gap} mm), or it never reaches the wall`;
  if (!(n.length > n.gap)) return `the clip (${n.length} mm) must be longer than the gap (${n.gap} mm)`;
  return undefined;
}

type P = [number, number];
/** An outline from named corners in (along, into), each naming the side that starts there. */
function outline(id: string, title: string, f: SnapFrame, plane: "side" | "wall", pts: [string, P][]): Sketch {
  // Side view: x along the clip, y into the wall. On the wall: x along the clip, y along the wall, facing out of its material.
  const p: SketchPlane = plane === "side" ? { origin: f.origin, normal: cross(f.out, f.into), xDir: f.out } : { origin: f.origin, normal: [-f.into[0], -f.into[1], -f.into[2]], xDir: f.out };
  return parseSketch({ id, title, plane: p, elements: pts.map(([side, from], i) => ({ id: side, type: "line", from, to: pts[(i + 1) % pts.length]![1] })) });
}

/** The clip seen from the side; padded `width`, half each way. Its faces: outer, ledge, lead-in, tip, back, foot. */
export function clipOutline(id: string, f: SnapFrame, n: SnapNumbers): Sketch {
  const { length: l, gap: g, thickness: t, hook: h } = n, end = l + hookLength(n);
  return outline(id, "Clip", f, "side", [["outer", [0, -g]], ["ledge", [l, -g]], ["lead-in", [l, h - g]], ["tip", [end, -g]], ["back", [end, -g - t]], ["foot", [0, -g - t]]]);
}

/** The recess on the wall's face; cut `hook` deep (the hook reaches `hook − gap` in) or right through. Its ledge is what holds. */
export function catchOutline(id: string, f: SnapFrame, n: SnapNumbers): Sketch {
  const u0 = n.length - n.gap, u1 = n.length + hookLength(n) + n.gap, w = n.width / 2 + n.gap;
  const s = dot(cross([-f.into[0], -f.into[1], -f.into[2]], f.out), f.across); // the outline's y is + or − along the wall
  const pts: [string, P][] = [["ledge", [u0, -w * s]], ["high", [u0, w * s]], ["far", [u1, w * s]], ["low", [u1, -w * s]]];
  return outline(id, "Catch", f, "wall", pts);
}

// ── The estimate ─────────────────────────────────────────────────────────────────────────────────────────────

/** Where the formula and the allowed strains come from. Read 2026-12-23 on the pages themselves. */
export const SNAP_SOURCE = "Bayer MaterialScience, Snap-Fit Joints for Plastics, A Design Guide (2005)";

/** The largest strain in a straight clip of even thickness, held stiffly at its foot and pushed back `bend` at its ledge. */
export const snapStrain = (n: Pick<SnapNumbers, "length" | "thickness" | "hook" | "gap">): number => (1.5 * snapBend(n) * n.thickness) / n.length ** 2;

export interface SnapEstimate {
  /** How far it bends going in, mm. */
  bend: number;
  /** Strain at the foot, a fraction (0.02: 2 %). */
  strain: number;
  /** The material's allowed strain for closing it once, and for opening it often; absent: no figure with a source. */
  allowed?: { once: number; often: number; source: string };
  /** over: more than allowed even once; once: only for closing it once; ok: also for often; unknown: no allowed strain. */
  verdict: "ok" | "once" | "over" | "unknown";
  text: string;
}
const pct = (x: number) => `${+(100 * x).toPrecision(3)} %`;

export function snapEstimate(n: SnapNumbers, m: (typeof MATERIALS)[string] | undefined): SnapEstimate {
  const bend = snapBend(n), strain = snapStrain(n), s = m?.snap;
  const allowed = s && { once: s.once, often: s.often, source: s.source };
  // A hair of room: 4 % worked out as 0.04000000000000001 is 4 %.
  const verdict = !allowed ? "unknown" : strain > allowed.once * (1 + 1e-9) ? "over" : strain > allowed.often * (1 + 1e-9) ? "once" : "ok";
  const name = m ? m.words[0]!.toUpperCase() + m.words.slice(1) : "";
  const said = !m ? "Set the part's material to compare it with what that allows." : !allowed ? `No allowed strain with a source for ${m.words}, so this can't say whether it lasts.`
    : verdict === "over" ? `More than ${m.words} allows (${pct(allowed.once)} to close it once): make it longer or thinner, or the hook less deep.`
    : verdict === "once" ? `${name} allows ${pct(allowed.once)} to close it once, but about ${pct(allowed.often)} if it's opened often.`
    : `${name} allows ${pct(allowed.once)} to close it once, about ${pct(allowed.often)} if it's opened often.`;
  const stub = n.length < 5 * n.thickness ? " It is short for its thickness (under 5 times): a beam formula is rough there." : "";
  const layers = m?.printed ? " Printed so that its layers cross the clip, it is weaker." : "";
  return { bend, strain, ...(allowed ? { allowed } : {}), verdict, text: `Bends ${+bend.toFixed(3)} mm going in: about ${pct(strain)} strain at its foot. ${said} An estimate, not a proof it holds: a straight beam held stiffly, no sharp corner at the foot counted.${stub}${layers}` };
}
