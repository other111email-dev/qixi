/**
 * Features and bodies with history (Niulang D0029, D0031): what Niulang models. A part is an item whose
 * bodies are each an ordered list of features, kept as plain JSON next to the body (Niulang D0005 §1:
 * Niulang's own model is the source of truth; the STEP is its result, rebuilt from these):
 *
 *   <cell>/views/3d/sketches.json               sketch nodes (kind "sketch", sketch.ts, D0028)
 *   <cell>/views/3d/features.json               feature nodes (kind "feature") and one body tree per body
 *                                               (kind "body-tree": the order, the rollback mark, kind and history)
 *   <cell>/views/3d/derived/<body>.step         the result at the rollback mark (+ its .step.json body sidecar)
 *   <cell>/views/3d/refs.json                   named references, including the ones features made (D0030, D0032)
 *   (format.ts `cellFilePath` / `builtStepPath` say where; Qixi Q0008, kbSchemaVersion 6)
 *
 * Format v2 (D0031) is open for the whole modelling matrix (Niulang PLAN §5.2, history or direct × B-rep or
 * mesh): a body tree records its `bodyKind` ("brep", or "mesh": Niulang 0247) and whether it keeps `history`; a
 * feature takes a sketch, edges by named reference, or named faces (direct edits, batch 12 item 15).
 *
 * Format v3 (Niulang D0098): a feature keeps why it is there as history (`reasons`, oldest first: the first says
 * why it exists, later ones why it was changed; never overwritten) and a stable type name (`typeName`, "Pocket 2":
 * numbered per type in its body, given when it is made, kept when it is renamed, never reused), the way a schematic
 * keeps R1 while its value and role change.
 *
 * Portable (Zhinü D0019). Bump FEATURE_SCHEMA_VERSION with a migration for any change (Zhinü D0013):
 * `parseFeature` and `parseBodyTree` read v1 (batch 11's one-pad-per-body) and v2, and give v3. A v2 feature's
 * proposal reason becomes its first reason; its type name is given by `fillTypeNames` (it needs the body's order,
 * so the loader does it), and stored with the feature's next write.
 */
import { z } from "zod";
import { FaceFingerprint, Provenance } from "./format.ts";
import { SizeTolerance } from "./tolerance.ts";

/**
 * 1: a pad per body (D0029). 2: bodies with history, pocket, fillet, chamfer, reserved direct and imported features (D0031).
 * 3: `reasons` (a list kept as history) and `typeName` (Niulang D0098); body trees unchanged but read as v3 too.
 * 4: revolve and groove (batch 19 item 2, Niulang D0143), shell, loft, sweep and draft (item 3, D0144, D0145, D0147, D0148), patterns (D0146), booleans between bodies (D0149), holes (D0150); nothing else changed, so v3 reads as v4 unchanged.
 * 5: split (batch 20 item A, Niulang D0155); nothing else changed, so v3 and v4 read as v5 unchanged.
 * 6: `exprs` (batch 20 item C, Niulang D0164): a field's value written as an expression of the part's parameters, beside its number; v3–v5 read as v6 unchanged.
 * 7 (batch 20 item D, renumbered at the merge from its v5): variable-radius fillets (`radius2`, `from`, D0169), face-to-face fillets (D0169), ribs (D0170),
 * thickened faces (D0170), patterns along a curve and from a table (D0171); only additions, so v3–v6 read as v7 unchanged.
 * 8 (batch 21 item F, Niulang D0179–D0181): surfaces: `surface-extrude`, `surface-revolve`, `fill`, `ruled`, `trim`, `knit`
 * (open sheets kept in the body's history beside its solid until a knit sews them into it); a ref role `face` (the one
 * face of a fill or ruled surface). Only additions, so v3–v7 read as v8 unchanged.
 * 9 (batch 21 item G, Niulang D0184; "8" on its branch, renumbered at the merge: item F took v8): sheet metal, base flanges and edge flanges (D0185); only additions, so v3–v8 read as v9 unchanged.
 * 10 (batch 22 item K, Niulang D0203–D0205; the coordinator renumbers if item L bumped too): `boundary` surfaces (Coons,
 * stretched, curved, from 3 or 4 curves); a curve from a surface may ask the fill to meet that surface tangent (G1) or
 * with matching curvature (G2), `continuity`; a trim `by` a body (its solid: this body's so far, or another body's) with
 * `keep` inside / outside, and `at` optional there. Only additions, so v3–v9 read as v10 unchanged.
 * 11 (batch 22 item L, "10" on its branch, renumbered at the merge; Niulang D0207–D0211): sheet metal, step 2: `hem` and
 * `jog`; an edge flange's `bendType` / `offset` (D0208) and `mitre` / `mitreGap` (D0209); a base flange's `kFactorTable`
 * (D0211). Additions, except that a new edge flange mitres by default: an edge flange read from v3–v10 gets `mitre: false`,
 * so parts made before build as they did.
 * 12 (batch 27 e14, Niulang D0225, Qixi Q0010): a base flange may name its sheet metal `technology` (an id in the knowledge
 * base's `technologies/`, or a shipped one) and `material`; its `radius` is optional: absent, the technology's bend
 * radius table gives it for the thickness (inner = outer − thickness), else 1 mm. A base flange read from v3–v11 without
 * a radius gets 1 (the old default), so parts made before build as they did.
 * 13 (batch 28 e13, Niulang D0227): colours. A feature may have a `colour` (the faces it makes take it), a body tree a
 * `colour` (the whole body) and `faceColours` (named ref → colour, a face's own); colour.ts `bodyColours` says which wins.
 * Only additions, so v3–v12 read as v13 unchanged.
 * 14 (batch 43 n9, Niulang 0240): a pad's `type` (length, to-next, up-to-face), a pocket's the same beside through-all, with
 * `upTo` (the face, by ref) and `taper` / `taper2` (degrees); direct edits of the whole body (`move-body`, `rotate-body`,
 * `scale-body`, `mirror-body`: `faces` empty); a pattern of the `whole` body (`features` empty), its plane or axis by a
 * picked face or edge (`planeRef`, `axisEdge`), a revolve's axis by an `edge`; a boolean join may start a body (a copy of
 * another). Only additions, so v3–v13 read as v14 unchanged.
 * 15 (batch 43 n4, Niulang 0246): `tolerances`, a feature's sizes with
 * their tolerance; a proposal's `fields`, when it is only about those. Only additions, so v3–v14 read as v15 unchanged.
 * 16 (batch 43 n10, Niulang 0241): freer shapes. A loft may start or end in a sketch that is one point, follow `guides`
 * and leave its ends square (`squareStart`, `squareEnd`); a sweep's path may be several sketches (`paths`) or a curve
 * through `points`, and it may `twist`, change size (`endScale`) or follow a `guide`; a pad or pocket may be wrapped
 * `onto` a curved face; a thicken may take a loose `surface`, go to `both` sides, and give its offset `result` as a
 * surface; a trim may `extend` its surface. Only additions, so v3–v15 read as v16 unchanged.
 * 17 (batch 43 m1, Niulang 0247): a body tree of `bodyKind` "mesh" (its features cut into or add to a mesh), started by an
 * imported feature with `mesh` (the file's format and unit). Only additions, so v3–v16 read as v17 unchanged.
 * 18 (batch 43 m1b, Niulang 0249): on a mesh body, direct edits `mend-body` and `thin-body`, a mesh body that starts as a copy of
 * another (a boolean join) or as the other side of its split, and a step result's `note`. Only additions, so v3–v17 read as v18 unchanged.
 * 19 (batch 43 m2, Niulang 0248; 18 is m1b's): an imported feature's `madeFrom`, when its STEP was made from a mesh body: which
 * body and file, and how close the two are. Only additions, so v3–v18 read as v19 unchanged.
 * 20 (batch 44 n3, Niulang 0252): snap fits, `snap-clip` and `snap-catch`. Only additions, so v3–v19 read as v20 unchanged.
 * 21 (batch 44 n4, Niulang 0254): frames, `frame`: bars along sketches' lines. Only an addition, so v3–v20 read as v21 unchanged.
 * 22 (batch 45 E, Niulang 0256): `madeFrom.kept`, the areas of a mesh made exact that weren't recognised and stay flat triangles.
 * Only an addition, so v3–v21 read as v22 unchanged.
 */
export const FEATURE_SCHEMA_VERSION = 22;

const V3 = z.tuple([z.number(), z.number(), z.number()]);

/** The named references a feature made, by the face they stand for (Niulang D0030, D0032). Values are ref ids. */
export const FeatureRefs = z.object({
  start: z.string().optional(),
  end: z.string().optional(),
  /** Sketch element id → ref id of the side face swept from it. */
  sides: z.record(z.string(), z.string()).default({}),
  /** A fillet's or chamfer's faces: "e<k>" (its k-th edge choice, from 1) → ref id. */
  edges: z.record(z.string(), z.string()).optional(),
});
export type FeatureRefs = z.infer<typeof FeatureRefs>;

