/** Footprint libraries (D0176, D0177): a small made-up fixture library, so this runs without KiCad installed. */
import { join } from "node:path";
import { compareFootprintPads, type LibSymbol, matchesFootprintFilters, searchFootprints, symbolPinNumbers } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { FootprintLibraries } from "./footprints.ts";

const FIXTURE = join(import.meta.dirname, "../../../fixtures/footprints");
const libs = new FootprintLibraries([FIXTURE]);

const sym = (numbers: string[], filters = ""): LibSymbol => ({
  libId: "T:X", fields: filters ? { ki_fp_filters: filters } : {}, power: "none", unitCount: 1, graphics: [], pinNames: { offset: 0.5, hidden: false }, pinNumbersHidden: false,
  pins: numbers.map((number, i) => ({ number, name: `P${number}`, type: "passive", shape: "line", at: { x: 0, y: i }, angle: 0, length: 2.54, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 1, bodyStyle: 1 })),
}) as LibSymbol;

describe("footprint library index", () => {
  it("lists the libraries and counts pads as KiCad does", async () => {
    expect(libs.available).toBe(true);
    expect(libs.libraries()).toEqual(["Zhinu_Test"]);
    const usb = (await libs.search("USB"))[0]!;
    // 1–4 and S1 (twice, counted once); the two NPTH holes and the paste-only pad 5 don't count.
    expect(usb).toMatchObject({ libId: "Zhinu_Test:USB_C_Power_Test", padCount: 5 });
    expect(libs.lookup()("Zhinu_Test:USB_C_Power_Test")).toEqual({ padNumbers: ["1", "2", "3", "4", "S1"] });
    expect(libs.lookup()("Zhinu_Test:Nope")).toBeUndefined();
    expect(new FootprintLibraries(["/no/such/dir"]).lookup()("Zhinu_Test:R_0603_Test")).toBeNull();
  });

  it("searches by name, tags and description; pin count and filters narrow it", async () => {
    expect((await libs.search("R_0603"))[0]!.libId).toBe("Zhinu_Test:R_0603_Test");
    expect((await libs.search("regulator")).map((h) => h.libId)).toEqual(["Zhinu_Test:SOT-23-5_Test"]);
    expect((await libs.search("sot")).map((h) => h.libId).sort()).toEqual(["Zhinu_Test:SOT-23-5_Test", "Zhinu_Test:SOT-23_Test"]);
    expect((await libs.search("sot", { pinCount: 3 })).map((h) => h.libId)).toEqual(["Zhinu_Test:SOT-23_Test"]);
    expect((await libs.search("", { pinCount: 2 })).map((h) => h.libId).sort()).toEqual(["Zhinu_Test:C_0402_Test", "Zhinu_Test:R_0603_Test"]);
    expect((await libs.search("", { filters: ["R_*"] })).map((h) => h.libId)).toEqual(["Zhinu_Test:R_0603_Test"]);
    expect((await libs.search("test made-up 0402")).map((h) => h.libId)).toEqual(["Zhinu_Test:C_0402_Test"]); // every word must match
    const two = await libs.find("test", { limit: 2 });
    expect([two.hits.length, two.total]).toEqual([2, 5]);
  });

  it("builds the index without blocking the session (a little at a time, D0177)", async () => {
    const fresh = new FootprintLibraries([FIXTURE]);
    let ran = false;
    setImmediate(() => (ran = true));
    const [a, b] = await Promise.all([fresh.search("R_0603"), fresh.search("SOT")]); // two at once share one build
    expect(ran).toBe(true); // other work ran while the index was being read
    expect(a[0]!.libId).toBe("Zhinu_Test:R_0603_Test");
    expect(b).toHaveLength(2);
    // Warmed by a part's card: the pad lookup works from the index as it fills.
    const warm = new FootprintLibraries([FIXTURE]);
    warm.warm();
    expect(warm.lookup()("Zhinu_Test:SOT-23_Test")).toEqual({ padNumbers: ["1", "2", "3"] });
  });

  it("parses a footprint for the preview", () => {
    const fp = libs.get("Zhinu_Test:USB_C_Power_Test")!;
    expect(fp.pads).toHaveLength(9);
    expect(fp.pads.filter((p) => p.type === "np_thru_hole")).toHaveLength(2);
    expect(fp.pads.find((p) => p.number === "S1")).toMatchObject({ type: "thru_hole", shape: "oval", drill: 0.6, copper: true });
    expect(fp.pads.find((p) => p.number === "5")?.copper).toBe(false);
    expect(fp.bounds).toEqual({ x0: -4.5, y0: -3.5, x1: 4.5, y1: 3.5 }); // the courtyard
    expect(fp.graphics.some((g) => g.layer === "F.SilkS")).toBe(true);
    expect(libs.get("../../etc:passwd")).toBeUndefined();
  });
});

