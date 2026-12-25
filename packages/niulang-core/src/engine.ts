/**
 * Niulang's engine interface (Niulang D0022 §4, D0023): the only way anything
 * in Niulang reaches a geometry kernel. Portable: types and pure helpers, no
 * engine code. Every engine (the WebAssembly OCCT worker today, our own native
 * C++ worker some day) speaks these messages and passes the same tests.
 *
 * Rules that keep engines swappable:
 *  - **Shapes are ids held by the worker** ("s1", "s2", …). Nothing outside a
 *    worker ever holds a kernel object or names a kernel class.
 *  - **Plain data in and out**: sketch JSON, numbers, meshes as number arrays,
 *    STEP as text, face lists with fingerprints. JSON over a line protocol
 *    (Zhinü's jobs.ts `qixi-worker/1`), so a worker could live on another
 *    machine later.
 *  - **Ids die with the worker.** After a crash or restart, old ids are
 *    unknown and calls on them fail with `unknown shape`; callers rebuild
 *    from the feature tree (which is the source of truth, D0005 §1).
 */
import type { FaceFingerprint, RefGeometry, Transform, Vec3 } from "./format.ts";
import type { EdgePick, StepResult } from "./features.ts";
import type { ExternalGeometry, Sketch, SketchPlane } from "./sketch.ts";
import type { Edge2, FlatEdge, FlatSection, SheetPiece } from "./sheet-metal.ts";
import type { RouteSegment } from "./route.ts";
import type { FramePiece } from "./frame.ts";

/** Bumped when a message below changes shape (Zhinü D0013); a worker says which it speaks in `info`. */
export const ENGINE_PROTOCOL_VERSION = 13; // 13: `build`'s lofts to a point, along guides and leaving square; sweeps along several sketches or points, twisting, growing or following a guide; pads and pockets `onto` a curved face; thickens of a loose surface, both ways or as an offset surface; trims that `extend` (Niulang 0241; batch 43 n10); 12: `build`'s pads and pockets to the next or a chosen face and tapered, whole-body direct edits and patterns, planes and axes by picked faces and edges, a boolean join that starts a body, failures that name the edge or face (Niulang 0240; batch 43 n9); 11: `hlr` views take `cuts` (section planes, broken-out pockets) and answer `faces`, the cut material to hatch (Niulang 0245; batch 43 n3); 10: `flatPattern` takes `body` + `sections` (cut-outs made after the sheet features unfolded from the finished body, Niulang D0207; batch 22 item L); 9: `build` takes `sheet` steps and `flatPattern` (sheet metal, Niulang D0185, D0186; batch 21 item G); 8: `hlr` (hidden-line views for drawings, Niulang D0174; batch 20 item E, renumbered at the merge); 7: `mass` (centre of mass, inertia) and `faceOutline` (a flat face's edges, for DXF) (Niulang D0166, D0167); 6: `build` timings and its prefix cache, `forget` (Niulang D0113; "4" on niulang-speed's branch, renumbered at the batch-16 merge); 5: body edges in sketches: `build` takes `project` (EdgeProjection) and answers `sketches` (re-solved pad/pocket sketches) and `projected`; a pad/pocket step's prism takes every region of its sketch (Niulang D0093, D0095; "4" on sketch-regions' branch, renumbered at the batch-16 merge); 4: `load` (a STEP as a shape) and `overlap` (where placed shapes overlap: BRepAlgoAPI_Common volume, BRepExtrema distance; Niulang D0090); 2: `build` (a body's features in order, Niulang D0031, D0034); 3: `imported` and `direct` steps (D0049)

export type ShapeId = string;

