/** Inputs that know each other (batch 18 item 3, Zhinü D0382): greyed options, settling, ranges given the others, the matrix. */
import { describe, expect, it } from "vitest";
import { inputOptions, optionValues, pickOrder, rangeGiven, settleInputs, tableMatrix } from "./cell-choices.ts";
import { standardHardwareLibrary } from "./fasteners.ts";
import { LibraryCell } from "./library.ts";

const shcs = () => standardHardwareLibrary().cells["ISO4762"]!;

describe("chips that know each other", () => {
  it("a size greys the lengths it doesn't come in, never the other way", () => {
    const o = inputOptions(shcs(), { size: "M6", length: "10" });
    const six = o["length"]!.find((x) => x.value === "6")!;
    expect(six).toEqual({ value: "6", ok: false, why: "M6 comes from 8 to 60" });
    expect(o["length"]!.find((x) => x.value === "8")!.ok).toBe(true);
    // Sizes are never greyed by the length (the size leads).
    expect(inputOptions(shcs(), { size: "M2", length: "60" })["size"]!.every((x) => x.ok)).toBe(true);
    expect(pickOrder(shcs()).slice(0, 2)).toEqual(["size", "length"]);
    // Numbers in order, whatever order the rows have.
    expect(optionValues(shcs(), "length").slice(0, 5)).toEqual(["3", "4", "5", "6", "8"]);
  });
  it("picking a greyed length moves it to the nearest one that exists, in words", () => {
    const s = settleInputs(shcs(), { size: "M6", length: "6" }, "length");
    expect(s.values).toEqual({ size: "M6", length: "8" });
    expect(s.moved).toEqual([{ name: "length", from: "6", to: "8", why: "M6 comes from 8 to 60: length moved to 8" }]);
  });
  it("picking a size the length doesn't fit moves the length, not the size", () => {
    const s = settleInputs(shcs(), { size: "M2", length: "60" }, "size");
    expect(s.values).toEqual({ size: "M2", length: "20" });
    expect(s.moved[0]!.why).toBe("M2 comes from 3 to 20: length moved to 20");
    // Nothing to move: nothing said.
    expect(settleInputs(shcs(), { size: "M3", length: "10" }, "size").moved).toEqual([]);
  });
  it("choices greyed by a constraint on the inputs before them", () => {
    const c = LibraryCell.parse({
      name: "T", kind: "resistor", role: "family", description: "test",
      symbol: { libId: "T:T", fields: {}, power: "none", unitCount: 1, pins: [], graphics: [] },
      parameters: { size: { type: "choice", choices: ["0402", "0603"] }, tolerance: { type: "choice", choices: ["5", "1", "0.1"] }, value: { type: "range", min: "1", max: "10M", unit: "Ω" } },
      constraints: [{ expr: "not (size == 402 and tolerance == 0.1)", message: "0402 has no 0.1 %" }, { expr: "size == 603 or value <= 1M", message: "0402 up to 1 MΩ" }],
      provenance: { origin: "human", createdBy: { kind: "human", id: "test" }, createdAt: "2026-11-28T00:00:00Z", verification: { level: "unverified", stale: false, history: [] } },
    });
    expect(inputOptions(c, { size: "0402", tolerance: "1" })["tolerance"]!.map((x) => x.ok)).toEqual([true, true, false]);
    expect(settleInputs(c, { size: "0402", tolerance: "0.1" }, "size").values["tolerance"]).toBe("1");
    // The value's bound follows the size.
    const r = rangeGiven(c, "value", { size: "0402" }) as { min: number; max: number };
    expect(r.min).toBeCloseTo(1, 6);
    expect(r.max / 1e6).toBeCloseTo(1, 4);
    expect(rangeGiven(c, "value", { size: "0603" })).toEqual({ min: 1, max: 10e6 });
  });
});

