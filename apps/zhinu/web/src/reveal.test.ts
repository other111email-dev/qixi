/** Bringing the Library view's form or a cell's view into a small window (batch 11 item 5, reveal.ts). */
import { describe, expect, it } from "vitest";
import { revealScroll } from "./reveal.ts";

// An 800×600 window's Library tile: the view's visible box starts at y = 100 and is 400 px tall, scrolled to the top.
const view = { top: 100, height: 400, scrollTop: 0 };

describe("revealScroll (batch 11 item 5)", () => {
  it("leaves it alone when enough already shows", () => {
    expect(revealScroll(view, { top: 150, height: 200 })).toBeUndefined();
    expect(revealScroll(view, { top: 300, height: 600 }, 160)).toBeUndefined(); // 200 px of a cell's view already show
  });

  it("the Add to library form below the columns: its top to the view's top when it's taller than the view", () => {
    // The form starts 420 px down (below the 400 px box) and is 700 px tall: after scrolling its top is 4 px into the box.
    const to = revealScroll(view, { top: 520, height: 700 })!;
    expect(to).toBe(416);
    expect(520 - to - view.top).toBe(4);
  });

  it("a short form below: just far enough that all of it shows", () => {
    const to = revealScroll(view, { top: 520, height: 200 })!;
    const top = 520 - to - view.top; // where its top lands in the box
    expect(top).toBeGreaterThanOrEqual(0);
    expect(top + 200).toBeLessThanOrEqual(view.height);
  });

  it("a picked cell's view: only 160 px of it in, so the columns stay partly in sight", () => {
    const to = revealScroll(view, { top: 560, height: 600 }, 160)!;
    const top = 560 - to - view.top;
    expect(view.height - top).toBeGreaterThanOrEqual(160);
    expect(top).toBeGreaterThan(200); // most of the box still shows the columns
  });

  it("scrolled past it (its top above the box): back up to it, never below 0", () => {
    expect(revealScroll({ ...view, scrollTop: 300 }, { top: 40, height: 200 })).toBe(236);
    expect(revealScroll({ ...view, scrollTop: 10 }, { top: 40, height: 200 })).toBe(0);
  });
});
