import { describe, expect, it } from "vitest";
import { anyOnScreen, cardBox, cardShift, dodge, edgeSpot, middleOf } from "./edge-marker.tsx";

describe("edge marker (Q0044: showing never moves the view)", () => {
  it("nothing to point at while the target is on screen", () => {
    expect(edgeSpot({ x: 10, y: 10 }, 800, 600)).toBeUndefined();
    expect(edgeSpot({ x: 800, y: 600 }, 800, 600)).toBeUndefined();
  });
  it("points along the line from the centre, on the edge it leaves through, a margin in", () => {
    const r = edgeSpot({ x: 2000, y: 300 }, 800, 600, 20)!;
    expect(r).toMatchObject({ x: 780, y: 300, side: "right", angle: 0 });
    const l = edgeSpot({ x: -400, y: 300 }, 800, 600, 20)!;
    expect(l).toMatchObject({ x: 20, y: 300, side: "left" });
    const t = edgeSpot({ x: 400, y: -1000 }, 800, 600, 20)!;
    expect(t).toMatchObject({ x: 400, y: 20, side: "top" });
    const b = edgeSpot({ x: 400, y: 5000 }, 800, 600, 20)!;
    expect(b).toMatchObject({ x: 400, y: 580, side: "bottom" });
    expect(b.angle).toBeCloseTo(Math.PI / 2);
  });
  it("a corner target lands on the nearer edge, inside the window", () => {
    const c = edgeSpot({ x: 1200, y: 1300 }, 800, 600, 20)!;
    expect(c.side).toBe("bottom");
    expect(c.x).toBeGreaterThan(400);
    expect(c.x).toBeLessThanOrEqual(780);
    expect(c.y).toBeCloseTo(580);
  });
  it("fixABV: the card hangs inward and, near a corner, toward the middle, so it stays inside the window", () => {
    expect(cardShift("right", 0.5)).toBe("translate(-100%, -50%)");
    expect(cardShift("right", 0.05)).toBe("translate(-100%, 0)");
    expect(cardShift("left", 0.95)).toBe("translate(0, -100%)");
    expect(cardShift("top", 0.02)).toBe("translate(0, 0)");
    expect(cardShift("top", 0.98)).toBe("translate(-100%, 0)");
    expect(cardShift("bottom", 0.5)).toBe("translate(-50%, -100%)");
  });
  it("fixABV: the marker slides along its edge clear of the window's cards, and stays put when nothing is in the way", () => {
    const area = { x: 0, y: 0, w: 800, h: 600 };
    const card = { w: 120, h: 26 };
    const spot = { side: "right" as const, x: 782, y: 150, angle: -0.3 };
    // Nothing in the way: where it was.
    expect(dodge(spot, card, area, [])).toMatchObject({ x: 782, y: 150 });
    // The info card at the top right (y 10..290): below it, the nearest clear place.
    const info = { x: 430, y: 10, w: 360, h: 280 };
    const d = dodge(spot, card, area, [info]);
    expect(d.x).toBe(782);
    const box = cardBox(d.side, d.along, d.x, d.y, card.w, card.h);
    expect(box.y).toBeGreaterThanOrEqual(info.y + info.h);
    expect(box.y + box.h).toBeLessThanOrEqual(600);
    // Nowhere clear: where it was (drawn under the card then, never over it).
    expect(dodge(spot, card, area, [{ x: 0, y: 0, w: 800, h: 600 }])).toMatchObject({ x: 782, y: 150 });
    // A bottom edge marker slides sideways.
    const b = dodge({ side: "bottom" as const, x: 60, y: 582, angle: 2 }, card, area, [{ x: 0, y: 540, w: 200, h: 60 }]);
    expect(b.y).toBe(582);
    expect(cardBox(b.side, b.along, b.x, b.y, card.w, card.h).x).toBeGreaterThanOrEqual(200);
  });
  it("no window, no spot; a bad point, no spot", () => {
    expect(edgeSpot({ x: 2000, y: 0 }, 0, 600)).toBeUndefined();
    expect(edgeSpot({ x: NaN, y: 0 }, 800, 600)).toBeUndefined();
  });
  it("several points: any on screen means shown; the middle is pointed at otherwise", () => {
    expect(anyOnScreen([{ x: -10, y: 5 }, { x: 5, y: 5 }], 100, 100)).toBe(true);
    expect(anyOnScreen([{ x: -10, y: 5 }, { x: 500, y: 5 }], 100, 100)).toBe(false);
    expect(middleOf([{ x: 0, y: 0 }, { x: 10, y: 20 }])).toEqual({ x: 5, y: 10 });
    expect(middleOf([])).toBeUndefined();
  });
});
