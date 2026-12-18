/** Test fixture for signal chains (Qixi Q0038): not exported from the package. */
import type { Project } from "./model.ts";

const pin = (n: string, y: number) => ({ number: n, name: "", type: "passive" as const, at: { x: 0, y }, angle: 0, length: 0, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 });
const sym = (uuid: string, ref: string, x: number, libId = "Device:R", value = "1k") => ({ uuid, libId, at: { x, y: 0 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: ref, Value: value }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference: ref, unit: 1 }] });
const label = (uuid: string, text: string, x: number, y: number) => ({ uuid, kind: "local" as const, text, at: { x, y }, angle: 0, size: 1.27 });

/**
 * IN -R1- A -R2- B -R3- OUT, with C1 from A to GND (a shunt part) and R4 from B to OUT2 (a branch).
 * A part's pin 1 is at (x, 0), pin 2 at (x, -10) (library y is up).
 */
export function chainsProject(): Project {
  return {
    schemaVersion: 30, name: "t", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: {
      "r.kicad_sch": {
        file: "r.kicad_sch", uuid: "root",
        libSymbols: {
          "Device:R": { libId: "Device:R", fields: {}, power: "none", unitCount: 1, graphics: [], pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false, pins: [pin("1", 0), pin("2", 10)] },
          "power:GND": { libId: "power:GND", fields: {}, power: "global", unitCount: 1, graphics: [], pinNames: { offset: 0, hidden: true }, pinNumbersHidden: true, pins: [{ ...pin("1", 0), type: "power_in", hidden: true }] },
        } as never,
        symbols: [sym("r1", "R1", 0), sym("r2", "R2", 20), sym("r3", "R3", 40), sym("c1", "C1", 60), sym("g1", "#PWR01", 60, "power:GND", "GND"), sym("r4", "R4", 80)].map((s) => (s.uuid === "g1" ? { ...s, at: { x: 60, y: -10 } } : s)),
        labels: [
          label("l1", "IN", 0, 0), label("l2", "A", 0, -10),
          label("l3", "A", 20, 0), label("l4", "B", 20, -10),
          label("l5", "B", 40, 0), label("l6", "OUT", 40, -10),
          label("l7", "A", 60, 0),
          label("l8", "B", 80, 0), label("l9", "OUT2", 80, -10),
        ],
        wires: [], junctions: [], noConnects: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 },
      },
    },
  } as never;
}

