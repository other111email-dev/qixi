/** Starter .kicad_pcb from a board sketch (D0085): written, then read back by our own board importer. */
import type { Project, Sketch } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { importKicadPcb } from "./pcb.ts";
import { footprintInfo, sketchBoard, starterBoardFromSketch, writeStarterPcb } from "./pcb-writer.ts";
import { child, children, parseSExpr } from "./sexpr.ts";

const sym = (uuid: string, ref: string, path: string, fp: string, libId = "Connector:Conn_01x02") => ({
  uuid, libId, at: { x: 0, y: 0 }, rotation: 0 as const, mirror: null, unit: 1, bodyStyle: 1,
  fields: { Reference: ref, Value: `${ref}-value`, Footprint: fp }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path, reference: ref, unit: 1 }],
});
const sheet = (file: string, uuid: string, symbols: unknown[], sheets: unknown[] = []) => ({ file, uuid, libSymbols: {}, symbols, wires: [], junctions: [], noConnects: [], labels: [], sheets, buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } });

const project = {
  schemaVersion: 30, name: "t", rootFile: "t.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
  sheets: {
    "t.kicad_sch": sheet("t.kicad_sch", "ROOT", [sym("u-j1", "J1", "/ROOT", "Test:TwoPin"), sym("u-j2", "J2", "/ROOT", "")], [{ uuid: "SH", name: "io", file: "io.kicad_sch", pins: [], at: { x: 0, y: 0 }, size: { x: 0, y: 0 } }]),
    "io.kicad_sch": sheet("io.kicad_sch", "IO", [sym("u-p1", "P1", "/ROOT/SH", "Missing:Thing")]),
  },
} as unknown as Project;

// Units: 2 units = 1 mm. Outline 100 × 60 units → 50 × 30 mm.
const sketch: Sketch = {
  id: "k", name: "main board", board: true, strokes: [], mmPerUnit: 0.5,
  shapes: [
    { id: "o", kind: "outline", points: [{ x: 10, y: 10 }, { x: 110, y: 10 }, { x: 110, y: 70 }, { x: 10, y: 70 }], strokes: [], source: "recognized" },
    { id: "h1", kind: "hole", at: { x: 18, y: 18 }, diameter: 3.2, strokes: [], source: "recognized" },
    { id: "h2", kind: "hole", at: { x: 102, y: 62 }, diameter: 2.7, strokes: [], source: "typed" },
    { id: "c1", kind: "connector", at: { x: 10, y: 40 }, rotation: 90, edge: "left", label: "power in", ref: "J1", strokes: [], source: "typed" },
    { id: "c2", kind: "connector", at: { x: 60, y: 10 }, rotation: 0, edge: "top", label: "CAN", ref: "p1", strokes: [], source: "typed" },
    { id: "c3", kind: "connector", at: { x: 110, y: 40 }, rotation: 270, edge: "right", label: "debug", strokes: [], source: "typed" },
    { id: "c4", kind: "connector", at: { x: 60, y: 70 }, rotation: 180, edge: "bottom", label: "aux", ref: "J9", strokes: [], source: "typed" },
    { id: "k1", kind: "keepout", points: [{ x: 70, y: 30 }, { x: 90, y: 30 }, { x: 90, y: 50 }, { x: 70, y: 50 }], label: "antenna", strokes: [], source: "typed" },
    { id: "r1", kind: "region", box: { x: 30, y: 20, w: 20, h: 20 }, ref: "buck", strokes: [], source: "typed" },
    { id: "n1", kind: "note", at: { x: 40, y: 60 }, text: "tall caps here", strokes: [], source: "typed" },
  ],
};

/** A tiny library footprint: two pads 2.54 mm apart along x, courtyard around them. */
const TWO_PIN = `(footprint "TwoPin" (version 20241229) (generator "test") (layer "F.Cu")
  (descr "two pins") (property "Reference" "REF**" (at 0 -2 0) (layer "F.SilkS") (effects (font (size 1 1))))
  (property "Value" "TwoPin" (at 0 2 0) (layer "F.Fab") (effects (font (size 1 1))))
  (attr through_hole)
  (fp_rect (start -1 -1) (end 3.54 1) (stroke (width 0.05) (type solid)) (fill no) (layer "F.CrtYd"))
  (pad "1" thru_hole rect (at 0 0) (size 1.7 1.7) (drill 1) (layers "*.Cu" "*.Mask"))
  (pad "2" thru_hole oval (at 2.54 0 0) (size 1.7 1.7) (drill 1) (layers "*.Cu" "*.Mask")))`;

