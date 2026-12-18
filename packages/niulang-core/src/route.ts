/**
 * Cable routes in an assembly (Qixi Q0025, batch 33 n1; Ben's N-cables answers of 2026-12-11). Portable (Zhinü D0019).
 *
 * A route is a line of the assembly view (`views/assembly/assembly.jsonl`, kind `route`, assembly format v3): **the
 * route lives in the assembly the cable is installed in**, not in the cable cell (Ben: "yes on 1"). It names the cable
 * cell (`cable`), and is a **tree**:
 *
 *   - `ends`: one per connector of the cable cell (`id` = the connector's reference in the cable's schematic, "J1"),
 *     each mated to where it plugs in in this assembly (`at`: an instance's ref, as a mate's end), or left free
 *     (`point`) until it is;
 *   - `points`: waypoints, free (`at`, assembly mm) or pinned to an instance's face, axis or corner (`on`, with an
 *     `offset` along its normal), and breakouts (a point where three or more branches meet: nothing else marks them);
 *   - `branches`: each a `path` of ids, from an end or a breakout to an end or a breakout through waypoints.
 *
 * So a straight lead, a Y and a 5-way harness are one shape (Ben: "just want make sure Y harness isn't baked in as a
 * specific thing"): there is no "Y" kind. Nothing here is electrical either (Ben: "seems to generalize to not just
 * electrical but also plumbing, pneumatics"): the route has ends, waypoints, a bend radius and a profile; what flows in
 * it comes from the cell (`CableSpec`: conductors for a cable).
 *
 * The geometry (`routeGeometry`) is plain code: each branch's polyline gets a round corner of the bend radius at every
 * waypoint, as FreeCAD 1.1.4's `DraftGeomUtils.fillet` rounds two lines (Mod/Draft/draftgeoutils/fillets.py
 * `fillet`, lines case: dToCenter = r / sin(α/2), dToTangent = √(dToCenter² − r²)), applied along a wire as
 * `filletWire` does (the same file) and as Arch Rebar rounds its bars before sweeping (Mod/BIM/ArchRebar.py,
 * `Rounding`). Where FreeCAD gives up ("radius value … is too high") we round with the largest radius that fits and
 * say so in a finding, so a route always builds. Lengths are the centreline's: lines plus arcs (r·θ). The OCCT sweep
 * of the profile along it is the engine's `routeSweep` (occt-worker.ts).
 */
import { z } from "zod";
import { type Vec3, Provenance } from "./format.ts";
import { add, cross, dist, dot, len, mm, norm, scale, sub } from "./geom.ts";

/**
 * The route line's own version inside assembly format v3 (D0013). 2 (batch 33 n2): `state` (an agent's route in
 * Manual mode is a proposal a person keeps or drops) and `lengthProposal` (the length proposed for the cable's
 * `Cable_Length`, and what became of it). A v1 line reads as v2, kept, with no proposal (`upgradeRouteLine`).
 */
export const ROUTE_SCHEMA_VERSION = 2;

const V3 = z.tuple([z.number(), z.number(), z.number()]);
/** Where on an instance: a mate's end (`ref:<id>`, `hole:<designator>`, `face:top` …; mates.ts `resolveEnd`). */
const OnInstance = z.object({ instance: z.string(), ref: z.string() });

export const RouteEnd = z.object({
  /** The cable cell's connector this end is ("J1"): its reference in the cable's schematic. */
  id: z.string(),
  /** Where it plugs in: an instance's mating face or axis in this assembly. The cable leaves along its normal. */
  at: OnInstance.optional(),
  /** Not plugged in yet: a free point (assembly mm). A finding says so. */
  point: V3.optional(),
  /** Leave the other way along the face's normal or axis (an axis has no outside). */
  flip: z.boolean().optional(),
  /** How far (mm) the cable runs straight out of the connector to its first corner; default 1.5 × the bend radius (FITTED). */
  lead: z.number().nonnegative().optional(),
});
export type RouteEnd = z.infer<typeof RouteEnd>;

export const RoutePoint = z.object({
  id: z.string(),
  /** A free waypoint, assembly mm. */
  at: V3.optional(),
  /** Pinned to an instance's face, axis or corner; `offset` mm along the face's normal (or the axis). */
  on: OnInstance.extend({ offset: z.number().optional() }).optional(),
});
export type RoutePoint = z.infer<typeof RoutePoint>;

/**
 * The most a route may have (batch 33 review fix 7): enough for any harness drawn by hand or by an agent, few enough
 * that route.get / route.drive (200 frames of geometry, mesh and BVH) and the engine's sweep stay quick. A route line
 * with more doesn't read.
 */
export const ROUTE_LIMITS = { points: 500, branches: 64, ends: 64, path: 500 } as const;

