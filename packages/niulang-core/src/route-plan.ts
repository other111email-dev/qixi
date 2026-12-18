/**
 * What a cable route says to the rest of the design (Qixi Q0025, batch 33 n2). Portable (Zhinü D0019), plain code.
 *
 *  - **The length proposal** (Ben's answer 2, 2026-12-11: "proposal, but full auto design can just through with it not
 *    get stuck, human can approve later"): when the routes and the cable's `Cable_Length` disagree, propose the new
 *    length: route + slack, rounded up; the longest of the assemblies the cable is routed in, naming it; for a bought
 *    cable the next stock length, or "none long enough". Too short a warning, too long a note.
 *  - **The drive sweep** (Ben's answer 4, "tonight for 4"): a route re-fits as a drive moves an end; over the travel,
 *    the tightest slack (the cable's cut length minus the run it needs there), the smallest bend radius, and (in
 *    kb-niulang, on Niulang D0092's clash sweep) what it runs into.
 */
import type { Vec3 } from "./format.ts";
import { add, cross, dist, len, mm, norm, scale, sub } from "./geom.ts";
import { perpendicular, type RouteGeometry, type RouteSegment } from "./route.ts";

/** Lengths are proposed rounded up to this many mm (FITTED: cut lengths on harness drawings are whole centimetres). */
export const LENGTH_STEP = 10;
/** A cable more than this much longer than it needs (mm, or this fraction of what it needs) gets a note (FITTED). */
export const TOO_LONG_MM = 50;
export const TOO_LONG_FRACTION = 0.2;

/**
 * A length as people write it on a cable ("300 mm", "0.3 m", "30cm", "12 in", "1 ft", "300"): mm, or undefined when it
 * doesn't read. A bare number is mm (the interconnect table's unit, Zhinü D0126).
 */
