/**
 * Test design for PCB layout (D0094, D0095): a small MCU board.
 * U1 (8 pins: +3V3 on 1 and 5, GND on 2 and 6, XIN/XOUT on 3/4, SDA/SCL on
 * 7/8) with decoupling caps C1–C3, crystal Y1 with load caps C4/C5, pull-up
 * R1, all in block "MCU"; J1 (I2C, Board Edge = right), J2 (power), R9.
 * Each pin gets a global label naming its net.
 */
import type { LibSymbol, Project, SymbolInstance } from "../../packages/core/src/model.ts";

const pin = (n: string, y: number) => ({ number: n, name: "", type: "passive" as const, at: { x: 0, y }, angle: 0, length: 0, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 });
const lib = (libId: string, pins: number): LibSymbol => ({ libId, fields: {}, power: "none", unitCount: 1, graphics: [], pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false, pins: Array.from({ length: pins }, (_, i) => pin(String(i + 1), i * 10)) });

/** Parts with one label per pin naming its net (library y is up: pin k lands at y = −(k−1)·10). */
export function mcuProject(): Project {
  const parts: [string, string, string, string[], Record<string, string>?][] = [
    ["U1", "MCU:Chip8", "MCU", ["+3V3", "GND", "XIN", "XOUT", "+3V3", "GND", "SDA", "SCL"], { Footprint: "Package_DFN_QFN:QFN-8_7x7mm", Block: "MCU" }],
    ["C1", "Device:C", "100n", ["+3V3", "GND"], { Footprint: "Capacitor_SMD:C_0603_1608Metric", Block: "MCU" }],
    ["C2", "Device:C", "100n", ["+3V3", "GND"], { Footprint: "Capacitor_SMD:C_0603_1608Metric", Block: "MCU" }],
    ["C3", "Device:C", "10u", ["+3V3", "GND"], { Footprint: "Capacitor_SMD:C_0805_2012Metric", Block: "MCU" }],
    ["Y1", "Device:Crystal", "8MHz", ["XIN", "XOUT"], { Footprint: "Crystal:Crystal_SMD_3225-4Pin_3.2x2.5mm", Block: "MCU" }],
    ["C4", "Device:C", "18p", ["XIN", "GND"], { Footprint: "Capacitor_SMD:C_0402_1005Metric", Block: "MCU" }],
    ["C5", "Device:C", "18p", ["XOUT", "GND"], { Footprint: "Capacitor_SMD:C_0402_1005Metric", Block: "MCU" }],
    ["R1", "Device:R", "4k7", ["+3V3", "SDA"], { Footprint: "Resistor_SMD:R_0603_1608Metric", Block: "MCU" }],
    ["J1", "Connector:Conn_01x04", "I2C", ["+3V3", "SDA", "SCL", "GND"], { Footprint: "Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical", "Board Edge": "right" }],
    ["J2", "Connector:Conn_01x02", "PWR", ["+3V3", "GND"], { Footprint: "Connector_PinHeader_2.54mm:PinHeader_1x02_P2.54mm_Vertical" }],
    ["R9", "Device:R", "1k", ["SCL", "GND"], { Footprint: "Resistor_SMD:R_0603_1608Metric" }],
  ];
  const libs: Record<string, LibSymbol> = {};
  const symbols: SymbolInstance[] = [];
  const labels: Project["sheets"][string]["labels"] = [];
  parts.forEach(([ref, libId, value, nets, fields], i) => {
    libs[libId] = lib(libId, nets.length);
    const x = i * 30;
    symbols.push({ uuid: ref.toLowerCase(), libId, at: { x, y: 0 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: ref, Value: value, ...fields }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference: ref, unit: 1 }] });
    nets.forEach((n, k) => labels.push({ uuid: `l-${ref}-${k}`, kind: "global", text: n, at: { x, y: -k * 10 }, angle: 0, size: 1.27, shape: "passive" } as never));
  });
  return {
    schemaVersion: 30, name: "mcu", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "r.kicad_sch": { file: "r.kicad_sch", uuid: "root", libSymbols: libs, symbols, labels, wires: [], junctions: [], noConnects: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  } as Project;
}

