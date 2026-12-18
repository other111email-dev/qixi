/** Arrows in ink (batch 16 item 6, D0353): the shared finder, its scored test set, Ben's floss-pick strokes, and the words. */
import { describe, expect, it } from "vitest";
import { compassWord, findInkArrows } from "./ink-arrows.ts";
import { arrowCases, scoreArrows } from "./ink-arrows-testset.ts";
import { describePlace, inkShapes } from "./ink-describe.ts";
import type { InkSpace, Stroke } from "./sketch.ts";
import { flossPickInk } from "../../../fixtures/ink/floss-pick-arrows.ts";

type Drawing = { name: string; space: InkSpace & { size?: [number, number] }; strokes: Stroke[] };
const drawing = (name: string) => (flossPickInk as unknown as Drawing[]).find((d) => d.name === name)!;
const line = (a: { x: number; y: number }, b: { x: number; y: number }, k = 12) => Array.from({ length: k + 1 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / k, y: a.y + ((b.y - a.y) * i) / k }));

describe("the arrow finder (D0353)", () => {
  it("scores the generated set: every arrow kind, and nothing that isn't one", () => {
    const s = scoreArrows((st) => findInkArrows(st));
    // Before D0353 the describer found 54 of 144 and Niulang's reader 81 of 144 (neither knew double arrows); both 132 of 132 non-arrows.
    expect(s.arrows.ok / s.arrows.of, s.failed.join("\n")).toBeGreaterThanOrEqual(0.97);
    expect(s.others.ok, s.failed.join("\n")).toBe(s.others.of);
    expect(arrowCases().length).toBe(276);
  });

  it("reads Ben's floss-pick strokes: two double arrows, a curved arrow and a short one, no arrows in loops or a line", () => {
    const two = findInkArrows(drawing("16-14").strokes);
    expect(two).toHaveLength(2);
    expect(two.map((a) => ({ strokes: a.strokes, double: a.double, curved: a.curved, heads: a.heads }))).toEqual([
      { strokes: [0, 1], double: true, curved: true, heads: ["stroke", "separate"] },
      { strokes: [2, 3], double: true, curved: true, heads: ["stroke", "separate"] },
    ]);
    const singles = findInkArrows(drawing("26-05").strokes);
    expect(singles.map((a) => [a.double, a.curved, compassWord(a.heading)])).toEqual([[false, true, "down-right"], [false, false, "left"]]);
    for (const n of ["33-39", "45-61", "103-94"]) expect(findInkArrows(drawing(n).strokes), n).toEqual([]);
  });

  it("follows a curved shaft's tangent at the tip, not its chord", () => {
    // A quarter-ish bend: starts going right, ends going down.
    const shaft = Array.from({ length: 31 }, (_, i) => { const t = (i / 30) * (Math.PI / 2); return { x: 100 * Math.sin(t), y: 100 - 100 * Math.cos(t) }; });
    const tip = shaft.at(-1)!;
    const head = [...line({ x: tip.x - 12, y: tip.y - 14 }, tip, 5), ...line(tip, { x: tip.x + 12, y: tip.y - 14 }, 5)];
    const [a] = findInkArrows([{ points: shaft, width: 3 }, { points: head, width: 3 }]);
    expect(a).toMatchObject({ curved: true, double: false, strokes: [0, 1] });
    expect(compassWord(a!.heading)).toBe("down");
  });
});

describe("arrows in words (D0353)", () => {
  it("says Ben's drawing as two double arrows, not curves and a circle", () => {
    const d = drawing("16-14");
    const text = describePlace(d.space, d.strokes, { size: { w: d.space.size![0], h: d.space.size![1] } }).text;
    expect(text).toBe("On the 3D view of Floss pick: drew a curved double arrow (up-left–down-right) from the middle to the bottom right; drew a curved double arrow (up-left–down-right) from the left to the middle.");
  });

  it("says where a single arrow goes, and keeps the shape's old fields", () => {
    const s: Stroke = { id: "a", points: [...line({ x: 10, y: 10 }, { x: 250, y: 250 }), ...line({ x: 250, y: 250 }, { x: 230, y: 250 }, 4)], width: 3, color: "red", tool: "pen" };
    const [shape] = inkShapes([s]);
    expect(shape).toMatchObject({ kind: "arrow", from: { x: 10, y: 10 }, strokes: ["a"] });
    expect(shape!.double).toBeUndefined();
    const text = describePlace({ type: "screen" }, [s], { name: "the PDF", size: { w: 300, h: 300 } }).text;
    expect(text).toBe("On the PDF: drew an arrow from the top left to the bottom right.");
  });
});
