import { describe, expect, it } from "vitest";
import { distanceToStroke, inkColor, thin } from "./draw.ts";

describe("ink helpers (D0073)", () => {
  it("thins close points but keeps the stroke's ends", () => {
    const pts = [0, 0.1, 0.2, 1, 1.05, 2].map((x) => ({ x, y: 0 }));
    expect(thin(pts, 0.5).map((p) => p.x)).toEqual([0, 1, 2]);
    expect(thin([{ x: 0, y: 0 }], 1)).toEqual([{ x: 0, y: 0 }]);
  });

  it("measures how far a point is from a stroke (for the eraser)", () => {
    const s = { points: [{ x: 0, y: 0 }, { x: 10, y: 0 }] };
    expect(distanceToStroke({ x: 5, y: 3 }, s)).toBeCloseTo(3);
    expect(distanceToStroke({ x: 13, y: 4 }, s)).toBeCloseTo(5);
    expect(distanceToStroke({ x: 1, y: 1 }, { points: [{ x: 0, y: 0 }] })).toBeCloseTo(Math.SQRT2);
  });

  it("maps theme tokens and passes CSS colours through", () => {
    expect(inkColor("ink", true)).not.toBe(inkColor("ink", false));
    expect(inkColor("#123456", false)).toBe("#123456");
  });
});
