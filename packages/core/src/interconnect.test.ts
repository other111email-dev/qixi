import { describe, expect, it } from "vitest";
import { type Connection, connectionText, csvCell, describeConnection, gradeNames, interconnectCsv, type InterconnectTable, nextUnverified, normaliseNetName, pivot, progress, rowState } from "./interconnect.ts";
import type { Interconnect } from "./interconnect-model.ts";

const pin = (n: string, nearNet: string, p: string, farNet: string, key = "K") => ({ key: `${key}#${n}`, hash: `h${n}${nearNet}${farNet}`, nearPin: n, nearNet, conductor: "", farPin: p, farNet, match: gradeNames(nearNet, farNet) });
const conn = (key: string, a: [string, string], b: [string, string], pins: ReturnType<typeof pin>[], via: string[] = []): Connection => ({
  key, hash: "x", via, near: { ref: a[0], board: `board-${a[0]}`, item: "i", connector: a[1], pinCount: 4 }, far: { ref: b[0], board: `board-${b[0]}`, item: "i", connector: b[1], pinCount: 4 },
  pins: pins.map((p) => ({ ...p, key: `${key}#${p.nearPin}` })),
});
const table = (): InterconnectTable => ({
  cableTables: [],
  boards: [{ ref: "A1", name: "main", item: "m", uuid: "1" }, { ref: "A2", name: "motor", item: "o", uuid: "2" }, { ref: "A4", name: "sensor", item: "s", uuid: "4" }],
  cables: [{ ref: "A3", uuid: "3", name: "ribbon", item: "r", partNumber: "RC-10", description: "ribbon, 10-way", source: "purchased", type: "ribbon", length: "150 mm", gauge: "28", conductors: 2 }],
  connections: [
    conn("A1.J1>A2.J5~A3", ["A1", "J1"], ["A2", "J5"], [pin("1", "VBAT", "6", "VBAT"), pin("2", "CAN_TX", "2", "C3_net5"), pin("3", "VDD3.3", "3", "VDD_3V3")], ["A3"]),
    conn("A1.J2>A4.J1", ["A1", "J2"], ["A4", "J1"], [pin("1", "SDA", "1", "SDA")]),
  ],
});

describe("net name match (D0126)", () => {
  it("grades exact, similar, different and unnamed", () => {
    expect(gradeNames("VBAT", "VBAT")).toBe("exact");
    expect(gradeNames("/VBAT", "VBAT")).toBe("exact");
    expect(gradeNames("vdd3.3", "vdd3_3")).toBe("similar");
    expect(gradeNames("vdd3.3", "VDD_3V3")).toBe("similar");
    expect(gradeNames("+3V3", "3.3V")).toBe("similar");
    expect(gradeNames("/power/VBAT", "VBAT")).toBe("similar");
    expect(gradeNames("CAN_TX", "C3_net5")).toBe("different");
    expect(gradeNames("VBAT", "Net-(U1-Pad3)")).toBe("unnamed");
    expect(gradeNames("", "VBAT")).toBe("unnamed");
    expect(normaliseNetName("VDD_3V3")).toBe(normaliseNetName("vdd3.3"));
  });
});

describe("pivots", () => {
  it("groups by board (each connection seen from that board), by cable and by net", () => {
    const t = table();
    const byBoard = pivot(t, "board");
    expect(byBoard.map((g) => g.label)).toEqual(["A1 · main", "A2 · motor", "A4 · sensor"]);
    const a2 = byBoard[1]!.connections[0]!;
    expect(a2.near.ref).toBe("A2");
    expect(a2.pins[0]).toMatchObject({ nearPin: "6", farPin: "1" });
    expect(a2.key).toBe("A1.J1>A2.J5~A3");
    expect(pivot(t, "cable").map((g) => g.label)).toEqual(["A3 RC-10", "Mated directly"]);
    expect(pivot(t, "net").map((g) => g.label)).toContain("VBAT");
  });
  it("names a connection by its cable or, mated, by its connector pair (D0154)", () => {
    const [cabled, mated] = table().connections;
    expect(connectionText(cabled!)).toBe("A3");
    expect(connectionText(mated!)).toBe("Mated");
    expect(describeConnection(mated!)).toBe("A1 (board-A1) J2 ↔ A4 (board-A4) J1, mated");
    expect(describeConnection(cabled!)).toBe("A1 (board-A1) J1 ↔ A2 (board-A2) J5, through A3");
    const csv = interconnectCsv(table()).split("\n");
    expect(csv[0]!.startsWith("Ref,Board,Connector,Connection,")).toBe(true);
    expect(csv[4]).toMatch(/^A1,board-A1,J2,Mated,/);
  });
  it("exports a CSV that defuses formulas", () => {
    const t = table();
    t.connections[1]!.pins[0]!.nearNet = "=HYPERLINK(1)";
    const csv = interconnectCsv(t);
    expect(csv.split("\n")[0]).toContain("Cable part number");
    expect(csv).toContain("RC-10");
    expect(csv).toContain("'=HYPERLINK(1)");
    expect(csvCell("-5V")).toBe("'-5V");
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
  });
});

describe("verification sticks to the row's content (D0016)", () => {
  const ic = (hash: string): Interconnect => ({ checks: { "K#1": { level: "verified", by: "Ben", kind: "human", at: "2026-11-19T10:00:00Z", hash, history: [] } } });
  it("resets when the content changes, and counts progress", () => {
    expect(rowState(ic("h1"), "K#1", "h1")).toMatchObject({ level: "verified", by: "Ben" });
    const r = rowState(ic("h1"), "K#1", "h2");
    expect(r.level).toBe("unverified");
    expect(r.reset).toContain("changed since verified by Ben");
    const t = table();
    const key = t.connections[1]!.pins[0]!;
    const checks = { [key.key]: { level: "verified" as const, by: "Ben", kind: "human" as const, at: "2026-11-19T10:00:00Z", hash: key.hash, history: [] } };
    expect(progress(t, { checks })).toEqual({ total: 4, verified: 1, disputed: 0, unverified: 3 });
    expect(nextUnverified(t, { checks })!.key).toBe(t.connections[0]!.pins[0]!.key);
    expect(nextUnverified(t, { checks }, t.connections[0]!.pins[2]!.key)!.key).toBe(t.connections[0]!.pins[0]!.key);
  });
});