export interface EngineInfo {
  protocol: number;
  /** e.g. "occt-wasm". */
  engine: string;
  /** e.g. "replicad-opencascadejs 1.2.1 (single-threaded)". */
  build: string;
  /** OCCT version the build is made from, e.g. "8.0". */
  occt?: string;
  /**
   * The messages this engine answers, when it answers only some (batch 41 o1, Niulang 0239: the native worker while
   * its port is partial; additive, an engine without it answers every message). The host sends it only these.
   */
  methods?: string[];
  /**
   * The build steps (`BuildStep` ops) this engine builds, when it builds only some (batch 41 o2, Niulang 0239; additive):
   * the host sends it a build only when every step's op is in this list.
   */
  buildOps?: string[];
}

/**
 * How far and which way to pad, after FreeCAD's `PartDesign::Pad` (FreeCAD
 * 1.1.4 src/Mod/PartDesign/App/FeaturePad.cpp, `Pad::Pad`, property names
 * SideType / Length / Length2 / Reversed). How it ends and leans besides: `PadEnding` (a build's steps only).
 */
export interface PadParams {
  /** Along the sketch normal, mm. */
  length: number;
  /** "two-sides" only: the length on the other side, mm. */
  length2?: number;
  /** FreeCAD's SideType: "One side" | "Two sides" | "Symmetric". Default one side. */
  sideType?: "one-side" | "two-sides" | "symmetric";
  /** Pad the other way (FreeCAD's Reversed). */
  reversed?: boolean;
}

/**
 * How a build's pad or pocket ends and leans (protocol 12, Niulang 0240). `upTo`: the target face's ref ("up-to-face");
 * `taper` degrees, positive wider away from the sketch (holes too), `taper2` the second side's (absent: `taper`).
 */
export interface PadEnding {
  upTo?: string;
  taper?: number;
  taper2?: number;
  /** Protocol 13 (Niulang 0241): laid on this curved face (its ref), `length` thick or deep. */
  onto?: string;
}

/** A plane or axis picked on the body (protocol 12): resolved on the body as it is just before the step. */
export interface PickedAxis { axisRef?: string; axisEdge?: EdgePick }

export interface ShapeProps {
  /** mm³ (positive for a valid solid). */
  volume: number;
  /** mm². */
  area: number;
  solids: number;
  faces: number;
  edges: number;
  vertices: number;
  bbox: [Vec3, Vec3];
  /** BRepCheck's verdict. */
  valid: boolean;
}

/** What a face of a feature's result is, from the kernel's history (Niulang D0030). */
export interface GeneratedFace {
  /** "start": the cap on the sketch side; "end": the far cap; "side": swept from one sketch element. */
  role: "start" | "end" | "side";
  /** For a side: the sketch element it was swept from. */
  element?: string;
  /** Exact (from the kernel's surface, not a mesh). */
  fingerprint: FaceFingerprint;
  geometry: RefGeometry;
}

export interface PadResult {
  shape: ShapeId;
  props: ShapeProps;
  faces: GeneratedFace[];
  /** The direction the pad went (unit) and the signed distances along it of its two caps from the sketch plane. */
  direction: Vec3;
  extent: [number, number];
}

export interface Mesh {
  /** xyz triples, mm. */
  position: number[];
  /** Triangle vertex indices. */
  index: number[];
  /** Per B-rep face: first and last triangle (inclusive), in the order faces are explored. */
  faces: { first: number; last: number }[];
  /** Per-node normals from each face's surface (xyz triples), when asked for (`normals`, D0113). */
  normal?: number[];
}

/** What `mass` answers (per unit density). */
export interface MassResult {
  volume: number;
  area: number;
  centre: Vec3;
  /** Symmetric 3×3, rows x y z, about the centre of mass along the model axes; diagonal Ixx Iyy Izz, off-diagonal the products (−∫xy dV, OCCT's sign). mm⁵. */
  inertia: [Vec3, Vec3, Vec3];
}

/** One edge of a face's outline in model space. */
export type OutlineEdge =
  | { type: "line"; from: Vec3; to: Vec3 }
  /** A whole circle (no `from`), or an arc from `from` to `to` counter-clockwise about `normal`. */
  | { type: "circle"; center: Vec3; normal: Vec3; radius: number; from?: Vec3; to?: Vec3 }
  | { type: "polyline"; points: Vec3[] };

