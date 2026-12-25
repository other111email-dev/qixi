import { describe, expect, it } from "vitest";
import { area, boolean, circleRing, featureDistance, featurePolys, normalise, offset, pointInPolys, rectRing, segSegDist, signedArea, subtract, tidied, unionAll, unionOrAll, watchJoins, type Polys } from "./poly.ts";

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

/** Edges of over 200 mm, 3 nm apart at one end: the arithmetic runs out of digits, and they go on cutting each other. */
const NEAR_A: Polys = [[{ x: 19763125, y: -113744856 }, { x: 239797507, y: 41437680 }, { x: 201175494, y: 96200099 }, { x: -18858889, y: -58982438 }]];
const NEAR_B: Polys = [[{ x: 19763123, y: -113744859 }, { x: 203631916, y: 15931357 }, { x: 88465871, y: -24290633 }]];

describe("edges about a nanometre apart that went on cutting each other", () => {
  it("two shapes with an almost common edge are joined whole (docs/batch-46-reports/review-union.md, C)", () => {
    const a: Polys = [[{ x: 36585618, y: -107752104 }, { x: 43499601, y: -107981148 }, { x: 43502750, y: -107886144 }, { x: 36588765, y: -107657103 }]];
    const b: Polys = [[{ x: 36585619, y: -107752104 }, { x: 39707611, y: -107855526 }, { x: 39348065, y: -107938727 }]];
    const u = watchJoins(() => boolean("union", a, b)), both = watchJoins(() => boolean("intersection", a, b));
    expect([u.trouble, both.trouble]).toEqual([undefined, undefined]);
    expect(u.value).toHaveLength(1);
    expect(area(u.value) / 1e12).toBeCloseTo(0.806, 3);
    expect(Math.abs(area(u.value) + area(both.value) - area(a) - Math.abs(area(b))) / area(u.value)).toBeLessThan(1e-6);
  });

  it("slivers 1 to 3 nm wide that cross at any angle leave nothing open", () => {
    let s = 99;
    const rnd = () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0), (s >>> 8) / 2 ** 24);
    const near = (v: number, by: number) => Math.round(v + (rnd() - 0.5) * 2 * by);
    for (let k = 0; k < 1500; k++) {
      const slivers = [0, 1, 2, 3].map((): Polys => {
        const p = { x: near(0, 1e3), y: near(0, 1e3) }, L = 1e3 + rnd() * 1e6, a = rnd() * 7, e = { x: near(p.x + L * Math.cos(a), 0), y: near(p.y + L * Math.sin(a), 0) };
        return [[p, e, { x: near(e.x, 3), y: near(e.y, 3) }]];
      });
      const r = watchJoins(() => unionAll([...slivers, [rectRing(-500, -400, 5e5, 5e5)]]));
      expect(r.trouble, `case ${k}`).toBeUndefined();
      expect(area(r.value), `case ${k}`).toBeGreaterThan(500_500 * 500_400 - 1e7);
    }
  });
});

describe("a join that doesn't come out whole says so", () => {
  it("watchJoins tells of an outline left open, through every operation, and of nothing else", () => {
    const bad = watchJoins(() => boolean("union", NEAR_A, NEAR_B));
    expect(bad.trouble!.open + bad.trouble!.unsettled).toBeGreaterThan(0);
    // The operations built on it are heard too.
    expect(watchJoins(() => unionAll([NEAR_A, NEAR_B])).trouble).toBeDefined();
    expect(watchJoins(() => featurePolys({ rings: [...NEAR_A, ...NEAR_B], r: 0 }, 1000)).trouble).toBeDefined();
    // What comes out is the same whether anyone watches or not.
    expect(bad.value).toEqual(boolean("union", NEAR_A, NEAR_B));
    const fine = watchJoins(() => offset(unionAll([[rectRing(0, 0, 1e6, 1e6)], [rectRing(5e5, 5e5, 2e6, 2e6)]]), 1e5, 1000));
    expect(fine).not.toHaveProperty("trouble");
  });

  it("an inner watch answers for its own work; a throw leaves the outer one watching", () => {
    const outer = watchJoins(() => {
      expect(watchJoins(() => normalise([...NEAR_A, ...NEAR_B])).trouble).toBeDefined();
      expect(() => watchJoins(() => { throw new Error("stop"); })).toThrow("stop");
    });
    expect(outer.trouble).toBeUndefined();
    expect(watchJoins(() => {
      try { watchJoins(() => { throw new Error("stop"); }); } catch { /* on */ }
      return normalise([...NEAR_A, ...NEAR_B]);
    }).trouble).toBeDefined();
  });

  it("tidied and unionOrAll keep the same copper when joining fails", () => {
    for (const p of [tidied([...NEAR_A, ...NEAR_B]), unionOrAll([normalise(NEAR_A), normalise(NEAR_B)])]) {
      expect(p).toHaveLength(2);
      for (const q of [{ x: 110_000_000, y: -9_000_000 }, { x: 104_000_000, y: -41_000_000 }]) expect(pointInPolys(p, q)).toBe(true);
    }
    expect(tidied([rectRing(0, 0, 10, 10)])).toEqual(normalise([rectRing(0, 0, 10, 10)]));
  });
});
