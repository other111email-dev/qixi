/**
 * 4- and 6-layer boards (batch 14 item 18, D0321–D0323): technologies with their stackups, changing a board's
 * technology, planes. Through the command API (applyPlaceOps / applyLayoutCommand), as the session does.
 */
import { describe, expect, it } from "vitest";
import { applyLayoutCommand, layerContents } from "./commands.ts";
import { LAYOUT_SCHEMA_VERSION, type Layout, topCell } from "./model.ts";
import { applyCommands, applyPlaceOps } from "./placement.ts";
import { copperPieces, collectDrcItems, runDrc } from "./drc.ts";
import { fillZones } from "./pour.ts";
import { pointInPolys } from "./poly.ts";
import { resolveRules } from "./rules.ts";
import { isPlane, planeFanout, planeLayers, planeNets } from "./planes.ts";
import { autoroute, netRouteRules } from "./route.ts";
import { opampBoard, opampPlane } from "./multilayer-fixtures.ts";
import { JLC_2LAYER, JLC_4LAYER, JLC_6LAYER, PCB_BY_LAYERS, stackupSettings, techCopperLayers, TECHNOLOGIES } from "./tech.ts";

const mm = (v: number) => Math.round(v * 1e6);
const P = (x: number, y: number) => ({ x: mm(x), y: mm(y) });
const prov = { by: "test", origin: "human" as const, at: "2026-11-27T00:00:00Z" };

/** A 30 × 20 mm board: an 0603 (R1, SMD) and a 2-pin header (J1, through-hole). */
export function smallBoard(tech = JLC_2LAYER): Layout {
  const cu = techCopperLayers(tech);
  const smd = (n: string, x: number) => ({ number: n, kind: "smd" as const, shape: "rect" as const, at: P(x, 0), rotation: 0, size: { w: mm(0.8), h: mm(0.9) }, layers: ["F.Cu"], otherLayers: ["F.Mask"] });
  const tht = (n: string, y: number) => ({ number: n, kind: "tht" as const, shape: "circle" as const, at: P(0, y), rotation: 0, size: { w: mm(1.7), h: mm(1.7) }, drill: { w: mm(1), h: mm(1) }, layers: [...cu], otherLayers: ["*.Mask"] });
  const inst = (name: string, cell: string, x: number, y: number, nets: (string | null)[]) => ({ name, cell, at: P(x, y), rotation: 0, mirror: false, mag: 1, pcb: { side: "top" as const, value: "", nets, labels: [], models: [], dnp: false, testPoint: false } });
  return {
    layoutSchemaVersion: LAYOUT_SCHEMA_VERSION,
    technology: tech,
    top: "board",
    cells: [
      { name: "R0603", shapes: [], instances: [], pads: [smd("1", -0.8), smd("2", 0.8)] },
      { name: "HDR2", shapes: [], instances: [], pads: [tht("1", 0), tht("2", 2.54)] },
      {
        name: "board",
        shapes: [{ id: "edge", layer: "Edge.Cuts", purpose: "outline", geom: { type: "polygon", points: [P(0, 0), P(30, 0), P(30, 20), P(0, 20)], width: mm(0.1), filled: false } }],
        instances: [inst("R1", "R0603", 20, 10, ["SIG", "GND"]), inst("J1", "HDR2", 5, 8, ["SIG", "GND"])],
        vias: [],
        zones: [],
      },
    ],
    source: { format: "zhinu", files: [] },
    warnings: [],
  };
}

const setTech = (db: Layout, t = JLC_4LAYER) => applyPlaceOps(db, [{ op: "command", command: { op: "set_technology", technology: t } }], prov);