/**
 * Edges picked by named reference (Niulang D0003, D0032), never by edge number: the edges two references'
 * faces share (`between`), or every sharp edge around one reference's faces (`of`). Ref ids.
 */
export const EdgePick = z.union([
  z.object({ between: z.tuple([z.string(), z.string()]) }),
  z.object({ of: z.string() }),
]);
export type EdgePick = z.infer<typeof EdgePick>;

/**
 * An agent's change waiting for a person (Zhinü D0041 applied to features, Niulang D0033): it is in the body
 * at once (the agent builds on it) and shown as a dashed row and a ghost; keep clears this, drop restores
 * `before` (an edit), removes the feature (an add) or cancels the removal (a delete).
 */
export const FeatureProposal = z.object({
  action: z.enum(["add", "edit", "delete"]),
  by: z.string(),
  at: z.string(),
  reason: z.string().optional(),
  /** Parameter names whose values the agent inferred (shown in dashed boxes). */
  inferred: z.array(z.string()).default([]),
  /** The feature as it was before an edit (a whole node, for drop). */
  before: z.record(z.string(), z.unknown()).optional(),
  /** v15: an edit of these fields only: drop restores only what was proposed in them, and the shape isn't rebuilt. */
  fields: z.array(z.enum(["tolerances"])).optional(),
});
export type FeatureProposal = z.infer<typeof FeatureProposal>;

/**
 * One reason in a feature's history (Niulang D0098): why it was made or changed, in the words given (an agent's
 * `reason`, or the person's own when they gave one), who gave it, when, and with which change.
 */
export const FeatureReason = z.object({
  text: z.string(),
  by: z.string(),
  at: z.string(),
  /** The change it came with: made (add), changed (edit, suppress, a rename), or removed (delete). */
  action: z.enum(["add", "edit", "delete"]),
  /** Still a proposal when written (an agent's change); dropping the change drops the reason with it. */
  proposed: z.boolean().optional(),
});
export type FeatureReason = z.infer<typeof FeatureReason>;

const common = {
  id: z.string(),
  kind: z.literal("feature"),
  schemaVersion: z.literal(FEATURE_SCHEMA_VERSION),
  title: z.string(),
  /**
   * Its stable type name ("Pocket 2", Niulang D0098): the type's word and a number per type in its body, given
   * when it is made and kept through renames, as a schematic keeps R1. Absent only on a v2 feature read before
   * `fillTypeNames` (the loader) gave it one.
   */
  typeName: z.string().optional(),
  /** Why it is there and why it changed, oldest first, never overwritten (D0098). */
  reasons: z.array(FeatureReason).default([]),
  /** The body it belongs to (its tree lists it in order). */
  body: z.string(),
  /** Skipped when the body is built: the shape before it passes through (FreeCAD's Suppressed, Feature.cpp `Feature::recompute`). */
  suppressed: z.boolean().default(false),
  refs: FeatureRefs.default({ sides: {} }),
  proposal: FeatureProposal.optional(),
  /** Kept, never removed (D0016): a deleted feature stays in features.json, out of its body's order. */
  deleted: z.object({ by: z.string(), at: z.string() }).optional(),
  about: z.array(z.record(z.string(), z.unknown())).default([]),
  /**
   * Values written as expressions of the part's parameters (v5, Niulang D0164; FreeCAD's ExpressionEngine): field
   * path ("length", "counterbore.diameter") → expression ("wall * 3"). The field keeps the number it evaluated to.
   */
  exprs: z.record(z.string(), z.string()).optional(),
  /** v13 (Niulang D0227): the colour of the faces this feature makes ("#rrggbb"); a pattern's copies without one take their seed's. */
  colour: z.string().optional(),
  /**
   * v15 (Niulang 0246): tolerances, by the size they are on: "length" (a pad's or pocket's), "diameter" and
   * "counterbore" (a hole's, every one it makes and a pattern's copies), "ref:<ref>" (a round face this feature made),
   * "between:<ref>|<ref>" (two parallel flat faces, the later one this feature's).
   */
  tolerances: z.record(z.string(), SizeTolerance).optional(),
  provenance: Provenance.optional(),
};

const extent = {
  /** The sketch it extrudes (an id in sketches.json). */
  sketch: z.string(),
  length: z.number(),
  length2: z.number().optional(),
  sideType: z.enum(["one-side", "two-sides", "symmetric"]).default("one-side"),
  reversed: z.boolean().default(false),
};

/**
 * How a pad or pocket ends and leans (v14, Niulang 0240), as FreeCAD's Pad and Pocket have them (Type UpToFirst and
 * UpToFace, TaperAngle and TaperAngle2; FITTED to what FreeCAD 26.3.0 builds, its source not read): a positive taper gets
 * wider away from the sketch, holes too. `upTo` is the face's ref id ("up-to-face"); `taper2` is the second side's (absent: `taper`).
 * To the next or a chosen face: one side only and no taper (said in words); `length` is ignored there.
 */
const ending = {
  upTo: z.string().optional(), taper: z.number().optional(), taper2: z.number().optional(),
  /**
   * v16 (Niulang 0241): the curved face (ref) the sketch is laid on, `length` thick (a pad) or deep (a pocket). A round
   * face: wrapped, lengths along it kept (the sketch's plane beside it, along its axis); any other curved face: straight
   * onto it along the sketch's normal. One side only, no taper, no other ending.
   */
  onto: z.string().optional(),
};

/** A pad (FreeCAD's PartDesign::Pad; engine.ts PadParams), fused into the body's solid. */
export const PadFeature = z.object({ ...common, feature: z.literal("pad"), ...extent, ...ending, type: z.enum(["length", "to-next", "up-to-face"]).default("length") });
export type PadFeature = z.infer<typeof PadFeature>;

/**
 * A pocket (FreeCAD 1.1.4 FeaturePocket.cpp `Pocket::Pocket`: Length or ThroughAll), cut from the body's
 * solid, going against the sketch normal (`Pocket::getProfileNormal`). `length` is ignored through all.
 */
export const PocketFeature = z.object({ ...common, feature: z.literal("pocket"), ...extent, ...ending, type: z.enum(["length", "through-all", "to-next", "up-to-face"]).default("length") });
export type PocketFeature = z.infer<typeof PocketFeature>;

/**
 * A fillet (FreeCAD 1.1.4 FeatureFillet.cpp: Radius, default 1 mm) on edges picked by reference. Variable radius
 * (v5, Niulang D0169), as FreeCAD's Part Fillet gives each edge a start and an end radius (Mod/Part/App/FeatureFillet.cpp
 * `Fillet::execute`: `mkFillet.Add(radius1, radius2, edge)`): `radius` at one end of each edge, `radius2` at the other,
 * changing smoothly between. Which end takes `radius`: the one nearer `from` (model mm), else the edge's own start.
 */
export const FilletFeature = z.object({
  ...common,
  feature: z.literal("fillet"),
  edges: z.array(EdgePick).min(1),
  radius: z.number().default(1),
  /** v5: the radius at each edge's other end (variable radius); absent: constant `radius`. */
  radius2: z.number().optional(),
  /** v5: a point near the end of each edge that takes `radius` (the other end takes `radius2`). */
  from: z.tuple([z.number(), z.number(), z.number()]).optional(),
});
export type FilletFeature = z.infer<typeof FilletFeature>;

/**
 * A chamfer (FreeCAD 1.1.4 FeatureChamfer.cpp: ChamferType "Equal distance" | "Two distances" | "Distance and
 * Angle", Size 1, Size2 1, Angle 45°, FlipDirection). The first distance is on the first reference of a
 * `between` pick (`flip`: the second), see D0032.
 */
export const ChamferFeature = z.object({
  ...common,
  feature: z.literal("chamfer"),
  edges: z.array(EdgePick).min(1),
  chamferType: z.enum(["equal", "two-distances", "distance-angle"]).default("equal"),
  size: z.number().default(1),
  size2: z.number().default(1),
  /** Degrees ("distance-angle"). */
  angle: z.number().default(45),
  flip: z.boolean().default(false),
});
export type ChamferFeature = z.infer<typeof ChamferFeature>;

/**
 * The start of a body that came from a STEP file (direct editing of imported parts, Niulang D0049). `step` is a
 * copy of the original (the body's own STEP is the result); `names` the refs it had then (ref id → fingerprints),
 * found again on the imported solid by geometry, since a STEP has no history (D0049 §3). `names` is optional and
 * new in batch 12 item 15 with no format bump: v2 reserved this kind, and a v2 reader that ignores it loses nothing.
 */
