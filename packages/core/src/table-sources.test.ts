/** The table viewer's model (D0141): what it does for every source, and each source's rows, actions and edits. */
import { describe, expect, it } from "vitest";
import type { DatasheetDoc } from "./datasheet.ts";
import type { FmeaLine } from "./fault-report.ts";
import type { Connection, InterconnectTable } from "./interconnect.ts";
import { type Project, SCHEMA_VERSION, type SymbolInstance } from "./model.ts";
import { agentTable, checkAgentTable, datasheetCharsTable, datasheetEditOps, datasheetPinsTable, fmeaTableOf, interconnectBoardTable, interconnectPinTable, opPointTable, readingsTable, refIndex, targetAnchor } from "./table-sources.ts";
import { anchorsOfRows, bomTable, rowsForSelection, shownColumns, sortRows, type TableColumn, tableCsv, tableTsv, visibleWindow } from "./table.ts";
import { checkTabRequest } from "./workbench.ts";

const sym = (uuid: string, ref: string, value: string): SymbolInstance => ({
  uuid, libId: "Device:R", at: { x: 0, y: 0 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1,
  fields: { Reference: ref, Value: value, Footprint: "R_0603", Datasheet: "~" }, fieldStyles: {},
  inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference: ref, unit: 1 }],
});
const project = (): Project => ({
  schemaVersion: SCHEMA_VERSION, name: "t", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
  sheets: {
    "r.kicad_sch": {
      file: "r.kicad_sch", uuid: "root", libSymbols: {}, wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 },
      symbols: [sym("u1", "R1", "10k"), sym("u2", "R2", "10k"), sym("u3", "U3", "LM358")],
    } as Project["sheets"][string],
  },
});
const col = (key: string, more: Partial<TableColumn> = {}): TableColumn => ({ key, label: key, editable: false, ...more });

describe("what the viewer does for every source", () => {
  const columns = [col("Name"), col("V", { unit: "V", numeric: true }), col("Note", { hidden: true })];
  const rows = [{ id: "a", cells: { Name: "VIN", V: "5", Note: "x" } }, { id: "b", cells: { Name: 'say "hi", ok', V: "3.3", Note: "" } }];

  it("columns: hidden ones only when picked, others unless hidden by the person", () => {
    expect(shownColumns(columns).map((c) => c.key)).toEqual(["Name", "V"]);
    expect(shownColumns(columns, { hidden: ["V"], shown: ["Note"] }).map((c) => c.key)).toEqual(["Name", "Note"]);
  });
  it("CSV: quoted when needed, units in the header; TSV for the clipboard", () => {
    expect(tableCsv(shownColumns(columns), rows)).toBe('Name,V (V)\r\nVIN,5\r\n"say ""hi"", ok",3.3\r\n');
    expect(tableTsv(shownColumns(columns), [rows[0]!])).toBe("Name\tV\nVIN\t5");
    expect(tableTsv(shownColumns(columns), [rows[0]!], false)).toBe("VIN\t5");
  });
  it("virtual scrolling draws only the rows in view, plus a margin", () => {
    expect(visibleWindow(10_000, 2500, 500, 25, 10)).toEqual({ start: 90, end: 130 });
    expect(visibleWindow(5, 0, 500, 25)).toEqual({ start: 0, end: 5 });
    expect(visibleWindow(0, 0, 500, 25)).toEqual({ start: 0, end: 0 });
  });
  it("rows ↔ selection: a part selects its rows, its pins' rows, and the other way round", () => {
    const p = project();
    const bom = bomTable(p);
    const r1 = bom.rows.find((r) => r.cells["Refs"] === "R1,R2")!;
    expect(anchorsOfRows([r1])).toEqual([{ type: "symbol", id: "u1", path: "/root" }, { type: "symbol", id: "u2", path: "/root" }]);
    expect(rowsForSelection(bom.rows, [{ type: "symbol", id: "u2" }])).toEqual([r1.id]);
    const pins = [{ id: "p", cells: {}, anchors: [{ type: "pin" as const, id: "u3", pin: "3" }] }, { id: "n", cells: {}, anchors: [{ type: "net" as const, name: "VIN" }] }];
    expect(rowsForSelection(pins, [{ type: "symbol", id: "u3" }])).toEqual(["p"]);
    expect(rowsForSelection(pins, [{ type: "net", name: "VIN" }])).toEqual(["n"]);
    expect(rowsForSelection(pins, [])).toEqual([]);
  });
});

