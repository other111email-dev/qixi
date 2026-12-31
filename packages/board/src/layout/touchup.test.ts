import { describe, expect, it, vi } from "vitest";
import { applyCommands, applyPlaceOps, checkLayoutHeader, collectDrcItems, fillZones, type LayoutCommand, layoutFileVersion, layoutFromLines, layoutToLines, MOST_VIAS, opTargets, type PlaceOp, rebaseOps, resolveRules, routedNets, runDrc, stitchPlan, stitchRemoval, stitchSets, teardropCount, teardropPlan, teardropRemoval, type TouchupPlan, unrouteOps, zoneFill } from "./index.ts";
import { LAYOUT_SCHEMA_VERSION, type Layout, type LayoutZone, migrateLayout } from "./model.ts";
import { area, featureDistance, pointInPolys, signedArea } from "./poly.ts";
import { JLC_2LAYER } from "./tech.ts";

// Boards are filled and checked here: seconds on a machine busy with other work.
vi.setConfig({ testTimeout: 60_000 });

const mm = (v: number) => Math.round(v * 1e6);
const P = (x: number, y: number) => ({ x: mm(x), y: mm(y) });
const rect = (x0: number, y0: number, x1: number, y1: number) => [P(x0, y0), P(x1, y0), P(x1, y1), P(x0, y1)];
const prov = { by: "t", origin: "human" as const, at: "2026-12-31T00:00:00Z" };
const top = (db: Layout) => db.cells.find((c) => c.name === db.top)!;
const track = (id: string, net: string, pts: [number, number][], width = 0.25, layer = "F.Cu") => ({ id, layer, net, purpose: "track" as const, geom: { type: "path" as const, points: pts.map(([x, y]) => P(x, y)), width: mm(width), ends: "round" as const } });

/** 40 × 30 mm: R1 and R2 (0603) joined by a track on A, a via on A with a track on B.Cu to TP1; GND poured on both sides. */
function board(extra?: (db: Layout) => void): Layout {
  return extra ? make(extra) : (plain ??= make(() => {}));
}
let plain: Layout | undefined; // never changed in place, so filled once
function make(extra: (db: Layout) => void): Layout {
  const part = (name: string, cell: string, x: number, y: number, nets: string[]) => ({ name, cell, at: P(x, y), rotation: 0, mirror: false, mag: 1, pcb: { side: "top" as const, value: "", nets, labels: [], models: [], dnp: false, testPoint: false } });
  const pour = (layer: string): LayoutZone => ({ id: `z-${layer}`, net: "GND", layers: [layer], fills: [], outline: rect(0.5, 0.5, 39.5, 29.5), clearance: mm(0.3), minWidth: mm(0.25), name: `GND ${layer}` });
  const db: Layout = {
    layoutSchemaVersion: LAYOUT_SCHEMA_VERSION, technology: { ...JLC_2LAYER }, top: "board",
    cells: [
      { name: "R0603", instances: [], pads: [-0.8, 0.8].map((x, i) => ({ number: String(i + 1), kind: "smd" as const, shape: "rect" as const, at: P(x, 0), rotation: 0, size: { w: mm(0.8), h: mm(0.9) }, layers: ["F.Cu"] })), shapes: [{ layer: "F.CrtYd", purpose: "drawing", geom: { type: "polygon", points: rect(-1.5, -0.75, 1.5, 0.75), width: mm(0.05), filled: false } }] },
      { name: "TP", shapes: [], instances: [], pads: [{ number: "1", kind: "tht", shape: "circle", at: P(0, 0), rotation: 0, size: { w: mm(1.7), h: mm(1.7) }, drill: { w: mm(1), h: mm(1) }, layers: ["F.Cu", "B.Cu"] }] },
      {
        name: "board",
        shapes: [
          { id: "edge", layer: "Edge.Cuts", purpose: "outline", geom: { type: "polygon", points: rect(0, 0, 40, 30), width: mm(0.1), filled: false } },
          track("t1", "A", [[10.8, 10], [19.2, 10]]),
          track("t2", "A", [[14, 10], [14, 16]]),
          track("t3", "A", [[14, 16], [30, 16]], 0.25, "B.Cu"),
        ],
        instances: [part("R1", "R0603", 10, 10, ["GND", "A"]), part("R2", "R0603", 20, 10, ["A", "C"]), part("TP1", "TP", 30, 16, ["A"])],
        vias: [{ id: "v1", at: P(14, 16), net: "A", diameter: mm(0.8), drill: mm(0.4), from: "F.Cu", to: "B.Cu", tented: [] }],
        zones: [pour("F.Cu"), pour("B.Cu")],
      },
    ],
    source: { format: "zhinu", files: [] }, warnings: [],
  };
  extra(db);
  return fillZones(db, resolveRules(db)).db;
}
const run = (db: Layout, p: Pick<TouchupPlan, "ops">) => applyPlaceOps(db, p.ops.map((command) => ({ op: "command" as const, command })), prov);
const drops = (db: Layout) => (top(db).zones ?? []).filter((z) => z.teardrop);
const inside = (z: LayoutZone, x: number, y: number) => pointInPolys([z.outline!], P(x, y));
const at = (db: Layout, x: number, y: number, layer?: string) => drops(db).filter((z) => (!layer || z.layers[0] === layer) && inside(z, x, y));
/** Findings about copper that `after` has and `before` hadn't, with the pours filled again. */
const worse = (before: Layout, after: Layout) => {
  const rules = resolveRules(before), n = (db: Layout) => runDrc(fillZones(db, rules).db, rules).findings.filter((f) => f.severity === "error").map((f) => f.message);
  const had = checked.get(before) ?? checked.set(before, new Set(n(before))).get(before)!;
  return n(after).filter((m) => !had.has(m));
};
const checked = new WeakMap<Layout, Set<string>>();
const placed = (ops: LayoutCommand[]) => ops.flatMap((c) => (c.op === "add_vias" ? c.vias.map((v) => v.at) : []));

