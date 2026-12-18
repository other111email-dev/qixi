/** Zhinü's stroke font (D0417): glyph coverage, and texts laid out where KiCad 9.0.8 puts them. */
import { describe, expect, it } from "vitest";
import { keepUpright } from "./layout/commands.ts";
import { knockoutBox, layoutStrokeText, strokeFontCovers, strokeGlyph, textDrawRotation, textPenWidth, type FontPt, type StrokeText } from "./stroke-font.ts";

const box = (strokes: FontPt[][]) => {
  const ps = strokes.flat();
  return { x0: Math.min(...ps.map((p) => p.x)), x1: Math.max(...ps.map((p) => p.x)), y0: Math.min(...ps.map((p) => p.y)), y1: Math.max(...ps.map((p) => p.y)) };
};
const T = (t: Partial<StrokeText>): StrokeText => ({ text: "R1", at: { x: 10, y: 20 }, size: 1, ...t });

describe("glyphs", () => {
  it("every printable ASCII character and ° ± µ Ω has its own glyph inside the grid; others draw as ?", () => {
    for (let c = 0x20; c < 0x7f; c++) {
      const ch = String.fromCharCode(c);
      expect(strokeFontCovers(ch), ch).toBe(true);
      const g = strokeGlyph(ch);
      expect(g.advance, ch).toBeGreaterThan(0);
      if (ch !== " ") expect(g.strokes.length, ch).toBeGreaterThan(0);
      for (const p of g.strokes.flat()) {
        expect(p.x, ch).toBeGreaterThanOrEqual(0);
        expect(p.x, ch).toBeLessThanOrEqual(g.advance);
        expect(p.y, ch).toBeGreaterThanOrEqual(-7.01);
        expect(p.y, ch).toBeLessThanOrEqual(24.01);
      }
    }
    for (const ch of "°±µΩ") expect(strokeFontCovers(ch)).toBe(true);
    expect(strokeFontCovers("中")).toBe(false);
    expect(strokeGlyph("中")).toBe(strokeGlyph("?"));
  });

  it("capitals and digits span the cap height (0 to 21 units); digits share one advance", () => {
    for (const ch of "EHT0123456789") {
      const ys = strokeGlyph(ch).strokes.flat().map((p) => p.y);
      expect(Math.min(...ys), ch).toBeCloseTo(0, 0);
      expect(Math.max(...ys), ch).toBeCloseTo(21, 0);
    }
    expect(new Set([..."0123456789"].map((c) => strokeGlyph(c).advance)).size).toBe(1);
  });
});

