/** The board's stackup in and out of `.kicad_pcb` (D0321): BOARD_STACKUP::FormatBoardStackup's (stackup …). */
import { JLC_2LAYER, JLC_4LAYER, JLC_6LAYER, LAYOUT_SCHEMA_VERSION, type Layout, type Technology } from "@zhinu/board";
import { describe, expect, it } from "vitest";
import { importKicadLayout, readStackup, writeKicadPcb } from "./layout-pcb.ts";

const mm = (v: number) => Math.round(v * 1e6);
const blank = (technology: Technology): Layout => ({
  layoutSchemaVersion: LAYOUT_SCHEMA_VERSION, technology, top: "board",
  cells: [{ name: "board", shapes: [{ id: "e", layer: "Edge.Cuts", purpose: "outline", geom: { type: "polygon", points: [{ x: 0, y: 0 }, { x: mm(20), y: 0 }, { x: mm(20), y: mm(10) }], width: mm(0.1), filled: false } }], instances: [], vias: [], zones: [] }],
  source: { format: "zhinu", files: [] }, warnings: [],
});

describe("stackup on export and import (D0321)", () => {
  it("writes JLC04161H-7628's dielectrics and reads them back", () => {
    const { text } = writeKicadPcb(blank(JLC_4LAYER));
    expect(text).toMatch(/\(4 "In1\.Cu" signal\)/);
    expect(text).toMatch(/\(layer "dielectric 1"\s*\(type "prepreg"\)\s*\(thickness 0\.2104\)\s*\(material "7628"\)\s*\(epsilon_r 4\.4\)/);
    expect(text).toMatch(/\(layer "dielectric 2"\s*\(type "core"\)\s*\(thickness 1\.065\)/);
    expect(readStackup(text)).toEqual({ dielectrics: JLC_4LAYER.stackup!.dielectrics.map((d) => ({ ...d, lossTangent: 0.02 })) });
    const back = importKicadLayout(text, "x.kicad_pcb");
    expect(back.technology.layers.filter((l) => l.role === "conductor").map((l) => l.id)).toEqual(["F.Cu", "In1.Cu", "In2.Cu", "B.Cu"]);
    expect(back.technology.stackup?.dielectrics.map((d) => [d.above, d.below, d.kind, d.thickness])).toEqual(JLC_4LAYER.stackup!.dielectrics.map((d) => [d.above, d.below, d.kind, d.thickness]));
  });

  it("6 layers: five dielectrics in order; 2 layers without a stackup: KiCad's default (one core, the rest of the board)", () => {
    expect(readStackup(writeKicadPcb(blank(JLC_6LAYER)).text)?.dielectrics.map((d) => `${d.above}/${d.below} ${d.kind} ${d.material}`)).toEqual([
      "F.Cu/In1.Cu prepreg 3313", "In1.Cu/In2.Cu core Core (NP-155F)", "In2.Cu/In3.Cu prepreg 2116", "In3.Cu/In4.Cu core Core (NP-155F)", "In4.Cu/B.Cu prepreg 3313",
    ]);
    const two = readStackup(writeKicadPcb(blank(JLC_2LAYER)).text);
    expect(two?.dielectrics).toEqual([{ above: "F.Cu", below: "B.Cu", kind: "core", material: "FR4", thickness: mm(1.51), er: 4.5, lossTangent: 0.02 }]);
  });

  // The KiCad demo check (reads a file from the KiCad install) is in tests/kicad-oracle/stackup-demo.test.ts:
  // this package is portable and has no Node types (D0019).
});
