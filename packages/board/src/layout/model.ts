/**
 * Zhinü's layout database (D0236 §2, D0247): the master copy of a board or a chip layout.
 *
 * One model for PCB and IC. IC is the general case (cells, hierarchy, layers by number, GDS); PCB
 * features (pads with drills, vias, copper pours, 3D models, footprint fields) go on top in `pcb`
 * records. The viewer's `Board` (model.ts, D0063) is a projection of this database
 * (`boardFromLayout`), so the board view stays as it is.
 *
 * Conventions:
 * - **Integer nanometres** for every length and coordinate (KiCad's internal unit, and 64-bit-safe up
 *   to 9e15 nm = 9000 km; JavaScript integers are exact to 2^53 nm ≈ 9000 km too). Angles are degrees
 *   (numbers), counter-clockwise as drawn; scales are plain numbers.
 * - y grows downward, as in KiCad's PCB editor (the board model's convention). GDS has y up: the GDS
 *   reader and writer flip y, so a cell drawn here looks the same in KLayout.
 * - **True arcs**: an arc is three integer points (start, a point on the arc, end), exact for any
 *   radius and angle; it is approximated by straight segments only on export, to the technology's
 *   `arcTolerance` (GDS has no general arcs).
 * - A **cell** holds shapes and instances of other cells; a footprint is a cell, so is a transistor or a
 *   standard cell. An **instance** places a cell: at, rotation, mirror, magnification, optional array.
 * - Layers are named by the technology file (D0248), each with a role; shapes refer to a layer by id.
 */
import { z } from "zod";
import { withLength } from "../pcb-extras.ts";

/**
 * v1 (2026-11-26): first version (D0247).
 * v2 (2026-11-26): zones keep their outline and settings and may be on several layers (`layers`, `fills`
 * per layer), keep-outs are zones with `keepout`; pads and vias keep their padstack details; footprint
 * cells keep their pad defaults and zones; the technology keeps board mask/paste settings; a cell may have
 * its own technology and named pins, and an instance may join a cell of another technology through a pin
 * map (chiplets). D0271–D0274. `migrateLayout` reads v1.
 * v3 (2026-11-27): a PCB technology may carry its `stackup` (the dielectrics between copper layers, with
 * material, thickness, εr; the fab's stackup name), and a zone may be a `plane` (D0321, D0323). v2 reads
 * as v3 unchanged (both fields are optional).
 * v4 (2026-12-01): technology rules may use three more check kinds (batch 21 item H, D0408): `silk-clearance`
 * (silkscreen to the solder mask opening, KiCad's silk_clearance on a mask layer), `pad-size` (smallest SMD pad),
 * `slot-width` (smallest slot, plated or not). v3 reads as v4 unchanged (the enum only grew).
 * v5 (2026-12-01): a technology's sources, rule citations and order reviews (D0410, D0413).
 * v6 (2026-12-02): technology rules: check `same-net-spacing`, and `hole` (via / pth / npth / castellated) beside `layer`
 * for hole-to-copper rules on one kind of copper layer (batch 22 item D, D0414, D0415). v5 reads as v6 unchanged.
 * v7 (2026-12-02): a text may be `unlocked` (a footprint text KiCad doesn't keep upright) or `knockout` (batch 22
 * item E, D0418). v6 reads as v7 unchanged (both optional; absent = kept upright and not knocked out, KiCad's defaults).
 * v8 (2026-12-06): every object may carry an `id` (instances, vias, zones, pins, pads, as shapes did) and an `ord` (its
 * place in its list), so the knowledge
 * base's `layout.jsonl` (batch 27 e17, D0483) can write one object per line; `layout-jsonl.ts` gives ids to objects
 * without one. v7 reads as v8 unchanged (the field is optional).
 * v9 (2026-12-25): an instance may be a `block`, the layout of another cell placed in this one (D0541). v8 reads as v9
 * unchanged (the field is optional); an older Zhinü refuses a v9 file rather than leave a block's copper out.
 * v10 (2026-12-26): a block's cell may hold blocks, a block may be on the other side of the board (`mirror`) and may be
 * not fitted (`block.dnp`) (batch 49 item 6). v9 reads as v10 unchanged: it had none of these.
 * v11 (2026-12-31): a teardrop zone keeps what it was made with (`teardropShape`), a via may belong to a set of
 * stitching vias (`stitch`) and the cell says what each set was made with (`stitching`) (D0551). v10 reads as v11 unchanged
 * (the fields are optional), and a layout with none of them is still written as v10 (`layoutFileVersion`), so an older
 * Zhinü goes on opening it.
 */
