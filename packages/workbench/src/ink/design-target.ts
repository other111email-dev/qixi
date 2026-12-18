/**
 * A design view (a schematic sheet, the board in 2D) as a draw target (D0107):
 * one place, mapped by the view's own camera (InkMapping), described by what
 * the ink marks (describeInk), with its canvas for the picture.
 */
import type { InkDescription, InkSpace, Overlay } from "@zhinu/core";
import type { DrawTarget } from "./draw-mode.ts";
import type { InkMapping, InkShapes } from "./InkLayer.tsx";

export function designTarget(o: {
  id: string;
  /** The view's area (where ink lands). */
  el: () => Element | null | undefined;
  /** The canvas the mapping's screen px are relative to (and the picture's background). */
  canvas: () => HTMLCanvasElement | null | undefined;
  space: InkSpace | undefined;
  mapping: InkMapping | undefined;
  name: string;
  describe(overlays: Overlay[]): InkDescription;
  shapes?: InkShapes | undefined;
}): DrawTarget | undefined {
  const { mapping: m, space } = o;
  if (!m || !space) return undefined;
  const origin = () => {
    const r = o.canvas()?.getBoundingClientRect();
    return { x: r?.left ?? 0, y: r?.top ?? 0 };
  };
  return {
    id: o.id,
    el: o.el,
    spaceAt: () => space,
    spaces: () => [space],
    toSpace: (_s, x, y) => m.toSpace(x, y),
    toClient: (_s, p) => {
      const c = origin(), q = m.toScreen(p);
      return { x: q.x + c.x, y: q.y + c.y };
    },
    pxPerUnit: () => m.pxPerUnit,
    name: () => o.name,
    describe: o.describe,
    under: () => {
      const c = o.canvas();
      return c ? [c] : [];
    },
    shapes: o.shapes,
    drawsOwn: true,
  };
}
