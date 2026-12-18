/**
 * A test board like Ben's test clock amp (batch 14 items 2, 13, 14; 2026-11-27): a 50 × 40 mm JLC 2-layer
 * board with 14 SMD parts, an op amp in SOIC-8 on ±12 V, a 5032 crystal, a +5 V bias, a 4-pin power
 * connector and a 2-pin output. No pour: GND is joined by tracks, as on Ben's board when the router made
 * its staircases, its doubled routes and its 0.6 / 0.5 mm vias.
 *
 * Pad positions and sizes are KiCad 9's library footprints' (read from /usr/share/kicad/footprints as
 * numbers: Package_SO SOIC-8_3.9x4.9mm_P1.27mm, Crystal_SMD_5032-2Pin_5.0x3.2mm, Capacitor_SMD
 * C_0805_2012Metric, Connector_PinHeader_2.54mm PinHeader_1x04 / 1x02 _Vertical_SMD_Pin1Left; R_0805 as in
 * join-fixtures.ts). The circuit (feedback, bias, load caps) is made up; only its shape matters here.
 */
import type { Cell, CellPad, Layout, NmPoint } from "./model.ts";
import { LAYOUT_SCHEMA_VERSION } from "./model.ts";
import { JOIN_FOOTPRINTS } from "./join-fixtures.ts";
import { JLC_2LAYER } from "./tech.ts";

const mm = (v: number) => Math.round(v * 1e6);
const P = (x: number, y: number): NmPoint => ({ x: mm(x), y: mm(y) });

const smd = (number: string, x: number, y: number, w: number, h: number, shape: "rect" | "roundrect", ratio?: number): CellPad => ({
  number, kind: "smd", shape, at: P(x, y), rotation: 0, size: { w: mm(w), h: mm(h) }, layers: ["F.Cu"], otherLayers: ["F.Mask", "F.Paste"],
  ...(ratio !== undefined ? { details: { roundRatio: ratio } } : {}),
});

const SOIC8 = "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm";
const XTAL = "Crystal:Crystal_SMD_5032-2Pin_5.0x3.2mm";
const C0805 = "Capacitor_SMD:C_0805_2012Metric";
const HDR4 = "Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical_SMD_Pin1Left";

export const CLOCK_AMP_FOOTPRINTS: Cell[] = [
  { name: SOIC8, shapes: [], instances: [], pads: [1, 2, 3, 4].map((k) => smd(String(k), -2.475, -1.905 + (k - 1) * 1.27, 1.95, 0.6, "roundrect", 0.25)).concat([5, 6, 7, 8].map((k) => smd(String(k), 2.475, 1.905 - (k - 5) * 1.27, 1.95, 0.6, "roundrect", 0.25))) },
  { name: XTAL, shapes: [], instances: [], pads: [smd("1", -1.85, 0, 2, 2.4, "roundrect", 0.125), smd("2", 1.85, 0, 2, 2.4, "roundrect", 0.125)] },
  { name: C0805, shapes: [], instances: [], pads: [smd("1", -0.95, 0, 1, 1.45, "roundrect", 0.25), smd("2", 0.95, 0, 1, 1.45, "roundrect", 0.25)] },
  { name: HDR4, shapes: [], instances: [], pads: [smd("1", -1.655, -3.81, 2.51, 1, "rect"), smd("2", 1.655, -1.27, 2.51, 1, "rect"), smd("3", -1.655, 1.27, 2.51, 1, "rect"), smd("4", 1.655, 3.81, 2.51, 1, "rect")] },
];

const inst = (name: string, cell: string, x: number, y: number, nets: (string | null)[], value: string) => ({
  name, cell, at: P(x, y), rotation: 0, mirror: false, mag: 1,
  pcb: { side: "top" as const, value, nets, labels: [], models: [], dnp: false, testPoint: false },
});

/** The 14 parts, their nets by pad number order. */
export function clockAmpBoard(): Layout {
  const HDR2 = JOIN_FOOTPRINTS[0]!.name, R = JOIN_FOOTPRINTS[1]!.name;
  const parts = [
    inst("J1", HDR4, 5, 20, ["+12V", "GND", "-12V", "+5V"], "Power"),
    inst("U1", SOIC8, 25, 20, [null, "IN-", "IN+", "-12V", null, "OUT", "+12V", null], "AD817"),
    inst("C1", C0805, 31, 15, ["+12V", "GND"], "100n"),
    inst("C2", C0805, 21, 26, ["-12V", "GND"], "100n"),
    inst("C3", C0805, 10, 11, ["+5V", "GND"], "100n"),
    inst("C4", C0805, 20, 33, ["OSC", "GND"], "22p"),
    inst("R1", R, 25, 13, ["IN-", "OUT"], "10k"),
    inst("R2", R, 17, 16, ["IN-", "GND"], "1k"),
    inst("R3", R, 15, 22, ["OSC", "IN+"], "1k"),
    inst("R4", R, 15, 11, ["+5V", "IN+"], "10k"),
    inst("R5", R, 15, 27, ["IN+", "GND"], "10k"),
    inst("R6", R, 36, 22, ["OUT", "CLK"], "47"),
    inst("Y1", XTAL, 11, 33, ["OSC", "GND"], "1MHz"),
    inst("J2", HDR2, 44, 22, ["CLK", "GND"], "Out"),
  ];
  return {
    layoutSchemaVersion: LAYOUT_SCHEMA_VERSION,
    technology: JLC_2LAYER,
    top: "board",
    cells: [
      ...CLOCK_AMP_FOOTPRINTS,
      ...JOIN_FOOTPRINTS.slice(0, 2),
      { name: "board", shapes: [{ id: "edge", layer: "Edge.Cuts", purpose: "outline", geom: { type: "polygon", points: [P(0, 0), P(50, 0), P(50, 40), P(0, 40)], width: mm(0.1), filled: false } }], instances: parts, vias: [] },
    ],
    source: { format: "zhinu", files: [] },
    warnings: [],
  };
}
