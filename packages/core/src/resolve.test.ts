/** "ref.pin" resolution: ordinary parts ("Q301.1") and block pins with a dot in the name ("A1.J2.1", D0114). */
import { describe, expect, it } from "vitest";
import { SCHEMA_VERSION, type LibSymbol, type Project } from "./model.ts";
import { resolveTarget, splitPinRef } from "./resolve.ts";

const pin = (number: string, y: number) => ({ number, name: number, type: "passive" as const, at: { x: 0, y }, angle: 0, length: 0, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 });
const lib = (libId: string, pins: string[]): LibSymbol => ({ libId, fields: {}, power: "none", unitCount: 1, graphics: [], pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false, pins: pins.map((p, i) => pin(p, i * 2.54)) });
const sym = (uuid: string, ref: string, libId: string, x: number) => ({
  uuid, libId, at: { x, y: 0 }, rotation: 0 as const, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: ref, Value: ref }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false,
  annotations: [{ path: "/root", reference: ref, unit: 1 }],
});
const project = (): Project => ({
  schemaVersion: SCHEMA_VERSION, name: "t", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
  sheets: {
    "r.kicad_sch": {
      file: "r.kicad_sch", uuid: "root",
      libSymbols: { "Q:Q": lib("Q:Q", ["1", "2", "3"]), "Block:B": lib("Block:B", ["J2.1", "J2.2"]) },
      symbols: [sym("q", "Q301", "Q:Q", 0), sym("a", "A1", "Block:B", 30)],
      labels: [], wires: [], junctions: [], noConnects: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 },
    },
  },
});

describe("ref.pin", () => {
  it("splits an ordinary pin and a block pin with a dot", () => {
    const p = project();
    expect(splitPinRef(p, "Q301.1")).toEqual({ ref: "Q301", pin: "1" });
    expect(splitPinRef(p, "A1.J2.1")).toEqual({ ref: "A1", pin: "J2.1" });
    expect(splitPinRef(p, "Q301")).toBeUndefined();
  });
  it("resolves both to a pin anchor on the right part", () => {
    const p = project();
    for (const [t, id, pinName] of [["Q301.1", "q", "1"], ["A1.J2.1", "a", "J2.1"]] as const) {
      const a = resolveTarget(p, t, []).anchors[0]!;
      expect(a).toMatchObject({ type: "pin", id, pin: pinName });
    }
  });
});
