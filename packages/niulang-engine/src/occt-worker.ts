/**
 * The WebAssembly engine worker (Niulang D0023): OCCT 8.0 as replicad's slim
 * build (replicad-opencascadejs 1.2.1, LGPL-2.1, loaded as a separate library
 * from node_modules, never the network), in its own process, speaking the
 * Qixi worker line protocol (Zhinü D0252, `qixi-worker/1`) with Niulang's
 * engine messages (@niulang/core engine.ts).
 *
 * This file is the only place in Niulang that names OCCT. Shapes stay here,
 * as ids; everything that leaves is plain JSON.
 *
 * Run by the job runner as `node occt-worker.ts`. Raw OCCT calls, as the
 * engine spike recommended (apps/niulang/docs/research/engine-spike-2026-11.md):
 * history (`FirstShape`, `LastShape`, `Generated`) is there from the first
 * feature. Patterns borrowed from replicad (MIT): three-point arcs through
 * `GC_MakeArcOfCircle`, a face on an explicit `gp_Pln`.
 */
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { hlr } from "./occt-hlr.ts";
import {
  arcGeometry,
  elementLength,
  splineControl,
  splineDegree,
  splineKnots,
  type BuildResult,
  type BuildStep,
  type HelixParams,
  type Edge3D,
  type BuildTimings,
  type EdgePick,
  type ExternalElement,
  type ExternalGeometry,
  type NamedFaces,
  type OverlapAnswer,
  type OverlapPair,
  type PlacedShape,
  projectEdge,
  type SketchPlane,
  solveSketch,
  sourceWords,
  type StepResult,
  arcPoint,
  chainEnds,
  chainOf,
  chainPlaces,
  chainsOf,
  type EngineCurve,
  checkDirect,
  ENGINE_PROTOCOL_VERSION,
  type EngineInfo,
  type EngineMethods,
  featureRefId,
  type FaceFingerprint,
  type FaceFit,
  type GeneratedFace,
  matchFaces,
  type Mesh,
  type OutlineEdge,
  padExtent,
  type PadResult,
  parseSketch,
  planeFrame,
  type DirectOp,
  type DirectParams,
  isBodyOp,
  type PadEnding,
  type PadParams,
  profileOf,
  taperRoom,
  type RefGeometry,
  type ShapeProps,
  type Sketch,
  type Transform,
  type ProfileElement,
  profileElements,
  type Vec3,
  type Edge2,
  type FlatEdge,
  type FlatSection,
  type SheetPiece,
  curveThrough,
  loftPoints,
  loftSkin,
  curvePoint,
  type FlatCurve,
  outlineCurves,
  pathCorner,
  pathOrder,
  profileMiddle,
  type Skin,
  checkSweep,
  sweepSkin,
} from "@niulang/core";

const PROTOCOL = "qixi-worker/1"; // @zhinu/core WORKER_PROTOCOL (not imported: a worker loads as little as it can)
/**
 * Which OCCT build (Niulang D0114): the single-threaded one by default; NIULANG_ENGINE_THREADS=1 loads the
 * package's multithreaded build (the same OCCT with pthreads, `replicad_multi`), for measuring.
 */
const THREADS = process.env.NIULANG_ENGINE_THREADS === "1";
const BUILD = `replicad-opencascadejs 1.2.1 (${THREADS ? "multithreaded" : "single-threaded"})`;

// biome-ignore lint/suspicious/noExplicitAny: the OCCT binding is untyped here on purpose (its types are 1.6 MB)
type OC = any;
// biome-ignore lint/suspicious/noExplicitAny: an OCCT object
type O = any;

/** Each name (ref id) → the feature that made it and the faces it stands for now (D0032). */
type Names = Map<string, { feature: string; faces: O[] }>;

/**
 * The prefix cache (Niulang D0113): each step's result kept by a hash of the steps up to and including it, so
 * editing feature k builds from k−1's shape and names instead of from the first feature (FreeCAD recomputes
 * only what changed and what depends on it; a body's features depend on everything before them, so the
 * changed feature and every one after it). Shapes never change once made, so a kept one is as good as new.
 */
const PREFIX_CACHE = Number(process.env.NIULANG_ENGINE_CACHE ?? 400);
interface Snapshot {
  cur: O | undefined;
  names: Names;
  steps: StepResult[];
  failed: string | undefined;
  failedEdges: BuildResult["failedEdges"];
  importedBy: string | undefined;
  removed: { ref: string; feature: string; owner: string }[];
  curVolume: number | undefined;
  /** Sketches re-solved on body edges so far (D0095). */
  sketchesOut: { feature: string; sketch: Sketch }[];
  /** Open surfaces so far (Niulang D0179), by the id of the step that made them. */
  sheets: Sheets;
}

/** Open surfaces of a build (Niulang D0179): each one's shape (faces, maybe sewn into shells) and the names on its faces. */
type Sheets = Map<string, { shape: O; names: Names }>;
/** keys[i]: a hash of steps 0..i (each its JSON), chained. */
function prefixKeys(steps: readonly BuildStep[]): string[] {
  let k = "";
  return steps.map((st) => (k = createHash("sha1").update(k).update(JSON.stringify(st)).digest("hex")));
}

/** Milliseconds, to 0.1. */
const ms = (x: number) => Math.round(x * 10) / 10;

/**
 * Shapes with IsSame lookups by OCCT's shape hash (Niulang D0113): the same TShape and Location hash the same
 * (TopTools_ShapeMapHasher, as TopExp::MapShapes uses), so a lookup compares only within one bucket instead of
 * scanning every face: a filleted floss pick has ~170 faces and ~430 edges, and the scans were quadratic.
 * First-seen order, as TopExp_Explorer gives them.
 */
/**
 * How far OCCT's measured length of an element's edge may be off ours when matching edges to sketch elements: none for
 * lines, arcs and circles; an ellipse's length and centre come from GProp's approximation (0.02 mm and
 * 0.005 mm off on a 41 mm ellipse), so 0.1 % of its length (Niulang D0160). A strongly bent spline's too: its side had
 * no name (batch 43 rn2).
 */
const lengthSlack = (e: ProfileElement) => (e.type === "ellipse" || e.type === "spline" ? 1e-3 * elementLength(e) : 0);

class Shapes {
  readonly list: O[] = [];
  private byHash = new Map<number, number[]>();
  private hash: (s: O) => number;
  constructor(hash: (s: O) => number, shapes: Iterable<O> = []) {
    this.hash = hash;
    for (const x of shapes) this.add(x);
  }
  indexOf(s: O): number {
    const b = this.byHash.get(this.hash(s));
    if (b) for (const i of b) if (this.list[i].IsSame(s)) return i;
    return -1;
  }
  get(s: O): O | undefined {
    const i = this.indexOf(s);
    return i < 0 ? undefined : this.list[i];
  }
  has(s: O): boolean {
    return this.indexOf(s) >= 0;
  }
  /** Add it unless an IsSame one is there; true when added. */
  add(s: O): boolean {
    const h = this.hash(s);
    let b = this.byHash.get(h);
    if (b) {
      for (const i of b) if (this.list[i].IsSame(s)) return false;
    } else this.byHash.set(h, (b = []));
    b.push(this.list.length);
    this.list.push(s);
    return true;
  }
}

/** The names of a prism's or a turned solid's faces, by what made them. */
type SideNames = { role: "start" | "end" | "side"; element?: string; faces: O[] }[];
/** Names keyed "role element" (as `padSolid` follows them through an operation) back to a list, those with no face left out. */
const sideNames = (m: Names): SideNames => [...m].filter(([, v]) => v.faces.length).map(([k, v]) => {
  const i = k.indexOf(" ");
  const element = k.slice(i + 1);
  return { role: k.slice(0, i) as "start" | "end" | "side", ...(element ? { element } : {}), faces: v.faces };
});
/** A number as failure messages write it: 3 decimals at most. */
const r3 = (n: number) => `${+n.toFixed(3) || 0}`;
/** A place as failure messages write it. */
const at3 = (p: Vec3) => `(${p.map((x) => `${+x.toFixed(2) || 0}`).join(", ")})`;
/** Two directions square to `n` and each other. */
function squareTo(n: Vec3): [Vec3, Vec3] {
  const a: Vec3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const d = a[0] * n[0] + a[1] * n[1] + a[2] * n[2];
  const u0 = a.map((x, i) => x - d * n[i]!) as Vec3, l = Math.hypot(...u0);
  const u = u0.map((x) => x / l) as Vec3;
  return [u, [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]]];
}
/** "a", "a and b", "a, b and 3 more". */
const these = (xs: string[]) => (xs.length > 3 ? `${xs.slice(0, 2).join(", ")} and ${xs.length - 2} more` : xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}` : (xs[0] ?? ""));
/** What size would do, as tried: "2.25 mm works, 2.438 mm doesn't." */
const fits = (c: { fits: number; fails: number }, size: (k: number) => string, on = 1) => (c.fits ? `${cap(size(c.fits))} works${on > 1 ? ` on all ${on}` : ""}, ${size(c.fails)} doesn't.` : `Not even ${size(c.fails)} works: the size isn't what's wrong.`);
const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
/** What to do about loose pieces, by the kind of step. */
const looseHint = (op: string) => (["pocket", "groove", "hole", "split"].includes(op) || op === "cut" ? "The cut goes right through and leaves the body in pieces: make it shallower or smaller, or split the body instead." : "What is added must touch or overlap the body.");

/** A result in several pieces: the loose ones, to draw (Niulang 0240). */
class LoosePieces extends Error {
  readonly pieces: O[];
  constructor(message: string, pieces: O[]) {
    super(message);
    this.pieces = pieces;
  }
}

const send = (msg: unknown) => process.stdout.write(`${JSON.stringify(msg)}\n`);

async function load(): Promise<OC> {
  const require = createRequire(import.meta.url);
  const dir = dirname(require.resolve("replicad-opencascadejs/package.json"));
  // A file URL, not a path: on Windows `C:\…` reads as a URL scheme and the import fails (batch 40 q6).
  const m = await import(pathToFileURL(join(dir, "dist", `replicad_${THREADS ? "multi" : "single"}.js`)).href);
  return m.default({ locateFile: (p: string) => `${dir}/dist/${p}` });
}

class OcctEngine {
  /**
   * What the request being handled is doing (batch 33 c4): the worker's main loop sets it per request, a build calls
   * it per feature and per pattern copy, and it goes out as the protocol's `progress` message at most every 250 ms, so
   * a long build (a 71-copy pattern: 140 booleans) shows where it is in the job list instead of looking stuck.
   */
  progress?: (text: string, fraction?: number) => void;
  private oc: OC;
  private shapes = new Map<string, O>();
  private next = 1;
  constructor(oc: OC) {
    this.oc = oc;
  }

  info(): EngineInfo {
    return { protocol: ENGINE_PROTOCOL_VERSION, engine: "occt-wasm", build: BUILD, occt: "8.0" };
  }

  private keep(s: O): string {
    const id = `s${this.next++}`;
    this.shapes.set(id, s);
    return id;
  }

  private shape(id: string): O {
    const s = this.shapes.get(id);
    if (!s) throw new Error(`unknown shape ${id} (released, or the engine restarted since it was made)`);
    return s;
  }

  // ── small helpers over OCCT ────────────────────────────────────────────────
  private pnt = (p: Vec3) => new this.oc.gp_Pnt(p[0], p[1], p[2]);
  private dir = (v: Vec3) => new this.oc.gp_Dir(v[0], v[1], v[2]);
  private xyz = (p: O): Vec3 => [p.X(), p.Y(), p.Z()];
  private range = () => new this.oc.Message_ProgressRange();
  private E = () => this.oc.TopAbs_ShapeEnum;

  private hash = (s: O): number => this.oc.ReplicadShapeHasher.HashCode(s, 0x7fffffff);
  /** A set of shapes for IsSame lookups (D0113). */
  private set(shapes: Iterable<O> = []): Shapes {
    return new Shapes(this.hash, shapes);
  }
  /** Each build's state after each step, by a hash of the steps up to it (D0113); the newest PREFIX_CACHE. */
  private prefix = new Map<string, Snapshot>();
  private remember(key: string, s: Snapshot) {
    this.prefix.delete(key);
    this.prefix.set(key, s);
    while (this.prefix.size > PREFIX_CACHE) this.prefix.delete(this.prefix.keys().next().value!);
  }
  private recall(key: string): Snapshot | undefined {
    const s = this.prefix.get(key);
    if (s) this.remember(key, s); // newest again
    return s;
  }
  /** Drop the cache (a body closed, memory wanted back). */
  forget(): number {
    const n = this.prefix.size;
    this.prefix.clear();
    return n;
  }

  /** Sub-shapes of a shape already indexed, by the JS object of the shape (shapes don't change once made). */
  private indexed = new WeakMap<object, Map<number, Shapes>>();

  /** Each sub-shape once (like TopExp::MapShapes), indexed for lookups; kept per shape object (D0113). */
  private index(s: O, type: O): Shapes {
    let m = this.indexed.get(s);
    if (!m) this.indexed.set(s, (m = new Map()));
    let x = m.get(type.value ?? type);
    if (!x) {
      x = this.set();
      for (const ex = new this.oc.TopExp_Explorer(s, type, this.E().TopAbs_SHAPE); ex.More(); ex.Next()) x.add(ex.Current());
      m.set(type.value ?? type, x);
    }
    return x;
  }

  /** Each sub-shape once (like TopExp::MapShapes). */
  private unique(s: O, type: O): O[] {
    return this.index(s, type).list;
  }

  private gprops(s: O, which: "volume" | "area" | "linear") {
    const p = new this.oc.GProp_GProps();
    if (which === "volume") this.oc.BRepGProp.VolumeProperties(s, p, false, false, false);
    else if (which === "area") this.oc.BRepGProp.SurfaceProperties(s, p, false, false);
    else this.oc.BRepGProp.LinearProperties(s, p, false, false);
    return p;
  }

  /** `volume`: when the caller has just measured it on this same shape (a build's last step, D0113). */
  props(s: O, volume?: number): ShapeProps {
    const E = this.E();
    const box = new this.oc.Bnd_Box();
    this.oc.BRepBndLib.Add(s, box, false);
    const r = (n: number) => +n.toFixed(9);
    return {
      volume: r(volume ?? this.gprops(s, "volume").Mass()),
      area: r(this.gprops(s, "area").Mass()),
      solids: this.unique(s, E.TopAbs_SOLID).length,
      faces: this.unique(s, E.TopAbs_FACE).length,
      edges: this.unique(s, E.TopAbs_EDGE).length,
      vertices: this.unique(s, E.TopAbs_VERTEX).length,
      bbox: [this.xyz(box.CornerMin()).map(r) as Vec3, this.xyz(box.CornerMax()).map(r) as Vec3],
      valid: new this.oc.BRepCheck_Analyzer(s, true, false, false).IsValid(),
    };
  }

  /** One sketch element as an OCCT edge on the plane shifted `shift` mm along its normal. */
  private edgeOf(sk: Sketch, e: ProfileElement, shift: number): O {
    const f = planeFrame(sk.plane);
    const at = ([u, v]: [number, number]): Vec3 => [0, 1, 2].map((i) => f.origin[i]! + u * f.x[i]! + v * f.y[i]! + shift * f.n[i]!) as Vec3;
    if (e.type === "line") return new this.oc.BRepBuilderAPI_MakeEdge(this.pnt(at(e.from)), this.pnt(at(e.to))).Edge();
    if (e.type === "arc") {
      const arc = new this.oc.GC_MakeArcOfCircle(this.pnt(at(e.from)), this.pnt(at(arcPoint(e, 0.5))), this.pnt(at(e.to))).Value();
      return new this.oc.BRepBuilderAPI_MakeEdge(arc).Edge();
    }
    if (e.type === "spline") {
      // Niulang D0153: the clamped uniform B-spline its control points, knots and multiplicities make (Geom_BSplineCurve),
      // as FreeCAD's Sketcher builds one (Part.BSplineCurve.buildFromPolesMultsKnots).
      const oc = this.oc;
      const ctrl = splineControl(e), { knots, mults } = splineKnots(e);
      const P = new oc.NCollection_Array1_gp_Pnt(ctrl.length), K = new oc.NCollection_Array1_double(knots.length), M = new oc.NCollection_Array1_int(mults.length);
      ctrl.forEach((q, i) => P.SetValue(P.Lower() + i, this.pnt(at(q))));
      knots.forEach((k, i) => K.SetValue(K.Lower() + i, k));
      mults.forEach((m, i) => M.SetValue(M.Lower() + i, m));
      return new oc.BRepBuilderAPI_MakeEdge(new oc.Geom_BSplineCurve(P, K, M, splineDegree(e), false)).Edge();
    }
    if (e.type === "ellipse") {
      // Niulang D0160: a full ellipse (gp_Elips) with its major axis turned `angle`° from the sketch's x, as FreeCAD's
      // Part::GeomEllipse; OCCT wants major ≥ minor, which the sketch format checks.
      const a = (e.angle * Math.PI) / 180;
      const xd: Vec3 = [0, 1, 2].map((i) => Math.cos(a) * f.x[i]! + Math.sin(a) * f.y[i]!) as Vec3;
      const ax = new this.oc.gp_Ax2(this.pnt(at(e.center)), this.dir(f.n), this.dir(xd));
      return new this.oc.BRepBuilderAPI_MakeEdge(new this.oc.gp_Elips(ax, e.major, e.minor)).Edge();
    }
    const ax = new this.oc.gp_Ax2(this.pnt(at(e.center)), this.dir(f.n), this.dir(f.x));
    return new this.oc.BRepBuilderAPI_MakeEdge(new this.oc.gp_Circ(ax, e.radius)).Edge();
  }

  /**
   * An element's length for matching it to a built edge: ours, exact, except an ellipse's, measured by OCCT on its own
   * edge as the built one is (GProp approximates an ellipse's length and centre; D0160).
   */
  private elementLen(sk: Sketch, e: ProfileElement, shift: number): number {
    return e.type === "ellipse" || e.type === "spline" ? this.gprops(this.edgeOf(sk, e, shift), "linear").Mass() : elementLength(e);
  }

  /** Where an element's edge has its centre of mass (sketch coordinates → 3D), to find it among a face's edges. */
  private elementCentroid(sk: Sketch, e: ProfileElement, shift: number): Vec3 {
    const f = planeFrame(sk.plane);
    let c: [number, number];
    if (e.type === "line") c = [(e.from[0] + e.to[0]) / 2, (e.from[1] + e.to[1]) / 2];
    else if (e.type === "ellipse" || e.type === "spline") return this.xyz(this.gprops(this.edgeOf(sk, e, shift), "linear").CentreOfMass()); // measured as the built edge is (D0160): OCCT's own measure of a strongly bent spline is off by 0.3 % (rn2)
    else if (e.type === "circle") c = e.center;
    else {
      // centroid of a circular arc: at distance r·sin(φ)/φ from the center along the mid direction (φ = half the sweep)
      const { radius, start, sweep } = arcGeometry(e);
      const phi = Math.abs(sweep) / 2, mid = start + sweep / 2;
      const d = radius * Math.sin(phi) / phi;
      c = [e.center[0] + d * Math.cos(mid), e.center[1] + d * Math.sin(mid)];
    }
    return [0, 1, 2].map((i) => f.origin[i]! + c[0] * f.x[i]! + c[1] * f.y[i]! + shift * f.n[i]!) as Vec3;
  }

  /** The face's fingerprint and the geometry a ref on it stands for, exact from its surface. */
  private describe(face: O): { fingerprint: FaceFingerprint; geometry: RefGeometry } {
    const oc = this.oc;
    const p = this.gprops(face, "area");
    const centroid = this.xyz(p.CentreOfMass());
    const area = p.Mass();
    const ad = new oc.BRepAdaptor_Surface(oc.TopoDS.Face(face), true);
    const t = ad.GetType();
    const reversed = face.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED;
    const r = (n: number) => +n.toFixed(9);
    const rv = (v: Vec3) => v.map(r) as Vec3;
    if (t === oc.GeomAbs_SurfaceType.GeomAbs_Plane) {
      // A mirrored plane keeps its x and y and turns its axis (a left-handed gp_Ax3), so its own normal, x × y, is the other way.
      const pos = ad.Plane().Position();
      let n = this.xyz(pos.Direction());
      if (reversed === !!pos.Direct()) n = n.map((x) => -x) as Vec3;
      return { fingerprint: { surface: "plane", area: r(area), centroid: rv(centroid), normal: rv(n) }, geometry: { type: "plane", origin: rv(centroid), normal: rv(n) } };
    }
    if (t === oc.GeomAbs_SurfaceType.GeomAbs_Cylinder) {
      const cyl = ad.Cylinder();
      const axis = this.xyz(cyl.Axis().Direction());
      const loc = this.xyz(cyl.Axis().Location());
      const radius = cyl.Radius();
      // the axis point level with the centroid (so the ref's origin is in the middle of the face)
      const k = (centroid[0] - loc[0]) * axis[0] + (centroid[1] - loc[1]) * axis[1] + (centroid[2] - loc[2]) * axis[2];
      const origin: Vec3 = [loc[0] + k * axis[0], loc[1] + k * axis[1], loc[2] + k * axis[2]];
      return { fingerprint: { surface: "cylinder", area: r(area), centroid: rv(centroid), axis: rv(axis), radius: r(radius) }, geometry: { type: "axis", origin: rv(origin), dir: rv(axis), radius: r(radius) } };
    }
    return { fingerprint: { surface: "other", area: r(area), centroid: rv(centroid) }, geometry: { type: "faces" } };
  }

  /**
   * Pad (FreeCAD 1.1.4 src/Mod/PartDesign/App/FeatureExtrude.cpp,
   * `FeatureExtrude::buildExtrusion` with no taper, Length type): the
   * direction is the sketch normal (`computeDirection`, `getProfileNormal`:
   * the placement's z), flipped by Reversed; a symmetric pad starts L/2
   * behind the sketch, a two-sided pad L2 behind it, and either is one prism
   * of the total length (`generateSingleExtrusionSide`, a plain prism; here
   * `BRepPrimAPI_MakePrism`). One solid only, as FreeCAD's single-solid rule: a sketch of separate regions
   * pads only onto a body they all join (Niulang D0093).
   */
  pad(params: EngineMethods["pad"]["params"]): PadResult {
    const p = this.prism(parseSketch(params.sketch), params, 1, params.length);
    const solid = p.regions > 1 ? this.oneSolid(p.solid) : p.solid;
    return { shape: this.keep(solid), props: this.props(solid), faces: p.faces, direction: p.direction, extent: p.extent };
  }

  /**
   * The prism of a pad or a pocket, with its faces named from history (Niulang D0030). `sign` is +1 for a pad
   * and −1 for a pocket (FreeCAD 1.1.4 FeaturePocket.cpp `Pocket::getProfileNormal`: the pad's normal × −1);
   * Reversed flips either. `length` is the first length (a pocket through all passes its computed one).
   *
   * Several regions (Niulang D0093): every region of the sketch becomes a face and all of them are extruded in
   * one prism, as FreeCAD 1.1.4 does (FeatureSketchBased.cpp `ProfileBased::getTopoShapeVerifiedFace` with
   * AllowMultiFace: one face per region of a sketch, FaceMakerBullseye nesting; FeatureExtrude.cpp
   * `generateSingleExtrusionSide`: one prism of the whole compound). The caller fuses or cuts it with the body
   * and the one-solid rule decides (`oneSolid`, FreeCAD's `isSingleSolidRuleSatisfied`): a pocket may cut any
   * number of holes, a pad's regions must all join the body. A name (start, end) then stands for one face per
   * region; a side keeps one face per sketch element.
   */
  private prism(sk: Sketch, params: { length: number; length2?: number; sideType?: "one-side" | "two-sides" | "symmetric"; reversed?: boolean }, sign: 1 | -1, length: number, zeroWords = "Cannot create a pad with a total length of zero.") {
    const oc = this.oc;
    const prof = profileOf(sk);
    if (!prof.regions.length) throw new Error("Creating a face from sketch failed");
    let a: number, b: number;
    try {
      [a, b] = padExtent({ ...params, length });
    } catch (e) {
      throw new Error((e as Error).message.replace("Cannot create a pad with a total length of zero.", zeroWords));
    }
    const f = planeFrame(sk.plane);
    const s = sign * (params.reversed ? -1 : 1);
    const dirv = f.n.map((x) => s * x) as Vec3;
    // The profile is built on the plane moved to the first cap: `a` along the feature's direction.
    const shift = s * a;
    const { face, regionFaces } = this.profileFace(sk, shift);
    const len = b - a;
    const vec = new oc.gp_Vec(dirv[0] * len, dirv[1] * len, dirv[2] * len);
    const prism = new oc.BRepPrimAPI_MakePrism(face, vec, false, true);
    prism.Build(this.range());
    if (!prism.IsDone()) throw new Error("FeatureExtrusion: Length: Could not extrude the sketch!");
    let solid = prism.Shape();
    if (this.gprops(solid, "volume").Mass() < 0) solid = solid.Reversed();

    // Names from history (Niulang D0030): the caps are the prism's first and last shapes; each side is what
    // one edge of the face generated. The face's edges are found by where they are, not by object identity,
    // because joining edges into a wire may give new edges.
    const E = this.E();
    const faces = this.index(solid, E.TopAbs_FACE);
    const inSolid = (h: O) => faces.get(h);
    const out: GeneratedFace[] = [];
    const named: { role: "start" | "end" | "side"; element?: string; faces: O[] }[] = [];
    // A cap of several regions is a compound of faces: the name stands for all of them (D0093).
    const cap = (h: O, role: "start" | "end") => {
      const xs = this.unique(h, E.TopAbs_FACE).map(inSolid).filter((x): x is O => !!x);
      for (const x of xs) out.push({ role, ...this.describe(x) });
      if (xs.length) named.push({ role, faces: xs });
    };
    cap(prism.FirstShape(), "start");
    cap(prism.LastShape(), "end");
    // By centroid and length: concentric circles (a washer, a ring with an island) share a centroid.
    const centroids = profileElements(sk).map((e) => ({ id: e.id, at: this.elementCentroid(sk, e, shift), length: this.elementLen(sk, e, shift), slack: lengthSlack(e) }));
    const seen = new Set<string>();
    for (const edge of this.unique(face, E.TopAbs_EDGE)) {
      const g = this.gprops(edge, "linear");
      const c = this.xyz(g.CentreOfMass());
      const l = g.Mass();
      const best = centroids.map((x) => ({ id: x.id, d: Math.max(0, Math.hypot(x.at[0] - c[0], x.at[1] - c[1], x.at[2] - c[2], x.length - l) - x.slack) })).sort((p, q) => p.d - q.d)[0];
      if (!best || best.d > 1e-4 || seen.has(best.id)) throw new Error(`couldn't tell which sketch element an edge of the face came from (nearest ${best?.id}, ${best?.d.toFixed(6)} mm)`);
      seen.add(best.id);
      const gen = prism.Generated(oc.TopoDS.Edge(edge)); // a prism of a face sweeps each edge into one face
      if (gen.Size() < 1) continue;
      const sideFace = inSolid(gen.First());
      if (sideFace) { out.push({ role: "side", element: best.id, ...this.describe(sideFace) }); named.push({ role: "side", element: best.id, faces: [sideFace] }); }
    }
    return { solid, faces: out, named, direction: dirv, extent: [a, b] as [number, number], face, regions: regionFaces.length };
  }

  // ── How a pad or pocket ends and leans, picked axes and planes, whole bodies (batch 43 n9, Niulang 0240) ─────────

  /**
   * A pad's or pocket's solid: the plain prism, or tapered (Niulang 0240). Each side of the sketch on its
   * own: its prism has its walls tilted about the sketch plane (BRepOffsetAPI_DraftAngle, as the draft feature), holes
   * widening when the outline does. FITTED: the same solids as FreeCAD 26.3.0's Pad and Pocket with TaperAngle
   * (endings-bodies-freecad.test.ts), its source not read. Splines and ellipses can't be tilted that way and say so.
   */
  private padSolid(sk: Sketch, st: PadParams & PadEnding, sign: 1 | -1, zeroWords?: string) {
    const t1 = st.taper ?? 0, t2 = st.sideType === "two-sides" ? (st.taper2 ?? t1) : t1;
    if (!t1 && !t2) return this.prism(sk, st, sign, st.length, zeroWords);
    for (const x of [t1, t2]) if (!(Math.abs(x) < 90)) throw new Error(`the taper must be between -90° and 90° (it's ${x}°)`);
    const [a, b] = (() => { try { return padExtent(st); } catch (e) { throw new Error(zeroWords ?? (e as Error).message); } })();
    if (a > 0 || b < 0) throw new Error("a tapered side leans from the sketch: the second length must go the other way (a positive number)");
    const odd = profileElements(sk).find((e) => e.type === "spline" || e.type === "ellipse");
    if (odd) throw new Error(`the taper can't lean the side of ${odd.id}: it's ${odd.type === "spline" ? "a spline" : "an ellipse"}, and only lines, arcs and circles can (draw it with arcs, or loft between two sketches)`);
    const half = (len: number, back: boolean, taper: number) => {
      const pr = this.prism(sk, { length: len, reversed: !!st.reversed !== back }, sign, len);
      return taper ? this.leaned(sk, pr, len, taper) : { solid: pr.solid, named: pr.named, regions: pr.regions };
    };
    const role = (named: SideNames, from: "start" | "end", to: "start" | "end"): SideNames => named.filter((n) => n.role === from).map((n) => ({ ...n, role: to }));
    const sides = (n: SideNames) => n.filter((x) => x.role === "side");
    const fwd = b > 0 ? half(b, false, t1) : undefined;
    const bwd = a < 0 ? half(-a, true, t2) : undefined;
    if (!fwd || !bwd) {
      const one = (fwd ?? bwd)!;
      return { ...one, named: fwd ? one.named : [...role(one.named, "end", "start"), ...role(one.named, "start", "end"), ...sides(one.named)] };
    }
    const op = new this.oc.BRepAlgoAPI_Fuse(fwd.solid, bwd.solid, this.range());
    if (!op.IsDone()) throw new Error("the two tapered sides couldn't be joined at the sketch");
    const own: Names = new Map();
    const put = (n: SideNames[number]) => {
      const k = `${n.role} ${n.element ?? ""}`;
      own.set(k, { feature: "", faces: [...(own.get(k)?.faces ?? []), ...n.faces] });
    };
    for (const n of [...role(bwd.named, "end", "start"), ...role(fwd.named, "end", "end"), ...sides(fwd.named), ...sides(bwd.named)]) put(n);
    const solid = op.Shape();
    return { solid, named: sideNames(this.remap(op, own, solid)), regions: fwd.regions };
  }

  /** A prism with its walls leaned `taper`° out (+) or in (−) from the sketch plane, its names followed. */
  private leaned(sk: Sketch, pr: { solid: O; named: SideNames; direction: Vec3; regions: number }, len: number, taper: number): { solid: O; named: SideNames; regions: number } {
    const oc = this.oc;
    const f = planeFrame(sk.plane);
    const room = taperRoom(sk);
    const holes = new Set(room.holes); // they widen when the outline does (as FreeCAD 26.3.0 Pad, measured)
    const tilt = (deg: number) => {
      const mk = new oc.BRepOffsetAPI_DraftAngle(pr.solid);
      const pln = new oc.gp_Pln(this.pnt(f.origin as Vec3), this.dir(f.n as Vec3));
      for (const n of pr.named) if (n.role === "side") for (const x of n.faces) {
        mk.Add(oc.TopoDS.Face(x), this.dir(pr.direction), ((holes.has(n.element ?? "") ? deg : -deg) * Math.PI) / 180, pln, true); // the draft tapers in for a positive angle
        if (!mk.AddDone()) throw new Error(`the side of ${n.element} can't lean`);
      }
      mk.Build(this.range());
      if (!mk.IsDone()) throw new Error("not done");
      const solid = mk.Shape();
      if (!new oc.BRepCheck_Analyzer(solid, true, false, false).IsValid()) throw new Error("not valid");
      const own: Names = new Map(pr.named.map((n) => [`${n.role} ${n.element ?? ""}`, { feature: "", faces: n.faces }] as const));
      return { solid, named: sideNames(this.remap(this.drafted(mk), own, solid)), regions: pr.regions };
    };
    // Where walls that lean towards each other meet before the end, worked out first (@niulang/core taper.ts): OCCT can
    // return a solid turned inside out there.
    const far = len * Math.tan((taper * Math.PI) / 180);
    const lim = far > 0 ? room.out : room.in;
    if (lim && Math.abs(far) > lim.offset - 1e-6) throw new Error(`the sides meet before the end: ${these(lim.elements)} ${lim.elements.length === 1 ? "has" : "have"} no room left at ${r3(len)} mm with ${r3(taper)}°. Less than ${r3(Math.abs((Math.atan(lim.offset / len) * 180) / Math.PI))}° fits this length, or less than ${r3(lim.offset / Math.abs(Math.tan((taper * Math.PI) / 180)))} mm this taper.`);
    try {
      return tilt(taper);
    } catch (e) {
      const m = e instanceof Error ? e.message : "";
      throw new Error(m.startsWith("the side of") ? m : `the walls can't lean ${r3(taper)}° over ${r3(len)} mm: they run into each other or don't close; try a smaller taper or a shorter length`);
    }
  }

