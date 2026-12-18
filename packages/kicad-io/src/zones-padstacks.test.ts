/**
 * Zones and padstacks kept (D0271, D0272, D0273): every new field survives .kicad_pcb → board model →
 * layout database (v2, and through JSON) → .kicad_pcb → board model.
 */
import { describe, expect, it } from "vitest";
import { boardFromLayout, LAYOUT_SCHEMA_VERSION, layoutFromBoard, migrateLayout, validateLayout } from "@zhinu/board";
import { writeKicadPcb } from "./layout-pcb.ts";
import { importKicadPcb } from "./pcb.ts";

const BOARD = `(kicad_pcb (version 20241229) (generator "pcbnew")
  (general (thickness 1.6))
  (layers (0 "F.Cu" signal) (4 "In1.Cu" signal) (2 "B.Cu" signal) (1 "F.Mask" user) (3 "B.Mask" user) (13 "F.Paste" user) (25 "Edge.Cuts" user))
  (setup (pad_to_mask_clearance 0.05) (solder_mask_min_width 0.1) (pad_to_paste_clearance -0.02) (pad_to_paste_clearance_ratio -0.1) (allow_soldermask_bridges_in_footprints yes))
  (net 0 "") (net 1 "GND") (net 2 "SIG")
  (footprint "Test:Parts" (layer "F.Cu") (uuid "11111111-0000-4000-a000-000000000001") (at 10 10 90)
    (property "Reference" "U1" (at 0 0 90) (layer "F.SilkS") (hide yes) (effects (font (size 1 1) (thickness 0.15))))
    (property "Value" "X" (at 0 0 90) (layer "F.Fab") (hide yes) (effects (font (size 1 1) (thickness 0.15))))
    (solder_mask_margin 0.04) (clearance 0.3) (zone_connect 2)
    (attr smd board_only allow_missing_courtyard)
    (net_tie_pad_groups "1, 3")
    (pad "1" smd roundrect (at -1 0 90) (size 1 0.6) (drill (offset 0.1 0)) (property pad_prop_heatsink) (layers "F.Cu" "F.Mask" "F.Paste") (roundrect_rratio 0.2) (chamfer_ratio 0.3) (chamfer top_left bottom_right) (net 1 "GND")
      (solder_mask_margin 0.02) (solder_paste_margin -0.03) (solder_paste_margin_ratio -0.05) (clearance 0.25) (zone_connect 1) (thermal_bridge_width 0.3) (thermal_bridge_angle 30) (thermal_gap 0.4) (uuid "11111111-0000-4000-a000-000000000002"))
    (pad "2" thru_hole circle (at 1 0 90) (size 1.2 1.2) (drill 0.6) (layers "*.Cu" "*.Mask") (remove_unused_layers yes) (keep_end_layers yes) (zone_layer_connections "In1.Cu") (net 2 "SIG") (uuid "11111111-0000-4000-a000-000000000003")
      (padstack (mode front_inner_back) (layer "Inner" (shape circle) (size 0.9 0.9)) (layer "B.Cu" (shape rect) (size 1.4 1.0) (offset 0.05 0) (thermal_gap 0.35) (zone_connect 2))))
    (pad "3" smd custom (at 0 2 90) (size 0.5 0.5) (layers "F.Cu" "F.Mask") (net 1 "GND")
      (options (clearance convexhull) (anchor circle))
      (primitives (gr_poly (pts (xy -0.5 -0.5) (xy 0.5 -0.5) (xy 0.5 0.5)) (width 0) (fill yes)) (gr_line (start 0 0) (end 1 0) (width 0.2)) (gr_circle (center 0 0) (end 0.3 0) (width 0) (fill yes)))
      (uuid "11111111-0000-4000-a000-000000000004"))
    (zone (net 0) (net_name "") (layers "F.Cu" "B.Cu") (uuid "11111111-0000-4000-a000-000000000005") (name "antenna") (hatch edge 0.5)
      (connect_pads (clearance 0)) (min_thickness 0.25) (filled_areas_thickness no)
      (keepout (tracks not_allowed) (vias not_allowed) (pads allowed) (copperpour not_allowed) (footprints allowed))
      (fill (thermal_gap 0.5) (thermal_bridge_width 0.5))
      (polygon (pts (xy 12 8) (xy 14 8) (xy 14 12) (xy 12 12))))
  )
  (gr_poly (pts (xy 40 40) (xy 41 40) (xy 41 41)) (stroke (width 0) (type solid)) (fill yes) (layer "B.Cu") (net 1) (uuid "11111111-0000-4000-a000-00000000000a"))
  (via blind (at 20 20) (size 0.6) (drill 0.3) (layers "F.Cu" "In1.Cu") (remove_unused_layers yes) (keep_end_layers no) (zone_layer_connections) (padstack (mode custom) (layer "In1.Cu" (size 0.5)) (layer "B.Cu" (size 0.6))) (net 2) (uuid "11111111-0000-4000-a000-000000000006"))
  (via (at 21 20) (size 0.8) (drill 0.4) (layers "F.Cu" "B.Cu") (locked yes) (free yes) (net 1) (uuid "11111111-0000-4000-a000-000000000007"))
  (zone (net 1) (net_name "GND") (layers "F.Cu" "B.Cu") (uuid "11111111-0000-4000-a000-000000000008") (name "gnd") (hatch full 0.6) (priority 3)
    (connect_pads thru_hole_only (clearance 0.3)) (min_thickness 0.2) (filled_areas_thickness no)
    (fill yes (mode hatch) (thermal_gap 0.4) (thermal_bridge_width 0.45) (smoothing fillet) (radius 0.5) (island_removal_mode 2) (island_area_min 10)
      (hatch_thickness 1) (hatch_gap 1.5) (hatch_orientation 45) (hatch_border_algorithm hatch_thickness) (hatch_min_hole_area 0.3))
    (polygon (pts (xy 0 0) (xy 30 0) (xy 30 30) (xy 0 30)))
    (polygon (pts (xy 5 5) (xy 6 5) (xy 6 6)))
    (filled_polygon (layer "F.Cu") (pts (xy 1 1) (xy 29 1) (xy 29 29)))
    (filled_polygon (layer "F.Cu") (island) (pts (xy 2 2) (xy 3 2) (xy 3 3)))
    (filled_polygon (layer "B.Cu") (pts (xy 1 1) (xy 29 1) (xy 29 29))))
  (zone (net 2) (net_name "SIG") (layer "In1.Cu") (uuid "11111111-0000-4000-a000-000000000009") (hatch edge 0.5)
    (connect_pads no (clearance 0.2)) (min_thickness 0.25) (filled_areas_thickness no)
    (fill (thermal_gap 0.5) (thermal_bridge_width 0.5) (island_removal_mode 1) (island_area_min 0))
    (polygon (pts (xy 0 0) (xy 10 0) (xy 10 10))))
  (embedded_fonts no)
)
`;

