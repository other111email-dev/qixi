import { describe, expect, it } from "vitest";
import { issueText, linkBoard, type SchematicNet, toBoard, toSchematic } from "./link.ts";
import { Board, BOARD_SCHEMA_VERSION } from "./model.ts";

const pad = (number: string, net: string | null, x: number) => ({ number, net, kind: "smd" as const, shape: "rect" as const, at: { x, y: 0 }, size: { w: 1, h: 1 }, layers: ["F.Cu"] });
const fp = (refdes: string, pads: ReturnType<typeof pad>[]) => ({ id: refdes, refdes, at: { x: 0, y: 0 }, side: "top" as const, pads });
const board = (footprints: ReturnType<typeof fp>[]) =>
  Board.parse({ boardSchemaVersion: BOARD_SCHEMA_VERSION, source: { format: "kicad_pcb", files: ["t.kicad_pcb"] }, outline: [], layers: [], footprints });
const net = (name: string, pins: string[]): SchematicNet => ({ name, nodes: pins.map((p) => ({ ref: p.split(".")[0]!, pin: p.split(".")[1]! })) });

// Schematic: J1.1 → R1 → /MID → R2 → GND, C1 on /MID.
const schematic = [net("/IN", ["J1.1", "R1.1"]), net("/MID", ["R1.2", "R2.1", "C1.1"]), net("GND", ["R2.2", "C1.2", "J1.2"])];
const good = board([
  fp("J1", [pad("1", "Net-(J1-Pad1)", 0), pad("2", "GND", 1)]),
  fp("R1", [pad("1", "Net-(J1-Pad1)", 2), pad("2", "MID", 3)]),
  fp("R2", [pad("1", "MID", 4), pad("2", "GND", 5)]),
  fp("C1", [pad("1", "MID", 6), pad("2", "GND", 7)]),
  fp("H1", [pad("", null, 9)]), // mounting hole: no numbered pads
]);

describe("schematic ↔ board link", () => {
  it("joins nets by pin set, whatever they are called", () => {
    const l = linkBoard(good, schematic);
    expect(l.issues).toEqual([]);
    expect(l.toBoardNets.get("/IN")).toEqual(["Net-(J1-Pad1)"]);
    expect(l.toSchematicNets.get("MID")).toEqual(["/MID"]);
  });

  it("maps selections both ways", () => {
    const l = linkBoard(good, schematic);
    expect(toBoard(l, [{ type: "part", ref: "R1" }, { type: "pin", ref: "C1", pin: "2" }, { type: "net", name: "/IN" }, { type: "part", ref: "R9" }])).toEqual([
      { type: "footprint", refdes: "R1" },
      { type: "pad", key: "C1.2" },
      { type: "net", name: "Net-(J1-Pad1)" },
    ]);
    expect(toSchematic(l, [{ type: "pad", key: "R2.1" }, { type: "net", name: "GND" }, { type: "footprint", refdes: "H1" }])).toEqual([
      { type: "pin", ref: "R2", pin: "1" },
      { type: "net", name: "GND" },
    ]);
  });

  it("reports a board from another revision: missing parts, extra pads, split and merged nets", () => {
    const old = board([
      fp("J1", [pad("1", "IN", 0), pad("2", "GND", 1)]),
      // R1.2 went to a separate net on this revision: /MID is split.
      fp("R1", [pad("1", "IN", 2), pad("2", "N1", 3)]),
      // R2.2 was tied to MID: GND and /MID merge into one board net.
      fp("R2", [pad("1", "MID", 4), pad("2", "MID", 5), pad("3", null, 6)]),
      fp("R5", [pad("1", "IN", 8)]),
    ]);
    const l = linkBoard(old, schematic);
    expect(l.issues.map(issueText)).toEqual([
      "C1 is in the schematic but not on the board",
      "R5 is on the board but not in the schematic",
      "pad R2.3 has no pin in the schematic",
      "schematic net /MID is split on the board over MID, N1",
      "schematic net GND is split on the board over GND, MID",
      "board net MID joins schematic nets /MID, GND",
    ]);
  });

  it("treats a lone unconnected pin as unused, but a net left open on the board as split", () => {
    const b = board([fp("R1", [pad("1", null, 0), pad("2", null, 1)]), fp("R2", [pad("1", null, 2)])]);
    const l = linkBoard(b, [net("/A", ["R1.1"]), net("/B", ["R1.2", "R2.1"])]);
    expect(l.issues).toEqual([{ kind: "netSplit", schematic: "/B", board: [null] }]);
  });
});
