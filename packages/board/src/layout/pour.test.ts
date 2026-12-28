import { describe, expect, it } from "vitest";
import { applyPlaceOps, boardOutline, collectDrcItems, fillZones, refillOps, resolveRules, runDrc, smoothCorners, zoneFill } from "./index.ts";
import { JLC_2LAYER } from "./tech.ts";
import { LAYOUT_SCHEMA_VERSION, type Layout, type LayoutZone } from "./model.ts";
import { area, featureDistance, fracture, normalise, pointInPolys, rectRing, signedArea } from "./poly.ts";

const mm = (v: number) => Math.round(v * 1e6);
const P = (x: number, y: number) => ({ x: mm(x), y: mm(y) });
const rect = (x0: number, y0: number, x1: number, y1: number) => [P(x0, y0), P(x1, y0), P(x1, y1), P(x0, y1)];

/** 30 × 20 mm board: R1 (GND, A), R2 (GND, C), a THT pad on GND, a track of A; a GND pour over all of F.Cu. */
function board(zone: Partial<LayoutZone> = {}, extra: (db: Layout) => void = () => {}): Layout {
  const db: Layout = {
    layoutSchemaVersion: LAYOUT_SCHEMA_VERSION,
    technology: { ...JLC_2LAYER, rules: [] },
    top: "board",
    cells: [
      {
        name: "R0603", shapes: [], instances: [],
        pads: [
          { number: "1", kind: "smd", shape: "rect", at: P(-0.8, 0), rotation: 0, size: { w: mm(0.8), h: mm(0.9) }, layers: ["F.Cu"] },
          { number: "2", kind: "smd", shape: "rect", at: P(0.8, 0), rotation: 0, size: { w: mm(0.8), h: mm(0.9) }, layers: ["F.Cu"] },
        ],
      },
      {
        name: "TP", shapes: [], instances: [],
        pads: [{ number: "1", kind: "tht", shape: "circle", at: P(0, 0), rotation: 0, size: { w: mm(1.7), h: mm(1.7) }, drill: { w: mm(1), h: mm(1) }, layers: ["F.Cu", "B.Cu"] }],
      },
      {
        name: "board",
        shapes: [
          { layer: "Edge.Cuts", purpose: "outline", geom: { type: "polygon", points: rect(0, 0, 30, 20), width: mm(0.1), filled: false } },
          { id: "t1", layer: "F.Cu", net: "A", purpose: "track", geom: { type: "path", points: [P(5.8, 10), P(10, 10)], width: mm(0.25), ends: "round" } },
        ],
        instances: [
          { name: "R1", cell: "R0603", at: P(5, 10), rotation: 0, mirror: false, mag: 1, pcb: { side: "top", value: "", nets: ["GND", "A"], labels: [], models: [], dnp: false, testPoint: false } },
          { name: "R2", cell: "R0603", at: P(20, 10), rotation: 0, mirror: false, mag: 1, pcb: { side: "top", value: "", nets: ["GND", "C"], labels: [], models: [], dnp: false, testPoint: false } },
          { name: "TP1", cell: "TP", at: P(15, 5), rotation: 0, mirror: false, mag: 1, pcb: { side: "top", value: "", nets: ["GND"], labels: [], models: [], dnp: false, testPoint: false } },
        ],
        vias: [],
        zones: [{ net: "GND", layers: ["F.Cu"], fills: [], outline: rect(0.5, 0.5, 29.5, 19.5), clearance: mm(0.3), minWidth: mm(0.25), ...zone } as LayoutZone],
      },
    ],
    source: { format: "zhinu", files: [] },
    warnings: [],
  };
  extra(db);
  return db;
}
const topOf = (db: Layout) => db.cells.find((c) => c.name === db.top)!;

describe("poly.fracture (D0286)", () => {
  it("joins holes to the outside with a slit; the area stays the same", () => {
    const p = normalise([rectRing(0, 0, 100, 100), rectRing(20, 20, 40, 40).reverse(), rectRing(60, 50, 80, 70).reverse()]);
    const rings = fracture(p);
    expect(rings).toHaveLength(1);
    expect(Math.abs(signedArea(rings[0]!) - area(p))).toBeLessThan(1);
    expect(pointInPolys(rings, { x: 30, y: 30 }, false)).toBe(false);
    expect(pointInPolys(rings, { x: 50, y: 10 }, false)).toBe(true);
  });
});

