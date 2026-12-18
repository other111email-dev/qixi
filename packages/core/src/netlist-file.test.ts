import { describe, expect, it } from "vitest";
import { Engine } from "./engine.ts";
import type { Project } from "./model.ts";
import { NETLIST_FORMAT, plainNetlist, plainNetlistText, readPlainNetlist } from "./netlist-file.ts";

/** R1 between two labelled nets, IN and OUT, with a footprint. */
function project(): Project {
  const pin = (n: string, name: string, y: number) => ({ number: n, name, type: "passive" as const, at: { x: 0, y }, angle: 0, length: 0, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 });
  return {
    schemaVersion: 30, name: "t", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: {
      "r.kicad_sch": {
        file: "r.kicad_sch", uuid: "root",
        libSymbols: { "Device:R": { libId: "Device:R", fields: {}, power: "none", unitCount: 1, graphics: [], pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false, pins: [pin("2", "B", 10), pin("1", "A", 0)] } },
        symbols: [{ uuid: "r1", libId: "Device:R", at: { x: 0, y: 0 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: "R1", Value: "100k", Footprint: "R_0603" }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference: "R1", unit: 1 }] }],
        labels: [
          { uuid: "l1", kind: "local", text: "IN", at: { x: 0, y: 0 }, angle: 0, size: 1.27 },
          { uuid: "l2", kind: "local", text: "OUT", at: { x: 0, y: -10 }, angle: 0, size: 1.27 },
        ],
        wires: [], junctions: [], noConnects: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 },
      },
    },
  };
}

describe("the plain netlist (D0506)", () => {
  it("lists parts with value, library id, footprint, ids and pins by number with their nets, and the nets with their pins", () => {
    const nl = plainNetlist(project());
    expect(nl).toMatchObject({ format: NETLIST_FORMAT, schemaVersion: 1, cell: "t" });
    expect(nl.parts).toEqual([{ ref: "R1", value: "100k", libId: "Device:R", footprint: "R_0603", ids: ["r1"], pins: [{ pin: "1", name: "A", net: "/IN" }, { pin: "2", name: "B", net: "/OUT" }] }]);
    expect(nl.nets.map((n) => [n.name, n.pins])).toEqual(expect.arrayContaining([["/IN", ["R1.1"]], ["/OUT", ["R1.2"]]]));
  });

  it("has no knowledge in it, and reads back", () => {
    let n = 0;
    const e = new Engine(project(), { now: () => "t", newId: () => `id-${++n}` });
    e.dispatch({ kind: "human", id: "Ben" }, [{ type: "knowledge.add", args: { target: { type: "symbol", id: "r1" }, kind: "role", text: "grid leak" } }]);
    const text = plainNetlistText(e.state);
    expect(text).not.toContain("grid leak");
    expect(text).toBe(plainNetlistText(e.state)); // stable
    expect(readPlainNetlist(text)?.parts[0]?.ref).toBe("R1");
    expect(readPlainNetlist('{"format":"zhinu-enriched-netlist"}')).toBeUndefined();
  });
});
