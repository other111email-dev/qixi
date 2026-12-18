/**
 * The grid behind the schematic and the 2D layout (batch 26 d15, D0471): off by default, turned on per view in
 * Settings › Display › Grid background (`prefs.gridBackground`). Ben, 2026-12-04: "can you remove grid background
 * from schematic? but add option in settings to get the grid background for both schematic and 2d layout".
 *
 * Dots on the snap grid (the schematic's 1.27 mm, D0021's 50 mil; the layout's 1 mm), with a faint line every
 * `major` steps. When dots would be closer than a few pixels they thin out to multiples of the step (×2, ×5,
 * ×10, …), and below that nothing is drawn. FITTED: KiCad draws its grid much the same (dots, thinned when
 * zoomed out), but its thresholds weren't ported; these are chosen to stay quiet behind the drawing.
 */

/** The dot spacing (mm) for a base step at this zoom; undefined when even the coarsest is too dense to draw. */
export function gridStep(base: number, pxPerMm: number, minPx = 8): number | undefined {
  if (!(pxPerMm > 0) || !Number.isFinite(pxPerMm)) return undefined;
  for (const k of [1, 2, 5, 10, 20, 50, 100]) if (base * k * pxPerMm >= minPx) return base * k;
  return undefined;
}

export interface GridLook {
  /** The snap grid in mm. */
  base: number;
  /** A line every this many base steps (0: none). */
  major: number;
  dot: string;
  line: string;
}

/** A theme variable as the canvas's document sees it (a pop-out has its own), or the fallback. */
function themeVar(el: Element | undefined, name: string, fallback: string): string {
  try {
    const v = el ? el.ownerDocument.defaultView?.getComputedStyle(el).getPropertyValue(name).trim() : "";
    return v || fallback;
  } catch {
    return fallback;
  }
}
/** The schematic's look: the palette's `--grid-dot` / `--grid-line` (light, dark, Zhinü's or Niulang's; review 9). */
export const schematicGrid = (el?: Element): GridLook => ({ base: 1.27, major: 20, dot: themeVar(el, "--grid-dot", "rgba(90,70,150,0.2)"), line: themeVar(el, "--grid-line", "rgba(90,70,150,0.06)") });
/** The 2D layout's look: `--layout-grid-dot` / `--layout-grid-line` (its board background is dark in both themes). */
export const layoutGrid = (el?: Element): GridLook => ({ base: 1, major: 10, dot: themeVar(el, "--layout-grid-dot", "rgba(255,255,255,0.16)"), line: themeVar(el, "--layout-grid-line", "rgba(255,255,255,0.06)") });

/**
 * Draw the grid over the whole canvas: `origin` is where (0, 0) mm lands on screen (CSS px), `sx` / `sy` the px
 * per mm along x and y (sy may be negative: the layout's y grows up on the bottom side), `w` × `h` the canvas in CSS px.
 */
export function drawGridBackground(ctx: CanvasRenderingContext2D, origin: { x: number; y: number }, sx: number, sy: number, w: number, h: number, look: GridLook) {
  const px = Math.min(Math.abs(sx), Math.abs(sy));
  const step = gridStep(look.base, px);
  if (!step || !w || !h || !Number.isFinite(origin.x) || !Number.isFinite(origin.y)) return;
  const range = (o: number, s: number, size: number) => [-o / s, (size - o) / s].sort((a, b) => a - b) as [number, number];
  const [x0, x1] = range(origin.x, sx, w);
  const [y0, y1] = range(origin.y, sy, h);
  // Never more than ~40 000 dots (a huge window at the densest step): thin once more instead.
  const count = ((x1 - x0) / step) * ((y1 - y0) / step);
  const s = count > 40_000 ? step * Math.ceil(Math.sqrt(count / 40_000)) : step;
  ctx.save();
  ctx.fillStyle = look.dot;
  const r = 0.75;
  for (let i = Math.ceil(x0 / s); i * s <= x1; i++) {
    const X = origin.x + i * s * sx;
    for (let j = Math.ceil(y0 / s); j * s <= y1; j++) ctx.fillRect(X - r, origin.y + j * s * sy - r, 2 * r, 2 * r);
  }
  const M = look.base * look.major;
  if (look.major && M * px >= 24) {
    ctx.strokeStyle = look.line;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = Math.ceil(x0 / M); i * M <= x1; i++) {
      const X = Math.round(origin.x + i * M * sx) + 0.5;
      ctx.moveTo(X, 0);
      ctx.lineTo(X, h);
    }
    for (let j = Math.ceil(y0 / M); j * M <= y1; j++) {
      const Y = Math.round(origin.y + j * M * sy) + 0.5;
      ctx.moveTo(0, Y);
      ctx.lineTo(w, Y);
    }
    ctx.stroke();
  }
  ctx.restore();
}
