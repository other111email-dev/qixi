/**
 * Zhinü board model (D0063): what the board viewer, probe overlays and
 * debug reasoning need to know about a manufactured board. It is a viewer
 * model, not a layout editor model: every importer (.kicad_pcb, fab package
 * of Gerber X2 + Excellon + IPC-D-356 + pick-and-place, later Altium .PcbDoc)
 * fills the same shape, so everything downstream is format-independent.
 *
 * Conventions:
 * - Millimetres. Board coordinates with y growing downward, as in KiCad's
 *   PCB editor and Gerber viewers that flip y; importers convert. The viewer
 *   decides how to draw the bottom side (mirrored or not).
 * - Pads are stored in **absolute board coordinates** (already rotated and
 *   placed with their footprint), so viewers and probe ranking need no
 *   transforms. `Footprint.at`/`rotation` are kept for labels and 3D models.
 * - Parts are linked to the schematic by **reference designator + pad
 *   number** (`padKey`), the same key a netlist uses. Net names are the
 *   board's own; matching them to schematic nets is done by pin sets, not
 *   by name, because tools rename nets differently.
 * - Anything an importer couldn't read is left out and reported in
 *   `warnings`, never guessed silently.
 */
import { z } from "zod";
import { BoardSetup, FootprintSettings, PadExtras, ViaExtras, ZoneSettings } from "./pcb-extras.ts";

/** v1 (2026-11-14): first version (D0063). */
export const BOARD_SCHEMA_VERSION = 1;

export const Point = z.object({ x: z.number(), y: z.number() });
export type Point = z.infer<typeof Point>;

export const Side = z.enum(["top", "bottom"]);
export type Side = z.infer<typeof Side>;

/** A layer of the stackup. `id` is the source tool's name (e.g. KiCad "F.Cu", a Gerber file's X2 function). */
export const Layer = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(["copper", "silkscreen", "soldermask", "paste", "fab", "courtyard", "edge", "drawing", "other"]),
  /** Copper and mask layers: which face; inner copper layers have none. */
  side: Side.optional(),
  /** Physical order from top (0) to bottom, copper and dielectric together; for 3D. */
  order: z.number().int(),
  /** Copper layers. */
  thickness: z.number().optional(),
});
export type Layer = z.infer<typeof Layer>;

/** Drawn geometry. Arcs go through `mid`, as in KiCad files; viewers flatten them. */
export const Shape = z.discriminatedUnion("type", [
  z.object({ type: z.literal("segment"), a: Point, b: Point, width: z.number() }),
  z.object({ type: z.literal("arc"), start: Point, mid: Point, end: Point, width: z.number() }),
  z.object({ type: z.literal("circle"), center: Point, radius: z.number(), width: z.number(), filled: z.boolean().default(false) }),
  z.object({ type: z.literal("polygon"), points: z.array(Point), width: z.number().default(0), filled: z.boolean().default(true) }),
  z.object({
    type: z.literal("text"),
    at: Point,
    text: z.string(),
    size: z.number(),
    rotation: z.number().default(0),
    mirrored: z.boolean().default(false),
    /** Font details as the source has them (KiCad: (font (size h w) (thickness t) bold italic), (justify …)); viewers may ignore them. Added 2026-11-26, optional (D0249). */
    width: z.number().optional(),
    thickness: z.number().optional(),
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    /** Justification words other than "mirror" ("left", "bottom", …). */
    justify: z.array(z.string()).optional(),
    /** The text as the source wrote it when it has variables ("${REFERENCE}"); `text` is what it shows. Added 2026-11-26, optional. */
    template: z.string().optional(),
    /** A footprint's text that is not kept upright (KiCad `(unlocked yes)`): drawn at its own angle. Added 2026-12-02, optional (D0418). */
    unlocked: z.boolean().optional(),
    /** Knockout (KiCad `(layer "F.SilkS" knockout)`): a filled box around the text with the text cut out. Added 2026-12-02, optional (D0418). */
    knockout: z.boolean().optional(),
  }),
]);
export type Shape = z.infer<typeof Shape>;

/** Shapes on one layer. */
export const LayerShape = z.object({
  layer: z.string(),
  shape: Shape,
  /** A copper drawing's net (KiCad 9 `(gr_poly … (net 1))`, format(PCB_SHAPE)), when it has one. Added 2026-11-26, optional (D0272). */
  net: z.string().optional(),
});
export type LayerShape = z.infer<typeof LayerShape>;