describe("teardrops (D0551, after KiCad's TEARDROP_MANAGER)", () => {
  it("one per track end on a pad or via, with KiCad's defaults, as a zone of the track's net above the pours", () => {
    const db = board(), plan = teardropPlan(db, resolveRules(db));
    expect(plan.text).toBe("5 teardrops (3 pads, 1 via).");
    const { db: out, inverse } = run(db, plan);
    const z = at(out, 10.8, 10)[0]!;
    expect(z).toMatchObject({ net: "A", layers: ["F.Cu"], teardrop: "padvia", connect: "full", islands: "never", minWidth: 25_400, filled: true, teardropShape: { lengthRatio: 0.5, widthRatio: 1, maxLength: mm(1), maxWidth: mm(2), widthFilter: 0.9, curved: false, twoTracks: true, padsInZones: false } });
    expect(z.priority).toBeGreaterThanOrEqual(30000);
    // Half the pad's smaller side (0.8 mm) from its edge at 11.2: the tip is at 11.6, as wide as the track.
    expect(z.outline!.slice(0, 2)).toEqual([{ x: 11_600_000, y: 10_125_000 }, { x: 11_600_000, y: 9_875_000 }]);
    expect(z.outline).toHaveLength(5);
    expect(area(zoneFill(z, "F.Cu"))).toBeCloseTo(Math.abs(signedArea(z.outline!)), -6);
    // On the via: one on each side of the board.
    expect(at(out, 14, 16).map((x) => x.layers[0]).sort()).toEqual(["B.Cu", "F.Cu"]);
    expect(worse(db, out)).toEqual([]);
    // One step back takes all of them off.
    expect(applyCommands(out, inverse, prov).db).toEqual(db);
  });

  it("KiCad's own outline for an oval pad (flat_hierarchy demo, U1 pad 5), to 20 µm", () => {
    const db = board((d) => {
      const t = top(d);
      d.cells.push({ name: "OV", shapes: [], instances: [], pads: [{ number: "1", kind: "tht", shape: "oval", at: P(0, 0), rotation: 0, size: { w: mm(2.4), h: mm(1.6) }, drill: { w: mm(0.8), h: mm(0.8) }, layers: ["F.Cu", "B.Cu"] }] });
      t.instances = [{ name: "U1", cell: "OV", at: P(20, 20), rotation: 0, mirror: false, mag: 1, pcb: { side: "top", value: "", nets: ["D"], labels: [], models: [], dnp: false, testPoint: false } }];
      t.shapes = [t.shapes[0]!, track("t", "D", [[20, 20], [30, 20]], 0.635)];
      t.vias = [];
    });
    const got = at(run(db, teardropPlan(db, resolveRules(db))).db, 20, 20)[0]!.outline!;
    // From the demo file, moved so the pad is at 20, 20.
    const kicad = [[21.985628, 20.3175], [21.985628, 19.6825], [20.557072, 19.215372], [20, 20], [20.557072, 20.784628]];
    for (const [x, y] of kicad) expect(Math.min(...got.map((p) => Math.hypot(p.x - mm(x!), p.y - mm(y!)))), `${x}, ${y}`).toBeLessThan(20_000);
  });

  it("one on a slanted track, its pad's centre on its side, stays through edits elsewhere", () => {
    // ecc83's: KiCad's corner is one µm past the centre, rounded.
    for (const [x, y] of [[23.1, 27.3], [28.7, 21.9], [12.3, 15.7], [25, 25], [13.7, 26.1]] as const) {
      const db = board((d) => {
        const t = top(d);
        t.shapes = [t.shapes[0]!, track("t", "D", [[20, 20], [x, y]], 0.3)];
        t.instances = [];
        t.zones = [];
        t.vias = [{ at: P(20, 20), from: "F.Cu", to: "B.Cu", diameter: mm(0.8), drill: mm(0.4), net: "D", tented: [] }];
      });
      const got = run(db, teardropPlan(db, resolveRules(db))).db;
      const next = applyPlaceOps(got, [{ op: "add_via", via: { at: P(35, 5), from: "F.Cu", to: "B.Cu", diameter: mm(0.8), drill: mm(0.4), net: "D", tented: [] } }], { by: "t", origin: "ai", at: "" }).db;
      expect(teardropCount(got)).toBe(1);
      expect(top(next).zones).toEqual(top(got).zones);
    }
  });

  it("takes only what is asked for: parts, pads, vias, nets, kinds of pad; other settings; says what is wrong", () => {
    const db = board(), rules = resolveRules(db);
    const n = (o: Parameters<typeof teardropPlan>[2]) => teardropPlan(db, rules, o).made;
    expect(n({ parts: ["R1"] })).toBe(1);
    expect(n({ pads: ["R2.1", "TP1.1"] })).toBe(2);
    expect(n({ vias: [0] })).toBe(2);
    expect(n({ tracks: ["t1"] })).toBe(2);
    expect(n({ nets: ["C"] })).toBe(0);
    expect(n({ padKinds: "tht", onVias: false })).toBe(1);
    expect(n({ padKinds: "none" })).toBe(2);
    expect(n({ roundOnly: true })).toBe(3);
    expect(n({ settings: { widthFilter: 0.3 } })).toBe(1); // 0.25 mm on 0.8 mm is over 0.3
    const curved = teardropPlan(db, rules, { pads: ["R1.2"], settings: { curved: true } }).ops[0]!;
    expect(curved.op === "add_zone" && curved.zone.outline!.length).toBeGreaterThan(8);
    expect(() => teardropPlan(db, rules, { parts: ["R9"] })).toThrow(/No part "R9"/);
    expect(() => teardropPlan(db, rules, { settings: { lengthRatio: 3 } })).toThrow(/length must be/);
    // Again on the same pad: in place of the old one.
    const once = run(db, teardropPlan(db, rules, {})).db, again = teardropPlan(once, rules, { parts: ["R1"], settings: { lengthRatio: 1 } });
    expect(again.text).toBe("1 teardrop (1 pad), in place of 1 old one.");
    expect(drops(run(once, again).db)).toHaveLength(5);
    // Off: some, or all.
    expect(drops(run(once, teardropRemoval(once, { vias: [0] })).db)).toHaveLength(3);
    expect(drops(run(once, teardropRemoval(once)).db)).toHaveLength(0);
  });

  it("keeps clear of other nets; a pad inside its own net's pour gets none unless asked", () => {
    const db = board((d) => {
      top(d).shapes.push(track("near", "C", [[11.35, 5], [11.35, 9.65], [13, 9.65], [13, 5]], 0.15), track("g", "GND", [[9.2, 10], [5, 10]]));
    });
    const rules = resolveRules(db);
    const out = run(db, teardropPlan(db, rules)).db;
    const z = at(out, 10.8, 10)[0]!, other = collectDrcItems(out).find((i) => i.obj === "near")!;
    expect(area(zoneFill(z, "F.Cu"))).toBeLessThan(Math.abs(signedArea(z.outline!)) * 0.99);
    expect(featureDistance({ rings: zoneFill(z, "F.Cu"), r: 0 }, other.feature).d).toBeGreaterThanOrEqual(rules.rules.find((r) => r.constraint === "clearance")!.min! - rules.maxError);
    expect(at(out, 9.2, 10)).toHaveLength(0);
    expect(teardropPlan(db, rules, { pads: ["R1.1"], settings: { padsInZones: true } }).made).toBe(1);
  });

  it("where a track gets wider, and over a short first piece of track", () => {
    const db = board((d) => {
      const t = top(d);
      t.shapes = [t.shapes[0]!, track("n", "A", [[20.0, 20], [10.8, 20]], 0.25), track("w", "A", [[20, 20], [30, 20]], 1), track("s", "A", [[10.8, 10], [11.5, 10]]), track("l", "A", [[11.5, 10], [11.5, 14]])];
    });
    const rules = resolveRules(db);
    const z = teardropPlan(db, rules, { trackEnds: true, tracks: ["n"] }).ops[0]!;
    expect(z.op === "add_zone" && z.zone).toMatchObject({ teardrop: "track_end", name: "$teardrop_track$" });
    expect(z.op === "add_zone" && inside(z.zone, 19.3, 20)).toBe(true);
    // Two tracks: the tip lies on the second; one only: at the end of the first.
    const tip = (twoTracks: boolean) => {
      const o = teardropPlan(db, rules, { pads: ["R1.2"], settings: { twoTracks } }).ops[0]!;
      return o.op === "add_zone" ? o.zone.outline![0]! : undefined;
    };
    expect(tip(true)!.y).toBe(mm(10.1));
    expect(tip(false)!.x).toBe(mm(11.5));
  });

  it("follow what they sit on, in the same step: moved, re-made, or gone with their track, pad or via", () => {
    const db0 = board(), db = run(db0, teardropPlan(db0, resolveRules(db0))).db;
    // R1 dragged: the track follows, and so does the teardrop; the others stay the same objects.
    const moved = applyPlaceOps(db, [{ op: "drag", names: ["R1"], by: { x: 0, y: mm(2) } }], prov);
    expect(moved.text.join(" ")).toContain("Teardrops: 1 made again.");
    expect(at(moved.db, 10.8, 12)).toHaveLength(1);
    expect(at(moved.db, 10.8, 10)).toHaveLength(0);
    expect(drops(moved.db)).toHaveLength(5);
    expect(applyCommands(moved.db, moved.inverse, prov).db).toEqual(db);
    // Turned away from its track: off.
    const away = applyPlaceOps(db, [{ op: "move", names: ["R1"], by: { x: 0, y: mm(5) } }], prov);
    expect(away.text.join(" ")).toContain("Teardrops: 1 taken off.");
    // A track gone: both its teardrops too.
    const cut = applyPlaceOps(db, [{ op: "remove_shape", id: "t1" }], prov);
    expect(drops(cut.db)).toHaveLength(3);
    // The via gone: its two too.
    expect(drops(applyPlaceOps(db, [{ op: "remove_via", index: 0 }], prov).db)).toHaveLength(3);
    // The via put elsewhere on its net: with teardrops again.
    const put = applyPlaceOps(db, [{ op: "remove_via", index: 0 }, { op: "add_via", via: { id: "v2", at: P(15, 16), net: "A", diameter: mm(0.8), drill: mm(0.4), from: "F.Cu", to: "B.Cu", tented: [] } }], prov).db;
    expect(at(put, 15, 16, "B.Cu")).toHaveLength(0); // the track only passes there
    // A new track on a pad that has teardrops gets one.
    const more = applyPlaceOps(db, [{ op: "add_shape", shape: track("t9", "A", [[30, 16], [30, 25]]) }], prov);
    expect(at(more.db, 30, 16)).toHaveLength(2);
    // The part gone.
    expect(at(applyPlaceOps(db, [{ op: "command", command: { op: "remove_instance", cell: "board", name: "TP1" } }], prov).db, 30, 16)).toHaveLength(0);
    // Copper of another net beside one: it is cut back, not left touching.
    const beside = applyPlaceOps(db, [{ op: "add_shape", shape: track("c", "C", [[11.35, 5], [11.35, 9.65]], 0.15) }], prov).db;
    const z = at(beside, 10.8, 10)[0]!;
    expect(featureDistance({ rings: zoneFill(z, "F.Cu"), r: 0 }, collectDrcItems(beside).find((i) => i.obj === "c")!.feature).d).toBeGreaterThan(mm(0.08));
    // An edit elsewhere leaves them alone.
    expect(applyPlaceOps(db, [{ op: "add_shape", shape: track("q", "C", [[2, 25], [5, 25]]) }], prov).text.join(" ")).not.toContain("Teardrops");
  });
});

