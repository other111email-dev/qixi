// Hole sizes (batch 19 item 2, Niulang D0150).
import { describe, expect, it } from "vitest";
import { holeSpec } from "./holes.ts";

describe("holeSpec", () => {
  it("ISO 273 clearances: M3 fine / normal / coarse 3.2 / 3.4 / 3.6, M4 normal 4.5", () => {
    expect(["fine", "normal", "coarse"].map((f) => holeSpec("M3", "simple", f as "fine").diameter)).toEqual([3.2, 3.4, 3.6]);
    expect(holeSpec("M4", "simple").diameter).toBe(4.5);
  });
  it("tapped M3: ISO 2306 tap drill 2.5 and the thread; counterbore M3 Ø6.5 × 3.4 (ISO 4762 k 3 + 0.4)", () => {
    expect(holeSpec("M3", "tapped")).toMatchObject({ diameter: 2.5, thread: "M3" });
    expect(holeSpec("M3", "counterbore")).toMatchObject({ diameter: 3.4, counterbore: { diameter: 6.5, depth: 3.4 } });
  });
  it("heat-set insert M3: Ø4 × 6.5; none for M10, said so", () => {
    expect(holeSpec("M3", "insert")).toMatchObject({ diameter: 4, depth: 6.5 });
    expect(() => holeSpec("M10", "insert")).toThrow(/no heat-set insert size for M10/);
  });
});
