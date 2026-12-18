import { describe, expect, it } from "vitest";
import { findProductLink, productFieldCommands, productFields, productWhy, recognizeProductUrl } from "./distributor-urls.ts";
import { Engine } from "./engine.ts";
import { type Project, SCHEMA_VERSION } from "./model.ts";

// Real-shaped product links, as copied from each site's address bar.
describe("recognizing distributor product pages (D0092, D0104)", () => {
  it("Digi-Key: today's product pages carry the MPN; the older shape also the Digi-Key PN", () => {
    expect(recognizeProductUrl("https://www.digikey.com/en/products/detail/texas-instruments/NE5532P/277244")).toEqual({ distributor: "digikey", mpn: "NE5532P", url: "https://www.digikey.com/en/products/detail/texas-instruments/NE5532P/277244" });
    expect(recognizeProductUrl("https://www.digikey.de/de/products/detail/yageo/RC0603FR-0710KL/727212?s=N4IgTCBcDaIDIEsDOAHA9gYwK4BsAEAKgIYDmKcADCALoC%2BQA")).toMatchObject({ distributor: "digikey", mpn: "RC0603FR-0710KL" });
    expect(recognizeProductUrl("https://www.digikey.co.uk/en/products/detail/stmicroelectronics/STM32F103C8T6/1646338")).toMatchObject({ mpn: "STM32F103C8T6" });
    expect(recognizeProductUrl("https://www.digikey.com.au/en/products/detail/murata-electronics/GRM188R71H104KA93D/490664")).toMatchObject({ mpn: "GRM188R71H104KA93D" });
    // An MPN with a slash comes URL-encoded.
    expect(recognizeProductUrl("https://www.digikey.com/en/products/detail/microchip-technology/ATMEGA328P-AU%2FT/2357079")).toMatchObject({ mpn: "ATMEGA328P-AU/T" });
    expect(recognizeProductUrl("https://www.digikey.com/product-detail/en/texas-instruments/NE5532P/296-1395-5-ND/277244")).toMatchObject({ distributor: "digikey", partNumber: "296-1395-5-ND", mpn: "NE5532P" });
  });

  it("Mouser: by Mouser PN, or by manufacturer and MPN", () => {
    expect(recognizeProductUrl("https://www.mouser.com/ProductDetail/595-NE5532P")).toMatchObject({ distributor: "mouser", partNumber: "595-NE5532P" });
    expect(recognizeProductUrl("https://www.mouser.de/ProductDetail/603-RC0603FR-0710KL")).toMatchObject({ partNumber: "603-RC0603FR-0710KL" });
    expect(recognizeProductUrl("https://eu.mouser.com/ProductDetail/511-STM32F103C8T6")).toMatchObject({ partNumber: "511-STM32F103C8T6" });
    const byMpn = recognizeProductUrl("https://www.mouser.com/ProductDetail/Texas-Instruments/NE5532P?qs=X1J7HmVL2ZGyBfqhCZfLlQ%3D%3D");
    expect(byMpn).toMatchObject({ distributor: "mouser", mpn: "NE5532P" });
    expect(byMpn?.partNumber).toBeUndefined();
    expect(recognizeProductUrl("https://www.mouser.co.uk/ProductDetail/Murata-Electronics/GRM188R71H104KA93D?qs=hqM3L16%252BxlfL5x%2FVA%2Fsk5Q%3D%3D")).toMatchObject({ mpn: "GRM188R71H104KA93D" });
  });

  it("LCSC and JLCPCB: the C-number", () => {
    expect(recognizeProductUrl("https://www.lcsc.com/product-detail/Chip-Resistor-Surface-Mount_UNI-ROYAL-Uniroyal-Elec-0603WAF1002T5E_C25804.html")).toMatchObject({ distributor: "lcsc", partNumber: "C25804" });
    expect(recognizeProductUrl("https://www.lcsc.com/product-detail/C25804.html")).toMatchObject({ partNumber: "C25804" });
    expect(recognizeProductUrl("https://lcsc.com/product-detail/Multilayer-Ceramic-Capacitors-MLCC-SMD-SMT_YAGEO-CC0603KRX7R9BB104_C14663.html?s_z=n_C14663")).toMatchObject({ partNumber: "C14663" });
    expect(recognizeProductUrl("https://jlcpcb.com/partdetail/UniroyalElec-0603WAF1002T5E/C25804")).toMatchObject({ distributor: "lcsc", partNumber: "C25804" });
  });

  it("searches, home pages, look-alike hosts and other sites aren't product pages", () => {
    for (const u of [
      "https://www.digikey.com/en/products/result?keywords=NE5532",
      "https://www.digikey.com/",
      "https://www.mouser.com/c/?q=NE5532",
      "https://www.lcsc.com/search?q=NE5532",
      "https://jlcpcb.com/parts/componentSearch?searchTxt=C25804",
      "https://www.ti.com/lit/ds/symlink/ne5532.pdf",
      "https://not-digikey.com/en/products/detail/x/NE5532P/1",
      "https://digikey.com.evil.example/en/products/detail/x/NE5532P/1",
      "ftp://www.lcsc.com/product-detail/C25804.html",
      "NE5532P",
      "",
    ]) expect(recognizeProductUrl(u), u).toBeUndefined();
  });

  it("finds a product link in pasted or shared text", () => {
    expect(findProductLink("NE5532P – DigiKey\nhttps://www.digikey.com/en/products/detail/texas-instruments/NE5532P/277244")).toMatchObject({ mpn: "NE5532P" });
    expect(findProductLink("see (https://www.lcsc.com/product-detail/C25804.html).")).toMatchObject({ partNumber: "C25804" });
    expect(findProductLink("https://www.ti.com/product/NE5532 and nothing else")).toBeUndefined();
  });

  it("names the fields: LCSC, Digi-Key_PN, Mouser_PN, MPN", () => {
    expect(productFields(recognizeProductUrl("https://www.lcsc.com/product-detail/C25804.html")!)).toEqual([{ name: "LCSC", value: "C25804" }]);
    expect(productFields(recognizeProductUrl("https://www.mouser.com/ProductDetail/595-NE5532P")!)).toEqual([{ name: "Mouser_PN", value: "595-NE5532P" }]);
    expect(productFields(recognizeProductUrl("https://www.digikey.com/product-detail/en/texas-instruments/NE5532P/296-1395-5-ND/277244")!)).toEqual([
      { name: "Digi-Key_PN", value: "296-1395-5-ND" },
      { name: "MPN", value: "NE5532P" },
    ]);
  });
});

