/**
 * Connector housings in the standard hardware (batch 33 n3, Niulang D0230): the recipes for each series' cable
 * side and board side, the part numbers and what each mates with, the numbers measured from KiCad's 3D models,
 * refusals in words, and the library cells.
 */
import { describe, expect, it } from "vitest";
import { cellPoint } from "./cell-output.ts";
import { CONNECTOR_HOUSING_GENERATOR, CONNECTOR_HOUSING_GENERATOR_VERSION, CONNECTOR_SERIES, connectorInputs, connectorKeyDims, connectorRecipe, matesText } from "./connectors.ts";
import { FASTENER_GENERATOR, fastenerRecipe, hardwareModel, keyDims, standardHardwareLibrary } from "./fasteners.ts";
import { hash64, MemoryGeneratorCache, runGenerator } from "./generators.ts";
import { stableJson } from "./index.ts";

describe("qixi.connectors (Niulang D0230)", () => {
  it("a PHR-2 and its B2B-PH-K-S: part numbers, what they mate with, the contact", () => {
    const h = connectorRecipe({ series: "jst-ph", side: "cable", pins: 2 });
    expect(h.id).toBe("conn-phr-2");
    expect(h.title).toBe("JST PH housing 2-pin PHR-2 (JST PH, cable side)");
    expect(h.connector).toMatchObject({ partNumber: "PHR-2", matesWith: ["B2B-PH-K-S", "S2B-PH-K-S (side entry, not modelled)"], pitch: 2, pins: 2, rows: 1, side: "cable" });
    expect(h.connector!.contact).toMatch(/^SPH-002T-P0\.5S/);
    const b = connectorRecipe({ series: "jst-ph", side: "board", pins: "2" });
    expect(b.id).toBe("conn-b2b-ph-k-s");
    expect(b.connector).toMatchObject({ partNumber: "B2B-PH-K-S", matesWith: ["PHR-2"] });
    expect(b.connector!.contact).toBeUndefined();
    expect(matesText(h.connector!)).toMatch(/^PHR-2 \(JST PH, cable side, 2 pins, 2 mm\) mates with B2B-PH-K-S/);
  });

  it("the B2B-PH-K-S body is KiCad's 3D model's: 5.9 × 4.5 × 6.0, cavity floor 1.8, pins at 0 and 2.0", () => {
    const b = connectorRecipe({ series: "jst-ph", side: "board", pins: 2 });
    expect(b.steps.map((s) => [s.op, s.title])).toEqual([["pad", "Body"], ["pocket", "Cavity"], ["pad", "Pins"]]);
    // JST_PH_B2B-PH-K_1x02_P2.00mm_Vertical.step: x −1.95 … 3.95, y −2.8 … 1.75, z 0 … 6.0.
    expect(b.steps[0]!.profiles[0]).toEqual({ id: "body", rect: [5.9, 4.55], at: [1, -0.525] });
    expect(b.steps[0]!.length).toBe(6);
    expect(b.steps[1]).toMatchObject({ at: 6, dir: -1, length: 4.2 });
    expect(b.steps[2]!.profiles.map((p) => p.at)).toEqual([[0, 0], [2, 0]]);
    expect(b.steps[2]).toMatchObject({ islands: true, at: -3.4, length: 8.4 });
    expect(b.dims).toMatchObject({ width: 5.9, height: 6, floor: 1.8, pitch: 2 });
    expect(b.refs.map((r) => r.name)).toEqual(["seating plane", "top face", "mating floor", "pin 1 axis", "last pin axis"]);
    expect(b.zMin).toBe(-3.4);
  });

  it("every series and side: the housing fits inside the header's cavity, and its cavities take the header's pins", () => {
    for (const series of CONNECTOR_SERIES) {
      for (const rows of series === "dupont-2.54" || series === "molex-microfit3" ? [1, 2] : [1]) {
        const n = 4;
        const h = connectorRecipe({ series, side: "cable", pins: n, rows });
        const b = connectorRecipe({ series, side: "board", pins: n, rows });
        const box = (p: { rect?: [number, number]; at?: [number, number] }) => { const [w, d] = p.rect!; const [x, y] = p.at!; return [x - w / 2, y - d / 2, x + w / 2, y + d / 2]; };
        const hb = box(h.steps[0]!.profiles[0] as never);
        const room = b.steps[1]?.op === "pocket" ? box(b.steps[1].profiles[0] as never) : undefined;
        if (room) {
          expect(hb[0], `${series} ${rows}`).toBeGreaterThan(room[0]!);
          expect(hb[1], `${series} ${rows}`).toBeGreaterThan(room[1]!);
          expect(hb[2], `${series} ${rows}`).toBeLessThan(room[2]!);
          expect(hb[3], `${series} ${rows}`).toBeLessThan(room[3]!);
        }
        const pins = b.steps.find((s) => s.title === "Pins")!.profiles, cav = h.steps[1]!.profiles;
        expect(cav.map((p) => p.at)).toEqual(pins.map((p) => p.at));
        expect((cav[0] as { circle: number }).circle).toBeGreaterThan((pins[0] as { circle: number }).circle);
        expect(h.connector!.matesWith[0]).toBe(b.connector!.partNumber);
        expect(b.connector!.matesWith[0]).toBe(h.connector!.partNumber);
      }
    }
  });

  it("part numbers by series, pins and rows", () => {
    const pn = (series: (typeof CONNECTOR_SERIES)[number], side: "cable" | "board", pins: number, rows = 1) => connectorRecipe({ series, side, pins, rows }).connector!.partNumber;
    expect([pn("jst-xh", "cable", 3), pn("jst-xh", "board", 3)]).toEqual(["XHP-3", "B3B-XH-A"]);
    expect([pn("molex-kk254", "cable", 4), pn("molex-kk254", "board", 4), pn("molex-kk254", "board", 12)]).toEqual(["22-01-3047", "22-27-2041", "22-27-2121"]);
    expect([pn("molex-microfit3", "cable", 2, 2), pn("molex-microfit3", "board", 2, 2), pn("molex-microfit3", "cable", 2), pn("molex-microfit3", "board", 2)]).toEqual(["43025-0400", "43045-0412", "43645-0200", "43650-0215"]);
    expect([pn("dupont-2.54", "cable", 5, 2), pn("dupont-2.54", "board", 5, 2)]).toEqual(["Dupont 2×5 housing 2.54 mm", "Pin header 2×5 2.54 mm"]);
    // A 2-row header numbers across the rows (KiCad's): pin 2 is under pin 1.
    const b = connectorRecipe({ series: "dupont-2.54", side: "board", pins: 3, rows: 2 });
    expect(b.steps.at(-1)!.profiles.slice(0, 3).map((p) => p.at)).toEqual([[0, 0], [0, -2.54], [2.54, 0]]);
  });

  it("refuses pins and rows the series doesn't have, in words", () => {
    expect(() => connectorRecipe({ series: "jst-ph", side: "cable", pins: 1 })).toThrow("JST PH has 2–16 pins per row, not 1");
    expect(() => connectorRecipe({ series: "jst-ph", side: "cable", pins: 2, rows: 2 })).toThrow("JST PH has 1 row, not 2");
    expect(() => connectorRecipe({ series: "molex-microfit3", side: "board", pins: 13, rows: 2 })).toThrow("Molex Micro-Fit 3.0 (2 rows) has 1–12 pins per row, not 13");
    // Review H nit: a key every object has isn't a series, and the side is checked.
    for (const series of ["constructor", "toString", "__proto__"]) expect(() => connectorRecipe({ series, side: "cable", pins: 2 } as never)).toThrow(/^No connector series/);
    expect(() => connectorRecipe({ series: "jst-ph", side: "panel", pins: 2 } as never)).toThrow(/side is "board" or "cable"/);
  });

  it("is a versioned generator; its key dimensions sit on the model", () => {
    expect(CONNECTOR_HOUSING_GENERATOR_VERSION).toBe(1);
    const g = runGenerator(CONNECTOR_HOUSING_GENERATOR, { series: "jst-ph", side: "cable", pins: "2" }, { cache: new MemoryGeneratorCache() });
    expect(g.provenance).toMatchObject({ generator: "qixi.connectors", version: 1 });
    // The whole PHR-2 recipe: if this changes, raise CONNECTOR_HOUSING_GENERATOR_VERSION (D0369) and update the hash.
    expect(hash64(stableJson(g.output))).toBe(hash64(stableJson(connectorRecipe({ series: "jst-ph", side: "cable", pins: 2 }))));
    const k = connectorKeyDims(connectorRecipe({ series: "jst-xh", side: "board", pins: 2 }));
    expect(k.map((d) => [d.name, d.value])).toEqual([["width", 7.4], ["height", 7], ["pitch", 2.5]]);
    expect(keyDims(connectorRecipe({ series: "jst-xh", side: "board", pins: 2 }))).toEqual(k);
  });
});

