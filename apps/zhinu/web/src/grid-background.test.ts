/** The optional grid behind the schematic and the 2D layout (batch 26 d15, D0471). */
import { describe, expect, it } from "vitest";
import { drawGridBackground, gridStep, layoutGrid, schematicGrid } from "./grid-background.ts";

/** A canvas stand-in that counts what is drawn. */
function fakeCtx() {
  const n = { dots: 0, lines: 0 };
  const ctx = {
    save() {}, restore() {}, beginPath() {}, stroke() {},
    fillRect() { n.dots++; },
    moveTo() { n.lines++; },
    lineTo() {},
    set fillStyle(_v: string) {}, set strokeStyle(_v: string) {}, set lineWidth(_v: number) {},
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, n };
}

describe("grid background", () => {
  it("uses the snap grid when there's room, thins out when zoomed out, draws nothing when too dense", () => {
    expect(gridStep(1.27, 10)).toBe(1.27); // 12.7 px apart
    expect(gridStep(1.27, 4)).toBeCloseTo(2.54); // 5 px → every second dot
    expect(gridStep(1.27, 1)).toBeCloseTo(12.7);
    expect(gridStep(1.27, 0.01)).toBeUndefined();
    expect(gridStep(1, 0)).toBeUndefined();
    expect(gridStep(1, Number.NaN)).toBeUndefined();
  });

  it("covers the canvas, with major lines once they're far enough apart", () => {
    const { ctx, n } = fakeCtx();
    // 400 × 300 px at 10 px/mm, origin at the corner: 1.27 mm dots → 32 × 24-ish.
    drawGridBackground(ctx, { x: 0, y: 0 }, 10, 10, 400, 300, schematicGrid());
    expect(n.dots).toBeGreaterThan(700);
    expect(n.dots).toBeLessThan(900);
    expect(n.lines).toBeGreaterThan(0); // 25.4 mm = 254 px apart
  });

  it("handles the layout's flipped y and never draws an endless number of dots", () => {
    const a = fakeCtx();
    drawGridBackground(a.ctx, { x: 200, y: 150 }, 8, -8, 400, 300, layoutGrid());
    expect(a.n.dots).toBeGreaterThan(1000);
    const b = fakeCtx();
    drawGridBackground(b.ctx, { x: 0, y: 0 }, 9, 9, 20_000, 20_000, layoutGrid());
    expect(b.n.dots).toBeLessThanOrEqual(42_000);
    const c = fakeCtx();
    drawGridBackground(c.ctx, { x: 0, y: 0 }, 10, 10, 0, 0, layoutGrid()); // a hidden window
    expect(c.n.dots).toBe(0);
  });
});