const libs = (id: string) => (id === "Test:TwoPin" ? TWO_PIN : undefined);

describe("starter .kicad_pcb (D0085)", () => {
  const joined = starterBoardFromSketch(project, sketch)!;
  const { text, warnings } = writeStarterPcb(joined.board, { footprint: libs });
  const board = importKicadPcb(text, "starter.kicad_pcb");

  it("ties connectors to schematic parts by designator, says what it couldn't", () => {
    expect(joined.board.connectors.map((c) => c.ref)).toEqual(["J1", "P1", undefined, undefined]);
    expect(joined.board.connectors[1]).toMatchObject({ path: "/SH/u-p1", sheetName: "/io/", sheetFile: "io.kicad_sch", footprint: "Missing:Thing" });
    expect(joined.warnings).toEqual(['Connector "aux": no part J9 in the schematic, drawn only']);
    expect(warnings).toEqual(["P1: Missing:Thing isn't available here (KiCad's footprint libraries aren't installed, or don't have it); placed as an outline with no pads, which Update PCB from Schematic in KiCad replaces"]);
    expect(starterBoardFromSketch(project, { ...sketch, mmPerUnit: undefined } as Sketch)).toBeUndefined();
  });

  it("reads back: the outline in mm at the origin", () => {
    expect(board.warnings).toEqual([]);
    expect(board.outline).toHaveLength(1);
    const o = board.outline[0]!;
    expect(o.type === "polygon" && o.points).toEqual([{ x: 50, y: 50 }, { x: 100, y: 50 }, { x: 100, y: 80 }, { x: 50, y: 80 }]);
  });

  it("reads back: mounting holes as NPTH at their place and size", () => {
    const holes = board.footprints.filter((f) => f.refdes.startsWith("H"));
    expect(holes.map((h) => [h.refdes, h.libId, h.at, h.pads[0]!.kind, h.pads[0]!.drill?.w])).toEqual([
      ["H1", "MountingHole:MountingHole_3.2mm_M3", { x: 54, y: 54 }, "npth", 3.2],
      ["H2", "MountingHole:MountingHole_2.7mm_M2.5", { x: 96, y: 76 }, "npth", 2.7],
    ]);
  });

  it("reads back: connectors on their edge, facing out, with the schematic's footprint and link", () => {
    const j1 = board.footprints.find((f) => f.refdes === "J1")!;
    expect(j1.libId).toBe("Test:TwoPin");
    expect(j1.rotation).toBe(90);
    // Facing left: local up → board −x, so the courtyard's top (y −1) sits on x = 50; centred on y = 65 along the edge (local x centre 1.27 → board −y).
    expect(j1.at).toEqual({ x: 51, y: 66.27 });
    expect(j1.pads.map((p) => [p.number, p.at])).toEqual([["1", { x: 51, y: 66.27 }], ["2", { x: 51, y: 63.73 }]]);
    expect(j1.pads[1]!.rotation).toBe(90);
    const p1 = board.footprints.find((f) => f.refdes === "P1")!;
    expect(p1.libId).toBe("Zhinu_Starter:Thing");
    expect(p1.at).toEqual({ x: 75, y: 53 });
    // KiCad matches these by path (board_netlist_updater.cpp).
    const fps = children(parseSExpr(text), "footprint");
    const path = (ref: string) => fps.find((f) => children(f, "property").some((p) => p.items[2]?.type === "atom" && p.items[2].value === ref));
    expect(child(path("J1")!, "path")?.items[1]).toMatchObject({ value: "/u-j1" });
    expect(child(path("P1")!, "sheetfile")?.items[1]).toMatchObject({ value: "io.kicad_sch" });
    expect(text).toMatch(/\(attr board_only exclude_from_pos_files exclude_from_bom\)/);
  });

  it("writes keep-outs as rule areas and regions/notes on user layers", () => {
    expect(text).toMatch(/\(keepout\s+\(tracks not_allowed\)/);
    expect(text).toContain('(name "antenna")');
    expect(board.graphics.filter((g) => g.layer === "Dwgs.User").length).toBeGreaterThanOrEqual(4); // buck + debug: rect and label each
    expect(text).toContain('"tall caps here"');
  });

  it("is stable: the same sketch writes the same file", () => {
    expect(writeStarterPcb(starterBoardFromSketch(project, sketch)!.board, { footprint: libs }).text).toBe(text);
  });
});

describe("the board view's live board (D0077)", () => {
  it("lines up with the strokes: the outline where it was drawn, in mm", () => {
    const live = sketchBoard(project, sketch)!;
    const o = live.board.outline[0]!;
    // Drawn at (10, 10) units × 0.5 mm: the board's corner at (5, 5) mm, 50 × 30 mm.
    expect(o.type === "polygon" && o.points).toEqual([{ x: 5, y: 5 }, { x: 55, y: 5 }, { x: 55, y: 35 }, { x: 5, y: 35 }]);
    expect(live.warnings).toContain('Connector "aux": no part J9 in the schematic, drawn only');
    expect(sketchBoard(project, { ...sketch, shapes: sketch.shapes.filter((s) => s.kind !== "outline") })).toBeUndefined();
  });
});

describe("placed parts on the starter board (D0094)", () => {
  const placed = (status: "pending" | "accepted" | "rejected", rotation = 0) => ({
    ...project,
    layout: { placements: { k: { uuid: "pl", sketch: "k", unplaced: [], warnings: [], parts: [{ ref: "J2", at: { x: 20, y: 15 }, rotation, side: "top" as const, size: { w: 4, h: 2 }, rule: "region" as const, why: "test", from: [], status }] } } },
  }) as Project;

  it("reads a library footprint's courtyard and pads for placement", () => {
    expect(footprintInfo(TWO_PIN)).toEqual({ w: 4.54, h: 2, cx: 1.27, cy: 0, pads: [{ number: "1", x: 0, y: 0 }, { number: "2", x: 2.54, y: 0 }] });
    expect(footprintInfo("(not a footprint)")).toBeUndefined();
  });

  it("writes only kept parts for an export, pending ones too for the live view, centred on their spot", () => {
    expect(starterBoardFromSketch(placed("pending"), sketch)!.board.parts).toBeUndefined();
    expect(starterBoardFromSketch(placed("pending"), sketch)!.warnings).toContain("1 placed part is still pending in the placement proposal, so not on the starter board: keep or drop them on the board view");
    expect(starterBoardFromSketch(placed("rejected"), sketch, { placements: "all" })!.board.parts).toBeUndefined();
    const live = starterBoardFromSketch(placed("pending"), sketch, { placements: "all" })!.board.parts!;
    expect(live).toEqual([expect.objectContaining({ ref: "J2", value: "J2-value (proposed)", anchor: "center", size: { w: 4, h: 2 } })]);
    // J2 has no footprint: a placeholder of its size, centred at (20, 15) + the (50, 50) origin, turned.
    const text = writeStarterPcb(starterBoardFromSketch(placed("accepted", 90), sketch)!.board).text;
    const b = importKicadPcb(text, "x.kicad_pcb");
    const j2 = b.footprints.find((f) => f.refdes === "J2")!;
    expect(j2.at).toEqual({ x: 70, y: 65 });
    expect(j2.rotation).toBe(90);
    const crt = j2.graphics.filter((g) => g.layer === "F.CrtYd").flatMap((g) => (g.shape.type === "polygon" ? g.shape.points : g.shape.type === "segment" ? [g.shape.a, g.shape.b] : []));
    if (crt.length) {
      const xs = crt.map((p) => p.x), ys = crt.map((p) => p.y);
      expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(2, 3); // turned: 2 wide, 4 tall
      expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(4, 3);
    }
  });
});