export const LAYOUT_SCHEMA_VERSION = 11;

/** Integer nanometres. */
export const Nm = z.number().int();
export type Nm = number;

/** Zone, pad, via, footprint and board records in nm (pcb-extras.ts, D0271, D0272). */
const NM = withLength(Nm);
export const LayoutZoneSettings = NM.zone;
export type LayoutZoneSettings = z.infer<typeof LayoutZoneSettings>;
export const LayoutPadDetails = NM.pad;
export type LayoutPadDetails = z.infer<typeof LayoutPadDetails>;
export const LayoutViaDetails = NM.via;
export type LayoutViaDetails = z.infer<typeof LayoutViaDetails>;
export const LayoutFootprintSettings = NM.footprint;
export type LayoutFootprintSettings = z.infer<typeof LayoutFootprintSettings>;
export const LayoutBoardSetup = NM.setup;
export type LayoutBoardSetup = z.infer<typeof LayoutBoardSetup>;

export const NmPoint = z.object({ x: Nm, y: Nm });
export type NmPoint = z.infer<typeof NmPoint>;

/**
 * What a layer is for (D0236 §2). PCB and IC roles in one list: a checker or exporter asks the role, not
 * the name. `marker` is a layer with no physical meaning of its own (IC marker layers, user drawings).
 */
export const LayerRole = z.enum([
  "conductor", // copper, metal, poly
  "cut", // contacts and vias (IC): a hole between two conductors, filled
  "drill", // drilled holes (PCB)
  "active", // IC diffusion (COMP, active)
  "well", // IC wells
  "implant", // IC implants (N+, P+)
  "mask", // solder mask; IC pad opening
  "paste", // solder paste stencil
  "silk", // silkscreen / legend
  "fab", // assembly drawing
  "courtyard", // part keep-clear outline
  "outline", // board outline (edge cuts), die boundary
  "keepout", // keep-out areas
  "marker", // drawings, comments, marker layers
  "other",
]);
export type LayerRole = z.infer<typeof LayerRole>;

export const TechLayer = z.object({
  /** Stable id used by shapes ("F.Cu", "Metal1"). */
  id: z.string(),
  /** The name people see (KiCad user names, the PDK's name). */
  name: z.string(),
  role: LayerRole,
  /** PCB: which face (outer copper, mask, silk, …); inner layers have none. */
  side: z.enum(["top", "bottom"]).optional(),
  /** Physical order from top (0) down, conductors and dielectrics together. */
  order: z.number().int(),
  thickness: Nm.optional(),
  /** GDS layer / datatype (IC; PCB layers may have one for GDS export). */
  gds: z.object({ layer: z.number().int().min(0).max(65535), datatype: z.number().int().min(0).max(65535) }).optional(),
  /** The source tool's own kind for this layer when it doesn't map one-to-one onto a role (KiCad "drawing" vs "other"). */
  sourceKind: z.string().optional(),
});
export type TechLayer = z.infer<typeof TechLayer>;

/**
 * Where a rule's number is in its source (D0410): the source (an id in the technology's `sources`), the text quoted
 * from it, and how to find that text again (the refresh check, D0412): optional headings it comes after (`after`, in
 * order), the `label` that starts the line, and `pick`, which number after the label is the rule's value (0 = first).
 * A PDK rule names its deck rule (`deckRule`, "M1.1") and file instead of a quote.
 */
export const TechCite = z.object({
  source: z.string(),
  quote: z.string().optional(),
  label: z.string().optional(),
  after: z.array(z.string()).optional(),
  pick: z.number().int().min(0).optional(),
  /** The value's unit in the quote ("mm", "mil", "um"); default mm for a PCB, um for an IC. */
  unit: z.enum(["mm", "mil", "um", "nm"]).optional(),
  deckRule: z.string().optional(),
  file: z.string().optional(),
  /** Date (YYYY-MM-DD) this line was last read in the source. */
  read: z.string().optional(),
});
export type TechCite = z.infer<typeof TechCite>;

