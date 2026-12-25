/**
 * Driving a joint (Niulang D0088, D0089; batch 16 item 2): set one value of an assembly (an angle or distance
 * mate's value, or one of a part's free movements) and re-solve the mates, frame by frame, so a slider or Play
 * moves the parts. Portable (Zhinü D0019): the app runs it on every frame, the server runs it for `drive`
 * (`niulang_drive`), with the same code.
 *
 *  - **Continuous** (the item's "start each frame from the last frame's positions so it doesn't flip at 180°
 *    or jump between solutions"): each frame starts from the previous frame's transforms, and a big change is
 *    walked in small sub-steps (`DRIVE_DEFAULTS.subDeg`, `.subMm`), so the solver never has to choose between
 *    two answers far apart.
 *  - **Signed angles**: an angle mate's own row (`dot(u, w) = cos θ`) can't tell +30° from −30°, and has no
 *    slope at 0° and 180°. While driving, the angle mate is taken out and replaced by a signed angle about the
 *    hinge axis (atan2 about the axis the parts turn about, found from the free movements without that mate),
 *    so the value runs through 0° and 180° and on past them without bouncing back.
 *  - **Free movements** (no mate to drive: "Blade B can still turn about the pivot axis"): the value is how far
 *    the part has turned or slid from where it was when the drive started (0 at the start).
 *  - **Couplings and sub-assemblies** (0243): gears, belts, racks and screws pass the movement on (couplings.ts). A joint
 *    inside a sub-assembly is measured against that sub-assembly, which is held still while it can be.
 *  - Nothing here writes. Keeping a value ("Keep this angle") is the server's `drive` with `keep` (an edit of
 *    the mate, or the transforms, with provenance).
 *
 * FITTED (no CAD source read for this; FreeCAD's Assembly "drive" is in its compiled OndselSolver): the
 * sub-step sizes and the default limits below.
 */
import type { AssemblyView } from "./api.ts";
import type { Transform, Vec3 } from "./format.ts";
import { applyDir, applyPoint, compose, cross, dot, inverse, len, mm, norm, rotate, scale, signedAbout, sub } from "./geom.ts";
import { bodyOf, DIR_WEIGHT, flexibleParts, endWorld, type FreeMotion, type MateDraftWithId, type MateSolveReport, type Row, activeMates, dirOfGeom, gapOf, movedBetween, resolveEnd, solveMates } from "./mates.ts";

export const DRIVE_DEFAULTS = {
  /** Largest step the solver takes at once, in degrees and mm (bigger changes are walked). */
  subDeg: 5,
  subMm: 2,
  /** A frame holds when the driven value is within these and every mate holds. */
  holdDeg: 0.05,
  holdMm: 0.01,
  /** Limits when none are given: an angle mate 0–180°, a free turn −180–180°, a slide or distance ±50 mm around now. */
  angle: [0, 180] as [number, number],
  turn: [-180, 180] as [number, number],
  slideMm: 50,
};

/**
 * Drive limits on a joint (Niulang D0119): `views/assembly/drives.json` of an assembly, one node per joint, keyed by
 * `driveKey`. `drive` with min / max stores them (whoever gives them, with their provenance), and the slider's
 * From / To, `drive` and `clash.sweep` start from them.
 */
export const DRIVE_LIMITS_SCHEMA_VERSION = 1;
export interface DriveLimitsNode {
  id: string;
  kind: "drive-limits";
  schemaVersion: number;
  /** driveKey of the joint. */
  joint: string;
  min: number;
  max: number;
}
/** The key of what is driven: "mate:<id>", or "free:<instance>:<motion>" (the motion's index in the solve's free list). */
export const driveKey = (t: DriveTarget): string => ("mate" in t ? `mate:${t.mate}` : `free:${t.instance}:${t.motion ?? 0}`);
/** The key of a drive as set up (its mate's id, or its instance's id and motion). */
export const infoKey = (i: Pick<DriveInfo, "mate" | "instance" | "motion">): string => (i.mate ? `mate:${i.mate}` : `free:${i.instance}:${i.motion ?? 0}`);