describe("pour filling (D0286, after KiCad's ZONE_FILLER)", () => {
  it("fills inside the outline and the board, clear of other nets by the zone clearance, joining its own pads by spokes", () => {
    const db = board();
    const rules = resolveRules(db);
    const r = fillZones(db, rules);
    expect(r.zones).toHaveLength(1);
    const z = topOf(r.db).zones![0]!;
    expect(z.filled).toBe(true);
    const fill = zoneFill(z, "F.Cu");
    // Most of the 29 × 19 mm outline is copper.
    expect(area(fill) / 1e12).toBeGreaterThan(29 * 19 * 0.8);
    expect(area(fill) / 1e12).toBeLessThan(29 * 19);
    const items = collectDrcItems(r.db);
    const fillF = { rings: fill, r: 0 };
    for (const it of items.filter((i) => i.layer === "F.Cu" && i.kind !== "zone" && i.net !== "GND")) {
      expect(featureDistance(fillF, it.feature).d).toBeGreaterThanOrEqual(mm(0.3) - rules.maxError);
    }
    // GND pads: thermal (4 spokes each on R1.1, R2.1, TP1), touching the fill; the spoke of R1.1 and of R2.1
    // that points at the other pad of the resistor ends in that pad's clearance and is dropped (as KiCad's).
    expect(r.zones[0]!.thermalPads).toBe(3);
    expect(r.zones[0]!.spokes).toBe(10);
    expect(r.zones[0]!.spokesDropped).toBe(2);
    for (const it of items.filter((i) => i.layer === "F.Cu" && i.kind === "pad" && i.net === "GND")) expect(featureDistance(fillF, it.feature).d).toBeLessThanOrEqual(0);
    // Our own DRC finds no clearance problem from the fill, and GND is one piece.
    const drc = runDrc(r.db, rules, { checks: ["clearance", "copper_edge_clearance", "unconnected_items"] });
    expect(drc.findings.filter((f) => f.items.some((i) => i.id.startsWith("zone")))).toEqual([]);
    expect(r.text).toMatch(/Zone 1 \(GND\) on F\.Cu: .* mm² in 1 piece, 3 thermal pads \(10 spokes, 2 dropped\)/);
  });

  it("a 45° track into a copper polygon of another net, corners half a nanometre off a crossing: the pour stays clear of both", () => {
    // Batch 46: the two clearance outlines were joined wrongly, and GND was poured over net A (10 µm grid, made up).
    const c = { x: 128_170_000, y: 89_600_000 }, at = (x: number, y: number) => ({ x: c.x + x, y: c.y + y });
    const box = (a: number) => [at(-a, -a), at(a, -a), at(a, a), at(-a, a)];
    const along = (u: number, v: number) => at(Math.round((u - v) * Math.SQRT1_2), Math.round((u + v) * Math.SQRT1_2));
    const db = board();
    const top = topOf(db);
    top.instances = [];
    top.shapes = [
      { layer: "Edge.Cuts", purpose: "outline", geom: { type: "polygon", points: box(mm(5)), width: mm(0.1), filled: false } },
      { id: "t", layer: "F.Cu", net: "A", purpose: "track", geom: { type: "path", points: [at(0, 0), at(mm(1.7), mm(1.7))], width: mm(0.15), ends: "round" } },
      { id: "p", layer: "F.Cu", net: "A", purpose: "drawing", geom: { type: "polygon", points: [along(-885_000, -180_500), along(885_000, -180_500), along(885_000, 180_500), along(-885_000, 180_500)], width: mm(0.05), filled: true } },
    ] as typeof top.shapes;
    top.zones = [{ net: "GND", layers: ["F.Cu"], fills: [], outline: box(mm(4.5)), clearance: mm(0.1), minWidth: mm(0.1) } as LayoutZone];
    const r = fillZones(db, resolveRules(db));
    const fill = { rings: zoneFill(topOf(r.db).zones![0]!, "F.Cu"), r: 0 };
    const others = collectDrcItems(r.db).filter((i) => i.net === "A" && i.layer === "F.Cu");
    expect(others).toHaveLength(2);
    for (const it of others) expect(featureDistance(fill, it.feature).d, it.kind).toBeGreaterThanOrEqual(mm(0.1));
  });

  it("solid connection has no spokes and no relief gap; none keeps the clearance", () => {
    const full = fillZones(board({ connect: "full" }), resolveRules(board()));
    expect(full.zones[0]!.spokes).toBe(0);
    const fillF = { rings: zoneFill(topOf(full.db).zones![0]!, "F.Cu"), r: 0 };
    const pad = collectDrcItems(full.db).find((i) => i.kind === "pad" && i.owner === "TP1" && i.layer === "F.Cu")!;
    expect(featureDistance(fillF, pad.feature).d).toBeLessThanOrEqual(0);
    const none = fillZones(board({ connect: "none" }), resolveRules(board()));
    const fillN = { rings: zoneFill(topOf(none.db).zones![0]!, "F.Cu"), r: 0 };
    expect(featureDistance(fillN, pad.feature).d).toBeGreaterThanOrEqual(mm(0.3) - mm(0.01));
  });

  it("removes islands (always), keeps them marked (never), and keeps all when every piece is an island", () => {
    // A wall of net A track across the board cuts off the right side, which has no GND item... except R2.1 is there: move R2 to the left.
    const wall = (db: Layout) => {
      topOf(db).shapes.push({ id: "w", layer: "F.Cu", net: "A", purpose: "track", geom: { type: "path", points: [P(25, 0), P(25, 20)], width: mm(0.5), ends: "round" } });
      topOf(db).instances[1]!.at = P(10, 15);
    };
    const always = fillZones(board({}, wall), resolveRules(board()));
    expect(always.zones[0]!.islandsRemoved).toBe(1);
    expect(always.zones[0]!.pieces).toBe(1);
    const never = fillZones(board({ islands: "never" }, wall), resolveRules(board()));
    expect(never.zones[0]!.islandsKept).toBe(1);
    expect(topOf(never.db).zones![0]!.fills.filter((f) => f.island)).toHaveLength(1);
    const lonely = fillZones(board({ net: "NOTHING" }), resolveRules(board()));
    expect(lonely.zones[0]!.islandsRemoved).toBe(0);
  });

  it("min width removes necks narrower than it", () => {
    // Two GND regions joined by a 0.6 mm neck between A tracks: min width 1 mm breaks it.
    const neck = (db: Layout) => {
      topOf(db).shapes.push(
        { id: "n1", layer: "F.Cu", net: "A", purpose: "track", geom: { type: "path", points: [P(12, 0), P(12, 9.2)], width: mm(0.3), ends: "round" } },
        { id: "n2", layer: "F.Cu", net: "A", purpose: "track", geom: { type: "path", points: [P(12, 10.8), P(12, 20)], width: mm(0.3), ends: "round" } },
      );
    };
    const thin = fillZones(board({ minWidth: mm(0.25), islands: "never" }, neck), resolveRules(board()));
    const thick = fillZones(board({ minWidth: mm(1.2), islands: "never" }, neck), resolveRules(board()));
    expect(thin.zones[0]!.pieces).toBe(1);
    expect(thick.zones[0]!.pieces).toBe(2);
  });

  it("priority: a higher zone of another net is cleared; keep-outs are cut out", () => {
    const two = (db: Layout) => {
      topOf(db).zones!.push(
        { net: "C", layers: ["F.Cu"], fills: [], outline: rect(22, 2, 28, 8), priority: 1, clearance: mm(0.3) } as LayoutZone,
        { net: null, layers: ["F.Cu"], fills: [], outline: rect(2, 2, 4, 4), keepout: { tracks: false, vias: false, pads: false, pour: true, footprints: false } } as LayoutZone,
      );
    };
    const r = fillZones(board({}, two), resolveRules(board()));
    const zs = topOf(r.db).zones!;
    const gnd = zoneFill(zs[0]!, "F.Cu"), c = zoneFill(zs[1]!, "F.Cu");
    expect(area(c) / 1e12).toBeGreaterThan(30);
    expect(featureDistance({ rings: gnd, r: 0 }, { rings: c, r: 0 }).d).toBeGreaterThanOrEqual(mm(0.3) - mm(0.01));
    expect(pointInPolys(gnd, P(3, 3))).toBe(false);
    expect(zs[2]!.fills).toEqual([]);
  });

  it("board outline from Edge.Cuts; corner smoothing", () => {
    const items = collectDrcItems(board());
    const o = boardOutline(items)!;
    expect(area(o) / 1e12).toBeCloseTo(600, 3);
    const sq = normalise([rectRing(0, 0, mm(10), mm(10))]);
    expect(area(smoothCorners(sq, "chamfer", mm(1), 1000)) / 1e12).toBeCloseTo(100 - 2, 2);
    expect(area(smoothCorners(sq, "fillet", mm(1), 1000)) / 1e12).toBeCloseTo(100 - (4 - Math.PI), 1);
  });
});

