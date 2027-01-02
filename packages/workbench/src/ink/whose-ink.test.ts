/** Whose ink is under the pointer (batch 50 item 13). */
import { expect, it } from "vitest";
import type { Stroke } from "@zhinu/core";
import type { DrawTarget } from "./draw-mode.ts";
import { whoseInk } from "./WhoseInk.tsx";

const sheet = { type: "sheet", path: "/" } as const, other = { type: "sheet", path: "/amp" } as const;
const line = (y: number): Stroke => ({ id: `s${y}`, width: 0.3, points: [{ x: 10, y }, { x: 50, y }] }) as Stroke;
// A window at 100, 100 that shows the top sheet at 2 px per mm.
const view = {
  id: "v", el: () => ({ getBoundingClientRect: () => ({ left: 100, top: 100, right: 300, bottom: 300 }) }), spaces: () => [sheet],
  toSpace: (_: unknown, x: number, y: number) => ({ x: (x - 100) / 2, y: (y - 100) / 2 }), pxPerUnit: () => 2,
} as unknown as DrawTarget;
const marks = [{ space: sheet, by: "Mei", strokes: [line(20)] }, { space: sheet, by: "Li", strokes: [line(26)] }, { space: other, by: "Ana", strokes: [line(60)] }];

it("says the nearest stroke's person, in screen px, and only for places shown there", () => {
  expect(whoseInk({ x: 150, y: 143 }, marks, [view])).toBe("Mei"); // 3 px off
  expect(whoseInk({ x: 150, y: 147 }, marks, [view])).toBe("Li"); // 7 px from Mei's, 5 from Li's
  expect(whoseInk({ x: 150, y: 170 }, marks, [view])).toBeUndefined();
  expect(whoseInk({ x: 150, y: 220 }, marks, [view])).toBeUndefined(); // another page's
  expect(whoseInk({ x: 90, y: 140 }, marks, [view])).toBeUndefined(); // outside the window
});
