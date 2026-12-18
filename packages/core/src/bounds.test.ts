import { describe, expect, it } from "vitest";
import { findFreeSpot, libSymbolBox, overlaps, symbolBox } from "./bounds.ts";
import type { LibSymbol, SheetDoc } from "./model.ts";

const R: LibSymbol = {
  libId: "Device:R", fields: {}, power: "none", unitCount: 1, pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false,
  graphics: [{ kind: "rect", a: { x: -1, y: 2.5 }, b: { x: 1, y: -2.5 }, unit: 0, bodyStyle: 0, width: 0.25, fill: "none" } as never],
  pins: [
    { number: "1", name: "", type: "passive", at: { x: 0, y: 3.81 }, angle: 270, length: 1.27, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 },
    { number: "2", name: "", type: "passive", at: { x: 0, y: -3.81 }, angle: 90, length: 1.27, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 },
  ],
};
const doc = (n: number): SheetDoc =>
  ({
    file: "s", uuid: "u", libSymbols: { "Device:R": R }, wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 },
    symbols: Array.from({ length: n }, (_, i) => ({ uuid: `r${i}`, libId: "Device:R", at: { x: 100 + i * 7.62, y: 100 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1, fields: {}, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [] })),
  }) as unknown as SheetDoc;

describe("outlines and free space (D0037)", () => {
  it("a resistor's outline covers its body and pins, turned with the part", () => {
    expect(libSymbolBox(R, { x: 0, y: 0 }, 0, null)).toEqual({ min: { x: -1, y: -3.81 }, max: { x: 1, y: 3.81 } });
    const turned = libSymbolBox(R, { x: 0, y: 0 }, 90, null);
    expect(turned.max.x - turned.min.x).toBeCloseTo(7.62);
  });

  it("finds room beside the circuit, not on top of it and not far away", () => {
    const d = doc(4);
    const spot = findFreeSpot(d, 2, 7.62, false)!;
    const box = { min: spot, max: { x: spot.x + 2, y: spot.y + 7.62 } };
    expect(d.symbols.some((s) => overlaps(box, symbolBox(d, s), 2.54))).toBe(false);
    expect(Math.hypot(spot.x - 110, spot.y - 100)).toBeLessThan(40);
  });

  it("on a bounded page, stays on the paper or reports there's no room", () => {
    expect(findFreeSpot(doc(0), 50, 50, true)).toBeDefined();
    expect(findFreeSpot(doc(0), 400, 50, true)).toBeUndefined();
  });
});
