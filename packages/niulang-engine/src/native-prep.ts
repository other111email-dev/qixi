/**
 * What the engine host works out before a message goes to the native worker (batch 41 o2, Niulang 0239): the sketch
 * logic stays in one place, TypeScript (@niulang/core), and the C++ worker gets the results as plain numbers.
 *
 * The WebAssembly worker (occt-worker.ts) calls `parseSketch`, `profileOf`, `planeFrame`, `arcPoint`, the spline
 * helpers and `elementLength` / the element centroids while it builds; none of them touch OCCT. So for the native
 * worker the host calls the same functions here, with the same arguments, and sends what they gave (or the error
 * they threw, which the worker throws at the same point of the feature, so a failing step fails with the same words).
 * A point is sent as the WebAssembly worker's `at(uv)` with no shift (origin + u·x + v·y, added in that order); the
 * worker adds `shift · n` last, as `at` does, so the sums are the same.
 *
 * `nativeBuild` says whether a build can go to the native worker at all: every step's op must be one it builds
 * (`info().buildOps`), no `project` (body edges projected into a sketch) and no sketch with body edges in it
 * (`withBodyEdges`: those re-solve the sketch with the solver during the build). Anything else stays WebAssembly's.
 */
import { createHash } from "node:crypto";
import {
  type BuildStep,
  arcGeometry,
  arcPoint,
  checkDirect,
  chainEnds,
  chainOf,
  chainPlaces,
  chainsOf,
  curvePoint,
  curveThrough,
  elementLength,
  type EngineCurve,
  type EngineMethods,
  type FlatCurve,
  loftPoints,
  loftSkin,
  outlineCurves,
  parseSketch,
  pathCorner,
  pathOrder,
  planeFrame,
  type ProfileElement,
  profileElements,
  profileMiddle,
  profileOf,
  type Sketch,
  splineControl,
  splineDegree,
  splineKnots,
  checkSweep,
  sweepSkin,
  taperRoom,
  type Vec3,
} from "@niulang/core";

type Vec2 = [number, number];

/** A sketch as the native worker takes it (see the file's comment). */
export interface NativeSketch {
  /** The sketch's title (a loft's error names it). */
  title?: string;
  /** For a surface (occt-worker.ts `sketchWires`): each chain of elements (indexes, in chain order), or the error. */
  chains?: number[][];
  chainsError?: string;
  /** For a rib (occt-worker.ts `rib`): the open line's elements (indexes), its ends, its chain order, its middle. */
  rib?: { els: number[]; error?: string; ends?: ReturnType<typeof chainEnds>; chain?: number[]; chainError?: string; mid?: { at: [number, number]; tangent: [number, number] }; midError?: string };
  /** `parseSketch` threw this. */
  parseError?: string;
  /** `profileOf` threw this. */
  profileError?: string;
  /** `planeFrame` threw this. */
  frameError?: string;
  /** For a tapered pad or pocket (occt-worker.ts `leaned`): how far the outline can move out and in, or the error. */
  room?: ReturnType<typeof taperRoom>;
  roomError?: string;
  frame?: { origin: Vec3; x: Vec3; y: Vec3; n: Vec3 };
  elements?: NativeElement[];
  /** Each region's outer loop and holes: element indexes, reversed. */
  regions?: { outer: [number, boolean][]; holes: [number, boolean][][] }[];
}

