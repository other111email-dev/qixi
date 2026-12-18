/**
 * Kept layout measurements (batch 28 e11, D0495): measure two (or three) points of the layout, keep a measurement, list
 * them re-measured against the layout now, remove them. Not layout edits (no undo step, allowed in view only); stored
 * in the layout view's knowledge (`views/layout/knowledge/knowledge.jsonl`), packages/server/src/layout-measure.ts.
 * Additive in zhinu/v3.
 */
import type { LayoutMeasurement, MeasureAnchor, MeasureNumbers, NmPoint } from "@zhinu/board";

/** A point: an anchor as the Measure tool snaps it, "R1.2" (a pad), "R1" (a part's origin), "via:<id>", or "x,y" in the layout's unit. */
export type MeasurePoint = MeasureAnchor | string;

export interface LayoutMeasureResult {
  from: NmPoint;
  to: NmPoint;
  third?: NmPoint;
  /** Three points: the angle at `to`, degrees. */
  angle?: number;
  between: string[];
  /** nm. */
  numbers: MeasureNumbers;
  unit: "mm" | "µm";
}

export interface LayoutMeasureMethods {
  /** Measure without keeping (the quick ruler's numbers; the agent's look). */
  "layout.measure": { params: { a: MeasurePoint; b: MeasurePoint; c?: MeasurePoint }; result: LayoutMeasureResult };
  /** The kept ones, each measured now. */
  "layout.measure.get": { params: Record<string, never>; result: { measurements: LayoutMeasurement[]; unit: "mm" | "µm" } };
  /** Keep one, kept against what each point is on. */
  "layout.measure.keep": { params: { a: MeasurePoint; b: MeasurePoint; c?: MeasurePoint; label?: string }; result: { measurement: LayoutMeasurement; unit: "mm" | "µm" } };
  /** Remove some (`ids`) or all; an agent removes only its own. */
  "layout.measure.remove": { params: { ids?: string[]; all?: boolean }; result: { removed: number; measurements: LayoutMeasurement[] } };
}

export interface LayoutMeasureEvents {
  /** The open cell's kept measurements changed: windows read `layout.measure.get` again. */
  layoutMeasure: { designId: string; by: string };
}
