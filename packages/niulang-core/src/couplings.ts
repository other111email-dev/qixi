/**
 * Couplings (Niulang 0243, batch 43 n1): mates that tie one part's turning to another's movement, so a mechanism
 * moves together: gear, belt, rack (rack and pinion) and screw. Portable (Zhinü D0019), plain numbers in and out;
 * the solver is mates.ts.
 *
 *  - The same joints as FreeCAD 26.3.0's Assembly (`Mod/Assembly/JointObject.py`, `JointTypes`: "Gears", "Belt",
 *    "RackPinion", "Screw", with `Distance` / `Distance2` as the two radii, the pitch radius or the thread pitch, and
 *    a "reverse rotation" box that is ticked for Gears). Its solver is compiled C++ (OndselSolver) and wasn't read, so
 *    the equations here are our own, from rolling without slipping. Ours takes `ratio` (teeth, or pitch diameters: only
 *    their ratio counts) and `lead` (mm of travel per turn: a thread's lead, a pinion's pitch circumference).
 *  - **Turning is measured against the line between the two axes**, never against the assembly: gears on an arm that
 *    itself turns (a planet carrier), or in a sub-assembly that is moved, roll as real ones do.
 *  - **A turn is followed, not read off once**: an angle read from a position is only known to a whole turn, so the
 *    solver adds up small changes from where it starts (`follow`), and a 1 : 100 worm works.
 *  - **`phase`** says how the teeth meet: the fraction of a tooth (gear and belt with whole numbers) or of a turn (rack,
 *    screw) the parts stand at. With it, a coupling whose parts were moved apart meshes again at the nearest tooth;
 *    without it, it only passes movement on.
 */
import type { Vec3 } from "./format.ts";
import { cross, dot, len, norm, scale, signedAbout, sub } from "./geom.ts";

export const COUPLINGS = ["gear", "belt", "rack", "screw"] as const;
export type CouplingType = (typeof COUPLINGS)[number];
export const isCoupling = (t: string): t is CouplingType => (COUPLINGS as readonly string[]).includes(t);

const TAU = 2 * Math.PI;
const perp = (w: Vec3, d: Vec3): Vec3 => sub(w, scale(d, dot(w, d)));
/** A value brought to within half a period of 0. */
export const wrapTo = (v: number, period: number): number => v - period * Math.round(v / period);