export interface FaceOutline {
  /** The face's plane: a point on it (its centroid) and its outward normal. */
  plane: { origin: Vec3; normal: Vec3 };
  area: number;
  /** Wires, outer first; each its edges. */
  wires: OutlineEdge[][];
}

/** The messages: method name → params and result. */
export interface EngineMethods {
  info: { params: Record<string, never>; result: EngineInfo };
  pad: { params: { sketch: Sketch } & PadParams; result: PadResult };
  props: { params: { shape: ShapeId }; result: ShapeProps };
  /** `normals`: also each node's normal from its face (for the 3D view, Niulang D0113). */
  tessellate: { params: { shape: ShapeId; linearDeflection?: number; angularDeflection?: number; normals?: boolean }; result: Mesh };
  /** `transform`: written where an assembly places it (Niulang D0212, batch 22 M; additive). */
  exportStep: { params: { shape: ShapeId; transform?: Transform }; result: { step: string } };
  release: { params: { shapes: ShapeId[] }; result: { released: number } };
  /** Build a body from its features in order (Niulang D0031): one call, the shapes stay in the worker. */
  build: { params: { steps: BuildStep[]; project?: EdgeProjection }; result: BuildResult };
  /** A STEP's solids as one shape held by the worker (protocol 4; for the clash check, Niulang D0090). */
  load: { params: { step: string }; result: { shape: ShapeId; props: ShapeProps } };
  /**
   * Where placed shapes overlap (protocol 4, Niulang D0090): per pair, the common solid's volume and area
   * (BRepAlgoAPI_Common), and when they don't overlap the gap between them (BRepExtrema_DistShapeShape), up to
   * `near` mm (pairs whose boxes are further apart than that only say so). `mesh`: the common solid's
   * triangles in assembly mm, to draw it lit red. Classifying (clash / touching / clear) is the caller's
   * (@niulang/core clash.ts), so every engine reports the same way.
   */
  overlap: { params: { pairs: OverlapPair[]; near?: number; mesh?: boolean }; result: { pairs: OverlapAnswer[]; ms: number } };
  /** How many shapes the worker holds (for tests and the session map). */
  shapes: { params: Record<string, never>; result: { count: number } };
  /**
   * Mass properties of a held shape (protocol 7, Niulang D0166), per unit density (density 1: mass = volume):
   * BRepGProp::VolumeProperties, its CentreOfMass, and the inertia tensor about the centre of mass along the model
   * axes from GProp_GProps::MomentOfInertia about six axes (the bindings don't give MatrixOfInertia). mm, mm³, mm⁵.
   */
  mass: { params: { shape: ShapeId }; result: MassResult };
  /**
   * A flat face's edges (protocol 7, Niulang D0167), found by fingerprint (matchFaces), in model mm: lines and
   * circles / arcs exactly (BRepAdaptor_Curve), anything else as a polyline. The outer wire first.
   */
  faceOutline: { params: { shape: ShapeId; faces: FaceFingerprint[]; tolerance?: number }; result: FaceOutline };
  /** Drop the build cache (Niulang D0113): every build after starts from the first feature again. */
  forget: { params: Record<string, never>; result: { forgotten: number } };
  /** Hidden-line views of shapes for a drawing (protocol 7, Niulang D0174): per view its 2D lines in model mm. */
  hlr: { params: HlrParams; result: HlrResult };
  /**
   * A cable route's solid (Qixi Q0025, batch 33 n1): a round profile of each branch's diameter swept along its
   * centreline (lines and round corners, route.ts `routeGeometry`), and a ball at each breakout; fused into one
   * solid (or a compound if the fuse fails). Held like any shape: tessellate, exportStep, release.
   */
  routeSweep: { params: { branches: { id: string; segments: RouteSegment[]; diameter: number }[]; joints?: { id: string; at: Vec3; diameter: number }[] }; result: { shape: ShapeId; props: ShapeProps; branches: number } };
  /**
   * A sheet's flat pattern (protocol 9, Niulang D0186): the faces of `add` (flat mm, z = 0) joined, `cut` taken out,
   * merged where they meet (UnifySameDomain); its outline as `faceOutline` gives one (z dropped), its area and box.
   */
  /**
   * Protocol 10 (Niulang D0207): with `body` and `sections`, the pieces are read from that finished body instead of
   * `add` (each section's material, mapped flat), so holes, notches and rounded corners made after the sheet features
   * are in it; `cut` is still taken out.
   */
  flatPattern: { params: { add: Edge2[][]; cut: Edge2[][]; body?: ShapeId; sections?: FlatSection[] }; result: { wires: FlatEdge[][]; area: number; bbox: [[number, number], [number, number]] } };
}
export type EngineMethod = keyof EngineMethods;