describe("the size × length matrix", () => {
  it("one axis per table column, holes where the row doesn't exist", () => {
    const m = tableMatrix(shcs())!;
    expect([m.rows, m.cols]).toEqual(["size", "length"]);
    expect(m.rowValues).toEqual(["M2", "M2.5", "M3", "M4", "M5", "M6"]);
    expect(m.at("M4", "20")).toBeDefined();
    expect(m.at("M6", "6")).toBeUndefined();
    expect(m.at("M2", "30")).toBeUndefined();
    // A one-column table has no matrix.
    expect(tableMatrix(standardHardwareLibrary().cells["ISO4032"]!)).toBeUndefined();
  });
});

describe("fasteners: material and strength class (batch 18 item 14, Niulang D0135)", () => {
  it("the domain refuses nylon 12.9 and steel A2-70, and offers only real classes per material", async () => {
    const { cellPoint } = await import("./cell-output.ts");
    const { fastenerInputs, fastenerRecipe, FASTENER_GENERATOR_VERSION } = await import("./fasteners.ts");
    const c = shcs();
    expect(FASTENER_GENERATOR_VERSION).toBe(2);
    expect(cellPoint(c, { size: "M3", length: "10", material: "nylon (PA66)", class: "12.9" }).check.problems).toContain("nylon (PA66) has no strength class here");
    expect(cellPoint(c, { size: "M3", length: "10", material: "steel", class: "A2-70" }).check.problems).toContain("steel comes in 8.8, 10.9, 12.9");
    expect(cellPoint(c, { size: "M3", length: "10", material: "steel", class: "12.9", finish: "zinc plated" }).check.ok).toBe(false);
    expect(cellPoint(c, { size: "M3", length: "10", material: "brass", class: "none", finish: "black oxide" }).check.problems).toContain("black oxide is for steel");
    // The default is the commonest stock: A2-70.
    const p = cellPoint(c, { size: "M3", length: "10" });
    expect(p.check.ok).toBe(true);
    expect(p.inputs).toMatchObject({ material: "stainless A2", class: "A2-70", finish: "plain" });
    // Names and pins: "Socket head cap screw M3 × 10 A2-70 (ISO 4762)".
    const r = fastenerRecipe(fastenerInputs(c, p.inputs)!);
    expect(r.title).toBe("Socket head cap screw M3 × 10 A2-70 (ISO 4762)");
    expect(r.id).toBe("iso4762-m3x10-a2-70");
    expect(fastenerRecipe(fastenerInputs(c, { size: "M3", length: "10", material: "steel", class: "12.9", finish: "black oxide" })!).title).toBe("Socket head cap screw M3 × 10 steel 12.9, black oxide (ISO 4762)");
    // A v1 pin (no material) keeps its old name.
    expect(fastenerRecipe({ family: "iso4762", size: "M3", length: 10 }).id).toBe("iso4762-m3x10");
    // Picking stainless A2 with class 12.9 moves the class to A2-70, said in a line.
    const s = settleInputs(c, { size: "M3", length: "10", material: "stainless A2", class: "12.9", finish: "plain" }, "material");
    expect(s.values["class"]).toBe("A2-70");
    expect(s.moved[0]!.why).toBe("stainless A2 comes in A2-70: strength class moved to A2-70");
    // Standoffs: no class; brass nickel plated by default.
    const so = standardHardwareLibrary().cells["Standoff-MF"]!;
    expect(cellPoint(so, { size: "M3", length: "10" }).inputs).toMatchObject({ material: "brass", finish: "nickel plated" });
    expect(so.parameters["class"]).toBeUndefined();
  });
  it("constraints compare text: ==, !=, in (…)", async () => {
    const { evalConstraint } = await import("./cell-domain.ts");
    expect(evalConstraint('material == "steel"', { material: "Steel" }).ok).toBe(true);
    expect(evalConstraint('material != "steel" or class in ("8.8", "10.9")', { material: "steel", class: "12.9" }).ok).toBe(false);
    expect(evalConstraint('class in ("8.8", 10.9)', { class: "10.9" }).ok).toBe(true);
    expect(evalConstraint('material == "steel"', {}).ok).toBeUndefined();
    expect(evalConstraint("W / nf >= 0.22u", { W: "1u", nf: "4" }).ok).toBe(true);
  });
});