/** A fab's review of a real order against a rule (D0413, Niulang PLAN §5.8 "learn from what got made"). */
export const TechReview = z.object({
  /** The person who recorded it (a human: only people verify, D0016). */
  by: z.string(),
  date: z.string(),
  /** The order (fab's order or file number). */
  order: z.string(),
  /** passed: the fab made it at this value without a query; queried: the fab asked or changed something; failed. */
  result: z.enum(["passed", "queried", "failed"]),
  /** The value the order had at its tightest for this rule, nm (what it proves). */
  at: Nm.optional(),
  note: z.string().optional(),
});
export type TechReview = z.infer<typeof TechReview>;

/**
 * A rule record (D0237 §2): plain data, diffable, with its reason. Only the common checks are named here;
 * the DRC (D0236 step 3) reads them. `min`/`max` in nm.
 */
export const TechRule = z.object({
  id: z.string(),
  /** "hole-clearance" (batch 19 item 6, additive): a drilled hole's edge to copper of another net (KiCad's hole_clearance). */
  /** "silk-clearance", "pad-size", "slot-width" (v4, D0408): pad to silkscreen, smallest SMD pad, smallest slot width (`layer` "pth" / "npth"). */
  check: z.enum(["width", "spacing", "enclosure", "area", "drill", "annular", "edge", "via", "hole-to-hole", "hole-clearance", "text-height", "density", "silk-clearance", "pad-size", "slot-width", "same-net-spacing"]),
  layer: z.string().optional(),
  /** Which holes a hole rule is for when `layer` names copper (v6, D0414): `via` a via's hole, `pth` a plated pad hole, `npth` an unplated one, `castellated` a castellated pad's. `layer` "pth" / "npth" still means the same. */
  hole: z.enum(["pth", "npth", "via", "castellated"]).optional(),
  /** Second layer for two-layer checks (enclosure: `layer` encloses `other`). */
  other: z.string().optional(),
  min: Nm.optional(),
  max: Nm.optional(),
  why: z.string(),
  /** Where the number comes from (a fab's page, a PDK file), and whether it was checked. */
  source: z.string(),
  /** Exactly where in the source (v5, D0410): the quoted line it came from, or the deck rule id for a PDK. */
  cite: TechCite.optional(),
  /** A fab's own review of a real order, recorded against this rule (v5, D0413); only people record these (D0016). */
  reviews: z.array(TechReview).optional(),
});
export type TechRule = z.infer<typeof TechRule>;


/** One source of a technology's numbers (D0410): a fab's page, a PDK's file. */
export const TechSource = z.object({
  id: z.string(),
  title: z.string(),
  url: z.string().optional(),
  file: z.string().optional(),
  /** Date (YYYY-MM-DD) the rules were last checked against this source (by a refresh check or by hand). */
  checked: z.string().optional(),
  note: z.string().optional(),
});
export type TechSource = z.infer<typeof TechSource>;

/**
 * A dielectric of a PCB stackup (D0321): what lies between two copper layers. KiCad's BOARD_STACKUP item of type
 * "core" or "prepreg" (pcbnew/board_stackup_manager/board_stackup.cpp, FormatBoardStackup): thickness, material,
 * epsilon_r, loss_tangent; several plies of one prepreg are one dielectric here (KiCad's sublayers).
 */
export const StackupDielectric = z.object({
  /** The copper layer above and below (ids in the technology's layers). */
  above: z.string(),
  below: z.string(),
  kind: z.enum(["core", "prepreg"]),
  /** As the fab names it ("7628", "Core", "NP-155F"). */
  material: z.string(),
  thickness: Nm,
  er: z.number().positive(),
  lossTangent: z.number().min(0).optional(),
});
export type StackupDielectric = z.infer<typeof StackupDielectric>;

