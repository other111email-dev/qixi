import { describe, expect, it } from "vitest";
import { applyPlaceOps } from "./placement.ts";
import { runDrc } from "./drc.ts";
import { LAYOUT_SCHEMA_VERSION, type Layout, topCell } from "./model.ts";
import { autoroute, netRouteRules, planRoute, routeItems, unroutedNets, unrouteOps } from "./route.ts";
import { resolveRules } from "./rules.ts";
import { GF180MCU, JLC_2LAYER } from "./tech.ts";

const mm = (v: number) => Math.round(v * 1e6);
const P = (x: number, y: number) => ({ x: mm(x), y: mm(y) });
const prov = { by: "test", origin: "human" as const, at: "2026-11-26T00:00:00Z" };
const CHECKS = ["clearance", "track_width", "copper_edge_clearance", "hole_clearance", "hole_to_hole", "unconnected_items", "via_diameter", "annular_width"] as const;

/** Two 0603s far apart with crossing nets (A: R1.1–R2.2, B: R1.2–R2.1) and a wall of net W between them on F.Cu (a track alone: room to go round above and below). */
function board(opts: { wall?: boolean; crossing?: boolean } = {}): Layout {
  const pad = (n: string, x: number) => ({ number: n, kind: "smd" as const, shape: "rect" as const, at: P(x, 0), rotation: 0, size: { w: mm(0.8), h: mm(0.9) }, layers: ["F.Cu"], otherLayers: ["F.Mask"] });
  const inst = (name: string, x: number, y: number, nets: (string | null)[]) => ({ name, cell: "R0603", at: P(x, y), rotation: 0, mirror: false, mag: 1, pcb: { side: "top" as const, value: "", nets, labels: [], models: [], dnp: false, testPoint: false } });
  return {
    layoutSchemaVersion: LAYOUT_SCHEMA_VERSION,
    technology: { ...JLC_2LAYER, rules: [] },
    top: "board",
    cells: [
      { name: "R0603", shapes: [], instances: [], pads: [pad("1", -0.8), pad("2", 0.8)] },
      {
        name: "board",
        shapes: [
          { id: "edge", layer: "Edge.Cuts", purpose: "outline", geom: { type: "polygon", points: [P(0, 0), P(40, 0), P(40, 24), P(0, 24)], width: mm(0.1), filled: false } },
          ...(opts.wall ? [{ id: "wall", layer: "F.Cu", net: "W", purpose: "track" as const, geom: { type: "path" as const, points: [P(20, 3), P(20, 21)], width: mm(0.5), ends: "round" as const } }] : []),
        ],
        instances: [inst("R1", 6, 12, opts.crossing ? ["A", "B"] : ["A", "B"]), inst("R2", 34, 12, opts.crossing ? ["B", "A"] : ["A", "B"])],
        vias: [],
      },
    ],
    source: { format: "zhinu", files: [] },
    warnings: [],
  };
}

const drcErrors = (db: Layout) => {
  const r = runDrc(db, resolveRules(db), { checks: [...CHECKS] });
  return r.findings.filter((f) => f.severity === "error").map((f) => `${f.check}: ${f.message}`);
};