export const RouteBranch = z.object({
  id: z.string(),
  /** Ids in order: an end or a breakout, waypoints, an end or a breakout. */
  path: z.array(z.string()).min(2).max(ROUTE_LIMITS.path),
});
export type RouteBranch = z.infer<typeof RouteBranch>;

/** What is swept along the route, when the cable cell doesn't say (or to override it). All mm. */
export const RouteProfile = z.object({
  /** Each conductor's wire size: "26 AWG", "0.5 mm²". */
  gauge: z.string().optional(),
  /** Each conductor's outside diameter over its insulation (overrides gauge + insulation). */
  conductorOd: z.number().positive().optional(),
  /** Insulation wall on each conductor; default 0.4 mm (FITTED: UL1007's 0.38 mm nominal wall, rounded). */
  insulation: z.number().nonnegative().optional(),
  /** An overall sleeve or jacket (braid, heat shrink, a tube's wall): its wall, and what it is. */
  sleeve: z.object({ wall: z.number().nonnegative(), name: z.string().optional() }).optional(),
  /** How many conductors run the whole route, when no cable cell says (loose leads); default 1. */
  conductors: z.number().int().positive().optional(),
  /** The bundle's outside diameter outright (overrides everything above, every branch). */
  diameter: z.number().positive().optional(),
});
export type RouteProfile = z.infer<typeof RouteProfile>;

/**
 * The length proposed for the cable's `Cable_Length` (Qixi Q0025, batch 33 n2; Ben's answer 2: "proposal, but full
 * auto design can just through with it not get stuck, human can approve later"), kept on the route that needs the
 * most. `state`: "proposed" waits for a person (Keep / Drop); "applied" an agent wrote it (Auto, Zhinü D0380) and it
 * waits for a person to approve (Keep) or undo (Drop); "kept" a person kept or approved it; "dropped" a person
 * dropped it (the same number isn't proposed again).
 */
export const LengthProposalRecord = z.object({
  /** The cable cell, the system cell whose part carries `Cable_Length`, and that part's reference designator. */
  cable: z.string(),
  system: z.string().optional(),
  ref: z.string().optional(),
  /** The part's uuid in the system cell (where the field is written). */
  part: z.string().optional(),
  /** mm, and as written into the field ("320 mm"). */
  proposed: z.number().positive(),
  value: z.string(),
  /** What the field held before (restored on Drop after an agent applied it). */
  was: z.string().optional(),
  /** Route + slack where it needs the most, and which assembly. */
  needed: z.number().nonnegative(),
  from: z.string(),
  level: z.enum(["ok", "note", "warn", "none"]),
  text: z.string(),
  state: z.enum(["proposed", "applied", "kept", "dropped"]),
  by: z.string(),
  at: z.string(),
  decidedBy: z.string().optional(),
  decidedAt: z.string().optional(),
});
export type LengthProposalRecord = z.infer<typeof LengthProposalRecord>;

export const Route = z.object({
  id: z.string(),
  kind: z.literal("route"),
  // v1 (batch 33 n1) reads as v2: nothing in it changed meaning (D0013).
  schemaVersion: z.union([z.literal(1), z.literal(ROUTE_SCHEMA_VERSION)]).default(ROUTE_SCHEMA_VERSION).transform(() => ROUTE_SCHEMA_VERSION),
  /** Readable: "W1 leads". */
  title: z.string(),
  /**
   * The cable cell's id (a cell whose parts are connectors wired to each other, Zhinü `isCableDesign`). Left out for
   * loose wires that aren't a cell of their own (a bought part's leads, the approved solenoid tree's route "leads"):
   * the profile says how many conductors then.
   */
  cable: z.string().optional(),
  /** Its reference designator in this assembly, when it has one ("W1"). */
  ref: z.string().optional(),
  ends: z.array(RouteEnd).min(1).max(ROUTE_LIMITS.ends),
  points: z.array(RoutePoint).max(ROUTE_LIMITS.points).default([]),
  branches: z.array(RouteBranch).min(1).max(ROUTE_LIMITS.branches),
  /** The smallest centreline bend radius (mm) the cable may take; default 6 × the bundle's diameter (FITTED). */
  bendRadius: z.number().positive().optional(),
  /** Extra length on top of the route (service loops, dressing): mm and / or percent of the route. */
  slack: z.object({ mm: z.number().nonnegative().optional(), percent: z.number().nonnegative().optional() }).optional(),
  profile: RouteProfile.optional(),
  /** v2: "proposed" while an agent's route (Manual mode, Zhinü D0041 / D0380) waits for a person; "kept" otherwise. */
  state: z.enum(["kept", "proposed"]).default("kept"),
  /** v2: the length proposed for the cable's `Cable_Length` from this route, and what became of it. */
  lengthProposal: LengthProposalRecord.optional(),
  about: z.array(z.record(z.string(), z.unknown())).default([]),
  provenance: Provenance.optional(),
});
export type Route = z.infer<typeof Route>;