/** A PCB's layer stack (D0321): the fab's name for it and its dielectrics, top down; copper thicknesses are on the layers. */
export const Stackup = z.object({
  /** The fab's stackup name ("JLC04161H-7628"). */
  name: z.string().optional(),
  dielectrics: z.array(StackupDielectric),
  /** Surface finish as KiCad writes it (copper_finish), e.g. "HAL lead-free", "ENIG". */
  finish: z.string().optional(),
});
export type Stackup = z.infer<typeof Stackup>;

/** A technology file (D0236 §2, D0248): the process a layout is made in. */
export const Technology = z.object({
  id: z.string(),
  name: z.string(),
  /** `package`: an interposer or package substrate (chiplets, D0274); its rules work like a PCB's, finer. */
  kind: z.enum(["pcb", "ic", "package"]),
  layers: z.array(TechLayer),
  rules: z.array(TechRule).default([]),
  /** Largest distance a straight-segment approximation of an arc may stray from it, on export. */
  arcTolerance: Nm,
  /** Smallest step the process draws on (IC manufacturing grid; PCB: 1 nm). */
  grid: Nm.default(1),
  /** PCB: finished board thickness. */
  thickness: Nm.optional(),
  /** Where the technology's data comes from, and how sure we are of it. */
  source: z.string(),
  /** PCB: board-wide mask and paste settings as the source has them (KiCad (setup …), D0272). */
  pcb: LayoutBoardSetup.optional(),
  /** PCB: the layer stack between the copper layers (v3, D0321). Absent: KiCad's default (dielectrics shared out evenly). */
  stackup: Stackup.optional(),
  /** The sources the rules cite (v5, D0410), with when each was last checked. */
  sources: z.array(TechSource).optional(),
});
export type Technology = z.infer<typeof Technology>;

/** Geometry. Every shape is on a layer and may belong to a net (copper and metal). */
export const Geom = z.discriminatedUnion("type", [
  /** A wire: straight segments with a width. Ends: round (KiCad tracks), flat (GDS 0), extended by half the width (GDS 2). */
  z.object({ type: z.literal("path"), points: z.array(NmPoint).min(2), width: Nm, ends: z.enum(["round", "flat", "extended"]).default("round") }),
  /** A true arc through `mid`, stroked with `width` (0: a curve with no width, e.g. an outline), round ends. */
  z.object({ type: z.literal("arc"), start: NmPoint, mid: NmPoint, end: NmPoint, width: Nm }),
  z.object({ type: z.literal("circle"), center: NmPoint, radius: Nm, width: Nm, filled: z.boolean() }),
  /** A polygon outline; `width` > 0 strokes it (PCB drawings); `holes` are cut out of a filled polygon. */
  z.object({ type: z.literal("polygon"), points: z.array(NmPoint), width: Nm.default(0), filled: z.boolean().default(true), holes: z.array(z.array(NmPoint)).optional() }),
  z.object({
    type: z.literal("text"), at: NmPoint, text: z.string(), size: Nm, rotation: z.number().default(0), mirrored: z.boolean().default(false),
    /** Font as the source has it: character width, stroke thickness, bold, italic, justification words. */
    width: Nm.optional(), thickness: Nm.optional(), bold: z.boolean().optional(), italic: z.boolean().optional(), justify: z.array(z.string()).optional(),
    /** The text as the source wrote it when it has variables ("${REFERENCE}"); `text` is what it shows. */
    template: z.string().optional(),
    /** A footprint's text that is not kept upright (KiCad `(unlocked yes)`, v7, D0418): drawn and turned at its own angle. */
    unlocked: z.boolean().optional(),
    /** Knockout (v7, D0418): a filled box around the text with the text cut out (KiCad `(layer … knockout)`). */
    knockout: z.boolean().optional(),
  }),
]);
export type Geom = z.infer<typeof Geom>;

/** What a shape is in the design, where the layer alone doesn't say (copper tracks vs copper drawings). */
export const ShapePurpose = z.enum(["drawing", "track", "outline", "label"]);

export const LayoutShape = z.object({
  /** Set by commands (D0004) so later commands can name the shape; imported shapes may have none yet. */
  id: z.string().optional(),
  /** Where it sits in its list (v8, D0483): a fractional key, so `layout.jsonl` keeps the order (draw, export, proposals by index). */
  ord: z.string().optional(),
  layer: z.string(),
  net: z.string().nullable().optional(),
  purpose: ShapePurpose.default("drawing"),
  geom: Geom,
});
export type LayoutShape = z.infer<typeof LayoutShape>;