/** What an exact body was made from (Niulang 0248), mm: `max` and `usual` (root mean square) are the distances between the two shapes over all of both, both ways; `within` is what was allowed. */
export const MadeFromMesh = z.object({
  body: z.string(), title: z.string(), file: z.string(), fileHash: z.string(),
  max: z.number(), usual: z.number(), within: z.number(), points: z.number(), coarse: z.number(),
  volume: z.number(), meshVolume: z.number(), faces: z.object({ flat: z.number(), round: z.number(), cone: z.number(), ball: z.number() }),
  /** v22 (Niulang 0256): what wasn't recognised and stays the mesh's flat triangles: how many, in how many areas, their share of the surface (0 to 1); of that, what was recognised but couldn't be joined; and the thin faces that join them to rounds. */
  kept: z.object({ triangles: z.number(), areas: z.number(), share: z.number(), beside: z.number().optional(), joins: z.number() }).optional(),
});
export type MadeFromMesh = z.infer<typeof MadeFromMesh>;

export const ImportedFeature = z.object({ ...common, feature: z.literal("imported"), step: z.string(), /** v17 (Niulang 0247): `step` is a mesh, read this way. */ mesh: z.object({ format: z.enum(["stl", "obj", "3mf"]), unit: z.enum(["mm", "inch"]).optional() }).optional(), stepHash: z.string().optional(), names: z.record(z.string(), z.array(FaceFingerprint)).optional(), /** v19 (Niulang 0248): made exact from a mesh body. */ madeFrom: MadeFromMesh.optional() });
export type ImportedFeature = z.infer<typeof ImportedFeature>;

/**
 * A direct edit (Niulang PLAN §5.2, D0049): named faces in, no sketch. `op` says which ("push-pull", "move",
 * "rotate", "delete-faces": direct.ts); its numbers are in `params`, checked by `checkDirect`. v14 (Niulang 0240):
 * "move-body", "rotate-body", "scale-body" and "mirror-body" take the whole body: `faces` is empty.
 */
export const DirectFeature = z.object({
  ...common,
  feature: z.literal("direct"),
  op: z.string(),
  faces: z.array(z.string()).default([]),
  params: z.record(z.string(), z.unknown()).default({}),
}).refine((f) => f.faces.length > 0 || f.op.endsWith("-body"), { message: "a direct edit needs at least one face (only the whole-body ones take none)", path: ["faces"] });
export type DirectFeature = z.infer<typeof DirectFeature>;

/**
 * The axis a revolve turns about (v4): the sketch's own horizontal or vertical axis (FreeCAD's `H_Axis` / `V_Axis`
 * references of the sketch) or one of its lines, usually a construction line (FreeCAD's `Edge<n>` of the sketch).
 */
export const RevolveAxis = z.union([
  z.object({ sketchAxis: z.enum(["h", "v"]) }),
  z.object({ element: z.string() }),
  /** A datum axis (Niulang D0152): a named ref whose geometry is an axis (a cylinder's, e.g. a hole wall). */
  z.object({ ref: z.string() }),
  /** A datum axis through two points, model mm (Niulang D0152). */
  z.object({ points: z.tuple([z.tuple([z.number(), z.number(), z.number()]), z.tuple([z.number(), z.number(), z.number()])]) }),
  /** v14 (Niulang 0240): a picked edge of the body: a straight one, or a round one's axis. */
  z.object({ edge: EdgePick }),
]);
export type RevolveAxis = z.infer<typeof RevolveAxis>;

const turn = {
  /** The sketch it turns (an id in sketches.json). */
  sketch: z.string(),
  axis: RevolveAxis,
  /** Degrees, (0, 360]; FreeCAD 1.1.4 FeatureRevolution.cpp `Revolution::Revolution`: Angle 360 by default. */
  angle: z.number().default(360),
  /** Degrees the other way ("two-sides", FreeCAD's TwoAngles type: Angle2). */
  angle2: z.number().optional(),
  /** one-side; symmetric (FreeCAD's Midplane: half each way); two-sides (angle one way, angle2 the other). */
  sideType: z.enum(["one-side", "two-sides", "symmetric"]).default("one-side"),
  reversed: z.boolean().default(false),
};

/** A revolve (FreeCAD 1.1.4 PartDesign::Revolution, FeatureRevolution.cpp), fused into the body's solid (v4). */
export const RevolveFeature = z.object({ ...common, feature: z.literal("revolve"), ...turn });
export type RevolveFeature = z.infer<typeof RevolveFeature>;

/** A groove (FreeCAD 1.1.4 PartDesign::Groove, FeatureGroove.cpp): a revolve cut from the body's solid (v4). */
export const GrooveFeature = z.object({ ...common, feature: z.literal("groove"), ...turn });
export type GrooveFeature = z.infer<typeof GrooveFeature>;

/**
 * A shell (v4, Niulang D0144): the body hollowed to a wall `thickness` thick, the faces named in `faces` (ref ids)
 * left open, as FreeCAD 1.1.4 PartDesign::Thickness (FeatureThickness.cpp: Value, Reversed, Join, Intersection).
 * Inward by default (the outside stays where it is); `outward` grows the wall out instead.
 */
export const ShellFeature = z.object({ ...common, feature: z.literal("shell"), faces: z.array(z.string()).min(1), thickness: z.number().default(1), outward: z.boolean().default(false) });
export type ShellFeature = z.infer<typeof ShellFeature>;

/**
 * A loft (v4, Niulang D0145) through two or more sketches in order, after FreeCAD 1.1.4 PartDesign AdditiveLoft /
 * SubtractiveLoft (FeatureLoft.cpp: Sections, Ruled, Closed): each section one closed profile; `subtractive` cuts.
 */
export const LoftFeature = z.object({ ...common, feature: z.literal("loft"), sections: z.array(z.string()).min(2), ruled: z.boolean().default(false), closed: z.boolean().default(false), subtractive: z.boolean().default(false),
  /** v16 (Niulang 0241): curves the sides follow, each a sketch id; each touches every section. */
  guides: z.array(z.string()).min(1).optional(),
  /**
   * v16: leave the first section, or arrive at the last, square to it, this strongly (1: as a circular arc would; a point
   * gets a rounded tip). Absent: free, as FreeCAD's Loft always is.
   */
  squareStart: z.number().optional(),
  squareEnd: z.number().optional(),
});
export type LoftFeature = z.infer<typeof LoftFeature>;

/**
 * A pattern of earlier features (v4, Niulang D0146), after FreeCAD 1.1.4 PartDesign LinearPattern / PolarPattern /
 * Mirrored (FeatureLinearPattern.cpp, FeaturePolarPattern.cpp, FeatureMirrored.cpp `getTransformations`): each
 * listed feature's added or removed solid again at each place. Linear: `occurrences` along `direction` spread over
 * `length` (overall, FreeCAD's default mode); polar: about `axis`, `angle` degrees (360: evenly round, else first to
 * last); mirror: across `plane`. Directions and planes are model-space vectors for now (refs later).
 */
export const PatternFeature = z.object({
  ...common,
  feature: z.literal("pattern"),
  /** v5 (Niulang D0171): "curve" along a path sketch, "table" at listed offsets. */
  pattern: z.enum(["linear", "polar", "mirror", "curve", "table"]),
  features: z.array(z.string()).default([]),
  /** v14 (Niulang 0240): the whole body as it is so far, again at each place (`features` empty): a mirror keeps both halves. */
  whole: z.boolean().optional(),
  /** Curve: the path sketch (its lines, arcs and splines end to end); copies spread evenly over `length` along it (absent: the whole path). */
  path: z.string().optional(),
  /** Curve: each copy turned with the path's tangent (true), or only moved (false). */
  align: z.boolean().default(true),
  /** Table: each copy's offset from the original, model mm, one row per copy. */
  positions: z.array(z.tuple([z.number(), z.number(), z.number()])).optional(),
  occurrences: z.number().int().min(1).default(2),
  direction: z.tuple([z.number(), z.number(), z.number()]).optional(),
  length: z.number().optional(),
  axis: z.object({ origin: z.tuple([z.number(), z.number(), z.number()]), dir: z.tuple([z.number(), z.number(), z.number()]) }).optional(),
  /** Polar: the axis by a named ref instead (a cylinder's axis, Niulang D0152). */
  axisRef: z.string().optional(),
  /** Polar (v14): the axis by a picked edge of the body: a straight one, or a round one's axis. */
  axisEdge: EdgePick.optional(),
  angle: z.number().default(360),
  plane: z.object({ origin: z.tuple([z.number(), z.number(), z.number()]), normal: z.tuple([z.number(), z.number(), z.number()]) }).optional(),
  /** Mirror (v14): the plane by a picked flat face's ref instead. */
  planeRef: z.string().optional(),
});
export type PatternFeature = z.infer<typeof PatternFeature>;

/**
 * A sweep (v4, Niulang D0147): the `profile` sketch's region moved along the `path` sketch's lines and arcs (joined
 * end to end), after FreeCAD 1.1.4 PartDesign AdditivePipe / SubtractivePipe (FeaturePipe.cpp, Standard mode);
 * `subtractive` cuts. A helix path is not here yet.
 */
