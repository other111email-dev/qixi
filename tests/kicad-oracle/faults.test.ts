/**
 * The fault library generator (D0117) on a real board: Archimajor (13 sheets,
 * ~1100 parts, open-source Altium design fetched by
 * scripts/fetch-test-designs.sh; skipped when it isn't there). Checks it stays
 * fast and that the power tree and rail shorts come out of real data.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { analyzeDesign, FaultLibrary, faultLibraryStale, fmeaCsv, generateFaultLibrary } from "@zhinu/core";
import { importAltium } from "@zhinu/kicad-io";
import { describe, expect, it } from "vitest";

const ARCHIMAJOR = join(process.env.ZHINU_TEST_DESIGNS ?? join(process.env.HOME ?? "", ".cache/zhinu/test-designs"), "archimajor");

describe.skipIf(!existsSync(ARCHIMAJOR))("fault library: Archimajor", () => {
  it("generates the whole board in seconds, then nothing on a second run", async () => {
    const files = Object.fromEntries(readdirSync(ARCHIMAJOR).filter((f) => f.endsWith(".SchDoc")).map((f) => [f, new Uint8Array(readFileSync(join(ARCHIMAJOR, f)))]));
    const { project } = importAltium(files, "Archimajor");
    const d = analyzeDesign(project);
    // The MIC5353 LDO makes 3.3VCC from +5VCC.
    expect(d.feeds).toEqual(expect.arrayContaining([expect.objectContaining({ ref: "U8", from: "+5VCC", to: "3.3VCC", kind: "regulator" })]));
    const r = await generateFaultLibrary(project, { now: "x" });
    console.log(`Archimajor: ${r.stats.parts} parts, ${r.stats.rows} rows (${r.stats.simulated} simulated) in ${r.stats.ms} ms`);
    expect(r.stats.parts).toBeGreaterThan(1000);
    expect(r.stats.ms).toBeLessThan(60_000);
    FaultLibrary.parse(r.library);
    // A decoupling capacitor on 3.3VCC shorted: caught unpowered on that rail.
    const short = r.library.rows.find((x) => x.mode === "capacitor_ceramic.crack_short" && x.detection.by.includes("unpowered.3.3VCC"));
    expect(short).toBeDefined();
    expect(fmeaCsv(r.library).split("\r\n").length).toBe(r.library.rows.length + 2);
    expect(faultLibraryStale(project, r.library).staleRows).toEqual([]);
    const again = await generateFaultLibrary(project, { now: "x", previous: r.library });
    console.log(`Archimajor, unchanged: ${again.stats.ms} ms`);
    expect(again.stats.regenerated).toBe(0);
  }, 180_000);
});
