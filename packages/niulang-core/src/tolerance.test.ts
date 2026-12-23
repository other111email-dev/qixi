import { describe, expect, it } from "vitest";
import { emptyTable, parseParamTable } from "./params.ts";
import { FEATURE_SCHEMA_VERSION, parseFeature } from "./features.ts";
import { type DrawingDim, drawDimension, type PlacedView } from "./drawing.ts";
import { generalTolerance, heldTolerances, limitWords, parseTolerance, type SizeTolerance, tolerancedWords, toleranceProblem, toleranceWords, waitingTolerances } from "./tolerance.ts";

describe("tolerances in words", () => {
  it("one way of writing them", () => {
    expect(parseTolerance(" H7 ")).toEqual({ type: "fit", class: "H7" });
    expect(parseTolerance("±0.1")).toEqual({ type: "limits", upper: 0.1, lower: -0.1 });
    expect(parseTolerance("+-0.1 mm")).toEqual(parseTolerance("±0.1"));
    expect(parseTolerance("-0.1/+0.2")).toEqual({ type: "limits", upper: 0.2, lower: -0.1 });
    expect(parseTolerance("+0.2 0")).toEqual({ type: "limits", upper: 0.2, lower: 0 });
    for (const bad of ["", "0.1", "±0", "8 H7", "+0.1/+0.1", "tight", "0.2/0.1"]) expect(() => parseTolerance(bad), bad).toThrow();
    expect(toleranceWords(parseTolerance("+0.2/-0.1"))).toBe("+0.2/−0.1");
    // What it writes it reads back.
    for (const t of ["H7", "±0.05", "+0.2/−0.1", "0/−0.3"]) expect(toleranceWords(parseTolerance(t))).toBe(t);
  });
  it("the size and its limits", () => {
    expect(tolerancedWords(8, true, parseTolerance("H7"))).toBe("Ø8 H7");
    expect(limitWords(parseTolerance("H7"), 8)).toBe("8.000 to 8.015 mm");
    expect(limitWords(parseTolerance("±0.1"), 60)).toBe("59.90 to 60.10 mm");
    expect(limitWords(parseTolerance("JS7"), 20)).toBe("19.9895 to 20.0105 mm");
    expect(limitWords(parseTolerance("H7"), 600)).toBeUndefined();
  });
  it("refuses, in words, what can't be", () => {
    expect(toleranceProblem(parseTolerance("g6"), 8, "hole")).toMatch(/shaft's class/);
    expect(toleranceProblem(parseTolerance("H7"), 8, "shaft")).toMatch(/hole's class/);
    expect(toleranceProblem(parseTolerance("H7"), 8, "step")).toMatch(/depth or a height/);
    expect(toleranceProblem(parseTolerance("H7"), 600, "hole")).toMatch(/up to 500 mm/);
    expect(toleranceProblem(parseTolerance("±2"), 1, "hole")).toMatch(/above zero/);
    expect(toleranceProblem(parseTolerance("H7"), 8, undefined)).toBeUndefined();
  });
  it("the general one", () => {
    expect(["m", "ISO 2768-m", "iso 2768 M", "ISO 2768-1 m"].map(generalTolerance)).toEqual(Array(4).fill("ISO 2768-m"));
    expect(generalTolerance("±0.2 on all")).toBe("±0.2 on all");
    expect(() => generalTolerance(" ")).toThrow();
  });
  it("what an agent proposed waits; what it would replace holds", () => {
    const t = (text: string, proposed?: boolean) => ({ ...parseTolerance(text), by: "x", at: "", ...(proposed ? { proposed } : {}) }) as SizeTolerance;
    const f = { tolerances: { a: t("H7", true), b: t("±0.1", true), c: t("H8") }, proposal: { before: { tolerances: { a: t("H8"), d: t("±1") } } } };
    expect(Object.entries(heldTolerances(f)).map(([k, v]) => `${k} ${toleranceWords(v)}`).sort()).toEqual(["a H8", "c H8", "d ±1"]);
    expect(waitingTolerances(f).sort()).toEqual(["a", "b", "d"]);
  });
});

it("features and parameters from before read as they were", () => {
  for (const v of [13, 14]) expect(parseFeature({ id: "f", kind: "feature", schemaVersion: v, title: "Pad", body: "b", feature: "pad", sketch: "s", length: 5 })).toMatchObject({ schemaVersion: FEATURE_SCHEMA_VERSION, length: 5 });
  const { generalTolerance: _g, ...old } = emptyTable("box");
  expect(parseParamTable({ ...old, schemaVersion: 1 })).toEqual(emptyTable("box"));
});

it("a dimension shows its tolerance, the limits smaller under it; a radius doesn't", () => {
  const view = { id: "top", kind: "top", title: "Top", at: [100, 100], centre: [0, 0], box: [[80, 80], [120, 120]] } as unknown as PlacedView;
  const axis = () => ({ kind: "axis" as const, origin: [0, 0, 0] as [number, number, number], dir: [0, 0, 1] as [number, number, number], radius: 4, name: "Hole" });
  const dim = (type: DrawingDim["type"]) => ({ id: "d1", type, view: "top", a: { ref: "r" } }) as DrawingDim;
  const tol = { value: parseTolerance("H7") };
  const d = drawDimension(dim("diameter"), view, 1, axis, 0, tol);
  expect(d.answer).toMatchObject({ text: "Ø8 H7", limits: "8.000 to 8.015 mm" });
  const texts = d.prims.filter((p) => p.t === "text");
  expect(texts.map((p) => [p.text, p.size])).toEqual([["Ø8 H7", 3.5], ["8.000 to 8.015 mm", 2.5]]);
  expect(texts[1]!.at[1]).toBeLessThan(texts[0]!.at[1]);
  expect(drawDimension(dim("radius"), view, 1, axis, 0, tol).answer.text).toBe("R4");
  expect(drawDimension(dim("diameter"), view, 1, axis, 0).answer.text).toBe("Ø8");
  expect(drawDimension(dim("diameter"), view, 1, axis, 0, { waiting: "H7 is proposed" }).answer).toMatchObject({ text: "Ø8", waiting: "H7 is proposed" });
});