/** What to drive: an angle / distance / coincident / insert mate (by id or title), or an instance's free movement. */
export type DriveTarget = { mate: string } | { instance: string; motion?: number };

/** The driven value, in words and numbers (what the slider shows). */
export interface DriveInfo {
  kind: "angle" | "distance" | "turn" | "slide";
  unit: "°" | "mm";
  /** "Hinge (Plate B ⟷ Plate A) angle", "Plate B: turn about Pin's axis". */
  label: string;
  /** The mate driven, if it is one. */
  mate?: string;
  /** The instance that moves (the mate's moving end, or the free movement's part). */
  instance: string;
  /** A free movement: its index in the solve's free list for `instance` (driveKey). */
  motion?: number;
  alias: string;
  /** The value now (from where the parts are), and the limits (given, else the defaults above). */
  value: number;
  min: number;
  max: number;
  limits: "given" | "default";
}

export interface DriveFrame {
  value: number;
  transforms: Record<string, Transform>;
  /** Every mate holds and the driven value was reached. */
  holds: boolean;
  /** How far the driven value was missed (° or mm) and the mates that don't hold. */
  miss: number;
  misses: string[];
  /** Solve time for this frame (ms; the frame cost the item asks to state). */
  ms: number;
}

export interface Driver {
  info: DriveInfo;
  /** The frame at `value`, walked from `from` (default: the drive's start, or the last frame asked for). */
  at(value: number, from?: DriveFrame): DriveFrame;
  /** The first frame (the parts where they are, value as now). */
  start: DriveFrame;
  /** The free movement driven (assembly mm, where the parts stand); undefined for a mate's value. */
  free?: FreeMotion;
}

/**
 * A limit a sub-assembly's own cell keeps on a movement inside it (batch 47): about or along `dir`, in the frame of what
 * holds the part, counted from where the part stands here. By direction, not by the drive's number and sign: those are the
 * solver's, and may differ in another assembly.
 */
export interface InnerLimit { part: string; kind: FreeMotion["kind"]; dir: Vec3; min: number; max: number }
const ALONG = 0.999;
/** The one of these limits that is on this movement of a part, the way round a drive of it counts. */
export function innerLimitOn(limits: readonly InnerLimit[], view: AssemblyView, part: string, mo: FreeMotion): { min: number; max: number } | undefined {
  const up = view.instances.find((i) => i.id === part)?.in, at = view.instances.find((i) => i.id === up)?.transform;
  if (!at) return undefined;
  const dir = applyDir(inverse(at), mo.dir), l = limits.find((x) => x.part === part && x.kind === mo.kind && Math.abs(dot(x.dir, dir)) > ALONG);
  return l && (dot(l.dir, dir) > 0 ? { min: l.min, max: l.max } : { min: -l.max, max: -l.min });
}

const DEG = Math.PI / 180;
/** A clock: `performance` where there is one (browser, Node), else Date (portable code has no DOM types). */
const perf = (globalThis as { performance?: { now(): number } }).performance;
const now = () => (perf ? perf.now() : Date.now());
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const perp = (v: Vec3, k: Vec3): Vec3 => sub(v, scale(k, dot(v, k)));
const inv = (t: Transform): Transform["rotate"] => [-t.rotate[0], -t.rotate[1], -t.rotate[2], t.rotate[3]];
const dirOf = (g: ReturnType<typeof endWorld>): Vec3 => dirOfGeom(g);
const copy = (ts: Record<string, Transform>) => Object.fromEntries(Object.entries(ts).map(([k, t]) => [k, { translate: [...t.translate] as Vec3, rotate: [...t.rotate] as Transform["rotate"] }]));

function findMate(mates: readonly MateDraftWithId[], s: string): MateDraftWithId {
  const m = mates.find((x) => x.id === s) ?? mates.find((x) => x.title.toLowerCase() === s.toLowerCase());
  if (!m) throw new Error(`no mate "${s}" (mates: ${mates.map((x) => `${x.id} (${x.title})`).join(", ") || "none"})`);
  return m;
}