/** PCB padstack: one pad of a footprint cell, in the cell's frame. */
export const CellPad = z.object({
  /** Stable id (v8, D0483): the pad's line in `layout.jsonl`. */
  id: z.string().optional(),
  /** Where it sits in its list (v8, D0483): a fractional key, so `layout.jsonl` keeps the order (draw, export, proposals by index). */
  ord: z.string().optional(),
  number: z.string(),
  kind: z.enum(["smd", "tht", "npth", "connector"]),
  shape: z.enum(["circle", "rect", "roundrect", "oval", "trapezoid", "custom"]),
  at: NmPoint,
  /** Relative to the instance's rotation (the instance adds its own). */
  rotation: z.number().default(0),
  size: z.object({ w: Nm, h: Nm }),
  outline: z.array(NmPoint).optional(),
  drill: z.object({ w: Nm, h: Nm }).optional(),
  layers: z.array(z.string()),
  /** Non-copper layers as the source wrote them (mask and paste openings, "*.Mask"). */
  otherLayers: z.array(z.string()).optional(),
  pinFunction: z.string().optional(),
  pinType: z.string().optional(),
  /** Corners, offset, margins, thermal relief, per-layer padstack (D0272). */
  details: LayoutPadDetails.optional(),
  /** Custom pads: every primitive in the cell's frame, when there is more than the polygon in `outline`. */
  primitives: z.array(Geom).optional(),
});
export type CellPad = z.infer<typeof CellPad>;

export const Model3dRef = z.object({
  path: z.string(),
  offset: z.object({ x: Nm, y: Nm, z: Nm }),
  rotation: z.object({ x: z.number(), y: z.number(), z: z.number() }),
  scale: z.object({ x: z.number(), y: z.number(), z: z.number() }),
});

export const Instance = z.object({
  /** Stable id (v8, D0483): the instance's line in `layout.jsonl`; the name (a reference designator) may change. */
  id: z.string().optional(),
  /** Where it sits in its list (v8, D0483): a fractional key, so `layout.jsonl` keeps the order (draw, export, proposals by index). */
  ord: z.string().optional(),
  /** Unique in its parent cell: the reference designator for a footprint ("R1"), an instance name on a chip. */
  name: z.string(),
  cell: z.string(),
  at: NmPoint,
  rotation: z.number().default(0),
  /** Mirrored about the x axis before rotating (GDS STRANS reflection). */
  mirror: z.boolean().default(false),
  mag: z.number().positive().default(1),
  /**
   * An instance of a cell made in another technology (a die on a package substrate or a board, D0274): how the
   * child's pins (bumps, balls) land on the parent's (landing pads). `child` names a pin of the instance's
   * cell (`Cell.pins`), `parent` a pin or pad of the parent cell ("U1.A3" or a pin name); `net` the parent's net.
   */
  join: z.object({ pins: z.array(z.object({ child: z.string(), parent: z.string(), net: z.string().nullable().optional() })) }).optional(),
  /** An array of copies (GDS AREF): `cols` × `rows`, steps between columns and rows. */
  array: z.object({ cols: z.number().int().positive(), rows: z.number().int().positive(), col: NmPoint, row: NmPoint }).optional(),
  /** The source's id (KiCad uuid). */
  sourceId: z.string().optional(),
  /** Locked in place (KiCad's footprint lock, IC instances too): moves, rotations and flips refuse it until unlocked (D0260). */
  locked: z.boolean().optional(),
  /**
   * The layout of another cell, placed as one block (v9, D0541): `cell` holds a copy of its board cell. blocks.ts takes it
   * apart for everything that reads copper. With `mirror` it is on the other side of the board (v10).
   */
  block: z
    .object({
      /** The original: its id and its name when it was copied. */
      from: z.string(),
      name: z.string(),
      /** What the original held when it was copied; another hash now means it has changed since. */
      hash: z.string(),
      /** The part's pins in the schematic above → its own net on each (a pin with none isn't here). */
      pins: z.record(z.string(), z.string()).default({}),
      /** Its nets that reach its pins → the parent's net there. Its other nets are its own ("A1/SENSE"). */
      nets: z.record(z.string(), z.string()).default({}),
      /** Marked "do not populate" in the schematic it was copied from, or for one order: none of its parts is fitted (v10). */
      dnp: z.boolean().optional(),
      /** Each part in it → its symbols in the original's schematic, one per unit, each as its page's path and its id (v10): a designator may go to another part later. Absent: placed before this was kept. */
      parts: z.record(z.string(), z.array(z.string())).optional(),
    })
    .optional(),
  /** PCB-only data of a placed footprint. */
  pcb: z
    .object({
      side: z.enum(["top", "bottom"]),
      value: z.string().default(""),
      /** Net of each of the cell's pads, in the cell's pad order (null: unconnected). */
      nets: z.array(z.string().nullable()),
      /** Texts drawn for this instance (reference, value, …), board coordinates. */
      labels: z.array(LayoutShape).default([]),
      /** Where each label goes among the footprint's drawings (cell shapes and labels together), so viewers draw them in the source's order. */
      labelOrder: z.array(z.number().int().min(0)).optional(),
      models: z.array(Model3dRef).default([]),
      dnp: z.boolean().default(false),
      testPoint: z.boolean().default(false),
      height: Nm.optional(),
      mount: z.enum(["smd", "tht", "other"]).optional(),
      excludeFromPos: z.boolean().optional(),
      excludeFromBom: z.boolean().optional(),
      fields: z.record(z.string(), z.string()).optional(),
    })
    .optional(),
});
export type Instance = z.infer<typeof Instance>;