describe("table sources (D0141)", () => {
  it("targets: a designator is its part, REF.PIN its pin, anything else a net", () => {
    const refs = refIndex(project());
    expect(targetAnchor(refs, "U3")).toEqual({ type: "symbol", id: "u3", path: "/root" });
    expect(targetAnchor(refs, "U3.7")).toEqual({ type: "pin", id: "u3", pin: "7", path: "/root" });
    expect(targetAnchor(refs, "/VIN")).toEqual({ type: "net", name: "/VIN" });
    expect(targetAnchor(refs, " ")).toBeUndefined();
  });

  it("operating point: numbers as numbers (sorted as numbers), nets and parts linked", () => {
    const t = opPointTable({ uuid: "r", at: "t", sim: "op", op: { voltages: { "/VIN": 5, "/OUT": 0.0025 }, currents: { R1: -0.001, V1: 0.002 } } }, refIndex(project()));
    expect(t.rows.map((r) => [r.cells["Name"], r.cells["Value"], r.cells["Unit"]])).toEqual([["/VIN", "5", "V"], ["/OUT", "0.0025", "V"], ["R1", "-0.001", "A"], ["V1", "0.002", "A"]]);
    expect(t.rows[0]!.anchors).toEqual([{ type: "net", name: "/VIN" }]);
    expect(t.rows[2]!.anchors).toEqual([{ type: "symbol", id: "u1", path: "/root" }]);
    expect(t.rows[3]!.anchors).toBeUndefined(); // V1 isn't a part of this design
    expect(sortRows(t.rows, t.columns.find((c) => c.key === "Value")!, "asc").map((r) => r.cells["Name"])).toEqual(["R1", "V1", "/OUT", "/VIN"]);
  });

  it("interconnect: a board's connections and a connection's pins, with verify/dispute actions", () => {
    const conn: Connection = {
      key: "A1.J1|A2.J5", hash: "h", via: [], near: { ref: "A1", board: "main", connector: "J1" } as never, far: { ref: "A2", board: "motor", connector: "J5" } as never,
      pins: [{ key: "k1", hash: "h1", nearPin: "1", nearNet: "VBAT", conductor: "", farPin: "1", farNet: "VBAT", match: "exact" }, { key: "k2", hash: "h2", nearPin: "2", nearNet: "CAN_TX", conductor: "", farPin: "2", farNet: "C3_net5", match: "different" }],
    };
    const t = { boards: [{ ref: "A1", name: "main", item: "", uuid: "" }], cables: [], connections: [conn], cableTables: [] } as InterconnectTable;
    const board = interconnectBoardTable(t, [conn], { k1: { level: "verified", by: "Ben" } }, "A1");
    expect(board.title).toBe("Table: A1 · main");
    expect(board.columns.map((c) => c.label)).toEqual(["Connection", "Part number", "Description", "A1 header", "Target ref", "Target board", "Target header", "Pins", "Names", "Verified"]);
    expect(board.rows[0]!.cells).toMatchObject({ Connection: "Mated", "Part number": "", Header: "J1", "Target ref": "A2", "Target board": "motor", "Target header": "J5", Names: "1 differ", Verified: "1/2" });
    expect(board.rows[0]!.title).toContain("plugged straight into each other");
    const pins = interconnectPinTable(conn, { k1: { level: "verified", by: "Ben" } });
    expect(pins.actions!.map((a) => a.id)).toEqual(["verify", "dispute"]);
    expect(pins.rows.map((r) => [r.cells["Pin"], r.cells["Verification"], r.tone])).toEqual([["J1.1", "verified Ben", "verified"], ["J1.2", "unverified", "bad"]]);
  });

  it("FMEA lines: S/O/D/RPN as numbers, parts and nets as anchors", () => {
    const l = { id: "R1.open", ref: "R1", refs: ["R1"], nets: ["/OUT"], severity: 9, occurrence: 3, detection: 2, rpn: 54, detectedBy: [], method: "simulated", verification: "unverified", board: "OUT floats", local: "", origin: "o", mode: "open", system: "" } as unknown as FmeaLine;
    const t = fmeaTableOf([l], refIndex(project()));
    expect(t.rows[0]!.cells).toMatchObject({ Row: "R1.open", S: "9", RPN: "54", "Caught by": "none", Effect: "OUT floats" });
    expect(t.rows[0]!.anchors).toEqual([{ type: "symbol", id: "u1", path: "/root" }, { type: "net", name: "/OUT" }]);
    expect(t.rows[0]!.tone).toBe("bad");
    // Ask is drawn next to the row's id by the window (batch 5 item 3); the circuit is a link in the row's details, not a button (item 2).
    expect(t.actions!.map((a) => a.id)).toEqual(["verify", "dispute", "pairs"]);
    expect(t.rows[0]!.actions).toEqual(["verify", "dispute"]);
    // The standard terms stay as headers, each with a plain line on hover.
    for (const k of ["S", "O", "D", "RPN", "Caught by", "Method", "From"]) expect(t.columns.find((c) => c.key === k)!.title, k).toMatch(/\w{4}/);
    expect(t.columns.find((c) => c.key === "RPN")!.title).toBe("Risk score = severity × occurrence × detection; higher means look at it first.");
    // A pin-pair group line (D0198) opens its pairs; Ask is drawn by its id like every row.
    const group = fmeaTableOf([{ ...l, id: "U1.solder_bridge.pairs", pairs: { group: "U1.solder_bridge.pairs", total: 400, matter: 3, folded: 397, open: false, neighbours: "pads" } } as FmeaLine], refIndex(project()));
    expect(group.rows[0]!.actions).toEqual(["pairs"]);
    expect(group.rows[0]!.cells["Row"]).toBe("▸ U1.solder_bridge.pairs");
  });

  it("lab readings: newest given first, target linked", () => {
    const t = readingsTable([{ id: "MB-1.3", at: "2026-11-20T10:00:00.000Z", by: "Ben", serial: "MB-1", target: "U3.7", value: 3.29, unit: "V", quantity: "DC V", instrument: "34465A SN 1" }], refIndex(project()));
    expect(t.rows[0]!.cells).toMatchObject({ When: "2026-11-20 10:00:00", Unit: "MB-1", On: "U3.7", Value: "3.29", Of: "V", Instrument: "34465A SN 1" });
    expect(t.rows[0]!.anchors).toEqual([{ type: "pin", id: "u3", pin: "7", path: "/root" }]);
  });

  it("datasheet tables: a column per package; edits become datasheet.edit operations", () => {
    const doc = {
      part: { mpn: "XYZ1" }, packages: ["SOT-23", "SOIC-8"], source: { name: "x.pdf", pages: 1, hash: "" },
      pins: [{ id: "p1", name: "VIN", numbers: { "SOT-23": "1" }, type: "PWR", description: "", by: { kind: "agent", id: "m" } }],
      characteristics: [{ id: "c1", parameter: "Vdrop", symbol: "", conditions: "", min: "", typ: "0.2", max: "", unit: "V", by: { kind: "extracted", id: "pdf-text" }, checked: { by: "Ben", at: "t" } }],
    } as unknown as DatasheetDoc;
    const pins = datasheetPinsTable(doc);
    expect(pins.columns.map((c) => c.label)).toEqual(["✓", "Name", "SOT-23", "SOIC-8", "Type", "Description"]);
    expect(pins.rows[0]!.cells).toMatchObject({ "#SOT-23": "1", "#SOIC-8": "", checked: "" });
    expect(pins.rows[0]!.tone).toBe("ai");
    expect(datasheetCharsTable(doc).rows[0]!.cells["checked"]).toBe("true");
    expect(datasheetEditOps(doc, "datasheet-pins", "p1", "#SOIC-8", "4")).toEqual([{ op: "setPin", id: "p1", set: { numbers: { "SOT-23": "1", "SOIC-8": "4" } } }]);
    expect(datasheetEditOps(doc, "datasheet-pins", "p1", "type", "I")).toEqual([{ op: "setPin", id: "p1", set: { type: "I" } }]);
    expect(datasheetEditOps(doc, "datasheet-chars", "c1", "checked", "")).toEqual([{ op: "check", id: "c1", on: false }]);
    expect(() => datasheetEditOps(doc, "datasheet-pins", "nope", "name", "x")).toThrow(/No pin row/);
  });

  it("an agent's table is checked (untrusted) and numbers sort as numbers", () => {
    const d = checkAgentTable({ title: "Rails", columns: ["Net", { key: "v", label: "V", unit: "V" }], rows: [["VIN", 12], ["3V3", 3.3, "extra cell dropped"], ["X", null]] });
    expect(d.rows).toEqual([["VIN", "12"], ["3V3", "3.3"], ["X", ""]]);
    const t = agentTable(d);
    expect(t.columns.map((c) => [c.label, !!c.numeric, c.unit])).toEqual([["Net", false, undefined], ["V", true, "V"]]);
    expect(() => checkAgentTable({ columns: [], rows: [] })).toThrow(/1 to 60 columns/);
    expect(() => checkAgentTable({ columns: ["a"], rows: [5] })).toThrow(/Row 1/);
    expect(checkTabRequest({ tab: "table", rows: { columns: ["a"], rows: [["1"]] } }).table).toBe("data");
    expect(() => checkTabRequest({ tab: "table", table: "datasheet-pins" })).toThrow(/mpn/);
    expect(() => checkTabRequest({ tab: "table", table: "nope" })).toThrow(/table must be one of/);
    expect(checkTabRequest({ tab: "table", table: "op", run: "sims/op/runs/1" })).toEqual({ tab: "table", table: "op", run: "sims/op/runs/1" });
  });
});
