/**
 * The JLCCNC sheet metal technology (batch 27 e14, Qixi Q0010, Niulang D0225): it loads with its gaps, gives a base
 * flange its bend radius by thickness (inner = outer − thickness), keeps a feature's own radius, and the first DFM
 * check finds small holes, holes too close, a narrow U, a part too long and a thickness the shop doesn't offer.
 */
import { describe, expect, it } from "vitest";
import { baseFlangeRadius, JLCCNC_SHEET_METAL, readSheetMetalTechnology, sheetMetalDfm, sheetThicknesses, sheetUs, techBendRadius } from "./sheet-metal-tech.ts";
import { parseFeature } from "./features.ts";
import { baseFlange } from "./sheet-metal.ts";
import { parseSketch } from "./sketch.ts";

const T = JLCCNC_SHEET_METAL;

describe("e14: JLCCNC sheet metal technology", () => {
  it("loads, lists its materials and thicknesses, and its gaps; every value cites a source", () => {
    expect(T.kind).toBe("sheet-metal");
    expect(T.sheetMetal.materials.map((m) => m.id)).toEqual(["aluminium-5052", "stainless-201", "stainless-304", "cold-rolled-steel", "galvanized-steel"]);
    expect(sheetThicknesses(T)).toEqual([0.5, 0.8, 1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6]);
    expect(T.sheetMetal.gaps.map((g) => g.id)).toEqual(expect.arrayContaining(["k-factor", "flange-min-length", "hole-to-edge", "max-width", "bend-radius-0.8"]));
    for (const r of T.sheetMetal.rules) expect(r.cite?.source).toMatch(/^[A-E]$/);
    expect(() => readSheetMetalTechnology({ ...T, sheetMetal: { ...T.sheetMetal, rules: [{ id: "x", check: "max-length", max: 1, why: "w", cite: { source: "Z" } }] } })).toThrow(/source "Z"/);
    expect(() => readSheetMetalTechnology({ ...T, kind: "pcb" })).toThrow(/not sheet metal/);
  });

  it("1.5 mm aluminium: inner radius 1.25 mm from the table; 0.8 mm has no row", () => {
    expect(techBendRadius(T, 1.5)).toMatchObject({ inner: 1.25, outer: 2.75 });
    expect(techBendRadius(T, 0.8)).toBeUndefined();
    expect(baseFlangeRadius({ thickness: 1.5, technology: T.id }, T)).toMatchObject({ radius: 1.25, radiusFrom: "technology" });
    expect(baseFlangeRadius({ thickness: 0.8, technology: T.id }, T)).toMatchObject({ radius: 1, radiusFrom: "default" });
    expect(baseFlangeRadius({ thickness: 1.5, technology: T.id }, T).kFactorWhy).toMatch(/no K-factor/);
  });

  it("a feature with its own radius keeps it; a part with no technology is as before", () => {
    expect(baseFlangeRadius({ thickness: 1.5, radius: 3, technology: T.id }, T)).toMatchObject({ radius: 3, radiusFrom: "feature" });
    expect(baseFlangeRadius({ thickness: 1.5 }, undefined)).toMatchObject({ radius: 1, radiusFrom: "default" });
    // A v11 base flange without a radius reads as the old default (1); a v12 one may leave it out.
    expect(parseFeature({ id: "b", kind: "feature", schemaVersion: 11, feature: "base-flange", title: "B", body: "x", sketch: "s", thickness: 2 })).toMatchObject({ radius: 1 });
    expect((parseFeature({ id: "b", kind: "feature", schemaVersion: 12, feature: "base-flange", title: "B", body: "x", sketch: "s", thickness: 1.5, technology: T.id, material: "aluminium-5052" }) as { radius?: number }).radius).toBeUndefined();
  });

  it("DFM: a 0.6 mm hole in 2 mm sheet, two holes 0.5 mm apart, a 900 mm part, a U too narrow, a thickness not offered", () => {
    const f = sheetMetalDfm(T, { thickness: 2, material: "aluminium-5052", holes: [{ center: [10, 10], diameter: 0.6 }], flatSize: [100, 50] });
    expect(f.map((x) => x.rule)).toEqual(["hole-min-diameter"]);
    expect(f[0]!.message).toMatch(/0\.6 mm hole is smaller than 1 mm/);
    expect(f[0]!.source).toMatch(/jlccnc-sheet-metal: C §2\.5/);
    const close = sheetMetalDfm(T, { thickness: 2, holes: [{ center: [0, 0], diameter: 3 }, { center: [3.5, 0], diameter: 3 }] });
    expect(close.map((x) => x.rule)).toEqual(["hole-spacing"]);
    expect(close[0]!.message).toMatch(/0\.5 mm apart/);
    expect(sheetMetalDfm(T, { thickness: 2, flatSize: [900, 40] }).map((x) => x.rule)).toEqual(["max-length"]);
    expect(sheetMetalDfm(T, { thickness: 3, us: [{ width: 15, panel: "p" }] }).map((x) => x.message)).toEqual(["a U 15 mm wide in 3 mm sheet, under 18 mm"]);
    expect(sheetMetalDfm(T, { thickness: 1.5, us: [{ width: 5, panel: "p" }] })).toEqual([]); // no row for 1.5 mm: not checked
    expect(sheetMetalDfm(T, { thickness: 1.6, material: "aluminium-5052" }).map((x) => x.rule)).toEqual(["thickness-offered"]);
    expect(sheetMetalDfm(T, { thickness: 2, material: "copper" })[0]!.message).toMatch(/material "copper" isn't offered/);
    expect(sheetMetalDfm(T, { thickness: 2, holes: [{ center: [0, 0], diameter: 2 }, { center: [10, 0], diameter: 2 }], flatSize: [200, 100] })).toEqual([]);
  });

  it("finds a U: an open three-line base flange (bends chained) and a plate with two flanges; a Z isn't one", () => {
    const sk = (pts: [number, number][]) => parseSketch({ id: "s", elements: pts.slice(1).map((p, i) => ({ id: `l${i}`, type: "line", from: pts[i]!, to: p })) });
    const bf = (pts: [number, number][], t: number) => baseFlange({ id: "bf", thickness: t, radius: 1, kFactor: 0.4, length: 30, midplane: false, reversed: false, flip: false }, sk(pts)).model;
    // A 3 mm U, 10 mm across between the sketch lines: the gap between the legs' facing faces is under 18 mm.
    const u = sheetUs(bf([[0, 40], [0, 0], [10, 0], [10, 40]], 3));
    expect(u).toHaveLength(1);
    expect(u[0]!.width).toBeGreaterThan(0);
    expect(u[0]!.width).toBeLessThanOrEqual(10);
    expect(sheetMetalDfm(T, { thickness: 3, us: u }).map((x) => x.rule)).toEqual(["u-min-width"]);
    // A wide one passes; a Z (legs going opposite ways) is no U.
    expect(sheetMetalDfm(T, { thickness: 3, us: sheetUs(bf([[0, 40], [0, 0], [40, 0], [40, 40]], 3)) })).toEqual([]);
    expect(sheetUs(bf([[0, 40], [0, 0], [10, 0], [10, -40]], 3))).toEqual([]);
  });

});
