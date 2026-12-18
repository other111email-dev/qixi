/**
 * PCB layout knowledge the design keeps (D0093, D0094): the board settings
 * the derived layout rules use (copper weight, temperature rise, stackup)
 * and the placement proposal made from a board sketch and knowledge groups.
 * Saved as layout.json (format v9). Knowledge about the design, not the
 * circuit: off the undo stack, like facts.
 *
 * Portable (D0019).
 */
import { z } from "zod";

// Local (not from model.ts, which imports this file).
const Point = z.object({ x: z.number(), y: z.number() });

/**
 * What the rules need to know about the board (D0093). Every field has a
 * default, so a design with no settings still gets rules.
 */
export const LayoutSettings = z.object({
  /** Outer copper weight in oz/ft² (1 oz = 35 µm). */
  copperOz: z.number().positive().default(1),
  /** Inner copper weight (4+ layer boards). */
  innerCopperOz: z.number().positive().default(0.5),
  /** Allowed track temperature rise for the current rule, °C (IPC-2221 charts are drawn for 10–100 °C). */
  tempRise: z.number().positive().default(10),
  /** Copper layers. */
  layers: z.number().int().min(1).max(32).default(2),
  /** Dielectric between an outer layer and its reference plane, mm (2-layer 1.6 mm board: the core). */
  dielectric: z.number().positive().default(1.51),
  /** Relative permittivity of that dielectric. */
  er: z.number().positive().default(4.5),
  /** Outer layers coated (permanent polymer coating / conformal coat): IPC-2221 B4 instead of B2 spacing. */
  coated: z.boolean().default(false),
  /** The board's smallest track and clearance (KiCad's Default netclass, 0.2 mm). Rules never go below these. */
  minTrack: z.number().positive().default(0.2),
  minClearance: z.number().positive().default(0.2),
});
export type LayoutSettings = z.infer<typeof LayoutSettings>;
export const DEFAULT_LAYOUT_SETTINGS: LayoutSettings = LayoutSettings.parse({});

/** Why a part was put where it was (D0094). */
export const PlacementRule = z.enum([
  /** A connector the person drew on an edge of the board sketch. */
  "connector",
  /** A connector with a "Board Edge" field: spread along that edge. */
  "edge",
  /** In a region of the sketch drawn for its block or for the part itself. */
  "region",
  /** A decoupling capacitor next to its IC's power pin (knowledge group). */
  "decoupling",
  /** A crystal next to its chip's clock pins, its load caps next to it (knowledge group). */
  "crystal",
  /** Near the part it's grouped with, for other knowledge groups. */
  "group",
]);
export type PlacementRule = z.infer<typeof PlacementRule>;

export const PlacedPart = z.object({
  /** Designator (J1, C3). */
  ref: z.string(),
  /** Footprint centre in mm from the board sketch outline's top-left corner, y down (as BoardSketchMm). */
  at: Point,
  /** KiCad orientation, degrees counter-clockwise. */
  rotation: z.number().default(0),
  side: z.enum(["top", "bottom"]).default("top"),
  /** Footprint size used for spacing, mm (from KiCad's library when the host had it, else estimated). */
  size: z.object({ w: z.number(), h: z.number() }),
  rule: PlacementRule,
  /** In words: "decoupling for U1 pin 7 (VCC), group 'U1 decoupling'". */
  why: z.string(),
  /** Knowledge groups, facts and sketch shapes this placement came from (ids). */
  from: z.array(z.string()).default([]),
  status: z.enum(["pending", "accepted", "rejected"]).default("pending"),
  /** The person who decided (or moved it), when, and their words if an agent recorded it. */
  by: z.string().optional(),
  decidedAt: z.string().optional(),
  quote: z.string().optional(),
  recordedBy: z.string().optional(),
  /** The person moved or turned it from where it was proposed (the proposed spot is kept). */
  moved: z.object({ from: Point, rotation: z.number() }).optional(),
});
export type PlacedPart = z.infer<typeof PlacedPart>;

/** A placement proposal for one board sketch (D0094, like D0041's proposals: a person keeps or drops each part). */
export const Placement = z.object({
  uuid: z.string(),
  /** The board sketch it was made from. */
  sketch: z.string(),
  parts: z.array(PlacedPart),
  /** Parts it didn't place, and why ("no region or group": KiCad's Update PCB puts them beside the board). */
  unplaced: z.array(z.object({ ref: z.string(), why: z.string() })).default([]),
  warnings: z.array(z.string()).default([]),
});
export type Placement = z.infer<typeof Placement>;

export const LayoutKnowledge = z.object({
  settings: LayoutSettings.optional(),
  /** Placement proposals by board sketch id (one per sketch; a new one replaces the old). */
  placements: z.record(z.string(), Placement).default({}),
});
export type LayoutKnowledge = z.infer<typeof LayoutKnowledge>;