export const Pad = z.object({
  /** Pad number as the netlist knows it ("1", "A3", "EP"); empty for mechanical holes. */
  number: z.string(),
  /** Net name on the board, null when unconnected. */
  net: z.string().nullable(),
  kind: z.enum(["smd", "tht", "npth", "connector"]),
  shape: z.enum(["circle", "rect", "roundrect", "oval", "trapezoid", "custom"]),
  /** Centre, absolute board coordinates. */
  at: Point,
  /** Absolute rotation, degrees counter-clockwise as drawn. */
  rotation: z.number().default(0),
  size: z.object({ w: z.number(), h: z.number() }),
  /** Custom pads: outline, absolute coordinates. */
  outline: z.array(Point).optional(),
  /** Hole for THT/NPTH pads; slots have w ≠ h. */
  drill: z.object({ w: z.number(), h: z.number() }).optional(),
  /** Copper layers the pad is on (layer ids). */
  layers: z.array(z.string()),
  /** The pad's other layers as the source writes them (mask, paste, "*.Mask"…), for writing it back. Added 2026-11-26, optional (D0249). */
  otherLayers: z.array(z.string()).optional(),
  /** From the footprint or library when known (e.g. "B", "VCC"). */
  pinFunction: z.string().optional(),
  pinType: z.string().optional(),
  /** Corner shapes, offsets, margins, thermal settings, per-layer padstack (D0272). Added 2026-11-26, optional. */
  details: PadExtras.optional(),
  /** Custom pads: every primitive (absolute coordinates), when there is more than the one polygon in `outline` (D0272). */
  primitives: z.array(Shape).optional(),
});
export type Pad = z.infer<typeof Pad>;

/** A 3D model reference, as the board file states it (path not resolved). */
export const Model3d = z.object({
  path: z.string(),
  offset: Point.extend({ z: z.number() }).default({ x: 0, y: 0, z: 0 }),
  rotation: z.object({ x: z.number(), y: z.number(), z: z.number() }).default({ x: 0, y: 0, z: 0 }),
  scale: z.object({ x: z.number(), y: z.number(), z: z.number() }).default({ x: 1, y: 1, z: 1 }),
});
export type Model3d = z.infer<typeof Model3d>;

export const Footprint = z.object({
  /** Stable id: the source's uuid when it has one, else derived from refdes. */
  id: z.string(),
  refdes: z.string(),
  value: z.string().default(""),
  /** Library footprint name when known (e.g. "Resistor_SMD:R_0603_1608Metric"). */
  libId: z.string().optional(),
  at: Point,
  rotation: z.number().default(0),
  side: Side,
  pads: z.array(Pad),
  /** Silkscreen, fab and courtyard drawings, absolute coordinates. */
  graphics: z.array(LayerShape).default([]),
  models: z.array(Model3d).default([]),
  /** Not populated in this assembly variant. */
  dnp: z.boolean().default(false),
  /** Test points are what technicians probe first. */
  testPoint: z.boolean().default(false),
  /** Body height above the board in mm, when known (from the 3D model or the source); for probe access. */
  height: z.number().optional(),
  /** Mounting type from the source's attributes (KiCad `(attr smd|through_hole)`); for fab outputs (D0180). */
  mount: z.enum(["smd", "tht", "other"]).optional(),
  /** Left out of position (pick-and-place) files / the BOM by the source (KiCad `exclude_from_pos_files`, `exclude_from_bom`). */
  excludeFromPos: z.boolean().optional(),
  excludeFromBom: z.boolean().optional(),
  /** The footprint's own fields other than Reference / Value (e.g. "LCSC" → "C25804"), as the source carries them. */
  fields: z.record(z.string(), z.string()).optional(),
  /** The footprint's own pad defaults and flags (D0272). Added 2026-11-26, optional. */
  settings: FootprintSettings.optional(),
  /** Zones and rule areas inside the footprint, absolute coordinates (D0271). Added 2026-11-26, optional. */
  zones: z.lazy(() => z.array(Zone)).optional(),
});
export type Footprint = z.infer<typeof Footprint>;

