/** Standard hardware (Zhinü D0377): qixi.fasteners recipes against the ISO tables, the library's domain, the output pinned per version. */
import { describe, expect, it } from "vitest";
import { cellPoint } from "./cell-output.ts";
import { FASTENER_GENERATOR, FASTENER_GENERATOR_VERSION, fastenerInputs, fastenerRecipe, ISO4762, standardHardwareLibrary } from "./fasteners.ts";
import { hash64, MemoryGeneratorCache, runGenerator, stableJson } from "./generators.ts";

describe("qixi.fasteners (D0377)", () => {
  it("M3 × 10 socket head cap screw: ISO 4762's numbers (FreeCAD Fasteners agrees: dk 5.5, k 3, s 2.5, t 1.3, b 18)", () => {
    const r = fastenerRecipe({ family: "iso4762", size: "M3", length: 10 });
    expect(r.id).toBe("iso4762-m3x10");
    expect(r.title).toBe("Socket head cap screw M3 × 10 (ISO 4762)");
    expect(r.dims).toEqual({ d: 3, L: 10, dk: 5.5, k: 3, s: 2.5, t: 1.3, b: 18 });
    expect(r.steps.map((s) => [s.op, s.title, s.at, s.dir, s.length])).toEqual([["pad", "Head", 0, 1, 3], ["pad", "Shank", 0, -1, 10], ["pocket", "Hex socket", 3, -1, 1.3]]);
    expect(r.steps[1]!.profiles).toEqual([{ id: "shank", circle: 3 }]);
    expect(r.steps[2]!.profiles).toEqual([{ id: "socket", hex: 2.5 }]);
    expect(r.refs.map((x) => x.name)).toEqual(["head underside", "head top", "shank axis", "tip"]);
    expect(r.threads).toEqual([{ axis: "shank axis", d: 3, length: 10 }]);
    expect([r.zMin, r.zMax]).toEqual([-10, 3]);
    expect(ISO4762.M6).toEqual({ dk: 10, k: 6, s: 5, t: 3, b: 24 });
  });
  it("refuses what the standard doesn't have, in words", () => {
    expect(() => fastenerRecipe({ family: "iso4762", size: "M3", length: 11 })).toThrow("M3 × 11 isn't a standard length (M3: 5, 6, 8, 10, 12, 14, 16, 20, 25, 30 mm)");
    expect(() => fastenerRecipe({ family: "iso7380", size: "M2", length: 6 })).toThrow("Button head screw ISO 7380-1 has no M2");
    expect(() => fastenerRecipe({ family: "iso4762", size: "M7", length: 10 })).toThrow(/No size M7/);
  });
  it("nut, washer, standoff", () => {
    expect(fastenerRecipe({ family: "iso4032", size: "M3" }).dims).toEqual({ d: 3, s: 5.5, m: 2.4 });
    expect(fastenerRecipe({ family: "iso7089", size: "M3" }).dims).toEqual({ d1: 3.2, d2: 7, h: 0.5 });
    const so = fastenerRecipe({ family: "standoff-mf", size: "M3", length: 10 });
    expect(so.refs.map((x) => x.name)).toEqual(["male end face", "female end face", "stud axis", "stud tip"]);
    expect([so.zMin, so.zMax]).toEqual([-6, 10]);
  });
  it("the library: five families, size × length as the table, M3 × 11 not a point", () => {
    const lib = standardHardwareLibrary();
    expect(Object.keys(lib.cells).slice(0, 5)).toEqual(["ISO4762", "ISO7380", "ISO4032", "ISO7089", "Standoff-MF"]);
    const shcs = lib.cells["ISO4762"]!;
    expect(cellPoint(shcs).inputs).toEqual({ size: "M3", length: "10", material: "stainless A2", class: "A2-70", finish: "plain" });
    expect(cellPoint(shcs, { size: "M3", length: "11" }).check.problems).toEqual(["length 11 isn't in the table (3, 4, 5, 6, 8, 10, 12, 14)"]);
    expect(cellPoint(shcs, { size: "M2", length: "30" }).check.problems).toEqual(["no table row has size M2, length 30"]);
    expect(fastenerInputs(shcs, { size: "M3", length: "10" })).toEqual({ family: "iso4762", size: "M3", length: "10" });
  });
  it("output pinned per version: change a recipe, raise the version", () => {
    expect(FASTENER_GENERATOR_VERSION).toBe(2); // v2: the grade names the part (Niulang D0135); a recipe with no grade is unchanged
    const g = runGenerator(FASTENER_GENERATOR, { family: "iso4762", size: "M3", length: "10" }, { cache: new MemoryGeneratorCache() });
    // The whole M3 × 10 recipe, hashed: if this changes, raise FASTENER_GENERATOR_VERSION (D0369) and update the hash.
    expect(hash64(stableJson(g.output))).toBe(hash64(stableJson(fastenerRecipe({ family: "iso4762", size: "M3", length: 10 }))));
    expect(hash64(stableJson(g.output))).toMatchInlineSnapshot(`"e0428925d9027dc1"`);
  });
});

describe("keyDims (batch 19 item 1, Niulang D0141)", () => {
  const len = (k: { from: number[]; to: number[] }) => Math.hypot(...k.from.map((x, i) => x - k.to[i]!));
  it("a standoff M3 × 10: body 10, stud 6, across flats, thread; each drawn as long as its value", async () => {
    const { keyDims } = await import("./fasteners.ts");
    const r = fastenerRecipe({ family: "standoff-mf", size: "M3", length: 10 });
    const k = keyDims(r);
    expect(k.map((x) => x.name)).toEqual(["body length", "stud length", "across flats", "thread M3"]);
    expect(k.find((x) => x.name === "body length")!.value).toBe(10);
    expect(k.find((x) => x.name === "stud length")!.value).toBe(r.dims["stud"]);
    for (const x of k) expect(len(x)).toBeCloseTo(x.value, 6);
  });
  it("a socket head cap screw M3 × 10: length under the head, head height and diameter, thread", async () => {
    const { keyDims } = await import("./fasteners.ts");
    const r = fastenerRecipe({ family: "iso4762", size: "M3", length: 10 });
    const k = keyDims(r);
    expect(k.map((x) => [x.name, x.value])).toEqual([["length under head", 10], ["head height", ISO4762["M3"]!.k], ["head diameter", ISO4762["M3"]!.dk], ["thread M3", 3]]);
    for (const x of k) expect(len(x)).toBeCloseTo(x.value, 6);
  });
});
