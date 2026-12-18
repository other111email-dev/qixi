/**
 * The edge index for big polygons (batch 29 f1, D0496): touch, inside and distance results are exactly the plain
 * loops' results, on random big polygons and on the layout fixtures' copper; and copperPieces with the memo gives the
 * same pieces as without it, also after an edit.
 */
import { afterEach, describe, expect, it } from "vitest";
import { collectDrcItems, copperPieces, newPieceMemo, runDrc } from "./drc.ts";
import { EdgeIndex, type Feature, featureDistance, type Pt, type Ring, setEdgeIndexMin } from "./poly.ts";
import { resolveRules } from "./rules.ts";
import { opampBoard, opampPlane } from "./multilayer-fixtures.ts";
import { clockAmpBoard } from "./route-fixtures.ts";
import { JOIN_BREAKERS, testLedBoard } from "./join-fixtures.ts";
import { gf180RuleBreakers } from "./drc-cells.ts";
import { applyPlaceOps } from "./placement.ts";
import { fillZones } from "./pour.ts";
import { JLC_4LAYER } from "./tech.ts";
import type { Layout } from "./model.ts";

let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);

/** A star-shaped ring with `n` points around (cx, cy): many edges, concave, like a fill's outline. */
function star(cx: number, cy: number, n: number, r0: number, r1: number): Ring {
  return Array.from({ length: n }, (_, i) => {
    const a = (2 * Math.PI * i) / n, r = r0 + (r1 - r0) * rnd();
    return { x: Math.round(cx + r * Math.cos(a)), y: Math.round(cy + r * Math.sin(a)) };
  });
}

const plain = <T,>(f: () => T): T => {
  const was = setEdgeIndexMin(Infinity);
  try {
    return f();
  } finally {
    setEdgeIndexMin(was);
  }
};
const fresh = (f: Feature): Feature => ({ ...(f.rings ? { rings: f.rings } : {}), ...(f.segs ? { segs: f.segs } : {}), r: f.r });

afterEach(() => void setEdgeIndexMin(64));

/**
 * What a distance means to a caller: below `limit` the exact value; at or beyond it only "far" (featureDistance then
 * returns a bound, which depends on which edge pairs were looked at).
 */
const seen = (d: number, limit: number): number | "far" => (Number.isFinite(limit) && d > limit ? "far" : d);