export const Track = z.object({
  layer: z.string(),
  net: z.string().nullable(),
  width: z.number(),
  a: Point,
  b: Point,
  /** Arc tracks: point on the arc. */
  mid: Point.optional(),
});
export type Track = z.infer<typeof Track>;

export const Via = z.object({
  at: Point,
  net: z.string().nullable(),
  diameter: z.number(),
  drill: z.number(),
  /** First and last copper layer (through vias: outer layers). */
  from: z.string(),
  to: z.string(),
  /** Covered by solder mask (tented) on these sides: not probeable there. */
  tented: z.array(Side).default([]),
  /** Via type, per-layer sizes, unused-layer removal (D0272). Added 2026-11-26, optional. */
  details: ViaExtras.optional(),
});
export type Via = z.infer<typeof Via>;

/**
 * A copper pour on one layer as filled; outlines may contain holes as separate polygons per the source.
 * A zone on several layers is one entry per layer, all with the same `settings` (joined by `settings.id`).
 * A keep-out (rule area) has `settings.keepout` and usually no polygons.
 */
export const Zone = z.object({
  layer: z.string(),
  net: z.string().nullable(),
  polygons: z.array(z.array(Point)),
  /** Outline, priority, clearance, thermal relief, island removal, keep-out rules (D0271). Added 2026-11-26, optional. */
  settings: ZoneSettings.optional(),
  /** Indexes of `polygons` the source marks as islands (KiCad (filled_polygon … (island))). */
  islands: z.array(z.number().int()).optional(),
});
export type Zone = z.infer<typeof Zone>;

export const BoardSource = z.object({
  format: z.enum(["kicad_pcb", "fab", "altium_pcbdoc", "other"]),
  /** File names as given (not absolute paths). */
  files: z.array(z.string()),
  /** Tool that wrote the source, when it says (e.g. Gerber X2 %TF.GenerationSoftware%). */
  generator: z.string().optional(),
});
export type BoardSource = z.infer<typeof BoardSource>;

export const Board = z.object({
  boardSchemaVersion: z.literal(BOARD_SCHEMA_VERSION),
  source: BoardSource,
  /** Board outline (edge cuts), as drawn. */
  outline: z.array(Shape),
  /** Total thickness in mm. */
  thickness: z.number().default(1.6),
  layers: z.array(Layer),
  footprints: z.array(Footprint),
  tracks: z.array(Track).default([]),
  vias: z.array(Via).default([]),
  zones: z.array(Zone).default([]),
  /** Board-level drawings not belonging to a footprint (silkscreen text, fab notes). */
  graphics: z.array(LayerShape).default([]),
  /** A whole-board STEP model supplied alongside (file name), for the 3D view. */
  step: z.string().optional(),
  /** Board-wide mask and paste settings (D0272). Added 2026-11-26, optional. */
  setup: BoardSetup.optional(),
  warnings: z.array(z.string()).default([]),
});
export type Board = z.infer<typeof Board>;

/** The key that joins a board pad to a schematic pin: "U3.7". */
export const padKey = (refdes: string, padNumber: string): string => `${refdes}.${padNumber}`;

/** All pads of the board by `padKey`. A pad number used twice in a footprint (e.g. split thermal pads) keeps every copy. */
export function padIndex(board: Board): Map<string, { footprint: Footprint; pad: Pad }[]> {
  const index = new Map<string, { footprint: Footprint; pad: Pad }[]>();
  for (const footprint of board.footprints) {
    for (const pad of footprint.pads) {
      if (!pad.number) continue;
      const key = padKey(footprint.refdes, pad.number);
      const list = index.get(key);
      if (list) list.push({ footprint, pad });
      else index.set(key, [{ footprint, pad }]);
    }
  }
  return index;
}

/** Pin sets per board net ("U3.7", "R1.2", …): the join to schematic nets (D0063). */
export function netPins(board: Board): Map<string, string[]> {
  const nets = new Map<string, string[]>();
  for (const footprint of board.footprints) {
    for (const pad of footprint.pads) {
      if (!pad.net || !pad.number) continue;
      const list = nets.get(pad.net) ?? [];
      list.push(padKey(footprint.refdes, pad.number));
      nets.set(pad.net, list);
    }
  }
  return nets;
}