/** A shape where the assembly puts it. */
export interface PlacedShape {
  shape: ShapeId;
  transform?: Transform;
}

export interface OverlapPair {
  a: PlacedShape;
  b: PlacedShape;
}

export interface OverlapAnswer {
  /** mm³ of the common solid (0 when they only touch or are apart). */
  volume: number;
  /** mm² of the common solid's surface. */
  area: number;
  /** The common solid's box (assembly mm), when there is one. */
  bbox?: [Vec3, Vec3];
  /** The shortest distance between them, mm (0 when they touch or overlap); absent when their boxes are further apart than `near`. */
  distance?: number;
  /** When `distance` is absent: their boxes are at least this far apart, mm. */
  apart?: number;
  mesh?: Mesh;
  /** How long this pair took in the worker, ms. */
  ms: number;
}

/** An engine as callers see it: one async call per message. */
/** Why the native engine, though there, isn't used, in words for the person (batch 44 E, Niulang 0239). */
export interface EngineProblem {
  kind: "outdated" | "not-started" | "stopped";
  /** What is wrong and what it means for them. */
  text: string;
  /** What to do about it. */
  fix: string;
}

export interface Engine {
  /**
   * `onProgress`: what a long call is doing (batch 33 c4: a build says which feature, and which copy of a pattern), as
   * the worker reports it; the same text shows on the call's job in the session's job list.
   */
  call<M extends EngineMethod>(method: M, params: EngineMethods[M]["params"], opts?: { by?: string; label?: string; timeoutMs?: number; onProgress?: (p: { fraction?: number; text?: string }) => void }): Promise<EngineMethods[M]["result"]>;
  /** Stop the worker (it starts again on the next call). */
  close(): void;
  /** Stop it only if no call is running; true when stopped (Qixi Q0055: Niulang's helpers stop after a long idle). */
  closeIfIdle?(): boolean;
  /**
   * Whether the native engine can be used, asking it if nobody has yet (never starts the WebAssembly one); undefined
   * when it can, or when there is none here or it is turned off (nothing is wrong then).
   */
  checkNative?(): Promise<EngineProblem | undefined>;
  /** The same as known now, without asking. */
  nativeProblem?(): EngineProblem | undefined;
}

/**
 * The pad's two cap positions along its direction, measured from the sketch
 * plane (FreeCAD 1.1.4 FeatureExtrude.cpp, `FeatureExtrude::buildExtrusion`):
 * one side: [0, L]; symmetric: [−L/2, L/2]; two sides: [−L2, L]. Reversed
 * flips the direction, not these numbers. A total length under
 * Precision::Confusion (1e-7) is FreeCAD's "Cannot create a pad with a total
 * length of zero."
 */