export const SweepFeature = z.object({
  ...common,
  feature: z.literal("sweep"),
  profile: z.string(),
  /** A path sketch, or `helix` instead. */
  path: z.string().optional(),
  /**
   * A helix path (springs, modelled threads; FreeCAD 1.1.4 PartDesign AdditiveHelix, FeatureHelix.cpp: Pitch, Height,
   * Turns, LeftHanded, the axis): about `axis` (default the z axis), starting at `radius` along `xDir`.
   */
  helix: z.object({ pitch: z.number(), height: z.number(), radius: z.number(), leftHanded: z.boolean().default(false), axis: z.object({ origin: z.tuple([z.number(), z.number(), z.number()]), dir: z.tuple([z.number(), z.number(), z.number()]) }).default({ origin: [0, 0, 0], dir: [0, 0, 1] }), xDir: z.tuple([z.number(), z.number(), z.number()]).default([1, 0, 0]) }).optional(),
  /** v16 (Niulang 0241): more path sketches, joined end to end with `path` (any order), each in its own plane: a path that isn't flat. */
  paths: z.array(z.string()).min(1).optional(),
  /** v16: or a smooth curve through these places (model mm) instead of a sketch. */
  points: z.array(z.tuple([z.number(), z.number(), z.number()])).min(2).optional(),
  /** v16: degrees the profile turns about the path from start to end (right-handed along it). */
  twist: z.number().optional(),
  /** v16: its size at the path's end, as a factor of its size at the start (evenly between). */
  endScale: z.number().optional(),
  /** v16: a sketch beside the path, starting on the profile's outline: the profile turns and grows so the outline stays on it. */
  guide: z.string().optional(),
  subtractive: z.boolean().default(false),
});
export type SweepFeature = z.infer<typeof SweepFeature>;

/**
 * A draft (v4, Niulang D0148): the faces named in `faces` (ref ids) tilted by `angle` degrees about where they meet
 * the neutral plane, so the part comes out of a mould along `pull` (FreeCAD 1.1.4 PartDesign::Draft, FeatureDraft.cpp:
 * Angle, NeutralPlane, PullDirection, Reversed). Positive angles taper the faces in as they go along `pull`.
 */
export const DraftFeature = z.object({ ...common, feature: z.literal("draft"), faces: z.array(z.string()).min(1), angle: z.number().default(1.5), pull: z.tuple([z.number(), z.number(), z.number()]).default([0, 0, 1]), neutral: z.object({ origin: z.tuple([z.number(), z.number(), z.number()]), normal: z.tuple([z.number(), z.number(), z.number()]) }) });
export type DraftFeature = z.infer<typeof DraftFeature>;

/**
 * A boolean with other bodies (v4, Niulang D0149): join, subtract or intersect their solids as they were last built
 * (their STEPs), after FreeCAD 1.1.4 PartDesign::Boolean (FeatureBoolean.cpp: Type Fuse / Cut / Common, Group).
 */
export const BooleanFeature = z.object({ ...common, feature: z.literal("boolean"), operation: z.enum(["join", "subtract", "intersect"]), bodies: z.array(z.string()).min(1) });
export type BooleanFeature = z.infer<typeof BooleanFeature>;

/**
 * A hole (v4, Niulang D0150) at each point of a sketch (its point elements and circles' centres), into the body
 * against the sketch normal, as FreeCAD 1.1.4 PartDesign::Hole (FeatureHole.cpp: Diameter, Depth / ThroughAll,
 * HoleCutType None / Counterbore / Countersink, Threaded). Sizes come from `holeSpec` (holes.ts) unless given.
 */
export const HoleFeature = z.object({
  ...common,
  feature: z.literal("hole"),
  sketch: z.string(),
  size: z.enum(["M2", "M2.5", "M3", "M4", "M5", "M6", "M8", "M10"]),
  hole: z.enum(["simple", "counterbore", "countersink", "tapped", "insert"]).default("simple"),
  fit: z.enum(["fine", "normal", "coarse"]).default("normal"),
  /** mm; absent: through all (or the insert's own depth). */
  depth: z.number().optional(),
  /** Overrides, mm. */
  diameter: z.number().optional(),
  counterbore: z.object({ diameter: z.number(), depth: z.number() }).optional(),
  countersink: z.object({ diameter: z.number(), angle: z.number().default(90) }).optional(),
});
export type HoleFeature = z.infer<typeof HoleFeature>;

/**
 * A split (v5, batch 20 item A, Niulang D0155): the body cut by a plane, one side kept. The plane is given (`plane`,
 * model mm) or a flat face's (`face`, a ref id), moved `offset` mm along its normal; `keep` "front" keeps the side the
 * normal points to. With `of`, this body is the other side of another body's split: its shape just before that split,
 * the other side kept (the plane and side come from that feature). Part's Slice (FreeCAD 1.1.4 BOPTools
 * SplitFeatures.py) is the reference; PartDesign has no split.
 */
export const SplitFeature = z.object({
  ...common,
  feature: z.literal("split"),
  plane: z.object({ origin: V3, normal: V3 }).optional(),
  face: z.string().optional(),
  offset: z.number().default(0),
  keep: z.enum(["front", "back"]).default("front"),
  of: z.object({ body: z.string(), feature: z.string() }).optional(),
});
export type SplitFeature = z.infer<typeof SplitFeature>;

/**
 * A face-to-face fillet (v5, Niulang D0169): a round of `radius` between two faces (ref ids), as a ball of that radius
 * rolled between them would leave. Faces that meet: every edge between them is filleted (as an edge fillet with a
 * `between` pick). Two flat faces that don't meet (a gap, or a corner through other faces): the round is built between
 * the two planes and joined to the body where it is empty (a concave corner, filled) or cut where it is solid (a convex
 * one). FreeCAD's PartDesign has no face fillet; the meeting case is checked against its Fillet.
 */
export const FaceFilletFeature = z.object({ ...common, feature: z.literal("face-fillet"), faces: z.tuple([z.string(), z.string()]), radius: z.number().default(1) });
export type FaceFilletFeature = z.infer<typeof FaceFilletFeature>;

/**
 * A rib or web (v5, Niulang D0170) from an open sketch: the sketch's lines and arcs thickened in the sketch's plane to
 * `thickness` (both sides of the plane by default, or one), then grown in the plane, away from the line, until it meets
 * the body, filling the gap it closes (the side with the smaller gap, `flip` for the other). FreeCAD has no rib in
 * PartDesign (its users pad a closed profile); the result is checked against that pad.
 */
export const RibFeature = z.object({
  ...common,
  feature: z.literal("rib"),
  sketch: z.string(),
  thickness: z.number().default(2),
  /** both: half each side of the sketch plane; first: along its normal; second: against it. */
  side: z.enum(["both", "first", "second"]).default("both"),
  flip: z.boolean().default(false),
});
export type RibFeature = z.infer<typeof RibFeature>;

/**
 * A thickened face (v5, Niulang D0170): the faces named (ref ids) grown into a solid layer `thickness` thick, joined to
 * the body (out: the layer is outside, along the face's normal) or cut from it (in: a layer of the body under the face
 * taken away), after FreeCAD 1.1.4 Part Thickness of a face (Part/App/FeatureOffset.cpp `Thickness::execute`, OCCT
 * BRepOffsetAPI_MakeThickSolid; for a single face the simple offset, `MakeThickSolidBySimple`).
 */
export const ThickenFeature = z.object({
  ...common,
  feature: z.literal("thicken"),
  /** Faces of the body, by ref; empty with `surface`. */
  faces: z.array(z.string()).default([]),
  /** v16 (Niulang 0241): or a loose surface (its feature's id), which it uses up as a knit does; it may start the body. */
  surface: z.string().optional(),
  thickness: z.number().default(1),
  /** "out" is away from the material, or along a loose surface's own normal; "both" (v16, a loose surface): half each way. */
  side: z.enum(["out", "in", "both"]).default("out"),
  /** v16: "surface" keeps only the offset copy, `thickness` away, as a loose surface under this feature's id. */
  result: z.enum(["solid", "surface"]).default("solid"),
}).refine((f) => (f.surface ? !f.faces.length : f.faces.length > 0), { message: "thicken needs faces of the body or one loose surface, not both" });
export type ThickenFeature = z.infer<typeof ThickenFeature>;

// ── Surfaces (v8, batch 21 item F, Niulang D0179–D0181) ───────────────────────────────────────────────────────
// A surface is an open sheet of faces kept in the body's history beside its solid, by the id of the feature that made
// it (a trim's result stays under the trimmed surface's id), until a knit sews sheets into a solid and joins it to the
// body. FreeCAD's Surface workbench and Part's surface options (Extrude / Revolve with Solid off, RuledSurface) are the
// reference; FreeCAD keeps each as its own object outside PartDesign bodies, Niulang keeps them in the body's history.

/**
 * Where a curve comes from (v8): a sketch's lines, arcs, circles and splines (its profile, construction left out), or
 * the open edges of an earlier surface of the body (`surface`: a surface feature's id). A surface with several loops of
 * open edges (a tube's two ends) needs `near`: a point (model mm) the loop to take is nearest to.
 */
