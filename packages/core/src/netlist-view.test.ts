import { describe, expect, it } from "vitest";
import type { NetlistResult } from "./connectivity.ts";
import { Engine, type Host } from "./engine.ts";
import type { InterconnectTable } from "./interconnect.ts";
import type { LibSymbol, Project } from "./model.ts";
import { connectorsTable, partNetsTable, portedCell, systemNetsTable, systemPartsTable } from "./netlist-view.ts";
import type { Actor } from "./provenance.ts";
import { ITEM_FIELD, type SystemNetlist } from "./system.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const SHEET = "root.kicad_sch";
function host(): Host {
  let t = 0, n = 0;
  return { now: () => `2026-12-12T23:00:${String(t++).padStart(2, "0")}Z`, newId: () => `id-${++n}` };
}
const pin = (number: string, y: number) => ({ number, name: "~", type: "passive", at: { x: 0, y }, angle: 270, length: 2.54, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 }) as LibSymbol["pins"][number];
const sym = (libId: string): LibSymbol => ({ libId, fields: { Reference: "A", Value: "x" }, power: "none", unitCount: 1, pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false, pins: [pin("1", 3.81), pin("2", -3.81)], graphics: [] });
function cell(): Engine {
  const p = {
    schemaVersion: 30, name: "sys", rootFile: SHEET, warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { [SHEET]: { file: SHEET, uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  } as unknown as Project;
  return new Engine(p, host());
}
const node = (ref: string, p: string, pinName = "~") => ({ ref, pin: p, pinName, pinType: "passive" as const });
const netlist = (nets: [string, ReturnType<typeof node>[]][]): NetlistResult => ({ nets: nets.map(([name, nodes]) => ({ name, nodes, power: name === "GND" })) }) as unknown as NetlistResult;

describe("the Netlist window's pivots (batch 35 n2, D0517)", () => {
  it("a cell drawn in Zhinü isn't ported; an import, a link read from a drawing or a recorded check makes it ported", () => {
    const e = cell();
    e.dispatch(ben, { type: "symbol.place", args: { sheet: SHEET, libSymbol: sym("Device:R"), at: { x: 20, y: 50 }, rotation: 0, fields: { Reference: "R1", Value: "1k" } } });
    expect(portedCell(e.state)).toEqual({ ported: false, why: [] });
    expect(portedCell(undefined).ported).toBe(false);

    const imported = JSON.parse(JSON.stringify(e.state)) as Project;
    const id = Object.keys(imported.provenance)[0]!;
    imported.provenance[id] = { ...imported.provenance[id]!, origin: "imported", source: { type: "import", ref: "old.kicad_sch" } } as never;
    expect(portedCell(imported)).toEqual({ ported: true, why: ["imported from old.kicad_sch"] });

    // link_connectors' `source` note (agent porting a harness drawing).
    const linked = { ...e.state, knowledge: { f1: { text: "Link A1.J1 ↔ W1.J1 (8 pins) came from: harness PDF p.3", sources: ["harness PDF p.3"] } } } as unknown as Project;
    expect(portedCell(linked)).toEqual({ ported: true, why: ["links read from harness PDF p.3"] });
    // Other notes don't count.
    expect(portedCell({ ...e.state, knowledge: { f1: { text: "R1 sets the gain", sources: [] } } } as unknown as Project).ported).toBe(false);

    // Checks already recorded are never hidden.
    const checked = { ...cell().state, interconnect: { checks: { "A1.J1>A2.J5#1": { level: "verified", by: "Ben", kind: "human", at: "x", hash: "h", history: [] } } } } as Project;
    expect(portedCell(checked)).toEqual({ ported: true, why: ["1 interconnect row checked"] });
  });

  it("Part, This cell: one row per part with the net on each pin; power symbols left out", () => {
    const t = partNetsTable(netlist([["VIN", [node("R1", "1"), node("U1", "3", "IN+")]], ["GND", [node("R1", "2"), node("#PWR01", "1")]]]));
    expect(t.rows.map((r) => [r.id, r.cells["Nets"]])).toEqual([["R1", "1 VIN, 2 GND"], ["U1", "3 (IN+) VIN"]]);
    expect(t.rows[0]!.anchors).toEqual([{ type: "net", name: "VIN" }, { type: "net", name: "GND" }]);
  });

  it("Connector / board, This cell: J/P parts, and a placed board's contacts grouped by its connector", () => {
    const e = cell();
    const a1 = e.dispatch(ben, { type: "symbol.place", args: { sheet: SHEET, libSymbol: sym("Sys:Board"), at: { x: 20, y: 50 }, rotation: 0, fields: { Reference: "A1", Value: "main", [ITEM_FIELD]: "main" } } }).created[0]!;
    e.dispatch(ben, { type: "symbol.setField", args: { uuid: a1, name: "Reference", value: "A1" } });
    const nl = netlist([
      ["sda", [node("A1", "J1.2"), node("J3", "1"), node("R1", "1")]],
      ["v12", [node("A1", "J1.1"), node("A1", "J2.1")]],
    ]);
    const t = connectorsTable(e.state, nl);
    expect(t.rows.map((r) => [r.cells["Ref"], r.cells["Connector"], r.cells["Nets"]])).toEqual([
      ["A1", "J1", "1 v12, 2 sda"],
      ["A1", "J2", "1 v12"],
      ["J3", "J3", "1 sda"],
    ]);
  });

  const sn: SystemNetlist = {
    instances: [{ path: "", item: "sys", name: "sys" }, { path: "A1", item: "a", name: "Main", block: "A1" }, { path: "A2", item: "b", name: "Motor", block: "A2" }],
    nets: [{ name: "S1 = A1:VBAT = A2:VIN", members: [{ path: "", item: "sys", net: "S1" }, { path: "A1", item: "a", net: "VBAT" }, { path: "A2", item: "b", net: "VIN" }], pins: [{ path: "A1", item: "a", pin: "J1.1" }, { path: "A2", item: "b", pin: "J5.1" }] }],
    problems: [],
  };

  it("Net, The system: board nets joined, contacts; Verified only when asked (a ported cell)", () => {
    const plain = systemNetsTable(sn);
    expect(plain.columns.map((c) => c.key)).toEqual(["Net", "Boards", "Contacts"]);
    expect(plain.rows[0]!.cells).toEqual({ Net: "S1", Boards: "A1:VBAT = A2:VIN", Contacts: "A1 J1.1, A2 J5.1" });
    expect(plain.rows[0]!.anchors).toEqual([{ type: "net", name: "S1" }]);
    const ic = { connections: [{ key: "A1.J1>A2.J5", hash: "", near: { ref: "A1", board: "Main", item: "a", connector: "J1", pinCount: 1 }, far: { ref: "A2", board: "Motor", item: "b", connector: "J5", pinCount: 1 }, via: [], pins: [{ key: "A1.J1>A2.J5#1", hash: "h", nearPin: "1", nearNet: "VBAT", conductor: "", farPin: "1", farNet: "VIN", match: "different" }] }] } as unknown as InterconnectTable;
    const v = systemNetsTable(sn, { verify: { ic, states: { "A1.J1>A2.J5#1": { level: "verified" } as never } } });
    expect(v.rows[0]!.cells["Verified"]).toBe("1/1");
  });

  it("Part, The system: one row per board or cable, its contacts and the system nets", () => {
    const t = systemPartsTable(sn);
    expect(t.rows.map((r) => [r.cells["Ref"], r.cells["Board"], r.cells["Nets"]])).toEqual([["A1", "Main", "J1.1 S1"], ["A2", "Motor", "J5.1 S1"]]);
  });
});
