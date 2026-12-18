/**
 * The as-built layer (D0119): rework in effect placed on a design, the nets with a unit's wire and cut
 * rework applied, scan resolution, the QR code and the traveler.
 */
import { asBuiltMarks, asBuiltNets, computeNetlist, describePinOnUnit, Engine, type CommandCall, markWho, type Project, qrEncode, qrSvg, resolveScan, rsRemainder, SCHEMA_VERSION, tracePath, travelerHtml, type UnitEvent, type UnitEventInput, UnitEventInput as Schema, type UnitRecord, type UnitsData } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { netlistCommands, parseNetlist } from "./netlist-import.ts";

let n = 0;
const host = () => ({ now: () => "2026-11-19T10:00:00Z", newId: () => `id-${++n}` });
const ben = { kind: "human" as const, id: "Ben" };
function design(text: string): Project {
  const p: Project = {
    schemaVersion: SCHEMA_VERSION, name: "main", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "r.kicad_sch": { file: "r.kicad_sch", uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  };
  const e = new Engine(p, host());
  e.dispatch(ben, netlistCommands(parseNetlist(text), "r.kicad_sch") as CommandCall[]);
  return e.state;
}
const part = (ref: string, value: string) => `[\n${ref}\nFP\n${value}\n\n\n\n]\n`;
const net = (name: string, ...pins: string[]) => `(\n${name}\n${pins.join("\n")}\n)\n`;
const DESIGN = part("U3", "MCU") + part("R12", "10k") + part("R5", "10k") + part("J1", "Conn") + net("VIN", "J1-1", "R5-1") + net("SENSE", "U3-7", "R5-2") + net("PULL", "R12-1", "J1-3") + net("GND", "J1-2", "R12-2", "U3-1");

function units(records: UnitRecord[]) {
  const d: UnitsData = { records: new Map(records.map((r) => [r.serial, r])), logs: new Map() };
  let k = 0;
  return Object.assign(d, {
    log(unit: string, at: string, e: UnitEventInput) {
      d.logs.set(unit, [...(d.logs.get(unit) ?? []), { ...Schema.parse(e), id: `${unit}.${++k}`, unit, at, by: "Ben" } as UnitEvent]);
      return `${unit}.${k}`;
    },
  });
}
const rec = (serial: string): UnitRecord => ({ serial, type: "board", item: "products/main/hardware" });

describe("as-built marks", () => {
  const p = design(DESIGN);
  const names = computeNetlist(p).nets.map((x) => x.name);
  it("places wires, cuts and value changes on the design; reverted rework is gone", () => {
    const d = units([rec("MB-7")]);
    const w = d.log("MB-7", "2026-11-02T10:00:00Z", { kind: "rework", action: "wire", from: "U3.7", to: "R12.1", text: "pull-up" });
    d.log("MB-7", "2026-11-02T10:01:00Z", { kind: "rework", action: "cut", from: "J1.1", to: "R5.1", text: "cut VIN trace" });
    d.log("MB-7", "2026-11-02T10:02:00Z", { kind: "rework", action: "value", ref: "R5", value: "4k7", text: "erratum 3" });
    d.log("MB-7", "2026-11-02T10:03:00Z", { kind: "rework", action: "remove", ref: "NOPE9", text: "not in this design" });
    d.log("MB-7", "2026-11-03T10:00:00Z", { kind: "rework", action: "wire", from: "R5.2", to: "J1.2", text: "oops", reverts: w });
    const marks = asBuiltMarks(p, names, d, "MB-7");
    expect(marks.map((m) => m.action)).toEqual(["cut", "value", "remove"]); // the wire was reverted, and the revert itself isn't drawn
    expect(marks[0]).toMatchObject({ from: { kind: "pin", ref: "J1", pin: "1" }, to: { kind: "pin", ref: "R5", pin: "1" }, label: "cut J1.1 – R5.1" });
    expect(marks[1]).toMatchObject({ place: { kind: "part", ref: "R5" }, was: "10k", now: "4k7", label: "R5: 4k7 (was 10k)" });
    expect(marks[2]!.unplaced).toEqual(["NOPE9"]);
    expect(markWho(marks[0]!)).toBe("2026-11-02 10:01 Ben");
  });
  it("a net or pin end is found by name", () => {
    const d = units([rec("MB-7")]);
    d.log("MB-7", "2026-11-02T10:00:00Z", { kind: "rework", action: "wire", from: "SENSE", to: "R12.1", text: "x" });
    const [m] = asBuiltMarks(p, names, d, "MB-7");
    expect(m).toMatchObject({ from: { kind: "net", name: "SENSE" }, to: { kind: "pin", ref: "R12", pin: "1" } });
  });
});

describe("as-built netlist", () => {
  const p = design(DESIGN);
  const base = computeNetlist(p).nets;
  it("a bodge wire joins nets, a cut takes a pin off; trace and net view use it", () => {
    const d = units([rec("MB-7"), rec("MB-8")]);
    d.log("MB-7", "2026-11-02T10:00:00Z", { kind: "rework", action: "wire", from: "U3.7", to: "R12.1", text: "pull-up" });
    d.log("MB-7", "2026-11-02T10:01:00Z", { kind: "rework", action: "cut", from: "J1.1", to: "R5.1", text: "cut" });
    const b = asBuiltNets(p, base, d, "MB-7");
    expect(b.skipped).toEqual([]);
    expect(b.changes.map((c) => c.text)).toEqual(["wire U3.7 → R12.1: PULL joined into SENSE", "cut: R5.1 taken off VIN"]);
    expect(describePinOnUnit(base, b.nets, "MB-7", "U3.7")).toBe("On MB-7, U3.7 is on net SENSE, connected to R5.2, J1.3, R12.1.");
    expect(describePinOnUnit(base, b.nets, "MB-7", "R12.1")).toContain("(as designed: net PULL)");
    // R5.1 is on VIN on the design, on a net of its own on MB-7 (cut), so traces differ …
    expect(base.find((x) => x.name === "VIN")!.nodes.map((x) => `${x.ref}.${x.pin}`)).toContain("R5.1");
    expect(b.nets.find((x) => x.name === "VIN")!.nodes.map((x) => `${x.ref}.${x.pin}`)).not.toContain("R5.1");
    expect(b.nets.find((x) => x.name === "VIN~R5.1")!.nodes).toHaveLength(1);
    expect(JSON.stringify(tracePath(b.nets, "J1.1", "R5.1"))).not.toBe(JSON.stringify(tracePath(base, "J1.1", "R5.1")));
    // … and a unit with no rework is the design.
    expect(asBuiltNets(p, base, d, "MB-8").nets).toEqual(base);
    // The design's nets themselves are untouched.
    expect(base.find((x) => x.name === "PULL")).toBeDefined();
  });
  it("says what it can't apply", () => {
    const d = units([rec("MB-7")]);
    d.log("MB-7", "2026-11-02T10:00:00Z", { kind: "rework", action: "wire", from: "U3.7", to: "ZZ.1", text: "x" });
    d.log("MB-7", "2026-11-02T10:01:00Z", { kind: "rework", action: "cut", ref: "VIN", text: "cut the net somewhere" });
    expect(asBuiltNets(p, base, d, "MB-7").skipped.map((s) => s.why)).toEqual([expect.stringContaining("ZZ.1 is not a pin or net"), expect.stringContaining("only a cut at a pin")]);
  });
});

describe("no design, cut to a net", () => {
  it("with no design the marks still list the rework, unplaced", () => {
    const d = units([rec("MB-7")]);
    d.log("MB-7", "2026-11-02T10:00:00Z", { kind: "rework", action: "wire", from: "U3.7", to: "R12.1", text: "x" });
    const [m] = asBuiltMarks(undefined, [], d, "MB-7");
    expect(m).toMatchObject({ label: "bodge U3.7 → R12.1", action: "wire", unplaced: [] });
    expect(m!.from).toBeUndefined();
  });
  it("a cut from a pin to a net takes the pin off", () => {
    const p = design(DESIGN);
    const base = computeNetlist(p).nets;
    const d = units([rec("MB-7")]);
    d.log("MB-7", "2026-11-02T10:00:00Z", { kind: "rework", action: "cut", from: "U3.7", to: "SENSE", text: "x" });
    expect(asBuiltNets(p, base, d, "MB-7").changes[0]!.text).toBe("cut: U3.7 taken off SENSE");
  });
});

describe("scans", () => {
  const d = units([rec("MB-0042"), rec("mb-0043")]);
  it("finds the unit by serial, prefix, pattern, JSON and key=value, ignoring case", () => {
    expect(resolveScan(d, "MB-0042")).toMatchObject({ found: true, serial: "MB-0042" });
    expect(resolveScan(d, "  MB-0042\n")).toMatchObject({ found: true });
    expect(resolveScan(d, "0042", { prefix: "MB-" })).toMatchObject({ found: true, serial: "MB-0042" });
    expect(resolveScan(d, "MB-0043")).toMatchObject({ found: true, serial: "mb-0043", how: "serial (case ignored)" });
    expect(resolveScan(d, "https://trav.example/u/MB-0042?x=1", { pattern: "/u/([A-Z0-9-]+)" })).toMatchObject({ found: true, serial: "MB-0042" });
    expect(resolveScan(d, '{"sn":"MB-0042","rev":"C"}')).toMatchObject({ found: true, serial: "MB-0042" });
    expect(resolveScan(d, "SN=MB-0042;STEP=ICT")).toMatchObject({ found: true, serial: "MB-0042" });
  });
  it("an unknown serial can be created; text that can't be a serial can't", () => {
    // With nothing configured a scan isn't known to be a serial: only a typed one is offered.
    expect(resolveScan(d, "MB-0099")).toMatchObject({ found: false, serial: "MB-0099", creatable: false });
    expect(resolveScan(d, "MB-0099", {}, { explicit: true })).toMatchObject({ creatable: true });
    expect(resolveScan(d, "MB-0099", { prefix: "MB-" })).toMatchObject({ creatable: true });
    expect(resolveScan(d, "TRV-1001", { prefix: "MB-" })).toMatchObject({ creatable: false });
    expect(resolveScan(d, "https://t/u/MB-0099", { pattern: "/u/([A-Z0-9-]+)" })).toMatchObject({ serial: "MB-0099", creatable: true });
    expect(resolveScan(d, "TRV-1001", { pattern: "^MB-\\d+$" })).toMatchObject({ creatable: false });
    expect(resolveScan(d, "two words /x")).toMatchObject({ found: false, creatable: false });
    // A bad pattern in the config doesn't break plain serials.
    expect(resolveScan(d, "MB-0042", { pattern: "(" })).toMatchObject({ found: true });
  });
});

describe("QR code and traveler", () => {
  it("Reed–Solomon matches the standard's worked example (version 1-M)", () => {
    expect(rsRemainder([32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17], 10)).toEqual([196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
  });
  it("encodes with finder patterns, valid format bits and a version that fits", () => {
    const q = qrEncode("MB-0042");
    expect(q.version).toBe(1);
    expect(q.size).toBe(21);
    // Finder pattern corners and the always-dark module.
    for (const [x, y] of [[0, 0], [20, 0], [0, 20]] as const) expect(q.modules[y]![x]).toBe(true);
    expect(q.modules[13]![8]).toBe(true);
    // Format info: its 15 bits are a BCH codeword for level M (data 00xxx), read back from the first copy.
    const bit = (x: number, y: number) => (q.modules[y]![x] ? 1 : 0);
    const bits = [bit(8, 0), bit(8, 1), bit(8, 2), bit(8, 3), bit(8, 4), bit(8, 5), bit(8, 7), bit(8, 8), bit(7, 8), bit(5, 8), bit(4, 8), bit(3, 8), bit(2, 8), bit(1, 8), bit(0, 8)];
    const f = bits.reduce((a, b, i) => a | (b << i), 0) ^ 0x5412;
    let rem = f >>> 10;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    expect((f >>> 10) << 10 | (rem & 0x3ff)).toBe(f);
    expect(f >>> 13).toBe(0); // level M
    expect(qrEncode("x".repeat(100)).version).toBeGreaterThan(5);
    expect(() => qrEncode("x".repeat(300))).toThrow(/too long/);
    expect(qrSvg("MB-0042")).toContain("<svg");
  });
  it("the traveler carries the serial as text and as a QR code, design, revision and slots", () => {
    const html = travelerHtml({ record: { serial: "R-0001", type: "assembly", item: "products/robot/hardware", design: "robot <1>", revision: "B" }, slots: [{ slot: "A1", item: "products/main/hardware", name: "mainboard", occupant: "MB-7" }], rework: ["2026-11-02 wire U3.7 → R12.1 [Ben]"] });
    expect(html).toContain("<svg");
    expect(html).toContain("R-0001");
    expect(html).toContain("robot &lt;1&gt;");
    expect(html).toContain("<td>A1</td><td>mainboard</td><td class=\"fill\">MB-7</td>");
    expect(html).toContain("wire U3.7");
  });
});