describe("layout (KiCad 9.0.8 font.cpp, stroke_font.cpp, eda_text.cpp)", () => {
  it("pen: thickness, else width / 8 (bold / 5), at most a quarter of the size", () => {
    expect(textPenWidth(T({ thickness: 0.15 }))).toBeCloseTo(0.15);
    expect(textPenWidth(T({}))).toBeCloseTo(0.125);
    expect(textPenWidth(T({ bold: true }))).toBeCloseTo(0.2);
    expect(textPenWidth(T({ size: 0.5, thickness: 0.3 }))).toBeCloseTo(0.125);
  });

  it("a centred text: centred on its position, caps 0.952 × size high, baseline 0.415 × size below (less the pen fudge)", () => {
    const l = layoutStrokeText(T({ text: "HOH", thickness: 0.15 }));
    const b = box(l.strokes);
    expect((b.x0 + b.x1) / 2).toBeCloseTo(10, 6);
    const base = 20 + 1 - 0.15 * 0.052 - 1.17 / 2;
    expect(b.y1).toBeCloseTo(base + 1 / 21, 6); // H sits on the baseline (0 units), O as well
    expect(b.y0).toBeCloseTo(base - 20 / 21, 6);
  });

  it("left / right and top / bottom justification", () => {
    const pen = 0.15;
    const left = box(layoutStrokeText(T({ thickness: pen, justify: ["left", "top"] })).strokes);
    // Left: the first glyph's cell starts pen / 1.52 right of the position (R's ink 3 units in).
    expect(left.x0).toBeCloseTo(10 + pen / 1.52 + 3 / 21, 6);
    // Top: the baseline is size below (less the fudge): the cap top 0.048 × size below the position.
    expect(left.y0).toBeCloseTo(20 + 1 - pen * 0.052 - 20 / 21, 6);
    const right = box(layoutStrokeText(T({ thickness: pen, justify: ["right", "bottom"] })).strokes);
    expect(right.x1).toBeLessThan(10 - pen / 1.52);
    expect(right.y1).toBeCloseTo(20 + 1 - pen * 0.052 - 1.17 + 1 / 21, 6);
  });

  it("turned about the position counter-clockwise (y down); mirrored about the position's x", () => {
    const flat = layoutStrokeText(T({}));
    const turned = layoutStrokeText(T({ rotation: 90 }));
    flat.strokes.flat().forEach((p, i) => {
      const q = turned.strokes.flat()[i]!;
      // (dx, dy) → (dy, −dx) on a y-down screen.
      expect(q.x - 10).toBeCloseTo(p.y - 20, 6);
      expect(q.y - 20).toBeCloseTo(-(p.x - 10), 6);
    });
    const mirrored = layoutStrokeText(T({ mirrored: true }));
    flat.strokes.flat().forEach((p, i) => expect(mirrored.strokes.flat()[i]!.x - 10).toBeCloseTo(-(p.x - 10), 6));
  });

  it("a footprint's text is kept upright when drawn (into (−90°, 90°]) unless unlocked; a board text keeps its angle", () => {
    expect(textDrawRotation(T({ rotation: 180, keepUpright: true }))).toBe(0);
    expect(textDrawRotation(T({ rotation: 270, keepUpright: true }))).toBe(90);
    expect(textDrawRotation(T({ rotation: -90, keepUpright: true }))).toBe(90);
    expect(textDrawRotation(T({ rotation: 225 }))).toBe(225);
    // Turning a part turns an unlocked text with it without flipping (PCB_TEXT::KeepUpright returns at once).
    const g = { type: "text" as const, at: { x: 0, y: 0 }, text: "C7", size: 400_000, rotation: 225, mirrored: true, unlocked: true };
    // …only its angle goes back to (−180, 180] (review b22-review-zhinu: 340 was exported to .kicad_pcb).
    expect(keepUpright(g)).toEqual({ ...g, rotation: -135 });
    expect(keepUpright({ ...g, rotation: 340 }).rotation).toBe(-20);
    expect(keepUpright({ ...g, unlocked: undefined }).rotation).toBe(45);
  });

  it("several lines: 1.68 × 0.9583 × size apart, the block centred; a last empty line is dropped", () => {
    const one = box(layoutStrokeText(T({ text: "AB" })).strokes);
    const two = layoutStrokeText(T({ text: "AB\nAB" }));
    const b = box(two.strokes);
    const gap = 1.68 * 0.9583;
    expect(b.y0).toBeCloseTo(one.y0 - gap / 2, 6);
    expect(b.y1).toBeCloseTo(one.y1 + gap / 2, 6);
    expect(layoutStrokeText(T({ text: "AB\n" })).strokes).toEqual(layoutStrokeText(T({ text: "AB" })).strokes);
  });

  it("markup: ~{RST} has a bar 1.23 × size above the baseline; _{x} is smaller and lower", () => {
    const plain = layoutStrokeText(T({ text: "RST", justify: ["left"] }));
    const barred = layoutStrokeText(T({ text: "~{RST}", justify: ["left"] }));
    expect(barred.strokes.length).toBe(plain.strokes.length + 1);
    const bar = barred.strokes.at(-1)!;
    const base = 20 + 1 - 0.125 * 0.052 - 1.17 / 2;
    expect(bar[0]!.y).toBeCloseTo(base - 1.23, 6);
    expect(bar[1]!.y).toBeCloseTo(base - 1.23, 6);
    const sub = box(layoutStrokeText(T({ text: "_{2}", justify: ["left"] })).strokes);
    const full = box(layoutStrokeText(T({ text: "2", justify: ["left"] })).strokes);
    expect(sub.y1 - sub.y0).toBeCloseTo((full.y1 - full.y0) * 0.8, 6);
    expect(sub.y1).toBeGreaterThan(full.y1);
    // An unclosed opener is plain text.
    expect(layoutStrokeText(T({ text: "~{A" })).strokes.length).toBeGreaterThan(layoutStrokeText(T({ text: "A" })).strokes.length);
  });

  it("knockout box: the strokes and their pen inside, max(pen / 2, size / 9) more around (gr_text.h GetKnockoutTextMargin)", () => {
    const t = T({ thickness: 0.15, rotation: 30 });
    const laid = layoutStrokeText(t);
    const corners = knockoutBox(t, laid);
    expect(corners).toHaveLength(4);
    // In the text's frame the box is the strokes' box grown by pen / 2 + 1 / 9.
    const rot = (30 * Math.PI) / 180;
    const back = (p: FontPt) => ({ x: (p.x - 10) * Math.cos(rot) - (p.y - 20) * Math.sin(rot), y: (p.x - 10) * Math.sin(rot) + (p.y - 20) * Math.cos(rot) });
    const s = box([laid.strokes.flat().map(back)]), k = box([corners.map(back)]);
    expect(s.x0 - k.x0).toBeCloseTo(0.075 + 1 / 9, 6);
    expect(k.y1 - s.y1).toBeCloseTo(0.075 + 1 / 9, 6);
  });
});
