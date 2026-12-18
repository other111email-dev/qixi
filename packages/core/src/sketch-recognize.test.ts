/** Schematic sketch recognition by plain code (D0075): boxes, arrows and label ink, no model. */
import { describe, expect, it } from "vitest";
import { strokes, typed } from "../../../fixtures/sketch/usb-buck-mcu-can.ts";
import { Engine, type Host } from "./engine.ts";
import type { Project } from "./model.ts";
import type { Actor } from "./provenance.ts";
import type { Stroke } from "./sketch.ts";
import { blockGraph, guessRole, isClosedStroke, recognizeSketch } from "./sketch-recognize.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const st = (id: string, pts: [number, number][]): Stroke => ({ id, points: pts.map(([x, y]) => ({ x, y })), width: 0.5, color: "ink", tool: "pen" });

function project(): Project {
  return {
    schemaVersion: 30, name: "t", rootFile: "root.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "root.kicad_sch": { file: "root.kicad_sch", uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  };
}
const host = (): Host => {
  let n = 0;
  return { now: () => "2026-11-16T12:00:00Z", newId: () => `id-${++n}` };
};

describe("sketch recognition without a model (D0075)", () => {
  it("reads USB-C → buck → MCU → CAN transceiver as 4 blocks and 3 links", () => {
    const r = recognizeSketch({ strokes, shapes: [] });
    const g = blockGraph({ shapes: r.shapes });
    expect(g.blocks.map((b) => b.id)).toEqual(["b-s-usb", "b-s-buck", "b-s-mcu", "b-s-can"]);
    expect(g.links.map((l) => [l.from, l.to])).toEqual([
      ["b-s-usb", "b-s-buck"],
      ["b-s-buck", "b-s-mcu"],
      ["b-s-mcu", "b-s-can"], // drawn backwards, but its arrowhead is at the CAN end
    ]);
    expect(r.unassigned).toEqual([]);
    // Label ink stays with its block, including the loop of an "O" (not a block of its own); arrowheads stay with their link.
    expect(g.blocks.find((b) => b.id === "b-s-mcu")!.strokes.sort()).toEqual(["s-mcu", "s-mcu-label", "s-mcu-o"]);
    expect(g.blocks.find((b) => b.id === "b-s-buck")!.strokes).toHaveLength(3);
    expect(g.links[0]!.strokes).toEqual(["s-a1", "s-a1-head"]);
    expect(g.links[2]!.strokes).toEqual(["s-a3", "s-a3-head"]);
    expect(g.links[2]!.path[0]!.x).toBeLessThan(g.links[2]!.path.at(-1)!.x); // path follows the arrow
    for (const s of r.shapes) expect(s.source).toBe("recognized");
  });

  it("is incremental: a second run adds nothing, new ink joins what's there, typed shapes are kept", () => {
    const e = new Engine(project(), host());
    const k = e.dispatch(ben, { type: "sketch.create", args: { name: "power path", kind: "schematic" } }).created[0]!;
    e.dispatch(ben, { type: "sketch.strokes.add", args: { sketch: k, strokes } });
    e.dispatch(ben, { type: "sketch.shapes.put", args: { sketch: k, shapes: recognizeSketch(e.state.sketches[k]!).shapes } });
    expect(recognizeSketch(e.state.sketches[k]!).shapes).toEqual([]);

    // The person types labels and roles.
    const shapes = e.state.sketches[k]!.shapes.map((s) =>
      s.kind === "block" ? { ...s, ...typed.blocks[s.id as keyof typeof typed.blocks] } : s.kind === "link" ? { ...s, label: typed.links[s.id as keyof typeof typed.links] } : s,
    );
    e.dispatch(ben, { type: "sketch.shapes.put", args: { sketch: k, shapes } });

    // A fifth box below the MCU and an arrow from the MCU down to it; a scribble in the USB box.
    const more = [st("s-sensor", [[100, 60], [130, 60], [130, 80], [100, 80], [100, 61]]), st("s-a4", [[115, 31], [115, 59]]), st("s-usb-more", [[4, 4], [8, 6], [12, 4]])];
    e.dispatch(ben, { type: "sketch.strokes.add", args: { sketch: k, strokes: more } });
    const r = recognizeSketch(e.state.sketches[k]!);
    expect(r.shapes.map((s) => s.id).sort()).toEqual(["b-s-sensor", "b-s-usb", "l-s-a4"]);
    const usb = r.shapes.find((s) => s.id === "b-s-usb")!;
    expect(usb).toMatchObject({ label: "USB-C", role: "usb-c" }); // typed label kept
    expect(usb.strokes).toContain("s-usb-more");
    expect(r.shapes.find((s) => s.id === "l-s-a4")).toMatchObject({ from: "b-s-mcu", to: "b-s-sensor" });
  });

  it("joins an arrowhead drawn later to the link it points along", () => {
    const boxes = [st("x", [[0, 0], [20, 0], [20, 10], [0, 10], [0, 1]]), st("y", [[40, 0], [60, 0], [60, 10], [40, 10], [40, 1]])];
    const first = recognizeSketch({ strokes: [...boxes, st("z", [[19, 5], [41, 5]])], shapes: [] });
    // The head goes at the start of the line: the link turns round.
    const later = recognizeSketch({ strokes: [...boxes, st("z", [[19, 5], [41, 5]]), st("h", [[23, 2], [19.5, 5], [23, 8]])], shapes: first.shapes });
    expect(later.shapes).toEqual([expect.objectContaining({ id: "l-z", from: "b-y", to: "b-x", strokes: ["z", "h"] })]);
    expect(later.unassigned).toEqual([]);
  });

  it("tells boxes from scribbles and open lines", () => {
    expect(isClosedStroke(st("a", [[0, 0], [20, 0], [20, 10], [0, 10], [0, 2]]))).toBe(true);
    expect(isClosedStroke(st("b", [[0, 0], [20, 0], [20, 10], [0, 10]]))).toBe(false); // a U, not closed
    expect(isClosedStroke(st("c", [[0, 0], [3, 0], [3, 3], [0, 3], [0, 0]]))).toBe(false); // too small to be a block
    expect(isClosedStroke(st("d", [[0, 0], [20, 10], [0, 0], [20, 10], [0, 0], [20, 10], [0, 0]]))).toBe(false); // a scribble
    // A line that ends nowhere isn't a link.
    const boxes = [st("x", [[0, 0], [20, 0], [20, 10], [0, 10], [0, 1]]), st("y", [[40, 0], [60, 0], [60, 10], [40, 10], [40, 1]])];
    expect(recognizeSketch({ strokes: [...boxes, st("z", [[21, 5], [30, 5]])], shapes: [] }).unassigned).toEqual(["z"]);
  });

  it("guesses roles from typed labels", () => {
    expect(guessRole("buck 12→5 V")).toBe("buck");
    expect(guessRole("USB-C")).toBe("usb-c");
    expect(guessRole("STM32G4")).toBe("mcu");
    expect(guessRole("CAN xcvr")).toBe("can-transceiver");
    expect(guessRole("2x5 header")).toBe("header");
    expect(guessRole("thing")).toBeUndefined();
  });
});
