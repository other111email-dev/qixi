/** The symbol editor's model (D0233): edits, undo, the pin-table generator, checks. */
import { expect, it } from "vitest";
import { applySymbolEdit, checkSymbol, historyOf, parsePinTable, pinMapByNumber, symbolEdit, symbolFromPinTable, symbolRedo, symbolUndo } from "./symbol-edit.ts";
import type { LibPin, LibSymbol } from "./model.ts";

const pin = (number: string, name: string, x: number, y: number, angle = 0, unit = 1): LibPin => ({ number, name, type: "passive", at: { x, y }, angle, length: 2.54, hidden: false, nameSize: 1.27, numberSize: 1.27, unit, bodyStyle: 1 });
const blank = (): LibSymbol => ({ libId: "Lib:SW", fields: { Reference: "SW", Value: "SW" }, power: "none", unitCount: 1, pins: [], graphics: [], pinNames: { offset: 0.508, hidden: false }, pinNumbersHidden: false });

// A dual op amp's table as copied from a datasheet (SOIC-8 pinout; LM358-style, TEST DATA).
const DUAL = `Pin  Name  Type     Unit
1    OUTA  output   A
2    -INA  input    A
3    +INA  input    A
4    V-    power
5    +INB  input    B
6    -INB  input    B
7    OUTB  output   B
8    V+    power`;

it("reads a pasted pin table: numbers, names, types, units; skips the header", () => {
  const rows = parsePinTable(DUAL);
  expect(rows).toHaveLength(8);
  expect(rows[0]).toEqual({ number: "1", name: "OUTA", type: "output", unit: "A" });
  expect(rows[3]).toEqual({ number: "4", name: "V-", type: "power_in" });
  expect(parsePinTable("1, VIN, power, top\n2,GND\n3\tOUT\toutput")).toEqual([
    { number: "1", name: "VIN", type: "power_in", side: "top" }, { number: "2", name: "GND" }, { number: "3", name: "OUT", type: "output" },
  ]);
});

it("makes a dual op amp: units A and B, the supply pins in a third unit, pins numbered as the table", () => {
  const sym = symbolFromPinTable(parsePinTable(DUAL), { name: "DUAL-OPAMP" });
  expect(sym.unitCount).toBe(3);
  const by = (u: number) => sym.pins.filter((p) => p.unit === u).map((p) => `${p.number}:${p.name}`).sort();
  expect(by(1)).toEqual(["1:OUTA", "2:-INA", "3:+INA"]);
  expect(by(2)).toEqual(["5:+INB", "6:-INB", "7:OUTB"]);
  expect(by(3)).toEqual(["4:V-", "8:V+"]);
  // Outputs on the right (pin points left, 180), inputs on the left, V+ on top, V- at the bottom.
  expect(sym.pins.find((p) => p.name === "OUTA")!.angle).toBe(180);
  expect(sym.pins.find((p) => p.name === "+INA")!.angle).toBe(0);
  expect(sym.pins.find((p) => p.name === "V+")!.angle).toBe(270);
  expect(sym.pins.find((p) => p.name === "V-")!.angle).toBe(90);
  expect([1, 2, 3].map((u) => sym.graphics.filter((g) => g.unit === u).length)).toEqual([1, 1, 1]);
  expect(checkSymbol(sym).filter((c) => !c.ok)).toEqual([]);
});

it("draws a switch with a pin in the middle by edits; undo and redo walk them back and forth", () => {
  let h = historyOf(blank());
  h = symbolEdit(h, { op: "addGraphic", graphic: { kind: "circle", center: { x: -2.54, y: 0 }, radius: 0.5, unit: 0, bodyStyle: 1, width: 0.254, fill: "none" } });
  h = symbolEdit(h, { op: "addGraphic", graphic: { kind: "polyline", pts: [{ x: -2.54, y: 0 }, { x: 2.54, y: 1.27 }], unit: 0, bodyStyle: 1, width: 0.254, fill: "none" } });
  h = symbolEdit(h, { op: "addPin", pin: pin("1", "A", -5.08, 0, 0) });
  h = symbolEdit(h, { op: "addPin", pin: pin("2", "B", 5.08, 0, 180) });
  // A pin in the middle of the body, pointing nowhere (a dot), as Ben's switch needs.
  h = symbolEdit(h, { op: "addPin", pin: { ...pin("3", "C", 0, 0, 90), length: 0 } });
  expect(h.now.pins.map((p) => p.number)).toEqual(["1", "2", "3"]);
  h = symbolEdit(h, { op: "move", items: [{ kind: "pin", index: 2 }, { kind: "graphic", index: 0 }], dx: 1.27, dy: -1.27 });
  expect(h.now.pins[2]!.at).toEqual({ x: 1.27, y: -1.27 });
  expect(h.now.graphics[0]).toMatchObject({ center: { x: -1.27, y: -1.27 } });
  h = symbolEdit(h, { op: "duplicate", items: [{ kind: "pin", index: 1 }], dx: 0, dy: -2.54 });
  expect(h.now.pins.at(-1)).toMatchObject({ number: "4", name: "B", at: { x: 5.08, y: -2.54 } });
  h = symbolEdit(h, { op: "delete", items: [{ kind: "pin", index: 3 }] });
  expect(h.now.pins).toHaveLength(3);
  h = symbolUndo(symbolUndo(h));
  expect(h.now.pins[2]!.at).toEqual({ x: 1.27, y: -1.27 });
  expect(h.now.pins).toHaveLength(3);
  h = symbolRedo(h);
  expect(h.now.pins).toHaveLength(4);
  expect(checkSymbol(h.now).find((c) => c.id === "numbers")!.ok).toBe(true);
});

it("checks: duplicate numbers, pins on one spot, empty units", () => {
  const s = applySymbolEdit(applySymbolEdit(blank(), { op: "addPin", pin: pin("1", "A", 0, 0) }), { op: "addPin", pin: pin("1", "B", 0, 0) });
  const c = checkSymbol({ ...s, unitCount: 2 });
  expect(c.find((x) => x.id === "numbers")).toMatchObject({ ok: false, message: "Pin number used twice: 1" });
  expect(c.find((x) => x.id === "stacked")).toMatchObject({ ok: false });
  expect(c.find((x) => x.id === "units")).toMatchObject({ ok: false, message: "Unit B has nothing" });
});

it("keeps pins by number when parts are updated to an edited cell", () => {
  expect(pinMapByNumber([{ number: "1" }, { number: "2" }, { number: "3" }], [{ number: "1" }, { number: "3" }, { number: "4" }])).toEqual({ "1": "1", "3": "3" });
});
