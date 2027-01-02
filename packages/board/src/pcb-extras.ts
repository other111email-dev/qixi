/**
 * Zone settings, pad and via padstack details, footprint and board settings (D0271, D0272): what a
 * `.kicad_pcb` says about its copper pours and pads beyond their shapes, kept so a board read and written
 * back is the same board to KiCad's DRC and filler.
 *
 * One schema per record, made for a length unit: the board model (D0063) holds them in mm, the layout
 * database (D0247) in integer nm (`withLength`). `scaleLengths` converts between them using the
 * `LENGTH_KEYS` / `AREA_KEYS` lists below, so the two can't drift apart.
 *
 * Every field is optional and means "as KiCad's default" when absent (the reader leaves defaults out),
 * so older files and other importers (fab packages, GDS) stay valid. Read from KiCad 9.0.8 (D0023):
 * pcbnew/pcb_io/kicad_sexpr/pcb_io_kicad_sexpr.cpp format(ZONE), format(PAD), format(PCB_TRACK) for vias,
 * and pcb_io_kicad_sexpr_parser.cpp parseZONE, parsePAD, parsePCB_VIA, parseFOOTPRINT_unchecked;
 * pcbnew/zones.h ZONE_CONNECTION, pcbnew/zone_settings.h ISLAND_REMOVAL_MODE, pcbnew/padstack.h.
 *
 * The names are general (clearance, min width, thermal relief, keep-out) so an IC fill or a package
 * substrate plane can use the same record; the KiCad-only bits say so.
 *
 * Portable (D0019).
 */
import { z } from "zod";

/** How a pour joins pads of its net (ZONE_CONNECTION: NONE 0, THERMAL 1, FULL 2, THT_THERMAL 3; INHERITED -1 = absent). */
export const ZoneConnect = z.enum(["none", "thermal", "full", "tht-thermal"]);
export type ZoneConnect = z.infer<typeof ZoneConnect>;
export const ZONE_CONNECT_CODES: readonly ZoneConnect[] = ["none", "thermal", "full", "tht-thermal"];

/** Keys holding lengths, in any of the records below (and nested records). */
export const LENGTH_KEYS = new Set([
  "clearance", "minWidth", "thermalGap", "spokeWidth", "cornerRadius", "thickness", "gap", "pitch",
  "maskMargin", "pasteMargin", "thermalWidth", "dieLength", "x", "y", "w", "h", "size",
  "padToMask", "maskMinWidth", "padToPaste", "maxLength", "maxWidth",
]);
/** Keys holding areas (mm² ↔ nm²). */
export const AREA_KEYS = new Set(["islandMinArea"]);