export const CurveSource = z.union([
  z.object({ sketch: z.string() }),
  z.object({
    surface: z.string(),
    near: V3.optional(),
    /**
     * v10 (Niulang D0204): how a fill meets this surface along these edges: C0 (touches it, the default), G1 (tangent:
     * no crease) or G2 (curvature matched too), as FreeCAD 1.1.4 Surface Filling's BoundaryOrder with the edge's own face
     * in BoundaryFaces. Only a fill takes it.
     */
    continuity: z.enum(["C0", "G1", "G2"]).optional(),
  }),
]);
export type CurveSource = z.infer<typeof CurveSource>;

/**
 * A sketch extruded as a surface (v8, Niulang D0179): its lines and arcs, open or closed, swept along the sketch normal
 * into faces, no caps, as FreeCAD 1.1.4 Part Extrude with Solid off (Part/App/FeatureExtrusion.cpp `Extrusion::execute`,
 * `TopoShape::makeElementPrism`: BRepPrimAPI_MakePrism of the wires). The length the same as a pad's (`padExtent`).
 * Faces named `ref-<id>-side-<element>`.
 */
export const SurfaceExtrudeFeature = z.object({ ...common, feature: z.literal("surface-extrude"), ...extent });
export type SurfaceExtrudeFeature = z.infer<typeof SurfaceExtrudeFeature>;

/**
 * A sketch revolved as a surface (v8, Niulang D0179): its lines and arcs turned about the axis into faces, no caps, as
 * FreeCAD 1.1.4 Part Revolve with Solid off (Part/App/FeatureRevolution.cpp `Revolution::execute`,
 * `TopoShape::makeElementRevolve`: BRepPrimAPI_MakeRevol of the wires). Axis and angles as a revolve's.
 */
export const SurfaceRevolveFeature = z.object({ ...common, feature: z.literal("surface-revolve"), ...turn });
export type SurfaceRevolveFeature = z.infer<typeof SurfaceRevolveFeature>;

/**
 * A fill (boundary) surface (v8, Niulang D0180): one face bounded by the curves given, which join end to end into one
 * closed loop. A flat loop gives the flat face (FreeCAD's Part Face from a planar wire); any other the smooth surface
 * through it, as FreeCAD 1.1.4 Surface Filling (Mod/Surface/App/FeatureFilling.cpp `Filling::execute`: BRepFill_Filling,
 * Degree 3, PointsOnCurve 15, Iterations 2, the edges C0 and bound). The face is named `ref-<id>-face`.
 */
export const FillFeature = z.object({ ...common, feature: z.literal("fill"), edges: z.array(CurveSource).min(1) });
export type FillFeature = z.infer<typeof FillFeature>;

/**
 * A ruled surface (v8, Niulang D0180) between two curves: straight lines from one to the other, as FreeCAD 1.1.4 Part
 * RuledSurface (Part/App/PartFeatures.cpp `RuledSurface::execute`, TopoShapeExpansion.cpp `makeElementRuledSurface`:
 * Orientation automatic turns the second curve round when the surface would twist). Faces named `ref-<id>-face`.
 */
export const RuledFeature = z.object({ ...common, feature: z.literal("ruled"), curves: z.tuple([CurveSource, CurveSource]), orientation: z.enum(["auto", "forward", "reversed"]).default("auto") });
export type RuledFeature = z.infer<typeof RuledFeature>;

/**
 * A surface trimmed by another (v8, Niulang D0181): `surface` split where `by` crosses it, and the piece nearest `at`
 * (model mm, a point on or near it: where a person clicked) kept, or taken away (`remove`). The result stays under the
 * trimmed surface's id; `by` stays as it was. FreeCAD's Surface Cut (Mod/Surface/App/FeatureCut.cpp) cuts one shape by
 * the other and keeps the whole; choosing a piece is Part's Slice / BooleanFragments plus picking (BOPTools).
 */
export const TrimFeature = z.object({
  ...common,
  feature: z.literal("trim"),
  surface: z.string(),
  /** The surface of this body it is trimmed by (v8); or, from v10, `byBody` instead. */
  by: z.string().optional(),
  /** v10 (Niulang D0205): trimmed by a body's solid instead: this body's own id is its solid as built so far, another body's its solid as last built. */
  byBody: z.string().optional(),
  /** The piece to keep (or remove), nearest this point: required with `by`; with `byBody`, `keep` may say it instead. */
  at: V3.optional(),
  remove: z.boolean().default(false),
  /** v10: trimmed by a body, the part of the surface inside its solid or outside it (FreeCAD Part Common / Cut of the sheet with the solid). */
  keep: z.enum(["inside", "outside"]).optional(),
  /** v16 (Niulang 0241): made larger instead, by this many mm past its open edge nearest `at` (absent: all of them). FreeCAD's Surface Extend. */
  extend: z.number().optional(),
});
export type TrimFeature = z.infer<typeof TrimFeature>;

/**
 * Surfaces knitted (sewn) together (v8, Niulang D0181), as FreeCAD 1.1.4 Surface Sewing (Mod/Surface/App/FeatureSewing.cpp
 * `Sewing::execute`: BRepBuilderAPI_Sewing, Tolerance Precision::Confusion() = 1e-7, SewingOption, DegenerateShape,
 * CutFreeEdges on, Nonmanifold off); with `solid` (the default) the closed shell made a solid (Part's Solid from a shell,
 * ShapeFix_Solid) and joined to the body (`operation` join) or cut from it. The surfaces knitted are used up.
 */
export const KnitFeature = z.object({ ...common, feature: z.literal("knit"), surfaces: z.array(z.string()).min(1), tolerance: z.number().default(1e-7), solid: z.boolean().default(true), operation: z.enum(["join", "cut"]).default("join") });
export type KnitFeature = z.infer<typeof KnitFeature>;

/**
 * A boundary surface (v10, Niulang D0203) from 3 or 4 curves meeting end to end, as FreeCAD 1.1.4 Surface GeomFillSurface
 * (Mod/Surface/App/FeatureGeomFillSurface.cpp `createBSplineSurface`: each edge a B-spline, then OCCT's
 * GeomFill_BSplineCurves with FillType Stretched / Coons / Curved). Three curves: a triangle (one side shrinks to a point)
 * or three sides of a quad (the fourth a straight line). One B-spline face through the curves exactly, named
 * `ref-<id>-face`. `style`: coons (smooth blend, the default here), stretched (FreeCAD's default, bilinear), curved.
 */
export const BoundaryFeature = z.object({ ...common, feature: z.literal("boundary"), curves: z.array(CurveSource).min(1).max(4), style: z.enum(["coons", "stretched", "curved"]).default("coons") });
export type BoundaryFeature = z.infer<typeof BoundaryFeature>;

/** The surface kinds (v8; boundary v10): they make or change open sheets, not the body's solid (a knit makes the solid). */
export const SURFACE_KINDS = ["surface-extrude", "surface-revolve", "fill", "ruled", "boundary", "trim", "knit"] as const;

// ── Sheet metal (v9, batch 21 item G, Niulang D0184–D0188) ──

/**
 * A base flange (v9, batch 21 item G, Niulang D0184, D0185): the start of a sheet metal body, after the FreeCAD SheetMetal
 * add-on's Base Bend (SheetMetalBaseCmd.py `SMBaseBend`: Thickness 1, Radius 1, Length 100, Reverse, MidPlane; LGPL-2.1,
 * read, not copied). A closed sketch is a plate `thickness` thick (on the sketch's front, `flip` for its back); an open
 * sketch of lines is a wall along each line, `length` long out of the sketch (both ways with `midplane`), its thickness
 * on one side of the line (`flip` for the other), with a bend of inner radius `radius` at each corner. `kFactor` (ANSI:
 * where the neutral line is, as a fraction of the thickness from the inside of a bend; FreeCAD SheetMetal's wall
 * default 0.4) is the sheet's, used when it is unfolded; an edge flange may give its own.
 */
export const BaseFlangeFeature = z.object({
  ...common,
  feature: z.literal("base-flange"),
  sketch: z.string(),
  thickness: z.number().default(1),
  /** Inner bend radius (mm). v12: optional; absent, the technology's table gives it, else 1 (`baseFlangeRadius`). Given, it overrides the technology. */
  radius: z.number().optional(),
  kFactor: z.number().default(0.4),
  /** v12 (Niulang D0225): the sheet metal technology the part is made in (`jlccnc-sheet-metal`): thicknesses, bend radii, the DFM check. */
  technology: z.string().optional(),
  /** v12: the material, by the technology's id or name ("aluminium-5052"). */
  material: z.string().optional(),
  /** Open sketch: how far the walls go out of the sketch (mm). */
  length: z.number().default(100),
  midplane: z.boolean().default(false),
  reversed: z.boolean().default(false),
  flip: z.boolean().default(false),
  /**
   * v11 (D0211): a K-factor table, FreeCAD SheetMetal's (a "Radius / Thickness" column, a "K-factor (ANSI)" or "(DIN)"
   * one): rows of [R / T, K]; a bend without its own K takes the first row whose R / T is at least its own (past the last,
   * the last row's); DIN halved. Absent: `kFactor` for every bend.
   */
  kFactorTable: z.object({
    standard: z.enum(["ansi", "din"]).default("ansi"),
    rows: z.array(z.tuple([z.number(), z.number()])).min(1),
    name: z.string().optional(),
    source: z.string().optional(),
  }).optional(),
});
export type BaseFlangeFeature = z.infer<typeof BaseFlangeFeature>;

