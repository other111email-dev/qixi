/**
 * A small design for ink tests (D0074, D0128): R3 and C4 side by side, R7 alone, U1 → J2 (U1 pin 5
 * TX wired to J2 pin 1, labelled TXD), and U2 with five passives round it. Hand-made library
 * symbols, so no KiCad install is needed.
 */
import type { LibSymbol, Project, SymbolInstance } from "../../packages/core/src/model.ts";
import { pinLocation } from "../../packages/core/src/resolve.ts";

const pin = (number: string, name: string, x: number, y: number, angle: number) => ({ number, name, type: "passive" as const, at: { x, y }, angle, length: 2.54, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 });
const rect = (x0: number, y0: number, x1: number, y1: number) => ({ kind: "rect" as const, a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, unit: 0, bodyStyle: 0, width: 0.25, fill: "none" as const });
const lib = (libId: string, graphics: LibSymbol["graphics"], pins: LibSymbol["pins"]): LibSymbol => ({ libId, fields: {}, power: "none", unitCount: 1, graphics, pins, pinNames: { offset: 0.5, hidden: false }, pinNumbersHidden: false });

const LIBS: Record<string, LibSymbol> = {
  "Device:R": lib("Device:R", [rect(-1, -2.5, 1, 2.5)], [pin("1", "~", 0, 3.81, 270), pin("2", "~", 0, -3.81, 90)]),
  "MCU:U": lib("MCU:U", [rect(-5, -5, 5, 5)], [
    ...[3.81, 1.27, -1.27, -3.81].map((y, i) => pin(String(i + 1), "", -7.62, y, 0)),
    ...[3.81, 1.27, -1.27, -3.81].map((y, i) => pin(String(i + 5), i === 0 ? "TX" : "", 7.62, y, 180)),
  ]),
  "Conn:J": lib("Conn:J", [rect(-2, -4, 2, 4)], [pin("1", "", -5.08, 1.27, 0), pin("2", "", -5.08, -1.27, 0)]),
};
const sym = (ref: string, libId: string, x: number, y: number): SymbolInstance => ({ uuid: ref.toLowerCase(), libId, at: { x, y }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: ref }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference: ref, unit: 1 }] });

/** R3 and C4 side by side, R7 alone, U1 → J2, and U2 with five passives round it. */
export function inkDesign(): Project {
  const symbols = [
    sym("R3", "Device:R", 20, 20), sym("C4", "Device:R", 30, 20), sym("R7", "Device:R", 60, 20),
    sym("U1", "MCU:U", 20, 60), sym("J2", "Conn:J", 80, 60),
    sym("U2", "MCU:U", 60, 110), sym("R10", "Device:R", 45, 100), sym("R11", "Device:R", 45, 120), sym("R12", "Device:R", 75, 100), sym("C10", "Device:R", 75, 120), sym("C11", "Device:R", 60, 128),
  ];
  const p: Project = {
    schemaVersion: 30, name: "ink", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "r.kicad_sch": { file: "r.kicad_sch", uuid: "root", libSymbols: LIBS, symbols, wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  };
  // U1 pin 5 (TX) wired to J2 pin 1, labelled TXD.
  const a = pinLocation(p, "U1", "5")!.at, b = pinLocation(p, "J2", "1")!.at;
  const doc = p.sheets["r.kicad_sch"]!;
  doc.wires.push({ uuid: "w1", a, b: { x: b.x, y: a.y } }, { uuid: "w2", a: { x: b.x, y: a.y }, b });
  doc.labels.push({ uuid: "l1", kind: "local", text: "TXD", at: { x: a.x + 10, y: a.y }, angle: 0, size: 1.27 });
  return p;
}