describe("stitching vias (D0551)", () => {
  it("a grid over the net's pours, passing the board's rules, as one set", () => {
    const db = board(), rules = resolveRules(db), plan = stitchPlan(db, rules, {});
    expect(plan.net).toBe("GND");
    expect(plan.set).toBe("GND stitching 1");
    expect(plan.made).toBeGreaterThan(20);
    expect(plan.text).toMatch(/GND vias \(.*\) on a 5 mm grid, as the set "GND stitching 1"\. \d+ places left out: /);
    const { db: out, inverse } = run(db, plan);
    expect(top(out).vias!.at(-1)).toMatchObject({ net: "GND", from: "F.Cu", to: "B.Cu", details: { free: true }, stitch: "GND stitching 1" });
    expect(top(out).stitching).toEqual([{ set: "GND stitching 1", kind: "grid", pitch: mm(5) }]);
    expect(worse(db, out)).toEqual([]);
    expect(stitchSets(out)).toMatchObject([{ set: "GND stitching 1", net: "GND", vias: { length: plan.made } }]);
    expect(applyCommands(out, inverse, prov).db).toEqual(db);
    // Every via in GND copper on both layers.
    const f = fillZones(out, rules).db;
    for (const v of top(out).vias!.slice(1)) for (const z of top(f).zones!) expect(pointInPolys(zoneFill(z, z.layers[0]!), v.at)).toBe(true);
  });

  it("leaves out what the rules forbid: keep-outs, courtyards (unless asked), other copper; only inside an area", () => {
    const keepout: LayoutZone = { net: null, layers: ["F.Cu", "B.Cu"], fills: [], outline: rect(1, 18, 20, 29), keepout: { tracks: false, vias: true, pads: false, pour: false, footprints: false } };
    const db = board((d) => void top(d).zones!.push(keepout)), rules = resolveRules(db);
    const vias = (o: Parameters<typeof stitchPlan>[2]) => placed(stitchPlan(db, rules, o).ops);
    const all = vias({ pitch: mm(1.5) });
    expect(all.length).toBeGreaterThan(100);
    expect(all.some((p) => p.x < mm(20) && p.y > mm(18))).toBe(false);
    const inR = (l: typeof all) => l.filter((p) => pointInPolys([rect(8.5, 9.25, 11.5, 10.75)], p)).length;
    expect(inR(vias({ pitch: mm(0.8), area: rect(7, 8, 13, 12) }))).toBe(0);
    const some = vias({ pitch: mm(3), area: rect(25, 2, 38, 10) });
    expect(some.length).toBeGreaterThan(3);
    expect(some.every((p) => p.x >= mm(25) && p.y <= mm(10))).toBe(true);
    const st = vias({ pitch: mm(3), stagger: true, area: rect(22, 2, 38, 13) });
    expect(new Set(st.map((p) => ((p.x % mm(3)) + mm(3)) % mm(3))).size).toBe(2);
    expect(worse(db, run(db, stitchPlan(db, rules, { pitch: mm(1.5), underParts: true })).db)).toEqual([]);
  });

  it("a fence beside a track, on both sides, and a row along a pour's edge", () => {
    const db = board(), rules = resolveRules(db);
    const f = stitchPlan(db, rules, { kind: "track", tracks: ["t3"], pitch: mm(1.5) });
    expect(f.set).toBe("GND fence 1");
    const at = placed(f.ops);
    const mid = at.filter((p) => p.x > mm(17) && p.x < mm(27));
    expect(mid.filter((p) => p.y < mm(16)).length).toBeGreaterThan(5);
    expect(mid.filter((p) => p.y > mm(16)).length).toBeGreaterThan(5);
    const xs = mid.filter((p) => p.y > mm(16)).map((p) => p.x).sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i++) expect(xs[i]! - xs[i - 1]!).toBeLessThanOrEqual(mm(1.5) + 2);
    expect(worse(db, run(db, f).db)).toEqual([]);
    const e = stitchPlan(db, rules, { kind: "edge", zones: [0], pitch: mm(3) });
    const ring = placed(e.ops);
    expect(ring.length).toBeGreaterThan(30);
    expect(ring.every((p) => Math.min(p.x, p.y, mm(40) - p.x, mm(30) - p.y) < mm(2))).toBe(true);
    expect(worse(db, run(db, e).db)).toEqual([]);
  });

  it("a set is made again as it was, or taken off, as one", () => {
    const db = board(), rules = resolveRules(db);
    const one = run(db, stitchPlan(db, rules, { pitch: mm(4), diameter: mm(0.8), drill: mm(0.4) })).db;
    const two = run(one, stitchPlan(one, rules, { kind: "track", tracks: ["t3"] })).db;
    expect(stitchSets(two).map((s) => s.set)).toEqual(["GND stitching 1", "GND fence 1"]);
    // A track more, across the grid: made again, the vias there make room.
    const crossed = applyPlaceOps(two, [{ op: "add_shape", shape: track("x", "C", [[2, 5], [38, 5]]) }], prov).db;
    const again = stitchPlan(crossed, rules, { set: "GND stitching 1" });
    const out = run(crossed, again).db;
    expect(stitchSets(out).find((s) => s.set === "GND stitching 1")).toMatchObject({ pitch: mm(4), diameter: mm(0.8), drill: mm(0.4) });
    expect(worse(applyPlaceOps(crossed, stitchRemoval(crossed).ops.map((command) => ({ op: "command", command })), prov).db, out)).toEqual([]);
    const off = stitchRemoval(out, { sets: ["GND fence 1"] });
    expect(stitchSets(run(out, off).db).map((s) => s.set)).toEqual(["GND stitching 1"]);
    expect(top(run(out, stitchRemoval(out)).db).vias).toHaveLength(1);
    expect(() => stitchRemoval(out, { sets: ["x"] })).toThrow(/there are "GND/);
  });

  it("two sets planned on the same board and kept one after the other put no via on top of another", () => {
    const db = board(), rules = resolveRules(db), coarse = stitchPlan(db, rules, { pitch: mm(4) }), fine = stitchPlan(db, rules, { pitch: mm(2) });
    const out = run(run(db, coarse).db, fine).db, vias = top(out).vias!;
    expect(stitchSets(out).map((s) => s.set)).toEqual(["GND stitching 1", "GND stitching 2"]);
    for (const [i, v] of vias.entries()) for (const o of vias.slice(i + 1)) expect(Math.hypot(v.at.x - o.at.x, v.at.y - o.at.y)).toBeGreaterThanOrEqual((v.diameter + o.diameter) / 2);
    expect(top(run(run(db, coarse).db, coarse).db).vias).toEqual(top(run(db, coarse).db).vias);
  });

  it("says why it can't: one layer only, two nets, too close, too small a via", () => {
    const db = board(), rules = resolveRules(db);
    expect(() => stitchPlan(db, rules, { net: "A" })).toThrow(/A has no pour/);
    const one = board((d) => void top(d).zones!.pop());
    expect(() => stitchPlan(one, resolveRules(one), {})).toThrow(/No net has pours on two copper layers/);
    expect(() => stitchPlan(one, resolveRules(one), { net: "GND" })).toThrow(/one copper layer only/);
    expect(() => stitchPlan(db, rules, { pitch: mm(0.3) })).toThrow(/would touch/);
    expect(() => stitchPlan(db, rules, { diameter: mm(0.2), drill: mm(0.1) })).toThrow(/under the board's least/);
    expect(() => stitchPlan(db, rules, { kind: "track" })).toThrow(/needs the tracks/);
  });

  it("more than fits one go is refused in words, rows counted before they are made", () => {
    const big = board((d) => {
      top(d).shapes = top(d).shapes.filter((s) => s.id === "edge").map((s) => ({ ...s, geom: { type: "polygon", points: rect(0, 0, 400, 300), width: mm(0.1), filled: false } }));
      Object.assign(top(d), { instances: [], vias: [] });
      for (const z of top(d).zones!) z.outline = rect(0.5, 0.5, 399.5, 299.5);
    });
    const rules = resolveRules(big);
    expect(() => stitchPlan(big, rules, { pitch: mm(4), filled: true })).toThrow(new RegExp(`more than ${MOST_VIAS} vias, the most in one go: .* area by area`));
    expect(() => stitchPlan(big, rules, { pitch: mm(1), filled: true })).toThrow(/places over that area: more than 40000/);
    const long = { ...big, cells: big.cells.map((c) => (c.name === "board" ? { ...c, shapes: [...c.shapes, ...Array.from({ length: 140 }, (_, k) => track(`l${k}`, "A", [[5, 5 + k * 2], [395, 5 + k * 2]]))] } : c)) };
    expect(() => stitchPlan(long, rules, { kind: "track", alongNets: ["A"], pitch: mm(1), filled: true })).toThrow(/is \d{6} places: more than 40000. Use a larger pitch, or fewer tracks/);
  });

  it("putting on, taking off and proposing many costs no more per via than a few", () => {
    const db = board(), add = (n: number): LayoutCommand => ({ op: "add_vias", cell: "board", set: { set: "S", kind: "grid", pitch: mm(1) }, vias: Array.from({ length: n }, (_, k) => ({ at: { x: k * 1000, y: 0 }, net: "GND", diameter: mm(0.6), drill: mm(0.3), from: "F.Cu", to: "B.Cu", tented: [], stitch: "S" })) });
    const time = (n: number) => {
      let least = Infinity;
      for (let k = 0; k < 3; k++) {
        const t0 = Date.now(), r = run(db, { ops: [add(n)] }), off = [{ op: "command" as const, command: stitchRemoval(r.db).ops[0]! }];
        const back = applyPlaceOps(r.db, rebaseOps(r.db, off, opTargets(r.db, off)).ops, prov).db;
        expect(applyCommands(r.db, r.inverse, prov).db).toEqual(db);
        expect(top(back)).toEqual(top(db));
        least = Math.min(least, Date.now() - t0);
      }
      return least;
    };
    time(500);
    // 16 times as many: 16 times as long, not 256.
    expect(time(16_000)).toBeLessThan(Math.max(5, time(1000)) * 60);
  });

  it("a set's record is there once, comes back with undo, and goes with its last via", () => {
    const db = board(), plan = stitchPlan(db, resolveRules(db), { area: rect(22, 2, 38, 13), pitch: mm(4) }), one = run(db, plan);
    expect(top(one.db).stitching).toHaveLength(1);
    const via = JSON.stringify(top(one.db).vias!.at(-1));
    expect(via).not.toContain("area");
    const off = run(one.db, stitchRemoval(one.db));
    expect(top(off.db).stitching).toBeUndefined();
    expect(applyCommands(off.db, off.inverse, prov).db).toEqual(one.db);
    // One moved by hand since a removal was proposed is still of the set.
    const named = { ...one.db, cells: one.db.cells.map((c) => (c.name === "board" ? { ...c, vias: c.vias!.map((v, k) => ({ ...v, id: `n${k}` })) } : c)) };
    const ops: PlaceOp[] = stitchRemoval(named).ops.map((command) => ({ op: "command", command })), targets = opTargets(named, ops);
    const moved = { ...named, cells: named.cells.map((c) => (c.name === "board" ? { ...c, vias: c.vias!.map((v, k) => (k === 3 ? { ...v, at: P(1, 1) } : v)).reverse() } : c)) };
    const again = rebaseOps(moved, ops, targets);
    expect(again.missing).toBe(0);
    expect(top(applyPlaceOps(moved, again.ops, prov).db).vias!.map((v) => v.id)).toEqual(["n0"]);
    // Another set that took the name meanwhile (two proposals for one net) goes on under the next free one; the same set again adds nothing.
    const list = top(one.db).vias!, other: PlaceOp = { op: "command", command: { op: "add_vias", cell: "board", vias: [{ ...list[0]!, id: "x", at: P(1, 1), stitch: plan.set! }], set: { set: plan.set!, kind: "grid", pitch: 1 } } };
    const both = applyPlaceOps(one.db, [other], prov);
    expect(top(both.db).stitching!.map((q) => q.set)).toEqual([plan.set, plan.set!.replace(/\d+$/, "2")]);
    expect(top(both.db).vias!.at(-1)!.stitch).toBe(plan.set!.replace(/\d+$/, "2"));
    expect(top(applyCommands(both.db, both.inverse, prov).db)).toEqual(top(one.db));
    const twice = applyPlaceOps(one.db, plan.ops.map((command) => ({ op: "command" as const, command })), prov);
    expect(top(twice.db).vias).toHaveLength(list.length);
    expect(applyCommands(twice.db, twice.inverse, prov).db).toEqual(one.db);
  });

  it("a pour without a net stands in the way: nothing would fill it again", () => {
    const db = board((d) => void top(d).zones!.push({ id: "bare", net: null, layers: ["B.Cu"], fills: [], outline: rect(22, 2, 38, 13), clearance: mm(0.3), priority: 1 })), rules = resolveRules(db);
    expect(zoneFill(top(db).zones![2]!, "B.Cu").length).toBeGreaterThan(0);
    const plan = stitchPlan(db, rules, { pitch: mm(2) }), at = placed(plan.ops);
    expect(at.length).toBeGreaterThan(50);
    expect(at.filter((p) => pointInPolys([rect(22, 2, 38, 13)], p))).toEqual([]);
    expect(worse(db, run(db, plan).db)).toEqual([]);
  });
});

describe("touch-ups among the other edits (D0551)", () => {
  it("a proposal's zone ops find their zone after teardrops moved the list; stitching is no route", () => {
    const db = board(), rules = resolveRules(db);
    const withDrops = run(db, teardropPlan(db, rules)).db;
    const zones = top(withDrops).zones!;
    // The pours last in the list.
    const mixed: Layout = { ...withDrops, cells: withDrops.cells.map((c) => (c.name === "board" ? { ...c, zones: [...zones.filter((z) => z.teardrop), ...zones.filter((z) => !z.teardrop)] } : c)) };
    const ops: PlaceOp[] = [{ op: "set_zone", index: 5, settings: { clearance: mm(0.4) } }];
    const targets = opTargets(mixed, ops);
    expect(targets).toEqual(["id:z-F.Cu"]);
    const fewer = applyPlaceOps(mixed, [{ op: "remove_shape", id: "t1" }], prov).db;
    expect(rebaseOps(fewer, ops, targets).ops).toEqual([{ ...ops[0], index: 3 }]);
    const st = stitchPlan(db, rules, {}), stitched = run(db, st).db;
    expect(routedNets(st.ops.flatMap((c): PlaceOp[] => (c.op === "add_vias" ? c.vias.map((via) => ({ op: "add_via", via })) : [])))).toEqual([]);
    expect(unrouteOps(stitched, ["GND"])).toEqual([]);
  });

  it("the file format reads one from before (v10)", () => {
    const db = board();
    expect(migrateLayout({ ...JSON.parse(JSON.stringify(db)), layoutSchemaVersion: 10 })).toEqual(db);
    const all = run(run(db, teardropPlan(db, resolveRules(db))).db, stitchPlan(db, resolveRules(db), {})).db;
    expect(migrateLayout(JSON.parse(JSON.stringify(all)))).toEqual(all);
  });

  it("a layout is written as v10, which an older Zhinü opens, until it has teardrops or stitching vias", () => {
    const db = board(), rules = resolveRules(db);
    const version = (l: Layout) => (layoutToLines(l).header as { schemaVersion: number }).schemaVersion;
    expect(version(db)).toBe(10);
    const drops = run(db, teardropPlan(db, rules)).db, stitched = run(db, stitchPlan(db, rules, {})).db;
    expect([version(drops), version(stitched)]).toEqual([11, 11]);
    // Taken off again, it is v10 once more.
    expect([version(run(drops, teardropRemoval(drops)).db), version(run(stitched, stitchRemoval(stitched)).db)]).toEqual([10, 10]);
    // KiCad's own teardrops were read before v11 too.
    expect(layoutFileVersion([{ ...top(drops), zones: top(drops).zones!.map(({ teardropShape: _s, ...z }) => z) }])).toBe(10);
    // In a cell placed on the board (D0541) they count as well.
    expect(layoutFileVersion([top(db), { ...top(stitched), name: "inner" }])).toBe(11);
    // Both read back whole.
    for (const l of [db, stitched]) {
      const { header, objects, technology, subcells, fills } = layoutToLines(l);
      const back = layoutFromLines(JSON.parse(JSON.stringify(header)), JSON.parse(JSON.stringify(objects)), { technology, cells: subcells, fills });
      expect(top(back).stitching).toEqual(top(l).stitching);
      expect(top(back).vias!.map((v) => v.stitch)).toEqual(top(l).vias!.map((v) => v.stitch));
      expect(back.layoutSchemaVersion).toBe(LAYOUT_SCHEMA_VERSION);
    }
    expect(() => checkLayoutHeader({ kind: "layout", schemaVersion: 12, unit: "nm" })).toThrow(/8 to 11/);
  });
});
