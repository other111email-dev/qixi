/**
 * A hand-drawn schematic sketch (D0075): "USB-C → buck → MCU → CAN
 * transceiver", as strokes the way a person draws them with a mouse or pen:
 * wobbly boxes that don't quite close, scribbled labels inside, and three
 * arrows drawn three ways (a separate arrowhead, a hook at the end of the same
 * stroke, and one drawn backwards with its head at the start).
 *
 * Plain-code recognition (sketch-recognize.ts) should find 4 blocks + 3 links.
 * Units are sketch units (mm at 100 % zoom).
 */
import type { Stroke } from "../../packages/core/src/sketch.ts";

type P = [number, number];

/** Deterministic wobble, so the fixture never changes. */
let seed = 7;
const wobble = (a: number) => {
  seed = (seed * 16807) % 2147483647;
  return ((seed / 2147483647) * 2 - 1) * a;
};

const stroke = (id: string, pts: P[], width = 0.6): Stroke => ({ id, points: pts.map(([x, y]) => ({ x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 })), width, color: "ink", tool: "pen" });

/** A box drawn in one stroke, starting top-left, going clockwise, stopping a little short of the start. */
function box(id: string, x: number, y: number, w: number, h: number): Stroke {
  const corners: P[] = [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y + 1.5]];
  const pts: P[] = [];
  for (let i = 1; i < corners.length; i++) {
    const [ax, ay] = corners[i - 1]!, [bx, by] = corners[i]!;
    for (let t = 0; t < 8; t++) pts.push([ax + ((bx - ax) * t) / 8 + wobble(0.3), ay + ((by - ay) * t) / 8 + wobble(0.3)]);
  }
  pts.push(corners.at(-1)!);
  return stroke(id, pts);
}

/** A scribbled word: a zigzag inside a box. */
function scribble(id: string, x: number, y: number, w: number): Stroke {
  const pts: P[] = [];
  for (let i = 0; i <= 10; i++) pts.push([x + (w * i) / 10, y + (i % 2 ? -1.5 : 1.5) + wobble(0.3)]);
  return stroke(id, pts, 0.4);
}

/** A small loop (an "O" in a label). */
function loop(id: string, cx: number, cy: number, r: number): Stroke {
  const pts: P[] = [];
  for (let i = 0; i <= 16; i++) pts.push([cx + r * Math.cos((i / 16) * 2 * Math.PI), cy + r * Math.sin((i / 16) * 2 * Math.PI)]);
  return stroke(id, pts, 0.4);
}

const line = (id: string, a: P, b: P): Stroke => {
  const pts: P[] = [];
  for (let t = 0; t <= 6; t++) pts.push([a[0] + ((b[0] - a[0]) * t) / 6 + (t && t < 6 ? wobble(0.4) : 0), a[1] + ((b[1] - a[1]) * t) / 6 + (t && t < 6 ? wobble(0.4) : 0)]);
  return stroke(id, pts);
};

// Blocks: 30 × 20 units, 20 apart, in a row.
const X = [0, 50, 100, 150], Y = 0, W = 30, H = 20;

export const strokes: Stroke[] = [
  box("s-usb", X[0]!, Y, W, H),
  scribble("s-usb-label", X[0]! + 5, Y + 10, 18),
  box("s-buck", X[1]!, Y, W, H),
  scribble("s-buck-label", X[1]! + 4, Y + 8, 20),
  scribble("s-buck-label2", X[1]! + 4, Y + 14, 12),
  box("s-mcu", X[2]!, Y, W, 30),
  scribble("s-mcu-label", X[2]! + 4, Y + 10, 14),
  loop("s-mcu-o", X[2]! + 23, Y + 10, 3.5),
  box("s-can", X[3]!, Y, W, H),
  scribble("s-can-label", X[3]! + 5, Y + 10, 18),

  // USB-C → buck: a shaft and a separate arrowhead at the buck end.
  line("s-a1", [X[0]! + W - 1, 10], [X[1]! + 1, 10]),
  stroke("s-a1-head", [[X[1]! - 3, 7.5], [X[1]! + 0.5, 10], [X[1]! - 3, 12.5]]),

  // buck → MCU: one stroke with a hook at the end (the pen didn't lift).
  stroke("s-a2", [[X[1]! + W + 1, 10], [X[1]! + W + 8, 10.4], [X[1]! + W + 15, 9.8], [X[2]! - 0.5, 10], [X[2]! - 3.5, 7.5], [X[2]! - 0.5, 10], [X[2]! - 3.5, 12.5]]),

  // MCU → CAN, drawn backwards (from the CAN box to the MCU), with its head at the CAN end.
  line("s-a3", [X[3]! + 1, 12], [X[2]! + W - 1, 12]),
  stroke("s-a3-head", [[X[3]! - 3, 9.5], [X[3]! + 0.5, 12], [X[3]! - 3, 14.5]]),
];

/** What the person types once the boxes are recognised: label, role, signal names. */
export const typed = {
  blocks: { "b-s-usb": { label: "USB-C", role: "usb-c" }, "b-s-buck": { label: "buck 5→3.3 V", role: "buck" }, "b-s-mcu": { label: "MCU", role: "mcu" }, "b-s-can": { label: "CAN transceiver", role: "can-transceiver" } },
  links: { "l-s-a1": "VBUS", "l-s-a2": "+3V3", "l-s-a3": "CAN_TX" },
} as const;
