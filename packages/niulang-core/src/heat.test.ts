/** Steady heat's arithmetic and words without the programs (Niulang 0261). */
import { describe, expect, it } from "vitest";
import type { TetMesh } from "./strength-fem.ts";
import { elementFaces, parseTemperatures, spreadWatts, spreadWattsInside, wattsHeld, wattsToAir, writeHeatDeck } from "./heat-fem.ts";
import { balanceOf, heatLines, heatMaterialOf, type HeatResult, HeatSetup, parseHeat } from "./heat.ts";

/** One second-order element, legs of 10 mm, its middles in Gmsh's order after CalculiX's (1-2, 2-3, 3-1, 1-4, 2-4, 3-4). */
const P = [[0, 0, 0], [10, 0, 0], [0, 10, 0], [0, 0, 10]], mid = (a: number, b: number) => P[a]!.map((x, k) => (x + P[b]![k]!) / 2);
const mesh: TetMesh = {
  nodes: Float64Array.from([...P, mid(0, 1), mid(1, 2), mid(2, 0), mid(0, 3), mid(1, 3), mid(2, 3)].flat()), tets: Int32Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]),
  tris: Int32Array.from([0, 2, 1, 6, 5, 4, 0, 1, 3, 4, 8, 7]), triSurface: Int32Array.from([1, 2]),
};
const sum = (x: ArrayLike<number>) => Array.from(x).reduce((s, v) => s + v, 0);

describe("the deck and the heat", () => {
  it("CalculiX's face numbers", () => {
    expect(elementFaces(mesh, [0, 1])).toEqual([{ element: 0, face: 1 }, { element: 0, face: 2 }]);
  });
  it("watts spread add up to what was given, on a face and inside", () => {
    const a = new Float64Array(10), b = new Float64Array(10);
    spreadWatts(mesh, [0], 7, a);
    spreadWattsInside(mesh, 3, b);
    expect(sum(a)).toBeCloseTo(7, 9);
    expect(sum(b)).toBeCloseTo(3, 9);
    expect(a[3]).toBe(0);
  });
  it("cooling: area × h × (surface − air), 50 mm² here", () => {
    const share = new Float64Array(10);
    expect(wattsToAir(mesh, [1], 2, 5, new Float64Array(10).fill(15), share)).toBeCloseTo(50 * 2 * 10, 6);
    expect(sum(share)).toBeCloseTo(1000, 6);
  });
  it("only numbers go in; every entry has its card", () => {
    const d = writeHeatDeck({ mesh, conductivity: 0.167, watts: Float64Array.from({ length: 10 }, (_, i) => (i === 3 ? 2 : 0)), fixed: [{ points: [0, 1], at: 0 }], air: [{ tris: [1], h: 1e-5, at: 20 }] });
    expect(d).toContain("*HEAT TRANSFER, STEADY STATE");
    expect(d).toMatch(/\*CFLUX\n4,11,2\.0+e\+0\n\*FILM\n1,F2,2\.0+e\+1,1\.0+e-5\n/);
    expect(d).toMatch(/\*BOUNDARY\nHELD1,11,11,0/);
  });
  it("reads the heat of a face kept at a temperature, and adds what goes straight through its points", () => {
    const dat = " total heat generation for set HELD1 and time  0.1000000E+01\n\n       -1.000000E+00\n\n total heat generation for set HELD2 and time  0.1000000E+01\n\n        3.000000E+00\n";
    expect(wattsHeld(dat, [{ points: [0], at: 0 }, { points: [1], at: 0 }], [0.25, 0], [0, 0.5])).toEqual([-1.25, 3.5]);
    expect(() => wattsHeld("", [{ points: [0], at: 0 }], [0], [0])).toThrow(/didn't say/);
    expect(() => parseTemperatures("nothing", 1)).toThrow(/no temperatures/);
  });
});

describe("what is stored and said", () => {
  it("nothing is filled in: no conductivity where the material's isn't known", () => {
    expect(heatMaterialOf({ material: "aluminium" })).toMatchObject({ conductivity: 167 });
    expect(heatMaterialOf({ material: "steel" }).conductivity).toBeUndefined();
    expect(heatMaterialOf({}).conductivity).toBeUndefined();
    expect(heatMaterialOf({ material: "steel" }, { value: 45, from: "its data sheet" })).toMatchObject({ conductivity: 45, source: "given for this part (its data sheet)" });
  });
  it("nor a specific heat, and each says where it is from", () => {
    expect(heatMaterialOf({ material: "aluminium" })).toMatchObject({ capacity: 896, density: 2.7 });
    expect(heatMaterialOf({ material: "aluminium" }).capacitySource).toMatch(/FreeCAD Aluminum-6061-T6/);
    expect(heatMaterialOf({ material: "petg" }).capacity).toBeUndefined();
    expect(heatMaterialOf({ material: "petg" }, undefined, { value: 1200, from: "its data sheet" })).toMatchObject({ capacity: 1200, capacitySource: "given for this part (its data sheet)" });
  });
  it("the file's version", () => {
    const s = HeatSetup.parse({ id: "heat-b", kind: "heat", schemaVersion: 2, body: "b" });
    expect(parseHeat(s)).toEqual(s);
    expect(parseHeat({ ...s, schemaVersion: 1 })).toEqual(s); // one from before, without the time
    expect(() => parseHeat({ ...s, schemaVersion: 3 })).toThrow(/isn't known here/);
    expect(() => HeatSetup.parse({ ...s, sources: [{ id: "x", watts: 0 }] })).toThrow();
  });
  it("the answer: hottest, coldest, thermal resistance, the balance", () => {
    const pass = (hot: number, into = 10) => ({ size: 1, points: 1, elements: 1, into, hottest: { celsius: hot, at: [1, 2, 3] as [number, number, number] }, coldest: { celsius: 25, at: [0, 0, 0] as [number, number, number] } });
    const r: HeatResult = { schemaVersion: 1, body: "b", at: "", by: "Ben", madeFrom: { step: "", setup: "" }, passes: [pass(44.9), pass(45)], flows: [{ id: "a", words: "at the top", watts: 10 }, { id: "b", words: "through the foot", watts: -9.99 }], sink: 25, watts: 10, material: { source: "" }, field: "", programs: "", notes: [] };
    const t = heatLines(r).join("\n");
    expect(t).toContain("Hottest: 45 °C at (1, 2, 3). Coldest: 25 °C at (0, 0, 0).");
    expect(t).toContain("For each watt the hottest place gets 2 °C warmer than the 25 °C it is cooled by");
    expect(t).toContain("Heat in: 10 W (10 W at the top). Heat out: 9.99 W (9.99 W through the foot).");
    expect(t).not.toContain("not settled");
    expect(heatLines({ ...r, passes: [pass(40), pass(45)] }).join()).toContain("not settled");
    expect(heatLines({ ...r, passes: [pass(45, 9), pass(45)] }).join()).toContain("It moved the heat going through by 10 %: not settled");
    expect(heatLines(r, "the part has changed")[0]).toContain("OUT OF DATE");
    expect(t).toMatch(/contact between parts isn't counted, so a chip on it is hotter than the hottest place shown/);
    const once = heatLines({ ...r, passes: [pass(45)], notes: ["Only one mesh was solved.", "Another note."] }, "the part has changed");
    expect(once[1]).toBe("Only one mesh was solved.");
    expect(once.filter((x) => x.startsWith("Only one mesh"))).toHaveLength(1);
    expect(balanceOf(r.flows).off).toBeCloseTo(0.001, 6);
  });
});