describe("the standard hardware library's connector cells", () => {
  it("cable side and board side per series, inputs pins and rows, beside the fasteners", () => {
    const lib = standardHardwareLibrary();
    const names = Object.keys(lib.cells);
    expect(names.slice(0, 5)).toEqual(["ISO4762", "ISO7380", "ISO4032", "ISO7089", "Standoff-MF"]);
    expect(names.slice(5, 15)).toEqual(["JST-PH-Housing", "JST-PH-Header", "JST-XH-Housing", "JST-XH-Header", "Dupont-2.54-Housing", "Dupont-2.54-Header", "Molex-KK254-Housing", "Molex-KK254-Header", "Molex-MicroFit3-Housing", "Molex-MicroFit3-Header"]);
    const ph = lib.cells["JST-PH-Housing"]!;
    expect(ph.keywords).toEqual(expect.arrayContaining(["connector", "cable side", "category:Connectors"]));
    expect(ph.description).toMatch(/mates with the header of as many pins \(B2B-PH-K-S for 2\); contacts SPH-002T-P0\.5S/);
    const p = cellPoint(ph, { pins: "2" });
    expect(p.check.ok).toBe(true);
    expect(connectorInputs(ph, p.inputs)).toEqual({ series: "jst-ph", side: "cable", pins: "2", rows: "1" });
    expect(cellPoint(ph, { pins: "17" }).check.ok).toBe(false);
    const mf = lib.cells["Molex-MicroFit3-Header"]!;
    expect(cellPoint(mf, { pins: "1", rows: "2" }).check.ok).toBe(true);
    expect(cellPoint(mf, { pins: "1", rows: "1" }).check.ok).toBe(false);
  });

  it("hardwareModel picks the generator for either kind of cell", () => {
    const lib = standardHardwareLibrary();
    expect(hardwareModel(lib.cells["ISO4762"]!, { size: "M3", length: "10" })?.generator).toBe(FASTENER_GENERATOR);
    const c = hardwareModel(lib.cells["JST-XH-Header"]!, { pins: "3", rows: "1" });
    expect(c?.generator).toBe(CONNECTOR_HOUSING_GENERATOR);
    expect(c?.inputs).toEqual({ series: "jst-xh", side: "board", pins: "3", rows: "1" });
    // The fasteners' recipes are unchanged by the new profile kinds (no `at`, no rectangles).
    expect(JSON.stringify(fastenerRecipe({ family: "iso4032", size: "M3" }))).not.toMatch(/"at":\[|"rect"|islands|tint/);
  });
});