export function parseLength(s: string | undefined): number | undefined {
  if (!s) return undefined;
  const m = /^\s*([0-9]+(?:[.,][0-9]+)?)\s*(mm|cm|m|in|inch|inches|"|ft|feet|')?\s*$/i.exec(s.trim());
  if (!m) return undefined;
  const v = Number(m[1]!.replace(",", "."));
  const unit = (m[2] ?? "mm").toLowerCase();
  const k = unit === "mm" ? 1 : unit === "cm" ? 10 : unit === "m" ? 1000 : unit === "ft" || unit === "feet" || unit === "'" ? 304.8 : 25.4;
  return Number.isFinite(v) ? v * k : undefined;
}

/** Stock lengths as a field holds them ("150, 300, 500 mm", "0.5 m / 1 m"): mm, sorted, or [] when none read. */
export function parseStockLengths(s: string | undefined): number[] {
  if (!s) return [];
  const unit = /\s*(mm|cm|m|in|ft)\s*$/i.exec(s)?.[1];
  return [...new Set(s.split(/[,;/]|\s+or\s+/i).map((x) => x.trim()).filter(Boolean).map((x) => parseLength(/[a-z"']\s*$/i.test(x) || !unit ? x : `${x} ${unit}`)).filter((x): x is number => x !== undefined && x > 0))].sort((a, b) => a - b);
}

/** One assembly's need: the route's length there (route + slack, `RouteGeometry.length.length`). */
export interface LengthNeed {
  assembly: string;
  assemblyTitle: string;
  route: string;
  routeTitle: string;
  length: number;
}

export interface LengthProposal {
  /** Route + slack in the assembly that needs the most (mm), and that assembly. */
  needed: number;
  from: LengthNeed;
  /** Every assembly the cable is routed in. */
  needs: LengthNeed[];
  /** The length to write into `Cable_Length` (mm): `needed` rounded up, or the next stock length. Undefined: none long enough. */
  proposed?: number;
  /** As it would go into the field: "320 mm". */
  value?: string;
  /** The cable's `Cable_Length` now (mm), and as written. */
  current?: number;
  currentText?: string;
  /** For a bought cable, its stock lengths (mm), and whether one is long enough. */
  stock?: number[];
  /** Does the proposal differ from the field? (The card shows only when it does.) */
  differs: boolean;
  /** "warn": the cable is too short (or no stock length is long enough); "note": far too long; "ok": fine as it is; "none": no length yet. */
  level: "ok" | "note" | "warn" | "none";
  text: string;
}

const roundUp = (v: number, step = LENGTH_STEP) => Math.ceil(v / step - 1e-9) * step;

/**
 * The length to propose for a cable from its routes. `current` is its `Cable_Length` as written (may be absent or
 * unreadable); `stock` the stock lengths of a bought cable (empty: cut to length).
 */
export function proposeCableLength(needs: readonly LengthNeed[], opts: { current?: string; stock?: readonly number[]; bought?: boolean; cable?: string } = {}): LengthProposal {
  if (!needs.length) throw new Error(`${opts.cable ?? "the cable"} isn't routed in any assembly: route it first (route.set)`);
  const from = needs.reduce((a, b) => (b.length > a.length ? b : a));
  const needed = from.length;
  const stock = opts.stock?.length ? [...opts.stock].sort((a, b) => a - b) : undefined;
  const proposed = stock ? stock.find((s) => s >= needed - 1e-6) : roundUp(needed);
  const current = parseLength(opts.current);
  const name = opts.cable ?? "The cable";
  const where = needs.length > 1 ? `the longest of ${needs.length} assemblies, in ${from.assemblyTitle}` : `in ${from.assemblyTitle}`;
  const need = `${name}'s route needs ${mm(needed, 1)} mm (route + slack, ${where})`;
  const pick = proposed === undefined ? `none of its stock lengths (${stock!.map((s) => mm(s, 0)).join(", ")} mm) is long enough` : stock ? `the next stock length is ${mm(proposed, 0)} mm` : `rounded up: ${mm(proposed, 0)} mm`;
  let level: LengthProposal["level"], verdict: string;
  if (current === undefined) {
    level = opts.current?.trim() ? "warn" : "none";
    verdict = opts.current?.trim() ? `Cable_Length "${opts.current}" doesn't read as a length` : "it has no Cable_Length yet";
  } else if (current < needed - 1e-6) {
    level = "warn";
    verdict = `Cable_Length ${opts.current} is ${mm(needed - current, 1)} mm too short`;
  } else if (current - needed > Math.max(TOO_LONG_MM, TOO_LONG_FRACTION * needed) && !(stock && proposed !== undefined && current <= proposed)) {
    level = "note";
    verdict = `Cable_Length ${opts.current} is ${mm(current - needed, 1)} mm longer than it needs`;
  } else {
    level = "ok";
    verdict = `Cable_Length ${opts.current} is long enough`;
  }
  if (proposed === undefined) level = "warn";
  const differs = level !== "ok" && proposed !== undefined && (current === undefined || Math.abs(current - proposed) > 1e-6);
  const value = proposed !== undefined ? `${mm(proposed, 0)} mm` : undefined;
  const text = `${need}; ${verdict}. ${differs ? `Proposed: ${value} (${pick}).` : proposed === undefined ? `${pick[0]!.toUpperCase()}${pick.slice(1)}: a longer cable or a cut one is needed.` : "Nothing to change."}`;
  return {
    needed, from, needs: [...needs], ...(proposed !== undefined ? { proposed, value } : {}),
    ...(current !== undefined ? { current } : {}), ...(opts.current !== undefined ? { currentText: opts.current } : {}),
    ...(stock ? { stock } : {}), differs, level, text,
  };
}

// ── The drive sweep ────────────────────────────────────────────────────────────────────────────────────────

/** One step of a drive: the route as it re-fits there. */
export interface RouteDriveStep {
  value: number;
  /** The longest run between two ends there (mm), without slack. */
  longest: number;
  /** The cut length minus that run (mm): what's left to spare. Negative: the cable is pulled tight and too short. */
  slack: number;
  /** The tightest corner there (mm), and where. */
  bend: number;
  bendAt?: string;
  /** Did every corner keep the minimum bend radius? */
  bendOk: boolean;
  /** The mates held there (a drive that can't reach a value says so). */
  holds: boolean;
}

export interface RouteDriveReport {
  route: string;
  title: string;
  label: string;
  unit: string;
  /** The length the cable is (mm): its `Cable_Length` when read, else the route's length where the parts are now. */
  cut: number;
  cutFrom: string;
  minBend: number;
  steps: RouteDriveStep[];
  tightest: { value: number; slack: number; longest: number };
  smallestBend: { value: number; radius: number; at?: string };
  /** What the cable runs into over the travel (kb-niulang fills it from the clash sweep's mesh check). */
  clashes: { with: string; alias: string; ranges: [number, number][] }[];
  clashChecked: boolean;
  text: string;
}

/** The tightest corner of a route as it stands, and its branch point. */
export function tightestBend(g: RouteGeometry): { radius: number; at?: string } {
  let best: { radius: number; at?: string } = { radius: Infinity };
  for (const b of g.branches) if (b.tightest !== undefined && b.tightest < best.radius) best = { radius: b.tightest, at: b.id };
  return best;
}

/** One drive step from a route's geometry there. */
export function driveStep(value: number, g: RouteGeometry, cut: number, holds = true): RouteDriveStep {
  const t = tightestBend(g);
  const bend = Number.isFinite(t.radius) ? t.radius : g.bendRadius.min;
  return { value, longest: g.length.longest, slack: cut - g.length.longest, bend, ...(t.at ? { bendAt: t.at } : {}), bendOk: bend >= g.bendRadius.min - 1e-6, holds };
}

/** The steps summed up in words: the tightest slack, the smallest bend, what it runs into. */
export function routeDriveReport(r: Omit<RouteDriveReport, "tightest" | "smallestBend" | "text">): RouteDriveReport {
  if (!r.steps.length) throw new Error("a drive sweep needs at least one step");
  const tight = r.steps.reduce((a, b) => (b.slack < a.slack ? b : a));
  const bend = r.steps.reduce((a, b) => (b.bend < a.bend ? b : a));
  const at = (v: number) => `${mm(v, r.unit === "°" ? 1 : 2)}${r.unit === "°" ? "°" : " mm"}`;
  const parts = [`${r.title} over ${r.label} (${at(r.steps[0]!.value)} → ${at(r.steps[r.steps.length - 1]!.value)}, ${r.steps.length} steps), cut to ${mm(r.cut, 1)} mm (${r.cutFrom}).`];
  parts.push(tight.slack < -1e-6
    ? `Too short: at ${at(tight.value)} it needs ${mm(tight.longest, 1)} mm, ${mm(-tight.slack, 1)} mm more than it has; give it a service loop or a longer cut.`
    : `Tightest slack ${mm(tight.slack, 1)} mm at ${at(tight.value)} (the run there is ${mm(tight.longest, 1)} mm).`);
  parts.push(bend.bend < r.minBend - 1e-6
    ? `Smallest bend radius ${mm(bend.bend, 1)} mm at ${at(bend.value)}${bend.bendAt ? ` (branch ${bend.bendAt})` : ""}, tighter than the ${mm(r.minBend, 1)} mm minimum.`
    : `Smallest bend radius ${mm(bend.bend, 1)} mm at ${at(bend.value)}: every corner keeps the ${mm(r.minBend, 1)} mm minimum all the way.`);
  const broken = r.steps.filter((s) => !s.holds);
  if (broken.length) parts.push(`The mates don't hold at ${broken.map((s) => at(s.value)).join(", ")}: those steps are where the drive left the parts.`);
  if (!r.clashChecked) parts.push("Clashes weren't checked (no bodies, or the engine is off).");
  else if (!r.clashes.length) parts.push("It runs into nothing over the travel (mesh check, leads out of the connectors left out).");
  else parts.push(`It runs into ${r.clashes.map((c) => `${c.alias} at ${c.ranges.map(([a, b]) => (a === b ? at(a) : `${at(a)}–${at(b)}`)).join(", ")}`).join("; ")} (mesh check).`);
  return {
    ...r,
    tightest: { value: tight.value, slack: tight.slack, longest: tight.longest },
    smallestBend: { value: bend.value, radius: bend.bend, ...(bend.bendAt ? { at: bend.bendAt } : {}) },
    text: parts.join(" "),
  };
}

/** Runs of steps where `on` is true, as [first value, last value]. */
export function runsOf(values: readonly number[], on: readonly boolean[]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < on.length; i++) if (on[i] && !on[i - 1]) {
    let j = i;
    while (on[j + 1]) j++;
    out.push([values[i]!, values[j]!]);
  }
  return out;
}

// ── The cable as a mesh, for the clash sweep's fast check ─────────────────────────────────────────────────

/** Points along a branch's centreline (arcs in `perArc` pieces), with the distance along it at each. */
export function centrelinePoints(segments: readonly RouteSegment[], perArc = 6): { p: Vec3; s: number }[] {
  const out: { p: Vec3; s: number }[] = [];
  let s = 0;
  const push = (p: Vec3) => {
    const last = out[out.length - 1];
    if (last) s += dist(last.p, p);
    if (!last || dist(last.p, p) > 1e-9) out.push({ p, s });
  };
  for (const g of segments) {
    if (!out.length) push(g.from);
    if (g.kind === "line") push(g.to);
    else {
      const u = sub(g.from, g.center), w = sub(g.to, g.center);
      const sin = Math.sin(g.angle);
      const v = sin > 1e-9 ? scale(sub(w, scale(u, Math.cos(g.angle))), 1 / sin) : u;
      for (let k = 1; k <= perArc; k++) {
        const t = (g.angle * k) / perArc;
        push(add(g.center, add(scale(u, Math.cos(t)), scale(v, Math.sin(t)))));
      }
    }
  }
  return out;
}

/**
 * The cable as triangles (a tube of `sides` faces per run, each branch at its bundle diameter), for the clash sweep's
 * mesh check (Niulang D0092). `trim` leaves out the first / last mm of a branch that starts / ends at a mated end: the
 * lead runs out of its connector, which it always touches (the connector and what it plugs into are the mate's, not
 * the route's, to check).
 */
export function tubeMesh(g: RouteGeometry, trim: (end: string) => number, sides = 8): { position: number[]; index: number[] } {
  const position: number[] = [], index: number[] = [];
  for (const b of g.branches) {
    const pts = centrelinePoints(b.segments);
    if (pts.length < 2) continue;
    const total = pts[pts.length - 1]!.s;
    const a = trim(b.from), z = total - trim(b.to);
    if (z - a <= 1e-6) continue;
    // The kept stretch [a, z], cut where it starts and ends inside a run.
    const at = (sv: number): Vec3 => {
      for (let i = 1; i < pts.length; i++) if (pts[i]!.s >= sv - 1e-9) {
        const p0 = pts[i - 1]!, p1 = pts[i]!;
        const t = p1.s === p0.s ? 0 : (sv - p0.s) / (p1.s - p0.s);
        return add(p0.p, scale(sub(p1.p, p0.p), t));
      }
      return pts[pts.length - 1]!.p;
    };
    const kept = [at(a), ...pts.filter((x) => x.s > a + 1e-6 && x.s < z - 1e-6).map((x) => x.p), at(z)];
    const r = b.diameter / 2;
    for (let i = 1; i < kept.length; i++) {
      const p0 = kept[i - 1]!, p1 = kept[i]!;
      const d = sub(p1, p0);
      if (len(d) < 1e-9) continue;
      const n1 = perpendicular(norm(d)), n2 = norm(cross(norm(d), n1));
      const base = position.length / 3;
      for (const p of [p0, p1]) for (let k = 0; k < sides; k++) {
        const t = (2 * Math.PI * k) / sides;
        const q = add(p, add(scale(n1, r * Math.cos(t)), scale(n2, r * Math.sin(t))));
        position.push(q[0], q[1], q[2]);
      }
      for (let k = 0; k < sides; k++) {
        const k1 = (k + 1) % sides;
        index.push(base + k, base + k1, base + sides + k, base + k1, base + sides + k1, base + sides + k);
      }
      // Caps, so the tube is closed (the fast check tests triangles; an open tube end inside a body still crosses it).
      for (const [ring, flip] of [[base, true], [base + sides, false]] as const) for (let k = 1; k < sides - 1; k++) index.push(...(flip ? [ring, ring + k + 1, ring + k] : [ring, ring + k, ring + k + 1]));
    }
  }
  return { position, index };
}
