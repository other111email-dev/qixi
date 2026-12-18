import { describe, expect, it } from "vitest";
import { detectNetlist, parseNetlist } from "./netlist-import.ts";

describe("netlist import (D0054)", () => {
  it("reads a Protel netlist as Altium writes it", () => {
    const text = "[\nR1\nRES0805\n10k\n\n\n\n]\n[\nC1\nCAP0805\n100n\n\n\n\n]\n(\nVOUT\nR1-2\nC1-1\n)\n(\nGND\nC1-2\n)\n";
    expect(detectNetlist(text)).toBe("protel");
    const d = parseNetlist(text);
    expect(d.parts).toEqual([{ ref: "R1", footprint: "RES0805", value: "10k" }, { ref: "C1", footprint: "CAP0805", value: "100n" }]);
    expect(d.nets[0]).toEqual({ name: "VOUT", pins: [{ ref: "R1", pin: "2" }, { ref: "C1", pin: "1" }] });
  });
  it("reads CDL with continuation lines, devices and subcircuit instances", () => {
    const text = "* test\n.SUBCKT top\nR1 a b 10k\nXU1 a\n+ b vdd / opamp\nM1 d g s b nch W=1u L=0.1u\n.ENDS top\n";
    const d = parseNetlist(text);
    expect(d.format).toBe("cdl");
    expect(d.parts.map((p) => `${p.ref}:${p.value}`)).toEqual(["R1:10k", "U1:opamp", "M1:nch"]);
    expect(d.nets.find((n) => n.name === "b")!.pins).toEqual([{ ref: "R1", pin: "2" }, { ref: "U1", pin: "2" }, { ref: "M1", pin: "4" }]); // M1 bulk is on "b" too
  });
  it("says so when it isn't a netlist", () => {
    expect(() => parseNetlist("hello world")).toThrow(/Not a netlist format/);
  });
});
