/**
 * Test boards for pad anchors and the join checks (D0311–D0313, batch 13 items 8 and 9).
 *
 * `testLedBoard()`: like Ben's test LED board (2026-11-27): a 20 × 12 mm JLC 2-layer board with three SMD
 * parts, J1 `PinHeader_1x02_P2.54mm_Vertical_SMD_Pin1Left`, R1 `R_0805_2012Metric`, LED1
 * `LED_0805_2012Metric`. Pad positions and sizes are KiCad 9's library footprints' (read from
 * /usr/share/kicad/footprints, as numbers). Nets: VIN J1.1–R1.1, N1 R1.2–LED1.2, GND LED1.1–J1.2.
 * `grazing: true` adds the tracks as the router drew them before D0311: each end stops where its round
 * end barely overlaps a pad's corner (0.02 mm), leaving the notches Ben saw.
 *
 * `JOIN_BREAKERS`: one small board per join check that breaks it (and `clean`, which breaks none).
 */
import type { Cell, CellPad, Layout, LayoutShape, NmPoint } from "./model.ts";
import { LAYOUT_SCHEMA_VERSION } from "./model.ts";
import { JLC_2LAYER } from "./tech.ts";

const mm = (v: number) => Math.round(v * 1e6);
const P = (x: number, y: number): NmPoint => ({ x: mm(x), y: mm(y) });

const smd = (number: string, x: number, y: number, w: number, h: number, shape: "rect" | "roundrect", ratio?: number): CellPad => ({
  number, kind: "smd", shape, at: P(x, y), rotation: 0, size: { w: mm(w), h: mm(h) }, layers: ["F.Cu"], otherLayers: ["F.Mask", "F.Paste"],
  ...(ratio !== undefined ? { details: { roundRatio: ratio } } : {}),
});

/** KiCad 9 library footprints (pads only), in mm as their .kicad_mod files have them. */
export const JOIN_FOOTPRINTS: Cell[] = [
  { name: "Connector_PinHeader_2.54mm:PinHeader_1x02_P2.54mm_Vertical_SMD_Pin1Left", shapes: [], instances: [], pads: [smd("1", -1.655, -1.27, 2.51, 1, "rect"), smd("2", 1.655, 1.27, 2.51, 1, "rect")] },
  { name: "Resistor_SMD:R_0805_2012Metric", shapes: [], instances: [], pads: [smd("1", -0.9125, 0, 1.025, 1.4, "roundrect", 0.243902), smd("2", 0.9125, 0, 1.025, 1.4, "roundrect", 0.243902)] },
  { name: "LED_SMD:LED_0805_2012Metric", shapes: [], instances: [], pads: [smd("1", -0.9375, 0, 0.975, 1.4, "roundrect", 0.25), smd("2", 0.9375, 0, 0.975, 1.4, "roundrect", 0.25)] },
];

const inst = (name: string, cell: string, x: number, y: number, nets: (string | null)[], value: string) => ({
  name, cell, at: P(x, y), rotation: 0, mirror: false, mag: 1,
  pcb: { side: "top" as const, value, nets, labels: [], models: [], dnp: false, testPoint: false },
});

const track = (net: string, pts: [number, number][], width = 0.25): LayoutShape => ({ layer: "F.Cu", net, purpose: "track", geom: { type: "path", points: pts.map(([x, y]) => P(x, y)), width: mm(width), ends: "round" } });

function board(name: string, w: number, h: number, instances: ReturnType<typeof inst>[], shapes: LayoutShape[], cells: Cell[] = JOIN_FOOTPRINTS): Layout {
  return {
    layoutSchemaVersion: LAYOUT_SCHEMA_VERSION,
    technology: JLC_2LAYER,
    top: name,
    cells: [
      ...cells,
      { name, shapes: [{ id: "edge", layer: "Edge.Cuts", purpose: "outline", geom: { type: "polygon", points: [P(0, 0), P(w, 0), P(w, h), P(0, h)], width: mm(0.1), filled: false } }, ...shapes], instances, vias: [] },
    ],
    source: { format: "zhinu", files: [] },
    warnings: [],
  };
}

