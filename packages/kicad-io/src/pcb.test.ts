import { describe, expect, it } from "vitest";
import tiny from "../../../fixtures/board/tiny/tiny.kicad_pcb?raw";
import { Board, netPins, padIndex } from "@zhinu/board";
import { importBoardFiles, importBoardFills } from "./board-files.ts";
import { importKicadPcb, importKicadPcbFills, kicadPcbHasFills } from "./pcb.ts";
import { parseSExpr } from "./sexpr.ts";

// Expected positions are kicad-cli's (`pcb export ipcd356` of the fixture, decimils from the aux origin 100,130);
// tests/kicad-oracle/board.test.ts checks every pad of every demo board the same way.
/** The fixture's bytes (it's ASCII; the portable packages have no TextEncoder type). */
const ascii = (t: string) => Uint8Array.from(t, (c) => c.charCodeAt(0));

describe("importKicadPcb (D0064)", () => {
  const board = importKicadPcb(tiny, "tiny.kicad_pcb");
  const pad = (key: string) => padIndex(board).get(key)![0]!.pad;
  const fp = (ref: string) => board.footprints.find((f) => f.refdes === ref)!;

  it("matches the board schema", () => {
    expect(() => Board.parse(board)).not.toThrow();
    expect(board.warnings).toEqual([]);
    expect(board.source).toEqual({ format: "kicad_pcb", files: ["tiny.kicad_pcb"], generator: "pcbnew 9.0" });
  });

  it("reads layers in physical order with stackup thickness", () => {
    expect(board.thickness).toBe(1.2);
    const copper = board.layers.filter((l) => l.kind === "copper");
    expect(copper.map((l) => [l.id, l.name, l.side, l.thickness])).toEqual([
      ["F.Cu", "F.Cu", "top", 0.035],
      ["In1.Cu", "GND_plane", undefined, 0.0175],
      ["In2.Cu", "In2.Cu", undefined, 0.0175],
      ["B.Cu", "B.Cu", "bottom", 0.035],
    ]);
    const order = board.layers.map((l) => l.id);
    expect(order.indexOf("F.SilkS")).toBeLessThan(order.indexOf("F.Cu"));
    expect(order.indexOf("B.Cu")).toBeLessThan(order.indexOf("B.SilkS"));
    expect(board.layers.find((l) => l.id === "Edge.Cuts")?.kind).toBe("edge");
  });

  it("places pads in absolute coordinates (rotated, bottom side)", () => {
    // R1 at (110,110) rotated 90°: pad 1 local (-0.825, 0).
    expect(pad("R1.1").at).toEqual({ x: 110, y: 110.825 });
    expect(pad("R1.1").rotation).toBe(90);
    // R2 on the bottom at 30°: D-356 X+005624 Y+006924 → (114.285, 112.413) to 1 decimil.
    expect(pad("R2.1").at.x).toBeCloseTo(100 + 5624 * 0.00254, 2);
    expect(pad("R2.1").at.y).toBeCloseTo(130 - 6924 * 0.00254, 2);
    expect(pad("R2.1").layers).toEqual(["B.Cu"]);
    expect(fp("R2")).toMatchObject({ side: "bottom", rotation: 30, dnp: true });
  });

  it("reads pad kinds, drills, nets and pin data", () => {
    expect(pad("J1.1")).toMatchObject({ kind: "tht", shape: "rect", drill: { w: 1, h: 1 }, net: "/VIN", pinFunction: "Pin_1", pinType: "passive" });
    expect(pad("J1.1").layers).toEqual(["F.Cu", "In1.Cu", "In2.Cu", "B.Cu"]);
    expect(pad("J1.2")).toMatchObject({ shape: "oval", drill: { w: 1, h: 1.6 }, net: "GND" });
    const hole = fp("J1").pads.find((p) => p.kind === "npth")!;
    expect(hole).toMatchObject({ number: "", net: null, drill: { w: 2, h: 2 }, at: { x: 104, y: 99 } });
    expect(netPins(board).get("Net-(R1-Pad2)")!.sort()).toEqual(["R1.2", "R2.1", "TP1.1"]);
  });

  it("reads footprint data: refdes, value, libId, test points, 3D models, fields", () => {
    expect(fp("R1")).toMatchObject({ value: "10k", libId: "Resistor_SMD:R_0603_1608Metric", id: "11111111-0000-0000-0000-000000000001", testPoint: false, dnp: false });
    expect(fp("TP1").testPoint).toBe(true);
    expect(fp("R1").models).toEqual([{
      path: "${KICAD9_3DMODEL_DIR}/Resistor_SMD.3dshapes/R_0603_1608Metric.wrl",
      offset: { x: 0.1, y: 0.2, z: 0.3 }, rotation: { x: 0, y: 0, z: 90 }, scale: { x: 1, y: 1, z: 2 },
    }]);
    const texts = (ref: string) => fp(ref).graphics.flatMap((g) => (g.shape.type === "text" ? [g.shape.text] : []));
    expect(texts("J1")).toEqual(["J1"]); // hidden Value left out
    expect(texts("TP1")).toEqual(["TP1", "TestPoint", "TP1"]); // ${REFERENCE} resolved
    expect(fp("R2").graphics.find((g) => g.shape.type === "text")!.shape).toMatchObject({ mirrored: true });
    // Courtyard rectangle placed with the footprint.
    expect(fp("J1").graphics.find((g) => g.layer === "F.CrtYd")!.shape).toMatchObject({ type: "polygon", points: [{ x: 102.73, y: 102.73 }, { x: 105.27, y: 102.73 }, { x: 105.27, y: 107.81 }, { x: 102.73, y: 107.81 }] });
  });

  it("transforms custom pad outlines", () => {
    const p = pad("U1.1");
    expect(p.shape).toBe("custom");
    expect(p.outline).toHaveLength(4);
    // Outline corners are rotated with the pad (-45°) around its centre.
    const c = p.outline![0]!;
    expect(Math.hypot(c.x - p.at.x, c.y - p.at.y)).toBeCloseTo(Math.hypot(0.5, 0.5), 6);
  });

  it("reads outline, tracks, arcs, vias with tenting, zones and board text", () => {
    expect(board.outline).toEqual([{ type: "polygon", points: [{ x: 100, y: 100 }, { x: 130, y: 100 }, { x: 130, y: 130 }, { x: 100, y: 130 }], width: 0.1, filled: false }]);
    expect(board.tracks).toEqual([
      { layer: "F.Cu", net: "/VIN", width: 0.25, a: { x: 104, y: 104 }, b: { x: 109.175, y: 110 } },
      { layer: "F.Cu", net: "Net-(R1-Pad2)", width: 0.25, a: { x: 110, y: 109.175 }, b: { x: 120, y: 104 }, mid: { x: 113, y: 106 } },
    ]);
    expect(board.vias).toEqual([
      { at: { x: 118, y: 110 }, net: "Net-(R1-Pad2)", diameter: 0.6, drill: 0.3, from: "F.Cu", to: "B.Cu", tented: ["top", "bottom"] },
      { at: { x: 119, y: 111 }, net: "GND", diameter: 0.8, drill: 0.4, from: "F.Cu", to: "B.Cu", tented: [] },
    ]);
    const sq = [{ x: 101, y: 101 }, { x: 129, y: 101 }, { x: 129, y: 129 }, { x: 101, y: 129 }];
    expect(board.zones).toEqual([{
      layer: "In1.Cu", net: "GND", polygons: [sq],
      // D0271: the outline and settings as written.
      settings: { id: "88888888-0000-0000-0000-000000000001", layers: ["In1.Cu"], outline: sq, outlineHatch: { style: "edge", pitch: 0.5 }, clearance: 0.5, minWidth: 0.25, filled: true, thermalGap: 0.5, spokeWidth: 0.5 },
    }]);
    expect(board.graphics).toEqual([{ layer: "F.SilkS", shape: { type: "text", at: { x: 115, y: 127 }, text: "TINY v1", size: 1.5, rotation: 0, mirrored: false, width: 1.5, thickness: 0.2 } }]);
  });

  it("without fills, then the fills alone: together the same board (batch-6 B)", () => {
    const lite = importKicadPcb(tiny, "tiny.kicad_pcb", { fills: false });
    expect(lite).toEqual({ ...board, zones: [] });
    expect(importKicadPcbFills(tiny)).toEqual(board.zones);
    expect(kicadPcbHasFills(tiny)).toBe(true);
    // Through the board files (what the server uses): the flag says fills follow.
    const files = [{ name: "tiny.kicad_pcb", data: ascii(tiny) }];
    expect(importBoardFiles(files, { fills: false })).toEqual({ board: { ...board, zones: [] }, fillsLater: true });
    expect(importBoardFiles(files)).toEqual({ board });
    expect(importBoardFills(files)).toEqual(board.zones);
    // A board without fills says nothing follows.
    const bare = tiny.replace(/\(filled_polygon [^\n]*\n/, "");
    expect(kicadPcbHasFills(bare)).toBe(false);
    expect(importBoardFiles([{ name: "b.kicad_pcb", data: ascii(bare) }], { fills: false }).fillsLater).toBeUndefined();
  });

  it("parseSExpr skips lists by head, at any depth, past strings with parentheses", () => {
    const t = '(a (b 1) (z (x "(un)balanced \\" )") (y)) (c (z 2)))';
    const r = parseSExpr(t, { skip: new Set(["z"]) });
    const z = (r.items[2] as { items: unknown[]; start: number; end: number; skipped?: boolean });
    expect(z).toMatchObject({ items: [{ type: "atom", value: "z" }], skipped: true });
    expect(t.slice(z.start, z.end)).toBe('(z (x "(un)balanced \\" )") (y))');
    expect((r.items[3] as { items: { items: unknown[] }[] }).items[1]!.items).toHaveLength(1);
    expect(parseSExpr(t)).toMatchObject({ items: [{ value: "a" }, {}, { items: [{ value: "z" }, {}, {}] }, {}] });
  });

  it("reports what it skips and rejects non-boards", () => {
    const withDim = tiny.replace("(embedded_fonts no)\n)", "(dimension (type aligned) (layer \"Dwgs.User\"))\n(embedded_fonts no)\n)");
    expect(importKicadPcb(withDim, "x.kicad_pcb").warnings).toEqual(["Board items (dimension …) not imported"]);
    expect(() => importKicadPcb("(kicad_sch (version 1))", "a.kicad_sch")).toThrow(/not a KiCad board/);
  });
});
