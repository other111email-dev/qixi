import { Board, padIndex } from "@zhinu/board";
import { describe, expect, it } from "vitest";
import { exampleBoard, exampleBoardJson } from "./fixture.ts";
import { arcPoints, boardBounds, drawOrder, footprintBody, hitTest, outlineLoops } from "./geometry.ts";
import { matchStep, stepParts, type OcctResult } from "./step.ts";

describe("example board", () => {
  it("passes Board.parse", () => {
    expect(() => Board.parse(exampleBoardJson)).not.toThrow();
    const b = exampleBoard();
    expect(padIndex(b).get("U1.3")?.[0]?.pad.net).toBe("VOUT");
  });
});

describe("geometry", () => {
  it("arcs go through their mid point", () => {
    const pts = arcPoints({ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 });
    expect(pts.some((p) => Math.hypot(p.x, p.y - 1) < 0.01)).toBe(true);
    expect(pts.every((p) => p.y >= -1e-9)).toBe(true);
  });
  it("chains the outline into one loop plus the mounting hole", () => {
    const loops = outlineLoops(exampleBoard().outline);
    expect(loops).toHaveLength(2);
    const b = boardBounds(exampleBoard());
    expect(b.max.x).toBeCloseTo(40);
    expect(b.max.y).toBeCloseTo(30);
  });
  it("picks pads, preferring the side looked at", () => {
    const b = exampleBoard();
    expect(hitTest(b, { x: 32, y: 10 }, "top", 0)).toEqual({ refdes: "TP1", pad: "1", net: "VOUT" });
    // C1 is on the bottom; its pad 1 is still found from the top (nothing on top there).
    expect(hitTest(b, { x: 18.825, y: 10 }, "bottom", 0)).toMatchObject({ refdes: "C1", net: "VOUT" });
    // U1 is turned 90°: pin 3 sits at (25.635, 20.7).
    expect(hitTest(b, { x: 25.635, y: 20.7 }, "top", 0)).toMatchObject({ refdes: "U1", pad: "3" });
    // A part body between pads.
    expect(hitTest(b, { x: 25, y: 18 }, "top", 0)).toEqual({ refdes: "U1" });
    // A track: net only.
    expect(hitTest(b, { x: 21, y: 16 }, "top", 0)).toEqual({ net: "VOUT" });
  });
  it("body boxes come from the courtyard in the footprint's own frame", () => {
    const b = exampleBoard();
    const u1 = b.footprints.find((f) => f.refdes === "U1")!;
    const { box, from } = footprintBody(u1, b);
    expect(from).toBe("courtyard");
    expect(box.max.x - box.min.x).toBeCloseTo(4.4);
    expect(box.max.y - box.min.y).toBeCloseTo(5.4);
  });
  it("draws the near side last", () => {
    const order = drawOrder(exampleBoard().layers, "top").map((l) => l.id);
    expect(order.indexOf("B.Cu")).toBeLessThan(order.indexOf("F.Cu"));
    expect(order.at(-1)).toBe("Edge.Cuts");
    const flipped = drawOrder(exampleBoard().layers, "bottom").map((l) => l.id);
    expect(flipped.indexOf("F.Cu")).toBeLessThan(flipped.indexOf("B.Cu"));
  });
});

describe("STEP matching", () => {
  // A cube mesh from (x0,y0,z0) to (x1,y1,z1).
  const cube = (name: string, a: [number, number, number], b: [number, number, number]) => ({
    name,
    attributes: { position: { array: [a[0], a[1], a[2], b[0], b[1], b[2]] } },
    index: { array: [0, 1, 0] },
  });
  it("matches by refdes name (KiCad) and by position, aligned by the PCB body", () => {
    // STEP origin at the board centre, y up, board bottom at z = 0 (KiCad's default export).
    const r: OcctResult = {
      success: true,
      meshes: [
        cube("pcb", [-20, -15, 0], [20, 15, 1.6]),
        // R1 at board (12, 10) → STEP (-8, 5).
        cube("r", [-8.8, 4.6, 1.6], [-7.2, 5.4, 2.05]),
        // An unnamed part at J1 (4, 15) → STEP (-16, 0).
        cube("j", [-17.3, -2.5, 1.6], [-14.7, 2.5, 10]),
        // R10 isn't on the board: "R1" must not claim "R10".
        cube("x", [10, 10, 1.6], [11, 11, 2]),
      ],
      root: {
        name: "board",
        meshes: [],
        children: [
          { name: "PCB", meshes: [0], children: [] },
          { name: "R1", meshes: [1], children: [] },
          { name: "", meshes: [2], children: [] },
          { name: "R10", meshes: [3], children: [] },
        ],
      },
    };
    const m = matchStep(exampleBoard(), stepParts(r));
    expect(m.board?.name).toBe("PCB");
    expect(m.offset.dx).toBeCloseTo(20);
    expect(m.offset.dy).toBeCloseTo(15);
    expect(m.matched.get("R1")?.match).toBe("name");
    expect(m.matched.get("J1")?.match).toBe("position");
    expect([...m.matched.keys()].sort()).toEqual(["J1", "R1"]);
    expect(m.unmatched).toContain("U1");
  });
});
