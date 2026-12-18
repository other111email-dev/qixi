/**
 * Expressions with units and a part's parameters (Niulang D0164, D0165). The expected values in "as FreeCAD"
 * were read from FreeCAD 1.1.4 headless (a spreadsheet's cells set to "=<expr>", recomputed, read back), 2026-12-01.
 */
import { describe, expect, it } from "vitest";
import { evaluate, ExprError, parseExpr, quantityWords } from "./expr.ts";
import { applyExprs, badName, emptyTable, materialKey, ParamTable, paramsText, resolveParams, splitEdit } from "./params.ts";

const v = (s: string, vals: Record<string, ReturnType<typeof evaluate>> = {}) => quantityWords(evaluate(s, vals));

describe("expressions, as FreeCAD 1.1.4 evaluates them", () => {
  it.each([
    ["-2^2", "4"], ["2^3^2", "64"], ["2 mm + 3 mm", "5 mm"], ["2 mm * 3", "6 mm"], ["sin(30)", "0.5"], ["asin(0.5)", "30 deg"],
    ["1 in", "25.4 mm"], ["10 cm + 1 mm", "101 mm"], ["7 % 3", "1"], ["2 > 1 ? 5 mm : 6 mm", "5 mm"], ["2mm", "2 mm"], ["1 m / 2", "500 mm"],
    ["round(2.5)", "3"], ["sqrt(4 mm^2)", "2 mm"], ["mod(7; 3)", "1"], ["hypot(3 mm; 4 mm)", "5 mm"], ["2 * (3 + 4)", "14"],
    ["1 deg + 1 rad", "58.2957795131 deg"], ["max(1 mm; 3 mm)", "3 mm"], ["atan2(1; 1)", "45 deg"], ["-3 mm", "-3 mm"], ["2 mm ^ 2", "2 mm^2"], ["(2 mm)^2", "4 mm^2"], ["1 cm^3", "1000 mm^3"],
  ])("%s = %s", (src, want) => expect(v(src)).toBe(want));

  it("pi and e are constants", () => {
    expect(evaluate("pi").v).toBeCloseTo(Math.PI, 12);
    expect(evaluate("e").v).toBeCloseTo(Math.E, 12);
  });

  it("says what's wrong, in words", () => {
    expect(() => evaluate("2 mm + 3")).toThrow(/can't add 2 mm and 3: the units don't match/);
    expect(() => evaluate("1/0")).toThrow(/division by zero/);
    expect(() => evaluate("wall * 2")).toThrow(/"wall" isn't a parameter of this part/);
    expect(() => evaluate("2 +")).toThrow(/ends too soon/);
    expect(() => evaluate("foo(2)")).toThrow(/unknown function "foo"/);
    expect(() => evaluate("2 $ 3")).toThrow(/"\$" isn't allowed/);
    expect(() => evaluate("sin(2 mm)")).toThrow(/needs an angle/);
    expect(() => parseExpr("(1 + 2")).toThrow(ExprError);
  });

  it("uses named values, and a comma works like FreeCAD's ;", () => {
    const wall = evaluate("2 mm");
    expect(v("wall * 3", { wall })).toBe("6 mm");
    expect(v("max(wall, 1.5 mm)", { wall })).toBe("2 mm");
  });
});

describe("a part's parameters", () => {
  const table = (ps: [string, string][], extra: Partial<ParamTable> = {}) => ParamTable.parse({ ...emptyTable("box"), parameters: ps.map(([name, expr]) => ({ name, expr })), ...extra });

  it("works them out in dependency order, whatever order they're listed in", () => {
    const r = resolveParams(table([["boss_d", "wall * 3"], ["wall", "2 mm"], ["hole", "boss_d / 2 + 0.2 mm"]]));
    expect(r.errors.size).toBe(0);
    expect(quantityWords(r.values.get("boss_d")!)).toBe("6 mm");
    expect(quantityWords(r.values.get("hole")!)).toBe("3.2 mm");
    expect(r.order.indexOf("wall")).toBeLessThan(r.order.indexOf("boss_d"));
  });

  it("names a cycle and what depends on a broken one", () => {
    const r = resolveParams(table([["a", "b + 1 mm"], ["b", "a * 2"], ["c", "2 mm"], ["d", "nope * 2"], ["f", "d + 1 mm"]]));
    expect(r.errors.get("a")).toMatch(/can't depend on itself/);
    expect(r.errors.get("d")).toMatch(/"nope" isn't a parameter/);
    expect(r.errors.get("f")).toMatch(/uses d, which has no value/);
    expect(quantityWords(r.values.get("c")!)).toBe("2 mm");
  });

  it("a configuration's values win while it is active", () => {
    const t = table([["wall", "2 mm"], ["len", "wall * 10"]], { configurations: [{ name: "big", values: { wall: "3 mm" } }], active: "big" });
    const r = resolveParams(t);
    expect(quantityWords(r.values.get("len")!)).toBe("30 mm");
    expect(paramsText(t, r)).toMatch(/wall = 3 mm \(own value 2 mm\)/);
    expect(quantityWords(resolveParams({ ...t, active: undefined }).values.get("len")!)).toBe("20 mm");
  });

  it("refuses names that are units or constants", () => {
    expect(badName("m")).toMatch(/is a unit/);
    expect(badName("pi")).toMatch(/constant/);
    expect(badName("2x")).toMatch(/letters, digits/);
    expect(badName("wall_2")).toBeUndefined();
  });

  it("applies a feature's expressions to its numbers, in mm and degrees", () => {
    const values = resolveParams(table([["wall", "2 mm"], ["n", "4"], ["tilt", "3 deg"]])).values;
    const f = { feature: "pad", length: 1, occurrences: 2, angle: 0, counterbore: { diameter: 1, depth: 1 }, exprs: { length: "wall * 3", occurrences: "n", angle: "tilt", "counterbore.diameter": "wall + 4 mm" } };
    const r = applyExprs(f, values);
    expect(r.errors).toEqual([]);
    expect(r.feature).toMatchObject({ length: 6, occurrences: 4, angle: 3, counterbore: { diameter: 6, depth: 1 } });
    const bad = applyExprs({ length: 5, angle: 0, exprs: { length: "tilt", angle: "wall" } }, values);
    expect(bad.errors.join("; ")).toMatch(/length needs a length, but the expression gives 3 deg/);
    expect(bad.feature.length).toBe(5);
  });

  it("a hole's size is words, not an expression", () => {
    expect(splitEdit({ size: "M3", depth: "wall" }, "hole")).toEqual({ numbers: { size: "M3" }, exprs: { depth: "wall" } });
  });

  it("splits an edit into numbers and expressions", () => {
    expect(splitEdit({ length: "wall*2", reversed: true, counterbore: { diameter: "6 mm", depth: 2 }, title: "x" })).toEqual({ numbers: { reversed: true, counterbore: { depth: 2 }, title: "x" }, exprs: { length: "wall*2", "counterbore.diameter": "6 mm" } });
  });

  it("finds materials by words", () => {
    expect(materialKey("PLA")).toBe("pla");
    expect(materialKey("Aluminum")).toBe("aluminium");
    expect(materialKey("stainless steel")).toBe("stainless");
    expect(materialKey("unobtainium")).toBeUndefined();
  });
});