describe("routing (D0281–D0283)", () => {
  it("takes width and clearance from the rules, with their source", () => {
    const db = board();
    const r = netRouteRules(resolveRules(db), "A");
    expect(r.width).toBeGreaterThan(0);
    expect(r.clearance).toBeGreaterThan(0);
    expect(r.text).toMatch(/width .* mm.*clearance .* mm/);
  });

  it("autoroutes two nets whose pads swap sides: every connection, no DRC errors", async () => {
    const db = board({ crossing: true });
    const rs = resolveRules(db);
    expect([...unroutedNets(routeItems(db)).keys()].sort()).toEqual(["A", "B"]);
    const r = await autoroute(db, rs);
    expect(r.unrouted, r.text).toBe(0);
    expect(r.failed).toEqual([]);
    const after = applyPlaceOps(db, r.ops, prov).db;
    expect(unroutedNets(routeItems(after)).size).toBe(0);
    expect(drcErrors(after)).toEqual([]);
  });

  it("goes round another net's copper (the wall) and keeps its clearance", async () => {
    const db = board({ wall: true });
    const r = await autoroute(db, resolveRules(db), { layers: ["F.Cu"] });
    expect(r.unrouted, r.text).toBe(0);
    const after = applyPlaceOps(db, r.ops, prov).db;
    expect(drcErrors(after)).toEqual([]);
  });

  it("says what it couldn't route, and why", async () => {
    const db = board({ wall: true });
    // A wall edge to edge on F.Cu: no way round on one layer.
    topCell(db).shapes.find((s) => s.id === "wall")!.geom = { type: "path", points: [P(20, 0.2), P(20, 23.8)], width: mm(0.5), ends: "round" };
    const r = await autoroute(db, resolveRules(db), { layers: ["F.Cu"], rounds: 2 });
    expect(r.unrouted).toBe(2);
    expect(r.text).toMatch(/no way through/);
  });

  it("stops when asked (the job's Stop) and says so", async () => {
    const db = board({ crossing: true });
    const r = await autoroute(db, resolveRules(db), { shouldStop: () => true });
    expect(r.stopped).toBe(true);
    expect(r.ops).toEqual([]);
    expect(r.text).toMatch(/stopped/);
  });

  it("plans an interactive walkaround on one layer from a pad to the other pad of its net", () => {
    const db = board({ wall: true });
    const rs = resolveRules(db);
    const p = planRoute(db, rs, { net: "B", layer: "F.Cu", from: P(6.8, 12), to: P(34.8, 12) });
    expect(p.reached).toBe(true);
    expect(p.joined).toBe(true);
    expect(p.points[0]).toEqual(P(6.8, 12));
    // Round the wall, not through it.
    expect(p.points.some((q) => q.y < mm(3) || q.y > mm(21))).toBe(true);
    const after = applyPlaceOps(db, [{ op: "add_shape", shape: { layer: "F.Cu", net: "B", purpose: "track", geom: { type: "path", points: p.points, width: p.width, ends: "round" } } }], prov).db;
    expect(drcErrors(after).filter((e) => !e.includes("unconnected"))).toEqual([]);
  });

  it("stops short of the cursor when the cursor is inside another net's clearance", () => {
    const db = board({ wall: true });
    const p = planRoute(db, resolveRules(db), { net: "B", layer: "F.Cu", from: P(6.8, 12), to: P(20, 12) });
    expect(p.reached).toBe(false);
    expect(Math.abs(p.points.at(-1)!.x - mm(20))).toBeGreaterThan(mm(0.5));
    expect(p.text).toMatch(/can't get closer/);
  });

  it("unroutes: takes tracks and vias off nets (imported tracks have no ids)", async () => {
    const db = board({ crossing: true });
    const r = await autoroute(db, resolveRules(db));
    const routed = applyPlaceOps(db, r.ops, prov).db;
    // As an importer would: no ids on tracks.
    for (const s of topCell(routed).shapes) if (s.purpose === "track") delete s.id;
    const back = applyPlaceOps(routed, unrouteOps(routed), prov).db;
    expect(topCell(back).shapes.filter((s) => s.purpose === "track")).toEqual([]);
    expect(topCell(back).vias).toEqual([]);
  });

  it("works on an IC cell's metal (walkaround on Metal1 with the PDK's width and spacing)", () => {
    const db: Layout = {
      layoutSchemaVersion: LAYOUT_SCHEMA_VERSION, technology: GF180MCU, top: "top", source: { format: "zhinu", files: [] }, warnings: [],
      cells: [{ name: "top", instances: [], shapes: [
        { id: "a", layer: "Metal1", net: "n1", purpose: "drawing", geom: { type: "polygon", points: [{ x: 0, y: 0 }, { x: 2000, y: 0 }, { x: 2000, y: 2000 }, { x: 0, y: 2000 }], width: 0, filled: true } },
        { id: "b", layer: "Metal1", net: "n1", purpose: "drawing", geom: { type: "polygon", points: [{ x: 20000, y: 0 }, { x: 22000, y: 0 }, { x: 22000, y: 2000 }, { x: 20000, y: 2000 }], width: 0, filled: true } },
        { id: "w", layer: "Metal1", net: "n2", purpose: "drawing", geom: { type: "polygon", points: [{ x: 10000, y: -6000 }, { x: 11000, y: -6000 }, { x: 11000, y: 5000 }, { x: 10000, y: 5000 }], width: 0, filled: true } },
        { id: "o", layer: GF180MCU.layers.find((l) => l.role === "outline")?.id ?? "Metal1", purpose: "outline", geom: { type: "polygon", points: [{ x: -5000, y: -10000 }, { x: 27000, y: -10000 }, { x: 27000, y: 12000 }, { x: -5000, y: 12000 }], width: 0, filled: false } },
      ] }],
    };
    const rs = resolveRules(db);
    const r = netRouteRules(rs, "n1", "Metal1");
    expect(r.width).toBeGreaterThanOrEqual(230); // GF180 Metal1 minimum width 0.23 µm
    const p = planRoute(db, rs, { net: "n1", layer: "Metal1", from: { x: 1000, y: 1000 }, to: { x: 21000, y: 1000 } });
    expect(p.joined).toBe(true);
    expect(p.points.some((q) => q.y > 5000)).toBe(true);
  });
});
