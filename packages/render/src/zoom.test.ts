/** Zoom without a fixed limit (D0159): limits from the design, sensible line widths, clipped long lines. */
import { describe, expect, it } from "vitest";
import { icDesign } from "../../../fixtures/ic-design/generate.ts";
import { buildScene, explodeCount } from "./scene.ts";
import { allInside, clampScale, clipPolygon, clipPolyline, clipRect, clipSegment, linePx, visibleArc, ZOOM, zoomLimits } from "./zoom.ts";

const view = { w: 1200, h: 800 };

describe("zoom limits (D0159)", () => {
  it("zoomed out, stop once the design is a few dozen px; zoomed in, once its smallest thing fills the view", () => {
    const lim = zoomLimits(297, view, 1.27);
    expect(297 * lim.min).toBeCloseTo(ZOOM.designMinPx);
    expect(1.27 * lim.max).toBeCloseTo(800);
    // A tiny nested part (text 1e-4 mm, deep inside exploded boxes): far past the old 400 px/mm.
    const deep = zoomLimits(297, view, 1e-4);
    expect(deep.max).toBeGreaterThan(1e6);
    expect(deep.max * 1e-4).toBeCloseTo(800);
    // Never below the old limit, never past the precision cap.
    expect(zoomLimits(297, view, 100).max).toBe(ZOOM.minMaxScale);
    expect(zoomLimits(297, view, 1e-12).max).toBe(ZOOM.maxScale);
  });

  it("a bigger design zooms out further", () => {
    expect(zoomLimits(2970, view, 1.27).min).toBeLessThan(zoomLimits(297, view, 1.27).min);
  });

  it("clamps a zoom step and ignores a step that would overflow", () => {
    const lim = { min: 0.1, max: 1000 };
    expect(clampScale(10, 2, lim)).toBe(20);
    expect(clampScale(800, 2, lim)).toBe(1000);
    expect(clampScale(0.2, 0.1, lim)).toBe(0.1);
    expect(clampScale(10, Infinity, lim)).toBe(10);
  });
});

describe("line widths stay sensible at both ends", () => {
  it("never thinner than 1 px, never wider than a few px", () => {
    expect(linePx(0.15, 0.01)).toBe(1);
    expect(linePx(0.15, 20)).toBeCloseTo(3);
    expect(linePx(0.15, 1e7)).toBe(ZOOM.lineMaxPx);
    expect(ZOOM.lineMaxPx).toBeLessThanOrEqual(8);
  });
});

describe("clipping long lines to the viewport", () => {
  const r = clipRect(1200, 800);

  it("a wire whose ends are 1e12 px away is cut to the margin round the viewport", () => {
    const a = { x: -1e12, y: 400 }, b = { x: 1e12, y: 400 };
    expect(allInside([a, b], r)).toBe(false);
    const c = clipSegment(a, b, r)!;
    expect(c[0]).toEqual({ x: r.x0, y: 400 });
    expect(c[1]).toEqual({ x: r.x1, y: 400 });
    // Diagonal through the view, ends far away.
    const d = clipSegment({ x: -1e10, y: -1e10 }, { x: 1e10, y: 1e10 }, r)!;
    expect(allInside(d, r)).toBe(true);
    expect(d[0].x).toBeCloseTo(d[0].y, 3);
  });

  it("drops segments that miss the view and splits a polyline into its visible runs", () => {
    expect(clipSegment({ x: -1e9, y: -5000 }, { x: 1e9, y: -5000 }, r)).toBeUndefined();
    // In, out far away, back in: two runs.
    const runs = clipPolyline([{ x: 100, y: 100 }, { x: 1e11, y: 100 }, { x: 1e11, y: 500 }, { x: 100, y: 500 }], r);
    expect(runs).toHaveLength(2);
    for (const run of runs) expect(allInside(run, r)).toBe(true);
    expect(runs[0]![0]).toEqual({ x: 100, y: 100 });
    // Wholly inside: unchanged, one run.
    expect(clipPolyline([{ x: 1, y: 1 }, { x: 5, y: 5 }, { x: 9, y: 1 }], r)).toEqual([[{ x: 1, y: 1 }, { x: 5, y: 5 }, { x: 9, y: 1 }]]);
  });

  it("a filled shape far bigger than the screen becomes the margin rectangle", () => {
    const big = clipPolygon([{ x: -1e12, y: -1e12 }, { x: 1e12, y: -1e12 }, { x: 1e12, y: 1e12 }, { x: -1e12, y: 1e12 }], r);
    expect(big.length).toBe(4);
    expect(allInside(big, r)).toBe(true);
    expect(clipPolygon([{ x: -1e12, y: -1e12 }, { x: -1e11, y: -1e12 }, { x: -1e11, y: -1e11 }], r)).toEqual([]);
  });

  it("a huge arc is drawn as its visible part, on the circle", () => {
    // Centre far below the view, radius so the arc passes through the view's middle.
    const c = { x: 600, y: 400 + 1e9 }, rad = 1e9;
    const pts = visibleArc(c, rad, 0, Math.PI * 2, false, r);
    expect(pts.length).toBeGreaterThan(10);
    for (const p of pts) expect(Math.hypot(p.x - c.x, p.y - c.y)).toBeCloseTo(rad, -1);
    const runs = clipPolyline(pts, r);
    expect(runs.length).toBeGreaterThan(0);
    expect(runs.flat().some((p) => Math.abs(p.x - 600) < 50 && Math.abs(p.y - 400) < 1)).toBe(true);
    // An arc on the far side of that circle: nothing.
    expect(visibleArc(c, rad, Math.PI / 4, (3 * Math.PI) / 4, false, r)).toEqual([]);
    // A circle that never comes near the view: nothing.
    expect(visibleArc({ x: 1e9, y: 1e9 }, 10, 0, Math.PI * 2, false, r)).toEqual([]);
  });
});

describe("exploding a large design (D0159)", () => {
  it("counts the parts an explode would show, for the form's warning", () => {
    const p = icDesign();
    const root = p.sheets[p.rootFile]!;
    const box = root.sheets[0]!;
    const one = explodeCount(p, box.file, 1), all = explodeCount(p, box.file, Infinity);
    expect(one).toBe(p.sheets[box.file]!.symbols.length);
    expect(all).toBeGreaterThan(one * 10);
    // Matches what the exploded scene draws: every part instance inside that box.
    const scene = buildScene(p, undefined, { open: { [`/${root.uuid}/${box.uuid}`]: Infinity } });
    const refs = new Set(scene.prims.filter((q) => q.inner && q.role === "body").map((q) => `${q.inner!.path}|${q.inner!.ref?.id}`));
    expect(all).toBe(refs.size);
  });
});
