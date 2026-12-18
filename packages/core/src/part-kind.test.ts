/** A part's kind and whether a search result fits it (D0206 rule 9, D0209). */
import { describe, expect, it } from "vitest";
import { filterForPart, kindOf, partFit, type PartTarget } from "./part-kind.ts";

const R1: PartTarget = { ref: "R1", uuid: "u-r1", libId: "Device:R", kind: "resistor", pins: 2 };

describe("part kinds (D0209)", () => {
  it("from the library id, then the reference prefix, then a distributor's words", () => {
    expect(kindOf({ libId: "Device:R" })).toBe("resistor");
    expect(kindOf({ libId: "Device:R_Small_US" })).toBe("resistor");
    expect(kindOf({ libId: "Device:R_Pack04" })).toBe("resistor-array");
    expect(kindOf({ libId: "Device:C_Polarized" })).toBe("capacitor");
    expect(kindOf({ libId: "Device:Crystal_GND24" })).toBe("crystal");
    expect(kindOf({ libId: "Device:LED_Small" })).toBe("led");
    expect(kindOf({ libId: "Device:L" })).toBe("inductor");
    expect(kindOf({ libId: "Device:Q_NPN_BCE" })).toBe("transistor");
    expect(kindOf({ libId: "Transistor_BJT:MUN5330DW1", reference: "Q" })).toBe("transistor");
    expect(kindOf({ libId: "Amplifier_Operational:LM358" })).toBe("ic");
    expect(kindOf({ libId: "MyLib:Thing", reference: "R" })).toBe("resistor");
    expect(kindOf({ reference: "Q12" })).toBe("transistor");
    // "Bias Resistor Transistors" is a transistor, not a resistor.
    expect(kindOf({ text: "Complementary Bias Resistor Transistors, Ic 100mA, SOT-363" })).toBe("transistor");
    expect(kindOf({ text: "Thick Film Resistors - SMD 330 Ohms 1% 0603" })).toBe("resistor");
    expect(kindOf({ text: "Operational Amplifiers - Op Amps Dual" })).toBe("ic");
    expect(kindOf({ text: "Something else" })).toBeUndefined();
  });

  it("R1 330: a transistor array named …330… doesn't fit, a 330 Ω resistor does; unknown isn't a misfit", () => {
    const mun = { mpn: "MUN5330DW1", libId: "Transistor_BJT:MUN5330DW1", kind: "transistor" as const, pins: 6, description: "Complementary Bias Resistor Transistors" };
    expect(partFit(R1, mun)).toEqual({ ok: false, problems: ["MUN5330DW1 is a transistor, R1 is a resistor", "MUN5330DW1 has 6 pins, R1 has 2"] });
    const res = { mpn: "RC0603FR-07330RL", description: "Thick Film Resistors - SMD 330 Ohms 1%" };
    const odd = { mpn: "X330", description: "Widget" };
    const pack = { mpn: "R_Pack04", libId: "Device:R_Pack04", pins: 8 };
    const f = filterForPart([mun, res, odd, pack], R1);
    expect(f.results.map((r) => r.mpn)).toEqual(["RC0603FR-07330RL", "X330"]);
    expect(f.hidden.map((h) => [h.result.mpn, h.why])).toEqual([
      ["MUN5330DW1", "MUN5330DW1 is a transistor, R1 is a resistor; MUN5330DW1 has 6 pins, R1 has 2"],
      ["R_Pack04", "R_Pack04 is a resistor array, R1 is a resistor; R_Pack04 has 8 pins, R1 has 2"],
    ]);
    // A distributor's pin count parameter counts too.
    expect(partFit(R1, { mpn: "Y", description: "Resistor", parameters: [{ name: "Number of Terminations", value: "4" }] }).problems).toEqual(["Y has 4 pins, R1 has 2"]);
  });
});
