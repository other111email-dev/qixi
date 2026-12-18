/** ERC and BOM helpers; the rules themselves are checked against kicad-cli in tests/kicad-oracle. */
import { describe, expect, it } from "vitest";
import { refRanges } from "./bom.ts";
import { strNumCmp } from "./erc.ts";

describe("strNumCmp (KiCad's StrNumCmp)", () => {
  it("compares numbers as numbers", () => {
    expect(["R10", "R2", "R1", "C3"].sort((a, b) => strNumCmp(a, b))).toEqual(["C3", "R1", "R2", "R10"]);
  });
  it("ignoring case compares upper-cased, so letters sort before '_'", () => {
    expect(strNumCmp("LEDABRT101", "LED_RST101", true)).toBeLessThan(0);
    expect(strNumCmp("Ra1", "RB1")).toBeGreaterThan(0); // case-sensitive: "a" > "B"
    expect(strNumCmp("Ra1", "RB1", true)).toBeLessThan(0);
  });
  it("a prefix sorts first", () => {
    expect(strNumCmp("U1", "U1A")).toBeLessThan(0);
    expect(strNumCmp("U1", "U1")).toBe(0);
  });
});

describe("refRanges (SCH_REFERENCE_LIST::Shorthand)", () => {
  it("makes ranges of three or more in a row", () => {
    expect(refRanges(["D2", "D3", "D4", "D5", "D11"])).toBe("D2-D5,D11");
    expect(refRanges(["C6", "C7"])).toBe("C6,C7");
    expect(refRanges(["PULUPEN201", "UART_EN201", "UART_EN202", "UART_EN203"])).toBe("PULUPEN201,UART_EN201-UART_EN203");
  });
});

describe("designators (ref_des.cpp CheckAnnotation)", async () => {
  const { runErc } = await import("./erc.ts");
  const lib = { libId: "Device:R", power: "none", pins: [{ number: "1", name: "~", type: "passive", at: { x: 0, y: 3.81 }, angle: 270, length: 1.27, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 }], graphics: [], fields: {}, pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false } as never;
  const sym = (uuid: string, reference: string, value = "1k") => ({ uuid, libId: "Device:R", at: { x: 0, y: 0 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: reference, Value: value }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference, unit: 1 }] });
  const project = (symbols: ReturnType<typeof sym>[]) => ({
    schemaVersion: 30, name: "t", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "r.kicad_sch": { file: "r.kicad_sch", uuid: "root", libSymbols: { "Device:R": lib }, symbols, wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  }) as never;
  it("reports the same designator on two parts", () => {
    const v = runErc(project([sym("a", "R1"), sym("b", "R1"), sym("c", "R2")])).filter((x) => x.rule === "duplicate_reference");
    expect(v.map((x) => x.items.map((i) => i.text))).toEqual([["R1", "R1"]]);
  });
  it("reports the first part not annotated yet", () => {
    const v = runErc(project([sym("a", "R?"), sym("b", "R?")])).filter((x) => x.rule === "unannotated");
    expect(v).toHaveLength(1);
  });
});

describe("pins that join without a wire (D0163)", async () => {
  const { runErc } = await import("./erc.ts");
  const pin = (number: string, y: number, angle: number) => ({ number, name: "~", type: "passive", at: { x: 0, y }, angle, length: 1.27, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 });
  const R = { libId: "Device:R", power: "none", pins: [pin("1", 3.81, 270), pin("2", -3.81, 90)], graphics: [], fields: {}, pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false, unitCount: 1 } as never;
  const GND = { libId: "power:GND", power: "global", pins: [{ ...pin("1", 0, 270), type: "power_in", hidden: true }], graphics: [], fields: {}, pinNames: { offset: 0, hidden: true }, pinNumbersHidden: true, unitCount: 1 } as never;
  const sym = (uuid: string, reference: string, y: number, libId = "Device:R") => ({ uuid, libId, at: { x: 0, y }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: reference, Value: "1k" }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference, unit: 1 }] });
  const project = (symbols: ReturnType<typeof sym>[], wires: { a: { x: number; y: number }; b: { x: number; y: number } }[] = []) => ({
    schemaVersion: 30, name: "t", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "r.kicad_sch": { file: "r.kicad_sch", uuid: "root", libSymbols: { "Device:R": R, "power:GND": GND }, symbols, wires, junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  }) as never;
  const touch = (p: never) => runErc(p).filter((x) => x.rule === "pin_touch" || x.rule === "same_position").map((x) => `${x.severity}: ${x.message}`);
  it("warns when two parts' pins touch with no wire, and where two parts sit on one spot", () => {
    // R2 sits right under R1: R1.2 and R2.1 meet at (0, 3.81).
    expect(touch(project([sym("a", "R1", 0), sym("b", "R2", 7.62)]))).toEqual(["warning: R1.2 and R2.1 are connected only by touching (no wire)"]);
    // Still connected (as in KiCad), so it's a warning, not a broken net.
    expect(touch(project([sym("a", "R1", 0), sym("b", "R2", 0)]))).toEqual(["warning: R1.1 and R2.1 are connected only by touching (no wire)", "warning: R1.2 and R2.2 are connected only by touching (no wire)", "warning: R1 and R2 are at exactly the same position"]);
  });
  it("is quiet when a wire shows the join, and for a power symbol on a pin (how KiCad schematics are drawn)", () => {
    expect(touch(project([sym("a", "R1", 0), sym("b", "R2", 7.62)], [{ a: { x: 0, y: 3.81 }, b: { x: 5.08, y: 3.81 } }]))).toEqual([]);
    expect(touch(project([sym("a", "R1", 0), sym("g", "#PWR01", 3.81, "power:GND")]))).toEqual([]);
  });
});