/** What a set of stitching vias was made with (v11, D0551, stitching.ts): once in the cell (`Cell.stitching`), its vias name it. */
export const ViaStitch = z.object({
  /** The set's name, unique on the board ("GND stitching 1"). */
  set: z.string(),
  /** `grid`: filling an area; `track`: rows beside tracks; `edge`: a row inside a pour's edge. */
  kind: z.enum(["grid", "track", "edge"]),
  pitch: Nm,
  /** Every other row moved by half a pitch. */
  stagger: z.boolean().optional(),
  /** Rows beside tracks or a pour's edge: the gap from the track's or pour's edge to the via's copper. */
  gap: Nm.optional(),
  /** Vias inside parts' courtyards allowed. */
  underParts: z.boolean().optional(),
  /** Ids of the pours or tracks it was made for; none: every pour of the net. */
  of: z.array(z.string()).optional(),
  area: z.array(NmPoint).optional(),
});
export type ViaStitch = z.infer<typeof ViaStitch>;

export const LayoutVia = z.object({
  /** Stable id (v8, D0483). */
  id: z.string().optional(),
  /** Where it sits in its list (v8, D0483): a fractional key, so `layout.jsonl` keeps the order (draw, export, proposals by index). */
  ord: z.string().optional(),
  at: NmPoint,
  net: z.string().nullable(),
  diameter: Nm,
  drill: Nm,
  from: z.string(),
  to: z.string(),
  tented: z.array(z.enum(["top", "bottom"])).default([]),
  /** Via type, per-layer sizes, unused-layer removal (D0272). */
  details: LayoutViaDetails.optional(),
  /** A stitching or fence via (v11, D0551): the set it is in, by name (`Cell.stitching`), to make it again or take it off as one. */
  stitch: z.string().optional(),
});
export type LayoutVia = z.infer<typeof LayoutVia>;

/**
 * A zone (D0271): a copper pour or a keep-out (rule area), on one or more layers: its outline and settings
 * as drawn (`LayoutZoneSettings`: priority, clearance, min width, thermal relief, island removal,
 * connection, keep-out rules) and, per layer, its fill as last computed (KiCad's when imported; Zhinü's
 * filler comes with D0236 step 5). A zone with no `outline` (from a v1 file or a fab package) is known by
 * its fill only. Not PCB-only: an IC fill or a package plane is a zone too.
 */