export function padExtent(p: PadParams): [number, number] {
  const L = p.length, L2 = p.length2 ?? 0;
  const side = p.sideType ?? "one-side";
  if (!Number.isFinite(L) || (side === "two-sides" && !Number.isFinite(L2))) throw new Error("pad length must be a number");
  const [a, b]: [number, number] = side === "symmetric" ? [-L / 2, L / 2] : side === "two-sides" ? [-L2, L] : [0, L];
  if (Math.abs(b - a) < 1e-7) throw new Error("Cannot create a pad with a total length of zero.");
  // A negative total (FreeCAD allows negative lengths) pads the other way: same solid as the swapped caps.
  return a <= b ? [a, b] : [b, a];
}

/** A helix path (Niulang D0147): pitch, height, radius (mm), hand, the axis and where it starts (`xDir`). */
export interface HelixParams {
  pitch: number;
  height: number;
  radius: number;
  leftHanded?: boolean;
  axis: { origin: Vec3; dir: Vec3 };
  xDir: Vec3;
}

/** A revolve's or groove's numbers (Niulang D0143): the axis in model space (mm), degrees. */
export interface RevolveParams {
  /** Absent only when the axis is picked on the body (`PickedAxis`, protocol 12). */
  axis?: { origin: Vec3; dir: Vec3 };
  angle: number;
  angle2?: number;
  sideType?: "one-side" | "two-sides" | "symmetric";
  reversed?: boolean;
}

/**
 * One feature as the engine builds it (Niulang D0031, D0034): plain data, the sketch inline, refs by id. The
 * engine names every face of the result after the refs the features make (D0030, D0032): `refPrefix` is
 * the feature's id, so a pad's faces are `ref-<id>-start`, `-end`, `-side-<element>` and a fillet's or
 * chamfer's `ref-<id>-e<k>` (its k-th edge pick, from 1).
 */