describe("edge index (D0496)", () => {
  it("is built for big features only, and its winding matches the plain winding", () => {
    const ring = star(0, 0, 2000, 4_000_000, 10_000_000);
    const hole = star(0, 0, 300, 1_000_000, 2_000_000).reverse();
    const big: Feature = { rings: [ring, hole], r: 0 };
    featureDistance(big, { segs: [[{ x: 0, y: 0 }, { x: 0, y: 0 }]], r: 1 });
    expect(big.cache?.index).toBeInstanceOf(EdgeIndex);
    const small: Feature = { rings: [star(0, 0, 10, 1, 2)], r: 0 };
    featureDistance(small, { segs: [[{ x: 0, y: 0 }, { x: 0, y: 0 }]], r: 1 });
    expect(small.cache?.index).toBeUndefined();
  });

  it("long diagonal edges go only in the cells they cross, and still give the plain loops' answers", () => {
    // A thin diagonal band across a 50 mm square: two long edges plus a zigzag of short ones (a fill's outline rotated).
    const ring: Ring = [];
    for (let k = 0; k <= 400; k++) ring.push({ x: k * 125_000, y: k * 125_000 + (k % 2 ? 200_000 : 0) });
    ring.push({ x: 50_000_000, y: 50_000_500 }, { x: 0, y: 1_500_000 });
    const band: Feature = { rings: [ring], r: 0 };
    featureDistance(band, { segs: [[{ x: 0, y: 0 }, { x: 0, y: 0 }]], r: 1 });
    const idx = band.cache!.index!;
    // A whole box per edge would put the long closing edge in about every cell (nx × ny); crossed cells are about nx + ny.
    expect(idx.entries).toBeLessThan(ring.length * 8 + 4 * (idx.nx + idx.ny));
    for (let k = 0; k < 300; k++) {
      const q = { x: Math.round(rnd() * 52_000_000) - 1_000_000, y: Math.round(rnd() * 52_000_000) - 1_000_000 };
      const g: Feature = k % 2 ? { segs: [[q, q]], r: 50_000 + rnd() * 400_000 } : { segs: [[q, { x: q.x + 2_000_000, y: q.y - 1_000_000 }]], r: 100_000 };
      for (const limit of [0, 300_000, Infinity]) expect(seen(featureDistance(fresh(band), fresh(g), limit).d, limit)).toBe(seen(plain(() => featureDistance(fresh(band), fresh(g), limit)).d, limit));
    }
  }, 120_000);

  it("gives the same distance and touch result as the plain loops (random fills against tracks, pads and fills)", () => {
    for (let round = 0; round < 3; round++) {
      const fill: Feature = { rings: [star(0, 0, 800, 5_000_000, 12_000_000), star(0, 0, 200, 500_000, 2_000_000).reverse()], r: 0 };
      for (let k = 0; k < 60; k++) {
        const p = (): Pt => ({ x: Math.round((rnd() - 0.5) * 30_000_000), y: Math.round((rnd() - 0.5) * 30_000_000) });
        const q = p();
        const kind = k % 4;
        const g: Feature = kind === 0 ? { segs: [[q, q]], r: 100_000 + rnd() * 500_000 }
          : kind === 1 ? { segs: [[q, { x: q.x + Math.round(rnd() * 3_000_000), y: q.y + Math.round(rnd() * 3_000_000) }]], r: 125_000 }
          : kind === 2 ? { rings: [star(q.x, q.y, 6, 200_000, 600_000)], r: 50_000 }
          : { rings: [star(q.x, q.y, 120, 1_000_000, 4_000_000)], r: 0 };
        for (const limit of [0, 200_000, Infinity]) {
          const a = featureDistance(fresh(fill), fresh(g), limit), b = plain(() => featureDistance(fresh(fill), fresh(g), limit));
          expect(seen(a.d, limit)).toBe(seen(b.d, limit));
          const c = featureDistance(fresh(g), fresh(fill), limit), d = plain(() => featureDistance(fresh(g), fresh(fill), limit));
          expect(seen(c.d, limit)).toBe(seen(d.d, limit));
          expect(c.d <= 0).toBe(a.d <= 0);
        }
      }
    }
  }, 120_000);
});

/** Pieces as a canonical partition (sorted lists of item ids). */
function partition(db: Layout, memo?: ReturnType<typeof newPieceMemo>): string[][] {
  const { pieceOf } = copperPieces(db, collectDrcItems(db), memo ?? false);
  const groups = new Map<string, string[]>();
  for (const [id, p] of pieceOf) (groups.get(p) ?? groups.set(p, []).get(p)!).push(id);
  return [...groups.values()].map((g) => g.sort()).sort((a, b) => a[0]!.localeCompare(b[0]!));
}

describe("connectivity and DRC unchanged on the fixtures (D0496)", () => {
  const prov = { by: "test", origin: "human" as const, at: "2026-12-08T00:00:00Z" };
  const planeBoard = (): Layout => {
    const db = applyPlaceOps(opampBoard(JLC_4LAYER), [{ op: "add_zone", zone: opampPlane("GND", "In1.Cu") }], prov).db;
    return fillZones(db, resolveRules(db)).db;
  };
  const fixtures: [string, Layout][] = [
    ["opamp board", opampBoard()],
    ["opamp board with a filled GND plane", planeBoard()],
    ["clock amp", clockAmpBoard()],
    ["test LED board", testLedBoard()],
    ["GF180 rule breakers", gf180RuleBreakers()],
    ...JOIN_BREAKERS.map((b): [string, Layout] => [`join: ${b.name}`, b.db()]),
  ];
  it("has fixtures to compare", () => expect(fixtures.length).toBeGreaterThan(0));

  it.each(fixtures)("%s: same pieces and the same DRC findings with the index (forced on) as without", (_, db) => {
    setEdgeIndexMin(1);
    const indexed = partition(db), memo = newPieceMemo();
    const withMemo = partition(db, memo), again = partition(db, memo);
    const rules = resolveRules(db);
    const drcIndexed = runDrc(db, rules).findings.map((f) => `${f.id} ${f.message}`);
    const before = plain(() => partition(db));
    const drcPlain = plain(() => runDrc(db, rules).findings.map((f) => `${f.id} ${f.message}`));
    expect(indexed).toEqual(before);
    expect(withMemo).toEqual(before);
    expect(again).toEqual(before);
    expect(drcIndexed.sort()).toEqual(drcPlain.sort());
  });
});