/**
 * An edge flange (v9, Niulang D0185): a wall bent up from one straight edge of the sheet, after FreeCAD SheetMetal's Make
 * Wall (SheetMetalCmd.py `SMBendWall`: radius, length, angle 90, gap1 / gap2, reliefType Rectangle / Round, reliefw,
 * reliefd, kfactor; BendType "Material Outside" only for now: the bend starts at the edge, the sheet keeps its size).
 * `edge` is the ref of the sheet's thin face along that edge (its side). `length` is measured as `lengthSpec` says
 * (FreeCAD's LengthSpec): "outer" to the outside's virtual sharp, "inner" to the inside's, "leg" the straight part only.
 * `up` bends towards the sheet's back face (the side its thickness grows to), else towards its front. `gap1` / `gap2`
 * leave the flange short of the edge's ends; there a relief is cut into the sheet beside the bend (`relief`, `reliefWidth`
 * along the edge, `reliefDepth` into the sheet from the edge; defaults the thickness and radius + thickness: FITTED).
 */
export const EdgeFlangeFeature = z.object({
  ...common,
  feature: z.literal("edge-flange"),
  edge: z.string(),
  length: z.number().default(10),
  lengthSpec: z.enum(["outer", "inner", "leg"]).default("outer"),
  angle: z.number().default(90),
  /** Inner bend radius; absent: the base flange's. */
  radius: z.number().optional(),
  up: z.boolean().default(true),
  gap1: z.number().default(0),
  gap2: z.number().default(0),
  relief: z.enum(["rect", "round", "none"]).default("rect"),
  reliefWidth: z.number().optional(),
  reliefDepth: z.number().optional(),
  /** This bend's K-factor; absent: the base flange's (its table's for this R / T, D0211). */
  kFactor: z.number().optional(),
  /**
   * v11 (D0208): where the bend sits, FreeCAD SheetMetal's BendType: "outside" (Material Outside: the bend starts at the
   * edge), "inside" (Material Inside: the flange's outside face on the edge, the sheet cut back T + R), "thickness-outside"
   * (its inside face on the edge, cut back R), "offset" (the bend starts `offset` mm out from the edge; negative: into it).
   */
  bendType: z.enum(["outside", "inside", "thickness-outside", "offset"]).default("outside"),
  offset: z.number().optional(),
  /** v11 (D0209): mitre this flange with an earlier one where they meet at a corner (FreeCAD's AutoMiter, on by default), `mitreGap` apart (its minGap, 0.2 mm). */
  mitre: z.boolean().default(true),
  mitreGap: z.number().optional(),
});
export type EdgeFlangeFeature = z.infer<typeof EdgeFlangeFeature>;

/**
 * A hem (v11, Niulang D0210): the edge folded back 180° onto the sheet, after FreeCAD SheetMetal's Hem (SheetMetalHem.py:
 * HemType Flat / Open, width 10, Include Bend, opening 1; read, not copied). "flat": no bend radius; "open": a radius of
 * half the `opening`. `width` is the straight part, or with `includeBend` the whole hem to the bend's outside (R + T more).
 * `up` folds it over the sheet's back face, else its front. Gaps, reliefs, bend type as an edge flange's.
 */
export const HemFeature = z.object({
  ...common,
  feature: z.literal("hem"),
  edge: z.string(),
  hemType: z.enum(["flat", "open"]).default("flat"),
  width: z.number().default(10),
  opening: z.number().default(1),
  includeBend: z.boolean().default(true),
  up: z.boolean().default(true),
  gap1: z.number().default(0),
  gap2: z.number().default(0),
  relief: z.enum(["rect", "round", "none"]).default("rect"),
  reliefWidth: z.number().optional(),
  reliefDepth: z.number().optional(),
  kFactor: z.number().optional(),
  bendType: z.enum(["outside", "inside", "thickness-outside", "offset"]).default("outside"),
  offset: z.number().optional(),
});
export type HemFeature = z.infer<typeof HemFeature>;

/**
 * A jog (v11, Niulang D0210): the sheet stepped by `offset` mm (face to face, along the sheet's normal) with two opposite
 * bends of `angle`, the stepped part `length` mm long beyond the second bend (its straight part). `up` steps towards the
 * sheet's back face. Gaps and reliefs as an edge flange's.
 */
export const JogFeature = z.object({
  ...common,
  feature: z.literal("jog"),
  edge: z.string(),
  offset: z.number().default(5),
  length: z.number().default(10),
  angle: z.number().default(90),
  radius: z.number().optional(),
  up: z.boolean().default(true),
  gap1: z.number().default(0),
  gap2: z.number().default(0),
  relief: z.enum(["rect", "round", "none"]).default("rect"),
  reliefWidth: z.number().optional(),
  reliefDepth: z.number().optional(),
  kFactor: z.number().optional(),
});
export type JogFeature = z.infer<typeof JogFeature>;

// ── Snap fits (v20, batch 44 n3, Niulang 0252) ──

/**
 * A clip that bends (v20): it stands on `face` (a flat face of its body, by ref) and hooks into `wall`, a flat face of
 * another body of the same part, square to it. snap.ts says what each number is. Its other half is a `snap-catch`.
 */
export const SnapClipFeature = z.object({
  ...common,
  feature: z.literal("snap-clip"),
  face: z.string(),
  wall: z.string(),
  /** Where its middle is along the wall: the model's coordinate there, mm (snap.ts `acrossOf`). */
  along: z.number(),
  /** From its foot to the hook's ledge, mm. */
  length: z.number(),
  thickness: z.number(),
  width: z.number(),
  /** How far the hook stands out of the clip, mm. */
  hook: z.number(),
  /** Clear space between clip and wall, and all round the hook in its catch, mm. */
  gap: z.number(),
  /** The slope that bends it going in, degrees off the clip's own direction. */
  leadIn: z.number(),
});
export type SnapClipFeature = z.infer<typeof SnapClipFeature>;

/** The recess a clip hooks into (v20), cut in the clip's `wall`; its place and size are the clip's, worked out at every build. */
export const SnapCatchFeature = z.object({
  ...common,
  feature: z.literal("snap-catch"),
  clip: z.object({ body: z.string(), feature: z.string() }),
  /** The face it is cut into, by ref (the clip's `wall`), so what makes that face is known to be used here. */
  wall: z.string(),
  /** Right through the wall, so the hook can be pushed out from outside. */
  through: z.boolean().default(false),
});
export type SnapCatchFeature = z.infer<typeof SnapCatchFeature>;

// ── Frames (v21, batch 44 n4, Niulang 0254) ──

/** A bar's cross-section (`@zhinu/core` frame-profiles.ts FrameSection), its numbers kept with the frame. */
export const FrameSectionNode = z.discriminatedUnion("kind", [
  z.object({ kind: z.enum(["square-tube", "rect-tube"]), w: z.number(), h: z.number(), t: z.number(), ro: z.number(), ri: z.number() }),
  z.object({ kind: z.literal("round-tube"), d: z.number(), t: z.number() }),
  z.object({ kind: z.literal("angle"), a: z.number(), t: z.number(), r1: z.number(), r2: z.number() }),
  z.object({ kind: z.literal("t-slot"), w: z.number(), slot: z.number(), inner: z.number(), lip: z.number(), depth: z.number(), bore: z.number(), r: z.number(), web: z.number() }),
]);

/** Bars along the straight lines of one or more sketches, all of one profile (v21); frame.ts lays them out and lists the pieces. */
export const FrameFeature = z.object({
  ...common,
  feature: z.literal("frame"),
  /** Sketch ids; their construction lines make no bars. */
  sketches: z.array(z.string()).min(1),
  /** Which profile: a cell of the standard hardware and a size of its table, with the numbers it had when chosen (so a later table can't change a design). */
  profile: z.object({ cell: z.string(), size: z.string(), title: z.string(), standard: z.string(), /** Published, cm². */ area: z.number().optional(), section: FrameSectionNode }),
  corner: z.enum(["mitre", "butt", "open"]),
  /** The section turned about its line, degrees. */
  turn: z.number().default(0),
  /** Butted corners: the other bar of each corner runs through. */
  swap: z.boolean().default(false),
});
export type FrameFeature = z.infer<typeof FrameFeature>;

export const Feature = z.discriminatedUnion("feature", [FrameFeature, SnapClipFeature, SnapCatchFeature, PadFeature, PocketFeature, FilletFeature, ChamferFeature, ImportedFeature, DirectFeature, RevolveFeature, GrooveFeature, ShellFeature, LoftFeature, PatternFeature, SweepFeature, DraftFeature, BooleanFeature, HoleFeature, SplitFeature, FaceFilletFeature, RibFeature, ThickenFeature, SurfaceExtrudeFeature, SurfaceRevolveFeature, FillFeature, RuledFeature, BoundaryFeature, TrimFeature, KnitFeature, BaseFlangeFeature, EdgeFlangeFeature, HemFeature, JogFeature]);
export type Feature = z.infer<typeof Feature>;
export type FeatureType = Feature["feature"];

