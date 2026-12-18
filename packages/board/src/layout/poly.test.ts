import { describe, expect, it } from "vitest";
import { area, boolean, circleRing, featureDistance, normalise, offset, pointInPolys, rectRing, segSegDist, signedArea, subtract, unionAll, type Polys } from "./poly.ts";

const sq = (x: number, y: number, s: number): Polys => [rectRing(x, y, x + s, y + s)];

describe("polygon booleans (D0265)", () => {
  it("union, intersection, difference and xor of two overlapping squares", () => {
    const a = sq(0, 0, 10), b = sq(5, 5, 10);
    expect(area(boolean("union", a, b))).toBe(175);
    expect(area(boolean("intersection", a, b))).toBe(25);
    expect(area(boolean("difference", a, b))).toBe(75);
    expect(area(boolean("xor", a, b))).toBe(150);
    expect(boolean("union", a, b)).toHaveLength(1);
  });

  it("a square cut out of a bigger one leaves a hole (negative ring)", () => {
    const r = subtract(sq(0, 0, 10), sq(3, 3, 4));
    expect(r).toHaveLength(2);
    expect(r.map(signedArea).sort((x, y) => x - y)).toEqual([-16, 100]);
    expect(pointInPolys(r, { x: 5, y: 5 })).toBe(false);
    expect(pointInPolys(r, { x: 1, y: 1 })).toBe(true);
  });

  it("squares touching at a corner stay two rings; sharing an edge become one", () => {
    expect(boolean("union", sq(0, 0, 10), sq(10, 10, 10))).toHaveLength(2);
    const joined = boolean("union", sq(0, 0, 10), sq(10, 0, 10));
    expect(joined).toHaveLength(1);
    expect(joined[0]).toHaveLength(4); // collinear points dropped
    expect(area(joined)).toBe(200);
  });

  it("clockwise input and self-overlap are normalised (non-zero rule)", () => {
    const cw = [rectRing(0, 0, 10, 10).reverse()];
    expect(signedArea(cw[0]!)).toBeLessThan(0);
    expect(area(normalise(cw))).toBe(100);
    expect(area(normalise([...sq(0, 0, 10), ...sq(0, 0, 10)]))).toBe(100);
  });

  it("random rectangles: |A ∪ B| = |A| + |B| − |A ∩ B|", () => {
    let seed = 7;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), (seed % n) * 10_000); // nm-sized: crossings snap to 1 nm
    for (let t = 0; t < 60; t++) {
      const a = unionAll(Array.from({ length: 3 }, () => [rectRing(rnd(50), rnd(50), 50 + rnd(50), 50 + rnd(50))]));
      const b = [circleRing({ x: rnd(100), y: rnd(100) }, 50_000 + rnd(40), 2_000)];
      const u = area(boolean("union", a, b)), i = area(boolean("intersection", a, b));
      // Crossings are rounded to whole nm, so areas agree to a few nm² per crossing, not exactly.
      expect(Math.abs(u - (area(a) + area(b) - i)) / u).toBeLessThan(1e-6);
      expect(Math.abs(area(boolean("difference", a, b)) - (area(a) - i)) / u).toBeLessThan(1e-6);
    }
  });

  it("offset grows with round corners and shrinks back", () => {
    const s = 1_000_000, d = 100_000;
    const grown = offset(sq(0, 0, s), d, 100);
    const exact = s * s + 4 * s * d + Math.PI * d * d;
    expect(Math.abs(area(grown) - exact) / exact).toBeLessThan(1e-3);
    const shrunk = offset(sq(0, 0, s), -d, 100);
    expect(area(shrunk)).toBeCloseTo((s - 2 * d) ** 2, -3);
    expect(offset(sq(0, 0, 100), -60, 1)).toEqual([]);
  });
});

describe("feature distance (D0265)", () => {
  it("segments, discs and polygons, edge to edge", () => {
    expect(segSegDist({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 5 }, { x: 10, y: 5 }).d).toBe(5);
    // Two tracks 1 mm apart centre to centre, 0.25 mm wide: 0.75 mm gap.
    const t1 = { segs: [[{ x: 0, y: 0 }, { x: 5e6, y: 0 }]] as [never, never][], r: 125_000 };
    const t2 = { segs: [[{ x: 0, y: 1e6 }, { x: 5e6, y: 1e6 }]] as [never, never][], r: 125_000 };
    expect(featureDistance(t1, t2).d).toBe(750_000);
    // A via (disc) near a rectangular pad.
    const pad = { rings: sq(0, 0, 1e6), r: 0 };
    const via = { segs: [[{ x: 2e6, y: 5e5 }, { x: 2e6, y: 5e5 }]] as [never, never][], r: 3e5 };
    const d = featureDistance(pad, via);
    expect(d.d).toBe(7e5);
    expect(d.p).toEqual({ x: 1e6, y: 5e5 });
    expect(d.q).toEqual({ x: 1.7e6, y: 5e5 });
    // A track inside a zone: overlapping.
    const zone = { rings: sq(-1e7, -1e7, 2e7), r: 0 };
    expect(featureDistance(zone, t1).d).toBeLessThan(0);
  });
});

describe("snap rounding (D0286)", () => {
  it("a difference never adds area when rounded crossings would cross again", async () => {
    const { boolean, area, offset, normalise, rectRing, circleRing, unionAll } = await import("./poly.ts");
    // The pour case: a region cut by holes, opened (deflate + reinflate), then cut by the same holes again.
    const holes = unionAll([[circleRing({ x: 6_200_000, y: 10_000_000 }, 755_500, 5000)], [rectRing(5_000_000, 9_544_500, 6_505_500, 10_455_500)], normalise([rectRing(3_400_000, 9_045_000, 4_655_500, 10_955_000)])]);
    const sq = normalise([rectRing(0, 0, 30_000_000, 20_000_000)]);
    const a = boolean("difference", sq, holes);
    const opened = offset(offset(a, -120_000, 20_000), 120_000, 5000);
    const again = boolean("difference", opened, holes);
    expect(area(again)).toBeLessThanOrEqual(area(opened) + 1);
  });
});
