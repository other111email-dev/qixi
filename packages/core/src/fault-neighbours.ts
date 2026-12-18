/**
 * Which pins of a part can be bridged by solder (D0198, the "neighbour
 * source" of the board level): from the footprint's pad positions where the
 * design has a footprint or a board, else consecutive pin numbers (FITTED).
 *
 * Pad positions and sizes come from kicad-io's readers (the footprint
 * library's `.kicad_mod`, or the board's pads, already placed and rotated),
 * which follow KiCad 9.0.8's file readers (D0023). The neighbour rule itself
 * is Zhinü's, not KiCad behaviour (KiCad has no notion of "neighbouring
 * pads"; its DRC checks clearances, not bridge risk), so it is marked
 * FITTED: two pads are neighbours when the gap between their copper (round
 * pads as circles, others as their rotated bounding boxes) is at most 1.5× the part's smallest
 * pad-to-pad gap (and at most that gap + 0.1 mm when pads touch). On a BGA
 * that is the four grid neighbours (the diagonal gap is about 1.4× pitch
 * minus the ball, well over 1.5× the row gap at usual ball sizes); on a QFN
 * the pins beside each other and the exposed pad; on a two-row header both
 * the pin beside and the one across. Portable (D0019).
 */

/** One copper pad of a part: centre, size and rotation (degrees), in any one frame (mm). */
export interface PadGeom {
  number: string;
  x: number;
  y: number;
  w: number;
  h: number;
  angle?: number;
  /** A circle (BGA balls, round THT pads): the gap is between the circles, not their boxes. */
  round?: boolean;
}

/** A part's pads, by its reference and footprint id; undefined = not known (fall back to pin numbers). */
export type PadLookup = (part: { ref: string; footprint: string }) => readonly PadGeom[] | undefined;

/** Neighbours within this factor of the part's smallest gap. FITTED. */
const GAP_FACTOR = 1.5;
/** Pads touching (gap 0): neighbours up to this gap (mm). FITTED. */
const TOUCH_MM = 0.1;

const box = (p: PadGeom) => {
  const a = ((p.angle ?? 0) * Math.PI) / 180;
  const c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  const hw = (p.w * c + p.h * s) / 2, hh = (p.w * s + p.h * c) / 2;
  return { x0: p.x - hw, x1: p.x + hw, y0: p.y - hh, y1: p.y + hh };
};

/**
 * Pairs of pad numbers that are neighbours (each pair once, numbers sorted
 * naturally within it). Pads with the same number (a split exposed pad, two
 * balls on one pin) are one pin: any of its pads near any of the other's.
 */
export function padNeighbours(pads: readonly PadGeom[]): [string, string][] {
  const list = pads.filter((p) => p.number !== "").map((p) => ({ n: p.number, b: box(p), p }));
  const gaps: { a: string; b: string; gap: number }[] = [];
  for (let i = 0; i < list.length; i++) {
    const p = list[i]!;
    for (let j = i + 1; j < list.length; j++) {
      const q = list[j]!;
      if (q.n === p.n) continue;
      let gap: number;
      if (p.p.round && q.p.round) gap = Math.max(0, Math.hypot(p.p.x - q.p.x, p.p.y - q.p.y) - Math.min(p.p.w, p.p.h) / 2 - Math.min(q.p.w, q.p.h) / 2);
      else {
        const dx = Math.max(0, p.b.x0 - q.b.x1, q.b.x0 - p.b.x1);
        const dy = Math.max(0, p.b.y0 - q.b.y1, q.b.y0 - p.b.y1);
        gap = Math.hypot(dx, dy);
      }
      gaps.push({ a: p.n, b: q.n, gap });
    }
  }
  if (!gaps.length) return [];
  let min = Infinity;
  for (const g of gaps) if (g.gap < min) min = g.gap;
  const limit = min > 0 ? min * GAP_FACTOR : TOUCH_MM;
  const out = new Map<string, [string, string]>();
  for (const g of gaps) {
    if (g.gap > limit + 1e-9) continue;
    const pair = (natural(g.a, g.b) <= 0 ? [g.a, g.b] : [g.b, g.a]) as [string, string];
    out.set(`${pair[0]}\u0000${pair[1]}`, pair);
  }
  return [...out.values()].sort((x, y) => natural(x[0], y[0]) || natural(x[1], y[1]));
}

const natural = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });
