/** What a right-click on a schematic is about (D0165, D0518): right under the pointer first, then the nearest. */
import { computeNetlist, type LibSymbol, type Project, type SheetDoc, type SymbolInstance } from "@zhinu/core";
import { buildScene } from "@zhinu/render";
import { describe, expect, it } from "vitest";
import { askTargetsAt } from "./ask-targets.ts";
import { objectBoxes } from "./draw.ts";

const P = (x: number, y: number) => ({ x, y });
const ground = {
  libId: "power:GND", power: "global", unitCount: 1, pinNames: { offset: 0, hidden: true }, pinNumbersHidden: true, fields: {},
  graphics: [{ kind: "polyline", unit: 0, bodyStyle: 0, pts: [P(0, 0), P(0, -2)], fill: "none", width: 0 }, { kind: "polyline", unit: 0, bodyStyle: 0, pts: [P(-1, -2), P(1, -2)], fill: "none", width: 0 }],
  pins: [{ number: "1", name: "GND", type: "power_in", at: P(0, 0), angle: 270, length: 0, unit: 0, bodyStyle: 0, hidden: false }],
} as unknown as LibSymbol;
const gnd = { uuid: "g", libId: "power:GND", at: P(20, 30), rotation: 0, mirror: null, unit: 1, bodyStyle: 1, inBom: false, onBoard: false, dnp: false, fields: { Reference: "#PWR1", Value: "GND" }, fieldStyles: {}, annotations: [{ path: "/root", reference: "#PWR1", unit: 1 }] } as unknown as SymbolInstance;
const doc: SheetDoc = {
  file: "r", uuid: "root", libSymbols: { "power:GND": ground }, symbols: [gnd], junctions: [], noConnects: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: P(297, 210),
  wires: [{ uuid: "long", a: P(24, 0), b: P(24, 60) }],
  labels: [{ uuid: "l", kind: "local", text: "sig", at: P(24, 0), angle: 0, size: 1.27 }],
};
const project = { schemaVersion: 32, name: "t", rootFile: "r", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {}, sheets: { r: doc } } as Project;
const scene = buildScene(project), netlist = computeNetlist(project);
const at = (x: number, y: number, slack: number) => askTargetsAt(P(x, y), { project, scene, boxes: objectBoxes(scene), netlist, items: [], slack });

describe("a right-click", () => {
  it("zoomed out: the wire under the pointer, not the smaller ground beside it", () => {
    expect(at(24, 31, 6).map((r) => [r.kind, r.id])).toEqual([["net", netlist.itemNets.get("/root|long")]]);
  });
  it("on a power symbol: its net", () => {
    expect(at(20, 31, 1).map((r) => [r.kind, r.id])).toEqual([["net", "GND"]]);
  });
  it("beside both: the nearer one", () => {
    expect(at(26, 31, 6)[0]!.id).toMatch(/sig$/);
    expect(at(15.5, 31, 9)[0]!.id).toBe("GND");
  });
  it("on nothing: nothing", () => {
    expect(at(80, 80, 6)).toEqual([]);
  });
});
