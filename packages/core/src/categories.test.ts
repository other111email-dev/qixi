import { describe, expect, it } from "vitest";
import { CATEGORIES, categoryName, categoryWords, cellCategories } from "./categories.ts";
import { PartKind } from "./library.ts";

describe("categories are tags (Q0580)", () => {
  it("an op amp is under Op amps and ICs, whichever of the two its kind is", () => {
    expect(cellCategories({ kind: "ic", categories: ["opamp"] }).sort()).toEqual(["ic", "opamp"]);
    expect(cellCategories({ kind: "opamp", categories: ["opamp"] }).sort()).toEqual(["ic", "opamp"]);
    expect(cellCategories({ kind: "diode", categories: ["bridge-rectifier"] }).sort()).toEqual(["bridge-rectifier", "diode", "rectifier"]);
  });
  it("without a list, or with names only a newer Qixi knows, a cell is under its kind; Other is no place for a cell that has one", () => {
    expect(cellCategories({ kind: "opamp" })).toEqual(["opamp"]);
    expect(cellCategories({ kind: "ic", categories: ["quantum", "constructor"] })).toEqual(["ic"]);
    expect(cellCategories({ kind: "other", categories: ["ferrite-bead"] })).toEqual(["ferrite-bead"]);
  });
  it("every kind has a name, every wider category is in the list, and a search has the names", () => {
    for (const k of PartKind.options) expect(categoryName(k)).not.toBe(k);
    for (const c of Object.values(CATEGORIES)) if (c.in) expect(CATEGORIES[c.in]).toBeDefined();
    expect(categoryWords({ kind: "ic", categories: ["linear-regulator"] })).toMatch(/Linear regulators/);
  });
});