export type BuildStep = { id: string; skip?: "suppressed" | "rolled-back" | "pending-delete" } & (
  | ({ op: "pad"; sketch: Sketch; type?: "length" | "to-next" | "up-to-face" } & PadParams & PadEnding)
  | ({ op: "pocket"; sketch: Sketch; type?: "length" | "through-all" | "to-next" | "up-to-face" } & PadParams & PadEnding)
  /**
   * A revolve or groove (v4, Niulang D0143): the sketch turned about `axis` (sheet mm, the kb side resolves the
   * sketch's axis or line), `angle` degrees; faces named `ref-<id>-start`, `-end` (not on a full turn), `-side-<element>`.
   */
  | ({ op: "revolve"; sketch: Sketch } & RevolveParams & PickedAxis)
  | ({ op: "groove"; sketch: Sketch } & RevolveParams & PickedAxis)
  /** A shell (Niulang D0144): `faces` are ref ids left open, the wall `thickness` mm, inward unless `outward`. */
  | { op: "shell"; faces: string[]; thickness: number; outward?: boolean }
  /** A loft (Niulang D0145) through the sections in order; faces `ref-<id>-start` / `-end`, `-side-<element of the first section>`. */
  /**
   * Protocol 13 (Niulang 0241): the first or last section may be one point; `guides` the sides follow, `squareStart` /
   * `squareEnd` how strongly an end is square to its section (skin.ts `loftSkin`).
   */
  | { op: "loft"; sections: Sketch[]; ruled?: boolean; closed?: boolean; subtractive?: boolean; guides?: Sketch[]; squareStart?: number; squareEnd?: number }
  /** Holes (Niulang D0150): at each point, along `dir`, the diameter `depth` deep (absent: through all), with a counterbore or countersink. */
  | { op: "hole"; at: Vec3[]; dir: Vec3; diameter: number; depth?: number; counterbore?: { diameter: number; depth: number }; countersink?: { diameter: number; angle: number } }
  /**
   * A boolean with other bodies (Niulang D0149): their STEP texts (the engine has no files). A join with nothing before it
   * starts the body as a copy of the first (protocol 12): `names` are that body's refs, found on it by geometry and named
   * `ref-<id>-<that ref without "ref-">`.
   */
  | { op: "boolean"; operation: "join" | "subtract" | "intersect"; tools: string[]; names?: Record<string, FaceFingerprint[]> }
  /** A split (batch 20, Niulang D0155): the body cut by the plane, the side the normal points to kept ("front") or the other ("back"); the cut face `ref-<id>-cut`. */
  | { op: "split"; plane: { origin: Vec3; normal: Vec3 }; keep: "front" | "back"; /** Start from this STEP's solid instead (another body's shape before its split: this body is its other side). */ base?: string }
  /** A draft (Niulang D0148): faces (ref ids) tilted `angle`° from the neutral plane, along `pull`. */
  | { op: "draft"; faces: string[]; angle: number; pull: Vec3; neutral: { origin: Vec3; normal: Vec3 } }
  /** A sweep (Niulang D0147): `profile`'s region along `path`; faces `ref-<id>-start` / `-end` / `-side-<profile element>`. */
  /** Protocol 13 (Niulang 0241): `paths` joined end to end with `path`, or a curve through `points`; `twist` degrees, `endScale`, or a `guide` (skin.ts `sweepSkin`). */
  | { op: "sweep"; profile: Sketch; path?: Sketch; helix?: HelixParams; subtractive?: boolean; paths?: Sketch[]; points?: Vec3[]; twist?: number; endScale?: number; guide?: Sketch }
  /** A pattern (Niulang D0146): `features` (ids of earlier steps) again at each place; model-space vectors. */
  /** v5 (Niulang D0171): "curve" along `path` (`align` turns copies with its tangent), "table" at `positions` (offsets). */
  | { op: "pattern"; pattern: "linear" | "polar" | "mirror" | "curve" | "table"; features: string[]; /** The body so far, instead of features (protocol 12). */ whole?: boolean; path?: Sketch; align?: boolean; positions?: Vec3[]; occurrences: number; direction?: Vec3; length?: number; axis?: { origin: Vec3; dir: Vec3 }; axisRef?: string; axisEdge?: EdgePick; angle?: number; plane?: { origin: Vec3; normal: Vec3 }; planeRef?: string }
  /** `radius2`: variable radius (Niulang D0169), `radius` at the end nearer `from` (else the edge's start). */
  | { op: "fillet"; edges: EdgePick[]; radius: number; radius2?: number; from?: Vec3 }
  /** A face-to-face fillet (Niulang D0169): faces ref ids; the round's face is named `ref-<id>-e1`. */
  | { op: "face-fillet"; faces: [string, string]; radius: number }
  /** A rib (Niulang D0170): `sketch` open lines / arcs; faces `ref-<id>-side-<element>` (the two faces along each element), `-start` / `-end` (the plane faces). */
  | { op: "rib"; sketch: Sketch; thickness: number; side: "both" | "first" | "second"; flip?: boolean }
  /** A thickened face (Niulang D0170): faces ref ids; the layer's far face named `ref-<id>-end`. */
  /** Protocol 13 (Niulang 0241): `surface` a loose sheet instead of faces (used up); `side` both; `result` "surface": only the offset copy, a sheet under this id. */
  | { op: "thicken"; faces: string[]; thickness: number; side: "out" | "in" | "both"; surface?: string; result?: "solid" | "surface" }
  /**
   * Sheet metal (batch 21 item G, Niulang D0185): the panels and bends a base or edge flange adds (sheet-metal.ts works
   * them out from the features), joined to the body, reliefs cut; faces `ref-<id>-side-<name>` as each piece names them.
   * `error`: the feature couldn't be laid out (in words); the step fails with it.
   */
  | { op: "sheet"; pieces: SheetPiece[]; error?: string }
  /**
   * A frame's bars (batch 44 n4, Niulang 0254; frame.ts lays them out): each a solid of its own, side by side in the
   * body, faces `ref-<id>-side-<bar>-<face>`. A body with a frame may be several solids. Only the WebAssembly engine has it
   * (a build with a step the native one doesn't know goes to it, index.ts), so the protocol is unchanged.
   */
  | { op: "frame"; pieces: FramePiece[]; error?: string }
  | { op: "chamfer"; edges: EdgePick[]; chamferType: "equal" | "two-distances" | "distance-angle"; size: number; size2?: number; angle?: number; flip?: boolean }
  /** A STEP's solids as one (its text, not a path: the engine has no files); `names` found on it by geometry (D0049). */
  | { op: "imported"; step: string; names?: Record<string, FaceFingerprint[]> }
  /** A direct edit (direct.ts): `kind` is the op, `faces` ref ids, `params` its numbers and the server's `seed`. */
  | { op: "direct"; kind: string; faces: string[]; params: Record<string, unknown> }
  /**
   * Surfaces (batch 21 item F, Niulang D0179–D0181): open sheets kept beside the solid by the id of the step that made
   * them (a trim's result under the trimmed surface's id). Extrude / revolve: faces `ref-<id>-side-<element>`; fill and
   * ruled: `ref-<id>-face`; knit sews `surfaces` into a solid joined to (or cut from) the body, or one sheet (`solid` false).
   */
  | ({ op: "surface-extrude"; sketch: Sketch } & PadParams)
  | ({ op: "surface-revolve"; sketch: Sketch } & RevolveParams & PickedAxis)
  | { op: "fill"; edges: EngineCurve[] }
  | { op: "ruled"; curves: [EngineCurve, EngineCurve]; orientation?: "auto" | "forward" | "reversed" }
  /**
   * Boundary surface (batch 22 item K, Niulang D0203): 3 or 4 curves meeting end to end, one B-spline face (GeomFill's
   * stretched / Coons / curved poles), `ref-<id>-face`.
   */
  | { op: "boundary"; curves: EngineCurve[]; style: "coons" | "stretched" | "curved" }
  /**
   * Trim by another surface (`by`) or by a solid (Niulang D0205): `solid` "self" is the body's solid as built so far, a
   * STEP's text another body's; then `keep` inside / outside, or the piece nearest `at`. `extend` (protocol 13, Niulang
   * 0241): larger instead, by this many mm past the open edge nearest `at` (all of them without).
   */
  | { op: "trim"; surface: string; by?: string; solid?: string; at?: Vec3; remove?: boolean; keep?: "inside" | "outside"; extend?: number }
  | { op: "knit"; surfaces: string[]; tolerance?: number; solid?: boolean; operation?: "join" | "cut" }
);

