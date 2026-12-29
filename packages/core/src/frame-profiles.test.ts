import { describe, expect, it } from "vitest";
import { FRAME_PROFILES, frameProfile, sectionArea, sectionBox, sectionOutline } from "./frame-profiles.ts";
import { hardwareModel, keyDims, standardHardwareLibrary } from "./fasteners.ts";
import { pathPoints } from "./gear-teeth.ts";
import { cellPoint } from "./cell-output.ts";

describe("frame profiles (Niulang 0254)", () => {
  it("draws every tube and angle with the area its standard publishes", () => {
    for (const k of FRAME_PROFILES.filter((p) => p.kind !== "t-slot")) for (const r of k.sizes) {
      // Published to three figures: half of the last one, and a hair for the arithmetic.
      const half = r.area! >= 10 ? 0.051 : 0.0051;
      expect(Math.abs(sectionArea(r.section) / 100 - r.area!), `${k.cell} ${r.size}: drawn ${sectionArea(r.section) / 100}, published ${r.area}`).toBeLessThan(half);
    }
  });
  it("a T-slot's drawn section is heavier than the maker's, never lighter", () => {
    for (const r of frameProfile("TSlotProfile").sizes) if (r.area) expect(sectionArea(r.section) / 100).toBeGreaterThan(r.area);
  });
  it("says which rows weren't confirmed in the standard", () => {
    expect(FRAME_PROFILES.flatMap((k) => k.sizes.filter((s) => s.note).map((s) => s.size))).toEqual(["40x40x4", "50x50x5"]);
    const c = standardHardwareLibrary().cells["AngleBar"]!, m = hardwareModel(c, { size: "40x40x4", length: "500" })!;
    expect(m.generator.run(m.inputs as never).about).toMatch(/not confirmed/);
  });
  it("every outline closes and stays in its box", () => {
    for (const k of FRAME_PROFILES) for (const r of k.sizes) {
      const o = sectionOutline(r.section), [w, h] = sectionBox(r.section);
      for (const p of [o.outer, ...o.holes]) {
        const end = p.segs.at(-1)!.to;
        expect(Math.hypot(end[0] - p.from[0], end[1] - p.from[1])).toBeLessThan(1e-9);
        for (const [x, y] of pathPoints(p, 8)) { expect(Math.abs(x)).toBeLessThan(w / 2 + 1e-9); expect(Math.abs(y)).toBeLessThan(h / 2 + 1e-9); }
      }
    }
  });
  it("finds a size however it is written, and says what there is", () => {
    expect(frameProfile("square-tube", "40 × 40 × 2.6").row.size).toBe("40x40x2.6");
    expect(() => frameProfile("SquareTube", "41x41x2")).toThrow(/40x40x2.6/);
    expect(() => frameProfile("Beam")).toThrow(/SquareTube/);
  });
  it("is a cell of the standard hardware with its sizes as the cell's table, and makes a single bar", () => {
    const lib = standardHardwareLibrary();
    for (const k of FRAME_PROFILES) {
      const c = lib.cells[k.cell]!;
      expect(c.table!.rows.map((r) => r.values["size"])).toEqual(k.sizes.map((s) => s.size));
      expect(cellPoint(c, { size: k.dflt, length: "500" }).check.ok).toBe(true);
      const m = hardwareModel(c, { size: k.dflt, length: "500" })!;
      const recipe = m.generator.run(m.inputs as never);
      expect(recipe.steps).toHaveLength(1);
      expect(recipe.steps[0]!.length).toBe(500);
      expect(keyDims(recipe).map((d) => d.name)).toContain("length");
    }
  });
});