export const LayoutZone = LayoutZoneSettings.omit({ layers: true }).extend({
  /** Stable id (v8, D0483): the zone's line in `layout.jsonl` and its fills' key in the derived cache. */
  id: z.string().optional(),
  /** Where it sits in its list (v8, D0483): a fractional key, so `layout.jsonl` keeps the order (draw, export, proposals by index). */
  ord: z.string().optional(),
  net: z.string().nullable(),
  /**
   * A plane (v3, D0323): the layer's copper for this net, the whole board unless the outline says less. The
   * router connects the net's pads to it by a via instead of routing tracks, and keeps other nets' tracks off
   * the layer (their vias pass; the filler clears round them).
   */
  plane: z.boolean().optional(),
  layers: z.array(z.string()).min(1),
  fills: z.array(z.object({ layer: z.string(), points: z.array(NmPoint), island: z.boolean().optional() })).default([]),
});
export type LayoutZone = z.infer<typeof LayoutZone>;

/**
 * A named connection point of a cell (D0274): a die's bump or pad opening, a package's ball, an IC cell's
 * pin label. What an instance's `join` maps between technologies.
 */
export const CellPin = z.object({
  /** Stable id (v8, D0483). */
  id: z.string().optional(),
  /** Where it sits in its list (v8, D0483): a fractional key, so `layout.jsonl` keeps the order (draw, export, proposals by index). */
  ord: z.string().optional(),
  name: z.string(),
  at: NmPoint,
  layer: z.string(),
  /** The pad opening or bump outline, in the cell's frame, if known. */
  geom: Geom.optional(),
  net: z.string().nullable().optional(),
});
export type CellPin = z.infer<typeof CellPin>;

export const Cell = z.object({
  name: z.string(),
  /** The technology this cell is made in (an id in `Layout.technologies`); absent: the layout's own `technology` (D0274). */
  technology: z.string().optional(),
  /** Named pins (bumps, balls, pin labels) (D0274). */
  pins: z.array(CellPin).optional(),
  shapes: z.array(LayoutShape).default([]),
  instances: z.array(Instance).default([]),
  /** PCB: a footprint cell's pads. */
  pads: z.array(CellPad).optional(),
  /** PCB: library id the cell came from ("Resistor_SMD:R_0603_1608Metric"). */
  libId: z.string().optional(),
  /** PCB: a footprint cell's own pad defaults and flags (D0272). */
  fp: LayoutFootprintSettings.optional(),
  /** PCB board-level items (top cell). */
  vias: z.array(LayoutVia).optional(),
  /** Zones and keep-outs: the board's (top cell), or a footprint's own in the cell's frame (D0271). */
  zones: z.array(LayoutZone).optional(),
  /** What each set of stitching vias was made with (v11, D0551), by name; kept in the order of the names. */
  stitching: z.array(ViaStitch).optional(),
  /**
   * Another cell's layout placed here (D0541) whose pours are older than its parts: a part in it was corrected on reading
   * (flip.ts `repairFlips`). Its pours can't be filled here, so fab files wait until it is updated from its original.
   */
  poursOld: z.literal(true).optional(),
});
export type Cell = z.infer<typeof Cell>;

export const LayoutSource = z.object({
  format: z.enum(["kicad_pcb", "fab", "altium_pcbdoc", "gds", "zhinu", "other"]),
  files: z.array(z.string()),
  generator: z.string().optional(),
});

export const Layout = z.object({
  layoutSchemaVersion: z.literal(LAYOUT_SCHEMA_VERSION),
  technology: Technology,
  /** Other technologies, for cells made in one (`Cell.technology`): a GF180 die on a package or a board (D0274). */
  technologies: z.array(Technology).optional(),
  /** The cell that is the board or the chip. */
  top: z.string(),
  cells: z.array(Cell),
  source: LayoutSource,
  /** Drawing origins (PCB: KiCad's auxiliary origin for fab outputs, the grid origin). */
  origins: z.object({ aux: NmPoint.optional(), grid: NmPoint.optional() }).optional(),
  /** A whole-board STEP model alongside (file name), for the 3D view. */
  step: z.string().optional(),
  warnings: z.array(z.string()).default([]),
});
export type Layout = z.infer<typeof Layout>;

