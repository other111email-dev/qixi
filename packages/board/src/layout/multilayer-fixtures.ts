/**
 * Test boards for 4-layer work (batch 14 item 18, D0321–D0323): plain data, made in code, used by the unit tests,
 * the session test and the kicad-cli Gerber comparison (tests/kicad-oracle/multilayer-fab.test.ts).
 *
 * `opampBoard`: an op-amp stage like test clock amp's (U1 SOIC-8 on ±rails reduced to +12V / GND, its decoupling
 * cap C1, feedback R1, ground leg R2, bias R3, a 4-pin header J1 bringing +12V, GND, IN and OUT in), 40 × 30 mm,
 * on the 2-layer technology until a test changes it. Footprint sizes are KiCad's (SOIC-8 1.27 mm pitch pads
 * 1.95 × 0.6 mm, 0603 0.8 × 0.95 mm, 2.54 mm header pads 1.7 mm with 1.0 mm holes).
 */
import { LAYOUT_SCHEMA_VERSION, type Cell, type CellPad, type Layout, type LayoutZone, type Technology } from "./model.ts";
import { JLC_2LAYER, techCopperLayers } from "./tech.ts";

const mm = (v: number) => Math.round(v * 1e6);
const P = (x: number, y: number) => ({ x: mm(x), y: mm(y) });

const smd = (n: string, x: number, y: number, w: number, h: number): CellPad => ({ number: n, kind: "smd", shape: "roundrect", at: P(x, y), rotation: 0, size: { w: mm(w), h: mm(h) }, layers: ["F.Cu"], otherLayers: ["F.Mask", "F.Paste"] });
const tht = (n: string, x: number, y: number, cu: string[]): CellPad => ({ number: n, kind: "tht", shape: n === "1" ? "rect" : "circle", at: P(x, y), rotation: 0, size: { w: mm(1.7), h: mm(1.7) }, drill: { w: mm(1), h: mm(1) }, layers: [...cu], otherLayers: ["*.Mask"] });
const inst = (name: string, cell: string, x: number, y: number, nets: (string | null)[], rotation = 0) => ({ name, cell, at: P(x, y), rotation, mirror: false, mag: 1, pcb: { side: "top" as const, value: "", nets, labels: [], models: [], dnp: false, testPoint: false } });

/** A 2-pad 0603 cell. */
function r0603(name = "R0603"): Cell {
  return { name, shapes: [], instances: [], pads: [smd("1", -0.825, 0, 0.8, 0.95), smd("2", 0.825, 0, 0.8, 0.95)] };
}

export function opampBoard(tech: Technology = JLC_2LAYER): Layout {
  const cu = techCopperLayers(tech);
  const soic: Cell = {
    name: "SOIC-8",
    shapes: [],
    instances: [],
    pads: [1, 2, 3, 4].map((k) => smd(String(k), -2.475, -1.905 + (k - 1) * 1.27, 1.95, 0.6)).concat([8, 7, 6, 5].map((k, i) => smd(String(k), 2.475, -1.905 + i * 1.27, 1.95, 0.6))),
  };
  const hdr: Cell = { name: "HDR4", shapes: [], instances: [], pads: [0, 1, 2, 3].map((k) => tht(String(k + 1), 0, k * 2.54, cu)) };
  return {
    layoutSchemaVersion: LAYOUT_SCHEMA_VERSION,
    technology: tech,
    top: "board",
    cells: [
      soic, hdr, r0603(),
      {
        name: "board",
        shapes: [{ id: "edge", layer: "Edge.Cuts", purpose: "outline", geom: { type: "polygon", points: [P(0, 0), P(40, 0), P(40, 30), P(0, 30)], width: mm(0.1), filled: false } }],
        instances: [
          // SOIC-8 pin order (pads listed 1, 2, 3, 4, 8, 7, 6, 5): OUT, IN−, IN+, V−, V+, nc, nc, nc.
          inst("U1", "SOIC-8", 22, 14, ["OUT", "INN", "INP", "GND", "+12V", null, null, null]),
          inst("C1", "R0603", 27, 9, ["+12V", "GND"]),
          inst("R1", "R0603", 22, 20, ["INN", "OUT"]),
          inst("R2", "R0603", 15, 20, ["INN", "GND"]),
          inst("R3", "R0603", 15, 8, ["INP", "IN"]),
          inst("J1", "HDR4", 5, 11, ["+12V", "GND", "IN", "OUT"]),
        ],
        vias: [],
        zones: [],
      },
    ],
    source: { format: "zhinu", files: [] },
    warnings: [],
  };
}

/** A whole-board plane on `layer` (0.3 mm clearance, KiCad's default thermals), 0.5 mm in from the 40 × 30 mm edge. */
export function opampPlane(net: string, layer: string): LayoutZone {
  return { net, layers: [layer], fills: [], plane: true, clearance: mm(0.3), outline: [P(0.5, 0.5), P(39.5, 0.5), P(39.5, 29.5), P(0.5, 29.5)] };
}