describe("multilayer technologies (D0321)", () => {
  it("JLC 4- and 6-layer boards: KiCad's inner layer names in order, JLC's stackups adding up to 1.6 mm", () => {
    expect(techCopperLayers(JLC_4LAYER)).toEqual(["F.Cu", "In1.Cu", "In2.Cu", "B.Cu"]);
    expect(techCopperLayers(JLC_6LAYER)).toEqual(["F.Cu", "In1.Cu", "In2.Cu", "In3.Cu", "In4.Cu", "B.Cu"]);
    for (const t of [JLC_4LAYER, JLC_6LAYER]) {
      const cu = techCopperLayers(t);
      // A dielectric between each pair of neighbouring copper layers, and the layers' array order is the physical one.
      expect(t.stackup!.dielectrics.map((d) => [d.above, d.below])).toEqual(cu.slice(1).map((l, i) => [cu[i]!, l]));
      expect(t.layers.filter((l) => l.role === "conductor").map((l) => l.id)).toEqual(cu);
      const total = t.stackup!.dielectrics.reduce((s, d) => s + d.thickness, 0) + t.layers.filter((l) => l.role === "conductor" || l.role === "mask").reduce((s, l) => s + (l.thickness ?? 0), 0);
      expect(Math.abs(total - mm(1.6)), `${t.id}: ${total / 1e6} mm`).toBeLessThan(mm(0.1)); // JLC: 1.6 mm ± 10 %
    }
    expect(JLC_4LAYER.stackup!.name).toBe("JLC04161H-7628");
    expect(JLC_4LAYER.rules.find((r) => r.id === "track-width")!.min).toBe(mm(0.09));
    expect(JLC_4LAYER.rules.find((r) => r.id === "annular-ring")!.min).toBe(mm(0.15));
    expect(TECHNOLOGIES.map((t) => t.id)).toContain("jlc-4layer-1.6mm");
    expect(PCB_BY_LAYERS[4]).toBe(JLC_4LAYER);
  });

  it("says what the stackup means for the layout rules: layer count, inner copper, dielectric to the plane", () => {
    expect(stackupSettings(JLC_2LAYER)).toEqual({ layers: 2, dielectric: 1.51 });
    expect(stackupSettings(JLC_4LAYER)).toEqual({ layers: 4, innerCopperOz: 0.5, dielectric: 0.2104, er: 4.4 });
    expect(stackupSettings(JLC_6LAYER)).toMatchObject({ layers: 6, dielectric: 0.0994, er: 4.1 });
  });
});

