/** Cells from a distributor result (D0231): sourcing, kind, names. The result is TEST DATA shaped like parts.search's. */
import { expect, it } from "vitest";
import { cellFromSources, cellNameFrom, guessPartKind, sourcingOfPart } from "./library-author.ts";
import { LibraryCell } from "./library.ts";
import { genericLibrary } from "./generic-library.ts";
import type { PartResult } from "./parts.ts";

const at = "2026-11-26T00:00:00.000Z";
const hit: PartResult = {
  key: "ad817arz|analog devices", mpn: "AD817ARZ", manufacturer: "Analog Devices", description: "IC OPAMP VFB 1 CIRCUIT 8SOIC", package: "SOIC-8",
  datasheet: "https://example.com/ad817.pdf", lifecycle: "active", parameters: [], sources: ["digikey", "lcsc"], fetchedAt: at,
  offers: [
    { distributor: "Digi-Key", sku: "AD817ARZ-ND", via: "digikey", prices: [], fetchedAt: at },
    { distributor: "LCSC", sku: "c0000817", via: "lcsc", prices: [], fetchedAt: at, jlc: { library: "extended", asOf: at } },
  ],
};

it("takes manufacturer, MPN, LCSC (upper case), JLC class and distributor numbers from a result", () => {
  expect(sourcingOfPart(hit)).toEqual({ manufacturer: "Analog Devices", mpn: "AD817ARZ", alternates: [], distributors: { digikey: "AD817ARZ-ND", lcsc: "c0000817" }, lcsc: "C0000817", jlc: "extended" });
});

it("guesses a library kind from the symbol", () => {
  expect(guessPartKind({ libId: "Amplifier_Operational:AD817" })).toBe("opamp");
  expect(guessPartKind({ libId: "Device:R", reference: "R" })).toBe("resistor");
  // KiCad's Oscillator library is a "crystal" to part-kind.ts (D0209).
  expect(guessPartKind({ libId: "Oscillator:SiT8008xx-7x-xxE", reference: "X" })).toBe("crystal");
  expect(cellNameFrom(" SiT8008BI 12/33E ")).toBe("SiT8008BI_12_33E");
});

it("builds a real-part cell that the library schema accepts: fixed Value, its package, the result's datasheet", () => {
  const sym = genericLibrary().cells["R"]!.symbol;
  const c = LibraryCell.parse(cellFromSources({
    symbol: sym, kicadLib: "real-parts", part: hit, footprint: "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm", kind: "opamp",
    provenance: { origin: "human", createdBy: { kind: "human", id: "Ben" }, createdAt: at, verification: { level: "unverified", stale: false, history: [] } },
  }));
  expect(c).toMatchObject({ name: "AD817ARZ", kind: "opamp", datasheet: "https://example.com/ad817.pdf", parameters: { package: { type: "choice", choices: ["SOIC-8"], default: "SOIC-8" } }, views: { footprint: { byPackage: { "SOIC-8": { footprint: "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm" } } } } });
  expect(c.symbol.libId).toBe("real-parts:AD817ARZ");
  expect(c.parameters["value"]).toMatchObject({ default: "AD817ARZ", fixed: true, field: "Value" });
  expect(c.keywords).toEqual(expect.arrayContaining(["opamp", "ad817arz", "analog devices", "soic-8"]));
});
