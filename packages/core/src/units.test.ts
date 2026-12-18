import { describe, expect, it } from "vitest";
import { asBuilt, checkInstall, describeUnit, findUnits, installed, nextSerial, timeline, type UnitEvent, type UnitEventInput, type UnitRecord, type UnitsData, unitTree, UnitEventInput as Schema, whereInstalled } from "./units.ts";

function data(records: UnitRecord[]): UnitsData & { log(unit: string, at: string, e: UnitEventInput): UnitEvent } {
  const d: UnitsData = { records: new Map(records.map((r) => [r.serial, r])), logs: new Map() };
  let n = 0;
  return Object.assign(d, {
    log(unit: string, at: string, e: UnitEventInput) {
      const ev = { ...Schema.parse(e), id: `${unit}-e${++n}`, unit, at, by: "Ben" } as UnitEvent;
      d.logs.set(unit, [...(d.logs.get(unit) ?? []), ev]);
      return ev;
    },
  });
}

const rec = (serial: string, type: UnitRecord["type"], item: string): UnitRecord => ({ serial, type, item, design: item.split("/")[1] });

describe("board and assembly records (D0115)", () => {
  it("boards move between assemblies; each one's history shows it, and the past can be asked", () => {
    const d = data([rec("R-1", "assembly", "products/robot/hardware"), rec("R-2", "assembly", "products/robot/hardware"), rec("MB-7", "board", "products/main/hardware")]);
    d.log("R-1", "2026-11-01T10:00:00Z", { kind: "install", slot: "A1", child: "MB-7" });
    expect(whereInstalled(d, "MB-7")).toEqual({ parent: "R-1", slot: "A1" });
    // Into R-2 without removing first: refused unless moved.
    expect(checkInstall(d, "R-2", "A1", "MB-7")).toMatchObject({ ok: false, reason: expect.stringContaining("R-1 A1") });
    d.log("R-1", "2026-11-05T10:00:00Z", { kind: "remove", slot: "A1", child: "MB-7", reason: "swapped for debug" });
    d.log("R-2", "2026-11-05T10:01:00Z", { kind: "install", slot: "A1", child: "MB-7" });
    expect(whereInstalled(d, "MB-7")).toEqual({ parent: "R-2", slot: "A1" });
    expect(whereInstalled(d, "MB-7", "2026-11-02T00:00:00Z")).toEqual({ parent: "R-1", slot: "A1" });
    expect(timeline(d, "MB-7").map((e) => `${e.kind} ${e.unit}`)).toEqual(["install R-1", "remove R-1", "install R-2"]);
    expect(installed(d).get("R-1")?.size).toBe(0);
  });

  it("is hierarchical: an assembly holds boards, a board holds a tracked part", () => {
    const d = data([rec("R-1", "assembly", "products/robot/hardware"), rec("MB-7", "board", "products/main/hardware"), rec("CAM-3", "part", "products/sensor/hardware")]);
    d.log("R-1", "2026-11-01T10:00:00Z", { kind: "install", slot: "A1", child: "MB-7" });
    d.log("MB-7", "2026-11-01T11:00:00Z", { kind: "install", slot: "U5", child: "CAM-3" });
    const t = unitTree(d, "R-1");
    expect(t.children[0]!.serial).toBe("MB-7");
    expect(t.children[0]!.children[0]).toMatchObject({ serial: "CAM-3", slot: "U5" });
    // Not into its own descendant, and not a different design than the slot takes.
    expect(checkInstall(d, "CAM-3", "X1", "R-1")).toMatchObject({ ok: false, reason: expect.stringContaining("inside") });
    d.records.set("MB-8", rec("MB-8", "board", "products/motor/hardware"));
    expect(checkInstall(d, "R-1", "A2", "MB-8", { slotItem: "products/main/hardware" })).toMatchObject({ ok: false, reason: expect.stringContaining("takes products/main/hardware") });
    expect(describeUnit(d, "R-1")).toContain("U5: CAM-3");
  });

  it("rework is the as-built layer; reverting one takes it out; queries find units with a bodge", () => {
    const d = data([rec("MB-7", "board", "products/main/hardware"), rec("MB-8", "board", "products/main/hardware")]);
    const w = d.log("MB-7", "2026-11-02T10:00:00Z", { kind: "rework", action: "wire", from: "U3.7", to: "R12.1", text: "missing pull-up path" });
    d.log("MB-7", "2026-11-02T10:05:00Z", { kind: "rework", action: "value", ref: "R12", value: "4k7", text: "erratum 3" });
    d.log("MB-8", "2026-11-02T11:00:00Z", { kind: "rework", action: "value", ref: "R12", value: "4k7", text: "erratum 3" });
    expect(asBuilt(d, "MB-7")).toHaveLength(2);
    expect(findUnits(d, { rework: "U3" })).toEqual(["MB-7"]);
    expect(findUnits(d, { rework: "R12" })).toEqual(["MB-7", "MB-8"]);
    d.log("MB-7", "2026-11-03T10:00:00Z", { kind: "rework", action: "wire", from: "U3.7", to: "R12.1", text: "proper fix in rev C", reverts: w.id });
    expect(asBuilt(d, "MB-7").map((e) => e.action)).toEqual(["value"]);
    expect(findUnits(d, { rework: "U3" })).toEqual([]);
    expect(findUnits(d, { text: "erratum" })).toEqual(["MB-7", "MB-8"]);
  });

  it("serials", () => {
    expect(nextSerial(["RB-0001", "RB-0003"], "RB-")).toBe("RB-0002");
    expect(() => Schema.parse({ kind: "install", slot: "A1", child: "bad serial/1" })).toThrow();
  });
});
