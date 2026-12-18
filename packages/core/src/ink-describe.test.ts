/** Ink in words (D0074): stroke shapes and what they hit, on a small fixture design and board. */
import { Board, BOARD_SCHEMA_VERSION } from "@zhinu/board";
import { describe, expect, it } from "vitest";
import { computeNetlist } from "./connectivity.ts";
import { classifyStroke, describeInk, inkShapes } from "./ink-describe.ts";
import type { LibSymbol, Point, Project, SymbolInstance } from "./model.ts";
import type { Overlay } from "./overlays.ts";
import { pinLocation } from "./resolve.ts";
import type { Stroke } from "./sketch.ts";
import { inkDesign } from "../../../fixtures/sketch/ink-design.ts";

const fixture = inkDesign;

let n = 0;
const stroke = (points: Point[], extra: Partial<Stroke> = {}): Stroke => ({ id: `s${++n}`, points, width: 0.4, color: "red", tool: "pen", ...extra });
const ellipse = (cx: number, cy: number, rx: number, ry: number, turns = 1.05): Point[] => Array.from({ length: 80 }, (_, i) => {
  const t = (i / 79) * turns * 2 * Math.PI;
  return { x: cx + rx * Math.cos(t), y: cy + ry * Math.sin(t) };
});
const line = (a: Point, b: Point, k = 20): Point[] => Array.from({ length: k + 1 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / k, y: a.y + ((b.y - a.y) * i) / k }));
const ink = (strokes: Stroke[], space: NonNullable<Overlay["ink"]>["space"] = { type: "sheet", path: "/root" }): Overlay =>
  ({ uuid: `o${++n}`, kind: "ink", anchor: { type: "point", at: { x: 0, y: 0 }, path: "/root" }, color: "auto", lifetime: "persisted", ink: { strokes, space } }) as Overlay;

describe("stroke shapes (D0074)", () => {
  it("tells loops, lines, arrows, scribbles and dots apart", () => {
    expect(classifyStroke(stroke(ellipse(0, 0, 10, 6))).kind).toBe("loop");
    // A box drawn as one stroke, and a loop left a little open.
    expect(classifyStroke(stroke([...line({ x: 0, y: 0 }, { x: 10, y: 0 }), ...line({ x: 10, y: 0 }, { x: 10, y: 8 }), ...line({ x: 10, y: 8 }, { x: 0, y: 8 }), ...line({ x: 0, y: 8 }, { x: 0, y: 0.5 })])).kind).toBe("loop");
    expect(classifyStroke(stroke(ellipse(0, 0, 10, 10, 0.9))).kind).toBe("loop");
    expect(classifyStroke(stroke(line({ x: 0, y: 0 }, { x: 30, y: 2 }))).kind).toBe("line");
    const arrow = classifyStroke(stroke([...line({ x: 0, y: 0 }, { x: 30, y: 0 }), ...line({ x: 30, y: 0 }, { x: 26, y: -3 }, 5)]));
    expect(arrow.kind).toBe("arrow");
    expect(Math.hypot(arrow.to!.x - 30, arrow.to!.y)).toBeLessThan(0.6);
    const zigzag = Array.from({ length: 30 }, (_, i) => ({ x: (i % 2) * 6 + i * 0.1, y: i * 0.3 }));
    expect(classifyStroke(stroke(zigzag)).kind).toBe("scribble");
    expect(classifyStroke(stroke([{ x: 5, y: 5 }, { x: 5.2, y: 5.1 }])).kind).toBe("dot");
  });

  it("joins a line and a separate head into an arrow, and two crossing lines into a cross", () => {
    const shaft = stroke(line({ x: 0, y: 0 }, { x: 30, y: 0 }));
    const head = stroke([...line({ x: 26, y: -3 }, { x: 30, y: 0 }, 5), ...line({ x: 30, y: 0 }, { x: 26, y: 3 }, 5)]);
    const shapes = inkShapes([shaft, head]);
    expect(shapes).toHaveLength(1);
    expect(shapes[0]).toMatchObject({ kind: "arrow", from: { x: 0, y: 0 }, to: { x: 30, y: 0 }, strokes: [shaft.id, head.id] });
    const x = inkShapes([stroke(line({ x: 0, y: 0 }, { x: 6, y: 8 })), stroke(line({ x: 6, y: 0 }, { x: 0, y: 8 }))]);
    expect(x).toHaveLength(1);
    expect(x[0]!.kind).toBe("cross");
  });
});