/**
 * A curve for a surface (Niulang D0180): a sketch's profile, or the open edges of a surface built earlier (the loop nearest
 * `near`); a fill meets that surface with `continuity` (Niulang D0204: G1 tangent, G2 curvature too; C0 the default).
 */
export type EngineCurve = { sketch: Sketch } | { surface: string; near?: Vec3; continuity?: "C0" | "G1" | "G2" };

/**
 * Body edges to project into a sketch plane (Niulang D0095): taken off the body as it is just before the feature
 * `before` (as a sketch that a later feature uses would see it), or off the result when `before` isn't built.
 */
export interface EdgeProjection {
  edges: EdgePick[];
  plane: SketchPlane;
  before?: string;
}

/** A named face set of the result: every face a ref stands for now (several when a boolean split it). */
export interface NamedFaces {
  ref: string;
  /** The feature that made it. */
  feature: string;
  faces: FaceFingerprint[];
  geometry: RefGeometry;
  /** Other refs naming one of the same faces (two faces merged into one). */
  sharedWith?: string[];
}

export interface BuildResult {
  /** The last good solid (absent when nothing was built); with open surfaces left (Niulang D0179), a compound of it and them. */
  shape?: ShapeId;
  /** Open surfaces left at the end (not knitted into the solid), by the id of the step that made them, and their face count. */
  surfaces?: { feature: string; faces: number; area: number }[];
  props?: ShapeProps;
  steps: StepResult[];
  /** Every name of the last good solid (refs whose faces are gone are left out: the caller marks them lost). */
  names: NamedFaces[];
  /** Faces of the result no feature named. */
  unnamed: number;
  /** For a feature that failed: the edges at fault (the ones it was given, a face's outline, a loose piece's), as polylines (mm), to draw dashed red. */
  failedEdges?: { feature: string; lines: Vec3[][] };
  /** Refs whose faces a direct edit took away on purpose (delete-faces), so they aren't "lost" by accident (D0049). */
  removed?: { ref: string; feature: string; owner: string }[];
  /**
   * Pad and pocket sketches whose body edges (external geometry, D0095) were projected again during the build and
   * the sketch re-solved: the sketch as built, for the caller to store.
   */
  sketches?: { feature: string; sketch: Sketch }[];
  /** The `project` edges, in order: each one's geometry in the plane, or why not. */
  projected?: ({ geometry: ExternalGeometry } | { error: string })[];
  /** How long the build took in the engine, per feature and stage (Niulang D0113). */
  timings?: BuildTimings;
}