/** What one feature came to when the body was last built (D0034). */
export const StepResult = z.object({
  feature: z.string(),
  /**
   * ok; failed (its error says why; the body keeps the shape before it); waiting (after a failed one, not
   * built); suppressed; rolled-back (after the rollback mark, not built); pending-delete (an agent proposed
   * removing it: skipped); not-built (a kind this build can't make yet, said in `error`).
   */
  status: z.enum(["ok", "failed", "waiting", "suppressed", "rolled-back", "pending-delete", "not-built"]),
  error: z.string().optional(),
  /** The solid after this feature (mm³, faces), when it was built. */
  volume: z.number().optional(),
  faces: z.number().optional(),
  /** The volume this feature added (+) or removed (−). */
  delta: z.number().optional(),
  /** v18 (Niulang 0249): what it did, when a number doesn't say it: what a mend found, how far fewer triangles lie off. */
  note: z.string().optional(),
});
export type StepResult = z.infer<typeof StepResult>;

/** A reference whose faces changed in the last build: split into several, merged with another, or gone (D0032). */
export const RefChange = z.object({
  ref: z.string(),
  change: z.enum(["split", "merged", "lost", "found", "dropped"]), // "dropped": made and lost inside an unkept, unused proposal (Niulang D0108)
  faces: z.number(),
  /** For "merged": the other refs on the same face. */
  with: z.array(z.string()).optional(),
  text: z.string(),
});
export type RefChange = z.infer<typeof RefChange>;

/**
 * One per body, in features.json (id `tree-<body>`): the order of its features, the rollback mark, what kind
 * of body it is and whether it keeps history (D0031), and what the last build made.
 */
export const BodyTree = z.object({
  id: z.string(),
  kind: z.literal("body-tree"),
  schemaVersion: z.literal(FEATURE_SCHEMA_VERSION),
  body: z.string(),
  /** "brep": OCCT solids. "mesh": a mesh brought in and what is cut from or added to it (v17, Niulang 0247); its built file is an OBJ in mm. */
  bodyKind: z.enum(["brep", "mesh"]).default("brep"),
  /** On: the features are rebuilt in order. Off (allowed by the format, not built yet): the STEP is the body and edits are baked in. */
  history: z.boolean().default(true),
  /** Feature ids in order. */
  features: z.array(z.string()).default([]),
  /** The rollback mark (FreeCAD's Tip, Body.cpp): the last feature built; absent: the end. */
  tip: z.string().optional(),
  /**
   * A body started on a STEP brought in (e18, Niulang 0226; additive, no version bump): its title and links, and the
   * built STEP's file name in the view's derived/, kept here (tracked) since its sidecar is derived output.
   */
  bodyTitle: z.string().optional(),
  bodyAbout: z.array(z.record(z.string(), z.unknown())).optional(),
  built: z.string().optional(),
  /** v13 (Niulang D0227): the body's colour ("#rrggbb"), under its features' and faces' own. */
  colour: z.string().optional(),
  /** v13 (Niulang D0227): faces' own colours, by named ref id ("#rrggbb"); over everything else. */
  faceColours: z.record(z.string(), z.string()).optional(),
  result: z.object({
    status: z.enum(["ok", "failed", "empty"]),
    volume: z.number().optional(),
    area: z.number().optional(),
    faces: z.number().optional(),
    edges: z.number().optional(),
    vertices: z.number().optional(),
    bbox: z.tuple([V3, V3]).optional(),
    /** Which engine and build made it (Niulang D0023). */
    engine: z.string(),
    steps: z.array(StepResult).default([]),
    refChanges: z.array(RefChange).default([]),
    /** Faces of the result that no feature named (should be 0 for a body with history). */
    unnamed: z.number().default(0),
    /** A failed fillet's or chamfer's edges as polylines (mm), drawn dashed red in 3D. */
    failedEdges: z.object({ feature: z.string(), lines: z.array(z.array(V3)) }).optional(),
    /** v8 (Niulang D0179): open surfaces left at the end (not knitted into the solid), by the feature they're kept under. */
    surfaces: z.array(z.object({ feature: z.string(), faces: z.number(), area: z.number() })).optional(),
  }).optional(),
  about: z.array(z.record(z.string(), z.unknown())).default([]),
  provenance: Provenance.optional(),
});
export type BodyTree = z.infer<typeof BodyTree>;

export const bodyTreeId = (body: string) => `tree-${body}`;

/** v2 → v3: the proposal's reason (all v2 kept of why) becomes the first reason. */
function fromV2(r: Record<string, unknown>): Record<string, unknown> {
  const p = r.proposal as { action?: string; by?: string; at?: string; reason?: string } | undefined;
  const reasons = p?.reason ? [{ text: p.reason, by: p.by ?? "unknown", at: p.at ?? "", action: p.action === "delete" || p.action === "edit" ? p.action : "add", proposed: true }] : [];
  return { ...r, schemaVersion: FEATURE_SCHEMA_VERSION, reasons };
}

/** Read a feature node, migrating v1 (batch 11's pad, its `result` moves to the body tree) and v2 (D0098). */
export function parseFeature(raw: unknown): Feature {
  const r = raw as { schemaVersion?: unknown; feature?: unknown } | null;
  if (r?.schemaVersion === 1) {
    if (r.feature !== "pad") throw new Error(`feature schemaVersion 1 only had pads (this one is "${String(r.feature)}")`);
    const { result: _r, ...rest } = r as Record<string, unknown>;
    return Feature.parse(fromV2(rest));
  }
  if (r?.schemaVersion === 2) return Feature.parse(fromV2(r as Record<string, unknown>));
  // v4, v5, v7, v8 and v9 only added kinds and fields, v6 `exprs`, v10 (K) kinds and fields: read as they are. v11: an older edge flange doesn't mitre (D0209). v12: an older base flange keeps its radius (1 when absent, D0225). v13 only added `colour` (D0227), v14 options of pads, pockets, patterns, revolves and direct edits (0240), v15 `tolerances` (0246), v16 options of lofts, sweeps, pads, pockets, thickens and trims (0241), v17 an imported mesh (0247), v18 a mesh's mend and fewer triangles, a step's `note`, and a mesh body that starts as a copy or a cut-off side (0249).
  if (typeof r?.schemaVersion === "number" && r.schemaVersion >= 3 && r.schemaVersion < FEATURE_SCHEMA_VERSION) return Feature.parse({ ...(r as object), ...(r.feature === "edge-flange" && (r.schemaVersion as number) < 11 && (r as { mitre?: unknown }).mitre === undefined ? { mitre: false } : {}), ...(r.feature === "base-flange" && (r.schemaVersion as number) < 12 && (r as { radius?: unknown }).radius === undefined ? { radius: 1 } : {}), schemaVersion: FEATURE_SCHEMA_VERSION });
  if (r?.schemaVersion !== FEATURE_SCHEMA_VERSION) throw new Error(`feature schemaVersion ${String(r?.schemaVersion)} isn't known here (this build reads 1 to ${FEATURE_SCHEMA_VERSION})`);
  return Feature.parse(raw);
}

/** Read a body tree (new in v2: there is no v1 tree; `treeFromV1` makes one for a v1 pad's body). v2 and v3 trees are the same. */
export function parseBodyTree(raw: unknown): BodyTree {
  const v = (raw as { schemaVersion?: unknown } | null)?.schemaVersion;
  // Trees didn't change from v2 to v12 (only features did); v13 added `colour` and `faceColours` (D0227), v14 to v16 nothing, v17 the mesh kind in use (0247), v18 a step's `note` (0249): every earlier version reads as it is.
  if (typeof v === "number" && v >= 2 && v < FEATURE_SCHEMA_VERSION) return BodyTree.parse({ ...(raw as object), schemaVersion: FEATURE_SCHEMA_VERSION });
  if (v !== FEATURE_SCHEMA_VERSION) throw new Error(`body-tree schemaVersion ${String(v)} isn't known here (this build reads 2 to ${FEATURE_SCHEMA_VERSION})`);
  return BodyTree.parse(raw);
}

/** The migration of a v1 body (one pad, D0029): a history tree of that one feature, built when its STEP was written. */
export function treeFromV1(body: string, features: readonly string[], v1Result?: { volume: number; area: number; faces: number; edges: number; vertices: number; bbox: [[number, number, number], [number, number, number]]; engine: string }): BodyTree {
  return BodyTree.parse({
    id: bodyTreeId(body), kind: "body-tree", schemaVersion: FEATURE_SCHEMA_VERSION, body, bodyKind: "brep", history: true, features: [...features],
    ...(v1Result ? { result: { status: "ok", ...v1Result, steps: features.map((f) => ({ feature: f, status: "ok", volume: v1Result.volume, faces: v1Result.faces })) } } : {}),
    about: [{ subject: `body:${body}` }],
  });
}