/** A stored route line at this version (a v1 line: schemaVersion 2, kept, no proposal). Idempotent. */
export function upgradeRouteLine(line: Record<string, unknown>): Record<string, unknown> {
  if (line.kind !== "route" || line.schemaVersion === ROUTE_SCHEMA_VERSION) return line;
  if (line.schemaVersion !== undefined && line.schemaVersion !== 1) throw new Error(`route ${String(line.id)} is version ${String(line.schemaVersion)}, newer than this build reads (${ROUTE_SCHEMA_VERSION})`);
  return { ...line, schemaVersion: ROUTE_SCHEMA_VERSION };
}
/** What a caller gives (route.set): ids, kind and version filled in. */
export type RouteDraft = Omit<z.input<typeof Route>, "id" | "kind" | "schemaVersion" | "about" | "provenance" | "state" | "lengthProposal"> & { id?: string };

// ── What flows in it: the cable cell's conductors ─────────────────────────────────────────────────────────

/** A cable cell's conductors (its schematic's nets between its connectors), read by the host. */
export interface CableSpec {
  /** Each conductor: its name (the net), the connectors it reaches ("J1", "J2"), its size when the cell says. */
  conductors: { name: string; connectors: string[]; gauge?: string; od?: number }[];
  /** Where the conductors came from, in words ("the cable cell's schematic, 2 nets"). */
  source: string;
}

/** The default insulation wall (mm): FITTED, UL1007's 0.38 mm (0.015 in) nominal wall rounded up. */
export const DEFAULT_INSULATION = 0.4;
/** A conductor's outside diameter when nothing says its size (mm): FITTED, a 24 AWG hook-up wire. */
export const DEFAULT_CONDUCTOR_OD = 1.3;
/** The bend radius when the route doesn't give one: this many bundle diameters (FITTED: harness rules of thumb say 6–10×). */
export const DEFAULT_BEND_FACTOR = 6;
/** The straight run out of a connector when the end doesn't give one: this many bend radii (FITTED). */
export const DEFAULT_LEAD_FACTOR = 1.5;

/**
 * A wire size's copper diameter (mm): "26 AWG" by the AWG definition, d = 0.127 mm × 92^((36 − n) / 39) (ASTM B258;
 * "0000" … "0" as −3 … 0); "0.5 mm²" (or "mm2", "sq mm") as a round conductor of that area. Undefined if it can't read it.
 */
export function gaugeDiameter(gauge: string): number | undefined {
  const g = gauge.trim().toLowerCase();
  const awg = /^(?:awg\s*)?(\d{1,2}|0{1,4}|[1-4]\/0)\s*(?:awg|ga)?$/.exec(g);
  if (awg && (/awg|ga/.test(g) || /^\d+$/.test(g))) {
    const s = awg[1]!;
    const n = /^0+$/.test(s) ? 1 - s.length : /\/0$/.test(s) ? 1 - Number(s[0]) : Number(s);
    return 0.127 * 92 ** ((36 - n) / 39);
  }
  const area = /^(\d+(?:\.\d+)?)\s*(?:mm²|mm2|sq\.?\s*mm|mm\^2)$/.exec(g);
  if (area) return 2 * Math.sqrt(Number(area[1]) / Math.PI);
  return undefined;
}

/**
 * The smallest circle holding n equal circles of diameter 1 (n = 1 … 20): the best known packings (E. Specht's
 * tables of circles in a circle, as published; values from memory, FITTED to 4 digits). Past 20: √(n / 0.76), which
 * meets the table at 20 (FITTED).
 */
const PACKING = [1, 2, 2.1547, 2.4142, 2.7013, 3, 3, 3.3048, 3.6131, 3.813, 3.9238, 4.0296, 4.2361, 4.3284, 4.5214, 4.6154, 4.792, 4.8637, 4.8637, 5.1223];
export const bundleFactor = (n: number): number => (n <= 0 ? 0 : n <= PACKING.length ? PACKING[n - 1]! : Math.sqrt(n / 0.76));

/** One conductor's outside diameter from the profile and the cell (mm), and whether it was a default. */
function conductorOd(c: { gauge?: string; od?: number } | undefined, p: RouteProfile | undefined): { od: number; fitted: boolean } {
  if (p?.conductorOd) return { od: p.conductorOd, fitted: false };
  if (c?.od) return { od: c.od, fitted: false };
  const g = c?.gauge ?? p?.gauge;
  const d = g ? gaugeDiameter(g) : undefined;
  if (d !== undefined) return { od: d + 2 * (p?.insulation ?? DEFAULT_INSULATION), fitted: p?.insulation === undefined };
  return { od: DEFAULT_CONDUCTOR_OD, fitted: true };
}

/** A bundle's outside diameter: n conductors packed (the largest of them, so mixed sizes err big) plus the sleeve. */
export function bundleDiameter(n: number, od: number, sleeveWall = 0): number {
  return n <= 0 ? 0 : bundleFactor(n) * od + 2 * sleeveWall;
}