/**
 * Where a build's time went in the engine (Niulang D0113), in ms. `features` in build order; a feature taken
 * from the engine's cache of earlier builds (the same steps up to it, D0113) says `cached` and costs ~0.
 * `stages` per feature: `op` (the OCCT operation: prism, boolean, fillet), `check` (one valid solid),
 * `names` (following refs through its history), `measure` (volume, face count). After the features:
 * `names` (every ref's fingerprints and geometry), `props` (the result's volume, area, counts, validity).
 */
export interface BuildTimings {
  total: number;
  features: { feature: string; ms: number; cached?: boolean; stages?: Record<string, number> }[];
  names: number;
  props: number;
}

/** One view to project (Niulang D0174): where the eye looks from (`dir`, toward the viewer) and the view's right (`xDir`). */
export interface HlrViewSpec {
  id: string;
  dir: Vec3;
  xDir: Vec3;
  /** Material taken away before the lines are made, in order (sections, broken-out sections; Niulang 0245). */
  cuts?: HlrCut[];
}

/**
 * One cut (Niulang 0245): everything on the `normal` side of the plane is taken away; with `inside` (a closed
 * polygon in the view's 2D coordinates, `normal` then the view's `dir`) only what lies inside it, a broken-out section.
 */
export interface HlrCut { origin: Vec3; normal: Vec3; inside?: [number, number][] }

export interface HlrParams {
  /** Shapes held by the worker, hidden-line removed together. */
  shapes: ShapeId[];
  views: HlrViewSpec[];
  /** Also the hidden lines (TechDraw's HardHidden; off by default there). */
  hidden?: boolean;
  /** Smooth (tangent) edges, default on (TechDraw's SmoothViz default). */
  smooth?: boolean;
}

/**
 * One line of a view, in the view's 2D coordinates (x = p·xDir, y = p·(dir × xDir), model mm). `sharp`: an
 * edge between faces that meet at an angle; `smooth`: between tangent faces; `outline`: a silhouette (a
 * cylinder's side). A circle or arc says its centre and radius.
 */
export interface HlrLine {
  kind: "sharp" | "smooth" | "outline";
  visible: boolean;
  pts: [number, number][];
  circle?: { c: [number, number]; r: number; full?: boolean };
  /** Set by the drawing, not the engine: the border of this broken-out section (Niulang 0245). */
  broken?: string;
}

/**
 * The material a cut goes through, per shape: its edges in the view's 2D coordinates (each a polyline, in no order;
 * inside is by the even-odd rule, so holes need no marking) and its true area (mm²).
 */
export interface HlrCutFace { cut: number; shape: number; area: number; edges: [number, number][][] }

export interface HlrView {
  id: string;
  lines: HlrLine[];
  box: [[number, number], [number, number]];
  /** Only for a view with `cuts`. */
  faces?: HlrCutFace[];
}
export interface HlrResult { views: HlrView[]; ms: number }
