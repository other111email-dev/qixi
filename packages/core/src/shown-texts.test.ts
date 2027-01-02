import { expect, test } from "vitest";
import { isShown, showable, showTexts, shownText } from "./shown-texts.ts";
import type { LibSymbol, SymbolInstance } from "./model.ts";

const text = (x: number, y: number, hidden = false) => ({ at: { x, y }, style: { size: 1.27, angle: 0, h: "left", v: "center", hidden, bold: false, italic: false } });
const lib = { libId: "Device:C", power: "none", unitCount: 1, graphics: [{ kind: "rect", a: { x: -2, y: -1 }, b: { x: 2, y: 1 }, width: 0, fill: "none", unit: 0, bodyStyle: 0 }], pins: [], pinNames: {} } as unknown as LibSymbol;
const part = (o: Partial<SymbolInstance> = {}) => ({
  uuid: "u", libId: "Device:C", at: { x: 50, y: 50 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1, annotations: [], fieldsAutoplaced: true,
  fields: { Reference: "C1", Value: "1u", Footprint: "Capacitor_SMD:C_0402_1005Metric", MPN: "", "House number": "10-0042", ki_keywords: "cap" },
  fieldStyles: { Reference: text(53, 49), Value: text(53, 51), Footprint: text(50, 50, true) }, ...o,
}) as unknown as SymbolInstance;

test("a footprint reads as its package, every other field as it is", () => {
  expect(["Capacitor_SMD:C_0402_1005Metric", "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm", "Package_QFP:LQFP-48_7x7mm_P0.5mm", "Qixi_Parts:LM358DR2G_SOIC-8_cecb37b7", "Package_TO_SOT_SMD:SOT-23-5", "TestPoint:TestPoint_Keystone_5015_Micro_Mini"].map((f) => shownText("Footprint", f)))
    .toEqual(["0402", "SOIC-8", "LQFP-48", "SOIC-8", "SOT-23-5", "TestPoint_Keystone_5015_Micro_Mini"]);
  expect(shownText("Value", "Capacitor_SMD:C_0402_1005Metric")).toBe("Capacitor_SMD:C_0402_1005Metric");
});

test("any field with something in it can be shown, KiCad's own ones and empty ones can't", () => {
  expect(showable(part())).toEqual(["Reference", "Value", "Footprint", "House number"]);
});

test("hiding closes the gap, showing brings the person's own field, and what fields say stays", () => {
  const s = part(), was = JSON.stringify(s.fields);
  expect(showTexts(s, lib, { Value: false, "House number": true })).toBe(true);
  expect([isShown(s, "Value"), isShown(s, "House number"), isShown(s, "Reference")]).toEqual([false, true, true]);
  expect(s.fieldStyles["House number"]!.at).not.toEqual(s.fieldStyles["Reference"]!.at);
  expect(JSON.stringify(s.fields)).toBe(was);
  expect(showTexts(s, lib, { Value: false, MPN: true, Nothing: true })).toBe(false);
});

test("texts a person placed stay where they are; only the new one gets a place", () => {
  const s = part({ fieldsAutoplaced: false });
  showTexts(s, lib, { Footprint: true });
  expect([s.fieldStyles["Reference"]!.at, s.fieldStyles["Value"]!.at]).toEqual([{ x: 53, y: 49 }, { x: 53, y: 51 }]);
  expect(s.fieldStyles["Footprint"]!.at).not.toEqual({ x: 50, y: 50 });
});