// ── Geometry ──────────────────────────────────────────────────────────────────────────────────────────────

/** A piece of a branch's centreline: a line, or an arc (a round corner) by its start, a point on it, its end. */
export type RouteSegment =
  | { kind: "line"; from: Vec3; to: Vec3; length: number }
  | { kind: "arc"; from: Vec3; mid: Vec3; to: Vec3; center: Vec3; radius: number; angle: number; length: number };

export interface RouteFinding {
  level: "ok" | "note" | "warn";
  /** Which check: an end not mated, a bend tighter than the minimum, a broken tree, conductors unknown, … */
  check: "unmated" | "bend" | "tree" | "conductors" | "point" | "profile";
  text: string;
  /** The end, point or branch it is about. */
  at?: string;
}

export interface RouteBranchGeometry {
  id: string;
  /** The ids it runs between (path's first and last). */
  from: string;
  to: string;
  segments: RouteSegment[];
  /** Centreline length, mm. */
  length: number;
  /** The conductors that run through it (by name), and the bundle's outside diameter there (mm). */
  conductors: string[];
  diameter: number;
  /** The tightest corner on it (mm), if it has any. */
  tightest?: number;
}

export interface RouteGeometry {
  route: string;
  branches: RouteBranchGeometry[];
  /** Breakouts (three or more branches meet), where the sweep puts a ball as big as the biggest branch there. */
  joints: { id: string; at: Vec3; diameter: number }[];
  /** Where each end and point resolved to (assembly mm), and an end's exit direction. */
  places: Record<string, { at: Vec3; dir?: Vec3 }>;
  bendRadius: { min: number; used: number; source: "route" | "default" };
  /**
   * The lengths a tool reads (mm): `route` all branches' centrelines added; `longest` the longest run between two
   * ends; `slack` what the route's slack adds to the longest; `length` = longest + slack, the number to compare with
   * the cable's `Cable_Length`; `ends` each pair of ends; `conductors` each conductor's own run (the part of the tree
   * between the connectors it reaches).
   */
  length: { route: number; longest: number; slack: number; length: number; ends: { a: string; b: string; length: number }[]; conductors: { name: string; length: number }[] };
  findings: RouteFinding[];
  /** One paragraph in words (Zhinü D0009: readable with no model). */
  text: string;
}

/** Resolves an `{instance, ref}` to where it is in the assembly now (mates.ts `endWorld`), or throws in words. */
export type ResolveOn = (on: { instance: string; ref: string }) => { kind: "plane"; p: Vec3; n: Vec3 } | { kind: "axis"; p: Vec3; d: Vec3 } | { kind: "point"; p: Vec3 };

/** Is it a tree (connected, no loops), every end a leaf? Throws in words when the route can't be read at all. */
export function checkTree(r: Pick<Route, "ends" | "points" | "branches">): { findings: RouteFinding[]; degree: Map<string, number> } {
  const findings: RouteFinding[] = [];
  const ends = new Set(r.ends.map((e) => e.id));
  const pts = new Set(r.points.map((p) => p.id));
  const all = new Set([...ends, ...pts]);
  const seen = new Set<string>();
  for (const id of [...r.ends.map((e) => e.id), ...r.points.map((p) => p.id), ...r.branches.map((b) => b.id)]) {
    if (seen.has(id)) throw new Error(`the route uses the id "${id}" twice (ends, points and branches each need their own)`);
    seen.add(id);
  }
  const degree = new Map<string, number>();
  const used = new Map<string, string>();
  for (const b of r.branches) {
    for (const id of b.path) if (!all.has(id)) throw new Error(`branch ${b.id} goes through "${id}", which is neither an end nor a point of the route`);
    const first = b.path[0]!, last = b.path[b.path.length - 1]!;
    if (first === last) throw new Error(`branch ${b.id} starts and ends at ${first}: a route is a tree, without loops`);
    for (const id of b.path.slice(1, -1)) {
      if (ends.has(id)) throw new Error(`branch ${b.id} passes through the end ${id}: an end is where a branch stops`);
      if (used.has(id)) throw new Error(`the waypoint ${id} is on branches ${used.get(id)} and ${b.id}: to split there, end both branches at it (a breakout)`);
      used.set(id, b.id);
    }
    for (const id of [first, last]) degree.set(id, (degree.get(id) ?? 0) + 1);
  }
  for (const [id, b] of used) if (degree.has(id)) throw new Error(`${id} is a waypoint of branch ${b} and where another branch stops: end ${b} there too, so it is a breakout`);
  for (const e of r.ends) {
    const d = degree.get(e.id) ?? 0;
    if (d === 0) findings.push({ level: "warn", check: "tree", text: `End ${e.id} isn't on any branch.`, at: e.id });
    if (d > 1) throw new Error(`end ${e.id} is where ${d} branches stop: an end takes one; split at a point before it (a breakout)`);
  }
  // Connected and without loops: a tree over the branch endpoints has one branch fewer than it has nodes.
  const nodes = [...degree.keys()];
  const parent = new Map(nodes.map((n) => [n, n] as const));
  const find = (x: string): string => (parent.get(x) === x ? x : find(parent.get(x)!));
  for (const b of r.branches) {
    const a = find(b.path[0]!), c = find(b.path[b.path.length - 1]!);
    if (a === c) throw new Error(`branch ${b.id} closes a loop (${b.path[0]} and ${b.path[b.path.length - 1]} are already joined): a route is a tree`);
    parent.set(a, c);
  }
  const roots = new Set(nodes.map(find));
  if (roots.size > 1) findings.push({ level: "warn", check: "tree", text: `The route is in ${roots.size} pieces that don't join: join them at a breakout.` });
  for (const [id, d] of degree) if (pts.has(id) && d === 1) findings.push({ level: "warn", check: "tree", text: `Branch stops at ${id}, which is a point, not an end: it leads nowhere.`, at: id });
  return { findings, degree };
}

