/**
 * A whiteboard's camera and geometry (Zhinü D0085, D0142; shared in batch 9, D0227): sketch units (mm) to
 * screen px and back, fitting a box, the points and box of any shape, and the colours shapes are drawn in.
 */
import { bbox, type Pt, type Sketch, type SketchShape } from "@zhinu/core";

/** Sketch units → screen px: screen = (p − origin) · k. */
export interface View {
  ox: number;
  oy: number;
  k: number;
}

export const toScreen = (v: View, p: Pt): Pt => ({ x: (p.x - v.ox) * v.k, y: (p.y - v.oy) * v.k });
export const toSpace = (v: View, p: Pt): Pt => ({ x: p.x / v.k + v.ox, y: p.y / v.k + v.oy });

/** A view that shows this box (sketch units) in a w × h px area with a margin. */
export function fit(box: { x: number; y: number; w: number; h: number }, w: number, h: number): View {
  const bw = Math.max(box.w, 20), bh = Math.max(box.h, 20);
  const k = Math.min((w - 80) / bw, (h - 80) / bh);
  const kk = k > 0 && Number.isFinite(k) ? k : 2;
  return { k: kk, ox: box.x + bw / 2 - w / 2 / kk, oy: box.y + bh / 2 - h / 2 / kk };
}

/** The points that span a shape (for boxes and fitting the view). */
export function shapePoints(s: SketchShape): Pt[] {
  switch (s.kind) {
    case "outline":
    case "keepout":
      return s.points;
    case "region":
    case "block":
    case "image":
      return [{ x: s.box.x, y: s.box.y }, { x: s.box.x + s.box.w, y: s.box.y + s.box.h }];
    case "sticky":
      return [s.at, { x: s.at.x + s.w, y: s.at.y + s.h }];
    case "connector":
    case "hole":
    case "note":
    case "ref":
      return [s.at];
    case "link":
      return s.path;
  }
}

export interface Colors {
  fg: string;
  muted: string;
  accent: string;
  keepout: string;
  region: string;
  hole: string;
  select: string;
  bg: string;
}

export const colors = (dark: boolean): Colors =>
  dark
    ? { fg: "#ece8ff", muted: "#a8a1cc", accent: "#b393ff", keepout: "#f87171", region: "#60a5fa", hole: "#e6e6e6", select: "#facc15", bg: "#17142a" }
    : { fg: "#262140", muted: "#655f84", accent: "#7c4ddb", keepout: "#d61f1f", region: "#1d4ed8", hole: "#1f2328", select: "#ca8a04", bg: "#fbfaff" };

/** A shape's box (sketch units), holes and connectors with their drawn size, for the dashed box round the picked one. */
export function shapeBox(sketch: Sketch, s: SketchShape): { x: number; y: number; w: number; h: number } {
  const b = bbox(shapePoints(s));
  const mm = sketch.mmPerUnit ?? 1;
  const pad = s.kind === "hole" ? s.diameter / 2 / mm : s.kind === "connector" ? 3 / mm : 0;
  return { x: b.x - pad, y: b.y - pad, w: b.w + 2 * pad, h: b.h + 2 * pad };
}