describe("a pour whose outlines can't be joined", () => {
  // Edges of over 200 mm, 3 nm apart at one end: too long for the arithmetic, so joining them doesn't come out whole.
  const a = [{ x: 19763125, y: -113744856 }, { x: 239797507, y: 41437680 }, { x: 201175494, y: 96200099 }, { x: -18858889, y: -58982438 }];
  const b = [{ x: 19763123, y: -113744859 }, { x: 203631916, y: 15931357 }, { x: 88465871, y: -24290633 }];
  const old = [{ layer: "F.Cu", points: rect(8, 7.1, 9, 7.3) }];
  const db = () => board({ name: "ground" }, (d) => {
    const more = { net: "N", layers: ["F.Cu"], priority: 1, clearance: mm(0.3), minWidth: 0 };
    topOf(d).zones!.push({ ...more, name: "left", outline: a, fills: old, filled: true } as LayoutZone, { ...more, outline: b, fills: [] } as LayoutZone);
  });

  it("stays as it was and is named; the others are filled, clear of what it keeps", () => {
    const from = db(), r = fillZones(from, resolveRules(from)), zones = topOf(r.db).zones!;
    expect(r.failed).toEqual([{ index: 1, name: "left", net: "N", layers: ["F.Cu"] }, { index: 2, net: "N", layers: ["F.Cu"] }]);
    // Untouched, so nothing is saved for them.
    expect(zones[1]).toBe(topOf(from).zones![1]);
    expect(zones[2]).toBe(topOf(from).zones![2]);
    expect(r.zones.map((z) => z.index)).toEqual([0]);
    expect(zones[0]!.fills.length).toBeGreaterThan(0);
    expect(featureDistance({ rings: zoneFill(zones[0]!, "F.Cu"), r: 0 }, { rings: [old[0]!.points], r: 0 }).d).toBeGreaterThanOrEqual(mm(0.3));
    expect(r.text.split("\n")[0]).toMatch(/^Zone 2 "left" \(N\) couldn't be filled and stays as it was: some outlines on F\.Cu/);
  });

  it("a route's refill proposes nothing for it and says so", () => {
    const from = db();
    for (const i of [0, 2]) topOf(from).zones![i]!.fills = old; // only pours that had copper are filled again
    const r = refillOps(from, [], resolveRules(from), (d) => d);
    expect(r.failed).toHaveLength(2);
    expect(r.ops.map((o) => (o as { command: { index: number } }).command.index)).toEqual([0]);
    expect(topOf(applyPlaceOps(from, r.ops, { by: "t", origin: "human", at: "" }).db).zones![1]!.fills).toEqual(old);
  });

  it("the design check says where it can't be sure; an ordinary board's check says nothing of the kind", () => {
    const from = db();
    topOf(from).shapes.push(...[a, b].map((points) => ({ layer: "F.SilkS", purpose: "drawing", geom: { type: "polygon", points, width: 0, filled: true } }) as (typeof from.cells)[number]["shapes"][number]));
    const rules = resolveRules(from);
    rules.rules.push({ ...rules.rules[0]!, id: "t", name: "silk width", constraint: "width", layers: ["F.SilkS"], min: 1000, severity: "warning" });
    expect(runDrc(from, rules).notChecked[0]).toMatch(/^for sure: .*F\.SilkS.*couldn't be joined/);
    expect(runDrc(board(), resolveRules(board())).notChecked.filter((n) => n.startsWith("for sure"))).toEqual([]);
  });
});
