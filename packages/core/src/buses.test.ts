import { describe, expect, it } from "vitest";
import { busMatchKeys, busMembers, isBusName } from "./buses.ts";

describe("bus names", () => {
  it("recognises bus names", () => {
    expect(isBusName("DQ[0..31]")).toBe(true);
    expect(isBusName("{SDA SCL}")).toBe(true);
    expect(isBusName("VPP/MCLR")).toBe(false);
  });
  it("expands vectors, including counting down", () => {
    expect(busMembers("D[0..3]")).toEqual(["D0", "D1", "D2", "D3"]);
    expect(busMembers("D[3..0]")).toEqual(["D3", "D2", "D1", "D0"]);
  });
  it("expands groups, named groups and nested vectors", () => {
    expect(busMembers("{SDA SCL}")).toEqual(["SDA", "SCL"]);
    expect(busMembers("I2C{SDA SCL}")).toEqual(["I2C.SDA", "I2C.SCL"]);
    expect(busMembers("{CLK D[0..1]}")).toEqual(["CLK", "D0", "D1"]);
  });
  it("expands aliases, with and without a group prefix", () => {
    const aliases = { SFP: ["TX_P", "TX_N"], QSPI: ["QSPI.CLK", "QSPI.DQ[1..0]"] };
    expect(busMembers("{QSPI}", aliases)).toEqual(["QSPI.CLK", "QSPI.DQ1", "QSPI.DQ0"]);
    expect(busMembers("SFP0{SFP}", aliases)).toEqual(["SFP0.TX_P", "SFP0.TX_N"]);
  });
  it("matches vectors by position and named groups by short name", () => {
    expect(busMatchKeys("DATA[0..1]")).toEqual(["#0", "#1"]);
    expect(busMatchKeys("SFP0{SFP}", { SFP: ["TX_P"] })).toEqual(busMatchKeys("SFP{SFP}", { SFP: ["TX_P"] }));
  });
});
