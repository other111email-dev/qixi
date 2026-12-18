/** Connectivity compared pin by pin, names ignored (batch 32 g11, D0509). */
import { describe, expect, it } from "vitest";
import { compareConnectivity, type SimpleNet } from "./netlist.ts";

const A: SimpleNet[] = [
  { name: "VIN", nodes: ["J1.1", "R1.1", "C1.1"] },
  { name: "OUT", nodes: ["R1.2", "D1.2", "U1.3"] },
  { name: "GND", nodes: ["J1.2", "C1.2", "D1.1", "U1.2"] },
  { name: "", nodes: ["U1.4"] }, // an unconnected pin
];

describe("compareConnectivity", () => {
  it("same pins joined, other names: equal", () => {
    const B = A.map((n, i) => ({ name: `Net-${i}`, nodes: [...n.nodes].reverse() }));
    const r = compareConnectivity(A, B);
    expect(r).toMatchObject({ equal: true, score: 1, onlyInA: [], onlyInB: [], differ: [], swapped: [] });
  });

  it("a resistor drawn the other way round is listed, not wrong; a diode the other way round too", () => {
    const B: SimpleNet[] = [
      { name: "VIN", nodes: ["J1.1", "R1.2", "C1.1"] },
      { name: "OUT", nodes: ["R1.1", "D1.1", "U1.3"] },
      { name: "GND", nodes: ["J1.2", "C1.2", "D1.2", "U1.2"] },
    ];
    const r = compareConnectivity(A, B);
    expect(r.equal).toBe(true);
    expect(r.swapped).toEqual(["D1", "R1"]);
  });

  it("two parts swapped on the same two nets are both found", () => {
    const A2: SimpleNet[] = [
      { name: "GND", nodes: ["U1.1", "C1.1", "C2.1", "C3.2"] },
      { name: "OUT", nodes: ["U1.2", "C1.2", "C2.2", "L1.2"] },
    ];
    const B2: SimpleNet[] = [
      { name: "GND", nodes: ["U1.1", "C1.2", "C2.2", "C3.2"] },
      { name: "OUT", nodes: ["U1.2", "C1.1", "C2.1", "L1.2"] },
    ];
    const r = compareConnectivity(A2, B2);
    expect(r.equal).toBe(true);
    expect(r.swapped).toEqual(["C1", "C2"]);
  });

  it("a wire missing splits a net; a wrong wire joins two; a pin left off", () => {
    const B: SimpleNet[] = [
      { name: "VIN", nodes: ["J1.1", "R1.1"] },
      { name: "X", nodes: ["C1.1", "C1.2", "J1.2", "D1.1", "U1.2"] },
      { name: "OUT", nodes: ["R1.2", "D1.2"] },
    ];
    const r = compareConnectivity(A, B);
    expect(r.equal).toBe(false);
    expect(r.score).toBeGreaterThan(0.4);
    expect(r.score).toBeLessThan(0.9);
    expect(r.onlyInA).toEqual(["U1.3"]);
    const vin = r.differ.find((d) => d.aName === "VIN")!;
    expect(vin.b.map((b) => b.name).sort()).toEqual(["VIN", "X"]);
    expect(r.differ.find((d) => d.aName === "GND")).toBeDefined();
  });
});