export interface NativeElement {
  id: string;
  type: ProfileElement["type"];
  from?: Vec3;
  to?: Vec3;
  /** An arc's point halfway (arcPoint 0.5). */
  mid?: Vec3;
  center?: Vec3;
  radius?: number;
  ctrl?: Vec3[];
  knots?: number[];
  mults?: number[];
  degree?: number;
  major?: number;
  minor?: number;
  /** An ellipse's major axis direction (in 3D). */
  xd?: Vec3;
  /** The element's centroid (not an ellipse's or a spline's: the worker measures those on their edge). */
  centroid?: Vec3;
  /** Its length (not theirs: measured too). */
  length?: number;
  /** How far OCCT's length may be off (lengthSlack). */
  slack: number;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** occt-worker.ts `lengthSlack`. */
const lengthSlack = (e: ProfileElement) => (e.type === "ellipse" || e.type === "spline" ? 1e-3 * elementLength(e) : 0);

/** A sketch prepared for the native worker. */
export function nativeSketch(raw: unknown, o: { rib?: boolean; chains?: boolean; room?: boolean } = {}): NativeSketch {
  let sk: Sketch;
  try {
    sk = parseSketch(raw);
  } catch (e) {
    return { parseError: msg(e) };
  }
  const out: NativeSketch = { ...(typeof sk.title === "string" ? { title: sk.title } : {}) };
  const els = profileElements(sk);
  if (o.chains) {
    const idx = new Map(els.map((e, i) => [e, i] as const));
    try { out.chains = chainsOf(els).map((c) => c.map((x) => idx.get(x.element)!)); } catch (e) { out.chainsError = msg(e); }
  }
  if (o.room) {
    try { out.room = taperRoom(sk); } catch (e) { out.roomError = msg(e); }
  }
  if (o.rib) {
    // A rib's line (occt-worker.ts `rib`): the elements that aren't circles, chained; each error where it is thrown there.
    const idx = new Map(els.map((e, i) => [e, i] as const));
    const ribEls = els.filter((e) => e.type !== "circle");
    const rib: NonNullable<NativeSketch["rib"]> = { els: ribEls.map((e) => idx.get(e)!) };
    try {
      if (!ribEls.length) throw new Error("Rib: the sketch has no lines, arcs or splines (a rib is grown from an open line)");
      rib.ends = chainEnds(ribEls);
      if (rib.ends.closed) throw new Error("Rib: the line is closed; a rib is grown from an open line (pad a closed profile instead)");
    } catch (e) {
      rib.error = msg(e);
    }
    if (!rib.error) {
      try { rib.chain = chainOf(ribEls).map((c) => idx.get(c.element)!); } catch (e) { rib.chainError = msg(e); }
      try { const m = chainPlaces(ribEls, 3)[1]!; rib.mid = { at: m.at, tangent: m.tangent }; } catch (e) { rib.midError = msg(e); }
    }
    out.rib = rib;
  }
  let regions: ReturnType<typeof profileOf>["regions"] | undefined;
  try {
    regions = profileOf(sk).regions;
  } catch (e) {
    out.profileError = msg(e);
  }
  let f: ReturnType<typeof planeFrame>;
  try {
    f = planeFrame(sk.plane);
  } catch (e) {
    out.frameError = msg(e);
    return out;
  }
  out.frame = { origin: f.origin, x: f.x, y: f.y, n: f.n };
  // occt-worker.ts `edgeOf`'s `at` with shift 0, the same sum in the same order.
  const at = ([u, v]: Vec2): Vec3 => [0, 1, 2].map((i) => f.origin[i]! + u * f.x[i]! + v * f.y[i]!) as Vec3;
  out.elements = els.map((e): NativeElement => {
    const x: NativeElement = { id: e.id, type: e.type, slack: lengthSlack(e) };
    // `elementCentroid`'s 2D centroid (an arc's: at r·sin(φ)/φ along its middle direction).
    let c: Vec2 | undefined;
    if (e.type === "line") {
      x.from = at(e.from);
      x.to = at(e.to);
      c = [(e.from[0] + e.to[0]) / 2, (e.from[1] + e.to[1]) / 2];
    } else if (e.type === "arc") {
      x.from = at(e.from);
      x.to = at(e.to);
      try {
        x.mid = at(arcPoint(e, 0.5));
        const { radius, start, sweep } = arcGeometry(e);
        const phi = Math.abs(sweep) / 2, mid = start + sweep / 2;
        const d = radius * Math.sin(phi) / phi;
        c = [e.center[0] + d * Math.cos(mid), e.center[1] + d * Math.sin(mid)];
      } catch {
        // profileOf already threw for this arc (profileError)
      }
      x.center = at(e.center);
    } else if (e.type === "circle") {
      x.center = at(e.center);
      x.radius = e.radius;
      c = e.center;
    } else if (e.type === "spline") {
      x.from = at(e.from);
      x.to = at(e.to);
      x.ctrl = splineControl(e).map(at);
      const k = splineKnots(e);
      x.knots = k.knots;
      x.mults = k.mults;
      x.degree = splineDegree(e);
    } else if (e.type === "ellipse") {
      x.center = at(e.center);
      x.major = e.major;
      x.minor = e.minor;
      const a = (e.angle * Math.PI) / 180;
      x.xd = [0, 1, 2].map((i) => Math.cos(a) * f.x[i]! + Math.sin(a) * f.y[i]!) as Vec3;
    }
    if (c) x.centroid = at(c);
    if (e.type !== "ellipse" && e.type !== "spline") {
      try {
        x.length = elementLength(e);
      } catch {
        // as above
      }
    }
    return x;
  });
  if (regions) {
    const idx = new Map(els.map((e, i) => [e.id, i] as const));
    const loop = (l: { steps: { element: string; reversed: boolean }[] }) => l.steps.map((s): [number, boolean] => [idx.get(s.element)!, s.reversed]);
    out.regions = regions.map((r) => ({ outer: loop(r.outer), holes: r.holes.map(loop) }));
  }
  return out;
}

type Step<K extends BuildStep["op"]> = Extract<BuildStep, { op: K }>;

/** A loft (occt-worker.ts `loft`, Niulang 0241): which sections are points, and the sides' numbers with guides or square ends. */
function nativeLoft(st: Step<"loft">): Record<string, unknown> {
  const sections = st.sections.map((raw) => nativeSketch(raw));
  try {
    const sks = st.sections.map((x) => parseSketch(x)), guides = st.guides?.map((x) => parseSketch(x));
    if (sks.length < 2) throw new Error("Loft: at least two sections are needed");
    const points = loftPoints(sks, st.closed).map((p) => p ?? null);
    if (guides?.length || st.squareStart !== undefined || st.squareEnd !== undefined) {
      const what = guides?.length ? "guide curves" : "square ends";
      if (st.ruled) throw new Error(`Loft: a ruled loft goes straight from section to section, so it can't have ${what}: turn one of them off`);
      if (st.closed) throw new Error(`Loft: a loft that closes on itself can't have ${what}: turn one of them off`);
      return { sections, points, skin: loftSkin(sks, { ...(guides?.length ? { guides } : {}), start: st.squareStart, end: st.squareEnd }) };
    }
    return { sections, points };
  } catch (e) {
    return { sections, error: msg(e) };
  }
}

/** A sweep's path (occt-worker.ts `sweep`, Niulang 0241): `spine` its sketches, `order` its elements end to end, `curve` through points, or the whole `skin`. */
function nativeSweep(st: Step<"sweep">): Record<string, unknown> {
  let profile: Sketch, paths: Sketch[], guide: Sketch | undefined;
  try {
    profile = parseSketch(st.profile);
    paths = [...(st.path ? [st.path] : []), ...(st.paths ?? [])].map((x) => parseSketch(x));
    guide = st.guide ? parseSketch(st.guide) : undefined;
    if ([paths.length > 0, !!st.points, !!st.helix].filter(Boolean).length > 1) throw new Error("Sweep: a path is sketches, or points, or a helix: choose one");
    if (st.twist || (st.endScale !== undefined && st.endScale !== 1) || guide) {
      if (!paths.length && !st.points && !st.helix) throw new Error("Sweep: a path sketch or a helix is needed");
      return { skin: sweepSkin(profile, st.helix ? { helix: st.helix } : st.points ? { points: st.points } : { paths }, { twist: st.twist, scale: st.endScale, guide }) };
    }
  } catch (e) {
    return { error: msg(e) };
  }
  if (st.helix) return {};
  try {
    if (st.points) checkSweep(profile, { points: st.points });
    if (st.points) return { curve: curveThrough(st.points) };
    if (!paths.length) throw new Error("Sweep: a path sketch or a helix is needed");
    const spine = paths.map((x) => nativeSketch(x));
    const from = profileMiddle(profile), corner = pathCorner(paths, from) !== undefined;
    checkSweep(profile, { paths });
    if (paths.length === 1 && !corner) return { spine };
    const at = paths.map((p) => new Map(profileElements(p).map((e, i) => [e.id, i] as const)));
    return { spine, corner, order: pathOrder(paths, from).map((x) => [x.sketch, at[x.sketch]!.get(x.element.id)!, x.reversed]) };
  } catch (e) {
    return { spineError: msg(e) };
  }
}

/** A pad or pocket on a curved face (occt-worker.ts `wrapped`, Niulang 0241): its outline as flat curves, and each region a sketch of its own. */
function nativeOnto(raw: unknown): Record<string, unknown> {
  try {
    const sk = parseSketch(raw);
    const curve = (c: FlatCurve) => ({ ...c, at: [0, 1 / 3, 0.5, 2 / 3].map((t) => curvePoint(c, t)) });
    const outline = outlineCurves(sk);
    return {
      outline: outline.map((r) => ({ outer: r.outer.map(curve), holes: r.holes.map((h) => h.map(curve)) })),
      parts: outline.map((r) => {
        const ids = new Set([r.outer, ...r.holes].flat().map((c) => c.element));
        return nativeSketch({ ...sk, constraints: [], elements: sk.elements.filter((e) => ids.has(e.id)) });
      }),
    };
  } catch (e) {
    return { outlineError: msg(e) };
  }
}

/** occt-worker.ts `prefixKeys`: keys[i] a hash of steps 0..i (each its JSON), chained. */
export function prefixKeys(steps: readonly BuildStep[]): string[] {
  let k = "";
  return steps.map((st) => (k = createHash("sha1").update(k).update(JSON.stringify(st)).digest("hex")));
}

/** Sketch fields of a step that the native worker takes prepared (`nsketch` …). */
const SKETCH_FIELDS: Record<string, string[]> = { pad: ["sketch"], pocket: ["sketch"], revolve: ["sketch"], groove: ["sketch"], rib: ["sketch"], sweep: ["profile"], "surface-extrude": ["sketch"], "surface-revolve": ["sketch"] };
const SURFACE = new Set(["surface-extrude", "surface-revolve", "fill", "ruled", "trim", "knit", "boundary"]);

/** Does a sketch have body edges (external geometry from an edge, D0095)? Those re-solve during the build. */
function hasBodyEdges(raw: unknown): boolean {
  const ext = (raw as { external?: { source?: { kind?: string } }[] } | null)?.external;
  return Array.isArray(ext) && ext.some((x) => x?.source?.kind === "edge");
}

/**
 * A build's params for the native worker, or why it stays WebAssembly's. `ops`: the ops the native worker builds.
 * Steps that are skipped (suppressed, rolled back) are sent as they are: the worker doesn't build them.
 */
export function nativeBuild(params: EngineMethods["build"]["params"], ops: ReadonlySet<string>): { params: unknown } | { why: string } {
  if (params.project) return { why: "project (body edges into a sketch)" };
  const steps: unknown[] = [];
  for (const st of params.steps) {
    if (st.skip) { steps.push(st); continue; }
    if (!ops.has(st.op)) return { why: `op ${st.op}` };
    const fields = SKETCH_FIELDS[st.op] ?? [];
    const x: Record<string, unknown> = { ...st };
    for (const k of fields) {
      const raw = (st as Record<string, unknown>)[k];
      if (raw === undefined) continue;
      if (hasBodyEdges(raw)) return { why: `${st.op} with body edges in its sketch` };
      x[k] = nativeSketch(raw, { rib: st.op === "rib", chains: SURFACE.has(st.op), room: (st.op === "pad" || st.op === "pocket") && !!(st.taper || st.taper2) });
    }
    // A pattern along a curve (occt-worker.ts `patternPlaces`, "curve"): each copy's move and turn, worked out here.
    if (st.op === "pattern" && st.pattern === "curve" && st.path) {
      try {
        const path = st.path as unknown as Sketch;
        const fr = planeFrame(path.plane);
        const places = chainPlaces(profileElements(path), st.occurrences, st.length);
        const at3 = ([u, v]: [number, number]): Vec3 => [0, 1, 2].map((i) => fr.origin[i]! + u * fr.x[i]! + v * fr.y[i]!) as Vec3;
        const p0 = at3(places[0]!.at), t0 = places[0]!.tangent;
        x.curve = {
          n: fr.n,
          p0,
          moves: places.slice(1).map((pl) => {
            const p = at3(pl.at);
            return { by: [p[0] - p0[0], p[1] - p0[1], p[2] - p0[2]], ...(st.align !== false ? { turn: Math.atan2(t0[0] * pl.tangent[1] - t0[1] * pl.tangent[0], t0[0] * pl.tangent[0] + t0[1] * pl.tangent[1]) } : {}) };
          }),
        };
      } catch (e) {
        x.curveError = msg(e);
      }
    }
    // A direct edit's numbers, checked here as the WebAssembly worker checks them (its error goes along).
    if (st.op === "direct") {
      try { x.checked = checkDirect(st.kind, st.params); } catch (e) { x.checkError = msg(e); }
    }
    if (st.op === "loft") Object.assign(x, { guides: undefined }, nativeLoft(st));
    if (st.op === "sweep") {
      if ([st.path, ...(st.paths ?? []), st.guide].some(hasBodyEdges)) return { why: "sweep with body edges in its sketch" };
      Object.assign(x, { path: undefined, paths: undefined, guide: undefined }, nativeSweep(st));
    }
    if ((st.op === "pad" || st.op === "pocket") && st.onto !== undefined) Object.assign(x, nativeOnto(st.sketch));
    // A surface's curves (EngineCurve): a sketch's profile prepared, a surface's open edges as they are.
    const curve = (c: EngineCurve): unknown => (c && "sketch" in c ? { ...c, sketch: nativeSketch(c.sketch, { chains: true }) } : c);
    if (st.op === "fill") x.edges = st.edges.map(curve);
    if (st.op === "ruled" || st.op === "boundary") x.curves = st.curves.map(curve);
    // The WebAssembly worker takes a surface's sketches as they come (no parseSketch): one that wouldn't parse stays there.
    if (SURFACE.has(st.op)) {
      const sks = [x.sketch, ...((x.edges ?? x.curves ?? []) as { sketch?: unknown }[]).map((c) => c?.sketch)].filter(Boolean) as NativeSketch[];
      if (sks.some((k) => k.parseError)) return { why: `${st.op} with a sketch that doesn't parse` };
    }
    steps.push(x);
  }
  return { params: { steps, keys: prefixKeys(params.steps) } };
}

/** A pad message's params for the native worker. */
export function nativePad(params: EngineMethods["pad"]["params"]): unknown {
  return { ...params, sketch: nativeSketch(params.sketch) };
}
