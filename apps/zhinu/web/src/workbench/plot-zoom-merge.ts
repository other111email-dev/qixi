/**
 * A Plot window's zoom when its view changes (D0501: each strip its own zoom; batch 41 fx2).
 *
 * The view that arrives can be this window's own earlier commit, drawn after a newer gesture: a Ctrl+wheel on the
 * upper strip is kept 300 ms later, and React drew that view ~40 ms after a box zoom on the lower strip had landed in
 * between. Taking the view whole put the lower strip back to its full range, and its own commit then kept that
 * (plot-viewer.spec.ts and b30-p-plot-window.spec.ts failed 1–2 runs in 10). So a strip whose zoom here differs from
 * what the view gave last was zoomed here since, and keeps that zoom; every other strip takes the view's.
 */
export type Range = { min: number; max: number };
export interface StripZoom {
  x: Record<string, Range>;
  y: Record<string, Record<string, Range>>;
}
export interface ViewStrip {
  id: string;
  x?: Range;
  y?: Record<string, Range>;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The zoom the view gives (`view`), and the zoom to use: the view's, except strips zoomed here since `last`. */
export function zoomFromView(strips: readonly ViewStrip[], here: StripZoom, last: StripZoom): { view: StripZoom; zoom: StripZoom } {
  const view: StripZoom = { x: Object.fromEntries(strips.flatMap((s) => (s.x ? [[s.id, s.x]] : []))), y: Object.fromEntries(strips.map((s) => [s.id, s.y ?? {}])) };
  const zoom: StripZoom = { x: { ...view.x }, y: { ...view.y } };
  for (const s of strips) {
    if (!same(here.x[s.id], last.x[s.id])) {
      if (here.x[s.id]) zoom.x[s.id] = here.x[s.id]!;
      else delete zoom.x[s.id];
    }
    if (!same(here.y[s.id] ?? {}, last.y[s.id] ?? {})) zoom.y[s.id] = here.y[s.id] ?? {};
  }
  return { view, zoom };
}