describe("describeInk (D0074)", () => {
  const p = fixture();
  const nl = computeNetlist(p);

  it("says what was circled, pointed at and crossed out on the sheet, with anchors", () => {
    const pin5 = pinLocation(p, "U1", "5")!.at;
    const d = describeInk(p, [
      ink([stroke(ellipse(25, 20, 9, 7))]),
      // From U1 pin 5 to the right, stopping short of J2, head drawn in the same stroke.
      ink([stroke([...line(pin5, { x: 70, y: pin5.y }), ...line({ x: 70, y: pin5.y }, { x: 67, y: pin5.y - 2 }, 5)])]),
      ink([stroke(line({ x: 57, y: 16 }, { x: 63, y: 24 })), stroke(line({ x: 63, y: 16 }, { x: 57, y: 24 }))]),
    ], nl);
    expect(d.marks.map((m) => m.text)).toEqual(["circled R3 and C4", "drew an arrow from U1 pin 5 (TX) toward J2", "crossed out R7"]);
    expect(d.text).toBe("On the top sheet: circled R3 and C4; drew an arrow from U1 pin 5 (TX) toward J2; crossed out R7.");
    expect(d.anchors).toEqual([
      { type: "symbol", id: "r3", path: "/root" },
      { type: "symbol", id: "c4", path: "/root" },
      { type: "pin", id: "u1", pin: "5", path: "/root" },
      { type: "symbol", id: "j2", path: "/root" },
      { type: "symbol", id: "r7", path: "/root" },
    ]);
    expect(d.marks[1]!.from!.net).toBe("/TXD");
  });

  it("marks an area around many parts, circles a single pin, and reads scribbles and lines", () => {
    const pin2 = pinLocation(p, "U1", "2")!.at;
    const d = describeInk(p, [
      ink([stroke(ellipse(60, 112, 22, 22))]),
      ink([stroke(ellipse(pin2.x - 0.5, pin2.y, 1.2, 1))]),
      ink([stroke(Array.from({ length: 40 }, (_, i) => ({ x: 58 + (i % 2) * 4, y: 17 + i * 0.15 })))]),
      ink([stroke(line(pinLocation(p, "R3", "2")!.at, pinLocation(p, "U1", "1")!.at))]),
      ink([stroke(line({ x: 200, y: 200 }, { x: 220, y: 200 }))]),
    ], nl);
    expect(d.marks.map((m) => m.text)).toEqual([
      "marked an area around U2, R10, R11 and 3 more",
      "circled U1 pin 2",
      "crossed out R7 (scribbled over)",
      "drew a line from R3 pin 2 to U1 pin 1",
      "drew a line",
    ]);
  });

  it("hit-tests pads and footprints on the board", () => {
    const pad = (number: string, net: string | null, x: number, y: number) => ({ number, net, kind: "smd", shape: "rect", at: { x, y }, size: { w: 1, h: 1.5 }, layers: ["F.Cu"] });
    const board = Board.parse({
      boardSchemaVersion: BOARD_SCHEMA_VERSION,
      source: { format: "kicad_pcb", files: ["t.kicad_pcb"] },
      outline: [],
      layers: [{ id: "F.Cu", name: "F.Cu", kind: "copper", side: "top", order: 0 }],
      footprints: [
        { id: "j2", refdes: "J2", at: { x: 10, y: 10 }, side: "top", pads: [pad("1", "/TXD", 10, 9), pad("2", "GND", 10, 11)] },
        { id: "r3", refdes: "R3", at: { x: 30, y: 10 }, side: "top", pads: [pad("1", "A", 29, 10), pad("2", "B", 31, 10)] },
        { id: "tp9", refdes: "TP9", at: { x: 50, y: 10 }, side: "top", pads: [pad("1", "A", 50, 10)] },
      ],
    });
    const side = { type: "board" as const, side: "top" as const };
    const d = describeInk(p, [ink([stroke(ellipse(10, 10, 4, 4))], side), ink([stroke([...line({ x: 11, y: 10 }, { x: 28.8, y: 9.9 }), ...line({ x: 28.8, y: 9.9 }, { x: 27, y: 8 }, 4)])], side)], nl, board);
    expect(d.where).toBe("on the board (top side)");
    expect(d.marks.map((m) => m.text)).toEqual(["circled J2", "drew an arrow from J2 to R3 pad 1"]);
    // J2 is in the schematic: anchored to its symbol, so the agent can select it there; pads by pad key.
    expect(d.anchors).toEqual([{ type: "symbol", id: "j2", path: "/root" }, { type: "pad", key: "R3.1" }]);
  });
});

describe("drawn shapes and text (D0084)", () => {
  const shaped = (shape: Stroke["shape"], points: Point[], extra: Partial<Stroke> = {}) => stroke(points, { shape, ...extra });
  it("says what a drawn rectangle, text and step are about, without guessing", () => {
    const p = fixture();
    const d = describeInk(p, ink([
      shaped("rect", [{ x: 16, y: 15 }, { x: 24, y: 25 }]),
      shaped("text", [{ x: 58, y: 18 }], { text: "too hot?", size: 2 }),
      shaped("step", [{ x: 30, y: 20 }], { text: "1", size: 3 }),
    ]), computeNetlist(p));
    expect(d.text).toBe('On the top sheet: boxed R3; wrote "too hot?" near R7; marked step 1 at C4.');
  });
  it("reads boxes with words in them and arrows between them as a block diagram", () => {
    const p = fixture();
    const strokes = [
      shaped("rect", [{ x: 150, y: 20 }, { x: 180, y: 40 }]),
      shaped("text", [{ x: 155, y: 28 }], { text: "MCU", size: 3 }),
      shaped("ellipse", [{ x: 220, y: 20 }, { x: 260, y: 40 }]),
      shaped("text", [{ x: 228, y: 26 }], { text: "CAN", size: 3 }),
      shaped("text", [{ x: 228, y: 30 }], { text: "transceiver", size: 3 }),
      shaped("arrow", [{ x: 181, y: 30 }, { x: 219, y: 30 }]),
      shaped("text", [{ x: 192, y: 25 }], { text: "TX/RX", size: 2 }),
      shaped("rect", [{ x: 150, y: 70 }, { x: 180, y: 90 }]),
      shaped("text", [{ x: 152, y: 78 }], { text: "Buck 12→5 V", size: 2 }),
      // A box with nothing written in it is just a box.
      shaped("rect", [{ x: 220, y: 70 }, { x: 240, y: 90 }]),
    ];
    const d = describeInk(p, ink(strokes), computeNetlist(p));
    expect(d.text).toContain('As a block diagram: "MCU" → "CAN transceiver" (TX/RX); "Buck 12→5 V".');
  });
});