/** A ref id for a face a feature made: stable across recomputes (same feature, same role, same sketch element or edge pick). */
export function featureRefId(feature: string, role: RefRole, element?: string): string {
  return `ref-${feature}-${role === "edge" ? element : role}${role === "side" && element ? `-${element}` : ""}`;
}

/** The role of a face a feature made (D0030); `face` (v8): the one face of a fill or ruled surface. */
export type RefRole = "start" | "end" | "side" | "edge" | "face";

/** The readable name beside it (Niulang D0003). */
export function featureRefName(title: string, role: RefRole, element?: string): string {
  if (role === "edge") return `${title} face ${element?.replace(/^e/, "")}`;
  if (role === "face") return `${title} face`;
  return role === "side" ? `${title} side ${element}` : `${title} ${role} face`;
}

/** Every ref a feature uses (its edge picks and direct-edit faces). */
export function refsUsed(f: Feature): string[] {
  if (f.feature === "fillet" || f.feature === "chamfer") return [...new Set(f.edges.flatMap((e) => ("between" in e ? e.between : [e.of])))];
  const ofEdge = (e: EdgePick | undefined) => (!e ? [] : "between" in e ? e.between : [e.of]);
  if (f.feature === "direct") {
    const p = f.params as { planeRef?: unknown; axisRef?: unknown; axisEdge?: EdgePick };
    return [...new Set([...f.faces, ...[p.planeRef, p.axisRef].filter((x): x is string => typeof x === "string"), ...ofEdge(p.axisEdge)])];
  }
  // v14 (Niulang 0240): the face a pad ends at, a pattern's picked plane or axis, a revolve's picked axis.
  if (f.feature === "pad" || f.feature === "pocket") return [...new Set([...(f.type === "up-to-face" && f.upTo ? [f.upTo] : []), ...(f.onto ? [f.onto] : [])])];
  if (f.feature === "pattern") return [...new Set([...(f.planeRef ? [f.planeRef] : []), ...(f.axisRef ? [f.axisRef] : []), ...ofEdge(f.axisEdge)])];
  if ((f.feature === "revolve" || f.feature === "groove" || f.feature === "surface-revolve") && "edge" in f.axis) return [...new Set(ofEdge(f.axis.edge))];
  if (f.feature === "thicken") return [...new Set(f.faces)];
  if (f.feature === "face-fillet") return [...new Set(f.faces)];
  if (f.feature === "edge-flange" || f.feature === "hem" || f.feature === "jog") return [f.edge];
  if (f.feature === "snap-clip") return [f.face]; // its wall is another body's
  if (f.feature === "snap-catch") return [f.wall];
  return [];
}

/** The surfaces (feature ids) a surface feature uses (v8): the ones it trims, knits or takes open edges from. */
export function surfacesUsed(f: Feature): string[] {
  const of = (c: CurveSource) => ("surface" in c ? [c.surface] : []);
  if (f.feature === "fill") return [...new Set(f.edges.flatMap(of))];
  if (f.feature === "ruled" || f.feature === "boundary") return [...new Set(f.curves.flatMap(of))];
  if (f.feature === "trim") return [...new Set([f.surface, ...(f.by ? [f.by] : [])])];
  if (f.feature === "knit") return [...new Set(f.surfaces)];
  if (f.feature === "thicken") return f.surface ? [f.surface] : [];
  return [];
}

/** Does a feature leave an open surface under its own id or its surface's (what a trim, knit or thicken can take)? An offset surface does (Niulang 0241). */
export const givesSurface = (f: Feature): boolean => (SURFACE_KINDS as readonly string[]).includes(f.feature) || (f.feature === "thicken" && f.result === "surface");

/** The sketches (ids) a feature is made from: its own, a loft's sections and guides, a sweep's profile, paths and guide, a surface's curves. */
export function sketchesUsed(f: Feature): string[] {
  const of = (c: CurveSource) => ("sketch" in c ? [c.sketch] : []);
  if (f.feature === "frame") return [...new Set(f.sketches)];
  if (f.feature === "loft") return [...new Set([...f.sections, ...(f.guides ?? [])])];
  if (f.feature === "sweep") return [...new Set([f.profile, ...(f.path ? [f.path] : []), ...(f.paths ?? []), ...(f.guide ? [f.guide] : [])])];
  if (f.feature === "pattern") return f.path ? [f.path] : [];
  if (f.feature === "fill") return [...new Set(f.edges.flatMap(of))];
  if (f.feature === "ruled" || f.feature === "boundary") return [...new Set(f.curves.flatMap(of))];
  return "sketch" in f ? [f.sketch] : [];
}

/** Every ref a feature made. */
export function refsMade(f: Feature): string[] {
  return [f.refs.start, f.refs.end, ...Object.values(f.refs.sides), ...Object.values(f.refs.edges ?? {})].filter((x): x is string => !!x);
}

/** The feature type in words, as the tree and Details show it. */
export const FEATURE_WORDS: Record<FeatureType, string> = {frame: "frame", "snap-clip": "snap clip", "snap-catch": "snap catch", pad: "pad", pocket: "pocket", fillet: "fillet", chamfer: "chamfer", imported: "imported STEP", direct: "direct edit", revolve: "revolve", groove: "groove", shell: "shell", loft: "loft", pattern: "pattern", sweep: "sweep", draft: "draft", boolean: "boolean", hole: "hole", split: "split", "face-fillet": "face fillet", rib: "rib", thicken: "thicken", "surface-extrude": "extruded surface", "surface-revolve": "revolved surface", fill: "fill surface", ruled: "ruled surface", boundary: "boundary surface", trim: "trim", knit: "knit", "base-flange": "base flange", "edge-flange": "edge flange", hem: "hem", jog: "jog"};

/** A type name's word (Niulang D0098), as the Items list shows it beside the purpose name: "Pocket 2". */
export const TYPE_NAME_WORDS: Record<FeatureType, string> = {frame: "Frame", "snap-clip": "Snap clip", "snap-catch": "Snap catch", pad: "Pad", pocket: "Pocket", fillet: "Fillet", chamfer: "Chamfer", imported: "Imported STEP", direct: "Direct edit", revolve: "Revolve", groove: "Groove", shell: "Shell", loft: "Loft", pattern: "Pattern", sweep: "Sweep", draft: "Draft", boolean: "Boolean", hole: "Hole", split: "Split", "face-fillet": "Face fillet", rib: "Rib", thicken: "Thicken", "surface-extrude": "Surface extrude", "surface-revolve": "Surface revolve", fill: "Fill", ruled: "Ruled", boundary: "Boundary", trim: "Trim", knit: "Knit", "base-flange": "Base flange", "edge-flange": "Edge flange", hem: "Hem", jog: "Jog"};

const typeNumber = (type: FeatureType, name: string | undefined): number | undefined => {
  const m = name?.match(/^(.*) (\d+)$/);
  return m && m[1] === TYPE_NAME_WORDS[type] ? Number(m[2]) : undefined;
};

/**
 * The next type name for a new feature of `type` in a body: one more than the highest number of that type the
 * body has ever used (deleted features included, D0016 keeps them), so a number is never given twice.
 */
export function nextTypeName(type: FeatureType, inBody: Iterable<Pick<Feature, "feature" | "typeName">>): string {
  let n = 0;
  for (const f of inBody) if (f.feature === type) n = Math.max(n, typeNumber(type, f.typeName) ?? 0);
  return `${TYPE_NAME_WORDS[type]} ${n + 1}`;
}

/**
 * Give type names to features read without one (v2, D0098), deterministically: in body order (then the deleted
 * ones, which are out of the order, by id), each takes the next free number of its type, so names stored already
 * keep theirs. Returns the features in the same order as given, with `typeName` set.
 */
export function fillTypeNames<T extends Pick<Feature, "id" | "feature" | "typeName">>(order: readonly string[], features: readonly T[]): T[] {
  if (features.every((f) => f.typeName)) return [...features];
  const pos = new Map(order.map((id, i) => [id, i] as const));
  const sorted = [...features].sort((a, b) => (pos.get(a.id) ?? Infinity) - (pos.get(b.id) ?? Infinity) || a.id.localeCompare(b.id));
  const named: T[] = features.filter((f) => f.typeName);
  const out = new Map<string, T>(named.map((f) => [f.id, f] as const));
  for (const f of sorted) {
    if (f.typeName) continue;
    const g = { ...f, typeName: nextTypeName(f.feature, [...out.values()]) };
    out.set(f.id, g);
  }
  return features.map((f) => out.get(f.id)!);
}

/** The reason a feature exists (its first) and the latest one, for one line of words (D0098). */
export function reasonWords(f: Pick<Feature, "reasons">): string {
  const r = f.reasons;
  if (!r.length) return "";
  const first = `why: ${r[0]!.text}`;
  return r.length > 1 ? `${first}; last change: ${r[r.length - 1]!.text}` : first;
}