/** A direction across an axis, always the same for the same axis: the mark on a part that its turning is read from. */
export function markOf(d: Vec3): Vec3 {
  const any: Vec3 = Math.abs(d[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  return norm(perp(any, d));
}

/** An end of a coupling where the parts are: an axis with its mark, or a rack's face. */
export type CouplingEnd = { kind: "axis"; p: Vec3; d: Vec3; mark: Vec3 } | { kind: "plane"; p: Vec3; n: Vec3 };

export interface CouplingDraft {
  mate: CouplingType;
  flip?: boolean;
  /** gear, belt: teeth (or pitch diameters) of a and of b. */
  ratio?: [number, number];
  /** rack, screw: mm of travel per turn. */
  lead?: number;
}

/** Which way round and against what a coupling is measured: read once where a solve starts, then kept. */
export interface CouplingFrame {
  /** gear: axes side by side (the line between them), or crossing (the direction square to both). */
  crossing: boolean;
  /** gear with crossing axes: whether the two axis directions point alike from where the axes meet. */
  sense: 1 | -1;
}

/** Where a coupling stands: value = along + Σ kᵢ·angleᵢ is what it holds constant (rad of the bigger wheel, or mm). */
export interface CouplingReading {
  angles: number[];
  k: number[];
  along: number;
  /** The value the coupling repeats after (a tooth, a turn); none for a belt or gear without whole numbers. */
  period?: number;
  unit: "rad" | "mm";
}

const axisOf = (e: CouplingEnd, what: string): Extract<CouplingEnd, { kind: "axis" }> => {
  if (e.kind !== "axis") throw new Error(`${what} turns about an axis: pick its shaft or bore, not a face`);
  return e;
};

/** Why a coupling between these ends can't be, in words; undefined when it can. */
export function couplingProblem(m: CouplingDraft, a: CouplingEnd, b: CouplingEnd): string | undefined {
  try {
    if (m.ratio && !m.ratio.every((x) => Number.isFinite(x) && x > 0)) return "the teeth (or pitch diameters) must be more than 0";
    if (m.lead !== undefined && !(Number.isFinite(m.lead) && m.lead > 0)) return "the travel per turn must be more than 0 mm";
    readCoupling({ ratio: [1, 1], lead: 1, ...m }, a, b, couplingFrame(m, a, b));
    return undefined;
  } catch (e) {
    return (e as Error).message;
  }
}

export function couplingFrame(m: CouplingDraft, a: CouplingEnd, b: CouplingEnd): CouplingFrame {
  if (m.mate !== "gear" || a.kind !== "axis" || b.kind !== "axis") return { crossing: false, sense: 1 };
  const crossing = Math.abs(dot(a.d, b.d)) < 0.999;
  if (!crossing) return { crossing, sense: 1 };
  // Where the two lines come closest (the apex of a bevel pair), and on which side of it each wheel sits.
  const w = sub(a.p, b.p), c = dot(a.d, b.d), D = 1 - c * c;
  const s = (c * dot(b.d, w) - dot(a.d, w)) / D, t = (dot(b.d, w) - c * dot(a.d, w)) / D;
  // a.p is −s·d from the apex, b.p −t·d: outward is that way.
  const side = (x: number): 1 | -1 => (x > 1e-6 ? -1 : 1);
  return { crossing, sense: (side(s) * side(t)) as 1 | -1 };
}

/** Read a coupling where its ends are. Throws in words when the ends can't be coupled this way. */
export function readCoupling(m: CouplingDraft, a0: CouplingEnd, b: CouplingEnd, f: CouplingFrame): CouplingReading {
  const flip = m.flip ? -1 : 1;
  if (m.mate === "gear" || m.mate === "belt") {
    const word = m.mate === "gear" ? "a gear" : "a pulley";
    const a = axisOf(a0, word), bx = axisOf(b, word);
    const [za, zb] = m.ratio!;
    const big = Math.max(za, zb);
    let u: Vec3, sense: number;
    if (f.crossing) {
      u = norm(cross(a.d, bx.d));
      sense = f.sense;
    } else {
      if (m.mate === "belt" && Math.abs(dot(a.d, bx.d)) < 0.5) throw new Error("a belt runs between pulleys on parallel axes");
      const c = perp(sub(bx.p, a.p), a.d);
      if (len(c) < 1e-6) throw new Error(`the two axes are the same line: ${m.mate === "gear" ? "gears sit" : "pulleys sit"} beside each other`);
      u = norm(c);
      sense = dot(a.d, bx.d) < 0 ? -1 : 1;
    }
    // Side by side, outside teeth turn against each other and a belt's pulleys turn the same way; `flip` is a ring gear
    // (inside teeth) or a crossed belt.
    const way = (m.mate === "gear" ? 1 : -1) * sense * flip;
    const whole = Number.isInteger(za) && Number.isInteger(zb);
    return { angles: [signedAbout(a.mark, u, a.d), signedAbout(bx.mark, u, bx.d)], k: [za / big, (way * zb) / big], along: 0, unit: "rad", ...(whole ? { period: TAU / big } : {}) };
  }
  if (m.mate === "rack") {
    const a = axisOf(a0, "the pinion");
    // Along the rack: across the pinion's axis in the rack's face, or along the axis picked on it.
    const t = b.kind === "plane" ? cross(a.d, b.n) : perp(b.d, a.d);
    if (len(t) < 0.5) throw new Error(b.kind === "plane" ? "the rack's face must run along the pinion's axis: pick its toothed face, its back, or an axis along it" : "the rack must run across the pinion's axis");
    const dir = norm(t);
    // From the pinion to the rack.
    const w = sub(b.p, a.p);
    const to = b.kind === "plane" ? scale(norm(perp(b.n, a.d)), dot(w, b.n) > 0 ? 1 : -1) : norm(perp(perp(w, dir), a.d));
    if (len(to) < 0.5) throw new Error("the rack runs through the pinion's axis: it sits beside the pinion");
    const way = Math.sign(dot(cross(a.d, to), dir)) || 1;
    return { angles: [signedAbout(a.mark, to, a.d)], k: [(-way * flip * m.lead!) / TAU], along: dot(w, dir), period: m.lead!, unit: "mm" };
  }
  // Screw: a right-hand thread turned the right-hand way about its axis moves along it, whichever way the axis points.
  const a = axisOf(a0, "a screw"), bx = axisOf(b, "a nut");
  return { angles: [signedAbout(a.mark, bx.mark, bx.d)], k: [(-flip * m.lead!) / TAU], along: dot(sub(a.p, bx.p), bx.d), period: m.lead!, unit: "mm" };
}

const valueOf = (r: CouplingReading, angles: readonly number[]): number => r.along + r.k.reduce((s, k, i) => s + k * angles[i]!, 0);

/** The `phase` that says how the teeth meet now: 0–1 of the coupling's period; undefined when it has none. */
export function phaseOf(r: CouplingReading): number | undefined {
  if (!r.period) return undefined;
  const f = valueOf(r, r.angles) / r.period;
  return Number((((f % 1) + 1) % 1).toFixed(9)) % 1;
}

/** Follow a coupling through a solve: `miss` is how far a reading is from holding; `keep` makes it the last one. */
export function follow(start: CouplingReading, phase?: number): { miss(r: CouplingReading): number; keep(r: CouplingReading): void } {
  let last = start.angles;
  const v0 = valueOf(start, start.angles);
  const hold = v0 - (phase !== undefined && start.period ? wrapTo(v0 - phase * start.period, start.period) : 0);
  const on = (r: CouplingReading) => r.angles.map((a, i) => last[i]! + wrapTo(a - last[i]!, TAU));
  return {
    miss: (r) => valueOf(r, on(r)) - hold,
    keep: (r) => {
      last = on(r);
    },
  };
}