/** Which ends lie on each side of each branch (the tree cut at it). */
function sidesOf(r: Pick<Route, "ends" | "branches">): Map<string, Set<string>> {
  const adj = new Map<string, { to: string; branch: string }[]>();
  for (const b of r.branches) {
    const a = b.path[0]!, c = b.path[b.path.length - 1]!;
    (adj.get(a) ?? adj.set(a, []).get(a)!).push({ to: c, branch: b.id });
    (adj.get(c) ?? adj.set(c, []).get(c)!).push({ to: a, branch: b.id });
  }
  const endIds = new Set(r.ends.map((e) => e.id));
  const out = new Map<string, Set<string>>();
  for (const b of r.branches) {
    // The ends reachable from the branch's first node without crossing it.
    const start = b.path[0]!;
    const seen = new Set([start]);
    const stack = [start];
    while (stack.length) {
      const n = stack.pop()!;
      for (const e of adj.get(n) ?? []) if (e.branch !== b.id && !seen.has(e.to)) (seen.add(e.to), stack.push(e.to));
    }
    out.set(b.id, new Set([...seen].filter((x) => endIds.has(x))));
  }
  return out;
}

/**
 * The route's centreline, bundle sizes and lengths. `resolve` places ends and pinned points (it throws in words for
 * a missing instance or ref; that becomes a finding and the end or point is left out of the route's length).
 */
