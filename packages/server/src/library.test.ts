import { describe, expect, it } from "vitest";
import { SymbolLibraries } from "./library.ts";

const libs = new SymbolLibraries();

describe.skipIf(!libs.available)("KiCad symbol libraries (needs KiCad installed)", () => {
  it("finds parts by name, description and keywords", () => {
    expect(libs.search("R", 5)[0]!.libId).toBe("Device:R");
    expect(libs.search("ECC83").map((h) => h.libId)).toContain("Valve:ECC83");
    expect(libs.search("op amp dual", 20).some((h) => h.libId.startsWith("Amplifier_Operational:"))).toBe(true);
  }, 30_000); // the first search indexes ~200 MB of libraries

  it("loads one symbol, flattening the one it extends", () => {
    const lm358 = libs.get("Amplifier_Operational:LM358");
    expect(lm358.symbol.libId).toBe("Amplifier_Operational:LM358");
    expect(lm358.symbol.pins).toHaveLength(8);
    expect(lm358.kicad).not.toContain("extends");
    expect(() => libs.get("../etc:passwd")).toThrow(/Not a library symbol id/);
  });
});