/** The transforms the view starts from (as stored). */
const startOf = (view: AssemblyView): Record<string, Transform> => copy(Object.fromEntries(view.instances.map((i) => [i.id, i.transform])));

/**
 * Set up a drive: which value, its limits, and a way to get the frame at any value. Throws in words when the
 * target can't be driven (a concentric mate; a part with nothing free; an angle mate whose parts can't turn).
 */
export function makeDriver(view: AssemblyView, matesIn: readonly MateDraftWithId[], target: DriveTarget, limits?: { min?: number; max?: number }): Driver {
  const mates = activeMates(matesIn);
  const alias = (id: string) => view.instances.find((i) => i.id === id)?.alias ?? id;
  const t0 = startOf(view);
  let info: DriveInfo;
  /** The mates each frame solves, and the extra row for a value. */
  let matesAt: (v: number) => MateDraftWithId[];
  let rowsFor: (v: number) => ((ts: Record<string, Transform>) => Row[]) | undefined;
  let measure: (ts: Record<string, Transform>) => number;
  let moves: FreeMotion | undefined;

  const driven = "mate" in target ? findMate(mates, target.mate) : undefined;
  // What moves on its own inside the sub-assemblies, without the driven mate (it would hold its part still).
  const flex = view.instances.some((i) => i.in) ? flexibleParts(view, driven ? mates.filter((x) => x.id !== driven.id) : mates) : new Set<string>();
  const upOf = (id: string) => view.instances.find((i) => i.id === id)?.in;
  const freeOf = (rep: MateSolveReport, id: string) => [...rep.free, ...(rep.inside ?? [])].find((f) => f.instance === id);

  const lim = (d: [number, number]) => ({ min: limits?.min ?? d[0], max: limits?.max ?? d[1], limits: (limits?.min !== undefined || limits?.max !== undefined ? "given" : "default") as DriveInfo["limits"] });

  if (driven) {
    const m = driven;
    if (m.mate === "angle") {
      const rest = mates.filter((x) => x.id !== m.id);
      const a = resolveEnd(view, m.a), b = resolveEnd(view, m.b!);
      // The hinge: a turn left free without this mate, by one of its two parts, across both directions.
      const base = solveMates(view, rest, { start: t0, flex });
      const ai = bodyOf(view, flex, a.end.instance), bi = bodyOf(view, flex, b.end.instance);
      const u0 = dirOf(endWorld(view, m.a, t0)), w0 = dirOf(endWorld(view, m.b!, t0));
      const across = cross(u0, w0);
      let best: { inst: string; other: string; k: Vec3; score: number } | undefined;
      for (const [inst, other] of [[ai, bi], [bi, ai]] as const) {
        for (const mo of freeOf(base, inst)?.motions ?? []) {
          if (mo.kind !== "turn") continue;
          const score = len(across) > 1e-3 ? Math.abs(dot(mo.dir, norm(across))) : 1 - Math.abs(dot(mo.dir, u0));
          if (!best || score > best.score) best = { inst, other, k: mo.dir, score };
        }
      }
      if (!best || best.score < 0.2) throw new Error(`${m.title}: neither ${a.name}'s part nor ${b.name}'s can turn without it (${base.text}), so there is nothing to drive. Mate a pivot first (concentric on a pin, and a face on a face).`);
      // The hinge axis in the frame of the part that doesn't move, so it goes with it in a chain.
      const kLocal0 = rotate(inv(t0[best.other]!), best.k);
      const signed = (ts: Record<string, Transform>, kl: Vec3) => signedAbout(dirOf(endWorld(view, m.a, ts)), dirOf(endWorld(view, m.b!, ts)), norm(applyDir(ts[best!.other]!, kl)));
      // Turn the axis round so the value now reads as the mate's own angle (positive).
      const kLocal = signed(t0, kLocal0) < 0 ? scale(kLocal0, -1) : kLocal0;
      measure = (ts) => signed(ts, kLocal) / DEG;
      const v0 = measure(t0);
      info = { kind: "angle", unit: "°", label: `${m.title} angle`, mate: m.id, instance: best.inst, alias: alias(best.inst), value: v0, ...lim(DRIVE_DEFAULTS.angle) };
      matesAt = () => rest;
      rowsFor = (v) => (ts) => [{ mate: "drive", kind: "dir", v: DIR_WEIGHT * wrap(signed(ts, kLocal) - v * DEG) }];
    } else if (m.mate === "distance" || m.mate === "coincident" || m.mate === "insert") {
      const v0 = m.mate === "coincident" ? 0 : (m.offset ?? 0);
      const moving = bodyOf(view, flex, resolveEnd(view, m.a).end.instance);
      info = { kind: "distance", unit: "mm", label: `${m.title} ${m.mate === "insert" ? "depth" : "gap"}`, mate: m.id, instance: moving, alias: alias(moving), value: v0, ...lim([Math.min(0, v0), Math.max(DRIVE_DEFAULTS.slideMm, 2 * v0)]) };
      matesAt = (v) => mates.map((x) => (x.id === m.id ? { ...x, mate: x.mate === "coincident" ? "distance" : x.mate, offset: v } : x));
      rowsFor = () => undefined;
      measure = (ts) => {
        const ga = endWorld(view, m.a, ts), gb = endWorld(view, m.b!, ts);
        return gapOf(ga, gb);
      };
    } else throw new Error(`${m.title} is a ${m.mate} mate: only an angle or distance mate (or a coincident or insert one, as a gap) has a value to drive. Drive the part's free movement instead (instance + motion).`);
  } else {
    if (!("instance" in target)) throw new Error("say what to drive: a mate, or a part's free movement");
    const inst = view.instances.find((i) => i.id === target.instance || i.alias.toLowerCase() === target.instance.toLowerCase());
    if (!inst) throw new Error(`no instance "${target.instance}" in ${view.item.title} (instances: ${view.instances.map((i) => `${i.id} (${i.alias})`).join(", ")})`);
    const base = solveMates(view, mates, { start: t0, flex });
    const free = freeOf(base, inst.id);
    const motions = free?.motions ?? [];
    if (!motions.length) throw new Error(`${inst.alias} has no free movement to drive (${base.text})`);
    const k = target.motion ?? Math.max(0, motions.findIndex((x) => x.kind === "turn"));
    const mo: FreeMotion | undefined = motions[k];
    if (!mo) throw new Error(`${inst.alias} has ${motions.length} free movement${motions.length > 1 ? "s" : ""} (${motions.map((x, i) => `${i}: ${x.words}`).join("; ")}); there is no ${k}`);
    moves = mo;
    const id = inst.id;
    // A part inside a sub-assembly is measured against it (the sub-assembly may itself be carried along).
    const up = inst.in;
    const place = (ts: Record<string, Transform>): Transform => (up ? compose(inverse(ts[up]!), ts[id]!) : ts[id]!);
    const T0 = place(t0), dir = up ? applyDir(inverse(t0[up]!), mo.dir) : mo.dir;
    if (mo.kind === "turn") {
      // A direction across the axis, carried by the part: how far it turned is the angle it makes with where it was.
      const any: Vec3 = Math.abs(dir[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      const r0 = norm(perp(any, dir));
      const rLocal = rotate(inv(T0), r0);
      measure = (ts) => signedAbout(applyDir(place(ts), rLocal), r0, dir) / DEG;
      info = { kind: "turn", unit: "°", label: `${inst.alias}: ${mo.words}`, instance: id, motion: k, alias: inst.alias, value: 0, ...lim(DRIVE_DEFAULTS.turn) };
      rowsFor = (v) => (ts) => [{ mate: "drive", kind: "dir", v: DIR_WEIGHT * wrap(measure(ts) * DEG - v * DEG) }];
    } else {
      // How far the part's own origin has gone along the slide.
      const pLocal: Vec3 = [0, 0, 0];
      const p0 = applyPoint(T0, pLocal);
      measure = (ts) => dot(sub(applyPoint(place(ts), pLocal), p0), dir);
      info = { kind: "slide", unit: "mm", label: `${inst.alias}: ${mo.words}`, instance: id, motion: k, alias: inst.alias, value: 0, ...lim([-DRIVE_DEFAULTS.slideMm, DRIVE_DEFAULTS.slideMm]) };
      rowsFor = (v) => (ts) => [{ mate: "drive", kind: "pos", v: measure(ts) - v }];
    }
    matesAt = () => mates;
  }

  const angular = info.kind === "angle" || info.kind === "turn";
  // Through a coupling another part may turn many times as far (a worm driven from its wheel): smaller steps then, so
  // no part turns more than about half a turn in one.
  const gain = speedUp(view, mates, flex);
  const fastest = angular ? DRIVE_DEFAULTS.subDeg * gain : mates.reduce((g, m) => (m.lead ? Math.max(g, (360 * DRIVE_DEFAULTS.subMm * gain) / m.lead) : g), 0);
  const sub1 = (angular ? DRIVE_DEFAULTS.subDeg : DRIVE_DEFAULTS.subMm) / Math.max(1, fastest / 180);
  let hold: ReadonlySet<string> | undefined;
  const solveAt = (v: number, from: Record<string, Transform>): { ts: Record<string, Transform>; rep: MateSolveReport } => {
    const extra = rowsFor(v);
    const rep = solveMates(view, matesAt(v), { start: from, maxIterations: 60, placesOnly: true, flex, ...(hold ? { hold } : {}), ...(extra ? { extra } : {}) });
    return { ts: rep.transforms, rep };
  };
  const frame = (v: number, ts: Record<string, Transform>, rep: MateSolveReport | undefined, ms: number): DriveFrame => {
    const got = measure(ts);
    const miss = angular ? Math.abs(wrap((got - v) * DEG)) / DEG : Math.abs(got - v);
    const misses = (rep?.checks ?? []).filter((c) => !c.holds).map((c) => `${c.title} misses by ${mm(c.missMm)} mm`);
    return { value: v, transforms: ts, holds: !misses.length && miss <= (angular ? DRIVE_DEFAULTS.holdDeg : DRIVE_DEFAULTS.holdMm), miss, misses, ms };
  };

  // A joint inside a sub-assembly moves its part, not the sub-assembly round it, unless something needs that to move too.
  const inside = upOf(info.instance);
  if (inside) {
    const ups = new Set<string>();
    for (let u: string | undefined = inside; u; u = upOf(u)) ups.add(u);
    hold = ups;
    const v = info.value + (angular ? 1 : 0.1);
    const tried = solveAt(v, t0);
    if (!frame(v, tried.ts, tried.rep, 0).holds) hold = undefined;
  }

  const first = solveAt(info.value, t0);
  const start = frame(info.value, first.ts, first.rep, 0);
  let last = start;
  return {
    info,
    start,
    ...(moves ? { free: moves } : {}),
    at(value, from = last) {
      const t = now();
      const steps = Math.max(1, Math.ceil(Math.abs(value - from.value) / sub1));
      let ts = from.transforms, rep: MateSolveReport | undefined;
      for (let i = 1; i <= steps; i++) ({ ts, rep } = solveAt(from.value + ((value - from.value) * i) / steps, ts));
      last = frame(value, copy(ts), rep, now() - t);
      return last;
    },
  };
}

/**
 * The most any wheel can turn for a turn of another it is geared to: in each set of wheels on gears and belts, the
 * fastest against the slowest (idlers add nothing; ten wheels in a row of 20 and 40 teeth give 2, not 2⁹). Sets not
 * geared to each other may still be joined some other way (two wheels fixed on a shaft), so theirs multiply.
 */
export function speedUp(view: AssemblyView, mates: readonly MateDraftWithId[], flex: ReadonlySet<string>): number {
  const links = new Map<string, { to: string; times: number }[]>();
  const link = (from: string, to: string, times: number) => links.set(from, [...(links.get(from) ?? []), { to, times }]);
  for (const m of mates) {
    if (!m.ratio || !m.b || (m.mate !== "gear" && m.mate !== "belt")) continue;
    const a = bodyOf(view, flex, resolveEnd(view, m.a).end.instance), b = bodyOf(view, flex, resolveEnd(view, m.b).end.instance);
    link(a, b, m.ratio[0] / m.ratio[1]);
    link(b, a, m.ratio[1] / m.ratio[0]);
  }
  const speed = new Map<string, number>();
  let gain = 1;
  for (const first of links.keys()) {
    if (speed.has(first)) continue;
    speed.set(first, 1);
    let slow = 1, fast = 1;
    for (const queue = [first]; queue.length; ) {
      const from = queue.pop()!;
      for (const { to, times } of links.get(from)!) {
        if (speed.has(to)) continue;
        const v = speed.get(from)! * times;
        speed.set(to, v);
        slow = Math.min(slow, v);
        fast = Math.max(fast, v);
        queue.push(to);
      }
    }
    gain *= fast / slow;
  }
  return gain;
}

export interface DriveStep {
  value: number;
  holds: boolean;
  /** Per instance that moved since the step before: how far (mm, its origin) and how much it turned (°). */
  moved: { instance: string; alias: string; mm: number; deg: number }[];
  misses: string[];
  ms: number;
}

export interface DriveSweep {
  info: DriveInfo;
  frames: DriveFrame[];
  steps: DriveStep[];
  /** The biggest move of any part between two steps (mm, °): small and even means no jump. */
  maxStepMm: number;
  maxStepDeg: number;
  msPerFrame: number;
  text: string;
}

/** Sweep a drive from one value to another in `steps` steps (default 12), each starting from the last: positions, what moved, what stopped holding. */
export function sweepDrive(view: AssemblyView, mates: readonly MateDraftWithId[], target: DriveTarget, o: { from?: number; to?: number; steps?: number; min?: number; max?: number } = {}): DriveSweep {
  const d = makeDriver(view, mates, target, { ...(o.min !== undefined ? { min: o.min } : {}), ...(o.max !== undefined ? { max: o.max } : {}) });
  const from = o.from ?? d.info.min, to = o.to ?? d.info.max, n = Math.max(1, Math.round(o.steps ?? 12));
  const frames: DriveFrame[] = [];
  let f = d.at(from, d.start);
  frames.push(f);
  for (let i = 1; i <= n; i++) frames.push((f = d.at(from + ((to - from) * i) / n, f)));
  const steps: DriveStep[] = frames.map((fr, i) => ({
    value: fr.value,
    holds: fr.holds,
    moved: i ? movedBetween(view, frames[i - 1]!.transforms, fr.transforms) : [],
    misses: fr.misses,
    ms: fr.ms,
  }));
  const maxStepMm = Math.max(0, ...steps.flatMap((s) => s.moved.map((x) => x.mm)));
  const maxStepDeg = Math.max(0, ...steps.flatMap((s) => s.moved.map((x) => x.deg)));
  const msPerFrame = frames.slice(1).reduce((s, x) => s + x.ms, 0) / Math.max(1, frames.length - 1);
  const u = d.info.unit, r = (v: number) => `${+v.toFixed(2)}${u}`;
  const total = movedBetween(view, frames[0]!.transforms, frames[frames.length - 1]!.transforms, 1e-3);
  const broke = steps.find((s) => !s.holds);
  const text = [
    `Drove ${d.info.label} from ${r(from)} to ${r(to)} in ${n} step${n > 1 ? "s" : ""} (${msPerFrame.toFixed(2)} ms a frame).`,
    total.length ? `Overall: ${total.map((x) => `${x.alias} ${mm(x.mm)} mm${x.deg > 0.01 ? `, ${mm(x.deg, 1)}°` : ""}`).join("; ")}.` : "Nothing moved.",
    `Largest step: ${mm(maxStepMm)} mm, ${mm(maxStepDeg, 2)}°.`,
    broke ? `From ${r(broke.value)} the mates don't all hold: ${broke.misses.join("; ") || `the value is missed by ${mm(frames[steps.indexOf(broke)]!.miss)}${u}`}.` : "Every mate held at every step.",
  ].join(" ");
  return { info: { ...d.info }, frames, steps, maxStepMm, maxStepDeg, msPerFrame, text };
}
