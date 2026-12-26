/**
 * A board with the layout of another cell placed in it (D0541), for the tests here and against kicad-cli: "filter", two
 * resistors with a track on each side, a via and a ground pour of its own, in a board with a header on both its pins.
 */
import { blockCells, blockCopy } from "./blocks.ts";
import { fillZones } from "./pour.ts";
import { type Cell, type Instance, LAYOUT_SCHEMA_VERSION, type Layout, type LayoutZone } from "./model.ts";
import { resolveRules } from "./rules.ts";
import { JLC_2LAYER } from "./tech.ts";

const mm = (v: number) => Math.round(v * 1e6);
const P = (x: number, y: number) => ({ x: mm(x), y: mm(y) });
const rect = (x0: number, y0: number, x1: number, y1: number) => [P(x0, y0), P(x1, y0), P(x1, y1), P(x0, y1)];
const smd = (number: string, x: number) => ({ number, kind: "smd" as const, shape: "rect" as const, at: P(x, 0), rotation: 0, size: { w: mm(0.8), h: mm(0.9) }, layers: ["F.Cu"], otherLayers: ["F.Mask", "F.Paste"] });
const R0603: Cell = { name: "R0603", libId: "Test:R0603", shapes: [], instances: [], pads: [smd("1", -0.8), smd("2", 0.8)] };
const tht = (number: string, y: number) => ({ number, kind: "tht" as const, shape: "circle" as const, at: P(0, y), rotation: 0, size: { w: mm(1.7), h: mm(1.7) }, drill: { w: mm(1), h: mm(1) }, layers: ["F.Cu", "B.Cu"], otherLayers: ["F.Mask", "B.Mask"] });
const HDR: Cell = { name: "HDR2", libId: "Test:HDR2", shapes: [], instances: [], pads: [tht("1", -1.27), tht("2", 1.27)] };
const part = (name: string, cell: string, x: number, y: number, nets: string[]): Instance => ({ name, cell, at: P(x, y), rotation: 0, mirror: false, mag: 1, pcb: { side: "top", value: name, nets, labels: [{ layer: "F.SilkS", purpose: "label", geom: { type: "text", at: P(x, y - 1.4), text: name, size: mm(1), rotation: 0, mirrored: false } }], models: [], dnp: false, testPoint: false } });
const edge = (w: number, h: number) => ({ id: "edge", layer: "Edge.Cuts", purpose: "outline" as const, geom: { type: "polygon" as const, points: rect(0, 0, w, h), width: mm(0.1), filled: false } });
const track = (id: string, layer: string, net: string, ...points: { x: number; y: number }[]) => ({ id, layer, net, purpose: "track" as const, geom: { type: "path" as const, points, width: mm(0.25), ends: "round" as const } });
const via = (id: string, net: string, x: number, y: number) => ({ id, at: P(x, y), net, diameter: mm(0.7), drill: mm(0.3), from: "F.Cu", to: "B.Cu", tented: [] });
const pour = (id: string, net: string, layer: string, r: [number, number, number, number]): LayoutZone => ({ id, net, layers: [layer], fills: [], outline: rect(...r), clearance: mm(0.3), minWidth: mm(0.25) }) as LayoutZone;
const layoutOf = (cells: Cell[]): Layout => ({ layoutSchemaVersion: LAYOUT_SCHEMA_VERSION, technology: JLC_2LAYER, top: "board", cells, source: { format: "zhinu", files: [] }, warnings: [] });
/** Filling is most of the work here, and the tests make the same few boards again and again: each is filled once. */
const seen = new Map<string, string>();
const filled = (db: Layout): Layout => {
  const key = JSON.stringify(db);
  let out = seen.get(key);
  if (!out) seen.set(key, (out = JSON.stringify(fillZones(db, resolveRules(db)).db)));
  return JSON.parse(out) as Layout;
};

