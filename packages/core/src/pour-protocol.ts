/**
 * Copper pours (D0286, D0287): the session methods that fill zones and list them. Drawing and changing a
 * zone goes through `layout.edit` (ops add_zone / set_zone / remove_zone, @zhinu/board placement.ts);
 * filling is `layout.pour.fill` (Refill, B): one undo step, the fill computed by @zhinu/board's pour.ts
 * from the zone's settings and the rules the DRC uses.
 */

/** One zone, in mm, as the info pane and agents read it. */
export interface PourZoneInfo {
  index: number;
  name?: string;
  net: string | null;
  layers: string[];
  keepout: boolean;
  /** Has an outline Zhinü can fill (imported fill-only zones don't). */
  fillable: boolean;
  filled: boolean;
  /** mm² of copper per layer as stored now. */
  area: Record<string, number>;
  priority: number;
  /** mm; absent: the default (PCB: KiCad's 0.5 mm clearance, 0.25 mm min width, 0.5 mm thermal gap and spoke). */
  clearance?: number;
  minWidth?: number;
  connect?: string;
  thermalGap?: number;
  spokeWidth?: number;
  islands?: string;
  fillMode?: string;
  /** The fill was computed before the last change to the layout (from the layout revision kept with the last refill), or the last refill couldn't fill it. */
  stale?: boolean;
}

export interface PourFillResult {
  rev: number;
  text: string;
  ms: number;
  zones: { index: number; name?: string; net: string | null; layer: string; areaMm2: number; pieces: number; islandsRemoved: number; islandsKept: number; thermalPads: number; spokes: number; spokesDropped: number }[];
  skipped: { index: number; why: string }[];
  /** Pours whose new fill came out wrong: each keeps the fill it had. `text` says so in words. */
  failed: { index: number; name?: string; net: string | null; layers: string[] }[];
  notes: string[];
}

export interface PourMethods {
  /** Fill the open design's zones (all, or the indexes given) and keep the fills as one undo step. Agents refill directly: the fill follows from the zones and rules, not a design choice (D0287). */
  "layout.pour.fill": { params: { zones?: number[] }; result: PourFillResult };
  /** The design's zones and keep-outs, with their settings in mm and fill state. */
  "layout.pour.list": { params: Record<string, never>; result: { zones: PourZoneInfo[]; text: string; unit: "mm" | "µm" } };
}