const settings = <L extends z.ZodTypeAny>(len: L) => {
  const xy = z.object({ x: len, y: len });
  const zone = z.object({
    /** The source's id (KiCad uuid); joins the per-layer parts of a zone on several layers in the board model. */
    id: z.string().optional(),
    name: z.string().optional(),
    locked: z.boolean().optional(),
    /** Every layer the zone is on as the source names them ("F.Cu", "*.Cu" for some rule areas). */
    layers: z.array(z.string()).optional(),
    /** The outline as drawn (first polygon) and its holes (the next ones): format(ZONE) "(polygon …)". */
    outline: z.array(xy).optional(),
    holes: z.array(z.array(xy)).optional(),
    /** Higher fills first (ZONE::GetAssignedPriority). */
    priority: z.number().int().optional(),
    connect: ZoneConnect.optional(),
    clearance: len.optional(),
    /** Smallest copper width the fill keeps (min_thickness). */
    minWidth: len.optional(),
    /** Is it filled in the file (fill yes)? KiCad's default is no. */
    filled: z.boolean().optional(),
    fillMode: z.enum(["solid", "hatch"]).optional(),
    thermalGap: len.optional(),
    spokeWidth: len.optional(),
    smoothing: z.enum(["chamfer", "fillet"]).optional(),
    cornerRadius: len.optional(),
    /** Island removal (ISLAND_REMOVAL_MODE: ALWAYS 0 is the default for boards, NEVER 1, AREA 2). */
    islands: z.enum(["always", "never", "area"]).optional(),
    islandMinArea: z.number().optional(),
    hatch: z
      .object({
        thickness: len, gap: len, orientation: z.number(),
        smoothingLevel: z.number().optional(), smoothingValue: z.number().optional(),
        border: z.enum(["min_thickness", "hatch_thickness"]).optional(), minHoleArea: z.number().optional(),
      })
      .optional(),
    /** How editors draw the outline (KiCad (hatch edge 0.5)); no effect on copper. */
    outlineHatch: z.object({ style: z.enum(["none", "edge", "full"]), pitch: len }).optional(),
    /** A keep-out / rule area: true = not allowed (KiCad (keepout (tracks not_allowed) …)). */
    keepout: z.object({ tracks: z.boolean(), vias: z.boolean(), pads: z.boolean(), pour: z.boolean(), footprints: z.boolean() }).optional(),
    /** KiCad multichannel rule-area placement (sheet name or component class). KiCad-only. */
    placement: z.object({ enabled: z.boolean(), sheet: z.string().optional(), componentClass: z.string().optional() }).optional(),
    /** KiCad 5 fills: the fill polygons are outlines stroked with `minWidth` (no (filled_areas_thickness no) in the file); KiCad inflates them on reading. KiCad-only. */
    strokedFill: z.boolean().optional(),
    /** A teardrop, kept as a zone as KiCad keeps it: at a pad or via, or where a track gets wider (D0551). */
    teardrop: z.enum(["padvia", "track_end"]).optional(),
    /** What Zhinü made the teardrop with (D0551), so it is made again the same way; absent on one read from KiCad. */
    teardropShape: z
      .object({
        /** Length and width as parts of the pad's or via's size (TEARDROP_PARAMETERS m_BestLengthRatio, m_BestWidthRatio), and their limits (0: none). */
        lengthRatio: z.number(), widthRatio: z.number(), maxLength: len, maxWidth: len,
        /** No teardrop on a track wider than this part of the pad (m_WidthtoSizeFilterRatio). */
        widthFilter: z.number(),
        curved: z.boolean(), twoTracks: z.boolean(), padsInZones: z.boolean(),
      })
      .optional(),
  });

  const padCorner = {
    /** Rounded rectangle: radius / smaller side (roundrect_rratio). */
    roundRatio: z.number().optional(),
    chamfer: z.object({ ratio: z.number(), corners: z.array(z.enum(["top_left", "top_right", "bottom_left", "bottom_right"])) }).optional(),
    /** Trapezoid (rect_delta). */
    delta: xy.optional(),
    /** Copper shape offset from the hole, in the pad's frame ((drill … (offset x y))). */
    offset: xy.optional(),
    anchor: z.enum(["rect", "circle"]).optional(),
  };
  const padThermal = {
    clearance: len.optional(),
    zoneConnect: ZoneConnect.optional(),
    thermalWidth: len.optional(),
    thermalGap: len.optional(),
    /** Spoke angle when not the default (45° for round pads, 90° otherwise). */
    thermalAngle: z.number().optional(),
  };
  /** One layer of a pad's padstack when it isn't the same on every layer (PADSTACK::MODE). */
  const padLayer = z.object({
    /** "Inner" (front_inner_back mode) or a copper layer name. */
    layer: z.string(),
    shape: z.enum(["circle", "rect", "roundrect", "oval", "trapezoid", "custom"]),
    size: z.object({ w: len, h: len }),
    ...padCorner,
    ...padThermal,
  });
  const pad = z.object({
    ...padCorner,
    ...padThermal,
    /** Fabrication property without KiCad's "pad_prop_" (bga, fiducial_glob, fiducial_loc, testpoint, heatsink, castellated, mechanical). */
    property: z.string().optional(),
    maskMargin: len.optional(),
    pasteMargin: len.optional(),
    pasteRatio: z.number().optional(),
    dieLength: len.optional(),
    /** Plated holes: copper removed on layers nothing connects to (remove_unused_layers), except the ends (keep_end_layers) and `flashed`. */
    removeUnused: z.object({ keepEnds: z.boolean(), flashed: z.array(z.string()).optional() }).optional(),
    /** Custom pads: clearance from the outline or its convex hull ((options (clearance …))). */
    customClearance: z.enum(["outline", "convexhull"]).optional(),
    stack: z.object({ mode: z.enum(["front_inner_back", "custom"]), layers: z.array(padLayer) }).optional(),
  });
  const via = z.object({
    type: z.enum(["blind", "micro"]).optional(),
    locked: z.boolean().optional(),
    free: z.boolean().optional(),
    removeUnused: z.object({ keepEnds: z.boolean(), flashed: z.array(z.string()).optional() }).optional(),
    /** Diameter per layer when not the same on every layer ("Inner" or a copper layer name). */
    stack: z.object({ mode: z.enum(["front_inner_back", "custom"]), layers: z.array(z.object({ layer: z.string(), size: len })) }).optional(),
  });
  /** A footprint's own pad defaults and flags (parseFOOTPRINT_unchecked). */
  const footprint = z.object({
    maskMargin: len.optional(),
    pasteMargin: len.optional(),
    pasteRatio: z.number().optional(),
    clearance: len.optional(),
    zoneConnect: ZoneConnect.optional(),
    boardOnly: z.boolean().optional(),
    allowMissingCourtyard: z.boolean().optional(),
    allowMaskBridges: z.boolean().optional(),
    /** Net tie: groups of pad numbers joined on purpose (KiCad (net_tie_pad_groups "1, 2")); copper between them isn't a short. */
    netTiePadGroups: z.array(z.string()).optional(),
  });
  /** Board-wide mask and paste settings ((setup …), BOARD_DESIGN_SETTINGS). */
  const setup = z.object({
    padToMask: len.optional(),
    maskMinWidth: len.optional(),
    padToPaste: len.optional(),
    pasteRatio: z.number().optional(),
    allowMaskBridges: z.boolean().optional(),
  });
  return { zone, pad, via, footprint, setup };
};