describe("the part bar's command (D0104): sets the fields through the command API, undoable, with the page as provenance", () => {
  const project = (): Project => ({
    schemaVersion: SCHEMA_VERSION, name: "t", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: {
      "r.kicad_sch": {
        file: "r.kicad_sch", uuid: "root", libSymbols: {}, wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 },
        symbols: [{
          uuid: "u5", libId: "Device:R", at: { x: 0, y: 0 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: "R5", Value: "10k" }, fieldStyles: {},
          inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference: "R5", unit: 1 }],
        }],
      },
    },
  });
  const ben = { kind: "human", id: "Ben" } as const;
  const fields = (e: Engine) => e.state.sheets["r.kicad_sch"]!.symbols[0]!.fields;

  it("Digi-Key (older link): both fields in one step; undo removes both", () => {
    const e = new Engine(project(), { now: () => "2026-11-18T10:00:00Z", newId: () => "x" });
    const link = recognizeProductUrl("https://www.digikey.com/product-detail/en/texas-instruments/NE5532P/296-1395-5-ND/277244")!;
    e.dispatch(ben, productFieldCommands(link, "u5"), { why: productWhy(link) });
    expect(fields(e)).toMatchObject({ "Digi-Key_PN": "296-1395-5-ND", MPN: "NE5532P" });
    // Who and why are on the transaction (the history the info card and `zhinu log` show).
    expect(e.log.at(-1)).toMatchObject({ kind: "do", actor: ben, why: "From the Digi-Key product page https://www.digikey.com/product-detail/en/texas-instruments/NE5532P/296-1395-5-ND/277244" });
    expect(e.log.at(-1)!.commands).toHaveLength(2);
    e.undo(ben);
    expect(fields(e)["Digi-Key_PN"]).toBeUndefined();
    expect(fields(e)["MPN"]).toBeUndefined();
  });

  it("LCSC: sets LCSC", () => {
    const e = new Engine(project(), { now: () => "t", newId: () => "x" });
    const link = recognizeProductUrl("https://jlcpcb.com/partdetail/UniroyalElec-0603WAF1002T5E/C25804")!;
    e.dispatch(ben, productFieldCommands(link, "u5"), { why: productWhy(link) });
    expect(fields(e).LCSC).toBe("C25804");
  });
});