  /**
   * A pad or pocket up to a chosen face or the next one (Niulang 0240), what FreeCAD's UpToFace and UpToFirst are for
   * (FITTED: compared with what 26.3.0 builds, its source not read): a long prism, cut where it meets
   * the chosen face's whole surface (a flat or round face carried on past its edges), or, for
   * the next face, by the body itself: a pad fills the gap in front of it, a pocket takes the first wall. The piece on the
   * sketch is the solid; its new faces are named `end`.
   */
  private padUpTo(sk: Sketch, st: { type?: string; upTo?: string; sideType?: string; reversed?: boolean; taper?: number; taper2?: number }, sign: 1 | -1, cur: O | undefined, names: Names) {
    const oc = this.oc;
    const E = this.E();
    const word = sign === 1 ? "pad" : "pocket";
    const next = st.type === "to-next";
    const to = next ? "to the next face" : "up to a face";
    if (!cur) throw new Error(`a ${word} ${to} needs a body to reach: give the first one a length`);
    if (st.sideType && st.sideType !== "one-side") throw new Error(`a ${word} ${to} goes one way from the sketch: choose One side`);
    if (st.taper || st.taper2) throw new Error(`a ${word} ${to} can't be tapered yet: give it a length, or draft its sides after`);
    if (!next && !st.upTo) throw new Error(`a ${word} up to a face needs the face: pick one`);
    const probe = this.prism(sk, { length: 1, reversed: !!st.reversed }, sign, 1);
    const box = new oc.Bnd_Box();
    oc.BRepBndLib.Add(cur, box, false);
    oc.BRepBndLib.Add(probe.face, box, false);
    box.SetGap(0);
    const len = 4 * Math.sqrt(box.SquareExtent());
    const pr = this.prism(sk, { length: len, reversed: !!st.reversed }, sign, len);
    const own: Names = new Map(pr.named.map((n) => [`${n.role} ${n.element ?? ""}`, { feature: "", faces: n.faces }] as const));
    let op: O;
    let missed: string;
    if (next) {
      op = sign === 1 ? new oc.BRepAlgoAPI_Cut(pr.solid, cur, this.range()) : new oc.BRepAlgoAPI_Common(pr.solid, cur, this.range());
      missed = sign === 1 ? "part of the profile meets nothing that way: the next face must cover it all (reverse it, make the profile smaller, or give a length)" : "the material goes on past the end";
    } else {
      const faces = this.facesOfRefs([st.upTo!], names);
      const g = this.geometryOfFaces(faces).geometry;
      const d = pr.direction;
      let sheet: O;
      if (g.type === "plane") {
        const n = g.normal;
        if (Math.abs(n[0] * d[0] + n[1] * d[1] + n[2] * d[2]) < 1e-9) throw new Error(`the ${word} runs alongside ${st.upTo} and never meets it: pick a face across its way`);
        const [u, v] = squareTo(n);
        const o = this.xyz(box.CornerMin()).map((x, i) => (x + this.xyz(box.CornerMax())[i]!) / 2) as Vec3;
        const off = (o[0] - g.origin[0]) * n[0] + (o[1] - g.origin[1]) * n[1] + (o[2] - g.origin[2]) * n[2];
        const at = (a: number, b: number): Vec3 => [0, 1, 2].map((i) => o[i]! - off * n[i]! + 4 * len * (a * u[i]! + b * v[i]!)) as Vec3;
        sheet = this.polygonFace([at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)]);
      } else if (g.type === "axis" && g.radius) {
        const cyl = new oc.BRepPrimAPI_MakeCylinder(new oc.gp_Ax2(this.pnt(g.origin.map((x, i) => x - 4 * len * g.dir[i]!) as Vec3), this.dir(g.dir)), g.radius, 8 * len, 2 * Math.PI).Shape();
        sheet = this.unique(cyl, E.TopAbs_FACE).find((f) => this.surfaceOf(f) === oc.GeomAbs_SurfaceType.GeomAbs_Cylinder);
      } else if (faces.length === 1) sheet = faces[0];
      else throw new Error(`${st.upTo} is ${faces.length} faces now: pick one flat or round face`);
      const args = new oc.NCollection_List_TopoDS_Shape();
      args.Append(pr.solid);
      const tls = new oc.NCollection_List_TopoDS_Shape();
      tls.Append(sheet);
      op = new oc.BRepAlgoAPI_Splitter();
      op.SetArguments(args);
      op.SetTools(tls);
      op.Build(this.range());
      missed = `it doesn't reach ${st.upTo}: that face isn't in front of the whole profile that way (reverse it, or pick another face)`;
    }
    if (!op.IsDone()) throw new Error(`the ${word} couldn't be cut where it meets ${next ? "the next face" : st.upTo}`);
    const out = op.Shape();
    const nm = this.remap(op, own, out);
    const has = (s: O, k: string) => nm.get(k)!.faces.some((f) => this.index(s, E.TopAbs_FACE).has(f));
    const kept = this.unique(out, E.TopAbs_SOLID).filter((s) => has(s, "start "));
    if (!kept.length) throw new Error(sign === 1 ? "there's no gap to fill: the sketch is already inside the body that way (reverse it)" : "there's no material at the sketch that way (reverse it, or give a length)");
    if (kept.some((s) => has(s, "end "))) throw new Error(missed);
    let solid: O = kept[0];
    if (kept.length > 1) {
      const comp = new oc.TopoDS_Compound();
      const bb = new oc.TopoDS_Builder();
      bb.MakeCompound(comp);
      for (const s of kept) bb.Add(comp, s);
      solid = comp;
    }
    const all = this.index(solid, E.TopAbs_FACE);
    const known = this.set();
    const named: SideNames = [];
    for (const n of sideNames(nm)) {
      const faces = n.faces.filter((f) => all.has(f));
      if (n.role === "end" || !faces.length) continue;
      for (const f of faces) known.add(f);
      named.push({ ...n, faces });
    }
    const ends = all.list.filter((f) => !known.has(f));
    if (ends.length) named.push({ role: "end", faces: ends });
    return { solid, named, regions: pr.regions };
  }

  /** The plane of a picked flat face (Niulang 0240). */
  private pickedPlane(ref: string, names: Names): { origin: Vec3; normal: Vec3 } {
    const g = this.geometryOfFaces(this.facesOfRefs([ref], names)).geometry;
    if (g.type !== "plane") throw new Error(`${ref} isn't flat, so it gives no plane: pick a flat face`);
    return { origin: g.origin as Vec3, normal: g.normal as Vec3 };
  }

  /**
   * The axis of a picked round face, or of a picked edge (Niulang 0240): a straight edge's own line, a round one's axis.
   * An edge has no way round of its own: its direction is the one whose largest part is positive, so an angle always turns
   * the same way.
   */
  private pickedAxis(st: { axisRef?: string; axisEdge?: EdgePick; axis?: { origin: Vec3; dir: Vec3 } }, names: Names, cur: O | undefined): { origin: Vec3; dir: Vec3 } | undefined {
    const oc = this.oc;
    if (!st.axisRef && !st.axisEdge) return st.axis;
    if (!cur) throw new Error("there is no body yet to take the axis from");
    if (st.axisRef) {
      const g = this.geometryOfFaces(this.facesOfRefs([st.axisRef], names)).geometry;
      if (g.type !== "axis") throw new Error(`${st.axisRef} isn't round, so it has no axis: pick a round face (a hole, a boss) or an edge`);
      return { origin: g.origin as Vec3, dir: g.dir as Vec3 };
    }
    const { edges } = this.edgesOf(st.axisEdge!, names, cur);
    let out: { origin: Vec3; dir: Vec3 } | undefined;
    for (const e of edges) {
      const c = new oc.BRepAdaptor_Curve(oc.TopoDS.Edge(e));
      const ty = c.GetType();
      let origin: Vec3, d: Vec3;
      if (ty === oc.GeomAbs_CurveType.GeomAbs_Line) {
        origin = this.xyz(c.Value(c.FirstParameter()));
        const q = this.xyz(c.Value(c.LastParameter()));
        d = [q[0] - origin[0], q[1] - origin[1], q[2] - origin[2]];
      } else if (ty === oc.GeomAbs_CurveType.GeomAbs_Circle) {
        const circ = c.Circle();
        origin = this.xyz(circ.Location());
        d = this.xyz(circ.Axis().Direction());
      } else throw new Error("the picked edge is neither straight nor round, so it gives no axis");
      const l = Math.hypot(d[0], d[1], d[2]);
      d = d.map((x) => x / l) as Vec3;
      const m = Math.max(...d.map(Math.abs));
      if (d.find((x) => Math.abs(x) > m - 1e-9)! < 0) d = d.map((x) => -x) as Vec3;
      if (!out) out = { origin, dir: d };
      else {
        const v = [0, 1, 2].map((i) => origin[i]! - out!.origin[i]!);
        const along = v[0]! * out.dir[0] + v[1]! * out.dir[1] + v[2]! * out.dir[2];
        const off = Math.hypot(...v.map((x, i) => x - along * out!.dir[i]!));
        if (off > 1e-6 || Math.hypot(...d.map((x, i) => x - out!.dir[i]!)) > 1e-6) throw new Error(`that pick is ${edges.length} edges with different axes: pick one edge`);
      }
    }
    if (!out) throw new Error("that pick has no edge to turn about");
    return out;
  }

  /** A turned feature's axis: given, or picked on the body. */
  private axisOf(st: { axisRef?: string; axisEdge?: EdgePick; axis?: { origin: Vec3; dir: Vec3 } }, names: Names, cur: O | undefined): { origin: Vec3; dir: Vec3 } {
    const a = this.pickedAxis(st, names, cur);
    if (!a) throw new Error("it needs an axis to turn about");
    return a;
  }

  /** The move of a whole-body direct edit (Niulang 0240). */
  private bodyMove(p: DirectParams & { op: DirectOp }, names: Names, cur: O): O {
    const oc = this.oc;
    const tr = new oc.gp_Trsf();
    if (p.op === "move-body") tr.SetTranslation(new oc.gp_Vec(p.by![0], p.by![1], p.by![2]));
    else if (p.op === "rotate-body") {
      const ax = this.axisOf(p, names, cur);
      tr.SetRotation(new oc.gp_Ax1(this.pnt(ax.origin), this.dir(ax.dir)), (p.angle! * Math.PI) / 180);
    } else if (p.op === "scale-body") tr.SetScale(this.pnt(p.about ?? [0, 0, 0]), p.factor!);
    else {
      const pl = p.planeRef ? this.pickedPlane(p.planeRef, names) : p.plane!;
      tr.SetMirror(new oc.gp_Ax2(this.pnt(pl.origin), this.dir(pl.normal)));
    }
    return tr;
  }

  /** A shape moved by `tr` with the faces named on it, as the whole body or a feature's own solid moves (Niulang 0240). */
  private movedWith(s: O, tr: O): { shape: O; to: (f: O) => O | undefined } {
    const mt = new this.oc.BRepBuilderAPI_Transform(s, tr, true, false);
    if (!mt.IsDone()) throw new Error("the body couldn't be moved");
    let shape = mt.Shape();
    if (this.unique(shape, this.E().TopAbs_SOLID).length && this.gprops(shape, "volume").Mass() < 0) shape = shape.Reversed();
    const index = this.index(shape, this.E().TopAbs_FACE);
    return { shape, to: (f) => index.get(mt.ModifiedShape(f)) };
  }
  private movedNames(names: Names, to: (f: O) => O | undefined): Names {
    return new Map([...names].map(([n, v]) => [n, { feature: v.feature, faces: v.faces.map(to).filter(Boolean) as O[] }] as const));
  }

  // ── Why it failed, by name (batch 43 n9, Niulang 0240) ──────────────────────────────────────────────────────────

  /** A face in words: its first name, else where it is. */
  private faceLabel(f: O, names: Names): string {
    for (const [n, v] of names) if (v.faces.some((x) => x.IsSame(f))) return n;
    return `the face at ${at3(this.xyz(this.gprops(f, "area").CentreOfMass()))}`;
  }

  /** An edge in words: the faces it is between, and its middle. */
  private edgeLabel(e: O, names: Names, solid: O): string {
    const E = this.E();
    const c = new this.oc.BRepAdaptor_Curve(this.oc.TopoDS.Edge(e));
    const mid = at3(this.xyz(c.Value((c.FirstParameter() + c.LastParameter()) / 2)));
    const by = this.unique(solid, E.TopAbs_FACE).filter((f) => this.index(f, E.TopAbs_EDGE).has(e)).map((f) => this.faceLabel(f, names));
    if (by.length === 2 && by[0] !== by[1]) return `the edge between ${by[0]} and ${by[1]}, at ${mid}`;
    return by.length ? `an edge of ${by[0]}, at ${mid}` : `the edge at ${mid}`;
  }

  /**
   * What is at fault when an operation on several things (edges to round, faces to tilt) fails, and what size would do:
   * each one alone (up to 24), else the first that breaks it with those before; then the size halved in (sixteenths of
   * the one asked, 4 tries) until one works on all of them; when even a sixteenth is too much, halved on down to about
   * 0.01 (`asked` is the size asked for). Every size named was tried on this body.
   */
  private culprits<T>(items: T[], asked: number, works: (items: T[], scale: number) => boolean): { bad: T[]; alone: boolean; fits: number; fails: number } {
    let bad = items;
    let alone = items.length === 1;
    if (items.length > 1 && items.length <= 24) {
      const b = items.filter((x) => !works([x], 1));
      if (b.length) { bad = b; alone = true; }
      else for (let k = 2; k <= items.length; k++) if (!works(items.slice(0, k), 1)) { bad = [items[k - 1]!]; break; }
    }
    let lo = 0, hi = 16;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (works(items, m / 16)) lo = m; else hi = m;
    }
    let fits = lo / 16, fails = hi / 16;
    while (!fits && fails > 2 ** -20 && (fails * Math.abs(asked)) / 2 >= 0.01) if (works(items, fails / 2)) fits = fails / 2; else fails /= 2;
    if (fits && !lo) for (let k = 0; k < 3; k++) { const m = (fits + fails) / 2; if (works(items, m)) fits = m; else fails = m; }
    return { bad, alone, fits, fails };
  }

  /** Every edge of a face, as lines to draw. */
  private outline(fs: O[]): Vec3[][] {
    return fs.flatMap((f) => this.unique(f, this.E().TopAbs_EDGE)).slice(0, 200).map((e) => this.polyline(e));
  }

  /**
   * The sketch's regions as faces on its plane moved `shift` along its normal (Niulang D0030, D0093): one face
   * per region, holes in them, several as one compound (FreeCAD 1.1.4 FeatureSketchBased.cpp
   * `ProfileBased::getTopoShapeVerifiedFace`). Shared by the prism (pad, pocket) and the revolve (D0143).
   */
  private profileFace(sk: Sketch, shift: number): { face: O; regionFaces: O[] } {
    const oc = this.oc;
    const prof = profileOf(sk);
    if (!prof.regions.length) throw new Error("Creating a face from sketch failed");
    const f = planeFrame(sk.plane);
    const byId = new Map(profileElements(sk).map((e) => [e.id, e] as const));
    const wireOf = (loop: (typeof prof.regions)[number]["outer"]) => {
      const mw = new oc.BRepBuilderAPI_MakeWire();
      for (const st of loop.steps) {
        const e = byId.get(st.element)!;
        let edge = this.edgeOf(sk, e, shift);
        if (st.reversed) edge = oc.TopoDS.Edge(edge.Reversed()); // typed again: Add() picks its overload by the argument's class
        mw.Add(edge);
      }
      if (!mw.IsDone()) throw new Error(`couldn't join the loop ${loop.steps.map((x) => x.element).join(", ")} into a wire`);
      return mw.Wire();
    };
    const origin: Vec3 = [0, 1, 2].map((i) => f.origin[i]! + shift * f.n[i]!) as Vec3;
    const pln = new oc.gp_Pln(new oc.gp_Ax3(this.pnt(origin), this.dir(f.n), this.dir(f.x)));
    const regionFaces = prof.regions.map((region) => {
      const mf = new oc.BRepBuilderAPI_MakeFace(pln, wireOf(region.outer), true);
      for (const h of region.holes) mf.Add(wireOf(h));
      if (!mf.IsDone()) throw new Error("Creating a face from sketch failed");
      return mf.Face();
    });
    // One region: the face itself (as before); several: a compound of their faces, extruded together.
    let face: O = regionFaces[0]!;
    if (regionFaces.length > 1) {
      const comp = new oc.TopoDS_Compound();
      const bb = new oc.TopoDS_Builder();
      bb.MakeCompound(comp);
      for (const rf of regionFaces) bb.Add(comp, rf);
      face = comp;
    }
    return { face, regionFaces };
  }

  /**
   * A revolve or groove (batch 19 item 2, Niulang D0143): the sketch's regions turned about the axis, after FreeCAD
   * 1.1.4 FeatureRevolution.cpp `Revolution::execute` (Angle in (0°, 360°]; Midplane starts at −Angle/2; TwoAngles
   * starts at −Angle2 and turns Angle + Angle2; Reversed turns the other way) with `BRepPrimAPI_MakeRevol` as
   * FreeCAD's `TopoShape::makeElementRevolve` does. Names from history (D0030): the start and end faces (none on
   * a full turn), and each sketch element's swept face.
   */
  private revolve(sk: Sketch, st: { axis: { origin: Vec3; dir: Vec3 }; angle: number; angle2?: number; sideType?: "one-side" | "two-sides" | "symmetric"; reversed?: boolean }) {
    const oc = this.oc;
    const { face, regionFaces } = this.profileFace(sk, 0);
    let total = st.angle, start = 0;
    if (st.sideType === "symmetric") start = -st.angle / 2;
    else if (st.sideType === "two-sides") (total = st.angle + (st.angle2 ?? 0)), (start = -(st.angle2 ?? 0));
    if (!(total > 0)) throw new Error("Revolve angle must be greater than zero");
    if (total > 360 + 1e-9) throw new Error("Angle of revolution too large");
    const sg = st.reversed ? -1 : 1;
    const ax = new oc.gp_Ax1(this.pnt(st.axis.origin), this.dir(st.axis.dir.map((x) => sg * x) as Vec3));
    let base: O = face;
    let moved: O | undefined;
    if (start) {
      const tr = new oc.gp_Trsf();
      tr.SetRotation(ax, (start * Math.PI) / 180);
      moved = new oc.BRepBuilderAPI_Transform(face, tr, true, false);
      base = moved.Shape();
    }
    const full = Math.abs(total - 360) < 1e-9;
    const mk = new oc.BRepPrimAPI_MakeRevol(base, ax, (Math.min(total, 360) * Math.PI) / 180, true);
    mk.Build(this.range());
    if (!mk.IsDone()) throw new Error("Could not revolve the sketch!");
    let solid = mk.Shape();
    if (this.gprops(solid, "volume").Mass() < 0) solid = solid.Reversed();
    const E = this.E();
    const faces = this.index(solid, E.TopAbs_FACE);
    const inSolid = (h: O) => faces.get(h);
    const named: { role: "start" | "end" | "side"; element?: string; faces: O[] }[] = [];
    if (!full) {
      for (const [h, role] of [[mk.FirstShape(), "start"], [mk.LastShape(), "end"]] as const) {
        const xs = this.unique(h, E.TopAbs_FACE).map(inSolid).filter((x): x is O => !!x);
        if (xs.length) named.push({ role, faces: xs });
      }
    }
    const centroids = profileElements(sk).map((e) => ({ id: e.id, at: this.elementCentroid(sk, e, 0), length: this.elementLen(sk, e, 0), slack: lengthSlack(e) }));
    const seen = new Set<string>();
    for (const edge of this.unique(face, E.TopAbs_EDGE)) {
      const g = this.gprops(edge, "linear");
      const c = this.xyz(g.CentreOfMass());
      const l = g.Mass();
      const best = centroids.map((x) => ({ id: x.id, d: Math.max(0, Math.hypot(x.at[0] - c[0], x.at[1] - c[1], x.at[2] - c[2], x.length - l) - x.slack) })).sort((p, q) => p.d - q.d)[0];
      if (!best || best.d > 1e-4 || seen.has(best.id)) throw new Error(`couldn't tell which sketch element an edge of the face came from (nearest ${best?.id}, ${best?.d.toFixed(6)} mm)`);
      seen.add(best.id);
      const e2 = moved ? moved.ModifiedShape(edge) : edge;
      const gen = this.list(mk.Generated(oc.TopoDS.Edge(e2))).map(inSolid).filter((x): x is O => !!x);
      if (gen.length) named.push({ role: "side", element: best.id, faces: gen }); // an edge on the axis sweeps no face
    }
    return { solid, named, regions: regionFaces.length };
  }

  /**
   * A sweep (batch 19 item 3, Niulang D0147): the profile's region along the path, after FreeCAD 1.1.4 FeaturePipe.cpp
   * `Pipe::execute` in Standard mode (OCCT `BRepOffsetAPI_MakePipe`, corrected Frenet). The path's lines and arcs
   * are joined end to end in the order they're listed. Names from history: start / end, each profile element's side.
   */
  private sweep(profile: Sketch, path: Sketch | undefined, helix: HelixParams | undefined, o: { paths?: Sketch[]; points?: Vec3[]; twist?: number; endScale?: number; guide?: Sketch } = {}) {
    const oc = this.oc;
    const paths = [...(path ? [path] : []), ...(o.paths ?? [])];
    if ([paths.length > 0, !!o.points, !!helix].filter(Boolean).length > 1) throw new Error("Sweep: a path is sketches, or points, or a helix: choose one");
    if (o.twist || (o.endScale !== undefined && o.endScale !== 1) || o.guide) {
      if (!paths.length && !o.points && !helix) throw new Error("Sweep: a path sketch or a helix is needed");
      return this.skinSolid(sweepSkin(profile, helix ? { helix } : o.points ? { points: o.points } : { paths }, { twist: o.twist, scale: o.endScale, guide: o.guide }), "Sweep");
    }
    const E = this.E();
    const { face, regionFaces } = this.profileFace(profile, 0);
    if (regionFaces.length !== 1) throw new Error("Sweep: the profile must be one closed region");
    let spine: O;
    if (helix) spine = this.helixWire(helix);
    else if (o.points) {
      checkSweep(profile, { points: o.points });
      spine = new oc.BRepBuilderAPI_MakeWire(new oc.BRepBuilderAPI_MakeEdge(this.bspline(curveThrough(o.points))).Edge()).Wire();
    } else {
      if (!paths.length) throw new Error("Sweep: a path sketch or a helix is needed");
      // The sketches' elements end to end in space, from the end at the profile (one sketch, or several for a path that isn't flat; Niulang 0241).
      const from = profileMiddle(profile);
      const mw = new oc.BRepBuilderAPI_MakeWire();
      const ordered = paths.length > 1 || pathCorner(paths, from) !== undefined;
      if (ordered) for (const x of pathOrder(paths, from)) {
        const e = this.edgeOf(paths[x.sketch]!, x.element, 0);
        mw.Add(x.reversed ? oc.TopoDS.Edge(e.Reversed()) : e);
        if (!mw.IsDone()) throw new Error("Sweep: the path's lines and arcs must join end to end");
      }
      else for (const e of profileElements(paths[0]!)) mw.Add(this.edgeOf(paths[0]!, e, 0));
      if (!mw.IsDone()) throw new Error("Sweep: the path's lines and arcs must join end to end");
      spine = mw.Wire();
      checkSweep(profile, { paths });
      if (ordered && pathCorner(paths, from)) return this.mitred(profile, spine, face);
    }
    const mk = new oc.BRepOffsetAPI_MakePipe(spine, face);
    mk.Build(this.range());
    if (!mk.IsDone()) throw new Error("Sweep: could not move the profile along the path (is the profile at the path's start, across it?)");
    let solid = mk.Shape();
    if (this.gprops(solid, "volume").Mass() < 0) solid = solid.Reversed();
    const faces = this.index(solid, E.TopAbs_FACE);
    const inSolid = (h: O) => faces.get(h);
    const named: { role: "start" | "end" | "side"; element?: string; faces: O[] }[] = [];
    for (const [h, role] of [[mk.FirstShape(), "start"], [mk.LastShape(), "end"]] as const) {
      const xs = this.unique(h, E.TopAbs_FACE).map(inSolid).filter((x): x is O => !!x);
      if (xs.length) named.push({ role, faces: xs });
    }
    const centroids = profileElements(profile).map((e) => ({ id: e.id, at: this.elementCentroid(profile, e, 0), length: this.elementLen(profile, e, 0), slack: lengthSlack(e) }));
    for (const edge of this.unique(face, E.TopAbs_EDGE)) {
      const g = this.gprops(edge, "linear");
      const c = this.xyz(g.CentreOfMass());
      const best = centroids.map((x) => ({ id: x.id, d: Math.max(0, Math.hypot(x.at[0] - c[0], x.at[1] - c[1], x.at[2] - c[2], x.length - g.Mass()) - x.slack) })).sort((p, q) => p.d - q.d)[0];
      if (!best || best.d > 1e-4) continue;
      const gen = this.list(mk.Generated(edge)).map(inSolid).filter((x): x is O => !!x);
      if (gen.length) named.push({ role: "side", element: best.id, faces: gen });
    }
    return { solid, named };
  }

  /**
   * A cable route's solid (Qixi Q0025, batch 33 n1): each branch's centreline (lines and round corners from route.ts,
   * rounded there as FreeCAD's DraftGeomUtils.filletWire rounds a wire) with a round profile of its diameter swept
   * along it, as FreeCAD 1.1.4's Arch Pipe sweeps its profile (Mod/BIM/ArchPipe.py `_ArchPipe.execute`: the profile
   * moved to the wire's first point, square to its first edge, then `wire.makePipeShell([profile], True, False, 2)`,
   * i.e. Part's TopoShape::makePipeShell: OCCT BRepOffsetAPI_MakePipeShell, solid, not Frenet, transition mode 2 =
   * RoundCorner; profile added without contact or correction). A ball at each breakout joins the branches there; all
   * fused into one solid, or kept as a compound when the fuse fails (FITTED fallback: a route still shows).
   */
  routeSweep(params: EngineMethods["routeSweep"]["params"]): EngineMethods["routeSweep"]["result"] {
    const oc = this.oc;
    const solids: O[] = [];
    for (const b of params.branches) {
      if (!b.segments.length) continue;
      if (!(b.diameter > 0)) throw new Error(`Route branch ${b.id}: its diameter must be greater than zero`);
      const mw = new oc.BRepBuilderAPI_MakeWire();
      for (const g of b.segments) {
        const e = g.kind === "line"
          ? new oc.BRepBuilderAPI_MakeEdge(this.pnt(g.from), this.pnt(g.to)).Edge()
          : new oc.BRepBuilderAPI_MakeEdge(new oc.GC_MakeArcOfCircle(this.pnt(g.from), this.pnt(g.mid), this.pnt(g.to)).Value()).Edge();
        mw.Add(e);
      }
      if (!mw.IsDone()) throw new Error(`Route branch ${b.id}: its pieces don't join end to end`);
      const spine = mw.Wire();
      const first = b.segments[0]!;
      const start = first.from;
      const towards = first.kind === "line" ? first.to : first.mid;
      const t: Vec3 = [towards[0] - start[0], towards[1] - start[1], towards[2] - start[2]];
      // An arc's first tangent is square to its radius at the start: (mid − start) is near enough for a short
      // first arc only, so take it from the centre instead.
      const tangent: Vec3 = first.kind === "arc" ? (() => {
        const r: Vec3 = [start[0] - first.center[0], start[1] - first.center[1], start[2] - first.center[2]];
        const n: Vec3 = [r[1] * t[2] - r[2] * t[1], r[2] * t[0] - r[0] * t[2], r[0] * t[1] - r[1] * t[0]];
        return [n[1] * r[2] - n[2] * r[1], n[2] * r[0] - n[0] * r[2], n[0] * r[1] - n[1] * r[0]] as Vec3;
      })() : t;
      const circle = new oc.BRepBuilderAPI_MakeEdge(new oc.gp_Circ(new oc.gp_Ax2(this.pnt(start), this.dir(tangent)), b.diameter / 2)).Edge();
      const profile = new oc.BRepBuilderAPI_MakeWire(circle).Wire();
      const mk = new oc.BRepOffsetAPI_MakePipeShell(spine);
      mk.SetMode(false);
      mk.SetTransitionMode(oc.BRepBuilderAPI_TransitionMode.BRepBuilderAPI_RoundCorner);
      mk.Add(profile, false, false);
      mk.Build(this.range());
      if (!mk.IsDone()) throw new Error(`Route branch ${b.id}: the profile couldn't be swept along it (a corner tighter than the cable is thick?)`);
      mk.MakeSolid();
      let solid = mk.Shape();
      if (this.gprops(solid, "volume").Mass() < 0) solid = solid.Reversed();
      solids.push(solid);
    }
    for (const j of params.joints ?? []) if (j.diameter > 0) solids.push(new oc.BRepPrimAPI_MakeSphere(this.pnt(j.at), j.diameter / 2).Shape());
    if (!solids.length) throw new Error("Route: no branch has a shape to sweep yet");
    let shape: O = solids[0]!;
    try {
      for (const next of solids.slice(1)) {
        const f = new oc.BRepAlgoAPI_Fuse(shape, next, this.range());
        if (!f.IsDone()) throw new Error("fuse");
        shape = f.Shape();
      }
    } catch {
      const comp = new oc.TopoDS_Compound();
      const bb = new oc.TopoDS_Builder();
      bb.MakeCompound(comp);
      for (const x of solids) bb.Add(comp, x);
      shape = comp;
    }
    return { shape: this.keep(shape), props: this.props(shape), branches: params.branches.filter((b) => b.segments.length).length };
  }

  /**
   * A helix as a wire (Niulang D0147), as FreeCAD 1.1.4 builds one (Part TopoShape::makeHelix: a 2D line on a
   * cylindrical surface, Geom2d_Line from (0, 0) along (±2π, pitch), its 3D curve built with BRepLib::BuildCurves3d).
   * It starts at `radius` along `xDir` from the axis and climbs `height` along it.
   */
  private helixWire(h: HelixParams): O {
    const oc = this.oc;
    if (!(h.pitch > 0) || !(h.height > 0) || !(h.radius > 0)) throw new Error("Helix: pitch, height and radius must be greater than zero");
    const ax3 = new oc.gp_Ax3(this.pnt(h.axis.origin), this.dir(h.axis.dir), this.dir(h.xDir));
    const surf = new oc.Geom_CylindricalSurface(ax3, h.radius);
    const line = new oc.Geom2d_Line(new oc.gp_Pnt2d(0, 0), new oc.gp_Dir2d((h.leftHanded ? -1 : 1) * 2 * Math.PI, h.pitch));
    const turns = h.height / h.pitch;
    const e = new oc.BRepBuilderAPI_MakeEdge(line, surf, 0, turns * Math.hypot(2 * Math.PI, h.pitch)).Edge();
    oc.BRepLib.BuildCurves3d(e);
    const mw = new oc.BRepBuilderAPI_MakeWire();
    mw.Add(e);
    if (!mw.IsDone()) throw new Error("Helix: couldn't make its wire");
    return mw.Wire();
  }

  /**
   * Where a pattern puts its copies (Niulang D0146): the transformations after the first (the original stays), as
   * FreeCAD 1.1.4 computes them. LinearPattern (FeatureLinearPattern.cpp, overall-length mode): offset
   * length / (occurrences − 1) along the direction. PolarPattern (FeaturePolarPattern.cpp): angle / occurrences when
   * the angle is a full turn, else angle / (occurrences − 1). Mirrored (FeatureMirrored.cpp): one mirror across the plane.
   */
  private patternPlaces(st: { pattern: "linear" | "polar" | "mirror" | "curve" | "table"; occurrences: number; direction?: Vec3; length?: number; axis?: { origin: Vec3; dir: Vec3 }; angle?: number; plane?: { origin: Vec3; normal: Vec3 }; path?: Sketch; align?: boolean; positions?: Vec3[] }): O[] {
    const oc = this.oc;
    const out: O[] = [];
    if (st.pattern === "table") {
      // Niulang D0171: one copy per row, moved by that row's offset (SolidWorks' table-driven pattern; FreeCAD has none).
      if (!st.positions?.length) throw new Error("A table pattern needs at least one position (an offset from the original)");
      for (const v of st.positions) {
        const tr = new oc.gp_Trsf();
        tr.SetTranslation(new oc.gp_Vec(v[0], v[1], v[2]));
        out.push(tr);
      }
      return out;
    }
    if (st.pattern === "curve") {
      // Niulang D0171, after FreeCAD 1.1.4 Draft PathArray (draftobjects/patharray.py: copies spread evenly by length
      // along the path's edges, Align turning each with the path's tangent). Here the original stays where it is and
      // each copy moves by where the path has gone since its start (SolidWorks' curve-driven pattern does the same;
      // FITTED, not FreeCAD's, which puts the shape's own origin on the path); `align` turns it in the sketch's plane
      // by how much the tangent has turned.
      if (!st.path) throw new Error("A pattern along a curve needs a path sketch");
      const fr = planeFrame(st.path.plane);
      const places = chainPlaces(profileElements(st.path), st.occurrences, st.length);
      const at3 = ([u, v]: [number, number]): Vec3 => [0, 1, 2].map((i) => fr.origin[i]! + u * fr.x[i]! + v * fr.y[i]!) as Vec3;
      const p0 = at3(places[0]!.at), t0 = places[0]!.tangent;
      for (const pl of places.slice(1)) {
        const p = at3(pl.at);
        const move = new oc.gp_Trsf();
        move.SetTranslation(new oc.gp_Vec(p[0] - p0[0], p[1] - p0[1], p[2] - p0[2]));
        if (st.align !== false) {
          const turn = Math.atan2(t0[0] * pl.tangent[1] - t0[1] * pl.tangent[0], t0[0] * pl.tangent[0] + t0[1] * pl.tangent[1]);
          const rot = new oc.gp_Trsf();
          rot.SetRotation(new oc.gp_Ax1(this.pnt(p0), this.dir(fr.n)), turn);
          out.push(move.Multiplied(rot)); // turned about the start, then moved: the same as moved, then turned about its place
        } else out.push(move);
      }
      return out;
    }
    if (st.pattern === "mirror") {
      if (!st.plane) throw new Error("A mirror needs a plane");
      const tr = new oc.gp_Trsf();
      tr.SetMirror(new oc.gp_Ax2(this.pnt(st.plane.origin), this.dir(st.plane.normal)));
      return [tr];
    }
    const n = st.occurrences;
    if (n < 2) return out;
    if (st.pattern === "linear") {
      if (!st.direction) throw new Error("A linear pattern needs a direction");
      const d = st.direction, l = Math.hypot(d[0], d[1], d[2]);
      if (!(l > 0)) throw new Error("A linear pattern's direction has no length");
      const step = (st.length ?? 10) / (n - 1);
      for (let k = 1; k < n; k++) {
        const tr = new oc.gp_Trsf();
        tr.SetTranslation(new oc.gp_Vec((d[0] / l) * step * k, (d[1] / l) * step * k, (d[2] / l) * step * k));
        out.push(tr);
      }
      return out;
    }
    if (!st.axis) throw new Error("A polar pattern needs an axis");
    const angle = st.angle ?? 360;
    if (!(angle > 0 && angle <= 360)) throw new Error("Angle must be between 0 and 360 degrees");
    const step = Math.abs(angle - 360) < 1e-9 ? angle / n : angle / (n - 1);
    const ax = new oc.gp_Ax1(this.pnt(st.axis.origin), this.dir(st.axis.dir));
    for (let k = 1; k < n; k++) {
      const tr = new oc.gp_Trsf();
      tr.SetRotation(ax, (step * k * Math.PI) / 180);
      out.push(tr);
    }
    return out;
  }

  /** Is a point inside a solid? A tiny cube there, and whether the solid holds most of it. */
  private inside(p: Vec3, s: O, h = 1e-3): boolean {
    const oc = this.oc;
    const cube = new oc.BRepPrimAPI_MakeBox(this.pnt([p[0] - h, p[1] - h, p[2] - h]), this.pnt([p[0] + h, p[1] + h, p[2] + h])).Shape();
    const c = new oc.BRepAlgoAPI_Common(s, cube, this.range());
    return c.IsDone() && this.gprops(c.Shape(), "volume").Mass() > 4 * h * h * h;
  }

  /** A planar face from points in order (a closed polygon). */
  private polygonFace(pts: Vec3[]): O {
    const oc = this.oc;
    const mw = new oc.BRepBuilderAPI_MakeWire();
    for (let i = 0; i < pts.length; i++) mw.Add(new oc.BRepBuilderAPI_MakeEdge(this.pnt(pts[i]!), this.pnt(pts[(i + 1) % pts.length]!)).Edge());
    return new oc.BRepBuilderAPI_MakeFace(mw.Wire(), true).Face();
  }

  /**
   * A rib or web (batch 20 item D, Niulang D0170) from an open sketch: the empty space in a slab `thickness` thick
   * along the sketch's plane, split by the sketch's line (extended straight on at both ends), and the piece on one side
   * of the line that the body closes in: the gap the rib fills. The side with the smaller closed gap unless `flip`.
   * Faces: `start` / `end` (the slab's two plane faces), `side-<element>` (the face along each element of the line).
   * FreeCAD has no rib (SolidWorks' Rib, "parallel to sketch", is the model); checked against the same piece padded.
   */
  private rib(sk: Sketch, st: { thickness: number; side: "both" | "first" | "second"; flip?: boolean }, body: O) {
    const oc = this.oc;
    const E = this.E();
    const t = st.thickness;
    if (!(t > 0)) throw new Error("Rib thickness must be greater than zero");
    const els = profileElements(sk).filter((e) => e.type !== "circle");
    if (!els.length) throw new Error("Rib: the sketch has no lines, arcs or splines (a rib is grown from an open line)");
    const ends = chainEnds(els);
    if (ends.closed) throw new Error("Rib: the line is closed; a rib is grown from an open line (pad a closed profile instead)");
    const fr = planeFrame(sk.plane);
    const [lo, hi] = st.side === "both" ? [-t / 2, t / 2] : st.side === "first" ? [0, t] : [-t, 0];
    const box = new oc.Bnd_Box();
    oc.BRepBndLib.Add(body, box, false);
    const bmin = this.xyz(box.CornerMin()), bmax = this.xyz(box.CornerMax());
    const D = 2 * Math.hypot(bmax[0] - bmin[0], bmax[1] - bmin[1], bmax[2] - bmin[2]) + 10;
    const mid3 = [0, 1, 2].map((i) => (bmin[i]! + bmax[i]!) / 2 - fr.origin[i]!);
    const u0 = mid3[0]! * fr.x[0] + mid3[1]! * fr.x[1] + mid3[2]! * fr.x[2], v0 = mid3[0]! * fr.y[0] + mid3[1]! * fr.y[1] + mid3[2]! * fr.y[2];
    const at = (u: number, v: number, w: number): Vec3 => [0, 1, 2].map((i) => fr.origin[i]! + u * fr.x[i]! + v * fr.y[i]! + w * fr.n[i]!) as Vec3;
    const nv = (k: number) => new oc.gp_Vec(fr.n[0] * k, fr.n[1] * k, fr.n[2] * k);
    // The slab: a square far bigger than the body, `lo` to `hi` along the normal.
    const square = this.polygonFace([at(u0 - D, v0 - D, lo), at(u0 + D, v0 - D, lo), at(u0 + D, v0 + D, lo), at(u0 - D, v0 + D, lo)]);
    const slab = new oc.BRepPrimAPI_MakePrism(square, nv(hi - lo), false, true).Shape();
    // The cutting sheet: the line, straight on at both ends past the slab, through the slab's whole thickness.
    const far = 3 * D;
    const mw = new oc.BRepBuilderAPI_MakeWire();
    const w0 = lo - 1;
    mw.Add(new oc.BRepBuilderAPI_MakeEdge(this.pnt(at(ends.start[0] + ends.startOut[0] * far, ends.start[1] + ends.startOut[1] * far, w0)), this.pnt(at(ends.start[0], ends.start[1], w0))).Edge());
    for (const { element: e } of chainOf(els)) mw.Add(this.edgeOf(sk, e, w0));
    mw.Add(new oc.BRepBuilderAPI_MakeEdge(this.pnt(at(ends.end[0], ends.end[1], w0)), this.pnt(at(ends.end[0] + ends.endOut[0] * far, ends.end[1] + ends.endOut[1] * far, w0))).Edge());
    if (!mw.IsDone()) throw new Error("Rib: the sketch's lines and arcs must join end to end");
    const sheet = new oc.BRepPrimAPI_MakePrism(mw.Wire(), nv(hi - lo + 2), false, true).Shape();
    const cut = new oc.BRepAlgoAPI_Cut(slab, body, this.range());
    if (!cut.IsDone()) throw new Error("Rib: couldn't take the body out of the rib's slab");
    const args = new oc.NCollection_List_TopoDS_Shape();
    args.Append(cut.Shape());
    const tls = new oc.NCollection_List_TopoDS_Shape();
    tls.Append(sheet);
    const sp = new oc.BRepAlgoAPI_Splitter();
    sp.SetArguments(args);
    sp.SetTools(tls);
    sp.Build(this.range());
    if (!sp.IsDone()) throw new Error("Rib: couldn't split the gap along the line");
    const pieces = this.unique(sp.Shape(), E.TopAbs_SOLID);
    // A point just each side of the line's middle, half way through the slab: which piece holds it.
    const midPlace = chainPlaces(els, 3)[1]!;
    const left: [number, number] = [-midPlace.tangent[1], midPlace.tangent[0]];
    const eps = Math.min(0.05, t / 4);
    const wm = (lo + hi) / 2;
    const pieceAt = (k: 1 | -1) => pieces.find((x) => this.inside(at(midPlace.at[0] + left[0] * eps * k, midPlace.at[1] + left[1] * eps * k, wm), x, eps / 4));
    const bounded = (x: O) => {
      const b = new oc.Bnd_Box();
      oc.BRepBndLib.Add(x, b, false);
      const p = this.xyz(b.CornerMin()), q = this.xyz(b.CornerMax());
      // the piece's box, its corners in the plane's (u, v): well inside the square, or it runs out to the slab's rim
      for (const cx of [p[0], q[0]]) for (const cy of [p[1], q[1]]) for (const cz of [p[2], q[2]]) {
        const d = [cx - fr.origin[0], cy - fr.origin[1], cz - fr.origin[2]];
        const u = d[0]! * fr.x[0] + d[1]! * fr.x[1] + d[2]! * fr.x[2], v = d[0]! * fr.y[0] + d[1]! * fr.y[1] + d[2]! * fr.y[2];
        if (Math.abs(u - u0) > D - 1e-3 || Math.abs(v - v0) > D - 1e-3) return false;
      }
      return true;
    };
    const L = pieceAt(1), R = pieceAt(-1);
    const sides = [L, R].filter((x): x is O => !!x && bounded(x));
    let pick: O | undefined = sides.length === 2 ? (this.gprops(sides[0]!, "volume").Mass() <= this.gprops(sides[1]!, "volume").Mass() ? sides[0] : sides[1]) : sides[0];
    if (st.flip) pick = pick === L ? R : pick === R ? L : undefined;
    if (!pick || !bounded(pick)) throw new Error(`Rib: the line doesn't close a gap against the body${st.flip ? " on the flipped side" : ""}; its ends must reach the body (they're carried straight on until they meet it)${st.flip ? "" : ", or try flipping it"}`);
    const solid = pick;
    // Names: the slab's two plane faces, and each element's face along the line.
    const named: { role: "start" | "end" | "side"; element?: string; faces: O[] }[] = [];
    const add = (role: "start" | "end" | "side", faces: O[], element?: string) => { if (faces.length) named.push({ role, faces, ...(element ? { element } : {}) }); };
    const faces = this.unique(solid, E.TopAbs_FACE);
    const caps: Record<"start" | "end", O[]> = { start: [], end: [] };
    const bySide = new Map<string, O[]>();
    const edges = els.map((e) => ({ id: e.id, edge: this.edgeOf(sk, e, wm) }));
    for (const f of faces) {
      const q = this.interior(f);
      const w = (q[0] - fr.origin[0]) * fr.n[0] + (q[1] - fr.origin[1]) * fr.n[1] + (q[2] - fr.origin[2]) * fr.n[2];
      if (Math.abs(w - lo) < 1e-6) { caps.start.push(f); continue; }
      if (Math.abs(w - hi) < 1e-6) { caps.end.push(f); continue; }
      const flat: Vec3 = [0, 1, 2].map((i) => q[i]! + (wm - w) * fr.n[i]!) as Vec3;
      const e = edges.find((x) => this.distance(flat, x.edge) < 1e-5);
      if (e) bySide.set(e.id, [...(bySide.get(e.id) ?? []), f]);
    }
    add("start", caps.start);
    add("end", caps.end);
    for (const [id, fs] of bySide) add("side", fs, id);
    return { solid, named };
  }

  /**
   * A thickened face (batch 20 item D, Niulang D0170): each face grown into a layer `thickness` thick along its outward
   * normal (out) or into the body (in), as FreeCAD 1.1.4's Part Thickness does for a lone face (Part/App/FeatureOffset.cpp
   * `Thickness::execute` → TopoShape::makeElementThickSolid; OCCT BRepOffsetAPI_MakeThickSolid, simple offset for a face).
   * The layer's far face is named `end`.
   */
  private thicken(faces: O[], thickness: number, side: "out" | "in"): { solid: O; far: O[] } {
    const oc = this.oc;
    const E = this.E();
    if (!(thickness > 0)) throw new Error("Thickness must be greater than zero");
    let solid: O | undefined;
    const fars: { face: O; from: O }[] = [];
    for (const f of faces) {
      const mk = new oc.BRepOffsetAPI_MakeThickSolid();
      try {
        mk.MakeThickSolidBySimple(f, side === "out" ? thickness : -thickness);
        if (!mk.IsDone()) throw new Error("not done");
      } catch {
        throw new Error(`Thicken failed: this face can't be offset by ${thickness} mm (a curved face tighter than that, offset inward, is the usual cause)`);
      }
      let layer = mk.Shape();
      const sol = this.unique(layer, E.TopAbs_SOLID);
      if (!sol.length) throw new Error("Thicken: the offset made no solid");
      layer = sol[0];
      if (this.gprops(layer, "volume").Mass() < 0) layer = layer.Reversed();
      for (const g of this.unique(layer, E.TopAbs_FACE)) {
        const d = this.distance(this.interior(g), f);
        if (Math.abs(d - thickness) < 1e-5) fars.push({ face: g, from: f });
      }
      solid = solid ? new oc.BRepAlgoAPI_Fuse(solid, layer, this.range()).Shape() : layer;
    }
    // After joining several layers the far faces are found again on the joined solid by where they are.
    const all = this.unique(solid, E.TopAbs_FACE);
    const far = all.filter((g) => fars.some((x) => Math.abs(this.distance(this.interior(g), x.from) - thickness) < 1e-5 && this.distance(this.interior(g), x.face) < 1e-5));
    return { solid, far };
  }

  /** A surface's outward normal (its face's orientation counted) at a point of one of its edges, half way along it. */
  private normalAtEdge(edge: O, face: O): Vec3 {
    const oc = this.oc;
    const f = oc.TopoDS.Face(face);
    const c = new oc.BRepAdaptor_Curve2d(oc.TopoDS.Edge(edge), f);
    const uv = c.Value((c.FirstParameter() + c.LastParameter()) / 2);
    const p = new oc.gp_Pnt(0, 0, 0), n = new oc.gp_Vec(0, 0, 0);
    new oc.BRepGProp_Face(f, false).Normal(uv.X(), uv.Y(), p, n);
    const v = this.xyz(n), l = Math.hypot(...v) || 1;
    return v.map((x) => x / l) as Vec3;
  }

  /** The first edge where two faces of a sheet meet at an angle (more than about 0.1°), undefined when it's smooth all over. */
  private crease(sheet: O): O | undefined {
    const E = this.E();
    const on = this.set();
    const faces: O[][] = [];
    for (const f of this.unique(sheet, E.TopAbs_FACE)) for (const e of this.unique(f, E.TopAbs_EDGE)) {
      if (this.oc.BRep_Tool.Degenerated(this.oc.TopoDS.Edge(e))) continue;
      const i = on.indexOf(e);
      if (i < 0) { on.add(e); faces.push([f]); } else faces[i]!.push(f);
    }
    return on.list.find((e, i) => {
      if (faces[i]!.length < 2) return false;
      const [a, b] = [this.normalAtEdge(e, faces[i]![0]), this.normalAtEdge(e, faces[i]![1])];
      return Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) < 1 - 1.5e-6;
    });
  }

  /** Faces joined into one open shell the way the first of them faces; one face stays as it is. */
  private oneSheet(faces: O[], words: string): O {
    const oc = this.oc;
    if (faces.length === 1) return faces[0];
    const sew = new oc.BRepBuilderAPI_Sewing(1e-5, true, true, true, false);
    for (const f of faces) sew.Add(f);
    sew.Perform(this.range());
    const shells = this.unique(sew.SewedShape(), this.E().TopAbs_SHELL);
    if (shells.length !== 1) throw new Error(`Thicken: ${words} is ${Math.max(shells.length, 2)} separate pieces: thicken each on its own`);
    const sh = shells[0];
    const f0 = faces[0], g0 = sew.IsModified(f0) ? sew.Modified(f0) : f0;
    const inShell = this.unique(sh, this.E().TopAbs_FACE).find((x) => x.IsSame(g0)) ?? g0;
    const e = this.unique(inShell, this.E().TopAbs_EDGE).find((x) => !oc.BRep_Tool.Degenerated(oc.TopoDS.Edge(x)));
    const at = this.edgeMiddle(e);
    const e0 = this.unique(f0, this.E().TopAbs_EDGE).filter((x) => !oc.BRep_Tool.Degenerated(oc.TopoDS.Edge(x))).map((x) => ({ x, p: this.edgeMiddle(x) })).sort((a, b) => Math.hypot(...a.p.map((q, i) => q - at[i]!)) - Math.hypot(...b.p.map((q, i) => q - at[i]!)))[0]!.x;
    const [n, m] = [this.normalAtEdge(e, inShell), this.normalAtEdge(e0, f0)];
    return n[0] * m[0] + n[1] * m[1] + n[2] * m[2] < 0 ? sh.Reversed() : sh;
  }

  private edgeMiddle(e: O): Vec3 {
    const c = new this.oc.BRepAdaptor_Curve(this.oc.TopoDS.Edge(e));
    return this.xyz(c.Value((c.FirstParameter() + c.LastParameter()) / 2));
  }

  /**
   * Whether a sheet moved `d` along its normals folds over itself: a curve tighter than that on that side (batch 43 rn2).
   * OCCT's simple offset carries on past the centre (R 10 moved 11 inward gives an R 1 tube, inside out, that it calls
   * good), so each curved face is walked on a grid: neighbours on the moved face must run the way they do on the face
   * itself. A spot the face is trimmed away at doesn't count.
   */
  private folds(sheet: O, d: number): boolean {
    const oc = this.oc;
    const N = 32;
    for (const x of this.unique(sheet, this.E().TopAbs_FACE)) {
      const f = oc.TopoDS.Face(x);
      if (new oc.BRepAdaptor_Surface(f, true).GetType() === oc.GeomAbs_SurfaceType.GeomAbs_Plane) continue;
      const b = oc.BRepTools.UVBounds(f), g = new oc.BRepGProp_Face(f, false);
      const P: Vec3[][] = [], Q: Vec3[][] = [];
      for (let i = 0; i <= N; i++) {
        P.push([]); Q.push([]);
        for (let j = 0; j <= N; j++) {
          const p = new oc.gp_Pnt(0, 0, 0), n = new oc.gp_Vec(0, 0, 0);
          g.Normal(b.UMin + ((b.UMax - b.UMin) * i) / N, b.VMin + ((b.VMax - b.VMin) * j) / N, p, n);
          const a = this.xyz(p), v = this.xyz(n), l = Math.hypot(...v) || 1;
          P[i]!.push(a);
          Q[i]!.push([a[0] + (d * v[0]) / l, a[1] + (d * v[1]) / l, a[2] + (d * v[2]) / l]);
        }
      }
      const turns = (i: number, j: number, k: number, m: number) => {
        const [p, q, r, s] = [P[i]![j]!, P[k]![m]!, Q[i]![j]!, Q[k]![m]!];
        const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], w = [s[0] - r[0], s[1] - r[1], s[2] - r[2]];
        const uu = u[0]! ** 2 + u[1]! ** 2 + u[2]! ** 2;
        return uu > 1e-18 && u[0]! * w[0]! + u[1]! * w[1]! + u[2]! * w[2]! < 1e-6 * uu;
      };
      for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) {
        if ((i < N && turns(i, j, i + 1, j)) || (j < N && turns(i, j, i, j + 1))) if (this.distance(P[i]![j]!, x) < 1e-6) return true;
      }
    }
    return false;
  }

  /**
   * A sheet moved `d` along its normals (Niulang 0241), as FreeCAD's Part Offset does for a surface (OCCT
   * BRepOffsetAPI_MakeOffsetShape): the simple way where its faces run smoothly into each other; where they meet at an angle,
   * each face offset and carried on to where they meet again (the join by intersection).
   */
  private offsetSheet(sheet: O, d: number): { shape: O; creased: boolean } {
    const oc = this.oc;
    const creased = !!this.crease(sheet);
    const mk = new oc.BRepOffsetAPI_MakeOffsetShape();
    try {
      if (this.folds(sheet, d)) throw new Error("folds");
      if (creased) mk.PerformByJoin(sheet, d, 1e-5, oc.BRepOffset_Mode.BRepOffset_Skin, false, false, oc.GeomAbs_JoinType.GeomAbs_Intersection, false, this.range());
      else mk.PerformBySimple(sheet, d);
      if (!mk.IsDone()) throw new Error("not done");
      const shape = mk.Shape();
      if (this.unique(shape, this.E().TopAbs_FACE).length < this.unique(sheet, this.E().TopAbs_FACE).length) throw new Error("faces lost");
      return { shape, creased };
    } catch {
      throw new Error(`Thicken: the surface can't be offset by ${r3(Math.abs(d))} mm ${d > 0 ? "out" : "in"} (a bend tighter than that on that side, or ${creased ? "faces at an angle whose offsets don't meet again" : "a sharp point, is the usual cause"}). Try the other side or a smaller distance.`);
    }
  }

  /** The solid between a sheet and its copy `d` away (Niulang 0241): near, far, and one wall per open edge. */
  private sheetLayer(sheet: O, d: number): { solid: O; near: O[]; far: O[]; walls: O[] } {
    const oc = this.oc;
    const E = this.E();
    let solid: O | undefined;
    if (this.folds(sheet, d)) this.offsetSheet(sheet, d); // the same failure, in words
    if (!this.crease(sheet)) {
      const mk = new oc.BRepOffsetAPI_MakeThickSolid();
      try {
        mk.MakeThickSolidBySimple(sheet, d);
        if (mk.IsDone()) solid = this.unique(mk.Shape(), E.TopAbs_SOLID)[0];
      } catch { /* said below */ }
      if (!solid) this.offsetSheet(sheet, d); // the same failure, in words
      if (!solid) throw new Error(`Thicken: the surface and its copy ${r3(Math.abs(d))} mm away don't close into a solid`);
    } else {
      const off = this.offsetSheet(sheet, d).shape;
      const sew = new oc.BRepBuilderAPI_Sewing(1e-5, true, true, true, false);
      sew.Add(sheet);
      sew.Add(off);
      // A ruled wall from each loop of open edges to the loop it became.
      const loops = this.openLoops(sheet), others = this.openLoops(off);
      const mid = (l: { points: Vec3[] }) => [0, 1, 2].map((k) => l.points.reduce((a, p) => a + p[k]!, 0) / l.points.length);
      for (const l of loops) {
        const c = mid(l);
        const o = [...others].sort((a, b) => Math.hypot(...mid(a).map((x, i) => x - c[i]!)) - Math.hypot(...mid(b).map((x, i) => x - c[i]!)))[0];
        if (!o || o.edges.length !== l.edges.length) throw new Error("Thicken: the walls round the surface's edge can't be made; thicken its faces one by one");
        for (const e of l.edges) {
          const p = this.edgeMiddle(e);
          const to = o.edges.map((x) => ({ x, d: Math.hypot(...this.edgeMiddle(x).map((q, i) => q - p[i]!)) })).sort((a, b) => a.d - b.d)[0]!.x;
          const [a, b] = [this.edgeEnds(e), this.edgeEnds(to)];
          const near = (x: Vec3, y: Vec3) => Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
          const wall = new oc.BRepOffsetAPI_ThruSections(false, true, 1e-6);
          wall.AddWire(new oc.BRepBuilderAPI_MakeWire(oc.TopoDS.Edge(e)).Wire());
          wall.AddWire(new oc.BRepBuilderAPI_MakeWire(oc.TopoDS.Edge(near(a[0], b[0]) + near(a[1], b[1]) <= near(a[0], b[1]) + near(a[1], b[0]) + 1e-9 ? to : to.Reversed())).Wire());
          wall.CheckCompatibility(false);
          wall.Build(this.range());
          for (const f of this.unique(wall.Shape(), E.TopAbs_FACE)) sew.Add(f);
        }
      }
      sew.Perform(this.range());
      const shells = this.unique(sew.SewedShape(), E.TopAbs_SHELL);
      if (shells.length !== 1 || sew.NbFreeEdges() > 0) throw new Error(`Thicken: the surface and its copy ${r3(Math.abs(d))} mm away don't close into a solid; thicken its faces one by one`);
      solid = new oc.ShapeFix_Solid().SolidFromShell(oc.TopoDS.Shell(shells[0]));
    }
    if (this.gprops(solid, "volume").Mass() < 0) solid = solid!.Reversed();
    const out = { solid, near: [] as O[], far: [] as O[], walls: [] as O[] };
    for (const g of this.unique(solid, E.TopAbs_FACE)) {
      const x = this.distance(this.interior(g), sheet);
      (x < 1e-5 ? out.near : x > Math.abs(d) - 1e-5 ? out.far : out.walls).push(g);
    }
    if (!out.far.length || !new oc.BRepCheck_Analyzer(solid, true, false, false).IsValid()) throw new Error(`Thicken: the surface can't be ${r3(Math.abs(d))} mm thick ${d > 0 ? "out" : "in"}: a bend tighter than that on that side folds over itself. Try the other side or less thickness.`);
    return out;
  }

  /**
   * A sheet made larger past its open edges (Niulang 0241; what FreeCAD's Surface Extend is for, its source not read): each
   * face's own surface carried on by OCCT's BRepLib::ExtendFace, on the asked sides only. A flat face of any outline grows
   * too: a strip along a straight edge, or its whole outline.
   */
  private extendSheet(S: { shape: O; names: Names }, st: { surface: string; extend: number; at?: Vec3 }): { shape: O; names: Names } {
    const oc = this.oc;
    const E = this.E();
    const d = st.extend;
    if (!(d > 0)) throw new Error("Extend: how far must be more than zero");
    const loops = this.openLoops(S.shape);
    let open = loops.flatMap((l) => l.edges.map((e, i) => ({ e, f: l.faces[i]! })));
    if (!open.length) throw new Error(`Extend: ${st.surface} has no open edges (it is closed)`);
    if (st.at) {
      const at = st.at;
      open = [open.map((x) => ({ x, d: this.distance(at, x.e) })).sort((a, b) => a.d - b.d)[0]!.x];
    }
    const faces = this.unique(S.shape, E.TopAbs_FACE);
    const made = faces.map((f0): O => {
      const f = oc.TopoDS.Face(f0);
      const mine = open.filter((x) => x.f.IsSame(f0)).map((x) => x.e);
      if (!mine.length) return f0;
      const b = oc.BRepTools.UVBounds(f);
      const plain = new oc.BRepBuilderAPI_MakeFace(oc.BRep_Tool.Surface(f), b.UMin, b.UMax, b.VMin, b.VMax, 1e-7);
      const area = this.gprops(f, "area").Mass();
      if (plain.IsDone() && Math.abs(this.gprops(plain.Face(), "area").Mass() - area) < 1e-6 * area) {
        const side = { u0: false, u1: false, v0: false, v1: false };
        for (const e of mine) {
          const c = new oc.BRepAdaptor_Curve2d(oc.TopoDS.Edge(e), f), p = c.Value((c.FirstParameter() + c.LastParameter()) / 2);
          const near = [["u0", (p.X() - b.UMin) / (b.UMax - b.UMin)], ["u1", (b.UMax - p.X()) / (b.UMax - b.UMin)], ["v0", (p.Y() - b.VMin) / (b.VMax - b.VMin)], ["v1", (b.VMax - p.Y()) / (b.VMax - b.VMin)]] as const;
          side[[...near].sort((x, y) => Math.abs(x[1]) - Math.abs(y[1]))[0]![0]] = true;
        }
        const out = new oc.TopoDS_Face();
        oc.BRepLib.ExtendFace(f, d, side.u0, side.u1, side.v0, side.v1, out);
        if (!out.IsNull()) return f0.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED && out.Orientation() !== f0.Orientation() ? out.Reversed() : out;
      }
      if (this.surfaceOf(f0) !== oc.GeomAbs_SurfaceType.GeomAbs_Plane) throw new Error(`Extend: ${this.faceLabel(f0, S.names)} is curved and trimmed to an outline of its own, so there is no side to carry on: extend the surface before it's trimmed`);
      const edges = this.unique(f0, E.TopAbs_EDGE);
      if (mine.length === edges.length) {
        if (this.unique(f0, E.TopAbs_WIRE).length > 1) throw new Error(`Extend: ${this.faceLabel(f0, S.names)} has a hole; say which edge to extend (a point near it)`);
        const mk = new oc.BRepOffsetAPI_MakeOffset(f, oc.GeomAbs_JoinType.GeomAbs_Intersection, false);
        mk.Perform(d, 0);
        const w = mk.IsDone() ? this.unique(mk.Shape(), E.TopAbs_WIRE)[0] : undefined;
        if (!w) throw new Error(`Extend: the outline of ${this.faceLabel(f0, S.names)} can't grow by ${r3(d)} mm`);
        return new oc.BRepBuilderAPI_MakeFace(oc.TopoDS.Wire(w), true).Face();
      }
      // Straight edges of a flat face: a strip on each, one face with it.
      const n = this.describe(f0).fingerprint.normal!;
      let shape: O = f0;
      for (const e of mine) {
        const [p, q] = this.edgeEnds(e);
        const L = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
        if (Math.abs(this.gprops(e, "linear").Mass() - L) > 1e-6) throw new Error(`Extend: that edge of ${this.faceLabel(f0, S.names)} is curved; extend all its open edges instead (no point)`);
        const t = [0, 1, 2].map((i) => (q[i]! - p[i]!) / L) as Vec3;
        let o: Vec3 = [t[1] * n[2] - t[2] * n[1], t[2] * n[0] - t[0] * n[2], t[0] * n[1] - t[1] * n[0]];
        const m = this.edgeMiddle(e);
        if (this.distance(m.map((x, i) => x + 1e-3 * o[i]!) as Vec3, f0) < 5e-4) o = o.map((x) => -x) as Vec3; // out of the face
        const by = (a: Vec3) => a.map((x, i) => x + d * o[i]!) as Vec3;
        // Wound as the face is, or the two aren't merged into one.
        const u = [t[1] * o[2] - t[2] * o[1], t[2] * o[0] - t[0] * o[2], t[0] * o[1] - t[1] * o[0]];
        const strip = this.polygonFace(u[0]! * n[0] + u[1]! * n[1] + u[2]! * n[2] > 0 ? [p, q, by(q), by(p)] : [p, by(p), by(q), q]);
        const op = new oc.BRepAlgoAPI_Fuse(shape, strip, this.range());
        shape = this.unify(op.Shape(), new Map()).shape;
      }
      const fs = this.unique(shape, E.TopAbs_FACE);
      if (fs.length !== 1) throw new Error(`Extend: ${this.faceLabel(f0, S.names)} couldn't be made larger there`);
      return fs[0];
    });
    const names: Names = new Map();
    const at = this.set(faces);
    const to = (g: O[]) => (f: O) => { const i = at.indexOf(f); return i < 0 ? f : g[i]!; };
    if (made.length === 1) {
      for (const [k, v] of S.names) names.set(k, { feature: v.feature, faces: v.faces.map(to(made)) });
      return { shape: made[0], names };
    }
    const sew = new oc.BRepBuilderAPI_Sewing(1e-5, true, true, true, false);
    for (const f of made) sew.Add(f);
    sew.Perform(this.range());
    const shape = sew.SewedShape();
    const sewn = made.map((f) => (sew.IsModified(f) ? sew.Modified(f) : f));
    for (const [k, v] of S.names) names.set(k, { feature: v.feature, faces: v.faces.map(to(sewn)) });
    return { shape, names: this.remap({ IsDeleted: () => false, Modified: () => null }, names, shape) };
  }

  /**
   * A pad or pocket laid on a curved face (Niulang 0241). On a round face the sketch is wrapped: lengths round it and along
   * its axis stay as drawn (its middle where the sketch looks at the axis), the walls run square to the axis, and the end is
   * a round face `length` further out or in. On any other curved face it is put straight along the sketch's normal, the end
   * following the face at that distance. FITTED: FreeCAD 26.3.0 has only the projection (Part's Projection on surface), no wrap.
   */
  private wrapped(sk: Sketch, st: { length: number; reversed?: boolean; type?: string; sideType?: string; taper?: number; taper2?: number; onto?: string }, sign: 1 | -1, names: Names, body: O | undefined): { solid: O; named: SideNames; regions: number } {
    const oc = this.oc;
    const word = sign === 1 ? "pad" : "pocket";
    const ref = st.onto!;
    if (!body) throw new Error(`a ${word} onto a face needs a body with that face`);
    if ((st.type && st.type !== "length") || (st.sideType && st.sideType !== "one-side") || st.taper || st.taper2) throw new Error(`a ${word} onto a curved face has a length ${sign === 1 ? "out from" : "into"} the face and nothing else: One side, no taper, and not to a face or through all`);
    if (!(st.length > 0)) throw new Error(`how ${sign === 1 ? "far the pad stands out" : "deep the pocket goes"} must be more than zero`);
    const faces = this.facesOfRefs([ref], names);
    const outline = outlineCurves(sk);
    if (!outline.length) throw new Error("Creating a face from sketch failed");
    const g = faces.map((f) => this.describe(f));
    if (g.every((x) => x.fingerprint.surface === "plane")) throw new Error(`${ref} is flat: an ordinary ${word} from a sketch on it does this`);
    const g0 = g[0]!.geometry, pl = planeFrame(sk.plane);
    const dot = (a: readonly number[], b: readonly number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
    const round = g0.type === "axis" && g.every((x) => {
      if (x.geometry.type !== "axis" || Math.abs((x.geometry.radius ?? 0) - (g0.radius ?? 0)) > 1e-6 || Math.abs(Math.abs(dot(x.geometry.dir, g0.dir)) - 1) > 1e-9) return false;
      const w = x.geometry.origin.map((q, i) => q - g0.origin[i]!), a = dot(w, g0.dir);
      return Math.hypot(...w.map((q, i) => q - a * g0.dir[i]!)) < 1e-6;
    });
    /** Three places of every element, on the face as `at` puts them: all of them must be on it. */
    const covers = (at: (q: [number, number]) => O, regions = outline) => {
      for (const r of regions) for (const c of [r.outer, ...r.holes].flat()) for (const t of [0, 1 / 3, 2 / 3]) {
        const q = curvePoint(c, t), v = at(q);
        const off = Math.min(...faces.map((f) => { const x = new oc.BRepExtrema_DistShapeShape(v, f); return x.IsDone() ? x.Value() : Infinity; }));
        if (off > 1e-5) throw new Error(`the sketch runs off ${ref}: ${c.element} is past its edge at (${r3(q[0])}, ${r3(q[1])}) in the sketch${Number.isFinite(off) ? `, by ${r3(off)} mm` : ""}. Move it or make it smaller`);
      }
    };
    if (!round || g0.type !== "axis" || !g0.radius) return this.projected(sk, st, sign, faces, covers);

    const R = g0.radius, C = g0.origin, A = g0.dir;
    const lean = Math.abs(dot(pl.n, A));
    if (lean > 1e-6) throw new Error(`to wrap onto ${ref} the sketch's plane must run along the round face's axis; it leans ${r3((Math.asin(Math.min(1, lean)) * 180) / Math.PI)}°`);
    const rel = pl.origin.map((x, i) => x - C[i]!), high = dot(rel, pl.n);
    const side = (high < -1e-6 ? -1 : 1) * (st.reversed ? -1 : 1); // the side the sketch is on; from the middle, the side it faces
    const W = pl.n.map((x) => x * side) as Vec3;
    const T: Vec3 = [A[1] * W[2] - A[2] * W[1], A[2] * W[0] - A[0] * W[2], A[0] * W[1] - A[1] * W[0]];
    // Sketch (x, y) → (angle, height): straight lines stay straight.
    const M = [dot(rel, T) / R, dot(pl.x, T) / R, dot(pl.y, T) / R, dot(rel, A), dot(pl.x, A), dot(pl.y, A)] as const;
    const flat = (q: [number, number]): [number, number] => [M[0] + M[1] * q[0] + M[2] * q[1], M[3] + M[4] * q[0] + M[5] * q[1]];
    const turns = outline.flatMap((x) => x.outer.flatMap((c) => c.poles.map((q) => flat(q)[0])));
    const lo = Math.min(...turns), hi = Math.max(...turns);
    if (hi - lo > 2 * Math.PI - 1e-6) throw new Error(`the sketch is ${r3((hi - lo) * R)} mm wide, more than once round ${ref} (${r3(2 * Math.PI * R)} mm): make it narrower`);
    const mid = (lo + hi) / 2;
    const X = W.map((x, i) => -(Math.cos(mid) * x + Math.sin(mid) * T[i]!)) as Vec3; // the seam opposite the middle
    const on = (rad: number, [a, h]: [number, number]) => [0, 1, 2].map((i) => C[i]! + rad * (Math.cos(a) * W[i]! + Math.sin(a) * T[i]!) + h * A[i]!) as Vec3;
    covers((q) => new oc.BRepBuilderAPI_MakeVertex(this.pnt(on(R, flat(q)))).Vertex());
    // Which side of the face is air: outward on a boss, towards the axis in a hole.
    const e0 = this.unique(faces[0], this.E().TopAbs_EDGE).find((x) => !oc.BRep_Tool.Degenerated(oc.TopoDS.Edge(x)));
    const p0 = this.edgeMiddle(e0).map((x, i) => x - C[i]!);
    const air = dot(this.normalAtEdge(e0, faces[0]), p0.map((x, i) => x - dot(p0, A) * A[i]!)) > 0 ? 1 : -1;
    // From the face itself: started a little inside it, OCCT's fuse can drop the pad without a word (seen on a boss, 8.0).
    const from = R, to = R + sign * air * st.length;
    if (!(to > 1e-6)) throw new Error(`${r3(st.length)} mm reaches the middle of ${ref} (R ${r3(R)} mm): make it less than ${r3(R)} mm`);
    const surf = new oc.Geom_CylindricalSurface(new oc.gp_Ax3(this.pnt(C), this.dir(A), this.dir(X)), from);
    const comp = new oc.TopoDS_Compound();
    const bb = new oc.TopoDS_Builder();
    bb.MakeCompound(comp);
    const named = new Map<string, SideNames[number]>();
    const put = (role: "start" | "end" | "side", element: string | undefined, f: O) => {
      const k = `${role} ${element ?? ""}`, had = named.get(k);
      if (had) had.faces.push(f);
      else named.set(k, { role, ...(element !== undefined ? { element } : {}), faces: [f] });
    };
    for (const region of outline) {
      const wire = (loop: FlatCurve[]) => {
        const mw = new oc.BRepBuilderAPI_MakeWire();
        for (const c of loop) {
          const P = c.poles.map((q) => { const [a, h] = flat(q); return [Math.PI + a - mid, h] as [number, number]; });
          const [a, b] = [P[0]!, P[P.length - 1]!], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
          let edge: O;
          if (l > 0 && P.every((q) => Math.abs((q[0] - a[0]) * dy - (q[1] - a[1]) * dx) <= 1e-12 * l)) {
            edge = new oc.BRepBuilderAPI_MakeEdge(new oc.Geom2d_Line(new oc.gp_Pnt2d(a[0], a[1]), new oc.gp_Dir2d(dx, dy)), surf, 0, l).Edge();
          } else {
            const arr = new oc.NCollection_Array1_gp_Pnt2d(1, P.length);
            P.forEach((q, i) => arr.SetValue(i + 1, new oc.gp_Pnt2d(q[0], q[1])));
            edge = new oc.BRepBuilderAPI_MakeEdge(new oc.Geom2d_BSplineCurve(arr, this.array(c.knots), this.array(c.mults, true), 3, false), surf, c.knots[0], c.knots[c.knots.length - 1]).Edge();
          }
          oc.BRepLib.BuildCurves3d(edge);
          mw.Add(edge);
        }
        if (!mw.IsDone()) throw new Error(`couldn't join the loop ${loop.map((x) => x.element).join(", ")} into a wire on ${ref}`);
        return mw.Wire();
      };
      // Seen from behind, the sketch is mirrored on the face: its loops run the other way round, holes too.
      const way = (w: O) => (M[1] * M[5] - M[2] * M[4] < 0 ? oc.TopoDS.Wire(w.Reversed()) : w);
      const mf = new oc.BRepBuilderAPI_MakeFace(surf, way(wire(region.outer)), true);
      for (const h of region.holes) mf.Add(way(wire(h)));
      if (!mf.IsDone()) throw new Error(`the sketch couldn't be laid on ${ref}`);
      const cap = mf.Face();
      const mk = new oc.BRepOffsetAPI_MakeThickSolid();
      const inward = cap.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED ? -1 : 1;
      mk.MakeThickSolidBySimple(cap, inward * (to - from));
      let solid = mk.IsDone() ? this.unique(mk.Shape(), this.E().TopAbs_SOLID)[0] : undefined;
      if (!solid) throw new Error(`the sketch laid on ${ref} couldn't be made ${r3(st.length)} mm ${sign === 1 ? "thick" : "deep"}`);
      if (this.gprops(solid, "volume").Mass() < 0) solid = solid.Reversed();
      bb.Add(comp, solid);
      // Names: the two round faces by their radius, each wall by the cap's edge it stands on.
      const mids = [region.outer, ...region.holes].flat().map((c) => ({ id: c.element, at: on(from, flat(curvePoint(c, 0.5))) }));
      const capEdges = this.unique(cap, this.E().TopAbs_EDGE);
      const idx = this.set(capEdges);
      const idOf = capEdges.map((e) => { const p = this.edgeMiddle(e); return mids.reduce((m, x) => { const d = Math.hypot(...x.at.map((q, i) => q - p[i]!)); return d < m.d ? { id: x.id, d } : m; }, { id: "", d: Infinity }).id; });
      for (const f of this.unique(solid, this.E().TopAbs_FACE)) {
        const x = this.describe(f).geometry;
        const isRound = x.type === "axis" && Math.abs(Math.abs(dot(x.dir, A)) - 1) < 1e-9 && [from, to].find((q) => Math.abs((x.radius ?? 0) - q) < 1e-7);
        if (isRound) { put(isRound === from ? "start" : "end", undefined, f); continue; }
        const k = this.unique(f, this.E().TopAbs_EDGE).map((e) => idx.indexOf(e)).find((i) => i >= 0);
        if (k !== undefined) put("side", idOf[k], f);
      }
    }
    return { solid: comp, named: [...named.values()], regions: outline.length };
  }

  /** `wrapped` on a face that isn't round: the layer `length` thick on the face, where the sketch, moved straight along its normal, first meets it. */
  private projected(sk: Sketch, st: { length: number; reversed?: boolean; onto?: string }, sign: 1 | -1, faces: O[], covers: (at: (q: [number, number]) => O, regions?: { outer: FlatCurve[]; holes: FlatCurve[][] }[]) => void): { solid: O; named: SideNames; regions: number } {
    const oc = this.oc;
    const E = this.E();
    const layer = this.thicken(faces, st.length, sign === 1 ? "out" : "in");
    const pl = planeFrame(sk.plane);
    const box = new oc.Bnd_Box();
    oc.BRepBndLib.Add(layer.solid, box, false);
    oc.BRepBndLib.Add(this.profileFace(sk, 0).face, box, false);
    box.SetGap(0);
    const len = 2 * Math.sqrt(box.SquareExtent());
    const outline = outlineCurves(sk);
    const parts = outline.map((r) => {
      const ids = new Set([r.outer, ...r.holes].flat().map((c) => c.element));
      return { r, sk: { ...sk, constraints: [], elements: sk.elements.filter((e) => ids.has(e.id)) } as Sketch };
    });
    const hit = (part: Sketch, dir: 1 | -1) => {
      const pr = this.prism(part, { length: len }, dir, len);
      const op = new oc.BRepAlgoAPI_Common(pr.solid, layer.solid, this.range());
      if (!op.IsDone()) return undefined;
      const all = op.Shape();
      const near = this.unique(all, E.TopAbs_SOLID).map((x) => ({ x, off: Math.abs(this.xyz(this.gprops(x, "volume").CentreOfMass()).reduce((a, q, i) => a + (q - pl.origin[i]!) * pl.n[i]!, 0)) })).sort((a, b) => a.off - b.off)[0];
      return near && { solid: near.x, off: near.off, op, pr, all };
    };
    // The way the face is nearer; reversed, the other way.
    const ways = ([-1, 1] as const).map((d) => ({ d, h: hit(parts[0]!.sk, d) })).filter((x) => x.h).sort((a, b) => a.h!.off - b.h!.off);
    const way = st.reversed ? ways[1] : ways[0];
    if (!way) throw new Error(`the sketch, moved straight along its normal, doesn't meet ${st.onto}${st.reversed && ways.length ? " on that side (turn Reversed off)" : ""}`);
    const reach = (q: [number, number]) => {
      const p = [0, 1, 2].map((i) => pl.origin[i]! + q[0] * pl.x[i]! + q[1] * pl.y[i]!) as Vec3;
      return new oc.BRepBuilderAPI_MakeEdge(this.pnt(p), this.pnt(p.map((x, i) => x + way.d * len * pl.n[i]!) as Vec3)).Edge();
    };
    const comp = new oc.TopoDS_Compound();
    const bb = new oc.TopoDS_Builder();
    bb.MakeCompound(comp);
    const names: Names = new Map();
    for (const [i, part] of parts.entries()) {
      covers(reach, [part.r]);
      const h = i === 0 ? way.h! : hit(part.sk, way.d);
      if (!h) throw new Error(`the sketch, moved straight along its normal, doesn't meet ${st.onto} at ${these(part.r.outer.map((c) => c.element))}`);
      bb.Add(comp, h.solid);
      const own: Names = new Map(h.pr.named.filter((n) => n.role === "side").map((n) => [`side ${n.element ?? ""}`, { feature: "", faces: n.faces }] as const));
      own.set("end ", { feature: "", faces: layer.far });
      for (const [k, v] of this.remap(h.op, own, h.solid)) if (v.faces.length) names.set(k, { feature: "", faces: [...(names.get(k)?.faces ?? []), ...v.faces] });
    }
    return { solid: comp, named: sideNames(names), regions: parts.length };
  }

  // ── Sheet metal (batch 21 item G, Niulang D0185, D0186) ────────────────────────────────────────────────────────

  /** One outline edge (sheet-metal.ts Edge2) in a frame, `h` along its normal, as an OCCT edge. */
  private sheetEdge(fr: { origin: Vec3; x: Vec3; y: Vec3; n: Vec3 }, e: Edge2, h: number): O {
    const oc = this.oc;
    const at = (q: [number, number]): Vec3 => [0, 1, 2].map((i) => fr.origin[i]! + q[0] * fr.x[i]! + q[1] * fr.y[i]! + h * fr.n[i]!) as Vec3;
    if (e.t === "line") return new oc.BRepBuilderAPI_MakeEdge(this.pnt(at(e.a)), this.pnt(at(e.b))).Edge();
    if (e.t === "arc") return new oc.BRepBuilderAPI_MakeEdge(new oc.GC_MakeArcOfCircle(this.pnt(at(e.a)), this.pnt(at(e.m)), this.pnt(at(e.b))).Value()).Edge();
    return new oc.BRepBuilderAPI_MakeEdge(new oc.gp_Circ(new oc.gp_Ax2(this.pnt(at(e.c)), this.dir(fr.n), this.dir(fr.x)), e.r)).Edge();
  }

  /**
   * A flat piece of sheet (a panel, or a relief's cutter): its outline in its frame swept `from`..`to` along the normal
   * (BRepPrimAPI_MakePrism). Names from history: the first / last cap, and each outline edge's side face (found by
   * where the face's edges are, as `prism` does).
   */
  private sheetPrism(fr: { origin: Vec3; x: Vec3; y: Vec3; n: Vec3 }, loop: Edge2[], from: number, to: number, names: { a?: string; b?: string; side: (e: Edge2) => string | undefined }) {
    const oc = this.oc;
    const E = this.E();
    const mw = new oc.BRepBuilderAPI_MakeWire();
    const mine = loop.map((e) => {
      const edge = this.sheetEdge(fr, e, from);
      mw.Add(edge);
      const g = this.gprops(edge, "linear");
      return { e, at: this.xyz(g.CentreOfMass()), len: g.Mass() };
    });
    if (!mw.IsDone()) throw new Error("a sheet panel's outline doesn't close");
    const o: Vec3 = [0, 1, 2].map((i) => fr.origin[i]! + from * fr.n[i]!) as Vec3;
    const pln = new oc.gp_Pln(new oc.gp_Ax3(this.pnt(o), this.dir(fr.n), this.dir(fr.x)));
    const mf = new oc.BRepBuilderAPI_MakeFace(pln, mw.Wire(), true);
    if (!mf.IsDone()) throw new Error("a sheet panel's face couldn't be made");
    const face = mf.Face();
    const L = to - from;
    const pr = new oc.BRepPrimAPI_MakePrism(face, new oc.gp_Vec(fr.n[0] * L, fr.n[1] * L, fr.n[2] * L), false, true);
    pr.Build(this.range());
    if (!pr.IsDone()) throw new Error("a sheet panel couldn't be made");
    let solid = pr.Shape();
    if (this.gprops(solid, "volume").Mass() < 0) solid = solid.Reversed();
    const faces = this.index(solid, E.TopAbs_FACE);
    const named: { name: string; faces: O[] }[] = [];
    const put = (name: string | undefined, fs: O[]) => { if (!name || !fs.length) return; const x = named.find((n) => n.name === name); if (x) x.faces.push(...fs); else named.push({ name, faces: fs }); };
    put(names.a, this.unique(pr.FirstShape(), E.TopAbs_FACE).map((h: O) => faces.get(h)).filter((x: O) => !!x));
    put(names.b, this.unique(pr.LastShape(), E.TopAbs_FACE).map((h: O) => faces.get(h)).filter((x: O) => !!x));
    for (const edge of this.unique(face, E.TopAbs_EDGE)) {
      const g = this.gprops(edge, "linear");
      const c = this.xyz(g.CentreOfMass()), l = g.Mass();
      const best = mine.map((x) => ({ x, d: Math.hypot(x.at[0] - c[0], x.at[1] - c[1], x.at[2] - c[2], x.len - l) })).sort((p, q) => p.d - q.d)[0];
      if (!best || best.d > 1e-4) throw new Error("couldn't tell which outline edge a sheet panel's edge came from");
      put(names.side(best.x.e), this.list(pr.Generated(oc.TopoDS.Edge(edge))).map((h: O) => faces.get(h)).filter((x: O) => !!x));
    }
    return { solid, named };
  }

  /** A bend (sheet-metal.ts SheetPiece "bend"): the rectangle between the radii, `width` along the axis, turned `angle`° about it (BRepPrimAPI_MakeRevol). */
  private sheetBend(b: Extract<SheetPiece, { kind: "bend" }>) {
    const oc = this.oc;
    const E = this.E();
    const P = (r: number, s: number): Vec3 => [0, 1, 2].map((i) => b.origin[i]! + r * b.r0[i]! + s * b.axis[i]!) as Vec3;
    const seg = (p: Vec3, q: Vec3) => new oc.BRepBuilderAPI_MakeEdge(this.pnt(p), this.pnt(q)).Edge();
    const eIn = b.rIn > 1e-9 ? seg(P(b.rIn, b.width), P(b.rIn, 0)) : undefined;
    const e0 = seg(P(b.rIn, 0), P(b.rOut, 0)), eOut = seg(P(b.rOut, 0), P(b.rOut, b.width)), e1 = seg(P(b.rOut, b.width), P(b.rIn, b.width));
    const mw = new oc.BRepBuilderAPI_MakeWire();
    for (const e of [e0, eOut, e1, ...(eIn ? [eIn] : [])]) mw.Add(e);
    if (!eIn) mw.Add(seg(P(0, b.width), P(0, 0)));
    const face = new oc.BRepBuilderAPI_MakeFace(mw.Wire(), true).Face();
    const mk = new oc.BRepPrimAPI_MakeRevol(face, new oc.gp_Ax1(this.pnt(b.origin), this.dir(b.axis)), (b.angle * Math.PI) / 180, true);
    mk.Build(this.range());
    if (!mk.IsDone()) throw new Error("a bend couldn't be made");
    let solid = mk.Shape();
    if (this.gprops(solid, "volume").Mass() < 0) solid = solid.Reversed();
    const faces = this.index(solid, E.TopAbs_FACE);
    const want = [{ at: P(b.rIn, b.width / 2), name: b.names.in }, { at: P(b.rOut, b.width / 2), name: b.names.out }, { at: P((b.rIn + b.rOut) / 2, 0), name: b.names.end0 }, { at: P((b.rIn + b.rOut) / 2, b.width), name: b.names.end1 }];
    const named: { name: string; faces: O[] }[] = [];
    for (const edge of this.unique(face, E.TopAbs_EDGE)) {
      const c = this.xyz(this.gprops(edge, "linear").CentreOfMass());
      const w = want.find((x) => Math.hypot(x.at[0] - c[0], x.at[1] - c[1], x.at[2] - c[2]) < 1e-6);
      if (!w) continue; // the axis line of a zero-radius bend sweeps nothing
      const gen = this.list(mk.Generated(oc.TopoDS.Edge(edge))).map((h: O) => faces.get(h)).filter((x: O) => !!x);
      if (gen.length) named.push({ name: w.name, faces: gen });
    }
    return { solid, named };
  }

  /**
   * A sheet's flat pattern (Niulang D0186): `add`'s faces on z = 0 fused, `cut`'s taken out, merged where they meet
   * (ShapeUpgrade_UnifySameDomain); the outline as `faceOutline` reads a face's.
   */
  flatPattern(params: EngineMethods["flatPattern"]["params"]): EngineMethods["flatPattern"]["result"] {
    const oc = this.oc;
    const E = this.E();
    const fr = { origin: [0, 0, 0] as Vec3, x: [1, 0, 0] as Vec3, y: [0, 1, 0] as Vec3, n: [0, 0, 1] as Vec3 };
    const pln = new oc.gp_Pln(new oc.gp_Ax3(this.pnt([0, 0, 0]), this.dir([0, 0, 1]), this.dir([1, 0, 0])));
    const faceOf = (loop: Edge2[]) => {
      const mw = new oc.BRepBuilderAPI_MakeWire();
      for (const e of loop) mw.Add(this.sheetEdge(fr, e, 0));
      if (!mw.IsDone()) throw new Error("a flat pattern piece's outline doesn't close");
      const mf = new oc.BRepBuilderAPI_MakeFace(pln, mw.Wire(), true);
      if (!mf.IsDone()) throw new Error("a flat pattern piece's face couldn't be made");
      return mf.Face();
    };
    // Protocol 10 (Niulang D0207): read the pieces from the finished body, so cut-outs made after the sheet are in them.
    let add = params.add;
    let cut = params.cut;
    if (params.body && params.sections?.length) {
      const body = this.shape(params.body);
      const read = params.sections.flatMap((sec) => this.flatSection(body, sec));
      add = read.map((x) => x.outer);
      cut = [...read.flatMap((x) => x.holes), ...params.cut];
    }
    if (!add.length) throw new Error("the flat pattern has no pieces");
    let s: O = faceOf(add[0]!);
    for (const l of add.slice(1)) s = new oc.BRepAlgoAPI_Fuse(s, faceOf(l), this.range()).Shape();
    for (const l of cut) s = new oc.BRepAlgoAPI_Cut(s, faceOf(l), this.range()).Shape();
    const u = new oc.ShapeUpgrade_UnifySameDomain(s, true, true, false);
    u.Build();
    const faces = this.unique(u.Shape(), E.TopAbs_FACE);
    if (faces.length !== 1) throw new Error(`the flat pattern came out as ${faces.length} pieces, not one (two flanges overlap when laid flat?)`);
    const face = faces[0]!;
    const xy = (v: Vec3): [number, number] => [v[0], v[1]];
    const wires: FlatEdge[][] = this.wiresOf(face).map((w) => w.map((e): FlatEdge => {
      if (e.type === "line") return { type: "line", from: xy(e.from), to: xy(e.to) };
      if (e.type === "circle") return { type: "circle", center: xy(e.center), radius: e.radius, ...(e.from ? { from: xy(e.from), to: xy(e.to!), ccw: e.normal[2] > 0 } : {}) };
      return { type: "polyline", points: e.points.map(xy) };
    }));
    const box = new oc.Bnd_Box();
    oc.BRepBndLib.Add(face, box, false);
    const lo = this.xyz(box.CornerMin()), hi = this.xyz(box.CornerMax());
    return { wires, area: this.gprops(face, "area").Mass(), bbox: [[lo[0], lo[1]], [hi[0], hi[1]]] };
  }

  /**
   * One section of a finished sheet body, laid flat (Niulang D0207): the body's material on the section's surface (a
   * panel's mid-plane inside its outline, or a bend's neutral cylinder), BRepAlgoAPI_Common of the body with that face,
   * each resulting face's wires mapped to the flat pattern (sheet-metal.ts FlatSection) and chained into loops.
   * On a plane, lines and arcs map exactly; on a bend, a straight line along the axis or an arc round it lands as a line,
   * any other curve as 24 straight pieces (FITTED: plenty for a laser's tolerance at sheet sizes).
   */
  private flatSection(body: O, sec: FlatSection): { outer: Edge2[]; holes: Edge2[][] }[] {
    const oc = this.oc;
    const E = this.E();
    type P2 = [number, number];
    const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    let tool: O;
    let map: (p: Vec3) => P2;
    if (sec.kind === "plane") {
      const fr = { origin: sec.origin, x: sec.x, y: sec.y, n: sec.n };
      const mw = new oc.BRepBuilderAPI_MakeWire();
      for (const e of sec.loop) mw.Add(this.sheetEdge(fr, e, sec.h));
      const o: Vec3 = [0, 1, 2].map((i) => sec.origin[i]! + sec.h * sec.n[i]!) as Vec3;
      tool = new oc.BRepBuilderAPI_MakeFace(new oc.gp_Pln(new oc.gp_Ax3(this.pnt(o), this.dir(sec.n), this.dir(sec.x))), mw.Wire(), true).Face();
      const t = sec.to;
      map = (p) => {
        const d = sub(p, sec.origin);
        const qx = dot(d, sec.x), qy = dot(d, sec.y);
        return [t.o[0] + t.X[0] * qx + t.Y[0] * qy, t.o[1] + t.X[1] * qx + t.Y[1] * qy];
      };
    } else {
      const at = (r: number, sAlong: number): Vec3 => [0, 1, 2].map((i) => sec.origin[i]! + r * sec.r0[i]! + sAlong * sec.axis[i]!) as Vec3;
      const line = new oc.BRepBuilderAPI_MakeEdge(this.pnt(at(sec.radius, 0)), this.pnt(at(sec.radius, sec.width))).Edge();
      const mk = new oc.BRepPrimAPI_MakeRevol(line, new oc.gp_Ax1(this.pnt(sec.origin), this.dir(sec.axis)), (sec.angle * Math.PI) / 180, true);
      mk.Build(this.range());
      if (!mk.IsDone()) throw new Error("a bend's neutral surface couldn't be made");
      tool = mk.Shape();
      const t = sec.to;
      map = (p) => {
        const d = sub(p, sec.origin);
        const along = dot(d, sec.axis);
        const rad = sub(d, [sec.axis[0] * along, sec.axis[1] * along, sec.axis[2] * along]);
        let phi = Math.atan2(dot(cross(sec.r0, rad), sec.axis), dot(sec.r0, rad));
        if (phi < -1e-7) phi += 2 * Math.PI;
        else if (phi < 0) phi = 0;
        const arc = phi * sec.radius;
        return [t.o[0] + t.S[0] * along + t.A[0] * arc, t.o[1] + t.S[1] * along + t.A[1] * arc];
      };
    }
    const com = new oc.BRepAlgoAPI_Common(body, tool, this.range());
    if (!com.IsDone()) throw new Error("couldn't read the sheet's material for the flat pattern");
    const near = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-5;
    const collinear = (pts: P2[]) => {
      const a = pts[0]!, b = pts[pts.length - 1]!;
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 1e-9) return false;
      return pts.every((p) => Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / L < 1e-6);
    };
    /** One edge as flat pieces, in its parameter's direction. */
    const edgeFlat = (edge: O): Edge2[] => {
      const c = new oc.BRepAdaptor_Curve(oc.TopoDS.Edge(edge));
      const t0 = c.FirstParameter(), t1 = c.LastParameter();
      const ty = c.GetType();
      const V = (t: number) => map(this.xyz(c.Value(t)));
      if (sec.kind === "plane") {
        if (ty === oc.GeomAbs_CurveType.GeomAbs_Line) return [{ t: "line", a: V(t0), b: V(t1) }];
        if (ty === oc.GeomAbs_CurveType.GeomAbs_Circle) {
          if (Math.abs(t1 - t0 - 2 * Math.PI) < 1e-9) return [{ t: "circle", c: map(this.xyz(c.Circle().Location())), r: c.Circle().Radius() }];
          return [{ t: "arc", a: V(t0), m: V((t0 + t1) / 2), b: V(t1) }];
        }
      }
      const n = ty === oc.GeomAbs_CurveType.GeomAbs_Line ? 1 : 24;
      const pts: P2[] = Array.from({ length: n + 1 }, (_, i) => V(t0 + ((t1 - t0) * i) / n));
      if (collinear(pts)) return [{ t: "line", a: pts[0]!, b: pts[n]! }];
      return pts.slice(1).map((p, i): Edge2 => ({ t: "line", a: pts[i]!, b: p }));
    };
    const ends = (g: Edge2[]): [P2, P2] | undefined => { const f = g[0]!, l = g[g.length - 1]!; return f.t === "circle" || l.t === "circle" ? undefined : [f.a, l.b]; };
    const flip = (g: Edge2[]): Edge2[] => g.slice().reverse().map((e) => (e.t === "circle" ? e : { ...e, a: e.b, b: e.a }));
    /** A wire's edges chained end to end (the bindings have no BRepTools_WireExplorer), each joint snapped to one point. */
    const loopOf = (w: O): Edge2[] => {
      const groups: Edge2[][] = [];
      for (const ex = new oc.TopExp_Explorer(w, E.TopAbs_EDGE, E.TopAbs_SHAPE); ex.More(); ex.Next()) {
        const g = edgeFlat(ex.Current()).filter((e) => e.t === "circle" || !near(e.a, e.b));
        if (g.length) groups.push(g);
      }
      if (groups.length === 1 && groups[0]!.length === 1 && groups[0]![0]!.t === "circle") return groups[0]!;
      const out: Edge2[] = [...groups.shift()!];
      while (groups.length) {
        const end = (out[out.length - 1] as Exclude<Edge2, { t: "circle" }>).b;
        const k = groups.findIndex((g) => { const e = ends(g); return !!e && (near(e[0], end) || near(e[1], end)); });
        if (k < 0) break;
        const g = groups.splice(k, 1)[0]!;
        out.push(...(near(ends(g)![0], end) ? g : flip(g)));
      }
      if (groups.length) throw new Error("a cut-out's outline on the sheet doesn't close (flat pattern)");
      for (let i = 0; i < out.length; i++) {
        const e = out[i]!, nx = out[(i + 1) % out.length]!;
        if (e.t !== "circle" && nx.t !== "circle") nx.a = e.b;
      }
      return out;
    };
    const res: { outer: Edge2[]; holes: Edge2[][] }[] = [];
    for (const f of this.unique(com.Shape(), E.TopAbs_FACE)) {
      const outer = oc.BRepTools.OuterWire(oc.TopoDS.Face(f));
      const holes: Edge2[][] = [];
      for (const ex = new oc.TopExp_Explorer(f, E.TopAbs_WIRE, E.TopAbs_SHAPE); ex.More(); ex.Next()) if (!ex.Current().IsSame(outer)) holes.push(loopOf(ex.Current()));
      res.push({ outer: loopOf(outer), holes });
    }
    return res;
  }

  /**
   * A face's wires, outer first (BRepTools::OuterWire, then TopExp_Explorer), each edge from BRepAdaptor_Curve: a line
   * or circle exactly, anything else 64 steps of its parameter (FITTED). Shared by `faceOutline` and `flatPattern`.
   */
  private wiresOf(face: O): OutlineEdge[][] {
    const oc = this.oc;
    const E = this.E();
    const outer = oc.BRepTools.OuterWire(oc.TopoDS.Face(face));
    const wires: O[] = [outer];
    for (const ex = new oc.TopExp_Explorer(face, E.TopAbs_WIRE, E.TopAbs_SHAPE); ex.More(); ex.Next()) if (!ex.Current().IsSame(outer)) wires.push(ex.Current());
    const out: OutlineEdge[][] = [];
    for (const w of wires) {
      const edges: OutlineEdge[] = [];
      for (const ex = new oc.TopExp_Explorer(w, E.TopAbs_EDGE, E.TopAbs_SHAPE); ex.More(); ex.Next()) {
        const c = new oc.BRepAdaptor_Curve(oc.TopoDS.Edge(ex.Current()));
        const t0 = c.FirstParameter(), t1 = c.LastParameter();
        const ty = c.GetType();
        if (ty === oc.GeomAbs_CurveType.GeomAbs_Line) edges.push({ type: "line", from: this.xyz(c.Value(t0)), to: this.xyz(c.Value(t1)) });
        else if (ty === oc.GeomAbs_CurveType.GeomAbs_Circle) {
          const circ = c.Circle();
          const ax = circ.Axis().Direction();
          const full = Math.abs(t1 - t0 - 2 * Math.PI) < 1e-9;
          // The parameter runs counter-clockwise about the circle's own axis, whatever the edge's orientation.
          edges.push({ type: "circle", center: this.xyz(circ.Location()), normal: [ax.X(), ax.Y(), ax.Z()], radius: circ.Radius(), ...(full ? {} : { from: this.xyz(c.Value(t0)), to: this.xyz(c.Value(t1)) }) });
        } else {
          const n = 64;
          const pts: Vec3[] = [];
          for (let i = 0; i <= n; i++) pts.push(this.xyz(c.Value(t0 + ((t1 - t0) * i) / n)));
          edges.push({ type: "polyline", points: pts });
        }
      }
      out.push(edges);
    }
    return out;
  }

  /**
   * A face-to-face fillet between two flat faces that don't share an edge (batch 20 item D, Niulang D0169): the
   * ball of `radius` touching both planes, in the corner they make (in front of both when they face each other, a
   * concave corner; behind both when they face away, a convex one). The tool is the corner's wedge (the line where the
   * planes meet, the two touching points, the ball's centre) less the ball's cylinder, along that line wherever both
   * faces reach. Concave: joined to the body; convex: cut from it. FITTED (OCCT's fillets are by edge; SolidWorks'
   * face fillet is the model); where the faces do meet, the edge fillet is used and checked against FreeCAD's.
   */
  private planeFillet(A: O[], B: O[], radius: number, body: O): { tool: O; cut: boolean; axis: { at: Vec3; dir: Vec3 } } {
    const oc = this.oc;
    const E = this.E();
    const plane = (fs: O[], which: string) => {
      const g = this.geometryOfFaces(fs).geometry;
      if (g.type !== "plane") throw new Error(`Face fillet: ${which} isn't flat; faces that don't meet can only be rounded between two flat faces for now`);
      // outward: a point just in front of the face is outside the body
      const q = this.interior(fs[0]!);
      const n = g.normal as Vec3;
      const out = !this.inside([q[0] + n[0] * 1e-2, q[1] + n[1] * 1e-2, q[2] + n[2] * 1e-2], body, 2e-3);
      const nn = (out ? n : n.map((x) => -x)) as Vec3;
      return { n: nn, d: nn[0] * q[0] + nn[1] * q[1] + nn[2] * q[2], c: this.xyz(this.gprops(fs[0]!, "area").CentreOfMass()) };
    };
    const a = plane(A, "the first face"), b = plane(B, "the second face");
    const cross = (p: Vec3, q: Vec3): Vec3 => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
    const dot = (p: Vec3, q: Vec3) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
    const u0 = cross(a.n, b.n), ul = Math.hypot(...u0);
    if (ul < 1e-6) throw new Error("Face fillet: the two faces are parallel, so no round touches both");
    const u = u0.map((x) => x / ul) as Vec3;
    // Three planes meet at one point: x = (d1 (n2×n3) + d2 (n3×n1) + d3 (n1×n2)) / (n1·(n2×n3)).
    const meet = (n1: Vec3, d1: number, n2: Vec3, d2: number, n3: Vec3, d3: number): Vec3 => {
      const den = dot(n1, cross(n2, n3));
      const p = cross(n2, n3), q = cross(n3, n1), r = cross(n1, n2);
      return [0, 1, 2].map((i) => (d1 * p[i]! + d2 * q[i]! + d3 * r[i]!) / den) as Vec3;
    };
    const concave = dot(b.c, a.n) - a.d > 1e-9; // the second face is in front of the first
    const s = concave ? 1 : -1;
    // Along the line: where both faces reach (their vertices' span along u, overlapped).
    const span = (fs: O[]) => {
      const xs = fs.flatMap((f) => this.unique(f, E.TopAbs_VERTEX).map((v) => dot(this.xyz(oc.BRep_Tool.Pnt(oc.TopoDS.Vertex(v))), u)));
      return [Math.min(...xs), Math.max(...xs)];
    };
    const [a0, a1] = span(A), [b0, b1] = span(B);
    const k0 = Math.max(a0!, b0!), k1 = Math.min(a1!, b1!);
    if (!(k1 - k0 > 1e-6)) throw new Error("Face fillet: the two faces don't overlap along the line where they'd meet");
    const L0 = meet(a.n, a.d, b.n, b.d, u, k0);
    const c = meet(a.n, a.d + s * radius, b.n, b.d + s * radius, u, k0);
    const tA: Vec3 = [0, 1, 2].map((i) => c[i]! - s * radius * a.n[i]!) as Vec3;
    const tB: Vec3 = [0, 1, 2].map((i) => c[i]! - s * radius * b.n[i]!) as Vec3;
    const kite = this.polygonFace([L0, tA, c, tB]);
    const len = k1 - k0;
    const wedge = new oc.BRepPrimAPI_MakePrism(kite, new oc.gp_Vec(u[0] * len, u[1] * len, u[2] * len), false, true).Shape();
    const cyl = new oc.BRepPrimAPI_MakeCylinder(new oc.gp_Ax2(this.pnt([c[0] - u[0], c[1] - u[1], c[2] - u[2]]), this.dir(u)), radius, len + 2).Shape();
    const tool = new oc.BRepAlgoAPI_Cut(wedge, cyl, this.range());
    if (!tool.IsDone()) throw new Error("Face fillet: couldn't shape the round");
    return { tool: tool.Shape(), cut: !concave, axis: { at: c, dir: u } };
  }

  // ── surfaces (batch 21 item F, Niulang D0179–D0181) ─────────────────────────────

  /**
   * A sketch's profile as wires on its plane moved `shift` along the normal: one per chain of its elements, open or
   * closed (Niulang D0179), as a compound; and which element each edge of the wires came from (by centroid and length,
   * as `prism` finds them, since joining edges into a wire may give new edges).
   */
  private sketchWires(sk: Sketch, shift: number): { shape: O; elementOf: (edge: O) => string | undefined; edges: O[] } {
    const oc = this.oc;
    const E = this.E();
    const els = profileElements(sk);
    if (!els.length) throw new Error("the sketch has no profile: only points or construction geometry");
    const comp = new oc.TopoDS_Compound();
    const bb = new oc.TopoDS_Builder();
    bb.MakeCompound(comp);
    for (const chain of chainsOf(els)) {
      const mw = new oc.BRepBuilderAPI_MakeWire();
      for (const { element } of chain) mw.Add(this.edgeOf(sk, element, shift));
      if (!mw.IsDone()) throw new Error(`couldn't join ${chain.map((x) => x.element.id).join(", ")} into a wire`);
      bb.Add(comp, mw.Wire());
    }
    const centroids = els.map((e) => ({ id: e.id, at: this.elementCentroid(sk, e, shift), length: this.elementLen(sk, e, shift), slack: lengthSlack(e) }));
    const edges = this.unique(comp, E.TopAbs_EDGE);
    const ids = new Map<number, string>();
    edges.forEach((edge, i) => {
      const g = this.gprops(edge, "linear");
      const c = this.xyz(g.CentreOfMass());
      const l = g.Mass();
      const best = centroids.map((x) => ({ id: x.id, d: Math.max(0, Math.hypot(x.at[0] - c[0], x.at[1] - c[1], x.at[2] - c[2], x.length - l) - x.slack) })).sort((p, q) => p.d - q.d)[0];
      if (best && best.d <= 1e-4) ids.set(i, best.id);
    });
    const idx = this.set(edges);
    return { shape: comp, edges, elementOf: (e: O) => ids.get(idx.indexOf(e)) };
  }

  /** The two ends of an edge (model mm), in its own direction. */
  private edgeEnds(e: O): [Vec3, Vec3] {
    const c = new this.oc.BRepAdaptor_Curve(this.oc.TopoDS.Edge(e));
    const a = this.xyz(c.Value(c.FirstParameter())), b = this.xyz(c.Value(c.LastParameter()));
    return e.Orientation?.() === this.oc.TopAbs_Orientation?.TopAbs_REVERSED ? [b, a] : [a, b];
  }

  /**
   * The open edges of a surface (Niulang D0180): edges on one face only (a seam is on its face twice, so it isn't open;
   * degenerate edges at a pole aren't edges), joined into loops by their ends.
   */
  private openLoops(sheet: O): { edges: O[]; faces: O[]; points: Vec3[] }[] {
    const oc = this.oc;
    const E = this.E();
    const all = this.set();
    const count: number[] = [];
    const faceOf: O[] = [];
    for (const f of this.unique(sheet, E.TopAbs_FACE)) {
      for (const ex = new oc.TopExp_Explorer(f, E.TopAbs_EDGE, E.TopAbs_SHAPE); ex.More(); ex.Next()) {
        const e = ex.Current();
        if (oc.BRep_Tool.Degenerated(oc.TopoDS.Edge(e))) continue;
        const i = all.indexOf(e);
        if (i < 0) { all.add(e); count.push(1); faceOf.push(f); } else count[i]!++;
      }
    }
    const openIx = all.list.map((_e, i) => i).filter((i) => count[i] === 1);
    const open = openIx.map((i) => all.list[i]!);
    const openFace = openIx.map((i) => faceOf[i]!);
    const ends = open.map((e) => this.edgeEnds(e));
    const near = (p: Vec3, q: Vec3) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 1e-5;
    const parent = open.map((_e, i) => i);
    const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i]!)));
    for (let i = 0; i < open.length; i++) for (let j = i + 1; j < open.length; j++) {
      if (ends[i]!.some((p) => ends[j]!.some((q) => near(p, q)))) parent[root(i)] = root(j);
    }
    const groups = new Map<number, number[]>();
    open.forEach((_e, i) => groups.set(root(i), [...(groups.get(root(i)) ?? []), i]));
    return [...groups.values()].map((ix) => ({ edges: ix.map((i) => open[i]!), faces: ix.map((i) => openFace[i]!), points: ix.flatMap((i) => this.polyline(open[i]!, 8)) }));
  }

  /** The edges a curve source stands for (Niulang D0180): a sketch's profile, or one loop of a surface's open edges. */
  private curveEdges(c: EngineCurve, sheets: Sheets): O[] {
    return this.curveLoop(c, sheets).edges;
  }

  /** A curve source's edges and, for a surface's open edges, the face each lies on (a fill's G1 / G2 support, Niulang D0204). */
  private curveLoop(c: EngineCurve, sheets: Sheets): { edges: O[]; faces?: O[] } {
    if ("sketch" in c) return { edges: this.unique(this.sketchWires(c.sketch, 0).shape, this.E().TopAbs_EDGE) };
    const sh = sheets.get(c.surface);
    if (!sh) throw new Error(`${c.surface} isn't an open surface of this body here (not made yet, or knitted into the solid already)`);
    const loops = this.openLoops(sh.shape);
    if (!loops.length) throw new Error(`${c.surface} has no open edges (it is closed)`);
    const centre = (pts: Vec3[]) => [0, 1, 2].map((k) => +(pts.reduce((a, p) => a + p[k]!, 0) / pts.length).toFixed(3)) as Vec3;
    if (c.near) {
      const p = c.near;
      const d = (l: { points: Vec3[] }) => Math.min(...l.points.map((q) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2])));
      return [...loops].sort((a, b) => d(a) - d(b))[0]!;
    }
    if (loops.length > 1) throw new Error(`${c.surface} has ${loops.length} loops of open edges; say which with a point near it (near): they are around ${loops.map((l) => `(${centre(l.points).join(", ")})`).join(", ")}`);
    return loops[0]!;
  }

  /**
   * Edges joined end to end into one wire, in order (FreeCAD's FeatureFilling.cpp `addConstraints`: BRepFill_Filling
   * needs its boundary edges consecutive). `closed`: whether the wire closes on itself.
   */
  private wireOf(edges: O[], words: string): { wire: O; closed: boolean; ordered: O[] } {
    const oc = this.oc;
    if (!edges.length) throw new Error(`${words}: no edges`);
    const left = edges.map((e) => ({ e, ends: this.edgeEnds(e) }));
    const near = (p: Vec3, q: Vec3) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 1e-5;
    // Start at an open end when there is one.
    const startAt = left.findIndex((x) => x.ends.some((p) => !left.some((y) => y !== x && y.ends.some((q) => near(p, q)))));
    const first = left.splice(Math.max(0, startAt), 1)[0]!;
    const ordered = [first.e];
    const head = first.ends[0];
    let tail = first.ends[1];
    if (startAt >= 0 && left.some((y) => y.ends.some((q) => near(first.ends[0], q))) && !left.some((y) => y.ends.some((q) => near(first.ends[1], q)))) tail = first.ends[0];
    while (left.length) {
      const i = left.findIndex((x) => x.ends.some((q) => near(q, tail)));
      if (i < 0) throw new Error(`${words}: the edges don't join end to end (a gap near (${tail.map((x) => +x.toFixed(3)).join(", ")}))`);
      const x = left.splice(i, 1)[0]!;
      ordered.push(x.e);
      tail = near(x.ends[0], tail) ? x.ends[1] : x.ends[0];
    }
    const mw = new oc.BRepBuilderAPI_MakeWire();
    for (const e of ordered) mw.Add(oc.TopoDS.Edge(e));
    if (!mw.IsDone()) throw new Error(`${words}: the edges don't join into one wire`);
    const start = startAt >= 0 && tail === first.ends[0] ? first.ends[1] : head;
    return { wire: mw.Wire(), closed: near(start, tail), ordered };
  }

  /** One surface step's sheet (Niulang D0179–D0181): its shape and the names on its faces. */
  private surfaceStep(st: Extract<BuildStep, { op: "surface-extrude" | "surface-revolve" | "fill" | "ruled" | "boundary" | "trim" }>, sheets: Sheets, solid?: O): { shape: O; names: Names } {
    const oc = this.oc;
    const E = this.E();
    const named = (shape: O, pairs: [string, O[]][]): { shape: O; names: Names } => {
      const faces = this.index(shape, E.TopAbs_FACE);
      const names: Names = new Map();
      for (const [ref, fs] of pairs) {
        const got = fs.map((f) => faces.get(f)).filter((x): x is O => !!x);
        if (got.length) names.set(ref, { feature: st.id, faces: [...(names.get(ref)?.faces ?? []), ...got] });
      }
      return { shape, names };
    };
    if (st.op === "surface-extrude") {
      // FreeCAD 1.1.4 Part/App/FeatureExtrusion.cpp `Extrusion::execute` with Solid false: the wires swept by
      // BRepPrimAPI_MakePrism (`TopoShape::makeElementPrism`). The length as a pad's (padExtent, FeatureExtrude.cpp).
      const [a, b] = padExtent(st);
      const f = planeFrame(st.sketch.plane);
      const sg = st.reversed ? -1 : 1;
      const w = this.sketchWires(st.sketch, sg * a);
      const len = (b - a) * sg;
      const mk = new oc.BRepPrimAPI_MakePrism(w.shape, new oc.gp_Vec(f.n[0] * len, f.n[1] * len, f.n[2] * len), false, true);
      mk.Build(this.range());
      if (!mk.IsDone()) throw new Error("Extrude: could not extrude the sketch as a surface");
      const shape = mk.Shape();
      return named(shape, w.edges.flatMap((e): [string, O[]][] => { const id = w.elementOf(e); return id ? [[featureRef(st.id, "side", id), this.list(mk.Generated(oc.TopoDS.Edge(e)))]] : []; }));
    }
    if (st.op === "surface-revolve") {
      // FreeCAD 1.1.4 Part/App/FeatureRevolution.cpp `Revolution::execute` with Solid false: BRepPrimAPI_MakeRevol of the
      // wires (`TopoShape::makeElementRevolve`); the angles as a revolve's (D0143).
      let total = st.angle, start = 0;
      if (st.sideType === "symmetric") start = -st.angle / 2;
      else if (st.sideType === "two-sides") (total = st.angle + (st.angle2 ?? 0)), (start = -(st.angle2 ?? 0));
      if (!(total > 0)) throw new Error("Revolve angle must be greater than zero");
      if (total > 360 + 1e-9) throw new Error("Angle of revolution too large");
      const sg = st.reversed ? -1 : 1;
      const ax = new oc.gp_Ax1(this.pnt(st.axis!.origin), this.dir(st.axis!.dir.map((x) => sg * x) as Vec3));
      const w = this.sketchWires(st.sketch, 0);
      let base: O = w.shape;
      let moved: O | undefined;
      if (start) {
        const tr = new oc.gp_Trsf();
        tr.SetRotation(ax, (start * Math.PI) / 180);
        moved = new oc.BRepBuilderAPI_Transform(w.shape, tr, true, false);
        base = moved.Shape();
      }
      const mk = new oc.BRepPrimAPI_MakeRevol(base, ax, (Math.min(total, 360) * Math.PI) / 180, true);
      mk.Build(this.range());
      if (!mk.IsDone()) throw new Error("Revolve: could not revolve the sketch as a surface");
      return named(mk.Shape(), w.edges.flatMap((e): [string, O[]][] => {
        const id = w.elementOf(e);
        const e2 = moved ? moved.ModifiedShape(e) : e;
        return id ? [[featureRef(st.id, "side", id), this.list(mk.Generated(oc.TopoDS.Edge(e2)))]] : [];
      }));
    }
    if (st.op === "fill") {
      // Niulang D0180. A flat loop: the flat face (FreeCAD's Part Face from a planar wire, BRepBuilderAPI_MakeFace with
      // OnlyPlane). Otherwise FreeCAD 1.1.4 Mod/Surface/App/FeatureFilling.cpp `Filling::execute`: BRepFill_Filling (here
      // its API class BRepOffsetAPI_MakeFilling) with Filling's defaults, each boundary edge C0 and bound, in order.
      // Niulang D0204: a surface's edges may ask for G1 (tangent) or G2 (curvature too) to the face each lies on, as
      // FreeCAD's Filling with BoundaryFaces and BoundaryOrder (`addConstraints`: builder.Add(edge, face, order, true)).
      const edges: O[] = [];
      const support = this.set();
      const supportOf: { face: O; order: "G1" | "G2" }[] = [];
      for (const c of st.edges) {
        const loop = this.curveLoop(c, sheets);
        edges.push(...loop.edges);
        const order = "surface" in c ? c.continuity : undefined;
        if (!order || order === "C0") continue;
        if (!loop.faces) throw new Error("Fill: G1 / G2 is for a surface's open edges (a sketch's curve has no face to be tangent to)");
        loop.edges.forEach((e, i) => { support.add(e); supportOf.push({ face: loop.faces![i]!, order }); });
      }
      const { wire, closed, ordered } = this.wireOf(edges, "Fill");
      if (!closed) throw new Error("Fill: the edges don't close into one loop (a fill surface needs a closed boundary)");
      const smooth = supportOf.length > 0;
      let face: O | undefined;
      if (!smooth) {
        try {
          const mf = new oc.BRepBuilderAPI_MakeFace(wire, true);
          if (mf.IsDone()) face = mf.Face();
        } catch { face = undefined; }
      }
      if (!face) {
        const mk = new oc.BRepOffsetAPI_MakeFilling(3, 15, 2, false, 0.00001, 0.0001, 0.01, 0.1, 8, 9);
        if (smooth) {
          // The edges themselves (they carry their curve on the neighbouring face), in order around the loop.
          for (const e of ordered) {
            const i = support.indexOf(e);
            if (i < 0) mk.Add(oc.TopoDS.Edge(e), oc.GeomAbs_Shape.GeomAbs_C0, true);
            // G2: OCCT's BRepFill_Filling::Build (BRepFill_Filling.cxx `AddConstraints`) hands the GeomAbs_Shape on as the
            // constraint's integer order, and BRepFill_CurveConstraint takes only -1..2 ("The continuity is not G0 G1 or
            // G2"); in this build GeomAbs_G2 is 3 and refused, GeomAbs_C1 is 2, the curvature order. So G2 goes as C1
            // (checked against FreeCAD 1.1.4's Filling with BoundaryOrder 3, whose OCCT takes G2: boundary-freecad.test.ts).
            else mk.Add(oc.TopoDS.Edge(e), oc.TopoDS.Face(supportOf[i]!.face), supportOf[i]!.order === "G2" ? oc.GeomAbs_Shape.GeomAbs_C1 : oc.GeomAbs_Shape.GeomAbs_G1, true);
          }
        } else for (const e of this.unique(wire, E.TopAbs_EDGE)) mk.Add(oc.TopoDS.Edge(e), oc.GeomAbs_Shape.GeomAbs_C0, true);
        try {
          mk.Build(this.range());
        } catch { /* reported below */ }
        if (!mk.IsDone()) throw new Error(`Fill: failed to create a face from constraints${supportOf.some((x) => x.order === "G2") ? " (G2 can't always be met: try G1, or a loop of more than one edge)" : ""}`);
        face = mk.Shape();
      }
      return named(face, [[featureRef(st.id, "face"), this.unique(face, E.TopAbs_FACE)]]);
    }
    if (st.op === "boundary") {
      const face = this.boundary(st, sheets);
      return named(face, [[featureRef(st.id, "face"), [face]]]);
    }
    if (st.op === "ruled") {
      // Niulang D0180, after FreeCAD 1.1.4 TopoShapeExpansion.cpp `makeElementRuledSurface`: Orientation automatic takes
      // points at 10 % and 90 % along each curve and turns the second round when the two triangles' normals disagree;
      // then BRepFill::Shell of the two wires (here BRepOffsetAPI_ThruSections, ruled, not solid: the same BRepFill_Generator).
      const w1 = this.wireOf(this.curveEdges(st.curves[0], sheets), "Ruled surface, first curve").wire;
      let w2 = this.wireOf(this.curveEdges(st.curves[1], sheets), "Ruled surface, second curve").wire;
      const at = (w: O, t: number): Vec3 => {
        const c = new oc.BRepAdaptor_CompCurve(w, false);
        return this.xyz(c.EvalD0((1 - t) * c.FirstParameter() + t * c.LastParameter()));
      };
      const orient = st.orientation ?? "auto";
      if (orient === "reversed") w2 = oc.TopoDS.Wire(w2.Reversed());
      else if (orient === "auto") {
        const p1 = at(w1, 0.1), p2 = at(w1, 0.9), p3 = at(w2, 0.1), p4 = at(w2, 0.9);
        const sub = (a: Vec3, b: Vec3): Vec3 => [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
        const n1 = cross(sub(p1, p2), sub(p1, p3)), n2 = cross(sub(p4, p3), sub(p4, p2));
        if (n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2] < 0) w2 = oc.TopoDS.Wire(w2.Reversed());
      }
      const ts = new oc.BRepOffsetAPI_ThruSections(false, true, 1e-6);
      ts.CheckCompatibility(false); // the orientation is decided above, as FreeCAD's (BRepFill::Shell takes the wires as they are)
      ts.AddWire(oc.TopoDS.Wire(w1));
      ts.AddWire(oc.TopoDS.Wire(w2));
      ts.Build(this.range());
      if (!ts.IsDone()) throw new Error("Ruled surface: could not make it between these curves");
      const shape = ts.Shape();
      return named(shape, [[featureRef(st.id, "face"), this.unique(shape, E.TopAbs_FACE)]]);
    }
    // Trim (Niulang D0181): the surface split where the other crosses it (BRepAlgoAPI_Splitter, as Part's Slice), the
    // pieces grouped by the edges they share that aren't on the cut, and the group nearest `at` kept (or taken away).
    const S = sheets.get(st.surface);
    if (!S) throw new Error(`Trim: ${st.surface} isn't an open surface of this body here (not made yet, or knitted already)`);
    let T: { shape: O };
    if (st.extend !== undefined) {
      const x = this.extendSheet(S, { surface: st.surface, extend: st.extend, ...(st.at ? { at: st.at } : {}) });
      return x;
    }
    if (st.solid !== undefined) {
      // By a solid (Niulang D0205): this body's as built so far, or another body's (its STEP).
      const tool = st.solid === "self" ? solid : this.importStep(st.solid);
      if (!tool || this.unique(tool, E.TopAbs_SOLID).length === 0) throw new Error(st.solid === "self" ? "Trim: the body has no solid here yet to trim by" : "Trim: that body has no solid to trim by");
      if (st.keep) {
        // FreeCAD 1.1.4 Part Common / Cut of the sheet with the solid (BRepAlgoAPI_Common / Cut): the part inside / outside.
        const inside = st.keep === "inside" ? !st.remove : !!st.remove;
        const op = inside ? new oc.BRepAlgoAPI_Common(S.shape, tool, this.range()) : new oc.BRepAlgoAPI_Cut(S.shape, tool, this.range());
        if (!op.IsDone()) throw new Error("Trim: couldn't cut the surface by the solid");
        const out = op.Shape();
        if (!this.unique(out, E.TopAbs_FACE).length) throw new Error(`Trim: nothing of ${st.surface} is ${inside ? "inside" : "outside"} the solid`);
        const names = this.remap(op, S.names, out);
        for (const [k, v] of names) if (!v.faces.length) names.delete(k);
        return { shape: out, names };
      }
      // The pieces split by the solid's skin; the piece nearest `at`, as a trim by a surface.
      const comp = new oc.TopoDS_Compound();
      const bb = new oc.TopoDS_Builder();
      bb.MakeCompound(comp);
      for (const f of this.unique(tool, E.TopAbs_FACE)) bb.Add(comp, f);
      T = { shape: comp };
    } else {
      const T0 = st.by !== undefined ? sheets.get(st.by) : undefined;
      if (!T0) throw new Error(`Trim: ${st.by ?? "(nothing)"} isn't an open surface of this body here (not made yet, or knitted already)`);
      if (st.surface === st.by) throw new Error("Trim: a surface can't trim itself");
      T = T0;
    }
    if (!st.at) throw new Error("Trim: say which piece to keep (a point on it, at), or inside / outside the solid (keep)");
    const at = st.at;
    const byWords = st.solid !== undefined ? "the solid" : st.by;
    const args = new oc.NCollection_List_TopoDS_Shape();
    args.Append(S.shape);
    const tls = new oc.NCollection_List_TopoDS_Shape();
    tls.Append(T.shape);
    const sp = new oc.BRepAlgoAPI_Splitter();
    sp.SetArguments(args);
    sp.SetTools(tls);
    sp.Build(this.range());
    if (!sp.IsDone()) throw new Error("Trim: couldn't split the surface where the other crosses it");
    const res = sp.Shape();
    const faces = this.unique(res, E.TopAbs_FACE);
    if (faces.length < 2) throw new Error(`Trim: ${byWords} doesn't cross ${st.surface}, so there is nothing to trim`);
    const onTool = (e: O) => {
      const c = new oc.BRepAdaptor_Curve(oc.TopoDS.Edge(e));
      const m = c.Value((c.FirstParameter() + c.LastParameter()) / 2);
      const d = new oc.BRepExtrema_DistShapeShape(new oc.BRepBuilderAPI_MakeVertex(m).Vertex(), T.shape);
      return d.IsDone() && d.Value() < 1e-5;
    };
    // Which faces each edge is on.
    const edgeSet = this.set();
    const facesOfEdge: number[][] = [];
    faces.forEach((f, fi) => {
      for (const e of this.unique(f, E.TopAbs_EDGE)) {
        const i = edgeSet.indexOf(e);
        if (i < 0) { edgeSet.add(e); facesOfEdge.push([fi]); } else if (!facesOfEdge[i]!.includes(fi)) facesOfEdge[i]!.push(fi);
      }
    });
    const parent = faces.map((_f, i) => i);
    const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i]!)));
    edgeSet.list.forEach((e, i) => {
      const fs = facesOfEdge[i]!;
      if (fs.length < 2 || onTool(e)) return;
      for (const g of fs.slice(1)) parent[root(g)] = root(fs[0]!);
    });
    const p = new oc.BRepBuilderAPI_MakeVertex(this.pnt(at)).Vertex();
    const dist = faces.map((f) => {
      const d = new oc.BRepExtrema_DistShapeShape(p, f);
      return d.IsDone() ? d.Value() : Infinity;
    });
    const nearest = dist.indexOf(Math.min(...dist));
    const group = root(nearest);
    const kept = faces.filter((_f, i) => (root(i) === group) !== !!st.remove);
    if (!kept.length) throw new Error("Trim: nothing of the surface would be left");
    const comp = new oc.TopoDS_Compound();
    const bb = new oc.TopoDS_Builder();
    bb.MakeCompound(comp);
    for (const f of kept) bb.Add(comp, f);
    const names = this.remap(sp, S.names, comp);
    for (const [k, v] of names) if (!v.faces.length) names.delete(k);
    return { shape: comp, names };
  }

  /**
   * A boundary surface (Niulang D0203) from 3 or 4 edges meeting end to end, after FreeCAD 1.1.4
   * Mod/Surface/App/FeatureGeomFillSurface.cpp `createBSplineSurface` (each edge's curve a B-spline: a B-spline's own,
   * segmented to the edge; anything else trimmed and converted with Convert_Polynomial, non-rational) and OCCT 7.8
   * GeomFill_BSplineCurves.cxx (`Arrange`: the curves turned end to end from the first, the third and fourth reversed;
   * degrees raised to the larger of each opposite pair; `SetSameDistribution`: the shorter knot range mapped onto the
   * longer, each pair's knots inserted into the other) with the poles of GeomFill_Stretch / GeomFill_Coons /
   * GeomFill_Curved (read, reimplemented here: the boundary poles kept, the inner ones blended by pole index). Three
   * edges: as `Init(C1, C2, C3)`, the missing side a straight line between the free ends (a point for a triangle).
   * Differs from FreeCAD where FreeCAD fails: Coons needs 4 poles a side, so a straight side (2 poles) has its pair's
   * degree raised to 3 first (FreeCAD stops with "Curves are disjoint"); for rational curves the weights at the
   * u = 0 / u = 1 columns are those of the curves there (GeomFill_Coons takes them from the opposite curves).
   */
  private boundary(st: Extract<BuildStep, { op: "boundary" }>, sheets: Sheets): O {
    const oc = this.oc;
    const edges = st.curves.flatMap((c) => this.curveEdges(c, sheets));
    if (edges.length < 3 || edges.length > 4) throw new Error(`Boundary surface: takes 3 or 4 edges meeting end to end (these curves have ${edges.length}${edges.length === 2 ? "; between two curves use a ruled surface" : edges.length > 4 ? "; use a fill for more" : ""})`);
    const { ordered } = this.wireOf(edges, "Boundary surface");
    type Curve = { poles: Vec3[]; weights: number[]; knots: number[]; mults: number[]; degree: number };
    const Bs = (o: O): Curve => {
      const n = o.NbPoles(), k = o.NbKnots();
      const rat = o.IsRational();
      return {
        poles: Array.from({ length: n }, (_x, i) => this.xyz(o.Pole(i + 1))),
        weights: Array.from({ length: n }, (_x, i) => (rat ? o.Weight(i + 1) : 1)),
        knots: Array.from({ length: k }, (_x, i) => o.Knot(i + 1)),
        mults: Array.from({ length: k }, (_x, i) => o.Multiplicity(i + 1)),
        degree: o.Degree(),
      };
    };
    const make = (c: Curve): O => {
      const P = new oc.NCollection_Array1_gp_Pnt(1, c.poles.length), W = new oc.NCollection_Array1_double(1, c.poles.length);
      const K = new oc.NCollection_Array1_double(1, c.knots.length), M = new oc.NCollection_Array1_int(1, c.knots.length);
      c.poles.forEach((p, i) => { P.SetValue(i + 1, this.pnt(p)); W.SetValue(i + 1, c.weights[i]!); });
      c.knots.forEach((x, i) => { K.SetValue(i + 1, x); M.SetValue(i + 1, c.mults[i]!); });
      return c.weights.some((w) => w !== 1) ? new oc.Geom_BSplineCurve(P, W, K, M, c.degree, false, true) : new oc.Geom_BSplineCurve(P, K, M, c.degree, false);
    };
    // Each edge as a B-spline in its own direction (FreeCAD reads BRep_Tool::Curve, not the edge's orientation).
    const curves = ordered.map((e): O => {
      const loc = new oc.TopLoc_Location();
      const got = oc.BRep_Tool.Curve(oc.TopoDS.Edge(e), loc, 0, 0);
      const u1 = got.First, u2 = got.Last;
      const ad = new oc.BRepAdaptor_Curve(oc.TopoDS.Edge(e));
      let b: O;
      if (ad.GetType() === oc.GeomAbs_CurveType.GeomAbs_BSplineCurve) {
        b = make(Bs(ad.BSpline())); // the adaptor's B-spline has the edge's placement applied
        if (u1 > b.FirstParameter() + 1e-12 || u2 < b.LastParameter() - 1e-12) b.Segment(u1, u2);
        return b;
      }
      const trim = new oc.Geom_TrimmedCurve(got.returnValue, u1, u2, true, true);
      b = make(Bs(oc.GeomConvert.CurveToBSplineCurve(trim, oc.Convert_ParameterisationType.Convert_Polynomial)));
      if (!loc.IsIdentity()) b.Transform(loc.Transformation());
      return b;
    }).map(Bs);
    const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const first = (c: Curve) => c.poles[0]!, last = (c: Curve) => c.poles[c.poles.length - 1]!;
    const reversed = (c: Curve): Curve => {
      const a = c.knots[0]!, b = c.knots[c.knots.length - 1]!;
      return { poles: [...c.poles].reverse(), weights: [...c.weights].reverse(), knots: [...c.knots].reverse().map((x) => a + b - x), mults: [...c.mults].reverse(), degree: c.degree };
    };
    const tol = 1e-7; // Precision::Confusion()
    // Three edges (GeomFill_BSplineCurves `Init(C1, C2, C3)`): the fourth from C1's end away from C2 to C3's.
    if (curves.length === 3) {
      const [c1, c2, c3] = curves as [Curve, Curve, Curve];
      const touches = (p: Vec3) => dist(p, first(c2)) <= tol || dist(p, last(c2)) <= tol;
      const a = touches(first(c1)) ? last(c1) : first(c1);
      const b = touches(first(c3)) ? last(c3) : first(c3);
      curves.push({ poles: [a, b], weights: [1, 1], knots: [c2.knots[0]!, c2.knots[c2.knots.length - 1]!], mults: [2, 2], degree: 1 });
    }
    // `Arrange`: each next curve the one starting (or, turned round, ending) where the last ended.
    const gc = [...curves];
    for (let i = 1; i <= 3; i++) {
      let found = false;
      for (let j = i; j <= 3 && !found; j++) {
        if (dist(first(gc[j]!), last(gc[i - 1]!)) < tol) found = true;
        else if (dist(last(gc[j]!), last(gc[i - 1]!)) < tol) (gc[j] = reversed(gc[j]!)), (found = true);
        if (found) [gc[i], gc[j]] = [gc[j]!, gc[i]!];
      }
      if (!found) throw new Error("Boundary surface: the curves don't meet end to end");
    }
    let [cc1, cc2, cc3, cc4] = [gc[0]!, gc[1]!, reversed(gc[2]!), reversed(gc[3]!)];
    const raise = (c: Curve, d: number): Curve => {
      if (c.degree >= d) return c;
      const o = make(c);
      o.IncreaseDegree(d);
      return Bs(o);
    };
    // `SetSameDistribution`: the shorter range mapped onto the longer (equal: the second onto the first), then each
    // curve given the other's knots (multiplicity the larger of the two).
    const same = (x: Curve, y: Curve): [Curve, Curve] => {
      const map = (c: Curve, a: number, b: number): Curve => {
        const c0 = c.knots[0]!, c1 = c.knots[c.knots.length - 1]!;
        return { ...c, knots: c.knots.map((k, i) => (i === 0 ? a : i === c.knots.length - 1 ? b : a + ((k - c0) * (b - a)) / (c1 - c0))) };
      };
      const rx = x.knots[x.knots.length - 1]! - x.knots[0]!, ry = y.knots[y.knots.length - 1]! - y.knots[0]!;
      if (rx >= ry) y = map(y, x.knots[0]!, x.knots[x.knots.length - 1]!);
      else x = map(x, y.knots[0]!, y.knots[y.knots.length - 1]!);
      const ins = (c: Curve, other: Curve): Curve => {
        const o = make(c);
        const K = new oc.NCollection_Array1_double(1, other.knots.length), M = new oc.NCollection_Array1_int(1, other.knots.length);
        other.knots.forEach((k, i) => { K.SetValue(i + 1, k); M.SetValue(i + 1, other.mults[i]!); });
        o.InsertKnots(K, M, 1e-9, false); // Precision::PConfusion(); Add false: raise to that multiplicity
        return Bs(o);
      };
      return [ins(x, y), ins(y, x)];
    };
    const pair = (a: Curve, b: Curve, minDegree: number): [Curve, Curve] => {
      const d = Math.max(a.degree, b.degree, minDegree);
      return same(raise(a, d), raise(b, d));
    };
    [cc1, cc3] = pair(cc1, cc3, 1);
    [cc2, cc4] = pair(cc2, cc4, 1);
    if (st.style === "coons") {
      // GeomFill_BSplineCurves refuses Coons with fewer than 4 poles a side; here that pair goes to degree 3 (see above).
      if (cc1.poles.length < 4) [cc1, cc3] = pair(cc1, cc3, 3);
      if (cc2.poles.length < 4) [cc2, cc4] = pair(cc2, cc4, 3);
    }
    const NU = cc1.poles.length, NV = cc2.poles.length;
    // Poles (i along u = cc1 / cc3, j along v = cc2 / cc4), boundaries as the curves.
    const P: Vec3[][] = Array.from({ length: NU }, () => Array.from({ length: NV }, (): Vec3 => [0, 0, 0]));
    const W: number[][] = Array.from({ length: NU }, () => Array.from({ length: NV }, () => 1));
    for (let i = 0; i < NU; i++) (P[i]![0] = cc1.poles[i]!), (P[i]![NV - 1] = cc3.poles[i]!), (W[i]![0] = cc1.weights[i]!), (W[i]![NV - 1] = cc3.weights[i]!);
    for (let j = 0; j < NV; j++) (P[0]![j] = cc4.poles[j]!), (P[NU - 1]![j] = cc2.poles[j]!), (W[0]![j] = cc4.weights[j]!), (W[NU - 1]![j] = cc2.weights[j]!);
    const lin = (terms: [number, Vec3][]): Vec3 => [0, 1, 2].map((k) => terms.reduce((s, [c, p]) => s + c * p[k]!, 0)) as Vec3;
    // Coons' blend: F(t) = 1 − 3t² + 2t³ and G = 3t² − 2t³ as Bézier coefficients (F: 1 1 0 0, G: 0 0 1 1), raised to
    // the degree n − 1 of the poles (PLib::CoefficientsPoles, BSplCLib::IncreaseDegree in GeomFill_Coons::Init).
    const hermite = (n: number): { F: number[]; G: number[] } => {
      let F = [1, 1, 0, 0], G = [0, 0, 1, 1];
      const up = (c: number[]): number[] => { const m = c.length; return Array.from({ length: m + 1 }, (_x, i) => (i === 0 ? c[0]! : i === m ? c[m - 1]! : (i / m) * c[i - 1]! + (1 - i / m) * c[i]!)); };
      while (F.length < n) (F = up(F)), (G = up(G));
      return { F, G };
    };
    const hu = hermite(NU), hv = hermite(NV);
    const p00 = P[0]![0]!, p0n = P[0]![NV - 1]!, pn0 = P[NU - 1]![0]!, pnn = P[NU - 1]![NV - 1]!;
    for (let j = 1; j < NV - 1; j++) for (let i = 1; i < NU - 1; i++) {
      const pu = i / (NU - 1), pv = j / (NV - 1), pu1 = 1 - pu, pv1 = 1 - pv;
      const b1 = cc1.poles[i]!, b3 = cc3.poles[i]!, b2 = cc2.poles[j]!, b4 = cc4.poles[j]!;
      const w1 = cc1.weights[i]!, w3 = cc3.weights[i]!, w2 = cc2.weights[j]!, w4 = cc4.weights[j]!;
      if (st.style === "stretched") {
        // GeomFill_Stretch: bilinear Coons on the poles by index; weights the halved sum.
        P[i]![j] = lin([[pv1, b1], [pv, b3], [pu, b2], [pu1, b4], [-pu1 * pv1, cc1.poles[0]!], [-pu * pv1, cc2.poles[0]!], [-pu * pv, cc3.poles[NU - 1]!], [-pu1 * pv, cc4.poles[NV - 1]!]]);
        W[i]![j] = 0.5 * (pv1 * w1 + pv * w3 + pu * w2 + pu1 * w4);
      } else if (st.style === "curved") {
        // GeomFill_Curved: the mean of the two linear blends, weights likewise.
        P[i]![j] = lin([[pv1 / 2, b1], [pv / 2, b3], [pu / 2, b2], [pu1 / 2, b4]]);
        W[i]![j] = (pv1 * w1 + pv * w3 + pu * w2 + pu1 * w4) / 2;
      } else {
        // GeomFill_Coons: Hermite blending of the four sides less the corners; weights bilinear.
        const fu = hu.F[i]!, gu = hu.G[i]!, fv = hv.F[j]!, gv = hv.G[j]!;
        P[i]![j] = lin([[fv, b1], [gv, b3], [fu, b4], [gu, b2], [-fu * fv, p00], [-fu * gv, p0n], [-gu * fv, pn0], [-gu * gv, pnn]]);
        W[i]![j] = pv1 * w1 + pv * w3 + pu * w2 + pu1 * w4 - (pu1 * pv1 * cc1.weights[0]! + pu * pv1 * cc2.weights[0]! + pu * pv * cc3.weights[NU - 1]! + pu1 * pv * cc4.weights[NV - 1]!);
      }
    }
    const rational = W.some((r) => r.some((w) => Math.abs(w - 1) > 1e-15));
    if (rational && W.some((r) => r.some((w) => !(w > 0)))) throw new Error("Boundary surface: the curves' weights blend to zero or less inside; try another style");
    const AP = new oc.NCollection_Array2_gp_Pnt(1, NU, 1, NV), AW = new oc.NCollection_Array2_double(1, NU, 1, NV);
    for (let i = 0; i < NU; i++) for (let j = 0; j < NV; j++) (AP.SetValue(i + 1, j + 1, this.pnt(P[i]![j]!)), AW.SetValue(i + 1, j + 1, W[i]![j]!));
    const arr = (xs: number[], int = false) => {
      const a = int ? new oc.NCollection_Array1_int(1, xs.length) : new oc.NCollection_Array1_double(1, xs.length);
      xs.forEach((x, i) => a.SetValue(i + 1, x));
      return a;
    };
    const surf = rational
      ? new oc.Geom_BSplineSurface(AP, AW, arr(cc1.knots), arr(cc2.knots), arr(cc1.mults, true), arr(cc2.mults, true), cc1.degree, cc2.degree, false, false)
      : new oc.Geom_BSplineSurface(AP, arr(cc1.knots), arr(cc2.knots), arr(cc1.mults, true), arr(cc2.mults, true), cc1.degree, cc2.degree, false, false);
    // FreeCAD's `createFace`: the face over the surface's whole bounds, tolerance Precision::Confusion().
    const u0 = cc1.knots[0]!, u1 = cc1.knots[cc1.knots.length - 1]!, v0 = cc2.knots[0]!, v1 = cc2.knots[cc2.knots.length - 1]!;
    const mf = new oc.BRepBuilderAPI_MakeFace(surf, u0, u1, v0, v1, 1e-7);
    if (!mf.IsDone()) throw new Error("Boundary surface: face unable to be constructed");
    return mf.Face();
  }

  /**
   * Knit (Niulang D0181): the surfaces sewn (FreeCAD 1.1.4 Mod/Surface/App/FeatureSewing.cpp `Sewing::execute`:
   * BRepBuilderAPI_Sewing(tolerance, SewingOption, DegenerateShape, CutFreeEdges on, Nonmanifold off)), and with `solid`
   * the one closed shell made a solid oriented outward (ShapeFix_Solid::SolidFromShell, Part's "Solid from shell").
   * Open edges left: an error carrying them as lines (drawn dashed red, as a failed fillet's edges).
   */
  private knit(st: Extract<BuildStep, { op: "knit" }>, sheets: Sheets): { shape: O; names: Names; solid: boolean } {
    const oc = this.oc;
    const E = this.E();
    const used = st.surfaces.map((id) => {
      const x = sheets.get(id);
      if (!x) throw new Error(`Knit: ${id} isn't an open surface of this body here (not made yet, or knitted already)`);
      return x;
    });
    const sew = new oc.BRepBuilderAPI_Sewing(st.tolerance ?? 1e-7, true, true, true, false);
    for (const x of used) sew.Add(x.shape);
    sew.Perform(this.range());
    const sewed = sew.SewedShape();
    if (sewed.IsNull()) throw new Error("Knit: resulting shape is null");
    // The names: each face as sewing left it.
    const follow: Names = new Map();
    for (const x of used) for (const [ref, v] of x.names) {
      follow.set(ref, { feature: v.feature, faces: v.faces.map((f) => (sew.IsModifiedSubShape(f) ? sew.ModifiedSubShape(f) : sew.IsModified(f) ? sew.Modified(f) : f)) });
    }
    const solid = st.solid !== false;
    if (!solid) {
      const names = this.remap({ IsDeleted: () => false, Modified: () => null }, follow, sewed);
      return { shape: sewed, names, solid };
    }
    const nFree = sew.NbFreeEdges();
    if (nFree > 0) {
      const lines: Vec3[][] = [];
      for (let i = 1; i <= nFree; i++) lines.push(this.polyline(sew.FreeEdge(i)));
      throw Object.assign(new Error(`Knit: the surfaces don't close: ${nFree} open edge${nFree === 1 ? "" : "s"} left (shown dashed red). Fill the gaps, trim what sticks out, or knit as a surface (solid off).`), { lines });
    }
    const shells = this.unique(sewed, E.TopAbs_SHELL);
    if (shells.length !== 1) throw new Error(`Knit: the surfaces sew into ${shells.length} separate shells, not one closed shell`);
    const fix = new oc.ShapeFix_Solid();
    const made = fix.SolidFromShell(oc.TopoDS.Shell(shells[0]));
    const names = this.remap({ IsDeleted: () => false, Modified: () => null }, follow, made);
    return { shape: made, names, solid };
  }

  /**
   * A loft through the sections in order (batch 19 item 3, Niulang D0145), after FreeCAD 1.1.4 FeatureLoft.cpp
   * `Loft::execute` (each section's outer wire into `BRepOffsetAPI_ThruSections` as a solid, Ruled; Closed adds the
   * first section again at the end). Names from history (D0030): start / end from the first and last shapes, each
   * of the first section's elements by the face its edge generated.
   */
  private loft(sks: Sketch[], st: { ruled?: boolean; closed?: boolean; guides?: Sketch[] | undefined; squareStart?: number; squareEnd?: number }) {
    const oc = this.oc;
    if (sks.length < 2) throw new Error("Loft: at least two sections are needed");
    const E = this.E();
    const points = loftPoints(sks, st.closed);
    if (st.guides?.length || st.squareStart !== undefined || st.squareEnd !== undefined) {
      const what = st.guides?.length ? "guide curves" : "square ends";
      if (st.ruled) throw new Error(`Loft: a ruled loft goes straight from section to section, so it can't have ${what}: turn one of them off`);
      if (st.closed) throw new Error(`Loft: a loft that closes on itself can't have ${what}: turn one of them off`);
      return this.skinSolid(loftSkin(sks, { ...(st.guides?.length ? { guides: st.guides } : {}), start: st.squareStart, end: st.squareEnd }), "Loft");
    }
    const mk = new oc.BRepOffsetAPI_ThruSections(true, !!st.ruled, 1e-6);
    let firstFace: O | undefined;
    let firstWire: O | undefined;
    let named0 = sks[0]!; // the first section with an outline: its elements name the sides
    sks.forEach((sk, i) => {
      // A section that is one point: the sides come together there (AddVertex; Niulang 0241).
      if (points[i]) return mk.AddVertex(new oc.BRepBuilderAPI_MakeVertex(this.pnt(points[i])).Vertex());
      const { face, regionFaces } = this.profileFace(sk, 0);
      if (regionFaces.length !== 1) throw new Error(`Loft: section ${i + 1} (${sk.title}) must be one closed profile`);
      const w = oc.BRepTools.OuterWire(oc.TopoDS.Face(face));
      if (!firstWire) (firstFace = face), (firstWire = w), (named0 = sk);
      mk.AddWire(w);
    });
    if (st.closed) mk.AddWire(firstWire);
    mk.Build(this.range());
    if (!mk.IsDone()) throw new Error("Loft: could not make a solid through the sections (do they all have the same direction?)");
    let solid = mk.Shape();
    if (this.gprops(solid, "volume").Mass() < 0) solid = solid.Reversed();
    const faces = this.index(solid, E.TopAbs_FACE);
    const inSolid = (h: O) => faces.get(h);
    const named: { role: "start" | "end" | "side"; element?: string; faces: O[] }[] = [];
    if (!st.closed) {
      for (const [h, role] of [[mk.FirstShape(), "start"], [mk.LastShape(), "end"]] as const) {
        const xs = this.unique(h, E.TopAbs_FACE).map(inSolid).filter((x): x is O => !!x);
        if (xs.length) named.push({ role, faces: xs });
      }
    }
    const sk = named0;
    const centroids = profileElements(sk).map((e) => ({ id: e.id, at: this.elementCentroid(sk, e, 0), length: this.elementLen(sk, e, 0), slack: lengthSlack(e) }));
    for (const edge of this.unique(firstWire, E.TopAbs_EDGE)) {
      const g = this.gprops(edge, "linear");
      const c = this.xyz(g.CentreOfMass());
      const best = centroids.map((x) => ({ id: x.id, d: Math.max(0, Math.hypot(x.at[0] - c[0], x.at[1] - c[1], x.at[2] - c[2], x.length - g.Mass()) - x.slack) })).sort((p, q) => p.d - q.d)[0];
      if (!best || best.d > 1e-4) continue;
      const gen = this.list(mk.Generated(oc.TopoDS.Edge(edge))).map(inSolid).filter((x): x is O => !!x);
      if (gen.length) named.push({ role: "side", element: best.id, faces: gen });
    }
    void firstFace;
    return { solid, named };
  }

  /**
   * A sweep round sharp corners, mitred (Niulang 0241): BRepOffsetAPI_MakePipeShell with its right-corner transition, one
   * shell per outline of the profile (holes cut out). MakePipe, which the smooth paths keep, leaves the path after a corner out.
   */
  private mitred(profile: Sketch, spine: O, face: O): { solid: O; named: SideNames } {
    const oc = this.oc;
    const E = this.E();
    const centroids = profileElements(profile).map((e) => ({ id: e.id, at: this.elementCentroid(profile, e, 0), length: this.elementLen(profile, e, 0), slack: lengthSlack(e) }));
    const outer = oc.BRepTools.OuterWire(oc.TopoDS.Face(face));
    let solid: O | undefined;
    let names: Names = new Map();
    const why = "Sweep: could not move the profile round the path's corner (is a piece of the path shorter than the profile reaches?)";
    for (const w of [outer, ...this.unique(face, E.TopAbs_WIRE).filter((x) => !x.IsSame(outer))]) {
      const mk = new oc.BRepOffsetAPI_MakePipeShell(spine);
      mk.SetMode(false);
      mk.SetTransitionMode(oc.BRepBuilderAPI_TransitionMode.BRepBuilderAPI_RightCorner);
      mk.Add(w, false, false);
      mk.Build(this.range());
      if (!mk.IsDone() || !mk.MakeSolid()) throw new Error(why);
      let one = mk.Shape();
      if (!new oc.BRepCheck_Analyzer(one, true, false, false).IsValid()) throw new Error(why); // two mitres run into each other
      if (this.gprops(one, "volume").Mass() < 0) one = one.Reversed();
      const faces = this.index(one, E.TopAbs_FACE);
      const own: Names = new Map();
      const taken = this.set();
      for (const edge of this.unique(w, E.TopAbs_EDGE)) {
        const g = this.gprops(edge, "linear");
        const c = this.xyz(g.CentreOfMass());
        const best = centroids.map((x) => ({ id: x.id, d: Math.max(0, Math.hypot(x.at[0] - c[0], x.at[1] - c[1], x.at[2] - c[2], x.length - g.Mass()) - x.slack) })).sort((p, q) => p.d - q.d)[0];
        const gen = this.list(mk.Generated(edge)).map((h) => faces.get(h)).filter((x): x is O => !!x);
        for (const f of gen) taken.add(f);
        if (best && best.d <= 1e-4 && gen.length) own.set(`side ${best.id}`, { feature: "", faces: gen });
      }
      // What is left are the two flat ends; the start is the one on the profile's plane.
      const pl = planeFrame(profile.plane);
      const ends = faces.list.filter((f) => taken.indexOf(f) < 0).map((f) => { const p = this.interior(f); return { f, off: Math.abs([0, 1, 2].reduce((a, i) => a + (p[i]! - pl.origin[i]!) * pl.n[i]!, 0)) }; }).sort((a, b) => a.off - b.off);
      if (!solid) {
        if (ends[0]) own.set("start ", { feature: "", faces: [ends[0].f] });
        if (ends[1]) own.set("end ", { feature: "", faces: [ends[1].f] });
        solid = one;
        names = own;
      } else {
        const op = new oc.BRepAlgoAPI_Cut(solid, one, this.range());
        if (!op.IsDone()) throw new Error("Sweep: the hole couldn't be cut out along the path");
        solid = op.Shape();
        names = this.remap(op, new Map([...names, ...own]), solid);
      }
    }
    return { solid, named: sideNames(names) };
  }

  /** A cubic B-spline curve from its numbers (skin.ts). */
  private bspline(c: { poles: Vec3[]; knots: number[]; mults: number[] }): O {
    const oc = this.oc;
    const P = new oc.NCollection_Array1_gp_Pnt(1, c.poles.length);
    c.poles.forEach((p, i) => P.SetValue(i + 1, this.pnt(p)));
    return new oc.Geom_BSplineCurve(P, this.array(c.knots), this.array(c.mults, true), 3, false);
  }

  private array(xs: number[], int = false): O {
    const a = int ? new this.oc.NCollection_Array1_int(1, xs.length) : new this.oc.NCollection_Array1_double(1, xs.length);
    xs.forEach((x, i) => a.SetValue(i + 1, x));
    return a;
  }

  /**
   * The solid of sides worked out in numbers (Niulang 0241; @niulang/core skin.ts): each side a face over its whole
   * B-spline surface, the flat ends bounded by the sides' first and last rows, sewn and made a solid as a knit's are.
   * Names: start and end, each side by the element it came from.
   */
  private skinSolid(skin: Skin, words: string): { solid: O; named: SideNames } {
    const oc = this.oc;
    const pieces: { role: "start" | "end" | "side"; element?: string; face: O }[] = [];
    for (const p of skin.patches) {
      const nu = p.poles[0]!.length, nv = p.poles.length;
      const P = new oc.NCollection_Array2_gp_Pnt(1, nu, 1, nv);
      p.poles.forEach((row, j) => row.forEach((q, i) => P.SetValue(i + 1, j + 1, this.pnt(q))));
      const surf = new oc.Geom_BSplineSurface(P, this.array(p.uKnots), this.array(p.vKnots), this.array(p.uMults, true), this.array(p.vMults, true), 3, 3, false, false);
      const mf = new oc.BRepBuilderAPI_MakeFace(surf, p.uKnots[0], p.uKnots[p.uKnots.length - 1], p.vKnots[0], p.vKnots[p.vKnots.length - 1], 1e-7);
      if (!mf.IsDone()) throw new Error(`${words}: the side${p.element ? ` of ${p.element}` : ""} couldn't be made`);
      pieces.push({ role: "side", ...(p.element !== undefined ? { element: p.element } : {}), face: mf.Face() });
    }
    for (const [cap, role] of [[skin.start, "start"], [skin.end, "end"]] as const) {
      if (!cap) continue;
      const wires = Array.from({ length: skin.loops }, (_x, k) => {
        const mw = new oc.BRepBuilderAPI_MakeWire();
        for (const p of skin.patches) if (p.loop === k) mw.Add(new oc.BRepBuilderAPI_MakeEdge(this.bspline({ poles: role === "start" ? p.poles[0]! : p.poles[p.poles.length - 1]!, knots: p.uKnots, mults: p.uMults })).Edge());
        if (!mw.IsDone()) throw new Error(`${words}: the outline at the ${role} doesn't close`);
        return mw.Wire();
      });
      const mf = new oc.BRepBuilderAPI_MakeFace(new oc.gp_Pln(this.pnt(cap.origin), this.dir(cap.normal)), wires[0], true);
      for (const w of wires.slice(1)) mf.Add(w);
      if (!mf.IsDone()) throw new Error(`${words}: the flat ${role} couldn't be made`);
      pieces.push({ role, face: mf.Face() });
    }
    const sew = new oc.BRepBuilderAPI_Sewing(1e-5, true, true, true, false);
    for (const p of pieces) sew.Add(p.face);
    sew.Perform(this.range());
    const sewed = sew.SewedShape();
    const shells = sewed.IsNull() ? [] : this.unique(sewed, this.E().TopAbs_SHELL);
    const open = sew.NbFreeEdges();
    if (shells.length !== 1 || open > 0) throw new Error(`${words}: the sides don't close into a solid (${open} open edge${open === 1 ? "" : "s"}); they may run into each other`);
    let solid = new oc.ShapeFix_Solid().SolidFromShell(oc.TopoDS.Shell(shells[0]));
    if (this.gprops(solid, "volume").Mass() < 0) solid = solid.Reversed();
    const named = new Map<string, SideNames[number]>();
    const faces = this.index(solid, this.E().TopAbs_FACE);
    for (const p of pieces) {
      const f = faces.get(sew.IsModifiedSubShape(p.face) ? sew.ModifiedSubShape(p.face) : sew.IsModified(p.face) ? sew.Modified(p.face) : p.face);
      if (!f) continue;
      const k = `${p.role} ${p.element ?? ""}`;
      const had = named.get(k);
      if (had) had.faces.push(f);
      else named.set(k, { role: p.role, ...(p.element !== undefined ? { element: p.element } : {}), faces: [f] });
    }
    return { solid, named: [...named.values()] };
  }

  // ── bodies with history (Niulang D0031, D0032, D0034) ──────────────────────

  /** A draft's history for `remap`: BRepOffsetAPI_DraftAngle answers a tilted face in Generated, its neighbours in Modified. */
  private drafted(mk: O): O {
    return { IsDeleted: (f: O) => mk.IsDeleted(f), Modified: (f: O) => { const g = mk.Generated(f); return g.Size() ? g : mk.Modified(f); } };
  }

  /** A list OCCT returns (Modified, Generated) as an array, without touching the algorithm's own list. */
  private list(l: O): O[] {
    const out: O[] = [];
    if (!l || l.Size() === 0) return out;
    const c = new this.oc.NCollection_List_TopoDS_Shape();
    c.Assign(l);
    while (c.Size() > 0) {
      out.push(c.First());
      c.RemoveFirst();
    }
    return out;
  }

  /** The body being built has a frame (Niulang 0254), so it may be several solids. */
  private pieces = false;

  /** The one solid of a result, checked as FreeCAD checks a feature's result (FeatureExtrude.cpp `buildExtrusion`). */
  private oneSolid(s: O, names?: () => Names): O {
    const solids = this.unique(s, this.E().TopAbs_SOLID);
    if (solids.length === 0) throw new Error("Resulting shape is not a solid");
    // A frame's bars are solids side by side (Niulang 0254): each must be sound; how many there are isn't asked.
    if (this.pieces && solids.length > 1) {
      if (!new this.oc.BRepCheck_Analyzer(s, true, false, false).IsValid()) throw new Error("Resulting shape is invalid (BRepCheck): try a smaller size or other edges");
      return s;
    }
    // FreeCAD 1.1.4 allows compounds by default (Body.cpp AllowCompound true); a Niulang body is one solid for now (D0034).
    if (solids.length > 1) {
      // Which pieces are loose (Niulang 0240): all but the biggest, by a name on them, their size and place.
      const p = solids.map((x) => { const g = this.gprops(x, "volume"); return { x, v: Math.abs(g.Mass()), c: this.xyz(g.CentreOfMass()) }; });
      const big = p.reduce((a, b) => (b.v > a.v ? b : a));
      const loose = p.filter((x) => x !== big);
      const nm = names?.();
      const label = (x: (typeof p)[number]) => {
        const fs = this.index(x.x, this.E().TopAbs_FACE);
        const n = nm && [...nm].reverse().find(([, v]) => v.faces.some((f) => fs.has(f)))?.[0]; // the newest name: the piece just made
        return `${r3(x.v)} mm³ at ${at3(x.c)}${n ? ` (with ${n})` : ""}`;
      };
      throw new LoosePieces(`Result has multiple solids: ${solids.length} separate pieces, but a body is one solid. Loose: ${loose.slice(0, 3).map(label).join("; ")}${loose.length > 3 ? ` and ${loose.length - 3} more` : ""}.`, loose.map((x) => x.x));
    }
    const solid = this.oc.TopoDS.Solid(solids[0]);
    if (!new this.oc.BRepCheck_Analyzer(solid, true, false, false).IsValid()) throw new Error("Resulting shape is invalid (BRepCheck): try a smaller size or other edges");
    return solid;
  }

  /** Follow every name through one operation's history (Modified, IsDeleted) onto the faces of `result` (D0032). */
  private remap(h: O, names: Map<string, { feature: string; faces: O[] }>, result: O) {
    const faces = this.index(result, this.E().TopAbs_FACE);
    const out = new Map<string, { feature: string; faces: O[] }>();
    // One answer per face: several names often stand on the same face (D0113).
    const seen = this.set();
    const answers: O[][] = [];
    const follow = (f: O): O[] => {
      const i = seen.indexOf(f);
      if (i >= 0) return answers[i]!;
      const got: O[] = [];
      if (!h.IsDeleted(f)) {
        const mods = this.list(h.Modified(f));
        for (const m of mods.length ? mods : [f]) {
          const x = faces.get(m);
          if (x) got.push(x);
        }
      }
      seen.add(f);
      answers.push(got);
      return got;
    };
    for (const [n, v] of names) {
      const next = this.set();
      for (const f of v.faces) for (const x of follow(f)) next.add(x);
      out.set(n, { feature: v.feature, faces: next.list });
    }
    return out;
  }

  /** The edges an edge pick stands for on the current solid (D0032). Unknown or faceless refs: FreeCAD's "Invalid edge link". */
  private edgesOf(pick: EdgePick, names: Map<string, { feature: string; faces: O[] }>, solid: O): { edges: O[]; faceOf: (e: O, flip: boolean) => O } {
    const E = this.E();
    const facesOf = (ref: string) => {
      const n = names.get(ref);
      if (!n || !n.faces.length) throw new Error(`Invalid edge link: ${ref} (no face of the body has that name now)`);
      return n.faces;
    };
    const allFaces = this.unique(solid, E.TopAbs_FACE);
    const edgesOfFace = (f: O) => this.index(f, E.TopAbs_EDGE);
    // Which faces each edge bounds, in the solid's face order (TopExp::MapShapesAndAncestors), built once (D0113).
    let ancestors: { edges: Shapes; faces: O[][] } | undefined;
    const edgeFaces = (e: O): O[] => {
      if (!ancestors) {
        const a = { edges: this.set(), faces: [] as O[][] };
        for (const f of allFaces) for (const x of edgesOfFace(f).list) {
          if (a.edges.add(x)) a.faces.push([]);
          a.faces[a.edges.indexOf(x)]!.push(f);
        }
        ancestors = a;
      }
      const i = ancestors.edges.indexOf(e);
      return i < 0 ? [] : ancestors.faces[i]!;
    };
    if ("between" in pick) {
      const [A, B] = [facesOf(pick.between[0]), facesOf(pick.between[1])];
      const edges = this.set();
      for (const fa of A) for (const e of edgesOfFace(fa).list) {
        if (B.some((fb) => edgesOfFace(fb).has(e))) edges.add(e);
      }
      if (!edges.list.length) throw new Error(`no edge between ${pick.between[0]} and ${pick.between[1]}: their faces don't meet`);
      const faceOf = (e: O, flip: boolean) => (flip ? B : A).find((f) => edgesOfFace(f).has(e));
      return { edges: edges.list, faceOf };
    }
    const A = facesOf(pick.of);
    const edges = this.set();
    // FreeCAD's DressUp::getContinuousEdges keeps edges with exactly two faces (sharp ones); the continuity test isn't matched (D0032).
    for (const fa of A) for (const e of edgesOfFace(fa).list) if (!edges.has(e) && edgeFaces(e).length === 2) edges.add(e);
    const faceOf = (e: O, flip: boolean) => {
      const own = A.find((f) => edgesOfFace(f).has(e));
      return flip ? edgeFaces(e).find((f) => !A.some((a) => a.IsSame(f))) ?? own : own;
    };
    return { edges: edges.list, faceOf };
  }

  /** An edge as a polyline (for drawing a failed feature's edges). */
  private polyline(e: O, n = 16): Vec3[] {
    const c = new this.oc.BRepAdaptor_Curve(this.oc.TopoDS.Edge(e));
    const t0 = c.FirstParameter(), t1 = c.LastParameter();
    const r = (v: number) => +v.toFixed(4);
    return Array.from({ length: n + 1 }, (_, i) => this.xyz(c.Value(t0 + ((t1 - t0) * i) / n)).map(r) as Vec3);
  }

  /** Where several faces of one name stand: one plane or one axis when they agree, else just faces. */
  private geometryOfFaces(fs: O[]): { fingerprints: FaceFingerprint[]; geometry: RefGeometry } {
    const d = fs.map((f) => this.describe(f));
    const fingerprints = d.map((x) => x.fingerprint);
    if (d.length === 1) return { fingerprints, geometry: d[0]!.geometry };
    const big = d.reduce((a, b) => (b.fingerprint.area > a.fingerprint.area ? b : a));
    const g = big.geometry;
    const same = d.every((x) => x.geometry.type === g.type && (g.type === "plane"
      ? (x.geometry as typeof g).normal.every((v, i) => Math.abs(v - g.normal[i]!) < 1e-6) && Math.abs(((x.geometry as typeof g).origin).reduce((s, v, i) => s + (v - g.origin[i]!) * g.normal[i]!, 0)) < 1e-6
      : g.type === "axis" ? Math.abs((x.geometry as typeof g).radius! - g.radius!) < 1e-6 : false));
    return { fingerprints, geometry: same ? g : { type: "faces" } };
  }

  // ── imported STEPs and direct edits (Niulang D0049, batch 12 item 15) ──────

  /** Is this face a plane? Its surface type, from BRepAdaptor_Surface. */
  private surfaceOf(f: O): number {
    return new this.oc.BRepAdaptor_Surface(this.oc.TopoDS.Face(f), true).GetType();
  }

  /**
   * A point inside a face (not on its edges), on its surface: the centre of one triangle of its mesh, taken in
   * the face's (u, v) and put back on the surface, so a curved face's chord error doesn't count.
   */
  private interior(f: O): Vec3 {
    const oc = this.oc;
    const face = oc.TopoDS.Face(f);
    new oc.BRepMesh_IncrementalMesh(face, 0.05, false, 0.2, false);
    const loc = new oc.TopLoc_Location();
    const tr = oc.BRep_Tool.Triangulation(face, loc, 0);
    if (!tr || tr.isNull?.() || tr.NbTriangles() < 1) return this.xyz(this.gprops(f, "area").CentreOfMass());
    // The biggest triangle: its centre is furthest from the edges.
    let best = 1, area = -1;
    const P = (i: number) => this.xyz(tr.Node(i));
    for (let i = 1; i <= tr.NbTriangles(); i++) {
      const T = tr.Triangle(i);
      const [a, b, c] = [P(T.Value(1)), P(T.Value(2)), P(T.Value(3))];
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const s = Math.hypot(u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!);
      if (s > area) { area = s; best = i; }
    }
    const T = tr.Triangle(best);
    const ids = [T.Value(1), T.Value(2), T.Value(3)];
    if (tr.HasUVNodes()) {
      const uv = ids.map((i: number) => tr.UVNode(i));
      const u = (uv[0].X() + uv[1].X() + uv[2].X()) / 3, v = (uv[0].Y() + uv[1].Y() + uv[2].Y()) / 3;
      const p = new oc.BRepAdaptor_Surface(face, true).Value(u, v); // BRepAdaptor_Surface applies the face's location
      return this.xyz(p);
    }
    const trsf = loc.Transformation();
    const pts = ids.map((i: number) => this.xyz(tr.Node(i).Transformed(trsf)));
    return [0, 1, 2].map((k) => (pts[0]![k]! + pts[1]![k]! + pts[2]![k]!) / 3) as Vec3;
  }

  /** How far a point is from a shape (BRepExtrema_DistShapeShape between a vertex and it). */
  private distance(p: Vec3, s: O): number {
    const v = new this.oc.BRepBuilderAPI_MakeVertex(this.pnt(p)).Vertex();
    const d = new this.oc.BRepExtrema_DistShapeShape(v, s);
    return d.IsDone() ? d.Value() : Infinity;
  }

  /**
   * ShapeUpgrade_UnifySameDomain (OCCT 8.0, ShapeUpgrade_UnifySameDomain.hxx: faces on one surface merged, then
   * edges on one curve), as FreeCAD's Refine does (Part TopoShape::removeSplitter). It has a BRepTools_History,
   * but this build can't hand it out, so names follow by where faces are: a face that was merged lies inside
   * exactly one face of the result on the same kind of surface, so an inner point of it is on that face.
   */
  private unify(s: O, names: Names): { shape: O; names: Names } {
    const oc = this.oc;
    const u = new oc.ShapeUpgrade_UnifySameDomain(s, true, true, false);
    u.Build();
    const out = u.Shape();
    const index = this.index(out, this.E().TopAbs_FACE);
    const faces = index.list;
    const seen = this.set();
    const went: (O | undefined)[] = [];
    const where = (f: O): O | undefined => {
      const i = seen.indexOf(f);
      if (i >= 0) return went[i];
      let to = index.get(f);
      if (!to) {
        const p = this.interior(f), t = this.surfaceOf(f);
        let best = 1e-4;
        for (const g of faces) {
          if (this.surfaceOf(g) !== t) continue;
          const d = this.distance(p, g);
          if (d < best) { best = d; to = g; }
        }
      }
      seen.add(f);
      went.push(to);
      return to;
    };
    const next: Names = new Map();
    for (const [n, v] of names) {
      const fs = this.set();
      for (const f of v.faces) { const g = where(f); if (g) fs.add(g); }
      next.set(n, { feature: v.feature, faces: fs.list });
    }
    return { shape: out, names: next };
  }

  /** A boolean, with every name followed through its history (BRepAlgoAPI_BooleanOperation's Modified/IsDeleted). */
  private boolean(kind: "fuse" | "cut", a: O, b: O, names: Names, words: string): { shape: O; names: Names } {
    const oc = this.oc;
    const op = kind === "fuse" ? new oc.BRepAlgoAPI_Fuse(a, b, this.range()) : new oc.BRepAlgoAPI_Cut(a, b, this.range());
    if (!op.IsDone()) throw new Error(words);
    const s = op.Shape();
    return { shape: s, names: this.remap(op, names, s) };
  }

  /** Find faces by fingerprint (D0009's matcher, @niulang/core matchFaces) for refs that have no face yet. */
  private seedNames(names: Names, seed: Record<string, FaceFingerprint[]> | undefined, solid: O, owner: string) {
    if (!seed) return;
    const faces = this.unique(solid, this.E().TopAbs_FACE);
    let fits: FaceFit[] | undefined;
    for (const [ref, fps] of Object.entries(seed)) {
      if (names.get(ref)?.faces.length) continue;
      fits ??= faces.map((f, index) => ({ ...this.describe(f).fingerprint, index, bbox: [[0, 0, 0], [0, 0, 0]] as [Vec3, Vec3] }));
      const m = matchFaces(fps, fits);
      if (m) names.set(ref, { feature: owner, faces: m.map((x) => faces[x.index]) });
    }
  }

  /**
   * A STEP as one solid: STEPControl_Reader (OCCT 8.0 STEPControl_Reader.hxx: ReadFile, TransferRoots,
   * OneShape), every solid in it fused (a STEP of several touching or overlapping solids, like the ECC83
   * enclosure's base, is one part), then unified so coplanar pieces are one face. Not read: surfaces with no
   * solid (an open shell), assemblies' placements beyond what OneShape applies.
   */
  private importStep(text: string): O {
    const oc = this.oc;
    const path = `/import-${this.next++}.step`;
    oc.FS.writeFile(path, text);
    try {
      const rd = new oc.STEPControl_Reader();
      if (rd.ReadFile(path) !== oc.IFSelect_ReturnStatus.IFSelect_RetDone) throw new Error("the imported STEP couldn't be read (is it a STEP file?)");
      rd.TransferRoots(this.range());
      const all = rd.OneShape();
      const solids = this.unique(all, this.E().TopAbs_SOLID);
      if (!solids.length) throw new Error(`the imported STEP has no solid (${this.unique(all, this.E().TopAbs_FACE).length} faces, no closed volume); direct editing needs a solid`);
      let cur = solids[0];
      for (const s of solids.slice(1)) {
        const f = new oc.BRepAlgoAPI_Fuse(cur, s, this.range());
        if (!f.IsDone()) throw new Error("the imported STEP's solids couldn't be fused into one");
        cur = f.Shape();
      }
      return this.oneSolid(this.unify(cur, new Map()).shape);
    } finally {
      oc.FS.unlink(path);
    }
  }

  /**
   * The solid the picked faces bound, closed by a flat cap over each hole they'd leave (D0049 §2): the edges
   * the picked faces don't share (an edge met twice in one face is its seam), chained into loops, each loop a
   * planar face (BRepBuilderAPI_MakeFace OnlyPlane), then everything sewn (BRepBuilderAPI_Sewing) and made a
   * solid (ShapeFix_Solid::SolidFromShell, which orients it). Then whether it is material (a boss, a standoff)
   * or empty (a hole, a slot): how much of it the body holds (BRepAlgoAPI_Common).
   * OCCT's own way, BRepAlgoAPI_Defeaturing (as FreeCAD's Part Defeaturing, TopoShape::defeaturing), isn't in
   * this build; this one only heals holes whose edges each lie in a plane, which is what step 1 needs.
   */
  private toolOf(body: O, picked: O[], what: string): { tool: O; empty: boolean; faceIn: (f: O) => O | undefined } {
    const oc = this.oc;
    const E = this.E();
    const count: { e: O; n: number }[] = [];
    for (const f of picked) for (const ex = new oc.TopExp_Explorer(f, E.TopAbs_EDGE, E.TopAbs_SHAPE); ex.More(); ex.Next()) {
      const c = ex.Current();
      const k = count.find((x) => x.e.IsSame(c));
      if (k) k.n++; else count.push({ e: c, n: 1 });
    }
    const open = count.filter((x) => x.n === 1).map((x) => x.e);
    if (!open.length) throw new Error(`${what} close on themselves (no edge to heal across); delete the whole body instead`);
    // Loops: edges that share a vertex belong together.
    const verts = (e: O) => this.unique(e, E.TopAbs_VERTEX);
    const loops: O[][] = [];
    const left = [...open];
    while (left.length) {
      const loop = [left.shift()!];
      let grew = true;
      while (grew) {
        grew = false;
        for (let i = 0; i < left.length; i++) {
          const vs = verts(left[i]);
          if (loop.some((e) => verts(e).some((v: O) => vs.some((w: O) => w.IsSame(v))))) { loop.push(left.splice(i, 1)[0]); grew = true; i--; }
        }
      }
      loops.push(loop);
    }
    const sew = new oc.BRepBuilderAPI_Sewing(1e-6, true, true, true, false);
    for (const f of picked) sew.Add(f);
    for (const loop of loops) {
      const mw = new oc.BRepBuilderAPI_MakeWire();
      const todo = [...loop];
      mw.Add(oc.TopoDS.Edge(todo.shift()));
      for (let guard = 0; todo.length && guard < 1000; guard++) {
        const have = this.unique(mw.Wire(), E.TopAbs_VERTEX).map((v: O) => this.xyz(oc.BRep_Tool.Pnt(oc.TopoDS.Vertex(v))));
        const i = todo.findIndex((e) => verts(e).some((v: O) => { const p = this.xyz(oc.BRep_Tool.Pnt(oc.TopoDS.Vertex(v))); return have.some((q: Vec3) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 1e-5); }));
        if (i < 0) break;
        mw.Add(oc.TopoDS.Edge(todo.splice(i, 1)[0]));
      }
      if (todo.length || !mw.IsDone()) throw new Error(`the edges around ${what} don't make closed loops, so the hole can't be healed`);
      const mf = new oc.BRepBuilderAPI_MakeFace(mw.Wire(), true);
      if (!mf.IsDone()) throw new Error(`the hole ${what} would leave isn't flat (a loop of its edges isn't in one plane); healing that needs OCCT's defeaturing, which isn't in this engine yet (D0049)`);
      sew.Add(mf.Face());
    }
    sew.Perform(this.range());
    const shells = this.unique(sew.SewedShape(), E.TopAbs_SHELL);
    if (shells.length !== 1 || sew.NbFreeEdges() > 0) throw new Error(`${what} and the caps over their edges don't close into one solid (${sew.NbFreeEdges()} edges left open)`);
    let tool = new oc.ShapeFix_Solid().SolidFromShell(oc.TopoDS.Shell(shells[0]));
    const v = this.gprops(tool, "volume").Mass();
    if (v < 0) tool = tool.Reversed();
    const size = Math.abs(v);
    if (size < 1e-9) throw new Error(`${what} bound no volume`);
    const held = this.gprops(new oc.BRepAlgoAPI_Common(body, tool, this.range()).Shape(), "volume").Mass() / size;
    if (held > 0.01 && held < 0.99) throw new Error(`${what} bound a volume that is partly material and partly empty (${Math.round(held * 100)}% material); pick the faces of one boss, hole or slot`);
    const toolFaces = this.unique(tool, E.TopAbs_FACE);
    const faceIn = (f: O) => {
      const m = sew.IsModified(f) ? sew.Modified(f) : f;
      return toolFaces.find((x) => x.IsSame(m));
    };
    return { tool, empty: held <= 0.01, faceIn };
  }

  /** The faces refs stand for now (FreeCAD's words for a link that has none, as edgesOf). */
  private facesOfRefs(refs: string[], names: Names): O[] {
    const out: O[] = [];
    for (const ref of refs) {
      const n = names.get(ref);
      if (!n || !n.faces.length) throw new Error(`Invalid face link: ${ref} (no face of the body has that name now)`);
      for (const f of n.faces) if (!out.some((x) => x.IsSame(f))) out.push(f);
    }
    return out;
  }

  /** Every name with the picked faces taken out of it (they're about to go); which refs lost their last face. */
  private without(names: Names, picked: O[]): { names: Names; gone: string[] } {
    const out: Names = new Map();
    const gone: string[] = [];
    for (const [n, v] of names) {
      const faces = v.faces.filter((f) => !picked.some((p) => p.IsSame(f)));
      if (!faces.length && v.faces.length) gone.push(n);
      out.set(n, { feature: v.feature, faces });
    }
    return { names: out, gone };
  }

  /**
   * Push/pull one flat face (D0049 §1): the prism of the face along its outward normal (BRepPrimAPI_MakePrism),
   * fused when it goes out, cut when it goes in, then unified so the sides that line up with the body's are one
   * face again. The face's names go to the prism's far cap (LastShape), which is where the face is now.
   * Like SolidWorks' and Fusion's push/pull on a planar face; FreeCAD has no direct equivalent (it would be a
   * Pad or Pocket of the face, PartDesign FeatureExtrude with a face as its profile, which is what this is).
   */
  private pushPull(cur: O, names: Names, face: O, refs: string[], distance: number): { shape: O; names: Names } {
    const oc = this.oc;
    if (this.surfaceOf(face) !== oc.GeomAbs_SurfaceType.GeomAbs_Plane) throw new Error("push/pull works on flat faces for now; for a cylinder or another curved face, use move");
    const n = this.describe(face).fingerprint.normal!;
    const prism = new oc.BRepPrimAPI_MakePrism(oc.TopoDS.Face(face), new oc.gp_Vec(n[0] * distance, n[1] * distance, n[2] * distance), false, true);
    prism.Build(this.range());
    if (!prism.IsDone()) throw new Error("push/pull: the face couldn't be extruded");
    let solid = prism.Shape();
    if (this.gprops(solid, "volume").Mass() < 0) solid = solid.Reversed();
    const cap = this.unique(solid, this.E().TopAbs_FACE).find((x) => x.IsSame(prism.LastShape()));
    const base = this.without(names, [face]).names;
    const own: Names = new Map(base);
    // Refs on the face (even split ones) follow it to the cap, keeping their other faces.
    for (const r of refs) own.set(r, { feature: names.get(r)!.feature, faces: [...base.get(r)!.faces, cap] });
    const b = this.boolean(distance > 0 ? "fuse" : "cut", cur, solid, own, distance > 0 ? "push/pull: fusing the extruded face failed" : "push/pull: cutting the face in failed");
    return this.unify(b.shape, b.names);
  }

  /** One direct edit on the solid before it (D0049); returns the new solid, its names, and refs it removed. */
  private direct(st: Extract<BuildStep, { op: "direct" }>, cur: O, names: Names, owner: string): { shape: O; names: Names; removed: string[]; moved?: O } {
    const oc = this.oc;
    const p = checkDirect(st.kind, st.params);
    this.seedNames(names, p.seed, cur, owner);
    if (isBodyOp(p.op)) {
      if (st.faces.length) throw new Error(`${p.op} takes the whole body, not faces (to move some faces, use ${p.op === "rotate-body" ? "rotate" : "move"})`);
      const tr = this.bodyMove(p, names, cur);
      const m = this.movedWith(cur, tr);
      return { shape: this.oneSolid(m.shape), names: this.movedNames(names, m.to), removed: [], moved: tr };
    }
    const picked = this.facesOfRefs(st.faces, names);
    const refsOn = [...names].filter(([, v]) => v.faces.some((f) => picked.some((x) => x.IsSame(f)))).map(([r]) => r);
    const what = st.faces.length === 1 ? `the faces of ${st.faces[0]}` : `the faces of ${st.faces.join(", ")}`;
    const flat = picked.length === 1 && this.surfaceOf(picked[0]) === oc.GeomAbs_SurfaceType.GeomAbs_Plane;
    if (p.op === "push-pull") {
      if (picked.length !== 1) throw new Error(`push/pull moves one flat face; ${st.faces.join(", ")} ${st.faces.length === 1 ? "is" : "are"} ${picked.length} faces (use move for several)`);
      return { ...this.pushPull(cur, names, picked[0], refsOn, p.distance!), removed: [] };
    }
    if (p.op === "move" && flat) {
      // One flat face moved along its normal is a push/pull (the mockup's "Move faces" and "Push/pull" agree).
      const n = this.describe(picked[0]).fingerprint.normal!;
      const b = p.by!;
      const along = b[0] * n[0]! + b[1] * n[1]! + b[2] * n[2]!;
      const off = Math.hypot(b[0] - along * n[0]!, b[1] - along * n[1]!, b[2] - along * n[2]!);
      if (off > 1e-6) throw new Error("one flat face can only move along its normal (that's a push/pull); to slide a feature sideways, pick all its faces (a boss's side and top, a hole's wall)");
      return { ...this.pushPull(cur, names, picked[0], refsOn, along), removed: [] };
    }
    if (p.op === "rotate" && flat) throw new Error("tilting one flat face is a draft, which isn't a direct edit yet; to turn a feature, pick all its faces");
    const t = this.toolOf(cur, picked, what);
    const rest = this.without(names, picked);
    // Heal: fill a hole (fuse its volume back) or take a boss away (cut it off).
    const healed = this.boolean(t.empty ? "fuse" : "cut", cur, t.tool, rest.names, `healing where ${what} were failed`);
    let u = this.unify(healed.shape, healed.names);
    if (p.op === "delete-faces") return { shape: this.oneSolid(u.shape), names: u.names, removed: rest.gone };
    // Move or rotate: the healed body, and the feature's solid put back where it goes (BRepBuilderAPI_Transform).
    const tr = new oc.gp_Trsf();
    if (p.op === "move") tr.SetTranslation(new oc.gp_Vec(p.by![0], p.by![1], p.by![2]));
    else tr.SetRotation(new oc.gp_Ax1(this.pnt(p.axis!.origin), this.dir(p.axis!.dir)), (p.angle! * Math.PI) / 180);
    const mt = new oc.BRepBuilderAPI_Transform(t.tool, tr, true, false);
    const moved = mt.Shape();
    const movedFaces = this.unique(moved, this.E().TopAbs_FACE);
    const all: Names = new Map(u.names);
    for (const r of refsOn) {
      const fs = names.get(r)!.faces.filter((f) => picked.some((x) => x.IsSame(f))).map((f) => t.faceIn(f)).filter(Boolean).map((f) => movedFaces.find((x) => x.IsSame(mt.ModifiedShape(f)))).filter(Boolean);
      all.set(r, { feature: names.get(r)!.feature, faces: [...(u.names.get(r)?.faces ?? []), ...fs] });
    }
    const placed = this.boolean(t.empty ? "cut" : "fuse", u.shape, moved, all, `putting ${what} back ${p.op === "move" ? "moved" : "turned"} failed`);
    u = this.unify(placed.shape, placed.names);
    return { shape: this.oneSolid(u.shape), names: u.names, removed: [] };
  }

  /**
   * Build a body's features in order (Niulang D0031, D0034). FreeCAD 1.1.4 behaviour followed:
   *  - pad: the prism fused with the shape before (FeatureExtrude.cpp `buildExtrusion`, `makeElementBoolean`
   *    with Fuse); "Fusion with base feature failed" when the boolean fails;
   *  - pocket: the prism the other way (FeaturePocket.cpp), cut from the shape before; through all is
   *    2.02 × the diagonal of the box around the shape before and the profile (FeatureSketchBased.cpp
   *    `ProfileBased::getThroughAllLength`); with nothing before, the prism itself, as FreeCAD stores it;
   *  - fillet (FeatureFillet.cpp `Fillet::execute`) and chamfer (FeatureChamfer.cpp `Chamfer::execute`,
   *    Part's TopoShapeExpansion.cpp `makeElementChamfer`) with their checks and words;
   *  - a failure keeps the shape before it; the features after it wait (PLAN §5.9; FreeCAD shows them in
   *    error too). Suppressed features pass the shape through (Feature.cpp `Feature::recompute`).
   *  - imported (D0049): the STEP's solids fused and unified; its refs found again by geometry;
   *  - direct (D0049): push/pull, move, rotate, delete faces and heal, each unified after (as FreeCAD's Refine).
   * Not matched: Refine after pads and pockets (FreeCAD's default refines coplanar faces after booleans; Niulang
   * doesn't yet there), a taper on an up-to type, Up to last, Offset, AllowCompound.
   */
  /**
   * One edge pick on a solid, projected into a sketch plane (Niulang D0095; FreeCAD 1.1.4 SketchObject.cpp
   * `rebuildExternalGeometry`, `processEdge`): the pick's edges (as fillets take them, `edgesOf`), each as a line
   * or circle in 3D (BRepAdaptor_Curve), projected by `projectEdge`; edges that project to the same place count
   * once (a hole's top and bottom circles). A pick that still gives several is refused: one edge per element.
   */
  private projectPick(pick: EdgePick, names: Names, solid: O | undefined, plane: SketchPlane): ExternalGeometry {
    const oc = this.oc;
    if (!solid) throw new Error("there is no body yet to take an edge from");
    const { edges } = this.edgesOf(pick, names, solid);
    const out: ExternalGeometry[] = [];
    for (const e of edges) {
      const c = new oc.BRepAdaptor_Curve(oc.TopoDS.Edge(e));
      const t0 = c.FirstParameter(), t1 = c.LastParameter();
      const ty = c.GetType();
      let g: Edge3D;
      if (ty === oc.GeomAbs_CurveType.GeomAbs_Line) g = { type: "line", from: this.xyz(c.Value(t0)), to: this.xyz(c.Value(t1)) };
      else if (ty === oc.GeomAbs_CurveType.GeomAbs_Circle) {
        const circ = c.Circle();
        const ax = circ.Axis().Direction();
        const full = Math.abs(t1 - t0 - 2 * Math.PI) < 1e-9;
        g = { type: "circle", center: this.xyz(circ.Location()), normal: [ax.X(), ax.Y(), ax.Z()], radius: circ.Radius(), ...(full ? {} : { from: this.xyz(c.Value(t0)), to: this.xyz(c.Value(t1)) }) };
      } else throw new Error("that edge is a curve Niulang doesn't project yet (lines and circles only)");
      const p = projectEdge(g, plane);
      if (!out.some((q) => JSON.stringify(q) === JSON.stringify(p))) out.push(p);
    }
    if (out.length !== 1) throw new Error(`that pick is ${out.length} edges in this sketch; use one edge (between two faces)`);
    return out[0]!;
  }

  /** A sketch's body edges projected again on the body so far, then the sketch solved (D0095). */
  private withBodyEdges(sk: Sketch, names: Names, cur: O | undefined): { sketch: Sketch; changed: boolean } {
    if (!sk.external.some((x) => x.source.kind === "edge")) return { sketch: sk, changed: false };
    let changed = false;
    const external = sk.external.map((x): ExternalElement => {
      if (x.source.kind !== "edge") return x;
      let next: ExternalElement;
      try {
        next = { ...this.projectPick(x.source.edge, names, cur, sk.plane), id: x.id, source: x.source } as ExternalElement;
      } catch (e) {
        next = { ...x, missing: `${sourceWords(x.source)}: ${(e as Error).message}` };
      }
      if (JSON.stringify(next) !== JSON.stringify(x)) changed = true;
      return next;
    });
    if (!changed) return { sketch: sk, changed };
    const r = solveSketch({ ...sk, external });
    if (r.report.status === "over" || r.report.status === "failed") throw new Error(`the sketch doesn't solve with the body's edges where they are now: ${r.report.text}`);
    return { sketch: r.sketch, changed };
  }

  build(params: EngineMethods["build"]["params"]): BuildResult {
    const oc = this.oc;
    const E = this.E();
    let cur: O | undefined;
    this.pieces = params.steps.some((s) => s.op === "frame" && !s.skip);
    let names = new Map<string, { feature: string; faces: O[] }>();
    const steps: StepResult[] = [];
    let failed: string | undefined;
    let failedEdges: BuildResult["failedEdges"];
    let importedBy: string | undefined; // the imported feature owns refs found on it by geometry (D0049)
    let sheets: Sheets = new Map(); // open surfaces (Niulang D0179)
    const removed: { ref: string; feature: string; owner: string }[] = [];
    const vol = (s: O | undefined) => (s ? this.gprops(s, "volume").Mass() : 0);
    const r9 = (n: number) => +n.toFixed(9);
    // Body edges in sketches (Niulang D0095): re-solved sketches, and the `project` edges taken off the body
    // just before the feature `project.before` (or off the result).
    const sketchesOut: { feature: string; sketch: Sketch }[] = [];
    let projected: BuildResult["projected"];
    const project = (at: O | undefined, nm: Names) => {
      const p = params.project;
      if (!p || projected) return;
      projected = p.edges.map((edge) => {
        try { return { geometry: this.projectPick(edge, nm, at, p.plane) }; } catch (e) { return { error: (e as Error).message }; }
      });
    };
    // Timings (Niulang D0113): per feature, split into stages; `t(stage, f)` runs f and adds its time.
    const t0 = performance.now();
    const timings: BuildTimings = { total: 0, features: [], names: 0, props: 0 };
    let curVolume: number | undefined; // the volume of `cur`, once measured
    // The longest start of these steps an earlier build already made (D0113): built from there on.
    const keys = prefixKeys(params.steps);
    let from = 0;
    // With `project`, the body is needed as it is just before `project.before`: start no later than that step.
    const projectAt = params.project?.before !== undefined ? params.steps.findIndex((s) => s.id === params.project!.before) : -1;
    // A pattern needs its features' own solids (D0146), kept only while building: start no later than the first.
    const patterned = new Set(params.steps.flatMap((s) => (s.op === "pattern" ? s.features : [])));
    const patternAt = params.steps.findIndex((s) => patterned.has(s.id));
    // The added (pad, revolve, loft) or removed (pocket, groove, subtractive loft) solid of each feature built here.
    const tools = new Map<string, { solid: O; cut: boolean; named?: { ref: string; faces: O[] }[] }>();
    for (let i = keys.length - 1; i >= 0; i--) {
      if (projectAt >= 0 && i + 1 > projectAt) continue;
      if (patternAt >= 0 && i + 1 > patternAt) continue;
      const c = this.recall(keys[i]!);
      if (!c) continue;
      ({ cur, failed, failedEdges, importedBy, curVolume } = c);
      names = new Map(c.names);
      sheets = new Map(c.sheets);
      steps.push(...c.steps);
      removed.push(...c.removed);
      sketchesOut.push(...c.sketchesOut);
      timings.features.push(...c.steps.map((x) => ({ feature: x.feature, ms: 0, cached: true })));
      from = i + 1;
      break;
    }
    let stages: Record<string, number> = {};
    const t = <T>(stage: string, f: () => T): T => {
      const a = performance.now();
      try {
        return f();
      } finally {
        stages[stage] = (stages[stage] ?? 0) + performance.now() - a;
      }
    };
    const nSteps = params.steps.length;
    const stepTitle = (st: { id: string; title?: unknown }) => (typeof st.title === "string" && st.title ? st.title : st.id);
    for (let i = from; i < params.steps.length; i++) {
      const st = params.steps[i]!;
      this.progress?.(`building ${stepTitle(st)} (feature ${i + 1} of ${nSteps})`, i / nSteps);
      if (params.project?.before === st.id) project(cur, names);
      try {
        if (st.skip) { steps.push({ feature: st.id, status: st.skip }); continue; }
        if (failed) { steps.push({ feature: st.id, status: "waiting", error: `not built: waits for ${failed}, which failed` }); continue; }
        const f0 = performance.now();
        stages = {};
        const before = curVolume ??= t("measure", () => vol(cur)); // the step before measured it (D0113)
        try {
          let next: O;
          let nextNames: Map<string, { feature: string; faces: O[] }>;
          if (st.op === "pad" || st.op === "pocket") {
            // Body edges in the sketch (D0095): projected on the body so far, the sketch solved again.
            const ext = this.withBodyEdges(parseSketch(st.sketch), names, cur);
            const sk = ext.sketch;
            if (ext.changed) sketchesOut.push({ feature: st.id, sketch: sk });
            const sign = st.op === "pad" ? 1 : -1;
            let length = st.length;
            let length2 = st.length2;
            if (st.op === "pocket" && st.type === "through-all") {
              if (!cur) throw new Error("Base feature's shape is not defined");
              // ProfileBased::getThroughAllLength: one box around the base and the profile face, no gap, 2.02 × its diagonal.
              const probe = t("op", () => this.prism(sk, { length: 1 }, -1, 1, "x"));
              const box = new oc.Bnd_Box();
              oc.BRepBndLib.Add(cur, box, false);
              oc.BRepBndLib.Add(probe.face, box, false);
              box.SetGap(0);
              length = 2.02 * Math.sqrt(box.SquareExtent());
              if (st.sideType === "two-sides") length2 = length;
              if (st.taper || st.taper2) {
                // Tapered, only as far as the body goes: over twice its diagonal the sides would meet long before the end (batch 43 rn2).
                const own = new oc.Bnd_Box();
                oc.BRepBndLib.Add(cur, own, false);
                own.SetGap(0);
                const pl = planeFrame(sk.plane), [a, b] = [this.xyz(own.CornerMin()), this.xyz(own.CornerMax())];
                const at = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [0, 1, 2].reduce((s, k) => s + ((i >> k & 1 ? b : a)[k]! - pl.origin[k]!) * pl.n[k]!, 0));
                const [down, up] = [Math.max(0, -Math.min(...at)), Math.max(0, ...at)];
                const [one, two] = st.reversed ? [up, down] : [down, up], far = (x: number) => (x > 1e-6 ? 1.001 * x : x);
                if (st.sideType === "two-sides") [length, length2] = [far(one), far(two)];
                else if (st.sideType === "symmetric") length = 2 * far(Math.max(one, two));
                else if (one > 1e-6) length = far(one);
              }
            }
            const zero = st.op === "pocket" ? "Cannot create a pocket with a total length of zero." : undefined;
            const pr = t("op", () => st.onto !== undefined ? this.wrapped(sk, st, sign, names, cur) : st.type === "to-next" || st.type === "up-to-face" ? this.padUpTo(sk, st, sign, cur, names) : this.padSolid(sk, { ...st, length, ...(length2 !== undefined ? { length2 } : {}) }, sign, zero));
            tools.set(st.id, { solid: pr.solid, cut: st.op === "pocket", named: pr.named.map((n) => ({ ref: featureRef(st.id, n.role, n.element), faces: n.faces })) });
            const own = new Map<string, { feature: string; faces: O[] }>();
            for (const n of pr.named) own.set(featureRef(st.id, n.role, n.element), { feature: st.id, faces: n.faces });
            if (!cur) {
              next = t("check", () => this.oneSolid(pr.solid));
              nextNames = t("names", () => this.remap({ IsDeleted: () => false, Modified: () => null }, own, next));
            } else {
              const base = cur;
              const op = t("op", () => st.op === "pad" ? new oc.BRepAlgoAPI_Fuse(base, pr.solid, this.range()) : new oc.BRepAlgoAPI_Cut(base, pr.solid, this.range()));
              if (!op.IsDone()) throw new Error(st.op === "pad" ? "Fusion with base feature failed" : "Cut out of base feature failed");
              next = t("check", () => this.oneSolid(op.Shape(), () => this.remap(op, new Map([...names, ...own]), op.Shape())));
              nextNames = t("names", () => this.remap(op, new Map([...names, ...own]), next));
              // Laid on a curved face it must change the body: OCCT can drop a tool that only touches one (Niulang 0241).
              if (st.onto !== undefined && Math.abs(vol(next) - before) < 1e-6 * Math.abs(this.gprops(pr.solid, "volume").Mass())) throw new Error(`the ${st.op} on ${st.onto} didn't change the body: the engine couldn't join it there; make it a little longer or move it a little`);
            }
          } else if (st.op === "revolve" || st.op === "groove") {
            const rv = t("op", () => this.revolve(parseSketch(st.sketch), { ...st, axis: this.axisOf(st, names, cur) }));
            tools.set(st.id, { solid: rv.solid, cut: st.op === "groove", named: rv.named.map((n) => ({ ref: featureRef(st.id, n.role, n.element), faces: n.faces })) });
            const own = new Map<string, { feature: string; faces: O[] }>();
            for (const n of rv.named) own.set(featureRef(st.id, n.role, n.element), { feature: st.id, faces: n.faces });
            if (!cur) {
              if (st.op === "groove") throw new Error("Base feature's shape is not defined");
              next = t("check", () => this.oneSolid(rv.solid));
              nextNames = t("names", () => this.remap({ IsDeleted: () => false, Modified: () => null }, own, next));
            } else {
              const base = cur;
              const op = t("op", () => st.op === "revolve" ? new oc.BRepAlgoAPI_Fuse(base, rv.solid, this.range()) : new oc.BRepAlgoAPI_Cut(base, rv.solid, this.range()));
              if (!op.IsDone()) throw new Error(st.op === "revolve" ? "Fusion with base feature failed" : "Cut out of base feature failed");
              next = t("check", () => this.oneSolid(op.Shape(), () => this.remap(op, new Map([...names, ...own]), op.Shape())));
              nextNames = t("names", () => this.remap(op, new Map([...names, ...own]), next));
            }
          } else if (st.op === "loft") {
            const lf = t("op", () => this.loft(st.sections.map((x) => parseSketch(x)), { ...st, guides: st.guides?.map((x) => parseSketch(x)) }));
            tools.set(st.id, { solid: lf.solid, cut: !!st.subtractive, named: lf.named.map((n) => ({ ref: featureRef(st.id, n.role, n.element), faces: n.faces })) });
            const own = new Map<string, { feature: string; faces: O[] }>();
            for (const n of lf.named) own.set(featureRef(st.id, n.role, n.element), { feature: st.id, faces: n.faces });
            if (!cur) {
              if (st.subtractive) throw new Error("Base feature's shape is not defined");
              next = t("check", () => this.oneSolid(lf.solid));
              nextNames = t("names", () => this.remap({ IsDeleted: () => false, Modified: () => null }, own, next));
            } else {
              const base = cur;
              const op = t("op", () => !st.subtractive ? new oc.BRepAlgoAPI_Fuse(base, lf.solid, this.range()) : new oc.BRepAlgoAPI_Cut(base, lf.solid, this.range()));
              if (!op.IsDone()) throw new Error(!st.subtractive ? "Fusion with base feature failed" : "Cut out of base feature failed");
              next = t("check", () => this.oneSolid(op.Shape(), () => this.remap(op, new Map([...names, ...own]), op.Shape())));
              nextNames = t("names", () => this.remap(op, new Map([...names, ...own]), next));
            }
          } else if (st.op === "hole") {
            // Niulang D0150, after FreeCAD 1.1.4 FeatureHole.cpp `Hole::execute`: per point, a cylinder of the hole's
            // diameter (through all: 2.02 × the body's box diagonal, as a pocket's through-all) with a counterbore
            // cylinder or a countersink cone at the top, all cut from the body at once. (The constructors with an angle:
            // with three or four numbers the binding can't tell `Axes, R, H` from `R, H, Angle`.)
            if (!cur) throw new Error("Base feature's shape is not defined");
            const base = cur;
            const box = new oc.Bnd_Box();
            oc.BRepBndLib.Add(base, box, false);
            const through = 2.02 * Math.sqrt(box.SquareExtent());
            const depth = st.depth ?? through;
            if (!(st.diameter > 0)) throw new Error("Hole diameter too small");
            let tool: O | undefined;
            const add = (s: O) => (tool = tool ? new oc.BRepAlgoAPI_Fuse(tool, s, this.range()).Shape() : s);
            for (const p of st.at) {
              const ax = new oc.gp_Ax2(this.pnt(p), this.dir(st.dir));
              add(new oc.BRepPrimAPI_MakeCylinder(ax, st.diameter / 2, depth, 2 * Math.PI).Shape());
              if (st.counterbore) add(new oc.BRepPrimAPI_MakeCylinder(ax, st.counterbore.diameter / 2, st.counterbore.depth, 2 * Math.PI).Shape());
              if (st.countersink) {
                const r = st.countersink.diameter / 2, h = (r - st.diameter / 2) / Math.tan(((st.countersink.angle ?? 90) * Math.PI) / 360);
                // This OCCT build has no BRepPrimAPI_MakeCone: the cone is a right trapezoid (axis, top radius, hole
                // radius at depth h) turned a full turn about the hole's axis.
                if (h > 0) {
                  const d = st.dir, a0: Vec3 = Math.abs(d[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
                  const dot = a0[0] * d[0] + a0[1] * d[1] + a0[2] * d[2];
                  const u0 = a0.map((x, i) => x - dot * d[i]!) as Vec3, ul = Math.hypot(...u0), u = u0.map((x) => x / ul) as Vec3;
                  const at = (rad: number, z: number): Vec3 => [0, 1, 2].map((i) => p[i]! + u[i]! * rad + d[i]! * z) as Vec3;
                  const pts = [at(0, 0), at(r, 0), at(st.diameter / 2, h), at(0, h)];
                  const mw = new oc.BRepBuilderAPI_MakeWire();
                  for (let i = 0; i < 4; i++) mw.Add(new oc.BRepBuilderAPI_MakeEdge(this.pnt(pts[i]!), this.pnt(pts[(i + 1) % 4]!)).Edge());
                  const n: Vec3 = [u[1] * d[2] - u[2] * d[1], u[2] * d[0] - u[0] * d[2], u[0] * d[1] - u[1] * d[0]];
                  const face = new oc.BRepBuilderAPI_MakeFace(new oc.gp_Pln(new oc.gp_Ax3(this.pnt(p), this.dir(n), this.dir(u))), mw.Wire(), true).Face();
                  add(new oc.BRepPrimAPI_MakeRevol(face, new oc.gp_Ax1(this.pnt(p), this.dir(d)), 2 * Math.PI, true).Shape());
                }
              }
            }
            // Each hole's wall named (D0150, later the same night): `ref-<hole>-<k>-wall` (k from 1, the sketch's point order)
            // and `-cbore` for its counterbore, found on the tool as the cylinders of that radius about that point's axis.
            const holeNames: { ref: string; faces: O[] }[] = [];
            const dirv = st.dir;
            for (const f of this.unique(tool, this.E().TopAbs_FACE)) {
              const g = this.describe(f).geometry;
              if (g.type !== "axis") continue;
              const k = st.at.findIndex((p) => {
                const d = [0, 1, 2].map((i) => g.origin[i]! - p[i]!);
                const along = d[0]! * dirv[0] + d[1]! * dirv[1] + d[2]! * dirv[2];
                return Math.hypot(...d.map((x, i) => x - along * dirv[i]!)) < 1e-6;
              });
              if (k < 0) continue;
              const rad = g.radius ?? -1;
              const kind = Math.abs(rad - st.diameter / 2) < 1e-6 ? "wall" : st.counterbore && Math.abs(rad - st.counterbore.diameter / 2) < 1e-6 ? "cbore" : undefined;
              if (!kind) continue;
              const ref = `ref-${st.id}-${k + 1}-${kind}`;
              const had = holeNames.find((x) => x.ref === ref);
              if (had) had.faces.push(f);
              else holeNames.push({ ref, faces: [f] });
            }
            tools.set(st.id, { solid: tool, cut: true, named: holeNames });
            const op = t("op", () => new oc.BRepAlgoAPI_Cut(base, tool, this.range()));
            if (!op.IsDone()) throw new Error("Cut out of base feature failed");
            next = t("check", () => this.oneSolid(op.Shape()));
            nextNames = t("names", () => this.remap(op, new Map([...names, ...holeNames.map((h) => [h.ref, { feature: st.id, faces: h.faces }] as const)]), next));
          } else if (st.op === "split") {
            // Split a body by a plane, one side kept (batch 20 item A, Niulang D0155). FreeCAD 1.1.4 PartDesign has no
            // split; Part's Slice (src/Mod/Part/BOPTools/SplitFeatures.py `FeatureSlice`, SplitAPI.slice: the shape cut
            // by the plane into pieces) is the reference. Here the kept piece is the body in common with a box on the
            // kept side of the plane (FITTED: the box, 4 × the body's size, stands for the half-space); the other side
            // is another body's `split` with `of` (body.ts), built from the same body before this step.
            if (!cur && !st.base) throw new Error("Base feature's shape is not defined");
            if (cur && st.base) throw new Error("Split: the other side of another body's split must be its body's first feature");
            const base: O = st.base ? t("op", () => this.importStep(st.base!)) : cur;
            const vIn = st.base ? vol(base) : before;
            const nl = Math.hypot(...st.plane.normal);
            if (!(nl > 1e-12)) throw new Error("Split: the plane's normal has no length");
            const sgn = st.keep === "back" ? -1 : 1;
            const n = st.plane.normal.map((x) => (x / nl) * sgn) as Vec3;
            const [lo, hi] = this.box(base);
            const ctr = [0, 1, 2].map((k) => (lo[k]! + hi[k]!) / 2) as Vec3;
            const o = st.plane.origin;
            const off = (ctr[0] - o[0]) * n[0] + (ctr[1] - o[1]) * n[1] + (ctr[2] - o[2]) * n[2];
            const size = 4 * (Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) + Math.abs(off) + Math.hypot(ctr[0] - o[0], ctr[1] - o[1], ctr[2] - o[2]) + 1);
            const c = ctr.map((x, k) => x - off * n[k]!) as Vec3;
            const a0: Vec3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
            const dd = a0[0] * n[0] + a0[1] * n[1] + a0[2] * n[2];
            const u0 = a0.map((x, k) => x - dd * n[k]!) as Vec3, ul = Math.hypot(...u0), u = u0.map((x) => x / ul) as Vec3;
            const v: Vec3 = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
            const h = size / 2;
            const corner = (a: number, b: number): Vec3 => [0, 1, 2].map((k) => c[k]! + a * h * u[k]! + b * h * v[k]!) as Vec3;
            const pts = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
            const mw = new oc.BRepBuilderAPI_MakeWire();
            for (let k = 0; k < 4; k++) mw.Add(new oc.BRepBuilderAPI_MakeEdge(this.pnt(pts[k]!), this.pnt(pts[(k + 1) % 4]!)).Edge());
            const face = new oc.BRepBuilderAPI_MakeFace(mw.Wire(), true).Face();
            const pr = new oc.BRepPrimAPI_MakePrism(face, new oc.gp_Vec(n[0] * size, n[1] * size, n[2] * size), false, true);
            const half = pr.Shape();
            const cutFace = pr.FirstShape();
            const op = t("op", () => new oc.BRepAlgoAPI_Common(base, half, this.range()));
            if (!op.IsDone()) throw new Error("Split: cutting the body by the plane failed");
            const out = op.Shape();
            const vOut = vol(out);
            if (vOut < 1e-9) throw new Error(`Split: nothing of the body is on the kept side (${st.keep}) of the plane`);
            if (vOut > vIn - 1e-6 * Math.max(1, vIn)) throw new Error("Split: the plane doesn't cut the body (all of it is on the kept side)");
            next = t("check", () => this.oneSolid(out));
            // The cut face is named `ref-<split>-cut` (D0003): a mate or a fillet can use it.
            nextNames = t("names", () => this.remap(op, new Map([...names, [`ref-${st.id}-cut`, { feature: st.id, faces: [cutFace] }]]), next));
          } else if (st.op === "boolean") {
            // Niulang D0149, after FreeCAD 1.1.4 FeatureBoolean.cpp `Boolean::execute` (Fuse / Cut / Common with each body).
            // A join with nothing before it starts the body as a copy of the other (Niulang 0240): its refs found on it by
            // geometry (a STEP has no names, D0049), each under this feature's own.
            if (!cur && (st.operation !== "join" || !st.tools.length)) throw new Error("Cannot do boolean operation with invalid base shape");
            let s0: O = cur ?? t("op", () => this.importStep(st.tools[0]!));
            let nm = names;
            if (!cur) this.seedNames((nm = new Map()), Object.fromEntries(Object.entries(st.names ?? {}).map(([r, f]) => [`ref-${st.id}-${r.replace(/^ref-/, "")}`, f])), s0, st.id);
            for (const text of cur ? st.tools : st.tools.slice(1)) {
              const tool = t("op", () => this.importStep(text));
              const base = s0;
              const op = t("op", () => (st.operation === "join" ? new oc.BRepAlgoAPI_Fuse(base, tool, this.range()) : st.operation === "subtract" ? new oc.BRepAlgoAPI_Cut(base, tool, this.range()) : new oc.BRepAlgoAPI_Common(base, tool, this.range())));
              if (!op.IsDone()) throw new Error(`Boolean operation failed (${st.operation})`);
              const out = op.Shape();
              nm = t("names", () => this.remap(op, nm, out));
              s0 = out;
            }
            if (this.gprops(s0, "volume").Mass() < 1e-9) throw new Error(st.operation === "intersect" ? "Boolean: the bodies don't overlap, so their intersection is empty" : "Boolean: nothing is left of the body");
            next = t("check", () => this.oneSolid(s0));
            nextNames = t("names", () => this.remap({ IsDeleted: () => false, Modified: () => null }, nm, next));
          } else if (st.op === "draft") {
            // Niulang D0148, after FreeCAD 1.1.4 FeatureDraft.cpp `Draft::execute` (OCCT BRepOffsetAPI_DraftAngle: each
            // face Add(face, pull, angle, neutral plane)). The sign is chosen so a positive angle tapers the faces in
            // along the pull (FITTED to OCCT's convention by the test, not read from FreeCAD's Reversed handling).
            if (!cur) throw new Error("Base feature's shape is not defined");
            const base = cur;
            if (!(Math.abs(st.angle) > 0 && Math.abs(st.angle) < 90)) throw new Error("Draft angle must be between 0 and 90 degrees");
            const faces = st.faces.flatMap((r) => {
              const n = names.get(r);
              if (!n?.faces.length) throw new Error(`the face ${r} isn't on the body any more`);
              return n.faces;
            });
            const pln = new oc.gp_Pln(this.pnt(st.neutral.origin), this.dir(st.neutral.normal));
            const pull = this.dir(st.pull);
            const tilt = (fs: O[], k: number) => {
              const m = new oc.BRepOffsetAPI_DraftAngle(base);
              for (const f of fs) {
                m.Add(oc.TopoDS.Face(f), pull, (k * st.angle * Math.PI) / 180, pln, true);
                if (!m.AddDone()) {
                  failedEdges = { feature: st.id, lines: this.outline([f]) };
                  throw new Error(`Draft: ${this.faceLabel(f, names)} can't be tilted from this neutral plane (is it a flat or ruled face that the plane crosses?)`);
                }
              }
              m.Build(this.range());
              if (!m.IsDone()) throw new Error("not done");
              return m;
            };
            let mk: O;
            try {
              mk = t("op", () => tilt(faces, 1));
              next = t("check", () => this.oneSolid(mk.Shape()));
            } catch (e) {
              if (e instanceof Error && e.message.startsWith("Draft:")) throw e;
              // Which face, and what angle would do (Niulang 0240).
              const works = (fs: O[], k: number) => { try { this.oneSolid(tilt(fs, k).Shape()); return true; } catch { return false; } };
              const c = t("why", () => this.culprits(faces, st.angle, works));
              failedEdges = { feature: st.id, lines: this.outline(c.bad) };
              throw new Error(`Draft: the tilted faces don't close into a solid: ${r3(st.angle)}° doesn't fit on ${these(c.bad.map((f) => this.faceLabel(f, names)))}${c.alone ? "" : ` with the other${faces.length > 2 ? "s" : ""}`}. ${fits(c, (k) => `${r3(k * st.angle)}°`)}`);
            }
            nextNames = t("names", () => this.remap(this.drafted(mk), names, next));
          } else if (st.op === "sweep") {
            const sw = t("op", () => this.sweep(parseSketch(st.profile), st.path ? parseSketch(st.path) : undefined, st.helix, { ...(st.paths ? { paths: st.paths.map((x) => parseSketch(x)) } : {}), ...(st.points ? { points: st.points } : {}), ...(st.twist !== undefined ? { twist: st.twist } : {}), ...(st.endScale !== undefined ? { endScale: st.endScale } : {}), ...(st.guide ? { guide: parseSketch(st.guide) } : {}) }));
            tools.set(st.id, { solid: sw.solid, cut: !!st.subtractive, named: sw.named.map((n) => ({ ref: featureRef(st.id, n.role, n.element), faces: n.faces })) });
            const own = new Map<string, { feature: string; faces: O[] }>();
            for (const n of sw.named) own.set(featureRef(st.id, n.role, n.element), { feature: st.id, faces: n.faces });
            if (!cur) {
              if (st.subtractive) throw new Error("Base feature's shape is not defined");
              next = t("check", () => this.oneSolid(sw.solid));
              nextNames = t("names", () => this.remap({ IsDeleted: () => false, Modified: () => null }, own, next));
            } else {
              const base = cur;
              const op = t("op", () => !st.subtractive ? new oc.BRepAlgoAPI_Fuse(base, sw.solid, this.range()) : new oc.BRepAlgoAPI_Cut(base, sw.solid, this.range()));
              if (!op.IsDone()) throw new Error(!st.subtractive ? "Fusion with base feature failed" : "Cut out of base feature failed");
              next = t("check", () => this.oneSolid(op.Shape(), () => this.remap(op, new Map([...names, ...own]), op.Shape())));
              nextNames = t("names", () => this.remap(op, new Map([...names, ...own]), next));
            }
          } else if (st.op === "pattern") {
            if (!cur) throw new Error("Base feature's shape is not defined");
            const at = { ...st, ...(st.pattern === "polar" ? { axis: this.pickedAxis(st, names, cur) } : {}), ...(st.planeRef ? { plane: this.pickedPlane(st.planeRef, names) } : {}) };
            const trs = t("op", () => this.patternPlaces(at));
            const whole = { solid: cur, cut: false, named: [...names].map(([ref, v]) => ({ ref, faces: v.faces })) }; // the body so far (Niulang 0240)
            let s0: O = cur;
            let nm = names;
            const of = st.whole ? [""] : st.features;
            if (!of.length) throw new Error("a pattern needs features to repeat, or the whole body");
            const copies = of.length * trs.length;
            let made = 0;
            for (const id of of) {
              const tl = st.whole ? whole : tools.get(id);
              if (!tl) throw new Error(`${id} can't be patterned: only pads, pockets, revolves, grooves and lofts can, and it must come before the pattern`);
              for (const [k, tr] of trs.entries()) {
                this.progress?.(`building ${stepTitle(st)} (feature ${i + 1} of ${nSteps}): copy ${++made} of ${copies}`, (i + made / copies) / nSteps);
                const mt = new oc.BRepBuilderAPI_Transform(tl.solid, tr, true, false);
                const moved = mt.Shape();
                // Each copy's faces are named after the original's (D0146, later the same night): `ref-<pattern>-<n>-<the
                // original ref without "ref-">`, n counting copies from 2 (the original is 1), so a patterned hole can take a mate.
                const copyNames = new Map<string, { feature: string; faces: O[] }>();
                for (const n of tl.named ?? []) copyNames.set(`ref-${st.id}-${k + 2}-${n.ref.replace(/^ref-/, "")}`, { feature: st.id, faces: n.faces.map((f) => mt.ModifiedShape(f)) });
                const base = s0;
                const op = t("op", () => (tl.cut ? new oc.BRepAlgoAPI_Cut(base, moved, this.range()) : new oc.BRepAlgoAPI_Fuse(base, moved, this.range())));
                if (!op.IsDone()) throw new Error(`Transformed: the copy of ${id || "the body"} couldn't be ${tl.cut ? "cut from" : "joined to"} the body`);
                const out = op.Shape();
                nm = t("names", () => this.remap(op, new Map([...nm, ...copyNames]), out));
                s0 = out;
              }
            }
            next = t("check", () => this.oneSolid(s0, () => nm));
            nextNames = t("names", () => this.remap({ IsDeleted: () => false, Modified: () => null }, nm, next));
          } else if (st.op === "shell") {
            // Niulang D0144, after FreeCAD 1.1.4 FeatureThickness.cpp `Thickness::execute` (TopoShape::makeElementThickSolid
            // → BRepOffsetAPI_MakeThickSolid::MakeThickSolidByJoin, Skin mode, Arc join): the open faces by ref, the
            // wall inward as a negative offset (FITTED: inward by default, as a person shells a box).
            if (!cur) throw new Error("Base feature's shape is not defined");
            const base = cur;
            if (!(st.thickness > 0)) throw new Error("Wall thickness must be greater than zero");
            const open = st.faces.flatMap((r) => {
              const n = names.get(r);
              if (!n?.faces.length) throw new Error(`the face ${r} isn't on the body any more`);
              return n.faces;
            });
            const list = new oc.NCollection_List_TopoDS_Shape();
            for (const f of open) list.Append(f);
            const solid = this.gprops(base, "volume").Mass();
            const hollow = (k: number) => {
              const m = new oc.BRepOffsetAPI_MakeThickSolid();
              m.MakeThickSolidByJoin(base, list, (st.outward ? 1 : -1) * k * st.thickness, 1e-3, oc.BRepOffset_Mode.BRepOffset_Skin, false, false, oc.GeomAbs_JoinType.GeomAbs_Arc, false, this.range());
              if (!m.IsDone()) throw new Error("not done");
              // Too thick, OCCT can give the body back as it was and call it done: nothing hollowed isn't a shell (Niulang 0240).
              const v = this.gprops(m.Shape(), "volume").Mass();
              if (Math.abs(v - solid) <= 1e-9 * Math.abs(solid)) throw new Error("not done");
              return m;
            };
            let mk: O;
            try {
              mk = t("op", () => hollow(1));
              next = t("check", () => this.oneSolid(mk.Shape()));
            } catch {
              // The round faces the wall can't follow (tighter than it, on the side it grows to), and what wall would do (Niulang 0240).
              const tight = t("why", () => this.unique(base, E.TopAbs_FACE).filter((f) => {
                if (open.some((o) => o.IsSame(f))) return false;
                const g = this.describe(f).geometry;
                if (g.type !== "axis" || !g.radius || g.radius > st.thickness + 1e-9) return false;
                const p = this.interior(f), h = Math.min(0.01, g.radius / 10);
                const v = [0, 1, 2].map((i) => g.origin[i]! - p[i]!), al = v[0]! * g.dir[0] + v[1]! * g.dir[1] + v[2]! * g.dir[2];
                const q = [0, 1, 2].map((i) => p[i]! + (h * (v[i]! - al * g.dir[i]!)) / g.radius!) as Vec3; // a little towards the axis
                return this.inside(q, base, h / 4) !== !!st.outward;
              }));
              const works = (_: number[], k: number) => { try { this.oneSolid(hollow(k).Shape()); return true; } catch { return false; } };
              const c = t("why", () => this.culprits([0], st.thickness, works));
              if (tight.length) failedEdges = { feature: st.id, lines: this.outline(tight) };
              const why = tight.length ? `It is thicker than ${these(tight.map((f) => { const g = this.describe(f).geometry; return `${this.faceLabel(f, names)} is round (R ${r3(g.type === "axis" ? g.radius! : 0)} mm)`; }))}. ` : "";
              throw new Error(`Shell failed: a ${st.thickness} mm wall doesn't fit this body${st.outward ? "" : " from the inside"}. ${why}${fits(c, (k) => `a ${r3(k * st.thickness)} mm wall`)}`);
            }
            const kept = t("names", () => this.remap(mk, names, next));
            // The inside faces (Niulang D0144, later the same night): each offset face is what the shell generated from
            // a named face of the body; it is named after it, `ref-<shell>-in-<that ref without "ref-">`, so a mate or a
            // clearance can use an enclosure's inside wall.
            const inFaces = this.index(next, this.E().TopAbs_FACE);
            for (const [ref, n] of names) {
              const gen = n.faces.flatMap((f) => this.list(mk.Generated(f))).map((x) => inFaces.get(x)).filter((x): x is O => !!x);
              if (gen.length) kept.set(`ref-${st.id}-in-${ref.replace(/^ref-/, "")}`, { feature: st.id, faces: gen });
            }
            nextNames = kept;
          } else if (st.op === "fillet" || st.op === "chamfer") {
            if (!cur) throw new Error("Base feature's shape is not defined");
            const base = cur;
            const picks = t("edges", () => st.edges.map((p) => this.edgesOf(p, names, base)));
            const all = picks.flatMap((p) => p.edges);
            if (st.op === "fillet") {
              if (!all.length) throw new Error("Fillet not possible on selected shapes");
              if (!(st.radius > 0)) throw new Error("Fillet radius must be greater than zero");
              if (st.radius2 !== undefined && !(st.radius2 > 0)) throw new Error("Fillet radius must be greater than zero (the second radius too)");
            } else {
              if (!all.length) throw new Error("No edges specified");
              if (!(st.size > 0)) throw new Error("Size must be greater than zero");
              if (st.chamferType === "two-distances" && !((st.size2 ?? 1) > 0)) throw new Error("Size2 must be greater than zero");
              if (st.chamferType === "distance-angle" && !((st.angle ?? 45) > 0 && (st.angle ?? 45) < 180)) throw new Error("Angle must be greater than 0 and less than 180");
            }
            type Item = { e: O; pick: (typeof picks)[number] };
            const items: Item[] = picks.flatMap((pick) => pick.edges.map((e) => ({ e, pick })));
            const make = (on: Item[], k: number): O => {
              let m: O;
              if (st.op === "fillet") {
                m = new oc.BRepFilletAPI_MakeFillet(base, oc.ChFi3d_FilletShape.ChFi3d_Rational);
                for (const { e } of on) {
                  const edge = oc.TopoDS.Edge(e);
                  if (st.radius2 === undefined) m.Add(k * st.radius, edge);
                  else {
                    // Variable radius (Niulang D0169), as FreeCAD's Part Fillet (Part/App/FeatureFillet.cpp `Fillet::execute`:
                    // mkFillet.Add(radius1, radius2, edge)): `radius` at the end nearer `from` (else the edge's start).
                    let [r1, r2] = [k * st.radius, k * st.radius2];
                    if (st.from) {
                      const c = new oc.BRepAdaptor_Curve(edge);
                      const p0 = this.xyz(c.Value(c.FirstParameter())), p1 = this.xyz(c.Value(c.LastParameter()));
                      const f = st.from;
                      if (Math.hypot(p1[0] - f[0], p1[1] - f[1], p1[2] - f[2]) < Math.hypot(p0[0] - f[0], p0[1] - f[1], p0[2] - f[2])) [r1, r2] = [r2, r1];
                    }
                    m.Add(r1, r2, edge);
                  }
                }
              } else {
                m = new oc.BRepFilletAPI_MakeChamfer(base);
                for (const { e, pick } of on) {
                  const face = oc.TopoDS.Face(pick.faceOf(e, !!st.flip));
                  const edge = oc.TopoDS.Edge(e);
                  if (st.chamferType === "distance-angle") m.AddDA(k * st.size, ((st.angle ?? 45) * Math.PI) / 180, edge, face);
                  else m.Add(k * st.size, k * (st.chamferType === "two-distances" ? (st.size2 ?? 1) : st.size), edge, face);
                }
              }
              m.Build(this.range());
              if (!m.IsDone()) throw new Error("not done");
              return m;
            };
            let mk: O;
            try {
              mk = t("op", () => make(items, 1));
              next = t("check", () => this.oneSolid(mk.Shape()));
            } catch {
              // Which edge, and what size would do (Niulang 0240).
              const works = (on: Item[], k: number) => { try { this.oneSolid(make(on, k).Shape()); return true; } catch { return false; } };
              const c = t("why", () => this.culprits(items, st.op === "fillet" ? st.radius : st.size, works));
              failedEdges = { feature: st.id, lines: c.bad.map((x) => this.polyline(x.e)) };
              const size = (k: number) => st.op === "fillet"
                ? (st.radius2 === undefined ? `${r3(k * st.radius)} mm` : `${r3(k * st.radius)} → ${r3(k * st.radius2)} mm`)
                : st.chamferType === "two-distances" ? `${r3(k * st.size)} × ${r3(k * (st.size2 ?? 1))} mm` : `${r3(k * st.size)} mm`;
              const on = these(c.bad.map((x) => this.edgeLabel(x.e, names, base)));
              throw new Error(`${st.op === "fillet" ? "Fillet operation failed" : "Failed to create chamfer"}: ${c.alone || items.length > 24 ? `${size(1)} doesn't fit on ${on}` : `each edge takes ${size(1)} alone, but not together; it breaks at ${on}`}. ${fits(c, size, items.length)}`);
            }
            const done = next;
            nextNames = t("names", () => {
              const nn = this.remap(mk, names, done);
              const faces = this.index(done, E.TopAbs_FACE);
              picks.forEach((p, k) => {
                const made = this.set();
                for (const e of p.edges) for (const g of this.list(mk.Generated(e))) {
                  const x = faces.get(g);
                  if (x) made.add(x);
                }
                nn.set(featureRef(st.id, "edge", `e${k + 1}`), { feature: st.id, faces: made.list });
              });
              return nn;
            });
          } else if (st.op === "rib") {
            if (!cur) throw new Error("Base feature's shape is not defined (a rib grows to a body: pad something first)");
            const base = cur;
            const rb = t("op", () => this.rib(parseSketch(st.sketch), st, base));
            tools.set(st.id, { solid: rb.solid, cut: false, named: rb.named.map((n) => ({ ref: featureRef(st.id, n.role, n.element), faces: n.faces })) });
            const own: Names = new Map();
            for (const n of rb.named) own.set(featureRef(st.id, n.role, n.element), { feature: st.id, faces: n.faces });
            const op = t("op", () => new oc.BRepAlgoAPI_Fuse(base, rb.solid, this.range()));
            if (!op.IsDone()) throw new Error("Fusion with base feature failed");
            next = t("check", () => this.oneSolid(op.Shape(), () => this.remap(op, new Map([...names, ...own]), op.Shape())));
            nextNames = t("names", () => this.remap(op, new Map([...names, ...own]), next));
          } else if (st.op === "thicken" && (st.surface !== undefined || st.result === "surface")) {
            // A loose surface, or an offset copy as one (Niulang 0241).
            if (!(st.thickness > 0)) throw new Error("Thickness must be greater than zero");
            const from = st.surface !== undefined ? sheets.get(st.surface) : undefined;
            if (st.surface !== undefined && !from) throw new Error(`Thicken: ${st.surface} isn't an open surface of this body here (not made yet, or knitted or thickened already)`);
            const sheet = t("op", () => this.oneSheet(from ? this.unique(from.shape, E.TopAbs_FACE) : this.facesOfRefs(st.faces, names), st.surface ?? "what is picked"));
            const nextSheets: Sheets = new Map(sheets);
            const ref = (role: "start" | "end" | "side", element?: string) => featureRef(st.id, role, element);
            if (st.result === "surface") {
              if (st.side === "both") throw new Error("Thicken: an offset surface goes one way: out or in");
              const off = t("op", () => this.offsetSheet(sheet, st.side === "in" ? -st.thickness : st.thickness).shape);
              nextSheets.set(st.id, { shape: off, names: new Map([[ref("end"), { feature: st.id, faces: this.unique(off, E.TopAbs_FACE) }]]) });
              sheets = nextSheets;
              steps.push({ feature: st.id, status: "ok", volume: r9(before), faces: this.unique(off, E.TopAbs_FACE).length, delta: 0 });
              timings.features.push({ feature: st.id, ms: ms(performance.now() - f0), stages: Object.fromEntries(Object.entries(stages).map(([k, v]) => [k, ms(v)])) });
              continue;
            }
            if (st.surface !== undefined) nextSheets.delete(st.surface); // used up; an offset only copies it
            const th = t("op", () => (st.side === "both" ? this.sheetLayer(this.offsetSheet(sheet, -st.thickness / 2).shape, st.thickness) : this.sheetLayer(sheet, st.side === "in" ? -st.thickness : st.thickness)));
            const own: Names = new Map([[ref("start"), { feature: st.id, faces: th.near }], [ref("end"), { feature: st.id, faces: th.far }], ...th.walls.map((f, k) => [ref("side", `e${k + 1}`), { feature: st.id, faces: [f] }] as [string, { feature: string; faces: O[] }])]);
            tools.set(st.id, { solid: th.solid, cut: false, named: [...own].map(([r, v]) => ({ ref: r, faces: v.faces })) });
            if (!cur) {
              next = t("check", () => this.oneSolid(th.solid));
              nextNames = t("names", () => this.remap({ IsDeleted: () => false, Modified: () => null }, own, next));
            } else {
              const base = cur;
              const op = t("op", () => new oc.BRepAlgoAPI_Fuse(base, th.solid, this.range()));
              if (!op.IsDone()) throw new Error("Fusion with base feature failed");
              next = t("check", () => this.oneSolid(op.Shape(), () => this.remap(op, new Map([...names, ...own]), op.Shape())));
              nextNames = t("names", () => this.remap(op, new Map([...names, ...own]), next));
            }
            sheets = nextSheets;
          } else if (st.op === "thicken") {
            if (!cur) throw new Error("Base feature's shape is not defined");
            const base = cur;
            const faces = st.faces.flatMap((r) => {
              const n = names.get(r);
              if (!n?.faces.length) throw new Error(`the face ${r} isn't on the body any more`);
              return n.faces;
            });
            const side = st.side;
            if (side === "both") throw new Error("Thicken: a face of the body goes out or in; both ways is for a loose surface");
            const th = t("op", () => this.thicken(faces, st.thickness, side));
            const own: Names = new Map([[`ref-${st.id}-end`, { feature: st.id, faces: th.far }]]);
            tools.set(st.id, { solid: th.solid, cut: st.side === "in", named: [{ ref: `ref-${st.id}-end`, faces: th.far }] });
            const op = t("op", () => (st.side === "out" ? new oc.BRepAlgoAPI_Fuse(base, th.solid, this.range()) : new oc.BRepAlgoAPI_Cut(base, th.solid, this.range())));
            if (!op.IsDone()) throw new Error(st.side === "out" ? "Fusion with base feature failed" : "Cut out of base feature failed");
            next = t("check", () => this.oneSolid(op.Shape(), () => this.remap(op, new Map([...names, ...own]), op.Shape())));
            nextNames = t("names", () => this.remap(op, new Map([...names, ...own]), next));
          } else if (st.op === "face-fillet") {
            // Niulang D0169: faces that share edges are filleted along them (an edge fillet, FreeCAD's Fillet); two flat
            // faces that don't, by the ball between their planes (planeFillet). The round's faces are named `ref-<id>-e1`.
            if (!cur) throw new Error("Base feature's shape is not defined");
            const base = cur;
            if (!(st.radius > 0)) throw new Error("Fillet radius must be greater than zero");
            const facesOf = (r: string) => {
              const n = names.get(r);
              if (!n?.faces.length) throw new Error(`the face ${r} isn't on the body any more`);
              return n.faces;
            };
            const A = facesOf(st.faces[0]), B = facesOf(st.faces[1]);
            let meeting: { edges: O[] } | undefined;
            try { meeting = this.edgesOf({ between: st.faces }, names, base); } catch { meeting = undefined; }
            if (meeting?.edges.length) {
              const mk = new oc.BRepFilletAPI_MakeFillet(base, oc.ChFi3d_FilletShape.ChFi3d_Rational);
              for (const e of meeting.edges) mk.Add(st.radius, oc.TopoDS.Edge(e));
              try {
                t("op", () => mk.Build(this.range()));
                if (!mk.IsDone()) throw new Error("not done");
              } catch {
                failedEdges = { feature: st.id, lines: meeting.edges.map((x) => this.polyline(x)) };
                throw new Error("Fillet operation failed. The faces' edges may not take this radius: try a smaller one.");
              }
              next = t("check", () => this.oneSolid(mk.Shape()));
              const done = next;
              nextNames = t("names", () => {
                const nn = this.remap(mk, names, done);
                const fs = this.index(done, E.TopAbs_FACE);
                const made = this.set();
                for (const e of meeting!.edges) for (const g of this.list(mk.Generated(e))) { const x = fs.get(g); if (x) made.add(x); }
                nn.set(featureRef(st.id, "edge", "e1"), { feature: st.id, faces: made.list });
                return nn;
              });
            } else {
              const pf = t("op", () => this.planeFillet(A, B, st.radius, base));
              const op = t("op", () => (pf.cut ? new oc.BRepAlgoAPI_Cut(base, pf.tool, this.range()) : new oc.BRepAlgoAPI_Fuse(base, pf.tool, this.range())));
              if (!op.IsDone()) throw new Error("Face fillet: couldn't join the round to the body");
              const u = t("op", () => this.unify(op.Shape(), this.remap(op, names, op.Shape())));
              next = t("check", () => this.oneSolid(u.shape));
              const done = next;
              nextNames = t("names", () => {
                const nn = this.remap({ IsDeleted: () => false, Modified: () => null }, u.names, done);
                // The round: the cylinder of that radius about the ball's line.
                const round = this.unique(done, E.TopAbs_FACE).filter((f) => {
                  const g = this.describe(f).geometry;
                  if (g.type !== "axis" || Math.abs((g.radius ?? 0) - st.radius) > 1e-6) return false;
                  const d = [0, 1, 2].map((i) => g.origin[i]! - pf.axis.at[i]!);
                  const along = d[0]! * pf.axis.dir[0] + d[1]! * pf.axis.dir[1] + d[2]! * pf.axis.dir[2];
                  return Math.hypot(...d.map((x, i) => x - along * pf.axis.dir[i]!)) < 1e-6;
                });
                if (!round.length) throw new Error("Face fillet: the round's face wasn't found on the result (the faces may not take this radius)");
                nn.set(featureRef(st.id, "edge", "e1"), { feature: st.id, faces: round });
                return nn;
              });
            }
          } else if (st.op === "surface-extrude" || st.op === "surface-revolve" || st.op === "fill" || st.op === "ruled" || st.op === "boundary" || st.op === "trim") {
            // Surfaces (batch 21 item F, Niulang D0179–D0181): an open sheet made or changed; the solid stays as it was.
            const sh = t("op", () => this.surfaceStep(st.op === "surface-revolve" ? { ...st, axis: this.axisOf(st, names, cur) } : st, sheets, cur));
            const nextSheets: Sheets = new Map(sheets);
            nextSheets.set(st.op === "trim" ? st.surface : st.id, sh);
            sheets = nextSheets;
            const nf = this.unique(sh.shape, E.TopAbs_FACE).length;
            steps.push({ feature: st.id, status: "ok", volume: r9(before), faces: nf, delta: 0 });
            timings.features.push({ feature: st.id, ms: ms(performance.now() - f0), stages: Object.fromEntries(Object.entries(stages).map(([k, v]) => [k, ms(v)])) });
            continue;
          } else if (st.op === "knit") {
            // Niulang D0181, after FreeCAD 1.1.4 Mod/Surface/App/FeatureSewing.cpp `Sewing::execute` (BRepBuilderAPI_Sewing
            // with its defaults) and Part's "Solid from shell" (ShapeFix_Solid::SolidFromShell orients it outward).
            let k: { shape: O; names: Names; solid: boolean };
            try {
              k = t("op", () => this.knit(st, sheets));
            } catch (e) {
              const lines = (e as { lines?: Vec3[][] }).lines;
              if (lines) failedEdges = { feature: st.id, lines };
              throw e;
            }
            const nextSheets: Sheets = new Map(sheets);
            for (const id of st.surfaces) nextSheets.delete(id);
            if (!k.solid) {
              nextSheets.set(st.id, { shape: k.shape, names: k.names });
              sheets = nextSheets;
              steps.push({ feature: st.id, status: "ok", volume: r9(before), faces: this.unique(k.shape, E.TopAbs_FACE).length, delta: 0 });
              timings.features.push({ feature: st.id, ms: ms(performance.now() - f0), stages: Object.fromEntries(Object.entries(stages).map(([k2, v]) => [k2, ms(v)])) });
              continue;
            }
            const cut = st.operation === "cut";
            if (!cur) {
              if (cut) throw new Error("Base feature's shape is not defined (a knit that cuts needs a solid to cut from)");
              next = t("check", () => this.oneSolid(k.shape));
              nextNames = t("names", () => this.remap({ IsDeleted: () => false, Modified: () => null }, k.names, next));
            } else {
              const base = cur;
              const op = t("op", () => (cut ? new oc.BRepAlgoAPI_Cut(base, k.shape, this.range()) : new oc.BRepAlgoAPI_Fuse(base, k.shape, this.range())));
              if (!op.IsDone()) throw new Error(cut ? "Cut out of base feature failed" : "Fusion with base feature failed");
              next = t("check", () => this.oneSolid(op.Shape()));
              nextNames = t("names", () => this.remap(op, new Map([...names, ...k.names]), next));
            }
            sheets = nextSheets;
          } else if (st.op === "sheet") {
            // Sheet metal (Niulang D0185): panels and bends joined into one tool, joined to the body (or starting it),
            // reliefs cut; the seams between pieces merged (UnifySameDomain), names following by where faces are.
            if (st.error) throw new Error(st.error);
            const own: Names = new Map();
            const ownName = (name: string, faces: O[]) => {
              const ref = featureRef(st.id, "side", name);
              const x = own.get(ref);
              if (x) x.faces.push(...faces); else own.set(ref, { feature: st.id, faces: [...faces] });
            };
            let tool: O | undefined;
            const cuts: O[] = [];
            const cutNames: Names = new Map();
            // Trims of the sheet so far (Niulang D0208: a bend set into the sheet), cut before this step's pieces join it.
            const firstCuts: { solid: O; names: Names }[] = [];
            t("op", () => {
              for (const p of st.pieces) {
                if (p.kind === "cut" && p.before) {
                  const c = this.sheetPrism(p, p.loop, p.from, p.to, { side: () => p.name });
                  firstCuts.push({ solid: c.solid, names: new Map(c.named.map((n) => [featureRef(st.id, "side", n.name), { feature: st.id, faces: n.faces }] as const)) });
                  continue;
                }
                if (p.kind === "cut") {
                  // The cutters joined into one tool (cut once below), their names followed through the join.
                  const c = this.sheetPrism(p, p.loop, p.from, p.to, { side: () => p.name });
                  const mine: Names = new Map(c.named.map((n) => [featureRef(st.id, "side", n.name), { feature: st.id, faces: n.faces }] as const));
                  if (!cuts.length) { cuts.push(c.solid); for (const [k, v] of mine) cutNames.set(k, v); continue; }
                  const op = new oc.BRepAlgoAPI_Fuse(cuts[0], c.solid, this.range());
                  if (!op.IsDone()) throw new Error("the reliefs couldn't be joined");
                  const before = new Map(cutNames);
                  for (const [k, v] of mine) before.set(`${k}#${before.size}`, v);
                  const r = this.remap(op, before, op.Shape());
                  cutNames.clear();
                  for (const [k, v] of r) { const ref = k.replace(/#\d+$/, ""); cutNames.set(ref, { feature: st.id, faces: [...(cutNames.get(ref)?.faces ?? []), ...v.faces] }); }
                  cuts[0] = op.Shape();
                  continue;
                }
                const made = p.kind === "plate" ? this.sheetPrism(p, p.loop, 0, p.thickness, { a: p.a, b: p.b, side: (e) => e.name }) : this.sheetBend(p);
                // A mitred wall (Niulang D0209): its own trims cut from it alone, names followed.
                if (p.kind === "plate" && p.trims?.length) {
                  let nm: Names = new Map(made.named.map((n) => [n.name, { feature: st.id, faces: n.faces }] as const));
                  for (const tr of p.trims) {
                    const c = this.sheetPrism(tr, tr.loop, tr.from, tr.to, { side: () => tr.name });
                    for (const n of c.named) { const x = nm.get(n.name); if (x) x.faces.push(...n.faces); else nm.set(n.name, { feature: st.id, faces: [...n.faces] }); }
                    const op = new oc.BRepAlgoAPI_Cut(made.solid, c.solid, this.range());
                    if (!op.IsDone()) throw new Error("a mitre couldn't be cut");
                    made.solid = op.Shape();
                    nm = this.remap(op, nm, made.solid);
                  }
                  made.named = [...nm].map(([name, v]) => ({ name, faces: v.faces }));
                }
                for (const n of made.named) ownName(n.name, n.faces);
                if (!tool) { tool = made.solid; continue; }
                const op = new oc.BRepAlgoAPI_Fuse(tool, made.solid, this.range());
                if (!op.IsDone()) throw new Error("the sheet's pieces couldn't be joined");
                const r = this.remap(op, own, op.Shape());
                own.clear();
                for (const [k, v] of r) own.set(k, v);
                tool = op.Shape();
              }
            });
            // The body before this step, trimmed first where a bend is set into it (kept apart from `cur`, which stays
            // as it was if this step fails).
            let sc: O | undefined = cur;
            let sn: Names = names;
            for (const c of firstCuts) {
              if (!sc) throw new Error("a bend set into the sheet needs a sheet to cut");
              const before = sc;
              const op = t("op", () => new oc.BRepAlgoAPI_Cut(before, c.solid, this.range()));
              if (!op.IsDone()) throw new Error("the sheet couldn't be trimmed for the bend");
              const after: O = op.Shape();
              const prev = sn;
              sn = t("names", () => this.remap(op, new Map([...prev, ...c.names]), after));
              sc = after;
            }
            let shape: O;
            let nn: Names;
            if (!tool) { if (!sc) throw new Error("Base feature's shape is not defined"); shape = sc; nn = sn; }
            else if (!sc) { shape = tool; nn = own; }
            else {
              const base = sc;
              const op = t("op", () => new oc.BRepAlgoAPI_Fuse(base, tool, this.range()));
              if (!op.IsDone()) throw new Error("Fusion with base feature failed");
              shape = op.Shape();
              nn = t("names", () => this.remap(op, new Map([...sn, ...own]), shape));
            }
            for (const c of cuts) {
              const before = shape;
              const op = t("op", () => new oc.BRepAlgoAPI_Cut(before, c, this.range()));
              if (!op.IsDone()) throw new Error("a relief couldn't be cut");
              shape = op.Shape();
              nn = t("names", () => this.remap(op, new Map([...nn, ...cutNames]), shape));
            }
            const u = t("op", () => this.unify(shape, nn));
            next = t("check", () => this.oneSolid(u.shape));
            const done = next;
            nextNames = t("names", () => this.remap({ IsDeleted: () => false, Modified: () => null }, u.names, done));
          } else if (st.op === "frame") {
            // A frame (Niulang 0254): each bar swept, its hollow and its end cuts taken out of it alone, then set beside the
            // others: bars stay solids of their own, as they are sawn, so nothing merges them where they touch.
            if (st.error) throw new Error(st.error);
            const own: Names = new Map();
            const comp = new oc.TopoDS_Compound(), bb = new oc.TopoDS_Builder();
            bb.MakeCompound(comp);
            if (cur) for (const s of this.unique(cur, E.TopAbs_SOLID)) bb.Add(comp, s);
            t("op", () => {
              for (const p of st.pieces) {
                const made = this.sheetPrism(p, p.loop, 0, p.length, { a: p.start, b: p.end, side: (e) => e.name });
                let bar = made.solid;
                let nm: Names = new Map(made.named.map((n) => [n.name, { feature: st.id, faces: n.faces }] as const));
                for (const tr of p.trims) {
                  const c = this.sheetPrism(tr, tr.loop, tr.from, tr.to, { side: (e) => e.name, ...(tr.name ? { a: tr.name } : {}) });
                  // A slope's own name replaces the swept end it cuts away.
                  for (const n of c.named) nm.set(n.name, { feature: st.id, faces: n.name === tr.name && nm.has(n.name) ? [...nm.get(n.name)!.faces, ...n.faces] : n.faces });
                  const op = new oc.BRepAlgoAPI_Cut(bar, c.solid, this.range());
                  if (!op.IsDone()) throw new Error(`${p.member} couldn't be cut`);
                  bar = op.Shape();
                  nm = this.remap(op, nm, bar);
                }
                const solids = this.unique(bar, E.TopAbs_SOLID);
                if (solids.length !== 1) throw new Error(solids.length ? `${p.member} falls into ${solids.length} pieces where it is cut` : `nothing is left of ${p.member}`);
                bb.Add(comp, solids[0]);
                for (const [name, v] of nm) if (v.faces.length) own.set(featureRef(st.id, "side", name), v);
              }
            });
            next = t("check", () => this.oneSolid(comp));
            const done = next;
            nextNames = t("names", () => this.remap({ IsDeleted: () => false, Modified: () => null }, new Map([...names, ...own]), done));
          } else if (st.op === "imported") {
            // The STEP's solid starts the body (D0049); a STEP after other features is fused onto them.
            const solid = t("op", () => this.importStep(st.step));
            const own: Names = new Map();
            this.seedNames(own, st.names, solid, st.id);
            if (!cur) {
              next = solid;
              nextNames = own;
            } else {
              const b = this.boolean("fuse", cur, solid, new Map([...names, ...own]), "Fusion with base feature failed");
              const u = this.unify(b.shape, b.names);
              next = this.oneSolid(u.shape);
              nextNames = u.names;
            }
            importedBy ??= st.id;
          } else {
            if (!cur) throw new Error("Base feature's shape is not defined (a direct edit needs a solid to work on: import a STEP or pad a sketch first)");
            const base = cur;
            const d = t("op", () => this.direct(st, base, names, importedBy ?? st.id));
            next = this.oneSolid(d.shape);
            nextNames = d.names;
            if (d.moved) {
              // The whole body moved (Niulang 0240): its open surfaces and the solids a later pattern repeats go with it.
              sheets = new Map([...sheets].map(([k, x]) => { const m = this.movedWith(x.shape, d.moved); return [k, { shape: m.shape, names: this.movedNames(x.names, m.to) }] as const; }));
              for (const [k, x] of tools) if (patterned.has(k)) { const m = this.movedWith(x.solid, d.moved); tools.set(k, { ...x, solid: m.shape, ...(x.named ? { named: x.named.map((n) => ({ ref: n.ref, faces: n.faces.map(m.to).filter(Boolean) as O[] })) } : {}) }); }
            }
            for (const ref of d.removed) removed.push({ ref, feature: st.id, owner: names.get(ref)?.feature ?? st.id });
          }
          cur = next;
          names = nextNames;
          const after = t("measure", () => vol(next));
          curVolume = after;
          const nFaces = t("measure", () => this.unique(next, E.TopAbs_FACE).length);
          steps.push({ feature: st.id, status: "ok", volume: r9(after), faces: nFaces, delta: r9(after - before) });
        } catch (e) {
          let m = e instanceof Error ? e.message : typeof e === "number" ? `OCCT error (${e})` : String(e);
          if (e instanceof LoosePieces) {
            m = `${m} ${looseHint("subtractive" in st && st.subtractive ? "cut" : st.op === "boolean" && st.operation !== "join" ? "cut" : st.op)}`;
            failedEdges ??= { feature: st.id, lines: e.pieces.flatMap((x) => this.unique(x, E.TopAbs_EDGE)).slice(0, 200).map((x) => this.polyline(x)) };
          }
          steps.push({ feature: st.id, status: "failed", error: m });
          failed = st.id;
        }
        timings.features.push({ feature: st.id, ms: ms(performance.now() - f0), stages: Object.fromEntries(Object.entries(stages).map(([k, v]) => [k, ms(v)])) });
      } finally {
        // What the build is after this step, for the next build with the same steps up to here (D0113).
        this.remember(keys[i]!, { cur, names: new Map(names), steps: steps.slice(), failed, failedEdges, importedBy, removed: removed.slice(), curVolume, sketchesOut: sketchesOut.slice(), sheets: new Map(sheets) });
      }
    }
    const finish = <R extends BuildResult>(r: R): R => {
      timings.total = ms(performance.now() - t0);
      return { ...r, timings };
    };
    project(cur, names);
    const extra = { ...(sketchesOut.length ? { sketches: sketchesOut } : {}), ...(projected ? { projected } : {}) };
    const gone = removed.filter((x) => !names.get(x.ref)?.faces.length);
    // Open surfaces left (Niulang D0179): shown and kept with the solid, as one compound; their names with the solid's.
    const solidVolume = cur ? curVolume : 0;
    const surfaces = [...sheets.entries()].map(([feature, x]) => ({ feature, faces: this.unique(x.shape, E.TopAbs_FACE).length, area: r9(this.gprops(x.shape, "area").Mass()) }));
    if (sheets.size) {
      const comp = new oc.TopoDS_Compound();
      const bb = new oc.TopoDS_Builder();
      bb.MakeCompound(comp);
      if (cur) bb.Add(comp, cur);
      for (const x of sheets.values()) bb.Add(comp, x.shape);
      cur = comp;
      names = new Map([...names, ...[...sheets.values()].flatMap((x) => [...x.names])]);
    }
    const surf = surfaces.length ? { surfaces } : {};
    if (!cur) return finish({ steps, names: [], unnamed: 0, ...(failedEdges ? { failedEdges } : {}), ...extra });
    const n0 = performance.now();
    const index = this.index(cur, E.TopAbs_FACE);
    const faces = index.list;
    // Which refs name each face of the result (by its index among the result's faces).
    const owners = new Map<number, string[]>();
    const at = (f: O) => index.indexOf(f);
    for (const [ref, v] of names) for (const f of v.faces) { const i = at(f); if (i >= 0) owners.set(i, [...(owners.get(i) ?? []), ref]); }
    const out: NamedFaces[] = [];
    for (const [ref, v] of names) {
      if (!v.faces.length) continue;
      const g = this.geometryOfFaces(v.faces);
      const shared = [...new Set(v.faces.flatMap((f) => owners.get(at(f)) ?? []).filter((r) => r !== ref))].sort();
      out.push({ ref, feature: v.feature, faces: g.fingerprints, geometry: g.geometry, ...(shared.length ? { sharedWith: shared } : {}) });
    }
    const unnamed = faces.filter((_f, i) => !owners.has(i)).length;
    const p0 = performance.now();
    timings.names = ms(p0 - n0);
    const props = this.props(cur, solidVolume);
    timings.props = ms(performance.now() - p0);
    // A copy of the handle: releasing the result mustn't delete the shape the cache keeps (D0113).
    return finish({ shape: this.keep(cur.clone?.() ?? cur), props, steps, names: out, unnamed, ...(failedEdges ? { failedEdges } : {}), ...(gone.length ? { removed: gone } : {}), ...surf, ...extra });
  }

  tessellate(id: string, lin = 0.1, ang = 0.5, normals = false): Mesh {
    return this.meshOf(this.shape(id), lin, ang, normals);
  }

  // ── The clash check's overlap step (protocol 4, Niulang D0090) ─────────────────────────────────────────
  // Kept apart from the feature code above: it only reads shapes and places copies of them.

  /** A STEP as one held shape (the same reading as an imported body: importStep). */
  load(step: string): { shape: string; props: ShapeProps } {
    const s = this.importStep(step);
    return { shape: this.keep(s), props: this.props(s) };
  }

  /**
   * Mass properties per unit density (Niulang D0166): BRepGProp::VolumeProperties (OCCT 8.0 BRepGProp.hxx) for the
   * volume and centre of mass; the inertia tensor about the centre from GProp_GProps::MomentOfInertia about the
   * three model axes and three diagonals through the centre (I_n = nᵀ I n, so I_xy = I_(x+y)/√2 − (I_xx + I_yy)/2),
   * since this build's bindings return MatrixOfInertia as an opaque gp_Mat. FreeCAD's Shape.MatrixOfInertia is the
   * same GProp matrix (TopoShapePyImp.cpp `getMatrixOfInertia`), so the products carry OCCT's sign (−∫xy dV).
   */
  mass(id: string): EngineMethods["mass"]["result"] {
    const oc = this.oc;
    const s = this.shape(id);
    const p = this.gprops(s, "volume");
    const c = this.xyz(p.CentreOfMass());
    const at = (v: Vec3) => {
      const l = Math.hypot(v[0], v[1], v[2]);
      return p.MomentOfInertia(new oc.gp_Ax1(this.pnt(c), this.dir([v[0] / l, v[1] / l, v[2] / l])));
    };
    const xx = at([1, 0, 0]), yy = at([0, 1, 0]), zz = at([0, 0, 1]);
    const xy = at([1, 1, 0]) - (xx + yy) / 2, xz = at([1, 0, 1]) - (xx + zz) / 2, yz = at([0, 1, 1]) - (yy + zz) / 2;
    const r = (n: number) => +n.toPrecision(12);
    return { volume: r(p.Mass()), area: r(this.gprops(s, "area").Mass()), centre: c.map(r) as Vec3, inertia: [[r(xx), r(xy), r(xz)], [r(xy), r(yy), r(yz)], [r(xz), r(yz), r(zz)]] };
  }

  /**
   * A flat face's outline (Niulang D0167): the face found by fingerprint, its wires (BRepTools::OuterWire first,
   * then the others by TopExp_Explorer), each edge from BRepAdaptor_Curve: a line or circle exactly, any other curve
   * sampled to within `tolerance` mm (GCPnts_QuasiUniformDeflection is not bound here, so evenly in its parameter,
   * 64 points or more for a long edge: FITTED).
   */
  faceOutline(id: string, fps: FaceFingerprint[], tolerance = 0.01): EngineMethods["faceOutline"]["result"] {
    const oc = this.oc;
    const E = this.E();
    const s = this.shape(id);
    const faces = this.unique(s, E.TopAbs_FACE);
    const fits = faces.map((f, index) => ({ ...this.describe(f).fingerprint, index, bbox: [[0, 0, 0], [0, 0, 0]] as [Vec3, Vec3] }));
    const m = matchFaces(fps, fits);
    if (!m?.length) throw new Error("that face isn't on the body any more");
    if (m.length > 1) throw new Error(`that ref is ${m.length} faces; a DXF is of one flat face`);
    const face = faces[m[0]!.index]!;
    const d = this.describe(face);
    if (d.fingerprint.surface !== "plane") throw new Error(`that face isn't flat (it's ${d.fingerprint.surface === "cylinder" ? "round" : "curved"}); a DXF is of a flat face`);
    void tolerance;
    const out = this.wiresOf(face);
    return { plane: { origin: d.geometry.type === "plane" ? d.geometry.origin : d.fingerprint.centroid, normal: d.fingerprint.normal! }, area: d.fingerprint.area, wires: out };
  }

  /** A held shape where `t` puts it: a new location on the same geometry (BRepBuilderAPI_Transform, theCopyGeom false). */
  private placed(p: PlacedShape): O {
    const s = this.shape(p.shape);
    const t: Transform | undefined = p.transform;
    if (!t) return s;
    const [x, y, z, w] = t.rotate;
    const n = Math.hypot(x, y, z, w) || 1;
    const [qx, qy, qz, qw] = [x / n, y / n, z / n, w / n];
    const [tx, ty, tz] = t.translate;
    // The quaternion's rotation matrix, then the translation (format.ts: rotate first, then translate).
    const tr = new this.oc.gp_Trsf();
    tr.SetValues(
      1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy - qz * qw), 2 * (qx * qz + qy * qw), tx,
      2 * (qx * qy + qz * qw), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz - qx * qw), ty,
      2 * (qx * qz - qy * qw), 2 * (qy * qz + qx * qw), 1 - 2 * (qx * qx + qy * qy), tz,
    );
    return new this.oc.BRepBuilderAPI_Transform(s, tr, false, false).Shape();
  }

  private box(s: O): [Vec3, Vec3] {
    const b = new this.oc.Bnd_Box();
    this.oc.BRepBndLib.Add(s, b, false);
    return [this.xyz(b.CornerMin()), this.xyz(b.CornerMax())];
  }

  /**
   * Where two placed shapes overlap: BRepAlgoAPI_Common (OCCT 8.0 BRepAlgoAPI_Common.hxx: the common part of
   * two arguments) and its volume (BRepGProp::VolumeProperties); when there is none, how far apart they are
   * (BRepExtrema_DistShapeShape, Value: the minimum distance). Boxes first: shapes whose boxes are more than
   * `near` apart skip both (they say `apart` instead).
   */
  overlap(pairs: OverlapPair[], near = 1, mesh = false): { pairs: OverlapAnswer[]; ms: number } {
    const oc = this.oc;
    const t0 = performance.now();
    const r = (v: number) => +v.toFixed(9);
    const out = pairs.map((p): OverlapAnswer => {
      const t1 = performance.now();
      const A = this.placed(p.a), B = this.placed(p.b);
      const [a0, a1] = this.box(A), [b0, b1] = this.box(B);
      const apart = Math.max(0, ...[0, 1, 2].map((i) => Math.max(b0[i]! - a1[i]!, a0[i]! - b1[i]!)));
      const ms = () => +(performance.now() - t1).toFixed(3);
      if (apart > near) return { volume: 0, area: 0, apart: r(apart), ms: ms() };
      const op = new oc.BRepAlgoAPI_Common(A, B, this.range());
      if (!op.IsDone()) throw new Error("the overlap couldn't be computed (BRepAlgoAPI_Common failed)");
      const C = op.Shape();
      const volume = this.gprops(C, "volume").Mass();
      if (volume > 1e-9) {
        const area = this.gprops(C, "area").Mass();
        const bbox = this.box(C).map((v) => v.map(r)) as [Vec3, Vec3];
        const m = mesh ? this.meshOf(C, 0.05, 0.3) : undefined;
        op.delete?.();
        return { volume: r(volume), area: r(area), bbox, distance: 0, ...(m ? { mesh: m } : {}), ms: ms() };
      }
      op.delete?.();
      const d = new oc.BRepExtrema_DistShapeShape(A, B);
      if (!d.IsDone()) throw new Error("the distance couldn't be computed (BRepExtrema_DistShapeShape failed)");
      const distance = d.Value();
      d.delete?.();
      return { volume: 0, area: 0, distance: r(distance), ms: ms() };
    });
    return { pairs: out, ms: +(performance.now() - t0).toFixed(3) };
  }

  private meshOf(s: O, lin = 0.1, ang = 0.5, normals = false): Mesh {
    const oc = this.oc;
    new oc.BRepMesh_IncrementalMesh(s, lin, false, ang, false);
    const position: number[] = [], index: number[] = [], faces: Mesh["faces"] = [], normal: number[] = [];
    for (const ex = new oc.TopExp_Explorer(s, this.E().TopAbs_FACE, this.E().TopAbs_SHAPE); ex.More(); ex.Next()) {
      const face = oc.TopoDS.Face(ex.Current());
      const loc = new oc.TopLoc_Location();
      const tr = oc.BRep_Tool.Triangulation(face, loc, 0);
      if (!tr || tr.isNull?.()) continue;
      const base = position.length / 3, trsf = loc.Transformation();
      for (let i = 1; i <= tr.NbNodes(); i++) {
        const p = tr.Node(i).Transformed(trsf);
        position.push(p.X(), p.Y(), p.Z());
      }
      const rev = face.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED;
      if (normals) {
        // Nodal normals from the face's surface (BRepLib_ToolTriangulatedShape::ComputeNormals, as OCCT's own
        // viewers do), turned with the face's location and flipped for a reversed face, so they point out.
        oc.BRepLib_ToolTriangulatedShape.ComputeNormals(face, tr);
        for (let i = 1; i <= tr.NbNodes(); i++) {
          const n = tr.Normal(i).Transformed(trsf);
          const k = rev ? -1 : 1;
          normal.push(k * n.X(), k * n.Y(), k * n.Z());
        }
      }
      const first = index.length / 3;
      for (let i = 1; i <= tr.NbTriangles(); i++) {
        const T = tr.Triangle(i);
        const p = T.Value(1) - 1 + base, q = T.Value(2) - 1 + base, r = T.Value(3) - 1 + base;
        if (rev) index.push(p, r, q); else index.push(p, q, r);
      }
      faces.push({ first, last: index.length / 3 - 1 });
    }
    return { position, index, faces, ...(normals ? { normal } : {}) };
  }

  exportStep(id: string, transform?: Transform): string {
    const oc = this.oc;
    const w = new oc.STEPControl_Writer();
    const st = w.Transfer(this.placed({ shape: id, ...(transform ? { transform } : {}) }), oc.STEPControl_StepModelType.STEPControl_AsIs, true, this.range());
    if (st !== oc.IFSelect_ReturnStatus.IFSelect_RetDone) throw new Error("STEP export: the shape couldn't be transferred");
    const path = `/export-${id}.step`;
    w.Write(path);
    const text = oc.FS.readFile(path, { encoding: "utf8" }) as string;
    oc.FS.unlink(path);
    return text;
  }

  release(ids: string[]): number {
    let n = 0;
    for (const id of ids) {
      const s = this.shapes.get(id);
      if (!s) continue;
      this.shapes.delete(id);
      s.delete?.();
      n++;
    }
    return n;
  }

  handle(method: string, params: Record<string, unknown>): unknown {
    switch (method) {
      case "info": return this.info();
      case "pad": return this.pad(params as unknown as EngineMethods["pad"]["params"]);
      case "build": try { return this.build(params as unknown as EngineMethods["build"]["params"]); } finally { this.pieces = false; } // pads and imports outside a build stay one solid
      case "props": return this.props(this.shape(String(params.shape)));
      case "tessellate": return this.tessellate(String(params.shape), params.linearDeflection as number | undefined, params.angularDeflection as number | undefined, params.normals === true);
      case "exportStep": return { step: this.exportStep(String(params.shape), params.transform as Transform | undefined) };
      case "release": return { released: this.release((params.shapes as string[]) ?? []) };
      case "load": return this.load(String(params.step));
      case "overlap": return this.overlap((params.pairs as OverlapPair[]) ?? [], params.near as number | undefined, params.mesh === true);
      case "shapes": return { count: this.shapes.size };
      case "forget": return { forgotten: this.forget() };
      case "mass": return this.mass(String(params.shape));
      case "faceOutline": return this.faceOutline(String(params.shape), (params.faces as FaceFingerprint[]) ?? [], params.tolerance as number | undefined);
      case "flatPattern": return this.flatPattern(params as unknown as EngineMethods["flatPattern"]["params"]);
      case "routeSweep": return this.routeSweep(params as unknown as EngineMethods["routeSweep"]["params"]);
      case "hlr": return hlr(this.oc, ((params.shapes as string[]) ?? []).map((id) => this.shape(id)), params as unknown as EngineMethods["hlr"]["params"]);
      case "test.busy":
        // Only for the crash tests: hold the worker for a while, the way a long boolean would.
        if (process.env.NIULANG_ENGINE_TEST !== "1") break;
        for (const until = Date.now() + Number(params.ms ?? 10_000); Date.now() < until; );
        return { ok: true };
    }
    throw new Error(`the engine has no method "${method}"`);
  }
}