/** The records for a length schema (mm: `z.number()`, nm: an integer schema). */
export const withLength = settings;

const mm = settings(z.number());
export const ZoneSettings = mm.zone;
export type ZoneSettings = z.infer<typeof ZoneSettings>;
export const PadExtras = mm.pad;
export type PadExtras = z.infer<typeof PadExtras>;
export const ViaExtras = mm.via;
export type ViaExtras = z.infer<typeof ViaExtras>;
export const FootprintSettings = mm.footprint;
export type FootprintSettings = z.infer<typeof FootprintSettings>;
export const BoardSetup = mm.setup;
export type BoardSetup = z.infer<typeof BoardSetup>;

/**
 * A copy of `v` with every length (LENGTH_KEYS) times `k` and every area (AREA_KEYS) times `k²`, rounded
 * to integers when `round` (mm → nm). Arrays and nested records are walked; other values copied.
 */
export function scaleLengths<T>(v: T, k: number, round: boolean): T {
  // Rounded half away from zero, as KiROUND (and mmToNm); the other way back to six decimals of mm.
  const ki = (v: number) => (v < 0 ? -Math.round(-v) : Math.round(v)) + 0;
  const len = (x: number) => (round ? ki(x * k) : ki(x * k * 1e6) / 1e6);
  const walk = (x: unknown, key: string | undefined): unknown => {
    if (typeof x === "number") {
      if (key && LENGTH_KEYS.has(key)) return len(x);
      if (key && AREA_KEYS.has(key)) return round ? ki(x * k * k) : x * k * k;
      return x;
    }
    if (Array.isArray(x)) return x.map((e) => walk(e, key === "outline" || key === "holes" ? undefined : key));
    if (x && typeof x === "object") {
      const out: Record<string, unknown> = {};
      for (const [kk, vv] of Object.entries(x)) if (vv !== undefined) out[kk] = walk(vv, kk);
      return out;
    }
    return x;
  };
  return walk(v, undefined) as T;
}