/** The last version before teardrops and stitching vias (v11). */
const BEFORE_TOUCHUPS = 10;
/** The version a layout is written as: the oldest that holds all it has, so going back a version of Zhinü still opens boards without teardrops or stitching vias. */
export function layoutFileVersion(cells: readonly Cell[]): number {
  return cells.some((c) => c.stitching?.length || c.vias?.some((v) => v.stitch !== undefined) || c.zones?.some((z) => z.teardropShape)) ? LAYOUT_SCHEMA_VERSION : BEFORE_TOUCHUPS;
}

/** v1's zone: one layer, its fill only. */
interface ZoneV1 { layer: string; net: string | null; polygons: NmPoint[][] }

/**
 * Read a stored layout of any known version (D0013): v1 to v11. A v1 zone (one layer, fill only) becomes
 * a v2 zone on that layer with the same fill and no outline or settings (it was imported without them).
 * A newer file is refused with a message rather than misread.
 */
export function migrateLayout(raw: unknown): Layout {
  let v = (raw as { layoutSchemaVersion?: unknown } | null)?.layoutSchemaVersion;
  if (v === 1) {
    const r = raw as { cells?: { zones?: ZoneV1[] }[] };
    raw = {
      ...(raw as object),
      layoutSchemaVersion: 2,
      cells: (r.cells ?? []).map((c) => (c.zones ? { ...c, zones: c.zones.map((z) => ({ net: z.net, layers: [z.layer], fills: z.polygons.map((points) => ({ layer: z.layer, points })) })) } : c)),
    };
    v = 2;
  }
  // v2 → v3: only optional fields were added (stackup, plane).
  if (v === 2) (raw = { ...(raw as object), layoutSchemaVersion: 3 }), (v = 3);
  // v3 → v4: three more rule check kinds (D0408); nothing to change.
  if (v === 3) (raw = { ...(raw as object), layoutSchemaVersion: 4 }), (v = 4);
  // v4 → v5: a technology's sources, rule citations and order reviews (D0410, D0413), all optional; nothing to change.
  if (v === 4) (raw = { ...(raw as object), layoutSchemaVersion: 5 }), (v = 5);
  // v5 → v6: one more rule check kind and an optional rule field (D0414, D0415); nothing to change.
  if (v === 5) (raw = { ...(raw as object), layoutSchemaVersion: 6 }), (v = 6);
  // v6 → v7: an optional text field, `unlocked` (D0418); nothing to change.
  if (v === 6) (raw = { ...(raw as object), layoutSchemaVersion: 7 }), (v = 7);
  // v7 → v8: optional ids on every object (D0483); nothing to change.
  if (v === 7) (raw = { ...(raw as object), layoutSchemaVersion: 8 }), (v = 8);
  // v8 → v9: an optional instance field, `block` (D0541); nothing to change.
  if (v === 8) (raw = { ...(raw as object), layoutSchemaVersion: 9 }), (v = 9);
  // v9 → v10: blocks inside blocks, on the other side, not fitted (D0541); nothing to change here. Footprints flipped
  // before v10 may have wrong pads: whoever reads a file corrects and says that with `readOldLayout` (old-layout.ts).
  if (v === 9) (raw = { ...(raw as object), layoutSchemaVersion: 10 }), (v = 10);
  // v10 → v11: optional fields on teardrop zones and vias (D0551); nothing to change.
  if (v === 10) raw = { ...(raw as object), layoutSchemaVersion: 11 };
  else if (v !== LAYOUT_SCHEMA_VERSION) throw new Error(`Layout schema version ${String(v)} is not one this Zhinü reads (it reads 1 to ${LAYOUT_SCHEMA_VERSION})`);
  return Layout.parse(raw);
}

/** The technology a cell is made in (D0274): its own if it names one, else the layout's. */
export function cellTechnology(db: Layout, cell: Cell): Technology {
  if (!cell.technology || cell.technology === db.technology.id) return db.technology;
  const t = db.technologies?.find((x) => x.id === cell.technology);
  if (!t) throw new Error(`Cell "${cell.name}" names technology "${cell.technology}", which the layout doesn't have`);
  return t;
}

export const cellByName = (db: Layout, name: string): Cell | undefined => db.cells.find((c) => c.name === name);
export const topCell = (db: Layout): Cell => {
  const c = cellByName(db, db.top);
  if (!c) throw new Error(`Layout has no top cell "${db.top}"`);
  return c;
};