describe("footprint filters and the pad ↔ pin check (KiCad's rules)", () => {
  it("matches ki_fp_filters like KiCad: lowercased, any one, library:name only with ':'", () => {
    expect(matchesFootprintFilters("Resistor_SMD:R_0603_1608Metric", ["R_*"])).toBe(true);
    expect(matchesFootprintFilters("Resistor_SMD:R_0603_1608Metric", ["r_*"])).toBe(true);
    expect(matchesFootprintFilters("Resistor_SMD:R_0603_1608Metric", ["C_*", "R_06??_*"])).toBe(true);
    expect(matchesFootprintFilters("Resistor_SMD:R_0603_1608Metric", ["Resistor_SMD:*"])).toBe(true);
    expect(matchesFootprintFilters("Resistor_SMD:R_0603_1608Metric", ["Resistor_THT:*"])).toBe(false);
    expect(matchesFootprintFilters("Resistor_SMD:R_0603_1608Metric", ["R_0603"])).toBe(false); // whole name
    expect(matchesFootprintFilters("Anything:X", [])).toBe(true);
  });

  it("counts a symbol's distinct pin numbers (stacked pins once)", () => {
    expect(symbolPinNumbers(sym(["1", "2", "2", "3"]))).toEqual(["1", "2", "3"]);
  });

  it("flags pins with no pad (error) and pads with no pin (warning)", () => {
    const usb = { padNumbers: ["1", "2", "3", "4", "S1"] };
    expect(compareFootprintPads(sym(["1", "2", "3", "4", "S1"]), "L:USB", usb)).toEqual([]);
    const r = compareFootprintPads(sym(["1", "2", "3", "4", "5", "6"], "SOT?23*"), "L:USB", usb);
    expect(r.map((x) => [x.kind, x.severity])).toEqual([["pin_without_pad", "error"], ["pad_without_pin", "warning"], ["filter_mismatch", "warning"]]);
    expect(r[0]!.pins).toEqual(["5", "6"]);
    expect(r[1]!.pads).toEqual(["S1"]);
    expect(r[0]!.message).toBe("Pins 5, 6 have no pad on L:USB");
  });

  it("ranks an exact name first", () => {
    const index = [{ libId: "A:R_0603_Long", description: "", tags: "", padCount: 2 }, { libId: "B:R_0603", description: "", tags: "", padCount: 2 }];
    expect(searchFootprints(index, "r_0603")[0]!.libId).toBe("B:R_0603");
  });
});

const kicad = new FootprintLibraries();
describe.skipIf(!kicad.available)("KiCad's installed footprint library (needs KiCad)", () => {
  it("finds the 0603 resistor with a resistor symbol's filters and pin count (the chooser's first search)", async () => {
    const t = Date.now();
    const hits = await kicad.search("0603 1608", { filters: ["R_*"], pinCount: 2, limit: 10 });
    console.log(`first search, index built: ${Date.now() - t} ms`);
    expect(hits[0]?.libId).toBe("Resistor_SMD:R_0603_1608Metric");
    expect(hits.every((h) => h.padCount === 2 && /:R_/.test(h.libId))).toBe(true);
  }, 60_000);
});