/**
 * Pads (top-cell mm): J1.1 x 1.09–3.6, y 4.23–5.23; J1.2 x 4.4–6.91, y 6.77–7.77; R1.1 x 9.575–10.6,
 * y 3.3–4.7; R1.2 x 11.4–12.425; LED1.1 x 9.575–10.55, y 7.8–9.2; LED1.2 x 11.45–12.425.
 */
export function testLedBoard(opts: { grazing?: boolean } = {}): Layout {
  const [J, R, D] = JOIN_FOOTPRINTS.map((c) => c.name) as [string, string, string];
  const parts = [inst("J1", J, 4, 6, ["VIN", "GND"], "Conn_01x02"), inst("R1", R, 11, 4, ["VIN", "N1"], "330"), inst("LED1", D, 11, 8.5, ["GND", "N1"], "LED")];
  // Each end just outside a pad corner, so 0.02 mm of its 0.125 mm round end overlaps the pad: J1's square
  // corners 0.075 mm out in x and y; the 0805s' rounded corners (radius 0.25 / 0.244 mm) along the diagonal.
  const grazing = [
    track("VIN", [[3.675, 5.305], [8.97, 5.305], [9.574, 4.701]]),
    track("N1", [[12.426, 4.701], [12.428, 7.797]]),
    track("GND", [[9.572, 9.203], [8.343, 9.203], [6.985, 7.845]]),
  ];
  return board("test-led", 20, 12, parts, opts.grazing ? grazing : []);
}

export interface JoinBreaker {
  name: string;
  /** The join check it breaks (none for `clean`). */
  breaks?: "acid_trap" | "track_end_off_pad" | "track_pad_overlap" | "copper_sliver";
  db: () => Layout;
}

/** One pad (J1.1-like, 2.51 × 1 mm) at (5, 5) on net A, a second at (15, 5), on a 20 × 10 board. */
function twoPads(shapes: LayoutShape[]): Layout {
  const cell: Cell = { name: "pad", shapes: [], instances: [], pads: [smd("1", 0, 0, 2.51, 1, "rect")] };
  return board("join", 20, 10, [inst("U1", "pad", 5, 5, ["A"], ""), inst("U2", "pad", 15, 5, ["A"], "")], shapes, [cell]);
}

export const JOIN_BREAKERS: JoinBreaker[] = [
  // Centre to centre, straight: nothing.
  { name: "clean", db: () => twoPads([track("A", [[5, 5], [15, 5]])]) },
  // Ends inside U1 near its top edge (its round end wholly in the pad) and leaves at 15°: its lower side
  // crosses U1's top edge 0.6 mm before the corner, leaving a 15° notch over the pad's edge (narrower than
  // 0.1 mm for 0.39 mm).
  { name: "acid-trap", breaks: "acid_trap", db: () => twoPads([track("A", [[4.245, 4.75], [9, 3.476], [15, 3.476], [15, 5]])]) },
  // Ends with its centre on U1's right edge (x 6.255): overlaps by half its width, but half the round end is outside.
  { name: "end-off-pad", breaks: "track_end_off_pad", db: () => twoPads([track("A", [[6.255, 5], [15, 5]])]) },
  // Ends 0.105 mm past U1's right edge: 0.02 mm of the 0.125 mm round end overlaps it.
  { name: "pad-overlap", breaks: "track_pad_overlap", db: () => twoPads([track("A", [[6.36, 5], [15, 5]])]) },
  // A copper drawing on the track with a spike 2 mm long, under 10° at its tip (KiCad flags it too: copper_sliver).
  {
    name: "sliver", breaks: "copper_sliver",
    db: () => twoPads([
      track("A", [[5, 5], [15, 5]]),
      { layer: "F.Cu", net: "A", purpose: "drawing", geom: { type: "polygon", points: [P(9, 5), P(11, 5), P(11, 6), P(10.2, 6), P(10.2 - 2, 6 + 2 * Math.tan((10 * Math.PI) / 180)), P(9.9, 6), P(9, 6)], width: 0, filled: true } },
    ]),
  },
];