describe("changing a board's technology (D0322)", () => {
  it("2 → 4: adds In1.Cu and In2.Cu empty, F.Cu / B.Cu stay, through-hole pads reach the inner layers; undo gives the board back", () => {
    const db = smallBoard();
    const r = setTech(db);
    expect(r.text.join(" ")).toMatch(/2 → 4 copper layers; added In1\.Cu, In2\.Cu, empty/);
    expect(r.db.technology.id).toBe("jlc-4layer-1.6mm");
    expect(r.db.cells.find((c) => c.name === "HDR2")!.pads![0]!.layers).toEqual(["F.Cu", "In1.Cu", "In2.Cu", "B.Cu"]);
    expect(r.db.cells.find((c) => c.name === "R0603")!.pads![0]!.layers).toEqual(["F.Cu"]);
    expect(topCell(r.db).instances).toEqual(topCell(db).instances);
    expect(applyCommands(r.db, r.inverse, prov).db).toEqual(db);
  });

  it("going down is refused while an inner layer has copper, saying what's there; allowed once it's gone", () => {
    const four = setTech(smallBoard()).db;
    const zone = { net: "GND", layers: ["In1.Cu"], fills: [], outline: [P(0, 0), P(30, 0), P(30, 20), P(0, 20)], plane: true };
    const withPlane = applyPlaceOps(four, [{ op: "add_zone", zone }, { op: "add_shape", shape: { layer: "In2.Cu", net: "SIG", purpose: "track", geom: { type: "path", points: [P(1, 1), P(5, 1)], width: mm(0.2), ends: "round" } } }], prov).db;
    expect(layerContents(withPlane, ["In1.Cu", "In2.Cu"])).toEqual(new Map([["In1.Cu", ["1 zone (GND)"]], ["In2.Cu", ["1 track"]]]));
    expect(() => setTech(withPlane, JLC_2LAYER)).toThrow(/has no In1\.Cu, In2\.Cu, and there is copper on them: In1\.Cu: 1 zone \(GND\); In2\.Cu: 1 track/);
    const back = setTech(four, JLC_2LAYER).db;
    expect(back.technology.id).toBe("jlc-2layer-1.6mm");
    expect(back.cells.find((c) => c.name === "HDR2")!.pads![0]!.layers).toEqual(["F.Cu", "B.Cu"]);
  });

  it("an inner layer drawn on before the change is refused; after, accepted", () => {
    const db = smallBoard();
    const track = { layer: "In1.Cu", net: "SIG", purpose: "track" as const, geom: { type: "path" as const, points: [P(1, 1), P(5, 1)], width: mm(0.2), ends: "round" as const } };
    expect(() => applyPlaceOps(db, [{ op: "add_shape", shape: track }], prov)).toThrow(/Layer "In1.Cu" isn't in the technology jlc-2layer/);
    expect(applyPlaceOps(setTech(db).db, [{ op: "add_shape", shape: track }], prov).shapeIds).toHaveLength(1);
  });

  it("won't put a board on a chip process", () => {
    expect(() => applyLayoutCommand(smallBoard(), { op: "set_technology", technology: TECHNOLOGIES.find((t) => t.kind === "ic")! }, prov)).toThrow(/pcb layout can't take the ic technology/);
  });
});

const PLANE = (net: string, layer: string) => ({ net, layers: [layer], fills: [], outline: [P(0, 0), P(30, 0), P(30, 20), P(0, 20)], plane: true, clearance: mm(0.3) });
const via = (x: number, y: number, net: string) => ({ at: P(x, y), net, diameter: mm(0.6), drill: mm(0.3), from: "F.Cu", to: "B.Cu", tented: [] });

describe("planes (D0323)", () => {
  it("the pour filler fills an inner plane round other nets' vias and holes with clearance, through-hole pads of its net by thermal spokes, its own vias solid", () => {
    let db = setTech(smallBoard()).db;
    db = applyPlaceOps(db, [{ op: "add_zone", zone: PLANE("GND", "In1.Cu") }, { op: "add_via", via: via(15, 10, "SIG") }, { op: "add_via", via: via(22, 14, "GND") }], prov).db;
    const r = fillZones(db, resolveRules(db));
    const z = r.zones.find((x) => x.layer === "In1.Cu")!;
    expect(z.pieces).toBe(1);
    expect(z.thermalPads).toBe(1); // J1.2 (GND, through-hole)
    const fill = topCell(r.db).zones![0]!.fills.filter((f) => f.layer === "In1.Cu").map((f) => [f.points]);
    const inFill = (x: number, y: number) => fill.some((poly) => pointInPolys(poly, { x: mm(x), y: mm(y) }));
    expect(inFill(15, 10)).toBe(false); // SIG via: cleared
    expect(inFill(15 + 0.3 + 0.3 - 0.05, 10)).toBe(false); // within its pad + clearance
    expect(inFill(15 + 0.3 + 0.3 + 0.2, 10)).toBe(true);
    expect(inFill(22, 14)).toBe(true); // GND via: in the copper
    expect(inFill(5, 8)).toBe(false); // J1.1 (SIG) hole
    // DRC / LVS see the plane as GND copper: the GND via, J1.2 and the plane are one piece.
    const items = collectDrcItems(r.db);
    const { pieceOf } = copperPieces(r.db, items);
    const gnd = new Set(items.filter((i) => i.net === "GND" && (i.kind === "via" || i.kind === "zone" || (i.kind === "pad" && i.layer === "In1.Cu"))).map((i) => pieceOf.get(i.id)));
    expect(gnd.size).toBe(1);
    const errors = runDrc(r.db, resolveRules(r.db), { checks: ["clearance", "hole_clearance"] }).findings.filter((f) => f.severity === "error");
    expect(errors.map((f) => f.message)).toEqual([]);
  });
});

describe("plane fan-out (D0323)", () => {
  it("joins an SMD pad of a plane net to its plane by a short stub and a via; a through-hole pad already reaches it", () => {
    let db = setTech(smallBoard()).db;
    db = applyPlaceOps(db, [{ op: "add_zone", zone: PLANE("GND", "In1.Cu") }], prov).db;
    expect([...planeNets(db)]).toEqual([["GND", ["In1.Cu"]]]);
    expect(planeLayers(db)).toEqual(new Set(["In1.Cu"]));
    const rs = resolveRules(db);
    const f = planeFanout(db, (n) => netRouteRules(rs, n));
    expect(f.made.map((m) => m.pad)).toEqual(["R1 pad 2 (GND)"]);
    expect(f.already).toBe(1); // J1.2
    expect(f.made[0]!.stub).toBeLessThan(mm(1.5));
    expect(f.text).toMatch(/Planes: GND on In1\.Cu\. 1 pad joined to its plane by a stub and via, 1 reach it already/);
    const after = fillZones(applyPlaceOps(db, f.ops, prov).db, rs).db;
    const items = collectDrcItems(after);
    const { pieceOf } = copperPieces(after, items);
    expect(new Set(items.filter((i) => i.net === "GND" && i.kind === "pad").map((i) => pieceOf.get(i.id))).size).toBe(1);
    const errs = runDrc(after, rs).findings.filter((x) => x.severity === "error" && x.check !== "unconnected_items");
    expect(errs.map((x) => `${x.check}: ${x.message}`)).toEqual([]);
    // Run again: nothing more to do.
    expect(planeFanout(after, (n) => netRouteRules(rs, n)).made).toEqual([]);
  });

  it("a whole-board zone on an inner layer is a plane unless it says it isn't; a keep-out never", () => {
    const db = setTech(smallBoard()).db;
    const z = PLANE("GND", "In1.Cu");
    const { plane: _drop, ...unmarked } = z;
    expect(isPlane(db, unmarked as never)).toBe(true);
    expect(isPlane(db, { ...z, plane: false })).toBe(false);
    expect(isPlane(db, { ...z, layers: ["F.Cu"], plane: undefined } as never)).toBe(false);
    expect(isPlane(db, { ...z, keepout: { pour: true } } as never)).toBe(false);
  });
});

describe("a 4-layer board end to end (D0321–D0323)", () => {
  it("op-amp board: 2 → 4 layers, GND on In1 and +12V on In2 as planes, autoroute, fill: every pad joined, DRC clean, no signal on a plane layer", async () => {
    let db = applyPlaceOps(opampBoard(), [{ op: "command", command: { op: "set_technology", technology: JLC_4LAYER } }], prov).db;
    db = applyPlaceOps(db, [{ op: "add_zone", zone: opampPlane("GND", "In1.Cu") }, { op: "add_zone", zone: opampPlane("+12V", "In2.Cu") }], prov).db;
    const rs = resolveRules(db);
    const r = await autoroute(db, rs, { rounds: 2 });
    expect(r.failed).toEqual([]);
    expect(r.nets.map((n) => n.net).sort()).toEqual(["IN", "INN", "INP", "OUT"]); // the plane nets aren't routed as signals
    expect(r.text).toMatch(/Planes: .*GND on In1\.Cu/);
    const routed = applyPlaceOps(db, r.ops, prov).db;
    const top = topCell(routed);
    expect(top.shapes.filter((s) => s.purpose === "track" && s.layer.startsWith("In"))).toEqual([]);
    expect((top.vias ?? []).every((v) => v.from === "F.Cu" && v.to === "B.Cu")).toBe(true);
    const after = fillZones(routed, rs).db;
    const items = collectDrcItems(after);
    const { pieceOf } = copperPieces(after, items);
    for (const net of ["GND", "+12V", "IN", "INN", "INP", "OUT"]) {
      expect([net, new Set(items.filter((i) => i.net === net && i.kind === "pad").map((i) => pieceOf.get(i.id))).size]).toEqual([net, 1]);
    }
    const errs = runDrc(after, rs).findings.filter((x) => x.severity === "error");
    expect(errs.map((x) => `${x.check}: ${x.message}`)).toEqual([]);
  });
});