/** The ref id a feature's face gets (same scheme as @niulang/core `featureRefId`, D0030, D0032). */
function featureRef(feature: string, role: "start" | "end" | "side" | "edge" | "face", element?: string): string {
  return featureRefId(feature, role, element);
}

async function main() {
  const t0 = performance.now();
  const engine = new OcctEngine(await load());
  const info = engine.info();
  send({ type: "ready", protocol: PROTOCOL, title: `${info.build}, OCCT ${info.occt}`, lines: [`engine: ${info.engine}`, `build: ${info.build}`, `OCCT ${info.occt}`, `engine protocol ${info.protocol}`, `loaded in ${Math.round(performance.now() - t0)} ms`] });
  const rl = createInterface({ input: process.stdin });
  rl.on("line", (line) => {
    let msg: { type?: string; id?: string; method?: string; params?: Record<string, unknown> };
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg.type === "stop") process.exit(0);
    if (msg.type !== "request" || !msg.id) return; // "cancel": requests run to the end; the runner restarts a worker that won't answer
    const id = msg.id;
    let last = 0;
    engine.progress = (text, fraction) => {
      const now = performance.now();
      if (now - last < 250) return;
      last = now;
      send({ type: "progress", id, text, ...(fraction !== undefined ? { fraction } : {}) });
    };
    try {
      send({ type: "result", id: msg.id, result: engine.handle(String(msg.method), msg.params ?? {}) });
    } catch (e) {
      const m = e instanceof Error ? e.message : typeof e === "number" ? `OCCT error (${e})` : String(e);
      send({ type: "error", id: msg.id, message: m });
    }
  });
  rl.on("close", () => process.exit(0));
}

main().catch((e) => {
  process.stderr.write(`engine worker failed to start: ${e instanceof Error ? e.stack : String(e)}\n`);
  process.exit(1);
});
