/**
 * The strength simulation's colours and how much larger its movement is drawn (Niulang 0251). Small numbers are dark blue,
 * large ones yellow, getting lighter all the way, so it reads without telling red from green and in black and white
 * (Matplotlib's viridis, CC0, at five places).
 */
export const SCALE_STOPS = ["#440154", "#3b528b", "#21918c", "#5ec962", "#fde725"] as const;
const rgb = SCALE_STOPS.map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number]);

/** The colour (0 to 1 each, sRGB) of a share of the scale's top; below 0 and over 1 take the ends. */
export function scaleColour(share: number): [number, number, number] {
  const x = Math.min(1, Math.max(0, Number.isFinite(share) ? share : 0)) * (rgb.length - 1), i = Math.min(rgb.length - 2, Math.floor(x)), f = x - i;
  return [0, 1, 2].map((k) => rgb[i]![k]! * (1 - f) + rgb[i + 1]![k]! * f) as [number, number, number];
}
export const SCALE_CSS = `linear-gradient(to right, ${SCALE_STOPS.join(", ")})`;

/** How many times larger to draw the movement: the largest shows as some 5 % of the part, by a round 1, 2 or 5; never smaller than it is. */
export function drawnLarger(most: number, size: number): number {
  if (!(most > 0) || !(size > 0)) return 1;
  const want = (0.05 * size) / most;
  if (want <= 1) return 1;
  const ten = 10 ** Math.floor(Math.log10(want));
  return Number((ten * (want / ten >= 5 ? 5 : want / ten >= 2 ? 2 : 1)).toPrecision(1));
}