describe("zones and padstacks kept (D0271, D0272)", () => {
  const board = importKicadPcb(BOARD, "z.kicad_pcb");

  it("reads every setting", () => {
    expect(board.setup).toEqual({ padToMask: 0.05, maskMinWidth: 0.1, padToPaste: -0.02, pasteRatio: -0.1, allowMaskBridges: true });
    const fp = board.footprints[0]!;
    expect(fp.settings).toEqual({ maskMargin: 0.04, clearance: 0.3, zoneConnect: "full", boardOnly: true, allowMissingCourtyard: true, netTiePadGroups: ["1, 3"] });
    const [p1, p2, p3] = fp.pads;
    expect(p1!.details).toEqual({
      roundRatio: 0.2, chamfer: { ratio: 0.3, corners: ["top_left", "bottom_right"] }, offset: { x: 0.1, y: 0 }, clearance: 0.25, zoneConnect: "thermal",
      thermalWidth: 0.3, thermalGap: 0.4, thermalAngle: 30, property: "heatsink", maskMargin: 0.02, pasteMargin: -0.03, pasteRatio: -0.05,
    });
    expect(p2!.details).toEqual({
      removeUnused: { keepEnds: true, flashed: ["In1.Cu"] },
      stack: { mode: "front_inner_back", layers: [{ layer: "Inner", shape: "circle", size: { w: 0.9, h: 0.9 } }, { layer: "B.Cu", shape: "rect", size: { w: 1.4, h: 1 }, offset: { x: 0.05, y: 0 }, thermalGap: 0.35, zoneConnect: "full" }] },
    });
    expect(p3!.details).toEqual({ anchor: "circle", customClearance: "convexhull" });
    expect(p3!.primitives!.map((s) => s.type)).toEqual(["polygon", "segment", "circle"]);
    // Footprint keep-out: on both copper layers, no net, no fill.
    expect(fp.zones!.map((z) => [z.layer, z.net, z.polygons.length, z.settings!.keepout])).toEqual([
      ["F.Cu", null, 0, { tracks: true, vias: true, pads: false, pour: true, footprints: false }],
      ["B.Cu", null, 0, { tracks: true, vias: true, pads: false, pour: true, footprints: false }],
    ]);
    expect(board.vias.map((v) => v.details)).toEqual([
      { type: "blind", removeUnused: { keepEnds: false }, stack: { mode: "custom", layers: [{ layer: "In1.Cu", size: 0.5 }, { layer: "B.Cu", size: 0.6 }] } },
      { locked: true, free: true },
    ]);
    const gnd = board.zones.filter((z) => z.net === "GND");
    expect(gnd.map((z) => [z.layer, z.polygons.length, z.islands])).toEqual([["F.Cu", 2, [1]], ["B.Cu", 1, undefined]]);
    expect(gnd[0]!.settings).toMatchObject({
      name: "gnd", priority: 3, connect: "tht-thermal", clearance: 0.3, minWidth: 0.2, filled: true, fillMode: "hatch", thermalGap: 0.4, spokeWidth: 0.45,
      smoothing: "fillet", cornerRadius: 0.5, islands: "area", islandMinArea: 10, outlineHatch: { style: "full", pitch: 0.6 },
      hatch: { thickness: 1, gap: 1.5, orientation: 45, border: "hatch_thickness", minHoleArea: 0.3 }, holes: [[{ x: 5, y: 5 }, { x: 6, y: 5 }, { x: 6, y: 6 }]],
    });
    const sig = board.zones.find((z) => z.net === "SIG")!.settings!;
    expect(sig).toMatchObject({ connect: "none", islands: "never" });
    expect("filled" in sig).toBe(false);
    // KiCad 9 copper drawings with a net (format(PCB_SHAPE) "(net n)").
    expect(board.graphics.map((g) => [g.layer, g.net])).toEqual([["B.Cu", "GND"]]);
    expect(board.warnings).toEqual([]);
  });

  it("the database has one zone per source zone, on all its layers, and survives JSON (v2)", () => {
    const db = layoutFromBoard(board);
    expect(db.layoutSchemaVersion).toBe(LAYOUT_SCHEMA_VERSION);
    expect(validateLayout(db)).toEqual([]);
    const top = db.cells.find((c) => c.name === db.top)!;
    expect(top.zones!.map((z) => [z.net, z.layers, z.fills.length])).toEqual([["GND", ["F.Cu", "B.Cu"], 3], ["SIG", ["In1.Cu"], 0]]);
    expect(top.zones![0]!.clearance).toBe(300_000);
    expect(top.zones![0]!.islandMinArea).toBe(10e12);
    const cell = db.cells.find((c) => c.name === "Test:Parts")!;
    expect(cell.fp).toEqual({ maskMargin: 40_000, clearance: 300_000, zoneConnect: "full", boardOnly: true, allowMissingCourtyard: true, netTiePadGroups: ["1, 3"] });
    // Footprint zones in the cell's frame (the footprint is at (10, 10) turned 90°).
    expect(cell.zones![0]!.outline![0]).toEqual({ x: 2_000_000, y: 2_000_000 });
    expect(db.technology.pcb).toEqual({ padToMask: 50_000, maskMinWidth: 100_000, padToPaste: -20_000, pasteRatio: -0.1, allowMaskBridges: true });
    expect(migrateLayout(JSON.parse(JSON.stringify(db)))).toEqual(db);
    expect(boardFromLayout(db)).toEqual(board);
  });

  it("written to .kicad_pcb and read back: the same board, settings included", () => {
    const db = layoutFromBoard(board);
    const { text, warnings } = writeKicadPcb(db);
    expect(warnings).toEqual([]);
    const back = importKicadPcb(text, "z.kicad_pcb");
    const strip = (b: typeof board) => ({ ...b, source: { ...b.source, generator: undefined }, layers: b.layers.map((l) => ({ ...l, order: 0 })) });
    expect(strip(back)).toEqual(strip(board));
    expect(text).toMatch(/\(via blind\s+\(at 20 20\)/);
    expect(text).toMatch(/\(island_area_min 10\)/);
  });

  it("reads files from before 9.0 as KiCad does: a margin or clearance of 0 meant inherit", () => {
    const old = BOARD.replace("(version 20241229)", "(version 20231120)").replace("(solder_mask_margin 0.02)", "(solder_mask_margin 0)").replace("(clearance 0.3) (zone_connect 2)", "(clearance 0) (zone_connect 2)");
    const b = importKicadPcb(old, "old.kicad_pcb");
    expect(b.footprints[0]!.pads[0]!.details!.maskMargin).toBeUndefined();
    expect(b.footprints[0]!.settings!.clearance).toBeUndefined();
  });
});
