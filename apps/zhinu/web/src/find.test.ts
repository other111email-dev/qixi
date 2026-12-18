/** Find (D0082): what typing matches, without the AI. */
import { computeNetlist, pinLocation, type Project } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { findHits } from "./find.ts";

const Q = {
  libId: "Device:Q_NPN_BCE", fields: {}, power: "none" as const, unitCount: 1, graphics: [], pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false,
  pins: [["1", "B", 0], ["2", "C", 3], ["3", "E", -3], ["10", "X", 6]].map(([n, name, y]) => ({ number: n as string, name: name as string, type: "passive" as const, at: { x: 0, y: y as number }, angle: 0, length: 1, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 })),
};
const sym = (uuid: string, ref: string, value: string, x: number) => ({ uuid, libId: "Device:Q_NPN_BCE", at: { x, y: 10 }, rotation: 0 as const, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: ref, Value: value }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference: ref, unit: 1 }] });
function project(): Project {
  const p: Project = {
    schemaVersion: 30, name: "t", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "r.kicad_sch": { file: "r.kicad_sch", uuid: "root", libSymbols: { "Device:Q_NPN_BCE": Q }, symbols: [sym("q25", "Q25", "MMBT3904", 10), sym("q2", "Q2", "BC547", 40), sym("q250", "Q250", "MMBT3904", 70)], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  };
  p.sheets["r.kicad_sch"]!.labels.push({ uuid: "l1", kind: "local", text: "ECB_SW", at: pinLocation(p, "Q25", "2")!.at, angle: 0, size: 1.27 } as never);
  return p;
}
const name = () => "Root";

describe("findHits (D0082)", () => {
  const p = project();
  const nl = computeNetlist(p);
  it("finds parts by designator, the exact one first, and by value", () => {
    expect(findHits(p, nl, "q25", name).filter((h) => h.kind === "part").map((h) => h.label)).toEqual(["Q25", "Q250"]);
    expect(findHits(p, nl, "Q2", name)[0]!.label).toBe("Q2");
    expect(findHits(p, nl, "3904", name).map((h) => h.label)).toEqual(["Q25", "Q250"]);
    expect(findHits(p, nl, "root bc547", name).map((h) => h.label)).toEqual(["Q2"]);
  });
  it("lists a part's pins after a space, dot or 'pin', with names and nets, in number order", () => {
    const pins = findHits(p, nl, "Q25 ", name);
    expect(pins.map((h) => h.target)).toEqual(["Q25.1", "Q25.2", "Q25.3", "Q25.10"]);
    expect(pins[1]!.detail).toContain("net /ECB_SW");
    for (const q of ["Q25.1", "q25 pin 1", "Q25 1", "q25pin1", "Q25-1", "Q25:1", "Q25/1"]) expect(findHits(p, nl, q, name).map((h) => h.target)).toEqual(["Q25.1", "Q25.10"]);
    expect(findHits(p, nl, "Q25 E", name).map((h) => h.target)).toEqual(["Q25.3"]);
  });
  it("finds nets, and nothing for a description (that's for the chat)", () => {
    expect(findHits(p, nl, "ecb", name).map((h) => h.target)).toContain("net:/ECB_SW");
    expect(findHits(p, nl, "the ECB switch transistor", name)).toEqual([]);
  });
});