/** 20 × 10 mm: R1 (/IN, /SENSE), R2 (/SENSE, GND), SENSE through a via to the bottom and back, a GND pour on the bottom. */
export function filterLayout(): Layout {
  return filled(layoutOf([
    R0603,
    {
      name: "board",
      shapes: [
        edge(20, 10),
        track("in", "F.Cu", "/IN", P(2, 5), P(4.2, 5)),
        track("s1", "F.Cu", "/SENSE", P(5.8, 5), P(8, 5)),
        track("s2", "B.Cu", "/SENSE", P(8, 5), P(12, 5)),
        track("s3", "F.Cu", "/SENSE", P(12, 5), P(14.2, 5)),
        track("g", "F.Cu", "GND", P(15.8, 5), P(18, 5)),
      ],
      instances: [part("R1", "R0603", 5, 5, ["/IN", "/SENSE"]), part("R2", "R0603", 15, 5, ["/SENSE", "GND"])],
      vias: [via("v1", "/SENSE", 8, 5), via("v2", "/SENSE", 12, 5), via("v3", "GND", 18, 5)],
      zones: [pour("gnd", "GND", "B.Cu", [0.5, 0.5, 19.5, 9.5])],
    },
  ]));
}

/** 60 × 40 mm: a header J1 (VIN, GND), an R1 of its own, a GND pour on the bottom, and the filter as A1. */
export function boardWithFilter(opts: { at?: { x: number; y: number }; rotation?: number; pour?: boolean; nets?: Record<string, string>; child?: Layout; /** On the other side. */ mirror?: boolean } = {}): Layout {
  const db = layoutOf([
    R0603, HDR,
    {
      name: "board",
      shapes: [edge(60, 40)],
      instances: [part("J1", "HDR2", 5, 20, ["VIN", "GND"]), part("R1", "R0603", 50, 35, ["VIN", "GND"])],
      vias: [],
      zones: opts.pour === false ? [] : [pour("top", "GND", "B.Cu", [0.5, 0.5, 59.5, 39.5])],
    },
  ]);
  const copy = blockCopy(opts.child ?? filterLayout(), "filter");
  const { add, cell } = blockCells(db, copy);
  db.cells.push(...add);
  const at = opts.at ?? { x: 30, y: 20 };
  db.cells.find((c) => c.name === "board")!.instances.push({
    name: "A1", cell, at: P(at.x, at.y), rotation: opts.rotation ?? 0, mirror: opts.mirror ?? false, mag: 1,
    block: { from: "my/filter", name: "filter", hash: copy.hash, pins: { "1": "/IN", "2": "GND" }, nets: opts.nets ?? { "/IN": "VIN", GND: "GND" } },
  });
  return filled(db);
}
/** The schematic of that board. */
export const BOARD_NETS = [
  { name: "VIN", nodes: [{ ref: "J1", pin: "1" }, { ref: "R1", pin: "1" }, { ref: "A1", pin: "1" }] },
  { name: "GND", nodes: [{ ref: "J1", pin: "2" }, { ref: "R1", pin: "2" }, { ref: "A1", pin: "2" }] },
];

/**
 * Two levels: 70 × 50 mm with a header J1 (V5, GND), a ground pour on the bottom, and as U1 the board above ("amp"),
 * which holds the filter as A1. `inner`: how the filter lies in the amp; the rest: how the amp lies here.
 */
export function boardWithAmp(opts: { at?: { x: number; y: number }; rotation?: number; mirror?: boolean; pour?: boolean; inner?: Parameters<typeof boardWithFilter>[0] } = {}): Layout {
  const db = layoutOf([
    HDR,
    {
      name: "board",
      shapes: [edge(70, 50)],
      instances: [part("J1", "HDR2", 3, 45, ["V5", "GND"])],
      vias: [],
      zones: opts.pour === false ? [] : [pour("top", "GND", "B.Cu", [0.5, 0.5, 69.5, 49.5])],
    },
  ]);
  const copy = blockCopy(boardWithFilter(opts.inner), "amp");
  const { add, cell } = blockCells(db, copy);
  db.cells.push(...add);
  const at = opts.at ?? { x: 37, y: 24 };
  db.cells.find((c) => c.name === "board")!.instances.push({
    name: "U1", cell, at: P(at.x, at.y), rotation: opts.rotation ?? 0, mirror: opts.mirror ?? false, mag: 1,
    block: { from: "my/amp", name: "amp", hash: copy.hash, pins: { "1": "VIN", "2": "GND" }, nets: { VIN: "V5", GND: "GND" } },
  });
  return filled(db);
}
export const AMP_NETS = [
  { name: "V5", nodes: [{ ref: "J1", pin: "1" }, { ref: "U1", pin: "1" }] },
  { name: "GND", nodes: [{ ref: "J1", pin: "2" }, { ref: "U1", pin: "2" }] },
];
