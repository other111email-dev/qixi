import { describe, expect, it } from "vitest";
import { genericLibrary, genericVariant, placeCell } from "@zhinu/core";
import { parseSymbolLibrary } from "./schematic.ts";
import { libSymbolKicad, symbolLibraryText } from "./symbol-writer.ts";

describe("LibSymbol → KiCad library text (D0207)", () => {
  const lib = genericLibrary();
  const symbols = [
    ...Object.values(lib.cells).map((c) => c.symbol),
    placeCell(lib, lib.cells["OpAmp"]!, { package: "SOT-23-5" }).symbol,
    placeCell(lib, lib.cells["Conn_1x"]!, { pins: 6 }, genericVariant).symbol,
  ];

  it("reads back to the same symbol, for every generic cell", () => {
    const text = symbolLibraryText(symbols);
    const back = parseSymbolLibrary(text, "Zhinu_Generic");
    for (const s of symbols) {
      const got = back.get(s.libId.split(":")[1]!);
      expect(got, s.libId).toBeTruthy();
      expect(got!.symbol).toEqual(s);
    }
  });

  it("names unit blocks after the symbol, as KiCad embeds them", () => {
    const t = libSymbolKicad(lib.cells["R"]!.symbol);
    expect(t.split("\n")[0]).toMatch(/^\(symbol "Zhinu_Generic:R" \(pin_numbers \(hide yes\)\)/);
    expect(t).toContain('(symbol "R_1_1"');
    expect(libSymbolKicad(lib.cells["GND"]!.symbol)).toMatch(/^\(symbol "Zhinu_Generic:GND" \(power\)/);
  });

  // Batch 32 g3 (D0507): pins of length 0 (a square, no stick) and fields' places. TEST DATA.
  const drawn = {
    libId: "mine:DIV", fields: { Reference: "U", Value: "DIV", Footprint: "" }, power: "none" as const, unitCount: 1, pinNames: { offset: 0.508, hidden: false }, pinNumbersHidden: false,
    graphics: [{ kind: "rect" as const, a: { x: -5.08, y: 5.08 }, b: { x: 5.08, y: -5.08 }, unit: 0, bodyStyle: 1, width: 0.254, fill: "background" as const }],
    pins: [
      { number: "1", name: "IN", type: "input" as const, at: { x: -7.62, y: 0 }, angle: 0, length: 2.54, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 1 },
      { number: "3", name: "GND", type: "power_in" as const, at: { x: 0, y: -5.08 }, angle: 90, length: 0, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 1 },
    ],
  };

  it("a pin of length 0 round-trips through .kicad_sym", () => {
    const text = symbolLibraryText([drawn]);
    expect(text).toContain('(pin power_in line (at 0 -5.08 90) (length 0) (name "GND"');
    const back = parseSymbolLibrary(text, "mine").get("DIV")!.symbol;
    expect(back.pins).toEqual(drawn.pins);
  });

  it("writes the fields where the symbol keeps them, else where Zhinü always put them", () => {
    const old = libSymbolKicad(drawn);
    expect(old).toContain('(property "Reference" "U" (at 3.81 1.27 0) (effects (font (size 1.27 1.27)) (justify left)))');
    expect(old).toContain('(property "Value" "DIV" (at 3.81 -1.27 0) (effects (font (size 1.27 1.27)) (justify left)))');
    expect(old).toContain('(property "Footprint" "" (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes)))');
    const moved = libSymbolKicad({ ...drawn, fieldAt: { Reference: { at: { x: -5.08, y: 7.62 }, angle: 0, h: "left" }, Value: { at: { x: 0, y: -7.62 }, angle: 0, h: "center" } } });
    expect(moved).toContain('(property "Reference" "U" (at -5.08 7.62 0) (effects (font (size 1.27 1.27)) (justify left)))');
    expect(moved).toContain('(property "Value" "DIV" (at 0 -7.62 0) (effects (font (size 1.27 1.27))))');
    expect(parseSymbolLibrary(symbolLibraryText([{ ...drawn, fieldAt: { Reference: { at: { x: -5.08, y: 7.62 }, angle: 0, h: "left" } } }]), "mine").get("DIV")!.symbol.pins).toHaveLength(2);
  });
});
