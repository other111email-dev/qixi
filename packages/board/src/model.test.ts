import { describe, expect, it } from "vitest";
import { Board, BOARD_SCHEMA_VERSION, netPins, padIndex } from "./model.ts";

const pad = (number: string, net: string | null, x: number) => ({
  number,
  net,
  kind: "smd" as const,
  shape: "rect" as const,
  at: { x, y: 0 },
  size: { w: 1, h: 1 },
  layers: ["F.Cu"],
});

const board = Board.parse({
  boardSchemaVersion: BOARD_SCHEMA_VERSION,
  source: { format: "kicad_pcb", files: ["test.kicad_pcb"] },
  outline: [{ type: "polygon", points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 5 }], filled: false }],
  layers: [{ id: "F.Cu", name: "F.Cu", kind: "copper", side: "top", order: 0 }],
  footprints: [
    { id: "r1", refdes: "R1", at: { x: 1, y: 0 }, side: "top", pads: [pad("1", "VCC", 0.5), pad("2", "OUT", 1.5)] },
    { id: "r2", refdes: "R2", at: { x: 4, y: 0 }, side: "top", pads: [pad("1", "OUT", 3.5), pad("2", null, 4.5)] },
  ],
});

describe("board model", () => {
  it("fills defaults", () => {
    expect(board.thickness).toBe(1.6);
    expect(board.footprints[0]!.dnp).toBe(false);
    expect(board.warnings).toEqual([]);
  });

  it("indexes pads by refdes.pad", () => {
    const index = padIndex(board);
    expect(index.get("R2.1")?.[0]?.pad.net).toBe("OUT");
    expect(index.size).toBe(4);
  });

  it("gives each net its pin set, skipping unconnected pads", () => {
    const nets = netPins(board);
    expect(nets.get("OUT")).toEqual(["R1.2", "R2.1"]);
    expect([...nets.keys()].sort()).toEqual(["OUT", "VCC"]);
  });
});
