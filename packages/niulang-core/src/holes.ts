/**
 * Hole sizes for the hole feature (batch 19 item 2, Niulang D0150), from the standards, so the engine, the agent and
 * the card read the same numbers. Portable (Zhinü D0019).
 *
 * - Clearance holes: ISO 273 (fine / medium / coarse series), "medium" being the "normal fit" people mean.
 * - Tap drill for a tapped hole: ISO 2306 recommended drill for coarse threads (6H).
 * - Counterbore for an ISO 4762 socket head: FITTED, the usual DIN 974-1 series-1 diameters, depth = head height
 *   (ISO 4762 k, from Zhinü's fastener table) + 0.4 mm so the head sits below the face.
 * - Countersink: 90°, FITTED diameter = 2 × d + 0.6 mm (roughly ISO 10642's head plus a margin).
 * - Heat-set insert: FITTED typical brass inserts (M2 3.2, M2.5 3.6, M3 4.0, M4 5.6, M5 6.4 mm hole, depth 1.5 × d + 2).
 */
import { ISO4762 } from "@zhinu/core";

export type HoleSize = "M2" | "M2.5" | "M3" | "M4" | "M5" | "M6" | "M8" | "M10";
export const HOLE_SIZES: HoleSize[] = ["M2", "M2.5", "M3", "M4", "M5", "M6", "M8", "M10"];
export type HoleFit = "fine" | "normal" | "coarse";
export type HoleKind = "simple" | "counterbore" | "countersink" | "tapped" | "insert";

/** ISO 273 clearance hole diameters, mm: fine, medium ("normal"), coarse. */
export const ISO273: Record<HoleSize, [number, number, number]> = {
  M2: [2.2, 2.4, 2.6], "M2.5": [2.7, 2.9, 3.1], M3: [3.2, 3.4, 3.6], M4: [4.3, 4.5, 4.8], M5: [5.3, 5.5, 5.8], M6: [6.4, 6.6, 7], M8: [8.4, 9, 10], M10: [10.5, 11, 12],
};
/** ISO 2306 tap drills for coarse threads, mm. */
export const TAP_DRILL: Record<HoleSize, number> = { M2: 1.6, "M2.5": 2.05, M3: 2.5, M4: 3.3, M5: 4.2, M6: 5, M8: 6.8, M10: 8.5 };
/** Counterbore diameters for ISO 4762 heads (FITTED, DIN 974-1 series 1 as commonly tabled), mm. */
export const CBORE: Record<HoleSize, number> = { M2: 4.4, "M2.5": 5.5, M3: 6.5, M4: 8, M5: 10, M6: 11, M8: 15, M10: 18 };
/** Heat-set insert holes (FITTED, typical brass inserts), mm. */
export const INSERT_HOLE: Partial<Record<HoleSize, number>> = { M2: 3.2, "M2.5": 3.6, M3: 4, M4: 5.6, M5: 6.4 };

export interface HoleSpec {
  /** The hole's own diameter (clearance, tap drill or insert), mm. */
  diameter: number;
  counterbore?: { diameter: number; depth: number };
  countersink?: { diameter: number; angle: number };
  /** A tapped hole's thread (cosmetic), e.g. "M3". */
  thread?: string;
  /** Depth when the kind has one of its own (an insert), mm; else the feature's depth or through all. */
  depth?: number;
  /** Where each number came from, in words. */
  source: string;
}

/** What a hole of this size, fit and kind is, from the tables above. */
export function holeSpec(size: HoleSize, kind: HoleKind, fit: HoleFit = "normal"): HoleSpec {
  const d = Number(size.slice(1));
  const clear = ISO273[size][fit === "fine" ? 0 : fit === "coarse" ? 2 : 1];
  switch (kind) {
    case "simple":
      return { diameter: clear, source: `ISO 273 ${fit === "normal" ? "medium" : fit} clearance for ${size}: Ø${clear}` };
    case "counterbore": {
      const k = (ISO4762 as Record<string, { k: number }>)[size]?.k ?? d;
      return { diameter: clear, counterbore: { diameter: CBORE[size], depth: Math.round((k + 0.4) * 100) / 100 }, source: `ISO 273 clearance Ø${clear}; counterbore Ø${CBORE[size]} × ${Math.round((k + 0.4) * 100) / 100} for an ISO 4762 head (FITTED)` };
    }
    case "countersink": {
      const D = Math.round((2 * d + 0.6) * 100) / 100;
      return { diameter: clear, countersink: { diameter: D, angle: 90 }, source: `ISO 273 clearance Ø${clear}; 90° countersink to Ø${D} (FITTED)` };
    }
    case "tapped":
      return { diameter: TAP_DRILL[size], thread: size, source: `ISO 2306 tap drill for ${size}: Ø${TAP_DRILL[size]}; thread cosmetic` };
    case "insert": {
      const h = INSERT_HOLE[size];
      if (!h) throw new Error(`no heat-set insert size for ${size} (there are: ${Object.keys(INSERT_HOLE).join(", ")})`);
      return { diameter: h, depth: Math.round((1.5 * d + 2) * 100) / 100, source: `heat-set insert hole for ${size}: Ø${h} × ${Math.round((1.5 * d + 2) * 100) / 100} (FITTED, typical brass inserts)` };
    }
  }
}
