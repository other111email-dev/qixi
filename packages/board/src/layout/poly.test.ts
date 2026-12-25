import { describe, expect, it } from "vitest";
import { area, boolean, circleRing, featureDistance, featurePolys, normalise, offset, pointInPolys, rectRing, segSegDist, signedArea, subtract, unionAll, type Polys } from "./poly.ts";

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

describe("shapes that meet within a nanometre", () => {
  const p = (x: number, y: number) => ({ x, y });
  /** Points 1 µm either side of every input edge's middle: how many the result has on the wrong side. */
  const wrong = (op: "union" | "difference" | "intersection", a: Polys, b: Polys): number => {
    const u = boolean(op, a, b), inside = (s: Polys, q: { x: number; y: number }) => pointInPolys(s, q, false);
    const want = (q: { x: number; y: number }) => {
      const A = inside(a, q), B = inside(b, q);
      return op === "union" ? A || B : op === "difference" ? A && !B : A && B;
    };
    let bad = 0;
    for (const s of [a, b]) for (const r of s) r.forEach((v, i) => {
      const w = r[(i + 1) % r.length]!, d = Math.hypot(w.x - v.x, w.y - v.y);
      if (d < 200) return;
      for (const side of [-1000, 1000]) {
        const m = p(Math.round((v.x + w.x) / 2 - (side * (w.y - v.y)) / d), Math.round((v.y + w.y) / 2 + (side * (w.x - v.x)) / d));
        // Not where another edge runs within some nm: rounding may move that one past the point.
        if ([[40, 40], [-40, 40], [40, -40], [-40, -40]].some(([x, y]) => want(p(m.x + x!, m.y + y!)) !== want(m))) continue;
        if (inside(u, m) !== want(m)) bad++;
      }
    });
    return bad;
  };

  it("a 45° track along the axis of a rounded pad keeps all its copper (KiCad's StickHub, U1.19 on B.Cu)", () => {
    const pad = featurePolys({ rings: [[p(154038047, 102285534), p(153931981, 102391600), p(152995064, 101454683), p(153101130, 101348617)]], r: 75_000 }, 375);
    const track = featurePolys({ segs: [[p(153516555, 101870109), p(152784314, 101137868)]], r: 75_000 }, 2_000);
    const u = boolean("union", track, pad);
    expect(u.filter((r) => signedArea(r) > 0)).toHaveLength(1);
    expect(area(u)).toBeGreaterThan(Math.max(area(pad), area(track)));
    for (const op of ["union", "difference", "intersection"] as const) expect(wrong(op, track, pad), op).toBe(0);
    // Inclusion and exclusion: the areas agree.
    expect(Math.abs(area(u) + area(boolean("intersection", track, pad)) - area(track) - area(pad)) / area(u)).toBeLessThan(1e-6);
  });

  it("tracks laid along pads and other tracks at any angle, a few nm off: nothing lost, nothing added", () => {
    let s = 777;
    const rnd = () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0), (s >>> 8) / 2 ** 24);
    for (let k = 0; k < 400; k++) {
      const ang = [Math.PI / 4, 0, Math.PI / 2, rnd() * 3][k % 4]!, L = 3e5 + rnd() * 2e6, r = 75_000, c = Math.cos(ang), n = Math.sin(ang);
      const cx = k % 3 ? 1e8 + rnd() * 1e7 : rnd() * 1e6 - 5e5, cy = k % 3 ? 1e8 + rnd() * 1e7 : rnd() * 1e6 - 5e5;
      const at = (u: number, v: number) => p(Math.round(cx + u * c - v * n), Math.round(cy + u * n + v * c));
      const pad = featurePolys(k % 2 ? { segs: [[at(-L / 2, 0), at(L / 2, 0)]], r } : { rings: [[at(-L / 2, -r), at(L / 2, -r), at(L / 2, r), at(-L / 2, r)]], r }, [375, 2000, 500][k % 3]!);
      const u0 = (rnd() - 0.5) * L, off = [0, 0, r, Math.round(rnd() * 3)][(k >> 2) % 4]!;
      const track = featurePolys({ segs: [[at(u0, off), at(u0 + L * (0.5 + rnd()), off)]], r }, 2000);
      for (const op of ["union", "difference", "intersection"] as const) expect(wrong(op, pad, track), `case ${k} ${op}`).toBe(0);
    }
  });

  it("a cut outside its edge, from the arithmetic on edges over 100 mm long, isn't taken", () => {
    // Nearly parallel, meeting at one end: the crossing worked out for them lies beside the edge.
    const a: Polys = [[p(81984204, 41318965), p(-84508061, 123858271), p(-84690464, 123490341), p(81801801, 40951035)]];
    const b: Polys = [[p(-171463812, 166966984), p(-84508061, 123858271), p(-134273337, 148987992)]];
    expect(wrong("union", a, b)).toBe(0);
  });
});
