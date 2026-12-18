/**
 * A small hand-written board for the viewer and its tests (D0066), until the
 * importers (D0064, D0065) land: 40 × 30 mm, a rounded corner, parts on both
 * sides, a rotated SOIC-8, a THT header, two test points, tracks on both
 * layers, a via and a ground pour. Not a real design; nets:
 *   VIN: J1.1, R1.1 · VOUT: R1.2, C1.1, U1.3, TP1.1 · GND: J1.2, C1.2, U1.4, TP2.1
 */
import { Board, BOARD_SCHEMA_VERSION, type Footprint, type LayerShape, type Pad, type Point, type Side } from "@zhinu/board";

const layers: Board["layers"] = [
  { id: "F.SilkS", name: "F.Silkscreen", kind: "silkscreen", side: "top", order: 0 },
  { id: "F.Mask", name: "F.Mask", kind: "soldermask", side: "top", order: 1 },
  { id: "F.Cu", name: "F.Cu", kind: "copper", side: "top", order: 2, thickness: 0.035 },
  { id: "B.Cu", name: "B.Cu", kind: "copper", side: "bottom", order: 4, thickness: 0.035 },
  { id: "B.Mask", name: "B.Mask", kind: "soldermask", side: "bottom", order: 5 },
  { id: "B.SilkS", name: "B.Silkscreen", kind: "silkscreen", side: "bottom", order: 6 },
  { id: "F.Fab", name: "F.Fab", kind: "fab", side: "top", order: 0 },
  { id: "B.Fab", name: "B.Fab", kind: "fab", side: "bottom", order: 6 },
  { id: "F.CrtYd", name: "F.Courtyard", kind: "courtyard", side: "top", order: 0 },
  { id: "B.CrtYd", name: "B.Courtyard", kind: "courtyard", side: "bottom", order: 6 },
  { id: "Edge.Cuts", name: "Edge.Cuts", kind: "edge", order: 0 },
];

type PadDef = Omit<Pad, "at" | "rotation" | "layers"> & { at: Point; rotation?: number; layers?: string[] };

