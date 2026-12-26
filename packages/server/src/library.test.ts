import { describe, expect, it, vi } from "vitest";
import { SymbolLibraries } from "./library.ts";

const libs = new SymbolLibraries();

describe.skipIf(!libs.available)("KiCad symbol libraries (needs KiCad installed)", () => {
  it("finds parts by name, description and keywords", () => {
    expect(libs.search("R", 5)[0]!.libId).toBe("Device:R");
    expect(libs.search("ECC83").map((h) => h.libId)).toContain("Valve:ECC83");
    expect(libs.search("op amp dual", 20).some((h) => h.libId.startsWith("Amplifier_Operational:"))).toBe(true);
  }, 30_000); // the first search indexes ~200 MB of libraries

  it("reads its index a little at a time when asked to be ready, the same one", async () => {
    const fresh = new SymbolLibraries();
    let turns = 0;
    const count = setInterval(() => turns++, 1);
    await Promise.all([fresh.ready(), fresh.ready()]);
    clearInterval(count);
    expect(turns).toBeGreaterThan(20); // others were served meanwhile
    expect(fresh.ready()).toBe(true);
    expect(fresh.all()).toEqual(libs.all());
  }, 60_000);

  it("a caller that can't wait finishes the read under way, instead of a second one", async () => {
    const fresh = new SymbolLibraries(), builds = vi.spyOn(fresh as unknown as { build(): unknown }, "build");
    const ready = fresh.ready();
    await new Promise((r) => setTimeout(r, 30)); // begun
    const now = fresh.all();
    expect(now.length).toBe(libs.all().length);
    await ready;
    expect(fresh.all()).toBe(now);
    expect(builds).toHaveBeenCalledTimes(1);
  }, 60_000);

  it("loads one symbol, flattening the one it extends", () => {
    const lm358 = libs.get("Amplifier_Operational:LM358");
    expect(lm358.symbol.libId).toBe("Amplifier_Operational:LM358");
    expect(lm358.symbol.pins).toHaveLength(8);
    expect(lm358.kicad).not.toContain("extends");
    expect(() => libs.get("../etc:passwd")).toThrow(/Not a library symbol id/);
  });
});