export function routeGeometry(route: Route, resolve: ResolveOn, cable?: CableSpec): RouteGeometry {
  const { findings } = checkTree(route);
  const places: RouteGeometry["places"] = {};

  // ── Bundles: which conductors run through each branch, and how big it is there.
  const sides = sidesOf(route);
  const endIds = route.ends.map((e) => e.id);
  const conductors = cable?.conductors ?? [];
  const loose = route.profile?.conductors ?? 1;
  if (!cable) findings.push({ level: "note", check: "conductors", text: `${route.cable ? "The cable cell's conductors weren't read" : "No cable cell"}, so each branch is ${route.profile?.diameter ? `${mm(route.profile.diameter, 1)} mm (the profile's diameter)` : `${loose} conductor${loose === 1 ? "" : "s"} thick (the profile's count)`}.` });
  else {
    const missing = [...new Set(conductors.flatMap((c) => c.connectors))].filter((c) => !endIds.includes(c));
    if (missing.length) findings.push({ level: "warn", check: "unmated", text: `The cable has connector${missing.length > 1 ? "s" : ""} ${missing.join(", ")} with no end in this route.` });
    const extra = endIds.filter((e) => !conductors.some((c) => c.connectors.includes(e)));
    if (extra.length && conductors.length) findings.push({ level: "warn", check: "unmated", text: `End${extra.length > 1 ? "s" : ""} ${extra.join(", ")} ${extra.length > 1 ? "aren't" : "isn't"} a connector of the cable cell that any conductor reaches.` });
  }
  let anyFitted = false;
  const branchBundle = new Map<string, { names: string[]; diameter: number }>();
  for (const b of route.branches) {
    const left = sides.get(b.id)!;
    const through = conductors.filter((c) => {
      const ends = c.connectors.filter((x) => endIds.includes(x));
      return ends.some((x) => left.has(x)) && ends.some((x) => !left.has(x));
    });
    let diameter: number;
    if (route.profile?.diameter) diameter = route.profile.diameter;
    else {
      const ods = (through.length ? through : [undefined]).map((c) => conductorOd(c, route.profile));
      if (ods.some((o) => o.fitted)) anyFitted = true;
      diameter = bundleDiameter(cable ? Math.max(1, through.length) : loose, Math.max(...ods.map((o) => o.od)), route.profile?.sleeve?.wall ?? 0);
    }
    branchBundle.set(b.id, { names: through.map((c) => c.name), diameter });
  }
  if (anyFitted && !route.profile?.diameter) findings.push({ level: "note", check: "profile", text: `Wire size ${route.profile?.gauge || conductors.some((c) => c.gauge) ? "insulation" : "and insulation"} not given, so FITTED: ${route.profile?.gauge || conductors.some((c) => c.gauge) ? `a ${DEFAULT_INSULATION} mm wall` : `${DEFAULT_CONDUCTOR_OD} mm over each conductor (24 AWG hook-up wire)`}. Give the profile's gauge${route.profile?.gauge ? "'s insulation" : ""} to size it.` });
  const maxDiameter = Math.max(...[...branchBundle.values()].map((x) => x.diameter));
  const bend = route.bendRadius ? { min: route.bendRadius, source: "route" as const } : { min: DEFAULT_BEND_FACTOR * maxDiameter, source: "default" as const };

  // ── Where each end and point is.
  const exit = new Map<string, Vec3>();
  const endOf = new Map(route.ends.map((e) => [e.id, e] as const));
  for (const e of route.ends) {
    if (e.at) {
      try {
        const g = resolve(e.at);
        places[e.id] = { at: g.p };
        if (g.kind !== "point") {
          const d = norm(scale(g.kind === "plane" ? g.n : g.d, e.flip ? -1 : 1));
          places[e.id]!.dir = d;
          exit.set(e.id, d);
        }
      } catch (err) {
        findings.push({ level: "warn", check: "unmated", text: `End ${e.id}: ${(err as Error).message}.`, at: e.id });
        if (e.point) places[e.id] = { at: e.point };
      }
    } else if (e.point) {
      places[e.id] = { at: e.point };
      findings.push({ level: "note", check: "unmated", text: `End ${e.id} isn't plugged in yet (a free point): mate it to its connector.`, at: e.id });
    } else findings.push({ level: "warn", check: "unmated", text: `End ${e.id} has no place: give it a connector to plug into.`, at: e.id });
  }
  for (const p of route.points) {
    if (p.on) {
      try {
        const g = resolve(p.on);
        const off = p.on.offset ?? 0;
        places[p.id] = { at: g.kind === "plane" ? add(g.p, scale(norm(g.n), off)) : g.kind === "axis" ? add(g.p, scale(norm(g.d), off)) : g.p };
      } catch (err) {
        findings.push({ level: "warn", check: "point", text: `Point ${p.id}: ${(err as Error).message}.`, at: p.id });
        if (p.at) places[p.id] = { at: p.at };
      }
    } else if (p.at) places[p.id] = { at: p.at };
    else findings.push({ level: "warn", check: "point", text: `Point ${p.id} has no place (neither \`at\` nor \`on\`).`, at: p.id });
  }

  // ── Each branch: its polyline (an end's lead first), round corners, length.
  let tightestAll = Infinity;
  const branches: RouteBranchGeometry[] = [];
  for (const b of route.branches) {
    const ids = b.path.filter((id) => places[id]);
    const pts: { p: Vec3; id: string }[] = ids.map((id) => ({ p: places[id]!.at, id }));
    const leadOf = (id: string) => endOf.get(id)?.lead ?? DEFAULT_LEAD_FACTOR * bend.min;
    // An end with a direction runs straight out first: a corner point `lead` mm along it.
    const first = b.path[0]!, last = b.path[b.path.length - 1]!;
    if (pts.length && pts[0]!.id === first && exit.has(first) && leadOf(first) > 0) pts.splice(1, 0, { p: add(pts[0]!.p, scale(exit.get(first)!, leadOf(first))), id: `${first} lead` });
    if (pts.length > 1 && pts[pts.length - 1]!.id === last && exit.has(last) && leadOf(last) > 0) pts.splice(pts.length - 1, 0, { p: add(pts[pts.length - 1]!.p, scale(exit.get(last)!, leadOf(last))), id: `${last} lead` });
    // Points on top of each other add nothing.
    const poly = pts.filter((x, i) => i === 0 || dist(x.p, pts[i - 1]!.p) > 1e-6);
    const bundle = branchBundle.get(b.id)!;
    if (poly.length < 2) {
      findings.push({ level: "warn", check: "point", text: `Branch ${b.id} has fewer than two places to run between, so it has no shape yet.`, at: b.id });
      branches.push({ id: b.id, from: first, to: last, segments: [], length: 0, conductors: bundle.names, diameter: bundle.diameter });
      continue;
    }
    const f = filletPolyline(poly.map((x) => x.p), bend.min);
    for (const c of f.tight) {
      const where = poly[c.index]!.id;
      findings.push({ level: "warn", check: "bend", text: `Branch ${b.id} bends at ${where} with a ${mm(c.radius, 1)} mm radius, tighter than the ${mm(bend.min, 1)} mm minimum: the runs beside it are too short (move ${where}, or lengthen them).`, at: where });
    }
    for (const c of f.reversals) findings.push({ level: "warn", check: "bend", text: `Branch ${b.id} turns straight back at ${poly[c]!.id}: a cable can't fold back on itself there.`, at: poly[c]!.id });
    const length = f.segments.reduce((s, x) => s + x.length, 0);
    const radii = f.segments.filter((x): x is Extract<RouteSegment, { kind: "arc" }> => x.kind === "arc").map((x) => x.radius);
    const tightest = radii.length ? Math.min(...radii) : undefined;
    if (tightest !== undefined) tightestAll = Math.min(tightestAll, tightest);
    branches.push({ id: b.id, from: first, to: last, segments: f.segments, length, conductors: bundle.names, diameter: bundle.diameter, ...(tightest !== undefined ? { tightest } : {}) });
  }

  // ── Breakouts.
  const counts = new Map<string, number>();
  for (const b of route.branches) for (const id of [b.path[0]!, b.path[b.path.length - 1]!]) counts.set(id, (counts.get(id) ?? 0) + 1);
  const joints = [...counts].filter(([id, n]) => n >= 2 && !endOf.has(id) && places[id]).map(([id]) => ({ id, at: places[id]!.at, diameter: Math.max(...branches.filter((b) => b.from === id || b.to === id).map((b) => b.diameter)) }));

  // ── Lengths along the tree.
  const blen = new Map(branches.map((b) => [b.id, b.length] as const));
  const adj = new Map<string, { to: string; length: number; branch: string }[]>();
  for (const b of route.branches) {
    const a = b.path[0]!, c = b.path[b.path.length - 1]!, l = blen.get(b.id) ?? 0;
    (adj.get(a) ?? adj.set(a, []).get(a)!).push({ to: c, length: l, branch: b.id });
    (adj.get(c) ?? adj.set(c, []).get(c)!).push({ to: a, length: l, branch: b.id });
  }
  /** Distances and the branches on the way, from one node to every node it reaches. */
  const walk = (from: string) => {
    const out = new Map<string, { d: number; via: string[] }>([[from, { d: 0, via: [] }]]);
    const stack = [from];
    while (stack.length) {
      const n = stack.pop()!;
      for (const e of adj.get(n) ?? []) if (!out.has(e.to)) (out.set(e.to, { d: out.get(n)!.d + e.length, via: [...out.get(n)!.via, e.branch] }), stack.push(e.to));
    }
    return out;
  };
  const pairs: { a: string; b: string; length: number }[] = [];
  const placedEnds = route.ends.filter((e) => counts.has(e.id)).map((e) => e.id);
  for (let i = 0; i < placedEnds.length; i++) {
    const w = walk(placedEnds[i]!);
    for (let j = i + 1; j < placedEnds.length; j++) {
      const t = w.get(placedEnds[j]!);
      if (t) pairs.push({ a: placedEnds[i]!, b: placedEnds[j]!, length: t.d });
    }
  }
  const condLengths = conductors.map((c) => {
    const ends = c.connectors.filter((x) => counts.has(x));
    if (ends.length < 2) return { name: c.name, length: 0 };
    const w = walk(ends[0]!);
    const used = new Set(ends.slice(1).flatMap((x) => w.get(x)?.via ?? []));
    return { name: c.name, length: [...used].reduce((s, b) => s + (blen.get(b) ?? 0), 0) };
  });
  const total = branches.reduce((s, b) => s + b.length, 0);
  const longest = pairs.length ? Math.max(...pairs.map((p) => p.length)) : total;
  const slack = (route.slack?.mm ?? 0) + (longest * (route.slack?.percent ?? 0)) / 100;

  const usedBend = Number.isFinite(tightestAll) ? tightestAll : bend.min;
  if (!findings.some((f) => f.check === "bend") && Number.isFinite(tightestAll)) findings.push({ level: "ok", check: "bend", text: `Every corner is at the ${mm(bend.min, 1)} mm bend radius${bend.source === "default" ? ` (${DEFAULT_BEND_FACTOR} × the ${mm(maxDiameter, 2)} mm bundle, FITTED: give the cable's own minimum)` : ""}.` });
  const geo: Omit<RouteGeometry, "text"> = {
    route: route.id,
    branches,
    joints,
    places,
    bendRadius: { min: bend.min, used: usedBend, source: bend.source },
    length: { route: total, longest, slack, length: longest + slack, ends: pairs, conductors: condLengths },
    findings,
  };
  return { ...geo, text: routeText(route, geo) };
}

/** The route in words: its length first (the number tools want), then its shape and what to look at. */
export function routeText(route: Pick<Route, "title" | "ref" | "ends" | "branches">, g: Omit<RouteGeometry, "text">): string {
  const name = route.ref ? `${route.ref} (${route.title})` : route.title;
  const L = g.length;
  const parts = [`${name}: ${mm(L.length, 1)} mm long${L.slack > 0 ? ` (${mm(L.longest, 1)} mm route + ${mm(L.slack, 1)} mm slack)` : ""}, ${route.ends.length} end${route.ends.length === 1 ? "" : "s"}, ${route.branches.length} branch${route.branches.length === 1 ? "" : "es"}${g.joints.length ? `, breakout${g.joints.length > 1 ? "s" : ""} at ${g.joints.map((j) => j.id).join(", ")}` : ""}.`];
  if (L.ends.length > 1) parts.push(`Between ends: ${L.ends.map((p) => `${p.a}–${p.b} ${mm(p.length, 1)} mm`).join(", ")}.`);
  parts.push(`Bundle: ${g.branches.map((b) => `${b.id} Ø${mm(b.diameter, 2)} mm${b.conductors.length ? ` (${b.conductors.length} conductor${b.conductors.length > 1 ? "s" : ""})` : ""}`).join(", ")}; bend radius ${mm(g.bendRadius.min, 1)} mm minimum${g.bendRadius.used < g.bendRadius.min - 1e-6 ? `, ${mm(g.bendRadius.used, 1)} mm at the tightest` : ""}.`);
  const issues = g.findings.filter((f) => f.level !== "ok");
  if (issues.length) parts.push(issues.map((f) => f.text).join(" "));
  return parts.join(" ");
}

// ── Round corners ─────────────────────────────────────────────────────────────────────────────────────────

/**
 * Round every inner corner of a polyline with radius `r` (DraftGeomUtils.fillet, lines case, along the wire as
 * `filletWire`): at a corner V between unit directions U1 (back) and U2 (on), α = angle(U1, U2), the arc touches each
 * line dToTangent = r / tan(α/2) from V, its centre dToCenter = r / sin(α/2) from V along U1 + U2. A run between two
 * corners gives each up to half of itself, a run to the polyline's end all of itself; a corner that needs more gets
 * the largest radius that fits (`tight`), where FreeCAD's fillet refuses ("radius … is too high"). Straight-through
 * corners need nothing; a corner that folds straight back can't be rounded (`reversals`).
 */
export function filletPolyline(p: readonly Vec3[], r: number): { segments: RouteSegment[]; tight: { index: number; radius: number }[]; reversals: number[] } {
  const n = p.length;
  const tight: { index: number; radius: number }[] = [];
  const reversals: number[] = [];
  /** Per inner corner: how far along each side the arc starts, and the arc. */
  const corner = new Map<number, { t: number; seg: Extract<RouteSegment, { kind: "arc" }> }>();
  for (let i = 1; i < n - 1; i++) {
    const v = p[i]!;
    const u1 = norm(sub(p[i - 1]!, v)), u2 = norm(sub(p[i + 1]!, v));
    const alpha = Math.acos(Math.max(-1, Math.min(1, dot(u1, u2))));
    if (Math.abs(alpha - Math.PI) < 1e-9) continue; // straight on
    if (alpha < 1e-9) {
      reversals.push(i);
      continue;
    }
    const tanHalf = Math.tan(alpha / 2);
    const room = Math.min(dist(p[i - 1]!, v) * (i - 1 > 0 ? 0.5 : 1), dist(p[i + 1]!, v) * (i + 1 < n - 1 ? 0.5 : 1));
    let radius = r;
    let t = radius / tanHalf;
    if (t > room + 1e-9) {
      t = room;
      radius = t * tanHalf;
      tight.push({ index: i, radius });
    }
    const dToCenter = radius / Math.sin(alpha / 2);
    const bis = norm(add(u1, u2));
    const from = add(v, scale(u1, t)), to = add(v, scale(u2, t));
    const center = add(v, scale(bis, dToCenter));
    const mid = add(v, scale(bis, dToCenter - radius));
    const angle = Math.PI - alpha;
    corner.set(i, { t, seg: { kind: "arc", from, mid, to, center, radius, angle, length: radius * angle } });
  }
  const segments: RouteSegment[] = [];
  let cur = p[0]!;
  for (let i = 1; i < n; i++) {
    const c = corner.get(i);
    const end = c ? c.seg.from : p[i]!;
    const l = dist(cur, end);
    if (l > 1e-9) segments.push({ kind: "line", from: cur, to: end, length: l });
    if (c) {
      if (c.seg.radius > 1e-9) segments.push(c.seg);
      cur = c.seg.to;
    } else cur = p[i]!;
  }
  return { segments, tight, reversals };
}

/** A unit vector at right angles to `d` (for a profile's plane). */
export function perpendicular(d: Vec3): Vec3 {
  const a: Vec3 = Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const c = cross(d, a);
  return len(c) > 0 ? norm(c) : [1, 0, 0];
}

/** A route's line id in its assembly's file: the assembly's id, `.route-`, the route's own slug. */
export const routeLineId = (assembly: string, slug: string) => `${assembly}.route-${slug}`;