/** Place footprint-relative pads and drawings (KiCad convention: rotation counter-clockwise as drawn, bottom side mirrored in x). */
function footprint(refdes: string, value: string, at: Point, rotation: number, side: Side, pads: PadDef[], body: { w: number; h: number }, extra: Partial<Footprint> = {}): Footprint {
  const a = (rotation * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const place = (p: Point): Point => {
    const x = side === "bottom" ? -p.x : p.x;
    return { x: at.x + x * c + p.y * s, y: at.y - x * s + p.y * c };
  };
  const cu = side === "top" ? "F.Cu" : "B.Cu";
  const L = (top: string, bottom: string) => (side === "top" ? top : bottom);
  const rect = (w: number, h: number) => [{ x: -w / 2, y: -h / 2 }, { x: w / 2, y: -h / 2 }, { x: w / 2, y: h / 2 }, { x: -w / 2, y: h / 2 }].map(place);
  const graphics: LayerShape[] = [
    { layer: L("F.CrtYd", "B.CrtYd"), shape: { type: "polygon", points: rect(body.w + 0.5, body.h + 0.5), width: 0.05, filled: false } },
    { layer: L("F.Fab", "B.Fab"), shape: { type: "polygon", points: rect(body.w, body.h), width: 0.1, filled: false } },
    { layer: L("F.Fab", "B.Fab"), shape: { type: "text", at: place({ x: 0, y: 0 }), text: refdes, size: Math.min(1, body.h * 0.6), rotation, mirrored: side === "bottom" } },
    { layer: L("F.SilkS", "B.SilkS"), shape: { type: "text", at: place({ x: 0, y: -body.h / 2 - 1 }), text: refdes, size: 1, rotation: 0, mirrored: side === "bottom" } },
  ];
  return {
    id: refdes,
    refdes,
    value,
    at,
    rotation,
    side,
    pads: pads.map((p) => ({ ...p, at: place(p.at), rotation: (p.rotation ?? 0) + rotation, layers: p.layers ?? [cu] })),
    graphics,
    models: [],
    dnp: false,
    testPoint: false,
    ...extra,
  };
}

const chip = (n: string, x: number, net: string | null): PadDef => ({ number: n, net, kind: "smd", shape: "roundrect", at: { x, y: 0 }, size: { w: 0.9, h: 0.95 } });
const tht = (n: string, y: number, net: string, square: boolean): PadDef => ({
  number: n, net, kind: "tht", shape: square ? "rect" : "circle", at: { x: 0, y }, size: { w: 1.7, h: 1.7 }, drill: { w: 1, h: 1 }, layers: ["*.Cu"],
});
const soic = (n: number, net: string | null): PadDef => {
  const left = n <= 4, i = left ? n - 1 : 8 - n;
  return { number: String(n), net, kind: "smd", shape: "rect", at: { x: left ? -2.7 : 2.7, y: -1.905 + i * 1.27 }, size: { w: 1.5, h: 0.6 }, pinFunction: ["NC", "IN", "OUT", "GND", "NC", "NC", "EN", "VCC"][n - 1]! };
};
const tp = (net: string): PadDef => ({ number: "1", net, kind: "smd", shape: "circle", at: { x: 0, y: 0 }, size: { w: 1.5, h: 1.5 } });

const outline: Board["outline"] = [
  { type: "segment", a: { x: 0, y: 0 }, b: { x: 40, y: 0 }, width: 0.1 },
  { type: "segment", a: { x: 40, y: 0 }, b: { x: 40, y: 26 }, width: 0.1 },
  // A rounded corner: arcs chain into the outline.
  { type: "arc", start: { x: 40, y: 26 }, mid: { x: 38.828, y: 28.828 }, end: { x: 36, y: 30 }, width: 0.1 },
  { type: "segment", a: { x: 36, y: 30 }, b: { x: 0, y: 30 }, width: 0.1 },
  { type: "segment", a: { x: 0, y: 30 }, b: { x: 0, y: 0 }, width: 0.1 },
  // A mounting hole cut out.
  { type: "circle", center: { x: 36, y: 4 }, radius: 1.6, width: 0.1, filled: false },
];

export const exampleBoardJson = {
  boardSchemaVersion: BOARD_SCHEMA_VERSION,
  source: { format: "other", files: ["example-board.json"], generator: "hand-written (apps/zhinu/web/src/board/fixture.ts)" },
  outline,
  thickness: 1.6,
  layers,
  footprints: [
    footprint("R1", "10k", { x: 12, y: 10 }, 0, "top", [chip("1", -0.825, "VIN"), chip("2", 0.825, "VOUT")], { w: 1.6, h: 0.8 }, { height: 0.45 }),
    footprint("C1", "100n", { x: 18, y: 10 }, 0, "bottom", [chip("1", -0.825, "VOUT"), chip("2", 0.825, "GND")], { w: 1.6, h: 0.8 }, { height: 0.8 }),
    footprint("U1", "LDO", { x: 25, y: 18 }, 90, "top", Array.from({ length: 8 }, (_, i) => soic(i + 1, i === 2 ? "VOUT" : i === 3 ? "GND" : i === 1 ? "VIN" : null)), { w: 3.9, h: 4.9 }, { height: 1.75 }),
    footprint("J1", "Conn_01x02", { x: 4, y: 15 }, 0, "top", [tht("1", -1.27, "VIN", true), tht("2", 1.27, "GND", false)], { w: 2.54, h: 5.08 }, { height: 8.5 }),
    footprint("TP1", "VOUT", { x: 32, y: 10 }, 0, "top", [tp("VOUT")], { w: 1.5, h: 1.5 }, { testPoint: true, height: 0 }),
    footprint("TP2", "GND", { x: 32, y: 24 }, 0, "top", [tp("GND")], { w: 1.5, h: 1.5 }, { testPoint: true, height: 0 }),
  ],
  tracks: [
    { layer: "F.Cu", net: "VIN", width: 0.5, a: { x: 4, y: 13.73 }, b: { x: 4, y: 10 } },
    { layer: "F.Cu", net: "VIN", width: 0.5, a: { x: 4, y: 10 }, b: { x: 11.175, y: 10 } },
    { layer: "F.Cu", net: "VOUT", width: 0.3, a: { x: 12.825, y: 10 }, b: { x: 15, y: 10 } },
    { layer: "B.Cu", net: "VOUT", width: 0.3, a: { x: 15, y: 10 }, b: { x: 18.825, y: 10 } },
    { layer: "F.Cu", net: "VOUT", width: 0.3, a: { x: 15, y: 10 }, b: { x: 32, y: 10 } },
    { layer: "F.Cu", net: "VOUT", width: 0.3, a: { x: 21, y: 10 }, b: { x: 21, y: 22.5 } },
    { layer: "F.Cu", net: "VOUT", width: 0.3, a: { x: 21, y: 22.5 }, b: { x: 25.635, y: 22.5 } },
    { layer: "F.Cu", net: "VOUT", width: 0.3, a: { x: 25.635, y: 22.5 }, b: { x: 25.635, y: 20.7 } },
    // An arc track.
    { layer: "F.Cu", net: "GND", width: 0.4, a: { x: 26.905, y: 20.7 }, mid: { x: 29.9, y: 21.6 }, b: { x: 32, y: 24 } },
  ],
  vias: [{ at: { x: 15, y: 10 }, net: "VOUT", diameter: 0.8, drill: 0.4, from: "F.Cu", to: "B.Cu", tented: ["top", "bottom"] }],
  zones: [{ layer: "B.Cu", net: "GND", polygons: [[{ x: 1, y: 18 }, { x: 39, y: 18 }, { x: 39, y: 29 }, { x: 1, y: 29 }]] }],
  graphics: [
    { layer: "F.SilkS", shape: { type: "text", at: { x: 20, y: 3 }, text: "ZHINU EXAMPLE", size: 1.5, rotation: 0, mirrored: false } },
    { layer: "B.SilkS", shape: { type: "text", at: { x: 20, y: 3 }, text: "BOTTOM", size: 1.5, rotation: 0, mirrored: true } },
  ],
  warnings: [],
};

/** The example board, checked against the board model. */
export const exampleBoard = (): Board => Board.parse(structuredClone(exampleBoardJson));
