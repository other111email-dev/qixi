/** A heat result at a place, as a temperature sensor's source (Qixi Q0071). */
import { describe, expect, it } from "vitest";
import { celsiusAt, heatAt } from "./heat-at.ts";

// A 10 × 10 mm square in two triangles, 20 °C along x = 0 and 40 °C along x = 10.
const field = { position: [0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0], index: [0, 1, 2, 0, 2, 3], celsius: [20, 40, 40, 20] };
const view = (o: object) => ({ bodyTitle: "Heatsink", result: {}, ...o });

describe("a heat result as a source", () => {
  it("gives the temperature on the surface nearest to the place", () => {
    expect(celsiusAt(field, [5, 3, 0])).toEqual({ celsius: 30, off: 0 });
    expect(celsiusAt(field, [2.5, 7, 4]).celsius).toBeCloseTo(25, 9);
    expect(celsiusAt(field, [2.5, 7, 4]).off).toBeCloseTo(4, 9);
    expect(celsiusAt(field, [15, 5, 0])).toEqual({ celsius: 40, off: 5 });
  });

  it("is one steady value with its origin in words, and never an old or a missing answer", async () => {
    const at = (v: object, f: object = { field }) => heatAt(async (m) => (m === "heat.get" ? view(v) : f))({ kind: "result", of: "heat", cell: "sink", at: [5, 3, 1] });
    const r = await at({});
    expect(r).toMatchObject({ t: [0], y: [30] });
    expect(r.words).toBe("the heat simulation of Heatsink, 30 °C on its surface at (5, 3, 1) mm, 1.0 mm from the place given; steady, so it doesn't change while this runs");
    await expect(at({ result: undefined })).rejects.toThrow(/Heatsink hasn't been run yet/);
    await expect(at({ stale: "the shape changed" })).rejects.toThrow(/out of date \(the shape changed\): run it again/);
    await expect(at({}, { why: "the colours aren't kept" })).rejects.toThrow(/aren't kept/);
  });
});
